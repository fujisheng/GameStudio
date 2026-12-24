import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  ListOrgThreadsQuerySchema,
  OrgThreadSchema,
  UpdateOrgThreadInputSchema,
} from "@gamestudio/protocol";
import { buildServer } from "../src/app.js";
import { loadServerConfig } from "../src/config.js";
import { FakeAcpDriver } from "./helpers/fake-acp-driver.js";

const TEMP_BASE =
  process.env.TMPDIR?.trim() ||
  (fs.existsSync("/Volumes/FData/MacStorage/Temporary/gamestudio")
    ? "/Volumes/FData/MacStorage/Temporary/gamestudio"
    : "/tmp");

describe("UI v3 P3-B: org thread group settings, archive, filtering & mentionOnly delivery", () => {
  const cleanups: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()!();
    }
  });

  async function bootServer() {
    fs.mkdirSync(TEMP_BASE, { recursive: true });
    const tmp = fs.mkdtempSync(path.join(TEMP_BASE, "gs-org-threads-v3-"));
    cleanups.push(() => fs.rmSync(tmp, { recursive: true, force: true }));

    const server = await buildServer(
      loadServerConfig({
        ...process.env,
        STUDIO_DATA_DIR: tmp,
        STUDIO_HOST: "127.0.0.1",
        STUDIO_PORT: "0",
        STUDIO_ADMIN_USERNAME: "admin",
        STUDIO_ADMIN_PASSWORD: "admin-password-123",
        STUDIO_TOKEN_SECRET: "org-threads-v3-secret-0123456789abcd",
        STUDIO_DISCOVERY_ENABLED: "false",
      }),
      { runtimeDriver: new FakeAcpDriver(), deferBackgroundStart: true },
    );
    cleanups.push(() => server.close());

    const loginAdmin = await server.app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { username: "admin", password: "admin-password-123" },
    });
    expect(loginAdmin.statusCode).toBe(200);
    const adminCookie = String(loginAdmin.headers["set-cookie"] ?? "").split(";")[0]!;
    const adminMemberId = loginAdmin.json().memberId as string;

    const createUser = async (username: string, displayName: string, allProjects: boolean) => {
      const createRes = await server.app.inject({
        method: "POST",
        url: "/api/users",
        headers: { cookie: adminCookie },
        payload: {
          username,
          displayName,
          password: "user-password-123",
          role: "member",
          allProjects,
          permissions: ["view", "discuss", "task_manage"],
          mustChangePassword: false,
        },
      });
      expect(createRes.statusCode).toBe(201);
      const login = await server.app.inject({
        method: "POST",
        url: "/api/auth/login",
        payload: { username, password: "user-password-123" },
      });
      expect(login.statusCode).toBe(200);
      return {
        userId: login.json().user.id as string,
        memberId: login.json().memberId as string,
        cookie: String(login.headers["set-cookie"] ?? "").split(";")[0]!,
      };
    };

    const userB = await createUser("collab_b", "小红", true);
    const userC = await createUser("outsider_c", "小张", false);

    const projRes = await server.app.inject({
      method: "POST",
      url: "/api/projects",
      headers: { cookie: adminCookie },
      payload: {
        slug: "threads-v3-proj",
        name: "线程管理测试项目",
        engineType: "web",
        orgTemplateSlug: "starter-solo",
      },
    });
    expect(projRes.statusCode).toBe(201);
    const projectId = projRes.json().project.id as string;

    server.ctx.memberTemplateService.ensureUserAsProjectMember(projectId, userB.userId, {
      orgRole: "member",
      title: "美术",
    });
    server.ctx.memberTemplateService.ensureUserAsProjectMember(projectId, userC.userId, {
      orgRole: "member",
      title: "外部",
    });

    const createBot = async (displayName: string) => {
      const res = await server.app.inject({
        method: "POST",
        url: `/api/projects/${projectId}/org/members/instantiate-from-template`,
        headers: { cookie: adminCookie },
        payload: {
          templateIdOrSlug: "starter-specialist-bot",
          displayName,
        },
      });
      expect(res.statusCode).toBe(201);
      const member = res.json().member as { memberId: string; slug: string; displayName: string };
      return member;
    };

    const botA = await createBot("战斗策划Bot");
    const botB = await createBot("QA测试Bot");

    return {
      server,
      adminCookie,
      adminMemberId,
      userB,
      userC,
      botA,
      botB,
      projectId,
    };
  }

  it("applies migration 045 columns with backward-compatible defaults and zero FK violations", async () => {
    const { server, projectId } = await bootServer();
    const cols = (
      server.ctx.db.pragma("table_info(org_threads)") as Array<{ name: string }>
    ).map((c) => c.name);
    expect(cols).toContain("description");
    expect(cols).toContain("settings_json");
    expect(cols).toContain("archived_at");

    const now = Date.now();
    server.ctx.db
      .prepare(
        `INSERT INTO org_threads (id, project_id, kind, title, created_at, updated_at)
         VALUES ('othread-legacy-raw', ?, 'channel', '旧版表行', ?, ?)`,
      )
      .run(projectId, now, now);

    const row = server.ctx.db
      .prepare("SELECT description, settings_json, archived_at FROM org_threads WHERE id = ?")
      .get("othread-legacy-raw") as {
      description: string;
      settings_json: string;
      archived_at: number | null;
    };
    expect(row).toEqual({
      description: "",
      settings_json: "{}",
      archived_at: null,
    });
    expect(server.ctx.db.pragma("foreign_key_check")).toEqual([]);
  });

  it("creates a group channel with description and settings.mentionOnly", async () => {
    const { server, adminCookie, adminMemberId, userB, botA, botB, projectId } = await bootServer();

    const res = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/org/threads`,
      headers: { cookie: adminCookie },
      payload: {
        kind: "channel",
        title: "M2 核心战斗协作",
        description: "战斗数值讨论",
        participants: [userB.memberId, botA.memberId, botB.memberId, userB.memberId],
        settings: { mentionOnly: true },
      },
    });
    expect(res.statusCode).toBe(201);
    const thread = res.json().thread;
    expect(OrgThreadSchema.parse(thread)).toBeTruthy();
    expect(thread.title).toBe("M2 核心战斗协作");
    expect(thread.description).toBe("战斗数值讨论");
    expect(thread.settings).toEqual({ mentionOnly: true });
    expect(thread.archivedAt).toBeNull();
    expect(thread.activeTurnStatus).toBeNull();
    expect(new Set(thread.participants)).toEqual(
      new Set([adminMemberId, userB.memberId, botA.memberId, botB.memberId]),
    );
    expect(thread.participants).toHaveLength(4);
  });

  it("supports PATCH rename, description/settings update, add/remove/replace participants, and validation errors", async () => {
    const { server, adminCookie, adminMemberId, userB, botA, botB, projectId } = await bootServer();

    const createRes = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/org/threads`,
      headers: { cookie: adminCookie },
      payload: {
        kind: "channel",
        title: "初始群名",
        description: "初始描述",
        participants: [botA.memberId],
        settings: { mentionOnly: true },
      },
    });
    expect(createRes.statusCode).toBe(201);
    const created = createRes.json().thread;
    expect(created.version).toBe(1);

    // Update title, description, settings
    const patch1 = await server.app.inject({
      method: "PATCH",
      url: `/api/projects/${projectId}/org/threads/${created.id}`,
      headers: { cookie: adminCookie },
      payload: {
        title: "新群名",
        description: "新描述",
        settings: { mentionOnly: false },
        expectedVersion: 1,
      },
    });
    expect(patch1.statusCode).toBe(200);
    const updated1 = patch1.json().thread;
    expect(updated1.title).toBe("新群名");
    expect(updated1.description).toBe("新描述");
    expect(updated1.settings).toEqual({ mentionOnly: false });
    expect(updated1.version).toBe(2);

    // Incremental addParticipants & removeParticipants with dedup
    const patch2 = await server.app.inject({
      method: "PATCH",
      url: `/api/projects/${projectId}/org/threads/${created.id}`,
      headers: { cookie: adminCookie },
      payload: {
        addParticipants: [userB.memberId, botB.memberId, userB.memberId],
        removeParticipants: [botA.memberId],
      },
    });
    expect(patch2.statusCode).toBe(200);
    const updated2 = patch2.json().thread;
    expect(new Set(updated2.participants)).toEqual(
      new Set([adminMemberId, userB.memberId, botB.memberId]),
    );
    expect(updated2.participants).toHaveLength(3);
    expect(updated2.version).toBe(3);

    // Full participants replacement
    const patch3 = await server.app.inject({
      method: "PATCH",
      url: `/api/projects/${projectId}/org/threads/${created.id}`,
      headers: { cookie: adminCookie },
      payload: {
        participants: [botA.memberId, botA.memberId, userB.memberId],
      },
    });
    expect(patch3.statusCode).toBe(200);
    const updated3 = patch3.json().thread;
    expect(new Set(updated3.participants)).toEqual(new Set([botA.memberId, userB.memberId]));
    expect(updated3.participants).toHaveLength(2);
    expect(updated3.version).toBe(4);

    // Empty title -> 400
    const badTitle = await server.app.inject({
      method: "PATCH",
      url: `/api/projects/${projectId}/org/threads/${created.id}`,
      headers: { cookie: adminCookie },
      payload: { title: "   " },
    });
    expect(badTitle.statusCode).toBe(400);

    // Combining participants + addParticipants -> 400
    const badCombo = await server.app.inject({
      method: "PATCH",
      url: `/api/projects/${projectId}/org/threads/${created.id}`,
      headers: { cookie: adminCookie },
      payload: { participants: [botA.memberId], addParticipants: [botB.memberId] },
    });
    expect(badCombo.statusCode).toBe(400);
    expect(
      UpdateOrgThreadInputSchema.safeParse({
        participants: [botA.memberId],
        removeParticipants: [botB.memberId],
      }).success,
    ).toBe(false);

    // Stale expectedVersion -> 409 THREAD_VERSION_CONFLICT
    const stale = await server.app.inject({
      method: "PATCH",
      url: `/api/projects/${projectId}/org/threads/${created.id}`,
      headers: { cookie: adminCookie },
      payload: { title: "过期更新", expectedVersion: 1 },
    });
    expect(stale.statusCode).toBe(409);
    expect(stale.json().error).toBe("THREAD_VERSION_CONFLICT");

    // Missing thread -> 404 THREAD_NOT_FOUND
    const missing = await server.app.inject({
      method: "PATCH",
      url: `/api/projects/${projectId}/org/threads/othread-does-not-exist`,
      headers: { cookie: adminCookie },
      payload: { title: "不存在" },
    });
    expect(missing.statusCode).toBe(404);
    expect(missing.json().error).toBe("THREAD_NOT_FOUND");
  });

  it("enforces 403 access control for non-participants on private/public threads and unauthorized users", async () => {
    const { server, adminCookie, userB, userC, botA, projectId } = await bootServer();

    const dmRes = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/org/threads`,
      headers: { cookie: adminCookie },
      payload: { kind: "dm", title: "Owner 私聊", participants: [botA.memberId] },
    });
    expect(dmRes.statusCode).toBe(201);
    const dmId = dmRes.json().thread.id as string;

    const privChRes = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/org/threads`,
      headers: { cookie: adminCookie },
      payload: { kind: "channel", title: "私有频道", isPrivate: true, participants: [botA.memberId] },
    });
    expect(privChRes.statusCode).toBe(201);
    const privChId = privChRes.json().thread.id as string;

    const pubChRes = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/org/threads`,
      headers: { cookie: adminCookie },
      payload: { kind: "channel", title: "公开频道", participants: [botA.memberId] },
    });
    expect(pubChRes.statusCode).toBe(201);
    const pubChId = pubChRes.json().thread.id as string;

    // Non-participant userB -> 403 on PATCH / archive / restore for private DM & private channel
    for (const tid of [dmId, privChId]) {
      const p = await server.app.inject({
        method: "PATCH",
        url: `/api/projects/${projectId}/org/threads/${tid}`,
        headers: { cookie: userB.cookie },
        payload: { title: "越权改名" },
      });
      expect(p.statusCode).toBe(403);

      const a = await server.app.inject({
        method: "POST",
        url: `/api/projects/${projectId}/org/threads/${tid}/archive`,
        headers: { cookie: userB.cookie },
      });
      expect(a.statusCode).toBe(403);

      const r = await server.app.inject({
        method: "POST",
        url: `/api/projects/${projectId}/org/threads/${tid}/restore`,
        headers: { cookie: userB.cookie },
      });
      expect(r.statusCode).toBe(403);
    }

    // Non-participant userB -> 403 on PATCH for public channel they do not participate in
    const pubPatch = await server.app.inject({
      method: "PATCH",
      url: `/api/projects/${projectId}/org/threads/${pubChId}`,
      headers: { cookie: userB.cookie },
      payload: { title: "未参与改名" },
    });
    expect(pubPatch.statusCode).toBe(403);

    // Once userB is added to private channel, userB CAN PATCH it
    const addB = await server.app.inject({
      method: "PATCH",
      url: `/api/projects/${projectId}/org/threads/${privChId}`,
      headers: { cookie: adminCookie },
      payload: { addParticipants: [userB.memberId] },
    });
    expect(addB.statusCode).toBe(200);

    const bAllowed = await server.app.inject({
      method: "PATCH",
      url: `/api/projects/${projectId}/org/threads/${privChId}`,
      headers: { cookie: userB.cookie },
      payload: { title: "参与后可改名" },
    });
    expect(bAllowed.statusCode).toBe(200);
    expect(bAllowed.json().thread.title).toBe("参与后可改名");

    // Unauthorized userC (allProjects: false) -> 403 on GET / POST / PATCH / archive
    expect(
      (
        await server.app.inject({
          method: "GET",
          url: `/api/projects/${projectId}/org/threads`,
          headers: { cookie: userC.cookie },
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (
        await server.app.inject({
          method: "POST",
          url: `/api/projects/${projectId}/org/threads`,
          headers: { cookie: userC.cookie },
          payload: { kind: "channel", title: "非法创建" },
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (
        await server.app.inject({
          method: "PATCH",
          url: `/api/projects/${projectId}/org/threads/${pubChId}`,
          headers: { cookie: userC.cookie },
          payload: { title: "非法修改" },
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (
        await server.app.inject({
          method: "POST",
          url: `/api/projects/${projectId}/org/threads/${pubChId}/archive`,
          headers: { cookie: userC.cookie },
        })
      ).statusCode,
    ).toBe(403);
  });

  it("archives and restores threads, filters archived from default list, and blocks posting to archived threads", async () => {
    const { server, adminCookie, botA, projectId } = await bootServer();
    const director = server.ctx.memberProfileService.getProjectDirectorMember(projectId)!;
    const homeThread = server.ctx.orgMessageBus.ensureHomeThread(projectId, director.memberId, "主线程");

    // Cannot archive home thread
    const homeArch = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/org/threads/${homeThread.id}/archive`,
      headers: { cookie: adminCookie },
    });
    expect(homeArch.statusCode).toBe(400);
    expect(homeArch.json().error).toBe("CANNOT_ARCHIVE_HOME_THREAD");

    const chRes = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/org/threads`,
      headers: { cookie: adminCookie },
      payload: { kind: "channel", title: "待归档群", participants: [botA.memberId] },
    });
    expect(chRes.statusCode).toBe(201);
    const chId = chRes.json().thread.id as string;

    // Post message before archiving
    const msgRes = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/org/threads/${chId}/messages`,
      headers: { cookie: adminCookie },
      payload: { msgType: "chat", bodyMd: "归档前消息" },
    });
    expect(msgRes.statusCode).toBe(201);

    // Archive thread
    const arch1 = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/org/threads/${chId}/archive`,
      headers: { cookie: adminCookie },
    });
    expect(arch1.statusCode).toBe(200);
    const archivedAt1 = arch1.json().thread.archivedAt as number;
    expect(archivedAt1).toBeGreaterThan(0);

    // Idempotent second archive preserves original timestamp
    const arch2 = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/org/threads/${chId}/archive`,
      headers: { cookie: adminCookie },
    });
    expect(arch2.statusCode).toBe(200);
    expect(arch2.json().thread.archivedAt).toBe(archivedAt1);

    // Default GET excludes archived thread
    const listDefault = await server.app.inject({
      method: "GET",
      url: `/api/projects/${projectId}/org/threads`,
      headers: { cookie: adminCookie },
    });
    expect(listDefault.statusCode).toBe(200);
    expect((listDefault.json().threads as Array<{ id: string }>).some((t) => t.id === chId)).toBe(false);

    // includeArchived=true includes archived thread
    const listWithArchived = await server.app.inject({
      method: "GET",
      url: `/api/projects/${projectId}/org/threads?includeArchived=true`,
      headers: { cookie: adminCookie },
    });
    expect(listWithArchived.statusCode).toBe(200);
    expect(
      (listWithArchived.json().threads as Array<{ id: string }>).some((t) => t.id === chId),
    ).toBe(true);

    // Posting to archived thread -> 409 THREAD_ARCHIVED; reading still 200
    const blockedPost = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/org/threads/${chId}/messages`,
      headers: { cookie: adminCookie },
      payload: { msgType: "chat", bodyMd: "归档后发送" },
    });
    expect(blockedPost.statusCode).toBe(409);
    expect(blockedPost.json().error).toBe("THREAD_ARCHIVED");

    const readArchived = await server.app.inject({
      method: "GET",
      url: `/api/projects/${projectId}/org/threads/${chId}/messages`,
      headers: { cookie: adminCookie },
    });
    expect(readArchived.statusCode).toBe(200);
    expect(readArchived.json().messages).toHaveLength(1);

    // Restore thread -> reappears in default list
    const restoreRes = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/org/threads/${chId}/restore`,
      headers: { cookie: adminCookie },
    });
    expect(restoreRes.statusCode).toBe(200);
    expect(restoreRes.json().thread.archivedAt).toBeNull();

    const listAfterRestore = await server.app.inject({
      method: "GET",
      url: `/api/projects/${projectId}/org/threads`,
      headers: { cookie: adminCookie },
    });
    expect(listAfterRestore.statusCode).toBe(200);
    expect(
      (listAfterRestore.json().threads as Array<{ id: string }>).some((t) => t.id === chId),
    ).toBe(true);
  });

  it("enforces mentionOnly delivery rules for bots while preserving non-mentionOnly channel behavior", async () => {
    const { server, adminCookie, userB, botA, botB, projectId } = await bootServer();

    // 1. mentionOnly: true channel
    const moRes = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/org/threads`,
      headers: { cookie: adminCookie },
      payload: {
        kind: "channel",
        title: "仅@提及群",
        participants: [userB.memberId, botA.memberId, botB.memberId],
        settings: { mentionOnly: true },
      },
    });
    expect(moRes.statusCode).toBe(201);
    const moId = moRes.json().thread.id as string;

    // Plain chat (no @): bots get NO delivery, human userB gets thread_participant
    const plainMo = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/org/threads/${moId}/messages`,
      headers: { cookie: adminCookie },
      payload: { msgType: "chat", bodyMd: "大家晚上好，同步一下进展" },
    });
    expect(plainMo.statusCode).toBe(201);
    const plainMoDels = plainMo.json().deliveries as Array<{
      recipientMemberId: string;
      reason: string;
      wakeRequested: boolean;
    }>;
    expect(plainMoDels.some((d) => d.recipientMemberId === botA.memberId)).toBe(false);
    expect(plainMoDels.some((d) => d.recipientMemberId === botB.memberId)).toBe(false);
    expect(
      plainMoDels.some(
        (d) => d.recipientMemberId === userB.memberId && d.reason === "thread_participant",
      ),
    ).toBe(true);

    // @botA: only botA gets delivery (reason: mention, wakeRequested: true)
    const mentionMo = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/org/threads/${moId}/messages`,
      headers: { cookie: adminCookie },
      payload: { msgType: "chat", bodyMd: `@${botA.slug} 请复核伤害公式` },
    });
    expect(mentionMo.statusCode).toBe(201);
    const mentionMoDels = mentionMo.json().deliveries as Array<{
      recipientMemberId: string;
      reason: string;
      wakeRequested: boolean;
    }>;
    const botADel = mentionMoDels.find((d) => d.recipientMemberId === botA.memberId);
    expect(botADel).toMatchObject({ reason: "mention", wakeRequested: true });
    expect(mentionMoDels.some((d) => d.recipientMemberId === botB.memberId)).toBe(false);

    // @all in mentionOnly: neither botA nor botB gets ANY delivery; human userB gets all_mention
    const allMo = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/org/threads/${moId}/messages`,
      headers: { cookie: adminCookie },
      payload: { msgType: "chat", bodyMd: "@all 明早十点开会" },
    });
    expect(allMo.statusCode).toBe(201);
    const allMoDels = allMo.json().deliveries as Array<{
      recipientMemberId: string;
      reason: string;
    }>;
    expect(allMoDels.some((d) => d.recipientMemberId === botA.memberId)).toBe(false);
    expect(allMoDels.some((d) => d.recipientMemberId === botB.memberId)).toBe(false);
    expect(
      allMoDels.some((d) => d.recipientMemberId === userB.memberId && d.reason === "all_mention"),
    ).toBe(true);

    // Reply to a message authored by botA WITHOUT @: botA gets NO delivery
    const botAMsg = server.ctx.orgMessageBus.postMessage(
      projectId,
      moId,
      { msgType: "chat", bodyMd: "这是战斗策划Bot的分析结论" },
      { memberId: botA.memberId, isBot: true },
    );
    const replyNoMention = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/org/threads/${moId}/messages`,
      headers: { cookie: adminCookie },
      payload: {
        msgType: "chat",
        replyToMessageId: botAMsg.message.id,
        bodyMd: "收到，我先记录一下",
      },
    });
    expect(replyNoMention.statusCode).toBe(201);
    expect(
      (replyNoMention.json().deliveries as Array<{ recipientMemberId: string }>).some(
        (d) => d.recipientMemberId === botA.memberId,
      ),
    ).toBe(false);

    // Reply to botA WITH @botA: botA gets delivery (reason: mention, wakeRequested: true)
    const replyWithMention = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/org/threads/${moId}/messages`,
      headers: { cookie: adminCookie },
      payload: {
        msgType: "chat",
        replyToMessageId: botAMsg.message.id,
        bodyMd: `@${botA.slug} 请补充暴击系数`,
      },
    });
    expect(replyWithMention.statusCode).toBe(201);
    const replyBotADel = (
      replyWithMention.json().deliveries as Array<{
        recipientMemberId: string;
        reason: string;
        wakeRequested: boolean;
      }>
    ).find((d) => d.recipientMemberId === botA.memberId);
    expect(replyBotADel).toMatchObject({ reason: "mention", wakeRequested: true });

    // 2. Non-mentionOnly channel (explicit false + legacy omitted settings)
    const normalRes = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/org/threads`,
      headers: { cookie: adminCookie },
      payload: {
        kind: "channel",
        title: "普通群聊",
        participants: [userB.memberId, botA.memberId, botB.memberId],
        settings: { mentionOnly: false },
      },
    });
    expect(normalRes.statusCode).toBe(201);
    const normalId = normalRes.json().thread.id as string;

    const plainNormal = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/org/threads/${normalId}/messages`,
      headers: { cookie: adminCookie },
      payload: { msgType: "chat", bodyMd: "普通群聊广播消息" },
    });
    expect(plainNormal.statusCode).toBe(201);
    const normalDels = plainNormal.json().deliveries as Array<{
      recipientMemberId: string;
      reason: string;
      wakeRequested: boolean;
    }>;
    for (const [mid, expectedWake] of [
      [userB.memberId, false],
      [botA.memberId, false],
      [botB.memberId, false],
    ] as const) {
      const del = normalDels.find((d) => d.recipientMemberId === mid);
      expect(del).toMatchObject({ reason: "thread_participant", wakeRequested: expectedWake });
    }
  });

  it("filters by memberId and kinds and derives activeTurnStatus from bot_turns", async () => {
    const { server, adminCookie, adminMemberId, botA, botB, projectId } = await bootServer();

    // Two DM threads with botA (multi-session 1v1), one DM with botB, one channel with botA
    const dm1 = (
      await server.app.inject({
        method: "POST",
        url: `/api/projects/${projectId}/org/threads`,
        headers: { cookie: adminCookie },
        payload: { kind: "dm", title: "botA 会话1", participants: [botA.memberId] },
      })
    ).json().thread;
    const dm2 = (
      await server.app.inject({
        method: "POST",
        url: `/api/projects/${projectId}/org/threads`,
        headers: { cookie: adminCookie },
        payload: { kind: "dm", title: "botA 会话2", participants: [botA.memberId] },
      })
    ).json().thread;
    const dm3 = (
      await server.app.inject({
        method: "POST",
        url: `/api/projects/${projectId}/org/threads`,
        headers: { cookie: adminCookie },
        payload: { kind: "dm", title: "botB 会话1", participants: [botB.memberId] },
      })
    ).json().thread;
    const chA = (
      await server.app.inject({
        method: "POST",
        url: `/api/projects/${projectId}/org/threads`,
        headers: { cookie: adminCookie },
        payload: { kind: "channel", title: "含botA的频道", participants: [botA.memberId] },
      })
    ).json().thread;

    const wiA = server.ctx.workItemService.createWorkItem(
      projectId,
      { title: "BotA 的任务", ownerMemberId: adminMemberId, assigneeMemberId: botA.memberId },
      { memberId: adminMemberId },
    );
    const itemThreadA = server.ctx.orgMessageBus.ensureItemThread(projectId, wiA.id, "BotA 任务线程");

    const wiB = server.ctx.workItemService.createWorkItem(
      projectId,
      { title: "BotB 的任务", ownerMemberId: adminMemberId, assigneeMemberId: botB.memberId },
      { memberId: adminMemberId },
    );
    const itemThreadB = server.ctx.orgMessageBus.ensureItemThread(projectId, wiB.id, "BotB 任务线程");

    // Seed bot_turns for activeTurnStatus derivation
    const now = Date.now();
    const insertTurn = server.ctx.db.prepare(
      `INSERT INTO bot_turns (
         id, project_id, member_id, trigger_kind, thread_id, status, outcome, created_at, updated_at
       ) VALUES (?, ?, ?, 'manual', ?, ?, 'pending', ?, ?)`,
    );
    // dm1 has an earlier running turn AND a newer completed turn -> running wins
    insertTurn.run("turn-dm1-run", projectId, botA.memberId, dm1.id, "running", now - 2000, now - 1000);
    insertTurn.run("turn-dm1-done", projectId, botA.memberId, dm1.id, "completed", now - 500, now);
    // dm2 has only completed
    insertTurn.run("turn-dm2-done", projectId, botA.memberId, dm2.id, "completed", now - 500, now);

    // memberId filter without kinds returns ONLY botA's dm and item threads
    const byMember = await server.app.inject({
      method: "GET",
      url: `/api/projects/${projectId}/org/threads?memberId=${encodeURIComponent(botA.memberId)}`,
      headers: { cookie: adminCookie },
    });
    expect(byMember.statusCode).toBe(200);
    const memberThreads = byMember.json().threads as Array<{
      id: string;
      activeTurnStatus: string | null;
    }>;
    expect(new Set(memberThreads.map((t) => t.id))).toEqual(
      new Set([dm1.id, dm2.id, itemThreadA.id]),
    );
    expect(memberThreads.find((t) => t.id === dm1.id)?.activeTurnStatus).toBe("running");
    expect(memberThreads.find((t) => t.id === dm2.id)?.activeTurnStatus).toBe("completed");
    expect(memberThreads.find((t) => t.id === itemThreadA.id)?.activeTurnStatus).toBeNull();

    // memberId + kinds=dm returns ONLY botA's dm threads
    const byMemberDm = await server.app.inject({
      method: "GET",
      url: `/api/projects/${projectId}/org/threads?memberId=${encodeURIComponent(botA.memberId)}&kinds=dm`,
      headers: { cookie: adminCookie },
    });
    expect(byMemberDm.statusCode).toBe(200);
    expect(new Set((byMemberDm.json().threads as Array<{ id: string }>).map((t) => t.id))).toEqual(
      new Set([dm1.id, dm2.id]),
    );

    // kinds comma-separated AND repeated query param both work
    const kindsCsv = await server.app.inject({
      method: "GET",
      url: `/api/projects/${projectId}/org/threads?kinds=channel,dm`,
      headers: { cookie: adminCookie },
    });
    expect(kindsCsv.statusCode).toBe(200);
    expect(new Set((kindsCsv.json().threads as Array<{ id: string }>).map((t) => t.id))).toEqual(
      new Set([dm1.id, dm2.id, dm3.id, chA.id]),
    );

    const kindsRepeat = await server.app.inject({
      method: "GET",
      url: `/api/projects/${projectId}/org/threads?kinds=channel&kinds=dm`,
      headers: { cookie: adminCookie },
    });
    expect(kindsRepeat.statusCode).toBe(200);
    expect(
      new Set((kindsRepeat.json().threads as Array<{ id: string }>).map((t) => t.id)),
    ).toEqual(new Set([dm1.id, dm2.id, dm3.id, chA.id]));

    // Ensure botB item thread wasn't leaked into botA query
    expect(memberThreads.some((t) => t.id === itemThreadB.id)).toBe(false);

    // Invalid kind -> 400
    const badKind = await server.app.inject({
      method: "GET",
      url: `/api/projects/${projectId}/org/threads?kinds=bad_kind`,
      headers: { cookie: adminCookie },
    });
    expect(badKind.statusCode).toBe(400);
    expect(ListOrgThreadsQuerySchema.safeParse({ kinds: "bad_kind" }).success).toBe(false);
  });

  it("stays backward-compatible with legacy clients omitting new fields", async () => {
    const { server, adminCookie, projectId } = await bootServer();

    const createLegacy = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/org/threads`,
      headers: { cookie: adminCookie },
      payload: { kind: "channel", title: "旧版频道" },
    });
    expect(createLegacy.statusCode).toBe(201);
    const created = createLegacy.json().thread;
    expect(created.description).toBe("");
    expect(created.settings).toEqual({ mentionOnly: false });
    expect(created.archivedAt).toBeNull();
    expect(created.activeTurnStatus).toBeNull();

    const postRes = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/org/threads/${created.id}/messages`,
      headers: { cookie: adminCookie },
      payload: { msgType: "chat", bodyMd: "你好旧客户端" },
    });
    expect(postRes.statusCode).toBe(201);

    const listLegacy = await server.app.inject({
      method: "GET",
      url: `/api/projects/${projectId}/org/threads`,
      headers: { cookie: adminCookie },
    });
    expect(listLegacy.statusCode).toBe(200);
    const listed = (listLegacy.json().threads as Array<Record<string, unknown>>).find(
      (t) => t.id === created.id,
    )!;
    expect(listed.lastMessagePreview).toBe("你好旧客户端");
    expect(listed.unreadCount).toBe(0);
    expect(listed.description).toBe("");
    expect(listed.settings).toEqual({ mentionOnly: false });
    expect(listed.archivedAt).toBeNull();
    expect(listed.activeTurnStatus).toBeNull();

    // Schema parses a legacy OrgThread object missing the 4 new optional fields
    const parsedLegacy = OrgThreadSchema.parse({
      id: "th-legacy",
      projectId: "p-1",
      kind: "channel",
      title: "旧版",
      ownerMemberId: null,
      workItemId: null,
      isPrivate: false,
      participants: [],
      version: 1,
      createdByMemberId: null,
      createdAt: 1,
      updatedAt: 1,
    });
    expect(parsedLegacy.id).toBe("th-legacy");
  });
});

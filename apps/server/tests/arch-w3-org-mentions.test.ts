import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { StructuredMention } from "@gamestudio/protocol";
import { buildServer } from "../src/app.js";
import { loadServerConfig } from "../src/config.js";
import { FakeAcpDriver } from "./helpers/fake-acp-driver.js";

const TEMP_BASE =
  process.env.TMPDIR?.trim() ||
  (fs.existsSync("/Volumes/FData/MacStorage/Temporary/gamestudio")
    ? "/Volumes/FData/MacStorage/Temporary/gamestudio"
    : "/tmp");

describe("Wave 3-3: org_mentions structured write, code-aware fallback & batch IN read hydration (TDD)", () => {
  const cleanups: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    vi.restoreAllMocks();
    while (cleanups.length > 0) {
      await cleanups.pop()!();
    }
  });

  async function bootFixture() {
    fs.mkdirSync(TEMP_BASE, { recursive: true });
    const tmp = fs.mkdtempSync(path.join(TEMP_BASE, "gs-w3-mentions-"));
    cleanups.push(() => fs.rmSync(tmp, { recursive: true, force: true }));

    const server = await buildServer(
      loadServerConfig({
        ...process.env,
        STUDIO_DATA_DIR: tmp,
        STUDIO_HOST: "127.0.0.1",
        STUDIO_PORT: "0",
        STUDIO_ADMIN_USERNAME: "admin",
        STUDIO_ADMIN_PASSWORD: "admin-password-123",
        STUDIO_TOKEN_SECRET: "org-mentions-secret-0123456789abcdef",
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
    const adminCookie = String(loginAdmin.headers["set-cookie"] ?? "").split(";")[0]!;
    const adminMemberId = loginAdmin.json().memberId as string;

    const createUser = async (username: string, displayName: string, allProjects: boolean) => {
      await server.app.inject({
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
      const login = await server.app.inject({
        method: "POST",
        url: "/api/auth/login",
        payload: { username, password: "user-password-123" },
      });
      return {
        userId: login.json().user.id as string,
        memberId: login.json().memberId as string,
        cookie: String(login.headers["set-cookie"] ?? "").split(";")[0]!,
      };
    };

    const devUser = await createUser("dev_user", "周程序", true);
    const codeUser = await createUser("code_bot", "代码机器人", true);
    const fenceUser = await createUser("fence_bot", "围栏机器人", true);
    const outsider = await createUser("outsider_x", "无权成员", false);
    const dupUserA = await createUser("dup_a", "重名同学", true);
    const dupUserB = await createUser("dup_b", "重名同学", true);

    const projRes = await server.app.inject({
      method: "POST",
      url: "/api/projects",
      headers: { cookie: adminCookie },
      payload: {
        slug: "mentions-proj",
        name: "提及引擎测试",
        engineType: "web",
        orgTemplateSlug: "starter-solo",
      },
    });
    const projectId = projRes.json().project.id as string;

    const otherProjRes = await server.app.inject({
      method: "POST",
      url: "/api/projects",
      headers: { cookie: adminCookie },
      payload: {
        slug: "other-proj",
        name: "其他项目",
        engineType: "web",
        orgTemplateSlug: "starter-blank",
      },
    });
    const otherProjectId = otherProjRes.json().project.id as string;
    const otherOnlyUser = await createUser("other_only", "他项目成员", false);
    server.ctx.memberTemplateService.ensureUserAsProjectMember(otherProjectId, otherOnlyUser.userId, {
      orgRole: "member",
      title: "美术",
    });

    for (const [u, title] of [
      [devUser, "主程序"],
      [codeUser, "代码助手"],
      [fenceUser, "围栏助手"],
      [outsider, "外部访客"],
      [dupUserA, "策划A"],
      [dupUserB, "策划B"],
    ] as const) {
      server.ctx.memberTemplateService.ensureUserAsProjectMember(projectId, u.userId, {
        orgRole: "member",
        title,
      });
    }

    // Ensure unique slugs so slug matching vs displayName collision can be tested cleanly
    server.db.prepare("UPDATE members SET slug = 'dev-zhou' WHERE id = ?").run(devUser.memberId);
    server.db.prepare("UPDATE members SET slug = 'code_bot' WHERE id = ?").run(codeUser.memberId);
    server.db.prepare("UPDATE members SET slug = 'fence_bot' WHERE id = ?").run(fenceUser.memberId);
    server.db.prepare("UPDATE members SET slug = 'dup-a' WHERE id = ?").run(dupUserA.memberId);
    server.db.prepare("UPDATE members SET slug = 'dup-b' WHERE id = ?").run(dupUserB.memberId);

    const chRes = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/org/threads`,
      headers: { cookie: adminCookie },
      payload: { kind: "channel", title: "研发群聊" },
    });
    const channelId = chRes.json().thread.id as string;

    return {
      server,
      adminCookie,
      adminMemberId,
      projectId,
      otherProjectId,
      channelId,
      devUser,
      codeUser,
      fenceUser,
      outsider,
      otherOnlyUser,
      dupUserA,
      dupUserB,
    };
  }

  it("writes validated structured mentions[], rejects malformed mentions with 400, and enforces project access ACL", async () => {
    const { server, adminCookie, projectId, channelId, devUser, outsider, otherOnlyUser } =
      await bootFixture();

    // Malformed mentions rejected
    const badRes = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/org/threads/${channelId}/messages`,
      headers: { cookie: adminCookie },
      payload: {
        msgType: "chat",
        bodyMd: "测试非法 mentions",
        mentions: [{ id: "", kind: "invalid", handle: "", displayLabel: "" }],
      },
    });
    expect(badRes.statusCode).toBe(400);

    // Valid top-level structured mentions + ACL check against outsider and cross-project user
    const bodyMd = "请 @dev-zhou 与 @无权成员 以及 @他项目成员 和 @WI-42 跟进";
    const mentionsInput: StructuredMention[] = [
      {
        id: devUser.memberId,
        kind: "member",
        handle: "@dev-zhou",
        displayLabel: "周程序",
        offset: bodyMd.indexOf("@dev-zhou"),
        length: "@dev-zhou".length,
      },
      {
        id: outsider.memberId,
        kind: "member",
        handle: "@无权成员",
        displayLabel: "无权成员",
        offset: bodyMd.indexOf("@无权成员"),
        length: "@无权成员".length,
      },
      {
        id: otherOnlyUser.memberId,
        kind: "member",
        handle: "@他项目成员",
        displayLabel: "他项目成员",
        offset: bodyMd.indexOf("@他项目成员"),
        length: "@他项目成员".length,
      },
      {
        id: "WI-42",
        kind: "task",
        handle: "@WI-42",
        displayLabel: "WI-42",
        offset: bodyMd.indexOf("@WI-42"),
        length: "@WI-42".length,
      },
    ];

    const res = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/org/threads/${channelId}/messages`,
      headers: { cookie: adminCookie },
      payload: {
        msgType: "question",
        bodyMd,
        mentions: mentionsInput,
      },
    });
    expect(res.statusCode).toBe(201);
    const json = res.json();
    const msgId = json.message.id as string;

    // org_mentions persisted for member mentions only (task stays in payload.mentions)
    const dbMentions = server.db
      .prepare("SELECT mention_kind, mention_key, resolved_member_id FROM org_mentions WHERE message_id = ?")
      .all(msgId) as Array<{
      mention_kind: string;
      mention_key: string;
      resolved_member_id: string | null;
    }>;
    expect(dbMentions.some((r) => r.resolved_member_id === devUser.memberId)).toBe(true);
    expect(dbMentions.some((r) => r.mention_kind === "task")).toBe(false);

    // Deliveries strictly exclude unauthorized outsider and cross-project user
    const deliveries = json.deliveries as Array<{ recipientMemberId: string }>;
    expect(deliveries.some((d) => d.recipientMemberId === devUser.memberId)).toBe(true);
    expect(deliveries.some((d) => d.recipientMemberId === outsider.memberId)).toBe(false);
    expect(deliveries.some((d) => d.recipientMemberId === otherOnlyUser.memberId)).toBe(false);

    // Returned message includes hydrated mentions with exact offsets
    const hydrated = json.message.mentions as StructuredMention[];
    expect(hydrated).toHaveLength(4);
    expect(hydrated.find((m) => m.id === devUser.memberId)).toMatchObject({
      offset: bodyMd.indexOf("@dev-zhou"),
      length: "@dev-zhou".length,
      displayLabel: "周程序",
    });
    expect(hydrated.find((m) => m.id === "WI-42")).toMatchObject({
      kind: "task",
      handle: "@WI-42",
    });
  });

  it("protects against duplicate displayName collisions for structured and plain-text mentions", async () => {
    const { server, adminCookie, projectId, channelId, dupUserA, dupUserB } = await bootFixture();

    // Structured mention explicitly targets dupUserA even though dupUserB was inserted later
    const structBody = "请 @重名同学 处理方案 A";
    const structRes = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/org/threads/${channelId}/messages`,
      headers: { cookie: adminCookie },
      payload: {
        msgType: "question",
        bodyMd: structBody,
        payload: {
          mentions: [
            {
              id: dupUserA.memberId,
              kind: "member",
              handle: "@重名同学",
              displayLabel: "重名同学",
              offset: structBody.indexOf("@重名同学"),
              length: "@重名同学".length,
            },
          ],
        },
      },
    });
    expect(structRes.statusCode).toBe(201);
    const structDeliveries = structRes.json().deliveries as Array<{ recipientMemberId: string }>;
    expect(structDeliveries.some((d) => d.recipientMemberId === dupUserA.memberId)).toBe(true);
    expect(structDeliveries.some((d) => d.recipientMemberId === dupUserB.memberId)).toBe(false);

    // Ambiguous plain-text fallback does NOT silently overwrite to deliver to dupUserB
    const plainRes = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/org/threads/${channelId}/messages`,
      headers: { cookie: adminCookie },
      payload: {
        msgType: "question",
        bodyMd: "纯文本 @重名同学 请看",
      },
    });
    expect(plainRes.statusCode).toBe(201);
    const plainDeliveries = plainRes.json().deliveries as Array<{ recipientMemberId: string }>;
    expect(plainDeliveries.some((d) => d.recipientMemberId === dupUserA.memberId)).toBe(false);
    expect(plainDeliveries.some((d) => d.recipientMemberId === dupUserB.memberId)).toBe(false);
  });

  it("skips mentions inside fenced code blocks and inline code during fallback parsing and records exact offsets", async () => {
    const { server, adminCookie, projectId, channelId, devUser, codeUser, fenceUser } =
      await bootFixture();

    const bodyMd = "请 @dev-zhou 看 `@code_bot` 和\n```ts\nconst x = \"@fence_bot\";\n```";
    const res = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/org/threads/${channelId}/messages`,
      headers: { cookie: adminCookie },
      payload: { msgType: "question", bodyMd },
    });
    expect(res.statusCode).toBe(201);
    const msg = res.json().message;
    const deliveries = res.json().deliveries as Array<{ recipientMemberId: string }>;

    expect(deliveries.some((d) => d.recipientMemberId === devUser.memberId)).toBe(true);
    expect(deliveries.some((d) => d.recipientMemberId === codeUser.memberId)).toBe(false);
    expect(deliveries.some((d) => d.recipientMemberId === fenceUser.memberId)).toBe(false);

    const dbRows = server.db
      .prepare("SELECT mention_key, resolved_member_id FROM org_mentions WHERE message_id = ?")
      .all(msg.id) as Array<{ mention_key: string; resolved_member_id: string | null }>;
    expect(dbRows).toHaveLength(1);
    expect(dbRows[0]!.resolved_member_id).toBe(devUser.memberId);

    const mentions = msg.mentions as StructuredMention[];
    expect(mentions).toHaveLength(1);
    expect(bodyMd.slice(mentions[0]!.offset!, mentions[0]!.offset! + mentions[0]!.length!)).toBe(
      "@dev-zhou",
    );
  });

  it("hydrates org_mentions in ONE batch IN query (zero N+1) for message list, detail ?messageId=, and /api/org/inbox", async () => {
    const { server, adminCookie, projectId, channelId, devUser } = await bootFixture();

    for (let i = 0; i < 12; i += 1) {
      const r = await server.app.inject({
        method: "POST",
        url: `/api/projects/${projectId}/org/threads/${channelId}/messages`,
        headers: { cookie: adminCookie },
        payload: { msgType: "chat", bodyMd: `第 ${i} 条提醒 @dev-zhou 检查` },
      });
      expect(r.statusCode).toBe(201);
    }

    // Legacy message row with empty payload_json and org_mentions row only
    const legacyMsgId = "omsg-legacy-test-1";
    const legacyBody = "历史消息 @dev-zhou 核对";
    const now = Date.now();
    server.db
      .prepare(
        `INSERT INTO org_messages (
           id, project_id, thread_id, msg_type, author_member_id, author_user_id,
           subject, body_md, payload_json, hop_count, version, created_at
         ) VALUES (?, ?, ?, 'chat', NULL, NULL, '', ?, '{}', 0, 1, ?)`,
      )
      .run(legacyMsgId, projectId, channelId, legacyBody, now + 100);
    server.db
      .prepare(
        `INSERT INTO org_mentions (
           id, project_id, message_id, mention_kind, mention_key, resolved_member_id, created_at
         ) VALUES ('omnt-legacy-1', ?, ?, 'member', 'dev-zhou', ?, ?)`,
      )
      .run(projectId, legacyMsgId, devUser.memberId, now + 100);
    server.db
      .prepare(
        `INSERT INTO org_deliveries (
           id, project_id, thread_id, message_id, recipient_member_id, recipient_user_id,
           reason, wake_requested, status, version, created_at, updated_at
         ) VALUES ('odel-legacy-1', ?, ?, ?, ?, ?, 'mention', 1, 'unread', 1, ?, ?)`,
      )
      .run(projectId, channelId, legacyMsgId, devUser.memberId, devUser.userId, now + 100, now + 100);

    // Rename member (both users & members table, matching real rename flow) to verify fresh displayLabel hydration
    server.db.prepare("UPDATE users SET display_name = '周程序-已改名' WHERE id = ?").run(devUser.userId);
    server.db.prepare("UPDATE members SET display_name = '周程序-已改名' WHERE id = ?").run(devUser.memberId);

    // Spy on prepare to enforce single IN query (zero N+1)
    const originalPrepare = server.db.prepare.bind(server.db);
    let orgMentionsSelectCount = 0;
    vi.spyOn(server.db, "prepare").mockImplementation(((sql: string) => {
      if (/FROM\s+org_mentions/i.test(sql)) {
        orgMentionsSelectCount += 1;
      }
      return originalPrepare(sql);
    }) as typeof server.db.prepare);

    const listRes = await server.app.inject({
      method: "GET",
      url: `/api/projects/${projectId}/org/threads/${channelId}/messages`,
      headers: { cookie: adminCookie },
    });
    expect(listRes.statusCode).toBe(200);
    expect(orgMentionsSelectCount).toBe(1);

    const listMessages = listRes.json().messages as Array<{
      id: string;
      bodyMd: string;
      mentions?: StructuredMention[];
    }>;
    expect(listMessages.length).toBe(13);
    for (const m of listMessages) {
      expect(m.mentions?.length).toBe(1);
      expect(m.mentions![0]!.id).toBe(devUser.memberId);
      expect(m.mentions![0]!.displayLabel).toBe("周程序-已改名");
      expect(
        m.bodyMd.slice(m.mentions![0]!.offset!, m.mentions![0]!.offset! + m.mentions![0]!.length!),
      ).toBe("@dev-zhou");
    }

    // Detail query via ?messageId=
    const detailRes = await server.app.inject({
      method: "GET",
      url: `/api/projects/${projectId}/org/threads/${channelId}/messages?messageId=${legacyMsgId}`,
      headers: { cookie: adminCookie },
    });
    expect(detailRes.statusCode).toBe(200);
    expect(detailRes.json().message.id).toBe(legacyMsgId);
    expect(detailRes.json().message.mentions).toEqual([
      expect.objectContaining({
        id: devUser.memberId,
        kind: "member",
        handle: "@dev-zhou",
        displayLabel: "周程序-已改名",
        offset: legacyBody.indexOf("@dev-zhou"),
        length: "@dev-zhou".length,
      }),
    ]);

    // Inbox query also hydrates mentions
    const inboxRes = await server.app.inject({
      method: "GET",
      url: "/api/org/inbox",
      headers: { cookie: devUser.cookie },
    });
    expect(inboxRes.statusCode).toBe(200);
    const inboxLegacy = (inboxRes.json().deliveries as Array<{ message: { id: string; mentions?: StructuredMention[] } }>).find(
      (d) => d.message.id === legacyMsgId,
    );
    expect(inboxLegacy?.message.mentions).toHaveLength(1);
    expect(inboxLegacy?.message.mentions?.[0]?.displayLabel).toBe("周程序-已改名");
  });
});

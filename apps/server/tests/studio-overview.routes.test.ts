import fs from "node:fs";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { afterEach, describe, expect, it } from "vitest";
import { DAY_MS, StudioOverviewResponseSchema } from "@gamestudio/protocol";
import { buildServer } from "../src/app.js";
import { loadServerConfig } from "../src/config.js";
import { StudioOverviewService } from "../src/services/studio-overview-service.js";
import { FakeAcpDriver } from "./helpers/fake-acp-driver.js";

const TEMP_BASE =
  process.env.TMPDIR?.trim() ||
  (fs.existsSync("/Volumes/FData/MacStorage/Temporary/gamestudio")
    ? "/Volumes/FData/MacStorage/Temporary/gamestudio"
    : "/tmp");

describe("GET /api/studio/overview", () => {
  const cleanups: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()!();
    }
  });

  async function bootServer() {
    fs.mkdirSync(TEMP_BASE, { recursive: true });
    const tmp = fs.mkdtempSync(path.join(TEMP_BASE, "gs-studio-overview-"));
    cleanups.push(() => fs.rmSync(tmp, { recursive: true, force: true }));
    const server = await buildServer(
      loadServerConfig({
        ...process.env,
        STUDIO_DATA_DIR: tmp,
        STUDIO_HOST: "127.0.0.1",
        STUDIO_PORT: "0",
        STUDIO_ADMIN_USERNAME: "admin",
        STUDIO_ADMIN_PASSWORD: "admin-password-123",
        STUDIO_TOKEN_SECRET: "studio-overview-secret-0123456789abcdef",
        STUDIO_DISCOVERY_ENABLED: "false",
      }),
      { runtimeDriver: new FakeAcpDriver(), deferBackgroundStart: true },
    );
    cleanups.push(() => server.close());

    const loginAdmin = await server.app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: {
        username: "admin",
        password: "admin-password-123",
        clientMode: "app",
      },
    });
    expect(loginAdmin.statusCode).toBe(200);
    const adminJson = loginAdmin.json();
    const adminToken = adminJson.sessionToken as string;
    const adminMemberId = adminJson.memberId as string;
    const adminUser = server.ctx.authService.getUserById(adminJson.user.id)!;

    async function createUser(
      username: string,
      displayName: string,
      projectIds: string[],
    ) {
      const res = await server.app.inject({
        method: "POST",
        url: "/api/users",
        headers: { authorization: `Bearer ${adminToken}` },
        payload: {
          username,
          displayName,
          password: "user-password-123",
          role: "member",
          allProjects: false,
          permissions: ["view", "discuss", "task_manage"],
          projectAccess: projectIds.map((projectId) => ({ projectId })),
          mustChangePassword: false,
        },
      });
      expect(res.statusCode).toBe(201);
      const login = await server.app.inject({
        method: "POST",
        url: "/api/auth/login",
        payload: {
          username,
          password: "user-password-123",
          clientMode: "app",
        },
      });
      expect(login.statusCode).toBe(200);
      return {
        userId: login.json().user.id as string,
        memberId: login.json().memberId as string,
        token: login.json().sessionToken as string,
      };
    }

    async function createProject(input: {
      slug: string;
      name: string;
      engineType?: "unity" | "godot" | "web" | "unreal" | "custom";
      description?: string;
      status?: "active" | "paused" | "archived";
      settings?: Record<string, unknown>;
      orgTemplateSlug?: string;
    }) {
      const res = await server.app.inject({
        method: "POST",
        url: "/api/projects",
        headers: { authorization: `Bearer ${adminToken}` },
        payload: {
          slug: input.slug,
          name: input.name,
          engineType: input.engineType ?? "web",
          description: input.description ?? "",
          status: input.status ?? "active",
          settings: input.settings ?? {},
          ...(input.orgTemplateSlug
            ? { orgTemplateSlug: input.orgTemplateSlug }
            : {}),
        },
      });
      expect(res.statusCode).toBe(201);
      return res.json().project as { id: string; slug: string; name: string };
    }

    async function createWorkItem(
      projectId: string,
      payload: Record<string, unknown>,
    ) {
      const res = await server.app.inject({
        method: "POST",
        url: `/api/projects/${projectId}/work-items`,
        headers: { authorization: `Bearer ${adminToken}` },
        payload: {
          ownerMemberId: adminMemberId,
          ...payload,
        },
      });
      expect(res.statusCode).toBe(201);
      return res.json().item as {
        id: string;
        number: number;
        version: number;
        title: string;
      };
    }

    function ensureBotMember(
      projectId: string,
      memberId: string,
      displayName: string,
      avatar: Record<string, unknown> = { presetId: "b01", tone: "slate" },
    ) {
      const now = Date.now();
      server.db
        .prepare(
          `INSERT OR IGNORE INTO members (
             id, kind, slug, display_name, avatar_json, is_active, created_at, updated_at
           ) VALUES (?, 'bot', ?, ?, ?, 1, ?, ?)`,
        )
        .run(
          memberId,
          `slug-${memberId}`,
          displayName,
          JSON.stringify(avatar),
          now,
          now,
        );
      server.db
        .prepare(
          `INSERT OR IGNORE INTO project_members (
             id, project_id, member_id, org_role, title, enabled, joined_at
           ) VALUES (?, ?, ?, 'specialist', '测试专员', 1, ?)`,
        )
        .run(`pm-${projectId}-${memberId}`, projectId, memberId, now);
    }

    return {
      server,
      adminToken,
      adminMemberId,
      adminUser,
      createUser,
      createProject,
      createWorkItem,
      ensureBotMember,
    };
  }

  it("returns 401 without auth, 400 on unknown filter, and valid schema for supported filters", async () => {
    const { server, adminToken } = await bootServer();

    const unauth = await server.app.inject({
      method: "GET",
      url: "/api/studio/overview",
    });
    expect(unauth.statusCode).toBe(401);

    const invalid = await server.app.inject({
      method: "GET",
      url: "/api/studio/overview?filter=unknown",
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(invalid.statusCode).toBe(400);

    for (const qs of [
      "",
      "?filter=all",
      "?filter=attention",
      "?filter=running",
      "?filter=needs_you",
    ]) {
      const res = await server.app.inject({
        method: "GET",
        url: `/api/studio/overview${qs}`,
        headers: { authorization: `Bearer ${adminToken}` },
      });
      expect(res.statusCode).toBe(200);
      const parsed = StudioOverviewResponseSchema.parse(res.json());
      expect(parsed.projects).toEqual([]);
      expect(parsed.needsYouWorkItems).toEqual([]);
      expect(parsed.totals.todaySpendUsd).toBeNull();
      expect(parsed.totals.budgetRemainingPct).toBeNull();
    }
  });

  it("isolates projects, totals, costs, and needsYouWorkItems by getAccessibleProjectIds", async () => {
    const {
      server,
      adminToken,
      adminMemberId,
      createUser,
      createProject,
      createWorkItem,
      ensureBotMember,
    } = await bootServer();
    const now = Date.now();

    const projA = await createProject({
      slug: "proj-a",
      name: "项目甲",
      engineType: "unity",
    });
    const projB = await createProject({
      slug: "proj-b",
      name: "项目乙",
      engineType: "godot",
    });

    ensureBotMember(projA.id, "bot-a-1", "甲一号");
    ensureBotMember(projB.id, "bot-b-1", "乙一号");

    const wiA = await createWorkItem(projA.id, {
      title: "甲待拍板",
      priority: "p0",
    });
    const askA = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projA.id}/work-items/${wiA.id}/ask-human`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        expectedVersion: wiA.version,
        question: "甲选择哪个方案？",
        options: [{ id: "a", label: "方案 A", recommended: true }],
      },
    });
    expect(askA.statusCode).toBe(200);

    const wiB = await createWorkItem(projB.id, {
      title: "乙待拍板",
      priority: "p1",
    });
    const askB = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projB.id}/work-items/${wiB.id}/ask-human`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        expectedVersion: wiB.version,
        question: "乙选择哪个方案？",
        options: [{ id: "b", label: "方案 B" }],
      },
    });
    expect(askB.statusCode).toBe(200);

    server.db
      .prepare(
        `INSERT INTO bot_turns (
           id, project_id, member_id, trigger_kind, status, estimated_cost_usd, created_at, updated_at
         ) VALUES
           ('turn-a', ?, 'bot-a-1', 'manual', 'running', 2.5, ?, ?),
           ('turn-b', ?, 'bot-b-1', 'manual', 'running', 9.5, ?, ?)`,
      )
      .run(projA.id, now, now, projB.id, now, now);

    const scopedUser = await createUser("scoped_u", "受限成员", [projA.id]);
    const outsiderUser = await createUser("outsider_u", "外部成员", []);

    const adminRes = await server.app.inject({
      method: "GET",
      url: "/api/studio/overview",
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(adminRes.statusCode).toBe(200);
    const adminBody = StudioOverviewResponseSchema.parse(adminRes.json());
    expect(adminBody.projects.map((p) => p.pulse.id).sort()).toEqual(
      [projA.id, projB.id].sort(),
    );
    expect(adminBody.needsYouWorkItems).toHaveLength(2);
    expect(adminBody.totals.runningAgents).toBe(2);
    expect(adminBody.totals.needsYou).toBe(2);
    expect(adminBody.totals.todaySpendUsd).toBe(12);

    const scopedRes = await server.app.inject({
      method: "GET",
      url: "/api/studio/overview",
      headers: { authorization: `Bearer ${scopedUser.token}` },
    });
    expect(scopedRes.statusCode).toBe(200);
    const scopedBody = StudioOverviewResponseSchema.parse(scopedRes.json());
    expect(scopedBody.projects.map((p) => p.pulse.id)).toEqual([projA.id]);
    expect(scopedBody.needsYouWorkItems.map((i) => i.projectId)).toEqual([
      projA.id,
    ]);
    expect(scopedBody.totals.totalProjects).toBe(1);
    expect(scopedBody.totals.runningAgents).toBe(1);
    expect(scopedBody.totals.needsYou).toBe(1);
    expect(scopedBody.totals.todaySpendUsd).toBe(2.5);

    const outsiderRes = await server.app.inject({
      method: "GET",
      url: "/api/studio/overview",
      headers: { authorization: `Bearer ${outsiderUser.token}` },
    });
    expect(outsiderRes.statusCode).toBe(200);
    const outsiderBody = StudioOverviewResponseSchema.parse(outsiderRes.json());
    expect(outsiderBody.projects).toEqual([]);
    expect(outsiderBody.needsYouWorkItems).toEqual([]);
    expect(outsiderBody.totals.activeProjects).toBe(0);
    expect(outsiderBody.totals.runningAgents).toBe(0);
    expect(outsiderBody.totals.needsYou).toBe(0);
    expect(outsiderBody.totals.todaySpendUsd).toBeNull();
    expect(outsiderBody.totals.budgetRemainingPct).toBeNull();
    expect(adminMemberId).toBeTruthy();
  });

  it("aggregates milestones, key items, digests, running members, deduped needsYou, and null costs accurately", async () => {
    const {
      server,
      adminToken,
      adminMemberId,
      createProject,
      createWorkItem,
      ensureBotMember,
    } = await bootServer();
    const now = Date.now();
    const yesterday = now - 2 * DAY_MS;

    const projFull = await createProject({
      slug: "star",
      name: "星际幸存者",
      engineType: "unity",
      description: "肉鸽动作",
      settings: { icon: "star", color: "slate" },
      orgTemplateSlug: "starter-solo",
    });
    const projAutoMs = await createProject({
      slug: "mist",
      name: "雾岛侦探社",
      engineType: "godot",
    });
    const projEmpty = await createProject({
      slug: "empty",
      name: "空项目",
      engineType: "web",
      status: "paused",
    });

    ensureBotMember(projFull.id, "bot-worker-1", "周程序", {
      presetId: "b02",
      tone: "sage",
    });

    // Manual milestone + key item selection (needs_you > 重点 > p0 > dueAt)
    const msFull = await createWorkItem(projFull.id, {
      title: "M2 核心战斗闭环",
      itemType: "milestone",
      isMilestone: true,
      progressPct: 64,
      dueAt: now + 4 * DAY_MS,
    });
    await createWorkItem(projFull.id, {
      title: "普通待办",
      priority: "p2",
      milestoneId: msFull.id,
    });
    const keyMarked = await createWorkItem(projFull.id, {
      title: "关键压测",
      priority: "p1",
      labels: ["重点"],
      milestoneId: msFull.id,
    });
    const nyItem = await createWorkItem(projFull.id, {
      title: "武器合成公式二选一",
      priority: "p0",
      milestoneId: msFull.id,
    });

    // Seed a pending decision_card linked to nyItem AND one unlinked pending decision_card
    server.db
      .prepare(
        `INSERT INTO dispatch_messages (
           id, project_id, role, kind, content_md, status, created_at
         ) VALUES
           ('dm-linked', ?, 'dispatcher', 'decision_card', '关联决策卡', 'pending_decision', ?),
           ('dm-unlinked', ?, 'dispatcher', 'decision_card', '独立决策卡', 'pending_decision', ?)`,
      )
      .run(projFull.id, now, projFull.id, now);
    server.db
      .prepare(
        `UPDATE work_items
         SET status = 'needs_you',
             needs_you_member_id = ?,
             needs_you_payload_json = ?,
             updated_at = ?
         WHERE id = ?`,
      )
      .run(
        adminMemberId,
        JSON.stringify({
          question: "选择高爆发还是续航？",
          comment: "模拟 5000 局",
          options: [
            { id: "a", label: "高爆发", recommended: true },
            { id: "b", label: "续航" },
          ],
          dispatchMessageId: "dm-linked",
        }),
        now,
        nyItem.id,
      );

    // Home thread director digest message
    server.db
      .prepare(
        `INSERT INTO org_threads (
           id, project_id, kind, title, owner_member_id, participants_json, created_at, updated_at
         ) VALUES ('thr-home-full', ?, 'home', '星领对话', 'bot-worker-1', '[]', ?, ?)`,
      )
      .run(projFull.id, now, now);
    server.db
      .prepare(
        `INSERT INTO org_messages (
           id, project_id, thread_id, msg_type, author_member_id, subject, body_md, payload_json, created_at
         ) VALUES (
           'msg-digest-full', ?, 'thr-home-full', 'report', 'bot-worker-1',
           '星领日报', '# 今日摘要\n武器合成与压测已就绪，等你拍板。', '{"isDigest":true}', ?
         )`,
      )
      .run(projFull.id, now - 1000);

    // Duplicate running member across BOTH bot_turns and orca_worker_jobs
    server.db
      .prepare(
        `INSERT INTO bot_turns (
           id, project_id, member_id, trigger_kind, status, estimated_cost_usd, created_at, updated_at
         ) VALUES
           ('turn-full-today', ?, 'bot-worker-1', 'manual', 'running', 4.0, ?, ?),
           ('turn-full-yday', ?, 'bot-worker-1', 'manual', 'completed', 99.0, ?, ?)`,
      )
      .run(projFull.id, now, now, projFull.id, yesterday, yesterday);
    server.db
      .prepare(
        `INSERT INTO orca_worker_jobs (
           id, project_id, orca_environment, task_title, role_label, agent_id,
           worktree_mode, spec_md, depends_on_job_ids_json, attempt_no, status,
           owner_member_id, cost_usd, created_at, updated_at
         ) VALUES
           ('job-full-run', ?, 'local', '波次压测', '开发', 'antigravity', 'isolated_worktree', 'spec', '[]', 1, 'running', 'bot-worker-1', 8.0, ?, ?),
           ('job-full-yday', ?, 'local', '昨日任务', '开发', 'antigravity', 'isolated_worktree', 'spec', '[]', 1, 'done', 'bot-worker-1', 50.0, ?, ?)`,
      )
      .run(projFull.id, now, now, projFull.id, yesterday, yesterday);

    // Auto-derived milestone progress (1 of 2 children done -> 50%) + zero-cost subscription rows -> null
    const msAuto = await createWorkItem(projAutoMs.id, {
      title: "M1 序章",
      itemType: "milestone",
      isMilestone: true,
      progressPct: 0,
    });
    const childDone = await createWorkItem(projAutoMs.id, {
      title: "序章脚本",
      milestoneId: msAuto.id,
    });
    await server.app.inject({
      method: "POST",
      url: `/api/projects/${projAutoMs.id}/work-items/${childDone.id}/transition`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { expectedVersion: childDone.version, toStatus: "done" },
    });
    await createWorkItem(projAutoMs.id, {
      title: "序章立绘",
      priority: "p1",
      labels: ["重点"],
      milestoneId: msAuto.id,
    });
    // Zero-cost subscription CLI records must NOT produce 0
    server.db
      .prepare(
        `INSERT INTO bot_turns (
           id, project_id, member_id, trigger_kind, status, estimated_cost_usd, created_at, updated_at
         ) VALUES ('turn-zero', ?, 'bot-worker-1', 'manual', 'completed', 0, ?, ?)`,
      )
      .run(projAutoMs.id, now, now);
    // Fallback digest from project_dispatch_threads.latest_digest
    server.db
      .prepare(
        `INSERT INTO project_dispatch_threads (
           project_id, orca_environment, status, active_goal, latest_digest, created_at, updated_at
         ) VALUES (?, 'local', 'idle', '', '来自总控线程的摘要', ?, ?)`,
      )
      .run(projAutoMs.id, now, now - 500);

    // Set studio daily budget = 50; today total spend = 4 + 8 = 12 => remaining 76%
    server.db
      .prepare(
        `INSERT INTO studio_settings (id, daily_budget_usd, updated_at)
         VALUES ('default', 50, ?)
         ON CONFLICT(id) DO UPDATE SET daily_budget_usd = excluded.daily_budget_usd, updated_at = excluded.updated_at`,
      )
      .run(now);

    const res = await server.app.inject({
      method: "GET",
      url: "/api/studio/overview",
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(res.statusCode).toBe(200);
    const body = StudioOverviewResponseSchema.parse(res.json());

    const fullCard = body.projects.find((c) => c.pulse.id === projFull.id)!;
    expect(fullCard.pulse.name).toBe("星际幸存者");
    expect(fullCard.pulse.projectName).toBe("星际幸存者");
    expect(fullCard.pulse.projectId).toBe(projFull.id);
    expect(fullCard.pulse.description).toBe("肉鸽动作");
    expect(fullCard.pulse.icon).toBe("star");
    expect(fullCard.pulse.color).toBe("slate");
    expect(fullCard.pulse.active).toBe(true);
    expect(fullCard.milestone).toMatchObject({
      id: msFull.id,
      title: "M2 核心战斗闭环",
      progressPct: 64,
    });
    expect(fullCard.keyItem).toMatchObject({
      id: nyItem.id,
      key: `WI-${nyItem.number}`,
      title: "武器合成公式二选一",
      priority: "p0",
      status: "needs_you",
    });
    expect(fullCard.directorSnippet?.text).toContain("武器合成与压测已就绪");
    expect(fullCard.directorSnippet?.at).toBe(now - 1000);
    // Deduplicated across bot_turns + orca_worker_jobs
    expect(fullCard.runningMembers).toHaveLength(1);
    expect(fullCard.runningMembers[0]).toMatchObject({
      memberId: "bot-worker-1",
      displayName: "周程序",
      kind: "bot",
    });
    // 1 needs_you work item + 1 unlinked decision_card (dm-linked deduped)
    expect(fullCard.needsYouCount).toBe(2);
    expect(fullCard.todaySpendUsd).toBe(12);
    expect(fullCard.health).toBe("attention");
    expect(keyMarked.id).toBeTruthy();

    const autoCard = body.projects.find((c) => c.pulse.id === projAutoMs.id)!;
    expect(autoCard.milestone?.progressPct).toBe(50);
    expect(autoCard.todaySpendUsd).toBeNull();
    expect(autoCard.directorSnippet?.text).toBe("来自总控线程的摘要");
    expect(autoCard.keyItem?.title).toBe("序章立绘");

    const emptyCard = body.projects.find((c) => c.pulse.id === projEmpty.id)!;
    expect(emptyCard.milestone).toBeNull();
    expect(emptyCard.keyItem).toBeNull();
    expect(emptyCard.directorSnippet).toBeNull();
    expect(emptyCard.runningMembers).toEqual([]);
    expect(emptyCard.todaySpendUsd).toBeNull();
    expect(emptyCard.pulse.active).toBe(false);
    expect(emptyCard.pulse.projectStatus).toBe("paused");
    expect(emptyCard.health).toBe("idle");

    expect(body.totals.todaySpendUsd).toBe(12);
    expect(body.totals.budgetRemainingPct).toBe(76);
    expect(body.totals.activeProjects).toBe(2);
    expect(body.totals.totalProjects).toBe(3);

    expect(body.needsYouWorkItems).toHaveLength(1);
    expect(body.needsYouWorkItems[0]).toMatchObject({
      id: nyItem.id,
      projectId: projFull.id,
      projectName: "星际幸存者",
      projectSlug: "star",
      key: `WI-${nyItem.number}`,
      status: "needs_you",
      source: "work_item",
      question: "选择高爆发还是续航？",
    });
    expect(body.needsYouWorkItems[0]?.options).toHaveLength(2);
  });

  it("derives health classes and filters all/attention/running/needs_you properly", async () => {
    const {
      server,
      adminToken,
      adminMemberId,
      createProject,
      createWorkItem,
      ensureBotMember,
    } = await bootServer();
    const now = Date.now();

    const p1 = await createProject({ slug: "p1", name: "P1 待拍板兼运行" });
    const p2 = await createProject({ slug: "p2", name: "P2 阻塞风险" });
    const p3 = await createProject({ slug: "p3", name: "P3 运行正常" });
    const p4 = await createProject({ slug: "p4", name: "P4 空闲" });

    ensureBotMember(p1.id, "bot-p1", "P1执行");
    ensureBotMember(p3.id, "bot-p3", "P3执行");

    const wi1 = await createWorkItem(p1.id, { title: "拍板任务" });
    server.db
      .prepare(
        `UPDATE work_items SET status = 'needs_you', needs_you_member_id = ?, needs_you_payload_json = ? WHERE id = ?`,
      )
      .run(adminMemberId, JSON.stringify({ question: "请拍板" }), wi1.id);
    server.db
      .prepare(
        `INSERT INTO bot_turns (id, project_id, member_id, trigger_kind, status, created_at, updated_at)
         VALUES ('t-p1', ?, 'bot-p1', 'manual', 'running', ?, ?)`,
      )
      .run(p1.id, now, now);

    const wi2 = await createWorkItem(p2.id, { title: "受阻任务" });
    server.db
      .prepare(
        `UPDATE work_items SET status = 'blocked', blocked_reason = '外部依赖' WHERE id = ?`,
      )
      .run(wi2.id);

    server.db
      .prepare(
        `INSERT INTO orca_worker_jobs (
           id, project_id, orca_environment, task_title, role_label, agent_id,
           worktree_mode, spec_md, depends_on_job_ids_json, attempt_no, status,
           owner_member_id, created_at, updated_at
         ) VALUES ('j-p3', ?, 'local', '运行任务', '开发', 'antigravity', 'isolated_worktree', 'spec', '[]', 1, 'running', 'bot-p3', ?, ?)`,
      )
      .run(p3.id, now, now);

    const get = async (filter: string) => {
      const res = await server.app.inject({
        method: "GET",
        url: `/api/studio/overview?filter=${filter}`,
        headers: { authorization: `Bearer ${adminToken}` },
      });
      expect(res.statusCode).toBe(200);
      return StudioOverviewResponseSchema.parse(res.json());
    };

    const all = await get("all");
    expect(all.projects.map((c) => c.pulse.id)).toEqual([
      p1.id,
      p2.id,
      p3.id,
      p4.id,
    ]);
    expect(all.projects.map((c) => c.health)).toEqual([
      "attention",
      "risk",
      "normal",
      "idle",
    ]);
    expect(all.totals.totalProjects).toBe(4);
    expect(all.totals.attentionProjects).toBe(2);
    expect(all.totals.runningProjects).toBe(2);

    const attention = await get("attention");
    expect(attention.projects.map((c) => c.pulse.id)).toEqual([p1.id, p2.id]);
    expect(attention.totals.totalProjects).toBe(4);
    expect(attention.totals.attentionProjects).toBe(2);
    expect(attention.totals.runningProjects).toBe(2);

    const running = await get("running");
    expect(running.projects.map((c) => c.pulse.id)).toEqual([p1.id, p3.id]);

    const needsYou = await get("needs_you");
    expect(needsYou.projects.map((c) => c.pulse.id)).toEqual([p1.id]);
  });

  it("caches for 5s, invalidates immediately on mutation watermark, and expires after TTL", async () => {
    const {
      server,
      adminToken,
      adminUser,
      createProject,
      createWorkItem,
    } = await bootServer();
    const proj = await createProject({ slug: "cache-p", name: "缓存项目" });
    const wi = await createWorkItem(proj.id, { title: "初始任务" });

    const r1 = await server.app.inject({
      method: "GET",
      url: "/api/studio/overview",
      headers: { authorization: `Bearer ${adminToken}` },
    });
    const r2 = await server.app.inject({
      method: "GET",
      url: "/api/studio/overview",
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(r1.json().generatedAt).toBe(r2.json().generatedAt);

    // Mutate work item -> watermark changes -> cache invalidates immediately
    const askRes = await server.app.inject({
      method: "POST",
      url: `/api/projects/${proj.id}/work-items/${wi.id}/ask-human`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        expectedVersion: wi.version,
        question: "需要马上拍板吗？",
      },
    });
    expect(askRes.statusCode).toBe(200);

    const r3 = await server.app.inject({
      method: "GET",
      url: "/api/studio/overview?filter=needs_you",
      headers: { authorization: `Bearer ${adminToken}` },
    });
    const b3 = StudioOverviewResponseSchema.parse(r3.json());
    expect(b3.totals.needsYou).toBe(1);
    expect(b3.projects.map((c) => c.pulse.id)).toEqual([proj.id]);

    // Direct unit test with fake clock for 5s TTL
    let fakeNow = Date.now();
    const svc = new StudioOverviewService(server.ctx, {
      cacheTtlMs: 5_000,
      now: () => fakeNow,
    });
    const s1 = svc.getOverview(adminUser, { filter: "all" });
    fakeNow += 4_000;
    const s2 = svc.getOverview(adminUser, { filter: "all" });
    expect(s2.generatedAt).toBe(s1.generatedAt);
    fakeNow += 1_001;
    const s3 = svc.getOverview(adminUser, { filter: "all" });
    expect(s3.generatedAt).toBe(fakeNow);
    expect(s3.generatedAt).toBeGreaterThan(s1.generatedAt);
  });

  it("responds in < 300ms for 10 projects on cold cache", async () => {
    const {
      server,
      adminToken,
      adminMemberId,
      createProject,
      createWorkItem,
      ensureBotMember,
    } = await bootServer();
    const now = Date.now();

    for (let i = 0; i < 10; i++) {
      const proj = await createProject({
        slug: `perf-${i}`,
        name: `性能项目 ${i}`,
        engineType: i % 2 === 0 ? "unity" : "web",
      });
      ensureBotMember(proj.id, `bot-perf-${i}`, `专员-${i}`);
      const ms = await createWorkItem(proj.id, {
        title: `M1 阶段 ${i}`,
        itemType: "milestone",
        isMilestone: true,
        progressPct: i * 10,
      });
      const wi = await createWorkItem(proj.id, {
        title: `核心任务 ${i}`,
        priority: i % 3 === 0 ? "p0" : "p1",
        milestoneId: ms.id,
      });
      if (i % 3 === 0) {
        server.db
          .prepare(
            `UPDATE work_items SET status = 'needs_you', needs_you_member_id = ?, needs_you_payload_json = ? WHERE id = ?`,
          )
          .run(adminMemberId, JSON.stringify({ question: `问题 ${i}` }), wi.id);
      }
      server.db
        .prepare(
          `INSERT INTO bot_turns (id, project_id, member_id, trigger_kind, status, estimated_cost_usd, created_at, updated_at)
           VALUES (?, ?, ?, 'manual', 'running', ?, ?, ?)`,
        )
        .run(`turn-perf-${i}`, proj.id, `bot-perf-${i}`, 0.5 + i * 0.1, now, now);
      server.db
        .prepare(
          `INSERT INTO orca_worker_jobs (
             id, project_id, orca_environment, task_title, role_label, agent_id,
             worktree_mode, spec_md, depends_on_job_ids_json, attempt_no, status,
             owner_member_id, cost_usd, created_at, updated_at
           ) VALUES (?, ?, 'local', ?, '开发', 'antigravity', 'isolated_worktree', 'spec', '[]', 1, 'running', ?, 1.25, ?, ?)`,
        )
        .run(`job-perf-${i}`, proj.id, `任务 ${i}`, `bot-perf-${i}`, now, now);
      server.db
        .prepare(
          `INSERT INTO org_threads (id, project_id, kind, title, owner_member_id, participants_json, created_at, updated_at)
           VALUES (?, ?, 'home', '主管对话', ?, '[]', ?, ?)`,
        )
        .run(`thr-perf-${i}`, proj.id, `bot-perf-${i}`, now, now);
      server.db
        .prepare(
          `INSERT INTO org_messages (id, project_id, thread_id, msg_type, author_member_id, subject, body_md, payload_json, created_at)
           VALUES (?, ?, ?, 'report', ?, '日报', '一切正常推进中', '{"isDigest":true}', ?)`,
        )
        .run(`msg-perf-${i}`, proj.id, `thr-perf-${i}`, `bot-perf-${i}`, now);
    }

    const t0 = performance.now();
    const resAll = await server.app.inject({
      method: "GET",
      url: "/api/studio/overview?filter=all",
      headers: { authorization: `Bearer ${adminToken}` },
    });
    const elapsedAll = performance.now() - t0;

    expect(resAll.statusCode).toBe(200);
    const bodyAll = StudioOverviewResponseSchema.parse(resAll.json());
    expect(bodyAll.projects).toHaveLength(10);
    expect(elapsedAll).toBeLessThan(300);

    const t1 = performance.now();
    const resAttn = await server.app.inject({
      method: "GET",
      url: "/api/studio/overview?filter=attention",
      headers: { authorization: `Bearer ${adminToken}` },
    });
    const elapsedAttn = performance.now() - t1;
    expect(resAttn.statusCode).toBe(200);
    StudioOverviewResponseSchema.parse(resAttn.json());
    expect(elapsedAttn).toBeLessThan(300);
  });

  it("reports work-item needs_you without dispatch decisions, includes dispatchMessageId, counts pending org proposals, and invalidates watermark", async () => {
    const {
      server,
      adminToken,
      adminMemberId,
      createProject,
      createWorkItem,
      ensureBotMember,
    } = await bootServer();
    const now = Date.now();

    const star = await createProject({ slug: "uiv3-star", name: "星际幸存者", engineType: "unity" });
    const tide = await createProject({ slug: "uiv3-tide", name: "潮汐工坊", engineType: "custom" });
    ensureBotMember(star.id, "bot-star-dir", "星领");

    const ms = await createWorkItem(star.id, {
      title: "M2 核心战斗闭环",
      itemType: "milestone",
      isMilestone: true,
      phaseName: "M2 核心战斗闭环",
      progressPct: 64,
    });
    for (let i = 0; i < 8; i++) {
      const child = await createWorkItem(star.id, {
        title: `战斗任务 ${i + 1}`,
        phaseName: "M2 核心战斗闭环",
        milestoneId: ms.id,
        ...(i === 0 ? { priority: "p0" } : {}),
      });
      if (i === 0) {
        await server.app.inject({
          method: "POST",
          url: `/api/projects/${star.id}/work-items/${child.id}/transition`,
          headers: { authorization: `Bearer ${adminToken}` },
          payload: { expectedVersion: child.version, toStatus: "done" },
        });
      }
      if (i === 1 || i === 2) {
        await server.app.inject({
          method: "POST",
          url: `/api/projects/${star.id}/work-items/${child.id}/ask-human`,
          headers: { authorization: `Bearer ${adminToken}` },
          payload: {
            expectedVersion: child.version,
            question: `请拍板战斗任务 ${i + 1}`,
            options: [{ id: "a", label: "采用方案 A" }],
          },
        });
      }
    }

    // Link one needs_you item to a decision_card to confirm dispatchMessageId round-trips
    server.db
      .prepare(
        `INSERT INTO dispatch_messages (id, project_id, role, kind, content_md, status, created_at)
         VALUES ('dm-star-linked', ?, 'dispatcher', 'decision_card', '关联卡片', 'pending_decision', ?)`,
      )
      .run(star.id, now);
    server.db
      .prepare(
        `UPDATE work_items SET needs_you_payload_json = ? WHERE project_id = ? AND status = 'needs_you' LIMIT 1`,
      )
      .run(
        JSON.stringify({
          question: "请拍板关联任务",
          options: [{ id: "a", label: "采用方案 A" }],
          dispatchMessageId: "dm-star-linked",
        }),
        star.id,
      );

    // Zero-progress milestone on tide falls back to 1/8 = 13%
    const tideMs = await createWorkItem(tide.id, {
      title: "T1 初始里程碑",
      itemType: "milestone",
      isMilestone: true,
      phaseName: "T1",
      progressPct: 0,
    });
    for (let i = 0; i < 8; i++) {
      const child = await createWorkItem(tide.id, {
        title: `工坊任务 ${i + 1}`,
        phaseName: "T1",
        milestoneId: tideMs.id,
      });
      if (i === 0) {
        await server.app.inject({
          method: "POST",
          url: `/api/projects/${tide.id}/work-items/${child.id}/transition`,
          headers: { authorization: `Bearer ${adminToken}` },
          payload: { expectedVersion: child.version, toStatus: "done" },
        });
      }
    }

    const r1 = await server.app.inject({
      method: "GET",
      url: "/api/studio/overview",
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(r1.statusCode).toBe(200);
    const b1 = StudioOverviewResponseSchema.parse(r1.json());
    const starCard1 = b1.projects.find((c) => c.pulse.id === star.id)!;
    const tideCard1 = b1.projects.find((c) => c.pulse.id === tide.id)!;
    expect(starCard1.needsYouCount).toBe(2);
    expect(starCard1.health).toBe("attention");
    expect(starCard1.milestone?.progressPct).toBe(64);
    expect(tideCard1.needsYouCount).toBe(0);
    expect(tideCard1.health).toBe("idle");
    expect(tideCard1.milestone?.progressPct).toBe(13);
    expect(b1.needsYouWorkItems.some((wi) => wi.dispatchMessageId === "dm-star-linked")).toBe(true);

    // Insert pending org_member_proposal -> watermark must invalidate immediately & needsYouCount becomes 3
    server.db
      .prepare(
        `INSERT INTO org_member_proposals (
           id, project_id, proposed_by_member_id, kind, display_name, title, org_role,
           status, version, created_at, updated_at
         ) VALUES ('prop-1', ?, 'bot-star-dir', 'bot', '音效师', 'Audio Bot', 'specialist', 'pending', 1, ?, ?)`,
      )
      .run(star.id, now, now);

    const r2 = await server.app.inject({
      method: "GET",
      url: "/api/studio/overview",
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(r2.statusCode).toBe(200);
    const b2 = StudioOverviewResponseSchema.parse(r2.json());
    expect(b2.projects.find((c) => c.pulse.id === star.id)?.needsYouCount).toBe(3);
    expect(b2.totals.needsYou).toBe(3);

    // Resolve proposal -> watermark invalidates back to 2
    server.db
      .prepare(`UPDATE org_member_proposals SET status = 'approved', decided_by_member_id = ?, updated_at = ? WHERE id = 'prop-1'`)
      .run(adminMemberId, now + 10);

    const r3 = await server.app.inject({
      method: "GET",
      url: "/api/studio/overview",
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(r3.statusCode).toBe(200);
    const b3 = StudioOverviewResponseSchema.parse(r3.json());
    expect(b3.projects.find((c) => c.pulse.id === star.id)?.needsYouCount).toBe(2);
    expect(b3.totals.needsYou).toBe(2);
    expect(b3.needsYouBreakdown).toEqual({
      workItems: 2,
      dispatchDecisions: 0,
      memberProposals: 0,
      total: 2,
    });
    expect(b3.pendingDispatchDecisions).toHaveLength(0);

    server.db
      .prepare(
        `INSERT INTO dispatch_messages (id, project_id, role, kind, content_md, status, created_at)
         VALUES ('dm-star-unlinked', ?, 'dispatcher', 'decision_card', '独立待拍板卡片', 'pending_decision', ?)`,
      )
      .run(star.id, now + 20);

    const r4 = await server.app.inject({
      method: "GET",
      url: "/api/studio/overview",
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(r4.statusCode).toBe(200);
    const b4 = StudioOverviewResponseSchema.parse(r4.json());
    expect(b4.totals.needsYou).toBe(3);
    expect(b4.needsYouBreakdown).toEqual({
      workItems: 2,
      dispatchDecisions: 1,
      memberProposals: 0,
      total: 3,
    });
    expect(b4.pendingDispatchDecisions).toHaveLength(1);
    expect(b4.pendingDispatchDecisions?.[0]?.messageId).toBe("dm-star-unlinked");
    expect(b4.pendingDispatchDecisions?.[0]?.projectId).toBe(star.id);

    // Project-scoped GET /api/projects/:projectId/decisions (with & without includeLegacyInbox=false)
    const projDecRes = await server.app.inject({
      method: "GET",
      url: `/api/projects/${star.id}/decisions`,
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(projDecRes.statusCode).toBe(200);
    const projDec = projDecRes.json();
    expect(projDec.counts.workItems).toBe(2);
    expect(projDec.counts.dispatchDecisions).toBe(1);
    expect(
      projDec.dispatchDecisions.map((d: { messageId: string }) => d.messageId),
    ).toEqual(["dm-star-unlinked"]);
    expect(projDec.legacyInbox).toBeDefined();

    const noLegacyRes = await server.app.inject({
      method: "GET",
      url: `/api/projects/${star.id}/decisions?includeLegacyInbox=false`,
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(noLegacyRes.statusCode).toBe(200);
    expect(noLegacyRes.json().legacyInbox).toBeUndefined();
  });

  it("P1-03 falls back directorSnippet to latest task_reports entry when no home digest exists", async () => {
    const { server, adminToken, createProject } = await bootServer();

    const project = await createProject({
      name: "报告回退测试",
      slug: "report-fallback",
      description: "测试最新交付报告聚合",
      engineType: "unity",
    });

    const now = Date.now();
    server.db
      .prepare(
        `INSERT INTO task_reports (task_id, project_id, title, executive_summary, created_at, updated_at)
         VALUES ('job-rep-old', ?, '旧报告标题', '旧摘要', ?, ?),
                ('job-rep-new', ?, '敌人波次平衡验证', '波次节奏与伤害曲线通过实测', ?, ?)`,
      )
      .run(project.id, now - 60_000, now - 60_000, project.id, now - 5_000, now - 5_000);

    const res = await server.app.inject({
      method: "GET",
      url: "/api/studio/overview",
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(res.statusCode).toBe(200);
    const body = StudioOverviewResponseSchema.parse(res.json());
    const card = body.projects.find((c) => c.pulse.projectId === project.id)!;
    expect(card.directorSnippet?.text).toContain("敌人波次平衡验证");
    expect(card.directorSnippet?.at).toBe(now - 5_000);
  });
});

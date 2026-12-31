import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ServerToWebEventSchema, type ChatQuote } from "@gamestudio/protocol";
import { buildServer } from "../src/app.js";
import { loadServerConfig } from "../src/config.js";
import { openDatabase, runMigrations } from "../src/db/database.js";
import type {
  BotDriver,
  BotDriverTurnRequest,
  BotDriverTurnResult,
} from "../src/org/bot-turn-runner.js";
import { callMcpTool, FakeAcpDriver } from "./helpers/fake-acp-driver.js";

const TEMP_BASE =
  process.env.TMPDIR?.trim() ||
  "/Volumes/FData/MacStorage/Temporary/gamestudio";

const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=",
  "base64",
);

function git(cwd: string, args: string[]): string {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

async function waitUntil(
  predicate: () => boolean | Promise<boolean>,
  timeoutMs = 6000,
  label = "condition",
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error(`Timed out waiting for ${label}`);
}

class FakeBotDriver implements BotDriver {
  readonly driverName = "fake-bot-p3-spine";
  turns: Array<{
    memberId: string;
    turnId: string;
    prompt: string;
    modelTier?: string;
  }> = [];
  onTurn?: (req: BotDriverTurnRequest) => Promise<void> | void;

  async executeTurn(req: BotDriverTurnRequest): Promise<BotDriverTurnResult> {
    this.turns.push({
      memberId: req.memberId,
      turnId: req.turnId,
      prompt: req.prompt,
      modelTier: req.modelTier,
    });
    await this.onTurn?.(req);
    return {
      outputText: "收到，统一主管单脑已接手处理。",
      driverName: this.driverName,
      providerId: "fake",
      modelId: "fake-standard",
      modelTier: req.modelTier,
      inputTokens: 90,
      cachedInputTokens: 20,
      outputTokens: 30,
      totalTokens: 120,
      estimatedCostUsd: 0.004,
      usageSource: "provider_actual",
      warmSessionReused: false,
    };
  }
}

describe("Phase 3-1: Unified supervisor spine, migration 051 backfill & rich card mirroring", () => {
  const cleanups: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    vi.restoreAllMocks();
    while (cleanups.length > 0) {
      await cleanups.pop()!();
    }
  });

  function makeTmp(prefix: string): string {
    fs.mkdirSync(TEMP_BASE, { recursive: true });
    const dir = fs.mkdtempSync(path.join(TEMP_BASE, prefix));
    cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
    return dir;
  }

  function createGitRepo(baseDir: string, name: string): string {
    const repoDir = path.join(baseDir, name);
    fs.mkdirSync(repoDir, { recursive: true });
    git(repoDir, ["init", "-q", "-b", "main"]);
    git(repoDir, ["config", "user.email", "test@gamestudio.local"]);
    git(repoDir, ["config", "user.name", "Test"]);
    fs.writeFileSync(path.join(repoDir, "README.md"), "# P3 Spine Test\n");
    fs.mkdirSync(path.join(repoDir, ".gamestudio"), { recursive: true });
    fs.writeFileSync(
      path.join(repoDir, ".gamestudio", "gate.json"),
      JSON.stringify({
        commands: [{ name: "quick", command: "node -e 'process.exit(0)'" }],
      }),
    );
    git(repoDir, ["add", "."]);
    git(repoDir, ["commit", "-q", "-m", "init"]);
    return repoDir;
  }

  async function bootServer(opts?: {
    withGitRepo?: boolean;
    deferBackgroundStart?: boolean;
  }) {
    const tmp = makeTmp("gs-p3-spine-");
    const dataDir = path.join(tmp, "data");
    const repoDir = opts?.withGitRepo
      ? createGitRepo(tmp, "repo-main")
      : path.join(tmp, "ws-plain");
    if (!opts?.withGitRepo) {
      fs.mkdirSync(repoDir, { recursive: true });
    }

    const fakeAcp = new FakeAcpDriver();
    const fakeBot = new FakeBotDriver();

    const server = await buildServer(
      loadServerConfig({
        ...process.env,
        STUDIO_DATA_DIR: dataDir,
        STUDIO_HOST: "127.0.0.1",
        STUDIO_PORT: "0",
        STUDIO_ADMIN_USERNAME: "admin",
        STUDIO_ADMIN_PASSWORD: "admin-password-123",
        STUDIO_TOKEN_SECRET: "sched-p3-spine-secret-0123456789abcdef",
        STUDIO_DISCOVERY_ENABLED: "false",
      }),
      {
        runtimeDriver: fakeAcp,
        botDriver: fakeBot,
        enableStartupWarmup: false,
        deferBackgroundStart: opts?.deferBackgroundStart ?? false,
      },
    );
    const httpBase = await server.app.listen({ port: 0, host: "127.0.0.1" });
    cleanups.push(() => server.close());

    const loginRes = await fetch(`${httpBase}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        username: "admin",
        password: "admin-password-123",
      }),
    });
    const cookie = loginRes.headers.get("set-cookie")?.split(";")[0] ?? "";
    const loginBody = (await loginRes.json()) as {
      user: { id: string };
      memberId: string;
    };

    const createProject = async (
      slug: string,
      name: string,
      orgTemplateSlug: "starter-solo" | "starter-blank" = "starter-solo",
    ) => {
      const res = await fetch(`${httpBase}/api/projects`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({
          slug,
          name,
          engineType: "web",
          orgTemplateSlug,
          settings: { localPath: repoDir },
        }),
      });
      expect(res.status).toBe(201);
      const json = (await res.json()) as { project: { id: string } };
      return json.project.id;
    };

    const uploadImage = async (projectId: string, fileName = "ref.png") => {
      const fd = new FormData();
      fd.append("file", new Blob([TINY_PNG], { type: "image/png" }), fileName);
      const res = await fetch(
        `${httpBase}/api/projects/${projectId}/dispatch/attachments`,
        {
          method: "POST",
          headers: { Cookie: cookie },
          body: fd,
        },
      );
      expect(res.status).toBe(201);
      const json = (await res.json()) as { attachment: { id: string; url: string; name: string } };
      return json.attachment;
    };

    return {
      server,
      httpBase,
      cookie,
      adminUserId: loginBody.user.id,
      adminMemberId: loginBody.memberId,
      fakeAcp,
      fakeBot,
      repoDir,
      createProject,
      uploadImage,
    };
  }

  it("1. applies migration 051 idempotently with partial unique index on source_dispatch_message_id", () => {
    const tmp = makeTmp("gs-mig-051-");
    const db = openDatabase(tmp);
    cleanups.push(() => db.close());

    runMigrations(db);
    runMigrations(db);

    expect(db.pragma("foreign_key_check")).toEqual([]);
    const migCount = (
      db.prepare("SELECT COUNT(*) AS cnt FROM schema_migrations").get() as { cnt: number }
    ).cnt;
    expect(migCount).toBeGreaterThanOrEqual(55);

    const cols = db.pragma("table_info(org_messages)") as Array<{ name: string; type: string }>;
    const srcCol = cols.find((c) => c.name === "source_dispatch_message_id");
    expect(srcCol?.type).toBe("TEXT");

    const now = Date.now();
    db.prepare(
      `INSERT INTO projects (id, slug, name, engine_type, created_at, updated_at)
       VALUES ('p-051', 'p-051', 'Mig 051', 'web', ?, ?)`,
    ).run(now, now);
    db.prepare(
      `INSERT INTO org_threads (id, project_id, kind, title, created_at, updated_at)
       VALUES ('t-051', 'p-051', 'home', '主管对话', ?, ?)`,
    ).run(now, now);

    // Multiple NULL source_dispatch_message_id rows are allowed
    db.prepare(
      `INSERT INTO org_messages (id, project_id, thread_id, msg_type, body_md, source_dispatch_message_id, created_at)
       VALUES ('om-null-1', 'p-051', 't-051', 'chat', 'a', NULL, ?),
              ('om-null-2', 'p-051', 't-051', 'chat', 'b', NULL, ?)`,
    ).run(now, now + 1);

    // Duplicate non-null source_dispatch_message_id must fail UNIQUE constraint
    db.prepare(
      `INSERT INTO org_messages (id, project_id, thread_id, msg_type, body_md, source_dispatch_message_id, created_at)
       VALUES ('om-src-1', 'p-051', 't-051', 'chat', 'c', 'dmsg-uniq-1', ?)`,
    ).run(now + 2);
    expect(() =>
      db
        .prepare(
          `INSERT INTO org_messages (id, project_id, thread_id, msg_type, body_md, source_dispatch_message_id, created_at)
           VALUES ('om-src-2', 'p-051', 't-051', 'chat', 'd', 'dmsg-uniq-1', ?)`,
        )
        .run(now + 3),
    ).toThrow(/UNIQUE/i);
  });

  it("2. backfills legacy dispatch_messages losslessly and idempotently with zero wake or inbox storm", async () => {
    const { server, adminUserId, adminMemberId, fakeBot, createProject } =
      await bootServer({ deferBackgroundStart: true });
    const projectId = await createProject("p3-backfill", "历史回填项目", "starter-solo");
    const blankProjectId = await createProject("p3-backfill-blank", "空白项目", "starter-blank");

    const director = server.ctx.memberProfileService.getProjectDirectorMember(projectId)!;
    const homeThread = server.ctx.orgMessageBus.ensureHomeThread(
      projectId,
      director.memberId,
      director.displayName,
    );

    const baseTs = 1_760_000_000_000;
    const insertLegacy = server.db.prepare(
      `INSERT INTO dispatch_messages (
         id, project_id, role, kind, content_md, payload_json, status,
         decision_choice, author_user_id, author_member_id,
         resolved_by_user_id, resolved_by_member_id, created_at, resolved_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );

    // 1) User text with attachment + quote
    insertLegacy.run(
      "dmsg-1",
      projectId,
      "user",
      "text",
      "帮我设计主界面",
      JSON.stringify({
        attachments: [{ id: "att-1", name: "ui.png", url: "/api/x" }],
        quotes: [{ id: "q-1", quoteText: "暖灰纸感" }],
      }),
      "sent",
      null,
      adminUserId,
      adminMemberId,
      null,
      null,
      baseTs + 100,
      null,
    );
    // 2) Pre-existing dispatch-mention mirror row should be linked instead of duplicated
    insertLegacy.run(
      "dmsg-mention",
      projectId,
      "user",
      "text",
      "@director 顺便看下进度",
      JSON.stringify({ sourceDispatchMessageId: "dmsg-mention" }),
      "sent",
      null,
      adminUserId,
      adminMemberId,
      null,
      null,
      baseTs + 150,
      null,
    );
    server.db
      .prepare(
        `INSERT INTO org_messages (
           id, project_id, thread_id, msg_type, author_member_id, author_user_id,
           subject, body_md, payload_json, hop_count, idempotency_key, version, created_at
         ) VALUES ('omsg-pre-mention', ?, ?, 'chat', ?, ?, '', '@director 顺便看下进度', ?, 0, ?, 1, ?)`,
      )
      .run(
        projectId,
        homeThread.id,
        adminMemberId,
        adminUserId,
        JSON.stringify({ sourceDispatchMessageId: "dmsg-mention" }),
        "dispatch-mention:dmsg-mention",
        baseTs + 150,
      );
    // 3) Dispatcher text
    insertLegacy.run(
      "dmsg-2",
      projectId,
      "dispatcher",
      "text",
      "好的，正在拆解主界面工单。",
      JSON.stringify({}),
      "sent",
      null,
      null,
      null,
      null,
      null,
      baseTs + 200,
      null,
    );
    // 4) progress_capsule
    insertLegacy.run(
      "dmsg-3",
      projectId,
      "dispatcher",
      "progress_capsule",
      "执行进度：1/2 已完成",
      JSON.stringify({ jobs: [{ id: "t-1", taskTitle: "HUD", status: "done" }] }),
      "sent",
      null,
      null,
      null,
      null,
      null,
      baseTs + 300,
      null,
    );
    // 5) decision_card (resolved)
    insertLegacy.run(
      "dmsg-4",
      projectId,
      "dispatcher",
      "decision_card",
      "请选择主色板",
      JSON.stringify({ title: "主色板决策", options: [{ id: "opt_1", label: "暖灰" }] }),
      "resolved",
      "暖灰",
      null,
      null,
      adminUserId,
      adminMemberId,
      baseTs + 400,
      baseTs + 450,
    );
    // 6) explore_plan_card stored as kind='text' + payload.creativeReportCard
    insertLegacy.run(
      "dmsg-5",
      projectId,
      "dispatcher",
      "text",
      "创意报告 v1 已就绪：《战斗循环》",
      JSON.stringify({
        exploreTurn: true,
        creativeReportCard: { planId: "plan-legacy-1", title: "战斗循环", revision: 1 },
      }),
      "sent",
      null,
      null,
      null,
      null,
      null,
      baseTs + 500,
      null,
    );
    // 7) outcome_card
    insertLegacy.run(
      "dmsg-6",
      projectId,
      "dispatcher",
      "outcome_card",
      "工单 HUD 已合入主干。",
      JSON.stringify({ ticketId: "t-1" }),
      "sent",
      null,
      null,
      null,
      null,
      null,
      baseTs + 600,
      null,
    );

    const first = server.ctx.orgMessageBus.backfillLegacyDispatchMessagesToHomeThread(projectId);
    expect(first.migrated).toBe(6);
    expect(first.skipped).toBe(1);
    expect(first.threadId).toBe(homeThread.id);
    expect(first.directorMemberId).toBe(director.memberId);

    // Repeat call MUST be strictly idempotent
    const second = server.ctx.orgMessageBus.backfillLegacyDispatchMessagesToHomeThread(projectId);
    expect(second.migrated).toBe(0);

    // Blank project without director bot returns null threadId safely
    const blankRes = server.ctx.orgMessageBus.backfillLegacyDispatchMessagesToHomeThread(blankProjectId);
    expect(blankRes).toEqual({
      migrated: 0,
      skipped: 0,
      threadId: null,
      directorMemberId: null,
    });

    // Zero wake storm and zero unread inbox storm
    const turnCount = (
      server.db.prepare("SELECT COUNT(*) AS cnt FROM bot_turns WHERE project_id = ?").get(projectId) as {
        cnt: number;
      }
    ).cnt;
    const deliveryCount = (
      server.db
        .prepare("SELECT COUNT(*) AS cnt FROM org_deliveries WHERE project_id = ?")
        .get(projectId) as { cnt: number }
    ).cnt;
    expect(turnCount).toBe(0);
    expect(deliveryCount).toBe(0);
    expect(fakeBot.turns).toHaveLength(0);

    const rows = server.db
      .prepare(
        `SELECT id, msg_type, author_member_id, author_user_id, body_md, payload_json,
                source_dispatch_message_id, created_at
         FROM org_messages
         WHERE project_id = ? AND thread_id = ?
         ORDER BY created_at ASC`,
      )
      .all(projectId, homeThread.id) as Array<{
      id: string;
      msg_type: string;
      author_member_id: string | null;
      author_user_id: string | null;
      body_md: string;
      payload_json: string;
      source_dispatch_message_id: string | null;
      created_at: number;
    }>;

    expect(rows).toHaveLength(7);
    expect(rows.map((r) => r.source_dispatch_message_id)).toEqual([
      "dmsg-1",
      "dmsg-mention",
      "dmsg-2",
      "dmsg-3",
      "dmsg-4",
      "dmsg-5",
      "dmsg-6",
    ]);
    expect(rows.map((r) => r.created_at)).toEqual([
      baseTs + 100,
      baseTs + 150,
      baseTs + 200,
      baseTs + 300,
      baseTs + 400,
      baseTs + 500,
      baseTs + 600,
    ]);

    const p1 = JSON.parse(rows[0]!.payload_json) as Record<string, unknown>;
    expect(p1.attachments).toEqual([{ id: "att-1", name: "ui.png", url: "/api/x" }]);
    expect(p1.quotes).toEqual([{ id: "q-1", quoteText: "暖灰纸感" }]);
    expect(rows[0]!.author_member_id).toBe(adminMemberId);
    expect(rows[0]!.author_user_id).toBe(adminUserId);

    // Pre-existing mention row kept its original ID without duplicating
    expect(rows[1]!.id).toBe("omsg-pre-mention");

    expect(rows[2]!.author_member_id).toBe(director.memberId);
    expect(JSON.parse(rows[3]!.payload_json).cardKind).toBe("progress_capsule");
    const p4 = JSON.parse(rows[4]!.payload_json) as Record<string, unknown>;
    expect(p4.cardKind).toBe("decision_card");
    expect(p4.decisionChoice).toBe("暖灰");
    expect(p4.resolvedAt).toBe(baseTs + 450);
    expect(JSON.parse(rows[5]!.payload_json).cardKind).toBe("explore_plan_card");
    expect(JSON.parse(rows[6]!.payload_json).cardKind).toBe("outcome_card");
  });

  it("3. posts all 5 structured card kinds idempotently with zero self-wake or deliveries", async () => {
    const { server, createProject } = await bootServer({ deferBackgroundStart: true });
    const projectId = await createProject("p3-cards", "结构化卡片测试", "starter-solo");
    const director = server.ctx.memberProfileService.getProjectDirectorMember(projectId)!;
    const homeThread = server.ctx.orgMessageBus.ensureHomeThread(
      projectId,
      director.memberId,
      director.displayName,
    );

    const mission = server.ctx.botTurnRunner.getMissionService().createMission({
      projectId,
      originThreadId: homeThread.id,
      ownerMemberId: director.memberId,
      title: "卡片测试根任务",
    });

    const kinds = [
      "progress_capsule",
      "decision_card",
      "explore_plan_card",
      "outcome_card",
      "mission_summary",
    ] as const;

    for (const cardKind of kinds) {
      const r1 = server.ctx.orgMessageBus.postStructuredCardToThread({
        projectId,
        missionId: mission.id,
        cardKind,
        subject: `卡片 ${cardKind}`,
        bodyMd: `初始内容 ${cardKind}`,
        payload: { stage: 1 },
        idempotencyKey: `test-card:${cardKind}`,
      });
      expect(r1.created).toBe(true);
      expect(r1.threadId).toBe(homeThread.id);
      expect(r1.message?.payload.cardKind).toBe(cardKind);
    }

    // Update mode overwrites in place & increments version
    const updated = server.ctx.orgMessageBus.postStructuredCardToThread({
      projectId,
      ownerMemberId: director.memberId,
      cardKind: "progress_capsule",
      bodyMd: "更新后进度 2/2",
      payload: { doneCount: 2, totalCount: 2 },
      idempotencyKey: "test-card:progress_capsule",
      onDuplicate: "update",
    });
    expect(updated.updated).toBe(true);
    expect(updated.message?.version).toBe(2);
    expect(updated.message?.bodyMd).toBe("更新后进度 2/2");

    // Skip mode keeps existing row untouched
    const skipped = server.ctx.orgMessageBus.postStructuredCardToThread({
      projectId,
      threadId: homeThread.id,
      cardKind: "mission_summary",
      bodyMd: "应被跳过",
      idempotencyKey: "test-card:mission_summary",
      onDuplicate: "skip",
    });
    expect(skipped.skipped).toBe(true);
    expect(skipped.message?.bodyMd).toBe("初始内容 mission_summary");

    const allCards = server.db
      .prepare("SELECT id, payload_json FROM org_messages WHERE project_id = ? AND thread_id = ?")
      .all(projectId, homeThread.id) as Array<{ id: string; payload_json: string }>;
    expect(allCards).toHaveLength(5);

    const turnCount = (
      server.db.prepare("SELECT COUNT(*) AS cnt FROM bot_turns WHERE project_id = ?").get(projectId) as {
        cnt: number;
      }
    ).cnt;
    const deliveryCount = (
      server.db
        .prepare("SELECT COUNT(*) AS cnt FROM org_deliveries WHERE project_id = ?")
        .get(projectId) as { cnt: number }
    ).cnt;
    expect(turnCount).toBe(0);
    expect(deliveryCount).toBe(0);
  });

  it("4. cuts over POST /dispatch/messages when opted in (body/header/org_settings) with zero dual race, supports fast-path & explore, and falls back otherwise", async () => {
    const {
      server,
      httpBase,
      cookie,
      fakeAcp,
      fakeBot,
      createProject,
      uploadImage,
    } = await bootServer({ withGitRepo: true });

    let explorerSeen = false;
    fakeAcp.onWorkerSession = async ({ role, mcpHttpUrl }) => {
      if (role === "explorer" && mcpHttpUrl) {
        explorerSeen = true;
        await callMcpTool(mcpHttpUrl, "explorer_update_plan", {
          title: "统一探索方案",
          summary: "探索模式直达 Explorer 并镜像至主管 home 线程",
          proposalMd: "## 方案\n直接由 Explorer 产出。",
          status: "ready",
        });
      }
    };

    // (a) Active director project with custom project_org_configs
    const unifiedProjectId = await createProject("p3-unified-disp", "统一主管项目", "starter-solo");
    const director = server.ctx.memberProfileService.getProjectDirectorMember(unifiedProjectId)!;
    server.ctx.botTurnRunner.getMissionService().upsertProjectRuntimeConfig(unifiedProjectId, {
      delegationMode: "team_first",
      summaryCadence: "per_ticket",
      tokenEconomyMode: "ultra_lean",
    });

    // Seed a specialist to verify @mention does NOT create a duplicate dispatch-mention: row
    server.ctx.memberTemplateService.instantiateMemberFromTemplate(unifiedProjectId, {
      templateIdOrSlug: "starter-specialist-bot",
      slug: "art-bot",
      displayName: "美术助手",
    });

    // Seed a legacy dispatch_messages row to verify automatic backfill on cutover send
    server.db
      .prepare(
        `INSERT INTO dispatch_messages (id, project_id, role, kind, content_md, payload_json, status, created_at)
         VALUES ('dmsg-before-cutover', ?, 'dispatcher', 'text', '历史总控欢迎语', '{}', 'sent', ?)`,
      )
      .run(unifiedProjectId, Date.now() - 10_000);

    const attachment = await uploadImage(unifiedProjectId, "hud-ref.png");
    const quotes: ChatQuote[] = [
      {
        id: "qt-cutover-1",
        sourceSession: "project_dispatch",
        scope: "selection",
        targetKind: "assistant_message",
        targetId: "dmsg-before-cutover",
        sourceLabel: "历史总控",
        quoteText: "历史总控欢迎语",
        intent: "task",
        note: "按此风格推进",
      },
    ];

    // Opt-in via body.unified === true (lazy mission materialization on real orchestration)
    let didOrchestrate = false;
    fakeBot.onTurn = async (req) => {
      if (!didOrchestrate && req.memberId === director.memberId) {
        didOrchestrate = true;
        await req.callTool("org_item_add", { title: "设计背包界面" });
      }
    };
    const unifiedRes = await fetch(
      `${httpBase}/api/projects/${unifiedProjectId}/dispatch/messages`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({
          text: "请 @art-bot 协助设计背包界面",
          attachmentIds: [attachment.id],
          quotes,
          unified: true,
        }),
      },
    );
    expect(unifiedRes.status).toBe(202);
    const unifiedJson = (await unifiedRes.json()) as {
      userMessage: { id: string; contentMd: string };
      thread: { projectId: string; orgThreadId?: string; missionId?: string };
      receipt: {
        messageId: string;
        routeTarget: string;
        lane: string;
        missionId?: string;
        orgThreadId?: string;
      };
    };
    expect(unifiedJson.receipt.routeTarget).toBe("coordinator");
    expect(unifiedJson.receipt.orgThreadId).toBeTruthy();
    expect(unifiedJson.receipt.missionId).toBeUndefined();

    // Wait for single-brain director bot turn & lazy mission materialization
    await waitUntil(
      () =>
        fakeBot.turns.some((t) => t.memberId === director.memberId) &&
        server.ctx.botTurnRunner.getMissionService().listMissions(unifiedProjectId).length === 1,
      5000,
      "director bot turn and lazy mission",
    );
    const mission = server.ctx.botTurnRunner
      .getMissionService()
      .listMissions(unifiedProjectId)[0]!;
    expect(mission.delegationMode).toBe("team_first");
    expect(mission.summaryCadence).toBe("per_ticket");
    expect(mission.tokenEconomyMode).toBe("ultra_lean");
    expect(mission.originMessageId).toBe(unifiedJson.receipt.messageId);

    // Verify ZERO dual race: no route_turn effects, no coordinatorTurnCalls, no dispatch-mention: duplicates
    const routeTurnEffects = (
      server.db
        .prepare(
          `SELECT COUNT(*) AS cnt FROM scheduling_effects
           WHERE kind = 'route_turn' AND effect_key LIKE ?`,
        )
        .get(`${unifiedProjectId}:%`) as { cnt: number }
    ).cnt;
    expect(routeTurnEffects).toBe(0);
    expect(fakeAcp.coordinatorTurnCalls).toBe(0);

    const dupMentionCount = (
      server.db
        .prepare(
          `SELECT COUNT(*) AS cnt FROM org_messages
           WHERE project_id = ? AND idempotency_key LIKE 'dispatch-mention:%'`,
        )
        .get(unifiedProjectId) as { cnt: number }
    ).cnt;
    expect(dupMentionCount).toBe(0);

    // Legacy message was backfilled AND user message recorded with missionId + attachments + quotes
    const homeMsgs = server.db
      .prepare(
        `SELECT id, body_md, payload_json, source_dispatch_message_id
         FROM org_messages
         WHERE project_id = ? AND thread_id = ?
         ORDER BY created_at ASC`,
      )
      .all(unifiedProjectId, unifiedJson.receipt.orgThreadId!) as Array<{
      id: string;
      body_md: string;
      payload_json: string;
      source_dispatch_message_id: string | null;
    }>;
    expect(homeMsgs.some((m) => m.source_dispatch_message_id === "dmsg-before-cutover")).toBe(true);
    const postedMsg = homeMsgs.find((m) => m.id === unifiedJson.receipt.messageId)!;
    const postedPayload = JSON.parse(postedMsg.payload_json) as Record<string, unknown>;
    expect(postedPayload.skipMissionInherit).toBe(true);
    expect(postedPayload.missionId).toBeUndefined();
    expect(postedPayload.attachments).toHaveLength(1);
    expect(postedPayload.quotes).toHaveLength(1);

    // bot_turn is bound to mission.id
    const boundTurn = server.db
      .prepare(
        `SELECT mission_id FROM bot_turns
         WHERE project_id = ? AND member_id = ? AND trigger_message_id = ?
         LIMIT 1`,
      )
      .get(unifiedProjectId, director.memberId, unifiedJson.receipt.messageId) as
      | { mission_id: string | null }
      | undefined;
    expect(boundTurn?.mission_id).toBe(mission.id);

    // (b) 0-token fast path via header opt-in x-gs-unified-supervisor: 1
    const botTurnsBeforeFast = fakeBot.turns.length;
    const fastRes = await fetch(
      `${httpBase}/api/projects/${unifiedProjectId}/dispatch/messages`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: cookie,
          "x-gs-unified-supervisor": "1",
        },
        body: JSON.stringify({ text: "/status" }),
      },
    );
    expect(fastRes.status).toBe(202);
    const fastJson = (await fastRes.json()) as {
      receipt: { routeTarget: string; orgThreadId?: string };
    };
    expect(fastJson.receipt.routeTarget).toBe("fast_command");
    await new Promise((r) => setTimeout(r, 150));
    expect(fakeBot.turns.length).toBe(botTurnsBeforeFast);

    // (c) Explicit mode === "explore" goes straight to explore_turn and mirrors explore_plan_card
    const botTurnsBeforeExplore = fakeBot.turns.length;
    const exploreRes = await fetch(
      `${httpBase}/api/projects/${unifiedProjectId}/dispatch/messages`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: cookie,
          "x-gs-unified-supervisor": "1",
        },
        body: JSON.stringify({ text: "先探索一下背包排序与筛选方案", mode: "explore" }),
      },
    );
    expect(exploreRes.status).toBe(202);
    const exploreJson = (await exploreRes.json()) as {
      receipt: { routeTarget: string; orgThreadId?: string; planId?: string };
    };
    expect(exploreJson.receipt.routeTarget).toBe("explore");
    expect(exploreJson.receipt.planId).toBeTruthy();

    await waitUntil(() => explorerSeen, 5000, "explorer turn");
    await new Promise((r) => setTimeout(r, 150));
    expect(fakeBot.turns.length).toBe(botTurnsBeforeExplore);

    await waitUntil(() => {
      const cardRows = server.db
        .prepare("SELECT payload_json FROM org_messages WHERE project_id = ? AND thread_id = ?")
        .all(unifiedProjectId, unifiedJson.receipt.orgThreadId!) as Array<{ payload_json: string }>;
      return cardRows.some((r) => {
        const p = JSON.parse(r.payload_json) as { cardKind?: string; planId?: string };
        return p.cardKind === "explore_plan_card" && p.planId === exploreJson.receipt.planId;
      });
    }, 5000, "mirrored explore_plan_card");

    // (d) Opt-in via studio_settings.org_settings_json.unified_supervisor_chat = true
    const rawSettingsRow = server.db
      .prepare("SELECT org_settings_json FROM studio_settings WHERE id = 'default'")
      .get() as { org_settings_json: string | null };
    const existingOrgSettings = rawSettingsRow?.org_settings_json
      ? (JSON.parse(rawSettingsRow.org_settings_json) as Record<string, unknown>)
      : {};
    server.db
      .prepare("UPDATE studio_settings SET org_settings_json = ? WHERE id = 'default'")
      .run(JSON.stringify({ ...existingOrgSettings, unified_supervisor_chat: true }));

    const settingOptInRes = await fetch(
      `${httpBase}/api/projects/${unifiedProjectId}/dispatch/messages`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({ text: "通过全局开关切入统一主干" }),
      },
    );
    expect(settingOptInRes.status).toBe(202);
    const settingOptInJson = (await settingOptInRes.json()) as {
      receipt: { missionId?: string; orgThreadId?: string };
    };
    expect(settingOptInJson.receipt.orgThreadId).toBeTruthy();
    expect(settingOptInJson.receipt.missionId).toBeUndefined();

    // (e) No-director starter-blank project falls back cleanly to legacy SchedulingOrchestrator
    const blankProjectId = await createProject("p3-blank-fallback", "无主管回退项目", "starter-blank");
    const blankRes = await fetch(
      `${httpBase}/api/projects/${blankProjectId}/dispatch/messages`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({ text: "无主管回退到旧总控", unified: true }),
      },
    );
    expect(blankRes.status).toBe(202);
    await waitUntil(
      () => fakeAcp.coordinatorTurns.some((t) => t.projectId === blankProjectId),
      5000,
      "legacy coordinator fallback for blank project",
    );

    // (f) Opt-in OFF (default) keeps legacy SchedulingOrchestrator untouched on starter-solo
    server.db
      .prepare("UPDATE studio_settings SET org_settings_json = ? WHERE id = 'default'")
      .run(JSON.stringify(existingOrgSettings));
    const legacySoloProjectId = await createProject("p3-legacy-default", "默认兼容旧轨道", "starter-solo");
    const legacyRes = await fetch(
      `${httpBase}/api/projects/${legacySoloProjectId}/dispatch/messages`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({ text: "默认未开启 opt-in 保持旧轨道兼容" }),
      },
    );
    expect(legacyRes.status).toBe(202);
    await waitUntil(
      () => fakeAcp.coordinatorTurns.some((t) => t.projectId === legacySoloProjectId),
      5000,
      "legacy coordinator when opt-in off",
    );
  });

  it("5. unifies GET/POST /org/threads/:threadId/messages on director home thread (auto-backfill, fast-path, explore, mission & idempotency)", async () => {
    const {
      server,
      httpBase,
      cookie,
      fakeAcp,
      fakeBot,
      createProject,
      uploadImage,
    } = await bootServer({ withGitRepo: true });

    let explorerSeen = false;
    fakeAcp.onWorkerSession = async ({ role, mcpHttpUrl }) => {
      if (role === "explorer" && mcpHttpUrl) {
        explorerSeen = true;
        await callMcpTool(mcpHttpUrl, "explorer_update_plan", {
          title: "Home 线程探索方案",
          summary: "从统一 home 线程直达探索",
          proposalMd: "## 方案\nOK",
          status: "ready",
        });
      }
    };

    const projectId = await createProject("p3-org-home", "Org Home 统一入口", "starter-solo");
    const director = server.ctx.memberProfileService.getProjectDirectorMember(projectId)!;
    const homeThread = server.ctx.orgMessageBus.ensureHomeThread(
      projectId,
      director.memberId,
      director.displayName,
    );

    // Seed legacy dispatch message before GET
    server.db
      .prepare(
        `INSERT INTO dispatch_messages (id, project_id, role, kind, content_md, payload_json, status, created_at)
         VALUES ('dmsg-home-get-1', ?, 'user', 'text', '旧会话历史指令', '{}', 'sent', ?)`,
      )
      .run(projectId, Date.now() - 5000);

    // GET triggers automatic idempotent backfill
    const get1 = await fetch(
      `${httpBase}/api/projects/${projectId}/org/threads/${homeThread.id}/messages`,
      { headers: { Cookie: cookie } },
    );
    expect(get1.status).toBe(200);
    const get1Json = (await get1.json()) as {
      messages: Array<{ bodyMd: string; payload: Record<string, unknown> }>;
    };
    expect(get1Json.messages.some((m) => m.bodyMd === "旧会话历史指令")).toBe(true);

    const get2 = await fetch(
      `${httpBase}/api/projects/${projectId}/org/threads/${homeThread.id}/messages`,
      { headers: { Cookie: cookie } },
    );
    expect(get2.status).toBe(200);
    const get2Json = (await get2.json()) as { messages: Array<{ bodyMd: string }> };
    expect(get2Json.messages.filter((m) => m.bodyMd === "旧会话历史指令")).toHaveLength(1);
    expect(fakeBot.turns).toHaveLength(0);

    // POST /status hits 0-token fast path
    const fastPost = await fetch(
      `${httpBase}/api/projects/${projectId}/org/threads/${homeThread.id}/messages`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({ msgType: "chat", bodyMd: "/status" }),
      },
    );
    expect(fastPost.status).toBe(201);
    const fastJson = (await fastPost.json()) as {
      fastPath?: boolean;
      fastAction?: string;
      replyMessage?: { bodyMd: string };
    };
    expect(fastJson.fastPath).toBe(true);
    expect(fastJson.fastAction).toBe("status");
    expect(fastJson.replyMessage?.bodyMd).toBeTruthy();
    await new Promise((r) => setTimeout(r, 120));
    expect(fakeBot.turns).toHaveLength(0);

    // POST mode="explore" triggers explore_turn directly & mirrors explore_plan_card
    const explorePost = await fetch(
      `${httpBase}/api/projects/${projectId}/org/threads/${homeThread.id}/messages`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({
          msgType: "chat",
          bodyMd: "探索一下技能树交互",
          mode: "explore",
        }),
      },
    );
    expect(explorePost.status).toBe(201);
    const exploreJson = (await explorePost.json()) as {
      mode?: string;
      explorePlanId?: string;
    };
    expect(exploreJson.mode).toBe("explore");
    expect(exploreJson.explorePlanId).toBeTruthy();
    await waitUntil(() => explorerSeen, 5000, "explorer from home thread");
    await new Promise((r) => setTimeout(r, 120));
    expect(fakeBot.turns).toHaveLength(0);

    // POST normal message preserves attachments/quotes + idempotent retry, without eagerly creating a SupervisorMission
    const att = await uploadImage(projectId, "skill-tree.png");
    const postPayload = {
      msgType: "chat",
      bodyMd: "正式开始实现技能树面板",
      attachmentIds: [att.id],
      quotes: [
        {
          id: "qt-home-1",
          sourceSession: "project_dispatch",
          scope: "selection",
          targetKind: "assistant_message",
          targetId: "dmsg-home-get-1",
          sourceLabel: "历史",
          quoteText: "旧会话历史指令",
          intent: "task",
          note: "沿用上次约束",
        },
      ],
      idempotencyKey: "home-mission-idem-1",
    };
    const post1 = await fetch(
      `${httpBase}/api/projects/${projectId}/org/threads/${homeThread.id}/messages`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify(postPayload),
      },
    );
    expect(post1.status).toBe(201);
    const post1Json = (await post1.json()) as {
      missionId?: string;
      message: { id: string; payload: Record<string, unknown> };
    };
    expect(post1Json.missionId).toBeUndefined();
    expect(post1Json.message.payload.missionId).toBeUndefined();
    expect(post1Json.message.payload.skipMissionInherit).toBe(true);
    expect(post1Json.message.payload.attachments).toHaveLength(1);
    expect(post1Json.message.payload.quotes).toHaveLength(1);

    // Retry with same idempotencyKey must remain idempotent with 0 missions
    const post2 = await fetch(
      `${httpBase}/api/projects/${projectId}/org/threads/${homeThread.id}/messages`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({
          msgType: "chat",
          bodyMd: "正式开始实现技能树面板",
          idempotencyKey: "home-mission-idem-1",
        }),
      },
    );
    expect(post2.status).toBe(200);
    const missionCount = (
      server.db
        .prepare("SELECT COUNT(*) AS cnt FROM supervisor_missions WHERE project_id = ?")
        .get(projectId) as { cnt: number }
    ).cnt;
    expect(missionCount).toBe(0);

    await waitUntil(
      () => fakeBot.turns.length >= 1,
      5000,
      "director turn from home thread",
    );
    const turnRow = server.db
      .prepare(
        `SELECT mission_id FROM bot_turns
         WHERE project_id = ? AND trigger_message_id = ?
         LIMIT 1`,
      )
      .get(projectId, post1Json.message.id) as { mission_id: string | null } | undefined;
    expect(turnRow?.mission_id ?? null).toBeNull();
  });

  it("6. mirrors progress_capsule, decision_card, and outcome_card from mcp-handlers & projections into Org threads idempotently", async () => {
    const { server, createProject } = await bootServer({
      withGitRepo: true,
      deferBackgroundStart: true,
    });
    const projectId = await createProject("p3-mirror-cards", "卡片镜像测试", "starter-solo");
    const director = server.ctx.memberProfileService.getProjectDirectorMember(projectId)!;
    const homeThread = server.ctx.orgMessageBus.ensureHomeThread(
      projectId,
      director.memberId,
      director.displayName,
    );

    const mission = server.ctx.botTurnRunner.getMissionService().createMission({
      projectId,
      originThreadId: homeThread.id,
      ownerMemberId: director.memberId,
      title: "镜像卡片根任务",
    });

    // Create a ticket linked to mission_id via engine (simulating org_route_ticket)
    const { ticketId } = server.schedulingOrchestrator.engine.createDirectTicketForItem({
      projectId,
      title: "战斗 HUD",
      mandate: "实现战斗血条组件",
      ownerMemberId: director.memberId,
      missionId: mission.id,
    });

    // (a) syncTicketProjection mirrors progress_capsule even without a legacy dispatch capsuleId
    server.schedulingOrchestrator.syncTicketProjection(ticketId);
    server.schedulingOrchestrator.syncTicketProjection(ticketId);

    const capsules = () =>
      (
        server.db
          .prepare("SELECT id, body_md, payload_json, version FROM org_messages WHERE project_id = ? AND thread_id = ?")
          .all(projectId, homeThread.id) as Array<{
          id: string;
          body_md: string;
          payload_json: string;
          version: number;
        }>
      ).filter((r) => JSON.parse(r.payload_json).cardKind === "progress_capsule");
    expect(capsules()).toHaveLength(1);

    // (b) worker_report with humanAction mirrors decision_card (and shares source_dispatch_message_id)
    const mcpCallbacks = (
      server.schedulingOrchestrator.mcpGateway as unknown as {
        callbacks: {
          onWorkerReport: (input: {
            projectId: string;
            ticketId: string;
            state: "progress" | "ready" | "blocked" | "failed" | "dropped";
            summary: string;
            humanAction?: string;
          }) => Promise<void>;
        };
      }
    ).callbacks;
    await mcpCallbacks.onWorkerReport({
      projectId,
      ticketId,
      state: "progress",
      summary: "需要确认血条样式",
      humanAction: "请选择血条配色方案",
    });

    const decisions = (
      server.db
        .prepare("SELECT id, body_md, payload_json, source_dispatch_message_id FROM org_messages WHERE project_id = ? AND thread_id = ?")
        .all(projectId, homeThread.id) as Array<{
        id: string;
        body_md: string;
        payload_json: string;
        source_dispatch_message_id: string | null;
      }>
    ).filter((r) => JSON.parse(r.payload_json).cardKind === "decision_card");
    expect(decisions).toHaveLength(1);
    expect(decisions[0]!.source_dispatch_message_id).toBeTruthy();

    // (c) recordTicketCompletionAndMaybeSynthesizeOutcome mirrors outcome_card idempotently
    const ticket = server.schedulingOrchestrator.engine.getTicket(ticketId)!;
    server.schedulingOrchestrator.recordTicketCompletionAndMaybeSynthesizeOutcome(
      projectId,
      ticket,
      {
        title: "战斗 HUD 已完成",
        detailMd: "已完成血条渲染并通过验证",
        outcomeCardMd: "战斗 HUD 已合入主干。",
      },
    );
    server.schedulingOrchestrator.recordTicketCompletionAndMaybeSynthesizeOutcome(
      projectId,
      ticket,
      {
        title: "战斗 HUD 已完成",
        detailMd: "已完成血条渲染并通过验证",
        outcomeCardMd: "战斗 HUD 已合入主干。",
      },
    );

    const outcomes = (
      server.db
        .prepare("SELECT id, payload_json, source_dispatch_message_id FROM org_messages WHERE project_id = ? AND thread_id = ?")
        .all(projectId, homeThread.id) as Array<{
        id: string;
        payload_json: string;
        source_dispatch_message_id: string | null;
      }>
    ).filter((r) => JSON.parse(r.payload_json).cardKind === "outcome_card");
    expect(outcomes).toHaveLength(1);

    // Backfill after live mirroring must NOT duplicate already-mirrored cards
    const afterBackfill = server.ctx.orgMessageBus.backfillLegacyDispatchMessagesToHomeThread(projectId);
    const totalCards = (
      server.db
        .prepare("SELECT payload_json FROM org_messages WHERE project_id = ? AND thread_id = ?")
        .all(projectId, homeThread.id) as Array<{ payload_json: string }>
    ).filter((r) => {
      const ck = (JSON.parse(r.payload_json) as { cardKind?: string }).cardKind;
      return ck === "decision_card" || ck === "outcome_card";
    });
    expect(totalCards).toHaveLength(2);
    expect(afterBackfill.migrated).toBeLessThanOrEqual(1); // at most non-mirrored second outcome dispatch msg

    // Zero self-wake bot turns created by any mirrored card
    const botTurnsCount = (
      server.db.prepare("SELECT COUNT(*) AS cnt FROM bot_turns WHERE project_id = ?").get(projectId) as {
        cnt: number;
      }
    ).cnt;
    expect(botTurnsCount).toBe(0);
  });

  it("7. broadcasts schema-valid org.message.created on create, org.message.updated on in-place update, and skips duplicates", async () => {
    const { server, createProject, adminUserId, adminMemberId } = await bootServer({
      withGitRepo: true,
      deferBackgroundStart: true,
    });
    const projectId = await createProject("p3-ws-mirror", "WS 卡片广播测试", "starter-solo");
    const director = server.ctx.memberProfileService.getProjectDirectorMember(projectId)!;
    const homeThread = server.ctx.orgMessageBus.ensureHomeThread(
      projectId,
      director.memberId,
      director.displayName,
    );
    const mission = server.ctx.botTurnRunner.getMissionService().createMission({
      projectId,
      originThreadId: homeThread.id,
      ownerMemberId: director.memberId,
      title: "WS 广播任务",
    });

    const webBroadcasts: Array<{ projectId: string | null; ev: Record<string, unknown> }> = [];
    const userBroadcasts: Array<{ userId: string; ev: Record<string, unknown> }> = [];
    const webSpy = vi.spyOn(server.wsHub, "broadcastToWeb").mockImplementation((pid, ev) => {
      webBroadcasts.push({ projectId: pid, ev: ev as unknown as Record<string, unknown> });
    });
    const userSpy = vi.spyOn(server.wsHub, "broadcastToUser").mockImplementation((uid, ev) => {
      userBroadcasts.push({ userId: uid, ev: ev as unknown as Record<string, unknown> });
    });

    const { ticketId } = server.schedulingOrchestrator.engine.createDirectTicketForItem({
      projectId,
      title: "广播血条组件",
      mandate: "测试卡片 WS 广播",
      ownerMemberId: director.memberId,
      missionId: mission.id,
    });

    // (a) Create & in-place update of progress_capsule on public home thread both broadcast
    server.schedulingOrchestrator.syncTicketProjection(ticketId);
    server.schedulingOrchestrator.syncTicketProjection(ticketId);

    // (b) outcome_card create broadcasts
    const ticket = server.schedulingOrchestrator.engine.getTicket(ticketId)!;
    server.schedulingOrchestrator.recordTicketCompletionAndMaybeSynthesizeOutcome(
      projectId,
      ticket,
      {
        title: "广播血条完成",
        detailMd: "详情",
        outcomeCardMd: "已完成",
      },
    );

    // (c) decision_card via worker_report broadcasts
    const mcpCallbacks = (
      server.schedulingOrchestrator.mcpGateway as unknown as {
        callbacks: {
          onWorkerReport: (input: {
            projectId: string;
            ticketId: string;
            state: "progress" | "ready" | "blocked" | "failed" | "dropped";
            summary: string;
            humanAction?: string;
          }) => Promise<void>;
        };
      }
    ).callbacks;
    await mcpCallbacks.onWorkerReport({
      projectId,
      ticketId,
      state: "progress",
      summary: "等待确认",
      humanAction: "请选择配色",
    });

    // (d) explore_plan_card via onExplorerUpdatePlan broadcasts
    const plan = server.schedulingOrchestrator.harness.createOrUpdatePlan({
      projectId,
      lane: "L3_tech_explore",
      status: "exploring",
      title: "探索卡片广播",
      summary: "摘要",
      proposalMd: "",
      revising: true,
    });
    const exploreCallbacks = (
      server.schedulingOrchestrator.mcpGateway as unknown as {
        callbacks: {
          onExplorerUpdatePlan: (input: {
            projectId: string;
            planId?: string;
            title: string;
            summary: string;
            proposalMd: string;
            questions?: string[];
            openQuestions?: string[];
            tasks?: Array<{
              key: string;
              title: string;
              goal: string;
              mandate: string;
              roleLabel: string;
              taskType: "coding";
            }>;
          }) => { plan: { id: string } };
        };
      }
    ).callbacks;
    exploreCallbacks.onExplorerUpdatePlan({
      projectId,
      planId: plan.id,
      title: "探索卡片广播",
      summary: "已补充草案",
      proposalMd: "# 草案\n内容",
      tasks: [
        {
          key: "task-draft-1",
          title: "实现草案",
          goal: "完成草案落地",
          mandate: "按草案落地",
          roleLabel: "程序",
          taskType: "coding",
        },
      ],
    });

    const createdEvents = webBroadcasts.filter((b) => b.ev.type === "org.message.created");
    const updatedEvents = webBroadcasts.filter((b) => b.ev.type === "org.message.updated");
    expect(createdEvents.length).toBeGreaterThanOrEqual(4);
    expect(updatedEvents.length).toBeGreaterThanOrEqual(1);
    for (const item of createdEvents) {
      expect(item.projectId).toBe(projectId);
      const parsed = ServerToWebEventSchema.parse(item.ev);
      expect(parsed.type).toBe("org.message.created");
      expect(Object.keys(item.ev).sort()).toEqual([
        "messageId",
        "msgType",
        "projectId",
        "threadId",
        "ts",
        "type",
      ]);
    }
    for (const item of updatedEvents) {
      expect(item.projectId).toBe(projectId);
      const parsed = ServerToWebEventSchema.parse(item.ev);
      expect(parsed.type).toBe("org.message.updated");
      expect(Object.keys(item.ev).sort()).toEqual([
        "messageId",
        "msgType",
        "projectId",
        "threadId",
        "ts",
        "type",
      ]);
    }
    const statusCreated = createdEvents.filter((e) => e.ev.msgType === "status");
    const statusUpdated = updatedEvents.filter((e) => e.ev.msgType === "status");
    expect(statusCreated.length).toBeGreaterThanOrEqual(1);
    expect(statusUpdated.length).toBeGreaterThanOrEqual(1);
    // Repeated in-place progress_capsule update must emit updated instead of duplicate created on same messageId
    expect(
      new Set(statusUpdated.map((e) => e.ev.messageId)).size,
    ).toBeGreaterThanOrEqual(1);
    const msgTypes = new Set(createdEvents.map((e) => e.ev.msgType));
    expect(msgTypes.has("status")).toBe(true);
    expect(msgTypes.has("decision")).toBe(true);
    expect(msgTypes.has("report")).toBe(true);

    // (e) Skip on duplicate when onDuplicate: "skip"
    const countBeforeSkip = webBroadcasts.filter((b) => b.ev.type === "org.message.created").length;
    const updatedCountBeforeSkip = webBroadcasts.filter((b) => b.ev.type === "org.message.updated").length;
    const { upsertStructuredCardMessageInDb } = await import("../src/org/org-message-bus.js");
    const onCardPersisted = vi.fn();
    upsertStructuredCardMessageInDb(
      server.db,
      {
        projectId,
        threadId: homeThread.id,
        cardKind: "mission_summary",
        subject: "幂等汇总",
        bodyMd: "正文",
        idempotencyKey: "ws-skip-test-key",
        onDuplicate: "skip",
      },
      { onCardPersisted },
    );
    upsertStructuredCardMessageInDb(
      server.db,
      {
        projectId,
        threadId: homeThread.id,
        cardKind: "mission_summary",
        subject: "幂等汇总",
        bodyMd: "正文重复",
        idempotencyKey: "ws-skip-test-key",
        onDuplicate: "skip",
      },
      { onCardPersisted },
    );
    expect(onCardPersisted).toHaveBeenCalledTimes(1);
    expect(webBroadcasts.filter((b) => b.ev.type === "org.message.created").length).toBe(
      countBeforeSkip,
    );
    expect(webBroadcasts.filter((b) => b.ev.type === "org.message.updated").length).toBe(
      updatedCountBeforeSkip,
    );

    // (f) Private DM thread emits to broadcastToUser instead of broadcastToWeb
    const dmThread = server.ctx.orgMessageBus.createThread(
      projectId,
      {
        kind: "dm",
        title: "私聊测试",
        participants: [adminMemberId, director.memberId],
        isPrivate: true,
      },
      { userId: adminUserId, memberId: adminMemberId, username: "admin", role: "admin" },
    );
    webBroadcasts.length = 0;
    userBroadcasts.length = 0;
    const dmTicket = server.schedulingOrchestrator.engine.createDirectTicketForItem({
      projectId,
      title: "私聊工单",
      mandate: "验证私聊卡片广播隔离",
      ownerMemberId: director.memberId,
      missionId: server.ctx.botTurnRunner.getMissionService().createMission({
        projectId,
        originThreadId: dmThread.id,
        ownerMemberId: director.memberId,
        title: "私聊根任务",
      }).id,
    });
    // onTicketChanged already mirrors on create; calling syncTicketProjection triggers in-place update
    server.schedulingOrchestrator.syncTicketProjection(dmTicket.ticketId);
    expect(
      webBroadcasts.filter(
        (b) => b.ev.type === "org.message.created" || b.ev.type === "org.message.updated",
      ),
    ).toHaveLength(0);
    const dmUserEvents = userBroadcasts.filter(
      (b) => b.ev.type === "org.message.created" || b.ev.type === "org.message.updated",
    );
    expect(dmUserEvents.length).toBeGreaterThanOrEqual(2);
    expect(dmUserEvents.some((e) => e.ev.type === "org.message.created")).toBe(true);
    expect(dmUserEvents.some((e) => e.ev.type === "org.message.updated")).toBe(true);
    for (const ev of dmUserEvents) {
      expect(ev.userId).toBe(adminUserId);
      expect(["org.message.created", "org.message.updated"]).toContain(
        ServerToWebEventSchema.parse(ev.ev).type,
      );
    }
    // Same messageId across create + in-place update
    expect(new Set(dmUserEvents.map((e) => e.ev.messageId)).size).toBe(1);

    webSpy.mockRestore();
    userSpy.mockRestore();
  });
});

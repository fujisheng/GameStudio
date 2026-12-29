import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_MEMBER_RUNTIME_POLICY,
  STUDIO_GLOBAL_SCOPE_ID,
  ServerToWebEventSchema,
} from "@gamestudio/protocol";
import { buildServer } from "../src/app.js";
import { loadServerConfig } from "../src/config.js";
import type {
  BotDriver,
  BotDriverTurnRequest,
  BotDriverTurnResult,
} from "../src/org/bot-turn-runner.js";
import { FakeAcpDriver } from "./helpers/fake-acp-driver.js";

const TEMP_BASE =
  process.env.TMPDIR?.trim() ||
  "/Volumes/FData/MacStorage/Temporary/gamestudio";

function git(cwd: string, args: string[]): string {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

async function waitUntil(
  predicate: () => boolean | Promise<boolean>,
  timeoutMs = 8000,
  label = "condition",
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error(`Timed out waiting for ${label}`);
}

class ScriptedBotDriver implements BotDriver {
  readonly driverName = "scripted-p4-e2e-bot";
  turns: Array<{
    projectId: string;
    memberId: string;
    turnId: string;
    prompt: string;
    savedDriverSessionId: string | null | undefined;
    modelTier: string | undefined;
  }> = [];
  private handler:
    | ((req: BotDriverTurnRequest) => Promise<BotDriverTurnResult> | BotDriverTurnResult)
    | null = null;

  setHandler(
    fn:
      | ((req: BotDriverTurnRequest) => Promise<BotDriverTurnResult> | BotDriverTurnResult)
      | null,
  ) {
    this.handler = fn;
  }

  async executeTurn(req: BotDriverTurnRequest): Promise<BotDriverTurnResult> {
    this.turns.push({
      projectId: req.projectId,
      memberId: req.memberId,
      turnId: req.turnId,
      prompt: req.prompt,
      savedDriverSessionId: req.savedDriverSessionId,
      modelTier: req.mcpContext?.modelTier,
    });
    if (this.handler) {
      return await this.handler(req);
    }
    return {
      outputText: "已完成处理。",
      driverName: this.driverName,
      providerId: "fake",
      modelId: "fake-standard",
      inputTokens: 100,
      cachedInputTokens: 40,
      outputTokens: 30,
      totalTokens: 130,
      estimatedCostUsd: 0.005,
      usageSource: "provider_actual",
      driverSessionId: req.savedDriverSessionId ?? `drv-${req.memberId}`,
      warmSessionReused: Boolean(req.savedDriverSessionId),
      modelTier: req.mcpContext?.modelTier,
    };
  }
}

describe("Phase 4-1: Full-chain E2E multi-member collaboration stress suite (7 scenarios)", () => {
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

  function createGitRepoWithLedgers(baseDir: string): string {
    const repoDir = path.join(baseDir, "repo-e2e");
    fs.mkdirSync(repoDir, { recursive: true });
    git(repoDir, ["init", "-q", "-b", "main"]);
    git(repoDir, ["config", "user.email", "e2e@gamestudio.local"]);
    git(repoDir, ["config", "user.name", "E2E"]);
    const ledgerDir = path.join(repoDir, "docs", "_ledger");
    fs.mkdirSync(ledgerDir, { recursive: true });
    fs.writeFileSync(path.join(ledgerDir, "CONSTRAINTS.md"), "# CONSTRAINTS\n- ZERO_HEX_HARDCODE\n");
    fs.writeFileSync(path.join(ledgerDir, "STATE_DIGEST.md"), "# STATE\n- Phase 4 E2E\n");
    fs.writeFileSync(path.join(ledgerDir, "REPO_MAP.md"), "# REPO\n- apps/server\n- apps/web\n");
    fs.mkdirSync(path.join(repoDir, ".gamestudio"), { recursive: true });
    fs.writeFileSync(
      path.join(repoDir, ".gamestudio", "gate.json"),
      JSON.stringify({ commands: [{ name: "quick", command: "node -e 'process.exit(0)'" }] }),
    );
    git(repoDir, ["add", "."]);
    git(repoDir, ["commit", "-q", "-m", "init"]);
    return repoDir;
  }

  async function bootE2E(opts?: { withGitRepo?: boolean; deferBackgroundStart?: boolean }) {
    const tmp = makeTmp("gs-p4-e2e-");
    const dataDir = path.join(tmp, "data");
    const repoDir = opts?.withGitRepo
      ? createGitRepoWithLedgers(tmp)
      : path.join(tmp, "plain-ws");
    if (!opts?.withGitRepo) {
      fs.mkdirSync(repoDir, { recursive: true });
    }

    const fakeAcp = new FakeAcpDriver();
    const evictSpy = vi.fn().mockResolvedValue(undefined);
    (fakeAcp as unknown as { evictIdleBotResidentSessions: typeof evictSpy }).evictIdleBotResidentSessions =
      evictSpy;
    const fakeBot = new ScriptedBotDriver();

    const server = await buildServer(
      loadServerConfig({
        ...process.env,
        STUDIO_DATA_DIR: dataDir,
        STUDIO_HOST: "127.0.0.1",
        STUDIO_PORT: "0",
        STUDIO_ADMIN_USERNAME: "admin",
        STUDIO_ADMIN_PASSWORD: "admin-password-123",
        STUDIO_TOKEN_SECRET: "sched-p4-e2e-secret-0123456789abcdef",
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

    const loginAs = async (username: string, password: string) => {
      const res = await fetch(`${httpBase}/api/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, password }),
      });
      expect(res.status).toBe(200);
      const cookie = res.headers.get("set-cookie")?.split(";")[0] ?? "";
      const json = (await res.json()) as { user: { id: string }; memberId: string };
      return { cookie, userId: json.user.id, memberId: json.memberId };
    };

    const admin = await loginAs("admin", "admin-password-123");

    const createUser = async (username: string, displayName: string, role: "member" | "admin" = "member") => {
      const password = `${username}-pass-123`;
      const res = await fetch(`${httpBase}/api/users`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: admin.cookie },
        body: JSON.stringify({ username, displayName, password, role }),
      });
      expect(res.status).toBe(201);
      return loginAs(username, password);
    };

    const createProject = async (slug: string, name: string) => {
      const res = await fetch(`${httpBase}/api/projects`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: admin.cookie },
        body: JSON.stringify({
          slug,
          name,
          engineType: "web",
          orgTemplateSlug: "starter-solo",
          settings: { localPath: repoDir },
        }),
      });
      expect(res.status).toBe(201);
      const json = (await res.json()) as { project: { id: string } };
      const pid = json.project.id;
      const now = Date.now();
      server.db
        .prepare(
          "INSERT OR IGNORE INTO project_dispatch_threads (project_id, orca_repo_path, status, created_at, updated_at) VALUES (?, ?, 'idle', ?, ?)",
        )
        .run(pid, repoDir, now, now);
      server.db
        .prepare("UPDATE project_dispatch_threads SET orca_repo_path = ? WHERE project_id = ?")
        .run(repoDir, pid);
      return pid;
    };

    const createBot = async (
      projectId: string,
      displayName: string,
      optsBot?: { behaviorProfile?: string; permissions?: Record<string, boolean> },
    ) => {
      const res = await fetch(`${httpBase}/api/projects/${projectId}/org/members`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: admin.cookie },
        body: JSON.stringify({
          kind: "bot",
          displayName,
          orgRole: "member",
          behaviorProfile: optsBot?.behaviorProfile ?? "specialist",
          permissions: optsBot?.permissions ?? {
            message: true,
            dispatch: true,
            create_group: false,
            edit_item: true,
            view: true,
          },
        }),
      });
      expect(res.status).toBe(201);
      const json = (await res.json()) as { member: { memberId: string; displayName: string } };
      return json.member;
    };

    return {
      server,
      httpBase,
      repoDir,
      fakeAcp,
      evictSpy,
      fakeBot,
      admin,
      createUser,
      createProject,
      createBot,
    };
  }

  it("1. unified supervisor spine performs idempotent lossless backfill and creates default SupervisorMission", async () => {
    const { server, httpBase, admin, fakeBot, createProject } = await bootE2E();
    const projectId = await createProject("p4-s1", "S1 统一主干");
    const director = server.ctx.memberProfileService.getProjectDirectorMember(projectId)!;
    const homeThread = server.ctx.orgMessageBus.ensureHomeThread(projectId, director.memberId, director.displayName);

    // Seed legacy dispatch_messages
    const now = Date.now() - 60_000;
    server.db
      .prepare(
        `INSERT INTO dispatch_messages (
           id, project_id, role, kind, content_md, payload_json, status, created_at
         ) VALUES
           ('dmsg-s1-1', ?, 'user', 'text', '历史需求：优化战斗帧率', '{}', 'sent', ?),
           ('dmsg-s1-2', ?, 'dispatcher', 'text', '收到，已整理渲染剖析计划', '{}', 'sent', ?)`,
      )
      .run(projectId, now + 1000, projectId, now + 2000);

    const turnsBefore = fakeBot.turns.length;

    // First & second GET must backfill idempotently with 0 duplicate rows and 0 wake storm
    const g1 = await fetch(
      `${httpBase}/api/projects/${projectId}/org/threads/${homeThread.id}/messages`,
      { headers: { Cookie: admin.cookie } },
    );
    expect(g1.status).toBe(200);
    const g1Json = (await g1.json()) as { messages: Array<{ bodyMd: string }> };
    expect(g1Json.messages.some((m) => m.bodyMd.includes("优化战斗帧率"))).toBe(true);
    expect(g1Json.messages.some((m) => m.bodyMd.includes("渲染剖析计划"))).toBe(true);

    const g2 = await fetch(
      `${httpBase}/api/projects/${projectId}/org/threads/${homeThread.id}/messages`,
      { headers: { Cookie: admin.cookie } },
    );
    expect(g2.status).toBe(200);
    const g2Json = (await g2.json()) as { messages: Array<{ bodyMd: string }> };
    expect(g2Json.messages).toHaveLength(g1Json.messages.length);
    expect(fakeBot.turns.length).toBe(turnsBefore);

    // Send requirement via unified director home thread -> lazily creates SupervisorMission with default modes
    fakeBot.setHandler(async (req) => {
      await req.callTool("org_item_add", { title: "联机大厅架构方案" });
      return {
        outputText: "已拆解并创建架构方案任务。",
        driverName: fakeBot.driverName,
        providerId: "fake",
        modelId: "fake-standard",
        inputTokens: 100,
        cachedInputTokens: 40,
        outputTokens: 30,
        totalTokens: 130,
        estimatedCostUsd: 0.005,
        usageSource: "provider_actual",
        driverSessionId: req.savedDriverSessionId ?? `drv-${req.memberId}`,
        warmSessionReused: Boolean(req.savedDriverSessionId),
        modelTier: req.mcpContext?.modelTier,
      };
    });
    const pRes = await fetch(
      `${httpBase}/api/projects/${projectId}/org/threads/${homeThread.id}/messages`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: admin.cookie },
        body: JSON.stringify({
          msgType: "chat",
          bodyMd: "请拆解并推进新版本联机大厅架构方案",
        }),
      },
    );
    expect(pRes.status).toBe(201);
    const pJson = (await pRes.json()) as { missionId?: string };
    expect(pJson.missionId).toBeUndefined();

    await waitUntil(
      () => server.ctx.botTurnRunner.getMissionService().listMissions(projectId).length === 1,
      5000,
      "lazy mission from org_item_add",
    );
    const mission = server.ctx.botTurnRunner.getMissionService().listMissions(projectId)[0]!;
    expect(mission).toBeTruthy();
    expect(mission.delegationMode).toBe("smart");
    expect(mission.summaryCadence).toBe("batch_closure");
    expect(mission.tokenEconomyMode).toBe("balanced");
  });

  it("2. dynamic group hits turn/message caps, requires director closure, archives with <=300 char post-back, and blocks post-conclusion turns at 0 tokens", async () => {
    const { server, admin, fakeBot, createProject, createBot } = await bootE2E({
      deferBackgroundStart: true,
    });
    const projectId = await createProject("p4-s2", "S2 动态群护栏");
    const director = server.ctx.memberProfileService.getProjectDirectorMember(projectId)!;
    const homeThread = server.ctx.orgMessageBus.ensureHomeThread(projectId, director.memberId, director.displayName);
    const designer = await createBot(projectId, "策划小美");
    const coder = await createBot(projectId, "程序阿强");

    const mission = server.ctx.botTurnRunner.getMissionService().createMission({
      projectId,
      originThreadId: homeThread.id,
      ownerMemberId: director.memberId,
      requestedByUserId: admin.userId,
      title: "技能系统对齐",
      originalRequestText: "对齐技能冷却与前摇",
    });

    // Director creates dynamic group via real gsorg MCP handler
    const createdGroup = (await server.ctx.botTurnRunner.handleMcpToolCall(
      {
        projectId,
        memberId: director.memberId,
        botTurnId: "t-seed-s2",
        readScopeTier: "R1",
        hopCount: 0,
        triggerThreadId: homeThread.id,
      },
      "org_create_group",
      {
        title: "技能参数对齐群",
        participantMemberIds: [designer.memberId, coder.memberId],
        missionId: mission.id,
        maxMessages: 4,
        maxTurnsPerMember: 1,
        initialPromptMd: "请各自确认技能前摇与冷却参数。",
      },
    )) as { created: boolean; threadId: string };
    expect(createdGroup.created).toBe(true);
    const groupThreadId = createdGroup.threadId;

    // Designer replies once -> hits per-member turn cap (1) on next attempt
    server.ctx.orgMessageBus.postMessage(
      projectId,
      groupThreadId,
      { msgType: "chat", bodyMd: "策划建议：前摇 120ms，冷却 6s。" },
      { memberId: designer.memberId, isBot: true },
    );
    const turnCapDecision = server.ctx.orgGuardrailService.checkPreTurnGuardrails({
      projectId,
      memberId: designer.memberId,
      threadId: groupThreadId,
      hopCount: 0,
      isDirector: false,
    });
    expect(turnCapDecision.allowed).toBe(false);
    expect(turnCapDecision.heldReason).toBe("dynamic_group_turn_cap");

    // Push messages to reach group_max_messages = 4
    server.ctx.orgMessageBus.postMessage(
      projectId,
      groupThreadId,
      { msgType: "chat", bodyMd: "程序确认：120ms 可通过动画事件精确触发。" },
      { memberId: coder.memberId, isBot: true },
    );
    server.ctx.orgMessageBus.postMessage(
      projectId,
      groupThreadId,
      { msgType: "chat", bodyMd: "补充：冷却计时统一走服务端确定性 Tick。" },
      { userId: admin.userId, memberId: admin.memberId },
    );

    const msgCapDecision = server.ctx.orgGuardrailService.checkPreTurnGuardrails({
      projectId,
      memberId: director.memberId,
      threadId: groupThreadId,
      hopCount: 0,
      isDirector: true,
    });
    expect(msgCapDecision.allowed).toBe(false);
    expect(msgCapDecision.heldReason).toBe("dynamic_group_message_cap");
    expect(msgCapDecision.detail?.requiresDirectorClosure).toBe(true);

    // Director concludes & archives group with >300 char summary -> truncated <=300 & posted back
    const longSummary = "结论：".padEnd(420, "已确认参数方案。");
    const concluded = (await server.ctx.botTurnRunner.handleMcpToolCall(
      {
        projectId,
        memberId: director.memberId,
        botTurnId: "t-close-s2",
        readScopeTier: "R1",
        hopCount: 0,
        triggerThreadId: homeThread.id,
      },
      "org_conclude_group",
      {
        threadId: groupThreadId,
        summaryMd: longSummary,
        archive: true,
        missionId: mission.id,
        parentThreadId: homeThread.id,
      },
    )) as {
      threadId: string;
      groupStatus: string;
      archivedAt: number | null;
      summaryMd: string;
      parentMessageId: string | null;
    };
    expect(concluded.groupStatus).toBe("archived");
    expect(concluded.archivedAt).toBeTruthy();
    expect(concluded.summaryMd.length).toBeLessThanOrEqual(300);
    expect(concluded.parentMessageId).toBeTruthy();

    // Subsequent queued turn in concluded group is blocked BEFORE driver invocation (0 tokens)
    const turnsBefore = fakeBot.turns.length;
    const queuedRowId = "bturn-after-close-s2";
    const now = Date.now();
    server.db
      .prepare(
        `INSERT INTO bot_turns (
           id, project_id, member_id, trigger_kind, thread_id, status, outcome,
           driver_name, read_scope_tier, created_at, updated_at
         ) VALUES (?, ?, ?, 'message', ?, 'queued', 'pending', 'scripted', 'R0', ?, ?)`,
      )
      .run(queuedRowId, projectId, coder.memberId, groupThreadId, now, now);

    const blocked = await server.ctx.botTurnRunner.executeQueuedTurn(queuedRowId);
    expect(blocked?.status).toBe("held");
    expect(blocked?.heldReason).toBe("dynamic_group_concluded");
    expect(blocked?.totalTokens ?? 0).toBe(0);
    expect(fakeBot.turns.length).toBe(turnsBefore);
  });

  it("3. supports atomic work item assign wake, parallel DAG dispatch, coder bot agent spawn, and human personal AI agent spawn", async () => {
    const { server, httpBase, admin, fakeBot, createProject, createBot } = await bootE2E({
      withGitRepo: true,
    });
    const projectId = await createProject("p4-s3", "S3 原子分工与平等多Agent");
    const director = server.ctx.memberProfileService.getProjectDirectorMember(projectId)!;
    const coder = await createBot(projectId, "客户端主程", {
      permissions: { message: true, dispatch: true, edit_item: true, create_item: true, view: true },
    });

    // Director creates & assigns work item to coder bot -> wakes coder atomically (not self)
    const wiRes = await server.ctx.workItemService.createWorkItem(
      projectId,
      {
        title: "实现背包拖拽排序",
        descriptionMd: "支持格子互换与空位落点",
        doneMeans: "单测与拖拽 E2E 通过",
        assigneeMemberId: coder.memberId,
      },
      { memberId: director.memberId, isBot: true },
    );
    await waitUntil(
      () => fakeBot.turns.some((t) => t.memberId === coder.memberId),
      6000,
      "coder wake on work item assignment",
    );
    expect(fakeBot.turns.some((t) => t.memberId === director.memberId)).toBe(false);

    // Director dispatches 2 parallel DAG tickets via org_route_ticket batch
    const batch = (await server.ctx.botTurnRunner.handleMcpToolCall(
      {
        projectId,
        memberId: director.memberId,
        botTurnId: "t-batch-s3",
        readScopeTier: "R1",
        hopCount: 0,
      },
      "org_route_ticket",
      {
        items: [
          {
            localKey: "bag-core-tests",
            title: "背包数据层单测",
            mandate: "编写纯核心拖拽交换逻辑单元测试",
            taskType: "coding",
            itemId: wiRes.id,
          },
          {
            localKey: "bag-ui-anim",
            title: "背包 UI 反馈动画",
            mandate: "补齐拖拽悬停高亮与松手动画",
            taskType: "coding",
            itemId: wiRes.id,
          },
        ],
      },
    )) as { tickets: Array<{ ticketId: string }> };
    expect(batch.tickets).toHaveLength(2);

    // Coder bot spawns its own CLI agent
    const coderTicket = (await server.ctx.botTurnRunner.handleMcpToolCall(
      {
        projectId,
        memberId: coder.memberId,
        botTurnId: "t-coder-s3",
        readScopeTier: "R1",
        hopCount: 0,
      },
      "org_route_ticket",
      {
        title: "修复拖拽越界边界",
        mandate: "添加边缘格子越界保护",
        taskType: "coding",
        itemId: wiRes.id,
      },
    )) as { ticketId?: string; id?: string };
    expect(coderTicket.ticketId ?? coderTicket.id).toBeTruthy();

    // Human Owner spawns personal AI Agent via HTTP route
    const spawnRes = await fetch(
      `${httpBase}/api/projects/${projectId}/members/${admin.memberId}/agents`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: admin.cookie },
        body: JSON.stringify({
          title: "个人代码审查助手",
          mandate: "审查背包模块边界条件与性能",
          roleLabel: "审查",
          workItemId: wiRes.id,
        }),
      },
    );
    expect(spawnRes.status).toBe(201);
    const listRes = await fetch(
      `${httpBase}/api/projects/${projectId}/members/${admin.memberId}/agents`,
      { headers: { Cookie: admin.cookie } },
    );
    expect(listRes.status).toBe(200);
    const listJson = (await listRes.json()) as { agents: Array<{ title: string }> };
    expect(listJson.agents.some((a) => a.title === "个人代码审查助手")).toBe(true);
  });

  it("4. maintains resident single-brain DM->group delta, 1-line ledger skip, provider_actual cached tokens, and balanced tiering", async () => {
    const { server, admin, fakeBot, createProject, createBot } = await bootE2E({
      withGitRepo: true,
    });
    const projectId = await createProject("p4-s4", "S4 常驻单脑与省流");
    const director = server.ctx.memberProfileService.getProjectDirectorMember(projectId)!;
    const coder = await createBot(projectId, "程序伙伴");

    const dmThread = server.ctx.orgMessageBus.createThread(
      projectId,
      { kind: "dm", title: "私聊决策", participants: [admin.memberId, director.memberId] },
      { userId: admin.userId, memberId: admin.memberId },
    );
    const groupThread = server.ctx.orgMessageBus.createThread(
      projectId,
      {
        kind: "channel",
        title: "研发群",
        participants: [admin.memberId, director.memberId, coder.memberId],
        settings: { mentionOnly: true },
      },
      { userId: admin.userId, memberId: admin.memberId },
    );

    fakeBot.setHandler((req) => ({
      outputText: "已按最新私聊共识推进。",
      driverName: fakeBot.driverName,
      providerId: "fake",
      modelId: req.mcpContext?.modelTier === "economy" ? "fake-eco" : "fake-std",
      inputTokens: 120,
      cachedInputTokens: 90,
      outputTokens: 40,
      totalTokens: 160,
      estimatedCostUsd: 0.003,
      usageSource: "provider_actual",
      driverSessionId: "resident-dir-s4",
      warmSessionReused: Boolean(req.savedDriverSessionId),
      modelTier: req.mcpContext?.modelTier,
    }));

    // Turn 1: DM (cold start — includes full 3 ledgers)
    server.ctx.orgMessageBus.postMessage(
      projectId,
      dmThread.id,
      { msgType: "chat", bodyMd: "私聊约定：帧率锁 60fps 并优先合批" },
      { userId: admin.userId, memberId: admin.memberId },
    );
    await waitUntil(() => fakeBot.turns.length >= 1, 6000, "director DM turn");
    expect(fakeBot.turns[0]!.prompt).toContain("CONSTRAINTS.md");

    // Post another DM message after turn 1 cursor so group turn gets delta
    server.ctx.orgMessageBus.postMessage(
      projectId,
      dmThread.id,
      { msgType: "status", bodyMd: "追加备注：音效采样率改用 48kHz" },
      { userId: admin.userId, memberId: admin.memberId },
    );

    // Turn 2: Group turn mentioning director -> warm session reuses cursor delta + 1-line ledger skip
    server.ctx.orgMessageBus.postMessage(
      projectId,
      groupThread.id,
      { msgType: "chat", bodyMd: `@${director.slug ?? director.displayName} 请同步最新要求` },
      { userId: admin.userId, memberId: admin.memberId },
    );
    await waitUntil(() => fakeBot.turns.length >= 2, 6000, "director group turn");
    expect(fakeBot.turns[1]!.prompt).toContain("音效采样率改用 48kHz");
    expect(fakeBot.turns[1]!.prompt).toContain("项目账本：无变更");

    const persistedTurns = server.ctx.botTurnRunner.listMemberTurns(projectId, director.memberId, 5);
    const warmTurn = persistedTurns.find((t) => t.warmSessionReused === true);
    expect(warmTurn).toBeTruthy();
    expect(warmTurn?.usageSource).toBe("provider_actual");
    expect(warmTurn?.cachedInputTokens).toBe(90);
    expect(warmTurn?.modelTier).toBe("economy");

    // Balanced tiering: complex planning/architecture/review turn uses standard tier organically
    const complexScheduled = server.ctx.botTurnRunner.scheduleBotTurn({
      projectId,
      memberId: director.memberId,
      triggerKind: "message",
      threadId: groupThread.id,
      manualPrompt: "请评审联机架构方案并拆解里程碑",
      idempotencyKey: "complex-review-s4",
    });
    await waitUntil(
      () => fakeBot.turns.some((t) => t.turnId === complexScheduled.turn.id),
      6000,
      "standard tier complex turn",
    );
    const complexRow = server.ctx.botTurnRunner.getTurnDetail(projectId, complexScheduled.turn.id);
    expect(complexRow?.modelTier).toBe("standard");
  });

  it("5. enforces Level-1 batch closure 1 wake, Level-2 mission_summary exact usage aggregation, WS broadcast, and strict DM privacy", async () => {
    const { server, httpBase, admin, fakeBot, createUser, createProject, createBot } = await bootE2E({
      deferBackgroundStart: true,
    });
    const projectId = await createProject("p4-s5", "S5 两级收口与隐私隔离");
    const director = server.ctx.memberProfileService.getProjectDirectorMember(projectId)!;
    const homeThread = server.ctx.orgMessageBus.ensureHomeThread(projectId, director.memberId, director.displayName);
    const coder = await createBot(projectId, "执行官 Bot");
    const alice = await createUser("alice_p4", "Alice");
    const bob = await createUser("bob_p4", "Bob");
    const charlie = await createUser("charlie_p4", "Charlie");

    // Add Alice, Bob, Charlie to project
    for (const u of [alice, bob, charlie]) {
      server.ctx.memberTemplateService.ensureUserAsProjectMember(projectId, u.userId, {
        orgRole: "member",
        title: "协作者",
      });
      server.ctx.authService.updateUser(u.userId, { projectAccess: [{ projectId }] });
    }

    const missionService = server.ctx.botTurnRunner.getMissionService();
    const mission = missionService.createMission({
      projectId,
      originThreadId: homeThread.id,
      ownerMemberId: director.memberId,
      requestedByUserId: admin.userId,
      title: "联机匹配闭环",
      originalRequestText: "完成匹配与结算",
    });
    const wi = server.ctx.workItemService.createWorkItem(
      projectId,
      {
        title: "匹配服务核心",
        descriptionMd: "实现房间匹配",
        doneMeans: "双工单收口",
        ownerMemberId: coder.memberId,
        assigneeMemberId: coder.memberId,
        missionId: mission.id,
      },
      { memberId: director.memberId, isBot: true },
    );

    const now = Date.now();
    // Seed 2 sibling tickets linked to wi + mission
    for (const [id, wt, ct, cost] of [
      ["tkt-l1-1", 1000, 200, 0.01],
      ["tkt-l1-2", 2000, 300, 0.02],
    ] as const) {
      server.db
        .prepare(
          `INSERT INTO scheduling_tickets (
             id, project_id, title, mandate, task_type, status, owner_member_id, item_id, mission_id,
             batch_id, created_at, updated_at
           ) VALUES (?, ?, ?, 'm', 'coding', 'merged', ?, ?, ?, 'batch-s5', ?, ?)`,
        )
        .run(id, projectId, id, coder.memberId, wi.id, mission.id, now, now);
      server.db
        .prepare(
          `INSERT INTO orca_worker_jobs (
             id, project_id, task_title, status, owner_member_id, item_id,
             input_tokens, cached_tokens, output_tokens, cost_usd, created_at, updated_at
           ) VALUES (?, ?, ?, 'done', ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(id, projectId, id, coder.memberId, wi.id, wt - ct - 200, ct, 200, cost, now, now);
    }

    // Seed director coord turn linked to mission
    server.db
      .prepare(
        `INSERT INTO bot_turns (
           id, project_id, member_id, trigger_kind, thread_id, mission_id, status, outcome,
           input_tokens, cached_input_tokens, output_tokens, total_tokens, estimated_cost_usd,
           usage_source, driver_name, read_scope_tier, created_at, updated_at
         ) VALUES ('bt-coord-s5', ?, ?, 'message', ?, ?, 'completed', 'acted', 400, 100, 100, 500, 0.005, 'provider_actual', 'scripted', 'R0', ?, ?)`,
      )
      .run(projectId, director.memberId, homeThread.id, mission.id, now, now);

    // Level-1 batch closure wakes coder once for 2 sibling tickets
    server.ctx.botTurnRunner.onTicketResultForBot("tkt-l1-1");
    server.ctx.botTurnRunner.onTicketResultForBot("tkt-l1-2");
    const coderTurns = server.ctx.botTurnRunner.listMemberTurns(projectId, coder.memberId, 10);
    expect(coderTurns.filter((t) => t.triggerKind === "ticket_result")).toHaveLength(1);

    // Level-2 mission closure wakes director atomically ONCE & aggregates exact usage
    server.db
      .prepare("UPDATE work_items SET status = 'done', updated_at = ? WHERE id = ?")
      .run(Date.now(), wi.id);
    server.ctx.botTurnRunner.onWorkItemSettledForMission(wi.id);
    server.ctx.botTurnRunner.onWorkItemSettledForMission(wi.id);
    const l2Turns = server.ctx.botTurnRunner
      .listMemberTurns(projectId, director.memberId, 10)
      .filter((t) => t.triggerKind === "digest" && t.idempotencyKey === `mission-summary:${mission.id}`);
    expect(l2Turns).toHaveLength(1);

    // Execute queued Level-2 director turn to emit mission_summary card
    fakeBot.setHandler(() => ({
      outputText: "联机匹配闭环全部完成。",
      driverName: fakeBot.driverName,
      providerId: "fake",
      modelId: "fake-std",
      inputTokens: 80,
      cachedInputTokens: 20,
      outputTokens: 20,
      totalTokens: 100,
      estimatedCostUsd: 0.002,
      usageSource: "provider_actual",
    }));
    await server.ctx.botTurnRunner.executeQueuedTurn(l2Turns[0]!.id);

    const refreshed = missionService.getMissionById(mission.id)!;
    expect(refreshed.totalCoordTokens).toBe(600);
    expect(refreshed.totalWorkerTokens).toBe(3000);
    expect(refreshed.totalCachedTokens).toBe(620);
    expect(refreshed.totalCostUsd).toBeCloseTo(0.037, 5);
    expect(refreshed.summaryMessageId).toBeTruthy();

    const summaryMsg = server.db
      .prepare("SELECT payload_json FROM org_messages WHERE id = ?")
      .get(refreshed.summaryMessageId!) as { payload_json: string };
    expect(JSON.parse(summaryMsg.payload_json).cardKind).toBe("mission_summary");

    // WS org.message.created schema + strict dual-user DM isolation (even against admin!)
    const userEvents: Array<{ userId: string; ev: unknown }> = [];
    const origBroadcastToUser = server.ctx.wsHub.broadcastToUser.bind(server.ctx.wsHub);
    vi.spyOn(server.ctx.wsHub, "broadcastToUser").mockImplementation((uid, ev) => {
      userEvents.push({ userId: uid, ev });
      origBroadcastToUser(uid, ev);
    });
    const dmRes = server.ctx.orgMessageBus.createThread(
      projectId,
      { kind: "dm", title: "Alice-Bob 密谈", participants: [alice.memberId, bob.memberId] },
      { userId: alice.userId, memberId: alice.memberId },
    );
    server.ctx.orgMessageBus.postMessage(
      projectId,
      dmRes.id,
      { msgType: "chat", bodyMd: "仅限 Alice 与 Bob 可见的绝密内容" },
      { userId: alice.userId, memberId: alice.memberId },
    );
    const dmWsRecipients = userEvents
      .filter((e) => (e.ev as { type?: string }).type === "org.message.created")
      .map((e) => e.userId);
    expect(dmWsRecipients).toContain(alice.userId);
    expect(dmWsRecipients).toContain(bob.userId);
    expect(dmWsRecipients).not.toContain(charlie.userId);
    expect(dmWsRecipients).not.toContain(admin.userId);
    const sampleEv = userEvents.find((e) => (e.ev as { type?: string }).type === "org.message.created")!.ev;
    expect(ServerToWebEventSchema.safeParse(sampleEv).success).toBe(true);

    // Charlie AND Admin must receive 403 when reading Alice-Bob DM
    const charlieRead = await fetch(
      `${httpBase}/api/projects/${projectId}/org/threads/${dmRes.id}/messages`,
      { headers: { Cookie: charlie.cookie } },
    );
    const adminRead = await fetch(
      `${httpBase}/api/projects/${projectId}/org/threads/${dmRes.id}/messages`,
      { headers: { Cookie: admin.cookie } },
    );
    expect(charlieRead.status).toBe(403);
    expect(adminRead.status).toBe(403);
  });

  it("6. runPeriodicMaintenanceSweep hibernates idle 60m resident brains, evicts driver, and cleans expired 24h failed/stopped worktrees while protecting active ones", async () => {
    const { server, evictSpy, repoDir, createProject } = await bootE2E({
      withGitRepo: true,
      deferBackgroundStart: true,
    });
    const projectId = await createProject("p4-s6", "S6 维护扫描浸泡");
    const director = server.ctx.memberProfileService.getProjectDirectorMember(projectId)!;
    const now = Date.now();

    server.db
      .prepare(
        `INSERT INTO member_resident_sessions (
           id, project_id, member_id, status, turn_count, approx_context_tokens,
           last_active_at, created_at, updated_at
         ) VALUES ('rs-p4-idle', ?, ?, 'active', 2, 1000, ?, ?, ?)`,
      )
      .run(
        projectId,
        director.memberId,
        now - DEFAULT_MEMBER_RUNTIME_POLICY.residentIdleHibernateMs - 60_000,
        now - 10_000,
        now - 10_000,
      );

    const makeWt = async (
      id: string,
      slug: string,
      status: string,
      gcAfter: number | null,
    ) => {
      const wt = await server.schedulingOrchestrator.worktrees.createWorktree({
        projectRoot: repoDir,
        ticketId: id,
        slug,
      });
      server.db
        .prepare(
          `INSERT INTO scheduling_tickets (
             id, project_id, title, mandate, task_type, status, owner_member_id,
             worktree_path, branch_name, worktree_gc_after, created_at, updated_at
           ) VALUES (?, ?, ?, 'm', 'coding', ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(id, projectId, id, status, director.memberId, wt.worktreePath, wt.branchName, gcAfter, now, now);
      return wt.worktreePath;
    };

    const wtFailedExp = await makeWt("p4-wt-fail-exp", "p4-fail-e", "failed", now - 24 * 3_600_000);
    const wtStoppedExp = await makeWt("p4-wt-stop-exp", "p4-stop-e", "stopped", now - 24 * 3_600_000);
    const wtWaiting = await makeWt("p4-wt-wait", "p4-wait", "waiting_human", now - 1000);
    const wtBlocked = await makeWt("p4-wt-blk", "p4-blk", "merge_blocked", now - 1000);
    const wtReady = await makeWt("p4-wt-rdy", "p4-rdy", "ready_to_merge", now - 1000);

    const sweep = await server.runPeriodicMaintenanceSweep({ now });
    expect(sweep.hibernatedSessionCount).toBe(1);
    expect(sweep.evictedResidentDriver).toBe(true);
    expect(evictSpy).toHaveBeenCalledTimes(1);
    expect([...sweep.cleanedWorktreeTicketIds].sort()).toEqual([
      "p4-wt-fail-exp",
      "p4-wt-stop-exp",
    ]);
    expect(fs.existsSync(wtFailedExp)).toBe(false);
    expect(fs.existsSync(wtStoppedExp)).toBe(false);
    expect(fs.existsSync(wtWaiting)).toBe(true);
    expect(fs.existsSync(wtBlocked)).toBe(true);
    expect(fs.existsSync(wtReady)).toBe(true);

    const rs = server.db
      .prepare("SELECT status FROM member_resident_sessions WHERE id = 'rs-p4-idle'")
      .get() as { status: string };
    expect(rs.status).toBe("hibernated");
  });

  it("7. global multi-bot & mixed group chat enforces 401/403, @mention wake only, no @all wake, no self-wake, and cross-user DM isolation", async () => {
    const { server, httpBase, admin, fakeBot, createUser } = await bootE2E();
    const alice = await createUser("alice_g", "Alice Global");
    const bob = await createUser("bob_g", "Bob Global");
    const charlie = await createUser("charlie_g", "Charlie Global");

    // 401 unauthenticated
    expect((await fetch(`${httpBase}/api/org/global/members`)).status).toBe(401);
    expect((await fetch(`${httpBase}/api/org/global/threads`)).status).toBe(401);

    // 403 non-admin creating global bot
    const forbidBot = await fetch(`${httpBase}/api/org/global/members`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: alice.cookie },
      body: JSON.stringify({ kind: "bot", displayName: "越权Bot" }),
    });
    expect(forbidBot.status).toBe(403);

    // Admin creates 2 global bots
    const b1Res = await fetch(`${httpBase}/api/org/global/members`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: admin.cookie },
      body: JSON.stringify({ kind: "bot", displayName: "全局架构师", title: "架构" }),
    });
    expect(b1Res.status).toBe(201);
    const bot1 = ((await b1Res.json()) as { member: { memberId: string; slug: string } }).member;

    const b2Res = await fetch(`${httpBase}/api/org/global/members`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: admin.cookie },
      body: JSON.stringify({ kind: "bot", displayName: "全局美术顾问", title: "美术" }),
    });
    expect(b2Res.status).toBe(201);
    const bot2 = ((await b2Res.json()) as { member: { memberId: string; slug: string } }).member;

    // Mixed human + multi-bot global group chat
    const grpRes = await fetch(`${httpBase}/api/org/global/threads`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: alice.cookie },
      body: JSON.stringify({
        kind: "channel",
        title: "跨项目周会群",
        participants: [alice.memberId, bob.memberId, bot1.memberId, bot2.memberId],
        settings: { mentionOnly: true },
      }),
    });
    expect(grpRes.status).toBe(201);
    const grpId = ((await grpRes.json()) as { thread: { id: string } }).thread.id;

    // @all must wake 0 bots
    const turnsBeforeAll = fakeBot.turns.length;
    await fetch(`${httpBase}/api/org/global/threads/${grpId}/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: alice.cookie },
      body: JSON.stringify({ msgType: "chat", bodyMd: "@all 大家注意本周发版节奏" }),
    });
    await new Promise((r) => setTimeout(r, 150));
    expect(fakeBot.turns.length).toBe(turnsBeforeAll);

    // @mention bot1 wakes ONLY bot1 (not bot2)
    await fetch(`${httpBase}/api/org/global/threads/${grpId}/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: alice.cookie },
      body: JSON.stringify({ msgType: "chat", bodyMd: `@${bot1.slug} 请评审跨项目接口` }),
    });
    await waitUntil(
      () => fakeBot.turns.some((t) => t.projectId === STUDIO_GLOBAL_SCOPE_ID && t.memberId === bot1.memberId),
      6000,
      "global bot1 wake on mention",
    );
    expect(
      fakeBot.turns.some((t) => t.projectId === STUDIO_GLOBAL_SCOPE_ID && t.memberId === bot2.memberId),
    ).toBe(false);

    // Anti-self-wake: bot1 mentioning itself must NOT enqueue another turn
    const turnsBeforeSelf = fakeBot.turns.filter((t) => t.memberId === bot1.memberId).length;
    server.ctx.orgMessageBus.postMessage(
      STUDIO_GLOBAL_SCOPE_ID,
      grpId,
      { msgType: "chat", bodyMd: `@${bot1.slug} 自引用测试` },
      { memberId: bot1.memberId, isBot: true },
    );
    await new Promise((r) => setTimeout(r, 150));
    expect(fakeBot.turns.filter((t) => t.memberId === bot1.memberId).length).toBe(turnsBeforeSelf);

    // Global 1v1 DM strict privacy (Alice <-> Bob isolated from Charlie AND Admin)
    const gdmRes = await fetch(`${httpBase}/api/org/global/threads`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: alice.cookie },
      body: JSON.stringify({
        kind: "dm",
        title: "全局私聊",
        participants: [alice.memberId, bob.memberId],
      }),
    });
    expect(gdmRes.status).toBe(201);
    const gdmId = ((await gdmRes.json()) as { thread: { id: string } }).thread.id;

    await fetch(`${httpBase}/api/org/global/threads/${gdmId}/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: alice.cookie },
      body: JSON.stringify({ msgType: "chat", bodyMd: "全局私聊保密消息" }),
    });

    const bobRead = await fetch(`${httpBase}/api/org/global/threads/${gdmId}/messages`, {
      headers: { Cookie: bob.cookie },
    });
    expect(bobRead.status).toBe(200);
    expect(((await bobRead.json()) as { messages: Array<{ bodyMd: string }> }).messages[0]?.bodyMd).toContain(
      "保密消息",
    );

    expect(
      (await fetch(`${httpBase}/api/org/global/threads/${gdmId}/messages`, { headers: { Cookie: charlie.cookie } }))
        .status,
    ).toBe(403);
    expect(
      (await fetch(`${httpBase}/api/org/global/threads/${gdmId}/messages`, { headers: { Cookie: admin.cookie } }))
        .status,
    ).toBe(403);
  });
});

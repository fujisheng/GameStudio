import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_MEMBER_RUNTIME_POLICY } from "@gamestudio/protocol";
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
  timeoutMs = 5000,
  label = "condition",
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error(`Timed out waiting for ${label}`);
}

class FakeBotDriver implements BotDriver {
  readonly driverName = "fake-bot-p2-int";
  turns: Array<{
    memberId: string;
    turnId: string;
    prompt: string;
    modelTier?: string;
  }> = [];

  async executeTurn(req: BotDriverTurnRequest): Promise<BotDriverTurnResult> {
    this.turns.push({
      memberId: req.memberId,
      turnId: req.turnId,
      prompt: req.prompt,
      modelTier: req.modelTier,
    });
    return {
      outputText: "已完成多工单根任务最终验收汇报。",
      driverName: this.driverName,
      providerId: "fake",
      modelId: "fake-flagship",
      modelTier: req.modelTier,
      inputTokens: 120,
      cachedInputTokens: 30,
      outputTokens: 45,
      totalTokens: 165,
      estimatedCostUsd: 0.008,
      usageSource: "provider_actual",
      warmSessionReused: false,
    };
  }
}

describe("Scheduling Phase 2 Integration (P2-1 x P2-2 x P2-3)", () => {
  const cleanups: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    vi.restoreAllMocks();
    while (cleanups.length > 0) {
      await cleanups.pop()!();
    }
  });

  function createGitRepo(baseDir: string, name: string): string {
    const repoDir = path.join(baseDir, name);
    fs.mkdirSync(repoDir, { recursive: true });
    git(repoDir, ["init", "-q", "-b", "main"]);
    git(repoDir, ["config", "user.email", "test@gamestudio.local"]);
    git(repoDir, ["config", "user.name", "Test"]);
    fs.writeFileSync(path.join(repoDir, "README.md"), "# Phase 2 Integration\n");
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
    withEvictSpy?: boolean;
  }) {
    fs.mkdirSync(TEMP_BASE, { recursive: true });
    const tmp = fs.mkdtempSync(path.join(TEMP_BASE, "gs-sched-p2-int-"));
    const dataDir = path.join(tmp, "data");
    const repoDir = opts?.withGitRepo
      ? createGitRepo(tmp, "repo-main")
      : path.join(tmp, "ws-plain");
    if (!opts?.withGitRepo) {
      fs.mkdirSync(repoDir, { recursive: true });
    }
    cleanups.push(() => fs.rmSync(tmp, { recursive: true, force: true }));

    const fakeBot = new FakeBotDriver();
    const fakeAcp = new FakeAcpDriver() as FakeAcpDriver & {
      evictIdleBotResidentSessions?: ReturnType<typeof vi.fn>;
    };
    if (opts?.withEvictSpy) {
      fakeAcp.evictIdleBotResidentSessions = vi.fn(async () => []);
    }

    const server = await buildServer(
      loadServerConfig({
        ...process.env,
        STUDIO_DATA_DIR: dataDir,
        STUDIO_HOST: "127.0.0.1",
        STUDIO_PORT: "0",
        STUDIO_ADMIN_USERNAME: "admin",
        STUDIO_ADMIN_PASSWORD: "admin-password-123",
        STUDIO_TOKEN_SECRET: "sched-p2-integration-secret-0123456789ab",
        STUDIO_DISCOVERY_ENABLED: "false",
      }),
      {
        runtimeDriver: fakeAcp,
        botDriver: fakeBot,
        deferBackgroundStart: true,
      },
    );
    cleanups.push(() => server.close());

    const loginAdmin = await server.app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { username: "admin", password: "admin-password-123" },
    });
    expect(loginAdmin.statusCode).toBe(200);
    const adminCookie = String(loginAdmin.headers["set-cookie"] ?? "").split(";")[0]!;

    const createProject = async (slug: string, name: string, localRepoPath: string | null) => {
      const pRes = await server.app.inject({
        method: "POST",
        url: "/api/projects",
        headers: { cookie: adminCookie },
        payload: { slug, name, engineType: "web", orgTemplateSlug: "starter-solo" },
      });
      expect(pRes.statusCode).toBe(201);
      const pid = pRes.json().project.id as string;
      const now = Date.now();
      if (localRepoPath) {
        server.db
          .prepare(
            "INSERT OR IGNORE INTO project_dispatch_threads (project_id, orca_repo_path, status, created_at, updated_at) VALUES (?, ?, 'idle', ?, ?)",
          )
          .run(pid, localRepoPath, now, now);
        server.db
          .prepare("UPDATE project_dispatch_threads SET orca_repo_path = ? WHERE project_id = ?")
          .run(localRepoPath, pid);
      } else {
        server.db
          .prepare("UPDATE project_dispatch_threads SET orca_repo_path = NULL WHERE project_id = ?")
          .run(pid);
      }
      return pid;
    };

    const projectId = await createProject("p2-int", "Phase 2 联调项目", repoDir);
    const director = server.ctx.memberTemplateService
      .listProjectOrgMembers(projectId)
      .find((m) => m.orgRole === "director" && m.kind === "bot")!;
    expect(director).toBeTruthy();

    const addBot = async (displayName: string) => {
      const res = await server.app.inject({
        method: "POST",
        url: `/api/projects/${projectId}/org/members/instantiate-from-template`,
        headers: { cookie: adminCookie },
        payload: {
          templateIdOrSlug: "starter-specialist-bot",
          displayName,
          reportsToMemberId: director.memberId,
        },
      });
      expect(res.statusCode).toBe(201);
      return res.json().member.memberId as string;
    };

    const insertTicket = (params: {
      id: string;
      projectId?: string;
      title?: string;
      status: string;
      ownerMemberId?: string | null;
      missionId?: string | null;
      worktreePath?: string | null;
      branchName?: string | null;
      worktreeGcAfter?: number | null;
    }) => {
      const now = Date.now();
      server.db
        .prepare(
          `INSERT INTO scheduling_tickets (
             id, project_id, title, mandate, role_label, status, workspace_mode,
             depends_on_json, provider_id, owner_member_id, mission_id,
             worktree_path, branch_name, worktree_gc_after,
             latest_report_json, created_at, updated_at
           ) VALUES (?, ?, ?, '执行任务', 'worker', ?, 'isolated_worktree', '[]', 'fake', ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          params.id,
          params.projectId ?? projectId,
          params.title ?? `工单 ${params.id}`,
          params.status,
          params.ownerMemberId ?? null,
          params.missionId ?? null,
          params.worktreePath ?? null,
          params.branchName ?? null,
          params.worktreeGcAfter ?? null,
          JSON.stringify({ summary: `完成 ${params.id}` }),
          now,
          now,
        );
      return params.id;
    };

    return {
      server,
      fakeBot,
      fakeAcp,
      projectId,
      repoDir,
      director,
      createProject,
      addBot,
      insertTicket,
    };
  }

  it("1. wires app.ts WorkItemService.onWorkItemSettled to BotTurnRunner Level-2 mission closure (balanced zero-LLM + quality_first flagship + idempotency)", async () => {
    const { server, fakeBot, projectId, director, insertTicket } = await bootServer();
    const missionSvc = server.ctx.botTurnRunner.getMissionService();
    const homeThread = server.ctx.orgMessageBus.ensureHomeThread(
      projectId,
      director.memberId,
      "主管主线程",
    );

    // Sub-case A: balanced single clean merged ticket -> zero-LLM closure via app.ts wiring
    const m1 = missionSvc.createMission({
      projectId,
      originThreadId: homeThread.id,
      ownerMemberId: director.memberId,
      title: "平衡档单工单联调收口",
      tokenEconomyMode: "balanced",
    });
    insertTicket({
      id: "tkt-int-1",
      status: "merged",
      ownerMemberId: director.memberId,
      missionId: m1.id,
    });
    const w1 = server.ctx.workItemService.createWorkItem(
      projectId,
      { title: "收尾工作项 W1", missionId: m1.id, ownerMemberId: director.memberId },
      { memberId: director.memberId },
    );

    expect(missionSvc.getMission(projectId, m1.id)!.status).toBe("open");

    server.ctx.workItemService.transitionWorkItem(
      projectId,
      w1.id,
      { expectedVersion: w1.version, toStatus: "done", force: true },
      { memberId: director.memberId },
    );

    const m1Closed = missionSvc.getMission(projectId, m1.id)!;
    expect(m1Closed.status).toBe("completed");
    expect(m1Closed.summaryEmittedAt).toBeGreaterThan(0);
    expect(m1Closed.summaryMessageId).toBeTruthy();
    expect(fakeBot.turns).toHaveLength(0);

    const m1Reports = server.ctx.orgMessageBus
      .listThreadMessages(projectId, homeThread.id, { isSystem: true })
      .messages.filter((m) => m.msgType === "report");
    expect(m1Reports).toHaveLength(1);
    expect(m1Reports[0]!.id).toBe(m1Closed.summaryMessageId);

    // Idempotency & guard against redundant Level-1 ticket_result wake after Level-2 closure
    server.ctx.botTurnRunner.onWorkItemSettledForMission(w1.id);
    server.ctx.botTurnRunner.onTicketResultForBot("tkt-int-1");

    const m1AfterReplay = missionSvc.getMission(projectId, m1.id)!;
    expect(m1AfterReplay.summaryEmittedAt).toBe(m1Closed.summaryEmittedAt);
    const m1ReportsAfterReplay = server.ctx.orgMessageBus
      .listThreadMessages(projectId, homeThread.id, { isSystem: true })
      .messages.filter((m) => m.msgType === "report");
    expect(m1ReportsAfterReplay).toHaveLength(1);
    const redundantTicketTurns = (
      server.db
        .prepare(
          `SELECT COUNT(*) AS cnt FROM bot_turns
           WHERE project_id = ? AND member_id = ? AND trigger_kind = 'ticket_result'`,
        )
        .get(projectId, director.memberId) as { cnt: number }
    ).cnt;
    expect(redundantTicketTurns).toBe(0);

    // Sub-case B: quality_first multi-ticket -> flagship LLM summary once via background effect runner
    const m2 = missionSvc.createMission({
      projectId,
      originThreadId: homeThread.id,
      ownerMemberId: director.memberId,
      title: "质量优先多工单汇总",
      tokenEconomyMode: "quality_first",
    });
    insertTicket({
      id: "tkt-int-2a",
      status: "merged",
      ownerMemberId: director.memberId,
      missionId: m2.id,
    });
    insertTicket({
      id: "tkt-int-2b",
      status: "merged",
      ownerMemberId: director.memberId,
      missionId: m2.id,
    });
    const w2 = server.ctx.workItemService.createWorkItem(
      projectId,
      { title: "收尾工作项 W2", missionId: m2.id, ownerMemberId: director.memberId },
      { memberId: director.memberId },
    );

    await server.startBackgroundServices();

    server.ctx.workItemService.transitionWorkItem(
      projectId,
      w2.id,
      { expectedVersion: w2.version, toStatus: "done", force: true },
      { memberId: director.memberId },
    );

    await waitUntil(
      () => missionSvc.getMission(projectId, m2.id)?.status === "completed",
      5000,
      "m2 flagship mission summary completion",
    );

    expect(fakeBot.turns).toHaveLength(1);
    const m2Turn = server.ctx.botTurnRunner
      .listProjectTurns(projectId, 20)
      .find((t) => t.idempotencyKey === `mission-summary:${m2.id}`);
    expect(m2Turn).toBeTruthy();
    expect(m2Turn!.modelTier).toBe("flagship");

    const m2Closed = missionSvc.getMission(projectId, m2.id)!;
    expect(m2Closed.summaryEmittedAt).toBeGreaterThan(0);
    expect(m2Closed.summaryMessageId).toBeTruthy();
    expect(m2Closed.totalCoordTokens).toBeGreaterThan(0);

    const m2Reports = server.ctx.orgMessageBus
      .listThreadMessages(projectId, homeThread.id, { isSystem: true })
      .messages.filter((m) => m.msgType === "report" && m.id === m2Closed.summaryMessageId);
    expect(m2Reports).toHaveLength(1);

    // Replay must not trigger a second summary turn or redundant Level-1 ticket turn
    server.ctx.botTurnRunner.onWorkItemSettledForMission(w2.id);
    server.ctx.botTurnRunner.onTicketResultForBot("tkt-int-2a");
    await new Promise((r) => setTimeout(r, 80));
    expect(fakeBot.turns).toHaveLength(1);
  });

  it("2. runs unified periodic maintenance sweep: hibernates idle sessions, cleans ONLY expired failed/stopped worktrees, skips missing project roots, and stays idempotent", { timeout: 15_000 }, async () => {
    const {
      server,
      fakeAcp,
      projectId,
      repoDir,
      director,
      createProject,
      addBot,
      insertTicket,
    } = await bootServer({ withGitRepo: true, withEvictSpy: true });

    const secondBotId = await addBot("空闲检测专员");
    const now = Date.now();

    // (a) Seed resident sessions: one idle past threshold, one recently active
    const insertResident = (id: string, memberId: string, lastActiveAt: number) => {
      server.db
        .prepare(
          `INSERT INTO member_resident_sessions (
             id, project_id, member_id, provider_id, model_id, driver_session_id,
             status, turn_count, approx_context_tokens, last_active_at,
             created_at, updated_at
           ) VALUES (?, ?, ?, 'fake', 'fake-std', ?, 'active', 1, 100, ?, ?, ?)`,
        )
        .run(id, projectId, memberId, `drv-${id}`, lastActiveAt, lastActiveAt, lastActiveAt);
    };
    insertResident("rs-idle", director.memberId, now - 3 * 3600_000);
    insertResident("rs-active", secondBotId, now - 5 * 60_000);

    // (b) Seed 6 real git worktrees covering expired, unexpired, and protected states
    const worktrees = server.schedulingOrchestrator.worktrees;
    const makeWt = async (
      id: string,
      slug: string,
      status: string,
      worktreeGcAfter: number | null,
    ) => {
      const wt = await worktrees.createWorktree({
        projectRoot: repoDir,
        ticketId: id,
        slug,
      });
      insertTicket({
        id,
        status,
        ownerMemberId: director.memberId,
        worktreePath: wt.worktreePath,
        branchName: wt.branchName,
        worktreeGcAfter,
      });
      return wt.worktreePath;
    };

    const wtFailedExpired = await makeWt(
      "tkt-gc-failed-expired",
      "failed-exp",
      "failed",
      now - 60_000,
    );
    const wtStoppedExpired = await makeWt(
      "tkt-gc-stopped-expired",
      "stopped-exp",
      "stopped",
      now - 1_000,
    );
    const wtFailedUnexpired = await makeWt(
      "tkt-gc-failed-unexpired",
      "failed-fresh",
      "failed",
      now + 3600_000,
    );
    const wtWaitingHuman = await makeWt(
      "tkt-gc-waiting-human",
      "waiting-h",
      "waiting_human",
      null,
    );
    const wtMergeBlocked = await makeWt(
      "tkt-gc-merge-blocked",
      "merge-blk",
      "merge_blocked",
      now - 1_000,
    );
    const wtReadyToMerge = await makeWt(
      "tkt-gc-ready-to-merge",
      "ready-m",
      "ready_to_merge",
      now - 1_000,
    );

    // Project with no local root directory + expired failed ticket -> skipped cleanly
    const projNoDir = await createProject("p2-no-dir", "无本地目录项目", null);
    insertTicket({
      id: "tkt-gc-no-dir",
      projectId: projNoDir,
      status: "failed",
      worktreePath: path.join(repoDir, ".gamestudio", "worktrees", "nonexistent-no-dir"),
      branchName: "gs/ticket/no-dir",
      worktreeGcAfter: now - 10_000,
    });

    const sweep = await server.runPeriodicMaintenanceSweep({ now });

    expect(sweep.hibernatedSessionCount).toBe(1);
    expect(sweep.evictedResidentDriver).toBe(true);
    expect(fakeAcp.evictIdleBotResidentSessions).toHaveBeenCalledTimes(1);
    expect(fakeAcp.evictIdleBotResidentSessions).toHaveBeenCalledWith(
      DEFAULT_MEMBER_RUNTIME_POLICY.residentIdleHibernateMs,
      now,
    );

    const rsIdle = server.db
      .prepare("SELECT status, hibernated_at FROM member_resident_sessions WHERE id = 'rs-idle'")
      .get() as { status: string; hibernated_at: number | null };
    const rsActive = server.db
      .prepare("SELECT status, hibernated_at FROM member_resident_sessions WHERE id = 'rs-active'")
      .get() as { status: string; hibernated_at: number | null };
    expect(rsIdle).toEqual({ status: "hibernated", hibernated_at: now });
    expect(rsActive).toEqual({ status: "active", hibernated_at: null });

    expect([...sweep.cleanedWorktreeTicketIds].sort()).toEqual([
      "tkt-gc-failed-expired",
      "tkt-gc-stopped-expired",
    ]);

    expect(fs.existsSync(wtFailedExpired)).toBe(false);
    expect(fs.existsSync(wtStoppedExpired)).toBe(false);
    for (const tid of ["tkt-gc-failed-expired", "tkt-gc-stopped-expired"]) {
      const row = server.db
        .prepare(
          "SELECT worktree_path, branch_name, worktree_gc_after FROM scheduling_tickets WHERE id = ?",
        )
        .get(tid) as {
        worktree_path: string | null;
        branch_name: string | null;
        worktree_gc_after: number | null;
      };
      expect(row).toEqual({
        worktree_path: null,
        branch_name: null,
        worktree_gc_after: null,
      });
    }

    for (const [tid, wtPath] of [
      ["tkt-gc-failed-unexpired", wtFailedUnexpired],
      ["tkt-gc-waiting-human", wtWaitingHuman],
      ["tkt-gc-merge-blocked", wtMergeBlocked],
      ["tkt-gc-ready-to-merge", wtReadyToMerge],
    ] as const) {
      expect(fs.existsSync(wtPath)).toBe(true);
      const row = server.db
        .prepare("SELECT worktree_path FROM scheduling_tickets WHERE id = ?")
        .get(tid) as { worktree_path: string | null };
      expect(row.worktree_path).toBeTruthy();
    }

    // Second pass is idempotent
    const second = await server.runPeriodicMaintenanceSweep({ now });
    expect(second.hibernatedSessionCount).toBe(0);
    expect(second.cleanedWorktreeTicketIds).toEqual([]);
  });

  it("3. isolates failures in session hibernation and driver eviction so expired worktree TTL GC still completes", async () => {
    const { server, fakeAcp, repoDir, director, insertTicket } = await bootServer({
      withGitRepo: true,
      withEvictSpy: true,
    });
    const now = Date.now();
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

    const residentSvc = server.ctx.botTurnRunner.getResidentSessionService();
    vi.spyOn(residentSvc, "hibernateIdleSessions").mockImplementation(() => {
      throw new Error("hibernate-boom");
    });
    fakeAcp.evictIdleBotResidentSessions!.mockRejectedValue(new Error("evict-boom"));

    const wt = await server.schedulingOrchestrator.worktrees.createWorktree({
      projectRoot: repoDir,
      ticketId: "tkt-gc-isolated",
      slug: "isolated-exp",
    });
    insertTicket({
      id: "tkt-gc-isolated",
      status: "failed",
      ownerMemberId: director.memberId,
      worktreePath: wt.worktreePath,
      branchName: wt.branchName,
      worktreeGcAfter: now - 5_000,
    });

    const sweep = await server.runPeriodicMaintenanceSweep({ now });
    expect(warnSpy.mock.calls.length).toBeGreaterThanOrEqual(2);
    expect(sweep.hibernatedSessionCount).toBe(0);
    expect(sweep.evictedResidentDriver).toBe(false);
    expect(sweep.cleanedWorktreeTicketIds).toEqual(["tkt-gc-isolated"]);
    expect(fs.existsSync(wt.worktreePath)).toBe(false);

    const row = server.db
      .prepare(
        "SELECT worktree_path, branch_name, worktree_gc_after FROM scheduling_tickets WHERE id = 'tkt-gc-isolated'",
      )
      .get() as {
      worktree_path: string | null;
      branch_name: string | null;
      worktree_gc_after: number | null;
    };
    expect(row).toEqual({
      worktree_path: null,
      branch_name: null,
      worktree_gc_after: null,
    });
  });

  it("4. keeps MemberReadContextGateway ledger context assembly strictly read-only without dirtying a clean git repo", async () => {
    const { server, projectId, repoDir, director } = await bootServer({
      withGitRepo: true,
    });
    const ledgerDir = path.join(repoDir, "docs", "_ledger");
    expect(fs.existsSync(ledgerDir)).toBe(false);
    expect(git(repoDir, ["status", "--short"])).toBe("");

    const ctx = server.ctx.memberReadContextGateway.assembleBotTurnContext({
      projectId,
      memberId: director.memberId,
      triggerKind: "manual",
      manualPrompt: "检查只读账本装配",
    });
    expect(ctx.prompt).toBeTruthy();
    expect(fs.existsSync(ledgerDir)).toBe(false);
    expect(git(repoDir, ["status", "--short"])).toBe("");
  });
});

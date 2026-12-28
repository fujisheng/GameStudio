import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_MEMBER_RUNTIME_POLICY,
  TOKEN_ECONOMY_PRESETS,
} from "@gamestudio/protocol";
import { buildServer } from "../src/app.js";
import { loadServerConfig } from "../src/config.js";
import { openDatabase, runMigrations } from "../src/db/database.js";
import { EffectsQueue } from "../src/scheduling/effects-queue.js";
import type { AgentRuntimeDriver } from "../src/scheduling/runtime-driver.js";
import { SchedulingEngine } from "../src/scheduling/scheduling-engine.js";
import { WorkerSlots } from "../src/scheduling/worker-slots.js";
import { WorktreeManager } from "../src/scheduling/worktree-manager.js";
import * as workerRunner from "../src/scheduling/orchestrator/worker-runner.js";
import { callMcpTool, FakeAcpDriver } from "./helpers/fake-acp-driver.js";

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

describe("Phase 2-2: Execution Hardening & 5-State Worker Lifecycle", () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()!();
    }
  });

  function createStandaloneRepoAndDb(gateCommand = "node -e 'process.exit(0)'") {
    fs.mkdirSync(TEMP_BASE, { recursive: true });
    const tmpRoot = fs.mkdtempSync(path.join(TEMP_BASE, "gs-p2-2-unit-"));
    const dataDir = path.join(tmpRoot, "data");
    const repoDir = path.join(tmpRoot, "repo");
    fs.mkdirSync(repoDir, { recursive: true });

    git(repoDir, ["init", "-q", "-b", "main"]);
    git(repoDir, ["config", "user.email", "test@gamestudio.local"]);
    git(repoDir, ["config", "user.name", "Test"]);
    fs.writeFileSync(path.join(repoDir, "README.md"), "# P2-2 Test\n");
    fs.mkdirSync(path.join(repoDir, ".gamestudio"), { recursive: true });
    fs.writeFileSync(
      path.join(repoDir, ".gamestudio", "gate.json"),
      JSON.stringify({ commands: [{ name: "gate-check", command: gateCommand }] }),
    );
    git(repoDir, ["add", "."]);
    git(repoDir, ["commit", "-q", "-m", "init"]);

    const db = openDatabase(dataDir);
    runMigrations(db);
    const projectId = "proj-p2-2";
    const now = Date.now();
    db.prepare(
      `INSERT INTO projects (id, slug, name, engine_type, priority, created_at, updated_at)
       VALUES (?, 'p2-2', 'P2-2 Project', 'web', 1, ?, ?)`,
    ).run(projectId, now, now);

    cleanups.push(async () => {
      if (db.open) db.close();
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    });

    return { tmpRoot, dataDir, repoDir, db, projectId };
  }

  async function setupProjectServer(
    fakeDriver: FakeAcpDriver,
    opts: {
      gateCommand?: string;
      workerStallWarnMs?: number;
      workerStallAbortMs?: number;
      workerStallCheckIntervalMs?: number;
    } = {},
  ) {
    fs.mkdirSync(TEMP_BASE, { recursive: true });
    const tmpRoot = fs.mkdtempSync(path.join(TEMP_BASE, "gs-p2-2-srv-"));
    const dataDir = path.join(tmpRoot, "data");
    const repoDir = path.join(tmpRoot, "game-repo");
    fs.mkdirSync(repoDir, { recursive: true });

    git(repoDir, ["init", "-q", "-b", "main"]);
    git(repoDir, ["config", "user.email", "test@gamestudio.local"]);
    git(repoDir, ["config", "user.name", "Test"]);
    fs.writeFileSync(path.join(repoDir, "README.md"), "# Game\n");
    fs.mkdirSync(path.join(repoDir, ".gamestudio"), { recursive: true });
    fs.writeFileSync(
      path.join(repoDir, ".gamestudio", "gate.json"),
      JSON.stringify({
        commands: [
          {
            name: "quick",
            command: opts.gateCommand ?? "node -e 'process.exit(0)'",
          },
        ],
      }),
    );
    git(repoDir, ["add", "."]);
    git(repoDir, ["commit", "-q", "-m", "init"]);

    const config = loadServerConfig({
      ...process.env,
      STUDIO_DATA_DIR: dataDir,
      STUDIO_HOST: "127.0.0.1",
      STUDIO_PORT: "0",
      STUDIO_ADMIN_USERNAME: "admin",
      STUDIO_ADMIN_PASSWORD: "test-password-123",
      STUDIO_TOKEN_SECRET: "p2-2-secret-0123456789abcdef012345",
    });

    const server = await buildServer(config, { runtimeDriver: fakeDriver });
    const httpBase = await server.app.listen({ port: 0, host: "127.0.0.1" });
    cleanups.push(async () => {
      await server.close();
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    });

    const loginRes = await fetch(`${httpBase}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: "admin", password: "test-password-123" }),
    });
    const cookie = loginRes.headers.get("set-cookie")?.split(";")[0] ?? "";

    const projRes = await fetch(`${httpBase}/api/dispatch/projects`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        name: "P2-2 Hardening Game",
        idea: "Verify phase 2-2 execution hardening",
        engineType: "web",
        localPath: repoDir,
        autoStart: false,
      }),
    });
    const projJson = (await projRes.json()) as { project: { id: string } };
    return {
      server,
      httpBase,
      cookie,
      projectId: projJson.project.id,
      repoDir,
      tmpRoot,
      dataDir,
    };
  }

  it("1. exposes optional resident bot signatures on AgentRuntimeDriver without duck-type casts", async () => {
    const base = new FakeAcpDriver();
    const driver: AgentRuntimeDriver = {
      driverName: base.driverName,
      startCoordinatorTurn: base.startCoordinatorTurn.bind(base),
      startSession: base.startSession.bind(base),
      sendPrompt: base.sendPrompt.bind(base),
      cancelTurn: base.cancelTurn.bind(base),
      stopSession: base.stopSession.bind(base),
      listProviders: base.listProviders.bind(base),
      checkHealth: base.checkHealth.bind(base),
      close: base.close.bind(base),
      startBotResidentTurn: async (spec) => ({
        sessionId: `bot-${spec.projectId}-${spec.memberId}`,
        sessionKey: `bot:${spec.projectId}:${spec.memberId}`,
        providerId: spec.providerId,
        modelId: spec.modelId ?? null,
        text: "resident ok",
        warmSessionReused: true,
        resumedViaLoadSession: false,
        usage: null,
      }),
      hibernateBotResidentSession: async () => true,
      evictIdleBotResidentSessions: async () => 2,
    };

    const turnRes = await driver.startBotResidentTurn?.({
      projectId: "p1",
      memberId: "m1",
      providerId: "antigravity",
      prompt: "ping",
    });
    expect(turnRes?.warmSessionReused).toBe(true);
    expect(await driver.hibernateBotResidentSession?.("p1", "m1")).toBe(true);
    expect(await driver.evictIdleBotResidentSessions?.(60_000, Date.now())).toBe(2);
  });

  it("2. closes L1_fast serial_shared gate bypass for coding tickets while keeping pure read-only research fast-complete", async () => {
    const fakeDriver = new FakeAcpDriver();
    const { server, projectId } = await setupProjectServer(fakeDriver, {
      gateCommand: "node -e 'process.exit(1)'",
    });
    const orch = server.schedulingOrchestrator;
    orch.effects.pause();

    const [codingRes, researchRes, docReviewRes] = orch.engine.routeBatch(projectId, [
      {
        kind: "accept",
        triggerId: "trg-l1-code",
        title: "Implement combat formula",
        mandate: "Modify src/combat.ts to fix damage calculation",
        roleLabel: "Backend Engineer",
        taskType: "coding",
        workspaceMode: "serial_shared",
        intentLane: "L1_fast",
      },
      {
        kind: "accept",
        triggerId: "trg-l1-research",
        title: "竞品调研报告",
        mandate: "纯调研分析：只产出调研结论，严禁改动任何业务代码。",
        roleLabel: "Research Analyst",
        taskType: "docs_ops",
        workspaceMode: "serial_shared",
        intentLane: "L1_fast",
      },
      {
        kind: "accept",
        triggerId: "trg-l1-docreview",
        title: "文档审阅：策划案评审",
        mandate: "只读审阅 docs/design.md 给出改进意见，不修改任何代码。",
        roleLabel: "Design Reviewer",
        taskType: "docs_ops",
        workspaceMode: "serial_shared",
        intentLane: "L1_fast",
      },
    ]);

    const codingId = codingRes!.ticketId!;
    const researchId = researchRes!.ticketId!;
    const docReviewId = docReviewRes!.ticketId!;

    // Ensure coding ticket goes through ready_to_merge and enqueues merge_ticket even on L1_fast serial_shared
    const codingReady = orch.engine.workerReport(codingId, {
      state: "ready",
      summary: "Updated combat formula",
    });
    expect(codingReady.status).toBe("ready_to_merge");
    const mergeEff = server.db
      .prepare(
        "SELECT * FROM scheduling_effects WHERE kind = 'merge_ticket' AND effect_key = ?",
      )
      .get(codingId);
    expect(mergeEff).toBeDefined();

    // Failing .gamestudio/gate.json blocks the coding ticket instead of bypassing to merged
    await orch.handleMergeTicketEffect(projectId, codingId);
    expect(orch.engine.getTicket(codingId)?.status).toBe("merge_blocked");

    // Pure read-only research & doc review tickets still fast-complete straight to merged
    const researchReady = orch.engine.workerReport(researchId, {
      state: "ready",
      summary: "Research report complete",
    });
    expect(researchReady.status).toBe("merged");

    const docReviewReady = orch.engine.workerReport(docReviewId, {
      state: "ready",
      summary: "Doc review complete",
    });
    expect(docReviewReady.status).toBe("merged");
  });

  it("3. writes 5-state worktree_gc_after deadlines respecting project_org_configs and exposes listExpiredWorktreeGcTickets", () => {
    const { db, projectId } = createStandaloneRepoAndDb();
    const queue = new EffectsQueue(db, { sweepIntervalMs: 0 });
    const slots = new WorkerSlots(4);
    const engine = new SchedulingEngine(db, queue, slots);
    cleanups.push(() => queue.stop());

    // Default fallback is balanced (24h)
    const [rDef] = engine.routeBatch(projectId, [
      { kind: "accept", triggerId: "gc-def", title: "Default fail", mandate: "m" },
    ]);
    const beforeDef = Date.now();
    const failedDef = engine.workerReport(rDef!.ticketId!, {
      state: "failed",
      summary: "boom",
    });
    const afterDef = Date.now();
    expect(failedDef.worktreeGcAfter).toBeGreaterThanOrEqual(
      beforeDef + DEFAULT_MEMBER_RUNTIME_POLICY.failedWorktreeRetentionMs,
    );
    expect(failedDef.worktreeGcAfter).toBeLessThanOrEqual(
      afterDef + DEFAULT_MEMBER_RUNTIME_POLICY.failedWorktreeRetentionMs,
    );

    // Override project policy to ultra_lean (12h)
    db.prepare(
      `INSERT INTO project_org_configs (project_id, token_economy_mode, updated_at)
       VALUES (?, 'ultra_lean', ?)`,
    ).run(projectId, Date.now());

    const [rMerged, rFailed, rStopped, rWaiting, rReady, rMerging, rBlocked] =
      engine.routeBatch(projectId, [
        { kind: "accept", triggerId: "gc-1", title: "Merged", mandate: "m" },
        { kind: "accept", triggerId: "gc-2", title: "Failed", mandate: "m" },
        { kind: "accept", triggerId: "gc-3", title: "Stopped", mandate: "m" },
        { kind: "accept", triggerId: "gc-4", title: "Waiting", mandate: "m" },
        { kind: "accept", triggerId: "gc-5", title: "Ready", mandate: "m" },
        { kind: "accept", triggerId: "gc-6", title: "Merging", mandate: "m" },
        { kind: "accept", triggerId: "gc-7", title: "MergeBlocked", mandate: "m" },
      ]);

    const t0 = Date.now();
    const mergedT = engine.markTicketMerged(rMerged!.ticketId!, "sha-gc");
    expect(mergedT.worktreeGcAfter).toBeGreaterThanOrEqual(t0);
    expect(mergedT.worktreeGcAfter).toBeLessThanOrEqual(Date.now());

    const failedT = engine.workerReport(rFailed!.ticketId!, {
      state: "failed",
      summary: "err",
    });
    expect(failedT.worktreeGcAfter).toBeGreaterThanOrEqual(
      t0 + TOKEN_ECONOMY_PRESETS.ultra_lean.failedWorktreeRetentionMs,
    );
    expect(failedT.worktreeGcAfter).toBeLessThanOrEqual(
      Date.now() + TOKEN_ECONOMY_PRESETS.ultra_lean.failedWorktreeRetentionMs,
    );

    const stoppedT = engine.stopTicket(rStopped!.ticketId!, "manual");
    expect(stoppedT.worktreeGcAfter).toBeGreaterThanOrEqual(
      t0 + TOKEN_ECONOMY_PRESETS.ultra_lean.failedWorktreeRetentionMs,
    );

    const waitingT = engine.workerReport(rWaiting!.ticketId!, {
      state: "progress",
      summary: "need info",
      humanAction: "confirm?",
    });
    expect(waitingT.status).toBe("waiting_human");
    expect(waitingT.worktreeGcAfter).toBeNull();

    const readyT = engine.markTicketReadyToMerge(rReady!.ticketId!);
    expect(readyT.worktreeGcAfter).toBeNull();

    const mergingT = engine.markTicketMerging(rMerging!.ticketId!);
    expect(mergingT.worktreeGcAfter).toBeNull();

    const blockedT = engine.markTicketMergeBlocked(rBlocked!.ticketId!, "conflict");
    expect(blockedT.worktreeGcAfter).toBeNull();

    // Expired lookup helper
    const listFn = (
      engine as unknown as {
        listExpiredWorktreeGcTickets?: (now?: number) => Array<{ id: string }>;
      }
    ).listExpiredWorktreeGcTickets;
    expect(typeof listFn).toBe("function");

    const nowList = listFn!.call(engine, Date.now());
    expect(nowList.map((t) => t.id)).toContain(rMerged!.ticketId!);
    expect(nowList.map((t) => t.id)).not.toContain(rFailed!.ticketId!);
    expect(nowList.map((t) => t.id)).not.toContain(rStopped!.ticketId!);

    const futureList = listFn!.call(
      engine,
      Date.now() + TOKEN_ECONOMY_PRESETS.ultra_lean.failedWorktreeRetentionMs + 10_000,
    );
    expect(futureList.map((t) => t.id)).toContain(rFailed!.ticketId!);
    expect(futureList.map((t) => t.id)).toContain(rStopped!.ticketId!);
    expect(futureList.map((t) => t.id)).not.toContain(rWaiting!.ticketId!);
    expect(futureList.map((t) => t.id)).not.toContain(rReady!.ticketId!);
    expect(futureList.map((t) => t.id)).not.toContain(rMerging!.ticketId!);
    expect(futureList.map((t) => t.id)).not.toContain(rBlocked!.ticketId!);

    // Reopen clears worktree_gc_after
    const reopened = engine.reopenTicketWithHumanInput(
      rFailed!.ticketId!,
      "trg-reopen-gc",
      "retry it",
    );
    expect(reopened.worktreeGcAfter).toBeNull();

    // markWorktreeCleaned clears worktree_gc_after
    engine.markWorktreeCleaned(rMerged!.ticketId!);
    expect(engine.getTicket(rMerged!.ticketId!)?.worktreeGcAfter).toBeNull();
  });

  it("4. avoids carrying stale deleted-worktree driverSessionId when reopening from merged, while preserving resumeSessionId for merge_blocked and existing failed worktree", async () => {
    const fakeDriver = new FakeAcpDriver();
    const { server, projectId, repoDir } = await setupProjectServer(fakeDriver);
    const orch = server.schedulingOrchestrator;

    const capturedStarts: Array<{
      ticketId?: string;
      resumeSessionId?: string | null;
      initialPrompt: string;
    }> = [];
    const origStart = fakeDriver.startSession.bind(fakeDriver);
    fakeDriver.startSession = async (spec) => {
      capturedStarts.push({
        ticketId: spec.ticketId,
        resumeSessionId: spec.resumeSessionId ?? null,
        initialPrompt: spec.initialPrompt,
      });
      return origStart(spec);
    };

    // Case A: merged reopen must NOT pass old driverSessionId
    const [mRes] = orch.engine.routeBatch(projectId, [
      {
        kind: "accept",
        triggerId: "trg-merged-fresh",
        title: "Merged Feature",
        mandate: "Build feature.txt",
        workspaceMode: "isolated_worktree",
      },
    ]);
    const mergedId = mRes!.ticketId!;
    const mergedAsg1 = orch.engine.getTicket(mergedId)!.activeAssignmentId!;
    orch.engine.markAssignmentRunning(mergedId, mergedAsg1, "sess-old-merged");
    orch.engine.markTicketMerged(mergedId, "sha-123");

    const reopenedMerged = orch.engine.reopenTicketWithHumanInput(
      mergedId,
      "trg-merged-r2",
      "Add round 2",
    );
    expect(orch.engine.getLastDriverSessionId(mergedId)).toBeNull();
    const effRow = server.db
      .prepare(
        "SELECT payload_json FROM scheduling_effects WHERE kind = 'launch_assignment' AND effect_key = ?",
      )
      .get(mergedId) as { payload_json: string };
    expect(JSON.parse(effRow.payload_json).skipDriverSessionResume).toBe(true);

    fakeDriver.onWorkerSession = async ({ mcpHttpUrl, cwd, ticketId }) => {
      if (ticketId === mergedId) {
        fs.writeFileSync(path.join(cwd, "r2.txt"), "ok\n");
        git(cwd, ["add", "r2.txt"]);
        git(cwd, ["commit", "-q", "-m", "r2"]);
        await callMcpTool(mcpHttpUrl!, "worker_request_merge", { summary: "r2 ok" });
      }
    };

    await orch.handleLaunchAssignmentEffect({
      projectId,
      ticketId: mergedId,
      assignmentId: reopenedMerged.activeAssignmentId!,
      reopenFromStatus: "merged",
      skipDriverSessionResume: true,
    });
    const mergedStart = capturedStarts.find((s) => s.ticketId === mergedId);
    expect(mergedStart?.resumeSessionId).toBeNull();
    expect(mergedStart?.initialPrompt).toMatch(/已合入/);

    // Case B: merge_blocked keeps existing worktree & driverSessionId for loadSession
    const [bRes] = orch.engine.routeBatch(projectId, [
      {
        kind: "accept",
        triggerId: "trg-blocked-keep",
        title: "Blocked Feature",
        mandate: "Fix conflict",
        workspaceMode: "isolated_worktree",
      },
    ]);
    const blockedId = bRes!.ticketId!;
    const wt = await orch.worktrees.createWorktree({
      projectRoot: repoDir,
      ticketId: blockedId,
      slug: "blocked-keep",
    });
    orch.engine.assignWorkspace(blockedId, {
      workspaceMode: "isolated_worktree",
      worktreePath: wt.worktreePath,
      branchName: wt.branchName,
      baseGitRef: wt.baseCommitSha,
      targetBranch: wt.targetBranch,
    });
    const bAsg1 = orch.engine.getTicket(blockedId)!.activeAssignmentId!;
    orch.engine.markAssignmentRunning(blockedId, bAsg1, "sess-keep-blocked");
    orch.engine.markTicketMergeBlocked(blockedId, "merge conflict");
    orch.engine.reopenTicketWithHumanInput(blockedId, "trg-b-r2", "resolve conflict");
    expect(orch.engine.getLastDriverSessionId(blockedId)).toBe("sess-keep-blocked");

    // Case C: failed with existing worktree keeps driverSessionId
    const [fRes] = orch.engine.routeBatch(projectId, [
      {
        kind: "accept",
        triggerId: "trg-failed-keep",
        title: "Failed Feature",
        mandate: "Fix build",
        workspaceMode: "isolated_worktree",
      },
    ]);
    const failedId = fRes!.ticketId!;
    const wtF = await orch.worktrees.createWorktree({
      projectRoot: repoDir,
      ticketId: failedId,
      slug: "failed-keep",
    });
    orch.engine.assignWorkspace(failedId, {
      workspaceMode: "isolated_worktree",
      worktreePath: wtF.worktreePath,
      branchName: wtF.branchName,
      baseGitRef: wtF.baseCommitSha,
      targetBranch: wtF.targetBranch,
    });
    const fAsg1 = orch.engine.getTicket(failedId)!.activeAssignmentId!;
    orch.engine.markAssignmentRunning(failedId, fAsg1, "sess-keep-failed");
    orch.engine.workerReport(failedId, { state: "failed", summary: "test failed" });
    orch.engine.reopenTicketWithHumanInput(failedId, "trg-f-r2", "fix test");
    expect(orch.engine.getLastDriverSessionId(failedId)).toBe("sess-keep-failed");
  });

  it("5. creates idempotent L2 needs_human merge_queue row and decision_card on 2nd blind review rejection and releases grace session", async () => {
    const fakeDriver = new FakeAcpDriver();
    fakeDriver.providersOverride = [
      {
        id: "opencode2",
        displayName: "OpenCode ACP",
        available: true,
        resolvedPath: "/usr/local/bin/opencode",
        version: "2.1.0",
        supportsHttpMcp: true,
        supportsStdioMcp: true,
        models: [{ id: "google-ai-plan/gemini-4-neon", name: "Gemini 4 Neon" }],
      },
      {
        id: "antigravity",
        displayName: "Antigravity ACP",
        available: true,
        resolvedPath: "/usr/local/bin/agy",
        version: "1.5.25",
        supportsHttpMcp: false,
        supportsStdioMcp: true,
        models: [{ id: "claude-sonnet-5-5", name: "Claude Sonnet 5.5" }],
      },
    ];
    const { server, httpBase, cookie, projectId, repoDir } =
      await setupProjectServer(fakeDriver);
    await fetch(`${httpBase}/api/studio/settings`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        workerAgent: "opencode2",
        workerModel: "google-ai-plan/gemini-4-neon",
        modelFallbackPolicy: {
          autoPreMergeReviewEnabled: true,
          preMergeReviewMode: "all",
        },
      }),
    });

    const orch = server.schedulingOrchestrator;
    orch.effects.pause();

    const [r] = orch.engine.routeBatch(projectId, [
      {
        kind: "accept",
        triggerId: "trg-rev-2x",
        title: "Blind Review Double Reject",
        mandate: "Create guarded.ts",
        workspaceMode: "isolated_worktree",
      },
    ]);
    const ticketId = r!.ticketId!;
    const wt = await orch.worktrees.createWorktree({
      projectRoot: repoDir,
      ticketId,
      slug: "rev-2x",
    });
    fs.writeFileSync(path.join(wt.worktreePath, "guarded.ts"), "export const v = 1;\n");
    git(wt.worktreePath, ["add", "guarded.ts"]);
    git(wt.worktreePath, ["commit", "-q", "-m", "feat: guarded"]);
    orch.engine.assignWorkspace(ticketId, {
      workspaceMode: "isolated_worktree",
      worktreePath: wt.worktreePath,
      branchName: wt.branchName,
      baseGitRef: wt.baseCommitSha,
      targetBranch: wt.targetBranch,
    });
    orch.engine.workerReport(ticketId, { state: "ready", summary: "ready v1" });

    // Seed 1 prior automatic blind review rejection
    server.db
      .prepare(
        `INSERT INTO scheduling_interactions (
           id, project_id, ticket_id, kind, from_provider_id, to_provider_id, to_model_id,
           reason, summary_json, git_sha, created_at
         ) VALUES ('int-rev-prev', ?, ?, 'review', 'opencode2', 'antigravity', 'claude-sonnet-5-5',
                   'auto_pre_merge_review_rejected', '{}', 'prev-sha', ?)`,
      )
      .run(projectId, ticketId, Date.now() - 1000);

    // Park a grace session to verify explicit teardown on merge_blocked
    const graceTok = orch.mcpGateway.issueToken({
      role: "worker",
      projectId,
      ticketId,
    });
    const stoppedSids: string[] = [];
    const origStop = fakeDriver.stopSession.bind(fakeDriver);
    fakeDriver.stopSession = async (sid: string) => {
      stoppedSids.push(sid);
      return origStop(sid);
    };
    workerRunner.parkReviewGraceSession(
      orch,
      {
        ticketId,
        projectId,
        sessionId: "sess-grace-2x",
        workerToken: graceTok,
        providerId: "opencode2",
        modelId: "google-ai-plan/gemini-4-neon",
        modelEffort: null,
        cwd: wt.worktreePath,
        parkedAt: Date.now(),
        expiresAt: Date.now() + 60_000,
      },
      60_000,
    );

    vi.spyOn(orch, "handleWorkerRequestReview").mockResolvedValue({
      interactionId: "int-rev-2",
      reviewerProviderId: "antigravity",
      reviewerModelId: "claude-sonnet-5-5",
      verdict: "block",
      severity: "hard_fail",
      summary: "Security guard still missing after rework",
      findings: [
        {
          file: "guarded.ts",
          severity: "hard_fail",
          issue: "Missing auth check",
          suggestion: "Validate caller token",
        },
      ],
    });

    await orch.handleMergeTicketEffect(projectId, ticketId);

    expect(orch.engine.getTicket(ticketId)?.status).toBe("merge_blocked");
    const mqItem = orch.mergeQueue.getItem(ticketId);
    expect(mqItem?.status).toBe("needs_human");
    expect(mqItem?.tier).toBe("L2");
    expect(mqItem?.lastError).toContain("Security guard still missing after rework");

    const cards = server.db
      .prepare(
        `SELECT id, payload_json, content_md FROM dispatch_messages
         WHERE project_id = ? AND kind = 'decision_card' AND status = 'pending_decision'`,
      )
      .all(projectId) as Array<{ id: string; payload_json: string; content_md: string }>;
    expect(cards).toHaveLength(1);
    const payload = JSON.parse(cards[0]!.payload_json) as Record<string, unknown>;
    expect(payload.mergeQueueDecision).toBe(true);
    expect(payload.ticketId).toBe(ticketId);
    expect(payload.reviewSummary).toBe("Security guard still missing after rework");
    expect(String(payload.rejectionReason)).toContain("Missing auth check");

    // Grace session must be released & stopped
    expect(workerRunner.getReviewGraceSession(orch, ticketId)).toBeUndefined();
    expect(stoppedSids).toContain("sess-grace-2x");

    // Re-running handleMergeTicketEffect on already merge_blocked ticket is idempotent
    await orch.handleMergeTicketEffect(projectId, ticketId);
    const cardsAfter = server.db
      .prepare(
        `SELECT id FROM dispatch_messages
         WHERE project_id = ? AND kind = 'decision_card' AND status = 'pending_decision'`,
      )
      .all(projectId);
    expect(cardsAfter).toHaveLength(1);
  });

  it("6. manages 5-state elastic reviewGraceSessions: stops read-only immediately, frees slots while parking coding workers, hot-reuses on rework, clears on merge/timeout/close", async () => {
    const fakeDriver = new FakeAcpDriver();
    const { server, projectId, repoDir } = await setupProjectServer(fakeDriver);
    const orch = server.schedulingOrchestrator;
    orch.effects.pause();

    let startCount = 0;
    let promptCalls = 0;
    const origStart = fakeDriver.startSession.bind(fakeDriver);
    fakeDriver.startSession = async (spec) => {
      startCount += 1;
      return origStart(spec);
    };

    // 6a. Pure read-only research ticket stops immediately (never parked)
    const [roRes] = orch.engine.routeBatch(projectId, [
      {
        kind: "accept",
        triggerId: "trg-grace-ro",
        title: "纯调研：引擎对比",
        mandate: "纯调研分析，严禁改动任何业务代码。",
        roleLabel: "Research Analyst",
        taskType: "docs_ops",
        workspaceMode: "serial_shared",
      },
    ]);
    const roId = roRes!.ticketId!;
    fakeDriver.onWorkerSession = async ({ mcpHttpUrl, ticketId }) => {
      if (ticketId === roId) {
        await callMcpTool(mcpHttpUrl!, "worker_report", {
          state: "ready",
          summary: "research complete",
        });
      }
    };
    await orch.handleLaunchAssignmentEffect({
      projectId,
      ticketId: roId,
      assignmentId: orch.engine.getTicket(roId)!.activeAssignmentId!,
    });
    expect(workerRunner.getReviewGraceSession(orch, roId)).toBeUndefined();
    expect(fakeDriver.workerSessions[0]?.stopped).toBe(true);
    expect(orch.slots.activeCount()).toBe(0);

    // 6b. Coding ticket entering ready_to_merge releases slot immediately AND parks grace session
    const [codeRes] = orch.engine.routeBatch(projectId, [
      {
        kind: "accept",
        triggerId: "trg-grace-code",
        title: "Grace Coding Feature",
        mandate: "Write grace.ts",
        workspaceMode: "isolated_worktree",
      },
    ]);
    const codeId = codeRes!.ticketId!;
    fakeDriver.onWorkerSession = async ({ mcpHttpUrl, cwd, ticketId }) => {
      if (ticketId === codeId) {
        fs.writeFileSync(path.join(cwd, "grace.ts"), "export const v = 1;\n");
        git(cwd, ["add", "grace.ts"]);
        git(cwd, ["commit", "-q", "-m", "v1"]);
        await callMcpTool(mcpHttpUrl!, "worker_request_merge", { summary: "v1 ready" });
      }
    };
    fakeDriver.onWorkerPrompt = async ({ mcpHttpUrl, cwd, ticketId }) => {
      if (ticketId === codeId) {
        promptCalls += 1;
        fs.writeFileSync(path.join(cwd, "grace.ts"), "export const v = 2;\n");
        git(cwd, ["add", "grace.ts"]);
        git(cwd, ["commit", "-q", "-m", "v2"]);
        await callMcpTool(mcpHttpUrl!, "worker_request_merge", { summary: "v2 fixed" });
      }
    };

    const startsBefore = startCount;
    await orch.handleLaunchAssignmentEffect({
      projectId,
      ticketId: codeId,
      assignmentId: orch.engine.getTicket(codeId)!.activeAssignmentId!,
    });
    expect(orch.engine.getTicket(codeId)?.status).toBe("ready_to_merge");
    expect(orch.slots.activeCount()).toBe(0);
    const parked = workerRunner.getReviewGraceSession(orch, codeId);
    expect(parked).toBeDefined();
    const parkedSid = parked!.sessionId;

    // 6c. Rework bounce within grace period hot-reuses parked session via sendPrompt (no new startSession)
    orch.engine.requeueTicketForReviewFix(codeId, "Fix v1 -> v2");
    await orch.handleLaunchAssignmentEffect({
      projectId,
      ticketId: codeId,
      assignmentId: orch.engine.getTicket(codeId)!.activeAssignmentId!,
    });
    expect(startCount).toBe(startsBefore + 1);
    expect(promptCalls).toBe(1);
    expect(workerRunner.getReviewGraceSession(orch, codeId)?.sessionId).toBe(parkedSid);

    // 6d. Merge outcome explicitly releases parked grace session
    await orch.handleMergeTicketEffect(projectId, codeId);
    expect(orch.engine.getTicket(codeId)?.status).toBe("merged");
    expect(workerRunner.getReviewGraceSession(orch, codeId)).toBeUndefined();
    expect(fakeDriver.workerSessions.find((s) => s.sessionId === parkedSid)?.stopped).toBe(true);
    expect(fs.readFileSync(path.join(repoDir, "grace.ts"), "utf8")).toContain("v = 2");

    // 6e. Timeout auto-stops parked grace session
    const tokTimeout = orch.mcpGateway.issueToken({
      role: "worker",
      projectId,
      ticketId: "tkt-timeout-grace",
    });
    const stoppedByTimer: string[] = [];
    const origStop = fakeDriver.stopSession.bind(fakeDriver);
    fakeDriver.stopSession = async (sid: string) => {
      stoppedByTimer.push(sid);
      return origStop(sid);
    };
    workerRunner.parkReviewGraceSession(
      orch,
      {
        ticketId: "tkt-timeout-grace",
        projectId,
        sessionId: "sess-grace-timeout",
        workerToken: tokTimeout,
        providerId: "opencode2",
        modelId: null,
        modelEffort: null,
        cwd: repoDir,
        parkedAt: Date.now(),
        expiresAt: Date.now() + 40,
      },
      40,
    );
    await vi.waitFor(
      () => {
        expect(workerRunner.getReviewGraceSession(orch, "tkt-timeout-grace")).toBeUndefined();
        expect(stoppedByTimer).toContain("sess-grace-timeout");
      },
      { timeout: 2000 },
    );

    // 6f. close() cleans up remaining grace timers and stops parked sessions
    const tokClose = orch.mcpGateway.issueToken({
      role: "worker",
      projectId,
      ticketId: "tkt-close-grace",
    });
    workerRunner.parkReviewGraceSession(
      orch,
      {
        ticketId: "tkt-close-grace",
        projectId,
        sessionId: "sess-grace-close",
        workerToken: tokClose,
        providerId: "opencode2",
        modelId: null,
        modelEffort: null,
        cwd: repoDir,
        parkedAt: Date.now(),
        expiresAt: Date.now() + 60_000,
      },
      60_000,
    );
    await orch.close();
    expect(workerRunner.getReviewGraceSession(orch, "tkt-close-grace")).toBeUndefined();
    expect(stoppedByTimer).toContain("sess-grace-close");
  });

  it("7. hard-aborts stalled workers in watchdog even when stopSession hangs, marking failed/interrupted and releasing slots + serial lease idempotently", async () => {
    const fakeDriver = new FakeAcpDriver();
    fakeDriver.stopSession = () => new Promise<void>(() => {});
    const { server, projectId } = await setupProjectServer(fakeDriver);
    const orch = server.schedulingOrchestrator;
    orch.effects.pause();

    const [res] = orch.engine.routeBatch(projectId, [
      {
        kind: "accept",
        triggerId: "trg-wd-hang",
        title: "Stalled Serial Worker",
        mandate: "Hang forever",
        workspaceMode: "serial_shared",
      },
    ]);
    const ticketId = res!.ticketId!;
    const asgId = orch.engine.getTicket(ticketId)!.activeAssignmentId!;
    const tok = orch.mcpGateway.issueToken({ role: "worker", projectId, ticketId, assignmentId: asgId });
    orch.slots.tryAcquire(ticketId);
    orch.state.serialSharedLeases.set(projectId, ticketId);
    orch.state.activeSessionTokens.set("sess-hung-wd", tok);
    orch.state.ticketActiveSessionId.set(ticketId, "sess-hung-wd");
    orch.engine.markAssignmentRunning(ticketId, asgId, "sess-hung-wd");
    const t0 = Date.now();
    orch.state.activityTracker.start(ticketId, t0);

    const passRes = orch.runWorkerStallWatchdogPass(t0 + 61 * 60_000);
    expect(passRes.abortedTicketIds).toContain(ticketId);

    // State MUST converge immediately without waiting for hung stopSession
    const after = orch.engine.getTicket(ticketId)!;
    expect(after.status).toBe("failed");
    expect(after.worktreeGcAfter).not.toBeNull();
    expect(orch.engine.getAssignment(asgId)?.status).toBe("interrupted");
    expect(orch.slots.activeCount()).toBe(0);
    expect(orch.state.serialSharedLeases.has(projectId)).toBe(false);
    expect(orch.state.activeSessionTokens.has("sess-hung-wd")).toBe(false);
    expect(orch.state.ticketActiveSessionId.has(ticketId)).toBe(false);

    // Second pass is strictly idempotent
    const secondPass = orch.runWorkerStallWatchdogPass(t0 + 62 * 60_000);
    expect(secondPass.abortedTicketIds).not.toContain(ticketId);

    // Late failure after watchdog abort must be treated as immune
    expect(orch.isTicketImmuneToFailure(after, asgId)).toBe(true);
  });

  it("8. reconcileExpiredFailedWorktrees deletes only expired failed/stopped worktrees and preserves active/waiting/merging/blocked/unexpired/unknown dirs", async () => {
    const { repoDir, db, projectId } = createStandaloneRepoAndDb();
    const queue = new EffectsQueue(db, { sweepIntervalMs: 0 });
    const slots = new WorkerSlots(4);
    const engine = new SchedulingEngine(db, queue, slots);
    const worktrees = new WorktreeManager();
    cleanups.push(() => queue.stop());

    const makeWtTicket = async (trigger: string, title: string) => {
      const [r] = engine.routeBatch(projectId, [
        { kind: "accept", triggerId: trigger, title, mandate: title },
      ]);
      const id = r!.ticketId!;
      const wt = await worktrees.createWorktree({
        projectRoot: repoDir,
        ticketId: id,
        slug: trigger,
      });
      engine.assignWorkspace(id, {
        workspaceMode: "isolated_worktree",
        worktreePath: wt.worktreePath,
        branchName: wt.branchName,
        baseGitRef: wt.baseCommitSha,
        targetBranch: wt.targetBranch,
      });
      return { id, wtPath: wt.worktreePath };
    };

    const now = Date.now();
    const expiredFailed = await makeWtTicket("exp-fail", "Expired Failed");
    const expiredStopped = await makeWtTicket("exp-stop", "Expired Stopped");
    const freshFailed = await makeWtTicket("fresh-fail", "Fresh Failed");
    const activeRun = await makeWtTicket("act-run", "Active Running");
    const waitHuman = await makeWtTicket("wait-h", "Waiting Human");
    const readyMerge = await makeWtTicket("rdy-m", "Ready To Merge");
    const merging = await makeWtTicket("mrg", "Merging");
    const mergeBlocked = await makeWtTicket("mrg-blk", "Merge Blocked");

    const unknownDir = path.join(fs.realpathSync(repoDir), ".gamestudio", "worktrees", "manual-dir");
    fs.mkdirSync(unknownDir, { recursive: true });

    db.prepare("UPDATE scheduling_tickets SET status = 'failed', worktree_gc_after = ? WHERE id = ?").run(now - 1000, expiredFailed.id);
    db.prepare("UPDATE scheduling_tickets SET status = 'stopped', worktree_gc_after = ? WHERE id = ?").run(now - 500, expiredStopped.id);
    db.prepare("UPDATE scheduling_tickets SET status = 'failed', worktree_gc_after = ? WHERE id = ?").run(now + 60_000, freshFailed.id);
    // Even if someone erroneously populated worktree_gc_after on protected states, GC MUST skip them!
    db.prepare("UPDATE scheduling_tickets SET status = 'running', worktree_gc_after = ? WHERE id = ?").run(now - 1000, activeRun.id);
    db.prepare("UPDATE scheduling_tickets SET status = 'waiting_human', worktree_gc_after = ? WHERE id = ?").run(now - 1000, waitHuman.id);
    db.prepare("UPDATE scheduling_tickets SET status = 'ready_to_merge', worktree_gc_after = ? WHERE id = ?").run(now - 1000, readyMerge.id);
    db.prepare("UPDATE scheduling_tickets SET status = 'merging', worktree_gc_after = ? WHERE id = ?").run(now - 1000, merging.id);
    db.prepare("UPDATE scheduling_tickets SET status = 'merge_blocked', worktree_gc_after = ? WHERE id = ?").run(now - 1000, mergeBlocked.id);

    const gcRes = await worktrees.reconcileExpiredFailedWorktrees(
      engine.listTickets(projectId),
      now,
    );

    expect(gcRes.removedCount).toBe(2);
    expect(gcRes.removedTicketIds).toEqual(
      expect.arrayContaining([expiredFailed.id, expiredStopped.id]),
    );
    expect(fs.existsSync(expiredFailed.wtPath)).toBe(false);
    expect(fs.existsSync(expiredStopped.wtPath)).toBe(false);

    // Protected & unexpired & unknown dirs must remain untouched
    for (const keep of [
      freshFailed.wtPath,
      activeRun.wtPath,
      waitHuman.wtPath,
      readyMerge.wtPath,
      merging.wtPath,
      mergeBlocked.wtPath,
      unknownDir,
    ]) {
      expect(fs.existsSync(keep)).toBe(true);
    }
    expect(gcRes.skipped.some((s) => s.ticketId === activeRun.id)).toBe(true);
    expect(gcRes.skipped.some((s) => s.ticketId === waitHuman.id)).toBe(true);
    expect(gcRes.skipped.some((s) => s.ticketId === readyMerge.id)).toBe(true);
    expect(gcRes.skipped.some((s) => s.ticketId === merging.id)).toBe(true);
    expect(gcRes.skipped.some((s) => s.ticketId === mergeBlocked.id)).toBe(true);
    expect(gcRes.skipped.some((s) => s.ticketId === freshFailed.id)).toBe(true);
  });

  it("9. manual recover skips live in-memory ACP sessions and executes full convergence (projection, stale cards, deps, external merge, expired GC)", async () => {
    const fakeDriver = new FakeAcpDriver();
    const { server, httpBase, cookie, projectId, repoDir } =
      await setupProjectServer(fakeDriver);
    const orch = server.schedulingOrchestrator;
    orch.effects.pause();

    const now = Date.now() - 5000;
    // Live ticket with active in-memory session (MUST NOT be interrupted!)
    server.db
      .prepare(
        `INSERT INTO scheduling_tickets (
           id, project_id, title, mandate, role_label, workspace_mode, status,
           active_assignment_id, provider_id, depends_on_json, created_at, updated_at
         ) VALUES ('tkt-live-rec', ?, 'Live Running', 'Keep alive', '技术', 'serial_shared', 'running', 'asg-live-rec', 'antigravity', '[]', ?, ?)`,
      )
      .run(projectId, now, now);
    server.db
      .prepare(
        `INSERT INTO scheduling_assignments (
           id, ticket_id, attempt_no, role, provider_id, driver_session_id, status, started_at, created_at
         ) VALUES ('asg-live-rec', 'tkt-live-rec', 1, 'worker', 'antigravity', 'sess-live-rec', 'running', ?, ?)`,
      )
      .run(now, now);
    const liveTok = orch.mcpGateway.issueToken({ role: "worker", projectId, ticketId: "tkt-live-rec" });
    orch.state.activeSessionTokens.set("sess-live-rec", liveTok);
    orch.state.ticketActiveSessionId.set("tkt-live-rec", "sess-live-rec");

    // Dead/crashed ticket (MUST be recovered + projection updated)
    server.db
      .prepare(
        `INSERT INTO scheduling_tickets (
           id, project_id, title, mandate, role_label, workspace_mode, status,
           active_assignment_id, provider_id, depends_on_json, created_at, updated_at
         ) VALUES ('tkt-dead-rec', ?, 'Dead Crashed', 'Recover me', '技术', 'serial_shared', 'running', 'asg-dead-rec', 'antigravity', '[]', ?, ?)`,
      )
      .run(projectId, now, now);
    server.db
      .prepare(
        `INSERT INTO scheduling_assignments (
           id, ticket_id, attempt_no, role, provider_id, driver_session_id, status, started_at, created_at
         ) VALUES ('asg-dead-rec', 'tkt-dead-rec', 1, 'worker', 'antigravity', 'sess-dead-rec', 'running', ?, ?)`,
      )
      .run(now, now);

    // Zombie pending decision card tied to a stopped ticket
    server.db
      .prepare(
        `INSERT INTO scheduling_tickets (
           id, project_id, title, mandate, role_label, workspace_mode, status,
           provider_id, depends_on_json, ended_at, created_at, updated_at
         ) VALUES ('tkt-zombie-card', ?, 'Zombie Stopped', 'Done', '技术', 'serial_shared', 'stopped', 'antigravity', '[]', ?, ?, ?)`,
      )
      .run(projectId, now, now, now);
    server.db
      .prepare(
        `INSERT INTO dispatch_messages (
           id, project_id, role, kind, content_md, payload_json, status, created_at
         ) VALUES ('msg-zombie-card', ?, 'dispatcher', 'decision_card', 'Old question', ?, 'pending_decision', ?)`,
      )
      .run(projectId, JSON.stringify({ ticketId: "tkt-zombie-card", question: "Old question" }), now);

    // Expired failed worktree to be GC'd during manual recover
    const [expRes] = orch.engine.routeBatch(projectId, [
      { kind: "accept", triggerId: "trg-rec-exp", title: "Exp Failed WT", mandate: "m" },
    ]);
    const expId = expRes!.ticketId!;
    const expWt = await orch.worktrees.createWorktree({
      projectRoot: repoDir,
      ticketId: expId,
      slug: "rec-exp",
    });
    orch.engine.assignWorkspace(expId, {
      workspaceMode: "isolated_worktree",
      worktreePath: expWt.worktreePath,
      branchName: expWt.branchName,
      baseGitRef: expWt.baseCommitSha,
      targetBranch: expWt.targetBranch,
    });
    server.db
      .prepare("UPDATE scheduling_tickets SET status = 'failed', worktree_gc_after = ? WHERE id = ?")
      .run(now - 10_000, expId);

    const extSpy = vi
      .spyOn(orch, "reconcileProjectExternalMerges")
      .mockResolvedValue([]);

    const depSpy = vi.spyOn(orch, "handleDependencyEvaluationActions");

    // Seed a satisfied waiting_deps ticket to confirm downstream dependency dispatch runs
    server.db
      .prepare(
        `INSERT INTO scheduling_tickets (
           id, project_id, title, mandate, role_label, workspace_mode, status,
           depends_on_json, provider_id, created_at, updated_at
         ) VALUES ('tkt-wait-dep-rec', ?, 'Downstream Ready', 'Run after zombie', '技术', 'serial_shared', 'waiting_deps', '[]', 'antigravity', ?, ?)`,
      )
      .run(projectId, now, now);

    const recoverRes = await fetch(
      `${httpBase}/api/projects/${projectId}/dispatch/recover`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: "{}",
      },
    );
    expect(recoverRes.status).toBe(200);
    const body = (await recoverRes.json()) as {
      recovered: boolean;
      skippedLiveTicketIds?: string[];
      reconciledDecisionCards?: number;
      cleanedExpiredWorktreeTicketIds?: string[];
    };
    expect(body.recovered).toBe(true);

    // Live session untouched
    expect(orch.engine.getTicket("tkt-live-rec")?.status).toBe("running");
    expect(orch.engine.getTicket("tkt-live-rec")?.activeAssignmentId).toBe("asg-live-rec");
    expect(orch.engine.getAssignment("asg-live-rec")?.status).toBe("running");
    expect(body.skippedLiveTicketIds).toContain("tkt-live-rec");

    // Dead ticket recovered & projected into orca_worker_jobs
    expect(orch.engine.getTicket("tkt-dead-rec")?.status).toBe("queued");
    expect(orch.engine.getAssignment("asg-dead-rec")?.status).toBe("interrupted");
    const projectedJob = server.db
      .prepare("SELECT id, status FROM orca_worker_jobs WHERE id = 'tkt-dead-rec'")
      .get() as { id: string; status: string } | undefined;
    expect(projectedJob).toBeDefined();

    // Zombie decision card superseded
    const cardRow = server.db
      .prepare("SELECT status FROM dispatch_messages WHERE id = 'msg-zombie-card'")
      .get() as { status: string };
    expect(cardRow.status).toBe("superseded");
    expect(body.reconciledDecisionCards).toBeGreaterThanOrEqual(1);

    // External merge reconcile invoked
    expect(extSpy).toHaveBeenCalledWith(projectId);

    // Downstream satisfied dependency transitioned out of waiting_deps
    expect(orch.engine.getTicket("tkt-wait-dep-rec")?.status).toBe("queued");
    expect(depSpy).toHaveBeenCalled();

    // Expired failed worktree cleaned & DB columns cleared
    expect(fs.existsSync(expWt.worktreePath)).toBe(false);
    expect(orch.engine.getTicket(expId)?.worktreePath).toBeNull();
    expect(orch.engine.getTicket(expId)?.worktreeGcAfter).toBeNull();
    expect(body.cleanedExpiredWorktreeTicketIds).toContain(expId);
  });

  it("10. dead-letters EffectsQueue items after maxUncaughtRetries (default 10, configurable) without infinite retry spin", async () => {
    const { db } = createStandaloneRepoAndDb();
    const deadLetters: Array<{ effectKey: string; attempts: number; lastError: string | null }> = [];
    const queue = new EffectsQueue(db, {
      sweepIntervalMs: 0,
      baseBackoffMs: 10,
      maxBackoffMs: 20,
      maxUncaughtRetries: 3,
      onDeadLetter: (item) => {
        deadLetters.push({
          effectKey: item.effectKey,
          attempts: item.attempts,
          lastError: item.lastError,
        });
      },
    });
    cleanups.push(() => queue.stop());

    let attemptsSeen = 0;
    queue.registerHandler("note" as unknown as "route_turn", async () => {
      throw new Error("unreachable");
    });
    queue.registerHandler("route_turn", async () => {
      attemptsSeen += 1;
      throw new Error(`boom-${attemptsSeen}`);
    });
    queue.enqueue("route_turn", "poison-1", { test: true });

    await vi.waitFor(
      () => {
        expect(deadLetters).toHaveLength(1);
      },
      { timeout: 3000 },
    );
    // Allow extra time to confirm no 4th retry runs
    await new Promise((r) => setTimeout(r, 120));
    expect(attemptsSeen).toBe(3);
    expect(deadLetters[0]!.effectKey).toBe("poison-1");
    expect(deadLetters[0]!.attempts).toBe(3);
    expect(deadLetters[0]!.lastError).toContain("[dead_letter]");
    expect(deadLetters[0]!.lastError).toContain("boom-3");

    const dlCountFn = (
      queue as unknown as { deadLetterCount?: () => number }
    ).deadLetterCount;
    expect(typeof dlCountFn).toBe("function");
    expect(dlCountFn!.call(queue)).toBe(1);
    expect(queue.pendingCount("route_turn")).toBe(0);

    // rescheduleDueNow must NOT resurrect dead-lettered effects
    expect(queue.rescheduleDueNow("route_turn", "poison-1")).toBe(false);
    expect(
      queue.rescheduleMatchingDueNow("route_turn", () => true),
    ).toBe(0);
    await new Promise((r) => setTimeout(r, 80));
    expect(attemptsSeen).toBe(3);
  });
});

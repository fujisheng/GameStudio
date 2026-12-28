import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildServer } from "../src/app.js";
import { loadServerConfig } from "../src/config.js";
import { openDatabase, runMigrations } from "../src/db/database.js";
import { EffectsQueue } from "../src/scheduling/effects-queue.js";
import { MergeQueueService } from "../src/scheduling/merge-queue-service.js";
import { SchedulingEngine } from "../src/scheduling/scheduling-engine.js";
import { WorkerSlots } from "../src/scheduling/worker-slots.js";
import { WorktreeManager } from "../src/scheduling/worktree-manager.js";
import { FakeAcpDriver } from "./helpers/fake-acp-driver.js";

const TEMP_BASE =
  process.env.TMPDIR?.trim() ||
  (fs.existsSync("/Volumes/FData/MacStorage/Temporary/gamestudio")
    ? "/Volumes/FData/MacStorage/Temporary/gamestudio"
    : "/tmp");

function git(cwd: string, args: string[]): string {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

describe("Merge safety P0 invariants & decision card action fidelity (TDD)", () => {
  const cleanups: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()!();
    }
  });

  function createRepoEnv() {
    fs.mkdirSync(TEMP_BASE, { recursive: true });
    const tmpRoot = fs.mkdtempSync(path.join(TEMP_BASE, "gs-merge-p0-"));
    const dataDir = path.join(tmpRoot, "data");
    const repoDir = path.join(tmpRoot, "repo");
    fs.mkdirSync(path.join(repoDir, "src"), { recursive: true });
    git(repoDir, ["init", "-q", "-b", "main"]);
    git(repoDir, ["config", "user.email", "test@gamestudio.local"]);
    git(repoDir, ["config", "user.name", "Test"]);
    fs.writeFileSync(path.join(repoDir, "src", "shared.ts"), "export const val = 'base';\n", "utf8");
    git(repoDir, ["add", "."]);
    git(repoDir, ["commit", "-q", "-m", "init"]);

    cleanups.push(() => fs.rmSync(tmpRoot, { recursive: true, force: true }));
    return { tmpRoot, dataDir, repoDir };
  }

  function createBareQueue(dataDir: string) {
    const db = openDatabase(dataDir);
    runMigrations(db);
    cleanups.push(() => db.close());
    const queue = new EffectsQueue(db, { sweepIntervalMs: 60_000 });
    queue.pause();
    const slots = new WorkerSlots(3);
    const engine = new SchedulingEngine(db, queue, slots);
    const worktrees = new WorktreeManager();
    const mergeQueue = new MergeQueueService(db, engine, worktrees);
    const now = Date.now();
    const projectId = "proj-p0";
    db.prepare(
      `INSERT INTO projects (id, slug, name, description, engine_type, priority, status, default_workspace_mode, base_branch, git_remote, artifact_retention_days, settings_json, created_at, updated_at)
       VALUES (?, 'proj-p0', 'ProjP0', '', 'web', 50, 'active', 'git_worktree', 'main', 'origin', 30, '{}', ?, ?)`,
    ).run(projectId, now, now);
    return { db, queue, engine, worktrees, mergeQueue, projectId };
  }

  it("P0-1: NEVER auto-commits raw conflict markers or an unfinished MERGE_HEAD into git history", async () => {
    const { dataDir, repoDir } = createRepoEnv();
    const { engine, worktrees, mergeQueue, projectId } = createBareQueue(dataDir);

    const routed = engine.routeBatch(projectId, [
      { kind: "accept", triggerId: "t1", title: "Feature A", mandate: "Edit shared.ts" },
    ]);
    const ticketId = routed[0]!.ticketId!;
    const wt = await worktrees.createWorktree({
      projectRoot: repoDir,
      ticketId,
      slug: "feat-a",
      targetBranch: "main",
    });

    // Diverging commit on main
    fs.writeFileSync(path.join(repoDir, "src", "shared.ts"), "export const val = 'main-v2';\n", "utf8");
    git(repoDir, ["add", "."]);
    git(repoDir, ["commit", "-q", "-m", "main edit"]);

    // Diverging commit on worktree
    fs.writeFileSync(path.join(wt.worktreePath, "src", "shared.ts"), "export const val = 'branch-v2';\n", "utf8");
    git(wt.worktreePath, ["add", "."]);
    git(wt.worktreePath, ["commit", "-q", "-m", "branch edit"]);
    const originalHead = git(wt.worktreePath, ["rev-parse", "HEAD"]);

    // Simulate unfinished conflicted `git merge main` inside worktree (exact f7d18b3 precondition!)
    try {
      git(wt.worktreePath, ["merge", "--no-commit", "--no-ff", "main"]);
    } catch {
      // expected conflict exit 1
    }
    expect(fs.readFileSync(path.join(wt.worktreePath, "src", "shared.ts"), "utf8")).toContain("<<<<<<<");

    engine.assignWorkspace(ticketId, {
      workspaceMode: "isolated_worktree",
      worktreePath: wt.worktreePath,
      branchName: wt.branchName,
      baseGitRef: wt.baseCommitSha,
      targetBranch: "main",
    });

    const item = await mergeQueue.processTicketMerge(ticketId, {
      projectRoot: repoDir,
      engineType: "web",
    });

    expect(item.status).toBe("needs_human");
    // Must NOT have committed the raw conflict markers as a `chore(...): commit pending worktree changes` commit!
    const headAfter = git(wt.worktreePath, ["rev-parse", "HEAD"]);
    expect(headAfter).toBe(originalHead);
    const committedContent = git(wt.worktreePath, ["show", "HEAD:src/shared.ts"]);
    expect(committedContent).not.toContain("<<<<<<<");
  });

  it("P0-2: rejects L1 silent resolution when integrator ran `git merge --abort` (never merges unmerged branch or corrupts main)", async () => {
    const { dataDir, repoDir } = createRepoEnv();
    const { engine, worktrees, mergeQueue, projectId } = createBareQueue(dataDir);

    const routed = engine.routeBatch(projectId, [
      { kind: "accept", triggerId: "t2", title: "Feature B", mandate: "Edit shared.ts" },
    ]);
    const ticketId = routed[0]!.ticketId!;
    const wt = await worktrees.createWorktree({
      projectRoot: repoDir,
      ticketId,
      slug: "feat-b",
      targetBranch: "main",
    });

    fs.writeFileSync(path.join(repoDir, "src", "shared.ts"), "export const val = 'main-change';\n", "utf8");
    git(repoDir, ["add", "."]);
    git(repoDir, ["commit", "-q", "-m", "main change"]);

    fs.writeFileSync(path.join(wt.worktreePath, "src", "shared.ts"), "export const val = 'branch-change';\n", "utf8");
    git(wt.worktreePath, ["add", "."]);
    git(wt.worktreePath, ["commit", "-q", "-m", "branch change"]);

    engine.assignWorkspace(ticketId, {
      workspaceMode: "isolated_worktree",
      worktreePath: wt.worktreePath,
      branchName: wt.branchName,
      baseGitRef: wt.baseCommitSha,
      targetBranch: "main",
    });

    const item = await mergeQueue.processTicketMerge(ticketId, {
      projectRoot: repoDir,
      engineType: "web",
      runIntegrator: async ({ worktreePath }) => {
        // Rogue L1 integrator runs `git merge --abort` and exits without calling MCP tool
        git(worktreePath, ["merge", "--abort"]);
        return { resolved: false, exitedWithoutToolCall: true };
      },
    });

    expect(item.status).toBe("needs_human");
    // Main repo MUST remain completely clean (no MERGE_HEAD, no conflict markers!)
    expect(git(repoDir, ["status", "--porcelain"])).toBe("");
    expect(fs.readFileSync(path.join(repoDir, "src", "shared.ts"), "utf8")).toBe(
      "export const val = 'main-change';\n",
    );
  });

  it("P0-3: requireApproval sets ticket.status='merge_blocked' so the emitted approval decision_card is NOT immediately superseded", async () => {
    const { dataDir, repoDir } = createRepoEnv();
    const server = await buildServer(
      loadServerConfig({
        ...process.env,
        STUDIO_DATA_DIR: dataDir,
        STUDIO_HOST: "127.0.0.1",
        STUDIO_PORT: "0",
        STUDIO_ADMIN_USERNAME: "admin",
        STUDIO_ADMIN_PASSWORD: "test-password-123",
        STUDIO_TOKEN_SECRET: "p03-test-secret-0123456789abcdef",
      }),
      { runtimeDriver: new FakeAcpDriver() },
    );
    cleanups.push(() => server.close());

    const now = Date.now();
    const projectId = "proj-p03";
    server.db
      .prepare(
        `INSERT INTO projects (id, slug, name, description, engine_type, priority, status, default_workspace_mode, base_branch, git_remote, artifact_retention_days, settings_json, created_at, updated_at)
         VALUES (?, 'proj-p03', 'ProjP03', '', 'web', 50, 'active', 'git_worktree', 'main', 'origin', 30, '{}', ?, ?)`,
      )
      .run(projectId, now, now);
    server.db
      .prepare(
        `INSERT INTO project_dispatch_threads (project_id, orca_environment, orca_repo_path, status, created_at, updated_at)
         VALUES (?, 'local', ?, 'working', ?, ?)`,
      )
      .run(projectId, repoDir, now, now);

    const routed = server.schedulingOrchestrator.engine.routeBatch(projectId, [
      { kind: "accept", triggerId: "t3", title: "Require Approval Feature", mandate: "Add ok.ts" },
    ]);
    const ticketId = routed[0]!.ticketId!;
    const wt = await server.schedulingOrchestrator.worktrees.createWorktree({
      projectRoot: repoDir,
      ticketId,
      slug: "req-approval",
      targetBranch: "main",
    });
    fs.writeFileSync(path.join(wt.worktreePath, "src", "ok.ts"), "export const ok = 1;\n", "utf8");
    git(wt.worktreePath, ["add", "."]);
    git(wt.worktreePath, ["commit", "-q", "-m", "feat: ok"]);

    server.schedulingOrchestrator.engine.assignWorkspace(ticketId, {
      workspaceMode: "isolated_worktree",
      worktreePath: wt.worktreePath,
      branchName: wt.branchName,
      baseGitRef: wt.baseCommitSha,
      targetBranch: "main",
    });
    server.schedulingOrchestrator.mergeQueue.enqueueMerge(ticketId, { requireApproval: true });

    const item = await server.schedulingOrchestrator.mergeQueue.processTicketMerge(ticketId, {
      projectRoot: repoDir,
      engineType: "web",
    });
    expect(item.status).toBe("needs_human");
    expect(item.escalationReason).toBe("producer_approval_required");

    // Ticket MUST be merge_blocked (NOT stuck in 'merging') so finalizeMergeOutcome's decision card survives!
    const ticketAfter = server.schedulingOrchestrator.engine.getTicket(ticketId)!;
    expect(ticketAfter.status).toBe("merge_blocked");

    await (server.schedulingOrchestrator as unknown as {
      finalizeMergeOutcome: (pid: string, tid: string, res: typeof item) => Promise<void>;
    }).finalizeMergeOutcome(projectId, ticketId, item);

    const pendingCards = server.db
      .prepare(
        `SELECT id, status FROM dispatch_messages
         WHERE project_id = ? AND kind = 'decision_card' AND status = 'pending_decision'`,
      )
      .all(projectId) as Array<{ id: string; status: string }>;
    expect(pendingCards.length).toBe(1);
  });

  it("P0-4: resolveDecision honors discard_merge even with freeText AND honors resolve_with_guidance button label without freeText", async () => {
    const { dataDir, repoDir } = createRepoEnv();
    const server = await buildServer(
      loadServerConfig({
        ...process.env,
        STUDIO_DATA_DIR: dataDir,
        STUDIO_HOST: "127.0.0.1",
        STUDIO_PORT: "0",
        STUDIO_ADMIN_USERNAME: "admin",
        STUDIO_ADMIN_PASSWORD: "test-password-123",
        STUDIO_TOKEN_SECRET: "p04-test-secret-0123456789abcdef",
      }),
      { runtimeDriver: new FakeAcpDriver() },
    );
    cleanups.push(() => server.close());

    const now = Date.now();
    const projectId = "proj-p04";
    server.db
      .prepare(
        `INSERT INTO projects (id, slug, name, description, engine_type, priority, status, default_workspace_mode, base_branch, git_remote, artifact_retention_days, settings_json, created_at, updated_at)
         VALUES (?, 'proj-p04', 'ProjP04', '', 'web', 50, 'active', 'git_worktree', 'main', 'origin', 30, '{}', ?, ?)`,
      )
      .run(projectId, now, now);
    server.db
      .prepare(
        `INSERT INTO project_dispatch_threads (project_id, orca_environment, orca_repo_path, status, created_at, updated_at)
         VALUES (?, 'local', ?, 'needs_you', ?, ?)`,
      )
      .run(projectId, repoDir, now, now);

    const options = [
      { id: "resolve_with_guidance", label: "按补充指引唤醒继续解决并自动合入" },
      { id: "approve_merge", label: "升档重试自动合入主干并清理 Worktree" },
      { id: "discard_merge", label: "废弃该工单分支并删除 Worktree" },
    ];

    // Case A: Click Discard label WITH a custom note -> MUST discard, NOT reopen!
    const routedA = server.schedulingOrchestrator.engine.routeBatch(projectId, [
      { kind: "accept", triggerId: "t4a", title: "Discard With Note", mandate: "A" },
    ]);
    const tidA = routedA[0]!.ticketId!;
    server.db
      .prepare("UPDATE scheduling_tickets SET status = 'merge_blocked', updated_at = ? WHERE id = ?")
      .run(now, tidA);
    server.db
      .prepare(
        `INSERT INTO scheduling_merge_queue (id, project_id, ticket_id, status, tier, merge_strategy, require_approval, created_at, updated_at)
         VALUES ('mq-p04a', ?, ?, 'needs_human', 'L2', 'no_ff', 0, ?, ?)`,
      )
      .run(projectId, tidA, now, now);
    server.db
      .prepare(
        `INSERT INTO dispatch_messages (id, project_id, role, kind, content_md, payload_json, status, created_at)
         VALUES ('msg-p04a', ?, 'dispatcher', 'decision_card', 'Conflict', ?, 'pending_decision', ?)`,
      )
      .run(projectId, JSON.stringify({ ticketId: tidA, mergeQueueDecision: true, options }), now);

    await server.schedulingOrchestrator.resolveDecision(projectId, "msg-p04a", {
      choice: "废弃该工单分支并删除 Worktree",
      freeText: "已经手动合入了，直接废弃分支",
    });

    expect(server.schedulingOrchestrator.engine.getTicket(tidA)!.status).toBe("stopped");
    const mqA = server.db
      .prepare("SELECT status FROM scheduling_merge_queue WHERE ticket_id = ?")
      .get(tidA) as { status: string };
    expect(mqA.status).toBe("discarded");

    // Case B: Click Guidance label WITHOUT freeText -> MUST reopen worker ('queued'), NOT call approveTicketMerge!
    const routedB = server.schedulingOrchestrator.engine.routeBatch(projectId, [
      { kind: "accept", triggerId: "t4b", title: "Guidance No Note", mandate: "B" },
    ]);
    const tidB = routedB[0]!.ticketId!;
    server.schedulingOrchestrator.effects.pause();
    server.db
      .prepare("UPDATE scheduling_tickets SET status = 'merge_blocked', updated_at = ? WHERE id = ?")
      .run(now, tidB);
    server.db
      .prepare(
        `INSERT INTO scheduling_merge_queue (id, project_id, ticket_id, status, tier, merge_strategy, require_approval, created_at, updated_at)
         VALUES ('mq-p04b', ?, ?, 'needs_human', 'L2', 'no_ff', 0, ?, ?)`,
      )
      .run(projectId, tidB, now, now);
    server.db
      .prepare(
        `INSERT INTO dispatch_messages (id, project_id, role, kind, content_md, payload_json, status, created_at)
         VALUES ('msg-p04b', ?, 'dispatcher', 'decision_card', 'Conflict', ?, 'pending_decision', ?)`,
      )
      .run(projectId, JSON.stringify({ ticketId: tidB, mergeQueueDecision: true, options }), now);

    await server.schedulingOrchestrator.resolveDecision(projectId, "msg-p04b", {
      choice: "按补充指引唤醒继续解决并自动合入",
    });

    expect(server.schedulingOrchestrator.engine.getTicket(tidB)!.status).toBe("queued");
  });

  it("P0-5: approveTicketMerge catches EffectLaterError (busy main) and schedules retryable merge_ticket effect instead of throwing HTTP 500 deadlock", async () => {
    const { dataDir, repoDir } = createRepoEnv();
    const server = await buildServer(
      loadServerConfig({
        ...process.env,
        STUDIO_DATA_DIR: dataDir,
        STUDIO_HOST: "127.0.0.1",
        STUDIO_PORT: "0",
        STUDIO_ADMIN_USERNAME: "admin",
        STUDIO_ADMIN_PASSWORD: "test-password-123",
        STUDIO_TOKEN_SECRET: "p05-test-secret-0123456789abcdef",
      }),
      { runtimeDriver: new FakeAcpDriver() },
    );
    cleanups.push(() => server.close());

    const now = Date.now();
    const projectId = "proj-p05";
    server.db
      .prepare(
        `INSERT INTO projects (id, slug, name, description, engine_type, priority, status, default_workspace_mode, base_branch, git_remote, artifact_retention_days, settings_json, created_at, updated_at)
         VALUES (?, 'proj-p05', 'ProjP05', '', 'web', 50, 'active', 'git_worktree', 'main', 'origin', 30, '{}', ?, ?)`,
      )
      .run(projectId, now, now);
    server.db
      .prepare(
        `INSERT INTO project_dispatch_threads (project_id, orca_environment, orca_repo_path, status, created_at, updated_at)
         VALUES (?, 'local', ?, 'needs_you', ?, ?)`,
      )
      .run(projectId, repoDir, now, now);

    const routed = server.schedulingOrchestrator.engine.routeBatch(projectId, [
      { kind: "accept", triggerId: "t5", title: "Deferred Approve Merge", mandate: "Add deferred.ts" },
    ]);
    const ticketId = routed[0]!.ticketId!;
    const wt = await server.schedulingOrchestrator.worktrees.createWorktree({
      projectRoot: repoDir,
      ticketId,
      slug: "deferred-merge",
      targetBranch: "main",
    });
    fs.writeFileSync(path.join(wt.worktreePath, "src", "deferred.ts"), "export const d = 1;\n", "utf8");
    git(wt.worktreePath, ["add", "."]);
    git(wt.worktreePath, ["commit", "-q", "-m", "feat: deferred"]);

    server.schedulingOrchestrator.engine.assignWorkspace(ticketId, {
      workspaceMode: "isolated_worktree",
      worktreePath: wt.worktreePath,
      branchName: wt.branchName,
      baseGitRef: wt.baseCommitSha,
      targetBranch: "main",
    });
    server.db
      .prepare("UPDATE scheduling_tickets SET status = 'merge_blocked', updated_at = ? WHERE id = ?")
      .run(now, ticketId);
    server.db
      .prepare(
        `INSERT INTO scheduling_merge_queue (id, project_id, ticket_id, status, tier, merge_strategy, require_approval, created_at, updated_at)
         VALUES ('mq-p05', ?, ?, 'needs_human', 'L0', 'no_ff', 1, ?, ?)`,
      )
      .run(projectId, ticketId, now, now);

    // Pause effects so we can observe the scheduled retry effect, and hold serialSharedLease on projectId!
    server.schedulingOrchestrator.effects.pause();
    (server.schedulingOrchestrator as unknown as { serialSharedLeases: Map<string, string> }).serialSharedLeases.set(
      projectId,
      "tkt-other-serial",
    );

    // Must NOT throw EffectLaterError!
    const result = await server.schedulingOrchestrator.approveTicketMerge(projectId, ticketId);
    expect(result.status).toBe("queued");
    // Ticket must be ready_to_merge (not permanently stuck in 'merging') and have a retry effect!
    expect(server.schedulingOrchestrator.engine.getTicket(ticketId)!.status).toBe("ready_to_merge");
    const retryEffect = server.db
      .prepare("SELECT kind, effect_key FROM scheduling_effects WHERE kind = 'merge_ticket' AND effect_key = ?")
      .get(ticketId) as { kind: string; effect_key: string } | undefined;
    expect(retryEffect).toBeDefined();
  });
});

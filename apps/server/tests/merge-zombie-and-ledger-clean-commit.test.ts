import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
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

describe("Merge zombie cleanup on stopTicket & clean commit when only STATE_DIGEST.md is dirty (TDD)", () => {
  const cleanups: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()!();
    }
  });

  function createGitRepo(): { tmpRoot: string; dataDir: string; repoDir: string } {
    fs.mkdirSync(TEMP_BASE, { recursive: true });
    const tmpRoot = fs.mkdtempSync(path.join(TEMP_BASE, "gs-merge-b1b2-"));
    const dataDir = path.join(tmpRoot, "data");
    const repoDir = path.join(tmpRoot, "repo");
    fs.mkdirSync(path.join(repoDir, "docs", "_ledger"), { recursive: true });
    git(repoDir, ["init", "-q", "-b", "main"]);
    git(repoDir, ["config", "user.email", "test@gamestudio.local"]);
    git(repoDir, ["config", "user.name", "Test"]);
    fs.writeFileSync(path.join(repoDir, "README.md"), "# Test Repo\n", "utf8");
    fs.writeFileSync(
      path.join(repoDir, "docs", "_ledger", "STATE_DIGEST.md"),
      "# Initial Digest\n",
      "utf8",
    );
    git(repoDir, ["add", "."]);
    git(repoDir, ["commit", "-q", "-m", "init"]);

    cleanups.push(() => {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    });
    return { tmpRoot, dataDir, repoDir };
  }

  it("B1: stopTicket() closes pending merge_queue row and supersedes pending merge decision cards", async () => {
    const { dataDir, repoDir } = createGitRepo();
    const config = loadServerConfig({
      ...process.env,
      STUDIO_DATA_DIR: dataDir,
      STUDIO_HOST: "127.0.0.1",
      STUDIO_PORT: "0",
      STUDIO_ADMIN_USERNAME: "admin",
      STUDIO_ADMIN_PASSWORD: "test-password-123",
      STUDIO_TOKEN_SECRET: "b1-test-secret-0123456789abcdef",
    });
    const driver = new FakeAcpDriver();
    const server = await buildServer(config, { runtimeDriver: driver });
    cleanups.push(() => server.close());

    const now = Date.now();
    const projectId = "proj-b1-stop";
    server.db
      .prepare(
        `INSERT INTO projects (id, slug, name, description, engine_type, priority, status, default_workspace_mode, base_branch, git_remote, artifact_retention_days, settings_json, created_at, updated_at)
         VALUES (?, 'stop-cleanup-game', 'StopCleanupGame', 'test', 'web', 50, 'active', 'git_worktree', 'main', 'origin', 30, '{}', ?, ?)`,
      )
      .run(projectId, now, now);
    server.db
      .prepare(
        `INSERT OR REPLACE INTO project_dispatch_threads
         (project_id, orca_environment, orca_repo_path, status, created_at, updated_at)
         VALUES (?, 'local', ?, 'needs_you', ?, ?)`,
      )
      .run(projectId, repoDir, now, now);

    const routed = server.schedulingOrchestrator.engine.routeBatch(projectId, [
      {
        kind: "accept",
        triggerId: "trg-stop-1",
        title: "Blocked Merge Ticket",
        mandate: "Do feature work",
      },
    ]);
    const ticketId = routed[0]!.ticketId!;
    server.db
      .prepare("UPDATE scheduling_tickets SET status = 'merge_blocked', updated_at = ? WHERE id = ?")
      .run(now, ticketId);
    server.db
      .prepare(
        `INSERT INTO scheduling_merge_queue
          (id, project_id, ticket_id, status, tier, merge_strategy, require_approval, last_error, created_at, updated_at)
         VALUES ('mq-stop-1', ?, ?, 'needs_human', 'L2', 'no_ff', 0, 'blocked conflict', ?, ?)`,
      )
      .run(projectId, ticketId, now, now);
    server.db
      .prepare(
        `INSERT INTO dispatch_messages
          (id, project_id, role, kind, content_md, payload_json, status, created_at)
         VALUES ('msg-dec-stop-1', ?, 'dispatcher', 'decision_card', 'Merge blocked', ?, 'pending_decision', ?)`,
      )
      .run(
        projectId,
        JSON.stringify({ ticketId, mergeQueueDecision: true }),
        now,
      );

    await server.schedulingOrchestrator.stopTicket(projectId, ticketId);

    const ticketAfter = server.schedulingOrchestrator.engine.getTicket(ticketId)!;
    expect(ticketAfter.status).toBe("stopped");

    const mqAfter = server.db
      .prepare("SELECT status, last_error FROM scheduling_merge_queue WHERE ticket_id = ?")
      .get(ticketId) as { status: string; last_error: string | null };
    expect(mqAfter.status).toBe("discarded");
    expect(mqAfter.last_error).toBeNull();

    const decAfter = server.db
      .prepare("SELECT status FROM dispatch_messages WHERE id = 'msg-dec-stop-1'")
      .get() as { status: string };
    expect(decAfter.status).toBe("superseded");
  });

  it("B2: performs a real git merge commit on main when only runtime STATE_DIGEST.md is modified, preserving live digest content", async () => {
    const { dataDir, repoDir } = createGitRepo();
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
    const projectId = "proj-b2";
    db.prepare(
      `INSERT INTO projects (id, slug, name, description, engine_type, priority, status, default_workspace_mode, base_branch, git_remote, artifact_retention_days, settings_json, created_at, updated_at)
       VALUES (?, 'proj-b2', 'ProjB2', '', 'web', 50, 'active', 'git_worktree', 'main', 'origin', 30, '{}', ?, ?)`,
    ).run(projectId, now, now);

    const headBefore = git(repoDir, ["rev-parse", "HEAD"]);
    const created = engine.routeBatch(projectId, [
      {
        kind: "accept",
        triggerId: "trg-b2-1",
        title: "Add clean feature while STATE_DIGEST is dirty",
        mandate: "Add src/feature.ts",
      },
    ]);
    const ticketId = created[0]!.ticketId!;

    const wt = await worktrees.createWorktree({
      projectRoot: repoDir,
      ticketId,
      slug: "clean-feature",
      targetBranch: "main",
    });
    fs.mkdirSync(path.join(wt.worktreePath, "src"), { recursive: true });
    fs.writeFileSync(path.join(wt.worktreePath, "src", "feature.ts"), "export const ok = 42;\n", "utf8");
    git(wt.worktreePath, ["add", "."]);
    git(wt.worktreePath, ["commit", "-q", "-m", "feat: add feature.ts"]);

    engine.assignWorkspace(ticketId, {
      workspaceMode: "isolated_worktree",
      worktreePath: wt.worktreePath,
      branchName: wt.branchName,
      baseGitRef: wt.baseCommitSha,
      targetBranch: "main",
    });

    // Simulate runtime background STATE_DIGEST.md refresh dirtying main
    const liveDigest = "# Live Runtime Digest\n- 1 worker running\n";
    fs.writeFileSync(path.join(repoDir, "docs", "_ledger", "STATE_DIGEST.md"), liveDigest, "utf8");

    const item = await mergeQueue.processTicketMerge(ticketId, {
      projectRoot: repoDir,
      engineType: "web",
    });

    expect(item.status).toBe("merged");
    const headAfter = git(repoDir, ["rev-parse", "HEAD"]);
    // Must be a REAL git commit on main (HEAD advanced), NOT a dirty-main uncommitted file dump!
    expect(headAfter).not.toBe(headBefore);
    expect(item.mergedCommitSha).toBe(headAfter);

    // src/feature.ts must be cleanly committed in main HEAD, NOT untracked/dirty!
    const porcelain = git(repoDir, ["status", "--porcelain"]);
    expect(porcelain).not.toContain("src/feature.ts");
    expect(fs.readFileSync(path.join(repoDir, "src", "feature.ts"), "utf8")).toContain("ok = 42");
    // Live STATE_DIGEST.md content must still be preserved on disk!
    expect(fs.readFileSync(path.join(repoDir, "docs", "_ledger", "STATE_DIGEST.md"), "utf8")).toBe(
      liveDigest,
    );
  });

  it("B2 safety: preserves dirty non-ledger edits without git checkout when main has real user modifications", async () => {
    const { dataDir, repoDir } = createGitRepo();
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
    const projectId = "proj-b2-safe";
    db.prepare(
      `INSERT INTO projects (id, slug, name, description, engine_type, priority, status, default_workspace_mode, base_branch, git_remote, artifact_retention_days, settings_json, created_at, updated_at)
       VALUES (?, 'proj-b2-safe', 'ProjB2Safe', '', 'web', 50, 'active', 'git_worktree', 'main', 'origin', 30, '{}', ?, ?)`,
    ).run(projectId, now, now);

    const created = engine.routeBatch(projectId, [
      {
        kind: "accept",
        triggerId: "trg-b2-safe",
        title: "Disjoint feature on dirty README",
        mandate: "Add src/safe.ts",
      },
    ]);
    const ticketId = created[0]!.ticketId!;
    const wt = await worktrees.createWorktree({
      projectRoot: repoDir,
      ticketId,
      slug: "safe-feature",
      targetBranch: "main",
    });
    fs.mkdirSync(path.join(wt.worktreePath, "src"), { recursive: true });
    fs.writeFileSync(path.join(wt.worktreePath, "src", "safe.ts"), "export const safe = 1;\n", "utf8");
    git(wt.worktreePath, ["add", "."]);
    git(wt.worktreePath, ["commit", "-q", "-m", "feat: add safe.ts"]);
    engine.assignWorkspace(ticketId, {
      workspaceMode: "isolated_worktree",
      worktreePath: wt.worktreePath,
      branchName: wt.branchName,
      baseGitRef: wt.baseCommitSha,
      targetBranch: "main",
    });

    // Real user uncommitted edit on README.md alongside STATE_DIGEST.md
    const userReadme = "# User Uncommitted Work\n";
    fs.writeFileSync(path.join(repoDir, "README.md"), userReadme, "utf8");
    fs.writeFileSync(path.join(repoDir, "docs", "_ledger", "STATE_DIGEST.md"), "# Digest\n", "utf8");

    const item = await mergeQueue.processTicketMerge(ticketId, {
      projectRoot: repoDir,
      engineType: "web",
    });
    expect(item.status).toBe("merged");
    expect(fs.readFileSync(path.join(repoDir, "README.md"), "utf8")).toBe(userReadme);
    expect(fs.readFileSync(path.join(repoDir, "src", "safe.ts"), "utf8")).toContain("safe = 1");
  });
});

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDatabase, runMigrations } from "../src/db/database.js";
import { EffectsQueue } from "../src/scheduling/effects-queue.js";
import { WorkerSlots } from "../src/scheduling/worker-slots.js";
import { SchedulingEngine } from "../src/scheduling/scheduling-engine.js";
import { WorktreeManager } from "../src/scheduling/worktree-manager.js";
import { MergeQueueService } from "../src/scheduling/merge-queue-service.js";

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

describe("Project-Local Worktree Manager & 3-Tier Merge Queue (TDD)", () => {
  let tmpRoot: string;
  let repoDir: string;
  let dataDir: string;
  let db: ReturnType<typeof openDatabase>;
  let queue: EffectsQueue;
  let slots: WorkerSlots;
  let engine: SchedulingEngine;
  let worktrees: WorktreeManager;
  let mergeQueue: MergeQueueService;
  const projectId = "proj-wt-test";

  beforeEach(() => {
    fs.mkdirSync(TEMP_BASE, { recursive: true });
    tmpRoot = fs.mkdtempSync(path.join(TEMP_BASE, "gs-wt-tests-"));
    repoDir = path.join(tmpRoot, "repo");
    dataDir = path.join(tmpRoot, "data");
    fs.mkdirSync(repoDir, { recursive: true });

    git(repoDir, ["init", "-q", "-b", "main"]);
    git(repoDir, ["config", "user.email", "test@gamestudio.local"]);
    git(repoDir, ["config", "user.name", "GameStudio Test"]);
    fs.writeFileSync(path.join(repoDir, ".gitignore"), "node_modules/\n", "utf8");
    fs.writeFileSync(path.join(repoDir, "README.md"), "# Test Game\n", "utf8");
    fs.mkdirSync(path.join(repoDir, ".gamestudio"), { recursive: true });
    fs.writeFileSync(
      path.join(repoDir, ".gamestudio", "gate.json"),
      JSON.stringify({
        commands: [{ name: "check-file", command: "node -e 'process.exit(0)'" }],
      }),
      "utf8",
    );
    git(repoDir, ["add", "."]);
    git(repoDir, ["commit", "-q", "-m", "initial commit"]);

    db = openDatabase(dataDir);
    runMigrations(db);
    const now = Date.now();
    db.prepare(
      `INSERT INTO projects (id, slug, name, engine_type, priority, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run(projectId, "wt-project", "WT Project", "web", 10, now, now);

    queue = new EffectsQueue(db, { sweepIntervalMs: 60_000 });
    slots = new WorkerSlots(4);
    engine = new SchedulingEngine(db, queue, slots);
    worktrees = new WorktreeManager();
    mergeQueue = new MergeQueueService(db, engine, worktrees);
  });

  afterEach(async () => {
    await queue?.stop();
    try {
      if (db?.open) db.close();
    } catch {}
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  });

  it("places worktree inside project dir, excludes via .git/info/exclude, and keeps .gitignore & git status clean", async () => {
    const [res] = engine.routeBatch(projectId, [
      { kind: "accept", triggerId: "t1", title: "Add Audio System", mandate: "Create audio.ts" },
    ]);
    const ticketId = res!.ticketId!;

    const gitignoreBefore = fs.readFileSync(path.join(repoDir, ".gitignore"), "utf8");
    const created = await worktrees.createWorktree({
      projectRoot: repoDir,
      ticketId,
      slug: "add-audio-system",
      targetBranch: "main",
    });

    const expectedPrefix = path.join(fs.realpathSync(repoDir), ".gamestudio", "worktrees") + path.sep;
    expect(created.worktreePath.startsWith(expectedPrefix)).toBe(true);
    expect(created.branchName).toMatch(/^gs\/ticket\//);
    expect(fs.existsSync(created.worktreePath)).toBe(true);

    // .git/info/exclude contains .gamestudio/worktrees/, .gitignore unchanged, main status clean
    const excludeContent = fs.readFileSync(path.join(repoDir, ".git", "info", "exclude"), "utf8");
    expect(excludeContent).toContain(".gamestudio/worktrees/");
    expect(fs.readFileSync(path.join(repoDir, ".gitignore"), "utf8")).toBe(gitignoreBefore);
    expect(git(repoDir, ["status", "--porcelain"])).toBe("");
  });

  it("degrades dirty main tree to serial_shared without running git stash, and auto-merges non-overlapping isolated worktree without clobbering dirty main", async () => {
    fs.writeFileSync(path.join(repoDir, "README.md"), "# Modified by user\n", "utf8");
    const plan = await worktrees.planWorkspaceMode(repoDir);
    expect(plan.mode).toBe("serial_shared");
    expect(plan.isDirty).toBe(true);
    // User edit must remain intact on disk
    expect(fs.readFileSync(path.join(repoDir, "README.md"), "utf8")).toBe("# Modified by user\n");

    // Clean main, create isolated worktree, then dirty main right before merge
    git(repoDir, ["checkout", "--", "README.md"]);
    const [res] = engine.routeBatch(projectId, [
      { kind: "accept", triggerId: "t-dirty", title: "Feature X", mandate: "Add x.txt" },
    ]);
    const ticketId = res!.ticketId!;
    const wt = await worktrees.createWorktree({
      projectRoot: repoDir,
      ticketId,
      slug: "feature-x",
      targetBranch: "main",
    });
    engine.assignWorkspace(ticketId, {
      workspaceMode: "isolated_worktree",
      worktreePath: wt.worktreePath,
      branchName: wt.branchName,
      baseGitRef: wt.baseCommitSha,
      targetBranch: "main",
    });
    fs.writeFileSync(path.join(wt.worktreePath, "x.txt"), "feature x\n", "utf8");
    git(wt.worktreePath, ["add", "x.txt"]);
    git(wt.worktreePath, ["commit", "-q", "-m", "feat: add x"]);
    engine.workerReport(ticketId, { state: "ready", summary: "done" });

    // Now simulate user making uncommitted edit in main — non-overlapping worktree auto-merges cleanly!
    fs.writeFileSync(path.join(repoDir, "README.md"), "# Dirty before merge\n", "utf8");
    mergeQueue.enqueueMerge(ticketId);
    const outcome = await mergeQueue.processTicketMerge(ticketId, { projectRoot: repoDir });

    expect(outcome.status).toBe("merged");
    expect(outcome.tier).toBe("L0");
    expect(engine.getTicket(ticketId)?.status).toBe("merged");
    expect(fs.existsSync(wt.worktreePath)).toBe(false);
    expect(fs.readFileSync(path.join(repoDir, "x.txt"), "utf8")).toBe("feature x\n");
    expect(fs.readFileSync(path.join(repoDir, "README.md"), "utf8")).toBe("# Dirty before merge\n");
  });

  it("hydrates node_modules via symlink when lockfile matches HEAD, and cleans up empty dir if prepare command fails", async () => {
    const nmDir = path.join(repoDir, "node_modules");
    fs.mkdirSync(path.join(nmDir, "dummy-pkg"), { recursive: true });
    fs.writeFileSync(path.join(nmDir, "dummy-pkg", "index.js"), "module.exports = 1;\n");

    const wtOk = await worktrees.createWorktree({
      projectRoot: repoDir,
      ticketId: "tkt-hydrate1",
      slug: "hydrate-ok",
      targetBranch: "main",
    });
    const linkedNm = path.join(wtOk.worktreePath, "node_modules");
    expect(fs.lstatSync(linkedNm).isSymbolicLink()).toBe(true);
    expect(git(wtOk.worktreePath, ["status", "--porcelain"])).toBe("");
    const excludeLines = fs
      .readFileSync(path.join(repoDir, ".git", "info", "exclude"), "utf8")
      .split(/\r?\n/)
      .map((l) => l.trim());
    expect(excludeLines).toContain("/node_modules");
    git(wtOk.worktreePath, ["add", "-A"]);
    expect(git(wtOk.worktreePath, ["diff", "--cached", "--name-only"])).toBe("");

    // Prepare hook failure cleans up empty worktree and branch
    fs.writeFileSync(
      path.join(repoDir, ".gamestudio", "worktree-prepare.json"),
      JSON.stringify({ commands: [{ command: "node -e 'process.exit(2)'" }] }),
      "utf8",
    );
    await expect(
      worktrees.createWorktree({
        projectRoot: repoDir,
        ticketId: "tkt-prepfail",
        slug: "prep-fail",
        targetBranch: "main",
      }),
    ).rejects.toThrow(/prepare/i);

    const leakedPath = path.join(fs.realpathSync(repoDir), ".gamestudio", "worktrees");
    const entries = fs.readdirSync(leakedPath);
    expect(entries.some((e) => e.includes("prepfail") || e.includes("prep-fail"))).toBe(false);
    const branches = git(repoDir, ["branch", "--list", "*prep*"]);
    expect(branches).toBe("");
  });

  it("serially merges two non-conflicting concurrent worktrees at L0 (--no-ff) and auto-deletes worktrees & branches", async () => {
    const [r1, r2] = engine.routeBatch(projectId, [
      { kind: "accept", triggerId: "t1", title: "Add Alpha", mandate: "Add alpha.ts" },
      { kind: "accept", triggerId: "t2", title: "Add Beta", mandate: "Add beta.ts" },
    ]);
    const id1 = r1!.ticketId!;
    const id2 = r2!.ticketId!;

    const wt1 = await worktrees.createWorktree({ projectRoot: repoDir, ticketId: id1, slug: "alpha" });
    const wt2 = await worktrees.createWorktree({ projectRoot: repoDir, ticketId: id2, slug: "beta" });

    engine.assignWorkspace(id1, {
      worktreePath: wt1.worktreePath,
      branchName: wt1.branchName,
      baseGitRef: wt1.baseCommitSha,
      targetBranch: "main",
    });
    engine.assignWorkspace(id2, {
      worktreePath: wt2.worktreePath,
      branchName: wt2.branchName,
      baseGitRef: wt2.baseCommitSha,
      targetBranch: "main",
    });

    fs.writeFileSync(path.join(wt1.worktreePath, "alpha.ts"), "export const a = 1;\n");
    git(wt1.worktreePath, ["add", "alpha.ts"]);
    git(wt1.worktreePath, ["commit", "-q", "-m", "feat: alpha"]);

    fs.writeFileSync(path.join(wt2.worktreePath, "beta.ts"), "export const b = 2;\n");
    git(wt2.worktreePath, ["add", "beta.ts"]);
    git(wt2.worktreePath, ["commit", "-q", "-m", "feat: beta"]);

    engine.workerReport(id1, { state: "ready", summary: "alpha ready" });
    engine.workerReport(id2, { state: "ready", summary: "beta ready" });

    mergeQueue.enqueueMerge(id1);
    mergeQueue.enqueueMerge(id2);

    const [m1, m2] = await Promise.all([
      mergeQueue.processTicketMerge(id1, { projectRoot: repoDir }),
      mergeQueue.processTicketMerge(id2, { projectRoot: repoDir }),
    ]);

    expect(m1.status).toBe("merged");
    expect(m2.status).toBe("merged");
    expect(fs.existsSync(path.join(repoDir, "alpha.ts"))).toBe(true);
    expect(fs.existsSync(path.join(repoDir, "beta.ts"))).toBe(true);
    expect(fs.existsSync(wt1.worktreePath)).toBe(false);
    expect(fs.existsSync(wt2.worktreePath)).toBe(false);
    expect(git(repoDir, ["branch", "--list", "gs/ticket/*"])).toBe("");
    expect(engine.getTicket(id1)?.status).toBe("merged");
    expect(engine.getTicket(id2)?.status).toBe("merged");
  });

  it("supports requireApproval toggle at L0 before committing merge", async () => {
    const [r1] = engine.routeBatch(projectId, [
      { kind: "accept", triggerId: "t-app", title: "Config tweak", mandate: "Add cfg.txt" },
    ]);
    const id1 = r1!.ticketId!;
    const wt = await worktrees.createWorktree({ projectRoot: repoDir, ticketId: id1, slug: "cfg" });
    engine.assignWorkspace(id1, {
      worktreePath: wt.worktreePath,
      branchName: wt.branchName,
      baseGitRef: wt.baseCommitSha,
      targetBranch: "main",
    });
    fs.writeFileSync(path.join(wt.worktreePath, "cfg.txt"), "ok\n");
    git(wt.worktreePath, ["add", "cfg.txt"]);
    git(wt.worktreePath, ["commit", "-q", "-m", "chore: cfg"]);
    engine.workerReport(id1, { state: "ready", summary: "done" });

    mergeQueue.enqueueMerge(id1, { requireApproval: true });
    const paused = await mergeQueue.processTicketMerge(id1, { projectRoot: repoDir });
    expect(paused.status).toBe("needs_human");
    expect(fs.existsSync(path.join(repoDir, "cfg.txt"))).toBe(false);
    expect(fs.existsSync(wt.worktreePath)).toBe(true);

    const approved = await mergeQueue.approveMerge(id1, { projectRoot: repoDir });
    expect(approved.status).toBe("merged");
    expect(fs.existsSync(path.join(repoDir, "cfg.txt"))).toBe(true);
    expect(fs.existsSync(wt.worktreePath)).toBe(false);
  });

  it("escalates conflicting branches to L1 Integrator, merges on resolution, and retains worktree on L2 failure or discard", async () => {
    // Seed shared conflict file
    fs.writeFileSync(path.join(repoDir, "shared.txt"), "line1=base\n");
    git(repoDir, ["add", "shared.txt"]);
    git(repoDir, ["commit", "-q", "-m", "add shared.txt"]);

    const [r1, r2, r3] = engine.routeBatch(projectId, [
      { kind: "accept", triggerId: "c1", title: "Ticket 1", mandate: "Set line1=one" },
      { kind: "accept", triggerId: "c2", title: "Ticket 2", mandate: "Set line1=two" },
      { kind: "accept", triggerId: "c3", title: "Ticket 3", mandate: "Edit constraints" },
    ]);
    const id1 = r1!.ticketId!;
    const id2 = r2!.ticketId!;
    const id3 = r3!.ticketId!;

    const wt1 = await worktrees.createWorktree({ projectRoot: repoDir, ticketId: id1, slug: "t1" });
    const wt2 = await worktrees.createWorktree({ projectRoot: repoDir, ticketId: id2, slug: "t2" });
    const wt3 = await worktrees.createWorktree({ projectRoot: repoDir, ticketId: id3, slug: "t3" });

    for (const [id, wt, content] of [
      [id1, wt1, "line1=one\n"],
      [id2, wt2, "line1=two\n"],
    ] as const) {
      engine.assignWorkspace(id, {
        worktreePath: wt.worktreePath,
        branchName: wt.branchName,
        baseGitRef: wt.baseCommitSha,
        targetBranch: "main",
      });
      fs.writeFileSync(path.join(wt.worktreePath, "shared.txt"), content);
      git(wt.worktreePath, ["add", "shared.txt"]);
      git(wt.worktreePath, ["commit", "-q", "-m", `edit shared in ${id}`]);
      engine.workerReport(id, { state: "ready", summary: "done" });
    }

    // Ticket 1 merges cleanly
    mergeQueue.enqueueMerge(id1);
    const m1 = await mergeQueue.processTicketMerge(id1, { projectRoot: repoDir });
    expect(m1.status).toBe("merged");

    // Ticket 2 conflicts -> L1 Integrator resolves it cleanly!
    mergeQueue.enqueueMerge(id2);
    let integratorCalled = false;
    const m2 = await mergeQueue.processTicketMerge(id2, {
      projectRoot: repoDir,
      runIntegrator: async (ctx) => {
        integratorCalled = true;
        expect(ctx.conflictingFiles).toContain("shared.txt");
        fs.writeFileSync(path.join(ctx.worktreePath, "shared.txt"), "line1=one+two\n");
        git(ctx.worktreePath, ["add", "shared.txt"]);
        git(ctx.worktreePath, ["commit", "--no-edit", "-q"]);
        return { resolved: true, summary: "Combined both edits" };
      },
    });
    expect(integratorCalled).toBe(true);
    expect(m2.status).toBe("merged");
    expect(fs.readFileSync(path.join(repoDir, "shared.txt"), "utf8")).toBe("line1=one+two\n");
    expect(fs.existsSync(wt2.worktreePath)).toBe(false);

    // Ticket 3 conflicts on docs/_ledger/CONSTRAINTS.md -> skips L1 and goes straight to L2!
    fs.mkdirSync(path.join(repoDir, "docs", "_ledger"), { recursive: true });
    fs.writeFileSync(path.join(repoDir, "docs", "_ledger", "CONSTRAINTS.md"), "rule: main\n");
    git(repoDir, ["add", "docs/_ledger/CONSTRAINTS.md"]);
    git(repoDir, ["commit", "-q", "-m", "main constraints"]);

    engine.assignWorkspace(id3, {
      worktreePath: wt3.worktreePath,
      branchName: wt3.branchName,
      baseGitRef: wt3.baseCommitSha,
      targetBranch: "main",
    });
    fs.mkdirSync(path.join(wt3.worktreePath, "docs", "_ledger"), { recursive: true });
    fs.writeFileSync(path.join(wt3.worktreePath, "docs", "_ledger", "CONSTRAINTS.md"), "rule: worker\n");
    git(wt3.worktreePath, ["add", "docs/_ledger/CONSTRAINTS.md"]);
    git(wt3.worktreePath, ["commit", "-q", "-m", "worker constraints"]);
    engine.workerReport(id3, { state: "ready", summary: "done" });

    mergeQueue.enqueueMerge(id3);
    let l1RanForConstraint = false;
    const m3 = await mergeQueue.processTicketMerge(id3, {
      projectRoot: repoDir,
      runIntegrator: async () => {
        l1RanForConstraint = true;
        return { resolved: true };
      },
    });
    expect(l1RanForConstraint).toBe(false);
    expect(m3.status).toBe("needs_human");
    expect(m3.tier).toBe("L2");
    expect(fs.existsSync(wt3.worktreePath)).toBe(true);

    // Explicit discard deletes worktree and branch
    await mergeQueue.discardMerge(id3, { projectRoot: repoDir });
    expect(fs.existsSync(wt3.worktreePath)).toBe(false);
    expect(engine.getTicket(id3)?.status).toBe("stopped");
  });

  it("startup orphan GC cleans merged/discarded worktree dirs while preserving failed/retained and unknown dirs", async () => {
    const wtRoot = path.join(fs.realpathSync(repoDir), ".gamestudio", "worktrees");
    fs.mkdirSync(wtRoot, { recursive: true });

    const [rMerged, rFailed] = engine.routeBatch(projectId, [
      { kind: "accept", triggerId: "m1", title: "Merged Leftover", mandate: "Done" },
      { kind: "accept", triggerId: "f1", title: "Failed Keep", mandate: "Failed" },
    ]);
    const idMerged = rMerged!.ticketId!;
    const idFailed = rFailed!.ticketId!;

    const wtMerged = await worktrees.createWorktree({ projectRoot: repoDir, ticketId: idMerged, slug: "leftover" });
    const wtFailed = await worktrees.createWorktree({ projectRoot: repoDir, ticketId: idFailed, slug: "failedkeep" });
    const unknownDir = path.join(wtRoot, "manual-user-folder");
    fs.mkdirSync(unknownDir, { recursive: true });

    engine.assignWorkspace(idMerged, {
      worktreePath: wtMerged.worktreePath,
      branchName: wtMerged.branchName,
      baseGitRef: wtMerged.baseCommitSha,
      targetBranch: "main",
    });
    engine.assignWorkspace(idFailed, {
      worktreePath: wtFailed.worktreePath,
      branchName: wtFailed.branchName,
      baseGitRef: wtFailed.baseCommitSha,
      targetBranch: "main",
    });

    engine.workerReport(idMerged, { state: "ready", summary: "ok" });
    // Directly mark merged WITHOUT running cleanup (simulating process kill before cleanup)
    engine.markTicketMerged(idMerged, "deadbeef");
    engine.workerReport(idFailed, { state: "failed", summary: "compile failed" });

    const gc = await worktrees.reconcileOrphanWorktrees({
      projectRoot: repoDir,
      tickets: engine.listTickets(projectId),
    });

    expect(gc.removedPaths).toContain(wtMerged.worktreePath);
    expect(fs.existsSync(wtMerged.worktreePath)).toBe(false);
    expect(fs.existsSync(wtFailed.worktreePath)).toBe(true);
    expect(fs.existsSync(unknownDir)).toBe(true);
  });

  it("supports read-only allowDirtySnapshot via git stash create (preserving working tree, index & stash list) and untracked fallback", async () => {
    // 1. Tracked dirty edit -> isolated_worktree with snapshotUsed=true
    fs.writeFileSync(path.join(repoDir, "README.md"), "# Dirty tracked snapshot\n", "utf8");
    const snapPlan = await worktrees.planWorkspaceMode(repoDir, {
      allowDirtySnapshot: true,
    });
    expect(snapPlan.mode).toBe("isolated_worktree");
    expect(snapPlan.isDirty).toBe(true);
    expect(snapPlan.snapshotUsed).toBe(true);
    expect(snapPlan.baseCommitSha).toBeTruthy();

    // Main tree, index, and git stash list remain untouched
    expect(git(repoDir, ["stash", "list"])).toBe("");
    expect(fs.readFileSync(path.join(repoDir, "README.md"), "utf8")).toBe(
      "# Dirty tracked snapshot\n",
    );

    const [rSnap] = engine.routeBatch(projectId, [
      { kind: "accept", triggerId: "t-snap", title: "Snapshot WT", mandate: "Work from snapshot" },
    ]);
    const wtSnap = await worktrees.createWorktree({
      projectRoot: repoDir,
      ticketId: rSnap!.ticketId!,
      slug: "snap-wt",
      targetBranch: snapPlan.targetBranch,
      baseCommitSha: snapPlan.baseCommitSha,
    });
    expect(fs.readFileSync(path.join(wtSnap.worktreePath, "README.md"), "utf8")).toBe(
      "# Dirty tracked snapshot\n",
    );

    // 2. Untracked-only dirty tree -> temp-index snapshot includes untracked files without touching git index/stash
    git(repoDir, ["checkout", "--", "README.md"]);
    fs.writeFileSync(path.join(repoDir, "untracked-note.txt"), "local draft\n", "utf8");
    const headSha = git(repoDir, ["rev-parse", "HEAD"]);
    const untrackedPlan = await worktrees.planWorkspaceMode(repoDir, {
      allowDirtySnapshot: true,
    });
    expect(untrackedPlan.mode).toBe("isolated_worktree");
    expect(untrackedPlan.isDirty).toBe(true);
    expect(untrackedPlan.snapshotUsed).toBe(true);
    expect(untrackedPlan.baseCommitSha).toBeTruthy();
    expect(untrackedPlan.baseCommitSha).not.toBe(headSha);

    const [rUntracked] = engine.routeBatch(projectId, [
      { kind: "accept", triggerId: "t-untracked", title: "Untracked Snapshot WT", mandate: "Work with untracked" },
    ]);
    const wtUntracked = await worktrees.createWorktree({
      projectRoot: repoDir,
      ticketId: rUntracked!.ticketId!,
      slug: "untracked-wt",
      targetBranch: untrackedPlan.targetBranch,
      baseCommitSha: untrackedPlan.baseCommitSha,
      snapshotUsed: untrackedPlan.snapshotUsed,
    });
    expect(fs.readFileSync(path.join(wtUntracked.worktreePath, "untracked-note.txt"), "utf8")).toBe(
      "local draft\n",
    );
    expect(git(repoDir, ["status", "--porcelain"])).toBe("?? untracked-note.txt");
    expect(git(repoDir, ["stash", "list"])).toBe("");
  });

  it("runs 3-way L0/L1/L2 merge funnel cleanly on dirty main (tracked + untracked) without spurious merge_blocked popups", async () => {
    // Seed shared multi-section file + constraint ledger on main cleanly
    fs.writeFileSync(
      path.join(repoDir, "shared.txt"),
      ["top=base", "m1=base", "m2=base", "m3=base", "m4=base", "m5=base", "bottom=base"].join("\n") + "\n",
      "utf8",
    );
    fs.mkdirSync(path.join(repoDir, "docs", "_ledger"), { recursive: true });
    fs.writeFileSync(path.join(repoDir, "docs", "_ledger", "CONSTRAINTS.md"), "rule: base\n", "utf8");
    git(repoDir, ["add", "."]);
    git(repoDir, ["commit", "-q", "-m", "seed shared and constraints"]);

    // Make main dirty with BOTH tracked edit and untracked file
    fs.writeFileSync(path.join(repoDir, "README.md"), "# User dirty WIP\n", "utf8");
    fs.writeFileSync(path.join(repoDir, "wip-notes.txt"), "user untracked WIP\n", "utf8");

    const plan1 = await worktrees.planWorkspaceMode(repoDir, { allowDirtySnapshot: true });
    const plan2 = await worktrees.planWorkspaceMode(repoDir, { allowDirtySnapshot: true });
    expect(plan1.snapshotUsed).toBe(true);
    expect(plan2.snapshotUsed).toBe(true);

    const [rA, rB, rC, rD] = engine.routeBatch(projectId, [
      { kind: "accept", triggerId: "dm-a", title: "Feature A", mandate: "Add feature-a.ts & edit shared top" },
      { kind: "accept", triggerId: "dm-b", title: "Feature B", mandate: "Add feature-b.ts & edit shared bottom" },
      { kind: "accept", triggerId: "dm-c", title: "Feature C", mandate: "Conflict on shared top with L1" },
      { kind: "accept", triggerId: "dm-d", title: "Feature D", mandate: "Conflict on constraints" },
    ]);

    const wtA = await worktrees.createWorktree({
      projectRoot: repoDir,
      ticketId: rA!.ticketId!,
      slug: "dm-a",
      targetBranch: plan1.targetBranch,
      baseCommitSha: plan1.baseCommitSha,
      snapshotUsed: plan1.snapshotUsed,
    });
    const wtB = await worktrees.createWorktree({
      projectRoot: repoDir,
      ticketId: rB!.ticketId!,
      slug: "dm-b",
      targetBranch: plan2.targetBranch,
      baseCommitSha: plan2.baseCommitSha,
      snapshotUsed: plan2.snapshotUsed,
    });

    // Both snapshots inherited user's untracked wip-notes.txt and dirty README.md!
    expect(fs.readFileSync(path.join(wtA.worktreePath, "wip-notes.txt"), "utf8")).toBe("user untracked WIP\n");
    expect(fs.readFileSync(path.join(wtB.worktreePath, "README.md"), "utf8")).toBe("# User dirty WIP\n");

    engine.assignWorkspace(rA!.ticketId!, {
      workspaceMode: "isolated_worktree",
      worktreePath: wtA.worktreePath,
      branchName: wtA.branchName,
      baseGitRef: wtA.baseCommitSha,
      targetBranch: "main",
    });
    engine.assignWorkspace(rB!.ticketId!, {
      workspaceMode: "isolated_worktree",
      worktreePath: wtB.worktreePath,
      branchName: wtB.branchName,
      baseGitRef: wtB.baseCommitSha,
      targetBranch: "main",
    });

    // Feature A: adds feature-a.ts and changes top line of shared.txt
    fs.writeFileSync(path.join(wtA.worktreePath, "feature-a.ts"), "export const a = 1;\n", "utf8");
    fs.writeFileSync(
      path.join(wtA.worktreePath, "shared.txt"),
      ["top=featureA", "m1=base", "m2=base", "m3=base", "m4=base", "m5=base", "bottom=base"].join("\n") + "\n",
      "utf8",
    );
    git(wtA.worktreePath, ["add", "."]);
    git(wtA.worktreePath, ["commit", "-q", "-m", "feat: A"]);

    // Feature B: adds feature-b.ts and changes non-overlapping bottom line of shared.txt
    fs.writeFileSync(path.join(wtB.worktreePath, "feature-b.ts"), "export const b = 2;\n", "utf8");
    fs.writeFileSync(
      path.join(wtB.worktreePath, "shared.txt"),
      ["top=base", "m1=base", "m2=base", "m3=base", "m4=base", "m5=base", "bottom=featureB"].join("\n") + "\n",
      "utf8",
    );
    git(wtB.worktreePath, ["add", "."]);
    git(wtB.worktreePath, ["commit", "-q", "-m", "feat: B"]);

    engine.workerReport(rA!.ticketId!, { state: "ready", summary: "A done" });
    engine.workerReport(rB!.ticketId!, { state: "ready", summary: "B done" });
    mergeQueue.enqueueMerge(rA!.ticketId!);
    mergeQueue.enqueueMerge(rB!.ticketId!);

    const [mA, mB] = await Promise.all([
      mergeQueue.processTicketMerge(rA!.ticketId!, { projectRoot: repoDir }),
      mergeQueue.processTicketMerge(rB!.ticketId!, { projectRoot: repoDir }),
    ]);
    expect(mA.status).toBe("merged");
    expect(mB.status).toBe("merged");
    expect(mA.tier).toBe("L0");
    expect(mB.tier).toBe("L0");
    expect(fs.existsSync(wtA.worktreePath)).toBe(false);
    expect(fs.existsSync(wtB.worktreePath)).toBe(false);
    expect(fs.readFileSync(path.join(repoDir, "feature-a.ts"), "utf8")).toBe("export const a = 1;\n");
    expect(fs.readFileSync(path.join(repoDir, "feature-b.ts"), "utf8")).toBe("export const b = 2;\n");
    expect(fs.readFileSync(path.join(repoDir, "shared.txt"), "utf8")).toContain("top=featureA");
    expect(fs.readFileSync(path.join(repoDir, "shared.txt"), "utf8")).toContain("bottom=featureB");
    expect(fs.readFileSync(path.join(repoDir, "README.md"), "utf8")).toBe("# User dirty WIP\n");
    expect(fs.readFileSync(path.join(repoDir, "wip-notes.txt"), "utf8")).toBe("user untracked WIP\n");

    // Feature C conflicts on the same top line -> L1 Integrator resolves inside worktree & merges cleanly
    const plan3 = await worktrees.planWorkspaceMode(repoDir, { allowDirtySnapshot: true });
    // Snapshot created before C merges while main's top line was modified directly for real conflict
    const wtC = await worktrees.createWorktree({
      projectRoot: repoDir,
      ticketId: rC!.ticketId!,
      slug: "dm-c",
      targetBranch: plan3.targetBranch,
      baseCommitSha: plan3.baseCommitSha,
      snapshotUsed: plan3.snapshotUsed,
    });
    engine.assignWorkspace(rC!.ticketId!, {
      workspaceMode: "isolated_worktree",
      worktreePath: wtC.worktreePath,
      branchName: wtC.branchName,
      baseGitRef: wtC.baseCommitSha,
      targetBranch: "main",
    });
    // Simulate concurrent change in dirty main after C branched
    fs.writeFileSync(
      path.join(repoDir, "shared.txt"),
      ["top=mainConcurrent", "m1=base", "m2=base", "m3=base", "m4=base", "m5=base", "bottom=featureB"].join("\n") + "\n",
      "utf8",
    );
    // C changes same line differently
    fs.writeFileSync(
      path.join(wtC.worktreePath, "shared.txt"),
      ["top=featureC", "m1=base", "m2=base", "m3=base", "m4=base", "m5=base", "bottom=featureB"].join("\n") + "\n",
      "utf8",
    );
    git(wtC.worktreePath, ["add", "shared.txt"]);
    git(wtC.worktreePath, ["commit", "-q", "-m", "feat: C conflicting top"]);
    engine.workerReport(rC!.ticketId!, { state: "ready", summary: "C done" });
    mergeQueue.enqueueMerge(rC!.ticketId!);

    const mC = await mergeQueue.processTicketMerge(rC!.ticketId!, {
      projectRoot: repoDir,
      runIntegrator: async (ctx) => {
        expect(ctx.conflictingFiles).toContain("shared.txt");
        fs.writeFileSync(
          path.join(ctx.worktreePath, "shared.txt"),
          ["top=mergedAC", "m1=base", "m2=base", "m3=base", "m4=base", "m5=base", "bottom=featureB"].join("\n") + "\n",
          "utf8",
        );
        git(ctx.worktreePath, ["add", "shared.txt"]);
        git(ctx.worktreePath, ["commit", "--no-edit", "-q"]);
        return { resolved: true, summary: "Resolved top conflict" };
      },
    });
    expect(mC.status).toBe("merged");
    expect(mC.tier).toBe("L1");
    expect(fs.existsSync(wtC.worktreePath)).toBe(false);
    expect(fs.readFileSync(path.join(repoDir, "shared.txt"), "utf8")).toContain("top=mergedAC");

    // Feature D conflicts on CONSTRAINTS.md while main is dirty -> escalates cleanly to L2 preserving main & wtD
    const plan4 = await worktrees.planWorkspaceMode(repoDir, { allowDirtySnapshot: true });
    const wtD = await worktrees.createWorktree({
      projectRoot: repoDir,
      ticketId: rD!.ticketId!,
      slug: "dm-d",
      targetBranch: plan4.targetBranch,
      baseCommitSha: plan4.baseCommitSha,
      snapshotUsed: plan4.snapshotUsed,
    });
    engine.assignWorkspace(rD!.ticketId!, {
      workspaceMode: "isolated_worktree",
      worktreePath: wtD.worktreePath,
      branchName: wtD.branchName,
      baseGitRef: wtD.baseCommitSha,
      targetBranch: "main",
    });
    fs.writeFileSync(path.join(repoDir, "docs", "_ledger", "CONSTRAINTS.md"), "rule: main-dirty\n", "utf8");
    fs.writeFileSync(path.join(wtD.worktreePath, "docs", "_ledger", "CONSTRAINTS.md"), "rule: worker-d\n", "utf8");
    git(wtD.worktreePath, ["add", "docs/_ledger/CONSTRAINTS.md"]);
    git(wtD.worktreePath, ["commit", "-q", "-m", "docs: edit constraints"]);
    engine.workerReport(rD!.ticketId!, { state: "ready", summary: "D done" });
    mergeQueue.enqueueMerge(rD!.ticketId!);

    const mD = await mergeQueue.processTicketMerge(rD!.ticketId!, { projectRoot: repoDir });
    expect(mD.status).toBe("needs_human");
    expect(mD.tier).toBe("L2");
    expect(mD.conflictingFiles).toContain("docs/_ledger/CONSTRAINTS.md");
    expect(fs.existsSync(wtD.worktreePath)).toBe(true);
    expect(fs.readFileSync(path.join(repoDir, "docs", "_ledger", "CONSTRAINTS.md"), "utf8")).toBe(
      "rule: main-dirty\n",
    );
    expect(git(repoDir, ["stash", "list"])).toBe("");
  }, 15_000);

  it("ignores pre-existing committed 120000 node_modules symlink pointing to rootReal/node_modules during dirty-main merge", async () => {
    const nmDir = path.join(repoDir, "node_modules", "sample-pkg");
    fs.mkdirSync(nmDir, { recursive: true });
    fs.writeFileSync(path.join(nmDir, "index.js"), "module.exports = 42;\n", "utf8");
    fs.writeFileSync(path.join(repoDir, "README.md"), "# Dirty main with nm\n", "utf8");

    const plan = await worktrees.planWorkspaceMode(repoDir, { allowDirtySnapshot: true });
    const [res] = engine.routeBatch(projectId, [
      { kind: "accept", triggerId: "nm-sym", title: "Feature with staged nm symlink", mandate: "Add feat-safe.ts" },
    ]);
    const tid = res!.ticketId!;
    const wt = await worktrees.createWorktree({
      projectRoot: repoDir,
      ticketId: tid,
      slug: "nm-sym",
      targetBranch: plan.targetBranch,
      baseCommitSha: plan.baseCommitSha,
      snapshotUsed: plan.snapshotUsed,
    });
    engine.assignWorkspace(tid, {
      workspaceMode: "isolated_worktree",
      worktreePath: wt.worktreePath,
      branchName: wt.branchName,
      baseGitRef: wt.baseCommitSha,
      targetBranch: "main",
    });

    const wtNm = path.join(wt.worktreePath, "node_modules");
    if (!fs.existsSync(wtNm)) {
      fs.symlinkSync(path.join(fs.realpathSync(repoDir), "node_modules"), wtNm, "dir");
    }
    git(wt.worktreePath, ["add", "-f", "node_modules"]);
    fs.writeFileSync(path.join(wt.worktreePath, "feat-safe.ts"), "export const safe = true;\n", "utf8");
    git(wt.worktreePath, ["add", "feat-safe.ts"]);
    git(wt.worktreePath, ["commit", "-q", "-m", "feat: commit safe file alongside staged nm symlink"]);

    engine.workerReport(tid, { state: "ready", summary: "feat-safe done" });
    mergeQueue.enqueueMerge(tid);
    const merged = await mergeQueue.processTicketMerge(tid, { projectRoot: repoDir });
    expect(merged.status).toBe("merged");
    expect(fs.existsSync(path.join(repoDir, "feat-safe.ts"))).toBe(true);
    expect(fs.lstatSync(path.join(repoDir, "node_modules")).isDirectory()).toBe(true);
    expect(fs.lstatSync(path.join(repoDir, "node_modules")).isSymbolicLink()).toBe(false);
  });

  it("treats duplicate worker_report ready/progress as idempotent no-op when ticket is in merge handoff states", async () => {
    const [res] = engine.routeBatch(projectId, [
      { kind: "accept", triggerId: "dup-rep", title: "Merge Blocked Ticket", mandate: "Test idempotency" },
    ]);
    const tid = res!.ticketId!;
    engine.assignWorkspace(tid, {
      workspaceMode: "isolated_worktree",
      worktreePath: path.join(repoDir, ".gamestudio", "worktrees", "dummy"),
      branchName: "gs/ticket/dummy",
      baseGitRef: "HEAD",
      targetBranch: "main",
    });
    engine.workerReport(tid, { state: "ready", summary: "first report" });
    engine.markTicketMergeBlocked(tid, "blocked for approval");

    const afterDupReady = engine.workerReport(tid, { state: "ready", summary: "duplicate ready" });
    expect(afterDupReady.status).toBe("merge_blocked");
    expect(afterDupReady.latestReport?.summary).toBe("first report");

    const afterDupProg = engine.workerReport(tid, { state: "progress", summary: "duplicate progress" });
    expect(afterDupProg.status).toBe("merge_blocked");
    expect(afterDupProg.latestReport?.summary).toBe("first report");
  });

  it("enforces monotonic state machine on retryTicket/markAssignmentRunning/markTicketMerged and heals split-brain rows on reconcileInterrupted", () => {
    const [r1, r2] = engine.routeBatch(projectId, [
      { kind: "accept", triggerId: "mono-1", title: "Monotonic Ticket", mandate: "Test guard" },
      { kind: "accept", triggerId: "mono-2", title: "Split-Brain Ticket", mandate: "Test startup heal" },
    ]);
    const t1 = r1!.ticketId!;
    const t2 = r2!.ticketId!;

    engine.assignWorkspace(t1, {
      workspaceMode: "isolated_worktree",
      worktreePath: path.join(repoDir, ".gamestudio", "worktrees", "mono1"),
      branchName: "gs/ticket/mono1",
      baseGitRef: "HEAD",
      targetBranch: "main",
    });
    engine.workerReport(t1, { state: "ready", summary: "done" });
    expect(() => engine.retryTicket(t1)).toThrow(/merging|merged/i);

    engine.markTicketMerging(t1);
    expect(() => engine.retryTicket(t1)).toThrow(/merging|merged/i);

    const now = Date.now();
    db.prepare(
      `INSERT INTO scheduling_assignments (
         id, ticket_id, attempt_no, role, provider_id, status, created_at
       ) VALUES (?, ?, ?, 'worker', 'opencode2', 'pending', ?)`,
    ).run("asg-stray", t1, 2, now);
    db.prepare(
      "UPDATE scheduling_tickets SET active_assignment_id = 'asg-stray' WHERE id = ?",
    ).run(t1);
    queue.enqueue("launch_assignment", t1, { projectId, ticketId: t1, assignmentId: "asg-stray" });
    queue.enqueue("deliver_input", t1, { projectId, ticketId: t1 });

    engine.markTicketMerged(t1, "deadbeef");
    const strayAfterMerge = engine.getAssignment("asg-stray");
    expect(strayAfterMerge?.status).toBe("stopped");
    const leftoverEffects = db
      .prepare(
        "SELECT kind FROM scheduling_effects WHERE effect_key = ? AND kind IN ('launch_assignment', 'deliver_input')",
      )
      .all(t1);
    expect(leftoverEffects).toHaveLength(0);

    const marked = engine.markAssignmentRunning(t1, "asg-stray", "ses-zombie");
    expect(marked).toBe(false);
    expect(engine.getTicket(t1)?.status).toBe("merged");

    // Simulate exact split-brain DB row on t2: merge_queue = merged, ended_at + sha set, yet ticket.status = running + active assignment running
    mergeQueue.enqueueMerge(t2);
    db.prepare(
      `UPDATE scheduling_merge_queue
       SET status = 'merged', merged_commit_sha = 'abc1234', merged_at = ?, updated_at = ?
       WHERE ticket_id = ?`,
    ).run(now, now, t2);
    const t2AsgId = engine.getTicket(t2)!.activeAssignmentId!;
    db.prepare(
      `UPDATE scheduling_assignments
       SET status = 'running', driver_session_id = 'ses-split', started_at = ?
       WHERE id = ?`,
    ).run(now, t2AsgId);
    db.prepare(
      `UPDATE scheduling_tickets
       SET status = 'running', merge_commit_sha = 'abc1234', ended_at = ?, updated_at = ?
       WHERE id = ?`,
    ).run(now, now, t2);

    const rec = engine.reconcileInterrupted() as unknown as {
      recoveredTickets: number;
      reconciledMergedTicketIds?: string[];
    };
    expect(rec.reconciledMergedTicketIds ?? []).toContain(t2);
    expect(engine.getTicket(t2)?.status).toBe("merged");
    expect(engine.getAssignment(t2AsgId)?.status).toBe("stopped");
  });

  it("falls back to rootReal/.gamestudio/gate.json inside isolated worktree when .gamestudio/ is gitignored", async () => {
    fs.writeFileSync(path.join(repoDir, ".gitignore"), "node_modules/\n.gamestudio/\n", "utf8");
    git(repoDir, ["rm", "--cached", "-q", ".gamestudio/gate.json"]);
    git(repoDir, ["commit", "-q", "-m", "chore: gitignore .gamestudio"]);
    fs.writeFileSync(
      path.join(repoDir, ".gamestudio", "gate.json"),
      JSON.stringify({
        commands: [{ name: "fail-cmd", command: "node -e 'process.exit(1)'" }],
      }),
      "utf8",
    );

    const [res] = engine.routeBatch(projectId, [
      { kind: "accept", triggerId: "gate-fb", title: "Gate Fallback", mandate: "Add ok.ts" },
    ]);
    const tid = res!.ticketId!;
    const wt = await worktrees.createWorktree({
      projectRoot: repoDir,
      ticketId: tid,
      slug: "gate-fb",
      targetBranch: "main",
    });
    expect(fs.existsSync(path.join(wt.worktreePath, ".gamestudio", "gate.json"))).toBe(false);

    engine.assignWorkspace(tid, {
      workspaceMode: "isolated_worktree",
      worktreePath: wt.worktreePath,
      branchName: wt.branchName,
      baseGitRef: wt.baseCommitSha,
      targetBranch: "main",
    });
    fs.writeFileSync(path.join(wt.worktreePath, "ok.ts"), "export const ok = true;\n", "utf8");
    git(wt.worktreePath, ["add", "ok.ts"]);
    git(wt.worktreePath, ["commit", "-q", "-m", "feat: add ok.ts"]);
    engine.workerReport(tid, { state: "ready", summary: "done" });
    mergeQueue.enqueueMerge(tid);

    const mRes = await mergeQueue.processTicketMerge(tid, { projectRoot: repoDir });
    expect(mRes.status).toBe("needs_human");
    expect(mRes.tier).toBe("L2");
    expect((mRes.gateReport as { status?: string } | null)?.status).toBe("failed");
  });

  it("L0 确定性自动解决非功能冲突（JSON 不同键与 TS import 并集），无需唤醒 L1 即可自动合入", async () => {
    fs.writeFileSync(
      path.join(repoDir, "package.json"),
      JSON.stringify({ name: "demo", scripts: { start: "node index.js" } }, null, 2) + "\n",
      "utf8",
    );
    fs.writeFileSync(
      path.join(repoDir, "index.ts"),
      'import { base } from "./base.js";\nexport const v = base;\n',
      "utf8",
    );
    git(repoDir, ["add", "."]);
    git(repoDir, ["commit", "-q", "-m", "seed json and imports"]);

    const [r1, r2] = engine.routeBatch(projectId, [
      { kind: "accept", triggerId: "det-1", title: "Branch 1", mandate: "Add build script & alpha import" },
      { kind: "accept", triggerId: "det-2", title: "Branch 2", mandate: "Add test script & beta import" },
    ]);
    const wt1 = await worktrees.createWorktree({ projectRoot: repoDir, ticketId: r1!.ticketId!, slug: "det1" });
    const wt2 = await worktrees.createWorktree({ projectRoot: repoDir, ticketId: r2!.ticketId!, slug: "det2" });

    engine.assignWorkspace(r1!.ticketId!, {
      worktreePath: wt1.worktreePath,
      branchName: wt1.branchName,
      baseGitRef: wt1.baseCommitSha,
      targetBranch: "main",
    });
    engine.assignWorkspace(r2!.ticketId!, {
      worktreePath: wt2.worktreePath,
      branchName: wt2.branchName,
      baseGitRef: wt2.baseCommitSha,
      targetBranch: "main",
    });

    fs.writeFileSync(
      path.join(wt1.worktreePath, "package.json"),
      JSON.stringify({ name: "demo", scripts: { start: "node index.js", build: "tsc -b" } }, null, 2) + "\n",
      "utf8",
    );
    fs.writeFileSync(
      path.join(wt1.worktreePath, "index.ts"),
      'import { base } from "./base.js";\nimport { alpha } from "./alpha.js";\nexport const v = base;\n',
      "utf8",
    );
    git(wt1.worktreePath, ["add", "."]);
    git(wt1.worktreePath, ["commit", "-q", "-m", "feat: branch 1"]);

    fs.writeFileSync(
      path.join(wt2.worktreePath, "package.json"),
      JSON.stringify({ name: "demo", scripts: { start: "node index.js", test: "vitest run" } }, null, 2) + "\n",
      "utf8",
    );
    fs.writeFileSync(
      path.join(wt2.worktreePath, "index.ts"),
      'import { base } from "./base.js";\nimport { beta } from "./beta.js";\nexport const v = base;\n',
      "utf8",
    );
    git(wt2.worktreePath, ["add", "."]);
    git(wt2.worktreePath, ["commit", "-q", "-m", "feat: branch 2"]);

    engine.workerReport(r1!.ticketId!, { state: "ready", summary: "done 1" });
    engine.workerReport(r2!.ticketId!, { state: "ready", summary: "done 2" });
    mergeQueue.enqueueMerge(r1!.ticketId!);
    mergeQueue.enqueueMerge(r2!.ticketId!);

    expect((await mergeQueue.processTicketMerge(r1!.ticketId!, { projectRoot: repoDir })).status).toBe("merged");

    let integratorCalled = false;
    const m2 = await mergeQueue.processTicketMerge(r2!.ticketId!, {
      projectRoot: repoDir,
      runIntegrator: async () => {
        integratorCalled = true;
        return { resolved: true };
      },
    });
    expect(integratorCalled).toBe(false);
    expect(m2.status).toBe("merged");
    expect(m2.tier).toBe("L0");
    expect(m2.resolutionAudit?.some((r) => r.stage === "l0_deterministic" && r.outcome === "resolved")).toBe(true);
    const pkg = JSON.parse(fs.readFileSync(path.join(repoDir, "package.json"), "utf8"));
    expect(pkg.scripts).toEqual({ start: "node index.js", build: "tsc -b", test: "vitest run" });
    const idx = fs.readFileSync(path.join(repoDir, "index.ts"), "utf8");
    expect(idx).toContain('import { alpha } from "./alpha.js";');
    expect(idx).toContain('import { beta } from "./beta.js";');
  });

  it("非功能冲突支持标准档 needs_escalation -> 自动升档 L1 解决并自动合入，且升档仍失败才进 L2", async () => {
    fs.writeFileSync(path.join(repoDir, "logic.txt"), "base\n", "utf8");
    git(repoDir, ["add", "."]);
    git(repoDir, ["commit", "-q", "-m", "seed logic"]);

    const [rOk, rFail] = engine.routeBatch(projectId, [
      { kind: "accept", triggerId: "esc-ok", title: "Escalate OK", mandate: "Merge ok" },
      { kind: "accept", triggerId: "esc-fail", title: "Escalate Fail", mandate: "Merge fail" },
    ]);
    const wtOk = await worktrees.createWorktree({ projectRoot: repoDir, ticketId: rOk!.ticketId!, slug: "esc-ok" });
    const wtFail = await worktrees.createWorktree({ projectRoot: repoDir, ticketId: rFail!.ticketId!, slug: "esc-fail" });

    fs.writeFileSync(path.join(repoDir, "logic.txt"), "main-edit\n", "utf8");
    git(repoDir, ["add", "."]);
    git(repoDir, ["commit", "-q", "-m", "main edit"]);

    for (const [tid, wt, text] of [
      [rOk!.ticketId!, wtOk, "ok-edit\n"],
      [rFail!.ticketId!, wtFail, "fail-edit\n"],
    ] as const) {
      engine.assignWorkspace(tid, {
        worktreePath: wt.worktreePath,
        branchName: wt.branchName,
        baseGitRef: wt.baseCommitSha,
        targetBranch: "main",
      });
      fs.writeFileSync(path.join(wt.worktreePath, "logic.txt"), text, "utf8");
      git(wt.worktreePath, ["add", "."]);
      git(wt.worktreePath, ["commit", "-q", "-m", `edit ${tid}`]);
      engine.workerReport(tid, { state: "ready", summary: "ready" });
      mergeQueue.enqueueMerge(tid);
    }

    const seenEscalated: boolean[] = [];
    const mOk = await mergeQueue.processTicketMerge(rOk!.ticketId!, {
      projectRoot: repoDir,
      runIntegrator: async (ctx) => {
        seenEscalated.push(Boolean(ctx.escalated));
        if (!ctx.escalated) {
          return {
            resolved: false,
            conflictType: "needs_escalation",
            summary: "非功能冲突，但上下文较复杂建议升档",
          };
        }
        fs.writeFileSync(path.join(ctx.worktreePath, "logic.txt"), "main-edit + ok-edit\n", "utf8");
        return { resolved: true, summary: "L1 升档已合并双方改动" };
      },
    });
    expect(seenEscalated).toEqual([false, true]);
    expect(mOk.status).toBe("merged");
    expect(mOk.tier).toBe("L1");
    expect(mOk.resolutionAudit?.map((a) => a.stage)).toEqual(["l1_standard", "l1_escalated"]);
    expect(fs.readFileSync(path.join(repoDir, "logic.txt"), "utf8")).toBe("main-edit + ok-edit\n");

    const failCalls: boolean[] = [];
    const mFail = await mergeQueue.processTicketMerge(rFail!.ticketId!, {
      projectRoot: repoDir,
      runIntegrator: async (ctx) => {
        failCalls.push(Boolean(ctx.escalated));
        return {
          resolved: false,
          conflictType: ctx.escalated ? "technical_unresolved" : "needs_escalation",
          summary: ctx.escalated ? "升档后仍卡在类型推导" : "建议升档继续",
        };
      },
    });
    expect(failCalls).toEqual([false, true]);
    expect(mFail.status).toBe("needs_human");
    expect(mFail.tier).toBe("L2");
    expect(mFail.escalationReason).toBe("unresolved_after_escalation");
    expect(mFail.conflictClassification).toBe("non_functional");
    expect(mFail.resolutionAudit).toHaveLength(2);

    let retryCalled = false;
    const retried = await mergeQueue.approveMerge(rFail!.ticketId!, {
      projectRoot: repoDir,
      runIntegrator: async (ctx) => {
        retryCalled = true;
        fs.writeFileSync(path.join(ctx.worktreePath, "logic.txt"), "main-edit + ok-edit + fail-edit\n", "utf8");
        git(ctx.worktreePath, ["add", "logic.txt"]);
        git(ctx.worktreePath, ["commit", "--no-edit", "-q"]);
        return { resolved: true, summary: "人工确认后升档重试解决" };
      },
    });
    expect(retryCalled).toBe(true);
    expect(retried.status).toBe("merged");
  });

  it("功能冲突（functional_conflict）在首轮立即直达 L2，不浪费升档重试", async () => {
    fs.writeFileSync(path.join(repoDir, "behavior.txt"), "mode=classic\n", "utf8");
    git(repoDir, ["add", "."]);
    git(repoDir, ["commit", "-q", "-m", "seed behavior"]);

    const [rFunc] = engine.routeBatch(projectId, [
      { kind: "accept", triggerId: "func-1", title: "Mode change", mandate: "Switch to arcade mode" },
    ]);
    const wt = await worktrees.createWorktree({ projectRoot: repoDir, ticketId: rFunc!.ticketId!, slug: "func1" });

    fs.writeFileSync(path.join(repoDir, "behavior.txt"), "mode=hardcore\n", "utf8");
    git(repoDir, ["add", "."]);
    git(repoDir, ["commit", "-q", "-m", "main switch to hardcore"]);

    engine.assignWorkspace(rFunc!.ticketId!, {
      worktreePath: wt.worktreePath,
      branchName: wt.branchName,
      baseGitRef: wt.baseCommitSha,
      targetBranch: "main",
    });
    fs.writeFileSync(path.join(wt.worktreePath, "behavior.txt"), "mode=arcade\n", "utf8");
    git(wt.worktreePath, ["add", "."]);
    git(wt.worktreePath, ["commit", "-q", "-m", "branch switch to arcade"]);
    engine.workerReport(rFunc!.ticketId!, { state: "ready", summary: "switched" });
    mergeQueue.enqueueMerge(rFunc!.ticketId!);

    let calls = 0;
    const mRes = await mergeQueue.processTicketMerge(rFunc!.ticketId!, {
      projectRoot: repoDir,
      runIntegrator: async () => {
        calls += 1;
        return {
          resolved: false,
          conflictType: "functional_conflict",
          summary: "主干改为 hardcore 模式而分支改为 arcade 模式，业务规则互斥",
          functionalConflictPoints: [
            {
              featureArea: "默认难度模式",
              incomingBehavior: "设为 arcade 休闲模式",
              mainlineBehavior: "设为 hardcore 硬核模式",
              tradeOff: "需拍板默认模式或拆分配置项",
            },
          ],
        };
      },
    });
    expect(calls).toBe(1);
    expect(mRes.status).toBe("needs_human");
    expect(mRes.tier).toBe("L2");
    expect(mRes.escalationReason).toBe("functional_conflict");
    expect(mRes.conflictClassification).toBe("functional_conflict");
    expect(mRes.resolutionAudit?.[0]?.functionalConflictPoints).toHaveLength(1);
  });
});

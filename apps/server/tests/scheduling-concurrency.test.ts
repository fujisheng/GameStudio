import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDatabase, runMigrations } from "../src/db/database.js";
import {
  isParallelResearchTicket,
  isSafeResearchDocPath,
} from "../src/scheduling/concurrency-policy.js";
import { EffectLaterError, EffectsQueue } from "../src/scheduling/effects-queue.js";
import { MergeQueueService } from "../src/scheduling/merge-queue-service.js";
import { SchedulingEngine } from "../src/scheduling/scheduling-engine.js";
import { WorkerSlots } from "../src/scheduling/worker-slots.js";
import { WorktreeManager } from "../src/scheduling/worktree-manager.js";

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

describe("Scheduling Concurrency Policy, Snapshot Worktrees & Fair Wakeup (TDD)", () => {
  let tmpRoot: string;
  let repoDir: string;
  let db: Database.Database;
  let effects: EffectsQueue;
  let slots: WorkerSlots;
  let engine: SchedulingEngine;
  let worktrees: WorktreeManager;
  let mergeQueue: MergeQueueService;
  const projectId = "proj-conc-1";

  beforeEach(() => {
    fs.mkdirSync(TEMP_BASE, { recursive: true });
    tmpRoot = fs.mkdtempSync(path.join(TEMP_BASE, "gs-conc-test-"));
    repoDir = path.join(tmpRoot, "repo");
    fs.mkdirSync(repoDir, { recursive: true });

    git(repoDir, ["init", "-q", "-b", "main"]);
    git(repoDir, ["config", "user.email", "test@gamestudio.local"]);
    git(repoDir, ["config", "user.name", "GameStudio Test"]);
    fs.writeFileSync(path.join(repoDir, "README.md"), "# Init\n", "utf8");
    fs.writeFileSync(path.join(repoDir, "package.json"), '{"name":"demo"}\n', "utf8");
    fs.writeFileSync(path.join(repoDir, ".gitignore"), "node_modules/\n", "utf8");
    fs.mkdirSync(path.join(repoDir, ".gamestudio"), { recursive: true });
    fs.writeFileSync(
      path.join(repoDir, ".gamestudio", "gate.json"),
      JSON.stringify({ commands: [{ name: "pass", command: "node -e 'process.exit(0)'" }] }),
      "utf8",
    );
    git(repoDir, ["add", "."]);
    git(repoDir, ["commit", "-q", "-m", "initial commit"]);

    db = openDatabase(path.join(tmpRoot, "data"));
    runMigrations(db);
    const now = Date.now();
    db.prepare(
      `INSERT INTO projects (id, slug, name, description, engine_type, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'web', ?, ?)`,
    ).run(projectId, "conc-test", "ConcTest", "Concurrency test", now, now);

    effects = new EffectsQueue(db, { sweepIntervalMs: 0 });
    slots = new WorkerSlots(3);
    engine = new SchedulingEngine(db, effects, slots);
    worktrees = new WorktreeManager();
    mergeQueue = new MergeQueueService(db, engine, worktrees);
  });

  afterEach(async () => {
    await effects?.stop();
    db?.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  });

  it("classifies pure research / read-only tickets accurately while protecting code-mutation tasks", () => {
    expect(
      isParallelResearchTicket({
        title: "架构调研：DeepSeek Super Agent 与「子调度者」层级编排可行性研究报告",
        roleLabel: "AI Architecture Research Analyst",
        mandate:
          "纯调研文档工单：只产出调研报告文档，严禁改动任何业务代码、配置文件或既有调度逻辑，不得覆写或修改其他 docs/ 文件。",
        taskType: "design",
      }),
    ).toBe(true);

    expect(
      isParallelResearchTicket({
        title: "GitHub 收藏调研：AI 开发相关仓库思路盘点",
        roleLabel: "AI Dev Research Analyst",
        mandate: "盘点仓库并输出可行性分析报告。",
        taskType: "design",
      }),
    ).toBe(true);

    // Code mutation / bugfix / release tickets MUST NOT be classified as read-only research
    expect(
      isParallelResearchTicket({
        title: "决策确认卡滞留 Bug 排查与修复",
        roleLabel: "Full-stack Bugfix Engineer",
        mandate: "排查并修复已处理决策卡滞留 Bug。",
        taskType: "qa_verify",
      }),
    ).toBe(false);

    expect(
      isParallelResearchTicket({
        title: "Android APP 携带版本号打包并发布至 NAS 网盘",
        roleLabel: "Mobile Release & Build Engineer",
        mandate: "打包并发布安装包至 NAS 网盘。",
        taskType: "docs_ops",
      }),
    ).toBe(false);

    // Even an analyst role asked to fix code must be treated as non-read-only
    expect(
      isParallelResearchTicket({
        title: "调研并修复调度器死锁 Bug",
        roleLabel: "Research Analyst",
        mandate: "排查并修复调度器代码中的死锁问题。",
        taskType: "coding",
      }),
    ).toBe(false);
  });

  it("validates safe research doc paths and rejects traversal, code files, and protected ledgers", () => {
    expect(isSafeResearchDocPath("docs/tech/super-agent-research.md")).toBe(true);
    expect(isSafeResearchDocPath("docs/design/feasibility.md")).toBe(true);
    expect(isSafeResearchDocPath("RESEARCH.md")).toBe(true);

    expect(isSafeResearchDocPath("docs/_ledger/CONSTRAINTS.md")).toBe(false);
    expect(isSafeResearchDocPath("docs/_ledger/REPO_MAP.md")).toBe(false);
    expect(isSafeResearchDocPath("docs/_ledger/STATE_DIGEST.md")).toBe(false);
    expect(isSafeResearchDocPath(".gamestudio/ledger/CONSTRAINTS.md")).toBe(false);
    expect(isSafeResearchDocPath(".gamestudio/ledger/REPO_MAP.md")).toBe(false);
    expect(isSafeResearchDocPath(".gamestudio/ledger/STATE_DIGEST.md")).toBe(false);
    expect(isSafeResearchDocPath("../outside.md")).toBe(false);
    expect(isSafeResearchDocPath("/tmp/abs.md")).toBe(false);
    expect(isSafeResearchDocPath(".gamestudio/secret.md")).toBe(false);
    expect(isSafeResearchDocPath("apps/server/src/app.ts")).toBe(false);
    expect(isSafeResearchDocPath("docs/tech/helper.ts")).toBe(false);
  });

  it("wakes lease/capacity-blocked effects immediately via lastError filter without disturbing 30s dependency backoff", async () => {
    const now = Date.now();
    effects.enqueue("launch_assignment", "tkt-older-lease", { projectId, ticketId: "tkt-older-lease" });
    effects.enqueue("launch_assignment", "tkt-dep-wait", { projectId, ticketId: "tkt-dep-wait" });
    effects.enqueue("launch_assignment", "tkt-newer-lease", { projectId, ticketId: "tkt-newer-lease" });

    // Simulate deferred states: two lease-waiting (due in +300ms) and one failed-dependency (due in +30s)
    db.prepare(
      "UPDATE scheduling_effects SET due_at = ?, last_error = ? WHERE effect_key = ?",
    ).run(now + 300, "serial_shared lease held by tkt-x", "tkt-older-lease");
    db.prepare(
      "UPDATE scheduling_effects SET due_at = ?, last_error = ? WHERE effect_key = ?",
    ).run(now + 30_000, "Waiting for dependency tkt-up (failed)", "tkt-dep-wait");
    db.prepare(
      "UPDATE scheduling_effects SET due_at = ?, last_error = ? WHERE effect_key = ?",
    ).run(now + 300, "serial_shared lease held by tkt-x", "tkt-newer-lease");

    const woken = effects.rescheduleMatchingDueNow(
      "launch_assignment",
      (p, meta) =>
        p.projectId === projectId &&
        Boolean(meta.lastError?.startsWith("serial_shared")),
    );
    expect(woken).toBe(2);

    const rows = db
      .prepare("SELECT effect_key, due_at FROM scheduling_effects ORDER BY seq ASC")
      .all() as Array<{ effect_key: string; due_at: number }>;
    const byKey = new Map(rows.map((r) => [r.effect_key, r.due_at]));
    expect(byKey.get("tkt-older-lease")!).toBeLessThanOrEqual(Date.now() + 5);
    expect(byKey.get("tkt-newer-lease")!).toBeLessThanOrEqual(Date.now() + 5);
    // Dependency backoff untouched
    expect(byKey.get("tkt-dep-wait")! - Date.now()).toBeGreaterThan(20_000);
  });

  it("creates 3 concurrent dirty-snapshot worktrees safely without git index.lock races and hydrates node_modules", async () => {
    const nmDir = path.join(repoDir, "node_modules");
    fs.mkdirSync(path.join(nmDir, "pkg"), { recursive: true });
    fs.writeFileSync(path.join(nmDir, "pkg", "index.js"), "module.exports = 1;\n");

    // Dirty tracked package.json + README.md
    fs.writeFileSync(path.join(repoDir, "package.json"), '{"name":"demo","version":"1.0.1"}\n');
    fs.writeFileSync(path.join(repoDir, "README.md"), "# Dirty Concurrent\n");

    const plans = await Promise.all([
      worktrees.planWorkspaceMode(repoDir, { allowDirtySnapshot: true }),
      worktrees.planWorkspaceMode(repoDir, { allowDirtySnapshot: true }),
      worktrees.planWorkspaceMode(repoDir, { allowDirtySnapshot: true }),
    ]);
    for (const p of plans) {
      expect(p.mode).toBe("isolated_worktree");
      expect(p.snapshotUsed).toBe(true);
      expect(p.baseCommitSha).toBeTruthy();
    }

    const wts = await Promise.all(
      plans.map((p, idx) =>
        worktrees.createWorktree({
          projectRoot: repoDir,
          ticketId: `tkt-par-${idx}`,
          slug: `par-${idx}`,
          targetBranch: p.targetBranch,
          baseCommitSha: p.baseCommitSha,
          snapshotUsed: p.snapshotUsed,
        }),
      ),
    );

    expect(wts).toHaveLength(3);
    for (const wt of wts) {
      expect(fs.readFileSync(path.join(wt.worktreePath, "README.md"), "utf8")).toBe(
        "# Dirty Concurrent\n",
      );
      expect(wt.hydratedNodeModules).toBe(true);
      expect(fs.lstatSync(path.join(wt.worktreePath, "node_modules")).isSymbolicLink()).toBe(true);
    }
    expect(git(repoDir, ["stash", "list"])).toBe("");
  });

  it("auto-completes zero-commit worktree and uncommitted pure-research doc on dirty main, while blocking overwrites/code edits", async () => {
    // Dirty main
    fs.writeFileSync(path.join(repoDir, "README.md"), "# Dirty main\n", "utf8");
    fs.mkdirSync(path.join(repoDir, "docs", "tech"), { recursive: true });
    fs.writeFileSync(path.join(repoDir, "docs", "tech", "existing.md"), "# Existing doc\n", "utf8");

    const plan = await worktrees.planWorkspaceMode(repoDir, { allowDirtySnapshot: true });

    // 1. Zero-commit clean worktree -> auto-merged & cleaned up
    const [rZero, rDoc, rOverwrite] = engine.routeBatch(projectId, [
      {
        kind: "accept",
        triggerId: "z1",
        title: "纯调研：无文件改动分析",
        mandate: "纯调研：仅汇报分析结论，不修改任何代码。",
        roleLabel: "Research Analyst",
      },
      {
        kind: "accept",
        triggerId: "d1",
        title: "纯调研：输出新研究文档",
        mandate: "纯调研文档工单：仅输出 docs/tech/new-study.md，严禁改动任何业务代码。",
        roleLabel: "Research Analyst",
      },
      {
        kind: "accept",
        triggerId: "o1",
        title: "纯调研：误覆写已有文档防护",
        mandate: "纯调研文档工单：严禁改动任何业务代码。",
        roleLabel: "Research Analyst",
      },
    ]);

    const wtZero = await worktrees.createWorktree({
      projectRoot: repoDir,
      ticketId: rZero!.ticketId!,
      slug: "zero",
      targetBranch: plan.targetBranch,
      baseCommitSha: plan.baseCommitSha,
    });
    engine.assignWorkspace(rZero!.ticketId!, {
      workspaceMode: "isolated_worktree",
      worktreePath: wtZero.worktreePath,
      branchName: wtZero.branchName,
      baseGitRef: wtZero.baseCommitSha,
      targetBranch: wtZero.targetBranch,
    });
    engine.workerReport(rZero!.ticketId!, { state: "ready", summary: "analysis done" });
    mergeQueue.enqueueMerge(rZero!.ticketId!);
    const mZero = await mergeQueue.processTicketMerge(rZero!.ticketId!, { projectRoot: repoDir });
    expect(mZero.status).toBe("merged");
    expect(fs.existsSync(wtZero.worktreePath)).toBe(false);

    // 2. Uncommitted new research doc -> materialized with wx & auto-merged
    const wtDoc = await worktrees.createWorktree({
      projectRoot: repoDir,
      ticketId: rDoc!.ticketId!,
      slug: "doc",
      targetBranch: plan.targetBranch,
      baseCommitSha: plan.baseCommitSha,
    });
    engine.assignWorkspace(rDoc!.ticketId!, {
      workspaceMode: "isolated_worktree",
      worktreePath: wtDoc.worktreePath,
      branchName: wtDoc.branchName,
      baseGitRef: wtDoc.baseCommitSha,
      targetBranch: wtDoc.targetBranch,
    });
    fs.mkdirSync(path.join(wtDoc.worktreePath, "docs", "tech"), { recursive: true });
    fs.writeFileSync(
      path.join(wtDoc.worktreePath, "docs", "tech", "new-study.md"),
      "# Fresh Study\n",
      "utf8",
    );
    engine.workerReport(rDoc!.ticketId!, { state: "ready", summary: "wrote new-study.md" });
    mergeQueue.enqueueMerge(rDoc!.ticketId!);
    const mDoc = await mergeQueue.processTicketMerge(rDoc!.ticketId!, { projectRoot: repoDir });
    expect(mDoc.status).toBe("merged");
    expect(fs.existsSync(wtDoc.worktreePath)).toBe(false);
    expect(fs.readFileSync(path.join(repoDir, "docs", "tech", "new-study.md"), "utf8")).toBe(
      "# Fresh Study\n",
    );

    // 3. Attempting to write a file that already exists in dirty main -> refuses fast-path, preserves existing!
    const wtOver = await worktrees.createWorktree({
      projectRoot: repoDir,
      ticketId: rOverwrite!.ticketId!,
      slug: "overwrite",
      targetBranch: plan.targetBranch,
      baseCommitSha: plan.baseCommitSha,
    });
    engine.assignWorkspace(rOverwrite!.ticketId!, {
      workspaceMode: "isolated_worktree",
      worktreePath: wtOver.worktreePath,
      branchName: wtOver.branchName,
      baseGitRef: wtOver.baseCommitSha,
      targetBranch: wtOver.targetBranch,
    });
    fs.mkdirSync(path.join(wtOver.worktreePath, "docs", "tech"), { recursive: true });
    fs.writeFileSync(
      path.join(wtOver.worktreePath, "docs", "tech", "existing.md"),
      "# OVERWRITTEN\n",
      "utf8",
    );
    git(wtOver.worktreePath, ["add", "docs/tech/existing.md"]);
    git(wtOver.worktreePath, ["commit", "-q", "-m", "docs: try overwrite existing"]);
    engine.workerReport(rOverwrite!.ticketId!, { state: "ready", summary: "attempted overwrite" });
    mergeQueue.enqueueMerge(rOverwrite!.ticketId!);
    const mOver = await mergeQueue.processTicketMerge(rOverwrite!.ticketId!, {
      projectRoot: repoDir,
    });
    expect(mOver.status).toBe("needs_human");
    expect(mOver.tier).toBe("L2");
    expect(fs.readFileSync(path.join(repoDir, "docs", "tech", "existing.md"), "utf8")).toBe(
      "# Existing doc\n",
    );

    // Explicit producer approval bypasses strict pure-research L2 guard and completes 3-way merge
    const mApproved = await mergeQueue.approveMerge(rOverwrite!.ticketId!, {
      projectRoot: repoDir,
    });
    expect(mApproved.status).toBe("merged");
    expect(fs.existsSync(wtOver.worktreePath)).toBe(false);
    expect(fs.readFileSync(path.join(repoDir, "docs", "tech", "existing.md"), "utf8")).toBe(
      "# OVERWRITTEN\n",
    );
    expect(fs.readFileSync(path.join(repoDir, "README.md"), "utf8")).toBe("# Dirty main\n");
  });

  it("auto-merges hydrated-node_modules research ticket and non-strict design planning ticket updates on dirty main without L2 escalation", async () => {
    const nmDir = path.join(repoDir, "node_modules", "pkg");
    fs.mkdirSync(nmDir, { recursive: true });
    fs.writeFileSync(path.join(nmDir, "index.js"), "module.exports = 1;\n", "utf8");
    fs.writeFileSync(path.join(repoDir, "README.md"), "# Dirty main active\n", "utf8");
    fs.mkdirSync(path.join(repoDir, "docs", "tech"), { recursive: true });
    fs.writeFileSync(path.join(repoDir, "docs", "tech", "existing.md"), "# Base v1\nline2\n", "utf8");

    const plan = await worktrees.planWorkspaceMode(repoDir, { allowDirtySnapshot: true });

    const [rResearchHydrated, rDesignPlan] = engine.routeBatch(projectId, [
      {
        kind: "accept",
        triggerId: "rh-1",
        title: "Unity 与 Web 能力包生态深度调研与规划",
        mandate: "开展调研并产出规划文档，不修改业务代码。",
        roleLabel: "Game Engine & AI Capability Researcher",
        taskType: "design",
      },
      {
        kind: "accept",
        triggerId: "dp-1",
        title: "能力体系调研与方案规划",
        mandate: "补充规划并更新 docs/tech/existing.md",
        roleLabel: "Game Designer",
        taskType: "design",
      },
    ]);

    // 1) Research ticket in hydrated worktree commits a single new research doc -> L0 auto-merged despite node_modules symlink
    const wtRes = await worktrees.createWorktree({
      projectRoot: repoDir,
      ticketId: rResearchHydrated!.ticketId!,
      slug: "res-hyd",
      targetBranch: plan.targetBranch,
      baseCommitSha: plan.baseCommitSha,
      snapshotUsed: plan.snapshotUsed,
    });
    expect(wtRes.hydratedNodeModules).toBe(true);
    engine.assignWorkspace(rResearchHydrated!.ticketId!, {
      workspaceMode: "isolated_worktree",
      worktreePath: wtRes.worktreePath,
      branchName: wtRes.branchName,
      baseGitRef: wtRes.baseCommitSha,
      targetBranch: wtRes.targetBranch,
    });
    fs.mkdirSync(path.join(wtRes.worktreePath, "docs", "tech"), { recursive: true });
    fs.writeFileSync(
      path.join(wtRes.worktreePath, "docs", "tech", "study-v1.md"),
      "# Ecosystem Study\n",
      "utf8",
    );
    git(wtRes.worktreePath, ["add", "docs/tech/study-v1.md"]);
    git(wtRes.worktreePath, ["commit", "-q", "-m", "docs: add ecosystem study"]);
    engine.workerReport(rResearchHydrated!.ticketId!, { state: "ready", summary: "study done" });
    mergeQueue.enqueueMerge(rResearchHydrated!.ticketId!);
    const mRes = await mergeQueue.processTicketMerge(rResearchHydrated!.ticketId!, {
      projectRoot: repoDir,
    });
    expect(mRes.status).toBe("merged");
    expect(mRes.tier).toBe("L0");
    expect(fs.existsSync(wtRes.worktreePath)).toBe(false);
    expect(fs.readFileSync(path.join(repoDir, "docs", "tech", "study-v1.md"), "utf8")).toBe(
      "# Ecosystem Study\n",
    );

    // 2) Non-strict design planning ticket updating an existing doc on dirty main -> falls through to 3-way merge (L0)
    const wtPlan = await worktrees.createWorktree({
      projectRoot: repoDir,
      ticketId: rDesignPlan!.ticketId!,
      slug: "des-plan",
      targetBranch: plan.targetBranch,
      baseCommitSha: plan.baseCommitSha,
      snapshotUsed: plan.snapshotUsed,
    });
    engine.assignWorkspace(rDesignPlan!.ticketId!, {
      workspaceMode: "isolated_worktree",
      worktreePath: wtPlan.worktreePath,
      branchName: wtPlan.branchName,
      baseGitRef: wtPlan.baseCommitSha,
      targetBranch: wtPlan.targetBranch,
    });
    fs.writeFileSync(
      path.join(wtPlan.worktreePath, "docs", "tech", "existing.md"),
      "# Base v2 Planned\nline2\n",
      "utf8",
    );
    git(wtPlan.worktreePath, ["add", "docs/tech/existing.md"]);
    git(wtPlan.worktreePath, ["commit", "-q", "-m", "docs: update planning doc"]);
    engine.workerReport(rDesignPlan!.ticketId!, { state: "ready", summary: "plan updated" });
    mergeQueue.enqueueMerge(rDesignPlan!.ticketId!);
    const mPlan = await mergeQueue.processTicketMerge(rDesignPlan!.ticketId!, {
      projectRoot: repoDir,
    });
    expect(mPlan.status).toBe("merged");
    expect(mPlan.tier).toBe("L0");
    expect(fs.existsSync(wtPlan.worktreePath)).toBe(false);
    expect(fs.readFileSync(path.join(repoDir, "docs", "tech", "existing.md"), "utf8")).toBe(
      "# Base v2 Planned\nline2\n",
    );
    expect(fs.readFileSync(path.join(repoDir, "README.md"), "utf8")).toBe("# Dirty main active\n");
  });

  it("defers isolated_worktree git merge with EffectLaterError while a serial_shared worker is actively running", async () => {
    const [res] = engine.routeBatch(projectId, [
      { kind: "accept", triggerId: "b1", title: "Isolated Feature", mandate: "Add feat.ts" },
    ]);
    const tid = res!.ticketId!;
    const wt = await worktrees.createWorktree({
      projectRoot: repoDir,
      ticketId: tid,
      slug: "feat",
      targetBranch: "main",
    });
    engine.assignWorkspace(tid, {
      workspaceMode: "isolated_worktree",
      worktreePath: wt.worktreePath,
      branchName: wt.branchName,
      baseGitRef: wt.baseCommitSha,
      targetBranch: "main",
    });
    fs.writeFileSync(path.join(wt.worktreePath, "feat.ts"), "export const ok = true;\n", "utf8");
    git(wt.worktreePath, ["add", "feat.ts"]);
    git(wt.worktreePath, ["commit", "-q", "-m", "feat: ok"]);
    engine.workerReport(tid, { state: "ready", summary: "done" });
    mergeQueue.enqueueMerge(tid);

    await expect(
      mergeQueue.processTicketMerge(tid, {
        projectRoot: repoDir,
        isMainWorkspaceBusy: () => true,
      }),
    ).rejects.toBeInstanceOf(EffectLaterError);

    expect(mergeQueue.getItem(tid)?.status).toBe("queued");
    expect(fs.existsSync(path.join(repoDir, "feat.ts"))).toBe(false);

    // Once serial_shared finishes (isMainWorkspaceBusy -> false), merge completes cleanly
    const merged = await mergeQueue.processTicketMerge(tid, {
      projectRoot: repoDir,
      isMainWorkspaceBusy: () => false,
    });
    expect(merged.status).toBe("merged");
    expect(fs.existsSync(path.join(repoDir, "feat.ts"))).toBe(true);
  });
});

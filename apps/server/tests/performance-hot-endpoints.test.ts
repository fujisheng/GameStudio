import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { openDatabase, runMigrations } from "../src/db/database.js";
import { scanProjectKnowledge } from "../src/services/project-knowledge-service.js";
import { TaskReportDiffService } from "../src/services/task-report-diff-service.js";
import { TaskReportService } from "../src/services/task-report-service.js";

function createGitRepoWithCommit(prefix: string): {
  repoDir: string;
  baseSha: string;
  headSha: string;
} {
  const repoDir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  execFileSync("git", ["init", "-b", "main"], { cwd: repoDir, stdio: "ignore" });
  execFileSync("git", ["config", "user.email", "test@gamestudio.local"], { cwd: repoDir });
  execFileSync("git", ["config", "user.name", "Test"], { cwd: repoDir });
  fs.writeFileSync(path.join(repoDir, "app.ts"), "export const v = 1;\n", "utf8");
  execFileSync("git", ["add", "-A"], { cwd: repoDir });
  execFileSync("git", ["commit", "-m", "base"], { cwd: repoDir, stdio: "ignore" });
  const baseSha = execFileSync("git", ["rev-parse", "HEAD"], {
    cwd: repoDir,
    encoding: "utf8",
  }).trim();

  fs.writeFileSync(path.join(repoDir, "app.ts"), "export const v = 2;\n", "utf8");
  fs.writeFileSync(path.join(repoDir, "extra.ts"), "export const extra = true;\n", "utf8");
  execFileSync("git", ["add", "-A"], { cwd: repoDir });
  execFileSync("git", ["commit", "-m", "feature"], { cwd: repoDir, stdio: "ignore" });
  const headSha = execFileSync("git", ["rev-parse", "HEAD"], {
    cwd: repoDir,
    encoding: "utf8",
  }).trim();
  return { repoDir, baseSha, headSha };
}

describe("Hot-endpoint caches and N+1 elimination", () => {
  const dirs: string[] = [];

  afterEach(() => {
    vi.restoreAllMocks();
    for (const d of dirs.splice(0)) {
      fs.rmSync(d, { recursive: true, force: true });
    }
  });

  it("caches parsed knowledge metadata by (mtimeMs, size) and immediately reflects direct fs.writeFileSync edits", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "gs-perf-kb-"));
    dirs.push(root);
    const docsTech = path.join(root, "docs", "tech");
    fs.mkdirSync(docsTech, { recursive: true });
    const docA = path.join(docsTech, "arch-a.md");
    const docB = path.join(docsTech, "arch-b.md");
    fs.writeFileSync(docA, "---\nstatus: canonical\n---\n# Architecture Alpha\n\nBody A\n", "utf8");
    fs.writeFileSync(docB, "---\nstatus: canonical\n---\n# Architecture Beta\n\nBody B\n", "utf8");

    const readSpy = vi.spyOn(fs, "readFileSync");
    const first = scanProjectKnowledge("proj-kb", root);
    expect(first.items.find((i) => i.path === "docs/tech/arch-a.md")?.title).toBe(
      "Architecture Alpha",
    );
    const readsAfterFirst = readSpy.mock.calls.filter(([p]) =>
      String(p).endsWith(".md"),
    ).length;
    expect(readsAfterFirst).toBeGreaterThanOrEqual(2);

    // Second scan on unchanged files should NOT re-read markdown files from disk
    readSpy.mockClear();
    const second = scanProjectKnowledge("proj-kb", root);
    const readsAfterSecond = readSpy.mock.calls.filter(([p]) =>
      String(p).endsWith(".md"),
    ).length;
    expect(readsAfterSecond).toBe(0);
    expect(second.items.find((i) => i.path === "docs/tech/arch-a.md")?.title).toBe(
      "Architecture Alpha",
    );

    // Direct external fs.writeFileSync (different size/mtime) MUST be reflected immediately on next scan
    fs.writeFileSync(
      docA,
      "---\nstatus: draft\n---\n# Architecture Alpha Revised\n\nUpdated body content with extra length\n",
      "utf8",
    );
    const third = scanProjectKnowledge("proj-kb", root);
    const updated = third.items.find((i) => i.path === "docs/tech/arch-a.md");
    expect(updated?.title).toBe("Architecture Alpha Revised");
    expect(updated?.docStatus).toBe("draft");
  });

  it("getTaskReport fetches only the target task and matches listProjectTaskReports 1:1", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gs-perf-rep-"));
    dirs.push(dir);
    const db = openDatabase(dir);
    runMigrations(db);
    try {
      const now = Date.now();
      db.prepare(
        `INSERT INTO projects (id, slug, name, description, engine_type, created_at, updated_at)
         VALUES ('proj-r', 'proj-r', 'ReportProj', '', 'web', ?, ?)`,
      ).run(now, now);

      for (let i = 1; i <= 10; i += 1) {
        const id = `tkt-r-${i}`;
        db.prepare(
          `INSERT INTO scheduling_tickets (id, project_id, title, mandate, status, created_at, updated_at)
           VALUES (?, 'proj-r', ?, ?, 'merged', ?, ?)`,
        ).run(id, `Task ${i}`, `Mandate ${i}`, now - i * 1000, now - i * 500);
        db.prepare(
          `INSERT INTO orca_worker_jobs (
             id, project_id, role_label, task_title, spec_md, agent_id, status,
             result_summary, created_at, updated_at, finished_at
           ) VALUES (?, 'proj-r', '开发', ?, ?, 'codex', 'done', ?, ?, ?, ?)`,
        ).run(id, `Task ${i}`, `Spec ${i}`, `Summary ${i}`, now - i * 1000, now - i * 500, now - i * 400);
      }

      const service = new TaskReportService(db);
      const listRes = service.listProjectTaskReports("proj-r", null);
      const expected = listRes.reports.find((r) => r.taskId === "tkt-r-5");
      expect(expected).toBeDefined();

      const prepareSpy = vi.spyOn(db, "prepare");
      const single = service.getTaskReport("proj-r", "tkt-r-5", null);
      expect(single).toEqual(expected);

      // Should query by specific task id rather than scanning all project worker jobs/reports
      const sqls = prepareSpy.mock.calls.map(([sql]) => String(sql)).join("\n");
      expect(sqls).not.toMatch(/FROM orca_worker_jobs\s+WHERE project_id = \?\s+AND archived_at IS NULL/i);
    } finally {
      db.close();
    }
  });

  it("caches immutable commit_range git manifests in TaskReportDiffService while never caching live worktrees", () => {
    const dbDir = fs.mkdtempSync(path.join(os.tmpdir(), "gs-perf-diffdb-"));
    dirs.push(dbDir);
    const { repoDir, baseSha, headSha } = createGitRepoWithCommit("gs-perf-diffrepo-");
    dirs.push(repoDir);

    const db = openDatabase(dbDir);
    runMigrations(db);
    try {
      const now = Date.now();
      db.prepare(
        `INSERT INTO projects (id, slug, name, description, engine_type, created_at, updated_at)
         VALUES ('proj-d', 'proj-d', 'DiffProj', '', 'web', ?, ?)`,
      ).run(now, now);

      // 1. Merged commit task (immutable)
      db.prepare(
        `INSERT INTO scheduling_tickets (
           id, project_id, title, mandate, status, base_git_ref, merge_commit_sha, target_branch, created_at, updated_at
         ) VALUES ('tkt-merged', 'proj-d', 'Merged', 'M', 'merged', ?, ?, 'main', ?, ?)`,
      ).run(baseSha, headSha, now, now);

      // 2. Live worktree task (mutable)
      db.prepare(
        `INSERT INTO scheduling_tickets (
           id, project_id, title, mandate, status, worktree_path, base_git_ref, target_branch, created_at, updated_at
         ) VALUES ('tkt-live', 'proj-d', 'Live', 'M', 'running', ?, ?, 'main', ?, ?)`,
      ).run(repoDir, baseSha, now, now);

      const diffService = new TaskReportDiffService(db);
      const collectSpy = vi.spyOn(
        diffService as unknown as {
          computeGitEntriesUncached?: (...args: unknown[]) => unknown;
        },
        "computeGitEntriesUncached",
      );

      const m1 = diffService.listDiffFiles({
        projectId: "proj-d",
        taskId: "tkt-merged",
        workspaceRoot: repoDir,
        reportChangedFiles: [],
      });
      const f1 = diffService.getFileDiff({
        projectId: "proj-d",
        taskId: "tkt-merged",
        workspaceRoot: repoDir,
        reportChangedFiles: [],
        query: { path: "app.ts", contextLines: 3, startLine: 0, maxLines: 200 },
      });
      expect(m1.files.some((f) => f.path === "app.ts")).toBe(true);
      expect(f1.state).toBe("ok");
      expect(collectSpy).toHaveBeenCalledTimes(1);

      // Live worktree must NEVER serve stale cached entries when a new untracked file appears
      const live1 = diffService.listDiffFiles({
        projectId: "proj-d",
        taskId: "tkt-live",
        workspaceRoot: repoDir,
        reportChangedFiles: [],
      });
      expect(live1.files.some((f) => f.path === "brand-new.ts")).toBe(false);

      fs.writeFileSync(path.join(repoDir, "brand-new.ts"), "export const fresh = 1;\n", "utf8");
      const live2 = diffService.listDiffFiles({
        projectId: "proj-d",
        taskId: "tkt-live",
        workspaceRoot: repoDir,
        reportChangedFiles: [],
      });
      expect(live2.files.some((f) => f.path === "brand-new.ts")).toBe(true);
    } finally {
      db.close();
    }
  });

  it("reuses single-pass scanProjectKnowledge outLinked and preserves producedByJobId on governance.excludedItems", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gs-perf-excluded-"));
    dirs.push(dir);
    const qaDir = path.join(dir, "docs", "qa");
    fs.mkdirSync(qaDir, { recursive: true });
    fs.writeFileSync(
      path.join(qaDir, "temp-smoke-note.md"),
      "---\nwiki: false\ndoc_type: process_artifact\n---\n# Temp Smoke Note\n",
      "utf8",
    );
    const now = Date.now();
    const outLinked = new Map();
    const listing = scanProjectKnowledge(
      "proj-ex",
      dir,
      [
        {
          id: "tkt-qa-1",
          roleLabel: "QA测试",
          taskTitle: "QA Smoke",
          specMd: "Run smoke",
          resultSummary: "Produced docs/qa/temp-smoke-note.md",
          status: "done",
          startedAt: now - 5000,
          createdAt: now - 5000,
          finishedAt: now,
        },
      ],
      { admission: "all", outLinked } as never,
    );
    const excluded = listing.governance?.excludedItems.find(
      (e) => e.path === "docs/qa/temp-smoke-note.md",
    );
    expect(excluded?.producedByJobId).toBe("tkt-qa-1");
    expect(outLinked.get("tkt-qa-1")?.deliverables.some((d: { path: string }) => d.path === "docs/qa/temp-smoke-note.md")).toBe(true);
  });

  it("does not cache non-40-char symbolic refs or failed git diffs in TaskReportDiffService", () => {
    const dbDir = fs.mkdtempSync(path.join(os.tmpdir(), "gs-perf-diffguard-"));
    dirs.push(dbDir);
    const { repoDir, baseSha, headSha } = createGitRepoWithCommit("gs-perf-diffguard-repo-");
    dirs.push(repoDir);

    const db = openDatabase(dbDir);
    runMigrations(db);
    try {
      const now = Date.now();
      db.prepare(
        `INSERT INTO projects (id, slug, name, description, engine_type, created_at, updated_at)
         VALUES ('proj-dg', 'proj-dg', 'DiffGuardProj', '', 'web', ?, ?)`,
      ).run(now, now);

      // Task using symbolic base_git_ref ("HEAD~1") and merge_commit_sha ("HEAD") — NOT 40-char immutable SHAs
      db.prepare(
        `INSERT INTO scheduling_tickets (
           id, project_id, title, mandate, status, base_git_ref, merge_commit_sha, target_branch, created_at, updated_at
         ) VALUES ('tkt-sym', 'proj-dg', 'Sym', 'M', 'merged', 'HEAD~1', 'HEAD', 'main', ?, ?)`,
      ).run(now, now);

      // Task using full 40-char immutable SHAs
      db.prepare(
        `INSERT INTO scheduling_tickets (
           id, project_id, title, mandate, status, base_git_ref, merge_commit_sha, target_branch, created_at, updated_at
         ) VALUES ('tkt-sha', 'proj-dg', 'Sha', 'M', 'merged', ?, ?, 'main', ?, ?)`,
      ).run(baseSha, headSha, now, now);

      const diffService = new TaskReportDiffService(db);
      const computeSpy = vi.spyOn(
        diffService as unknown as {
          computeGitEntriesUncached: (ctx: unknown) => { entries: unknown[]; cacheable: boolean } | unknown[];
        },
        "computeGitEntriesUncached",
      );

      // 1. Symbolic refs must NOT be cached across calls
      diffService.listDiffFiles({
        projectId: "proj-dg",
        taskId: "tkt-sym",
        workspaceRoot: repoDir,
        reportChangedFiles: [],
      });
      diffService.listDiffFiles({
        projectId: "proj-dg",
        taskId: "tkt-sym",
        workspaceRoot: repoDir,
        reportChangedFiles: [],
      });
      expect(computeSpy).toHaveBeenCalledTimes(2);

      // 2. Transient failed git diff (cacheable: false) must NOT poison the cache for a 40-char SHA range
      computeSpy.mockClear();
      computeSpy.mockReturnValueOnce({ entries: [], cacheable: false });
      const firstFailed = diffService.listDiffFiles({
        projectId: "proj-dg",
        taskId: "tkt-sha",
        workspaceRoot: repoDir,
        reportChangedFiles: [],
      });
      expect(firstFailed.files).toHaveLength(0);

      // Second call must retry and compute real entries instead of serving the cached empty array
      const secondRecovered = diffService.listDiffFiles({
        projectId: "proj-dg",
        taskId: "tkt-sha",
        workspaceRoot: repoDir,
        reportChangedFiles: [],
      });
      expect(computeSpy).toHaveBeenCalledTimes(2);
      expect(secondRecovered.files.some((f) => f.path === "app.ts")).toBe(true);
    } finally {
      db.close();
    }
  });
});

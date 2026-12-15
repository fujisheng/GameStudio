import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildServer } from "../src/app.js";
import { loadServerConfig } from "../src/config.js";
import { FakeAcpDriver } from "./helpers/fake-acp-driver.js";

const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=",
  "base64",
);

const tempDirs: string[] = [];
const cleanups: Array<() => Promise<void>> = [];

function createTempDir(prefix = "gs-diff-test-"): string {
  const base = fs.existsSync("/Volumes/FData/MacStorage/Temporary/gamestudio")
    ? "/Volumes/FData/MacStorage/Temporary/gamestudio"
    : os.tmpdir();
  const dir = fs.mkdtempSync(path.join(base, prefix));
  tempDirs.push(dir);
  return dir;
}

function git(cwd: string, args: string[]): string {
  return execFileSync("git", ["-c", "core.quotepath=false", ...args], {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
  }).trim();
}

function initGitRepo(dir: string): string {
  git(dir, ["init", "-b", "main"]);
  git(dir, ["config", "user.name", "Test Bot"]);
  git(dir, ["config", "user.email", "test@gamestudio.local"]);
  fs.mkdirSync(path.join(dir, "src"), { recursive: true });
  fs.mkdirSync(path.join(dir, "assets"), { recursive: true });
  fs.writeFileSync(
    path.join(dir, "src/app.ts"),
    ["line 1", "line 2", "line 3", "line 4", "line 5", ""].join("\n"),
    "utf8",
  );
  fs.writeFileSync(path.join(dir, "src/unchanged.ts"), "export const stable = 1;\n", "utf8");
  fs.writeFileSync(path.join(dir, "src/to-delete.ts"), "export const oldFn = () => 1;\n", "utf8");
  fs.writeFileSync(path.join(dir, "src/empty-to-delete.ts"), "", "utf8");
  fs.writeFileSync(
    path.join(dir, "src/pure-rename-old.ts"),
    [
      "export function keepLogic(a: number, b: number) {",
      "  const sum = a + b;",
      "  return sum * 2;",
      "}",
      "",
    ].join("\n"),
    "utf8",
  );
  fs.writeFileSync(
    path.join(dir, "src/edit-rename-old.ts"),
    [
      "export function computeScore(x: number) {",
      "  const base = x + 10;",
      "  const bonus = base * 2;",
      "  const clamp = Math.max(0, bonus);",
      "  return clamp;",
      "}",
      "",
    ].join("\n"),
    "utf8",
  );
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-m", "chore: initial commit"]);
  return git(dir, ["rev-parse", "HEAD"]);
}

afterEach(async () => {
  while (cleanups.length > 0) {
    await cleanups.pop()!();
  }
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

async function setupServer() {
  const dataDir = createTempDir("gs-diff-srv-");
  const config = loadServerConfig({
    STUDIO_DATA_DIR: dataDir,
    STUDIO_HOST: "127.0.0.1",
    STUDIO_PORT: "0",
    STUDIO_ADMIN_USERNAME: "admin",
    STUDIO_ADMIN_PASSWORD: "test-password-123",
    STUDIO_TOKEN_SECRET: "diff-secret-0123456789abcdef",
  });
  const server = await buildServer(config, {
    runtimeDriver: new FakeAcpDriver(),
  });
  await server.app.ready();
  cleanups.push(async () => {
    await server.close();
  });

  const loginRes = await server.app.inject({
    method: "POST",
    url: "/api/auth/login",
    payload: { username: "admin", password: "test-password-123" },
  });
  const rawSetCookie = loginRes.headers["set-cookie"];
  const firstCookie = Array.isArray(rawSetCookie)
    ? (rawSetCookie[0] ?? "")
    : typeof rawSetCookie === "string"
      ? rawSetCookie
      : "";
  const cookie = firstCookie.split(";")[0] ?? "";
  const token = cookie.replace(/^studio_session=/, "");
  return { server, cookie, token };
}

async function createProject(
  server: Awaited<ReturnType<typeof setupServer>>["server"],
  cookie: string,
  workspace: string,
  name = "DiffTestProj",
) {
  const res = await server.app.inject({
    method: "POST",
    url: "/api/dispatch/projects",
    headers: { cookie },
    payload: {
      name,
      idea: "测试任务报告文件 Diff 查看",
      localPath: workspace,
      autoStart: false,
    },
  });
  expect(res.statusCode).toBe(201);
  return (res.json() as { project: { id: string } }).project;
}

function seedTicketAndJob(
  server: Awaited<ReturnType<typeof setupServer>>["server"],
  params: {
    projectId: string;
    taskId: string;
    title?: string;
    status?: string;
    ticketStatus?: string;
    worktreePath?: string | null;
    branchName?: string | null;
    baseGitRef?: string | null;
    targetBranch?: string | null;
    mergeCommitSha?: string | null;
    changedFiles?: string[];
  },
) {
  const now = Date.now();
  server.db
    .prepare(
      `INSERT INTO orca_worker_jobs (
         id, project_id, task_title, role_label, agent_id, model_id,
         worktree_mode, spec_md, status, result_summary, created_at, updated_at, finished_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      params.taskId,
      params.projectId,
      params.title ?? `Task ${params.taskId}`,
      "Frontend",
      "codex",
      "gpt-5",
      "isolated_worktree",
      "Spec",
      params.status ?? "done",
      "Done",
      now - 10_000,
      now,
      now,
    );

  if (params.ticketStatus !== undefined) {
    server.db
      .prepare(
        `INSERT INTO scheduling_tickets (
           id, project_id, title, mandate, role_label, status, workspace_mode,
           worktree_path, branch_name, base_git_ref, target_branch, merge_commit_sha,
           created_at, updated_at, ended_at
         ) VALUES (?, ?, ?, ?, ?, ?, 'isolated_worktree', ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        params.taskId,
        params.projectId,
        params.title ?? `Task ${params.taskId}`,
        "Mandate",
        "Frontend",
        params.ticketStatus,
        params.worktreePath ?? null,
        params.branchName ?? null,
        params.baseGitRef ?? null,
        params.targetBranch ?? "main",
        params.mergeCommitSha ?? null,
        now - 10_000,
        now,
        now,
      );
  }

  server.db
    .prepare(
      `INSERT INTO task_reports (
         task_id, project_id, title, role_label, source, executive_summary,
         implementation_json, created_at, updated_at
       ) VALUES (?, ?, ?, ?, 'structured', ?, ?, ?, ?)`,
    )
    .run(
      params.taskId,
      params.projectId,
      params.title ?? `Task ${params.taskId}`,
      "Frontend",
      "执行摘要",
      JSON.stringify({
        approach: "按 TDD 实现",
        steps: ["编写单测", "完成实现"],
        changedFiles: params.changedFiles ?? [],
      }),
      now - 5_000,
      now,
    );
}

describe("Task Report Git Diff Service & HTTP API", () => {
  it("1. lists and inspects added, modified, deleted, renamed (pure & edited), binary, image, Chinese-named, and oversized files on a --no-ff merge commit", async () => {
    const workspace = createTempDir("gs-diff-noff-");
    const baseSha = initGitRepo(workspace);

    git(workspace, ["checkout", "-b", "gs/ticket/tkt-noff", baseSha]);
    // Modified file
    fs.writeFileSync(
      path.join(workspace, "src/app.ts"),
      ["line 1", "line 2 updated", "line 3", "line 4", "line 5", "line 6 added", ""].join(
        "\n",
      ),
      "utf8",
    );
    // Added normal + added empty + Chinese filename
    fs.writeFileSync(
      path.join(workspace, "src/new-feature.ts"),
      "export const feature = true;\nexport const version = 2;\n",
      "utf8",
    );
    fs.writeFileSync(path.join(workspace, "src/empty-new.ts"), "", "utf8");
    fs.writeFileSync(
      path.join(workspace, "src/中文文件.ts"),
      "export const label = '中文';\n",
      "utf8",
    );
    // Deleted normal + deleted empty
    fs.unlinkSync(path.join(workspace, "src/to-delete.ts"));
    fs.unlinkSync(path.join(workspace, "src/empty-to-delete.ts"));
    // Pure rename (100%)
    fs.renameSync(
      path.join(workspace, "src/pure-rename-old.ts"),
      path.join(workspace, "src/pure-rename-new.ts"),
    );
    // Edited rename
    fs.unlinkSync(path.join(workspace, "src/edit-rename-old.ts"));
    fs.writeFileSync(
      path.join(workspace, "src/edit-rename-new.ts"),
      [
        "export function computeScore(x: number) {",
        "  const base = x + 20;",
        "  const bonus = base * 2;",
        "  const clamp = Math.max(0, bonus);",
        "  return clamp;",
        "}",
        "",
      ].join("\n"),
      "utf8",
    );
    // Binary non-image + image
    fs.writeFileSync(
      path.join(workspace, "assets/data.bin"),
      Buffer.from([0x00, 0x01, 0x02, 0xff, 0x00, 0x41]),
    );
    fs.writeFileSync(path.join(workspace, "assets/badge.png"), TINY_PNG);
    // Oversized text file (1700 lines)
    const bigLines = Array.from({ length: 1700 }, (_, i) => `export const row_${i} = ${i};`);
    fs.writeFileSync(path.join(workspace, "src/huge.ts"), bigLines.join("\n") + "\n", "utf8");

    git(workspace, ["add", "-A"]);
    git(workspace, ["commit", "-m", "feat: worker changes"]);
    git(workspace, ["checkout", "main"]);
    git(workspace, ["merge", "--no-ff", "-m", "Merge ticket tkt-noff", "gs/ticket/tkt-noff"]);
    const mergeSha = git(workspace, ["rev-parse", "HEAD"]);
    git(workspace, ["branch", "-D", "gs/ticket/tkt-noff"]);

    const { server, cookie, token } = await setupServer();
    const project = await createProject(server, cookie, workspace);
    seedTicketAndJob(server, {
      projectId: project.id,
      taskId: "tkt-noff",
      ticketStatus: "merged",
      branchName: null,
      baseGitRef: baseSha,
      mergeCommitSha: mergeSha,
      changedFiles: [
        "src/app.ts",
        "src/unchanged.ts", // listed in report but untouched in git
        "src/edit-rename-new.ts",
      ],
    });

    const manifestRes = await server.app.inject({
      method: "GET",
      url: `/api/projects/${project.id}/task-reports/tkt-noff/diff-files`,
      headers: { cookie },
    });
    expect(manifestRes.statusCode).toBe(200);
    const manifest = manifestRes.json() as {
      sourceKind: string;
      files: Array<{
        path: string;
        oldPath?: string | null;
        status: string;
        additions: number;
        deletions: number;
        isBinary: boolean;
        isImage: boolean;
        similarity?: number | null;
        inReport: boolean;
        inGit: boolean;
      }>;
    };
    expect(manifest.sourceKind).toBe("merge_commit");

    const byPath = new Map(manifest.files.map((f) => [f.path, f]));
    expect(byPath.get("src/app.ts")).toMatchObject({
      status: "modified",
      additions: 2,
      deletions: 1,
      inReport: true,
      inGit: true,
    });
    expect(byPath.get("src/unchanged.ts")).toMatchObject({
      status: "unchanged",
      additions: 0,
      deletions: 0,
      inReport: true,
      inGit: false,
    });
    expect(byPath.get("src/new-feature.ts")?.status).toBe("added");
    expect(byPath.get("src/to-delete.ts")?.status).toBe("deleted");
    expect(byPath.get("src/中文文件.ts")?.status).toBe("added");
    expect(byPath.get("src/pure-rename-new.ts")).toMatchObject({
      status: "renamed",
      oldPath: "src/pure-rename-old.ts",
      similarity: 100,
    });
    expect(byPath.get("src/edit-rename-new.ts")).toMatchObject({
      status: "renamed",
      oldPath: "src/edit-rename-old.ts",
      inReport: true,
      inGit: true,
    });
    expect(byPath.get("assets/data.bin")).toMatchObject({
      status: "added",
      isBinary: true,
      isImage: false,
    });
    expect(byPath.get("assets/badge.png")).toMatchObject({
      status: "added",
      isBinary: true,
      isImage: true,
    });

    // 1a. Modified file diff with context + line numbers
    const modDiffRes = await server.app.inject({
      method: "GET",
      url: `/api/projects/${project.id}/task-reports/tkt-noff/diff?path=src/app.ts`,
      headers: { cookie },
    });
    expect(modDiffRes.statusCode).toBe(200);
    const modDiff = modDiffRes.json() as {
      state: string;
      additions: number;
      deletions: number;
      hunks: Array<{
        lines: Array<{
          type: string;
          oldLine: number | null;
          newLine: number | null;
          content: string;
        }>;
      }>;
    };
    expect(modDiff.state).toBe("ok");
    expect(modDiff.additions).toBe(2);
    expect(modDiff.deletions).toBe(1);
    const allLines = modDiff.hunks.flatMap((h) => h.lines);
    expect(allLines.some((l) => l.type === "context" && l.content === "line 1")).toBe(true);
    expect(
      allLines.some(
        (l) => l.type === "delete" && l.oldLine === 2 && l.content === "line 2",
      ),
    ).toBe(true);
    expect(
      allLines.some(
        (l) => l.type === "add" && l.newLine === 2 && l.content === "line 2 updated",
      ),
    ).toBe(true);

    // 1b. Empty added & empty deleted files -> explicit unchanged state with message
    const emptyNewRes = await server.app.inject({
      method: "GET",
      url: `/api/projects/${project.id}/task-reports/tkt-noff/diff?path=src/empty-new.ts`,
      headers: { cookie },
    });
    expect(emptyNewRes.statusCode).toBe(200);
    expect(emptyNewRes.json().state).toBe("unchanged");
    expect(emptyNewRes.json().message).toBeTruthy();

    const emptyDelRes = await server.app.inject({
      method: "GET",
      url: `/api/projects/${project.id}/task-reports/tkt-noff/diff?path=src/empty-to-delete.ts`,
      headers: { cookie },
    });
    expect(emptyDelRes.statusCode).toBe(200);
    expect(emptyDelRes.json().state).toBe("unchanged");

    // 1c. Pure rename 100% + edited rename (resolvable via oldPath or "old -> new")
    const pureRenRes = await server.app.inject({
      method: "GET",
      url: `/api/projects/${project.id}/task-reports/tkt-noff/diff?path=src/pure-rename-new.ts`,
      headers: { cookie },
    });
    expect(pureRenRes.json()).toMatchObject({
      state: "unchanged",
      status: "renamed",
      oldPath: "src/pure-rename-old.ts",
      path: "src/pure-rename-new.ts",
      similarity: 100,
    });
    expect(pureRenRes.json().message).toContain("未修改代码内容");

    const editRenViaArrow = await server.app.inject({
      method: "GET",
      url: `/api/projects/${project.id}/task-reports/tkt-noff/diff?path=${encodeURIComponent("src/edit-rename-old.ts -> src/edit-rename-new.ts")}`,
      headers: { cookie },
    });
    expect(editRenViaArrow.json()).toMatchObject({
      state: "ok",
      status: "renamed",
      oldPath: "src/edit-rename-old.ts",
      path: "src/edit-rename-new.ts",
    });

    // 1d. Chinese filename diff
    const cnRes = await server.app.inject({
      method: "GET",
      url: `/api/projects/${project.id}/task-reports/tkt-noff/diff?path=${encodeURIComponent("src/中文文件.ts")}`,
      headers: { cookie },
    });
    expect(cnRes.json().state).toBe("ok");
    expect(cnRes.json().path).toBe("src/中文文件.ts");

    // 1e. Binary non-image + image + /diff-raw with cookie & ?sessionToken=
    const binRes = await server.app.inject({
      method: "GET",
      url: `/api/projects/${project.id}/task-reports/tkt-noff/diff?path=assets/data.bin`,
      headers: { cookie },
    });
    expect(binRes.json()).toMatchObject({
      state: "binary",
      isBinary: true,
      isImage: false,
      newSizeBytes: 6,
      imagePreviewUrl: null,
    });

    const imgRes = await server.app.inject({
      method: "GET",
      url: `/api/projects/${project.id}/task-reports/tkt-noff/diff?path=assets/badge.png`,
      headers: { cookie },
    });
    const imgJson = imgRes.json() as {
      state: string;
      isBinary: boolean;
      isImage: boolean;
      mimeType: string;
      imagePreviewUrl: string;
    };
    expect(imgJson).toMatchObject({
      state: "binary",
      isBinary: true,
      isImage: true,
      mimeType: "image/png",
    });
    expect(imgJson.imagePreviewUrl).toContain("/diff-raw");

    const rawRes = await server.app.inject({
      method: "GET",
      url: `${imgJson.imagePreviewUrl}&sessionToken=${encodeURIComponent(token)}`,
    });
    expect(rawRes.statusCode).toBe(200);
    expect(rawRes.headers["content-type"]).toBe("image/png");
    expect(rawRes.headers["x-content-type-options"]).toBe("nosniff");
    expect(rawRes.headers["content-security-policy"]).toContain("sandbox");
    expect(Buffer.compare(rawRes.rawPayload, TINY_PNG)).toBe(0);

    // 1f. Oversized file guard + on-demand paged loading
    const hugeDefaultRes = await server.app.inject({
      method: "GET",
      url: `/api/projects/${project.id}/task-reports/tkt-noff/diff?path=src/huge.ts`,
      headers: { cookie },
    });
    expect(hugeDefaultRes.json()).toMatchObject({
      state: "too_large",
      hunks: [],
    });
    expect(hugeDefaultRes.json().totalLines).toBeGreaterThan(1500);

    const page1Res = await server.app.inject({
      method: "GET",
      url: `/api/projects/${project.id}/task-reports/tkt-noff/diff?path=src/huge.ts&forceLarge=true&offsetLines=0&maxLines=250`,
      headers: { cookie },
    });
    const page1 = page1Res.json();
    expect(page1.state).toBe("ok");
    expect(page1.loadedStartLine).toBe(0);
    expect(page1.loadedLineCount).toBe(250);
    expect(page1.hasMoreLines).toBe(true);

    const page2Res = await server.app.inject({
      method: "GET",
      url: `/api/projects/${project.id}/task-reports/tkt-noff/diff?path=src/huge.ts&forceLarge=true&offsetLines=250&maxLines=250`,
      headers: { cookie },
    });
    const page2 = page2Res.json();
    expect(page2.state).toBe("ok");
    expect(page2.loadedStartLine).toBe(250);
    expect(page2.loadedLineCount).toBe(250);
    const p1Last = page1.hunks.flatMap((h: { lines: Array<{ newLine: number }> }) => h.lines).at(-1);
    const p2First = page2.hunks.flatMap((h: { lines: Array<{ newLine: number }> }) => h.lines).at(0);
    expect(p2First.newLine).toBe(p1Last.newLine + 1);

    // 1g. Report-listed unchanged file
    const unchangedRes = await server.app.inject({
      method: "GET",
      url: `/api/projects/${project.id}/task-reports/tkt-noff/diff?path=src/unchanged.ts`,
      headers: { cookie },
    });
    expect(unchangedRes.json()).toMatchObject({
      state: "unchanged",
      status: "unchanged",
    });

    // 1h. Path traversal & .git rejection
    for (const badPath of ["../outside.txt", "/etc/passwd", ".git/config"]) {
      const badRes = await server.app.inject({
        method: "GET",
        url: `/api/projects/${project.id}/task-reports/tkt-noff/diff?path=${encodeURIComponent(badPath)}`,
        headers: { cookie },
      });
      expect(badRes.statusCode).toBe(200);
      expect(badRes.json().state).toBe("permission_denied");
    }
  });

  it("2. handles dirty-main 3-way merge commits, squash merges, live worktrees (with EACCES), and unmerged branches", async () => {
    const workspace = createTempDir("gs-diff-modes-");
    const baseSha = initGitRepo(workspace);

    // 2A. Dirty-main 3-way merge commit:
    // main has unrelated commit; worker branches from baseSha; snapshot commit becomes parent2
    git(workspace, ["checkout", "-b", "gs/ticket/tkt-dirty", baseSha]);
    fs.writeFileSync(path.join(workspace, "src/dirty-worker.ts"), "export const w = 1;\n", "utf8");
    git(workspace, ["add", "src/dirty-worker.ts"]);
    git(workspace, ["commit", "-m", "feat: dirty worker commit"]);

    // Create a detached snapshot commit simulating createWorkspaceSnapshotCommit
    git(workspace, ["checkout", "--detach", baseSha]);
    fs.writeFileSync(path.join(workspace, "src/unrelated-main.ts"), "export const mainDirty = 1;\n", "utf8");
    git(workspace, ["add", "src/unrelated-main.ts"]);
    git(workspace, ["commit", "-m", "gamestudio: read-only workspace snapshot"]);
    const snapSha = git(workspace, ["rev-parse", "HEAD"]);

    git(workspace, ["checkout", "gs/ticket/tkt-dirty"]);
    git(workspace, [
      "merge",
      "--no-ff",
      "-m",
      "Merge live workspace snapshot into gs/ticket/tkt-dirty",
      snapSha,
    ]);
    const dirtyMergedWtHead = git(workspace, ["rev-parse", "HEAD"]);
    git(workspace, ["checkout", "main"]);
    git(workspace, ["branch", "-D", "gs/ticket/tkt-dirty"]);

    // 2B. Squash merge commit
    git(workspace, ["checkout", "-b", "gs/ticket/tkt-squash", "main"]);
    fs.writeFileSync(path.join(workspace, "src/squash-file.ts"), "export const sq = 1;\n", "utf8");
    git(workspace, ["add", "src/squash-file.ts"]);
    git(workspace, ["commit", "-m", "wip: part 1"]);
    fs.writeFileSync(path.join(workspace, "src/squash-file.ts"), "export const sq = 2;\n", "utf8");
    git(workspace, ["add", "src/squash-file.ts"]);
    git(workspace, ["commit", "-m", "wip: part 2"]);
    git(workspace, ["checkout", "main"]);
    git(workspace, ["merge", "--squash", "gs/ticket/tkt-squash"]);
    git(workspace, ["commit", "-m", "feat(tkt-squash): Squash task"]);
    const squashSha = git(workspace, ["rev-parse", "HEAD"]);
    git(workspace, ["branch", "-D", "gs/ticket/tkt-squash"]);

    // 2C. Unmerged branch (no mergeCommitSha, no worktree, branch still alive)
    git(workspace, ["checkout", "-b", "gs/ticket/tkt-branch", squashSha]);
    fs.writeFileSync(path.join(workspace, "src/branch-only.ts"), "export const br = 1;\n", "utf8");
    git(workspace, ["add", "src/branch-only.ts"]);
    git(workspace, ["commit", "-m", "feat: branch only"]);
    git(workspace, ["checkout", "main"]);

    // 2D. Live isolated worktree with committed, unstaged, untracked, and chmod 000 files
    const wtDir = path.join(workspace, ".gamestudio/worktrees/tkt-wt");
    fs.mkdirSync(path.dirname(wtDir), { recursive: true });
    git(workspace, ["worktree", "add", "-b", "gs/ticket/tkt-wt", wtDir, "main"]);
    fs.writeFileSync(path.join(wtDir, "src/wt-committed.ts"), "export const c = 1;\n", "utf8");
    git(wtDir, ["add", "src/wt-committed.ts"]);
    git(wtDir, ["commit", "-m", "feat: wt committed"]);
    fs.writeFileSync(
      path.join(wtDir, "src/app.ts"),
      ["line 1", "line 2 wt-unstaged", "line 3", "line 4", "line 5", ""].join("\n"),
      "utf8",
    );
    fs.writeFileSync(path.join(wtDir, "src/wt-untracked.ts"), "export const u = 1;\n", "utf8");
    const lockedPath = path.join(wtDir, "src/locked-secret.ts");
    fs.writeFileSync(lockedPath, "secret\n", "utf8");

    const { server, cookie } = await setupServer();
    const project = await createProject(server, cookie, workspace);

    seedTicketAndJob(server, {
      projectId: project.id,
      taskId: "tkt-dirty",
      ticketStatus: "merged",
      baseGitRef: baseSha,
      mergeCommitSha: dirtyMergedWtHead,
      changedFiles: ["src/dirty-worker.ts"],
    });
    seedTicketAndJob(server, {
      projectId: project.id,
      taskId: "tkt-squash",
      ticketStatus: "merged",
      baseGitRef: baseSha,
      mergeCommitSha: squashSha,
      changedFiles: ["src/squash-file.ts"],
    });
    seedTicketAndJob(server, {
      projectId: project.id,
      taskId: "tkt-branch",
      ticketStatus: "ready_to_merge",
      branchName: "gs/ticket/tkt-branch",
      baseGitRef: squashSha,
      changedFiles: ["src/branch-only.ts"],
    });
    seedTicketAndJob(server, {
      projectId: project.id,
      taskId: "tkt-wt",
      ticketStatus: "running",
      worktreePath: wtDir,
      branchName: "gs/ticket/tkt-wt",
      baseGitRef: squashSha,
      changedFiles: ["src/wt-committed.ts", "src/app.ts", "src/wt-untracked.ts"],
    });

    // Dirty-main 3-way merge shows ONLY worker's file, NOT unrelated-main.ts
    const dirtyManifest = (
      await server.app.inject({
        method: "GET",
        url: `/api/projects/${project.id}/task-reports/tkt-dirty/diff-files`,
        headers: { cookie },
      })
    ).json();
    expect(dirtyManifest.sourceKind).toBe("merge_commit");
    const dirtyPaths = dirtyManifest.files.map((f: { path: string }) => f.path);
    expect(dirtyPaths).toContain("src/dirty-worker.ts");
    expect(dirtyPaths).not.toContain("src/unrelated-main.ts");

    // Squash merge
    const squashDiff = (
      await server.app.inject({
        method: "GET",
        url: `/api/projects/${project.id}/task-reports/tkt-squash/diff?path=src/squash-file.ts`,
        headers: { cookie },
      })
    ).json();
    expect(squashDiff.state).toBe("ok");
    expect(squashDiff.additions).toBe(1);

    // Unmerged branch
    const branchManifest = (
      await server.app.inject({
        method: "GET",
        url: `/api/projects/${project.id}/task-reports/tkt-branch/diff-files`,
        headers: { cookie },
      })
    ).json();
    expect(branchManifest.sourceKind).toBe("branch");
    expect(branchManifest.files.map((f: { path: string }) => f.path)).toContain(
      "src/branch-only.ts",
    );

    // Live worktree (committed + unstaged + untracked) and chmod 000 permission_denied
    try {
      fs.chmodSync(lockedPath, 0o000);
      const wtManifest = (
        await server.app.inject({
          method: "GET",
          url: `/api/projects/${project.id}/task-reports/tkt-wt/diff-files`,
          headers: { cookie },
        })
      ).json();
      expect(wtManifest.sourceKind).toBe("worktree");
      const wtPaths = wtManifest.files.map((f: { path: string }) => f.path);
      expect(wtPaths).toEqual(
        expect.arrayContaining([
          "src/wt-committed.ts",
          "src/app.ts",
          "src/wt-untracked.ts",
        ]),
      );

      const untrackedDiff = (
        await server.app.inject({
          method: "GET",
          url: `/api/projects/${project.id}/task-reports/tkt-wt/diff?path=src/wt-untracked.ts`,
          headers: { cookie },
        })
      ).json();
      expect(untrackedDiff.state).toBe("ok");
      expect(untrackedDiff.status).toBe("added");

      // Only enforce EACCES test when not running as root (uid 0 ignores chmod 000)
      if (typeof process.getuid === "function" && process.getuid() !== 0) {
        const deniedDiff = (
          await server.app.inject({
            method: "GET",
            url: `/api/projects/${project.id}/task-reports/tkt-wt/diff?path=src/locked-secret.ts`,
            headers: { cookie },
          })
        ).json();
        expect(deniedDiff.state).toBe("permission_denied");
      }
    } finally {
      fs.chmodSync(lockedPath, 0o644);
      git(workspace, ["worktree", "remove", "--force", wtDir]);
    }
  });

  it("3. returns clear non-blank unavailable states for noop, missing git context, missing commit, and non-git workspaces", async () => {
    const gitWorkspace = createTempDir("gs-diff-unavail-git-");
    initGitRepo(gitWorkspace);
    const nonGitWorkspace = createTempDir("gs-diff-unavail-plain-");
    fs.writeFileSync(path.join(nonGitWorkspace, "readme.txt"), "hello\n", "utf8");

    const { server, cookie } = await setupServer();
    const gitProj = await createProject(server, cookie, gitWorkspace, "GitUnavail");
    const plainProj = await createProject(server, cookie, nonGitWorkspace, "PlainUnavail");

    seedTicketAndJob(server, {
      projectId: gitProj.id,
      taskId: "tkt-noop",
      ticketStatus: "merged",
      mergeCommitSha: "noop",
      changedFiles: ["src/app.ts"],
    });
    seedTicketAndJob(server, {
      projectId: gitProj.id,
      taskId: "tkt-no-ticket",
      changedFiles: ["src/app.ts"],
    });
    seedTicketAndJob(server, {
      projectId: gitProj.id,
      taskId: "tkt-missing-sha",
      ticketStatus: "merged",
      mergeCommitSha: "deadbeefdeadbeefdeadbeefdeadbeefdeadbeef",
      changedFiles: ["src/app.ts"],
    });
    seedTicketAndJob(server, {
      projectId: plainProj.id,
      taskId: "tkt-plain",
      ticketStatus: "merged",
      mergeCommitSha: "abc1234",
      changedFiles: ["readme.txt"],
    });

    for (const [pid, tid, expectedSource] of [
      [gitProj.id, "tkt-noop", "no_commit"],
      [gitProj.id, "tkt-no-ticket", "no_git_context"],
      [gitProj.id, "tkt-missing-sha", "commit_not_found"],
      [plainProj.id, "tkt-plain", "not_git_repo"],
    ] as const) {
      const manifestRes = await server.app.inject({
        method: "GET",
        url: `/api/projects/${pid}/task-reports/${tid}/diff-files`,
        headers: { cookie },
      });
      expect(manifestRes.statusCode).toBe(200);
      expect(manifestRes.json().sourceKind).toBe(expectedSource);
      expect(manifestRes.json().unavailableReason).toBeTruthy();

      const diffRes = await server.app.inject({
        method: "GET",
        url: `/api/projects/${pid}/task-reports/${tid}/diff?path=src/app.ts`,
        headers: { cookie },
      });
      expect(diffRes.statusCode).toBe(200);
      expect(diffRes.json()).toMatchObject({
        state: "unavailable",
        sourceKind: expectedSource,
      });
      expect(diffRes.json().message).toBeTruthy();
    }
  });
});

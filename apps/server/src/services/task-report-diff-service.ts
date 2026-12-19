import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type Database from "better-sqlite3";
import {
  TASK_REPORT_DIFF_DEFAULT_PAGE_LINES,
  TASK_REPORT_DIFF_HARD_BYTE_CAP,
  TASK_REPORT_DIFF_LARGE_BYTE_THRESHOLD,
  TASK_REPORT_DIFF_LARGE_LINE_THRESHOLD,
  type GetTaskReportDiffRawQuery,
  type GetTaskReportFileDiffQuery,
  type TaskReportDiffFileStatus,
  type TaskReportDiffFileSummary,
  type TaskReportDiffFilesResponse,
  type TaskReportDiffHunk,
  type TaskReportDiffLine,
  type TaskReportDiffSourceKind,
  type TaskReportFileDiffResponse,
} from "@gamestudio/protocol";
import { isGamestudioRuntimeRelPath } from "./gamestudio-paths.js";

const EMPTY_TREE_SHA = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";

const SAFE_IMAGE_MIME_BY_EXT: Readonly<Record<string, string>> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".bmp": "image/bmp",
  ".avif": "image/avif",
};

const KNOWN_BINARY_EXTENSIONS = new Set([
  ".bin",
  ".dat",
  ".exe",
  ".dll",
  ".so",
  ".dylib",
  ".a",
  ".o",
  ".obj",
  ".wasm",
  ".zip",
  ".gz",
  ".tar",
  ".tgz",
  ".7z",
  ".rar",
  ".pdf",
  ".png",
  ".jpg",
  ".jpeg",
  ".webp",
  ".gif",
  ".bmp",
  ".ico",
  ".avif",
  ".mp3",
  ".wav",
  ".ogg",
  ".flac",
  ".mp4",
  ".webm",
  ".mov",
  ".ttf",
  ".otf",
  ".woff",
  ".woff2",
  ".glb",
  ".gltf",
  ".fbx",
  ".unitypackage",
  ".sqlite",
  ".db",
]);

interface TicketGitRow {
  id: string;
  worktree_path: string | null;
  branch_name: string | null;
  base_git_ref: string | null;
  target_branch: string | null;
  merge_commit_sha: string | null;
  status: string;
}

interface MergeQueueGitRow {
  merged_commit_sha: string | null;
  merge_strategy: string | null;
  status: string;
}

type ResolvedGitContext =
  | {
      available: true;
      sourceKind: "merge_commit" | "worktree" | "branch";
      mode: "commit_range" | "worktree";
      gitCwd: string;
      baseRef: string;
      headRef: string | null;
      branchName: string | null;
      mergeCommitSha: string | null;
    }
  | {
      available: false;
      sourceKind:
        | "no_commit"
        | "no_git_context"
        | "commit_not_found"
        | "not_git_repo"
        | "git_error";
      reason: string;
      branchName: string | null;
      mergeCommitSha: string | null;
    };

interface GitManifestEntry {
  path: string;
  oldPath: string | null;
  status: TaskReportDiffFileStatus;
  additions: number;
  deletions: number;
  isBinary: boolean;
  isImage: boolean;
  similarity: number | null;
  untracked?: boolean;
}

function isContained(rootReal: string, target: string): boolean {
  return target === rootReal || target.startsWith(rootReal + path.sep);
}

function getImageMimeType(filePath: string): string | null {
  const ext = path.posix.extname(filePath.toLowerCase());
  return SAFE_IMAGE_MIME_BY_EXT[ext] ?? null;
}

function isLikelyBinaryByExt(filePath: string): boolean {
  const ext = path.posix.extname(filePath.toLowerCase());
  return KNOWN_BINARY_EXTENSIONS.has(ext);
}

function containsNulByte(buf: Buffer): boolean {
  const limit = Math.min(buf.length, 8192);
  for (let i = 0; i < limit; i += 1) {
    if (buf[i] === 0) return true;
  }
  return false;
}

function formatByteSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function isPermissionError(err: unknown): boolean {
  const code = (err as NodeJS.ErrnoException | null)?.code;
  return code === "EACCES" || code === "EPERM";
}

function runGitBuffer(
  cwd: string,
  args: string[],
  options: { maxBuffer?: number; timeout?: number } = {},
): { exitCode: number; stdout: Buffer; stderr: string } {
  try {
    const stdout = execFileSync("git", ["-c", "core.quotepath=false", ...args], {
      cwd,
      shell: false,
      windowsHide: true,
      timeout: options.timeout ?? 10_000,
      maxBuffer: options.maxBuffer ?? TASK_REPORT_DIFF_HARD_BYTE_CAP + 65_536,
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
    });
    return { exitCode: 0, stdout, stderr: "" };
  } catch (err) {
    const execErr = err as {
      status?: number | null;
      code?: string;
      stdout?: Buffer | string;
      stderr?: Buffer | string;
      message?: string;
    };
    if (execErr.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER") {
      return {
        exitCode: -2,
        stdout: Buffer.isBuffer(execErr.stdout) ? execErr.stdout : Buffer.alloc(0),
        stderr: "MAXBUFFER_EXCEEDED",
      };
    }
    const stderr = Buffer.isBuffer(execErr.stderr)
      ? execErr.stderr.toString("utf8").trim()
      : String(execErr.stderr ?? execErr.message ?? "").trim();
    const stdout = Buffer.isBuffer(execErr.stdout)
      ? execErr.stdout
      : Buffer.from(String(execErr.stdout ?? ""), "utf8");
    return {
      exitCode: typeof execErr.status === "number" ? execErr.status : 1,
      stdout,
      stderr,
    };
  }
}

function runGitText(
  cwd: string,
  args: string[],
): { exitCode: number; stdout: string; stderr: string } {
  const res = runGitBuffer(cwd, args);
  return {
    exitCode: res.exitCode,
    stdout: res.stdout.toString("utf8"),
    stderr: res.stderr,
  };
}

function splitRenameArrow(raw: string): { path: string; oldPath: string | null } {
  const arrowIdx = raw.indexOf(" -> ");
  if (arrowIdx > 0) {
    const oldPart = raw.slice(0, arrowIdx).trim();
    const newPart = raw.slice(arrowIdx + 4).trim();
    if (oldPart && newPart) {
      return { path: newPart, oldPath: oldPart };
    }
  }
  return { path: raw, oldPath: null };
}

export function normalizeSafeRepoRelPath(
  rawPath: string,
): { ok: true; path: string } | { ok: false; reason: string } {
  const raw = rawPath.replace(/\\/g, "/").trim();
  if (!raw || raw.includes("\0")) {
    return { ok: false, reason: "文件路径无效。" };
  }
  if (raw.startsWith("/") || /^[a-zA-Z]:(?:\/|$)/.test(raw)) {
    return { ok: false, reason: "禁止访问绝对路径或工作区外部文件。" };
  }
  const withoutDotPrefix = raw.replace(/^(?:\.\/)+/, "");
  if (!withoutDotPrefix) {
    return { ok: false, reason: "文件路径无效。" };
  }
  const segments = withoutDotPrefix.split("/");
  if (
    segments.some((seg) => seg === "" || seg === "." || seg === "..") ||
    segments.includes(".git")
  ) {
    return {
      ok: false,
      reason: "路径包含越权跳转或受保护目录（.. / .git），已拒绝访问。",
    };
  }
  return { ok: true, path: segments.join("/") };
}

function mapGitStatusCode(codeRaw: string): {
  status: TaskReportDiffFileStatus;
  similarity: number | null;
} {
  const code = codeRaw.trim();
  const letter = code[0] ?? "M";
  const scoreRaw = code.slice(1);
  const similarity =
    scoreRaw && /^\d+$/.test(scoreRaw)
      ? Math.min(100, Math.max(0, Number.parseInt(scoreRaw, 10)))
      : null;

  switch (letter) {
    case "A":
      return { status: "added", similarity: null };
    case "D":
      return { status: "deleted", similarity: null };
    case "R":
      return { status: "renamed", similarity };
    case "C":
      return { status: "copied", similarity };
    case "T":
      return { status: "type_changed", similarity: null };
    case "M":
    default:
      return { status: "modified", similarity: null };
  }
}

function parseNameStatusZ(
  buf: Buffer,
): Array<{
  path: string;
  oldPath: string | null;
  status: TaskReportDiffFileStatus;
  similarity: number | null;
}> {
  const rawStr = buf.toString("utf8");
  if (!rawStr) return [];
  const tokens = rawStr.split("\0");
  const out: Array<{
    path: string;
    oldPath: string | null;
    status: TaskReportDiffFileStatus;
    similarity: number | null;
  }> = [];

  let i = 0;
  while (i < tokens.length) {
    const code = tokens[i++];
    if (!code) continue;
    const { status, similarity } = mapGitStatusCode(code);
    if (status === "renamed" || status === "copied") {
      const oldPath = tokens[i++] ?? "";
      const newPath = tokens[i++] ?? "";
      if (newPath) {
        out.push({
          path: newPath,
          oldPath: oldPath || null,
          status,
          similarity,
        });
      }
    } else {
      const filePath = tokens[i++] ?? "";
      if (filePath) {
        out.push({
          path: filePath,
          oldPath: null,
          status,
          similarity: null,
        });
      }
    }
  }
  return out;
}

function parseNumstatZ(buf: Buffer): Map<
  string,
  { additions: number; deletions: number; isBinary: boolean; oldPath: string | null }
> {
  const rawStr = buf.toString("utf8");
  const out = new Map<
    string,
    { additions: number; deletions: number; isBinary: boolean; oldPath: string | null }
  >();
  if (!rawStr) return out;
  const tokens = rawStr.split("\0");
  let i = 0;
  while (i < tokens.length) {
    const tok = tokens[i++];
    if (!tok) continue;
    const parts = tok.split("\t");
    if (parts.length < 3) continue;
    const addRaw = parts[0] ?? "0";
    const delRaw = parts[1] ?? "0";
    const pathPart = parts.slice(2).join("\t");
    const isBinary = addRaw === "-" || delRaw === "-";
    const additions = isBinary ? 0 : Math.max(0, Number.parseInt(addRaw, 10) || 0);
    const deletions = isBinary ? 0 : Math.max(0, Number.parseInt(delRaw, 10) || 0);
    if (pathPart === "") {
      const oldPath = tokens[i++] ?? null;
      const newPath = tokens[i++] ?? "";
      if (newPath) {
        out.set(newPath, { additions, deletions, isBinary, oldPath });
      }
    } else {
      out.set(pathPart, { additions, deletions, isBinary, oldPath: null });
    }
  }
  return out;
}

export function parseUnifiedDiffHunks(diffText: string): TaskReportDiffHunk[] {
  const lines = diffText.split(/\r?\n/);
  const hunks: TaskReportDiffHunk[] = [];
  let currentHunk: TaskReportDiffHunk | null = null;
  let oldLineCursor = 0;
  let newLineCursor = 0;

  for (let idx = 0; idx < lines.length; idx += 1) {
    const line = lines[idx] ?? "";
    const hunkMatch = /^@@\s+-(\d+)(?:,(\d+))?\s+\+(\d+)(?:,(\d+))?\s+@@(.*)$/.exec(
      line,
    );
    if (hunkMatch) {
      const oldStart = Number.parseInt(hunkMatch[1]!, 10);
      const oldCount = hunkMatch[2] ? Number.parseInt(hunkMatch[2], 10) : 1;
      const newStart = Number.parseInt(hunkMatch[3]!, 10);
      const newCount = hunkMatch[4] ? Number.parseInt(hunkMatch[4], 10) : 1;
      currentHunk = {
        header: line,
        oldStart,
        oldCount,
        newStart,
        newCount,
        lines: [],
      };
      hunks.push(currentHunk);
      oldLineCursor = oldStart;
      newLineCursor = newStart;
      continue;
    }

    if (!currentHunk) continue;

    // Ignore trailing empty string produced by final newline split
    if (idx === lines.length - 1 && line === "") {
      continue;
    }

    if (line.startsWith("+")) {
      currentHunk.lines.push({
        type: "add",
        oldLine: null,
        newLine: newLineCursor,
        content: line.slice(1),
      });
      newLineCursor += 1;
    } else if (line.startsWith("-")) {
      currentHunk.lines.push({
        type: "delete",
        oldLine: oldLineCursor,
        newLine: null,
        content: line.slice(1),
      });
      oldLineCursor += 1;
    } else if (line.startsWith(" ")) {
      currentHunk.lines.push({
        type: "context",
        oldLine: oldLineCursor,
        newLine: newLineCursor,
        content: line.slice(1),
      });
      oldLineCursor += 1;
      newLineCursor += 1;
    } else if (line.startsWith("\\")) {
      currentHunk.lines.push({
        type: "meta",
        oldLine: null,
        newLine: null,
        content: line,
      });
    }
  }

  return hunks;
}

function sliceDiffHunks(
  hunks: TaskReportDiffHunk[],
  offsetLines: number,
  maxLines: number,
): {
  slicedHunks: TaskReportDiffHunk[];
  totalLines: number;
  loadedLineCount: number;
  hasMoreLines: boolean;
} {
  let totalLines = 0;
  for (const h of hunks) {
    totalLines += h.lines.length;
  }

  const endLine = offsetLines + maxLines;
  const slicedHunks: TaskReportDiffHunk[] = [];
  let cursor = 0;
  let loadedLineCount = 0;

  for (const h of hunks) {
    const hunkStart = cursor;
    const hunkEnd = cursor + h.lines.length;
    cursor = hunkEnd;

    if (hunkEnd <= offsetLines || hunkStart >= endLine) {
      continue;
    }

    const localStart = Math.max(0, offsetLines - hunkStart);
    const localEnd = Math.min(h.lines.length, endLine - hunkStart);
    const slice = h.lines.slice(localStart, localEnd);
    if (slice.length > 0) {
      slicedHunks.push({
        ...h,
        lines: slice,
      });
      loadedLineCount += slice.length;
    }
  }

  return {
    slicedHunks,
    totalLines,
    loadedLineCount,
    hasMoreLines: offsetLines + loadedLineCount < totalLines,
  };
}

function buildDiffRawUrl(
  projectId: string,
  taskId: string,
  filePath: string,
  side: "new" | "old",
): string {
  return `/api/projects/${encodeURIComponent(projectId)}/task-reports/${encodeURIComponent(taskId)}/diff-raw?path=${encodeURIComponent(filePath)}&side=${side}`;
}

const MAX_IMMUTABLE_MANIFEST_CACHE = 64;
const FULL_COMMIT_SHA_RE = /^[0-9a-f]{40}$/i;

export class TaskReportDiffService {
  private readonly commitRangeManifestCache = new Map<string, GitManifestEntry[]>();

  constructor(private readonly db: Database.Database) {}

  private isGitRepo(dir: string): boolean {
    if (!dir || !fs.existsSync(dir)) return false;
    const res = runGitText(dir, ["rev-parse", "--is-inside-work-tree"]);
    return res.exitCode === 0 && res.stdout.trim() === "true";
  }

  private commitExists(cwd: string, ref: string): boolean {
    if (!ref.trim()) return false;
    return (
      runGitText(cwd, ["cat-file", "-e", `${ref.trim()}^{commit}`]).exitCode === 0
    );
  }

  private isAncestor(cwd: string, anc: string, desc: string): boolean {
    if (!anc.trim() || !desc.trim()) return false;
    return (
      runGitText(cwd, ["merge-base", "--is-ancestor", anc.trim(), desc.trim()])
        .exitCode === 0
    );
  }

  private resolveContext(
    projectId: string,
    taskId: string,
    workspaceRoot: string | null,
  ): ResolvedGitContext {
    const ticket = this.db
      .prepare(
        `SELECT id, worktree_path, branch_name, base_git_ref, target_branch, merge_commit_sha, status
         FROM scheduling_tickets WHERE id = ? AND project_id = ?`,
      )
      .get(taskId, projectId) as TicketGitRow | undefined;

    const mq = this.db
      .prepare(
        `SELECT merged_commit_sha, merge_strategy, status
         FROM scheduling_merge_queue WHERE ticket_id = ? AND project_id = ?`,
      )
      .get(taskId, projectId) as MergeQueueGitRow | undefined;

    const branchName = ticket?.branch_name?.trim() || null;
    const mergeCommitSha =
      ticket?.merge_commit_sha?.trim() || mq?.merged_commit_sha?.trim() || null;

    // 1. Live isolated worktree takes priority so uncommitted + committed edits both show
    if (ticket?.worktree_path && fs.existsSync(ticket.worktree_path)) {
      try {
        const wtReal = fs.realpathSync(ticket.worktree_path);
        if (this.isGitRepo(wtReal)) {
          const targetBranch = ticket.target_branch?.trim() || "main";
          const candidateBase = ticket.base_git_ref?.trim() || "";
          let baseRef = "";
          if (
            candidateBase &&
            this.commitExists(wtReal, candidateBase) &&
            this.isAncestor(wtReal, candidateBase, "HEAD")
          ) {
            baseRef = candidateBase;
          } else {
            const mb = runGitText(wtReal, ["merge-base", "HEAD", targetBranch]);
            if (mb.exitCode === 0 && mb.stdout.trim()) {
              baseRef = mb.stdout.trim();
            } else {
              const head = runGitText(wtReal, ["rev-parse", "--verify", "HEAD"]);
              baseRef = head.exitCode === 0 ? head.stdout.trim() : EMPTY_TREE_SHA;
            }
          }
          return {
            available: true,
            sourceKind: "worktree",
            mode: "worktree",
            gitCwd: wtReal,
            baseRef,
            headRef: null,
            branchName,
            mergeCommitSha,
          };
        }
      } catch {
        // Fall through to workspaceRoot checks
      }
    }

    if (!workspaceRoot || !fs.existsSync(workspaceRoot)) {
      return {
        available: false,
        sourceKind: "not_git_repo",
        reason: "项目工作目录不存在或尚未绑定本地仓库，无法获取文件 Diff。",
        branchName,
        mergeCommitSha,
      };
    }

    let rootReal: string;
    try {
      rootReal = fs.realpathSync(workspaceRoot);
    } catch {
      return {
        available: false,
        sourceKind: "not_git_repo",
        reason: "无法解析项目工作目录路径。",
        branchName,
        mergeCommitSha,
      };
    }

    if (!this.isGitRepo(rootReal)) {
      return {
        available: false,
        sourceKind: "not_git_repo",
        reason: "当前项目工作目录不是 Git 仓库，无法计算文件改动 Diff。",
        branchName,
        mergeCommitSha,
      };
    }

    // 2. Merged commit SHA
    if (mergeCommitSha) {
      if (mergeCommitSha === "noop") {
        return {
          available: false,
          sourceKind: "no_commit",
          reason: "该任务未产生代码提交（空提交 / 纯分析类交付）。",
          branchName,
          mergeCommitSha,
        };
      }

      if (!this.commitExists(rootReal, mergeCommitSha)) {
        if (branchName && this.commitExists(rootReal, branchName)) {
          // Fall through to branch handling below
        } else {
          return {
            available: false,
            sourceKind: "commit_not_found",
            reason: `关联的合入提交 (${mergeCommitSha.slice(0, 8)}) 在当前仓库中不存在或尚未拉取。`,
            branchName,
            mergeCommitSha,
          };
        }
      } else {
        const revParents = runGitText(rootReal, [
          "rev-list",
          "--parents",
          "-n",
          "1",
          mergeCommitSha,
        ]);
        const tokens = revParents.stdout.trim().split(/\s+/).filter(Boolean);
        const parents = tokens.slice(1);
        const subject = runGitText(rootReal, [
          "show",
          "-s",
          "--format=%s",
          mergeCommitSha,
        ]).stdout.trim();
        const targetBranch = ticket?.target_branch?.trim() || "main";

        let baseRef = EMPTY_TREE_SHA;
        if (parents.length >= 2) {
          const parent2Subject = runGitText(rootReal, [
            "show",
            "-s",
            "--format=%s",
            parents[1]!,
          ]).stdout.trim();
          const isDirtyMainSnapshotMerge =
            subject.startsWith("Merge live workspace snapshot into ") ||
            parent2Subject === "gamestudio: read-only workspace snapshot";
          baseRef = isDirtyMainSnapshotMerge ? parents[1]! : parents[0]!;
        } else if (parents.length === 1) {
          const candidateBase = ticket?.base_git_ref?.trim() || "";
          const isSquashSubject = subject.startsWith(`feat(${taskId}):`);
          if (
            candidateBase &&
            candidateBase !== mergeCommitSha &&
            !isSquashSubject &&
            this.commitExists(rootReal, candidateBase) &&
            this.isAncestor(rootReal, candidateBase, mergeCommitSha) &&
            !(
              this.commitExists(rootReal, targetBranch) &&
              this.isAncestor(rootReal, mergeCommitSha, targetBranch)
            )
          ) {
            baseRef = candidateBase;
          } else {
            baseRef = parents[0]!;
          }
        }

        return {
          available: true,
          sourceKind: "merge_commit",
          mode: "commit_range",
          gitCwd: rootReal,
          baseRef,
          headRef: mergeCommitSha,
          branchName,
          mergeCommitSha,
        };
      }
    }

    // 3. Unmerged live branch ref
    if (branchName) {
      const verifyBranch = runGitText(rootReal, [
        "rev-parse",
        "--verify",
        `${branchName}^{commit}`,
      ]);
      if (verifyBranch.exitCode === 0) {
        const headSha = verifyBranch.stdout.trim();
        const targetBranch = ticket?.target_branch?.trim() || "main";
        const candidateBase = ticket?.base_git_ref?.trim() || "";
        let baseRef = "";
        if (
          candidateBase &&
          this.commitExists(rootReal, candidateBase) &&
          this.isAncestor(rootReal, candidateBase, headSha)
        ) {
          baseRef = candidateBase;
        } else {
          const mb = runGitText(rootReal, ["merge-base", headSha, targetBranch]);
          if (mb.exitCode === 0 && mb.stdout.trim()) {
            baseRef = mb.stdout.trim();
          } else {
            const p1 = runGitText(rootReal, ["rev-parse", "--verify", `${headSha}^`]);
            baseRef = p1.exitCode === 0 ? p1.stdout.trim() : EMPTY_TREE_SHA;
          }
        }
        return {
          available: true,
          sourceKind: "branch",
          mode: "commit_range",
          gitCwd: rootReal,
          baseRef,
          headRef: headSha,
          branchName,
          mergeCommitSha,
        };
      }
    }

    // 4. No git context
    return {
      available: false,
      sourceKind: "no_git_context",
      reason: "该任务暂无关联的 Git 分支或合入提交记录，无法查看代码 Diff。",
      branchName,
      mergeCommitSha,
    };
  }

  private collectGitEntries(
    ctx: Extract<ResolvedGitContext, { available: true }>,
  ): GitManifestEntry[] {
    const isImmutableShaPair =
      ctx.mode === "commit_range" &&
      FULL_COMMIT_SHA_RE.test(ctx.baseRef) &&
      Boolean(ctx.headRef && FULL_COMMIT_SHA_RE.test(ctx.headRef));
    if (isImmutableShaPair) {
      const cacheKey = `${ctx.gitCwd}::${ctx.baseRef}::${ctx.headRef}`;
      const cached = this.commitRangeManifestCache.get(cacheKey);
      if (cached) {
        this.commitRangeManifestCache.delete(cacheKey);
        this.commitRangeManifestCache.set(cacheKey, cached);
        return cached;
      }
      const computed = this.computeGitEntriesUncached(ctx);
      if (computed.cacheable) {
        this.commitRangeManifestCache.set(cacheKey, computed.entries);
        if (this.commitRangeManifestCache.size > MAX_IMMUTABLE_MANIFEST_CACHE) {
          const oldestKey = this.commitRangeManifestCache.keys().next().value;
          if (oldestKey !== undefined) {
            this.commitRangeManifestCache.delete(oldestKey);
          }
        }
      }
      return computed.entries;
    }
    return this.computeGitEntriesUncached(ctx).entries;
  }

  private computeGitEntriesUncached(
    ctx: Extract<ResolvedGitContext, { available: true }>,
  ): { entries: GitManifestEntry[]; cacheable: boolean } {
    const diffRangeArgs =
      ctx.mode === "worktree" ? [ctx.baseRef] : [ctx.baseRef, ctx.headRef!];

    const nameStatusRes = runGitBuffer(ctx.gitCwd, [
      "diff",
      "-M",
      "-z",
      "--name-status",
      ...diffRangeArgs,
    ]);
    const numstatRes = runGitBuffer(ctx.gitCwd, [
      "diff",
      "-M",
      "-z",
      "--numstat",
      ...diffRangeArgs,
    ]);

    const statusRows =
      nameStatusRes.exitCode === 0 ? parseNameStatusZ(nameStatusRes.stdout) : [];
    const numstatMap =
      numstatRes.exitCode === 0 ? parseNumstatZ(numstatRes.stdout) : new Map();

    const entries: GitManifestEntry[] = [];
    const seenPaths = new Set<string>();

    for (const row of statusRows) {
      const stat = numstatMap.get(row.path);
      const isImage = getImageMimeType(row.path) !== null;
      const isBinary = Boolean(stat?.isBinary || isLikelyBinaryByExt(row.path));
      seenPaths.add(row.path);
      entries.push({
        path: row.path,
        oldPath: row.oldPath ?? stat?.oldPath ?? null,
        status: row.status,
        additions: stat?.additions ?? 0,
        deletions: stat?.deletions ?? 0,
        isBinary,
        isImage,
        similarity: row.similarity,
      });
    }

    if (ctx.mode === "worktree") {
      const untrackedRes = runGitBuffer(ctx.gitCwd, [
        "ls-files",
        "--others",
        "--exclude-standard",
        "-z",
      ]);
      if (untrackedRes.exitCode === 0 && untrackedRes.stdout.length > 0) {
        const untrackedPaths = untrackedRes.stdout
          .toString("utf8")
          .split("\0")
          .filter(Boolean);
        for (const relPath of untrackedPaths) {
          if (
            relPath === "node_modules" ||
            relPath.startsWith("node_modules/") ||
            isGamestudioRuntimeRelPath(relPath) ||
            seenPaths.has(relPath)
          ) {
            continue;
          }
          const safe = normalizeSafeRepoRelPath(relPath);
          if (!safe.ok) continue;

          const isImage = getImageMimeType(safe.path) !== null;
          let isBinary = isLikelyBinaryByExt(safe.path);
          let additions = 0;

          try {
            const absPath = path.resolve(ctx.gitCwd, safe.path);
            if (isContained(ctx.gitCwd, absPath)) {
              const st = fs.lstatSync(absPath);
              if (st.isSymbolicLink() || !st.isFile()) {
                continue;
              }
              if (!isBinary && st.size <= TASK_REPORT_DIFF_LARGE_BYTE_THRESHOLD) {
                const buf = fs.readFileSync(absPath);
                if (containsNulByte(buf)) {
                  isBinary = true;
                } else {
                  const text = buf.toString("utf8");
                  if (text.length > 0) {
                    additions = text.endsWith("\n")
                      ? text.slice(0, -1).split(/\r?\n/).length
                      : text.split(/\r?\n/).length;
                  }
                }
              }
            }
          } catch {
            // Permission errors or transient files shouldn't fail manifest listing
          }

          seenPaths.add(safe.path);
          entries.push({
            path: safe.path,
            oldPath: null,
            status: "added",
            additions,
            deletions: 0,
            isBinary,
            isImage,
            similarity: null,
            untracked: true,
          });
        }
      }
    }

    return {
      entries,
      cacheable: nameStatusRes.exitCode === 0 && numstatRes.exitCode === 0,
    };
  }

  private mergeWithReportFiles(
    reportChangedFiles: string[],
    gitEntries: GitManifestEntry[],
    unavailable: boolean,
  ): TaskReportDiffFileSummary[] {
    const entryByPath = new Map<string, GitManifestEntry>();
    const entryByOldPath = new Map<string, GitManifestEntry>();
    for (const e of gitEntries) {
      entryByPath.set(e.path, e);
      if (e.oldPath) {
        entryByOldPath.set(e.oldPath, e);
      }
    }

    const claimedPaths = new Set<string>();
    const merged: TaskReportDiffFileSummary[] = [];

    for (const rawReportPath of reportChangedFiles) {
      const split = splitRenameArrow(rawReportPath);
      const normNew = normalizeSafeRepoRelPath(split.path);
      const key = normNew.ok ? normNew.path : rawReportPath.trim();
      if (!key) continue;

      const matched =
        entryByPath.get(key) ??
        entryByOldPath.get(key) ??
        (split.oldPath ? entryByOldPath.get(split.oldPath) : undefined);

      if (matched) {
        if (claimedPaths.has(matched.path)) continue;
        claimedPaths.add(matched.path);
        merged.push({
          path: matched.path,
          oldPath: matched.oldPath,
          status: matched.status,
          additions: matched.additions,
          deletions: matched.deletions,
          isBinary: matched.isBinary,
          isImage: matched.isImage,
          similarity: matched.similarity,
          inReport: true,
          inGit: true,
        });
      } else {
        if (claimedPaths.has(key)) continue;
        claimedPaths.add(key);
        const isImage = getImageMimeType(key) !== null;
        merged.push({
          path: key,
          oldPath: split.oldPath,
          status: unavailable ? "unavailable" : "unchanged",
          additions: 0,
          deletions: 0,
          isBinary: isLikelyBinaryByExt(key),
          isImage,
          similarity: null,
          inReport: true,
          inGit: false,
        });
      }
    }

    for (const e of gitEntries) {
      if (claimedPaths.has(e.path)) continue;
      claimedPaths.add(e.path);
      merged.push({
        path: e.path,
        oldPath: e.oldPath,
        status: e.status,
        additions: e.additions,
        deletions: e.deletions,
        isBinary: e.isBinary,
        isImage: e.isImage,
        similarity: e.similarity,
        inReport: false,
        inGit: true,
      });
    }

    return merged;
  }

  listDiffFiles(params: {
    projectId: string;
    taskId: string;
    workspaceRoot: string | null;
    reportChangedFiles: string[];
  }): TaskReportDiffFilesResponse {
    const ctx = this.resolveContext(
      params.projectId,
      params.taskId,
      params.workspaceRoot,
    );

    if (!ctx.available) {
      const files = this.mergeWithReportFiles(
        params.reportChangedFiles,
        [],
        true,
      );
      return {
        taskId: params.taskId,
        projectId: params.projectId,
        sourceKind: ctx.sourceKind,
        baseRef: null,
        headRef: null,
        branchName: ctx.branchName,
        mergeCommitSha: ctx.mergeCommitSha,
        unavailableReason: ctx.reason,
        totals: { files: files.length, additions: 0, deletions: 0 },
        files,
      };
    }

    const gitEntries = this.collectGitEntries(ctx);
    const files = this.mergeWithReportFiles(
      params.reportChangedFiles,
      gitEntries,
      false,
    );

    let additions = 0;
    let deletions = 0;
    for (const f of files) {
      additions += f.additions;
      deletions += f.deletions;
    }

    return {
      taskId: params.taskId,
      projectId: params.projectId,
      sourceKind: ctx.sourceKind,
      baseRef: ctx.baseRef,
      headRef: ctx.headRef,
      branchName: ctx.branchName,
      mergeCommitSha: ctx.mergeCommitSha,
      unavailableReason: null,
      totals: {
        files: files.length,
        additions,
        deletions,
      },
      files,
    };
  }

  private getBlobSize(
    ctx: Extract<ResolvedGitContext, { available: true }>,
    ref: string | null,
    filePath: string,
    isWorktreeNewSide = false,
  ): number | null {
    if (isWorktreeNewSide && ctx.mode === "worktree") {
      try {
        const abs = path.resolve(ctx.gitCwd, filePath);
        if (isContained(ctx.gitCwd, abs) && fs.existsSync(abs)) {
          return fs.statSync(abs).size;
        }
      } catch {
        return null;
      }
      return null;
    }
    if (!ref || ref === EMPTY_TREE_SHA) return null;
    const res = runGitText(ctx.gitCwd, ["cat-file", "-s", `${ref}:${filePath}`]);
    if (res.exitCode !== 0) return null;
    const parsed = Number.parseInt(res.stdout.trim(), 10);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
  }

  getFileDiff(params: {
    projectId: string;
    taskId: string;
    workspaceRoot: string | null;
    reportChangedFiles: string[];
    query: GetTaskReportFileDiffQuery;
  }): TaskReportFileDiffResponse {
    const requestedPath = params.query.path;
    const arrowParsed = splitRenameArrow(requestedPath);
    const safeMain = normalizeSafeRepoRelPath(arrowParsed.path);
    const safeOld = arrowParsed.oldPath
      ? normalizeSafeRepoRelPath(arrowParsed.oldPath)
      : params.query.oldPath
        ? normalizeSafeRepoRelPath(params.query.oldPath)
        : null;

    const baseEmpty = (
      overrides: Partial<TaskReportFileDiffResponse> & {
        state: TaskReportFileDiffResponse["state"];
        sourceKind: TaskReportDiffSourceKind;
        status: TaskReportDiffFileStatus;
      },
    ): TaskReportFileDiffResponse => ({
      taskId: params.taskId,
      projectId: params.projectId,
      requestedPath,
      path: safeMain.ok ? safeMain.path : requestedPath,
      oldPath: safeOld && safeOld.ok ? safeOld.path : null,
      baseRef: null,
      headRef: null,
      additions: 0,
      deletions: 0,
      similarity: null,
      isBinary: false,
      isImage: false,
      mimeType: null,
      oldSizeBytes: null,
      newSizeBytes: null,
      imagePreviewUrl: null,
      oldImagePreviewUrl: null,
      totalLines: 0,
      loadedStartLine: 0,
      loadedLineCount: 0,
      hasMoreLines: false,
      truncatedBySize: false,
      rawByteLength: 0,
      hunks: [],
      message: null,
      ...overrides,
    });

    if (!safeMain.ok || (safeOld && !safeOld.ok)) {
      return baseEmpty({
        state: "permission_denied",
        sourceKind: "git_error",
        status: "unavailable",
        message: !safeMain.ok
          ? safeMain.reason
          : safeOld && !safeOld.ok
            ? safeOld.reason
            : "路径安全校验失败。",
      });
    }

    const ctx = this.resolveContext(
      params.projectId,
      params.taskId,
      params.workspaceRoot,
    );

    if (!ctx.available) {
      return baseEmpty({
        state: "unavailable",
        sourceKind: ctx.sourceKind,
        status: "unavailable",
        message: ctx.reason,
      });
    }

    const gitEntries = this.collectGitEntries(ctx);
    const matched =
      gitEntries.find((e) => e.path === safeMain.path) ??
      gitEntries.find((e) => e.oldPath === safeMain.path) ??
      (safeOld
        ? gitEntries.find(
            (e) => e.oldPath === safeOld.path || e.path === safeOld.path,
          )
        : undefined);

    if (!matched) {
      const inReport = params.reportChangedFiles.some((item) => {
        const s = splitRenameArrow(item);
        const norm = normalizeSafeRepoRelPath(s.path);
        return (norm.ok ? norm.path : item.trim()) === safeMain.path;
      });
      return baseEmpty({
        state: "unchanged",
        sourceKind: ctx.sourceKind,
        status: "unchanged",
        baseRef: ctx.baseRef,
        headRef: ctx.headRef,
        message: inReport
          ? "该文件已列在任务报告中，但在当前 Git 提交区间内未发现实际文本或文件改动。"
          : "当前 Git 提交区间内未找到该文件的改动记录。",
      });
    }

    const effectivePath = matched.path;
    const effectiveOldPath = matched.oldPath ?? (safeOld ? safeOld.path : null);
    const mimeType = getImageMimeType(effectivePath);
    const isImage = mimeType !== null;

    if (
      matched.status === "renamed" &&
      matched.similarity === 100 &&
      matched.additions === 0 &&
      matched.deletions === 0 &&
      !matched.isBinary
    ) {
      return baseEmpty({
        path: effectivePath,
        oldPath: effectiveOldPath,
        status: "renamed",
        sourceKind: ctx.sourceKind,
        state: "unchanged",
        similarity: 100,
        baseRef: ctx.baseRef,
        headRef: ctx.headRef,
        message: `文件已重命名（${effectiveOldPath ?? "原路径"} → ${effectivePath}），内容 100% 一致，未修改代码内容。`,
      });
    }

    const buildBinaryResponse = (overrides?: Partial<TaskReportFileDiffResponse>) => {
      const oldSizeBytes =
        matched.status === "added"
          ? null
          : this.getBlobSize(ctx, ctx.baseRef, effectiveOldPath ?? effectivePath, false);
      const newSizeBytes =
        matched.status === "deleted"
          ? null
          : this.getBlobSize(ctx, ctx.headRef, effectivePath, ctx.mode === "worktree");

      const imagePreviewUrl =
        isImage && matched.status !== "deleted"
          ? buildDiffRawUrl(params.projectId, params.taskId, effectivePath, "new")
          : null;
      const oldImagePreviewUrl =
        isImage &&
        (matched.status === "modified" ||
          matched.status === "deleted" ||
          matched.status === "renamed")
          ? buildDiffRawUrl(
              params.projectId,
              params.taskId,
              effectiveOldPath ?? effectivePath,
              "old",
            )
          : null;

      return baseEmpty({
        path: effectivePath,
        oldPath: effectiveOldPath,
        status: matched.status,
        sourceKind: ctx.sourceKind,
        state: "binary",
        similarity: matched.similarity,
        baseRef: ctx.baseRef,
        headRef: ctx.headRef,
        isBinary: true,
        isImage,
        mimeType,
        oldSizeBytes,
        newSizeBytes,
        imagePreviewUrl,
        oldImagePreviewUrl,
        message: isImage
          ? "图片资源文件变更，不支持逐行文本对比，已提供预览视图。"
          : "二进制文件不支持文本逐行 Diff 展示。",
        ...overrides,
      });
    };

    if (matched.isBinary || isImage) {
      return buildBinaryResponse();
    }

    // Untracked file in live worktree
    if (matched.untracked && ctx.mode === "worktree") {
      const absPath = path.resolve(ctx.gitCwd, effectivePath);
      if (!isContained(ctx.gitCwd, absPath)) {
        return baseEmpty({
          path: effectivePath,
          status: matched.status,
          sourceKind: ctx.sourceKind,
          state: "permission_denied",
          message: "文件路径超出工作树安全边界，已拒绝读取。",
        });
      }
      let buf: Buffer;
      try {
        const st = fs.lstatSync(absPath);
        if (st.isSymbolicLink() || !st.isFile()) {
          return baseEmpty({
            path: effectivePath,
            status: matched.status,
            sourceKind: ctx.sourceKind,
            state: "unavailable",
            message: "该条目为符号链接或非常规文件，无法展示文本 Diff。",
          });
        }
        if (
          !params.query.forceLarge &&
          st.size > TASK_REPORT_DIFF_LARGE_BYTE_THRESHOLD
        ) {
          return baseEmpty({
            path: effectivePath,
            status: matched.status,
            sourceKind: ctx.sourceKind,
            state: "too_large",
            baseRef: ctx.baseRef,
            headRef: ctx.headRef,
            newSizeBytes: st.size,
            rawByteLength: st.size,
            message: `新增文件体积较大（${formatByteSize(st.size)}），为防止界面卡顿默认暂不展开，可点击按需加载。`,
          });
        }
        const readCap = Math.min(st.size, TASK_REPORT_DIFF_HARD_BYTE_CAP);
        const fd = fs.openSync(absPath, "r");
        try {
          buf = Buffer.allocUnsafe(readCap);
          let bytesRead = 0;
          while (bytesRead < readCap) {
            const n = fs.readSync(fd, buf, bytesRead, readCap - bytesRead, bytesRead);
            if (n === 0) break;
            bytesRead += n;
          }
          if (bytesRead !== readCap) {
            buf = buf.subarray(0, bytesRead);
          }
        } finally {
          fs.closeSync(fd);
        }
      } catch (err) {
        if (isPermissionError(err)) {
          return baseEmpty({
            path: effectivePath,
            status: matched.status,
            sourceKind: ctx.sourceKind,
            state: "permission_denied",
            message: "无权读取该文件（权限不足 / EACCES）。",
          });
        }
        return baseEmpty({
          path: effectivePath,
          status: matched.status,
          sourceKind: ctx.sourceKind,
          state: "error",
          message: `读取新增文件失败：${err instanceof Error ? err.message : String(err)}`,
        });
      }

      if (containsNulByte(buf)) {
        return buildBinaryResponse({ newSizeBytes: buf.length });
      }

      const text = buf.toString("utf8");
      if (text.length === 0) {
        return baseEmpty({
          path: effectivePath,
          status: "added",
          sourceKind: ctx.sourceKind,
          state: "unchanged",
          baseRef: ctx.baseRef,
          headRef: ctx.headRef,
          newSizeBytes: 0,
          message: "新增空文件（0 字节），无文本行变更。",
        });
      }

      const rawLines = text.endsWith("\n")
        ? text.slice(0, -1).split(/\r?\n/)
        : text.split(/\r?\n/);
      const hunkLines: TaskReportDiffLine[] = rawLines.map((content, idx) => ({
        type: "add",
        oldLine: null,
        newLine: idx + 1,
        content,
      }));
      const fullHunks: TaskReportDiffHunk[] = [
        {
          header: `@@ -0,0 +1,${rawLines.length} @@`,
          oldStart: 0,
          oldCount: 0,
          newStart: 1,
          newCount: rawLines.length,
          lines: hunkLines,
        },
      ];

      if (
        !params.query.forceLarge &&
        (rawLines.length > TASK_REPORT_DIFF_LARGE_LINE_THRESHOLD ||
          buf.length > TASK_REPORT_DIFF_LARGE_BYTE_THRESHOLD)
      ) {
        return baseEmpty({
          path: effectivePath,
          status: "added",
          sourceKind: ctx.sourceKind,
          state: "too_large",
          baseRef: ctx.baseRef,
          headRef: ctx.headRef,
          additions: rawLines.length,
          newSizeBytes: buf.length,
          totalLines: rawLines.length,
          hasMoreLines: true,
          rawByteLength: buf.length,
          message: `新增文件共 ${rawLines.length} 行（${formatByteSize(buf.length)}），为保持响应流畅默认折叠，可按需分页加载。`,
        });
      }

      const sliced = sliceDiffHunks(
        fullHunks,
        params.query.offsetLines,
        params.query.maxLines ?? TASK_REPORT_DIFF_DEFAULT_PAGE_LINES,
      );

      return baseEmpty({
        path: effectivePath,
        status: "added",
        sourceKind: ctx.sourceKind,
        state: "ok",
        baseRef: ctx.baseRef,
        headRef: ctx.headRef,
        additions: rawLines.length,
        newSizeBytes: buf.length,
        totalLines: sliced.totalLines,
        loadedStartLine: params.query.offsetLines,
        loadedLineCount: sliced.loadedLineCount,
        hasMoreLines: sliced.hasMoreLines,
        truncatedBySize: buf.length >= TASK_REPORT_DIFF_HARD_BYTE_CAP,
        rawByteLength: buf.length,
        hunks: sliced.slicedHunks,
      });
    }

    // Tracked worktree file permission check before git diff
    if (ctx.mode === "worktree" && matched.status !== "deleted") {
      try {
        const absPath = path.resolve(ctx.gitCwd, effectivePath);
        if (isContained(ctx.gitCwd, absPath) && fs.existsSync(absPath)) {
          fs.accessSync(absPath, fs.constants.R_OK);
        }
      } catch (err) {
        if (isPermissionError(err)) {
          return baseEmpty({
            path: effectivePath,
            oldPath: effectiveOldPath,
            status: matched.status,
            sourceKind: ctx.sourceKind,
            state: "permission_denied",
            message: "无权读取该文件（权限不足 / EACCES）。",
          });
        }
      }
    }

    const diffPaths = Array.from(
      new Set([effectiveOldPath, effectivePath].filter((p): p is string => Boolean(p))),
    );
    const rangeArgs =
      ctx.mode === "worktree" ? [ctx.baseRef] : [ctx.baseRef, ctx.headRef!];

    const diffRes = runGitBuffer(ctx.gitCwd, [
      "diff",
      "--no-ext-diff",
      "--no-color",
      "-M",
      `-U${params.query.contextLines}`,
      ...rangeArgs,
      "--",
      ...diffPaths,
    ]);

    if (diffRes.exitCode === -2) {
      return baseEmpty({
        path: effectivePath,
        oldPath: effectiveOldPath,
        status: matched.status,
        sourceKind: ctx.sourceKind,
        state: "too_large",
        baseRef: ctx.baseRef,
        headRef: ctx.headRef,
        additions: matched.additions,
        deletions: matched.deletions,
        rawByteLength: TASK_REPORT_DIFF_HARD_BYTE_CAP,
        message: `该文件 Diff 体积超过 ${formatByteSize(TASK_REPORT_DIFF_HARD_BYTE_CAP)} 安全上限，无法完整载入浏览器。`,
      });
    }

    if (diffRes.exitCode !== 0) {
      const errMsg = diffRes.stderr || "Git diff 执行失败";
      return baseEmpty({
        path: effectivePath,
        oldPath: effectiveOldPath,
        status: matched.status,
        sourceKind: ctx.sourceKind,
        state: /permission denied|eacces|eperm/i.test(errMsg)
          ? "permission_denied"
          : "error",
        baseRef: ctx.baseRef,
        headRef: ctx.headRef,
        message: errMsg,
      });
    }

    const rawByteLength = diffRes.stdout.length;
    const truncatedBySize = rawByteLength > TASK_REPORT_DIFF_HARD_BYTE_CAP;
    const usableBuf = truncatedBySize
      ? diffRes.stdout.subarray(0, TASK_REPORT_DIFF_HARD_BYTE_CAP)
      : diffRes.stdout;
    const rawDiffText = usableBuf.toString("utf8");

    if (
      /^Binary files .* differ$/m.test(rawDiffText) ||
      /^GIT binary patch$/m.test(rawDiffText)
    ) {
      return buildBinaryResponse();
    }

    const parsedHunks = parseUnifiedDiffHunks(rawDiffText);
    const totalLines = parsedHunks.reduce((acc, h) => acc + h.lines.length, 0);

    if (totalLines === 0) {
      const msg =
        matched.status === "added"
          ? "新增空文件（0 字节），无文本行变更。"
          : matched.status === "deleted"
            ? "已删除空文件（0 字节），无文本行变更。"
            : matched.status === "renamed"
              ? `文件已重命名（${effectiveOldPath ?? "原路径"} → ${effectivePath}），内容完全一致，未修改代码内容。`
              : "该文件在当前提交区间内无有效文本行变更（可能仅变更文件权限模式）。";
      return baseEmpty({
        path: effectivePath,
        oldPath: effectiveOldPath,
        status: matched.status,
        sourceKind: ctx.sourceKind,
        state: "unchanged",
        similarity: matched.similarity,
        baseRef: ctx.baseRef,
        headRef: ctx.headRef,
        message: msg,
      });
    }

    if (
      !params.query.forceLarge &&
      (totalLines > TASK_REPORT_DIFF_LARGE_LINE_THRESHOLD ||
        rawByteLength > TASK_REPORT_DIFF_LARGE_BYTE_THRESHOLD)
    ) {
      return baseEmpty({
        path: effectivePath,
        oldPath: effectiveOldPath,
        status: matched.status,
        sourceKind: ctx.sourceKind,
        state: "too_large",
        similarity: matched.similarity,
        baseRef: ctx.baseRef,
        headRef: ctx.headRef,
        additions: matched.additions,
        deletions: matched.deletions,
        totalLines,
        hasMoreLines: true,
        truncatedBySize,
        rawByteLength,
        message: `该文件 Diff 较大（共 ${totalLines} 行，${formatByteSize(rawByteLength)}），为防止界面卡顿默认暂不自动展开，可点击按需分页加载。`,
      });
    }

    const sliced = sliceDiffHunks(
      parsedHunks,
      params.query.offsetLines,
      params.query.maxLines ?? TASK_REPORT_DIFF_DEFAULT_PAGE_LINES,
    );

    return baseEmpty({
      path: effectivePath,
      oldPath: effectiveOldPath,
      status: matched.status,
      sourceKind: ctx.sourceKind,
      state: "ok",
      similarity: matched.similarity,
      baseRef: ctx.baseRef,
      headRef: ctx.headRef,
      additions: matched.additions,
      deletions: matched.deletions,
      totalLines: sliced.totalLines,
      loadedStartLine: params.query.offsetLines,
      loadedLineCount: sliced.loadedLineCount,
      hasMoreLines: sliced.hasMoreLines,
      truncatedBySize,
      rawByteLength,
      hunks: sliced.slicedHunks,
    });
  }

  getDiffRawBlob(params: {
    projectId: string;
    taskId: string;
    workspaceRoot: string | null;
    query: GetTaskReportDiffRawQuery;
  }): { buffer: Buffer; mimeType: string; sizeBytes: number } | null {
    const safe = normalizeSafeRepoRelPath(params.query.path);
    if (!safe.ok) {
      return null;
    }
    const mimeType = getImageMimeType(safe.path);
    if (!mimeType) {
      return null;
    }

    const ctx = this.resolveContext(
      params.projectId,
      params.taskId,
      params.workspaceRoot,
    );
    if (!ctx.available) {
      return null;
    }

    if (params.query.side === "new" && ctx.mode === "worktree") {
      try {
        const abs = path.resolve(ctx.gitCwd, safe.path);
        const real = fs.realpathSync(abs);
        if (!isContained(ctx.gitCwd, real)) {
          return null;
        }
        const buffer = fs.readFileSync(real);
        return { buffer, mimeType, sizeBytes: buffer.length };
      } catch {
        return null;
      }
    }

    const targetRef = params.query.side === "old" ? ctx.baseRef : ctx.headRef;
    if (!targetRef || targetRef === EMPTY_TREE_SHA) {
      return null;
    }

    const blob = runGitBuffer(ctx.gitCwd, ["show", `${targetRef}:${safe.path}`], {
      maxBuffer: 15 * 1024 * 1024,
    });
    if (blob.exitCode !== 0) {
      return null;
    }
    return {
      buffer: blob.stdout,
      mimeType,
      sizeBytes: blob.stdout.length,
    };
  }
}

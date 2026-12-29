import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type Database from "better-sqlite3";
import type { ProjectEngineType } from "@gamestudio/protocol";
import type { SchedulingTicket, WorkspaceMode } from "./types.js";
import { GAMESTUDIO_GIT_EXCLUDE_ENTRIES } from "../services/gamestudio-paths.js";
import { ServiceError } from "../services/json-helpers.js";
import {
  canSafelyDeleteWorkspace,
  type SafeDeleteWorkspaceDeps,
} from "./workspace/integrity-guard.js";

export interface GitExecOutput {
  exitCode: number;
  stdout: string;
  stderr: string;
}

export function resolveNodeModulesSymlinkType(
  platform: NodeJS.Platform = process.platform,
): "junction" | "dir" {
  return platform === "win32" ? "junction" : "dir";
}

function hasLongpathsConfigArg(args: ReadonlyArray<string>): boolean {
  for (let i = 0; i < args.length - 1; i++) {
    if (args[i] === "-c" && /^core\.longpaths=/i.test(args[i + 1] ?? "")) {
      return true;
    }
  }
  return false;
}

export async function runGitExec(
  cwd: string,
  args: string[],
  options: {
    throwOnError?: boolean;
    env?: NodeJS.ProcessEnv;
    stdin?: string;
  } = {},
): Promise<GitExecOutput> {
  const throwOnError = options.throwOnError ?? true;
  const effectiveArgs = hasLongpathsConfigArg(args)
    ? args
    : ["-c", "core.longpaths=true", ...args];
  return new Promise<GitExecOutput>((resolve, reject) => {
    const child = execFile(
      "git",
      effectiveArgs,
      {
        cwd,
        shell: false,
        encoding: "utf8",
        maxBuffer: 10 * 1024 * 1024,
        windowsHide: true,
        env: {
          ...process.env,
          GIT_TERMINAL_PROMPT: "0",
          ...(options.env ?? {}),
        },
      },
      (err, stdout, stderr) => {
        const exitCode =
          err && typeof (err as NodeJS.ErrnoException).code === "number"
            ? Number((err as NodeJS.ErrnoException).code)
            : err
              ? 1
              : 0;
        const result: GitExecOutput = {
          exitCode,
          stdout: (stdout ?? "").trim(),
          stderr: (stderr ?? "").trim(),
        };
        if (err && throwOnError) {
          reject(
            new Error(
              `git ${effectiveArgs.join(" ")} failed (exit ${exitCode}): ${result.stderr || err.message}`,
            ),
          );
          return;
        }
        resolve(result);
      },
    );
    if (options.stdin !== undefined && child.stdin) {
      child.stdin.on("error", () => undefined);
      child.stdin.end(options.stdin, "utf8");
    }
  });
}

function isContained(rootReal: string, candidate: string): boolean {
  return candidate === rootReal || candidate.startsWith(rootReal + path.sep);
}

export interface WorkspacePlan {
  mode: WorkspaceMode;
  isGitRepo: boolean;
  isDirty: boolean;
  snapshotUsed?: boolean;
  targetBranch: string | null;
  baseCommitSha: string | null;
  reason: string;
}

export interface CreateProjectWorktreeParams {
  projectRoot: string;
  ticketId: string;
  slug?: string;
  targetBranch?: string | null;
  baseCommitSha?: string | null;
  snapshotUsed?: boolean;
}

export interface WorkspaceCheckpointResult {
  committed: boolean;
  commitSha: string | null;
  message?: string;
  reason?: string;
}

export interface WorkspaceSnapshotResult {
  commitSha: string;
  treeSha: string;
  snapshotUsed: boolean;
}

export interface CreatedProjectWorktree {
  worktreePath: string;
  branchName: string;
  targetBranch: string;
  baseCommitSha: string;
  hydratedNodeModules: boolean;
}

export interface RemoveProjectWorktreeParams {
  projectRoot: string;
  worktreePath: string | null;
  branchName?: string | null;
  targetBranch?: string | null;
  forceDeleteBranch?: boolean;
  /** Only set true for explicit user discard, internal rollback, or post-verified merge cleanup. */
  forceUserDiscard?: boolean;
  safetyDeps?: Partial<SafeDeleteWorkspaceDeps>;
}

export interface OrphanGcResult {
  removedPaths: string[];
  preservedPaths: string[];
}

export interface ExpiredFailedWorktreeGcSkip {
  ticketId: string | null;
  worktreePath: string;
  status: string | null;
  reason: string;
}

export interface ExpiredFailedWorktreeGcResult {
  removedCount: number;
  removedPaths: string[];
  removedTicketIds: string[];
  preservedDirtyTicketIds?: string[];
  skipped: ExpiredFailedWorktreeGcSkip[];
}

export interface WorktreeManagerOptions {
  db?: Database.Database;
  safetyDeps?: SafeDeleteWorkspaceDeps;
  onPreservedDirty?: (info: {
    ticketId: string;
    worktreePath: string;
    reason: string;
  }) => void;
}

const PROTECTED_WORKTREE_GC_STATUSES = new Set([
  "waiting_deps",
  "queued",
  "running",
  "waiting_human",
  "ready_to_merge",
  "merging",
  "merge_blocked",
  "blocked",
]);

function inferProjectRootFromWorktreePath(worktreePath: string): string | null {
  const resolved = fs.existsSync(worktreePath)
    ? fs.realpathSync(worktreePath)
    : path.resolve(worktreePath);
  const marker = `${path.sep}.gamestudio${path.sep}worktrees${path.sep}`;
  const idx = resolved.lastIndexOf(marker);
  if (idx <= 0) return null;
  const candidate = resolved.slice(0, idx);
  return fs.existsSync(candidate) ? fs.realpathSync(candidate) : null;
}

export function extractShortTicketId(ticketId: string): string {
  const cleaned = ticketId
    .replace(/^tkt-/, "")
    .replace(/[^a-zA-Z0-9_-]/g, "");
  return cleaned.slice(0, 8) || "wt";
}

function sanitizeSlug(raw: string | undefined): string {
  const cleaned = (raw ?? "task")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32);
  return cleaned || "task";
}

/**
 * Manages project-local isolated git worktrees inside `<projectRoot>/.gamestudio/worktrees/`
 * with zero `.gitignore` mutation, safe dirty-main checks, fast dependency hydration, and GC.
 */
export class WorktreeManager {
  private readonly adminChains = new Map<string, Promise<unknown>>();
  private readonly db?: Database.Database;
  private readonly safetyDeps?: SafeDeleteWorkspaceDeps;
  private readonly onPreservedDirty?: WorktreeManagerOptions["onPreservedDirty"];

  constructor(options: WorktreeManagerOptions = {}) {
    this.db = options.db;
    this.safetyDeps = options.safetyDeps;
    this.onPreservedDirty = options.onPreservedDirty;
  }

  /**
   * Executes a fast metadata-only Git admin operation under the per-project mutex.
   * Checkout I/O and LFS transfers MUST run outside this lock to avoid head-of-line blocking.
   */
  runInAdminLock<T>(projectRoot: string, fn: () => Promise<T>): Promise<T> {
    const rootReal = fs.existsSync(projectRoot)
      ? fs.realpathSync(projectRoot)
      : path.resolve(projectRoot);
    return this.runAdminSerialized(rootReal, fn);
  }

  private markLeasePreservedDirty(worktreePath: string, reason: string): void {
    if (!this.db) return;
    try {
      const hasTable = this.db
        .prepare(
          "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'workspace_leases' LIMIT 1",
        )
        .get();
      if (!hasTable) return;
      this.db
        .prepare(
          `UPDATE workspace_leases
           SET status = 'preserved_dirty', gc_blocked_reason = ?, updated_at = ?
           WHERE root_path = ? AND status IN ('preparing', 'active', 'failed', 'preserved_dirty')`,
        )
        .run(reason, Date.now(), worktreePath);
    } catch {
      // Non-fatal metadata update
    }
  }

  private runAdminSerialized<T>(rootReal: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.adminChains.get(rootReal) ?? Promise.resolve();
    const next = prev.catch(() => undefined).then(fn);
    const tail = next.then(
      () => undefined,
      () => undefined,
    );
    this.adminChains.set(rootReal, tail);
    return next.finally(() => {
      if (this.adminChains.get(rootReal) === tail) {
        this.adminChains.delete(rootReal);
      }
    });
  }

  static worktreesBaseDir(projectRoot: string): string {
    const rootReal = fs.realpathSync(projectRoot);
    return path.join(rootReal, ".gamestudio", "worktrees");
  }

  async ensureGitExclude(projectRoot: string): Promise<void> {
    const rootReal = fs.realpathSync(projectRoot);
    const res = await runGitExec(rootReal, ["rev-parse", "--git-common-dir"], {
      throwOnError: false,
    });
    if (res.exitCode !== 0 || !res.stdout) return;
    const commonDir = path.isAbsolute(res.stdout)
      ? res.stdout
      : path.resolve(rootReal, res.stdout);
    const infoDir = path.join(commonDir, "info");
    fs.mkdirSync(infoDir, { recursive: true });
    const excludePath = path.join(infoDir, "exclude");
    const existing = fs.existsSync(excludePath)
      ? fs.readFileSync(excludePath, "utf8")
      : "";
    const lines = existing.split(/\r?\n/).map((l) => l.trim());
    const desiredEntries = [...GAMESTUDIO_GIT_EXCLUDE_ENTRIES];

    // If root-level node_modules is already git-ignored (e.g., `node_modules/` in .gitignore) and
    // untracked, exclude `/node_modules` (leading slash, no trailing slash) in `.git/info/exclude`
    // so hydrated symlinks inside worktrees are ignored by Git without mutating `.gitignore`.
    const nmIgnored =
      (
        await runGitExec(rootReal, ["check-ignore", "-q", "node_modules"], {
          throwOnError: false,
        })
      ).exitCode === 0 ||
      (
        await runGitExec(rootReal, ["check-ignore", "-q", "node_modules/"], {
          throwOnError: false,
        })
      ).exitCode === 0;
    if (nmIgnored) {
      const trackedNm = await runGitExec(rootReal, ["ls-files", "--", "node_modules"], {
        throwOnError: false,
      });
      if (!trackedNm.stdout.trim()) {
        desiredEntries.push("/node_modules");
      }
    }

    const entriesToAdd = desiredEntries.filter((entry) => !lines.includes(entry));
    if (entriesToAdd.length > 0) {
      const prefix =
        existing.length === 0 || existing.endsWith("\n") ? "" : "\n";
      fs.appendFileSync(excludePath, `${prefix}${entriesToAdd.join("\n")}\n`, "utf8");
    }
  }

  async planWorkspaceMode(
    projectRoot: string | null,
    options: {
      engineType?: ProjectEngineType;
      forceSerial?: boolean;
      hasExclusiveLock?: boolean;
      allowDirtySnapshot?: boolean;
    } = {},
  ): Promise<WorkspacePlan> {
    if (!projectRoot || !fs.existsSync(projectRoot)) {
      return {
        mode: "serial_shared",
        isGitRepo: false,
        isDirty: false,
        targetBranch: null,
        baseCommitSha: null,
        reason: "工作目录不存在，降级为串行共享模式",
      };
    }

    const rootReal = fs.realpathSync(projectRoot);
    return this.runAdminSerialized(rootReal, () =>
      this.planWorkspaceModeInternal(rootReal, options),
    );
  }

  async createWorkspaceSnapshotCommit(
    projectRoot: string,
    options: { parentSha?: string } = {},
  ): Promise<WorkspaceSnapshotResult> {
    const rootReal = fs.realpathSync(projectRoot);
    return this.runAdminSerialized(rootReal, () =>
      this.createWorkspaceSnapshotCommitInternal(rootReal, options),
    );
  }

  private async createWorkspaceSnapshotCommitInternal(
    rootReal: string,
    options: { parentSha?: string } = {},
  ): Promise<WorkspaceSnapshotResult> {
    await this.ensureGitExclude(rootReal);
    const headSha = (await runGitExec(rootReal, ["rev-parse", "HEAD"])).stdout.trim();
    const headTreeSha = (
      await runGitExec(rootReal, ["rev-parse", "HEAD^{tree}"])
    ).stdout.trim();
    const gitDirRaw = (await runGitExec(rootReal, ["rev-parse", "--git-dir"])).stdout.trim();
    const absGitDir = path.isAbsolute(gitDirRaw)
      ? gitDirRaw
      : path.resolve(rootReal, gitDirRaw);
    const tmpIndex = path.join(
      absGitDir,
      `gs-snap-index-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    );

    try {
      const snapEnv = { GIT_INDEX_FILE: tmpIndex };
      await runGitExec(rootReal, ["read-tree", "HEAD"], { env: snapEnv });
      await runGitExec(rootReal, ["add", "-A"], { env: snapEnv });
      const treeSha = (
        await runGitExec(rootReal, ["write-tree"], { env: snapEnv })
      ).stdout.trim();

      if (!options.parentSha && treeSha === headTreeSha) {
        return { commitSha: headSha, treeSha, snapshotUsed: false };
      }

      const parentSha = options.parentSha?.trim() || headSha;
      const commitArgs = [
        "commit-tree",
        treeSha,
        "-p",
        parentSha,
        "-m",
        "gamestudio: read-only workspace snapshot",
      ];
      let commitRes = await runGitExec(rootReal, commitArgs, {
        throwOnError: false,
      });
      if (commitRes.exitCode !== 0) {
        commitRes = await runGitExec(rootReal, [
          "-c",
          "user.name=GameStudio Snapshot",
          "-c",
          "user.email=snapshot@gamestudio.local",
          ...commitArgs,
        ]);
      }
      return {
        commitSha: commitRes.stdout.trim(),
        treeSha,
        snapshotUsed: true,
      };
    } finally {
      fs.rmSync(tmpIndex, { force: true });
    }
  }

  private async planWorkspaceModeInternal(
    rootReal: string,
    options: {
      engineType?: ProjectEngineType;
      forceSerial?: boolean;
      hasExclusiveLock?: boolean;
      allowDirtySnapshot?: boolean;
    },
  ): Promise<WorkspacePlan> {
    const inside = await runGitExec(
      rootReal,
      ["rev-parse", "--is-inside-work-tree"],
      { throwOnError: false },
    );
    if (inside.exitCode !== 0 || inside.stdout !== "true") {
      return {
        mode: "serial_shared",
        isGitRepo: false,
        isDirty: false,
        targetBranch: null,
        baseCommitSha: null,
        reason: "非 Git 仓库，降级为串行共享模式",
      };
    }

    const headRes = await runGitExec(rootReal, ["rev-parse", "HEAD"], {
      throwOnError: false,
    });
    if (headRes.exitCode !== 0 || !headRes.stdout) {
      return {
        mode: "serial_shared",
        isGitRepo: true,
        isDirty: false,
        targetBranch: null,
        baseCommitSha: null,
        reason: "仓库尚无初始提交，降级为串行共享模式",
      };
    }

    const branchRes = await runGitExec(
      rootReal,
      ["rev-parse", "--abbrev-ref", "HEAD"],
      { throwOnError: false },
    );
    const targetBranch =
      branchRes.exitCode === 0 &&
      branchRes.stdout &&
      branchRes.stdout !== "HEAD"
        ? branchRes.stdout
        : "main";

    await this.ensureGitExclude(rootReal);
    const statusRes = await runGitExec(rootReal, ["status", "--porcelain"], {
      throwOnError: false,
    });
    const isDirty = statusRes.stdout.length > 0;

    if (options.forceSerial) {
      return {
        mode: "serial_shared",
        isGitRepo: true,
        isDirty,
        targetBranch,
        baseCommitSha: headRes.stdout,
        reason: "策略要求显式串行执行",
      };
    }

    if (options.hasExclusiveLock) {
      return {
        mode: "serial_shared",
        isGitRepo: true,
        isDirty,
        targetBranch,
        baseCommitSha: headRes.stdout,
        reason: `存在引擎独占锁（${options.engineType ?? "custom"}），降级为串行共享`,
      };
    }

    if (isDirty) {
      if (options.allowDirtySnapshot) {
        const snap = await this.createWorkspaceSnapshotCommitInternal(rootReal);
        return {
          mode: "isolated_worktree",
          isGitRepo: true,
          isDirty: true,
          snapshotUsed: snap.snapshotUsed,
          targetBranch,
          baseCommitSha: snap.commitSha,
          reason: snap.snapshotUsed
            ? "主工作区存在未提交改动，已通过只读临时索引快照（含未跟踪文件）创建隔离 Worktree"
            : "主工作区仅含可忽略改动，基于 HEAD 创建隔离 Worktree",
        };
      }
      return {
        mode: "serial_shared",
        isGitRepo: true,
        isDirty: true,
        targetBranch,
        baseCommitSha: headRes.stdout,
        reason: "主工作区存在未提交改动，安全降级为串行共享（绝不私自 git stash）",
      };
    }

    return {
      mode: "isolated_worktree",
      isGitRepo: true,
      isDirty: false,
      targetBranch,
      baseCommitSha: headRes.stdout,
      reason: "主工作区干净，可使用项目内独立 Worktree 并发隔离",
    };
  }

  async createWorktree(
    params: CreateProjectWorktreeParams,
  ): Promise<CreatedProjectWorktree> {
    const rootReal = fs.realpathSync(params.projectRoot);
    const prepared = await this.runAdminSerialized(rootReal, () =>
      this.createWorktreeAdminOnly(rootReal, params),
    );

    const wtReal = fs.realpathSync(prepared.wtPath);
    if (!isContained(prepared.wtBaseReal, wtReal)) {
      await this.removeWorktree({
        projectRoot: rootReal,
        worktreePath: wtReal,
        branchName: prepared.branchName,
        forceDeleteBranch: true,
        forceUserDiscard: true,
      });
      throw new Error(`Created worktree escapes .gamestudio/worktrees: ${wtReal}`);
    }

    let hydratedNodeModules = false;
    try {
      await runGitExec(wtReal, ["checkout", "-f", prepared.branchName], {
        env: { GIT_LFS_SKIP_SMUDGE: "1" },
      });
      hydratedNodeModules = await this.tryHydrateNodeModules(
        rootReal,
        wtReal,
        params.snapshotUsed === true,
      );
      await this.runPrepareHooks(rootReal, wtReal);
    } catch (err) {
      await this.runAdminSerialized(rootReal, () =>
        this.removeWorktreeInternal(rootReal, {
          projectRoot: rootReal,
          worktreePath: wtReal,
          branchName: prepared.branchName,
          forceDeleteBranch: true,
          forceUserDiscard: true,
        }),
      );
      throw err;
    }

    return {
      worktreePath: wtReal,
      branchName: prepared.branchName,
      targetBranch: prepared.targetBranch,
      baseCommitSha: prepared.baseCommitSha,
      hydratedNodeModules,
    };
  }

  private async createWorktreeAdminOnly(
    rootReal: string,
    params: CreateProjectWorktreeParams,
  ): Promise<{
    wtBaseReal: string;
    wtPath: string;
    branchName: string;
    targetBranch: string;
    baseCommitSha: string;
  }> {
    await this.ensureGitExclude(rootReal);

    const wtBase = WorktreeManager.worktreesBaseDir(rootReal);
    fs.mkdirSync(wtBase, { recursive: true });
    const wtBaseReal = fs.realpathSync(wtBase);
    if (!isContained(rootReal, wtBaseReal)) {
      throw new Error(`Worktree base escapes project root: ${wtBaseReal}`);
    }

    let targetBranch = params.targetBranch?.trim() || "";
    if (!targetBranch) {
      const br = await runGitExec(
        rootReal,
        ["rev-parse", "--abbrev-ref", "HEAD"],
        { throwOnError: false },
      );
      targetBranch =
        br.exitCode === 0 && br.stdout && br.stdout !== "HEAD" ? br.stdout : "main";
    }

    let baseCommitSha = params.baseCommitSha?.trim() || "";
    if (!baseCommitSha) {
      const headShaRes = await runGitExec(rootReal, ["rev-parse", targetBranch], {
        throwOnError: false,
      });
      baseCommitSha =
        headShaRes.exitCode === 0 && headShaRes.stdout
          ? headShaRes.stdout
          : (await runGitExec(rootReal, ["rev-parse", "HEAD"])).stdout;
    }

    const shortId = extractShortTicketId(params.ticketId);
    const safeSlug = sanitizeSlug(params.slug);
    const dirName = `${shortId}-${safeSlug}`;
    const wtPath = path.join(wtBaseReal, dirName);
    const branchName = `gs/ticket/${dirName}`;

    if (fs.existsSync(wtPath)) {
      await runGitExec(rootReal, ["worktree", "remove", "--force", wtPath], {
        throwOnError: false,
      });
      fs.rmSync(wtPath, { recursive: true, force: true });
    }
    await runGitExec(rootReal, ["worktree", "prune"], { throwOnError: false });

    const existingBranch = await runGitExec(
      rootReal,
      ["show-ref", "--verify", "--quiet", `refs/heads/${branchName}`],
      { throwOnError: false },
    );
    if (existingBranch.exitCode === 0) {
      await runGitExec(rootReal, ["branch", "-D", branchName], {
        throwOnError: false,
      });
    }

    await runGitExec(
      rootReal,
      [
        "worktree",
        "add",
        "--no-checkout",
        "-b",
        branchName,
        wtPath,
        baseCommitSha,
      ],
      { env: { GIT_LFS_SKIP_SMUDGE: "1" } },
    );

    return {
      wtBaseReal,
      wtPath,
      branchName,
      targetBranch,
      baseCommitSha,
    };
  }

  private async tryHydrateNodeModules(
    rootReal: string,
    wtReal: string,
    snapshotUsed = false,
  ): Promise<boolean> {
    const srcNm = path.join(rootReal, "node_modules");
    const dstNm = path.join(wtReal, "node_modules");
    if (!fs.existsSync(srcNm) || fs.existsSync(dstNm)) {
      return false;
    }

    // Do not link if package-lock.json or package.json has uncommitted drift on main
    // unless the worktree was created from a dirty snapshot that mirrors those exact files.
    if (!snapshotUsed) {
      const lockDrift = await runGitExec(
        rootReal,
        ["status", "--porcelain", "--", "package-lock.json", "pnpm-lock.yaml", "package.json"],
        { throwOnError: false },
      );
      if (lockDrift.stdout.length > 0) {
        return false;
      }
    }

    // Check in rootReal where node_modules/ exists as a directory so trailing-slash .gitignore patterns match
    const ignored = await runGitExec(
      rootReal,
      ["check-ignore", "-q", "node_modules"],
      { throwOnError: false },
    );
    const ignoredWithSlash =
      ignored.exitCode === 0
        ? ignored
        : await runGitExec(rootReal, ["check-ignore", "-q", "node_modules/"], {
            throwOnError: false,
          });
    if (ignoredWithSlash.exitCode !== 0) {
      return false;
    }

    await this.ensureGitExclude(rootReal);
    fs.symlinkSync(srcNm, dstNm, resolveNodeModulesSymlinkType());
    return true;
  }

  private async runPrepareHooks(rootReal: string, wtReal: string): Promise<void> {
    const prepareConfigPath = path.join(
      rootReal,
      ".gamestudio",
      "worktree-prepare.json",
    );
    if (
      !fs.existsSync(prepareConfigPath) ||
      fs.lstatSync(prepareConfigPath).isSymbolicLink()
    ) {
      return;
    }

    let parsed: {
      command?: string;
      commands?: Array<{ command?: string; timeoutSec?: number }>;
    };
    try {
      parsed = JSON.parse(
        await fs.promises.readFile(prepareConfigPath, "utf8"),
      ) as typeof parsed;
    } catch (err) {
      throw new Error(
        `Worktree prepare config invalid JSON: ${err instanceof Error ? err.message : String(err)}`,
      );
    }

    const cmds: Array<{ command: string; timeoutSec?: number }> = [];
    if (typeof parsed.command === "string" && parsed.command.trim()) {
      cmds.push({ command: parsed.command });
    }
    if (Array.isArray(parsed.commands)) {
      for (const item of parsed.commands) {
        if (typeof item?.command === "string" && item.command.trim()) {
          cmds.push({ command: item.command, timeoutSec: item.timeoutSec });
        }
      }
    }

    for (const item of cmds.slice(0, 5)) {
      const timeoutMs = Math.min(
        Math.max((item.timeoutSec ?? 30) * 1000, 1000),
        120_000,
      );
      try {
        const isWin = process.platform === "win32";
        const shellBin = isWin ? process.env.ComSpec || "cmd.exe" : "/bin/sh";
        const shellArgs = isWin ? ["/d", "/s", "/c", item.command] : ["-c", item.command];
        await new Promise<void>((resolve, reject) => {
          execFile(
            shellBin,
            shellArgs,
            {
              cwd: wtReal,
              timeout: timeoutMs,
              encoding: "utf8",
              maxBuffer: 10 * 1024 * 1024,
              windowsHide: true,
            },
            (err) => {
              if (err) {
                reject(err);
                return;
              }
              resolve();
            },
          );
        });
      } catch (err) {
        throw new Error(
          `Worktree prepare command failed (${item.command}): ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
  }

  async removeWorktree(params: RemoveProjectWorktreeParams): Promise<void> {
    if (!fs.existsSync(params.projectRoot)) return;
    const rootReal = fs.realpathSync(params.projectRoot);
    if (!params.forceUserDiscard && params.worktreePath && fs.existsSync(params.worktreePath)) {
      const safetyDeps: SafeDeleteWorkspaceDeps = {
        ...this.safetyDeps,
        ...params.safetyDeps,
      };
      const safety = await canSafelyDeleteWorkspace(safetyDeps, {
        projectRoot: rootReal,
        worktreePath: params.worktreePath,
        branchName: params.branchName,
        targetBranch: params.targetBranch,
        discardedByUser: false,
      });
      if (!safety.safe) {
        const reason = safety.blockedReason ?? "unsafe_to_delete";
        this.markLeasePreservedDirty(fs.realpathSync(params.worktreePath), reason);
        throw new ServiceError(
          `Refusing to delete worktree '${params.worktreePath}': ${reason}`,
          409,
          "WORKTREE_DELETE_BLOCKED",
        );
      }
    }
    await this.runAdminSerialized(rootReal, () =>
      this.removeWorktreeInternal(rootReal, params),
    );
  }

  private async removeWorktreeInternal(
    rootReal: string,
    params: RemoveProjectWorktreeParams,
  ): Promise<void> {
    const wtBase = path.join(rootReal, ".gamestudio", "worktrees");

    if (params.worktreePath) {
      const resolvedWt = fs.existsSync(params.worktreePath)
        ? fs.realpathSync(params.worktreePath)
        : path.resolve(params.worktreePath);
      const wtBaseRef = fs.existsSync(wtBase) ? fs.realpathSync(wtBase) : wtBase;
      if (!isContained(wtBaseRef, resolvedWt)) {
        throw new Error(
          `Refusing to remove worktree outside ${wtBaseRef}: ${resolvedWt}`,
        );
      }
      await runGitExec(rootReal, ["worktree", "remove", "--force", resolvedWt], {
        throwOnError: false,
      });
      if (fs.existsSync(resolvedWt)) {
        await fs.promises.rm(resolvedWt, { recursive: true, force: true });
      }
    }

    await runGitExec(rootReal, ["worktree", "prune"], { throwOnError: false });

    if (params.branchName) {
      const flag = params.forceDeleteBranch ? "-D" : "-d";
      const res = await runGitExec(rootReal, ["branch", flag, params.branchName], {
        throwOnError: false,
      });
      if (res.exitCode !== 0 && params.forceDeleteBranch) {
        await runGitExec(rootReal, ["branch", "-D", params.branchName], {
          throwOnError: false,
        });
      }
    }
  }

  /**
   * Startup GC: scans `<projectRoot>/.gamestudio/worktrees/` and removes ONLY
   * directories belonging to already `merged` tickets (or explicit `discarded_by_user`).
   * Retained (`failed`, `blocked`, `stopped`, `merge_blocked`), running, and unknown dirs are preserved.
   */
  async reconcileOrphanWorktrees(params: {
    projectRoot: string;
    tickets: SchedulingTicket[];
  }): Promise<OrphanGcResult> {
    if (!fs.existsSync(params.projectRoot)) {
      return { removedPaths: [], preservedPaths: [] };
    }
    const rootReal = fs.realpathSync(params.projectRoot);
    const wtBase = path.join(rootReal, ".gamestudio", "worktrees");
    if (!fs.existsSync(wtBase)) {
      return { removedPaths: [], preservedPaths: [] };
    }

    const removedPaths: string[] = [];
    const preservedPaths: string[] = [];
    const entries = fs.readdirSync(wtBase, { withFileTypes: true });

    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const fullPath = fs.realpathSync(path.join(wtBase, entry.name));
      const matched = params.tickets.find((t) => {
        if (t.worktreePath && path.resolve(t.worktreePath) === path.resolve(fullPath)) {
          return true;
        }
        const shortId = extractShortTicketId(t.id);
        return entry.name.startsWith(`${shortId}-`);
      });

      if (!matched) {
        preservedPaths.push(fullPath);
        continue;
      }

      const safeToGc =
        matched.status === "merged" ||
        (matched.status === "stopped" &&
          matched.retainedReason === "discarded_by_user");

      if (safeToGc) {
        await this.removeWorktree({
          projectRoot: rootReal,
          worktreePath: fullPath,
          branchName: matched.branchName,
          forceDeleteBranch: matched.status === "stopped",
          forceUserDiscard:
            matched.status === "merged" ||
            matched.retainedReason === "discarded_by_user",
        });
        removedPaths.push(fullPath);
      } else {
        preservedPaths.push(fullPath);
      }
    }

    return { removedPaths, preservedPaths };
  }

  /**
   * Garbage-collects ONLY `failed` / `stopped` worktrees whose `worktreeGcAfter` deadline has elapsed.
   * Strictly skips active, waiting_human, ready_to_merge, merging, merge_blocked, blocked, merged,
   * unexpired, and untracked directories and records why each entry was skipped.
   */
  async reconcileExpiredFailedWorktrees(
    tickets: SchedulingTicket[],
    now?: number,
    safetyDeps?: Partial<SafeDeleteWorkspaceDeps>,
  ): Promise<ExpiredFailedWorktreeGcResult>;
  async reconcileExpiredFailedWorktrees(params: {
    projectRoot: string;
    tickets: SchedulingTicket[];
    now?: number;
    safetyDeps?: Partial<SafeDeleteWorkspaceDeps>;
  }): Promise<ExpiredFailedWorktreeGcResult>;
  async reconcileExpiredFailedWorktrees(
    ticketsOrParams:
      | SchedulingTicket[]
      | {
          projectRoot: string;
          tickets: SchedulingTicket[];
          now?: number;
          safetyDeps?: Partial<SafeDeleteWorkspaceDeps>;
        },
    nowArg?: number,
    safetyDepsArg?: Partial<SafeDeleteWorkspaceDeps>,
  ): Promise<ExpiredFailedWorktreeGcResult> {
    const isArray = Array.isArray(ticketsOrParams);
    const tickets = isArray ? ticketsOrParams : ticketsOrParams.tickets;
    const effectiveNow = isArray ? (nowArg ?? Date.now()) : (ticketsOrParams.now ?? Date.now());
    const effectiveSafetyDeps: SafeDeleteWorkspaceDeps = {
      ...this.safetyDeps,
      ...(isArray ? safetyDepsArg : ticketsOrParams.safetyDeps),
    };
    const explicitRoot =
      !isArray && fs.existsSync(ticketsOrParams.projectRoot)
        ? fs.realpathSync(ticketsOrParams.projectRoot)
        : null;

    const removedPaths: string[] = [];
    const removedTicketIds: string[] = [];
    const preservedDirtyTicketIds: string[] = [];
    const skipped: ExpiredFailedWorktreeGcSkip[] = [];
    const handledPaths = new Set<string>();

    for (const ticket of tickets) {
      if (!ticket.worktreePath) {
        continue;
      }
      const rawWtPath = ticket.worktreePath;
      const wtExists = fs.existsSync(rawWtPath);
      const normalizedWtPath = wtExists ? fs.realpathSync(rawWtPath) : path.resolve(rawWtPath);
      handledPaths.add(normalizedWtPath);

      if (PROTECTED_WORKTREE_GC_STATUSES.has(ticket.status)) {
        skipped.push({
          ticketId: ticket.id,
          worktreePath: normalizedWtPath,
          status: ticket.status,
          reason: `protected_status:${ticket.status}`,
        });
        continue;
      }
      if (ticket.status !== "failed" && ticket.status !== "stopped") {
        skipped.push({
          ticketId: ticket.id,
          worktreePath: normalizedWtPath,
          status: ticket.status,
          reason: `non_failed_status:${ticket.status}`,
        });
        continue;
      }
      if (ticket.worktreeGcAfter == null) {
        skipped.push({
          ticketId: ticket.id,
          worktreePath: normalizedWtPath,
          status: ticket.status,
          reason: "no_gc_deadline",
        });
        continue;
      }
      if (ticket.worktreeGcAfter > effectiveNow) {
        skipped.push({
          ticketId: ticket.id,
          worktreePath: normalizedWtPath,
          status: ticket.status,
          reason: "retention_not_expired",
        });
        continue;
      }
      if (!wtExists) {
        skipped.push({
          ticketId: ticket.id,
          worktreePath: normalizedWtPath,
          status: ticket.status,
          reason: "worktree_missing",
        });
        continue;
      }
      const projectRoot = explicitRoot ?? inferProjectRootFromWorktreePath(normalizedWtPath);
      if (!projectRoot) {
        skipped.push({
          ticketId: ticket.id,
          worktreePath: normalizedWtPath,
          status: ticket.status,
          reason: "project_root_unresolved",
        });
        continue;
      }
      const wtBase = path.join(projectRoot, ".gamestudio", "worktrees");
      const wtBaseRef = fs.existsSync(wtBase) ? fs.realpathSync(wtBase) : wtBase;
      if (!isContained(wtBaseRef, normalizedWtPath)) {
        skipped.push({
          ticketId: ticket.id,
          worktreePath: normalizedWtPath,
          status: ticket.status,
          reason: "outside_worktree_base",
        });
        continue;
      }

      const ticketWithOptionalSession = ticket as SchedulingTicket & {
        activeSessionId?: string | null;
      };
      const safety = await canSafelyDeleteWorkspace(effectiveSafetyDeps, {
        projectRoot,
        worktreePath: normalizedWtPath,
        branchName: ticket.branchName,
        targetBranch: ticket.targetBranch,
        ticketStatus: ticket.status,
        activeSessionId: ticketWithOptionalSession.activeSessionId ?? null,
        discardedByUser: ticket.retainedReason === "discarded_by_user",
      });
      if (!safety.safe) {
        const reason = safety.blockedReason ?? "unsafe_to_delete";
        preservedDirtyTicketIds.push(ticket.id);
        this.markLeasePreservedDirty(normalizedWtPath, reason);
        this.onPreservedDirty?.({
          ticketId: ticket.id,
          worktreePath: normalizedWtPath,
          reason,
        });
        skipped.push({
          ticketId: ticket.id,
          worktreePath: normalizedWtPath,
          status: ticket.status,
          reason,
        });
        continue;
      }

      await this.removeWorktree({
        projectRoot,
        worktreePath: normalizedWtPath,
        branchName: ticket.branchName,
        forceDeleteBranch: true,
        forceUserDiscard: true,
      });
      removedPaths.push(normalizedWtPath);
      removedTicketIds.push(ticket.id);
    }

    if (explicitRoot) {
      const wtBase = path.join(explicitRoot, ".gamestudio", "worktrees");
      if (fs.existsSync(wtBase)) {
        for (const entry of fs.readdirSync(wtBase, { withFileTypes: true })) {
          if (!entry.isDirectory()) continue;
          const fullPath = fs.realpathSync(path.join(wtBase, entry.name));
          if (handledPaths.has(fullPath)) continue;
          skipped.push({
            ticketId: null,
            worktreePath: fullPath,
            status: null,
            reason: "untracked_worktree_dir",
          });
        }
      }
    }

    return {
      removedCount: removedPaths.length,
      removedPaths,
      removedTicketIds,
      preservedDirtyTicketIds,
      skipped,
    };
  }

  /** 创建明确的人工 Checkpoint 提交，以便后续脏工作区恢复并发隔离 */
  async createCheckpointCommit(
    projectRoot: string,
    message?: string,
  ): Promise<WorkspaceCheckpointResult> {
    if (!fs.existsSync(projectRoot)) {
      throw new Error(`Project root does not exist: ${projectRoot}`);
    }
    const rootReal = fs.realpathSync(projectRoot);
    const inside = await runGitExec(
      rootReal,
      ["rev-parse", "--is-inside-work-tree"],
      { throwOnError: false },
    );
    if (inside.exitCode !== 0 || inside.stdout !== "true") {
      throw new Error(`Not a git repository: ${rootReal}`);
    }

    await this.ensureGitExclude(rootReal);
    const statusRes = await runGitExec(rootReal, ["status", "--porcelain"]);
    if (!statusRes.stdout.trim()) {
      const headRes = await runGitExec(rootReal, ["rev-parse", "HEAD"], {
        throwOnError: false,
      });
      return {
        committed: false,
        commitSha: headRes.exitCode === 0 ? headRes.stdout.trim() : null,
        reason: "工作区已干净，无需创建 Checkpoint 提交",
      };
    }

    const commitMsg =
      message?.trim() ||
      "chore(gamestudio): workspace checkpoint before parallel worktrees";
    await runGitExec(rootReal, ["add", "-A"]);
    await runGitExec(rootReal, ["commit", "-m", commitMsg]);
    const headRes = await runGitExec(rootReal, ["rev-parse", "HEAD"]);
    return {
      committed: true,
      commitSha: headRes.stdout.trim(),
      message: commitMsg,
    };
  }
}

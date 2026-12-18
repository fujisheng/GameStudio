import { execFile } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export const DEFAULT_PROTECTED_BRANCHES = ["main", "master"] as const;

export interface GitExecResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

export interface RunGitOptions {
  throwOnError?: boolean;
}

export class GitCommandError extends Error {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
  readonly args: string[];

  constructor(
    message: string,
    details: {
      exitCode: number;
      stdout: string;
      stderr: string;
      args: string[];
    },
  ) {
    super(message);
    this.name = "GitCommandError";
    this.exitCode = details.exitCode;
    this.stdout = details.stdout;
    this.stderr = details.stderr;
    this.args = details.args;
  }
}

export interface GitSyncParams {
  localPath: string;
  branchName: string;
  baseBranch?: string;
  gitRemote?: string;
  action: "prepare_branch" | "push" | "fetch_and_ff";
  targetCommitSha?: string | null;
  protectedBranches?: string[];
}

export interface GitSyncResult {
  ok: boolean;
  headCommitSha?: string;
  conflictingFiles?: string[];
  dirtyFiles?: string[];
  error?: string;
}

export interface CreateWorktreeParams {
  localPath: string;
  worktreePath: string;
  branchName: string;
  baseRef: string;
  protectedBranches?: string[];
}

export interface CreateWorktreeResult {
  ok: boolean;
  worktreePath: string;
  branchName: string;
  headCommitSha?: string;
  error?: string;
}

export interface RemoveWorktreeParams {
  localPath: string;
  worktreePath: string;
}

export interface RemoveWorktreeResult {
  ok: boolean;
  error?: string;
}

export interface GitMergeParams {
  localPath: string;
  targetBranch: string;
  sourceBranches: string[];
  protectedBranches?: string[];
}

export interface GitMergeResult {
  ok: boolean;
  headCommitSha?: string;
  conflictingFiles?: string[];
  dirtyFiles?: string[];
  error?: string;
}

/** 严格以 shell: false 执行 git 子进程，防止命令拼接注入 */
export async function runGit(
  cwd: string,
  args: string[],
  options: RunGitOptions = {},
): Promise<GitExecResult> {
  const throwOnError = options.throwOnError ?? true;

  return new Promise<GitExecResult>((resolve, reject) => {
    execFile(
      "git",
      args,
      {
        cwd,
        shell: false,
        encoding: "utf8",
        maxBuffer: 10 * 1024 * 1024,
        windowsHide: true,
        env: {
          ...process.env,
          GIT_TERMINAL_PROMPT: "0",
        },
      },
      (err, stdout, stderr) => {
        const out = typeof stdout === "string" ? stdout : "";
        const errText = typeof stderr === "string" ? stderr : "";
        if (!err) {
          resolve({ exitCode: 0, stdout: out, stderr: errText });
          return;
        }

        const execErr = err as NodeJS.ErrnoException & { code?: number | string };
        const exitCode =
          typeof execErr.code === "number" ? execErr.code : 1;

        if (!throwOnError && typeof execErr.code === "number") {
          resolve({ exitCode, stdout: out, stderr: errText });
          return;
        }

        if (throwOnError) {
          reject(
            new GitCommandError(
              `git ${args.join(" ")} failed (exit ${exitCode}): ${errText.trim() || err.message}`,
              {
                exitCode,
                stdout: out,
                stderr: errText,
                args,
              },
            ),
          );
          return;
        }

        reject(err);
      },
    );
  });
}

/** 规范化分支名（去除首尾空白与 refs/heads/ 前缀） */
export function normalizeBranchName(branchName: string): string {
  let normalized = branchName.trim();
  if (normalized.startsWith("refs/heads/")) {
    normalized = normalized.slice("refs/heads/".length);
  }
  return normalized.replace(/^\/+/, "");
}

/** 校验分支是否属于 main / master 或配置的受保护分支 */
export function isProtectedBranch(
  branchName: string,
  protectedBranches: string[] = [...DEFAULT_PROTECTED_BRANCHES],
): boolean {
  const normalized = normalizeBranchName(branchName);
  if (!normalized) {
    return false;
  }

  const lower = normalized.toLowerCase();
  if (lower === "main" || lower === "master") {
    return true;
  }

  for (const rawPattern of protectedBranches) {
    const pattern = normalizeBranchName(rawPattern);
    if (!pattern) {
      continue;
    }
    if (pattern.endsWith("/*")) {
      const prefix = pattern.slice(0, -1);
      if (normalized.startsWith(prefix)) {
        return true;
      }
    } else if (normalized === pattern) {
      return true;
    }
  }

  return false;
}

function unquoteGitPath(rawPath: string): string {
  if (!(rawPath.startsWith('"') && rawPath.endsWith('"') && rawPath.length >= 2)) {
    return rawPath;
  }
  const inner = rawPath.slice(1, -1);
  return inner
    .replace(/\\"/g, '"')
    .replace(/\\\\/g, "\\")
    .replace(/\\t/g, "\t")
    .replace(/\\n/g, "\n");
}

function parsePorcelainPath(status: string, rawPayload: string): string {
  const isRenameOrCopy =
    status[0] === "R" ||
    status[0] === "C" ||
    status[1] === "R" ||
    status[1] === "C";
  if (isRenameOrCopy) {
    const arrowIdx = rawPayload.indexOf(" -> ");
    if (arrowIdx !== -1) {
      return unquoteGitPath(rawPayload.slice(arrowIdx + 4));
    }
  }
  return unquoteGitPath(rawPayload);
}

/**
 * 读取工作区脏文件清单（使用 git status --porcelain=v1 -uall）。
 * 严禁对整行提前 trim()，确保完整保留前两列 XY 状态位（如 " M foo.txt"）。
 */
export async function getDirtyFiles(cwd: string): Promise<string[]> {
  const res = await runGit(cwd, [
    "-c",
    "core.quotePath=false",
    "status",
    "--porcelain=v1",
    "-uall",
  ]);
  const lines = res.stdout.split(/\r?\n/);
  const files: string[] = [];

  for (const line of lines) {
    if (line.length < 4 || line[2] !== " ") {
      continue;
    }
    const status = line.slice(0, 2);
    const rawPayload = line.slice(3);
    if (rawPayload.length > 0) {
      files.push(parsePorcelainPath(status, rawPayload));
    }
  }

  return files;
}

async function isValidBranchRefName(
  cwd: string,
  normalizedBranch: string,
): Promise<boolean> {
  if (
    !normalizedBranch ||
    normalizedBranch === "HEAD" ||
    normalizedBranch.startsWith("-")
  ) {
    return false;
  }
  const check = await runGit(
    cwd,
    ["check-ref-format", "--branch", normalizedBranch],
    { throwOnError: false },
  );
  return check.exitCode === 0;
}

async function refExists(cwd: string, fullRef: string): Promise<boolean> {
  const res = await runGit(
    cwd,
    ["show-ref", "--verify", "--quiet", fullRef],
    { throwOnError: false },
  );
  return res.exitCode === 0;
}

async function remoteExists(cwd: string, remoteName: string): Promise<boolean> {
  const res = await runGit(cwd, ["remote"], { throwOnError: false });
  if (res.exitCode !== 0) {
    return false;
  }
  return res.stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .includes(remoteName);
}

async function getHeadSha(cwd: string): Promise<string> {
  const res = await runGit(cwd, ["rev-parse", "HEAD"]);
  return res.stdout.trim();
}

async function ensureCheckedOutBranch(
  cwd: string,
  branchName: string,
): Promise<void> {
  const currentRes = await runGit(cwd, ["branch", "--show-current"]);
  if (currentRes.stdout.trim() === branchName) {
    return;
  }
  await runGit(cwd, ["checkout", branchName]);
}

/**
 * Git files ref 后端禁止同时存在 refs/heads/<epic> 与 refs/heads/<epic>/<task>（D/F 路径冲突）。
 * 若检测到父前缀分支已存在，则将冲突边界处的 "/" 转为 "--"（如 studio/frost-tower--logic），
 * 并在 mergeBranches 时自动兼容解析原逻辑分支名与降级别名。
 */
async function resolveDfSafeBranchName(
  cwd: string,
  branchName: string,
): Promise<string> {
  const segments = branchName.split("/").filter(Boolean);
  if (segments.length <= 1) {
    return branchName;
  }

  let candidate = branchName;
  for (let i = 1; i < segments.length; i += 1) {
    const prefix = segments.slice(0, i).join("/");
    if (await refExists(cwd, `refs/heads/${prefix}`)) {
      const rest = segments.slice(i).join("--");
      candidate = `${prefix}--${rest}`;
      break;
    }
  }
  return candidate;
}

async function resolveMergeSourceBranch(
  cwd: string,
  rawSource: string,
): Promise<string> {
  const normalized = normalizeBranchName(rawSource);
  if (await refExists(cwd, `refs/heads/${normalized}`)) {
    return normalized;
  }
  const dfSafe = await resolveDfSafeBranchName(cwd, normalized);
  if (dfSafe !== normalized && (await refExists(cwd, `refs/heads/${dfSafe}`))) {
    return dfSafe;
  }
  return normalized;
}

async function preflightBranchAndCleanTree(
  localPath: string,
  rawBranchName: string,
  protectedBranches?: string[],
): Promise<
  | { ok: true; branchName: string }
  | { ok: false; error: string; dirtyFiles?: string[] }
> {
  const branchName = normalizeBranchName(rawBranchName);
  if (isProtectedBranch(branchName, protectedBranches)) {
    return { ok: false, error: "PROTECTED_BRANCH_FORBIDDEN" };
  }

  if (!(await isValidBranchRefName(localPath, branchName))) {
    return { ok: false, error: "INVALID_BRANCH_NAME" };
  }

  const dirtyFiles = await getDirtyFiles(localPath);
  if (dirtyFiles.length > 0) {
    return { ok: false, dirtyFiles, error: "DIRTY_WORKTREE" };
  }

  return { ok: true, branchName };
}

/**
 * 执行跨机 Git 同步状态机（prepare_branch / push / fetch_and_ff）：
 * - 严禁写入受保护分支（main/master/protectedBranches）
 * - 切换/拉取/推送前强制校验脏工作区并零覆写中止（绝不 git reset --hard）
 */
export async function syncBranch(params: GitSyncParams): Promise<GitSyncResult> {
  const preflight = await preflightBranchAndCleanTree(
    params.localPath,
    params.branchName,
    params.protectedBranches,
  );
  if (!preflight.ok) {
    return {
      ok: false,
      dirtyFiles: preflight.dirtyFiles,
      error: preflight.error,
    };
  }

  const branchName = preflight.branchName;
  const gitRemote = params.gitRemote?.trim() || "origin";
  const baseBranch = normalizeBranchName(params.baseBranch ?? "main");
  const cwd = params.localPath;

  try {
    if (params.action === "prepare_branch") {
      if (await refExists(cwd, `refs/heads/${branchName}`)) {
        await ensureCheckedOutBranch(cwd, branchName);
        return { ok: true, headCommitSha: await getHeadSha(cwd) };
      }

      const hasRemote = await remoteExists(cwd, gitRemote);
      if (hasRemote) {
        await runGit(cwd, ["fetch", gitRemote]);
        const remoteBranchRef = `refs/remotes/${gitRemote}/${branchName}`;
        if (await refExists(cwd, remoteBranchRef)) {
          await runGit(cwd, [
            "checkout",
            "-b",
            branchName,
            "--track",
            `${gitRemote}/${branchName}`,
          ]);
          return { ok: true, headCommitSha: await getHeadSha(cwd) };
        }
      }

      let baseRef: string | null = null;
      if (await refExists(cwd, `refs/heads/${baseBranch}`)) {
        baseRef = baseBranch;
      } else if (
        hasRemote &&
        (await refExists(cwd, `refs/remotes/${gitRemote}/${baseBranch}`))
      ) {
        baseRef = `${gitRemote}/${baseBranch}`;
      }

      if (!baseRef) {
        return {
          ok: false,
          error: `BASE_BRANCH_NOT_FOUND: '${baseBranch}'`,
        };
      }

      await runGit(cwd, ["checkout", "-b", branchName, baseRef]);
      return { ok: true, headCommitSha: await getHeadSha(cwd) };
    }

    if (params.action === "push") {
      if (!(await refExists(cwd, `refs/heads/${branchName}`))) {
        return {
          ok: false,
          error: `BRANCH_NOT_FOUND: '${branchName}'`,
        };
      }

      await ensureCheckedOutBranch(cwd, branchName);
      await runGit(cwd, [
        "push",
        "-u",
        gitRemote,
        `refs/heads/${branchName}:refs/heads/${branchName}`,
      ]);
      return { ok: true, headCommitSha: await getHeadSha(cwd) };
    }

    // fetch_and_ff
    await runGit(cwd, ["fetch", gitRemote]);
    const targetSha = params.targetCommitSha?.trim() || undefined;
    const remoteBranchShort = `${gitRemote}/${branchName}`;
    const remoteBranchFull = `refs/remotes/${gitRemote}/${branchName}`;
    const hasLocalBranch = await refExists(cwd, `refs/heads/${branchName}`);
    const hasRemoteBranch = await refExists(cwd, remoteBranchFull);

    if (hasLocalBranch) {
      await ensureCheckedOutBranch(cwd, branchName);
      const ffTarget = targetSha ?? remoteBranchShort;
      const verifyTarget = await runGit(
        cwd,
        ["rev-parse", "--verify", `${ffTarget}^{commit}`],
        { throwOnError: false },
      );
      if (verifyTarget.exitCode !== 0) {
        return {
          ok: false,
          error: `TARGET_REF_NOT_FOUND: '${ffTarget}'`,
        };
      }
      await runGit(cwd, ["merge", "--ff-only", ffTarget]);
      return { ok: true, headCommitSha: await getHeadSha(cwd) };
    }

    if (targetSha) {
      const verifySha = await runGit(
        cwd,
        ["rev-parse", "--verify", `${targetSha}^{commit}`],
        { throwOnError: false },
      );
      if (verifySha.exitCode !== 0) {
        return {
          ok: false,
          error: `TARGET_COMMIT_NOT_FOUND: '${targetSha}'`,
        };
      }
      if (hasRemoteBranch) {
        const ancestorCheck = await runGit(
          cwd,
          ["merge-base", "--is-ancestor", targetSha, remoteBranchFull],
          { throwOnError: false },
        );
        if (ancestorCheck.exitCode !== 0) {
          return {
            ok: false,
            error: `TARGET_COMMIT_NOT_ON_REMOTE_BRANCH: '${targetSha}'`,
          };
        }
      }
      await runGit(cwd, ["checkout", "-b", branchName, targetSha]);
      if (hasRemoteBranch) {
        await runGit(cwd, [
          "branch",
          "--set-upstream-to",
          remoteBranchShort,
          branchName,
        ]);
      }
      return { ok: true, headCommitSha: await getHeadSha(cwd) };
    }

    if (!hasRemoteBranch) {
      return {
        ok: false,
        error: `REMOTE_BRANCH_NOT_FOUND: '${remoteBranchShort}'`,
      };
    }

    await runGit(cwd, [
      "checkout",
      "-b",
      branchName,
      "--track",
      remoteBranchShort,
    ]);
    return { ok: true, headCommitSha: await getHeadSha(cwd) };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

async function getCheckedOutWorktreeBranches(cwd: string): Promise<Set<string>> {
  const res = await runGit(cwd, ["worktree", "list", "--porcelain"], {
    throwOnError: false,
  });
  const checkedOut = new Set<string>();
  if (res.exitCode !== 0) {
    return checkedOut;
  }
  for (const line of res.stdout.split(/\r?\n/)) {
    if (line.startsWith("branch ")) {
      checkedOut.add(line.slice("branch ".length).trim());
    }
  }
  return checkedOut;
}

async function resolveUniqueRetryBranchName(
  cwd: string,
  baseBranch: string,
): Promise<string> {
  const baseSuffix = Date.now().toString(36);
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const suffix = attempt === 0 ? `r${baseSuffix}` : `r${baseSuffix}-${attempt}`;
    const candidate = await resolveDfSafeBranchName(
      cwd,
      `${baseBranch}-${suffix}`,
    );
    if (!(await refExists(cwd, `refs/heads/${candidate}`))) {
      return candidate;
    }
  }
  return resolveDfSafeBranchName(
    cwd,
    `${baseBranch}-r${crypto.randomUUID().slice(0, 8)}`,
  );
}

/** 创建隔离 git worktree（拒绝受保护分支，自动规避 D/F 冲突，并在重试时安全挂载已有分支） */
export async function createWorktree(
  params: CreateWorktreeParams,
): Promise<CreateWorktreeResult> {
  const requestedBranch = normalizeBranchName(params.branchName);
  const worktreePath = path.resolve(params.worktreePath);

  if (path.resolve(params.localPath) === worktreePath) {
    return {
      ok: false,
      worktreePath,
      branchName: requestedBranch,
      error: "WORKTREE_PATH_EQUALS_REPO_ROOT",
    };
  }

  if (isProtectedBranch(requestedBranch, params.protectedBranches)) {
    return {
      ok: false,
      worktreePath,
      branchName: requestedBranch,
      error: "PROTECTED_BRANCH_FORBIDDEN",
    };
  }

  if (!(await isValidBranchRefName(params.localPath, requestedBranch))) {
    return {
      ok: false,
      worktreePath,
      branchName: requestedBranch,
      error: "INVALID_BRANCH_NAME",
    };
  }

  let branchName = await resolveDfSafeBranchName(
    params.localPath,
    requestedBranch,
  );
  if (isProtectedBranch(branchName, params.protectedBranches)) {
    return {
      ok: false,
      worktreePath,
      branchName,
      error: "PROTECTED_BRANCH_FORBIDDEN",
    };
  }

  try {
    fs.mkdirSync(path.dirname(worktreePath), { recursive: true });
    await runGit(params.localPath, ["worktree", "prune"], {
      throwOnError: false,
    });

    const branchExists = await refExists(
      params.localPath,
      `refs/heads/${branchName}`,
    );

    if (branchExists) {
      const checkedOutBranches = await getCheckedOutWorktreeBranches(
        params.localPath,
      );
      if (!checkedOutBranches.has(`refs/heads/${branchName}`)) {
        await runGit(params.localPath, [
          "worktree",
          "add",
          worktreePath,
          branchName,
        ]);
      } else {
        branchName = await resolveUniqueRetryBranchName(
          params.localPath,
          branchName,
        );
        if (isProtectedBranch(branchName, params.protectedBranches)) {
          return {
            ok: false,
            worktreePath,
            branchName,
            error: "PROTECTED_BRANCH_FORBIDDEN",
          };
        }
        await runGit(params.localPath, [
          "worktree",
          "add",
          "-b",
          branchName,
          worktreePath,
          params.baseRef,
        ]);
      }
    } else {
      await runGit(params.localPath, [
        "worktree",
        "add",
        "-b",
        branchName,
        worktreePath,
        params.baseRef,
      ]);
    }

    const headCommitSha = await getHeadSha(worktreePath);
    return {
      ok: true,
      worktreePath,
      branchName,
      headCommitSha,
    };
  } catch (err) {
    return {
      ok: false,
      worktreePath,
      branchName,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/** 卸载 worktree 并清理 .git/worktrees 管理元数据（绝不清理目标仓库脏文件） */
export async function removeWorktree(
  params: RemoveWorktreeParams,
): Promise<RemoveWorktreeResult> {
  const worktreePath = path.resolve(params.worktreePath);
  if (path.resolve(params.localPath) === worktreePath) {
    return {
      ok: false,
      error: "WORKTREE_PATH_EQUALS_REPO_ROOT",
    };
  }
  try {
    if (fs.existsSync(worktreePath)) {
      await runGit(params.localPath, [
        "worktree",
        "remove",
        "--force",
        worktreePath,
      ]);
    }
    await runGit(params.localPath, ["worktree", "prune"]);
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/**
 * 将并行子分支按序以 --no-ff 合入目标分支：
 * - 拒绝合入受保护分支
 * - 合并前校验脏工作区
 * - 任一分支冲突时采集冲突文件清单并立即 git merge --abort 恢复现场
 */
export async function mergeBranches(
  params: GitMergeParams,
): Promise<GitMergeResult> {
  const preflight = await preflightBranchAndCleanTree(
    params.localPath,
    params.targetBranch,
    params.protectedBranches,
  );
  if (!preflight.ok) {
    return {
      ok: false,
      dirtyFiles: preflight.dirtyFiles,
      error: preflight.error,
    };
  }

  const targetBranch = preflight.branchName;
  const cwd = params.localPath;

  try {
    await ensureCheckedOutBranch(cwd, targetBranch);

    for (const rawSource of params.sourceBranches) {
      const normalizedSource = normalizeBranchName(rawSource);
      if (!(await isValidBranchRefName(cwd, normalizedSource))) {
        return {
          ok: false,
          error: `INVALID_SOURCE_BRANCH: '${rawSource}'`,
        };
      }
      const sourceBranch = await resolveMergeSourceBranch(cwd, normalizedSource);

      const mergeRes = await runGit(
        cwd,
        ["merge", "--no-ff", "--no-edit", sourceBranch],
        { throwOnError: false },
      );

      if (mergeRes.exitCode !== 0) {
        const diffRes = await runGit(
          cwd,
          [
            "-c",
            "core.quotePath=false",
            "diff",
            "--name-only",
            "--diff-filter=U",
          ],
          { throwOnError: false },
        );
        const conflictingFiles = diffRes.stdout
          .split(/\r?\n/)
          .map((line) => unquoteGitPath(line.replace(/\r$/, "")))
          .filter((line) => line.length > 0);

        const mergeHeadCheck = await runGit(
          cwd,
          ["rev-parse", "-q", "--verify", "MERGE_HEAD"],
          { throwOnError: false },
        );
        const hasMergeHead = mergeHeadCheck.exitCode === 0;
        if (hasMergeHead) {
          await runGit(cwd, ["merge", "--abort"]);
        }

        if (conflictingFiles.length > 0 || hasMergeHead) {
          return {
            ok: false,
            conflictingFiles,
            error: "MERGE_CONFLICT",
          };
        }

        return {
          ok: false,
          error:
            mergeRes.stderr.trim() ||
            mergeRes.stdout.trim() ||
            `Merge failed for branch '${sourceBranch}'`,
        };
      }
    }

    return {
      ok: true,
      headCommitSha: await getHeadSha(cwd),
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

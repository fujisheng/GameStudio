import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { isUnityEditorProcessLockActive } from "../../services/unity-preview-service.js";
import { runGitExec } from "../worktree-manager.js";

export interface FileFingerprint {
  size: number;
  mtimeMs: number;
}

export interface WorkspaceIntegritySnapshot {
  projectRoot: string;
  headSha: string | null;
  headRef: string | null;
  statusPorcelainSha256: string;
  statusLines: string[];
  gitIndexStat: FileFingerprint | null;
  gitConfigStat: FileFingerprint | null;
  dirtyFiles: Record<string, FileFingerprint | null>;
  capturedAt: number;
}

export interface IntegrityViolation {
  field:
    | "headSha"
    | "headRef"
    | "statusPorcelainSha256"
    | "gitIndexStat"
    | "gitConfigStat"
    | "dirtyFile";
  detail: string;
  path?: string;
}

export interface IntegrityCheckResult {
  ok: boolean;
  violations: IntegrityViolation[];
}

function safeStatFingerprint(absPath: string): FileFingerprint | null {
  try {
    const st = fs.lstatSync(absPath);
    return { size: st.size, mtimeMs: st.mtimeMs };
  } catch {
    return null;
  }
}

function fingerprintEquals(
  a: FileFingerprint | null,
  b: FileFingerprint | null,
): boolean {
  if (a === null && b === null) return true;
  if (a === null || b === null) return false;
  return a.size === b.size && a.mtimeMs === b.mtimeMs;
}

function parsePorcelainPath(line: string): string | null {
  if (line.length < 4) return null;
  let rel = line.slice(3).trim();
  const arrowIdx = rel.indexOf(" -> ");
  if (arrowIdx >= 0) {
    rel = rel.slice(arrowIdx + 4).trim();
  }
  if (rel.startsWith('"') && rel.endsWith('"') && rel.length >= 2) {
    rel = rel.slice(1, -1);
  }
  return rel || null;
}

/**
 * Captures a pure read-only integrity fingerprint of a repository before/after
 * a `shared_readonly` worker session so unexpected writes are deterministically caught.
 */
export async function captureWorkspaceIntegritySnapshot(
  projectRoot: string,
): Promise<WorkspaceIntegritySnapshot> {
  const rootReal = fs.existsSync(projectRoot)
    ? fs.realpathSync(projectRoot)
    : path.resolve(projectRoot);

  const headRes = await runGitExec(rootReal, ["rev-parse", "HEAD"], {
    throwOnError: false,
  });
  const headSha = headRes.exitCode === 0 && headRes.stdout ? headRes.stdout.trim() : null;

  const refRes = await runGitExec(rootReal, ["symbolic-ref", "--short", "HEAD"], {
    throwOnError: false,
  });
  const headRef = refRes.exitCode === 0 && refRes.stdout ? refRes.stdout.trim() : null;

  const gitDirRes = await runGitExec(rootReal, ["rev-parse", "--git-dir"], {
    throwOnError: false,
  });
  const absGitDir =
    gitDirRes.exitCode === 0 && gitDirRes.stdout
      ? path.isAbsolute(gitDirRes.stdout)
        ? gitDirRes.stdout
        : path.resolve(rootReal, gitDirRes.stdout)
      : path.join(rootReal, ".git");

  const statusRes = await runGitExec(
    rootReal,
    ["--no-optional-locks", "status", "--porcelain=v1", "-uall"],
    { throwOnError: false },
  );
  const rawStatus = statusRes.exitCode === 0 ? statusRes.stdout : "";
  const statusLines = rawStatus
    .split(/\r?\n/)
    .map((l) => l.trimEnd())
    .filter(Boolean);
  const statusPorcelainSha256 = crypto
    .createHash("sha256")
    .update(rawStatus, "utf8")
    .digest("hex");

  const dirtyFiles: Record<string, FileFingerprint | null> = {};
  for (const line of statusLines) {
    const rel = parsePorcelainPath(line);
    if (!rel) continue;
    dirtyFiles[rel] = safeStatFingerprint(path.join(rootReal, rel));
  }

  return {
    projectRoot: rootReal,
    headSha,
    headRef,
    statusPorcelainSha256,
    statusLines,
    gitIndexStat: safeStatFingerprint(path.join(absGitDir, "index")),
    gitConfigStat: safeStatFingerprint(path.join(absGitDir, "config")),
    dirtyFiles,
    capturedAt: Date.now(),
  };
}

/**
 * Compares two `WorkspaceIntegritySnapshot`s and reports every mutation detected.
 */
export function verifyReadOnlyIntegrity(
  before: WorkspaceIntegritySnapshot,
  after: WorkspaceIntegritySnapshot,
): IntegrityCheckResult {
  const violations: IntegrityViolation[] = [];

  if (before.headSha !== after.headSha) {
    violations.push({
      field: "headSha",
      detail: `HEAD commit changed (${before.headSha ?? "none"} -> ${after.headSha ?? "none"})`,
    });
  }
  if (before.headRef !== after.headRef) {
    violations.push({
      field: "headRef",
      detail: `HEAD ref changed (${before.headRef ?? "detached"} -> ${after.headRef ?? "detached"})`,
    });
  }
  if (before.statusPorcelainSha256 !== after.statusPorcelainSha256) {
    violations.push({
      field: "statusPorcelainSha256",
      detail: "git status --porcelain=v1 -uall hash changed",
    });
  }
  if (!fingerprintEquals(before.gitIndexStat, after.gitIndexStat)) {
    violations.push({
      field: "gitIndexStat",
      detail: ".git/index size or mtime changed",
    });
  }
  if (!fingerprintEquals(before.gitConfigStat, after.gitConfigStat)) {
    violations.push({
      field: "gitConfigStat",
      detail: ".git/config size or mtime changed",
    });
  }

  const allDirtyPaths = new Set([
    ...Object.keys(before.dirtyFiles),
    ...Object.keys(after.dirtyFiles),
  ]);
  for (const rel of allDirtyPaths) {
    const prevFp = before.dirtyFiles[rel] ?? null;
    const nextFp = after.dirtyFiles[rel] ?? null;
    if (!fingerprintEquals(prevFp, nextFp)) {
      violations.push({
        field: "dirtyFile",
        path: rel,
        detail: `Dirty file '${rel}' modified or created during read-only execution`,
      });
    }
  }

  return {
    ok: violations.length === 0,
    violations,
  };
}

export const PROTECTED_GC_TICKET_STATUSES = new Set([
  "waiting_deps",
  "queued",
  "running",
  "waiting_human",
  "ready_to_merge",
  "merging",
  "merge_blocked",
  "blocked",
]);

export interface SafeDeleteWorkspaceDeps {
  hasActiveWriteLock?: (workspaceKey: string) => boolean;
  isUnityEditorLockActive?: (unityProjectPath: string) => Promise<boolean>;
}

export interface SafeDeleteWorkspaceLeaseInput {
  projectRoot: string;
  worktreePath: string;
  workspaceId?: string | null;
  branchName?: string | null;
  targetBranch?: string | null;
  ticketStatus?: string | null;
  activeSessionId?: string | null;
  discardedByUser?: boolean;
  unitySubdir?: string | null;
}

export interface SafeDeleteWorkspaceResult {
  safe: boolean;
  blockedReason?: string;
}

function isStrictlyContained(baseReal: string, candidateReal: string): boolean {
  const baseNorm =
    process.platform === "win32" ? baseReal.toLowerCase() : baseReal;
  const candNorm =
    process.platform === "win32" ? candidateReal.toLowerCase() : candidateReal;
  return candNorm !== baseNorm && candNorm.startsWith(baseNorm + path.sep);
}

function isHydratedNodeModulesEntry(
  projectRootReal: string,
  wtReal: string,
  relPosix: string,
): boolean {
  const clean = relPosix.replace(/\\/g, "/").replace(/\/+$/, "");
  if (clean !== "node_modules") return false;
  const nmPath = path.join(wtReal, "node_modules");
  const mainNm = path.join(projectRootReal, "node_modules");
  try {
    const lst = fs.lstatSync(nmPath);
    if (!lst.isSymbolicLink()) return false;
    if (!fs.existsSync(mainNm)) return false;
    const targetReal = fs.realpathSync(nmPath);
    const mainReal = fs.realpathSync(mainNm);
    return process.platform === "win32"
      ? targetReal.toLowerCase() === mainReal.toLowerCase()
      : targetReal === mainReal;
  } catch {
    return false;
  }
}

/**
 * Enforces ALL 5 Ironclad GC Safety Gates before any worktree deletion:
 * 1. No active write lock / active session / protected ticket status
 * 2. Strict `realpath` containment inside `<projectRoot>/.gamestudio/worktrees`
 * 3. Clean `git status --porcelain=v1 -uall` (ignoring hydrated `node_modules` symlink/junction)
 * 4. Zero unmerged commits (`merge-base --is-ancestor` + `git cherry`) unless `discardedByUser`
 * 5. No active Unity Editor process lock
 */
export async function canSafelyDeleteWorkspace(
  deps: SafeDeleteWorkspaceDeps,
  lease: SafeDeleteWorkspaceLeaseInput,
): Promise<SafeDeleteWorkspaceResult> {
  // Gate 1: active write lock, active session, or protected status
  if (lease.ticketStatus && PROTECTED_GC_TICKET_STATUSES.has(lease.ticketStatus)) {
    return {
      safe: false,
      blockedReason: `protected_status:${lease.ticketStatus}`,
    };
  }
  if (lease.activeSessionId && lease.activeSessionId.trim().length > 0) {
    return { safe: false, blockedReason: "active_session" };
  }
  if (deps.hasActiveWriteLock) {
    const keysToCheck = [
      lease.workspaceId,
      lease.worktreePath,
      fs.existsSync(lease.worktreePath) ? fs.realpathSync(lease.worktreePath) : null,
    ].filter((k): k is string => Boolean(k));
    for (const key of keysToCheck) {
      if (deps.hasActiveWriteLock(key)) {
        return { safe: false, blockedReason: "active_write_lock" };
      }
    }
  }

  // Gate 2: strict realpath containment inside .gamestudio/worktrees
  if (!fs.existsSync(lease.projectRoot)) {
    return { safe: false, blockedReason: "project_root_missing" };
  }
  const projectRootReal = fs.realpathSync(lease.projectRoot);
  const wtBase = path.join(projectRootReal, ".gamestudio", "worktrees");
  if (!fs.existsSync(lease.worktreePath)) {
    return { safe: false, blockedReason: "worktree_missing" };
  }
  const wtBaseReal = fs.existsSync(wtBase) ? fs.realpathSync(wtBase) : wtBase;
  const wtReal = fs.realpathSync(lease.worktreePath);
  if (!isStrictlyContained(wtBaseReal, wtReal)) {
    return { safe: false, blockedReason: "outside_worktree_base" };
  }

  // Gate 5 (checked alongside lock before git calls): Unity Editor process lock
  const lockCheck = deps.isUnityEditorLockActive ?? isUnityEditorProcessLockActive;
  if (await lockCheck(wtReal)) {
    return { safe: false, blockedReason: "unity_editor_lock_active" };
  }
  if (lease.unitySubdir) {
    const subDirAbs = path.join(wtReal, lease.unitySubdir);
    if (fs.existsSync(subDirAbs) && (await lockCheck(subDirAbs))) {
      return { safe: false, blockedReason: "unity_editor_lock_active" };
    }
  }

  if (!lease.discardedByUser) {
    // Gate 3: clean git status (ignoring only hydrated node_modules symlink/junction)
    const statusRes = await runGitExec(
      wtReal,
      ["--no-optional-locks", "status", "--porcelain=v1", "-uall"],
      { throwOnError: false },
    );
    if (statusRes.exitCode === 0 && statusRes.stdout) {
      const dirtyLines = statusRes.stdout
        .split(/\r?\n/)
        .map((l) => l.trimEnd())
        .filter((line) => {
          if (!line) return false;
          const rel = parsePorcelainPath(line);
          if (rel && isHydratedNodeModulesEntry(projectRootReal, wtReal, rel)) {
            return false;
          }
          return true;
        });
      if (dirtyLines.length > 0) {
        return { safe: false, blockedReason: "dirty_uncommitted_changes" };
      }
    }

    // Gate 4: zero unmerged commits (merge-base --is-ancestor + git cherry)
    const branchName = lease.branchName?.trim() || "";
    if (branchName) {
      const branchExists = await runGitExec(
        projectRootReal,
        ["show-ref", "--verify", "--quiet", `refs/heads/${branchName}`],
        { throwOnError: false },
      );
      if (branchExists.exitCode === 0) {
        let targetBranch = lease.targetBranch?.trim() || "";
        if (!targetBranch) {
          const brRes = await runGitExec(
            projectRootReal,
            ["rev-parse", "--abbrev-ref", "HEAD"],
            { throwOnError: false },
          );
          targetBranch =
            brRes.exitCode === 0 && brRes.stdout && brRes.stdout !== "HEAD"
              ? brRes.stdout
              : "main";
        }
        const ancestorRes = await runGitExec(
          projectRootReal,
          ["merge-base", "--is-ancestor", branchName, targetBranch],
          { throwOnError: false },
        );
        if (ancestorRes.exitCode !== 0) {
          const cherryRes = await runGitExec(
            projectRootReal,
            ["cherry", targetBranch, branchName],
            { throwOnError: false },
          );
          if (cherryRes.exitCode !== 0) {
            return { safe: false, blockedReason: "unmerged_commits_present" };
          }
          const hasUnmergedPatch = cherryRes.stdout
            .split(/\r?\n/)
            .some((l) => l.trim().startsWith("+ "));
          if (hasUnmergedPatch) {
            return { safe: false, blockedReason: "unmerged_commits_present" };
          }
        }
      }
    }
  }

  return { safe: true };
}

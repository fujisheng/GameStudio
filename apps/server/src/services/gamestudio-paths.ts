import fs from "node:fs";
import path from "node:path";
import type Database from "better-sqlite3";

export const GAMESTUDIO_DIR_NAME = ".gamestudio";
export const CANONICAL_LEDGER_DIR_REL = "docs/_ledger";
export const LEGACY_LEDGER_DIR_REL = "docs/_ledger";
export const LEGACY_GAMESTUDIO_LEDGER_DIR_REL = ".gamestudio/ledger";
export const CANONICAL_DOCS_DIR_REL = "docs";
export const LEGACY_GAMESTUDIO_DOCS_DIR_REL = ".gamestudio/docs";
export const CANONICAL_STANDARD_DOC_SUBDIRS = [
  "docs/_ledger",
  "docs/design",
  "docs/tech",
  "docs/art",
  "docs/qa",
] as const;
export const CANONICAL_AGENTS_REL = "AGENTS.md";
export const LEGACY_GAMESTUDIO_AGENTS_REL = ".gamestudio/AGENTS.md";
export const MANIFEST_REL_PATH = ".gamestudio/project.json";
export const GATE_REL_PATH = ".gamestudio/gate.json";
export const WORKTREES_DIR_REL = ".gamestudio/worktrees";
export const SKILLS_DIR_REL = ".gamestudio/skills";
export const CHECKPOINTS_DIR_REL = ".gamestudio/checkpoints";
export const TASK_REPORTS_DIR_REL = ".gamestudio/task-reports";
export const BACKUPS_DIR_REL = ".gamestudio/standardization-backups";
export const TMP_DIR_REL = ".gamestudio/tmp";
export const COORDINATOR_DIR_REL = ".gamestudio/coordinator";
export const CAPABILITY_RUNS_DIR_REL = ".gamestudio/capability-runs";
export const ARTIFACTS_DIR_REL = ".gamestudio/artifacts";
export const UNITY_PREVIEWS_DIR_REL = ".gamestudio/unity-previews";
export const PLANS_DIR_REL = ".gamestudio/plans";
export const ANCHORS_DIR_REL = ".gamestudio/anchors";
export const HOOKS_REL_PATH = ".gamestudio/hooks.json";
export const TASTE_PROFILE_JSON_REL_PATH = ".gamestudio/taste-profile.json";
export const TASTE_PROFILE_MD_REL_PATH = ".gamestudio/taste-profile.md";

export const GAMESTUDIO_RUNTIME_SUBDIRS = [
  "worktrees",
  "skills",
  "checkpoints",
  "task-reports",
  "standardization-backups",
  "tmp",
  "coordinator",
  "capability-runs",
  "artifacts",
  "unity-previews",
  "plans",
  "anchors",
] as const;

export type GamestudioRuntimeSubdir =
  (typeof GAMESTUDIO_RUNTIME_SUBDIRS)[number];

export const GAMESTUDIO_RUNTIME_DIR_PREFIXES = GAMESTUDIO_RUNTIME_SUBDIRS.map(
  (dir) => `.gamestudio/${dir}/`,
);

export const GAMESTUDIO_GIT_EXCLUDE_ENTRIES = GAMESTUDIO_RUNTIME_DIR_PREFIXES;

function normalizePosix(relPath: string): string {
  return relPath.replace(/\\/g, "/").replace(/^\/+/, "");
}

function isContained(rootReal: string, target: string): boolean {
  const prefix = rootReal.endsWith(path.sep) ? rootReal : `${rootReal}${path.sep}`;
  return target === rootReal || target.startsWith(prefix);
}

function isRealDir(absPath: string): boolean {
  try {
    return (
      fs.existsSync(absPath) &&
      !fs.lstatSync(absPath).isSymbolicLink() &&
      fs.statSync(absPath).isDirectory()
    );
  } catch {
    return false;
  }
}

function isRealFile(absPath: string): boolean {
  try {
    return (
      fs.existsSync(absPath) &&
      !fs.lstatSync(absPath).isSymbolicLink() &&
      fs.statSync(absPath).isFile()
    );
  } catch {
    return false;
  }
}

export function isLedgerRelPath(relPath: string): boolean {
  return /^(?:\.gamestudio\/_?ledger|docs\/_ledger)\//i.test(
    normalizePosix(relPath),
  );
}

/**
 * Only `.gamestudio/ledger/*`, `.gamestudio/docs/*`, and `.gamestudio/AGENTS.md`
 * (legacy v2.0 compatibility) are allowed into the project Wiki if present;
 * all `.gamestudio` runtime/intermediate subdirs and config stay isolated.
 */
export function isGamestudioManagedWikiPath(relPath: string): boolean {
  return /^\.gamestudio\/(?:ledger\/|docs\/|agents\.md$)/i.test(
    normalizePosix(relPath),
  );
}

export function isGamestudioRuntimeRelPath(relPath: string): boolean {
  const lower = normalizePosix(relPath).toLowerCase();
  if (!lower) return false;
  return GAMESTUDIO_RUNTIME_DIR_PREFIXES.some((prefix) => {
    const bare = prefix.slice(0, -1);
    return lower === bare || lower.startsWith(prefix);
  });
}

/**
 * Resolve which relative ledger directory to use:
 * 1. Canonical solidified `docs/_ledger`
 * 2. Legacy v2.0 `.gamestudio/ledger` (backward compatibility if root `docs/_ledger` does not exist yet)
 * 3. Default `docs/_ledger` for all new / newly standardized workspaces
 */
export function resolveLedgerDirRel(workspaceRoot: string | null): string {
  if (workspaceRoot && fs.existsSync(workspaceRoot)) {
    const canonicalAbs = path.join(workspaceRoot, "docs", "_ledger");
    if (isRealDir(canonicalAbs)) {
      return CANONICAL_LEDGER_DIR_REL;
    }
    const legacyGamestudioAbs = path.join(workspaceRoot, ".gamestudio", "ledger");
    if (isRealDir(legacyGamestudioAbs)) {
      return LEGACY_GAMESTUDIO_LEDGER_DIR_REL;
    }
  }
  return CANONICAL_LEDGER_DIR_REL;
}

export function resolveLedgerFileCandidates(
  workspaceRoot: string,
  fileName: "CONSTRAINTS.md" | "REPO_MAP.md" | "STATE_DIGEST.md",
): string[] {
  return [
    path.join(workspaceRoot, "docs", "_ledger", fileName),
    path.join(workspaceRoot, ".gamestudio", "ledger", fileName),
    path.join(workspaceRoot, ".gamestudio", fileName),
  ];
}

export function resolveAgentsGuideLocation(workspaceRoot: string): {
  exists: boolean;
  relPath: string;
  absPath: string;
} {
  const rootAbs = path.join(workspaceRoot, "AGENTS.md");
  if (isRealFile(rootAbs)) {
    return { exists: true, relPath: CANONICAL_AGENTS_REL, absPath: rootAbs };
  }
  const legacyGamestudioAbs = path.join(workspaceRoot, ".gamestudio", "AGENTS.md");
  if (isRealFile(legacyGamestudioAbs)) {
    return {
      exists: true,
      relPath: LEGACY_GAMESTUDIO_AGENTS_REL,
      absPath: legacyGamestudioAbs,
    };
  }
  return {
    exists: false,
    relPath: CANONICAL_AGENTS_REL,
    absPath: rootAbs,
  };
}

export function resolvePreferredWikiDocsRootRel(workspaceRoot: string): string {
  const canonicalDocsAbs = path.join(workspaceRoot, "docs");
  if (isRealDir(canonicalDocsAbs)) {
    return CANONICAL_DOCS_DIR_REL;
  }
  const legacyGamestudioDocsAbs = path.join(workspaceRoot, ".gamestudio", "docs");
  if (isRealDir(legacyGamestudioDocsAbs)) {
    return LEGACY_GAMESTUDIO_DOCS_DIR_REL;
  }
  return CANONICAL_DOCS_DIR_REL;
}

/**
 * Safely resolve and ensure `<projectRoot>/.gamestudio/<subdir>` for project-scoped
 * intermediate/runtime artifacts. Rejects missing workspaces or escaping symlinks.
 */
export function resolveProjectGamestudioSubdir(
  workspaceRoot: string | null | undefined,
  subdir: GamestudioRuntimeSubdir,
): string | null {
  if (!workspaceRoot || !workspaceRoot.trim()) {
    return null;
  }
  if (!GAMESTUDIO_RUNTIME_SUBDIRS.includes(subdir)) {
    return null;
  }
  try {
    const resolved = path.resolve(workspaceRoot.trim());
    if (!fs.existsSync(resolved)) {
      return null;
    }
    const rootReal = fs.realpathSync(resolved);
    if (!fs.statSync(rootReal).isDirectory()) {
      return null;
    }
    const gsRoot = path.join(rootReal, GAMESTUDIO_DIR_NAME);
    if (fs.existsSync(gsRoot) && fs.lstatSync(gsRoot).isSymbolicLink()) {
      return null;
    }
    const target = path.join(gsRoot, subdir);
    if (fs.existsSync(target) && fs.lstatSync(target).isSymbolicLink()) {
      return null;
    }
    fs.mkdirSync(target, { recursive: true });
    const targetReal = fs.realpathSync(target);
    if (!isContained(rootReal, targetReal) || !fs.statSync(targetReal).isDirectory()) {
      return null;
    }
    return targetReal;
  } catch {
    return null;
  }
}

export function resolveGitExcludePath(rootReal: string): string | null {
  const dotGit = path.join(rootReal, ".git");
  if (!fs.existsSync(dotGit)) {
    return null;
  }
  try {
    const stat = fs.lstatSync(dotGit);
    if (stat.isDirectory()) {
      return path.join(dotGit, "info", "exclude");
    }
    if (stat.isFile()) {
      const content = fs.readFileSync(dotGit, "utf8");
      const match = content.match(/^gitdir:\s*(.+)$/m);
      if (match?.[1]) {
        const gitDir = path.resolve(rootReal, match[1].trim());
        const commonDirFile = path.join(gitDir, "commondir");
        if (fs.existsSync(commonDirFile)) {
          const commonRel = fs.readFileSync(commonDirFile, "utf8").trim();
          const commonAbs = path.resolve(gitDir, commonRel);
          return path.join(commonAbs, "info", "exclude");
        }
        return path.join(gitDir, "info", "exclude");
      }
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Idempotently write `.gamestudio/` intermediate/runtime directory patterns to
 * `<gitCommonDir>/info/exclude` without touching tracked `.gitignore` or excluding
 * project config files (`.gamestudio/project.json`, `.gamestudio/gate.json`).
 */
export function ensureProjectGitExcludeEntries(
  workspaceRoot: string | null | undefined,
  extraEntries: readonly string[] = [],
): boolean {
  if (!workspaceRoot || !workspaceRoot.trim() || !fs.existsSync(workspaceRoot)) {
    return false;
  }
  try {
    const rootReal = fs.realpathSync(workspaceRoot);
    if (!fs.statSync(rootReal).isDirectory()) {
      return false;
    }
    const excludePath = resolveGitExcludePath(rootReal);
    if (!excludePath) {
      return false;
    }
    fs.mkdirSync(path.dirname(excludePath), { recursive: true });
    const existing = fs.existsSync(excludePath)
      ? fs.readFileSync(excludePath, "utf8")
      : "";
    const lines = existing.split(/\r?\n/).map((l) => l.trim());
    const desired = Array.from(
      new Set([...GAMESTUDIO_GIT_EXCLUDE_ENTRIES, ...extraEntries]),
    );
    const missing = desired.filter((item) => !lines.includes(item));
    if (missing.length === 0) {
      return false;
    }
    const prefix = existing.length === 0 || existing.endsWith("\n") ? "" : "\n";
    fs.appendFileSync(excludePath, `${prefix}${missing.join("\n")}\n`, "utf8");
    return true;
  } catch {
    return false;
  }
}

function tryExistingDirectoryRealpath(rawPath: string | null | undefined): string | null {
  if (typeof rawPath !== "string" || !rawPath.trim()) {
    return null;
  }
  try {
    const resolved = path.resolve(rawPath.trim());
    if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
      return null;
    }
    return fs.realpathSync(resolved);
  } catch {
    return null;
  }
}

function extractProjectSettingsPaths(settingsJson: string | null | undefined): string[] {
  if (!settingsJson || !settingsJson.trim()) {
    return [];
  }
  try {
    const parsed = JSON.parse(settingsJson) as Record<string, unknown>;
    const out: string[] = [];
    for (const key of ["starterWebDir", "unityProjectPath", "localPath"]) {
      const val = parsed?.[key];
      if (typeof val === "string" && val.trim()) {
        out.push(val.trim());
      }
    }
    return out;
  } catch {
    return [];
  }
}

export function resolveWorkspaceRootForProjectDb(
  db: Database.Database,
  projectId: string | null | undefined,
): string | null {
  if (
    !projectId ||
    !projectId.trim() ||
    projectId === "__studio_global__" ||
    projectId === "global"
  ) {
    return null;
  }

  try {
    const threadRow = db
      .prepare(
        "SELECT orca_repo_path FROM project_dispatch_threads WHERE project_id = ? LIMIT 1",
      )
      .get(projectId) as { orca_repo_path: string | null } | undefined;
    const threadRoot = tryExistingDirectoryRealpath(threadRow?.orca_repo_path);
    if (threadRoot) {
      return threadRoot;
    }
  } catch {
    // ignore missing table/column in partial DBs
  }

  try {
    const projRow = db
      .prepare("SELECT settings_json FROM projects WHERE id = ? LIMIT 1")
      .get(projectId) as { settings_json: string | null } | undefined;
    for (const candidate of extractProjectSettingsPaths(projRow?.settings_json)) {
      const real = tryExistingDirectoryRealpath(candidate);
      if (real) {
        return real;
      }
    }
  } catch {
    // ignore
  }

  try {
    const bindings = db
      .prepare(
        `SELECT local_path FROM runner_project_bindings
         WHERE project_id = ? AND enabled = 1
         ORDER BY is_primary DESC, id ASC`,
      )
      .all(projectId) as Array<{ local_path: string | null }>;
    for (const b of bindings) {
      const real = tryExistingDirectoryRealpath(b.local_path);
      if (real) {
        return real;
      }
    }
  } catch {
    // ignore
  }

  return null;
}

export function listAllBoundProjectWorkspaceRoots(db: Database.Database): string[] {
  const seen = new Set<string>();
  const roots: string[] = [];
  const addCandidate = (rawPath: string | null | undefined) => {
    const real = tryExistingDirectoryRealpath(rawPath);
    if (!real) return;
    const key =
      process.platform === "darwin" || process.platform === "win32"
        ? real.toLowerCase()
        : real;
    if (seen.has(key)) return;
    seen.add(key);
    roots.push(real);
  };

  try {
    const threadRows = db
      .prepare(
        "SELECT orca_repo_path FROM project_dispatch_threads WHERE orca_repo_path IS NOT NULL",
      )
      .all() as Array<{ orca_repo_path: string | null }>;
    for (const row of threadRows) {
      addCandidate(row.orca_repo_path);
    }
  } catch {
    // ignore
  }

  try {
    const projRows = db
      .prepare("SELECT settings_json FROM projects")
      .all() as Array<{ settings_json: string | null }>;
    for (const row of projRows) {
      for (const candidate of extractProjectSettingsPaths(row.settings_json)) {
        addCandidate(candidate);
      }
    }
  } catch {
    // ignore
  }

  try {
    const bindingRows = db
      .prepare(
        "SELECT local_path FROM runner_project_bindings WHERE enabled = 1",
      )
      .all() as Array<{ local_path: string | null }>;
    for (const row of bindingRows) {
      addCandidate(row.local_path);
    }
  } catch {
    // ignore
  }

  return roots;
}

/**
 * Isolated scratch working directory inside `<dataDir>/unbound-workspaces/<safeProjectId>`
 * when a project has not bound a local workspace yet (prevents leaking bare `dataDir`).
 */
export function resolveUnboundProjectScratchDir(
  dataDir: string,
  projectId: string,
): string {
  const safeId =
    projectId.trim().replace(/[^a-zA-Z0-9._-]+/g, "_") || "unbound";
  const baseAbs = path.resolve(dataDir, "unbound-workspaces");
  fs.mkdirSync(baseAbs, { recursive: true });
  const baseReal = fs.realpathSync(baseAbs);
  const targetAbs = path.resolve(baseReal, safeId);
  if (!isContained(baseReal, targetAbs)) {
    throw new Error(`Unbound project scratch dir escapes base: ${projectId}`);
  }
  fs.mkdirSync(targetAbs, { recursive: true });
  return fs.realpathSync(targetAbs);
}

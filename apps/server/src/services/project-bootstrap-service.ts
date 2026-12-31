import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { ProjectEngineType } from "@gamestudio/protocol";
import {
  GAMESTUDIO_GIT_EXCLUDE_ENTRIES,
  ensureProjectGitExcludeEntries,
} from "./gamestudio-paths.js";
import { applyProjectStandardization } from "./project-standardization-service.js";

const DEFAULT_GITIGNORE_ENTRIES = [
  ...GAMESTUDIO_GIT_EXCLUDE_ENTRIES,
  "node_modules/",
  ".DS_Store",
  "Thumbs.db",
  "*.log",
];

const COMMON_WEB_ENTRY_SUBDIRS = ["", "dist", "build", "public"] as const;

/**
 * Generates a collision-resistant, ASCII-safe project slug across Latin and non-ASCII names.
 * - Pure/mostly non-ASCII names (e.g. "测试项目 20") never collapse to short digits like "20";
 *   they deterministically map to `proj-<6hex>` (or `<asciiPrefix>-<6hex>` when meaningful ASCII letters exist).
 * - Deduplicates against `existsFn` using numeric suffixes (`-2`, `-3`, ...).
 */
export function generateSafeProjectSlug(
  rawName: string,
  existsFn?: (candidate: string) => boolean,
): string {
  const trimmed = rawName.trim();
  const shortHash = crypto
    .createHash("sha256")
    .update((trimmed || "project").toLowerCase())
    .digest("hex")
    .slice(0, 6);

  const asciiPart = trimmed
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  const nonAsciiCount = (trimmed.match(/[^\x00-\x7f]/g) ?? []).length;
  const asciiLetterCount = (trimmed.match(/[a-z]/gi) ?? []).length;

  let base: string;
  if (
    nonAsciiCount > 0 &&
    (asciiPart.length < 4 || nonAsciiCount >= asciiLetterCount || /^\d+$/.test(asciiPart))
  ) {
    const cleanAlphaPrefix = asciiPart
      .replace(/^-+|-+$/g, "")
      .replace(/^\d+/, "")
      .replace(/^-+|-+$/g, "")
      .slice(0, 24);
    base =
      asciiLetterCount >= 2 && cleanAlphaPrefix.length >= 2
        ? `${cleanAlphaPrefix}-${shortHash}`
        : `proj-${shortHash}`;
  } else if (asciiPart.length >= 2 && !/^\d+$/.test(asciiPart)) {
    base = asciiPart.slice(0, 48).replace(/-+$/g, "") || `proj-${shortHash}`;
  } else {
    base = `proj-${shortHash}`;
  }

  if (!existsFn) {
    return base;
  }
  let candidate = base;
  let idx = 2;
  while (existsFn(candidate)) {
    candidate = `${base}-${idx}`;
    idx += 1;
  }
  return candidate;
}

function hasGitHeadCommit(workspacePath: string): boolean {
  try {
    execFileSync("git", ["rev-parse", "--verify", "HEAD"], {
      cwd: workspacePath,
      stdio: "ignore",
      windowsHide: true,
    });
    return true;
  } catch {
    return false;
  }
}

export function initializeGitRepositoryIfMissing(
  workspacePath: string,
  options?: { createInitialCommit?: boolean },
): {
  gitInitialized: boolean;
  initialCommitCreated: boolean;
} {
  const gitMarker = path.join(workspacePath, ".git");
  const hadGit = fs.existsSync(gitMarker);
  if (!hadGit) {
    try {
      execFileSync("git", ["init", "-q", "-b", "main"], {
        cwd: workspacePath,
        windowsHide: true,
      });
    } catch {
      execFileSync("git", ["init", "-q"], {
        cwd: workspacePath,
        windowsHide: true,
      });
      execFileSync("git", ["checkout", "-B", "main"], {
        cwd: workspacePath,
        windowsHide: true,
      });
    }
    execFileSync("git", ["config", "user.email", "studio@gamestudio.local"], {
      cwd: workspacePath,
      windowsHide: true,
    });
    execFileSync("git", ["config", "user.name", "GameStudio"], {
      cwd: workspacePath,
      windowsHide: true,
    });
  }

  ensureProjectGitExcludeEntries(workspacePath);

  let initialCommitCreated = false;
  if (options?.createInitialCommit !== false && !hadGit && !hasGitHeadCommit(workspacePath)) {
    initialCommitCreated = commitInitialWorkspaceSnapshot(workspacePath);
  }

  return {
    gitInitialized: !hadGit,
    initialCommitCreated,
  };
}

function commitInitialWorkspaceSnapshot(workspacePath: string): boolean {
  if (hasGitHeadCommit(workspacePath)) return false;
  try {
    execFileSync("git", ["add", "-A"], {
      cwd: workspacePath,
      windowsHide: true,
    });
    execFileSync(
      "git",
      ["commit", "-q", "--allow-empty", "-m", "chore: initialize project workspace"],
      {
        cwd: workspacePath,
        windowsHide: true,
      },
    );
    return true;
  } catch {
    // Best-effort commit; repo is still initialized cleanly
    return false;
  }
}

export function detectWebPreviewDir(workspacePath: string): string | null {
  if (!fs.existsSync(workspacePath)) return null;
  let rootReal: string;
  try {
    rootReal = fs.realpathSync(workspacePath);
  } catch {
    return null;
  }
  const cmp = (p: string) =>
    process.platform === "darwin" || process.platform === "win32"
      ? p.toLowerCase()
      : p;
  const rootCmp = cmp(rootReal);
  const rootPrefixCmp = rootCmp.endsWith(path.sep) ? rootCmp : `${rootCmp}${path.sep}`;

  for (const sub of COMMON_WEB_ENTRY_SUBDIRS) {
    const candidate = sub ? path.join(rootReal, sub) : rootReal;
    if (!fs.existsSync(candidate)) continue;
    let candReal: string;
    try {
      candReal = fs.realpathSync(candidate);
    } catch {
      continue;
    }
    const candCmp = cmp(candReal);
    if (candCmp !== rootCmp && !candCmp.startsWith(rootPrefixCmp)) continue;
    const indexPath = path.join(candReal, "index.html");
    if (!fs.existsSync(indexPath)) continue;
    try {
      const indexReal = fs.realpathSync(indexPath);
      const indexCmp = cmp(indexReal);
      const candPrefixCmp = candCmp.endsWith(path.sep) ? candCmp : `${candCmp}${path.sep}`;
      if (indexCmp.startsWith(candPrefixCmp)) {
        return candReal;
      }
    } catch {
      continue;
    }
  }
  return null;
}

export interface BootstrapProjectWorkspaceInput {
  workspacePath: string;
  projectName: string;
  idea?: string;
  engineType: ProjectEngineType;
  ensureGit?: boolean;
}

export interface BootstrapProjectWorkspaceResult {
  workspacePath: string;
  gitInitialized: boolean;
  initialCommitCreated: boolean;
  starterWebDir?: string;
}

/**
 * Shared, non-destructive workspace bootstrap used by BOTH UI project creation
 * and `global_coord_create_project`. Ensures minimal canonical structure
 * (`README.md`, `AGENTS.md`, `docs/_ledger/*`, `.gamestudio/project.json`, `.gitignore`),
 * Git repository initialization with an initial commit (enabling full Worktree parallelism),
 * and default `starterWebDir` resolution for Web projects.
 */
/**
 * Returns true when `dirPath` does not exist yet or is an empty directory.
 * Shared so project creation flows only run destructive/initial scaffolding on fresh dirs.
 */
export function isEmptyOrNewDirectory(dirPath: string): boolean {
  if (!fs.existsSync(dirPath)) return true;
  if (!fs.statSync(dirPath).isDirectory()) return false;
  return fs.readdirSync(dirPath).length === 0;
}

export function bootstrapProjectWorkspace(
  input: BootstrapProjectWorkspaceInput,
): BootstrapProjectWorkspaceResult {
  const workspacePath = path.resolve(input.workspacePath);
  fs.mkdirSync(workspacePath, { recursive: true });

  const gitignorePath = path.join(workspacePath, ".gitignore");
  if (!fs.existsSync(gitignorePath)) {
    fs.writeFileSync(
      gitignorePath,
      `${Array.from(new Set(DEFAULT_GITIGNORE_ENTRIES)).join("\n")}\n`,
      "utf8",
    );
  }

  const readmePath = path.join(workspacePath, "README.md");
  if (!fs.existsSync(readmePath)) {
    const desc = input.idea?.trim() || `${input.projectName} 游戏项目。`;
    fs.writeFileSync(readmePath, `# ${input.projectName}\n\n${desc}\n`, "utf8");
  }

  let gitInitialized = false;
  let initialCommitCreated = false;
  if (input.ensureGit !== false) {
    const gitRes = initializeGitRepositoryIfMissing(workspacePath, {
      createInitialCommit: false,
    });
    gitInitialized = gitRes.gitInitialized;
  }

  applyProjectStandardization(workspacePath, {
    mode: "non_destructive",
    projectName: input.projectName,
    engineType: input.engineType,
    ensureAgentsMd: true,
    ensureLedgers: true,
    ensureStandardDirs: true,
    ensureGateConfig: true,
    configureGitExclude: input.ensureGit !== false,
  });

  if (input.ensureGit !== false && gitInitialized) {
    initialCommitCreated = commitInitialWorkspaceSnapshot(workspacePath);
  }

  const starterWebDir =
    input.engineType === "web"
      ? (detectWebPreviewDir(workspacePath) ?? workspacePath)
      : undefined;

  return {
    workspacePath,
    gitInitialized,
    initialCommitCreated,
    ...(starterWebDir ? { starterWebDir } : {}),
  };
}

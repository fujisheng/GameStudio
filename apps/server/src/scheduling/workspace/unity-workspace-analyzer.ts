import fs from "node:fs";
import path from "node:path";
import {
  getAlwaysIncludePathsForPreset,
  type WorkspacePolicyConfig,
} from "@gamestudio/protocol";
import { runGitExec } from "../worktree-manager.js";
import {
  DEFAULT_LARGE_REPO_PREP_CONCURRENCY,
  DEFAULT_LIGHT_REPO_PREP_CONCURRENCY,
} from "./disk-and-locks.js";

const LARGE_REPO_FILE_THRESHOLD = 5000;
const LARGE_REPO_BYTE_THRESHOLD = 1024 ** 3; // 1 GB
const PROFILE_CACHE_TTL_MS = 10 * 60 * 1000;
const SKIP_SCAN_DIRS = new Set([
  ".git",
  ".gamestudio",
  "node_modules",
  "Library",
  "Temp",
  "Logs",
  "obj",
  "Build",
  "Builds",
]);

export interface ProjectWorkspaceProfile {
  repoRoot: string;
  headSha: string | null;
  isGitRepo: boolean;
  isUnityProject: boolean;
  unitySubdir: string;
  unityEditorVersion: string | null;
  usesGitLfs: boolean;
  lfsPatterns: string[];
  submodules: string[];
  totalFiles: number;
  estimatedTotalBytes: number;
  lfsPointerCount: number;
  largeAssetExtCounts: Record<string, number>;
  isLargeRepo: boolean;
  recommendedPrepConcurrency: number;
  detectedAt: number;
}

const profileCache = new Map<string, ProjectWorkspaceProfile>();

export function clearWorkspaceProfileCache(): void {
  profileCache.clear();
}

function normalizePosix(raw: string): string {
  return raw
    .replace(/\\/g, "/")
    .replace(/^\.\//, "")
    .replace(/\/+/g, "/")
    .replace(/\/$/, "");
}

function parseUnityEditorVersion(projectVersionPath: string): string | null {
  try {
    const content = fs.readFileSync(projectVersionPath, "utf8");
    const m = /^m_EditorVersion:\s*(\S+)/m.exec(content);
    return m?.[1]?.trim() || null;
  } catch {
    return null;
  }
}

function detectUnityRoot(rootReal: string): {
  isUnityProject: boolean;
  unitySubdir: string;
  unityEditorVersion: string | null;
} {
  const checkDir = (dirAbs: string, subdirRel: string) => {
    const versionFile = path.join(dirAbs, "ProjectSettings", "ProjectVersion.txt");
    const manifestFile = path.join(dirAbs, "Packages", "manifest.json");
    if (fs.existsSync(versionFile) && fs.existsSync(manifestFile)) {
      return {
        isUnityProject: true,
        unitySubdir: subdirRel,
        unityEditorVersion: parseUnityEditorVersion(versionFile),
      };
    }
    return null;
  };

  const atRoot = checkDir(rootReal, "");
  if (atRoot) return atRoot;

  try {
    const entries = fs.readdirSync(rootReal, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      if (SKIP_SCAN_DIRS.has(entry.name) || entry.name.startsWith(".")) continue;
      const found = checkDir(path.join(rootReal, entry.name), entry.name);
      if (found) return found;
    }
  } catch {
    // Best-effort read-only scan
  }
  return { isUnityProject: false, unitySubdir: "", unityEditorVersion: null };
}

function parseGitAttributesLfsPatterns(filePath: string): string[] {
  try {
    if (!fs.existsSync(filePath)) return [];
    const lines = fs.readFileSync(filePath, "utf8").split(/\r?\n/);
    const patterns: string[] = [];
    for (const raw of lines) {
      const line = raw.trim();
      if (!line || line.startsWith("#")) continue;
      if (!/\bfilter=lfs\b/i.test(line)) continue;
      const match = /^("([^"]+)"|(\S+))\s+/.exec(line);
      const pattern = match?.[2] ?? match?.[3];
      if (pattern) {
        patterns.push(pattern.trim());
      }
    }
    return patterns;
  } catch {
    return [];
  }
}

export function lfsPatternMatchesPath(pattern: string, relPosix: string): boolean {
  const normPattern = normalizePosix(pattern);
  const normPath = normalizePosix(relPosix);
  if (!normPattern || !normPath) return false;

  const matcher = new RegExp(
    `^${normPattern
      .replace(/[.+^${}()|[\]\\]/g, "\\$&")
      .replace(/\*\*/g, "__GS_GLOBSTAR__")
      .replace(/\*/g, "[^/]*")
      .replace(/\?/g, "[^/]")
      .replace(/__GS_GLOBSTAR__/g, ".*")}$`,
    "i",
  );

  if (normPattern.includes("/")) {
    return matcher.test(normPath);
  }
  const baseName = path.posix.basename(normPath);
  return matcher.test(baseName) || matcher.test(normPath);
}

function parseGitModules(repoRoot: string): string[] {
  const modulesFile = path.join(repoRoot, ".gitmodules");
  try {
    if (!fs.existsSync(modulesFile)) return [];
    const lines = fs.readFileSync(modulesFile, "utf8").split(/\r?\n/);
    const paths: string[] = [];
    for (const raw of lines) {
      const m = /^\s*path\s*=\s*(.+?)\s*$/i.exec(raw);
      if (m?.[1]) {
        const clean = normalizePosix(m[1]);
        if (clean && !paths.includes(clean)) {
          paths.push(clean);
        }
      }
    }
    return paths;
  } catch {
    return [];
  }
}

const LARGE_ASSET_EXTS = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".psd",
  ".psb",
  ".tga",
  ".tif",
  ".tiff",
  ".exr",
  ".hdr",
  ".fbx",
  ".obj",
  ".blend",
  ".mb",
  ".ma",
  ".wav",
  ".mp3",
  ".ogg",
  ".mp4",
  ".mov",
  ".webm",
  ".unitypackage",
  ".asset",
  ".prefab",
  ".unity",
]);

/**
 * Pure read-only project workspace profiler with zero project-name hardcoding.
 * Detects Unity (root or 1-level subdir), Git LFS, submodules, file count, and repo size.
 */
export async function detectProjectWorkspaceProfile(
  repoRoot: string,
  headSha?: string | null,
  options: { bypassCache?: boolean; now?: number } = {},
): Promise<ProjectWorkspaceProfile> {
  const now = options.now ?? Date.now();
  const rootReal = fs.existsSync(repoRoot)
    ? fs.realpathSync(repoRoot)
    : path.resolve(repoRoot);

  let isGitRepo = false;
  let resolvedHead: string | null = headSha?.trim() || null;

  if (fs.existsSync(rootReal)) {
    const inside = await runGitExec(
      rootReal,
      ["rev-parse", "--is-inside-work-tree"],
      { throwOnError: false },
    );
    isGitRepo = inside.exitCode === 0 && inside.stdout === "true";
    if (isGitRepo && !resolvedHead) {
      const headRes = await runGitExec(rootReal, ["rev-parse", "HEAD"], {
        throwOnError: false,
      });
      if (headRes.exitCode === 0 && headRes.stdout) {
        resolvedHead = headRes.stdout.trim();
      }
    }
  }

  const cacheKey = `${rootReal}::${resolvedHead ?? "no-head"}`;
  if (!options.bypassCache) {
    const cached = profileCache.get(cacheKey);
    if (cached && now - cached.detectedAt < PROFILE_CACHE_TTL_MS) {
      return cached;
    }
  }

  const unityInfo = detectUnityRoot(rootReal);
  const attrPatterns = new Set<string>(
    parseGitAttributesLfsPatterns(path.join(rootReal, ".gitattributes")),
  );
  if (unityInfo.unitySubdir) {
    for (const p of parseGitAttributesLfsPatterns(
      path.join(rootReal, unityInfo.unitySubdir, ".gitattributes"),
    )) {
      attrPatterns.add(
        p.includes("/") ? normalizePosix(`${unityInfo.unitySubdir}/${p}`) : p,
      );
    }
  }
  const lfsPatterns = Array.from(attrPatterns);
  const usesGitLfs = lfsPatterns.length > 0;
  const submodules = parseGitModules(rootReal);

  let totalFiles = 0;
  let estimatedTotalBytes = 0;
  let lfsPointerCount = 0;
  const largeAssetExtCounts: Record<string, number> = {};

  if (isGitRepo && resolvedHead) {
    const lsTree = await runGitExec(
      rootReal,
      ["ls-tree", "-r", "-l", "--full-tree", resolvedHead],
      { throwOnError: false },
    );
    if (lsTree.exitCode === 0 && lsTree.stdout) {
      for (const line of lsTree.stdout.split(/\r?\n/)) {
        if (!line) continue;
        const tabIdx = line.indexOf("\t");
        if (tabIdx <= 0) continue;
        const meta = line.slice(0, tabIdx).trim().split(/\s+/);
        const relPath = normalizePosix(line.slice(tabIdx + 1));
        if (!relPath) continue;
        const objType = meta[1];
        if (objType === "commit") continue; // submodule entry
        totalFiles += 1;
        const sizeStr = meta[3] ?? "0";
        const sizeBytes = sizeStr === "-" ? 0 : Number.parseInt(sizeStr, 10) || 0;
        estimatedTotalBytes += sizeBytes;
        const ext = path.posix.extname(relPath).toLowerCase();
        if (LARGE_ASSET_EXTS.has(ext)) {
          largeAssetExtCounts[ext] = (largeAssetExtCounts[ext] ?? 0) + 1;
        }
        if (usesGitLfs && lfsPatterns.some((pat) => lfsPatternMatchesPath(pat, relPath))) {
          lfsPointerCount += 1;
        }
      }
    }
  }

  const isLargeRepo =
    totalFiles >= LARGE_REPO_FILE_THRESHOLD ||
    usesGitLfs ||
    estimatedTotalBytes >= LARGE_REPO_BYTE_THRESHOLD;

  const profile: ProjectWorkspaceProfile = {
    repoRoot: rootReal,
    headSha: resolvedHead,
    isGitRepo,
    isUnityProject: unityInfo.isUnityProject,
    unitySubdir: unityInfo.unitySubdir,
    unityEditorVersion: unityInfo.unityEditorVersion,
    usesGitLfs,
    lfsPatterns,
    submodules,
    totalFiles,
    estimatedTotalBytes,
    lfsPointerCount,
    largeAssetExtCounts,
    isLargeRepo,
    recommendedPrepConcurrency:
      isLargeRepo || unityInfo.isUnityProject
        ? DEFAULT_LARGE_REPO_PREP_CONCURRENCY
        : DEFAULT_LIGHT_REPO_PREP_CONCURRENCY,
    detectedAt: now,
  };

  profileCache.set(cacheKey, profile);
  return profile;
}

export function computeAlwaysIncludeForProfile(
  profile: ProjectWorkspaceProfile,
  policy: WorkspacePolicyConfig,
  options: { hasExplicitTargets?: boolean } = {},
): string[] {
  const out = new Set<string>();
  const prefix = profile.unitySubdir ? `${normalizePosix(profile.unitySubdir)}/` : "";

  for (const raw of policy.alwaysInclude) {
    const clean = normalizePosix(raw);
    if (clean) out.add(clean);
  }

  const presetPaths = getAlwaysIncludePathsForPreset(
    policy.alwaysIncludePreset,
    profile.isUnityProject ? "unity" : undefined,
  );
  const omitAutoAllScripts =
    options.hasExplicitTargets === true &&
    policy.alwaysIncludePreset === "auto" &&
    profile.isUnityProject;
  for (const raw of presetPaths) {
    const clean = normalizePosix(raw);
    if (!clean) continue;
    if (omitAutoAllScripts && clean === "Assets/Scripts") {
      // Narrow Unity targeted sparse checkouts to explicit targets + transitive .asmdef refs
      continue;
    }
    if (
      profile.isUnityProject &&
      prefix &&
      (clean === "Assets/Scripts" || clean === "ProjectSettings" || clean === "Packages")
    ) {
      out.add(`${prefix}${clean}`);
    } else {
      out.add(clean);
    }
  }

  if (profile.isUnityProject) {
    out.add(`${prefix}Packages`);
    out.add(`${prefix}ProjectSettings`);
  }

  return Array.from(out);
}

/**
 * Pairs every file or directory path `p` with `${p}.meta` and every ancestor
 * `${ancestor}.meta` that exists in the Git tree, protecting Unity GUIDs.
 */
export function expandPathsWithMetaCompanions(
  requestedPaths: ReadonlyArray<string>,
  repoTreePaths: ReadonlySet<string>,
): string[] {
  const normalizedTree = new Set<string>();
  for (const p of repoTreePaths) {
    const clean = normalizePosix(p);
    if (clean) normalizedTree.add(clean);
  }

  const result = new Set<string>();
  for (const raw of requestedPaths) {
    const clean = normalizePosix(raw);
    if (!clean || clean === ".") continue;
    result.add(clean);

    const directMeta = `${clean}.meta`;
    if (normalizedTree.has(directMeta)) {
      result.add(directMeta);
    }

    const parts = clean.split("/");
    let ancestor = "";
    for (let i = 0; i < parts.length - 1; i++) {
      ancestor = ancestor ? `${ancestor}/${parts[i]}` : parts[i]!;
      const ancMeta = `${ancestor}.meta`;
      if (normalizedTree.has(ancMeta)) {
        result.add(ancMeta);
      }
    }
  }

  return Array.from(result);
}

export class UnityMetaCompanionResolver {
  expandWithMetaCompanions(
    requestedPaths: ReadonlyArray<string>,
    repoTreePaths: ReadonlySet<string> | ReadonlyArray<string>,
  ): string[] {
    const set =
      repoTreePaths instanceof Set
        ? (repoTreePaths as ReadonlySet<string>)
        : new Set(repoTreePaths);
    return expandPathsWithMetaCompanions(requestedPaths, set);
  }

  async resolveFromRepo(
    repoRoot: string,
    ref: string,
    requestedPaths: ReadonlyArray<string>,
  ): Promise<string[]> {
    const res = await runGitExec(
      repoRoot,
      ["ls-tree", "-r", "--name-only", ref],
      { throwOnError: false },
    );
    if (res.exitCode !== 0 || !res.stdout) {
      return requestedPaths.map(normalizePosix).filter(Boolean);
    }
    const treeSet = new Set(
      res.stdout
        .split(/\r?\n/)
        .map((l) => normalizePosix(l))
        .filter(Boolean),
    );
    return expandPathsWithMetaCompanions(requestedPaths, treeSet);
  }
}

export interface AsmdefNode {
  name: string;
  path: string;
  dir: string;
  guid: string | null;
  references: string[];
}

export interface AsmdefDependencyGraph {
  nodesByName: Map<string, AsmdefNode>;
  nodesByGuid: Map<string, AsmdefNode>;
  nodesByDir: Map<string, AsmdefNode>;
}

export interface AsmdefResolutionResult {
  resolvedDirs: string[];
  edges: Array<{ from: string; to: string; via: string }>;
  truncatedByBudget: boolean;
  warnings: string[];
}

async function runWithConcurrency<T>(
  items: ReadonlyArray<T>,
  concurrency: number,
  worker: (item: T) => Promise<void>,
): Promise<void> {
  const limit = Math.max(1, Math.min(concurrency, items.length || 1));
  let idx = 0;
  const runners = Array.from({ length: limit }, async () => {
    while (idx < items.length) {
      const current = items[idx++]!;
      await worker(current);
    }
  });
  await Promise.all(runners);
}

/**
 * Zero-checkout Unity `.asmdef` dependency graph parser operating exclusively
 * via read-only `git ls-tree` and `git show`.
 */
export class UnityAsmdefGraphResolver {
  private readonly cache = new Map<string, AsmdefDependencyGraph>();

  clearCache(): void {
    this.cache.clear();
  }

  async buildGraph(
    repoRoot: string,
    baseRef: string,
    options: { concurrency?: number } = {},
  ): Promise<AsmdefDependencyGraph> {
    const rootReal = fs.existsSync(repoRoot)
      ? fs.realpathSync(repoRoot)
      : path.resolve(repoRoot);
    const key = `${rootReal}::${baseRef}`;
    const cached = this.cache.get(key);
    if (cached) return cached;

    const nodesByName = new Map<string, AsmdefNode>();
    const nodesByGuid = new Map<string, AsmdefNode>();
    const nodesByDir = new Map<string, AsmdefNode>();

    const treeRes = await runGitExec(
      rootReal,
      ["ls-tree", "-r", "--name-only", baseRef],
      { throwOnError: false },
    );
    if (treeRes.exitCode !== 0 || !treeRes.stdout) {
      const empty = { nodesByName, nodesByGuid, nodesByDir };
      this.cache.set(key, empty);
      return empty;
    }

    const allFiles = treeRes.stdout
      .split(/\r?\n/)
      .map((l) => normalizePosix(l))
      .filter(Boolean);
    const asmdefPaths = allFiles.filter((p) => p.toLowerCase().endsWith(".asmdef"));
    const metaSet = new Set(
      allFiles.filter((p) => p.toLowerCase().endsWith(".asmdef.meta")),
    );

    const concurrency = options.concurrency ?? 8;
    await runWithConcurrency(asmdefPaths, concurrency, async (asmPath) => {
      const showRes = await runGitExec(
        rootReal,
        ["show", `${baseRef}:${asmPath}`],
        { throwOnError: false },
      );
      if (showRes.exitCode !== 0 || !showRes.stdout) return;

      let parsed: { name?: unknown; references?: unknown };
      try {
        parsed = JSON.parse(showRes.stdout) as {
          name?: unknown;
          references?: unknown;
        };
      } catch {
        return;
      }
      const name = typeof parsed.name === "string" ? parsed.name.trim() : "";
      if (!name) return;
      const references = Array.isArray(parsed.references)
        ? parsed.references
            .filter((r): r is string => typeof r === "string" && r.trim().length > 0)
            .map((r) => r.trim())
        : [];
      const dir = normalizePosix(path.posix.dirname(asmPath));

      let guid: string | null = null;
      const metaPath = `${asmPath}.meta`;
      if (metaSet.has(metaPath)) {
        const metaRes = await runGitExec(
          rootReal,
          ["show", `${baseRef}:${metaPath}`],
          { throwOnError: false },
        );
        if (metaRes.exitCode === 0 && metaRes.stdout) {
          const guidMatch = /^guid:\s*([0-9a-fA-F]{32})\s*$/m.exec(metaRes.stdout);
          if (guidMatch?.[1]) {
            guid = guidMatch[1].toLowerCase();
          }
        }
      }

      const node: AsmdefNode = { name, path: asmPath, dir, guid, references };
      nodesByName.set(name, node);
      nodesByDir.set(dir, node);
      if (guid) {
        nodesByGuid.set(guid, node);
      }
    });

    const graph: AsmdefDependencyGraph = {
      nodesByName,
      nodesByGuid,
      nodesByDir,
    };
    this.cache.set(key, graph);
    return graph;
  }

  async resolveTransitiveDependencies(
    repoRoot: string,
    baseRef: string,
    targetPaths: ReadonlyArray<string>,
    options: {
      maxHops?: number;
      maxSparseCheckoutMb?: number;
      treeSizesByDir?: ReadonlyMap<string, number>;
    } = {},
  ): Promise<AsmdefResolutionResult> {
    const maxHops = Math.max(0, options.maxHops ?? 3);
    const maxBytes =
      Math.max(1, options.maxSparseCheckoutMb ?? 2048) * 1024 * 1024;
    const graph = await this.buildGraph(repoRoot, baseRef);
    const normalizedTargets = targetPaths
      .map(normalizePosix)
      .filter((p) => Boolean(p) && p !== ".");

    const visitedDirs = new Set<string>();
    const queue: Array<{ node: AsmdefNode; depth: number }> = [];
    const edges: Array<{ from: string; to: string; via: string }> = [];
    const warnings: string[] = [];
    let accumulatedBytes = 0;
    let truncatedByBudget = false;

    const addDirBytes = (dir: string): boolean => {
      if (!options.treeSizesByDir) return true;
      const dirBytes = options.treeSizesByDir.get(dir) ?? 0;
      if (accumulatedBytes + dirBytes > maxBytes) {
        truncatedByBudget = true;
        warnings.push(
          `Skipped asmdef dependency '${dir}' because sparse checkout budget (${options.maxSparseCheckoutMb ?? 2048} MB) would be exceeded`,
        );
        return false;
      }
      accumulatedBytes += dirBytes;
      return true;
    };

    for (const node of graph.nodesByDir.values()) {
      const matched = normalizedTargets.some(
        (t) =>
          node.dir === t ||
          node.dir.startsWith(`${t}/`) ||
          t.startsWith(`${node.dir}/`) ||
          node.path === t,
      );
      if (matched && !visitedDirs.has(node.dir)) {
        visitedDirs.add(node.dir);
        addDirBytes(node.dir);
        queue.push({ node, depth: 0 });
      }
    }

    while (queue.length > 0) {
      const current = queue.shift()!;
      if (current.depth >= maxHops) continue;

      for (const ref of current.node.references) {
        const guidMatch = /^GUID:([0-9a-fA-F]{32})$/i.exec(ref);
        const targetNode = guidMatch?.[1]
          ? graph.nodesByGuid.get(guidMatch[1].toLowerCase())
          : graph.nodesByName.get(ref);
        if (!targetNode) continue;

        edges.push({
          from: current.node.name,
          to: targetNode.name,
          via: ref,
        });

        if (visitedDirs.has(targetNode.dir)) continue;
        if (!addDirBytes(targetNode.dir)) continue;
        visitedDirs.add(targetNode.dir);
        queue.push({ node: targetNode, depth: current.depth + 1 });
      }
    }

    return {
      resolvedDirs: Array.from(visitedDirs),
      edges,
      truncatedByBudget,
      warnings,
    };
  }
}

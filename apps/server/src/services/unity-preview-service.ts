import { execFile, spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import type Database from "better-sqlite3";
import {
  UNITY_GAME_PREVIEW_PLUGIN_ID,
  type CustomPluginPreviewStatusResponse,
  type GenerateUnitySampleBody,
  type TriggerUnityWebGLBuildBody,
  type UnityEditorInstallation,
  type UnityPreviewBuildInfo,
  type UnityPreviewBuildJob,
  type UnityPreviewBuildSource,
  type UnityPreviewCompression,
  type UnityPreviewStatusResponse,
  type UnityProjectInspection,
} from "@gamestudio/protocol";
import type { ServerConfig } from "../config.js";
import {
  UNITY_UPM_PACKAGE_NAME,
  ensureUnityLiveBridgeInstalled,
  inspectUnityLivePreviewUpmStatus,
} from "../plugins/unity-preview/bridge-generator.js";
import { ServiceError } from "./json-helpers.js";

const execFileAsync = promisify(execFile);
import {
  ensureProjectGitExcludeEntries,
  resolveProjectGamestudioSubdir,
} from "./gamestudio-paths.js";
import { resolveProjectWorkspaceRoot } from "./project-knowledge-service.js";
import type { ProjectService } from "./project-service.js";
import type { StudioPluginService } from "./studio-plugin-service.js";
import { assertUnityWorkspaceSafetyFromDb } from "../scheduling/workspace/workspace-manager.js";

export type UnityWorkspaceSafetyGuard = (
  projectId: string,
  targetDir: string,
  options?: { operation?: "modify_manifest" | "launch_editor" | "both" },
) => void;

const DEFAULT_UNITY_BUILD_SUBDIRS = [
  "Builds/WebGL",
  "Build/WebGL",
  ".gamestudio/preview",
  "artifacts/builds/webgl",
  "artifacts/builds/WebGL",
  "UnityClient/Builds/WebGL",
  "UnityClient/Build/WebGL",
  "WebGL",
  "WebGLBuild",
  "build/webgl",
  "dist/webgl",
] as const;

const PRIORITY_UNITY_PROJECT_SUBDIRS = [
  "UnityClient",
  "Client",
  "unity",
  "Unity",
  "game",
  "Game",
] as const;

function isUnityProjectDir(dirPath: string): boolean {
  try {
    if (!fs.existsSync(dirPath) || !fs.statSync(dirPath).isDirectory()) {
      return false;
    }
    const hasVersion = fs.existsSync(
      path.join(dirPath, "ProjectSettings", "ProjectVersion.txt"),
    );
    const assetsDir = path.join(dirPath, "Assets");
    const hasAssets =
      fs.existsSync(assetsDir) && fs.statSync(assetsDir).isDirectory();
    return hasVersion || hasAssets;
  } catch {
    return false;
  }
}

function parseUnityProjectScreenSettings(unityProjectPath: string): {
  defaultScreenWidth: number | null;
  defaultScreenHeight: number | null;
  defaultOrientation: "landscape" | "portrait" | null;
} {
  const settingsPath = path.join(
    unityProjectPath,
    "ProjectSettings",
    "ProjectSettings.asset",
  );
  if (!fs.existsSync(settingsPath)) {
    return {
      defaultScreenWidth: null,
      defaultScreenHeight: null,
      defaultOrientation: null,
    };
  }
  try {
    const content = fs.readFileSync(settingsPath, "utf8");
    const widthMatch = /^\s*defaultScreenWidth:\s*(\d+)/m.exec(content);
    const heightMatch = /^\s*defaultScreenHeight:\s*(\d+)/m.exec(content);
    const orientMatch = /^\s*defaultScreenOrientation:\s*(\d+)/m.exec(content);
    const rawW = widthMatch?.[1] ? Number.parseInt(widthMatch[1], 10) : NaN;
    const rawH = heightMatch?.[1] ? Number.parseInt(heightMatch[1], 10) : NaN;
    const rawOrient = orientMatch?.[1]
      ? Number.parseInt(orientMatch[1], 10)
      : NaN;
    const defaultScreenWidth =
      Number.isInteger(rawW) && rawW > 0 ? rawW : null;
    const defaultScreenHeight =
      Number.isInteger(rawH) && rawH > 0 ? rawH : null;

    let defaultOrientation: "landscape" | "portrait" | null = null;
    if (defaultScreenWidth && defaultScreenHeight) {
      if (defaultScreenHeight > defaultScreenWidth) {
        defaultOrientation = "portrait";
      } else if (defaultScreenWidth > defaultScreenHeight) {
        defaultOrientation = "landscape";
      }
    }
    if (!defaultOrientation && Number.isInteger(rawOrient)) {
      if (rawOrient === 0 || rawOrient === 1) {
        defaultOrientation = "portrait";
      } else if (rawOrient === 2 || rawOrient === 3) {
        defaultOrientation = "landscape";
      }
    }
    return { defaultScreenWidth, defaultScreenHeight, defaultOrientation };
  } catch {
    return {
      defaultScreenWidth: null,
      defaultScreenHeight: null,
      defaultOrientation: null,
    };
  }
}

const editorLockCache = new Map<string, { active: boolean; updatedAt: number }>();
const editorLockInFlight = new Map<string, Promise<boolean>>();
const EDITOR_LOCK_CACHE_TTL_MS = 2_000;

/**
 * Checks whether a live Unity Editor process actually holds the project lockfile asynchronously.
 * Never treats an orphaned/stale Temp/UnityLockfile left behind by a crash as active.
 */
export async function isUnityEditorProcessLockActive(
  unityProjectPath: string,
): Promise<boolean> {
  const lockfilePath = path.join(unityProjectPath, "Temp", "UnityLockfile");
  if (!fs.existsSync(lockfilePath)) {
    editorLockCache.set(unityProjectPath, { active: false, updatedAt: Date.now() });
    return false;
  }
  let active = false;
  if (process.platform === "win32") {
    try {
      const fd = fs.openSync(lockfilePath, "r+");
      fs.closeSync(fd);
      active = false;
    } catch {
      active = true;
    }
    editorLockCache.set(unityProjectPath, { active, updatedAt: Date.now() });
    return active;
  }
  try {
    const res = await execFileAsync("lsof", ["-t", lockfilePath], {
      encoding: "utf8",
      timeout: 2_000,
      windowsHide: true,
    });
    const pids = (res.stdout ?? "")
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => /^\d+$/.test(line));
    active = pids.length > 0;
    editorLockCache.set(unityProjectPath, { active, updatedAt: Date.now() });
    return active;
  } catch (err) {
    const code = (err as { code?: number | string } | null)?.code;
    if (code === 1) {
      editorLockCache.set(unityProjectPath, { active: false, updatedAt: Date.now() });
      return false;
    }
    // fall through to ps check
  }
  try {
    const realUnityDir = fs.realpathSync(unityProjectPath);
    const ps = await execFileAsync("ps", ["-eo", "command="], {
      encoding: "utf8",
      timeout: 2_000,
      windowsHide: true,
    });
    const lines = (ps.stdout ?? "").split(/\r?\n/);
    for (const line of lines) {
      const isUnityBin =
        line.includes("Unity.app/Contents/MacOS/Unity") ||
        line.includes("/Editor/Unity");
      if (isUnityBin && line.includes("-projectPath") && line.includes(realUnityDir)) {
        active = true;
        break;
      }
    }
  } catch {
    active = false;
  }
  editorLockCache.set(unityProjectPath, { active, updatedAt: Date.now() });
  return active;
}

export function refreshUnityEditorLockActive(unityProjectPath: string): Promise<boolean> {
  const existing = editorLockInFlight.get(unityProjectPath);
  if (existing) return existing;
  const promise = isUnityEditorProcessLockActive(unityProjectPath).finally(() => {
    editorLockInFlight.delete(unityProjectPath);
  });
  editorLockInFlight.set(unityProjectPath, promise);
  return promise;
}

export function getCachedUnityEditorLockActive(unityProjectPath: string): boolean {
  const lockfilePath = path.join(unityProjectPath, "Temp", "UnityLockfile");
  if (!fs.existsSync(lockfilePath)) {
    editorLockCache.set(unityProjectPath, { active: false, updatedAt: Date.now() });
    return false;
  }
  const cached = editorLockCache.get(unityProjectPath);
  if (!cached || Date.now() - cached.updatedAt >= EDITOR_LOCK_CACHE_TTL_MS) {
    void refreshUnityEditorLockActive(unityProjectPath);
  }
  return cached?.active ?? false;
}

/**
 * 定位实际的 Unity 工程目录：优先检查工作区根目录，其次探测常见子目录（UnityClient/Client 等）
 * 及一层子目录中存在 ProjectSettings/ProjectVersion.txt 的目录。
 */
export function resolveUnityProjectDirectory(workspacePath: string): {
  unityProjectPath: string;
  subdir: string | null;
} | null {
  try {
    if (!fs.existsSync(workspacePath) || !fs.statSync(workspacePath).isDirectory()) {
      return null;
    }
    const wsReal = fs.realpathSync(workspacePath);
    if (isUnityProjectDir(wsReal)) {
      return { unityProjectPath: wsReal, subdir: null };
    }
    for (const sub of PRIORITY_UNITY_PROJECT_SUBDIRS) {
      const candidate = path.join(wsReal, sub);
      if (isUnityProjectDir(candidate)) {
        return { unityProjectPath: fs.realpathSync(candidate), subdir: sub };
      }
    }
    const entries = fs.readdirSync(wsReal, { withFileTypes: true });
    for (const entry of entries) {
      if (
        !entry.isDirectory() ||
        entry.name.startsWith(".") ||
        entry.name === "node_modules" ||
        entry.name === "artifacts" ||
        entry.name === "Library" ||
        entry.name === "docs"
      ) {
        continue;
      }
      const candidate = path.join(wsReal, entry.name);
      if (
        fs.existsSync(
          path.join(candidate, "ProjectSettings", "ProjectVersion.txt"),
        )
      ) {
        return {
          unityProjectPath: fs.realpathSync(candidate),
          subdir: entry.name,
        };
      }
    }
    return null;
  } catch {
    return null;
  }
}

function encodeUnsignedLeb128(value: number): number[] {
  const bytes: number[] = [];
  let v = value >>> 0;
  do {
    let byte = v & 0x7f;
    v >>>= 7;
    if (v !== 0) {
      byte |= 0x80;
    }
    bytes.push(byte);
  } while (v !== 0);
  return bytes;
}

function encodeSignedLeb128(value: number): number[] {
  const bytes: number[] = [];
  let v = value | 0;
  let more = true;
  while (more) {
    let byte = v & 0x7f;
    v >>= 7;
    const signBitSet = (byte & 0x40) !== 0;
    if ((v === 0 && !signBitSet) || (v === -1 && signBitSet)) {
      more = false;
    } else {
      byte |= 0x80;
    }
    bytes.push(byte);
  }
  return bytes;
}

function encodeWasmSection(sectionId: number, payload: number[]): number[] {
  return [sectionId, ...encodeUnsignedLeb128(payload.length), ...payload];
}

function encodeWasmString(str: string): number[] {
  const utf8 = Array.from(Buffer.from(str, "utf8"));
  return [...encodeUnsignedLeb128(utf8.length), ...utf8];
}

/** 构造合法、可被 WebAssembly.instantiate 直接执行的最小 Unity 校验 WASM 模块 */
export function buildUnitySampleWasmBytes(): Uint8Array {
  // Type section:
  // 0: () -> i32
  // 1: (i32, i32) -> i32
  const typeSection = encodeWasmSection(0x01, [
    0x02,
    0x60,
    0x00,
    0x01,
    0x7f,
    0x60,
    0x02,
    0x7f,
    0x7f,
    0x01,
    0x7f,
  ]);

  // Function section: [getVersion: type 0, stepScore: type 1, tickOrb: type 1]
  const functionSection = encodeWasmSection(0x03, [0x03, 0x00, 0x01, 0x01]);

  // Export section
  const exportEntries = [
    ...encodeWasmString("getVersion"),
    0x00,
    0x00,
    ...encodeWasmString("stepScore"),
    0x00,
    0x01,
    ...encodeWasmString("tickOrb"),
    0x00,
    0x02,
  ];
  const exportSection = encodeWasmSection(0x07, [0x03, ...exportEntries]);

  // Code bodies
  const bodyGetVersion = [
    0x00,
    0x41,
    ...encodeSignedLeb128(6000),
    0x0b,
  ];
  const bodyStepScore = [0x00, 0x20, 0x00, 0x20, 0x01, 0x6a, 0x0b];
  const bodyTickOrb = [
    0x00,
    0x20,
    0x00,
    0x20,
    0x01,
    0x6a,
    0x41,
    ...encodeSignedLeb128(360),
    0x6f,
    0x0b,
  ];

  const codePayload = [
    0x03,
    ...encodeUnsignedLeb128(bodyGetVersion.length),
    ...bodyGetVersion,
    ...encodeUnsignedLeb128(bodyStepScore.length),
    ...bodyStepScore,
    ...encodeUnsignedLeb128(bodyTickOrb.length),
    ...bodyTickOrb,
  ];
  const codeSection = encodeWasmSection(0x0a, codePayload);

  return new Uint8Array([
    0x00,
    0x61,
    0x73,
    0x6d,
    0x01,
    0x00,
    0x00,
    0x00,
    ...typeSection,
    ...functionSection,
    ...exportSection,
    ...codeSection,
  ]);
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function walkFilesBounded(
  rootDir: string,
  opts: { maxDepth: number; maxFiles: number },
): string[] {
  const results: string[] = [];
  if (!fs.existsSync(rootDir)) {
    return results;
  }
  const queue: Array<{ dir: string; depth: number }> = [
    { dir: rootDir, depth: 0 },
  ];
  while (queue.length > 0 && results.length < opts.maxFiles) {
    const cur = queue.shift()!;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(cur.dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (
        entry.name === "Library" ||
        entry.name === "Temp" ||
        entry.name === "Logs" ||
        entry.name === "obj" ||
        entry.name === ".git" ||
        entry.name === "node_modules"
      ) {
        continue;
      }
      const fullPath = path.join(cur.dir, entry.name);
      if (entry.isDirectory()) {
        if (cur.depth < opts.maxDepth) {
          queue.push({ dir: fullPath, depth: cur.depth + 1 });
        }
      } else if (entry.isFile()) {
        results.push(fullPath);
        if (results.length >= opts.maxFiles) {
          break;
        }
      }
    }
  }
  return results;
}

function resolveUnityEditorVersionFromPath(editorPath: string): string | null {
  const m = /(\d{4}\.\d+\.\d+[a-z0-9]*)/i.exec(editorPath);
  return m?.[1] ?? null;
}

function checkUnityWebGLPlaybackEngine(editorRootDir: string): boolean {
  const candidates = [
    path.join(editorRootDir, "PlaybackEngines", "WebGLSupport"),
    path.join(
      editorRootDir,
      "Unity.app",
      "Contents",
      "PlaybackEngines",
      "WebGLSupport",
    ),
    path.join(editorRootDir, "Data", "PlaybackEngines", "WebGLSupport"),
  ];
  return candidates.some((candidate) => {
    try {
      return fs.existsSync(candidate) && fs.statSync(candidate).isDirectory();
    } catch {
      return false;
    }
  });
}

function resolveEditorBinaryInVersionDir(versionDir: string): string | null {
  const candidates = [
    path.join(versionDir, "Unity.app", "Contents", "MacOS", "Unity"),
    path.join(versionDir, "Editor", "Unity"),
    path.join(versionDir, "Editor", "Unity.exe"),
  ];
  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
        return fs.realpathSync(candidate);
      }
    } catch {
      // ignore broken symlink
    }
  }
  return null;
}

function isWebGLBuildDirectory(dirPath: string): boolean {
  try {
    if (!fs.existsSync(dirPath) || !fs.statSync(dirPath).isDirectory()) {
      return false;
    }
    const indexPath = path.join(dirPath, "index.html");
    const buildDir = path.join(dirPath, "Build");
    const hasIndex = fs.existsSync(indexPath) && fs.statSync(indexPath).isFile();
    const hasBuildDir =
      fs.existsSync(buildDir) && fs.statSync(buildDir).isDirectory();
    if (hasIndex && hasBuildDir) {
      return true;
    }
    if (hasIndex) {
      const html = fs.readFileSync(indexPath, "utf8");
      if (/unity|createUnityInstance|UnityLoader/i.test(html)) {
        return true;
      }
    }
    if (hasBuildDir) {
      const files = fs.readdirSync(buildDir);
      return files.some((f) => /\.loader\.js$|\.wasm(\.gz|\.br)?$/i.test(f));
    }
    return false;
  } catch {
    return false;
  }
}

function inspectWebGLBuildDirectory(
  buildDir: string,
  source: UnityPreviewBuildSource,
  projectId: string,
): UnityPreviewBuildInfo {
  const absDir = fs.realpathSync(buildDir);
  const files = walkFilesBounded(absDir, { maxDepth: 4, maxFiles: 500 });
  const relFiles = files.map((f) =>
    path.relative(absDir, f).split(path.sep).join("/"),
  );

  let totalSizeBytes = 0;
  let newestMtime = 0;
  for (const f of files) {
    try {
      const st = fs.statSync(f);
      totalSizeBytes += st.size;
      if (st.mtimeMs > newestMtime) {
        newestMtime = st.mtimeMs;
      }
    } catch {
      // ignore stat errors
    }
  }

  const entryFile =
    relFiles.find((r) => r.toLowerCase() === "index.html") ?? null;
  const loaderFile =
    relFiles.find((r) => /\.loader\.js$/i.test(r)) ??
    relFiles.find((r) => /UnityLoader\.js$/i.test(r)) ??
    null;
  const frameworkFile =
    relFiles.find((r) => /\.framework\.js(\.(gz|br))?$/i.test(r)) ?? null;
  const wasmFile =
    relFiles.find((r) => /\.wasm(\.(gz|br|unityweb))?$/i.test(r)) ?? null;
  const dataFile =
    relFiles.find((r) => /\.data(\.(gz|br|unityweb))?$/i.test(r)) ?? null;

  const hasGz = relFiles.some((r) => /\.gz$/i.test(r));
  const hasBr = relFiles.some((r) => /\.br$/i.test(r));
  let compression: UnityPreviewCompression = "none";
  if (hasGz && hasBr) {
    compression = "mixed";
  } else if (hasBr) {
    compression = "brotli";
  } else if (hasGz) {
    compression = "gzip";
  }

  const available = Boolean(entryFile || loaderFile || wasmFile);
  return {
    available,
    source: available ? source : null,
    buildDir: absDir,
    entryFile,
    loaderFile,
    frameworkFile,
    wasmFile,
    dataFile,
    compression,
    fileCount: files.length,
    totalSizeBytes,
    builtAt: newestMtime > 0 ? Math.round(newestMtime) : null,
    previewUrl: available
      ? `/sandbox/projects/${encodeURIComponent(projectId)}/plugins/unity-preview/`
      : null,
  };
}

function emptyBuildInfo(): UnityPreviewBuildInfo {
  return {
    available: false,
    source: null,
    buildDir: null,
    entryFile: null,
    loaderFile: null,
    frameworkFile: null,
    wasmFile: null,
    dataFile: null,
    compression: "none",
    fileCount: 0,
    totalSizeBytes: 0,
    builtAt: null,
    previewUrl: null,
  };
}

function emptyBuildJob(): UnityPreviewBuildJob {
  return {
    status: "idle",
    startedAt: null,
    finishedAt: null,
    exitCode: null,
    error: null,
    logTail: [],
    editorVersion: null,
    outputDir: null,
  };
}

function sanitizeStorageSegment(raw: string): string {
  const clean = raw.replace(/[^a-zA-Z0-9._-]+/g, "_").slice(0, 64);
  if (!clean || clean === "." || clean === "..") {
    return "default";
  }
  return clean;
}

/** Unity 游戏预览插件服务端引擎：工程扫描、WebGL 产物定位、无头打包与 WASM 示例生成 */
export class UnityPreviewService {
  private readonly buildJobs = new Map<string, UnityPreviewBuildJob>();
  private readonly runningProcesses = new Map<string, ChildProcess>();
  private workspaceGuard?: UnityWorkspaceSafetyGuard;

  constructor(
    private readonly config: ServerConfig,
    private readonly db: Database.Database,
    private readonly projectService: ProjectService,
    private readonly pluginService: StudioPluginService,
    workspaceGuard?: UnityWorkspaceSafetyGuard,
  ) {
    this.workspaceGuard = workspaceGuard;
  }

  setWorkspaceGuard(guard: UnityWorkspaceSafetyGuard | undefined): void {
    this.workspaceGuard = guard;
  }

  /**
   * Guards Unity Editor launches and `Packages/manifest.json` mutations against
   * `shared_readonly` and incomplete `sparse_worktree`/`adaptive_worktree` workspaces.
   */
  assertUnityEditorWorkspaceSafe(
    projectId: string,
    targetDir: string,
    options: { operation?: "modify_manifest" | "launch_editor" | "both" } = {},
  ): void {
    if (this.workspaceGuard) {
      this.workspaceGuard(projectId, targetDir, options);
      return;
    }
    assertUnityWorkspaceSafetyFromDb(this.db, projectId, targetDir, options);
  }

  private resolveLegacyGlobalPreviewStorageRoot(projectId: string): string {
    const root = path.resolve(this.config.dataDir, "unity-previews");
    const safeId = sanitizeStorageSegment(projectId);
    const dir = path.resolve(root, safeId);
    if (dir !== root && !dir.startsWith(`${root}${path.sep}`)) {
      throw new ServiceError("Invalid project preview path", 400, "INVALID_PATH");
    }
    return dir;
  }

  private resolveProjectPreviewStorageRoot(projectId: string): string {
    const ws = this.resolveWorkspaceRoot(projectId);
    const localPreviewRoot = resolveProjectGamestudioSubdir(
      ws,
      "unity-previews",
    );
    if (localPreviewRoot) {
      ensureProjectGitExcludeEntries(ws);
      return localPreviewRoot;
    }
    const legacyDir = this.resolveLegacyGlobalPreviewStorageRoot(projectId);
    fs.mkdirSync(legacyDir, { recursive: true });
    return legacyDir;
  }

  private candidatePreviewStorageRoots(projectId: string): string[] {
    const out: string[] = [];
    const ws = this.resolveWorkspaceRoot(projectId);
    if (ws) {
      const localDir = path.resolve(ws, ".gamestudio", "unity-previews");
      if (fs.existsSync(localDir)) {
        out.push(localDir);
      }
    }
    out.push(this.resolveLegacyGlobalPreviewStorageRoot(projectId));
    return Array.from(new Set(out.map((d) => path.resolve(d))));
  }

  resolveWorkspaceRootForProject(projectId: string): string | null {
    return this.resolveWorkspaceRoot(projectId);
  }

  resolvePreviewStorageRootForProject(projectId: string): string {
    return this.resolveProjectPreviewStorageRoot(projectId);
  }

  private resolveWorkspaceRoot(projectId: string): string | null {
    const project = this.projectService.requireProjectById(projectId);
    const threadRow = this.db
      .prepare(
        "SELECT orca_repo_path FROM project_dispatch_threads WHERE project_id = ? LIMIT 1",
      )
      .get(projectId) as { orca_repo_path: string | null } | undefined;
    const thread = threadRow ? { orcaRepoPath: threadRow.orca_repo_path } : null;
    const primary = resolveProjectWorkspaceRoot(project, thread);
    if (primary && fs.existsSync(primary)) {
      return primary;
    }

    const candidates: string[] = [];
    const unitySettingPath =
      typeof project.settings?.unityProjectPath === "string"
        ? project.settings.unityProjectPath.trim()
        : "";
    if (unitySettingPath) {
      candidates.push(unitySettingPath);
    }

    const bindings = this.projectService
      .listBindings(projectId)
      .filter((b) => b.enabled);
    for (const binding of bindings) {
      if (binding.localPath?.trim()) {
        candidates.push(binding.localPath.trim());
      }
    }

    for (const candidate of candidates) {
      try {
        const resolved = path.resolve(candidate);
        if (fs.existsSync(resolved) && fs.statSync(resolved).isDirectory()) {
          return resolved;
        }
      } catch {
        // ignore invalid candidate
      }
    }

    return primary;
  }

  discoverUnityEditors(configuredPath?: string): UnityEditorInstallation[] {
    const results: UnityEditorInstallation[] = [];
    const seen = new Set<string>();

    const addCandidate = (versionLabel: string, binaryPath: string, rootDir: string) => {
      try {
        if (!fs.existsSync(binaryPath) || !fs.statSync(binaryPath).isFile()) {
          return;
        }
        const realBin = fs.realpathSync(binaryPath);
        if (seen.has(realBin)) {
          return;
        }
        seen.add(realBin);
        const version =
          resolveUnityEditorVersionFromPath(realBin) ?? versionLabel;
        const hasWebGLSupport = checkUnityWebGLPlaybackEngine(rootDir);
        results.push({
          version,
          editorPath: realBin,
          hasWebGLSupport,
        });
      } catch {
        // ignore invalid editor paths
      }
    };

    if (configuredPath?.trim()) {
      const raw = path.resolve(configuredPath.trim());
      if (fs.existsSync(raw)) {
        const stat = fs.statSync(raw);
        if (stat.isFile()) {
          const macContents = path.resolve(raw, "..", "..");
          const rootDir = path.basename(macContents) === "Contents"
            ? path.resolve(macContents, "..", "..")
            : path.dirname(raw);
          addCandidate("custom", raw, rootDir);
        } else if (stat.isDirectory()) {
          const bin = resolveEditorBinaryInVersionDir(raw);
          if (bin) {
            addCandidate(path.basename(raw), bin, raw);
          }
        }
      }
    }

    const searchBases = [
      "/Applications/Unity/Hub/Editor",
      "/Volumes/FData/MacStorage/Applications/Unity",
      path.join(os.homedir(), "Unity", "Hub", "Editor"),
    ];

    for (const base of searchBases) {
      if (!fs.existsSync(base)) {
        continue;
      }
      let entries: fs.Dirent[];
      try {
        entries = fs.readdirSync(base, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const entry of entries) {
        if (entry.name.startsWith(".")) continue;
        const versionDir = path.join(base, entry.name);
        let realVersionDir = versionDir;
        try {
          realVersionDir = fs.realpathSync(versionDir);
          if (!fs.statSync(realVersionDir).isDirectory()) continue;
        } catch {
          continue;
        }
        const bin = resolveEditorBinaryInVersionDir(realVersionDir);
        if (bin) {
          addCandidate(entry.name, bin, realVersionDir);
        }
      }
    }

    results.sort((a, b) => b.version.localeCompare(a.version));
    return results;
  }

  inspectUnityProject(projectId: string): UnityProjectInspection {
    const workspacePath = this.resolveWorkspaceRoot(projectId);
    const plugin = this.pluginService.getPlugin(UNITY_GAME_PREVIEW_PLUGIN_ID);
    const globalEditorPath =
      typeof plugin?.config?.unityEditorPath === "string"
        ? plugin.config.unityEditorPath
        : undefined;
    const discoveredEditors = this.discoverUnityEditors(globalEditorPath);

    const projectConfig = this.pluginService.getProjectPluginConfig(
      projectId,
      UNITY_GAME_PREVIEW_PLUGIN_ID,
    );
    const configuredBuildPath =
      typeof projectConfig.webglBuildPath === "string" &&
      projectConfig.webglBuildPath.trim()
        ? projectConfig.webglBuildPath.trim()
        : null;

    let unityVersion: string | null = null;
    const scenesSet = new Set<string>();
    let isUnityProject = false;
    let unityProjectPath: string | null = null;
    let unityProjectSubdir: string | null = null;
    let editorRunning = false;
    let bridgeInstalled = false;
    let defaultScreenWidth: number | null = null;
    let defaultScreenHeight: number | null = null;
    let defaultOrientation: "landscape" | "portrait" | null = null;

    const resolvedUnity =
      workspacePath && fs.existsSync(workspacePath)
        ? resolveUnityProjectDirectory(workspacePath)
        : null;

    if (resolvedUnity) {
      isUnityProject = true;
      unityProjectPath = resolvedUnity.unityProjectPath;
      unityProjectSubdir = resolvedUnity.subdir;
      editorRunning = fs.existsSync(
        path.join(unityProjectPath, "Temp", "UnityLockfile"),
      );
      bridgeInstalled = inspectUnityLivePreviewUpmStatus(unityProjectPath).installed;

      const screenSettings = parseUnityProjectScreenSettings(unityProjectPath);
      defaultScreenWidth = screenSettings.defaultScreenWidth;
      defaultScreenHeight = screenSettings.defaultScreenHeight;
      defaultOrientation = screenSettings.defaultOrientation;

      const versionFile = path.join(
        unityProjectPath,
        "ProjectSettings",
        "ProjectVersion.txt",
      );
      if (fs.existsSync(versionFile)) {
        try {
          const content = fs.readFileSync(versionFile, "utf8");
          const match = /m_EditorVersion:\s*([^\s\r\n]+)/.exec(content);
          if (match?.[1]) {
            unityVersion = match[1].trim();
          }
        } catch {
          // ignore read error
        }
      }

      const assetsDir = path.join(unityProjectPath, "Assets");
      if (fs.existsSync(assetsDir) && fs.statSync(assetsDir).isDirectory()) {
        const assetFiles = walkFilesBounded(assetsDir, {
          maxDepth: 5,
          maxFiles: 400,
        });
        for (const file of assetFiles) {
          if (file.endsWith(".unity")) {
            scenesSet.add(
              path.relative(unityProjectPath, file).split(path.sep).join("/"),
            );
          }
        }
      }

      const buildSettingsAsset = path.join(
        unityProjectPath,
        "ProjectSettings",
        "EditorBuildSettings.asset",
      );
      if (fs.existsSync(buildSettingsAsset)) {
        try {
          const text = fs.readFileSync(buildSettingsAsset, "utf8");
          const matches = text.matchAll(/path:\s*(Assets\/[^\r\n]+\.unity)/g);
          for (const m of matches) {
            if (m[1]) {
              scenesSet.add(m[1].trim());
            }
          }
        } catch {
          // ignore
        }
      }
    }

    const matchingEditor = discoveredEditors.find((e) => e.hasWebGLSupport);
    const webglBuildReady = Boolean(isUnityProject && matchingEditor);
    const standaloneBuildReady = Boolean(
      isUnityProject && discoveredEditors.length > 0,
    );

    let buildSupportNote: string;
    if (!isUnityProject) {
      buildSupportNote =
        "当前项目尚未绑定本地 Unity 工程目录（包含 Assets/ 与 ProjectSettings/）；仍可直接绑定已有 WebGL 构建目录或生成交互校验样本预览。";
    } else if (!discoveredEditors.length) {
      buildSupportNote =
        "未检测到本机 Unity Editor 安装；可通过插件配置指定 Unity 路径，或直接绑定已有 WebGL 构建目录 / 使用交互校验样本。";
    } else if (!matchingEditor) {
      const versions = discoveredEditors.map((e) => e.version).join(", ");
      buildSupportNote = `已检测到 Unity Editor (${versions})，支持原生实时推流（Live）预览；未安装 WebGL Build Support 模块，若需 WebGL 打包请在 Unity Hub 安装对应模块。`;
    } else {
      const subdirSuffix = unityProjectSubdir
        ? `（工程子目录：${unityProjectSubdir}）`
        : "";
      buildSupportNote = `本机 Unity ${matchingEditor.version} 已就绪${subdirSuffix}，支持「原生实时推流 (Live)」与「一键无头 WebGL 构建」双模预览。`;
    }

    return {
      isUnityProject,
      workspacePath,
      unityProjectPath,
      unityProjectSubdir,
      unityVersion,
      scenes: Array.from(scenesSet).sort(),
      configuredBuildPath,
      discoveredEditors,
      webglBuildReady,
      standaloneBuildReady,
      editorRunning,
      bridgeInstalled,
      defaultScreenWidth,
      defaultScreenHeight,
      defaultOrientation,
      buildSupportNote,
    };
  }

  private isPathInsideDir(rootReal: string, candidatePath: string): boolean {
    const rel = path.relative(rootReal, candidatePath);
    return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
  }

  private resolveConfiguredBuildDir(
    configuredPath: string,
    workspacePath: string | null,
  ): string | null {
    const trimmed = configuredPath.trim();
    if (!trimmed || !workspacePath || !fs.existsSync(workspacePath)) return null;
    const wsReal = fs.realpathSync(workspacePath);
    const candidate = path.isAbsolute(trimmed)
      ? path.resolve(trimmed)
      : path.resolve(wsReal, trimmed);
    if (!this.isPathInsideDir(wsReal, candidate)) {
      return null;
    }
    if (!isWebGLBuildDirectory(candidate)) {
      return null;
    }
    const candidateReal = fs.realpathSync(candidate);
    if (!this.isPathInsideDir(wsReal, candidateReal)) {
      return null;
    }
    return candidateReal;
  }

  locateWebGLBuild(projectId: string): UnityPreviewBuildInfo {
    const workspacePath = this.resolveWorkspaceRoot(projectId);
    const plugin = this.pluginService.getPlugin(UNITY_GAME_PREVIEW_PLUGIN_ID);
    const projectConfig = this.pluginService.getProjectPluginConfig(
      projectId,
      UNITY_GAME_PREVIEW_PLUGIN_ID,
    );

    const configuredPath =
      typeof projectConfig.webglBuildPath === "string"
        ? projectConfig.webglBuildPath.trim()
        : "";
    if (configuredPath) {
      const resolved = this.resolveConfiguredBuildDir(
        configuredPath,
        workspacePath,
      );
      if (resolved) {
        return inspectWebGLBuildDirectory(
          resolved,
          "workspace_build",
          projectId,
        );
      }
    }

    if (workspacePath && fs.existsSync(workspacePath)) {
      const globalDefaultSubdir =
        typeof plugin?.config?.defaultBuildSubdir === "string" &&
        plugin.config.defaultBuildSubdir.trim()
          ? plugin.config.defaultBuildSubdir.trim()
          : null;
      const manifestSubdirs = plugin?.manifest.previewSubdirs ?? [];
      const candidateSubdirs = Array.from(
        new Set([
          ...(globalDefaultSubdir ? [globalDefaultSubdir] : []),
          ...manifestSubdirs,
          ...DEFAULT_UNITY_BUILD_SUBDIRS,
        ]),
      );

      const wsReal = fs.realpathSync(workspacePath);
      for (const subdir of candidateSubdirs) {
        const candidate = path.isAbsolute(subdir)
          ? path.resolve(subdir)
          : path.resolve(wsReal, subdir);
        if (!this.isPathInsideDir(wsReal, candidate)) {
          continue;
        }
        if (isWebGLBuildDirectory(candidate)) {
          const candidateReal = fs.realpathSync(candidate);
          if (!this.isPathInsideDir(wsReal, candidateReal)) {
            continue;
          }
          return inspectWebGLBuildDirectory(
            candidateReal,
            "workspace_build",
            projectId,
          );
        }
      }
    }

    for (const storageRoot of this.candidatePreviewStorageRoots(projectId)) {
      const managedDir = path.join(storageRoot, "managed-webgl");
      if (isWebGLBuildDirectory(managedDir)) {
        return inspectWebGLBuildDirectory(managedDir, "managed_build", projectId);
      }

      const sampleDir = path.join(storageRoot, "sample-webgl");
      if (isWebGLBuildDirectory(sampleDir)) {
        return inspectWebGLBuildDirectory(sampleDir, "sample_build", projectId);
      }
    }

    return emptyBuildInfo();
  }

  resolveServableBuildDir(projectId: string): string | null {
    const info = this.locateWebGLBuild(projectId);
    return info.available && info.buildDir ? info.buildDir : null;
  }

  getUnityPreviewStatus(projectId: string): UnityPreviewStatusResponse {
    this.projectService.requireProjectById(projectId);
    const plugin = this.pluginService.getPlugin(UNITY_GAME_PREVIEW_PLUGIN_ID);
    const inspection = this.inspectUnityProject(projectId);
    const build = this.locateWebGLBuild(projectId);
    const buildJob = this.buildJobs.get(projectId) ?? emptyBuildJob();

    return {
      projectId,
      pluginId: UNITY_GAME_PREVIEW_PLUGIN_ID,
      pluginInstalled: Boolean(plugin?.installed),
      pluginEnabled: Boolean(plugin?.installed && plugin?.enabled),
      inspection,
      build,
      buildJob,
    };
  }

  updateProjectConfig(
    projectId: string,
    webglBuildPath: string | null,
  ): UnityPreviewStatusResponse {
    this.projectService.requireProjectById(projectId);
    if (!webglBuildPath || !webglBuildPath.trim()) {
      this.pluginService.setProjectPluginConfig(
        projectId,
        UNITY_GAME_PREVIEW_PLUGIN_ID,
        { webglBuildPath: null },
      );
      return this.getUnityPreviewStatus(projectId);
    }

    const trimmed = webglBuildPath.trim();
    const workspacePath = this.resolveWorkspaceRoot(projectId);
    if (!workspacePath || !fs.existsSync(workspacePath)) {
      throw new ServiceError(
        "WebGL build path requires a bound workspace directory",
        400,
        "WORKSPACE_NOT_BOUND",
      );
    }
    const wsReal = fs.realpathSync(workspacePath);
    const candidateAbs = path.isAbsolute(trimmed)
      ? path.resolve(trimmed)
      : path.resolve(wsReal, trimmed);
    if (!this.isPathInsideDir(wsReal, candidateAbs)) {
      throw new ServiceError(
        "WebGL build path escapes workspace directory",
        400,
        "INVALID_PATH",
      );
    }

    if (!fs.existsSync(candidateAbs) || !fs.statSync(candidateAbs).isDirectory()) {
      throw new ServiceError(
        `Unity WebGL build directory does not exist: ${trimmed}`,
        400,
        "WEBGL_BUILD_DIR_NOT_FOUND",
      );
    }

    const candidateReal = fs.realpathSync(candidateAbs);
    if (!this.isPathInsideDir(wsReal, candidateReal)) {
      throw new ServiceError(
        "WebGL build path escapes workspace directory via symlink",
        400,
        "INVALID_PATH",
      );
    }

    this.pluginService.setProjectPluginConfig(
      projectId,
      UNITY_GAME_PREVIEW_PLUGIN_ID,
      { webglBuildPath: trimmed },
    );
    return this.getUnityPreviewStatus(projectId);
  }

  /** 生成可真实运行 WASM 的标准 Unity WebGL 布局交互校验样本 */
  generateVerificationSample(
    projectId: string,
    body: GenerateUnitySampleBody = {},
  ): UnityPreviewStatusResponse {
    const project = this.projectService.requireProjectById(projectId);
    if (!this.pluginService.isPluginActive(UNITY_GAME_PREVIEW_PLUGIN_ID)) {
      throw new ServiceError(
        "Unity 游戏预览插件未启用，请先在设置中心插件 Store 启用",
        403,
        "PLUGIN_DISABLED",
      );
    }

    const title = (body.title || project.name || "Unity WebGL Preview").trim();
    const storageRoot = this.resolveProjectPreviewStorageRoot(projectId);
    const sampleDir = path.join(storageRoot, "sample-webgl");
    const buildDir = path.join(sampleDir, "Build");
    const templateDir = path.join(sampleDir, "TemplateData");

    fs.mkdirSync(buildDir, { recursive: true });
    fs.mkdirSync(templateDir, { recursive: true });

    const wasmBytes = buildUnitySampleWasmBytes();
    fs.writeFileSync(path.join(buildDir, "GameStudioSample.wasm"), wasmBytes);

    const dataPayload = {
      title,
      projectId,
      unityVersion: "6000.3.22f1",
      scene: "Assets/Scenes/Main.unity",
      mode: "webgl-wasm-sample",
      generatedAt: new Date().toISOString(),
    };
    fs.writeFileSync(
      path.join(buildDir, "GameStudioSample.data"),
      `${JSON.stringify(dataPayload, null, 2)}\n`,
      "utf8",
    );

    const frameworkJs = `window.__gsUnityFrameworkStart = function(canvas, config, wasmExports, dataMeta, onProgress) {
  var ctx = canvas.getContext("2d");
  var wasmVersion = typeof wasmExports.getVersion === "function" ? wasmExports.getVersion() : 6000;
  var score = 0;
  var ticks = 0;
  var angle = 0;
  var lastTs = performance.now();
  var fps = 60;
  var pulses = [];
  var orb = { x: 0.66, y: 0.45, r: 16 };

  function resizeCanvas() {
    var rect = canvas.getBoundingClientRect();
    var w = Math.max(320, Math.round(rect.width || canvas.clientWidth || 640));
    var h = Math.max(240, Math.round(rect.height || canvas.clientHeight || 360));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
  }

  function emitTelemetry() {
    try {
      window.parent.postMessage({
        type: "gs-unity-preview:telemetry",
        projectId: config.productId || "",
        wasmVersion: wasmVersion,
        fps: fps,
        score: score,
        ticks: ticks,
        angle: angle,
        mode: "webgl-wasm",
        title: config.productName || "Unity"
      }, "*");
    } catch (_) {}
  }

  function collectOrb(delta) {
    score = wasmExports.stepScore(score, delta || 25);
    var w = canvas.width || 640;
    var h = canvas.height || 360;
    pulses.push({ x: orb.x * w, y: orb.y * h, radius: 14, alpha: 1 });
    var nextSeed = (ticks * 37 + score * 13) % 100;
    orb.x = 0.22 + (nextSeed / 100) * 0.56;
    orb.y = 0.26 + (((nextSeed * 7) % 100) / 100) * 0.48;
    emitTelemetry();
  }

  canvas.addEventListener("pointerdown", function() {
    collectOrb(25);
  });

  window.addEventListener("keydown", function(ev) {
    if (ev.code === "Space" || ev.code === "Enter") {
      ev.preventDefault();
      collectOrb(25);
    }
  });

  window.__gsGame = {
    getState: function() {
      return {
        phase: "playing",
        wasmVersion: wasmVersion,
        score: score,
        ticks: ticks,
        angle: angle,
        fps: fps,
        scene: (dataMeta && dataMeta.scene) || "Main.unity",
        errors: 0
      };
    },
    step: function(frames) {
      var count = Math.max(1, Number(frames) || 1);
      for (var i = 0; i < count; i++) {
        ticks += 1;
        angle = wasmExports.tickOrb(angle, 2);
      }
      return this.getState();
    },
    dispatchInput: function(action) {
      if (action === "collect" || action === "score" || action === "click") {
        collectOrb(25);
      }
      return this.getState();
    }
  };

  function drawFrame(now) {
    resizeCanvas();
    var dt = Math.max(1, now - lastTs);
    lastTs = now;
    fps = Math.round(0.85 * fps + 0.15 * Math.min(120, 1000 / dt));
    ticks += 1;
    angle = wasmExports.tickOrb(angle, 2);

    var w = canvas.width;
    var h = canvas.height;
    ctx.fillStyle = "#12161f";
    ctx.fillRect(0, 0, w, h);

    // Subtle ground grid
    ctx.strokeStyle = "rgba(148, 163, 184, 0.12)";
    ctx.lineWidth = 1;
    for (var gx = 0; gx < w; gx += 40) {
      ctx.beginPath();
      ctx.moveTo(gx, 0);
      ctx.lineTo(gx, h);
      ctx.stroke();
    }
    for (var gy = 0; gy < h; gy += 40) {
      ctx.beginPath();
      ctx.moveTo(0, gy);
      ctx.lineTo(w, gy);
      ctx.stroke();
    }

    // 3D wireframe cube projection
    var cx = w * 0.5;
    var cy = h * 0.52;
    var rad = (angle * Math.PI) / 180;
    var size = Math.min(w, h) * 0.19;
    var verts = [
      [-1,-1,-1],[1,-1,-1],[1,1,-1],[-1,1,-1],
      [-1,-1, 1],[1,-1, 1],[1,1, 1],[-1,1, 1]
    ].map(function(v) {
      var x = v[0], y = v[1], z = v[2];
      var x1 = x * Math.cos(rad) - z * Math.sin(rad);
      var z1 = x * Math.sin(rad) + z * Math.cos(rad);
      var y2 = y * Math.cos(rad * 0.5) - z1 * Math.sin(rad * 0.5);
      var z2 = y * Math.sin(rad * 0.5) + z1 * Math.cos(rad * 0.5);
      var scale = size / (2.6 - z2 * 0.45);
      return [cx + x1 * scale, cy + y2 * scale];
    });
    var edges = [
      [0,1],[1,2],[2,3],[3,0],
      [4,5],[5,6],[6,7],[7,4],
      [0,4],[1,5],[2,6],[3,7]
    ];
    ctx.strokeStyle = "#8ab4f8";
    ctx.lineWidth = 2;
    for (var e = 0; e < edges.length; e++) {
      var p1 = verts[edges[e][0]];
      var p2 = verts[edges[e][1]];
      ctx.beginPath();
      ctx.moveTo(p1[0], p1[1]);
      ctx.lineTo(p2[0], p2[1]);
      ctx.stroke();
    }

    // Interactive energy orb
    var ox = orb.x * w;
    var oy = orb.y * h;
    ctx.fillStyle = "#34d399";
    ctx.beginPath();
    ctx.arc(ox, oy, 11 + Math.sin(ticks * 0.08) * 2, 0, Math.PI * 2);
    ctx.fill();

    // Pulses
    for (var pi = pulses.length - 1; pi >= 0; pi--) {
      var pulse = pulses[pi];
      pulse.radius += 2.2;
      pulse.alpha -= 0.04;
      if (pulse.alpha <= 0) {
        pulses.splice(pi, 1);
      } else {
        ctx.strokeStyle = "rgba(52, 211, 153," + pulse.alpha.toFixed(2) + ")";
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(pulse.x, pulse.y, pulse.radius, 0, Math.PI * 2);
        ctx.stroke();
      }
    }

    // HUD
    ctx.fillStyle = "rgba(15, 19, 28, 0.78)";
    ctx.fillRect(14, 14, 270, 56);
    ctx.strokeStyle = "rgba(148, 163, 184, 0.28)";
    ctx.strokeRect(14, 14, 270, 56);
    ctx.fillStyle = "#f8fafc";
    ctx.font = "600 12px ui-monospace, SFMono-Regular, Menlo, monospace";
    ctx.fillText("UNITY WEBGL · WASM v" + wasmVersion, 24, 34);
    ctx.fillStyle = "#cbd5e1";
    ctx.font = "11px ui-monospace, SFMono-Regular, Menlo, monospace";
    ctx.fillText("SCORE " + score + "  |  FPS " + fps + "  |  ROT " + angle + "°", 24, 54);

    ctx.fillStyle = "rgba(226, 232, 240, 0.72)";
    ctx.font = "12px system-ui, -apple-system, sans-serif";
    ctx.fillText("点击画布或按 Space 触发 WASM 逻辑步进 (+25)", 16, h - 18);

    if (ticks % 24 === 0) {
      emitTelemetry();
    }
    requestAnimationFrame(drawFrame);
  }

  if (typeof onProgress === "function") {
    onProgress(1);
  }
  emitTelemetry();
  requestAnimationFrame(drawFrame);
  return {
    SetFullscreen: function() {
      if (canvas.requestFullscreen) {
        canvas.requestFullscreen().catch(function() {});
      }
    },
    Quit: function() {
      return Promise.resolve();
    }
  };
};
`;
    fs.writeFileSync(
      path.join(buildDir, "GameStudioSample.framework.js"),
      frameworkJs,
      "utf8",
    );

    const loaderJs = `function createUnityInstance(canvas, config, onProgress) {
  if (typeof onProgress === "function") onProgress(0.2);
  return Promise.all([
    fetch(config.codeUrl).then(function(res) {
      if (!res.ok) throw new Error("Failed to load WASM: " + res.status);
      return res.arrayBuffer();
    }),
    fetch(config.dataUrl).then(function(res) {
      if (!res.ok) throw new Error("Failed to load data: " + res.status);
      return res.json();
    }),
    new Promise(function(resolve, reject) {
      if (typeof window.__gsUnityFrameworkStart === "function") {
        resolve();
        return;
      }
      var s = document.createElement("script");
      s.src = config.frameworkUrl;
      s.onload = function() { resolve(); };
      s.onerror = function() { reject(new Error("Failed to load framework script")); };
      document.body.appendChild(s);
    })
  ]).then(function(results) {
    if (typeof onProgress === "function") onProgress(0.75);
    var wasmBuf = results[0];
    var dataMeta = results[1];
    return WebAssembly.instantiate(wasmBuf, {}).then(function(mod) {
      return window.__gsUnityFrameworkStart(
        canvas,
        config,
        mod.instance.exports,
        dataMeta,
        onProgress
      );
    });
  });
}
window.createUnityInstance = createUnityInstance;
`;
    fs.writeFileSync(
      path.join(buildDir, "GameStudioSample.loader.js"),
      loaderJs,
      "utf8",
    );

    const styleCss = `html, body {
  margin: 0;
  padding: 0;
  width: 100%;
  height: 100%;
  overflow: hidden;
  background: #12161f;
  color: #e2e8f0;
  font-family: system-ui, -apple-system, sans-serif;
}
#unity-container {
  position: relative;
  width: 100%;
  height: 100%;
}
#unity-canvas {
  width: 100%;
  height: 100%;
  display: block;
  cursor: pointer;
}
#unity-loading-bar {
  position: absolute;
  left: 50%;
  top: 50%;
  transform: translate(-50%, -50%);
  width: 220px;
  background: rgba(15, 23, 42, 0.9);
  border: 1px solid rgba(148, 163, 184, 0.3);
  border-radius: 8px;
  padding: 10px 12px;
  font-size: 12px;
}
#unity-progress-bar-empty {
  height: 6px;
  border-radius: 999px;
  background: rgba(148, 163, 184, 0.2);
  margin-top: 8px;
  overflow: hidden;
}
#unity-progress-bar-full {
  width: 0%;
  height: 100%;
  background: #34d399;
}
`;
    fs.writeFileSync(path.join(templateDir, "style.css"), styleCss, "utf8");

    const indexHtml = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(title)} · Unity WebGL</title>
  <link rel="stylesheet" href="TemplateData/style.css" />
</head>
<body>
  <div id="unity-container">
    <canvas id="unity-canvas" tabindex="-1"></canvas>
    <div id="unity-loading-bar">
      <div>正在加载 Unity WebGL / WASM…</div>
      <div id="unity-progress-bar-empty"><div id="unity-progress-bar-full"></div></div>
    </div>
  </div>
  <script src="Build/GameStudioSample.loader.js"></script>
  <script>
    (function() {
      var canvas = document.getElementById("unity-canvas");
      var loadingBar = document.getElementById("unity-loading-bar");
      var progressFull = document.getElementById("unity-progress-bar-full");
      createUnityInstance(canvas, {
        dataUrl: "Build/GameStudioSample.data",
        frameworkUrl: "Build/GameStudioSample.framework.js",
        codeUrl: "Build/GameStudioSample.wasm",
        streamingAssetsUrl: "StreamingAssets",
        companyName: "GameStudio",
        productName: ${JSON.stringify(title)},
        productId: ${JSON.stringify(projectId)},
        productVersion: "1.0.0"
      }, function(progress) {
        progressFull.style.width = Math.round(progress * 100) + "%";
      }).then(function() {
        loadingBar.style.display = "none";
      }).catch(function(err) {
        loadingBar.textContent = "Unity WebGL 启动失败: " + (err && err.message ? err.message : String(err));
      });
    })();
  </script>
</body>
</html>
`;
    fs.writeFileSync(path.join(sampleDir, "index.html"), indexHtml, "utf8");

    return this.getUnityPreviewStatus(projectId);
  }

  /** 启动本机 Unity Editor 无头 WebGL 构建（仅当检测到 WebGL Build Support 时可用） */
  startHeadlessWebGLBuild(
    projectId: string,
    input: TriggerUnityWebGLBuildBody,
  ): UnityPreviewBuildJob {
    this.projectService.requireProjectById(projectId);
    if (!this.pluginService.isPluginActive(UNITY_GAME_PREVIEW_PLUGIN_ID)) {
      throw new ServiceError(
        "Unity 游戏预览插件未启用",
        403,
        "PLUGIN_DISABLED",
      );
    }

    const existingJob = this.buildJobs.get(projectId);
    if (existingJob?.status === "building") {
      throw new ServiceError(
        "Unity WebGL build is already running for this project",
        409,
        "UNITY_BUILD_IN_PROGRESS",
      );
    }

    const inspection = this.inspectUnityProject(projectId);
    const targetUnityDir =
      inspection.unityProjectPath ?? inspection.workspacePath;
    if (!inspection.isUnityProject || !targetUnityDir) {
      throw new ServiceError(
        "当前项目尚未绑定有效的本地 Unity 工程目录",
        400,
        "NOT_A_UNITY_PROJECT",
      );
    }
    this.assertUnityEditorWorkspaceSafe(projectId, targetUnityDir, {
      operation: "both",
    });

    const plugin = this.pluginService.getPlugin(UNITY_GAME_PREVIEW_PLUGIN_ID);
    const configuredEditor =
      input.editorPath?.trim() ||
      (typeof plugin?.config?.unityEditorPath === "string"
        ? plugin.config.unityEditorPath.trim()
        : undefined);
    const editors = this.discoverUnityEditors(configuredEditor);
    const selectedEditor =
      editors.find((e) => e.hasWebGLSupport) ?? editors[0] ?? null;

    if (!selectedEditor) {
      throw new ServiceError(
        "未检测到本机 Unity Editor，请在插件配置中指定路径或安装 Unity Hub",
        400,
        "UNITY_EDITOR_NOT_FOUND",
      );
    }
    if (!selectedEditor.hasWebGLSupport) {
      throw new ServiceError(
        `Unity ${selectedEditor.version} 缺少 WebGL Build Support 模块，请安装后重试或直接绑定已有 WebGL 构建目录`,
        400,
        "UNITY_WEBGL_SUPPORT_MISSING",
      );
    }

    const storageRoot = this.resolveProjectPreviewStorageRoot(projectId);
    ensureUnityLiveBridgeInstalled(targetUnityDir, inspection.workspacePath, {
      stageDir: path.join(storageRoot, "upm", UNITY_UPM_PACKAGE_NAME),
    });
    const outputDir = path.join(storageRoot, "managed-webgl");
    fs.mkdirSync(outputDir, { recursive: true });

    const job: UnityPreviewBuildJob = {
      status: "building",
      startedAt: Date.now(),
      finishedAt: null,
      exitCode: null,
      error: null,
      logTail: [`Starting Unity ${selectedEditor.version} WebGL build -> ${outputDir}`],
      editorVersion: selectedEditor.version,
      outputDir,
    };
    this.buildJobs.set(projectId, job);

    const args = [
      "-batchmode",
      "-quit",
      "-nographics",
      "-projectPath",
      targetUnityDir,
      "-buildTarget",
      "WebGL",
      "-executeMethod",
      "GameStudio.Preview.WebGLBuilder.BuildForPreview",
      "-gsOutputPath",
      outputDir,
      ...(input.developmentBuild ? ["-gsDevelopmentBuild"] : []),
      "-logFile",
      "-",
    ];

    const child = spawn(selectedEditor.editorPath, args, {
      cwd: targetUnityDir,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });
    this.runningProcesses.set(projectId, child);

    const appendLog = (chunk: Buffer | string) => {
      const lines = chunk
        .toString()
        .split(/\r?\n/)
        .map((l) => l.trimEnd())
        .filter(Boolean);
      if (lines.length === 0) return;
      job.logTail = [...job.logTail, ...lines].slice(-40);
    };

    child.stdout?.on("data", appendLog);
    child.stderr?.on("data", appendLog);

    child.once("error", (err) => {
      this.runningProcesses.delete(projectId);
      job.status = "failed";
      job.finishedAt = Date.now();
      job.error = err.message;
      job.logTail = [...job.logTail, `Process error: ${err.message}`].slice(-40);
    });

    child.once("close", (code) => {
      this.runningProcesses.delete(projectId);
      job.finishedAt = Date.now();
      job.exitCode = code ?? -1;
      if (code === 0 && isWebGLBuildDirectory(outputDir)) {
        job.status = "succeeded";
        job.error = null;
      } else {
        job.status = "failed";
        job.error =
          code === 0
            ? "Unity exited with 0 but WebGL output directory is missing index.html"
            : `Unity WebGL build exited with code ${code ?? -1}`;
      }
    });

    return job;
  }

  /** 为自定义扩展的游戏预览插件解析可服务的静态构建目录 */
  resolveCustomPluginServableDir(
    projectId: string,
    pluginId: string,
  ): { buildDir: string | null; searchedSubdirs: string[] } {
    const plugin = this.pluginService.requirePlugin(pluginId);
    const workspacePath = this.resolveWorkspaceRoot(projectId);
    const projectConfig = this.pluginService.getProjectPluginConfig(
      projectId,
      pluginId,
    );
    const customPath =
      typeof projectConfig.buildPath === "string"
        ? projectConfig.buildPath.trim()
        : "";
    const searchedSubdirs = [
      ...(customPath ? [customPath] : []),
      ...plugin.manifest.previewSubdirs,
    ];

    if (!workspacePath || !fs.existsSync(workspacePath)) {
      return { buildDir: null, searchedSubdirs };
    }
    const wsReal = fs.realpathSync(workspacePath);
    for (const subdir of searchedSubdirs) {
      const candidate = path.isAbsolute(subdir)
        ? path.resolve(subdir)
        : path.resolve(wsReal, subdir);
      if (!this.isPathInsideDir(wsReal, candidate)) {
        continue;
      }
      try {
        if (
          fs.existsSync(candidate) &&
          fs.statSync(candidate).isDirectory() &&
          fs.existsSync(path.join(candidate, "index.html"))
        ) {
          const candidateReal = fs.realpathSync(candidate);
          if (!this.isPathInsideDir(wsReal, candidateReal)) {
            continue;
          }
          return { buildDir: candidateReal, searchedSubdirs };
        }
      } catch {
        // ignore invalid dir
      }
    }

    return { buildDir: null, searchedSubdirs };
  }

  getCustomPluginPreviewStatus(
    projectId: string,
    pluginId: string,
  ): CustomPluginPreviewStatusResponse {
    this.projectService.requireProjectById(projectId);
    const plugin = this.pluginService.requirePlugin(pluginId);
    const { buildDir, searchedSubdirs } = this.resolveCustomPluginServableDir(
      projectId,
      pluginId,
    );
    const available = Boolean(buildDir);
    return {
      projectId,
      pluginId,
      pluginInstalled: plugin.installed,
      pluginEnabled: plugin.installed && plugin.enabled,
      available,
      buildDir,
      entryFile: available ? "index.html" : null,
      previewUrl: available
        ? `/sandbox/projects/${encodeURIComponent(projectId)}/plugins/${encodeURIComponent(pluginId)}/preview/`
        : null,
      searchedSubdirs,
    };
  }

  close(): void {
    for (const child of this.runningProcesses.values()) {
      try {
        child.kill("SIGTERM");
      } catch {
        // ignore
      }
      const killTimer = setTimeout(() => {
        if (child.exitCode === null && child.signalCode === null) {
          try {
            child.kill("SIGKILL");
          } catch {
            // ignore
          }
        }
      }, 1_500);
      killTimer.unref?.();
      child.once("close", () => clearTimeout(killTimer));
    }
    this.runningProcesses.clear();
  }
}

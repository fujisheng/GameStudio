import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const UNITY_UPM_PACKAGE_NAME = "com.gamestudio.live-preview";
export const UNITY_UPM_PACKAGE_VERSION = "0.9.2";
export const LEGACY_UNITY_BRIDGE_DIR_NAME = "GameStudioPreviewBridge";
export const UNITY_BRIDGE_DIR_NAME = LEGACY_UNITY_BRIDGE_DIR_NAME;

const MODULE_DIR = path.dirname(fileURLToPath(import.meta.url));
const UPM_BACKUP_FILENAME = "upm-manifest-backup.json";

const isPathInsideDir = (rootReal: string, candidate: string): boolean => {
  const rel = path.relative(rootReal, candidate);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
};
const deterministicUnityGuid = (seed: string): string =>
  crypto.createHash("sha256").update(seed).digest("hex").slice(0, 32);
const defaultBackupPath = (unityReal: string): string => path.join(unityReal, ".gamestudio", UPM_BACKUP_FILENAME);
const defaultStageDir = (unityReal: string): string => path.join(unityReal, ".gamestudio", "upm", UNITY_UPM_PACKAGE_NAME);

function resolveGitInfoExcludePath(repoRoot: string): string | null {
  try {
    const dotGit = path.join(repoRoot, ".git");
    if (!fs.existsSync(dotGit)) return null;
    const st = fs.statSync(dotGit);
    if (st.isDirectory()) return path.join(dotGit, "info", "exclude");
    if (!st.isFile()) return null;
    const m = /^gitdir:\s*(.+)$/im.exec(fs.readFileSync(dotGit, "utf8"));
    if (!m?.[1]) return null;
    const gitDir = path.resolve(repoRoot, m[1].trim());
    const commonDirFile = path.join(gitDir, "commondir");
    return fs.existsSync(commonDirFile)
      ? path.join(path.resolve(gitDir, fs.readFileSync(commonDirFile, "utf8").trim()), "info", "exclude")
      : path.join(gitDir, "info", "exclude");
  } catch { return null; }
}

function appendUniqueGitExcludes(repoRoot: string, patterns: string[]): void {
  const excludePath = resolveGitInfoExcludePath(repoRoot);
  if (!excludePath) return;
  try {
    fs.mkdirSync(path.dirname(excludePath), { recursive: true });
    const existing = fs.existsSync(excludePath) ? fs.readFileSync(excludePath, "utf8") : "";
    const lines = new Set(existing.split(/\r?\n/).map((line) => line.trim()));
    const toAppend = patterns.filter((p) => !lines.has(p));
    if (toAppend.length === 0) return;
    fs.appendFileSync(excludePath, `${existing && !existing.endsWith("\n") ? "\n" : ""}${toAppend.join("\n")}\n`, "utf8");
  } catch { /* non-fatal if git info dir is read-only */ }
}

function computePathSha256(targetPath: string, filter?: (rel: string) => boolean): string {
  const hash = crypto.createHash("sha256");
  if (fs.statSync(targetPath).isFile()) {
    hash.update("F:"); hash.update(fs.readFileSync(targetPath)); return hash.digest("hex");
  }
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const full = path.join(dir, entry.name);
      const rel = path.relative(targetPath, full).split(path.sep).join("/");
      if (entry.isDirectory()) { if (!filter) hash.update(`D:${rel}\n`); walk(full); }
      else if (entry.isFile() && (!filter || filter(rel))) { hash.update(`F:${rel}:`); hash.update(fs.readFileSync(full)); hash.update("\n"); }
    }
  };
  walk(targetPath);
  return hash.digest("hex");
}

function writeFileIfChanged(filePath: string, content: string): boolean {
  if (fs.existsSync(filePath) && fs.readFileSync(filePath, "utf8") === content) return false;
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content, "utf8");
  return true;
}

function readJsonObj(filePath: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, "utf8")) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
  } catch { return {}; }
}

function syncDirectoryIncremental(srcDir: string, destDir: string, preservePluginBinaries = false): void {
  fs.mkdirSync(destDir, { recursive: true });
  const keep = new Set<string>();
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    keep.add(entry.name);
    const srcFull = path.join(srcDir, entry.name);
    const destFull = path.join(destDir, entry.name);
    if (entry.isDirectory()) {
      syncDirectoryIncremental(srcFull, destFull, preservePluginBinaries || entry.name === "Plugins");
    } else if (entry.isFile()) {
      const srcBuf = fs.readFileSync(srcFull);
      if (!fs.existsSync(destFull) || !fs.readFileSync(destFull).equals(srcBuf)) fs.writeFileSync(destFull, srcBuf);
    }
  }
  for (const entry of fs.readdirSync(destDir, { withFileTypes: true })) {
    if (keep.has(entry.name)) continue;
    if (preservePluginBinaries && /^GameStudioUnityBridge\.(bundle|dll)(\.meta)?$/.test(entry.name)) continue;
    fs.rmSync(path.join(destDir, entry.name), { recursive: true, force: true });
  }
}

const resolveDefaultNativePluginsRoot = (): string | null =>
  [path.resolve(MODULE_DIR, "../../native-plugins/unity-bridge"), path.resolve(MODULE_DIR, "../../../dist/native-plugins/unity-bridge")].find((d) => fs.existsSync(d)) ?? null;

export function resolveUnityUpmPackageRoot(customRoot?: string | null): string {
  const envRoot = process.env.GAMESTUDIO_UNITY_UPM_PACKAGE_DIR?.trim();
  const candidates = [
    ...(customRoot?.trim() ? [path.resolve(customRoot.trim())] : []),
    ...(envRoot ? [path.resolve(envRoot)] : []),
    path.resolve(MODULE_DIR, "../../../../../packages/unity-live-preview-upm"),
    path.resolve(MODULE_DIR, "../../../../packages/unity-live-preview-upm"),
    path.resolve(MODULE_DIR, "../../../../../server-runtime/packages/unity-live-preview-upm"),
  ];
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, "package.json"))) return fs.realpathSync(dir);
  }
  throw new Error(`Cannot locate UPM package '${UNITY_UPM_PACKAGE_NAME}'. Checked: ${candidates.join(", ")}`);
}

export const toUpmFileDependencyRef = (packageDir: string): string =>
  `file:${path.resolve(packageDir).split(path.sep).join("/")}`;

export function computeNativePluginSha256(pluginPath: string): string | null {
  try { return fs.existsSync(pluginPath) ? computePathSha256(pluginPath) : null; } catch { return null; }
}

export function computeUnityBridgeRuntimeSha256(upmPackageRoot?: string | null): string {
  const root = upmPackageRoot && fs.existsSync(path.join(upmPackageRoot, "package.json"))
    ? fs.realpathSync(upmPackageRoot) : resolveUnityUpmPackageRoot();
  return computePathSha256(root, (rel) => rel === "package.json" || rel.endsWith(".cs") || rel.endsWith(".asmdef"));
}

/** Generates an Editor-only Unity PluginImporter .meta so native binaries never ship in normal player builds. */
export function buildUnityNativePluginMeta(platform: "darwin" | "win32"): string {
  const isMac = platform === "darwin";
  const guid = deterministicUnityGuid(isMac ? "gamestudio-unity-bridge-macos" : "gamestudio-unity-bridge-win64");
  const cpu = isMac ? "AnyCPU" : "x86_64";
  const osName = isMac ? "OSX" : "Windows";
  const standaloneTarget = isMac ? "OSXUniversal" : "Win64";
  return `fileFormatVersion: 2
guid: ${guid}
${isMac ? "folderAsset: yes\n" : ""}PluginImporter:
  externalObjects: {}
  serializedVersion: 2
  iconMap: {}
  executionOrder: {}
  defineConstraints: []
  isPreloaded: 0
  isOverridable: 0
  isExplicitlyReferenced: 0
  validateReferences: 1
  platformData:
  - first:
      Any: 
    second:
      enabled: 0
      settings: {}
  - first:
      Editor: Editor
    second:
      enabled: 1
      settings:
        CPU: ${cpu}
        DefaultValueInitialized: true
        OS: ${osName}
  - first:
      Standalone: ${standaloneTarget}
    second:
      enabled: 0
      settings:
        CPU: ${cpu}
  userData: 
  assetBundleName: 
  assetBundleVariant: 
`;
}

/** Read-only inspection helper checking whether a Unity project includes com.unity.ugui. */
export function detectUnityProjectHasUgui(unityProjectPath: string): boolean {
  const readDeps = (p: string): Record<string, unknown> | null => {
    if (!fs.existsSync(p)) return null;
    const d = readJsonObj(p).dependencies;
    return d && typeof d === "object" && !Array.isArray(d) ? (d as Record<string, unknown>) : null;
  };
  const ugui = readDeps(path.join(unityProjectPath, "Packages", "manifest.json"))?.["com.unity.ugui"];
  if (typeof ugui === "string" && ugui.trim().length > 0) return true;
  if (readDeps(path.join(unityProjectPath, "Packages", "packages-lock.json"))?.["com.unity.ugui"]) return true;
  const cacheDir = path.join(unityProjectPath, "Library", "PackageCache");
  try {
    return fs.existsSync(cacheDir) && fs.statSync(cacheDir).isDirectory() &&
      fs.readdirSync(cacheDir).some((n) => n === "com.unity.ugui" || n.startsWith("com.unity.ugui@"));
  } catch { return false; }
}

interface UnityUpmManifestBackup {
  packageName: string;
  version: string;
  manifestExistedBefore: boolean;
  previousManifestRaw: string | null;
  managedStageDir: string | null;
  createdAt: number;
}

export interface EnsureUnityLiveBridgeOptions {
  upmPackageRoot?: string;
  nativePluginsRoot?: string;
  platform?: NodeJS.Platform;
  stageDir?: string;
  backupFilePath?: string;
}

export interface UnityUpmPackageStatus {
  packageName: string;
  installed: boolean;
  manifestPath: string;
  fileRef: string | null;
  packagePath: string | null;
  packageExists: boolean;
  version: string | null;
  backupPath: string;
  hasBackup: boolean;
}

export interface InstalledUnityUpmPackage {
  packageName: string;
  version: string;
  packageDir: string;
  manifestPath: string;
  backupPath: string;
  fileRef: string;
  staged: boolean;
  nativePluginPath: string | null;
  nativePluginMetaPath: string | null;
  nativePluginUpdated: boolean;
  uguiAvailable: boolean;
}

export type InstalledUnityLiveBridge = InstalledUnityUpmPackage & { bridgeDir: string };
export interface UninstallUnityUpmResult { removed: boolean; manifestPath: string; removedStageDir: string | null }
export interface RollbackUnityUpmResult { restored: boolean; manifestPath: string; removedStageDir: string | null }
export interface CleanupLegacyAssetsBridgeResult { removedPaths: string[]; skippedPaths: string[] }

function readBackup(backupPath: string): UnityUpmManifestBackup | null {
  if (!fs.existsSync(backupPath)) return null;
  const raw = readJsonObj(backupPath);
  return typeof raw.packageName === "string" ? (raw as unknown as UnityUpmManifestBackup) : null;
}

function getManifestDeps(obj: Record<string, unknown>): Record<string, unknown> {
  return obj.dependencies && typeof obj.dependencies === "object" && !Array.isArray(obj.dependencies)
    ? { ...(obj.dependencies as Record<string, unknown>) } : {};
}

export function inspectUnityLivePreviewUpmStatus(unityProjectPath: string, backupFilePath?: string): UnityUpmPackageStatus {
  const unityReal = fs.realpathSync(unityProjectPath);
  const manifestPath = path.join(unityReal, "Packages", "manifest.json");
  const backupPath = backupFilePath ? path.resolve(backupFilePath) : defaultBackupPath(unityReal);
  const rawRef = fs.existsSync(manifestPath) ? getManifestDeps(readJsonObj(manifestPath))[UNITY_UPM_PACKAGE_NAME] : null;
  const fileRef = typeof rawRef === "string" && rawRef.trim() ? rawRef.trim() : null;
  const packagePath = fileRef?.startsWith("file:") ? path.resolve(path.dirname(manifestPath), fileRef.slice(5)) : null;
  const pkgJsonPath = packagePath ? path.join(packagePath, "package.json") : null;
  const packageExists = Boolean(pkgJsonPath && fs.existsSync(pkgJsonPath));
  const rawVer = packageExists && pkgJsonPath ? readJsonObj(pkgJsonPath).version : null;
  return { packageName: UNITY_UPM_PACKAGE_NAME, installed: Boolean(fileRef), manifestPath, fileRef, packagePath, packageExists, version: typeof rawVer === "string" ? rawVer : null, backupPath, hasBackup: fs.existsSync(backupPath) };
}

/** Mounts the standalone local UPM package into `<unityProject>/Packages/manifest.json` via `"file:<path>"`. Never writes under `Assets/`. */
export function installUnityLivePreviewUpmPackage(
  unityProjectPath: string,
  workspaceRoot?: string | null,
  options?: EnsureUnityLiveBridgeOptions,
): InstalledUnityUpmPackage {
  const unityReal = fs.realpathSync(unityProjectPath);
  const sourcePkgRoot = resolveUnityUpmPackageRoot(options?.upmPackageRoot);
  const manifestPath = path.join(unityReal, "Packages", "manifest.json");
  const backupPath = options?.backupFilePath ? path.resolve(options.backupFilePath) : defaultBackupPath(unityReal);
  const targetPlatform = options?.platform ?? process.platform;
  const pluginsRoot = options?.nativePluginsRoot ?? resolveDefaultNativePluginsRoot();
  const isWinOrMac = targetPlatform === "darwin" || targetPlatform === "win32";
  const srcPlugin = pluginsRoot && isWinOrMac
    ? path.join(pluginsRoot, targetPlatform === "darwin" ? "macos" : "windows", targetPlatform === "darwin" ? "GameStudioUnityBridge.bundle" : "GameStudioUnityBridge.dll")
    : null;
  const hasNativePlugin = Boolean(srcPlugin && fs.existsSync(srcPlugin));
  const staged = Boolean(options?.stageDir || hasNativePlugin);
  const packageDir = staged ? path.resolve(options?.stageDir ?? defaultStageDir(unityReal)) : sourcePkgRoot;
  let nativePluginPath: string | null = null;
  let nativePluginMetaPath: string | null = null;
  let nativePluginUpdated = false;

  if (staged) {
    syncDirectoryIncremental(sourcePkgRoot, packageDir);
    if (srcPlugin && hasNativePlugin && isWinOrMac) {
      const destDir = path.join(packageDir, "Plugins", targetPlatform === "darwin" ? "macOS" : "x86_64");
      const destPath = path.join(destDir, targetPlatform === "darwin" ? "GameStudioUnityBridge.bundle" : "GameStudioUnityBridge.dll");
      fs.mkdirSync(destDir, { recursive: true });
      if (computePathSha256(srcPlugin) !== (fs.existsSync(destPath) ? computePathSha256(destPath) : null)) {
        fs.rmSync(destPath, { recursive: true, force: true });
        fs.cpSync(srcPlugin, destPath, { recursive: true, dereference: true });
        nativePluginUpdated = true;
      }
      nativePluginPath = destPath;
      nativePluginMetaPath = `${destPath}.meta`;
      writeFileIfChanged(nativePluginMetaPath, buildUnityNativePluginMeta(targetPlatform));
    }
  }

  const manifestExistedBefore = fs.existsSync(manifestPath);
  const previousManifestRaw = manifestExistedBefore ? fs.readFileSync(manifestPath, "utf8") : null;
  if (!fs.existsSync(backupPath)) {
    const backup: UnityUpmManifestBackup = { packageName: UNITY_UPM_PACKAGE_NAME, version: UNITY_UPM_PACKAGE_VERSION, manifestExistedBefore, previousManifestRaw, managedStageDir: staged ? packageDir : null, createdAt: Date.now() };
    writeFileIfChanged(backupPath, `${JSON.stringify(backup, null, 2)}\n`);
  }

  const manifestObj = manifestExistedBefore ? readJsonObj(manifestPath) : {};
  const deps = getManifestDeps(manifestObj);
  const fileRef = toUpmFileDependencyRef(packageDir);
  deps[UNITY_UPM_PACKAGE_NAME] = fileRef;
  manifestObj.dependencies = deps;
  writeFileIfChanged(manifestPath, `${JSON.stringify(manifestObj, null, 2)}\n`);

  const gitRoots = new Set<string>([unityReal, ...(workspaceRoot && fs.existsSync(workspaceRoot) ? [fs.realpathSync(workspaceRoot)] : [])]);
  for (const gitRoot of gitRoots) {
    const relGs = path.relative(gitRoot, path.join(unityReal, ".gamestudio")).split(path.sep).join("/");
    if (!relGs.startsWith("..")) appendUniqueGitExcludes(gitRoot, [`${relGs}/`]);
  }

  return { packageName: UNITY_UPM_PACKAGE_NAME, version: UNITY_UPM_PACKAGE_VERSION, packageDir, manifestPath, backupPath, fileRef, staged, nativePluginPath, nativePluginMetaPath, nativePluginUpdated, uguiAvailable: detectUnityProjectHasUgui(unityReal) };
}

export const updateUnityLivePreviewUpmPackage = (unityProjectPath: string, options?: EnsureUnityLiveBridgeOptions): InstalledUnityUpmPackage =>
  installUnityLivePreviewUpmPackage(unityProjectPath, null, options);

export function uninstallUnityLivePreviewUpmPackage(
  unityProjectPath: string,
  options?: { backupFilePath?: string; removeManagedStageDir?: boolean },
): UninstallUnityUpmResult {
  const unityReal = fs.realpathSync(unityProjectPath);
  const manifestPath = path.join(unityReal, "Packages", "manifest.json");
  const backupPath = options?.backupFilePath ? path.resolve(options.backupFilePath) : defaultBackupPath(unityReal);
  const backup = readBackup(backupPath);
  let removed = false;
  if (fs.existsSync(manifestPath)) {
    const parsed = readJsonObj(manifestPath);
    const deps = getManifestDeps(parsed);
    if (UNITY_UPM_PACKAGE_NAME in deps) {
      delete deps[UNITY_UPM_PACKAGE_NAME];
      removed = true;
      parsed.dependencies = deps;
      if (backup && !backup.manifestExistedBefore && Object.keys(parsed).length === 1 && Object.keys(deps).length === 0) {
        fs.rmSync(manifestPath, { force: true });
      } else {
        fs.writeFileSync(manifestPath, `${JSON.stringify(parsed, null, 2)}\n`, "utf8");
      }
    }
  }
  const removedStageDir = options?.removeManagedStageDir !== false && backup?.managedStageDir && fs.existsSync(backup.managedStageDir)
    ? (fs.rmSync(backup.managedStageDir, { recursive: true, force: true }), backup.managedStageDir) : null;
  if (fs.existsSync(backupPath)) fs.rmSync(backupPath, { force: true });
  return { removed, manifestPath, removedStageDir };
}

export function rollbackUnityLivePreviewUpmPackage(
  unityProjectPath: string,
  options?: { backupFilePath?: string },
): RollbackUnityUpmResult {
  const unityReal = fs.realpathSync(unityProjectPath);
  const manifestPath = path.join(unityReal, "Packages", "manifest.json");
  const backupPath = options?.backupFilePath ? path.resolve(options.backupFilePath) : defaultBackupPath(unityReal);
  const backup = readBackup(backupPath);
  if (!backup) return { restored: false, manifestPath, removedStageDir: null };
  if (backup.manifestExistedBefore && backup.previousManifestRaw !== null) {
    fs.mkdirSync(path.dirname(manifestPath), { recursive: true });
    fs.writeFileSync(manifestPath, backup.previousManifestRaw, "utf8");
  } else if (!backup.manifestExistedBefore && fs.existsSync(manifestPath)) {
    fs.rmSync(manifestPath, { force: true });
  }
  const removedStageDir = backup.managedStageDir && fs.existsSync(backup.managedStageDir)
    ? (fs.rmSync(backup.managedStageDir, { recursive: true, force: true }), backup.managedStageDir) : null;
  fs.rmSync(backupPath, { force: true });
  return { restored: true, manifestPath, removedStageDir };
}

export const ensureUnityLiveBridgeInstalled = (
  unityProjectPath: string,
  workspaceRoot?: string | null,
  options?: EnsureUnityLiveBridgeOptions,
): InstalledUnityLiveBridge => {
  const installed = installUnityLivePreviewUpmPackage(unityProjectPath, workspaceRoot, options);
  return { ...installed, bridgeDir: installed.packageDir };
};

/** Safely removes historical GameStudio-injected files under Assets/ without touching user code. */
export function cleanupLegacyAssetsBridge(unityProjectPath: string): CleanupLegacyAssetsBridgeResult {
  const unityReal = fs.realpathSync(unityProjectPath);
  const assetsDir = path.join(unityReal, "Assets");
  const removedPaths: string[] = [];
  const skippedPaths: string[] = [];
  if (!fs.existsSync(assetsDir)) return { removedPaths, skippedPaths };
  const assetsReal = fs.realpathSync(assetsDir);

  const safeRemove = (targetPath: string, requireSignature?: RegExp): boolean => {
    if (!fs.existsSync(targetPath)) return false;
    const lst = fs.lstatSync(targetPath);
    if (lst.isSymbolicLink()) return skippedPaths.push(targetPath), false;
    const targetReal = fs.realpathSync(targetPath);
    if (!isPathInsideDir(assetsReal, targetReal)) return skippedPaths.push(targetPath), false;
    if (requireSignature && lst.isFile() && !requireSignature.test(fs.readFileSync(targetReal, "utf8"))) {
      return skippedPaths.push(targetPath), false;
    }
    fs.rmSync(targetReal, { recursive: true, force: true });
    removedPaths.push(targetPath);
    return true;
  };

  const legacyDir = path.join(assetsReal, LEGACY_UNITY_BRIDGE_DIR_NAME);
  if (fs.existsSync(legacyDir)) {
    const knownItems = [
      "GameStudioLiveBridge.cs",
      "Editor/GameStudioEditorLiveBridge.cs",
      "Editor/GameStudioStandaloneBuilder.cs",
      "Plugins/macOS/GameStudioUnityBridge.bundle",
      "Plugins/x86_64/GameStudioUnityBridge.dll",
    ];
    for (const rel of knownItems) {
      const target = path.join(legacyDir, rel);
      const isCode = rel.endsWith(".cs");
      if (safeRemove(target, isCode ? /GameStudio/ : undefined)) safeRemove(`${target}.meta`);
    }
    for (const sub of ["Plugins/macOS", "Plugins/x86_64", "Plugins", "Editor", ""]) {
      const dir = sub ? path.join(legacyDir, sub) : legacyDir;
      if (!fs.existsSync(dir)) continue;
      if (fs.readdirSync(dir).length === 0) {
        safeRemove(dir);
        safeRemove(`${dir}.meta`);
      } else {
        skippedPaths.push(dir);
      }
    }
  }
  const legacyWebgl = path.join(assetsReal, "Editor", "GameStudioWebGLBuilder.cs");
  if (safeRemove(legacyWebgl, /namespace\s+GameStudio\.Preview[\s\S]*class\s+WebGLBuilder/)) safeRemove(`${legacyWebgl}.meta`);
  return { removedPaths, skippedPaths };
}

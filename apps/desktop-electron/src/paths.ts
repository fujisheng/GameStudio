import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  DEFAULT_PORT,
  ENV_USE_LEGACY_EXTERNAL_DATA_DIR,
  ENV_USE_LEGACY_EXTERNAL_ROOT,
  LEGACY_LOCAL_DATA_DIR,
  LEGACY_LOCAL_STUDIO_ROOT,
} from "./contracts.js";

export type SemverTuple = readonly [number, number, number];

export interface ResolvedServerRoot {
  root: string;
  source: "env" | "cwd" | "bundled" | "exe_ancestor" | "legacy";
}

export interface IgnoredEnvOverridesInfo {
  ignoredRootEnv: boolean;
  ignoredNodeBinEnv: boolean;
  warnings: string[];
}

export interface BundledRuntimeFingerprint {
  serverVersion: string | null;
  webBuildId: string | null;
  webBuiltAtMs: number | null;
}

export interface PreparedServerLaunchPaths {
  root: string;
  nodeBin: string;
  entryJs: string;
  webDist: string;
  dataDir: string;
}

const WINDOWS_RESERVED_DEVICE_NAMES = new Set([
  "CON",
  "PRN",
  "AUX",
  "NUL",
  "COM1",
  "COM2",
  "COM3",
  "COM4",
  "COM5",
  "COM6",
  "COM7",
  "COM8",
  "COM9",
  "LPT1",
  "LPT2",
  "LPT3",
  "LPT4",
  "LPT5",
  "LPT6",
  "LPT7",
  "LPT8",
  "LPT9",
]);

function isWindowsReservedDeviceName(seg: string): boolean {
  const stem = seg.split(".")[0] ?? seg;
  return WINDOWS_RESERVED_DEVICE_NAMES.has(stem.toUpperCase());
}

/**
 * Strip Windows verbatim/extended-length path prefixes (`\\?\C:\...` -> `C:\...`,
 * `\\?\UNC\server\share\...` -> `\\server\share\...`) to avoid Node realpath/EISDIR failures.
 */
export function stripWindowsVerbatimPrefix(raw: string): string {
  const isUncVerbatim =
    raw.length >= 9 &&
    raw.startsWith("\\\\?\\") &&
    raw.slice(4, 7).toUpperCase() === "UNC" &&
    (raw[7] === "\\" || raw[7] === "/");
  const isDriveVerbatim =
    raw.length >= 7 &&
    raw.startsWith("\\\\?\\") &&
    /^[A-Za-z]$/.test(raw[4] ?? "") &&
    raw[5] === ":" &&
    (raw[6] === "\\" || raw[6] === "/");

  if (!isUncVerbatim && !isDriveVerbatim) {
    return raw;
  }

  const candidate = isUncVerbatim
    ? `\\\\${raw.slice(8).replace(/\//g, "\\")}`
    : raw.slice(4).replace(/\//g, "\\");

  if (candidate.length >= 248) {
    return raw;
  }

  const segments = candidate.split("\\").filter((s) => s.length > 0);
  for (let idx = 0; idx < segments.length; idx += 1) {
    const seg = segments[idx]!;
    if (idx === 0 && /^[A-Za-z]:$/.test(seg)) {
      continue;
    }
    if (
      seg === "." ||
      seg === ".." ||
      seg.endsWith(".") ||
      seg.endsWith(" ") ||
      isWindowsReservedDeviceName(seg)
    ) {
      return raw;
    }
  }
  return candidate;
}

export function normalizeWindowsVerbatimPath(rawPath: string): string {
  return stripWindowsVerbatimPrefix(rawPath);
}

export function parseNodeSemver(raw: string | null | undefined): SemverTuple | null {
  if (!raw) return null;
  const trimmed = String(raw).trim().replace(/^[vV]/, "");
  if (!trimmed) return null;
  const core = trimmed.split(/[-+]/)[0] ?? "";
  const parts = core.split(".");
  if (!parts[0] || !/^\d+$/.test(parts[0])) return null;
  const major = Number.parseInt(parts[0], 10);
  const minor =
    parts[1] && /^\d+$/.test(parts[1]) ? Number.parseInt(parts[1], 10) : 0;
  const patch =
    parts[2] && /^\d+$/.test(parts[2]) ? Number.parseInt(parts[2], 10) : 0;
  return [major, minor, patch];
}

export function compareSemverTuples(a: SemverTuple, b: SemverTuple): number {
  for (let i = 0; i < 3; i += 1) {
    if (a[i] !== b[i]) {
      return a[i]! > b[i]! ? 1 : -1;
    }
  }
  return 0;
}

export function compareSemverStrings(a: string, b: string): number {
  const pa = parseNodeSemver(a);
  const pb = parseNodeSemver(b);
  if (!pa && !pb) return 0;
  if (!pa) return -1;
  if (!pb) return 1;
  return compareSemverTuples(pa, pb);
}

export function parseIso8601UtcMs(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const s = raw.trim();
  const match =
    /^(\d{4})-(\d{2})-(\d{2})[Tt](\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?[Zz]$/.exec(s);
  if (!match) return null;
  const year = Number.parseInt(match[1]!, 10);
  const month = Number.parseInt(match[2]!, 10);
  const day = Number.parseInt(match[3]!, 10);
  const hour = Number.parseInt(match[4]!, 10);
  const minute = Number.parseInt(match[5]!, 10);
  const second = Number.parseInt(match[6]!, 10);
  if (
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31 ||
    hour < 0 ||
    hour > 23 ||
    minute < 0 ||
    minute > 59 ||
    second < 0 ||
    second > 60
  ) {
    return null;
  }
  const fracRaw = match[7];
  let millis = 0;
  if (fracRaw !== undefined) {
    const digits = fracRaw.slice(0, 3).padEnd(3, "0");
    millis = Number.parseInt(digits, 10);
  }
  const y = year - (month <= 2 ? 1 : 0);
  const era = Math.floor((y >= 0 ? y : y - 399) / 400);
  const yoe = y - era * 400;
  const doy = Math.floor((153 * (month + (month > 2 ? -3 : 9)) + 2) / 5) + day - 1;
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
  const days = era * 146_097 + doe - 719_468;
  return days * 86_400_000 + hour * 3_600_000 + minute * 60_000 + second * 1_000 + millis;
}

export function resolveServerPort(env: NodeJS.ProcessEnv = process.env): number {
  for (const key of ["GAMESTUDIO_PORT", "STUDIO_PORT"]) {
    const raw = env[key]?.trim();
    if (!raw) continue;
    const port = Number.parseInt(raw, 10);
    if (Number.isInteger(port) && port > 0 && port <= 65535 && String(port) === raw) {
      return port;
    }
  }
  return DEFAULT_PORT;
}

export function getEnvCaseInsensitive(
  env: NodeJS.ProcessEnv,
  key: string,
): string | undefined {
  if (Object.prototype.hasOwnProperty.call(env, key)) {
    return env[key];
  }
  const lower = key.toLowerCase();
  for (const [k, v] of Object.entries(env)) {
    if (k.toLowerCase() === lower) {
      return v;
    }
  }
  return undefined;
}

export function mergeEnvCaseInsensitive(
  baseEnv: NodeJS.ProcessEnv,
  overrides: Record<string, string | undefined>,
  isWindows: boolean = process.platform === "win32",
): NodeJS.ProcessEnv {
  const merged: NodeJS.ProcessEnv = { ...baseEnv };
  for (const [key, value] of Object.entries(overrides)) {
    if (isWindows) {
      const lower = key.toLowerCase();
      for (const existingKey of Object.keys(merged)) {
        if (existingKey.toLowerCase() === lower) {
          delete merged[existingKey];
        }
      }
    }
    if (value !== undefined) {
      merged[key] = value;
    } else if (!isWindows) {
      delete merged[key];
    }
  }
  return merged;
}

export function resolveHomeDir(
  env: NodeJS.ProcessEnv = process.env,
  isWindows: boolean = process.platform === "win32",
): string | null {
  if (isWindows) {
    const userProfile = getEnvCaseInsensitive(env, "USERPROFILE")?.trim();
    if (userProfile) return userProfile;
    const drive = getEnvCaseInsensitive(env, "HOMEDRIVE")?.trim();
    const homePath = getEnvCaseInsensitive(env, "HOMEPATH")?.trim();
    if (drive && homePath) {
      return `${drive}${homePath}`;
    }
    const home = getEnvCaseInsensitive(env, "HOME")?.trim();
    // Skip MSYS/Git Bash POSIX paths like `/c/Users/...` when running on Win32
    if (home && !home.startsWith("/")) return home;
    return null;
  }

  for (const key of ["HOME", "USERPROFILE"]) {
    const val = getEnvCaseInsensitive(env, key)?.trim();
    if (val) return val;
  }
  const drive = getEnvCaseInsensitive(env, "HOMEDRIVE")?.trim();
  const homePath = getEnvCaseInsensitive(env, "HOMEPATH")?.trim();
  if (drive && homePath) {
    return `${drive}${homePath}`;
  }
  return null;
}

export function isLegacyExternalDataOptIn(
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  return getEnvCaseInsensitive(env, ENV_USE_LEGACY_EXTERNAL_DATA_DIR)?.trim() === "1";
}

export function isLegacyExternalRootOptIn(
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  return (
    getEnvCaseInsensitive(env, ENV_USE_LEGACY_EXTERNAL_ROOT)?.trim() === "1" ||
    isLegacyExternalDataOptIn(env)
  );
}

export function resolveDataDirWith(opts: {
  explicitEnv?: string | null;
  homeDir?: string | null;
  legacyDirExists?: boolean;
  allowLegacyExternal?: boolean;
  platform?: NodeJS.Platform;
}): string {
  const explicit = opts.explicitEnv?.trim();
  if (explicit) return explicit;
  if (opts.allowLegacyExternal === true && opts.legacyDirExists) {
    return LEGACY_LOCAL_DATA_DIR;
  }
  const platform = opts.platform ?? process.platform;
  if (platform === "darwin") {
    return opts.homeDir
      ? path.posix.join(opts.homeDir, "Library", "Application Support", "GameStudio")
      : path.posix.join(os.tmpdir(), "gamestudio-fallback");
  }
  if (opts.homeDir) return path.join(opts.homeDir, ".gamestudio");
  return ".gamestudio";
}

export function resolveDataDir(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
): string {
  // Never probe /Volumes/... synchronously by default; external legacy storage requires explicit opt-in.
  const explicitEnv =
    env.STUDIO_DATA_DIR ?? (isLegacyExternalDataOptIn(env) ? LEGACY_LOCAL_DATA_DIR : null);
  return resolveDataDirWith({
    explicitEnv,
    homeDir: resolveHomeDir(env, platform === "win32"),
    platform,
  });
}

/**
 * Keep Electron userData AND plugin browser profiles inside dataDir/desktop-electron
 * (or explicit GAMESTUDIO_ELECTRON_USER_DATA_DIR) so Chromium 156 macOS NetworkService
 * Seatbelt permits Cookie/Cache persistence.
 */
export function resolveUserDataDir(
  env: NodeJS.ProcessEnv = process.env,
  dataDir: string = resolveDataDir(env),
  platform: NodeJS.Platform = process.platform,
): string {
  const explicit = env.GAMESTUDIO_ELECTRON_USER_DATA_DIR?.trim();
  const pathMod = platform === "win32" ? path.win32 : path.posix;
  if (explicit) return pathMod.resolve(explicit);
  return pathMod.join(dataDir, "desktop-electron");
}

export function formatLegacyElectronUserDataMigrationHint(localUserDataDir: string): string {
  return [
    `macOS GUI 数据目录默认已切换至内盘：${localUserDataDir}（避免启动前同步访问外置盘触发可移除宗卷弹窗）。`,
    `如需迁移历史登录态或密码库，请将 ${LEGACY_LOCAL_DATA_DIR}/desktop-electron 下的文件复制至 ${localUserDataDir}，或显式设置环境变量 GAMESTUDIO_ELECTRON_USER_DATA_DIR 指向原目录。`,
  ].join(" ");
}

export interface BootstrapStoragePaths {
  guiDataDir: string;
  userDataDir: string;
  pendingExternalDataDir: string | null;
  pendingExternalUserDataDir: string | null;
  migrationHint: string | null;
}

/**
 * Pure, zero-/Volumes-I/O storage path resolver safe to execute at ESM module load
 * before `app.whenReady()`. Any explicit `/Volumes/...` target is deferred to the
 * async `resolveAccessibleStoragePathsAsync()` probe after `app.whenReady()`.
 */
export function resolveBootstrapStoragePaths(opts: {
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
} = {}): BootstrapStoragePaths {
  const env = opts.env ?? process.env;
  const platform = opts.platform ?? process.platform;
  const joinForPlatform = platform === "win32" ? path.win32.join : path.posix.join;
  const localDataDir =
    platform === "darwin"
      ? resolveLocalFallbackDataDir(env, "darwin")
      : resolveDataDirWith({
          explicitEnv: null,
          homeDir: resolveHomeDir(env, platform === "win32"),
          platform,
        });
  const localUserDataDir = joinForPlatform(localDataDir, "desktop-electron");

  const explicitDataDirRaw =
    env.STUDIO_DATA_DIR?.trim() ||
    (isLegacyExternalDataOptIn(env) ? LEGACY_LOCAL_DATA_DIR : "");
  const explicitUserDataDirRaw = env.GAMESTUDIO_ELECTRON_USER_DATA_DIR?.trim() || "";

  const dataIsRemovable =
    Boolean(explicitDataDirRaw) && isMacOsRemovableVolumePath(explicitDataDirRaw, platform);
  const userDataIsRemovable =
    Boolean(explicitUserDataDirRaw) &&
    isMacOsRemovableVolumePath(explicitUserDataDirRaw, platform);

  const guiDataDir = explicitDataDirRaw && !dataIsRemovable ? explicitDataDirRaw : localDataDir;
  const pendingExternalDataDir = dataIsRemovable ? explicitDataDirRaw : null;

  let userDataDir = localUserDataDir;
  if (explicitUserDataDirRaw) {
    userDataDir = path.resolve(explicitUserDataDirRaw);
  } else if (explicitDataDirRaw && !dataIsRemovable) {
    userDataDir = joinForPlatform(explicitDataDirRaw, "desktop-electron");
  }
  const pendingExternalUserDataDir = userDataIsRemovable ? userDataDir : null;
  const migrationHint =
    platform === "darwin" && !explicitUserDataDirRaw
      ? formatLegacyElectronUserDataMigrationHint(userDataDir)
      : null;

  return {
    guiDataDir,
    userDataDir,
    pendingExternalDataDir,
    pendingExternalUserDataDir,
    migrationHint,
  };
}

export function isMacOsRemovableVolumePath(
  targetPath: string,
  platform: NodeJS.Platform = process.platform,
): boolean {
  return platform === "darwin" && /^\/Volumes\/[^/]+/i.test(targetPath.trim());
}

export function resolveLocalFallbackDataDir(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
): string {
  const joinForPlatform = platform === "win32" ? path.win32.join : path.posix.join;
  const homeDir = resolveHomeDir(env, platform === "win32");
  if (platform === "darwin") {
    return homeDir
      ? joinForPlatform(homeDir, "Library", "Application Support", "GameStudio")
      : joinForPlatform(os.tmpdir(), "gamestudio-fallback");
  }
  if (platform === "win32") {
    const base =
      getEnvCaseInsensitive(env, "LOCALAPPDATA")?.trim() || homeDir || os.tmpdir();
    return joinForPlatform(base, "GameStudio");
  }
  return joinForPlatform(homeDir || os.tmpdir(), ".gamestudio");
}

export function resolveLocalFallbackUserDataDir(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
): string {
  const joinForPlatform = platform === "win32" ? path.win32.join : path.posix.join;
  return joinForPlatform(resolveLocalFallbackDataDir(env, platform), "desktop-electron");
}

export type DirectoryProbeResult =
  | { ok: true }
  | { ok: false; code: string | null; message: string };

export function probeDirectoryReadWrite(dirPath: string): DirectoryProbeResult {
  const probeFile = path.join(
    dirPath,
    `.gs-rw-probe-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
  );
  try {
    fs.mkdirSync(dirPath, { recursive: true });
    fs.writeFileSync(probeFile, "ok", "utf8");
    fs.readFileSync(probeFile, "utf8");
    fs.unlinkSync(probeFile);
    return { ok: true };
  } catch (err) {
    try {
      fs.unlinkSync(probeFile);
    } catch {
      // ignore cleanup failure
    }
    const errno = err as NodeJS.ErrnoException;
    return {
      ok: false,
      code: typeof errno?.code === "string" ? errno.code : null,
      message: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function probeDirectoryReadWriteAsync(
  dirPath: string,
): Promise<DirectoryProbeResult> {
  const probeFile = path.join(
    dirPath,
    `.gs-rw-probe-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
  );
  try {
    await fs.promises.mkdir(dirPath, { recursive: true });
    await fs.promises.writeFile(probeFile, "ok", "utf8");
    await fs.promises.readFile(probeFile, "utf8");
    await fs.promises.unlink(probeFile);
    return { ok: true };
  } catch (err) {
    try {
      await fs.promises.unlink(probeFile);
    } catch {
      // ignore cleanup failure
    }
    const errno = err as NodeJS.ErrnoException;
    return {
      ok: false,
      code: typeof errno?.code === "string" ? errno.code : null,
      message: err instanceof Error ? err.message : String(err),
    };
  }
}

export function formatMacOsTccRemovableVolumeGuidance(
  blockedPath: string,
  fallbackPath: string | null,
  rawReason: string,
): string {
  const lines = [
    `无法访问外置磁盘路径：${blockedPath}（原因：${rawReason}）。`,
    `这通常是 macOS 阻止了对「可移除宗卷」的访问权限。请打开「系统设置 → 隐私与安全性 → 文件与文件夹 → GameStudio」，开启「可移除宗卷」后重启应用。`,
  ];
  if (fallbackPath) {
    lines.push(
      `本次启动已自动回退至本地磁盘目录：${fallbackPath}（如未保留原登录态，请先重新登录或授权后重启）。`,
    );
  }
  return lines.join("\n");
}

export interface AccessibleStorageResolution {
  dataDir: string;
  userDataDir: string;
  fallbackUsed: boolean;
  dataDirFallbackUsed: boolean;
  userDataDirFallbackUsed: boolean;
  isRemovableVolumeTcc: boolean;
  originalDataDir: string;
  originalUserDataDir: string;
  fallbackReason: string | null;
  fallbackNotice: string | null;
}

function resolveTargetStorageDirs(opts: {
  env: NodeJS.ProcessEnv;
  platform: NodeJS.Platform;
  legacyDirExists?: boolean;
  allowLegacyExternal?: boolean;
}): {
  originalDataDir: string;
  originalUserDataDir: string;
  explicitUserData: boolean;
  joinForPlatform: (...paths: string[]) => string;
} {
  const { env, platform } = opts;
  const joinForPlatform = platform === "win32" ? path.win32.join : path.posix.join;
  const allowLegacyExternal =
    opts.allowLegacyExternal === true || isLegacyExternalDataOptIn(env);
  const explicitEnv =
    env.STUDIO_DATA_DIR?.trim() || (allowLegacyExternal ? LEGACY_LOCAL_DATA_DIR : null);
  const originalDataDir = resolveDataDirWith({
    explicitEnv,
    homeDir: resolveHomeDir(env, platform === "win32"),
    legacyDirExists: opts.legacyDirExists ?? false,
    allowLegacyExternal,
    platform,
  });
  const explicitUserDataRaw = env.GAMESTUDIO_ELECTRON_USER_DATA_DIR?.trim();
  const explicitUserData = Boolean(explicitUserDataRaw);
  // Keep GUI userData decoupled on internal disk when server dataDir targets a macOS removable volume,
  // unless GAMESTUDIO_ELECTRON_USER_DATA_DIR is explicitly configured.
  const originalUserDataDir = explicitUserDataRaw
    ? resolveUserDataDir(env, originalDataDir, platform)
    : isMacOsRemovableVolumePath(originalDataDir, platform)
      ? resolveLocalFallbackUserDataDir(env, platform)
      : joinForPlatform(originalDataDir, "desktop-electron");
  return { originalDataDir, originalUserDataDir, explicitUserData, joinForPlatform };
}

function finalizeAccessibleStorageResolution(params: {
  platform: NodeJS.Platform;
  originalDataDir: string;
  originalUserDataDir: string;
  dataDir: string;
  userDataDir: string;
  dataDirFallbackUsed: boolean;
  userDataDirFallbackUsed: boolean;
  failureNotes: string[];
}): AccessibleStorageResolution {
  const {
    platform,
    originalDataDir,
    originalUserDataDir,
    dataDir,
    userDataDir,
    dataDirFallbackUsed,
    userDataDirFallbackUsed,
    failureNotes,
  } = params;
  const fallbackUsed = dataDirFallbackUsed || userDataDirFallbackUsed;
  const isRemovableVolumeTcc =
    fallbackUsed &&
    (isMacOsRemovableVolumePath(originalDataDir, platform) ||
      isMacOsRemovableVolumePath(originalUserDataDir, platform));
  const fallbackReason = failureNotes.length > 0 ? failureNotes.join("; ") : null;

  let fallbackNotice: string | null = null;
  if (fallbackUsed) {
    const blockedPath = dataDirFallbackUsed ? originalDataDir : originalUserDataDir;
    const fallbackPath = dataDirFallbackUsed ? dataDir : userDataDir;
    fallbackNotice = isRemovableVolumeTcc
      ? formatMacOsTccRemovableVolumeGuidance(
          blockedPath,
          fallbackPath,
          fallbackReason ?? "permission denied",
        )
      : `无法写入目录 ${blockedPath}（${fallbackReason ?? "permission denied"}），本次启动已自动回退至本地目录：${fallbackPath}。`;
  }

  return {
    dataDir,
    userDataDir,
    fallbackUsed,
    dataDirFallbackUsed,
    userDataDirFallbackUsed,
    isRemovableVolumeTcc,
    originalDataDir,
    originalUserDataDir,
    fallbackReason,
    fallbackNotice,
  };
}

export function resolveAccessibleStoragePaths(opts: {
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  probeDir?: (dirPath: string) => DirectoryProbeResult;
  legacyDirExists?: boolean;
  allowLegacyExternal?: boolean;
} = {}): AccessibleStorageResolution {
  const env = opts.env ?? process.env;
  const platform = opts.platform ?? process.platform;
  const probeDir = opts.probeDir ?? probeDirectoryReadWrite;
  const { originalDataDir, originalUserDataDir, explicitUserData, joinForPlatform } =
    resolveTargetStorageDirs({
      env,
      platform,
      legacyDirExists: opts.legacyDirExists,
      allowLegacyExternal: opts.allowLegacyExternal,
    });

  let dataDir = originalDataDir;
  let userDataDir = originalUserDataDir;
  let dataDirFallbackUsed = false;
  let userDataDirFallbackUsed = false;
  const failureNotes: string[] = [];

  const dataProbe = probeDir(originalDataDir);
  if (!dataProbe.ok) {
    dataDirFallbackUsed = true;
    failureNotes.push(
      `${originalDataDir}: ${[dataProbe.code, dataProbe.message].filter(Boolean).join(" ")}`,
    );
    const localFallback = resolveLocalFallbackDataDir(env, platform);
    const fbProbe = probeDir(localFallback);
    dataDir = fbProbe.ok ? localFallback : joinForPlatform(os.tmpdir(), "gamestudio-fallback");
  }

  const shouldProbeUserData =
    !dataDirFallbackUsed || explicitUserData || originalUserDataDir !== joinForPlatform(originalDataDir, "desktop-electron");
  if (shouldProbeUserData) {
    const udProbe = probeDir(originalUserDataDir);
    if (!udProbe.ok) {
      userDataDirFallbackUsed = true;
      failureNotes.push(
        `${originalUserDataDir}: ${[udProbe.code, udProbe.message].filter(Boolean).join(" ")}`,
      );
      const localUdFallback = resolveLocalFallbackUserDataDir(env, platform);
      const fbUdProbe = probeDir(localUdFallback);
      userDataDir = fbUdProbe.ok
        ? localUdFallback
        : joinForPlatform(os.tmpdir(), "gamestudio-fallback", "desktop-electron");
    }
  } else {
    userDataDirFallbackUsed = true;
    userDataDir = joinForPlatform(dataDir, "desktop-electron");
    probeDir(userDataDir);
  }

  return finalizeAccessibleStorageResolution({
    platform,
    originalDataDir,
    originalUserDataDir,
    dataDir,
    userDataDir,
    dataDirFallbackUsed,
    userDataDirFallbackUsed,
    failureNotes,
  });
}

export async function resolveAccessibleStoragePathsAsync(opts: {
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  probeDirAsync?: (dirPath: string) => Promise<DirectoryProbeResult>;
  legacyDirExists?: boolean;
  allowLegacyExternal?: boolean;
} = {}): Promise<AccessibleStorageResolution> {
  const env = opts.env ?? process.env;
  const platform = opts.platform ?? process.platform;
  const probeDirAsync = opts.probeDirAsync ?? probeDirectoryReadWriteAsync;
  const { originalDataDir, originalUserDataDir, explicitUserData, joinForPlatform } =
    resolveTargetStorageDirs({
      env,
      platform,
      legacyDirExists: opts.legacyDirExists,
      allowLegacyExternal: opts.allowLegacyExternal,
    });

  let dataDir = originalDataDir;
  let userDataDir = originalUserDataDir;
  let dataDirFallbackUsed = false;
  let userDataDirFallbackUsed = false;
  const failureNotes: string[] = [];

  const dataProbe = await probeDirAsync(originalDataDir);
  if (!dataProbe.ok) {
    dataDirFallbackUsed = true;
    failureNotes.push(
      `${originalDataDir}: ${[dataProbe.code, dataProbe.message].filter(Boolean).join(" ")}`,
    );
    const localFallback = resolveLocalFallbackDataDir(env, platform);
    const fbProbe = await probeDirAsync(localFallback);
    dataDir = fbProbe.ok ? localFallback : joinForPlatform(os.tmpdir(), "gamestudio-fallback");
  }

  const shouldProbeUserData =
    !dataDirFallbackUsed || explicitUserData || originalUserDataDir !== joinForPlatform(originalDataDir, "desktop-electron");
  if (shouldProbeUserData) {
    const udProbe = await probeDirAsync(originalUserDataDir);
    if (!udProbe.ok) {
      userDataDirFallbackUsed = true;
      failureNotes.push(
        `${originalUserDataDir}: ${[udProbe.code, udProbe.message].filter(Boolean).join(" ")}`,
      );
      const localUdFallback = resolveLocalFallbackUserDataDir(env, platform);
      const fbUdProbe = await probeDirAsync(localUdFallback);
      userDataDir = fbUdProbe.ok
        ? localUdFallback
        : joinForPlatform(os.tmpdir(), "gamestudio-fallback", "desktop-electron");
    }
  } else {
    userDataDirFallbackUsed = true;
    userDataDir = joinForPlatform(dataDir, "desktop-electron");
    await probeDirAsync(userDataDir);
  }

  return finalizeAccessibleStorageResolution({
    platform,
    originalDataDir,
    originalUserDataDir,
    dataDir,
    userDataDir,
    dataDirFallbackUsed,
    userDataDirFallbackUsed,
    failureNotes,
  });
}

export function formatFatalBootstrapErrorMessage(
  err: unknown,
  logPath: string,
  platform: NodeJS.Platform = process.platform,
): { title: string; detail: string } {
  const errObj = err as { code?: unknown; errcode?: unknown; message?: unknown } | null;
  const rawMessage = err instanceof Error ? err.message : String(err);
  const codeParts = [
    typeof errObj?.code === "string" ? errObj.code : null,
    typeof errObj?.errcode === "number" ? `errcode=${errObj.errcode}` : null,
  ].filter(Boolean);
  const detailLine = codeParts.length > 0 ? `${rawMessage} (${codeParts.join(", ")})` : rawMessage;
  const isTccRemovable =
    platform === "darwin" &&
    (/\/Volumes\/[^/]+/i.test(rawMessage) ||
      errObj?.code === "EPERM" ||
      errObj?.code === "ERR_SQLITE_ERROR" ||
      errObj?.errcode === 14);
  if (isTccRemovable) {
    const volumeMatch = rawMessage.match(/\/Volumes\/[^\s)'"]+/i);
    const blockedPath = volumeMatch?.[0] ?? "/Volumes/...";
    return {
      title: "GameStudio 无法访问数据目录",
      detail: `${formatMacOsTccRemovableVolumeGuidance(blockedPath, null, detailLine)}\n\n诊断日志：${logPath}`,
    };
  }
  return {
    title: "GameStudio 启动失败",
    detail: `启动初始化遇到错误：${detailLine}\n\n请查看诊断日志：${logPath}`,
  };
}

export function resolveTmpDirWith(opts: {
  explicitEnv?: string | null;
  dataDir: string;
  legacyDataDirExists: boolean;
}): string | null {
  const explicit = opts.explicitEnv?.trim();
  if (explicit) return explicit;
  if (opts.legacyDataDirExists) return path.join(opts.dataDir, "tmp");
  return null;
}

function parentDirStr(raw: string, isWindows: boolean): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (isWindows) {
    const idx = Math.max(trimmed.lastIndexOf("\\"), trimmed.lastIndexOf("/"));
    if (idx < 0) return null;
    if (idx === 0) return trimmed.slice(0, 1);
    if (idx === 2 && trimmed[1] === ":") return trimmed.slice(0, idx + 1);
    return trimmed.slice(0, idx);
  }
  const parent = path.posix.dirname(trimmed);
  return parent && parent !== trimmed ? parent : null;
}

function joinSubpath(base: string, segments: readonly string[], isWindows: boolean): string {
  const sep = isWindows ? "\\" : "/";
  let out = base.replace(/[\\/]+$/, "");
  for (const seg of segments) {
    out = out ? `${out}${sep}${seg}` : seg;
  }
  return out;
}

export function buildEnrichedPathWith(opts: {
  nodeBin: string;
  isWindows: boolean;
  homeDir?: string | null;
  appData?: string | null;
  localAppData?: string | null;
  existingPath?: string | null;
}): string {
  const parts: string[] = [];
  const cleanNode = opts.isWindows
    ? stripWindowsVerbatimPrefix(opts.nodeBin)
    : opts.nodeBin;
  const nodeParent = parentDirStr(cleanNode, opts.isWindows);
  if (nodeParent) parts.push(nodeParent);

  if (opts.isWindows) {
    const home = opts.homeDir?.trim();
    if (home) {
      const cleanHome = stripWindowsVerbatimPrefix(home);
      parts.push(joinSubpath(cleanHome, [".opencode", "bin"], true));
      parts.push(joinSubpath(cleanHome, [".local", "bin"], true));
      parts.push(joinSubpath(cleanHome, [".antigravity", "bin"], true));
      parts.push(joinSubpath(cleanHome, [".bun", "bin"], true));
      parts.push(joinSubpath(cleanHome, ["scoop", "shims"], true));
    }
    const ad = opts.appData?.trim();
    if (ad) {
      parts.push(joinSubpath(stripWindowsVerbatimPrefix(ad), ["npm"], true));
    }
    const lad = opts.localAppData?.trim();
    if (lad) {
      const cleanLad = stripWindowsVerbatimPrefix(lad);
      parts.push(joinSubpath(cleanLad, ["Programs", "Antigravity", "bin"], true));
      parts.push(joinSubpath(cleanLad, ["pnpm"], true));
    }
    if (opts.existingPath) {
      for (const raw of opts.existingPath.split(";")) {
        const clean = stripWindowsVerbatimPrefix(raw.trim().replace(/^"|"$/g, "").trim());
        if (clean) parts.push(clean);
      }
    }
  } else {
    const home = opts.homeDir?.trim();
    if (home) {
      parts.push(joinSubpath(home, [".local", "bin"], false));
    }
    parts.push("/opt/homebrew/bin");
    parts.push("/usr/local/bin");
    if (opts.existingPath) {
      for (const raw of opts.existingPath.split(":")) {
        const clean = raw.trim();
        if (!clean || !clean.startsWith("/")) continue;
        if (/\/orca\/agy-sessions\//i.test(clean)) continue;
        if (/\/Application Support\/orca\/[^/]*sessions\//i.test(clean)) continue;
        if (/^\/Volumes\/.*\/node_modules\/\.bin(?:\/|$)/i.test(clean)) continue;
        const normalized = path.posix.normalize(clean);
        parts.push(normalized.length > 1 ? normalized.replace(/\/+$/, "") : normalized);
      }
    }
    for (const sys of ["/usr/bin", "/bin", "/usr/sbin", "/sbin"]) {
      parts.push(sys);
    }
  }

  const deduped: string[] = [];
  const seen = new Set<string>();
  for (const raw of parts) {
    const clean = raw.trim();
    if (!clean) continue;
    const key = opts.isWindows ? clean.toLowerCase() : clean;
    if (!seen.has(key)) {
      seen.add(key);
      deduped.push(clean);
    }
  }

  const joined = deduped.join(opts.isWindows ? ";" : ":");
  return joined || opts.existingPath || "";
}

function isFileDefault(p: string): boolean {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
}

function findSemverNodeInDir(
  versionsDir: string,
  binRelPath: string,
  isFile: (p: string) => boolean,
): string | null {
  let entries: string[];
  try {
    entries = fs.readdirSync(versionsDir);
  } catch {
    return null;
  }
  const candidates: Array<{ ver: SemverTuple; candidate: string }> = [];
  for (const entry of entries) {
    const ver = parseNodeSemver(entry);
    if (!ver) continue;
    const candidate = path.join(versionsDir, entry, binRelPath);
    if (isFile(candidate)) {
      candidates.push({ ver, candidate });
    }
  }
  candidates.sort((a, b) => compareSemverTuples(b.ver, a.ver));
  return candidates[0]?.candidate ?? null;
}

export function findNodeBinaryForRootWith(opts: {
  studioRoot: string;
  explicitNodeEnv?: string | null;
  rootSource?: ResolvedServerRoot["source"] | null;
  isPackaged?: boolean;
  pathEnv?: string | null;
  homeDir?: string | null;
  staticCandidates?: readonly string[];
  isWindows?: boolean;
  env?: NodeJS.ProcessEnv;
  isFile?: (p: string) => boolean;
}): string | null {
  const isWindows = opts.isWindows ?? process.platform === "win32";
  const isFile = opts.isFile ?? isFileDefault;
  const binName = isWindows ? "node.exe" : "node";
  const cleanRoot = normalizeWindowsVerbatimPath(opts.studioRoot);
  const bundledMode = opts.rootSource === "bundled" || opts.isPackaged === true;

  const explicit = opts.explicitNodeEnv?.trim();
  if (explicit) {
    const p = normalizeWindowsVerbatimPath(explicit);
    const allowed =
      !bundledMode || (Boolean(cleanRoot) && isPathInsideDir(p, cleanRoot, isWindows));
    if (allowed && isFile(p)) return p;
  }

  if (cleanRoot) {
    const bundled = joinForPath(cleanRoot, "bin", binName);
    if (isFile(bundled)) return bundled;
  }

  if (opts.pathEnv) {
    const delim = isWindows ? ";" : ":";
    for (const dir of opts.pathEnv.split(delim)) {
      const trimmed = dir.trim();
      if (!trimmed) continue;
      const candidate = path.join(trimmed, binName);
      if (isFile(candidate)) return candidate;
    }
  }

  for (const staticCandidate of opts.staticCandidates ?? []) {
    if (isFile(staticCandidate)) return staticCandidate;
  }

  if (opts.homeDir) {
    for (const rel of [
      ".volta/bin/node",
      ".local/share/mise/shims/node",
      ".asdf/shims/node",
      ".nodenv/shims/node",
    ]) {
      const shim = path.join(opts.homeDir, rel);
      if (isFile(shim)) return shim;
    }

    const nvmDir = path.join(opts.homeDir, ".nvm/versions/node");
    const nvmBinRel = isWindows ? "node.exe" : "bin/node";
    const nvmFound = findSemverNodeInDir(nvmDir, nvmBinRel, isFile);
    if (nvmFound) return nvmFound;

    for (const fnmRel of [
      ".local/share/fnm/node-versions",
      "Library/Application Support/fnm/node-versions",
    ]) {
      const fnmDir = path.join(opts.homeDir, fnmRel);
      const found = findSemverNodeInDir(fnmDir, "installation/bin/node", isFile);
      if (found) return found;
    }
  }

  if (isWindows) {
    const env = opts.env ?? process.env;
    for (const key of ["ProgramFiles", "ProgramFiles(x86)", "LOCALAPPDATA", "NVM_SYMLINK"]) {
      const base = getEnvCaseInsensitive(env, key)?.trim();
      if (!base) continue;
      for (const candidate of [
        path.join(base, "nodejs", "node.exe"),
        path.join(base, "Programs", "nodejs", "node.exe"),
        path.join(base, "node.exe"),
      ]) {
        if (isFile(candidate)) return candidate;
      }
    }
    const defaultWin = "C:\\Program Files\\nodejs\\node.exe";
    if (isFile(defaultWin)) return defaultWin;
  }

  return null;
}

export function findNodeBinaryForRoot(
  studioRoot: string,
  env: NodeJS.ProcessEnv = process.env,
  opts: {
    rootSource?: ResolvedServerRoot["source"] | null;
    isPackaged?: boolean;
  } = {},
): string | null {
  const staticCandidates =
    process.platform === "win32"
      ? []
      : ["/opt/homebrew/bin/node", "/usr/local/bin/node"];
  return findNodeBinaryForRootWith({
    studioRoot,
    explicitNodeEnv: getEnvCaseInsensitive(env, "GAMESTUDIO_NODE_BIN") ?? null,
    rootSource: opts.rootSource ?? null,
    isPackaged: opts.isPackaged,
    pathEnv: getEnvCaseInsensitive(env, "PATH") ?? null,
    homeDir: resolveHomeDir(env),
    staticCandidates,
    env,
  });
}

function isWindowsStylePath(rawPath: string): boolean {
  return /^[A-Za-z]:[\\/]/.test(rawPath) || rawPath.startsWith("\\\\");
}

function collectAncestors(startPath: string, limit: number): string[] {
  const result: string[] = [];
  const pathMod = isWindowsStylePath(startPath) ? path.win32 : path;
  let cur = pathMod.resolve(startPath);
  for (let i = 0; i < limit; i += 1) {
    result.push(cur);
    const parent = pathMod.dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }
  return result;
}

function dirnameForPath(rawPath: string): string {
  return isWindowsStylePath(rawPath) ? path.win32.dirname(rawPath) : path.dirname(rawPath);
}

function joinForPath(base: string, ...segments: string[]): string {
  return isWindowsStylePath(base)
    ? path.win32.join(base, ...segments)
    : path.join(base, ...segments);
}

export function isPathInsideDir(
  candidatePath: string,
  rootDir: string,
  isWindows?: boolean,
): boolean {
  const cleanCand = normalizeWindowsVerbatimPath(candidatePath.trim());
  const cleanRoot = normalizeWindowsVerbatimPath(rootDir.trim());
  if (!cleanCand || !cleanRoot) return false;
  const winMode = isWindows ?? (isWindowsStylePath(cleanCand) || isWindowsStylePath(cleanRoot));
  const pathMod = winMode ? path.win32 : path.posix;
  let normCand = pathMod.resolve(cleanCand);
  let normRoot = pathMod.resolve(cleanRoot);
  if (winMode) {
    normCand = normCand.toLowerCase();
    normRoot = normRoot.toLowerCase();
  }
  const rel = pathMod.relative(normRoot, normCand);
  return rel !== "" && !rel.startsWith("..") && !pathMod.isAbsolute(rel);
}

function hasServerEntry(dir: string, isFile: (p: string) => boolean): boolean {
  const clean = normalizeWindowsVerbatimPath(dir);
  return isFile(joinForPath(clean, "apps", "server", "dist", "index.js"));
}

export function findBundledStudioRoot(opts: {
  resourceDir?: string | null;
  exePath?: string | null;
  isFile?: (p: string) => boolean;
}): string | null {
  const isFile = opts.isFile ?? isFileDefault;

  if (opts.resourceDir) {
    const cleanRes = normalizeWindowsVerbatimPath(opts.resourceDir);
    for (const candidate of [
      joinForPath(cleanRes, "server-runtime"),
      joinForPath(cleanRes, "resources", "server-runtime"),
    ]) {
      if (hasServerEntry(candidate, isFile)) {
        return candidate;
      }
    }
  }

  if (opts.exePath) {
    const cleanExe = normalizeWindowsVerbatimPath(opts.exePath);
    const exeParent = dirnameForPath(cleanExe);
    const contentsDir = dirnameForPath(exeParent);
    const macBundled = joinForPath(contentsDir, "Resources", "server-runtime");
    if (hasServerEntry(macBundled, isFile)) {
      return macBundled;
    }
    const winResourcesBundled = joinForPath(exeParent, "resources", "server-runtime");
    if (hasServerEntry(winResourcesBundled, isFile)) {
      return winResourcesBundled;
    }
    const siblingBundled = joinForPath(exeParent, "server-runtime");
    if (hasServerEntry(siblingBundled, isFile)) {
      return siblingBundled;
    }
  }

  return null;
}

export function resolveStudioRootWith(opts: {
  explicitEnv?: string | null;
  cwd?: string | null;
  exePath?: string | null;
  resourceDir?: string | null;
  legacyRoot?: string | null;
  isPackaged?: boolean;
  allowEnvOverride?: boolean;
  isFile?: (p: string) => boolean;
}): ResolvedServerRoot | null {
  const isFile = opts.isFile ?? isFileDefault;
  const bundledRoot = findBundledStudioRoot({
    resourceDir: opts.resourceDir,
    exePath: opts.exePath,
    isFile,
  });
  const effectivePackaged = opts.isPackaged ?? bundledRoot !== null;

  if (effectivePackaged) {
    if (bundledRoot) {
      return { root: bundledRoot, source: "bundled" };
    }
    if (opts.allowEnvOverride === true) {
      const explicit = opts.explicitEnv?.trim();
      if (explicit) {
        const cleanExplicit = normalizeWindowsVerbatimPath(explicit);
        if (hasServerEntry(cleanExplicit, isFile)) {
          return { root: cleanExplicit, source: "env" };
        }
      }
    }
    if (opts.exePath) {
      const cleanExe = normalizeWindowsVerbatimPath(opts.exePath);
      const exeParent = dirnameForPath(cleanExe);
      for (const ancestor of collectAncestors(exeParent, 9)) {
        if (hasServerEntry(ancestor, isFile)) {
          return { root: ancestor, source: "exe_ancestor" };
        }
      }
    }
    if (opts.allowEnvOverride === true && opts.legacyRoot) {
      const cleanLegacy = normalizeWindowsVerbatimPath(opts.legacyRoot);
      if (hasServerEntry(cleanLegacy, isFile)) {
        return { root: cleanLegacy, source: "legacy" };
      }
    }
    return null;
  }

  const explicit = opts.explicitEnv?.trim();
  if (explicit) {
    const p = normalizeWindowsVerbatimPath(explicit);
    if (hasServerEntry(p, isFile)) {
      return { root: p, source: "env" };
    }
  }

  if (opts.cwd) {
    const cleanCwd = normalizeWindowsVerbatimPath(opts.cwd);
    for (const ancestor of collectAncestors(cleanCwd, 7)) {
      if (hasServerEntry(ancestor, isFile)) {
        return { root: ancestor, source: "cwd" };
      }
    }
  }

  if (bundledRoot) {
    return { root: bundledRoot, source: "bundled" };
  }

  if (opts.exePath) {
    const cleanExe = normalizeWindowsVerbatimPath(opts.exePath);
    const exeParent = dirnameForPath(cleanExe);
    for (const ancestor of collectAncestors(exeParent, 9)) {
      if (hasServerEntry(ancestor, isFile)) {
        return { root: ancestor, source: "exe_ancestor" };
      }
    }
  }

  if (opts.legacyRoot) {
    const cleanLegacy = normalizeWindowsVerbatimPath(opts.legacyRoot);
    if (hasServerEntry(cleanLegacy, isFile)) {
      return { root: cleanLegacy, source: "legacy" };
    }
  }

  return null;
}

export function resolveStudioRoot(opts: {
  resourceDir?: string | null;
  cwd?: string | null;
  exePath?: string | null;
  isPackaged?: boolean;
  allowEnvOverride?: boolean;
  env?: NodeJS.ProcessEnv;
} = {}): ResolvedServerRoot | null {
  const env = opts.env ?? process.env;
  const disableLegacy = getEnvCaseInsensitive(env, "GAMESTUDIO_DISABLE_LEGACY_ROOT") === "1";
  const allowLegacyRoot = !disableLegacy && isLegacyExternalRootOptIn(env);
  const allowEnvOverride =
    opts.allowEnvOverride ??
    getEnvCaseInsensitive(env, "GAMESTUDIO_ALLOW_ENV_SERVER") === "1";
  return resolveStudioRootWith({
    explicitEnv: getEnvCaseInsensitive(env, "GAMESTUDIO_ROOT") ?? null,
    cwd: opts.cwd ?? process.cwd(),
    exePath: opts.exePath ?? process.execPath,
    resourceDir: opts.resourceDir ?? null,
    legacyRoot: allowLegacyRoot ? LEGACY_LOCAL_STUDIO_ROOT : null,
    isPackaged: opts.isPackaged,
    allowEnvOverride,
  });
}

export function detectIgnoredPackagedEnvOverrides(opts: {
  env: NodeJS.ProcessEnv;
  resolvedRoot: ResolvedServerRoot | null;
  isPackaged?: boolean;
  isWindows?: boolean;
}): IgnoredEnvOverridesInfo {
  const active = opts.isPackaged === true || opts.resolvedRoot?.source === "bundled";
  if (!active) {
    return { ignoredRootEnv: false, ignoredNodeBinEnv: false, warnings: [] };
  }
  const rawRoot = getEnvCaseInsensitive(opts.env, "GAMESTUDIO_ROOT")?.trim() ?? "";
  const rawNode = getEnvCaseInsensitive(opts.env, "GAMESTUDIO_NODE_BIN")?.trim() ?? "";
  const ignoredRootEnv = Boolean(rawRoot) && opts.resolvedRoot?.source !== "env";
  const nodeInsideBundled =
    Boolean(opts.resolvedRoot) &&
    isPathInsideDir(rawNode, opts.resolvedRoot!.root, opts.isWindows);
  const ignoredNodeBinEnv = Boolean(rawNode) && !nodeInsideBundled;
  const warnings: string[] = [];
  if (ignoredRootEnv && ignoredNodeBinEnv) {
    warnings.push(
      "ignored GAMESTUDIO_ROOT and GAMESTUDIO_NODE_BIN env overrides in packaged mode (using bundled server-runtime)",
    );
  } else if (ignoredRootEnv) {
    warnings.push(
      "ignored GAMESTUDIO_ROOT env override in packaged mode (using bundled server-runtime)",
    );
  } else if (ignoredNodeBinEnv) {
    warnings.push(
      "ignored GAMESTUDIO_NODE_BIN env override outside bundled runtime in packaged mode",
    );
  }
  return { ignoredRootEnv, ignoredNodeBinEnv, warnings };
}

export function prepareServerLaunchPaths(opts: {
  resolvedRoot: string;
  nodeBin: string;
  dataDir: string;
  isWindows: boolean;
}): PreparedServerLaunchPaths {
  const rootStr = stripWindowsVerbatimPrefix(opts.resolvedRoot);
  const nodeStr = stripWindowsVerbatimPrefix(opts.nodeBin);
  const dataStr = stripWindowsVerbatimPrefix(opts.dataDir);
  if (opts.isWindows) {
    const rootWin = rootStr.replace(/\//g, "\\");
    return {
      root: rootWin,
      nodeBin: nodeStr.replace(/\//g, "\\"),
      entryJs: joinSubpath(rootWin, ["apps", "server", "dist", "index.js"], true),
      webDist: joinSubpath(rootWin, ["apps", "web", "dist"], true),
      dataDir: dataStr.replace(/\//g, "\\"),
    };
  }
  return {
    root: rootStr,
    nodeBin: nodeStr,
    entryJs: path.join(rootStr, "apps", "server", "dist", "index.js"),
    webDist: path.join(rootStr, "apps", "web", "dist"),
    dataDir: dataStr,
  };
}

export function readBundledRuntimeFingerprint(studioRoot: string): BundledRuntimeFingerprint {
  const cleanRoot = normalizeWindowsVerbatimPath(studioRoot);
  let serverVersion: string | null = null;
  try {
    const parsed = JSON.parse(
      fs.readFileSync(path.join(cleanRoot, "apps", "server", "package.json"), "utf8"),
    ) as { version?: unknown };
    if (typeof parsed.version === "string" && parsed.version.trim()) {
      serverVersion = parsed.version.trim();
    }
  } catch {
    // ignore
  }

  let webBuildId: string | null = null;
  let webBuiltAtMs: number | null = null;
  try {
    const parsed = JSON.parse(
      fs.readFileSync(path.join(cleanRoot, "apps", "web", "dist", "build-meta.json"), "utf8"),
    ) as { buildId?: unknown; builtAtMs?: unknown; builtAt?: unknown };
    if (typeof parsed.buildId === "string" && parsed.buildId.trim()) {
      webBuildId = parsed.buildId.trim();
    }
    if (typeof parsed.builtAtMs === "number" && Number.isFinite(parsed.builtAtMs)) {
      webBuiltAtMs = parsed.builtAtMs;
    } else if (typeof parsed.builtAt === "string") {
      webBuiltAtMs = parseIso8601UtcMs(parsed.builtAt);
    }
  } catch {
    // ignore
  }

  return { serverVersion, webBuildId, webBuiltAtMs };
}

export function resolveCurrentAppBundlePath(execPath: string = process.execPath): string | null {
  const clean = normalizeWindowsVerbatimPath(execPath);
  if (!clean) return null;
  for (const ancestor of collectAncestors(clean, 12)) {
    if (ancestor.endsWith(".app")) {
      return ancestor;
    }
  }
  return path.dirname(clean);
}

export function isMacAppTranslocated(bundlePath: string | null | undefined): boolean {
  if (!bundlePath) return false;
  return bundlePath.replace(/\\/g, "/").toLowerCase().includes("/apptranslocation/");
}

export function isInstallDirWritable(bundlePath: string | null = resolveCurrentAppBundlePath()): boolean {
  if (!bundlePath) return true;
  if (isMacAppTranslocated(bundlePath)) return false;
  let targetDir: string;
  if (bundlePath.endsWith(".app")) {
    targetDir = path.dirname(bundlePath) || bundlePath;
  } else {
    try {
      const st = fs.statSync(bundlePath);
      targetDir = st.isDirectory() ? bundlePath : path.dirname(bundlePath) || bundlePath;
    } catch {
      targetDir = bundlePath;
    }
  }
  const probe = path.join(targetDir, `.gamestudio-write-probe-${process.pid}-${Date.now()}`);
  try {
    const fd = fs.openSync(probe, "wx");
    fs.closeSync(fd);
    fs.unlinkSync(probe);
    return true;
  } catch {
    return false;
  }
}

export function resolveWebDistDir(opts: {
  explicitEnv?: string | null;
  resourceDir?: string | null;
  studioRoot?: string | null;
  appDir?: string | null;
  exePath?: string | null;
  isPackaged?: boolean;
  isFile?: (p: string) => boolean;
}): string | null {
  const isFile = opts.isFile ?? isFileDefault;
  const candidates: string[] = [];
  const bundledCandidates: string[] = [];
  if (opts.resourceDir) {
    const cleanRes = normalizeWindowsVerbatimPath(opts.resourceDir);
    bundledCandidates.push(joinForPath(cleanRes, "web-dist"));
    bundledCandidates.push(joinForPath(cleanRes, "server-runtime", "apps", "web", "dist"));
  }
  if (opts.exePath) {
    const exeParent = dirnameForPath(normalizeWindowsVerbatimPath(opts.exePath));
    bundledCandidates.push(joinForPath(exeParent, "resources", "web-dist"));
    bundledCandidates.push(joinForPath(exeParent, "resources", "server-runtime", "apps", "web", "dist"));
  }
  if (opts.isPackaged === true) {
    candidates.push(...bundledCandidates);
    if (opts.explicitEnv?.trim()) candidates.push(opts.explicitEnv.trim());
  } else {
    if (opts.explicitEnv?.trim()) candidates.push(opts.explicitEnv.trim());
    candidates.push(...bundledCandidates);
  }
  if (opts.studioRoot) {
    candidates.push(joinForPath(normalizeWindowsVerbatimPath(opts.studioRoot), "apps", "web", "dist"));
  }
  if (opts.appDir) {
    candidates.push(path.resolve(opts.appDir, "../web/dist"));
  }
  for (const dir of candidates) {
    if (isFile(joinForPath(dir, "index.html"))) {
      return dir;
    }
  }
  return null;
}

export function pidFilePath(dataDir: string): string {
  return path.join(dataDir, "gamestudio-server.pid");
}

export function serverLockFilePath(dataDir: string): string {
  return path.join(dataDir, "server.lock");
}

export function daemonLogPath(dataDir: string): string {
  return path.join(dataDir, "server-daemon.log");
}

export function desktopLaunchLogPath(dataDir: string): string {
  return path.join(dataDir, "desktop-launch.log");
}

export function desktopInstanceLockPath(dataDir: string): string {
  return path.join(dataDir, "desktop-instance.json");
}

export function pendingServerUpgradeMarkerPath(dataDir: string): string {
  return path.join(dataDir, "pending-server-upgrade.json");
}

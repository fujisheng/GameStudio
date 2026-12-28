import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import type {
  BuiltinBrowserEngineKind,
  BuiltinBrowserLaunchMode,
  BuiltinBrowserMirrorSource,
  BuiltinBrowserProvisionBody,
  BuiltinBrowserRuntimeInfo,
  BuiltinBrowserViewport,
} from "@gamestudio/protocol";
import { ServiceError } from "../../services/json-helpers.js";

export interface LaunchedIsolatedBrowser {
  wsUrl: string;
  instanceId: string;
  mode: BuiltinBrowserLaunchMode;
  pid?: number;
  stop: () => Promise<void>;
}

interface RuntimeManifestFile {
  engine?: BuiltinBrowserEngineKind;
  version: string;
  platform: string;
  channel: string;
  source: string;
  executableRelPath: string;
  installedAt: number;
}

interface CftDownloadEntry {
  platform?: string;
  url?: string;
}

interface CftMetadataResponse {
  channels?: {
    Stable?: {
      version?: string;
      downloads?: {
        chrome?: CftDownloadEntry[];
        "chrome-headless-shell"?: CftDownloadEntry[];
      };
    };
  };
}

interface NpmMirrorDirEntry {
  name?: string;
  type?: string;
}

export interface ManagedChromiumRuntimeManagerOptions {
  pluginDataDir: string;
  bundledRuntimeDir?: string | null;
  platform?: NodeJS.Platform;
  arch?: string;
  fetchFn?: typeof fetch;
  extractZipFn?: (zipPath: string, destDir: string) => Promise<void>;
  onProgress?: (info: BuiltinBrowserRuntimeInfo) => void;
}

const NPMMIRROR_METADATA_URL =
  "https://registry.npmmirror.com/-/binary/chrome-for-testing/last-known-good-versions-with-downloads.json";
const NPMMIRROR_DIR_URL =
  "https://registry.npmmirror.com/-/binary/chrome-for-testing/";
const NPMMIRROR_CDN_PREFIX =
  "https://cdn.npmmirror.com/binaries/chrome-for-testing/";
const OFFICIAL_METADATA_URL =
  "https://googlechromelabs.github.io/chrome-for-testing/last-known-good-versions-with-downloads.json";
const OFFICIAL_STORAGE_PREFIX =
  "https://storage.googleapis.com/chrome-for-testing-public/";

const ISOLATION_NOTE =
  "完全隔离的独立完整版 Chromium 实例（Chrome for Testing），运行与数据均位于插件专属目录，不探测、不复用也不影响本机已安装的浏览器。";

export function resolveCftPlatformKey(
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch,
): string {
  if (platform === "darwin") {
    return arch === "arm64" ? "mac-arm64" : "mac-x64";
  }
  if (platform === "win32") {
    return arch === "ia32" ? "win32" : "win64";
  }
  if (platform === "linux") {
    return arch === "arm64" ? "linux-arm64" : "linux64";
  }
  return "linux64";
}

function getChromeExecutableName(platform: NodeJS.Platform): string {
  if (platform === "darwin") return "Google Chrome for Testing";
  if (platform === "win32") return "chrome.exe";
  return "chrome";
}

function assertPathInsideRoot(rootDir: string, candidatePath: string): string {
  const resolvedRoot = path.resolve(rootDir);
  const resolvedCandidate = path.resolve(candidatePath);
  if (
    resolvedCandidate !== resolvedRoot &&
    !resolvedCandidate.startsWith(`${resolvedRoot}${path.sep}`)
  ) {
    throw new Error(`Unsafe path escapes managed runtime root: ${candidatePath}`);
  }
  return resolvedCandidate;
}

/** 解析 ZIP Central Directory 条目并严格拦截 Zip-Slip（绝对路径、盘符、..、NUL） */
export function readAndValidateZipEntryNames(zipFilePath: string): string[] {
  const buf = fs.readFileSync(zipFilePath);
  const minEocdSize = 22;
  const maxCommentLen = 65535;
  const searchStart = Math.max(0, buf.length - minEocdSize - maxCommentLen);

  let eocdOffset = -1;
  for (let i = buf.length - minEocdSize; i >= searchStart; i -= 1) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) {
    throw new Error("Invalid zip archive: missing End of Central Directory record");
  }

  const totalEntries = buf.readUInt16LE(eocdOffset + 10);
  const centralDirOffset = buf.readUInt32LE(eocdOffset + 16);
  const names: string[] = [];

  let cursor = centralDirOffset;
  for (let i = 0; i < totalEntries; i += 1) {
    if (cursor + 46 > buf.length || buf.readUInt32LE(cursor) !== 0x02014b50) {
      throw new Error("Invalid zip archive: corrupted Central Directory header");
    }
    const nameLen = buf.readUInt16LE(cursor + 28);
    const extraLen = buf.readUInt16LE(cursor + 30);
    const commentLen = buf.readUInt16LE(cursor + 32);
    const nameStart = cursor + 46;
    const nameEnd = nameStart + nameLen;
    if (nameEnd > buf.length) {
      throw new Error("Invalid zip archive: truncated entry filename");
    }
    const entryName = buf.subarray(nameStart, nameEnd).toString("utf8");

    if (
      entryName.includes("\0") ||
      entryName.startsWith("/") ||
      entryName.startsWith("\\") ||
      /^[A-Za-z]:/.test(entryName)
    ) {
      throw new Error(`Unsafe zip entry rejected (absolute path): ${entryName}`);
    }
    const segments = entryName.split(/[\\/]+/);
    if (segments.some((seg) => seg === "..")) {
      throw new Error(`Unsafe zip entry rejected (path traversal): ${entryName}`);
    }

    names.push(entryName);
    cursor = nameEnd + extraLen + commentLen;
  }
  return names;
}

function findFileRecursively(
  rootDir: string,
  targetFileName: string,
  maxDepth = 6,
  depth = 0,
  predicate?: (fullPath: string) => boolean,
): string | null {
  if (depth > maxDepth || !fs.existsSync(rootDir)) {
    return null;
  }
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(rootDir, { withFileTypes: true });
  } catch {
    return null;
  }
  for (const entry of entries) {
    if (entry.name === "__MACOSX") continue;
    const fullPath = path.join(rootDir, entry.name);
    if (entry.isFile() && entry.name === targetFileName) {
      if (!predicate || predicate(fullPath)) {
        return fullPath;
      }
    }
    if (entry.isDirectory()) {
      const nested = findFileRecursively(
        fullPath,
        targetFileName,
        maxDepth,
        depth + 1,
        predicate,
      );
      if (nested) return nested;
    }
  }
  return null;
}

/** 定位完整版 Chrome for Testing 可执行文件（避免误匹配 macOS Helper / Framework 二进制） */
export function findChromeExecutable(
  rootDir: string,
  platform: NodeJS.Platform,
): string | null {
  if (!fs.existsSync(rootDir)) return null;
  if (platform === "darwin") {
    const appRelPath = path.join(
      "Google Chrome for Testing.app",
      "Contents",
      "MacOS",
      "Google Chrome for Testing",
    );
    const direct = path.join(rootDir, appRelPath);
    if (fs.existsSync(direct) && fs.statSync(direct).isFile()) {
      return direct;
    }
    try {
      for (const entry of fs.readdirSync(rootDir, { withFileTypes: true })) {
        if (!entry.isDirectory() || entry.name === "__MACOSX") continue;
        const nested = path.join(rootDir, entry.name, appRelPath);
        if (fs.existsSync(nested) && fs.statSync(nested).isFile()) {
          return nested;
        }
      }
    } catch {
      // fall through
    }
    const macSuffix = path.join(
      "Google Chrome for Testing.app",
      "Contents",
      "MacOS",
      "Google Chrome for Testing",
    );
    return findFileRecursively(
      rootDir,
      "Google Chrome for Testing",
      6,
      0,
      (fullPath) => fullPath.endsWith(macSuffix),
    );
  }
  const exeName = getChromeExecutableName(platform);
  return findFileRecursively(rootDir, exeName, 5);
}

/** 构建独立 Chrome for Testing 启动参数（纯函数便于单元测试） */
export function buildChromeLaunchArgs(opts: {
  mode: BuiltinBrowserLaunchMode;
  profileDir: string;
  cacheDir: string;
  viewport: BuiltinBrowserViewport;
  initialUrl: string;
}): string[] {
  const args: string[] = [];
  if (opts.mode === "headless") {
    args.push("--headless=new");
  }
  args.push(
    "--remote-debugging-port=0",
    "--remote-debugging-address=127.0.0.1",
    `--user-data-dir=${opts.profileDir}`,
    `--disk-cache-dir=${opts.cacheDir}`,
    `--window-size=${opts.viewport.width},${opts.viewport.height}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-sync",
    "--disable-background-timer-throttling",
    "--disable-renderer-backgrounding",
    "--disable-component-update",
    "--disable-default-apps",
    "--use-mock-keychain",
    "--password-store=basic",
    "--disable-features=Translate,OptimizationHints",
    opts.initialUrl || "about:blank",
  );
  return args;
}

async function defaultExtractZip(
  zipPath: string,
  destDir: string,
  platform: NodeJS.Platform,
): Promise<void> {
  fs.mkdirSync(destDir, { recursive: true });
  if (platform === "win32") {
    try {
      execFileSync("tar", ["-xf", zipPath, "-C", destDir], {
        stdio: "ignore",
        windowsHide: true,
        timeout: 180_000,
      });
      return;
    } catch {
      const safeZip = zipPath.replace(/'/g, "''");
      const safeDest = destDir.replace(/'/g, "''");
      execFileSync(
        "powershell",
        [
          "-NoProfile",
          "-NonInteractive",
          "-WindowStyle",
          "Hidden",
          "-Command",
          `Expand-Archive -LiteralPath '${safeZip}' -DestinationPath '${safeDest}' -Force`,
        ],
        {
          stdio: "ignore",
          windowsHide: true,
          timeout: 240_000,
        },
      );
      return;
    }
  }

  if (platform === "darwin") {
    try {
      // ditto 完整保留 macOS .app bundle 符号链接与可执行权限
      execFileSync("ditto", ["-x", "-k", zipPath, destDir], {
        stdio: "ignore",
        timeout: 180_000,
      });
      return;
    } catch {
      // fallback to unzip below
    }
  }

  execFileSync("unzip", ["-q", "-o", zipPath, "-d", destDir], {
    stdio: "ignore",
    windowsHide: true,
    timeout: 180_000,
  });
}

function compareSemverSegments(a: string, b: string): number {
  const pa = a.split(".").map((n) => Number.parseInt(n, 10) || 0);
  const pb = b.split(".").map((n) => Number.parseInt(n, 10) || 0);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i += 1) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

interface MirrorPlanStep {
  name: string;
  metadataUrls: string[];
  dirFallbackUrl?: string;
  rewriteUrl: (url: string) => string;
  buildVersionUrl: (version: string, cftPlatform: string) => string;
}

function isBlockedIpv4Octets(a: number, b: number, c: number, d: number): boolean {
  if ([a, b, c, d].some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local & cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return true; // 192.0.0.0/24, 192.0.2.0/24
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15
  if (a >= 224) return true; // multicast & reserved
  return false;
}

function isBlockedIpHost(host: string): boolean {
  const ipVer = net.isIP(host);
  if (ipVer === 4) {
    const parts = host.split(".").map((s) => Number.parseInt(s, 10));
    return parts.length !== 4 || isBlockedIpv4Octets(parts[0]!, parts[1]!, parts[2]!, parts[3]!);
  }
  if (ipVer === 6) {
    const lower = host.toLowerCase();
    if (lower === "::" || lower === "::1" || lower === "0:0:0:0:0:0:0:0" || lower === "0:0:0:0:0:0:0:1") {
      return true;
    }
    const mappedDotted = /^::ffff:(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/i.exec(lower);
    if (mappedDotted) {
      return isBlockedIpv4Octets(
        Number.parseInt(mappedDotted[1]!, 10),
        Number.parseInt(mappedDotted[2]!, 10),
        Number.parseInt(mappedDotted[3]!, 10),
        Number.parseInt(mappedDotted[4]!, 10),
      );
    }
    const mappedHex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i.exec(lower);
    if (mappedHex) {
      const hi = Number.parseInt(mappedHex[1]!, 16);
      const lo = Number.parseInt(mappedHex[2]!, 16);
      return isBlockedIpv4Octets((hi >> 8) & 0xff, hi & 0xff, (lo >> 8) & 0xff, lo & 0xff);
    }
    const firstGroup = lower.split(":")[0] ?? "";
    const firstVal = firstGroup ? Number.parseInt(firstGroup, 16) : 0;
    if ((firstVal & 0xfe00) === 0xfc00) return true; // fc00::/7 ULA
    if ((firstVal & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
    if ((firstVal & 0xff00) === 0xff00) return true; // ff00::/8 multicast
    if (lower.startsWith("64:ff9b:")) return true; // NAT64
    return false;
  }
  return false;
}

/** Strict SSRF guard for custom Chromium mirror URLs: HTTPS public hosts only. */
export function validateCustomMirrorUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim().replace(/\/+$/, "");
  if (!trimmed) {
    throw new ServiceError("自定义镜像源未填写 Base URL", 400, "INVALID_MIRROR_URL");
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new ServiceError("自定义镜像地址格式无效", 400, "INVALID_MIRROR_URL");
  }
  if (parsed.protocol !== "https:") {
    throw new ServiceError("自定义镜像地址必须使用 https:// 协议", 400, "INVALID_MIRROR_URL");
  }
  if (parsed.username || parsed.password) {
    throw new ServiceError("自定义镜像地址不允许包含用户名或密码", 400, "INVALID_MIRROR_URL");
  }
  const rawHost = parsed.hostname.toLowerCase().replace(/\.+$/, "");
  const unbracketed =
    rawHost.startsWith("[") && rawHost.endsWith("]")
      ? rawHost.slice(1, -1)
      : rawHost;
  if (!unbracketed) {
    throw new ServiceError("自定义镜像地址缺少主机名", 400, "INVALID_MIRROR_URL");
  }
  if (
    unbracketed === "localhost" ||
    unbracketed.endsWith(".localhost") ||
    unbracketed.endsWith(".local") ||
    unbracketed.endsWith(".internal") ||
    unbracketed === "metadata" ||
    unbracketed === "instance-data" ||
    unbracketed === "metadata.google.internal"
  ) {
    throw new ServiceError("禁止使用本机或内网域名作为自定义镜像地址", 400, "INVALID_MIRROR_URL");
  }
  if (isBlockedIpHost(unbracketed)) {
    throw new ServiceError("禁止使用回环、内网或云元数据 IP 作为自定义镜像地址", 400, "INVALID_MIRROR_URL");
  }
  return trimmed;
}

function killChromiumProcessTree(
  child: ChildProcess,
  platform: NodeJS.Platform,
  signal: NodeJS.Signals,
): void {
  const pid = child.pid;
  if (!pid) {
    try {
      child.kill(signal);
    } catch {
      // ignore
    }
    return;
  }
  if (platform === "win32") {
    try {
      execFileSync("taskkill", ["/PID", String(pid), "/T", "/F"], {
        stdio: "ignore",
        windowsHide: true,
      });
    } catch {
      try {
        child.kill(signal);
      } catch {
        // ignore
      }
    }
    return;
  }
  try {
    process.kill(-pid, signal);
  } catch {
    try {
      child.kill(signal);
    } catch {
      // ignore
    }
  }
}

function buildMirrorPlan(
  mirror: BuiltinBrowserMirrorSource,
  customMirrorUrl?: string | null,
): MirrorPlanStep[] {
  if (mirror === "custom") {
    const cleanCustom = validateCustomMirrorUrl(customMirrorUrl ?? "");
    return [
      {
        name: "custom",
        metadataUrls: [
          cleanCustom.endsWith(".json")
            ? cleanCustom
            : `${cleanCustom}/last-known-good-versions-with-downloads.json`,
        ],
        rewriteUrl: (url) => {
          if (cleanCustom.endsWith(".json")) return url;
          return url.startsWith(OFFICIAL_STORAGE_PREFIX)
            ? `${cleanCustom}/${url.slice(OFFICIAL_STORAGE_PREFIX.length)}`
            : url;
        },
        buildVersionUrl: (version, cftPlatform) =>
          cleanCustom.endsWith(".json")
            ? `${OFFICIAL_STORAGE_PREFIX}${version}/${cftPlatform}/chrome-${cftPlatform}.zip`
            : `${cleanCustom}/${version}/${cftPlatform}/chrome-${cftPlatform}.zip`,
      },
    ];
  }
  const npmmirror: MirrorPlanStep = {
    name: "npmmirror",
    // npmmirror 目前已移除 metadata JSON（返回 404），优先尝试镜像 JSON，失败时回退官方 JSON（仅 ~20KB）并仍走 npmmirror CDN 下载大包
    metadataUrls: [NPMMIRROR_METADATA_URL, OFFICIAL_METADATA_URL],
    dirFallbackUrl: NPMMIRROR_DIR_URL,
    rewriteUrl: (url: string) =>
      url.startsWith(OFFICIAL_STORAGE_PREFIX)
        ? `${NPMMIRROR_CDN_PREFIX}${url.slice(OFFICIAL_STORAGE_PREFIX.length)}`
        : url,
    buildVersionUrl: (version, cftPlatform) =>
      `${NPMMIRROR_CDN_PREFIX}${version}/${cftPlatform}/chrome-${cftPlatform}.zip`,
  };
  const official: MirrorPlanStep = {
    name: "official",
    metadataUrls: [OFFICIAL_METADATA_URL],
    rewriteUrl: (url: string) => url,
    buildVersionUrl: (version, cftPlatform) =>
      `${OFFICIAL_STORAGE_PREFIX}${version}/${cftPlatform}/chrome-${cftPlatform}.zip`,
  };
  if (mirror === "npmmirror") return [npmmirror];
  if (mirror === "official") return [official];
  return [npmmirror, official];
}

function computeDirSizeBytes(rootDir: string, maxFiles = 2000): number {
  if (!fs.existsSync(rootDir)) return 0;
  let total = 0;
  let visited = 0;
  const stack: string[] = [rootDir];
  while (stack.length > 0 && visited < maxFiles) {
    const dir = stack.pop()!;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (visited >= maxFiles) break;
      const fullPath = path.join(dir, entry.name);
      if (entry.isFile()) {
        visited += 1;
        try {
          total += fs.statSync(fullPath).size;
        } catch {
          // ignore transient lock/temp files
        }
      } else if (entry.isDirectory()) {
        stack.push(fullPath);
      }
    }
  }
  return total;
}

function removeStaleSingletonLocks(profileDir: string): void {
  for (const name of ["SingletonLock", "SingletonSocket", "SingletonCookie"]) {
    try {
      fs.rmSync(path.join(profileDir, name), { force: true });
    } catch {
      // ignore
    }
  }
}

/**
 * 插件自有独立隔离 Chromium 运行时管理器（完整版 Chrome for Testing `chrome`）：
 * - 所有内核文件、Profile、缓存、临时目录与截图严格隔离在 pluginDataDir 内；
 * - 零探测、零调用本机已安装的 Chrome / Edge / 第三方浏览器。
 */
export class ManagedChromiumRuntimeManager {
  readonly pluginDataDir: string;
  readonly runtimeDir: string;
  readonly manifestPath: string;
  readonly profilesRoot: string;
  readonly defaultProfileDir: string;
  readonly cacheDir: string;
  readonly downloadsDir: string;
  readonly tmpDir: string;
  readonly screenshotsDir: string;

  private readonly platform: NodeJS.Platform;
  private readonly arch: string;
  private readonly cftPlatform: string;
  private readonly bundledRuntimeDir: string | null;
  private readonly fetchFn: typeof fetch;
  private readonly extractZipFn: (zipPath: string, destDir: string) => Promise<void>;
  private readonly onProgress?: (info: BuiltinBrowserRuntimeInfo) => void;

  private activeProvisionPromise: Promise<BuiltinBrowserRuntimeInfo> | null = null;
  private activeAbortController: AbortController | null = null;
  private transientState: {
    status: BuiltinBrowserRuntimeInfo["status"];
    source: string | null;
    progressPercent: number;
    downloadedBytes: number;
    totalBytes: number | null;
    error: string | null;
  } | null = null;

  constructor(options: ManagedChromiumRuntimeManagerOptions) {
    this.pluginDataDir = path.resolve(options.pluginDataDir);
    this.runtimeDir = path.join(this.pluginDataDir, "runtime");
    this.manifestPath = path.join(this.runtimeDir, "runtime-manifest.json");
    this.profilesRoot = path.join(this.pluginDataDir, "profiles");
    this.defaultProfileDir = path.join(this.profilesRoot, "default");
    this.cacheDir = path.join(this.pluginDataDir, "cache");
    this.downloadsDir = path.join(this.pluginDataDir, "downloads");
    this.tmpDir = path.join(this.pluginDataDir, "tmp");
    this.screenshotsDir = path.join(this.pluginDataDir, "screenshots");

    this.platform = options.platform ?? process.platform;
    this.arch = options.arch ?? process.arch;
    this.cftPlatform = resolveCftPlatformKey(this.platform, this.arch);
    this.bundledRuntimeDir = options.bundledRuntimeDir
      ? path.resolve(options.bundledRuntimeDir)
      : null;
    this.fetchFn = options.fetchFn ?? globalThis.fetch;
    this.extractZipFn =
      options.extractZipFn ??
      ((zipPath, destDir) => defaultExtractZip(zipPath, destDir, this.platform));
    this.onProgress = options.onProgress;
  }

  getProfileSizeBytes(): number {
    return computeDirSizeBytes(this.defaultProfileDir);
  }

  /** 仅检查插件私有目录（及显式预置资源目录），绝不扫描本机任何已安装浏览器 */
  inspect(): BuiltinBrowserRuntimeInfo {
    if (this.transientState) {
      return {
        status: this.transientState.status,
        ready: false,
        engine: "chrome",
        managedDir: this.runtimeDir,
        executablePath: null,
        version: null,
        platform: this.cftPlatform,
        channel: "Stable",
        source: this.transientState.source,
        progressPercent: this.transientState.progressPercent,
        downloadedBytes: this.transientState.downloadedBytes,
        totalBytes: this.transientState.totalBytes,
        error: this.transientState.error,
        isolationNote: ISOLATION_NOTE,
      };
    }

    if (fs.existsSync(this.manifestPath)) {
      try {
        const raw = JSON.parse(
          fs.readFileSync(this.manifestPath, "utf8"),
        ) as RuntimeManifestFile;
        // 旧版 chrome-headless-shell 清单视为未就绪，触发自动升级到完整版 Chrome for Testing
        const isFullChrome =
          raw.engine === "chrome" &&
          typeof raw.executableRelPath === "string" &&
          raw.executableRelPath.trim().length > 0 &&
          !raw.executableRelPath.includes("chrome-headless-shell");
        if (isFullChrome) {
          const candidate = assertPathInsideRoot(
            this.runtimeDir,
            path.join(this.runtimeDir, raw.executableRelPath),
          );
          if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
            return {
              status: "ready",
              ready: true,
              engine: "chrome",
              managedDir: this.runtimeDir,
              executablePath: candidate,
              version: raw.version,
              platform: raw.platform,
              channel: raw.channel || "Stable",
              source: raw.source,
              progressPercent: 100,
              downloadedBytes: 0,
              totalBytes: null,
              error: null,
              isolationNote: ISOLATION_NOTE,
            };
          }
        }
      } catch {
        // 清单损坏时回退未准备态，等待自动重新准备
      }
    }

    // 仅支持显式随包附带的只读预置目录（仅接受完整 Chrome）
    if (this.bundledRuntimeDir && fs.existsSync(this.bundledRuntimeDir)) {
      const found = findChromeExecutable(this.bundledRuntimeDir, this.platform);
      if (found) {
        return {
          status: "ready",
          ready: true,
          engine: "chrome",
          managedDir: this.bundledRuntimeDir,
          executablePath: found,
          version: "bundled",
          platform: this.cftPlatform,
          channel: "Stable",
          source: "bundled",
          progressPercent: 100,
          downloadedBytes: 0,
          totalBytes: null,
          error: null,
          isolationNote: ISOLATION_NOTE,
        };
      }
    }

    return {
      status: "not_installed",
      ready: false,
      engine: "chrome",
      managedDir: this.runtimeDir,
      executablePath: null,
      version: null,
      platform: this.cftPlatform,
      channel: "Stable",
      source: null,
      progressPercent: 0,
      downloadedBytes: 0,
      totalBytes: null,
      error: null,
      isolationNote: ISOLATION_NOTE,
    };
  }

  private emitProgress(
    next: NonNullable<ManagedChromiumRuntimeManager["transientState"]>,
  ): void {
    this.transientState = next;
    this.onProgress?.(this.inspect());
  }

  private async resolveChromeDownload(
    step: MirrorPlanStep,
    requestedVersion: string | undefined,
    signal: AbortSignal,
  ): Promise<{ version: string; downloadUrl: string }> {
    const cleanRequested = requestedVersion?.trim();
    if (cleanRequested) {
      return {
        version: cleanRequested,
        downloadUrl: step.buildVersionUrl(cleanRequested, this.cftPlatform),
      };
    }

    let lastMetaError: Error | null = null;
    for (const metadataUrl of step.metadataUrls) {
      try {
        const metaRes = await this.fetchFn(metadataUrl, { signal });
        if (!metaRes.ok) {
          lastMetaError = new Error(
            `获取独立内核版本清单失败 (${step.name}): HTTP ${metaRes.status}`,
          );
          continue;
        }
        const metadata = (await metaRes.json()) as CftMetadataResponse;
        const stable = metadata.channels?.Stable;
        const version = stable?.version?.trim();
        const candidates = stable?.downloads?.chrome ?? [];
        const match = candidates.find((item) => item.platform === this.cftPlatform);
        if (version && match?.url) {
          return {
            version,
            downloadUrl: step.rewriteUrl(match.url),
          };
        }
        lastMetaError = new Error(
          `镜像源 ${step.name} 未提供适用于平台 ${this.cftPlatform} 的完整版 Chrome for Testing`,
        );
      } catch (err) {
        lastMetaError = err instanceof Error ? err : new Error(String(err));
      }
    }

    if (step.dirFallbackUrl) {
      try {
        const dirRes = await this.fetchFn(step.dirFallbackUrl, { signal });
        if (dirRes.ok) {
          const entries = (await dirRes.json()) as NpmMirrorDirEntry[];
          const versions = entries
            .filter(
              (entry) =>
                entry.type === "dir" &&
                typeof entry.name === "string" &&
                /^\d+\.\d+\.\d+\.\d+\/?$/.test(entry.name),
            )
            .map((entry) => entry.name!.replace(/\/+$/, ""))
            .sort((a, b) => compareSemverSegments(b, a));
          const latest = versions[0];
          if (latest) {
            return {
              version: latest,
              downloadUrl: step.buildVersionUrl(latest, this.cftPlatform),
            };
          }
        }
      } catch (err) {
        lastMetaError = err instanceof Error ? err : new Error(String(err));
      }
    }

    throw (
      lastMetaError ??
      new Error(
        `镜像源 ${step.name} 无法解析适用于平台 ${this.cftPlatform} 的完整版 Chrome for Testing`,
      )
    );
  }

  /** 下载并安全解压插件自有完整版 Chrome for Testing（防 Zip-Slip、并发去重、镜像回退） */
  async provision(
    options: BuiltinBrowserProvisionBody = { forceReinstall: false },
  ): Promise<BuiltinBrowserRuntimeInfo> {
    if (!options.forceReinstall) {
      const current = this.inspect();
      if (current.ready) {
        return current;
      }
    }
    if (this.activeProvisionPromise) {
      return this.activeProvisionPromise;
    }

    const controller = new AbortController();
    this.activeAbortController = controller;
    const mirror = options.mirror ?? "auto";

    this.activeProvisionPromise = (async () => {
      fs.mkdirSync(this.runtimeDir, { recursive: true });
      fs.mkdirSync(this.downloadsDir, { recursive: true });
      fs.mkdirSync(this.tmpDir, { recursive: true });

      const plan = buildMirrorPlan(mirror, options.customMirrorUrl);
      let lastError: Error | null = null;

      for (const step of plan) {
        const tempZipPath = path.join(
          this.downloadsDir,
          `cft-chrome-${crypto.randomUUID()}.zip`,
        );
        const tempExtractDir = path.join(
          this.tmpDir,
          `extract-${crypto.randomUUID()}`,
        );
        try {
          this.emitProgress({
            status: "downloading",
            source: step.name,
            progressPercent: 1,
            downloadedBytes: 0,
            totalBytes: null,
            error: null,
          });

          const { version, downloadUrl } = await this.resolveChromeDownload(
            step,
            options.version,
            controller.signal,
          );
          if (step.name === "custom") {
            validateCustomMirrorUrl(downloadUrl);
          }

          const zipRes = await this.fetchFn(downloadUrl, {
            signal: controller.signal,
          });
          if (!zipRes.ok) {
            throw new Error(
              `下载独立内核压缩包失败 (${step.name}): HTTP ${zipRes.status}`,
            );
          }

          const contentLenHeader = zipRes.headers.get("content-length");
          const totalBytes = contentLenHeader
            ? Number.parseInt(contentLenHeader, 10) || null
            : null;
          let downloadedBytes = 0;

          if (zipRes.body) {
            const reader = zipRes.body.getReader();
            const fd = fs.openSync(tempZipPath, "w");
            let lastEmit = 0;
            try {
              while (true) {
                const { done, value } = await reader.read();
                if (done) break;
                if (value && value.byteLength > 0) {
                  fs.writeSync(fd, value);
                  downloadedBytes += value.byteLength;
                  const now = Date.now();
                  if (now - lastEmit > 150) {
                    lastEmit = now;
                    const pct = totalBytes
                      ? Math.min(88, Math.round((downloadedBytes / totalBytes) * 85) + 2)
                      : 35;
                    this.emitProgress({
                      status: "downloading",
                      source: step.name,
                      progressPercent: pct,
                      downloadedBytes,
                      totalBytes,
                      error: null,
                    });
                  }
                }
              }
            } finally {
              fs.closeSync(fd);
            }
          } else {
            const buf = Buffer.from(await zipRes.arrayBuffer());
            fs.writeFileSync(tempZipPath, buf);
            downloadedBytes = buf.length;
          }

          // 解压前强制校验 ZIP 条目防 Zip-Slip 路径穿越
          readAndValidateZipEntryNames(tempZipPath);

          this.emitProgress({
            status: "extracting",
            source: step.name,
            progressPercent: 92,
            downloadedBytes,
            totalBytes: totalBytes ?? downloadedBytes,
            error: null,
          });

          fs.mkdirSync(tempExtractDir, { recursive: true });
          await this.extractZipFn(tempZipPath, tempExtractDir);

          const extractedExe = findChromeExecutable(tempExtractDir, this.platform);
          if (!extractedExe) {
            throw new Error(
              `解压后未找到完整版 Chrome 可执行文件 ${getChromeExecutableName(this.platform)}`,
            );
          }

          const targetVersionDir = assertPathInsideRoot(
            this.runtimeDir,
            path.join(this.runtimeDir, `chrome-${this.cftPlatform}-${version}`),
          );
          fs.rmSync(targetVersionDir, { recursive: true, force: true });

          // 过滤 __MACOSX，保留完整顶层目录（含 macOS .app bundle / framework / dylib）
          const nonMacChildren = fs
            .readdirSync(tempExtractDir)
            .filter((name) => name !== "__MACOSX");
          const moveSrc =
            nonMacChildren.length === 1 &&
            fs.statSync(path.join(tempExtractDir, nonMacChildren[0]!)).isDirectory()
              ? path.join(tempExtractDir, nonMacChildren[0]!)
              : tempExtractDir;
          try {
            fs.renameSync(moveSrc, targetVersionDir);
          } catch (renameErr) {
            const errCode = (renameErr as NodeJS.ErrnoException)?.code;
            if (errCode === "EXDEV") {
              fs.cpSync(moveSrc, targetVersionDir, {
                recursive: true,
                verbatimSymlinks: true,
              });
              fs.rmSync(moveSrc, { recursive: true, force: true });
            } else {
              throw renameErr;
            }
          }

          const finalExe = findChromeExecutable(targetVersionDir, this.platform);
          if (!finalExe) {
            throw new Error(
              `迁入运行目录后未找到完整版 Chrome 可执行文件 ${getChromeExecutableName(this.platform)}`,
            );
          }
          if (this.platform !== "win32") {
            fs.chmodSync(finalExe, 0o755);
          }

          const manifest: RuntimeManifestFile = {
            engine: "chrome",
            version,
            platform: this.cftPlatform,
            channel: "Stable",
            source: step.name,
            executableRelPath: path.relative(this.runtimeDir, finalExe),
            installedAt: Date.now(),
          };
          fs.writeFileSync(
            this.manifestPath,
            JSON.stringify(manifest, null, 2),
            "utf8",
          );
          this.cleanupSupersededRuntimeDirs(targetVersionDir);

          this.transientState = null;
          const finalInfo = this.inspect();
          this.onProgress?.(finalInfo);
          return finalInfo;
        } catch (err) {
          if (err instanceof ServiceError && err.code === "INVALID_MIRROR_URL") {
            throw err;
          }
          lastError = err instanceof Error ? err : new Error(String(err));
          if (/unsafe zip|path traversal|absolute path/i.test(lastError.message)) {
            this.transientState = {
              status: "error",
              source: step.name,
              progressPercent: 0,
              downloadedBytes: 0,
              totalBytes: null,
              error: lastError.message,
            };
            this.onProgress?.(this.inspect());
            throw lastError;
          }
        } finally {
          fs.rmSync(tempZipPath, { force: true });
          fs.rmSync(tempExtractDir, { recursive: true, force: true });
        }
      }

      const finalMsg =
        lastError?.message ?? "准备插件自有完整版 Chrome for Testing 内核失败";
      this.transientState = {
        status: "error",
        source: null,
        progressPercent: 0,
        downloadedBytes: 0,
        totalBytes: null,
        error: finalMsg,
      };
      this.onProgress?.(this.inspect());
      throw lastError ?? new Error(finalMsg);
    })();

    try {
      return await this.activeProvisionPromise;
    } finally {
      this.activeProvisionPromise = null;
      this.activeAbortController = null;
    }
  }

  cancelProvision(): void {
    this.activeAbortController?.abort();
  }

  private cleanupSupersededRuntimeDirs(activeVersionDir: string): void {
    const keepDirName = path.basename(activeVersionDir);
    const manifestFileName = path.basename(this.manifestPath);
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(this.runtimeDir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name === keepDirName || entry.name === manifestFileName) {
        continue;
      }
      if (!entry.isDirectory()) continue;
      try {
        const candidate = assertPathInsideRoot(
          this.runtimeDir,
          path.join(this.runtimeDir, entry.name),
        );
        fs.rmSync(candidate, { recursive: true, force: true });
      } catch {
        // 清理历史目录失败不阻断已成功安装的内核
      }
    }
  }

  /** 启动插件自有独立隔离浏览器子进程（支持 headless=new 后台无头 与 headed 可见登录窗口） */
  async launchProcess(opts: {
    executablePath: string;
    initialUrl: string;
    viewport: BuiltinBrowserViewport;
    mode?: BuiltinBrowserLaunchMode;
    onExit?: (code: number | null, signal: NodeJS.Signals | null) => void;
  }): Promise<LaunchedIsolatedBrowser> {
    const mode: BuiltinBrowserLaunchMode = opts.mode ?? "headless";
    fs.mkdirSync(this.defaultProfileDir, { recursive: true });
    fs.mkdirSync(this.cacheDir, { recursive: true });
    fs.mkdirSync(this.tmpDir, { recursive: true });

    const instanceId = `browser-iso-${crypto.randomBytes(4).toString("hex")}`;
    const args = buildChromeLaunchArgs({
      mode,
      profileDir: this.defaultProfileDir,
      cacheDir: this.cacheDir,
      viewport: opts.viewport,
      initialUrl: opts.initialUrl || "about:blank",
    });

    const isolatedEnv: NodeJS.ProcessEnv = { ...process.env };
    isolatedEnv.TMPDIR = this.tmpDir;
    isolatedEnv.TEMP = this.tmpDir;
    isolatedEnv.TMP = this.tmpDir;
    delete isolatedEnv.CHROME_EXECUTABLE;

    const child: ChildProcess = spawn(opts.executablePath, args, {
      stdio: ["ignore", "pipe", "pipe"],
      detached: this.platform !== "win32",
      windowsHide: mode === "headless",
      env: isolatedEnv,
    });

    const MAX_STARTUP_BUF = 16 * 1024;
    const wsUrl = await new Promise<string>((resolve, reject) => {
      let stderrBuf = "";
      let settled = false;
      let timer: ReturnType<typeof setTimeout> | null = null;

      const cleanupStartupListeners = () => {
        if (timer) {
          clearTimeout(timer);
          timer = null;
        }
        child.stderr?.off("data", checkBuf);
        child.stdout?.off("data", checkBuf);
        child.stderr?.resume();
        child.stdout?.resume();
        stderrBuf = "";
      };

      const checkBuf = (chunk: Buffer | string) => {
        if (settled) return;
        stderrBuf += chunk.toString("utf8");
        if (stderrBuf.length > MAX_STARTUP_BUF) {
          stderrBuf = stderrBuf.slice(-MAX_STARTUP_BUF);
        }
        const m = stderrBuf.match(/DevTools listening on (ws:\/\/[^\s]+)/);
        if (m?.[1]) {
          settled = true;
          cleanupStartupListeners();
          resolve(m[1]);
        }
      };

      timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          const tail = stderrBuf.slice(-400);
          cleanupStartupListeners();
          killChromiumProcessTree(child, this.platform, "SIGTERM");
          if (this.platform !== "win32") {
            const killTimer = setTimeout(() => {
              if (child.exitCode === null && child.signalCode === null) {
                killChromiumProcessTree(child, this.platform, "SIGKILL");
              }
            }, 1_500);
            killTimer.unref?.();
            child.once("exit", () => clearTimeout(killTimer));
          }
          reject(
            new Error(
              `独立 Chromium 内核未在 15 秒内暴露 CDP 端口。输出摘要: ${tail}`,
            ),
          );
        }
      }, 15_000);
      timer.unref?.();

      child.stderr?.on("data", checkBuf);
      child.stdout?.on("data", checkBuf);
      child.once("error", (err) => {
        if (!settled) {
          settled = true;
          cleanupStartupListeners();
          reject(err);
        }
      });
      child.once("exit", (code) => {
        if (!settled) {
          settled = true;
          const tail = stderrBuf.slice(-400);
          cleanupStartupListeners();
          reject(
            new Error(
              `独立 Chromium 内核提前退出 (code=${String(code)}): ${tail}`,
            ),
          );
        }
      });
    });

    if (opts.onExit) {
      child.once("exit", (code, signal) => {
        opts.onExit?.(code, signal);
      });
    }

    return {
      wsUrl,
      instanceId,
      mode,
      pid: child.pid,
      stop: async () => {
        if (child.exitCode !== null || child.signalCode !== null) {
          removeStaleSingletonLocks(this.defaultProfileDir);
          return;
        }
        if (this.platform === "win32" && child.pid) {
          killChromiumProcessTree(child, this.platform, "SIGTERM");
          removeStaleSingletonLocks(this.defaultProfileDir);
          return;
        }
        let forcedKill = false;
        await new Promise<void>((resolve) => {
          const killTimer = setTimeout(() => {
            forcedKill = true;
            if (child.exitCode === null && child.signalCode === null) {
              killChromiumProcessTree(child, this.platform, "SIGKILL");
            }
            resolve();
          }, 2_500);
          killTimer.unref?.();
          child.once("exit", () => {
            clearTimeout(killTimer);
            resolve();
          });
          killChromiumProcessTree(child, this.platform, "SIGTERM");
        });
        if (forcedKill) {
          removeStaleSingletonLocks(this.defaultProfileDir);
        }
      },
    };
  }

  /** 清空独立 Profile 与缓存目录，绝不影响本机任何浏览器 */
  resetProfile(): string {
    fs.rmSync(this.defaultProfileDir, { recursive: true, force: true });
    fs.rmSync(this.cacheDir, { recursive: true, force: true });
    fs.mkdirSync(this.defaultProfileDir, { recursive: true });
    fs.mkdirSync(this.cacheDir, { recursive: true });
    return this.defaultProfileDir;
  }

  /** 移除插件下载的独立便携内核二进制与缓存包 */
  removeRuntime(): void {
    this.cancelProvision();
    this.transientState = null;
    fs.rmSync(this.runtimeDir, { recursive: true, force: true });
    fs.rmSync(this.downloadsDir, { recursive: true, force: true });
  }
}

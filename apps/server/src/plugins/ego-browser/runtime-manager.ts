import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type {
  EgoBrowserMirrorSource,
  EgoBrowserProvisionBody,
  EgoBrowserRuntimeInfo,
  EgoBrowserViewport,
} from "@gamestudio/protocol";

export interface LaunchedIsolatedBrowser {
  wsUrl: string;
  instanceId: string;
  stop: () => Promise<void>;
}

interface RuntimeManifestFile {
  version: string;
  platform: string;
  channel: string;
  source: string;
  executableRelPath: string;
  installedAt: number;
}

interface CftMetadataResponse {
  channels?: {
    Stable?: {
      version?: string;
      downloads?: {
        "chrome-headless-shell"?: Array<{
          platform?: string;
          url?: string;
        }>;
      };
    };
  };
}

export interface ManagedChromiumRuntimeManagerOptions {
  pluginDataDir: string;
  bundledRuntimeDir?: string | null;
  platform?: NodeJS.Platform;
  arch?: string;
  fetchFn?: typeof fetch;
  extractZipFn?: (zipPath: string, destDir: string) => Promise<void>;
  onProgress?: (info: EgoBrowserRuntimeInfo) => void;
}

const NPMMIRROR_METADATA_URL =
  "https://registry.npmmirror.com/-/binary/chrome-for-testing/last-known-good-versions-with-downloads.json";
const NPMMIRROR_CDN_PREFIX =
  "https://cdn.npmmirror.com/binaries/chrome-for-testing/";
const OFFICIAL_METADATA_URL =
  "https://googlechromelabs.github.io/chrome-for-testing/last-known-good-versions-with-downloads.json";
const OFFICIAL_STORAGE_PREFIX =
  "https://storage.googleapis.com/chrome-for-testing-public/";

const ISOLATION_NOTE =
  "完全隔离的独立 Chromium 实例（Chrome for Testing），运行与数据均位于插件专属目录，不探测、不复用也不影响本机已安装的浏览器。";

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
  return "linux64";
}

function getExecutableName(platform: NodeJS.Platform): string {
  return platform === "win32"
    ? "chrome-headless-shell.exe"
    : "chrome-headless-shell";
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
  maxDepth = 5,
  depth = 0,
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
    const fullPath = path.join(rootDir, entry.name);
    if (entry.isFile() && entry.name === targetFileName) {
      return fullPath;
    }
    if (entry.isDirectory()) {
      const nested = findFileRecursively(fullPath, targetFileName, maxDepth, depth + 1);
      if (nested) return nested;
    }
  }
  return null;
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
        timeout: 120_000,
      });
      return;
    } catch {
      const safeZip = zipPath.replace(/'/g, "''");
      const safeDest = destDir.replace(/'/g, "''");
      execFileSync(
        "powershell",
        [
          "-NoProfile",
          "-Command",
          `Expand-Archive -LiteralPath '${safeZip}' -DestinationPath '${safeDest}' -Force`,
        ],
        {
          stdio: "ignore",
          windowsHide: true,
          timeout: 180_000,
        },
      );
      return;
    }
  }

  execFileSync("unzip", ["-q", "-o", zipPath, "-d", destDir], {
    stdio: "ignore",
    windowsHide: true,
    timeout: 120_000,
  });
}

function buildMirrorPlan(
  mirror: EgoBrowserMirrorSource,
  customMirrorUrl?: string | null,
): Array<{ name: string; metadataUrl: string; rewriteUrl: (url: string) => string }> {
  const cleanCustom = customMirrorUrl?.trim().replace(/\/+$/, "");
  if (mirror === "custom") {
    if (!cleanCustom) {
      throw new Error("自定义镜像源未填写 Base URL");
    }
    return [
      {
        name: "custom",
        metadataUrl: cleanCustom.endsWith(".json")
          ? cleanCustom
          : `${cleanCustom}/last-known-good-versions-with-downloads.json`,
        rewriteUrl: (url) => {
          if (cleanCustom.endsWith(".json")) return url;
          return url.startsWith(OFFICIAL_STORAGE_PREFIX)
            ? `${cleanCustom}/${url.slice(OFFICIAL_STORAGE_PREFIX.length)}`
            : url;
        },
      },
    ];
  }
  const npmmirror = {
    name: "npmmirror",
    metadataUrl: NPMMIRROR_METADATA_URL,
    rewriteUrl: (url: string) =>
      url.startsWith(OFFICIAL_STORAGE_PREFIX)
        ? `${NPMMIRROR_CDN_PREFIX}${url.slice(OFFICIAL_STORAGE_PREFIX.length)}`
        : url,
  };
  const official = {
    name: "official",
    metadataUrl: OFFICIAL_METADATA_URL,
    rewriteUrl: (url: string) => url,
  };
  if (mirror === "npmmirror") return [npmmirror];
  if (mirror === "official") return [official];
  return [npmmirror, official];
}

/**
 * 插件自有独立隔离 Chromium 运行时管理器：
 * - 所有内核文件、Profile、缓存、临时目录与截图严格隔离在 pluginDataDir 内；
 * - 零探测、零调用本机已安装的 Chrome / Edge / Ego Lite。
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
  private readonly onProgress?: (info: EgoBrowserRuntimeInfo) => void;

  private activeProvisionPromise: Promise<EgoBrowserRuntimeInfo> | null = null;
  private activeAbortController: AbortController | null = null;
  private transientState: {
    status: EgoBrowserRuntimeInfo["status"];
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

  /** 仅检查插件私有目录（及显式预置资源目录），绝不扫描本机任何已安装浏览器 */
  inspect(): EgoBrowserRuntimeInfo {
    if (this.transientState) {
      return {
        status: this.transientState.status,
        ready: false,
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
        const candidate = assertPathInsideRoot(
          this.runtimeDir,
          path.join(this.runtimeDir, raw.executableRelPath),
        );
        if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
          return {
            status: "ready",
            ready: true,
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
      } catch {
        // 清单损坏时回退未准备态，等待用户重新准备
      }
    }

    // 仅支持显式随包附带的只读预置目录
    if (this.bundledRuntimeDir && fs.existsSync(this.bundledRuntimeDir)) {
      const exeName = getExecutableName(this.platform);
      const found = findFileRecursively(this.bundledRuntimeDir, exeName, 4);
      if (found) {
        return {
          status: "ready",
          ready: true,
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

  private emitProgress(next: NonNullable<ManagedChromiumRuntimeManager["transientState"]>): void {
    this.transientState = next;
    this.onProgress?.(this.inspect());
  }

  /** 下载并安全解压插件自有独立便携内核（防 Zip-Slip、并发去重、支持镜像回退） */
  async provision(
    options: EgoBrowserProvisionBody = { forceReinstall: false },
  ): Promise<EgoBrowserRuntimeInfo> {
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
          `cft-${crypto.randomUUID()}.zip`,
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

          const metaRes = await this.fetchFn(step.metadataUrl, {
            signal: controller.signal,
          });
          if (!metaRes.ok) {
            throw new Error(
              `获取独立内核版本清单失败 (${step.name}): HTTP ${metaRes.status}`,
            );
          }
          const metadata = (await metaRes.json()) as CftMetadataResponse;
          const stable = metadata.channels?.Stable;
          const version = options.version?.trim() || stable?.version?.trim();
          const candidates = stable?.downloads?.["chrome-headless-shell"] ?? [];
          const match = candidates.find((item) => item.platform === this.cftPlatform);
          if (!version || !match?.url) {
            throw new Error(
              `镜像源 ${step.name} 未提供适用于平台 ${this.cftPlatform} 的独立 Chromium 内核`,
            );
          }

          const downloadUrl = step.rewriteUrl(match.url);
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

          const exeName = getExecutableName(this.platform);
          const extractedExe = findFileRecursively(tempExtractDir, exeName, 5);
          if (!extractedExe) {
            throw new Error(`解压后未找到独立内核可执行文件 ${exeName}`);
          }

          const targetVersionDir = assertPathInsideRoot(
            this.runtimeDir,
            path.join(this.runtimeDir, `${this.cftPlatform}-${version}`),
          );
          // 清理同目录旧版本后原子迁入新版本
          fs.rmSync(targetVersionDir, { recursive: true, force: true });
          const extractedRoot = path.dirname(extractedExe);
          // 保留顶层子目录（含 dylib / framework / pak 资源）
          const topChildren = fs.readdirSync(tempExtractDir);
          const moveSrc =
            topChildren.length === 1 &&
            fs.statSync(path.join(tempExtractDir, topChildren[0]!)).isDirectory()
              ? path.join(tempExtractDir, topChildren[0]!)
              : extractedRoot;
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

          const finalExe = findFileRecursively(targetVersionDir, exeName, 4);
          if (!finalExe) {
            throw new Error(`迁入运行目录后未找到可执行文件 ${exeName}`);
          }
          if (this.platform !== "win32") {
            fs.chmodSync(finalExe, 0o755);
          }

          const manifest: RuntimeManifestFile = {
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

          this.transientState = null;
          const finalInfo = this.inspect();
          this.onProgress?.(finalInfo);
          return finalInfo;
        } catch (err) {
          lastError = err instanceof Error ? err : new Error(String(err));
          // 如果是 Zip-Slip 安全异常，立即中止，不回退重试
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
        lastError?.message ?? "准备插件自有独立 Chromium 内核失败";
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

  /** 启动插件自有独立隔离浏览器子进程（环境变量与数据目录完全隔离） */
  async launchProcess(opts: {
    executablePath: string;
    initialUrl: string;
    viewport: EgoBrowserViewport;
  }): Promise<LaunchedIsolatedBrowser> {
    fs.mkdirSync(this.defaultProfileDir, { recursive: true });
    fs.mkdirSync(this.cacheDir, { recursive: true });
    fs.mkdirSync(this.tmpDir, { recursive: true });

    const instanceId = `ego-iso-${crypto.randomBytes(4).toString("hex")}`;
    const args = [
      "--remote-debugging-port=0",
      "--remote-debugging-address=127.0.0.1",
      `--user-data-dir=${this.defaultProfileDir}`,
      `--disk-cache-dir=${this.cacheDir}`,
      `--window-size=${opts.viewport.width},${opts.viewport.height}`,
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-sync",
      "--disable-extensions",
      "--disable-background-timer-throttling",
      "--disable-renderer-backgrounding",
      "--disable-component-update",
      "--disable-default-apps",
      opts.initialUrl || "about:blank",
    ];

    const isolatedEnv: NodeJS.ProcessEnv = { ...process.env };
    isolatedEnv.TMPDIR = this.tmpDir;
    isolatedEnv.TEMP = this.tmpDir;
    isolatedEnv.TMP = this.tmpDir;
    delete isolatedEnv.CHROME_EXECUTABLE;
    delete isolatedEnv.EGO_SERVER_NAME;

    const child: ChildProcess = spawn(opts.executablePath, args, {
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
      env: isolatedEnv,
    });

    const wsUrl = await new Promise<string>((resolve, reject) => {
      let stderrBuf = "";
      let settled = false;

      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          try {
            child.kill("SIGTERM");
          } catch {
            // ignore
          }
          reject(
            new Error(
              `独立 Chromium 内核未在 15 秒内暴露 CDP 端口。输出摘要: ${stderrBuf.slice(-400)}`,
            ),
          );
        }
      }, 15_000);

      const checkBuf = (chunk: Buffer | string) => {
        stderrBuf += chunk.toString("utf8");
        const m = stderrBuf.match(/DevTools listening on (ws:\/\/[^\s]+)/);
        if (m?.[1] && !settled) {
          settled = true;
          clearTimeout(timer);
          resolve(m[1]);
        }
      };

      child.stderr?.on("data", checkBuf);
      child.stdout?.on("data", checkBuf);
      child.once("error", (err) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          reject(err);
        }
      });
      child.once("exit", (code) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          reject(
            new Error(
              `独立 Chromium 内核提前退出 (code=${String(code)}): ${stderrBuf.slice(-400)}`,
            ),
          );
        }
      });
    });

    return {
      wsUrl,
      instanceId,
      stop: async () => {
        if (child.killed || child.exitCode !== null || child.signalCode !== null) {
          return;
        }
        const pid = child.pid;
        if (this.platform === "win32" && pid) {
          try {
            execFileSync("taskkill", ["/PID", String(pid), "/T", "/F"], {
              stdio: "ignore",
              windowsHide: true,
            });
            return;
          } catch {
            // fall through
          }
        }
        await new Promise<void>((resolve) => {
          const killTimer = setTimeout(() => {
            try {
              child.kill("SIGKILL");
            } catch {
              // ignore
            }
            resolve();
          }, 2_500);
          child.once("exit", () => {
            clearTimeout(killTimer);
            resolve();
          });
          try {
            child.kill("SIGTERM");
          } catch {
            clearTimeout(killTimer);
            resolve();
          }
        });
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

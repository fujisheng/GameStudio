import {
  DEFAULT_GITHUB_UPDATE_REPO,
  MobileUpdateManifestSchema,
  UPDATE_MANIFEST_PUBLIC_KEY_B64,
  buildAndroidApkSigningPayload,
  buildWebBundleSigningPayload,
  compareSemver,
  evaluateMobileUpdatePlan,
  isAllowedUpdateEndpointUrl,
  isSafeLanDiscoveryUrl,
  selectAndroidApkForAbis,
  verifyEd25519Signature,
  type MobileAndroidApk,
  type MobileUpdateManifest,
  type MobileUpdatePlan,
  type MobileWebBundle,
  type UpdateChannel,
  type UpdateSourceKind,
} from "@gamestudio/protocol";
import {
  getAppPlatformLabel,
  getRelayAccessToken,
  getServerBaseUrl,
  isCapacitorRuntime,
  isDesktopRuntime,
  invokeDesktopCommandRaw,
} from "./runtime";
import { getClientAppVersion, getClientWebBuildId } from "./web-build";

export { UPDATE_MANIFEST_PUBLIC_KEY_B64 };

const UPDATE_PREFS_STORAGE_KEY = "gamestudio_update_prefs_v1";
const UPDATE_BLACKLIST_STORAGE_KEY = "gamestudio_update_blacklist_v1";
const UPDATE_BOOT_PENDING_KEY = "gamestudio_update_boot_pending_v1";
const METERED_PROMPT_THRESHOLD_BYTES = 3 * 1024 * 1024;
const DEFAULT_MANIFEST_TIMEOUT_MS = 8_000;
const GITHUB_REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

export interface UpdatePreferences {
  channel: UpdateChannel;
  autoCheck: boolean;
  autoDownloadWebOta: boolean;
  promptOnMeteredLargePackage: boolean;
  mirrorBaseUrl: string;
  githubRepo: string;
}

export const DEFAULT_UPDATE_PREFERENCES: UpdatePreferences = {
  channel: "stable",
  autoCheck: true,
  autoDownloadWebOta: true,
  promptOnMeteredLargePackage: true,
  mirrorBaseUrl: "",
  githubRepo: DEFAULT_GITHUB_UPDATE_REPO,
};

export interface ResolvedUpdateSource {
  kind: UpdateSourceKind;
  label: string;
  desktopEndpointUrl: string;
  mobileManifestUrl: string;
}

export interface DesktopNativeUpdateResult {
  available: boolean;
  currentVersion: string;
  version: string | null;
  notes: string | null;
  pubDate: string | null;
  sourceEndpoint: string | null;
  checkedEndpoints: string[];
  errors: string[];
  installDirWritable: boolean;
}

export type DesktopUpdateHandoffPhase =
  | "spawning_helper"
  | "helper_ready"
  | "waiting_parent"
  | "applying"
  | "verifying_version"
  | "relaunching"
  | "succeeded"
  | "failed";

export interface DesktopUpdateHandoffState {
  handoffId: string;
  platform: string;
  fromVersion: string;
  targetVersion: string;
  phase: DesktopUpdateHandoffPhase;
  phaseHistory?: DesktopUpdateHandoffPhase[];
  helperPid: number | null;
  stagedArtifactPath: string | null;
  stagedSignature?: string | null;
  stagedEndpoint?: string | null;
  errorCode: string | null;
  errorMessage: string | null;
  errorLogPath: string | null;
  updatedAt: string;
  acknowledged: boolean;
}

export interface InstalledMobileAppInfo {
  platform: "android" | "ios";
  versionName: string;
  versionCode: number;
  canRequestPackageInstalls: boolean;
  isDirectFlavor: boolean;
  supportedAbis?: string[];
}

export interface MobileUpdateProgressEvent {
  phase: "downloading" | "verifying" | "installing" | string;
  percent: number;
  downloadedBytes?: number;
  totalBytes?: number;
  message?: string;
}

export interface FormattedUpdateError {
  summary: string;
  detail: string;
  isPermissionRequired: boolean;
  isNotWritable: boolean;
}

interface PluginListenerHandleLike {
  remove?: () => Promise<void> | void;
}

export interface CapacitorUpdaterPluginLike {
  download?: (options: {
    url: string;
    version: string;
    checksum?: string;
  }) => Promise<{ id: string; version?: string }>;
  set?: (options: { id: string }) => Promise<unknown>;
  next?: (options: { id: string }) => Promise<unknown>;
  reset?: (options?: { toLastSuccessful?: boolean }) => Promise<unknown>;
  notifyAppReady?: () => Promise<unknown>;
  current?: () => Promise<{ bundle?: { id?: string; version?: string } }>;
  addListener?: (
    eventName: string,
    listener: (payload: Record<string, unknown>) => void,
  ) => Promise<PluginListenerHandleLike> | PluginListenerHandleLike;
}

export interface AppUpdaterPluginLike {
  getInstalledAppInfo?: () => Promise<{
    versionName?: string;
    versionCode?: number;
    canRequestPackageInstalls?: boolean;
    isDirectFlavor?: boolean;
    supportedAbis?: string[];
  }>;
  fetchManifest?: (options: {
    url: string;
    timeoutMs?: number;
  }) => Promise<{ status: number; body: string; finalUrl?: string }>;
  openUnknownSourcesSettings?: () => Promise<{ opened?: boolean }>;
  downloadAndInstallApk?: (options: {
    url: string;
    sha256: string;
    version?: string;
  }) => Promise<{ started?: boolean; sha256?: string; sizeBytes?: number }>;
  addListener?: (
    eventName: string,
    listener: (payload: Record<string, unknown>) => void,
  ) => Promise<PluginListenerHandleLike> | PluginListenerHandleLike;
}

interface CapacitorHttpPluginLike {
  get?: (options: {
    url: string;
    headers?: Record<string, string>;
    connectTimeout?: number;
    readTimeout?: number;
  }) => Promise<{ status: number; data?: unknown }>;
}

export interface UpdateCheckOutcome {
  platform: "desktop" | "mobile" | "web";
  status:
    | "up_to_date"
    | "update_available"
    | "offline_or_unreachable"
    | "no_sources_configured"
    | "blocked_incompatible";
  sourceKind: UpdateSourceKind | null;
  sourceLabel: string | null;
  checkedAt: number;
  currentVersion: string;
  currentWebBuildId: string | null;
  desktopUpdate?: DesktopNativeUpdateResult;
  mobileManifest?: MobileUpdateManifest;
  mobilePlan?: MobileUpdatePlan;
  mobileAppInfo?: InstalledMobileAppInfo;
  requiresMeteredConfirm?: boolean;
  message: string;
  errors: string[];
}

export function loadUpdatePreferences(): UpdatePreferences {
  if (typeof window === "undefined") {
    return { ...DEFAULT_UPDATE_PREFERENCES };
  }
  try {
    const raw = window.localStorage.getItem(UPDATE_PREFS_STORAGE_KEY);
    if (!raw) {
      return { ...DEFAULT_UPDATE_PREFERENCES };
    }
    const parsed = JSON.parse(raw) as Partial<UpdatePreferences>;
    return {
      channel: parsed.channel === "lan-dev" ? "lan-dev" : "stable",
      autoCheck:
        typeof parsed.autoCheck === "boolean"
          ? parsed.autoCheck
          : DEFAULT_UPDATE_PREFERENCES.autoCheck,
      autoDownloadWebOta:
        typeof parsed.autoDownloadWebOta === "boolean"
          ? parsed.autoDownloadWebOta
          : DEFAULT_UPDATE_PREFERENCES.autoDownloadWebOta,
      promptOnMeteredLargePackage:
        typeof parsed.promptOnMeteredLargePackage === "boolean"
          ? parsed.promptOnMeteredLargePackage
          : DEFAULT_UPDATE_PREFERENCES.promptOnMeteredLargePackage,
      mirrorBaseUrl:
        typeof parsed.mirrorBaseUrl === "string" ? parsed.mirrorBaseUrl.trim() : "",
      githubRepo:
        typeof parsed.githubRepo === "string"
          ? parsed.githubRepo.trim()
          : DEFAULT_UPDATE_PREFERENCES.githubRepo,
    };
  } catch {
    return { ...DEFAULT_UPDATE_PREFERENCES };
  }
}

export function saveUpdatePreferences(next: UpdatePreferences): UpdatePreferences {
  const sanitized: UpdatePreferences = {
    channel: next.channel === "lan-dev" ? "lan-dev" : "stable",
    autoCheck: Boolean(next.autoCheck),
    autoDownloadWebOta: Boolean(next.autoDownloadWebOta),
    promptOnMeteredLargePackage: Boolean(next.promptOnMeteredLargePackage),
    mirrorBaseUrl: next.mirrorBaseUrl.trim().replace(/\/+$/, ""),
    githubRepo: next.githubRepo.trim().replace(/^https?:\/\/github\.com\//i, "").replace(/\/+$/, ""),
  };
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(UPDATE_PREFS_STORAGE_KEY, JSON.stringify(sanitized));
    } catch {
      // ignore storage errors
    }
  }
  return sanitized;
}

export function getBlacklistedUpdateVersions(): string[] {
  if (typeof window === "undefined") {
    return [];
  }
  try {
    const raw = window.localStorage.getItem(UPDATE_BLACKLIST_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === "string" && item.trim().length > 0)
      : [];
  } catch {
    return [];
  }
}

export function addBlacklistedUpdateVersion(versionOrBuildId: string): string[] {
  const trimmed = versionOrBuildId.trim();
  const current = getBlacklistedUpdateVersions();
  if (!trimmed || current.includes(trimmed)) {
    return current;
  }
  const next = [...current, trimmed].slice(-20);
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(UPDATE_BLACKLIST_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // ignore
    }
  }
  return next;
}

export function clearBlacklistedUpdateVersions(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(UPDATE_BLACKLIST_STORAGE_KEY);
  } catch {
    // ignore
  }
}

/**
 * 按优先级生成更新源列表：
 * 1. 已配对局域网控制面（`http://<lan>:3900/api/updates/...`，内网秒级直连）；
 * 2. 制作人自有服务器 HTTPS 镜像（`https://updates.<domain>/<channel>/...`，外网直连不走 Relay 业务隧道）；
 * 3. GitHub Releases 公开源（`https://github.com/<owner>/<repo>/releases/latest/download/...`）。
 */
export function buildUpdateSources(options?: {
  channel?: UpdateChannel;
  lanServerBaseUrl?: string;
  mirrorBaseUrl?: string;
  githubRepo?: string;
}): ResolvedUpdateSource[] {
  const prefs = loadUpdatePreferences();
  const channel = options?.channel ?? prefs.channel;
  const sources: ResolvedUpdateSource[] = [];

  const rawLan =
    options?.lanServerBaseUrl !== undefined
      ? options.lanServerBaseUrl.trim()
      : !getRelayAccessToken()
        ? getServerBaseUrl()
        : "";
  const cleanLan = rawLan.replace(/\/+$/, "");
  if (cleanLan && isSafeLanDiscoveryUrl(cleanLan)) {
    const desktopEndpointUrl = `${cleanLan}/api/updates/desktop/{{target}}/{{arch}}/{{current_version}}?channel=${encodeURIComponent(channel)}`;
    const mobileManifestUrl = `${cleanLan}/api/updates/mobile/manifest.json?channel=${encodeURIComponent(channel)}`;
    if (isAllowedUpdateEndpointUrl(mobileManifestUrl, "lan")) {
      sources.push({
        kind: "lan",
        label: "局域网控制面",
        desktopEndpointUrl,
        mobileManifestUrl,
      });
    }
  }

  const rawMirror = (options?.mirrorBaseUrl ?? prefs.mirrorBaseUrl)
    .trim()
    .replace(/\/+$/, "");
  if (rawMirror) {
    const desktopEndpointUrl = `${rawMirror}/${encodeURIComponent(channel)}/latest.json`;
    const mobileManifestUrl = `${rawMirror}/${encodeURIComponent(channel)}/mobile-manifest.json`;
    if (isAllowedUpdateEndpointUrl(mobileManifestUrl, "mirror")) {
      sources.push({
        kind: "mirror",
        label: "自有 HTTPS 镜像",
        desktopEndpointUrl,
        mobileManifestUrl,
      });
    }
  }

  const rawGithub = (options?.githubRepo ?? prefs.githubRepo)
    .trim()
    .replace(/^https?:\/\/github\.com\//i, "")
    .replace(/\/+$/, "");
  if (rawGithub && GITHUB_REPO_RE.test(rawGithub)) {
    const base = `https://github.com/${rawGithub}/releases/latest/download`;
    sources.push({
      kind: "github",
      label: "GitHub Releases",
      desktopEndpointUrl: `${base}/latest.json`,
      mobileManifestUrl: `${base}/mobile-manifest.json`,
    });
  }

  return sources;
}

function getCapacitorPlugins(): {
  CapacitorUpdater?: CapacitorUpdaterPluginLike;
  AppUpdater?: AppUpdaterPluginLike;
  CapacitorHttp?: CapacitorHttpPluginLike;
  LanDiscovery?: { getDeviceInfo?: () => Promise<{ platform?: string; appVersion?: string }> };
} | null {
  if (typeof window === "undefined") return null;
  const cap = (
    window as unknown as {
      Capacitor?: {
        isNativePlatform?: () => boolean;
        getPlatform?: () => string;
        Plugins?: {
          CapacitorUpdater?: CapacitorUpdaterPluginLike;
          AppUpdater?: AppUpdaterPluginLike;
          CapacitorHttp?: CapacitorHttpPluginLike;
          LanDiscovery?: {
            getDeviceInfo?: () => Promise<{ platform?: string; appVersion?: string }>;
          };
        };
      };
    }
  ).Capacitor;
  if (!cap?.isNativePlatform?.()) {
    return null;
  }
  return cap.Plugins ?? null;
}

export function buildGithubReleasesUrl(repo?: string): string {
  const cleaned = (repo || loadUpdatePreferences().githubRepo || DEFAULT_GITHUB_UPDATE_REPO)
    .trim()
    .replace(/^https?:\/\/github\.com\//i, "")
    .replace(/\.git$/i, "")
    .replace(/\/+$/, "");
  const safeRepo = GITHUB_REPO_RE.test(cleaned) ? cleaned : DEFAULT_GITHUB_UPDATE_REPO;
  return `https://github.com/${safeRepo}/releases/latest`;
}

export function formatUpdateError(err: unknown): FormattedUpdateError {
  const raw = err instanceof Error ? err.message : String(err || "更新失败");
  const stripped = raw
    .replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/i, "")
    .trim();
  const isPermissionRequired = /INSTALL_PERMISSION_REQUIRED|安装未知应用/i.test(stripped);
  const isNotWritable = /不可写|AppTranslocation|只读/i.test(stripped);

  let summary = stripped || "更新失败，当前版本未受损";
  if (isPermissionRequired) {
    summary = "尚未授予「安装未知应用」权限，请先去授权后再重试安装";
  } else if (/This operation was aborted|AbortError/i.test(stripped)) {
    summary = "更新下载连接超时或被中断，请检查网络或代理设置后重试";
  } else if (/Failed to fetch|NetworkError|ECONNREFUSED|ENOTFOUND|ETIMEDOUT/i.test(stripped)) {
    summary = "无法连接更新源，请检查网络、代理或尝试手动下载安装包";
  } else if (/Minisign|Ed25519|验签失败|签名校验失败|SHA-256/i.test(stripped)) {
    summary = "安装包安全校验未通过，已自动丢弃下载文件（当前版本未受损）";
  }
  return {
    summary,
    detail: stripped || raw,
    isPermissionRequired,
    isNotWritable,
  };
}

export function subscribeMobileUpdateProgress(
  listener: (ev: MobileUpdateProgressEvent) => void,
): () => void {
  const plugins = getCapacitorPlugins();
  if (!plugins) return () => undefined;

  let disposed = false;
  const handles: PluginListenerHandleLike[] = [];
  const register = (
    maybePromise: Promise<PluginListenerHandleLike> | PluginListenerHandleLike | undefined,
  ) => {
    if (!maybePromise) return;
    void Promise.resolve(maybePromise)
      .then((h) => {
        if (disposed) {
          void h?.remove?.();
        } else if (h) {
          handles.push(h);
        }
      })
      .catch(() => undefined);
  };

  register(
    plugins.AppUpdater?.addListener?.("apkDownloadProgress", (payload) => {
      const phase = typeof payload.phase === "string" ? payload.phase : "downloading";
      const percent = Number.isFinite(Number(payload.percent)) ? Math.round(Number(payload.percent)) : 0;
      const downloadedBytes = Number.isFinite(Number(payload.downloadedBytes))
        ? Number(payload.downloadedBytes)
        : undefined;
      const totalBytes = Number.isFinite(Number(payload.totalBytes))
        ? Number(payload.totalBytes)
        : undefined;
      const message =
        phase === "verifying"
          ? "正在校验安装包 SHA-256..."
          : phase === "installing"
            ? "校验通过，正在拉起系统安装器..."
            : `正在下载安装包（${Math.max(0, Math.min(100, percent))}%）`;
      listener({ phase, percent, downloadedBytes, totalBytes, message });
    }),
  );

  register(
    plugins.CapacitorUpdater?.addListener?.("download", (payload) => {
      const percent = Number.isFinite(Number(payload.percent)) ? Math.round(Number(payload.percent)) : 0;
      listener({
        phase: "downloading",
        percent,
        message: `正在下载界面更新包（${Math.max(0, Math.min(100, percent))}%）`,
      });
    }),
  );

  return () => {
    disposed = true;
    for (const h of handles) {
      try {
        void h.remove?.();
      } catch {
        // ignore
      }
    }
  };
}

function isMeteredCellularNetwork(): boolean {
  if (typeof navigator === "undefined") return false;
  const conn = (
    navigator as unknown as {
      connection?: { type?: string; saveData?: boolean; effectiveType?: string };
    }
  ).connection;
  if (!conn) return false;
  return Boolean(
    conn.saveData ||
      conn.type === "cellular" ||
      conn.effectiveType === "2g" ||
      conn.effectiveType === "slow-2g",
  );
}

export async function getInstalledMobileAppInfo(): Promise<InstalledMobileAppInfo> {
  const capGlobal =
    typeof window !== "undefined"
      ? (window as unknown as { Capacitor?: { getPlatform?: () => string } }).Capacitor
      : undefined;
  const rawPlat = (capGlobal?.getPlatform?.() ?? "android").toLowerCase();
  const platform: "android" | "ios" = rawPlat === "ios" ? "ios" : "android";
  const plugins = getCapacitorPlugins();

  if (platform === "android" && plugins?.AppUpdater?.getInstalledAppInfo) {
    try {
      const info = await plugins.AppUpdater.getInstalledAppInfo();
      return {
        platform: "android",
        versionName: (info.versionName || "0.4.0").trim(),
        versionCode: Number(info.versionCode ?? 1),
        canRequestPackageInstalls: Boolean(info.canRequestPackageInstalls ?? true),
        isDirectFlavor: Boolean(info.isDirectFlavor ?? true),
        ...(Array.isArray(info.supportedAbis)
          ? { supportedAbis: info.supportedAbis.filter((v): v is string => typeof v === "string") }
          : {}),
      };
    } catch {
      // fall through
    }
  }

  if (plugins?.LanDiscovery?.getDeviceInfo) {
    try {
      const dev = await plugins.LanDiscovery.getDeviceInfo();
      return {
        platform,
        versionName: (dev.appVersion || "0.4.0").trim(),
        versionCode: 1,
        canRequestPackageInstalls: platform === "android",
        isDirectFlavor: platform === "android",
      };
    } catch {
      // fall through
    }
  }

  return {
    platform,
    versionName: "0.4.0",
    versionCode: 1,
    canRequestPackageInstalls: platform === "android",
    isDirectFlavor: platform === "android",
  };
}

/**
 * 启动看门狗确认（必须在首屏挂载后 10 秒内调用）：
 * 1. 向 `@capgo/capacitor-updater` 发送 `notifyAppReady()` 锁定当前 Web 包；
 * 2. 若检测到上一次候选热更包未能启动成功而被原生看门狗自动回滚，自动将其写入黑名单避免死循环。
 */
export async function notifyMobileAppReady(deps?: {
  capacitorUpdater?: CapacitorUpdaterPluginLike | null;
}): Promise<{ rolledBackVersion: string | null }> {
  const updater =
    deps && "capacitorUpdater" in deps
      ? deps.capacitorUpdater
      : getCapacitorPlugins()?.CapacitorUpdater ?? null;
  if (!updater) {
    return { rolledBackVersion: null };
  }

  let rolledBackVersion: string | null = null;
  try {
    await updater.notifyAppReady?.();
  } catch {
    // ignore
  }

  if (typeof window !== "undefined") {
    try {
      const pendingRaw = window.localStorage.getItem(UPDATE_BOOT_PENDING_KEY);
      if (pendingRaw) {
        const pending = JSON.parse(pendingRaw) as {
          version?: string;
          downloadVersion?: string;
          buildId?: string;
        };
        const currentRes = await updater.current?.();
        const activeVersion = currentRes?.bundle?.version ?? "";
        const runningBuildId = getClientWebBuildId();
        const buildMatched = Boolean(
          pending.buildId && runningBuildId && runningBuildId === pending.buildId,
        );
        const versionMatched = Boolean(
          activeVersion &&
            (activeVersion === pending.downloadVersion ||
              activeVersion === pending.version),
        );
        if (pending.version && activeVersion && !buildMatched && !versionMatched) {
          addBlacklistedUpdateVersion(pending.version);
          if (pending.buildId) addBlacklistedUpdateVersion(pending.buildId);
          rolledBackVersion = pending.version;
        }
        window.localStorage.removeItem(UPDATE_BOOT_PENDING_KEY);
      }
    } catch {
      // ignore
    }
  }

  return { rolledBackVersion };
}

async function fetchJsonWithTimeout(
  url: string,
  timeoutMs = DEFAULT_MANIFEST_TIMEOUT_MS,
): Promise<unknown> {
  const plugins = getCapacitorPlugins();
  // On Capacitor (Android/iOS), GitHub 302 -> release-assets omits CORS headers.
  // Route manifest fetches through native HTTP plugins first (AppUpdater -> CapacitorHttp for legacy APKs/iOS).
  if (plugins?.AppUpdater?.fetchManifest) {
    const res = await plugins.AppUpdater.fetchManifest({ url, timeoutMs });
    if (res.status < 200 || res.status >= 300) {
      throw new Error(`HTTP ${res.status}`);
    }
    return JSON.parse(res.body) as unknown;
  }
  if (plugins?.CapacitorHttp?.get) {
    const res = await plugins.CapacitorHttp.get({
      url,
      headers: {
        Accept: "application/json",
        "Cache-Control": "no-cache",
      },
      connectTimeout: timeoutMs,
      readTimeout: timeoutMs,
    });
    if (res.status < 200 || res.status >= 300) {
      throw new Error(`HTTP ${res.status}`);
    }
    if (typeof res.data === "string") {
      return JSON.parse(res.data) as unknown;
    }
    return res.data;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: "GET",
      cache: "no-store",
      headers: { Accept: "application/json" },
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

/** 统一跨端更新检查（自动识别 desktop / mobile / web 并按 LAN -> Mirror -> GitHub 顺序回退） */
export async function checkForUpdates(options?: {
  channel?: UpdateChannel;
  lanServerBaseUrl?: string;
  mirrorBaseUrl?: string;
  githubRepo?: string;
  serverVersion?: string | null;
  publicKeyBase64?: string;
  timeoutMs?: number;
}): Promise<UpdateCheckOutcome> {
  const platform = getAppPlatformLabel();
  const checkedAt = Date.now();
  const currentWebBuildId = getClientWebBuildId();
  const prefs = loadUpdatePreferences();
  const sources = buildUpdateSources({
    channel: options?.channel ?? prefs.channel,
    lanServerBaseUrl: options?.lanServerBaseUrl,
    mirrorBaseUrl: options?.mirrorBaseUrl,
    githubRepo: options?.githubRepo,
  });

  if (platform === "desktop" && isDesktopRuntime()) {
    if (sources.length === 0) {
      return {
        platform: "desktop",
        status: "no_sources_configured",
        sourceKind: null,
        sourceLabel: null,
        checkedAt,
        currentVersion: "0.4.0",
        currentWebBuildId,
        message: "尚未配置可用的更新源（请连接局域网控制面或填写自有镜像 / GitHub 仓库）",
        errors: [],
      };
    }

    try {
      const desktopRes = await invokeDesktopCommandRaw<DesktopNativeUpdateResult>(
        "check_desktop_update",
        { endpoints: sources.map((s) => s.desktopEndpointUrl) },
      );
      const matchedSource = desktopRes.sourceEndpoint
        ? sources.find((s) =>
            desktopRes.sourceEndpoint!.startsWith(
              s.desktopEndpointUrl.split("{{")[0] ?? s.desktopEndpointUrl,
            ),
          )
        : undefined;

      if (desktopRes.available && desktopRes.version) {
        return {
          platform: "desktop",
          status: "update_available",
          sourceKind: matchedSource?.kind ?? sources[0]?.kind ?? null,
          sourceLabel: matchedSource?.label ?? sources[0]?.label ?? null,
          checkedAt,
          currentVersion: desktopRes.currentVersion,
          currentWebBuildId,
          desktopUpdate: desktopRes,
          message: `发现桌面端新版本 v${desktopRes.version}`,
          errors: desktopRes.errors,
        };
      }
      if (!desktopRes.sourceEndpoint && desktopRes.errors.length > 0) {
        return {
          platform: "desktop",
          status: "offline_or_unreachable",
          sourceKind: null,
          sourceLabel: null,
          checkedAt,
          currentVersion: desktopRes.currentVersion,
          currentWebBuildId,
          desktopUpdate: desktopRes,
          message: "当前离线或所有更新源均不可达，保持现状运行",
          errors: desktopRes.errors,
        };
      }
      return {
        platform: "desktop",
        status: "up_to_date",
        sourceKind: matchedSource?.kind ?? null,
        sourceLabel: matchedSource?.label ?? null,
        checkedAt,
        currentVersion: desktopRes.currentVersion,
        currentWebBuildId,
        desktopUpdate: desktopRes,
        message: `桌面端 v${desktopRes.currentVersion} 已是最新版本`,
        errors: desktopRes.errors,
      };
    } catch (err) {
      return {
        platform: "desktop",
        status: "offline_or_unreachable",
        sourceKind: null,
        sourceLabel: null,
        checkedAt,
        currentVersion: "0.4.0",
        currentWebBuildId,
        message: "桌面端检查更新失败",
        errors: [err instanceof Error ? err.message : String(err)],
      };
    }
  }

  if (platform === "mobile" && isCapacitorRuntime()) {
    const mobileAppInfo = await getInstalledMobileAppInfo();
    if (sources.length === 0) {
      return {
        platform: "mobile",
        status: "no_sources_configured",
        sourceKind: null,
        sourceLabel: null,
        checkedAt,
        currentVersion: mobileAppInfo.versionName,
        currentWebBuildId,
        mobileAppInfo,
        message: "尚未配置可用的更新源",
        errors: [],
      };
    }

    const errors: string[] = [];
    const pubKey = options?.publicKeyBase64 ?? UPDATE_MANIFEST_PUBLIC_KEY_B64;
    const currentWebVersion = getClientAppVersion() ?? mobileAppInfo.versionName;

    interface EvaluatedMobileCandidate {
      source: ResolvedUpdateSource;
      sourceIndex: number;
      manifest: MobileUpdateManifest;
      plan: MobileUpdatePlan;
      status: "update_available" | "blocked_incompatible" | "up_to_date";
      requiresMeteredConfirm: boolean;
    }

    const candidates: EvaluatedMobileCandidate[] = [];

    for (let sourceIndex = 0; sourceIndex < sources.length; sourceIndex += 1) {
      const source = sources[sourceIndex]!;
      try {
        const raw = await fetchJsonWithTimeout(
          source.mobileManifestUrl,
          options?.timeoutMs ?? DEFAULT_MANIFEST_TIMEOUT_MS,
        );
        const parsed = MobileUpdateManifestSchema.safeParse(raw);
        if (!parsed.success) {
          errors.push(`${source.label}: 清单格式非法`);
          continue;
        }
        const manifest = parsed.data;
        const plan = evaluateMobileUpdatePlan({
          manifest,
          platform: mobileAppInfo.platform,
          installedNativeVersion: mobileAppInfo.versionName,
          installedVersionCode: mobileAppInfo.versionCode,
          currentWebBuildId,
          currentWebVersion,
          serverVersion: options?.serverVersion ?? null,
          blacklistedVersions: getBlacklistedUpdateVersions(),
        });

        // 预验签：若判定需下发 webBundle 或 androidApk，提前校验 Ed25519 签名（红线 1）
        if (plan.action === "web_ota" && plan.webBundle) {
          const ok = await verifyEd25519Signature(
            buildWebBundleSigningPayload(plan.webBundle),
            plan.webBundle.signature,
            pubKey,
          );
          if (!ok) {
            errors.push(`${source.label}: webBundle Ed25519 签名校验失败`);
            continue;
          }
        }
        if (
          (plan.action === "native_apk_required" ||
            plan.action === "native_apk_available") &&
          plan.androidApk?.signature
        ) {
          const ok = await verifyEd25519Signature(
            buildAndroidApkSigningPayload(plan.androidApk),
            plan.androidApk.signature,
            pubKey,
          );
          if (!ok) {
            errors.push(`${source.label}: androidApk Ed25519 签名校验失败`);
            continue;
          }
        }

        const packageBytes =
          plan.action === "web_ota"
            ? plan.webBundle?.sizeBytes ?? 0
            : plan.androidApk?.sizeBytes ?? 0;
        const requiresMeteredConfirm = Boolean(
          prefs.promptOnMeteredLargePackage &&
            isMeteredCellularNetwork() &&
            packageBytes >= METERED_PROMPT_THRESHOLD_BYTES,
        );

        const isActionable =
          plan.action === "web_ota" ||
          plan.action === "native_apk_required" ||
          plan.action === "native_apk_available" ||
          plan.action === "ios_native_required";

        const isBlocked =
          plan.action === "server_upgrade_required" ||
          plan.action === "blocked_blacklisted";

        candidates.push({
          source,
          sourceIndex,
          manifest,
          plan,
          status: isActionable
            ? "update_available"
            : isBlocked
              ? "blocked_incompatible"
              : "up_to_date",
          requiresMeteredConfirm,
        });
      } catch (err) {
        errors.push(
          `${source.label}: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }

    if (candidates.length > 0) {
      const candidateRank = (c: EvaluatedMobileCandidate): number => {
        if (c.status === "update_available") return 3;
        if (c.status === "blocked_incompatible") return 2;
        return 1;
      };
      const candidateTargetVersion = (c: EvaluatedMobileCandidate): string => {
        if (c.plan.action === "web_ota" && c.plan.webBundle) {
          return c.plan.webBundle.version;
        }
        if (
          (c.plan.action === "native_apk_required" ||
            c.plan.action === "native_apk_available") &&
          c.plan.androidApk
        ) {
          return c.plan.androidApk.version;
        }
        return (
          c.manifest.webBundle?.version ??
          c.manifest.androidApk?.version ??
          "0.0.0"
        );
      };
      const candidateVersionCode = (c: EvaluatedMobileCandidate): number =>
        c.plan.androidApk?.versionCode ?? c.manifest.androidApk?.versionCode ?? 0;

      candidates.sort((a, b) => {
        const rankDiff = candidateRank(b) - candidateRank(a);
        if (rankDiff !== 0) return rankDiff;

        const verDiff = compareSemver(
          candidateTargetVersion(b),
          candidateTargetVersion(a),
        );
        if (verDiff !== 0) return verDiff;

        const codeDiff = candidateVersionCode(b) - candidateVersionCode(a);
        if (codeDiff !== 0) return codeDiff;

        // 相同版本时优先使用更靠前的更新源（如局域网控制面内网直连）
        return a.sourceIndex - b.sourceIndex;
      });

      const best = candidates[0]!;
      return {
        platform: "mobile",
        status: best.status,
        sourceKind: best.source.kind,
        sourceLabel: best.source.label,
        checkedAt,
        currentVersion: mobileAppInfo.versionName,
        currentWebBuildId,
        mobileManifest: best.manifest,
        mobilePlan: best.plan,
        mobileAppInfo,
        requiresMeteredConfirm: best.requiresMeteredConfirm,
        message: best.plan.reason,
        errors,
      };
    }

    return {
      platform: "mobile",
      status: "offline_or_unreachable",
      sourceKind: null,
      sourceLabel: null,
      checkedAt,
      currentVersion: mobileAppInfo.versionName,
      currentWebBuildId,
      mobileAppInfo,
      message: "当前离线或所有更新源不可达，继续使用本机稳定版本",
      errors,
    };
  }

  return {
    platform: "web",
    status: "up_to_date",
    sourceKind: sources[0]?.kind ?? null,
    sourceLabel: sources[0]?.label ?? null,
    checkedAt,
    currentVersion: "web",
    currentWebBuildId,
    message: "浏览器模式直接随服务端刷新生效",
    errors: [],
  };
}

export async function getDesktopUpdateHandoffState(): Promise<DesktopUpdateHandoffState | null> {
  if (!isDesktopRuntime()) {
    return null;
  }
  try {
    const state = await invokeDesktopCommandRaw<DesktopUpdateHandoffState | null>(
      "get_desktop_update_handoff_state",
    );
    if (!state || typeof state !== "object" || typeof state.phase !== "string") {
      return null;
    }
    return state;
  } catch {
    return null;
  }
}

export async function dismissDesktopUpdateHandoffState(): Promise<boolean> {
  if (!isDesktopRuntime()) {
    return false;
  }
  try {
    const res = await invokeDesktopCommandRaw<{ ok?: boolean }>(
      "dismiss_desktop_update_handoff_state",
    );
    return Boolean(res?.ok);
  } catch {
    return false;
  }
}

export async function openDesktopUpdateErrorLogDir(): Promise<{
  ok: boolean;
  path?: string;
  error?: string | null;
}> {
  if (!isDesktopRuntime()) {
    return { ok: false, error: "当前不是桌面应用运行时" };
  }
  try {
    const res = await invokeDesktopCommandRaw<{
      ok: boolean;
      path: string;
      error?: string | null;
    }>("open_desktop_update_error_log_dir");
    return res;
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

/** 桌面端一键下载、Minisign 验签并重启更新（自动在所有更新源中选择最高版本，原位重启并同步刷新本地服务端） */
export async function applyDesktopUpdate(options?: {
  channel?: UpdateChannel;
  lanServerBaseUrl?: string;
  mirrorBaseUrl?: string;
  githubRepo?: string;
  preferredEndpoint?: string | null;
  expectedVersion?: string | null;
  relaunch?: boolean;
  reuseStagedArtifact?: boolean;
}): Promise<string> {
  const sources = buildUpdateSources({
    channel: options?.channel,
    lanServerBaseUrl: options?.lanServerBaseUrl,
    mirrorBaseUrl: options?.mirrorBaseUrl,
    githubRepo: options?.githubRepo,
  });
  if (sources.length === 0 && !options?.reuseStagedArtifact) {
    throw new Error("未配置可用的桌面端更新源");
  }
  const endpoints = sources.map((s) => s.desktopEndpointUrl);
  return invokeDesktopCommandRaw<string>("install_desktop_update", {
    endpoints,
    ...(options?.preferredEndpoint
      ? { preferredEndpoint: options.preferredEndpoint }
      : {}),
    ...(options?.expectedVersion
      ? { expectedVersion: options.expectedVersion }
      : {}),
    ...(options?.reuseStagedArtifact ? { reuseStagedArtifact: true } : {}),
    relaunch: options?.relaunch ?? true,
  });
}

/** 移动端 L1 Web OTA：Ed25519 强验签 -> SHA-256 下载校验 -> 立即热切或下次冷启生效（附 10 秒看门狗防砖） */
export async function applyMobileWebOtaUpdate(
  bundle: MobileWebBundle,
  options?: {
    publicKeyBase64?: string;
    capacitorUpdater?: CapacitorUpdaterPluginLike | null;
    applyImmediately?: boolean;
  },
): Promise<{ id: string; version: string }> {
  const pubKey = options?.publicKeyBase64 ?? UPDATE_MANIFEST_PUBLIC_KEY_B64;
  const sigOk = await verifyEd25519Signature(
    buildWebBundleSigningPayload(bundle),
    bundle.signature,
    pubKey,
  );
  if (!sigOk) {
    throw new Error("Web 更新包 Ed25519 签名校验失败，已阻止下载与应用");
  }

  const updater =
    options && "capacitorUpdater" in options
      ? options.capacitorUpdater
      : getCapacitorPlugins()?.CapacitorUpdater ?? null;
  if (!updater?.download) {
    throw new Error("当前运行环境未挂载 CapacitorUpdater 原生插件");
  }

  // 同 SemVer 的 web-only OTA（如 0.4.15 连续热修）若与当前激活 bundle 版本号相同，
  // 附加 +buildId 防止 @capgo/capacitor-updater 命中旧缓存而不切换。
  let activeBundleVersion = "";
  try {
    const cur = await updater.current?.();
    activeBundleVersion = cur?.bundle?.version?.trim() ?? "";
  } catch {
    // ignore
  }
  const downloadVersion =
    activeBundleVersion &&
    (activeBundleVersion === bundle.version ||
      activeBundleVersion.startsWith(`${bundle.version}+`))
      ? `${bundle.version}+${bundle.buildId}`
      : bundle.version;

  const downloaded = await updater.download({
    url: bundle.url,
    version: downloadVersion,
    checksum: bundle.sha256,
  });

  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(
        UPDATE_BOOT_PENDING_KEY,
        JSON.stringify({
          version: bundle.version,
          downloadVersion,
          buildId: bundle.buildId,
          startedAt: Date.now(),
        }),
      );
    } catch {
      // ignore
    }
  }

  if (options?.applyImmediately !== false) {
    await updater.set?.({ id: downloaded.id });
  } else {
    await updater.next?.({ id: downloaded.id });
  }

  return {
    id: downloaded.id,
    version: bundle.version,
  };
}

/** 移动端 L2 Android 原生 APK：按设备 ABI 选包 -> Ed25519 验签 -> 原生流式 SHA-256 校验 -> FileProvider 一键覆盖安装 */
export async function applyAndroidApkUpdate(
  apk: MobileAndroidApk,
  options?: {
    publicKeyBase64?: string;
    appUpdater?: AppUpdaterPluginLike | null;
    supportedAbis?: readonly string[];
  },
): Promise<{ started: boolean; abi: string }> {
  let supportedAbis: readonly string[] | undefined = options?.supportedAbis;
  if (!supportedAbis && apk.abis && Object.keys(apk.abis).length > 0) {
    try {
      const info = await getInstalledMobileAppInfo();
      supportedAbis = info.supportedAbis;
    } catch {
      supportedAbis = undefined;
    }
  }
  const selected = selectAndroidApkForAbis(apk, supportedAbis);
  if (selected.signature) {
    const pubKey = options?.publicKeyBase64 ?? UPDATE_MANIFEST_PUBLIC_KEY_B64;
    const sigOk = await verifyEd25519Signature(
      buildAndroidApkSigningPayload(selected),
      selected.signature,
      pubKey,
    );
    if (!sigOk) {
      throw new Error(`Android APK (${selected.abi}) 清单 Ed25519 签名校验失败，已拒绝下载`);
    }
  }

  const plugin =
    options && "appUpdater" in options
      ? options.appUpdater
      : getCapacitorPlugins()?.AppUpdater ?? null;
  if (!plugin?.downloadAndInstallApk) {
    throw new Error("当前设备不支持应用内 APK 安装插件");
  }

  const res = await plugin.downloadAndInstallApk({
    url: selected.url,
    sha256: selected.sha256,
    version: selected.version,
  });
  return { started: Boolean(res?.started), abi: selected.abi };
}

export async function openAndroidUnknownSourcesSettings(): Promise<void> {
  const plugin = getCapacitorPlugins()?.AppUpdater;
  await plugin?.openUnknownSourcesSettings?.();
}

/** 移动端一键回滚至上一稳定 / 内置 Web 包，并将当前异常版本拉黑防止自动重装 */
export async function rollbackMobileWebBundle(
  badVersion?: string,
  options?: {
    capacitorUpdater?: CapacitorUpdaterPluginLike | null;
  },
): Promise<void> {
  if (badVersion?.trim()) {
    addBlacklistedUpdateVersion(badVersion.trim());
  }
  const updater =
    options && "capacitorUpdater" in options
      ? options.capacitorUpdater
      : getCapacitorPlugins()?.CapacitorUpdater ?? null;
  if (updater?.reset) {
    await updater.reset({ toLastSuccessful: true });
  }
}

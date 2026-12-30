import {
  buildRelayNodeEndpointUrl,
  validateRelayUrl,
  type UnityNativeSurfaceInfo,
  type User,
} from "@gamestudio/protocol";

export type AuthUser = User;

export type LocalDesktopBootstrapErrorCode =
  | "NOT_LOCAL_SERVER"
  | "LOCAL_SERVER_STARTING"
  | "LOCAL_SERVER_UNREACHABLE"
  | "LOCAL_SECRET_UNAVAILABLE"
  | "LOCAL_AUTO_AUTH_DISABLED"
  | "BOOTSTRAP_FAILED";

export type LocalDesktopBootstrapResult =
  | {
      ok: true;
      sessionToken: string;
      user: AuthUser;
      memberId?: string | null;
      producerMemberId?: string | null;
      authMode: "local_desktop_auto";
      sessionKind: "local_desktop_auto";
      serverUrl: string;
    }
  | {
      ok: false;
      code: LocalDesktopBootstrapErrorCode;
      message: string;
    };

const SERVER_URL_STORAGE_KEY = "gamestudio_server_url";
const APP_TOKEN_STORAGE_KEY = "gamestudio_app_token";
const RELAY_TOKEN_STORAGE_KEY = "gamestudio_relay_token";
const RELAY_META_STORAGE_KEY = "gamestudio_relay_meta";
const DEFAULT_TAURI_SERVER_URL = "http://127.0.0.1:3900";

export interface RelayConnectionMeta {
  relayUrl: string;
  nodeId: string;
  nodeName?: string;
  allowInsecureLan: boolean;
}

interface TauriInvokeGlobal {
  core?: {
    invoke?: <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
  };
}

interface TauriInternalsGlobal {
  invoke?: <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
}

export interface GsDesktopEventEnvelope<T = unknown> {
  event: string;
  payload: T;
}

export interface GsDesktopBridge {
  runtime: "electron" | string;
  platform?: string;
  arch?: string;
  versions?: {
    electron?: string;
    chrome?: string;
    node?: string;
  };
  invoke: <T = unknown>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
  listen?: <T = unknown>(
    event: string,
    handler: (ev: GsDesktopEventEnvelope<T> | T) => void,
  ) => (() => void) | Promise<() => void>;
}

interface CapacitorPluginHandle {
  remove?: () => Promise<void> | void;
}

interface CapacitorGlobal {
  isNativePlatform?: () => boolean;
  getPlatform?: () => string;
  Plugins?: {
    LocalNotifications?: {
      checkPermissions?: () => Promise<{ display?: string }>;
      requestPermissions?: () => Promise<{ display?: string }>;
      schedule?: (opts: {
        notifications: Array<{
          id: number;
          title: string;
          body: string;
          extra?: Record<string, unknown>;
        }>;
      }) => Promise<unknown>;
      cancel?: (opts: {
        notifications: Array<{ id: number }>;
      }) => Promise<unknown>;
      getPending?: () => Promise<{
        notifications: Array<{ id: number }>;
      }>;
      removeDeliveredNotifications?: (opts: {
        notifications: Array<{ id: number; tag?: string; group?: string }>;
      }) => Promise<unknown>;
      addListener?: (
        eventName: "localNotificationActionPerformed" | "localNotificationReceived",
        listenerFunc: (event: {
          actionId?: string;
          notification?: {
            id?: number;
            title?: string;
            body?: string;
            extra?: Record<string, unknown>;
          };
        }) => void,
      ) => Promise<CapacitorPluginHandle> | CapacitorPluginHandle;
    };
    StatusBar?: {
      setOverlaysWebView?: (options: { overlay: boolean }) => Promise<void>;
      setStyle?: (options: {
        style: "DARK" | "LIGHT" | "DEFAULT";
      }) => Promise<void>;
      setBackgroundColor?: (options: { color: string }) => Promise<void>;
    };
    Keyboard?: {
      setStyle?: (options: {
        style: "DARK" | "LIGHT" | "DEFAULT";
      }) => Promise<void>;
      hide?: () => Promise<void>;
      addListener?: (
        eventName:
          | "keyboardWillShow"
          | "keyboardDidShow"
          | "keyboardWillHide"
          | "keyboardDidHide",
        listenerFunc: (info?: { keyboardHeight?: number }) => void,
      ) => Promise<CapacitorPluginHandle> | CapacitorPluginHandle;
    };
    Haptics?: {
      selectionChanged?: () => Promise<void>;
      impact?: (options: { style: "HEAVY" | "MEDIUM" | "LIGHT" }) => Promise<void>;
      notification?: (options: {
        type: "SUCCESS" | "WARNING" | "ERROR";
      }) => Promise<void>;
    };
    App?: {
      addListener?: (
        eventName: "backButton" | "appStateChange" | "resume" | "pause",
        listenerFunc: (info?: { isActive?: boolean }) => void,
      ) => Promise<CapacitorPluginHandle> | CapacitorPluginHandle;
      minimizeApp?: () => Promise<void>;
      exitApp?: () => Promise<void>;
    };
    LanDiscovery?: {
      scan?: (options?: {
        udpPort?: number;
        timeoutMs?: number;
      }) => Promise<unknown>;
      getDeviceInfo?: () => Promise<unknown>;
    };
  };
}

function getCapacitorGlobal(): CapacitorGlobal | undefined {
  if (typeof window === "undefined") {
    return undefined;
  }
  return (window as unknown as { Capacitor?: CapacitorGlobal }).Capacitor;
}

export function isElectronRuntime(): boolean {
  if (typeof window === "undefined") {
    return false;
  }
  const win = window as unknown as { gsDesktop?: GsDesktopBridge };
  return Boolean(win.gsDesktop && typeof win.gsDesktop.invoke === "function");
}

export function isTauriRuntime(): boolean {
  if (typeof window === "undefined") {
    return false;
  }
  const win = window as unknown as Record<string, unknown>;
  return Boolean(win.__TAURI_INTERNALS__ || win.__TAURI__);
}

export function isDesktopRuntime(): boolean {
  return isTauriRuntime() || isElectronRuntime();
}

export function getDesktopPlatform(): "win32" | "darwin" | "linux" | "none" {
  if (!isDesktopRuntime()) {
    return "none";
  }
  if (isElectronRuntime()) {
    const win = window as unknown as { gsDesktop?: GsDesktopBridge };
    const raw = typeof win.gsDesktop?.platform === "string"
      ? win.gsDesktop.platform.trim().toLowerCase()
      : "";
    if (raw === "win32" || raw === "darwin" || raw === "linux") {
      return raw;
    }
  }
  if (typeof navigator !== "undefined") {
    const platformHint = `${navigator.platform || ""} ${navigator.userAgent || ""}`.toLowerCase();
    if (platformHint.includes("win")) return "win32";
    if (platformHint.includes("mac")) return "darwin";
    if (platformHint.includes("linux")) return "linux";
  }
  return "none";
}

export function isWindowsDesktopPlatform(): boolean {
  return isDesktopRuntime() && getDesktopPlatform() === "win32";
}

export function isWindowsElectronRuntime(): boolean {
  return isElectronRuntime() && getDesktopPlatform() === "win32";
}

export function isMacDesktopPlatform(): boolean {
  if (!isDesktopRuntime()) {
    return false;
  }
  if (isElectronRuntime()) {
    const win = window as unknown as { gsDesktop?: GsDesktopBridge };
    if (typeof win.gsDesktop?.platform === "string" && win.gsDesktop.platform.trim()) {
      return win.gsDesktop.platform.toLowerCase() === "darwin";
    }
  }
  if (typeof navigator === "undefined") {
    return false;
  }
  const platformHint = `${navigator.platform || ""} ${navigator.userAgent || ""}`.toLowerCase();
  if (platformHint.includes("win") || platformHint.includes("linux")) {
    return false;
  }
  return platformHint.includes("mac");
}

export function isCapacitorRuntime(): boolean {
  if (typeof window === "undefined") {
    return false;
  }
  const cap = (window as unknown as { Capacitor?: CapacitorGlobal }).Capacitor;
  if (!cap) {
    return false;
  }
  return Boolean(cap.isNativePlatform?.());
}

export function getCapacitorPlatform(): "android" | "ios" | "web" | null {
  if (!isCapacitorRuntime()) {
    return null;
  }
  const cap = getCapacitorGlobal();
  const raw = cap?.getPlatform?.()?.trim().toLowerCase();
  if (raw === "android" || raw === "ios" || raw === "web") {
    return raw;
  }
  if (typeof navigator !== "undefined") {
    const ua = navigator.userAgent || "";
    if (/iphone|ipad|ipod|ios/i.test(ua)) {
      return "ios";
    }
    if (/android/i.test(ua)) {
      return "android";
    }
  }
  return "android";
}

export function isNativeAppRuntime(): boolean {
  return isDesktopRuntime() || isCapacitorRuntime();
}

export function getAppPlatformLabel(): "desktop" | "mobile" | "web" {
  if (isDesktopRuntime()) {
    return "desktop";
  }
  if (isCapacitorRuntime()) {
    return "mobile";
  }
  return "web";
}

export function normalizeServerUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, "");
  if (!trimmed) {
    return "";
  }
  if (!/^https?:\/\//i.test(trimmed)) {
    return `http://${trimmed}`;
  }
  return trimmed;
}

export function getServerBaseUrl(): string {
  if (typeof window === "undefined") {
    return "";
  }
  try {
    const saved = window.localStorage.getItem(SERVER_URL_STORAGE_KEY)?.trim() ?? "";
    if (saved) {
      return normalizeServerUrl(saved);
    }
  } catch {
    // 忽略存储读取失败
  }
  return isDesktopRuntime() ? DEFAULT_TAURI_SERVER_URL : "";
}

export function setServerBaseUrl(rawUrl: string): string {
  const normalized = normalizeServerUrl(rawUrl);
  if (typeof window !== "undefined") {
    try {
      if (normalized) {
        window.localStorage.setItem(SERVER_URL_STORAGE_KEY, normalized);
      } else {
        window.localStorage.removeItem(SERVER_URL_STORAGE_KEY);
      }
    } catch {
      // 忽略存储写入失败
    }
  }
  return normalized;
}

export function getAppSessionToken(): string {
  if (typeof window === "undefined") {
    return "";
  }
  try {
    return window.localStorage.getItem(APP_TOKEN_STORAGE_KEY)?.trim() ?? "";
  } catch {
    return "";
  }
}

export function setAppSessionToken(token: string | null): void {
  if (typeof window === "undefined") {
    return;
  }
  try {
    if (token && token.trim()) {
      window.localStorage.setItem(APP_TOKEN_STORAGE_KEY, token.trim());
    } else {
      window.localStorage.removeItem(APP_TOKEN_STORAGE_KEY);
    }
  } catch {
    // 忽略存储写入失败
  }
}

export function getRelayAccessToken(): string {
  if (typeof window === "undefined") {
    return "";
  }
  try {
    return window.localStorage.getItem(RELAY_TOKEN_STORAGE_KEY)?.trim() ?? "";
  } catch {
    return "";
  }
}

export function setRelayAccessToken(token: string | null): void {
  if (typeof window === "undefined") {
    return;
  }
  try {
    if (token && token.trim()) {
      window.localStorage.setItem(RELAY_TOKEN_STORAGE_KEY, token.trim());
    } else {
      window.localStorage.removeItem(RELAY_TOKEN_STORAGE_KEY);
    }
  } catch {
    // 忽略存储写入失败
  }
}

export function getRelayConnectionMeta(): RelayConnectionMeta | null {
  if (typeof window === "undefined") {
    return null;
  }
  try {
    const raw = window.localStorage.getItem(RELAY_META_STORAGE_KEY);
    if (!raw) {
      return null;
    }
    const parsed = JSON.parse(raw) as Partial<RelayConnectionMeta>;
    if (!parsed.relayUrl || !parsed.nodeId) {
      return null;
    }
    return {
      relayUrl: parsed.relayUrl,
      nodeId: parsed.nodeId,
      ...(parsed.nodeName ? { nodeName: parsed.nodeName } : {}),
      allowInsecureLan: Boolean(parsed.allowInsecureLan),
    };
  } catch {
    return null;
  }
}

export function setRelayConnectionConfig(params: {
  relayUrl: string;
  nodeId: string;
  relayToken: string;
  nodeName?: string;
  allowInsecureLan?: boolean;
}): { endpointUrl: string; normalizedRelayUrl: string } {
  const urlCheck = validateRelayUrl(params.relayUrl, {
    allowInsecureLan: Boolean(params.allowInsecureLan),
  });
  if (!urlCheck.ok) {
    throw new Error(urlCheck.message);
  }
  const nodeId = params.nodeId.trim();
  const relayToken = params.relayToken.trim();
  if (!nodeId || !relayToken) {
    throw new Error("请填写完整的桌面节点 ID 与中转访问密钥");
  }

  const endpointUrl = buildRelayNodeEndpointUrl(urlCheck.normalizedUrl, nodeId);
  setServerBaseUrl(endpointUrl);
  setRelayAccessToken(relayToken);
  if (typeof window !== "undefined") {
    try {
      const meta: RelayConnectionMeta = {
        relayUrl: urlCheck.normalizedUrl,
        nodeId,
        ...(params.nodeName?.trim() ? { nodeName: params.nodeName.trim() } : {}),
        allowInsecureLan: Boolean(params.allowInsecureLan),
      };
      window.localStorage.setItem(RELAY_META_STORAGE_KEY, JSON.stringify(meta));
    } catch {
      // ignore storage errors
    }
  }
  return { endpointUrl, normalizedRelayUrl: urlCheck.normalizedUrl };
}

export function clearRelayConnectionConfig(): void {
  setRelayAccessToken(null);
  if (typeof window !== "undefined") {
    try {
      window.localStorage.removeItem(RELAY_META_STORAGE_KEY);
    } catch {
      // ignore storage errors
    }
  }
}

export function usesAppBearerAuth(): boolean {
  return (
    isNativeAppRuntime() ||
    Boolean(getServerBaseUrl()) ||
    Boolean(getRelayAccessToken())
  );
}

export function resolveApiUrl(apiPath: string): string {
  if (/^https?:\/\//i.test(apiPath)) {
    return apiPath;
  }
  const base = getServerBaseUrl();
  if (!base) {
    return apiPath;
  }
  const suffix = apiPath.startsWith("/") ? apiPath : `/${apiPath}`;
  return `${base}${suffix}`;
}

export function resolveMediaUrl(apiPath: string): string {
  let full = resolveApiUrl(apiPath);
  const token = getAppSessionToken();
  if (token && usesAppBearerAuth()) {
    const sep = full.includes("?") ? "&" : "?";
    full = `${full}${sep}sessionToken=${encodeURIComponent(token)}`;
  }
  const relayToken = getRelayAccessToken();
  if (relayToken) {
    const sep = full.includes("?") ? "&" : "?";
    full = `${full}${sep}relayToken=${encodeURIComponent(relayToken)}`;
  }
  return full;
}

export function resolveSandboxUrl(apiPath: string): string {
  const full = resolveApiUrl(apiPath);
  const relayToken = getRelayAccessToken();
  if (!relayToken) {
    return full;
  }
  const sep = full.includes("?") ? "&" : "?";
  return `${full}${sep}relayToken=${encodeURIComponent(relayToken)}`;
}

export function resolveWsUrl(): string {
  return resolveCustomWsUrl("/ws/client");
}

export function resolveCustomWsUrl(wsPath: string): string {
  const normalizedPath = wsPath.startsWith("/") ? wsPath : `/${wsPath}`;
  if (typeof window === "undefined") {
    return `ws://127.0.0.1:3900${normalizedPath}`;
  }
  const base = getServerBaseUrl();
  let wsBase: string;
  if (base) {
    const parsed = new URL(base);
    const wsProto = parsed.protocol === "https:" ? "wss:" : "ws:";
    const basePath = parsed.pathname.replace(/\/+$/, "");
    wsBase = `${wsProto}//${parsed.host}${basePath}${normalizedPath}`;
  } else {
    const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
    wsBase = `${protocol}//${window.location.host}${normalizedPath}`;
  }
  const params: string[] = [];
  const token = getAppSessionToken();
  if (token && usesAppBearerAuth()) {
    params.push(`token=${encodeURIComponent(token)}`);
  }
  const relayToken = getRelayAccessToken();
  if (relayToken) {
    params.push(`relayToken=${encodeURIComponent(relayToken)}`);
  }
  if (params.length === 0) {
    return wsBase;
  }
  const sep = wsBase.includes("?") ? "&" : "?";
  return `${wsBase}${sep}${params.join("&")}`;
}

export interface DesktopStaleServerInfo {
  port: number;
  serverVersion: string | null;
  pid: number | null;
  imageName: string | null;
  executablePath: string | null;
  commandLine: string | null;
  matchedSignature: boolean;
  matchReason: string | null;
  accessDenied: boolean;
  requiresElevation: boolean;
  stopAttempted: boolean;
  stopError: string | null;
}

export interface DesktopRuntimeInfo {
  serverUrl: string;
  managedServer: boolean;
  appVersion: string;
  localServerAvailable: boolean;
  localServerRunning?: boolean;
  canLaunchLocalServer?: boolean;
  serverSource?: string | null;
  lastServerError?: string | null;
  serverLogPath?: string | null;
  launchLogPath?: string | null;
  corsAllowsElectron?: boolean | null;
  serverVersion?: string | null;
  serverPid?: number | null;
  spawnMode?: string | null;
  activePort?: number;
  staleServer?: DesktopStaleServerInfo | null;
  installDirWritable?: boolean;
  installBundlePath?: string | null;
}

export interface DesktopDiagnosticsInfo {
  appVersion: string;
  platform: string;
  arch: string;
  electronVersion: string;
  chromeVersion: string;
  nodeVersion: string;
  isPackaged: boolean;
  execPath: string;
  resourceDir: string | null;
  resolvedStudioRoot: string | null;
  resolvedStudioSource: string | null;
  nodeBin: string | null;
  envOverrideWarnings?: string[];
  webDistDir: string | null;
  dataDir: string;
  serverUrl: string;
  activePort: number;
  managedServer: boolean;
  localServerRunning: boolean;
  canLaunchLocalServer: boolean;
  serverSource: string | null;
  spawnMode: string | null;
  nativeSpawnerAvailable: boolean | null;
  nativeSpawnerError: string | null;
  proxyForLocalServer: string | null;
  probe: {
    probe: "down" | "healthy" | "port_occupied_by_other";
    serverVersion: string | null;
    serverPid: number | null;
    corsAllowsElectron: boolean | null;
    error: string | null;
  };
  staleServer?: DesktopStaleServerInfo | null;
  lastServerError: string | null;
  serverLogPath: string;
  launchLogPath: string;
  launchLogTail: string;
  serverLogTail: string;
}

let desktopLocalServerPort = "3900";
let localAutoAuthPausedForSwitch = false;

export function isRelayMode(): boolean {
  return Boolean(getRelayAccessToken());
}

export function getDesktopLocalServerPort(): number {
  const parsed = Number.parseInt(desktopLocalServerPort, 10);
  return Number.isInteger(parsed) && parsed > 0 && parsed <= 65535 ? parsed : 3900;
}

export function getDesktopLocalServerUrl(): string {
  return `http://127.0.0.1:${getDesktopLocalServerPort()}`;
}

export function setLocalAutoAuthPausedForSwitch(paused: boolean): void {
  localAutoAuthPausedForSwitch = Boolean(paused);
}

export function isLocalAutoAuthPausedForSwitch(): boolean {
  return localAutoAuthPausedForSwitch;
}

function extractPortFromUrl(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl);
    return parsed.port || (parsed.protocol === "https:" ? "443" : "80");
  } catch {
    return null;
  }
}

function getDesktopInvoker():
  | (<T>(cmd: string, args?: Record<string, unknown>) => Promise<T>)
  | null {
  if (typeof window === "undefined") {
    return null;
  }
  const win = window as unknown as {
    gsDesktop?: GsDesktopBridge;
    __TAURI__?: TauriInvokeGlobal;
    __TAURI_INTERNALS__?: TauriInternalsGlobal;
  };
  if (win.gsDesktop && typeof win.gsDesktop.invoke === "function") {
    return (cmd, args) => win.gsDesktop!.invoke(cmd, args);
  }
  return win.__TAURI__?.core?.invoke ?? win.__TAURI_INTERNALS__?.invoke ?? null;
}

export async function invokeDesktopCommandRaw<T>(
  cmd: string,
  args?: Record<string, unknown>,
): Promise<T> {
  if (typeof window === "undefined" || !isDesktopRuntime()) {
    throw new Error("当前不是桌面应用运行时");
  }
  const invoker = getDesktopInvoker();
  if (!invoker) {
    throw new Error("桌面 IPC 调用通道不可用");
  }
  return invoker<T>(cmd, args);
}

async function invokeDesktopCommandResult<T>(
  cmd: string,
  args?: Record<string, unknown>,
): Promise<{ ok: true; data: T } | { ok: false; error: string }> {
  if (typeof window === "undefined" || !isDesktopRuntime()) {
    return { ok: false, error: "当前不是桌面应用运行时" };
  }
  const invoker = getDesktopInvoker();
  if (!invoker) {
    return { ok: false, error: "桌面 IPC 调用通道不可用" };
  }
  try {
    const data = await invoker<T>(cmd, args);
    return { ok: true, data };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

async function invokeDesktopCommand<T>(
  cmd: string,
  args?: Record<string, unknown>,
): Promise<T | null> {
  const res = await invokeDesktopCommandResult<T>(cmd, args);
  return res.ok ? res.data : null;
}

export async function bootstrapDesktopRuntime(): Promise<DesktopRuntimeInfo | null> {
  if (!isDesktopRuntime()) {
    desktopLocalServerPort = "3900";
    return null;
  }
  const info = await invokeDesktopCommand<DesktopRuntimeInfo>(
    "get_desktop_runtime_info",
  );
  if (info?.serverUrl) {
    const port = extractPortFromUrl(info.serverUrl);
    if (port) {
      desktopLocalServerPort = port;
    }
  } else if (
    typeof info?.activePort === "number" &&
    Number.isInteger(info.activePort) &&
    info.activePort > 0 &&
    info.activePort <= 65535
  ) {
    desktopLocalServerPort = String(info.activePort);
  }
  if (typeof window !== "undefined") {
    try {
      const existing =
        window.localStorage.getItem(SERVER_URL_STORAGE_KEY)?.trim() ?? "";
      if (!existing && info?.serverUrl) {
        setServerBaseUrl(info.serverUrl);
      } else if (
        existing &&
        info?.serverUrl &&
        (isManagedLoopbackFallbackUrl(existing) ||
          (info.serverUrl !== DEFAULT_TAURI_SERVER_URL &&
            isLocalLoopbackServerUrl(existing)))
      ) {
        setServerBaseUrl(info.serverUrl);
      }
    } catch {
      // ignore storage errors
    }
  }
  return info ?? null;
}

function isManagedLoopbackFallbackUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.toLowerCase();
    if (
      host !== "127.0.0.1" &&
      host !== "localhost" &&
      host !== "::1" &&
      host !== "[::1]"
    ) {
      return false;
    }
    const portNum = Number.parseInt(
      parsed.port || (parsed.protocol === "https:" ? "443" : "80"),
      10,
    );
    return Number.isInteger(portNum) && portNum >= 3900 && portNum <= 3920;
  } catch {
    return false;
  }
}

export function isLocalLoopbackServerUrl(rawUrl?: string): boolean {
  const raw = (rawUrl !== undefined ? rawUrl : getServerBaseUrl()).trim();
  if (!raw) {
    return isDesktopRuntime();
  }
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return false;
  }
  const host = parsed.hostname.toLowerCase();
  if (
    host !== "127.0.0.1" &&
    host !== "localhost" &&
    host !== "::1" &&
    host !== "[::1]"
  ) {
    return false;
  }
  const effectivePort =
    parsed.port || (parsed.protocol === "https:" ? "443" : "80");
  return (
    effectivePort === "3900" ||
    (isDesktopRuntime() && effectivePort === desktopLocalServerPort)
  );
}

export function isLocalDesktopServerUrl(
  url?: string,
  localPort?: number | null,
): boolean {
  if (isRelayMode()) {
    return false;
  }
  const raw = (url !== undefined ? url : getServerBaseUrl()).trim();
  if (!raw) {
    return isDesktopRuntime();
  }
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return false;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return false;
  }
  const host = parsed.hostname.toLowerCase();
  if (
    host !== "127.0.0.1" &&
    host !== "localhost" &&
    host !== "::1" &&
    host !== "[::1]"
  ) {
    return false;
  }
  const effectivePort =
    parsed.port || (parsed.protocol === "https:" ? "443" : "80");
  if (
    typeof localPort === "number" &&
    Number.isInteger(localPort) &&
    localPort > 0 &&
    localPort <= 65535
  ) {
    return effectivePort === String(localPort);
  }
  return (
    effectivePort === "3900" ||
    (isDesktopRuntime() && effectivePort === desktopLocalServerPort)
  );
}

/**
 * Returns true only when running inside the desktop shell (Tauri / Electron) connected to
 * the local loopback control-plane server (never LAN or Relay).
 */
export function isConnectedToLocalDesktopServer(): boolean {
  return (
    isDesktopRuntime() &&
    !getRelayAccessToken() &&
    isLocalLoopbackServerUrl()
  );
}

export async function bootstrapLocalDesktopSession(
  serverUrl?: string,
): Promise<LocalDesktopBootstrapResult | null> {
  if (!isElectronRuntime()) {
    return null;
  }
  const res = await invokeDesktopCommand<LocalDesktopBootstrapResult>(
    "bootstrap_local_desktop_session",
    serverUrl ? { serverUrl } : {},
  );
  if (!res || typeof res !== "object" || typeof res.ok !== "boolean") {
    return null;
  }
  if (res.ok) {
    if (
      typeof res.sessionToken !== "string" ||
      !res.sessionToken.trim() ||
      !res.user
    ) {
      return null;
    }
    return res;
  }
  if (typeof res.code !== "string" || !res.code.trim()) {
    return null;
  }
  return res;
}

export interface UnityNativeSurfaceCapabilities {
  supported: boolean;
  platform: string;
  backend: string;
}

export interface UnityNativeSurfaceOverlay {
  cornerRadius: number;
  cutoutKind: number;
  cutoutX: number;
  cutoutY: number;
  cutoutW: number;
  cutoutH: number;
  cutoutRadius: number;
  showSafeArea: boolean;
  safeTop: number;
  safeBottom: number;
  safeLeft: number;
  safeRight: number;
}

export interface UnityNativeSurfaceRect {
  x: number;
  y: number;
  width: number;
  height: number;
  dpr: number;
  visible: boolean;
  overlay?: UnityNativeSurfaceOverlay;
}

export interface UnityNativeSurfaceAttachResult {
  ok: boolean;
  backend: string;
  generation: number;
  hotUpdated: boolean;
  message: string | null;
}

const UNSUPPORTED_NATIVE_SURFACE_CAPS: UnityNativeSurfaceCapabilities = {
  supported: false,
  platform: "web",
  backend: "none",
};

/** Queries native zero-copy Unity surface host capabilities from desktop IPC. */
export async function getUnityNativeSurfaceCapabilities(): Promise<UnityNativeSurfaceCapabilities> {
  if (!isDesktopRuntime()) {
    return UNSUPPORTED_NATIVE_SURFACE_CAPS;
  }
  const caps = await invokeDesktopCommand<UnityNativeSurfaceCapabilities>(
    "unity_native_surface_capabilities",
  );
  if (!caps || typeof caps.supported !== "boolean") {
    return { supported: false, platform: "unknown", backend: "none" };
  }
  return caps;
}

/** Attaches or hot-updates the local native zero-copy Unity surface inside the desktop window. */
export async function attachUnityNativeSurface(
  surface: UnityNativeSurfaceInfo,
  rect: UnityNativeSurfaceRect,
): Promise<UnityNativeSurfaceAttachResult | null> {
  if (!isDesktopRuntime()) {
    return null;
  }
  const res = await invokeDesktopCommandResult<UnityNativeSurfaceAttachResult>(
    "unity_native_surface_attach",
    { params: { surface, rect } },
  );
  if (res.ok) {
    return res.data;
  }
  return {
    ok: false,
    backend: "none",
    generation: surface.generation,
    hotUpdated: false,
    message: res.error,
  };
}

/** Updates geometry and visibility of the attached local native Unity surface. */
export async function updateUnityNativeSurfaceRect(
  rect: UnityNativeSurfaceRect,
): Promise<boolean> {
  if (!isDesktopRuntime()) {
    return false;
  }
  const ok = await invokeDesktopCommand<boolean>(
    "unity_native_surface_update_rect",
    { rect },
  );
  return Boolean(ok);
}

/** Detaches the local native zero-copy Unity surface if currently attached. */
export async function detachUnityNativeSurface(): Promise<boolean> {
  if (!isDesktopRuntime()) {
    return false;
  }
  const ok = await invokeDesktopCommand<boolean>("unity_native_surface_detach");
  return Boolean(ok);
}

export interface EnsureDesktopLocalServerResult {
  localServerAvailable: boolean;
  localServerRunning?: boolean;
  serverUrl?: string;
  error?: string | null;
  serverLogPath?: string | null;
  launchLogPath?: string | null;
  corsAllowsElectron?: boolean | null;
  serverVersion?: string | null;
  serverPid?: number | null;
  staleServer?: DesktopStaleServerInfo | null;
  canLaunchLocalServer?: boolean;
  serverSource?: string | null;
}

function mapDesktopRuntimeInfoToResult(res: DesktopRuntimeInfo): EnsureDesktopLocalServerResult {
  if (typeof res.serverUrl === "string" && res.serverUrl.trim()) {
    const port = extractPortFromUrl(res.serverUrl);
    if (port && isLocalLoopbackServerUrl()) {
      desktopLocalServerPort = port;
      const current = getServerBaseUrl();
      if (!current || current !== normalizeServerUrl(res.serverUrl)) {
        setServerBaseUrl(res.serverUrl);
      }
    }
  }
  const running =
    typeof res.localServerRunning === "boolean"
      ? res.localServerRunning
      : Boolean(res.localServerAvailable);
  return {
    localServerAvailable: running,
    localServerRunning: running,
    ...(typeof res.serverUrl === "string" ? { serverUrl: res.serverUrl } : {}),
    error: res.lastServerError ?? null,
    serverLogPath: res.serverLogPath ?? null,
    launchLogPath: res.launchLogPath ?? null,
    corsAllowsElectron: res.corsAllowsElectron ?? null,
    serverVersion: res.serverVersion ?? null,
    serverPid: res.serverPid ?? null,
    staleServer: res.staleServer ?? null,
    ...(typeof res.canLaunchLocalServer === "boolean"
      ? { canLaunchLocalServer: res.canLaunchLocalServer }
      : {}),
    serverSource: res.serverSource ?? null,
  };
}

export async function ensureDesktopLocalServer(): Promise<EnsureDesktopLocalServerResult | null> {
  if (
    !isDesktopRuntime() ||
    Boolean(getRelayAccessToken()) ||
    !isLocalLoopbackServerUrl()
  ) {
    return null;
  }
  const invoked = await invokeDesktopCommandResult<DesktopRuntimeInfo>(
    "ensure_local_server",
  );
  if (!invoked.ok) {
    return {
      localServerAvailable: false,
      localServerRunning: false,
      error: invoked.error,
    };
  }
  if (!invoked.data) {
    return null;
  }
  return mapDesktopRuntimeInfoToResult(invoked.data);
}

export async function stopStaleDesktopServerAndRetry(
  pid?: number | null,
): Promise<EnsureDesktopLocalServerResult | null> {
  if (
    !isDesktopRuntime() ||
    Boolean(getRelayAccessToken()) ||
    !isLocalLoopbackServerUrl()
  ) {
    return null;
  }
  const args =
    typeof pid === "number" && Number.isInteger(pid) && pid > 0 ? { pid } : undefined;
  const invoked = await invokeDesktopCommandResult<DesktopRuntimeInfo>(
    "stop_stale_server_and_retry",
    args,
  );
  if (!invoked.ok) {
    return {
      localServerAvailable: false,
      localServerRunning: false,
      error: invoked.error,
    };
  }
  if (!invoked.data) {
    return null;
  }
  return mapDesktopRuntimeInfoToResult(invoked.data);
}

export async function getDesktopDiagnostics(): Promise<DesktopDiagnosticsInfo | null> {
  if (!isDesktopRuntime()) {
    return null;
  }
  return invokeDesktopCommand<DesktopDiagnosticsInfo>("get_desktop_diagnostics");
}

export async function openDesktopLogDirectory(): Promise<{
  ok: boolean;
  path?: string;
  error?: string | null;
}> {
  if (!isDesktopRuntime()) {
    return { ok: false, error: "当前不是桌面应用运行时" };
  }
  const res = await invokeDesktopCommandResult<{
    ok: boolean;
    path: string;
    error?: string | null;
  }>("open_log_directory");
  if (!res.ok) {
    return { ok: false, error: res.error };
  }
  return res.data;
}

export async function pickNativeDesktopDirectory(args?: {
  title?: string;
  defaultPath?: string;
  buttonLabel?: string;
}): Promise<{ supported: boolean; canceled: boolean; path: string | null }> {
  if (!isElectronRuntime() || !isConnectedToLocalDesktopServer()) {
    return { supported: false, canceled: true, path: null };
  }
  const res = await invokeDesktopCommandResult<{
    canceled: boolean;
    path: string | null;
  }>("pick_directory", {
    ...(args?.title ? { title: args.title } : {}),
    ...(args?.defaultPath ? { defaultPath: args.defaultPath } : {}),
    ...(args?.buttonLabel ? { buttonLabel: args.buttonLabel } : {}),
  });
  if (!res.ok) {
    return { supported: false, canceled: true, path: null };
  }
  return {
    supported: true,
    canceled: Boolean(res.data?.canceled),
    path: res.data?.path ?? null,
  };
}

export function formatDesktopDiagnosticsReport(
  diag: DesktopDiagnosticsInfo,
  extra?: { clientError?: string | null; targetServerUrl?: string | null },
): string {
  const lines = [
    `GameStudio Desktop Diagnostics (v${diag.appVersion})`,
    `Platform: ${diag.platform}/${diag.arch} | Packaged: ${diag.isPackaged}`,
    `Versions: Electron=${diag.electronVersion || "n/a"}, Chrome=${diag.chromeVersion || "n/a"}, Node=${diag.nodeVersion || "n/a"}`,
    `Target URL: ${extra?.targetServerUrl || diag.serverUrl} | Active Port: ${diag.activePort} | Managed: ${diag.managedServer}`,
    `Exec: ${diag.execPath}`,
    `ResourceDir: ${diag.resourceDir ?? "null"}`,
    `StudioRoot: ${diag.resolvedStudioRoot ?? "null"} (source=${diag.resolvedStudioSource ?? "none"})`,
    `NodeBin: ${diag.nodeBin ?? "null"}`,
    ...(diag.envOverrideWarnings && diag.envOverrideWarnings.length > 0
      ? [`EnvWarnings: ${diag.envOverrideWarnings.join("; ")}`]
      : []),
    `WebDist: ${diag.webDistDir ?? "null"}`,
    `DataDir: ${diag.dataDir}`,
    `SpawnMode: ${diag.spawnMode ?? "none"} | NativeSpawner: ${String(diag.nativeSpawnerAvailable)}${diag.nativeSpawnerError ? ` (${diag.nativeSpawnerError})` : ""}`,
    `Proxy(127.0.0.1): ${diag.proxyForLocalServer ?? "unknown"}`,
    `Probe: status=${diag.probe.probe}, serverVersion=${diag.probe.serverVersion ?? "null"}, pid=${diag.probe.serverPid ?? "null"}, corsAllowsElectron=${String(diag.probe.corsAllowsElectron)}${diag.probe.error ? `, error=${diag.probe.error}` : ""}`,
    ...(diag.staleServer
      ? [
          `StaleServer: port=${diag.staleServer.port}, serverVersion=${diag.staleServer.serverVersion ?? "null"}, pid=${diag.staleServer.pid ?? "null"}, image=${diag.staleServer.imageName ?? "null"}, exe=${diag.staleServer.executablePath ?? "null"}, cmd=${diag.staleServer.commandLine ?? "null"}, matched=${diag.staleServer.matchedSignature} (${diag.staleServer.matchReason ?? "none"}), accessDenied=${diag.staleServer.accessDenied}, requiresElevation=${diag.staleServer.requiresElevation}, stopAttempted=${diag.staleServer.stopAttempted}, stopError=${diag.staleServer.stopError ?? "none"}`,
        ]
      : []),
    `LocalServerRunning: ${diag.localServerRunning} | ServerSource: ${diag.serverSource ?? "null"}`,
    `LastServerError: ${diag.lastServerError ?? "none"}`,
    ...(extra?.clientError ? [`ClientError: ${extra.clientError}`] : []),
    `LaunchLog: ${diag.launchLogPath}`,
    `ServerLog: ${diag.serverLogPath}`,
    `--- desktop-launch.log tail ---`,
    diag.launchLogTail || "(empty)",
    `--- server-daemon.log tail ---`,
    diag.serverLogTail || "(empty)",
  ];
  return lines.join("\n");
}

export interface DesktopUpdateProgressPayload {
  phase: "downloading" | "installing" | "installed" | string;
  downloadedBytes: number;
  totalBytes: number | null;
  version: string | null;
  message: string | null;
}

export async function restartDesktopLocalServer(): Promise<{
  ok: boolean;
  runtime?: DesktopRuntimeInfo;
  error?: string;
}> {
  if (
    !isDesktopRuntime() ||
    Boolean(getRelayAccessToken()) ||
    !isLocalLoopbackServerUrl()
  ) {
    return {
      ok: false,
      error: "当前未连接本机桌面控制面服务",
    };
  }
  const invoked = await invokeDesktopCommandResult<DesktopRuntimeInfo>(
    "restart_local_server",
  );
  if (!invoked.ok) {
    return { ok: false, error: invoked.error };
  }
  if (typeof invoked.data.serverUrl === "string") {
    const port = extractPortFromUrl(invoked.data.serverUrl);
    if (port) {
      desktopLocalServerPort = port;
    }
  }
  return { ok: true, runtime: invoked.data };
}

/**
 * 仅刷新/重载客户端 UI 界面（绝不停止或重启服务端，后台任务持续运行）：
 * - 桌面端（Tauri）：优先通过原生命令重载 WebView；
 * - 浏览器 / PWA / 移动端（或原生命令降级）：清理旧 `gamestudio-shell-*` 缓存并刷新页面。
 */
export async function reloadClientUiOnly(deps?: {
  cachesApi?: CacheStorage | null;
  serviceWorker?: ServiceWorkerContainer | null;
  reload?: () => void;
}): Promise<void> {
  if (isDesktopRuntime()) {
    const invoked = await invokeDesktopCommandResult<void>("reload_client_ui");
    if (invoked.ok) {
      return;
    }
  }

  const cachesApi =
    deps && "cachesApi" in deps
      ? deps.cachesApi
      : typeof caches !== "undefined"
        ? caches
        : null;
  const serviceWorker =
    deps && "serviceWorker" in deps
      ? deps.serviceWorker
      : typeof navigator !== "undefined" && "serviceWorker" in navigator
        ? navigator.serviceWorker
        : null;
  const reload =
    deps?.reload ??
    (() => {
      if (typeof window !== "undefined") {
        window.location.reload();
      }
    });

  if (cachesApi) {
    try {
      const keys = await cachesApi.keys();
      await Promise.all(
        keys
          .filter((key) => key.startsWith("gamestudio-shell-"))
          .map((key) => cachesApi.delete(key)),
      );
    } catch {
      // 忽略受限 WebView 下的缓存清理异常
    }
  }

  if (serviceWorker && typeof serviceWorker.getRegistrations === "function") {
    try {
      const regs = await serviceWorker.getRegistrations();
      await Promise.all(
        regs.map(async (reg) => {
          try {
            reg.waiting?.postMessage({ type: "SKIP_WAITING" });
          } catch {
            // ignore
          }
          try {
            await reg.update();
          } catch {
            // ignore
          }
        }),
      );
    } catch {
      // ignore
    }
  }

  reload();
}

/** 仅重启桌面客户端壳进程（保持本地后台服务端与正在运行的任务不中断） */
export async function relaunchDesktopClientOnly(): Promise<{
  ok: boolean;
  error?: string;
}> {
  if (!isDesktopRuntime()) {
    return { ok: false, error: "当前不是桌面端运行环境" };
  }
  const invoked = await invokeDesktopCommandResult<void>("relaunch_client_only");
  if (!invoked.ok) {
    return { ok: false, error: invoked.error };
  }
  return { ok: true };
}

function subscribeDesktopEvent<T>(
  eventName: string,
  handler: (payload: T | undefined) => void,
): () => void {
  if (typeof window === "undefined" || !isDesktopRuntime()) {
    return () => {};
  }
  const win = window as unknown as {
    gsDesktop?: GsDesktopBridge;
    __TAURI__?: {
      event?: {
        listen?: (
          event: string,
          cb: (ev: { payload?: T }) => void,
        ) => Promise<() => void> | (() => void);
      };
    };
  };
  const listenFn =
    win.gsDesktop && typeof win.gsDesktop.listen === "function"
      ? (name: string, cb: (ev: { payload?: T } | T) => void) =>
          win.gsDesktop!.listen!<T>(name, cb)
      : win.__TAURI__?.event?.listen;
  if (typeof listenFn !== "function") {
    return () => {};
  }
  let cancelled = false;
  let unlisten: (() => void) | null = null;
  try {
    const maybePromise = listenFn(eventName, (ev) => {
      if (cancelled) return;
      const isEnvelope =
        ev && typeof ev === "object" && "payload" in (ev as Record<string, unknown>);
      const payload = isEnvelope ? (ev as { payload?: T }).payload : (ev as T);
      handler(payload);
    });
    if (typeof maybePromise === "function") {
      unlisten = maybePromise;
    } else if (maybePromise && typeof maybePromise.then === "function") {
      void maybePromise
        .then((fn) => {
          if (cancelled) {
            try {
              fn();
            } catch {}
          } else {
            unlisten = fn;
          }
        })
        .catch(() => undefined);
    }
  } catch {
    return () => {};
  }
  return () => {
    cancelled = true;
    if (unlisten) {
      try {
        unlisten();
      } catch {}
    }
  };
}

export function subscribeDesktopUpdateProgress(
  onProgress: (payload: DesktopUpdateProgressPayload) => void,
): () => void {
  return subscribeDesktopEvent<DesktopUpdateProgressPayload>(
    "desktop-update-progress",
    (payload) => {
      if (payload) {
        onProgress(payload);
      }
    },
  );
}

export function subscribeDesktopServerRecovered(
  onRecovered: (payload?: { port?: number }) => void,
): () => void {
  return subscribeDesktopEvent<{ port?: number }>("local-server-recovered", (payload) => {
    if (
      payload &&
      typeof payload.port === "number" &&
      Number.isInteger(payload.port) &&
      payload.port > 0 &&
      payload.port <= 65535 &&
      !getRelayAccessToken() &&
      isLocalLoopbackServerUrl()
    ) {
      desktopLocalServerPort = String(payload.port);
      setServerBaseUrl(`http://127.0.0.1:${payload.port}`);
    }
    onRecovered(payload);
  });
}

export async function syncNativeBadge(count: number): Promise<void> {
  if (isDesktopRuntime()) {
    await invokeDesktopCommand("set_tray_badge", { count });
  }
}

export function syncDocumentThemeMeta(
  theme: "light" | "dark",
  bgHex: string,
): void {
  if (typeof document === "undefined") {
    return;
  }
  const ensureMeta = (name: string): HTMLMetaElement | null => {
    let el = document.head.querySelector<HTMLMetaElement>(`meta[name="${name}"]`);
    if (!el && document.head) {
      el = document.createElement("meta");
      el.setAttribute("name", name);
      document.head.appendChild(el);
    }
    return el;
  };
  ensureMeta("theme-color")?.setAttribute("content", bgHex);
  ensureMeta("apple-mobile-web-app-status-bar-style")?.setAttribute(
    "content",
    theme === "dark" ? "black-translucent" : "default",
  );
  document.documentElement.dataset.platform = getAppPlatformLabel();
}

const DEFAULT_DARK_STATUS_BAR_BG = "#141517";
const DEFAULT_LIGHT_STATUS_BAR_BG = "#eceef2";

function isHexColor(value: string): boolean {
  return /^#[0-9a-f]{3}([0-9a-f]{3})?$/i.test(value);
}

export function resolveStatusBarBackgroundColor(
  theme: "light" | "dark",
  bgHex?: string,
): string {
  const trimmedBg = bgHex?.trim() ?? "";
  if (typeof document !== "undefined") {
    const root = document.documentElement;
    const inlineRail = root.style.getPropertyValue("--gs-rail").trim();
    const inlineBg = root.style.getPropertyValue("--gs-bg").trim();
    const rootTheme = root.dataset.theme;
    if (
      isHexColor(inlineRail) &&
      (!rootTheme || rootTheme === theme) &&
      (!trimmedBg || (inlineBg && inlineBg.toLowerCase() === trimmedBg.toLowerCase()))
    ) {
      return inlineRail.toLowerCase();
    }
  }
  if (isHexColor(trimmedBg)) {
    return trimmedBg.toLowerCase();
  }
  return theme === "light" ? DEFAULT_LIGHT_STATUS_BAR_BG : DEFAULT_DARK_STATUS_BAR_BG;
}

export const DEFAULT_WINDOWS_CAPTION_INSET_RIGHT_PX = 138;
export const MIN_WINDOWS_CAPTION_INSET_RIGHT_PX = 138;
export const MAX_WINDOWS_CAPTION_INSET_RIGHT_PX = 240;

export interface WindowControlsOverlayRectLike {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface WindowControlsOverlayLike {
  visible?: boolean;
  getTitlebarAreaRect?: () => WindowControlsOverlayRectLike;
  addEventListener?: (type: "geometrychange", listener: () => void) => void;
  removeEventListener?: (type: "geometrychange", listener: () => void) => void;
}

export function resolveWindowsTitleBarBgHex(params: {
  themeId: string;
  bgHex: string;
  surfaceHex: string;
  isAuthenticatedShell: boolean;
}): string {
  if (!params.isAuthenticatedShell) {
    return params.bgHex;
  }
  if (
    params.themeId === "studio-quiet-dark" ||
    params.themeId === "studio-quiet-light"
  ) {
    return params.surfaceHex;
  }
  return params.bgHex;
}

export function computeWindowsOverlayRightInsetPx(params: {
  innerWidth: number;
  titlebarRect?: WindowControlsOverlayRectLike | null;
}): number {
  const { innerWidth, titlebarRect } = params;
  if (
    !titlebarRect ||
    !Number.isFinite(innerWidth) ||
    innerWidth <= 0 ||
    !Number.isFinite(titlebarRect.x) ||
    !Number.isFinite(titlebarRect.width) ||
    titlebarRect.width <= 0
  ) {
    return DEFAULT_WINDOWS_CAPTION_INSET_RIGHT_PX;
  }
  const rawInset = Math.round(innerWidth - (titlebarRect.x + titlebarRect.width));
  if (!Number.isFinite(rawInset) || rawInset < 80) {
    return DEFAULT_WINDOWS_CAPTION_INSET_RIGHT_PX;
  }
  return Math.min(
    MAX_WINDOWS_CAPTION_INSET_RIGHT_PX,
    Math.max(MIN_WINDOWS_CAPTION_INSET_RIGHT_PX, rawInset),
  );
}

export function subscribeWindowsCaptionOverlayInset(
  targetDoc?: Document,
): () => void {
  const doc =
    targetDoc ?? (typeof document !== "undefined" ? document : undefined);
  const root = doc?.documentElement;
  if (!root) {
    return () => {};
  }
  if (!isWindowsElectronRuntime() || typeof window === "undefined") {
    root.style.removeProperty("--gs-win-caption-w");
    return () => {};
  }
  const overlay = (
    window.navigator as unknown as {
      windowControlsOverlay?: WindowControlsOverlayLike;
    }
  )?.windowControlsOverlay;
  const sync = () => {
    const rect = overlay?.visible
      ? overlay.getTitlebarAreaRect?.() ?? null
      : null;
    const insetPx = computeWindowsOverlayRightInsetPx({
      innerWidth: window.innerWidth,
      titlebarRect: rect,
    });
    root.style.setProperty("--gs-win-caption-w", `${insetPx}px`);
  };
  sync();
  overlay?.addEventListener?.("geometrychange", sync);
  window.addEventListener("resize", sync);
  return () => {
    overlay?.removeEventListener?.("geometrychange", sync);
    window.removeEventListener("resize", sync);
    root.style.removeProperty("--gs-win-caption-w");
  };
}

export async function syncWindowAppearance(
  theme: "light" | "dark",
  bgHex?: string,
  titleBarBgHex?: string,
  titleBarHeight?: number,
): Promise<void> {
  if (isDesktopRuntime()) {
    const payload: {
      theme: "light" | "dark";
      bgHex?: string;
      titleBarBgHex?: string;
      titleBarHeight?: number;
    } = {
      theme,
      ...(bgHex ? { bgHex } : {}),
      ...(titleBarBgHex ? { titleBarBgHex } : {}),
      ...(typeof titleBarHeight === "number" && Number.isFinite(titleBarHeight)
        ? { titleBarHeight: Math.round(titleBarHeight) }
        : {}),
    };
    await invokeDesktopCommand("set_window_appearance", payload);
  }
  if (isCapacitorRuntime()) {
    const plugins = getCapacitorGlobal()?.Plugins;
    const barStyle = theme === "dark" ? "DARK" : "LIGHT";
    const statusBarBg = resolveStatusBarBackgroundColor(theme, bgHex);
    try {
      await plugins?.StatusBar?.setOverlaysWebView?.({ overlay: false });
      await plugins?.StatusBar?.setStyle?.({ style: barStyle });
      await plugins?.StatusBar?.setBackgroundColor?.({ color: statusBarBg });
      if (getCapacitorPlatform() === "ios") {
        await plugins?.Keyboard?.setStyle?.({ style: barStyle });
      }
    } catch {
      // 忽略移动端原生状态栏/键盘插件不可用错误
    }
  }
}

export type HapticFeedbackKind =
  | "selection"
  | "light"
  | "medium"
  | "success"
  | "warning";

export async function triggerHapticFeedback(
  kind: HapticFeedbackKind = "light",
): Promise<void> {
  if (!isCapacitorRuntime()) {
    return;
  }
  const haptics = getCapacitorGlobal()?.Plugins?.Haptics;
  if (!haptics) {
    return;
  }
  try {
    switch (kind) {
      case "selection":
        await haptics.selectionChanged?.();
        break;
      case "light":
        await haptics.impact?.({ style: "LIGHT" });
        break;
      case "medium":
        await haptics.impact?.({ style: "MEDIUM" });
        break;
      case "success":
        await haptics.notification?.({ type: "SUCCESS" });
        break;
      case "warning":
        await haptics.notification?.({ type: "WARNING" });
        break;
    }
  } catch {
    // 忽略设备不支持触感反馈的异常
  }
}

export function dismissMobileKeyboard(): void {
  if (typeof document !== "undefined") {
    const active = document.activeElement as HTMLElement | null;
    if (
      active &&
      (active.tagName === "INPUT" ||
        active.tagName === "TEXTAREA" ||
        active.tagName === "SELECT" ||
        active.isContentEditable)
    ) {
      active.blur();
    }
  }
  if (isCapacitorRuntime()) {
    void getCapacitorGlobal()?.Plugins?.Keyboard?.hide?.()?.catch?.(() => undefined);
  }
}

export function subscribeMobileKeyboard(
  onChange: (state: { open: boolean; height: number }) => void,
): () => void {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return () => {};
  }
  let disposed = false;
  let lastOpen = false;
  let lastHeight = 0;

  document.documentElement.dataset.keyboardOpen = "false";
  document.documentElement.style.setProperty("--gs-keyboard-height", "0px");

  const apply = (open: boolean, height: number) => {
    if (disposed) {
      return;
    }
    const normalizedHeight = open ? Math.max(0, Math.round(height)) : 0;
    document.documentElement.dataset.keyboardOpen = open ? "true" : "false";
    document.documentElement.style.setProperty(
      "--gs-keyboard-height",
      `${normalizedHeight}px`,
    );
    if (lastOpen !== open || lastHeight !== normalizedHeight) {
      lastOpen = open;
      lastHeight = normalizedHeight;
      onChange({ open, height: normalizedHeight });
    }
  };

  if (isCapacitorRuntime()) {
    const keyboard = getCapacitorGlobal()?.Plugins?.Keyboard;
    if (keyboard?.addListener) {
      const handles: CapacitorPluginHandle[] = [];
      const register = (
        eventName:
          | "keyboardWillShow"
          | "keyboardDidShow"
          | "keyboardWillHide"
          | "keyboardDidHide",
        cb: (info?: { keyboardHeight?: number }) => void,
      ) => {
        try {
          void Promise.resolve(keyboard.addListener!(eventName, cb))
            .then((handle) => {
              if (disposed) {
                void handle?.remove?.();
              } else if (handle) {
                handles.push(handle);
              }
            })
            .catch(() => undefined);
        } catch {
          // ignore listener errors
        }
      };

      register("keyboardWillShow", (info) =>
        apply(true, info?.keyboardHeight ?? 0),
      );
      register("keyboardDidShow", (info) =>
        apply(true, info?.keyboardHeight ?? 0),
      );
      register("keyboardWillHide", () => apply(false, 0));
      register("keyboardDidHide", () => apply(false, 0));

      return () => {
        disposed = true;
        for (const handle of handles) {
          try {
            void handle.remove?.();
          } catch {
            // ignore cleanup errors
          }
        }
        document.documentElement.dataset.keyboardOpen = "false";
        document.documentElement.style.setProperty("--gs-keyboard-height", "0px");
      };
    }
  }

  const vv = window.visualViewport;
  const handleViewportResize = () => {
    if (!vv || window.innerWidth >= 1024) {
      apply(false, 0);
      return;
    }
    const kbHeight = window.innerHeight - vv.height - vv.offsetTop;
    if (kbHeight > 120) {
      apply(true, kbHeight);
    } else {
      apply(false, 0);
    }
  };

  if (vv) {
    vv.addEventListener("resize", handleViewportResize);
  }
  window.addEventListener("resize", handleViewportResize);

  return () => {
    disposed = true;
    if (vv) {
      vv.removeEventListener("resize", handleViewportResize);
    }
    window.removeEventListener("resize", handleViewportResize);
    document.documentElement.dataset.keyboardOpen = "false";
    document.documentElement.style.setProperty("--gs-keyboard-height", "0px");
  };
}

export function subscribeCapacitorBackButton(handler: () => void): () => void {
  if (!isCapacitorRuntime()) {
    return () => {};
  }
  const appPlugin = getCapacitorGlobal()?.Plugins?.App;
  if (!appPlugin?.addListener) {
    return () => {};
  }
  let disposed = false;
  let handle: CapacitorPluginHandle | null = null;
  try {
    void Promise.resolve(appPlugin.addListener("backButton", handler))
      .then((res) => {
        if (disposed) {
          void res?.remove?.();
        } else {
          handle = res ?? null;
        }
      })
      .catch(() => undefined);
  } catch {
    // ignore listener error
  }
  return () => {
    disposed = true;
    try {
      void handle?.remove?.();
    } catch {
      // ignore cleanup error
    }
  };
}

/** Moves the Capacitor mobile app to background (or exits when minimizeApp is unavailable). */
export async function minimizeOrExitMobileApp(): Promise<boolean> {
  if (!isCapacitorRuntime()) {
    return false;
  }
  const appPlugin = getCapacitorGlobal()?.Plugins?.App;
  if (!appPlugin) {
    return false;
  }
  try {
    if (typeof appPlugin.minimizeApp === "function") {
      await appPlugin.minimizeApp();
      return true;
    }
    if (typeof appPlugin.exitApp === "function") {
      await appPlugin.exitApp();
      return true;
    }
  } catch {
    // 忽略平台不支持后台最小化/退出的错误
  }
  return false;
}

export type AppLifecycleResumeSource =
  | "capacitor_app_state"
  | "capacitor_resume"
  | "visibilitychange"
  | "pageshow"
  | "online";

export interface AppLifecycleHandlers {
  onForeground: (meta: {
    backgroundDurationMs: number;
    source: AppLifecycleResumeSource;
  }) => void;
  onBackground?: () => void;
}

/**
 * 统一订阅移动端 Capacitor App 前后台切换（appStateChange / resume / pause）
 * 与 WebView/浏览器生命周期事件（visibilitychange / pageshow / online），
 * 并对同一次切回前台的突发重复事件做去重防抖。
 */
export function subscribeAppLifecycle(
  handlers: AppLifecycleHandlers,
): () => void {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return () => {};
  }
  let disposed = false;
  let lastBackgroundAt: number | null = null;
  let lastForegroundFiredAt = 0;
  const handles: CapacitorPluginHandle[] = [];

  const markBackground = () => {
    if (disposed) {
      return;
    }
    if (lastBackgroundAt === null) {
      lastBackgroundAt = Date.now();
    }
    handlers.onBackground?.();
  };

  const triggerForeground = (source: AppLifecycleResumeSource) => {
    if (disposed) {
      return;
    }
    const now = Date.now();
    const minIntervalMs = source === "online" ? 150 : 350;
    if (now - lastForegroundFiredAt < minIntervalMs) {
      return;
    }
    lastForegroundFiredAt = now;
    const backgroundDurationMs =
      lastBackgroundAt !== null ? Math.max(0, now - lastBackgroundAt) : 0;
    lastBackgroundAt = null;
    handlers.onForeground({ backgroundDurationMs, source });
  };

  if (isCapacitorRuntime()) {
    const appPlugin = getCapacitorGlobal()?.Plugins?.App;
    if (appPlugin?.addListener) {
      const register = (
        eventName: "appStateChange" | "resume" | "pause",
        cb: (info?: { isActive?: boolean }) => void,
      ) => {
        try {
          void Promise.resolve(appPlugin.addListener!(eventName, cb))
            .then((handle) => {
              if (disposed) {
                void handle?.remove?.();
              } else if (handle) {
                handles.push(handle);
              }
            })
            .catch(() => undefined);
        } catch {
          // ignore listener errors
        }
      };

      register("appStateChange", (state) => {
        if (state?.isActive === false) {
          markBackground();
        } else if (state?.isActive === true) {
          triggerForeground("capacitor_app_state");
        }
      });
      register("resume", () => triggerForeground("capacitor_resume"));
      register("pause", () => markBackground());
    }
  }

  const onVisibilityChange = () => {
    if (document.visibilityState === "hidden") {
      markBackground();
    } else if (document.visibilityState === "visible") {
      triggerForeground("visibilitychange");
    }
  };
  const onPageShow = (event: PageTransitionEvent) => {
    if (event.persisted || document.visibilityState === "visible") {
      triggerForeground("pageshow");
    }
  };
  const onOnline = () => {
    triggerForeground("online");
  };

  document.addEventListener("visibilitychange", onVisibilityChange);
  window.addEventListener("pageshow", onPageShow);
  window.addEventListener("online", onOnline);

  return () => {
    disposed = true;
    document.removeEventListener("visibilitychange", onVisibilityChange);
    window.removeEventListener("pageshow", onPageShow);
    window.removeEventListener("online", onOnline);
    for (const handle of handles) {
      try {
        void handle.remove?.();
      } catch {
        // ignore cleanup errors
      }
    }
  };
}

let notificationSeq = 1;

export async function sendNativeNotification(
  title: string,
  body: string,
): Promise<void> {
  if (isDesktopRuntime()) {
    await invokeDesktopCommand("send_native_notification", { title, body });
    return;
  }
  if (isCapacitorRuntime()) {
    try {
      const cap = (window as unknown as { Capacitor?: CapacitorGlobal })
        .Capacitor;
      const localNotif = cap?.Plugins?.LocalNotifications;
      if (localNotif?.schedule) {
        const perm = await localNotif.checkPermissions?.();
        if (perm?.display !== "granted") {
          await localNotif.requestPermissions?.();
        }
        await localNotif.schedule({
          notifications: [
            {
              id: notificationSeq++,
              title,
              body,
            },
          ],
        });
      }
    } catch {
      // 忽略通知权限未授予错误
    }
    return;
  }
  if (
    typeof window !== "undefined" &&
    "Notification" in window &&
    Notification.permission === "granted"
  ) {
    try {
      new Notification(title, { body });
    } catch {
      // ignore browser notification failure
    }
  }
}

export interface ElectronBrowserBridgeInfo {
  url: string;
  token: string;
  bridgeId: string;
  profileDir: string;
  electronVersion: string;
  chromiumVersion: string;
}

export interface ElectronBrowserSlotBounds {
  x: number;
  y: number;
  width: number;
  height: number;
  borderRadius?: number;
  visible: boolean;
}

export interface ElectronBrowserFreezeResult {
  ok: boolean;
  dataUrl: string | null;
  width: number;
  height: number;
  seq: number;
}

export interface ElectronBrowserDirectActionArgs {
  action: "stop" | "focus" | "inspect_element" | "set_zoom";
  x?: number;
  y?: number;
  zoomFactor?: number;
}

export interface ElectronBrowserUiEvent {
  kind:
    | "tab_updated"
    | "devtools_changed"
    | "bridge_ready"
    | "stopped"
    | "navigation_error"
    | "navigation_error_cleared"
    | "http_auth_required"
    | "http_auth_resolved"
    | "vault_save_offer"
    | "vault_origin_matches"
    | "vault_state_changed"
    | "import_progress";
  payload?: Record<string, unknown>;
}

export interface ElectronHttpAuthRequestPayload {
  requestId: string;
  tabId: string | null;
  origin: string;
  url: string;
  realm: string;
  isProxy: boolean;
  scheme: string;
  host: string;
  port: number;
  savedUsernames: string[];
}

export interface ElectronVaultStatusResult {
  available: boolean;
  initialized: boolean;
  locked: boolean;
  lockTimeoutMin: number;
  credentialCount: number;
  neverSaveCount: number;
  bookmarkCount: number;
  historyCount: number;
  biometricAvailable: boolean;
  unavailableReason: string | null;
}

export interface ElectronVaultCredentialSummary {
  id: string;
  origin: string;
  host: string;
  usernameHint: string;
  source: string;
  createdAt: number;
  updatedAt: number;
  lastUsedAt: number | null;
}

export interface ElectronVaultCredentialSecret {
  id: string;
  origin: string;
  host: string;
  username: string;
  password: string;
  note: string;
  source: string;
  createdAt: number;
  updatedAt: number;
}

export interface ElectronVaultOriginHint {
  id: string;
  origin: string;
  host: string;
  usernameHint: string;
  updatedAt: number;
}

export interface ElectronVaultSaveOfferPayload {
  offerId: string;
  tabId?: string;
  origin?: string;
  host?: string;
  usernameHint?: string;
  mode?: "save" | "update";
  expired?: boolean;
}

export interface ElectronVaultListResult {
  credentials: ElectronVaultCredentialSummary[];
  neverSaveOrigins: Array<{ origin: string; createdAt: number }>;
  status: ElectronVaultStatusResult;
}

export interface ElectronOmniboxSuggestionItem {
  kind: "bookmark" | "history";
  title: string;
  url: string;
  source: string;
}

export type ElectronImportBrowserId = "chrome" | "edge" | "arc";

export interface ElectronDetectedChromiumProfile {
  browserId: ElectronImportBrowserId;
  browserName: string;
  profileDirName: string;
  displayName: string;
  profilePath: string;
  available: {
    bookmarks: boolean;
    history: boolean;
    cookies: boolean;
    passwords: boolean;
  };
}

export interface ElectronDetectedChromiumBrowser {
  browserId: ElectronImportBrowserId;
  displayName: string;
  installed: boolean;
  rootPath: string | null;
  profiles: ElectronDetectedChromiumProfile[];
}

export type ElectronImportPhase =
  | "detecting"
  | "preparing"
  | "keychain"
  | "reading"
  | "bookmarks"
  | "history"
  | "cookies"
  | "passwords"
  | "reloading"
  | "done"
  | "cancelled"
  | "error";

export interface ElectronImportProgressPayload {
  jobId: string;
  phase: ElectronImportPhase;
  browserId?: ElectronImportBrowserId;
  browserName?: string;
  profileDirName?: string;
  targetIndex: number;
  targetCount: number;
  processed: number;
  total: number;
  percent: number;
  message: string;
}

export interface ElectronImportTargetProfile {
  browserId: ElectronImportBrowserId;
  profileDirName: string;
}

export interface ElectronImportProfileResult {
  ok: boolean;
  browserId: ElectronImportBrowserId;
  browserName: string;
  profileDirName: string;
  bookmarksImported: number;
  bookmarksSkipped: number;
  historyImported: number;
  historySkipped: number;
  cookiesImported: number;
  cookiesSkipped: number;
  cookiesExpiredSkipped?: number;
  cookiesPartitionedSkipped?: number;
  passwordsImported: number;
  passwordsUpdated: number;
  passwordsSkipped: number;
  v20BlockedCount: number;
  warnings: string[];
  error?: string | null;
}

export interface ElectronImportExecuteArgs {
  jobId?: string;
  browserId?: ElectronImportBrowserId;
  profileDirName?: string;
  targets?: ElectronImportTargetProfile[];
  includeBookmarks?: boolean;
  includeHistory?: boolean;
  includeCookies?: boolean;
  includePasswords?: boolean;
  domainFilter?: string[];
  reloadActiveTabAfterCookieImport?: boolean;
}

export interface ElectronImportExecuteResult {
  ok: boolean;
  jobId?: string;
  cancelled?: boolean;
  browserId: ElectronImportBrowserId;
  profileDirName: string;
  bookmarksImported: number;
  bookmarksSkipped: number;
  historyImported: number;
  historySkipped: number;
  cookiesImported: number;
  cookiesSkipped: number;
  cookiesExpiredSkipped?: number;
  cookiesPartitionedSkipped?: number;
  passwordsImported: number;
  passwordsUpdated: number;
  passwordsSkipped: number;
  v20BlockedCount: number;
  reloadedTabs?: number;
  profileResults?: ElectronImportProfileResult[];
  warnings: string[];
  needsFallback: boolean;
}

export interface ElectronImportFilesResult {
  ok: boolean;
  bookmarksImported: number;
  bookmarksSkipped: number;
  passwordsImported: number;
  passwordsUpdated: number;
  passwordsSkipped: number;
  warnings: string[];
}

export async function getElectronBrowserBridgeInfo(): Promise<ElectronBrowserBridgeInfo | null> {
  if (!isElectronRuntime()) return null;
  return invokeDesktopCommand<ElectronBrowserBridgeInfo>("browser_get_bridge_info");
}

export async function setElectronBrowserSlotBounds(
  bounds: ElectronBrowserSlotBounds,
): Promise<boolean> {
  if (!isElectronRuntime()) return false;
  const res = await invokeDesktopCommand<boolean>("browser_set_slot_bounds", {
    bounds,
  });
  return Boolean(res);
}

export async function freezeElectronBrowserForOverlay(
  seq: number,
): Promise<ElectronBrowserFreezeResult | null> {
  if (!isElectronRuntime()) return null;
  return invokeDesktopCommand<ElectronBrowserFreezeResult>(
    "browser_freeze_for_overlay",
    { seq },
  );
}

export async function restoreElectronBrowserFromOverlay(
  seq: number,
  bounds?: ElectronBrowserSlotBounds,
): Promise<boolean> {
  if (!isElectronRuntime()) return false;
  const res = await invokeDesktopCommand<boolean>("browser_restore_from_overlay", {
    seq,
    ...(bounds ? { bounds } : {}),
  });
  return Boolean(res);
}

export async function setElectronBrowserDevTools(
  open: boolean,
  bounds?: ElectronBrowserSlotBounds,
): Promise<boolean> {
  if (!isElectronRuntime()) return false;
  const res = await invokeDesktopCommand<boolean>("browser_set_devtools", {
    open,
    ...(bounds ? { bounds } : {}),
  });
  return Boolean(res);
}

export async function sendElectronBrowserDirectAction(
  args: ElectronBrowserDirectActionArgs,
): Promise<boolean> {
  if (!isElectronRuntime()) return false;
  const res = await invokeDesktopCommand<{ ok?: boolean }>(
    "browser_direct_action",
    args as unknown as Record<string, unknown>,
  );
  return Boolean(res?.ok);
}

export function listenElectronBrowserEvents(
  handler: (event: ElectronBrowserUiEvent) => void,
): () => void {
  if (typeof window === "undefined" || !isElectronRuntime()) {
    return () => undefined;
  }
  const bridge = (window as unknown as { gsDesktop?: GsDesktopBridge }).gsDesktop;
  if (!bridge?.listen) {
    return () => undefined;
  }
  let unlisten: (() => void) | null = null;
  let disposed = false;
  const result = bridge.listen<ElectronBrowserUiEvent>("browser-event", (ev) => {
    const payload =
      ev && typeof ev === "object" && "payload" in ev
        ? (ev as GsDesktopEventEnvelope<ElectronBrowserUiEvent>).payload
        : (ev as ElectronBrowserUiEvent);
    if (payload && typeof payload.kind === "string") {
      handler(payload);
    }
  });
  if (typeof result === "function") {
    unlisten = result;
  } else if (result && typeof result.then === "function") {
    void result.then((fn) => {
      if (disposed) {
        fn();
      } else {
        unlisten = fn;
      }
    });
  }
  return () => {
    disposed = true;
    unlisten?.();
  };
}

export async function submitElectronHttpAuth(args: {
  requestId: string;
  action: "submit" | "cancel";
  username?: string;
  password?: string;
  saveToVault?: boolean;
}): Promise<boolean> {
  if (!isElectronRuntime()) return false;
  const res = await invokeDesktopCommand<{ ok?: boolean }>(
    "browser_submit_http_auth",
    args as unknown as Record<string, unknown>,
  );
  return Boolean(res?.ok);
}

export async function getElectronVaultStatus(): Promise<ElectronVaultStatusResult | null> {
  if (!isElectronRuntime()) return null;
  return invokeDesktopCommand<ElectronVaultStatusResult>("browser_vault_status");
}

export async function listElectronVault(
  query?: string,
): Promise<ElectronVaultListResult | null> {
  if (!isElectronRuntime()) return null;
  return invokeDesktopCommand<ElectronVaultListResult>(
    "browser_vault_list",
    query ? { query } : {},
  );
}

export async function getElectronVaultOriginMatches(
  tabId?: string | null,
): Promise<{ origin: string | null; matches: ElectronVaultOriginHint[] }> {
  if (!isElectronRuntime()) return { origin: null, matches: [] };
  const res = await invokeDesktopCommand<{
    origin: string | null;
    matches: ElectronVaultOriginHint[];
  }>("browser_vault_origin_matches", tabId ? { tabId } : {});
  return res && Array.isArray(res.matches)
    ? res
    : { origin: res?.origin ?? null, matches: [] };
}

export async function respondElectronVaultSaveOffer(args: {
  offerId: string;
  decision: "save" | "dismiss" | "never";
}): Promise<{ ok: boolean; action: string }> {
  if (!isElectronRuntime()) return { ok: false, action: "unavailable" };
  const res = await invokeDesktopCommand<{ ok: boolean; action: string }>(
    "browser_vault_save_offer_respond",
    args,
  );
  return res ?? { ok: false, action: "unavailable" };
}

export async function autofillElectronVaultCredential(args: {
  credentialId: string;
  tabId?: string | null;
}): Promise<boolean> {
  if (!isElectronRuntime()) return false;
  const res = await invokeDesktopCommand<{ ok?: boolean }>(
    "browser_vault_autofill",
    args as unknown as Record<string, unknown>,
  );
  return Boolean(res?.ok);
}

export async function revealElectronVaultCredential(args: {
  id: string;
  fallbackConfirmed?: boolean;
}): Promise<ElectronVaultCredentialSecret> {
  const res = await invokeDesktopCommand<ElectronVaultCredentialSecret>(
    "browser_vault_reveal",
    args as unknown as Record<string, unknown>,
  );
  if (!res) {
    throw new Error("加密密码库仅在 GameStudio 桌面端可用");
  }
  return res;
}

export async function upsertElectronVaultCredential(args: {
  id?: string;
  origin: string;
  username: string;
  password: string;
  note?: string;
}): Promise<{ summary: ElectronVaultCredentialSummary; action: "created" | "updated" | "unchanged" }> {
  const res = await invokeDesktopCommand<{
    summary: ElectronVaultCredentialSummary;
    action: "created" | "updated" | "unchanged";
  }>("browser_vault_upsert", args as unknown as Record<string, unknown>);
  if (!res) {
    throw new Error("加密密码库仅在 GameStudio 桌面端可用");
  }
  return res;
}

export async function deleteElectronVaultCredential(id: string): Promise<boolean> {
  if (!isElectronRuntime()) return false;
  const res = await invokeDesktopCommand<{ deleted?: boolean }>(
    "browser_vault_delete",
    { id },
  );
  return Boolean(res?.deleted);
}

export async function removeElectronVaultNeverSave(origin: string): Promise<boolean> {
  if (!isElectronRuntime()) return false;
  const res = await invokeDesktopCommand<{ removed?: boolean }>(
    "browser_vault_remove_never_save",
    { origin },
  );
  return Boolean(res?.removed);
}

export async function lockElectronVault(): Promise<ElectronVaultStatusResult | null> {
  if (!isElectronRuntime()) return null;
  return invokeDesktopCommand<ElectronVaultStatusResult>("browser_vault_lock");
}

export async function unlockElectronVault(): Promise<ElectronVaultStatusResult | null> {
  if (!isElectronRuntime()) return null;
  return invokeDesktopCommand<ElectronVaultStatusResult>("browser_vault_unlock");
}

export async function setElectronVaultLockTimeout(
  minutes: number,
): Promise<ElectronVaultStatusResult | null> {
  if (!isElectronRuntime()) return null;
  return invokeDesktopCommand<ElectronVaultStatusResult>(
    "browser_vault_set_lock_timeout",
    { minutes },
  );
}

export async function queryElectronOmniboxSuggestions(
  query: string,
  limit = 8,
): Promise<ElectronOmniboxSuggestionItem[]> {
  if (!isElectronRuntime()) return [];
  const res = await invokeDesktopCommand<{ suggestions?: ElectronOmniboxSuggestionItem[] }>(
    "browser_omnibox_suggest",
    { query, limit },
  );
  return Array.isArray(res?.suggestions) ? res.suggestions : [];
}

export async function detectElectronChromiumBrowsers(
  jobId?: string,
): Promise<ElectronDetectedChromiumBrowser[]> {
  if (!isElectronRuntime()) return [];
  const res = await invokeDesktopCommand<{ browsers?: ElectronDetectedChromiumBrowser[] }>(
    "browser_import_detect",
    jobId ? { jobId } : undefined,
  );
  return Array.isArray(res?.browsers) ? res.browsers : [];
}

export async function cancelElectronBrowserImport(jobId?: string): Promise<boolean> {
  if (!isElectronRuntime()) return false;
  const res = await invokeDesktopCommand<{ cancelled?: boolean }>(
    "browser_import_cancel",
    jobId ? { jobId } : {},
  );
  return Boolean(res?.cancelled);
}

export async function executeElectronBrowserImport(
  args: ElectronImportExecuteArgs,
): Promise<ElectronImportExecuteResult> {
  const res = await invokeDesktopCommand<ElectronImportExecuteResult>(
    "browser_import_execute",
    args as unknown as Record<string, unknown>,
  );
  if (!res) {
    throw new Error("本机浏览器数据导入仅在 GameStudio 桌面端可用");
  }
  return res;
}

export async function executeElectronBrowserFileImport(args: {
  passwordsCsv?: string;
  bookmarksHtml?: string;
}): Promise<ElectronImportFilesResult> {
  const res = await invokeDesktopCommand<ElectronImportFilesResult>(
    "browser_import_files",
    args as unknown as Record<string, unknown>,
  );
  if (!res) {
    throw new Error("文件导入仅在 GameStudio 桌面端可用");
  }
  return res;
}

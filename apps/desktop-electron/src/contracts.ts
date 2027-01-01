export const DEFAULT_PORT = 3900;
export const LAUNCH_AGENT_LABEL = "com.gamestudio.server";
export const MACOS_APP_BUNDLE_IDENTIFIER = "com.gamestudio.workbench";
export const WINDOWS_APP_USER_MODEL_ID = "com.gamestudio.workbench";
export const ENV_USE_LEGACY_EXTERNAL_DATA_DIR = "GAMESTUDIO_USE_LEGACY_EXTERNAL_DATA_DIR";
export const ENV_USE_LEGACY_EXTERNAL_ROOT = "GAMESTUDIO_USE_LEGACY_EXTERNAL_ROOT";
/**
 * @deprecated Legacy external-volume paths are never probed by default on macOS.
 * Opt in explicitly via `STUDIO_DATA_DIR` / `GAMESTUDIO_ROOT` or
 * `GAMESTUDIO_USE_LEGACY_EXTERNAL_DATA_DIR=1` / `GAMESTUDIO_USE_LEGACY_EXTERNAL_ROOT=1`
 * (probed asynchronously after `app.whenReady()`).
 */
export const LEGACY_LOCAL_STUDIO_ROOT = "/Volumes/FData/GameStudio";
/**
 * @deprecated See `LEGACY_LOCAL_STUDIO_ROOT`. GUI `userData` defaults to internal disk
 * (`~/Library/Application Support/GameStudio/desktop-electron` on macOS).
 */
export const LEGACY_LOCAL_DATA_DIR = "/Volumes/FData/MacStorage/GameStudioData";
export const WINDOWS_SHARED_NAME_PREFIX = "Local\\GameStudioUnitySurface_";
export const DEFAULT_MINISIGN_PUBKEY_B64 =
  "dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk6IEVEQ0EzQjU5Mjc1QzQ5RUEKUldUcVNWd25XVHZLN2JqZkxMbVdPTW9zTlVQWm1BcHgxK0htd2hFbkM3azJsQ2tEZWh5ZkJzOVIK";

export const DESKTOP_COMMAND_NAMES = [
  // Lifecycle / local server (7)
  "get_desktop_runtime_info",
  "ensure_local_server",
  "restart_local_server",
  "stop_stale_server_and_retry",
  "relaunch_client_only",
  "bootstrap_local_desktop_session",
  "refresh_local_desktop_session",
  "get_desktop_diagnostics",
  "open_log_directory",
  "pick_directory",
  // Update / UI (9)
  "check_desktop_update",
  "install_desktop_update",
  "get_desktop_update_handoff_state",
  "dismiss_desktop_update_handoff_state",
  "open_desktop_update_error_log_dir",
  "set_tray_badge",
  "send_native_notification",
  "reload_client_ui",
  "set_window_appearance",
  // Unity native surface (4)
  "unity_native_surface_capabilities",
  "unity_native_surface_attach",
  "unity_native_surface_update_rect",
  "unity_native_surface_detach",
  // Electron native built-in browser (6 + 17 Phase C)
  "browser_get_bridge_info",
  "browser_set_slot_bounds",
  "browser_freeze_for_overlay",
  "browser_restore_from_overlay",
  "browser_set_devtools",
  "browser_direct_action",
  "browser_submit_http_auth",
  "browser_vault_status",
  "browser_vault_list",
  "browser_vault_origin_matches",
  "browser_vault_save_offer_respond",
  "browser_vault_autofill",
  "browser_vault_reveal",
  "browser_vault_upsert",
  "browser_vault_delete",
  "browser_vault_remove_never_save",
  "browser_vault_lock",
  "browser_vault_unlock",
  "browser_vault_set_lock_timeout",
  "browser_omnibox_suggest",
  "browser_import_detect",
  "browser_import_execute",
  "browser_import_cancel",
  "browser_import_files",
] as const;

export type DesktopCommandName = (typeof DESKTOP_COMMAND_NAMES)[number];
export const ALLOWED_DESKTOP_COMMANDS: ReadonlySet<string> = new Set(DESKTOP_COMMAND_NAMES);

export const DESKTOP_EVENT_NAMES = [
  "desktop-update-progress",
  "local-server-recovered",
  "browser-event",
] as const;

export type DesktopEventName = (typeof DESKTOP_EVENT_NAMES)[number];
export const ALLOWED_DESKTOP_EVENTS: ReadonlySet<string> = new Set(DESKTOP_EVENT_NAMES);

export const IPC_INVOKE_CHANNEL = "gs:desktop:invoke";
export const IPC_EVENT_CHANNEL_PREFIX = "gs:desktop:event:";

export interface LocalDesktopBootstrapArgs {
  serverUrl?: string;
}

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
      user: Record<string, unknown>;
      memberId: string;
      producerMemberId: string;
      authMode: "local_desktop_auto";
      sessionKind: "local_desktop_auto";
      serverUrl: string;
    }
  | {
      ok: false;
      code: LocalDesktopBootstrapErrorCode;
      message: string;
    };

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
  localServerRunning: boolean;
  canLaunchLocalServer: boolean;
  serverSource: string | null;
  lastServerError: string | null;
  serverLogPath?: string | null;
  launchLogPath?: string | null;
  corsAllowsElectron?: boolean | null;
  serverVersion?: string | null;
  serverPid?: number | null;
  spawnMode?: string | null;
  activePort?: number;
  staleServer?: DesktopStaleServerInfo | null;
  installDirWritable: boolean;
  installBundlePath: string | null;
}

export interface DesktopDiagnosticsProbe {
  probe: "down" | "healthy" | "port_occupied_by_other";
  serverVersion: string | null;
  serverPid: number | null;
  corsAllowsElectron: boolean | null;
  error: string | null;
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
  probe: DesktopDiagnosticsProbe;
  staleServer?: DesktopStaleServerInfo | null;
  lastServerError: string | null;
  serverLogPath: string;
  launchLogPath: string;
  launchLogTail: string;
  serverLogTail: string;
}

export interface DesktopUpdateCheckResult {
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

export interface DesktopUpdateProgressEvent {
  phase: "downloading" | "installing" | "installed" | string;
  downloadedBytes: number;
  totalBytes: number | null;
  version: string | null;
  message: string | null;
}

export interface LocalServerRecoveredEvent {
  port: number;
}

export interface NativeSurfaceCapabilities {
  supported: boolean;
  platform: string;
  backend: string;
}

export interface NativeSurfaceOverlay {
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

export interface NativeSurfaceRect {
  x: number;
  y: number;
  width: number;
  height: number;
  dpr: number;
  visible: boolean;
  overlay?: NativeSurfaceOverlay;
}

export interface UnityNativeSurfaceInfo {
  kind: string;
  surfaceId?: number | null;
  secondarySurfaceId?: number | null;
  activeSlot?: number | null;
  sharedName?: string | null;
  width: number;
  height: number;
  pixelFormat: string;
  flippedY: boolean;
  generation: number;
  pid: number;
}

export interface AttachNativeSurfaceParams {
  surface: UnityNativeSurfaceInfo;
  rect: NativeSurfaceRect;
}

export interface NativeSurfaceAttachResult {
  ok: boolean;
  backend: string;
  generation: number;
  hotUpdated: boolean;
  message: string | null;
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

export interface ElectronBrowserDevToolsArgs {
  open: boolean;
  bounds?: ElectronBrowserSlotBounds;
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

export interface ElectronHttpAuthSubmitArgs {
  requestId: string;
  action: "submit" | "cancel";
  username?: string;
  password?: string;
  saveToVault?: boolean;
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

export interface ElectronVaultListResult {
  credentials: ElectronVaultCredentialSummary[];
  neverSaveOrigins: Array<{ origin: string; createdAt: number }>;
  status: ElectronVaultStatusResult;
}

export interface ElectronVaultUpsertArgs {
  id?: string;
  origin: string;
  username: string;
  password: string;
  note?: string;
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

export interface ElectronImportFilesArgs {
  passwordsCsv?: string;
  bookmarksHtml?: string;
}

export interface PickDirectoryArgs {
  title?: string | null;
  defaultPath?: string | null;
  buttonLabel?: string | null;
}

export interface PickDirectoryResult {
  canceled: boolean;
  path: string | null;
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

export interface DesktopUpdateOpenErrorLogDirResult {
  ok: boolean;
  path: string;
  error?: string | null;
}

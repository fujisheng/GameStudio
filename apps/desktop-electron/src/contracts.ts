export const DEFAULT_PORT = 3900;
export const LAUNCH_AGENT_LABEL = "com.gamestudio.server";
export const LEGACY_LOCAL_STUDIO_ROOT = "/Volumes/FData/GameStudio";
export const LEGACY_LOCAL_DATA_DIR = "/Volumes/FData/MacStorage/GameStudioData";
export const WINDOWS_SHARED_NAME_PREFIX = "Local\\GameStudioUnitySurface_";
export const DEFAULT_MINISIGN_PUBKEY_B64 =
  "dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk6IEVEQ0EzQjU5Mjc1QzQ5RUEKUldUcVNWd25XVHZLN2JqZkxMbVdPTW9zTlVQWm1BcHgxK0htd2hFbkM3azJsQ2tEZWh5ZkJzOVIK";

export const DESKTOP_COMMAND_NAMES = [
  // Lifecycle / local server (4)
  "get_desktop_runtime_info",
  "ensure_local_server",
  "restart_local_server",
  "relaunch_client_only",
  // Update / UI (6)
  "check_desktop_update",
  "install_desktop_update",
  "set_tray_badge",
  "send_native_notification",
  "reload_client_ui",
  "set_window_appearance",
  // Unity native surface (4)
  "unity_native_surface_capabilities",
  "unity_native_surface_attach",
  "unity_native_surface_update_rect",
  "unity_native_surface_detach",
  // Electron native built-in browser (6)
  "ego_browser_get_bridge_info",
  "ego_browser_set_slot_bounds",
  "ego_browser_freeze_for_overlay",
  "ego_browser_restore_from_overlay",
  "ego_browser_set_devtools",
  "ego_browser_direct_action",
] as const;

export type DesktopCommandName = (typeof DESKTOP_COMMAND_NAMES)[number];
export const ALLOWED_DESKTOP_COMMANDS: ReadonlySet<string> = new Set(DESKTOP_COMMAND_NAMES);

export const DESKTOP_EVENT_NAMES = [
  "desktop-update-progress",
  "local-server-recovered",
  "ego-browser-event",
] as const;

export type DesktopEventName = (typeof DESKTOP_EVENT_NAMES)[number];
export const ALLOWED_DESKTOP_EVENTS: ReadonlySet<string> = new Set(DESKTOP_EVENT_NAMES);

export const IPC_INVOKE_CHANNEL = "gs:desktop:invoke";
export const IPC_EVENT_CHANNEL_PREFIX = "gs:desktop:event:";

export interface DesktopRuntimeInfo {
  serverUrl: string;
  managedServer: boolean;
  appVersion: string;
  localServerAvailable: boolean;
  localServerRunning: boolean;
  canLaunchLocalServer: boolean;
  serverSource: string | null;
  lastServerError: string | null;
  installDirWritable: boolean;
  installBundlePath: string | null;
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
  kind: "tab_updated" | "devtools_changed" | "bridge_ready" | "stopped";
  payload?: Record<string, unknown>;
}

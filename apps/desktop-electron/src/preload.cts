// Sandboxed CommonJS preload script compiled to dist/preload.cjs.
// Must remain self-contained (only require("electron")) for sandbox: true.
const { contextBridge, ipcRenderer } = require("electron") as typeof import("electron");

const IPC_INVOKE_CHANNEL = "gs:desktop:invoke";
const IPC_EVENT_CHANNEL_PREFIX = "gs:desktop:event:";

const ALLOWED_COMMANDS = new Set([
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
  "check_desktop_update",
  "install_desktop_update",
  "get_desktop_update_handoff_state",
  "dismiss_desktop_update_handoff_state",
  "open_desktop_update_error_log_dir",
  "set_tray_badge",
  "send_native_notification",
  "reload_client_ui",
  "set_window_appearance",
  "unity_native_surface_capabilities",
  "unity_native_surface_attach",
  "unity_native_surface_update_rect",
  "unity_native_surface_detach",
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
]);

const ALLOWED_EVENTS = new Set([
  "desktop-update-progress",
  "local-server-recovered",
  "browser-event",
]);

contextBridge.exposeInMainWorld("gsDesktop", {
  runtime: "electron",
  platform: process.platform,
  arch: process.arch,
  versions: {
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node,
  },
  invoke: (cmd: string, args?: Record<string, unknown>) => {
    if (typeof cmd !== "string" || !ALLOWED_COMMANDS.has(cmd)) {
      return Promise.reject(new Error(`Disallowed desktop command: ${String(cmd)}`));
    }
    return ipcRenderer.invoke(IPC_INVOKE_CHANNEL, cmd, args);
  },
  refreshLocalDesktopAuth: (serverUrl?: string) =>
    ipcRenderer.invoke(
      IPC_INVOKE_CHANNEL,
      "refresh_local_desktop_session",
      serverUrl ? { serverUrl } : {},
    ),
  refreshLocalDesktopSession: (serverUrl?: string) =>
    ipcRenderer.invoke(
      IPC_INVOKE_CHANNEL,
      "refresh_local_desktop_session",
      serverUrl ? { serverUrl } : {},
    ),
  listen: (
    eventName: string,
    handler: (ev: { event: string; payload: unknown }) => void,
  ) => {
    if (typeof eventName !== "string" || !ALLOWED_EVENTS.has(eventName)) {
      return () => undefined;
    }
    const channel = `${IPC_EVENT_CHANNEL_PREFIX}${eventName}`;
    const listener = (_event: Electron.IpcRendererEvent, payload: unknown) => {
      handler({ event: eventName, payload });
    };
    ipcRenderer.on(channel, listener);
    return () => {
      ipcRenderer.removeListener(channel, listener);
    };
  },
});

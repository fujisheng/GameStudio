// Sandboxed CommonJS preload script compiled to dist/preload.cjs.
// Must remain self-contained (only require("electron")) for sandbox: true.
const { contextBridge, ipcRenderer } = require("electron") as typeof import("electron");

const IPC_INVOKE_CHANNEL = "gs:desktop:invoke";
const IPC_EVENT_CHANNEL_PREFIX = "gs:desktop:event:";

const ALLOWED_COMMANDS = new Set([
  "get_desktop_runtime_info",
  "ensure_local_server",
  "restart_local_server",
  "relaunch_client_only",
  "check_desktop_update",
  "install_desktop_update",
  "set_tray_badge",
  "send_native_notification",
  "reload_client_ui",
  "set_window_appearance",
  "unity_native_surface_capabilities",
  "unity_native_surface_attach",
  "unity_native_surface_update_rect",
  "unity_native_surface_detach",
  "ego_browser_get_bridge_info",
  "ego_browser_set_slot_bounds",
  "ego_browser_freeze_for_overlay",
  "ego_browser_restore_from_overlay",
  "ego_browser_set_devtools",
  "ego_browser_direct_action",
]);

const ALLOWED_EVENTS = new Set([
  "desktop-update-progress",
  "local-server-recovered",
  "ego-browser-event",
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

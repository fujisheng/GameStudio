import {
  ALLOWED_DESKTOP_COMMANDS,
  type AttachNativeSurfaceParams,
  type DesktopRuntimeInfo,
  type DesktopUpdateCheckResult,
  type ElectronBrowserBridgeInfo,
  type ElectronBrowserDevToolsArgs,
  type ElectronBrowserDirectActionArgs,
  type ElectronBrowserFreezeResult,
  type ElectronBrowserSlotBounds,
  type NativeSurfaceAttachResult,
  type NativeSurfaceCapabilities,
  type NativeSurfaceRect,
} from "./contracts.js";

export interface DesktopCommandHandlers {
  getRuntimeInfo: () => Promise<DesktopRuntimeInfo>;
  ensureLocalServer: () => Promise<DesktopRuntimeInfo>;
  restartLocalServer: () => Promise<DesktopRuntimeInfo>;
  relaunchClientOnly: () => Promise<void>;
  checkDesktopUpdate: (endpoints: string[]) => Promise<DesktopUpdateCheckResult>;
  installDesktopUpdate: (args: {
    endpoints: string[];
    preferredEndpoint?: string | null;
    expectedVersion?: string | null;
    relaunch?: boolean;
  }) => Promise<string>;
  setTrayBadge: (count: number) => void;
  sendNativeNotification: (title: string, body: string) => void;
  reloadClientUi: () => Promise<void>;
  setWindowAppearance: (theme: string, bgHex?: string | null) => void;
  unityCapabilities: () => NativeSurfaceCapabilities;
  unityAttach: (params: AttachNativeSurfaceParams) => NativeSurfaceAttachResult;
  unityUpdateRect: (rect: NativeSurfaceRect) => boolean;
  unityDetach: () => boolean;
  egoBrowserGetBridgeInfo?: () => ElectronBrowserBridgeInfo | null;
  egoBrowserSetSlotBounds?: (bounds: ElectronBrowserSlotBounds) => boolean;
  egoBrowserFreezeForOverlay?: (seq: number) => Promise<ElectronBrowserFreezeResult>;
  egoBrowserRestoreFromOverlay?: (
    seq: number,
    bounds?: ElectronBrowserSlotBounds,
  ) => boolean;
  egoBrowserSetDevTools?: (args: ElectronBrowserDevToolsArgs) => boolean;
  egoBrowserDirectAction?: (
    args: ElectronBrowserDirectActionArgs,
  ) => Promise<{ ok: boolean }>;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

export function createDesktopCommandDispatcher(
  handlers: DesktopCommandHandlers,
): (command: string, args?: unknown) => Promise<unknown> {
  return async (command: string, rawArgs?: unknown) => {
    if (!ALLOWED_DESKTOP_COMMANDS.has(command)) {
      throw new Error(`Disallowed or unknown desktop command: ${command}`);
    }
    const args = asRecord(rawArgs);

    switch (command) {
      case "get_desktop_runtime_info":
        return handlers.getRuntimeInfo();

      case "ensure_local_server":
        return handlers.ensureLocalServer();

      case "restart_local_server":
        return handlers.restartLocalServer();

      case "relaunch_client_only":
        await handlers.relaunchClientOnly();
        return undefined;

      case "check_desktop_update": {
        const endpoints = Array.isArray(args.endpoints)
          ? args.endpoints.map((e) => String(e))
          : [];
        return handlers.checkDesktopUpdate(endpoints);
      }

      case "install_desktop_update": {
        const endpoints = Array.isArray(args.endpoints)
          ? args.endpoints.map((e) => String(e))
          : [];
        return handlers.installDesktopUpdate({
          endpoints,
          preferredEndpoint:
            typeof args.preferredEndpoint === "string" ? args.preferredEndpoint : null,
          expectedVersion:
            typeof args.expectedVersion === "string" ? args.expectedVersion : null,
          relaunch: typeof args.relaunch === "boolean" ? args.relaunch : true,
        });
      }

      case "set_tray_badge": {
        const count =
          typeof args.count === "number" && Number.isFinite(args.count)
            ? Math.max(0, Math.floor(args.count))
            : 0;
        handlers.setTrayBadge(count);
        return undefined;
      }

      case "send_native_notification": {
        const title = typeof args.title === "string" ? args.title : "GameStudio";
        const body = typeof args.body === "string" ? args.body : "";
        handlers.sendNativeNotification(title, body);
        return undefined;
      }

      case "reload_client_ui":
        await handlers.reloadClientUi();
        return undefined;

      case "set_window_appearance": {
        const theme = args.theme === "light" ? "light" : "dark";
        const bgHex = typeof args.bgHex === "string" ? args.bgHex : null;
        handlers.setWindowAppearance(theme, bgHex);
        return undefined;
      }

      case "unity_native_surface_capabilities":
        return handlers.unityCapabilities();

      case "unity_native_surface_attach": {
        // Support both Tauri's `{ params: { surface, rect } }` envelope and direct `{ surface, rect }`.
        const payload =
          args.params && typeof args.params === "object"
            ? (args.params as AttachNativeSurfaceParams)
            : (rawArgs as AttachNativeSurfaceParams);
        if (!payload?.surface || !payload?.rect) {
          throw new Error("unity_native_surface_attach requires { surface, rect }");
        }
        return handlers.unityAttach(payload);
      }

      case "unity_native_surface_update_rect": {
        const rect =
          args.rect && typeof args.rect === "object"
            ? (args.rect as NativeSurfaceRect)
            : (rawArgs as NativeSurfaceRect);
        if (!rect || typeof rect.x !== "number" || typeof rect.y !== "number") {
          throw new Error("unity_native_surface_update_rect requires a valid rect");
        }
        return handlers.unityUpdateRect(rect);
      }

      case "unity_native_surface_detach":
        return handlers.unityDetach();

      case "ego_browser_get_bridge_info":
        return handlers.egoBrowserGetBridgeInfo ? handlers.egoBrowserGetBridgeInfo() : null;

      case "ego_browser_set_slot_bounds": {
        const bounds =
          args.bounds && typeof args.bounds === "object"
            ? (args.bounds as ElectronBrowserSlotBounds)
            : (rawArgs as ElectronBrowserSlotBounds);
        if (!bounds || typeof bounds.x !== "number" || typeof bounds.y !== "number") {
          throw new Error("ego_browser_set_slot_bounds requires valid bounds");
        }
        return handlers.egoBrowserSetSlotBounds
          ? handlers.egoBrowserSetSlotBounds(bounds)
          : false;
      }

      case "ego_browser_freeze_for_overlay": {
        const seq = typeof args.seq === "number" && Number.isFinite(args.seq) ? args.seq : 0;
        return handlers.egoBrowserFreezeForOverlay
          ? handlers.egoBrowserFreezeForOverlay(seq)
          : { ok: false, dataUrl: null, width: 0, height: 0, seq };
      }

      case "ego_browser_restore_from_overlay": {
        const seq = typeof args.seq === "number" && Number.isFinite(args.seq) ? args.seq : 0;
        const bounds =
          args.bounds && typeof args.bounds === "object"
            ? (args.bounds as ElectronBrowserSlotBounds)
            : undefined;
        return handlers.egoBrowserRestoreFromOverlay
          ? handlers.egoBrowserRestoreFromOverlay(seq, bounds)
          : false;
      }

      case "ego_browser_set_devtools": {
        const dtArgs: ElectronBrowserDevToolsArgs = {
          open: Boolean(args.open),
          ...(args.bounds && typeof args.bounds === "object"
            ? { bounds: args.bounds as ElectronBrowserSlotBounds }
            : {}),
        };
        return handlers.egoBrowserSetDevTools
          ? handlers.egoBrowserSetDevTools(dtArgs)
          : false;
      }

      case "ego_browser_direct_action": {
        const actionRaw = String(args.action ?? "");
        if (
          actionRaw !== "stop" &&
          actionRaw !== "focus" &&
          actionRaw !== "inspect_element" &&
          actionRaw !== "set_zoom"
        ) {
          throw new Error(`Invalid ego_browser_direct_action: ${actionRaw}`);
        }
        const actionArgs: ElectronBrowserDirectActionArgs = {
          action: actionRaw,
          ...(typeof args.x === "number" ? { x: args.x } : {}),
          ...(typeof args.y === "number" ? { y: args.y } : {}),
          ...(typeof args.zoomFactor === "number" ? { zoomFactor: args.zoomFactor } : {}),
        };
        return handlers.egoBrowserDirectAction
          ? handlers.egoBrowserDirectAction(actionArgs)
          : { ok: false };
      }

      default:
        throw new Error(`Unhandled desktop command: ${command}`);
    }
  };
}

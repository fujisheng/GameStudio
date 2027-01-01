import {
  ALLOWED_DESKTOP_COMMANDS,
  type AttachNativeSurfaceParams,
  type DesktopDiagnosticsInfo,
  type DesktopRuntimeInfo,
  type DesktopUpdateCheckResult,
  type DesktopUpdateHandoffState,
  type DesktopUpdateOpenErrorLogDirResult,
  type ElectronBrowserBridgeInfo,
  type ElectronBrowserDevToolsArgs,
  type ElectronBrowserDirectActionArgs,
  type ElectronBrowserFreezeResult,
  type ElectronBrowserSlotBounds,
  type ElectronDetectedChromiumBrowser,
  type ElectronHttpAuthSubmitArgs,
  type ElectronImportBrowserId,
  type ElectronImportExecuteArgs,
  type ElectronImportExecuteResult,
  type ElectronImportFilesArgs,
  type ElectronImportFilesResult,
  type ElectronOmniboxSuggestionItem,
  type ElectronVaultCredentialSecret,
  type ElectronVaultCredentialSummary,
  type ElectronVaultListResult,
  type ElectronVaultOriginHint,
  type ElectronVaultStatusResult,
  type ElectronVaultUpsertArgs,
  type LocalDesktopBootstrapArgs,
  type LocalDesktopBootstrapResult,
  type NativeSurfaceAttachResult,
  type NativeSurfaceCapabilities,
  type NativeSurfaceRect,
  type PickDirectoryArgs,
  type PickDirectoryResult,
} from "./contracts.js";

export interface DesktopCommandHandlers {
  getRuntimeInfo: () => Promise<DesktopRuntimeInfo>;
  ensureLocalServer: () => Promise<DesktopRuntimeInfo>;
  restartLocalServer: () => Promise<DesktopRuntimeInfo>;
  stopStaleServerAndRetry?: (args?: { pid?: number | null }) => Promise<DesktopRuntimeInfo>;
  relaunchClientOnly: () => Promise<void>;
  bootstrapLocalDesktopSession?: (
    args: LocalDesktopBootstrapArgs,
  ) => Promise<LocalDesktopBootstrapResult>;
  getDesktopDiagnostics?: () => Promise<DesktopDiagnosticsInfo>;
  openLogDirectory?: () => Promise<{ ok: boolean; path: string; error?: string | null }>;
  pickDirectory?: (args: PickDirectoryArgs) => Promise<PickDirectoryResult>;
  checkDesktopUpdate: (endpoints: string[]) => Promise<DesktopUpdateCheckResult>;
  installDesktopUpdate: (args: {
    endpoints: string[];
    preferredEndpoint?: string | null;
    expectedVersion?: string | null;
    relaunch?: boolean;
    reuseStagedArtifact?: boolean;
  }) => Promise<string>;
  getDesktopUpdateHandoffState?: () =>
    | Promise<DesktopUpdateHandoffState | null>
    | DesktopUpdateHandoffState
    | null;
  dismissDesktopUpdateHandoffState?: () =>
    | Promise<{ ok: boolean }>
    | { ok: boolean };
  openDesktopUpdateErrorLogDir?: () => Promise<DesktopUpdateOpenErrorLogDirResult>;
  setTrayBadge: (count: number) => void;
  sendNativeNotification: (title: string, body: string) => void;
  reloadClientUi: () => Promise<void>;
  setWindowAppearance: (
    theme: string,
    bgHex?: string | null,
    titleBarBgHex?: string | null,
    titleBarHeight?: number | null,
  ) => void;
  unityCapabilities: () => NativeSurfaceCapabilities;
  unityAttach: (params: AttachNativeSurfaceParams) => NativeSurfaceAttachResult;
  unityUpdateRect: (rect: NativeSurfaceRect) => boolean;
  unityDetach: () => boolean;
  browserGetBridgeInfo?: () => ElectronBrowserBridgeInfo | null;
  browserSetSlotBounds?: (bounds: ElectronBrowserSlotBounds) => boolean;
  browserFreezeForOverlay?: (seq: number) => Promise<ElectronBrowserFreezeResult>;
  browserRestoreFromOverlay?: (
    seq: number,
    bounds?: ElectronBrowserSlotBounds,
  ) => boolean;
  browserSetDevTools?: (args: ElectronBrowserDevToolsArgs) => boolean;
  browserDirectAction?: (
    args: ElectronBrowserDirectActionArgs,
  ) => Promise<{ ok: boolean }>;
  browserSubmitHttpAuth?: (args: ElectronHttpAuthSubmitArgs) => { ok: boolean };
  browserVaultStatus?: () => ElectronVaultStatusResult;
  browserVaultList?: (query?: string) => ElectronVaultListResult;
  browserVaultOriginMatches?: (tabId?: string | null) => {
    origin: string | null;
    matches: ElectronVaultOriginHint[];
  };
  browserVaultSaveOfferRespond?: (args: {
    offerId: string;
    decision: "save" | "dismiss" | "never";
  }) => { ok: boolean; action: string };
  browserVaultAutofill?: (args: {
    credentialId: string;
    tabId?: string | null;
  }) => { ok: boolean };
  browserVaultReveal?: (args: {
    id: string;
    fallbackConfirmed?: boolean;
  }) => Promise<ElectronVaultCredentialSecret>;
  browserVaultUpsert?: (
    args: ElectronVaultUpsertArgs,
  ) => { summary: ElectronVaultCredentialSummary; action: "created" | "updated" | "unchanged" };
  browserVaultDelete?: (id: string) => { deleted: boolean };
  browserVaultRemoveNeverSave?: (origin: string) => { removed: boolean };
  browserVaultLock?: () => ElectronVaultStatusResult;
  browserVaultUnlock?: () => ElectronVaultStatusResult;
  browserVaultSetLockTimeout?: (minutes: number) => ElectronVaultStatusResult;
  browserOmniboxSuggest?: (args: { query: string; limit?: number }) => {
    suggestions: ElectronOmniboxSuggestionItem[];
  };
  browserImportDetect?: (args?: { jobId?: string }) =>
    | Promise<{ browsers: ElectronDetectedChromiumBrowser[] }>
    | { browsers: ElectronDetectedChromiumBrowser[] };
  browserImportExecute?: (
    args: ElectronImportExecuteArgs,
  ) => Promise<ElectronImportExecuteResult>;
  browserImportCancel?: (args?: { jobId?: string }) => { cancelled: boolean };
  browserImportFiles?: (args: ElectronImportFilesArgs) => ElectronImportFilesResult;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

export function isTrustedMainUiIpcSender(
  sender: { isDestroyed?: () => boolean; getURL?: () => string } | null | undefined,
  mainUiWebContents:
    | { isDestroyed?: () => boolean; getURL?: () => string }
    | null
    | undefined,
  allowedDevUrl?: string | null,
): boolean {
  if (!sender || !mainUiWebContents || sender !== mainUiWebContents) {
    return false;
  }
  if (mainUiWebContents.isDestroyed?.()) {
    return false;
  }
  if (typeof mainUiWebContents.getURL === "function") {
    const currentUrl = mainUiWebContents.getURL();
    if (currentUrl.startsWith("gamestudio://localhost")) {
      return true;
    }
    if (allowedDevUrl) {
      try {
        const expectedOrigin = new URL(allowedDevUrl).origin;
        const actualOrigin = new URL(currentUrl).origin;
        return actualOrigin === expectedOrigin;
      } catch {
        return false;
      }
    }
    return false;
  }
  return true;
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

      case "stop_stale_server_and_retry": {
        const pid =
          typeof args.pid === "number" && Number.isInteger(args.pid) && args.pid > 0
            ? args.pid
            : null;
        if (handlers.stopStaleServerAndRetry) {
          return handlers.stopStaleServerAndRetry({ pid });
        }
        return handlers.ensureLocalServer();
      }

      case "relaunch_client_only":
        await handlers.relaunchClientOnly();
        return undefined;

      case "bootstrap_local_desktop_session":
      case "refresh_local_desktop_session": {
        if (!handlers.bootstrapLocalDesktopSession) {
          return {
            ok: false,
            code: "BOOTSTRAP_FAILED",
            message: "Local desktop bootstrap handler unavailable",
          } satisfies LocalDesktopBootstrapResult;
        }
        const serverUrl =
          typeof args.serverUrl === "string" && args.serverUrl.trim()
            ? args.serverUrl.trim()
            : undefined;
        return handlers.bootstrapLocalDesktopSession(
          serverUrl ? { serverUrl } : {},
        );
      }

      case "get_desktop_diagnostics":
        if (!handlers.getDesktopDiagnostics) {
          throw new Error("Desktop diagnostics unavailable");
        }
        return handlers.getDesktopDiagnostics();

      case "open_log_directory":
        if (!handlers.openLogDirectory) {
          return { ok: false, path: "", error: "Log directory action unavailable" };
        }
        return handlers.openLogDirectory();

      case "pick_directory": {
        if (!handlers.pickDirectory) {
          return { canceled: true, path: null };
        }
        const pickArgs: PickDirectoryArgs = {
          title: typeof args.title === "string" && args.title.trim() ? args.title.trim() : null,
          defaultPath:
            typeof args.defaultPath === "string" && args.defaultPath.trim()
              ? args.defaultPath.trim()
              : null,
          buttonLabel:
            typeof args.buttonLabel === "string" && args.buttonLabel.trim()
              ? args.buttonLabel.trim()
              : null,
        };
        return handlers.pickDirectory(pickArgs);
      }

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
          reuseStagedArtifact: args.reuseStagedArtifact === true,
        });
      }

      case "get_desktop_update_handoff_state":
        if (!handlers.getDesktopUpdateHandoffState) {
          return null;
        }
        return handlers.getDesktopUpdateHandoffState();

      case "dismiss_desktop_update_handoff_state":
        if (!handlers.dismissDesktopUpdateHandoffState) {
          return { ok: false };
        }
        return handlers.dismissDesktopUpdateHandoffState();

      case "open_desktop_update_error_log_dir":
        if (!handlers.openDesktopUpdateErrorLogDir) {
          return { ok: false, path: "", error: "Update error log directory action unavailable" };
        }
        return handlers.openDesktopUpdateErrorLogDir();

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
        const titleBarBgHex =
          typeof args.titleBarBgHex === "string" ? args.titleBarBgHex : null;
        const titleBarHeight =
          typeof args.titleBarHeight === "number" &&
          Number.isFinite(args.titleBarHeight) &&
          args.titleBarHeight > 0
            ? Math.round(args.titleBarHeight)
            : null;
        if (titleBarHeight !== null) {
          handlers.setWindowAppearance(theme, bgHex, titleBarBgHex, titleBarHeight);
        } else if (titleBarBgHex !== null) {
          handlers.setWindowAppearance(theme, bgHex, titleBarBgHex);
        } else {
          handlers.setWindowAppearance(theme, bgHex);
        }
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

      case "browser_get_bridge_info":
        return handlers.browserGetBridgeInfo ? handlers.browserGetBridgeInfo() : null;

      case "browser_set_slot_bounds": {
        const bounds =
          args.bounds && typeof args.bounds === "object"
            ? (args.bounds as ElectronBrowserSlotBounds)
            : (rawArgs as ElectronBrowserSlotBounds);
        if (!bounds || typeof bounds.x !== "number" || typeof bounds.y !== "number") {
          throw new Error("browser_set_slot_bounds requires valid bounds");
        }
        return handlers.browserSetSlotBounds
          ? handlers.browserSetSlotBounds(bounds)
          : false;
      }

      case "browser_freeze_for_overlay": {
        const seq = typeof args.seq === "number" && Number.isFinite(args.seq) ? args.seq : 0;
        return handlers.browserFreezeForOverlay
          ? handlers.browserFreezeForOverlay(seq)
          : { ok: false, dataUrl: null, width: 0, height: 0, seq };
      }

      case "browser_restore_from_overlay": {
        const seq = typeof args.seq === "number" && Number.isFinite(args.seq) ? args.seq : 0;
        const bounds =
          args.bounds && typeof args.bounds === "object"
            ? (args.bounds as ElectronBrowserSlotBounds)
            : undefined;
        return handlers.browserRestoreFromOverlay
          ? handlers.browserRestoreFromOverlay(seq, bounds)
          : false;
      }

      case "browser_set_devtools": {
        const dtArgs: ElectronBrowserDevToolsArgs = {
          open: Boolean(args.open),
          ...(args.bounds && typeof args.bounds === "object"
            ? { bounds: args.bounds as ElectronBrowserSlotBounds }
            : {}),
        };
        return handlers.browserSetDevTools
          ? handlers.browserSetDevTools(dtArgs)
          : false;
      }

      case "browser_direct_action": {
        const actionRaw = String(args.action ?? "");
        if (
          actionRaw !== "stop" &&
          actionRaw !== "focus" &&
          actionRaw !== "inspect_element" &&
          actionRaw !== "set_zoom"
        ) {
          throw new Error(`Invalid browser_direct_action: ${actionRaw}`);
        }
        const actionArgs: ElectronBrowserDirectActionArgs = {
          action: actionRaw,
          ...(typeof args.x === "number" ? { x: args.x } : {}),
          ...(typeof args.y === "number" ? { y: args.y } : {}),
          ...(typeof args.zoomFactor === "number" ? { zoomFactor: args.zoomFactor } : {}),
        };
        return handlers.browserDirectAction
          ? handlers.browserDirectAction(actionArgs)
          : { ok: false };
      }

      case "browser_submit_http_auth": {
        const requestId = String(args.requestId ?? "");
        const action = args.action === "submit" ? "submit" : "cancel";
        if (!requestId) throw new Error("browser_submit_http_auth requires requestId");
        return handlers.browserSubmitHttpAuth
          ? handlers.browserSubmitHttpAuth({
              requestId,
              action,
              ...(typeof args.username === "string" ? { username: args.username } : {}),
              ...(typeof args.password === "string" ? { password: args.password } : {}),
              ...(typeof args.saveToVault === "boolean" ? { saveToVault: args.saveToVault } : {}),
            })
          : { ok: false };
      }

      case "browser_vault_status":
        return handlers.browserVaultStatus ? handlers.browserVaultStatus() : null;

      case "browser_vault_list":
        return handlers.browserVaultList
          ? handlers.browserVaultList(typeof args.query === "string" ? args.query : undefined)
          : null;

      case "browser_vault_origin_matches":
        return handlers.browserVaultOriginMatches
          ? handlers.browserVaultOriginMatches(typeof args.tabId === "string" ? args.tabId : null)
          : { origin: null, matches: [] };

      case "browser_vault_save_offer_respond": {
        const offerId = String(args.offerId ?? "");
        const decisionRaw = String(args.decision ?? "dismiss");
        const decision =
          decisionRaw === "save" || decisionRaw === "never" ? decisionRaw : "dismiss";
        if (!offerId) throw new Error("browser_vault_save_offer_respond requires offerId");
        return handlers.browserVaultSaveOfferRespond
          ? handlers.browserVaultSaveOfferRespond({ offerId, decision })
          : { ok: false, action: "unavailable" };
      }

      case "browser_vault_autofill": {
        const credentialId = String(args.credentialId ?? "");
        if (!credentialId) throw new Error("browser_vault_autofill requires credentialId");
        return handlers.browserVaultAutofill
          ? handlers.browserVaultAutofill({
              credentialId,
              ...(typeof args.tabId === "string" ? { tabId: args.tabId } : {}),
            })
          : { ok: false };
      }

      case "browser_vault_reveal": {
        const id = String(args.id ?? "");
        if (!id) throw new Error("browser_vault_reveal requires id");
        if (!handlers.browserVaultReveal) {
          throw new Error("Vault service unavailable");
        }
        return handlers.browserVaultReveal({
          id,
          ...(typeof args.fallbackConfirmed === "boolean"
            ? { fallbackConfirmed: args.fallbackConfirmed }
            : {}),
        });
      }

      case "browser_vault_upsert": {
        const origin = String(args.origin ?? "");
        const password = String(args.password ?? "");
        if (!origin || !password) {
          throw new Error("browser_vault_upsert requires origin and password");
        }
        if (!handlers.browserVaultUpsert) {
          throw new Error("Vault service unavailable");
        }
        return handlers.browserVaultUpsert({
          ...(typeof args.id === "string" ? { id: args.id } : {}),
          origin,
          username: typeof args.username === "string" ? args.username : "",
          password,
          ...(typeof args.note === "string" ? { note: args.note } : {}),
        });
      }

      case "browser_vault_delete": {
        const id = String(args.id ?? "");
        if (!id) throw new Error("browser_vault_delete requires id");
        return handlers.browserVaultDelete ? handlers.browserVaultDelete(id) : { deleted: false };
      }

      case "browser_vault_remove_never_save": {
        const origin = String(args.origin ?? "");
        if (!origin) throw new Error("browser_vault_remove_never_save requires origin");
        return handlers.browserVaultRemoveNeverSave
          ? handlers.browserVaultRemoveNeverSave(origin)
          : { removed: false };
      }

      case "browser_vault_lock":
        return handlers.browserVaultLock ? handlers.browserVaultLock() : null;

      case "browser_vault_unlock":
        return handlers.browserVaultUnlock ? handlers.browserVaultUnlock() : null;

      case "browser_vault_set_lock_timeout": {
        const minutes =
          typeof args.minutes === "number" && Number.isFinite(args.minutes) ? args.minutes : 30;
        return handlers.browserVaultSetLockTimeout
          ? handlers.browserVaultSetLockTimeout(minutes)
          : null;
      }

      case "browser_omnibox_suggest":
        return handlers.browserOmniboxSuggest
          ? handlers.browserOmniboxSuggest({
              query: typeof args.query === "string" ? args.query : "",
              ...(typeof args.limit === "number" ? { limit: args.limit } : {}),
            })
          : { suggestions: [] };

      case "browser_import_detect": {
        const jobId = typeof args.jobId === "string" && args.jobId.trim() ? args.jobId.trim() : undefined;
        return handlers.browserImportDetect
          ? await handlers.browserImportDetect(jobId ? { jobId } : undefined)
          : { browsers: [] };
      }

      case "browser_import_execute": {
        if (!handlers.browserImportExecute) {
          throw new Error("Browser importer unavailable");
        }
        const jobId = typeof args.jobId === "string" && args.jobId.trim() ? args.jobId.trim() : undefined;
        const targetsRaw = Array.isArray(args.targets) ? args.targets : [];
        const targets: Array<{ browserId: ElectronImportBrowserId; profileDirName: string }> = [];
        for (const entry of targetsRaw) {
          if (!entry || typeof entry !== "object") continue;
          const obj = entry as Record<string, unknown>;
          const bid = String(obj.browserId ?? "") as ElectronImportBrowserId;
          const profileDirName = String(obj.profileDirName ?? "").trim();
          if ((bid === "chrome" || bid === "edge" || bid === "arc") && profileDirName) {
            targets.push({ browserId: bid, profileDirName });
          }
        }
        if (targets.length === 0) {
          const bid = String(args.browserId ?? "") as ElectronImportBrowserId;
          if (bid !== "chrome" && bid !== "edge" && bid !== "arc") {
            throw new Error(`Unsupported browserId: ${bid}`);
          }
          const profileDirName = String(args.profileDirName ?? "").trim();
          if (!profileDirName) {
            throw new Error("browser_import_execute requires profileDirName");
          }
          targets.push({ browserId: bid, profileDirName });
        }
        const first = targets[0]!;
        return handlers.browserImportExecute({
          ...(jobId ? { jobId } : {}),
          browserId: first.browserId,
          profileDirName: first.profileDirName,
          targets,
          includeBookmarks: Boolean(args.includeBookmarks),
          includeHistory: Boolean(args.includeHistory),
          includeCookies: Boolean(args.includeCookies),
          includePasswords: Boolean(args.includePasswords),
          ...(Array.isArray(args.domainFilter)
            ? { domainFilter: args.domainFilter.map((d) => String(d)) }
            : {}),
          ...(typeof args.reloadActiveTabAfterCookieImport === "boolean"
            ? { reloadActiveTabAfterCookieImport: args.reloadActiveTabAfterCookieImport }
            : {}),
        });
      }

      case "browser_import_cancel": {
        const jobId = typeof args.jobId === "string" && args.jobId.trim() ? args.jobId.trim() : undefined;
        return handlers.browserImportCancel
          ? handlers.browserImportCancel(jobId ? { jobId } : undefined)
          : { cancelled: false };
      }

      case "browser_import_files": {
        if (!handlers.browserImportFiles) {
          throw new Error("Browser importer unavailable");
        }
        return handlers.browserImportFiles({
          ...(typeof args.passwordsCsv === "string" ? { passwordsCsv: args.passwordsCsv } : {}),
          ...(typeof args.bookmarksHtml === "string" ? { bookmarksHtml: args.bookmarksHtml } : {}),
        });
      }

      default:
        throw new Error(`Unhandled desktop command: ${command}`);
    }
  };
}

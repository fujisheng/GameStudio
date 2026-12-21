import {
  BUILTIN_BROWSER_API_PREFIX,
  BUILTIN_BROWSER_WS_PATH,
  type BuiltinBrowserCdpBody,
  type BuiltinBrowserConsoleEntry,
  type BuiltinBrowserCreateTabBody,
  type BuiltinBrowserElectronBridgeRegisterBody,
  type BuiltinBrowserEvaluateBody,
  type BuiltinBrowserInteractBody,
  type BuiltinBrowserLaunchBody,
  type BuiltinBrowserNavigateBody,
  type BuiltinBrowserProvisionBody,
  type BuiltinBrowserResetProfileResponse,
  type BuiltinBrowserRunStepsBody,
  type BuiltinBrowserRunStepsResponse,
  type BuiltinBrowserSnapshot,
  type BuiltinBrowserSpace,
  type BuiltinBrowserSpaceCreateBody,
  type BuiltinBrowserStatusResponse,
  type BuiltinBrowserStorageExportResponse,
  type BuiltinBrowserStorageImportResponse,
  type BuiltinBrowserStorageState,
  type BuiltinBrowserViewportBody,
} from "@gamestudio/protocol";
import { requestJson } from "../../api";
import { resolveApiUrl, resolveCustomWsUrl } from "../../runtime";

export function resolveBuiltinBrowserWsUrl(options?: { eventsOnly?: boolean }): string {
  const path = options?.eventsOnly
    ? `${BUILTIN_BROWSER_WS_PATH}?eventsOnly=1`
    : BUILTIN_BROWSER_WS_PATH;
  return resolveCustomWsUrl(path);
}

export function resolveBuiltinBrowserMcpEndpoint(pathSuffix?: string): string {
  return resolveApiUrl(pathSuffix ?? `${BUILTIN_BROWSER_API_PREFIX}/mcp`);
}

export const builtinBrowserApi = {
  getStatus() {
    return requestJson<BuiltinBrowserStatusResponse>(`${BUILTIN_BROWSER_API_PREFIX}/status`);
  },
  registerElectronBridge(payload: BuiltinBrowserElectronBridgeRegisterBody) {
    return requestJson<BuiltinBrowserStatusResponse>(
      `${BUILTIN_BROWSER_API_PREFIX}/electron-bridge/register`,
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
    );
  },
  unregisterElectronBridge(bridgeId?: string) {
    return requestJson<BuiltinBrowserStatusResponse>(
      `${BUILTIN_BROWSER_API_PREFIX}/electron-bridge/unregister`,
      {
        method: "POST",
        body: JSON.stringify(bridgeId ? { bridgeId } : {}),
      },
    );
  },
  provisionRuntime(payload: BuiltinBrowserProvisionBody = { forceReinstall: false }) {
    return requestJson<BuiltinBrowserStatusResponse>(
      `${BUILTIN_BROWSER_API_PREFIX}/runtime/provision`,
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
    );
  },
  removeRuntime() {
    return requestJson<BuiltinBrowserStatusResponse>(`${BUILTIN_BROWSER_API_PREFIX}/runtime`, {
      method: "DELETE",
    });
  },
  resetProfile() {
    return requestJson<BuiltinBrowserResetProfileResponse>(
      `${BUILTIN_BROWSER_API_PREFIX}/profile/reset`,
      {
        method: "POST",
        body: JSON.stringify({}),
      },
    );
  },
  launch(payload: BuiltinBrowserLaunchBody = {}) {
    return requestJson<BuiltinBrowserStatusResponse>(`${BUILTIN_BROWSER_API_PREFIX}/launch`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },
  stop() {
    return requestJson<BuiltinBrowserStatusResponse>(`${BUILTIN_BROWSER_API_PREFIX}/stop`, {
      method: "POST",
      body: JSON.stringify({}),
    });
  },
  listSpaces() {
    return requestJson<{
      spaces: BuiltinBrowserSpace[];
      watchedSpaceId: string;
      pendingHandoffCount: number;
    }>(`${BUILTIN_BROWSER_API_PREFIX}/spaces`);
  },
  openSpace(payload: BuiltinBrowserSpaceCreateBody = { isolated: false, createNew: false }) {
    return requestJson<{
      space: BuiltinBrowserSpace;
      tabId: string;
      status: BuiltinBrowserStatusResponse;
    }>(`${BUILTIN_BROWSER_API_PREFIX}/spaces`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },
  watchSpace(spaceId: string) {
    return requestJson<BuiltinBrowserStatusResponse>(
      `${BUILTIN_BROWSER_API_PREFIX}/spaces/${encodeURIComponent(spaceId)}/watch`,
      {
        method: "POST",
        body: JSON.stringify({}),
      },
    );
  },
  handOffSpace(spaceId: string, reason: string) {
    return requestJson<{ space: BuiltinBrowserSpace; status: BuiltinBrowserStatusResponse }>(
      `${BUILTIN_BROWSER_API_PREFIX}/spaces/${encodeURIComponent(spaceId)}/handoff`,
      {
        method: "POST",
        body: JSON.stringify({ reason }),
      },
    );
  },
  takeOverSpace(spaceId: string) {
    return requestJson<BuiltinBrowserStatusResponse>(
      `${BUILTIN_BROWSER_API_PREFIX}/spaces/${encodeURIComponent(spaceId)}/takeover`,
      {
        method: "POST",
        body: JSON.stringify({}),
      },
    );
  },
  handBackSpace(spaceId: string) {
    return requestJson<BuiltinBrowserStatusResponse>(
      `${BUILTIN_BROWSER_API_PREFIX}/spaces/${encodeURIComponent(spaceId)}/handback`,
      {
        method: "POST",
        body: JSON.stringify({}),
      },
    );
  },
  finishSpace(spaceId: string) {
    return requestJson<{
      finished: true;
      spaceId: string;
      closedTabs: number;
      status: BuiltinBrowserStatusResponse;
    }>(`${BUILTIN_BROWSER_API_PREFIX}/spaces/${encodeURIComponent(spaceId)}/finish`, {
      method: "POST",
      body: JSON.stringify({}),
    });
  },
  runSteps(payload: BuiltinBrowserRunStepsBody) {
    return requestJson<BuiltinBrowserRunStepsResponse>(`${BUILTIN_BROWSER_API_PREFIX}/run-steps`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },
  createTab(payload: BuiltinBrowserCreateTabBody = {}) {
    return requestJson<BuiltinBrowserStatusResponse>(`${BUILTIN_BROWSER_API_PREFIX}/tabs`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },
  activateTab(tabId: string, spaceId?: string) {
    return requestJson<BuiltinBrowserStatusResponse>(
      `${BUILTIN_BROWSER_API_PREFIX}/tabs/${encodeURIComponent(tabId)}/activate`,
      {
        method: "POST",
        body: JSON.stringify(spaceId ? { spaceId } : {}),
      },
    );
  },
  closeTab(tabId: string) {
    return requestJson<BuiltinBrowserStatusResponse>(
      `${BUILTIN_BROWSER_API_PREFIX}/tabs/${encodeURIComponent(tabId)}`,
      {
        method: "DELETE",
      },
    );
  },
  navigate(payload: BuiltinBrowserNavigateBody) {
    return requestJson<BuiltinBrowserStatusResponse>(`${BUILTIN_BROWSER_API_PREFIX}/navigate`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },
  reload(tabId?: string, spaceId?: string) {
    return requestJson<BuiltinBrowserStatusResponse>(`${BUILTIN_BROWSER_API_PREFIX}/reload`, {
      method: "POST",
      body: JSON.stringify({
        ...(tabId ? { tabId } : {}),
        ...(spaceId ? { spaceId } : {}),
      }),
    });
  },
  goBack(tabId?: string, spaceId?: string) {
    return requestJson<BuiltinBrowserStatusResponse>(`${BUILTIN_BROWSER_API_PREFIX}/back`, {
      method: "POST",
      body: JSON.stringify({
        ...(tabId ? { tabId } : {}),
        ...(spaceId ? { spaceId } : {}),
      }),
    });
  },
  goForward(tabId?: string, spaceId?: string) {
    return requestJson<BuiltinBrowserStatusResponse>(`${BUILTIN_BROWSER_API_PREFIX}/forward`, {
      method: "POST",
      body: JSON.stringify({
        ...(tabId ? { tabId } : {}),
        ...(spaceId ? { spaceId } : {}),
      }),
    });
  },
  setViewport(payload: BuiltinBrowserViewportBody) {
    return requestJson<BuiltinBrowserStatusResponse>(`${BUILTIN_BROWSER_API_PREFIX}/viewport`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },
  captureSnapshot(tabId?: string, spaceId?: string) {
    return requestJson<BuiltinBrowserSnapshot>(`${BUILTIN_BROWSER_API_PREFIX}/snapshot`, {
      method: "POST",
      body: JSON.stringify({
        ...(tabId ? { tabId } : {}),
        ...(spaceId ? { spaceId } : {}),
      }),
    });
  },
  captureScreenshot(payload: { tabId?: string; spaceId?: string; fullPage?: boolean } = {}) {
    return requestJson<{
      tabId: string;
      format: "png";
      dataBase64: string;
      savedPath: string | null;
      timestamp: number;
    }>(`${BUILTIN_BROWSER_API_PREFIX}/screenshot`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },
  interact(payload: BuiltinBrowserInteractBody) {
    return requestJson<{ ok: true; detail: string }>(
      `${BUILTIN_BROWSER_API_PREFIX}/interact`,
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
    );
  },
  evaluate(payload: BuiltinBrowserEvaluateBody) {
    return requestJson<{
      tabId: string;
      type: string;
      value: unknown;
      exception: string | null;
    }>(`${BUILTIN_BROWSER_API_PREFIX}/eval`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },
  sendCdp(payload: BuiltinBrowserCdpBody) {
    return requestJson<{
      tabId: string | null;
      method: string;
      result: Record<string, unknown>;
    }>(`${BUILTIN_BROWSER_API_PREFIX}/cdp`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },
  getConsole(limit = 100, clear = false) {
    return requestJson<{ entries: BuiltinBrowserConsoleEntry[] }>(
      `${BUILTIN_BROWSER_API_PREFIX}/console?limit=${encodeURIComponent(String(limit))}${clear ? "&clear=1" : ""}`,
    );
  },
  openLoginWindow(url?: string) {
    return requestJson<BuiltinBrowserStatusResponse>(
      `${BUILTIN_BROWSER_API_PREFIX}/login-window/open`,
      {
        method: "POST",
        body: JSON.stringify(url ? { url } : {}),
      },
    );
  },
  closeLoginWindow() {
    return requestJson<BuiltinBrowserStatusResponse>(
      `${BUILTIN_BROWSER_API_PREFIX}/login-window/close`,
      {
        method: "POST",
        body: JSON.stringify({}),
      },
    );
  },
  exportStorageState(origins?: string[]) {
    return requestJson<BuiltinBrowserStorageExportResponse>(
      `${BUILTIN_BROWSER_API_PREFIX}/storage/export`,
      {
        method: "POST",
        body: JSON.stringify(origins && origins.length > 0 ? { origins } : {}),
      },
    );
  },
  importStorageState(storageState: BuiltinBrowserStorageState, clearExisting = false) {
    return requestJson<BuiltinBrowserStorageImportResponse>(
      `${BUILTIN_BROWSER_API_PREFIX}/storage/import`,
      {
        method: "POST",
        body: JSON.stringify({ storageState, clearExisting }),
      },
    );
  },
};

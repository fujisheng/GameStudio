import {
  EGO_BROWSER_API_PREFIX,
  EGO_BROWSER_WS_PATH,
  type EgoBrowserCdpBody,
  type EgoBrowserConsoleEntry,
  type EgoBrowserCreateTabBody,
  type EgoBrowserElectronBridgeRegisterBody,
  type EgoBrowserEvaluateBody,
  type EgoBrowserInteractBody,
  type EgoBrowserLaunchBody,
  type EgoBrowserNavigateBody,
  type EgoBrowserProvisionBody,
  type EgoBrowserResetProfileResponse,
  type EgoBrowserRunStepsBody,
  type EgoBrowserRunStepsResponse,
  type EgoBrowserSnapshot,
  type EgoBrowserSpace,
  type EgoBrowserSpaceCreateBody,
  type EgoBrowserStatusResponse,
  type EgoBrowserStorageExportResponse,
  type EgoBrowserStorageImportResponse,
  type EgoBrowserStorageState,
  type EgoBrowserViewportBody,
} from "@gamestudio/protocol";
import { requestJson } from "../../api";
import { resolveApiUrl, resolveCustomWsUrl } from "../../runtime";

export function resolveEgoBrowserWsUrl(options?: { eventsOnly?: boolean }): string {
  const path = options?.eventsOnly
    ? `${EGO_BROWSER_WS_PATH}?eventsOnly=1`
    : EGO_BROWSER_WS_PATH;
  return resolveCustomWsUrl(path);
}

export function resolveEgoBrowserMcpEndpoint(pathSuffix?: string): string {
  return resolveApiUrl(pathSuffix ?? `${EGO_BROWSER_API_PREFIX}/mcp`);
}

export const egoBrowserApi = {
  getStatus() {
    return requestJson<EgoBrowserStatusResponse>(`${EGO_BROWSER_API_PREFIX}/status`);
  },
  registerElectronBridge(payload: EgoBrowserElectronBridgeRegisterBody) {
    return requestJson<EgoBrowserStatusResponse>(
      `${EGO_BROWSER_API_PREFIX}/electron-bridge/register`,
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
    );
  },
  unregisterElectronBridge(bridgeId?: string) {
    return requestJson<EgoBrowserStatusResponse>(
      `${EGO_BROWSER_API_PREFIX}/electron-bridge/unregister`,
      {
        method: "POST",
        body: JSON.stringify(bridgeId ? { bridgeId } : {}),
      },
    );
  },
  provisionRuntime(payload: EgoBrowserProvisionBody = { forceReinstall: false }) {
    return requestJson<EgoBrowserStatusResponse>(
      `${EGO_BROWSER_API_PREFIX}/runtime/provision`,
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
    );
  },
  removeRuntime() {
    return requestJson<EgoBrowserStatusResponse>(`${EGO_BROWSER_API_PREFIX}/runtime`, {
      method: "DELETE",
    });
  },
  resetProfile() {
    return requestJson<EgoBrowserResetProfileResponse>(
      `${EGO_BROWSER_API_PREFIX}/profile/reset`,
      {
        method: "POST",
        body: JSON.stringify({}),
      },
    );
  },
  launch(payload: EgoBrowserLaunchBody = {}) {
    return requestJson<EgoBrowserStatusResponse>(`${EGO_BROWSER_API_PREFIX}/launch`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },
  stop() {
    return requestJson<EgoBrowserStatusResponse>(`${EGO_BROWSER_API_PREFIX}/stop`, {
      method: "POST",
      body: JSON.stringify({}),
    });
  },
  listSpaces() {
    return requestJson<{
      spaces: EgoBrowserSpace[];
      watchedSpaceId: string;
      pendingHandoffCount: number;
    }>(`${EGO_BROWSER_API_PREFIX}/spaces`);
  },
  openSpace(payload: EgoBrowserSpaceCreateBody = { isolated: false, createNew: false }) {
    return requestJson<{
      space: EgoBrowserSpace;
      tabId: string;
      status: EgoBrowserStatusResponse;
    }>(`${EGO_BROWSER_API_PREFIX}/spaces`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },
  watchSpace(spaceId: string) {
    return requestJson<EgoBrowserStatusResponse>(
      `${EGO_BROWSER_API_PREFIX}/spaces/${encodeURIComponent(spaceId)}/watch`,
      {
        method: "POST",
        body: JSON.stringify({}),
      },
    );
  },
  handOffSpace(spaceId: string, reason: string) {
    return requestJson<{ space: EgoBrowserSpace; status: EgoBrowserStatusResponse }>(
      `${EGO_BROWSER_API_PREFIX}/spaces/${encodeURIComponent(spaceId)}/handoff`,
      {
        method: "POST",
        body: JSON.stringify({ reason }),
      },
    );
  },
  takeOverSpace(spaceId: string) {
    return requestJson<EgoBrowserStatusResponse>(
      `${EGO_BROWSER_API_PREFIX}/spaces/${encodeURIComponent(spaceId)}/takeover`,
      {
        method: "POST",
        body: JSON.stringify({}),
      },
    );
  },
  handBackSpace(spaceId: string) {
    return requestJson<EgoBrowserStatusResponse>(
      `${EGO_BROWSER_API_PREFIX}/spaces/${encodeURIComponent(spaceId)}/handback`,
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
      status: EgoBrowserStatusResponse;
    }>(`${EGO_BROWSER_API_PREFIX}/spaces/${encodeURIComponent(spaceId)}/finish`, {
      method: "POST",
      body: JSON.stringify({}),
    });
  },
  runSteps(payload: EgoBrowserRunStepsBody) {
    return requestJson<EgoBrowserRunStepsResponse>(`${EGO_BROWSER_API_PREFIX}/run-steps`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },
  createTab(payload: EgoBrowserCreateTabBody = {}) {
    return requestJson<EgoBrowserStatusResponse>(`${EGO_BROWSER_API_PREFIX}/tabs`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },
  activateTab(tabId: string, spaceId?: string) {
    return requestJson<EgoBrowserStatusResponse>(
      `${EGO_BROWSER_API_PREFIX}/tabs/${encodeURIComponent(tabId)}/activate`,
      {
        method: "POST",
        body: JSON.stringify(spaceId ? { spaceId } : {}),
      },
    );
  },
  closeTab(tabId: string) {
    return requestJson<EgoBrowserStatusResponse>(
      `${EGO_BROWSER_API_PREFIX}/tabs/${encodeURIComponent(tabId)}`,
      {
        method: "DELETE",
      },
    );
  },
  navigate(payload: EgoBrowserNavigateBody) {
    return requestJson<EgoBrowserStatusResponse>(`${EGO_BROWSER_API_PREFIX}/navigate`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },
  reload(tabId?: string, spaceId?: string) {
    return requestJson<EgoBrowserStatusResponse>(`${EGO_BROWSER_API_PREFIX}/reload`, {
      method: "POST",
      body: JSON.stringify({
        ...(tabId ? { tabId } : {}),
        ...(spaceId ? { spaceId } : {}),
      }),
    });
  },
  goBack(tabId?: string, spaceId?: string) {
    return requestJson<EgoBrowserStatusResponse>(`${EGO_BROWSER_API_PREFIX}/back`, {
      method: "POST",
      body: JSON.stringify({
        ...(tabId ? { tabId } : {}),
        ...(spaceId ? { spaceId } : {}),
      }),
    });
  },
  goForward(tabId?: string, spaceId?: string) {
    return requestJson<EgoBrowserStatusResponse>(`${EGO_BROWSER_API_PREFIX}/forward`, {
      method: "POST",
      body: JSON.stringify({
        ...(tabId ? { tabId } : {}),
        ...(spaceId ? { spaceId } : {}),
      }),
    });
  },
  setViewport(payload: EgoBrowserViewportBody) {
    return requestJson<EgoBrowserStatusResponse>(`${EGO_BROWSER_API_PREFIX}/viewport`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },
  captureSnapshot(tabId?: string, spaceId?: string) {
    return requestJson<EgoBrowserSnapshot>(`${EGO_BROWSER_API_PREFIX}/snapshot`, {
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
    }>(`${EGO_BROWSER_API_PREFIX}/screenshot`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },
  interact(payload: EgoBrowserInteractBody) {
    return requestJson<{ ok: true; detail: string }>(
      `${EGO_BROWSER_API_PREFIX}/interact`,
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
    );
  },
  evaluate(payload: EgoBrowserEvaluateBody) {
    return requestJson<{
      tabId: string;
      type: string;
      value: unknown;
      exception: string | null;
    }>(`${EGO_BROWSER_API_PREFIX}/eval`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },
  sendCdp(payload: EgoBrowserCdpBody) {
    return requestJson<{
      tabId: string | null;
      method: string;
      result: Record<string, unknown>;
    }>(`${EGO_BROWSER_API_PREFIX}/cdp`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },
  getConsole(limit = 100, clear = false) {
    return requestJson<{ entries: EgoBrowserConsoleEntry[] }>(
      `${EGO_BROWSER_API_PREFIX}/console?limit=${encodeURIComponent(String(limit))}${clear ? "&clear=1" : ""}`,
    );
  },
  openLoginWindow(url?: string) {
    return requestJson<EgoBrowserStatusResponse>(
      `${EGO_BROWSER_API_PREFIX}/login-window/open`,
      {
        method: "POST",
        body: JSON.stringify(url ? { url } : {}),
      },
    );
  },
  closeLoginWindow() {
    return requestJson<EgoBrowserStatusResponse>(
      `${EGO_BROWSER_API_PREFIX}/login-window/close`,
      {
        method: "POST",
        body: JSON.stringify({}),
      },
    );
  },
  exportStorageState(origins?: string[]) {
    return requestJson<EgoBrowserStorageExportResponse>(
      `${EGO_BROWSER_API_PREFIX}/storage/export`,
      {
        method: "POST",
        body: JSON.stringify(origins && origins.length > 0 ? { origins } : {}),
      },
    );
  },
  importStorageState(storageState: EgoBrowserStorageState, clearExisting = false) {
    return requestJson<EgoBrowserStorageImportResponse>(
      `${EGO_BROWSER_API_PREFIX}/storage/import`,
      {
        method: "POST",
        body: JSON.stringify({ storageState, clearExisting }),
      },
    );
  },
};

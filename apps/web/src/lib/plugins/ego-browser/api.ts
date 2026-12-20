import {
  EGO_BROWSER_API_PREFIX,
  EGO_BROWSER_WS_PATH,
  type EgoBrowserCdpBody,
  type EgoBrowserConsoleEntry,
  type EgoBrowserCreateTabBody,
  type EgoBrowserEvaluateBody,
  type EgoBrowserInteractBody,
  type EgoBrowserLaunchBody,
  type EgoBrowserNavigateBody,
  type EgoBrowserProvisionBody,
  type EgoBrowserResetProfileResponse,
  type EgoBrowserSnapshot,
  type EgoBrowserStatusResponse,
  type EgoBrowserStorageExportResponse,
  type EgoBrowserStorageImportResponse,
  type EgoBrowserStorageState,
  type EgoBrowserViewportBody,
} from "@gamestudio/protocol";
import { requestJson } from "../../api";
import { resolveApiUrl, resolveCustomWsUrl } from "../../runtime";

export function resolveEgoBrowserWsUrl(): string {
  return resolveCustomWsUrl(EGO_BROWSER_WS_PATH);
}

export function resolveEgoBrowserMcpEndpoint(pathSuffix?: string): string {
  return resolveApiUrl(pathSuffix ?? `${EGO_BROWSER_API_PREFIX}/mcp`);
}

export const egoBrowserApi = {
  getStatus() {
    return requestJson<EgoBrowserStatusResponse>(`${EGO_BROWSER_API_PREFIX}/status`);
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
  createTab(payload: EgoBrowserCreateTabBody = {}) {
    return requestJson<EgoBrowserStatusResponse>(`${EGO_BROWSER_API_PREFIX}/tabs`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },
  activateTab(tabId: string) {
    return requestJson<EgoBrowserStatusResponse>(
      `${EGO_BROWSER_API_PREFIX}/tabs/${encodeURIComponent(tabId)}/activate`,
      {
        method: "POST",
        body: JSON.stringify({}),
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
  reload(tabId?: string) {
    return requestJson<EgoBrowserStatusResponse>(`${EGO_BROWSER_API_PREFIX}/reload`, {
      method: "POST",
      body: JSON.stringify(tabId ? { tabId } : {}),
    });
  },
  goBack(tabId?: string) {
    return requestJson<EgoBrowserStatusResponse>(`${EGO_BROWSER_API_PREFIX}/back`, {
      method: "POST",
      body: JSON.stringify(tabId ? { tabId } : {}),
    });
  },
  goForward(tabId?: string) {
    return requestJson<EgoBrowserStatusResponse>(`${EGO_BROWSER_API_PREFIX}/forward`, {
      method: "POST",
      body: JSON.stringify(tabId ? { tabId } : {}),
    });
  },
  setViewport(payload: EgoBrowserViewportBody) {
    return requestJson<EgoBrowserStatusResponse>(`${EGO_BROWSER_API_PREFIX}/viewport`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },
  captureSnapshot(tabId?: string) {
    return requestJson<EgoBrowserSnapshot>(`${EGO_BROWSER_API_PREFIX}/snapshot`, {
      method: "POST",
      body: JSON.stringify(tabId ? { tabId } : {}),
    });
  },
  captureScreenshot(payload: { tabId?: string; fullPage?: boolean } = {}) {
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

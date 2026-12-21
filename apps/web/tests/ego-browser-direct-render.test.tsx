import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  EGO_BROWSER_API_PREFIX,
  EGO_BROWSER_PLUGIN_ID,
  EGO_BROWSER_USER_SPACE_ID,
  type EgoBrowserStatusResponse,
} from "@gamestudio/protocol";
import { EgoBrowserWorkspace } from "../src/lib/plugins/ego-browser/EgoBrowserWorkspace";

function makeJsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function makeDirectStatus(
  overrides: Partial<EgoBrowserStatusResponse> = {},
): EgoBrowserStatusResponse {
  return {
    pluginId: EGO_BROWSER_PLUGIN_ID,
    pluginInstalled: true,
    pluginEnabled: true,
    running: true,
    status: "running",
    mode: "headless",
    renderMode: "direct",
    engineMode: "electron-native",
    bridgeConnected: true,
    devToolsOpen: false,
    error: null,
    instanceId: "electron-1",
    cdpWsUrl: null,
    profileDir: "/tmp/userData/plugins/gs.ego-browser/profiles/default",
    profileSizeBytes: 0,
    runtime: {
      status: "ready",
      ready: true,
      engine: "electron",
      managedDir: "/tmp/userData/plugins/gs.ego-browser/profiles/default",
      executablePath: null,
      version: "156.0.8078.159 (Electron 45.8.2)",
      platform: "darwin-arm64",
      channel: "Electron",
      source: "electron-native",
      progressPercent: 100,
      downloadedBytes: 0,
      totalBytes: null,
      error: null,
      isolationNote: "Electron 原生隔离 Session",
    },
    activeTabId: "tab-user-1",
    tabs: [
      {
        id: "tab-user-1",
        title: "Example",
        url: "https://example.com",
        active: true,
        loading: false,
        canGoBack: false,
        canGoForward: false,
      },
    ],
    spaces: [
      {
        id: EGO_BROWSER_USER_SPACE_ID,
        name: "我的空间",
        kind: "user",
        ownership: "user",
        status: "active",
        isolated: false,
        browserContextId: null,
        activeTabId: "tab-user-1",
        tabs: [
          {
            id: "tab-user-1",
            title: "Example",
            url: "https://example.com",
            active: true,
            loading: false,
            canGoBack: false,
            canGoForward: false,
          },
        ],
        handoffReason: null,
        userTakeoverActive: false,
        createdAt: 1,
        updatedAt: 1,
      },
    ],
    watchedSpaceId: EGO_BROWSER_USER_SPACE_ID,
    pendingHandoffCount: 0,
    viewport: { width: 1280, height: 800, deviceScaleFactor: 1, preset: "desktop" },
    screencastActive: false,
    connectedClients: 1,
    consoleCount: 0,
    mcp: {
      enabled: true,
      autoMountWorkerMcp: true,
      serverName: "gs-ego-browser",
      httpEndpointPath: `${EGO_BROWSER_API_PREFIX}/mcp`,
      toolCount: 16,
      tools: [],
    },
    ...overrides,
  };
}

describe("EgoBrowserWorkspace Electron direct-render mode", () => {
  const originalFetch = globalThis.fetch;
  const originalWs = globalThis.WebSocket;
  const openedWsUrls: string[] = [];

  class FakeWebSocket {
    static OPEN = 1;
    readyState = 1;
    onopen: (() => void) | null = null;
    onclose: (() => void) | null = null;
    onerror: (() => void) | null = null;
    onmessage: ((ev: { data: string }) => void) | null = null;
    constructor(url: string) {
      openedWsUrls.push(url);
      queueMicrotask(() => this.onopen?.());
    }
    send() {}
    close() {
      this.readyState = 3;
      this.onclose?.();
    }
  }

  beforeEach(() => {
    openedWsUrls.length = 0;
    window.localStorage.clear();
    globalThis.WebSocket = FakeWebSocket as unknown as typeof WebSocket;
  });

  afterEach(() => {
    delete (window as unknown as Record<string, unknown>).gsDesktop;
    globalThis.fetch = originalFetch;
    globalThis.WebSocket = originalWs;
    vi.restoreAllMocks();
  });

  it("renders direct native slot (no canvas), connects WS with eventsOnly=1, registers bridge, toggles native DevTools, and freezes on modal overlay", async () => {
    const user = userEvent.setup();
    const invokeCalls: Array<{ cmd: string; args?: Record<string, unknown> }> = [];
    (window as unknown as Record<string, unknown>).gsDesktop = {
      runtime: "electron",
      platform: "darwin",
      invoke: vi.fn(async (cmd: string, args?: Record<string, unknown>) => {
        invokeCalls.push({ cmd, args });
        if (cmd === "ego_browser_get_bridge_info") {
          return {
            url: "http://127.0.0.1:45123",
            token: "tok-1234567890abcdef",
            bridgeId: "b-1",
            profileDir: "/tmp/p",
            electronVersion: "45.8.2",
            chromiumVersion: "156.0.8078.159",
          };
        }
        if (cmd === "ego_browser_freeze_for_overlay") {
          return {
            ok: true,
            dataUrl: "data:image/png;base64,QUFBQQ==",
            width: 400,
            height: 600,
            seq: Number(args?.seq ?? 1),
          };
        }
        return true;
      }),
      listen: vi.fn(() => () => undefined),
    };

    const registeredBridges: unknown[] = [];
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes(`${EGO_BROWSER_API_PREFIX}/electron-bridge/register`)) {
        registeredBridges.push(JSON.parse(String(init?.body ?? "{}")));
        return makeJsonResponse(makeDirectStatus());
      }
      if (url.includes(`${EGO_BROWSER_API_PREFIX}/status`)) {
        return makeJsonResponse(makeDirectStatus());
      }
      return makeJsonResponse(makeDirectStatus());
    });

    const { rerender } = render(<EgoBrowserWorkspace variant="docked" active={true} />);

    const slot = await screen.findByTestId("ego-browser-direct-slot");
    expect(slot.getAttribute("data-render-mode")).toBe("direct");
    expect(screen.queryByTestId("ego-browser-canvas")).toBeNull();
    expect(screen.getByTestId("ego-browser-status-pill").textContent).toContain("原生直渲");
    expect(registeredBridges).toHaveLength(1);

    await waitFor(() => {
      expect(openedWsUrls.some((u) => u.includes("eventsOnly=1"))).toBe(true);
    });

    // Toggle embedded native DevTools
    await user.click(screen.getByTestId("ego-native-devtools-toggle"));
    expect(await screen.findByTestId("ego-browser-native-devtools-slot")).toBeTruthy();
    await waitFor(() => {
      expect(
        invokeCalls.some((c) => c.cmd === "ego_browser_set_devtools" && c.args?.open === true),
      ).toBe(true);
    });

    // Overlay freeze placeholder & restore
    const dialog = document.createElement("div");
    dialog.setAttribute("role", "dialog");
    await act(async () => {
      document.body.appendChild(dialog);
    });
    expect(await screen.findByTestId("ego-browser-freeze-placeholder")).toBeTruthy();
    await act(async () => {
      dialog.remove();
    });
    await waitFor(() => {
      expect(
        invokeCalls.some((c) => c.cmd === "ego_browser_restore_from_overlay"),
      ).toBe(true);
    });

    // Switching right-dock tab away (active={false}) hides native slot
    rerender(<EgoBrowserWorkspace variant="docked" active={false} />);
    await waitFor(() => {
      expect(
        invokeCalls.some(
          (c) =>
            c.cmd === "ego_browser_set_slot_bounds" &&
            (c.args?.bounds as { visible?: boolean } | undefined)?.visible === false,
        ),
      ).toBe(true);
    });
  });

  it("keeps streaming canvas mode without eventsOnly=1 in non-Electron browser runtime", async () => {
    globalThis.fetch = vi.fn(async () =>
      makeJsonResponse(
        makeDirectStatus({
          renderMode: "stream",
          engineMode: "standalone-chromium",
          bridgeConnected: false,
        }),
      ),
    );
    render(<EgoBrowserWorkspace variant="docked" active={true} />);
    expect(await screen.findByTestId("ego-browser-canvas")).toBeTruthy();
    expect(screen.queryByTestId("ego-browser-direct-slot")).toBeNull();
    await waitFor(() => {
      expect(openedWsUrls.length).toBeGreaterThan(0);
      expect(openedWsUrls.every((u) => !u.includes("eventsOnly=1"))).toBe(true);
    });
  });

  it("keeps overlay seq strictly monotonic across unmount/remount and calls restore_from_overlay on remount activation", async () => {
    const invokeCalls: Array<{ cmd: string; args?: Record<string, unknown> }> = [];
    (window as unknown as Record<string, unknown>).gsDesktop = {
      runtime: "electron",
      platform: "darwin",
      invoke: vi.fn(async (cmd: string, args?: Record<string, unknown>) => {
        invokeCalls.push({ cmd, args });
        if (cmd === "ego_browser_get_bridge_info") {
          return {
            url: "http://127.0.0.1:45123",
            token: "tok-1234567890abcdef",
            bridgeId: "b-1",
            profileDir: "/tmp/p",
            electronVersion: "45.8.2",
            chromiumVersion: "156.0.8078.159",
          };
        }
        if (cmd === "ego_browser_freeze_for_overlay") {
          return {
            ok: true,
            dataUrl: "data:image/jpeg;base64,QUFBQQ==",
            width: 400,
            height: 600,
            seq: Number(args?.seq ?? 1),
          };
        }
        return true;
      }),
      listen: vi.fn(() => () => undefined),
    };
    globalThis.fetch = vi.fn(async () => makeJsonResponse(makeDirectStatus()));

    const first = render(<EgoBrowserWorkspace variant="docked" active={true} />);
    await screen.findByTestId("ego-browser-direct-slot");

    const menu = document.createElement("div");
    menu.setAttribute("role", "menu");
    await act(async () => {
      document.body.appendChild(menu);
    });
    await waitFor(() => {
      expect(invokeCalls.some((c) => c.cmd === "ego_browser_freeze_for_overlay")).toBe(true);
    });
    const firstFreezeSeq = Number(
      invokeCalls.filter((c) => c.cmd === "ego_browser_freeze_for_overlay").at(-1)?.args?.seq ?? 0,
    );

    // Unmount while menu overlay is still open, then remove menu and remount
    first.unmount();
    menu.remove();
    invokeCalls.length = 0;

    render(<EgoBrowserWorkspace variant="docked" active={true} />);
    await screen.findByTestId("ego-browser-direct-slot");
    await waitFor(() => {
      const restores = invokeCalls.filter((c) => c.cmd === "ego_browser_restore_from_overlay");
      expect(restores.length).toBeGreaterThan(0);
      const restoreSeq = Number(restores[0]!.args?.seq ?? 0);
      expect(restoreSeq).toBeGreaterThan(firstFreezeSeq);
    });
  });

  it("ignores CSS-hidden overlay elements (display:none) when computing overlay freeze", async () => {
    const invokeCalls: Array<{ cmd: string; args?: Record<string, unknown> }> = [];
    (window as unknown as Record<string, unknown>).gsDesktop = {
      runtime: "electron",
      platform: "darwin",
      invoke: vi.fn(async (cmd: string, args?: Record<string, unknown>) => {
        invokeCalls.push({ cmd, args });
        if (cmd === "ego_browser_get_bridge_info") {
          return {
            url: "http://127.0.0.1:45123",
            token: "tok-1234567890abcdef",
            bridgeId: "b-1",
            profileDir: "/tmp/p",
            electronVersion: "45.8.2",
            chromiumVersion: "156.0.8078.159",
          };
        }
        return true;
      }),
      listen: vi.fn(() => () => undefined),
    };
    globalThis.fetch = vi.fn(async () => makeJsonResponse(makeDirectStatus()));

    render(<EgoBrowserWorkspace variant="docked" active={true} />);
    await screen.findByTestId("ego-browser-direct-slot");
    invokeCalls.length = 0;

    const hiddenDialog = document.createElement("div");
    hiddenDialog.setAttribute("role", "dialog");
    hiddenDialog.style.display = "none";
    await act(async () => {
      document.body.appendChild(hiddenDialog);
      await Promise.resolve();
    });
    expect(invokeCalls.some((c) => c.cmd === "ego_browser_freeze_for_overlay")).toBe(false);
    hiddenDialog.remove();
  });
});

import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  BUILTIN_STUDIO_PLUGIN_MANIFESTS,
  EGO_BROWSER_PLUGIN_ID,
  type EgoBrowserStatusResponse,
  type StudioPluginRecord,
} from "@gamestudio/protocol";
import { EgoBrowserWorkspace } from "../src/components/EgoBrowserWorkspace";
import { PluginStoreSection } from "../src/components/PluginStoreSection";

function makeJsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function makeStatus(
  overrides: Partial<EgoBrowserStatusResponse> = {},
): EgoBrowserStatusResponse {
  return {
    pluginId: EGO_BROWSER_PLUGIN_ID,
    pluginInstalled: true,
    pluginEnabled: true,
    mode: "embedded_kernel",
    running: false,
    status: "stopped",
    error: null,
    cdpWsUrl: null,
    serverName: null,
    profileDir: "/Volumes/FData/MacStorage/GameStudioData/plugins/ego-browser/profiles/embedded",
    activeTabId: null,
    tabs: [],
    viewport: {
      width: 1280,
      height: 800,
      deviceScaleFactor: 1,
      preset: "desktop",
    },
    screencastActive: false,
    connectedClients: 0,
    consoleCount: 0,
    detection: {
      installed: true,
      kernelKind: "ego_lite",
      executablePath: "/Applications/ego lite.app/Contents/MacOS/ego lite",
      cliPath: "/Users/test/.local/bin/ego-browser",
      version: "0.6.5.30",
      chromiumVersion: "158.0.8127.89",
      localDesktopRunning: true,
      note: "已探测到本机 Ego Lite（桌面版运行中）",
    },
    mcp: {
      enabled: true,
      autoMountWorkerMcp: true,
      serverName: "gs-ego-browser",
      httpEndpointPath: "/api/plugins/ego-browser/mcp",
      toolCount: 12,
      tools: [
        { name: "ego_browser_status", description: "status" },
        { name: "ego_browser_navigate", description: "navigate" },
        { name: "ego_browser_snapshot", description: "snapshot" },
      ],
    },
    ...overrides,
  };
}

describe("Ego Light 内嵌浏览器插件前端 UI (TDD)", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it("displays gs.ego-browser in PluginStoreSection with declarative settings", async () => {
    const user = userEvent.setup();
    const records: StudioPluginRecord[] = BUILTIN_STUDIO_PLUGIN_MANIFESTS.map(
      (manifest) => ({
        manifest,
        installed: true,
        enabled: true,
        status: "active",
        config:
          manifest.id === EGO_BROWSER_PLUGIN_ID
            ? { mode: "embedded_kernel", autoMountWorkerMcp: true }
            : {},
        installedAt: 1,
        updatedAt: 1,
      }),
    );

    render(
      <PluginStoreSection
        plugins={records}
        canManage={true}
        onPluginsChange={() => {}}
      />,
    );

    const card = screen.getByTestId(`plugin-store-item-${EGO_BROWSER_PLUGIN_ID}`);
    expect(card).toHaveTextContent("Ego Light 内嵌浏览器");
    expect(card).toHaveTextContent("CDP");
    expect(card).toHaveTextContent("MCP");

    await user.click(
      screen.getByTestId(`plugin-store-config-toggle-${EGO_BROWSER_PLUGIN_ID}`),
    );
    expect(
      screen.getByTestId(
        `plugin-store-config-field-${EGO_BROWSER_PLUGIN_ID}-executablePath`,
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByTestId(
        `plugin-store-config-field-${EGO_BROWSER_PLUGIN_ID}-autoMountWorkerMcp`,
      ),
    ).toBeInTheDocument();
  });

  it("renders launch card, boots embedded kernel, navigates, snapshots @ref and executes CDP", async () => {
    const user = userEvent.setup();
    let currentStatus = makeStatus();

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = (init?.method ?? "GET").toUpperCase();

      if (url.includes("/api/plugins/ego-browser/status")) {
        return makeJsonResponse(currentStatus);
      }
      if (url.includes("/api/plugins/ego-browser/launch") && method === "POST") {
        currentStatus = makeStatus({
          running: true,
          status: "running",
          activeTabId: "tab-1",
          tabs: [
            {
              id: "tab-1",
              title: "GameStudio Demo",
              url: "https://example.com",
              active: true,
              loading: false,
              canGoBack: false,
              canGoForward: false,
            },
          ],
        });
        return makeJsonResponse(currentStatus);
      }
      if (url.includes("/api/plugins/ego-browser/navigate") && method === "POST") {
        const body = JSON.parse(String(init?.body ?? "{}")) as { url: string };
        currentStatus = makeStatus({
          running: true,
          status: "running",
          activeTabId: "tab-1",
          tabs: [
            {
              id: "tab-1",
              title: "Local Game",
              url: body.url,
              active: true,
              loading: false,
              canGoBack: true,
              canGoForward: false,
            },
          ],
        });
        return makeJsonResponse(currentStatus);
      }
      if (url.includes("/api/plugins/ego-browser/snapshot") && method === "POST") {
        return makeJsonResponse({
          tabId: "tab-1",
          url: "http://127.0.0.1:5173",
          title: "Local Game",
          capturedAt: Date.now(),
          text: '[@e1] button "Start Play"',
          nodes: [
            {
              ref: "@e1",
              role: "button",
              name: "Start Play",
              backendDOMNodeId: 101,
              interactive: true,
            },
          ],
        });
      }
      if (url.includes("/api/plugins/ego-browser/cdp") && method === "POST") {
        return makeJsonResponse({
          tabId: "tab-1",
          method: "Runtime.evaluate",
          result: { result: { type: "string", value: "Local Game" } },
        });
      }
      if (url.includes("/api/plugins/ego-browser/console")) {
        return makeJsonResponse({ entries: [] });
      }
      return makeJsonResponse({});
    });
    globalThis.fetch = fetchMock as typeof fetch;

    render(<EgoBrowserWorkspace variant="docked" />);

    // 1. Shows launch card with detected Ego Lite version
    const launchCard = await screen.findByTestId("ego-browser-launch-card");
    expect(launchCard).toHaveTextContent("Ego Lite 0.6.5.30");
    expect(launchCard).toHaveTextContent("158.0.8127.89");

    // 2. Click launch -> enters interactive canvas state
    await user.click(screen.getByTestId("ego-browser-launch-btn"));
    await waitFor(() => {
      expect(screen.getByTestId("ego-browser-canvas")).toBeInTheDocument();
    });

    // 3. Navigate via omnibox
    const urlInput = screen.getByTestId("ego-browser-url-input");
    await user.clear(urlInput);
    await user.type(urlInput, "http://127.0.0.1:5173");
    await user.click(screen.getByTestId("ego-browser-go-btn"));
    await waitFor(() => {
      expect(screen.getByTestId("ego-browser-tab-tab-1")).toHaveTextContent(
        "Local Game",
      );
    });

    // 4. Capture semantic snapshot -> opens devtools snapshot tab with @e1
    await user.click(screen.getByTestId("ego-browser-snapshot-btn"));
    await waitFor(() => {
      expect(screen.getByTestId("ego-browser-devtools-panel")).toHaveTextContent(
        "@e1",
      );
      expect(screen.getByTestId("ego-browser-devtools-panel")).toHaveTextContent(
        "Start Play",
      );
    });

    // 5. Switch to CDP & MCP tab and run a CDP command
    await user.click(screen.getByTestId("ego-devtools-tab-cdp"));
    await user.click(screen.getByTestId("ego-cdp-run-btn"));
    await waitFor(() => {
      expect(screen.getByTestId("ego-cdp-output")).toHaveTextContent(
        "Local Game",
      );
    });
  });

  it("shows plugin disabled prompt when gs.ego-browser is disabled", async () => {
    const onOpenStore = vi.fn();
    globalThis.fetch = vi.fn(async () =>
      makeJsonResponse(makeStatus({ pluginEnabled: false })),
    ) as typeof fetch;

    render(
      <EgoBrowserWorkspace variant="docked" onOpenPluginStore={onOpenStore} />,
    );

    const card = await screen.findByTestId("ego-browser-plugin-disabled");
    expect(card).toHaveTextContent(EGO_BROWSER_PLUGIN_ID);
    await userEvent.click(screen.getByTestId("ego-browser-open-plugin-store"));
    expect(onOpenStore).toHaveBeenCalledTimes(1);
  });
});

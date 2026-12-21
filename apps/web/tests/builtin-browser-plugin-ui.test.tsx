import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  BUILTIN_BROWSER_API_PREFIX,
  BUILTIN_BROWSER_PLUGIN_ID,
  BUILTIN_BROWSER_USER_SPACE_ID,
  StudioPluginManifestSchema,
  type BuiltinBrowserStatusResponse,
  type StudioPluginRecord,
} from "@gamestudio/protocol";
import { PluginStoreSection } from "../src/components/PluginStoreSection";
import {
  clearPluginUtilityBadges,
  defaultStudioToolPluginRegistry,
  resolveActiveToolPlugins,
  usePluginUtilityBadges,
} from "../src/lib/plugins";
import { BrowserWorkspace } from "../src/lib/plugins/browser/BrowserWorkspace";

function makeJsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function makeBrowserPluginRecord(
  overrides: Partial<StudioPluginRecord> = {},
): StudioPluginRecord {
  const manifest = StudioPluginManifestSchema.parse({
    id: BUILTIN_BROWSER_PLUGIN_ID,
    name: "内置浏览器",
    description:
      "插件自带独立隔离 Chromium 内核（Chrome for Testing / Electron 原生直渲），不依赖也不影响本机已安装浏览器。",
    version: "3.0.0",
    author: "GameStudio",
    icon: "globe",
    kind: "tool",
    source: "local",
    engineTypes: [],
    capabilities: [
      "embedded_browser",
      "managed_isolated_runtime",
      "cdp_screencast",
      "mcp_browser_tools",
      "dom_snapshot",
    ],
    tags: ["内置浏览器", "独立内核", "CDP", "AI 空间"],
    priority: 220,
    defaultInstalled: true,
    defaultEnabled: true,
    removable: true,
    previewSubdirs: [],
    contributes: {
      sidebarNav: false,
      rightDockPanel: true,
      rightDockUtility: {
        id: "browser",
        label: "内置浏览器",
        icon: "globe",
        priority: 220,
        paneKind: "browser",
        keepAlive: true,
      },
      linkHandler: {
        schemes: ["http", "https"],
        priority: 220,
        surfaces: ["chat", "report", "wiki", "composer"],
      },
      previewToolbarAction: true,
      wsChannels: ["stream"],
      mcpServerName: "gs-browser",
      managedRuntime: true,
    },
    settingsSchema: [
      {
        key: "runtimeMirror",
        label: "独立内核下载源",
        type: "select",
        defaultValue: "auto",
        options: [
          { value: "auto", label: "自动镜像" },
          { value: "npmmirror", label: "国内镜像" },
          { value: "official", label: "官方源" },
          { value: "custom", label: "自定义" },
        ],
      },
      {
        key: "customMirrorUrl",
        label: "自定义镜像地址",
        type: "string",
        placeholder: "https://example.com/cft",
      },
      {
        key: "autoProvisionOnLaunch",
        label: "首次启动自动准备独立内核",
        type: "boolean",
        defaultValue: true,
      },
      {
        key: "defaultUrl",
        label: "默认起始页 URL",
        type: "string",
        defaultValue: "about:blank",
      },
      {
        key: "autoMountWorkerMcp",
        label: "自动为 AI Worker 提供浏览器工具",
        type: "boolean",
        defaultValue: true,
      },
      {
        key: "defaultViewport",
        label: "默认视口规格",
        type: "select",
        defaultValue: "desktop",
        options: [
          { value: "desktop", label: "桌面宽屏 (1280×800)" },
          { value: "tablet", label: "平板 (768×1024)" },
          { value: "mobile", label: "手机 (390×844)" },
        ],
      },
    ],
  });
  return {
    manifest,
    installed: false,
    enabled: false,
    status: "not_installed",
    config: {
      runtimeMirror: "auto",
      autoProvisionOnLaunch: true,
      autoMountWorkerMcp: true,
    },
    installedAt: null,
    updatedAt: 1,
    ...overrides,
  };
}

function makeStatus(
  overrides: Partial<BuiltinBrowserStatusResponse> = {},
): BuiltinBrowserStatusResponse {
  return {
    pluginId: BUILTIN_BROWSER_PLUGIN_ID,
    pluginInstalled: true,
    pluginEnabled: true,
    running: false,
    status: "stopped",
    error: null,
    instanceId: null,
    cdpWsUrl: null,
    profileDir: "/Volumes/FData/MacStorage/GameStudioData/plugins/gs.browser/profiles/default",
    profileSizeBytes: 4096,
    mode: "headless",
    runtime: {
      status: "not_installed",
      ready: false,
      engine: "chrome",
      managedDir: "/Volumes/FData/MacStorage/GameStudioData/plugins/gs.browser/runtime",
      executablePath: null,
      version: null,
      platform: "mac-arm64",
      channel: "Stable",
      source: null,
      progressPercent: 0,
      downloadedBytes: 0,
      totalBytes: null,
      error: null,
      isolationNote: "完全隔离的独立浏览器实例，不依赖也不影响本机已安装浏览器。",
    },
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
    mcp: {
      enabled: true,
      autoMountWorkerMcp: true,
      serverName: "gs-browser",
      httpEndpointPath: `${BUILTIN_BROWSER_API_PREFIX}/mcp`,
      toolCount: 16,
      tools: [
        { name: "browser_status", description: "status" },
        { name: "browser_navigate", description: "navigate" },
        { name: "browser_snapshot", description: "snapshot" },
      ],
    },
    ...overrides,
  };
}

describe("内置浏览器插件前端极简 UI 与 gs.browser 命名 (TDD)", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it("shows gs.browser as default-enabled local plugin with custom settings panel in PluginStoreSection", async () => {
    const user = userEvent.setup();
    const record = makeBrowserPluginRecord({
      installed: true,
      enabled: true,
      status: "active",
    });

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = (init?.method ?? "GET").toUpperCase();
      if (url.includes(`${BUILTIN_BROWSER_API_PREFIX}/status`)) {
        return makeJsonResponse(
          makeStatus({
            running: true,
            status: "running",
            mode: "headless",
            runtime: {
              ...makeStatus().runtime,
              status: "ready",
              ready: true,
              version: "159.0.8154.112",
            },
          }),
        );
      }
      if (url.includes(`${BUILTIN_BROWSER_API_PREFIX}/login-window/open`) && method === "POST") {
        return makeJsonResponse(
          makeStatus({
            running: true,
            status: "running",
            mode: "headed",
            runtime: { ...makeStatus().runtime, status: "ready", ready: true, version: "159.0.8154.112" },
          }),
        );
      }
      if (url.includes(`${BUILTIN_BROWSER_API_PREFIX}/login-window/close`) && method === "POST") {
        return makeJsonResponse(
          makeStatus({
            running: true,
            status: "running",
            mode: "headless",
            runtime: { ...makeStatus().runtime, status: "ready", ready: true, version: "159.0.8154.112" },
          }),
        );
      }
      if (url.includes(`${BUILTIN_BROWSER_API_PREFIX}/storage/export`) && method === "POST") {
        return makeJsonResponse({
          ok: true,
          exportedAt: Date.now(),
          cookieCount: 1,
          originCount: 0,
          warning: "含敏感登录态",
          storageState: { cookies: [{ name: "a", value: "b", domain: "example.com", path: "/" }], origins: [] },
        });
      }
      if (url.includes(`${BUILTIN_BROWSER_API_PREFIX}/storage/import`) && method === "POST") {
        return makeJsonResponse({
          ok: true,
          importedCookies: 1,
          importedOrigins: 0,
          skippedCookies: 0,
          warnings: [],
        });
      }
      if (url.includes(`${BUILTIN_BROWSER_API_PREFIX}/profile/reset`) && method === "POST") {
        return makeJsonResponse({
          ok: true,
          profileDir: "/tmp/browser/profiles/default",
          status: makeStatus({ runtime: { ...makeStatus().runtime, status: "ready", ready: true } }),
        });
      }
      if (url.includes(`${BUILTIN_BROWSER_API_PREFIX}/console`)) {
        return makeJsonResponse({ entries: [] });
      }
      return makeJsonResponse({});
    }) as typeof fetch;

    const origCreateObjectUrl = URL.createObjectURL;
    const origRevokeObjectUrl = URL.revokeObjectURL;
    URL.createObjectURL = vi.fn(() => "blob:mock-export");
    URL.revokeObjectURL = vi.fn();

    try {
      render(
        <PluginStoreSection
          plugins={[record]}
          canManage={true}
          onPluginsChange={() => {}}
        />,
      );

      const card = screen.getByTestId(`plugin-store-item-${BUILTIN_BROWSER_PLUGIN_ID}`);
      expect(card).toHaveTextContent("内置浏览器");
      expect(card).toHaveTextContent("本地");
      expect(card).toHaveTextContent("已启用");
      expect(card.textContent?.toLowerCase()).not.toContain("ego");

      await user.click(
        screen.getByTestId(`plugin-store-config-toggle-${BUILTIN_BROWSER_PLUGIN_ID}`),
      );
      expect(
        screen.getByTestId(`plugin-store-config-field-${BUILTIN_BROWSER_PLUGIN_ID}-runtimeMirror`),
      ).toBeInTheDocument();
      expect(
        screen.getByTestId(`plugin-store-config-field-${BUILTIN_BROWSER_PLUGIN_ID}-autoProvisionOnLaunch`),
      ).toBeInTheDocument();

      expect(await screen.findByTestId("browser-settings-panel")).toBeInTheDocument();
      expect(await screen.findByText(/Chrome for Testing 159\.0\.8154\.112/)).toBeInTheDocument();

      await user.click(screen.getByTestId("browser-settings-open-login-window"));
      await waitFor(() => {
        expect(screen.getByTestId("browser-settings-notice")).toHaveTextContent("可见登录窗口");
      });

      await user.click(screen.getByTestId("browser-settings-return-headless"));
      await waitFor(() => {
        expect(screen.getByTestId("browser-settings-notice")).toHaveTextContent("后台无头运行");
      });

      await user.click(screen.getByTestId("browser-settings-export-storage"));
      await waitFor(() => {
        expect(screen.getByTestId("browser-settings-notice")).toHaveTextContent("已导出 1 条 Cookie");
      });

      const fileInput = screen.getByTestId("browser-settings-import-file-input") as HTMLInputElement;
      const validFile = new File(
        [JSON.stringify({ cookies: [{ name: "c", value: "v", domain: "example.com" }], origins: [] })],
        "storageState.json",
        { type: "application/json" },
      );
      await user.upload(fileInput, validFile);
      await waitFor(() => {
        expect(screen.getByTestId("browser-settings-notice")).toHaveTextContent("已导入 1 条 Cookie");
      });

      const badFile = new File(["{not json"], "bad.json", { type: "application/json" });
      await user.upload(fileInput, badFile);
      await waitFor(() => {
        expect(screen.getByTestId("browser-settings-error")).toHaveTextContent("导入失败");
      });

      await user.click(screen.getByTestId("browser-settings-reset-profile"));
      await user.click(screen.getByTestId("browser-settings-reset-profile-confirm"));
      await waitFor(() => {
        expect(screen.getByTestId("browser-settings-notice")).toHaveTextContent("已清空插件独立 Profile");
      });
    } finally {
      URL.createObjectURL = origCreateObjectUrl;
      URL.revokeObjectURL = origRevokeObjectUrl;
    }
  });

  it("exposes tool plugin UI slots only when installed and enabled via StudioToolPluginRegistry", () => {
    const uninstalled = makeBrowserPluginRecord({ installed: false, enabled: false, status: "not_installed" });
    expect(resolveActiveToolPlugins(defaultStudioToolPluginRegistry, [uninstalled])).toHaveLength(0);

    const disabled = makeBrowserPluginRecord({ installed: true, enabled: false, status: "disabled" });
    expect(resolveActiveToolPlugins(defaultStudioToolPluginRegistry, [disabled])).toHaveLength(0);

    const active = makeBrowserPluginRecord({ installed: true, enabled: true, status: "active" });
    const resolved = resolveActiveToolPlugins(defaultStudioToolPluginRegistry, [active]);
    expect(resolved).toHaveLength(1);
    expect(resolved[0]?.plugin.id).toBe(BUILTIN_BROWSER_PLUGIN_ID);
    expect(resolved[0]?.plugin.sidebarNav).toBeUndefined();
    expect(resolved[0]?.plugin.rightDockPanel).toBeDefined();
    expect(resolved[0]?.plugin.rightDockUtility?.paneKind).toBe("browser");
    expect(resolved[0]?.plugin.linkHandler?.schemes).toEqual(["http", "https"]);
    expect(resolved[0]?.plugin.settingsPanel).toBeDefined();
    expect(resolved[0]?.plugin.previewToolbarAction).toBeDefined();
  });

  it("renders minimal single toolbar, hides redundant bars at 1 tab/1 space, shows tabs bar at 2+ tabs, handles overflow menu actions & Enter navigation with zero ego strings", async () => {
    const user = userEvent.setup();
    const onOpenPluginStore = vi.fn();
    let currentStatus = makeStatus();
    const calledUrls: string[] = [];

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = (init?.method ?? "GET").toUpperCase();
      calledUrls.push(`${method} ${url}`);

      if (url.includes(`${BUILTIN_BROWSER_API_PREFIX}/status`)) {
        return makeJsonResponse(currentStatus);
      }
      if (url.includes(`${BUILTIN_BROWSER_API_PREFIX}/launch`) && method === "POST") {
        currentStatus = makeStatus({
          runtime: {
            ...currentStatus.runtime,
            status: "ready",
            ready: true,
            engine: "chrome",
            version: "159.0.8154.112",
          },
          running: true,
          status: "running",
          mode: "headless",
          instanceId: "iso-1",
          activeTabId: "tab-1",
          tabs: [
            {
              id: "tab-1",
              title: "Isolated Demo",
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
      if (url.includes(`${BUILTIN_BROWSER_API_PREFIX}/navigate`) && method === "POST") {
        const body = JSON.parse(String(init?.body ?? "{}")) as { url: string };
        currentStatus = {
          ...currentStatus,
          tabs: currentStatus.tabs.map((t) =>
            t.active ? { ...t, url: body.url, title: "Navigated" } : t,
          ),
        };
        return makeJsonResponse(currentStatus);
      }
      if (url.includes(`${BUILTIN_BROWSER_API_PREFIX}/tabs`) && method === "POST") {
        currentStatus = {
          ...currentStatus,
          activeTabId: "tab-2",
          tabs: [
            { ...currentStatus.tabs[0]!, active: false },
            {
              id: "tab-2",
              title: "Second Tab",
              url: "https://second.example.com",
              active: true,
              loading: false,
              canGoBack: false,
              canGoForward: false,
            },
          ],
        };
        return makeJsonResponse(currentStatus);
      }
      if (url.includes(`${BUILTIN_BROWSER_API_PREFIX}/viewport`) && method === "POST") {
        const body = JSON.parse(String(init?.body ?? "{}")) as {
          width: number;
          height: number;
          preset: "desktop" | "tablet" | "mobile";
        };
        currentStatus = {
          ...currentStatus,
          viewport: { ...currentStatus.viewport, ...body },
        };
        return makeJsonResponse(currentStatus);
      }
      if (url.includes(`${BUILTIN_BROWSER_API_PREFIX}/login-window/open`) && method === "POST") {
        currentStatus = { ...currentStatus, mode: "headed", running: true, status: "running" };
        return makeJsonResponse(currentStatus);
      }
      if (url.includes(`${BUILTIN_BROWSER_API_PREFIX}/login-window/close`) && method === "POST") {
        currentStatus = { ...currentStatus, mode: "headless", running: true, status: "running" };
        return makeJsonResponse(currentStatus);
      }
      if (url.includes(`${BUILTIN_BROWSER_API_PREFIX}/snapshot`) && method === "POST") {
        return makeJsonResponse({
          tabId: "tab-2",
          url: "https://second.example.com",
          title: "Second Tab",
          capturedAt: Date.now(),
          text: "@e1 button 开始游戏",
          nodes: [{ ref: "@e1", role: "button", name: "开始游戏", interactive: true }],
        });
      }
      if (url.includes(`${BUILTIN_BROWSER_API_PREFIX}/stop`) && method === "POST") {
        currentStatus = makeStatus({
          runtime: { ...currentStatus.runtime, status: "ready", ready: true },
          running: false,
          status: "stopped",
        });
        return makeJsonResponse(currentStatus);
      }
      if (url.includes(`${BUILTIN_BROWSER_API_PREFIX}/profile/reset`) && method === "POST") {
        currentStatus = makeStatus({
          runtime: { ...currentStatus.runtime, status: "ready", ready: true },
          running: false,
          status: "stopped",
        });
        return makeJsonResponse({
          ok: true,
          profileDir: currentStatus.profileDir,
          status: currentStatus,
        });
      }
      if (url.includes(`${BUILTIN_BROWSER_API_PREFIX}/console`)) {
        return makeJsonResponse({ entries: [] });
      }
      return makeJsonResponse({});
    }) as typeof fetch;

    const { container } = render(
      <BrowserWorkspace variant="docked" onOpenPluginStore={onOpenPluginStore} />,
    );

    await waitFor(() => {
      expect(screen.getByTestId("browser-canvas")).toBeInTheDocument();
    });

    // Single minimal toolbar; no redundant bars, status pill, Go button, or expand/close buttons
    expect(screen.getByTestId("browser-toolbar")).toBeInTheDocument();
    expect(screen.queryByTestId("browser-status-indicator")).toBeNull();
    expect(screen.queryByTestId("browser-space-bar")).toBeNull();
    expect(screen.queryByTestId("browser-tabs-bar")).toBeNull();
    expect(screen.queryByTestId("ego-browser-status-pill")).toBeNull();
    expect(screen.queryByTestId("ego-browser-go-btn")).toBeNull();
    expect(screen.queryByTestId("ego-browser-expand-toggle")).toBeNull();
    expect(screen.queryByTestId("ego-browser-close-btn")).toBeNull();
    expect(container.textContent?.toLowerCase()).not.toContain("ego");

    // Enter submits omnibox navigation
    const urlInput = screen.getByTestId("browser-url-input");
    await user.click(urlInput);
    await user.clear(urlInput);
    await user.type(urlInput, "https://docs.example.com/hello{Enter}");
    await waitFor(() => {
      expect(calledUrls.some((u) => u.includes("POST") && u.includes("/navigate"))).toBe(true);
    });

    // Creating a second tab reveals the flat conditional tabs bar
    await user.click(screen.getByTestId("browser-new-tab-btn"));
    expect(await screen.findByTestId("browser-tabs-bar")).toBeInTheDocument();
    expect(screen.getByTestId("browser-tab-tab-2")).toBeInTheDocument();

    // Overflow menu is mounted in document.body portal with role="menu" and data-gs-overlay="true"
    await user.click(screen.getByTestId("browser-more-menu-btn"));
    const menu = await screen.findByTestId("browser-more-menu");
    expect(menu).toHaveAttribute("role", "menu");
    expect(menu).toHaveAttribute("data-gs-overlay", "true");
    expect(document.body.contains(menu)).toBe(true);
    expect(container.contains(menu)).toBe(false);

    // Escape closes overflow menu
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByTestId("browser-more-menu")).toBeNull();

    // Viewport switch via overflow menu
    await user.click(screen.getByTestId("browser-more-menu-btn"));
    await user.click(await screen.findByTestId("browser-viewport-tablet"));
    await waitFor(() => {
      expect(calledUrls.some((u) => u.includes("POST") && u.includes("/viewport"))).toBe(true);
    });

    // Login window toggle via overflow menu
    await user.click(screen.getByTestId("browser-more-menu-btn"));
    await user.click(await screen.findByTestId("browser-menu-login-window"));
    await waitFor(() => {
      expect(screen.getByTestId("browser-headed-banner")).toBeInTheDocument();
      expect(screen.getByTestId("browser-status-indicator")).toHaveTextContent("独立窗口");
    });
    await user.click(screen.getByTestId("browser-return-headless-btn"));
    await waitFor(() => {
      expect(screen.queryByTestId("browser-headed-banner")).toBeNull();
    });

    // Settings entry in overflow menu triggers onOpenPluginStore
    await user.click(screen.getByTestId("browser-more-menu-btn"));
    await user.click(await screen.findByTestId("browser-menu-settings"));
    expect(onOpenPluginStore).toHaveBeenCalledTimes(1);

    // Debug drawer via overflow menu -> CLI & CDP label, snapshot & profile reset
    await user.click(screen.getByTestId("browser-more-menu-btn"));
    await user.click(await screen.findByTestId("browser-menu-debug-drawer"));
    expect(await screen.findByTestId("browser-devtools-panel")).toBeInTheDocument();
    expect(screen.getByTestId("browser-devtools-tab-cdp")).toHaveTextContent("CLI & CDP");

    await user.click(screen.getByTestId("browser-devtools-tab-snapshot"));
    await user.click(screen.getByTestId("browser-snapshot-refresh-btn"));
    await waitFor(() => {
      expect(screen.getByText("开始游戏")).toBeInTheDocument();
    });

    await user.click(screen.getByTestId("browser-devtools-tab-instance"));
    await user.click(screen.getByTestId("browser-profile-reset-btn"));
    await waitFor(() => {
      expect(calledUrls.some((u) => u.includes("/profile/reset"))).toBe(true);
    });

    // Outside click closes menu cleanly
    await user.click(screen.getByTestId("browser-more-menu-btn"));
    expect(await screen.findByTestId("browser-more-menu")).toBeInTheDocument();
    fireEvent.mouseDown(document.body);
    expect(screen.queryByTestId("browser-more-menu")).toBeNull();
  });

  it("renders Space bar when spaces.length > 1, gates canvas input in read-only watch, handles handoff/takeover/handback UX, and syncs utility rail badge", async () => {
    clearPluginUtilityBadges();
    const sentWsMessages: Array<Record<string, unknown>> = [];
    const originalWs = globalThis.WebSocket;
    class MockWs {
      static OPEN = 1;
      readyState = 1;
      onopen: (() => void) | null = null;
      onclose: (() => void) | null = null;
      onerror: (() => void) | null = null;
      onmessage: ((ev: { data: string }) => void) | null = null;
      constructor() {
        setTimeout(() => this.onopen?.(), 0);
      }
      send(raw: string) {
        sentWsMessages.push(JSON.parse(raw) as Record<string, unknown>);
      }
      close() {
        this.readyState = 3;
        this.onclose?.();
      }
    }
    vi.stubGlobal("WebSocket", MockWs as unknown as typeof WebSocket);

    const userTab = {
      id: "tab-user-1",
      title: "User Page A",
      url: "https://user-a.example.com",
      active: true,
      loading: false,
      canGoBack: false,
      canGoForward: false,
    };
    const agentRunTab = {
      id: "tab-agent-run",
      title: "Agent Task B",
      url: "https://agent-b.example.com",
      active: true,
      loading: false,
      canGoBack: false,
      canGoForward: false,
    };
    const agentHandoffTab = {
      id: "tab-agent-handoff",
      title: "Login Gate",
      url: "https://login.example.com",
      active: true,
      loading: false,
      canGoBack: false,
      canGoForward: false,
    };

    const makeMultiSpaceStatus = (
      watchedSpaceId: string,
      handoffOverrides: {
        ownership?: "agent" | "agentDelegatedToUser";
        status?: "active" | "handoff_pending" | "finished";
        userTakeoverActive?: boolean;
        handoffReason?: string | null;
      } = {},
    ): BuiltinBrowserStatusResponse => {
      const handoffOwnership = handoffOverrides.ownership ?? "agentDelegatedToUser";
      const handoffStatus = handoffOverrides.status ?? "handoff_pending";
      const handoffTakeover = handoffOverrides.userTakeoverActive ?? false;
      const handoffReason =
        handoffOverrides.handoffReason !== undefined
          ? handoffOverrides.handoffReason
          : "需要完成登录验证";
      const spaces = [
        {
          id: BUILTIN_BROWSER_USER_SPACE_ID,
          name: "我的空间",
          kind: "user" as const,
          ownership: "user" as const,
          status: "active" as const,
          isolated: false,
          browserContextId: null,
          activeTabId: userTab.id,
          tabs: [userTab],
          handoffReason: null,
          userTakeoverActive: false,
          createdAt: 1,
          updatedAt: 1,
        },
        {
          id: "space-agent-run",
          name: "AI 调研",
          kind: "agent" as const,
          ownership: "agent" as const,
          status: "active" as const,
          isolated: false,
          browserContextId: null,
          activeTabId: agentRunTab.id,
          tabs: [agentRunTab],
          handoffReason: null,
          userTakeoverActive: false,
          createdAt: 2,
          updatedAt: 2,
        },
        {
          id: "space-agent-login",
          name: "AI 登录",
          kind: "agent" as const,
          ownership: handoffOwnership,
          status: handoffStatus,
          isolated: false,
          browserContextId: null,
          activeTabId: agentHandoffTab.id,
          tabs: [agentHandoffTab],
          handoffReason,
          userTakeoverActive: handoffTakeover,
          createdAt: 3,
          updatedAt: 3,
        },
        {
          id: "space-agent-done",
          name: "已结束任务",
          kind: "agent" as const,
          ownership: "agent" as const,
          status: "finished" as const,
          isolated: false,
          browserContextId: null,
          activeTabId: null,
          tabs: [],
          handoffReason: null,
          userTakeoverActive: false,
          createdAt: 4,
          updatedAt: 4,
        },
      ];
      const watched = spaces.find((s) => s.id === watchedSpaceId) ?? spaces[0]!;
      const pendingHandoffCount = spaces.filter(
        (s) =>
          s.kind === "agent" &&
          s.status === "handoff_pending" &&
          s.ownership === "agentDelegatedToUser",
      ).length;
      return makeStatus({
        running: true,
        status: "running",
        runtime: { ...makeStatus().runtime, status: "ready", ready: true },
        activeTabId: watched.activeTabId,
        tabs: watched.tabs,
        spaces,
        watchedSpaceId: watched.id,
        pendingHandoffCount,
      });
    };

    let currentStatus = makeMultiSpaceStatus(BUILTIN_BROWSER_USER_SPACE_ID);
    const calls: string[] = [];

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = (init?.method ?? "GET").toUpperCase();
      calls.push(`${method} ${url}`);

      if (url.includes(`${BUILTIN_BROWSER_API_PREFIX}/status`)) {
        return makeJsonResponse(currentStatus);
      }
      if (url.includes("/spaces/space-agent-run/watch") && method === "POST") {
        currentStatus = makeMultiSpaceStatus("space-agent-run");
        return makeJsonResponse(currentStatus);
      }
      if (url.includes("/spaces/space-agent-login/takeover") && method === "POST") {
        currentStatus = makeMultiSpaceStatus("space-agent-login", {
          ownership: "agentDelegatedToUser",
          status: "active",
          userTakeoverActive: true,
        });
        return makeJsonResponse(currentStatus);
      }
      if (url.includes("/spaces/space-agent-login/handback") && method === "POST") {
        currentStatus = makeMultiSpaceStatus("space-agent-login", {
          ownership: "agent",
          status: "active",
          userTakeoverActive: false,
          handoffReason: null,
        });
        return makeJsonResponse(currentStatus);
      }
      if (url.includes("/login-window/open") && method === "POST") {
        currentStatus = { ...currentStatus, mode: "headed" };
        return makeJsonResponse(currentStatus);
      }
      return makeJsonResponse(currentStatus);
    }) as typeof fetch;

    function BadgeProbe() {
      const badges = usePluginUtilityBadges();
      const b = badges[BUILTIN_BROWSER_PLUGIN_ID];
      return <div data-testid="badge-probe">{b ? String(b.count) : "0"}</div>;
    }

    const user = userEvent.setup();
    render(
      <>
        <BadgeProbe />
        <BrowserWorkspace variant="docked" />
      </>,
    );

    try {
      await waitFor(() => {
        expect(screen.getByTestId("browser-space-bar")).toBeInTheDocument();
      });
      expect(screen.getByTestId("browser-space-pill-space-user")).toHaveTextContent("我的空间");
      expect(screen.getByTestId("browser-space-pill-space-agent-run")).toHaveTextContent("AI 运行中");
      expect(screen.getByTestId("browser-space-pill-space-agent-login")).toHaveTextContent("待接管");
      expect(screen.getByTestId("browser-space-pill-space-agent-done")).toHaveTextContent("已完成");
      expect(screen.getByTestId("badge-probe")).toHaveTextContent("1");
      expect(screen.getByTestId("browser-more-menu-badge")).toBeInTheDocument();
      expect(screen.getByTestId("browser-pending-handoff-notice")).toHaveTextContent(
        "需要完成登录验证",
      );

      await user.click(screen.getByTestId("browser-space-pill-space-agent-run"));
      await waitFor(() => {
        expect(screen.getByTestId("browser-readonly-bar")).toBeInTheDocument();
      });
      const roCanvas = screen.getByTestId("browser-canvas");
      expect(roCanvas).toHaveAttribute("data-readonly", "true");
      await user.click(roCanvas);
      expect(sentWsMessages.filter((m) => m.type === "mouse")).toHaveLength(0);

      await user.click(screen.getByTestId("browser-pending-handoff-takeover-btn"));
      await waitFor(() => {
        expect(screen.getByTestId("browser-handoff-banner")).toHaveTextContent("已接管");
      });
      expect(screen.getByTestId("badge-probe")).toHaveTextContent("0");
      const rwCanvas = screen.getByTestId("browser-canvas");
      expect(rwCanvas).toHaveAttribute("data-readonly", "false");
      await user.click(rwCanvas);
      expect(sentWsMessages.some((m) => m.type === "mouse" && m.eventType === "mousePressed")).toBe(
        true,
      );

      await user.click(screen.getByTestId("browser-handoff-open-window-btn"));
      await waitFor(() => {
        expect(calls.some((c) => c.includes("/login-window/open"))).toBe(true);
      });

      await user.click(screen.getByTestId("browser-space-handback-btn"));
      await waitFor(() => {
        expect(calls.some((c) => c.includes("/spaces/space-agent-login/handback"))).toBe(true);
      });
      await waitFor(() => {
        expect(screen.getByTestId("browser-readonly-bar")).toBeInTheDocument();
      });
      expect(within(screen.getByTestId("browser-workspace")).queryByTestId("ego-browser-status-pill")).toBeNull();
    } finally {
      clearPluginUtilityBadges();
      globalThis.WebSocket = originalWs;
    }
  });
});

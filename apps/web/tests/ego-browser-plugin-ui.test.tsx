import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  EGO_BROWSER_API_PREFIX,
  EGO_BROWSER_PLUGIN_ID,
  EGO_BROWSER_USER_SPACE_ID,
  StudioPluginManifestSchema,
  type EgoBrowserStatusResponse,
  type StudioPluginRecord,
} from "@gamestudio/protocol";
import { PluginStoreSection } from "../src/components/PluginStoreSection";
import {
  clearPluginUtilityBadges,
  defaultStudioToolPluginRegistry,
  resolveActiveToolPlugins,
  usePluginUtilityBadges,
} from "../src/lib/plugins";
import { EgoBrowserWorkspace } from "../src/lib/plugins/ego-browser/EgoBrowserWorkspace";

function makeJsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function makeEgoPluginRecord(overrides: Partial<StudioPluginRecord> = {}): StudioPluginRecord {
  const manifest = StudioPluginManifestSchema.parse({
    id: EGO_BROWSER_PLUGIN_ID,
    name: "Ego Light 内嵌浏览器",
    description:
      "插件自带独立隔离 Chromium 内核（Chrome for Testing），不依赖也不影响本机已安装浏览器。",
    version: "2.0.0",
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
    tags: ["内嵌浏览器", "独立内核", "CDP", "MCP"],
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
      mcpServerName: "gs-ego-browser",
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
        label: "自动为 AI Worker 挂载浏览器 MCP",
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
  overrides: Partial<EgoBrowserStatusResponse> = {},
): EgoBrowserStatusResponse {
  return {
    pluginId: EGO_BROWSER_PLUGIN_ID,
    pluginInstalled: true,
    pluginEnabled: true,
    running: false,
    status: "stopped",
    error: null,
    instanceId: null,
    cdpWsUrl: null,
    profileDir: "/Volumes/FData/MacStorage/GameStudioData/plugins/gs.ego-browser/profiles/default",
    profileSizeBytes: 4096,
    mode: "headless",
    runtime: {
      status: "not_installed",
      ready: false,
      engine: "chrome",
      managedDir: "/Volumes/FData/MacStorage/GameStudioData/plugins/gs.ego-browser/runtime",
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
      serverName: "gs-ego-browser",
      httpEndpointPath: `${EGO_BROWSER_API_PREFIX}/mcp`,
      toolCount: 11,
      tools: [
        { name: "ego_browser_status", description: "status" },
        { name: "ego_browser_navigate", description: "navigate" },
        { name: "ego_browser_snapshot", description: "snapshot" },
      ],
    },
    ...overrides,
  };
}

describe("Ego Light 独立浏览器插件前端 UI 重做 (TDD)", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it("shows gs.ego-browser as default-enabled local plugin with custom settings panel in PluginStoreSection", async () => {
    const user = userEvent.setup();
    const record = makeEgoPluginRecord({
      installed: true,
      enabled: true,
      status: "active",
    });

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = (init?.method ?? "GET").toUpperCase();
      if (url.includes(`${EGO_BROWSER_API_PREFIX}/status`)) {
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
      if (url.includes(`${EGO_BROWSER_API_PREFIX}/login-window/open`) && method === "POST") {
        return makeJsonResponse(
          makeStatus({
            running: true,
            status: "running",
            mode: "headed",
            runtime: { ...makeStatus().runtime, status: "ready", ready: true, version: "159.0.8154.112" },
          }),
        );
      }
      if (url.includes(`${EGO_BROWSER_API_PREFIX}/login-window/close`) && method === "POST") {
        return makeJsonResponse(
          makeStatus({
            running: true,
            status: "running",
            mode: "headless",
            runtime: { ...makeStatus().runtime, status: "ready", ready: true, version: "159.0.8154.112" },
          }),
        );
      }
      if (url.includes(`${EGO_BROWSER_API_PREFIX}/storage/export`) && method === "POST") {
        return makeJsonResponse({
          ok: true,
          exportedAt: Date.now(),
          cookieCount: 1,
          originCount: 0,
          warning: "含敏感登录态",
          storageState: { cookies: [{ name: "a", value: "b", domain: "example.com", path: "/" }], origins: [] },
        });
      }
      if (url.includes(`${EGO_BROWSER_API_PREFIX}/storage/import`) && method === "POST") {
        return makeJsonResponse({
          ok: true,
          importedCookies: 1,
          importedOrigins: 0,
          skippedCookies: 0,
          warnings: [],
        });
      }
      if (url.includes(`${EGO_BROWSER_API_PREFIX}/profile/reset`) && method === "POST") {
        return makeJsonResponse({
          ok: true,
          profileDir: "/tmp/ego/profiles/default",
          status: makeStatus({ runtime: { ...makeStatus().runtime, status: "ready", ready: true } }),
        });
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

      const card = screen.getByTestId(`plugin-store-item-${EGO_BROWSER_PLUGIN_ID}`);
      expect(card).toHaveTextContent("Ego Light 内嵌浏览器");
      expect(card).toHaveTextContent("本地");
      expect(card).toHaveTextContent("已启用");

      await user.click(
        screen.getByTestId(`plugin-store-config-toggle-${EGO_BROWSER_PLUGIN_ID}`),
      );
      expect(
        screen.getByTestId(`plugin-store-config-field-${EGO_BROWSER_PLUGIN_ID}-runtimeMirror`),
      ).toBeInTheDocument();
      expect(
        screen.getByTestId(`plugin-store-config-field-${EGO_BROWSER_PLUGIN_ID}-autoProvisionOnLaunch`),
      ).toBeInTheDocument();
      expect(
        screen.queryByTestId(`plugin-store-config-field-${EGO_BROWSER_PLUGIN_ID}-executablePath`),
      ).not.toBeInTheDocument();

      // 自定义设置面板异步加载
      expect(await screen.findByTestId("ego-settings-panel")).toBeInTheDocument();
      expect(await screen.findByText(/Chrome for Testing 159\.0\.8154\.112/)).toBeInTheDocument();

      await user.click(screen.getByTestId("ego-settings-open-login-window"));
      await waitFor(() => {
        expect(screen.getByTestId("ego-settings-notice")).toHaveTextContent("可见登录窗口");
      });

      await user.click(screen.getByTestId("ego-settings-return-headless"));
      await waitFor(() => {
        expect(screen.getByTestId("ego-settings-notice")).toHaveTextContent("后台无头运行");
      });

      await user.click(screen.getByTestId("ego-settings-export-storage"));
      await waitFor(() => {
        expect(screen.getByTestId("ego-settings-notice")).toHaveTextContent("已导出 1 条 Cookie");
      });

      const fileInput = screen.getByTestId("ego-settings-import-file-input") as HTMLInputElement;
      const validFile = new File(
        [JSON.stringify({ cookies: [{ name: "c", value: "v", domain: "example.com" }], origins: [] })],
        "storageState.json",
        { type: "application/json" },
      );
      await user.upload(fileInput, validFile);
      await waitFor(() => {
        expect(screen.getByTestId("ego-settings-notice")).toHaveTextContent("已导入 1 条 Cookie");
      });

      const badFile = new File(["{not json"], "bad.json", { type: "application/json" });
      await user.upload(fileInput, badFile);
      await waitFor(() => {
        expect(screen.getByTestId("ego-settings-error")).toHaveTextContent("导入失败");
      });

      // 两步确认清空 Profile
      await user.click(screen.getByTestId("ego-settings-reset-profile"));
      await user.click(screen.getByTestId("ego-settings-reset-profile-confirm"));
      await waitFor(() => {
        expect(screen.getByTestId("ego-settings-notice")).toHaveTextContent("已清空插件独立 Profile");
      });
    } finally {
      URL.createObjectURL = origCreateObjectUrl;
      URL.revokeObjectURL = origRevokeObjectUrl;
    }
  });

  it("exposes tool plugin UI slots only when installed and enabled via StudioToolPluginRegistry", () => {
    const uninstalled = makeEgoPluginRecord({ installed: false, enabled: false, status: "not_installed" });
    expect(resolveActiveToolPlugins(defaultStudioToolPluginRegistry, [uninstalled])).toHaveLength(0);

    const disabled = makeEgoPluginRecord({ installed: true, enabled: false, status: "disabled" });
    expect(resolveActiveToolPlugins(defaultStudioToolPluginRegistry, [disabled])).toHaveLength(0);

    const active = makeEgoPluginRecord({ installed: true, enabled: true, status: "active" });
    const resolved = resolveActiveToolPlugins(defaultStudioToolPluginRegistry, [active]);
    expect(resolved).toHaveLength(1);
    expect(resolved[0]?.plugin.id).toBe(EGO_BROWSER_PLUGIN_ID);
    expect(resolved[0]?.plugin.sidebarNav).toBeUndefined();
    expect(resolved[0]?.plugin.rightDockPanel).toBeDefined();
    expect(resolved[0]?.plugin.rightDockUtility?.paneKind).toBe("browser");
    expect(resolved[0]?.plugin.linkHandler?.schemes).toEqual(["http", "https"]);
    expect(resolved[0]?.plugin.settingsPanel).toBeDefined();
    expect(resolved[0]?.plugin.previewToolbarAction).toBeDefined();
  });

  it("auto-provisions and auto-launches on open with zero manual launch card, supports headed banner, snapshot and explicit stop", async () => {
    const user = userEvent.setup();
    let currentStatus = makeStatus();
    const calledUrls: string[] = [];

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = (init?.method ?? "GET").toUpperCase();
      calledUrls.push(`${method} ${url}`);

      if (url.includes(`${EGO_BROWSER_API_PREFIX}/status`)) {
        return makeJsonResponse(currentStatus);
      }
      if (url.includes(`${EGO_BROWSER_API_PREFIX}/launch`) && method === "POST") {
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
      if (url.includes(`${EGO_BROWSER_API_PREFIX}/login-window/open`) && method === "POST") {
        currentStatus = { ...currentStatus, mode: "headed", running: true, status: "running" };
        return makeJsonResponse(currentStatus);
      }
      if (url.includes(`${EGO_BROWSER_API_PREFIX}/login-window/close`) && method === "POST") {
        currentStatus = { ...currentStatus, mode: "headless", running: true, status: "running" };
        return makeJsonResponse(currentStatus);
      }
      if (url.includes(`${EGO_BROWSER_API_PREFIX}/snapshot`) && method === "POST") {
        return makeJsonResponse({
          tabId: "tab-1",
          url: "https://example.com",
          title: "Isolated Demo",
          capturedAt: Date.now(),
          text: "@e1 button 开始游戏",
          nodes: [{ ref: "@e1", role: "button", name: "开始游戏", interactive: true }],
        });
      }
      if (url.includes(`${EGO_BROWSER_API_PREFIX}/stop`) && method === "POST") {
        currentStatus = makeStatus({
          runtime: { ...currentStatus.runtime, status: "ready", ready: true },
          running: false,
          status: "stopped",
        });
        return makeJsonResponse(currentStatus);
      }
      if (url.includes(`${EGO_BROWSER_API_PREFIX}/profile/reset`) && method === "POST") {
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
      return makeJsonResponse({});
    }) as typeof fetch;

    render(<EgoBrowserWorkspace variant="docked" />);

    // 零点击自动发起 launch({ autoProvision: true })，不再显示手动准备/启动门禁卡
    await waitFor(() => {
      expect(screen.getByTestId("ego-browser-canvas")).toBeInTheDocument();
    });
    expect(screen.queryByTestId("ego-runtime-setup-card")).not.toBeInTheDocument();
    expect(screen.queryByTestId("ego-browser-launch-card")).not.toBeInTheDocument();
    expect(calledUrls.some((u) => u.includes("POST") && u.includes("/launch"))).toBe(true);

    // 切换可见登录窗口并显示返回后台横幅
    await user.click(screen.getByTestId("ego-browser-login-window-btn"));
    await waitFor(() => {
      expect(screen.getByTestId("ego-browser-headed-banner")).toBeInTheDocument();
    });
    await user.click(screen.getByTestId("ego-browser-return-headless-btn"));
    await waitFor(() => {
      expect(screen.queryByTestId("ego-browser-headed-banner")).not.toBeInTheDocument();
    });

    // 抓取语义快照
    await user.click(screen.getByTestId("ego-browser-snapshot-btn"));
    await waitFor(() => {
      expect(screen.getByText("开始游戏")).toBeInTheDocument();
    });

    // 打开「独立实例」标签并重置独立 Profile
    await user.click(screen.getByTestId("ego-devtools-tab-instance"));
    await user.click(screen.getByTestId("ego-profile-reset-btn"));
    await waitFor(() => {
      expect(calledUrls.some((u) => u.includes("/profile/reset"))).toBe(true);
    });
  });

  it("renders Space bar, gates canvas input in read-only watch, handles handoff/takeover/handback UX, and syncs utility rail badge", async () => {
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
    ): EgoBrowserStatusResponse => {
      const handoffOwnership = handoffOverrides.ownership ?? "agentDelegatedToUser";
      const handoffStatus = handoffOverrides.status ?? "handoff_pending";
      const handoffTakeover = handoffOverrides.userTakeoverActive ?? false;
      const handoffReason =
        handoffOverrides.handoffReason !== undefined
          ? handoffOverrides.handoffReason
          : "需要完成登录验证";
      const spaces = [
        {
          id: EGO_BROWSER_USER_SPACE_ID,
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

    let currentStatus = makeMultiSpaceStatus(EGO_BROWSER_USER_SPACE_ID);
    const calls: string[] = [];

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = (init?.method ?? "GET").toUpperCase();
      calls.push(`${method} ${url}`);

      if (url.includes(`${EGO_BROWSER_API_PREFIX}/status`)) {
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
      const b = badges[EGO_BROWSER_PLUGIN_ID];
      return <div data-testid="badge-probe">{b ? String(b.count) : "0"}</div>;
    }

    const user = userEvent.setup();
    render(
      <>
        <BadgeProbe />
        <EgoBrowserWorkspace variant="docked" />
      </>,
    );

    try {
      await waitFor(() => {
        expect(screen.getByTestId("ego-browser-space-bar")).toBeInTheDocument();
      });
      expect(screen.getByTestId("ego-space-pill-space-user")).toHaveTextContent("我的空间");
      expect(screen.getByTestId("ego-space-pill-space-agent-run")).toHaveTextContent("AI 运行中");
      expect(screen.getByTestId("ego-space-pill-space-agent-login")).toHaveTextContent("待接管");
      expect(screen.getByTestId("ego-space-pill-space-agent-done")).toHaveTextContent("已完成");
      expect(screen.getByTestId("badge-probe")).toHaveTextContent("1");
      expect(screen.getByTestId("ego-browser-pending-handoff-notice")).toHaveTextContent(
        "需要完成登录验证",
      );

      // 切换观摩 AI 运行中空间 -> 进入只读模式，画布点击不发送 WS 输入
      await user.click(screen.getByTestId("ego-space-pill-space-agent-run"));
      await waitFor(() => {
        expect(screen.getByTestId("ego-browser-readonly-bar")).toBeInTheDocument();
      });
      const roCanvas = screen.getByTestId("ego-browser-canvas");
      expect(roCanvas).toHaveAttribute("data-readonly", "true");
      await user.click(roCanvas);
      expect(sentWsMessages.filter((m) => m.type === "mouse")).toHaveLength(0);

      // 从待接管提示条点击「接管」 -> 解锁交互，徽标清零，画布点击发送 WS mouse 事件
      await user.click(screen.getByTestId("ego-pending-handoff-takeover-btn"));
      await waitFor(() => {
        expect(screen.getByTestId("ego-browser-handoff-banner")).toHaveTextContent("已接管");
      });
      expect(screen.getByTestId("badge-probe")).toHaveTextContent("0");
      const rwCanvas = screen.getByTestId("ego-browser-canvas");
      expect(rwCanvas).toHaveAttribute("data-readonly", "false");
      await user.click(rwCanvas);
      expect(sentWsMessages.some((m) => m.type === "mouse" && m.eventType === "mousePressed")).toBe(
        true,
      );

      // 「打开浏览器窗口」触发 /login-window/open
      await user.click(screen.getByTestId("ego-handoff-open-window-btn"));
      await waitFor(() => {
        expect(calls.some((c) => c.includes("/login-window/open"))).toBe(true);
      });

      // 「完成并交回 AI」触发 /handback 并恢复只读观摩
      await user.click(screen.getByTestId("ego-space-handback-btn"));
      await waitFor(() => {
        expect(calls.some((c) => c.includes("/spaces/space-agent-login/handback"))).toBe(true);
      });
      await waitFor(() => {
        expect(screen.getByTestId("ego-browser-readonly-bar")).toBeInTheDocument();
      });
    } finally {
      clearPluginUtilityBadges();
      globalThis.WebSocket = originalWs;
    }
  });
});

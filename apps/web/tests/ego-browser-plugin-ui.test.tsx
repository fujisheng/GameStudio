import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  EGO_BROWSER_API_PREFIX,
  EGO_BROWSER_PLUGIN_ID,
  StudioPluginManifestSchema,
  type EgoBrowserStatusResponse,
  type StudioPluginRecord,
} from "@gamestudio/protocol";
import { PluginStoreSection } from "../src/components/PluginStoreSection";
import {
  defaultStudioToolPluginRegistry,
  resolveActiveToolPlugins,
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
    defaultInstalled: false,
    defaultEnabled: true,
    removable: true,
    previewSubdirs: [],
    contributes: {
      sidebarNav: true,
      rightDockPanel: true,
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
    runtime: {
      status: "not_installed",
      ready: false,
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

  it("shows gs.ego-browser as uninstalled local plugin without host browser fields in PluginStoreSection", async () => {
    const user = userEvent.setup();
    const record = makeEgoPluginRecord();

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
    expect(card).toHaveTextContent("未安装");
    expect(screen.getByTestId(`plugin-store-install-${EGO_BROWSER_PLUGIN_ID}`)).toBeInTheDocument();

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
    expect(
      screen.queryByTestId(`plugin-store-config-field-${EGO_BROWSER_PLUGIN_ID}-cliPath`),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByTestId(`plugin-store-config-field-${EGO_BROWSER_PLUGIN_ID}-mode`),
    ).not.toBeInTheDocument();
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
    expect(resolved[0]?.plugin.previewToolbarAction).toBeDefined();
  });

  it("provisions isolated runtime, launches browser, navigates, captures snapshot and resets profile without host browser controls", async () => {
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
      if (url.includes(`${EGO_BROWSER_API_PREFIX}/runtime/provision`) && method === "POST") {
        currentStatus = makeStatus({
          runtime: {
            ...currentStatus.runtime,
            status: "ready",
            ready: true,
            version: "130.0.0.2",
            source: "npmmirror",
            progressPercent: 100,
            executablePath: "/Volumes/FData/MacStorage/GameStudioData/plugins/gs.ego-browser/runtime/mac-arm64-130.0.0.2/chrome-headless-shell",
          },
        });
        return makeJsonResponse(currentStatus);
      }
      if (url.includes(`${EGO_BROWSER_API_PREFIX}/launch`) && method === "POST") {
        currentStatus = makeStatus({
          runtime: {
            ...currentStatus.runtime,
            status: "ready",
            ready: true,
            version: "130.0.0.2",
          },
          running: true,
          status: "running",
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

    // 未准备时展示独立内核准备卡，且不含任何「本机 Ego」按钮
    await waitFor(() => {
      expect(screen.getByTestId("ego-runtime-provision-btn")).toBeInTheDocument();
    });
    expect(screen.queryByTestId("ego-mode-attach-local")).not.toBeInTheDocument();
    expect(screen.queryByText(/本机 Ego/)).not.toBeInTheDocument();

    // 准备独立内核
    await user.click(screen.getByTestId("ego-runtime-provision-btn"));
    await waitFor(() => {
      expect(screen.getByTestId("ego-browser-launch-btn")).toBeInTheDocument();
    });

    // 启动独立浏览器
    await user.click(screen.getByTestId("ego-browser-launch-btn"));
    await waitFor(() => {
      expect(screen.getByTestId("ego-browser-canvas")).toBeInTheDocument();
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
});

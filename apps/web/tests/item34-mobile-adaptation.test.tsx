import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  BUILTIN_BROWSER_API_PREFIX,
  BUILTIN_BROWSER_PLUGIN_ID,
  DEFAULT_MODEL_FALLBACK_POLICY,
  StudioPluginManifestSchema,
  normalizeActivityRoutingConfig,
  type BuiltinBrowserStatusResponse,
  type EffectiveModelCatalogEntry,
  type Project,
  type StudioPluginRecord,
} from "@gamestudio/protocol";
import { App } from "../src/App";
import { PluginStoreSection } from "../src/components/PluginStoreSection";
import { ProjectPreviewView } from "../src/components/ProjectPreviewView";
import { CapabilityMatrixPanel } from "../src/components/settings/CapabilityMatrixPanel";
import DispatchSimulatorDialog from "../src/components/settings/DispatchSimulatorDialog";
import { FontPickerSelect } from "../src/components/settings/FontPickerSelect";
import { ModelPickerModal } from "../src/components/settings/ModelPickerModal";
import { SettingsSection } from "../src/components/settings/SettingsControls";
import { ThemePickerSection } from "../src/components/settings/ThemePickerSection";
import { StudioSelect } from "../src/components/ui/StudioSelect";
import {
  consumeTopBackOverlay,
  hasActiveBackOverlay,
  resetBackOverlayRegistryForTests,
} from "../src/lib/back-overlay-registry";
import {
  OPEN_SOURCE_FONT_CATALOG,
  buildGroupedFontOptions,
  loadRuntimeSystemFonts,
  resetRuntimeSystemFontsCacheForTests,
} from "../src/lib/font-catalog";
import { resolveMobileBackAction } from "../src/lib/mobile-navigation";
import {
  defaultStudioToolPluginRegistry,
  resolveActiveLinkHandler,
  resolveActiveRightDockUtilities,
} from "../src/lib/plugins";
import { BrowserWorkspace } from "../src/lib/plugins/browser/BrowserWorkspace";
import { shouldAutoFocusSearchInput } from "../src/lib/select-controls";

const REPO_ROOT = path.resolve(import.meta.dirname, "../../..");

function setCapacitorMock(
  config: { isNative: boolean; platform?: string } | null,
) {
  if (!config) {
    delete (window as unknown as { Capacitor?: unknown }).Capacitor;
    return;
  }
  (window as unknown as { Capacitor: unknown }).Capacitor = {
    isNativePlatform: () => config.isNative,
    ...(config.platform !== undefined
      ? { getPlatform: () => config.platform }
      : {}),
  };
}

function setUserAgentMock(ua: string) {
  Object.defineProperty(window.navigator, "userAgent", {
    configurable: true,
    value: ua,
  });
}

function makeJsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function makeProject(overrides: Partial<Project> = {}): Project {
  const now = 1_765_000_000_000;
  return {
    id: overrides.id ?? "proj-m1",
    name: overrides.name ?? "MobileTD",
    slug: overrides.slug ?? "mobile-td",
    description: overrides.description ?? "塔防移动端适配测试项目",
    engineType: overrides.engineType ?? "web",
    priority: overrides.priority ?? 50,
    status: overrides.status ?? "active",
    defaultWorkspaceMode: overrides.defaultWorkspaceMode ?? "shared_locked",
    baseBranch: overrides.baseBranch ?? "main",
    gitRemote: overrides.gitRemote ?? "origin",
    artifactRetentionDays: overrides.artifactRetentionDays ?? 30,
    settings: overrides.settings ?? {},
    createdAt: now,
    updatedAt: now,
  };
}

function makeBrowserPluginRecord(
  overrides: Partial<StudioPluginRecord> = {},
): StudioPluginRecord {
  const manifest = StudioPluginManifestSchema.parse({
    id: BUILTIN_BROWSER_PLUGIN_ID,
    name: "内置浏览器",
    description: "插件自带独立隔离 Chromium 内核。",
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
      "cli_browser_tools",
      "dom_snapshot",
    ],
    tags: ["内置浏览器", "独立内核", "CDP"],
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
      managedRuntime: true,
    },
    settingsSchema: [
      {
        key: "defaultUrl",
        label: "默认起始页 URL",
        type: "string",
        defaultValue: "about:blank",
      },
      {
        key: "defaultViewport",
        label: "默认视口规格",
        type: "select",
        defaultValue: "desktop",
        options: [
          { value: "desktop", label: "桌面宽屏 (1280×800)" },
          { value: "mobile", label: "手机 (390×844)" },
        ],
      },
    ],
  });
  return {
    manifest,
    installed: true,
    enabled: true,
    status: "active",
    config: { shareUserSessionByDefault: true },
    installedAt: 1,
    updatedAt: 1,
    ...overrides,
  };
}

function makeBrowserStatus(): BuiltinBrowserStatusResponse {
  return {
    pluginId: BUILTIN_BROWSER_PLUGIN_ID,
    pluginInstalled: true,
    pluginEnabled: true,
    running: true,
    status: "running",
    error: null,
    instanceId: "inst-1",
    cdpWsUrl: null,
    profileDir: "/data/plugins/gs.browser/profiles/default",
    profileSizeBytes: 2048,
    mode: "headless",
    runtime: {
      status: "ready",
      ready: true,
      engine: "chrome",
      managedDir: "/data/plugins/gs.browser/runtime",
      executablePath: null,
      version: "159.0.8154.112",
      platform: "mac-arm64",
      channel: "Stable",
      source: null,
      progressPercent: 100,
      downloadedBytes: 0,
      totalBytes: null,
      error: null,
      isolationNote: "完全隔离",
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
    cli: {
      enabled: true,
      autoInjectWorkerCli: true,
      commandName: "gs-browser",
      agentEndpointPath: "/agent/browser/rpc",
      shareUserSessionByDefault: true,
    },
  };
}

class MockWebSocket {
  static instances: MockWebSocket[] = [];
  readyState = 1;
  onopen: ((ev: Event) => void) | null = null;
  onmessage: ((ev: MessageEvent) => void) | null = null;
  onerror: ((ev: Event) => void) | null = null;
  onclose: ((ev: CloseEvent) => void) | null = null;
  constructor(public readonly url: string) {
    MockWebSocket.instances.push(this);
  }
  send() {}
  close() {}
}

function mockMatchMedia(matchesMap: Record<string, boolean>) {
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: Boolean(matchesMap[query]),
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }));
}

function installMinimalAppBackend(options?: {
  plugins?: StudioPluginRecord[];
}) {
  const project = makeProject();
  const plugins = options?.plugins ?? [makeBrowserPluginRecord()];
  const fetchSpy = vi.fn(async (input: RequestInfo | URL) => {
    const raw = typeof input === "string" ? input : input.toString();
    const url = new URL(raw, "http://127.0.0.1:3900");
    const p = url.pathname;
    if (p === "/api/auth/me") {
      return makeJsonResponse({
        user: {
          id: "u-admin",
          username: "admin",
          displayName: "制作人",
          role: "admin",
          isActive: true,
          allProjects: true,
          permissions: [
            "view",
            "discuss",
            "task_manage",
            "project_manage",
            "governance_manage",
            "user_manage",
          ],
          createdAt: 1_765_000_000_000,
        },
        producerMemberId: "m-admin",
      });
    }
    if (p === "/api/studio/plugins") {
      return makeJsonResponse({ plugins });
    }
    if (p === "/api/studio/settings") {
      return makeJsonResponse({
        settings: {
          dispatcherAgent: "opencode2",
          dispatcherModel: "",
          workerAgent: "opencode2",
          workerModel: "",
          trustLevel: "key_decisions",
          maxAutoHealRounds: 2,
          fastPathEnabled: true,
          tierT1Model: "",
          tierT2Model: "",
          tierT3Model: "",
          dailyBudgetUsd: 0,
          workerStallTimeoutSec: 900,
          evolutionMode: "approval_required",
          maxConcurrentWorkers: 3,
          mergeAutoL0: true,
          mergeStrategy: "no_ff",
          taskRouting: {
            design: { enabled: true, providerId: "opencode2", modelId: "" },
            coding: { enabled: true, providerId: "", modelId: "" },
            frontend_ui: { enabled: true, providerId: "", modelId: "" },
            art_audio: { enabled: true, providerId: "", modelId: "" },
            qa_verify: { enabled: true, providerId: "", modelId: "" },
            docs_ops: { enabled: true, providerId: "", modelId: "" },
            integration: { enabled: true, providerId: "", modelId: "" },
          },
          modelFallbackPolicy: { ...DEFAULT_MODEL_FALLBACK_POLICY },
          updatedAt: 1_765_000_000_000,
        },
      });
    }
    if (p === "/api/system/fonts") {
      return makeJsonResponse({
        platform: "darwin",
        source: "os_native",
        fonts: [{ family: "PingFang SC", monospace: false }],
        cachedAt: 1_765_000_000_000,
      });
    }
    if (p === "/api/projects") {
      return makeJsonResponse({ projects: [project] });
    }
    if (p === `/api/projects/${project.id}/dispatch`) {
      return makeJsonResponse({
        thread: {
          id: "thread-m1",
          projectId: project.id,
          status: "idle",
          activeGoal: null,
          latestDigest: null,
          createdAt: 1_765_000_000_000,
          updatedAt: 1_765_000_000_000,
        },
        jobs: [],
        messages: [],
        pendingDecisions: [],
      });
    }
    if (p === "/api/dispatch/overview") {
      return makeJsonResponse({ projects: [], pendingDecisions: [] });
    }
    if (p === "/api/runtime/providers") {
      return makeJsonResponse({ driverName: "acp", providers: [] });
    }
    if (p === "/api/runtime/status") {
      return makeJsonResponse({
        status: {
          available: true,
          appRunning: true,
          reachable: true,
          driverName: "acp",
          runtimeId: "self-hosted-acp",
          appVersion: "0.4.20",
          hosts: [],
          agents: [],
          providers: [],
          error: null,
        },
      });
    }
    if (p === "/api/runtime/usage") {
      return makeJsonResponse({
        usage: {
          generatedAt: 1_765_000_000_000,
          dailyBudgetUsd: 0,
          overall: {
            level: "plenty",
            label: "充裕",
            ratio: 0.1,
            percent: 10,
            enabledCount: 0,
            measurableCount: 0,
            unavailableCount: 0,
            bottleneckId: null,
            bottleneckName: null,
            totalTodayRuns: 0,
            totalActiveRuns: 0,
            totalTodayTokens: 0,
            totalTodayCostUsd: 0,
          },
          items: [],
          quotaCooldowns: [],
        },
      });
    }
    if (p === "/api/inbox") return makeJsonResponse({ blockers: [], gates: [] });
    if (p === "/api/chats") return makeJsonResponse({ chats: [] });
    if (p === "/api/skills") return makeJsonResponse({ skills: [] });
    if (p === "/api/workflows/templates") return makeJsonResponse({ templates: [] });
    if (p === "/api/workflows/runs") return makeJsonResponse({ runs: [] });
    if (p === "/api/client/connect-info") {
      return makeJsonResponse({
        localUrl: "http://127.0.0.1:3900",
        lanUrls: [],
        recommendedMobileUrl: null,
        relay: null,
      });
    }
    if (p === "/api/relay/config") {
      return makeJsonResponse({
        config: {
          enabled: false,
          relayUrl: "",
          nodeId: "n1",
          nodeName: "GS",
          allowInsecureLan: false,
          hasRelaySecret: false,
          hasClientToken: false,
          endpointUrl: null,
          status: {
            state: "disabled",
            latencyMs: null,
            lastError: null,
            connectedAt: null,
          },
        },
      });
    }
    if (p === "/api/lan/status") {
      return makeJsonResponse({
        enabled: false,
        udpPort: 39010,
        mdnsActive: false,
        serverName: "GS",
        pendingRequests: [],
        pairedDevices: [],
      });
    }
    if (p.includes(`${BUILTIN_BROWSER_API_PREFIX}/status`)) {
      return makeJsonResponse(makeBrowserStatus());
    }
    return makeJsonResponse({});
  });
  globalThis.fetch = fetchSpy as typeof fetch;
  return { fetchSpy, project };
}

describe("Item 34 · Mobile Adaptation (Capacitor Shell Kept)", () => {
  const originalFetch = globalThis.fetch;
  const originalMatchMedia = window.matchMedia;
  const originalUserAgent = window.navigator.userAgent;
  const originalInnerWidth = window.innerWidth;

  beforeEach(() => {
    window.localStorage.clear();
    setCapacitorMock(null);
    resetRuntimeSystemFontsCacheForTests();
    resetBackOverlayRegistryForTests();
    MockWebSocket.instances = [];
    vi.stubGlobal("WebSocket", MockWebSocket);
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      value: 1360,
    });
    mockMatchMedia({ "(pointer: fine)": true });
  });

  afterEach(() => {
    cleanup();
    setCapacitorMock(null);
    setUserAgentMock(originalUserAgent);
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      value: originalInnerWidth,
    });
    window.matchMedia = originalMatchMedia;
    globalThis.fetch = originalFetch;
    resetRuntimeSystemFontsCacheForTests();
    resetBackOverlayRegistryForTests();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  describe("A) gs.browser mobile gating on Capacitor", () => {
    it("filters desktop-only utilities and link handlers on Capacitor while keeping desktop intact", () => {
      const activeBrowserRecord = makeBrowserPluginRecord();

      // Desktop (no Capacitor)
      expect(
        resolveActiveRightDockUtilities(defaultStudioToolPluginRegistry, [
          activeBrowserRecord,
        ]).map((u) => u.plugin.id),
      ).toContain(BUILTIN_BROWSER_PLUGIN_ID);
      for (const surface of ["chat", "report", "wiki", "composer"] as const) {
        expect(
          resolveActiveLinkHandler(
            defaultStudioToolPluginRegistry,
            [activeBrowserRecord],
            "https://example.com/guide",
            surface,
          )?.plugin?.id,
        ).toBe(BUILTIN_BROWSER_PLUGIN_ID);
      }

      // Capacitor mobile
      setCapacitorMock({ isNative: true, platform: "android" });
      expect(
        resolveActiveRightDockUtilities(defaultStudioToolPluginRegistry, [
          activeBrowserRecord,
        ]),
      ).toEqual([]);
      for (const surface of ["chat", "report", "wiki", "composer"] as const) {
        expect(
          resolveActiveLinkHandler(
            defaultStudioToolPluginRegistry,
            [activeBrowserRecord],
            "https://example.com/guide",
            surface,
          ),
        ).toBeNull();
      }
    });

    it("hides gs.browser from RightDockHost mobile quick-utility buttons even when not on Capacitor", async () => {
      Object.defineProperty(window, "innerWidth", {
        configurable: true,
        value: 390,
      });
      installMinimalAppBackend();
      const user = userEvent.setup();
      render(<App />);

      const railBtn = await screen.findByTestId("right-dock-rail-connectors");
      await user.click(railBtn);
      const drawer = await screen.findByTestId("execution-inspector-drawer");
      expect(within(drawer).queryByRole("button", { name: "内置浏览器" })).toBeNull();
      expect(within(drawer).getByRole("button", { name: "连接器" })).toBeInTheDocument();
    });

    it("hides preview-open-browser in ProjectPreviewView on Capacitor", () => {
      setCapacitorMock({ isNative: true, platform: "ios" });
      const activeBrowserRecord = makeBrowserPluginRecord();
      render(
        <ProjectPreviewView
          project={makeProject()}
          dispatchState={null}
          loading={false}
          onRefresh={() => {}}
          onOpenReport={() => {}}
          onBackToChat={() => {}}
          studioPlugins={[activeBrowserRecord]}
        />,
      );
      expect(screen.queryByTestId("preview-open-browser")).toBeNull();
    });

    it("renders desktop-only fallback in BrowserWorkspace on Capacitor with zero fetch/WS and blocks unsafe URLs", () => {
      setCapacitorMock({ isNative: true, platform: "android" });
      const fetchSpy = vi.fn();
      globalThis.fetch = fetchSpy as typeof fetch;

      const { rerender } = render(
        <BrowserWorkspace
          variant="docked"
          initialUrl="https://example.com/docs"
          onClose={() => {}}
        />,
      );

      expect(screen.getByTestId("browser-desktop-only-fallback")).toBeInTheDocument();
      const extLink = screen.getByTestId("browser-fallback-open-external");
      expect(extLink).toHaveAttribute("href", "https://example.com/docs");
      expect(extLink).toHaveAttribute("target", "_blank");
      expect(extLink).toHaveAttribute("rel", "noopener noreferrer");
      expect(fetchSpy).not.toHaveBeenCalled();
      expect(MockWebSocket.instances).toHaveLength(0);

      // Unsafe javascript: URL must NOT produce an external anchor
      rerender(
        <BrowserWorkspace
          variant="docked"
          initialUrl="javascript:alert(1)"
          onClose={() => {}}
        />,
      );
      expect(screen.getByTestId("browser-desktop-only-fallback")).toBeInTheDocument();
      expect(screen.queryByTestId("browser-fallback-open-external")).toBeNull();
      expect(fetchSpy).not.toHaveBeenCalled();
      expect(MockWebSocket.instances).toHaveLength(0);
    });

    it("keeps gs.browser visible in PluginStoreSection with desktop-only note and hides desktop-local settings on Capacitor", async () => {
      const record = makeBrowserPluginRecord();
      globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
        const url = typeof input === "string" ? input : input.toString();
        if (url.includes(`${BUILTIN_BROWSER_API_PREFIX}/status`)) {
          return makeJsonResponse(makeBrowserStatus());
        }
        return makeJsonResponse({});
      }) as typeof fetch;

      // Capacitor mobile
      setCapacitorMock({ isNative: true, platform: "android" });
      const user = userEvent.setup();
      const { unmount } = render(
        <PluginStoreSection
          plugins={[record]}
          canManage={true}
          onPluginsChange={() => {}}
        />,
      );

      expect(screen.getByTestId(`plugin-store-item-${BUILTIN_BROWSER_PLUGIN_ID}`)).toBeInTheDocument();
      expect(screen.getByTestId(`plugin-store-desktop-only-${BUILTIN_BROWSER_PLUGIN_ID}`)).toHaveTextContent(
        "仅桌面端可用",
      );
      expect(screen.getByTestId(`plugin-store-desktop-only-note-${BUILTIN_BROWSER_PLUGIN_ID}`)).toBeInTheDocument();

      await user.click(screen.getByTestId(`plugin-store-config-toggle-${BUILTIN_BROWSER_PLUGIN_ID}`));
      expect(await screen.findByTestId("browser-settings-desktop-only-note")).toBeInTheDocument();
      expect(screen.getByTestId("browser-settings-runtime-status")).toBeInTheDocument();
      expect(screen.getByTestId("browser-settings-share-session-toggle")).toBeInTheDocument();
      expect(screen.getByTestId("browser-settings-reset-profile")).toBeInTheDocument();
      expect(screen.queryByTestId("browser-settings-login-window-section")).toBeNull();
      expect(screen.queryByTestId("browser-settings-vault-import-section")).toBeNull();
      expect(screen.queryByTestId("browser-settings-export-storage")).toBeNull();
      expect(screen.queryByTestId("browser-settings-import-storage")).toBeNull();
      unmount();

      // Desktop non-regression
      setCapacitorMock(null);
      render(
        <PluginStoreSection
          plugins={[record]}
          canManage={true}
          onPluginsChange={() => {}}
        />,
      );
      expect(screen.queryByTestId(`plugin-store-desktop-only-${BUILTIN_BROWSER_PLUGIN_ID}`)).toBeNull();
      await user.click(screen.getByTestId(`plugin-store-config-toggle-${BUILTIN_BROWSER_PLUGIN_ID}`));
      expect(await screen.findByTestId("browser-settings-login-window-section")).toBeInTheDocument();
      expect(screen.getByTestId("browser-settings-vault-import-section")).toBeInTheDocument();
      expect(screen.getByTestId("browser-settings-export-storage")).toBeInTheDocument();
      expect(screen.getByTestId("browser-settings-import-storage")).toBeInTheDocument();
    });
  });

  describe("C) Mobile font catalog bypasses /api/system/fonts", () => {
    it("returns Android system fonts + 38 OFL fonts on Android Capacitor without fetching /api/system/fonts", async () => {
      const fetchSpy = vi.fn();
      globalThis.fetch = fetchSpy as typeof fetch;
      setCapacitorMock({ isNative: true, platform: "android" });

      const fonts = await loadRuntimeSystemFonts(true);
      expect(fetchSpy).not.toHaveBeenCalled();

      const names = fonts.map((f) => f.family);
      expect(names).toContain("Noto Sans CJK SC");
      expect(names).toContain("Droid Sans Mono");
      expect(names).not.toContain("PingFang SC");
      expect(names).not.toContain("SF Pro Text");

      const uiGroups = buildGroupedFontOptions("ui", fonts);
      const openGroup = uiGroups.find((g) => g.id === "open-source");
      expect(openGroup?.options).toHaveLength(OPEN_SOURCE_FONT_CATALOG.length);
      expect(uiGroups.find((g) => g.id === "system")?.options.length).toBeGreaterThan(0);

      const codeGroups = buildGroupedFontOptions("code", fonts);
      expect(codeGroups.find((g) => g.id === "system-mono")?.options.some((o) => o.family === "Droid Sans Mono")).toBe(true);
    });

    it("returns iOS system fonts + 38 OFL fonts on iOS Capacitor without fetching /api/system/fonts", async () => {
      const fetchSpy = vi.fn();
      globalThis.fetch = fetchSpy as typeof fetch;
      setCapacitorMock({ isNative: true, platform: "ios" });

      const fonts = await loadRuntimeSystemFonts(true);
      expect(fetchSpy).not.toHaveBeenCalled();

      const names = fonts.map((f) => f.family);
      expect(names).toContain("PingFang SC");
      expect(names).toContain("SF Pro Text");
      expect(names).toContain("SF Mono");
      expect(names).toContain("Menlo");
      expect(names).not.toContain("Droid Sans Mono");
    });

    it("falls back to navigator.userAgent when Capacitor.getPlatform is omitted", async () => {
      const fetchSpy = vi.fn();
      globalThis.fetch = fetchSpy as typeof fetch;
      setCapacitorMock({ isNative: true });

      setUserAgentMock("Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X)");
      const iosFonts = await loadRuntimeSystemFonts(true);
      expect(iosFonts.map((f) => f.family)).toContain("PingFang SC");

      setUserAgentMock("Mozilla/5.0 (Linux; Android 15; Pixel 9)");
      const androidFonts = await loadRuntimeSystemFonts(true);
      expect(androidFonts.map((f) => f.family)).toContain("Droid Sans Mono");
      expect(fetchSpy).not.toHaveBeenCalled();
    });
  });

  describe("C) Dropdown search auto-focus guards", () => {
    it("allows auto-focus only on fine-pointer desktop and blocks on Capacitor/coarse pointer", () => {
      expect(shouldAutoFocusSearchInput()).toBe(true);

      setCapacitorMock({ isNative: true, platform: "android" });
      expect(shouldAutoFocusSearchInput()).toBe(false);

      setCapacitorMock(null);
      mockMatchMedia({ "(pointer: coarse)": true, "(pointer: fine)": false });
      expect(shouldAutoFocusSearchInput()).toBe(false);

      mockMatchMedia({ "(pointer: fine)": true });
      Object.defineProperty(window, "innerWidth", {
        configurable: true,
        value: 390,
      });
      expect(shouldAutoFocusSearchInput()).toBe(false);
    });

    it("does not focus search inputs on open in ThemePickerSection, FontPickerSelect, and StudioSelect on Capacitor", async () => {
      setCapacitorMock({ isNative: true, platform: "ios" });
      const user = userEvent.setup();
      const origRaf = window.requestAnimationFrame;
      window.requestAnimationFrame = (cb) => {
        cb(0);
        return 1;
      };

      try {
        render(
          <div>
            <ThemePickerSection
              studioThemeId="vs-code-dark-modern"
              onSelectTheme={() => {}}
              onToggleMode={() => {}}
              onResetTheme={() => {}}
            />
            <FontPickerSelect
              value="Geist"
              onChange={() => {}}
              domain="ui"
              systemFonts={[]}
              defaultFontFamily="Geist"
              testId="test-font-picker"
              ariaLabel="测试字体"
            />
            <StudioSelect
              value="a"
              onChange={() => {}}
              searchable
              testId="test-studio-select"
              ariaLabel="测试选择"
              options={[
                { value: "a", label: "选项 A" },
                { value: "b", label: "选项 B" },
              ]}
            />
          </div>,
        );

        await user.click(screen.getByTestId("settings-theme-select"));
        expect(screen.getByTestId("settings-theme-search")).not.toHaveFocus();
        fireEvent.keyDown(window, { key: "Escape" });

        await user.click(screen.getByTestId("test-font-picker"));
        expect(screen.getByTestId("test-font-picker-search")).not.toHaveFocus();
        fireEvent.keyDown(window, { key: "Escape" });

        await user.click(screen.getByTestId("test-studio-select"));
        expect(screen.getByTestId("test-studio-select-search")).not.toHaveFocus();
      } finally {
        window.requestAnimationFrame = origRaf;
      }
    });
  });

  describe("C) Mobile settings & dialog ergonomics", () => {
    it("wraps SettingsSection header and right action slot", () => {
      render(
        <SettingsSection
          testId="wrap-sec"
          title="标题"
          right={<button type="button">操作</button>}
        >
          <div>内容</div>
        </SettingsSection>,
      );
      const sec = screen.getByTestId("wrap-sec");
      const header = sec.firstElementChild as HTMLElement;
      expect(header.className).toContain("flex-wrap");
      const rightSlot = header.lastElementChild as HTMLElement;
      expect(rightSlot.className).toContain("flex-wrap");
    });

    it("uses 16px mobile search input in ModelPickerModal and mobile cards with ActionSheet in CapabilityMatrixPanel", async () => {
      const prevWidth = window.innerWidth;
      Object.defineProperty(window, "innerWidth", { configurable: true, value: 390 });
      window.dispatchEvent(new Event("resize"));
      try {
      const user = userEvent.setup();
      const catalogModel: EffectiveModelCatalogEntry = {
        providerId: "codex",
        modelId: "gpt-5.4",
        displayName: "GPT-5.4",
        group: "OpenAI",
        enabled: true,
        capabilities: ["coding"],
        capabilitySource: "builtin",
        defaultTier: "high",
        tierSource: "builtin",
        supportedEfforts: [],
        defaultEffort: null,
        effectiveVision: "none",
        effectiveImageGen: "none",
        poolId: "default",
      };
      const pool = {
        entries: [
          {
            providerId: "codex",
            modelId: "gpt-5.4",
            cells: { text: "high" as const, coding: "high" as const },
          },
        ],
        preferredFamilies: [],
        customTags: [],
        dispatchBias: "balanced" as const,
        pinnedCoordinator: null,
        newModelPolicy: "catalog_only" as const,
      };
      globalThis.fetch = vi.fn(async () =>
        makeJsonResponse({
          providers: [
            {
              id: "codex",
              displayName: "Codex",
              available: true,
              capabilities: [],
              version: "1.0.0",
              supportsHttpMcp: false,
              supportsStdioMcp: false,
              supportsImagePrompt: false,
              supportsEffort: false,
              defaultModelId: "gpt-5.4",
              error: null,
              modelCount: 1,
            },
          ],
          models: [catalogModel],
          overrides: {},
          dispatchSchemaVersion: 3,
          dispatchPreset: "balanced",
          capabilityPools: {
            "reasoning:high": [],
            "coding:medium": [],
            "text:low": [],
            "vision:any": [],
            "image_generation:any": [],
          },
          activityRouting: normalizeActivityRoutingConfig({}),
          modelPool: pool,
          discoveredModels: [
            {
              ...catalogModel,
              inPool: true,
              authStatus: "unknown",
              isFreeTier: false,
              isNew: false,
              defaultCells: { text: "high", coding: "high" },
            },
          ],
        }),
      ) as typeof fetch;

      render(
        <div>
          <ModelPickerModal
            open
            modelPool={pool}
            canManage
            onChangeModelPool={() => {}}
            onClose={() => {}}
          />
          <CapabilityMatrixPanel
            modelPool={pool}
            providers={[
              {
                id: "codex",
                displayName: "Codex",
                available: true,
                resolvedPath: null,
                version: "1.0.0",
                supportsHttpMcp: false,
                supportsStdioMcp: false,
                models: [{ id: "gpt-5.4", name: "GPT-5.4" }],
              },
            ]}
            modelFallbackPolicy={{ ...DEFAULT_MODEL_FALLBACK_POLICY }}
            canManage
            sandboxOpen={false}
            onChangeModelPool={() => {}}
            onOpenPicker={() => {}}
          />
        </div>,
      );

      const searchInput = await screen.findByTestId("model-picker-search");
      expect(searchInput.className).toContain("text-base");
      expect(searchInput.className).toContain("sm:text-[12px]");
      expect(screen.getByTestId("matrix-mobile-list")).toBeInTheDocument();
      const moveUp = screen.getByTestId("matrix-move-up-0");
      expect(moveUp.className).toContain("gs-matrix-mobile-action");

      await user.click(screen.getByTestId("matrix-cell-codex::gpt-5.4::coding"));
      expect(await screen.findByTestId("matrix-cell-action-sheet")).toBeInTheDocument();
      } finally {
        Object.defineProperty(window, "innerWidth", { configurable: true, value: prevWidth });
        window.dispatchEvent(new Event("resize"));
      }
    });

    it("uses max-h-[88dvh], pb-safe, and registers Android back overlay in DispatchSimulatorDialog", async () => {
      const onClose = vi.fn();
      globalThis.fetch = vi.fn(async () =>
        makeJsonResponse({
          decision: {
            resolved: false,
            selectionSource: "stopped_no_candidate",
            reasonSummary: "测试无候选",
            selected: null,
            fallbackPreview: [],
            skippedCandidates: [],
            effectiveRequirement: {
              minTier: "medium",
              requiredCapabilities: ["coding"],
            },
          },
        }),
      ) as typeof fetch;

      render(
        <DispatchSimulatorDialog
          open={true}
          providers={[]}
          models={[]}
          onClose={onClose}
        />,
      );

      const dialog = screen.getByTestId("dispatch-simulator-dialog");
      expect(dialog.className).toContain("max-h-[88dvh]");
      expect(dialog.parentElement?.className).toContain("pb-safe");

      await waitFor(() => {
        expect(hasActiveBackOverlay()).toBe(true);
      });
      expect(
        resolveMobileBackAction({
          hasActiveOverlay: hasActiveBackOverlay(),
          mobileQuotaPopoverOpen: false,
          mobileTopAccountMenuOpen: false,
          mobileDrawerAccountMenuOpen: false,
          mobileDrawerOpen: false,
          quotaPopoverOpen: false,
          accountMenuOpen: false,
          executionDrawerOpen: false,
          activeInspectorTaskId: null,
          createProjectModalOpen: false,
          accountModalOpen: false,
          activeTab: "settings",
          projectViewMode: "chat",
        }),
      ).toBe("close_active_overlay");

      expect(consumeTopBackOverlay()).toBe(true);
      expect(onClose).toHaveBeenCalledTimes(1);
    });

    it("updates notifications row label to 待我拍板通知提醒 on Capacitor and keeps 待我拍板桌面提醒 on desktop", async () => {
      installMinimalAppBackend();
      setCapacitorMock({ isNative: true, platform: "android" });
      const user = userEvent.setup();
      const first = render(<App />);

      await user.click(await screen.findByTestId("account-menu-trigger"));
      await user.click(await screen.findByTestId("nav-settings"));
      const mobileToggle = await screen.findByTestId("settings-notifications-toggle");
      expect(mobileToggle).toHaveAttribute("aria-label", "待我拍板通知提醒");
      expect(screen.getByText("待我拍板通知提醒")).toBeInTheDocument();
      first.unmount();

      window.localStorage.clear();
      setCapacitorMock(null);
      render(<App />);
      await user.click(await screen.findByTestId("account-menu-trigger"));
      await user.click(await screen.findByTestId("nav-settings"));
      const desktopToggle = await screen.findByTestId("settings-notifications-toggle");
      expect(desktopToggle).toHaveAttribute("aria-label", "待我拍板桌面提醒");
      expect(screen.getByText("待我拍板桌面提醒")).toBeInTheDocument();
    });
  });

  describe("B/C) Static CSS and Capacitor/iOS native configuration guards", () => {
    it("sets 16px font-size on .gs-select-search-input under max-width: 639px", () => {
      const css = fs.readFileSync(
        path.join(REPO_ROOT, "apps/web/src/index.css"),
        "utf8",
      );
      expect(css).toMatch(
        /@media\s*\(max-width:\s*639px\)\s*\{[^}]*\.gs-select-search-input\s*\{[^}]*font-size:\s*16px;/s,
      );
    });

    it("configures Android 15 edge-to-edge and #141517 StatusBar in capacitor.config.ts", () => {
      const capCfg = fs.readFileSync(
        path.join(REPO_ROOT, "apps/mobile/capacitor.config.ts"),
        "utf8",
      );
      expect(capCfg).toContain('adjustMarginsForEdgeToEdge: "auto"');
      expect(capCfg).toContain('backgroundColor: "#141517"');
    });

    it("wires MainViewController and LanDiscoveryPlugin in iOS project", () => {
      const mvcPath = path.join(
        REPO_ROOT,
        "apps/mobile/ios/App/App/MainViewController.swift",
      );
      expect(fs.existsSync(mvcPath)).toBe(true);
      const mvc = fs.readFileSync(mvcPath, "utf8");
      expect(mvc).toContain("CAPBridgeViewController");
      expect(mvc).toContain("capacitorDidLoad");
      expect(mvc).toContain("registerPluginInstance(LanDiscoveryPlugin())");

      const storyboard = fs.readFileSync(
        path.join(REPO_ROOT, "apps/mobile/ios/App/App/Base.lproj/Main.storyboard"),
        "utf8",
      );
      expect(storyboard).toContain('customClass="MainViewController"');
      expect(storyboard).toContain('customModule="App"');

      const pbxproj = fs.readFileSync(
        path.join(REPO_ROOT, "apps/mobile/ios/App/App.xcodeproj/project.pbxproj"),
        "utf8",
      );
      expect(pbxproj).toContain("LanDiscoveryPlugin.swift in Sources");
      expect(pbxproj).toContain("MainViewController.swift in Sources");
    });
  });
});

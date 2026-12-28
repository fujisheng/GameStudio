import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { BUILTIN_BROWSER_API_PREFIX, BUILTIN_BROWSER_PLUGIN_ID, type BuiltinBrowserStatusResponse, DEFAULT_MODEL_FALLBACK_POLICY, type EffectiveModelCatalogEntry, normalizeActivityRoutingConfig, type Project, StudioPluginManifestSchema, type StudioPluginRecord, type SubscriptionUsageSummary, type User, type WorkItem, type WorkItemDetail } from "@gamestudio/protocol";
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
import { consumeTopBackOverlay, hasActiveBackOverlay, resetBackOverlayRegistryForTests } from "../src/lib/back-overlay-registry";
import { buildGroupedFontOptions, loadRuntimeSystemFonts, OPEN_SOURCE_FONT_CATALOG, resetRuntimeSystemFontsCacheForTests } from "../src/lib/font-catalog";
import { resetMobileOverlaysForTests, resolveMobileBackAction } from "../src/lib/mobile-navigation";
import { defaultStudioToolPluginRegistry, resolveActiveLinkHandler, resolveActiveRightDockUtilities } from "../src/lib/plugins";
import { BrowserWorkspace } from "../src/lib/plugins/browser/BrowserWorkspace";
import { shouldAutoFocusSearchInput } from "../src/lib/select-controls";
import { MobileMorePopover } from "../src/components/v3/mobile/MobileMorePopover";
import { MobileStudioPagesList } from "../src/components/v3/mobile/MobileStudioPagesList";
import { MobileTabBar } from "../src/components/v3/mobile/MobileTabBar";
import { ToastProvider } from "../src/components/ui/Toast";
import { MobileProjectHeader } from "../src/components/v3/mobile/MobileProjectHeader";
import { MobileProjectSwitcherSheet } from "../src/components/v3/mobile/MobileProjectSwitcherSheet";

describe("[item34-mobile-adaptation]", () => {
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
          key: "shareUserSessionByDefault",
          label: "AI 空间默认共享用户登录态",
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
      if (p === "/api/plugins" || p === "/api/studio/plugins") {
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

        // Capacitor mobile: Master Spec §4.3 enables gs.browser via CDP stream sheet (no desktopOnly block)
        setCapacitorMock({ isNative: true, platform: "android" });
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
      });

      it("exposes gs.browser alongside connectors inside MobileHyperlinkSheet empty state on mobile viewports", async () => {
        Object.defineProperty(window, "innerWidth", {
          configurable: true,
          value: 390,
        });
        installMinimalAppBackend();
        render(<App />);

        await screen.findByTestId("app-shell-root");
        fireEvent(window, new CustomEvent("gs:v3-open-empty-dock"));
        const emptyState = await screen.findByTestId("right-dock-empty", {}, { timeout: 3000 });
        expect(emptyState.closest('[data-testid="mobile-hyperlink-sheet"]')).not.toBeNull();
        expect(within(emptyState).getByTestId("right-dock-empty-open-browser")).toBeInTheDocument();
        expect(within(emptyState).getByTestId("right-dock-empty-open-connectors")).toBeInTheDocument();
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

      it("renders browser-unavailable-fallback when offline/unreachable on Capacitor and blocks unsafe URLs", async () => {
        setCapacitorMock({ isNative: true, platform: "android" });
        const fetchSpy = vi.fn().mockRejectedValue(new Error("offline"));
        globalThis.fetch = fetchSpy as typeof fetch;

        const { rerender } = render(
          <BrowserWorkspace
            variant="docked"
            initialUrl="https://example.com/docs"
            onClose={() => {}}
          />,
        );

        expect(await screen.findByTestId("browser-unavailable-fallback")).toBeInTheDocument();
        const extLink = screen.getByTestId("browser-fallback-open-external");
        expect(extLink).toHaveAttribute("href", "https://example.com/docs");
        expect(extLink).toHaveAttribute("target", "_blank");
        expect(extLink).toHaveAttribute("rel", "noopener noreferrer");

        // Unsafe javascript: URL must NOT produce an external anchor
        rerender(
          <BrowserWorkspace
            variant="docked"
            initialUrl="javascript:alert(1)"
            onClose={() => {}}
          />,
        );
        expect(await screen.findByTestId("browser-unavailable-fallback")).toBeInTheDocument();
        expect(screen.queryByTestId("browser-fallback-open-external")).toBeNull();
      });

      it("keeps gs.browser visible and mobile-enabled in PluginStoreSection without desktop-only block", async () => {
        const record = makeBrowserPluginRecord();
        globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
          const url = typeof input === "string" ? input : input.toString();
          if (url.includes(`${BUILTIN_BROWSER_API_PREFIX}/status`)) {
            return makeJsonResponse(makeBrowserStatus());
          }
          return makeJsonResponse({});
        }) as typeof fetch;

        // Capacitor mobile: no longer gated by desktopOnly: true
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
        expect(screen.queryByTestId(`plugin-store-desktop-only-${BUILTIN_BROWSER_PLUGIN_ID}`)).toBeNull();

        await user.click(screen.getByTestId(`plugin-store-config-toggle-${BUILTIN_BROWSER_PLUGIN_ID}`));
        expect(await screen.findByTestId("browser-settings-runtime-status")).toBeInTheDocument();
        expect(
          screen.getByTestId(
            `plugin-store-config-field-${BUILTIN_BROWSER_PLUGIN_ID}-shareUserSessionByDefault`,
          ),
        ).toBeInTheDocument();
        expect(screen.queryByTestId("browser-settings-share-session-toggle")).toBeNull();
        expect(screen.getByTestId("browser-settings-reset-profile")).toBeInTheDocument();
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

      it("configures Android 15 edge-to-edge and theme-neutral StatusBar in capacitor.config.ts", () => {
        const capCfg = fs.readFileSync(
          path.join(REPO_ROOT, "apps/mobile/capacitor.config.ts"),
          "utf8",
        );
        expect(capCfg).toContain('adjustMarginsForEdgeToEdge: "auto"');
        expect(capCfg).toContain("overlaysWebView: false");
        expect(capCfg).toContain("style: Style.Default");
        expect(capCfg).not.toContain("#141517");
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
});

describe("[layout-3plus1-mobile]", () => {
  const REPO_ROOT = path.resolve(__dirname, "../../..");

  const NOW = 1_766_500_000_000;

  const SAMPLE_USAGE: SubscriptionUsageSummary = {
    generatedAt: NOW,
    dailyBudgetUsd: 10,
    overall: {
      level: "plenty",
      label: "充裕",
      ratio: 0.2,
      percent: 20,
      enabledCount: 1,
      measurableCount: 1,
      unavailableCount: 0,
      bottleneckId: null,
      bottleneckName: null,
      totalTodayRuns: 1,
      totalActiveRuns: 1,
      totalTodayTokens: 2000,
      totalTodayCostUsd: 0.5,
    },
    items: [],
  };

  describe("3+1 Mobile 390×844 Alignment & Rescued Capabilities Hub", () => {
    const originalWidth = window.innerWidth;

    beforeEach(() => {
      window.localStorage.clear();
      resetBackOverlayRegistryForTests();
      resetMobileOverlaysForTests();
      Object.defineProperty(window, "innerWidth", {
        configurable: true,
        writable: true,
        value: 390,
      });
    });

    afterEach(() => {
      resetBackOverlayRegistryForTests();
      resetMobileOverlaysForTests();
      Object.defineProperty(window, "innerWidth", {
        configurable: true,
        writable: true,
        value: originalWidth,
      });
      vi.restoreAllMocks();
    });

    it("aligns MobileTabBar 5 slots with 3+1 labels, keeps sole inbox numeric badge, and routes Work to board/tasks", async () => {
      const user = userEvent.setup();
      const onSelectTab = vi.fn();
      const onSelectMulticaTab = vi.fn();

      const { rerender } = render(
        <MobileTabBar
          activeTab="project"
          needsYouCount={7}
          runningAgentsCount={2}
          onSelectTab={onSelectTab}
          onSelectMulticaTab={onSelectMulticaTab}
          usage={SAMPLE_USAGE}
          usageLoading={false}
          usageError={null}
          quotaOpen={false}
          onQuotaOpenChange={vi.fn()}
          onRefreshUsage={vi.fn()}
          onOpenQuotaSettings={vi.fn()}
        />,
      );

      const bar = screen.getByTestId("mobile-tab-bar");
      const buttons = within(bar).getAllByRole("button");
      expect(buttons).toHaveLength(5);
      expect(buttons.map((b) => b.textContent?.replace(/99\+|\d+/g, "").trim())).toEqual([
        "收件箱",
        "会话",
        "任务",
        "预览",
        "更多",
      ]);

      const inboxBadge = within(bar).getByTestId("mobile-tab-inbox-badge");
      expect(inboxBadge).toHaveTextContent("7");
      expect(inboxBadge).toHaveAttribute("data-badge-role", "v1-nav-inbox-badge");

      for (const btn of buttons) {
        if (btn.getAttribute("data-testid") !== "mobile-tab-inbox") {
          expect(btn.textContent?.trim()).not.toMatch(/\d/);
        }
        expect(btn.className).not.toMatch(/\bborder-l-\d|\bborder\b/);
      }

      await user.click(within(bar).getByTestId("mobile-tab-tasks"));
      expect(onSelectTab).toHaveBeenCalledWith("project");
      expect(onSelectMulticaTab).toHaveBeenCalledWith("tasks");

      // 99+ cap
      rerender(
        <MobileTabBar
          activeTab="project"
          needsYouCount={142}
          runningAgentsCount={2}
          onSelectTab={onSelectTab}
          onSelectMulticaTab={onSelectMulticaTab}
          usage={SAMPLE_USAGE}
          usageLoading={false}
          usageError={null}
          quotaOpen={false}
          onQuotaOpenChange={vi.fn()}
          onRefreshUsage={vi.fn()}
          onOpenQuotaSettings={vi.fn()}
        />,
      );
      expect(within(bar).getByTestId("mobile-tab-inbox-badge")).toHaveTextContent("99+");

      // Hidden at zero
      rerender(
        <MobileTabBar
          activeTab="project"
          needsYouCount={0}
          runningAgentsCount={2}
          onSelectTab={onSelectTab}
          onSelectMulticaTab={onSelectMulticaTab}
          usage={SAMPLE_USAGE}
          usageLoading={false}
          usageError={null}
          quotaOpen={false}
          onQuotaOpenChange={vi.fn()}
          onRefreshUsage={vi.fn()}
          onOpenQuotaSettings={vi.fn()}
        />,
      );
      expect(within(bar).queryByTestId("mobile-tab-inbox-badge")).toBeNull();
    });

    it("renders 3-group 8-row MobileMorePopover aligned with 3+1, dot-only notifications, and unrestricted browser", async () => {
      const user = userEvent.setup();
      const onSelectItem = vi.fn();
      const onClose = vi.fn();

      const { rerender } = render(
        <MobileMorePopover
          open={true}
          onClose={onClose}
          hasProject={true}
          hasUnreadNotifications={true}
          onSelectItem={onSelectItem}
        />,
      );

      const pop = screen.getByTestId("mobile-more-popover");
      const projectGroup = within(pop).getByTestId("mobile-more-group-project");
      const toolsGroup = within(pop).getByTestId("mobile-more-group-tools");
      const globalGroup = within(pop).getByTestId("mobile-more-group-global");

      expect(projectGroup).toHaveAttribute("aria-label", "视图与项目");
      expect(toolsGroup).toHaveAttribute("aria-label", "工具");
      expect(globalGroup).toHaveAttribute("aria-label", "账户与设置");

      expect(
        within(projectGroup)
          .getAllByRole("menuitem")
          .map((el) => [el.getAttribute("data-testid"), el.textContent?.trim()]),
      ).toEqual([
        ["mobile-more-item-board", "任务看板"],
        ["mobile-more-item-docs", "文档"],
        ["mobile-more-item-team", "团队与治理"],
      ]);

      expect(
        within(toolsGroup)
          .getAllByRole("menuitem")
          .map((el) => [el.getAttribute("data-testid"), el.textContent?.trim()]),
      ).toEqual([
        ["mobile-more-item-browser", "内置浏览器"],
        ["mobile-more-item-trace", "执行轨迹与队列"],
        ["mobile-more-item-connectors", "连接器"],
        ["mobile-more-item-notifications", "通知中心"],
      ]);

      expect(
        within(globalGroup)
          .getAllByRole("menuitem")
          .map((el) => [el.getAttribute("data-testid"), el.textContent?.trim()]),
      ).toEqual([
        ["mobile-more-item-settings", "设置与模型矩阵"],
      ]);
      expect(within(pop).queryByTestId("mobile-more-item-studio_pages")).toBeNull();

      const notifItem = within(pop).getByTestId("mobile-more-item-notifications");
      const dot = within(notifItem).getByTestId("mobile-more-notifications-dot");
      expect(dot.className).toContain("gs-mob-more-dot");
      expect(notifItem.textContent?.trim()).toBe("通知中心");
      expect(pop.textContent || "").not.toMatch(/\d/);

      const browserItem = within(pop).getByTestId("mobile-more-item-browser");
      expect(browserItem).not.toBeDisabled();

      await user.click(browserItem);
      expect(onSelectItem).toHaveBeenCalledWith("browser");
      expect(onClose).toHaveBeenCalledTimes(1);

      rerender(
        <MobileMorePopover
          open={true}
          onClose={onClose}
          hasProject={true}
          hasUnreadNotifications={false}
          onSelectItem={onSelectItem}
        />,
      );
      expect(screen.queryByTestId("mobile-more-notifications-dot")).toBeNull();
    });

    it("renders MobileStudioPagesList with all 9 studio tools including rescued capabilities and gates users by permission", async () => {
      const user = userEvent.setup();
      const onNavigate = vi.fn();

      const { rerender } = render(
        <MobileStudioPagesList
          canManageUsers={true}
          onNavigate={onNavigate}
          onBack={vi.fn()}
        />,
      );

      const list = screen.getByTestId("mobile-studio-pages-list");
      expect(within(list).getByText("8 项")).toBeInTheDocument();

      const collabGroup = within(list).getByTestId("mobile-studio-group-collab");
      const platformGroup = within(list).getByTestId("mobile-studio-group-platform");

      expect(
        within(collabGroup)
          .getAllByRole("button")
          .map((el) => [
            el.getAttribute("data-testid"),
            el.querySelector("div.font-medium")?.textContent?.trim(),
          ]),
      ).toEqual([
        ["mobile-studio-page-global_board", "全部项目总览"],
        ["mobile-studio-page-global_chat", "全局调度"],
        ["mobile-studio-page-studio", "创意工作室"],
      ]);
      expect(within(list).queryByTestId("mobile-studio-page-discussions")).toBeNull();

      expect(
        within(platformGroup)
          .getAllByRole("button")
          .map((el) => [
            el.getAttribute("data-testid"),
            el.querySelector("div.font-medium")?.textContent?.trim(),
          ]),
      ).toEqual([
        ["mobile-studio-page-workflows", "工作流编排"],
        ["mobile-studio-page-capabilities", "通用能力库"],
        ["mobile-studio-page-member_templates", "角色模板库"],
        ["mobile-studio-page-nodes", "节点与治理"],
        ["mobile-studio-page-users", "用户与权限"],
      ]);

      await user.click(within(list).getByTestId("mobile-studio-page-capabilities"));
      expect(onNavigate).toHaveBeenCalledWith("capabilities");

      await user.click(within(list).getByTestId("mobile-studio-page-global_board"));
      expect(onNavigate).toHaveBeenCalledWith("global_board");

      // Permission-gated: hide users when canManageUsers is false
      rerender(
        <MobileStudioPagesList
          canManageUsers={false}
          onNavigate={onNavigate}
          onBack={vi.fn()}
        />,
      );
      expect(within(list).getByText("7 项")).toBeInTheDocument();
      expect(within(list).queryByTestId("mobile-studio-page-users")).toBeNull();
      expect(within(list).getByTestId("mobile-studio-page-capabilities")).toBeInTheDocument();
    });

    it("navigates MobileTabBar -> More -> 任务看板 and closes popover cleanly", async () => {
      const user = userEvent.setup();
      const onSelectMoreItem = vi.fn();

      render(
        <MobileTabBar
          activeTab="project"
          needsYouCount={2}
          runningAgentsCount={0}
          onSelectTab={vi.fn()}
          onSelectMoreItem={onSelectMoreItem}
          usage={SAMPLE_USAGE}
          usageLoading={false}
          usageError={null}
          quotaOpen={false}
          onQuotaOpenChange={vi.fn()}
          onRefreshUsage={vi.fn()}
          onOpenQuotaSettings={vi.fn()}
        />,
      );

      await user.click(screen.getByTestId("mobile-tab-more"));
      const boardItem = await screen.findByTestId("mobile-more-item-board");
      expect(boardItem).toHaveTextContent("任务看板");
      expect(screen.queryByTestId("mobile-more-item-studio_pages")).toBeNull();
      await user.click(boardItem);
      expect(onSelectMoreItem).toHaveBeenCalledWith("board");
      await waitFor(() => {
        expect(screen.queryByTestId("mobile-more-popover")).toBeNull();
      });
    });

    it("keeps native Capacitor dependencies unchanged and minNativeVersion fallback at 0.5.0", () => {
      const mobilePkg = JSON.parse(
        fs.readFileSync(path.join(REPO_ROOT, "apps/mobile/package.json"), "utf8"),
      ) as { dependencies: Record<string, string> };
      expect(Object.keys(mobilePkg.dependencies).sort()).toEqual([
        "@capacitor/android",
        "@capacitor/app",
        "@capacitor/core",
        "@capacitor/haptics",
        "@capacitor/ios",
        "@capacitor/keyboard",
        "@capacitor/local-notifications",
        "@capacitor/status-bar",
        "@capgo/capacitor-updater",
      ]);

      const updateCardSrc = fs.readFileSync(
        path.join(REPO_ROOT, "apps/web/src/components/UpdateDistributionSettingsCard.tsx"),
        "utf8",
      );
      expect(updateCardSrc).toContain('minNativeVersion ?? "0.5.0"');
    });
  });
});

describe("[multica-v2-mobile]", () => {
  const REPO_ROOT = path.resolve(__dirname, "../../..");

  const WEB_ROOT = path.resolve(__dirname, "..");

  const NOW = 1_766_500_000_000;

  const TEST_USER: User = {
    id: "u-m2",
    username: "producer",
    displayName: "制作人",
    role: "admin",
    permissions: ["view", "discuss", "task_manage", "project_manage", "governance_manage", "user_manage"],
    allProjects: true,
    projectAccess: [],
    isActive: true,
    mustChangePassword: false,
    createdAt: NOW,
    updatedAt: NOW,
  };

  const PROJECT_STAR: Project = {
    id: "p-star",
    name: "星际幸存者",
    slug: "star-survivor",
    description: "太空肉鸽动作",
    engineType: "unity",
    priority: 95,
    status: "active",
    defaultWorkspaceMode: "git_worktree",
    baseBranch: "main",
    gitRemote: "origin",
    artifactRetentionDays: 30,
    settings: {},
    createdAt: NOW,
    updatedAt: NOW,
  };

  const PROJECT_MIST: Project = {
    id: "p-mist",
    name: "雾岛侦探社",
    slug: "mist-detective",
    description: "悬疑解谜冒险",
    engineType: "godot",
    priority: 80,
    status: "active",
    defaultWorkspaceMode: "git_worktree",
    baseBranch: "main",
    gitRemote: "origin",
    artifactRetentionDays: 30,
    settings: {},
    createdAt: NOW,
    updatedAt: NOW,
  };

  const SAMPLE_USAGE: SubscriptionUsageSummary = {
    generatedAt: NOW,
    dailyBudgetUsd: 10,
    overall: {
      level: "plenty",
      label: "充裕",
      ratio: 0.2,
      percent: 20,
      enabledCount: 1,
      measurableCount: 1,
      unavailableCount: 0,
      bottleneckId: null,
      bottleneckName: null,
      totalTodayRuns: 2,
      totalActiveRuns: 2,
      totalTodayTokens: 8000,
      totalTodayCostUsd: 2.0,
    },
    items: [],
  };

  const SAMPLE_WORK_ITEM = {
    id: "wi-m1",
    projectId: PROJECT_STAR.id,
    number: 101,
    itemType: "task",
    title: "优化移动端摇杆阻尼",
    descriptionMd: "调整死区参数",
    doneMeans: "",
    status: "in_progress",
    priority: "p0",
    phaseName: "M1",
    tags: [],
    progressPct: 40,
    estimateHours: 6,
    actualHours: null,
    startAt: NOW - 86_400_000,
    dueAt: NOW + 86_400_000,
    completedAt: null,
    parentItemId: null,
    sortOrder: 1,
    ownerMemberId: null,
    assigneeMemberId: null,
    createdByMemberId: null,
    dependsOnItemIds: [],
    healthFlags: [],
    needsYouQuestion: null,
    needsYouOptions: [],
    needsYouAnswer: null,
    needsYouAnsweredAt: null,
    statusReason: null,
    archivedAt: null,
    version: 1,
    createdAt: NOW,
    updatedAt: NOW,
  } as unknown as WorkItem;

  const SAMPLE_DETAIL: WorkItemDetail = {
    item: SAMPLE_WORK_ITEM,
    checklists: [],
    dependencies: [],
    dependents: [],
    events: [],
    linkedTickets: [],
    watcherMemberIds: [],
    links: [],
  };

  class QuietWebSocket {
    readyState = 1;
    onopen: ((ev: Event) => void) | null = null;
    onmessage: ((ev: MessageEvent) => void) | null = null;
    onerror: ((ev: Event) => void) | null = null;
    onclose: ((ev: CloseEvent) => void) | null = null;
    constructor() {
      queueMicrotask(() => this.onopen?.(new Event("open")));
    }
    send() {}
    close() {
      this.readyState = 3;
    }
  }

  function jsonResponse(data: unknown, status = 200): Response {
    return new Response(JSON.stringify(data), {
      status,
      headers: { "Content-Type": "application/json" },
    });
  }

  function installMulticaMobileFetchMock() {
    return vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const rawUrl =
        typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      const pathname = new URL(rawUrl, "http://127.0.0.1:3962").pathname;

      if (pathname === "/api/auth/me") {
        return jsonResponse({ user: TEST_USER, producerMemberId: "m-owner" });
      }
      if (pathname === "/healthz") {
        return jsonResponse({ status: "ok", serverVersion: "0.8.1" });
      }
      if (pathname === "/api/projects") {
        return jsonResponse({ projects: [PROJECT_STAR, PROJECT_MIST] });
      }
      if (pathname === "/api/studio/overview") {
        return jsonResponse({
          generatedAt: NOW,
          filter: "all",
          totals: {
            totalProjects: 2,
            activeProjects: 2,
            attentionProjects: 1,
            runningProjects: 1,
            runningAgents: 2,
            needsYou: 2,
            todaySpendUsd: 2.0,
            budgetRemainingPct: 80,
          },
          projects: [
            {
              pulse: {
                id: PROJECT_STAR.id,
                projectId: PROJECT_STAR.id,
                name: PROJECT_STAR.name,
                projectName: PROJECT_STAR.name,
                slug: PROJECT_STAR.slug,
                description: PROJECT_STAR.description,
                engineType: PROJECT_STAR.engineType,
                projectStatus: "active",
                status: "working",
                activeGoal: "",
                latestDigest: "",
                repoPath: null,
                icon: null,
                color: null,
                active: true,
                runningCount: 2,
                queuedCount: 0,
                attentionCount: 0,
                doneTodayCount: 0,
                doneCount: 1,
                totalCount: 4,
                reportCount: 0,
                updatedAt: NOW,
              },
              milestone: null,
              keyItem: null,
              directorSnippet: null,
              runningMembers: [],
              needsYouCount: 0,
              todaySpendUsd: 1.5,
              health: "ok",
            },
            {
              pulse: {
                id: PROJECT_MIST.id,
                projectId: PROJECT_MIST.id,
                name: PROJECT_MIST.name,
                projectName: PROJECT_MIST.name,
                slug: PROJECT_MIST.slug,
                description: PROJECT_MIST.description,
                engineType: PROJECT_MIST.engineType,
                projectStatus: "active",
                status: "needs_you",
                activeGoal: "",
                latestDigest: "",
                repoPath: null,
                icon: null,
                color: null,
                active: true,
                runningCount: 0,
                queuedCount: 0,
                attentionCount: 2,
                doneTodayCount: 0,
                doneCount: 0,
                totalCount: 2,
                reportCount: 0,
                updatedAt: NOW,
              },
              milestone: null,
              keyItem: null,
              directorSnippet: null,
              runningMembers: [],
              needsYouCount: 2,
              todaySpendUsd: 0.5,
              health: "attention",
            },
          ],
          needsYouWorkItems: [],
        });
      }
      if (pathname === "/api/dispatch/overview") {
        return jsonResponse({
          projects: [
            {
              projectId: PROJECT_STAR.id,
              projectName: PROJECT_STAR.name,
              slug: PROJECT_STAR.slug,
              engineType: PROJECT_STAR.engineType,
              status: "working",
              activeWorkersCount: 2,
              runningCount: 2,
              totalJobsCount: 4,
              doneJobsCount: 1,
              pendingDecisionCount: 0,
              activeGoal: "",
              latestDigest: "",
              repoPath: null,
              dispatcherAgent: "opencode2",
              dispatcherModel: "",
              updatedAt: NOW,
            },
            {
              projectId: PROJECT_MIST.id,
              projectName: PROJECT_MIST.name,
              slug: PROJECT_MIST.slug,
              engineType: PROJECT_MIST.engineType,
              status: "needs_you",
              activeWorkersCount: 0,
              runningCount: 0,
              totalJobsCount: 2,
              doneJobsCount: 0,
              pendingDecisionCount: 2,
              activeGoal: "",
              latestDigest: "",
              repoPath: null,
              dispatcherAgent: "opencode2",
              dispatcherModel: "",
              updatedAt: NOW,
            },
          ],
          pendingDecisions: [
            {
              projectId: PROJECT_MIST.id,
              projectName: PROJECT_MIST.name,
              scope: "project",
              messageId: "dec-mist-1",
              title: "确认雾岛序章线索密度",
              question: "选择方案 A 或 B",
              options: [
                { id: "a", label: "方案 A" },
                { id: "b", label: "方案 B" },
              ],
              createdAt: NOW,
            },
          ],
          pendingEvolutions: [],
        });
      }
      if (pathname === "/api/org/inbox") {
        return jsonResponse({
          memberId: "m-owner",
          needsYouItems: [],
          assignedToMeItems: [],
          ownedByMeItems: [],
          unclaimedItems: [],
          unreadDecisions: 0,
          deliveries: [],
          directorDigests: [],
          pendingMemberProposals: [],
        });
      }
      if (pathname.endsWith("/org/members")) {
        return jsonResponse({
          members: [],
          orgSettings: { orgMode: "solo" },
          effectivePermissions: { manage_org: true },
        });
      }
      if (pathname.endsWith("/org/graph")) {
        return jsonResponse({
          nodes: [],
          edges: [],
          limits: { currentDepth: 1, maxOrgDepth: 3 },
        });
      }
      if (pathname.endsWith("/org/threads")) return jsonResponse({ threads: [] });
      if (pathname.endsWith(`/work-items/${SAMPLE_WORK_ITEM.id}`)) {
        return jsonResponse(SAMPLE_DETAIL);
      }
      if (pathname.endsWith("/work-items")) return jsonResponse({ items: [SAMPLE_WORK_ITEM] });
      if (pathname.endsWith("/task-reports")) {
        return jsonResponse({
          summary: {
            totalTasks: 0,
            completedTasks: 0,
            runningTasks: 0,
            attentionTasks: 0,
            structuredReportsCount: 0,
            synthesizedReportsCount: 0,
            coveragePercent: 0,
            totalDecisionsCount: 0,
            totalTechChoicesCount: 0,
            totalProcessArtifactsCount: 0,
            recentDecisions: [],
            recentTechChoices: [],
            architectureHighlights: [],
            reportTypeCounts: {},
          },
          reports: [],
          unlinkedProcessArtifacts: [],
        });
      }
      if (pathname.endsWith("/knowledge")) {
        return jsonResponse({
          workspaceRoot: "/tmp/demo",
          counts: { all: 0, design: 0, tech: 0, art: 0, qa: 0, general: 0 },
          items: [],
        });
      }
      if (pathname.endsWith("/director-digest")) return jsonResponse({ digest: null });
      if (pathname.endsWith("/bot-turns")) return jsonResponse({ turns: [] });
      if (pathname.endsWith("/org/costs")) return jsonResponse({ totalCostUsd: 2.0 });
      if (pathname.endsWith("/org/proposals")) return jsonResponse({ proposals: [] });
      if (pathname.endsWith("/org/automations")) return jsonResponse({ automations: [] });
      if (pathname.endsWith("/org/channels")) return jsonResponse({ channels: [] });
      if (pathname.endsWith("/preview")) return jsonResponse({ modes: [], activeMode: null });
      if (pathname.endsWith("/subscription-usage") || pathname.endsWith("/runtime/usage")) {
        return jsonResponse(SAMPLE_USAGE);
      }
      if (pathname.endsWith("/dispatch")) {
        const pid = pathname.split("/")[3] ?? PROJECT_STAR.id;
        return jsonResponse({
          thread: {
            projectId: pid,
            status: "idle",
            dispatcherAgent: "opencode2",
            dispatcherModel: "",
            activeGoal: "",
            latestDigest: "",
            lastError: null,
            createdAt: NOW,
            updatedAt: NOW,
          },
          messages: [],
          jobs: [],
          messagePagination: {
            totalCount: 0,
            hasMoreOlder: false,
            hasMoreNewer: false,
            oldestCursor: null,
            newestCursor: null,
          },
        });
      }
      return jsonResponse({
        blockers: [],
        gates: [],
        chats: [],
        runners: [],
        locks: [],
        waitQueue: [],
        tokens: [],
        skills: [],
        roles: [],
        members: [],
        templates: [],
        runs: [],
        discussions: [],
        users: [],
        plugins: [],
      });
    });
  }

  describe("Multica UI v2 mobile (390×844) shell", () => {
    const originalWs = globalThis.WebSocket;
    const originalWidth = window.innerWidth;

    beforeEach(() => {
      window.localStorage.clear();
      resetBackOverlayRegistryForTests();
      Object.defineProperty(window, "innerWidth", {
        configurable: true,
        writable: true,
        value: 390,
      });
      globalThis.WebSocket = QuietWebSocket as unknown as typeof WebSocket;
    });

    afterEach(() => {
      resetBackOverlayRegistryForTests();
      globalThis.WebSocket = originalWs;
      Object.defineProperty(window, "innerWidth", {
        configurable: true,
        writable: true,
        value: originalWidth,
      });
      vi.restoreAllMocks();
    });

    it("renders 44px top header with project pill, zero mode switcher, and amber dot only when other project has pending items", async () => {
      const user = userEvent.setup();
      const onOpenDrawer = vi.fn();

      const { rerender } = render(
        <MobileProjectHeader
          projectId={PROJECT_STAR.id}
          projectName={PROJECT_STAR.name}
          mode="board"
          onModeChange={vi.fn()}
          onOpenDrawer={onOpenDrawer}
          hasOtherProjectPending={true}
        />,
      );

      const header = screen.getByTestId("mobile-project-header");
      expect(header).toHaveAttribute("data-multica-v2", "true");
      expect(within(header).queryByTestId("workspace-mode-switcher")).toBeNull();
      const pill = within(header).getByTestId("mobile-project-pill");
      expect(pill).toHaveTextContent("星际幸存者");
      expect(within(pill).getByTestId("mobile-project-other-pending-dot")).toBeInTheDocument();

      await user.click(pill);
      expect(onOpenDrawer).toHaveBeenCalledTimes(1);

      rerender(
        <MobileProjectHeader
          projectId={PROJECT_STAR.id}
          projectName={PROJECT_STAR.name}
          mode="board"
          onModeChange={vi.fn()}
          onOpenDrawer={onOpenDrawer}
          hasOtherProjectPending={false}
        />,
      );
      expect(screen.queryByTestId("mobile-project-other-pending-dot")).toBeNull();
    });

    it("supports Bottom-Sheet project switcher search, pending pill, checkmark, switching, all-projects, create, Escape & scrim dismiss", async () => {
      const user = userEvent.setup();
      const onClose = vi.fn();
      const onSelectProject = vi.fn();
      const onOpenAllProjects = vi.fn();
      const onCreateProject = vi.fn();

      const overviewMap = new Map([
        [
          PROJECT_STAR.id,
          {
            projectId: PROJECT_STAR.id,
            projectName: PROJECT_STAR.name,
            slug: PROJECT_STAR.slug,
            engineType: PROJECT_STAR.engineType,
            status: "working" as const,
            activeWorkersCount: 2,
            runningCount: 2,
            totalJobsCount: 4,
            doneJobsCount: 1,
            pendingDecisionCount: 0,
            activeGoal: "",
            latestDigest: "",
            repoPath: null,
            dispatcherAgent: "opencode2",
            dispatcherModel: "",
            updatedAt: NOW,
          },
        ],
        [
          PROJECT_MIST.id,
          {
            projectId: PROJECT_MIST.id,
            projectName: PROJECT_MIST.name,
            slug: PROJECT_MIST.slug,
            engineType: PROJECT_MIST.engineType,
            status: "needs_you" as const,
            activeWorkersCount: 0,
            runningCount: 0,
            totalJobsCount: 2,
            doneJobsCount: 0,
            pendingDecisionCount: 3,
            activeGoal: "",
            latestDigest: "",
            repoPath: null,
            dispatcherAgent: "opencode2",
            dispatcherModel: "",
            updatedAt: NOW,
          },
        ],
      ]);

      render(
        <MobileProjectSwitcherSheet
          open={true}
          onClose={onClose}
          projects={[PROJECT_STAR, PROJECT_MIST]}
          activeProjectId={PROJECT_STAR.id}
          overviewByProjectId={overviewMap}
          canManageProjects={true}
          onSelectProject={onSelectProject}
          onOpenAllProjects={onOpenAllProjects}
          onCreateProject={onCreateProject}
        />,
      );

      const sheet = await screen.findByTestId("mobile-project-sheet");
      expect(sheet).toHaveAttribute("role", "dialog");
      expect(sheet).toHaveAttribute("data-presentation", "sheet");
      expect(sheet).toHaveAttribute("data-sheet-variant", "bottom");

      // 全部项目 sits at the VERY TOP of the list
      const listEl = within(sheet).getByTestId("mobile-project-sheet-list");
      expect(listEl.querySelector("button")).toHaveAttribute(
        "data-testid",
        "mobile-project-sheet-all-projects",
      );

      expect(within(sheet).getByTestId(`mobile-project-sheet-item-${PROJECT_STAR.id}`)).toHaveTextContent("2 运行中");
      expect(within(sheet).getByTestId(`mobile-project-sheet-check-${PROJECT_STAR.id}`)).toBeInTheDocument();
      expect(within(sheet).getByTestId(`mobile-project-sheet-needs-${PROJECT_MIST.id}`)).toHaveTextContent("3");
      expect(within(sheet).queryByTestId(`mobile-project-sheet-check-${PROJECT_MIST.id}`)).toBeNull();

      // Real-time search filters list & shows empty state on miss
      const search = within(sheet).getByTestId("mobile-project-sheet-search");
      await user.type(search, "雾岛");
      expect(within(sheet).queryByTestId(`mobile-project-sheet-item-${PROJECT_STAR.id}`)).toBeNull();
      expect(within(sheet).getByTestId(`mobile-project-sheet-item-${PROJECT_MIST.id}`)).toBeInTheDocument();

      await user.clear(search);
      await user.type(search, "不存在的项目XYZ");
      expect(within(sheet).getByText("未找到匹配项目")).toBeInTheDocument();

      await user.clear(search);
      await user.click(within(sheet).getByTestId(`mobile-project-sheet-item-${PROJECT_MIST.id}`));
      expect(onSelectProject).toHaveBeenCalledWith(PROJECT_MIST.id);
      expect(onClose).toHaveBeenCalledTimes(1);

      await user.click(within(sheet).getByTestId("mobile-project-sheet-all-projects"));
      expect(onOpenAllProjects).toHaveBeenCalledTimes(1);

      await user.click(within(sheet).getByTestId("mobile-project-sheet-create-project"));
      expect(onCreateProject).toHaveBeenCalledTimes(1);

      onClose.mockClear();
      fireEvent.keyDown(window, { key: "Escape" });
      expect(onClose).toHaveBeenCalledTimes(1);

      onClose.mockClear();
      await user.click(screen.getByTestId("mobile-project-sheet-scrim"));
      expect(onClose).toHaveBeenCalledTimes(1);
    });

    it("renders Multica 4-Tab + More popover with single badge on Inbox (99+ cap) and zero quota strip", async () => {
      const user = userEvent.setup();
      const onSelectTab = vi.fn();
      const onSelectMulticaTab = vi.fn();
      const onSelectMoreItem = vi.fn();

      render(
        <MobileTabBar
          activeTab="triage"
          needsYouCount={128}
          runningAgentsCount={2}
          serverVersion="0.8.1"
          wsStatus="connected"
          onSelectTab={onSelectTab}
          onSelectMulticaTab={onSelectMulticaTab}
          onSelectMoreItem={onSelectMoreItem}
          usage={SAMPLE_USAGE}
          usageLoading={false}
          usageError={null}
          quotaOpen={false}
          onQuotaOpenChange={vi.fn()}
          onRefreshUsage={vi.fn()}
          onOpenQuotaSettings={vi.fn()}
        />,
      );

      const bar = screen.getByTestId("mobile-tab-bar");
      expect(bar).toHaveAttribute("data-multica-v2", "true");
      expect(within(bar).queryByTestId("mobile-tab-bar-quota-strip")).toBeNull();

      const buttons = within(bar).getAllByRole("button");
      expect(buttons.map((b) => b.textContent?.replace(/99\+|\d+/g, "").trim())).toEqual([
        "收件箱",
        "会话",
        "任务",
        "预览",
        "更多",
      ]);

      expect(within(bar).getByTestId("mobile-tab-inbox-badge")).toHaveTextContent("99+");
      expect(within(bar).getByTestId("mobile-tab-inbox")).toHaveAttribute("aria-current", "page");
      expect(within(bar).queryByTestId("mobile-tab-tasks-badge")).toBeNull();
      expect(within(bar).queryByTestId("mobile-tab-comm-badge")).toBeNull();
      expect(within(bar).queryByTestId("mobile-tab-preview-badge")).toBeNull();
      expect(within(bar).queryByTestId("mobile-tab-more-badge")).toBeNull();

      // Open More popover without navigating and verify ONLY More tab highlights active (P1-6)
      await user.click(within(bar).getByTestId("mobile-tab-more"));
      const pop = await screen.findByTestId("mobile-more-popover");
      expect(pop).toHaveAttribute("role", "menu");
      expect(onSelectTab).not.toHaveBeenCalled();
      expect(within(bar).getByTestId("mobile-tab-more")).toHaveAttribute("data-active", "true");
      expect(within(bar).getByTestId("mobile-tab-inbox")).toHaveAttribute("data-active", "false");

      const items = within(pop).getAllByRole("menuitem");
      expect(items.map((el) => el.textContent?.trim())).toEqual([
        "任务看板",
        "文档",
        "团队与治理",
        "内置浏览器",
        "执行轨迹与队列",
        "连接器",
        "通知中心",
        "设置与模型矩阵",
      ]);

      await user.click(within(pop).getByTestId("mobile-more-item-docs"));
      expect(onSelectMoreItem).toHaveBeenCalledWith("docs");
      expect(screen.queryByTestId("mobile-more-popover")).toBeNull();

      // Dismiss via Escape & scrim
      await user.click(within(bar).getByTestId("mobile-tab-more"));
      expect(await screen.findByTestId("mobile-more-popover")).toBeInTheDocument();
      fireEvent.keyDown(window, { key: "Escape" });
      expect(screen.queryByTestId("mobile-more-popover")).toBeNull();

      await user.click(within(bar).getByTestId("mobile-tab-more"));
      await user.click(await screen.findByTestId("mobile-more-scrim"));
      expect(screen.queryByTestId("mobile-more-popover")).toBeNull();
    });

    it("wires full 390px App flow: Bottom-Sheet project switch, 4-Tab switching, and all 5 More popover routes with zero empty views", async () => {
      window.localStorage.setItem("gamestudio_selected_project_id", PROJECT_STAR.id);
      installMulticaMobileFetchMock();
      const user = userEvent.setup();

      render(
        <ToastProvider>
          <App />
        </ToastProvider>,
      );

      const header = await screen.findByTestId("mobile-project-header");
      const pill = within(header).getByTestId("mobile-project-pill");
      await waitFor(() => {
        expect(pill).toHaveTextContent("星际幸存者");
        expect(within(pill).getByTestId("mobile-project-other-pending-dot")).toBeInTheDocument();
      });

      // Switch project via Bottom-Sheet
      await user.click(pill);
      const sheet = await screen.findByTestId("mobile-project-sheet");
      await user.click(within(sheet).getByTestId(`mobile-project-sheet-item-${PROJECT_MIST.id}`));
      await waitFor(() => {
        expect(screen.getByTestId("mobile-project-pill")).toHaveTextContent("雾岛侦探社");
        expect(screen.queryByTestId("mobile-project-sheet")).toBeNull();
      });

      // Bottom 5-Tab switching
      const tabBar = screen.getByTestId("mobile-tab-bar");
      await user.click(within(tabBar).getByTestId("mobile-tab-inbox"));
      expect(await screen.findByTestId("mobile-needs-you-page")).toBeInTheDocument();

      await user.click(within(tabBar).getByTestId("mobile-tab-comm"));
      expect(await screen.findByTestId("v3-communication-home")).toBeInTheDocument();

      await user.click(within(tabBar).getByTestId("mobile-tab-tasks"));
      expect(await screen.findByTestId(/mobile-tasks-list-view|work-item-detail-canvas|v3-tasks-empty-shell/)).toBeInTheDocument();

      await user.click(within(tabBar).getByTestId("mobile-tab-preview"));
      expect(await screen.findByTestId("project-preview-view")).toBeInTheDocument();

      // More popover 8-row unified routes (Docs lands directly on pure Wiki)
      await user.click(within(tabBar).getByTestId("mobile-tab-more"));
      let pop = await screen.findByTestId("mobile-more-popover");
      expect(screen.getByTestId("project-preview-view")).toBeInTheDocument();
      await user.click(within(pop).getByTestId("mobile-more-item-docs"));
      expect(await screen.findByTestId("project-knowledge-base-view")).toBeInTheDocument();

      await user.click(within(tabBar).getByTestId("mobile-tab-more"));
      pop = await screen.findByTestId("mobile-more-popover");
      await user.click(within(pop).getByTestId("mobile-more-item-team"));
      expect(await screen.findByTestId("project-team-panel")).toBeInTheDocument();

      await user.click(within(tabBar).getByTestId("mobile-tab-more"));
      pop = await screen.findByTestId("mobile-more-popover");
      await user.click(within(pop).getByTestId("mobile-more-item-board"));
      expect(await screen.findByTestId("project-task-kanban-board")).toBeInTheDocument();

      // Switch top-level pill to 全部项目 while on Board -> renders GlobalOverviewView
      await user.click(screen.getByTestId("mobile-project-pill"));
      const allSheet = await screen.findByTestId("mobile-project-sheet");
      await user.click(within(allSheet).getByTestId("mobile-project-sheet-all-projects"));
      expect(await screen.findByTestId("global-overview-view")).toBeInTheDocument();

      await user.click(within(tabBar).getByTestId("mobile-tab-more"));
      pop = await screen.findByTestId("mobile-more-popover");
      await user.click(within(pop).getByTestId("mobile-more-item-settings"));
      expect(await screen.findByTestId("mobile-settings-home")).toBeInTheDocument();
      await user.click(screen.getByTestId("mobile-me-settings-general"));
      expect(await screen.findByTestId("studio-settings-view")).toBeInTheDocument();
    });

    it("keeps mobile-v2.css token-only (no hardcoded hex, no backdrop-filter) and adds zero Capacitor plugins", () => {
      const css = fs.readFileSync(path.join(WEB_ROOT, "src/styles/mobile-v2.css"), "utf8");
      expect(css).toContain("var(--page-canvas");
      expect(css).toContain("var(--surface-raised");
      expect(css).toContain("var(--foreground");
      expect(css).toContain("var(--warning");
      expect(css).toContain("var(--brand");
      expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
      expect(css).not.toMatch(/backdrop-filter/i);

      const mobilePkg = JSON.parse(
        fs.readFileSync(path.join(REPO_ROOT, "apps/mobile/package.json"), "utf8"),
      ) as { dependencies: Record<string, string> };
      expect(Object.keys(mobilePkg.dependencies).sort()).toEqual([
        "@capacitor/android",
        "@capacitor/app",
        "@capacitor/core",
        "@capacitor/haptics",
        "@capacitor/ios",
        "@capacitor/keyboard",
        "@capacitor/local-notifications",
        "@capacitor/status-bar",
        "@capgo/capacitor-updater",
      ]);
    });
  });
});

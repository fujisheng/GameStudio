import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  BUILTIN_BROWSER_PLUGIN_ID,
  BUILTIN_STUDIO_PLUGIN_MANIFESTS,
  DEFAULT_MODEL_FALLBACK_POLICY,
  MARKDOWN_DIAGRAM_PLUGIN_ID,
  MARKDOWN_MATH_PLUGIN_ID,
  type StudioPluginRecord,
  type User,
} from "@gamestudio/protocol";
import { App } from "../src/App";
import { AccountSecurityModal } from "../src/components/AccountSecurityModal";
import { CreateProjectModal } from "../src/components/CreateProjectModal";
import { StudioSettingsView } from "../src/components/StudioSettingsView";
import { MobileSettingsHome } from "../src/components/v3/mobile/MobileSettingsHome";
import { CommandPalette } from "../src/components/v3/overlays/CommandPalette";
import { api } from "../src/lib/api";
import {
  defaultMarkdownPluginRegistry,
  MARKDOWN_PLUGINS_STORAGE_KEY,
} from "../src/lib/markdown-plugins/registry";
import {
  SETTINGS_GROUPS,
  SETTINGS_SECTIONS,
  SETTINGS_SECTION_BY_ID,
  normalizeSettingsSection,
  resolveSettingsSectionForAnchor,
  searchSettingsCatalog,
} from "../src/lib/settings-catalog";
import { StudioContext, type StudioContextValue } from "../src/lib/store";
import {
  NATIVE_NOTIFICATIONS_PREF_KEY,
  readNativeNotificationsEnabled,
  resetNativeNotificationsForTests,
} from "../src/lib/v3/native-notifications";
import { resolveStartupLocation } from "../src/lib/v3/workspace-state";

function createJsonRes(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function makeAdminUser(overrides: Partial<User> = {}): User {
  return {
    id: "u-admin",
    username: "producer",
    displayName: "叶导演",
    roleTitle: "制作人",
    role: "admin",
    isActive: true,
    allProjects: true,
    mustChangePassword: false,
    permissions: [
      "view",
      "discuss",
      "task_manage",
      "project_manage",
      "governance_manage",
      "user_manage",
    ],
    createdAt: 1_765_000_000_000,
    ...overrides,
  };
}

function makeBuiltinRecords(): StudioPluginRecord[] {
  const now = 1_765_000_000_000;
  const builtin = BUILTIN_STUDIO_PLUGIN_MANIFESTS.map((manifest) => ({
    manifest,
    installed: true,
    enabled: true,
    status: "active" as const,
    config: {},
    installedAt: now,
    updatedAt: now,
  }));
  const browserRecord: StudioPluginRecord = {
    manifest: {
      id: BUILTIN_BROWSER_PLUGIN_ID,
      name: "内置浏览器",
      description: "在辅助面板内嵌本地浏览器",
      version: "1.0.0",
      author: "GameStudio",
      icon: "globe",
      kind: "tool",
      source: "local",
      engineTypes: [],
      capabilities: ["browser"],
      tags: ["浏览器"],
      priority: 220,
      defaultInstalled: true,
      defaultEnabled: true,
      removable: false,
      previewSubdirs: [],
      settingsSchema: [],
    },
    installed: true,
    enabled: true,
    status: "active",
    config: {},
    installedAt: now,
    updatedAt: now,
  };
  return [browserRecord, ...builtin];
}

function makeMockStudioContext(
  overrides: Partial<StudioContextValue> = {},
): StudioContextValue {
  return {
    authStatus: "authenticated",
    user: makeAdminUser(),
    setUser: vi.fn(),
    projects: [
      {
        id: "p-1",
        name: "StarRunner",
        slug: "star-runner",
        status: "active",
        engineType: "web",
        description: "",
        priority: 80,
        defaultWorkspaceMode: "shared_locked",
        baseBranch: "main",
        gitRemote: "origin",
        artifactRetentionDays: 30,
        settings: {},
        createdAt: 1_765_000_000_000,
        updatedAt: 1_765_000_000_000,
      } as StudioContextValue["projects"][number],
    ],
    selectedProjectId: "p-1",
    setSelectedProjectId: vi.fn(),
    activeTab: "settings",
    setActiveTab: vi.fn(),
    theme: "dark",
    toggleTheme: vi.fn(),
    studioThemeId: "studio-quiet-dark",
    studioTheme: {} as StudioContextValue["studioTheme"],
    setStudioTheme: vi.fn(),
    resetStudioTheme: vi.fn(),
    notificationsEnabled: true,
    setNotificationsEnabled: vi.fn(),
    sendShortcut: "enter",
    setSendShortcut: vi.fn(),
    col1DefaultMode: "rail",
    setCol1DefaultMode: vi.fn(),
    runtimeStatus: null,
    studioSettings: {
      dispatcherAgent: "opencode2",
      dispatcherModel: "",
      workerAgent: "opencode2",
      workerModel: "",
      outputLanguage: "zh-CN",
      trustLevel: "key_decisions",
      maxAutoHealRounds: 2,
      fastPathEnabled: true,
      tierT1Model: "",
      tierT2Model: "",
      tierT3Model: "",
      dailyBudgetUsd: 12,
      workerStallTimeoutSec: 900,
      evolutionMode: "approval_required",
      maxConcurrentWorkers: 3,
      mergeAutoL0: true,
      mergeStrategy: "no_ff",
      taskRouting: {} as NonNullable<StudioContextValue["studioSettings"]>["taskRouting"],
      modelFallbackPolicy: { ...DEFAULT_MODEL_FALLBACK_POLICY },
      updatedAt: 1_765_000_000_000,
    },
    orgFeatureFlags: {
      org_member_templates_v1: true,
      org_work_items_board_v1: true,
      org_gantt_view_v1: true,
      org_memory_freshness_v1: true,
      org_multi_bot_v1: true,
      org_cross_project_v1: true,
    } as StudioContextValue["orgFeatureFlags"],
    refreshOrgFeatureFlags: vi.fn().mockResolvedValue(undefined),
    setStudioSettingsSnapshot: vi.fn(),
    studioPlugins: makeBuiltinRecords(),
    refreshStudioPlugins: vi.fn().mockResolvedValue(undefined),
    setStudioPluginsSnapshot: vi.fn(),
    subscriptionUsage: null,
    setSubscriptionUsageSnapshot: vi.fn(),
    settingsSection: "general",
    setSettingsSection: vi.fn(),
    settingsAnchorId: null,
    clearSettingsAnchorId: vi.fn(),
    can: () => true,
    loadingData: false,
    refreshAll: vi.fn().mockResolvedValue(undefined),
    refreshRuntimeAndDispatch: vi.fn().mockResolvedValue(undefined),
    triggerServerRestart: vi.fn().mockResolvedValue(undefined),
    triggerSelfRebuildAndRestart: vi.fn().mockResolvedValue(undefined),
    triggerClientUiReload: vi.fn(),
    accountModalOpen: false,
    setAccountModalOpen: vi.fn(),
    createProjectModalOpen: false,
    createProjectModalTab: "idea",
    setCreateProjectModalOpen: vi.fn(),
    setCreateProjectModalTab: vi.fn(),
    openProjectChat: vi.fn(),
    openGameStudio: vi.fn(),
    reopenOnboarding: vi.fn().mockResolvedValue(undefined),
    logout: vi.fn().mockResolvedValue(undefined),
    connectionChannel: "local",
    connectionSwitching: false,
    switchConnectionChannel: vi.fn().mockResolvedValue(undefined),
    lanDiscoveryStatus: null,
    refreshLanDiscoveryStatus: vi.fn().mockResolvedValue(undefined),
    approveLanPairing: vi.fn().mockResolvedValue(undefined),
    rejectLanPairing: vi.fn().mockResolvedValue(undefined),
    revokePairedDevice: vi.fn().mockResolvedValue(undefined),
    canGoBackNavigation: false,
    goBackNavigation: vi.fn(),
    runners: [],
    ...overrides,
  } as StudioContextValue;
}

function installAppFetchMock(options: {
  plugins: StudioPluginRecord[];
  user?: User;
  onPatchPlugin?: (pluginId: string, body: Record<string, unknown>) => void;
}) {
  let currentPlugins = structuredClone(options.plugins);
  const currentUser = options.user ?? makeAdminUser();
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(
        typeof input === "string" ? input : input.toString(),
        "http://127.0.0.1:3900",
      );
      const method = (init?.method ?? "GET").toUpperCase();
      const p = url.pathname;
      if (p === "/api/auth/me") {
        return createJsonRes({ user: currentUser, producerMemberId: "m-admin" });
      }
      if (p === "/api/plugins" && method === "GET") {
        return createJsonRes({ plugins: structuredClone(currentPlugins) });
      }
      if (p.startsWith("/api/plugins/") && method === "PATCH") {
        const pluginId = decodeURIComponent(p.slice("/api/plugins/".length));
        const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
        options.onPatchPlugin?.(pluginId, body);
        currentPlugins = currentPlugins.map((rec) =>
          rec.manifest.id === pluginId
            ? {
                ...rec,
                ...(typeof body.enabled === "boolean" ? { enabled: body.enabled } : {}),
                ...(typeof body.installed === "boolean" ? { installed: body.installed } : {}),
                status:
                  (typeof body.enabled === "boolean" ? body.enabled : rec.enabled)
                    ? "active"
                    : "disabled",
              }
            : rec,
        );
        const updated = currentPlugins.find((r) => r.manifest.id === pluginId);
        return createJsonRes({ plugin: updated });
      }
      if (p === "/api/studio/settings") {
        return createJsonRes({
          settings: {
            dispatcherAgent: "opencode2",
            dispatcherModel: "",
            workerAgent: "opencode2",
            workerModel: "",
            outputLanguage: "zh-CN",
            trustLevel: "key_decisions",
            maxAutoHealRounds: 2,
            fastPathEnabled: true,
            dailyBudgetUsd: 12,
            workerStallTimeoutSec: 900,
            evolutionMode: "approval_required",
            maxConcurrentWorkers: 3,
            mergeAutoL0: true,
            mergeStrategy: "no_ff",
            modelFallbackPolicy: { ...DEFAULT_MODEL_FALLBACK_POLICY },
            updatedAt: 1_765_000_000_000,
          },
        });
      }
      if (p === "/api/projects") return createJsonRes({ projects: [] });
      if (p === "/api/dispatch/overview") return createJsonRes({ projects: [], pendingDecisions: [] });
      if (p === "/api/inbox") return createJsonRes({ blockers: [], gates: [] });
      if (p === "/api/runtime/providers") return createJsonRes({ driverName: "acp", providers: [] });
      if (p === "/api/runtime/status") return createJsonRes({ status: { available: true, appRunning: true, reachable: true, driverName: "acp", hosts: [], agents: [], providers: [] } });
      if (p === "/api/relay/config") {
        return createJsonRes({
          config: {
            enabled: false,
            relayUrl: "",
            nodeId: "n1",
            nodeName: "GS",
            allowInsecureLan: false,
            hasRelaySecret: false,
            hasClientToken: false,
            endpointUrl: null,
            status: { state: "disabled", latencyMs: null, lastError: null, connectedAt: null },
          },
        });
      }
      if (p === "/api/lan/status") {
        return createJsonRes({ enabled: false, udpPort: 39010, mdnsActive: false, serverName: "GS", pendingRequests: [], pairedDevices: [] });
      }
      if (p === "/api/client/connect-info") {
        return createJsonRes({ localUrl: "http://127.0.0.1:3900", lanUrls: [], recommendedMobileUrl: null, relay: null });
      }
      if (p === "/api/updates/status") {
        return createJsonRes({ serverVersion: "0.8.1", channel: "stable", hasDesktopLatest: false, hasMobileManifest: false, history: [] });
      }
      if (p === "/api/org/templates" || p === "/api/member-templates") {
        return createJsonRes({ templates: [], archetypes: [] });
      }
      if (p === "/api/org/members" || p === "/api/studio/members") {
        return createJsonRes({ members: [] });
      }
      return createJsonRes({});
    }),
  );
}

describe("R7 Track 2 · Settings Center Reorg, Plugin Unification & Cleanup", () => {
  beforeEach(() => {
    window.localStorage.clear();
    delete (window as unknown as Record<string, unknown>).Capacitor;
    defaultMarkdownPluginRegistry.resetEnabledState();
    resetNativeNotificationsForTests();
  });

  afterEach(() => {
    cleanup();
    delete (window as unknown as Record<string, unknown>).Capacitor;
    defaultMarkdownPluginRegistry.resetEnabledState();
    resetNativeNotificationsForTests();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("1. organizes catalog into 3 groups × 12 sections, keeps CLI 与模型 untouched, and merges markdown search keywords into plugin-store", () => {
    expect(SETTINGS_GROUPS.map((g) => ({ id: g.id, label: g.label }))).toEqual([
      { id: "preferences", label: "偏好" },
      { id: "agents", label: "AI 与团队" },
      { id: "connections", label: "扩展与系统" },
    ]);

    expect(SETTINGS_GROUPS.map((g) => [...g.sectionIds])).toEqual([
      ["general", "appearance", "account"],
      ["models", "dispatch", "quotas", "templates", "studio_members"],
      ["plugins", "channels", "network", "updates"],
    ]);
    expect(SETTINGS_SECTIONS.map((s) => s.id)).toEqual(
      SETTINGS_GROUPS.flatMap((g) => [...g.sectionIds]),
    );

    expect(SETTINGS_SECTION_BY_ID.models.label).toBe("CLI 与模型");
    expect(SETTINGS_SECTION_BY_ID.models.description).toContain("能力矩阵");

    expect(normalizeSettingsSection("members")).toBe("templates");
    expect(normalizeSettingsSection("member_templates")).toBe("templates");
    expect(normalizeSettingsSection("efficiency")).toBe("quotas");
    expect(normalizeSettingsSection("studio-members")).toBe("studio_members");
    expect(normalizeSettingsSection("org-channels")).toBe("channels");
    expect(normalizeSettingsSection("org_policy")).toBe("templates");
    expect(
      resolveSettingsSectionForAnchor("settings-markdown-plugins-section"),
    ).toBe("plugins");

    for (const kw of ["mermaid", "katex", "渲染", "音视频", "代码高亮"]) {
      const hits = searchSettingsCatalog(kw);
      expect(
        hits.some((h) => h.sectionId === "plugins" && h.anchorId === "plugin-store"),
        `Expected keyword "${kw}" to match plugins#plugin-store`,
      ).toBe(true);
    }
    expect(searchSettingsCatalog("专业工程视图")).toEqual([]);
  });

  it("2. syncs server markdown_renderer plugin states to defaultMarkdownPluginRegistry and migrates legacy localStorage overrides once for governance_manage users", async () => {
    const serverPlugins = makeBuiltinRecords().map((rec) =>
      rec.manifest.id === MARKDOWN_DIAGRAM_PLUGIN_ID
        ? { ...rec, enabled: false, status: "disabled" as const }
        : rec,
    );
    window.localStorage.setItem(
      MARKDOWN_PLUGINS_STORAGE_KEY,
      JSON.stringify({ [MARKDOWN_MATH_PLUGIN_ID]: false }),
    );
    const patchCalls: Array<{ pluginId: string; body: Record<string, unknown> }> = [];
    installAppFetchMock({
      plugins: serverPlugins,
      onPatchPlugin: (pluginId, body) => patchCalls.push({ pluginId, body }),
    });

    const { unmount } = render(<App />);

    await waitFor(() => {
      expect(patchCalls).toEqual([
        { pluginId: MARKDOWN_MATH_PLUGIN_ID, body: { enabled: false } },
      ]);
    });
    await waitFor(() => {
      expect(window.localStorage.getItem(MARKDOWN_PLUGINS_STORAGE_KEY)).toBeNull();
      expect(defaultMarkdownPluginRegistry.isEnabled(MARKDOWN_DIAGRAM_PLUGIN_ID)).toBe(false);
      expect(defaultMarkdownPluginRegistry.isEnabled(MARKDOWN_MATH_PLUGIN_ID)).toBe(false);
    });
    unmount();

    // Non-governance user must NOT issue PATCH /api/plugins/*
    defaultMarkdownPluginRegistry.resetEnabledState();
    window.localStorage.setItem(
      MARKDOWN_PLUGINS_STORAGE_KEY,
      JSON.stringify({ [MARKDOWN_MATH_PLUGIN_ID]: false }),
    );
    const restrictedPatches: Array<{ pluginId: string; body: Record<string, unknown> }> = [];
    installAppFetchMock({
      plugins: serverPlugins,
      user: makeAdminUser({ role: "member", permissions: ["view", "discuss"] }),
      onPatchPlugin: (pluginId, body) => restrictedPatches.push({ pluginId, body }),
    });
    render(<App />);
    await waitFor(() => {
      expect(defaultMarkdownPluginRegistry.isEnabled(MARKDOWN_DIAGRAM_PLUGIN_ID)).toBe(false);
    });
    expect(restrictedPatches).toEqual([]);
  });

  it("3. removes legacy #settings-markdown-plugins-section and renders all 9 unified plugins inside PluginStoreSection", async () => {
    render(
      <StudioContext.Provider
        value={makeMockStudioContext({ settingsSection: "plugins" })}
      >
        <StudioSettingsView />
      </StudioContext.Provider>,
    );

    const storeCard = await screen.findByTestId("settings-plugin-store-card");
    expect(screen.queryByTestId("settings-markdown-plugins-card")).toBeNull();
    expect(document.getElementById("settings-markdown-plugins-section")).toBeNull();
    expect(within(storeCard).getAllByTestId(/^plugin-store-item-/)).toHaveLength(9);

    // P1-1 regression guard: clicking 注册启用 with empty required fields must not call registerStudioPlugin
    const regSpy = vi.spyOn(api, "registerStudioPlugin");
    fireEvent.click(within(storeCard).getByTestId("plugin-store-open-register-btn"));
    const regDialog = await screen.findByTestId("plugin-register-dialog");
    expect(within(regDialog).getByTestId("plugin-register-submit")).toHaveAttribute(
      "form",
      "plugin-register-form",
    );
    expect(within(regDialog).getByTestId("plugin-register-submit")).toHaveAttribute(
      "type",
      "submit",
    );
    fireEvent.click(within(regDialog).getByTestId("plugin-register-submit"));
    expect(regSpy).not.toHaveBeenCalled();
  });

  it("4. thoroughly removes proMode toggle, help tip, CommandPalette legacy entries, and CreateProjectModal proMode branches", async () => {
    const user = userEvent.setup();
    const { unmount } = render(
      <StudioContext.Provider
        value={makeMockStudioContext({ settingsSection: "general" })}
      >
        <StudioSettingsView />
      </StudioContext.Provider>,
    );

    expect(screen.queryByTestId("pro-mode-toggle")).toBeNull();
    expect(screen.queryByTestId("settings-help-pro-views")).toBeNull();
    unmount();

    const { unmount: u2 } = render(
      <StudioContext.Provider value={makeMockStudioContext()}>
        <CommandPalette open={true} onClose={vi.fn()} />
      </StudioContext.Provider>,
    );
    expect(screen.queryByTestId("palette-item-board")).toBeNull();
    expect(screen.queryByTestId("palette-item-chats")).toBeNull();
    expect(screen.queryByTestId("palette-item-dashboard")).toBeNull();
    u2();

    const openProjectChat = vi.fn();
    const openGameStudio = vi.fn();
    const createCraftSpy = vi
      .spyOn(api, "createCraftProject")
      .mockResolvedValue({
        project: { id: "p-new", name: "Nova", slug: "nova" },
      } as never);
    const legacyIdeaSpy = vi.spyOn(api, "createProjectFromIdea");

    render(
      <StudioContext.Provider
        value={makeMockStudioContext({
          createProjectModalOpen: true,
          createProjectModalTab: "idea",
          openProjectChat,
          openGameStudio,
        })}
      >
        <CreateProjectModal />
      </StudioContext.Provider>,
    );

    const ideaInput = await screen.findByPlaceholderText(/用大白话描述玩法/);
    await user.type(ideaInput, "做一个横版像素肉鸽");
    await user.click(screen.getByRole("button", { name: "创建项目" }));
    await waitFor(() => {
      expect(createCraftSpy).toHaveBeenCalledTimes(1);
    });
    expect(legacyIdeaSpy).not.toHaveBeenCalled();
    expect(openProjectChat).toHaveBeenCalledWith("p-new");
    expect(openGameStudio).not.toHaveBeenCalled();
  });

  it("5. preserves MemberTemplatesView & StudioMembersPanel while removing 6 dead orgFeatureFlags, redundant jump rows, empty budget shell, mobile duplicates & discussions startup branch", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "listMemberTemplates").mockResolvedValue({
      templates: [],
      archetypes: [],
    } as never);
    vi.spyOn(api, "listStudioMembers").mockResolvedValue({ members: [] } as never);

    const { unmount } = render(
      <StudioContext.Provider
        value={makeMockStudioContext({ settingsSection: "templates" })}
      >
        <StudioSettingsView />
      </StudioContext.Provider>,
    );
    expect(screen.getByTestId("settings-member-templates-card")).toBeInTheDocument();
    expect(screen.queryByTestId("settings-open-member-templates-btn")).toBeNull();
    await user.click(screen.getByTestId("settings-members-advanced-toggle"));
    for (const deadId of [
      "settings-org-templates-toggle",
      "settings-org-board-toggle",
      "settings-org-gantt-toggle",
      "settings-org-memory-freshness-toggle",
      "settings-org-multi-bot-toggle",
      "settings-org-cross-project-toggle",
    ]) {
      expect(screen.queryByTestId(deadId)).toBeNull();
    }
    unmount();

    const { unmount: u2 } = render(
      <StudioContext.Provider
        value={makeMockStudioContext({ settingsSection: "studio_members" })}
      >
        <StudioSettingsView />
      </StudioContext.Provider>,
    );
    expect(screen.getByTestId("settings-studio-members-card")).toBeInTheDocument();
    u2();

    const { unmount: u3 } = render(
      <StudioContext.Provider
        value={makeMockStudioContext({ settingsSection: "quotas" })}
      >
        <StudioSettingsView />
      </StudioContext.Provider>,
    );
    expect(screen.queryByTestId("settings-org-budget-link-card")).toBeNull();
    expect(screen.queryByTestId("settings-quotas-go-members-btn")).toBeNull();
    u3();

    render(
      <MobileSettingsHome
        displayName="叶导演"
        username="producer"
        roleLabel="管理员"
        connectionLabel="在线"
        usage={null}
        onOpenQuota={vi.fn()}
        onOpenSettings={vi.fn()}
        onOpenAccountModal={vi.fn()}
        onRefreshAll={vi.fn()}
        onLogout={vi.fn()}
      />,
    );
    expect(screen.queryByTestId("mobile-me-member-templates")).toBeNull();
    expect(screen.queryByTestId("mobile-me-account-security")).toBeNull();
    expect(screen.getAllByTestId(/^mobile-settings-group-/)).toHaveLength(3);

    expect(
      resolveStartupLocation({
        pref: "last_location",
        savedTab: "discussions",
        lastProjectId: "p-1",
        projects: [{ id: "p-1", status: "active" }],
      }),
    ).toEqual({ activeTab: "chat", projectId: "p-1", viewMode: "overview" });
    expect(
      resolveStartupLocation({
        pref: "last_location",
        savedTab: "global_discussions",
        lastProjectId: null,
        projects: [],
      }),
    ).toEqual({ activeTab: "global_board", projectId: "all", viewMode: "overview" });
  });

  it("6. unifies notification toggle across Web and Capacitor native runtime", async () => {
    const user = userEvent.setup();
    const requestPermissions = vi.fn(async () => ({ display: "granted" }));
    (window as unknown as Record<string, unknown>).Capacitor = {
      isNativePlatform: () => true,
      getPlatform: () => "ios",
      Plugins: {
        LocalNotifications: {
          checkPermissions: vi.fn(async () => ({ display: "prompt" })),
          requestPermissions,
          schedule: vi.fn(async () => ({ notifications: [] })),
          cancel: vi.fn(async () => undefined),
        },
      },
    };
    installAppFetchMock({ plugins: makeBuiltinRecords() });

    render(<App />);
    await user.click(await screen.findByTestId("account-menu-trigger"));
    await user.click(await screen.findByTestId("nav-settings"));

    const toggle = await screen.findByTestId("settings-notifications-toggle");
    expect(toggle).toHaveAttribute("aria-checked", "false");
    await user.click(toggle);
    await waitFor(() => {
      expect(requestPermissions).toHaveBeenCalledTimes(1);
      expect(readNativeNotificationsEnabled()).toBe(true);
      expect(window.localStorage.getItem("gamestudio_notifications_enabled")).toBe("1");
      expect(window.localStorage.getItem(NATIVE_NOTIFICATIONS_PREF_KEY)).toBe("1");
    });
  });

  it("7. collapses Relay details & desktop connect overrides on network, hides metered toggle on desktop & collapses mirror/rollback on updates, and shares AccountProfileForm", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "getRelayConfig").mockResolvedValue({
      config: {
        enabled: false,
        relayUrl: "",
        nodeId: "n1",
        nodeName: "GS",
        allowInsecureLan: false,
        hasRelaySecret: false,
        endpointUrl: null,
        updatedAt: 1_765_000_000_000,
        status: {
          state: "disabled",
          connectedAt: null,
          lastError: null,
          reconnectAttempts: 0,
          latencyMs: null,
          activeHttpRequests: 0,
          activeWsConnections: 0,
        },
      },
    });
    vi.spyOn(api, "getClientConnectInfo").mockResolvedValue({
      localUrl: "http://127.0.0.1:3900",
      lanUrls: [],
      recommendedMobileUrl: null,
      relay: null,
    } as never);

    const { unmount } = render(
      <StudioContext.Provider
        value={makeMockStudioContext({ settingsSection: "network" })}
      >
        <StudioSettingsView />
      </StudioContext.Provider>,
    );
    expect(await screen.findByTestId("relay-enabled-toggle")).toBeInTheDocument();
    expect(screen.queryByTestId("relay-url-input")).toBeNull();
    expect(screen.queryByTestId("relay-node-id-input")).toBeNull();
    expect(screen.queryByTestId("relay-secret-input")).toBeNull();
    expect(screen.queryByTestId("settings-app-server-url")).toBeNull();

    await user.click(screen.getByTestId("settings-connect-advanced-toggle"));
    expect(screen.getByTestId("settings-app-server-url")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("relay-enabled-toggle"));
    expect(await screen.findByTestId("relay-config-details")).toBeInTheDocument();
    expect(screen.getByTestId("relay-url-input")).toBeInTheDocument();
    unmount();

    // Updates page on desktop: no metered warning, mirror/rollback collapsed
    const { unmount: u2 } = render(
      <StudioContext.Provider
        value={makeMockStudioContext({ settingsSection: "updates" })}
      >
        <StudioSettingsView />
      </StudioContext.Provider>,
    );
    expect(await screen.findByTestId("update-settings-card")).toBeInTheDocument();
    expect(screen.queryByTestId("update-metered-toggle")).toBeNull();
    expect(screen.queryByTestId("update-mirror-url-input")).toBeNull();
    await user.click(screen.getByTestId("update-sources-rollback-toggle"));
    expect(screen.getByTestId("update-mirror-url-input")).toBeInTheDocument();
    u2();

    // Account page + modal share unified labels and dynamic 36 avatar copy
    const { unmount: u3 } = render(
      <StudioContext.Provider
        value={makeMockStudioContext({ settingsSection: "account" })}
      >
        <StudioSettingsView />
      </StudioContext.Provider>,
    );
    expect(screen.getByTestId("settings-user-profile-form")).toBeInTheDocument();
    expect(screen.getByTestId("settings-profile-display-name-input")).toBeInTheDocument();
    expect(screen.getByTestId("settings-profile-role-title-input")).toBeInTheDocument();
    expect(screen.getByText(/36 款风格 A 统一职业头像/)).toBeInTheDocument();
    u3();

    render(
      <StudioContext.Provider
        value={makeMockStudioContext({ accountModalOpen: true })}
      >
        <AccountSecurityModal />
      </StudioContext.Provider>,
    );
    expect(screen.getByTestId("account-modal-role-title-input")).toBeInTheDocument();
    expect(screen.getByText("显示名称")).toBeInTheDocument();
  });
});

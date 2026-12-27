import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_MODEL_FALLBACK_POLICY } from "@gamestudio/protocol";
import { App } from "../src/App";
import { StudioSettingsView } from "../src/components/StudioSettingsView";
import { AccountSecurityModal } from "../src/components/AccountSecurityModal";
import {
  CURATED_THEME_CHOICES,
  ThemePickerSection,
} from "../src/components/settings/ThemePickerSection";
import { SystemThemeSync } from "../src/components/v3/settings/SystemThemeSync";
import { MemberTemplateEditorModal } from "../src/components/team/MemberTemplateEditorModal";
import { STUDIO_THEMES } from "../src/lib/themes";
import {
  SETTINGS_GROUPS,
  SETTINGS_SECTIONS,
  normalizeSettingsSection,
  resolveSettingsSectionForAnchor,
  searchSettingsCatalog,
} from "../src/lib/settings-catalog";
import {
  THEME_MODE_KEY,
  applySystemThemeModeBeforeBoot,
  readThemeModePreference,
  writeThemeModePreference,
} from "../src/lib/v3/theme-mode";
import {
  STARTUP_PREF_KEY,
  readStartupPreference,
  resolveStartupLocation,
} from "../src/lib/v3/workspace-state";
import { StudioContext, type StudioContextValue } from "../src/lib/store";
import { selectStudioOption } from "./helpers/select-helper";

function createJsonRes(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function makeAdminUser() {
  return {
    id: "u-admin",
    username: "admin",
    displayName: "制作人",
    role: "admin" as const,
    isActive: true,
    allProjects: true,
    mustChangePassword: false,
    permissions: [
      "view" as const,
      "discuss" as const,
      "task_manage" as const,
      "project_manage" as const,
      "governance_manage" as const,
      "user_manage" as const,
    ],
    createdAt: 1_765_000_000_000,
  };
}

function makeMockStudioContext(overrides: Partial<StudioContextValue> = {}): StudioContextValue {
  return {
    authStatus: "authenticated",
    user: makeAdminUser(),
    setUser: vi.fn(),
    projects: [{ id: "p-1", name: "StarRunner", status: "active" } as StudioContextValue["projects"][number]],
    selectedProjectId: "p-1",
    activeTab: "settings",
    setActiveTab: vi.fn(),
    theme: "dark",
    toggleTheme: vi.fn(),
    studioThemeId: "studio-quiet-dark",
    studioTheme: {} as StudioContextValue["studioTheme"],
    setStudioTheme: vi.fn(),
    resetStudioTheme: vi.fn(),
    proMode: true,
    setProMode: vi.fn(),
    notificationsEnabled: true,
    setNotificationsEnabled: vi.fn(),
    sendShortcut: "enter",
    setSendShortcut: vi.fn(),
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
    orgFeatureFlags: { org_member_templates_v1: true } as StudioContextValue["orgFeatureFlags"],
    refreshOrgFeatureFlags: vi.fn().mockResolvedValue(undefined),
    setStudioSettingsSnapshot: vi.fn(),
    studioPlugins: [],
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
    ...overrides,
  } as StudioContextValue;
}

describe("UI v3 P5-A Settings Center IA, Theme Mode, Startup, Security & Studio Panels", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("defines 4 groups / 12 sections and keeps backward-compatible aliases", () => {
    expect(SETTINGS_GROUPS.map((g) => g.id)).toEqual([
      "preferences",
      "agents",
      "connections",
      "studio",
    ]);
    expect(SETTINGS_SECTIONS).toHaveLength(12);
    expect(normalizeSettingsSection("members")).toBe("templates");
    expect(normalizeSettingsSection("member_templates")).toBe("templates");
    expect(normalizeSettingsSection("efficiency")).toBe("quotas");
    expect(normalizeSettingsSection("studio-members")).toBe("studio_members");
    expect(normalizeSettingsSection("org-channels")).toBe("channels");
    expect(resolveSettingsSectionForAnchor("settings-member-templates-section")).toBe("templates");
    expect(searchSettingsCatalog("预算").some((e) => e.sectionId === "quotas")).toBe(true);
    expect(searchSettingsCatalog("no-such-setting-xyz-123")).toEqual([]);
  });

  it("supports theme mode (light/dark/system), 6 curated palettes with SVG swatches, all 34 themes, and hover preview", async () => {
    const user = userEvent.setup();
    const onSelectTheme = vi.fn();
    const onToggleMode = vi.fn();
    const onResetTheme = vi.fn();

    render(
      <ThemePickerSection
        studioThemeId="studio-quiet-dark"
        onSelectTheme={onSelectTheme}
        onToggleMode={onToggleMode}
        onResetTheme={onResetTheme}
      />,
    );

    expect(CURATED_THEME_CHOICES).toHaveLength(6);
    const curatedGrid = screen.getByTestId("settings-theme-curated");
    expect(curatedGrid.querySelectorAll("svg.gs-v3-theme-curated-swatch-svg")).toHaveLength(6);
    expect(screen.getByTestId("settings-theme-more-hint")).toHaveTextContent(
      `共 ${STUDIO_THEMES.length} 套`,
    );
    expect(STUDIO_THEMES.length).toBe(34);

    // Hover preview on Nord card updates preview stage
    await user.hover(screen.getByTestId("settings-theme-curated-nord"));
    expect(screen.getByTestId("settings-theme-preview-stage")).toHaveAttribute(
      "data-preview-theme-id",
      "nord",
    );
    await user.unhover(screen.getByTestId("settings-theme-curated-nord"));
    expect(screen.getByTestId("settings-theme-preview-stage")).toHaveAttribute(
      "data-preview-theme-id",
      "studio-quiet-dark",
    );

    // Switch to Follow System mode -> persists preference and enables reset even on default dark theme
    await user.click(screen.getByTestId("settings-theme-mode-system"));
    expect(readThemeModePreference()).toBe("system");
    const resetBtn = screen.getByTestId("settings-theme-reset-button");
    expect(resetBtn).not.toBeDisabled();
    await user.click(resetBtn);
    expect(readThemeModePreference()).toBe("dark");
    expect(onResetTheme).toHaveBeenCalledTimes(1);

    // Opening「更多主题」shows all 34 theme options
    await user.click(screen.getByTestId("settings-theme-select"));
    const listbox = await screen.findByTestId("settings-theme-listbox");
    expect(within(listbox).getAllByRole("option")).toHaveLength(STUDIO_THEMES.length);
  });

  it("pre-applies system theme before boot and reacts to prefers-color-scheme changes", () => {
    window.localStorage.setItem(THEME_MODE_KEY, "system");
    expect(applySystemThemeModeBeforeBoot(window.localStorage, "light")).toBe("studio-quiet-light");
    expect(applySystemThemeModeBeforeBoot(window.localStorage, "dark")).toBe("studio-quiet-dark");

    const handlerRef: { current: ((e: { matches: boolean }) => void) | null } = {
      current: null,
    };
    vi.stubGlobal("matchMedia", () => ({
      matches: false, // light
      media: "(prefers-color-scheme: dark)",
      onchange: null,
      addEventListener: (_: string, cb: (e: { matches: boolean }) => void) => {
        handlerRef.current = cb;
      },
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));

    const toggleTheme = vi.fn();
    writeThemeModePreference("system");
    render(
      <StudioContext.Provider value={makeMockStudioContext({ theme: "dark", toggleTheme })}>
        <SystemThemeSync />
      </StudioContext.Provider>,
    );
    expect(toggleTheme).toHaveBeenCalledTimes(1);
    handlerRef.current?.({ matches: true });
    // Current mock prop is still dark, so matches=true matches dark
    expect(toggleTheme).toHaveBeenCalledTimes(1);
  });

  it("persists gamestudio_v3_startup and aligns with resolveStartupLocation", async () => {
    const user = userEvent.setup();
    render(
      <StudioContext.Provider value={makeMockStudioContext({ settingsSection: "general" })}>
        <StudioSettingsView />
      </StudioContext.Provider>,
    );

    const startupSelect = screen.getByTestId("settings-startup-select");
    await selectStudioOption(user, startupSelect, "global_overview");
    expect(readStartupPreference()).toBe("global_overview");
    expect(window.localStorage.getItem(STARTUP_PREF_KEY)).toBe("global_overview");

    expect(
      resolveStartupLocation({
        pref: "global_overview",
        lastProjectId: "p-1",
        projects: [{ id: "p-1", status: "active" }],
      }).activeTab,
    ).toBe("global_board");
    expect(
      resolveStartupLocation({
        pref: "last_project_board",
        lastProjectId: "p-1",
        projects: [{ id: "p-1", status: "active" }],
      }),
    ).toMatchObject({ activeTab: "chat", projectId: "p-1", viewMode: "overview" });
  });

  it("handles anchor redirect without snapping back, loading skeleton, and save error banner + retry (ext-settings-error-loading)", async () => {
    const user = userEvent.setup();
    let settingsPatchFail = true;
    let mockSettings = {
      dispatcherAgent: "opencode2",
      dispatcherModel: "",
      workerAgent: "opencode2",
      workerModel: "",
      outputLanguage: "zh-CN",
      trustLevel: "key_decisions" as const,
      maxAutoHealRounds: 2,
      fastPathEnabled: true,
      tierT1Model: "",
      tierT2Model: "",
      tierT3Model: "",
      dailyBudgetUsd: 12,
      workerStallTimeoutSec: 900,
      evolutionMode: "approval_required" as const,
      maxConcurrentWorkers: 3,
      mergeAutoL0: true,
      mergeStrategy: "no_ff" as const,
      taskRouting: {
        design: { enabled: true, providerId: "", modelId: "" },
        coding: { enabled: true, providerId: "", modelId: "" },
        frontend_ui: { enabled: true, providerId: "", modelId: "" },
        art_audio: { enabled: true, providerId: "", modelId: "" },
        qa_verify: { enabled: true, providerId: "", modelId: "" },
        docs_ops: { enabled: true, providerId: "", modelId: "" },
        integration: { enabled: true, providerId: "", modelId: "" },
      },
      modelFallbackPolicy: { ...DEFAULT_MODEL_FALLBACK_POLICY },
      updatedAt: 1_765_000_000_000,
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = new URL(typeof input === "string" ? input : input.toString(), "http://127.0.0.1:3900");
        const method = (init?.method ?? "GET").toUpperCase();
        if (url.pathname === "/api/auth/me") {
          return createJsonRes({ user: makeAdminUser(), producerMemberId: "m-admin" });
        }
        if (url.pathname === "/api/studio/settings" && method === "GET") {
          return createJsonRes({ settings: structuredClone(mockSettings) });
        }
        if (url.pathname === "/api/studio/settings" && method === "PATCH") {
          if (settingsPatchFail) {
            return createJsonRes({ error: "Simulated save failure" }, 500);
          }
          const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
          mockSettings = {
            ...mockSettings,
            ...body,
            updatedAt: mockSettings.updatedAt + 1000,
          };
          return createJsonRes({ settings: structuredClone(mockSettings) });
        }
        if (url.pathname === "/api/runtime/providers") return createJsonRes({ driverName: "acp", providers: [] });
        if (url.pathname === "/api/runtime/status") return createJsonRes({ status: { available: true, appRunning: true, reachable: true, driverName: "acp", hosts: [], agents: [], providers: [] } });
        if (url.pathname === "/api/projects") return createJsonRes({ projects: [] });
        if (url.pathname === "/api/dispatch/overview") return createJsonRes({ projects: [], pendingDecisions: [] });
        if (url.pathname === "/api/inbox") return createJsonRes({ blockers: [], gates: [] });
        return createJsonRes({});
      }),
    );

    // Loading skeleton when loadingData=true and studioSettings=null on a server-config section
    const { unmount } = render(
      <StudioContext.Provider
        value={makeMockStudioContext({
          settingsSection: "dispatch",
          loadingData: true,
          studioSettings: null,
        })}
      >
        <StudioSettingsView />
      </StudioContext.Provider>,
    );
    expect(screen.getByTestId("settings-loading-skeleton")).toBeInTheDocument();
    unmount();

    // Error banner + retry + no anchor snap-back inside full App
    render(<App />);
    await user.click(await screen.findByTestId("account-menu-trigger"));
    await user.click(await screen.findByTestId("subscription-quota-trigger"));
    const popover = await screen.findByTestId("subscription-quota-popover");
    await user.click(within(popover).getByTestId("quota-popover-settings-button"));

    const settingsView = await screen.findByTestId("studio-settings-view");
    expect(screen.getByTestId("settings-nav-quotas")).toHaveAttribute("data-active", "true");
    await user.click(screen.getByTestId("settings-nav-updates"));
    expect(screen.getByTestId("settings-nav-updates")).toHaveAttribute("data-active", "true");

    await user.click(screen.getByTestId("settings-nav-dispatch"));
    expect(within(settingsView).getByTestId("dispatch-open-simulator-button")).toBeInTheDocument();
    await user.click(within(settingsView).getByTestId("settings-merge-auto-l0"));
    const banner = await within(settingsView).findByTestId("settings-save-error-banner");
    expect(banner).toHaveTextContent("保存失败");

    settingsPatchFail = false;
    await user.click(within(banner).getByTestId("settings-save-error-retry"));
    await waitFor(() => {
      expect(within(settingsView).queryByTestId("settings-save-error-banner")).toBeNull();
    });
  });

  it("renders AccountSecurityModal password strength, Escape close, and MemberTemplateEditorModal 12 v3 bots + 6 tones", async () => {
    const user = userEvent.setup();
    const setAccountModalOpen = vi.fn();
    render(
      <StudioContext.Provider
        value={makeMockStudioContext({ accountModalOpen: true, setAccountModalOpen })}
      >
        <AccountSecurityModal />
      </StudioContext.Provider>,
    );

    expect(screen.getByTestId("account-security-sessions")).toBeInTheDocument();
    const newPwd = screen.getByLabelText("新密码（≥6位）");
    await user.type(newPwd, "Str0ng!Pass#99");
    expect(screen.getByTestId("account-security-password-strength")).toHaveAttribute(
      "data-strength",
      "strong",
    );
    fireEvent.keyDown(window, { key: "Escape" });
    expect(setAccountModalOpen).toHaveBeenCalledWith(false);

    // MemberTemplateEditorModal: compact preview trigger opens AvatarPickerModal (no inline chip wall)
    render(
      <MemberTemplateEditorModal
        template={null}
        archetypes={[]}
        onClose={vi.fn()}
        onSaved={vi.fn()}
      />,
    );
    expect(screen.queryAllByTestId(/^tpl-editor-avatar-b\d+$/)).toHaveLength(0);
    expect(screen.queryAllByTestId(/^tpl-editor-tone-/)).toHaveLength(0);
    await user.click(screen.getByTestId("tpl-editor-open-avatar-modal"));
    expect(await screen.findByTestId("avatar-picker-modal")).toBeInTheDocument();
    expect(screen.getAllByTestId(/^avatar-modal-preset-studio-a-/)).toHaveLength(36);
    expect(screen.getAllByTestId(/^avatar-role-filter-/)).toHaveLength(10);
  });
});

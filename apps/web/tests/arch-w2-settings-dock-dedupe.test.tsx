import fs from "node:fs";
import path from "node:path";
import { act, fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  BUILTIN_BROWSER_PLUGIN_ID,
  BUILTIN_STUDIO_PLUGIN_MANIFESTS,
  DEFAULT_MODEL_FALLBACK_POLICY,
  USER_AVATAR_MAX_BYTES,
  type Project,
  type StudioPluginRecord,
  type User,
} from "@gamestudio/protocol";
import { AccountProfileForm } from "../src/components/settings/AccountProfileForm";
import { StudioSettingsView } from "../src/components/StudioSettingsView";
import { RightDockHost } from "../src/components/right-dock/RightDockHost";
import { RIGHT_DOCK_OPEN_MAIN_EVENT } from "../src/components/right-dock/RightDockShellBridge";
import { ensureBuiltinRightDockPanesRegistered } from "../src/components/right-dock/registerBuiltinPanes";
import { MobileHyperlinkSheet } from "../src/components/v3/mobile/MobileHyperlinkSheet";
import { MobileProjectSwitcherSheet } from "../src/components/v3/mobile/MobileProjectSwitcherSheet";
import { MobileSettingsHome } from "../src/components/v3/mobile/MobileSettingsHome";
import { ProjectSwitcherPopover } from "../src/components/v3/shell/ProjectSwitcherPopover";
import { ToastProvider } from "../src/components/ui/Toast";
import { ApiError, api } from "../src/lib/api";
import {
  SETTINGS_GROUPS,
  SETTINGS_SECTIONS,
  preloadAllSettingsSections,
} from "../src/lib/settings-catalog";
import type { RightDockTab } from "../src/lib/right-dock";
import {
  dispatchRightDockOpenMain,
  resolveRightDockFallbackOpenInMain,
  useRightDockOpenMainListener,
  type RightDockOpenMainRouterDeps,
} from "../src/lib/right-dock/use-right-dock-host";
import { StudioContext, type StudioContextValue } from "../src/lib/store";
import {
  ENGINE_LABELS,
  formatProjectStatusLabel,
  getMobileProjectBadgeTone,
  getProjectBadgeToneClass,
  getProjectInitial,
} from "../src/lib/v3/project-presentation";
import { useCurrentUserAvatarActions } from "../src/lib/v3/use-current-user-avatar-actions";
import {
  matchesAllProjectsQuery,
  resetCreatorStudioOpenForTests,
  sortAndFilterProjects,
} from "../src/lib/v3/use-project-switcher";

const WEB_ROOT = path.resolve(__dirname, "..");
const NOW = 1_766_900_000_000;

function makeUser(overrides: Partial<User> = {}): User {
  return {
    id: "u-w2",
    username: "director",
    displayName: "林导演",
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
    createdAt: NOW,
    ...overrides,
  };
}

function makeProject(overrides: Partial<Project> & { id: string; name: string; slug: string }): Project {
  return {
    description: "",
    engineType: "web",
    priority: 50,
    status: "active",
    defaultWorkspaceMode: "shared_locked",
    baseBranch: "main",
    gitRemote: "origin",
    artifactRetentionDays: 30,
    settings: {},
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

function makeBuiltinPlugins(): StudioPluginRecord[] {
  const builtin = BUILTIN_STUDIO_PLUGIN_MANIFESTS.map((manifest) => ({
    manifest,
    installed: true,
    enabled: true,
    status: "active" as const,
    config: {},
    installedAt: NOW,
    updatedAt: NOW,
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
    installedAt: NOW,
    updatedAt: NOW,
  };
  return [browserRecord, ...builtin];
}

function makeStudioContext(overrides: Partial<StudioContextValue> = {}): StudioContextValue {
  const proj = makeProject({ id: "p-1", name: "StarRunner", slug: "star-runner", engineType: "unity", priority: 90 });
  return {
    authStatus: "authenticated",
    user: makeUser(),
    setUser: vi.fn(),
    projects: [proj],
    selectedProjectId: proj.id,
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
    runtimeStatus: { available: true, appRunning: true, reachable: true, driverName: "acp", hosts: [], agents: [], providers: [] },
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
      updatedAt: NOW,
    },
    setStudioSettingsSnapshot: vi.fn(),
    studioPlugins: makeBuiltinPlugins(),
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
    rightDockOpen: false,
    rightDockTabs: [],
    activeRightDockTabId: null,
    activeRightDockTab: null,
    rightDockWide: false,
    effectiveRightPanelWidth: 400,
    rightPanelMaxAllowed: 680,
    setRightPanelWidth: vi.fn(),
    resetRightPanelWidth: vi.fn(),
    openRightDockPane: vi.fn(() => "tab-new"),
    activateRightDockTab: vi.fn(),
    closeRightDockTab: vi.fn(),
    closeAllRightDockTabs: vi.fn(),
    openRightDock: vi.fn(),
    closeRightDock: vi.fn(),
    toggleRightDockWide: vi.fn(),
    updateRightDockTab: vi.fn(),
    openProjectView: vi.fn(),
    openTaskReport: vi.fn(),
    openCreativeReport: vi.fn(),
    openKnowledgeDoc: vi.fn(),
    openWorkerLiveSession: vi.fn(),
    openSettings: vi.fn(),
    ...overrides,
  } as unknown as StudioContextValue;
}

describe("Arch W2-2: Settings Center Section Registry & Shell Slimming", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({}), { status: 200, headers: { "Content-Type": "application/json" } })),
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("binds loadComponent to all 12 R7 sections across 3 groups and resolves every lazy module", async () => {
    expect(SETTINGS_GROUPS.map((g) => g.id)).toEqual(["preferences", "agents", "connections"]);
    expect(SETTINGS_SECTIONS).toHaveLength(12);
    for (const sec of SETTINGS_SECTIONS) {
      expect(typeof sec.loadComponent).toBe("function");
      const loaded = await sec.loadComponent();
      expect(typeof loaded.default).toBe("function");
    }
    await expect(preloadAllSettingsSections()).resolves.toBeUndefined();
  });

  it("slims StudioSettingsView.tsx below 450 LOC with zero inline section body switches", () => {
    const src = fs.readFileSync(path.join(WEB_ROOT, "src/components/StudioSettingsView.tsx"), "utf8");
    const loc = src.split(/\r?\n/).length;
    expect(loc).toBeLessThan(450);
    expect(src).not.toMatch(/\{section === "(general|appearance|account|models|dispatch|quotas|templates|studio_members|plugins|channels|network|updates)"\s*&&/);
  });

  it("preserves models, templates, studio_members, and plugins (9 unified plugins) behavior and testids", async () => {
    vi.spyOn(api, "listMemberTemplates").mockResolvedValue({ templates: [], archetypes: [] } as never);
    vi.spyOn(api, "listStudioMembers").mockResolvedValue({ members: [] } as never);
    await preloadAllSettingsSections();

    const { unmount: u1 } = render(
      <StudioContext.Provider value={makeStudioContext({ settingsSection: "models" })}>
        <StudioSettingsView />
      </StudioContext.Provider>,
    );
    expect(await screen.findByTestId("settings-open-model-picker")).toBeInTheDocument();
    expect(screen.queryByTestId("pro-mode-toggle")).toBeNull();
    u1();

    const { unmount: u2 } = render(
      <StudioContext.Provider value={makeStudioContext({ settingsSection: "templates" })}>
        <StudioSettingsView />
      </StudioContext.Provider>,
    );
    expect(await screen.findByTestId("settings-member-templates-card")).toBeInTheDocument();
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
    u2();

    const { unmount: u3 } = render(
      <StudioContext.Provider value={makeStudioContext({ settingsSection: "studio_members" })}>
        <StudioSettingsView />
      </StudioContext.Provider>,
    );
    expect(await screen.findByTestId("settings-studio-members-card")).toBeInTheDocument();
    u3();

    render(
      <StudioContext.Provider value={makeStudioContext({ settingsSection: "plugins" })}>
        <StudioSettingsView />
      </StudioContext.Provider>,
    );
    const storeCard = await screen.findByTestId("settings-plugin-store-card");
    expect(document.getElementById("settings-markdown-plugins-section")).toBeNull();
    expect(within(storeCard).getAllByTestId(/^plugin-store-item-/)).toHaveLength(9);
  });
});

describe("Arch W2-2: Shared useCurrentUserAvatarActions hook", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("validates and updates profile fields via updateProfile and handles ApiError", async () => {
    const updatedUser = makeUser({ displayName: "新导演", roleTitle: "总策划" });
    const updateMeSpy = vi.spyOn(api, "updateMe").mockResolvedValue({ user: updatedUser, producerMemberId: "m-1" });
    const onUserUpdated = vi.fn();
    const onNotice = vi.fn();
    const onError = vi.fn();

    const { result } = renderHook(() =>
      useCurrentUserAvatarActions({ onUserUpdated, onNotice, onError }),
    );

    await act(async () => {
      const res = await result.current.updateProfile({ displayName: "  ", showUsername: true, username: "dir" });
      expect(res).toBeNull();
    });
    expect(onError).toHaveBeenCalledWith("显示名称不能为空");

    await act(async () => {
      const res = await result.current.updateProfile({ displayName: "新导演", roleTitle: "  ", showUsername: true, username: "dir2" });
      expect(res).toEqual(updatedUser);
    });
    expect(updateMeSpy).toHaveBeenCalledWith({ username: "dir2", displayName: "新导演", roleTitle: null });
    expect(onUserUpdated).toHaveBeenCalledWith(updatedUser);
    expect(onNotice).toHaveBeenCalledWith("个人资料已更新");

    updateMeSpy.mockRejectedValueOnce(new ApiError(500, "SERVER_ERROR", "更新失败"));
    await act(async () => {
      const res = await result.current.updateProfile({ displayName: "测试" });
      expect(res).toBeNull();
    });
    expect(result.current.error).toBe("更新失败");
  });

  it("accepts Style A 36-avatar IDs, rejects invalid IDs, validates uploads, and resets avatar", async () => {
    const updateMeSpy = vi.spyOn(api, "updateMe").mockResolvedValue({ user: makeUser(), producerMemberId: "m-1" });
    const uploadSpy = vi.spyOn(api, "uploadMyAvatar").mockResolvedValue({ user: makeUser() } as never);
    const resetSpy = vi.spyOn(api, "resetMyAvatar").mockResolvedValue({ user: makeUser() } as never);
    const onRefreshAll = vi.fn().mockResolvedValue(undefined);

    const { result } = renderHook(() => useCurrentUserAvatarActions({ onRefreshAll }));

    await act(async () => {
      expect(await result.current.applyAvatarPreset({ presetId: "invalid-id" as never, tone: "slate" })).toBe(false);
    });
    expect(result.current.error).toBe("无效的头像预设");
    expect(updateMeSpy).not.toHaveBeenCalled();

    await act(async () => {
      expect(await result.current.applyAvatarPreset({ presetId: "studio-a-art2d-1-fox-brush", tone: "slate" })).toBe(true);
      expect(await result.current.applyAvatarPreset({ presetId: "studio-a-engineer-3-penguin-laptop", tone: "slate" })).toBe(true);
    });
    expect(updateMeSpy).toHaveBeenCalledWith({ avatarId: "studio-a-art2d-1-fox-brush", avatarTone: "slate" });
    expect(updateMeSpy).toHaveBeenCalledWith({ avatarId: "studio-a-engineer-3-penguin-laptop", avatarTone: "slate" });

    const badMime = new File(["x"], "a.gif", { type: "image/gif" });
    await act(async () => {
      expect(await result.current.uploadAvatar(badMime)).toBe(false);
    });
    expect(result.current.error).toBe("仅支持 PNG、JPEG 或 WEBP 格式图片");

    const hugeFile = new File([new Uint8Array(USER_AVATAR_MAX_BYTES + 1)], "big.png", { type: "image/png" });
    await act(async () => {
      expect(await result.current.uploadAvatar(hugeFile)).toBe(false);
    });
    expect(result.current.error).toBe("头像图片不能超过 2MB");

    const okFile = new File([new Uint8Array(128)], "ok.png", { type: "image/png" });
    await act(async () => {
      expect(await result.current.uploadAvatar(okFile)).toBe(true);
    });
    expect(uploadSpy).toHaveBeenCalledWith(okFile);

    await act(async () => {
      expect(await result.current.resetAvatar()).toBe(true);
    });
    expect(resetSpy).toHaveBeenCalledTimes(1);
    expect(onRefreshAll).toHaveBeenCalledTimes(4);
  });

  it("drives AccountProfileForm and MobileSettingsHome while keeping R6 non-clickable header avatar", async () => {
    const user = userEvent.setup();
    const updateMeSpy = vi.spyOn(api, "updateMe").mockResolvedValue({
      user: makeUser({ displayName: "叶总", roleTitle: "总监" }),
      producerMemberId: "m-1",
    });
    const onUserUpdated = vi.fn();

    const { unmount } = render(
      <AccountProfileForm
        user={makeUser()}
        onUserUpdated={onUserUpdated}
        formTestId="pf"
        displayNameInputTestId="pf-name"
        roleTitleInputTestId="pf-role"
        saveButtonTestId="pf-save"
      />,
    );
    await user.clear(screen.getByTestId("pf-name"));
    await user.type(screen.getByTestId("pf-name"), "叶总");
    await user.click(screen.getByTestId("pf-save"));
    await waitFor(() => expect(updateMeSpy).toHaveBeenCalledTimes(1));
    unmount();

    render(
      <MobileSettingsHome
        displayName="林导演"
        username="director"
        roleLabel="管理员"
        avatarId="studio-a-producer-1-otter-headset"
        connectionLabel="已连接"
        usage={null}
        onOpenQuota={vi.fn()}
        onOpenSettings={vi.fn()}
        onOpenAccountModal={vi.fn()}
        onRefreshAll={vi.fn()}
        onLogout={vi.fn()}
      />,
    );
    const headerAvatar = screen.getByTestId("mobile-me-header-avatar");
    expect(headerAvatar.tagName).not.toBe("BUTTON");
    fireEvent.click(headerAvatar);
    expect(screen.queryByTestId("avatar-picker-modal")).toBeNull();
    expect(screen.getByTestId("mobile-me-avatar-btn")).toHaveAttribute("data-avatar-settings-entry", "explicit");
  });
});

describe("Arch W2-2: Shared RightDock & MobileHyperlinkSheet Host", () => {
  const originalWidth = window.innerWidth;

  beforeEach(() => {
    ensureBuiltinRightDockPanesRegistered();
    Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: 1440 });
  });

  afterEach(() => {
    Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: originalWidth });
    vi.restoreAllMocks();
  });

  function makeRouterDeps(): RightDockOpenMainRouterDeps {
    return {
      projects: [makeProject({ id: "p-1", name: "Star", slug: "star" })],
      selectedProjectId: "p-1",
      openProjectView: vi.fn(),
      openTaskReport: vi.fn(),
      openCreativeReport: vi.fn(),
      openKnowledgeDoc: vi.fn(),
      openWorkerLiveSession: vi.fn(),
      openSettings: vi.fn(),
      setActiveTab: vi.fn(),
      v3: {
        enterProjectBoard: vi.fn(),
        enterProjectComm: vi.fn(),
        setProjectTeamSection: vi.fn(),
      } as never,
    };
  }

  it("routes all 14 targets through unified dispatchRightDockOpenMain", () => {
    const deps = makeRouterDeps();
    const highlightSpy = vi.fn();
    const openSpy = vi.spyOn(window, "open").mockReturnValue(null);
    window.addEventListener("gs:board-highlight-work-item", highlightSpy);

    dispatchRightDockOpenMain({ target: "board", projectId: "p-1", boardView: "list", itemId: "wi-1" }, deps);
    expect(deps.v3?.enterProjectBoard).toHaveBeenCalledWith("p-1", { view: "list", itemId: "wi-1", navigationMode: "drill" });
    expect(highlightSpy).toHaveBeenCalledTimes(1);

    dispatchRightDockOpenMain({ target: "board", projectId: "p-1", planId: "plan-1" }, deps);
    expect(deps.openCreativeReport).toHaveBeenCalledWith("plan-1", "p-1", { mode: "fullpage", navigationMode: "drill" });

    dispatchRightDockOpenMain({ target: "reports", projectId: "p-1", taskId: "t-1" }, deps);
    expect(deps.openTaskReport).toHaveBeenCalledWith("t-1", "p-1", { navigationMode: "drill", target: "center" });

    dispatchRightDockOpenMain({ target: "knowledge", projectId: "p-1", path: "docs/a.md" }, deps);
    expect(deps.openKnowledgeDoc).toHaveBeenCalledWith("docs/a.md", "p-1", { navigationMode: "drill", target: "center" });

    dispatchRightDockOpenMain({ target: "worker_session", projectId: "p-1", jobId: "j-1" }, deps);
    expect(deps.openWorkerLiveSession).toHaveBeenCalledWith("j-1", { projectId: "p-1", target: "center" });

    dispatchRightDockOpenMain({ target: "comm_member", projectId: "p-1", memberId: "m-1" }, deps);
    expect(deps.v3?.enterProjectComm).toHaveBeenCalledWith("p-1", { navigationMode: "drill", selection: { kind: "member", memberId: "m-1" } });

    dispatchRightDockOpenMain({ target: "comm_thread", projectId: "p-1", threadId: "th-1" }, deps);
    expect(deps.v3?.enterProjectComm).toHaveBeenCalledWith("p-1", { navigationMode: "drill", selection: { kind: "group", threadId: "th-1" } });

    dispatchRightDockOpenMain({ target: "team", projectId: "p-1", teamSection: "costs" }, deps);
    expect(deps.v3?.setProjectTeamSection).toHaveBeenCalledWith("p-1", "costs");

    dispatchRightDockOpenMain({ target: "preview", projectId: "p-1" }, deps);
    dispatchRightDockOpenMain({ target: "skills", projectId: "p-1" }, deps);
    dispatchRightDockOpenMain({ target: "settings", settingsSection: "plugins", settingsAnchor: "plugin-store" }, deps);
    dispatchRightDockOpenMain({ target: "triage" }, deps);
    dispatchRightDockOpenMain({ target: "global_board" }, deps);
    dispatchRightDockOpenMain({ target: "studio" }, deps);
    dispatchRightDockOpenMain({ target: "external_url", url: "https://example.com" }, deps);
    dispatchRightDockOpenMain({ target: "external_url", url: "javascript:alert(1)" }, deps);

    expect(openSpy).toHaveBeenCalledTimes(1);
    expect(openSpy).toHaveBeenCalledWith("https://example.com", "_blank", "noopener,noreferrer");
    window.removeEventListener("gs:board-highlight-work-item", highlightSpy);
  });

  it("resolves fallback open-in-main actions for builtin pane kinds and returns null for trace/image_viewer", () => {
    const deps = makeRouterDeps();
    const cases: Array<{ kind: RightDockTab["kind"]; payload: Record<string, unknown>; expectAction: boolean }> = [
      { kind: "work_item", payload: { projectId: "p-1", itemId: "w1" }, expectAction: true },
      { kind: "task_report", payload: { projectId: "p-1", taskId: "t1" }, expectAction: true },
      { kind: "knowledge_doc", payload: { projectId: "p-1", path: "docs/x.md" }, expectAction: true },
      { kind: "worker_session", payload: { projectId: "p-1", jobId: "j1" }, expectAction: true },
      { kind: "file_diff", payload: { projectId: "p-1", taskId: "t1" }, expectAction: true },
      { kind: "dag_task", payload: { projectId: "p-1" }, expectAction: true },
      { kind: "member_profile", payload: { projectId: "p-1", memberId: "m1" }, expectAction: true },
      { kind: "bot_turn_replay", payload: { projectId: "p-1" }, expectAction: true },
      { kind: "org_thread", payload: { projectId: "p-1", threadId: "th1" }, expectAction: true },
      { kind: "creative_plan", payload: { projectId: "p-1", planId: "pl1" }, expectAction: true },
      { kind: "project_overview", payload: { projectId: "p-1" }, expectAction: true },
      { kind: "game_preview", payload: { projectId: "p-1" }, expectAction: true },
      { kind: "needs_you_queue", payload: {}, expectAction: true },
      { kind: "global_queue", payload: {}, expectAction: true },
      { kind: "browser", payload: { url: "https://example.com" }, expectAction: true },
      { kind: "connectors", payload: {}, expectAction: true },
      { kind: "capability_run", payload: {}, expectAction: true },
      { kind: "plugin", payload: {}, expectAction: true },
      { kind: "trace", payload: { projectId: "p-1" }, expectAction: false },
      { kind: "image_viewer", payload: { src: "a.png" }, expectAction: false },
    ];
    for (const c of cases) {
      const tab: RightDockTab = { id: `tab-${c.kind}`, kind: c.kind, singletonKey: null, payload: c.payload, openedAt: NOW };
      const action = resolveRightDockFallbackOpenInMain(tab, deps, { defaultNavigationMode: "peer" });
      if (c.expectAction) {
        expect(action, `expected action for ${c.kind}`).not.toBeNull();
      } else {
        expect(action, `expected null for ${c.kind}`).toBeNull();
      }
    }
  });

  it("dispatches RIGHT_DOCK_OPEN_MAIN_EVENT only once even when two hosts mount simultaneously", () => {
    const deps1 = makeRouterDeps();
    const deps2 = makeRouterDeps();
    function DualHosts() {
      useRightDockOpenMainListener(deps1, { enabled: true });
      useRightDockOpenMainListener(deps2, { enabled: true });
      return null;
    }
    render(<DualHosts />);
    window.dispatchEvent(new CustomEvent(RIGHT_DOCK_OPEN_MAIN_EVENT, { detail: { target: "triage" } }));
    const totalCalls = (deps1.setActiveTab as ReturnType<typeof vi.fn>).mock.calls.length
      + (deps2.setActiveTab as ReturnType<typeof vi.fn>).mock.calls.length;
    expect(totalCalls).toBe(1);
  });

  it("keeps RightDockHost Scheme A tool rail, single close button, and non-directional labels", () => {
    const openTab: RightDockTab = { id: "tab-conn", kind: "connectors", singletonKey: "connectors", payload: {}, openedAt: NOW };
    render(
      <StudioContext.Provider
        value={makeStudioContext({
          rightDockOpen: true,
          rightDockTabs: [openTab],
          activeRightDockTabId: openTab.id,
          activeRightDockTab: openTab,
        })}
      >
        <ToastProvider>
          <RightDockHost inShellCard />
        </ToastProvider>
      </StudioContext.Provider>,
    );
    expect(screen.getByTestId("right-dock-tool-rail")).toBeInTheDocument();
    expect(screen.getByTestId("right-dock-close-btn")).toHaveAttribute("aria-label", "收起辅助面板");
    // Ensure MobileHyperlinkSheet export stays intact
    expect(typeof MobileHyperlinkSheet).toBe("function");
  });
});

describe("Arch W2-2: Project Switcher Presentation & Hook Deduplication", () => {
  beforeEach(() => {
    resetCreatorStudioOpenForTests();
  });

  it("provides deterministic ENGINE_LABELS, badge tone hashes, initials, and status labels", () => {
    expect(ENGINE_LABELS.unity).toBe("Unity");
    expect(ENGINE_LABELS.custom).toBe("工具");
    expect(getProjectBadgeToneClass("p-alpha")).toMatch(/^gs-v2-proj-badge-/);
    expect(getMobileProjectBadgeTone("p-alpha")).toMatch(/^gs-mob-badge-/);
    expect(getProjectBadgeToneClass("p-alpha")).toBe(getProjectBadgeToneClass("p-alpha"));
    expect(getProjectInitial({ name: "  star", slug: "s" })).toBe("S");
    expect(getProjectInitial({ name: "", slug: "ember" })).toBe("E");
    expect(getProjectInitial({ name: "", slug: "" })).toBe("P");
    expect(formatProjectStatusLabel(2, "active")).toBe("2 运行中");
    expect(formatProjectStatusLabel(0, "paused")).toBe("已暂停");
    expect(formatProjectStatusLabel(0, "active")).toBe("空闲");
  });

  it("sorts pinned + priority desc, filters by haystack, and matches all-projects row", () => {
    const p1 = makeProject({ id: "p-1", name: "Alpha", slug: "a", priority: 20, engineType: "unity" });
    const p2 = makeProject({ id: "p-2", name: "Beta", slug: "b", priority: 90, engineType: "godot" });
    const p3 = makeProject({ id: "p-3", name: "Gamma", slug: "g", priority: 60, description: "Rogue" });

    expect(sortAndFilterProjects([p1, p2, p3], ["p-1"], "").map((p) => p.id)).toEqual(["p-1", "p-2", "p-3"]);
    expect(sortAndFilterProjects([p1, p2, p3], [], "godot").map((p) => p.id)).toEqual(["p-2"]);
    expect(sortAndFilterProjects([p1, p2, p3], [], "rogue").map((p) => p.id)).toEqual(["p-3"]);
    expect(matchesAllProjectsQuery("")).toBe(true);
    expect(matchesAllProjectsQuery("全部")).toBe(true);
    expect(matchesAllProjectsQuery("ALL")).toBe(true);
    expect(matchesAllProjectsQuery("godot")).toBe(false);
  });

  it("preserves circular badges, all-projects row, and 创意工作室 adjacent to 新建项目 on desktop and mobile", () => {
    const projects = [makeProject({ id: "p-1", name: "星际", slug: "star", engineType: "unity", priority: 80 })];
    const { unmount } = render(
      <ProjectSwitcherPopover
        open={true}
        projects={projects}
        activeProjectId="p-1"
        pinnedProjectIds={[]}
        attentionById={{}}
        runningCountById={{}}
        onSelectProject={vi.fn()}
        onOpenAllProjects={vi.fn()}
        onCreateProject={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    const deskPop = screen.getByTestId("project-switcher-popover");
    expect(within(deskPop).getByTestId("project-switcher-all-projects").querySelector('[data-avatar-shape="circle"]')).toBeTruthy();
    expect(within(deskPop).getByTestId("project-switcher-creator-studio").nextElementSibling).toBe(
      within(deskPop).getByTestId("project-switcher-create-project"),
    );
    unmount();

    render(
      <MobileProjectSwitcherSheet
        open={true}
        onClose={vi.fn()}
        projects={projects}
        activeProjectId="p-1"
        canManageProjects={true}
        onSelectProject={vi.fn()}
        onOpenAllProjects={vi.fn()}
        onCreateProject={vi.fn()}
      />,
    );
    const mobSheet = screen.getByTestId("mobile-project-sheet");
    expect(within(mobSheet).getByTestId("mobile-project-sheet-all-projects").querySelector('[data-avatar-shape="circle"]')).toBeTruthy();
    expect(within(mobSheet).getByTestId("mobile-project-sheet-creator-studio").nextElementSibling).toBe(
      within(mobSheet).getByTestId("mobile-project-sheet-create-project"),
    );
  });
});

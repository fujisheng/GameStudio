import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_MODEL_FALLBACK_POLICY,
  type OrgMemberAutomation,
  type Project,
  type ProjectOrgMember,
  type User,
} from "@gamestudio/protocol";
import { StudioSettingsView } from "../src/components/StudioSettingsView";
import { filterAccessibleAutomationProjects } from "../src/components/v3/settings/SettingsProjectAutomationsSection";
import { api } from "../src/lib/api";
import { AUTOMATION_PROJECT_KEY } from "../src/lib/v3/workspace-state";
import { StudioContext, type StudioContextValue } from "../src/lib/store";
import { selectStudioOption } from "./helpers/select-helper";

const NOW = 1_766_500_000_000;

function makeProject(id: string, name: string, status: Project["status"] = "active"): Project {
  return {
    id,
    slug: id,
    name,
    description: "",
    engineType: "unity",
    priority: 50,
    status,
    defaultWorkspaceMode: "git_worktree",
    baseBranch: "main",
    gitRemote: "origin",
    artifactRetentionDays: 30,
    settings: {},
    createdAt: NOW,
    updatedAt: NOW,
  };
}

function makeMember(projectId: string, memberId: string, displayName: string): ProjectOrgMember {
  return {
    id: `pm-${projectId}-${memberId}`,
    projectId,
    memberId,
    kind: "bot",
    slug: memberId,
    displayName,
    userId: null,
    orgRole: "specialist",
    title: "机器人",
    reportsToMemberId: null,
    permissions: {} as ProjectOrgMember["permissions"],
    notifyPrefs: {},
    avatar: {},
    sourceTemplateId: null,
    sourceTemplateVersion: null,
    templateSnapshot: {},
    overrides: {},
    enabled: true,
    isActive: true,
    joinedAt: NOW,
  };
}

function makeAutomation(projectId: string, id: string, memberId: string, name: string): OrgMemberAutomation {
  return {
    id,
    projectId,
    memberId,
    name,
    description: "",
    triggerKind: "once",
    triggerConfig: { watchMergeMaxFixAttempts: 2 },
    precheck: { skipIfMemberPaused: true },
    actionKind: "post_message",
    actionConfig: {},
    enabled: true,
    status: "active",
    attempts: 0,
    maxAttempts: 100,
    cooldownSeconds: 60,
    maxRunsPerHour: 12,
    maxRunsPerDay: 48,
    lastRunAt: null,
    lastStatus: null,
    nextRunAt: null,
    createdAt: NOW,
    updatedAt: NOW,
  } as OrgMemberAutomation;
}

function makeUser(overrides: Partial<User> = {}): User {
  return {
    id: "u-admin",
    username: "admin",
    displayName: "制作人",
    role: "admin",
    isActive: true,
    allProjects: true,
    projectAccess: [],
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
    updatedAt: NOW,
    ...overrides,
  };
}

function makeStudioContext(overrides: Partial<StudioContextValue> = {}): StudioContextValue {
  return {
    authStatus: "authenticated",
    user: makeUser(),
    setUser: vi.fn(),
    projects: [
      makeProject("p-star", "星际幸存者"),
      makeProject("p-mist", "雾岛侦探社"),
    ],
    selectedProjectId: "p-star",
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
      updatedAt: NOW,
    },
    orgFeatureFlags: { org_member_templates_v1: true } as StudioContextValue["orgFeatureFlags"],
    refreshOrgFeatureFlags: vi.fn().mockResolvedValue(undefined),
    setStudioSettingsSnapshot: vi.fn(),
    studioPlugins: [],
    refreshStudioPlugins: vi.fn().mockResolvedValue(undefined),
    setStudioPluginsSnapshot: vi.fn(),
    subscriptionUsage: null,
    setSubscriptionUsageSnapshot: vi.fn(),
    settingsSection: "dispatch",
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
    members: [],
    orgTurnsVersionByProject: {},
    ...overrides,
  } as StudioContextValue;
}

describe("G-23 Settings project-scoped automations & cost guardrails", () => {
  beforeEach(() => {
    window.localStorage.clear();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  function mockProjectApis() {
    const membersSpy = vi
      .spyOn(api, "listProjectOrgMembers")
      .mockImplementation(
        async (projectId) =>
          ({
            members:
              projectId === "p-mist"
                ? [makeMember("p-mist", "bot-mist", "苏策划")]
                : [makeMember("p-star", "bot-star", "周程序")],
          }) as never,
      );
    const listAutoSpy = vi
      .spyOn(api, "listProjectAutomations")
      .mockImplementation(async (projectId) => ({
        automations:
          projectId === "p-mist"
            ? [makeAutomation("p-mist", "auto-mist", "bot-mist", "雾岛对话死路巡检")]
            : [makeAutomation("p-star", "auto-star", "bot-star", "星际合入监视")],
      }));
    const costsSpy = vi
      .spyOn(api, "getProjectOrgCosts")
      .mockImplementation(async (projectId) => ({
        projectId,
        windowDays: 7,
        coordinationCostUsd: projectId === "p-mist" ? 1.25 : 0.45,
        coordinationTurns: 2,
        coordinationTokens: 500,
        executionCostUsd: 0,
        executionTokens: 0,
        totalCostUsd: projectId === "p-mist" ? 1.25 : 0.45,
        overheadRatioPct: 100,
        heldTurns: 0,
        heldByReason: {},
        dailyBudgetUsd: 10,
        byMember: [],
        byItem: [],
      }) as never);
    const turnsSpy = vi
      .spyOn(api, "listProjectBotTurns")
      .mockResolvedValue({ turns: [], pool: null } as never);
    const guardrailsSpy = vi
      .spyOn(api, "getProjectOrgGuardrails")
      .mockImplementation(async (projectId) => ({
        config: {
          maxHopCount: 4,
          maxConsecutiveBotMessagesInThread: 6,
          maxTurnsPerBotPerHour: 30,
          maxTurnsPerBotPerDay: 300,
          defaultBotDailyTokens: 200000,
          defaultBotDailyUsd: 5,
          projectDailyBudgetUsd: projectId === "p-mist" ? 20 : 10,
          maxConsecutiveEmptyTurns: 3,
          ticketFailureCircuitBreakerThreshold: 3,
          suppressBotAckOnlyMessages: true,
          botPoolProjectConcurrency: 2,
          botPoolStudioConcurrency: 4,
          defaultAllowR2CodeSummary: false,
        },
        events:
          projectId === "p-mist"
            ? [
                {
                  id: "ev-mist",
                  projectId,
                  guardrailCode: "budget_warn",
                  severity: "warning",
                  summary: "雾岛预算接近阈值",
                  detail: {},
                  createdAt: NOW,
                },
              ]
            : [],
      }) as never);

    return { membersSpy, listAutoSpy, costsSpy, turnsSpy, guardrailsSpy };
  }

  it("switches projects, reloads automations/costs/guardrails without leaking previous project, and persists selection", async () => {
    const user = userEvent.setup();
    const spies = mockProjectApis();

    const { unmount } = render(
      <StudioContext.Provider value={makeStudioContext()}>
        <StudioSettingsView />
      </StudioContext.Provider>,
    );

    expect(screen.getByText("项目级自动化与成本护栏 · 选择项目")).toBeInTheDocument();
    expect(screen.getByTestId("settings-org-automations-scope-note")).toHaveTextContent(
      "按所选单个项目生效",
    );
    expect(await screen.findByText("星际合入监视")).toBeInTheDocument();
    expect(screen.getByTestId("org-automations-scope-badge")).toHaveTextContent("项目级 · 星际幸存者");
    expect(screen.getByTestId("org-cost-guardrails-scope-badge")).toHaveTextContent("项目级 · 星际幸存者");

    const selector = screen.getByTestId("settings-automation-project-select");
    await selectStudioOption(user, selector, "p-mist");

    expect(window.localStorage.getItem(AUTOMATION_PROJECT_KEY)).toBe("p-mist");
    expect(await screen.findByText("雾岛对话死路巡检")).toBeInTheDocument();
    expect(screen.queryByText("星际合入监视")).toBeNull();
    expect(await screen.findByText("雾岛预算接近阈值")).toBeInTheDocument();
    expect(spies.membersSpy).toHaveBeenCalledWith("p-mist");
    expect(spies.listAutoSpy).toHaveBeenCalledWith("p-mist");
    expect(spies.costsSpy).toHaveBeenCalledWith("p-mist", 7);
    expect(spies.turnsSpy).toHaveBeenCalledWith("p-mist", 30);
    expect(spies.guardrailsSpy).toHaveBeenCalledWith("p-mist", 30);

    // Remount restores persisted p-mist even though selectedProjectId is p-star
    unmount();
    spies.listAutoSpy.mockClear();
    render(
      <StudioContext.Provider value={makeStudioContext({ selectedProjectId: "p-star" })}>
        <StudioSettingsView />
      </StudioContext.Provider>,
    );
    expect(await screen.findByText("雾岛对话死路巡检")).toBeInTheDocument();
    expect(spies.listAutoSpy).toHaveBeenCalledWith("p-mist");
  });

  it("wires create, pause/resume, trigger, run history, and delete callbacks to existing APIs", async () => {
    mockProjectApis();
    const createSpy = vi
      .spyOn(api, "createProjectAutomation")
      .mockResolvedValue({ automation: makeAutomation("p-star", "auto-new", "bot-star", "每日检查") });
    const updateSpy = vi
      .spyOn(api, "updateProjectAutomation")
      .mockResolvedValue({ automation: { ...makeAutomation("p-star", "auto-star", "bot-star", "星际合入监视"), enabled: false } });
    const triggerSpy = vi
      .spyOn(api, "triggerProjectAutomation")
      .mockResolvedValue({ run: null });
    const runsSpy = vi
      .spyOn(api, "listProjectAutomationRuns")
      .mockResolvedValue({
        runs: [
          {
            id: "r-1",
            automationId: "auto-star",
            projectId: "p-star",
            triggerEvent: "manual",
            idempotencyKey: "k-1",
            status: "executed",
            summary: "触发完成",
            detail: {},
            createdAt: NOW,
          },
        ],
      } as never);
    const deleteSpy = vi
      .spyOn(api, "deleteProjectAutomation")
      .mockResolvedValue({ ok: true });

    render(
      <StudioContext.Provider value={makeStudioContext()}>
        <StudioSettingsView />
      </StudioContext.Provider>,
    );

    const row = await screen.findByTestId("automation-row-auto-star");
    fireEvent.change(screen.getByTestId("automation-name-input"), {
      target: { value: "每日检查" },
    });
    await waitFor(() => {
      expect(screen.getByTestId("automation-create-btn")).not.toBeDisabled();
    });
    fireEvent.click(screen.getByTestId("automation-create-btn"));
    await waitFor(() => {
      expect(createSpy).toHaveBeenCalledWith(
        "p-star",
        expect.objectContaining({ memberId: "bot-star", name: "每日检查" }),
      );
    });

    fireEvent.click(within(row).getByTestId("automation-more-auto-star"));
    fireEvent.click(await screen.findByTestId("automation-toggle-auto-star"));
    await waitFor(() => {
      expect(updateSpy).toHaveBeenCalledWith("p-star", "auto-star", { enabled: false });
    });

    fireEvent.click(within(row).getByTestId("automation-trigger-auto-star"));
    await waitFor(() => {
      expect(triggerSpy).toHaveBeenCalledWith("p-star", "auto-star");
    });

    fireEvent.click(within(row).getByTestId("automation-more-auto-star"));
    fireEvent.click(await screen.findByTestId("automation-runs-auto-star"));
    await waitFor(() => {
      expect(runsSpy).toHaveBeenCalledWith("p-star", "auto-star", 20);
      expect(screen.getByText(/触发完成/)).toBeInTheDocument();
    });

    fireEvent.click(within(row).getByTestId("automation-more-auto-star"));
    fireEvent.click(await screen.findByTestId("automation-delete-auto-star"));
    await waitFor(() => {
      expect(deleteSpy).toHaveBeenCalledWith("p-star", "auto-star");
    });
  });

  it("renders empty state when there are no active projects and skips API calls", () => {
    const spies = mockProjectApis();
    render(
      <StudioContext.Provider
        value={makeStudioContext({ projects: [makeProject("p-arch", "已归档", "archived")] })}
      >
        <StudioSettingsView />
      </StudioContext.Provider>,
    );

    expect(screen.getByTestId("settings-org-automations-empty")).toBeInTheDocument();
    expect(spies.membersSpy).not.toHaveBeenCalled();
    expect(spies.listAutoSpy).not.toHaveBeenCalled();
  });

  it("filters inaccessible projects via RBAC, ignores unauthorized persisted id, and shows no-permission state", async () => {
    const user = userEvent.setup();
    const spies = mockProjectApis();
    const allProjects = [
      makeProject("p-star", "星际幸存者"),
      makeProject("p-secret", "机密项目"),
    ];
    const limitedUser = makeUser({
      role: "member",
      allProjects: false,
      permissions: ["view"],
      projectAccess: [
        {
          id: "pa-1",
          userId: "u-admin",
          projectId: "p-star",
          permissionsOverride: null,
          createdAt: NOW,
        },
      ],
    });
    expect(
      filterAccessibleAutomationProjects(allProjects, limitedUser).map((p) => p.id),
    ).toEqual(["p-star"]);

    // Persisted unauthorized project id must fall back to p-star and never call p-secret
    window.localStorage.setItem(AUTOMATION_PROJECT_KEY, "p-secret");
    const { unmount } = render(
      <StudioContext.Provider
        value={makeStudioContext({
          user: limitedUser,
          projects: allProjects,
          can: (perm, projectId) =>
            perm === "view" && (!projectId || projectId === "p-star"),
        })}
      >
        <StudioSettingsView />
      </StudioContext.Provider>,
    );

    expect(await screen.findByText("星际合入监视")).toBeInTheDocument();
    expect(spies.listAutoSpy).toHaveBeenCalledWith("p-star");
    expect(spies.listAutoSpy).not.toHaveBeenCalledWith("p-secret");

    await user.click(screen.getByTestId("settings-automation-project-select"));
    const listbox = await screen.findByRole("listbox");
    expect(within(listbox).queryByText("机密项目")).toBeNull();
    expect(within(listbox).getByText("星际幸存者")).toBeInTheDocument();
    unmount();

    spies.listAutoSpy.mockClear();
    render(
      <StudioContext.Provider
        value={makeStudioContext({
          user: makeUser({ role: "member", allProjects: false, projectAccess: [] }),
          projects: allProjects,
          can: () => false,
        })}
      >
        <StudioSettingsView />
      </StudioContext.Provider>,
    );
    expect(screen.getByTestId("settings-org-automations-no-permission")).toBeInTheDocument();
    expect(spies.listAutoSpy).not.toHaveBeenCalled();
  });

  it("surfaces retryable error banner when loading project members fails", async () => {
    mockProjectApis();
    const membersSpy = vi
      .spyOn(api, "listProjectOrgMembers")
      .mockRejectedValueOnce(new Error("权限校验失败"))
      .mockResolvedValueOnce({
        members: [makeMember("p-star", "bot-star", "周程序")],
      } as never);

    render(
      <StudioContext.Provider value={makeStudioContext()}>
        <StudioSettingsView />
      </StudioContext.Provider>,
    );

    const errBanner = await screen.findByTestId("settings-org-automations-error");
    expect(errBanner).toHaveTextContent("权限校验失败");
    fireEvent.click(screen.getByTestId("settings-org-automations-retry"));
    await waitFor(() => {
      expect(screen.queryByTestId("settings-org-automations-error")).toBeNull();
    });
    expect(membersSpy).toHaveBeenCalledTimes(2);
  });
});

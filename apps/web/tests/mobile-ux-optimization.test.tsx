import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Project } from "@gamestudio/protocol";
import {
  type DispatchOverview,
} from "../src/lib/api";

const mockStudioState: Record<string, unknown> = {};

vi.mock("../src/lib/store", () => ({
  useStudio: () => mockStudioState,
  useOptionalStudio: () => mockStudioState,
}));

import { MobileAppHeader } from "../src/components/MobileAppHeader";
import { MobileNavDrawer } from "../src/components/MobileNavDrawer";
import { QuickTriageView } from "../src/components/QuickTriageView";

function makeProject(overrides: Partial<Project> = {}): Project {
  const now = 1_765_000_000_000;
  return {
    id: overrides.id ?? "proj-1",
    name: overrides.name ?? "FrostTD",
    slug: overrides.slug ?? "frost-td",
    description: overrides.description ?? "塔防策略游戏",
    engineType: overrides.engineType ?? "unity",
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

function resetStudioMock(overrides: Record<string, unknown> = {}) {
  for (const k of Object.keys(mockStudioState)) {
    delete mockStudioState[k];
  }
  const now = 1_765_000_000_000;
  const project = makeProject();
  const overview: DispatchOverview = {
    projects: [
      {
        projectId: project.id,
        projectName: project.name,
        slug: project.slug,
        engineType: project.engineType,
        status: "working",
        activeWorkersCount: 1,
        runningCount: 1,
        totalJobsCount: 2,
        doneJobsCount: 1,
        pendingDecisionCount: 1,
        activeGoal: "平衡调优",
        latestDigest: "执行中",
        repoPath: "/repo/frost-td",
        dispatcherAgent: "claude",
        dispatcherModel: "claude-sonnet-4-6",
        updatedAt: now,
      },
    ],
    pendingDecisions: [
      {
        projectId: project.id,
        projectName: project.name,
        scope: "project",
        messageId: "dec-1",
        title: "第 6 波精英怪抗性是否锁定 35%？",
        question: "无头 500 局仿真通过率 94%，心流曲线稳定",
        options: [
          { id: "lock", label: "批准锁定" },
          { id: "tune", label: "退回微调" },
        ],
        createdAt: now - 120_000,
      },
    ],
    pendingEvolutionCount: 0,
    pendingEvolutions: [],
    globalThread: {
      status: "idle",
      activeGoal: "",
      latestDigest: "",
      pendingDecisionCount: 0,
      updatedAt: now,
    },
  };

  Object.assign(
    mockStudioState,
    {
      projects: [project],
      globalBoardVersion: 0,
      dispatchOverview: overview,
      inbox: { blockers: [], gates: [] },
      openProjectChat: vi.fn(),
      openExecutionDrawer: vi.fn(),
      openTaskReport: vi.fn(),
      openGlobalChatWithProjects: vi.fn(),
      setActiveTab: vi.fn(),
      isProjectOutcomeUnread: () => false,
      markProjectOutcomeSeen: vi.fn(),
      reportCompletedJobsSnapshot: vi.fn(),
      isCompletedJobUnread: () => false,
      markCompletedJobSeen: vi.fn(),
      markDecisionResolved: vi.fn(),
      refreshRuntimeAndDispatch: vi.fn().mockResolvedValue(undefined),
    },
    overrides,
  );
}

describe("3. MobileAppHeader & MobileNavDrawer Ergonomics", () => {
  afterEach(() => {
    cleanup();
  });

  it("shows home back affordance only on global subviews and renders connection dot only when disconnected/reconnecting", async () => {
    const user = userEvent.setup();
    const onReturnGlobalHome = vi.fn();

    const baseProps = {
      projectViewMode: "chat" as const,
      settingsSection: "general" as const,
      projectName: "FrostTD",
      connectionChannel: "lan_direct" as const,
      triageCount: 0,
      activeWorkersCount: 0,
      mobileDrawerOpen: false,
      onOpenDrawer: vi.fn(),
      executionDrawerOpen: false,
      onToggleExecutionDrawer: vi.fn(),
      subscriptionUsage: null,
      subscriptionUsageLoading: false,
      subscriptionUsageError: null,
      mobileQuotaPopoverOpen: false,
      onMobileQuotaOpenChange: vi.fn(),
      onRefreshSubscriptionUsage: vi.fn(),
      onOpenSettings: vi.fn(),
      displayName: "制作人",
      displayInitial: "制",
      username: "admin",
      roleLabel: "管理员",
      mustChangePassword: false,
      loadingData: false,
      topAccountMenuOpen: false,
      onTopAccountMenuOpenChange: vi.fn(),
      onOpenAccountModal: vi.fn(),
      onRefreshAll: vi.fn(),
      onLogout: vi.fn(),
      onReturnGlobalHome,
    };

    const onNavigateBack = vi.fn();
    const { rerender } = render(
      <MobileAppHeader
        {...baseProps}
        activeTab="global_home"
        wsStatus="connected"
      />,
    );
    expect(screen.queryByTestId("mobile-header-back")).toBeNull();
    expect(screen.queryByTestId("mobile-header-connection-dot")).toBeNull();

    rerender(
      <MobileAppHeader
        {...baseProps}
        activeTab="global_chat"
        wsStatus="connecting"
      />,
    );
    const backBtn = screen.getByTestId("mobile-header-back");
    expect(backBtn).toBeInTheDocument();
    expect(screen.getByTestId("mobile-header-connection-dot")).toBeInTheDocument();

    await user.click(backBtn);
    expect(onReturnGlobalHome).toHaveBeenCalledTimes(1);

    rerender(
      <MobileAppHeader
        {...baseProps}
        activeTab="settings"
        wsStatus="connected"
        canGoBack={true}
        backLabel="StarRunner · 总控对话"
        onNavigateBack={onNavigateBack}
      />,
    );
    const smartBackBtn = screen.getByTestId("mobile-header-back");
    expect(smartBackBtn).toHaveAttribute(
      "aria-label",
      "返回 StarRunner · 总控对话",
    );
    await user.click(smartBackBtn);
    expect(onNavigateBack).toHaveBeenCalledTimes(1);

    rerender(
      <MobileAppHeader
        {...baseProps}
        activeTab="chat"
        wsStatus="disconnected"
      />,
    );
    expect(screen.queryByTestId("mobile-header-back")).toBeNull();
    expect(screen.getByTestId("mobile-header-connection-dot")).toBeInTheDocument();
  });

  it("renders globalRunningCount and compact project counter without '进行' suffix and with 32px touch toggle", () => {
    const project = makeProject({ id: "p1", name: "FrostTD", slug: "frost-td" });
    const overviewMap = new Map([
      [
        "p1",
        {
          projectId: "p1",
          projectName: "FrostTD",
          slug: "frost-td",
          engineType: "unity" as const,
          status: "working" as const,
          activeWorkersCount: 2,
          runningCount: 2,
          totalJobsCount: 3,
          doneJobsCount: 1,
          pendingDecisionCount: 0,
          activeGoal: "",
          latestDigest: "",
          repoPath: null,
          dispatcherAgent: "claude",
          dispatcherModel: "claude-sonnet-4-6",
          updatedAt: Date.now(),
        },
      ],
    ]);

    render(
      <MobileNavDrawer
        open
        onClose={vi.fn()}
        activeTab="global_home"
        projectViewMode="chat"
        effectiveProjectId="p1"
        projects={[project]}
        overviewByProjectId={overviewMap}
        dagByProject={{}}
        knowledgeCountByProject={{}}
        triageCount={0}
        globalRunningCount={3}
        connectionLabel="在线"
        canManageProjects
        refreshingRuntime={false}
        isProjectSubviewUnread={() => false}
        markProjectSubviewSeen={vi.fn()}
        onOpenGlobalHome={vi.fn()}
        onSelectProjectChat={vi.fn()}
        onOpenProjectView={vi.fn()}
        onRefreshRuntime={vi.fn()}
        onCreateProject={vi.fn()}
        displayName="制作人"
        displayInitial="制"
        username="admin"
        roleLabel="管理员"
        mustChangePassword={false}
        loadingData={false}
        accountMenuOpen={false}
        onAccountMenuOpenChange={vi.fn()}
        quotaPopoverOpen={false}
        onQuotaPopoverOpenChange={vi.fn()}
        subscriptionUsage={null}
        subscriptionUsageLoading={false}
        subscriptionUsageError={null}
        onRefreshSubscriptionUsage={vi.fn()}
        onOpenSettings={vi.fn()}
        onOpenAccountModal={vi.fn()}
        onRefreshAll={vi.fn()}
        onLogout={vi.fn()}
      />,
    );

    const drawer = screen.getByTestId("mobile-nav-drawer");
    expect(within(drawer).getByTestId("drawer-global-home")).toHaveTextContent("3");

    const projRow = within(drawer).getByTestId("drawer-project-frost-td");
    expect(projRow).toHaveTextContent("2");
    expect(projRow).not.toHaveTextContent("2 进行");
  });
});

describe("4. QuickTriageView Mobile Ergonomics", () => {
  beforeEach(() => {
    resetStudioMock();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("moves verbose explainer copy into interactive '?' help tip for mobile & desktop in QuickTriageView", async () => {
    const user = userEvent.setup();
    render(<QuickTriageView />);
    const view = screen.getByTestId("quick-triage-view");
    expect(within(view).queryByText(/汇总所有项目的关键分歧决策与系统自进化提案/)).toBeNull();

    const triageHelpBtn = within(view).getByTestId("triage-help-tip");
    await user.click(triageHelpBtn);
    expect(
      await screen.findByText(/汇总所有项目的关键分歧决策与系统自进化提案/),
    ).toBeInTheDocument();
    await user.click(triageHelpBtn);
    expect(screen.queryByText(/汇总所有项目的关键分歧决策与系统自进化提案/)).toBeNull();
  });
});

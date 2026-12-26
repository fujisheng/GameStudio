import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Project, StudioOverview } from "@gamestudio/protocol";
import { ToastProvider } from "../src/components/ui/Toast";
import { GlobalOverviewView } from "../src/components/v3/global/GlobalOverviewView";
import { NeedsYouQueuePane } from "../src/components/v3/global/NeedsYouQueuePane";
import { StudioContext, type StudioContextValue } from "../src/lib/store";
import { WorkspaceV3Provider } from "../src/lib/v3/workspace-context";
import * as overviewApi from "../src/lib/api-v3/overview";
import { api } from "../src/lib/api";

const NOW = 1_766_500_000_000;

function makeProject(id: string, slug: string, name: string, engineType: Project["engineType"] = "unity"): Project {
  return {
    id,
    slug,
    name,
    description: "",
    engineType,
    priority: 50,
    status: "active",
    defaultWorkspaceMode: "git_worktree",
    baseBranch: "main",
    gitRemote: "origin",
    artifactRetentionDays: 30,
    settings: {},
    createdAt: NOW,
    updatedAt: NOW,
  };
}

function makeOverviewFixture(filter: StudioOverview["filter"] = "all"): StudioOverview {
  const star: StudioOverview["projects"][number] = {
    pulse: {
      id: "p-star",
      projectId: "p-star",
      name: "星际幸存者",
      projectName: "星际幸存者",
      slug: "star",
      description: "肉鸽动作",
      engineType: "unity",
      projectStatus: "active",
      status: "needs_you",
      activeGoal: "M2",
      latestDigest: "武器合成公式已就绪，等你拍板。",
      repoPath: null,
      icon: null,
      color: null,
      active: true,
      runningCount: 3,
      queuedCount: 0,
      attentionCount: 2,
      doneTodayCount: 1,
      doneCount: 9,
      totalCount: 14,
      reportCount: 2,
      updatedAt: NOW,
    },
    milestone: { id: "m2", title: "M2 核心战斗闭环", progressPct: 64, dueAt: NOW + 86_400_000 * 4 },
    keyItem: { id: "wi-204", key: "WI-204", title: "武器合成数值平衡表", priority: "p0", status: "needs_you" },
    directorSnippet: { text: "武器合成公式已就绪，等你拍板。", at: NOW },
    runningMembers: [{ memberId: "b1", displayName: "周程序", kind: "bot", avatar: { presetId: "b02" } }],
    needsYouCount: 2,
    todaySpendUsd: 6.4,
    health: "attention",
  };
  const ember: StudioOverview["projects"][number] = {
    pulse: {
      id: "p-ember",
      projectId: "p-ember",
      name: "余烬纪元",
      projectName: "余烬纪元",
      slug: "ember",
      description: "战术卡牌",
      engineType: "web",
      projectStatus: "active",
      status: "working",
      activeGoal: "M3",
      latestDigest: "18 项回归全绿。",
      repoPath: null,
      icon: null,
      color: null,
      active: true,
      runningCount: 1,
      queuedCount: 0,
      attentionCount: 0,
      doneTodayCount: 2,
      doneCount: 11,
      totalCount: 13,
      reportCount: 1,
      updatedAt: NOW,
    },
    milestone: { id: "m3", title: "M3 联机匹配验证", progressPct: 82, dueAt: NOW + 86_400_000 * 10 },
    keyItem: { id: "wi-142", key: "WI-142", title: "窄屏出牌手势阈值", priority: "p1", status: "in_progress" },
    directorSnippet: { text: "18 项回归全绿。", at: NOW },
    runningMembers: [{ memberId: "b2", displayName: "陆测试", kind: "bot", avatar: { presetId: "b04" } }],
    needsYouCount: 0,
    todaySpendUsd: null,
    health: "normal",
  };
  const dock: StudioOverview["projects"][number] = {
    pulse: {
      id: "p-dock",
      projectId: "p-dock",
      name: "潮汐工坊",
      projectName: "潮汐工坊",
      slug: "dock",
      description: "工具插件",
      engineType: "custom",
      projectStatus: "active",
      status: "idle",
      activeGoal: "",
      latestDigest: "",
      repoPath: null,
      icon: null,
      color: null,
      active: true,
      runningCount: 0,
      queuedCount: 0,
      attentionCount: 0,
      doneTodayCount: 0,
      doneCount: 0,
      totalCount: 2,
      reportCount: 0,
      updatedAt: NOW,
    },
    milestone: null,
    keyItem: { id: "wi-19", key: "WI-19", title: "九宫格边距自动检测", priority: "p2", status: "planned" },
    directorSnippet: null,
    runningMembers: [],
    needsYouCount: 0,
    todaySpendUsd: null,
    health: "idle",
  };
  const all = [star, ember, dock];
  const projects =
    filter === "attention"
      ? all.filter((p) => p.health === "attention" || p.health === "risk" || p.needsYouCount > 0)
      : filter === "running"
        ? all.filter((p) => p.pulse.runningCount > 0)
        : filter === "needs_you"
          ? all.filter((p) => p.needsYouCount > 0)
          : all;
  return {
    generatedAt: NOW,
    filter,
    totals: {
      totalProjects: 3,
      activeProjects: 3,
      attentionProjects: 1,
      runningProjects: 2,
      runningAgents: 4,
      needsYou: 2,
      todaySpendUsd: 6.4,
      budgetRemainingPct: 76,
    },
    projects,
    needsYouWorkItems: [
      {
        id: "wi-204",
        projectId: "p-star",
        projectName: "星际幸存者",
        projectSlug: "star",
        number: 204,
        key: "WI-204",
        title: "武器合成公式二选一",
        priority: "p0",
        status: "needs_you",
        source: "work_item",
        question: "采用哪套公式？",
        summary: "方案 A 高爆发，方案 B 偏续航。",
        options: [
          { id: "a", label: "采用方案 A" },
          { id: "b", label: "采用方案 B" },
        ],
        needsYouMemberId: null,
        assignee: null,
        dueAt: NOW + 86_400_000,
        createdAt: NOW,
        updatedAt: NOW,
      },
    ],
  };
}

function createStudioMock(overrides: Partial<StudioContextValue> = {}): StudioContextValue {
  const projects = [
    makeProject("p-star", "star", "星际幸存者", "unity"),
    makeProject("p-ember", "ember", "余烬纪元", "web"),
    makeProject("p-dock", "dock", "潮汐工坊", "custom"),
  ];
  return {
    authStatus: "authenticated",
    user: {
      id: "u1",
      username: "admin",
      displayName: "制作人",
      role: "admin",
      permissions: [],
      allProjects: true,
      projectAccess: [],
      isActive: true,
      mustChangePassword: false,
      createdAt: NOW,
      updatedAt: NOW,
    },
    projects,
    selectedProjectId: "all",
    activeTab: "global_board",
    projectViewMode: "overview",
    dispatchOverview: { projects: [], pendingDecisions: [], pendingEvolutions: [] },
    inbox: { blockers: [], gates: [] },
    globalBoardVersion: 0,
    orgInboxVersion: 0,
    subscriptionUsage: null,
    rightDockOpen: false,
    rightDockTabs: [],
    activeRightDockTab: null,
    openCreateProjectModal: vi.fn(),
    openProjectView: vi.fn(),
    openProjectChat: vi.fn(),
    setActiveTab: vi.fn(),
    setProjectViewMode: vi.fn(),
    openRightDockPane: vi.fn(() => "tab-1"),
    bumpWorkItemsVersion: vi.fn(),
    refreshRuntimeAndDispatch: vi.fn().mockResolvedValue(undefined),
    markDecisionResolved: vi.fn(),
    markProjectOutcomeSeen: vi.fn(),
    can: () => true,
    ...overrides,
  } as unknown as StudioContextValue;
}

describe("UI v3 GlobalOverviewView & NeedsYouQueuePane", () => {
  beforeEach(() => {
    window.localStorage.clear();
    vi.restoreAllMocks();
    vi.spyOn(api, "getPersonalOrgInbox").mockResolvedValue({
      memberId: "m-me",
      needsYouItems: [],
      assignedToMeItems: [],
      ownedByMeItems: [],
      unclaimedItems: [],
      unreadDecisions: 0,
      deliveries: [],
      directorDigests: [],
      pendingMemberProposals: [],
    });
  });

  it("defaults to 'all', filters to 'attention' and 'running', and drills into project board/comm", async () => {
    vi.spyOn(overviewApi, "fetchStudioOverview").mockImplementation(async (filter = "all") =>
      makeOverviewFixture(filter),
    );
    const studio = createStudioMock();

    render(
      <ToastProvider>
        <StudioContext.Provider value={studio}>
          <WorkspaceV3Provider>
            <GlobalOverviewView />
          </WorkspaceV3Provider>
        </StudioContext.Provider>
      </ToastProvider>,
    );

    const view = await screen.findByTestId("global-overview-view");
    expect(within(view).getByTestId("global-open-queue-btn")).toHaveTextContent("执行队列");
    expect(within(view).getByTestId("project-pulse-card-p-star")).toBeInTheDocument();
    expect(within(view).getByTestId("project-pulse-card-p-ember")).toBeInTheDocument();
    expect(within(view).getByTestId("project-pulse-card-p-dock")).toBeInTheDocument();

    // Filter to attention -> shows only star + collapsed normal strip
    fireEvent.click(screen.getByTestId("global-filter-tab-attention"));
    await waitFor(() => {
      expect(screen.queryByTestId("project-pulse-card-p-ember")).toBeNull();
    });
    expect(screen.getByTestId("project-pulse-card-p-star")).toBeInTheDocument();
    expect(screen.getByTestId("global-overview-collapsed-normal")).toBeInTheDocument();
    expect(screen.getByText("WI-204")).toBeInTheDocument();

    // Filter to running -> shows star & ember, hides idle dock
    fireEvent.click(screen.getByTestId("global-filter-tab-running"));
    await waitFor(() => {
      expect(screen.getByTestId("project-pulse-card-p-ember")).toBeInTheDocument();
    });
    expect(screen.queryByTestId("project-pulse-card-p-dock")).toBeNull();

    // Drill down into board (card body or ⋯ menu) and comm (icon button)
    const starCard = screen.getByTestId("project-pulse-card-p-star");
    fireEvent.click(within(starCard).getByTestId("project-pulse-more-p-star"));
    fireEvent.click(await screen.findByRole("menuitem", { name: "进入看板" }));
    expect(studio.openProjectView).toHaveBeenCalledWith("p-star", "overview", { navigationMode: "drill" });

    fireEvent.click(within(starCard).getByTestId("project-pulse-comm-p-star"));
    expect(studio.openProjectView).toHaveBeenCalledWith("p-star", "comm", { navigationMode: "drill" });
  });

  it("renders empty state with create/import triggers when no projects exist", async () => {
    vi.spyOn(overviewApi, "fetchStudioOverview").mockResolvedValue({
      generatedAt: NOW,
      filter: "all",
      totals: {
        totalProjects: 0,
        activeProjects: 0,
        attentionProjects: 0,
        runningProjects: 0,
        runningAgents: 0,
        needsYou: 0,
        todaySpendUsd: null,
        budgetRemainingPct: null,
      },
      projects: [],
      needsYouWorkItems: [],
    });
    const studio = createStudioMock({ projects: [] });

    render(
      <ToastProvider>
        <StudioContext.Provider value={studio}>
          <WorkspaceV3Provider>
            <GlobalOverviewView />
          </WorkspaceV3Provider>
        </StudioContext.Provider>
      </ToastProvider>,
    );

    const empty = await screen.findByTestId("global-overview-empty");
    expect(empty).toHaveTextContent("暂无项目");
    fireEvent.click(within(empty).getByRole("button", { name: /新建项目/ }));
    expect(studio.openCreateProjectModal).toHaveBeenCalledWith("idea");
    fireEvent.click(within(empty).getByRole("button", { name: /导入已有工程/ }));
    expect(studio.openCreateProjectModal).toHaveBeenCalledWith("import");
  });

  it("renders NeedsYouQueuePane items and answers a work item inline", async () => {
    vi.spyOn(overviewApi, "fetchStudioOverview").mockResolvedValue(makeOverviewFixture("all"));
    const answerSpy = vi.spyOn(api, "answerWorkItemDecision").mockResolvedValue({
      item: {} as never,
    });
    const studio = createStudioMock();

    render(
      <ToastProvider>
        <StudioContext.Provider value={studio}>
          <WorkspaceV3Provider>
            <NeedsYouQueuePane
              tab={{ id: "t1", kind: "needs_you_queue", singletonKey: "needs_you_queue", payload: {}, openedAt: NOW }}
              payload={{}}
              active
              wide={false}
              isMobileViewport={false}
              openPane={vi.fn(() => "t1")}
              updateTab={vi.fn()}
              closeTab={vi.fn()}
              closeDock={vi.fn()}
              toggleWide={vi.fn()}
            />
          </WorkspaceV3Provider>
        </StudioContext.Provider>
      </ToastProvider>,
    );

    const pane = await screen.findByTestId("needs-you-queue-pane");
    expect(await within(pane).findByText("武器合成公式二选一")).toBeInTheDocument();
    fireEvent.click(within(pane).getByRole("button", { name: "采用方案 A" }));
    await waitFor(() => {
      expect(answerSpy).toHaveBeenCalledWith("p-star", "wi-204", { choice: "采用方案 A" });
    });
  });
});

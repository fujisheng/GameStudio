import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Project } from "@gamestudio/protocol";
import {
  api,
  type DispatchOverview,
  type StudioGlobalBoardResponse,
  type StudioGlobalBoardTaskItem,
} from "../src/lib/api";
import {
  buildProjectDrawerCompactMeta,
  extractDecisionContextSnippet,
  formatCompactRelativeTime,
  formatTaskLiveSignalLine,
  getTaskRowStatusMeta,
  sortAndFilterHomeTasks,
} from "../src/lib/mobile-home-presenter";

const mockStudioState: Record<string, unknown> = {};

vi.mock("../src/lib/store", () => ({
  useStudio: () => mockStudioState,
}));

import { MobileGlobalHomeView } from "../src/components/MobileGlobalHomeView";
import { MobileAppHeader } from "../src/components/MobileAppHeader";
import { MobileNavDrawer } from "../src/components/MobileNavDrawer";
import { StudioGlobalBoardView } from "../src/components/StudioGlobalBoardView";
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

function makeTask(
  overrides: Partial<StudioGlobalBoardTaskItem> = {},
): StudioGlobalBoardTaskItem {
  const now = 1_765_000_000_000;
  return {
    id: overrides.id ?? "task-1",
    projectId: overrides.projectId ?? "proj-1",
    projectName: overrides.projectName ?? "FrostTD",
    projectSlug: overrides.projectSlug ?? "frost-td",
    title: overrides.title ?? "冰冻减速叠加曲线仿真调优",
    roleLabel: overrides.roleLabel ?? "Gameplay",
    status: overrides.status ?? "running",
    originScope: overrides.originScope ?? "project",
    agentId: overrides.agentId ?? "codex",
    modelId: overrides.modelId ?? "gpt-5.4",
    effectiveModelLabel: overrides.effectiveModelLabel ?? "GPT-5.4",
    livePhase: overrides.livePhase,
    liveToolTitle: overrides.liveToolTitle,
    blockedReason: overrides.blockedReason,
    lastError: overrides.lastError,
    resultSummary: overrides.resultSummary,
    hasReport: overrides.hasReport ?? false,
    reportSummary: overrides.reportSummary,
    isStale: overrides.isStale ?? false,
    createdAt: overrides.createdAt ?? now - 120_000,
    updatedAt: overrides.updatedAt ?? now - 30_000,
    finishedAt: overrides.finishedAt ?? null,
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

describe("1. Mobile Home Presenter Pure Helpers", () => {
  it("formats compact relative timestamps cleanly", () => {
    const now = 1_765_000_000_000;
    expect(formatCompactRelativeTime(now - 15_000, now)).toBe("刚刚");
    expect(formatCompactRelativeTime(now - 5 * 60_000, now)).toBe("5m");
    expect(formatCompactRelativeTime(now - 2 * 3_600_000, now)).toBe("2h");
    expect(formatCompactRelativeTime(now - 3 * 86_400_000, now)).toBe("3d");
    expect(formatCompactRelativeTime(null, now)).toBe("");
    expect(formatCompactRelativeTime(undefined, now)).toBe("");
    expect(formatCompactRelativeTime(Number.NaN, now)).toBe("");
  });

  it("extracts high-signal single-line task status summaries and collapses whitespace", () => {
    expect(
      formatTaskLiveSignalLine(
        makeTask({
          status: "running",
          livePhase: "tool_running",
          liveToolTitle: "  Running\n  500-wave   balance sim  ",
        }),
      ),
    ).toBe("Running 500-wave balance sim");

    expect(
      formatTaskLiveSignalLine(
        makeTask({
          status: "running",
          livePhase: "thinking",
          liveToolTitle: null,
        }),
      ),
    ).toBe("思考规划中");

    expect(
      formatTaskLiveSignalLine(
        makeTask({
          status: "needs_input",
          blockedReason: "  等待确认\n顶栏融合样式  ",
        }),
      ),
    ).toBe("等待确认 顶栏融合样式");

    expect(
      formatTaskLiveSignalLine(
        makeTask({
          status: "failed",
          lastError: "Vitest 1 case failed in MobileAppHeader",
        }),
      ),
    ).toBe("Vitest 1 case failed in MobileAppHeader");

    expect(
      formatTaskLiveSignalLine(
        makeTask({
          status: "done",
          reportSummary: "顿帧收敛至 48ms，60fps 零掉帧",
        }),
      ),
    ).toBe("顿帧收敛至 48ms，60fps 零掉帧");
  });

  it("maps task row status to restrained semantic badges (active/attention/error) and quiet icons", () => {
    const running = getTaskRowStatusMeta("running");
    expect(running.showBadge).toBe(true);
    expect(running.breathing).toBe(true);
    expect(running.badgeClass).toContain("gs-badge-success");
    expect(running.badgeClass).toContain("px-2");
    expect(running.badgeClass).toContain("py-0.5");
    expect(running.badgeClass).toContain("text-[11px]");
    expect(running.dotClass).toContain("h-1.5");
    expect(running.dotClass).toContain("w-1.5");

    const starting = getTaskRowStatusMeta("starting");
    expect(starting.showBadge).toBe(true);
    expect(starting.breathing).toBe(true);
    expect(starting.badgeClass).toContain("gs-badge-success");

    const attention = getTaskRowStatusMeta("needs_input");
    expect(attention.showBadge).toBe(true);
    expect(attention.breathing).toBe(false);
    expect(attention.badgeClass).toContain("gs-badge-warning");

    const failed = getTaskRowStatusMeta("failed");
    expect(failed.showBadge).toBe(true);
    expect(failed.breathing).toBe(false);
    expect(failed.badgeClass).toContain("gs-badge-danger");

    const done = getTaskRowStatusMeta("done");
    expect(done.showBadge).toBe(false);
    expect(done.breathing).toBe(false);
    expect(done.quietIcon).toBe("check");

    const queued = getTaskRowStatusMeta("queued");
    expect(queued.showBadge).toBe(false);
    expect(queued.breathing).toBe(false);
    expect(queued.quietIcon).toBe("clock");

    const stopped = getTaskRowStatusMeta("stopped");
    expect(stopped.showBadge).toBe(false);
    expect(stopped.breathing).toBe(false);
    expect(stopped.quietIcon).toBe("pause");
  });

  it("sorts tasks by urgency (needs_input > failed > running > starting > queued > done > stopped) and filters accurately", () => {
    const base = 1_765_000_000_000;
    const tasks = [
      makeTask({ id: "t-done", status: "done", updatedAt: base + 100 }),
      makeTask({ id: "t-stop", status: "stopped", updatedAt: base + 500 }),
      makeTask({ id: "t-run-old", status: "running", updatedAt: base + 10 }),
      makeTask({ id: "t-run-new", status: "running", updatedAt: base + 200 }),
      makeTask({ id: "t-queue", status: "queued", updatedAt: base + 300 }),
      makeTask({ id: "t-fail", status: "failed", updatedAt: base + 5 }),
      makeTask({ id: "t-start", status: "starting", updatedAt: base + 400 }),
      makeTask({ id: "t-need", status: "needs_input", updatedAt: base + 1 }),
    ];

    expect(sortAndFilterHomeTasks(tasks, "all").map((t) => t.id)).toEqual([
      "t-need",
      "t-fail",
      "t-run-new",
      "t-run-old",
      "t-start",
      "t-queue",
      "t-done",
      "t-stop",
    ]);

    expect(sortAndFilterHomeTasks(tasks, "active").map((t) => t.id)).toEqual([
      "t-need",
      "t-fail",
      "t-run-new",
      "t-run-old",
      "t-start",
      "t-queue",
    ]);

    expect(sortAndFilterHomeTasks(tasks, "done").map((t) => t.id)).toEqual([
      "t-done",
      "t-stop",
    ]);
  });

  it("extracts concise single-line decision context snippet and skips redundant or empty text", () => {
    expect(
      extractDecisionContextSnippet(
        "第 6 波精英怪抗性是否锁定 35%？",
        "**无头 500 局仿真** 通过率 `94%`，\n心流曲线稳定",
      ),
    ).toBe("无头 500 局仿真 通过率 94%， 心流曲线稳定");

    expect(
      extractDecisionContextSnippet(
        "确认上线",
        "确认上线",
      ),
    ).toBeNull();

    expect(extractDecisionContextSnippet("标题", "   ")).toBeNull();
  });

  it("computes compact drawer project metadata without verbose labels", () => {
    expect(
      buildProjectDrawerCompactMeta({ runningCount: 2, pendingDecisionCount: 1 }),
    ).toEqual({ count: 1, tone: "warning" });

    expect(
      buildProjectDrawerCompactMeta({ runningCount: 3, pendingDecisionCount: 0 }),
    ).toEqual({ count: 3, tone: "success" });

    expect(
      buildProjectDrawerCompactMeta({ runningCount: 0, pendingDecisionCount: 0 }),
    ).toBeNull();
  });
});

describe("2. MobileGlobalHomeView Minimalist & High-Signal UX", () => {
  beforeEach(() => {
    resetStudioMock();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  function mockGlobalBoard(tasks: StudioGlobalBoardTaskItem[]) {
    const payload: StudioGlobalBoardResponse = {
      generatedAt: 1_765_000_000_000,
      capacity: { used: 1, max: 4, queued: 0 },
      projects: [],
      tasks,
      recentReports: [],
      totals: {
        projectCount: 2,
        activeProjectCount: 1,
        runningCount: tasks.filter((t) => t.status === "running").length,
        queuedCount: tasks.filter((t) => t.status === "queued").length,
        attentionCount: tasks.filter((t) => t.status === "needs_input" || t.status === "failed").length,
        doneTodayCount: tasks.filter((t) => t.status === "done").length,
        reportCount: tasks.filter((t) => t.hasReport).length,
      },
    };
    vi.spyOn(api, "getGlobalDispatchBoard").mockResolvedValue(payload);
  }

  it("renders unified pulse strip, triage context snippet, live task signal lines, and zero-filler utility row", async () => {
    const user = userEvent.setup();
    const onInspectTask = vi.fn();
    const onOpenProjectView = vi.fn();

    const tasks = [
      makeTask({
        id: "t-run",
        projectId: "proj-1",
        projectName: "FrostTD",
        title: "冰冻减速叠加曲线仿真调优",
        status: "running",
        livePhase: "tool_running",
        liveToolTitle: "Running 500-wave balance sim",
      }),
      makeTask({
        id: "t-need",
        projectId: "proj-2",
        projectName: "GameStudio",
        title: "主菜单移动端安全区验收",
        status: "needs_input",
        blockedReason: "等待确认顶栏融合样式",
      }),
      makeTask({
        id: "t-done",
        projectId: "proj-1",
        projectName: "FrostTD",
        title: "战斗受击反馈与顿帧调优",
        status: "done",
        hasReport: true,
        reportSummary: "顿帧收敛至 48ms，60fps 零掉帧",
        finishedAt: Date.now() - 15 * 60_000,
      }),
    ];
    mockGlobalBoard(tasks);

    render(
      <MobileGlobalHomeView
        projects={[makeProject({ id: "proj-1" }), makeProject({ id: "proj-2", name: "GameStudio", slug: "gamestudio" })]}
        dispatchOverview={mockStudioState.dispatchOverview as DispatchOverview}
        inbox={{ blockers: [], gates: [] }}
        studioSkillsCount={18}
        globalBoardVersion={0}
        onOpenDrawer={vi.fn()}
        onSetActiveTab={vi.fn()}
        onOpenSettings={vi.fn()}
        onOpenProjectView={onOpenProjectView}
        onInspectTask={onInspectTask}
        onBumpGlobalDispatchVersion={vi.fn()}
        onMarkDecisionResolved={vi.fn()}
        onRefreshRuntimeAndDispatch={vi.fn(async () => undefined)}
      />,
    );

    const home = await screen.findByTestId("mobile-global-home");

    // 1. Unified single-container 3-segment pulse strip
    const pulseStrip = within(home).getByTestId("mobile-pulse-strip");
    expect(within(pulseStrip).getByTestId("global-pulse-running")).toBeInTheDocument();
    expect(within(pulseStrip).getByTestId("global-pulse-triage")).toBeInTheDocument();
    expect(within(pulseStrip).getByTestId("global-pulse-projects")).toBeInTheDocument();

    // 2. Decision context snippet inside triage card
    const triageCard = within(home).getByTestId("global-home-triage-card");
    expect(within(triageCard).getByTestId("global-home-triage-context")).toHaveTextContent(
      "无头 500 局仿真通过率 94%，心流曲线稳定",
    );

    // 3. Live signal sublines on task rows + quiet badge suppression on done row
    const runRow = await within(home).findByTestId("global-live-task-t-run");
    expect(runRow).toHaveTextContent("Running 500-wave balance sim");
    expect(runRow.querySelector(".gs-badge-success")).toBeTruthy();

    const needRow = within(home).getByTestId("global-live-task-t-need");
    expect(needRow).toHaveTextContent("等待确认顶栏融合样式");
    expect(needRow.querySelector(".gs-badge-warning")).toBeTruthy();

    const doneRow = within(home).getByTestId("global-live-task-t-done");
    expect(doneRow).toHaveTextContent("顿帧收敛至 48ms，60fps 零掉帧");
    expect(doneRow.querySelector(".gs-badge")).toBeNull();

    // 4. Inline compact filter pills when both active and completed tasks exist
    const filterRail = within(home).getByTestId("global-home-task-filter");
    await user.click(within(filterRail).getByRole("button", { name: "已完成" }));
    expect(within(home).queryByTestId("global-live-task-t-run")).toBeNull();
    expect(within(home).getByTestId("global-live-task-t-done")).toBeInTheDocument();

    // 5. Clicking a task row calls onInspectTask directly
    await user.click(within(home).getByTestId("global-live-task-t-done"));
    expect(onInspectTask).toHaveBeenCalledWith(expect.objectContaining({ id: "t-done" }));
    expect(onOpenProjectView).not.toHaveBeenCalled();

    // 6. Zero filler copy
    expect(within(home).queryByText("5 分类设置中心")).toBeNull();
    expect(within(home).queryByText("全局调度 · 自动路由")).toBeNull();
    expect(within(home).queryByText("全局入口")).toBeNull();
    expect(within(home).getByTestId("global-home-capabilities")).toHaveTextContent("18");
    expect(within(home).getByTestId("global-home-settings")).toBeInTheDocument();
  });

  it("falls back to onOpenProjectView when onInspectTask is omitted, hides filter rail when tasks are homogeneous, and renders quiet empty triage", async () => {
    const user = userEvent.setup();
    const onOpenProjectView = vi.fn();
    mockGlobalBoard([
      makeTask({
        id: "t-only-done",
        projectId: "proj-1",
        status: "done",
        resultSummary: "完成构建",
      }),
    ]);

    const quietOverview: DispatchOverview = {
      ...(mockStudioState.dispatchOverview as DispatchOverview),
      pendingDecisions: [],
      pendingEvolutionCount: 0,
      pendingEvolutions: [],
    };

    render(
      <MobileGlobalHomeView
        projects={[makeProject()]}
        dispatchOverview={quietOverview}
        inbox={{ blockers: [], gates: [] }}
        studioSkillsCount={0}
        globalBoardVersion={0}
        onOpenDrawer={vi.fn()}
        onSetActiveTab={vi.fn()}
        onOpenSettings={vi.fn()}
        onOpenProjectView={onOpenProjectView}
        onBumpGlobalDispatchVersion={vi.fn()}
        onMarkDecisionResolved={vi.fn()}
        onRefreshRuntimeAndDispatch={vi.fn(async () => undefined)}
      />,
    );

    const home = await screen.findByTestId("mobile-global-home");
    const emptyTriage = within(home).getByTestId("global-home-triage-empty");
    expect(emptyTriage.className).not.toContain("gs-card");

    const row = await within(home).findByTestId("global-live-task-t-only-done");
    expect(within(home).queryByTestId("global-home-task-filter")).toBeNull();

    await user.click(row);
    expect(onOpenProjectView).toHaveBeenCalledWith("proj-1", "board");
  });
});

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
        activeTab="global_board"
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
    const toggle = within(drawer).getByTestId("drawer-project-toggle-frost-td");
    expect(toggle.className).toContain("h-8");
    expect(toggle.className).toContain("w-8");

    const projRow = within(drawer).getByTestId("drawer-project-frost-td");
    expect(projRow).toHaveTextContent("2");
    expect(projRow).not.toHaveTextContent("2 进行");
  });
});

describe("4. StudioGlobalBoardView & QuickTriageView Mobile Ergonomics", () => {
  beforeEach(() => {
    resetStudioMock();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("renders mobile status pill rail and kanban lane filter in StudioGlobalBoardView while hiding desktop subtitle on mobile", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "getGlobalDispatchBoard").mockResolvedValue({
      generatedAt: 1_765_000_000_000,
      capacity: { used: 1, max: 4, queued: 0 },
      projects: [
        {
          projectId: "proj-1",
          projectName: "FrostTD",
          slug: "frost-td",
          engineType: "unity",
          status: "working",
          activeGoal: "平衡测试",
          latestDigest: "执行中",
          repoPath: "/repo/frost-td",
          runningCount: 1,
          queuedCount: 0,
          attentionCount: 0,
          doneTodayCount: 1,
          doneCount: 1,
          totalCount: 2,
          reportCount: 0,
          updatedAt: 1_765_000_000_000,
        },
      ],
      tasks: [
        makeTask({ id: "t-run", status: "running", title: "运行中任务" }),
        makeTask({ id: "t-done", status: "done", title: "已完成任务" }),
      ],
      recentReports: [],
      totals: {
        projectCount: 1,
        activeProjectCount: 1,
        runningCount: 1,
        queuedCount: 0,
        attentionCount: 0,
        doneTodayCount: 1,
        reportCount: 0,
      },
    });

    render(<StudioGlobalBoardView />);
    const view = await screen.findByTestId("studio-global-board-view");

    // Subtitle replaced by compact accessible '?' help tip (closed by default on mobile & desktop)
    expect(within(view).queryByText(/集中展示所有游戏的推进状态/)).toBeNull();
    const boardHelpBtn = within(view).getByTestId("global-board-overview-help");
    await user.click(boardHelpBtn);
    expect(await screen.findByText(/集中展示所有游戏的推进状态/)).toBeInTheDocument();
    await user.keyboard("{Escape}");
    expect(screen.queryByText(/集中展示所有游戏的推进状态/)).toBeNull();

    // Mobile status rail present
    expect(within(view).getByTestId("global-board-mobile-status-rail").className).toContain(
      "md:hidden",
    );

    // Switch to kanban mode and check mobile lane filter
    await user.click(within(view).getByTestId("global-board-mode-kanban"));
    const laneRail = await within(view).findByTestId("global-kanban-mobile-lane-filter");
    expect(laneRail.className).toContain("md:hidden");

    await user.click(within(laneRail).getByRole("tab", { name: /进行中/ }));
    expect(within(view).getByTestId("global-kanban-lane-active").className).not.toContain(
      "hidden md:block",
    );
    expect(within(view).getByTestId("global-kanban-lane-done").className).toContain(
      "hidden md:block",
    );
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

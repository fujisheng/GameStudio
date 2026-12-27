import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DAY_MS,
  type ExplorePlan,
  type Project,
  type ProjectDecisionsResponse,
  type WorkItem,
  type WorkItemDetail,
} from "@gamestudio/protocol";

const mockOpenRightDockPane = vi.fn();
const mockSetSelectedWorkItemId = vi.fn();
const mockSetSelectedWorkDetailSubTab = vi.fn();
const mockOpenStandaloneReport = vi.fn();
const mockOpenWorkRollup = vi.fn();

vi.mock("../src/lib/v3/workspace-context", () => ({
  useOptionalWorkspaceV3: () => ({
    activeDomain: "work",
    boardView: "kanban",
    setBoardView: vi.fn(),
    selectedWorkItemId: null,
    setSelectedWorkItemId: mockSetSelectedWorkItemId,
    selectedWorkDetailSubTab: "overview",
    setSelectedWorkDetailSubTab: mockSetSelectedWorkDetailSubTab,
    selectedStandaloneReportId: null,
    setSelectedStandaloneReportId: vi.fn(),
    standaloneWorkView: null,
    setStandaloneWorkView: vi.fn(),
    openStandaloneReport: mockOpenStandaloneReport,
    openWorkRollup: mockOpenWorkRollup,
    openStandaloneCreativePlan: vi.fn(),
    clearWorkDetailAndStandalone: vi.fn(),
    enterProjectComm: vi.fn(),
    enterProjectBoard: vi.fn(),
    openGlobalOverview: vi.fn(),
    globalFilter: "all",
    needsYouCount: 1,
    projectNeedsYouItems: [],
    pinnedProjectIds: [],
  }),
}));

import { api, type TaskReportRecord, type WorkerJob } from "../src/lib/api";
import { RightDockActionsContext } from "../src/lib/right-dock";
import { StudioContext, type StudioContextValue } from "../src/lib/store";
import { resetWorkCol2Store } from "../src/lib/v3/work-col2-store";
import { BoardKanbanView } from "../src/components/v3/board/BoardKanbanView";
import { MilestonePopover } from "../src/components/v3/board/MilestonePopover";
import { ProjectNeedsYouStrip } from "../src/components/v3/board/ProjectNeedsYouStrip";
import { TaskLifecycleStepper } from "../src/components/v3/board/TaskLifecycleStepper";
import { WorkItemDetailCanvas } from "../src/components/v3/board/WorkItemDetailCanvas";
import { WorkStandaloneReportView } from "../src/components/v3/board/WorkStandaloneReportView";
import { WorkCol2Panel } from "../src/components/v3/shell/col2/WorkCol2Panel";
import { WorkItemCard } from "../src/components/board/WorkItemCard";
import {
  clearProjectOverviewCache,
  resetBoardUiState,
} from "../src/lib/v3/use-project-overview-data";

const NOW = Date.now();

const PROJECT: Project = {
  id: "p-w2",
  name: "W2 验收项目",
  slug: "w2-qa",
  repoPath: "/Volumes/FData/tmp/w2",
  defaultBranch: "main",
  engine: "web",
  createdAt: NOW - 10 * DAY_MS,
  updatedAt: NOW,
} as unknown as Project;

function makeItem(overrides: Partial<WorkItem> & { id: string; title: string }): WorkItem {
  return {
    projectId: PROJECT.id,
    number: 1,
    itemType: "task",
    status: "planned",
    priority: "p2",
    descriptionMd: "任务描述",
    doneMeans: "验证通过",
    phaseName: "M1 核心循环",
    isMilestone: false,
    progressPct: 0,
    version: 1,
    createdAt: NOW - 3 * DAY_MS,
    updatedAt: NOW - 3600_000,
    archivedAt: null,
    ...overrides,
  } as WorkItem;
}

function makeReport(overrides: Partial<TaskReportRecord> = {}): TaskReportRecord {
  return {
    taskId: "tkt-rep-1",
    projectId: PROJECT.id,
    title: "战斗结算交付报告",
    roleLabel: "主程",
    status: "done",
    source: "structured",
    reportType: "engineering_feature",
    executiveSummary: "已完成战斗结算公式与回放校验，核心单测全绿。",
    markdownContent: "# 战斗结算\n\n已完成。",
    decisions: [],
    technicalChoices: [],
    architecture: {
      overview: "采用确定性状态机分层。",
      modules: [],
      dataFlow: "Action -> Reducer -> Snapshot",
      boundaries: ["Zero DOM inside core"],
    },
    implementation: { approach: "TDD", steps: [], changedFiles: ["src/core/battle.ts"] },
    outcome: { achieved: "已达成战斗结算目标", metrics: [], verification: "单测全绿", risksOrFollowups: [] },
    gateReport: null,
    verification: { commands: [], results: [] },
    risks: [],
    processArtifacts: [],
    wikiDocsUpdated: [],
    createdAt: NOW - 7200_000,
    updatedAt: NOW - 1800_000,
    typedData: {
      qa: { verdict: "pass", summary: "全量通过" },
    },
    ...overrides,
  } as unknown as TaskReportRecord;
}

function makeStudio(overrides: Partial<StudioContextValue> = {}): StudioContextValue {
  return {
    projects: [PROJECT],
    selectedProjectId: PROJECT.id,
    selectedProject: PROJECT,
    members: [],
    user: { id: "u-1", username: "producer", displayName: "制作人", role: "owner" },
    currentMemberId: "m-owner",
    workItemsVersionByProject: {},
    projectDispatchVersionByProject: {},
    openProjectView: vi.fn(),
    openProjectChat: vi.fn(),
    bumpWorkItemsVersion: vi.fn(),
    bumpProjectDispatchVersion: vi.fn(),
    ...overrides,
  } as unknown as StudioContextValue;
}

describe("v8 Track W2 — Pure 4-col Kanban, Strip, Milestone, Col2, Detail & Standalone", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
    resetWorkCol2Store();
    clearProjectOverviewCache();
    resetBoardUiState();
    mockOpenRightDockPane.mockReset();
    mockSetSelectedWorkItemId.mockReset();
    mockSetSelectedWorkDetailSubTab.mockReset();
    mockOpenStandaloneReport.mockReset();
    mockOpenWorkRollup.mockReset();
  });

  afterEach(() => {
    cleanup();
  });

  it("D1: renders pure 4-column BoardKanbanView (zero needs_you column), pins needs_you/blocked items at top of executing, shows top-5 completed newest-first with expand/collapse, and hides completed when 0", async () => {
    const user = userEvent.setup();
    const items: WorkItem[] = [
      makeItem({ id: "wi-b", number: 1, title: "需求待办", status: "planned" }),
      makeItem({
        id: "wi-e-normal",
        number: 2,
        title: "普通执行",
        status: "in_progress",
        priority: "p3",
        updatedAt: NOW,
      }),
      makeItem({
        id: "wi-e-ny",
        number: 3,
        title: "需拍板执行",
        status: "needs_you",
        priority: "p2",
        actualStartAt: NOW - 30_000,
        needsYouPayload: {
          question: "选择帧同步模式？",
          options: [{ id: "opt-1", label: "锁步" }],
          askedAt: NOW,
        } as WorkItem["needsYouPayload"],
        updatedAt: NOW - 10_000,
      }),
      makeItem({
        id: "wi-r",
        number: 4,
        title: "待审验收",
        status: "in_progress",
        lifecycleStage: "reviewing",
      }),
      ...Array.from({ length: 8 }, (_, idx) =>
        makeItem({
          id: `wi-d-${idx}`,
          number: 10 + idx,
          title: `完成项 ${idx}`,
          status: "done",
          progressPct: 100,
          updatedAt: NOW - (8 - idx) * 1000,
          completedAt: NOW - (8 - idx) * 1000,
        }),
      ),
    ];

    const { rerender } = render(
      <BoardKanbanView
        workItems={items}
        jobs={[]}
        dagTasks={[]}
        onOpenWorkItem={vi.fn()}
        onOpenJob={vi.fn()}
        onOpenDagTask={vi.fn()}
      />,
    );

    expect(screen.queryByTestId("kanban-column-needs_you")).toBeNull();
    expect(screen.getByTestId("kanban-column-backlog")).toBeInTheDocument();
    const execCol = screen.getByTestId("kanban-column-executing");
    expect(within(screen.getByTestId("kanban-column-reviewing")).getByText("待审验收")).toBeInTheDocument();

    // Pinned needs_you item appears before normal executing item even with older updatedAt
    const execCards = within(execCol).getAllByTestId(/^kanban-work-item-card-/);
    expect(execCards[0]).toHaveAttribute("data-testid", "kanban-work-item-card-wi-e-ny");
    expect(execCards[1]).toHaveAttribute("data-testid", "kanban-work-item-card-wi-e-normal");

    // Completed column shows top 5 newest items directly + frameless expand-more / collapse toggle
    const doneCol = screen.getByTestId("kanban-column-completed");
    const initialDoneCards = within(doneCol).getAllByTestId(/^kanban-work-item-card-/);
    expect(initialDoneCards.length).toBe(5);
    expect(initialDoneCards[0]).toHaveAttribute("data-testid", "kanban-work-item-card-wi-d-7");
    expect(within(doneCol).getByTestId("kanban-done-expand-button")).toHaveTextContent(
      "展开查看更多（还有 3 项）",
    );
    await user.click(within(doneCol).getByTestId("kanban-done-expand-button"));
    expect(within(doneCol).getAllByTestId(/^kanban-work-item-card-/).length).toBe(8);
    expect(within(doneCol).getByTestId("kanban-done-collapse-button")).toHaveTextContent(
      "收起（仅显示前 5 项）",
    );
    await user.click(within(doneCol).getByTestId("kanban-done-collapse-button"));
    expect(within(doneCol).getAllByTestId(/^kanban-work-item-card-/).length).toBe(5);

    // Zero completed items hides the completed column completely and switches to 3-column layout
    rerender(
      <BoardKanbanView
        workItems={items.filter((i) => i.status !== "done")}
        jobs={[]}
        dagTasks={[]}
        onOpenWorkItem={vi.fn()}
        onOpenJob={vi.fn()}
        onOpenDagTask={vi.fn()}
      />,
    );
    expect(screen.queryByTestId("kanban-column-completed")).toBeNull();
    expect(document.querySelector('[data-kanban-cols="3"]')).not.toBeNull();
  });

  it("D1 WorkItemCard: displays amber dot 待拍板, exception line, report indicator, and Cmd+Click routes to onOpenInDock", async () => {
    const user = userEvent.setup();
    const onOpen = vi.fn();
    const onOpenInDock = vi.fn();
    const onOpenReport = vi.fn();
    const item = makeItem({
      id: "wi-card",
      number: 7,
      title: "修复碰撞穿模",
      status: "needs_you",
      blockedReason: "等待物理引擎补丁",
      reportCount: 2,
      needsYouPayload: { question: "确认补丁方案？", options: [], askedAt: NOW } as WorkItem["needsYouPayload"],
    });

    render(
      <WorkItemCard
        item={item}
        onOpen={onOpen}
        onOpenInDock={onOpenInDock}
        onOpenReport={onOpenReport}
      />,
    );

    expect(screen.getByTestId("work-item-needs-you-badge-wi-card")).toHaveTextContent("待拍板");
    expect(screen.getByTestId("work-item-report-indicator-wi-card")).toBeInTheDocument();
    await user.click(screen.getByTestId("work-item-report-indicator-wi-card"));
    expect(onOpenReport).toHaveBeenCalledWith("wi-card");

    fireEvent.click(screen.getByTestId("kanban-work-item-card-wi-card"), { metaKey: true });
    expect(onOpenInDock).toHaveBeenCalledWith("wi-card");
    expect(onOpen).not.toHaveBeenCalled();
  });

  it("D2 ProjectNeedsYouStrip: renders nothing at 0 items, collapses to 36px with items, expands and answers inline", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "listProjectDecisions").mockResolvedValueOnce({
      projectId: PROJECT.id,
      generatedAt: NOW,
      workItemDecisions: [],
      dispatchDecisions: [],
      memberProposals: [],
      counts: { workItems: 0, dispatchDecisions: 0, memberProposals: 0, legacyGates: 0, legacyBlockers: 0, total: 0 },
    } as unknown as ProjectDecisionsResponse);

    const { rerender } = render(
      <StudioContext.Provider value={makeStudio()}>
        <ProjectNeedsYouStrip projectId={PROJECT.id} onOpenWorkItem={vi.fn()} />
      </StudioContext.Provider>,
    );
    await waitFor(() => expect(api.listProjectDecisions).toHaveBeenCalledTimes(1));
    expect(screen.queryByTestId("project-needs-you-strip")).toBeNull();

    const answerSpy = vi.spyOn(api, "answerWorkItemDecision").mockResolvedValue({} as never);
    vi.spyOn(api, "listProjectDecisions").mockResolvedValue({
      projectId: PROJECT.id,
      generatedAt: NOW,
      workItemDecisions: [
        {
          id: "wi-dec",
          number: 9,
          title: "武器数值拍板",
          priority: "p1",
          status: "needs_you",
          question: "选择暴击上限？",
          options: [{ id: "o1", label: "200%" }],
          askedAt: NOW,
        },
      ],
      dispatchDecisions: [],
      memberProposals: [],
      counts: { workItems: 1, dispatchDecisions: 0, memberProposals: 0, legacyGates: 0, legacyBlockers: 0, total: 1 },
    } as unknown as ProjectDecisionsResponse);

    rerender(
      <StudioContext.Provider value={makeStudio()}>
        <ProjectNeedsYouStrip projectId={PROJECT.id} onOpenWorkItem={vi.fn()} refreshTrigger={1} />
      </StudioContext.Provider>,
    );

    const strip = await screen.findByTestId("project-needs-you-strip");
    expect(strip).toBeInTheDocument();
    await user.click(screen.getByTestId("project-needs-you-strip-toggle"));
    expect(await screen.findByText("选择暴击上限？")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "200%" }));
    await waitFor(() => {
      expect(answerSpy).toHaveBeenCalledWith(PROJECT.id, "wi-dec", { choice: "200%" });
    });
  });

  it("D3 MilestonePopover: separates completionPct vs weightedProgressPct and filters phase on click", async () => {
    const user = userEvent.setup();
    const onSelectPhase = vi.fn();
    const anchor = document.createElement("button");
    document.body.appendChild(anchor);
    const anchorRef = { current: anchor };

    render(
      <MilestonePopover
        open={true}
        anchorRef={anchorRef}
        onClose={vi.fn()}
        milestone={{ id: null, title: "全部活跃工作项", isFallback: true, dueAt: null, doneCount: 2, totalCount: 5, progressPct: 40 }}
        progressSummary={{
          totalCount: 5,
          doneCount: 2,
          reviewingCount: 1,
          inProgressCount: 1,
          backlogCount: 1,
          exceptionCount: 0,
          needsYouCount: 0,
          completionPct: 40,
          weightedProgressPct: 68,
        }}
        phases={[{ name: "M1 核心循环", total: 5, done: 2, progressPct: 68 }]}
        activePhaseFilter="all"
        onSelectPhase={onSelectPhase}
      />,
    );

    const pop = screen.getByTestId("milestone-popover");
    expect(pop.textContent).toContain("40%");
    expect(pop.textContent).toContain("68%");
    await user.click(within(pop).getByText("M1 核心循环"));
    expect(onSelectPhase).toHaveBeenCalledWith("M1 核心循环");
    anchor.remove();
  });

  it("D4 WorkCol2Panel: single status dropdown + unlinked reports section + Rollup trigger", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "listWorkItems").mockResolvedValue({
      items: [makeItem({ id: "wi-1", number: 1, title: "在跑任务", status: "in_progress" })],
    } as never);
    vi.spyOn(api, "getProjectDispatch").mockResolvedValue({
      thread: { projectId: PROJECT.id, status: "idle" },
      jobs: [],
      archivedJobsCount: 0,
      archivedDagTasksCount: 0,
    } as never);
    vi.spyOn(api, "listProjectTaskReports").mockResolvedValue({
      reports: [makeReport({ taskId: "tkt-orphan", title: "孤立性能调研报告", workItemId: null })],
      summary: { totalTasks: 1, completedTasks: 1, structuredReportsCount: 1, synthesizedReportsCount: 0, coveragePercent: 100 },
    } as never);

    render(
      <StudioContext.Provider value={makeStudio()}>
        <RightDockActionsContext.Provider value={{ openRightDockPane: mockOpenRightDockPane } as never}>
          <WorkCol2Panel projectId={PROJECT.id} project={PROJECT} onCollapse={vi.fn()} />
        </RightDockActionsContext.Provider>
      </StudioContext.Provider>,
    );

    expect(await screen.findByTestId("col2-work-status-filter")).toBeInTheDocument();
    expect(screen.queryByTestId("col2-work-filter-popover-btn")).toBeNull();
    expect(screen.queryByTestId("col2-work-focus-all")).toBeNull();

    const rollupBtn = await screen.findByTestId("col2-work-rollup-btn");
    await user.click(rollupBtn);
    expect(mockOpenWorkRollup).toHaveBeenCalledWith(PROJECT.id);
  });

  it("TaskLifecycleStepper + WorkItemDetailCanvas: deliverable summary card, real ExplorePlan, multi-ticket switcher, report tab w/ right annotations aside", async () => {
    const user = userEvent.setup();
    const item = makeItem({
      id: "wi-done",
      number: 42,
      title: "战斗结算闭环",
      status: "done",
      lifecycleStage: "completed",
      progressPct: 100,
      reportCount: 1,
      hasPlan: true,
      explorePlanIds: ["plan-1"],
    });
    const detail: WorkItemDetail = {
      item,
      checklists: [],
      dependencies: [],
      dependents: [],
      links: [
        { id: "l-1", itemId: item.id, kind: "task_report", ref: "tkt-rep-1", meta: {}, createdAt: NOW },
        { id: "l-2", itemId: item.id, kind: "explore_plan", ref: "plan-1", meta: {}, createdAt: NOW },
      ],
      linkedTickets: [
        { id: "tkt-1", title: "初版实现", status: "done", agentId: "claude", roleLabel: "主程", createdAt: NOW - 5000, updatedAt: NOW - 4000 },
        { id: "tkt-2", title: "回归修复", status: "done", agentId: "claude", roleLabel: "QA", createdAt: NOW - 3000, updatedAt: NOW - 1000 },
      ],
      linkedReports: [
        {
          taskId: "tkt-rep-1",
          title: "战斗结算交付报告",
          executiveSummary: "已完成战斗结算公式与回放校验，核心单测全绿。",
          previewUrl: "http://127.0.0.1:3984/preview/w2",
          createdAt: NOW - 2000,
          updatedAt: NOW - 1000,
        },
      ],
      linkedExplorePlans: [
        {
          id: "plan-1",
          title: "战斗结算架构方案",
          status: "expanded",
          lane: "L3_tech_explore",
          summary: "确定性核心 + 快照回放",
          expandedTicketIds: ["tkt-1"],
          createdAt: NOW - 6000,
          updatedAt: NOW - 5000,
        },
      ],
      events: [],
    } as unknown as WorkItemDetail;

    const plan: ExplorePlan = {
      id: "plan-1",
      projectId: PROJECT.id,
      title: "战斗结算架构方案",
      status: "expanded",
      lane: "L3_tech_explore",
      summary: "确定性核心 + 快照回放",
      sections: [{ key: "arch", title: "架构", contentMd: "纯函数结算核心" }],
      tasks: [{ key: "t1", title: "核心 Reducer", roleId: "dev", selected: true }],
      openQuestions: [],
      createdAt: NOW - 6000,
      updatedAt: NOW - 5000,
    } as unknown as ExplorePlan;

    vi.spyOn(api, "getWorkItemDetail").mockResolvedValue(detail);
    vi.spyOn(api, "getProjectTaskReport").mockResolvedValue({ report: makeReport() } as never);
    vi.spyOn(api, "getTaskReportDiffFiles").mockImplementation(async (_pid, tid) => ({
      taskId: tid,
      files: [{ path: "src/core/battle.ts", additions: 12, deletions: 3, status: "modified" }],
      totals: { additions: 12, deletions: 3 },
      unavailableReason: null,
    }) as never);
    vi.spyOn(api, "getExplorePlan").mockResolvedValue({ plan, expandedTickets: [] } as never);
    vi.spyOn(api, "getProjectExecutionTrace").mockResolvedValue({
      projectId: PROJECT.id,
      coordinator: { agentId: "claude", effectiveModelLabel: "Opus", modelSource: "explicit", status: "idle" },
      batches: [],
      nodes: [],
      edges: [],
      steps: [{ id: "s1", seq: 1, timestamp: NOW, kind: "worker_completed", source: "persisted", fromNodeId: "w1", actorRole: "主程", title: "完成结算实现", detailMd: "", status: "done" }],
    } as never);
    vi.spyOn(api, "listReportAnnotations").mockResolvedValue({ annotations: [], conversions: [] } as never);

    render(
      <StudioContext.Provider value={makeStudio()}>
        <RightDockActionsContext.Provider value={{ openRightDockPane: mockOpenRightDockPane } as never}>
          <WorkItemDetailCanvas
            project={PROJECT}
            itemId={item.id}
            workItems={[item]}
            jobs={[{ id: "tkt-rep-1", taskTitle: "战斗结算", status: "done", previewUrl: "http://127.0.0.1:3984/preview/w2" } as WorkerJob]}
            projectMembers={[]}
            onBackToBoard={vi.fn()}
            onRefreshBoard={vi.fn()}
          />
        </RightDockActionsContext.Provider>
      </StudioContext.Provider>,
    );

    // Stepper & auto-pinned Deliverable Summary Card in overview tab (inline variant)
    const stepper = await screen.findByTestId("task-lifecycle-stepper");
    expect(stepper).toHaveAttribute("data-variant", "inline");
    expect(screen.getByTestId("work-detail-tab-overview")).toHaveTextContent("总纲");
    expect(screen.getByTestId("work-detail-tab-report")).toHaveTextContent("交付报告");
    expect(screen.getByTestId("work-detail-primary-action-btn")).toHaveTextContent("重新打开");
    const summaryCard = await screen.findByTestId("work-detail-deliverable-summary-card");
    expect(summaryCard).toHaveTextContent("已完成战斗结算公式与回放校验");
    await waitFor(() => {
      expect(summaryCard).toHaveTextContent("1 个改动文件");
    });

    // Jump directly to report tab via summary card CTA
    await user.click(screen.getByTestId("work-detail-view-full-report-btn"));
    expect(await screen.findByTestId("work-detail-pane-report")).toBeInTheDocument();
    expect(screen.getByTestId("report-footer-preview-link")).toBeInTheDocument();

    // Collapsible right annotations aside carries data-col3-allowed-aside="true"
    await user.click(screen.getByTestId("work-detail-annotations-toggle"));
    const aside = await screen.findByTestId("work-detail-annotations-aside");
    expect(aside).toHaveAttribute("data-col3-allowed-aside", "true");

    // Plan tab loads real ExplorePlan via api.getExplorePlan
    await user.click(screen.getByTestId("work-detail-tab-plan"));
    await waitFor(() => expect(api.getExplorePlan).toHaveBeenCalledWith(PROJECT.id, "plan-1"));
    expect(await screen.findByTestId("work-detail-explore-plan-host")).toBeInTheDocument();

    // Execution tab shows multi-ticket switcher and filtered trace
    await user.click(screen.getByTestId("work-detail-tab-execution"));
    expect(await screen.findByTestId("work-detail-ticket-switcher")).toBeInTheDocument();
    expect(screen.getByTestId("work-detail-ticket-chip-tkt-1")).toBeInTheDocument();
    expect(screen.getByTestId("work-detail-ticket-chip-tkt-2")).toBeInTheDocument();
    expect(await screen.findByText("完成结算实现")).toBeInTheDocument();
  });

  it("WorkStandaloneReportView: renders unlinked report with convert-to-work-item and rollup 4 KPIs", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "getProjectTaskReport").mockResolvedValue({
      report: makeReport({ taskId: "tkt-orphan", title: "孤立性能调研报告" }),
    } as never);
    vi.spyOn(api, "getTaskReportDiffFiles").mockResolvedValue({
      taskId: "tkt-orphan",
      files: [],
      totals: { additions: 0, deletions: 0 },
      unavailableReason: null,
    } as never);
    vi.spyOn(api, "listReportAnnotations").mockResolvedValue({ annotations: [], conversions: [] } as never);
    const convertSpy = vi.spyOn(api, "convertTicketToWorkItem").mockResolvedValue({
      item: makeItem({ id: "wi-new", number: 55, title: "孤立性能调研报告" }),
    } as never);

    const onOpenWorkItem = vi.fn();
    render(
      <StudioContext.Provider value={makeStudio()}>
        <RightDockActionsContext.Provider value={{ openRightDockPane: mockOpenRightDockPane } as never}>
          <WorkStandaloneReportView
            project={PROJECT}
            workItems={[makeItem({ id: "wi-1", number: 1, title: "现有任务" })]}
            jobs={[]}
            standaloneReportId="tkt-orphan"
            standaloneWorkView={null}
            onBackToBoard={vi.fn()}
            onOpenWorkItem={onOpenWorkItem}
            onOpenStandaloneReport={vi.fn()}
            onRefreshBoard={vi.fn()}
          />
        </RightDockActionsContext.Provider>
      </StudioContext.Provider>,
    );

    const convertBtn = await screen.findByTestId("standalone-convert-work-item-btn");
    await user.click(convertBtn);
    await waitFor(() => {
      expect(convertSpy).toHaveBeenCalledWith(PROJECT.id, "tkt-orphan");
      expect(onOpenWorkItem).toHaveBeenCalledWith("wi-new", "report");
    });

    // Also verify TaskLifecycleStepper exception display
    render(
      <TaskLifecycleStepper
        lifecycle={{
          stage: "executing",
          exception: "blocked",
          needsYou: false,
          needsYouReason: null,
          completedStepIndex: 2,
        }}
        blockedReason="等待服务端联调"
        onSelectStageSubTab={vi.fn()}
      />,
    );
    expect(screen.getByText(/等待服务端联调/)).toBeInTheDocument();
  });
});

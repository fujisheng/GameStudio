import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { Project, WorkItem, WorkItemDetail } from "@gamestudio/protocol";
import { api } from "../src/lib/api";
import {
  ensureBuiltinRightDockPanesRegistered,
  RightDockHost,
} from "../src/components/right-dock";
import { TaskConsolidatedSummaryRightDockPane } from "../src/components/right-dock/TaskConsolidatedSummaryRightDockPane";
import { WorkItemDetailCanvas } from "../src/components/v3/board/WorkItemDetailCanvas";
import { ToastProvider } from "../src/components/ui/Toast";

const NOW = 1_766_500_000_000;

const PROJECT: Project = {
  id: "proj-sa",
  slug: "frost-arena",
  name: "霜境竞技场",
  description: "Scheme A test",
  engineType: "unity",
  priority: 90,
  status: "active",
  defaultWorkspaceMode: "git_worktree",
  baseBranch: "main",
  gitRemote: "origin",
  artifactRetentionDays: 30,
  settings: {},
  createdAt: NOW,
  updatedAt: NOW,
};

const mockOpenRightDockPane = vi.fn(() => "tab-new");
const mockCloseRightDock = vi.fn();
const mockRightDockState = {
  open: false,
  tabs: [] as unknown[],
  activeTabId: null as string | null,
};
const mockV3State = {
  activeDomain: "tasks",
  selectedWorkItemId: "wi-128",
  selectedWorkDetailSubTab: null as string | null,
  isAllProjectsScope: false,
  setSelectedWorkItemId: vi.fn(),
  enterProjectBoard: vi.fn(),
  enterProjectTasks: vi.fn(),
};

vi.mock("../src/lib/store", () => ({
  DEFAULT_RIGHT_PANEL_WIDTH: 400,
  MIN_COL4_WIN_FRAMELESS_WIDTH: 340,
  MIN_RIGHT_PANEL_WIDTH: 320,
  clampRightPanelWidth: (w: number) => w,
  useStudio: () => ({
    projects: [PROJECT],
    selectedProjectId: PROJECT.id,
    activeTab: "chat",
    members: [],
    currentMemberId: "m-owner",
    user: { id: "u-owner", displayName: "制作人" },
    rightDockOpen: mockRightDockState.open,
    rightDockTabs: mockRightDockState.tabs,
    activeRightDockTabId: mockRightDockState.activeTabId,
    activeRightDockTab: mockRightDockState.tabs[0] ?? null,
    rightDockWide: false,
    effectiveRightPanelWidth: 400,
    rightPanelMaxAllowed: 680,
    workItemsVersionByProject: {},
    executionTelemetryByTicketId: {},
    openRightDockPane: mockOpenRightDockPane,
    closeRightDock: mockCloseRightDock,
    activateRightDockTab: vi.fn(),
    closeRightDockTab: vi.fn(),
    closeAllRightDockTabs: vi.fn(),
    openRightDock: vi.fn(),
    toggleRightDockWide: vi.fn(),
    updateRightDockTab: vi.fn(),
    setRightPanelWidth: vi.fn(),
    resetRightPanelWidth: vi.fn(),
    bumpWorkItemsVersion: vi.fn(),
  }),
  useOptionalStudio: () => ({
    projects: [PROJECT],
    selectedProjectId: PROJECT.id,
    activeTab: "chat",
    members: [],
    currentMemberId: "m-owner",
    user: { id: "u-owner", displayName: "制作人" },
    rightDockOpen: mockRightDockState.open,
    workItemsVersionByProject: {},
    executionTelemetryByTicketId: {},
    openRightDockPane: mockOpenRightDockPane,
    closeRightDock: mockCloseRightDock,
    bumpWorkItemsVersion: vi.fn(),
  }),
}));

vi.mock("../src/lib/right-dock", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/lib/right-dock")>();
  return {
    ...actual,
    useOptionalRightDockActions: () => ({
      openRightDockPane: mockOpenRightDockPane,
      closeRightDock: mockCloseRightDock,
      openExternalLink: vi.fn(() => false),
    }),
  };
});

vi.mock("../src/lib/v3/workspace-context", () => ({
  useOptionalWorkspaceV3: () => mockV3State,
}));

function makeItem(overrides: Partial<WorkItem> = {}): WorkItem {
  return {
    id: "wi-128",
    projectId: PROJECT.id,
    number: 128,
    title: "冰霜巨龙战斗阶段完整制作",
    descriptionMd: "唯一说明正文：完成三阶段节奏、状态机与盲审验收。",
    doneMeans: "60fps 稳定通关且零阻断缺陷。",
    itemType: "epic",
    status: "in_progress",
    priority: "p0",
    labels: [],
    phaseName: "M2",
    parentItemId: null,
    missionId: null,
    milestoneId: null,
    originThreadId: null,
    originMessageId: null,
    legacyTaskId: null,
    requesterMemberId: "m-owner",
    ownerMemberId: "m-lead",
    assigneeMemberId: "m-eng",
    claimedAt: null,
    reviewerMemberId: "m-owner",
    needsYouMemberId: null,
    startAt: null,
    dueAt: null,
    actualStartAt: NOW,
    completedAt: null,
    estimateHours: null,
    actualHours: null,
    isMilestone: false,
    progressPct: 85,
    progressMode: "auto_subtasks",
    needsYouPayload: null,
    waitingNote: null,
    waitingWakeRef: null,
    checkbackAt: null,
    blockedReason: null,
    version: 2,
    archivedAt: null,
    archivedReason: null,
    createdAt: NOW - 10_000,
    updatedAt: NOW,
    ...overrides,
  };
}

describe("Item 125 Stage 1 — Scheme A Task Detail Canvas & Pure-Reference Summary", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockRightDockState.open = false;
    mockRightDockState.tabs = [];
    mockRightDockState.activeTabId = null;
    mockV3State.activeDomain = "tasks";
    mockV3State.selectedWorkItemId = "wi-128";
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("renders dynamic artifact groups, art gallery, subtasks tree, and quiet properties inspector WITHOUT legacy 4 tabs or stepper", async () => {
    const parent = makeItem();
    const child = makeItem({
      id: "wi-129",
      number: 129,
      parentItemId: parent.id,
      itemType: "subtask",
      title: "行为树编程",
      status: "done",
      progressPct: 100,
    });
    const detail: WorkItemDetail = {
      item: parent,
      checklists: [],
      dependencies: [],
      dependents: [],
      watcherMemberIds: [],
      events: [
        {
          id: "ev-1",
          itemId: parent.id,
          actorMemberId: "m-owner",
          actorUserId: null,
          kind: "comment",
          bodyMd: "第一条评论",
          payload: {},
          createdAt: NOW - 3_000,
        },
        {
          id: "ev-1",
          itemId: parent.id,
          actorMemberId: "m-owner",
          actorUserId: null,
          kind: "comment",
          bodyMd: "第一条评论",
          payload: {},
          createdAt: NOW - 3_000,
        },
      ],
      links: [],
      childWorkItems: [child],
      linkedDocs: [
        {
          path: "docs/design/boss-gdd.md",
          title: "冰霜巨龙策划案",
          category: "design",
        },
      ],
      linkedExplorePlans: [
        {
          id: "plan-1",
          title: "Boss 行为树技术方案",
          status: "saved",
          lane: "L3_tech_explore",
          summary: "核心逻辑与表现壳解耦",
          expandedTicketIds: [],
          createdAt: NOW,
          updatedAt: NOW,
        },
      ],
      linkedTickets: [
        {
          id: "tkt-1",
          title: "实现状态机",
          roleLabel: "主程",
          agentId: "claude",
          status: "done",
          ticketStatus: "merged",
          createdAt: NOW,
          updatedAt: NOW,
          hasReport: true,
        },
      ],
      linkedReports: [
        {
          taskId: "tkt-1",
          title: "状态机报告",
          reportType: "engineering_feature",
          status: "done",
          executiveSummary: "48 单测通过",
          processArtifacts: [
            {
              path: "artifacts/boss/concept.png",
              title: "概念立绘 v3",
              kind: "image",
            },
          ],
          qaVerdict: "pass",
          createdAt: NOW,
          updatedAt: NOW,
        },
      ],
    };

    vi.spyOn(api, "getWorkItemDetail").mockResolvedValue(detail);

    render(
      <ToastProvider>
        <WorkItemDetailCanvas
          project={PROJECT}
          itemId={parent.id}
          workItems={[parent, child]}
          jobs={[]}
          projectMembers={[]}
          hideBackToBoard
          onBackToBoard={vi.fn()}
          onRefreshBoard={vi.fn()}
        />
      </ToastProvider>,
    );

    expect(await screen.findByTestId("work-detail-hero-title")).toHaveTextContent(parent.title);
    expect(screen.queryByTestId("work-detail-subtabs")).toBeNull();
    expect(screen.queryByTestId("task-lifecycle-stepper")).toBeNull();
    expect(screen.queryByTestId("work-detail-owner-review-bar")).toBeNull();
    expect(screen.queryByTestId("work-detail-deliverable-summary-card")).toBeNull();

    // Layout A sections present, zero right-edge properties inspector
    expect(screen.getByTestId("work-detail-inline-props")).toBeInTheDocument();
    expect(screen.getByTestId("work-detail-summary-entry")).toBeInTheDocument();
    expect(screen.getByTestId("work-detail-published-docs-section")).toBeInTheDocument();
    expect(screen.getByTestId("work-detail-published-doc-docs/design/boss-gdd.md")).toBeInTheDocument();
    expect(screen.queryByTestId("work-detail-art-strip")).toBeNull();
    const processSection = screen.getByTestId("work-detail-process-records-section");
    expect(processSection).toBeInTheDocument();
    expect(
      processSection.querySelector(
        "[data-testid='work-detail-process-thumbnails'], [data-testid^='work-detail-process-record-media-']",
      ),
    ).not.toBeNull();
    expect(screen.getByTestId("work-detail-subtask-wi-129")).toBeInTheDocument();
    expect(screen.queryByTestId("work-detail-properties-inspector")).toBeNull();

    // Single deduplicated event rendered once
    expect(screen.getAllByText("第一条评论")).toHaveLength(1);

    // Click GDD -> opens knowledge_doc in auxiliary panel
    fireEvent.click(screen.getByTestId("work-detail-published-doc-docs/design/boss-gdd.md"));
    expect(mockOpenRightDockPane).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "knowledge_doc",
        payload: expect.objectContaining({ path: "docs/design/boss-gdd.md" }),
      }),
    );

    // Click summary entry -> opens task_summary in auxiliary panel
    fireEvent.click(screen.getByTestId("work-detail-summary-entry"));
    expect(mockOpenRightDockPane).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "task_summary",
        payload: expect.objectContaining({ projectId: PROJECT.id, itemId: parent.id }),
      }),
    );

    // Collapsible More properties panel opens and closes cleanly
    fireEvent.click(screen.getByTestId("work-detail-more-props-toggle"));
    expect(await screen.findByTestId("work-detail-more-props-panel")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("work-detail-more-props-toggle"));
    expect(screen.queryByTestId("work-detail-more-props-panel")).toBeNull();
  });

  it("converges lightweight tasks to a single delivery row with zero empty groups", async () => {
    const simple = makeItem({
      id: "wi-134",
      number: 134,
      title: "修复聊天气泡尖角",
      itemType: "bug",
      descriptionMd: "修复 2x 屏幕描边偏移。",
      status: "done",
      progressPct: 100,
    });
    const detail: WorkItemDetail = {
      item: simple,
      checklists: [],
      dependencies: [],
      dependents: [],
      watcherMemberIds: [],
      events: [],
      links: [],
      childWorkItems: [],
      linkedDocs: [],
      linkedExplorePlans: [],
      linkedTickets: [
        {
          id: "tkt-134",
          title: "样式修复会话",
          roleLabel: "前端",
          agentId: "claude",
          status: "done",
          ticketStatus: "merged",
          createdAt: NOW,
          updatedAt: NOW,
          hasReport: true,
        },
      ],
      linkedReports: [
        {
          taskId: "tkt-134",
          title: "气泡尖角修复记录",
          reportType: "bugfix_investigation",
          status: "done",
          executiveSummary: "2 文件已修复",
          changedFiles: ["apps/web/src/styles/v3/comm.css"],
          createdAt: NOW,
          updatedAt: NOW,
        },
      ],
    };
    vi.spyOn(api, "getWorkItemDetail").mockResolvedValue(detail);

    render(
      <ToastProvider>
        <WorkItemDetailCanvas
          project={PROJECT}
          itemId={simple.id}
          workItems={[simple]}
          jobs={[]}
          projectMembers={[]}
          hideBackToBoard
          onBackToBoard={vi.fn()}
          onRefreshBoard={vi.fn()}
        />
      </ToastProvider>,
    );

    expect(await screen.findByTestId("work-detail-process-records-section")).toBeInTheDocument();
    expect(screen.getByTestId("work-detail-process-record-report:tkt-134")).toBeInTheDocument();
    expect(screen.queryByTestId("work-detail-published-docs-section")).toBeNull();
    expect(screen.queryByTestId("work-detail-decisions-section")).toBeNull();
    expect(screen.queryByTestId("work-detail-summary-entry")).toBeNull();
  });

  it("omits TaskPropertiesInspector and obsolete 返回任务属性 bar inside RightDockHost under Layout A", async () => {
    ensureBuiltinRightDockPanesRegistered();
    const item = makeItem();
    const detail: WorkItemDetail = {
      item,
      checklists: [],
      dependencies: [],
      dependents: [],
      watcherMemberIds: [],
      events: [],
      links: [],
      childWorkItems: [],
      linkedDocs: [
        { path: "docs/design/boss-gdd.md", title: "冰霜巨龙策划案", category: "design" },
      ],
      linkedTickets: [],
      linkedReports: [],
      linkedExplorePlans: [],
    };
    vi.spyOn(api, "getWorkItemDetail").mockResolvedValue(detail);

    mockRightDockState.open = true;
    mockRightDockState.activeTabId = "tab-sum";
    mockRightDockState.tabs = [
      {
        id: "tab-sum",
        kind: "task_summary",
        title: "汇总验收",
        singletonKey: `tsum:${PROJECT.id}:${item.id}`,
        payload: { projectId: PROJECT.id, itemId: item.id },
        openedAt: NOW,
      },
    ];

    render(
      <ToastProvider>
        <WorkItemDetailCanvas
          project={PROJECT}
          itemId={item.id}
          workItems={[item]}
          jobs={[]}
          projectMembers={[]}
          hideBackToBoard
          onBackToBoard={vi.fn()}
          onRefreshBoard={vi.fn()}
        />
        <RightDockHost inShellCard />
      </ToastProvider>,
    );

    await screen.findByTestId("work-detail-hero-title");
    expect(screen.queryByTestId("work-detail-properties-inspector")).toBeNull();
    expect(screen.queryByTestId("right-dock-back-to-task-props")).toBeNull();
    expect(screen.getByTestId("work-detail-inline-props")).toBeInTheDocument();
  });

  it("renders TaskConsolidatedSummaryRightDockPane with pure reference cards and chains clicks into Col 4", async () => {
    const item = makeItem();
    const detail: WorkItemDetail = {
      item,
      checklists: [],
      dependencies: [],
      dependents: [],
      watcherMemberIds: [],
      events: [],
      links: [],
      childWorkItems: [makeItem({ id: "wi-c1", parentItemId: item.id, status: "done" })],
      linkedDocs: [
        { path: "docs/design/boss-gdd.md", title: "冰霜巨龙策划案", category: "design" },
      ],
      linkedTickets: [],
      linkedReports: [
        {
          taskId: "tkt-qa",
          title: "盲审报告",
          reportType: "qa_verification",
          status: "done",
          executiveSummary: "通过",
          qaVerdict: "pass",
          createdAt: NOW,
          updatedAt: NOW,
        },
      ],
      linkedExplorePlans: [],
    };
    vi.spyOn(api, "getWorkItemDetail").mockResolvedValue(detail);

    render(
      <ToastProvider>
        <TaskConsolidatedSummaryRightDockPane
          tab={{
            id: "tab-s",
            kind: "task_summary",
            singletonKey: `tsum:${PROJECT.id}:${item.id}`,
            payload: { projectId: PROJECT.id, itemId: item.id },
            openedAt: NOW,
          }}
          payload={{ projectId: PROJECT.id, itemId: item.id }}
          active
          wide={false}
          isMobileViewport={false}
          openPane={mockOpenRightDockPane as never}
          updateTab={vi.fn()}
          closeTab={vi.fn()}
          closeDock={mockCloseRightDock}
          toggleWide={vi.fn()}
        />
      </ToastProvider>,
    );

    const panel = await screen.findByTestId("task-consolidated-summary-panel");
    expect(panel.textContent).not.toContain(item.descriptionMd);
    expect(within(panel).getByTestId("task-summary-gate-lamps")).toBeInTheDocument();

    const gddRef = within(panel).getByTestId("task-summary-ref-gdd:docs/design/boss-gdd.md");
    fireEvent.click(gddRef);
    expect(mockOpenRightDockPane).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "knowledge_doc",
        fromRightDock: true,
        payload: expect.objectContaining({ path: "docs/design/boss-gdd.md" }),
      }),
    );
  });
});

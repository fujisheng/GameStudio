import fs from "node:fs";
import path from "node:path";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DAY_MS,
  type BoardTimelineResponse,
  type Project,
  type ProjectOrgMember,
  type WorkItem,
} from "@gamestudio/protocol";

const mockBoardState: {
  boardView: "overview" | "kanban" | "list" | "gantt" | "dependency";
  listeners: Set<() => void>;
} = {
  boardView: "kanban",
  listeners: new Set(),
};

const mockSetBoardView = vi.fn((next: "overview" | "kanban" | "list" | "gantt" | "dependency") => {
  mockBoardState.boardView = next;
  for (const listener of mockBoardState.listeners) listener();
});

vi.mock("../src/lib/v3/workspace-context", async () => {
  const React = await import("react");
  return {
    useOptionalWorkspaceV3: () => {
      const boardView = React.useSyncExternalStore(
        (cb) => {
          mockBoardState.listeners.add(cb);
          return () => mockBoardState.listeners.delete(cb);
        },
        () => mockBoardState.boardView,
        () => mockBoardState.boardView,
      );
      return {
        activeDomain: "board",
        setActiveDomain: vi.fn(),
        boardView,
        setBoardView: mockSetBoardView,
        enterProjectComm: vi.fn(),
        enterProjectTasks: vi.fn(),
        enterProjectBoard: vi.fn(),
        openGlobalOverview: vi.fn(),
        globalFilter: "all",
        needsYouCount: 0,
        projectNeedsYouItems: [],
        projectAttentionById: {},
        pinnedProjectIds: [],
      };
    },
  };
});

import { api, type WorkerJob } from "../src/lib/api";
import { RightDockActionsContext } from "../src/lib/right-dock";
import { StudioContext, type StudioContextValue } from "../src/lib/store";
import {
  clearProjectOverviewCache,
  resetBoardUiState,
} from "../src/lib/v3/use-project-overview-data";
import { ProjectBoardHome } from "../src/components/v3/board/ProjectBoardHome";
import { ProjectOverviewHome } from "../src/components/v3/board/ProjectOverviewHome";
import { WorkItemCard } from "../src/components/board/WorkItemCard";

const NOW = 1_766_600_000_000;

const PROJECT: Project = {
  id: "p-t3",
  name: "星际幸存者",
  slug: "star-survivor-t3",
  description: "肉鸽动作游戏",
  engineType: "unity",
  priority: 90,
  status: "active",
  defaultWorkspaceMode: "git_worktree",
  baseBranch: "main",
  gitRemote: "origin",
  artifactRetentionDays: 30,
  settings: {},
  createdAt: NOW - 10 * DAY_MS,
  updatedAt: NOW,
};

const MEMBER_SUMMARY = {
  id: "m-dev",
  kind: "bot" as const,
  displayName: "系统程序",
  slug: "sys-dev",
  userId: null,
  avatar: {},
};

const MEMBERS: ProjectOrgMember[] = [
  {
    id: "pm-dev",
    projectId: PROJECT.id,
    memberId: "m-dev",
    kind: "bot",
    slug: "sys-dev",
    displayName: "系统程序",
    userId: null,
    orgRole: "member",
    title: "核心引擎工程师",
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
  },
];

function makeItem(overrides: Partial<WorkItem> & { id: string; number: number }): WorkItem {
  return {
    projectId: PROJECT.id,
    parentItemId: null,
    milestoneId: null,
    originMessageId: null,
    legacyTaskId: null,
    title: `工作项 ${overrides.number}`,
    descriptionMd: "",
    doneMeans: "",
    itemType: "task",
    status: "planned",
    priority: "p2",
    labels: [],
    phaseName: "M2 核心战斗闭环",
    ownerMemberId: "m-dev",
    assigneeMemberId: "m-dev",
    claimedAt: null,
    requesterMemberId: null,
    reviewerMemberId: null,
    needsYouMemberId: null,
    needsYouPayload: null,
    startAt: NOW - DAY_MS,
    dueAt: NOW + 2 * DAY_MS,
    actualStartAt: null,
    completedAt: null,
    estimateHours: 8,
    actualHours: null,
    isMilestone: false,
    progressPct: 40,
    progressMode: "manual",
    waitingNote: null,
    waitingWakeRef: null,
    checkbackAt: null,
    blockedReason: null,
    version: 1,
    archivedAt: null,
    archivedReason: null,
    createdAt: NOW - 5 * DAY_MS,
    updatedAt: NOW,
    assignee: MEMBER_SUMMARY,
    owner: MEMBER_SUMMARY,
    ...overrides,
  };
}

function makeJob(overrides: Partial<WorkerJob> = {}): WorkerJob {
  return {
    id: "job-t3-1",
    projectId: PROJECT.id,
    dispatchMessageId: null,
    orcaDispatchId: null,
    taskTitle: "压测对象池",
    roleLabel: "主程",
    agentId: "antigravity",
    modelId: "claude-sonnet",
    worktreeMode: "isolated_worktree",
    skillIds: [],
    specMd: "压测",
    dependsOnJobIds: [],
    attemptNo: 1,
    maxAutoHealRounds: 2,
    status: "running",
    lastError: null,
    resultSummary: null,
    previewUrl: null,
    createdAt: NOW - 3600_000,
    updatedAt: NOW - 60_000,
    finishedAt: null,
    ...overrides,
  };
}

const ITEMS: WorkItem[] = [
  makeItem({
    id: "wi-p0",
    number: 1,
    title: "敌兵波次 600 单位性能压测",
    status: "in_progress",
    priority: "p0",
    labels: ["重点"],
    progressPct: 60,
  }),
  makeItem({
    id: "wi-p1",
    number: 2,
    title: "武器合成公式平衡表",
    status: "needs_you",
    priority: "p1",
    progressPct: 90,
  }),
  makeItem({
    id: "wi-p2",
    number: 3,
    title: "技能升级 UI 动效微调",
    status: "planned",
    priority: "p2",
    assigneeMemberId: null,
    assignee: null,
    dueAt: NOW + 14 * DAY_MS,
  }),
  makeItem({
    id: "wi-ms",
    number: 4,
    title: "M2 核心战斗闭环",
    status: "in_progress",
    priority: "p3",
    isMilestone: true,
    itemType: "milestone",
  }),
  makeItem({
    id: "wi-done",
    number: 5,
    title: "冲刺无敌帧修复",
    status: "done",
    priority: "p2",
    progressPct: 100,
    completedAt: NOW - 3600_000,
  }),
];

const TIMELINE: BoardTimelineResponse = {
  projectId: PROJECT.id,
  nowMs: NOW,
  rangeStartAt: NOW - 3 * DAY_MS,
  rangeEndAt: NOW + 14 * DAY_MS,
  rows: [
    {
      id: "wi-p0",
      kind: "work_item",
      number: 1,
      title: "敌兵波次 600 单位性能压测",
      itemType: "task",
      status: "in_progress",
      priority: "p0",
      phaseName: "M2 核心战斗闭环",
      parentItemId: null,
      owner: MEMBER_SUMMARY,
      assignee: MEMBER_SUMMARY,
      startAt: NOW - DAY_MS,
      dueAt: NOW + 2 * DAY_MS,
      actualStartAt: null,
      completedAt: null,
      barSource: "explicit",
      isMilestone: false,
      progressPct: 60,
      healthFlags: [],
      version: 1,
      canEditSchedule: true,
      executions: [],
    },
    {
      id: "wi-ms",
      kind: "work_item",
      number: 4,
      title: "M2 核心战斗闭环",
      itemType: "milestone",
      status: "in_progress",
      priority: "p3",
      phaseName: "M2 核心战斗闭环",
      parentItemId: null,
      owner: MEMBER_SUMMARY,
      assignee: MEMBER_SUMMARY,
      startAt: NOW,
      dueAt: NOW + 5 * DAY_MS,
      actualStartAt: null,
      completedAt: null,
      barSource: "explicit",
      isMilestone: true,
      progressPct: 20,
      healthFlags: [],
      version: 1,
      canEditSchedule: true,
      executions: [],
    },
  ],
  unscheduledRows: [],
  links: [],
};

function makeStudioValue(overrides: Partial<StudioContextValue> = {}): StudioContextValue {
  return {
    authStatus: "authenticated",
    user: {
      id: "u-1",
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
    currentMemberId: "m-owner",
    projects: [PROJECT],
    selectedProjectId: PROJECT.id,
    projectViewMode: "overview",
    activeTab: "chat",
    members: [],
    dagByProject: {},
    dispatchVersionByProject: {},
    workItemsVersionByProject: {},
    orgMembersVersionByProject: {},
    liveWorkerActivityByTicketId: {},
    studioPlugins: [],
    rightDockOpen: false,
    rightDockTabs: [],
    activeRightDockTab: null,
    orgFeatureFlags: {
      org_member_templates_v1: true,
      org_work_items_board_v1: true,
      org_gantt_view_v1: true,
    },
    skills: [],
    setActiveTab: vi.fn(),
    openProjectView: vi.fn(),
    setProjectViewMode: vi.fn(),
    openExecutionDrawer: vi.fn(),
    openWorkerLiveSession: vi.fn(),
    openTaskInspector: vi.fn(),
    openKnowledgeDoc: vi.fn(),
    openRightDockPane: vi.fn(),
    openRightDock: vi.fn(),
    closeRightDock: vi.fn(),
    isProjectSubviewUnread: vi.fn(() => false),
    isCompletedJobUnread: vi.fn(() => false),
    markCompletedJobSeen: vi.fn(),
    bumpProjectDispatchVersion: vi.fn(),
    bumpWorkItemsVersion: vi.fn(),
    ...overrides,
  } as unknown as StudioContextValue;
}

describe("Unified UI v3 Track 3 — Task board 5-view redesign", () => {
  const openRightDockPane = vi.fn();

  beforeEach(() => {
    clearProjectOverviewCache();
    resetBoardUiState();
    mockBoardState.boardView = "kanban";
    mockSetBoardView.mockClear();
    openRightDockPane.mockClear();
    vi.restoreAllMocks();
    vi.spyOn(api, "listWorkItems").mockResolvedValue({ items: ITEMS } as never);
    vi.spyOn(api, "listProjectOrgMembers").mockResolvedValue({ members: MEMBERS } as never);
    vi.spyOn(api, "getProjectDispatch").mockResolvedValue({
      thread: { projectId: PROJECT.id, status: "idle", latestDigest: "M2 推进中" },
      jobs: [makeJob()],
      archivedJobsCount: 1,
      archivedDagTasksCount: 0,
    } as never);
    vi.spyOn(api, "listProjectTaskReports").mockResolvedValue({
      reports: [
        {
          taskId: "rep-1",
          title: "性能压测基线报告",
          executiveSummary: "600 单位稳定 60fps",
          updatedAt: NOW - 120_000,
        },
      ],
    } as never);
    vi.spyOn(api, "getProjectBoardTimeline").mockResolvedValue(TIMELINE as never);
    vi.spyOn(api, "listArchivedBoardItems").mockResolvedValue({ jobs: [], dagTasks: [] } as never);
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  function renderBoardHome(overrides: Partial<StudioContextValue> = {}) {
    const studio = makeStudioValue({ openRightDockPane, ...overrides });
    return render(
      <StudioContext.Provider value={studio}>
        <RightDockActionsContext.Provider
          value={{
            openRightDockPane,
            activateRightDockTab: vi.fn(),
            closeRightDockTab: vi.fn(),
            closeRightDock: vi.fn(),
          }}
        >
          <ProjectBoardHome />
        </RightDockActionsContext.Provider>
      </StudioContext.Provider>,
    );
  }

  it("renders single-row 48px PageHeader with QuietTabs, quiet progress, expandable search, FilterTrigger, ⋯ menu, short 新建 CTA, RightDockUtilityCluster, and ZERO second-row subbar", async () => {
    const user = userEvent.setup();
    renderBoardHome({ col2Open: false });

    await waitFor(() => {
      expect(screen.getByTestId("project-task-kanban-board")).toBeTruthy();
    });

    const header = screen.getByTestId("board-page-header");
    expect(header.className).toContain("gs-v2-page-header");
    expect(header.getAttribute("data-v2-page-header")).toBe("true");

    // QuietTabs underline 4 views (default kanban)
    const switcher = within(header).getByTestId("desktop-board-view-switcher");
    expect(switcher.getAttribute("data-variant")).toBe("underline");
    expect(within(switcher).queryByTestId("board-view-switcher-overview")).toBeNull();
    for (const key of ["kanban", "list", "gantt", "dependency"]) {
      expect(within(switcher).getByTestId(`board-view-switcher-${key}`)).toBeTruthy();
    }

    // Quiet progress text (5 work items, 1 done)
    const progress = within(header).getByTestId("board-header-progress");
    expect(progress.textContent).toContain("1/5");
    const activeWorkersToggle = within(header).getByTestId("kanban-active-workers-toggle");
    await user.click(activeWorkersToggle);
    expect(await screen.findByTestId("kanban-active-workers-panel")).toBeTruthy();
    fireEvent.keyDown(window, { key: "Escape" });

    // No duplicate preview button; RightDockUtilityCluster present
    expect(within(header).queryByTestId("board-header-preview-btn")).toBeNull();
    expect(within(header).getByTestId("header-tool-browser")).toBeTruthy();
    expect(within(header).getByTestId("header-tool-preview")).toBeTruthy();
    expect(within(header).getByTestId("header-tool-add-pane")).toBeTruthy();
    expect(within(header).getByTestId("header-tool-dock-toggle")).toBeTruthy();

    // Unique short primary CTA: 新建
    const createBtn = within(header).getByTestId("board-header-create-btn");
    expect(createBtn.textContent?.trim()).toBe("新建");

    // NO second-row toolbar when hosted
    expect(screen.queryByTestId("project-kanban-summary")).toBeNull();
    expect(document.querySelector(".gs-v2-board-subbar")).toBeNull();

    // Expandable search via click and Esc, and via "/" shortcut
    await user.click(within(header).getByTestId("board-header-search-toggle"));
    const searchInput = await within(header).findByTestId("kanban-search-input");
    expect(searchInput).toBeInTheDocument();
    fireEvent.keyDown(searchInput, { key: "Escape" });
    expect(within(header).queryByTestId("kanban-search-input")).toBeNull();

    fireEvent.keyDown(window, { key: "/" });
    expect(await within(header).findByTestId("kanban-search-input")).toBeInTheDocument();

    // ⋯ menu contains refresh, 15s auto-refresh, batch cleanup, and archived
    await user.click(within(header).getByTestId("kanban-batch-actions-trigger"));
    const moreMenu = await screen.findByTestId("kanban-batch-actions-menu");
    expect(moreMenu.textContent).toContain("刷新数据");
    expect(moreMenu.textContent).toContain("自动刷新");
    expect(within(moreMenu).getByTestId("kanban-batch-cleanup-trigger")).toBeTruthy();
    expect(within(moreMenu).getByTestId("kanban-archived-drawer-trigger")).toBeTruthy();
  });

  it("renders Owner borderless monospace P0/P1/P2/P3 priorities on WorkItemCard and eliminates signal bars", () => {
    const onOpen = vi.fn();
    const { rerender } = render(
      <WorkItemCard
        item={ITEMS[0]!}
        onOpen={onOpen}
        onClaim={vi.fn()}
        onComplete={vi.fn()}
        onArchive={vi.fn()}
      />,
    );
    const cardP0 = screen.getByTestId("kanban-work-item-card-wi-p0");
    expect(cardP0.querySelector(".gs-v2-prio-bar")).toBeNull();
    const p0Label = within(cardP0).getByTestId("work-item-priority-label");
    expect(p0Label.textContent).toBe("P0");
    expect(p0Label.getAttribute("aria-label")).toBe("优先级：紧急 (P0)");

    rerender(
      <WorkItemCard
        item={ITEMS[1]!}
        onOpen={onOpen}
        onClaim={vi.fn()}
        onComplete={vi.fn()}
      />,
    );
    const cardP1 = screen.getByTestId("kanban-work-item-card-wi-p1");
    expect(cardP1.querySelector(".gs-v2-prio-bar")).toBeNull();
    const p1Label = within(cardP1).getByTestId("work-item-priority-label");
    expect(p1Label.textContent).toBe("P1");
    expect(p1Label.getAttribute("aria-label")).toBe("优先级：高 (P1)");

    rerender(
      <WorkItemCard
        item={ITEMS[2]!}
        onOpen={onOpen}
        onClaim={vi.fn()}
        onComplete={vi.fn()}
      />,
    );
    const cardP2 = screen.getByTestId("kanban-work-item-card-wi-p2");
    expect(cardP2.querySelector(".gs-v2-prio-bar")).toBeNull();
    const p2Label = within(cardP2).getByTestId("work-item-priority-label");
    expect(p2Label.textContent).toBe("P2");
    expect(p2Label.getAttribute("aria-label")).toBe("优先级：中 (P2)");

    rerender(
      <WorkItemCard
        item={ITEMS[3]!}
        onOpen={onOpen}
        onClaim={vi.fn()}
        onComplete={vi.fn()}
      />,
    );
    const cardP3 = screen.getByTestId("kanban-work-item-card-wi-ms");
    expect(cardP3.querySelector(".gs-v2-prio-bar")).toBeNull();
    const p3Label = within(cardP3).getByTestId("work-item-priority-label");
    expect(p3Label.textContent).toBe("P3");
    expect(p3Label.getAttribute("aria-label")).toBe("优先级：低 (P3)");
  });

  it("uses clean 4-row WorkItemCard with NO constant claim/complete buttons and opens right dock on card click", async () => {
    const user = userEvent.setup();
    const onOpen = vi.fn();
    const onClaim = vi.fn();
    const onComplete = vi.fn();
    const onArchive = vi.fn();

    render(
      <WorkItemCard
        item={ITEMS[2]!}
        onOpen={onOpen}
        onClaim={onClaim}
        onComplete={onComplete}
        onArchive={onArchive}
      />,
    );

    const card = screen.getByTestId("kanban-work-item-card-wi-p2");
    // L3 independent from L4
    const chipRow = within(card).getByTestId("work-item-chip-row-wi-p2");
    const metaRow = within(card).getByTestId("work-item-meta-row-wi-p2");
    expect(chipRow.parentElement).toBe(metaRow.parentElement);
    expect(chipRow.textContent).toContain("M2 核心战斗闭环");
    expect(metaRow.textContent).toContain("未指派");

    // Zero constant claim/complete buttons on card face
    expect(within(card).queryByTestId("work-item-claim-wi-p2")).toBeNull();
    expect(within(card).queryByTestId("work-item-complete-wi-p2")).toBeNull();

    // Clicking card opens work_item
    await user.click(card);
    expect(onOpen).toHaveBeenCalledWith("wi-p2");

    // Hover ⋯ menu exposes claim, complete, archive
    await user.click(within(card).getByTestId("work-item-menu-trigger-wi-p2"));
    const claimItem = await screen.findByTestId("work-item-claim-wi-p2");
    await user.click(claimItem);
    expect(onClaim).toHaveBeenCalledWith(ITEMS[2]);

    await user.click(within(card).getByTestId("work-item-menu-trigger-wi-p2"));
    await user.click(await screen.findByTestId("work-item-complete-wi-p2"));
    expect(onComplete).toHaveBeenCalledWith(ITEMS[2]);

    await user.click(within(card).getByTestId("work-item-menu-trigger-wi-p2"));
    await user.click(await screen.findByTestId("work-item-archive-wi-p2"));
    expect(onArchive).toHaveBeenCalledWith(ITEMS[2]);
  });

  it("filters across views via single BoardFilterPopover and clears active filters cleanly", async () => {
    const user = userEvent.setup();
    renderBoardHome();

    await waitFor(() => {
      expect(screen.getByTestId("kanban-work-item-card-wi-p0")).toBeTruthy();
    });

    const filterTrigger = screen.getByTestId("board-header-filter-trigger");
    await user.click(filterTrigger);
    const popover = await screen.findByTestId("board-filter-popover");

    // Stage dropdown (replacing duplicated focus wall per #37)
    expect(within(popover).getByTestId("board-stage-filter")).toBeTruthy();
    // Lifecycle states (3 states)
    for (const key of ["all", "active", "stale"]) {
      expect(within(popover).getByTestId(`kanban-filter-${key}`)).toBeTruthy();
    }

    // Priority filter P0 (StudioSelect)
    await user.click(within(popover).getByTestId("board-priority-filter"));
    await user.click(await screen.findByRole("option", { name: "P0 · 紧急" }));
    expect(screen.getByTestId("kanban-work-item-card-wi-p0")).toBeTruthy();
    expect(screen.queryByTestId("kanban-work-item-card-wi-p1")).toBeNull();

    // Milestone-only filter
    await user.click(within(popover).getByTestId("board-priority-filter"));
    await user.click(await screen.findByRole("option", { name: "全部优先级" }));
    await user.click(within(popover).getByTestId("board-filter-milestone-only"));
    expect(screen.getByTestId("kanban-work-item-card-wi-ms")).toBeTruthy();
    expect(screen.queryByTestId("kanban-work-item-card-wi-p0")).toBeNull();

    // Clear all resets everything
    await user.click(within(popover).getByTestId("board-clear-all-filters"));
    expect(screen.getByTestId("kanban-work-item-card-wi-p0")).toBeTruthy();
    expect(screen.getByTestId("kanban-work-item-card-wi-p1")).toBeTruthy();
    expect(filterTrigger.getAttribute("data-active")).toBe("false");

    // View-specific options appear in gantt & dependency views (zoom deduplicated per #37)
    await user.click(screen.getByTestId("board-view-switcher-gantt"));
    await waitFor(() => expect(screen.getByTestId("board-gantt-view")).toBeTruthy());
    await user.click(screen.getByTestId("board-header-filter-trigger"));
    const ganttPopover = await screen.findByTestId("board-filter-popover");
    expect(within(ganttPopover).queryByTestId("gantt-filter-zoom-day")).toBeNull();
    expect(within(ganttPopover).getByTestId("gantt-filter-group-select")).toBeTruthy();

    await user.click(screen.getByTestId("board-view-switcher-dependency"));
    await waitFor(() => expect(screen.getByTestId("board-dependency-view")).toBeTruthy());
    await user.click(screen.getByTestId("board-header-filter-trigger"));
    const depPopover = await screen.findByTestId("board-filter-popover");
    expect(within(depPopover).getByTestId("dependency-critical-toggle")).toBeTruthy();
    expect(within(depPopover).getByTestId("dependency-blocked-only-toggle")).toBeTruthy();
  });

  it("removes duplicate refresh meta strip on embedded ProjectOverviewHome and opens right dock for reports & members", async () => {
    const user = userEvent.setup();
    render(
      <StudioContext.Provider value={makeStudioValue({ openRightDockPane })}>
        <RightDockActionsContext.Provider
          value={{
            openRightDockPane,
            activateRightDockTab: vi.fn(),
            closeRightDockTab: vi.fn(),
            closeRightDock: vi.fn(),
          }}
        >
          <ProjectOverviewHome
            project={PROJECT}
            onOpenWorkItem={vi.fn()}
            onCreateWorkItem={vi.fn()}
            embeddedInBoardShell
          />
        </RightDockActionsContext.Provider>
      </StudioContext.Provider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId("overview-recent-reports")).toBeTruthy();
    });

    expect(screen.queryByTestId("overview-meta-strip")).toBeNull();
    expect(screen.queryByTestId("board-overview-refresh-btn")).toBeNull();

    // Recent report opens right dock task_report
    await user.click(within(screen.getByTestId("overview-recent-reports")).getByText("性能压测基线报告"));
    expect(openRightDockPane).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "task_report",
        payload: expect.objectContaining({ projectId: PROJECT.id, taskId: "rep-1" }),
      }),
    );

    // Member activity opens right dock member_profile
    openRightDockPane.mockClear();
    await user.click(within(screen.getByTestId("overview-member-activity")).getByText("系统程序"));
    expect(openRightDockPane).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "member_profile",
        payload: expect.objectContaining({ projectId: PROJECT.id, memberId: "m-dev" }),
      }),
    );
  });

  it("enforces zero fractional px, zero <11px fonts, zero backdrop-filter, zero signal bars, and @container board grid across Track 3 files", () => {
    const webSrc = path.resolve(__dirname, "../src");
    const files = [
      "components/v3/board/ProjectBoardHome.tsx",
      "components/v3/board/ProjectOverviewHome.tsx",
      "components/v3/board/BoardFilterPopover.tsx",
      "components/v3/board/BoardHeader.tsx",
      "components/v3/board/BoardDependencyView.tsx",
      "components/board/WorkItemCard.tsx",
      "components/board/ProjectBoardListView.tsx",
      "components/board/ProjectBoardGanttView.tsx",
      "components/ProjectTaskKanbanBoard.tsx",
      "styles/v3/board.css",
    ];
    for (const rel of files) {
      const fullPath = path.join(webSrc, rel);
      const src = fs.readFileSync(fullPath, "utf8");
      expect(src, `${rel}: fractional font size`).not.toMatch(/(?:text-\[|font-size\s*:\s*)\d+\.\d+px/);
      expect(src, `${rel}: <11px font size`).not.toMatch(/(?:text-\[(?:[0-9]|10)px\]|font-size\s*:\s*(?:[0-9]|10)px)/);
      expect(src, `${rel}: backdrop-filter`).not.toMatch(/backdrop-filter/);
      expect(src, `${rel}: gs-v2-prio-bar`).not.toContain("gs-v2-prio-bar");
    }

    const css = fs.readFileSync(path.join(webSrc, "styles/v3/board.css"), "utf8");
    expect(css).toContain("@container (min-width: 1080px)");
    expect(css).toContain("repeat(4, minmax(244px, 1fr)) minmax(196px, 212px)");
    expect(css).toContain("repeat(5, minmax(244px, 1fr))");
    expect(css).not.toContain("@media (min-width: 1280px)");
  });
});

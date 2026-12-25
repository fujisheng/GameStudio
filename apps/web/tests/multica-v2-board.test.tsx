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
  boardView: "overview",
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
        boardView,
        setBoardView: mockSetBoardView,
        enterProjectComm: vi.fn(),
        enterProjectBoard: vi.fn(),
        openGlobalOverview: vi.fn(),
        globalFilter: "all",
        needsYouCount: 0,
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
import { ProjectTaskKanbanBoard } from "../src/components/ProjectTaskKanbanBoard";
import { WorkItemCard } from "../src/components/board/WorkItemCard";

const NOW = 1_766_600_000_000;
const PROJECT: Project = {
  id: "p-star",
  name: "星际幸存者",
  slug: "star-survivor",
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
  displayName: "周程序",
  slug: "dev",
  userId: null,
  avatar: {},
};

const MEMBERS: ProjectOrgMember[] = [
  {
    id: "pm-dev",
    projectId: PROJECT.id,
    memberId: "m-dev",
    kind: "bot",
    slug: "dev",
    displayName: "周程序",
    userId: null,
    orgRole: "member",
    title: "主程序",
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
    phaseName: "M2",
    ownerMemberId: "m-dev",
    assigneeMemberId: "m-dev",
    claimedAt: null,
    requesterMemberId: null,
    reviewerMemberId: null,
    needsYouMemberId: null,
    needsYouPayload: null,
    startAt: NOW - DAY_MS,
    dueAt: NOW + 3 * DAY_MS,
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
    id: "job-1",
    projectId: PROJECT.id,
    dispatchMessageId: null,
    orcaDispatchId: null,
    taskTitle: "压测对象池实现",
    roleLabel: "主程",
    agentId: "antigravity",
    modelId: "claude-sonnet",
    worktreeMode: "isolated_worktree",
    skillIds: [],
    specMd: "实现对象池",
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
  makeItem({ id: "wi-plan", number: 201, title: "技能树 UI 草图", status: "planned", priority: "p2" }),
  makeItem({ id: "wi-run", number: 202, title: "敌兵波次对象池", status: "in_progress", priority: "p0", labels: ["重点"], progressPct: 68 }),
  makeItem({ id: "wi-ny", number: 203, title: "武器合成公式拍板", status: "needs_you", priority: "p1", labels: ["重点"], progressPct: 90 }),
  makeItem({ id: "wi-blk", number: 204, title: "Android 签名证书等待", status: "blocked", priority: "p1", blockedReason: "等待证书" }),
  makeItem({ id: "wi-done", number: 205, title: "冲刺无敌帧修复", status: "done", priority: "p0", progressPct: 100 }),
];

const TIMELINE: BoardTimelineResponse = {
  projectId: PROJECT.id,
  nowMs: NOW,
  rangeStartAt: NOW - 3 * DAY_MS,
  rangeEndAt: NOW + 14 * DAY_MS,
  rows: [
    {
      id: "wi-run",
      kind: "work_item",
      number: 202,
      title: "敌兵波次对象池",
      itemType: "task",
      status: "in_progress",
      priority: "p0",
      phaseName: "M2",
      parentItemId: null,
      owner: MEMBER_SUMMARY,
      assignee: MEMBER_SUMMARY,
      startAt: NOW - DAY_MS,
      dueAt: NOW + 4 * DAY_MS,
      actualStartAt: null,
      completedAt: null,
      barSource: "explicit",
      isMilestone: false,
      progressPct: 68,
      healthFlags: [],
      version: 1,
      canEditSchedule: true,
      executions: [],
    },
    {
      id: "wi-ny",
      kind: "work_item",
      number: 203,
      title: "武器合成公式拍板",
      itemType: "task",
      status: "needs_you",
      priority: "p1",
      phaseName: "M2",
      parentItemId: null,
      owner: MEMBER_SUMMARY,
      assignee: MEMBER_SUMMARY,
      startAt: NOW,
      dueAt: NOW + 2 * DAY_MS,
      actualStartAt: null,
      completedAt: null,
      barSource: "explicit",
      isMilestone: false,
      progressPct: 90,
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
      displayName: "叶凡华",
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

describe("Multica UI v2 Track B1 — board workspace", () => {
  const openRightDockPane = vi.fn();

  beforeEach(() => {
    clearProjectOverviewCache();
    resetBoardUiState();
    mockBoardState.boardView = "overview";
    mockSetBoardView.mockClear();
    openRightDockPane.mockClear();
    vi.restoreAllMocks();
    vi.spyOn(api, "listWorkItems").mockResolvedValue({ items: ITEMS } as never);
    vi.spyOn(api, "listProjectOrgMembers").mockResolvedValue({ members: MEMBERS } as never);
    vi.spyOn(api, "getProjectDispatch").mockResolvedValue({
      thread: { projectId: PROJECT.id, status: "idle", latestDigest: "M2 冲刺推进中" },
      jobs: [makeJob()],
      archivedJobsCount: 1,
      archivedDagTasksCount: 0,
    } as never);
    vi.spyOn(api, "listProjectTaskReports").mockResolvedValue({ reports: [] } as never);
    vi.spyOn(api, "getProjectBoardTimeline").mockResolvedValue(TIMELINE as never);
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

  it("unifies 5-view QuietTabs, FilterTrigger popover, RightDockUtilityCluster, and single short create button inside 48px PageHeader", async () => {
    const user = userEvent.setup();
    renderBoardHome();

    await waitFor(() => {
      expect(screen.getByTestId("milestone-summary-card")).toBeTruthy();
    });

    const header = screen.getByTestId("board-page-header");
    expect(header.className).toContain("gs-v2-page-header");

    const switcher = within(header).getByTestId("desktop-board-view-switcher");
    for (const key of ["overview", "kanban", "list", "gantt", "dependency"]) {
      expect(within(switcher).getByTestId(`board-view-switcher-${key}`)).toBeTruthy();
    }

    // FilterTrigger opens BoardFilterPopover containing quick filters
    const filterTrigger = within(header).getByTestId("board-header-filter-trigger");
    await user.click(filterTrigger);
    const popover = await screen.findByTestId("board-filter-popover");
    expect(within(popover).getByTestId("board-quick-filter-all")).toHaveTextContent("全部");
    expect(within(popover).getByTestId("board-quick-filter-needs_you")).toHaveTextContent("待我拍板");
    expect(within(popover).getByTestId("board-quick-filter-running")).toHaveTextContent("运行中");
    fireEvent.keyDown(window, { key: "Escape" });

    // Overview must NOT have a duplicate create button or duplicate preview button
    expect(within(header).getByTestId("board-header-create-btn")).toHaveTextContent("新建");
    expect(screen.queryByTestId("board-overview-create-btn")).toBeNull();
    expect(within(header).queryByTestId("board-header-preview-btn")).toBeNull();

    // Header utility cluster preview icon opens right dock game_preview pane
    await user.click(within(header).getByTestId("header-tool-preview"));
    expect(openRightDockPane).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "game_preview",
        payload: expect.objectContaining({ projectId: PROJECT.id }),
      }),
    );

    // Header create button opens WorkItemCreateModal
    await user.click(within(header).getByTestId("board-header-create-btn"));
    expect(await screen.findByTestId("work-item-create-modal")).toBeTruthy();
    fireEvent.keyDown(document, { key: "Escape" });

    // Switching to kanban keeps single create button, single view switcher, and zero second-row toolbar
    await user.click(within(switcher).getByTestId("board-view-switcher-kanban"));
    await waitFor(() => {
      expect(screen.getByTestId("project-task-kanban-board")).toBeTruthy();
    });
    expect(screen.queryByTestId("kanban-create-work-item-btn")).toBeNull();
    expect(screen.queryByTestId("board-view-switcher")).toBeNull();
    expect(screen.queryByTestId("project-kanban-summary")).toBeNull();
  });

  it("filters overview, kanban, and list views consistently with FilterPopover quick filters", async () => {
    const user = userEvent.setup();
    renderBoardHome();

    await waitFor(() => {
      expect(screen.getByTestId("key-tasks-list")).toBeTruthy();
    });

    // Open filter popover and filter to 待我拍板
    await user.click(screen.getByTestId("board-header-filter-trigger"));
    const popover = await screen.findByTestId("board-filter-popover");
    await user.click(within(popover).getByTestId("board-quick-filter-needs_you"));
    const keyTasks = screen.getByTestId("key-tasks-list");
    expect(keyTasks.textContent).toContain("武器合成公式拍板");
    expect(keyTasks.textContent).not.toContain("敌兵波次对象池");

    // Kanban: retains 待我拍板 filter
    await user.click(screen.getByTestId("board-view-switcher-kanban"));
    await waitFor(() => {
      expect(screen.getByTestId("kanban-work-item-card-wi-ny")).toBeTruthy();
    });
    expect(screen.queryByTestId("kanban-work-item-card-wi-run")).toBeNull();
    expect(screen.queryByTestId("kanban-job-card-job-1")).toBeNull();

    // Re-open filter popover (outside click on tab closed it) and switch to 运行中
    await user.click(screen.getByTestId("board-header-filter-trigger"));
    const kanbanPopover = await screen.findByTestId("board-filter-popover");
    await user.click(within(kanbanPopover).getByTestId("board-quick-filter-running"));
    expect(screen.getByTestId("kanban-work-item-card-wi-run")).toBeTruthy();
    expect(screen.getByTestId("kanban-job-card-job-1")).toBeTruthy();
    expect(screen.queryByTestId("kanban-work-item-card-wi-ny")).toBeNull();

    // Switch to List and restore 全部
    await user.click(screen.getByTestId("board-view-switcher-list"));
    await waitFor(() => {
      expect(screen.getByTestId("board-list-view")).toBeTruthy();
    });
    expect(screen.getByTestId("board-list-view").className).toContain("gs-v2-board-surface");
    expect(screen.getByTestId("board-list-view").textContent).toContain("敌兵波次对象池");
    expect(screen.getByTestId("board-list-view").textContent).not.toContain("武器合成公式拍板");

    await user.click(screen.getByTestId("board-header-filter-trigger"));
    const listPopover = await screen.findByTestId("board-filter-popover");
    await user.click(within(listPopover).getByTestId("board-quick-filter-all"));
    expect(screen.getByTestId("board-list-view").textContent).toContain("武器合成公式拍板");
    expect(screen.getByTestId("board-list-view").textContent).toContain("敌兵波次对象池");
  });

  it("renders Multica 280px 16px-radius board columns, 4-row restrained cards with borderless P0/P1, and board.css tokens", async () => {
    const cssPath = path.resolve(__dirname, "../src/styles/v3/board.css");
    const css = fs.readFileSync(cssPath, "utf8");
    expect(css).toContain("280px");
    expect(css).toContain("var(--radius-board-column, 16px)");
    expect(css).toContain("var(--board-column-bg");
    expect(css).toContain("var(--surface-border");
    expect(css).toContain("var(--gs-ring-w");
    expect(css).not.toContain("gs-v2-prio-bar");

    mockBoardState.boardView = "kanban";
    renderBoardHome();
    await waitFor(() => {
      expect(screen.getByTestId("project-task-kanban-board")).toBeTruthy();
    });

    for (const colKey of [
      "planned",
      "in_progress",
      "needs_you",
      "waiting_blocked",
      "done",
    ]) {
      const col = screen.getByTestId(`kanban-column-${colKey}`);
      expect(col.className).toContain("gs-v2-board-column");
      expect(col.className).toContain("gs-squircle");
    }

    cleanup();
    render(
      <WorkItemCard
        item={ITEMS[1]!}
        onOpen={vi.fn()}
        onClaim={vi.fn()}
        onComplete={vi.fn()}
      />,
    );
    const card = screen.getByTestId("kanban-work-item-card-wi-run");
    expect(card.className).toContain("gs-v2-board-card");
    expect(card.className).toContain("gs-squircle");
    expect(card.querySelector(".gs-v2-prio-bar")).toBeNull();
    expect(within(card).getByTestId("work-item-priority-label")).toHaveTextContent("P0");
    expect(card.textContent).toContain("WI-202");
    expect(card.textContent).toContain("敌兵波次对象池");
    expect(card.textContent).toContain("周程序");
  });

  it("tucks batch cleanup and archive actions inside the ⋯ menu with Escape support", async () => {
    const user = userEvent.setup();
    const onLoadArchivedItems = vi.fn().mockResolvedValue({ jobs: [], dagTasks: [] });
    render(
      <ProjectTaskKanbanBoard
        projectId={PROJECT.id}
        projectName={PROJECT.name}
        jobs={[
          makeJob({ id: "job-failed", status: "failed", taskTitle: "失败工单" }),
        ]}
        dagTasks={[]}
        archivedJobsCount={2}
        threadStatus="idle"
        loading={false}
        autoRefresh={false}
        onToggleAutoRefresh={vi.fn()}
        refreshIntervalSec={15}
        lastUpdatedAt={NOW}
        onRefreshNow={vi.fn()}
        onSelectJob={vi.fn()}
        onBatchCleanup={vi.fn()}
        onLoadArchivedItems={onLoadArchivedItems}
        onBackToChat={vi.fn()}
      />,
    );

    // Hidden before opening ⋯ menu
    expect(screen.queryByTestId("kanban-batch-cleanup-trigger")).toBeNull();
    expect(screen.queryByTestId("kanban-archived-drawer-trigger")).toBeNull();

    // Open menu -> Escape closes it
    const trigger = screen.getByTestId("kanban-batch-actions-trigger");
    await user.click(trigger);
    expect(screen.getByTestId("kanban-batch-actions-menu")).toBeTruthy();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByTestId("kanban-batch-actions-menu")).toBeNull();

    // Open menu -> click batch cleanup -> opens modal and closes menu
    await user.click(trigger);
    await user.click(screen.getByTestId("kanban-batch-cleanup-trigger"));
    expect(screen.queryByTestId("kanban-batch-actions-menu")).toBeNull();
    expect(await screen.findByTestId("kanban-batch-cleanup-modal")).toBeTruthy();
    fireEvent.keyDown(window, { key: "Escape" });

    // Open menu -> click archived -> opens panel and closes menu
    await user.click(trigger);
    await user.click(screen.getByTestId("kanban-archived-drawer-trigger"));
    expect(screen.queryByTestId("kanban-batch-actions-menu")).toBeNull();
    expect(onLoadArchivedItems).toHaveBeenCalledTimes(1);
    expect(await screen.findByTestId("kanban-archived-panel")).toBeTruthy();
  });

  it("renders list, gantt, and dependency views with Multica surface classes", async () => {
    const user = userEvent.setup();
    renderBoardHome();
    await waitFor(() => {
      expect(screen.getByTestId("board-page-header")).toBeTruthy();
    });

    await user.click(screen.getByTestId("board-view-switcher-list"));
    const listView = await screen.findByTestId("board-list-view");
    expect(listView.className).toContain("gs-v2-board-surface");

    await user.click(screen.getByTestId("board-view-switcher-gantt"));
    const ganttView = await screen.findByTestId("board-gantt-view");
    expect(ganttView.className).toContain("gs-v2-board-surface");

    await user.click(screen.getByTestId("board-view-switcher-dependency"));
    const depView = await screen.findByTestId("board-dependency-view");
    expect(depView.querySelector(".gs-v3-dep-canvas")).not.toBeNull();
  });

  it("routes legacy board mode into ProjectBoardHome with 48px header, 5 tabs, and default kanban (P1-01)", async () => {
    const appShellSrc = fs.readFileSync(
      path.resolve(__dirname, "../src/components/AppShell.tsx"),
      "utf8",
    );
    expect(appShellSrc).toContain('if (projectViewMode === "overview" || projectViewMode === "board")');

    mockBoardState.boardView = "overview";
    renderBoardHome({ projectViewMode: "board" });

    const header = await screen.findByTestId("board-page-header");
    expect(header.className).toContain("gs-v2-page-header");
    for (const tab of ["overview", "kanban", "list", "gantt", "dependency"]) {
      expect(within(header).getByTestId(`board-view-switcher-${tab}`)).toBeInTheDocument();
    }
    expect(await screen.findByTestId("project-task-kanban-board")).toBeInTheDocument();
    expect(screen.getByTestId("kanban-column-planned")).toBeInTheDocument();
  });

  it("scrubs internal item:N IDs from overview director digest (P2-06)", async () => {
    vi.spyOn(api, "getProjectDispatch").mockResolvedValue({
      thread: {
        projectId: PROJECT.id,
        status: "idle",
        latestDigest: "待拍板 item:1 阻塞 item:8 请尽快处理",
      },
      jobs: [makeJob()],
      archivedJobsCount: 0,
      archivedDagTasksCount: 0,
    } as never);
    mockBoardState.boardView = "overview";
    renderBoardHome();

    const digestCard = await screen.findByTestId("overview-director-digest");
    await waitFor(() => {
      expect(digestCard.textContent).toContain("WI-1");
      expect(digestCard.textContent).toContain("WI-8");
    });
    expect(digestCard.textContent).not.toContain("item:1");
    expect(digestCard.textContent).not.toContain("item:8");
  });

  it("keeps hook order stable when projects load after initial empty render (React #310)", async () => {
    const emptyStudio = makeStudioValue({ projects: [] });
    const loadedStudio = makeStudioValue({ projects: [PROJECT] });
    const dockValue = {
      openRightDockPane,
      activateRightDockTab: vi.fn(),
      closeRightDockTab: vi.fn(),
      closeRightDock: vi.fn(),
    };

    const { rerender } = render(
      <StudioContext.Provider value={emptyStudio}>
        <RightDockActionsContext.Provider value={dockValue}>
          <ProjectBoardHome />
        </RightDockActionsContext.Provider>
      </StudioContext.Provider>,
    );
    expect(screen.getByTestId("v3-project-board-empty")).toBeInTheDocument();

    rerender(
      <StudioContext.Provider value={loadedStudio}>
        <RightDockActionsContext.Provider value={dockValue}>
          <ProjectBoardHome />
        </RightDockActionsContext.Provider>
      </StudioContext.Provider>,
    );
    expect(await screen.findByTestId("board-page-header")).toBeInTheDocument();
  });

  it("splits milestone/phase chip (Row 3) from assignee/claim/meta row (Row 4) and uses @container board grid (NEW-P2-01)", async () => {
    const cssPath = path.resolve(__dirname, "../src/styles/v3/board.css");
    const css = fs.readFileSync(cssPath, "utf8");
    expect(css).toContain(".gs-v2-board-scroll-wrap");
    expect(css).toMatch(/\.gs-v2-board-scroll-wrap\s*\{[^}]*container-type:\s*inline-size/);
    expect(css).toContain("@container (min-width: 1080px)");
    expect(css).not.toContain("@media (min-width: 1280px)");

    // Assigned card with phase chip
    render(
      <WorkItemCard
        item={makeItem({
          id: "wi-assigned-chip",
          number: 211,
          title: "敌兵波次对象池",
          phaseName: "M2 核心战斗闭环",
          dueAt: NOW + 2 * DAY_MS,
        })}
        onOpen={vi.fn()}
        onClaim={vi.fn()}
        onComplete={vi.fn()}
      />,
    );
    const assignedCard = screen.getByTestId("kanban-work-item-card-wi-assigned-chip");
    const assignedChipRow = within(assignedCard).getByTestId("work-item-chip-row-wi-assigned-chip");
    const assignedMetaRow = within(assignedCard).getByTestId("work-item-meta-row-wi-assigned-chip");
    expect(assignedChipRow.parentElement).toBe(assignedMetaRow.parentElement);
    expect(assignedChipRow.textContent).toContain("M2 核心战斗闭环");
    expect(assignedChipRow.textContent).not.toContain("周程序");
    expect(within(assignedMetaRow).getByTestId("work-item-member-name")).toHaveTextContent("周程序");
    expect(assignedMetaRow.textContent).not.toContain("M2 核心战斗闭环");

    // Unassigned milestone card (like WI-9): zero constant claim/complete buttons on face; moved into ⋯ menu
    cleanup();
    const user = userEvent.setup();
    render(
      <WorkItemCard
        item={makeItem({
          id: "wi-milestone-unassigned",
          number: 9,
          title: "M2 核心战斗闭环",
          isMilestone: true,
          phaseName: "M2 核心战斗闭环",
          assigneeMemberId: null,
          assignee: null,
          ownerMemberId: "m-owner",
          owner: null,
          dueAt: NOW + 4 * DAY_MS,
        })}
        onOpen={vi.fn()}
        onClaim={vi.fn()}
        onComplete={vi.fn()}
      />,
    );
    const msCard = screen.getByTestId("kanban-work-item-card-wi-milestone-unassigned");
    const msChipRow = within(msCard).getByTestId("work-item-chip-row-wi-milestone-unassigned");
    const msMetaRow = within(msCard).getByTestId("work-item-meta-row-wi-milestone-unassigned");
    expect(msChipRow.parentElement).toBe(msMetaRow.parentElement);
    expect(msChipRow.textContent).toContain("M2 核心战斗闭环");
    expect(msChipRow.textContent).not.toContain("认领");
    expect(within(msCard).queryByTestId("work-item-claim-wi-milestone-unassigned")).toBeNull();
    expect(within(msCard).queryByTestId("work-item-complete-wi-milestone-unassigned")).toBeNull();
    expect(msMetaRow.textContent).not.toContain("M2 核心战斗闭环");
    await user.click(within(msCard).getByTestId("work-item-menu-trigger-wi-milestone-unassigned"));
    expect(await screen.findByTestId("work-item-claim-wi-milestone-unassigned")).toBeInTheDocument();
    expect(screen.getByTestId("work-item-complete-wi-milestone-unassigned")).toBeInTheDocument();
  });
});

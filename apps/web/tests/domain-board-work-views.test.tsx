import { useSyncExternalStore } from "react";
import fs from "node:fs";
import path from "node:path";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeJob as makeSharedJob } from "./helpers/studio-fixtures";
import { type BoardTimelineResponse, DAY_MS, type Project, type ProjectOrgMember, type WorkItem } from "@gamestudio/protocol";
import { api, type WorkerJob } from "../src/lib/api";
import { RightDockActionsContext } from "../src/lib/right-dock";
import { StudioContext, type StudioContextValue } from "../src/lib/store";
import { clearProjectOverviewCache, resetBoardUiState } from "../src/lib/v3/use-project-overview-data";
import { ProjectBoardHome } from "../src/components/v3/board/ProjectBoardHome";
import { ProjectTaskKanbanBoard } from "../src/components/ProjectTaskKanbanBoard";
import { WorkItemCard } from "../src/components/board/WorkItemCard";

const workspaceV3HookRef: { current: () => Record<string, unknown> } = { current: () => ({}) };

vi.mock("../src/lib/v3/workspace-context", () => ({
  useOptionalWorkspaceV3: () => workspaceV3HookRef.current(),
}));

describe("[multica-v2-board]", () => {
  beforeEach(() => {
    workspaceV3HookRef.current = () => {
      const boardView = useSyncExternalStore(
        (cb) => {
          mockBoardState.listeners.add(cb);
          return () => mockBoardState.listeners.delete(cb);
        },
        () => mockBoardState.boardView,
        () => mockBoardState.boardView,
      );
      return {
        activeDomain: "board",
        setActiveDomain: mockSetActiveDomain,
        boardView,
        setBoardView: mockSetBoardView,
        enterProjectComm: vi.fn(),
        enterProjectTasks: mockEnterProjectTasks,
        enterProjectBoard: vi.fn(),
        openGlobalOverview: vi.fn(),
        globalFilter: "all",
        needsYouCount: 0,
        projectNeedsYouItems: [],
        projectAttentionById: {},
        pinnedProjectIds: [],
      };
    };
  });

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

  const mockSetActiveDomain = vi.fn();

  const mockEnterProjectTasks = vi.fn();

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
    return makeSharedJob({
      id: "job-1",
      projectId: PROJECT.id,
      taskTitle: "压测对象池实现",
      roleLabel: "主程",
      agentId: "antigravity",
      modelId: "claude-sonnet",
      specMd: "实现对象池",
      createdAt: NOW - 3600_000,
      updatedAt: NOW - 60_000,
      ...overrides,
    });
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
      mockSetActiveDomain.mockClear();
      mockEnterProjectTasks.mockClear();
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

    it("unifies 4-view QuietTabs, FilterTrigger popover, RightDockUtilityCluster, and single short create button inside 48px PageHeader", async () => {
      const user = userEvent.setup();
      renderBoardHome();

      await waitFor(() => {
        expect(screen.getByTestId("project-task-kanban-board")).toBeTruthy();
      });

      const header = screen.getByTestId("board-page-header");
      expect(header.className).toContain("gs-v2-page-header");

      const switcher = within(header).getByTestId("desktop-board-view-switcher");
      expect(within(switcher).queryByTestId("board-view-switcher-overview")).toBeNull();
      for (const key of ["kanban", "list", "gantt", "dependency"]) {
        expect(within(switcher).getByTestId(`board-view-switcher-${key}`)).toBeTruthy();
      }

      // Header progress opens MilestonePopover
      await user.click(within(header).getByTestId("board-header-progress"));
      expect(await screen.findByTestId("milestone-popover")).toBeTruthy();
      fireEvent.keyDown(window, { key: "Escape" });

      // FilterTrigger opens BoardFilterPopover with stage dropdown
      const filterTrigger = within(header).getByTestId("board-header-filter-trigger");
      await user.click(filterTrigger);
      const popover = await screen.findByTestId("board-filter-popover");
      expect(within(popover).getByTestId("board-stage-filter")).toBeTruthy();
      expect(within(popover).getByTestId("board-priority-filter")).toBeTruthy();
      fireEvent.keyDown(window, { key: "Escape" });

      // Single create button and no duplicate preview button
      expect(within(header).getByTestId("board-header-create-btn")).toHaveTextContent("新建");
      expect(screen.queryByTestId("board-overview-create-btn")).toBeNull();
      expect(within(header).queryByTestId("board-header-preview-btn")).toBeNull();

      // Collapsed Col 3 header renders single [◫] toggle (opens auxiliary panel)
      await user.click(within(header).getByTestId("header-tool-dock-toggle"));

      // Header create button opens WorkItemCreateModal
      await user.click(within(header).getByTestId("board-header-create-btn"));
      expect(await screen.findByTestId("work-item-create-modal")).toBeTruthy();
      fireEvent.keyDown(document, { key: "Escape" });

      expect(screen.queryByTestId("kanban-create-work-item-btn")).toBeNull();
      expect(screen.queryByTestId("board-view-switcher")).toBeNull();
      expect(screen.queryByTestId("project-kanban-summary")).toBeNull();
    });

    it("filters kanban and list views consistently with FilterPopover stage selector", async () => {
      const user = userEvent.setup();
      renderBoardHome();

      await waitFor(() => {
        expect(screen.getByTestId("kanban-work-item-card-wi-ny")).toBeTruthy();
      });

      // Open filter popover and filter by stage executing
      await user.click(screen.getByTestId("board-header-filter-trigger"));
      const popover = await screen.findByTestId("board-filter-popover");
      await user.click(within(popover).getByTestId("board-stage-filter"));
      await user.click(await screen.findByRole("option", { name: "执行中" }));
      expect(screen.getByTestId("kanban-work-item-card-wi-run")).toBeTruthy();
      expect(screen.queryByTestId("kanban-work-item-card-wi-ny")).toBeNull();

      // Switch to List and verify stage filter persists
      await user.click(screen.getByTestId("board-view-switcher-list"));
      await waitFor(() => {
        expect(screen.getByTestId("board-list-view")).toBeTruthy();
      });
      expect(screen.getByTestId("board-list-view").className).toContain("gs-board-list-fullbleed");
      expect(screen.getByTestId("board-list-view").className).not.toContain("gs-v2-board-surface");
      expect(screen.getByTestId("board-list-view").textContent).toContain("敌兵波次对象池");
      expect(screen.getByTestId("board-list-view").textContent).not.toContain("武器合成公式拍板");

      // Reset filters
      await user.click(screen.getByTestId("board-header-filter-trigger"));
      const listPopover = await screen.findByTestId("board-filter-popover");
      await user.click(within(listPopover).getByTestId("board-clear-all-filters"));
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

      for (const colKey of ["backlog", "executing", "reviewing", "completed"]) {
        const col = screen.getByTestId(`kanban-column-${colKey}`);
        expect(col.className).toContain("gs-v2-board-column");
        expect(col.className).toContain("gs-squircle");
      }
      expect(screen.queryByTestId("kanban-column-needs_you")).toBeNull();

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

    it("renders list, gantt, and dependency views full-bleed without nested outer card shells", async () => {
      const user = userEvent.setup();
      renderBoardHome();
      await waitFor(() => {
        expect(screen.getByTestId("board-page-header")).toBeTruthy();
      });

      await user.click(screen.getByTestId("board-view-switcher-list"));
      const listView = await screen.findByTestId("board-list-view");
      expect(listView.className).toContain("gs-board-list-fullbleed");
      expect(listView.className).not.toContain("gs-v2-board-surface");

      await user.click(screen.getByTestId("board-view-switcher-gantt"));
      const ganttView = await screen.findByTestId("board-gantt-view");
      expect(ganttView.className).toContain("gs-board-gantt-fullbleed");
      expect(ganttView.className).not.toContain("gs-v2-board-surface");

      await user.click(screen.getByTestId("board-view-switcher-dependency"));
      const depView = await screen.findByTestId("board-dependency-view");
      expect(depView.querySelector(".gs-v3-dep-canvas")).not.toBeNull();
    });

    it("routes legacy board mode into ProjectBoardHome with 48px header, 5 tabs, and default kanban (P1-01)", async () => {
      const appShellSrc = fs.readFileSync(
        path.resolve(__dirname, "../src/components/AppShell.tsx"),
        "utf8",
      );
      expect(appShellSrc).toContain('if (projectViewMode === "overview" || projectViewMode === "board" || projectViewMode === "reports")');

      mockBoardState.boardView = "overview";
      renderBoardHome({ projectViewMode: "board" });

      const header = await screen.findByTestId("board-page-header");
      expect(header.className).toContain("gs-v2-page-header");
      expect(within(header).queryByTestId("board-view-switcher-overview")).toBeNull();
      for (const tab of ["kanban", "list", "gantt", "dependency"]) {
        expect(within(header).getByTestId(`board-view-switcher-${tab}`)).toBeInTheDocument();
      }
      expect(await screen.findByTestId("project-task-kanban-board")).toBeInTheDocument();
      expect(screen.getByTestId("kanban-column-backlog")).toBeInTheDocument();
    });

    it("replaces ProjectNeedsYouStrip with a frameless header 待确认 N link that jumps to Inbox", async () => {
      const user = userEvent.setup();
      renderBoardHome();
      const link = await screen.findByTestId("board-header-needs-you-link");
      expect(link).toHaveTextContent("待确认 1");
      expect(screen.queryByTestId("project-needs-you-strip")).toBeNull();
      expect(screen.queryByTestId("overview-director-digest")).toBeNull();
      await user.click(link);
      expect(mockSetActiveDomain).toHaveBeenCalledWith("inbox", { projectId: PROJECT.id });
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
      // Self-referencing milestone chip (phaseName === milestone title) is deduplicated on the card face
      expect(within(msCard).queryByTestId("work-item-chip-row-wi-milestone-unassigned")).toBeNull();
      const msMetaRow = within(msCard).getByTestId("work-item-meta-row-wi-milestone-unassigned");
      expect(msMetaRow.textContent).not.toContain("认领");
      expect(within(msCard).queryByTestId("work-item-claim-wi-milestone-unassigned")).toBeNull();
      expect(within(msCard).queryByTestId("work-item-complete-wi-milestone-unassigned")).toBeNull();
      expect(msMetaRow.textContent).not.toContain("M2 核心战斗闭环");
      await user.click(within(msCard).getByTestId("work-item-menu-trigger-wi-milestone-unassigned"));
      expect(await screen.findByTestId("work-item-claim-wi-milestone-unassigned")).toBeInTheDocument();
      expect(screen.getByTestId("work-item-complete-wi-milestone-unassigned")).toBeInTheDocument();
    });
  });
});

describe("[ui-v3-t3-board]", () => {
  beforeEach(() => {
    workspaceV3HookRef.current = () => {
      const boardView = useSyncExternalStore(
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
    };
  });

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
    return makeSharedJob({
      id: "job-t3-1",
      projectId: PROJECT.id,
      taskTitle: "压测对象池",
      roleLabel: "主程",
      agentId: "antigravity",
      modelId: "claude-sonnet",
      specMd: "压测",
      createdAt: NOW - 3600_000,
      updatedAt: NOW - 60_000,
      ...overrides,
    });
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
      expect(within(header).queryByTestId("header-tool-browser")).toBeNull();
      expect(within(header).queryByTestId("header-tool-preview")).toBeNull();
      expect(within(header).queryByTestId("header-tool-add-pane")).toBeNull();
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

    it("enforces zero fractional px, zero <11px fonts, zero backdrop-filter, zero signal bars, and @container board grid across Track 3 files", () => {
      const webSrc = path.resolve(__dirname, "../src");
      const files = [
        "components/v3/board/ProjectBoardHome.tsx",
        "components/v3/board/BoardFilterPopover.tsx",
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
      expect(css).not.toContain("data-done-folded");
      expect(css).toContain("repeat(5, minmax(244px, 1fr))");
      expect(css).not.toContain("@media (min-width: 1280px)");
    });
  });
});

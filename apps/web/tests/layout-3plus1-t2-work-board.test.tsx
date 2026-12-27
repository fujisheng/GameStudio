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
  type WorkItemDetail,
} from "@gamestudio/protocol";

const mockV3State: {
  activeDomain: "work" | "tasks" | "board";
  boardView: "overview" | "kanban" | "list" | "gantt" | "dependency";
  selectedWorkItemId: string | null;
  selectedWorkDetailSubTab: "overview" | "plan" | "execution" | "report";
  listeners: Set<() => void>;
} = {
  activeDomain: "tasks",
  boardView: "kanban",
  selectedWorkItemId: null,
  selectedWorkDetailSubTab: "overview",
  listeners: new Set(),
};

const emitV3 = () => {
  for (const listener of mockV3State.listeners) listener();
};

const mockSetBoardView = vi.fn((next: "overview" | "kanban" | "list" | "gantt" | "dependency") => {
  mockV3State.boardView = next;
  emitV3();
});

const mockSetSelectedWorkItemId = vi.fn((next: string | null) => {
  mockV3State.selectedWorkItemId = next;
  emitV3();
});

const mockSetSelectedWorkDetailSubTab = vi.fn((next: "overview" | "plan" | "execution" | "report") => {
  mockV3State.selectedWorkDetailSubTab = next;
  emitV3();
});

const mockSetActiveDomain = vi.fn((domain: string) => {
  if (domain === "work" || domain === "tasks" || domain === "board") {
    mockV3State.activeDomain = domain;
    emitV3();
  }
});

const mockEnterProjectTasks = vi.fn(
  (_projectId: string, options?: { itemId?: string | null; subTab?: string | null }) => {
    mockV3State.activeDomain = "tasks";
    if (options?.itemId !== undefined) mockV3State.selectedWorkItemId = options.itemId;
    if (
      options?.subTab === "overview" ||
      options?.subTab === "plan" ||
      options?.subTab === "execution" ||
      options?.subTab === "report"
    ) {
      mockV3State.selectedWorkDetailSubTab = options.subTab;
    }
    emitV3();
  },
);

const mockEnterProjectBoard = vi.fn(() => {
  mockV3State.activeDomain = "board";
  mockV3State.selectedWorkItemId = null;
  emitV3();
});

const mockEnterProjectComm = vi.fn();

vi.mock("../src/lib/v3/workspace-context", async () => {
  const React = await import("react");
  return {
    useOptionalWorkspaceV3: () => {
      const activeDomain = React.useSyncExternalStore(
        (cb) => {
          mockV3State.listeners.add(cb);
          return () => mockV3State.listeners.delete(cb);
        },
        () => mockV3State.activeDomain,
        () => mockV3State.activeDomain,
      );
      const boardView = React.useSyncExternalStore(
        (cb) => {
          mockV3State.listeners.add(cb);
          return () => mockV3State.listeners.delete(cb);
        },
        () => mockV3State.boardView,
        () => mockV3State.boardView,
      );
      const selectedWorkItemId = React.useSyncExternalStore(
        (cb) => {
          mockV3State.listeners.add(cb);
          return () => mockV3State.listeners.delete(cb);
        },
        () => mockV3State.selectedWorkItemId,
        () => mockV3State.selectedWorkItemId,
      );
      const selectedWorkDetailSubTab = React.useSyncExternalStore(
        (cb) => {
          mockV3State.listeners.add(cb);
          return () => mockV3State.listeners.delete(cb);
        },
        () => mockV3State.selectedWorkDetailSubTab,
        () => mockV3State.selectedWorkDetailSubTab,
      );
      return {
        activeDomain,
        setActiveDomain: mockSetActiveDomain,
        boardView,
        setBoardView: mockSetBoardView,
        selectedWorkItemId,
        setSelectedWorkItemId: mockSetSelectedWorkItemId,
        selectedWorkDetailSubTab,
        setSelectedWorkDetailSubTab: mockSetSelectedWorkDetailSubTab,
        enterProjectComm: mockEnterProjectComm,
        enterProjectTasks: mockEnterProjectTasks,
        enterProjectBoard: mockEnterProjectBoard,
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
  setBoardSearchQuery,
} from "../src/lib/v3/use-project-overview-data";
import {
  getWorkCol2State,
  getWorkDetailSubTab,
  resetWorkCol2Store,
  setWorkCol2SortBy,
  setWorkDetailSubTab,
  toggleWorkItemBookmark,
} from "../src/lib/v3/work-col2-store";
import { WorkCol2Panel } from "../src/components/v3/shell/col2/WorkCol2Panel";
import { ProjectBoardHome } from "../src/components/v3/board/ProjectBoardHome";
import { WorkItemCard } from "../src/components/board/WorkItemCard";

const NOW = 1_766_800_000_000;

const PROJECT: Project = {
  id: "p-bubble",
  name: "3DBubbleShoter",
  slug: "3d-bubble-shoter",
  description: "3D 泡泡射击",
  engineType: "unity",
  priority: 95,
  status: "active",
  defaultWorkspaceMode: "git_worktree",
  baseBranch: "main",
  gitRemote: "origin",
  artifactRetentionDays: 30,
  settings: {},
  createdAt: NOW - 10 * DAY_MS,
  updatedAt: NOW,
};

const KIRO_SUMMARY = {
  id: "m-kiro",
  kind: "bot" as const,
  displayName: "Kiro",
  slug: "kiro",
  userId: null,
  avatar: {},
};

const MEMBERS: ProjectOrgMember[] = [
  {
    id: "pm-kiro",
    projectId: PROJECT.id,
    memberId: "m-kiro",
    kind: "bot",
    slug: "kiro",
    displayName: "Kiro",
    userId: null,
    orgRole: "member",
    title: "玩法程序",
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
    descriptionMd: "主物理步进使用固定 60Hz 定点累加器。",
    doneMeans: "184 帧零漂移。",
    itemType: "task",
    status: "planned",
    priority: "p2",
    labels: [],
    phaseName: "M2",
    ownerMemberId: "m-kiro",
    assigneeMemberId: "m-kiro",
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
    progressPct: 50,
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
    assignee: KIRO_SUMMARY,
    owner: KIRO_SUMMARY,
    ...overrides,
  };
}

function makeJob(overrides: Partial<WorkerJob> = {}): WorkerJob {
  return {
    id: "job-1215",
    projectId: PROJECT.id,
    itemId: "wi-1215",
    dispatchMessageId: null,
    orcaDispatchId: null,
    taskTitle: "PhysicsBounceSolver 校准",
    roleLabel: "玩法程",
    agentId: "codex",
    modelId: "codex-5.2",
    worktreeMode: "isolated_worktree",
    skillIds: [],
    specMd: "校准阻尼",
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
    id: "wi-1215",
    number: 1215,
    title: "气泡弹射物理轨迹回放校准",
    status: "in_progress",
    priority: "p1",
    checklistDone: 5,
    checklistTotal: 8,
    updatedAt: NOW - 60_000,
  }),
  makeItem({
    id: "wi-1203",
    number: 1203,
    title: "碰撞盒边缘穿模回归",
    status: "needs_you",
    priority: "p0",
    updatedAt: NOW - 120_000,
  }),
  makeItem({
    id: "wi-1220",
    number: 1220,
    title: "新手引导字幕节奏调整",
    status: "planned",
    priority: "p2",
    assigneeMemberId: null,
    assignee: null,
    dueAt: NOW + 15 * DAY_MS,
    updatedAt: NOW - 180_000,
  }),
  makeItem({
    id: "wi-1214",
    number: 1214,
    title: "Android 签名证书等待",
    status: "blocked",
    priority: "p3",
    healthFlags: ["overdue"],
    dueAt: NOW - 2 * DAY_MS,
    updatedAt: NOW - 240_000,
  }),
  makeItem({
    id: "wi-1190",
    number: 1190,
    title: "音效混音母带校准",
    status: "done",
    priority: "p2",
    progressPct: 100,
    updatedAt: NOW - 3600_000,
  }),
];

const DETAIL_1215: WorkItemDetail = {
  item: ITEMS[0]!,
  checklists: [
    {
      id: "cl-1",
      itemId: "wi-1215",
      title: "固定 60Hz 步进验证",
      isDone: true,
      assigneeMemberId: "m-kiro",
      sortOrder: 0,
      doneAt: NOW,
      doneByMemberId: "m-kiro",
      createdAt: NOW,
    },
  ],
  dependencies: [],
  dependents: [],
  watcherMemberIds: [],
  events: [
    {
      id: "ev-1",
      itemId: "wi-1215",
      actorMemberId: "m-kiro",
      actorUserId: null,
      actorDisplayName: "Kiro",
      kind: "comment",
      bodyMd: "已将阻尼从 0.96 调整至 0.94。",
      payload: {},
      createdAt: NOW - 30_000,
    },
  ],
  links: [
    {
      id: "lnk-1",
      itemId: "wi-1215",
      kind: "task_report",
      ref: "job-1215",
      meta: {},
      createdAt: NOW,
    },
  ],
  linkedTickets: [
    {
      id: "job-1215",
      title: "PhysicsBounceSolver 校准",
      status: "running",
      agentId: "codex",
      modelId: "codex-5.2",
      roleLabel: "玩法程",
      createdAt: NOW - 3600_000,
      updatedAt: NOW - 60_000,
    },
  ],
};

const TIMELINE: BoardTimelineResponse = {
  projectId: PROJECT.id,
  nowMs: NOW,
  rangeStartAt: NOW - 3 * DAY_MS,
  rangeEndAt: NOW + 14 * DAY_MS,
  rows: [],
  unscheduledRows: [],
  links: [],
};

function makeStudioValue(overrides: Partial<StudioContextValue> = {}): StudioContextValue {
  return {
    authStatus: "authenticated",
    user: {
      id: "u-owner",
      username: "admin",
      displayName: "林川",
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
    col2Open: true,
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

describe("Wave 2 T2 — work-col2-store", () => {
  beforeEach(() => {
    resetWorkCol2Store();
    window.localStorage.clear();
  });

  it("manages sort, per-item sub-tab memory, and persisted bookmarks", () => {
    setWorkCol2SortBy("p-1", "priority");
    setWorkDetailSubTab("p-1", "wi-1", "plan");
    expect(getWorkCol2State("p-1").sortBy).toBe("priority");
    expect(getWorkDetailSubTab(getWorkCol2State("p-1"), "wi-1")).toBe("plan");
    expect(getWorkDetailSubTab(getWorkCol2State("p-1"), "wi-2")).toBe("overview");

    expect(toggleWorkItemBookmark("p-1", "wi-1")).toBe(true);
    expect(getWorkCol2State("p-1").bookmarkedItemIds).toEqual(["wi-1"]);
    expect(window.localStorage.getItem("gamestudio_work_bookmarks_v5:p-1")).toBe('["wi-1"]');

    expect(toggleWorkItemBookmark("p-1", "wi-1")).toBe(false);
    expect(getWorkCol2State("p-1").bookmarkedItemIds).toEqual([]);
  });
});

describe("Wave 2 T2 — WorkCol2Panel, WorkItemDetailCanvas, ProjectBoardHome & WorkItemCard", () => {
  const openRightDockPane = vi.fn();
  const openRightDock = vi.fn();
  const closeRightDock = vi.fn();
  const openWorkerLiveSession = vi.fn();

  beforeEach(() => {
    clearProjectOverviewCache();
    resetBoardUiState();
    resetWorkCol2Store();
    window.localStorage.clear();
    mockV3State.activeDomain = "tasks";
    mockV3State.boardView = "kanban";
    mockV3State.selectedWorkItemId = null;
    mockV3State.selectedWorkDetailSubTab = "overview";
    mockSetActiveDomain.mockClear();
    mockSetBoardView.mockClear();
    mockSetSelectedWorkItemId.mockClear();
    mockSetSelectedWorkDetailSubTab.mockClear();
    mockEnterProjectTasks.mockClear();
    mockEnterProjectBoard.mockClear();
    mockEnterProjectComm.mockClear();
    openRightDockPane.mockClear();
    openRightDock.mockClear();
    closeRightDock.mockClear();
    openWorkerLiveSession.mockClear();
    vi.restoreAllMocks();

    vi.spyOn(api, "listWorkItems").mockResolvedValue({ items: ITEMS } as never);
    vi.spyOn(api, "listProjectOrgMembers").mockResolvedValue({ members: MEMBERS } as never);
    vi.spyOn(api, "getProjectDispatch").mockResolvedValue({
      thread: { projectId: PROJECT.id, status: "idle", latestDigest: "M2 冲刺中" },
      jobs: [makeJob()],
      archivedJobsCount: 0,
      archivedDagTasksCount: 0,
    } as never);
    vi.spyOn(api, "getProjectBoardTimeline").mockResolvedValue(TIMELINE as never);
    vi.spyOn(api, "getWorkItemDetail").mockResolvedValue(DETAIL_1215);
    vi.spyOn(api, "listProjectTaskReports").mockResolvedValue({ reports: [] } as never);
    vi.spyOn(api, "getProjectTaskReport").mockResolvedValue({
      report: {
        taskId: "job-1215",
        projectId: PROJECT.id,
        title: "物理反射回放校准报告",
        roleLabel: "程序工程师",
        status: "done",
        executiveSummary: "184 帧零漂移",
        source: "structured",
        agentId: "kiro",
        modelId: null,
        modelTier: null,
        attemptNo: 1,
        branchName: "feat/physics-bounce",
        mergeCommitSha: null,
        durationMs: 120_000,
        decisions: [],
        technicalChoices: [
          { topic: "物理步进", chosen: "60Hz 固定步进", alternatives: [], rationale: "跨平台确定性" },
        ],
        architecture: { overview: "物理求解层与渲染插值解耦", modules: [], dataFlow: "", boundaries: [] },
        implementation: {
          approach: "阻尼调整为 0.94",
          steps: [],
          changedFiles: ["Assets/Scripts/PhysicsBounceSolver.cs"],
        },
        outcome: {
          achieved: "184 帧零漂移",
          metrics: ["0 Hard Fail"],
          verification: "PlayMode 回归通过",
          risksOrFollowups: [],
        },
        typedData: {
          qa: {
            verdict: "pass",
            testScope: "物理反射回放 184 帧",
            testMatrix: [],
            defects: [],
            coverageSummary: "0 Hard Fail",
          },
        },
        gateReport: { status: "passed", checks: [], ranAt: NOW },
        processArtifacts: [],
        wikiDocsUpdated: [],
        completeness: { score: 5, total: 5, missingSections: [] },
        reportMdPath: null,
        markdownContent: "",
        updatedAt: NOW,
        createdAt: NOW,
        finishedAt: NOW,
      },
    } as never);
    vi.spyOn(api, "getTaskReportDiffFiles").mockResolvedValue({
      taskId: "job-1215",
      baseRef: "HEAD~1",
      headRef: "HEAD",
      unavailableReason: null,
      totals: { files: 1, additions: 4, deletions: 2 },
      files: [
        {
          path: "Assets/Scripts/PhysicsBounceSolver.cs",
          oldPath: null,
          status: "modified",
          additions: 4,
          deletions: 2,
          isBinary: false,
          isImage: false,
          similarity: null,
          sizeBytes: 1024,
        },
      ],
    } as never);
    vi.spyOn(api, "getTaskReportFileDiff").mockResolvedValue({
      taskId: "job-1215",
      requestedPath: "Assets/Scripts/PhysicsBounceSolver.cs",
      path: "Assets/Scripts/PhysicsBounceSolver.cs",
      oldPath: null,
      status: "modified",
      isBinary: false,
      isImage: false,
      tooLarge: false,
      totalLines: 4,
      loadedStartLine: 0,
      loadedLineCount: 4,
      hasMoreLines: false,
      hunks: [],
    } as never);
    vi.spyOn(api, "listReportAnnotations").mockResolvedValue({
      annotations: [
        {
          id: "ann-1",
          projectId: PROJECT.id,
          targetKind: "task_report",
          targetKey: "job-1215",
          targetTitle: "气泡弹射物理轨迹回放校准",
          sourceTaskId: "job-1215",
          kind: "suggestion",
          status: "open",
          anchor: { quoteText: "固定 60Hz 定点累加器" },
          commentMd: "补充低帧率追赶上限",
          createdAt: NOW - 10_000,
          updatedAt: NOW - 10_000,
        },
      ],
      conversions: [],
    } as never);
    vi.spyOn(api, "listProjectBotTurns").mockResolvedValue({ turns: [] } as never);
    vi.spyOn(api, "transitionWorkItem").mockResolvedValue({ item: { ...ITEMS[0]!, status: "done", version: 2 } } as never);
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  function renderWithProviders(ui: React.ReactElement) {
    const studio = makeStudioValue({
      openRightDockPane,
      openRightDock,
      closeRightDock,
      openWorkerLiveSession,
    });
    return render(
      <StudioContext.Provider value={studio}>
        <RightDockActionsContext.Provider
          value={{
            openRightDockPane,
            activateRightDockTab: vi.fn(),
            closeRightDockTab: vi.fn(),
            closeRightDock,
          }}
        >
          {ui}
        </RightDockActionsContext.Provider>
      </StudioContext.Provider>,
    );
  }

  it("renders WorkCol2Panel with single status dropdown, sort dropdown, 4 lifecycle groups (completed collapsed), and selects item without touching Col 4 (C3)", async () => {
    const user = userEvent.setup();
    renderWithProviders(
      <WorkCol2Panel projectId={PROJECT.id} project={PROJECT} onCollapse={vi.fn()} />,
    );

    await waitFor(() => {
      expect(screen.getByTestId("col2-work-item-wi-1215")).toBeInTheDocument();
    });

    // Title is "全部任务" (IssueStudio master list)
    expect(screen.getByTestId("col2-work-panel").textContent).toContain("全部任务");

    // Header actions: create only (R5: Col 2 non-collapsible; duplicate Col 2 filter popover removed per #14)
    expect(screen.getByTestId("col2-work-create-btn")).toBeInTheDocument();
    expect(screen.queryByTestId("col2-work-filter-popover-btn")).toBeNull();
    expect(screen.queryByTestId("sidebar-collapse-button")).toBeNull();

    // Focus chip wall removed per #1 P0; single status dropdown replaces it
    expect(screen.queryByTestId("col2-work-focus-all")).toBeNull();
    expect(screen.getByTestId("col2-work-status-filter")).toBeInTheDocument();

    // 4 lifecycle groups: default "active" hides completed; switching to "all" reveals completed
    const executingGroup = screen.getByTestId("col2-work-group-executing");
    expect(executingGroup.textContent).toContain("进行中");
    expect(screen.queryByTestId("col2-work-group-completed")).toBeNull();
    await user.click(screen.getByTestId("col2-work-status-filter"));
    await user.click(await screen.findByRole("menuitem", { name: "全部任务" }));
    const completedGroup = screen.getByTestId("col2-work-group-completed");
    const completedToggle = within(completedGroup).getByRole("button", { expanded: true });
    expect(within(completedGroup).getByTestId("col2-work-item-wi-1190")).toBeInTheDocument();
    await user.click(completedToggle);
    expect(within(completedGroup).queryByTestId("col2-work-item-wi-1190")).toBeNull();

    // Row anatomy: P1 monospace, WI-1215, Kiro, compact ticket + checklist progress
    const row = screen.getByTestId("col2-work-item-wi-1215");
    expect(row.textContent).toContain("P1");
    expect(row.textContent).toContain("WI-1215");
    expect(row.textContent).not.toContain("#1215");
    expect(row.textContent).toContain("Kiro");
    expect(within(row).getByTestId("col2-work-item-subcount-wi-1215")).toHaveTextContent(
      "0/1 子单 · 5/8",
    );

    // Expand linked execution sub-ticket and click to jump straight to execution sub-tab
    const expandBtn = screen.getByTestId("col2-work-expand-wi-1215");
    expect(expandBtn).toHaveAttribute("aria-expanded", "false");
    await user.click(expandBtn);
    expect(expandBtn).toHaveAttribute("aria-expanded", "true");
    const subTicket = await screen.findByTestId("col2-work-subticket-job-1215");
    await user.click(subTicket);
    expect(mockSetSelectedWorkItemId).toHaveBeenCalledWith("wi-1215");
    expect(getWorkDetailSubTab(getWorkCol2State(PROJECT.id), "wi-1215")).toBe("execution");
    expect(openRightDockPane).not.toHaveBeenCalled();

    // Clicking a row updates selectedWorkItemId and NEVER touches Col 4 RightDock (C3)
    await user.click(row);
    expect(mockSetSelectedWorkItemId).toHaveBeenCalledWith("wi-1215");
    expect(openRightDockPane).not.toHaveBeenCalled();
    expect(openRightDock).not.toHaveBeenCalled();
    expect(closeRightDock).not.toHaveBeenCalled();

    // Single status dropdown filters to exception (blocked/failed/needs_you)
    await user.click(screen.getByTestId("col2-work-status-filter"));
    await user.click(await screen.findByRole("menuitem", { name: "阻塞与异常" }));
    expect(screen.getByTestId("col2-work-item-wi-1214")).toBeInTheDocument();
    expect(screen.queryByTestId("col2-work-item-wi-1215")).toBeNull();

    // Reset status dropdown to active and test sort dropdown
    await user.click(screen.getByTestId("col2-work-status-filter"));
    await user.click(await screen.findByRole("menuitem", { name: "全部进行中" }));
    await user.click(screen.getByTestId("col2-work-sort-toggle"));
    await user.click(await screen.findByRole("menuitem", { name: /优先级/ }));
    expect(getWorkCol2State(PROJECT.id).sortBy).toBe("priority");
  });

  it("hides all empty categories and renders a clean minimal empty state when project or search has zero tasks", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "listWorkItems").mockResolvedValue({ items: [] } as never);
    vi.spyOn(api, "listProjectTaskReports").mockResolvedValue({ reports: [] } as never);
    vi.spyOn(api, "getProjectHarnessState").mockResolvedValue({ plans: [] } as never);

    const { unmount } = renderWithProviders(
      <WorkCol2Panel projectId={PROJECT.id} project={PROJECT} onCollapse={vi.fn()} />,
    );

    const emptyState = await screen.findByTestId("col2-work-empty");
    expect(emptyState.textContent).toContain("暂无任务");
    expect(screen.getByTestId("col2-work-empty-create-btn")).toBeInTheDocument();
    expect(screen.queryByTestId("col2-work-group-executing")).toBeNull();
    expect(screen.queryByTestId("col2-work-group-reviewing")).toBeNull();
    expect(screen.queryByTestId("col2-work-group-backlog")).toBeNull();
    expect(screen.queryByTestId("col2-work-group-completed")).toBeNull();
    expect(screen.queryByTestId("col2-work-unlinked-reports")).toBeNull();
    expect(screen.queryByTestId("col2-work-explore-plans")).toBeNull();
    unmount();

    // Partial project (only executing item) hides empty reviewing/backlog/completed groups
    clearProjectOverviewCache(PROJECT.id);
    const executingOnly = ITEMS.find((item) => item.id === "wi-1215")!;
    vi.spyOn(api, "listWorkItems").mockResolvedValue({ items: [executingOnly] } as never);
    renderWithProviders(
      <WorkCol2Panel projectId={PROJECT.id} project={PROJECT} onCollapse={vi.fn()} />,
    );
    await screen.findByTestId("col2-work-item-wi-1215");
    expect(screen.getByTestId("col2-work-group-executing")).toBeInTheDocument();
    expect(screen.queryByTestId("col2-work-group-reviewing")).toBeNull();
    expect(screen.queryByTestId("col2-work-group-backlog")).toBeNull();
    expect(screen.queryByTestId("col2-work-group-completed")).toBeNull();

    // Search yielding 0 matches renders clean empty state + reset button with 0 empty group headers
    setBoardSearchQuery(PROJECT.id, "完全不存在的任务关键字");
    const searchEmpty = await screen.findByTestId("col2-work-empty");
    expect(searchEmpty.textContent).toContain("无匹配任务");
    expect(screen.queryByTestId("col2-work-group-executing")).toBeNull();
    await user.click(screen.getByTestId("col2-work-empty-reset-btn"));
    expect(await screen.findByTestId("col2-work-item-wi-1215")).toBeInTheDocument();
  });

  it("nests child WorkItems under parent row with compact progress and auto-expands on child selection", async () => {
    const user = userEvent.setup();
    const childDone = makeItem({
      id: "wi-child-1",
      number: 1231,
      parentItemId: "wi-1215",
      title: "子单：阻尼系数单元测试",
      status: "done",
      progressPct: 100,
    });
    const childActive = makeItem({
      id: "wi-child-2",
      number: 1232,
      parentItemId: "wi-1215",
      title: "子单：低帧率补帧验证",
      status: "in_progress",
      progressPct: 40,
    });
    vi.spyOn(api, "listWorkItems").mockResolvedValue({
      items: [...ITEMS, childDone, childActive],
    } as never);
    mockV3State.selectedWorkItemId = "wi-child-2";

    renderWithProviders(
      <WorkCol2Panel projectId={PROJECT.id} project={PROJECT} onCollapse={vi.fn()} />,
    );

    const parentRow = await screen.findByTestId("col2-work-item-wi-1215");
    expect(within(parentRow).getByTestId("col2-work-item-subcount-wi-1215")).toHaveTextContent(
      "1/2 子单 · 5/8",
    );
    // Child auto-expands parent and is omitted from top-level executing rows
    const childrenWrap = await screen.findByTestId("col2-work-children-wi-1215");
    expect(within(childrenWrap).getByTestId("col2-work-subitem-wi-child-1")).toBeInTheDocument();
    expect(within(childrenWrap).getByTestId("col2-work-subitem-wi-child-2")).toHaveAttribute(
      "data-active",
      "true",
    );
    expect(screen.queryByTestId("col2-work-item-wi-child-2")).toBeNull();

    // Selecting collapse arrow toggles children cleanly without changing selected item
    mockSetSelectedWorkItemId.mockClear();
    await user.click(screen.getByTestId("col2-work-expand-wi-1215"));
    expect(screen.queryByTestId("col2-work-children-wi-1215")).toBeNull();
    expect(mockSetSelectedWorkItemId).not.toHaveBeenCalled();
  });

  it("mounts IssueStudio WorkItemDetailCanvas in tasks mode with single primary workflow CTA, short tabs, inline stepper, minimap outline, and NO back-to-board button", async () => {
    const user = userEvent.setup();
    const mdItem = {
      ...ITEMS[0]!,
      descriptionMd: "## 背景目标\n\n目标说明。\n\n## 核心约束\n\n约束说明。\n\n## 验证方案\n\n验证说明。",
    };
    vi.spyOn(api, "listWorkItems").mockResolvedValue({
      items: [mdItem, ...ITEMS.slice(1)],
    } as never);
    vi.spyOn(api, "getWorkItemDetail").mockResolvedValue({
      ...DETAIL_1215,
      item: mdItem,
    } as never);
    mockV3State.activeDomain = "tasks";
    mockV3State.selectedWorkItemId = "wi-1215";
    renderWithProviders(<ProjectBoardHome />);

    await waitFor(() => {
      expect(screen.getByTestId("work-item-detail-canvas")).toBeInTheDocument();
    });

    const header = screen.getByTestId("work-detail-header");
    expect(header.className).toContain("h-[48px]");
    expect(header.textContent).toContain("WI-1215");
    expect(header.textContent).not.toContain("#1215");
    expect(header.textContent).toContain("气泡弹射物理轨迹回放校准");
    expect(within(header).queryByTestId("work-detail-back-to-board")).toBeNull();
    expect(within(header).getByTestId("work-detail-primary-action-btn")).toHaveTextContent(
      "提交验收",
    );
    expect(within(header).getByTestId("work-detail-primary-action-btn")).toHaveAttribute(
      "data-variant",
      "primary",
    );
    expect(within(header).getByTestId("work-detail-bookmark-btn")).toBeInTheDocument();
    expect(within(header).getByTestId("work-detail-share-btn")).toBeInTheDocument();
    expect(within(header).getByTestId("work-detail-more-btn")).toBeInTheDocument();
    expect(within(header).getByTestId("right-dock-utility-cluster")).toBeInTheDocument();
    await user.click(within(header).getByTestId("work-detail-more-btn"));
    expect(await screen.findByTestId("work-detail-menu-copy-link")).toBeInTheDocument();
    expect(screen.getByTestId("work-detail-menu-review")).toBeInTheDocument();
    expect(screen.getByTestId("work-detail-menu-open-board")).toBeInTheDocument();
    fireEvent.keyDown(window, { key: "Escape" });

    // Row 2: 4 short IssueStudio sub-tabs (总纲 / 技术方案 / 执行过程 / 交付报告)
    const subtabs = screen.getByTestId("work-detail-subtabs");
    for (const [key, label] of [
      ["overview", "总纲"],
      ["plan", "技术方案"],
      ["execution", "执行过程"],
      ["report", "交付报告"],
    ] as const) {
      expect(within(subtabs).getByTestId(`work-detail-tab-${key}`)).toHaveTextContent(label);
    }

    // Inline TaskLifecycleStepper lives inside 总纲 (no 3rd sticky header bar)
    const overviewPane = await screen.findByTestId("work-detail-pane-overview");
    expect(within(overviewPane).getByTestId("task-lifecycle-stepper")).toHaveAttribute(
      "data-variant",
      "inline",
    );

    // TaskDocMinimapOutline renders for >= 3 headings and opens directory popover on focus
    const minimap = await screen.findByTestId("task-doc-minimap-outline");
    expect(minimap).toBeInTheDocument();
    fireEvent.focus(minimap.querySelector("button")!);
    const outlinePanel = await screen.findByTestId("task-doc-minimap-panel");
    expect(outlinePanel.textContent).toContain("背景目标");
    expect(outlinePanel.textContent).toContain("核心约束");
    expect(outlinePanel.textContent).toContain("验证方案");
    fireEvent.keyDown(outlinePanel, { key: "Escape" });

    // Annotation count toggle
    await waitFor(() => {
      expect(within(subtabs).getByTestId("work-detail-annotations-toggle")).toHaveTextContent("1");
    });

    // Primary workflow button advances executing -> reviewing
    await user.click(within(header).getByTestId("work-detail-primary-action-btn"));
    await waitFor(() => {
      expect(api.transitionWorkItem).toHaveBeenCalledWith(
        PROJECT.id,
        "wi-1215",
        expect.objectContaining({ toStatus: "in_progress", lifecycleStage: "reviewing" }),
      );
    });

    // Switch through Plan, Execution (C4 diff), Report
    await user.click(within(subtabs).getByTestId("work-detail-tab-plan"));
    expect(await screen.findByTestId("work-detail-pane-plan")).toBeInTheDocument();
    expect(screen.getByTestId("work-detail-tab-plan")).toHaveAttribute("data-active", "true");

    await user.click(within(subtabs).getByTestId("work-detail-tab-execution"));
    expect(await screen.findByTestId("work-detail-pane-execution")).toBeInTheDocument();
    expect(screen.getByTestId("work-detail-ticket-chip-job-1215")).toBeInTheDocument();
    await user.click(screen.getByTestId("work-detail-diff-open-dock"));
    expect(openRightDockPane).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "file_diff",
        payload: expect.objectContaining({
          projectId: PROJECT.id,
          taskId: "job-1215",
          filePath: "Assets/Scripts/PhysicsBounceSolver.cs",
        }),
      }),
    );

    await user.click(within(subtabs).getByTestId("work-detail-tab-report"));
    expect(await screen.findByTestId("work-detail-pane-report")).toBeInTheDocument();

    // Disabled & enabled comment 发送 and 添加 keep variant="ghost" and readable inline-submit styling
    await user.click(within(subtabs).getByTestId("work-detail-tab-overview"));
    const prioSelect = await screen.findByRole("combobox", { name: "工作项优先级" });
    expect(prioSelect.className).toContain("gs-work-detail-priority-select");
    expect(prioSelect).toHaveAttribute("data-value", "p1");
    const sendBtn = screen.getByTestId("work-detail-comment-submit");
    expect(sendBtn).toHaveAttribute("data-variant", "ghost");
    expect(sendBtn).toBeDisabled();
    expect(sendBtn.className).toContain("gs-work-detail-inline-submit");
    const addChecklistBtn = screen.getByRole("button", { name: "添加" });
    expect(addChecklistBtn.className).toContain("gs-work-detail-inline-submit");
    const commentInput = await screen.findByPlaceholderText("添加评论…");
    await user.type(commentInput, "确认方案基线");
    expect(sendBtn).not.toBeDisabled();
    expect(sendBtn.className).toContain("gs-work-detail-send-active");

    // Review bar via ⋯ menu demotes top primary action so <= 1 solid primary CTA is visible
    await user.click(within(header).getByTestId("work-detail-more-btn"));
    await user.click(await screen.findByTestId("work-detail-menu-review"));
    expect(screen.getByTestId("work-detail-primary-action-btn")).toHaveAttribute(
      "data-variant",
      "secondary",
    );
    expect(screen.getByTestId("work-detail-review-approve")).toHaveAttribute(
      "data-variant",
      "primary",
    );
    expect(
      screen.getByTestId("work-item-detail-canvas").querySelectorAll('[data-variant="primary"]').length,
    ).toBeLessThanOrEqual(1);
    await user.click(screen.getByTestId("work-detail-review-approve"));
    await waitFor(() => {
      expect(api.transitionWorkItem).toHaveBeenCalledWith(
        PROJECT.id,
        "wi-1215",
        expect.objectContaining({ toStatus: "done", lifecycleStage: "completed" }),
      );
    });

    // "在看板中查看" from ⋯ menu switches cleanly to independent Board mode
    await user.click(within(header).getByTestId("work-detail-more-btn"));
    await user.click(await screen.findByTestId("work-detail-menu-open-board"));
    expect(mockEnterProjectBoard).toHaveBeenCalledWith(PROJECT.id, { navigationMode: "peer" });
    await waitFor(() => {
      expect(screen.getByTestId("board-page-header")).toBeInTheDocument();
    });
  });

  it("auto-selects first active task in tasks mode (never renders kanban) and shows restrained empty state when project has no tasks", async () => {
    mockV3State.activeDomain = "tasks";
    mockV3State.selectedWorkItemId = null;
    renderWithProviders(<ProjectBoardHome />);

    await waitFor(() => {
      expect(mockSetSelectedWorkItemId).toHaveBeenCalledWith("wi-1215");
    });
    expect(screen.queryByTestId("board-page-header")).toBeNull();
    expect(screen.queryByTestId("project-task-kanban-board")).toBeNull();

    cleanup();
    resetWorkCol2Store();
    clearProjectOverviewCache();
    mockV3State.selectedWorkItemId = null;
    vi.spyOn(api, "listWorkItems").mockResolvedValue({ items: [] } as never);
    renderWithProviders(<ProjectBoardHome />);
    expect(await screen.findByTestId("v3-tasks-empty-shell")).toBeInTheDocument();
    expect(screen.queryByTestId("board-page-header")).toBeNull();
    expect(screen.queryByTestId("project-task-kanban-board")).toBeNull();
  });

  it("renders independent full-width Board without ProjectNeedsYouStrip, routes待确认 N link to Inbox, and card clicks enter Tasks", async () => {
    const user = userEvent.setup();
    mockV3State.activeDomain = "board";
    mockV3State.selectedWorkItemId = null;
    renderWithProviders(<ProjectBoardHome />);

    const header = await screen.findByTestId("board-page-header");
    expect(screen.queryByTestId("project-needs-you-strip")).toBeNull();
    const needsYouLink = within(header).getByTestId("board-header-needs-you-link");
    expect(needsYouLink).toHaveTextContent("待确认 1");
    await user.click(needsYouLink);
    expect(mockSetActiveDomain).toHaveBeenCalledWith("inbox", { projectId: PROJECT.id });

    const switcher = within(header).getByTestId("desktop-board-view-switcher");
    expect(within(switcher).queryByTestId("board-view-switcher-overview")).toBeNull();
    for (const view of ["kanban", "list", "gantt", "dependency"]) {
      const btn = within(switcher).getByTestId(`board-view-switcher-${view}`);
      expect(btn.querySelector("svg")).not.toBeNull();
    }

    // Main click on card routes directly into Tasks master-detail
    const card2 = await screen.findByTestId("kanban-work-item-card-wi-1220");
    await user.click(card2);
    expect(mockEnterProjectTasks).toHaveBeenCalledWith(PROJECT.id, {
      navigationMode: "drill",
      itemId: "wi-1220",
      subTab: null,
    });

    // Cmd/Ctrl+Click on card opens RightDock peek instead of switching domains
    mockEnterProjectTasks.mockClear();
    mockV3State.activeDomain = "board";
    mockV3State.selectedWorkItemId = null;
    emitV3();
    const cardAgain = await screen.findByTestId("kanban-work-item-card-wi-1220");
    fireEvent.click(cardAgain, { metaKey: true });
    expect(openRightDockPane).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "work_item",
        payload: { projectId: PROJECT.id, itemId: "wi-1220" },
      }),
    );
    expect(mockEnterProjectTasks).not.toHaveBeenCalled();

    // When 0 pending items exist, board-header-needs-you-link is NOT rendered
    cleanup();
    vi.spyOn(api, "listWorkItems").mockResolvedValue({
      items: ITEMS.filter((it) => it.status !== "needs_you"),
    } as never);
    mockV3State.activeDomain = "board";
    renderWithProviders(<ProjectBoardHome />);
    await screen.findByTestId("board-page-header");
    expect(screen.queryByTestId("board-header-needs-you-link")).toBeNull();

    cleanup();
    const onQuickDispatch = vi.fn();
    const onOpenDiscussion = vi.fn();
    render(
      <WorkItemCard
        item={ITEMS[2]!} // p2 unassigned
        onOpen={vi.fn()}
        onQuickDispatch={onQuickDispatch}
        onOpenDiscussion={onOpenDiscussion}
      />,
    );

    const card = screen.getByTestId("kanban-work-item-card-wi-1220");
    expect(within(card).getByTestId("work-item-priority-label")).toHaveTextContent("P2");

    const hoverCluster = within(card).getByTestId("work-item-hover-actions-wi-1220");
    expect(hoverCluster.className).toContain("gs-work-card-hover-actions");
    await user.click(within(hoverCluster).getByTestId("work-item-quick-run-wi-1220"));
    expect(onQuickDispatch).toHaveBeenCalledWith(ITEMS[2]);
    await user.click(within(hoverCluster).getByTestId("work-item-quick-chat-wi-1220"));
    expect(onOpenDiscussion).toHaveBeenCalledWith(ITEMS[2]);
    expect(within(hoverCluster).getByTestId("work-item-menu-trigger-wi-1220")).toBeInTheDocument();
  });

  it("enforces Style v4 static invariants across all Wave 2 T2 files", () => {
    const webSrc = path.resolve(__dirname, "../src");
    const files = [
      "lib/v3/work-col2-store.ts",
      "styles/work-detail-v5.css",
      "components/v3/shell/col2/WorkCol2Panel.tsx",
      "components/v3/board/TaskDocMinimapOutline.tsx",
      "components/v3/board/TaskLifecycleStepper.tsx",
      "components/v3/board/WorkItemDetailCanvas.tsx",
      "components/v3/board/ProjectBoardHome.tsx",
      "components/board/WorkItemCard.tsx",
    ];
    for (const rel of files) {
      const content = fs.readFileSync(path.join(webSrc, rel), "utf8");
      expect(content, `${rel}: fractional font size`).not.toMatch(/(?:text-\[|font-size\s*:\s*)\d+\.\d+px/);
      expect(content, `${rel}: <11px font size`).not.toMatch(/(?:text-\[(?:[0-9]|10)px\]|font-size\s*:\s*(?:[0-9]|10)px)\b/);
      expect(content, `${rel}: backdrop-filter`).not.toMatch(/backdrop-filter/i);
      expect(content, `${rel}: border-l-2+`).not.toMatch(/\bborder-l-(?:[2-9]|\[[2-9](?:\.\d+)?px\]|\[1\.[5-9]\d*px\])\b/);
      expect(content, `${rel}: border-left >= 1.5px`).not.toMatch(/border-left\s*:\s*(?:1\.[5-9]\d*|[2-9](?:\.\d+)?|[1-9]\d+(?:\.\d+)?)px\b/);
      expect(content, `${rel}: inset >= 1.5px`).not.toMatch(/inset\s+(?:1\.[5-9]\d*|[2-9](?:\.\d+)?|[1-9]\d+(?:\.\d+)?)px\s+0(?:px)?\s+0(?:px)?\b/);
    }
    const css = fs.readFileSync(path.join(webSrc, "styles/work-detail-v5.css"), "utf8");
    expect(css).toContain("@container (max-width: 960px)");
    expect(css).toContain("position: absolute;");
  });
});

import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Project, ProjectOrgMember, WorkItem } from "@gamestudio/protocol";
import { api } from "../src/lib/api";
import { buildProjectActivity } from "../src/lib/v3/project-activity";
import { STARTUP_PREFERENCE_OPTIONS } from "../src/lib/v3/settings-startup";
import {
  clearProjectOverviewCache,
  resetBoardUiState,
} from "../src/lib/v3/use-project-overview-data";
import { ProjectOverviewHome } from "../src/components/v3/board/ProjectOverviewHome";
import { BoardSidebar } from "../src/components/v3/board/BoardSidebar";
import { ProjectOverviewRightDockPane } from "../src/components/right-dock/ProjectOverviewRightDockPane";
import { StudioContext, type StudioContextValue } from "../src/lib/store";

const NOW = 1_766_500_000_000;
const DAY = 86_400_000;

const PROJECT: Project = {
  id: "p-star",
  name: "星际幸存者",
  slug: "star-survivor",
  description: "肉鸽动作",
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
    title: "程序",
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
    startAt: NOW - DAY,
    dueAt: NOW + 3 * DAY,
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
    createdAt: NOW - 5 * DAY,
    updatedAt: NOW,
    assignee: MEMBER_SUMMARY,
    owner: MEMBER_SUMMARY,
    ...overrides,
  };
}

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
    currentMemberId: "m-producer",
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
    skills: [],
    openProjectView: vi.fn(),
    setProjectViewMode: vi.fn(),
    openRightDockPane: vi.fn(),
    openWorkerLiveSession: vi.fn(),
    isProjectSubviewUnread: vi.fn(() => false),
    isCompletedJobUnread: vi.fn(() => false),
    bumpProjectDispatchVersion: vi.fn(),
    bumpWorkItemsVersion: vi.fn(),
    sendShortcut: vi.fn(),
    ...overrides,
  } as unknown as StudioContextValue;
}

describe("ui-v3 project-activity and board overview", () => {
  beforeEach(() => {
    clearProjectOverviewCache();
    resetBoardUiState();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("buildProjectActivity merges reports, workItems, digest, and turns sorted desc and deduped", () => {
    const entries = buildProjectActivity({
      reports: [
        { id: "r-1", taskTitle: "Boss AI 验收", summary: "通过", updatedAt: NOW - 1000, status: "done" },
        { id: "r-1", taskTitle: "Boss AI 验收", summary: "重复", updatedAt: NOW - 1000, status: "done" },
      ],
      workItems: [makeItem({ id: "w-1", number: 7, title: "武器平衡", updatedAt: NOW - 500 })],
      digest: {
        id: "d-1",
        projectId: PROJECT.id,
        dateKey: "2026-12-24",
        summaryMd: "今日推进顺利",
        highlights: ["完成Boss"],
        risks: [],
        createdAt: NOW,
      } as never,
      turns: [
        { id: "t-1", memberName: "周程序", summary: "修复卡顿", createdAt: NOW - 2000 },
      ],
      limit: 10,
    });
    expect(entries).toHaveLength(4);
    expect(entries.map((e) => e.id)).toEqual(["digest:d-1", "work_item:w-1", "report:r-1", "turn:t-1"]);
  });

  it("RES-P2-02: simplifies startup last_location hint and strips raw 【需要你决定】 prefix from digest activity", () => {
    const lastLocation = STARTUP_PREFERENCE_OPTIONS.find((opt) => opt.value === "last_location");
    expect(lastLocation?.hint).toBe("恢复上次离开时的项目与视图");

    const structuredEntries = buildProjectActivity({
      digest: {
        id: "d-struct",
        projectId: PROJECT.id,
        dateKey: "2026-12-25",
        markdownSummary: "【需要你决定】(2)\n- item:204 武器合成公式二选一\n- item:216 中文字库裁剪\n【已完成】(1)\n- item:198 主角冲刺",
        needsYou: [
          { number: 204, title: "武器合成公式二选一" },
          { number: 216, title: "中文字库裁剪" },
        ],
        completed: [{ number: 198, title: "主角冲刺" }],
        risksAndBlocked: [],
        inProgressCount: 3,
        generatedAt: NOW,
      } as never,
      limit: 5,
    });
    expect(structuredEntries[0]?.summary).toBeDefined();
    expect(structuredEntries[0]?.summary).not.toContain("【需要你决定】");
    expect(structuredEntries[0]?.summary).not.toContain("item:");

    const markdownOnlyEntries = buildProjectActivity({
      digest: {
        id: "d-md-only",
        projectId: PROJECT.id,
        dateKey: "2026-12-25",
        markdownSummary: "【需要你决定】(1)\n- item:204 武器合成公式二选一",
        generatedAt: NOW,
      } as never,
      limit: 5,
    });
    expect(markdownOnlyEntries[0]?.summary).toBeDefined();
    expect(markdownOnlyEntries[0]?.summary).not.toContain("【需要你决定】");
    expect(markdownOnlyEntries[0]?.summary).not.toContain("item:");
    expect(markdownOnlyEntries[0]?.summary).toContain("WI-204");
  });

  it("renders fallback milestone summary, key tasks, and keeps dock overview consistent", async () => {
    const items = [
      makeItem({ id: "w-1", number: 1, title: "Boss 三阶段", priority: "p0", status: "in_progress", labels: ["重点"], progressPct: 60 }),
      makeItem({ id: "w-2", number: 2, title: "音效接入", priority: "p1", status: "done", progressPct: 100 }),
      makeItem({ id: "w-3", number: 3, title: "美术风格拍板", priority: "p0", status: "needs_you", progressPct: 20 }),
    ];
    vi.spyOn(api, "listWorkItems").mockResolvedValue({ items } as never);
    vi.spyOn(api, "listProjectOrgMembers").mockResolvedValue({ members: MEMBERS } as never);
    vi.spyOn(api, "getProjectDispatch").mockResolvedValue({
      thread: { projectId: PROJECT.id, status: "idle", latestDigest: "M2 推进中" },
      jobs: [],
      archivedJobsCount: 0,
      archivedDagTasksCount: 0,
    } as never);
    vi.spyOn(api, "listProjectTaskReports").mockResolvedValue({ reports: [] } as never);

    const studio = makeStudioValue();
    const { container } = render(
      <StudioContext.Provider value={studio}>
        <ProjectOverviewHome
          project={PROJECT}
          onOpenWorkItem={vi.fn()}
          onCreateWorkItem={vi.fn()}
        />
        <ProjectOverviewRightDockPane
          payload={{ projectId: PROJECT.id }}
          tab={{ id: "t-1", kind: "project_overview", title: PROJECT.name, singletonKey: "project_overview", openedAt: NOW, payload: { projectId: PROJECT.id } }}
          active
          wide={false}
          toggleWide={vi.fn()}
          openPane={vi.fn()}
          updateTab={vi.fn()}
          closeTab={vi.fn()}
          closeDock={vi.fn()}
          isMobileViewport={false}
        />
      </StudioContext.Provider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId("milestone-summary-card")).toBeTruthy();
      expect(screen.getByTestId("dock-overview-milestone-summary")).toBeTruthy();
    });

    expect(screen.getByTestId("milestone-summary-card").textContent).toContain("未设里程碑 · 按全部工作项统计");
    expect(screen.getByTestId("milestone-summary-card").textContent).toContain("1 项已完成 · 共 3 项");
    expect(screen.getByTestId("dock-overview-milestone-summary").textContent).toContain("已完成 1/3 项（加权）");
    expect(screen.getByTestId("key-tasks-list").textContent).toContain("WI-1");
    expect(screen.getByTestId("key-tasks-list").textContent).toContain("Boss 三阶段");
    expect(container.querySelector('[data-testid="dock-overview-milestone-summary"]')).toBeTruthy();
  });

  it("renders error state with retry and empty state with director decomposition action", async () => {
    const listSpy = vi.spyOn(api, "listWorkItems").mockRejectedValueOnce(new Error("网络异常"));
    vi.spyOn(api, "listProjectOrgMembers").mockResolvedValue({ members: MEMBERS } as never);
    vi.spyOn(api, "getProjectDispatch").mockResolvedValue({
      thread: { projectId: PROJECT.id, status: "idle" },
      jobs: [],
    } as never);
    vi.spyOn(api, "listProjectTaskReports").mockResolvedValue({ reports: [] } as never);
    const sendSpy = vi.spyOn(api, "sendDispatchMessage").mockResolvedValue({} as never);

    const studio = makeStudioValue();
    render(
      <StudioContext.Provider value={studio}>
        <ProjectOverviewHome
          project={PROJECT}
          onOpenWorkItem={vi.fn()}
          onCreateWorkItem={vi.fn()}
        />
      </StudioContext.Provider>,
    );

    await waitFor(() => expect(screen.getByTestId("board-error-state")).toBeTruthy());

    listSpy.mockResolvedValueOnce({ items: [] } as never);
    fireEvent.click(screen.getByRole("button", { name: "重试" }));

    await waitFor(() => expect(screen.getByTestId("board-empty-state")).toBeTruthy());
    fireEvent.click(screen.getByTestId("board-empty-ask-director-btn"));
    await waitFor(() => {
      expect(sendSpy).toHaveBeenCalledWith(PROJECT.id, expect.stringContaining("M1"));
    });
  });

  it("renders BoardSidebar views, quick filters, assets without project-view-tab-preview, and create button", async () => {
    vi.spyOn(api, "listWorkItems").mockResolvedValue({ items: [makeItem({ id: "w-1", number: 1, status: "needs_you" })] } as never);
    vi.spyOn(api, "listProjectOrgMembers").mockResolvedValue({ members: MEMBERS } as never);
    vi.spyOn(api, "getProjectDispatch").mockResolvedValue({
      thread: { projectId: PROJECT.id, status: "idle" },
      jobs: [],
    } as never);

    const studio = makeStudioValue();
    render(
      <StudioContext.Provider value={studio}>
        <BoardSidebar project={PROJECT} />
      </StudioContext.Provider>,
    );

    await waitFor(() => expect(screen.getByTestId("board-sidebar-view-overview")).toBeTruthy());
    expect(screen.getByTestId("project-view-tab-board")).toBeTruthy();
    expect(screen.getByTestId("board-sidebar-view-list")).toBeTruthy();
    expect(screen.getByTestId("board-sidebar-view-gantt")).toBeTruthy();
    expect(screen.getByTestId("board-sidebar-view-dependency")).toBeTruthy();
    expect(screen.getByTestId("board-sidebar-asset-preview")).toBeTruthy();
    expect(screen.queryByTestId("project-view-tab-preview")).toBeNull();
    expect(screen.getByTestId("board-sidebar-create-work-item")).toBeTruthy();
  });

  it("keeps BoardSidebar phase progress and MilestoneSummaryCard aligned on authoritative progressPct and fallback", async () => {
    const milestone = makeItem({
      id: "m2",
      number: 9,
      title: "M2 核心战斗闭环",
      itemType: "milestone",
      isMilestone: true,
      phaseName: "M2 核心战斗闭环",
      status: "in_progress",
      progressMode: "auto_subtasks",
      progressPct: 64,
    });
    const tasks = Array.from({ length: 8 }, (_, idx) =>
      makeItem({
        id: `t-${idx}`,
        number: idx + 1,
        title: `战斗任务 ${idx + 1}`,
        phaseName: "M2 核心战斗闭环",
        milestoneId: "m2",
        status: idx === 0 ? "done" : "in_progress",
      }),
    );

    vi.spyOn(api, "listWorkItems").mockResolvedValue({ items: [milestone, ...tasks] } as never);
    vi.spyOn(api, "listProjectOrgMembers").mockResolvedValue({ members: MEMBERS } as never);
    vi.spyOn(api, "getProjectDispatch").mockResolvedValue({
      thread: { projectId: PROJECT.id, status: "idle" },
      jobs: [],
    } as never);
    vi.spyOn(api, "listProjectTaskReports").mockResolvedValue({ reports: [] } as never);

    const studio = makeStudioValue();
    const { unmount } = render(
      <StudioContext.Provider value={studio}>
        <BoardSidebar project={PROJECT} />
        <ProjectOverviewHome
          project={PROJECT}
          onOpenWorkItem={vi.fn()}
          onCreateWorkItem={vi.fn()}
        />
      </StudioContext.Provider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId("milestone-summary-card")).toBeTruthy();
      expect(screen.getByTestId("board-sidebar-phase-M2 核心战斗闭环")).toBeTruthy();
    });
    expect(screen.getByTestId("milestone-summary-card").textContent).toContain("64%");
    expect(screen.getByTestId("board-sidebar-phase-M2 核心战斗闭环").textContent).toContain("64%");
    unmount();

    // When progressPct is 0, both fall back consistently to done/total (1/8 = 13%)
    clearProjectOverviewCache();
    vi.spyOn(api, "listWorkItems").mockResolvedValue({
      items: [{ ...milestone, progressPct: 0 }, ...tasks],
    } as never);
    render(
      <StudioContext.Provider value={studio}>
        <BoardSidebar project={PROJECT} />
        <ProjectOverviewHome
          project={PROJECT}
          onOpenWorkItem={vi.fn()}
          onCreateWorkItem={vi.fn()}
        />
      </StudioContext.Provider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId("milestone-summary-card")).toBeTruthy();
      expect(screen.getByTestId("board-sidebar-phase-M2 核心战斗闭环")).toBeTruthy();
    });
    expect(screen.getByTestId("milestone-summary-card").textContent).toContain("13%");
    expect(screen.getByTestId("board-sidebar-phase-M2 核心战斗闭环").textContent).toContain("13%");
  });
});

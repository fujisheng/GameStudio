import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  DirectorDailyDigest,
  OrgProjectPermissionsMap,
  Project,
  ProjectOrgMember,
} from "@gamestudio/protocol";
import { api, type WorkerJob } from "../src/lib/api";
import * as threadsApi from "../src/lib/api-v3/threads";
import type { OrgThreadV3 } from "../src/lib/api-v3/threads";
import {
  resetInboxCol2StoreForTests,
} from "../src/lib/v3/inbox-col2-store";
import { resetInboxCategoryFilterForTests } from "../src/components/v3/shell/Col2DomainHost";
import {
  INBOX_UNDO_WINDOW_MS,
  resetSnoozedInboxIdsForTests,
  usePendingHiddenInboxIds,
  useSnoozedInboxIds,
} from "../src/lib/v3/inbox-sections";
import {
  pushStudioNotification,
  resetNotificationsStoreForTests,
} from "../src/lib/v3/notifications";
import type { NeedsYouItem } from "../src/lib/v3/needs-you";
import { readCommPrefs } from "../src/lib/v3/workspace-state";
import { RightDockActionsContext } from "../src/lib/right-dock";
import { StudioContext, type StudioContextValue } from "../src/lib/store";
import { WorkspaceV3Provider } from "../src/lib/v3/workspace-context";
import { InboxCol2Panel } from "../src/components/v3/shell/col2/InboxCol2Panel";
import { TurnBasedInboxView } from "../src/components/v3/inbox/TurnBasedInboxView";
import { NotificationCenter } from "../src/components/v3/overlays/NotificationCenter";
import { ChatCol2Panel } from "../src/components/v3/shell/col2/ChatCol2Panel";
import { SupervisorBriefCard } from "../src/components/v3/comm/SupervisorBriefCard";
import { MemberChatView } from "../src/components/v3/comm/MemberChatView";
import { GroupChatView } from "../src/components/v3/comm/GroupChatView";
import { ProjectWorkerLiveSessionView } from "../src/components/ProjectWorkerLiveSessionView";

const NOW = 1_766_800_000_000;

const PERMS: OrgProjectPermissionsMap = {
  message: true,
  edit_items: true,
  claim: true,
  plan_schedule: false,
  manage_timeline: false,
  assign: false,
  dispatch: false,
  approve_merge: false,
  approve_gate: false,
  manage_org: true,
  edit_charter: true,
  memory_review: true,
  memory_admin: true,
  budget: false,
  template_manage: false,
  template_use: true,
};

const PROJECT_A: Project = {
  id: "p-bubble",
  name: "3DBubbleShoter",
  slug: "3d-bubble",
  description: "泡泡射击",
  engineType: "unity",
  priority: 95,
  status: "active",
  defaultWorkspaceMode: "git_worktree",
  baseBranch: "main",
  gitRemote: "origin",
  artifactRetentionDays: 30,
  settings: {},
  createdAt: NOW,
  updatedAt: NOW,
};

const PROJECT_B: Project = {
  id: "p-gs",
  name: "GameStudio",
  slug: "gamestudio",
  description: "工作台",
  engineType: "web",
  priority: 80,
  status: "active",
  defaultWorkspaceMode: "git_worktree",
  baseBranch: "main",
  gitRemote: "origin",
  artifactRetentionDays: 30,
  settings: {},
  createdAt: NOW,
  updatedAt: NOW,
};

const DIRECTOR: ProjectOrgMember = {
  id: "pm-nova",
  projectId: PROJECT_A.id,
  memberId: "m-nova",
  kind: "bot",
  slug: "nova",
  displayName: "Nova",
  userId: null,
  orgRole: "director",
  title: "主管",
  reportsToMemberId: null,
  permissions: PERMS,
  notifyPrefs: {},
  avatar: { presetId: "b01" },
  sourceTemplateId: null,
  sourceTemplateVersion: null,
  templateSnapshot: {},
  overrides: {},
  enabled: true,
  isActive: true,
  joinedAt: NOW,
};

const KIRO: ProjectOrgMember = {
  id: "pm-kiro",
  projectId: PROJECT_A.id,
  memberId: "m-kiro",
  kind: "bot",
  slug: "kiro",
  displayName: "Kiro",
  userId: null,
  orgRole: "member",
  title: "核心逻辑",
  reportsToMemberId: "m-nova",
  permissions: PERMS,
  notifyPrefs: {},
  avatar: { presetId: "b03" },
  sourceTemplateId: null,
  sourceTemplateVersion: null,
  templateSnapshot: {},
  overrides: {},
  enabled: true,
  isActive: true,
  joinedAt: NOW,
};

const SAMPLE_DIGEST: DirectorDailyDigest = {
  projectId: PROJECT_A.id,
  dateKey: "2026-12-26",
  generatedAt: NOW,
  windowHours: 24,
  directorMemberId: DIRECTOR.memberId,
  directorName: "Nova",
  needsYou: [],
  completed: [{ itemId: "wi-1", number: 1215, title: "反射校准", status: "done" }],
  risksAndBlocked: [],
  inProgressCount: 2,
  slowestInProgress: null,
  budgetSummary: { dailyBudgetUsd: 20, ticketsDispatchedInWindow: 3 },
  markdownSummary: "",
};

const mockOpenRightDockPane = vi.fn();
const mockCloseRightDock = vi.fn();
const mockOpenWorkerLiveSession = vi.fn();
const mockSetActiveTab = vi.fn();

const mockStudioRef: { current: StudioContextValue } = {
  current: {} as StudioContextValue,
};
const mockV3Ref: { current: Record<string, unknown> | null } = { current: null };

vi.mock("../src/lib/store", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/lib/store")>();
  return {
    ...actual,
    useStudio: () => mockStudioRef.current,
    useOptionalStudio: () => mockStudioRef.current,
  };
});

vi.mock("../src/lib/v3/workspace-context", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/lib/v3/workspace-context")>();
  return {
    ...actual,
    useOptionalWorkspaceV3: () => mockV3Ref.current ?? actual.useOptionalWorkspaceV3(),
  };
});

function makeStudio(overrides: Partial<StudioContextValue> = {}): StudioContextValue {
  return {
    authStatus: "authenticated",
    user: { id: "u-owner", username: "admin", displayName: "林川", role: "admin" },
    currentMemberId: "m-owner",
    projects: [PROJECT_A, PROJECT_B],
    selectedProjectId: PROJECT_A.id,
    activeTab: "triage",
    projectViewMode: "comm",
    dispatchOverview: { projects: [], pendingDecisions: [], pendingEvolutions: [] },
    inbox: { blockers: [], gates: [] },
    dagByProject: {},
    orgInboxVersion: 0,
    globalBoardVersion: 0,
    orgMembersVersionByProject: {},
    orgMessagesVersionByProject: {},
    dispatchVersionByProject: {},
    liveWorkerActivityByTicketId: {},
    pendingLanPairings: [],
    skills: [],
    members: [],
    rightDockOpen: true,
    rightDockTabs: [],
    focusedWorkerSessionJobId: null,
    workerSessionReturnView: "comm",
    setActiveTab: mockSetActiveTab,
    openProjectView: vi.fn(),
    openTaskInspector: vi.fn(),
    openWorkerLiveSession: mockOpenWorkerLiveSession,
    closeWorkerLiveSession: vi.fn(),
    openRightDockPane: mockOpenRightDockPane,
    closeRightDock: mockCloseRightDock,
    openExecutionDrawer: vi.fn(),
    setActiveCapabilityRun: vi.fn(),
    bumpOrgMembersVersion: vi.fn(),
    bumpWorkItemsVersion: vi.fn(),
    markDecisionResolved: vi.fn(),
    refreshRuntimeAndDispatch: vi.fn(async () => undefined),
    refreshInbox: vi.fn(async () => undefined),
    subscribeWorkerStream: vi.fn(() => () => undefined),
    setActiveWorkerSessionHeader: vi.fn(),
    ...overrides,
  } as unknown as StudioContextValue;
}

function makeRightDockActions() {
  return {
    isOpen: true,
    openRightDockPane: mockOpenRightDockPane,
    closeRightDock: mockCloseRightDock,
    activateRightDockTab: vi.fn(),
    closeRightDockTab: vi.fn(),
    openExternalLink: vi.fn(() => true),
    canHandleExternalLink: vi.fn(() => true),
    toggleDock: vi.fn(),
  };
}

describe("Wave 2 T1 — 3+1 Unified Inbox & Chat", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
    resetSnoozedInboxIdsForTests();
    resetInboxCol2StoreForTests();
    resetInboxCategoryFilterForTests();
    resetNotificationsStoreForTests();
    mockStudioRef.current = makeStudio();
    mockV3Ref.current = null;
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("InboxCol2Panel selects items into Col 3 detail canvas without clobbering Col 4 (C3) and supports hover quick [Check]/[Clock] with 2.5s undo", async () => {
    const respondA = vi.fn().mockResolvedValue(undefined);
    const respondB = vi.fn().mockResolvedValue(undefined);
    const needsYou: NeedsYouItem[] = [
      {
        id: "gate:gt-particle",
        source: "gate",
        rawEntityId: "gt-particle",
        projectId: PROJECT_A.id,
        projectName: PROJECT_A.name,
        title: "连消爆裂粒子预算超标拍板",
        summary: "低端机 DrawCall 飙至 94，请选择方案。",
        options: [
          { label: "批准", value: "approve", tone: "primary" },
          { label: "驳回", value: "reject", tone: "danger" },
        ],
        createdAt: NOW,
        respond: respondA,
      },
      {
        id: "org_proposal:prop-gs",
        source: "org_proposal",
        rawEntityId: "prop-gs",
        projectId: PROJECT_B.id,
        projectName: PROJECT_B.name,
        title: "发布包签名确认",
        summary: "macOS 公证前确认证书。",
        options: [
          { label: "批准", value: "approve", tone: "primary" },
          { label: "驳回", value: "reject", tone: "danger" },
        ],
        createdAt: NOW - 60_000,
        respond: respondB,
      },
    ];

    vi.spyOn(api, "getPersonalOrgInbox").mockResolvedValue({
      memberId: "m-owner",
      needsYouItems: [],
      assignedToMeItems: [],
      ownedByMeItems: [],
      unclaimedItems: [],
      unreadDecisions: 0,
      deliveries: [],
      directorDigests: [],
      pendingMemberProposals: [],
    });
    vi.spyOn(api, "getGlobalDispatchBoard").mockResolvedValue({
      tasks: [
        {
          id: "job-phys-1",
          projectId: PROJECT_A.id,
          projectName: PROJECT_A.name,
          projectSlug: PROJECT_A.slug,
          title: "物理反射回归验证",
          roleLabel: "QA",
          status: "running",
          updatedAt: NOW,
        },
      ],
      recentReports: [
        {
          taskId: "rep-phys-1",
          projectId: PROJECT_A.id,
          projectName: PROJECT_A.name,
          title: "物理校准验收报告",
          executiveSummary: "0 Hard Fail",
          updatedAt: NOW,
        },
      ],
      projects: [],
      capacity: { used: 1, max: 4 },
      totals: {},
    } as never);

    mockV3Ref.current = {
      isAllProjectsScope: false,
      needsYouItems: needsYou,
      needsYouCount: needsYou.length,
      refreshOverview: vi.fn(async () => undefined),
      refreshOrgInbox: vi.fn(async () => undefined),
    };

    function BadgeProbe() {
      const snoozed = useSnoozedInboxIds();
      const hidden = usePendingHiddenInboxIds();
      const sup = new Set([...snoozed, ...hidden]);
      const count = needsYou.filter((i) => !sup.has(i.id)).length;
      return <span data-testid="probe-badge">{count}</span>;
    }

    const { rerender } = render(
      <RightDockActionsContext.Provider value={makeRightDockActions() as never}>
        <BadgeProbe />
        <InboxCol2Panel projectId={PROJECT_A.id} project={PROJECT_A} onCollapse={vi.fn()} />
        <TurnBasedInboxView undoWindowMs={INBOX_UNDO_WINDOW_MS} />
      </RightDockActionsContext.Provider>,
    );

    const col2 = screen.getByTestId("col2-inbox-panel");
    expect(within(col2).getByTestId("col2-inbox-mark-all-read")).toBeInTheDocument();
    expect(within(col2).getByTestId("col2-inbox-filter-btn")).toBeInTheDocument();
    expect(within(col2).getByTestId("sidebar-collapse-button")).toBeInTheDocument();
    expect(within(col2).getByTestId("col2-inbox-group-needs-me")).toBeInTheDocument();
    expect(within(col2).getByTestId("col2-inbox-group-working")).toBeInTheDocument();
    expect(within(col2).getByTestId("col2-inbox-group-updates")).toBeInTheDocument();
    expect(within(col2).getByTestId("col2-inbox-group-waiting")).toBeInTheDocument();

    // Duplicate scope toggle is removed; scope is driven strictly by v3.isAllProjectsScope
    expect(within(col2).queryByTestId("col2-inbox-scope-toggle")).toBeNull();
    expect(within(col2).queryByTestId("col2-inbox-item-org_proposal:prop-gs")).toBeNull();

    // Switch top-level scope to All Projects -> both projects visible
    mockV3Ref.current = {
      ...mockV3Ref.current,
      isAllProjectsScope: true,
    };
    rerender(
      <RightDockActionsContext.Provider value={makeRightDockActions() as never}>
        <BadgeProbe />
        <InboxCol2Panel projectId={PROJECT_A.id} project={PROJECT_A} onCollapse={vi.fn()} />
        <TurnBasedInboxView undoWindowMs={INBOX_UNDO_WINDOW_MS} />
      </RightDockActionsContext.Provider>,
    );
    expect(await within(col2).findByTestId("col2-inbox-item-org_proposal:prop-gs")).toBeInTheDocument();

    // Single category dropdown filters cleanly (deliveries -> hides needs-me, all -> restores)
    fireEvent.click(within(col2).getByTestId("col2-inbox-category-toggle"));
    fireEvent.click(await screen.findByTestId("col2-inbox-category-deliveries"));
    expect(within(col2).queryByTestId("col2-inbox-group-needs-me")).toBeNull();
    expect(within(col2).getByTestId("col2-inbox-group-updates")).toBeInTheDocument();
    fireEvent.click(within(col2).getByTestId("col2-inbox-category-toggle"));
    fireEvent.click(await screen.findByTestId("col2-inbox-category-all"));
    expect(within(col2).getByTestId("col2-inbox-group-needs-me")).toBeInTheDocument();

    // Selecting an item in Col 2 opens Col 3 detail view with clear Chinese verbs and NEVER touches Col 4
    fireEvent.click(within(col2).getByTestId("col2-inbox-item-gate:gt-particle"));
    const detail = await screen.findByTestId("inbox-detail-canvas");
    expect(detail).toHaveAttribute("data-selected-item-id", "gate:gt-particle");
    // C3-#9 & C3-#40: RightDockUtilityCluster is hidden on mobile (<lg) and duplicate inbox-more-trigger is removed
    expect(within(detail).queryByTestId("inbox-more-trigger")).toBeNull();
    const detailUtility = within(detail).queryByTestId("right-dock-utility-cluster");
    if (detailUtility?.parentElement) {
      expect(detailUtility.parentElement.className).toContain("hidden");
      expect(detailUtility.parentElement.className).toContain("lg:inline-flex");
    }
    expect(within(detail).getByTestId("inbox-detail-action-primary")).toHaveTextContent("批准");
    expect(within(detail).getByTestId("inbox-detail-action-secondary")).toHaveTextContent("驳回");
    expect(within(detail).getByTestId("inbox-detail-snooze-btn")).toHaveTextContent("稍后");
    expect(mockOpenRightDockPane).not.toHaveBeenCalled();
    expect(mockCloseRightDock).not.toHaveBeenCalled();

    // Quick [Clock] snooze -> 2.5s undo toast + badge decrement + undo restores
    vi.useFakeTimers();
    expect(screen.getByTestId("probe-badge")).toHaveTextContent("2");
    fireEvent.click(within(col2).getByTestId("col2-inbox-quick-snooze-org_proposal:prop-gs"));
    expect(screen.getByTestId("probe-badge")).toHaveTextContent("1");
    expect(screen.getByTestId("inbox-undo-toast")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("inbox-undo-button"));
    expect(screen.getByTestId("probe-badge")).toHaveTextContent("2");

    // Quick [Check] approve on selected item -> advances selection to remaining item (W4b-4) and commits after 2.5s
    fireEvent.click(within(col2).getByTestId("col2-inbox-quick-approve-gate:gt-particle"));
    expect(screen.getByTestId("probe-badge")).toHaveTextContent("1");
    expect(screen.getByTestId("inbox-detail-canvas")).toHaveAttribute(
      "data-selected-item-id",
      "org_proposal:prop-gs",
    );
    expect(respondA).not.toHaveBeenCalled();
    act(() => {
      vi.advanceTimersByTime(INBOX_UNDO_WINDOW_MS + 100);
    });
    expect(respondA).toHaveBeenCalledWith("approve", undefined);
  });

  it("NotificationCenter trims duplicate needsYou backlog, uses dot-only unread and iconized CheckCheck/Inbox jump", () => {
    pushStudioNotification({
      id: "sys-1",
      category: "system",
      title: "本地控制面已就绪",
      tone: "success",
    });
    const setActiveDomain = vi.fn();
    const onClose = vi.fn();
    mockV3Ref.current = {
      needsYouItems: [
        {
          id: "work_item:dup-1",
          title: "不应重复出现在通知中心的长决策",
          summary: "decision backlog",
          createdAt: NOW,
        },
      ],
      needsYouCount: 1,
      orgInbox: {
        deliveries: [],
        pendingMemberProposals: [
          {
            id: "prop-dup",
            displayName: "不应重复出现的新成员提案",
            createdAt: NOW,
          },
        ],
      },
      setActiveDomain,
    };

    render(<NotificationCenter open={true} onClose={onClose} />);

    expect(screen.getByTestId("notification-item-sys-1")).toBeInTheDocument();
    expect(screen.queryByText(/不应重复出现在通知中心的长决策/)).toBeNull();
    expect(screen.queryByText(/不应重复出现的新成员提案/)).toBeNull();
    expect(screen.queryByTestId("notification-center-unread-count")).toBeNull();
    expect(screen.getByTestId("notification-center-unread-dot")).toBeInTheDocument();

    const markAllBtn = screen.getByTestId("notification-center-mark-all-read");
    expect(markAllBtn.textContent?.trim()).toBe("");
    fireEvent.click(markAllBtn);
    expect(screen.queryByTestId("notification-center-unread-dot")).toBeNull();

    const jumpBtn = screen.getByTestId("notification-center-open-needs-you");
    expect(jumpBtn.textContent?.trim()).toBe("");
    fireEvent.click(jumpBtn);
    expect(setActiveDomain).toHaveBeenCalledWith("inbox");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("ChatCol2Panel renders 4 groups, revives MemberSessionList with pin/mute & dot-only unread, and opens running Worker in 1 click", async () => {
    const dmThread: OrgThreadV3 = {
      id: "dm-kiro-1",
      projectId: PROJECT_A.id,
      kind: "dm",
      title: "物理回放校准",
      activeTurnStatus: "running",
      unreadCount: 3,
      lastMessagePreview: "已完成阻尼下调",
      ownerMemberId: null,
      workItemId: null,
      isPrivate: true,
      participants: ["m-owner", KIRO.memberId],
      version: 1,
      createdByMemberId: "m-owner",
      createdAt: NOW,
      updatedAt: NOW,
    };
    const grpThread: OrgThreadV3 = {
      id: "grp-1",
      projectId: PROJECT_A.id,
      kind: "channel",
      title: "核心玩法同步",
      unreadCount: 2,
      lastMessagePreview: "今晚评审",
      ownerMemberId: null,
      workItemId: null,
      isPrivate: false,
      participants: ["m-owner", KIRO.memberId],
      version: 1,
      createdByMemberId: "m-owner",
      createdAt: NOW,
      updatedAt: NOW,
    };
    const liveJob = {
      id: "job-live-kiro",
      projectId: PROJECT_A.id,
      taskTitle: "优化泡泡连消粒子合批",
      roleLabel: "程序",
      status: "running",
      liveActivity: {
        phase: "tool_running",
        currentToolTitle: "edit ParticleBatch.cs",
      },
      createdAt: NOW,
      updatedAt: NOW,
    } as unknown as WorkerJob;

    vi.spyOn(api, "listProjectOrgMembers").mockResolvedValue({
      members: [DIRECTOR, KIRO],
      orgSettings: { orgMode: "team", autoCreateItemForL1Tickets: false },
      effectivePermissions: PERMS,
    });
    vi.spyOn(threadsApi, "listThreads").mockResolvedValue([grpThread, dmThread]);
    vi.spyOn(api, "getProjectDispatch").mockResolvedValue({
      thread: { projectId: PROJECT_A.id, status: "working" } as never,
      messages: [],
      jobs: [liveJob],
      skills: [],
    });

    mockStudioRef.current = makeStudio({
      activeTab: "chat",
      projectViewMode: "comm",
      liveWorkerActivityByTicketId: {
        "job-live-kiro": {
          projectId: PROJECT_A.id,
          ticketId: "job-live-kiro",
          activity: {
            phase: "tool_running",
            currentToolTitle: "run unity batch test",
            lastEventAt: NOW,
            phaseStartedAt: NOW,
            toolCallCount: 1,
            consecutiveFailureStreak: 0,
          },
          latestSnippet: "run unity batch test",
          updatedAt: NOW,
        },
      },
    });

    render(
      <StudioContext.Provider value={mockStudioRef.current}>
        <RightDockActionsContext.Provider value={makeRightDockActions() as never}>
          <WorkspaceV3Provider>
            <ChatCol2Panel
              projectId={PROJECT_A.id}
              project={PROJECT_A}
              onCollapse={vi.fn()}
              onOpenCreateGroup={vi.fn()}
            />
          </WorkspaceV3Provider>
        </RightDockActionsContext.Provider>
      </StudioContext.Provider>,
    );

    expect(await screen.findByTestId("col2-chat-group-supervisor")).toBeInTheDocument();
    expect(screen.getByTestId("col2-chat-group-channels")).toBeInTheDocument();
    expect(screen.getByTestId("col2-chat-group-members")).toBeInTheDocument();
    expect(await screen.findByTestId("col2-chat-group-workers")).toBeInTheDocument();

    // Dot-only unread indicators (no numeric badges inside Col 2 chat panel)
    expect(await screen.findByTestId("col2-chat-group-unread-dot-grp-1")).toBeInTheDocument();
    expect(await screen.findByTestId("comm-member-unread-dot-m-kiro")).toBeInTheDocument();
    expect(screen.queryByTestId("comm-member-unread-m-kiro")).toBeNull();

    // Expand revived MemberSessionList multi-session tree
    fireEvent.click(screen.getByTestId("comm-member-expand-m-kiro"));
    expect(await screen.findByTestId("comm-session-row-dm-kiro-1")).toBeInTheDocument();
    expect(screen.getByTestId("comm-session-unread-dot-dm-kiro-1")).toBeInTheDocument();

    // Pin/Mute via revived context menu persists to localStorage
    fireEvent.click(screen.getByTestId("comm-member-more-m-kiro"));
    fireEvent.click(await screen.findByTestId("member-menu-pin"));
    await waitFor(() => {
      expect(readCommPrefs(PROJECT_A.id)["m-kiro"]?.pinned).toBe(true);
    });

    // Direct 1-click entry to running Worker live session
    const workerRow = await screen.findByTestId("col2-chat-worker-job-live-kiro");
    expect(workerRow).toHaveTextContent("run unity batch test");
    fireEvent.click(workerRow);
    expect(mockOpenWorkerLiveSession).toHaveBeenCalledWith("job-live-kiro", {
      projectId: PROJECT_A.id,
      returnView: "comm",
      replace: false,
      target: "center",
    });
  });

  it("polishes SupervisorBriefCard, MemberChatView, GroupChatView, and ProjectWorkerLiveSessionView controls", async () => {
    vi.spyOn(api, "listOrgThreadMessages").mockResolvedValue({
      thread: { id: "t-1" } as never,
      messages: [],
    });

    // 1. SupervisorBriefCard: iconized collapse + inbox push button
    const { unmount: u1 } = render(
      <SupervisorBriefCard
        projectId={PROJECT_A.id}
        initialDigest={SAMPLE_DIGEST}
        todaySpendUsd={null}
      />,
    );
    const supToggle = screen.getByTestId("supervisor-brief-toggle");
    expect(supToggle).toHaveAttribute("aria-expanded", "false");
    expect(supToggle.textContent).not.toContain("展开简报");
    fireEvent.click(supToggle);
    const deliverBtn = screen.getByTestId("supervisor-digest-deliver-btn");
    expect(deliverBtn.textContent?.trim()).toBe("");
    expect(deliverBtn).toHaveAttribute("data-variant", "ghost");
    u1();

    // 2. MemberChatView: removed legacy 历史 dropdown, iconized 成员档案
    const sessions: OrgThreadV3[] = [
      {
        id: "s-1",
        projectId: PROJECT_A.id,
        kind: "dm",
        title: "会话 1",
        participants: [KIRO.memberId],
        ownerMemberId: null,
        workItemId: null,
        isPrivate: true,
        version: 1,
        createdByMemberId: "m-owner",
        createdAt: NOW,
        updatedAt: NOW,
      },
      {
        id: "s-2",
        projectId: PROJECT_A.id,
        kind: "dm",
        title: "会话 2",
        participants: [KIRO.memberId],
        ownerMemberId: null,
        workItemId: null,
        isPrivate: true,
        version: 1,
        createdByMemberId: "m-owner",
        createdAt: NOW - 1000,
        updatedAt: NOW - 1000,
      },
    ];
    const { unmount: u2 } = render(
      <RightDockActionsContext.Provider value={makeRightDockActions() as never}>
        <MemberChatView
          projectId={PROJECT_A.id}
          member={KIRO}
          sessions={sessions}
          activeThreadId="s-1"
        />
      </RightDockActionsContext.Provider>,
    );
    expect(screen.queryByTestId("member-chat-sessions-trigger")).toBeNull();
    const profileBtn = screen.getByTestId("member-chat-open-profile-btn");
    expect(profileBtn).toHaveAttribute("aria-label", "成员档案");
    expect(profileBtn.textContent?.trim()).toBe("");
    u2();

    // 3. GroupChatView: iconized message-type trigger across all types
    const { unmount: u3 } = render(
      <RightDockActionsContext.Provider value={makeRightDockActions() as never}>
        <GroupChatView
          projectId={PROJECT_A.id}
          thread={{
            id: "grp-1",
            projectId: PROJECT_A.id,
            kind: "channel",
            title: "核心群",
            participants: [KIRO.memberId],
            ownerMemberId: null,
            workItemId: null,
            isPrivate: false,
            version: 1,
            createdByMemberId: "m-owner",
            createdAt: NOW,
            updatedAt: NOW,
          }}
          members={[KIRO]}
        />
      </RightDockActionsContext.Provider>,
    );
    // 3. GroupChatView: message type moved into [+] submenu + active resettable chip
    const plusBtn = screen.getByTestId("group-chat-plus-trigger-btn");
    expect(screen.queryByTestId("group-msg-type-trigger")).toBeNull();
    fireEvent.click(plusBtn);
    fireEvent.click(await screen.findByTestId("group-msg-type-trigger"));
    fireEvent.click(await screen.findByTestId("group-msg-type-question"));
    const modeChip = screen.getByTestId("group-mode-chip");
    expect(modeChip).toHaveTextContent("提问");
    fireEvent.click(modeChip);
    expect(screen.queryByTestId("group-mode-chip")).toBeNull();
    u3();

    // 4. ProjectWorkerLiveSessionView: iconized 增量续跑 (play)
    vi.spyOn(api, "getDispatchWorkerLogs").mockResolvedValue({
      job: {
        id: "job-failed",
        projectId: PROJECT_A.id,
        taskTitle: "失败任务",
        roleLabel: "程序",
        status: "failed",
        agentId: "claude",
        createdAt: NOW,
        updatedAt: NOW,
      } as never,
      workers: [],
      entries: [],
      messages: [],
      canSendMessage: false,
    } as never);
    render(
      <RightDockActionsContext.Provider value={makeRightDockActions() as never}>
        <ProjectWorkerLiveSessionView
          projectId={PROJECT_A.id}
          projectName={PROJECT_A.name}
          jobId="job-failed"
          jobs={[
            {
              id: "job-failed",
              projectId: PROJECT_A.id,
              taskTitle: "失败任务",
              roleLabel: "程序",
              status: "failed",
              agentId: "claude",
              createdAt: NOW,
              updatedAt: NOW,
            } as unknown as WorkerJob,
          ]}
          onRetryJob={vi.fn(async () => undefined)}
        />
      </RightDockActionsContext.Provider>,
    );
    const retryBtn = await screen.findByTestId("worker-topbar-retry");
    expect(retryBtn).toHaveAttribute("aria-label", "增量续跑");
    expect(retryBtn.textContent?.trim()).toBe("");
  });
});

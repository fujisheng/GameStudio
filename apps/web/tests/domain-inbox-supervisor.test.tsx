import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DirectorDailyDigest, OrgInboxMessageItem, OrgProjectPermissionsMap, Project, ProjectOrgMember, WorkItem } from "@gamestudio/protocol";
import { api, type WorkerJob } from "../src/lib/api";
import * as threadsApi from "../src/lib/api-v3/threads";
import type { OrgThreadV3 } from "../src/lib/api-v3/threads";
import { resetInboxCol2StoreForTests } from "../src/lib/v3/inbox-col2-store";
import { resetInboxCategoryFilterForTests } from "../src/components/v3/shell/Col2DomainHost";
import { buildTurnBasedInbox, countTurnBasedInbox, filterTurnBasedInboxByScope, INBOX_UNDO_WINDOW_MS, resetSnoozedInboxIdsForTests, snoozeInboxItem, unsnoozeInboxItem, usePendingHiddenInboxIds, useSnoozedInboxIds } from "../src/lib/v3/inbox-sections";
import { mergeNotificationEntries, normalizeNeedsYouNotifId, pushStudioNotification, resetNotificationsStoreForTests } from "../src/lib/v3/notifications";
import { buildNeedsYouQueue, buildProjectAttentionMap, type NeedsYouItem } from "../src/lib/v3/needs-you";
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
import { SupervisorReportView } from "../src/components/v3/comm/SupervisorReportView";
import { GlobalQueueRightDockPane } from "../src/components/right-dock/GlobalQueueRightDockPane";

const currentStudioRef: { current: unknown } = { current: {} };
const currentV3OverrideRef: { current: (() => unknown) | null } = { current: null };
const currentRightDockOverrideRef: { current: (() => unknown) | null } = { current: null };

vi.mock("../src/lib/store", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/lib/store")>();
  return {
    ...actual,
    useStudio: () => currentStudioRef.current,
    useOptionalStudio: () => currentStudioRef.current,
  };
});

vi.mock("../src/lib/v3/workspace-context", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/lib/v3/workspace-context")>();
  return {
    ...actual,
    useOptionalWorkspaceV3: () =>
      currentV3OverrideRef.current
        ? currentV3OverrideRef.current()
        : actual.useOptionalWorkspaceV3(),
  };
});

vi.mock("../src/lib/right-dock", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/lib/right-dock")>();
  return {
    ...actual,
    useOptionalRightDockActions: () =>
      currentRightDockOverrideRef.current
        ? currentRightDockOverrideRef.current()
        : actual.useOptionalRightDockActions(),
  };
});

describe("[layout-3plus1-t1-inbox-chat]", () => {
  beforeEach(() => {
    currentRightDockOverrideRef.current = null;
    currentV3OverrideRef.current = () => mockV3Ref.current;
  });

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
    create_group: false,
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

  const mockV3Ref: { current: Record<string, unknown> | null } = { current: null };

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
      currentStudioRef.current = makeStudio();
      mockV3Ref.current = null;
      currentV3OverrideRef.current = null;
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

      currentV3OverrideRef.current = () => mockV3Ref.current;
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
      expect(within(col2).queryByTestId("sidebar-collapse-button")).toBeNull();
      expect(within(col2).getByTestId("col2-inbox-group-needs-me")).toBeInTheDocument();
      // 推进中 group is removed; running jobs are strictly excluded from Inbox
      expect(within(col2).queryByTestId("col2-inbox-group-working")).toBeNull();
      expect(await within(col2).findByTestId("col2-inbox-group-updates")).toBeInTheDocument();
      // Zero empty groups: 0 alerts -> no empty group header rendered
      expect(within(col2).queryByTestId("col2-inbox-group-alerts")).toBeNull();

      // Duplicate scope toggle is removed; scope is driven strictly by v3.isAllProjectsScope
      expect(within(col2).queryByTestId("col2-inbox-scope-toggle")).toBeNull();
      expect(within(col2).queryByTestId("col2-inbox-item-org_proposal:prop-gs")).toBeNull();

      // Switch top-level scope to All Projects -> both projects visible
      currentV3OverrideRef.current = () => mockV3Ref.current;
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
      currentV3OverrideRef.current = () => mockV3Ref.current;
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

    it("ChatCol2Panel hides empty groups, removes detached worker group, nests workers under parent/supervisor bots, and opens live worker in 1 click", async () => {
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
      const kiroRunningJob = {
        id: "job-live-kiro",
        projectId: PROJECT_A.id,
        taskTitle: "优化泡泡连消粒子合批",
        roleLabel: "程序",
        ownerMemberId: KIRO.memberId,
        status: "running",
        liveActivity: {
          phase: "tool_running",
          currentToolTitle: "edit ParticleBatch.cs",
        },
        createdAt: Date.now() - 120_000,
        updatedAt: Date.now() - 60_000,
        finishedAt: null,
      } as unknown as WorkerJob;
      const kiroDoneJob = {
        id: "job-done-kiro",
        projectId: PROJECT_A.id,
        taskTitle: "对象池回归测试",
        roleLabel: "程序",
        ownerMemberId: KIRO.memberId,
        status: "done",
        createdAt: Date.now() - 30 * 60_000,
        updatedAt: Date.now() - 19 * 60_000,
        finishedAt: Date.now() - 19 * 60_000,
      } as unknown as WorkerJob;
      const orphanDoneJob = {
        id: "job-orphan-sup",
        projectId: PROJECT_A.id,
        taskTitle: "历史孤立任务修复",
        roleLabel: "程序",
        ownerMemberId: null,
        status: "done",
        createdAt: Date.now() - 10 * 60_000,
        updatedAt: Date.now() - 2 * 60_000,
        finishedAt: Date.now() - 2 * 60_000,
      } as unknown as WorkerJob;

      vi.spyOn(api, "listProjectOrgMembers").mockResolvedValue({
        members: [DIRECTOR, KIRO],
        orgSettings: { orgMode: "team", autoCreateItemForL1Tickets: false },
        effectivePermissions: PERMS,
      });
      const listThreadsSpy = vi.spyOn(threadsApi, "listThreads").mockResolvedValue([dmThread]);
      vi.spyOn(api, "getProjectDispatch").mockResolvedValue({
        thread: { projectId: PROJECT_A.id, status: "working" } as never,
        messages: [],
        jobs: [kiroDoneJob, kiroRunningJob, orphanDoneJob],
        skills: [],
      });

      currentStudioRef.current = makeStudio({
        activeTab: "chat",
        projectViewMode: "comm",
        liveWorkerActivityByTicketId: {
          "job-live-kiro": {
            projectId: PROJECT_A.id,
            ticketId: "job-live-kiro",
            activity: {
              phase: "tool_running",
              currentToolTitle: "run unity batch test",
              lastEventAt: Date.now() - 20_000,
              phaseStartedAt: Date.now() - 20_000,
              toolCallCount: 1,
              consecutiveFailureStreak: 0,
            },
            latestSnippet: "run unity batch test",
            updatedAt: Date.now() - 20_000,
          },
        },
      });

      const { rerender } = render(
        <StudioContext.Provider value={(currentStudioRef.current as StudioContextValue)}>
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

      // 1. 0 groups -> NO empty group heading/copy, NO detached worker section, NO empty humans section
      expect(await screen.findByTestId("col2-chat-group-bots")).toBeInTheDocument();
      expect(screen.queryByTestId("col2-chat-group-channels")).toBeNull();
      expect(screen.queryByText(/暂无群聊/)).toBeNull();
      expect(screen.queryByTestId("col2-chat-group-workers")).toBeNull();
      expect(screen.queryByTestId("col2-chat-group-humans")).toBeNull();

      // Header [+] menu offers both 添加成员 & 新建群聊
      fireEvent.click(screen.getByTestId("col2-chat-add-menu-trigger"));
      expect(await screen.findByTestId("col2-chat-add-member")).toHaveTextContent("添加成员");
      expect(screen.getByTestId("v1-sessions-create-group")).toHaveTextContent("新建群聊");
      fireEvent.keyDown(document, { key: "Escape" });

      // 2. Running ring on Kiro's avatar + dot-only unread (no numeric badge)
      expect(await screen.findByTestId(`bot-running-ring-${KIRO.memberId}`)).toBeInTheDocument();
      expect(await screen.findByTestId("comm-member-unread-dot-m-kiro")).toBeInTheDocument();
      expect(screen.queryByTestId("comm-member-unread-m-kiro")).toBeNull();

      // 3. Kiro auto-expands (has running child worker): shows 主聊天 + DM session + running worker pinned above done worker
      const kiroChildren = await screen.findByTestId(`comm-member-sessions-${KIRO.memberId}`);
      expect(within(kiroChildren).getByTestId(`col2-chat-bot-main-${KIRO.memberId}`)).toHaveTextContent("主聊天");
      expect(within(kiroChildren).getByTestId("comm-session-row-dm-kiro-1")).toBeInTheDocument();
      expect(within(kiroChildren).getByTestId("comm-session-unread-dot-dm-kiro-1")).toBeInTheDocument();
      const kiroWorkerIds = within(kiroChildren)
        .getAllByTestId(/^col2-chat-worker-job-/)
        .map((el) => el.getAttribute("data-testid"));
      expect(kiroWorkerIds).toEqual([
        "col2-chat-worker-job-live-kiro",
        "col2-chat-worker-job-done-kiro",
      ]);
      expect(within(kiroChildren).getByTestId("col2-chat-worker-spinner-job-live-kiro")).toBeInTheDocument();
      expect(within(kiroChildren).getByTestId("col2-chat-worker-time-job-done-kiro")).toHaveTextContent("19分钟");

      // 4. Orphaned worker falls back under Supervisor Bot (Nova)
      const supChildren = await screen.findByTestId("col2-chat-supervisor-children");
      expect(within(supChildren).getByTestId(`col2-chat-bot-main-${DIRECTOR.memberId}`)).toHaveTextContent("主聊天");
      expect(within(supChildren).getByTestId("col2-chat-worker-job-orphan-sup")).toHaveAttribute(
        "data-parent-bot-id",
        DIRECTOR.memberId,
      );
      expect(within(supChildren).getByTestId("col2-chat-worker-time-job-orphan-sup")).toHaveTextContent("2分钟");

      // 5. Pin/Mute via context menu persists to localStorage
      fireEvent.click(screen.getByTestId("comm-member-more-m-kiro"));
      fireEvent.click(await screen.findByTestId("member-menu-pin"));
      await waitFor(() => {
        expect(readCommPrefs(PROJECT_A.id)["m-kiro"]?.pinned).toBe(true);
      });

      // 6. Direct 1-click entry to child Worker live session
      fireEvent.click(within(kiroChildren).getByTestId("col2-chat-worker-job-live-kiro"));
      expect(mockOpenWorkerLiveSession).toHaveBeenCalledWith("job-live-kiro", {
        projectId: PROJECT_A.id,
        returnView: "comm",
        replace: false,
        target: "center",
      });

      // 7. Once a group thread exists, 群聊 section appears automatically with dot-only unread
      listThreadsSpy.mockResolvedValue([grpThread, dmThread]);
      currentStudioRef.current = makeStudio({
        activeTab: "chat",
        projectViewMode: "comm",
        orgMessagesVersionByProject: { [PROJECT_A.id]: 1 },
      });
      rerender(
        <StudioContext.Provider value={(currentStudioRef.current as StudioContextValue)}>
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
      expect(await screen.findByTestId("col2-chat-group-channels")).toBeInTheDocument();
      expect(await screen.findByTestId("col2-chat-group-unread-dot-grp-1")).toBeInTheDocument();
    });

    it("ChatCol2Panel removes member group headings, enlarges avatars to 40px with bot identity badges, and reveals expand chevron on the right on hover", async () => {
      const idleArt: ProjectOrgMember = {
        ...KIRO,
        id: "pm-art",
        memberId: "m-art",
        slug: "art",
        displayName: "陈美术",
        title: "主美",
        avatar: { presetId: "b04", tone: "sand" },
      };
      const humanLin: ProjectOrgMember = {
        ...KIRO,
        id: "pm-lin",
        memberId: "m-lin",
        kind: "human",
        slug: "lin",
        displayName: "林策",
        title: "协作成员",
        avatar: { presetId: "h03", tone: "slate" },
      };
      const dmThread: OrgThreadV3 = {
        id: "dm-kiro-polish",
        projectId: PROJECT_A.id,
        kind: "dm",
        title: "粒子优化会话",
        activeTurnStatus: "completed",
        unreadCount: 0,
        lastMessagePreview: "已完成合批",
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
        id: "grp-polish",
        projectId: PROJECT_A.id,
        kind: "channel",
        title: "核心战斗频道",
        unreadCount: 1,
        lastMessagePreview: "今晚评审",
        ownerMemberId: null,
        workItemId: null,
        isPrivate: false,
        participants: ["m-owner", KIRO.memberId, humanLin.memberId],
        version: 1,
        createdByMemberId: "m-owner",
        createdAt: NOW,
        updatedAt: NOW,
      };
      const runningJob = {
        id: "job-kiro-run-polish",
        projectId: PROJECT_A.id,
        taskTitle: "粒子合批压测",
        roleLabel: "程序",
        ownerMemberId: KIRO.memberId,
        status: "running",
        createdAt: Date.now() - 60_000,
        updatedAt: Date.now() - 10_000,
        finishedAt: null,
      } as unknown as WorkerJob;

      vi.spyOn(api, "listProjectOrgMembers").mockResolvedValue({
        members: [DIRECTOR, KIRO, idleArt, humanLin],
        orgSettings: { orgMode: "team", autoCreateItemForL1Tickets: false },
        effectivePermissions: PERMS,
      });
      vi.spyOn(threadsApi, "listThreads").mockResolvedValue([grpThread, dmThread]);
      vi.spyOn(api, "getProjectDispatch").mockResolvedValue({
        thread: { projectId: PROJECT_A.id, status: "working" } as never,
        messages: [],
        jobs: [runningJob],
        skills: [],
      });

      currentStudioRef.current = makeStudio({
        activeTab: "chat",
        projectViewMode: "comm",
      });

      render(
        <StudioContext.Provider value={(currentStudioRef.current as StudioContextValue)}>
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

      const panel = await screen.findByTestId("col2-chat-panel");
      expect(await screen.findByTestId("col2-chat-group-bots")).toBeInTheDocument();
      expect(await screen.findByTestId("col2-chat-group-humans")).toBeInTheDocument();
      expect(await screen.findByTestId("col2-chat-group-channels")).toBeInTheDocument();

      // No category group headings rendered inside Chat Col 2
      expect(panel.querySelectorAll(".gs-v5-master-group-head")).toHaveLength(0);
      expect(within(panel).queryByText("机器人")).toBeNull();
      expect(within(panel).queryByText("协作成员")).toBeNull();
      expect(within(panel).queryByText("群聊")).toBeNull();

      // Enlarged 40px circular avatars on bot & human rows
      const kiroRow = await screen.findByTestId(`comm-member-row-${KIRO.memberId}`);
      const kiroAvatar = kiroRow.querySelector('[data-avatar-kind="bot"]') as HTMLElement;
      expect(kiroAvatar).not.toBeNull();
      expect(kiroAvatar.className).toContain("h-[40px]");
      expect(kiroAvatar.className).toContain("w-[40px]");
      expect(kiroAvatar.className).toContain("rounded-full");
      expect(kiroAvatar).toHaveAttribute("data-avatar-shape", "circle");
      expect(kiroAvatar.querySelector("img")).not.toBeNull();
      expect(kiroAvatar.querySelector('rect[data-avatar-frame]')).toBeNull();

      const linRow = await screen.findByTestId(`comm-member-row-${humanLin.memberId}`);
      const linAvatar = linRow.querySelector('[data-avatar-kind="human"]') as HTMLElement;
      expect(linAvatar).not.toBeNull();
      expect(linAvatar.className).toContain("h-[40px]");
      expect(linAvatar.className).toContain("w-[40px]");
      expect(linAvatar.className).toContain("rounded-full");
      expect(linAvatar).toHaveAttribute("data-avatar-shape", "circle");
      expect(linAvatar.querySelector("img")).not.toBeNull();
      expect(linAvatar.querySelector('rect[data-avatar-frame]')).toBeNull();

      // Bottom-left bot identity badge + bottom-right running ring on running bot; absent on human
      const kiroBadge = within(kiroRow).getByTestId(`bot-identity-badge-${KIRO.memberId}`);
      expect(kiroBadge.querySelector('svg[data-studio-icon="bot"]')).not.toBeNull();
      expect(within(kiroRow).getByTestId(`bot-running-ring-${KIRO.memberId}`)).toBeInTheDocument();
      expect(linRow.querySelector('[data-avatar-identity-badge="bot"]')).toBeNull();

      // Expand button sits AFTER avatar in DOM order, hidden at rest, revealed on hover/focus-within
      const kiroExpandBtn = within(kiroRow).getByTestId(`comm-member-expand-${KIRO.memberId}`);
      expect(Boolean(kiroAvatar.compareDocumentPosition(kiroExpandBtn) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
      expect(kiroExpandBtn.className).toContain("opacity-0");
      expect(kiroExpandBtn.className).toContain("pointer-events-none");
      expect(kiroExpandBtn.className).toContain("group-hover:opacity-100");
      expect(kiroExpandBtn.className).toContain("group-hover:pointer-events-auto");
      expect(kiroExpandBtn.className).not.toContain("group-focus-within");
      expect(kiroExpandBtn.className).toContain("focus-visible:opacity-100");
      expect(kiroExpandBtn.className).toContain("focus-visible:pointer-events-auto");
      expect(kiroExpandBtn).toHaveAttribute("aria-expanded", "true");
      expect(kiroExpandBtn.getAttribute("aria-label")).toContain("收起");

      // Supervisor expand button follows avatar & toggles cleanly
      const supRow = screen.getByTestId("v1-nav-supervisor");
      const supAvatar = supRow.querySelector('[data-avatar-kind="bot"]') as HTMLElement;
      const supExpandBtn = within(supRow).getByTestId("col2-chat-supervisor-expand");
      expect(Boolean(supAvatar.compareDocumentPosition(supExpandBtn) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);

      // Idle peer bot (0 sessions, 0 workers) hides expand button
      expect(screen.queryByTestId(`comm-member-expand-${idleArt.memberId}`)).toBeNull();

      // Clicking expand toggles children cleanly and children container has zero left accent bar
      const kiroChildren = screen.getByTestId(`comm-member-sessions-${KIRO.memberId}`);
      expect(kiroChildren.className).not.toMatch(/\bborder-l-(?:[2-9]|\[)/);
      fireEvent.click(kiroExpandBtn);
      await waitFor(() => {
        expect(screen.queryByTestId(`comm-member-sessions-${KIRO.memberId}`)).toBeNull();
      });
      expect(kiroExpandBtn).toHaveAttribute("aria-expanded", "false");
      expect(kiroExpandBtn.getAttribute("aria-label")).toContain("展开");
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
      expect(screen.queryByTestId("member-chat-open-profile-btn")).toBeNull();
      expect(screen.getByTestId("member-chat-leading-profile-btn")).toBeInTheDocument();
      expect(screen.getByTestId("member-chat-title-trigger")).toBeInTheDocument();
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
});

describe("[multica-v2-inbox-supervisor]", () => {
  beforeEach(() => {
    currentStudioRef.current = mockStudioState;
    currentV3OverrideRef.current = () => mockV3State.current;
    currentRightDockOverrideRef.current = () => ({ openRightDockPane: mockOpenRightDockPane });
  });

  const mockOpenRightDockPane = vi.fn();

  const mockRefreshRuntimeAndDispatch = vi.fn(async () => undefined);

  const mockRefreshInbox = vi.fn(async () => undefined);

  const mockBumpWorkItemsVersion = vi.fn();

  const mockMarkDecisionResolved = vi.fn();

  const mockOpenProjectView = vi.fn();

  const mockOpenTaskInspector = vi.fn();

  const mockV3RefreshOverview = vi.fn(async () => undefined);

  const mockV3RefreshOrgInbox = vi.fn(async () => undefined);

  const mockStudioState: Record<string, unknown> = {};

  const mockV3State: { current: Record<string, unknown> | null } = { current: null };

  const NOW = 1_766_500_000_000;

  const PERMS: OrgProjectPermissionsMap = {
    message: true,
    edit_items: true,
    claim: true,
    plan_schedule: true,
    manage_timeline: true,
    assign: true,
    dispatch: true,
    approve_merge: true,
    approve_gate: true,
    manage_org: true,
    edit_charter: true,
    memory_review: true,
    memory_admin: true,
    budget: true,
    template_manage: true,
    template_use: true,
    create_group: true,
  };

  const DIRECTOR: ProjectOrgMember = {
    id: "pm-dir",
    projectId: "p-star",
    memberId: "m-dir",
    kind: "bot",
    slug: "director-star",
    displayName: "林总监",
    userId: null,
    orgRole: "director",
    title: "项目总管",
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

  const SAMPLE_DIGEST: DirectorDailyDigest = {
    projectId: "p-star",
    dateKey: "2026-12-25",
    generatedAt: NOW,
    windowHours: 24,
    directorMemberId: "m-dir",
    directorName: "林总监",
    needsYou: [{ itemId: "wi-1", number: 1, title: "二阶段时停确认", status: "needs_you" }],
    completed: [{ itemId: "wi-2", number: 2, title: "对象池零 GC", status: "done" }],
    risksAndBlocked: [{ itemId: "wi-3", number: 3, title: "移动端安全区", status: "blocked", note: "等拍板" }],
    inProgressCount: 2,
    slowestInProgress: null,
    budgetSummary: { dailyBudgetUsd: 20, ticketsDispatchedInWindow: 4 },
    markdownSummary: "",
  };

  function resetMocks(overrides: Record<string, unknown> = {}) {
    Object.keys(mockStudioState).forEach((k) => delete mockStudioState[k]);
    Object.assign(mockStudioState, {
      projects: [
        { id: "p-star", name: "星际幸存者", slug: "star", engineType: "unity", status: "active" },
        { id: "p-rogue", name: "像素地牢", slug: "rogue", engineType: "godot", status: "active" },
      ],
      selectedProjectId: "p-star",
      projectViewMode: "comm",
      dispatchOverview: { projects: [], pendingDecisions: [], pendingEvolutions: [] },
      inbox: { blockers: [], gates: [] },
      orgInboxVersion: 0,
      globalBoardVersion: 0,
      bumpWorkItemsVersion: mockBumpWorkItemsVersion,
      markDecisionResolved: mockMarkDecisionResolved,
      refreshRuntimeAndDispatch: mockRefreshRuntimeAndDispatch,
      refreshInbox: mockRefreshInbox,
      openProjectView: mockOpenProjectView,
      openTaskInspector: mockOpenTaskInspector,
      ...overrides,
    });
    mockV3State.current = null;
  }

  describe("Track A (Phase 2): notifications dedupe, Turn-Based inbox, slim supervisor & GlobalQueue guard", () => {
    beforeEach(() => {
      vi.clearAllMocks();
      resetSnoozedInboxIdsForTests();
      resetInboxCategoryFilterForTests();
      resetMocks();
    });

    afterEach(() => {
      cleanup();
      vi.useRealTimers();
      vi.restoreAllMocks();
    });

    it("deduplicates notifications across needsYouItems and orgInbox without double prefixes", () => {
      expect(normalizeNeedsYouNotifId("needs-you-needs-you-work_item:w1")).toBe(
        "needs-you-work_item:w1",
      );

      const queue = buildNeedsYouQueue({
        workItems: [{ id: "work_item:wi-1", projectId: "p-star", title: "工单重复前缀测试", createdAt: NOW }],
        dispatchInbox: [{ messageId: "dispatch:dm-1", projectId: "p-star", title: "调度决策", createdAt: NOW - 10 }],
        orgInbox: {
          needsYouItems: [{ id: "wi-1", projectId: "p-star", title: "工单重复前缀测试", createdAt: NOW }],
          deliveries: [
            {
              delivery: { id: "del-1", messageId: "msg-1", projectId: "p-star", version: 1 },
              message: { id: "msg-1", subject: "确认视觉", bodyMd: "请评审", createdAt: NOW - 20 },
            },
            {
              delivery: { id: "del-1", messageId: "msg-1", projectId: "p-star", version: 1 },
              message: { id: "msg-1", subject: "确认视觉重复", bodyMd: "请评审", createdAt: NOW - 20 },
            },
          ],
          pendingMemberProposals: [
            { id: "org_proposal:prop-1", projectId: "p-star", displayName: "QA 盲审", createdAt: NOW - 30 },
          ],
        },
        evolution: [{ id: "evolution:ev-1", projectId: "p-star", title: "自进化提案", createdAt: NOW - 40 }],
        gates: [{ id: "gate:g-1", projectId: "p-star", taskTitle: "发布门禁", createdAt: NOW - 50 }],
        blockers: [{ id: "blocker:b-1", projectId: "p-star", taskTitle: "构建阻塞", createdAt: NOW - 60 }],
      });

      expect(queue).toHaveLength(7);
      expect(queue.map((i) => i.id)).toEqual([
        "work_item:wi-1",
        "dispatch:dm-1",
        "org_message:msg-1",
        "org_proposal:prop-1",
        "evolution:ev-1",
        "gate:g-1",
        "blocker:b-1",
      ]);

      const merged = mergeNotificationEntries({
        storeItems: [],
        readExternalIds: ["org-inbox-del-1"],
        needsYouItems: queue.map((q) => ({
          id: q.id === "org_message:msg-1" ? "needs-you-org_message:msg-1" : q.id,
          title: q.title,
          summary: q.summary,
          createdAt: q.createdAt,
          projectId: q.projectId,
          projectName: q.projectName,
        })),
        orgInbox: {
          deliveries: [
            {
              delivery: { id: "del-1", messageId: "msg-1", projectId: "p-star" },
              message: { id: "msg-1", subject: "确认视觉", bodyMd: "请评审", createdAt: NOW - 20 },
            },
          ],
          pendingMemberProposals: [
            { id: "prop-1", projectId: "p-star", displayName: "QA 盲审", createdAt: NOW - 30 },
          ],
        },
      });

      // Strictly 7 items — zero duplicates for org_message/org_proposal and zero double prefixes!
      expect(merged).toHaveLength(7);
      expect(merged.every((m) => !m.id.startsWith("needs-you-needs-you-"))).toBe(true);
      expect(merged.filter((m) => m.title.includes("确认视觉"))).toHaveLength(1);
      expect(merged.filter((m) => m.title.includes("QA 盲审"))).toHaveLength(1);
      expect(merged.find((m) => m.id === "needs-you-org_message:msg-1")?.read).toBe(false);
      // Legacy alias read check works when delivery id matches message id
      const mergedAlias = mergeNotificationEntries({
        storeItems: [],
        readExternalIds: ["org-inbox-msg-1"],
        needsYouItems: [{ id: "org_message:msg-1", title: "确认视觉", createdAt: NOW }],
      });
      expect(mergedAlias[0]?.read).toBe(true);
    });

    it("classifies all 7 NeedsYouSource items, running jobs, reports/digests, snoozed & blocked items and filters by scope", () => {
      const noopRespond = vi.fn();
      const mk = (source: NeedsYouItem["source"], id: string, projectId: string): NeedsYouItem => ({
        id,
        source,
        projectId,
        projectName: projectId === "p-star" ? "星际幸存者" : "像素地牢",
        title: `${source} ${id}`,
        summary: "摘要",
        options: [{ label: "通过", value: "ok", tone: "primary" }],
        createdAt: NOW,
        respond: noopRespond,
      });

      const digestMsg: OrgInboxMessageItem = {
        delivery: {
          id: "del-dig",
          projectId: "p-star",
          threadId: "th-1",
          messageId: "msg-dig",
          recipientMemberId: "m-owner",
          recipientUserId: "u-admin",
          reason: "digest",
          wakeRequested: false,
          status: "unread",
          heldReason: null,
          readAt: null,
          actedAt: null,
          version: 1,
          createdAt: NOW,
          updatedAt: NOW,
        },
        message: {
          id: "msg-dig",
          projectId: "p-star",
          threadId: "th-1",
          msgType: "report",
          authorMemberId: "m-dir",
          authorUserId: null,
          authorDisplayName: "项目总管",
          replyToMessageId: null,
          workItemId: null,
          subject: "星际幸存者每日简报",
          bodyMd: "完成 2 项",
          payload: {},
          hopCount: 0,
          idempotencyKey: null,
          version: 1,
          createdAt: NOW,
        },
        threadTitle: "主管汇报",
        threadKind: "home",
        projectName: "星际幸存者",
      };

      const waitingWi = {
        id: "wi-wait",
        projectId: "p-rogue",
        number: 204,
        title: "商店价格曲线配表",
        status: "waiting",
        priority: "p2",
        descriptionMd: "等待宝箱保底确认",
        createdAt: NOW,
        updatedAt: NOW,
      } as unknown as WorkItem;

      const sections = buildTurnBasedInbox({
        needsYouItems: [
          mk("work_item", "work_item:wi-1", "p-star"),
          mk("dispatch_decision", "dispatch:dm-1", "p-star"),
          mk("org_message", "org_message:om-1", "p-star"),
          mk("org_proposal", "org_proposal:op-1", "p-rogue"),
          mk("evolution", "evolution:ev-1", "p-star"),
          mk("gate", "gate:gt-1", "p-rogue"),
          mk("blocker", "blocker:bl-1", "p-star"),
        ],
        runningJobs: [
          {
            id: "job-1",
            projectId: "p-star",
            projectName: "星际幸存者",
            title: "对象池压测",
            roleLabel: "主程",
            status: "running",
            liveToolTitle: "运行 Unity 压测",
            updatedAt: NOW,
          },
          {
            id: "job-done",
            projectId: "p-star",
            title: "已完成任务不应进推进中",
            status: "done",
            updatedAt: NOW,
          },
          {
            id: "wi-planned-queued",
            projectId: "p-star",
            title: "已规划工单不应进推进中",
            entryKind: "work_item",
            workItemId: "wi-planned-queued",
            status: "queued",
            updatedAt: NOW,
          },
          {
            id: "wi-1",
            projectId: "p-star",
            title: "已在轮到你中的工单不应重复进推进中",
            entryKind: "work_item",
            workItemId: "wi-1",
            status: "running",
            updatedAt: NOW,
          },
          {
            id: "wi-blocked-board",
            projectId: "p-rogue",
            title: "阻塞工单应路由至稍后",
            entryKind: "work_item",
            workItemId: "wi-blocked-board",
            workItemNumber: 214,
            status: "needs_input",
            blockedReason: "等待发行方提供签名证书",
            updatedAt: NOW,
          },
        ],
        assignedToMeItems: [waitingWi],
        recentReports: [
          {
            taskId: "rep-1",
            projectId: "p-star",
            projectName: "星际幸存者",
            title: "溶解 Shader 报告",
            roleLabel: "美术",
            executiveSummary: "0 过曝像素",
            changedFiles: ["Assets/Shaders/Dissolve.shader"],
            previewUrl: "http://127.0.0.1:3959/preview/p-star",
            updatedAt: NOW,
          },
        ],
        directorDigests: [digestMsg],
        snoozedIds: ["gate:gt-1"],
      });

      const counts = countTurnBasedInbox(sections);
      expect(counts).toEqual({
        needsMe: 5,
        updates: 3,
        alerts: 4,
        total: 12,
      });
      expect(sections.updates.some((u) => u.id === "task_done:job-done")).toBe(true);
      expect(sections.alerts.some((entry) => entry.id === "gate:gt-1" && entry.isSnoozed)).toBe(true);
      expect(
        sections.alerts.some(
          (entry) =>
            entry.id === "waiting_wi:wi-blocked-board" &&
            entry.summary === "等待发行方提供签名证书",
        ),
      ).toBe(true);
      expect(
        sections.alerts.some((entry) => entry.id === "blocker:bl-1"),
      ).toBe(true);
      const reportUpdate = sections.updates.find((u) => u.sourceKind === "recent_report");
      expect(reportUpdate?.diffTarget?.kind).toBe("file_diff");
      expect(reportUpdate?.previewTarget?.kind).toBe("game_preview");

      const scoped = filterTurnBasedInboxByScope(sections, "current_project", "p-star");
      const scopedCounts = countTurnBasedInbox(scoped);
      expect(scopedCounts).toEqual({
        needsMe: 4,
        updates: 3,
        alerts: 1,
        total: 8,
      });
    });

    it("supports scope toggle, 2.5s undo toast (cancel & commit), snooze/restore, and RightDock context opens", async () => {
      const respondA = vi.fn().mockResolvedValue(undefined);
      const respondB = vi.fn().mockResolvedValue(undefined);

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
        unreadMentions: 0,
        unreadMessages: 0,
      });
      vi.spyOn(api, "getGlobalDispatchBoard").mockResolvedValue({
        tasks: [
          {
            id: "job-live-1",
            projectId: "p-star",
            projectName: "星际幸存者",
            projectSlug: "star",
            title: "压测对象池",
            roleLabel: "主程",
            status: "running",
            originScope: "project",
            agentId: "claude",
            modelId: null,
            hasReport: false,
            isStale: false,
            liveToolTitle: "GC.Alloc 采样",
            createdAt: NOW,
            updatedAt: NOW,
          },
        ],
        recentReports: [
          {
            taskId: "rep-live-1",
            projectId: "p-star",
            projectName: "星际幸存者",
            projectSlug: "star",
            title: "对象池零 GC 报告",
            roleLabel: "主程",
            status: "done",
            source: "structured",
            executiveSummary: "0 B/frame",
            decisionsCount: 0,
            technicalChoicesCount: 0,
            completenessScore: 6,
            completenessTotal: 6,
            updatedAt: NOW,
            finishedAt: NOW,
          },
        ],
        projects: [],
        capacity: { used: 1, max: 4 },
        totals: {
          projectCount: 2,
          activeProjectCount: 1,
          runningCount: 1,
          queuedCount: 0,
          attentionCount: 0,
          doneTodayCount: 1,
          reportCount: 1,
        },
      } as never);

      mockV3State.current = {
        isAllProjectsScope: false,
        needsYouItems: [
          {
            id: "work_item:wi-star",
            source: "work_item",
            rawEntityId: "wi-star",
            projectId: "p-star",
            projectName: "星际幸存者",
            itemKey: "SS-104",
            title: "二阶段时停是否保留",
            summary: "低端机掉帧仅 2fps",
            options: [
              { label: "保留时停", value: "keep", tone: "primary" },
              { label: "取消时停", value: "drop", tone: "neutral" },
            ],
            createdAt: NOW,
            respond: respondA,
          },
          {
            id: "org_proposal:prop-rogue",
            source: "org_proposal",
            rawEntityId: "prop-rogue",
            projectId: "p-rogue",
            projectName: "像素地牢",
            title: "新增成员：关卡策划",
            summary: "负责 BSP 房间平衡",
            options: [{ label: "批准创建", value: "approved", tone: "primary" }],
            createdAt: NOW - 10,
            respond: respondB,
          },
        ] as NeedsYouItem[],
        refreshOverview: mockV3RefreshOverview,
        refreshOrgInbox: mockV3RefreshOrgInbox,
      };

      const { rerender } = render(<TurnBasedInboxView undoWindowMs={INBOX_UNDO_WINDOW_MS} />);

      // No duplicate scope switch inside Inbox filter menu; driven strictly by v3.isAllProjectsScope
      expect(screen.queryByTestId("inbox-scope-count")).toBeNull();
      expect(screen.getByTestId("inbox-count-needs-me")).toHaveTextContent("1");
      expect(screen.queryByTestId("inbox-item-org_proposal:prop-rogue")).toBeNull();
      fireEvent.click(screen.getByTestId("inbox-filter-trigger"));
      expect(screen.queryByTestId("inbox-scope-all")).toBeNull();
      expect(screen.queryByTestId("inbox-scope-current")).toBeNull();
      // Single category menu filters deliveries cleanly
      fireEvent.click(await screen.findByTestId("inbox-category-deliveries"));
      expect(screen.queryByTestId("inbox-section-needs-me")).toBeNull();
      expect(screen.getByTestId("inbox-section-updates")).toBeInTheDocument();
      fireEvent.click(screen.getByTestId("inbox-filter-trigger"));
      fireEvent.click(await screen.findByTestId("inbox-category-all"));
      expect(screen.getByTestId("inbox-section-needs-me")).toBeInTheDocument();

      // Flip top-level scope to All Projects -> both items show
      mockV3State.current = {
        ...mockV3State.current,
        isAllProjectsScope: true,
      };
      rerender(<TurnBasedInboxView undoWindowMs={INBOX_UNDO_WINDOW_MS} />);
      expect(screen.getByTestId("inbox-count-needs-me")).toHaveTextContent("2");

      // Clicking title / report row opens inline Col 3 full context / report (NOT jumping straight to RightDock)
      expect(screen.queryByTestId("inbox-item-running_job:job-live-1")).toBeNull();
      expect(screen.queryByTestId("inbox-section-working")).toBeNull();
      expect(screen.queryByTestId("inbox-section-alerts")).toBeNull();

      fireEvent.click(screen.getByTestId("inbox-open-context-work_item:wi-star"));
      expect(await screen.findByTestId("inbox-detail-canvas")).toHaveAttribute(
        "data-selected-item-id",
        "work_item:wi-star",
      );
      fireEvent.click(screen.getByTestId("inbox-detail-back-btn"));

      fireEvent.click(await screen.findByTestId("inbox-open-update-report:rep-live-1"));
      expect(await screen.findByTestId("inbox-detail-canvas")).toHaveAttribute(
        "data-selected-item-id",
        "report:rep-live-1",
      );
      fireEvent.click(screen.getByTestId("inbox-detail-back-btn"));

      // Snooze & 1-click restore (moves into alerts section while snoozed, hides section when empty again)
      fireEvent.click(screen.getByTestId("inbox-snooze-org_proposal:prop-rogue"));
      expect(screen.getByTestId("inbox-count-needs-me")).toHaveTextContent("1");
      expect(screen.getByTestId("inbox-count-alerts")).toHaveTextContent("1");
      fireEvent.click(screen.getByTestId("inbox-restore-org_proposal:prop-rogue"));
      expect(screen.getByTestId("inbox-count-needs-me")).toHaveTextContent("2");
      expect(screen.queryByTestId("inbox-section-alerts")).toBeNull();

      // Action -> Undo within 2.5s cancels backend call & restores item
      vi.useFakeTimers();
      fireEvent.click(screen.getByTestId("inbox-action-primary-work_item:wi-star"));
      expect(screen.getByTestId("inbox-undo-toast")).toBeInTheDocument();
      expect(screen.queryByTestId("inbox-item-work_item:wi-star")).toBeNull();
      fireEvent.click(screen.getByTestId("inbox-undo-button"));
      expect(screen.getByTestId("inbox-item-work_item:wi-star")).toBeInTheDocument();
      act(() => {
        vi.advanceTimersByTime(INBOX_UNDO_WINDOW_MS + 100);
      });
      expect(respondA).not.toHaveBeenCalled();

      // Action without undo commits after 2.5s
      fireEvent.click(screen.getByTestId("inbox-action-primary-work_item:wi-star"));
      act(() => {
        vi.advanceTimersByTime(INBOX_UNDO_WINDOW_MS + 100);
      });
      expect(respondA).toHaveBeenCalledWith("keep", undefined);
    });

    it("slims SupervisorReportView to a 1-line collapsible progress bar and syncs snoozed decisions", async () => {
      const respondMock = vi.fn().mockResolvedValue(undefined);
      mockV3State.current = {
        needsYouItems: [
          {
            id: "work_item:wi-1",
            source: "work_item",
            rawEntityId: "wi-1",
            projectId: "p-star",
            projectName: "星际幸存者",
            itemKey: "WI-1",
            title: "二阶段时停确认",
            summary: "保留或取消",
            options: [{ label: "保留", value: "keep", tone: "primary" }],
            createdAt: NOW,
            respond: respondMock,
          },
        ] as NeedsYouItem[],
      };

      const { container } = render(
        <SupervisorReportView
          projectId="p-star"
          directorMember={DIRECTOR}
          initialDigest={SAMPLE_DIGEST}
          todaySpendUsd={null}
          chatSlot={<div data-testid="mock-chat-slot">chat</div>}
        />,
      );

      // Zero legacy max-h-[46%] static wrapper & Item 128 Track 2 removes inline SupervisorBriefCard
      expect(container.querySelector(".max-h-\\[46\\%\\]")).toBeNull();
      expect(screen.queryByTestId("supervisor-brief-card")).toBeNull();

      // Standalone SupervisorBriefCard keeps deterministic KPIs without fake USD
      const briefStandalone = render(
        <SupervisorBriefCard
          projectId="p-star"
          directorMember={DIRECTOR}
          initialDigest={SAMPLE_DIGEST}
          todaySpendUsd={null}
          defaultCollapsed
        />,
      );
      const toggle = within(briefStandalone.container).getByTestId("supervisor-brief-toggle");
      expect(toggle).toHaveAttribute("aria-expanded", "false");
      expect(within(briefStandalone.container).queryByTestId("supervisor-digest-deliver-btn")).toBeNull();

      // Expand reveals deterministic KPIs without fake USD
      fireEvent.click(toggle);
      expect(toggle).toHaveAttribute("aria-expanded", "true");
      const deliverBtn = within(briefStandalone.container).getByTestId("supervisor-digest-deliver-btn");
      expect(deliverBtn).toBeInTheDocument();
      expect(deliverBtn).toHaveAttribute("data-variant", "ghost");
      expect(within(briefStandalone.container).getByTestId("supervisor-brief-card").textContent).toContain("4 张");
      expect(within(briefStandalone.container).getByTestId("supervisor-brief-card").textContent).not.toContain("$6.40");

      // R5: header removes 简报详情 / 成员档案 buttons; avatar & brief card still open RightDock
      expect(screen.queryByTestId("supervisor-open-overview-dock")).toBeNull();
      expect(screen.queryByTestId("supervisor-open-director-profile")).toBeNull();
      fireEvent.click(screen.getByTestId("supervisor-leading-avatar-btn"));
      expect(mockOpenRightDockPane).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: "member_profile",
          payload: { projectId: "p-star", memberId: "m-dir", initialTab: "profile" },
        }),
      );

      // Bi-directional sync with inbox snooze/restore (collapsed by default to <=12% header budget)
      expect(within(briefStandalone.container).queryByTestId("supervisor-needs-you-queue")).toBeNull();
      const decisionsToggle = within(briefStandalone.container).getByTestId("supervisor-needs-you-toggle");
      expect(decisionsToggle.className).not.toContain("gs-v2-digest-decision-chip");
      expect(decisionsToggle).toHaveAttribute("aria-expanded", "false");
      fireEvent.click(decisionsToggle);
      expect(screen.getByTestId("supervisor-needs-you-item-work_item:wi-1")).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: /WI-1/ }));
      expect(mockOpenRightDockPane).toHaveBeenCalledWith(
        expect.objectContaining({ kind: "work_item" }),
      );
      act(() => {
        snoozeInboxItem("work_item:wi-1");
      });
      await waitFor(() => {
        expect(screen.queryByTestId("supervisor-needs-you-item-work_item:wi-1")).toBeNull();
      });
      act(() => {
        unsnoozeInboxItem("work_item:wi-1");
      });
      await waitFor(() => {
        expect(screen.getByTestId("supervisor-needs-you-item-work_item:wi-1")).toBeInTheDocument();
      });
    });

    it("guards GlobalQueueRightDockPane against null capacity and null capacity.max", async () => {
      const spy = vi.spyOn(api, "getGlobalDispatchBoard");
      spy.mockResolvedValueOnce({
        tasks: [],
        recentReports: [],
        projects: [],
        capacity: { used: 0, max: null },
        totals: {
          projectCount: 0,
          activeProjectCount: 0,
          runningCount: 0,
          queuedCount: 0,
          attentionCount: 0,
          doneTodayCount: 0,
          reportCount: 0,
        },
      } as never);

      const ctx = {
        tab: {
          id: "gq-1",
          kind: "global_queue",
          singletonKey: "global_queue",
          payload: {},
          openedAt: NOW,
        },
        payload: {},
        active: true,
        wide: false,
        isMobileViewport: false,
        openPane: vi.fn(),
        updateTab: vi.fn(),
        closeTab: vi.fn(),
        closeDock: vi.fn(),
        toggleWide: vi.fn(),
      };

      const { unmount } = render(<GlobalQueueRightDockPane {...ctx} />);
      await waitFor(() => {
        expect(within(screen.getByTestId("drawer-global-queue-panel")).getByText(/全工作室当前暂无运行或待处理工单/)).toBeInTheDocument();
      });
      unmount();

      spy.mockResolvedValueOnce({
        tasks: [],
        recentReports: [],
        projects: [],
        capacity: null,
      } as never);
      render(<GlobalQueueRightDockPane {...ctx} />);
      await waitFor(() => {
        expect(screen.getByTestId("drawer-global-queue-panel")).toBeInTheDocument();
      });
    });

    it("syncs pending-hidden and snoozed IDs to external badge counts immediately during 2.5s undo window", () => {
      const respondA = vi.fn().mockResolvedValue(undefined);
      const items: NeedsYouItem[] = [
        {
          id: "work_item:wi-sync-1",
          source: "work_item",
          rawEntityId: "wi-sync-1",
          projectId: "p-star",
          projectName: "星际幸存者",
          itemKey: "WI-1",
          title: "待同步决策一",
          summary: "测试 Undo 与角标同步",
          options: [{ label: "通过", value: "approve", tone: "primary" }],
          createdAt: NOW,
          respond: respondA,
        },
        {
          id: "work_item:wi-sync-2",
          source: "work_item",
          rawEntityId: "wi-sync-2",
          projectId: "p-star",
          projectName: "星际幸存者",
          itemKey: "WI-2",
          title: "待同步决策二",
          summary: "测试 Snooze 与角标同步",
          options: [{ label: "通过", value: "approve", tone: "primary" }],
          createdAt: NOW - 1000,
          respond: vi.fn().mockResolvedValue(undefined),
        },
      ];
      mockV3State.current = {
        needsYouItems: items,
        refreshOverview: mockV3RefreshOverview,
        refreshOrgInbox: mockV3RefreshOrgInbox,
      };

      function LiveBadgeMirror() {
        const snoozed = useSnoozedInboxIds();
        const pendingHidden = usePendingHiddenInboxIds();
        const suppressed = new Set([...snoozed, ...pendingHidden]);
        const count = items.reduce((acc, it) => acc + (suppressed.has(it.id) ? 0 : 1), 0);
        return <span data-testid="mirror-inbox-badge">{count}</span>;
      }

      vi.useFakeTimers();
      render(
        <>
          <LiveBadgeMirror />
          <TurnBasedInboxView undoWindowMs={2500} />
        </>,
      );

      expect(screen.getByTestId("mirror-inbox-badge")).toHaveTextContent("2");

      // Click Approve -> enters 2.5s undo window and immediately decrements badge
      fireEvent.click(screen.getByTestId("inbox-action-primary-work_item:wi-sync-1"));
      expect(screen.getByTestId("mirror-inbox-badge")).toHaveTextContent("1");
      expect(respondA).not.toHaveBeenCalled();

      // Undo restores badge immediately to 2
      fireEvent.click(screen.getByTestId("inbox-undo-button"));
      expect(screen.getByTestId("mirror-inbox-badge")).toHaveTextContent("2");

      // Snooze decrements badge immediately to 1
      fireEvent.click(screen.getByTestId("inbox-snooze-work_item:wi-sync-2"));
      expect(screen.getByTestId("mirror-inbox-badge")).toHaveTextContent("1");

      // Restore from waiting section brings badge back to 2 AND clears the active snooze undo toast (P1-04)
      expect(screen.getByTestId("inbox-undo-toast")).toBeInTheDocument();
      fireEvent.click(screen.getByTestId("inbox-restore-work_item:wi-sync-2"));
      expect(screen.getByTestId("mirror-inbox-badge")).toHaveTextContent("2");
      expect(screen.queryByTestId("inbox-undo-toast")).toBeNull();
    });

    it("excludes suppressed snoozed and pending-hidden IDs from buildProjectAttentionMap (P1-03)", () => {
      const items = [
        { id: "work_item:wi-a", projectId: "p-star", source: "work_item" as const },
        { id: "org_proposal:prop-b", projectId: "p-star", source: "org_proposal" as const },
        { id: "work_item:wi-c", projectId: "p-rogue", source: "work_item" as const },
      ];
      const base = buildProjectAttentionMap({
        projects: [{ id: "p-star" }, { id: "p-rogue" }],
        needsYouItems: items,
        overviewProjects: [
          { pulse: { projectId: "p-star", status: "idle" }, needsYouCount: 2 },
          { pulse: { projectId: "p-rogue", status: "idle" }, needsYouCount: 1 },
        ],
      });
      expect(base["p-star"]?.needsYouCount).toBe(2);
      expect(base["p-star"]?.signal).toBe("waiting_for_user");
      expect(base["p-rogue"]?.needsYouCount).toBe(1);

      const suppressed = buildProjectAttentionMap({
        projects: [{ id: "p-star" }, { id: "p-rogue" }],
        needsYouItems: items,
        suppressedIds: new Set(["work_item:wi-a", "org_proposal:prop-b"]),
        overviewProjects: [
          { pulse: { projectId: "p-star", status: "idle" }, needsYouCount: 2 },
          { pulse: { projectId: "p-rogue", status: "idle" }, needsYouCount: 1 },
        ],
      });
      expect(suppressed["p-star"]?.needsYouCount).toBe(0);
      expect(suppressed["p-star"]?.hasNeedsYou).toBe(false);
      expect(suppressed["p-star"]?.signal).toBe("idle");
      expect(suppressed["p-rogue"]?.needsYouCount).toBe(1);
      expect(suppressed["p-rogue"]?.signal).toBe("waiting_for_user");
    });

    it("sanitizes banned 项目总管 title and expands visual gate title-row selectors (P1-06)", async () => {
      const fs = await import("node:fs");
      const path = await import("node:path");
      const repoRoot = path.resolve(__dirname, "../../..");
      const chatSrc = fs.readFileSync(
        path.join(repoRoot, "apps/web/src/components/ProjectDispatcherChatView.tsx"),
        "utf8",
      );
      const { execFileSync } = await import("node:child_process");
      const { pathToFileURL } = await import("node:url");
      const seedUrl = pathToFileURL(path.join(repoRoot, "scripts/seed-ui-v3-demo.mjs")).href;
      const visualUrl = pathToFileURL(path.join(repoRoot, "scripts/verify-ui-v3-visual.mjs")).href;
      const probeCode = `
        import * as seedMod from ${JSON.stringify(seedUrl)};
        import * as visualGate from ${JSON.stringify(visualUrl)};
        const badAuditChecks = visualGate.evaluateAudit(
          {
            scrollWidth: 1440,
            docScrollWidth: 1440,
            innerWidth: 1440,
            innerHeight: 900,
            rightDockVisible: false,
            colors: [],
            tokens: {},
            bannedCopyHits: [],
            countChips: [],
            titleRowChips: ["h3:项目总管"],
          },
          { platform: "desktop" },
        );
        console.log(JSON.stringify({
          castTitles: Object.values(seedMod.DEMO_CAST).map((c) => c.title ?? ""),
          titleRowSelector: visualGate.TITLE_ROW_SELECTOR,
          titleRowBannedChips: visualGate.TITLE_ROW_BANNED_CHIPS,
          badTitleRowFailed: badAuditChecks.some(
            (c) => c.status === "FAIL" && String(c.detail ?? "").includes("项目总管"),
          ),
        }));
      `;
      const probe = JSON.parse(
        execFileSync(process.execPath, ["--input-type=module", "-e", probeCode], {
          encoding: "utf8",
        }),
      ) as {
        castTitles: string[];
        titleRowSelector: string;
        titleRowBannedChips: string[];
        badTitleRowFailed: boolean;
      };
      expect(chatSrc).toContain('.replaceAll("项目总管", "项目主管")');
      expect(probe.castTitles).toContain("项目主管");
      expect(probe.castTitles).not.toContain("项目总管");
      expect(probe.titleRowSelector).toContain("main h3");
      expect(probe.titleRowSelector).toContain(".gs-badge");
      expect(probe.titleRowBannedChips).toContain("项目总管");
      expect(probe.badTitleRowFailed).toBe(true);
    });
  });
});

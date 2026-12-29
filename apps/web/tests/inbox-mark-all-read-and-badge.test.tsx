import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  InboxReadState,
  OrgInboxMessageItem,
  Project,
  StudioGlobalBoardTaskItem,
  StudioGlobalTaskReportBrief,
  User,
  WorkItem,
} from "@gamestudio/protocol";
import { api } from "../src/lib/api";
import * as overviewApi from "../src/lib/api-v3/overview";
import { RightDockActionsContext } from "../src/lib/right-dock";
import {
  StudioAuthContext,
  StudioConnectionContext,
  StudioDataCachesContext,
  StudioNavigationContext,
  StudioThemeLayoutContext,
} from "../src/lib/stores/contexts";
import { StudioContext } from "../src/lib/store";
import { resetInboxCategoryFilterForTests } from "../src/components/v3/shell/Col2DomainHost";
import { PrimaryIconRail } from "../src/components/v3/shell/PrimaryIconRail";
import { MobileTabBar } from "../src/components/v3/mobile/MobileTabBar";
import { InboxCol2Panel } from "../src/components/v3/shell/col2/InboxCol2Panel";
import { TurnBasedInboxView } from "../src/components/v3/inbox/TurnBasedInboxView";
import {
  buildTurnBasedInbox,
  INBOX_UNDO_WINDOW_MS,
  resetSnoozedInboxIdsForTests,
} from "../src/lib/v3/inbox-sections";
import { resetInboxCol2StoreForTests } from "../src/lib/v3/inbox-col2-store";
import {
  useOptionalWorkspaceV3,
  WorkspaceV3Provider,
} from "../src/lib/v3/workspace-context";
import { ALL_PROJECTS_SCOPE_KEY } from "../src/lib/v3/workspace-state";
import { ToastProvider } from "../src/components/ui/Toast";
import { useMemo, useState } from "react";

const NOW = 1_767_200_000_000;

const TEST_USER: User = {
  id: "u-owner",
  username: "admin",
  displayName: "林川",
  role: "admin",
  permissions: ["view", "discuss", "task_manage", "review_approve", "governance_manage"],
  allProjects: true,
  projectAccess: [],
  isActive: true,
  mustChangePassword: false,
  createdAt: NOW,
  updatedAt: NOW,
};

const PROJECT_A: Project = {
  id: "p-alpha",
  name: "星际泡泡",
  slug: "alpha",
  description: "",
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

const PROJECT_B: Project = {
  id: "p-beta",
  name: "深渊棋局",
  slug: "beta",
  description: "",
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

function makeReport(
  taskId: string,
  project: Project,
  updatedAt: number,
  status = "done",
  title = `交付报告 ${taskId}`,
): StudioGlobalTaskReportBrief {
  return {
    taskId,
    projectId: project.id,
    projectName: project.name,
    projectSlug: project.slug,
    title,
    roleLabel: "程序",
    status,
    reportType: "engineering_feature",
    source: "structured",
    executiveSummary: "已完成并提交验证",
    decisionsCount: 0,
    technicalChoicesCount: 0,
    completenessScore: 3,
    completenessTotal: 3,
    updatedAt,
    finishedAt: updatedAt,
  };
}

function makeBoardTask(
  id: string,
  project: Project,
  status: StudioGlobalBoardTaskItem["status"],
  updatedAt: number,
  title = `任务 ${id}`,
  extra: Partial<StudioGlobalBoardTaskItem> = {},
): StudioGlobalBoardTaskItem {
  return {
    id,
    projectId: project.id,
    projectName: project.name,
    projectSlug: project.slug,
    title,
    roleLabel: "程序",
    taskType: "coding",
    status,
    ticketStatus: null,
    dependencyProgress: null,
    dependencyBlocked: null,
    originScope: "project",
    originGlobalMessageId: null,
    agentId: "claude",
    modelId: null,
    blockedReason: null,
    lastError: null,
    resultSummary: "完成",
    hasReport: false,
    reportSummary: null,
    isStale: false,
    staleReason: null,
    entryKind: "standalone_ticket",
    createdAt: updatedAt,
    updatedAt,
    finishedAt: status === "done" ? updatedAt : null,
    ...extra,
  };
}

function makeOrgMention(
  messageId: string,
  project: Project,
  createdAt: number,
): OrgInboxMessageItem {
  return {
    delivery: {
      id: `del-${messageId}`,
      projectId: project.id,
      threadId: `th-${project.id}`,
      messageId,
      recipientMemberId: "m-owner",
      recipientUserId: TEST_USER.id,
      reason: "mention",
      wakeRequested: false,
      status: "unread",
      heldReason: null,
      readAt: null,
      actedAt: null,
      version: 1,
      createdAt,
      updatedAt: createdAt,
    },
    message: {
      id: messageId,
      projectId: project.id,
      threadId: `th-${project.id}`,
      msgType: "chat",
      authorMemberId: "m-art",
      authorUserId: null,
      authorDisplayName: "凌汐",
      replyToMessageId: null,
      workItemId: null,
      subject: `协作提醒 ${messageId}`,
      bodyMd: "请确认最新设计稿",
      payload: {},
      hopCount: 0,
      idempotencyKey: null,
      version: 1,
      createdAt,
    },
    threadTitle: "研发群",
    threadKind: "channel",
    projectName: project.name,
  };
}

function makeRightDockActions() {
  return {
    rightDockTabs: [],
    rightDockOpen: false,
    activeRightDockTabId: null,
    openRightDockPane: vi.fn(),
    openRightDock: vi.fn(),
    closeRightDock: vi.fn(),
    toggleRightDock: vi.fn(),
    activateRightDockTab: vi.fn(),
    closeRightDockTab: vi.fn(),
  };
}

function MobileBadgeBridge() {
  const v3 = useOptionalWorkspaceV3();
  const count =
    (v3 as unknown as { scopedInboxBadgeCount?: number })?.scopedInboxBadgeCount ??
    v3?.needsYouCount ??
    0;
  return (
    <MobileTabBar
      activeTab="inbox"
      needsYouCount={count}
      onSelectTab={vi.fn()}
    />
  );
}

interface HarnessProps {
  initialProjectId?: string;
  projects?: Project[];
  dispatchDecisions?: Array<{
    messageId: string;
    projectId: string;
    projectName: string;
    scope: "project" | "global";
    title: string;
    question: string;
    options: Array<{ id: string; label: string }>;
    createdAt: number;
  }>;
  blockers?: Array<{
    id: string;
    taskId: string;
    projectId: string;
    projectName: string;
    taskTitle: string;
    title: string;
    detailMd: string;
    category: string;
    suggestedOptions: string[];
    createdAt: number;
  }>;
  showCol2?: boolean;
}

function RealInboxHarness({
  initialProjectId = PROJECT_A.id,
  projects = [PROJECT_A, PROJECT_B],
  dispatchDecisions = [],
  blockers = [],
  showCol2 = true,
}: HarnessProps) {
  const [selectedProjectId, setSelectedProjectId] = useState(initialProjectId);
  const [activeTab, setActiveTab] = useState("triage");
  const [projectViewMode, setProjectViewMode] = useState("board");
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [quotaPopoverOpen, setQuotaPopoverOpen] = useState(false);
  const [dismissedDefaultPwdNotice, setDismissedDefaultPwdNotice] = useState(true);

  const authValue = useMemo(
    () => ({
      authStatus: "authenticated" as const,
      user: TEST_USER,
      producerMemberId: "m-owner",
      can: () => true,
      logout: vi.fn(),
    }),
    [],
  );

  const connValue = useMemo(
    () => ({
      wsStatus: "connected" as const,
      serverRestartState: "idle" as const,
    }),
    [],
  );

  const themeLayoutValue = useMemo(
    () => ({
      theme: "light" as const,
      toggleTheme: vi.fn(),
      col1Mode: "rail" as const,
      toggleCol1Mode: vi.fn(),
      setCol1Expanded: vi.fn(),
    }),
    [],
  );

  const navValue = useMemo(
    () => ({
      activeTab,
      selectedProjectId,
      projectViewMode,
      settingsSection: "general",
      setActiveTab: (tab: string) => setActiveTab(tab),
      setSelectedProjectId: (pid: string) => setSelectedProjectId(pid),
      setProjectViewMode: (mode: string) => setProjectViewMode(mode),
      openProjectView: (pid: string, mode: string) => {
        setSelectedProjectId(pid);
        setProjectViewMode(mode);
        setActiveTab("chat");
      },
      openSettings: vi.fn(),
      setAccountModalOpen: vi.fn(),
      openCreateProjectModal: vi.fn(),
      setSelectedTaskReportId: vi.fn(),
      setSelectedCreativePlanId: vi.fn(),
    }),
    [activeTab, projectViewMode, selectedProjectId],
  );

  const dataValue = useMemo(
    () => ({
      projects,
      dispatchOverview: {
        projects: projects.map((p) => ({
          projectId: p.id,
          projectName: p.name,
          runningCount: 0,
          pendingDecisionCount: dispatchDecisions.filter((d) => d.projectId === p.id).length,
        })),
        pendingDecisions: dispatchDecisions,
        pendingEvolutions: [],
        pendingEvolutionCount: 0,
      },
      inbox: {
        blockers,
        gates: [],
      },
      loadingData: false,
      orgInboxVersion: 0,
      globalBoardVersion: 0,
      workItemsVersionByProject: {},
      refreshAll: vi.fn(async () => undefined),
      refreshRuntimeAndDispatch: vi.fn(async () => undefined),
      refreshInbox: vi.fn(async () => undefined),
      refreshChats: vi.fn(async () => undefined),
      bumpWorkItemsVersion: vi.fn(),
      markDecisionResolved: vi.fn(),
      isProjectSubviewUnread: () => false,
      markProjectSubviewSeen: vi.fn(),
      openTaskInspector: vi.fn(),
      openKnowledgeDoc: vi.fn(),
    }),
    [blockers, dispatchDecisions, projects],
  );

  const mergedStudio = useMemo(
    () => ({
      ...authValue,
      ...connValue,
      ...themeLayoutValue,
      ...navValue,
      ...dataValue,
    }),
    [authValue, connValue, dataValue, navValue, themeLayoutValue],
  );

  const activeProject =
    projects.find((p) => p.id === selectedProjectId) ?? projects[0] ?? null;

  return (
    <ToastProvider>
      <StudioContext.Provider value={mergedStudio as never}>
        <StudioAuthContext.Provider value={authValue as never}>
          <StudioConnectionContext.Provider value={connValue as never}>
            <StudioThemeLayoutContext.Provider value={themeLayoutValue as never}>
              <StudioNavigationContext.Provider value={navValue as never}>
                <StudioDataCachesContext.Provider value={dataValue as never}>
                  <RightDockActionsContext.Provider value={makeRightDockActions() as never}>
                    <WorkspaceV3Provider>
                      <div className="flex">
                        <PrimaryIconRail
                          onOpenCommandPalette={vi.fn()}
                          accountMenuOpen={accountMenuOpen}
                          setAccountMenuOpen={setAccountMenuOpen}
                          accountMenuRef={{ current: null }}
                          quotaPopoverOpen={quotaPopoverOpen}
                          setQuotaPopoverOpen={setQuotaPopoverOpen}
                          subscriptionUsage={null}
                          subscriptionUsageLoading={false}
                          subscriptionUsageError={null}
                          onRefreshSubscriptionUsage={vi.fn()}
                          roleLabel="Owner"
                          dismissedDefaultPwdNotice={dismissedDefaultPwdNotice}
                          setDismissedDefaultPwdNotice={setDismissedDefaultPwdNotice}
                          hasRuntimeDrift={false}
                          needsRepoRebuild={false}
                          needsServerRestart={false}
                          canSelfRebuild={false}
                          rebuildingBackendServer={false}
                          restartingBackendServer={false}
                          reloadingLatestWeb={false}
                          isNativeApp={false}
                          isLocalDesktopServer={false}
                          clientBundleStale={false}
                          serverWebBuildMismatch={false}
                          pendingMigrationsCount={0}
                          onSelfRebuildFromMenu={vi.fn()}
                          onRestartServerFromMenu={vi.fn()}
                          onReloadLatestWeb={vi.fn()}
                        />
                        {showCol2 ? (
                          <InboxCol2Panel
                            projectId={activeProject?.id ?? null}
                            project={activeProject}
                            onCollapse={vi.fn()}
                          />
                        ) : null}
                        <TurnBasedInboxView undoWindowMs={INBOX_UNDO_WINDOW_MS} />
                        <MobileBadgeBridge />
                      </div>
                    </WorkspaceV3Provider>
                  </RightDockActionsContext.Provider>
                </StudioDataCachesContext.Provider>
              </StudioNavigationContext.Provider>
            </StudioThemeLayoutContext.Provider>
          </StudioConnectionContext.Provider>
        </StudioAuthContext.Provider>
      </StudioContext.Provider>
    </ToastProvider>
  );
}

describe("Inbox mark-all-read & badge consistency (Item 101)", () => {
  beforeEach(() => {
    window.localStorage.clear();
    resetInboxCategoryFilterForTests();
    resetSnoozedInboxIdsForTests();
    resetInboxCol2StoreForTests();
    vi.spyOn(overviewApi, "fetchStudioOverview").mockResolvedValue({
      generatedAt: NOW,
      filter: "all",
      totals: {
        totalProjects: 2,
        activeProjects: 2,
        attentionProjects: 0,
        runningProjects: 0,
        runningAgents: 0,
        needsYou: 0,
        todaySpendUsd: null,
        budgetRemainingPct: null,
      },
      projects: [],
      needsYouWorkItems: [],
      needsYouBreakdown: {
        workItems: 0,
        dispatchDecisions: 0,
        memberProposals: 0,
        total: 0,
      },
      pendingDispatchDecisions: [],
    });
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("B1: unifies global board fetch limit at 100, persists mark-all-read watermark, and keeps badge at 0 after 2.5s commit and reload", async () => {
    window.localStorage.setItem(ALL_PROJECTS_SCOPE_KEY, "true");

    const reports: StudioGlobalTaskReportBrief[] = [];
    for (let i = 1; i <= 100; i += 1) {
      const proj = i % 2 === 0 ? PROJECT_A : PROJECT_B;
      reports.push(makeReport(`tkt-${i}`, proj, NOW - i * 1_000));
    }
    const boardTasks = [
      makeBoardTask("tkt-45", PROJECT_B, "done", NOW - 45_000, "已完成任务 45"),
    ];

    let serverReadState: InboxReadState = { watermarkByScope: {}, itemOverrides: {} };

    const boardSpy = vi.spyOn(api, "getGlobalDispatchBoard").mockImplementation(async () => ({
      generatedAt: NOW,
      capacity: { used: 0, max: 4, queued: 0 },
      projects: [],
      tasks: boardTasks,
      recentReports: reports,
      totals: {
        projectCount: 2,
        activeProjectCount: 2,
        runningCount: 0,
        queuedCount: 0,
        attentionCount: 0,
        doneTodayCount: 0,
        reportCount: reports.length,
      },
    }));

    vi.spyOn(api, "getPersonalOrgInbox").mockImplementation(async () => ({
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
      readState: serverReadState,
    }));

    const markAllSpy = vi
      .spyOn(api as unknown as Record<string, (...args: unknown[]) => unknown>, "markAllInboxRead")
      .mockImplementation(async (input: unknown) => {
        const upToTs = (input as { upToTs?: number } | undefined)?.upToTs ?? NOW;
        serverReadState = {
          watermarkByScope: { "*": upToTs },
          itemOverrides: {},
        };
        return {
          ok: true,
          updatedDeliveriesCount: 0,
          scopeKey: "*",
          readAllBeforeTs: upToTs,
          clearedUnreadOverrides: 0,
          readState: serverReadState,
        };
      });

    render(<RealInboxHarness />);

    await waitFor(() => {
      expect(screen.getByTestId("v1-nav-inbox-badge")).toHaveTextContent("99+");
    });
    for (const call of boardSpy.mock.calls) {
      expect(call[0]?.limit).toBe(100);
    }

    vi.useFakeTimers();
    fireEvent.click(screen.getByTestId("col2-inbox-mark-all-read"));
    expect(screen.queryByTestId("v1-nav-inbox-badge")).toBeNull();
    expect(screen.queryByTestId("mobile-tab-inbox-badge")).toBeNull();

    await act(async () => {
      vi.advanceTimersByTime(INBOX_UNDO_WINDOW_MS + 100);
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(markAllSpy).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId("v1-nav-inbox-badge")).toBeNull();

    // Simulate reload with empty localStorage -> server watermark keeps badge at 0
    vi.useRealTimers();
    cleanup();
    window.localStorage.clear();
    window.localStorage.setItem(ALL_PROJECTS_SCOPE_KEY, "true");
    resetInboxCol2StoreForTests();

    render(<RealInboxHarness />);
    await waitFor(() => {
      expect(screen.getByTestId("col2-inbox-empty-state")).toHaveTextContent("收件箱已清空");
    });
    expect(screen.queryByTestId("v1-nav-inbox-badge")).toBeNull();

    // Cross-prefix ID suppression check: task_done:<id> suppresses report:<id>
    const suppressedSections = buildTurnBasedInbox({
      recentReports: [makeReport("tkt-drift-1", PROJECT_A, NOW)],
      readIds: ["task_done:tkt-drift-1"],
    });
    expect(suppressedSections.updates).toHaveLength(0);
  });

  it("B2 + Option 2A: scopes left rail and mobile badges to active project, preserves other-project dot, and shows desktop empty-state cross-project prompt", async () => {
    window.localStorage.setItem(ALL_PROJECTS_SCOPE_KEY, "false");

    const reports = [
      makeReport("a-1", PROJECT_A, NOW - 1_000),
      makeReport("a-2", PROJECT_A, NOW - 2_000),
      makeReport("b-1", PROJECT_B, NOW - 3_000),
      makeReport("b-2", PROJECT_B, NOW - 4_000),
      makeReport("b-3", PROJECT_B, NOW - 5_000),
    ];
    let serverReadState: InboxReadState = { watermarkByScope: {}, itemOverrides: {} };

    vi.spyOn(api, "getGlobalDispatchBoard").mockResolvedValue({
      generatedAt: NOW,
      capacity: { used: 0, max: 4, queued: 0 },
      projects: [],
      tasks: [],
      recentReports: reports,
      totals: {
        projectCount: 2,
        activeProjectCount: 2,
        runningCount: 0,
        queuedCount: 0,
        attentionCount: 0,
        doneTodayCount: 0,
        reportCount: reports.length,
      },
    });
    vi.spyOn(api, "getPersonalOrgInbox").mockImplementation(async () => ({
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
      readState: serverReadState,
    }));
    vi.spyOn(api as unknown as Record<string, (...args: unknown[]) => unknown>, "markAllInboxRead")
      .mockImplementation(async (input: unknown) => {
        const pid = (input as { projectId?: string } | undefined)?.projectId;
        const upToTs = (input as { upToTs?: number } | undefined)?.upToTs ?? NOW;
        serverReadState = {
          watermarkByScope: { ...serverReadState.watermarkByScope, [pid ?? "*"]: upToTs },
          itemOverrides: {},
        };
        return {
          ok: true,
          updatedDeliveriesCount: 0,
          scopeKey: pid ?? "*",
          readAllBeforeTs: upToTs,
          clearedUnreadOverrides: 0,
          readState: serverReadState,
        };
      });

    render(<RealInboxHarness initialProjectId={PROJECT_A.id} />);

    // Single project A has 2 unread; project B has 3 unread -> badge shows 2 + other-pending dot
    await waitFor(() => {
      expect(screen.getByTestId("v1-nav-inbox-badge")).toHaveTextContent("2");
      expect(screen.getByTestId("mobile-tab-inbox-badge")).toHaveTextContent("2");
      expect(screen.getByTestId("project-switcher-other-pending-dot")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId("col2-inbox-mark-all-read"));

    // Current project cleared -> badge disappears, other-project dot remains, desktop empty state prompts 3 remaining
    await waitFor(() => {
      expect(screen.queryByTestId("v1-nav-inbox-badge")).toBeNull();
      expect(screen.queryByTestId("mobile-tab-inbox-badge")).toBeNull();
      expect(screen.getByTestId("project-switcher-other-pending-dot")).toBeInTheDocument();
      expect(screen.getByTestId("triage-empty-state")).toHaveTextContent("其余项目仍有 3 项未读");
    });

    // Clicking "查看全部项目" switches to All Projects scope and shows the 3 unread items from project B
    fireEvent.click(screen.getByTestId("inbox-empty-view-all-btn"));
    await waitFor(() => {
      expect(screen.getByTestId("v1-nav-inbox-badge")).toHaveTextContent("3");
      expect(screen.getByTestId("mobile-tab-inbox-badge")).toHaveTextContent("3");
    });
  });

  it("Option A: keeps actionable needs_me items and blockers on mark-all-read, clears notifications, and disables button with hint when only decisions remain", async () => {
    window.localStorage.setItem(ALL_PROJECTS_SCOPE_KEY, "true");

    const wiNeedsYou: WorkItem = {
      id: "wi-ny-1",
      projectId: PROJECT_A.id,
      number: 11,
      title: "确认关卡难度",
      descriptionMd: "需要拍板",
      itemType: "task",
      status: "needs_you",
      priority: "p1",
      labels: [],
      phaseName: null,
      ownerMemberId: "m-owner",
      assigneeMemberId: null,
      needsYouMemberId: "m-owner",
      needsYouPayload: {
        question: "选择哪一版难度曲线？",
        options: [{ label: "平衡曲线" }],
      },
      blockedReason: "等待制作人确认",
      isMilestone: false,
      progressPct: 0,
      progressMode: "manual",
      version: 1,
      createdAt: NOW - 1_000,
      updatedAt: NOW - 1_000,
      completedAt: null,
      dueAt: null,
      checkbackAt: null,
      archivedAt: null,
      parentItemId: null,
      milestoneId: null,
    } as unknown as WorkItem;

    let serverReadState: InboxReadState = { watermarkByScope: {}, itemOverrides: {} };

    vi.spyOn(api, "getGlobalDispatchBoard").mockResolvedValue({
      generatedAt: NOW,
      capacity: { used: 0, max: 4, queued: 0 },
      projects: [],
      tasks: [
        // Same work item mapped as needs_input with blockedReason -> must NOT double count as waiting_wi
        makeBoardTask("wi-ny-1", PROJECT_A, "needs_input", NOW - 1_000, "WI-11 确认关卡难度", {
          entryKind: "work_item",
          workItemId: "wi-ny-1",
          workItemNumber: 11,
          blockedReason: "等待制作人确认",
        }),
      ],
      recentReports: [
        makeReport("rep-ok-1", PROJECT_A, NOW - 2_000, "done"),
        makeReport("rep-ok-2", PROJECT_A, NOW - 3_000, "done"),
        // B4: stopped / canceled reports must NOT count as unread
        makeReport("rep-stop-1", PROJECT_A, NOW - 4_000, "stopped"),
        makeReport("rep-cancel-1", PROJECT_A, NOW - 5_000, "canceled"),
      ],
      totals: {
        projectCount: 2,
        activeProjectCount: 2,
        runningCount: 0,
        queuedCount: 0,
        attentionCount: 0,
        doneTodayCount: 0,
        reportCount: 4,
      },
    });
    vi.spyOn(api, "getPersonalOrgInbox").mockImplementation(async () => ({
      memberId: "m-owner",
      needsYouItems: [wiNeedsYou],
      assignedToMeItems: [],
      ownedByMeItems: [],
      unclaimedItems: [],
      unreadDecisions: 1,
      deliveries: [makeOrgMention("omsg-1", PROJECT_A, NOW - 6_000)],
      directorDigests: [],
      pendingMemberProposals: [],
      unreadMentions: 1,
      unreadMessages: 1,
      readState: serverReadState,
    }));
    vi.spyOn(api as unknown as Record<string, (...args: unknown[]) => unknown>, "markAllInboxRead")
      .mockImplementation(async () => {
        serverReadState = { watermarkByScope: { "*": NOW }, itemOverrides: {} };
        return {
          ok: true,
          updatedDeliveriesCount: 1,
          scopeKey: "*",
          readAllBeforeTs: NOW,
          clearedUnreadOverrides: 0,
          readState: serverReadState,
        };
      });

    render(
      <RealInboxHarness
        dispatchDecisions={[
          {
            messageId: "dm-1",
            projectId: PROJECT_A.id,
            projectName: PROJECT_A.name,
            scope: "project",
            title: "选择战斗引擎参数",
            question: "采用 A 还是 B？",
            options: [{ id: "opt-a", label: "采用 A" }],
            createdAt: NOW - 500,
          },
        ]}
        blockers={[
          {
            id: "blk-1",
            taskId: "tkt-blk",
            projectId: PROJECT_A.id,
            projectName: PROJECT_A.name,
            taskTitle: "构建阻塞",
            title: "缺少 SDK",
            detailMd: "请补全 SDK",
            category: "env",
            suggestedOptions: [],
            createdAt: NOW - 700,
          },
        ]}
      />,
    );

    // 3 actionable (dm-1, wi-ny-1, blk-1) + 3 readable (rep-ok-1, rep-ok-2, omsg-1) = 6
    // stopped/canceled reports (2) and duplicate waiting_wi (1) must NOT inflate the count!
    await waitFor(() => {
      expect(screen.getByTestId("v1-nav-inbox-badge")).toHaveTextContent("6");
    });

    const markAllBtn = screen.getByTestId("col2-inbox-mark-all-read");
    expect(markAllBtn).not.toBeDisabled();

    fireEvent.click(markAllBtn);

    // Only the 3 readable items are cleared; all 3 actionable items stay and badge becomes 3
    await waitFor(() => {
      expect(screen.getByTestId("v1-nav-inbox-badge")).toHaveTextContent("3");
      expect(screen.getByTestId("col2-inbox-item-dispatch:dm-1")).toBeInTheDocument();
      expect(screen.getByTestId("col2-inbox-item-work_item:wi-ny-1")).toBeInTheDocument();
      expect(screen.getByTestId("col2-inbox-item-blocker:blk-1")).toBeInTheDocument();
      expect(screen.queryByTestId("col2-inbox-item-report:rep-ok-1")).toBeNull();
      expect(screen.queryByTestId("col2-inbox-item-org_message:omsg-1")).toBeNull();
    });

    // Button is now disabled with clear hint because only actionable items remain
    const col2 = screen.getByTestId("col2-inbox-panel");
    const disabledBtn = within(col2).getByTestId("col2-inbox-mark-all-read");
    expect(disabledBtn).toBeDisabled();
    expect(disabledBtn).toHaveAttribute("aria-label", "待拍板项需确认处理");
  });
});

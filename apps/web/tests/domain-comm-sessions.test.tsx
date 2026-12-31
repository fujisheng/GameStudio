import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeJsonResponse } from "./helpers/studio-fixtures";
import type { DirectorDailyDigest, Message, OrgMessage, OrgProjectPermissionsMap, Project, ProjectOrgMember, User } from "@gamestudio/protocol";
import { buildMemberContextMenuItems } from "../src/components/v3/comm/MemberContextMenu";
import { MemberSessionList } from "../src/components/v3/comm/MemberSessionList";
import { MemberChatView } from "../src/components/v3/comm/MemberChatView";
import { GroupChatView } from "../src/components/v3/comm/GroupChatView";
import { ThreadRepliesPane } from "../src/components/v3/comm/ThreadRepliesPane";
import { hasSupervisorBriefEvents, SupervisorBriefCard } from "../src/components/v3/comm/SupervisorBriefCard";
import { SupervisorReportView } from "../src/components/v3/comm/SupervisorReportView";
import { ChatCol2Panel } from "../src/components/v3/shell/col2/ChatCol2Panel";
import { GlobalCommCol2Panel } from "../src/components/v3/global/GlobalCommCol2Panel";
import { MobileCommPage } from "../src/components/v3/mobile/MobileCommPage";
import { ProjectDispatcherChatView } from "../src/components/ProjectDispatcherChatView";
import { StudioGlobalDispatcherChatView } from "../src/components/StudioGlobalDispatcherChatView";
import { WorkerLiveChatPanel } from "../src/components/WorkerLiveChatPanel";
import { TaskChatPanel } from "../src/components/TaskChatPanel";
import { api, type WorkerJob, type WorkerStreamEntry } from "../src/lib/api";
import * as threadsApi from "../src/lib/api-v3/threads";
import { archiveThread, createGroup, createMemberSession, listThreads, type OrgThreadV3, restoreThread, updateThread } from "../src/lib/api-v3/threads";
import { type OrgThreadPanePayload, RightDockActionsContext, type RightDockPaneRenderContext } from "../src/lib/right-dock";
import { StudioContext, type StudioContextValue } from "../src/lib/store";
import { type ChildSessionLike, sliceVisibleChildSessions } from "../src/lib/v3/chat-bot-tree";
import { WorkspaceV3Provider } from "../src/lib/v3/workspace-context";
import { setGlobalCommTarget } from "../src/lib/v3/workspace-scope";
import { ToastProvider } from "../src/components/ui/Toast";
import type { NeedsYouItem } from "../src/lib/v3/needs-you";
import { CreateGroupModal } from "../src/components/v3/comm/CreateGroupModal";
import { GroupEmptyState } from "../src/components/v3/comm/GroupEmptyState";
import { OrgMessageCard } from "../src/components/v3/comm/OrgMessageCard";

describe("[r6-track3-chat-brief-sessions-menu]", () => {
  const NOW = 1_766_800_000_000;

  const MIN = 60_000;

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

  const CUSTOM_USER: User = {
    id: "u-yefan",
    username: "yefan",
    displayName: "叶凡",
    role: "admin",
    isActive: true,
    avatarId: "h04",
    avatarTone: "sage",
    createdAt: NOW - 10_000_000,
  };

  const PROJECT_A: Project = {
    id: "p-star",
    slug: "star",
    name: "星际幸存者",
    description: "",
    engineType: "unity",
    priority: 1,
    status: "active",
    defaultWorkspaceMode: "git_worktree",
    baseBranch: "main",
    gitRemote: "origin",
    artifactRetentionDays: 30,
    settings: {},
    createdAt: NOW - 10_000_000,
    updatedAt: NOW - 1_000,
  };

  function makeMember(overrides: Partial<ProjectOrgMember>): ProjectOrgMember {
    return {
      id: `pm-${overrides.memberId ?? "x"}`,
      projectId: PROJECT_A.id,
      memberId: "m-x",
      kind: "bot",
      slug: "bot-x",
      displayName: "机器人",
      userId: null,
      orgRole: "member",
      title: "AI 伙伴",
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
      joinedAt: NOW - 5_000_000,
      ...overrides,
    };
  }

  const DIRECTOR = makeMember({
    memberId: "m-dir",
    slug: "director",
    displayName: "星领",
    orgRole: "director",
    title: "项目主管",
    avatar: { presetId: "b01", tone: "slate" },
  });

  const KIRO = makeMember({
    memberId: "m-kiro",
    slug: "kiro",
    displayName: "周程序",
    orgRole: "member",
    title: "主程序",
    avatar: { presetId: "b02", tone: "sand" },
  });

  const OWNER_MEMBER = makeMember({
    memberId: "m-owner",
    slug: "yefan",
    kind: "human",
    userId: CUSTOM_USER.id,
    displayName: "叶凡",
    orgRole: "owner",
    title: "制作人",
    avatar: { presetId: "h04", tone: "sage" },
  });

  function makeThread(overrides: Partial<OrgThreadV3>): OrgThreadV3 {
    return {
      id: "th-1",
      projectId: PROJECT_A.id,
      kind: "dm",
      title: "会话",
      participants: [OWNER_MEMBER.memberId, KIRO.memberId],
      ownerMemberId: null,
      workItemId: null,
      isPrivate: true,
      version: 1,
      createdByMemberId: OWNER_MEMBER.memberId,
      createdAt: NOW - 10 * MIN,
      updatedAt: NOW - 5 * MIN,
      archivedAt: null,
      ...overrides,
    };
  }

  function makeWorkerJob(overrides: Partial<WorkerJob>): WorkerJob {
    return {
      id: "job-1",
      projectId: PROJECT_A.id,
      dispatchMessageId: null,
      orcaDispatchId: null,
      taskTitle: "默认子任务",
      roleLabel: "程序",
      agentId: "claude",
      modelId: null,
      worktreeMode: "git_worktree",
      skillIds: [],
      specMd: "",
      status: "done",
      ownerMemberId: KIRO.memberId,
      createdAt: NOW - 60 * MIN,
      updatedAt: NOW - 30 * MIN,
      finishedAt: NOW - 30 * MIN,
      ...overrides,
    } as unknown as WorkerJob;
  }

  function makeStudioMock(overrides: Partial<StudioContextValue> = {}): StudioContextValue {
    return {
      authStatus: "authenticated",
      user: CUSTOM_USER,
      currentMemberId: OWNER_MEMBER.memberId,
      producerMemberId: OWNER_MEMBER.memberId,
      projects: [PROJECT_A],
      selectedProjectId: PROJECT_A.id,
      activeTab: "chat",
      projectViewMode: "comm",
      members: [
        {
          id: OWNER_MEMBER.memberId,
          kind: "human",
          slug: "yefan",
          displayName: "叶凡",
          userId: CUSTOM_USER.id,
          avatar: { presetId: "h04", tone: "sage" },
          isActive: true,
        },
      ],
      skills: [],
      studioSettings: {},
      dispatchOverview: { projects: [], pendingDecisions: [], pendingEvolutions: [] },
      inbox: { blockers: [], gates: [] },
      globalBoardVersion: 0,
      orgInboxVersion: 0,
      orgMembersVersionByProject: {},
      orgMessagesVersionByProject: {},
      orgTurnsVersionByProject: {},
      dispatchVersionByProject: {},
      workItemsVersionByProject: {},
      taskVersionById: {},
      transcriptDeltasByRun: {},
      settledRunIds: {},
      dagByProject: {},
      liveWorkerActivityByTicketId: {},
      queuedChatQuotesByProject: {},
      queuedGlobalChatQuotes: [],
      focusedWorkerSessionJobId: null,
      focusedWorkerSessionProjectId: null,
      pendingGlobalMentionProjectIds: [],
      globalDispatchVersion: 0,
      sendShortcut: "enter",
      loadingData: false,
      syncStatus: "idle",
      syncError: null,
      wsStatus: "connected",
      can: () => true,
      setActiveTab: vi.fn(),
      openProjectView: vi.fn(),
      openProjectChat: vi.fn(),
      setProjectViewMode: vi.fn(),
      openRightDockPane: vi.fn(),
      openExecutionDrawer: vi.fn(),
      openWorkerLiveSession: vi.fn(),
      openKnowledgeDoc: vi.fn(),
      openTaskReport: vi.fn(),
      openCreativeReport: vi.fn(),
      openTaskInspector: vi.fn(),
      openSettings: vi.fn(),
      setProjectKnowledgeCount: vi.fn(),
      setActiveCapabilityRun: vi.fn(),
      reportProjectSubviewSignals: vi.fn(),
      isProjectOutcomeUnread: () => false,
      reportCompletedJobsSnapshot: vi.fn(),
      isCompletedJobUnread: () => false,
      markCompletedJobSeen: vi.fn(),
      refreshAll: vi.fn().mockResolvedValue(undefined),
      refreshProjectDag: vi.fn().mockResolvedValue(undefined),
      refreshRuntimeAndDispatch: vi.fn().mockResolvedValue(undefined),
      refreshChats: vi.fn().mockResolvedValue(undefined),
      refreshInbox: vi.fn().mockResolvedValue(undefined),
      clearTranscriptDeltas: vi.fn(),
      markDecisionResolved: vi.fn(),
      consumeQueuedProjectChatQuotes: vi.fn(() => []),
      consumeQueuedGlobalChatQuotes: vi.fn(() => []),
      setPendingGlobalMentionProjectIds: vi.fn(),
      bumpProjectDispatchVersion: vi.fn(),
      bumpGlobalDispatchVersion: vi.fn(),
      bumpOrgMembersVersion: vi.fn(),
      bumpOrgMessagesVersion: vi.fn(),
      setStudioSettingsSnapshot: vi.fn(),
      retrySyncNow: vi.fn(),
      ...overrides,
    } as unknown as StudioContextValue;
  }

  const EMPTY_DIGEST: DirectorDailyDigest = {
    projectId: PROJECT_A.id,
    dateKey: "2026-12-28",
    generatedAt: NOW,
    windowHours: 24,
    directorMemberId: DIRECTOR.memberId,
    directorName: DIRECTOR.displayName,
    needsYou: [],
    completed: [],
    risksAndBlocked: [],
    inProgressCount: 0,
    slowestInProgress: null,
    budgetSummary: { dailyBudgetUsd: null, ticketsDispatchedInWindow: 0 },
    markdownSummary: "",
  };

  const ACTIVE_DIGEST: DirectorDailyDigest = {
    ...EMPTY_DIGEST,
    completed: [{ itemId: "wi-101", number: 101, title: "战斗手感调优", status: "done" }],
    inProgressCount: 2,
    risksAndBlocked: [{ itemId: "wi-102", number: 102, title: "打包证书待续期", status: "blocked", note: "明日过期" }],
    budgetSummary: { dailyBudgetUsd: 20, ticketsDispatchedInWindow: 6 },
  };

  describe("R6 Track 3 · Bot menu simplification", () => {
    beforeEach(() => {
      window.localStorage.clear();
      Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: 1440 });
      vi.restoreAllMocks();
    });

    afterEach(() => {
      cleanup();
    });

    it("buildMemberContextMenuItems collapses profile/avatar/memory/config into a single 设置 item while preserving quick actions", () => {
      const onOpenProfile = vi.fn();
      const onNewSession = vi.fn();
      const onSendMessage = vi.fn();
      const onTogglePin = vi.fn();
      const onToggleMute = vi.fn();
      const onRemove = vi.fn();

      const items = buildMemberContextMenuItems({
        member: KIRO,
        prefs: { pinned: false, muted: false },
        onOpenProfile,
        onNewSession,
        onSendMessage,
        onTogglePin,
        onToggleMute,
        onRemove,
      });

      const ids = items.map((it) => it.id);
      const labels = items.map((it) => it.label);
      const testIds = items.map((it) => it.testId);

      expect(ids).toEqual(["settings", "new-session", "message", "pin", "mute", "remove"]);
      expect(labels[0]).toBe("设置");
      expect(testIds[0]).toBe("member-menu-settings");
      expect(testIds).not.toContain("member-menu-profile");
      expect(testIds).not.toContain("member-menu-avatar");
      expect(testIds).not.toContain("member-menu-memory");
      expect(testIds).not.toContain("member-menu-config");
      for (const banned of ["资料与人设", "更换头像", "记忆与偏好", "偏好模型", "权限与预算"]) {
        expect(labels.join(" ")).not.toContain(banned);
      }

      items[0]!.onSelect();
      expect(onOpenProfile).toHaveBeenCalledWith("profile");
    });

    it("renders simplified ⋯ menu in ChatCol2Panel, GlobalCommCol2Panel, MemberSessionList, and MobileCommPage", async () => {
      const openRightDockPane = vi.fn();
      const dockActions = {
        openRightDockPane,
        activateRightDockTab: vi.fn(),
        closeRightDockTab: vi.fn(),
        closeRightDock: vi.fn(),
        openExternalLink: vi.fn(),
      };
      const assertMenu = async (moreBtnTestId: string, viaContextMenu = false) => {
        if (viaContextMenu) {
          expect(screen.queryByTestId(moreBtnTestId)).toBeNull();
          fireEvent.contextMenu(await screen.findByTestId(`comm-member-row-${KIRO.memberId}`));
        } else {
          fireEvent.click(await screen.findByTestId(moreBtnTestId));
        }
        const menu = await screen.findByTestId(`member-context-menu-${KIRO.memberId}`);
        expect(within(menu).getByTestId("member-menu-settings")).toHaveTextContent("设置");
        expect(within(menu).getByTestId("member-menu-new-session")).toBeInTheDocument();
        expect(within(menu).getByTestId("member-menu-message")).toBeInTheDocument();
        expect(within(menu).getByTestId("member-menu-pin")).toBeInTheDocument();
        expect(within(menu).getByTestId("member-menu-mute")).toBeInTheDocument();
        expect(within(menu).queryByTestId("member-menu-profile")).toBeNull();
        expect(within(menu).queryByTestId("member-menu-avatar")).toBeNull();
        expect(within(menu).queryByTestId("member-menu-memory")).toBeNull();
        expect(within(menu).queryByTestId("member-menu-config")).toBeNull();
        fireEvent.click(within(menu).getByTestId("member-menu-settings"));
        expect(openRightDockPane).toHaveBeenCalledWith(
          expect.objectContaining({
            kind: "member_profile",
            payload: expect.objectContaining({
              projectId: PROJECT_A.id,
              memberId: KIRO.memberId,
              initialTab: "profile",
            }),
          }),
        );
        openRightDockPane.mockClear();
      };

      vi.spyOn(api, "listProjectOrgMembers").mockResolvedValue({
        members: [DIRECTOR, KIRO, OWNER_MEMBER],
        orgSettings: { orgMode: "team", autoCreateItemForL1Tickets: false },
        effectivePermissions: PERMS,
      });
      vi.spyOn(threadsApi, "listThreads").mockResolvedValue([]);
      vi.spyOn(api, "getProjectDispatch").mockResolvedValue({
        thread: { projectId: PROJECT_A.id, status: "idle" } as never,
        messages: [],
        jobs: [],
        skills: [],
      });

      // 1. ChatCol2Panel
      const u1 = render(
        <StudioContext.Provider value={makeStudioMock()}>
          <WorkspaceV3Provider>
            <RightDockActionsContext.Provider value={dockActions}>
              <ChatCol2Panel projectId={PROJECT_A.id} project={PROJECT_A} />
            </RightDockActionsContext.Provider>
          </WorkspaceV3Provider>
        </StudioContext.Provider>,
      );
      await assertMenu(`comm-member-more-${KIRO.memberId}`);
      u1.unmount();

      // 2. GlobalCommCol2Panel
      setGlobalCommTarget({ kind: "global_chat" });
      const u2 = render(
        <StudioContext.Provider value={makeStudioMock({ selectedProjectId: "all", activeTab: "global_chat" })}>
          <WorkspaceV3Provider>
            <RightDockActionsContext.Provider value={dockActions}>
              <GlobalCommCol2Panel projects={[PROJECT_A]} />
            </RightDockActionsContext.Provider>
          </WorkspaceV3Provider>
        </StudioContext.Provider>,
      );
      fireEvent.click(await screen.findByTestId(`col2-global-comm-project-expand-${PROJECT_A.id}`));
      await assertMenu(`comm-member-more-${KIRO.memberId}`);
      u2.unmount();

      // 3. MemberSessionList
      const u3 = render(
        <RightDockActionsContext.Provider value={dockActions}>
          <MemberSessionList
            members={[KIRO]}
            threadsByMemberId={{ [KIRO.memberId]: [] }}
            memberPrefs={{}}
            layoutVariant="desktop"
            onSelectMember={vi.fn()}
            onNewSession={vi.fn()}
            onToggleExpand={vi.fn()}
            onOpenProfile={(m, tab) =>
              openRightDockPane({
                kind: "member_profile",
                payload: { projectId: PROJECT_A.id, memberId: m.memberId, initialTab: tab },
              })
            }
            onTogglePin={vi.fn()}
            onToggleMute={vi.fn()}
          />
        </RightDockActionsContext.Provider>,
      );
      await assertMenu(`comm-member-more-${KIRO.memberId}`);
      u3.unmount();

      // 4. MobileCommPage
      Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: 390 });
      render(
        <StudioContext.Provider value={makeStudioMock()}>
          <ToastProvider>
            <RightDockActionsContext.Provider value={dockActions}>
              <MobileCommPage
                projectId={PROJECT_A.id}
                members={[DIRECTOR, KIRO]}
                directorMember={DIRECTOR}
                threads={[]}
                onThreadsChange={vi.fn()}
                onOpenCreateGroup={vi.fn()}
              />
            </RightDockActionsContext.Provider>
          </ToastProvider>
        </StudioContext.Provider>,
      );
      await assertMenu(`comm-member-more-${KIRO.memberId}`, true);
    });
  });

  describe("R6 Track 3 · Progressive child sessions (3 -> +5)", () => {
    const makeSessionItem = (
      id: string,
      isActive: boolean,
      ts: number,
    ): ChildSessionLike => ({
      id,
      isActive,
      status: isActive ? "running" : "done",
      timestamp: ts,
    });

    beforeEach(() => {
      window.localStorage.clear();
      Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: 1440 });
      vi.restoreAllMocks();
    });

    afterEach(() => {
      cleanup();
    });

    it("handles 0 active + 8 history, 2 active + 8/10 history, 5 active + 8 history, +5 steps, and active old history visibility", () => {
      const h8 = Array.from({ length: 8 }, (_, i) =>
        makeSessionItem(`h-${i + 1}`, false, NOW - (i + 1) * MIN),
      );
      const h10 = Array.from({ length: 10 }, (_, i) =>
        makeSessionItem(`h-${i + 1}`, false, NOW - (i + 1) * MIN),
      );
      const a2 = Array.from({ length: 2 }, (_, i) =>
        makeSessionItem(`a-${i + 1}`, true, NOW - i * 1000),
      );
      const a5 = Array.from({ length: 5 }, (_, i) =>
        makeSessionItem(`a-${i + 1}`, true, NOW - i * 1000),
      );

      // 0 active + 8 history
      const c0Init = sliceVisibleChildSessions(h8, 0, null);
      expect(c0Init.visible.map((x) => x.id)).toEqual(["h-1", "h-2", "h-3"]);
      expect(c0Init.hiddenCount).toBe(5);
      expect(c0Init.hasMore).toBe(true);
      const c0Plus5 = sliceVisibleChildSessions(h8, 5, null);
      expect(c0Plus5.visible).toHaveLength(8);
      expect(c0Plus5.hiddenCount).toBe(0);
      expect(c0Plus5.hasMore).toBe(false);

      // 2 active + 8 history -> 2 + 1 = 3
      const c2h8 = sliceVisibleChildSessions([...h8, ...a2], 0, null);
      expect(c2h8.visible.map((x) => x.id)).toEqual(["a-1", "a-2", "h-1"]);
      expect(c2h8.hiddenCount).toBe(7);
      expect(sliceVisibleChildSessions([...h8, ...a2], 5, null).visible).toHaveLength(8);
      expect(sliceVisibleChildSessions([...h8, ...a2], 10, null).visible).toHaveLength(10);

      // 2 active + 10 history -> 3 -> 8 -> 12
      const c2h10 = sliceVisibleChildSessions([...h10, ...a2], 0, null);
      expect(c2h10.visible).toHaveLength(3);
      expect(c2h10.hiddenCount).toBe(9);
      expect(sliceVisibleChildSessions([...h10, ...a2], 5, null).visible).toHaveLength(8);
      expect(sliceVisibleChildSessions([...h10, ...a2], 5, null).hiddenCount).toBe(4);
      expect(sliceVisibleChildSessions([...h10, ...a2], 10, null).visible).toHaveLength(12);
      expect(sliceVisibleChildSessions([...h10, ...a2], 10, null).hiddenCount).toBe(0);

      // 5 active + 8 history -> 5 -> 10 -> 13
      const c5h8 = sliceVisibleChildSessions([...h8, ...a5], 0, null);
      expect(c5h8.visible.map((x) => x.id)).toEqual(["a-1", "a-2", "a-3", "a-4", "a-5"]);
      expect(c5h8.hiddenCount).toBe(8);
      expect(sliceVisibleChildSessions([...h8, ...a5], 5, null).visible).toHaveLength(10);
      expect(sliceVisibleChildSessions([...h8, ...a5], 10, null).visible).toHaveLength(13);

      // Selected old historical session stays visible without duplicating on expand
      const withSelectedOld = sliceVisibleChildSessions([...h10, ...a2], 0, "h-10");
      expect(withSelectedOld.visible.map((x) => x.id)).toEqual(["a-1", "a-2", "h-1", "h-10"]);
      expect(withSelectedOld.hiddenCount).toBe(8);
      const expandedWithSelected = sliceVisibleChildSessions([...h10, ...a2], 10, "h-10");
      const uniqueIds = new Set(expandedWithSelected.visible.map((x) => x.id));
      expect(uniqueIds.size).toBe(12);
      expect(expandedWithSelected.visible).toHaveLength(12);
    });

    it("progressively expands 2 active + 10 history child sessions (3 -> 8 -> 12) in ChatCol2Panel, GlobalCommCol2Panel, MemberSessionList, and MobileCommPage", async () => {
      const jobs: WorkerJob[] = [
        ...Array.from({ length: 2 }, (_, i) =>
          makeWorkerJob({
            id: `job-act-${i + 1}`,
            taskTitle: `活跃子任务 ${i + 1}`,
            status: "running",
            updatedAt: NOW - i * 1000,
            finishedAt: null,
          }),
        ),
        ...Array.from({ length: 10 }, (_, i) =>
          makeWorkerJob({
            id: `job-his-${i + 1}`,
            taskTitle: `历史子任务 ${i + 1}`,
            status: "done",
            updatedAt: NOW - (i + 2) * MIN,
            finishedAt: NOW - (i + 2) * MIN,
          }),
        ),
      ];

      const dmThreads: OrgThreadV3[] = [
        ...Array.from({ length: 2 }, (_, i) =>
          makeThread({
            id: `dm-act-${i + 1}`,
            title: `活跃私聊 ${i + 1}`,
            activeTurnStatus: "running",
            updatedAt: NOW - i * 1000,
          }),
        ),
        ...Array.from({ length: 10 }, (_, i) =>
          makeThread({
            id: `dm-his-${i + 1}`,
            title: `历史私聊 ${i + 1}`,
            activeTurnStatus: "completed",
            updatedAt: NOW - (i + 2) * MIN,
          }),
        ),
      ];

      vi.spyOn(api, "listProjectOrgMembers").mockResolvedValue({
        members: [DIRECTOR, KIRO, OWNER_MEMBER],
        orgSettings: { orgMode: "team", autoCreateItemForL1Tickets: false },
        effectivePermissions: PERMS,
      });
      vi.spyOn(threadsApi, "listThreads").mockResolvedValue([]);
      vi.spyOn(api, "getProjectDispatch").mockResolvedValue({
        thread: { projectId: PROJECT_A.id, status: "working" } as never,
        messages: [],
        jobs,
        skills: [],
      });

      // 1. ChatCol2Panel
      const u1 = render(
        <StudioContext.Provider value={makeStudioMock()}>
          <WorkspaceV3Provider>
            <ChatCol2Panel projectId={PROJECT_A.id} project={PROJECT_A} />
          </WorkspaceV3Provider>
        </StudioContext.Provider>,
      );
      const kiroList = await screen.findByTestId(`comm-member-sessions-${KIRO.memberId}`);
      expect(within(kiroList).getAllByTestId(/^col2-chat-worker-job-/)).toHaveLength(3);
      const moreBtn = within(kiroList).getByTestId(`comm-children-more-${KIRO.memberId}`);
      expect(moreBtn).toHaveTextContent("查看更多 (9)");
      fireEvent.click(moreBtn);
      expect(within(kiroList).getAllByTestId(/^col2-chat-worker-job-/)).toHaveLength(8);
      expect(within(kiroList).getByTestId(`comm-children-more-${KIRO.memberId}`)).toHaveTextContent("查看更多 (4)");
      fireEvent.click(within(kiroList).getByTestId(`comm-children-more-${KIRO.memberId}`));
      expect(within(kiroList).getAllByTestId(/^col2-chat-worker-job-/)).toHaveLength(12);
      expect(within(kiroList).queryByTestId(`comm-children-more-${KIRO.memberId}`)).toBeNull();
      u1.unmount();

      // 2. GlobalCommCol2Panel
      setGlobalCommTarget({ kind: "global_chat" });
      const u2 = render(
        <StudioContext.Provider value={makeStudioMock({ selectedProjectId: "all", activeTab: "global_chat" })}>
          <WorkspaceV3Provider>
            <GlobalCommCol2Panel projects={[PROJECT_A]} />
          </WorkspaceV3Provider>
        </StudioContext.Provider>,
      );
      fireEvent.click(await screen.findByTestId(`col2-global-comm-project-expand-${PROJECT_A.id}`));
      await waitFor(() => {
        expect(screen.getAllByTestId(new RegExp(`^col2-global-comm-worker-${PROJECT_A.id}-job-`))).toHaveLength(3);
      });
      const gMore = screen.getByTestId(`col2-global-comm-children-more-${PROJECT_A.id}-${KIRO.memberId}`);
      expect(gMore).toHaveTextContent("查看更多 (9)");
      fireEvent.click(gMore);
      expect(screen.getAllByTestId(new RegExp(`^col2-global-comm-worker-${PROJECT_A.id}-job-`))).toHaveLength(8);
      fireEvent.click(screen.getByTestId(`col2-global-comm-children-more-${PROJECT_A.id}-${KIRO.memberId}`));
      expect(screen.getAllByTestId(new RegExp(`^col2-global-comm-worker-${PROJECT_A.id}-job-`))).toHaveLength(12);
      u2.unmount();

      // 3. MemberSessionList
      const u3 = render(
        <MemberSessionList
          members={[KIRO]}
          threadsByMemberId={{ [KIRO.memberId]: dmThreads }}
          memberPrefs={{ [KIRO.memberId]: { expanded: true } }}
          layoutVariant="desktop"
          onSelectMember={vi.fn()}
          onNewSession={vi.fn()}
          onToggleExpand={vi.fn()}
          onOpenProfile={vi.fn()}
          onTogglePin={vi.fn()}
          onToggleMute={vi.fn()}
        />,
      );
      expect(screen.getAllByTestId(/^comm-session-row-dm-/)).toHaveLength(3);
      fireEvent.click(screen.getByTestId(`comm-member-sessions-more-${KIRO.memberId}`));
      expect(screen.getAllByTestId(/^comm-session-row-dm-/)).toHaveLength(8);
      fireEvent.click(screen.getByTestId(`comm-member-sessions-more-${KIRO.memberId}`));
      expect(screen.getAllByTestId(/^comm-session-row-dm-/)).toHaveLength(12);
      expect(screen.queryByTestId(`comm-member-sessions-more-${KIRO.memberId}`)).toBeNull();
      u3.unmount();

      // 4. MobileCommPage
      Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: 390 });
      render(
        <StudioContext.Provider value={makeStudioMock()}>
          <ToastProvider>
            <MobileCommPage
              projectId={PROJECT_A.id}
              members={[DIRECTOR, KIRO]}
              directorMember={DIRECTOR}
              threads={[]}
              onThreadsChange={vi.fn()}
              onOpenCreateGroup={vi.fn()}
            />
          </ToastProvider>
        </StudioContext.Provider>,
      );
      const mobChildren = await screen.findByTestId(`comm-member-sessions-${KIRO.memberId}`);
      expect(within(mobChildren).getAllByTestId(/^mobile-comm-worker-job-/)).toHaveLength(3);
      const mobMore = within(mobChildren).getByTestId(`mobile-comm-children-more-${KIRO.memberId}`);
      expect(mobMore).toHaveTextContent("查看更多 (9)");
      fireEvent.click(mobMore);
      expect(within(mobChildren).getAllByTestId(/^mobile-comm-worker-job-/)).toHaveLength(8);
      fireEvent.click(within(mobChildren).getByTestId(`mobile-comm-children-more-${KIRO.memberId}`));
      expect(within(mobChildren).getAllByTestId(/^mobile-comm-worker-job-/)).toHaveLength(12);
    });
  });

  describe("R6 Track 3 · Unified chat identity & 36px circular avatars", () => {
    beforeEach(() => {
      window.localStorage.clear();
      vi.restoreAllMocks();
    });

    afterEach(() => {
      cleanup();
    });

    it("renders real custom name 叶凡, subtle roleTitle 制作人, and 36px circular avatar class across all chat streams", async () => {
      // 1. MemberChatView
      const dmMessages: OrgMessage[] = [
        {
          id: "dm-u-1",
          projectId: PROJECT_A.id,
          threadId: "th-dm",
          msgType: "chat",
          subject: "",
          bodyMd: "看看主循环手感",
          payload: {},
          version: 1,
          idempotencyKey: "idem-u-1",
          authorKind: "human",
          authorUserId: CUSTOM_USER.id,
          authorMemberId: OWNER_MEMBER.memberId,
          authorDisplayName: "制作人",
          replyToMessageId: null,
          workItemId: null,
          hopCount: 0,
          createdAt: NOW - 2 * MIN,
        },
        {
          id: "dm-b-1",
          projectId: PROJECT_A.id,
          threadId: "th-dm",
          msgType: "chat",
          subject: "",
          bodyMd: "正在分析输入缓冲",
          payload: {},
          version: 1,
          idempotencyKey: "idem-b-1",
          authorKind: "bot",
          authorUserId: null,
          authorMemberId: KIRO.memberId,
          authorDisplayName: KIRO.displayName,
          replyToMessageId: null,
          workItemId: null,
          hopCount: 0,
          createdAt: NOW - MIN,
        },
      ];
      vi.spyOn(api, "listOrgThreadMessages").mockResolvedValue({
        thread: makeThread({ id: "th-dm" }) as never,
        messages: dmMessages,
      });

      const uMember = render(
        <StudioContext.Provider value={makeStudioMock()}>
          <MemberChatView
            projectId={PROJECT_A.id}
            member={KIRO}
            sessions={[makeThread({ id: "th-dm" })]}
            activeThreadId="th-dm"
          />
        </StudioContext.Provider>,
      );
      const dmUserMsg = await screen.findByTestId("dm-msg-dm-u-1");
      expect(dmUserMsg.querySelector("[data-chat-sender-name]")).toHaveTextContent("叶凡");
      expect(dmUserMsg.querySelector("[data-chat-sender-title]")).toHaveTextContent("制作人");
      const dmUserAvatar = dmUserMsg.querySelector("[data-chat-stream-avatar='true']");
      expect(dmUserAvatar).toHaveClass("gs-chat-stream-avatar");
      expect(dmUserAvatar).toHaveAttribute("data-avatar-shape", "circle");
      const dmBotMsg = screen.getByTestId("dm-msg-dm-b-1");
      expect(dmBotMsg.querySelector("[data-chat-sender-name]")).toHaveTextContent("周程序");
      expect(dmBotMsg.querySelector("[data-chat-sender-title]")).toHaveTextContent("主程序");
      expect(dmBotMsg.querySelector("[data-chat-stream-avatar='true']")).toHaveClass("gs-chat-stream-avatar");
      uMember.unmount();

      // 2. GroupChatView
      const groupThread = makeThread({ id: "th-grp", kind: "channel", title: "战斗群" });
      vi.spyOn(api, "listOrgThreadMessages").mockResolvedValue({
        thread: groupThread as never,
        messages: dmMessages.map((m) => ({ ...m, threadId: "th-grp" })),
      });
      const uGroup = render(
        <StudioContext.Provider value={makeStudioMock()}>
          <GroupChatView
            projectId={PROJECT_A.id}
            thread={groupThread}
            members={[OWNER_MEMBER, KIRO]}
          />
        </StudioContext.Provider>,
      );
      const grpUserMsg = await screen.findByTestId("group-msg-dm-u-1");
      expect(grpUserMsg.querySelector("[data-chat-sender-name]")).toHaveTextContent("叶凡");
      expect(grpUserMsg.querySelector("[data-chat-sender-title]")).toHaveTextContent("制作人");
      expect(grpUserMsg.querySelector("[data-chat-stream-avatar='true']")).toHaveClass("gs-chat-stream-avatar");
      const grpBotMsg = screen.getByTestId("group-msg-dm-b-1");
      expect(grpBotMsg.querySelector("[data-chat-stream-avatar='true']")).toHaveClass("gs-chat-stream-avatar");
      uGroup.unmount();

      // 3. ThreadRepliesPane
      vi.spyOn(api, "listOrgThreadMessages").mockResolvedValue({
        thread: groupThread as never,
        messages: [
          { ...dmMessages[0]!, id: "tr-root", threadId: "th-grp" },
          { ...dmMessages[1]!, id: "tr-rep-1", threadId: "th-grp", replyToMessageId: "tr-root" },
        ],
      });
      vi.spyOn(api, "listProjectOrgMembers").mockResolvedValue({
        members: [OWNER_MEMBER, KIRO],
        orgSettings: { orgMode: "team", autoCreateItemForL1Tickets: false },
        effectivePermissions: PERMS,
      });
      vi.spyOn(api, "listWorkItems").mockResolvedValue({ items: [] });
      const uThread = render(
        <StudioContext.Provider value={makeStudioMock()}>
          <ThreadRepliesPane
            tab={{ id: "t1", kind: "org_thread", singletonKey: "t1", payload: { projectId: PROJECT_A.id, threadId: "th-grp", rootMessageId: "tr-root" }, openedAt: NOW }}
            payload={{ projectId: PROJECT_A.id, threadId: "th-grp", rootMessageId: "tr-root" }}
            active={true}
            wide={false}
            isMobileViewport={false}
            openPane={() => "t1"}
            updateTab={vi.fn()}
            closeTab={vi.fn()}
            closeDock={vi.fn()}
            toggleWide={vi.fn()}
          />
        </StudioContext.Provider>,
      );
      const replyEl = await screen.findByTestId("thread-reply-item-tr-rep-1");
      expect(replyEl.querySelector("[data-chat-stream-avatar='true']")).toHaveClass("gs-chat-stream-avatar");
      expect(replyEl.querySelector("[data-chat-sender-name]")).toHaveTextContent("周程序");
      uThread.unmount();

      // 4. WorkerLiveChatPanel
      const workerEntries: WorkerStreamEntry[] = [
        {
          id: "w-u-1",
          ticketId: "tkt-1",
          assignmentId: "asg-1",
          seq: 1,
          role: "user",
          kind: "user_prompt",
          subject: "message",
          body: "优先优化帧率",
          streaming: false,
          createdAt: NOW - 2 * MIN,
          updatedAt: NOW - 2 * MIN,
        },
        {
          id: "w-a-1",
          ticketId: "tkt-1",
          assignmentId: "asg-1",
          seq: 2,
          role: "assistant",
          kind: "assistant_message",
          subject: "message",
          body: "已开始分析 GC 热点",
          streaming: false,
          createdAt: NOW - MIN,
          updatedAt: NOW - MIN,
        },
      ];
      const uWorker = render(
        <StudioContext.Provider value={makeStudioMock()}>
          <WorkerLiveChatPanel
            projectId={PROJECT_A.id}
            variant="canvas"
            hideHeaderContext
            taskTitle="帧率优化"
            roleLabel="UI"
            jobStatus="running"
            entries={workerEntries}
            rawLogs={[]}
            loading={false}
            showRawLogs={false}
            onToggleRawLogs={vi.fn()}
            onRefresh={vi.fn()}
            liveActivity={null}
            canSendMessage={true}
            cannotSendReason={null}
            showComposer={false}
            draftText=""
            onDraftChange={vi.fn()}
            interruptMode={false}
            onInterruptModeChange={vi.fn()}
            sending={false}
            onSend={vi.fn()}
          />
        </StudioContext.Provider>,
      );
      const workerUser = screen.getByTestId("worker-user-msg-w-u-1");
      expect(workerUser.querySelector("[data-chat-stream-avatar='true']")).toBeNull();
      expect(workerUser.querySelector("[data-chat-sender-name]")).toBeNull();
      expect(workerUser.querySelector("[data-chat-sender-title]")).toBeNull();
      const workerAst = screen.getByTestId("worker-assistant-msg-w-a-1");
      expect(workerAst.querySelector("[data-chat-stream-avatar='true']")).toBeNull();
      expect(workerAst.querySelector("[data-chat-sender-name]")).toBeNull();
      expect(workerAst).not.toHaveTextContent("执行代理");
      expect(workerAst).not.toHaveTextContent("UI Worker");
      uWorker.unmount();

      // 5. TaskChatPanel
      const taskMessages: Message[] = [
        {
          id: "tm-1",
          taskId: "task-1",
          conversationKind: "task_session",
          senderKind: "human",
          msgType: "chat",
          bodyMd: "补充测试用例",
          payload: {},
          createdAt: NOW - MIN,
        } as unknown as Message,
        {
          id: "tm-2",
          taskId: "task-1",
          conversationKind: "task_session",
          senderKind: "agent",
          msgType: "chat",
          bodyMd: "好的，正在编写",
          payload: {},
          createdAt: NOW,
        } as unknown as Message,
      ];
      vi.spyOn(api, "listTaskMessages").mockResolvedValue({
        conversation: { id: "conv-1", taskId: "task-1", kind: "task_session" } as never,
        items: taskMessages,
        nextCursor: null,
      });
      const uTask = render(
        <StudioContext.Provider value={makeStudioMock()}>
          <TaskChatPanel
            taskId="task-1"
            taskTitle="测试用例"
            taskStatus="in_progress"
            activeRunId={null}
            agentLabel="Codex"
          />
        </StudioContext.Provider>,
      );
      await screen.findByText("补充测试用例");
      const taskUserEl = document.querySelector('[data-task-message-id="tm-1"]')!;
      expect(taskUserEl.querySelector("[data-chat-stream-avatar='true']")).toBeNull();
      expect(taskUserEl.querySelector("[data-chat-sender-name]")).toBeNull();
      const taskAgentEl = document.querySelector('[data-task-message-id="tm-2"]')!;
      expect(taskAgentEl.querySelector("[data-chat-stream-avatar='true']")).toBeNull();
      expect(taskAgentEl).not.toHaveTextContent("执行代理");
      uTask.unmount();

      // 6. ProjectDispatcherChatView
      vi.spyOn(api, "listWorkItems").mockResolvedValue({ items: [] });
      vi.spyOn(api, "listProjectOrgMembers").mockResolvedValue({
        members: [DIRECTOR, OWNER_MEMBER],
        orgSettings: { orgMode: "team", autoCreateItemForL1Tickets: false },
        effectivePermissions: PERMS,
      });
      vi.spyOn(api, "getMemberProfile").mockResolvedValue({
        member: { id: DIRECTOR.memberId, kind: "bot", slug: "dir", displayName: "星领", roleProfileId: "", userId: null, preferredRunnerId: null, agentOverride: {}, avatar: DIRECTOR.avatar, sourceTemplateId: null, sourceTemplateVersion: null, isActive: true },
        projectMember: DIRECTOR,
        profile: { memberId: DIRECTOR.memberId, behaviorProfile: "coordinator", charterMd: "", neverRules: [], readScope: { tier: "R1", allowedDocGlobs: [] }, memoryPolicy: {} as never, turnModelPrefs: {}, dispatchPrefs: {}, recommendedSkillIds: [], sandboxPolicy: {} as never, autonomy: "key_decisions", budget: {}, profileVersion: 1, isPaused: false, pausedReason: null, createdByMemberId: null, createdAt: NOW, updatedAt: NOW },
        isDirector: true,
        latestRevision: null,
      });
      vi.spyOn(api, "getProjectDispatch").mockResolvedValue({
        thread: { projectId: PROJECT_A.id, status: "idle" } as never,
        messages: [
          {
            id: "pd-u-1",
            projectId: PROJECT_A.id,
            role: "user",
            kind: "text",
            contentMd: "推进战斗调优",
            payload: {},
            status: "sent",
            decisionChoice: null,
            authorDisplayName: "制作人",
            createdAt: NOW - MIN,
            resolvedAt: null,
          },
          {
            id: "pd-a-1",
            projectId: PROJECT_A.id,
            role: "dispatcher",
            kind: "text",
            contentMd: "已收到，正在安排",
            payload: {},
            status: "sent",
            decisionChoice: null,
            createdAt: NOW,
            resolvedAt: null,
          },
        ],
        jobs: [],
        skills: [],
        messagePagination: { totalCount: 2, hasMoreOlder: false, hasMoreNewer: false, oldestCursor: null, newestCursor: null },
        userMessageOutline: [],
      });
      const uProj = render(
        <StudioContext.Provider value={makeStudioMock({ projectViewMode: "chat" })}>
          <ProjectDispatcherChatView projectId={PROJECT_A.id} />
        </StudioContext.Provider>,
      );
      await screen.findByText("推进战斗调优");
      const pdUserEl = document.querySelector('[data-message-id="pd-u-1"]')!;
      expect(pdUserEl.querySelector("[data-chat-sender-name]")).toHaveTextContent("叶凡");
      expect(pdUserEl.querySelector("[data-chat-sender-title]")).toHaveTextContent("制作人");
      expect(pdUserEl.querySelector("[data-chat-stream-avatar='true']")).toHaveClass("gs-chat-stream-avatar");
      expect(pdUserEl).toHaveAttribute("data-quote-source-label", "叶凡消息");
      const pdAstEl = document.querySelector('[data-message-id="pd-a-1"]')!;
      expect(pdAstEl.querySelector("[data-chat-stream-avatar='true']")).toHaveClass("gs-chat-stream-avatar");
      uProj.unmount();

      // 7. StudioGlobalDispatcherChatView
      vi.spyOn(api, "getGlobalDispatch").mockResolvedValue({
        thread: { id: "gt-1", status: "idle", updatedAt: NOW } as never,
        messages: [
          {
            id: "gd-u-1",
            role: "user",
            kind: "text",
            contentMd: "巡检全部项目",
            payload: {},
            targetProjectIds: [],
            linkedProjectId: null,
            linkedProjectMessageId: null,
            status: "sent",
            decisionChoice: null,
            createdAt: NOW - MIN,
            resolvedAt: null,
          },
          {
            id: "gd-a-1",
            role: "dispatcher",
            kind: "text",
            contentMd: "全项目运行正常",
            payload: {},
            targetProjectIds: [],
            linkedProjectId: null,
            linkedProjectMessageId: null,
            status: "sent",
            decisionChoice: null,
            createdAt: NOW,
            resolvedAt: null,
          },
        ],
        messagePagination: { totalCount: 2, hasMoreOlder: false, hasMoreNewer: false, oldestCursor: null, newestCursor: null },
        userMessageOutline: [],
      });
      render(
        <StudioContext.Provider value={makeStudioMock({ selectedProjectId: "all", activeTab: "global_chat" })}>
          <StudioGlobalDispatcherChatView />
        </StudioContext.Provider>,
      );
      const gdUserEl = await screen.findByTestId("global-msg-gd-u-1");
      expect(gdUserEl.querySelector("[data-chat-sender-name]")).toHaveTextContent("叶凡");
      expect(gdUserEl.querySelector("[data-chat-sender-title]")).toHaveTextContent("制作人");
      expect(gdUserEl.querySelector("[data-chat-stream-avatar='true']")).toHaveClass("gs-chat-stream-avatar");
      const gdAstEl = screen.getByTestId("global-msg-gd-a-1");
      expect(gdAstEl.querySelector("[data-chat-stream-avatar='true']")).toHaveClass("gs-chat-stream-avatar");
    });
  });

  describe("R6 Track 3 · Inline conditional brief message card (no pinned top bar)", () => {
    beforeEach(() => {
      window.localStorage.clear();
      vi.restoreAllMocks();
    });

    afterEach(() => {
      cleanup();
    });

    it("evaluates hasSupervisorBriefEvents accurately", () => {
      expect(hasSupervisorBriefEvents(null, [])).toBe(false);
      expect(hasSupervisorBriefEvents(EMPTY_DIGEST, [])).toBe(false);
      expect(hasSupervisorBriefEvents({ ...EMPTY_DIGEST, inProgressCount: 1 }, [])).toBe(true);
      expect(
        hasSupervisorBriefEvents(
          { ...EMPTY_DIGEST, completed: [{ itemId: "w1", number: 1, title: "done", status: "done" }] },
          [],
        ),
      ).toBe(true);
      expect(
        hasSupervisorBriefEvents(
          { ...EMPTY_DIGEST, risksAndBlocked: [{ itemId: "w2", number: 2, title: "risk", status: "blocked" }] },
          [],
        ),
      ).toBe(true);
      const needsItem: NeedsYouItem = {
        id: "work_item:w3",
        source: "work_item",
        projectId: PROJECT_A.id,
        projectName: PROJECT_A.name,
        title: "待拍板",
        summary: "",
        options: [],
        createdAt: NOW,
        respond: vi.fn().mockResolvedValue(undefined),
      };
      expect(hasSupervisorBriefEvents(EMPTY_DIGEST, [needsItem])).toBe(true);
    });

    it("removes pinned top brief bar from header, renders 0 cards when idle, and renders inline message card with 36px supervisor avatar and RightDock links when events exist", () => {
      const openRightDockPane = vi.fn();
      const dockActions = {
        openRightDockPane,
        activateRightDockTab: vi.fn(),
        closeRightDockTab: vi.fn(),
        closeRightDock: vi.fn(),
        openExternalLink: vi.fn(),
      };

      // Quiet state: empty digest + empty needsYou -> 0 cards rendered
      const { rerender } = render(
        <RightDockActionsContext.Provider value={dockActions}>
          <SupervisorReportView
            projectId={PROJECT_A.id}
            directorMember={DIRECTOR}
            initialDigest={EMPTY_DIGEST}
            needsYouItems={[]}
            todaySpendUsd={null}
            chatSlot={<div data-testid="mock-chat-msg">普通聊天消息</div>}
          />
        </RightDockActionsContext.Provider>,
      );
      expect(within(screen.getByTestId("supervisor-report-header")).queryByTestId("supervisor-brief-card")).toBeNull();
      expect(screen.queryByTestId("supervisor-brief-card")).toBeNull();

      // Active state: renders inside scrollable chat stream, NOT in header
      rerender(
        <RightDockActionsContext.Provider value={dockActions}>
          <SupervisorReportView
            projectId={PROJECT_A.id}
            directorMember={DIRECTOR}
            initialDigest={ACTIVE_DIGEST}
            needsYouItems={[]}
            todaySpendUsd={null}
            chatSlot={<div data-testid="mock-chat-msg">普通聊天消息</div>}
          />
        </RightDockActionsContext.Provider>,
      );

      // Item 128 Track 2: SupervisorReportView no longer injects bottom SupervisorBriefCard
      const header = screen.getByTestId("supervisor-report-header");
      expect(within(header).queryByTestId("supervisor-brief-card")).toBeNull();
      expect(header.querySelector(".gs-v2-digest-bar")).toBeNull();
      expect(screen.queryByTestId("supervisor-brief-card")).toBeNull();

      // Standalone SupervisorBriefCard keeps inline placement & RightDock hyperlink behavior
      const activeStandalone = render(
        <RightDockActionsContext.Provider value={dockActions}>
          <SupervisorBriefCard
            projectId={PROJECT_A.id}
            directorMember={DIRECTOR}
            initialDigest={ACTIVE_DIGEST}
            needsYouItems={[]}
            todaySpendUsd={null}
            defaultCollapsed
          />
        </RightDockActionsContext.Provider>,
      );
      const briefCard = within(activeStandalone.container).getByTestId("supervisor-brief-card");
      expect(briefCard).toHaveAttribute("data-brief-placement", "inline-message");
      expect(briefCard.querySelector("[data-chat-stream-avatar='true']")).toHaveClass("gs-chat-stream-avatar");
      expect(briefCard.querySelector("[data-chat-sender-name]")).toHaveTextContent("星领");

      // Expand and verify RightDock hyperlink works
      fireEvent.click(within(activeStandalone.container).getByTestId("supervisor-brief-toggle"));
      fireEvent.click(within(activeStandalone.container).getByRole("button", { name: /WI-101 战斗手感调优/ }));
      expect(openRightDockPane).toHaveBeenCalledWith({
        kind: "work_item",
        payload: { projectId: PROJECT_A.id, itemId: "wi-101" },
      });
      activeStandalone.unmount();

      // Standalone card with quiet digest returns null
      const emptyStandalone = render(
        <SupervisorBriefCard
          projectId={PROJECT_A.id}
          directorMember={DIRECTOR}
          initialDigest={EMPTY_DIGEST}
          needsYouItems={[]}
        />,
      );
      expect(emptyStandalone.container.innerHTML).toBe("");
    });
  });
});

describe("[ui-v3-dm-sessions]", () => {
  const NOW = 1_766_500_000_000;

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

  const DEV_MEMBER: ProjectOrgMember = {
    id: "pm-dev",
    projectId: "p-1",
    memberId: "m-dev",
    kind: "bot",
    slug: "dev-zhou",
    displayName: "周程序",
    userId: null,
    orgRole: "member",
    title: "主程序 Bot",
    reportsToMemberId: null,
    permissions: PERMS,
    notifyPrefs: {},
    avatar: { presetId: "b02" },
    sourceTemplateId: null,
    sourceTemplateVersion: null,
    templateSnapshot: {},
    overrides: {},
    enabled: true,
    isActive: true,
    joinedAt: NOW,
  };

  const SESSIONS: OrgThreadV3[] = [
    {
      id: "dm-1",
      projectId: "p-1",
      kind: "dm",
      title: "WI-211 对象池优化",
      activeTurnStatus: "running",
      unreadCount: 2,
      lastMessagePreview: "600 单位压测 58fps",
      ownerMemberId: null,
      workItemId: null,
      isPrivate: true,
      participants: ["m-owner", "m-dev"],
      version: 1,
      createdByMemberId: "m-owner",
      createdAt: NOW,
      updatedAt: NOW,
    },
    {
      id: "item-2",
      projectId: "p-1",
      kind: "item",
      title: "WI-198 无敌帧修复",
      activeTurnStatus: "completed",
      unreadCount: 0,
      lastMessagePreview: "已关单",
      ownerMemberId: null,
      workItemId: "wi-198",
      isPrivate: false,
      participants: ["m-dev"],
      version: 1,
      createdByMemberId: "m-owner",
      createdAt: NOW - 86_400_000,
      updatedAt: NOW - 86_400_000,
    },
  ];

  describe("MemberSessionList & MemberChatView (1v1 multi-sessions)", () => {
    beforeEach(() => {
      window.localStorage.clear();
      vi.restoreAllMocks();
    });

    afterEach(() => {
      cleanup();
    });

    it("expands member row to show dm + item sessions with status, unread badge, preview, and + 新建会话", () => {
      const onSelectMember = vi.fn();
      const onNewSession = vi.fn();
      const onToggleExpand = vi.fn();

      render(
        <MemberSessionList
          members={[DEV_MEMBER]}
          threadsByMemberId={{ "m-dev": SESSIONS }}
          selectedMemberId="m-dev"
          selectedThreadId="dm-1"
          memberPrefs={{ "m-dev": { expanded: true } }}
          onSelectMember={onSelectMember}
          onNewSession={onNewSession}
          onToggleExpand={onToggleExpand}
          onOpenProfile={vi.fn()}
          onOpenAvatarPicker={vi.fn()}
          onTogglePin={vi.fn()}
          onToggleMute={vi.fn()}
        />,
      );

      expect(screen.getByTestId("comm-member-sessions-m-dev")).toBeTruthy();
      expect(screen.getByTestId("comm-session-row-dm-1").textContent).toContain("WI-211 对象池优化");
      expect(screen.getByTestId("comm-session-row-dm-1").textContent).toContain("运行中");
      expect(screen.getByTestId("comm-session-row-item-2").textContent).toContain("WI-198 无敌帧修复");
      expect(screen.getByTestId("comm-session-row-item-2").textContent).toContain("已结束");
      expect(screen.getByTestId("comm-session-unread-dm-1").textContent).toBe("2");

      fireEvent.click(screen.getByTestId("comm-session-row-item-2"));
      expect(onSelectMember).toHaveBeenCalledWith("m-dev", "item-2");

      fireEvent.click(screen.getByTestId("comm-member-new-session-m-dev"));
      expect(onNewSession).toHaveBeenCalledWith(DEV_MEMBER);
    });

    it("creates new session via header CTA, preserves drafts per session, and opens member_profile dock", async () => {
      const openRightDockPane = vi.fn();
      const onSelectSession = vi.fn();
      const onSessionCreated = vi.fn();

      vi.spyOn(api, "listOrgThreadMessages").mockResolvedValue({
        thread: SESSIONS[0]!,
        messages: [],
      });
      vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
        const url = typeof input === "string" ? input : input.toString();
        if (url.includes("/org/missions")) {
          return new Response(JSON.stringify({ missions: [] }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        return new Response(
          JSON.stringify({
            thread: { ...SESSIONS[0]!, id: "dm-new", title: "与周程序的新会话" },
          }),
          { status: 201, headers: { "Content-Type": "application/json" } },
        );
      });

      const { rerender } = render(
        <RightDockActionsContext.Provider value={{ openRightDockPane, activateRightDockTab: vi.fn(), closeRightDockTab: vi.fn(), closeRightDock: vi.fn(), openExternalLink: vi.fn() }}>
          <MemberChatView
            projectId="p-1"
            member={DEV_MEMBER}
            sessions={SESSIONS}
            activeThreadId="dm-1"
            onSelectSession={onSelectSession}
            onSessionCreated={onSessionCreated}
          />
        </RightDockActionsContext.Provider>,
      );

      // Save draft on session dm-1
      const input = screen.getByTestId("member-chat-input") as HTMLTextAreaElement;
      fireEvent.change(input, { target: { value: "保留这段压测笔记" } });

      // Switch to item-2 -> separate empty draft
      rerender(
        <RightDockActionsContext.Provider value={{ openRightDockPane, activateRightDockTab: vi.fn(), closeRightDockTab: vi.fn(), closeRightDock: vi.fn(), openExternalLink: vi.fn() }}>
          <MemberChatView
            projectId="p-1"
            member={DEV_MEMBER}
            sessions={SESSIONS}
            activeThreadId="item-2"
            onSelectSession={onSelectSession}
            onSessionCreated={onSessionCreated}
          />
        </RightDockActionsContext.Provider>,
      );
      expect((screen.getByTestId("member-chat-input") as HTMLTextAreaElement).value).toBe("");

      // Switch back to dm-1 -> draft restored
      rerender(
        <RightDockActionsContext.Provider value={{ openRightDockPane, activateRightDockTab: vi.fn(), closeRightDockTab: vi.fn(), closeRightDock: vi.fn(), openExternalLink: vi.fn() }}>
          <MemberChatView
            projectId="p-1"
            member={DEV_MEMBER}
            sessions={SESSIONS}
            activeThreadId="dm-1"
            onSelectSession={onSelectSession}
            onSessionCreated={onSessionCreated}
          />
        </RightDockActionsContext.Provider>,
      );
      expect((screen.getByTestId("member-chat-input") as HTMLTextAreaElement).value).toBe(
        "保留这段压测笔记",
      );

      // Open profile right dock via leading avatar button
      fireEvent.click(screen.getByTestId("member-chat-leading-profile-btn"));
      expect(openRightDockPane).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: "member_profile",
          payload: expect.objectContaining({
            projectId: "p-1",
            memberId: "m-dev",
            initialTab: "profile",
          }),
        }),
      );

      // Create new session via title menu
      fireEvent.click(screen.getByTestId("member-chat-title-trigger"));
      fireEvent.click(await screen.findByTestId("member-chat-menu-new-session"));
      await waitFor(() => {
        expect(onSessionCreated).toHaveBeenCalled();
        expect(onSelectSession).toHaveBeenCalledWith("dm-new");
      });
    });
  });
});

describe("[ui-v3-groups]", () => {
  const NOW = 1_766_500_000_000;

  const PERMS: OrgProjectPermissionsMap = {
    message: true,
    edit_items: true,
    claim: true,
    plan_schedule: false,
    manage_timeline: false,
    assign: false,
    dispatch: false,
    approve_merge: true,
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

  const MEMBERS: ProjectOrgMember[] = [
    {
      id: "pm-1",
      projectId: "p-1",
      memberId: "m-dev",
      kind: "bot",
      slug: "dev-zhou",
      displayName: "周程序",
      userId: null,
      orgRole: "member",
      title: "主程序 Bot",
      reportsToMemberId: null,
      permissions: PERMS,
      notifyPrefs: {},
      avatar: { presetId: "b02" },
      sourceTemplateId: null,
      sourceTemplateVersion: null,
      templateSnapshot: {},
      overrides: {},
      enabled: true,
      isActive: true,
      joinedAt: NOW,
    },
    {
      id: "pm-2",
      projectId: "p-1",
      memberId: "m-lin",
      kind: "human",
      slug: "lin-ce",
      displayName: "林策",
      userId: "u-lin",
      orgRole: "member",
      title: "协作成员",
      reportsToMemberId: null,
      permissions: PERMS,
      notifyPrefs: {},
      avatar: { presetId: "h03" },
      sourceTemplateId: null,
      sourceTemplateVersion: null,
      templateSnapshot: {},
      overrides: {},
      enabled: true,
      isActive: true,
      joinedAt: NOW,
    },
  ];

  const GROUP_THREAD: OrgThreadV3 = {
    id: "th-grp-1",
    projectId: "p-1",
    kind: "channel",
    title: "M2 核心战斗协作",
    description: "合成数值与压测",
    settings: { mentionOnly: true },
    ownerMemberId: null,
    workItemId: null,
    isPrivate: false,
    participants: ["m-dev", "m-lin"],
    version: 1,
    createdByMemberId: "m-lin",
    createdAt: NOW,
    updatedAt: NOW,
  };

  describe("lib/api-v3/threads client contract", () => {
    afterEach(() => {
      vi.restoreAllMocks();
    });

    it("sends query params and defensively filters client-side on listThreads", async () => {
      const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
        makeJsonResponse({
          threads: [
            { ...GROUP_THREAD, id: "t-chan", kind: "channel", participants: ["m-dev"] },
            { ...GROUP_THREAD, id: "t-dm-dev", kind: "dm", participants: ["m-dev"], updatedAt: NOW + 10 },
            { ...GROUP_THREAD, id: "t-dm-other", kind: "dm", participants: ["m-other"] },
            { ...GROUP_THREAD, id: "t-arch", kind: "dm", participants: ["m-dev"], archivedAt: NOW },
          ],
        }),
      );

      const res = await listThreads("p-1", { memberId: "m-dev", kinds: ["dm"] });
      const calledUrl = String(fetchSpy.mock.calls[0]![0]);
      expect(calledUrl).toContain("memberId=m-dev");
      expect(calledUrl).toContain("kinds=dm");
      expect(res.map((t) => t.id)).toEqual(["t-dm-dev"]);
    });

    it("creates group with explicit mentionOnly:true, updates thread with addParticipants/expectedVersion, archives and restores via P3-B routes, and creates member session", async () => {
      const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
        const url = String(input);
        const method = init?.method ?? "GET";
        if (method === "POST" && url.endsWith("/org/threads")) {
          const body = JSON.parse(String(init?.body ?? "{}"));
          return makeJsonResponse({
            thread: { ...GROUP_THREAD, ...body, id: "th-new" },
          }, 201);
        }
        if (method === "PATCH" && url.includes("/org/threads/th-grp-1")) {
          const body = JSON.parse(String(init?.body ?? "{}"));
          return makeJsonResponse({ thread: { ...GROUP_THREAD, ...body } });
        }
        if (method === "POST" && url.endsWith("/org/threads/th-grp-1/archive")) {
          return makeJsonResponse({ thread: { ...GROUP_THREAD, archivedAt: NOW } });
        }
        if (method === "POST" && url.endsWith("/org/threads/th-grp-1/restore")) {
          return makeJsonResponse({ thread: { ...GROUP_THREAD, archivedAt: null } });
        }
        return makeJsonResponse({});
      });

      const created = await createGroup("p-1", {
        title: "数值评审",
        description: "讨论平衡",
        participants: ["m-dev"],
      });
      expect(created.id).toBe("th-new");
      expect(created.settings?.mentionOnly).toBe(true);
      const createCallBody = JSON.parse(String(fetchSpy.mock.calls[0]?.[1]?.body ?? "{}"));
      expect(createCallBody.settings).toEqual({ mentionOnly: true });

      const updated = await updateThread("p-1", "th-grp-1", {
        title: "新名称",
        addParticipants: ["m-art"],
        expectedVersion: 2,
      });
      expect(updated.title).toBe("新名称");
      const patchCallBody = JSON.parse(String(fetchSpy.mock.calls[1]?.[1]?.body ?? "{}"));
      expect(patchCallBody).toMatchObject({
        title: "新名称",
        addParticipants: ["m-art"],
        expectedVersion: 2,
      });

      const archived = await archiveThread("p-1", "th-grp-1");
      expect(archived.archived).toBe(true);
      expect(archived.thread?.archivedAt).toBe(NOW);
      expect(
        fetchSpy.mock.calls.some(
          ([u, init]) => String(u).endsWith("/org/threads/th-grp-1/archive") && init?.method === "POST",
        ),
      ).toBe(true);

      const restored = await restoreThread("p-1", "th-grp-1");
      expect(restored.archivedAt).toBeNull();
      expect(
        fetchSpy.mock.calls.some(
          ([u, init]) => String(u).endsWith("/org/threads/th-grp-1/restore") && init?.method === "POST",
        ),
      ).toBe(true);

      const dm = await createMemberSession("p-1", "m-dev", "压测排查", "m-owner");
      expect(dm.kind).toBe("dm");
      expect(dm.participants).toEqual(["m-owner", "m-dev"]);
    });
  });

  describe("Group empty state, CreateGroupModal, GroupChatView, OrgMessageCard & ThreadRepliesPane", () => {
    beforeEach(() => {
      window.localStorage.clear();
      vi.restoreAllMocks();
    });

    afterEach(() => {
      cleanup();
    });

    it("GroupEmptyState fires onCreateGroup", () => {
      const onCreateGroup = vi.fn();
      render(<GroupEmptyState onCreateGroup={onCreateGroup} />);
      fireEvent.click(screen.getByTestId("comm-empty-create-group-btn"));
      expect(onCreateGroup).toHaveBeenCalledTimes(1);
    });

    it("validates CreateGroupModal (required title, <=120 chars, >=1 member, mentionOnly default true)", async () => {
      const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
        makeJsonResponse({ thread: { ...GROUP_THREAD, id: "th-created" } }, 201),
      );
      const onCreated = vi.fn();
      const onClose = vi.fn();

      render(
        <CreateGroupModal
          open
          projectId="p-1"
          members={MEMBERS}
          onCreated={onCreated}
          onClose={onClose}
        />,
      );

      const mentionCheckbox = screen.getByTestId("create-group-mention-only") as HTMLInputElement;
      expect(mentionCheckbox.checked).toBe(true);

      // Empty title keeps submit button disabled (P1-07)
      const submitBtn = screen.getByTestId("create-group-submit-btn");
      expect(submitBtn).toBeDisabled();

      // >120 chars shows inline alert hint and keeps submit disabled
      fireEvent.change(screen.getByTestId("create-group-title-input"), {
        target: { value: "群".repeat(121) },
      });
      expect(await screen.findByTestId("create-group-title-limit-hint")).toHaveTextContent("120");
      expect(submitBtn).toBeDisabled();

      // 0 participants keeps submit disabled
      fireEvent.change(screen.getByTestId("create-group-title-input"), {
        target: { value: "出包验收" },
      });
      expect(submitBtn).toBeDisabled();

      // Valid title + participant enables submit
      fireEvent.click(screen.getByTestId("create-group-member-m-dev"));
      expect(submitBtn).not.toBeDisabled();
      fireEvent.click(submitBtn);
      await waitFor(() => {
        expect(onCreated).toHaveBeenCalledTimes(1);
        expect(onClose).toHaveBeenCalledTimes(1);
      });
      const postBody = JSON.parse(String(fetchSpy.mock.calls[0]![1]?.body));
      expect(postBody).toMatchObject({
        kind: "channel",
        title: "出包验收",
        participants: ["m-dev"],
        settings: { mentionOnly: true },
      });
    });

    it("supports @ autocomplete, reply dock open, draft persistence across remount and send error", async () => {
      const openRightDockPane = vi.fn();
      const rootMsg: OrgMessage = {
        id: "msg-root",
        projectId: "p-1",
        threadId: GROUP_THREAD.id,
        msgType: "chat",
        authorMemberId: "m-dev",
        authorUserId: null,
        authorDisplayName: "周程序",
        authorKind: "bot",
        replyToMessageId: null,
        workItemId: "wi-211",
        subject: "",
        bodyMd: "对象池压测结果 58fps",
        payload: { itemKey: "WI-211", itemTitle: "敌兵波次压测", itemStatus: "in_progress" },
        hopCount: 0,
        idempotencyKey: null,
        version: 1,
        createdAt: NOW,
      };
      const replyMsg: OrgMessage = {
        ...rootMsg,
        id: "msg-reply-1",
        replyToMessageId: "msg-root",
        bodyMd: "低配档上限建议 320",
        workItemId: null,
        payload: {},
      };

      vi.spyOn(api, "listOrgThreadMessages").mockResolvedValue({
        thread: GROUP_THREAD,
        messages: [rootMsg, replyMsg],
      });
      const postSpy = vi
        .spyOn(api, "postOrgThreadMessage")
        .mockRejectedValueOnce(new Error("网络断开"))
        .mockResolvedValue({ message: rootMsg, deliveries: [], deduplicated: false });

      const { unmount } = render(
        <RightDockActionsContext.Provider value={{ openRightDockPane, activateRightDockTab: vi.fn(), closeRightDockTab: vi.fn(), closeRightDock: vi.fn(), openExternalLink: vi.fn() }}>
          <GroupChatView projectId="p-1" thread={GROUP_THREAD} members={MEMBERS} />
        </RightDockActionsContext.Provider>,
      );

      await waitFor(() => expect(screen.getByTestId("group-msg-msg-root")).toBeTruthy());

      // Reply pill opens org_thread dock pane
      fireEvent.click(screen.getByTestId("group-msg-replies-msg-root"));
      expect(openRightDockPane).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: "org_thread",
          payload: expect.objectContaining({
            projectId: "p-1",
            threadId: GROUP_THREAD.id,
            rootMessageId: "msg-root",
          }),
        }),
      );

      // @ autocomplete
      const input = screen.getByTestId("group-chat-input") as HTMLTextAreaElement;
      fireEvent.change(input, { target: { value: "@dev" } });
      expect(await screen.findByTestId("org-mention-autocomplete")).toBeTruthy();
      fireEvent.click(screen.getByTestId("mention-opt-mem:m-dev"));
      expect(input.value).toBe("@dev-zhou ");

      // Draft survives send failure
      fireEvent.change(input, { target: { value: "@dev-zhou 请贴 Diff" } });
      fireEvent.click(screen.getByTestId("group-chat-send-btn"));
      expect(await screen.findByTestId("group-chat-send-error")).toHaveTextContent("网络断开");
      expect(input.value).toBe("@dev-zhou 请贴 Diff");

      // Draft survives unmount/remount
      unmount();
      render(
        <RightDockActionsContext.Provider value={{ openRightDockPane, activateRightDockTab: vi.fn(), closeRightDockTab: vi.fn(), closeRightDock: vi.fn(), openExternalLink: vi.fn() }}>
          <GroupChatView projectId="p-1" thread={GROUP_THREAD} members={MEMBERS} />
        </RightDockActionsContext.Provider>,
      );
      expect((screen.getByTestId("group-chat-input") as HTMLTextAreaElement).value).toBe(
        "@dev-zhou 请贴 Diff",
      );

      fireEvent.click(screen.getByTestId("group-chat-send-btn"));
      await waitFor(() =>
        expect(postSpy).toHaveBeenCalledWith("p-1", GROUP_THREAD.id, {
          msgType: "chat",
          subject: "",
          bodyMd: "@dev-zhou 请贴 Diff",
        }),
      );
    });

    it("OrgMessageCard handles merge approve/discard and degrades cleanly without ticketId", async () => {
      const approveSpy = vi.spyOn(api, "approveTicketMerge").mockResolvedValue({
        mergeItem: {} as never,
      });
      const msgWithTicket: OrgMessage = {
        id: "m-diff-1",
        projectId: "p-1",
        threadId: GROUP_THREAD.id,
        msgType: "chat",
        authorMemberId: "m-dev",
        authorUserId: null,
        replyToMessageId: null,
        workItemId: null,
        subject: "",
        bodyMd: "Diff",
        payload: {
          card: "ticket_merge",
          ticketId: "tk-1",
          taskId: "task-1",
          filePath: "Assets/EnemyWavePool.cs",
          additions: 12,
          deletions: 4,
          diffLines: ["- var x = new List<int>();", "+ _buf.Clear();"],
        },
        hopCount: 0,
        idempotencyKey: null,
        version: 1,
        createdAt: NOW,
      };
      const msgNoTicket: OrgMessage = {
        ...msgWithTicket,
        id: "m-diff-2",
        payload: {
          card: "ticket_merge",
          filePath: "Assets/Wave.cs",
          diffLines: ["+ // no ticket"],
        },
      };

      render(
        <>
          <OrgMessageCard projectId="p-1" message={msgWithTicket} />
          <OrgMessageCard projectId="p-1" message={msgNoTicket} />
        </>,
      );

      fireEvent.click(screen.getByTestId("org-msg-merge-approve-m-diff-1"));
      await waitFor(() => expect(approveSpy).toHaveBeenCalledWith("p-1", "tk-1"));

      expect(screen.queryByTestId("org-msg-merge-approve-m-diff-2")).toBeNull();
      expect(screen.getByTestId("org-msg-diff-card-m-diff-2").textContent).toContain("暂无可审批工单");
    });

    it("OrgMessageCard uses non-directional auxiliary panel fallback copy when diffLines and summary are absent", () => {
      const msgEmpty: OrgMessage = {
        id: "m-diff-empty",
        projectId: "p-1",
        threadId: GROUP_THREAD.id,
        msgType: "chat",
        authorMemberId: "m-dev",
        authorUserId: null,
        replyToMessageId: null,
        workItemId: null,
        subject: "",
        bodyMd: "Diff",
        payload: {
          card: "ticket_merge",
          filePath: "Assets/Empty.cs",
        },
        hopCount: 0,
        idempotencyKey: null,
        version: 1,
        createdAt: NOW,
      };

      render(<OrgMessageCard projectId="p-1" message={msgEmpty} />);
      const cardText = screen.getByTestId("org-msg-diff-card-m-diff-empty").textContent ?? "";
      expect(cardText).toContain("可打开辅助面板查看完整变更或任务报告。");
      expect(cardText).not.toContain("可打开右侧");
    });

    it("ThreadRepliesPane posts reply with replyToMessageId", async () => {
      const rootMsg: OrgMessage = {
        id: "msg-r",
        projectId: "p-1",
        threadId: GROUP_THREAD.id,
        msgType: "chat",
        authorMemberId: "m-dev",
        authorUserId: null,
        authorDisplayName: "周程序",
        authorKind: "bot",
        replyToMessageId: null,
        workItemId: null,
        subject: "",
        bodyMd: "主贴内容",
        payload: {},
        hopCount: 0,
        idempotencyKey: null,
        version: 1,
        createdAt: NOW,
      };
      vi.spyOn(api, "listOrgThreadMessages").mockResolvedValue({
        thread: GROUP_THREAD,
        messages: [rootMsg],
      });
      vi.spyOn(api, "listProjectOrgMembers").mockResolvedValue({
        members: MEMBERS,
        orgSettings: { orgMode: "team", autoCreateItemForL1Tickets: false },
        effectivePermissions: PERMS,
      });
      vi.spyOn(api, "listWorkItems").mockResolvedValue({ items: [] });
      const postSpy = vi.spyOn(api, "postOrgThreadMessage").mockResolvedValue({
        message: { ...rootMsg, id: "msg-r2", replyToMessageId: "msg-r", bodyMd: "收到" },
        deliveries: [],
        deduplicated: false,
      });

      const ctx: RightDockPaneRenderContext<OrgThreadPanePayload> = {
        tab: {
          id: "t-dock",
          kind: "org_thread",
          singletonKey: "org_thread:p-1:th-grp-1:msg-r",
          payload: { projectId: "p-1", threadId: GROUP_THREAD.id, rootMessageId: "msg-r" },
          openedAt: NOW,
        },
        payload: { projectId: "p-1", threadId: GROUP_THREAD.id, rootMessageId: "msg-r" },
        active: true,
        wide: false,
        isMobileViewport: false,
        openPane: () => "t-dock",
        updateTab: vi.fn(),
        closeTab: vi.fn(),
        closeDock: vi.fn(),
        toggleWide: vi.fn(),
      };

      render(<ThreadRepliesPane {...ctx} />);
      await waitFor(() => expect(screen.getByText("主贴内容")).toBeTruthy());

      fireEvent.change(screen.getByTestId("thread-reply-input"), { target: { value: "收到" } });
      fireEvent.click(screen.getByTestId("thread-reply-send-btn"));
      await waitFor(() =>
        expect(postSpy).toHaveBeenCalledWith("p-1", GROUP_THREAD.id, {
          msgType: "chat",
          subject: "",
          bodyMd: "收到",
          replyToMessageId: "msg-r",
        }),
      );
    });
  });
});

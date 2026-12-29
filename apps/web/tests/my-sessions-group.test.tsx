import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  OrgProjectPermissionsMap,
  Project,
  ProjectOrgMember,
  User,
} from "@gamestudio/protocol";
import { api } from "../src/lib/api";
import * as threadsApi from "../src/lib/api-v3/threads";
import type { OrgThreadV3 } from "../src/lib/api-v3/threads";
import * as memberAgentsApi from "../src/lib/api-v3/member-agents";
import type { MemberAgentRecord } from "../src/lib/api-v3/member-agents";
import { resetScopedCommDataCacheForTests } from "../src/lib/v3/use-scoped-comm-data";
import {
  buildChatSidebarModel,
  sliceVisibleChildSessions,
} from "../src/lib/v3/chat-bot-tree";
import type { CommPersonalAgentsItemVM } from "../src/lib/v3/use-comm-tree-view-model";
import { RightDockActionsContext } from "../src/lib/right-dock";
import { StudioContext, type StudioContextValue } from "../src/lib/store";
import { WorkspaceV3Provider } from "../src/lib/v3/workspace-context";
import {
  getAllProjectsInlineState,
  resetAllProjectsInlineStateForTests,
  setGlobalCommTarget,
} from "../src/lib/v3/workspace-scope";
import { ChatCol2Panel } from "../src/components/v3/shell/col2/ChatCol2Panel";
import { GlobalCommCol2Panel } from "../src/components/v3/global/GlobalCommCol2Panel";
import { MobileMyAgentsRow } from "../src/components/v3/mobile/comm/MobileCommTreeRows";

const NOW = 1_767_000_000_000;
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

const JASON_USER: User = {
  id: "u-jason",
  username: "jason",
  displayName: "Jason",
  roleTitle: "管理员",
  role: "admin",
  permissions: [],
  allProjects: true,
  projectAccess: [],
  isActive: true,
  mustChangePassword: false,
  avatarId: "studio-a-designer-2-redpanda-blueprint",
  avatarTone: "sage",
  createdAt: NOW - 10_000_000,
  updatedAt: NOW - 1_000,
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

const PROJECT_B: Project = {
  id: "p-nebula",
  slug: "nebula",
  name: "星云战纪",
  description: "",
  engineType: "web",
  priority: 2,
  status: "active",
  defaultWorkspaceMode: "git_worktree",
  baseBranch: "main",
  gitRemote: "origin",
  artifactRetentionDays: 30,
  settings: {},
  createdAt: NOW - 9_000_000,
  updatedAt: NOW - 2_000,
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
  slug: "nova",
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

const SELF_JASON = makeMember({
  memberId: "m-jason",
  slug: "jason",
  kind: "human",
  userId: JASON_USER.id,
  displayName: "Jason",
  orgRole: "owner",
  title: "管理员",
  avatar: { presetId: "studio-a-designer-2-redpanda-blueprint", tone: "sage" },
});

const COLLEAGUE_LIN = makeMember({
  memberId: "m-lin",
  slug: "lin",
  kind: "human",
  userId: "u-lin",
  displayName: "林策",
  orgRole: "member",
  title: "关卡策划",
  avatar: { presetId: "h03", tone: "slate" },
});

function makeThread(overrides: Partial<OrgThreadV3>): OrgThreadV3 {
  return {
    id: "grp-1",
    projectId: PROJECT_A.id,
    kind: "channel",
    title: "核心研发群",
    participants: [SELF_JASON.memberId, KIRO.memberId, COLLEAGUE_LIN.memberId],
    ownerMemberId: null,
    workItemId: null,
    isPrivate: false,
    version: 1,
    createdByMemberId: SELF_JASON.memberId,
    createdAt: NOW - 10 * MIN,
    updatedAt: NOW - 5 * MIN,
    archivedAt: null,
    lastMessagePreview: "今晚同步里程碑",
    ...overrides,
  };
}

function makeAgentRecord(overrides: Partial<MemberAgentRecord>): MemberAgentRecord {
  return {
    ticketId: "tkt-my-1",
    title: "我的调研会话",
    status: "running",
    roleLabel: "只读探索",
    taskType: "docs_ops",
    providerId: "claude",
    modelId: "claude-sonnet-4-5",
    modelEffort: null,
    ownerMemberId: SELF_JASON.memberId,
    itemId: null,
    missionId: null,
    batchId: null,
    dependsOnTicketIds: [],
    dependencyProgress: null,
    liveActivity: { phase: "thinking", currentToolTitle: "分析配置表", lastEventAt: NOW - 10_000 },
    reportSummary: null,
    archivedAt: null,
    createdAt: NOW - 5 * MIN,
    updatedAt: NOW - 10_000,
    endedAt: null,
    ...overrides,
  };
}

function makeStudioMock(overrides: Partial<StudioContextValue> = {}): StudioContextValue {
  return {
    authStatus: "authenticated",
    user: JASON_USER,
    currentMemberId: SELF_JASON.memberId,
    producerMemberId: SELF_JASON.memberId,
    projects: [PROJECT_A, PROJECT_B],
    selectedProjectId: PROJECT_A.id,
    activeTab: "chat",
    projectViewMode: "comm",
    members: [],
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
    closeWorkerLiveSession: vi.fn(),
    openKnowledgeDoc: vi.fn(),
    openTaskReport: vi.fn(),
    openCreativeReport: vi.fn(),
    openTaskInspector: vi.fn(),
    openSettings: vi.fn(),
    setProjectKnowledgeCount: vi.fn(),
    setActiveCapabilityRun: vi.fn(),
    setActiveWorkerSessionHeader: vi.fn(),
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
    subscribeWorkerStream: vi.fn(() => () => {}),
    retrySyncNow: vi.fn(),
    ...overrides,
  } as unknown as StudioContextValue;
}

const DOCK_ACTIONS = {
  openRightDockPane: vi.fn(),
  activateRightDockTab: vi.fn(),
  closeRightDockTab: vi.fn(),
  closeRightDock: vi.fn(),
  openExternalLink: vi.fn(),
};

describe("Item 105 · 「我的会话」top-level group & removal of self contact row", () => {
  beforeEach(() => {
    window.localStorage.clear();
    resetScopedCommDataCacheForTests();
    resetAllProjectsInlineStateForTests();
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("removes self contact row, keeps other human colleagues, places 「我的会话」 at top before groups/bots/humans, and keeps zero master group heads", async () => {
    vi.spyOn(api, "listProjectOrgMembers").mockResolvedValue({
      members: [DIRECTOR, KIRO, SELF_JASON, COLLEAGUE_LIN],
      orgSettings: { orgMode: "team", autoCreateItemForL1Tickets: false },
      effectivePermissions: PERMS,
    });
    vi.spyOn(threadsApi, "listThreads").mockResolvedValue([makeThread({})]);
    vi.spyOn(api, "getProjectDispatch").mockResolvedValue({
      thread: { projectId: PROJECT_A.id, status: "idle" } as never,
      messages: [],
      jobs: [],
      skills: [],
    });
    vi.spyOn(memberAgentsApi, "listMemberAgents").mockResolvedValue({
      projectId: PROJECT_A.id,
      memberId: SELF_JASON.memberId,
      agents: [],
    });

    render(
      <StudioContext.Provider value={makeStudioMock()}>
        <WorkspaceV3Provider>
          <RightDockActionsContext.Provider value={DOCK_ACTIONS}>
            <ChatCol2Panel projectId={PROJECT_A.id} project={PROJECT_A} />
          </RightDockActionsContext.Provider>
        </WorkspaceV3Provider>
      </StudioContext.Provider>,
    );

    const panel = await screen.findByTestId("col2-chat-panel");
    const mySection = await screen.findByTestId("col2-chat-group-my-sessions");
    const channelsSection = await screen.findByTestId("col2-chat-group-channels");
    const botsSection = await screen.findByTestId("col2-chat-group-bots");
    const humansSection = await screen.findByTestId("col2-chat-group-humans");

    // Self contact row completely absent; no self avatar/name/role
    expect(screen.queryByTestId(`comm-member-row-${SELF_JASON.memberId}`)).toBeNull();
    expect(screen.queryByTestId("comm-my-agents-row")).toBeNull();
    expect(within(panel).queryByText("Jason")).toBeNull();
    expect(within(panel).queryByText("管理员")).toBeNull();
    expect(mySection.querySelector("[data-avatar-kind]")).toBeNull();

    // Other human colleague stays intact
    expect(await within(humansSection).findByTestId(`comm-member-row-${COLLEAGUE_LIN.memberId}`)).toBeInTheDocument();

    // Strict DOM order: 我的会话 -> 群聊 -> 机器人 -> 其他真人同事
    expect(Boolean(mySection.compareDocumentPosition(channelsSection) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
    expect(Boolean(mySection.compareDocumentPosition(botsSection) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
    expect(Boolean(mySection.compareDocumentPosition(humansSection) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);

    // No .gs-v5-master-group-head inside ChatCol2Panel
    expect(panel.querySelectorAll(".gs-v5-master-group-head")).toHaveLength(0);
  });

  it("renders ultra-clean header + plus only in empty state and opens 「发起我的会话」 modal on click", async () => {
    vi.spyOn(api, "listProjectOrgMembers").mockResolvedValue({
      members: [DIRECTOR, SELF_JASON],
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
    vi.spyOn(memberAgentsApi, "listMemberAgents").mockResolvedValue({
      projectId: PROJECT_A.id,
      memberId: SELF_JASON.memberId,
      agents: [],
    });

    render(
      <StudioContext.Provider value={makeStudioMock()}>
        <WorkspaceV3Provider>
          <RightDockActionsContext.Provider value={DOCK_ACTIONS}>
            <ChatCol2Panel projectId={PROJECT_A.id} project={PROJECT_A} />
          </RightDockActionsContext.Provider>
        </WorkspaceV3Provider>
      </StudioContext.Provider>,
    );

    const mySection = await screen.findByTestId("col2-chat-group-my-sessions");
    const header = within(mySection).getByTestId("comm-my-sessions-header");
    expect(header).toHaveTextContent("我的会话");
    expect(within(mySection).queryByTestId("comm-my-sessions-list")).toBeNull();
    expect(within(mySection).queryByTestId("comm-my-sessions-count")).toBeNull();
    expect(within(mySection).queryByText(/暂无|点击 \+|我的 AI 助手/)).toBeNull();

    const spawnBtn = within(header).getByTestId("comm-my-sessions-spawn-btn");
    expect(spawnBtn).toHaveAttribute("aria-label", "在当前工作区发起新会话");
    expect(spawnBtn).toHaveAttribute("title", "在当前工作区发起新会话");

    fireEvent.click(spawnBtn);
    const modal = await screen.findByTestId("spawn-member-agent-modal");
    expect(within(modal).getByRole("heading", { name: "发起我的会话" })).toBeInTheDocument();
    expect(within(modal).getByTestId("spawn-agent-submit-btn")).toHaveTextContent("发起会话");
    fireEvent.click(within(modal).getByTestId("spawn-agent-tab-batch"));
    expect(within(modal).getByTestId("spawn-agent-submit-btn")).toHaveTextContent("批量发起");
  });

  it("lists my sessions directly with progressive 3 -> +5 expansion and opens session on click", async () => {
    const openWorkerLiveSession = vi.fn();
    const agents: MemberAgentRecord[] = [
      makeAgentRecord({ ticketId: "tkt-run-1", title: "运行中排查", status: "running", updatedAt: NOW }),
      ...Array.from({ length: 5 }, (_, idx) =>
        makeAgentRecord({
          ticketId: `tkt-done-${idx + 1}`,
          title: `历史会话 ${idx + 1}`,
          status: "completed",
          liveActivity: null,
          updatedAt: NOW - (idx + 1) * MIN,
          endedAt: NOW - (idx + 1) * MIN,
        }),
      ),
    ];

    vi.spyOn(api, "listProjectOrgMembers").mockResolvedValue({
      members: [DIRECTOR, SELF_JASON],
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
    vi.spyOn(memberAgentsApi, "listMemberAgents").mockResolvedValue({
      projectId: PROJECT_A.id,
      memberId: SELF_JASON.memberId,
      agents,
    });

    render(
      <StudioContext.Provider value={makeStudioMock({ openWorkerLiveSession })}>
        <WorkspaceV3Provider>
          <RightDockActionsContext.Provider value={DOCK_ACTIONS}>
            <ChatCol2Panel projectId={PROJECT_A.id} project={PROJECT_A} />
          </RightDockActionsContext.Provider>
        </WorkspaceV3Provider>
      </StudioContext.Provider>,
    );

    const list = await screen.findByTestId("comm-my-sessions-list");
    expect(screen.getByTestId("comm-my-sessions-count")).toHaveTextContent("6");
    // 1 running + 2 most recent history visible immediately (no chevron needed)
    expect(within(list).getAllByRole("button").filter((b) => b.getAttribute("data-testid")?.startsWith("col2-chat-worker-"))).toHaveLength(3);
    expect(within(list).getByTestId("col2-chat-worker-tkt-run-1")).toBeInTheDocument();
    expect(within(list).getByTestId("col2-chat-worker-tkt-done-1")).toBeInTheDocument();
    expect(within(list).getByTestId("col2-chat-worker-tkt-done-2")).toBeInTheDocument();
    expect(within(list).queryByTestId("col2-chat-worker-tkt-done-3")).toBeNull();

    const moreBtn = within(list).getByTestId("comm-my-sessions-more");
    expect(moreBtn).toHaveTextContent("查看更多 (3)");
    fireEvent.click(moreBtn);
    await waitFor(() => {
      expect(within(list).getByTestId("col2-chat-worker-tkt-done-5")).toBeInTheDocument();
    });

    fireEvent.click(within(list).getByTestId("col2-chat-worker-tkt-run-1"));
    expect(openWorkerLiveSession).toHaveBeenCalledWith("tkt-run-1", {
      projectId: PROJECT_A.id,
      returnView: "comm",
      replace: false,
      target: "center",
    });
  });

  it("coordinates with filter tabs, active-only filter, and search without matching self user name", async () => {
    const runningAgent = makeAgentRecord({
      ticketId: "tkt-flt-run",
      title: "帧率优化",
      status: "running",
      updatedAt: NOW,
    });
    const doneAgent = makeAgentRecord({
      ticketId: "tkt-flt-done",
      title: "旧记录分析",
      status: "completed",
      liveActivity: null,
      updatedAt: NOW - 2 * MIN,
      endedAt: NOW - 2 * MIN,
    });

    vi.spyOn(api, "listProjectOrgMembers").mockResolvedValue({
      members: [DIRECTOR, SELF_JASON],
      orgSettings: { orgMode: "team", autoCreateItemForL1Tickets: false },
      effectivePermissions: PERMS,
    });
    vi.spyOn(threadsApi, "listThreads").mockResolvedValue([makeThread({})]);
    vi.spyOn(api, "getProjectDispatch").mockResolvedValue({
      thread: { projectId: PROJECT_A.id, status: "idle" } as never,
      messages: [],
      jobs: [],
      skills: [],
    });
    vi.spyOn(memberAgentsApi, "listMemberAgents").mockResolvedValue({
      projectId: PROJECT_A.id,
      memberId: SELF_JASON.memberId,
      agents: [runningAgent, doneAgent],
    });

    render(
      <StudioContext.Provider value={makeStudioMock()}>
        <WorkspaceV3Provider>
          <RightDockActionsContext.Provider value={DOCK_ACTIONS}>
            <ChatCol2Panel projectId={PROJECT_A.id} project={PROJECT_A} />
          </RightDockActionsContext.Provider>
        </WorkspaceV3Provider>
      </StudioContext.Provider>,
    );

    await screen.findByTestId("col2-chat-group-my-sessions");

    // Groups filter hides 我的会话
    fireEvent.click(screen.getByTestId("col2-chat-filter-toggle"));
    fireEvent.click(await screen.findByTestId("col2-chat-filter-groups"));
    expect(screen.queryByTestId("col2-chat-group-my-sessions")).toBeNull();
    expect(screen.getByTestId("col2-chat-group-channels")).toBeInTheDocument();

    // Back to all -> 我的会话 reappears
    fireEvent.click(screen.getByTestId("col2-chat-filter-toggle"));
    fireEvent.click(await screen.findByTestId("col2-chat-filter-all"));
    expect(await screen.findByTestId("col2-chat-group-my-sessions")).toBeInTheDocument();

    // Active-only filters to running session only
    fireEvent.click(screen.getByTestId("col2-chat-filter-toggle"));
    fireEvent.click(await screen.findByTestId("col2-chat-filter-active-only"));
    const list = await screen.findByTestId("comm-my-sessions-list");
    expect(within(list).getByTestId("col2-chat-worker-tkt-flt-run")).toBeInTheDocument();
    expect(within(list).queryByTestId("col2-chat-worker-tkt-flt-done")).toBeNull();

    // Disable active-only and search "Jason" -> 我的会话 is NOT matched by user display name
    fireEvent.click(screen.getByTestId("col2-chat-filter-toggle"));
    fireEvent.click(await screen.findByTestId("col2-chat-filter-active-only"));
    fireEvent.change(screen.getByTestId("col2-search-input"), { target: { value: "Jason" } });
    await waitFor(() => {
      expect(screen.queryByTestId("col2-chat-group-my-sessions")).toBeNull();
    });
  });

  it("renders cross-project 「我的会话」 at the very top of GlobalCommCol2Panel with project selector in spawn modal", async () => {
    const agentA = makeAgentRecord({
      ticketId: "tkt-ga-1",
      title: "跨项目A调研",
      status: "running",
      updatedAt: NOW,
    });
    const agentB = makeAgentRecord({
      ticketId: "tkt-gb-1",
      title: "跨项目B压测",
      status: "completed",
      liveActivity: null,
      updatedAt: NOW - 5 * MIN,
      endedAt: NOW - 5 * MIN,
    });
    const openProjectView = vi.fn();

    vi.spyOn(api, "listProjectOrgMembers").mockImplementation(async (pid) => ({
      members: pid === PROJECT_A.id ? [DIRECTOR, SELF_JASON] : [SELF_JASON],
      orgSettings: { orgMode: "team", autoCreateItemForL1Tickets: false },
      effectivePermissions: PERMS,
    }));
    vi.spyOn(threadsApi, "listThreads").mockResolvedValue([]);
    vi.spyOn(api, "getProjectDispatch").mockResolvedValue({
      thread: { projectId: PROJECT_A.id, status: "idle" } as never,
      messages: [],
      jobs: [],
      skills: [],
    });
    vi.spyOn(memberAgentsApi, "listMemberAgents").mockImplementation(async (pid) => ({
      projectId: pid,
      memberId: SELF_JASON.memberId,
      agents: pid === PROJECT_A.id ? [agentA] : pid === PROJECT_B.id ? [agentB] : [],
    }));
    const spawnSpy = vi.spyOn(memberAgentsApi, "spawnMemberAgents").mockResolvedValue({
      batchId: "b-global",
      missionId: null,
      memberId: SELF_JASON.memberId,
      ticketId: "tkt-gb-new",
      tickets: [{ ticketId: "tkt-gb-new", title: "新星云会话", status: "queued", itemId: null }],
    });

    setGlobalCommTarget({ kind: "global_chat" });
    render(
      <StudioContext.Provider
        value={makeStudioMock({
          selectedProjectId: "all",
          activeTab: "global_chat",
          openProjectView,
        })}
      >
        <WorkspaceV3Provider>
          <RightDockActionsContext.Provider value={DOCK_ACTIONS}>
            <GlobalCommCol2Panel projects={[PROJECT_A, PROJECT_B]} />
          </RightDockActionsContext.Provider>
        </WorkspaceV3Provider>
      </StudioContext.Provider>,
    );

    const panel = await screen.findByTestId("col2-global-comm-panel");
    const mySection = await screen.findByTestId("col2-global-comm-my-sessions");
    const globalGroup = screen.getByTestId("col2-global-comm-group");
    const projectsGroup = screen.getByTestId("col2-global-comm-projects");

    // Top-level order: 我的会话 -> 全局会话 -> 项目会话
    expect(Boolean(mySection.compareDocumentPosition(globalGroup) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
    expect(Boolean(mySection.compareDocumentPosition(projectsGroup) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);

    // Cross-project sessions listed directly with lightweight project labels
    const workerA = await within(mySection).findByTestId(`col2-global-comm-worker-${PROJECT_A.id}-tkt-ga-1`);
    const workerB = await within(mySection).findByTestId(`col2-global-comm-worker-${PROJECT_B.id}-tkt-gb-1`);
    expect(within(workerA).getByTestId("col2-global-comm-worker-project-tkt-ga-1")).toHaveTextContent(PROJECT_A.name);
    expect(within(workerB).getByTestId("col2-global-comm-worker-project-tkt-gb-1")).toHaveTextContent(PROJECT_B.name);

    // Expand PROJECT_A -> no self-contact row inside project tree
    fireEvent.click(screen.getByTestId(`col2-global-comm-project-expand-${PROJECT_A.id}`));
    expect(within(panel).queryByText("Jason")).toBeNull();
    expect(within(panel).queryByText("管理员")).toBeNull();

    // Clicking session stays inline in 全部项目
    fireEvent.click(workerA);
    expect(getAllProjectsInlineState().commTarget).toEqual({
      kind: "project_worker",
      projectId: PROJECT_A.id,
      jobId: "tkt-ga-1",
    });
    expect(openProjectView).not.toHaveBeenCalled();

    // Clicking + opens spawn modal with project selector; selecting PROJECT_B spawns into PROJECT_B
    fireEvent.click(within(mySection).getByTestId("col2-global-comm-my-sessions-spawn-btn"));
    const modal = await screen.findByTestId("spawn-member-agent-modal");
    const projectSelect = within(modal).getByTestId("spawn-agent-project-select");
    fireEvent.click(projectSelect);
    fireEvent.click(await screen.findByRole("option", { name: PROJECT_B.name }));
    fireEvent.change(within(modal).getByTestId("spawn-agent-title-input"), {
      target: { value: "新星云会话" },
    });
    fireEvent.change(within(modal).getByTestId("spawn-agent-mandate-input"), {
      target: { value: "检查星云战纪帧率" },
    });
    fireEvent.click(within(modal).getByTestId("spawn-agent-submit-btn"));

    await waitFor(() => {
      expect(spawnSpy).toHaveBeenCalledWith(
        PROJECT_B.id,
        SELF_JASON.memberId,
        expect.objectContaining({ title: "新星云会话", mandate: "检查星云战纪帧率" }),
      );
      expect(getAllProjectsInlineState().commTarget).toEqual({
        kind: "project_worker",
        projectId: PROJECT_B.id,
        jobId: "tkt-gb-new",
      });
    });
    expect(openProjectView).not.toHaveBeenCalled();
  });

  it("renders MobileMyAgentsRow as minimal 「我的会话」 header + 44x44 plus with zero self avatar or legacy copy", () => {
    const emptyModel = buildChatSidebarModel({
      members: [DIRECTOR, SELF_JASON],
      threads: [],
      jobs: [],
      currentMemberId: SELF_JASON.memberId,
      currentUserId: JASON_USER.id,
      currentUser: JASON_USER,
    });
    expect(emptyModel.humanMembers).toHaveLength(0);
    expect(emptyModel.myAgentsNode).not.toBeNull();

    const onOpenSpawnModal = vi.fn();
    const onSelectWorker = vi.fn();
    const emptyItem: CommPersonalAgentsItemVM = {
      projectId: PROJECT_A.id,
      node: emptyModel.myAgentsNode!,
      prefs: {},
      isExpanded: false,
      canExpand: false,
      hasActiveChildWorker: false,
      timeText: "",
      workerSlice: sliceVisibleChildSessions([], 0, null),
      onToggleExpand: vi.fn(),
      onSelectWorker,
      onExpandMoreWorkers: vi.fn(),
      onOpenSpawnModal,
    };

    const { rerender } = render(
      <MobileMyAgentsRow item={emptyItem} onSelectWorker={onSelectWorker} />,
    );

    const header = screen.getByTestId("mobile-comm-my-sessions-header");
    expect(header).toHaveTextContent("我的会话");
    expect(screen.queryByTestId("mobile-comm-my-sessions-list")).toBeNull();
    expect(document.querySelector("[data-avatar-kind]")).toBeNull();
    expect(screen.queryByText("Jason")).toBeNull();
    expect(screen.queryByText("管理员")).toBeNull();
    expect(screen.queryByText(/我的 AI 助手/)).toBeNull();

    const spawnBtn = within(header).getByTestId("mobile-comm-my-sessions-spawn-btn");
    expect(spawnBtn.className).toContain("h-[44px]");
    expect(spawnBtn.className).toContain("w-[44px]");
    fireEvent.click(spawnBtn);
    expect(onOpenSpawnModal).toHaveBeenCalledTimes(1);

    // Populated state lists sessions directly with progressive expansion
    const populatedModel = buildChatSidebarModel({
      members: [DIRECTOR, SELF_JASON],
      threads: [],
      jobs: [
        {
          id: "tkt-mob-1",
          taskTitle: "移动端排查",
          status: "running",
          ownerMemberId: SELF_JASON.memberId,
          updatedAt: NOW,
        },
        {
          id: "tkt-mob-2",
          taskTitle: "历史记录 A",
          status: "done",
          ownerMemberId: SELF_JASON.memberId,
          updatedAt: NOW - MIN,
        },
        {
          id: "tkt-mob-3",
          taskTitle: "历史记录 B",
          status: "done",
          ownerMemberId: SELF_JASON.memberId,
          updatedAt: NOW - 2 * MIN,
        },
        {
          id: "tkt-mob-4",
          taskTitle: "历史记录 C",
          status: "done",
          ownerMemberId: SELF_JASON.memberId,
          updatedAt: NOW - 3 * MIN,
        },
      ],
      currentMemberId: SELF_JASON.memberId,
      currentUserId: JASON_USER.id,
      currentUser: JASON_USER,
    });
    const entries = populatedModel.myAgentsNode!.workers.map((worker) => ({
      kind: "worker" as const,
      id: worker.id,
      isActive: worker.isRunning,
      timestamp: worker.activityTimestamp ?? 0,
      worker,
    }));
    const onExpandMoreWorkers = vi.fn();
    rerender(
      <MobileMyAgentsRow
        item={{
          ...emptyItem,
          node: populatedModel.myAgentsNode!,
          canExpand: true,
          isExpanded: true,
          workerSlice: sliceVisibleChildSessions(entries, 0, null),
          onExpandMoreWorkers,
        }}
        onSelectWorker={onSelectWorker}
      />,
    );

    const list = screen.getByTestId("mobile-comm-my-sessions-list");
    expect(within(list).getByTestId("mobile-comm-worker-tkt-mob-1")).toBeInTheDocument();
    expect(within(list).queryByTestId("mobile-comm-worker-tkt-mob-4")).toBeNull();
    fireEvent.click(within(list).getByTestId("mobile-comm-my-sessions-more"));
    expect(onExpandMoreWorkers).toHaveBeenCalledTimes(1);
    fireEvent.click(within(list).getByTestId("mobile-comm-worker-tkt-mob-1"));
    expect(onSelectWorker).toHaveBeenCalledWith("tkt-mob-1");
  });
});

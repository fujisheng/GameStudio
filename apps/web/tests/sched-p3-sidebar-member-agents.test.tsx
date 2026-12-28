import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  OrgProjectPermissionsMap,
  Project,
  ProjectOrgMember,
  User,
} from "@gamestudio/protocol";
import { api, type WorkerJob } from "../src/lib/api";
import * as threadsApi from "../src/lib/api-v3/threads";
import type { OrgThreadV3 } from "../src/lib/api-v3/threads";
import * as memberAgentsApi from "../src/lib/api-v3/member-agents";
import {
  listMemberAgents,
  memberAgentRecordToWorkerJobLike,
  spawnMemberAgents,
  type MemberAgentRecord,
} from "../src/lib/api-v3/member-agents";
import {
  buildBotChildSectionSlices,
  buildChatSidebarModel,
} from "../src/lib/v3/chat-bot-tree";
import { resetScopedCommDataCacheForTests } from "../src/lib/v3/use-scoped-comm-data";
import { RightDockActionsContext } from "../src/lib/right-dock";
import { StudioContext, type StudioContextValue } from "../src/lib/store";
import { WorkspaceV3Provider } from "../src/lib/v3/workspace-context";
import {
  getAllProjectsInlineState,
  resetAllProjectsInlineStateForTests,
  setGlobalCommTarget,
} from "../src/lib/v3/workspace-scope";
import { commSelectionStorageKey, readCommSelection } from "../src/lib/v3/workspace-state";
import { ChatCol2Panel } from "../src/components/v3/shell/col2/ChatCol2Panel";
import { GlobalCommCol2Panel } from "../src/components/v3/global/GlobalCommCol2Panel";
import { CommunicationHome } from "../src/components/v3/comm/CommunicationHome";
import { SpawnMemberAgentModal } from "../src/components/v3/comm/SpawnMemberAgentModal";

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

const CUSTOM_USER: User = {
  id: "u-yefan",
  username: "yefan",
  displayName: "叶凡",
  roleTitle: "主策划",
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

const OWNER_MEMBER = makeMember({
  memberId: "m-owner",
  slug: "yefan",
  kind: "human",
  userId: CUSTOM_USER.id,
  displayName: "叶凡",
  orgRole: "owner",
  title: "制作人",
  avatar: { presetId: "studio-a-designer-2-redpanda-blueprint", tone: "sage" },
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

function makeAgentRecord(overrides: Partial<MemberAgentRecord>): MemberAgentRecord {
  return {
    ticketId: "tkt-my-1",
    title: "个人探索任务",
    status: "running",
    roleLabel: "只读探索",
    taskType: "docs_ops",
    providerId: "claude",
    modelId: "claude-sonnet-4-5",
    modelEffort: null,
    ownerMemberId: OWNER_MEMBER.memberId,
    itemId: null,
    missionId: null,
    batchId: null,
    dependsOnTicketIds: [],
    dependencyProgress: null,
    liveActivity: { phase: "thinking", currentToolTitle: "读取策划案", lastEventAt: NOW - 10_000 },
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
    user: CUSTOM_USER,
    currentMemberId: OWNER_MEMBER.memberId,
    producerMemberId: OWNER_MEMBER.memberId,
    projects: [PROJECT_A],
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

function makeJsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("Sched P3-3 · Sidebar layering & human My AI Agents", () => {
  beforeEach(() => {
    window.localStorage.clear();
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: 1440,
    });
    resetScopedCommDataCacheForTests();
    resetAllProjectsInlineStateForTests();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    cleanup();
    resetScopedCommDataCacheForTests();
    resetAllProjectsInlineStateForTests();
  });

  it("wraps GET/POST /api/projects/:projectId/members/:memberId/agents and maps records to WorkerJobLike", async () => {
    const record = makeAgentRecord({
      ticketId: "tkt-api-1",
      title: "检查帧率曲线",
      reportSummary: {
        reportType: "summary",
        executiveSummary: "已定位掉帧热点",
        updatedAt: NOW - 1000,
      },
    });
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (init?.method === "POST") {
        const body = JSON.parse(String(init.body ?? "{}"));
        const items = Array.isArray(body.items) ? body.items : [body];
        return makeJsonResponse(
          {
            batchId: "batch-1",
            missionId: null,
            memberId: OWNER_MEMBER.memberId,
            tickets: items.map((it: { title: string }, idx: number) => ({
              ticketId: `tkt-spawn-${idx + 1}`,
              title: it.title,
              status: "queued",
              itemId: null,
            })),
            ...(Array.isArray(body.items) ? {} : { ticketId: "tkt-spawn-1" }),
          },
          201,
        );
      }
      expect(url).toContain(
        `/api/projects/${encodeURIComponent(PROJECT_A.id)}/members/${encodeURIComponent(OWNER_MEMBER.memberId)}/agents`,
      );
      expect(url).toContain("status=running");
      expect(url).toContain("missionId=mis-1");
      expect(url).toContain("includeArchived=true");
      return makeJsonResponse({
        projectId: PROJECT_A.id,
        memberId: OWNER_MEMBER.memberId,
        agents: [record],
      });
    });

    const listed = await listMemberAgents(PROJECT_A.id, OWNER_MEMBER.memberId, {
      status: "running",
      missionId: "mis-1",
      includeArchived: true,
    });
    expect(listed.agents).toHaveLength(1);
    expect(listed.agents[0]?.ticketId).toBe("tkt-api-1");

    const single = await spawnMemberAgents(PROJECT_A.id, OWNER_MEMBER.memberId, {
      title: "单任务测试",
      mandate: "分析移动输入缓冲",
    });
    expect(single.ticketId).toBe("tkt-spawn-1");

    const batch = await spawnMemberAgents(PROJECT_A.id, OWNER_MEMBER.memberId, {
      items: [
        { title: "任务 A", mandate: "完成 A" },
        { title: "任务 B", mandate: "完成 B" },
      ],
    });
    expect(batch.tickets).toHaveLength(2);
    expect(fetchSpy).toHaveBeenCalledTimes(3);

    const jobLike = memberAgentRecordToWorkerJobLike(record, PROJECT_A.id);
    expect(jobLike).toMatchObject({
      id: "tkt-api-1",
      projectId: PROJECT_A.id,
      taskTitle: "检查帧率曲线",
      status: "running",
      ownerMemberId: OWNER_MEMBER.memberId,
      resultSummary: "已定位掉帧热点",
    });
  });

  it("separates 会话 vs AI Agents cleanly, preserves R6 3->+5 progressive expansion, and unifies supervisor state", async () => {
    const dmThreads: OrgThreadV3[] = Array.from({ length: 4 }, (_, i) =>
      makeThread({
        id: `dm-k-${i + 1}`,
        title: `私聊主题 ${i + 1}`,
        participants: [OWNER_MEMBER.memberId, KIRO.memberId],
        activeTurnStatus: "completed",
        updatedAt: NOW - (i + 1) * MIN,
      }),
    );
    const homeThread = makeThread({
      id: "home-dir",
      kind: "home",
      title: "主管主会话",
      participants: [OWNER_MEMBER.memberId, DIRECTOR.memberId],
      activeTurnStatus: "running",
      unreadCount: 2,
      lastMessagePreview: "正在统筹战斗冲刺任务",
      updatedAt: NOW - 5_000,
    });
    const jobs: WorkerJob[] = [
      ...Array.from({ length: 2 }, (_, i) =>
        makeWorkerJob({
          id: `job-act-${i + 1}`,
          taskTitle: `活跃 Agent ${i + 1}`,
          status: "running",
          updatedAt: NOW - i * 1000,
          finishedAt: null,
        }),
      ),
      ...Array.from({ length: 10 }, (_, i) =>
        makeWorkerJob({
          id: `job-his-${i + 1}`,
          taskTitle: `历史 Agent ${i + 1}`,
          status: "done",
          updatedAt: NOW - (i + 2) * MIN,
          finishedAt: NOW - (i + 2) * MIN,
        }),
      ),
    ];

    // Unit-level assertion on unified supervisor + separate thread/worker slices + myAgents isolation
    const personalJob = memberAgentRecordToWorkerJobLike(
      makeAgentRecord({ ticketId: "tkt-own-99", title: "人类个人 Agent" }),
      PROJECT_A.id,
    );
    const model = buildChatSidebarModel({
      members: [DIRECTOR, KIRO, OWNER_MEMBER],
      threads: [homeThread, ...dmThreads],
      jobs,
      personalAgentJobs: [personalJob],
      supervisorDispatchState: {
        status: "working",
        latestDigest: "调度状态摘要",
        updatedAt: NOW - 15_000,
      },
      currentMemberId: OWNER_MEMBER.memberId,
      currentUserId: CUSTOM_USER.id,
      currentUser: CUSTOM_USER,
      now: NOW,
    });

    const supNode = model.botNodes.find((n) => n.isSupervisor)!;
    expect(supNode.hasRunningActivity).toBe(true);
    expect(supNode.unreadCount).toBe(2);
    expect(supNode.latestSummary).toContain("正在统筹战斗冲刺任务");
    expect(supNode.workers.some((w) => w.id === "tkt-own-99")).toBe(false);
    expect(model.myAgentsNode?.workers.map((w) => w.id)).toEqual(["tkt-own-99"]);
    expect(model.myAgentsNode?.displayName).toBe("叶凡");
    expect(model.myAgentsNode?.roleTitle).toBe("主策划");

    const sections = buildBotChildSectionSlices(dmThreads, model.botNodes[1]!.workers, {
      extraThreadHistory: 0,
      extraWorkerHistory: 0,
    });
    expect(sections.threadSlice.visible).toHaveLength(3);
    expect(sections.threadSlice.hiddenCount).toBe(1);
    expect(sections.workerSlice.visible).toHaveLength(3);
    expect(sections.workerSlice.hiddenCount).toBe(9);

    vi.spyOn(api, "listProjectOrgMembers").mockResolvedValue({
      members: [DIRECTOR, KIRO, OWNER_MEMBER],
      orgSettings: { orgMode: "team", autoCreateItemForL1Tickets: false },
      effectivePermissions: PERMS,
    });
    vi.spyOn(threadsApi, "listThreads").mockResolvedValue([homeThread, ...dmThreads]);
    vi.spyOn(api, "getProjectDispatch").mockResolvedValue({
      thread: { projectId: PROJECT_A.id, status: "working" } as never,
      messages: [],
      jobs,
      skills: [],
    });
    vi.spyOn(memberAgentsApi, "listMemberAgents").mockResolvedValue({
      projectId: PROJECT_A.id,
      memberId: OWNER_MEMBER.memberId,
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
    expect(panel.querySelectorAll(".gs-v5-master-group-head")).toHaveLength(0);
    expect(within(panel).queryByText("机器人")).toBeNull();
    expect(within(panel).queryByText("协作成员")).toBeNull();
    expect(within(panel).queryByText("群聊")).toBeNull();

    const kiroChildren = await screen.findByTestId(`comm-member-sessions-${KIRO.memberId}`);
    expect(within(kiroChildren).getByTestId(`comm-member-threads-label-${KIRO.memberId}`)).toHaveTextContent("会话");
    expect(within(kiroChildren).getByTestId(`comm-member-agents-label-${KIRO.memberId}`)).toHaveTextContent("AI Agents");

    // Independent R6 pagination for threads (3 -> 4) and AI Agents (3 -> 8 -> 12)
    expect(within(kiroChildren).getAllByTestId(/^comm-session-row-dm-k-/)).toHaveLength(3);
    fireEvent.click(within(kiroChildren).getByTestId(`comm-threads-more-${KIRO.memberId}`));
    expect(within(kiroChildren).getAllByTestId(/^comm-session-row-dm-k-/)).toHaveLength(4);
    expect(within(kiroChildren).queryByTestId(`comm-threads-more-${KIRO.memberId}`)).toBeNull();

    expect(within(kiroChildren).getAllByTestId(/^col2-chat-worker-job-/)).toHaveLength(3);
    const moreAgentsBtn = within(kiroChildren).getByTestId(`comm-children-more-${KIRO.memberId}`);
    expect(moreAgentsBtn).toHaveTextContent("查看更多 (9)");
    fireEvent.click(moreAgentsBtn);
    expect(within(kiroChildren).getAllByTestId(/^col2-chat-worker-job-/)).toHaveLength(8);
    expect(within(kiroChildren).getByTestId(`comm-children-more-${KIRO.memberId}`)).toHaveTextContent("查看更多 (4)");
    fireEvent.click(within(kiroChildren).getByTestId(`comm-children-more-${KIRO.memberId}`));
    expect(within(kiroChildren).getAllByTestId(/^col2-chat-worker-job-/)).toHaveLength(12);
    expect(within(kiroChildren).queryByTestId(`comm-children-more-${KIRO.memberId}`)).toBeNull();
  });

  it("fixes single-project Supervisor child session and child AI Agent highlighting", async () => {
    const supSession = makeThread({
      id: "th-sup-sub",
      title: "主管专题讨论",
      participants: [OWNER_MEMBER.memberId, DIRECTOR.memberId],
      updatedAt: NOW - 2 * MIN,
    });
    const supWorker = makeWorkerJob({
      id: "job-sup-1",
      taskTitle: "主管子 Agent",
      ownerMemberId: DIRECTOR.memberId,
      status: "running",
      updatedAt: NOW - 10_000,
      finishedAt: null,
    });

    vi.spyOn(api, "listProjectOrgMembers").mockResolvedValue({
      members: [DIRECTOR, OWNER_MEMBER],
      orgSettings: { orgMode: "team", autoCreateItemForL1Tickets: false },
      effectivePermissions: PERMS,
    });
    vi.spyOn(threadsApi, "listThreads").mockResolvedValue([supSession]);
    vi.spyOn(api, "getProjectDispatch").mockResolvedValue({
      thread: { projectId: PROJECT_A.id, status: "working" } as never,
      messages: [],
      jobs: [supWorker],
      skills: [],
    });
    vi.spyOn(memberAgentsApi, "listMemberAgents").mockResolvedValue({
      projectId: PROJECT_A.id,
      memberId: OWNER_MEMBER.memberId,
      agents: [],
    });

    const { rerender } = render(
      <StudioContext.Provider value={makeStudioMock()}>
        <WorkspaceV3Provider>
          <RightDockActionsContext.Provider value={DOCK_ACTIONS}>
            <ChatCol2Panel projectId={PROJECT_A.id} project={PROJECT_A} />
          </RightDockActionsContext.Provider>
        </WorkspaceV3Provider>
      </StudioContext.Provider>,
    );

    const supSubRow = await screen.findByTestId("comm-session-row-th-sup-sub");
    fireEvent.click(supSubRow);

    await waitFor(() => {
      expect(readCommSelection(PROJECT_A.id)).toEqual({
        kind: "member",
        memberId: DIRECTOR.memberId,
        threadId: "th-sup-sub",
      });
      expect(screen.getByTestId("comm-session-row-th-sup-sub")).toHaveAttribute("data-active", "true");
      expect(screen.getByTestId(`col2-chat-bot-main-${DIRECTOR.memberId}`)).toHaveAttribute(
        "data-active",
        "false",
      );
    });

    // Focused worker highlights the Supervisor's child AI Agent row
    rerender(
      <StudioContext.Provider value={makeStudioMock({ focusedWorkerSessionJobId: "job-sup-1" })}>
        <WorkspaceV3Provider>
          <RightDockActionsContext.Provider value={DOCK_ACTIONS}>
            <ChatCol2Panel projectId={PROJECT_A.id} project={PROJECT_A} />
          </RightDockActionsContext.Provider>
        </WorkspaceV3Provider>
      </StudioContext.Provider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId("col2-chat-worker-job-sup-1")).toHaveAttribute("data-active", "true");
      expect(screen.getByTestId(`col2-chat-bot-main-${DIRECTOR.memberId}`)).toHaveAttribute(
        "data-active",
        "false",
      );
    });
  });

  it("renders human 我的 AI Agents equal entry with real identity, circular avatar, no supervisor double-count, and + spawn flow", async () => {
    const existingPersonalAgent = makeAgentRecord({
      ticketId: "tkt-my-existing",
      title: "检查武器数值曲线",
      status: "running",
    });
    const spawnedAgent = makeAgentRecord({
      ticketId: "tkt-my-new",
      title: "分析关卡波次节奏",
      status: "queued",
      updatedAt: NOW,
    });
    const openWorkerLiveSession = vi.fn();

    vi.spyOn(api, "listProjectOrgMembers").mockResolvedValue({
      members: [DIRECTOR, OWNER_MEMBER],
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
    const listSpy = vi
      .spyOn(memberAgentsApi, "listMemberAgents")
      .mockResolvedValueOnce({
        projectId: PROJECT_A.id,
        memberId: OWNER_MEMBER.memberId,
        agents: [existingPersonalAgent],
      })
      .mockResolvedValue({
        projectId: PROJECT_A.id,
        memberId: OWNER_MEMBER.memberId,
        agents: [spawnedAgent, existingPersonalAgent],
      });
    const spawnSpy = vi.spyOn(memberAgentsApi, "spawnMemberAgents").mockResolvedValue({
      batchId: "batch-my-1",
      missionId: null,
      memberId: OWNER_MEMBER.memberId,
      ticketId: spawnedAgent.ticketId,
      tickets: [
        {
          ticketId: spawnedAgent.ticketId,
          title: spawnedAgent.title,
          status: "queued",
          itemId: null,
        },
      ],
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

    const myRow = await screen.findByTestId("comm-my-agents-row");
    expect(screen.queryByTestId("col2-chat-group-humans")).toBeNull();
    expect(within(myRow).getByTestId("comm-my-agents-name")).toHaveTextContent("叶凡");
    expect(within(myRow).getByTestId("comm-my-agents-role")).toHaveTextContent("主策划");
    expect(within(myRow).getByTestId("comm-my-agents-name").textContent).not.toBe("制作人");

    const avatar = myRow.querySelector('[data-avatar-kind="human"]') as HTMLElement;
    expect(avatar).not.toBeNull();
    expect(avatar).toHaveAttribute("data-avatar-shape", "circle");
    expect(avatar.className).toContain("h-[40px]");
    expect(avatar.className).toContain("w-[40px]");
    expect(avatar.className).toContain("rounded-full");
    expect(myRow.querySelector('[data-avatar-identity-badge="bot"]')).toBeNull();

    // Personal agent shows under 我的 AI Agents, NOT under Supervisor
    const myChildren = await screen.findByTestId("comm-my-agents-children");
    expect(within(myChildren).getByTestId("col2-chat-worker-tkt-my-existing")).toBeInTheDocument();
    const supChildren = screen.queryByTestId("col2-chat-supervisor-children");
    expect(supChildren ? within(supChildren).queryByTestId("col2-chat-worker-tkt-my-existing") : null).toBeNull();

    // Click + to open SpawnMemberAgentModal and submit
    fireEvent.click(within(myRow).getByTestId("comm-my-agents-spawn-btn"));
    expect(await screen.findByTestId("spawn-member-agent-modal")).toBeInTheDocument();
    fireEvent.change(screen.getByTestId("spawn-agent-title-input"), {
      target: { value: "分析关卡波次节奏" },
    });
    fireEvent.change(screen.getByTestId("spawn-agent-mandate-input"), {
      target: { value: "检查前 10 分钟敌人刷怪密度与掉落节奏" },
    });
    fireEvent.click(screen.getByTestId("spawn-agent-submit-btn"));

    await waitFor(() => {
      expect(spawnSpy).toHaveBeenCalledWith(
        PROJECT_A.id,
        OWNER_MEMBER.memberId,
        expect.objectContaining({
          title: "分析关卡波次节奏",
          mandate: "检查前 10 分钟敌人刷怪密度与掉落节奏",
        }),
      );
      expect(listSpy.mock.calls.length).toBeGreaterThanOrEqual(2);
      expect(openWorkerLiveSession).toHaveBeenCalledWith("tkt-my-new", {
        projectId: PROJECT_A.id,
        returnView: "comm",
        replace: false,
        target: "center",
      });
    });
    expect(await within(screen.getByTestId("comm-my-agents-children")).findByTestId("col2-chat-worker-tkt-my-new")).toBeInTheDocument();
  });

  it("uses fixed-height internal-scroll layout in SpawnMemberAgentModal and preserves drafts across single/batch tabs", async () => {
    const onSpawned = vi.fn();
    const onClose = vi.fn();
    vi.spyOn(memberAgentsApi, "spawnMemberAgents").mockResolvedValue({
      batchId: "b-2",
      missionId: null,
      memberId: OWNER_MEMBER.memberId,
      tickets: [
        { ticketId: "t-1", title: "探索文档", status: "queued", itemId: null },
        { ticketId: "t-2", title: "补齐单测", status: "queued", itemId: null },
      ],
    });

    render(
      <SpawnMemberAgentModal
        open={true}
        projectId={PROJECT_A.id}
        projectName={PROJECT_A.name}
        memberId={OWNER_MEMBER.memberId}
        memberDisplayName="叶凡"
        memberRoleTitle="主策划"
        onClose={onClose}
        onSpawned={onSpawned}
      />,
    );

    const dialog = await screen.findByTestId("spawn-member-agent-modal");
    expect(dialog.className).toContain("gs-modal-fixed-height");
    expect(dialog.className).toContain("gs-modal-fixed-height-md");
    const scrollBody = within(dialog).getByTestId("spawn-agent-scroll-body");
    expect(scrollBody.className).toContain("overflow-y-auto");
    const singleTab = within(dialog).getByTestId("spawn-agent-tab-single");
    const batchTab = within(dialog).getByTestId("spawn-agent-tab-batch");
    expect(singleTab).toHaveAttribute("data-r6-modal-tab-probe", "true");
    expect(batchTab).toHaveAttribute("data-r6-modal-tab-probe", "true");

    fireEvent.change(within(dialog).getByTestId("spawn-agent-title-input"), {
      target: { value: "探索文档" },
    });
    fireEvent.change(within(dialog).getByTestId("spawn-agent-mandate-input"), {
      target: { value: "梳理当前关卡配置结构" },
    });
    fireEvent.click(within(dialog).getByTestId("spawn-agent-mode-explore"));

    // Switch to batch tab -> draft #1 is preserved and add/remove works
    fireEvent.click(batchTab);
    expect((within(dialog).getByTestId("spawn-agent-batch-title-0") as HTMLInputElement).value).toBe("探索文档");
    fireEvent.click(within(dialog).getByTestId("spawn-agent-add-draft-btn"));
    fireEvent.change(within(dialog).getByTestId("spawn-agent-batch-title-1"), {
      target: { value: "补齐单测" },
    });
    fireEvent.change(within(dialog).getByTestId("spawn-agent-batch-mandate-1"), {
      target: { value: "为波次函数补充边界测试" },
    });
    expect(within(dialog).getByTestId("spawn-agent-submit-btn")).toHaveTextContent("批量启动");

    fireEvent.click(within(dialog).getByTestId("spawn-agent-submit-btn"));
    await waitFor(() => {
      expect(memberAgentsApi.spawnMemberAgents).toHaveBeenCalledWith(
        PROJECT_A.id,
        OWNER_MEMBER.memberId,
        {
          items: [
            expect.objectContaining({
              title: "探索文档",
              roleLabel: "只读探索",
              taskType: "docs_ops",
              mandate: expect.stringContaining("[只读探索模式"),
            }),
            expect.objectContaining({
              title: "补齐单测",
              mandate: "为波次函数补充边界测试",
            }),
          ],
        },
      );
      expect(onSpawned).toHaveBeenCalled();
      expect(onClose).toHaveBeenCalled();
    });
  });

  it("keeps GlobalCommCol2Panel inline inside 全部项目 when interacting with personal AI Agents", async () => {
    const personalAgent = makeAgentRecord({
      ticketId: "tkt-global-my-1",
      title: "全局个人 Agent",
      status: "running",
    });
    const openProjectView = vi.fn();

    vi.spyOn(api, "listProjectOrgMembers").mockResolvedValue({
      members: [DIRECTOR, KIRO, OWNER_MEMBER],
      orgSettings: { orgMode: "team", autoCreateItemForL1Tickets: false },
      effectivePermissions: PERMS,
    });
    vi.spyOn(threadsApi, "listThreads").mockResolvedValue([
      makeThread({ id: "dm-g-1", title: "跨项目私聊", participants: [OWNER_MEMBER.memberId, KIRO.memberId] }),
    ]);
    vi.spyOn(api, "getProjectDispatch").mockResolvedValue({
      thread: { projectId: PROJECT_A.id, status: "working" } as never,
      messages: [],
      jobs: [makeWorkerJob({ id: "job-g-kiro", taskTitle: "Kiro 子任务", status: "running", finishedAt: null })],
      skills: [],
    });
    vi.spyOn(memberAgentsApi, "listMemberAgents").mockResolvedValue({
      projectId: PROJECT_A.id,
      memberId: OWNER_MEMBER.memberId,
      agents: [personalAgent],
    });
    vi.spyOn(memberAgentsApi, "spawnMemberAgents").mockResolvedValue({
      batchId: "b-g-1",
      missionId: null,
      memberId: OWNER_MEMBER.memberId,
      ticketId: "tkt-global-my-2",
      tickets: [{ ticketId: "tkt-global-my-2", title: "全局新建 Agent", status: "queued", itemId: null }],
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
            <GlobalCommCol2Panel projects={[PROJECT_A]} />
          </RightDockActionsContext.Provider>
        </WorkspaceV3Provider>
      </StudioContext.Provider>,
    );

    fireEvent.click(await screen.findByTestId(`col2-global-comm-project-expand-${PROJECT_A.id}`));

    expect(
      await screen.findByTestId(`col2-global-comm-threads-label-${PROJECT_A.id}-${KIRO.memberId}`),
    ).toHaveTextContent("会话");
    expect(
      screen.getByTestId(`col2-global-comm-agents-label-${PROJECT_A.id}-${KIRO.memberId}`),
    ).toHaveTextContent("AI Agents");

    const globalMyRow = await screen.findByTestId(`col2-global-comm-my-agents-${PROJECT_A.id}`);
    expect(globalMyRow).toBeInTheDocument();
    const globalMyWorker = await screen.findByTestId(
      `col2-global-comm-worker-${PROJECT_A.id}-tkt-global-my-1`,
    );
    fireEvent.click(globalMyWorker);

    expect(getAllProjectsInlineState().commTarget).toEqual({
      kind: "project_worker",
      projectId: PROJECT_A.id,
      jobId: "tkt-global-my-1",
    });
    expect(openProjectView).not.toHaveBeenCalled();

    // Spawn inside global view stays inline in 全部项目
    fireEvent.click(screen.getByTestId(`col2-global-comm-my-agents-spawn-${PROJECT_A.id}`));
    expect(await screen.findByTestId("spawn-member-agent-modal")).toBeInTheDocument();
    fireEvent.change(screen.getByTestId("spawn-agent-title-input"), { target: { value: "全局新建 Agent" } });
    fireEvent.change(screen.getByTestId("spawn-agent-mandate-input"), { target: { value: "验证跨项目发起" } });
    fireEvent.click(screen.getByTestId("spawn-agent-submit-btn"));

    await waitFor(() => {
      expect(getAllProjectsInlineState().commTarget).toEqual({
        kind: "project_worker",
        projectId: PROJECT_A.id,
        jobId: "tkt-global-my-2",
      });
    });
    expect(openProjectView).not.toHaveBeenCalled();
  });

  it("CommunicationHome renders SupervisorReportView for director without threadId and ProjectWorkerLiveSessionView for focused worker", async () => {
    window.localStorage.setItem(
      commSelectionStorageKey(PROJECT_A.id),
      JSON.stringify({ kind: "member", memberId: DIRECTOR.memberId }),
    );
    vi.spyOn(api, "listProjectOrgMembers").mockResolvedValue({
      members: [DIRECTOR, OWNER_MEMBER],
      orgSettings: { orgMode: "team", autoCreateItemForL1Tickets: false },
      effectivePermissions: PERMS,
    });
    vi.spyOn(threadsApi, "listThreads").mockResolvedValue([]);
    vi.spyOn(api, "getDirectorDailyDigest").mockResolvedValue({
      digest: {
        projectId: PROJECT_A.id,
        dateKey: "2026-12-29",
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
      },
    });
    vi.spyOn(api, "getProjectOrgCosts").mockResolvedValue({
      projectId: PROJECT_A.id,
      windowDays: 1,
      sinceTs: NOW - 86_400_000,
      coordinationTurns: 0,
      heldTurns: 0,
      coordinationTokens: 0,
      coordinationCostUsd: 0,
      executionTokens: 0,
      executionCostUsd: 0,
      totalCostUsd: 0,
      overheadRatioPct: 0,
      dailyBudgetUsd: null,
      byMember: [],
      byItem: [],
      heldByReason: {},
    });
    vi.spyOn(api, "getProjectDispatch").mockResolvedValue({
      thread: { projectId: PROJECT_A.id, status: "idle" } as never,
      messages: [],
      jobs: [],
      skills: [],
    });
    vi.spyOn(memberAgentsApi, "listMemberAgents").mockResolvedValue({
      projectId: PROJECT_A.id,
      memberId: OWNER_MEMBER.memberId,
      agents: [makeAgentRecord({ ticketId: "tkt-focus-1", title: "聚焦个人 Agent", status: "running" })],
    });
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes("/workers/") || url.includes("/logs")) {
        return makeJsonResponse({ entries: [], logs: [], workers: [], capability: null });
      }
      if (url.includes("/providers")) {
        return makeJsonResponse({ providers: [] });
      }
      return makeJsonResponse({
        thread: { projectId: PROJECT_A.id, status: "idle", updatedAt: NOW, createdAt: NOW },
        messages: [],
        jobs: [],
      });
    });

    const { rerender } = render(
      <StudioContext.Provider value={makeStudioMock()}>
        <WorkspaceV3Provider>
          <CommunicationHome />
        </WorkspaceV3Provider>
      </StudioContext.Provider>,
    );

    expect(await screen.findByTestId("supervisor-report-view")).toBeInTheDocument();
    expect(screen.queryByTestId("member-chat-view")).toBeNull();

    rerender(
      <StudioContext.Provider
        value={makeStudioMock({
          focusedWorkerSessionJobId: "tkt-focus-1",
          focusedWorkerSessionProjectId: PROJECT_A.id,
        })}
      >
        <WorkspaceV3Provider>
          <CommunicationHome />
        </WorkspaceV3Provider>
      </StudioContext.Provider>,
    );

    expect(await screen.findByTestId("worker-live-session-canvas")).toBeInTheDocument();
  });
});

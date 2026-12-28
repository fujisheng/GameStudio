import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  OrgProjectPermissionsMap,
  Project,
  ProjectOrgMember,
  User,
} from "@gamestudio/protocol";
import { api, STUDIO_GLOBAL_SCOPE_ID, type StudioGlobalDispatchState, type WorkerJob } from "../src/lib/api";
import * as threadsApi from "../src/lib/api-v3/threads";
import {
  GLOBAL_COMM_SCOPE,
  areCommScopesEqual,
  areUnifiedCommSelectionsEqual,
  commDraftStorageKey,
  commScopeKey,
  fromGlobalCommInlineTarget,
  fromProjectCommSelection,
  isGlobalCommScope,
  isGlobalOrgThreadsEnabled,
  readCommDraft,
  resolveCommScopeId,
  resolveCommThreadsBaseUrl,
  setGlobalOrgThreadsEnabled,
  toCommScope,
  toGlobalCommInlineTarget,
  toProjectCommSelection,
  writeCommDraft,
  type CommScope,
  type OrgThreadV3,
  type UnifiedCommSelection,
} from "../src/lib/api-v3/threads";
import {
  getScopedGlobalDispatchSnapshot,
  invalidateScopedCommCache,
  peekScopedCommSlice,
  resetScopedCommDataCacheForTests,
  upsertScopedCommThread,
  useScopedCommData,
} from "../src/lib/v3/use-scoped-comm-data";
import { useCommTreeViewModel } from "../src/lib/v3/use-comm-tree-view-model";
import { studioInvalidationBus } from "../src/lib/query/invalidation-bus";
import { RightDockActionsContext } from "../src/lib/right-dock";
import { StudioContext, type StudioContextValue } from "../src/lib/store";
import { WorkspaceV3Provider } from "../src/lib/v3/workspace-context";
import { resetAllProjectsInlineStateForTests, setGlobalCommTarget } from "../src/lib/v3/workspace-scope";
import { readCommPrefs } from "../src/lib/v3/workspace-state";
import { clearAllViewCaches } from "../src/lib/view-cache";
import { ToastProvider } from "../src/components/ui/Toast";
import { ChatCol2Panel } from "../src/components/v3/shell/col2/ChatCol2Panel";
import { CommunicationHome } from "../src/components/v3/comm/CommunicationHome";
import { GlobalCommCol2Panel } from "../src/components/v3/global/GlobalCommCol2Panel";
import { AllProjectsCommView } from "../src/components/v3/global/AllProjectsCommView";
import { MemberChatView } from "../src/components/v3/comm/MemberChatView";
import { SupervisorReportView } from "../src/components/v3/comm/SupervisorReportView";
import { StudioGlobalDispatcherChatView } from "../src/components/StudioGlobalDispatcherChatView";

const NOW = 1_766_900_000_000;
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

const TEST_USER: User = {
  id: "u-w3",
  username: "producer",
  displayName: "林川",
  role: "admin",
  permissions: [],
  allProjects: true,
  projectAccess: [],
  isActive: true,
  mustChangePassword: false,
  createdAt: NOW,
  updatedAt: NOW,
};

const PROJ_A: Project = {
  id: "p-alpha",
  name: "星际幸存者",
  slug: "star-survivor",
  description: "",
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

const PROJ_B: Project = {
  id: "p-beta",
  name: "余烬纪元",
  slug: "ember-era",
  description: "",
  engineType: "web",
  priority: 85,
  status: "active",
  defaultWorkspaceMode: "git_worktree",
  baseBranch: "main",
  gitRemote: "origin",
  artifactRetentionDays: 30,
  settings: {},
  createdAt: NOW,
  updatedAt: NOW,
};

function makeMember(
  projectId: string,
  memberId: string,
  displayName: string,
  overrides: Partial<ProjectOrgMember> = {},
): ProjectOrgMember {
  return {
    id: `pm-${projectId}-${memberId}`,
    projectId,
    memberId,
    kind: "bot",
    slug: memberId,
    displayName,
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
    joinedAt: NOW - 10 * MIN,
    ...overrides,
  };
}

const DIR_A = makeMember(PROJ_A.id, "m-a-dir", "星领", { orgRole: "director", title: "项目主管" });
const DEV_A = makeMember(PROJ_A.id, "m-a-dev", "周程序", { title: "主程序", avatar: { presetId: "b02" } });
const DIR_B = makeMember(PROJ_B.id, "m-b-dir", "烬领", { orgRole: "director", title: "项目主管" });
const DEV_B = makeMember(PROJ_B.id, "m-b-dev", "Iris", { title: "前端交互", avatar: { presetId: "b03" } });

function makeThread(
  projectId: string,
  id: string,
  overrides: Partial<OrgThreadV3> = {},
): OrgThreadV3 {
  return {
    id,
    projectId,
    kind: "dm",
    title: `会话 ${id}`,
    participants: ["m-owner", DEV_A.memberId],
    ownerMemberId: DEV_A.memberId,
    workItemId: null,
    isPrivate: true,
    version: 1,
    createdByMemberId: "m-owner",
    createdAt: NOW - 20 * MIN,
    updatedAt: NOW - 5 * MIN,
    archivedAt: null,
    ...overrides,
  };
}

function makeJob(projectId: string, id: string, overrides: Partial<WorkerJob> = {}): WorkerJob {
  return {
    id,
    projectId,
    dispatchMessageId: null,
    orcaDispatchId: null,
    taskTitle: `任务 ${id}`,
    roleLabel: "程序",
    agentId: "claude",
    modelId: null,
    worktreeMode: "git_worktree",
    skillIds: [],
    specMd: "",
    status: "done",
    ownerMemberId: DEV_A.memberId,
    createdAt: NOW - 60 * MIN,
    updatedAt: NOW - 20 * MIN,
    finishedAt: NOW - 20 * MIN,
    ...overrides,
  } as unknown as WorkerJob;
}

function makeStudioMock(overrides: Partial<StudioContextValue> = {}): StudioContextValue {
  return {
    authStatus: "authenticated",
    user: TEST_USER,
    currentMemberId: "m-owner",
    producerMemberId: "m-owner",
    projects: [PROJ_A, PROJ_B],
    selectedProjectId: PROJ_A.id,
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

describe("Arch W3-1 · CommScope & UnifiedCommSelection contracts", () => {
  beforeEach(() => {
    window.localStorage.clear();
    setGlobalOrgThreadsEnabled(true);
    resetScopedCommDataCacheForTests();
    studioInvalidationBus.reset();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    setGlobalOrgThreadsEnabled(true);
    resetScopedCommDataCacheForTests();
    clearAllViewCaches();
    resetAllProjectsInlineStateForTests();
    cleanup();
  });

  it("normalizes scopes, keys, URLs, and equality helpers", () => {
    expect(toCommScope("")).toEqual(GLOBAL_COMM_SCOPE);
    expect(toCommScope("all")).toEqual(GLOBAL_COMM_SCOPE);
    expect(toCommScope(STUDIO_GLOBAL_SCOPE_ID)).toEqual(GLOBAL_COMM_SCOPE);
    expect(toCommScope("p-alpha")).toEqual({ kind: "project", projectId: "p-alpha" });
    expect(toCommScope({ kind: "project", projectId: "p-alpha" })).toEqual({
      kind: "project",
      projectId: "p-alpha",
    });

    expect(resolveCommScopeId(GLOBAL_COMM_SCOPE)).toBe(STUDIO_GLOBAL_SCOPE_ID);
    expect(resolveCommScopeId({ kind: "project", projectId: "p-alpha" })).toBe("p-alpha");
    expect(commScopeKey(GLOBAL_COMM_SCOPE)).toBe("global");
    expect(commScopeKey({ kind: "project", projectId: "p-alpha" })).toBe("project:p-alpha");
    expect(isGlobalCommScope(GLOBAL_COMM_SCOPE)).toBe(true);
    expect(isGlobalCommScope(STUDIO_GLOBAL_SCOPE_ID)).toBe(true);
    expect(isGlobalCommScope("p-alpha")).toBe(false);

    expect(areCommScopesEqual({ kind: "global" }, GLOBAL_COMM_SCOPE)).toBe(true);
    expect(
      areCommScopesEqual(
        { kind: "project", projectId: "p-alpha" },
        { kind: "project", projectId: "p-beta" },
      ),
    ).toBe(false);

    const s1: UnifiedCommSelection = {
      kind: "member",
      scope: { kind: "project", projectId: "p-alpha" },
      memberId: "m-1",
      threadId: "t-1",
    };
    const s2: UnifiedCommSelection = {
      kind: "member",
      scope: { kind: "project", projectId: "p-alpha" },
      memberId: "m-1",
      threadId: "t-1",
    };
    const s3: UnifiedCommSelection = {
      kind: "member",
      scope: { kind: "global" },
      memberId: "m-1",
      threadId: "t-1",
    };
    expect(areUnifiedCommSelectionsEqual(s1, s2)).toBe(true);
    expect(areUnifiedCommSelectionsEqual(s1, s3)).toBe(false);

    expect(resolveCommThreadsBaseUrl({ kind: "project", projectId: "p-1" })).toBe(
      "/api/projects/p-1/org/threads",
    );
    expect(resolveCommThreadsBaseUrl({ kind: "global" })).toBe(
      `/api/projects/${encodeURIComponent(STUDIO_GLOBAL_SCOPE_ID)}/org/threads`,
    );
  });

  it("enables global org threads by default and routes via STUDIO_GLOBAL_SCOPE_ID", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          threads: [
            makeThread(STUDIO_GLOBAL_SCOPE_ID, "g-older", { kind: "channel", updatedAt: NOW - 10_000 }),
            makeThread(STUDIO_GLOBAL_SCOPE_ID, "g-newer", { kind: "channel", updatedAt: NOW }),
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );

    expect(isGlobalOrgThreadsEnabled()).toBe(true);
    const enabledList = await threadsApi.listThreads(GLOBAL_COMM_SCOPE, { kinds: ["channel"] });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(String(fetchSpy.mock.calls[0]?.[0])).toContain(
      `/api/projects/${encodeURIComponent(STUDIO_GLOBAL_SCOPE_ID)}/org/threads?kinds=channel`,
    );
    expect(enabledList.map((t) => t.id)).toEqual(["g-newer", "g-older"]);

    setGlobalOrgThreadsEnabled(false);
    fetchSpy.mockClear();
    const disabledList = await threadsApi.listThreads(GLOBAL_COMM_SCOPE);
    expect(disabledList).toEqual([]);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("converts bidirectionally between project/global selections and isolates scoped drafts", () => {
    const sup = fromProjectCommSelection("p-alpha", { kind: "supervisor" });
    expect(sup).toEqual({ kind: "supervisor", scope: { kind: "project", projectId: "p-alpha" } });
    expect(toProjectCommSelection(sup)).toEqual({ kind: "supervisor" });
    expect(toGlobalCommInlineTarget(sup)).toEqual({ kind: "project_supervisor", projectId: "p-alpha" });

    const mem = fromProjectCommSelection("p-alpha", { kind: "member", memberId: "m-1", threadId: "t-1" });
    expect(toGlobalCommInlineTarget(mem)).toEqual({
      kind: "project_member",
      projectId: "p-alpha",
      memberId: "m-1",
      threadId: "t-1",
    });
    expect(fromGlobalCommInlineTarget(toGlobalCommInlineTarget(mem))).toEqual(mem);

    const grp = fromProjectCommSelection("p-alpha", { kind: "group", threadId: "g-1" });
    expect(toGlobalCommInlineTarget(grp)).toEqual({
      kind: "project_group",
      projectId: "p-alpha",
      threadId: "g-1",
    });
    expect(fromGlobalCommInlineTarget(toGlobalCommInlineTarget(grp))).toEqual(grp);

    const wrk = fromProjectCommSelection("p-alpha", { kind: "supervisor" }, "job-9");
    expect(wrk).toEqual({
      kind: "worker",
      scope: { kind: "project", projectId: "p-alpha" },
      jobId: "job-9",
    });
    expect(toGlobalCommInlineTarget(wrk)).toEqual({
      kind: "project_worker",
      projectId: "p-alpha",
      jobId: "job-9",
    });
    expect(fromGlobalCommInlineTarget({ kind: "global_chat" })).toEqual({
      kind: "supervisor",
      scope: GLOBAL_COMM_SCOPE,
    });

    expect(commDraftStorageKey(GLOBAL_COMM_SCOPE, "supervisor")).toBe(
      `gamestudio_v3_comm_draft:${STUDIO_GLOBAL_SCOPE_ID}:supervisor`,
    );
    writeCommDraft(GLOBAL_COMM_SCOPE, "supervisor", "全局草稿");
    writeCommDraft({ kind: "project", projectId: "p-alpha" }, "supervisor", "项目草稿");
    expect(readCommDraft(GLOBAL_COMM_SCOPE, "supervisor")).toBe("全局草稿");
    expect(readCommDraft("p-alpha", "supervisor")).toBe("项目草稿");
  });
});

describe("Arch W3-1 · useScopedCommData deduplication, sync & invalidation", () => {
  beforeEach(() => {
    window.localStorage.clear();
    resetScopedCommDataCacheForTests();
    resetAllProjectsInlineStateForTests();
    studioInvalidationBus.reset();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    resetScopedCommDataCacheForTests();
    resetAllProjectsInlineStateForTests();
    cleanup();
  });

  it("deduplicates initial fetches across ChatCol2Panel and CommunicationHome for the same project", async () => {
    window.localStorage.setItem(
      `gamestudio_v3_comm_sel:${PROJ_A.id}`,
      JSON.stringify({ kind: "member", memberId: DEV_A.memberId, threadId: "dm-1" }),
    );
    const membersSpy = vi.spyOn(api, "listProjectOrgMembers").mockResolvedValue({
      members: [DIR_A, DEV_A],
      orgSettings: { orgMode: "team", autoCreateItemForL1Tickets: false },
      effectivePermissions: PERMS,
    });
    const threadsSpy = vi.spyOn(threadsApi, "listThreads").mockResolvedValue([
      makeThread(PROJ_A.id, "dm-1"),
    ]);
    vi.spyOn(api, "getProjectDispatch").mockResolvedValue({
      thread: { projectId: PROJ_A.id, status: "idle" } as never,
      messages: [],
      jobs: [],
      skills: [],
    });
    vi.spyOn(api, "listOrgThreadMessages").mockResolvedValue({
      thread: makeThread(PROJ_A.id, "dm-1") as never,
      messages: [],
    });

    render(
      <StudioContext.Provider value={makeStudioMock()}>
        <WorkspaceV3Provider>
          <ChatCol2Panel projectId={PROJ_A.id} project={PROJ_A} />
          <CommunicationHome />
        </WorkspaceV3Provider>
      </StudioContext.Provider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId(`comm-member-row-${DEV_A.memberId}`)).toBeInTheDocument();
      expect(screen.getByTestId("member-chat-view")).toBeInTheDocument();
    });
    expect(membersSpy).toHaveBeenCalledTimes(1);
    expect(threadsSpy).toHaveBeenCalledTimes(1);

    // Optimistic thread upsert updates sibling consumer synchronously without extra fetch
    act(() => {
      upsertScopedCommThread(
        { kind: "project", projectId: PROJ_A.id },
        makeThread(PROJ_A.id, "grp-live", { kind: "channel", title: "即时同步群" }),
      );
    });
    expect(await screen.findByTestId("v1-nav-group-grp-live")).toHaveTextContent("即时同步群");
    expect(threadsSpy).toHaveBeenCalledTimes(1);

    // notifyCommThreadsChanged triggers 1 deduplicated reload across both subscribers
    act(() => {
      threadsApi.notifyCommThreadsChanged(PROJ_A.id);
    });
    await waitFor(() => {
      expect(threadsSpy).toHaveBeenCalledTimes(2);
      expect(membersSpy).toHaveBeenCalledTimes(2);
    });

    // studioInvalidationBus refreshes only targeted project
    act(() => {
      studioInvalidationBus.invalidate("org_messages", PROJ_B.id, "test_other");
    });
    await new Promise((r) => setTimeout(r, 20));
    expect(threadsSpy).toHaveBeenCalledTimes(2);

    act(() => {
      studioInvalidationBus.invalidate("org_messages", PROJ_A.id, "test_target");
    });
    await waitFor(() => {
      expect(threadsSpy).toHaveBeenCalledTimes(3);
    });
  });

  it("shares cache between GlobalCommCol2Panel and AllProjectsCommView without double fetching", async () => {
    const membersSpy = vi.spyOn(api, "listProjectOrgMembers").mockImplementation(async (pid) => ({
      members: pid === PROJ_A.id ? [DIR_A, DEV_A] : [DIR_B, DEV_B],
      orgSettings: { orgMode: "team", autoCreateItemForL1Tickets: false },
      effectivePermissions: PERMS,
    }));
    const threadsSpy = vi.spyOn(threadsApi, "listThreads").mockImplementation(async (scopeOrPid) => {
      const pid = resolveCommScopeId(scopeOrPid);
      if (pid === PROJ_A.id) {
        return [makeThread(PROJ_A.id, "dm-a-1", { title: "Alpha DM" })];
      }
      return [];
    });
    vi.spyOn(api, "getProjectDispatch").mockResolvedValue({
      thread: { projectId: PROJ_A.id, status: "idle" } as never,
      messages: [],
      jobs: [],
      skills: [],
    });
    vi.spyOn(api, "listOrgThreadMessages").mockResolvedValue({
      thread: makeThread(PROJ_A.id, "dm-a-1") as never,
      messages: [],
    });

    setGlobalCommTarget({ kind: "global_chat" });
    render(
      <StudioContext.Provider
        value={makeStudioMock({ selectedProjectId: "all", activeTab: "global_chat" })}
      >
        <WorkspaceV3Provider>
          <GlobalCommCol2Panel projects={[PROJ_A, PROJ_B]} />
          <AllProjectsCommView projects={[PROJ_A, PROJ_B]} isMobileViewport={false} />
        </WorkspaceV3Provider>
      </StudioContext.Provider>,
    );

    fireEvent.click(await screen.findByTestId(`col2-global-comm-project-expand-${PROJ_A.id}`));
    fireEvent.click(await screen.findByTestId(`col2-global-comm-member-${PROJ_A.id}-${DEV_A.memberId}`));

    await waitFor(() => {
      expect(screen.getByTestId("member-chat-view")).toBeInTheDocument();
      expect(screen.getByTestId("member-chat-view")).toHaveAttribute("data-comm-scope", "project");
    });

    const alphaMemberCalls = membersSpy.mock.calls.filter(([pid]) => pid === PROJ_A.id);
    const alphaThreadCalls = threadsSpy.mock.calls.filter(([scope]) => resolveCommScopeId(scope) === PROJ_A.id);
    expect(alphaMemberCalls).toHaveLength(1);
    expect(alphaThreadCalls).toHaveLength(1);
  });

  it("exposes invalidateScopedCommCache and updates peekScopedCommSlice", async () => {
    vi.spyOn(api, "listProjectOrgMembers").mockResolvedValue({
      members: [DIR_A, DEV_A],
      orgSettings: { orgMode: "team", autoCreateItemForL1Tickets: false },
      effectivePermissions: PERMS,
    });
    const threadsSpy = vi.spyOn(threadsApi, "listThreads").mockResolvedValue([makeThread(PROJ_A.id, "dm-1")]);

    function Probe() {
      const snap = useScopedCommData({ kind: "project", projectId: PROJ_A.id }, { includeJobs: false });
      return <div data-testid="probe">{snap.threads.map((t) => t.id).join(",")}</div>;
    }
    render(
      <StudioContext.Provider value={makeStudioMock()}>
        <Probe />
      </StudioContext.Provider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId("probe")).toHaveTextContent("dm-1");
    });
    expect(peekScopedCommSlice({ kind: "project", projectId: PROJ_A.id })?.directorMember?.memberId).toBe(
      DIR_A.memberId,
    );

    threadsSpy.mockResolvedValue([makeThread(PROJ_A.id, "dm-2")]);
    act(() => {
      invalidateScopedCommCache({ kind: "project", projectId: PROJ_A.id });
    });
    await waitFor(() => {
      expect(screen.getByTestId("probe")).toHaveTextContent("dm-2");
    });
  });
});

describe("Arch W3-1 · useCommTreeViewModel unified pagination, prefs & remove", () => {
  beforeEach(() => {
    window.localStorage.clear();
    resetScopedCommDataCacheForTests();
    resetAllProjectsInlineStateForTests();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    resetScopedCommDataCacheForTests();
    resetAllProjectsInlineStateForTests();
    cleanup();
  });

  it("drives 3 -> 8 -> 12 child session expansion, pin/mute prefs, and member removal via shared view model", async () => {
    const jobs: WorkerJob[] = [
      ...Array.from({ length: 2 }, (_, i) =>
        makeJob(PROJ_A.id, `act-${i + 1}`, {
          status: "running",
          updatedAt: NOW - i * 1000,
          finishedAt: null,
        }),
      ),
      ...Array.from({ length: 10 }, (_, i) =>
        makeJob(PROJ_A.id, `his-${i + 1}`, {
          status: "done",
          updatedAt: NOW - (i + 2) * MIN,
          finishedAt: NOW - (i + 2) * MIN,
        }),
      ),
    ];
    vi.spyOn(api, "listProjectOrgMembers").mockResolvedValue({
      members: [DIR_A, DEV_A],
      orgSettings: { orgMode: "team", autoCreateItemForL1Tickets: false },
      effectivePermissions: PERMS,
    });
    vi.spyOn(threadsApi, "listThreads").mockResolvedValue([]);
    vi.spyOn(api, "getProjectDispatch").mockResolvedValue({
      thread: { projectId: PROJ_A.id, status: "working" } as never,
      messages: [],
      jobs,
      skills: [],
    });
    const removeSpy = vi.spyOn(api, "removeProjectOrgMember").mockResolvedValue({ ok: true } as never);

    let captured!: ReturnType<typeof useCommTreeViewModel>;
    function Harness() {
      captured = useCommTreeViewModel(
        { kind: "project", projectId: PROJ_A.id },
        { mode: "desktop" },
      );
      const dev = captured.botItems.find((item) => item.node.botKey === DEV_A.memberId);
      return (
        <div>
          <span data-testid="count">{dev?.childSlice.visible.length ?? 0}</span>
          <span data-testid="hidden">{dev?.childSlice.hiddenCount ?? 0}</span>
        </div>
      );
    }

    render(
      <StudioContext.Provider value={makeStudioMock()}>
        <WorkspaceV3Provider>
          <Harness />
        </WorkspaceV3Provider>
      </StudioContext.Provider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId("count")).toHaveTextContent("3");
      expect(screen.getByTestId("hidden")).toHaveTextContent("9");
    });

    act(() => {
      captured.botItems.find((i) => i.node.botKey === DEV_A.memberId)?.onExpandMoreChildren();
    });
    await waitFor(() => {
      expect(screen.getByTestId("count")).toHaveTextContent("8");
      expect(screen.getByTestId("hidden")).toHaveTextContent("4");
    });

    act(() => {
      captured.botItems.find((i) => i.node.botKey === DEV_A.memberId)?.onExpandMoreChildren();
    });
    await waitFor(() => {
      expect(screen.getByTestId("count")).toHaveTextContent("12");
      expect(screen.getByTestId("hidden")).toHaveTextContent("0");
    });

    act(() => {
      captured.botItems.find((i) => i.node.botKey === DEV_A.memberId)?.onTogglePin();
      captured.botItems.find((i) => i.node.botKey === DEV_A.memberId)?.onToggleMute();
    });
    expect(readCommPrefs(PROJ_A.id)[DEV_A.memberId]?.pinned).toBe(true);
    expect(readCommPrefs(PROJ_A.id)[DEV_A.memberId]?.muted).toBe(true);

    act(() => {
      captured.setRemoveTarget(DEV_A);
    });
    await act(async () => {
      await captured.confirmRemoveMember();
    });
    expect(removeSpy).toHaveBeenCalledWith(PROJ_A.id, DEV_A.memberId);
  });
});

describe("Arch W3-1 · Scope attributes & draft sync on chat views", () => {
  beforeEach(() => {
    window.localStorage.clear();
    clearAllViewCaches();
    resetScopedCommDataCacheForTests();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    clearAllViewCaches();
    resetScopedCommDataCacheForTests();
    cleanup();
  });

  it("StudioGlobalDispatcherChatView exposes global scope, syncs scoped global snapshot, and persists global draft", async () => {
    const globalState: StudioGlobalDispatchState = {
      thread: {
        id: "gt-1",
        status: "idle",
        dispatcherAgent: "claude",
        dispatcherModel: "",
        activeGoal: "",
        latestDigest: "",
        lastError: null,
        createdAt: NOW,
        updatedAt: NOW,
      } as never,
      messages: [],
      messagePagination: {
        totalCount: 0,
        hasMoreOlder: false,
        hasMoreNewer: false,
        oldestCursor: null,
        newestCursor: null,
      },
      userMessageOutline: [],
    };
    vi.spyOn(api, "getGlobalDispatch").mockResolvedValue(globalState);

    writeCommDraft(GLOBAL_COMM_SCOPE, "supervisor", "恢复全局草稿");

    render(
      <ToastProvider>
        <StudioContext.Provider value={makeStudioMock({ selectedProjectId: "all", activeTab: "global_chat" })}>
          <StudioGlobalDispatcherChatView />
        </StudioContext.Provider>
      </ToastProvider>,
    );

    const root = await screen.findByTestId("studio-global-dispatcher-chat");
    expect(root).toHaveAttribute("data-comm-scope", "global");

    await waitFor(() => {
      expect(getScopedGlobalDispatchSnapshot()?.thread?.status).toBe("idle");
    });

    const input = (await screen.findByTestId("global-dispatch-chat-input")) as HTMLTextAreaElement;
    expect(input.value).toBe("恢复全局草稿");
    fireEvent.change(input, { target: { value: "更新后的全局草稿" } });
    expect(readCommDraft(GLOBAL_COMM_SCOPE, "supervisor")).toBe("更新后的全局草稿");
  });

  it("MemberChatView and SupervisorReportView expose data-comm-scope and MemberChatView upserts created sessions", async () => {
    const createdThread = makeThread(PROJ_A.id, "dm-created-1", { title: "新建测试会话" });
    vi.spyOn(api, "listOrgThreadMessages").mockResolvedValue({
      thread: createdThread as never,
      messages: [],
    });
    vi.spyOn(threadsApi, "createMemberSession").mockResolvedValue(createdThread);
    const scope: CommScope = { kind: "project", projectId: PROJ_A.id };

    const { unmount } = render(
      <StudioContext.Provider value={makeStudioMock()}>
        <RightDockActionsContext.Provider
          value={{
            openRightDockPane: vi.fn(),
            activateRightDockTab: vi.fn(),
            closeRightDockTab: vi.fn(),
            closeRightDock: vi.fn(),
            openExternalLink: vi.fn(),
          }}
        >
          <MemberChatView
            scope={scope}
            projectId={PROJ_A.id}
            member={DEV_A}
            sessions={[]}
          />
        </RightDockActionsContext.Provider>
      </StudioContext.Provider>,
    );

    expect(screen.getByTestId("member-chat-view")).toHaveAttribute("data-comm-scope", "project");
    fireEvent.click(screen.getByTestId("member-chat-title-trigger"));
    fireEvent.click(await screen.findByTestId("member-chat-menu-new-session"));

    await waitFor(() => {
      expect(peekScopedCommSlice(scope)?.threads.some((t) => t.id === "dm-created-1")).toBe(true);
    });
    unmount();

    render(
      <StudioContext.Provider value={makeStudioMock()}>
        <SupervisorReportView
          scope={scope}
          projectId={PROJ_A.id}
          directorMember={DIR_A}
          chatSlot={<div data-testid="slot">chat</div>}
        />
      </StudioContext.Provider>,
    );
    expect(screen.getByTestId("supervisor-report-view")).toHaveAttribute("data-comm-scope", "project");
  });
});

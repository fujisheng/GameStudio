/**
 * @vitest-environment jsdom
 */
import fs from "node:fs";
import path from "node:path";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  OrgMessage,
  OrgProjectPermissionsMap,
  Project,
  ProjectOrgMember,
  SupervisorMission,
  User,
} from "@gamestudio/protocol";
import { api, STUDIO_GLOBAL_SCOPE_ID, type WorkerJob } from "../src/lib/api";
import * as memberAgentsApi from "../src/lib/api-v3/member-agents";
import { setGlobalOrgThreadsEnabled } from "../src/lib/api-v3/threads";
import {
  getMobileNavStackSnapshot,
  getMobileTabScroll,
  mobileNavStackActions,
  saveMobileTabScroll,
} from "../src/lib/mobile-navigation";
import { RightDockActionsContext } from "../src/lib/right-dock";
import { StudioContext, type StudioContextValue } from "../src/lib/store";
import {
  resetScopedCommDataCacheForTests,
  updateScopedCommMembers,
  upsertScopedCommThread,
} from "../src/lib/v3/use-scoped-comm-data";
import { resetAllProjectsInlineStateForTests } from "../src/lib/v3/workspace-scope";
import { ToastProvider } from "../src/components/ui/Toast";
import { UnifiedChatComposer } from "../src/components/chat/UnifiedChatComposer";
import { GroupChatView, type GroupChatThread } from "../src/components/v3/comm/GroupChatView";
import { MemberChatView } from "../src/components/v3/comm/MemberChatView";
import { OrgMessageCard } from "../src/components/v3/comm/OrgMessageCard";
import { AllProjectsCommView } from "../src/components/v3/global/AllProjectsCommView";
import { MobileCommPage } from "../src/components/v3/mobile/MobileCommPage";
import { MobileShellHeader } from "../src/components/v3/shell/MobileShell";

const NOW = 1_767_100_000_000;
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
  id: "u-owner",
  username: "producer",
  displayName: "林川",
  roleTitle: "总制作人",
  role: "admin",
  avatarId: "h01",
  permissions: [],
  allProjects: true,
  projectAccess: [],
  isActive: true,
  mustChangePassword: false,
  createdAt: NOW,
  updatedAt: NOW,
} as unknown as User;

const PROJ_A: Project = {
  id: "p-star",
  name: "星际幸存者",
  slug: "star-survivor",
  description: "太空肉鸽动作",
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
  ...PROJ_A,
  id: "p-mist",
  name: "雾岛回响",
  slug: "mist-island",
  engineType: "web",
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

const OWNER_MEMBER = makeMember(PROJ_A.id, "m-owner", "林川", {
  kind: "human",
  userId: TEST_USER.id,
  title: "总制作人",
  avatar: { presetId: "h01" },
});
const DIRECTOR = makeMember(PROJ_A.id, "m-dir", "星领", {
  orgRole: "director",
  title: "项目主管",
  avatar: { presetId: "b01" },
});
const DEV_BOT = makeMember(PROJ_A.id, "m-dev", "周程序", {
  title: "主程序",
  avatar: { presetId: "b02" },
});
const GLOBAL_BOT = makeMember(STUDIO_GLOBAL_SCOPE_ID, "gbot-arch", "架构顾问", {
  title: "跨项目架构",
  avatar: { presetId: "b03" },
});

function makeThread(overrides: Partial<GroupChatThread> & { id: string }): GroupChatThread {
  return {
    projectId: PROJ_A.id,
    kind: "dm",
    title: overrides.id,
    participants: ["m-owner", DEV_BOT.memberId],
    ownerMemberId: DEV_BOT.memberId,
    createdByMemberId: "m-owner",
    workItemId: null,
    isPrivate: true,
    version: 1,
    unreadCount: 0,
    lastMessagePreview: "最近同步",
    createdAt: NOW - 30 * MIN,
    updatedAt: NOW - 5 * MIN,
    archivedAt: null,
    ...overrides,
  };
}

function makeJob(id: string, overrides: Partial<WorkerJob> = {}): WorkerJob {
  return {
    id,
    projectId: PROJ_A.id,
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
    ownerMemberId: DEV_BOT.memberId,
    createdAt: NOW - 20 * MIN,
    updatedAt: NOW - 10 * MIN,
    finishedAt: NOW - 10 * MIN,
    ...overrides,
  } as unknown as WorkerJob;
}

function makeMessage(overrides: Partial<OrgMessage> & { id: string }): OrgMessage {
  return {
    projectId: PROJ_A.id,
    threadId: "th-1",
    msgType: "report",
    authorMemberId: DIRECTOR.memberId,
    authorUserId: null,
    authorDisplayName: DIRECTOR.displayName,
    authorKind: "bot",
    replyToMessageId: null,
    workItemId: null,
    subject: "",
    bodyMd: "",
    payload: {},
    hopCount: 0,
    idempotencyKey: null,
    version: 1,
    createdAt: NOW,
    ...overrides,
  };
}

function makeMission(overrides: Partial<SupervisorMission> = {}): SupervisorMission {
  return {
    id: "mis-1",
    projectId: PROJ_A.id,
    scopeKind: "project",
    originThreadId: "dm-1",
    originMessageId: "msg-0",
    ownerMemberId: DEV_BOT.memberId,
    requestedByUserId: TEST_USER.id,
    title: "打击感调优与帧窗校准",
    originalRequestText: "优化打击感",
    status: "in_progress",
    delegationMode: "smart",
    summaryCadence: "batch_closure",
    tokenEconomyMode: "balanced",
    summaryEmittedAt: null,
    summaryMessageId: null,
    totalCoordTokens: 4200,
    totalWorkerTokens: 19100,
    totalCachedTokens: 1200,
    totalCostUsd: 0.14,
    createdAt: NOW - 60_000,
    updatedAt: NOW - 5_000,
    completedAt: null,
    ...overrides,
  };
}

function makeStudio(overrides: Partial<StudioContextValue> = {}): StudioContextValue {
  return {
    authStatus: "authenticated",
    user: TEST_USER,
    currentMemberId: OWNER_MEMBER.memberId,
    producerMemberId: OWNER_MEMBER.memberId,
    projects: [PROJ_A, PROJ_B],
    selectedProjectId: PROJ_A.id,
    activeTab: "chat",
    projectViewMode: "comm",
    members: [],
    skills: [],
    studioSettings: {},
    dispatchOverview: { projects: [], pendingDecisions: [], pendingEvolutions: [] },
    inbox: { blockers: [], gates: [] },
    orgMembersVersionByProject: {},
    orgMessagesVersionByProject: {},
    orgTurnsVersionByProject: {},
    dispatchVersionByProject: {},
    workItemsVersionByProject: {},
    dagByProject: {},
    liveWorkerActivityByTicketId: {},
    focusedWorkerSessionJobId: null,
    focusedWorkerSessionProjectId: null,
    pendingGlobalMentionProjectIds: [],
    setPendingGlobalMentionProjectIds: vi.fn(),
    sendShortcut: "enter",
    can: () => true,
    setActiveTab: vi.fn(),
    openProjectView: vi.fn(),
    openWorkerLiveSession: vi.fn(),
    openRightDockPane: vi.fn(),
    bumpOrgMembersVersion: vi.fn(),
    bumpOrgMessagesVersion: vi.fn(),
    bumpProjectDispatchVersion: vi.fn(),
    setStudioSettingsSnapshot: vi.fn(),
    retrySyncNow: vi.fn(),
    ...overrides,
  } as unknown as StudioContextValue;
}

function jsonRes(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function setViewport(width: number): void {
  Object.defineProperty(window, "innerWidth", {
    configurable: true,
    writable: true,
    value: width,
  });
  window.dispatchEvent(new Event("resize"));
}

describe("Mobile v9.0 Phase B — Unified 沟通, Full-Screen Chat & v0.9.0 AI Agents", () => {
  const originalWidth = window.innerWidth;

  beforeEach(() => {
    window.localStorage.clear();
    setGlobalOrgThreadsEnabled(true);
    resetScopedCommDataCacheForTests();
    resetAllProjectsInlineStateForTests();
    mobileNavStackActions.resetAll();
    saveMobileTabScroll("comm", 0);
    setViewport(390);
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/messages")) return jsonRes({ messages: [] });
      if (url.includes("/org/members")) return jsonRes({ members: [OWNER_MEMBER, DIRECTOR, DEV_BOT] });
      if (url.includes("/org/global/members")) return jsonRes({ members: [GLOBAL_BOT] });
      if (url.includes("/org/threads")) return jsonRes({ threads: [] });
      if (url.includes("/director-digest") || url.includes("/director/digest")) return jsonRes({ digest: null });
      if (url.includes("/dispatch")) return jsonRes({ thread: null, messages: [], jobs: [], skills: [] });
      if (url.includes("/logs")) return jsonRes({ entries: [], logs: [], workers: [], canSendMessage: false, sendMode: "readonly" });
      if (url.includes("/member-agents")) return jsonRes({ agents: [] });
      return jsonRes({});
    });
  });

  afterEach(() => {
    cleanup();
    resetScopedCommDataCacheForTests();
    resetAllProjectsInlineStateForTests();
    mobileNavStackActions.resetAll();
    saveMobileTabScroll("comm", 0);
    setViewport(originalWidth);
    vi.restoreAllMocks();
  });

  it("renders unified filter tabs (全部/未读/运行中/群聊), filters rows accurately, and restores scroll position after returning from detail", async () => {
    const user = userEvent.setup();
    const unreadGroup = makeThread({
      id: "grp-unread",
      kind: "channel",
      title: "战斗手感动态讨论",
      participants: ["m-owner", DIRECTOR.memberId, DEV_BOT.memberId],
      unreadCount: 2,
      isDynamicGroup: true,
      groupStatus: "active",
      groupMaxMessages: 8,
      lastMessagePreview: "已完成 5 条讨论",
    });
    const activeDm = makeThread({
      id: "dm-dev-1",
      kind: "dm",
      title: "护甲公式评审",
      ownerMemberId: DEV_BOT.memberId,
      unreadCount: 0,
    });
    const runningJob = makeJob("job-run-1", {
      taskTitle: "执行帧窗校准",
      ownerMemberId: DEV_BOT.memberId,
      status: "running",
    });

    vi.spyOn(api, "getProjectDispatch").mockResolvedValue({
      thread: { projectId: PROJ_A.id, status: "working" } as never,
      messages: [],
      jobs: [runningJob],
      skills: [],
    });

    render(
      <StudioContext.Provider value={makeStudio()}>
        <ToastProvider>
          <MobileCommPage
            projectId={PROJ_A.id}
            members={[OWNER_MEMBER, DIRECTOR, DEV_BOT]}
            directorMember={DIRECTOR}
            threads={[unreadGroup, activeDm]}
            onThreadsChange={vi.fn()}
            onOpenCreateGroup={vi.fn()}
            supervisorChatSlot={<div data-testid="sup-slot">主管槽位</div>}
          />
        </ToastProvider>
      </StudioContext.Provider>,
    );

    const tabs = await screen.findByTestId("mobile-comm-filter-tabs");
    expect(within(tabs).getByTestId("mobile-comm-filter-all")).toHaveTextContent("全部");
    expect(within(tabs).getByTestId("mobile-comm-filter-unread")).toHaveTextContent("未读");
    expect(within(tabs).getByTestId("mobile-comm-filter-running")).toHaveTextContent("运行中");
    expect(within(tabs).getByTestId("mobile-comm-filter-groups")).toHaveTextContent("群聊");

    // Dynamic group pill visible on root list row
    expect(screen.getByTestId(`mobile-comm-group-dynamic-pill-${unreadGroup.id}`)).toHaveTextContent("动态");

    // Filter: 群聊
    await user.click(screen.getByTestId("mobile-comm-filter-groups"));
    expect(screen.getByTestId(`comm-group-row-${unreadGroup.id}`)).toBeInTheDocument();
    expect(screen.queryByTestId(`comm-member-row-${DEV_BOT.memberId}`)).toBeNull();

    // Filter: 运行中
    await user.click(screen.getByTestId("mobile-comm-filter-running"));
    expect(await screen.findByTestId(`comm-member-row-${DEV_BOT.memberId}`)).toBeInTheDocument();
    expect(screen.queryByTestId(`comm-group-row-${unreadGroup.id}`)).toBeNull();

    // Filter: 未读
    await user.click(screen.getByTestId("mobile-comm-filter-unread"));
    expect(screen.getByTestId(`comm-group-row-${unreadGroup.id}`)).toBeInTheDocument();

    // Filter: 全部 + scroll restore
    await user.click(screen.getByTestId("mobile-comm-filter-all"));
    const scrollEl = screen.getByTestId("mobile-comm-scroll-list");
    Object.defineProperty(scrollEl, "scrollTop", { configurable: true, writable: true, value: 240 });
    fireEvent.scroll(scrollEl);
    expect(getMobileTabScroll("comm")).toBe(240);

    await user.click(screen.getByTestId(`comm-group-row-${unreadGroup.id}`));
    expect(await screen.findByTestId("group-chat-view")).toBeInTheDocument();
    expect(getMobileNavStackSnapshot().commDetailOpen).toBe(true);

    await user.click(await screen.findByTestId("unified-chat-header-back"));
    const restoredScroll = await screen.findByTestId("mobile-comm-scroll-list");
    expect(restoredScroll.scrollTop).toBe(240);
    expect(getMobileNavStackSnapshot().commDetailOpen).toBe(false);
  });

  it("unifies All-Projects mobile 沟通 through mobile-comm-page without stacked double-tab bar or hover-only arrows", async () => {
    const user = userEvent.setup();
    const globalGroup = makeThread({
      id: "gg-1",
      projectId: STUDIO_GLOBAL_SCOPE_ID,
      kind: "channel",
      title: "跨项目架构评审",
      participants: [GLOBAL_BOT.memberId, OWNER_MEMBER.memberId],
    });
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      const isGlobalUrl =
        url.includes(encodeURIComponent(STUDIO_GLOBAL_SCOPE_ID)) ||
        url.includes(STUDIO_GLOBAL_SCOPE_ID) ||
        url.includes("/org/global/");
      if (url.includes("/messages")) return jsonRes({ messages: [] });
      if (isGlobalUrl && url.includes("/members")) return jsonRes({ members: [GLOBAL_BOT] });
      if (isGlobalUrl && url.includes("/org/threads")) return jsonRes({ threads: [globalGroup] });
      if (url.includes("/org/members")) return jsonRes({ members: [OWNER_MEMBER, DIRECTOR, DEV_BOT] });
      if (url.includes("/org/threads")) return jsonRes({ threads: [] });
      if (url.includes("/dispatch")) return jsonRes({ thread: null, messages: [], jobs: [], skills: [] });
      if (url.includes("/member-agents")) return jsonRes({ agents: [] });
      return jsonRes({});
    });
    updateScopedCommMembers({ kind: "global" }, () => [GLOBAL_BOT]);
    upsertScopedCommThread({ kind: "global" }, globalGroup);

    render(
      <StudioContext.Provider value={makeStudio({ selectedProjectId: "all", activeTab: "global_chat" })}>
        <ToastProvider>
          <AllProjectsCommView projects={[PROJ_A, PROJ_B]} isMobileViewport />
        </ToastProvider>
      </StudioContext.Provider>,
    );

    // No legacy double-tab bar
    expect(screen.queryByTestId("mobile-global-comm-tab-global_chat")).toBeNull();
    expect(screen.queryByTestId("mobile-global-comm-tab-projects")).toBeNull();

    // Unified mobile list root with filter tabs and global rows
    const page = await screen.findByTestId("mobile-comm-page");
    expect(page).toHaveAttribute("data-comm-scope", "global");
    expect(screen.getByTestId("mobile-comm-filter-tabs")).toBeInTheDocument();
    const globalMySessions = await screen.findByTestId("mobile-comm-global-my-sessions");
    const globalChatRow = screen.getByTestId("mobile-comm-global-chat-row");
    expect(globalChatRow).toBeInTheDocument();
    expect(
      globalMySessions.compareDocumentPosition(globalChatRow) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(await screen.findByTestId(`mobile-comm-global-bot-${GLOBAL_BOT.memberId}`)).toBeInTheDocument();
    expect(await screen.findByTestId("comm-group-row-gg-1")).toBeInTheDocument();

    // Always-visible 44x44 expand chevron on project rows (never opacity-0)
    const projExpand = screen.getByTestId(`mobile-comm-global-project-expand-${PROJ_A.id}`);
    expect(projExpand.className).not.toContain("opacity-0");
    expect(projExpand.className).toContain("h-[44px]");
    expect(projExpand.className).toContain("w-[44px]");

    // Default-expanded project must NOT render a per-project 「我的会话」 header
    expect(projExpand).toHaveAttribute("aria-expanded", "true");
    expect(screen.queryByTestId("mobile-comm-my-sessions-header")).toBeNull();

    // Entering global chat hides bottom tab bar via commDetailOpen
    await user.click(screen.getByTestId("mobile-comm-global-chat-row"));
    expect(await screen.findByTestId("global-chat-mobile-header")).toBeInTheDocument();
    expect(getMobileNavStackSnapshot().commDetailOpen).toBe(true);

    await user.click(screen.getByTestId("unified-chat-header-back"));
    expect(await screen.findByTestId("mobile-comm-global-chat-row")).toBeInTheDocument();
    expect(getMobileNavStackSnapshot().commDetailOpen).toBe(false);
  });

  it("renders minimal 「我的会话」 header without self contact row, opens SpawnMemberAgentModal, and launches personal session into full-screen MobileWorkerLiveView", async () => {
    const user = userEvent.setup();
    vi.spyOn(memberAgentsApi, "listMemberAgents").mockResolvedValue({
      projectId: PROJ_A.id,
      memberId: OWNER_MEMBER.memberId,
      agents: [
        {
          id: "ma-1",
          projectId: PROJ_A.id,
          ownerMemberId: OWNER_MEMBER.memberId,
          ticketId: "tkt-ma-1",
          title: "分析关卡波次节奏",
          roleLabel: "只读探索",
          status: "running",
          providerId: "claude",
          modelId: null,
          liveActivity: null,
          createdAt: NOW - 2 * MIN,
          updatedAt: NOW - 10_000,
          endedAt: null,
          archivedAt: null,
        } as never,
      ],
    });

    const singleProjectGroup = makeThread({
      id: "grp-order-1",
      kind: "channel",
      title: "核心研发群",
      participants: [OWNER_MEMBER.memberId, DIRECTOR.memberId],
    });
    const openWorkerSpy = vi.fn();
    render(
      <StudioContext.Provider value={makeStudio({ openWorkerLiveSession: openWorkerSpy })}>
        <ToastProvider>
          <MobileCommPage
            projectId={PROJ_A.id}
            members={[OWNER_MEMBER, DIRECTOR, DEV_BOT]}
            directorMember={DIRECTOR}
            threads={[singleProjectGroup]}
            onThreadsChange={vi.fn()}
            onOpenCreateGroup={vi.fn()}
          />
        </ToastProvider>
      </StudioContext.Provider>,
    );

    const mySection = await screen.findByTestId("mobile-comm-my-agents-section");
    const groupsSection = await screen.findByTestId("mobile-comm-group-channels");
    expect(
      mySection.compareDocumentPosition(groupsSection) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    const myHeader = await screen.findByTestId("mobile-comm-my-sessions-header");
    expect(myHeader).toHaveTextContent("我的会话");
    expect(await within(myHeader).findByTestId("mobile-comm-my-sessions-status")).toHaveTextContent("1 运行中");
    expect(myHeader.querySelector("[data-avatar-kind]")).toBeNull();
    expect(within(myHeader).queryByText("林川")).toBeNull();
    expect(within(myHeader).queryByText("总制作人")).toBeNull();

    // Always-visible 44x44 + spawn button opens SpawnMemberAgentModal
    const spawnBtn = within(myHeader).getByTestId("mobile-comm-my-sessions-spawn-btn");
    expect(spawnBtn.className).toContain("h-[44px]");
    expect(spawnBtn.className).toContain("w-[44px]");
    await user.click(spawnBtn);
    expect(await screen.findByTestId("spawn-member-agent-modal")).toBeInTheDocument();
    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() => expect(screen.queryByTestId("spawn-member-agent-modal")).toBeNull());

    // Tap personal agent row -> opens full-screen MobileWorkerLiveView (NOT openWorkerLiveSession)
    const workerBtn = await screen.findByTestId("mobile-comm-worker-tkt-ma-1");
    expect(workerBtn.className).toContain("gs-mob-comm-child");
    await user.click(workerBtn);
    const liveView = await screen.findByTestId("mobile-worker-live-view");
    expect(liveView).toBeInTheDocument();
    const livePanel = within(liveView).getByTestId("worker-live-chat-panel");
    expect(livePanel.className).toContain("bg-[var(--page-canvas,var(--gs-bg))]");
    expect(livePanel.className.split(/\s+/)).not.toContain("bg-[var(--gs-bg)]");
    expect(livePanel.querySelector("[data-chat-stream-avatar='true']")).toBeNull();
    expect(openWorkerSpy).not.toHaveBeenCalled();
    expect(getMobileNavStackSnapshot().workerSessionOpen).toBe(true);

    // Back returns straight to list
    await user.click(screen.getByTestId("unified-chat-header-back"));
    expect(await screen.findByTestId("mobile-comm-my-sessions-header")).toBeInTheDocument();
    expect(getMobileNavStackSnapshot().workerSessionOpen).toBe(false);
  });

  it("layers bot sub-tree into 主聊天 / 子会话 / AI 助手 with unboxed 44px sub-rows and AI 助手 (N) switcher sheet inside chat", async () => {
    const user = userEvent.setup();
    const sessions = [1, 2, 3, 4].map((n) =>
      makeThread({
        id: `dm-${n}`,
        title: `子会话 ${n}`,
        ownerMemberId: DEV_BOT.memberId,
        updatedAt: NOW - n * MIN,
      }),
    );
    const jobs = [1, 2, 3, 4].map((n) =>
      makeJob(`job-b-${n}`, {
        taskTitle: `并发任务 ${n}`,
        status: n === 1 ? "running" : "done",
        ownerMemberId: DEV_BOT.memberId,
        updatedAt: NOW - n * MIN,
      }),
    );
    vi.spyOn(api, "getProjectDispatch").mockResolvedValue({
      thread: { projectId: PROJ_A.id, status: "working" } as never,
      messages: [],
      jobs,
      skills: [],
    });

    const openWorkerSpy = vi.fn();
    render(
      <StudioContext.Provider value={makeStudio({ openWorkerLiveSession: openWorkerSpy })}>
        <ToastProvider>
          <MobileCommPage
            projectId={PROJ_A.id}
            members={[OWNER_MEMBER, DIRECTOR, DEV_BOT]}
            directorMember={DIRECTOR}
            threads={sessions}
            onThreadsChange={vi.fn()}
            onOpenCreateGroup={vi.fn()}
          />
        </ToastProvider>
      </StudioContext.Provider>,
    );

    const devChildren = await screen.findByTestId(`comm-member-sessions-${DEV_BOT.memberId}`);
    const mainBtn = within(devChildren).getByTestId(`mobile-comm-bot-main-${DEV_BOT.memberId}`);
    expect(mainBtn.className).toContain("gs-mob-comm-child");
    expect(mainBtn.className).not.toContain("surface-selected");
    const commCss = fs.readFileSync(
      path.resolve(__dirname, "../src/styles/v3/comm.css"),
      "utf8",
    );
    const childCss = commCss.match(/\.gs-mob-comm-child\s*\{[\s\S]*?\}/)?.[0] ?? "";
    expect(childCss).toContain("min-height: 44px;");
    expect(childCss).toContain("border: 0;");

    expect(within(devChildren).getByTestId(`mobile-comm-threads-label-${DEV_BOT.memberId}`)).toHaveTextContent("子会话");
    expect(within(devChildren).getByTestId(`mobile-comm-threads-more-${DEV_BOT.memberId}`)).toHaveTextContent("查看更多 (1)");
    expect(within(devChildren).getByTestId(`mobile-comm-agents-label-${DEV_BOT.memberId}`)).toHaveTextContent("AI 助手");
    expect(within(devChildren).getByTestId(`mobile-comm-agents-label-${DEV_BOT.memberId}`)).toHaveTextContent("1 运行中 · 4");
    expect(within(devChildren).getByTestId(`mobile-comm-children-more-${DEV_BOT.memberId}`)).toHaveTextContent("查看更多 (1)");

    // Open bot main chat -> verify AI 助手 (N) pill opens MobileCommSubAgentsSheet
    await user.click(mainBtn);
    expect(await screen.findByTestId("member-chat-view")).toBeInTheDocument();
    const agentsPill = screen.getByTestId("mobile-chat-agents-pill");
    expect(agentsPill).toHaveTextContent("AI 助手 (1)");

    await user.click(agentsPill);
    const sheet = await screen.findByTestId("mobile-comm-subagents-sheet");
    expect(within(sheet).getByTestId("mobile-subagents-main")).toBeInTheDocument();
    expect(within(sheet).getByTestId("mobile-subagents-worker-job-b-1")).toBeInTheDocument();

    // Tap worker in sheet -> pushes MobileWorkerLiveView; Back returns to member chat (NOT list)
    await user.click(within(sheet).getByTestId("mobile-subagents-worker-job-b-1"));
    expect(await screen.findByTestId("mobile-worker-live-view")).toBeInTheDocument();
    expect(openWorkerSpy).not.toHaveBeenCalled();
    expect(getMobileNavStackSnapshot().workerSessionOpen).toBe(true);

    await user.click(screen.getByTestId("unified-chat-header-back"));
    expect(await screen.findByTestId("member-chat-view")).toBeInTheDocument();
    expect(getMobileNavStackSnapshot().workerSessionOpen).toBe(false);
    expect(getMobileNavStackSnapshot().commDetailOpen).toBe(true);
  });

  it("exposes 结项归档 inside mobile group ⋯ menu and replaces composer with read-only footer when concluded", async () => {
    const user = userEvent.setup();
    const activeDynamic = makeThread({
      id: "grp-dyn-mob",
      kind: "channel",
      title: "动态讨伐规划",
      participants: [OWNER_MEMBER.memberId, DIRECTOR.memberId],
      isDynamicGroup: true,
      groupStatus: "active",
      groupMaxMessages: 8,
    });
    vi.spyOn(api, "listOrgThreadMessages").mockResolvedValue({
      thread: activeDynamic,
      messages: [makeMessage({ id: "m-1", threadId: activeDynamic.id, bodyMd: "第一条" })],
    });

    const { rerender } = render(
      <StudioContext.Provider value={makeStudio()}>
        <GroupChatView projectId={PROJ_A.id} thread={activeDynamic} members={[OWNER_MEMBER, DIRECTOR]} />
      </StudioContext.Provider>,
    );

    const moreBtn = await screen.findByTestId("group-chat-mobile-more-btn");
    await user.click(moreBtn);
    const concludeMenuItem = await screen.findByTestId("group-chat-menu-conclude");
    expect(concludeMenuItem).toHaveTextContent("结项归档");
    await user.click(concludeMenuItem);
    expect(await screen.findByTestId("group-conclude-dialog")).toBeInTheDocument();
    fireEvent.keyDown(document, { key: "Escape" });

    // Concluded dynamic group on mobile renders read-only footer instead of composer
    const concludedDynamic: GroupChatThread = {
      ...activeDynamic,
      groupStatus: "archived",
      archivedAt: NOW,
      concludedAt: NOW,
    };
    vi.spyOn(api, "listOrgThreadMessages").mockResolvedValue({
      thread: concludedDynamic,
      messages: [],
    });
    rerender(
      <StudioContext.Provider value={makeStudio()}>
        <GroupChatView projectId={PROJ_A.id} thread={concludedDynamic} members={[OWNER_MEMBER, DIRECTOR]} />
      </StudioContext.Provider>,
    );

    expect(await screen.findByTestId("group-concluded-readonly-footer")).toHaveTextContent(
      "本次动态讨论已结项归档",
    );
    expect(screen.queryByTestId("group-chat-input")).toBeNull();
  });

  it("polishes all 5 Quiet Style v4 rich cards and 2-line mission strip for 390px", async () => {
    const user = userEvent.setup();
    const onOpenAgent = vi.fn();
    const onOpenReport = vi.fn();
    const onOpenPreview = vi.fn();
    const onOpenPlan = vi.fn();
    const onResolve = vi.fn().mockResolvedValue(undefined);

    const cards: OrgMessage[] = [
      makeMessage({
        id: "c-prog",
        payload: {
          cardKind: "progress_capsule",
          title: "并行任务进度",
          items: [{ jobId: "j-cap-1", title: "碰撞检测修复", status: "running" }],
        },
      }),
      makeMessage({
        id: "c-dec",
        payload: {
          cardKind: "decision_card",
          title: "护甲减伤曲线选择",
          status: "pending_decision",
          options: [
            { value: "linear", label: "线性公式", tone: "primary" },
            { value: "curve", label: "渐近曲线", tone: "neutral" },
          ],
        },
      }),
      makeMessage({
        id: "c-exp",
        payload: {
          cardKind: "explore_plan_card",
          planId: "plan-9",
          title: "连击节奏探索方案",
          keyPoints: ["要点一", "要点二", "要点三"],
        },
      }),
      makeMessage({
        id: "c-out",
        payload: {
          cardKind: "outcome_card",
          title: "连击原型交付完成",
          summary: "已完成三段攻击帧窗与受击反馈",
          changedFilesCount: 4,
          reportTaskId: "task-out-1",
          totalCoordTokens: 4200,
          totalWorkerTokens: 19100,
          totalCostUsd: 0.14,
        },
      }),
    ];

    render(
      <RightDockActionsContext.Provider
        value={{
          openRightDockPane: vi.fn(),
          activateRightDockTab: vi.fn(),
          closeRightDockTab: vi.fn(),
          closeRightDock: vi.fn(),
          openExternalLink: vi.fn(),
        }}
      >
        <div className="space-y-4">
          {cards.map((m) => (
            <OrgMessageCard
              key={m.id}
              projectId={PROJ_A.id}
              message={m}
              onOpenAgentSession={onOpenAgent}
              onOpenReport={onOpenReport}
              onOpenPreview={onOpenPreview}
              onOpenExplorePlan={onOpenPlan}
              onResolveDecision={onResolve}
            />
          ))}
        </div>
      </RightDockActionsContext.Provider>,
    );

    // 1. progress_capsule >= 44px row
    const progRow = screen.getByTestId("org-msg-progress-item-c-prog-j-cap-1");
    expect(progRow.className).toContain("min-h-[44px]");
    await user.click(progRow);
    expect(onOpenAgent).toHaveBeenCalledWith("j-cap-1");

    // 2. decision_card vertical 44px buttons & instant collapse
    const optBtn = screen.getByTestId("org-msg-decision-opt-c-dec-linear");
    expect(optBtn.className).toContain("max-sm:!h-[44px]");
    expect(optBtn.className).toContain("max-sm:w-full");
    await user.click(optBtn);
    await waitFor(() =>
      expect(screen.getByTestId("org-msg-decision-card-c-dec")).toHaveTextContent("已决策：线性公式"),
    );

    // 3. explore_plan_card collapsible points on mobile
    const expCard = screen.getByTestId("org-msg-explore-plan-c-exp");
    expect(within(expCard).queryByText("要点三")).toBeNull();
    await user.click(screen.getByTestId("org-msg-explore-points-toggle-c-exp"));
    expect(within(expCard).getByText("要点三")).toBeInTheDocument();

    // 4. outcome_card actions (report + preview) & 2-line token breakdown
    await user.click(screen.getByTestId("org-msg-mission-report-link-c-out-0"));
    expect(onOpenReport).toHaveBeenCalledWith("task-out-1");
    await user.click(screen.getByTestId("org-msg-outcome-preview-c-out"));
    expect(onOpenPreview).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("org-msg-mission-usage-c-out")).toHaveTextContent("协调 4.2k (18%)");
    expect(screen.getByTestId("org-msg-mission-usage-c-out")).toHaveTextContent("执行 19.1k (82%)");

    // 5. MemberChatView mission strip splits cleanly onto 2 lines on < 640px
    const dmSession = makeThread({ id: "dm-1", title: "战斗调优" });
    render(
      <StudioContext.Provider value={makeStudio()}>
        <MemberChatView
          projectId={PROJ_A.id}
          member={DEV_BOT}
          sessions={[dmSession]}
          activeThreadId="dm-1"
          missions={[makeMission()]}
        />
      </StudioContext.Provider>,
    );
    const strip = screen.getByTestId("member-chat-mission-strip");
    expect(strip.className).toContain("flex-col");
    expect(strip.className).toContain("sm:flex-row");
    expect(within(strip).getByTestId("member-chat-mission-tokens")).toHaveTextContent("协调 4.2k (18%)");
  });

  it("renders ComposerPlusMenu as a Bottom Sheet on 390px and keeps desktop 1440px view unchanged", async () => {
    const user = userEvent.setup();
    const { unmount } = render(
      <UnifiedChatComposer
        variant="canvas"
        testIdPrefix="mob-test"
        value=""
        onChange={vi.fn()}
        placeholder="发送消息…"
        action={{ sending: false, canSubmit: false }}
        onSend={vi.fn()}
        slots={{
          attachments: {
            enabled: true,
            imageCount: 0,
            maxImages: 4,
            onPickFiles: vi.fn(),
          },
          mention: {
            label: "提及成员",
            onTrigger: vi.fn(),
          },
        }}
      />,
    );

    await user.click(screen.getByTestId("mob-test-plus-trigger-btn"));
    const sheet = await screen.findByTestId("mob-test-plus-menu");
    expect(sheet).toHaveAttribute("role", "dialog");
    expect(within(sheet).getByTestId("mob-test-attach-image-item").className).toContain("min-h-[44px]");
    unmount();

    // Desktop 1440px regression check: AllProjectsCommView stays on desktop Col3 path
    setViewport(1440);
    render(
      <StudioContext.Provider value={makeStudio({ selectedProjectId: "all", activeTab: "global_chat" })}>
        <AllProjectsCommView projects={[PROJ_A]} isMobileViewport={false} />
      </StudioContext.Provider>,
    );
    expect(screen.getByTestId("all-projects-comm-view")).toBeInTheDocument();
    expect(screen.queryByTestId("mobile-comm-page")).toBeNull();
  });

  it("merges bot scheduling_tickets fetched via listMemberAgents into the AI 助手 (N) pill and sheet", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "getProjectDispatch").mockResolvedValue({
      thread: { projectId: PROJ_A.id, status: "working" } as never,
      messages: [],
      jobs: [],
      skills: [],
    });
    vi.spyOn(api, "listMemberAgents").mockImplementation(async (pid, mid) => {
      if (mid === DEV_BOT.memberId) {
        return {
          projectId: pid,
          memberId: mid,
          agents: [
            {
              ticketId: "tkt-bot-run-9",
              projectId: PROJ_A.id,
              ownerMemberId: DEV_BOT.memberId,
              title: "联调连击判定窗口",
              roleLabel: "战斗程序",
              status: "running",
              createdAt: NOW - 2 * MIN,
              updatedAt: NOW - MIN,
            } as never,
          ],
        };
      }
      return { projectId: pid, memberId: mid, agents: [] };
    });

    render(
      <StudioContext.Provider value={makeStudio()}>
        <ToastProvider>
          <MobileCommPage
            projectId={PROJ_A.id}
            members={[OWNER_MEMBER, DIRECTOR, DEV_BOT]}
            directorMember={DIRECTOR}
            threads={[]}
            onThreadsChange={vi.fn()}
            onOpenCreateGroup={vi.fn()}
          />
        </ToastProvider>
      </StudioContext.Provider>,
    );

    const devChildren = await screen.findByTestId(`comm-member-sessions-${DEV_BOT.memberId}`);
    expect(within(devChildren).getByTestId(`mobile-comm-agents-label-${DEV_BOT.memberId}`)).toHaveTextContent(
      "1 运行中 · 1",
    );

    await user.click(within(devChildren).getByTestId(`mobile-comm-bot-main-${DEV_BOT.memberId}`));
    const pill = await screen.findByTestId("mobile-chat-agents-pill");
    expect(pill).toHaveTextContent("AI 助手 (1)");

    await user.click(pill);
    const sheet = await screen.findByTestId("mobile-comm-subagents-sheet");
    expect(within(sheet).getByTestId("mobile-subagents-worker-tkt-bot-run-9")).toBeInTheDocument();
  });

  it("v9.1: integrates single 48px header with hidden-by-default search, no floating ..., flush 主聊天, tree guide, and always-visible 我的 AI 助手 even with bot-only members", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "getProjectDispatch").mockResolvedValue({
      thread: { projectId: PROJ_A.id, status: "idle" } as never,
      messages: [],
      jobs: [],
      skills: [],
    });
    vi.spyOn(api, "listMemberAgents").mockResolvedValue({
      projectId: PROJ_A.id,
      memberId: DIRECTOR.memberId,
      agents: [],
    });

    render(
      <StudioContext.Provider value={makeStudio()}>
        <ToastProvider>
          <div className="flex flex-col">
            <MobileShellHeader
              activeMobileRootTab="comm"
              headerProps={{
                settingsSection: "general",
                connectionChannel: "lan_direct",
                onOpenSettings: vi.fn(),
                displayName: "制作人",
                username: "admin",
                roleLabel: "Owner",
                mustChangePassword: false,
                loadingData: false,
                topAccountMenuOpen: false,
                onTopAccountMenuOpenChange: vi.fn(),
                onOpenAccountModal: vi.fn(),
                onRefreshAll: vi.fn(),
                onLogout: vi.fn(),
                activeTab: "chat",
                projectViewMode: "comm",
                projectName: "3DBubbleShoter",
                wsStatus: "connected",
                triageCount: 13,
                activeWorkersCount: 0,
                mobileDrawerOpen: false,
                executionDrawerOpen: false,
                onOpenDrawer: vi.fn(),
                onToggleExecutionDrawer: vi.fn(),
                onNavigateBack: vi.fn(),
                canGoBack: false,
              }}
            />
            <MobileCommPage
              projectId={PROJ_A.id}
              // Simulate legacy project whose project_members contains ONLY bots (no human row)
              members={[DIRECTOR, DEV_BOT]}
              directorMember={DIRECTOR}
              threads={[]}
              onThreadsChange={vi.fn()}
              onOpenCreateGroup={vi.fn()}
            />
          </div>
        </ToastProvider>
      </StudioContext.Provider>,
    );

    const header = screen.getByTestId("mobile-project-header");
    expect(within(header).queryByTestId("mobile-header-view-label")).toBeNull();
    expect(within(header).queryByTestId("mobile-open-inspector-button")).toBeNull();
    expect(screen.queryByTestId("mobile-comm-control-bar")).toBeNull();
    expect(screen.queryByTestId("mobile-comm-search-input")).toBeNull();

    // Tap header search toggle -> expands inline search bar
    await user.click(within(header).getByTestId("mobile-header-search-btn"));
    expect(await screen.findByTestId("mobile-comm-search-input")).toBeInTheDocument();
    await user.click(screen.getByTestId("mobile-comm-search-cancel"));
    await waitFor(() => expect(screen.queryByTestId("mobile-comm-search-input")).toBeNull());

    // Minimal 「我的会话」 header renders even without explicit human member row
    const botOnlyMyHeader = await screen.findByTestId("mobile-comm-my-sessions-header");
    expect(botOnlyMyHeader).toHaveTextContent("我的会话");
    expect(botOnlyMyHeader.querySelector("[data-avatar-kind]")).toBeNull();

    // No floating ... button on mobile bot row; expanded sub-list uses tree guide + flush 主聊天
    expect(screen.queryByTestId(`comm-member-more-${DEV_BOT.memberId}`)).toBeNull();
    const supChildren = await screen.findByTestId("mobile-comm-supervisor-children");
    expect(supChildren.className).toContain("gs-mob-comm-sublist");
    const mainBtn = within(supChildren).getByTestId(`mobile-comm-bot-main-${DIRECTOR.memberId}`);
    expect(mainBtn.className).toContain("gs-mob-comm-child-strong");
    expect(mainBtn.className).not.toContain("surface-selected");
  });
});

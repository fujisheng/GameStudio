import fs from "node:fs";
import path from "node:path";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  OrgProjectPermissionsMap,
  Project,
  ProjectOrgMember,
  StudioOverviewProjectCard,
  User,
} from "@gamestudio/protocol";
import { GameCreatorStudioView } from "../src/components/GameCreatorStudioView";
import { GroupChatView } from "../src/components/v3/comm/GroupChatView";
import { ProjectPulseCard } from "../src/components/v3/global/ProjectPulseCard";
import { MobileCommPage } from "../src/components/v3/mobile/MobileCommPage";
import { PrimaryIconRail } from "../src/components/v3/shell/PrimaryIconRail";
import { ChatCol2Panel } from "../src/components/v3/shell/col2/ChatCol2Panel";
import { api, type ProjectBlueprint } from "../src/lib/api";
import type { OrgThreadV3 } from "../src/lib/api-v3/threads";
import { RightDockActionsContext } from "../src/lib/right-dock";
import { StudioContext, type StudioContextValue } from "../src/lib/store";
import { WorkspaceV3Provider } from "../src/lib/v3/workspace-context";
import { ToastProvider } from "../src/components/ui/Toast";

const WEB_ROOT = path.resolve(__dirname, "..");
const NOW = 1_766_800_000_000;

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
};

const TEST_USER: User = {
  id: "u-r3-1",
  username: "producer",
  displayName: "林策",
  role: "admin",
  permissions: [],
  allProjects: true,
  projectAccess: [],
  isActive: true,
  mustChangePassword: false,
  avatarId: "h01",
  avatarTone: "slate",
  avatarUrl: null,
  createdAt: NOW,
  updatedAt: NOW,
};

const TEST_PROJECT: Project = {
  id: "p-star",
  name: "星际幸存者",
  slug: "star-survivor",
  description: "轻肉鸽动作弹幕生存游戏",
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

const BOT_DIRECTOR: ProjectOrgMember = {
  id: "pm-dir",
  projectId: TEST_PROJECT.id,
  memberId: "m-dir",
  kind: "bot",
  slug: "star-lead",
  displayName: "星领",
  userId: null,
  orgRole: "director",
  title: "项目主管",
  reportsToMemberId: null,
  permissions: PERMS,
  notifyPrefs: {},
  avatar: { presetId: "b01", tone: "slate" },
  sourceTemplateId: null,
  sourceTemplateVersion: null,
  templateSnapshot: {},
  overrides: {},
  enabled: true,
  isActive: true,
  joinedAt: NOW,
};

const BOT_DEV: ProjectOrgMember = {
  id: "pm-dev",
  projectId: TEST_PROJECT.id,
  memberId: "m-dev",
  kind: "bot",
  slug: "dev-zhou",
  displayName: "周程序",
  userId: null,
  orgRole: "member",
  title: "主程序",
  reportsToMemberId: "m-dir",
  permissions: PERMS,
  notifyPrefs: {},
  avatar: { presetId: "b02", tone: "sage" },
  sourceTemplateId: null,
  sourceTemplateVersion: null,
  templateSnapshot: {},
  overrides: {},
  enabled: true,
  isActive: true,
  joinedAt: NOW,
};

const HUMAN_LIN: ProjectOrgMember = {
  id: "pm-lin",
  projectId: TEST_PROJECT.id,
  memberId: "m-lin",
  kind: "human",
  slug: "lin-ce",
  displayName: "林策",
  userId: TEST_USER.id,
  orgRole: "owner",
  title: "制作人",
  reportsToMemberId: null,
  permissions: PERMS,
  notifyPrefs: {},
  avatar: { presetId: "h03", tone: "stone" },
  sourceTemplateId: null,
  sourceTemplateVersion: null,
  templateSnapshot: {},
  overrides: {},
  enabled: true,
  isActive: true,
  joinedAt: NOW,
};

const GROUP_THREAD: OrgThreadV3 = {
  id: "th-grp-r3",
  projectId: TEST_PROJECT.id,
  kind: "channel",
  title: "M2 核心战斗协作",
  description: "合成公式与打击感同步",
  settings: { mentionOnly: true },
  ownerMemberId: "m-dir",
  workItemId: null,
  isPrivate: false,
  participants: [BOT_DIRECTOR.memberId, BOT_DEV.memberId, HUMAN_LIN.memberId],
  version: 1,
  unreadCount: 1,
  lastMessagePreview: "已完成一版震屏曲线",
  createdByMemberId: HUMAN_LIN.memberId,
  createdAt: NOW,
  updatedAt: NOW,
  archivedAt: null,
};

const BASE_BLUEPRINT: ProjectBlueprint = {
  projectId: TEST_PROJECT.id,
  stage: "concept_review",
  ideaMd: "做一款 15 分钟一局的冰火元素合成肉鸽塔防。",
  conceptDocMd: "# 星际幸存者 · 总概念方案\n\n## 核心循环\n\n探索、收集碎片、合成武器。\n\n> 节奏保持 90 秒一次构筑正反馈。",
  techDocMd: "# 技术方案\n\n对象池与零 GC 伤害飘字。",
  artDocMd: "# 美术与界面\n\n高可读暗空星域与冰蓝减速高光特效。",
  gameplayDocMd: "# 玩法与数值\n\n冰火双属性叠加触发蒸汽爆裂。",
  qaDocMd: "# QA 验收\n\n600 同屏单位稳定 60fps。",
  plannedTasks: [
    {
      key: "task-1",
      title: "编写冰霜与火焰防御塔核心机制",
      description: "实现元素附着、减速与爆裂反应。",
      discipline: "tech",
      taskType: "code",
      capabilitySlugs: [],
      dependsOnKeys: [],
      acceptanceCriteria: "冰火联动伤害计算准确。",
      requireGate: true,
    },
  ],
  revisionHistory: [],
  discussionId: "disc-r3",
  activeWorkflowRunId: null,
  pendingAiAction: null,
  updatedAt: NOW,
};

function makeRightDockActions() {
  return {
    openRightDockPane: vi.fn(),
    closeRightDockTab: vi.fn(),
    toggleRightDock: vi.fn(),
    focusRightDockTab: vi.fn(),
    updateRightDockTab: vi.fn(),
    setRightDockOpen: vi.fn(),
    openExternalLink: vi.fn(),
    promoteToMain: vi.fn(),
  };
}

function makeStudioMock(overrides: Partial<StudioContextValue> = {}): StudioContextValue {
  const openCreateProjectModal = vi.fn();
  return {
    user: TEST_USER,
    projects: [TEST_PROJECT],
    selectedProjectId: TEST_PROJECT.id,
    setSelectedProjectId: vi.fn(),
    selectedDiscussionId: "disc-r3",
    discussionDeltasById: {},
    discussionVersionById: {},
    clearDiscussionDeltas: vi.fn(),
    skills: [],
    inbox: { blockers: [], gates: [], unreadCount: 0 } as unknown as StudioContextValue["inbox"],
    dagByProject: { [TEST_PROJECT.id]: { tasks: [], edges: [] } } as unknown as StudioContextValue["dagByProject"],
    taskDetailsVersion: 0,
    can: () => true,
    openCreateProjectModal,
    openTaskInspector: vi.fn(),
    openTaskChat: vi.fn(),
    refreshProjectDag: vi.fn().mockResolvedValue(undefined),
    refreshWorkflows: vi.fn().mockResolvedValue(undefined),
    refreshInbox: vi.fn().mockResolvedValue(undefined),
    navigationBackTarget: null,
    goBackNavigation: vi.fn(),
    activeTab: "studio",
    setActiveTab: vi.fn(),
    projectViewMode: "overview",
    setProMode: vi.fn(),
    openProjectView: vi.fn(),
    col1Mode: "rail",
    toggleCol1Mode: vi.fn(),
    setCol2Open: vi.fn(),
    theme: "dark",
    toggleTheme: vi.fn(),
    openSettings: vi.fn(),
    settingsSection: "general",
    setAccountModalOpen: vi.fn(),
    refreshAll: vi.fn().mockResolvedValue(undefined),
    refreshRuntimeAndDispatch: vi.fn().mockResolvedValue(undefined),
    loadingData: false,
    logout: vi.fn().mockResolvedValue(undefined),
    serverRestartState: { phase: "idle" } as StudioContextValue["serverRestartState"],
    wsStatus: "connected",
    dispatchOverview: {
      projects: [],
      pendingDecisions: [],
      pendingEvolutionCount: 0,
    } as unknown as StudioContextValue["dispatchOverview"],
    members: [BOT_DIRECTOR, BOT_DEV, HUMAN_LIN],
    currentMemberId: HUMAN_LIN.memberId,
    orgMembersVersionByProject: {},
    orgMessagesVersionByProject: {},
    dispatchVersionByProject: {},
    liveWorkerActivityByTicketId: {},
    focusedWorkerSessionJobId: null,
    sendShortcut: "enter",
    ...overrides,
  } as unknown as StudioContextValue;
}

function makeRailProps() {
  return {
    onOpenCommandPalette: vi.fn(),
    accountMenuOpen: false,
    setAccountMenuOpen: vi.fn(),
    accountMenuRef: { current: null },
    quotaPopoverOpen: false,
    setQuotaPopoverOpen: vi.fn(),
    subscriptionUsage: null,
    subscriptionUsageLoading: false,
    subscriptionUsageError: null,
    onRefreshSubscriptionUsage: vi.fn(),
    roleLabel: "制作人",
    dismissedDefaultPwdNotice: true,
    setDismissedDefaultPwdNotice: vi.fn(),
    hasRuntimeDrift: false,
    needsRepoRebuild: false,
    needsServerRestart: false,
    canSelfRebuild: false,
    rebuildingBackendServer: false,
    restartingBackendServer: false,
    reloadingLatestWeb: false,
    isNativeApp: false,
    isLocalDesktopServer: false,
    clientBundleStale: false,
    serverWebBuildMismatch: false,
    pendingMigrationsCount: 0,
    onSelfRebuildFromMenu: vi.fn(),
    onRestartServerFromMenu: vi.fn(),
    onReloadLatestWeb: vi.fn(),
  };
}

function readSrc(rel: string): string {
  return fs.readFileSync(path.join(WEB_ROOT, rel), "utf8");
}

function extractCssBlock(css: string, selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = css.match(new RegExp(`${escaped}\\s*\\{([^}]*)\\}`));
  return match?.[1] ?? "";
}

describe("Trial Polish R3 Track 1: 100% circular avatars & badges", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("renders circular project badge in PrimaryIconRail for both single-project and all-projects scopes", () => {
    const { rerender } = render(
      <StudioContext.Provider value={makeStudioMock({ activeTab: "chat", projectViewMode: "comm" })}>
        <WorkspaceV3Provider>
          <PrimaryIconRail {...makeRailProps()} />
        </WorkspaceV3Provider>
      </StudioContext.Provider>,
    );

    const trigger = screen.getByTestId("project-switcher-trigger");
    const projectBadge = trigger.querySelector(".gs-v2-proj-badge");
    expect(projectBadge).not.toBeNull();
    expect(projectBadge).toHaveAttribute("data-avatar-shape", "circle");
    expect(projectBadge?.className).toContain("rounded-full");
    expect(projectBadge?.className).not.toContain("!rounded-[7px]");

    rerender(
      <StudioContext.Provider
        value={makeStudioMock({ activeTab: "global_board", selectedProjectId: "all" })}
      >
        <WorkspaceV3Provider>
          <PrimaryIconRail {...makeRailProps()} />
        </WorkspaceV3Provider>
      </StudioContext.Provider>,
    );

    const allBadge = screen.getByTestId("project-switcher-trigger").querySelector(".gs-v2-proj-badge");
    expect(allBadge).not.toBeNull();
    expect(allBadge).toHaveAttribute("data-avatar-shape", "circle");
    expect(allBadge?.className).toContain("rounded-full");
    expect(allBadge?.className).not.toContain("!rounded-[7px]");
  });

  it("renders circular # group avatar in ChatCol2Panel and MobileCommPage", async () => {
    vi.spyOn(api, "listProjectOrgMembers").mockResolvedValue({
      members: [BOT_DIRECTOR, BOT_DEV, HUMAN_LIN],
    } as never);
    vi.spyOn(api, "getProjectDispatch").mockResolvedValue({ jobs: [] } as never);
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes("/threads")) {
        return new Response(JSON.stringify({ threads: [GROUP_THREAD] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(JSON.stringify({ members: [BOT_DIRECTOR, BOT_DEV, HUMAN_LIN], jobs: [] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });

    const { unmount } = render(
      <StudioContext.Provider value={makeStudioMock({ activeTab: "chat", projectViewMode: "comm" })}>
        <RightDockActionsContext.Provider value={makeRightDockActions() as never}>
          <WorkspaceV3Provider>
            <ChatCol2Panel
              projectId={TEST_PROJECT.id}
              project={TEST_PROJECT}
              onCollapse={vi.fn()}
              onOpenCreateGroup={vi.fn()}
            />
          </WorkspaceV3Provider>
        </RightDockActionsContext.Provider>
      </StudioContext.Provider>,
    );

    const col2GroupAvatar = await screen.findByTestId(`col2-chat-group-avatar-${GROUP_THREAD.id}`);
    expect(col2GroupAvatar).toHaveAttribute("data-avatar-shape", "circle");
    expect(col2GroupAvatar.className).toContain("rounded-full");
    expect(col2GroupAvatar.className).not.toContain("rounded-[10px]");
    unmount();

    render(
      <ToastProvider>
        <StudioContext.Provider value={makeStudioMock({ activeTab: "chat", projectViewMode: "comm" })}>
          <RightDockActionsContext.Provider value={makeRightDockActions() as never}>
            <WorkspaceV3Provider>
              <MobileCommPage
                projectId={TEST_PROJECT.id}
                members={[BOT_DIRECTOR, BOT_DEV, HUMAN_LIN]}
                directorMember={BOT_DIRECTOR}
                threads={[GROUP_THREAD]}
                onThreadsChange={vi.fn()}
                onOpenCreateGroup={vi.fn()}
              />
            </WorkspaceV3Provider>
          </RightDockActionsContext.Provider>
        </StudioContext.Provider>
      </ToastProvider>,
    );

    const mobGroupAvatar = await screen.findByTestId(`mobile-comm-group-avatar-${GROUP_THREAD.id}`);
    expect(mobGroupAvatar).toHaveAttribute("data-avatar-shape", "circle");
    expect(mobGroupAvatar.className).toContain("rounded-full");
    expect(mobGroupAvatar.className).not.toContain("rounded-[10px]");
  });

  it("renders circular header # avatar and message avatar button in GroupChatView", async () => {
    vi.spyOn(api, "listOrgThreadMessages").mockResolvedValue({
      thread: GROUP_THREAD,
      messages: [
        {
          id: "msg-r3-1",
          projectId: TEST_PROJECT.id,
          threadId: GROUP_THREAD.id,
          authorMemberId: BOT_DEV.memberId,
          authorUserId: null,
          authorDisplayName: BOT_DEV.displayName,
          authorKind: "bot",
          msgType: "chat",
          subject: "",
          bodyMd: "压测已覆盖 600 单位。",
          hopCount: 0,
          createdAt: NOW,
        },
      ],
    } as never);

    render(
      <StudioContext.Provider value={makeStudioMock({ activeTab: "chat", projectViewMode: "comm" })}>
        <RightDockActionsContext.Provider value={makeRightDockActions() as never}>
          <GroupChatView
            projectId={TEST_PROJECT.id}
            thread={GROUP_THREAD}
            members={[BOT_DIRECTOR, BOT_DEV, HUMAN_LIN]}
          />
        </RightDockActionsContext.Provider>
      </StudioContext.Provider>,
    );

    const headerAvatar = screen.getByTestId("group-chat-header-avatar");
    expect(headerAvatar).toHaveAttribute("data-avatar-shape", "circle");
    expect(headerAvatar.className).toContain("rounded-full");
    expect(headerAvatar.className).not.toContain("rounded-[5px]");

    const msgAvatarBtn = await screen.findByTestId("group-msg-avatar-msg-r3-1");
    expect(msgAvatarBtn.className).toContain("rounded-full");
    expect(msgAvatarBtn.className).not.toContain("rounded-md");
  });

  it("renders circular project badge and circular running member avatars in ProjectPulseCard", () => {
    const card: StudioOverviewProjectCard = {
      pulse: {
        id: TEST_PROJECT.id,
        projectId: TEST_PROJECT.id,
        name: TEST_PROJECT.name,
        projectName: TEST_PROJECT.name,
        slug: TEST_PROJECT.slug,
        engineType: "unity",
        totalCount: 10,
        doneCount: 6,
        runningCount: 2,
        activeWorkersCount: 2,
        pendingDecisionCount: 0,
        activeGoal: "M2 核心战斗闭环",
      },
      milestone: {
        id: "m-2",
        title: "M2 核心战斗闭环",
        progressPct: 60,
        dueAt: null,
      },
      keyItem: null,
      directorSnippet: { text: "进展稳定", at: NOW - 120_000 },
      runningMembers: [
        {
          memberId: BOT_DEV.memberId,
          displayName: BOT_DEV.displayName,
          kind: "bot",
          avatar: { presetId: "b02", tone: "sage" },
        },
      ],
      needsYouCount: 0,
      todaySpendUsd: 1.25,
      health: "normal",
    } as unknown as StudioOverviewProjectCard;

    render(
      <ProjectPulseCard
        card={card}
        onEnterBoard={vi.fn()}
        onEnterComm={vi.fn()}
      />,
    );

    const pulseAvatar = screen.getByTestId(`project-pulse-avatar-${TEST_PROJECT.id}`);
    expect(pulseAvatar).toHaveAttribute("data-avatar-shape", "circle");
    expect(pulseAvatar.className).toContain("rounded-full");

    const memberAvatar = document.querySelector('[data-avatar-kind="bot"]');
    expect(memberAvatar).not.toBeNull();
    expect(memberAvatar).toHaveAttribute("data-avatar-shape", "circle");
  });

  it("keeps circular border-radius in shell/mobile CSS and removes residual square avatar wrappers across Track 1 files", () => {
    const shellCss = readSrc("src/styles/v3/shell.css");
    expect(extractCssBlock(shellCss, ".gs-v2-proj-badge")).toContain("border-radius: 9999px");
    expect(extractCssBlock(shellCss, ".gs-v2-proj-badge-lg")).toContain("border-radius: 9999px");

    const mobCss = readSrc("src/styles/mobile-v2.css");
    expect(extractCssBlock(mobCss, ".gs-mob-proj-badge")).toContain("border-radius: 9999px");
    expect(extractCssBlock(mobCss, ".gs-mob-proj-badge-lg")).toContain("border-radius: 9999px");

    expect(readSrc("src/components/v3/shell/col2/StudioCenterCol2Panel.tsx")).not.toContain(
      "gs-v2-proj-badge !h-[22px] !w-[22px] !text-[11px] !rounded-[6px]",
    );
    expect(readSrc("src/components/v3/mobile/MobileProjectHeader.tsx")).toContain(
      'data-avatar-shape="circle"',
    );
    expect(readSrc("src/components/v3/comm/CommSidebar.tsx")).not.toMatch(
      /rounded-\[8px\][^\n]*border-\[var\(--gs-border\)\][^\n]*>\s*#/,
    );
    expect(readSrc("src/components/v3/comm/CommSidebar.tsx")).toContain(
      'data-avatar-shape="circle"',
    );
    expect(readSrc("src/components/v3/shell/V1Sidebar.tsx")).toContain(
      'data-avatar-shape="circle"',
    );
    expect(readSrc("src/components/right-dock/MemberProfileRightDockPane.tsx")).not.toContain(
      'className="rounded-2xl transition hover:opacity-90"',
    );
    expect(readSrc("src/components/v3/comm/ThreadRepliesPane.tsx")).not.toContain(
      'className="mt-0.5 shrink-0 rounded-md disabled:cursor-default"',
    );
    expect(readSrc("src/components/team/AddMemberModal.tsx")).not.toContain(
      'inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-[8px]',
    );
    expect(readSrc("src/components/MobileAppHeader.tsx")).not.toContain(
      'inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] hover:bg-[var(--gs-surface-hover)]',
    );
  });
});

describe("Trial Polish R3 Track 1: GameCreatorStudioView Quiet Editorial redesign", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("renders 48px header, 5-step editorial stepper, soft composer, frameless editorial preview, and 创建项目 CTA across all stages", async () => {
    let currentBp: ProjectBlueprint = { ...BASE_BLUEPRINT };
    vi.spyOn(api, "getProjectBlueprint").mockImplementation(async () => ({
      blueprint: currentBp,
    }));
    vi.spyOn(api, "listProjectArtifacts").mockResolvedValue({
      artifacts: [],
      hasLiveWebPreview: false,
      liveWebPreviewUrl: null,
    });
    vi.spyOn(api, "getDiscussion").mockResolvedValue({
      discussion: {
        id: "disc-r3",
        projectId: TEST_PROJECT.id,
        title: "创意构思",
        mode: "readonly_plan",
        capabilityIds: [],
        activeRunId: null,
        createdAt: NOW,
        updatedAt: NOW,
      },
      messages: [],
      attachments: [],
    } as never);

    const studio = makeStudioMock();
    render(
      <StudioContext.Provider value={studio}>
        <GameCreatorStudioView />
      </StudioContext.Provider>,
    );

    const header = screen.getByTestId("creator-page-header");
    expect(header.className).toContain("h-[48px]");
    expect(header).toHaveTextContent("创意工作室");
    expect(header).not.toHaveTextContent("创作工作室");
    expect(screen.getByTestId("creator-stage-stepper")).toBeInTheDocument();
    const workspace = screen.getByTestId("creator-split-workspace");
    expect(within(workspace).getByTestId("creator-chat-rail")).toBeInTheDocument();
    expect(within(workspace).getByTestId("creator-live-stage")).toBeInTheDocument();
    expect(screen.getByTestId("creator-composer")).toBeInTheDocument();

    const doc = await screen.findByTestId("creator-editorial-doc");
    expect(doc).toHaveTextContent("核心循环");
    expect(screen.getByText("1. 游戏调研与总概念方案")).toBeInTheDocument();

    const footer = screen.getByTestId("creator-stage-footer");
    const createBtn = within(footer).getByTestId("creator-create-project-button");
    expect(createBtn).toHaveTextContent("创建项目");
    fireEvent.click(createBtn);
    expect(studio.openCreateProjectModal).toHaveBeenCalledWith("idea");

    // Step through remaining stages
    fireEvent.click(screen.getByTestId("stage-step-specs"));
    expect(await screen.findByText("2. 专项设计方案细化")).toBeInTheDocument();
    expect(screen.getByTestId("spec-subtab-art")).toBeInTheDocument();
    expect(screen.getByTestId("confirm-specs-button")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("stage-step-tasks"));
    expect(await screen.findByText(/3\. 可执行任务表/)).toBeInTheDocument();
    expect(screen.getByTestId("blueprint-task-table")).toBeInTheDocument();
    expect(screen.getByTestId("launch-blueprint-button")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("stage-step-executing"));
    expect(await screen.findByText("4. AI 正在按任务表自动制作")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("stage-step-preview"));
    expect(await screen.findByText("5. 效果查看与实时试玩")).toBeInTheDocument();
    expect(screen.getByTestId("open-midflight-revise-button")).toBeInTheDocument();

    await waitFor(() => {
      expect(api.getProjectBlueprint).toHaveBeenCalled();
    });
  });

  it("passes Style v4 static hygiene on GameCreatorStudioView and settings-global-v2.css", () => {
    const viewSrc = readSrc("src/components/GameCreatorStudioView.tsx");
    const cssSrc = readSrc("src/styles/v3/settings-global-v2.css");
    const strippedView = viewSrc.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
    const strippedCss = cssSrc.replace(/\/\*[\s\S]*?\*\//g, "");

    for (const [name, content] of [
      ["GameCreatorStudioView.tsx", strippedView],
      ["settings-global-v2.css", strippedCss],
    ] as const) {
      expect(content, `${name}: no backdrop-filter`).not.toMatch(/backdrop-filter/i);
      expect(content, `${name}: no border-l-2+`).not.toMatch(
        /\bborder-l-(?:[2-9]|\[[2-9](?:\.\d+)?px\]|\[1\.[5-9]\d*px\])\b/,
      );
      expect(content, `${name}: no border-left >=1.5px`).not.toMatch(
        /border-left\s*:\s*(?:1\.[5-9]\d*|[2-9](?:\.\d+)?|[1-9]\d+(?:\.\d+)?)px\b/,
      );
      expect(content, `${name}: no fractional font`).not.toMatch(
        /(?:text-\[|font-size\s*:\s*)\d+\.\d+px/,
      );
      expect(content, `${name}: no <11px font`).not.toMatch(
        /text-\[(?:[0-9]|10)px\]|font-size\s*:\s*(?:[0-9]|10)px\b/,
      );
    }

    expect(strippedView).not.toMatch(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u);
    expect(strippedView).not.toContain("rounded-2xl border");
  });
});

import fs from "node:fs";
import path from "node:path";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AVATAR_TONE_IDS, type AvatarToneId, type BotProfile, type Member, type OrgProjectPermissionsMap, type Project, type ProjectOrgMember, type StudioOverviewProjectCard, type User, USER_AVATAR_MAX_BYTES, USER_AVATAR_PRESET_IDS, V3_HUMAN_AVATAR_PRESET_IDS } from "@gamestudio/protocol";
import { GameCreatorStudioView } from "../src/components/GameCreatorStudioView";
import { GroupChatView } from "../src/components/v3/comm/GroupChatView";
import { ProjectPulseCard } from "../src/components/v3/global/ProjectPulseCard";
import { MobileCommPage } from "../src/components/v3/mobile/MobileCommPage";
import { PrimaryIconRail } from "../src/components/v3/shell/PrimaryIconRail";
import { ChatCol2Panel } from "../src/components/v3/shell/col2/ChatCol2Panel";
import { api, type ProjectBlueprint } from "../src/lib/api";
import type { OrgThreadV3 } from "../src/lib/api-v3/threads";
import { type MemberProfilePanePayload, RightDockActionsContext, type RightDockPaneRenderContext } from "../src/lib/right-dock";
import { StudioContext, type StudioContextValue } from "../src/lib/store";
import { WorkspaceV3Provider } from "../src/lib/v3/workspace-context";
import { ToastProvider } from "../src/components/ui/Toast";
import { useState } from "react";
import userEvent from "@testing-library/user-event";
import { getV3AvatarPreset, resolveAvatarAssetPath, resolveAvatarPresetUrl, STUDIO_AVATAR_PRESETS, STUDIO_AVATAR_ROLES } from "../src/lib/v3/avatar-presets";
import { resolveCurrentUserIdentity, useCurrentUserIdentity } from "../src/lib/user-identity";
import { AvatarPickerModal } from "../src/components/v3/avatar/AvatarPickerModal";
import { MemberAvatar } from "../src/components/MemberAvatar";
import { ChatMemberAvatar } from "../src/components/v3/comm/ChatMemberAvatar";
import { MemberProfileRightDockPane } from "../src/components/right-dock/MemberProfileRightDockPane";
import { ProjectTeamPanel } from "../src/components/team/ProjectTeamPanel";
import { StudioSettingsView } from "../src/components/StudioSettingsView";
import { MobileSettingsHome } from "../src/components/v3/mobile/MobileSettingsHome";
import { PresetAvatar } from "../src/components/v3/avatar/PresetAvatar";
import { UserAvatar } from "../src/components/UserAvatar";
import { AvatarPicker } from "../src/components/AvatarPicker";
import { App } from "../src/App";
import { MobileNavDrawer } from "../src/components/MobileNavDrawer";

describe("[trial-polish-r3-track1]", () => {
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
    create_group: false,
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
});

describe("[r6-track2-avatars-settings-identity]", () => {
  const WEB_ROOT = path.resolve(__dirname, "..");

  const NOW = 1_766_500_000_000;

  const FULL_PERMS: OrgProjectPermissionsMap = {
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

  function makeBotMember(): ProjectOrgMember {
    return {
      id: "pm-bot-1",
      projectId: "p-star",
      memberId: "m-bot-1",
      kind: "bot",
      slug: "eng-bot",
      displayName: "引擎小猫",
      userId: null,
      orgRole: "member",
      title: "程序工程师",
      reportsToMemberId: null,
      permissions: FULL_PERMS,
      notifyPrefs: {},
      avatar: { presetId: "b04" },
      sourceTemplateId: null,
      sourceTemplateVersion: null,
      templateSnapshot: {},
      overrides: {},
      enabled: true,
      isActive: true,
      joinedAt: NOW,
    };
  }

  function makeBotEntity(): Member {
    return {
      id: "m-bot-1",
      kind: "bot",
      slug: "eng-bot",
      displayName: "引擎小猫",
      roleProfileId: "role-client-dev",
      userId: null,
      preferredRunnerId: null,
      agentOverride: {},
      avatar: { presetId: "b04" },
      sourceTemplateId: null,
      sourceTemplateVersion: null,
      isActive: true,
    };
  }

  function makeBotProfile(): BotProfile {
    return {
      memberId: "m-bot-1",
      behaviorProfile: "specialist",
      charterMd: "负责核心玩法与渲染优化",
      neverRules: ["不要跳过单测"],
      readScope: { tier: "R2", allowedDocGlobs: [] },
      memoryPolicy: {
        maxActiveFacts: 50,
        maxStudioSharedFacts: 50,
        maxProjectFacts: 200,
        loadTokenBudget: 1500,
        ttlDaysByKind: { preference: 180, decision: 90, convention: 90, fact: 30, entity_ref: 21 },
        autoCompactionIntervalDays: 14,
        t1CompactionRequiresConfirm: true,
        privateDmIngestion: "never",
        exportMirrorToWorkspace: false,
      },
      turnModelPrefs: {},
      dispatchPrefs: {},
      recommendedSkillIds: [],
      sandboxPolicy: { allowWriteFiles: false, allowShell: false, allowDirectAssetGen: false },
      autonomy: "key_decisions",
      budget: {},
      profileVersion: 1,
      isPaused: false,
      pausedReason: null,
      createdByMemberId: null,
      createdAt: NOW,
      updatedAt: NOW,
    };
  }

  function makeUser(overrides: Partial<User> = {}): User {
    return {
      id: "u-owner",
      username: "owner",
      displayName: "林策",
      role: "admin",
      isActive: true,
      mustChangePassword: false,
      allProjects: true,
      permissions: [
        "view",
        "discuss",
        "task_manage",
        "review_approve",
        "capability_manage",
        "project_manage",
        "governance_manage",
        "user_manage",
      ],
      projectAccess: [],
      avatarId: "h01",
      avatarTone: "slate",
      avatarUrl: null,
      createdAt: NOW,
      ...overrides,
    };
  }

  function makeStudioContext(user: User, setUser: (u: User) => void): StudioContextValue {
    return {
      authStatus: "authenticated",
      user,
      setUser,
      currentMemberId: "m-owner",
      projects: [],
      selectedProjectId: "all",
      projectViewMode: "overview",
      activeTab: "settings",
      settingsSection: "account",
      setSettingsSection: vi.fn(),
      settingsAnchorId: null,
      clearSettingsAnchorId: vi.fn(),
      openSettings: vi.fn(),
      can: () => true,
      loadingData: false,
      refreshAll: vi.fn().mockResolvedValue(undefined),
      logout: vi.fn().mockResolvedValue(undefined),
      theme: "dark",
      setTheme: vi.fn(),
      toggleTheme: vi.fn(),
      runtimeStatus: { providers: [], runners: [] },
      studioSettings: {
        modelPool: { entries: [] },
        dispatchSchemaVersion: 2,
      },
      applyStudioSettingsIfChanged: vi.fn(),
      subscriptionUsage: null,
      subscriptionUsageLoading: false,
      subscriptionUsageError: null,
      refreshSubscriptionUsage: vi.fn().mockResolvedValue(undefined),
      refreshLanDiscoveryStatus: vi.fn().mockResolvedValue(undefined),
      refreshOrgFeatureFlags: vi.fn().mockResolvedValue(undefined),
      refreshStudioPlugins: vi.fn().mockResolvedValue(undefined),
      wsStatus: "connected",
      dispatchOverview: { projects: [], pendingDecisions: [], pendingEvolutions: [] },
      inbox: { blockers: [], gates: [] },
      globalBoardVersion: 0,
      orgMembersVersionByProject: {},
      bumpOrgMembersVersion: vi.fn(),
      workItemsVersionByProject: {},
      orgInboxVersion: 0,
      members: [],
      setActiveTab: vi.fn(),
    } as unknown as StudioContextValue;
  }

  describe("R6 Track 2: 36 Style A avatars, bot explicit avatar settings, and user identity", () => {
    afterEach(() => {
      cleanup();
      vi.restoreAllMocks();
    });

    it("registers all 36 Style A WebP occupational avatars (9 roles x 4) as unified human/bot assets", () => {
      expect(STUDIO_AVATAR_PRESETS).toHaveLength(36);
      expect(STUDIO_AVATAR_ROLES).toHaveLength(9);

      expect(new Set(STUDIO_AVATAR_PRESETS.map((p) => p.id)).size).toBe(36);
      expect(new Set(STUDIO_AVATAR_PRESETS.map((p) => p.file)).size).toBe(36);
      expect(new Set(STUDIO_AVATAR_PRESETS.map((p) => p.label)).size).toBe(36);

      for (const role of STUDIO_AVATAR_ROLES) {
        const items = STUDIO_AVATAR_PRESETS.filter((p) => p.roleKey === role.key);
        expect(items, `role ${role.key} must have 4 avatars`).toHaveLength(4);
      }

      const avatarDir = path.join(WEB_ROOT, "public/avatars/studio-a");
      for (const preset of STUDIO_AVATAR_PRESETS) {
        const absPath = path.join(avatarDir, preset.file);
        expect(fs.existsSync(absPath), `missing ${preset.file}`).toBe(true);
        expect(resolveAvatarAssetPath(preset.file)).toContain(`/avatars/studio-a/${preset.file}`);
      }
    });

    it("maps all 24 v3 IDs, 16 legacy IDs, and unknown IDs deterministically to valid Style A URLs", () => {
      const validIds = new Set(STUDIO_AVATAR_PRESETS.map((p) => p.id));
      for (let i = 1; i <= 12; i += 1) {
        const p = String(i).padStart(2, "0");
        const h = getV3AvatarPreset(`h${p}`, "human");
        const b = getV3AvatarPreset(`b${p}`, "bot");
        expect(validIds.has(h.id)).toBe(true);
        expect(validIds.has(b.id)).toBe(true);
        expect(resolveAvatarPresetUrl(`h${p}`, "human")).toContain(`/avatars/studio-a/${h.file}`);
        expect(resolveAvatarPresetUrl(`b${p}`, "bot")).toContain(`/avatars/studio-a/${b.file}`);
      }
      for (let i = 1; i <= 8; i += 1) {
        expect(resolveAvatarPresetUrl(`preset-${i}`, "human")).toMatch(/avatars\/studio-a\/.+\.webp$/);
        expect(resolveAvatarPresetUrl(`bot-${i}`, "bot")).toMatch(/avatars\/studio-a\/.+\.webp$/);
      }
      expect(resolveAvatarPresetUrl("non-existent-id", "human")).toMatch(/avatars\/studio-a\/.+\.webp$/);
      expect(resolveAvatarPresetUrl(null, "bot")).toMatch(/avatars\/studio-a\/.+\.webp$/);
    });

    it("renders unified 36-avatar picker with 9 role filters, zero human/bot split, upload validation, and reset", async () => {
      const user = userEvent.setup();
      const onChange = vi.fn();
      const onUpload = vi.fn();
      const onReset = vi.fn();

      render(
        <AvatarPickerModal
          open={true}
          subjectKind="human"
          restrictToSubjectKind={true}
          value={{ presetId: "h01" }}
          onChange={onChange}
          onUpload={onUpload}
          onReset={onReset}
          onClose={vi.fn()}
        />,
      );

      const dialog = screen.getByRole("dialog");
      expect(within(dialog).queryByTestId("avatar-grid-bot")).toBeNull();
      expect(within(dialog).queryByTestId("avatar-grid-human")).toBeNull();

      const unifiedGrid = within(dialog).getByTestId("avatar-grid-unified");
      expect(unifiedGrid.querySelectorAll("button")).toHaveLength(36);

      // Filter to engineer role -> 4 items, back to all -> 36 items
      await user.click(within(dialog).getByTestId("avatar-role-filter-engineer"));
      expect(unifiedGrid.querySelectorAll("button")).toHaveLength(4);
      await user.click(within(dialog).getByTestId("avatar-role-filter-all"));
      expect(unifiedGrid.querySelectorAll("button")).toHaveLength(36);

      // Select a bot-themed occupational avatar for human user (no restriction!)
      await user.click(within(dialog).getByTestId("avatar-modal-preset-studio-a-engineer-1-robocat-code"));
      await user.click(within(dialog).getByTestId("avatar-modal-apply-button"));
      expect(onChange).toHaveBeenCalledWith(
        expect.objectContaining({ presetId: "studio-a-engineer-1-robocat-code" }),
      );

      // Upload validation (>2MB rejected, valid png accepted)
      const input = within(dialog).getByTestId("avatar-modal-upload-input") as HTMLInputElement;
      const tooBig = new File([new Uint8Array(USER_AVATAR_MAX_BYTES + 1)], "big.png", { type: "image/png" });
      fireEvent.change(input, { target: { files: [tooBig] } });
      expect(screen.getByRole("alert")).toHaveTextContent("2MB");
      expect(onUpload).not.toHaveBeenCalled();

      const okPng = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], "ok.png", { type: "image/png" });
      fireEvent.change(input, { target: { files: [okPng] } });
      expect(onUpload).toHaveBeenCalledWith(okPng);

      await user.click(within(dialog).getByTestId("avatar-modal-reset-button"));
      expect(onReset).toHaveBeenCalledTimes(1);
    });

    it("supports 36px and 38px circular avatar sizes on MemberAvatar and ChatMemberAvatar", () => {
      render(
        <>
          <MemberAvatar kind="bot" avatarId="b04" size={36} displayName="代码猫" testId="ma-36" />
          <MemberAvatar kind="human" avatarId="h01" size={38} displayName="水獭" testId="ma-38" />
          <MemberAvatar kind="bot" avatarId="b01" size="chat" displayName="柴犬" testId="ma-chat" />
          <MemberAvatar kind="bot" avatarId="b02" size="chat-lg" displayName="小熊猫" testId="ma-chat-lg" />
          <ChatMemberAvatar kind="bot" avatarId="b04" isBot={true} size={36} botBadgeTestId="cma-36-badge" />
          <ChatMemberAvatar kind="human" avatarId="h01" isBot={false} size={38} />
        </>,
      );

      const ma36 = screen.getByTestId("ma-36");
      expect(ma36).toHaveAttribute("data-avatar-shape", "circle");
      expect(ma36.className).toContain("rounded-full");
      expect(ma36.className).toContain("h-[36px]");
      expect(ma36.className).toContain("w-[36px]");

      const ma38 = screen.getByTestId("ma-38");
      expect(ma38).toHaveAttribute("data-avatar-shape", "circle");
      expect(ma38.className).toContain("h-[38px]");
      expect(ma38.className).toContain("w-[38px]");

      expect(screen.getByTestId("ma-chat").className).toContain("h-[36px]");
      expect(screen.getByTestId("ma-chat-lg").className).toContain("h-[38px]");
      expect(screen.getByTestId("cma-36-badge")).toBeInTheDocument();
    });

    it("does NOT open avatar picker on clicking header avatar in MemberProfileRightDockPane, and opens via explicit section button", async () => {
      const bot = makeBotMember();
      vi.spyOn(api, "getMemberProfile").mockResolvedValue({
        member: makeBotEntity(),
        projectMember: bot,
        profile: makeBotProfile(),
        isDirector: false,
        latestRevision: null,
      });
      vi.spyOn(api, "listProjectOrgMembers").mockResolvedValue({
        members: [bot],
        orgSettings: { orgMode: "team", autoCreateItemForL1Tickets: false },
        effectivePermissions: FULL_PERMS,
      });
      vi.spyOn(api, "listMemberProfileRevisions").mockResolvedValue({ revisions: [] });
      vi.spyOn(api, "listMemberBotTurns").mockResolvedValue({ turns: [] });
      vi.spyOn(api, "listMemberMemoryAudit").mockResolvedValue({ entries: [] });
      vi.spyOn(api, "listWorkItems").mockResolvedValue({ items: [] });
      const updateSpy = vi.spyOn(api, "updateProjectOrgMember").mockResolvedValue({ member: bot });

      const ctx: RightDockPaneRenderContext<MemberProfilePanePayload> = {
        tab: {
          id: "t-bot",
          kind: "member_profile",
          singletonKey: "mprof:p-star:m-bot-1",
          payload: { projectId: "p-star", memberId: "m-bot-1" },
          openedAt: NOW,
        },
        payload: { projectId: "p-star", memberId: "m-bot-1" },
        active: true,
        wide: false,
        isMobileViewport: false,
        openPane: () => "t-bot",
        updateTab: vi.fn(),
        closeTab: vi.fn(),
        closeDock: vi.fn(),
        toggleWide: vi.fn(),
      };

      render(<MemberProfileRightDockPane {...ctx} />);
      const headerAvatar = await screen.findByTestId("profile-header-avatar");
      expect(screen.queryByTestId("profile-avatar-toggle-btn")).toBeNull();

      // Clicking the avatar itself must NOT open the picker
      fireEvent.click(headerAvatar);
      const imgOrSpan = headerAvatar.querySelector("[data-avatar-kind]");
      if (imgOrSpan) fireEvent.click(imgOrSpan);
      expect(screen.queryByTestId("avatar-picker-modal")).toBeNull();

      // All consolidated bot setting tabs are present
      expect(screen.getByTestId("profile-tab-profile")).toBeInTheDocument();
      expect(screen.getByTestId("profile-tab-config")).toBeInTheDocument();
      expect(screen.getByTestId("profile-tab-memory")).toBeInTheDocument();
      expect(screen.getByTestId("profile-tab-turns")).toBeInTheDocument();
      expect(screen.getByTestId("profile-tab-revisions")).toBeInTheDocument();

      // Explicit avatar settings section opens picker & saves Style A preset
      const avatarSection = screen.getByTestId("profile-avatar-settings-section");
      expect(avatarSection).toBeInTheDocument();
      fireEvent.click(screen.getByTestId("profile-avatar-settings-btn"));
      const modal = await screen.findByTestId("avatar-picker-modal");
      fireEvent.click(within(modal).getByTestId("avatar-modal-preset-studio-a-qa-1-beagle-magnifier"));
      fireEvent.click(within(modal).getByTestId("avatar-modal-apply-button"));

      await waitFor(() => {
        expect(updateSpy).toHaveBeenCalledWith(
          "p-star",
          "m-bot-1",
          expect.objectContaining({
            avatar: expect.objectContaining({
              presetId: "studio-a-qa-1-beagle-magnifier",
              avatarId: "studio-a-qa-1-beagle-magnifier",
            }),
          }),
        );
      });
    });

    it("consolidates bot dropdown menu in ProjectTeamPanel to a single unified 设置 entry", async () => {
      const bot = makeBotMember();
      vi.spyOn(api, "listProjectOrgMembers").mockResolvedValue({
        members: [bot],
        orgSettings: { orgMode: "team", autoCreateItemForL1Tickets: false },
        effectivePermissions: FULL_PERMS,
      });
      vi.spyOn(api, "listOrgMemberProposals").mockResolvedValue({ proposals: [] });
      const openRightDockPane = vi.fn();

      function TeamHarness() {
        const [u, setU] = useState(makeUser());
        return (
          <StudioContext.Provider value={makeStudioContext(u, setU)}>
            <RightDockActionsContext.Provider
              value={{
                openRightDockPane,
                activateRightDockTab: vi.fn(),
                closeRightDockTab: vi.fn(),
                closeRightDock: vi.fn(),
                canHandleExternalLink: () => false,
                openExternalLink: vi.fn(),
              }}
            >
              <ProjectTeamPanel projectId="p-star" />
            </RightDockActionsContext.Provider>
          </StudioContext.Provider>
        );
      }

      render(<TeamHarness />);
      fireEvent.click(await screen.findByTestId("member-card-more-m-bot-1"));
      const menu = await screen.findByTestId("member-card-menu-m-bot-1");
      expect(within(menu).queryByText(/更换头像/)).toBeNull();
      expect(within(menu).queryByText(/偏好模型/)).toBeNull();
      expect(within(menu).queryByText(/权限与预算/)).toBeNull();

      fireEvent.click(within(menu).getByTestId("member-card-settings-m-bot-1"));
      expect(openRightDockPane).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: "member_profile",
          payload: expect.objectContaining({ projectId: "p-star", memberId: "m-bot-1", initialTab: "profile" }),
        }),
      );
    });

    it("resolves unified user identity without forcing displayName to 制作人 and persists edits from StudioSettingsView", async () => {
      const emptyIdentity = resolveCurrentUserIdentity(null);
      expect(emptyIdentity.displayName).toBe("创作者");
      expect(emptyIdentity.displayName).not.toBe("制作人");
      expect(emptyIdentity.roleTitle).toBe("制作人");
      expect(emptyIdentity.avatar.url).toMatch(/avatars\/studio-a\/.+\.webp$/);

      const user = userEvent.setup();
      const updateMeSpy = vi.spyOn(api, "updateMe").mockImplementation(async (patch) => {
        return {
          user: makeUser({
            displayName: patch.displayName ?? "林策",
            roleTitle: patch.roleTitle !== undefined ? patch.roleTitle : null,
            avatarId: (patch.avatarId ?? "studio-a-producer-1-otter-headset") as User["avatarId"],
          }),
          producerMemberId: "m-owner",
        };
      });

      function IdentityProbe() {
        const id = useCurrentUserIdentity();
        return (
          <div data-testid="identity-probe">
            <span data-testid="probe-name">{id.displayName}</span>
            <span data-testid="probe-title">{id.roleTitle}</span>
            <span data-testid="probe-avatar">{id.avatar.presetId}</span>
          </div>
        );
      }

      function SettingsHarness() {
        const [u, setU] = useState(makeUser({ displayName: "林策", roleTitle: "制作人" }));
        return (
          <StudioContext.Provider value={makeStudioContext(u, setU)}>
            <IdentityProbe />
            <StudioSettingsView />
          </StudioContext.Provider>
        );
      }

      render(<SettingsHarness />);

      const nameInput = await screen.findByTestId("settings-profile-display-name-input");
      const titleInput = screen.getByTestId("settings-profile-role-title-input");
      await user.clear(nameInput);
      await user.type(nameInput, "叶导演");
      await user.clear(titleInput);
      await user.type(titleInput, "主策划");
      await user.click(screen.getByTestId("settings-profile-save-btn"));

      await waitFor(() => {
        expect(updateMeSpy).toHaveBeenCalledWith(
          expect.objectContaining({ displayName: "叶导演", roleTitle: "主策划" }),
        );
      });
      expect(screen.getByTestId("probe-name")).toHaveTextContent("叶导演");
      expect(screen.getByTestId("probe-title")).toHaveTextContent("主策划");
      expect(screen.getByTestId("settings-account-display-name")).toHaveTextContent("叶导演");
      expect(screen.getByTestId("settings-account-role-title")).toHaveTextContent("主策划");
    });
  });
});

describe("[mobile-settings-avatar-r6]", () => {
  function renderMobileSettings(avatarId = "studio-a-producer-1-otter-headset") {
    return render(
      <MobileSettingsHome
        displayName="林制作人"
        username="producer"
        roleLabel="管理员"
        avatarId={avatarId}
        connectionLabel="已连接"
        serverVersion="0.8.1"
        usage={null}
        onOpenQuota={vi.fn()}
        onOpenSettings={vi.fn()}
        onOpenAccountModal={vi.fn()}
        onRefreshAll={vi.fn()}
        onLogout={vi.fn()}
      />,
    );
  }

  describe("MobileSettingsHome R6 unified 36 avatars & non-clickable header avatar", () => {
    afterEach(() => {
      vi.restoreAllMocks();
    });

    it("renders a non-clickable header avatar that does not open AvatarPickerModal", () => {
      renderMobileSettings();

      const headerAvatar = screen.getByTestId("mobile-me-header-avatar");
      expect(headerAvatar).toBeTruthy();
      expect(headerAvatar.tagName).not.toBe("BUTTON");
      expect(headerAvatar.getAttribute("role")).not.toBe("button");
      expect(headerAvatar.closest('button, [role="button"]')).toBeNull();

      fireEvent.click(headerAvatar);
      const circular = headerAvatar.querySelector('[data-avatar-shape="circle"]');
      if (circular) fireEvent.click(circular);
      const img = headerAvatar.querySelector("img");
      if (img) fireEvent.click(img);

      expect(screen.queryByTestId("avatar-picker-modal")).toBeNull();
    });

    it("persists Style A 36-avatar presetId studio-a-art2d-1-fox-brush via explicit 头像设置 button", async () => {
      const updateMeSpy = vi
        .spyOn(api, "updateMe")
        .mockResolvedValue({ user: {} as never, producerMemberId: "m-1" });

      renderMobileSettings();

      const headerAvatar = screen.getByTestId("mobile-me-header-avatar");
      const explicitBtn = screen.getByTestId("mobile-me-avatar-btn");
      expect(explicitBtn.textContent).toContain("头像与资料");
      expect(explicitBtn.contains(headerAvatar)).toBe(false);
      expect(explicitBtn.className).not.toContain("gs-ring-hairline");
      expect(explicitBtn.className).not.toMatch(/\bborder\b/);

      fireEvent.click(explicitBtn);
      await screen.findByTestId("avatar-picker-modal");

      fireEvent.click(
        screen.getByTestId("avatar-modal-preset-studio-a-art2d-1-fox-brush"),
      );
      fireEvent.click(screen.getByTestId("avatar-modal-apply-button"));

      await waitFor(() => expect(updateMeSpy).toHaveBeenCalledTimes(1));
      expect(updateMeSpy.mock.calls[0]?.[0]?.avatarId).toBe(
        "studio-a-art2d-1-fox-brush",
      );
      await waitFor(() => {
        expect(screen.queryByTestId("avatar-picker-modal")).toBeNull();
      });
    });

    it("persists Style A 36-avatar presetId studio-a-engineer-3-penguin-laptop", async () => {
      const updateMeSpy = vi
        .spyOn(api, "updateMe")
        .mockResolvedValue({ user: {} as never, producerMemberId: "m-1" });

      renderMobileSettings();

      fireEvent.click(screen.getByTestId("mobile-me-avatar-btn"));
      await screen.findByTestId("avatar-picker-modal");

      fireEvent.click(
        screen.getByTestId("avatar-modal-preset-studio-a-engineer-3-penguin-laptop"),
      );
      fireEvent.click(screen.getByTestId("avatar-modal-apply-button"));

      await waitFor(() => expect(updateMeSpy).toHaveBeenCalledTimes(1));
      expect(updateMeSpy.mock.calls[0]?.[0]?.avatarId).toBe(
        "studio-a-engineer-3-penguin-laptop",
      );
      await waitFor(() => {
        expect(screen.queryByTestId("avatar-picker-modal")).toBeNull();
      });
    });
  });
});

describe("[ui-v3-avatars]", () => {
  const WEB_ROOT = path.resolve(__dirname, "..");

  const TEST_TONE_VARS: Record<AvatarToneId, [string, string, string]> = {
    slate: ["rgb(39, 45, 54)", "rgb(154, 181, 212)", "rgb(92, 127, 166)"],
    stone: ["rgb(42, 44, 49)", "rgb(197, 202, 212)", "rgb(110, 117, 130)"],
    sage: ["rgb(36, 45, 42)", "rgb(147, 186, 166)", "rgb(88, 133, 110)"],
    sand: ["rgb(47, 43, 37)", "rgb(203, 181, 148)", "rgb(143, 121, 88)"],
    dusk: ["rgb(44, 41, 50)", "rgb(183, 174, 201)", "rgb(120, 110, 142)"],
    iron: ["rgb(35, 37, 42)", "rgb(210, 214, 222)", "rgb(82, 88, 100)"],
  };

  function injectAvatarToneCssVars() {
    for (const tone of AVATAR_TONE_IDS) {
      const [bg, fg, mid] = TEST_TONE_VARS[tone];
      document.documentElement.style.setProperty(`--gs-avatar-${tone}-bg`, bg);
      document.documentElement.style.setProperty(`--gs-avatar-${tone}-fg`, fg);
      document.documentElement.style.setProperty(`--gs-avatar-${tone}-mid`, mid);
    }
  }

  function clearAvatarToneCssVars() {
    for (const tone of AVATAR_TONE_IDS) {
      document.documentElement.style.removeProperty(`--gs-avatar-${tone}-bg`);
      document.documentElement.style.removeProperty(`--gs-avatar-${tone}-fg`);
      document.documentElement.style.removeProperty(`--gs-avatar-${tone}-mid`);
    }
  }

  function makeUser(overrides: Partial<User> = {}): User {
    return {
      id: "user-1",
      username: "owner",
      displayName: "林策",
      role: "admin",
      isActive: true,
      avatarId: "h01",
      avatarTone: "slate",
      avatarUrl: null,
      createdAt: 1_700_000_000_000,
      ...overrides,
    };
  }

  describe("UI v3 / R6 36 unified Style A occupational avatars", () => {
    beforeEach(() => {
      injectAvatarToneCssVars();
    });

    afterEach(() => {
      cleanup();
      vi.restoreAllMocks();
      clearAvatarToneCssVars();
    });

    it("defines 36 unique Style A presets (9 roles x 4) unified for humans/bots with zero hardcoded hexes", () => {
      expect(STUDIO_AVATAR_PRESETS).toHaveLength(36);
      expect(STUDIO_AVATAR_ROLES).toHaveLength(9);

      expect(new Set(STUDIO_AVATAR_PRESETS.map((p) => p.id)).size).toBe(36);
      expect(new Set(STUDIO_AVATAR_PRESETS.map((p) => p.name)).size).toBe(36);
      expect(new Set(STUDIO_AVATAR_PRESETS.map((p) => p.file)).size).toBe(36);

      for (const preset of STUDIO_AVATAR_PRESETS) {
        expect(AVATAR_TONE_IDS).toContain(preset.defaultTone);
        expect(preset.file).toMatch(/\.webp$/);
      }

      for (const rel of [
        "src/lib/v3/avatar-presets.ts",
        "src/components/v3/avatar/AvatarPickerModal.tsx",
        "src/components/v3/avatar/PresetAvatar.tsx",
      ]) {
        const content = fs.readFileSync(path.join(WEB_ROOT, rel), "utf8");
        expect(content, `${rel} must not contain hardcoded hex colors`).not.toMatch(
          /#[0-9a-fA-F]{3,8}\b/,
        );
      }
    });

    it("renders all 36 Style A presets as circular WebP images with zero rect frames", () => {
      for (const preset of STUDIO_AVATAR_PRESETS) {
        const { unmount } = render(
          <PresetAvatar presetId={preset.id} size={36} testId={`avatar-${preset.id}`} />,
        );
        const el = screen.getByTestId(`avatar-${preset.id}`);
        expect(el.className, `${preset.id} rounded-full`).toContain("rounded-full");
        expect(el).toHaveAttribute("data-avatar-shape", "circle");
        expect(el).toHaveAttribute("data-avatar-preset", preset.id);
        const img = el.querySelector("img");
        expect(img, `${preset.id} img`).not.toBeNull();
        expect(img!.getAttribute("src")).toContain(`/avatars/studio-a/${preset.file}`);
        expect(img!.className).toContain("rounded-full");
        expect(img!.className).toContain("object-cover");
        expect(el.querySelector("rect[data-avatar-frame]")).toBeNull();
        unmount();
      }
    });

    it("maps legacy IDs deterministically to Style A presets and falls back gracefully on image errors", () => {
      const { rerender } = render(
        <PresetAvatar presetId="b02" tone="sage" size={40} testId="override-avatar" />,
      );
      const el = screen.getByTestId("override-avatar");
      expect(el).toHaveAttribute("data-avatar-tone", "sage");
      expect(el).toHaveAttribute("data-avatar-preset", getV3AvatarPreset("b02", "bot").id);

      for (let i = 1; i <= 8; i += 1) {
        const expectedH = getV3AvatarPreset(`preset-${i}`, "human");
        rerender(
          <PresetAvatar presetId={`preset-${i}`} kind="human" size={36} testId="override-avatar" />,
        );
        expect(screen.getByTestId("override-avatar")).toHaveAttribute(
          "data-avatar-preset",
          expectedH.id,
        );
        expect(screen.getByTestId("override-avatar").querySelector("img")).not.toBeNull();

        const expectedB = getV3AvatarPreset(`bot-${i}`, "bot");
        rerender(
          <PresetAvatar presetId={`bot-${i}`} kind="bot" size={36} testId="override-avatar" />,
        );
        expect(screen.getByTestId("override-avatar")).toHaveAttribute(
          "data-avatar-preset",
          expectedB.id,
        );
        expect(screen.getByTestId("override-avatar").querySelector("img")).not.toBeNull();
      }

      // Custom image takes priority, falls back to Style A preset WebP on error
      rerender(
        <PresetAvatar
          presetId="h03"
          imageUrl="/api/users/u1/avatar?v=1"
          size={36}
          testId="override-avatar"
        />,
      );
      const img = screen.getByTestId("override-avatar").querySelector("img");
      expect(img).not.toBeNull();
      expect(screen.getByTestId("override-avatar")).toHaveAttribute("data-avatar-kind", "custom");

      fireEvent.error(img!);
      expect(screen.getByTestId("override-avatar")).toHaveAttribute("data-avatar-kind", "human");
      expect(screen.getByTestId("override-avatar")).toHaveAttribute(
        "data-avatar-preset",
        getV3AvatarPreset("h03", "human").id,
      );
      const fallbackPresetImg = screen.getByTestId("override-avatar").querySelector("img");
      expect(fallbackPresetImg).not.toBeNull();
      expect(fallbackPresetImg!.getAttribute("src")).toContain("/avatars/studio-a/");
    });

    it("delegates UserAvatar and MemberAvatar rendering to PresetAvatar with circular Style A portraits", () => {
      render(
        <>
          <UserAvatar
            user={makeUser({ avatarId: "h04", avatarTone: "sage" })}
            size="md"
            testId="ua-test"
          />
          <MemberAvatar
            kind="bot"
            avatar={{ presetId: "b08", tone: "dusk" }}
            displayName="星云"
            status="running"
            size="lg"
            testId="ma-bot-test"
          />
          <MemberAvatar
            kind="human"
            avatar={{ presetId: "h03", tone: "stone" }}
            displayName="林策"
            size="md"
            testId="ma-human-test"
          />
          <MemberAvatar
            kind="bot"
            avatar={{ presetId: "b02", customUrl: "/api/org/members/b2/avatar?v=9" }}
            displayName="周程序"
            size="md"
            testId="ma-custom-test"
          />
        </>,
      );

      const ua = screen.getByTestId("ua-test");
      expect(ua).toHaveAttribute("data-avatar-preset", getV3AvatarPreset("h04", "human").id);
      expect(ua).toHaveAttribute("data-avatar-tone", "sage");
      expect(ua).toHaveAttribute("data-avatar-shape", "circle");
      expect(ua.className).toContain("rounded-full");
      expect(ua.querySelector("img")).not.toBeNull();

      const maBot = screen.getByTestId("ma-bot-test");
      expect(maBot).toHaveAttribute("data-avatar-kind", "bot");
      expect(maBot).toHaveAttribute("data-avatar-preset", getV3AvatarPreset("b08", "bot").id);
      expect(maBot).toHaveAttribute("data-avatar-tone", "dusk");
      expect(maBot).toHaveAttribute("data-avatar-shape", "circle");
      expect(maBot.className).toContain("rounded-full");
      expect(maBot.querySelector("img")).not.toBeNull();
      expect(maBot.querySelector(".bg-\\[var\\(--gs-status-running\\)\\]")).not.toBeNull();

      const maHuman = screen.getByTestId("ma-human-test");
      expect(maHuman).toHaveAttribute("data-avatar-kind", "human");
      expect(maHuman).toHaveAttribute("data-avatar-preset", getV3AvatarPreset("h03", "human").id);
      expect(maHuman).toHaveAttribute("data-avatar-shape", "circle");
      expect(maHuman.className).toContain("rounded-full");
      expect(maHuman.querySelector("img")).not.toBeNull();

      const maCustom = screen.getByTestId("ma-custom-test");
      expect(maCustom).toHaveAttribute("data-avatar-shape", "circle");
      expect(maCustom.className).toContain("rounded-full");
      expect(maCustom.querySelector("img")).not.toBeNull();
    });

    it("renders unified AvatarPickerModal with 36 presets, 9 role filters, upload validation, reset, and Escape", async () => {
      const user = userEvent.setup();
      const onChange = vi.fn();
      const onUpload = vi.fn();
      const onReset = vi.fn();
      const onClose = vi.fn();

      render(
        <AvatarPickerModal
          open={true}
          subjectKind="bot"
          subjectName="周程序"
          value={{ presetId: "b02", tone: "stone" }}
          onChange={onChange}
          onUpload={onUpload}
          onReset={onReset}
          onClose={onClose}
        />,
      );

      const dialog = screen.getByRole("dialog");
      expect(within(dialog).getByText("选择头像")).toBeInTheDocument();
      expect(within(dialog).getByText("当前预览")).toBeInTheDocument();
      expect(within(dialog).getByTestId("avatar-modal-preview")).toHaveStyle({
        width: "88px",
        height: "88px",
      });
      expect(within(dialog).getByText("应用对象：周程序")).toBeInTheDocument();
      expect(within(dialog).queryByTestId("avatar-grid-bot")).toBeNull();
      expect(within(dialog).queryByTestId("avatar-grid-human")).toBeNull();
      expect(within(dialog).getByTestId("avatar-grid-unified").querySelectorAll("button")).toHaveLength(36);
      expect(within(dialog).getByTestId("avatar-role-filter").querySelectorAll("button")).toHaveLength(10);

      await user.click(screen.getByTestId("avatar-modal-preset-studio-a-qa-2-turtle-shield"));
      expect(screen.getByTestId("avatar-modal-preview")).toHaveAttribute(
        "data-avatar-preset",
        "studio-a-qa-2-turtle-shield",
      );
      await user.click(screen.getByTestId("avatar-modal-apply-button"));
      expect(onChange).toHaveBeenCalledWith(
        expect.objectContaining({ presetId: "studio-a-qa-2-turtle-shield" }),
      );

      // Oversized upload (>2MB) shows alert and does NOT call onUpload
      const fileInput = screen.getByTestId("avatar-modal-upload-input") as HTMLInputElement;
      const bigBytes = new Uint8Array(USER_AVATAR_MAX_BYTES + 1);
      const bigFile = new File([bigBytes], "too-big.png", { type: "image/png" });
      await user.upload(fileInput, bigFile);
      expect(screen.getByRole("alert")).toHaveTextContent("头像图片不能超过 2MB");
      expect(onUpload).not.toHaveBeenCalled();

      // Disallowed MIME (SVG) shows error and does NOT call onUpload
      const svgFile = new File(["<svg></svg>"], "icon.svg", { type: "image/svg+xml" });
      fireEvent.change(fileInput, { target: { files: [svgFile] } });
      expect(screen.getByRole("alert")).toHaveTextContent(/PNG|JPEG|WEBP/);
      expect(onUpload).not.toHaveBeenCalled();

      // Valid PNG (<=2MB) calls onUpload
      const okPng = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], "ok.png", {
        type: "image/png",
      });
      fireEvent.change(fileInput, { target: { files: [okPng] } });
      expect(onUpload).toHaveBeenCalledWith(okPng);

      // Reset button resets preview to default bot preset and calls onReset
      await user.click(screen.getByTestId("avatar-modal-reset-button"));
      expect(screen.getByTestId("avatar-modal-preview")).toHaveAttribute(
        "data-avatar-preset",
        "studio-a-engineer-1-robocat-code",
      );
      expect(onReset).toHaveBeenCalledTimes(1);

      await user.click(screen.getByTestId("avatar-modal-cancel-button"));
      expect(onClose).toHaveBeenCalledTimes(1);

      fireEvent.keyDown(window, { key: "Escape" });
      expect(onClose).toHaveBeenCalledTimes(2);
    });

    it("wires compact AvatarPicker wrapper to unified AvatarPickerModal with all 36 presets", async () => {
      const user = userEvent.setup();
      let current = makeUser({ avatarId: "h01", avatarTone: "slate" });
      const updateSpy = vi.spyOn(api, "updateMe").mockImplementation(async (patch) => {
        current = {
          ...current,
          ...(patch.avatarId ? { avatarId: patch.avatarId, avatarUrl: null } : {}),
          ...(patch.avatarTone !== undefined ? { avatarTone: patch.avatarTone } : {}),
        };
        return { user: current, producerMemberId: "m-1" };
      });

      function Wrapper() {
        const [u, setU] = useState(current);
        return <AvatarPicker user={u} onUserUpdated={setU} />;
      }
      render(<Wrapper />);

      await user.click(screen.getByTestId("avatar-open-modal-button"));
      const modal = await screen.findByTestId("avatar-picker-modal");
      expect(within(modal).queryByTestId("avatar-grid-bot")).toBeNull();
      expect(within(modal).getByTestId("avatar-grid-unified").querySelectorAll("button")).toHaveLength(36);
      await user.click(within(modal).getByTestId("avatar-modal-preset-studio-a-vfx-3-axolotl-prism"));
      await user.click(within(modal).getByTestId("avatar-modal-apply-button"));

      await waitFor(() => {
        expect(updateSpy).toHaveBeenCalledWith(
          expect.objectContaining({ avatarId: "studio-a-vfx-3-axolotl-prism" }),
        );
      });
      expect(screen.queryByTestId("avatar-picker-modal")).toBeNull();
      expect(screen.getByTestId("avatar-picker-preview")).toHaveAttribute(
        "data-avatar-preset",
        "studio-a-vfx-3-axolotl-prism",
      );
    });

    it("renders ChatMemberAvatar at 40px as a pure circle with snug circular corner badge coordinates", () => {
      render(
        <ChatMemberAvatar
          kind="bot"
          avatarId="b01"
          displayName="星领"
          isBot={true}
          size="lg"
          hasRunningActivity={true}
          botBadgeTestId="chat-bot-badge"
          runningRingTestId="chat-run-ring"
        />,
      );

      const avatar = document.querySelector('[data-avatar-kind="bot"]') as HTMLElement;
      expect(avatar).not.toBeNull();
      expect(avatar.className).toContain("!h-[40px]");
      expect(avatar.className).toContain("!w-[40px]");
      expect(avatar.className).toContain("rounded-full");
      expect(avatar).toHaveAttribute("data-avatar-shape", "circle");
      expect(avatar.querySelector("img")).not.toBeNull();
      expect(avatar.querySelector("rect[data-avatar-frame]")).toBeNull();

      const botBadge = screen.getByTestId("chat-bot-badge");
      expect(botBadge.className).toContain("rounded-full");
      expect(botBadge.className).toContain("-left-[2px]");
      expect(botBadge.className).toContain("-bottom-[2px]");
      expect(botBadge.className).toContain("h-[20px]");
      expect(botBadge.className).toContain("w-[20px]");
      const botInner = botBadge.querySelector("span") as HTMLElement;
      expect(botInner.className).toContain("h-[16px]");
      expect(botInner.className).toContain("w-[16px]");
      expect(botInner.className).toContain("rounded-full");

      const runRing = screen.getByTestId("chat-run-ring");
      expect(runRing.className).toContain("rounded-full");
      expect(runRing.className).toContain("-right-[2px]");
      expect(runRing.className).toContain("-bottom-[2px]");
      expect(runRing.className).toContain("h-[20px]");
      expect(runRing.className).toContain("w-[20px]");
      const runInner = runRing.querySelector("span") as HTMLElement;
      expect(runInner.className).toContain("h-[16px]");
      expect(runInner.className).toContain("w-[16px]");
      expect(runInner.className).toContain("rounded-full");
    });
  });
});

describe("[ui-polish-and-avatar]", () => {
  const WEB_ROOT = path.resolve(__dirname, "..");

  function makeUser(overrides: Partial<User> = {}): User {
    return {
      id: "user-admin",
      username: "admin",
      displayName: "制作人",
      role: "admin",
      isActive: true,
      mustChangePassword: false,
      allProjects: true,
      permissions: [
        "view",
        "discuss",
        "task_manage",
        "review_approve",
        "capability_manage",
        "project_manage",
        "governance_manage",
        "user_manage",
      ],
      projectAccess: [],
      avatarId: "preset-1",
      avatarUrl: null,
      createdAt: 1_700_000_000_000,
      ...overrides,
    };
  }

  function jsonResponse(body: unknown, status = 200) {
    return new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    });
  }

  function installEmptyAppFetchMock(initialUser: User) {
    let currentUser = initialUser;
    const calls: Array<{ method: string; path: string; body?: unknown }> = [];

    class StubWebSocket {
      readyState = 1;
      onopen: ((ev: Event) => void) | null = null;
      onmessage: ((ev: MessageEvent) => void) | null = null;
      onerror: ((ev: Event) => void) | null = null;
      onclose: ((ev: CloseEvent) => void) | null = null;
      constructor() {
        queueMicrotask(() => this.onopen?.(new Event("open")));
      }
      send() {}
      close() {}
    }
    vi.stubGlobal("WebSocket", StubWebSocket);

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const rawUrl = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      const url = new URL(rawUrl, "http://127.0.0.1:3900");
      const method = (init?.method ?? "GET").toUpperCase();
      const pathname = url.pathname;
      let parsedBody: unknown = undefined;
      if (typeof init?.body === "string") {
        try {
          parsedBody = JSON.parse(init.body);
        } catch {
          parsedBody = init.body;
        }
      }
      calls.push({ method, path: pathname, body: parsedBody });

      if (pathname === "/api/auth/me" && method === "GET") {
        return jsonResponse({ user: currentUser, producerMemberId: "m-1" });
      }
      if (pathname === "/api/auth/me" && method === "PATCH") {
        const patch = (parsedBody ?? {}) as {
          avatarId?: string | null;
          avatarTone?: User["avatarTone"];
        };
        currentUser = {
          ...currentUser,
          ...(patch.avatarId
            ? { avatarId: patch.avatarId as User["avatarId"], avatarUrl: null }
            : {}),
          ...(patch.avatarTone !== undefined
            ? { avatarTone: patch.avatarTone }
            : {}),
        };
        return jsonResponse({ user: currentUser, producerMemberId: "m-1" });
      }
      if (pathname === "/api/auth/me/avatar" && method === "POST") {
        currentUser = {
          ...currentUser,
          avatarUrl: `/api/users/${currentUser.id}/avatar?v=123`,
        };
        return jsonResponse({ user: currentUser, producerMemberId: "m-1" });
      }
      if (pathname === "/api/auth/me/avatar" && method === "DELETE") {
        currentUser = {
          ...currentUser,
          avatarId: "preset-1",
          avatarUrl: null,
        };
        return jsonResponse({ user: currentUser, producerMemberId: "m-1" });
      }
      if (pathname === "/api/healthz") {
        return jsonResponse({ ok: true, serverVersion: "0.5.2", pendingMigrationsCount: 0 });
      }
      if (pathname === "/api/projects") return jsonResponse({ projects: [] });
      if (pathname === "/api/runners") return jsonResponse({ runners: [] });
      if (pathname === "/api/skills") return jsonResponse({ skills: [] });
      if (pathname === "/api/workflows") return jsonResponse({ templates: [] });
      if (pathname === "/api/workflow-runs") return jsonResponse({ runs: [] });
      if (pathname === "/api/discussions") return jsonResponse({ discussions: [] });
      if (pathname === "/api/chats") return jsonResponse({ chats: [] });
      if (pathname === "/api/roles") return jsonResponse({ roles: [] });
      if (pathname === "/api/members") return jsonResponse({ members: [] });
      if (pathname === "/api/users") return jsonResponse({ users: [currentUser], presets: {} });
      if (pathname === "/api/inbox") return jsonResponse({ blockers: [], gates: [] });
      if (pathname === "/api/plugins") return jsonResponse({ plugins: [] });
      if (pathname === "/api/dispatch/overview") {
        return jsonResponse({
          projects: [],
          pendingDecisions: [],
          pendingEvolutions: [],
          pendingEvolutionCount: 0,
          runningCount: 0,
        });
      }
      if (pathname === "/api/dispatch/global/board") {
        return jsonResponse({
          projects: [],
          tasks: [],
          recentReports: [],
          totals: { runningCount: 0, attentionCount: 0, doneCount: 0 },
          capacity: { used: 0, max: 3, queued: 0 },
        });
      }
      if (pathname === "/api/dispatch/runtime") {
        return jsonResponse({ reachable: true, agents: [] });
      }
      if (pathname === "/api/dispatch/settings") {
        return jsonResponse({ settings: {} });
      }
      if (pathname === "/api/subscription-usage") {
        return jsonResponse({ usage: null });
      }
      return jsonResponse({});
    });

    return { calls, getUser: () => currentUser };
  }

  describe("Owner UI polish & avatar system", () => {
    afterEach(() => {
      cleanup();
      vi.restoreAllMocks();
      window.localStorage.clear();
    });

    it("1. renders .gs-brand-mark with transparent background and no box-shadow across CSS and components", () => {
      const indexCss = fs.readFileSync(path.join(WEB_ROOT, "src/index.css"), "utf8");
      const match = indexCss.match(/\.gs-brand-mark\s*\{([^}]*)\}/);
      expect(match).not.toBeNull();
      const block = match![1]!;
      expect(block).toContain("background-color: transparent");
      expect(block).toContain("box-shadow: none");
      expect(block).not.toContain("var(--gs-accent)");
      expect(indexCss).not.toContain(".gs-sidebar-runtime-pill");

      for (const rel of [
        "src/components/LoginView.tsx",
        "src/components/MobileNavDrawer.tsx",
        "src/components/ProjectDispatcherChatView.tsx",
        "src/components/StudioGlobalDispatcherChatView.tsx",
      ]) {
        const src = fs.readFileSync(path.join(WEB_ROOT, rel), "utf8");
        expect(src, rel).toContain("gs-brand-mark");
        expect(src, `${rel} should use foreground bold glyph without rounded colored badge`).not.toMatch(
          /gs-brand-mark[^"]*rounded-/,
        );
        expect(src, `${rel} should not put bg surface behind gs-brand-mark`).not.toMatch(
          /gs-brand-mark[^"]*bg-\[/,
        );
      }
    });

    it("2. UserAvatar renders 36 unified Style A presets (56 total protocol IDs), defaults to studio-a-producer-1-otter-headset, displays custom image, and falls back on error", () => {
      expect(STUDIO_AVATAR_PRESETS).toHaveLength(36);
      expect(USER_AVATAR_PRESET_IDS).toHaveLength(56);
      expect(V3_HUMAN_AVATAR_PRESET_IDS).toHaveLength(12);

      const { rerender } = render(
        <UserAvatar displayName="测试" testId="test-avatar" />,
      );
      const el = screen.getByTestId("test-avatar");
      expect(el).toHaveAttribute("data-avatar-kind", "preset");
      expect(el).toHaveAttribute("data-avatar-preset", "studio-a-producer-1-otter-headset");
      expect(el.querySelector("img")).not.toBeNull();

      rerender(
        <UserAvatar
          avatarId="preset-4"
          avatarUrl="/api/users/u1/avatar?v=99"
          displayName="测试"
          testId="test-avatar"
        />,
      );
      const img = el.querySelector("img");
      expect(el).toHaveAttribute("data-avatar-kind", "custom");
      expect(img).not.toBeNull();
      expect(img!.getAttribute("src")).toContain("/api/users/u1/avatar?v=99");

      // Simulate broken custom image -> falls back to mapped Style A WebP portrait
      fireEvent.error(img!);
      expect(el).toHaveAttribute("data-avatar-kind", "preset");
      expect(el).toHaveAttribute("data-avatar-preset", "studio-a-art2d-1-fox-brush");
      expect(el.querySelector("img")).not.toBeNull();
    });

    it("3. AvatarPicker auto-saves presets immediately, uploads custom PNG, and resets to default", async () => {
      const user = userEvent.setup();
      let current = makeUser({ avatarId: "preset-1", avatarTone: null, avatarUrl: null });
      const updateSpy = vi.spyOn(api, "updateMe").mockImplementation(async (patch) => {
        current = {
          ...current,
          avatarId: patch.avatarId ?? "preset-1",
          avatarTone: patch.avatarTone !== undefined ? patch.avatarTone : current.avatarTone,
          avatarUrl: null,
        };
        return { user: current, producerMemberId: "m-1" };
      });
      const uploadSpy = vi.spyOn(api, "uploadMyAvatar").mockImplementation(async () => {
        current = { ...current, avatarUrl: "/api/users/user-admin/avatar?v=555" };
        return { user: current, producerMemberId: "m-1" };
      });
      const resetSpy = vi.spyOn(api, "resetMyAvatar").mockImplementation(async () => {
        current = { ...current, avatarId: "preset-1", avatarTone: null, avatarUrl: null };
        return { user: current, producerMemberId: "m-1" };
      });

      function Wrapper() {
        const [u, setU] = useState(current);
        return <AvatarPicker user={u} onUserUpdated={setU} />;
      }
      render(<Wrapper />);

      expect(screen.queryByTestId("avatar-preset-grid")).toBeNull();
      expect(screen.queryByTestId("avatar-picker-tone-palette")).toBeNull();
      expect(screen.queryByRole("button", { name: "保存" })).toBeNull();

      await user.click(screen.getByTestId("avatar-open-modal-button"));
      const avatarModal = await screen.findByTestId("avatar-picker-modal");
      await user.click(within(avatarModal).getByTestId("avatar-modal-preset-studio-a-art3d-1-koala-cube"));
      await user.click(within(avatarModal).getByTestId("avatar-modal-apply-button"));
      await waitFor(() => {
        expect(updateSpy).toHaveBeenCalledWith(
          expect.objectContaining({ avatarId: "studio-a-art3d-1-koala-cube" }),
        );
      });
      expect(screen.getByTestId("avatar-picker-preview")).toHaveAttribute(
        "data-avatar-preset",
        "studio-a-art3d-1-koala-cube",
      );

      const fileInput = screen.getByTestId("avatar-upload-input") as HTMLInputElement;
      const pngFile = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], "me.png", {
        type: "image/png",
      });
      await user.upload(fileInput, pngFile);
      await waitFor(() => {
        expect(uploadSpy).toHaveBeenCalledTimes(1);
      });
      expect(screen.getByTestId("avatar-picker-preview")).toHaveAttribute(
        "data-avatar-kind",
        "custom",
      );

      await user.click(screen.getByTestId("avatar-reset-button"));
      await waitFor(() => {
        expect(resetSpy).toHaveBeenCalledTimes(1);
      });
      expect(screen.getByTestId("avatar-picker-preview")).toHaveAttribute(
        "data-avatar-preset",
        "studio-a-producer-1-otter-headset",
      );
    });

    it("4. AppShell removes ACP status & chevrons-up-down, renames 我的项目 with clean empty state, and updates sidebar avatar live from Settings", async () => {
      const user = userEvent.setup();
      Element.prototype.scrollIntoView = vi.fn();
      const mock = installEmptyAppFetchMock(makeUser());

      render(<App />);

      // Global overview empty state (v3): no legacy 我的项目 (0) / 我的游戏 / onboarding box
      const empty = await screen.findByTestId("global-overview-empty");
      expect(within(empty).getByText("暂无项目")).toBeInTheDocument();
      expect(screen.queryByText(/我的游戏/)).toBeNull();
      expect(screen.queryByTestId("sidebar-empty-onboarding")).toBeNull();
      expect(await screen.findByTestId("col2-studio-create-project")).toBeInTheDocument();

      // No ACP status pill anywhere
      expect(screen.queryByTestId("sidebar-runtime-status")).toBeNull();
      expect(screen.queryByText("ACP 已就绪")).toBeNull();

      // Account trigger shows default SVG avatar and NO chevrons-up-down arrow
      const trigger = screen.getByTestId("account-menu-trigger");
      expect(trigger.querySelector('[data-studio-icon="chevrons-up-down"]')).toBeNull();
      expect(within(trigger).getByTestId("sidebar-user-avatar")).toHaveAttribute(
        "data-avatar-preset",
        "studio-a-producer-1-otter-headset",
      );

      // Open account menu -> navigate to Settings -> 账户与安全
      await user.click(trigger);
      await user.click(await screen.findByTestId("nav-settings"));
      await user.click(await screen.findByRole("button", { name: /账户与安全/ }));

      expect(await screen.findByTestId("settings-avatar-card")).toBeInTheDocument();
      await user.click(screen.getByTestId("avatar-open-modal-button"));
      const avatarModal = await screen.findByTestId("avatar-picker-modal");
      await user.click(within(avatarModal).getByTestId("avatar-modal-preset-studio-a-art2d-1-fox-brush"));
      await user.click(within(avatarModal).getByTestId("avatar-modal-apply-button"));

      await waitFor(() => {
        expect(mock.calls.some((c) => c.method === "PATCH" && c.path === "/api/auth/me")).toBe(true);
      });
      expect(screen.getByTestId("settings-account-avatar")).toHaveAttribute(
        "data-avatar-preset",
        "studio-a-art2d-1-fox-brush",
      );
      await user.click(screen.getByTestId("settings-back-to-workspace"));
      expect(await screen.findByTestId("sidebar-user-avatar")).toHaveAttribute(
        "data-avatar-preset",
        "studio-a-art2d-1-fox-brush",
      );
    });

    it("5. MobileNavDrawer shows 我的项目 (0) with no empty placeholder, no chevrons-up-down, and UserAvatar", () => {
      render(
        <MobileNavDrawer
          open={true}
          onClose={vi.fn()}
          activeTab="global_home"
          projectViewMode="chat"
          effectiveProjectId={null}
          projects={[]}
          overviewByProjectId={new Map()}
          dagByProject={{}}
          knowledgeCountByProject={{}}
          triageCount={0}
          connectionLabel="在线"
          canManageProjects={true}
          refreshingRuntime={false}
          isProjectSubviewUnread={() => false}
          markProjectSubviewSeen={vi.fn()}
          onOpenGlobalHome={vi.fn()}
          onSelectProjectChat={vi.fn()}
          onOpenProjectView={vi.fn()}
          onRefreshRuntime={vi.fn()}
          onCreateProject={vi.fn()}
          displayName="制作人"
          avatarId="preset-3"
          avatarUrl={null}
          username="admin"
          roleLabel="管理员"
          mustChangePassword={false}
          loadingData={false}
          accountMenuOpen={false}
          onAccountMenuOpenChange={vi.fn()}
          quotaPopoverOpen={false}
          onQuotaPopoverOpenChange={vi.fn()}
          subscriptionUsage={null}
          subscriptionUsageLoading={false}
          subscriptionUsageError={null}
          onRefreshSubscriptionUsage={vi.fn()}
          onOpenSettings={vi.fn()}
          onOpenAccountModal={vi.fn()}
          onRefreshAll={vi.fn()}
          onLogout={vi.fn()}
        />,
      );

      const drawer = screen.getByTestId("mobile-nav-drawer");
      expect(within(drawer).getByText("我的项目 (0)")).toBeInTheDocument();
      expect(within(drawer).queryByText(/暂无游戏项目/)).toBeNull();
      expect(within(drawer).queryByText(/我的游戏/)).toBeNull();

      const trigger = within(drawer).getByTestId("mobile-drawer-account-trigger");
      expect(trigger.querySelector('[data-studio-icon="chevrons-up-down"]')).toBeNull();
      expect(within(trigger).getByTestId("mobile-drawer-user-avatar")).toHaveAttribute(
        "data-avatar-preset",
        "studio-a-engineer-3-penguin-laptop",
      );
    });
  });
});

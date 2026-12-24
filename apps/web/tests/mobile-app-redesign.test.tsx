import fs from "node:fs";
import path from "node:path";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  MOBILE_HOME_MIGRATION_KEY,
  MOBILE_PROJECT_SUBVIEWS,
  getMobileHeaderContext,
  resolveInitialStudioTab,
  resolveMobileBackAction,
} from "../src/lib/mobile-navigation";
import { MobileAppHeader } from "../src/components/MobileAppHeader";
import { MobileNavDrawer } from "../src/components/MobileNavDrawer";
import { MobileGlobalHomeView } from "../src/components/MobileGlobalHomeView";
import { ProjectTaskKanbanBoard } from "../src/components/ProjectTaskKanbanBoard";
import { App } from "../src/App";
import { api } from "../src/lib/api";
import type { Project } from "@gamestudio/protocol";

const WEB_ROOT = path.resolve(__dirname, "..");

function makeProject(overrides: Partial<Project> = {}): Project {
  const now = 1_765_000_000_000;
  return {
    id: overrides.id ?? "proj-1",
    name: overrides.name ?? "FrostTD",
    slug: overrides.slug ?? "frost-td",
    description: overrides.description ?? "塔防策略游戏",
    engineType: overrides.engineType ?? "unity",
    priority: overrides.priority ?? 50,
    status: overrides.status ?? "active",
    defaultWorkspaceMode: overrides.defaultWorkspaceMode ?? "shared_locked",
    baseBranch: overrides.baseBranch ?? "main",
    gitRemote: overrides.gitRemote ?? "origin",
    artifactRetentionDays: overrides.artifactRetentionDays ?? 30,
    settings: overrides.settings ?? {},
    createdAt: now,
    updatedAt: now,
  };
}

describe("Mobile Navigation State Machine (Global Home + Left Drawer Architecture)", () => {
  it("resolves initial StudioTab under v3 startup rules (global_board fallback when no saved project)", () => {
    expect(
      resolveInitialStudioTab({
        savedTab: null,
        isMobile: true,
        mobileHomeMigrated: false,
      }),
    ).toBe("global_board");

    expect(
      resolveInitialStudioTab({
        savedTab: "chat",
        isMobile: true,
        mobileHomeMigrated: false,
      }),
    ).toBe("chat");

    expect(
      resolveInitialStudioTab({
        savedTab: "chat",
        isMobile: true,
        mobileHomeMigrated: true,
      }),
    ).toBe("chat");
    expect(
      resolveInitialStudioTab({
        savedTab: "global_board",
        isMobile: true,
        mobileHomeMigrated: true,
      }),
    ).toBe("global_board");
    expect(
      resolveInitialStudioTab({
        savedTab: "global_chat",
        isMobile: true,
        mobileHomeMigrated: true,
      }),
    ).toBe("global_chat");

    expect(
      resolveInitialStudioTab({
        savedTab: null,
        isMobile: false,
        mobileHomeMigrated: false,
      }),
    ).toBe("global_board");
    expect(
      resolveInitialStudioTab({
        savedTab: "global_home",
        isMobile: false,
        mobileHomeMigrated: true,
      }),
    ).toBe("global_board");
  });

  it("exposes v3 project subviews in drawer including team with reports divider", () => {
    expect(MOBILE_PROJECT_SUBVIEWS.map((s) => s.id)).toEqual([
      "overview",
      "comm",
      "chat",
      "board",
      "reports",
      "knowledge",
      "skills",
      "preview",
      "team",
    ]);
    expect(MOBILE_PROJECT_SUBVIEWS.find((s) => s.id === "reports")?.dividerAfter).toBe(true);
  });

  it("computes minimalist plain-text mobile header breadcrumb and right action visibility", () => {
    const homeCtx = getMobileHeaderContext({
      activeTab: "global_home",
      projectViewMode: "chat",
      settingsSection: "general",
      projectName: "FrostTD",
      connectionChannel: "lan_direct",
      wsStatus: "connected",
    });
    expect(homeCtx.primary).toBe("GameStudio");
    expect(homeCtx.secondary).toBe("全局中心");
    expect(homeCtx.isGlobalHome).toBe(true);
    expect(homeCtx.showTopAccountTrigger).toBe(true);
    expect(homeCtx.showInspectorTrigger).toBe(false);
    expect(homeCtx.connectionLabel).toBe("内网 · 在线");

    const boardCtx = getMobileHeaderContext({
      activeTab: "chat",
      projectViewMode: "board",
      settingsSection: "general",
      projectName: "FrostTD",
      connectionChannel: "relay",
      wsStatus: "connected",
    });
    expect(boardCtx.primary).toBe("FrostTD");
    expect(boardCtx.secondary).toBe("任务看板");
    expect(boardCtx.isGlobalHome).toBe(false);
    expect(boardCtx.showInspectorTrigger).toBe(true);
    expect(boardCtx.showTopAccountTrigger).toBe(false);
    expect(boardCtx.connectionLabel).toBe("中转 · 在线");

    const settingsCtx = getMobileHeaderContext({
      activeTab: "settings",
      projectViewMode: "chat",
      settingsSection: "quotas",
      projectName: "FrostTD",
      connectionChannel: "local",
      wsStatus: "connecting",
    });
    expect(settingsCtx.primary).toBe("设置中心");
    expect(settingsCtx.secondary).toBe("额度与订阅");
    expect(settingsCtx.showTopAccountTrigger).toBe(true);
    expect(settingsCtx.showInspectorTrigger).toBe(false);
    expect(settingsCtx.connectionLabel).toBe("重连中");

    expect(
      getMobileHeaderContext({
        activeTab: "settings",
        projectViewMode: "chat",
        settingsSection: "plugins",
        projectName: null,
        connectionChannel: "local",
        wsStatus: "connected",
      }).secondary,
    ).toBe("插件与扩展");
    expect(
      getMobileHeaderContext({
        activeTab: "settings",
        projectViewMode: "chat",
        settingsSection: "updates",
        projectName: null,
        connectionChannel: "local",
        wsStatus: "connected",
      }).secondary,
    ).toBe("更新与分发");
  });

  it("unwinds Android hardware back button strictly by overlay/drawer/view priority back to global_home", () => {
    const base = {
      mobileQuotaPopoverOpen: false,
      mobileTopAccountMenuOpen: false,
      mobileDrawerAccountMenuOpen: false,
      mobileDrawerOpen: false,
      quotaPopoverOpen: false,
      accountMenuOpen: false,
      executionDrawerOpen: false,
      activeInspectorTaskId: null as string | null,
      createProjectModalOpen: false,
      accountModalOpen: false,
      activeTab: "global_home" as const,
      projectViewMode: "chat" as const,
    };

    expect(resolveMobileBackAction({ ...base, mobileQuotaPopoverOpen: true })).toBe(
      "close_mobile_quota_popover",
    );
    expect(resolveMobileBackAction({ ...base, mobileTopAccountMenuOpen: true })).toBe(
      "close_mobile_top_account_menu",
    );
    expect(resolveMobileBackAction({ ...base, mobileDrawerAccountMenuOpen: true })).toBe(
      "close_mobile_drawer_account_menu",
    );
    expect(resolveMobileBackAction({ ...base, mobileDrawerOpen: true })).toBe(
      "close_mobile_drawer",
    );
    expect(resolveMobileBackAction({ ...base, executionDrawerOpen: true })).toBe(
      "close_execution_drawer",
    );
    expect(
      resolveMobileBackAction({ ...base, activeTab: "chat", projectViewMode: "board" }),
    ).toBe("return_chat_view");
    expect(
      resolveMobileBackAction({ ...base, activeTab: "chat", projectViewMode: "chat" }),
    ).toBe("return_global_home");
    expect(resolveMobileBackAction({ ...base, activeTab: "settings" })).toBe(
      "return_global_home",
    );
    expect(resolveMobileBackAction(base)).toBe("none");
  });
});

describe("MobileNavDrawer & MobileGlobalHomeView Components", () => {
  it("renders MobileNavDrawer with global home leaf, collapsible project tree (all 6 subviews), and Codex minimalist footer", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const onOpenGlobalHome = vi.fn();
    const onSelectProjectChat = vi.fn();
    const onOpenProjectView = vi.fn();
    const projects = [
      makeProject({ id: "p1", name: "GameStudio", slug: "gamestudio" }),
      makeProject({ id: "p2", name: "FrostTD", slug: "frost-td" }),
    ];

    render(
      <MobileNavDrawer
        open={true}
        onClose={onClose}
        activeTab="global_home"
        projectViewMode="chat"
        effectiveProjectId="p1"
        projects={projects}
        overviewByProjectId={new Map()}
        dagByProject={{}}
        knowledgeCountByProject={{ p1: 12, p2: 8 }}
        triageCount={2}
        connectionLabel="内网 · 在线"
        canManageProjects={true}
        refreshingRuntime={false}
        isProjectOutcomeUnread={() => false}
        isProjectSubviewUnread={(pid, mode) => pid === "p1" && mode === "reports"}
        markProjectOutcomeSeen={vi.fn()}
        markProjectSubviewSeen={vi.fn()}
        onOpenGlobalHome={onOpenGlobalHome}
        onSelectProjectChat={onSelectProjectChat}
        onOpenProjectView={onOpenProjectView}
        onRefreshRuntime={vi.fn()}
        onCreateProject={vi.fn()}
        displayName="制作人"
        displayInitial="制"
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

    const drawer = await screen.findByTestId("mobile-nav-drawer");
    expect(drawer).toHaveAttribute("role", "dialog");
    expect(within(drawer).getByTestId("drawer-global-home")).toBeInTheDocument();

    // First project expanded by default or expandable via toggle
    expect(within(drawer).getByTestId("drawer-project-gamestudio-chat")).toBeInTheDocument();
    expect(within(drawer).getByTestId("drawer-project-gamestudio-board")).toBeInTheDocument();
    expect(within(drawer).getByTestId("drawer-project-gamestudio-reports")).toBeInTheDocument();
    expect(within(drawer).getByTestId("drawer-project-gamestudio-kb")).toBeInTheDocument();
    expect(within(drawer).getByTestId("drawer-project-gamestudio-skills")).toBeInTheDocument();
    expect(within(drawer).getByTestId("drawer-project-gamestudio-preview")).toBeInTheDocument();

    // Toggle second project tree open and click its Wiki leaf
    await user.click(within(drawer).getByTestId("drawer-project-toggle-frost-td"));
    await user.click(within(drawer).getByTestId("drawer-project-frost-td-kb"));
    expect(onOpenProjectView).toHaveBeenCalledWith("p2", "knowledge");
    expect(onClose).toHaveBeenCalled();

    // Codex minimalist footer: only account trigger (quota unified in bottom-status-bar)
    const footer = within(drawer).getByTestId("mobile-drawer-footer");
    expect(within(footer).getByTestId("mobile-drawer-account-trigger")).toBeInTheDocument();
    expect(
      within(footer).queryByTestId("mobile-drawer-subscription-quota-trigger"),
    ).toBeNull();
    expect(within(footer).queryByTestId("mobile-drawer-nav-settings")).toBeNull();
    expect(within(footer).queryByTestId("mobile-drawer-logout")).toBeNull();

    // Clicking global home returns to global home and closes drawer
    onClose.mockClear();
    await user.click(within(drawer).getByTestId("drawer-global-home"));
    expect(onOpenGlobalHome).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalled();
  });

  it("applies entered motion state on MobileNavDrawer and MobileAppHeader account popovers so .gs-popover becomes visible", async () => {
    render(
      <>
        <MobileAppHeader
          activeTab="global_home"
          projectViewMode="chat"
          settingsSection="general"
          projectName={null}
          connectionChannel="lan_direct"
          wsStatus="connected"
          triageCount={1}
          activeWorkersCount={0}
          mobileDrawerOpen={false}
          onOpenDrawer={vi.fn()}
          executionDrawerOpen={false}
          onToggleExecutionDrawer={vi.fn()}
          subscriptionUsage={null}
          subscriptionUsageLoading={false}
          subscriptionUsageError={null}
          mobileQuotaPopoverOpen={false}
          onMobileQuotaOpenChange={vi.fn()}
          onRefreshSubscriptionUsage={vi.fn()}
          onOpenSettings={vi.fn()}
          displayName="制作人"
          displayInitial="制"
          username="admin"
          roleLabel="管理员"
          mustChangePassword={false}
          loadingData={false}
          topAccountMenuOpen={true}
          onTopAccountMenuOpenChange={vi.fn()}
          onOpenAccountModal={vi.fn()}
          onRefreshAll={vi.fn()}
          onLogout={vi.fn()}
        />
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
          displayInitial="制"
          username="admin"
          roleLabel="管理员"
          mustChangePassword={false}
          loadingData={false}
          accountMenuOpen={true}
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
        />
      </>,
    );

    const topPopover = await screen.findByTestId("mobile-top-account-popover");
    const drawerPopover = await screen.findByTestId("mobile-drawer-account-popover");
    await waitFor(() => {
      expect(topPopover).toHaveAttribute("data-motion-state", "entered");
      expect(drawerPopover).toHaveAttribute("data-motion-state", "entered");
    });
  });

  it("renders MobileGlobalHomeView with pulse tiles, triage card, live tasks, global entries, and floating global composer", async () => {
    const user = userEvent.setup();
    const openDrawer = vi.fn();
    const setActiveTab = vi.fn();
    const openSettings = vi.fn();
    const openProjectView = vi.fn();
    const bumpGlobalDispatchVersion = vi.fn();

    vi.spyOn(api, "getGlobalDispatchBoard").mockResolvedValue({
      generatedAt: 1_765_000_000_000,
      capacity: { used: 1, max: 3, queued: 0 },
      projects: [],
      tasks: [
        {
          id: "job-1",
          projectId: "proj-2",
          projectName: "FrostTD",
          projectSlug: "frost-td",
          title: "冰冻减速叠加曲线仿真调优",
          roleLabel: "Gameplay",
          status: "running",
          originScope: "project",
          agentId: "codex",
          modelId: null,
          hasReport: false,
          isStale: false,
          createdAt: 1_765_000_000_000,
          updatedAt: 1_765_000_010_000,
          finishedAt: null,
        },
      ],
      recentReports: [],
      totals: {
        projectCount: 2,
        activeProjectCount: 1,
        runningCount: 1,
        queuedCount: 0,
        attentionCount: 1,
        doneTodayCount: 2,
        reportCount: 1,
      },
    });
    const sendSpy = vi.spyOn(api, "sendGlobalDispatchMessage").mockResolvedValue({
      userMessage: {
        id: "gmsg-1",
        role: "user",
        kind: "text",
        contentMd: "检查所有项目测试状态",
        payload: {},
        targetProjectIds: [],
        linkedProjectId: null,
        linkedProjectMessageId: null,
        status: "sent",
        decisionChoice: null,
        createdAt: 1_765_000_020_000,
        resolvedAt: null,
      },
      thread: {
        id: "global",
        dispatcherAgent: "claude",
        dispatcherModel: "claude-sonnet-4-6",
        status: "working",
        activeGoal: "检查所有项目测试状态",
        latestDigest: "",
        lastError: null,
        createdAt: 1_765_000_000_000,
        updatedAt: 1_765_000_020_000,
      },
    });

    render(
      <MobileGlobalHomeView
        projects={[
          makeProject({ id: "proj-1", name: "GameStudio", slug: "gamestudio" }),
          makeProject({ id: "proj-2", name: "FrostTD", slug: "frost-td" }),
        ]}
        dispatchOverview={{
          projects: [],
          pendingDecisions: [
            {
              projectId: "proj-2",
              projectName: "FrostTD",
              messageId: "dec-1",
              title: "第 6 波精英怪抗性是否锁定 35%？",
              question: "仿真通过率稳定在心流区间",
              options: [
                { id: "lock", label: "批准锁定" },
                { id: "tune", label: "退回微调" },
              ],
              createdAt: 1_765_000_000_000,
            },
          ],
          pendingEvolutionCount: 0,
          pendingEvolutions: [],
        }}
        inbox={{ blockers: [], gates: [] }}
        studioSkillsCount={18}
        globalBoardVersion={0}
        onOpenDrawer={openDrawer}
        onSetActiveTab={setActiveTab}
        onOpenSettings={openSettings}
        onOpenProjectView={openProjectView}
        onBumpGlobalDispatchVersion={bumpGlobalDispatchVersion}
        onMarkDecisionResolved={vi.fn()}
        onRefreshRuntimeAndDispatch={vi.fn(async () => undefined)}
      />,
    );

    const home = await screen.findByTestId("mobile-global-home");
    expect(within(home).getByTestId("global-pulse-running")).toBeInTheDocument();
    expect(within(home).getByTestId("global-pulse-triage")).toBeInTheDocument();
    expect(within(home).getByTestId("global-pulse-projects")).toBeInTheDocument();
    expect(within(home).getByTestId("global-home-triage-card")).toHaveTextContent(
      "第 6 波精英怪抗性是否锁定 35%？",
    );
    expect(await within(home).findByText("冰冻减速叠加曲线仿真调优")).toBeInTheDocument();

    // P1 regression guards: dots must have explicit non-zero size & badges must carry padding/font size
    const dots = home.querySelectorAll(".gs-dot");
    expect(dots.length).toBeGreaterThanOrEqual(3);
    for (const dot of Array.from(dots)) {
      expect(dot.className).toContain("h-1.5");
      expect(dot.className).toContain("w-1.5");
    }
    const badges = home.querySelectorAll(".gs-badge");
    expect(badges.length).toBeGreaterThanOrEqual(3);
    for (const badge of Array.from(badges)) {
      expect(badge.className).toContain("px-2");
      expect(badge.className).toContain("py-0.5");
      expect(badge.className).toContain("text-[11px]");
    }

    // Global entries open settings & capabilities
    await user.click(within(home).getByTestId("global-home-settings"));
    expect(openSettings).toHaveBeenCalledWith("general");

    await user.click(within(home).getByTestId("global-home-capabilities"));
    expect(setActiveTab).toHaveBeenCalledWith("capabilities");

    // Clicking "我的项目" pulse tile opens left drawer
    await user.click(within(home).getByTestId("global-pulse-projects"));
    expect(openDrawer).toHaveBeenCalledTimes(1);

    // Floating global dispatch composer sends global prompt and routes to global_chat
    const composerInput = within(home).getByTestId("mobile-global-composer-input");
    await user.type(composerInput, "检查所有项目测试状态");
    await user.click(within(home).getByTestId("mobile-global-send-btn"));
    await waitFor(() => {
      expect(sendSpy).toHaveBeenCalledWith({
        text: "检查所有项目测试状态",
        targetProjectIds: [],
        attachmentIds: [],
      });
    });
    expect(bumpGlobalDispatchVersion).toHaveBeenCalledTimes(1);
    expect(setActiveTab).toHaveBeenCalledWith("global_chat");

    vi.restoreAllMocks();
  });

  it("renders mobile lane filter strip in ProjectTaskKanbanBoard and collapses empty lanes cleanly", async () => {
    const user = userEvent.setup();
    render(
      <ProjectTaskKanbanBoard
        projectName="FrostTD"
        jobs={[
          {
            id: "job-1",
            projectId: "proj-1",
            dispatchMessageId: null,
            orcaDispatchId: null,
            agentId: "antigravity",
            modelId: null,
            roleLabel: "程序",
            taskTitle: "优化战斗循环",
            worktreeMode: "branch",
            skillIds: [],
            specMd: "",
            attemptNo: 1,
            maxAutoHealRounds: 2,
            status: "running",
            lastError: null,
            resultSummary: "处理中",
            previewUrl: null,
            dependsOnJobIds: [],
            deliverables: [],
            createdAt: 1_765_000_000_000,
            updatedAt: 1_765_000_000_000,
            finishedAt: null,
          },
          {
            id: "job-2",
            projectId: "proj-1",
            dispatchMessageId: null,
            orcaDispatchId: null,
            agentId: "antigravity",
            modelId: null,
            roleLabel: "美术",
            taskTitle: "重绘图标",
            worktreeMode: "branch",
            skillIds: [],
            specMd: "",
            attemptNo: 1,
            maxAutoHealRounds: 2,
            status: "done",
            lastError: null,
            resultSummary: "已完成",
            previewUrl: null,
            dependsOnJobIds: [],
            deliverables: [],
            createdAt: 1_765_000_000_000,
            updatedAt: 1_765_000_000_000,
            finishedAt: 1_765_000_010_000,
          },
        ]}
        dagTasks={[]}
        threadStatus="working"
        loading={false}
        autoRefresh={false}
        onToggleAutoRefresh={vi.fn()}
        refreshIntervalSec={10}
        lastUpdatedAt={1_765_000_000_000}
        onRefreshNow={vi.fn()}
        onSelectJob={vi.fn()}
        onBackToChat={vi.fn()}
      />,
    );

    const mobileFilter = screen.getByTestId("kanban-mobile-lane-filter");
    expect(mobileFilter.className).toContain("md:hidden");
    await user.click(within(mobileFilter).getByTestId("kanban-mobile-lane-in_progress"));
    expect(screen.getByTestId("kanban-column-in_progress").className).not.toContain("hidden md:block");
    expect(screen.getByTestId("kanban-column-done").className).toContain("hidden md:block");
  });
});

describe("Mobile Redesign Integration in App (Global Home Landing, Zero Bottom Nav & Left Drawer)", () => {
  const originalFetch = globalThis.fetch;
  const originalInnerWidth = window.innerWidth;

  beforeEach(() => {
    window.localStorage.clear();
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: 390,
    });
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: originalInnerWidth,
    });
    vi.restoreAllMocks();
  });

  function installMinimalAppFetchMock() {
    const now = 1_765_000_000_000;
    const project = makeProject();
    const json = (data: unknown) =>
      Promise.resolve(
        new Response(JSON.stringify(data), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );

    globalThis.fetch = vi.fn((input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes("/api/auth/me")) {
        return json({
          user: {
            id: "u1",
            username: "producer",
            displayName: "制作人",
            role: "admin",
            mustChangePassword: false,
            projectAccess: [],
          },
        });
      }
      if (url.includes("/api/dispatch/global/board")) {
        return json({
          generatedAt: now,
          capacity: { used: 1, max: 3, queued: 0 },
          projects: [],
          tasks: [],
          recentReports: [],
          totals: {
            projectCount: 1,
            activeProjectCount: 0,
            runningCount: 0,
            queuedCount: 0,
            attentionCount: 0,
            doneTodayCount: 0,
            reportCount: 0,
          },
        });
      }
      if (url.includes("/api/projects/proj-1/dispatch")) {
        return json({
          thread: {
            id: "th-1",
            projectId: "proj-1",
            status: "idle",
            summary: "",
            activeAgent: "opencode2",
            effectiveDispatcherAgent: "opencode2",
            updatedAt: now,
          },
          messages: [],
          hasMoreBefore: false,
          jobs: [],
          archivedJobsCount: 0,
          pendingDecisions: [],
          pendingEvolutions: [],
        });
      }
      if (url.includes("/api/projects/proj-1/knowledge")) {
        return json({
          workspaceRoot: "/tmp/frost-td",
          counts: { all: 0, design: 0, tech: 0, art: 0, qa: 0, general: 0 },
          items: [],
        });
      }
      if (url.includes("/api/projects/proj-1/dag")) {
        return json({ projectId: "proj-1", tasks: [], edges: [] });
      }
      if (url.includes("/api/projects")) {
        return json({ projects: [project] });
      }
      if (url.includes("/api/dispatch/overview")) {
        return json({
          projects: [
            {
              projectId: "proj-1",
              projectName: "FrostTD",
              slug: "frost-td",
              engineType: "unity",
              status: "idle",
              totalJobsCount: 0,
              doneJobsCount: 0,
              activeWorkersCount: 0,
              pendingDecisionCount: 0,
              activeGoal: "",
              latestDigest: "",
              repoPath: null,
              dispatcherAgent: "opencode2",
              dispatcherModel: "",
              updatedAt: now,
            },
          ],
          pendingDecisions: [],
          pendingEvolutions: [],
        });
      }
      if (url.includes("/api/dispatch/runtime") || url.includes("/api/runtime/status")) {
        return json({
          ok: true,
          reachable: true,
          providers: [{ id: "opencode2", name: "OpenCode ACP", available: true }],
        });
      }
      if (url.includes("/api/dispatch/settings") || url.includes("/api/studio/settings")) {
        return json({
          settings: {
            dispatcherAgent: "opencode2",
            dispatcherModel: "",
            workerAgent: "antigravity",
            workerModel: "",
            trustLevel: "key_decisions",
            maxAutoHealRounds: 2,
            updatedAt: now,
          },
        });
      }
      if (url.includes("/api/subscription/usage")) {
        return json({
          generatedAt: now,
          dailyBudgetUsd: 5,
          overall: {
            level: "plenty",
            label: "充裕",
            ratio: 0.2,
            percent: 20,
            enabledCount: 1,
            measurableCount: 1,
            unavailableCount: 0,
            bottleneckId: null,
            bottleneckName: null,
            totalTodayRuns: 2,
            totalActiveRuns: 0,
            totalTodayTokens: 1200,
            totalTodayCostUsd: 0.1,
          },
          items: [],
        });
      }
      if (url.includes("/healthz")) {
        return json({ ok: true, webBuildId: "dev", buildMismatch: false });
      }
      if (url.includes("/api/inbox")) {
        return json({ blockers: [], gates: [] });
      }
      return json({
        runners: [],
        chats: [],
        discussions: [],
        locks: [],
        waitQueue: [],
        tokens: [],
        skills: [],
        roles: [],
        members: [],
        templates: [],
        runs: [],
      });
    }) as typeof fetch;
  }

  it("lands on global_board (GlobalOverviewView) by default on mobile when no last project exists, renders v3 4-tab bar with quota strip, and sets v4 migration key", async () => {
    window.localStorage.setItem("gamestudio.proMode", "true");
    window.localStorage.setItem("gamestudio_active_tab", "chat");
    installMinimalAppFetchMock();
    const user = userEvent.setup();
    render(<App />);

    // 1. Lands on global_board -> GlobalOverviewView on mobile viewport with v4 migration key
    const home = await screen.findByTestId("global-overview-view");
    expect(home).toBeInTheDocument();
    expect(window.localStorage.getItem(MOBILE_HOME_MIGRATION_KEY)).toBe("1");

    // 2. V3 bottom 4-tab bar replaces legacy mobile-bottom-nav & project dropdown
    expect(screen.queryByTestId("mobile-bottom-nav")).toBeNull();
    expect(screen.queryByTestId("mobile-project-switcher-trigger")).toBeNull();
    const mobileTabBar = screen.getByTestId("mobile-tab-bar");
    expect(mobileTabBar).toBeInTheDocument();

    // 3. Minimalist topbar shows drawer trigger + GameStudio / 全局任务总览 (quota unified in mobile-tab-bar)
    const mobileHeader = screen.getByTestId("mobile-app-header");
    expect(within(mobileHeader).getByTestId("mobile-drawer-trigger")).toBeInTheDocument();
    expect(within(mobileHeader).getByTestId("mobile-header-context")).toHaveTextContent(
      "GameStudio",
    );
    expect(
      within(mobileHeader).queryByTestId("mobile-subscription-quota-trigger"),
    ).toBeNull();
    expect(
      within(mobileTabBar).getByTestId("subscription-quota-trigger"),
    ).toBeInTheDocument();

    // 4. Open top-left drawer -> expand FrostTD -> click 任务看板 -> closes drawer & loads Kanban
    await user.click(within(mobileHeader).getByTestId("mobile-drawer-trigger"));
    const drawer = await screen.findByTestId("mobile-nav-drawer");
    expect(within(drawer).getByTestId("drawer-global-home")).toBeInTheDocument();
    await user.click(within(drawer).getByTestId("drawer-project-frost-td-board"));
    expect(await screen.findByTestId("project-task-kanban-board")).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.queryByTestId("mobile-nav-drawer")).toBeNull();
    });

    // Legacy board subview keeps MobileAppHeader with FrostTD / 任务看板 breadcrumb and inspector button
    const boardHeader = await screen.findByTestId("mobile-app-header");
    expect(within(boardHeader).getByTestId("mobile-header-context")).toHaveTextContent("FrostTD");
    expect(within(boardHeader).getByTestId("mobile-header-context")).toHaveTextContent("任务看板");
    expect(within(boardHeader).getByTestId("mobile-open-inspector-button")).toBeInTheDocument();

    // Switching to the 项目 tab (v3 overview mode) renders MobileProjectHeader with the P-B switcher
    await user.click(within(mobileTabBar).getByTestId("mobile-tab-project"));
    const projectHeader = await screen.findByTestId("mobile-project-header");
    expect(within(projectHeader).getByTestId("mobile-header-context")).toHaveTextContent("FrostTD");
    expect(within(projectHeader).getByTestId("workspace-mode-switcher")).toBeInTheDocument();

    // 5. Return to Global Overview via drawer and open Settings via Me tab (verify desktop ProMode stays hidden on mobile)
    await user.click(within(projectHeader).getByTestId("mobile-drawer-trigger"));
    const reopenedDrawer = await screen.findByTestId("mobile-nav-drawer");
    await user.click(within(reopenedDrawer).getByTestId("drawer-global-home"));
    await screen.findByTestId("global-overview-view");

    await user.click(within(mobileTabBar).getByTestId("mobile-tab-me"));
    await screen.findByTestId("mobile-me-page");
    await user.click(screen.getByTestId("mobile-me-settings-general"));
    const settingsView = await screen.findByTestId("studio-settings-view", {}, { timeout: 5000 });
    const proModeRow = within(settingsView).getByTestId("pro-mode-toggle").closest("div");
    expect(proModeRow?.className).toContain("hidden");
    expect(proModeRow?.className).toContain("lg:flex");
  });

  it("keeps mobile stylesheet strictly token-based (--gs-*) with zero hardcoded forbidden Tailwind colors or hex codes", () => {
    const cssPath = path.join(WEB_ROOT, "src/styles/mobile-app.css");
    expect(fs.existsSync(cssPath)).toBe(true);
    const css = fs.readFileSync(cssPath, "utf8");
    expect(css).toContain("--gs-");
    expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(css).not.toMatch(/indigo|cyan|slate-900/);
  });
});

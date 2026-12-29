import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeProject as makeSharedProject } from "./helpers/studio-fixtures";
import { DecisionCardReplyControls } from "../src/components/DecisionCardReplyControls";
import { ProjectKnowledgeBaseView } from "../src/components/ProjectKnowledgeBaseView";
import { api, type DispatchOverview, type ProjectTaskReportsResponse, type TaskReportRecord } from "../src/lib/api";
import type { Project, Skill } from "@gamestudio/protocol";
import { MobileAppHeader } from "../src/components/MobileAppHeader";
import { MobileNavDrawer } from "../src/components/MobileNavDrawer";
import { QuickTriageView } from "../src/components/QuickTriageView";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ProjectTaskReportsView } from "../src/components/ProjectTaskReportsView";
import { ProjectTaskKanbanBoard } from "../src/components/ProjectTaskKanbanBoard";
import { ProjectCapabilitiesView } from "../src/components/ProjectCapabilitiesView";
import { StudioSettingsView } from "../src/components/StudioSettingsView";
import { ProjectPreviewView } from "../src/components/ProjectPreviewView";
import { ensureBuiltinRightDockPanesRegistered, RightDockHost } from "../src/components/right-dock";
import { ProjectWorkerLiveSessionView } from "../src/components/ProjectWorkerLiveSessionView";

const currentStudioStateRef: { current: Record<string, unknown> } = { current: {} };

vi.mock("../src/lib/store", () => ({
  useStudio: () => currentStudioStateRef.current,
  useOptionalStudio: () => currentStudioStateRef.current,
  DEFAULT_LEFT_SIDEBAR_WIDTH: 252,
  DEFAULT_RIGHT_PANEL_WIDTH: 420,
  MIN_LEFT_SIDEBAR_WIDTH: 200,
  MAX_LEFT_SIDEBAR_WIDTH: 420,
  MIN_RIGHT_PANEL_WIDTH: 340,
  MAX_RIGHT_PANEL_WIDTH: 680,
  MIN_COL4_WIN_FRAMELESS_WIDTH: 340,
  clampRightPanelWidth: (w: number) => Math.max(340, Math.min(680, w)),
}));

describe("[mobile-sync-fixes]", () => {
  beforeEach(() => {
    currentStudioStateRef.current = mockStudioState;
  });

  const mockStudioState = {
    selectedKnowledgePath: null,
    setSelectedKnowledgePath: vi.fn(),
    setProjectKnowledgeCount: vi.fn(),
    openExecutionDrawer: vi.fn(),
    dispatchVersionByProject: {},
  };

  describe("Mobile UI sync gap fixes (Wiki mobile pane & DecisionCard mobile input)", () => {
    const originalWidth = window.innerWidth;

    beforeEach(() => {
      Object.defineProperty(window, "innerWidth", {
        configurable: true,
        writable: true,
        value: 390,
      });
    });

    afterEach(() => {
      Object.defineProperty(window, "innerWidth", {
        configurable: true,
        writable: true,
        value: originalWidth,
      });
      vi.restoreAllMocks();
    });

    it("uses full-height mobile list/reader pane switching in Wiki without trapping sidebar in max-h-[44dvh]", async () => {
      vi.spyOn(api, "getProjectKnowledge").mockResolvedValue({
        workspaceRoot: "/tmp/proj",
        counts: { all: 1, design: 1, tech: 0, art: 0, qa: 0, general: 0 },
        items: [
          {
            path: "docs/design/plan.md",
            name: "plan.md",
            title: "移动端产品方案",
            category: "design",
            kind: "markdown",
            docStatus: "canonical",
            sourceGroup: "docs",
            sizeBytes: 120,
            updatedAt: 1_765_200_000_000,
            excerpt: "方案正文",
          },
        ],
      });
      vi.spyOn(api, "getProjectKnowledgeFile").mockResolvedValue({
        item: {
          path: "docs/design/plan.md",
          name: "plan.md",
          title: "移动端产品方案",
          category: "design",
          kind: "markdown",
          docStatus: "canonical",
          sourceGroup: "docs",
          sizeBytes: 120,
          updatedAt: 1_765_200_000_000,
          excerpt: "方案正文",
        },
        content: "# 移动端产品方案\n\n正文内容",
      });

      const u = userEvent.setup();
      render(<ProjectKnowledgeBaseView projectId="proj-m" projectName="DemoMobile" />);

      const root = await screen.findByTestId("project-knowledge-base-view");
      expect(root).toHaveAttribute("data-mobile-pane", "list");

      const aside = root.querySelector("aside");
      expect(aside).toBeTruthy();
      expect(aside!.className).not.toContain("max-h-[44dvh]");
      expect(aside!.className).not.toContain("max-h-[42dvh]");
      // Full-height mobile list pane stays isolated below lg breakpoint
      expect(aside!.className).toContain("lg:hidden");

      // Clicking a doc switches mobile pane to reader
      const docBtn = await screen.findByTestId("kb-doc-item");
      await u.click(docBtn);
      await waitFor(() => {
        expect(root).toHaveAttribute("data-mobile-pane", "reader");
      });

      // Clicking mobile back-to-list button returns to full-height list pane
      const backBtn = screen.getByTestId("wiki-mobile-back-to-list");
      expect(backBtn.className).toContain("lg:hidden");
      await u.click(backBtn);
      expect(root).toHaveAttribute("data-mobile-pane", "list");
    });

    it("uses >=16px (text-base) font size on mobile for DecisionCardReplyControls input while preserving sm:text-xs on desktop", () => {
      render(
        <DecisionCardReplyControls
          cardId="card-mobile"
          options={[]}
          value=""
          onChange={() => {}}
          onSubmit={() => {}}
        />,
      );
      const input = screen.getByTestId("decision-input-card-mobile");
      expect(input.className).toContain("text-base");
      expect(input.className).toMatch(/sm:text-(?:xs|\[12px\])/);
    });
  });
});

describe("[mobile-ux-optimization]", () => {
  beforeEach(() => {
    currentStudioStateRef.current = mockStudioState;
  });

  const mockStudioState: Record<string, unknown> = {};

  function makeProject(overrides: Partial<Project> = {}): Project {
    const now = 1_765_000_000_000;
    return makeSharedProject({
      slug: "frost-td",
      description: "塔防策略游戏",
      defaultWorkspaceMode: "shared_locked",
      createdAt: now,
      updatedAt: now,
      ...overrides,
    });
  }

  function resetStudioMock(overrides: Record<string, unknown> = {}) {
    for (const k of Object.keys(mockStudioState)) {
      delete mockStudioState[k];
    }
    const now = 1_765_000_000_000;
    const project = makeProject();
    const overview: DispatchOverview = {
      projects: [
        {
          projectId: project.id,
          projectName: project.name,
          slug: project.slug,
          engineType: project.engineType,
          status: "working",
          activeWorkersCount: 1,
          runningCount: 1,
          totalJobsCount: 2,
          doneJobsCount: 1,
          pendingDecisionCount: 1,
          activeGoal: "平衡调优",
          latestDigest: "执行中",
          repoPath: "/repo/frost-td",
          dispatcherAgent: "claude",
          dispatcherModel: "claude-sonnet-4-6",
          updatedAt: now,
        },
      ],
      pendingDecisions: [
        {
          projectId: project.id,
          projectName: project.name,
          scope: "project",
          messageId: "dec-1",
          title: "第 6 波精英怪抗性是否锁定 35%？",
          question: "无头 500 局仿真通过率 94%，心流曲线稳定",
          options: [
            { id: "lock", label: "批准锁定" },
            { id: "tune", label: "退回微调" },
          ],
          createdAt: now - 120_000,
        },
      ],
      pendingEvolutionCount: 0,
      pendingEvolutions: [],
      globalThread: {
        status: "idle",
        activeGoal: "",
        latestDigest: "",
        pendingDecisionCount: 0,
        updatedAt: now,
      },
    };

    Object.assign(
      mockStudioState,
      {
        projects: [project],
        globalBoardVersion: 0,
        dispatchOverview: overview,
        inbox: { blockers: [], gates: [] },
        openProjectChat: vi.fn(),
        openExecutionDrawer: vi.fn(),
        openTaskReport: vi.fn(),
        openGlobalChatWithProjects: vi.fn(),
        setActiveTab: vi.fn(),
        isProjectOutcomeUnread: () => false,
        markProjectOutcomeSeen: vi.fn(),
        reportCompletedJobsSnapshot: vi.fn(),
        isCompletedJobUnread: () => false,
        markCompletedJobSeen: vi.fn(),
        markDecisionResolved: vi.fn(),
        refreshRuntimeAndDispatch: vi.fn().mockResolvedValue(undefined),
      },
      overrides,
    );
  }

  describe("3. MobileAppHeader & MobileNavDrawer Ergonomics", () => {
    afterEach(() => {
      cleanup();
    });

    it("shows home back affordance only on global subviews and renders connection dot only when disconnected/reconnecting", async () => {
      const user = userEvent.setup();
      const onReturnGlobalHome = vi.fn();

      const baseProps = {
        projectViewMode: "chat" as const,
        settingsSection: "general" as const,
        projectName: "FrostTD",
        connectionChannel: "lan_direct" as const,
        triageCount: 0,
        activeWorkersCount: 0,
        mobileDrawerOpen: false,
        onOpenDrawer: vi.fn(),
        executionDrawerOpen: false,
        onToggleExecutionDrawer: vi.fn(),
        subscriptionUsage: null,
        subscriptionUsageLoading: false,
        subscriptionUsageError: null,
        mobileQuotaPopoverOpen: false,
        onMobileQuotaOpenChange: vi.fn(),
        onRefreshSubscriptionUsage: vi.fn(),
        onOpenSettings: vi.fn(),
        displayName: "制作人",
        displayInitial: "制",
        username: "admin",
        roleLabel: "管理员",
        mustChangePassword: false,
        loadingData: false,
        topAccountMenuOpen: false,
        onTopAccountMenuOpenChange: vi.fn(),
        onOpenAccountModal: vi.fn(),
        onRefreshAll: vi.fn(),
        onLogout: vi.fn(),
        onReturnGlobalHome,
      };

      const onNavigateBack = vi.fn();
      const { rerender } = render(
        <MobileAppHeader
          {...baseProps}
          activeTab="global_home"
          wsStatus="connected"
        />,
      );
      expect(screen.queryByTestId("mobile-header-back")).toBeNull();
      expect(screen.queryByTestId("mobile-header-connection-dot")).toBeNull();

      rerender(
        <MobileAppHeader
          {...baseProps}
          activeTab="global_chat"
          wsStatus="connecting"
        />,
      );
      const backBtn = screen.getByTestId("mobile-header-back");
      expect(backBtn).toBeInTheDocument();
      expect(screen.getByTestId("mobile-header-connection-dot")).toBeInTheDocument();

      await user.click(backBtn);
      expect(onReturnGlobalHome).toHaveBeenCalledTimes(1);

      rerender(
        <MobileAppHeader
          {...baseProps}
          activeTab="settings"
          wsStatus="connected"
          canGoBack={true}
          backLabel="StarRunner · 总控对话"
          onNavigateBack={onNavigateBack}
        />,
      );
      const smartBackBtn = screen.getByTestId("mobile-header-back");
      expect(smartBackBtn).toHaveAttribute(
        "aria-label",
        "返回 StarRunner · 总控对话",
      );
      await user.click(smartBackBtn);
      expect(onNavigateBack).toHaveBeenCalledTimes(1);

      rerender(
        <MobileAppHeader
          {...baseProps}
          activeTab="chat"
          wsStatus="disconnected"
        />,
      );
      expect(screen.queryByTestId("mobile-header-back")).toBeNull();
      expect(screen.getByTestId("mobile-header-connection-dot")).toBeInTheDocument();
    });

    it("renders globalRunningCount and compact project counter without '进行' suffix and with 32px touch toggle", () => {
      const project = makeProject({ id: "p1", name: "FrostTD", slug: "frost-td" });
      const overviewMap = new Map([
        [
          "p1",
          {
            projectId: "p1",
            projectName: "FrostTD",
            slug: "frost-td",
            engineType: "unity" as const,
            status: "working" as const,
            activeWorkersCount: 2,
            runningCount: 2,
            totalJobsCount: 3,
            doneJobsCount: 1,
            pendingDecisionCount: 0,
            activeGoal: "",
            latestDigest: "",
            repoPath: null,
            dispatcherAgent: "claude",
            dispatcherModel: "claude-sonnet-4-6",
            updatedAt: Date.now(),
          },
        ],
      ]);

      render(
        <MobileNavDrawer
          open
          onClose={vi.fn()}
          activeTab="global_home"
          projectViewMode="chat"
          effectiveProjectId="p1"
          projects={[project]}
          overviewByProjectId={overviewMap}
          dagByProject={{}}
          knowledgeCountByProject={{}}
          triageCount={0}
          globalRunningCount={3}
          connectionLabel="在线"
          canManageProjects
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
      expect(within(drawer).getByTestId("drawer-global-home")).toHaveTextContent("3");

      const projRow = within(drawer).getByTestId("drawer-project-frost-td");
      expect(projRow).toHaveTextContent("2");
      expect(projRow).not.toHaveTextContent("2 进行");
    });
  });

  describe("4. QuickTriageView Mobile Ergonomics", () => {
    beforeEach(() => {
      resetStudioMock();
    });

    afterEach(() => {
      cleanup();
      vi.restoreAllMocks();
    });

    it("moves verbose explainer copy into interactive '?' help tip for mobile & desktop in QuickTriageView", async () => {
      const user = userEvent.setup();
      render(<QuickTriageView />);
      const view = screen.getByTestId("quick-triage-view");
      expect(within(view).queryByText(/汇总所有项目的关键分歧决策与系统自进化提案/)).toBeNull();

      const triageHelpBtn = within(view).getByTestId("triage-help-tip");
      await user.click(triageHelpBtn);
      expect(
        await screen.findByText(/汇总所有项目的关键分歧决策与系统自进化提案/),
      ).toBeInTheDocument();
      await user.click(triageHelpBtn);
      expect(screen.queryByText(/汇总所有项目的关键分歧决策与系统自进化提案/)).toBeNull();
    });
  });
});

describe("[mobile-pages-layout-redesign]", () => {
  beforeEach(() => {
    currentStudioStateRef.current = mockStudioState;
  });

  const mockStudioState: Record<string, unknown> = {};

  const WEB_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

  function makeProject(overrides: Partial<Project> = {}): Project {
    const now = 1_765_500_000_000;
    return makeSharedProject({
      name: "星穹战记",
      slug: "star-chronicle",
      description: "Web 战术原型",
      engineType: "web",
      priority: 80,
      createdAt: now,
      updatedAt: now,
      ...overrides,
    });
  }

  function makeReportRecord(overrides: Partial<TaskReportRecord> = {}): TaskReportRecord {
    const now = 1_765_500_000_000;
    return {
      taskId: overrides.taskId ?? "tkt-mob-1",
      projectId: overrides.projectId ?? "proj-1",
      title: overrides.title ?? "移动端报告页面布局系统重构与信息密度优化",
      roleLabel: overrides.roleLabel ?? "移动端布局体验工程师",
      status: overrides.status ?? "done",
      source: overrides.source ?? "structured",
      reportType: overrides.reportType ?? "ui_ux_craft",
      agentId: overrides.agentId ?? "antigravity",
      modelId: overrides.modelId ?? "gemini-pro",
      modelTier: overrides.modelTier ?? "t2",
      attemptNo: overrides.attemptNo ?? 1,
      branchName: overrides.branchName ?? "gs/ticket/tkt-mob-1",
      mergeCommitSha: overrides.mergeCommitSha ?? "a1b2c3d4",
      durationMs: overrides.durationMs ?? 42_000,
      executiveSummary: "移动端已消除重复标题和多余留白，核心结论置顶。",
      decisions: [
        {
          title: "移动端顶部操作收口进溢出菜单",
          owner: "worker",
          decision: "仅保留返回与批注主按钮，其余操作收敛到更多菜单",
          rationale: "390px 屏下避免标题上方堆叠按钮群",
          alternatives: ["保留 5 枚按钮换行平铺"],
        },
      ],
      technicalChoices: [
        {
          topic: "响应式标题重排",
          chosen: "Flex order 响应式重排",
          rationale: "保持单 DOM 节点，零测试冲突且桌面序不变",
          alternatives: ["复制两套标题 DOM"],
          tradeoffs: "依赖父容器 flex-col",
        },
      ],
      architecture: {
        overview: "单 DOM + 响应式断点分层架构",
        modules: [],
        dataFlow: "列表 -> 阅读器 -> 溢出菜单",
        boundaries: [],
      },
      implementation: {
        approach: "Tailwind 响应式断点与溢出菜单组件",
        steps: ["隐藏重复标题", "重排阅读态头部"],
        changedFiles: ["apps/web/src/components/ProjectTaskReportsView.tsx"],
      },
      outcome: {
        achieved: "手机端首屏即见完整报告标题与正文",
        metrics: ["0px overflow"],
        verification: "vitest & playwright",
        risksOrFollowups: [],
      },
      gateReport: null,
      processArtifacts: [],
      wikiDocsUpdated: [],
      completeness: { score: 5, total: 5, missingSections: [] },
      reportMdPath: ".gamestudio/task-reports/tkt-mob-1.md",
      markdownContent: "# 移动端报告页面布局系统重构\n\n正文完成。",
      createdAt: now - 60_000,
      updatedAt: now,
      finishedAt: now,
    };
  }

  function makeSampleSkill(overrides: Partial<Skill> = {}): Skill {
    const now = 1_765_500_000_000;
    return {
      id: overrides.id ?? "skill-mobile-ui",
      slug: overrides.slug ?? "gs-mobile-ui-skill",
      scope: overrides.scope ?? "project",
      projectId: overrides.projectId ?? "proj-1",
      name: overrides.name ?? "移动端交互规范能力包",
      description: "统一移动端单行导航与防缩放交互检查。",
      version: 1,
      contentMd: "# 移动端交互规范\n\n核心内容。",
      bundlePath: null,
      contentHash: "hash-1",
      requiredTools: [],
      requiredLocks: [],
      category: overrides.category ?? "art",
      preferredAgentId: null,
      checklist: ["检查水平溢出"],
      expectedOutputs: ["验收报告"],
      sourceKind: "builtin",
      sourcePath: null,
      tags: ["mobile"],
      engines: ["web"],
      taskTypes: ["frontend_ui"],
      genres: [],
      license: "MIT",
      upstream: "GameStudio",
      status: "active",
      toolScripts: [],
      externalTools: [],
      createdAt: now,
      updatedAt: now,
    };
  }

  function resetStudioMock(overrides: Record<string, unknown> = {}) {
    for (const k of Object.keys(mockStudioState)) {
      delete mockStudioState[k];
    }
    const now = 1_765_500_000_000;
    const project = makeProject();
    const overview: DispatchOverview = {
      projects: [
        {
          projectId: project.id,
          projectName: project.name,
          slug: project.slug,
          engineType: project.engineType,
          status: "idle",
          activeWorkersCount: 0,
          runningCount: 0,
          totalJobsCount: 1,
          doneJobsCount: 1,
          pendingDecisionCount: 0,
          activeGoal: "移动端体验打磨",
          latestDigest: "就绪",
          repoPath: "/repo/star-chronicle",
          dispatcherAgent: "opencode2",
          dispatcherModel: "gemini",
          updatedAt: now,
        },
      ],
      pendingDecisions: [],
      pendingEvolutionCount: 0,
      pendingEvolutions: [],
      globalThread: {
        status: "idle",
        activeGoal: "",
        latestDigest: "",
        pendingDecisionCount: 0,
        updatedAt: now,
      },
    };

    Object.assign(
      mockStudioState,
      {
        user: {
          id: "u-admin",
          username: "admin",
          displayName: "制作人",
          role: "admin",
          isActive: true,
          mustChangePassword: false,
          allProjects: true,
          permissions: ["view", "discuss", "task_manage", "capability_manage", "project_manage", "governance_manage"],
          projectAccess: [],
          createdAt: now,
        },
        theme: "dark",
        toggleTheme: vi.fn(),
        palette: "neutral",
        setPalette: vi.fn(),
        resetPalette: vi.fn(),
        notificationsEnabled: false,
        setNotificationsEnabled: vi.fn(),
        sendShortcut: "enter",
        setSendShortcut: vi.fn(),
        rightPanelWidth: 420,
        effectiveRightPanelWidth: 420,
        rightPanelMaxAllowed: 680,
        setRightPanelWidth: vi.fn(),
        resetRightPanelWidth: vi.fn(),
        leftSidebarWidth: 252,
        setLeftSidebarWidth: vi.fn(),
        resetLeftSidebarWidth: vi.fn(),
        runtimeStatus: null,
        studioSettings: null,
        setStudioSettingsSnapshot: vi.fn(),
        studioPlugins: [],
        refreshStudioPlugins: vi.fn().mockResolvedValue(undefined),
        setStudioPluginsSnapshot: vi.fn(),
        subscriptionUsage: null,
        setSubscriptionUsageSnapshot: vi.fn(),
        settingsSection: "general",
        setSettingsSection: vi.fn(),
        settingsAnchorId: null,
        clearSettingsAnchorId: vi.fn(),
        can: () => true,
        loadingData: false,
        refreshAll: vi.fn().mockResolvedValue(undefined),
        refreshRuntimeAndDispatch: vi.fn().mockResolvedValue(undefined),
        setAccountModalOpen: vi.fn(),
        logout: vi.fn().mockResolvedValue(undefined),
        connectionChannel: "local",
        connectionSwitching: false,
        switchConnectionChannel: vi.fn(),
        lanDiscoveryStatus: null,
        refreshLanDiscoveryStatus: vi.fn().mockResolvedValue(undefined),
        approveLanPairing: vi.fn(),
        rejectLanPairing: vi.fn(),
        revokePairedDevice: vi.fn(),
        projects: [project],
        selectedProjectId: project.id,
        skills: [makeSampleSkill()],
        refreshCatalog: vi.fn().mockResolvedValue(undefined),
        setActiveTab: vi.fn(),
        activeTab: "chat",
        setActiveCapabilityRun: vi.fn(),
        selectedCapabilityId: null,
        setSelectedCapabilityId: vi.fn(),
        capabilitiesMobilePane: "list",
        setCapabilitiesMobilePane: vi.fn(),
        selectedKnowledgePath: null,
        setSelectedKnowledgePath: vi.fn(),
        knowledgeMobilePane: "list",
        setKnowledgeMobilePane: vi.fn(),
        knowledgeNavNonce: 0,
        setProjectKnowledgeCount: vi.fn(),
        selectedTaskReportId: null,
        setSelectedTaskReportId: vi.fn(),
        reportsMobilePane: "list",
        setReportsMobilePane: vi.fn(),
        reportsNavNonce: 0,
        enterMobileSubPane: undefined,
        exitMobileSubPane: undefined,
        openKnowledgeDoc: vi.fn(),
        openExecutionDrawer: vi.fn(),
        closeExecutionDrawer: vi.fn(),
        executionDrawerOpen: false,
        executionDrawerTab: "report",
        executionDrawerScope: "project",
        selectedExecutionJobId: null,
        selectedExecutionCapsuleId: null,
        selectedExecutionProjectId: null,
        selectedExecutionDiffFilePath: null,
        openReportFileDiff: vi.fn(),
        clearReportFileDiff: vi.fn(),
        openWorkerLiveSession: vi.fn(),
        closeWorkerLiveSession: vi.fn(),
        workerSessionReturnView: "board",
        setActiveWorkerSessionHeader: vi.fn(),
        subscribeWorkerStream: () => () => undefined,
        liveWorkerActivityByTicketId: {},
        activeCapabilityRun: null,
        dagByProject: {},
        bumpProjectDispatchVersion: vi.fn(),
        openTaskReport: vi.fn(),
        openProjectView: vi.fn(),
        openProjectChat: vi.fn(),
        openGlobalChatWithProjects: vi.fn(),
        openCreateProjectModal: vi.fn(),
        dispatchVersionByProject: {},
        globalBoardVersion: 0,
        dispatchOverview: overview,
        inbox: { blockers: [], gates: [] },
        reportProjectSubviewSignals: vi.fn(),
        reportCompletedJobsSnapshot: vi.fn(),
        isProjectOutcomeUnread: () => false,
        markProjectOutcomeSeen: vi.fn(),
        isCompletedJobUnread: () => false,
        markCompletedJobSeen: vi.fn(),
        markDecisionResolved: vi.fn(),
      },
      overrides,
    );
  }

  describe("Mobile Pages Layout Redesign TDD Guards", () => {
    const originalWidth = window.innerWidth;

    beforeEach(() => {
      Object.defineProperty(window, "innerWidth", {
        configurable: true,
        writable: true,
        value: 390,
      });
      resetStudioMock();
      window.localStorage.clear();
    });

    afterEach(() => {
      Object.defineProperty(window, "innerWidth", {
        configurable: true,
        writable: true,
        value: originalWidth,
      });
      cleanup();
      vi.restoreAllMocks();
    });

    it("1. ProjectTaskReportsView: eliminates stacked title/badges/desktop buttons on mobile, frees pr-0 on reader, and folds secondary filters & meta", async () => {
      const user = userEvent.setup();
      const rep = makeReportRecord();
      const payload: ProjectTaskReportsResponse = {
        summary: {
          totalTasks: 1,
          completedTasks: 1,
          runningTasks: 0,
          attentionTasks: 0,
          structuredReportsCount: 1,
          synthesizedReportsCount: 0,
          coveragePercent: 100,
          totalDecisionsCount: 1,
          totalTechChoicesCount: 1,
          totalProcessArtifactsCount: 0,
          recentDecisions: [],
          recentTechChoices: [],
          architectureHighlights: [],
          reportTypeCounts: { ui_ux_craft: 1 },
        },
        reports: [rep],
        unlinkedProcessArtifacts: [],
      };
      vi.spyOn(api, "listProjectTaskReports").mockResolvedValue(payload);
      vi.spyOn(api, "getTaskReportDiffFiles").mockResolvedValue({
        taskId: rep.taskId,
        projectId: "proj-1",
        sourceKind: "no_git_context",
        baseRef: null,
        headRef: null,
        branchName: rep.branchName,
        mergeCommitSha: rep.mergeCommitSha,
        unavailableReason: null,
        totals: { files: 0, additions: 0, deletions: 0 },
        files: [],
      });

      const { rerender } = render(<ProjectTaskReportsView projectId="proj-1" projectName="星穹战记" />);
      const root = await screen.findByTestId("project-task-reports-view");
      const aside = root.querySelector("aside")!;
      const desktopHeader = root.querySelector('[data-testid="reports-page-header"]')!;
      expect(desktopHeader.className).toContain("hidden");
      expect(desktopHeader.className).toContain("lg:flex");

      // IssueStudio v3 replaces stacked filter rails with a single pure-text filter trigger popover
      const filterTrigger = within(aside).getByTestId("reports-filter-trigger");
      expect(filterTrigger).toBeInTheDocument();
      expect(within(aside).getByTestId("reports-sort-toggle")).toBeInTheDocument();
      await user.click(filterTrigger);
      expect(await screen.findByTestId("reports-filter-popover")).toBeInTheDocument();
      await user.keyboard("{Escape}");

      // Rollup header & type chip rail
      const rollupView = screen.getByTestId("task-reports-rollup-view");
      const chip = within(rollupView).queryByTestId("reports-type-chip-ui_ux_craft");
      if (chip?.parentElement) {
        expect(chip.parentElement.className).toContain("overflow-x-auto");
      }

      // Select task report -> reader pane
      await user.click(await within(aside).findByTestId("task-report-item"));
      const detailArticle = await screen.findByTestId("task-report-detail-view");
      expect(detailArticle.className).toContain("gs-report-annotation-scope");
      expect(detailArticle.className).not.toContain("pr-9");
      expect(detailArticle.className).not.toContain("lg:pr-10");

      // Title sits above metadata dot-line in crisp editorial H1 order
      const h1 = within(detailArticle).getByRole("heading", { level: 1, name: rep.title });
      const typeBadge = within(detailArticle).getByTestId("task-report-type-badge");
      expect(
        Boolean(h1.compareDocumentPosition(typeBadge) & Node.DOCUMENT_POSITION_FOLLOWING),
      ).toBe(true);

      // Desktop header more menu hides secondary actions behind ⋯; mobile toolbar stays clean
      const reportsHeader = root.querySelector('[data-testid="reports-page-header"]')!;
      expect(reportsHeader.className).toContain("hidden");
      expect(reportsHeader.className).toContain("lg:flex");
      await user.click(screen.getByTestId("reports-header-more-btn"));
      expect(await screen.findByTestId("task-report-open-worker-dock")).toBeInTheDocument();
      await user.keyboard("{Escape}");

      // Switch mobile pane to reader (matching real store transition) -> single 44px mobile-top-bar renders cleanly
      mockStudioState.reportsMobilePane = "reader";
      rerender(<ProjectTaskReportsView projectId="proj-1" projectName="星穹战记" />);
      const mobileBar = screen.getByTestId("mobile-top-bar");
      expect(mobileBar.className).toContain("gs-v3-mobile-report-bar");
      expect(within(mobileBar).getByTestId("reports-mobile-back-to-list")).toBeInTheDocument();
      expect(within(mobileBar).getByTestId("reports-mobile-annotations-btn")).toBeInTheDocument();
      const moreBtn = within(mobileBar).getByTestId("reports-mobile-more-actions");
      await user.click(moreBtn);
      const menu = screen.getByRole("menu");
      expect(menu.getAttribute("data-motion-state")).toBe("entered");
      expect(menu.parentElement).toBe(document.body);
      expect(within(menu).getByText("编辑/补充")).toBeInTheDocument();
      expect(within(menu).getByText("复制 Markdown")).toBeInTheDocument();
      expect(within(menu).queryByText("右侧栏对比")).toBeNull();

      // Technical metadata collapsed by default on mobile and toggleable
      const metaToggle = within(detailArticle).getByTestId("report-mobile-meta-toggle");
      expect(metaToggle).toHaveAttribute("aria-expanded", "false");
      await user.click(metaToggle);
      expect(metaToggle).toHaveAttribute("aria-expanded", "true");
      expect(within(detailArticle).getByText(rep.taskId)).toBeInTheDocument();
    });

    it("2. ProjectKnowledgeBaseView: uses horizontal pill rail on mobile, hides duplicate header, and removes reader dead-space", async () => {
      const user = userEvent.setup();
      resetStudioMock({
        knowledgeMobilePane: undefined,
        setKnowledgeMobilePane: undefined,
      });
      vi.spyOn(api, "getProjectKnowledge").mockResolvedValue({
        workspaceRoot: "/repo/star-chronicle",
        counts: { all: 1, design: 1, tech: 0, art: 0, qa: 0, general: 0 },
        items: [
          {
            path: "docs/design/core.md",
            name: "core.md",
            title: "核心玩法策划案",
            category: "design",
            kind: "markdown",
            docStatus: "canonical",
            sourceGroup: "docs",
            sizeBytes: 512,
            updatedAt: 1_765_500_000_000,
            excerpt: "策划正文",
          },
        ],
      });
      vi.spyOn(api, "getProjectKnowledgeFile").mockResolvedValue({
        item: {
          path: "docs/design/core.md",
          name: "core.md",
          title: "核心玩法策划案",
          category: "design",
          kind: "markdown",
          docStatus: "canonical",
          sourceGroup: "docs",
          sizeBytes: 512,
          updatedAt: 1_765_500_000_000,
          excerpt: "策划正文",
        },
        content: "# 核心玩法策划案\n\n正文内容",
      });

      render(<ProjectKnowledgeBaseView projectId="proj-1" projectName="星穹战记" />);
      const root = await screen.findByTestId("project-knowledge-base-view");
      const aside = root.querySelector("aside")!;
      const desktopHeader = root.querySelector('[data-testid="wiki-page-header"]')!;
      expect(desktopHeader.className).toContain("hidden");
      expect(desktopHeader.className).toContain("lg:flex");

      // Single search input on mobile; duplicate bucket filter dropdown removed
      expect(within(aside).getByTestId("kb-search-input").className).toContain("text-base");
      expect(within(aside).queryByTestId("wiki-filters-toggle")).toBeNull();

      await user.click(await within(aside).findByTestId("kb-doc-item"));
      const mainEl = root.querySelector("main")!;
      const article = mainEl.querySelector("article")!;
      expect(article.className).toContain("pr-0");
      expect(article.className).toContain("gs-report-annotation-scope");
      expect(article.className).toContain("max-w-[760px]");
      expect(article.className).not.toContain("pr-9");

      const h2 = within(article).getByRole("heading", { level: 2, name: "核心玩法策划案" });
      expect(h2).toBeInTheDocument();

      expect(screen.getByTestId("wiki-mobile-back-to-list")).toBeInTheDocument();
      expect(screen.getByTestId("wiki-mobile-more-actions")).toBeInTheDocument();
    });

    it("3. ProjectTaskKanbanBoard: folds secondary toolbar on mobile and hides empty lanes under mobile 'all' filter", async () => {
      const user = userEvent.setup();
      render(
        <ProjectTaskKanbanBoard
          projectName="星穹战记"
          jobs={[
            {
              id: "job-run-1",
              projectId: "proj-1",
              dispatchMessageId: "m1",
              orcaRunId: null,
              orcaDispatchId: null,
              taskTitle: "优化移动端卡片间距",
              roleLabel: "前端",
              agentId: "antigravity",
              modelId: "gemini",
              modelTier: "t2",
              worktreeMode: "isolated_worktree",
              skillIds: [],
              dependsOnJobIds: [],
              specMd: "",
              attemptNo: 1,
              maxAutoHealRounds: 2,
              status: "running",
              lastError: null,
              resultSummary: null,
              previewUrl: null,
              startedAt: 1_765_500_000_000,
              createdAt: 1_765_500_000_000,
              updatedAt: 1_765_500_000_000,
              finishedAt: null,
            },
          ]}
          dagTasks={[]}
          archivedJobsCount={2}
          threadStatus="working"
          loading={false}
          autoRefresh={true}
          onToggleAutoRefresh={vi.fn()}
          refreshIntervalSec={10}
          lastUpdatedAt={1_765_500_000_000}
          onRefreshNow={vi.fn()}
          onSelectJob={vi.fn()}
          onBatchCleanup={vi.fn()}
          onLoadArchivedItems={vi.fn().mockResolvedValue({ jobs: [], dagTasks: [] })}
          onBackToChat={vi.fn()}
        />,
      );

      const board = screen.getByTestId("project-task-kanban-board");
      const h1 = within(board).getByRole("heading", { level: 1, name: "任务看板" });
      expect(h1.className).toContain("hidden");
      expect(h1.className).toContain("lg:inline");

      const searchInput = within(board).getByTestId("kanban-search-input");
      const secondaryToolbar = searchInput.closest("div.border-t")!;
      expect(secondaryToolbar.className).toContain("hidden");
      expect(secondaryToolbar.className).toContain("md:flex");

      await user.click(within(board).getByTestId("kanban-mobile-search-toggle"));
      expect(secondaryToolbar.className).not.toContain("hidden");

      expect(within(board).getByTestId("kanban-mobile-more-actions")).toBeInTheDocument();

      // Empty active lanes hidden on mobile when totalCount > 0 and lane filter is 'all'; zero-done column is omitted entirely
      expect(within(board).getByTestId("kanban-column-executing").className).not.toContain("hidden md:flex");
      expect(within(board).getByTestId("kanban-column-backlog").className).toContain("hidden md:flex");
      expect(within(board).getByTestId("kanban-column-reviewing").className).toContain("hidden md:flex");
      expect(within(board).queryByTestId("kanban-column-completed")).toBeNull();
    });

    it("4. ProjectCapabilitiesView: hides list header when entering reader pane, prevents input zoom, and moves detail actions to overflow menu", async () => {
      const user = userEvent.setup();
      resetStudioMock({ setCapabilitiesMobilePane: undefined });
      vi.spyOn(api, "listSkillsReadiness").mockResolvedValue({ items: [] });

      const { rerender } = render(
        <ProjectCapabilitiesView
          projectId="proj-1"
          projectName="星穹战记"
          viewMode="project"
        />,
      );

      const root = screen.getByTestId("project-capabilities-view");
      const header = root.querySelector(".gs-wiki-header")!;
      expect(header.className).not.toContain("hidden lg:block");

      const searchInput = within(root).getByTestId("capabilities-search-input");
      expect(searchInput.className).toContain("text-base");

      await user.click(within(root).getByTestId("capabilities-filter-trigger"));
      expect(await screen.findByTestId("cap-category-filter-all")).toBeInTheDocument();
      await user.click(within(root).getByTestId("capabilities-filter-trigger"));

      expect(within(root).getByTestId("capabilities-mobile-list-more-actions")).toBeInTheDocument();

      // Simulate entering reader pane via click
      await user.click(await within(root).findByTestId("capability-card-gs-mobile-ui-skill"));
      await waitFor(() => {
        expect(header.className).toContain("hidden");
        expect(header.className).toContain("lg:block");
      });

      const detail = within(root).getByTestId("capability-detail-pane");
      expect(within(detail).getByTestId("capability-detail-more")).toBeInTheDocument();
      expect(within(root).getByTestId("capabilities-mobile-more-actions")).toBeInTheDocument();

      void rerender;
    });

    it("6. StudioSettingsView & index.css: preserves desktop inline sidebar and hides it on mobile with pushed single header", () => {
      const indexCss = fs.readFileSync(path.join(WEB_ROOT, "src/index.css"), "utf8");
      expect(indexCss).toMatch(
        /@media\s*\(max-width:\s*767px\)\s*\{[\s\S]*\.gs-settings-nav\s*\{[\s\S]*flex-wrap:\s*nowrap;[\s\S]*overflow-x:\s*auto;/,
      );

      const originalWidth = window.innerWidth;
      try {
        Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: 1440 });
        const { unmount } = render(<StudioSettingsView />);
        const desktopView = screen.getByTestId("studio-settings-view");
        expect(within(desktopView).getByTestId("settings-search-input").className).toContain("text-base");
        expect(within(desktopView).getByTestId("settings-section-title")).toBeInTheDocument();
        unmount();

        Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: 390 });
        render(<StudioSettingsView />);
        const mobileView = screen.getByTestId("studio-settings-view");
        expect(mobileView.querySelector(".gs-settings-sidebar")).toBeNull();
        expect(within(mobileView).getByTestId("mobile-settings-detail-header")).toBeInTheDocument();
        expect(within(mobileView).getByTestId("mobile-settings-back-btn")).toHaveTextContent("我");
      } finally {
        Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: originalWidth });
      }
    });

    it("7. ProjectPreviewView & QuickTriageView: clean mobile headers, hidden desktop viewport switcher, and non-duplicated empty state", () => {
      const project = makeProject();
      const { unmount } = render(
        <ProjectPreviewView
          project={project}
          dispatchState={null}
          loading={false}
          onRefresh={vi.fn()}
          onOpenReport={vi.fn()}
          onBackToChat={vi.fn()}
        />,
      );
      const previewRoot = screen.getByTestId("project-preview-view");
      expect(previewRoot.querySelector(".gs-wiki-header")).toBeNull();
      expect(within(previewRoot).queryByRole("heading", { level: 1 })).toBeNull();
      const toolbar = within(previewRoot).getByTestId("preview-toolbar");
      expect(toolbar).toBeInTheDocument();
      unmount();

      // QuickTriageView mounts TurnBasedInboxView with a single 48px PageHeader and empty state
      render(<QuickTriageView />);
      const triageRoot = screen.getByTestId("quick-triage-view");
      expect(within(triageRoot).getByTestId("turn-based-inbox-view")).toBeInTheDocument();
      expect(within(triageRoot).getByTestId("inbox-page-header")).toBeInTheDocument();
      expect(within(triageRoot).getByTestId("triage-empty-state")).toBeInTheDocument();
      expect(triageRoot.querySelector(".gs-card")).toBeNull();
    });

    it("8. RightDockHost & ProjectWorkerLiveSessionView: mobile sheet close button and accurate mobile detail action label", async () => {
      ensureBuiltinRightDockPanesRegistered();
      const originalInnerWidth = window.innerWidth;
      try {
        resetStudioMock({ executionDrawerOpen: true });
        Object.defineProperty(window, "innerWidth", {
          configurable: true,
          writable: true,
          value: 390,
        });
        const { unmount: unmountMobile } = render(<RightDockHost />);
        const sheet = await screen.findByTestId("mobile-hyperlink-sheet");
        expect(within(sheet).getByTestId("mobile-hyperlink-sheet-back")).toBeInTheDocument();
        expect(within(sheet).getByTestId("mobile-hyperlink-sheet-more")).toBeInTheDocument();
        expect(within(sheet).queryByTestId("mobile-hyperlink-sheet-close-all")).toBeNull();
        fireEvent.click(within(sheet).getByTestId("mobile-hyperlink-sheet-more"));
        expect(await within(sheet).findByTestId("mobile-hyperlink-more-close-all")).toBeInTheDocument();
        unmountMobile();

        Object.defineProperty(window, "innerWidth", {
          configurable: true,
          writable: true,
          value: 1360,
        });
        const { unmount: unmountDesktop } = render(<RightDockHost />);
        await screen.findByTestId("execution-inspector-drawer");
        expect(screen.queryByTestId("mobile-hyperlink-sheet")).toBeNull();
        unmountDesktop();
      } finally {
        Object.defineProperty(window, "innerWidth", {
          configurable: true,
          writable: true,
          value: originalInnerWidth,
        });
      }

      vi.spyOn(api, "getDispatchWorkerLogs").mockResolvedValue({
        job: {
          id: "job-w-1",
          projectId: "proj-1",
          dispatchMessageId: "m-1",
          orcaRunId: null,
          orcaDispatchId: null,
          taskTitle: "移动端测试任务",
          roleLabel: "前端",
          agentId: "antigravity",
          modelId: "gemini",
          modelTier: "t2",
          worktreeMode: "isolated_worktree",
          skillIds: [],
          dependsOnJobIds: [],
          specMd: "",
          attemptNo: 1,
          maxAutoHealRounds: 2,
          status: "running",
          lastError: null,
          resultSummary: null,
          previewUrl: null,
          startedAt: 1_765_500_000_000,
          createdAt: 1_765_500_000_000,
          updatedAt: 1_765_500_000_000,
          finishedAt: null,
        },
        workers: [],
        entries: [],
        messages: [],
        canSendMessage: true,
      });

      render(
        <ProjectWorkerLiveSessionView
          projectId="proj-1"
          projectName="星穹战记"
          jobId="job-w-1"
          jobs={[]}
        />,
      );
      const canvas = await screen.findByTestId("worker-live-session-canvas");
      expect(within(canvas).getByRole("button", { name: "停靠辅助面板" })).toBeInTheDocument();
    });
  });
});

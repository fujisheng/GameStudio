import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Project, Skill } from "@gamestudio/protocol";
import {
  api,
  type DispatchOverview,
  type ProjectTaskReportsResponse,
  type TaskReportRecord,
} from "../src/lib/api";

const mockStudioState: Record<string, unknown> = {};

vi.mock("../src/lib/store", () => ({
  useStudio: () => mockStudioState,
  useOptionalStudio: () => mockStudioState,
  DEFAULT_LEFT_SIDEBAR_WIDTH: 252,
  DEFAULT_RIGHT_PANEL_WIDTH: 420,
  MIN_LEFT_SIDEBAR_WIDTH: 200,
  MAX_LEFT_SIDEBAR_WIDTH: 420,
  MIN_RIGHT_PANEL_WIDTH: 340,
  MAX_RIGHT_PANEL_WIDTH: 680,
  clampRightPanelWidth: (w: number) => Math.max(340, Math.min(680, w)),
}));

import { ProjectTaskReportsView } from "../src/components/ProjectTaskReportsView";
import { ProjectKnowledgeBaseView } from "../src/components/ProjectKnowledgeBaseView";
import { ProjectTaskKanbanBoard } from "../src/components/ProjectTaskKanbanBoard";
import { ProjectCapabilitiesView } from "../src/components/ProjectCapabilitiesView";
import { StudioGlobalBoardView } from "../src/components/StudioGlobalBoardView";
import { StudioSettingsView } from "../src/components/StudioSettingsView";
import { ProjectPreviewView } from "../src/components/ProjectPreviewView";
import { QuickTriageView } from "../src/components/QuickTriageView";
import { ExecutionInspectorDrawer } from "../src/components/ExecutionInspectorDrawer";
import { ProjectWorkerLiveSessionView } from "../src/components/ProjectWorkerLiveSessionView";

const WEB_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function makeProject(overrides: Partial<Project> = {}): Project {
  const now = 1_765_500_000_000;
  return {
    id: overrides.id ?? "proj-1",
    name: overrides.name ?? "星穹战记",
    slug: overrides.slug ?? "star-chronicle",
    description: overrides.description ?? "Web 战术原型",
    engineType: overrides.engineType ?? "web",
    priority: overrides.priority ?? 80,
    status: overrides.status ?? "active",
    defaultWorkspaceMode: overrides.defaultWorkspaceMode ?? "git_worktree",
    baseBranch: overrides.baseBranch ?? "main",
    gitRemote: overrides.gitRemote ?? "origin",
    artifactRetentionDays: overrides.artifactRetentionDays ?? 30,
    settings: overrides.settings ?? {},
    createdAt: now,
    updatedAt: now,
  };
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
      proMode: false,
      setProMode: vi.fn(),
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
  beforeEach(() => {
    resetStudioMock();
    window.localStorage.clear();
  });

  afterEach(() => {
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

    render(<ProjectTaskReportsView projectId="proj-1" projectName="星穹战记" />);
    const root = await screen.findByTestId("project-task-reports-view");
    const aside = root.querySelector("aside")!;
    const desktopTitle = within(aside).getByRole("heading", { level: 1, name: "任务报告" });
    expect(desktopTitle.closest("div.justify-between")?.className).toContain("hidden");
    expect(desktopTitle.closest("div.justify-between")?.className).toContain("lg:flex");

    // Secondary filters collapsed by default on mobile and toggled by reports-mobile-filters-toggle
    const secondaryFilters = within(aside).getByTestId("reports-secondary-filters");
    expect(secondaryFilters.className).toContain("hidden");
    expect(secondaryFilters.className).toContain("lg:flex");

    const filterToggle = within(aside).getByTestId("reports-mobile-filters-toggle");
    await user.click(filterToggle);
    expect(secondaryFilters.className).not.toContain("hidden");

    // Rollup header & type chip rail
    const rollupView = screen.getByTestId("task-reports-rollup-view");
    const rollupProjectRow = within(rollupView).getByText("星穹战记").closest("div")!;
    expect(rollupProjectRow.className).toContain("hidden");
    expect(rollupProjectRow.className).toContain("lg:inline-flex");
    const chip = within(rollupView).getByTestId("reports-type-chip-ui_ux_craft");
    expect(chip.parentElement?.className).toContain("gs-mobile-pill-rail");
    expect(chip.parentElement?.className).toContain("overflow-x-auto");

    // Select task report -> reader pane
    await user.click(await within(aside).findByTestId("task-report-item"));
    const detailArticle = await screen.findByTestId("task-report-detail-view");
    expect(detailArticle.className).toContain("pr-0");
    expect(detailArticle.className).toContain("lg:pr-10");
    expect(detailArticle.className).not.toContain("pr-9");

    // Title sits above badges on both mobile and desktop in crisp 2-row header order (P2-06)
    const h2 = within(detailArticle).getByRole("heading", { level: 2, name: rep.title });
    const typeBadge = within(detailArticle).getByTestId("task-report-type-badge");
    expect(
      Boolean(h2.compareDocumentPosition(typeBadge) & Node.DOCUMENT_POSITION_FOLLOWING),
    ).toBe(true);

    // Desktop 5-button cluster hidden on mobile (including "右侧栏对比")
    const dockCompareBtn = within(detailArticle).getByRole("button", { name: "右侧栏对比" });
    expect(dockCompareBtn.parentElement?.className).toContain("hidden");
    expect(dockCompareBtn.parentElement?.className).toContain("lg:flex");

    // Mobile single-row reader toolbar has back, annotations, and overflow menu without "右侧栏对比"
    expect(screen.getByTestId("reports-mobile-back-to-list")).toBeInTheDocument();
    expect(screen.getByTestId("reports-mobile-annotations-btn")).toBeInTheDocument();
    const moreBtn = screen.getByTestId("reports-mobile-more-actions");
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
    const desktopTaskId = within(detailArticle).getByText(rep.taskId);
    expect(desktopTaskId.className).toContain("hidden");
    expect(desktopTaskId.className).toContain("lg:inline");
    await user.click(metaToggle);
    expect(metaToggle).toHaveAttribute("aria-expanded", "true");
    const expandedTaskIds = within(detailArticle).getAllByText(rep.taskId);
    expect(expandedTaskIds.some((el) => !el.className.includes("hidden"))).toBe(true);
  });

  it("2. ProjectKnowledgeBaseView: uses horizontal pill rail on mobile, hides duplicate header, and removes reader dead-space", async () => {
    const user = userEvent.setup();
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
    const desktopWikiH1 = within(aside).getByRole("heading", { level: 1, name: "Wiki" });
    expect(desktopWikiH1.closest("div.justify-between")?.className).toContain("hidden");
    expect(desktopWikiH1.closest("div.justify-between")?.className).toContain("lg:flex");

    const catTablist = within(aside).getByRole("tablist", { name: "Wiki 领域分类筛选" });
    expect(catTablist.className).toContain("gs-mobile-pill-rail");
    expect(catTablist.className).toContain("overflow-x-auto");
    expect(catTablist.className).toContain("lg:grid");

    expect(within(aside).getByTestId("wiki-mobile-filters-toggle")).toBeInTheDocument();

    await user.click(await within(aside).findByTestId("kb-doc-item"));
    const mainEl = root.querySelector("main")!;
    const article = mainEl.querySelector("article")!;
    expect(article.className).toContain("pr-0");
    expect(article.className).toContain("lg:pr-10");
    expect(article.className).not.toContain("pr-9");

    const h2 = within(article).getByRole("heading", { level: 2, name: "核心玩法策划案" });
    expect(h2.parentElement?.className).toContain("order-1");
    expect(h2.parentElement?.className).toContain("lg:order-2");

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

    // Empty lanes (planned, needs_you, waiting_blocked, done) hidden on mobile when totalCount > 0 and lane filter is 'all'
    expect(within(board).getByTestId("kanban-column-in_progress").className).not.toContain("hidden md:block");
    expect(within(board).getByTestId("kanban-column-planned").className).toContain("hidden md:block");
    expect(within(board).getByTestId("kanban-column-needs_you").className).toContain("hidden md:block");
    expect(within(board).getByTestId("kanban-column-waiting_blocked").className).toContain("hidden md:block");
    expect(within(board).getByTestId("kanban-column-done").className).toContain("hidden md:block");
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

    const allCatBtn = within(root).getByTestId("cap-category-filter-all");
    expect(allCatBtn.parentElement?.className).toContain("gs-mobile-pill-rail");
    expect(allCatBtn.parentElement?.className).toContain("overflow-x-auto");

    expect(within(root).getByTestId("capabilities-mobile-list-more-actions")).toBeInTheDocument();

    // Simulate entering reader pane via click
    await user.click(await within(root).findByTestId("capability-card-gs-mobile-ui-skill"));
    await waitFor(() => {
      expect(header.className).toContain("hidden");
      expect(header.className).toContain("lg:block");
    });

    const detail = within(root).getByTestId("capability-detail-pane");
    const desktopToggleStatus = within(detail).getByTestId("toggle-skill-status-button");
    expect(desktopToggleStatus.parentElement?.className).toContain("hidden");
    expect(desktopToggleStatus.parentElement?.className).toContain("lg:flex");
    expect(within(root).getByTestId("capabilities-mobile-more-actions")).toBeInTheDocument();

    void rerender;
  });

  it("5. StudioGlobalBoardView: hides duplicate h1, prevents duplicate mobile filter rails in kanban mode, and formats reports card cleanly", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "getGlobalDispatchBoard").mockResolvedValue({
      generatedAt: 1_765_500_000_000,
      capacity: { used: 1, max: 4, queued: 0 },
      projects: [
        {
          projectId: "proj-1",
          projectName: "星穹战记",
          slug: "star-chronicle",
          engineType: "web",
          status: "working",
          activeGoal: "优化移动布局",
          latestDigest: "执行中",
          repoPath: "/repo/star-chronicle",
          runningCount: 1,
          queuedCount: 0,
          attentionCount: 0,
          doneTodayCount: 0,
          doneCount: 0,
          totalCount: 1,
          reportCount: 1,
          updatedAt: 1_765_500_000_000,
        },
      ],
      tasks: [
        {
          id: "t-1",
          projectId: "proj-1",
          projectName: "星穹战记",
          projectSlug: "star-chronicle",
          title: "测试任务",
          roleLabel: "前端",
          status: "running",
          originScope: "project",
          agentId: "antigravity",
          modelId: "gemini",
          effectiveModelLabel: "Gemini",
          hasReport: false,
          isStale: false,
          createdAt: 1_765_500_000_000,
          updatedAt: 1_765_500_000_000,
          finishedAt: null,
        },
      ],
      recentReports: [
        {
          projectId: "proj-1",
          projectName: "星穹战记",
          projectSlug: "star-chronicle",
          taskId: "t-rep-1",
          title: "移动端布局报告",
          roleLabel: "前端工程师",
          status: "done",
          reportType: "ui_ux_craft",
          source: "structured",
          executiveSummary: "报告摘要",
          decisionsCount: 2,
          technicalChoicesCount: 1,
          completenessScore: 5,
          completenessTotal: 5,
          updatedAt: 1_765_500_000_000,
          finishedAt: 1_765_500_000_000,
        },
      ],
      totals: {
        projectCount: 1,
        activeProjectCount: 1,
        runningCount: 1,
        queuedCount: 0,
        attentionCount: 0,
        doneTodayCount: 0,
        reportCount: 1,
      },
    });

    render(<StudioGlobalBoardView />);
    const view = await screen.findByTestId("studio-global-board-view");
    const h1 = within(view).getByRole("heading", { level: 1, name: "项目总览" });
    expect(h1.className).toContain("hidden");
    expect(h1.className).toContain("lg:block");

    expect(within(view).getByTestId("global-board-search-input").className).toContain("text-base");

    // Switch to kanban -> hides redundant status rail and empty lanes
    await user.click(within(view).getByTestId("global-board-mode-kanban"));
    const statusRail = within(view).getByTestId("global-board-mobile-status-rail");
    expect(statusRail.className).toContain("hidden");
    expect(within(view).getByTestId("global-kanban-lane-done").className).toContain("hidden md:block");

    // Switch to reports -> title has its own block row separated from metadata badges
    await user.click(within(view).getByTestId("global-board-mode-reports"));
    const previewBtn = await within(view).findByTestId("global-report-preview-t-rep-1");
    const titleEl = within(previewBtn).getByText("移动端布局报告");
    expect(titleEl.tagName).toBe("DIV");
  });

  it("6. StudioSettingsView & index.css: keeps mobile category nav as a single horizontal scrollable rail and uses text-base search", () => {
    const indexCss = fs.readFileSync(path.join(WEB_ROOT, "src/index.css"), "utf8");
    expect(indexCss).toMatch(
      /@media\s*\(max-width:\s*767px\)\s*\{[\s\S]*\.gs-settings-nav\s*\{[\s\S]*flex-wrap:\s*nowrap;[\s\S]*overflow-x:\s*auto;/,
    );

    render(<StudioSettingsView />);
    const view = screen.getByTestId("studio-settings-view");
    expect(within(view).getByTestId("settings-search-input").className).toContain("text-base");
    expect(within(view).getByTestId("settings-section-title").className).toContain("hidden");
    expect(within(view).getByTestId("settings-section-title").className).toContain("lg:block");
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

  it("8. ExecutionInspectorDrawer & ProjectWorkerLiveSessionView: mobile sheet close button and accurate mobile detail action label", async () => {
    const originalInnerWidth = window.innerWidth;
    try {
      resetStudioMock({ executionDrawerOpen: true });
      Object.defineProperty(window, "innerWidth", {
        configurable: true,
        writable: true,
        value: 390,
      });
      const { unmount: unmountMobile } = render(<ExecutionInspectorDrawer />);
      const closeBtn = await screen.findByTestId("execution-drawer-mobile-close");
      expect(closeBtn.className).toContain("lg:hidden");
      unmountMobile();

      Object.defineProperty(window, "innerWidth", {
        configurable: true,
        writable: true,
        value: 1360,
      });
      const { unmount: unmountDesktop } = render(<ExecutionInspectorDrawer />);
      await screen.findByTestId("execution-inspector-drawer");
      expect(screen.queryByTestId("execution-drawer-mobile-close")).toBeNull();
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
    expect(within(canvas).queryByRole("button", { name: "停靠右侧栏" })).toBeNull();
    expect(within(canvas).getByRole("button", { name: "查看任务详情" })).toBeInTheDocument();
  });
});

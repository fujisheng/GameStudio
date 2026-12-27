import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  BotTurn,
  OrgGraphResponse,
  OrgProjectCostSummary,
  Project,
  ProjectOrgMember,
  Skill,
} from "@gamestudio/protocol";

const mockOpenRightDockPane = vi.fn();
const mockEnterProjectComm = vi.fn();
const mockOpenProjectView = vi.fn();
const mockSetActiveTab = vi.fn();
const mockBumpWorkItemsVersion = vi.fn();
const mockRefreshRuntimeAndDispatch = vi.fn(async () => undefined);
const mockRefreshAll = vi.fn(async () => undefined);

const mockProject: Project = {
  id: "p-star",
  slug: "uiv3-star-survivor",
  name: "星际幸存者",
  description: "肉鸽动作 Demo",
  engineType: "unity",
  priority: 90,
  status: "active",
  defaultWorkspaceMode: "git_worktree",
  baseBranch: "main",
  gitRemote: "origin",
  artifactRetentionDays: 30,
  settings: {},
  createdAt: Date.UTC(2026, 11, 20, 10, 0, 0),
  updatedAt: Date.UTC(2026, 11, 24, 10, 0, 0),
};

const mockSkill: Skill = {
  id: "cap-web-ui",
  slug: "gs-web-game-ui-and-anti-slop",
  scope: "studio",
  projectId: null,
  name: "Web 游戏 UI 规范",
  description: "事件驱动 HUD 与 Anti-AI-Slop 红线",
  version: 1,
  contentMd: "# Web 游戏 UI",
  bundlePath: null,
  contentHash: "h-1",
  requiredTools: [],
  requiredLocks: [],
  category: "art",
  preferredAgentId: null,
  checklist: [],
  expectedOutputs: [],
  sourceKind: "builtin",
  sourcePath: null,
  tags: ["ui"],
  engines: ["web", "unity"],
  taskTypes: ["frontend_ui"],
  genres: [],
  license: "MIT",
  upstream: "GameStudio",
  status: "active",
  toolScripts: [],
  externalTools: [],
  createdAt: 1_700_000_000_000,
  updatedAt: 1_700_000_000_000,
};

const mockStudioState: Record<string, unknown> = {};

function resetStudioState(overrides: Record<string, unknown> = {}) {
  Object.keys(mockStudioState).forEach((k) => delete mockStudioState[k]);
  Object.assign(mockStudioState, {
    user: {
      id: "u-admin",
      username: "admin",
      displayName: "制作人",
      role: "admin",
      isActive: true,
      mustChangePassword: false,
      allProjects: true,
      permissions: ["view", "discuss", "task_manage", "review_approve", "project_manage", "governance_manage", "capability_manage", "user_manage"],
      projectAccess: [],
      createdAt: 1_700_000_000_000,
      updatedAt: 1_700_000_000_000,
    },
    producerMemberId: "m-owner",
    currentMemberId: "m-owner",
    members: [],
    projects: [mockProject],
    selectedProjectId: mockProject.id,
    setSelectedProjectId: vi.fn(),
    activeTab: "triage",
    setActiveTab: mockSetActiveTab,
    openProjectView: mockOpenProjectView,
    openProjectChat: vi.fn(),
    openTaskChat: vi.fn(),
    openTaskInspector: vi.fn(),
    openKnowledgeDoc: vi.fn(),
    openTaskReport: vi.fn(),
    openReportFileDiff: vi.fn(),
    openExecutionDrawer: vi.fn(),
    openWorkerLiveSession: vi.fn(),
    setSelectedKnowledgePath: vi.fn(),
    setProjectKnowledgeCount: vi.fn(),
    setSelectedTaskReportId: vi.fn(),
    selectedKnowledgePath: null,
    selectedTaskReportId: null,
    executionDrawerOpen: false,
    selectedExecutionJobId: null,
    selectedExecutionDiffFilePath: null,
    reportProjectSubviewSignals: vi.fn(),
    reportCompletedJobsSnapshot: vi.fn(),
    isCompletedJobUnread: () => false,
    markCompletedJobSeen: vi.fn(),
    stageQuoteToProjectChat: vi.fn(),
    stageQuoteToGlobalChat: vi.fn(),
    queuedGlobalChatQuotes: [],
    consumeQueuedGlobalChatQuotes: vi.fn(() => []),
    dispatchOverview: {
      projects: [],
      pendingDecisions: [],
      pendingEvolutions: [],
      globalThread: { status: "idle", activeGoal: "", latestDigest: "", pendingDecisionCount: 0, updatedAt: 0 },
    },
    dispatchVersionByProject: {},
    inbox: { blockers: [], gates: [] },
    orgInboxVersion: 0,
    orgMembersVersionByProject: { "p-star": 0 },
    orgMessagesVersionByProject: { "p-star": 0 },
    orgTurnsVersionByProject: { "p-star": 0 },
    bumpOrgMembersVersion: vi.fn(),
    bumpWorkItemsVersion: mockBumpWorkItemsVersion,
    markDecisionResolved: vi.fn(),
    refreshRuntimeAndDispatch: mockRefreshRuntimeAndDispatch,
    refreshInbox: vi.fn(async () => undefined),
    refreshChats: vi.fn(async () => undefined),
    refreshAll: mockRefreshAll,
    refreshNodesAndLocks: vi.fn(async () => undefined),
    refreshCatalog: vi.fn(async () => undefined),
    governanceSection: "nodes",
    setGovernanceSection: vi.fn(),
    runners: [],
    locks: [],
    runnerTokens: [],
    skills: [mockSkill],
    roles: [],
    discussions: [],
    selectedDiscussionId: null,
    setSelectedDiscussionId: vi.fn(),
    discussionDeltasById: {},
    discussionVersionById: {},
    clearDiscussionDeltas: vi.fn(),
    workflowTemplates: [],
    workflowRuns: [],
    refreshWorkflows: vi.fn(async () => undefined),
    refreshDiscussions: vi.fn(async () => undefined),
    refreshProjectDag: vi.fn(async () => undefined),
    proMode: false,
    sendShortcut: "enter",
    createProjectModalOpen: true,
    setCreateProjectModalOpen: vi.fn(),
    createProjectModalTab: "import",
    setCreateProjectModalTab: vi.fn(),
    launchWorkflowModalState: { open: true, projectId: mockProject.id },
    setLaunchWorkflowModalState: vi.fn(),
    can: () => true,
    studioSettings: {
      dispatcherAgent: "opencode",
      dispatcherModel: "",
      workerAgent: "opencode",
      workerModel: "",
      trustLevel: "key_decisions",
    },
    wsStatus: "connected",
    ...overrides,
  });
}

vi.mock("../src/lib/store", () => ({
  useStudio: () => mockStudioState,
  useOptionalStudio: () => mockStudioState,
}));

vi.mock("../src/lib/right-dock", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/lib/right-dock")>();
  return {
    ...actual,
    useOptionalRightDockActions: () => ({
      openRightDockPane: mockOpenRightDockPane,
    }),
  };
});

vi.mock("../src/lib/v3/workspace-context", () => ({
  useOptionalWorkspaceV3: () => ({
    enterProjectComm: mockEnterProjectComm,
    openGlobalOverview: vi.fn(),
    globalFilter: "all",
    needsYouCount: 0,
    pinnedProjectIds: [],
  }),
}));

import { api, ApiError } from "../src/lib/api";
import { QuickTriageView } from "../src/components/QuickTriageView";
import { InboxView } from "../src/components/InboxView";
import { ProjectKnowledgeBaseView } from "../src/components/ProjectKnowledgeBaseView";
import { ProjectTaskReportsView } from "../src/components/ProjectTaskReportsView";
import { ProjectCapabilitiesView } from "../src/components/ProjectCapabilitiesView";
import { ProjectTeamPanel } from "../src/components/team/ProjectTeamPanel";
import { OrgGraphPanel } from "../src/components/team/OrgGraphPanel";
import { CreateProjectModal } from "../src/components/CreateProjectModal";
import { WorkflowsView, LaunchWorkflowModal } from "../src/components/WorkflowsView";
import { DiscussionsView } from "../src/components/DiscussionsView";
import { NodesAndGovernanceView } from "../src/components/NodesAndGovernanceView";
import { TurnExecutionStatusCard } from "../src/components/TurnExecutionStatusCard";
import {
  buildDailyTurnCostBuckets,
  formatTurnsCostCsv,
  ProjectTurnsCostTrendPanel,
} from "../src/components/v3/pages";

const NOW = Date.UTC(2026, 11, 24, 12, 0, 0);

function makeTurn(overrides: Partial<BotTurn> & { id: string; createdAt: number }): BotTurn {
  return {
    projectId: "p-star",
    memberId: "bot-dir",
    memberDisplayName: "星领",
    triggerKind: "message",
    triggerMessageId: "m-1",
    triggerDeliveryId: null,
    triggerItemId: null,
    triggerTicketId: null,
    threadId: "th-1",
    onBehalfOfMemberId: "m-owner",
    onBehalfOfUserId: "u-admin",
    idempotencyKey: null,
    hopCount: 1,
    status: "completed",
    outcome: "acted",
    heldReason: null,
    providerId: "claude",
    modelId: "claude-sonnet-4",
    modelEffort: "low",
    driverName: "acp",
    readScopeTier: "R1",
    inputSnapshot: { triggerSummary: "ok", personaPreferenceCount: 0, liveContextSources: [] },
    contextRefs: [],
    actions: [],
    outputText: "done",
    errorMessage: null,
    inputTokens: 800,
    outputTokens: 200,
    totalTokens: 1000,
    estimatedCostUsd: 0.05,
    toolCallCount: 0,
    durationMs: 320,
    startedAt: overrides.createdAt,
    endedAt: overrides.createdAt + 320,
    updatedAt: overrides.createdAt + 320,
    ...overrides,
  };
}

const SAMPLE_COSTS: OrgProjectCostSummary = {
  projectId: "p-star",
  windowDays: 7,
  sinceTs: NOW - 7 * 86_400_000,
  coordinationTurns: 2,
  heldTurns: 1,
  coordinationTokens: 2000,
  coordinationCostUsd: 0.12,
  executionTokens: 4000,
  executionCostUsd: 0.24,
  totalCostUsd: 0.36,
  overheadRatioPct: 33.3,
  dailyBudgetUsd: 5,
  byMember: [
    {
      memberId: "bot-dir",
      displayName: "星领",
      kind: "bot",
      turnCount: 2,
      heldCount: 1,
      coordinationTokens: 2000,
      coordinationCostUsd: 0.12,
      executionTokens: 4000,
      executionCostUsd: 0.24,
      totalCostUsd: 0.36,
    },
  ],
  byItem: [],
  heldByReason: { hop_limit: 1 },
};

const SAMPLE_MEMBER: ProjectOrgMember = {
  id: "pm-dir",
  projectId: "p-star",
  memberId: "bot-dir",
  kind: "bot",
  slug: "director",
  displayName: "星领",
  userId: null,
  orgRole: "director",
  title: "项目总管",
  reportsToMemberId: null,
  permissions: {
    message: true, edit_items: true, claim: true, plan_schedule: true,
    manage_timeline: true, assign: true, dispatch: true, approve_merge: false,
    approve_gate: false, manage_org: true, edit_charter: false, memory_review: false,
    memory_admin: false, budget: false, template_manage: false, template_use: true,
  },
  notifyPrefs: {},
  avatar: {},
  sourceTemplateId: null,
  sourceTemplateVersion: null,
  templateSnapshot: {},
  overrides: {},
  enabled: true,
  isActive: true,
  joinedAt: NOW,
};

const SAMPLE_GRAPH: OrgGraphResponse = {
  projectId: "p-star",
  orgMode: "team",
  multiBotEnabled: true,
  limits: { maxOrgDepth: 2, maxBots: 6, currentDepth: 1, currentBots: 1, dailyBudgetUsd: 5, allowR2CodeSummary: false },
  roots: ["bot-dir"],
  escalationPaths: {},
  nodes: [
    {
      memberId: "bot-dir",
      slug: "director",
      displayName: "星领",
      kind: "bot",
      orgRole: "director",
      title: "项目总管",
      reportsToMemberId: null,
      depth: 0,
      childrenIds: [],
      botStatus: "idle",
      pausedReason: null,
      readScopeTier: "R1",
      autonomy: "key_decisions",
      activeWorkItemsCount: 1,
      activeTicketsCount: 0,
      todayTurns: 2,
      todayTokens: 2000,
      todayCostUsd: 0.12,
      dailyTurnsLimit: 100,
      dailyTokensLimit: 100000,
      dailyUsdLimit: 5,
      enabled: true,
      avatar: {},
    },
  ],
  edges: [],
};

describe("UI v3 P5-B Secondary & Studio Global Pages", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetStudioState();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("1. QuickTriageView merges needs-you queue, supports sort toggle & empty state, and InboxView standalone aliases to triage messages", async () => {
    vi.spyOn(api, "getPersonalOrgInbox").mockResolvedValue({
      memberId: "m-owner",
      needsYouItems: [],
      assignedToMeItems: [],
      ownedByMeItems: [],
      unclaimedItems: [],
      unreadDecisions: 0,
      deliveries: [],
      directorDigests: [],
      pendingMemberProposals: [],
      unreadMentions: 0,
      unreadMessages: 0,
    });

    const { unmount } = render(<QuickTriageView />);
    expect(await screen.findByTestId("triage-empty-state")).toBeTruthy();
    expect(screen.getByTestId("inbox-filter-trigger")).toBeTruthy();
    unmount();

    render(<InboxView />);
    const alias = await screen.findByTestId("inbox-merged-triage-alias");
    expect(within(alias).getByTestId("turn-based-inbox-view")).toBeTruthy();
  });

  it("2. ProjectKnowledgeBaseView renders v3 layout, empty state, and error state with retry without legacy 知识库 text", async () => {
    const getKbSpy = vi
      .spyOn(api, "getProjectKnowledge")
      .mockResolvedValueOnce({
        workspaceRoot: "/mock",
        counts: { all: 0, design: 0, tech: 0, art: 0, qa: 0, general: 0 },
        lifecycleCounts: { canonical: 0, draft: 0, superseded: 0, archived: 0 },
        sourceCounts: { ledger: 0, docs: 0, superpowers: 0, root: 0 },
        kindCounts: { markdown: 0, json: 0, text: 0, image: 0 },
        items: [],
      });
    vi.spyOn(api, "getProjectStandardization").mockRejectedValue(new Error("skip"));

    const originalWidth = window.innerWidth;
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: 390,
    });
    try {
      const { unmount } = render(
        <ProjectKnowledgeBaseView projectId="p-star-empty" projectName="星际幸存者" />,
      );
      expect(await screen.findByTestId("wiki-v3-layout")).toBeTruthy();
      expect(await screen.findByTestId("wiki-empty-state")).toBeTruthy();
      expect(document.body.textContent).not.toContain("知识库");
      unmount();

      getKbSpy.mockRejectedValue(new Error("读取文档失败"));
      render(<ProjectKnowledgeBaseView projectId="p-star-err" projectName="星际幸存者" />);
      expect(await screen.findByTestId("wiki-error-state")).toBeTruthy();
    } finally {
      Object.defineProperty(window, "innerWidth", {
        configurable: true,
        writable: true,
        value: originalWidth,
      });
    }
  });

  it("3. ProjectTaskReportsView renders empty state and API error state with retry", async () => {
    const listSpy = vi
      .spyOn(api, "listProjectTaskReports")
      .mockResolvedValueOnce({
        projectId: "p-rep-empty",
        reports: [],
        excludedKnowledgeItems: [],
        summary: {
          totalTasks: 0,
          doneTasks: 0,
          runningTasks: 0,
          failedOrBlockedTasks: 0,
          structuredReportsCount: 0,
          autoFallbackReportsCount: 0,
          totalDecisions: 0,
          totalTechnicalChoices: 0,
          totalProcessArtifacts: 0,
          totalWikiDocsUpdated: 0,
          totalChangedFiles: 0,
          recentDecisions: [],
          recentTechChoices: [],
          architectureHighlights: [],
          recentVisualDeliverables: [],
          recentDesignAndResearchHighlights: [],
          recentQaAndBugfixHighlights: [],
        },
      } as never);

    const originalWidth = window.innerWidth;
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: 390,
    });
    try {
      const { unmount } = render(
        <ProjectTaskReportsView projectId="p-rep-empty" projectName="星际幸存者" />,
      );
      expect(await screen.findByTestId("reports-empty-state")).toBeTruthy();
      unmount();

      listSpy.mockRejectedValue(new Error("网络异常"));
      render(<ProjectTaskReportsView projectId="p-rep-err" projectName="星际幸存者" />);
      expect(await screen.findByTestId("reports-error-state")).toBeTruthy();
    } finally {
      Object.defineProperty(window, "innerWidth", {
        configurable: true,
        writable: true,
        value: originalWidth,
      });
    }
  });

  it("4. ProjectTeamPanel drops threads tab and '团队与机器人', exposes go-to-comm button, org graph tab, and turns-cost trend tab", async () => {
    vi.spyOn(api, "listProjectOrgMembers").mockResolvedValue({
      members: [SAMPLE_MEMBER],
      orgSettings: { orgMode: "team", autoCreateItemForL1Tickets: false },
      effectivePermissions: SAMPLE_MEMBER.permissions,
    });
    vi.spyOn(api, "listOrgMemberProposals").mockResolvedValue({ proposals: [] });
    vi.spyOn(api, "getProjectOrgGraph").mockResolvedValue(SAMPLE_GRAPH);
    vi.spyOn(api, "getProjectOrgCosts").mockResolvedValue(SAMPLE_COSTS);
    vi.spyOn(api, "listProjectBotTurns").mockResolvedValue({
      turns: [makeTurn({ id: "t-1", createdAt: NOW, estimatedCostUsd: 0.12 }), makeTurn({ id: "t-2", createdAt: NOW - 86_400_000, status: "held", estimatedCostUsd: 0.24 })],
      pool: { studioActive: 0, studioMax: 4, projectActive: 0, projectMax: 2 },
    });
    vi.spyOn(api, "getProjectOrgGuardrails").mockResolvedValue({
      config: {
        maxHopCount: 4, maxConsecutiveBotMessagesInThread: 6, maxTurnsPerBotPerHour: 30,
        maxTurnsPerBotPerDay: 300, defaultBotDailyTokens: 200000, defaultBotDailyUsd: 5,
        projectDailyBudgetUsd: 5, maxConsecutiveEmptyTurns: 3, ticketFailureCircuitBreakerThreshold: 3,
        suppressBotAckOnlyMessages: true, botPoolProjectConcurrency: 2, botPoolStudioConcurrency: 4,
        defaultAllowR2CodeSummary: false,
      },
      events: [],
    });

    const user = userEvent.setup();
    render(<ProjectTeamPanel projectId="p-star" />);
    await screen.findByTestId("project-team-panel");
    expect(document.body.textContent).not.toContain("团队与机器人");
    expect(screen.queryByTestId("team-tab-threads")).toBeNull();

    const commBtn = screen.getByTestId("team-goto-comm-btn");
    await user.click(commBtn);
    expect(mockEnterProjectComm).toHaveBeenCalledWith("p-star");

    await user.click(screen.getByTestId("team-tab-org-graph"));
    expect(await screen.findByTestId("org-graph-panel")).toBeTruthy();

    await user.click(screen.getByTestId("team-tab-costs"));
    expect(await screen.findByTestId("turns-cost-daily-chart")).toBeTruthy();
    expect(await screen.findByTestId("org-cost-guardrails-panel")).toBeTruthy();
  });

  it("5. buildDailyTurnCostBuckets aggregates 7 local days accurately and ProjectTurnsCostTrendPanel opens bot_turn_replay", async () => {
    const turns = [
      makeTurn({ id: "t-today", createdAt: NOW, estimatedCostUsd: 0.1, totalTokens: 1000 }),
      makeTurn({ id: "t-held", createdAt: NOW - 86_400_000, status: "held", estimatedCostUsd: 0.2, totalTokens: 2000 }),
      makeTurn({ id: "t-old", createdAt: NOW - 10 * 86_400_000, estimatedCostUsd: 9.9, totalTokens: 9000 }),
    ];
    const buckets = buildDailyTurnCostBuckets(turns, 7, NOW);
    expect(buckets).toHaveLength(7);
    expect(buckets[6]?.costUsd).toBeCloseTo(0.1, 4);
    expect(buckets[5]?.heldTurns).toBe(1);
    expect(buckets.reduce((s, b) => s + b.turns, 0)).toBe(2);
    expect(formatTurnsCostCsv(turns)).toContain("t-today,星领");

    vi.spyOn(api, "getProjectOrgCosts").mockResolvedValue(SAMPLE_COSTS);
    vi.spyOn(api, "listProjectBotTurns").mockResolvedValue({
      turns,
      pool: { studioActive: 0, studioMax: 4, projectActive: 0, projectMax: 2 },
    });

    render(<ProjectTurnsCostTrendPanel projectId="p-star" />);
    expect(screen.getByTestId("turns-cost-window-select")).toBeInTheDocument();
    const row = await screen.findByTestId("turns-cost-row-t-today");
    fireEvent.click(row);
    expect(mockOpenRightDockPane).toHaveBeenCalledWith({
      kind: "bot_turn_replay",
      payload: { projectId: "p-star", turnId: "t-today", memberId: "bot-dir" },
    });
  });

  it("6. CreateProjectModal shows import-path-error-state on invalid local path and LaunchWorkflowModal validates required fields", async () => {
    vi.spyOn(api, "previewProjectStandardization").mockRejectedValue(
      new ApiError(400, "PATH_NOT_FOUND", "目录不存在：/Volumes/FData/missing-game"),
    );
    const user = userEvent.setup();
    const { unmount } = render(<CreateProjectModal />);
    await user.type(screen.getByPlaceholderText(/MyUnityGame/), "/Volumes/FData/missing-game");
    await user.click(screen.getByTestId("import-preview-structure-btn"));
    const errBox = await screen.findByTestId("import-path-error-state");
    expect(errBox.textContent).toContain("目录不存在");
    unmount();

    vi.spyOn(api, "listWorkflowTemplates").mockResolvedValue({ templates: [] } as never);
    render(<LaunchWorkflowModal />);
    const submitBtn = await screen.findByTestId("workflow-launch-submit-btn");
    await user.click(submitBtn);
    expect(await screen.findByTestId("workflow-launch-validation-error")).toBeTruthy();
  });

  it("7. ProjectCapabilitiesView, OrgGraphPanel, DiscussionsView, WorkflowsView, and NodesAndGovernanceView render Quiet v3 surfaces", async () => {
    vi.spyOn(api, "listSkillsReadiness").mockResolvedValue({ items: [] });
    vi.spyOn(api, "getProjectOrgGraph").mockResolvedValue(SAMPLE_GRAPH);
    vi.spyOn(api, "listDiscussions").mockResolvedValue({ discussions: [] } as never);
    vi.spyOn(api, "listWorkflowTemplates").mockResolvedValue({ templates: [] } as never);
    vi.spyOn(api, "listWorkflowRuns").mockResolvedValue({ runs: [] } as never);

    const r1 = render(<ProjectCapabilitiesView projectId="p-star" projectName="星际幸存者" />);
    expect(screen.getByTestId("capability-card-gs-web-game-ui-and-anti-slop")).toBeTruthy();
    r1.unmount();

    const r2 = render(<OrgGraphPanel projectId="p-star" canManageOrg />);
    expect(await screen.findByTestId("org-graph-panel")).toBeTruthy();
    r2.unmount();

    const r3 = render(<DiscussionsView />);
    expect(await screen.findByTestId("discussions-view")).toBeTruthy();
    r3.unmount();

    const r4 = render(<WorkflowsView />);
    expect(await screen.findByTestId("workflows-view")).toBeTruthy();
    r4.unmount();

    // Verify equal-height template grid, short dependency refs (← 3a, 3b), and no duplicate top-right play icon
    const origTemplates = mockStudioState.workflowTemplates;
    mockStudioState.workflowTemplates = [
      {
        id: "wf-short-ref",
        slug: "short-ref-flow",
        name: "双并行验收流",
        description: "测试短引用与等高网格",
        scope: "studio",
        isBuiltin: true,
        stages: [
          {
            key: "s3a",
            name: "3a. 引擎联调",
            descriptionTemplate: "",
            taskType: "code",
            capabilitySlugs: [],
            capabilityIds: [],
            dependsOn: [],
            preferredAgentId: null,
            requireGate: false,
            gateType: "custom",
            workspaceMode: "inherit",
          },
          {
            key: "s3b",
            name: "3b. Unity UI 回归",
            descriptionTemplate: "",
            taskType: "qa",
            capabilitySlugs: [],
            capabilityIds: [],
            dependsOn: [],
            preferredAgentId: null,
            requireGate: false,
            gateType: "custom",
            workspaceMode: "inherit",
          },
          {
            key: "s4",
            name: "4. 发行验收",
            descriptionTemplate: "",
            taskType: "qa",
            capabilitySlugs: [],
            capabilityIds: [],
            dependsOn: ["s3a", "s3b"],
            preferredAgentId: null,
            requireGate: true,
            gateType: "playable_qa_review",
            workspaceMode: "inherit",
          },
        ],
        createdAt: 0,
        updatedAt: 0,
      },
    ] as never;
    const r4b = render(<WorkflowsView />);
    const grid = await screen.findByTestId("workflows-template-grid");
    expect(grid.style.alignItems).toBe("stretch");
    const tplCard = screen.getByTestId("workflow-template-short-ref-flow");
    expect(tplCard).toHaveTextContent("← 3a, 3b");
    expect(tplCard).not.toHaveTextContent("← 3a. 引擎联调");
    expect(within(tplCard).queryByLabelText("启动工作流")).toBeNull();
    expect(within(tplCard).getByRole("button", { name: "启动" })).toBeInTheDocument();
    // Template editor modal uses searchable multi-select popovers for capabilities & dependencies (zero chip walls)
    fireEvent.click(within(tplCard).getByRole("button", { name: "更多模板操作 双并行验收流" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: /复制另存|编辑模板/ }));
    expect(await screen.findByTestId("workflow-stage-caps-trigger-0")).toBeInTheDocument();
    expect(screen.getByTestId("workflow-stage-deps-trigger-0")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("workflow-stage-caps-trigger-0"));
    expect(await screen.findByTestId("workflow-stage-caps-popover-0")).toBeInTheDocument();
    expect(screen.getByTestId("workflow-stage-caps-trigger-0-search")).toBeInTheDocument();
    fireEvent.keyDown(document, { key: "Escape" });
    r4b.unmount();
    mockStudioState.workflowTemplates = origTemplates;

    render(<NodesAndGovernanceView />);
    expect(within(await screen.findByTestId("nodes-governance-view")).getByText(/节点与治理/)).toBeTruthy();
  });

  it("8. TurnExecutionStatusCard renders optional cost/tokens/sparkline strip and QuickTriageView answers inline work item decisions", async () => {
    const { unmount } = render(
      <TurnExecutionStatusCard
        status={{
          stage: "completed",
          stageLabel: "已完成",
          headline: "任务执行完成",
          detail: "全部断言已通过",
          elapsedMs: 1200,
          activeWorkersCount: 0,
          queuedWorkersCount: 0,
          needsInputWorkersCount: 0,
          doneWorkersCount: 1,
          failedWorkersCount: 0,
          totalWorkersCount: 1,
          activeWorkerLabel: null,
          canRetry: false,
          retryKind: null,
          retryText: null,
          canRestoreDraft: false,
          canRefresh: false,
          isPlanningCompat: false,
          steps: [{ key: "done", label: "完成", state: "done" }],
        }}
        activeAgent="claude"
        effectiveModelLabel="sonnet-4"
        totalTokens={3200}
        estimatedCostUsd={0.042}
        recentCostSparkline={[0.01, 0.03, 0.02, 0.042]}
      />,
    );
    const strip = screen.getByTestId("turn-status-cost-strip");
    expect(strip.textContent).toContain("3,200");
    expect(strip.textContent).toContain("$0.04");
    unmount();

    const answerSpy = vi.spyOn(api, "answerWorkItemDecision").mockResolvedValue({} as never);
    vi.spyOn(api, "getPersonalOrgInbox").mockResolvedValue({
      memberId: "m-owner",
      needsYouItems: [
        {
          id: "wi-101",
          projectId: "p-star",
          number: 101,
          title: "武器合成公式二选一",
          status: "needs_you",
          priority: "p0",
          version: 1,
          needsYouPayload: {
            question: "选择哪套 DPS 曲线？",
            options: [
              { id: "opt-a", label: "采用方案 A" },
              { id: "opt-b", label: "采用方案 B" },
            ],
          },
          createdAt: NOW,
          updatedAt: NOW,
        } as never,
      ],
      assignedToMeItems: [],
      ownedByMeItems: [],
      unclaimedItems: [],
      unreadDecisions: 0,
      deliveries: [],
      directorDigests: [],
      pendingMemberProposals: [],
      unreadMentions: 0,
      unreadMessages: 0,
    });

    const user = userEvent.setup();
    render(<QuickTriageView />);
    expect(await screen.findByTestId("triage-work-item-wi-101")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "采用方案 A" }));
    await waitFor(
      () =>
        expect(answerSpy).toHaveBeenCalledWith("p-star", "wi-101", { choice: "采用方案 A" }),
      { timeout: 4500 },
    );
    expect(await screen.findByTestId("triage-empty-state")).toHaveTextContent("收件箱已清空");
    await user.click(screen.getByTestId("inbox-filter-trigger"));
    await user.click(await screen.findByTestId("inbox-category-read_history"));
    expect(await screen.findByTestId("inbox-read-item-work_item:wi-101")).toBeTruthy();
  });

  it("9. ProjectKnowledgeBaseView wraps code blocks in EmbeddedScrollRegion and CreateProjectModal defaults to starter-solo on idea tab", async () => {
    vi.spyOn(api, "getProjectStandardization").mockRejectedValue(new Error("skip"));
    vi.spyOn(api, "getProjectKnowledge").mockResolvedValue({
      workspaceRoot: "/mock",
      counts: { all: 1, design: 1, tech: 0, art: 0, qa: 0, general: 0 },
      lifecycleCounts: { canonical: 1, draft: 0, superseded: 0, archived: 0 },
      sourceCounts: { ledger: 0, docs: 1, superpowers: 0, root: 0 },
      kindCounts: { markdown: 1, json: 0, text: 0, image: 0 },
      items: [
        {
          path: "docs/design/combat.md",
          name: "combat.md",
          title: "战斗系统规格",
          category: "design",
          kind: "markdown",
          docStatus: "canonical",
          sourceGroup: "docs",
          sizeBytes: 512,
          updatedAt: NOW,
          excerpt: "连招与顿帧参数",
        },
      ],
    });
    vi.spyOn(api, "getProjectKnowledgeFile").mockResolvedValue({
      item: {
        path: "docs/design/combat.md",
        name: "combat.md",
        title: "战斗系统规格",
        category: "design",
        kind: "markdown",
        docStatus: "canonical",
        sourceGroup: "docs",
        sizeBytes: 512,
        updatedAt: NOW,
        excerpt: "连招与顿帧参数",
      },
      content: "# 战斗系统规格\n\n```ts\nconst hitstopFrames = 4;\nconsole.log(hitstopFrames);\n```\n",
    });

    const { unmount } = render(
      <ProjectKnowledgeBaseView projectId="p-wiki-scroll" projectName="星际幸存者" />,
    );
    const viewer = await screen.findByTestId("kb-doc-viewer");
    expect(viewer).toBeTruthy();
    expect(document.querySelector('[data-gs-embedded-scroll-viewport="true"]')).toBeTruthy();
    unmount();

    resetStudioState({ createProjectModalOpen: true, createProjectModalTab: "idea" });
    vi.spyOn(api, "listOrgTemplates").mockResolvedValue({ templates: [] });
    vi.spyOn(api, "browseWorkspaceDirectories").mockResolvedValue({ defaultNewProjectParentDir: "/Volumes/FData" } as never);
    render(<CreateProjectModal />);
    expect(await screen.findByTestId("create-project-tab-idea")).toBeTruthy();
    expect(document.body.textContent).toMatch(/Solo|单人/);
  });
});

import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type {
  Project,
  User,
  WorkItemDetail,
} from "@gamestudio/protocol";
import { api } from "../src/lib/api";
import {
  defaultRightDockPaneRegistry,
  type BuiltinRightDockPaneKind,
  type GamePreviewPanePayload,
  type ImageViewerPanePayload,
  type KnowledgeDocPanePayload,
  type ProjectOverviewPanePayload,
  type RightDockPaneRenderContext,
} from "../src/lib/right-dock";
import {
  ensureBuiltinRightDockPanesRegistered,
  RightDockHost,
} from "../src/components/right-dock";
import { GamePreviewRightDockPane } from "../src/components/right-dock/GamePreviewRightDockPane";
import { ImageViewerPane } from "../src/components/right-dock/ImageViewerPane";
import { BotTurnReplayRightDockPane } from "../src/components/right-dock/BotTurnReplayRightDockPane";
import { WorkItemRightDockPane } from "../src/components/right-dock/WorkItemRightDockPane";
import { ProjectOverviewRightDockPane } from "../src/components/right-dock/ProjectOverviewRightDockPane";
import { ExecutionTraceNetworkView } from "../src/components/ExecutionTraceNetworkView";
import { CapabilityResultViewer } from "../src/components/CapabilityResultViewer";
import {
  addPendingHiddenInboxId,
  resetPendingHiddenInboxIdsForTests,
  resetSnoozedInboxIdsForTests,
  snoozeInboxItem,
} from "../src/lib/v3/inbox-sections";
import { ToastProvider } from "../src/components/ui/Toast";

const WEB_ROOT = path.resolve(__dirname, "..");
const NOW = 1_766_500_000_000;

const ALL_BUILTIN_KINDS: ReadonlyArray<BuiltinRightDockPaneKind> = [
  "work_item",
  "task_report",
  "knowledge_doc",
  "worker_session",
  "file_diff",
  "dag_task",
  "member_profile",
  "bot_turn_replay",
  "org_thread",
  "creative_plan",
  "trace",
  "project_overview",
  "game_preview",
  "needs_you_queue",
  "global_queue",
  "browser",
  "connectors",
  "image_viewer",
  "capability_run",
  "plugin",
];

const TEST_PROJECT: Project = {
  id: "proj-t5",
  slug: "star-survivor",
  name: "星际幸存者",
  description: "Track 5 test project",
  engineType: "unity",
  priority: 90,
  status: "active",
  defaultWorkspaceMode: "git_worktree",
  baseBranch: "main",
  gitRemote: "origin",
  artifactRetentionDays: 30,
  settings: {},
  createdAt: NOW,
  updatedAt: NOW,
};

const TEST_USER: User = {
  id: "u-owner",
  username: "admin",
  displayName: "制作人",
  role: "admin",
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
  allProjects: true,
  projectAccess: [],
  isActive: true,
  mustChangePassword: false,
  createdAt: NOW,
  updatedAt: NOW,
};

const mockOpenProjectView = vi.fn();
const mockOpenKnowledgeDoc = vi.fn();
const mockOpenTaskReport = vi.fn();
const mockOpenCreativeReport = vi.fn();
const mockOpenWorkerLiveSession = vi.fn();
const mockOpenSettings = vi.fn();
const mockSetActiveTab = vi.fn();
const mockEnterProjectBoard = vi.fn();
const mockEnterProjectComm = vi.fn();
const mockOpenRightDockPane = vi.fn(() => "new-tab-id");
const mockCloseRightDock = vi.fn();
const mockCloseRightDockTab = vi.fn();
const mockCloseAllRightDockTabs = vi.fn();
const mockActivateRightDockTab = vi.fn();
const mockToggleRightDockWide = vi.fn();
const mockUpdateRightDockTab = vi.fn();

const mockStudio: Record<string, unknown> = {};

function resetMockStudio(overrides: Record<string, unknown> = {}) {
  Object.keys(mockStudio).forEach((k) => delete mockStudio[k]);
  Object.assign(mockStudio, {
    user: TEST_USER,
    producerMemberId: "m-owner",
    currentMemberId: "m-owner",
    projects: [TEST_PROJECT],
    selectedProjectId: TEST_PROJECT.id,
    activeTab: "chat",
    projectViewMode: "board",
    members: [
      {
        id: "m-owner",
        projectId: TEST_PROJECT.id,
        memberId: "m-owner",
        kind: "human",
        displayName: "制作人",
        orgRole: "owner",
        enabled: true,
      },
      {
        id: "m-bot-1",
        projectId: TEST_PROJECT.id,
        memberId: "m-bot-1",
        kind: "bot",
        displayName: "主策划",
        orgRole: "member",
        enabled: true,
      },
    ],
    studioPlugins: [],
    rightDockOpen: false,
    rightDockTabs: [],
    activeRightDockTabId: null,
    activeRightDockTab: null,
    rightDockWide: false,
    effectiveRightPanelWidth: 420,
    rightPanelMaxAllowed: 680,
    setRightPanelWidth: vi.fn(),
    resetRightPanelWidth: vi.fn(),
    openProjectView: mockOpenProjectView,
    openKnowledgeDoc: mockOpenKnowledgeDoc,
    openTaskReport: mockOpenTaskReport,
    openCreativeReport: mockOpenCreativeReport,
    openWorkerLiveSession: mockOpenWorkerLiveSession,
    openSettings: mockOpenSettings,
    setActiveTab: mockSetActiveTab,
    openRightDockPane: mockOpenRightDockPane,
    closeRightDock: mockCloseRightDock,
    closeRightDockTab: mockCloseRightDockTab,
    closeAllRightDockTabs: mockCloseAllRightDockTabs,
    activateRightDockTab: mockActivateRightDockTab,
    toggleRightDockWide: mockToggleRightDockWide,
    updateRightDockTab: mockUpdateRightDockTab,
    bumpProjectDispatchVersion: vi.fn(),
    bumpWorkItemsVersion: vi.fn(),
    bumpOrgMembersVersion: vi.fn(),
    dispatchVersionByProject: { [TEST_PROJECT.id]: 0 },
    orgMembersVersionByProject: { [TEST_PROJECT.id]: 0 },
    orgTurnsVersionByProject: { [TEST_PROJECT.id]: 0 },
    workItemsVersionByProject: { [TEST_PROJECT.id]: 0 },
    globalBoardVersion: 0,
    can: () => true,
    wsStatus: "connected",
    ...overrides,
  });
}

vi.mock("../src/lib/store", () => ({
  DEFAULT_RIGHT_PANEL_WIDTH: 420,
  MIN_RIGHT_PANEL_WIDTH: 340,
  clampRightPanelWidth: (w: number) => Math.max(340, Math.min(680, w)),
  useStudio: () => mockStudio,
  useOptionalStudio: () => mockStudio,
}));

const mockNeedsYouItems: Array<Record<string, unknown>> = [];

vi.mock("../src/lib/v3/workspace-context", () => ({
  useOptionalWorkspaceV3: () => ({
    enterProjectBoard: mockEnterProjectBoard,
    enterProjectComm: mockEnterProjectComm,
    getProjectTeamSection: () => "members",
    setProjectTeamSection: vi.fn(),
    openGlobalOverview: vi.fn(),
    globalFilter: "all",
    setGlobalFilter: vi.fn(),
    needsYouCount: mockNeedsYouItems.length,
    needsYouItems: mockNeedsYouItems,
    visibleNeedsYouItems: mockNeedsYouItems,
    overview: null,
    overviewLoading: false,
    overviewError: null,
    refreshOverview: vi.fn(async () => undefined),
    refreshOrgInbox: vi.fn(async () => undefined),
    projectAttentionById: {},
  }),
}));

function makeCtx<T>(
  kind: BuiltinRightDockPaneKind,
  payload: T,
  overrides: Partial<RightDockPaneRenderContext<T>> = {},
): RightDockPaneRenderContext<T> {
  return {
    tab: {
      id: `tab-${kind}`,
      kind,
      singletonKey: null,
      payload,
      openedAt: NOW,
    },
    payload,
    active: true,
    wide: false,
    isMobileViewport: false,
    openPane: mockOpenRightDockPane as never,
    updateTab: mockUpdateRightDockTab as never,
    closeTab: mockCloseRightDockTab,
    closeDock: mockCloseRightDock,
    toggleWide: mockToggleRightDockWide,
    ...overrides,
  };
}

function readSrc(rel: string): string {
  return fs.readFileSync(path.join(WEB_ROOT, rel), "utf8");
}

function collectFiles(relDir: string): string[] {
  const dir = path.join(WEB_ROOT, relDir);
  if (!fs.existsSync(dir)) return [];
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...collectFiles(path.relative(WEB_ROOT, full)));
    } else if (/\.(ts|tsx|css)$/.test(entry.name)) {
      out.push(path.relative(WEB_ROOT, full));
    }
  }
  return out;
}

describe("UI v3 Track 5 — Unified RightDock (20 panes), core views, 6 legacy tools & Windows safe-area", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetMockStudio();
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: 1440,
    });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("registers all 20 builtin right-dock pane kinds with all 5 shell hooks and scope", () => {
    ensureBuiltinRightDockPanesRegistered();
    for (const kind of ALL_BUILTIN_KINDS) {
      const def = defaultRightDockPaneRegistry.get(kind);
      expect(def, `pane ${kind} must be registered`).toBeDefined();
      expect(def?.scope, `pane ${kind} must declare scope`).toBeTruthy();
      expect(def?.resolveShortTitle, `pane ${kind} must implement resolveShortTitle`).toBeTypeOf("function");
      expect(def?.resolveIcon, `pane ${kind} must implement resolveIcon`).toBeTypeOf("function");
      expect(def?.resolveOpenInMain, `pane ${kind} must implement resolveOpenInMain`).toBeTypeOf("function");
      expect(def?.resolveRefresh, `pane ${kind} must implement resolveRefresh`).toBeTypeOf("function");
      expect(def?.resolveOverflowMenu, `pane ${kind} must implement resolveOverflowMenu`).toBeTypeOf("function");
    }

    const traceDef = defaultRightDockPaneRegistry.get("trace");
    expect(traceDef?.resolveOpenInMain?.(makeCtx("trace", { projectId: TEST_PROJECT.id }))).toBeNull();
  });

  it("renders unified 48px RightDockHost header with short tab label, hover close, and 4 L1 shell controls", async () => {
    ensureBuiltinRightDockPanesRegistered();
    const tab1 = {
      id: "tab-kdoc-1",
      kind: "knowledge_doc" as const,
      title: "文档 · 核心战斗系统设计说明与数值规范",
      singletonKey: `kdoc:${TEST_PROJECT.id}:docs/combat.md`,
      payload: { projectId: TEST_PROJECT.id, path: "docs/combat.md", title: "核心战斗系统设计说明" },
      openedAt: NOW,
    };
    const tab2 = {
      id: "tab-wi-1",
      kind: "work_item" as const,
      title: "WI-3 中文字库按需子集裁剪方案确认",
      singletonKey: `wi:${TEST_PROJECT.id}:wi-3`,
      payload: { projectId: TEST_PROJECT.id, itemId: "wi-3" },
      openedAt: NOW + 1,
    };
    vi.spyOn(api, "getProjectKnowledgeFile").mockResolvedValue({
      item: {
        path: "docs/combat.md",
        title: "核心战斗系统",
        category: "design",
        docStatus: "canonical",
        updatedAt: NOW,
      } as never,
      content: "# 核心战斗系统\n\n参见 [技能表](./skills.md)",
    });

    resetMockStudio({
      rightDockOpen: true,
      rightDockTabs: [tab1, tab2],
      activeRightDockTabId: tab1.id,
      activeRightDockTab: tab1,
    });

    render(
      <ToastProvider>
        <RightDockHost inShellCard />
      </ToastProvider>,
    );

    const tabBar = await screen.findByTestId("right-dock-tab-bar");
    expect(tabBar.className).toContain("gs-v3-dock-header");
    expect(tabBar.className).toContain("h-[48px]");

    expect(await screen.findByTestId("kdoc-open-in-main")).toBeInTheDocument();
    // With 2 tabs at 420px (<460px), C3-#54 folds refresh into the ⋯ overflow menu
    expect(screen.queryByTestId("right-dock-refresh")).toBeNull();
    expect(screen.getByTestId("right-dock-more-menu-trigger")).toBeInTheDocument();
    expect(screen.getByTestId("right-dock-close-btn")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("right-dock-more-menu-trigger"));
    expect(await screen.findByTestId("right-dock-refresh")).toBeInTheDocument();
    fireEvent.keyDown(window, { key: "Escape" });

    const activeCloseBtn = screen.getByTestId(`right-dock-tab-close-${tab1.id}`);
    expect(activeCloseBtn.className).toContain("w-[24px]");
    expect(activeCloseBtn.className).toContain("opacity-75");
    expect(activeCloseBtn.className).toContain("pointer-events-auto");

    const inactiveCloseBtn = screen.getByTestId(`right-dock-tab-close-${tab2.id}`);
    expect(inactiveCloseBtn.className).toContain("opacity-0");
    expect(inactiveCloseBtn.className).toContain("pointer-events-none");

    // Clicking shell open-in-main promotes knowledge_doc to center editor and closes this tab
    fireEvent.click(screen.getByTestId("kdoc-open-in-main"));
    expect(mockOpenKnowledgeDoc).toHaveBeenCalledWith(
      "docs/combat.md",
      TEST_PROJECT.id,
      expect.objectContaining({ target: "center" }),
    );
    expect(mockCloseRightDockTab).toHaveBeenCalledWith(tab1.id);
  });

  it("KnowledgeDocRightDockPane chains relative .md links inside RightDock without hijacking center", async () => {
    const { KnowledgeDocRightDockPane } = await import(
      "../src/components/right-dock/KnowledgeDocRightDockPane"
    );
    vi.spyOn(api, "getProjectKnowledgeFile").mockResolvedValue({
      item: {
        path: "docs/design/combat.md",
        title: "战斗系统",
        category: "design",
        docStatus: "canonical",
        updatedAt: NOW,
      } as never,
      content: "# 战斗系统\n\n详情见 [数值表](./balance.md) 或 [官网](https://example.com)",
    });

    render(
      <ToastProvider>
        <KnowledgeDocRightDockPane
          {...makeCtx<KnowledgeDocPanePayload>("knowledge_doc", {
            projectId: TEST_PROJECT.id,
            path: "docs/design/combat.md",
            title: "战斗系统",
          })}
        />
      </ToastProvider>,
    );

    const mdLink = await screen.findByRole("button", { name: "数值表" });
    fireEvent.click(mdLink);
    expect(mockOpenRightDockPane).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "knowledge_doc",
        fromRightDock: true,
        payload: expect.objectContaining({
          projectId: TEST_PROJECT.id,
          path: "docs/design/balance.md",
        }),
      }),
    );
    expect(mockOpenKnowledgeDoc).not.toHaveBeenCalled();

    const extLink = screen.getByRole("link", { name: "官网" });
    fireEvent.click(extLink);
    expect(mockOpenRightDockPane).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "browser",
        fromRightDock: true,
      }),
    );
  });

  it("GamePreviewRightDockPane empty picker updates tab in-place without calling openProjectView(chat) (V-19)", () => {
    resetMockStudio({ selectedProjectId: "all", activeTab: "global_board" });
    render(
      <GamePreviewRightDockPane
        {...makeCtx<GamePreviewPanePayload>("game_preview", { projectId: null, mode: null })}
      />,
    );

    fireEvent.click(screen.getByTestId(`game-preview-pick-project-${TEST_PROJECT.slug}`));
    expect(mockOpenProjectView).not.toHaveBeenCalled();
    expect(mockUpdateRightDockTab).toHaveBeenCalledWith(
      expect.objectContaining({
        payloadPatch: expect.objectContaining({ projectId: TEST_PROJECT.id }),
      }),
    );
  });

  it("WorkItemRightDockPane resolves dependency titles and makes member badges clickable", async () => {
    const detail: WorkItemDetail = {
      item: {
        id: "wi-main",
        projectId: TEST_PROJECT.id,
        number: 2,
        title: "战斗 HUD 适配",
        status: "in_progress",
        priority: "p1",
        itemType: "feature",
        ownerMemberId: "m-owner",
        assigneeMemberId: "m-bot-1",
        requesterMemberId: "m-owner",
        reviewerMemberId: "m-bot-1",
        watcherMemberIds: [],
        progressPct: 40,
        version: 1,
        startAt: null,
        dueAt: null,
        descriptionMd: "参考战斗数值表",
        doneMeans: null,
        needsYouPayload: null,
        createdAt: NOW,
        updatedAt: NOW,
      } as never,
      linkedTickets: [],
      dependencies: [
        { itemId: "wi-main", dependsOnItemId: "wi-uuid-dep-1", depType: "blocks" },
      ] as never,
      dependents: [],
      checklists: [],
      events: [],
      watcherMemberIds: [],
      links: [],
    };
    vi.spyOn(api, "getWorkItemDetail").mockResolvedValue(detail);
    vi.spyOn(api, "listProjectOrgMembers").mockResolvedValue({
      members: [],
      orgSettings: { orgMode: "team", autoCreateItemForL1Tickets: false },
      effectivePermissions: {} as never,
    });
    vi.spyOn(api, "listWorkItems").mockResolvedValue({
      items: [
        { id: "wi-uuid-dep-1", number: 1, title: "武器公式配置" },
      ] as never,
    });

    render(
      <ToastProvider>
        <WorkItemRightDockPane
          {...makeCtx("work_item", { projectId: TEST_PROJECT.id, itemId: "wi-main" })}
        />
      </ToastProvider>,
    );

    const depSection = await screen.findByTestId("work-item-dependencies-section");
    await waitFor(() => {
      expect(depSection.textContent).toContain("武器公式配置");
    });
    expect(depSection.textContent).not.toContain("wi-uuid-dep-1");

    const ownerBtn = await screen.findByTestId("work-item-member-owner");
    fireEvent.click(ownerBtn);
    expect(mockOpenRightDockPane).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "member_profile",
        fromRightDock: true,
        payload: expect.objectContaining({
          projectId: TEST_PROJECT.id,
          memberId: "m-owner",
        }),
      }),
    );
  });

  it("BotTurnReplayRightDockPane collapses raw debug IDs and ImageViewerPane uses floating bottom bar", async () => {
    vi.spyOn(api, "getBotTurnDetail").mockResolvedValue({
      turn: {
        id: "turn-secret-debug-id",
        projectId: TEST_PROJECT.id,
        memberId: "m-bot-1",
        memberDisplayName: "主策划",
        triggerKind: "mention",
        status: "completed",
        outcome: "replied",
        readScopeTier: "R1",
        hopCount: 2,
        providerId: "claude",
        modelId: "claude-sonnet-4",
        inputTokens: 100,
        outputTokens: 50,
        totalTokens: 150,
        estimatedCostUsd: 0.01,
        durationMs: 300,
        toolCallCount: 0,
        inputSnapshot: { triggerSummary: "检查数值", liveContextSources: [] },
        contextRefs: [],
        outputText: "完成。",
        actions: [],
        createdAt: NOW,
        updatedAt: NOW,
      } as never,
    });

    const { unmount } = render(
      <ToastProvider>
        <BotTurnReplayRightDockPane
          {...makeCtx("bot_turn_replay", { projectId: TEST_PROJECT.id, turnId: "turn-secret-debug-id" })}
        />
      </ToastProvider>,
    );

    const replay = await screen.findByTestId("bot-turn-replay-pane");
    const details = replay.querySelector("details");
    expect(details).not.toBeNull();
    expect(details?.hasAttribute("open")).toBe(false);
    unmount();

    const svgA = "data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' width='64' height='64'/>";
    render(
      <ImageViewerPane
        {...makeCtx<ImageViewerPanePayload>("image_viewer", {
          src: svgA,
          title: "测试图",
          onSendToChat: vi.fn(),
        })}
      />,
    );
    const floatingBar = screen.getByTestId("image-viewer-floating-bar");
    expect(floatingBar).toBeInTheDocument();
    expect(floatingBar.className).toContain("hidden");
    expect(floatingBar.className).toContain("sm:flex");
    expect(floatingBar.querySelectorAll("button")).toHaveLength(4);
    expect(screen.getByTestId("image-viewer-zoom-out")).toBeInTheDocument();
    expect(screen.getByTestId("image-viewer-zoom-level")).toBeInTheDocument();
    expect(screen.getByTestId("image-viewer-zoom-in")).toBeInTheDocument();
    expect(screen.getByTestId("image-viewer-backdrop-toggle")).toBeInTheDocument();
    expect(screen.queryByTestId("image-viewer-send-to-chat")).toBeNull();
  });

  it("ProjectOverviewRightDockPane merges duplicate progress strip and removes per-card 7-button row", async () => {
    vi.spyOn(api, "getProjectDispatch").mockResolvedValue({
      thread: { id: "th-1", projectId: TEST_PROJECT.id, status: "idle", updatedAt: NOW },
      messages: [],
      jobs: [
        {
          id: "job-1",
          taskTitle: "战斗数值压测",
          roleLabel: "程序",
          status: "done",
          agentId: "claude",
          createdAt: NOW,
          updatedAt: NOW,
        },
      ],
      tickets: [],
      merges: [],
      decisions: [],
    } as never);
    vi.spyOn(api, "listWorkItems").mockResolvedValue({ items: [] });

    render(
      <ToastProvider>
        <ProjectOverviewRightDockPane
          {...makeCtx<ProjectOverviewPanePayload>("project_overview", { projectId: TEST_PROJECT.id })}
        />
      </ToastProvider>,
    );

    await screen.findByTestId("drawer-worker-card-job-1");
    expect(screen.queryByTestId("project-progress-strip")).toBeNull();
    const card = screen.getByTestId("drawer-worker-card-job-1");
    expect(within(card).getByTestId("drawer-worker-more-job-1")).toBeInTheDocument();
    expect(within(card).queryByRole("button", { name: "报告" })).toBeNull();
    expect(within(card).queryByRole("button", { name: "协作" })).toBeNull();
  });

  it("defines non-macOS Electron frameless window safe-area padding in shell.css", () => {
    const shellCss = readSrc("src/styles/v3/shell.css");
    expect(shellCss).toContain(
      'html[data-desktop-shell="electron"]:not([data-desktop-platform="darwin"])',
    );
    expect(shellCss).toContain("--gs-nonmac-electron-inset-r");
    expect(shellCss).toContain(".gs-v3-dock-header");
  });

  it("enforces static visual hygiene across all Track 5 owned source files", () => {
    const ownedFiles = [
      ...collectFiles("src/components/right-dock").filter(
        (f) => !f.endsWith("RightDockUtilityCluster.tsx"),
      ),
      ...collectFiles("src/components/team").filter(
        (f) => !f.endsWith("OrgThreadsPanel.tsx"),
      ),
      "src/components/TaskReportFileDiffPanel.tsx",
      "src/components/v3/dock/RightDockEmptyState.tsx",
      "src/components/v3/global/NeedsYouQueuePane.tsx",
      "src/components/v3/global/GlobalOverviewView.tsx",
      "src/components/v3/global/ProjectPulseCard.tsx",
      "src/components/ProjectCapabilitiesView.tsx",
      "src/components/CapabilitiesView.tsx",
      "src/components/CapabilityResultViewer.tsx",
      "src/components/ProjectPreviewView.tsx",
      "src/components/StudioSettingsView.tsx",
      "src/components/settings/CapabilityMatrixPanel.tsx",
      "src/components/settings/ThemePickerSection.tsx",
      "src/components/StudioGlobalBoardView.tsx",
      "src/components/WorkflowsView.tsx",
      "src/components/GameCreatorStudioView.tsx",
      "src/components/UsersRbacView.tsx",
      "src/components/NodesAndGovernanceView.tsx",
      "src/components/v3/inbox/TurnBasedInboxView.tsx",
      "src/components/v3/pages/InboxCardsView.tsx",
      "src/components/v3/pages/PageHeader.tsx",
      "src/components/v3/shell/V1SettingsSidebar.tsx",
      "src/styles/v3/shell.css",
      "src/styles/v3/inbox.css",
      "src/styles/v3/preview-team-v2.css",
      "src/styles/v3/pages.css",
      "src/styles/v3/settings.css",
    ];

    const decimalPxRe = /(?:text-\[|font-size\s*:\s*)\d+\.\d+px/g;
    const tinyPxRe = /(?:text-\[|font-size\s*:\s*)(?:[0-9]|10)px/g;
    const backdropRe = /backdrop-filter/gi;
    const bannedCopyRe = /团队与机器人|143\/144/g;
    const emojiRe = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu;

    const violations: string[] = [];
    for (const rel of ownedFiles) {
      if (!fs.existsSync(path.join(WEB_ROOT, rel))) continue;
      const raw = readSrc(rel);
      const stripped = raw.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
      if (backdropRe.test(stripped)) violations.push(`${rel}: backdrop-filter`);
      backdropRe.lastIndex = 0;
      const dec = stripped.match(decimalPxRe);
      if (dec) violations.push(`${rel}: decimal px (${dec.slice(0, 3).join(",")})`);
      const tiny = stripped.match(tinyPxRe);
      if (tiny) violations.push(`${rel}: <11px font (${tiny.slice(0, 3).join(",")})`);
      const copy = stripped.match(bannedCopyRe);
      if (copy) violations.push(`${rel}: banned copy (${copy.join(",")})`);
      if (rel.endsWith("GameCreatorStudioView.tsx")) {
        const em = stripped.match(emojiRe);
        if (em) violations.push(`${rel}: native emoji (${Array.from(new Set(em)).join("")})`);
      }
    }

    expect(violations).toEqual([]);

    // Confirm MemberProfileRightDockPane uses --page-canvas (never --gs-sidebar)
    expect(readSrc("src/components/right-dock/MemberProfileRightDockPane.tsx")).not.toContain(
      "bg-[var(--gs-sidebar)]",
    );
    // Confirm Track 1 handoff fixes
    expect(readSrc("src/components/right-dock/execution-pane-shared.tsx")).toContain(
      'projectViewMode === "comm"',
    );
    expect(readSrc("src/components/v3/dock/RightDockEmptyState.tsx")).not.toContain(
      "最右侧常驻工具栏",
    );
    expect(readSrc("src/components/team/ProjectTeamPanel.tsx")).not.toContain(
      "LazyProjectCapabilitiesView",
    );
    expect(readSrc("src/components/v3/global/GlobalOverviewView.tsx")).not.toContain(
      "global-studio-tools-bar",
    );
  });

  it("W4b/C3: FileDiff & CreativePlan ↗ promote and close tab; CreativePlan hides inline 宽屏批注", async () => {
    mockOpenTaskReport.mockClear();
    mockOpenCreativeReport.mockClear();
    mockCloseRightDockTab.mockClear();
    resetMockStudio({ rightDockOpen: true });

    vi.spyOn(api, "getTaskReportDiffFiles").mockResolvedValue({
      taskId: "tkt-diff-1",
      baseSha: "abc",
      headSha: "def",
      files: [{ path: "src/foo.ts", status: "modified", additions: 2, deletions: 1 }],
    } as never);
    vi.spyOn(api, "getTaskReportFileDiff").mockResolvedValue({
      taskId: "tkt-diff-1",
      path: "src/foo.ts",
      patch: "@@ -1 +1 @@\n-a\n+b",
      truncated: false,
      binary: false,
    } as never);
    vi.spyOn(api, "getProjectTaskReport").mockResolvedValue({
      report: {
        taskId: "tkt-diff-1",
        projectId: TEST_PROJECT.id,
        title: "Diff 测试任务",
        status: "done",
        workItemId: "wi-99",
        implementation: { changedFiles: [] },
      },
    } as never);
    vi.spyOn(api, "getExplorePlan").mockResolvedValue({
      plan: {
        id: "plan-c3-51",
        projectId: TEST_PROJECT.id,
        title: "战斗系统方案草案",
        summary: "草案摘要",
        proposalMd: "## 草案\n\n核心战斗方案草案内容。",
        lane: "L3_tech_explore",
        status: "ready",
        revision: 1,
        revisions: [],
        tasks: [],
        openQuestions: [],
        revising: false,
        latestExplorerNote: "",
        goals: [],
        nonGoals: [],
        lockedDecisions: [],
        defaultAssumptions: [],
        visualAnchorRefs: [],
        acceptanceCriteria: [],
        writeScopeWarnings: [],
        expandedTicketIds: [],
        createdAt: NOW,
        updatedAt: NOW,
      },
      expandedTickets: [],
    } as never);

    const diffTab = {
      id: "tab-diff-promote",
      kind: "file_diff" as const,
      singletonKey: null,
      payload: { projectId: TEST_PROJECT.id, taskId: "tkt-diff-1", filePath: "src/foo.ts" },
      openedAt: NOW,
    };
    resetMockStudio({
      rightDockOpen: true,
      rightDockTabs: [diffTab],
      activeRightDockTabId: diffTab.id,
      activeRightDockTab: diffTab,
    });
    const { unmount: u1 } = render(
      <ToastProvider>
        <RightDockHost inShellCard />
      </ToastProvider>,
    );
    await screen.findByTestId("right-dock-file-diff-pane");
    // Single tab keeps right-dock-refresh inline in header
    expect(screen.getByTestId("right-dock-refresh")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("right-dock-open-in-main"));
    expect(mockOpenTaskReport).toHaveBeenCalledWith("tkt-diff-1", TEST_PROJECT.id, {
      navigationMode: "drill",
      target: "center",
      workItemId: "wi-99",
    });
    expect(mockCloseRightDockTab).toHaveBeenCalledWith(diffTab.id);
    u1();

    mockCloseRightDockTab.mockClear();
    const planTab = {
      id: "tab-plan-promote",
      kind: "creative_plan" as const,
      singletonKey: null,
      payload: { projectId: TEST_PROJECT.id, planId: "plan-c3-51" },
      openedAt: NOW,
    };
    vi.spyOn(api, "getProjectHarnessState").mockResolvedValue({
      plans: [
        {
          id: "plan-c3-51",
          projectId: TEST_PROJECT.id,
          title: "战斗系统方案草案",
          summary: "草案摘要",
          proposalMd: "## 草案\n\n核心战斗方案草案内容。",
          lane: "L3_tech_explore",
          status: "ready",
          revision: 1,
          revisions: [],
          tasks: [],
          openQuestions: [],
          revising: false,
          latestExplorerNote: "",
          goals: [],
          nonGoals: [],
          lockedDecisions: [],
          defaultAssumptions: [],
          visualAnchorRefs: [],
          acceptanceCriteria: [],
          writeScopeWarnings: [],
          expandedTicketIds: [],
          createdAt: NOW,
          updatedAt: NOW,
        },
      ],
      activePlan: null,
      expandedTicketsByPlanId: {},
    } as never);
    resetMockStudio({
      rightDockOpen: true,
      rightDockTabs: [planTab],
      activeRightDockTabId: planTab.id,
      activeRightDockTab: planTab,
    });
    render(
      <ToastProvider>
        <RightDockHost inShellCard />
      </ToastProvider>,
    );
    const planPane = await screen.findByTestId("right-dock-creative-plan-pane");
    await waitFor(() => {
      expect(planPane.textContent).not.toContain("正在加载创意方案");
    }, { timeout: 3000 });
    expect(within(planPane).getByText("战斗系统方案草案")).toBeInTheDocument();
    expect(within(planPane).queryByText("宽屏批注")).toBeNull();
    fireEvent.click(screen.getByTestId("right-dock-open-in-main"));
    expect(mockOpenCreativeReport).toHaveBeenCalledWith("plan-c3-51", TEST_PROJECT.id, {
      mode: "fullpage",
      navigationMode: "drill",
    });
    expect(mockCloseRightDockTab).toHaveBeenCalledWith(planTab.id);
  });

  it("W4b: NeedsYouQueuePane filters snoozedIds and pendingHiddenIds and closes tab on ↗", async () => {
    resetSnoozedInboxIdsForTests();
    resetPendingHiddenInboxIdsForTests();
    mockNeedsYouItems.length = 0;
    mockNeedsYouItems.push(
      {
        id: "ny-visible",
        source: "gate",
        projectId: TEST_PROJECT.id,
        projectName: TEST_PROJECT.name,
        title: "可见待拍板",
        summary: "请审批",
        severity: "high",
        createdAt: NOW,
        options: [{ value: "approve", label: "批准", tone: "primary" }],
        respond: vi.fn(async () => undefined),
      },
      {
        id: "ny-snoozed",
        source: "gate",
        projectId: TEST_PROJECT.id,
        projectName: TEST_PROJECT.name,
        title: "已推迟幽灵项",
        summary: "不应显示",
        severity: "normal",
        createdAt: NOW,
        options: [],
        respond: vi.fn(async () => undefined),
      },
      {
        id: "ny-hidden",
        source: "gate",
        projectId: TEST_PROJECT.id,
        projectName: TEST_PROJECT.name,
        title: "待撤销隐藏项",
        summary: "不应显示",
        severity: "normal",
        createdAt: NOW,
        options: [],
        respond: vi.fn(async () => undefined),
      },
    );
    snoozeInboxItem("ny-snoozed");
    addPendingHiddenInboxId("ny-hidden");
    mockCloseRightDockTab.mockClear();

    const nyTab = {
      id: "tab-ny",
      kind: "needs_you_queue" as const,
      singletonKey: "needs_you_queue",
      payload: {},
      openedAt: NOW,
    };
    resetMockStudio({
      rightDockOpen: true,
      rightDockTabs: [nyTab],
      activeRightDockTabId: nyTab.id,
      activeRightDockTab: nyTab,
    });

    try {
      render(
        <ToastProvider>
          <RightDockHost inShellCard />
        </ToastProvider>,
      );
      expect(await screen.findByText("可见待拍板")).toBeInTheDocument();
      expect(screen.queryByText("已推迟幽灵项")).toBeNull();
      expect(screen.queryByText("待撤销隐藏项")).toBeNull();
      fireEvent.click(screen.getByTestId("right-dock-open-in-main"));
      expect(mockCloseRightDockTab).toHaveBeenCalledWith(nyTab.id);
    } finally {
      mockNeedsYouItems.length = 0;
      resetSnoozedInboxIdsForTests();
      resetPendingHiddenInboxIdsForTests();
    }
  });

  it("C3-#21 & C3-#52: ExecutionTraceNetworkView uses single category dropdown and CapabilityResultViewer compact hides Copy CLI & cycles backdrop", async () => {
    const trace = {
      projectId: TEST_PROJECT.id,
      generatedAt: NOW,
      selectedBatchId: "cap-1",
      coordinator: {
        status: "done",
        agentId: "claude",
        effectiveModelLabel: "Opus",
        modelSource: "default",
      },
      batches: [],
      nodes: [
        {
          id: "n-sup",
          kind: "supervisor",
          label: "项目总控",
          roleLabel: "总控",
          status: "done",
        },
      ],
      edges: [],
      steps: [
        {
          id: "st-dispatch",
          kind: "worker_started",
          source: "persisted",
          timestamp: NOW,
          actorId: "n-sup",
          actorLabel: "项目总控",
          actorRole: "总控",
          title: "派发粒子特效任务",
          detailMd: null,
          agentId: "claude",
          effectiveModelLabel: null,
          modelTier: null,
          targetId: null,
          targetLabel: null,
          jobId: "job-1",
        },
        {
          id: "st-report",
          kind: "worker_completed",
          source: "persisted",
          timestamp: NOW + 1000,
          actorId: "n-sup",
          actorLabel: "项目总控",
          actorRole: "总控",
          title: "交付验收完成步骤",
          detailMd: null,
          agentId: "claude",
          effectiveModelLabel: null,
          modelTier: null,
          targetId: null,
          targetLabel: null,
          jobId: "job-1",
        },
      ],
    };

    const { unmount } = render(
      <ExecutionTraceNetworkView
        trace={trace as never}
        loading={false}
        error={null}
        scope="all"
        selectedBatchId="cap-1"
        onSelectBatch={vi.fn()}
        onRefresh={vi.fn()}
        onOpenJobReport={vi.fn()}
        onOpenJobLogs={vi.fn()}
      />,
    );
    expect(screen.queryByRole("tablist", { name: "筛选执行步骤类别" })).toBeNull();
    const filterBtn = screen.getByTestId("trace-step-category-filter");
    fireEvent.click(filterBtn);
    fireEvent.click(await screen.findByTestId("trace-step-filter-report"));
    expect(screen.getByText("交付验收完成步骤")).toBeInTheDocument();
    expect(screen.queryByText("派发粒子特效任务")).toBeNull();
    unmount();

    render(
      <CapabilityResultViewer
        compact={true}
        result={{
          ok: true,
          slug: "gs-vfx-unity-authoring",
          actionId: "render",
          command: "gs vfx render",
          exitCode: 0,
          durationMs: 120,
          stdout: "",
          stderr: "",
          data: {},
          artifacts: [
            {
              kind: "image",
              name: "filmstrip.png",
              relPath: "artifacts/filmstrip.png",
              url: "/sandbox/filmstrip.png",
            },
          ],
          viewerHint: "vfx_filmstrip",
        } as never}
      />,
    );
    expect(screen.queryByText("复制 CLI")).toBeNull();
    const bgToggle = screen.getByTestId("vfx-filmstrip-backdrop-toggle");
    expect(bgToggle).toHaveAttribute("aria-label", expect.stringContaining("暗底"));
    fireEvent.click(bgToggle);
    expect(bgToggle).toHaveAttribute("aria-label", expect.stringContaining("亮底"));
    fireEvent.click(bgToggle);
    expect(bgToggle).toHaveAttribute("aria-label", expect.stringContaining("网格"));
    fireEvent.click(bgToggle);
    expect(bgToggle).toHaveAttribute("aria-label", expect.stringContaining("暗底"));
  });
});

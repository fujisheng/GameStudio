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

vi.mock("../src/lib/v3/workspace-context", () => ({
  useOptionalWorkspaceV3: () => ({
    enterProjectBoard: mockEnterProjectBoard,
    enterProjectComm: mockEnterProjectComm,
    getProjectTeamSection: () => "members",
    setProjectTeamSection: vi.fn(),
    openGlobalOverview: vi.fn(),
    globalFilter: "all",
    setGlobalFilter: vi.fn(),
    needsYouCount: 0,
    needsYouItems: [],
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

    expect(screen.getByTestId("right-dock-open-in-main")).toBeInTheDocument();
    expect(screen.getByTestId("right-dock-refresh")).toBeInTheDocument();
    expect(screen.getByTestId("right-dock-more-menu-trigger")).toBeInTheDocument();
    expect(screen.getByTestId("right-dock-close-btn")).toBeInTheDocument();

    const activeCloseBtn = screen.getByTestId(`right-dock-tab-close-${tab1.id}`);
    expect(activeCloseBtn.className).toContain("w-[24px]");
    expect(activeCloseBtn.className).toContain("opacity-75");
    expect(activeCloseBtn.className).toContain("pointer-events-auto");

    const inactiveCloseBtn = screen.getByTestId(`right-dock-tab-close-${tab2.id}`);
    expect(inactiveCloseBtn.className).toContain("opacity-0");
    expect(inactiveCloseBtn.className).toContain("pointer-events-none");

    // Clicking shell open-in-main promotes knowledge_doc to center editor and closes this tab
    fireEvent.click(screen.getByTestId("right-dock-open-in-main"));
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
    expect(screen.getByTestId("image-viewer-floating-bar")).toBeInTheDocument();
    expect(screen.getByTestId("image-viewer-zoom-level")).toBeInTheDocument();
    expect(screen.getByTestId("image-viewer-send-to-chat")).toBeInTheDocument();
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
});

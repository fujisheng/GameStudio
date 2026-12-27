import fs from "node:fs";
import path from "node:path";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  RightDockShellBridgeProvider,
  useRightDockShellRegistry,
} from "../src/components/right-dock/RightDockShellBridge";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  BUILTIN_STUDIO_PLUGIN_MANIFESTS,
  type BotTurn,
  type OrgGraphResponse,
  type OrgProjectCostSummary,
  type Project,
  type ProjectOrgMember,
  type Skill,
  type StudioPluginRecord,
} from "@gamestudio/protocol";

const NOW = Date.UTC(2026, 11, 25, 12, 0, 0);

const SAMPLE_WEB_PROJECT: Project = {
  id: "p-web",
  slug: "neon-dash",
  name: "霓虹冲刺",
  description: "Web 原型预览项目",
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

const SAMPLE_MEMBER: ProjectOrgMember = {
  id: "pm-dir",
  projectId: "p-web",
  memberId: "bot-dir",
  kind: "bot",
  slug: "director",
  displayName: "林总监",
  userId: null,
  orgRole: "director",
  title: "项目主管",
  reportsToMemberId: null,
  permissions: {
    message: true,
    edit_items: true,
    claim: true,
    plan_schedule: true,
    manage_timeline: true,
    assign: true,
    dispatch: true,
    approve_merge: false,
    approve_gate: false,
    manage_org: true,
    edit_charter: false,
    memory_review: false,
    memory_admin: false,
    budget: false,
    template_manage: false,
    template_use: true,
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
  projectId: "p-web",
  orgMode: "team",
  multiBotEnabled: true,
  limits: {
    maxOrgDepth: 2,
    maxBots: 6,
    currentDepth: 1,
    currentBots: 1,
    dailyBudgetUsd: 5,
    allowR2CodeSummary: false,
  },
  roots: ["bot-dir"],
  edges: [],
  escalationPaths: {},
  nodes: [
    {
      memberId: "bot-dir",
      slug: "director",
      displayName: "林总监",
      kind: "bot",
      orgRole: "director",
      title: "项目主管",
      enabled: true,
      avatar: {},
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
      todayTokens: 1200,
      todayCostUsd: 0.08,
      dailyTurnsLimit: 100,
      dailyTokensLimit: 200000,
      dailyUsdLimit: 5,
    },
  ],
};

const SAMPLE_COSTS: OrgProjectCostSummary = {
  projectId: "p-web",
  windowDays: 7,
  sinceTs: NOW - 7 * 86_400_000,
  coordinationTurns: 2,
  heldTurns: 0,
  coordinationTokens: 1200,
  coordinationCostUsd: 0.08,
  executionTokens: 2000,
  executionCostUsd: 0.14,
  totalCostUsd: 0.22,
  overheadRatioPct: 36.4,
  dailyBudgetUsd: 5,
  byMember: [
    {
      memberId: "bot-dir",
      displayName: "林总监",
      kind: "bot",
      turnCount: 2,
      heldCount: 0,
      coordinationTokens: 1200,
      coordinationCostUsd: 0.08,
      executionTokens: 2000,
      executionCostUsd: 0.14,
      totalCostUsd: 0.22,
    },
  ],
  byItem: [],
  heldByReason: {},
};

const SAMPLE_TURN: BotTurn = {
  id: "turn-b3-1",
  projectId: "p-web",
  memberId: "bot-dir",
  memberDisplayName: "林总监",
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
  outputTokens: 400,
  totalTokens: 1200,
  estimatedCostUsd: 0.08,
  toolCallCount: 0,
  durationMs: 280,
  startedAt: NOW,
  endedAt: NOW + 280,
  createdAt: NOW,
  updatedAt: NOW + 280,
};

const SAMPLE_SKILL: Skill = {
  id: "cap-b3-ui",
  slug: "gs-web-game-ui-and-anti-slop",
  scope: "project",
  projectId: "p-web",
  name: "Web 游戏 UI 规范",
  description: "事件驱动 HUD 与 Anti-AI-Slop 红线",
  version: 1,
  contentMd: "# Web 游戏 UI 规范",
  bundlePath: null,
  contentHash: "h-b3",
  requiredTools: [],
  requiredLocks: [],
  category: "art",
  preferredAgentId: null,
  checklist: [],
  expectedOutputs: [],
  sourceKind: "builtin",
  sourcePath: null,
  tags: ["ui"],
  engines: ["web"],
  taskTypes: ["frontend_ui"],
  genres: [],
  license: "MIT",
  upstream: "GameStudio",
  status: "active",
  toolScripts: [],
  externalTools: [],
  createdAt: NOW,
  updatedAt: NOW,
};

function makeBuiltinRecords(): StudioPluginRecord[] {
  return BUILTIN_STUDIO_PLUGIN_MANIFESTS.map((manifest) => ({
    manifest,
    installed: true,
    enabled: true,
    status: "active",
    config: {},
    installedAt: NOW,
    updatedAt: NOW,
  }));
}

const mockOpenRightDockPane = vi.fn();
const mockOpenProjectView = vi.fn();
const mockEnterProjectComm = vi.fn();
const mockEnterProjectBoard = vi.fn();
const mockSetProjectTeamSection = vi.fn();
const mockOpenSettings = vi.fn();
const mockBumpOrgMembersVersion = vi.fn();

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
      permissions: [
        "view",
        "discuss",
        "task_manage",
        "review_approve",
        "project_manage",
        "governance_manage",
        "capability_manage",
        "user_manage",
      ],
      projectAccess: [],
      createdAt: NOW,
      updatedAt: NOW,
    },
    producerMemberId: "m-owner",
    currentMemberId: "m-owner",
    members: [],
    projects: [SAMPLE_WEB_PROJECT],
    selectedProjectId: SAMPLE_WEB_PROJECT.id,
    activeTab: "chat",
    projectViewMode: "team",
    studioPlugins: makeBuiltinRecords(),
    openProjectView: mockOpenProjectView,
    openRightDockPane: mockOpenRightDockPane,
    openSettings: mockOpenSettings,
    setActiveTab: vi.fn(),
    setProjectViewMode: vi.fn(),
    openExecutionDrawer: vi.fn(),
    setActiveCapabilityRun: vi.fn(),
    selectedCapabilityId: null,
    setSelectedCapabilityId: vi.fn(),
    capabilitiesMobilePane: "list",
    setCapabilitiesMobilePane: vi.fn(),
    enterMobileSubPane: vi.fn(),
    exitMobileSubPane: vi.fn(),
    refreshCatalog: vi.fn(async () => undefined),
    bumpOrgMembersVersion: mockBumpOrgMembersVersion,
    orgMembersVersionByProject: { [SAMPLE_WEB_PROJECT.id]: 0 },
    orgTurnsVersionByProject: { [SAMPLE_WEB_PROJECT.id]: 0 },
    dispatchVersionByProject: { [SAMPLE_WEB_PROJECT.id]: 0 },
    skills: [SAMPLE_SKILL],
    roles: [],
    can: () => true,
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
    enterProjectBoard: mockEnterProjectBoard,
    getProjectTeamSection: () => "members",
    setProjectTeamSection: mockSetProjectTeamSection,
    openGlobalOverview: vi.fn(),
    globalFilter: "all",
    needsYouCount: 0,
    pinnedProjectIds: [],
  }),
}));

import { api } from "../src/lib/api";
import { ProjectPreviewView } from "../src/components/ProjectPreviewView";
import { GamePreviewRightDockPane } from "../src/components/right-dock/GamePreviewRightDockPane";
import { ProjectTeamPanel } from "../src/components/team/ProjectTeamPanel";

const WEB_ROOT = path.resolve(__dirname, "..");

describe("Multica UI v2 Track B3 — Game Preview & Team 6 Sub-Tabs", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetStudioState();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("<html><body>ok</body></html>", { status: 200 })),
    );
    vi.spyOn(api, "getProjectDispatch").mockResolvedValue({
      thread: {
        id: "th-web",
        projectId: SAMPLE_WEB_PROJECT.id,
        status: "idle",
        activeGoal: "",
        orcaRepoPath: "/Volumes/FData/demo/neon-dash",
        updatedAt: NOW,
      },
      messages: [],
      jobs: [],
      decisions: [],
      screenshots: [],
    } as never);
    vi.spyOn(api, "listProjectOrgMembers").mockResolvedValue({
      members: [SAMPLE_MEMBER],
      orgSettings: { orgMode: "team", autoCreateItemForL1Tickets: false },
      effectivePermissions: SAMPLE_MEMBER.permissions,
    });
    vi.spyOn(api, "listOrgMemberProposals").mockResolvedValue({ proposals: [] });
    vi.spyOn(api, "getProjectOrgGraph").mockResolvedValue(SAMPLE_GRAPH);
    vi.spyOn(api, "getProjectOrgCosts").mockResolvedValue(SAMPLE_COSTS);
    vi.spyOn(api, "listProjectBotTurns").mockResolvedValue({
      turns: [SAMPLE_TURN],
      pool: { studioActive: 0, studioMax: 4, projectActive: 0, projectMax: 2 },
    });
    vi.spyOn(api, "getProjectOrgGuardrails").mockResolvedValue({
      config: {
        maxHopCount: 4,
        maxConsecutiveBotMessagesInThread: 6,
        maxTurnsPerBotPerHour: 30,
        maxTurnsPerBotPerDay: 300,
        defaultBotDailyTokens: 200000,
        defaultBotDailyUsd: 5,
        projectDailyBudgetUsd: 5,
        maxConsecutiveEmptyTurns: 3,
        ticketFailureCircuitBreakerThreshold: 3,
        suppressBotAckOnlyMessages: true,
        botPoolProjectConcurrency: 2,
        botPoolStudioConcurrency: 4,
        defaultAllowR2CodeSummary: false,
      },
      events: [],
    });
    vi.spyOn(api, "listProjectAutomations").mockResolvedValue({ automations: [] });
    vi.spyOn(api, "listExternalChannels").mockResolvedValue({ bindings: [] });
    vi.spyOn(api, "listOrgBridgeTokens").mockResolvedValue({ tokens: [] });
    vi.spyOn(api, "listSkillsReadiness").mockResolvedValue({ items: [] });
    vi.spyOn(api, "getCapabilityDoctor").mockResolvedValue({
      checkedAt: NOW,
      hostTools: [],
      packs: [],
    });
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("1. defines preview-team-v2.css with Multica OKLCH variables, zero hex/gradient, and imports it in all Track B3 files", () => {
    const cssPath = path.join(WEB_ROOT, "src/styles/v3/preview-team-v2.css");
    expect(fs.existsSync(cssPath), "preview-team-v2.css must exist").toBe(true);
    const css = fs.readFileSync(cssPath, "utf8");
    expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(css).not.toMatch(/gradient\s*\(/i);

    for (const token of [
      "--page-canvas",
      "--surface",
      "--surface-raised",
      "--surface-hover",
      "--surface-selected",
      "--foreground",
      "--muted-foreground",
      "--border",
      "--surface-border",
      "--primary",
      "--primary-foreground",
      "--gs-ring-w",
    ]) {
      expect(css, `CSS should reference ${token}`).toContain(token);
    }

    const importers = [
      "src/components/ProjectPreviewView.tsx",
      "src/components/right-dock/GamePreviewRightDockPane.tsx",
      "src/components/team/ProjectTeamPanel.tsx",
      "src/components/team/OrgGraphPanel.tsx",
      "src/components/team/OrgMemberProposalsCard.tsx",
      "src/components/team/OrgCostAndGuardrailsPanel.tsx",
      "src/components/team/OrgAutomationsPanel.tsx",
      "src/components/team/OrgExternalChannelsPanel.tsx",
      "src/components/team/DirectorDigestCard.tsx",
      "src/components/ProjectCapabilitiesView.tsx",
    ];
    for (const rel of importers) {
      const src = fs.readFileSync(path.join(WEB_ROOT, rel), "utf8");
      expect(src, `${rel} must import preview-team-v2.css`).toContain("preview-team-v2.css");
    }
  });

  it("2. GamePreviewRightDockPane renders side-by-side by default and switches to full-width main area", async () => {
    const closeTab = vi.fn();
    const updateTab = vi.fn();
    function ShellOpenMainProbe({ tabId }: { tabId: string }) {
      const reg = useRightDockShellRegistry()[tabId];
      if (!reg?.openInMain) return null;
      return (
        <button
          type="button"
          data-testid={reg.openInMain.testId}
          data-layout-target="page"
          onClick={reg.openInMain.onClick}
        >
          {reg.openInMain.label}
        </button>
      );
    }

    render(
      <RightDockShellBridgeProvider>
        <ShellOpenMainProbe tabId="tab-preview-1" />
        <GamePreviewRightDockPane
          tab={{
            id: "tab-preview-1",
            kind: "game_preview",
            singletonKey: "game_preview",
            title: "预览 · 霓虹冲刺",
            payload: { projectId: SAMPLE_WEB_PROJECT.id, mode: null },
            openedAt: NOW,
          }}
          payload={{ projectId: SAMPLE_WEB_PROJECT.id, mode: null }}
          active={true}
          wide={false}
          openPane={mockOpenRightDockPane}
          updateTab={updateTab}
          closeTab={closeTab}
          closeDock={vi.fn()}
          toggleWide={vi.fn()}
          isMobileViewport={false}
        />
      </RightDockShellBridgeProvider>,
    );

    const preview = await screen.findByTestId("project-preview-view");
    expect(preview).toHaveAttribute("data-preview-variant", "dock");
    expect(within(preview).queryByTestId("preview-layout-mode-toggle")).toBeNull();

    const toggle = await screen.findByTestId("preview-layout-mode-toggle");
    expect(toggle).toHaveAttribute("data-layout-target", "page");

    fireEvent.click(toggle);
    expect(mockOpenProjectView).toHaveBeenCalledWith(SAMPLE_WEB_PROJECT.id, "preview", {
      navigationMode: "peer",
    });
    expect(closeTab).toHaveBeenCalled();
  });

  it("3. GamePreviewRightDockPane empty state uses gs-ring-hairline and gs-v2-preview-card", () => {
    resetStudioState({ selectedProjectId: "all", activeTab: "global_board" });
    render(
      <GamePreviewRightDockPane
        tab={{
          id: "tab-preview-empty",
          kind: "game_preview",
          singletonKey: "game_preview",
          title: "游戏预览",
          payload: { projectId: null, mode: null },
          openedAt: NOW,
        }}
        payload={{ projectId: null, mode: null }}
        active={true}
        wide={false}
        openPane={mockOpenRightDockPane}
        updateTab={vi.fn()}
        closeTab={vi.fn()}
        closeDock={vi.fn()}
        toggleWide={vi.fn()}
        isMobileViewport={false}
      />,
    );

    const empty = screen.getByTestId("game-preview-select-project-empty");
    expect(empty.className).toContain("gs-ring-hairline");
    expect(empty.className).toContain("gs-v2-preview-card");
  });

  it("4. ProjectPreviewView full-width mode switches back to side dock and supports 16:9 / 9:16 / custom presets", async () => {
    const user = userEvent.setup();
    const onSwitchToSideDock = vi.fn();
    render(
      <ProjectPreviewView
        variant="page"
        project={SAMPLE_WEB_PROJECT}
        dispatchState={null}
        loading={false}
        onRefresh={vi.fn()}
        onOpenReport={vi.fn()}
        onBackToChat={vi.fn()}
        onSwitchToSideDock={onSwitchToSideDock}
        studioPlugins={makeBuiltinRecords()}
      />,
    );

    const toggle = await screen.findByTestId("preview-layout-mode-toggle");
    expect(toggle).toHaveAttribute("data-layout-target", "dock");
    await user.click(toggle);
    expect(onSwitchToSideDock).toHaveBeenCalledTimes(1);

    const deviceTrigger = await screen.findByTestId("preview-device-dropdown-trigger");
    expect(deviceTrigger.className).toContain("gs-filter-trigger");
    await user.click(deviceTrigger);
    const menu = await screen.findByTestId("preview-device-dropdown-menu");
    expect(within(menu).getByTestId("preview-quick-preset-responsive")).toBeInTheDocument();
    expect(within(menu).getByTestId("preview-quick-preset-16-9")).toBeInTheDocument();
    expect(within(menu).getByTestId("preview-quick-preset-9-16")).toBeInTheDocument();

    await user.click(within(menu).getByTestId("preview-quick-preset-16-9"));
    await waitFor(() => {
      expect(screen.getByTestId("preview-device-dropdown-trigger")).toHaveTextContent("1920×1080");
    });

    await user.click(screen.getByTestId("preview-device-dropdown-trigger"));
    await user.click(screen.getByTestId("preview-quick-preset-9-16"));
    await waitFor(() => {
      expect(screen.getByTestId("preview-device-dropdown-trigger")).toHaveTextContent("1080×1920");
    });

    await user.click(screen.getByTestId("preview-device-dropdown-trigger"));
    const wInput = await screen.findByTestId("preview-custom-width-input");
    const hInput = await screen.findByTestId("preview-custom-height-input");
    await user.clear(wInput);
    await user.type(wInput, "1280");
    await user.clear(hInput);
    await user.type(hInput, "720");
    await user.click(screen.getByTestId("preview-custom-apply-btn"));
    await waitFor(() => {
      expect(screen.getByTestId("preview-device-dropdown-trigger")).toHaveTextContent("1280×720");
    });
  });

  it("5. ProjectTeamPanel renders 48px PageHeader, all 6 sub-tabs + skills, and preserves key actions", async () => {
    const user = userEvent.setup();
    render(<ProjectTeamPanel projectId={SAMPLE_WEB_PROJECT.id} />);

    const header = await screen.findByTestId("team-page-header");
    expect(header.className).toContain("gs-v2-team-header");
    expect(document.body.textContent).not.toContain("团队与机器人");
    expect(screen.queryByTestId("team-tab-threads")).toBeNull();

    const subbar = screen.getByTestId("team-subtabs-bar");
    for (const id of [
      "team-tab-members",
      "team-tab-org-graph",
      "team-tab-proposals",
      "team-tab-costs",
      "team-tab-automations",
      "team-tab-channels",
    ]) {
      expect(within(subbar).getByTestId(id)).toBeInTheDocument();
    }
    // V-14: skills is a peer sidebar item (not a 7th team sub-tab)
    expect(within(subbar).queryByTestId("team-tab-skills")).toBeNull();

    const memberCard = await screen.findByTestId("team-member-card-bot-dir");
    expect(memberCard.className).toContain("gs-ring-hairline");
    // P2-02: Remove and Save-as-template actions live inside the ⋯ overflow menu, not inline red buttons
    expect(within(memberCard).queryByTestId("member-remove-btn-bot-dir")).toBeNull();
    await user.click(within(memberCard).getByTestId("member-card-more-bot-dir"));
    expect(await screen.findByTestId("member-card-menu-bot-dir")).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "另存模板" })).toBeInTheDocument();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByTestId("member-card-menu-bot-dir")).toBeNull();

    // Preserve header actions (org-mode toggle lives inside team ⋯ overflow menu in UI v3)
    expect(screen.getByTestId("team-goto-comm-btn")).toBeInTheDocument();
    expect(screen.getByTestId("team-open-add-member-btn")).toBeInTheDocument();
    expect(screen.getByTestId("team-overflow-menu-trigger")).toBeInTheDocument();

    // Open member profile in right dock
    await user.click(screen.getByTestId("member-open-profile-bot-dir"));
    expect(mockOpenRightDockPane).toHaveBeenCalledWith({
      kind: "member_profile",
      payload: {
        projectId: SAMPLE_WEB_PROJECT.id,
        memberId: "bot-dir",
        initialTab: "profile",
      },
    });

    // Switch through all remaining sub-tabs
    await user.click(screen.getByTestId("team-tab-org-graph"));
    const orgGraph = await screen.findByTestId("org-graph-panel");
    expect(orgGraph).toBeInTheDocument();
    expect(orgGraph.querySelectorAll(".gs-v2-chip")).toHaveLength(0);
    expect(orgGraph.querySelectorAll(".gs-v2-btn-ghost")).toHaveLength(0);
    expect(within(orgGraph).getByTestId("org-graph-pause-bot-dir").className).toContain("gs-icon-action-btn");
    expect(within(orgGraph).getByTestId("org-graph-profile-bot-dir").className).toContain("gs-icon-action-btn");
    expect(mockSetProjectTeamSection).toHaveBeenCalledWith(SAMPLE_WEB_PROJECT.id, "org_graph");

    await user.click(screen.getByTestId("team-tab-proposals"));
    expect(await screen.findByTestId("org-member-proposals-card")).toBeInTheDocument();
    expect(mockSetProjectTeamSection).toHaveBeenCalledWith(SAMPLE_WEB_PROJECT.id, "proposals");

    await user.click(screen.getByTestId("team-tab-costs"));
    expect(await screen.findByTestId("turns-cost-trend-panel")).toBeInTheDocument();
    expect(await screen.findByTestId("org-cost-guardrails-panel")).toBeInTheDocument();
    expect(mockSetProjectTeamSection).toHaveBeenCalledWith(SAMPLE_WEB_PROJECT.id, "costs");

    await user.click(screen.getByTestId("team-tab-automations"));
    expect(await screen.findByTestId("org-automations-panel")).toBeInTheDocument();
    expect(mockSetProjectTeamSection).toHaveBeenCalledWith(SAMPLE_WEB_PROJECT.id, "automations");

    await user.click(screen.getByTestId("team-tab-channels"));
    expect(await screen.findByTestId("org-external-channels-panel")).toBeInTheDocument();
    expect(mockSetProjectTeamSection).toHaveBeenCalledWith(SAMPLE_WEB_PROJECT.id, "channels");
  });
});

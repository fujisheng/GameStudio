import fs from "node:fs";
import path from "node:path";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type BotTurn, BUILTIN_STUDIO_PLUGIN_MANIFESTS, type OrgGraphResponse, type OrgProjectCostSummary, type Project, type ProjectOrgMember, type Skill, type StudioPluginRecord } from "@gamestudio/protocol";
import { api, ApiError } from "../src/lib/api";
import { TeamCol2Panel } from "../src/components/v3/shell/col2/TeamCol2Panel";
import { PreviewCol2Panel } from "../src/components/v3/shell/col2/PreviewCol2Panel";
import { ProjectCapabilitiesView } from "../src/components/ProjectCapabilitiesView";
import { ProjectTeamPanel } from "../src/components/team/ProjectTeamPanel";
import { OrgGraphPanel } from "../src/components/team/OrgGraphPanel";
import { ProjectPreviewView } from "../src/components/ProjectPreviewView";
import { ProjectSwitcherPopover } from "../src/components/v3/shell/ProjectSwitcherPopover";
import { ToastProvider } from "../src/components/ui/Toast";
import { resetTeamCol2StoreForTests } from "../src/lib/v3/team-col2-store";
import { resetPreviewCol2StoreForTests } from "../src/lib/v3/preview-col2-store";
import { RightDockShellBridgeProvider, useRightDockShellRegistry } from "../src/components/right-dock/RightDockShellBridge";
import { GamePreviewRightDockPane } from "../src/components/right-dock/GamePreviewRightDockPane";
import { QuickTriageView } from "../src/components/QuickTriageView";
import { InboxView } from "../src/components/InboxView";
import { ProjectKnowledgeBaseView } from "../src/components/ProjectKnowledgeBaseView";
import { ProjectTaskReportsView } from "../src/components/ProjectTaskReportsView";
import { CreateProjectModal } from "../src/components/CreateProjectModal";
import { LaunchWorkflowModal, WorkflowsView } from "../src/components/WorkflowsView";
import { NodesAndGovernanceView } from "../src/components/NodesAndGovernanceView";
import { TurnExecutionStatusCard } from "../src/components/TurnExecutionStatusCard";
import { buildDailyTurnCostBuckets, formatTurnsCostCsv, ProjectTurnsCostTrendPanel } from "../src/components/v3/pages";

const currentStudioStateRef: { current: Record<string, unknown> } = { current: {} };
const currentOpenRightDockPaneRef: { current: ReturnType<typeof vi.fn> } = { current: vi.fn() };
const workspaceV3HookRef: { current: () => Record<string, unknown> } = { current: () => ({}) };

vi.mock("../src/lib/store", () => ({
  useStudio: () => currentStudioStateRef.current,
  useOptionalStudio: () => currentStudioStateRef.current,
}));

vi.mock("../src/lib/right-dock", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/lib/right-dock")>();
  return {
    ...actual,
    useOptionalRightDockActions: () => ({
      openRightDockPane: currentOpenRightDockPaneRef.current,
    }),
  };
});

vi.mock("../src/lib/v3/workspace-context", () => ({
  useOptionalWorkspaceV3: () => workspaceV3HookRef.current(),
}));

describe("[layout-3plus1-t4-team-preview]", () => {
  beforeEach(() => {
    currentStudioStateRef.current = mockStudioState;
    currentOpenRightDockPaneRef.current = mockOpenRightDockPane;
    workspaceV3HookRef.current = () => mockV3State;
  });

  const NOW = Date.UTC(2026, 11, 26, 12, 0, 0);

  const SAMPLE_PROJECT: Project = {
    id: "p-t4",
    slug: "bubble-3d",
    name: "3DBubbleShoter",
    description: "3D 泡泡射击演示项目",
    engineType: "web",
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

  const SAMPLE_DIR: ProjectOrgMember = {
    id: "pm-dir",
    projectId: SAMPLE_PROJECT.id,
    memberId: "bot-nova",
    kind: "bot",
    slug: "nova",
    displayName: "主管 · Nova",
    userId: null,
    orgRole: "director",
    title: "总控",
    reportsToMemberId: null,
    permissions: {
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

  const SAMPLE_BOT: ProjectOrgMember = {
    ...SAMPLE_DIR,
    id: "pm-kiro",
    memberId: "bot-kiro",
    slug: "kiro",
    displayName: "玩法程 · Kiro",
    orgRole: "member",
    title: "核心逻辑",
    reportsToMemberId: "bot-nova",
  };

  const SAMPLE_GRAPH: OrgGraphResponse = {
    projectId: SAMPLE_PROJECT.id,
    orgMode: "team",
    multiBotEnabled: true,
    limits: {
      maxOrgDepth: 3,
      maxBots: 8,
      currentDepth: 2,
      currentBots: 2,
      dailyBudgetUsd: 10,
      allowR2CodeSummary: false,
    },
    roots: ["bot-nova"],
    edges: [],
    escalationPaths: {},
    nodes: [
      {
        memberId: "bot-nova",
        slug: "nova",
        displayName: "主管 · Nova",
        kind: "bot",
        orgRole: "director",
        title: "总控",
        enabled: true,
        avatar: {},
        reportsToMemberId: null,
        depth: 0,
        childrenIds: ["bot-kiro"],
        botStatus: "idle",
        pausedReason: null,
        readScopeTier: "R1",
        autonomy: "key_decisions",
        activeWorkItemsCount: 2,
        activeTicketsCount: 1,
        todayTurns: 5,
        todayTokens: 3200,
        todayCostUsd: 0.12,
        dailyTurnsLimit: 100,
        dailyTokensLimit: 200000,
        dailyUsdLimit: 5,
      },
      {
        memberId: "bot-kiro",
        slug: "kiro",
        displayName: "玩法程 · Kiro",
        kind: "bot",
        orgRole: "member",
        title: "核心逻辑",
        enabled: true,
        avatar: {},
        reportsToMemberId: "bot-nova",
        depth: 1,
        childrenIds: [],
        botStatus: "running",
        pausedReason: null,
        readScopeTier: "R1",
        autonomy: "full_auto",
        activeWorkItemsCount: 1,
        activeTicketsCount: 1,
        todayTurns: 3,
        todayTokens: 1800,
        todayCostUsd: 0.06,
        dailyTurnsLimit: 100,
        dailyTokensLimit: 200000,
        dailyUsdLimit: 5,
      },
    ],
  };

  const SKILL_PROJ_ART: Skill = {
    id: "sk-proj-art",
    slug: "bubble-vfx-shader",
    scope: "project",
    projectId: SAMPLE_PROJECT.id,
    name: "泡泡着色器规范",
    description: "项目专属 VFX 着色器规范",
    version: 1,
    contentMd: "# 泡泡着色器规范\n\n保持移动端 DrawCall 低位。",
    bundlePath: null,
    contentHash: "h1",
    requiredTools: [],
    requiredLocks: [],
    category: "art",
    preferredAgentId: null,
    checklist: [],
    expectedOutputs: [],
    sourceKind: "local_sync",
    sourcePath: ".agents/skills/bubble-vfx-shader/SKILL.md",
    tags: ["vfx"],
    engines: ["web", "unity"],
    taskTypes: ["art_audio"],
    genres: [],
    license: "MIT",
    upstream: "GameStudio",
    status: "active",
    toolScripts: [],
    externalTools: [],
    createdAt: NOW,
    updatedAt: NOW,
  };

  const SKILL_PROJ_ENG: Skill = {
    ...SKILL_PROJ_ART,
    id: "sk-proj-eng",
    slug: "bubble-physics-core",
    name: "泡泡物理核心规范",
    description: "60Hz 定点物理步进规范",
    contentMd: "# 泡泡物理核心规范\n\n固定时间步进 1/60s。",
    category: "engineering",
    taskTypes: ["coding"],
  };

  const SKILL_STUDIO: Skill = {
    ...SKILL_PROJ_ART,
    id: "sk-studio-qa",
    slug: "gs-qa-blind-review",
    scope: "studio",
    projectId: null,
    name: "独立盲审门禁",
    description: "工作室通用 QA 盲审协议",
    contentMd: "# 独立盲审门禁",
    category: "qa",
    sourceKind: "builtin",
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

  const mockCloseRightDockTab = vi.fn();

  const mockOpenProjectView = vi.fn();

  const mockOpenSettings = vi.fn();

  const mockSetActiveDomain = vi.fn();

  const mockSetTeamSubView = vi.fn();

  const mockSetProjectTeamSection = vi.fn();

  const mockEnterProjectBoard = vi.fn();

  const mockEnterProjectComm = vi.fn();

  const mockBumpOrgMembersVersion = vi.fn();

  const mockBumpProjectDispatchVersion = vi.fn();

  const mockSetSelectedCapabilityId = vi.fn();

  const mockStudioState: Record<string, unknown> = {};

  const mockV3State: Record<string, unknown> = {};

  function resetMocks(
    studioOverrides: Record<string, unknown> = {},
    v3Overrides: Record<string, unknown> = {},
  ) {
    Object.keys(mockStudioState).forEach((k) => delete mockStudioState[k]);
    Object.assign(mockStudioState, {
      user: {
        id: "u-admin",
        username: "admin",
        displayName: "林川",
        role: "admin",
        isActive: true,
        mustChangePassword: false,
        allProjects: true,
        permissions: ["view", "project_manage", "governance_manage", "capability_manage"],
        projectAccess: [],
        createdAt: NOW,
        updatedAt: NOW,
      },
      producerMemberId: "m-owner",
      currentMemberId: "m-owner",
      members: [],
      projects: [SAMPLE_PROJECT],
      selectedProjectId: SAMPLE_PROJECT.id,
      activeTab: "chat",
      projectViewMode: "team",
      studioPlugins: makeBuiltinRecords(),
      skills: [SKILL_PROJ_ART, SKILL_PROJ_ENG, SKILL_STUDIO],
      roles: [],
      rightDockOpen: false,
      rightDockTabs: [],
      activeRightDockTab: null,
      openRightDockPane: mockOpenRightDockPane,
      closeRightDockTab: mockCloseRightDockTab,
      openProjectView: mockOpenProjectView,
      openSettings: mockOpenSettings,
      setActiveTab: vi.fn(),
      setProjectViewMode: vi.fn(),
      openExecutionDrawer: vi.fn(),
      setActiveCapabilityRun: vi.fn(),
      selectedCapabilityId: null,
      setSelectedCapabilityId: mockSetSelectedCapabilityId,
      capabilitiesMobilePane: "list",
      setCapabilitiesMobilePane: vi.fn(),
      enterMobileSubPane: vi.fn(),
      exitMobileSubPane: vi.fn(),
      refreshCatalog: vi.fn(async () => undefined),
      refreshAll: vi.fn(async () => undefined),
      bumpOrgMembersVersion: mockBumpOrgMembersVersion,
      bumpProjectDispatchVersion: mockBumpProjectDispatchVersion,
      orgMembersVersionByProject: { [SAMPLE_PROJECT.id]: 0 },
      orgTurnsVersionByProject: { [SAMPLE_PROJECT.id]: 0 },
      dispatchVersionByProject: { [SAMPLE_PROJECT.id]: 0 },
      col2Open: true,
      setCol2Open: vi.fn(),
      can: () => true,
      wsStatus: "connected",
      ...studioOverrides,
    });

    Object.keys(mockV3State).forEach((k) => delete mockV3State[k]);
    Object.assign(mockV3State, {
      activeDomain: "team",
      setActiveDomain: mockSetActiveDomain,
      teamSubView: "members",
      setTeamSubView: mockSetTeamSubView,
      getProjectTeamSection: () => "members",
      setProjectTeamSection: mockSetProjectTeamSection,
      enterProjectBoard: mockEnterProjectBoard,
      enterProjectComm: mockEnterProjectComm,
      openGlobalOverview: vi.fn(),
      globalFilter: "all",
      needsYouCount: 0,
      pinnedProjectIds: [],
      ...v3Overrides,
    });
  }

  describe("Wave 2 T4 — 3+1 Team, Capabilities Drill-Down, Project Settings & Preview Stage", () => {
    const originalInnerWidth = window.innerWidth;

    beforeEach(() => {
      vi.clearAllMocks();
      resetTeamCol2StoreForTests();
      resetPreviewCol2StoreForTests();
      resetMocks();
      Object.defineProperty(window, "innerWidth", {
        configurable: true,
        writable: true,
        value: 1440,
      });
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => new Response("<html><body>ok</body></html>", { status: 200 })),
      );
      vi.spyOn(api, "listProjectOrgMembers").mockResolvedValue({
        members: [SAMPLE_DIR, SAMPLE_BOT],
        orgSettings: { orgMode: "team", autoCreateItemForL1Tickets: false },
        effectivePermissions: SAMPLE_DIR.permissions,
      });
      vi.spyOn(api, "listOrgMemberProposals").mockResolvedValue({
        proposals: [{ id: "prop-1" } as never],
      });
      vi.spyOn(api, "getProjectOrgGraph").mockResolvedValue(SAMPLE_GRAPH);
      vi.spyOn(api, "updateProjectOrgSettings").mockResolvedValue({
        orgSettings: { orgMode: "solo", autoCreateItemForL1Tickets: false },
      });
      vi.spyOn(api, "getProjectStandardization").mockResolvedValue({
        audit: {
          workspaceRoot: "/Volumes/FData/demo/bubble-3d",
          exists: true,
          isDirectory: true,
          isGitRepo: true,
          detectedEngine: "web",
          hasManifest: true,
          complianceScore: 95,
          grade: "standard",
          summary: "目录结构已符合标准规范",
          checks: [],
          protectedZones: [],
          legacyDocDirs: [],
          discoveredSkillsCount: 2,
          docStats: {
            total: 3,
            coreWikiCount: 3,
            processQuarantineCount: 0,
            historicalCount: 0,
            unclassifiedCount: 0,
            missingFrontmatterCount: 0,
          },
          classifiedDocs: [],
          backups: [],
          manifest: null,
        },
      });
      vi.spyOn(api, "listSkillsReadiness").mockResolvedValue({ items: [] });
      vi.spyOn(api, "getCapabilityDoctor").mockResolvedValue({
        checkedAt: NOW,
        hostTools: [],
        packs: [],
      });
      vi.spyOn(api, "getSkillDetail").mockImplementation(async (id) => {
        const skill = [SKILL_PROJ_ART, SKILL_PROJ_ENG, SKILL_STUDIO].find((s) => s.id === id) ?? SKILL_PROJ_ART;
        return {
          skill,
          references: [],
          readiness: {
            skillId: skill.id,
            slug: skill.slug,
            overallStatus: "ready",
            summary: "已就绪",
            tools: [],
          },
        };
      });
      vi.spyOn(api, "getProjectDispatch").mockResolvedValue({
        thread: {
          id: "th-t4",
          projectId: SAMPLE_PROJECT.id,
          status: "idle",
          activeGoal: "",
          orcaRepoPath: "/Volumes/FData/demo/bubble-3d",
          updatedAt: NOW,
        },
        messages: [],
        jobs: [
          {
            id: "job-build-1",
            taskTitle: "WebGL #42 打包与冒烟验收",
            roleLabel: "盲审QA",
            status: "completed",
            createdAt: NOW,
            endedAt: NOW,
            deliverables: [],
          },
        ],
        decisions: [],
        screenshots: [{ name: "combo-frame.png", url: "/api/shots/combo-frame.png" }],
      } as never);
    });

    afterEach(() => {
      cleanup();
      resetTeamCol2StoreForTests();
      resetPreviewCol2StoreForTests();
      Object.defineProperty(window, "innerWidth", {
        configurable: true,
        writable: true,
        value: originalInnerWidth,
      });
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
    });

    it("1. TeamCol2Panel renders 3 clean groups, header icons, '/' search, and 6px amber dot for pending proposals", async () => {
      const onOpenAddMember = vi.fn();
      const onCollapse = vi.fn();
      const { rerender } = render(
        <TeamCol2Panel
          projectId={SAMPLE_PROJECT.id}
          project={SAMPLE_PROJECT}
          onCollapse={onCollapse}
          onOpenAddMember={onOpenAddMember}
          pendingProposalsCount={1}
        />,
      );

      const panel = screen.getByTestId("col2-team-panel");
      expect(within(panel).getByText("团队与治理")).toBeInTheDocument();
      expect(within(panel).getByTestId("col2-team-add-member")).toBeInTheDocument();
      expect(within(panel).getByTestId("col2-team-skills-shortcut")).toBeInTheDocument();
      expect(within(panel).queryByTestId("sidebar-collapse-button")).toBeNull();
      expect(within(panel).getByTestId("col2-search-input")).toBeInTheDocument();

      expect(within(panel).getByTestId("col2-team-group-collab")).toHaveTextContent("团队协作");
      expect(within(panel).getByTestId("col2-team-group-capabilities")).toHaveTextContent("能力与扩展");
      expect(within(panel).getByTestId("col2-team-group-config")).toHaveTextContent("项目配置");

      for (const id of [
        "col2-team-view-members",
        "col2-team-view-org_graph",
        "col2-team-view-proposals",
        "project-view-tab-skills",
        "col2-team-view-automations",
        "col2-team-view-costs",
        "col2-team-view-channels",
        "col2-team-project-settings",
      ]) {
        expect(within(panel).getByTestId(id)).toBeInTheDocument();
      }

      const dot = await within(panel).findByTestId("col2-team-proposals-dot");
      expect(dot).toHaveAttribute("data-tone", "warning");
      expect(dot.style.width).toBe("6px");
      expect(dot.style.height).toBe("6px");
      expect(within(panel).getByTestId("col2-team-view-proposals").textContent).toBe("待审提议");

      // 0 proposals -> dot disappears
      vi.spyOn(api, "listOrgMemberProposals").mockResolvedValue({ proposals: [] });
      resetTeamCol2StoreForTests();
      rerender(
        <TeamCol2Panel
          projectId={SAMPLE_PROJECT.id}
          project={SAMPLE_PROJECT}
          onCollapse={onCollapse}
          onOpenAddMember={onOpenAddMember}
          pendingProposalsCount={0}
        />,
      );
      await waitFor(() => {
        expect(screen.queryByTestId("col2-team-proposals-dot")).toBeNull();
      });

      fireEvent.click(screen.getByTestId("col2-team-add-member"));
      expect(onOpenAddMember).toHaveBeenCalledWith(SAMPLE_PROJECT.id);
      expect(screen.queryByTestId("sidebar-collapse-button")).toBeNull();
    });

    it("2. Drills TeamCol2Panel in-place for capabilities and removes fake nested gs-split-grid on desktop", async () => {
      const user = userEvent.setup();
      render(
        <div className="flex">
          <TeamCol2Panel
            projectId={SAMPLE_PROJECT.id}
            project={SAMPLE_PROJECT}
            onCollapse={vi.fn()}
          />
          <ProjectCapabilitiesView
            projectId={SAMPLE_PROJECT.id}
            projectName={SAMPLE_PROJECT.name}
            viewMode="project"
          />
        </div>,
      );

      await user.click(screen.getByTestId("project-view-tab-skills"));
      expect(mockSetTeamSubView).toHaveBeenCalledWith("skills");

      const backBtn = await screen.findByTestId("col2-team-drill-back");
      expect(backBtn).toHaveTextContent("团队与治理");
      expect(screen.queryByTestId("col2-cap-group-categories")).toBeNull();
      expect(screen.getByTestId("col2-cap-group-list")).toBeInTheDocument();

      // Desktop Col 3 has ZERO fake nested gs-split-grid or gs-wiki-sidebar
      const capView = screen.getByTestId("project-capabilities-view");
      expect(within(capView).getByTestId("capabilities-col3-reader-wrap")).toHaveAttribute(
        "data-col2-hosted",
        "true",
      );
      expect(capView.querySelector(".gs-split-grid")).toBeNull();
      expect(capView.querySelector(".gs-wiki-sidebar")).toBeNull();

      // Selecting a skill in Col 2 syncs live to Col 3 reader
      await user.click(screen.getByTestId("col2-cap-item-bubble-physics-core"));
      await waitFor(() => {
        expect(within(capView).getByTestId("capability-detail-pane")).toHaveTextContent(
          "泡泡物理核心规范",
        );
      });

      // Filtering by category & scope via real FilterTrigger dropdown updates Col 2 list cleanly
      await user.click(screen.getByTestId("col2-cap-scope-toggle"));
      expect(await screen.findByTestId("col2-cap-filter-menu")).toBeInTheDocument();
      await user.click(screen.getByTestId("col2-cap-category-art"));
      expect(screen.getByTestId("col2-cap-item-bubble-vfx-shader")).toBeInTheDocument();
      expect(screen.queryByTestId("col2-cap-item-bubble-physics-core")).toBeNull();
      await user.click(screen.getByTestId("col2-cap-scope-toggle"));
      await user.click(await screen.findByTestId("col2-cap-scope-all"));
      await user.click(screen.getByTestId("col2-cap-scope-toggle"));
      await user.click(await screen.findByTestId("col2-cap-category-all"));
      expect(screen.getByTestId("col2-cap-item-gs-qa-blind-review")).toBeInTheDocument();

      // Back returns Col 2 to root 3 groups
      await user.click(backBtn);
      expect(await screen.findByTestId("col2-team-group-collab")).toBeInTheDocument();
      expect(screen.getByTestId("col2-team-group-capabilities")).toBeInTheDocument();
      expect(screen.getByTestId("col2-team-group-config")).toBeInTheDocument();
    });

    it("3. Routes ProjectSwitcherPopover 项目设置 inside project, hosts orgMode/structure/delete danger zone, removes DirectorDigestCard toggle, and keeps OrgGraphPanel clean", async () => {
      const user = userEvent.setup();
      const onClose = vi.fn();
      render(
        <ToastProvider>
          <ProjectSwitcherPopover
            open={true}
            projects={[SAMPLE_PROJECT]}
            activeProjectId={SAMPLE_PROJECT.id}
            pinnedProjectIds={[]}
            attentionById={{}}
            runningCountById={{}}
            onSelectProject={vi.fn()}
            onOpenAllProjects={vi.fn()}
            onOpenProjectSettings={vi.fn()}
            onCreateProject={vi.fn()}
            onClose={onClose}
          />
        </ToastProvider>,
      );

      expect(screen.getByTestId("project-switcher-popover")).toHaveAttribute("data-portal", "true");
      expect(screen.getByTestId("project-switcher-popover").parentElement).toBe(document.body);
      await user.click(screen.getByTestId("project-switcher-project-settings"));
      expect(mockSetActiveDomain).toHaveBeenCalledWith("team", {
        projectId: SAMPLE_PROJECT.id,
      });
      expect(mockSetTeamSubView).toHaveBeenCalledWith("project_settings");
      expect(mockOpenSettings).not.toHaveBeenCalled();
      expect(onClose).toHaveBeenCalled();
      cleanup();

      // Render ProjectTeamPanel in project_settings sub-view
      resetMocks({}, { teamSubView: "project_settings" });
      render(
        <ToastProvider>
          <ProjectTeamPanel projectId={SAMPLE_PROJECT.id} />
        </ToastProvider>,
      );

      const settingsView = await screen.findByTestId("team-project-settings-view");
      expect(within(settingsView).getByTestId("project-settings-org-mode-card")).toBeInTheDocument();
      expect(await within(settingsView).findByTestId("wiki-structure-panel")).toBeInTheDocument();
      expect(within(settingsView).queryByText("返回文档")).toBeNull();
      const dangerZone = within(settingsView).getByTestId("project-settings-danger-zone");
      expect(within(dangerZone).getByTestId("project-settings-delete-btn")).toHaveTextContent(
        "删除项目",
      );

      await user.click(within(settingsView).getByTestId("project-settings-org-mode-solo"));
      await waitFor(() => {
        expect(api.updateProjectOrgSettings).toHaveBeenCalledWith(SAMPLE_PROJECT.id, {
          orgMode: "solo",
        });
      });

      await user.click(within(dangerZone).getByTestId("project-settings-delete-btn"));
      expect(await screen.findByTestId("delete-project-confirm-dialog")).toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: "取消" }));

      // Verify ⋯ menu no longer offers DirectorDigestCard toggle
      await user.click(screen.getByTestId("team-overflow-menu-trigger"));
      expect(screen.queryByText(/总控日报/)).toBeNull();
      expect(screen.getByTestId("team-open-project-settings-btn")).toBeInTheDocument();
      fireEvent.keyDown(document, { key: "Escape" });

      // Switch to members tab and verify clear destructive Chinese verb 移除成员
      await user.click(screen.getByTestId("team-tab-members"));
      const botCard = await screen.findByTestId("team-member-card-bot-kiro");
      await user.click(within(botCard).getByTestId("member-card-more-bot-kiro"));
      expect(await screen.findByTestId("member-remove-btn-bot-kiro")).toHaveTextContent(
        "移除成员",
      );
      cleanup();

      // Verify OrgGraphPanel keeps 0 pills, 0 boxed buttons, 0 left accent bars
      render(<OrgGraphPanel projectId={SAMPLE_PROJECT.id} canManageOrg={true} />);
      const graph = await screen.findByTestId("org-graph-panel");
      expect(graph.querySelectorAll(".gs-v2-chip")).toHaveLength(0);
      expect(graph.querySelectorAll(".gs-v2-btn-ghost")).toHaveLength(0);
      expect(graph.querySelectorAll('[class*="border-l-2"], [class*="border-l-4"]')).toHaveLength(0);
    });

    it("4. PreviewCol2Panel syncs sources/viewports/reload with ProjectPreviewView, iconizes stage overlay controls, and enforces C1 zero dual highlight", async () => {
      const user = userEvent.setup();
      const onRefresh = vi.fn();
      const onBackToChat = vi.fn();
      resetMocks(
        {
          projectViewMode: "preview",
          rightDockOpen: true,
          rightDockTabs: [
            {
              id: "tab-preview-dup",
              kind: "game_preview",
              singletonKey: "game_preview",
              title: "预览",
              payload: { projectId: SAMPLE_PROJECT.id, mode: null },
              openedAt: NOW,
            },
            {
              id: "tab-trace-keep",
              kind: "trace",
              singletonKey: "trace",
              title: "协作轨迹",
              payload: { projectId: SAMPLE_PROJECT.id },
              openedAt: NOW,
            },
          ],
          activeRightDockTab: {
            id: "tab-preview-dup",
            kind: "game_preview",
            singletonKey: "game_preview",
            title: "预览",
            payload: { projectId: SAMPLE_PROJECT.id, mode: null },
            openedAt: NOW,
          },
        },
        { activeDomain: "preview" },
      );

      render(
        <div className="flex">
          <PreviewCol2Panel
            projectId={SAMPLE_PROJECT.id}
            project={SAMPLE_PROJECT}
            onCollapse={vi.fn()}
          />
          <ProjectPreviewView
            variant="page"
            project={SAMPLE_PROJECT}
            dispatchState={null}
            loading={false}
            onRefresh={onRefresh}
            onOpenReport={vi.fn()}
            onBackToChat={onBackToChat}
            studioPlugins={makeBuiltinRecords()}
          />
        </div>,
      );

      // C1: mounting center preview closes duplicate RightDock game_preview tab ONLY
      await waitFor(() => {
        expect(mockCloseRightDockTab).toHaveBeenCalledWith("tab-preview-dup");
      });
      expect(mockCloseRightDockTab).not.toHaveBeenCalledWith("tab-trace-keep");

      const col2 = screen.getByTestId("col2-preview-panel");
      expect(within(col2).getByText("游戏预览")).toBeInTheDocument();
      // Redundant controls mirroring ProjectPreviewView titlebar MUST be completely removed
      expect(within(col2).queryByTestId("col2-preview-refresh")).toBeNull();
      expect(within(col2).queryByTestId("col2-preview-screenshot")).toBeNull();
      expect(within(col2).queryByTestId("col2-preview-filter-toggle")).toBeNull();
      expect(within(col2).queryByTestId("col2-preview-group-sources")).toBeNull();
      expect(within(col2).queryByTestId("col2-preview-group-viewports")).toBeNull();

      // ONLY 验收截图 and 构建报告 groups exist
      expect(await within(col2).findByTestId("col2-preview-group-screenshots")).toHaveTextContent("验收截图");
      expect(await within(col2).findByTestId("col2-preview-group-reports")).toHaveTextContent("构建报告");

      // Hydrated screenshot & build report open RightDock C4 panes
      const shotRow = await within(col2).findByTestId("col2-preview-shot-0");
      await user.click(shotRow);
      expect(mockOpenRightDockPane).toHaveBeenCalledWith(
        expect.objectContaining({ kind: "image_viewer" }),
      );
      const reportRow = await within(col2).findByTestId("col2-preview-report-job-build-1");
      await user.click(reportRow);
      expect(mockOpenRightDockPane).toHaveBeenCalledWith(
        expect.objectContaining({ kind: "task_report" }),
      );

      // Search filters across 验收截图 & 构建报告 and shows minimalist empty state when no match
      const searchInput = within(col2).getByTestId("col2-search-input");
      await user.type(searchInput, "不存在的构建产物xyz");
      expect(await within(col2).findByTestId("col2-preview-empty")).toBeInTheDocument();
      await user.click(within(col2).getByTestId("col2-preview-reset-search"));
      expect(await within(col2).findByTestId("col2-preview-shot-0")).toBeInTheDocument();

      // Toolbar keeps flip & layout toggle; restart is removed and screenshot moves into overflow menu
      expect(screen.getByTestId("preview-viewport-flip")).toBeInTheDocument();
      expect(screen.queryByTestId("preview-restart-btn")).toBeNull();
      expect(screen.queryByTestId("preview-screenshot-btn")).toBeNull();
      expect(screen.getByTestId("preview-layout-mode-toggle")).toBeInTheDocument();

      // RightDockUtilityCluster wrapper is hidden on mobile (<lg)
      const utilityEl = screen.queryByTestId("right-dock-utility-cluster");
      if (utilityEl?.parentElement) {
        expect(utilityEl.parentElement.className).toContain("hidden");
        expect(utilityEl.parentElement.className).toContain("lg:inline-flex");
      }

      // Screenshot lives in preview-overflow-menu
      await user.click(screen.getByTestId("preview-overflow-menu-trigger"));
      const overflowMenu = await screen.findByTestId("preview-overflow-menu");
      expect(within(overflowMenu).getByTestId("preview-screenshot-btn")).toBeInTheDocument();
      await user.keyboard("{Escape}");

      // Select 16:9 from Col 3 titlebar so fullscreen overlay includes flip control
      await user.click(screen.getByTestId("preview-device-dropdown-trigger"));
      await user.click(await screen.findByTestId("preview-quick-preset-16-9"));
      await waitFor(() => {
        expect(screen.getByTestId("preview-device-dropdown-trigger")).toHaveTextContent("1920×1080");
      });

      // Fullscreen overlay controls are pure icon-only L1 buttons (zero visible text labels)
      await user.click(screen.getByTestId("preview-fullscreen-toggle"));
      const overlay = await screen.findByTestId("preview-fullscreen-controls");
      expect(overlay.className).toContain("pointer-events-none");
      for (const id of [
        "preview-fullscreen-flip",
        "preview-fullscreen-screenshot",
        "preview-fullscreen-restart",
        "preview-fullscreen-exit-floating",
      ]) {
        const btn = within(overlay).getByTestId(id);
        expect(btn.textContent?.trim()).toBe("");
        expect(btn.getAttribute("aria-label")).toBeTruthy();
        expect(btn.getAttribute("title")).toBeTruthy();
      }
    });

    it("5. renders minimalist empty state in PreviewCol2Panel with zero placeholder groups when project has no outputs", async () => {
      resetMocks({ projectViewMode: "preview" }, { activeDomain: "preview" });
      vi.spyOn(api, "getProjectDispatch").mockResolvedValue({
        thread: null,
        messages: [],
        jobs: [],
        screenshots: [],
        decisions: [],
        pendingDecisions: [],
        proposals: [],
      } as never);
      render(
        <PreviewCol2Panel
          projectId="proj-empty-preview"
          project={{ ...SAMPLE_PROJECT, id: "proj-empty-preview" }}
          onCollapse={vi.fn()}
        />,
      );
      const col2 = await screen.findByTestId("col2-preview-panel");
      expect(await within(col2).findByTestId("col2-preview-empty")).toHaveTextContent("暂无验收截图与构建报告");
      expect(within(col2).queryByTestId("col2-preview-group-screenshots")).toBeNull();
      expect(within(col2).queryByTestId("col2-preview-group-reports")).toBeNull();
      expect(within(col2).queryByTestId("col2-preview-group-sources")).toBeNull();
      expect(within(col2).queryByTestId("col2-preview-group-viewports")).toBeNull();
    });

    it("6. checks zero left accent bars and zero stray hex across T4-owned components", () => {
      const webRoot = path.resolve(__dirname, "..");
      const css = fs.readFileSync(
        path.join(webRoot, "src/styles/v3/preview-team-v2.css"),
        "utf8",
      );
      expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
      expect(css).not.toMatch(/gradient\s*\(/i);
      expect(css).not.toMatch(/border-left\s*:\s*(?:1\.[5-9]|[2-9])/i);
    });
  });
});

describe("[multica-v2-preview-team]", () => {
  beforeEach(() => {
    currentStudioStateRef.current = mockStudioState;
    currentOpenRightDockPaneRef.current = mockOpenRightDockPane;
    workspaceV3HookRef.current = () => ({
      enterProjectComm: mockEnterProjectComm,
      enterProjectBoard: mockEnterProjectBoard,
      getProjectTeamSection: () => "members",
      setProjectTeamSection: mockSetProjectTeamSection,
      openGlobalOverview: vi.fn(),
      globalFilter: "all",
      needsYouCount: 0,
      pinnedProjectIds: [],
    });
  });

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
      create_group: false,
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
});

describe("[ui-v3-secondary-pages]", () => {
  beforeEach(() => {
    currentStudioStateRef.current = mockStudioState;
    currentOpenRightDockPaneRef.current = mockOpenRightDockPane;
    workspaceV3HookRef.current = () => ({
      enterProjectComm: mockEnterProjectComm,
      openGlobalOverview: vi.fn(),
      globalFilter: "all",
      needsYouCount: 0,
      pinnedProjectIds: [],
    });
  });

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
      memory_admin: false, budget: false, template_manage: false, template_use: true, create_group: true,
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

    it("7. ProjectCapabilitiesView, OrgGraphPanel, WorkflowsView, and NodesAndGovernanceView render Quiet v3 surfaces", async () => {
      vi.spyOn(api, "listSkillsReadiness").mockResolvedValue({ items: [] });
      vi.spyOn(api, "getProjectOrgGraph").mockResolvedValue(SAMPLE_GRAPH);
      vi.spyOn(api, "listWorkflowTemplates").mockResolvedValue({ templates: [] } as never);
      vi.spyOn(api, "listWorkflowRuns").mockResolvedValue({ runs: [] } as never);

      const r1 = render(<ProjectCapabilitiesView projectId="p-star" projectName="星际幸存者" />);
      expect(screen.getByTestId("capability-card-gs-web-game-ui-and-anti-slop")).toBeTruthy();
      r1.unmount();

      const r2 = render(<OrgGraphPanel projectId="p-star" canManageOrg />);
      expect(await screen.findByTestId("org-graph-panel")).toBeTruthy();
      r2.unmount();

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
});

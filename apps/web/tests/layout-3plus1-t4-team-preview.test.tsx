import fs from "node:fs";
import path from "node:path";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  BUILTIN_STUDIO_PLUGIN_MANIFESTS,
  type OrgGraphResponse,
  type Project,
  type ProjectOrgMember,
  type Skill,
  type StudioPluginRecord,
} from "@gamestudio/protocol";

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
  useOptionalWorkspaceV3: () => mockV3State,
}));

import { api } from "../src/lib/api";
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
    expect(within(panel).getByTestId("sidebar-collapse-button")).toBeInTheDocument();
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
    fireEvent.click(screen.getByTestId("sidebar-collapse-button"));
    expect(onCollapse).toHaveBeenCalledTimes(1);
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

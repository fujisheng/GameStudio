import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type {
  MemberTemplate,
  ProjectOrgMember,
  StudioPluginRecord,
  SubscriptionUsageSummary,
} from "@gamestudio/protocol";
import { api } from "../src/lib/api";
import {
  createStudioToolPluginRegistry,
  resolveActiveStatusBarItems,
} from "../src/lib/plugins/registry";
import { searchSettingsCatalog } from "../src/lib/settings-catalog";
import { AddMemberModal } from "../src/components/team/AddMemberModal";
import { MemberTemplateEditorModal } from "../src/components/team/MemberTemplateEditorModal";
import { BottomStatusBar } from "../src/components/BottomStatusBar";
import { SubscriptionQuotaEntry } from "../src/components/SubscriptionQuotaEntry";
import { MobileNavDrawer } from "../src/components/MobileNavDrawer";
import { MobileAppHeader } from "../src/components/MobileAppHeader";

const SAMPLE_DIRECTOR: ProjectOrgMember = {
  id: "pm-dir",
  projectId: "proj-1",
  memberId: "bot-dir",
  kind: "bot",
  slug: "director",
  displayName: "总控",
  userId: null,
  orgRole: "director",
  title: "项目总控",
  reportsToMemberId: null,
  permissions: {
    message: true,
    edit_items: true,
    claim: true,
    plan_schedule: true,
    manage_timeline: false,
    assign: true,
    dispatch: true,
    approve_merge: false,
    approve_gate: false,
    manage_org: false,
    edit_charter: false,
    memory_review: false,
    memory_admin: false,
    budget: false,
    template_manage: false,
    template_use: false,
  },
  notifyPrefs: {},
  avatar: { avatarId: "bot-1", icon: "bot" },
  sourceTemplateId: null,
  sourceTemplateVersion: null,
  templateSnapshot: {},
  overrides: {},
  enabled: true,
  isActive: true,
  joinedAt: 1,
  latestTemplateVersion: null,
  hasTemplateUpdate: false,
  activeWorkItemsCount: 0,
  activeTicketsCount: 0,
  studioShared: false,
  budgetOverride: {},
  readScopeOverride: {},
};

const SAMPLE_TPL: MemberTemplate = {
  id: "tpl-design",
  slug: "game-designer",
  name: "系统策划小蓝",
  description: "负责玩法机制拆解与数值框架",
  category: "design",
  tags: [],
  kind: "bot",
  archetypeId: "specialist",
  defaultTitle: "系统策划",
  avatar: { avatarId: "bot-2", icon: "bot" },
  behaviorProfile: "specialist",
  charterMd: "专注核心循环与数值文档",
  neverRules: [],
  readScope: { tier: "R1", allowedDocGlobs: [] },
  memoryPolicy: {},
  turnModelPrefs: {},
  dispatchPrefs: {},
  recommendedSkillIds: [],
  sandboxPolicy: { allowWriteFiles: false, allowShell: false, allowDirectAssetGen: false },
  defaultPermissions: SAMPLE_DIRECTOR.permissions,
  autonomy: "key_decisions",
  budget: {},
  defaultReportingHint: "",
  acceptanceChecklist: [],
  notifyPrefs: {},
  scope: "studio",
  projectId: null,
  schemaVersion: 1,
  templateVersion: 1,
  source: "user",
  trust: "trusted",
  clonedFromTemplateId: null,
  clonedFromVersion: null,
  pluginId: null,
  extensions: {},
  isArchived: false,
  createdByUserId: null,
  createdAt: 1,
  updatedAt: 1,
};

function makeQuotaSummary(): SubscriptionUsageSummary {
  return {
    generatedAt: 1_765_000_000_000,
    dailyBudgetUsd: 10,
    overall: {
      level: "elevated",
      label: "偏高",
      ratio: 0.72,
      percent: 72,
      enabledCount: 2,
      measurableCount: 2,
      unavailableCount: 0,
      bottleneckId: "claude",
      bottleneckName: "Claude Code",
      totalTodayRuns: 12,
      totalActiveRuns: 1,
      totalTodayTokens: 45_000,
      totalTodayCostUsd: 1.25,
    },
    items: [
      {
        id: "claude",
        providerId: "claude",
        kind: "provider",
        displayName: "Claude Code",
        roles: ["coordinator"],
        planLabel: "Max",
        activeModel: "claude-sonnet-4-5",
        modelsCount: 1,
        version: "1.0.0",
        enabled: true,
        available: true,
        error: null,
        localUsage: {
          todayRuns: 8,
          cycleRuns: 8,
          activeRuns: 1,
          todayTokens: 30_000,
          cycleTokens: 30_000,
          todayCostUsd: 0.9,
          cycleCostUsd: 0.9,
          lastUsedAt: 1_765_000_000_000,
        },
        quota: {
          availability: "available",
          level: "elevated",
          levelLabel: "偏高",
          source: "provider_api",
          unit: "percent",
          used: 72,
          limit: 100,
          remaining: 28,
          ratio: 0.72,
          percent: 72,
          resetCycle: "daily",
          resetAt: 1_765_010_000_000,
          note: null,
          windows: [
            {
              id: "5h",
              label: "5小时窗口",
              usedPercent: 72,
              remainingPercent: 28,
              level: "elevated",
              levelLabel: "偏高",
              resetCycle: "rolling_5h",
              resetAt: 1_765_010_000_000,
            },
          ],
        },
      },
      {
        id: "codex",
        providerId: "codex",
        kind: "provider",
        displayName: "Codex CLI",
        roles: ["worker"],
        planLabel: "Pro",
        activeModel: null,
        modelsCount: 1,
        version: "1.0.0",
        enabled: true,
        available: true,
        error: null,
        localUsage: {
          todayRuns: 4,
          cycleRuns: 4,
          activeRuns: 0,
          todayTokens: 15_000,
          cycleTokens: 15_000,
          todayCostUsd: 0.35,
          cycleCostUsd: 0.35,
          lastUsedAt: 1_765_000_000_000,
        },
        quota: {
          availability: "available",
          level: "plenty",
          levelLabel: "充足",
          source: "local_budget",
          unit: "usd",
          used: 3.5,
          limit: 20,
          remaining: 16.5,
          ratio: 0.175,
          percent: 18,
          resetCycle: "monthly",
          resetAt: null,
          note: null,
          windows: [],
        },
      },
    ],
    quotaCooldowns: [],
  };
}

describe("Bot UX Overhaul, Flattened Quota Popover, and Plugin Bottom Status Bar", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("AddMemberModal supports picking a template card and creating a blank bot with avatar", async () => {
    vi.spyOn(api, "listMemberTemplates").mockResolvedValue({ templates: [SAMPLE_TPL] });
    vi.spyOn(api, "listOrgTemplates").mockResolvedValue({ templates: [] });
    vi.spyOn(api, "listStudioMembers").mockResolvedValue({ members: [] });
    const instantiateSpy = vi.spyOn(api, "instantiateProjectMember").mockResolvedValue({
      member: { ...SAMPLE_DIRECTOR, memberId: "bot-new", displayName: "系统策划小蓝" },
    });
    const blankSpy = vi.spyOn(api, "createBlankProjectMember").mockResolvedValue({
      member: { ...SAMPLE_DIRECTOR, memberId: "bot-blank", displayName: "音效师谐波" },
    });

    const onAdded = vi.fn();
    const onClose = vi.fn();
    render(
      <AddMemberModal
        open
        projectId="proj-1"
        projectName="星际牧场"
        existingMembers={[SAMPLE_DIRECTOR]}
        onAdded={onAdded}
        onClose={onClose}
      />,
    );

    await screen.findByTestId("add-member-template-card-game-designer");
    // Category filter uses single FilterTrigger dropdown (no 8-chip wall)
    expect(screen.getByTestId("add-member-category-filter")).toBeTruthy();
    fireEvent.click(screen.getByTestId("add-member-category-filter"));
    expect(await screen.findByTestId("add-member-category-filter-menu")).toBeTruthy();
    fireEvent.click(screen.getByTestId("add-member-category-option-human"));
    expect(screen.queryByTestId("add-member-template-card-game-designer")).toBeNull();
    fireEvent.click(screen.getByTestId("add-member-category-filter"));
    fireEvent.click(await screen.findByTestId("add-member-category-option-all"));
    fireEvent.click(await screen.findByTestId("add-member-template-card-game-designer"));
    fireEvent.click(screen.getByTestId("add-member-confirm-template-btn"));
    await waitFor(() => expect(instantiateSpy).toHaveBeenCalledTimes(1));

    // Switch to blank tab and create a bot with unified Style A avatar
    fireEvent.click(screen.getByTestId("add-member-tab-blank"));
    fireEvent.click(screen.getByTestId("add-member-avatar-studio-a-audio-1-bear-headphones"));
    fireEvent.change(screen.getByTestId("add-member-blank-name"), {
      target: { value: "音效师谐波" },
    });
    fireEvent.click(screen.getByTestId("add-member-blank-submit"));
    await waitFor(() =>
      expect(blankSpy).toHaveBeenCalledWith(
        "proj-1",
        expect.objectContaining({
          kind: "bot",
          displayName: "音效师谐波",
          avatar: expect.objectContaining({
            presetId: "studio-a-audio-1-bear-headphones",
            avatarId: "studio-a-audio-1-bear-headphones",
            icon: "bot",
          }),
        }),
      ),
    );
  });

  it("MemberTemplateEditorModal auto-derives slug without requiring raw slug input", async () => {
    const createSpy = vi.spyOn(api, "createMemberTemplate").mockResolvedValue({
      template: SAMPLE_TPL,
    });
    const onSaved = vi.fn();
    const onClose = vi.fn();
    render(
      <MemberTemplateEditorModal
        template={null}
        archetypes={[
          {
            id: "specialist",
            slug: "specialist",
            name: "专家型",
            description: "",
            baseArchetypeId: null,
            isSystem: true,
            sandboxProfile: "bot_readonly",
            allowedToolGroups: [],
            maxReadScope: "R1",
            defaultPermissions: SAMPLE_DIRECTOR.permissions,
            createdByUserId: null,
            createdAt: 1,
            archivedAt: null,
          },
        ]}
        onSaved={onSaved}
        onClose={onClose}
      />,
    );

    fireEvent.click(screen.getByTestId("tpl-editor-open-avatar-modal"));
    fireEvent.click(await screen.findByTestId("avatar-modal-preset-studio-a-engineer-1-robocat-code"));
    fireEvent.click(screen.getByTestId("avatar-modal-apply-button"));
    fireEvent.change(screen.getByTestId("tpl-editor-name-input"), {
      target: { value: "关卡脚本脉冲" },
    });
    fireEvent.click(screen.getByTestId("tpl-editor-save-btn"));

    await waitFor(() => expect(createSpy).toHaveBeenCalledTimes(1));
    const payload = createSpy.mock.calls[0]![0];
    expect(payload.slug).toBeTruthy();
    expect(payload.avatar).toEqual(
      expect.objectContaining({
        presetId: "studio-a-engineer-1-robocat-code",
        avatarId: "studio-a-engineer-1-robocat-code",
        icon: "bot",
      }),
    );
    expect(onSaved).toHaveBeenCalledTimes(1);
  });

  it("indexes members settings content (v3: templates section, legacy members alias) in searchSettingsCatalog", () => {
    expect(searchSettingsCatalog("机器人").some((m) => m.sectionId === "templates")).toBe(true);
    expect(searchSettingsCatalog("护栏").some((m) => m.sectionId === "templates")).toBe(true);
    expect(searchSettingsCatalog("跨项目").some((m) => m.sectionId === "templates")).toBe(true);
  });

  it("renders MobileNavDrawer templates entry, team subview, and director avatar without duplicate quota", () => {
    const onOpenMemberTemplates = vi.fn();
    render(
      <MobileNavDrawer
        open
        onClose={vi.fn()}
        activeTab="chat"
        projectViewMode="chat"
        effectiveProjectId="proj-1"
        projects={[
          {
            id: "proj-1",
            slug: "demo-game",
            name: "演示游戏",
            description: "",
            engineType: "unity",
            priority: 50,
            status: "active",
            defaultWorkspaceMode: "shared_locked",
            baseBranch: "main",
            gitRemote: "origin",
            artifactRetentionDays: 30,
            settings: {},
            createdAt: 1,
            updatedAt: 1,
          },
        ]}
        overviewByProjectId={new Map()}
        dagByProject={{}}
        knowledgeCountByProject={{}}
        triageCount={0}
        connectionLabel="在线"
        canManageProjects
        refreshingRuntime={false}
        isProjectSubviewUnread={() => false}
        markProjectSubviewSeen={vi.fn()}
        onOpenGlobalHome={vi.fn()}
        onOpenMemberTemplates={onOpenMemberTemplates}
        orgSummaryByProject={{ "proj-1": { count: 3, director: SAMPLE_DIRECTOR } }}
        onSelectProjectChat={vi.fn()}
        onOpenProjectView={vi.fn()}
        onRefreshRuntime={vi.fn()}
        onCreateProject={vi.fn()}
        displayName="制作人"
        username="admin"
        roleLabel="管理员"
        mustChangePassword={false}
        loadingData={false}
        accountMenuOpen={false}
        onAccountMenuOpenChange={vi.fn()}
        onOpenSettings={vi.fn()}
        onOpenAccountModal={vi.fn()}
        onRefreshAll={vi.fn()}
        onLogout={vi.fn()}
      />,
    );

    const drawer = screen.getByTestId("mobile-nav-drawer");
    expect(within(drawer).getByTestId("drawer-global-member-templates")).toBeInTheDocument();
    expect(within(drawer).getByTestId("drawer-project-demo-game-board")).toBeInTheDocument();
    expect(within(drawer).getByTestId("drawer-project-demo-game-comm")).toBeInTheDocument();
    expect(within(drawer).queryByTestId("mobile-drawer-subscription-quota-trigger")).toBeNull();
  });

  it("renders MobileAppHeader director trigger and add-bot button without duplicate quota", () => {
    const onOpenDirectorProfile = vi.fn();
    const onOpenAddMember = vi.fn();
    render(
      <MobileAppHeader
        activeTab="chat"
        projectViewMode="chat"
        settingsSection="general"
        projectName="演示游戏"
        connectionChannel="lan_direct"
        wsStatus="connected"
        triageCount={0}
        activeWorkersCount={0}
        mobileDrawerOpen={false}
        onOpenDrawer={vi.fn()}
        executionDrawerOpen={false}
        onToggleExecutionDrawer={vi.fn()}
        onOpenSettings={vi.fn()}
        displayName="制作人"
        username="admin"
        roleLabel="管理员"
        mustChangePassword={false}
        loadingData={false}
        topAccountMenuOpen={false}
        onTopAccountMenuOpenChange={vi.fn()}
        onOpenAccountModal={vi.fn()}
        onRefreshAll={vi.fn()}
        onLogout={vi.fn()}
        directorMember={SAMPLE_DIRECTOR}
        onOpenDirectorProfile={onOpenDirectorProfile}
        onOpenAddMember={onOpenAddMember}
      />,
    );

    fireEvent.click(screen.getByTestId("mobile-header-director-trigger"));
    fireEvent.click(screen.getByTestId("mobile-header-add-bot-btn"));
    expect(onOpenDirectorProfile).toHaveBeenCalledTimes(1);
    expect(onOpenAddMember).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId("mobile-subscription-quota-trigger")).toBeNull();
  });

  it("renders flattened SubscriptionQuotaEntry popover with statusbar trigger variant", () => {
    const summary = makeQuotaSummary();
    render(
      <SubscriptionQuotaEntry
        variant="statusbar"
        usage={summary}
        loading={false}
        error={null}
        open
        onOpenChange={vi.fn()}
        onRefresh={vi.fn()}
        onOpenQuotaSettings={vi.fn()}
      />,
    );

    const trigger = screen.getByTestId("subscription-quota-trigger");
    expect(trigger).toHaveTextContent("剩 28%");

    const popover = screen.getByTestId("subscription-quota-popover");
    expect(popover.querySelector(".gs-quota-windows-panel")).toBeNull();
    expect(popover.querySelector(".gs-quota-metric-tile")).toBeNull();
    expect(within(popover).getByTestId("quota-popover-summary-strip")).toBeInTheDocument();
    expect(within(popover).getByTestId("quota-item-claude")).toBeInTheDocument();
    expect(within(popover).getByTestId("quota-window-claude-5h")).toBeInTheDocument();
  });

  it("BottomStatusBar resolves & sorts enabled plugin contributions and hides disabled/desktopOnly items", () => {
    const reg = createStudioToolPluginRegistry();
    reg.register({
      id: "plugin-a",
      name: "Plugin A",
      description: "",
      priority: 50,
      statusBar: {
        id: "left-a",
        testId: "sb-left-a",
        label: "A",
        alignment: "left",
        order: 2,
        render: () => <span>Item A</span>,
      },
    });
    reg.register({
      id: "plugin-b",
      name: "Plugin B",
      description: "",
      priority: 120,
      statusBar: {
        id: "left-b",
        testId: "sb-left-b",
        label: "B",
        alignment: "left",
        desktopOnly: true,
        order: 1,
        render: () => <span>Item B</span>,
      },
    });
    reg.register({
      id: "plugin-disabled",
      name: "Disabled",
      description: "",
      priority: 200,
      statusBar: {
        id: "left-disabled",
        testId: "sb-disabled",
        label: "Disabled",
        alignment: "left",
        render: () => <span>Hidden</span>,
      },
    });

    const makePluginRecord = (
      id: string,
      name: string,
      priority: number,
      enabled: boolean,
    ): StudioPluginRecord => ({
      manifest: {
        id,
        name,
        version: "1.0.0",
        kind: "tool",
        engineTypes: [],
        priority,
        description: "",
        capabilities: [],
        source: "custom",
        author: "test",
        icon: "blocks",
        tags: [],
        defaultInstalled: true,
        defaultEnabled: true,
        removable: true,
        previewSubdirs: [],
        settingsSchema: [],
      },
      installed: true,
      enabled,
      status: enabled ? "active" : "disabled",
      config: {},
      installedAt: 1,
      updatedAt: 1,
    });
    const records: StudioPluginRecord[] = [
      makePluginRecord("plugin-a", "A", 50, true),
      makePluginRecord("plugin-b", "B", 120, true),
      makePluginRecord("plugin-disabled", "D", 200, false),
    ];

    const desktopItems = resolveActiveStatusBarItems(reg, records, { isMobile: false });
    expect(desktopItems.map((i) => i.item.id)).toEqual(["left-b", "left-a"]);

    const mobileItems = resolveActiveStatusBarItems(reg, records, { isMobile: true });
    expect(mobileItems.map((i) => i.item.id)).toEqual(["left-a"]);

    render(
      <BottomStatusBar
        usage={makeQuotaSummary()}
        loading={false}
        error={null}
        open={false}
        onOpenChange={vi.fn()}
        onRefresh={vi.fn()}
        onOpenQuotaSettings={vi.fn()}
      />,
    );
    const bar = screen.getByTestId("bottom-status-bar");
    expect(within(bar).getByTestId("subscription-quota-trigger")).toBeInTheDocument();
  });
});

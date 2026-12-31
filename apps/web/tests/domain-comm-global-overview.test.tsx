import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BotProfile, DirectorDailyDigest, Member, OrgProjectPermissionsMap, Project, ProjectOrgMember, SearchResponse, StudioOverview, User } from "@gamestudio/protocol";
import { CommunicationHome } from "../src/components/v3/comm/CommunicationHome";
import { api } from "../src/lib/api";
import { StudioContext, type StudioContextValue } from "../src/lib/store";
import { WorkspaceV3Provider } from "../src/lib/v3/workspace-context";
import { commSelectionStorageKey, readCommPrefs, readCommSelection } from "../src/lib/v3/workspace-state";
import { ChatCol2Panel } from "../src/components/v3/shell/col2/ChatCol2Panel";
import * as threadsApi from "../src/lib/api-v3/threads";
import { type MemberProfilePanePayload, RightDockActionsContext, type RightDockPaneRenderContext } from "../src/lib/right-dock";
import { SupervisorBriefCard } from "../src/components/v3/comm/SupervisorBriefCard";
import { SupervisorReportView } from "../src/components/v3/comm/SupervisorReportView";
import { MemberProfileRightDockPane } from "../src/components/right-dock/MemberProfileRightDockPane";
import type { NeedsYouItem } from "../src/lib/v3/needs-you";
import { ToastProvider } from "../src/components/ui/Toast";
import { GlobalOverviewView } from "../src/components/v3/global/GlobalOverviewView";
import { NeedsYouQueuePane } from "../src/components/v3/global/NeedsYouQueuePane";
import * as overviewApi from "../src/lib/api-v3/overview";
import { CommandPalette } from "../src/components/v3/overlays/CommandPalette";
import * as overviewData from "../src/lib/v3/use-project-overview-data";
import { NotificationCenter } from "../src/components/v3/overlays/NotificationCenter";
import { clearStudioNotifications, markNotificationRead, type NotificationEntry, pushStudioNotification, resetNotificationsStoreForTests } from "../src/lib/v3/notifications";
import { MAX_NATIVE_NOTIFICATION_BATCH, NATIVE_NOTIFICATIONS_PREF_KEY, type NativeNotificationTapPayload, notificationEntryToNativeId, readNativeNotificationsEnabled, registerNativeNotificationTapHandler, resetNativeNotificationsForTests, syncNativeNotifications, writeNativeNotificationsEnabled } from "../src/lib/v3/native-notifications";

describe("[ui-v3-comm-sidebar]", () => {
  const NOW = 1_766_500_000_000;

  const PERMS: OrgProjectPermissionsMap = {
    message: true,
    edit_items: true,
    claim: true,
    plan_schedule: false,
    manage_timeline: false,
    assign: false,
    dispatch: false,
    approve_merge: false,
    approve_gate: false,
    manage_org: true,
    edit_charter: true,
    memory_review: true,
    memory_admin: true,
    budget: false,
    template_manage: false,
    template_use: true,
    create_group: false,
  };

  function makeMember(
    memberId: string,
    displayName: string,
    overrides: Partial<ProjectOrgMember> = {},
  ): ProjectOrgMember {
    return {
      id: `pm-${memberId}`,
      projectId: "p-star",
      memberId,
      kind: "bot",
      slug: memberId,
      displayName,
      userId: null,
      orgRole: "member",
      title: "AI 伙伴",
      reportsToMemberId: null,
      permissions: PERMS,
      notifyPrefs: {},
      avatar: { presetId: "b02" },
      sourceTemplateId: null,
      sourceTemplateVersion: null,
      templateSnapshot: {},
      overrides: {},
      enabled: true,
      isActive: true,
      joinedAt: NOW,
      ...overrides,
    };
  }

  function makeStudioValue(overrides: Partial<StudioContextValue> = {}): StudioContextValue {
    return {
      authStatus: "authenticated",
      user: {
        id: "u-owner",
        username: "admin",
        displayName: "制作人",
        role: "admin",
        permissions: [],
        allProjects: true,
        projectAccess: [],
        isActive: true,
        mustChangePassword: false,
        createdAt: NOW,
        updatedAt: NOW,
      },
      currentMemberId: "m-owner",
      projects: [
        {
          id: "p-star",
          name: "星际幸存者",
          slug: "star-survivor",
          description: "",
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
        },
      ],
      selectedProjectId: "p-star",
      projectViewMode: "comm",
      dispatchOverview: {
        projects: [],
        pendingDecisions: [
          {
            messageId: "dm-1",
            projectId: "p-star",
            projectName: "星际幸存者",
            scope: "project",
            title: "武器合成公式二选一",
            question: "选择方案 A 或 B",
            options: [{ id: "a", label: "采用方案 A" }],
            createdAt: NOW,
          },
        ],
        pendingEvolutions: [],
      },
      inbox: { blockers: [], gates: [] },
      globalBoardVersion: 0,
      orgInboxVersion: 0,
      orgMembersVersionByProject: {},
      orgMessagesVersionByProject: {},
      workItemsVersionByProject: {},
      dispatchVersionByProject: {},
      dagByProject: {},
      skills: [],
      queuedChatQuotesByProject: {},
      liveWorkerActivityByTicketId: {},
      members: [],
      can: () => true,
      isProjectOutcomeUnread: () => false,
      isCompletedJobUnread: () => false,
      reportProjectSubviewSignals: vi.fn(),
      reportCompletedJobsSnapshot: vi.fn(),
      consumeQueuedProjectChatQuotes: vi.fn(() => []),
      setProjectKnowledgeCount: vi.fn(),
      openProjectView: vi.fn(),
      setProjectViewMode: vi.fn(),
      bumpOrgMembersVersion: vi.fn(),
      ...overrides,
    } as unknown as StudioContextValue;
  }

  describe("CommunicationHome selection persistence", () => {
    beforeEach(() => {
      window.localStorage.clear();
      vi.restoreAllMocks();
    });

    afterEach(() => {
      cleanup();
    });

    it("falls back to supervisor when persisted comm selection references a missing group or member", async () => {
      window.localStorage.setItem(
        commSelectionStorageKey("p-star"),
        JSON.stringify({ kind: "group", threadId: "missing-thread-id" }),
      );
      const members = [
        makeMember("m-dir", "星领", { orgRole: "director", title: "总管", avatar: { presetId: "b01" } }),
      ];
      vi.spyOn(api, "listProjectOrgMembers").mockResolvedValue({
        members,
        orgSettings: { orgMode: "team", autoCreateItemForL1Tickets: false },
        effectivePermissions: PERMS,
      });
      vi.spyOn(api, "getDirectorDailyDigest").mockResolvedValue({
        digest: {
          projectId: "p-star",
          dateKey: "2026-12-24",
          generatedAt: NOW,
          windowHours: 24,
          directorMemberId: "m-dir",
          directorName: "星领",
          needsYou: [],
          completed: [],
          risksAndBlocked: [],
          inProgressCount: 0,
          slowestInProgress: null,
          budgetSummary: { dailyBudgetUsd: null, ticketsDispatchedInWindow: 0 },
          markdownSummary: "",
        },
      });
      vi.spyOn(api, "getProjectOrgCosts").mockResolvedValue({
        projectId: "p-star",
        windowDays: 1,
        sinceTs: NOW - 86_400_000,
        coordinationTurns: 0,
        heldTurns: 0,
        coordinationTokens: 0,
        coordinationCostUsd: 0,
        executionTokens: 0,
        executionCostUsd: 0,
        totalCostUsd: 0,
        overheadRatioPct: 0,
        dailyBudgetUsd: null,
        byMember: [],
        byItem: [],
        heldByReason: {},
      });
      vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
        const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
        if (url.includes("/org/threads")) {
          return new Response(JSON.stringify({ threads: [] }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        return new Response(
          JSON.stringify({
            thread: {
              projectId: "p-star",
              status: "idle",
              dispatcherAgent: "opencode2",
              dispatcherModel: "",
              activeGoal: "",
              latestDigest: "",
              lastError: null,
              createdAt: NOW,
              updatedAt: NOW,
            },
            messages: [],
            jobs: [],
            items: [],
            projects: [],
            totals: { needsYou: 0 },
            needsYouWorkItems: [],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      });

      render(
        <StudioContext.Provider value={makeStudioValue()}>
          <WorkspaceV3Provider>
            <CommunicationHome />
          </WorkspaceV3Provider>
        </StudioContext.Provider>,
      );

      await waitFor(() => {
        expect(readCommSelection("p-star")).toEqual({ kind: "supervisor" });
      });
      expect(await screen.findByTestId("supervisor-report-view")).toBeTruthy();
    });
  });
});

describe("[ui-v3-member-menu]", () => {
  const NOW = 1_766_500_000_000;

  const PERMS: OrgProjectPermissionsMap = {
    message: true,
    edit_items: true,
    claim: true,
    plan_schedule: false,
    manage_timeline: false,
    assign: false,
    dispatch: false,
    approve_merge: false,
    approve_gate: false,
    manage_org: true,
    edit_charter: true,
    memory_review: true,
    memory_admin: true,
    budget: false,
    template_manage: false,
    template_use: true,
    create_group: false,
  };

  const PROJECT_STAR = {
    id: "p-star",
    name: "星际幸存者",
    slug: "star",
    engineType: "unity",
    priority: 1,
    status: "active",
  } as unknown as Project;

  function makeMember(
    memberId: string,
    displayName: string,
    overrides: Partial<ProjectOrgMember> = {},
  ): ProjectOrgMember {
    return {
      id: `pm-${memberId}`,
      projectId: "p-star",
      memberId,
      kind: "bot",
      slug: memberId,
      displayName,
      userId: null,
      orgRole: "member",
      title: "AI 伙伴",
      reportsToMemberId: null,
      permissions: PERMS,
      notifyPrefs: {},
      avatar: { presetId: "b03" },
      sourceTemplateId: null,
      sourceTemplateVersion: null,
      templateSnapshot: {},
      overrides: {},
      enabled: true,
      isActive: true,
      joinedAt: NOW,
      ...overrides,
    };
  }

  function makeStudio(): StudioContextValue {
    return {
      authStatus: "authenticated",
      user: { id: "u-owner", username: "admin", displayName: "制作人", role: "admin" },
      currentMemberId: "m-owner",
      projects: [PROJECT_STAR],
      selectedProjectId: "p-star",
      projectViewMode: "comm",
      dispatchOverview: { projects: [], pendingDecisions: [], pendingEvolutions: [] },
      inbox: { blockers: [], gates: [] },
      globalBoardVersion: 0,
      orgInboxVersion: 0,
      orgMembersVersionByProject: {},
      orgMessagesVersionByProject: {},
      members: [],
      openProjectView: vi.fn(),
      setProjectViewMode: vi.fn(),
      bumpOrgMembersVersion: vi.fn(),
    } as unknown as StudioContextValue;
  }

  describe("MemberContextMenu (right-click & hover ⋯ parity, prefs, dock & avatar)", () => {
    const originalWidth = window.innerWidth;

    beforeEach(() => {
      window.localStorage.clear();
      Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: 1440 });
      vi.restoreAllMocks();
      vi.spyOn(api, "getPersonalOrgInbox").mockResolvedValue({
        memberId: "m-owner",
        needsYouItems: [],
        assignedToMeItems: [],
        ownedByMeItems: [],
        unclaimedItems: [],
        unreadDecisions: 0,
        deliveries: [],
        directorDigests: [],
      });
      vi.spyOn(globalThis, "fetch").mockResolvedValue(
        new Response(JSON.stringify({ projects: [], totals: { needsYou: 0 }, needsYouWorkItems: [] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );
    });

    afterEach(() => {
      cleanup();
      Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: originalWidth });
    });

    it("opens identical menu items from right-click and ⋯ button, and persists pin/mute to localStorage", async () => {
      const openRightDockPane = vi.fn();
      const members = [
        makeMember("m-dir", "星领", { orgRole: "director" }),
        makeMember("m-dev", "周程序"),
        makeMember("m-art", "陈美术"),
      ];
      vi.spyOn(api, "listProjectOrgMembers").mockResolvedValue({
        members,
        orgSettings: { orgMode: "team", autoCreateItemForL1Tickets: false },
        effectivePermissions: PERMS,
      });
      vi.spyOn(threadsApi, "listThreads").mockResolvedValue([]);
      vi.spyOn(api, "getProjectDispatch").mockResolvedValue({
        thread: { projectId: "p-star", status: "idle" } as never,
        messages: [],
        jobs: [],
        skills: [],
      });

      render(
        <StudioContext.Provider value={makeStudio()}>
          <WorkspaceV3Provider>
            <RightDockActionsContext.Provider value={{ openRightDockPane, activateRightDockTab: vi.fn(), closeRightDockTab: vi.fn(), closeRightDock: vi.fn(), openExternalLink: vi.fn() }}>
              <ChatCol2Panel projectId="p-star" project={PROJECT_STAR} />
            </RightDockActionsContext.Provider>
          </WorkspaceV3Provider>
        </StudioContext.Provider>,
      );

      // 1. Open via right-click
      const artRow = await screen.findByTestId("comm-member-row-m-art");
      fireEvent.contextMenu(artRow, {
        clientX: 120,
        clientY: 220,
      });
      const ctxMenu = await screen.findByTestId("member-context-menu-m-art");
      const ctxLabels = Array.from(ctxMenu.querySelectorAll('[role="menuitem"]')).map((el) =>
        el.textContent?.trim(),
      );
      fireEvent.keyDown(ctxMenu, { key: "Escape" });

      // 2. Open via ⋯ button -> exact same labels
      fireEvent.click(screen.getByTestId("comm-member-more-m-art"));
      const moreMenu = await screen.findByTestId("member-context-menu-m-art");
      const moreLabels = Array.from(moreMenu.querySelectorAll('[role="menuitem"]')).map((el) =>
        el.textContent?.trim(),
      );
      expect(moreLabels).toEqual(ctxLabels);

      // 3. Pin & persist to gamestudio_v3_comm_prefs:{projectId}
      fireEvent.click(screen.getByTestId("member-menu-pin"));
      await waitFor(() => {
        expect(readCommPrefs("p-star")["m-art"]?.pinned).toBe(true);
      });

      // 4. Mute & persist
      fireEvent.click(screen.getByTestId("comm-member-more-m-art"));
      fireEvent.click(await screen.findByTestId("member-menu-mute"));
      await waitFor(() => {
        expect(readCommPrefs("p-star")["m-art"]?.muted).toBe(true);
      });

      // 5. R6: Simplified menu merges profile/avatar/memory/config into single 设置 item
      fireEvent.click(screen.getByTestId("comm-member-more-m-art"));
      const simplifiedMenu = await screen.findByTestId("member-context-menu-m-art");
      expect(simplifiedMenu.querySelector('[data-testid="member-menu-profile"]')).toBeNull();
      expect(simplifiedMenu.querySelector('[data-testid="member-menu-avatar"]')).toBeNull();
      expect(simplifiedMenu.querySelector('[data-testid="member-menu-memory"]')).toBeNull();
      expect(simplifiedMenu.querySelector('[data-testid="member-menu-config"]')).toBeNull();
      fireEvent.click(await screen.findByTestId("member-menu-settings"));
      expect(openRightDockPane).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: "member_profile",
          payload: expect.objectContaining({
            projectId: "p-star",
            memberId: "m-art",
            initialTab: "profile",
          }),
        }),
      );
    });
  });
});

describe("[ui-v3-supervisor-report]", () => {
  const NOW = 1_766_500_000_000;

  const PERMS: OrgProjectPermissionsMap = {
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
  };

  const DIRECTOR: ProjectOrgMember = {
    id: "pm-dir",
    projectId: "p-star",
    memberId: "m-dir",
    kind: "bot",
    slug: "director-star",
    displayName: "星领",
    userId: null,
    orgRole: "director",
    title: "项目总管",
    reportsToMemberId: null,
    permissions: PERMS,
    notifyPrefs: {},
    avatar: { presetId: "b01" },
    sourceTemplateId: null,
    sourceTemplateVersion: null,
    templateSnapshot: {},
    overrides: {},
    enabled: true,
    isActive: true,
    joinedAt: NOW,
  };

  const DIGEST: DirectorDailyDigest = {
    projectId: "p-star",
    dateKey: "2026-12-24",
    generatedAt: NOW,
    windowHours: 24,
    directorMemberId: "m-dir",
    directorName: "星领",
    needsYou: [{ itemId: "wi-204", number: 204, title: "武器合成公式", status: "needs_you" }],
    completed: [{ itemId: "wi-198", number: 198, title: "冲刺无敌帧修复", status: "done" }],
    risksAndBlocked: [{ itemId: "wi-214", number: 214, title: "Android 签名证书", status: "blocked", note: "缺失" }],
    inProgressCount: 3,
    slowestInProgress: null,
    budgetSummary: { dailyBudgetUsd: 25, ticketsDispatchedInWindow: 5 },
    markdownSummary: "",
  };

  describe("SupervisorReportView, SupervisorBriefCard & MemberProfileRightDockPane avatar modal", () => {
    beforeEach(() => {
      vi.restoreAllMocks();
    });

    afterEach(() => {
      cleanup();
    });

    it("renders clean title row with zero legacy chips, deterministic digest KPIs, hides USD when null, and submits inline decision", async () => {
      const respondMock = vi.fn().mockResolvedValue(undefined);
      const items: NeedsYouItem[] = [
        {
          id: "work_item:wi-204",
          source: "work_item",
          projectId: "p-star",
          projectName: "星际幸存者",
          itemKey: "WI-204",
          title: "武器合成公式二选一",
          summary: "方案 B 续航留存更高",
          avatarPresetId: "b01",
          options: [
            { label: "采用方案 B（推荐）", value: "B", tone: "primary" },
            { label: "采用方案 A", value: "A", tone: "neutral" },
          ],
          createdAt: NOW,
          respond: respondMock,
        },
      ];

      render(
        <SupervisorReportView
          projectId="p-star"
          directorMember={DIRECTOR}
          initialDigest={DIGEST}
          needsYouItems={items}
          todaySpendUsd={null}
          chatSlot={<div data-testid="mock-chat-slot">chat</div>}
        />,
      );

      const header = screen.getByTestId("supervisor-report-header");
      const leafTexts = Array.from(header.querySelectorAll("*"))
        .filter((el) => el.children.length === 0)
        .map((el) => (el.textContent ?? "").trim());
      expect(leafTexts).not.toContain("项目总管");
      expect(leafTexts).not.toContain("添加");
      expect(leafTexts).not.toContain("143/144");
      expect(document.body.textContent).not.toContain("团队与机器人");

      expect(screen.queryByTestId("supervisor-brief-card")).toBeNull();

      // Standalone SupervisorBriefCard still keeps deterministic digest KPIs & inline decisions
      render(
        <SupervisorBriefCard
          projectId="p-star"
          directorMember={DIRECTOR}
          initialDigest={DIGEST}
          needsYouItems={items}
          todaySpendUsd={null}
          defaultCollapsed
        />,
      );
      const toggle = screen.getByTestId("supervisor-brief-toggle");
      expect(toggle).toHaveAttribute("aria-expanded", "false");
      fireEvent.click(toggle);
      expect(toggle).toHaveAttribute("aria-expanded", "true");

      // No fabricated dollar amount when todaySpendUsd is null
      const briefCard = screen.getByTestId("supervisor-brief-card");
      expect(briefCard.textContent).not.toContain("$6.40");
      expect(briefCard.textContent).toContain("5 张");
      expect(briefCard.textContent).toContain("WI-198 冲刺无敌帧修复");
      expect(briefCard.textContent).toContain("WI-214 Android 签名证书");

      // Inline decisions collapsed by default (top occupancy <= 12%); expand to reply
      expect(screen.queryByTestId("supervisor-needs-you-queue")).toBeNull();
      const decisionsToggle = screen.getByTestId("supervisor-needs-you-toggle");
      expect(decisionsToggle).toHaveAttribute("aria-expanded", "false");
      fireEvent.click(decisionsToggle);
      expect(decisionsToggle).toHaveAttribute("aria-expanded", "true");
      fireEvent.change(screen.getByTestId("supervisor-decision-note-work_item:wi-204"), {
        target: { value: "按留存优先" },
      });
      fireEvent.click(
        screen.getByTestId("supervisor-decision-opt-work_item:wi-204-B"),
      );
      await waitFor(() => {
        expect(respondMock).toHaveBeenCalledWith("B", "按留存优先");
      });
    });

    it("opens v3 AvatarPickerModal from MemberProfileRightDockPane and saves preset + tone", async () => {
      const member: Member = {
        id: "m-dir",
        kind: "bot",
        slug: "director-star",
        displayName: "星领",
        roleProfileId: "role-producer-orchestrator",
        userId: null,
        preferredRunnerId: null,
        agentOverride: {},
        avatar: { presetId: "b01" },
        sourceTemplateId: "tpl-starter-director",
        sourceTemplateVersion: 1,
        isActive: true,
      };
      const profile: BotProfile = {
        memberId: "m-dir",
        behaviorProfile: "coordinator",
        charterMd: "负责项目协调",
        neverRules: [],
        readScope: { tier: "R1", allowedDocGlobs: [] },
        memoryPolicy: {
          maxActiveFacts: 50,
          maxStudioSharedFacts: 50,
          maxProjectFacts: 200,
          loadTokenBudget: 1500,
          ttlDaysByKind: { preference: 180, decision: 90, convention: 90, fact: 30, entity_ref: 21 },
          autoCompactionIntervalDays: 14,
          t1CompactionRequiresConfirm: true,
          privateDmIngestion: "never",
          exportMirrorToWorkspace: false,
        },
        turnModelPrefs: {},
        dispatchPrefs: {},
        recommendedSkillIds: [],
        sandboxPolicy: { allowWriteFiles: false, allowShell: false, allowDirectAssetGen: false },
        autonomy: "key_decisions",
        budget: {},
        profileVersion: 2,
        isPaused: false,
        pausedReason: null,
        createdByMemberId: null,
        createdAt: NOW,
        updatedAt: NOW,
      };

      vi.spyOn(api, "getMemberProfile").mockResolvedValue({
        member,
        projectMember: DIRECTOR,
        profile,
        isDirector: true,
        latestRevision: null,
      });
      vi.spyOn(api, "listProjectOrgMembers").mockResolvedValue({
        members: [DIRECTOR],
        orgSettings: { orgMode: "team", autoCreateItemForL1Tickets: false },
        effectivePermissions: PERMS,
      });
      vi.spyOn(api, "listMemberProfileRevisions").mockResolvedValue({ revisions: [] });
      vi.spyOn(api, "listMemberBotTurns").mockResolvedValue({ turns: [] });
      vi.spyOn(api, "listMemberMemoryAudit").mockResolvedValue({ entries: [] });
      vi.spyOn(api, "listWorkItems").mockResolvedValue({ items: [] });
      const updateSpy = vi.spyOn(api, "updateProjectOrgMember").mockResolvedValue({
        member: DIRECTOR,
      });

      const ctx: RightDockPaneRenderContext<MemberProfilePanePayload> = {
        tab: {
          id: "t-prof",
          kind: "member_profile",
          singletonKey: "mprof:p-star:m-dir",
          payload: { projectId: "p-star", memberId: "m-dir" },
          openedAt: NOW,
        },
        payload: { projectId: "p-star", memberId: "m-dir" },
        active: true,
        wide: false,
        isMobileViewport: false,
        openPane: () => "t-prof",
        updateTab: vi.fn(),
        closeTab: vi.fn(),
        closeDock: vi.fn(),
        toggleWide: vi.fn(),
      };

      render(<MemberProfileRightDockPane {...ctx} />);
      expect(screen.queryByTestId("profile-avatar-toggle-btn")).toBeNull();
      fireEvent.click(await screen.findByTestId("profile-avatar-settings-btn"));
      expect(await screen.findByTestId("avatar-picker-modal")).toBeTruthy();

      fireEvent.click(screen.getByTestId("avatar-modal-preset-studio-a-designer-2-redpanda-blueprint"));
      fireEvent.click(screen.getByTestId("avatar-modal-apply-button"));

      await waitFor(() => {
        expect(updateSpy).toHaveBeenCalledWith("p-star", "m-dir", {
          avatar: expect.objectContaining({
            presetId: "studio-a-designer-2-redpanda-blueprint",
            avatarId: "studio-a-designer-2-redpanda-blueprint",
            icon: "bot",
          }),
        });
      });
    });
  });
});

describe("[ui-v3-global-overview]", () => {
  const NOW = 1_766_500_000_000;

  function makeProject(id: string, slug: string, name: string, engineType: Project["engineType"] = "unity"): Project {
    return {
      id,
      slug,
      name,
      description: "",
      engineType,
      priority: 50,
      status: "active",
      defaultWorkspaceMode: "git_worktree",
      baseBranch: "main",
      gitRemote: "origin",
      artifactRetentionDays: 30,
      settings: {},
      createdAt: NOW,
      updatedAt: NOW,
    };
  }

  function makeOverviewFixture(filter: StudioOverview["filter"] = "all"): StudioOverview {
    const star: StudioOverview["projects"][number] = {
      pulse: {
        id: "p-star",
        projectId: "p-star",
        name: "星际幸存者",
        projectName: "星际幸存者",
        slug: "star",
        description: "肉鸽动作",
        engineType: "unity",
        projectStatus: "active",
        status: "needs_you",
        activeGoal: "M2",
        latestDigest: "武器合成公式已就绪，等你拍板。",
        repoPath: null,
        icon: null,
        color: null,
        active: true,
        runningCount: 3,
        queuedCount: 0,
        attentionCount: 2,
        doneTodayCount: 1,
        doneCount: 9,
        totalCount: 14,
        reportCount: 2,
        updatedAt: NOW,
      },
      milestone: { id: "m2", title: "M2 核心战斗闭环", progressPct: 64, dueAt: NOW + 86_400_000 * 4 },
      keyItem: { id: "wi-204", key: "WI-204", title: "武器合成数值平衡表", priority: "p0", status: "needs_you" },
      directorSnippet: { text: "武器合成公式已就绪，等你拍板。", at: NOW },
      runningMembers: [{ memberId: "b1", displayName: "周程序", kind: "bot", avatar: { presetId: "b02" } }],
      needsYouCount: 2,
      todaySpendUsd: 6.4,
      health: "attention",
    };
    const ember: StudioOverview["projects"][number] = {
      pulse: {
        id: "p-ember",
        projectId: "p-ember",
        name: "余烬纪元",
        projectName: "余烬纪元",
        slug: "ember",
        description: "战术卡牌",
        engineType: "web",
        projectStatus: "active",
        status: "working",
        activeGoal: "M3",
        latestDigest: "18 项回归全绿。",
        repoPath: null,
        icon: null,
        color: null,
        active: true,
        runningCount: 1,
        queuedCount: 0,
        attentionCount: 0,
        doneTodayCount: 2,
        doneCount: 11,
        totalCount: 13,
        reportCount: 1,
        updatedAt: NOW,
      },
      milestone: { id: "m3", title: "M3 联机匹配验证", progressPct: 82, dueAt: NOW + 86_400_000 * 10 },
      keyItem: { id: "wi-142", key: "WI-142", title: "窄屏出牌手势阈值", priority: "p1", status: "in_progress" },
      directorSnippet: { text: "18 项回归全绿。", at: NOW },
      runningMembers: [{ memberId: "b2", displayName: "陆测试", kind: "bot", avatar: { presetId: "b04" } }],
      needsYouCount: 0,
      todaySpendUsd: null,
      health: "normal",
    };
    const dock: StudioOverview["projects"][number] = {
      pulse: {
        id: "p-dock",
        projectId: "p-dock",
        name: "潮汐工坊",
        projectName: "潮汐工坊",
        slug: "dock",
        description: "工具插件",
        engineType: "custom",
        projectStatus: "active",
        status: "idle",
        activeGoal: "",
        latestDigest: "",
        repoPath: null,
        icon: null,
        color: null,
        active: true,
        runningCount: 0,
        queuedCount: 0,
        attentionCount: 0,
        doneTodayCount: 0,
        doneCount: 0,
        totalCount: 2,
        reportCount: 0,
        updatedAt: NOW,
      },
      milestone: null,
      keyItem: { id: "wi-19", key: "WI-19", title: "九宫格边距自动检测", priority: "p2", status: "planned" },
      directorSnippet: null,
      runningMembers: [],
      needsYouCount: 0,
      todaySpendUsd: null,
      health: "idle",
    };
    const all = [star, ember, dock];
    const projects =
      filter === "attention"
        ? all.filter((p) => p.health === "attention" || p.health === "risk" || p.needsYouCount > 0)
        : filter === "running"
          ? all.filter((p) => p.pulse.runningCount > 0)
          : filter === "needs_you"
            ? all.filter((p) => p.needsYouCount > 0)
            : all;
    return {
      generatedAt: NOW,
      filter,
      totals: {
        totalProjects: 3,
        activeProjects: 3,
        attentionProjects: 1,
        runningProjects: 2,
        runningAgents: 4,
        needsYou: 2,
        todaySpendUsd: 6.4,
        budgetRemainingPct: 76,
      },
      projects,
      needsYouWorkItems: [
        {
          id: "wi-204",
          projectId: "p-star",
          projectName: "星际幸存者",
          projectSlug: "star",
          number: 204,
          key: "WI-204",
          title: "武器合成公式二选一",
          priority: "p0",
          status: "needs_you",
          source: "work_item",
          question: "采用哪套公式？",
          summary: "方案 A 高爆发，方案 B 偏续航。",
          options: [
            { id: "a", label: "采用方案 A" },
            { id: "b", label: "采用方案 B" },
          ],
          needsYouMemberId: null,
          assignee: null,
          dueAt: NOW + 86_400_000,
          createdAt: NOW,
          updatedAt: NOW,
        },
      ],
    };
  }

  function createStudioMock(overrides: Partial<StudioContextValue> = {}): StudioContextValue {
    const projects = [
      makeProject("p-star", "star", "星际幸存者", "unity"),
      makeProject("p-ember", "ember", "余烬纪元", "web"),
      makeProject("p-dock", "dock", "潮汐工坊", "custom"),
    ];
    return {
      authStatus: "authenticated",
      user: {
        id: "u1",
        username: "admin",
        displayName: "制作人",
        role: "admin",
        permissions: [],
        allProjects: true,
        projectAccess: [],
        isActive: true,
        mustChangePassword: false,
        createdAt: NOW,
        updatedAt: NOW,
      },
      projects,
      selectedProjectId: "all",
      activeTab: "global_board",
      projectViewMode: "overview",
      dispatchOverview: { projects: [], pendingDecisions: [], pendingEvolutions: [] },
      inbox: { blockers: [], gates: [] },
      globalBoardVersion: 0,
      orgInboxVersion: 0,
      subscriptionUsage: null,
      rightDockOpen: false,
      rightDockTabs: [],
      activeRightDockTab: null,
      openCreateProjectModal: vi.fn(),
      openProjectView: vi.fn(),
      openProjectChat: vi.fn(),
      setActiveTab: vi.fn(),
      setProjectViewMode: vi.fn(),
      openRightDockPane: vi.fn(() => "tab-1"),
      bumpWorkItemsVersion: vi.fn(),
      refreshRuntimeAndDispatch: vi.fn().mockResolvedValue(undefined),
      markDecisionResolved: vi.fn(),
      markProjectOutcomeSeen: vi.fn(),
      can: () => true,
      ...overrides,
    } as unknown as StudioContextValue;
  }

  describe("UI v3 GlobalOverviewView & NeedsYouQueuePane", () => {
    beforeEach(() => {
      window.localStorage.clear();
      vi.restoreAllMocks();
      vi.spyOn(api, "getPersonalOrgInbox").mockResolvedValue({
        memberId: "m-me",
        needsYouItems: [],
        assignedToMeItems: [],
        ownedByMeItems: [],
        unclaimedItems: [],
        unreadDecisions: 0,
        deliveries: [],
        directorDigests: [],
        pendingMemberProposals: [],
      });
    });

    it("defaults to 'all', filters to 'attention' and 'running', and drills into project board/comm", async () => {
      vi.spyOn(overviewApi, "fetchStudioOverview").mockImplementation(async (filter = "all") =>
        makeOverviewFixture(filter),
      );
      const studio = createStudioMock();

      render(
        <ToastProvider>
          <StudioContext.Provider value={studio}>
            <WorkspaceV3Provider>
              <GlobalOverviewView />
            </WorkspaceV3Provider>
          </StudioContext.Provider>
        </ToastProvider>,
      );

      const view = await screen.findByTestId("global-overview-view");
      expect(within(view).getByTestId("global-open-queue-btn")).toHaveTextContent("执行队列");
      expect(within(view).getByTestId("project-pulse-card-p-star")).toBeInTheDocument();
      expect(within(view).getByTestId("project-pulse-card-p-ember")).toBeInTheDocument();
      expect(within(view).getByTestId("project-pulse-card-p-dock")).toBeInTheDocument();

      // Filter to attention -> shows only star + collapsed normal strip
      fireEvent.click(screen.getByTestId("global-filter-tab-attention"));
      await waitFor(() => {
        expect(screen.queryByTestId("project-pulse-card-p-ember")).toBeNull();
      });
      expect(screen.getByTestId("project-pulse-card-p-star")).toBeInTheDocument();
      expect(screen.getByTestId("global-overview-collapsed-normal")).toBeInTheDocument();
      expect(screen.getByText("WI-204")).toBeInTheDocument();

      // Filter to running -> shows star & ember, hides idle dock
      fireEvent.click(screen.getByTestId("global-filter-tab-running"));
      await waitFor(() => {
        expect(screen.getByTestId("project-pulse-card-p-ember")).toBeInTheDocument();
      });
      expect(screen.queryByTestId("project-pulse-card-p-dock")).toBeNull();

      // Drill down into board (card body or ⋯ menu) and comm (icon button)
      const starCard = screen.getByTestId("project-pulse-card-p-star");
      fireEvent.click(within(starCard).getByTestId("project-pulse-more-p-star"));
      fireEvent.click(await screen.findByRole("menuitem", { name: "进入看板" }));
      expect(studio.openProjectView).toHaveBeenCalledWith("p-star", "overview", { navigationMode: "drill" });

      fireEvent.click(within(starCard).getByTestId("project-pulse-comm-p-star"));
      expect(studio.openProjectView).toHaveBeenCalledWith("p-star", "comm", { navigationMode: "drill" });
    });

    it("renders empty state with create/import triggers when no projects exist", async () => {
      vi.spyOn(overviewApi, "fetchStudioOverview").mockResolvedValue({
        generatedAt: NOW,
        filter: "all",
        totals: {
          totalProjects: 0,
          activeProjects: 0,
          attentionProjects: 0,
          runningProjects: 0,
          runningAgents: 0,
          needsYou: 0,
          todaySpendUsd: null,
          budgetRemainingPct: null,
        },
        projects: [],
        needsYouWorkItems: [],
      });
      const studio = createStudioMock({ projects: [] });

      render(
        <ToastProvider>
          <StudioContext.Provider value={studio}>
            <WorkspaceV3Provider>
              <GlobalOverviewView />
            </WorkspaceV3Provider>
          </StudioContext.Provider>
        </ToastProvider>,
      );

      const empty = await screen.findByTestId("global-overview-empty");
      expect(empty).toHaveTextContent("暂无项目");
      fireEvent.click(within(empty).getByRole("button", { name: /新建项目/ }));
      expect(studio.openCreateProjectModal).toHaveBeenCalledWith("idea");
      fireEvent.click(within(empty).getByRole("button", { name: /导入已有工程/ }));
      expect(studio.openCreateProjectModal).toHaveBeenCalledWith("import");
    });

    it("renders NeedsYouQueuePane items and answers a work item inline", async () => {
      vi.spyOn(overviewApi, "fetchStudioOverview").mockResolvedValue(makeOverviewFixture("all"));
      const answerSpy = vi.spyOn(api, "answerWorkItemDecision").mockResolvedValue({
        item: {} as never,
      });
      const studio = createStudioMock();

      render(
        <ToastProvider>
          <StudioContext.Provider value={studio}>
            <WorkspaceV3Provider>
              <NeedsYouQueuePane
                tab={{ id: "t1", kind: "needs_you_queue", singletonKey: "needs_you_queue", payload: {}, openedAt: NOW }}
                payload={{}}
                active
                wide={false}
                isMobileViewport={false}
                openPane={vi.fn(() => "t1")}
                updateTab={vi.fn()}
                closeTab={vi.fn()}
                closeDock={vi.fn()}
                toggleWide={vi.fn()}
              />
            </WorkspaceV3Provider>
          </StudioContext.Provider>
        </ToastProvider>,
      );

      const pane = await screen.findByTestId("needs-you-queue-pane");
      expect(await within(pane).findByText("武器合成公式二选一")).toBeInTheDocument();
      fireEvent.click(within(pane).getByRole("button", { name: "采用方案 A" }));
      await waitFor(() => {
        expect(answerSpy).toHaveBeenCalledWith("p-star", "wi-204", { choice: "采用方案 A" });
      });
    });
  });
});

describe("[ui-v3-global-search]", () => {
  const NOW = 1_766_500_000_000;

  const TEST_USER: User = {
    id: "u-search",
    username: "producer",
    displayName: "制作人",
    role: "admin",
    permissions: ["view", "discuss", "task_manage", "project_manage", "governance_manage", "user_manage"],
    allProjects: true,
    projectAccess: [],
    isActive: true,
    mustChangePassword: false,
    createdAt: NOW,
    updatedAt: NOW,
  };

  const PROJ_STAR: Project = {
    id: "p-star",
    name: "星际幸存者",
    slug: "star-survivor",
    description: "肉鸽动作",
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

  const PROJ_MIST: Project = {
    id: "p-mist",
    name: "雾岛侦探社",
    slug: "mist-detective",
    description: "叙事解谜",
    engineType: "godot",
    priority: 70,
    status: "active",
    defaultWorkspaceMode: "git_worktree",
    baseBranch: "main",
    gitRemote: "origin",
    artifactRetentionDays: 30,
    settings: {},
    createdAt: NOW,
    updatedAt: NOW,
  };

  function makeEmptyResponse(query: string): SearchResponse {
    return {
      query,
      generatedAt: NOW,
      groups: {
        project: [],
        work_item: [],
        report: [],
        wiki_doc: [],
        member: [],
        thread: [],
      },
      total: 0,
      hasMore: false,
      totalMatched: 0,
      groupTotals: {
        project: 0,
        work_item: 0,
        report: 0,
        wiki_doc: 0,
        member: 0,
        thread: 0,
      },
    };
  }

  function makeRichResponse(query: string): SearchResponse {
    return {
      query,
      generatedAt: NOW,
      groups: {
        project: [
          {
            id: "p-mist",
            kind: "project",
            title: "雾岛侦探社",
            subtitle: "godot · mist-detective",
            snippet: "叙事解谜 · M2 核心线索验证",
            projectId: "p-mist",
            projectName: "雾岛侦探社",
            score: 80,
            meta: { slug: "mist-detective", engineType: "godot", status: "active" },
          },
        ],
        work_item: [
          {
            id: "wi-204",
            kind: "work_item",
            title: "武器合成公式与 DPS 曲线平衡表",
            subtitle: "WI-204 · needs_you · P0",
            snippet: "M2 核心战斗闭环数值表",
            projectId: "p-star",
            projectName: "星际幸存者",
            score: 60,
            meta: { key: "WI-204", number: 204, status: "needs_you", priority: "p0" },
          },
        ],
        report: [
          {
            id: "rep-combat-m2",
            kind: "report",
            title: "M2 核心战斗闭环交付报告",
            subtitle: "QA · qa_verification",
            snippet: "P95 帧耗稳定 11.2ms（M2 验收）",
            projectId: "p-star",
            projectName: "星际幸存者",
            score: 80,
            meta: { taskId: "rep-combat-m2", reportType: "qa_verification", status: "completed" },
          },
        ],
        wiki_doc: [
          {
            id: "p-star:docs/qa/m2-checklist.md",
            kind: "wiki_doc",
            title: "M2 验收清单",
            subtitle: "qa · docs/qa/m2-checklist.md",
            snippet: "覆盖 M2 600 单位压测指标",
            projectId: "p-star",
            projectName: "星际幸存者",
            score: 80,
            meta: { path: "docs/qa/m2-checklist.md", category: "qa", docType: "baseline" },
          },
        ],
        member: [
          {
            id: "p-mist:m-art",
            kind: "member",
            title: "陈美术 M2",
            subtitle: "主美 Bot · @art-chen",
            projectId: "p-mist",
            projectName: "雾岛侦探社",
            score: 60,
            meta: { memberId: "m-art", kind: "bot", orgRole: "specialist", isBot: true },
          },
        ],
        thread: [
          {
            id: "th-grp-m2",
            kind: "thread",
            title: "M2 核心战斗协作",
            subtitle: "群聊",
            snippet: "周程序：WI-211 压测进度 68%",
            projectId: "p-star",
            projectName: "星际幸存者",
            score: 80,
            meta: { threadId: "th-grp-m2", threadKind: "channel", peerMemberId: null },
          },
          {
            id: "th-dm-art",
            kind: "thread",
            title: "陈美术 · M2 贴图会话",
            subtitle: "私聊",
            snippet: "已更新字库子集方案",
            projectId: "p-mist",
            projectName: "雾岛侦探社",
            score: 60,
            meta: { threadId: "th-dm-art", threadKind: "dm", peerMemberId: "m-art" },
          },
          {
            id: "th-home-star",
            kind: "thread",
            title: "主管汇报 M2",
            subtitle: "主管汇报",
            projectId: "p-star",
            projectName: "星际幸存者",
            score: 60,
            meta: { threadId: "th-home-star", threadKind: "home", peerMemberId: null },
          },
        ],
      },
      total: 8,
      hasMore: false,
      totalMatched: 8,
      groupTotals: {
        project: 1,
        work_item: 1,
        report: 1,
        wiki_doc: 1,
        member: 1,
        thread: 3,
      },
    };
  }

  function jsonResponse(data: unknown, status = 200): Response {
    return new Response(JSON.stringify(data), {
      status,
      headers: { "Content-Type": "application/json" },
    });
  }

  function createStudioMock(overrides: Partial<StudioContextValue> = {}) {
    const spies = {
      setActiveTab: vi.fn(),
      setSelectedProjectId: vi.fn(),
      setProjectViewMode: vi.fn(),
      openProjectView: vi.fn(),
      openRightDockPane: vi.fn(),
      openTaskReport: vi.fn(),
      openKnowledgeDoc: vi.fn(),
      openSettings: vi.fn(),
      toggleTheme: vi.fn(),
      openCreateProjectModal: vi.fn(),
    };
    const studio = {
      authStatus: "authenticated",
      user: TEST_USER,
      currentMemberId: "m-producer",
      projects: [PROJ_STAR, PROJ_MIST],
      selectedProjectId: "p-star",
      projectViewMode: "overview",
      activeTab: "chat",
      theme: "dark",
      inbox: { blockers: [], gates: [] },
      dispatchOverview: { projects: [], pendingDecisions: [], pendingEvolutions: [] },
      globalBoardVersion: 0,
      orgInboxVersion: 0,
      ...spies,
      ...overrides,
    } as unknown as StudioContextValue;
    return { studio, spies };
  }

  function renderPalette(
    studio: StudioContextValue,
    onClose = vi.fn(),
  ) {
    const result = render(
      <ToastProvider>
        <StudioContext.Provider value={studio}>
          <WorkspaceV3Provider>
            <CommandPalette open={true} onClose={onClose} />
          </WorkspaceV3Provider>
        </StudioContext.Provider>
      </ToastProvider>,
    );
    return { ...result, onClose };
  }

  describe("UI v3 G-13 cross-project global search in CommandPalette", () => {
    beforeEach(() => {
      window.localStorage.clear();
      Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: 1440 });
      Object.defineProperty(window, "innerHeight", { configurable: true, writable: true, value: 900 });
    });

    afterEach(() => {
      vi.useRealTimers();
      vi.restoreAllMocks();
    });

    it("debounces search calls (~180ms), aborts superseded requests, and ignores stale responses", async () => {
      vi.useFakeTimers();
      const calls: Array<{ q: string; signal: AbortSignal | undefined }> = [];
      let resolveAb: ((res: Response) => void) | null = null;
      vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
        const rawUrl = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
        const url = new URL(rawUrl, "http://127.0.0.1:3928");
        if (url.pathname === "/api/search") {
          const q = url.searchParams.get("q") ?? "";
          const signal = init?.signal as AbortSignal | undefined;
          calls.push({ q, signal });
          if (q === "ab") {
            return new Promise<Response>((resolve) => {
              resolveAb = resolve;
            });
          }
          return Promise.resolve(
            jsonResponse({
              ...makeEmptyResponse(q),
              groups: {
                ...makeEmptyResponse(q).groups,
                project: [
                  {
                    id: "p-mist",
                    kind: "project",
                    title: "雾岛侦探社 ABC",
                    projectId: "p-mist",
                    projectName: "雾岛侦探社",
                  },
                ],
              },
              total: 1,
            }),
          );
        }
        if (url.pathname === "/api/studio/overview") {
          return Promise.resolve(jsonResponse({}));
        }
        return Promise.resolve(jsonResponse({ items: [], reports: [], members: [] }));
      });

      const { studio } = createStudioMock();
      renderPalette(studio);

      const input = screen.getByTestId("command-palette-input");
      fireEvent.change(input, { target: { value: "a" } });
      await act(async () => {
        vi.advanceTimersByTime(50);
      });
      fireEvent.change(input, { target: { value: "ab" } });
      await act(async () => {
        vi.advanceTimersByTime(200);
      });

      expect(calls.map((c) => c.q)).toEqual(["ab"]);
      expect(calls[0]?.signal?.aborted).toBe(false);

      // Type again while "ab" is still pending -> must abort "ab"
      fireEvent.change(input, { target: { value: "abc" } });
      expect(calls[0]?.signal?.aborted).toBe(true);
      await act(async () => {
        vi.advanceTimersByTime(200);
      });
      expect(calls.map((c) => c.q)).toEqual(["ab", "abc"]);

      // Resolve stale "ab" after "abc" already resolved
      await act(async () => {
        resolveAb?.(
          jsonResponse({
            ...makeEmptyResponse("ab"),
            groups: {
              ...makeEmptyResponse("ab").groups,
              project: [
                { id: "stale", kind: "project", title: "STALE_AB_HIT", projectId: "stale", projectName: "Stale" },
              ],
            },
            total: 1,
          }),
        );
        await Promise.resolve();
        await Promise.resolve();
      });

      expect(screen.getByTestId("palette-item-search-project-p-mist")).toBeTruthy();
      expect(screen.queryByText("STALE_AB_HIT")).toBeNull();
    });

    it("renders all 6 grouped cross-project result categories with badges, keys, and highlighted snippets", async () => {
      vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
        const rawUrl = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
        const url = new URL(rawUrl, "http://127.0.0.1:3928");
        if (url.pathname === "/api/search") {
          return jsonResponse(makeRichResponse(url.searchParams.get("q") ?? ""));
        }
        return jsonResponse({ items: [], reports: [], members: [] });
      });

      const { studio } = createStudioMock();
      renderPalette(studio);

      const input = screen.getByTestId("command-palette-input");
      fireEvent.change(input, { target: { value: "M2" } });

      const wiItem = await screen.findByTestId("palette-item-search-work_item-wi-204");
      expect(wiItem.textContent).toContain("WI-204");
      expect(wiItem.textContent).toContain("星际幸存者");
      expect(wiItem.querySelector("mark.gs-v3-palette-mark")?.textContent).toBe("M2");

      expect(screen.getByTestId("palette-item-search-project-p-mist")).toBeTruthy();
      expect(screen.getByTestId("palette-item-search-report-rep-combat-m2")).toBeTruthy();
      expect(screen.getByTestId("palette-item-search-wiki_doc-p-star-docs-qa-m2-checklist-md")).toBeTruthy();
      expect(screen.getByTestId("palette-item-search-member-p-mist-m-art")).toBeTruthy();
      expect(screen.getByTestId("palette-item-search-thread-th-grp-m2")).toBeTruthy();
      expect(screen.getByTestId("palette-item-search-thread-th-dm-art")).toBeTruthy();
      expect(screen.getByTestId("palette-item-search-thread-th-home-star")).toBeTruthy();
    });

    it("supports ArrowDown / ArrowUp / Enter / Escape keyboard navigation on remote hits", async () => {
      vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
        const rawUrl = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
        const url = new URL(rawUrl, "http://127.0.0.1:3928");
        if (url.pathname === "/api/search") {
          return jsonResponse(makeRichResponse("M2"));
        }
        return jsonResponse({ items: [], reports: [], members: [] });
      });

      const { studio, spies } = createStudioMock();
      const { onClose } = renderPalette(studio);

      const input = screen.getByTestId("command-palette-input");
      fireEvent.change(input, { target: { value: "M2" } });
      await screen.findByTestId("palette-item-search-work_item-wi-204");

      fireEvent.keyDown(input, { key: "ArrowDown" });
      fireEvent.keyDown(input, { key: "Enter" });

      // V-24: Enter on a work_item hit opens RightDock without hijacking the center workspace
      expect(spies.openProjectView).not.toHaveBeenCalled();
      expect(spies.openRightDockPane).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: "work_item",
          payload: { projectId: "p-star", itemId: "wi-204" },
        }),
      );
      expect(onClose).toHaveBeenCalledTimes(1);

      fireEvent.keyDown(input, { key: "Escape" });
      expect(onClose).toHaveBeenCalledTimes(2);
    });

    it("navigates accurately for project, work_item, report, wiki_doc, member, and thread (channel/dm/home)", async () => {
      vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
        const rawUrl = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
        const url = new URL(rawUrl, "http://127.0.0.1:3928");
        if (url.pathname === "/api/search") {
          return jsonResponse(makeRichResponse("M2"));
        }
        return jsonResponse({ items: [], reports: [], members: [] });
      });

      const { studio, spies } = createStudioMock();
      const { onClose } = renderPalette(studio);
      const input = screen.getByTestId("command-palette-input");
      fireEvent.change(input, { target: { value: "M2" } });
      await screen.findByTestId("palette-item-search-project-p-mist");

      // 1. project -> board overview
      fireEvent.click(screen.getByTestId("palette-item-search-project-p-mist"));
      expect(spies.openProjectView).toHaveBeenLastCalledWith("p-mist", "overview", { navigationMode: "peer" });
      expect(window.localStorage.getItem("gamestudio_v3_board_view:p-mist")).toBe("overview");

      // 2. work_item -> V-24: click opens work_item dock pane without leaving current center view
      fireEvent.click(screen.getByTestId("palette-item-search-work_item-wi-204"));
      expect(spies.openRightDockPane).toHaveBeenLastCalledWith(
        expect.objectContaining({
          kind: "work_item",
          payload: { projectId: "p-star", itemId: "wi-204" },
        }),
      );

      // 3. report -> V-24: click opens task_report in RightDock without hijacking center
      fireEvent.click(screen.getByTestId("palette-item-search-report-rep-combat-m2"));
      expect(spies.openRightDockPane).toHaveBeenLastCalledWith(
        expect.objectContaining({
          kind: "task_report",
          payload: { projectId: "p-star", taskId: "rep-combat-m2" },
        }),
      );

      // 4. wiki_doc -> V-24: click opens knowledge_doc in RightDock without hijacking center
      fireEvent.click(screen.getByTestId("palette-item-search-wiki_doc-p-star-docs-qa-m2-checklist-md"));
      expect(spies.openRightDockPane).toHaveBeenLastCalledWith(
        expect.objectContaining({
          kind: "knowledge_doc",
          payload: expect.objectContaining({ projectId: "p-star", path: "docs/qa/m2-checklist.md" }),
        }),
      );

      // 5. member -> V-24: click opens member_profile in RightDock without hijacking center
      fireEvent.click(screen.getByTestId("palette-item-search-member-p-mist-m-art"));
      expect(spies.openRightDockPane).toHaveBeenLastCalledWith(
        expect.objectContaining({
          kind: "member_profile",
          payload: expect.objectContaining({ projectId: "p-mist", memberId: "m-art" }),
        }),
      );

      // 6a. thread (channel) -> comm group selection
      fireEvent.click(screen.getByTestId("palette-item-search-thread-th-grp-m2"));
      expect(JSON.parse(window.localStorage.getItem("gamestudio_v3_comm_sel:p-star") || "{}")).toEqual({
        kind: "group",
        threadId: "th-grp-m2",
      });

      // 6b. thread (dm) -> comm member + threadId selection
      fireEvent.click(screen.getByTestId("palette-item-search-thread-th-dm-art"));
      expect(JSON.parse(window.localStorage.getItem("gamestudio_v3_comm_sel:p-mist") || "{}")).toEqual({
        kind: "member",
        memberId: "m-art",
        threadId: "th-dm-art",
      });

      // 6c. thread (home) -> comm supervisor selection
      fireEvent.click(screen.getByTestId("palette-item-search-thread-th-home-star"));
      expect(JSON.parse(window.localStorage.getItem("gamestudio_v3_comm_sel:p-star") || "{}")).toEqual({
        kind: "supervisor",
      });

      // 3b. report + Meta+Enter on command-palette-input -> smart-routes to Work/center via openTaskReport(..., { navigationMode: "drill", target: "center" })
      const reportRow = screen.getByTestId("palette-item-search-report-rep-combat-m2");
      fireEvent.mouseEnter(reportRow);
      fireEvent.keyDown(input, { key: "Enter", metaKey: true });
      expect(spies.openTaskReport).toHaveBeenLastCalledWith("rep-combat-m2", "p-star", {
        navigationMode: "drill",
        target: "center",
      });

      expect(onClose).toHaveBeenCalledTimes(9);
    });

    it("preserves local actions including settings, theme, new project, and new work item", async () => {
      const reqCreateSpy = vi.spyOn(overviewData, "requestBoardCreateWorkItem").mockImplementation(() => {});
      vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse({ items: [], reports: [], members: [] }));

      const { studio, spies } = createStudioMock();
      renderPalette(studio);

      fireEvent.click(await screen.findByTestId("palette-item-action-settings"));
      expect(spies.openSettings).toHaveBeenCalledWith("general");

      fireEvent.click(screen.getByTestId("palette-item-action-theme"));
      expect(spies.toggleTheme).toHaveBeenCalledTimes(1);

      fireEvent.click(screen.getByTestId("palette-item-action-new-project"));
      expect(spies.openCreateProjectModal).toHaveBeenCalledWith("idea");

      fireEvent.click(screen.getByTestId("palette-item-action-new-work-item"));
      expect(reqCreateSpy).toHaveBeenCalledWith("p-star");
    });

    it("shows loading state, empty state, and degrades gracefully to local search on API failure", async () => {
      const pendingBox: { resolve: ((res: Response) => void) | null } = { resolve: null };
      let mode: "pending" | "empty" | "error" = "pending";

      vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
        const rawUrl = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
        const url = new URL(rawUrl, "http://127.0.0.1:3928");
        if (url.pathname === "/api/search") {
          if (mode === "pending") {
            return new Promise<Response>((resolve) => {
              pendingBox.resolve = resolve;
            });
          }
          if (mode === "empty") {
            return Promise.resolve(jsonResponse(makeEmptyResponse(url.searchParams.get("q") ?? "")));
          }
          return Promise.resolve(jsonResponse({ error: "boom" }, 500));
        }
        return Promise.resolve(jsonResponse({ items: [], reports: [], members: [] }));
      });

      const { studio } = createStudioMock();
      renderPalette(studio);
      const input = screen.getByTestId("command-palette-input");

      // Loading state
      fireEvent.change(input, { target: { value: "雾岛" } });
      expect(await screen.findByTestId("command-palette-search-status")).toBeTruthy();

      // Empty state
      mode = "empty";
      pendingBox.resolve?.(jsonResponse(makeEmptyResponse("雾岛")));
      fireEvent.change(input, { target: { value: "完全不存在词条zzz" } });
      await waitFor(() => {
        expect(screen.getByText("没有匹配的结果")).toBeTruthy();
      });

      // Error / offline fallback keeps local project hit visible without crashing
      mode = "error";
      fireEvent.change(input, { target: { value: "星际幸存者" } });
      expect(await screen.findByTestId("command-palette-search-fallback")).toBeTruthy();
      expect(screen.getByTestId("palette-item-proj-board-p-star")).toBeTruthy();
      expect(screen.queryByText("不可访问项目")).toBeNull();
    });

    it("adapts cleanly on mobile 390x844 as a Sheet with cancel button and overflow-safe rows", async () => {
      Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: 390 });
      Object.defineProperty(window, "innerHeight", { configurable: true, writable: true, value: 844 });
      vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
        const rawUrl = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
        const url = new URL(rawUrl, "http://127.0.0.1:3928");
        if (url.pathname === "/api/search") {
          return jsonResponse(makeRichResponse("M2"));
        }
        return jsonResponse({ items: [], reports: [], members: [] });
      });

      const { studio } = createStudioMock();
      const { onClose } = renderPalette(studio);

      const dialog = await screen.findByTestId("command-palette-dialog");
      expect(dialog.getAttribute("data-presentation")).toBe("sheet");

      const input = screen.getByTestId("command-palette-input");
      fireEvent.change(input, { target: { value: "M2" } });
      const row = await screen.findByTestId("palette-item-search-work_item-wi-204");
      expect(row.className).toContain("min-h-[44px]");
      expect(row.className).toContain("overflow-hidden");

      const scrollBox = screen.getByTestId("command-palette-results");
      expect(scrollBox.className).toContain("overflow-x-hidden");

      fireEvent.click(screen.getByTestId("command-palette-mobile-cancel"));
      expect(onClose).toHaveBeenCalledTimes(1);
    });
  });
});

describe("[ui-v3-native-notifications]", () => {
  interface MockLocalNotifications {
    checkPermissions: ReturnType<typeof vi.fn>;
    requestPermissions: ReturnType<typeof vi.fn>;
    schedule: ReturnType<typeof vi.fn>;
    cancel: ReturnType<typeof vi.fn>;
    removeDeliveredNotifications: ReturnType<typeof vi.fn>;
    addListener: ReturnType<typeof vi.fn>;
    emitAction: (event: unknown) => void;
    removedCount: () => number;
  }

  function createMockLocalNotifications(
    initialDisplay: "prompt" | "granted" | "denied" = "prompt",
  ): MockLocalNotifications {
    let permissionState = initialDisplay;
    let listener: ((event: unknown) => void) | null = null;
    let removed = 0;

    return {
      checkPermissions: vi.fn(async () => ({ display: permissionState })),
      requestPermissions: vi.fn(async () => {
        permissionState = "granted";
        return { display: permissionState };
      }),
      schedule: vi.fn(async () => ({ notifications: [] })),
      cancel: vi.fn(async () => undefined),
      removeDeliveredNotifications: vi.fn(async () => undefined),
      addListener: vi.fn(async (eventName: string, fn: (event: unknown) => void) => {
        if (eventName === "localNotificationActionPerformed") {
          listener = fn;
        }
        return {
          remove: async () => {
            removed += 1;
            listener = null;
          },
        };
      }),
      emitAction: (event: unknown) => {
        listener?.(event);
      },
      removedCount: () => removed,
    };
  }

  function installNativeCapacitor(plugin: MockLocalNotifications) {
    (window as unknown as Record<string, unknown>).Capacitor = {
      isNativePlatform: () => true,
      getPlatform: () => "ios",
      Plugins: {
        LocalNotifications: plugin,
      },
    };
  }

  function makeEntry(overrides: Partial<NotificationEntry> = {}): NotificationEntry {
    return {
      id: overrides.id ?? "n-1",
      category: overrides.category ?? "needs_you",
      title: overrides.title ?? "待拍板：确认武器平衡",
      description: overrides.description ?? "主策划等待确认方案 A/B",
      tone: overrides.tone ?? "warning",
      createdAt: overrides.createdAt ?? 1_766_500_000_000,
      read: overrides.read ?? false,
      projectId: overrides.projectId ?? "p-star",
      projectName: overrides.projectName ?? "星际幸存者",
      source: overrides.source ?? "store",
    };
  }

  describe("G-14 · Native local notifications wrapper & NotificationCenter integration", () => {
    beforeEach(() => {
      window.localStorage.clear();
      delete (window as unknown as Record<string, unknown>).Capacitor;
      resetNotificationsStoreForTests();
      resetNativeNotificationsForTests();
    });

    afterEach(() => {
      delete (window as unknown as Record<string, unknown>).Capacitor;
      resetNativeNotificationsForTests();
      vi.restoreAllMocks();
    });

    it("stays a safe no-op on non-native Web environments and renders honest unsupported note", async () => {
      const syncRes = await syncNativeNotifications([makeEntry()], { enabled: true });
      expect(syncRes).toEqual({
        supported: false,
        enabled: true,
        permission: "unsupported",
        scheduled: 0,
        cancelled: 0,
      });

      const unregister = registerNativeNotificationTapHandler(vi.fn());
      expect(() => unregister()).not.toThrow();

      render(<NotificationCenter open={true} onClose={vi.fn()} />);
      const note = screen.getByTestId("notification-center-native-unsupported");
      expect(note.textContent).toContain("当前使用应用内提醒");
      expect(note.textContent).not.toContain("APNs/FCM");
      expect(screen.getByTestId("notification-center-native-info").getAttribute("title")).toContain("APNs/FCM");
      expect(screen.queryByTestId("notification-center-native-toggle")).toBeNull();
    });

    it("requests permission only on user toggle gesture, persists preference, schedules unread items with dedup, and cancels on read", async () => {
      const plugin = createMockLocalNotifications("prompt");
      installNativeCapacitor(plugin);

      pushStudioNotification({
        id: "notif-a",
        category: "needs_you",
        title: "Boss 冷却待确认",
        description: "请拍板数值区间",
        projectId: "p-star",
        projectName: "星际幸存者",
      });

      render(<NotificationCenter open={true} onClose={vi.fn()} />);

      // Default off: never auto-prompts OS permission on mount
      expect(readNativeNotificationsEnabled()).toBe(false);
      expect(plugin.requestPermissions).not.toHaveBeenCalled();

      const toggle = screen.getByTestId("notification-center-native-toggle");
      expect(toggle.getAttribute("aria-checked")).toBe("false");

      // User gesture turns switch on -> requests permission -> persists -> schedules
      fireEvent.click(toggle);
      await waitFor(() => expect(plugin.requestPermissions).toHaveBeenCalledTimes(1));
      await waitFor(() => expect(plugin.schedule).toHaveBeenCalledTimes(1));
      expect(window.localStorage.getItem(NATIVE_NOTIFICATIONS_PREF_KEY)).toBe("1");

      const expectedId = notificationEntryToNativeId("notif-a");
      expect(plugin.schedule).toHaveBeenCalledWith({
        notifications: [
          {
            id: expectedId,
            title: "Boss 冷却待确认",
            body: "请拍板数值区间",
            extra: {
              notificationId: "notif-a",
              category: "needs_you",
              projectId: "p-star",
              projectName: "星际幸存者",
              source: "store",
            },
          },
        ],
      });

      // Re-syncing identical unread entries must NOT re-schedule (deduplicated)
      const dedupRes = await syncNativeNotifications([
        makeEntry({
          id: "notif-a",
          title: "Boss 冷却待确认",
          description: "请拍板数值区间",
        }),
      ]);
      expect(dedupRes.scheduled).toBe(0);
      expect(plugin.schedule).toHaveBeenCalledTimes(1);

      // Marking read cancels the previously scheduled native ID
      markNotificationRead("notif-a");
      await waitFor(() => expect(plugin.cancel).toHaveBeenCalled());
      expect(plugin.cancel).toHaveBeenCalledWith({
        notifications: [{ id: expectedId }],
      });
      expect(plugin.removeDeliveredNotifications).toHaveBeenCalledWith({
        notifications: [{ id: expectedId }],
      });

      clearStudioNotifications();
    });

    it("caps batch scheduling size to MAX_NATIVE_NOTIFICATION_BATCH and gracefully degrades when permission is denied or throws", async () => {
      const grantedPlugin = createMockLocalNotifications("granted");
      installNativeCapacitor(grantedPlugin);
      writeNativeNotificationsEnabled(true);

      const many = Array.from({ length: MAX_NATIVE_NOTIFICATION_BATCH + 8 }, (_, idx) =>
        makeEntry({
          id: `batch-${idx}`,
          title: `消息 ${idx}`,
          createdAt: 1_766_500_000_000 + idx,
        }),
      );
      const res = await syncNativeNotifications(many);
      expect(res.scheduled).toBe(MAX_NATIVE_NOTIFICATION_BATCH);
      const scheduledBatch = grantedPlugin.schedule.mock.calls[0]?.[0]?.notifications;
      expect(scheduledBatch).toHaveLength(MAX_NATIVE_NOTIFICATION_BATCH);

      // Now simulate denied permission in UI
      resetNativeNotificationsForTests();
      window.localStorage.clear();
      const deniedPlugin = createMockLocalNotifications("denied");
      deniedPlugin.requestPermissions.mockResolvedValue({ display: "denied" });
      installNativeCapacitor(deniedPlugin);

      render(<NotificationCenter open={true} onClose={vi.fn()} />);
      fireEvent.click(screen.getByTestId("notification-center-native-toggle"));
      expect(await screen.findByTestId("notification-center-native-status")).toHaveTextContent(
        "未授予系统通知权限",
      );
      expect(readNativeNotificationsEnabled()).toBe(false);
      expect(deniedPlugin.schedule).not.toHaveBeenCalled();

      // Exception during schedule does not crash
      resetNativeNotificationsForTests();
      const brokenPlugin = createMockLocalNotifications("granted");
      brokenPlugin.schedule.mockRejectedValue(new Error("OS bridge error"));
      installNativeCapacitor(brokenPlugin);
      const errRes = await syncNativeNotifications([makeEntry({ id: "err-1" })], { enabled: true });
      expect(errRes.scheduled).toBe(0);
    });

    it("cancels scheduled notifications when user disables the preference toggle", async () => {
      const plugin = createMockLocalNotifications("granted");
      installNativeCapacitor(plugin);
      writeNativeNotificationsEnabled(true);

      const entry = makeEntry({ id: "toggle-off-1" });
      await syncNativeNotifications([entry], { enabled: true });
      expect(plugin.schedule).toHaveBeenCalledTimes(1);

      const offRes = await syncNativeNotifications([entry], { enabled: false });
      expect(offRes.cancelled).toBe(1);
      expect(plugin.cancel).toHaveBeenCalledWith({
        notifications: [{ id: notificationEntryToNativeId("toggle-off-1") }],
      });
    });

    it("registers localNotificationActionPerformed once, routes tap payloads, and cleans up handle", async () => {
      const plugin = createMockLocalNotifications("granted");
      installNativeCapacitor(plugin);

      const onOpenA = vi.fn<(payload: NativeNotificationTapPayload) => void>();
      const onOpenB = vi.fn<(payload: NativeNotificationTapPayload) => void>();

      const disposeA = registerNativeNotificationTapHandler(onOpenA);
      const disposeB = registerNativeNotificationTapHandler(onOpenB);
      await waitFor(() => expect(plugin.addListener).toHaveBeenCalledTimes(1));

      plugin.emitAction({
        actionId: "tap",
        notification: {
          id: 123456,
          title: "提及",
          body: "@制作人 查看稿件",
          extra: {
            notificationId: "org-inbox-99",
            category: "mention",
            projectId: "p-star",
            projectName: "星际幸存者",
            source: "external",
          },
        },
      });

      expect(onOpenA).not.toHaveBeenCalled();
      expect(onOpenB).toHaveBeenCalledWith({
        notificationId: "org-inbox-99",
        category: "mention",
        projectId: "p-star",
        projectName: "星际幸存者",
        source: "external",
        rawExtra: {
          notificationId: "org-inbox-99",
          category: "mention",
          projectId: "p-star",
          projectName: "星际幸存者",
          source: "external",
        },
      });

      disposeA();
      disposeB();
      await waitFor(() => expect(plugin.removedCount()).toBe(1));
    });

    it("does not clobber mocked window.Capacitor globals when LocalNotifications plugin is absent", async () => {
      const hapticsSelectionChanged = vi.fn(async () => undefined);
      (window as unknown as Record<string, unknown>).Capacitor = {
        isNativePlatform: () => true,
        getPlatform: () => "android",
        Plugins: {
          Haptics: { selectionChanged: hapticsSelectionChanged },
        },
      };

      const syncRes = await syncNativeNotifications([makeEntry({ id: "no-plugin-1" })], {
        enabled: true,
      });
      expect(syncRes.supported).toBe(false);

      const dispose = registerNativeNotificationTapHandler(vi.fn());
      await Promise.resolve();
      dispose();

      const cap = (window as unknown as {
        Capacitor: {
          isNativePlatform: () => boolean;
          getPlatform: () => string;
          Plugins: { Haptics: { selectionChanged: unknown }; LocalNotifications?: unknown };
        };
      }).Capacitor;
      expect(cap.isNativePlatform()).toBe(true);
      expect(cap.getPlatform()).toBe("android");
      expect(cap.Plugins.Haptics.selectionChanged).toBe(hapticsSelectionChanged);
      expect(cap.Plugins.LocalNotifications).toBeUndefined();
    });
  });
});

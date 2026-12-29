import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type {
  OrgProjectCostSummary,
  Project,
  ProjectOrgMember,
  WorkItem,
} from "@gamestudio/protocol";
import { api } from "../src/lib/api";
import {
  getMobileNavStackSnapshot,
  resetMobileNavStackForTests,
} from "../src/lib/mobile-navigation";
import { resetInboxCol2StoreForTests } from "../src/lib/v3/inbox-col2-store";
import { resetSnoozedInboxIdsForTests } from "../src/lib/v3/inbox-sections";
import { resetScopedWorkItemsCacheForTests } from "../src/lib/v3/use-scoped-work-items";
import { clearProjectOverviewCache } from "../src/lib/v3/use-project-overview-data";
import {
  resetInboxCategoryFilterForTests,
} from "../src/components/v3/shell/Col2DomainHost";
import type { StudioContextValue } from "../src/lib/store";
import type { NeedsYouItem } from "../src/lib/v3/needs-you";
import { ToastProvider } from "../src/components/ui/Toast";
import { MobileNeedsYouPage } from "../src/components/v3/mobile/MobileNeedsYouPage";
import { MobileShellHeader } from "../src/components/v3/shell/MobileShell";
import { TurnBasedInboxView } from "../src/components/v3/inbox/TurnBasedInboxView";
import { MobileProjectsTabView } from "../src/components/v3/mobile/MobileProjectsTabView";
import { MobileProjectWorkbench } from "../src/components/v3/mobile/MobileProjectWorkbench";
import { BoardKanbanView } from "../src/components/v3/board/BoardKanbanView";

const REPO_ROOT = path.resolve(__dirname, "../../..");
const NOW = 1_766_900_000_000;

const PROJECT_A: Project = {
  id: "proj-alpha",
  name: "星际幸存者",
  slug: "star-survivor",
  description: "动作肉鸽",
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

const PROJECT_B: Project = {
  id: "proj-beta",
  name: "深空塔防",
  slug: "deep-td",
  description: "科幻塔防",
  engineType: "web",
  priority: 80,
  status: "active",
  defaultWorkspaceMode: "git_worktree",
  baseBranch: "main",
  gitRemote: "origin",
  artifactRetentionDays: 30,
  settings: {},
  createdAt: NOW,
  updatedAt: NOW,
};

function makeWorkItem(overrides: Partial<WorkItem> = {}): WorkItem {
  return {
    id: "wi-1",
    projectId: PROJECT_A.id,
    number: 101,
    title: "实现武器连击系统",
    descriptionMd: "补充连击判定与反馈",
    doneMeans: "单测通过且手感确认",
    status: "in_progress",
    lifecycleStage: "executing",
    priority: "p1",
    phaseName: "M1 核心战斗",
    assigneeMemberId: "m-dev",
    ownerMemberId: "m-owner",
    parentItemId: null,
    dependsOnItemIds: [],
    tags: [],
    progressPct: 50,
    estimatedMinutes: 120,
    actualStartAt: NOW - 3600_000,
    startAt: NOW - 86_400_000,
    dueAt: NOW + 86_400_000,
    completedAt: null,
    archivedAt: null,
    reportCount: 0,
    hasPlan: false,
    explorePlanIds: [],
    childCount: 0,
    version: 1,
    createdAt: NOW - 10_000,
    updatedAt: NOW - 1000,
    ...overrides,
  } as WorkItem;
}

const SAMPLE_MEMBERS: ProjectOrgMember[] = [
  {
    projectId: PROJECT_A.id,
    memberId: "m-dir",
    displayName: "项目总管",
    kind: "bot",
    orgRole: "director",
    title: "制作统筹",
    enabled: true,
    avatar: { avatarId: "producer-01" },
    reportsToMemberId: null,
    createdAt: NOW,
    updatedAt: NOW,
  } as unknown as ProjectOrgMember,
  {
    projectId: PROJECT_A.id,
    memberId: "m-dev",
    displayName: "林枫",
    kind: "human",
    orgRole: "member",
    title: "主程序",
    enabled: true,
    avatar: { avatarId: "engineer-01" },
    reportsToMemberId: "m-dir",
    createdAt: NOW,
    updatedAt: NOW,
  } as unknown as ProjectOrgMember,
];

const mockStudioRef: { current: StudioContextValue } = {
  current: {} as StudioContextValue,
};
const mockV3Ref: { current: Record<string, unknown> | null } = { current: null };

vi.mock("../src/lib/store", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/lib/store")>();
  return {
    ...actual,
    useStudio: () => mockStudioRef.current,
    useOptionalStudio: () => mockStudioRef.current,
  };
});

vi.mock("../src/lib/v3/workspace-context", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/lib/v3/workspace-context")>();
  return {
    ...actual,
    useOptionalWorkspaceV3: () => mockV3Ref.current ?? actual.useOptionalWorkspaceV3(),
  };
});

function makeStudio(overrides: Partial<StudioContextValue> = {}): StudioContextValue {
  return {
    authStatus: "authenticated",
    user: { id: "u-owner", username: "admin", displayName: "林川", role: "admin" },
    producerMemberId: "m-owner",
    projects: [PROJECT_A, PROJECT_B],
    selectedProjectId: PROJECT_A.id,
    activeTab: "triage",
    projectViewMode: "comm",
    dispatchOverview: {
      projects: [
        {
          projectId: PROJECT_A.id,
          projectName: PROJECT_A.name,
          runningCount: 2,
          activeWorkersCount: 2,
          pendingDecisionCount: 1,
        },
        {
          projectId: PROJECT_B.id,
          projectName: PROJECT_B.name,
          runningCount: 0,
          activeWorkersCount: 0,
          pendingDecisionCount: 0,
        },
      ],
      pendingDecisions: [],
      pendingEvolutions: [],
    } as never,
    inbox: { blockers: [], gates: [] },
    orgInboxVersion: 0,
    globalBoardVersion: 0,
    workItemsVersionByProject: {},
    dispatchVersionByProject: {},
    orgMembersVersionByProject: {},
    can: () => true,
    bumpWorkItemsVersion: vi.fn(),
    bumpOrgMembersVersion: vi.fn(),
    refreshInbox: vi.fn(async () => undefined),
    refreshChats: vi.fn(async () => undefined),
    refreshRuntimeAndDispatch: vi.fn(async () => undefined),
    ...overrides,
  } as unknown as StudioContextValue;
}

function makeEmptyOrgInbox() {
  return {
    needsYouItems: [],
    assignedToMeItems: [],
    deliveries: [],
    directorDigests: [],
    pendingMemberProposals: [],
  };
}

describe("Mobile v9.0 Phase C — Inbox Zero & Single-Project Mobile Workbench", () => {
  const originalWidth = window.innerWidth;

  beforeEach(() => {
    window.localStorage.clear();
    resetMobileNavStackForTests();
    resetInboxCol2StoreForTests();
    resetSnoozedInboxIdsForTests();
    resetInboxCategoryFilterForTests();
    resetScopedWorkItemsCacheForTests();
    clearProjectOverviewCache();

    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: 390,
    });

    mockStudioRef.current = makeStudio();
    mockV3Ref.current = {
      isAllProjectsScope: true,
      needsYouItems: [],
      overviewError: null,
      projectAttentionById: {
        [PROJECT_A.id]: { runningCount: 2, needsYouCount: 1 },
        [PROJECT_B.id]: { runningCount: 0, needsYouCount: 0 },
      },
      selectAllProjectsScope: vi.fn(),
      refreshOverview: vi.fn(async () => undefined),
      refreshOrgInbox: vi.fn(async () => undefined),
      enterProjectComm: vi.fn(),
    };

    vi.spyOn(api, "getPersonalOrgInbox").mockResolvedValue(makeEmptyOrgInbox() as never);
    vi.spyOn(api, "getGlobalDispatchBoard").mockResolvedValue({
      tasks: [],
      recentReports: [],
      projects: [],
      capacity: { used: 0, max: 4 },
      totals: {},
    } as never);
    vi.spyOn(api, "listWorkItems").mockResolvedValue({
      items: [
        makeWorkItem({ id: "wi-1", number: 101, title: "武器连击判定", status: "in_progress", lifecycleStage: "executing" }),
        makeWorkItem({ id: "wi-2", number: 102, title: "UI 布局对齐", status: "planned", lifecycleStage: "backlog" }),
        makeWorkItem({ id: "wi-3", number: 103, title: "Boss 动画验收", status: "in_progress", lifecycleStage: "reviewing" }),
        makeWorkItem({ id: "wi-4", number: 104, title: "音频混响调优", status: "done", lifecycleStage: "completed", progressPct: 100 }),
      ],
    } as never);
    vi.spyOn(api, "listProjectOrgMembers").mockResolvedValue({
      members: SAMPLE_MEMBERS,
      orgSettings: { orgMode: "team", autoCreateItemForL1Tickets: false },
      effectivePermissions: { manage_org: true },
    } as never);
    vi.spyOn(api, "listOrgMemberProposals").mockResolvedValue({ proposals: [] } as never);
    vi.spyOn(api, "getProjectDispatch").mockResolvedValue({
      thread: { id: "th-1", projectId: PROJECT_A.id, status: "idle" },
      messages: [],
      jobs: [],
      screenshots: [],
      metrics: { totalCostUsd: 0.42 },
    } as never);
    vi.spyOn(api, "listProjectTaskReports").mockResolvedValue({ reports: [] } as never);
    vi.spyOn(api, "getDirectorDailyDigest").mockResolvedValue({ digest: null } as never);
    vi.spyOn(api, "listProjectBotTurns").mockResolvedValue({ turns: [] } as never);
    vi.spyOn(api, "getProjectOrgCosts").mockResolvedValue({
      projectId: PROJECT_A.id,
      windowDays: 1,
      sinceTs: NOW - 86_400_000,
      coordinationTurns: 4,
      heldTurns: 0,
      coordinationTokens: 3000,
      coordinationCostUsd: 0.05,
      executionTokens: 12000,
      executionCostUsd: 0.37,
      totalCostUsd: 0.42,
      overheadRatioPct: 20,
      dailyBudgetUsd: 5,
      byMember: [],
      byItem: [],
      heldByReason: {},
    } satisfies OrgProjectCostSummary);
    vi.spyOn(api, "getProjectRuntimeConfig").mockResolvedValue({
      runtimeConfig: {
        projectId: PROJECT_A.id,
        tokenEconomyMode: "balanced",
        delegationMode: "smart",
        autoGroupMode: "allow_project_auto",
        summaryCadence: "batch_closure",
        overrides: {} as never,
        policy: {} as never,
        updatedAt: NOW,
      },
    } as never);
  });

  afterEach(() => {
    resetMobileNavStackForTests();
    resetInboxCol2StoreForTests();
    resetSnoozedInboxIdsForTests();
    resetInboxCategoryFilterForTests();
    resetScopedWorkItemsCacheForTests();
    clearProjectOverviewCache();
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: originalWidth,
    });
    vi.restoreAllMocks();
  });

  describe("1. Tab 2 「收件箱」 Inbox Zero (mobileMode)", () => {
    it("renders single toolbar (no duplicate inbox-page-header), zero working group, one-tap decision fold + undo toast, mark-read, and full-screen report push", async () => {
      const respondMock = vi.fn(async () => undefined);
      const decisionItem: NeedsYouItem = {
        id: "dispatch:d-1",
        rawEntityId: "d-1",
        source: "dispatch_decision",
        projectId: PROJECT_A.id,
        projectName: PROJECT_A.name,
        title: "选择战斗镜头阻尼方案",
        summary: "请确认是否采用弹性追随方案 B。",
        createdAt: NOW - 120_000,
        options: [
          { label: "采用方案 A", value: "plan_a", tone: "primary" },
          { label: "采用方案 B", value: "plan_b", tone: "default" },
        ],
        respond: respondMock,
      } as NeedsYouItem;

      mockV3Ref.current = {
        ...mockV3Ref.current,
        needsYouItems: [decisionItem],
      };

      vi.spyOn(api, "getGlobalDispatchBoard").mockResolvedValue({
        tasks: [],
        recentReports: [
          {
            taskId: "rep-1",
            projectId: PROJECT_A.id,
            title: "关卡结算 HUD 交付报告",
            executiveSummary: "已完成全分辨率适配",
            status: "done",
            updatedAt: NOW - 60_000,
          },
        ],
        projects: [],
        capacity: { used: 0, max: 4 },
        totals: {},
      } as never);

      render(
        <ToastProvider>
          <MobileNeedsYouPage />
        </ToastProvider>,
      );

      // Single-header law: no duplicate desktop PageHeader on mobile root
      expect(screen.queryByTestId("inbox-page-header")).toBeNull();
      expect(screen.getByTestId("mobile-inbox-toolbar")).toBeInTheDocument();
      expect(screen.queryByTestId("inbox-section-working")).toBeNull();
      expect(screen.queryByTestId("inbox-section-alerts")).toBeNull();
      expect(screen.queryByText("通知中心")).toBeNull();

      // Priority 1 decision card folds immediately with undo toast
      const primaryBtn = await screen.findByTestId("inbox-action-primary-dispatch:d-1");
      expect(primaryBtn).toHaveTextContent("采用方案 A");
      fireEvent.click(primaryBtn);

      expect(screen.queryByTestId("inbox-item-dispatch:d-1")).toBeNull();
      expect(await screen.findByTestId("inbox-undo-toast")).toBeInTheDocument();

      // Undo restores the card
      fireEvent.click(screen.getByTestId("inbox-undo-button"));
      expect(await screen.findByTestId("inbox-item-dispatch:d-1")).toBeInTheDocument();

      // Priority 2 delivery row pushes full-screen report and toggles inboxDetailOpen
      const deliveryOpenBtn = await screen.findByTestId("inbox-open-update-report:rep-1");
      fireEvent.click(deliveryOpenBtn);
      await waitFor(() => {
        expect(getMobileNavStackSnapshot().inboxDetailOpen).toBe(true);
      });
      expect(screen.getByTestId("mobile-inbox-detail-header")).toBeInTheDocument();

      fireEvent.click(screen.getByTestId("inbox-detail-back-btn"));
      await waitFor(() => {
        expect(getMobileNavStackSnapshot().inboxDetailOpen).toBe(false);
      });

      // Right 44px mark-read dismisses delivery from Inbox Zero list
      fireEvent.click(await screen.findByTestId("inbox-mark-read-report:rep-1"));
      expect(screen.queryByTestId("inbox-item-report:rep-1")).toBeNull();
    });

    it("shows Inbox Zero empty state with switch-to-all CTA when scoped to single project while others have unread items", async () => {
      const selectAllProjectsScope = vi.fn();
      mockV3Ref.current = {
        ...mockV3Ref.current,
        isAllProjectsScope: false,
        selectAllProjectsScope,
        needsYouItems: [
          {
            id: "dec:other",
            source: "dispatch_decision",
            projectId: PROJECT_B.id,
            projectName: PROJECT_B.name,
            title: "深空塔防数值确认",
            summary: "等待确认",
            createdAt: NOW,
            options: [{ label: "批准", value: "ok", tone: "primary" }],
            respond: vi.fn(async () => undefined),
          },
        ],
      };

      render(
        <ToastProvider>
          <MobileNeedsYouPage />
        </ToastProvider>,
      );

      expect(await screen.findByTestId("triage-empty-state")).toHaveTextContent("收件箱已清空");
      expect(screen.getByTestId("inbox-empty-view-history-btn")).toBeInTheDocument();
      const switchAllBtn = screen.getByTestId("inbox-empty-view-all-btn");
      fireEvent.click(switchAllBtn);
      expect(selectAllProjectsScope).toHaveBeenCalledTimes(1);
    });
  });

  describe("2. Tab 3 「项目」 Overview (MobileProjectsTabView)", () => {
    it("filters via 3-segment pulse strip (1-tap clearable), renders circular badges, progress bars, scope button, and opens workbench", async () => {
      const user = userEvent.setup();
      const onOpenWorkbench = vi.fn();
      const onSetProjectScope = vi.fn();

      render(
        <MobileProjectsTabView
          projects={[PROJECT_A, PROJECT_B]}
          activeScopeProjectId={PROJECT_A.id}
          onOpenWorkbench={onOpenWorkbench}
          onSetProjectScope={onSetProjectScope}
        />,
      );

      expect(await screen.findByTestId(`mobile-project-progress-${PROJECT_A.id}`)).toHaveTextContent("25%");
      const badge = within(screen.getByTestId(`mobile-project-card-${PROJECT_A.id}`)).getByText("星");
      expect(badge.getAttribute("data-avatar-shape")).toBe("circle");
      expect(badge.className).toContain("rounded-full");
      expect(screen.getByTestId(`mobile-project-needs-pill-${PROJECT_A.id}`)).toBeInTheDocument();
      expect(screen.queryByTestId(`mobile-project-needs-pill-${PROJECT_B.id}`)).toBeNull();

      // Filter to running projects, then tap again to clear in 1 tap
      await user.click(screen.getByTestId("mobile-projects-pulse-running"));
      expect(screen.getByTestId(`mobile-project-card-${PROJECT_A.id}`)).toBeInTheDocument();
      expect(screen.queryByTestId(`mobile-project-card-${PROJECT_B.id}`)).toBeNull();
      await user.click(screen.getByTestId("mobile-projects-pulse-running"));
      expect(screen.getByTestId(`mobile-project-card-${PROJECT_B.id}`)).toBeInTheDocument();

      // Scope button does NOT trigger workbench push
      await user.click(screen.getByTestId(`mobile-project-scope-btn-${PROJECT_B.id}`));
      expect(onSetProjectScope).toHaveBeenCalledWith(PROJECT_B.id);
      expect(onOpenWorkbench).not.toHaveBeenCalled();

      // Card body opens workbench
      await user.click(screen.getByTestId(`mobile-project-open-${PROJECT_A.id}`));
      expect(onOpenWorkbench).toHaveBeenCalledWith(PROJECT_A.id);
    });
  });

  describe("3. Single-Project Mobile Workbench (all 5 sub-tabs)", () => {
    it("renders tasks sub-tab with search/filter, zero empty groups, and pushes WorkItemDetailCanvas hiding workbench header", async () => {
      vi.spyOn(api, "getWorkItemDetail").mockResolvedValue({
        item: makeWorkItem({ id: "wi-1", number: 101, title: "武器连击判定" }),
        events: [],
        linkedReports: [],
        linkedExplorePlans: [],
        linkedTickets: [],
      } as never);

      render(
        <ToastProvider>
          <MobileProjectWorkbench
            project={PROJECT_A}
            subTab="tasks"
            onSubTabChange={vi.fn()}
            onBack={vi.fn()}
            onOpenSupervisorChat={vi.fn()}
            onOpenSearch={vi.fn()}
          />
        </ToastProvider>,
      );

      expect(screen.getByTestId("mobile-workbench-header")).toBeInTheDocument();
      expect(screen.getByTestId("mobile-workbench-subtabs")).toBeInTheDocument();
      expect(await screen.findByTestId("mobile-task-row-wi-1")).toBeInTheDocument();
      expect(screen.queryByTestId("mobile-tasks-group-blocked")).toBeNull();

      fireEvent.click(screen.getByTestId("mobile-task-row-wi-1"));
      await waitFor(() => {
        expect(getMobileNavStackSnapshot().projectDetailOpen).toBe(true);
      });
      expect(screen.queryByTestId("mobile-workbench-header")).toBeNull();
      expect(screen.getByTestId("mobile-task-detail-view")).toBeInTheDocument();
    });

    it("renders single-column board sub-tab (default executing), moves card via Bottom Sheet, and toggles vertical timeline view", async () => {
      const transitionSpy = vi
        .spyOn(api, "transitionWorkItem")
        .mockResolvedValue({ item: makeWorkItem({ id: "wi-1", status: "done", lifecycleStage: "completed" }) } as never);

      render(
        <ToastProvider>
          <MobileProjectWorkbench
            project={PROJECT_A}
            subTab="board"
            onSubTabChange={vi.fn()}
            onBack={vi.fn()}
            onOpenSupervisorChat={vi.fn()}
          />
        </ToastProvider>,
      );

      const activeLane = await screen.findByTestId("mobile-board-active-lane");
      expect(activeLane).toHaveAttribute("data-lane", "executing");
      expect(screen.getByTestId("mobile-board-card-wi-1")).toBeInTheDocument();
      expect(screen.queryByTestId("mobile-board-card-wi-2")).toBeNull();

      // Open 流转状态 Bottom Sheet and move card to completed
      fireEvent.click(screen.getByTestId("mobile-board-move-btn-wi-1"));
      expect(await screen.findByTestId("mobile-board-move-sheet")).toBeInTheDocument();
      fireEvent.click(screen.getByTestId("mobile-board-move-option-completed"));
      await waitFor(() => {
        expect(transitionSpy).toHaveBeenCalledWith(
          PROJECT_A.id,
          "wi-1",
          expect.objectContaining({ toStatus: "done", lifecycleStage: "completed" }),
        );
      });

      // Toggle vertical timeline view
      fireEvent.click(screen.getByTestId("mobile-board-view-toggle"));
      expect(await screen.findByTestId("mobile-board-timeline-view")).toBeInTheDocument();
    });

    it("renders docs sub-tab with collapsed non-empty buckets and pushes clean reader with TOC/annotations sheet", async () => {
      vi.spyOn(api, "getProjectKnowledge").mockResolvedValue({
        items: [
          {
            path: "docs/design/gdd.md",
            title: "核心玩法策划案",
            category: "design",
            docType: "gdd",
            docStatus: "canonical",
            sourceGroup: "docs",
            kind: "markdown",
            excerpt: "核心循环",
            sizeBytes: 1200,
            updatedAt: NOW,
            isLedger: false,
          },
        ],
      } as never);
      vi.spyOn(api, "getProjectKnowledgeFile").mockResolvedValue({
        item: { path: "docs/design/gdd.md", title: "核心玩法策划案", kind: "markdown" },
        content: "# 核心循环\n\n战斗 → 奖励 → 构筑",
      } as never);

      render(
        <ToastProvider>
          <MobileProjectWorkbench
            project={PROJECT_A}
            subTab="docs"
            onSubTabChange={vi.fn()}
            onBack={vi.fn()}
            onOpenSupervisorChat={vi.fn()}
          />
        </ToastProvider>,
      );

      const designBucket = await screen.findByTestId("mobile-docs-bucket-design");
      expect(designBucket).toHaveAttribute("aria-expanded", "false");
      expect(screen.queryByTestId("mobile-docs-bucket-art")).toBeNull();

      fireEvent.click(designBucket);
      fireEvent.click(await screen.findByTestId("mobile-doc-row-docs/design/gdd.md"));
      await waitFor(() => {
        expect(getMobileNavStackSnapshot().projectDetailOpen).toBe(true);
      });
      expect(await screen.findByTestId("mobile-doc-reader-header")).toBeInTheDocument();

      fireEvent.click(screen.getByTestId("mobile-doc-reader-toc-btn"));
      expect(await screen.findByTestId("mobile-doc-toc-sheet")).toBeInTheDocument();

      fireEvent.keyDown(document, { key: "Escape" });
      fireEvent.click(screen.getByTestId("mobile-doc-reader-back"));
      await waitFor(() => {
        expect(getMobileNavStackSnapshot().projectDetailOpen).toBe(false);
      });
    });

    it("renders preview sub-tab hero CTA, fullscreen overlay floating pill, and orientation toggle", async () => {
      render(
        <ToastProvider>
          <MobileProjectWorkbench
            project={PROJECT_A}
            subTab="preview"
            onSubTabChange={vi.fn()}
            onBack={vi.fn()}
            onOpenSupervisorChat={vi.fn()}
          />
        </ToastProvider>,
      );

      expect(screen.getByTestId("mobile-preview-hero-card")).toBeInTheDocument();
      expect(screen.getByTestId("mobile-preview-screenshots-section")).toBeInTheDocument();
      expect(screen.getByTestId("mobile-preview-reports-section")).toBeInTheDocument();

      fireEvent.click(screen.getByTestId("mobile-preview-enter-fullscreen-btn"));
      const overlay = await screen.findByTestId("mobile-fullscreen-preview-overlay");
      expect(overlay).toHaveAttribute("data-orientation", "portrait");
      expect(screen.getByTestId("mobile-preview-floating-pill")).toBeInTheDocument();
      expect(getMobileNavStackSnapshot().projectDetailOpen).toBe(true);

      fireEvent.click(screen.getByTestId("mobile-preview-rotate-btn"));
      expect(overlay).toHaveAttribute("data-orientation", "landscape");

      fireEvent.click(screen.getByTestId("mobile-preview-exit-btn"));
      await waitFor(() => {
        expect(screen.queryByTestId("mobile-fullscreen-preview-overlay")).toBeNull();
        expect(getMobileNavStackSnapshot().projectDetailOpen).toBe(false);
      });
    });

    it("renders team sub-tab with ProjectRuntimePolicySection, 3-tier switch, budget split bar, members, and governance push", async () => {
      const updatePolicySpy = vi
        .spyOn(api, "updateProjectRuntimeConfig")
        .mockResolvedValue({
          runtimeConfig: {
            projectId: PROJECT_A.id,
            tokenEconomyMode: "quality_first",
            delegationMode: "smart",
            autoGroupMode: "allow_project_auto",
            summaryCadence: "batch_closure",
            overrides: {} as never,
            policy: {} as never,
            updatedAt: NOW,
          },
        } as never);

      render(
        <ToastProvider>
          <MobileProjectWorkbench
            project={PROJECT_A}
            subTab="team"
            onSubTabChange={vi.fn()}
            onBack={vi.fn()}
            onOpenSupervisorChat={vi.fn()}
          />
        </ToastProvider>,
      );

      expect(screen.getByTestId("mobile-team-runtime-policy")).toBeInTheDocument();
      fireEvent.click(screen.getByTestId("mobile-team-advanced-policy-toggle"));
      expect(await screen.findByTestId("settings-scheduling-economy-card")).toBeInTheDocument();
      expect(await screen.findByTestId("mobile-team-member-m-dev")).toBeInTheDocument();
      expect(screen.getByTestId("mobile-runtime-budget-split")).toHaveTextContent("20%");

      fireEvent.click(screen.getByTestId("mobile-runtime-tier-quality_first"));
      await waitFor(() => {
        expect(updatePolicySpy).toHaveBeenCalledWith(PROJECT_A.id, {
          tokenEconomyMode: "quality_first",
        });
      });

      fireEvent.click(screen.getByTestId("mobile-team-gov-project_settings"));
      await waitFor(() => {
        expect(getMobileNavStackSnapshot().projectDetailOpen).toBe(true);
      });
      expect(screen.getByTestId("mobile-team-governance-header")).toHaveTextContent("项目设置");
      fireEvent.click(screen.getByTestId("mobile-team-governance-back"));
      await waitFor(() => {
        expect(getMobileNavStackSnapshot().projectDetailOpen).toBe(false);
      });
    });
  });

  describe("4. Mobile BoardKanbanView single-column vs Desktop non-regression", () => {
    it("renders single active column on mobile (390px) with move sheet and timeline toggle, and 4 columns on desktop (1440px)", () => {
      const items = [
        makeWorkItem({ id: "w-1", number: 1, status: "planned", lifecycleStage: "backlog" }),
        makeWorkItem({ id: "w-2", number: 2, status: "in_progress", lifecycleStage: "executing" }),
        makeWorkItem({ id: "w-3", number: 3, status: "in_progress", lifecycleStage: "reviewing" }),
        makeWorkItem({ id: "w-4", number: 4, status: "done", lifecycleStage: "completed" }),
      ];
      const onMove = vi.fn();

      // Mobile (390px): single column ONLY
      const { unmount } = render(
        <BoardKanbanView
          workItems={items}
          jobs={[]}
          dagTasks={[]}
          onOpenWorkItem={vi.fn()}
          onOpenJob={vi.fn()}
          onOpenDagTask={vi.fn()}
          onMoveWorkItemStage={onMove}
        />,
      );

      expect(screen.getByTestId("kanban-column-executing")).toBeInTheDocument();
      expect(screen.queryByTestId("kanban-column-backlog")).toBeNull();
      expect(screen.queryByTestId("kanban-column-reviewing")).toBeNull();
      expect(screen.queryByTestId("kanban-column-completed")).toBeNull();

      fireEvent.click(screen.getByTestId("kanban-mobile-move-w-2"));
      fireEvent.click(screen.getByTestId("kanban-mobile-move-option-completed"));
      expect(onMove).toHaveBeenCalledWith(expect.objectContaining({ id: "w-2" }), "done", "completed");

      fireEvent.click(screen.getByTestId("kanban-mobile-view-toggle"));
      expect(screen.getByTestId("kanban-mobile-timeline-view")).toBeInTheDocument();
      unmount();

      // Desktop (1440px): all 4 columns intact
      Object.defineProperty(window, "innerWidth", {
        configurable: true,
        writable: true,
        value: 1440,
      });
      render(
        <BoardKanbanView
          workItems={items}
          jobs={[]}
          dagTasks={[]}
          onOpenWorkItem={vi.fn()}
          onOpenJob={vi.fn()}
          onOpenDagTask={vi.fn()}
        />,
      );
      expect(screen.getByTestId("kanban-column-backlog")).toBeInTheDocument();
      expect(screen.getByTestId("kanban-column-executing")).toBeInTheDocument();
      expect(screen.getByTestId("kanban-column-reviewing")).toBeInTheDocument();
      expect(screen.getByTestId("kanban-column-completed")).toBeInTheDocument();

      // Desktop inbox header untouched
      render(<TurnBasedInboxView />);
      expect(screen.getByTestId("inbox-page-header")).toBeInTheDocument();
    });

    it("keeps mobile-workbench.css free of backdrop-filter, left accent borders, and sub-11px fonts", () => {
      const css = fs.readFileSync(
        path.join(REPO_ROOT, "apps/web/src/styles/v3/mobile-workbench.css"),
        "utf8",
      );
      expect(css).not.toMatch(/backdrop-filter/i);
      expect(css).not.toMatch(/border-left\s*:\s*(?:1\.[5-9]|[2-9])/i);
      expect(css).not.toMatch(/font-size\s*:\s*(?:[0-9]|10)px\b/);
    });

    it("keeps mobile inbox update timestamp non-wrapping and Board timeline toggle separated", () => {
      const inboxSrc = fs.readFileSync(
        path.join(REPO_ROOT, "apps/web/src/components/v3/inbox/TurnBasedInboxView.tsx"),
        "utf8",
      );
      expect(inboxSrc).toMatch(/shrink-0 whitespace-nowrap[\s\S]{0,120}formatRelativeClock\(item\.timestamp\)/);

      const boardSrc = fs.readFileSync(
        path.join(REPO_ROOT, "apps/web/src/components/v3/mobile/workbench/MobileWorkbenchBoardTab.tsx"),
        "utf8",
      );
      expect(boardSrc).toContain('gs-hairline-l flex shrink-0 items-center pl-2');
    });

    it("v9.1: integrates single 48px Inbox header with filter & mark-all-read inside header and ZERO stacked toolbar", async () => {
      vi.spyOn(api, "getGlobalDispatchBoard").mockResolvedValue({
        tasks: [],
        recentReports: [
          {
            taskId: "rep-hdr-1",
            projectId: PROJECT_A.id,
            title: "关卡结算交付",
            executiveSummary: "已完成",
            status: "done",
            updatedAt: NOW - 60_000,
          },
        ],
        projects: [],
        capacity: { used: 0, max: 4 },
        totals: {},
      } as never);

      render(
        <ToastProvider>
          <div className="flex flex-col">
            <MobileShellHeader
              activeMobileRootTab="inbox"
              headerProps={{
                settingsSection: "general",
                connectionChannel: "lan_direct",
                onOpenSettings: vi.fn(),
                displayName: "制作人",
                username: "admin",
                roleLabel: "Owner",
                mustChangePassword: false,
                loadingData: false,
                topAccountMenuOpen: false,
                onTopAccountMenuOpenChange: vi.fn(),
                onOpenAccountModal: vi.fn(),
                onRefreshAll: vi.fn(),
                onLogout: vi.fn(),
                activeTab: "inbox",
                projectViewMode: "comm",
                projectName: "3DBubbleShoter",
                wsStatus: "connected",
                triageCount: 1,
                activeWorkersCount: 0,
                mobileDrawerOpen: false,
                executionDrawerOpen: false,
                onOpenDrawer: vi.fn(),
                onToggleExecutionDrawer: vi.fn(),
                onNavigateBack: vi.fn(),
                canGoBack: false,
              }}
            />
            <MobileNeedsYouPage />
          </div>
        </ToastProvider>,
      );

      await screen.findByTestId("inbox-item-report:rep-hdr-1");
      const header = screen.getByTestId("mobile-project-header");
      expect(within(header).getByTestId("mobile-header-view-label")).toHaveTextContent(/^收件箱$/);
      expect(within(header).getByTestId("inbox-filter-trigger")).toBeInTheDocument();
      expect(within(header).getByTestId("inbox-mark-all-read-btn")).toBeInTheDocument();
      expect(within(header).queryByTestId("mobile-open-inspector-button")).toBeNull();
      expect(screen.queryByTestId("mobile-inbox-toolbar")).toBeNull();
    });
  });
});

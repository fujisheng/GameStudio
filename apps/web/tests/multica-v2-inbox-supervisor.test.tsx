import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  DirectorDailyDigest,
  OrgInboxMessageItem,
  OrgProjectPermissionsMap,
  ProjectOrgMember,
  WorkItem,
} from "@gamestudio/protocol";
import { api } from "../src/lib/api";
import {
  buildTurnBasedInbox,
  countTurnBasedInbox,
  filterTurnBasedInboxByScope,
  INBOX_UNDO_WINDOW_MS,
  resetSnoozedInboxIdsForTests,
  snoozeInboxItem,
  unsnoozeInboxItem,
  usePendingHiddenInboxIds,
  useSnoozedInboxIds,
} from "../src/lib/v3/inbox-sections";
import {
  buildNeedsYouQueue,
  buildProjectAttentionMap,
  type NeedsYouItem,
} from "../src/lib/v3/needs-you";
import {
  mergeNotificationEntries,
  normalizeNeedsYouNotifId,
} from "../src/lib/v3/notifications";
import { TurnBasedInboxView } from "../src/components/v3/inbox/TurnBasedInboxView";
import { resetInboxCategoryFilterForTests } from "../src/components/v3/shell/Col2DomainHost";
import { SupervisorReportView } from "../src/components/v3/comm/SupervisorReportView";
import { GlobalQueueRightDockPane } from "../src/components/right-dock/GlobalQueueRightDockPane";

const mockOpenRightDockPane = vi.fn();
const mockRefreshRuntimeAndDispatch = vi.fn(async () => undefined);
const mockRefreshInbox = vi.fn(async () => undefined);
const mockBumpWorkItemsVersion = vi.fn();
const mockMarkDecisionResolved = vi.fn();
const mockOpenProjectView = vi.fn();
const mockOpenTaskInspector = vi.fn();
const mockV3RefreshOverview = vi.fn(async () => undefined);
const mockV3RefreshOrgInbox = vi.fn(async () => undefined);

const mockStudioState: Record<string, unknown> = {};
const mockV3State: { current: Record<string, unknown> | null } = { current: null };

vi.mock("../src/lib/store", () => ({
  StudioContext: {
    Provider: ({ children }: { children: React.ReactNode }) => children,
  },
  useStudio: () => mockStudioState,
  useOptionalStudio: () => mockStudioState,
}));

vi.mock("../src/lib/v3/workspace-context", () => ({
  useOptionalWorkspaceV3: () => mockV3State.current,
}));

vi.mock("../src/lib/right-dock", () => ({
  useOptionalRightDockActions: () => ({
    openRightDockPane: mockOpenRightDockPane,
  }),
}));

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
};

const DIRECTOR: ProjectOrgMember = {
  id: "pm-dir",
  projectId: "p-star",
  memberId: "m-dir",
  kind: "bot",
  slug: "director-star",
  displayName: "林总监",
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

const SAMPLE_DIGEST: DirectorDailyDigest = {
  projectId: "p-star",
  dateKey: "2026-12-25",
  generatedAt: NOW,
  windowHours: 24,
  directorMemberId: "m-dir",
  directorName: "林总监",
  needsYou: [{ itemId: "wi-1", number: 1, title: "二阶段时停确认", status: "needs_you" }],
  completed: [{ itemId: "wi-2", number: 2, title: "对象池零 GC", status: "done" }],
  risksAndBlocked: [{ itemId: "wi-3", number: 3, title: "移动端安全区", status: "blocked", note: "等拍板" }],
  inProgressCount: 2,
  slowestInProgress: null,
  budgetSummary: { dailyBudgetUsd: 20, ticketsDispatchedInWindow: 4 },
  markdownSummary: "",
};

function resetMocks(overrides: Record<string, unknown> = {}) {
  Object.keys(mockStudioState).forEach((k) => delete mockStudioState[k]);
  Object.assign(mockStudioState, {
    projects: [
      { id: "p-star", name: "星际幸存者", slug: "star", engineType: "unity", status: "active" },
      { id: "p-rogue", name: "像素地牢", slug: "rogue", engineType: "godot", status: "active" },
    ],
    selectedProjectId: "p-star",
    projectViewMode: "comm",
    dispatchOverview: { projects: [], pendingDecisions: [], pendingEvolutions: [] },
    inbox: { blockers: [], gates: [] },
    orgInboxVersion: 0,
    globalBoardVersion: 0,
    bumpWorkItemsVersion: mockBumpWorkItemsVersion,
    markDecisionResolved: mockMarkDecisionResolved,
    refreshRuntimeAndDispatch: mockRefreshRuntimeAndDispatch,
    refreshInbox: mockRefreshInbox,
    openProjectView: mockOpenProjectView,
    openTaskInspector: mockOpenTaskInspector,
    ...overrides,
  });
  mockV3State.current = null;
}

describe("Track A (Phase 2): notifications dedupe, Turn-Based inbox, slim supervisor & GlobalQueue guard", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetSnoozedInboxIdsForTests();
    resetInboxCategoryFilterForTests();
    resetMocks();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("deduplicates notifications across needsYouItems and orgInbox without double prefixes", () => {
    expect(normalizeNeedsYouNotifId("needs-you-needs-you-work_item:w1")).toBe(
      "needs-you-work_item:w1",
    );

    const queue = buildNeedsYouQueue({
      workItems: [{ id: "work_item:wi-1", projectId: "p-star", title: "工单重复前缀测试", createdAt: NOW }],
      dispatchInbox: [{ messageId: "dispatch:dm-1", projectId: "p-star", title: "调度决策", createdAt: NOW - 10 }],
      orgInbox: {
        needsYouItems: [{ id: "wi-1", projectId: "p-star", title: "工单重复前缀测试", createdAt: NOW }],
        deliveries: [
          {
            delivery: { id: "del-1", messageId: "msg-1", projectId: "p-star", version: 1 },
            message: { id: "msg-1", subject: "确认视觉", bodyMd: "请评审", createdAt: NOW - 20 },
          },
          {
            delivery: { id: "del-1", messageId: "msg-1", projectId: "p-star", version: 1 },
            message: { id: "msg-1", subject: "确认视觉重复", bodyMd: "请评审", createdAt: NOW - 20 },
          },
        ],
        pendingMemberProposals: [
          { id: "org_proposal:prop-1", projectId: "p-star", displayName: "QA 盲审", createdAt: NOW - 30 },
        ],
      },
      evolution: [{ id: "evolution:ev-1", projectId: "p-star", title: "自进化提案", createdAt: NOW - 40 }],
      gates: [{ id: "gate:g-1", projectId: "p-star", taskTitle: "发布门禁", createdAt: NOW - 50 }],
      blockers: [{ id: "blocker:b-1", projectId: "p-star", taskTitle: "构建阻塞", createdAt: NOW - 60 }],
    });

    expect(queue).toHaveLength(7);
    expect(queue.map((i) => i.id)).toEqual([
      "work_item:wi-1",
      "dispatch:dm-1",
      "org_message:msg-1",
      "org_proposal:prop-1",
      "evolution:ev-1",
      "gate:g-1",
      "blocker:b-1",
    ]);

    const merged = mergeNotificationEntries({
      storeItems: [],
      readExternalIds: ["org-inbox-del-1"],
      needsYouItems: queue.map((q) => ({
        id: q.id === "org_message:msg-1" ? "needs-you-org_message:msg-1" : q.id,
        title: q.title,
        summary: q.summary,
        createdAt: q.createdAt,
        projectId: q.projectId,
        projectName: q.projectName,
      })),
      orgInbox: {
        deliveries: [
          {
            delivery: { id: "del-1", messageId: "msg-1", projectId: "p-star" },
            message: { id: "msg-1", subject: "确认视觉", bodyMd: "请评审", createdAt: NOW - 20 },
          },
        ],
        pendingMemberProposals: [
          { id: "prop-1", projectId: "p-star", displayName: "QA 盲审", createdAt: NOW - 30 },
        ],
      },
    });

    // Strictly 7 items — zero duplicates for org_message/org_proposal and zero double prefixes!
    expect(merged).toHaveLength(7);
    expect(merged.every((m) => !m.id.startsWith("needs-you-needs-you-"))).toBe(true);
    expect(merged.filter((m) => m.title.includes("确认视觉"))).toHaveLength(1);
    expect(merged.filter((m) => m.title.includes("QA 盲审"))).toHaveLength(1);
    expect(merged.find((m) => m.id === "needs-you-org_message:msg-1")?.read).toBe(false);
    // Legacy alias read check works when delivery id matches message id
    const mergedAlias = mergeNotificationEntries({
      storeItems: [],
      readExternalIds: ["org-inbox-msg-1"],
      needsYouItems: [{ id: "org_message:msg-1", title: "确认视觉", createdAt: NOW }],
    });
    expect(mergedAlias[0]?.read).toBe(true);
  });

  it("classifies all 7 NeedsYouSource items, running jobs, reports/digests, snoozed & blocked items and filters by scope", () => {
    const noopRespond = vi.fn();
    const mk = (source: NeedsYouItem["source"], id: string, projectId: string): NeedsYouItem => ({
      id,
      source,
      projectId,
      projectName: projectId === "p-star" ? "星际幸存者" : "像素地牢",
      title: `${source} ${id}`,
      summary: "摘要",
      options: [{ label: "通过", value: "ok", tone: "primary" }],
      createdAt: NOW,
      respond: noopRespond,
    });

    const digestMsg: OrgInboxMessageItem = {
      delivery: {
        id: "del-dig",
        projectId: "p-star",
        threadId: "th-1",
        messageId: "msg-dig",
        recipientMemberId: "m-owner",
        recipientUserId: "u-admin",
        reason: "digest",
        wakeRequested: false,
        status: "unread",
        heldReason: null,
        readAt: null,
        actedAt: null,
        version: 1,
        createdAt: NOW,
        updatedAt: NOW,
      },
      message: {
        id: "msg-dig",
        projectId: "p-star",
        threadId: "th-1",
        msgType: "report",
        authorMemberId: "m-dir",
        authorUserId: null,
        authorDisplayName: "项目总管",
        replyToMessageId: null,
        workItemId: null,
        subject: "星际幸存者每日简报",
        bodyMd: "完成 2 项",
        payload: {},
        hopCount: 0,
        idempotencyKey: null,
        version: 1,
        createdAt: NOW,
      },
      threadTitle: "主管汇报",
      threadKind: "home",
      projectName: "星际幸存者",
    };

    const waitingWi = {
      id: "wi-wait",
      projectId: "p-rogue",
      number: 204,
      title: "商店价格曲线配表",
      status: "waiting",
      priority: "p2",
      descriptionMd: "等待宝箱保底确认",
      createdAt: NOW,
      updatedAt: NOW,
    } as unknown as WorkItem;

    const sections = buildTurnBasedInbox({
      needsYouItems: [
        mk("work_item", "work_item:wi-1", "p-star"),
        mk("dispatch_decision", "dispatch:dm-1", "p-star"),
        mk("org_message", "org_message:om-1", "p-star"),
        mk("org_proposal", "org_proposal:op-1", "p-rogue"),
        mk("evolution", "evolution:ev-1", "p-star"),
        mk("gate", "gate:gt-1", "p-rogue"),
        mk("blocker", "blocker:bl-1", "p-star"),
      ],
      runningJobs: [
        {
          id: "job-1",
          projectId: "p-star",
          projectName: "星际幸存者",
          title: "对象池压测",
          roleLabel: "主程",
          status: "running",
          liveToolTitle: "运行 Unity 压测",
          updatedAt: NOW,
        },
        {
          id: "job-done",
          projectId: "p-star",
          title: "已完成任务不应进推进中",
          status: "done",
          updatedAt: NOW,
        },
        {
          id: "wi-planned-queued",
          projectId: "p-star",
          title: "已规划工单不应进推进中",
          entryKind: "work_item",
          workItemId: "wi-planned-queued",
          status: "queued",
          updatedAt: NOW,
        },
        {
          id: "wi-1",
          projectId: "p-star",
          title: "已在轮到你中的工单不应重复进推进中",
          entryKind: "work_item",
          workItemId: "wi-1",
          status: "running",
          updatedAt: NOW,
        },
        {
          id: "wi-blocked-board",
          projectId: "p-rogue",
          title: "阻塞工单应路由至稍后",
          entryKind: "work_item",
          workItemId: "wi-blocked-board",
          workItemNumber: 214,
          status: "needs_input",
          blockedReason: "等待发行方提供签名证书",
          updatedAt: NOW,
        },
      ],
      assignedToMeItems: [waitingWi],
      recentReports: [
        {
          taskId: "rep-1",
          projectId: "p-star",
          projectName: "星际幸存者",
          title: "溶解 Shader 报告",
          roleLabel: "美术",
          executiveSummary: "0 过曝像素",
          changedFiles: ["Assets/Shaders/Dissolve.shader"],
          previewUrl: "http://127.0.0.1:3959/preview/p-star",
          updatedAt: NOW,
        },
      ],
      directorDigests: [digestMsg],
      snoozedIds: ["gate:gt-1"],
    });

    const counts = countTurnBasedInbox(sections);
    expect(counts).toEqual({
      needsMe: 5,
      updates: 3,
      alerts: 4,
      total: 12,
    });
    expect(sections.updates.some((u) => u.id === "task_done:job-done")).toBe(true);
    expect(sections.alerts.some((entry) => entry.id === "gate:gt-1" && entry.isSnoozed)).toBe(true);
    expect(
      sections.alerts.some(
        (entry) =>
          entry.id === "waiting_wi:wi-blocked-board" &&
          entry.summary === "等待发行方提供签名证书",
      ),
    ).toBe(true);
    expect(
      sections.alerts.some((entry) => entry.id === "blocker:bl-1"),
    ).toBe(true);
    const reportUpdate = sections.updates.find((u) => u.sourceKind === "recent_report");
    expect(reportUpdate?.diffTarget?.kind).toBe("file_diff");
    expect(reportUpdate?.previewTarget?.kind).toBe("game_preview");

    const scoped = filterTurnBasedInboxByScope(sections, "current_project", "p-star");
    const scopedCounts = countTurnBasedInbox(scoped);
    expect(scopedCounts).toEqual({
      needsMe: 4,
      updates: 3,
      alerts: 1,
      total: 8,
    });
  });

  it("supports scope toggle, 2.5s undo toast (cancel & commit), snooze/restore, and RightDock context opens", async () => {
    const respondA = vi.fn().mockResolvedValue(undefined);
    const respondB = vi.fn().mockResolvedValue(undefined);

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
    vi.spyOn(api, "getGlobalDispatchBoard").mockResolvedValue({
      tasks: [
        {
          id: "job-live-1",
          projectId: "p-star",
          projectName: "星际幸存者",
          projectSlug: "star",
          title: "压测对象池",
          roleLabel: "主程",
          status: "running",
          originScope: "project",
          agentId: "claude",
          modelId: null,
          hasReport: false,
          isStale: false,
          liveToolTitle: "GC.Alloc 采样",
          createdAt: NOW,
          updatedAt: NOW,
        },
      ],
      recentReports: [
        {
          taskId: "rep-live-1",
          projectId: "p-star",
          projectName: "星际幸存者",
          projectSlug: "star",
          title: "对象池零 GC 报告",
          roleLabel: "主程",
          status: "done",
          source: "structured",
          executiveSummary: "0 B/frame",
          decisionsCount: 0,
          technicalChoicesCount: 0,
          completenessScore: 6,
          completenessTotal: 6,
          updatedAt: NOW,
          finishedAt: NOW,
        },
      ],
      projects: [],
      capacity: { used: 1, max: 4 },
      totals: {
        projectCount: 2,
        activeProjectCount: 1,
        runningCount: 1,
        queuedCount: 0,
        attentionCount: 0,
        doneTodayCount: 1,
        reportCount: 1,
      },
    } as never);

    mockV3State.current = {
      isAllProjectsScope: false,
      needsYouItems: [
        {
          id: "work_item:wi-star",
          source: "work_item",
          rawEntityId: "wi-star",
          projectId: "p-star",
          projectName: "星际幸存者",
          itemKey: "SS-104",
          title: "二阶段时停是否保留",
          summary: "低端机掉帧仅 2fps",
          options: [
            { label: "保留时停", value: "keep", tone: "primary" },
            { label: "取消时停", value: "drop", tone: "neutral" },
          ],
          createdAt: NOW,
          respond: respondA,
        },
        {
          id: "org_proposal:prop-rogue",
          source: "org_proposal",
          rawEntityId: "prop-rogue",
          projectId: "p-rogue",
          projectName: "像素地牢",
          title: "新增成员：关卡策划",
          summary: "负责 BSP 房间平衡",
          options: [{ label: "批准创建", value: "approved", tone: "primary" }],
          createdAt: NOW - 10,
          respond: respondB,
        },
      ] as NeedsYouItem[],
      refreshOverview: mockV3RefreshOverview,
      refreshOrgInbox: mockV3RefreshOrgInbox,
    };

    const { rerender } = render(<TurnBasedInboxView undoWindowMs={INBOX_UNDO_WINDOW_MS} />);

    // No duplicate scope switch inside Inbox filter menu; driven strictly by v3.isAllProjectsScope
    expect(screen.queryByTestId("inbox-scope-count")).toBeNull();
    expect(screen.getByTestId("inbox-count-needs-me")).toHaveTextContent("1");
    expect(screen.queryByTestId("inbox-item-org_proposal:prop-rogue")).toBeNull();
    fireEvent.click(screen.getByTestId("inbox-filter-trigger"));
    expect(screen.queryByTestId("inbox-scope-all")).toBeNull();
    expect(screen.queryByTestId("inbox-scope-current")).toBeNull();
    // Single category menu filters deliveries cleanly
    fireEvent.click(await screen.findByTestId("inbox-category-deliveries"));
    expect(screen.queryByTestId("inbox-section-needs-me")).toBeNull();
    expect(screen.getByTestId("inbox-section-updates")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("inbox-filter-trigger"));
    fireEvent.click(await screen.findByTestId("inbox-category-all"));
    expect(screen.getByTestId("inbox-section-needs-me")).toBeInTheDocument();

    // Flip top-level scope to All Projects -> both items show
    mockV3State.current = {
      ...mockV3State.current,
      isAllProjectsScope: true,
    };
    rerender(<TurnBasedInboxView undoWindowMs={INBOX_UNDO_WINDOW_MS} />);
    expect(screen.getByTestId("inbox-count-needs-me")).toHaveTextContent("2");

    // Clicking title / report row opens inline Col 3 full context / report (NOT jumping straight to RightDock)
    expect(screen.queryByTestId("inbox-item-running_job:job-live-1")).toBeNull();
    expect(screen.queryByTestId("inbox-section-working")).toBeNull();
    expect(screen.queryByTestId("inbox-section-alerts")).toBeNull();

    fireEvent.click(screen.getByTestId("inbox-open-context-work_item:wi-star"));
    expect(await screen.findByTestId("inbox-detail-canvas")).toHaveAttribute(
      "data-selected-item-id",
      "work_item:wi-star",
    );
    fireEvent.click(screen.getByTestId("inbox-detail-back-btn"));

    fireEvent.click(await screen.findByTestId("inbox-open-update-report:rep-live-1"));
    expect(await screen.findByTestId("inbox-detail-canvas")).toHaveAttribute(
      "data-selected-item-id",
      "report:rep-live-1",
    );
    fireEvent.click(screen.getByTestId("inbox-detail-back-btn"));

    // Snooze & 1-click restore (moves into alerts section while snoozed, hides section when empty again)
    fireEvent.click(screen.getByTestId("inbox-snooze-org_proposal:prop-rogue"));
    expect(screen.getByTestId("inbox-count-needs-me")).toHaveTextContent("1");
    expect(screen.getByTestId("inbox-count-alerts")).toHaveTextContent("1");
    fireEvent.click(screen.getByTestId("inbox-restore-org_proposal:prop-rogue"));
    expect(screen.getByTestId("inbox-count-needs-me")).toHaveTextContent("2");
    expect(screen.queryByTestId("inbox-section-alerts")).toBeNull();

    // Action -> Undo within 2.5s cancels backend call & restores item
    vi.useFakeTimers();
    fireEvent.click(screen.getByTestId("inbox-action-primary-work_item:wi-star"));
    expect(screen.getByTestId("inbox-undo-toast")).toBeInTheDocument();
    expect(screen.queryByTestId("inbox-item-work_item:wi-star")).toBeNull();
    fireEvent.click(screen.getByTestId("inbox-undo-button"));
    expect(screen.getByTestId("inbox-item-work_item:wi-star")).toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(INBOX_UNDO_WINDOW_MS + 100);
    });
    expect(respondA).not.toHaveBeenCalled();

    // Action without undo commits after 2.5s
    fireEvent.click(screen.getByTestId("inbox-action-primary-work_item:wi-star"));
    act(() => {
      vi.advanceTimersByTime(INBOX_UNDO_WINDOW_MS + 100);
    });
    expect(respondA).toHaveBeenCalledWith("keep", undefined);
  });

  it("slims SupervisorReportView to a 1-line collapsible progress bar and syncs snoozed decisions", async () => {
    const respondMock = vi.fn().mockResolvedValue(undefined);
    mockV3State.current = {
      needsYouItems: [
        {
          id: "work_item:wi-1",
          source: "work_item",
          rawEntityId: "wi-1",
          projectId: "p-star",
          projectName: "星际幸存者",
          itemKey: "WI-1",
          title: "二阶段时停确认",
          summary: "保留或取消",
          options: [{ label: "保留", value: "keep", tone: "primary" }],
          createdAt: NOW,
          respond: respondMock,
        },
      ] as NeedsYouItem[],
    };

    const { container } = render(
      <SupervisorReportView
        projectId="p-star"
        directorMember={DIRECTOR}
        initialDigest={SAMPLE_DIGEST}
        todaySpendUsd={null}
        chatSlot={<div data-testid="mock-chat-slot">chat</div>}
      />,
    );

    // Zero legacy max-h-[46%] static wrapper
    expect(container.querySelector(".max-h-\\[46\\%\\]")).toBeNull();

    // Collapsed by default to 1-line toggle
    const toggle = screen.getByTestId("supervisor-brief-toggle");
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByTestId("supervisor-digest-deliver-btn")).toBeNull();

    // Expand reveals deterministic KPIs without fake USD
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    const deliverBtn = screen.getByTestId("supervisor-digest-deliver-btn");
    expect(deliverBtn).toBeInTheDocument();
    expect(deliverBtn).toHaveAttribute("data-variant", "ghost");
    expect(screen.getByTestId("supervisor-brief-card").textContent).toContain("4 张");
    expect(screen.getByTestId("supervisor-brief-card").textContent).not.toContain("$6.40");

    // R5: header removes 简报详情 / 成员档案 buttons; avatar & brief card still open RightDock
    expect(screen.queryByTestId("supervisor-open-overview-dock")).toBeNull();
    expect(screen.queryByTestId("supervisor-open-director-profile")).toBeNull();
    fireEvent.click(screen.getByTestId("supervisor-leading-avatar-btn"));
    expect(mockOpenRightDockPane).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "member_profile",
        payload: { projectId: "p-star", memberId: "m-dir", initialTab: "profile" },
      }),
    );

    // Bi-directional sync with inbox snooze/restore (collapsed by default to <=12% header budget)
    expect(screen.queryByTestId("supervisor-needs-you-queue")).toBeNull();
    const decisionsToggle = screen.getByTestId("supervisor-needs-you-toggle");
    expect(decisionsToggle.className).not.toContain("gs-v2-digest-decision-chip");
    expect(decisionsToggle).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(decisionsToggle);
    expect(screen.getByTestId("supervisor-needs-you-item-work_item:wi-1")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /WI-1/ }));
    expect(mockOpenRightDockPane).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "work_item" }),
    );
    act(() => {
      snoozeInboxItem("work_item:wi-1");
    });
    await waitFor(() => {
      expect(screen.queryByTestId("supervisor-needs-you-item-work_item:wi-1")).toBeNull();
    });
    act(() => {
      unsnoozeInboxItem("work_item:wi-1");
    });
    await waitFor(() => {
      expect(screen.getByTestId("supervisor-needs-you-item-work_item:wi-1")).toBeInTheDocument();
    });
  });

  it("guards GlobalQueueRightDockPane against null capacity and null capacity.max", async () => {
    const spy = vi.spyOn(api, "getGlobalDispatchBoard");
    spy.mockResolvedValueOnce({
      tasks: [],
      recentReports: [],
      projects: [],
      capacity: { used: 0, max: null },
      totals: {
        projectCount: 0,
        activeProjectCount: 0,
        runningCount: 0,
        queuedCount: 0,
        attentionCount: 0,
        doneTodayCount: 0,
        reportCount: 0,
      },
    } as never);

    const ctx = {
      tab: {
        id: "gq-1",
        kind: "global_queue",
        singletonKey: "global_queue",
        payload: {},
        openedAt: NOW,
      },
      payload: {},
      active: true,
      wide: false,
      isMobileViewport: false,
      openPane: vi.fn(),
      updateTab: vi.fn(),
      closeTab: vi.fn(),
      closeDock: vi.fn(),
      toggleWide: vi.fn(),
    };

    const { unmount } = render(<GlobalQueueRightDockPane {...ctx} />);
    await waitFor(() => {
      expect(within(screen.getByTestId("drawer-global-queue-panel")).getByText(/全工作室当前暂无运行或待处理工单/)).toBeInTheDocument();
    });
    unmount();

    spy.mockResolvedValueOnce({
      tasks: [],
      recentReports: [],
      projects: [],
      capacity: null,
    } as never);
    render(<GlobalQueueRightDockPane {...ctx} />);
    await waitFor(() => {
      expect(screen.getByTestId("drawer-global-queue-panel")).toBeInTheDocument();
    });
  });

  it("syncs pending-hidden and snoozed IDs to external badge counts immediately during 2.5s undo window", () => {
    const respondA = vi.fn().mockResolvedValue(undefined);
    const items: NeedsYouItem[] = [
      {
        id: "work_item:wi-sync-1",
        source: "work_item",
        rawEntityId: "wi-sync-1",
        projectId: "p-star",
        projectName: "星际幸存者",
        itemKey: "WI-1",
        title: "待同步决策一",
        summary: "测试 Undo 与角标同步",
        options: [{ label: "通过", value: "approve", tone: "primary" }],
        createdAt: NOW,
        respond: respondA,
      },
      {
        id: "work_item:wi-sync-2",
        source: "work_item",
        rawEntityId: "wi-sync-2",
        projectId: "p-star",
        projectName: "星际幸存者",
        itemKey: "WI-2",
        title: "待同步决策二",
        summary: "测试 Snooze 与角标同步",
        options: [{ label: "通过", value: "approve", tone: "primary" }],
        createdAt: NOW - 1000,
        respond: vi.fn().mockResolvedValue(undefined),
      },
    ];
    mockV3State.current = {
      needsYouItems: items,
      refreshOverview: mockV3RefreshOverview,
      refreshOrgInbox: mockV3RefreshOrgInbox,
    };

    function LiveBadgeMirror() {
      const snoozed = useSnoozedInboxIds();
      const pendingHidden = usePendingHiddenInboxIds();
      const suppressed = new Set([...snoozed, ...pendingHidden]);
      const count = items.reduce((acc, it) => acc + (suppressed.has(it.id) ? 0 : 1), 0);
      return <span data-testid="mirror-inbox-badge">{count}</span>;
    }

    vi.useFakeTimers();
    render(
      <>
        <LiveBadgeMirror />
        <TurnBasedInboxView undoWindowMs={2500} />
      </>,
    );

    expect(screen.getByTestId("mirror-inbox-badge")).toHaveTextContent("2");

    // Click Approve -> enters 2.5s undo window and immediately decrements badge
    fireEvent.click(screen.getByTestId("inbox-action-primary-work_item:wi-sync-1"));
    expect(screen.getByTestId("mirror-inbox-badge")).toHaveTextContent("1");
    expect(respondA).not.toHaveBeenCalled();

    // Undo restores badge immediately to 2
    fireEvent.click(screen.getByTestId("inbox-undo-button"));
    expect(screen.getByTestId("mirror-inbox-badge")).toHaveTextContent("2");

    // Snooze decrements badge immediately to 1
    fireEvent.click(screen.getByTestId("inbox-snooze-work_item:wi-sync-2"));
    expect(screen.getByTestId("mirror-inbox-badge")).toHaveTextContent("1");

    // Restore from waiting section brings badge back to 2 AND clears the active snooze undo toast (P1-04)
    expect(screen.getByTestId("inbox-undo-toast")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("inbox-restore-work_item:wi-sync-2"));
    expect(screen.getByTestId("mirror-inbox-badge")).toHaveTextContent("2");
    expect(screen.queryByTestId("inbox-undo-toast")).toBeNull();
  });

  it("excludes suppressed snoozed and pending-hidden IDs from buildProjectAttentionMap (P1-03)", () => {
    const items = [
      { id: "work_item:wi-a", projectId: "p-star", source: "work_item" as const },
      { id: "org_proposal:prop-b", projectId: "p-star", source: "org_proposal" as const },
      { id: "work_item:wi-c", projectId: "p-rogue", source: "work_item" as const },
    ];
    const base = buildProjectAttentionMap({
      projects: [{ id: "p-star" }, { id: "p-rogue" }],
      needsYouItems: items,
      overviewProjects: [
        { pulse: { projectId: "p-star", status: "idle" }, needsYouCount: 2 },
        { pulse: { projectId: "p-rogue", status: "idle" }, needsYouCount: 1 },
      ],
    });
    expect(base["p-star"]?.needsYouCount).toBe(2);
    expect(base["p-star"]?.signal).toBe("waiting_for_user");
    expect(base["p-rogue"]?.needsYouCount).toBe(1);

    const suppressed = buildProjectAttentionMap({
      projects: [{ id: "p-star" }, { id: "p-rogue" }],
      needsYouItems: items,
      suppressedIds: new Set(["work_item:wi-a", "org_proposal:prop-b"]),
      overviewProjects: [
        { pulse: { projectId: "p-star", status: "idle" }, needsYouCount: 2 },
        { pulse: { projectId: "p-rogue", status: "idle" }, needsYouCount: 1 },
      ],
    });
    expect(suppressed["p-star"]?.needsYouCount).toBe(0);
    expect(suppressed["p-star"]?.hasNeedsYou).toBe(false);
    expect(suppressed["p-star"]?.signal).toBe("idle");
    expect(suppressed["p-rogue"]?.needsYouCount).toBe(1);
    expect(suppressed["p-rogue"]?.signal).toBe("waiting_for_user");
  });

  it("sanitizes banned 项目总管 title and expands visual gate title-row selectors (P1-06)", async () => {
    const fs = await import("node:fs");
    const path = await import("node:path");
    const repoRoot = path.resolve(__dirname, "../../..");
    const chatSrc = fs.readFileSync(
      path.join(repoRoot, "apps/web/src/components/ProjectDispatcherChatView.tsx"),
      "utf8",
    );
    const seedSrc = fs.readFileSync(path.join(repoRoot, "scripts/seed-ui-v3-demo.mjs"), "utf8");
    const visualSrc = fs.readFileSync(path.join(repoRoot, "scripts/verify-ui-v3-visual.mjs"), "utf8");
    expect(chatSrc).toContain('.replaceAll("项目总管", "项目主管")');
    expect(seedSrc).toContain('title: "项目主管"');
    expect(seedSrc).not.toContain('title: "项目总管"');
    expect(visualSrc).toContain("main h3, .gs-badge");
  });
});

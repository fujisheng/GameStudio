import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  Project,
  WorkItemDetail,
} from "@gamestudio/protocol";
import { api, type TaskReportRecord } from "../src/lib/api";
import {
  buildTurnBasedInbox,
  computeNextSelectedInboxId,
  countTurnBasedInbox,
  INBOX_UNDO_WINDOW_MS,
  resetSnoozedInboxIdsForTests,
  stripInlineMarkdownPreview,
  usePendingHiddenInboxIds,
  useSnoozedInboxIds,
} from "../src/lib/v3/inbox-sections";
import {
  resetInboxCol2StoreForTests,
} from "../src/lib/v3/inbox-col2-store";
import {
  resetInboxCategoryFilterForTests,
  setInboxCategoryFilter,
} from "../src/components/v3/shell/Col2DomainHost";
import type { NeedsYouItem } from "../src/lib/v3/needs-you";
import { RightDockActionsContext } from "../src/lib/right-dock";
import type { StudioContextValue } from "../src/lib/store";
import { InboxCol2Panel } from "../src/components/v3/shell/col2/InboxCol2Panel";
import { TurnBasedInboxView } from "../src/components/v3/inbox/TurnBasedInboxView";
import { MobileNeedsYouPage } from "../src/components/v3/mobile/MobileNeedsYouPage";

const NOW = 1_766_900_000_000;

const PROJECT_A: Project = {
  id: "p-star",
  name: "星域奇兵",
  slug: "star-raiders",
  description: "太空肉鸽动作游戏",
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

const mockOpenRightDockPane = vi.fn();
const mockOpenExternalLink = vi.fn(() => true);
const mockEnterProjectTasks = vi.fn();
const mockOpenStandaloneReport = vi.fn();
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
    projects: [PROJECT_A],
    selectedProjectId: PROJECT_A.id,
    activeTab: "triage",
    projectViewMode: "comm",
    dispatchOverview: { projects: [], pendingDecisions: [], pendingEvolutions: [] },
    inbox: { blockers: [], gates: [] },
    dagByProject: {
      [PROJECT_A.id]: {
        tasks: [
          {
            id: "dag-in-progress-1",
            title: "不应出现的推进中 DAG 任务",
            status: "in_progress",
            createdAt: NOW,
            updatedAt: NOW,
          },
        ],
      },
    },
    orgInboxVersion: 0,
    globalBoardVersion: 0,
    rightDockOpen: false,
    rightDockTabs: [],
    setActiveTab: vi.fn(),
    openProjectView: vi.fn(),
    openTaskInspector: vi.fn(),
    openTaskReport: vi.fn(),
    openKnowledgeDoc: vi.fn(),
    openRightDockPane: mockOpenRightDockPane,
    closeRightDock: vi.fn(),
    bumpWorkItemsVersion: vi.fn(),
    markDecisionResolved: vi.fn(),
    refreshRuntimeAndDispatch: vi.fn(async () => undefined),
    refreshInbox: vi.fn(async () => undefined),
    refreshChats: vi.fn(async () => undefined),
    ...overrides,
  } as unknown as StudioContextValue;
}

function makeRightDockActions() {
  return {
    isOpen: false,
    openRightDockPane: mockOpenRightDockPane,
    closeRightDock: vi.fn(),
    activateRightDockTab: vi.fn(),
    closeRightDockTab: vi.fn(),
    openExternalLink: mockOpenExternalLink,
    canHandleExternalLink: vi.fn(() => true),
    toggleDock: vi.fn(),
  };
}

function makeEmptyOrgInbox() {
  return {
    memberId: "m-owner",
    needsYouItems: [],
    assignedToMeItems: [],
    ownedByMeItems: [],
    unclaimedItems: [],
    unreadDecisions: 0,
    deliveries: [],
    directorDigests: [],
    pendingMemberProposals: [],
  };
}

function makeSampleReport(overrides: Partial<TaskReportRecord> = {}): TaskReportRecord {
  return {
    taskId: "rep-hud-1",
    projectId: PROJECT_A.id,
    title: "战斗 HUD 伤害飘字与连击反馈实现",
    roleLabel: "程序",
    taskType: "coding",
    reportType: "engineering_feature",
    status: "done",
    source: "structured",
    agentId: "codex",
    modelId: "gpt-5.4",
    modelTier: "t2",
    attemptNo: 1,
    branchName: "feat/hud-damage",
    mergeCommitSha: "abc1234",
    durationMs: 42_000,
    executiveSummary: "已完成伤害飘字对象池与暴击缩放动效，60fps 压测零掉帧。",
    decisions: [
      {
        title: "采用预分配对象池",
        decision: "预热 64 个飘字实例",
        rationale: "消除 GC 抖动",
        alternatives: ["每次 Instantiate/Destroy"],
        owner: "worker",
      },
    ],
    technicalChoices: [],
    architecture: {
      overview: "HUDDamagePool 独立管理动画生命周期",
      modules: [],
      dataFlow: "CombatEvent -> DamagePool -> Canvas",
      boundaries: [],
    },
    implementation: {
      approach: "使用对象池与缓动曲线驱动飘字",
      steps: ["创建 DamageNumberPool.ts", "接入连击倍率回调"],
      changedFiles: ["src/ui/DamageNumberPool.ts", "src/ui/CombatHud.tsx"],
    },
    outcome: {
      achieved: "连击与暴击反馈视觉区分清晰",
      metrics: ["GC 分配: 0 B/帧"],
      verification: "Playwright 实机战斗 30 秒验证通过，0 控制台错误。",
      risksOrFollowups: [],
    },
    gateReport: {
      status: "passed",
      checks: [{ name: "typecheck", ok: true, severity: "hard", detail: "0 errors" }],
      ranAt: NOW,
    },
    processArtifacts: [],
    wikiDocsUpdated: [],
    completeness: { score: 8, total: 8, missingSections: [] },
    reportMdPath: "docs/reports/hud-damage.md",
    markdownContent: "## 详细实现说明\n\n本次重构将飘字渲染彻底迁出 React 主渲染循环，采用 canvas batching。",
    createdAt: NOW,
    updatedAt: NOW,
    finishedAt: NOW,
    workItemId: "wi-hud-9",
    workItemNumber: 9,
    workItemTitle: "伤害飘字实现",
    ...overrides,
  };
}

describe("Inbox Zero & Inline Full Context (Track 3)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
    resetSnoozedInboxIdsForTests();
    resetInboxCol2StoreForTests();
    resetInboxCategoryFilterForTests();
    mockStudioRef.current = makeStudio();
    mockV3Ref.current = null;
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("excludes in_progress/running/queued/planning items and never emits working section", () => {
    const sections = buildTurnBasedInbox({
      boardTasks: [
        { id: "t-run", projectId: PROJECT_A.id, title: "运行中", status: "running", updatedAt: NOW },
        { id: "t-ip", projectId: PROJECT_A.id, title: "推进中", status: "in_progress", updatedAt: NOW },
        { id: "t-q", projectId: PROJECT_A.id, title: "排队中", status: "queued", updatedAt: NOW },
        { id: "t-done", projectId: PROJECT_A.id, title: "已完成交付项", status: "done", updatedAt: NOW },
        { id: "t-fail", projectId: PROJECT_A.id, title: "编译失败项", status: "failed", lastError: "TS2322", updatedAt: NOW },
      ],
      recentReports: [
        {
          taskId: "t-rep-run",
          projectId: PROJECT_A.id,
          title: "执行中报告应忽略",
          status: "running",
          updatedAt: NOW,
        },
        {
          taskId: "t-rep-done",
          projectId: PROJECT_A.id,
          title: "已完成报告",
          status: "done",
          updatedAt: NOW,
        },
      ],
      assignedToMeItems: [
        {
          id: "wi-ip",
          projectId: PROJECT_A.id,
          number: 5,
          title: "进行中工单应排除",
          status: "in_progress",
          priority: "p2",
          createdAt: NOW,
          updatedAt: NOW,
        } as never,
      ],
    });

    expect("working" in sections).toBe(false);
    expect(countTurnBasedInbox(sections)).toEqual({
      needsMe: 0,
      updates: 2,
      alerts: 1,
      total: 3,
    });
    expect(sections.updates.map((u) => u.id)).toContain("task_done:t-done");
    expect(sections.updates.map((u) => u.id)).toContain("report:t-rep-done");
    expect(sections.alerts.map((a) => a.id)).toEqual(["failed_task:t-fail"]);
  });

  it("renders zero empty groups when only one category has items and quiet empty state when all cleared", async () => {
    vi.spyOn(api, "getPersonalOrgInbox").mockResolvedValue(makeEmptyOrgInbox());
    vi.spyOn(api, "getGlobalDispatchBoard").mockResolvedValue({
      tasks: [],
      recentReports: [
        {
          taskId: "rep-only-1",
          projectId: PROJECT_A.id,
          projectName: PROJECT_A.name,
          title: "唯一已完成交付报告",
          roleLabel: "程序",
          status: "done",
          executiveSummary: "测试零空分类",
          updatedAt: NOW,
        },
      ],
      projects: [],
      capacity: { used: 0, max: 4 },
      totals: {},
    } as never);

    mockV3Ref.current = {
      isAllProjectsScope: true,
      needsYouItems: [],
      refreshOverview: vi.fn(async () => undefined),
      refreshOrgInbox: vi.fn(async () => undefined),
    };

    render(
      <RightDockActionsContext.Provider value={makeRightDockActions() as never}>
        <InboxCol2Panel projectId={PROJECT_A.id} project={PROJECT_A} onCollapse={vi.fn()} />
        <TurnBasedInboxView undoWindowMs={INBOX_UNDO_WINDOW_MS} />
      </RightDockActionsContext.Provider>,
    );

    const col2 = screen.getByTestId("col2-inbox-panel");
    expect(await within(col2).findByTestId("col2-inbox-group-updates")).toBeInTheDocument();
    expect(within(col2).queryByTestId("col2-inbox-group-needs-me")).toBeNull();
    expect(within(col2).queryByTestId("col2-inbox-group-alerts")).toBeNull();
    expect(within(col2).queryByTestId("col2-inbox-group-working")).toBeNull();
    expect(within(col2).queryByText("推进中")).toBeNull();

    // Desktop 3+1 auto-selects topmost item directly into Col 3 detail canvas
    const autoDetail = await screen.findByTestId("inbox-detail-canvas");
    expect(autoDetail).toHaveAttribute("data-selected-item-id", "report:rep-only-1");
    // Return to list cleanly via back button to verify zero empty sections
    fireEvent.click(screen.getByRole("button", { name: "返回收件箱列表" }));
    expect(await screen.findByTestId("inbox-section-updates")).toBeInTheDocument();
    expect(screen.queryByTestId("inbox-section-needs-me")).toBeNull();
    expect(screen.queryByTestId("inbox-section-alerts")).toBeNull();
    expect(screen.queryByTestId("inbox-section-working")).toBeNull();

    // Mark single item read -> immediate empty state in both Col 2 & Col 3
    fireEvent.click(screen.getByTestId("inbox-mark-read-report:rep-only-1"));
    expect(await within(col2).findByTestId("col2-inbox-empty-state")).toHaveTextContent("收件箱已清空");
    expect(await screen.findByTestId("triage-empty-state")).toHaveTextContent("收件箱已清空");
    expect(screen.getByTestId("inbox-undo-toast")).toBeInTheDocument();
  });

  it("supports single mark-read, mark-all-read, undo restore, badge sync, and read history view", async () => {
    const needsYou: NeedsYouItem[] = [
      {
        id: "work_item:wi-dec-1",
        source: "work_item",
        rawEntityId: "wi-dec-1",
        workItemId: "wi-dec-1",
        projectId: PROJECT_A.id,
        projectName: PROJECT_A.name,
        itemKey: "WI-12",
        title: "主菜单视觉拍板",
        summary: "请确认配色方案",
        options: [{ label: "采用深空蓝", value: "blue", tone: "primary" }],
        createdAt: NOW,
        respond: vi.fn().mockResolvedValue(undefined),
      },
    ];
    vi.spyOn(api, "getPersonalOrgInbox").mockImplementation(async (includeRead = false) => ({
      ...makeEmptyOrgInbox(),
      deliveries: includeRead
        ? [
            {
              delivery: {
                id: "del-read-1",
                projectId: PROJECT_A.id,
                threadId: "th-1",
                messageId: "msg-read-1",
                recipientMemberId: "m-owner",
                recipientUserId: "u-owner",
                reason: "mention",
                wakeRequested: false,
                status: "read",
                heldReason: null,
                readAt: NOW - 10_000,
                actedAt: null,
                version: 2,
                createdAt: NOW - 20_000,
                updatedAt: NOW - 10_000,
              },
              message: {
                id: "msg-read-1",
                projectId: PROJECT_A.id,
                threadId: "th-1",
                msgType: "chat",
                authorMemberId: "m-art",
                authorUserId: null,
                authorDisplayName: "凌汐",
                replyToMessageId: null,
                workItemId: null,
                subject: "服务端已读协作消息",
                bodyMd: "已同步给制作人查看",
                payload: {},
                hopCount: 0,
                idempotencyKey: null,
                version: 1,
                createdAt: NOW - 20_000,
              },
              threadTitle: "美术群",
              threadKind: "channel",
              projectName: PROJECT_A.name,
            },
          ]
        : [],
    }));
    vi.spyOn(api, "getGlobalDispatchBoard").mockResolvedValue({
      tasks: [],
      recentReports: [
        {
          taskId: "rep-1",
          projectId: PROJECT_A.id,
          projectName: PROJECT_A.name,
          title: "HUD 交付报告",
          roleLabel: "程序",
          status: "done",
          executiveSummary: "已完成",
          updatedAt: NOW - 5_000,
        },
      ],
      projects: [],
      capacity: { used: 0, max: 4 },
      totals: {},
    } as never);
    const markAllApiSpy = vi
      .spyOn(api, "markAllInboxRead")
      .mockResolvedValue({
        ok: true,
        updatedDeliveriesCount: 0,
        scopeKey: "*",
        readAllBeforeTs: NOW,
        clearedUnreadOverrides: 0,
        readState: { watermarkByScope: { "*": NOW }, itemOverrides: {} },
      });

    mockV3Ref.current = {
      isAllProjectsScope: true,
      needsYouItems: needsYou,
      refreshOverview: vi.fn(async () => undefined),
      refreshOrgInbox: vi.fn(async () => undefined),
    };

    function BadgeProbe() {
      const snoozed = useSnoozedInboxIds();
      const hidden = usePendingHiddenInboxIds();
      const sup = new Set([...snoozed, ...hidden]);
      const count = needsYou.filter((i) => !sup.has(i.id)).length;
      return <span data-testid="badge-count">{count}</span>;
    }

    render(
      <RightDockActionsContext.Provider value={makeRightDockActions() as never}>
        <BadgeProbe />
        <InboxCol2Panel projectId={PROJECT_A.id} project={PROJECT_A} onCollapse={vi.fn()} />
        <TurnBasedInboxView undoWindowMs={INBOX_UNDO_WINDOW_MS} />
      </RightDockActionsContext.Provider>,
    );

    expect(await screen.findByTestId("col2-inbox-item-report:rep-1")).toBeInTheDocument();
    expect(screen.getByTestId("badge-count")).toHaveTextContent("1");

    // Verify computeNextSelectedInboxId helper
    expect(computeNextSelectedInboxId(["a", "b", "c"], new Set(["b"]), "b")).toBe("c");
    expect(computeNextSelectedInboxId(["a", "b"], new Set(["b"]), "b")).toBe("a");
    expect(computeNextSelectedInboxId(["a"], new Set(["a"]), "a")).toBeNull();

    // Option A: Mark all read clears deliveries/reports while keeping actionable needs_me item
    vi.useFakeTimers();
    fireEvent.click(screen.getByTestId("col2-inbox-mark-all-read"));
    expect(screen.queryByTestId("col2-inbox-item-report:rep-1")).toBeNull();
    expect(screen.getByTestId("col2-inbox-item-work_item:wi-dec-1")).toBeInTheDocument();
    expect(screen.getByTestId("badge-count")).toHaveTextContent("1");
    expect(screen.getByTestId("inbox-undo-toast")).toHaveTextContent(
      "已将 1 项标为已读（保留 1 项待拍板）",
    );
    expect(screen.getByTestId("col2-inbox-mark-all-read")).toBeDisabled();
    expect(screen.getByTestId("col2-inbox-mark-all-read")).toHaveAttribute(
      "aria-label",
      "待拍板项需确认处理",
    );

    // Undo restores the report immediately
    fireEvent.click(screen.getByTestId("inbox-undo-button"));
    expect(screen.getByTestId("badge-count")).toHaveTextContent("1");
    expect(screen.getByTestId("col2-inbox-item-report:rep-1")).toBeInTheDocument();

    // Mark all read again & let timer commit
    fireEvent.click(screen.getByTestId("col2-inbox-mark-all-read"));
    act(() => {
      vi.advanceTimersByTime(INBOX_UNDO_WINDOW_MS + 100);
    });
    expect(markAllApiSpy).toHaveBeenCalledTimes(1);

    // Switch to 已读历史 -> desktop auto-selects topmost read item; return to list to verify items & restore
    vi.useRealTimers();
    act(() => {
      setInboxCategoryFilter("read_history");
    });
    const readDetail = await screen.findByTestId("inbox-detail-canvas");
    expect(readDetail).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "返回收件箱列表" }));
    expect(await screen.findByTestId("inbox-section-read-history")).toBeInTheDocument();
    expect(screen.getByTestId("inbox-read-item-report:rep-1")).toBeInTheDocument();
    expect(await screen.findByTestId("inbox-read-item-org_message:msg-read-1")).toBeInTheDocument();

    // Restore one item to unread
    fireEvent.click(screen.getByTestId("inbox-mark-unread-report:rep-1"));
    await waitFor(() => {
      expect(screen.queryByTestId("inbox-read-item-report:rep-1")).toBeNull();
    });
  });

  it("renders full inline report in Col 3 (plus fallback when no report doc exists) and routes diff/preview to RightDock", async () => {
    const sampleReport = makeSampleReport();
    vi.spyOn(api, "getPersonalOrgInbox").mockResolvedValue(makeEmptyOrgInbox());
    vi.spyOn(api, "getGlobalDispatchBoard").mockResolvedValue({
      tasks: [
        {
          id: "task-no-report",
          projectId: PROJECT_A.id,
          projectName: PROJECT_A.name,
          title: "无独立报告的已完成工单",
          entryKind: "work_item",
          workItemId: "wi-fallback-1",
          workItemNumber: 21,
          status: "done",
          resultSummary: "已完成场景参数微调",
          updatedAt: NOW - 1000,
        },
      ],
      recentReports: [
        {
          taskId: sampleReport.taskId,
          projectId: PROJECT_A.id,
          projectName: PROJECT_A.name,
          title: sampleReport.title,
          roleLabel: sampleReport.roleLabel,
          status: "done",
          workItemId: "wi-hud-9",
          workItemNumber: 9,
          executiveSummary: sampleReport.executiveSummary,
          changedFiles: ["src/ui/DamageNumberPool.ts"],
          previewUrl: "http://127.0.0.1:3991/preview/p-star",
          completenessScore: 8,
          completenessTotal: 8,
          updatedAt: NOW,
        },
      ],
      projects: [],
      capacity: { used: 0, max: 4 },
      totals: {},
    } as never);
    vi.spyOn(api, "getProjectTaskReport").mockResolvedValue({ report: sampleReport });
    vi.spyOn(api, "getTaskReportDiffFiles").mockResolvedValue({
      taskId: sampleReport.taskId,
      available: true,
      unavailableReason: null,
      baseRef: "main",
      headRef: "HEAD",
      files: [
        {
          path: "src/ui/DamageNumberPool.ts",
          status: "modified",
          additions: 48,
          deletions: 6,
          isBinary: false,
        },
      ],
      totals: { files: 1, additions: 48, deletions: 6 },
    } as never);
    vi.spyOn(api, "getWorkItemDetail").mockImplementation(async (_pid, itemId) => {
      if (itemId === "wi-fallback-1") {
        return {
          item: {
            id: "wi-fallback-1",
            projectId: PROJECT_A.id,
            number: 21,
            title: "无独立报告的已完成工单",
            descriptionMd: "调整主城光照与雾效强度至目标色温。",
            doneMeans: "移动端 60fps 稳定渲染",
            status: "done",
            priority: "p2",
            ownerMemberId: "m-owner",
            createdAt: NOW,
            updatedAt: NOW,
          },
          checklists: [
            {
              id: "cl-1",
              itemId: "wi-fallback-1",
              title: "雾效颜色对齐设计稿",
              isDone: true,
              assigneeMemberId: null,
              sortOrder: 0,
              doneAt: NOW,
              doneByMemberId: "m-owner",
              createdAt: NOW,
            },
          ],
          dependencies: [],
          dependents: [],
          watcherMemberIds: [],
          events: [],
          links: [],
          linkedTickets: [],
          linkedReports: [],
          linkedExplorePlans: [],
        } as unknown as WorkItemDetail;
      }
      return {
        item: {
          id: "wi-hud-9",
          projectId: PROJECT_A.id,
          number: 9,
          title: "伤害飘字实现",
          descriptionMd: "实现对象池化伤害飘字",
          doneMeans: "",
          status: "done",
          priority: "p1",
          ownerMemberId: "m-owner",
          createdAt: NOW,
          updatedAt: NOW,
        },
        checklists: [],
        dependencies: [],
        dependents: [],
        watcherMemberIds: [],
        events: [],
        links: [],
        linkedTickets: [],
        linkedReports: [],
        linkedExplorePlans: [],
      } as unknown as WorkItemDetail;
    });

    mockV3Ref.current = {
      isAllProjectsScope: true,
      needsYouItems: [],
      enterProjectTasks: mockEnterProjectTasks,
      openStandaloneReport: mockOpenStandaloneReport,
      refreshOverview: vi.fn(async () => undefined),
      refreshOrgInbox: vi.fn(async () => undefined),
    };

    render(
      <RightDockActionsContext.Provider value={makeRightDockActions() as never}>
        <InboxCol2Panel projectId={PROJECT_A.id} project={PROJECT_A} onCollapse={vi.fn()} />
        <TurnBasedInboxView undoWindowMs={INBOX_UNDO_WINDOW_MS} />
      </RightDockActionsContext.Provider>,
    );

    // Select completed report -> renders full inline report in Col 3
    fireEvent.click(await screen.findByTestId("col2-inbox-item-report:rep-hud-1"));
    const inlineReport = await screen.findByTestId("inbox-inline-full-report");
    expect(inlineReport).toHaveTextContent("已完成伤害飘字对象池与暴击缩放动效");
    expect(await screen.findByTestId("inbox-inline-report-markdown")).toHaveTextContent(
      "本次重构将飘字渲染彻底迁出 React 主渲染循环",
    );
    expect(screen.getByTestId("inbox-detail-mark-read-btn")).toHaveTextContent("标为已读");
    expect(screen.getByTestId("inbox-report-open-in-tasks-btn")).toHaveTextContent("在任务中打开");

    // Clicking a changed file diff opens RightDock file_diff
    fireEvent.click(screen.getByTestId("inbox-detail-ref-diff"));
    expect(mockOpenRightDockPane).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "file_diff",
        payload: {
          projectId: PROJECT_A.id,
          taskId: sampleReport.taskId,
          filePath: "src/ui/DamageNumberPool.ts",
        },
      }),
    );

    // Clicking preview link calls openExternalLink / RightDock
    fireEvent.click(screen.getByTestId("inbox-inline-report-preview-link"));
    expect(mockOpenExternalLink).toHaveBeenCalled();

    // Clicking 在任务中打开 routes to work item report tab
    fireEvent.click(screen.getByTestId("inbox-report-open-in-tasks-btn"));
    expect(mockEnterProjectTasks).toHaveBeenCalledWith(PROJECT_A.id, {
      navigationMode: "drill",
      itemId: "wi-hud-9",
      subTab: "report",
    });

    // Clicking fallback completed task without report doc renders goal + checklist inline
    fireEvent.click(screen.getByTestId("col2-inbox-item-task_done:task-no-report"));
    const fallback = await screen.findByTestId("inbox-inline-report-fallback");
    expect(fallback).toHaveTextContent("调整主城光照与雾效强度至目标色温");
    expect(fallback).toHaveTextContent("雾效颜色对齐设计稿");
  });

  it("renders full inline decision context in Col 3 and advances to next unread item on submit", async () => {
    const respondMock = vi.fn().mockResolvedValue(undefined);
    const needsYou: NeedsYouItem[] = [
      {
        id: "work_item:wi-dec-ctx",
        source: "work_item",
        rawEntityId: "wi-dec-ctx",
        workItemId: "wi-dec-ctx",
        projectId: PROJECT_A.id,
        projectName: PROJECT_A.name,
        itemKey: "WI-12",
        title: "主菜单与关卡结算视觉方案拍板",
        summary: "请在两套视觉方向中择一定稿。",
        question: "主菜单与结算界面的核心视觉风格采用哪套方案？",
        authorName: "凌汐",
        stageLabel: "方案规划",
        priority: "p1",
        options: [
          {
            label: "方案 A · 深空蓝霓虹玻璃",
            value: "plan_a",
            tone: "primary",
            recommended: true,
            description: "高对比度科幻风，适合 PC 与移动端夜间游玩。",
          },
          {
            label: "方案 B · 暖金工业铭牌",
            value: "plan_b",
            tone: "neutral",
            description: "复古硬核太空质感，弱化光效开销。",
          },
        ],
        createdAt: NOW,
        respond: respondMock,
      },
      {
        id: "org_proposal:prop-next",
        source: "org_proposal",
        rawEntityId: "prop-next",
        projectId: PROJECT_A.id,
        projectName: PROJECT_A.name,
        itemKey: "成员提议",
        title: "新增 QA 盲审助手",
        summary: "负责截图对比验收",
        options: [{ label: "批准创建", value: "approved", tone: "primary" }],
        createdAt: NOW - 10_000,
        respond: vi.fn().mockResolvedValue(undefined),
      },
    ];

    vi.spyOn(api, "getPersonalOrgInbox").mockResolvedValue(makeEmptyOrgInbox());
    vi.spyOn(api, "getGlobalDispatchBoard").mockResolvedValue({
      tasks: [],
      recentReports: [],
      projects: [],
      capacity: { used: 0, max: 4 },
      totals: {},
    } as never);
    vi.spyOn(api, "getWorkItemDetail").mockResolvedValue({
      item: {
        id: "wi-dec-ctx",
        projectId: PROJECT_A.id,
        number: 12,
        title: "主菜单与关卡结算视觉方案拍板",
        descriptionMd: "统一主菜单、暂停与关卡结算三屏的视觉语言。",
        doneMeans: "三屏色板与字体阶梯一致",
        status: "needs_you",
        priority: "p1",
        ownerMemberId: "m-owner",
        createdAt: NOW,
        updatedAt: NOW,
      },
      checklists: [],
      dependencies: [],
      dependents: [],
      watcherMemberIds: [],
      events: [
        {
          id: "ev-1",
          itemId: "wi-dec-ctx",
          actorDisplayName: "凌汐",
          kind: "ask",
          bodyMd: "已整理两套视觉方案并完成对比评估，请拍板后进入切图阶段。",
          payload: {},
          createdAt: NOW - 30_000,
        },
      ],
      links: [],
      linkedTickets: [],
      linkedReports: [],
      linkedExplorePlans: [
        {
          id: "plan-vis-1",
          title: "UI 视觉方案探索草案",
          status: "ready",
          lane: "L3_tech_explore",
          summary: "对比深空蓝与暖金两套方案的可读性与移动端功耗。",
          expandedTicketIds: [],
          createdAt: NOW,
          updatedAt: NOW,
        },
      ],
    } as unknown as WorkItemDetail);
    vi.spyOn(api, "getExplorePlan").mockResolvedValue({
      plan: {
        id: "plan-vis-1",
        projectId: PROJECT_A.id,
        status: "ready",
        lane: "L3_tech_explore",
        title: "UI 视觉方案探索草案",
        summary: "对比深空蓝与暖金两套方案的可读性与移动端功耗。",
        proposalMd: "",
        openQuestions: [
          {
            id: "q-1",
            question: "结算界面是否保留星级动效？",
            options: ["保留轻动效", "静态展示"],
            recommendedOption: "保留轻动效",
            resolved: false,
          },
        ],
        revision: 2,
        revisions: [],
        revising: false,
        latestExplorerNote: "",
        goals: [],
        nonGoals: [],
        lockedDecisions: [],
        defaultAssumptions: [],
        visualAnchorRefs: [],
        acceptanceCriteria: [],
        tasks: [],
        writeScopeWarnings: [],
        expandedTicketIds: [],
        createdAt: NOW,
        updatedAt: NOW,
      },
      expandedTickets: [],
    });

    mockV3Ref.current = {
      isAllProjectsScope: true,
      needsYouItems: needsYou,
      refreshOverview: vi.fn(async () => undefined),
      refreshOrgInbox: vi.fn(async () => undefined),
    };

    render(
      <RightDockActionsContext.Provider value={makeRightDockActions() as never}>
        <InboxCol2Panel projectId={PROJECT_A.id} project={PROJECT_A} onCollapse={vi.fn()} />
        <TurnBasedInboxView undoWindowMs={INBOX_UNDO_WINDOW_MS} />
      </RightDockActionsContext.Provider>,
    );

    fireEvent.click(await screen.findByTestId("col2-inbox-item-work_item:wi-dec-ctx"));

    expect(await screen.findByTestId("inbox-decision-context-meta")).toHaveTextContent("发起：凌汐");
    expect(screen.getByTestId("inbox-decision-context-meta")).toHaveTextContent("WI-12");
    expect(screen.getByTestId("inbox-decision-context-meta")).toHaveTextContent("方案规划");
    expect(await screen.findByTestId("inbox-decision-goal-box")).toHaveTextContent(
      "统一主菜单、暂停与关卡结算三屏的视觉语言",
    );
    expect(await screen.findByTestId("inbox-decision-plan-box")).toHaveTextContent(
      "UI 视觉方案探索草案",
    );
    expect(screen.getByTestId("inbox-decision-recent-messages")).toHaveTextContent(
      "已整理两套视觉方案并完成对比评估",
    );
    expect(screen.getByTestId("inbox-decision-option-0")).toHaveTextContent("高对比度科幻风");
    expect(screen.getByTestId("inbox-decision-option-1")).toHaveTextContent("复古硬核太空质感");

    // Select option B & submit with rationale -> removes current item & advances to next unread item
    fireEvent.click(screen.getByTestId("inbox-decision-option-1"));
    fireEvent.change(screen.getByTestId("inbox-detail-reply-input"), {
      target: { value: "优先保证低端机帧率" },
    });
    vi.useFakeTimers();
    fireEvent.click(screen.getByTestId("inbox-detail-action-primary"));

    expect(screen.getByTestId("inbox-detail-canvas")).toHaveAttribute(
      "data-selected-item-id",
      "org_proposal:prop-next",
    );
    act(() => {
      vi.advanceTimersByTime(INBOX_UNDO_WINDOW_MS + 100);
    });
    expect(respondMock).toHaveBeenCalledWith("plan_b", "优先保证低端机帧率");
  });

  it("supports MobileNeedsYouPage parity with zero empty groups and inline report view", async () => {
    vi.spyOn(api, "getPersonalOrgInbox").mockResolvedValue(makeEmptyOrgInbox());
    vi.spyOn(api, "getGlobalDispatchBoard").mockResolvedValue({
      tasks: [],
      recentReports: [],
      projects: [],
      capacity: { used: 0, max: 4 },
      totals: {},
    } as never);
    mockV3Ref.current = {
      isAllProjectsScope: true,
      needsYouItems: [],
      overviewError: null,
      refreshOverview: vi.fn(async () => undefined),
      refreshOrgInbox: vi.fn(async () => undefined),
    };

    render(<MobileNeedsYouPage />);
    expect(await screen.findByTestId("triage-empty-state")).toHaveTextContent("收件箱已清空");
    expect(screen.queryByTestId("inbox-section-working")).toBeNull();
    expect(screen.queryByTestId("inbox-section-needs-me")).toBeNull();
    expect(screen.queryByTestId("inbox-section-alerts")).toBeNull();
  });

  it("deduplicates report vs done work_item by normalized title even when recentReport lacks workItemId", () => {
    const sections = buildTurnBasedInbox({
      recentReports: [
        {
          taskId: "job-hud-9",
          projectId: PROJECT_A.id,
          title: "战斗 HUD 伤害飘字与连击反馈实现",
          status: "done",
          updatedAt: NOW,
        },
      ],
      boardTasks: [
        {
          id: "wi-hud-9",
          entryKind: "work_item",
          workItemNumber: 9,
          projectId: PROJECT_A.id,
          title: "WI-9 战斗 HUD 伤害飘字与连击反馈实现",
          status: "done",
          updatedAt: NOW,
        },
        {
          id: "wi-other-10",
          entryKind: "work_item",
          workItemNumber: 10,
          projectId: PROJECT_A.id,
          title: "WI-10 独立无报告已完成任务",
          status: "done",
          updatedAt: NOW - 1000,
        },
      ],
    });

    expect(sections.updates.map((u) => u.id)).toEqual([
      "report:job-hud-9",
      "task_done:wi-other-10",
    ]);
  });

  it("strips inline Markdown syntax from list preview summaries", () => {
    expect(
      stripInlineMarkdownPreview("已完成 **DamageNumberPool** `pool` [文档](docs/a.md) item:9"),
    ).toBe("已完成 DamageNumberPool pool 文档 WI-9");
  });
});

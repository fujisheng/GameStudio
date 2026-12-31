/**
 * @vitest-environment jsdom
 */
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  OrgMessage,
  ProjectOrgMember,
} from "@gamestudio/protocol";
import {
  createInvalidationBus,
  createSingleFlightRunner,
} from "../src/lib/query/invalidation-bus";
import {
  extractExecutionStatusFrame,
  shouldInvalidateForExecutionStatusFrame,
} from "../src/lib/query/execution-frame-filter";
import { ActiveTasksStatusCard } from "../src/components/v3/comm/ActiveTasksStatusCard";
import {
  collectConvergedExplorePlanIds,
  isProgressCapsuleConvergedByPlan,
} from "../src/lib/v3/chat-message-evolution";
import {
  deriveTurnExecutionStatus,
  type PendingTurnRecord,
} from "../src/lib/dispatch-turn-status";
import {
  extractHumanReadableMandate,
  stripTaskMetadataPrefixes,
} from "../src/lib/mandate-sanitizer";
import {
  dedupeRoleMetricsLine,
  formatTaskStatusLabelZh,
} from "../src/lib/task-display-formatters";
import { TaskConsolidatedSummaryCard } from "../src/components/v3/board/TaskConsolidatedSummaryCard";
import { UnifiedSupervisorChatBody } from "../src/components/v3/comm/UnifiedSupervisorChatBody";
import { SupervisorReportView } from "../src/components/v3/comm/SupervisorReportView";
import { resetScopedCommDataCacheForTests } from "../src/lib/v3/use-scoped-comm-data";
import { sanitizeSupervisorPreview } from "../src/lib/v3/chat-bot-tree";
import {
  INITIAL_RIGHT_DOCK_STATE,
  resolveCanonicalSingletonKey,
  rightDockReducer,
  RightDockActionsContext,
  type RightDockActionsContextValue,
} from "../src/lib/right-dock";
import {
  ProjectStructureStandardizationPanel,
  resolveEffectiveStructureChecks,
} from "../src/components/ProjectStructureStandardizationPanel";
import * as apiModule from "../src/lib/api";
import * as threadsModule from "../src/lib/api-v3/threads";
import { GroupChatView } from "../src/components/v3/comm/GroupChatView";
import { BotTurnReplayRightDockPane } from "../src/components/right-dock/BotTurnReplayRightDockPane";
import { StudioContext, type StudioContextValue } from "../src/lib/store";

function makeDirectorMember(
  overrides: Partial<ProjectOrgMember> = {},
): ProjectOrgMember {
  return {
    memberId: "mem-dir",
    projectId: "proj-1",
    kind: "bot",
    displayName: "项目总管",
    title: "项目主管",
    orgRole: "director",
    enabled: true,
    sortOrder: 0,
    avatar: { presetId: "b01" },
    slug: "director",
    userId: null,
    description: null,
    createdAt: 1000,
    updatedAt: 1000,
    ...overrides,
  } as ProjectOrgMember;
}

function makeOrgMsg(overrides: Partial<OrgMessage> = {}): OrgMessage {
  return {
    id: overrides.id ?? "omsg-1",
    projectId: overrides.projectId ?? "proj-1",
    threadId: overrides.threadId ?? "thr-home",
    version: overrides.version ?? 1,
    authorKind: overrides.authorKind ?? "bot",
    authorMemberId:
      "authorMemberId" in overrides ? overrides.authorMemberId! : "mem-dir",
    authorUserId: overrides.authorUserId ?? null,
    msgType: overrides.msgType ?? "chat",
    subject: overrides.subject ?? "",
    bodyMd: overrides.bodyMd ?? "正文",
    payload: overrides.payload ?? {},
    createdAt: overrides.createdAt ?? 1000,
    hopCount: overrides.hopCount ?? 0,
    replyToMessageId: overrides.replyToMessageId ?? null,
    workItemId: overrides.workItemId ?? null,
    ...overrides,
  } as OrgMessage;
}

function makeMockRightDockActions(): RightDockActionsContextValue {
  return {
    openRightDockPane: vi.fn(() => "rd-tab-1"),
    activateRightDockTab: vi.fn(),
    closeRightDockTab: vi.fn(),
    closeAllRightDockTabs: vi.fn(),
    openRightDock: vi.fn(),
    closeRightDock: vi.fn(),
    toggleRightDock: vi.fn(),
    setRightDockWide: vi.fn(),
    toggleRightDockWide: vi.fn(),
    popRightDockEscape: vi.fn(() => "none"),
    reconcileRightDockProjectScope: vi.fn(),
    updateRightDockTab: vi.fn(),
    openExternalLink: vi.fn(() => false),
    openKnowledgeDocInDock: vi.fn(() => "rd-tab-1"),
  } as unknown as RightDockActionsContextValue;
}

beforeEach(() => {
  resetScopedCommDataCacheForTests();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  resetScopedCommDataCacheForTests();
});

describe("Item 130 Track B · 1. WS invalidation coalescing, single-flight & frame filter", () => {
  it("coalesces 50 rapid invalidations for the same (domain, scopeKey) into <= 2 notifications", () => {
    vi.useFakeTimers();
    const bus = createInvalidationBus({ coalesceWindowMs: 200 });
    let count = 0;
    const unsub = bus.subscribeKey("dispatch", "p-1", () => {
      count += 1;
    });

    for (let i = 0; i < 50; i += 1) {
      bus.invalidate("dispatch", "p-1", "ws_burst");
    }

    expect(count).toBe(1);
    vi.advanceTimersByTime(199);
    expect(count).toBe(1);
    vi.advanceTimersByTime(1);
    expect(count).toBe(2);
    expect(bus.getVersion("dispatch", "p-1")).toBe(2);
    unsub();
  });

  it("keeps distinct (domain, scopeKey) keys independent during coalescing", () => {
    vi.useFakeTimers();
    const bus = createInvalidationBus({ coalesceWindowMs: 200 });
    let p1Count = 0;
    let p2Count = 0;
    const u1 = bus.subscribeKey("dispatch", "p-1", () => {
      p1Count += 1;
    });
    const u2 = bus.subscribeKey("dispatch", "p-2", () => {
      p2Count += 1;
    });

    bus.invalidate("dispatch", "p-1", "burst");
    bus.invalidate("dispatch", "p-1", "burst");
    bus.invalidate("dispatch", "p-2", "burst");

    expect(p1Count).toBe(1);
    expect(p2Count).toBe(1);
    vi.advanceTimersByTime(200);
    expect(p1Count).toBe(2);
    expect(p2Count).toBe(1);
    u1();
    u2();
  });

  it("deduplicates 20 concurrent calls via single-flight runner (1 in-flight + 1 trailing)", async () => {
    const runner = createSingleFlightRunner();
    let active = 0;
    let maxActive = 0;
    let invocations = 0;
    let releaseFirst: (() => void) | null = null;

    const tasks = Array.from({ length: 20 }, (_, idx) =>
      runner.run("overview", async () => {
        invocations += 1;
        active += 1;
        maxActive = Math.max(maxActive, active);
        if (idx === 0) {
          await new Promise<void>((resolve) => {
            releaseFirst = resolve;
          });
        }
        active -= 1;
      }),
    );

    expect(invocations).toBe(1);
    expect(maxActive).toBe(1);
    releaseFirst!();
    await Promise.all(tasks);

    expect(invocations).toBe(2);
    expect(maxActive).toBe(1);
  });

  it("skips invalidation for progress ticks and unchanged non-terminal frames, triggers on transitions and terminal frames", () => {
    const baseFrame = extractExecutionStatusFrame({
      statusSnapshot: {
        phase: "waiting_executor",
        waitingReason: "serial_shared",
        errorCategory: null,
        workspaceMode: "serial_shared",
      },
    });
    expect(baseFrame?.phase).toBe("waiting_executor");

    const tickRes = shouldInvalidateForExecutionStatusFrame({
      isProgressTick: true,
      prevFingerprint: null,
      frame: baseFrame,
    });
    expect(tickRes.shouldInvalidate).toBe(false);

    const firstRes = shouldInvalidateForExecutionStatusFrame({
      isProgressTick: false,
      prevFingerprint: null,
      frame: baseFrame,
    });
    expect(firstRes.shouldInvalidate).toBe(true);

    const dupRes = shouldInvalidateForExecutionStatusFrame({
      isProgressTick: false,
      prevFingerprint: firstRes.nextFingerprint,
      frame: baseFrame,
    });
    expect(dupRes.shouldInvalidate).toBe(false);

    const changedFrame = extractExecutionStatusFrame({
      statusSnapshot: {
        phase: "executing",
        waitingReason: null,
        errorCategory: null,
        workspaceMode: "full_worktree",
      },
    });
    const changeRes = shouldInvalidateForExecutionStatusFrame({
      isProgressTick: false,
      prevFingerprint: firstRes.nextFingerprint,
      frame: changedFrame,
    });
    expect(changeRes.shouldInvalidate).toBe(true);

    const doneFrame = extractExecutionStatusFrame({
      statusSnapshot: {
        phase: "completed",
        waitingReason: null,
        errorCategory: null,
        workspaceMode: "full_worktree",
      },
    });
    const termRes = shouldInvalidateForExecutionStatusFrame({
      isProgressTick: false,
      prevFingerprint: null,
      frame: doneFrame,
    });
    expect(termRes.shouldInvalidate).toBe(true);
    const repeatTermRes = shouldInvalidateForExecutionStatusFrame({
      isProgressTick: false,
      prevFingerprint: termRes.nextFingerprint,
      frame: doneFrame,
    });
    expect(repeatTermRes.shouldInvalidate).toBe(true);
  });
});

describe("Item 130 Track B · 2. ActiveTasksStatusCard waiting states, click targets & explore convergence", () => {
  it("maps waiting_deps/waiting_dependencies/waiting_schedule/waiting_executor cleanly and excludes expanded/plan_ready/ready", () => {
    const capsule = makeOrgMsg({
      id: "cap-wait",
      msgType: "status",
      payload: {
        cardKind: "progress_capsule",
        status: "running",
        steps: [
          {
            jobId: "tkt-deps",
            title: "集成测试",
            status: "waiting_deps",
            dependencyProgress: { satisfied: 0, total: 5 },
          },
          {
            jobId: "tkt-deps-alias",
            title: "回归验收",
            status: "waiting_dependencies",
            depsCompleted: 1,
            depsTotal: 3,
          },
          {
            jobId: "tkt-sched",
            title: "队列任务",
            status: "waiting_schedule",
          },
          {
            jobId: "tkt-exec",
            title: "等待槽位",
            status: "waiting_executor",
          },
          {
            jobId: "tkt-expanded",
            title: "已展开方案",
            status: "expanded",
          },
          {
            jobId: "tkt-ready",
            title: "已就绪报告",
            status: "plan_ready",
          },
          {
            jobId: "tkt-ready-2",
            title: "就绪项",
            status: "ready",
          },
        ],
      },
    });

    render(
      <ActiveTasksStatusCard
        projectId="proj-1"
        activeCapsuleMessages={[capsule]}
        missions={[]}
      />,
    );

    const card = screen.getByTestId("supervisor-active-tasks-card");
    expect(card.textContent).toContain("等待前置 (0/5)");
    expect(card.textContent).toContain("等待前置 (1/3)");
    expect(card.textContent).toContain("排队中");
    expect(card.textContent).toContain("等待执行");
    expect(card.textContent).not.toContain("执行中");
    expect(card.textContent).not.toContain("已展开方案");
    expect(card.textContent).not.toContain("已就绪报告");
    expect(card.textContent).not.toContain("就绪项");
    expect(card.getAttribute("data-active-task-count")).toBe("4");

    const depsRow = screen.getByText("集成测试").closest("button,div");
    expect(depsRow?.querySelector(".animate-pulse")).toBeNull();
  });

  it("makes rows without jobId clickable when planId/reportId/workItemId exist and converges ready explore capsules", () => {
    const onOpenExplorePlan = vi.fn();
    const onOpenReport = vi.fn();
    const onOpenWorkItem = vi.fn();
    const dockActions = makeMockRightDockActions();

    const capsule = makeOrgMsg({
      id: "cap-targets",
      msgType: "status",
      payload: {
        cardKind: "progress_capsule",
        status: "running",
        steps: [
          {
            title: "探索游戏架构",
            status: "running",
            planId: "plan-open-1",
          },
          {
            title: "审阅验收报告",
            status: "reviewing",
            reportId: "rep-open-1",
          },
          {
            title: "核心需求工单",
            status: "queued",
            workItemId: "wi-open-1",
          },
          {
            title: "已完成探索项",
            status: "running",
            planId: "plan-done-1",
          },
        ],
      },
    });

    render(
      <RightDockActionsContext.Provider value={dockActions}>
        <ActiveTasksStatusCard
          projectId="proj-1"
          activeCapsuleMessages={[capsule]}
          missions={[]}
          convergedPlanIds={new Set(["plan-done-1"])}
          onOpenExplorePlan={onOpenExplorePlan}
          onOpenReport={onOpenReport}
          onOpenWorkItem={onOpenWorkItem}
        />
      </RightDockActionsContext.Provider>,
    );

    expect(screen.queryByText("已完成探索项")).toBeNull();
    const planBtn = screen.getByText("探索游戏架构").closest("button");
    const reportBtn = screen.getByText("审阅验收报告").closest("button");
    const wiBtn = screen.getByText("核心需求工单").closest("button");
    expect(planBtn).not.toBeNull();
    expect(reportBtn).not.toBeNull();
    expect(wiBtn).not.toBeNull();

    fireEvent.click(planBtn!);
    fireEvent.click(reportBtn!);
    fireEvent.click(wiBtn!);
    expect(onOpenExplorePlan).toHaveBeenCalledWith("plan-open-1");
    expect(onOpenReport).toHaveBeenCalledWith("rep-open-1");
    expect(onOpenWorkItem).toHaveBeenCalledWith("wi-open-1");

    const exploreCard = makeOrgMsg({
      id: "exp-card-1",
      msgType: "report",
      payload: { cardKind: "explore_plan_card", planId: "plan-done-1", title: "创意方案" },
    });
    const capConverged = makeOrgMsg({
      id: "cap-conv",
      msgType: "status",
      payload: {
        cardKind: "progress_capsule",
        status: "running",
        planId: "plan-done-1",
      },
    });
    const converged = collectConvergedExplorePlanIds([exploreCard]);
    expect(converged.has("plan-done-1")).toBe(true);
    expect(isProgressCapsuleConvergedByPlan(capConverged, converged)).toBe(true);
  });
});

describe("Item 130 Track B · 3. Global coordinator idle timeout", () => {
  it("stays in planning beyond 2m wall clock while heartbeats arrive, and times out only after idle threshold", () => {
    const pending: PendingTurnRecord = {
      clientId: "c-1",
      projectId: "global",
      text: "跨项目巡检",
      sentAt: 100_000,
      deliveryState: "accepted",
      confirmedMessageId: "u-1",
      baselineLatestMessageId: null,
      errorMessage: null,
      completedAt: null,
    };

    const activeBeyondTwoMin = deriveTurnExecutionStatus({
      thread: {
        status: "planning",
        latestDigest: "正在读取工单报告…",
        updatedAt: 265_000,
      },
      messages: [],
      jobs: [],
      scope: "global",
      pendingTurn: pending,
      lastHeartbeatAt: 265_000,
      nowMs: 280_000,
      planningTimeoutMs: 120_000,
      activeAgent: "antigravity",
      effectiveModelLabel: "默认模型",
    });

    expect(activeBeyondTwoMin?.stage).toBe("planning");
    expect(activeBeyondTwoMin?.elapsedMs).toBe(180_000);
    expect(activeBeyondTwoMin?.idleElapsedMs).toBe(15_000);

    const idleTimedOut = deriveTurnExecutionStatus({
      thread: {
        status: "planning",
        latestDigest: "正在分析…",
        updatedAt: 110_000,
      },
      messages: [],
      jobs: [],
      scope: "global",
      pendingTurn: pending,
      lastHeartbeatAt: 110_000,
      nowMs: 235_000,
      planningTimeoutMs: 120_000,
      activeAgent: "antigravity",
      effectiveModelLabel: "默认模型",
    });

    expect(idleTimedOut?.stage).toBe("timeout");
    expect(idleTimedOut?.headline).toBe("等待总控回复超时");
  });
});

describe("Item 130 Track B · 4. Mandate metadata stripping, status localization & role dedupe", () => {
  it("strips auto-generated expansion metadata prefix from task descriptions", () => {
    expect(
      stripTaskMetadataPrefixes(
        "[探索方案 plan-c1e03f95 展开工单 | 目标: 实现核心逻辑]\n\n真实面向用户的需求正文",
      ),
    ).toBe("真实面向用户的需求正文");

    expect(
      stripTaskMetadataPrefixes("[探索方案 plan-c1e03f95 展开工单 | 目标: 补齐单元测试]"),
    ).toBe("补齐单元测试");

    expect(
      extractHumanReadableMandate(
        "[探索方案 plan-c1e03f95 展开工单 | 目标: 引擎]\n\n请完成核心模块。",
      ),
    ).toBe("请完成核心模块。");
  });

  it("localizes waiting_deps/expanded and deduplicates repeated role subtitles in TaskConsolidatedSummaryCard", () => {
    expect(formatTaskStatusLabelZh("waiting_deps")).toBe("等待前置");
    expect(formatTaskStatusLabelZh("expanded")).toBe("已展开");
    expect(formatTaskStatusLabelZh("waiting_executor")).toBe("等待执行");
    expect(formatTaskStatusLabelZh("waiting_schedule")).toBe("排队中");
    expect(dedupeRoleMetricsLine("质量验收工程师 · 质量验收工程师 · waiting_deps")).toBe(
      "质量验收工程师 · 等待前置",
    );

    render(
      <TaskConsolidatedSummaryCard
        variant="panel"
        summary={{
          verdictStatus: "warn",
          verdictHeadline: "部分产出推进中",
          gateLamps: [],
          totalChangedFiles: 0,
          additions: 0,
          deletions: 0,
          canShowSummary: true,
          referenceCards: [
            {
              artifactId: "ref-1",
              kind: "qa_report",
              title: "验收报告",
              statusLabel: "waiting_deps",
              oneLineMetrics: "质量验收工程师 · 质量验收工程师 · expanded",
              openTarget: {
                kind: "task_report",
                projectId: "proj-1",
                taskId: "tkt-1",
                title: "验收报告",
              },
            },
          ],
        }}
      />,
    );

    const panel = screen.getByTestId("task-consolidated-summary-panel");
    expect(panel.textContent).toContain("等待前置");
    expect(panel.textContent).toContain("已展开");
    expect(panel.textContent).not.toContain("waiting_deps");
    expect(panel.textContent).not.toContain("expanded");
    expect(panel.textContent).not.toContain("质量验收工程师 · 质量验收工程师");
  });
});

describe("Item 130 Track B · 5. System avatar icon, no legacy downgrade, preview whitelist & hop localization", () => {
  it("renders linear icon SVG instead of duplicate text 系统 in UnifiedSupervisorChatBody", async () => {
    const sysMsg = makeOrgMsg({
      id: "sys-1",
      authorKind: "system" as unknown as OrgMessage["authorKind"],
      authorMemberId: null,
      msgType: "system",
      bodyMd: "已自动同步状态",
    });
    vi.spyOn(apiModule.api, "listOrgThreadMessages").mockResolvedValue({
      messages: [sysMsg],
    } as never);
    vi.spyOn(apiModule.api, "markOrgThreadRead").mockResolvedValue({
      ok: true,
    } as never);

    render(
      <UnifiedSupervisorChatBody
        projectId="proj-1"
        directorMember={makeDirectorMember()}
        homeThread={{
          id: "thr-home",
          projectId: "proj-1",
          kind: "home",
          ownerMemberId: "mem-dir",
          title: "主页",
          createdAt: 1000,
          updatedAt: 2000,
        } as never}
        members={[makeDirectorMember()]}
        missions={[]}
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId("supervisor-msg-sys-1")).toBeTruthy();
    });
    const row = screen.getByTestId("supervisor-msg-sys-1");
    const icon = screen.getByTestId("system-message-avatar-icon");
    expect(icon.querySelector("svg")).not.toBeNull();
    expect(icon.textContent?.trim()).toBe("");
    const matches = row.textContent?.match(/系统/g) ?? [];
    expect(matches).toHaveLength(1);
  });

  it("keeps cached unified spine on transient org/members failure and does not downgrade to legacy view", async () => {
    const director = makeDirectorMember();
    const homeThread = {
      id: "thr-home",
      projectId: "proj-1",
      kind: "home",
      ownerMemberId: director.memberId,
      participants: [director.memberId],
      title: "主页",
      archivedAt: null,
      version: 1,
      createdAt: 1000,
      updatedAt: 2000,
    } as unknown as threadsModule.OrgThreadV3;

    let failFetch = false;
    vi.spyOn(apiModule.api, "listProjectOrgMembers").mockImplementation(
      async () => {
        if (failFetch) throw new Error("Failed to fetch");
        return {
          members: [director],
          orgSettings: { orgMode: "team", autoCreateItemForL1Tickets: false },
          effectivePermissions: {},
        } as never;
      },
    );
    vi.spyOn(threadsModule, "listThreads").mockImplementation(async () => {
      if (failFetch) throw new Error("Failed to fetch");
      return [homeThread];
    });
    vi.spyOn(apiModule.api, "listOrgThreadMessages").mockResolvedValue({
      messages: [],
    } as never);
    vi.spyOn(apiModule.api, "markOrgThreadRead").mockResolvedValue({
      ok: true,
    } as never);

    const studioStub = {
      projects: [{ id: "proj-1", name: "测试项目", engineType: "web" }],
      selectedProjectId: "proj-1",
      projectViewMode: "comm",
      orgMessagesVersionByProject: {},
      orgTurnsVersionByProject: {},
      orgMembersVersionByProject: {},
      dispatchVersionByProject: {},
      activeBotTurnsByThreadId: {},
      latestTurnOutcomeByThreadId: {},
      members: [],
      user: null,
      currentMemberId: null,
      sendShortcut: "enter",
    } as unknown as StudioContextValue;

    const { rerender } = render(
      <StudioContext.Provider value={studioStub}>
        <SupervisorReportView projectId="proj-1" />
      </StudioContext.Provider>,
    );

    await waitFor(() => {
      expect(
        screen.getByTestId("supervisor-report-view").getAttribute("data-supervisor-spine"),
      ).toBe("unified");
    });

    failFetch = true;
    const { studioInvalidationBus } = await import(
      "../src/lib/query/invalidation-bus"
    );
    studioInvalidationBus.invalidate("org_members", "proj-1", "test_transient");
    rerender(
      <StudioContext.Provider
        value={{
          ...studioStub,
          orgMembersVersionByProject: { "proj-1": 1 },
        }}
      >
        <SupervisorReportView projectId="proj-1" />
      </StudioContext.Provider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId("supervisor-refresh-retry-banner")).toBeTruthy();
    });
    expect(
      screen.getByTestId("supervisor-report-view").getAttribute("data-supervisor-spine"),
    ).toBe("unified");
    expect(screen.queryByTestId("supervisor-report-header")?.textContent).not.toContain(
      "主管 · 主管",
    );
  });

  it("shows retry state instead of legacy fallback when initial org/members fails", async () => {
    vi.spyOn(apiModule.api, "listProjectOrgMembers").mockRejectedValue(
      new Error("network down"),
    );
    vi.spyOn(threadsModule, "listThreads").mockRejectedValue(
      new Error("network down"),
    );

    render(<SupervisorReportView projectId="proj-init-fail" />);

    await waitFor(() => {
      expect(screen.getByTestId("supervisor-transient-error-state")).toBeTruthy();
    });
    expect(
      screen.getByTestId("supervisor-report-view").getAttribute("data-supervisor-spine"),
    ).toBe("unified");
  });

  it("filters English thinking prose, tool calls and raw shell scripts from sidebar preview", () => {
    expect(
      sanitizeSupervisorPreview(
        "Repository initialization state reveals only documentation asset",
      ),
    ).not.toMatch(/Repository|initialization/i);
    expect(
      sanitizeSupervisorPreview(
        "Available tooling includes workspace_read_file and bash execution",
      ),
    ).not.toMatch(/Available tooling|workspace_read_file/i);
    expect(sanitizeSupervisorPreview("Run exit plan mode")).not.toMatch(
      /exit plan mode/i,
    );
    expect(
      sanitizeSupervisorPreview(
        "node - <<'EOF'\nconst assert = require('assert');\nEOF",
      ),
    ).not.toMatch(/assert|node -|EOF/i);
    expect(
      sanitizeSupervisorPreview("已完成核心引擎，20 关校验通过"),
    ).toBe("已完成核心引擎，20 关校验通过");
    expect(sanitizeSupervisorPreview("已更新")).toBe("已更新");
  });

  it("localizes hop N labels to 第 N 轮 in GroupChatView and BotTurnReplayRightDockPane", async () => {
    const member = makeDirectorMember({
      memberId: "mem-bot-1",
      displayName: "策划助手",
      title: "主策划",
      orgRole: "member",
    });
    vi.spyOn(apiModule.api, "listOrgThreadMessages").mockResolvedValue({
      messages: [
        makeOrgMsg({
          id: "gmsg-1",
          threadId: "grp-1",
          authorMemberId: member.memberId,
          bodyMd: "收到，开始整理",
          hopCount: 1,
        }),
      ],
    } as never);
    vi.spyOn(apiModule.api, "markOrgThreadRead").mockResolvedValue({
      ok: true,
    } as never);

    render(
      <GroupChatView
        projectId="proj-1"
        thread={{
          id: "grp-1",
          projectId: "proj-1",
          kind: "channel",
          title: "对齐群",
          participants: [member.memberId],
          archivedAt: null,
          version: 1,
          createdAt: 1000,
          updatedAt: 2000,
        } as never}
        members={[member]}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText("第 1 轮")).toBeTruthy();
    });
    expect(screen.queryByText(/\bhop\s+1\b/i)).toBeNull();

    vi.spyOn(apiModule.api, "getBotTurnDetail").mockResolvedValue({
      turn: {
        id: "bturn-9",
        projectId: "proj-1",
        memberId: member.memberId,
        threadId: "grp-1",
        status: "completed",
        outcome: "replied",
        triggerKind: "mention",
        readScopeTier: "thread",
        hopCount: 2,
        outputText: "已完成回复",
        actions: [],
        contextRefs: [],
        inputSnapshot: {},
        inputTokens: 100,
        outputTokens: 50,
        totalTokens: 150,
        estimatedCostUsd: 0.001,
        durationMs: 250,
        toolCallCount: 0,
        createdAt: 1000,
        updatedAt: 2000,
      },
      steps: [],
    } as never);

    const replayStudioStub = {
      members: [],
      user: null,
      currentMemberId: null,
      orgTurnsVersionByProject: {},
    } as unknown as StudioContextValue;

    render(
      <StudioContext.Provider value={replayStudioStub}>
        <BotTurnReplayRightDockPane
          tab={{
            id: "t-replay",
            kind: "bot_turn_replay",
            singletonKey: "turn:proj-1:bturn-9",
            payload: { projectId: "proj-1", turnId: "bturn-9" },
            openedAt: 1000,
          }}
          payload={{ projectId: "proj-1", turnId: "bturn-9" }}
          active={true}
          wide={false}
          isMobileViewport={false}
          openPane={vi.fn(() => "t-x")}
          updateTab={vi.fn()}
          closeTab={vi.fn()}
          closeDock={vi.fn()}
          toggleWide={vi.fn()}
        />
      </StudioContext.Provider>,
    );

    const metaToggle = await screen.findByText("技术元数据");
    fireEvent.click(metaToggle);
    expect(await screen.findByText("第 2 轮")).toBeTruthy();
    expect(screen.queryByText(/hop:2/i)).toBeNull();
  });
});

describe("Item 130 Track B · 6. RightDock canonical singletonKey for explore/creative plans", () => {
  it("deduplicates creative_plan, explore_plan and explore_plan_card pointing at the same planId", () => {
    expect(
      resolveCanonicalSingletonKey("creative_plan", {
        projectId: "p-1",
        planId: "plan-abc",
      }),
    ).toBe("plan:plan-abc");
    expect(
      resolveCanonicalSingletonKey("explore_plan", {
        planId: ".gamestudio/plans/plan-abc.md",
      }),
    ).toBe("plan:plan-abc");
    expect(
      resolveCanonicalSingletonKey("explore_plan_card", {
        explorePlanId: "plan-abc",
      }),
    ).toBe("plan:plan-abc");

    const s1 = rightDockReducer(INITIAL_RIGHT_DOCK_STATE, {
      type: "open_pane",
      id: "tab-1",
      input: {
        kind: "creative_plan",
        payload: { projectId: "p-1", planId: "plan-abc" },
      },
      now: 1,
    });
    const s2 = rightDockReducer(s1, {
      type: "open_pane",
      id: "tab-2",
      input: {
        kind: "explore_plan",
        payload: { planId: "plan-abc" },
      },
      now: 2,
    });
    const s3 = rightDockReducer(s2, {
      type: "open_pane",
      id: "tab-3",
      input: {
        kind: "creative_plan",
        singletonKey: "plan:plan-abc",
        payload: { projectId: null, explorePlanId: "plan-abc" },
      },
      now: 3,
    });

    expect(s3.tabs).toHaveLength(1);
    expect(s3.tabs[0]?.kind).toBe("creative_plan");
    expect(s3.tabs[0]?.singletonKey).toBe("plan:plan-abc");
    expect(s3.tabs[0]?.payload.projectId).toBe("p-1");
  });
});

describe("Item 130 Track B · 7. Honest non-Git project health check display", () => {
  it("overrides pass git_hygiene check to warning when isGitRepo is false and shows warning banner", () => {
    const nonGitAudit: apiModule.ProjectStructureAudit = {
      workspaceRoot: "/tmp/non-git-proj",
      exists: true,
      isDirectory: true,
      isGitRepo: false,
      detectedEngine: "web",
      hasManifest: false,
      complianceScore: 50,
      grade: "needs_attention",
      summary: "待补齐部分结构",
      checks: [
        {
          id: "ledgers_complete",
          title: "核心三账本",
          status: "pass",
          detail: "齐全",
          autoFixable: true,
        },
        {
          id: "git_hygiene",
          title: "Git 工作区隔离保护（.git/info/exclude）",
          status: "pass",
          detail: "非 Git 目录，无需配置 Git Exclude",
          autoFixable: true,
        },
      ],
      protectedZones: [],
      legacyDocDirs: [],
      discoveredSkillsCount: 0,
      docStats: {
        total: 0,
        coreWikiCount: 0,
        processQuarantineCount: 0,
        historicalCount: 0,
        unclassifiedCount: 0,
        missingFrontmatterCount: 0,
      },
      classifiedDocs: [],
      backups: [],
      manifest: null,
    };

    const effective = resolveEffectiveStructureChecks(nonGitAudit);
    const gitChk = effective.find((c) => c.id === "git_hygiene");
    expect(gitChk?.status).toBe("warn");
    expect(gitChk?.detail).toContain("未初始化 Git 仓库（影响并行工作区隔离");

    render(
      <ProjectStructureStandardizationPanel
        projectId="proj-1"
        projectName="非Git项目"
        audit={nonGitAudit}
        loading={false}
        onRefresh={async () => {}}
        onApplied={async () => {}}
      />,
    );

    const checkRow = screen.getByTestId("structure-check-git_hygiene");
    expect(checkRow.getAttribute("data-status")).toBe("warn");
    expect(
      screen.getByTestId("structure-check-status-git_hygiene").textContent,
    ).not.toBe("已通过");
    expect(screen.getByTestId("structure-non-git-warning").textContent).toContain(
      "未初始化 Git 仓库（影响并行工作区隔离",
    );
    expect(screen.getByText(/1\/2 通过/)).toBeTruthy();
  });
});

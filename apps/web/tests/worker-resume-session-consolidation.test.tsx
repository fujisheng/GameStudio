import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Project, User, WorkerSessionSummary, WorkerStreamEntry } from "@gamestudio/protocol";
import { ProjectWorkerLiveSessionView } from "../src/components/ProjectWorkerLiveSessionView";
import { WorkerSessionRightDockPane } from "../src/components/right-dock/WorkerSessionRightDockPane";
import { formatJobDurationLabel } from "../src/components/right-dock/execution-pane-shared";
import { api, type WorkerJob } from "../src/lib/api";
import { getWorkerStatusLabel, getWorkerStatusTone } from "../src/lib/inspector-ordering";
import { resolveWorkerJobSignal } from "../src/lib/status-signals";
import { StudioContext, type StudioContextValue } from "../src/lib/store";
import {
  consolidateWorkerSessions,
  resolveEffectiveSessionStartMs,
  resolveLogicalAttemptNo,
} from "../src/lib/worker-session-consolidation";
import {
  groupWorkerStreamBlocks,
  resolveQuietSystemEventDivider,
} from "../src/lib/worker-stream-presenter";

// 2026-12-31 00:00:13 +08:00 (matches WI-152 real timestamp -> local clock 00:00!)
const WI152_CREATED_AT = Date.UTC(2026, 11, 30, 16, 0, 9, 253);
const WI152_STARTED_1 = Date.UTC(2026, 11, 30, 16, 0, 13, 656);
const WI152_RESTARTED = WI152_STARTED_1 + 1_132_739; // +18m52s
const WI152_STARTED_2 = WI152_RESTARTED + 8_749; // +19m01s
const WI152_NOW = WI152_STARTED_1 + 19 * 60_000 + 18_000; // +19m18s

function makeProject(): Project {
  return {
    id: "proj-resume",
    slug: "resume-demo",
    name: "GameStudio",
    description: "Restart hot-resume consolidation test",
    engineType: "web",
    priority: 100,
    status: "active",
    defaultWorkspaceMode: "git_worktree",
    baseBranch: "main",
    gitRemote: "origin",
    artifactRetentionDays: 30,
    settings: {},
    createdAt: WI152_CREATED_AT,
    updatedAt: WI152_STARTED_2,
  };
}

function makeUser(): User {
  return {
    id: "user-1",
    username: "producer",
    displayName: "林策",
    role: "producer",
    isActive: true,
    mustChangePassword: false,
    allProjects: true,
    permissions: ["view", "discuss", "task_manage"],
    projectAccess: [],
    createdAt: WI152_CREATED_AT,
  };
}

function makeSession(
  overrides: Partial<WorkerSessionSummary> & Pick<WorkerSessionSummary, "assignmentId" | "attemptNo" | "status">,
): WorkerSessionSummary {
  return {
    ticketId: "tkt-038ad32a",
    role: "worker",
    roleLabel: "前端",
    taskTitle: "优化任务执行中头像周围转圈动效：调研并替换为流畅流光效果",
    providerId: "antigravity",
    modelId: "gemini-pro-orchestrator-neon",
    effectiveModelLabel: "gemini-pro-orchestrator-neon",
    driverSessionId: "e3966b11-0c10-480f-8915-0e66c264af5c",
    ticketStatus: "running",
    isActive: false,
    canSendMessage: false,
    sendMode: "readonly",
    liveActivity: null,
    worktreeMode: "isolated_worktree",
    branchName: "gs/ticket/tkt-038ad32a",
    lastError: null,
    startedAt: WI152_STARTED_1,
    endedAt: null,
    createdAt: WI152_CREATED_AT,
    ...overrides,
  };
}

function makeJob(overrides?: Partial<WorkerJob>): WorkerJob {
  return {
    id: "tkt-038ad32a",
    projectId: "proj-resume",
    dispatchMessageId: "cap-1",
    orcaDispatchId: "e3966b11-0c10-480f-8915-0e66c264af5c",
    taskTitle: "优化任务执行中头像周围转圈动效：调研并替换为流畅流光效果",
    roleLabel: "前端",
    agentId: "antigravity",
    modelId: "gemini-pro-orchestrator-neon",
    effectiveModelLabel: "gemini-pro-orchestrator-neon",
    worktreeMode: "isolated_worktree",
    skillIds: [],
    specMd: "优化头像流光动效",
    dependsOnJobIds: [],
    attemptNo: 2,
    maxAutoHealRounds: 2,
    status: "running",
    ticketStatus: "running",
    lastError: null,
    resultSummary: null,
    previewUrl: null,
    startedAt: WI152_STARTED_1,
    createdAt: WI152_CREATED_AT,
    updatedAt: WI152_STARTED_2,
    finishedAt: null,
    ...overrides,
  };
}

function makeStudioMock(overrides?: Partial<StudioContextValue>): StudioContextValue {
  const project = makeProject();
  return {
    user: makeUser(),
    projects: [project],
    selectedProjectId: project.id,
    members: [],
    skills: [],
    dagByProject: {},
    dispatchVersionByProject: {},
    runtimeStatus: null,
    studioSettings: null,
    sendShortcut: "enter",
    workerSessionReturnView: "board",
    navigationBackTarget: null,
    goBackNavigation: vi.fn(),
    openProjectView: vi.fn(),
    openWorkerLiveSession: vi.fn(),
    closeWorkerLiveSession: vi.fn(),
    openRightDockPane: vi.fn(),
    openExecutionDrawer: vi.fn(),
    setActiveCapabilityRun: vi.fn(),
    bumpProjectDispatchVersion: vi.fn(),
    subscribeWorkerStream: vi.fn(() => () => undefined),
    setActiveWorkerSessionHeader: vi.fn(),
    reportCompletedJobsSnapshot: vi.fn(),
    isCompletedJobUnread: vi.fn(() => false),
    activeTab: "chat",
    projectViewMode: "tasks",
    ...overrides,
  } as unknown as StudioContextValue;
}

function makeWi152Entries(): WorkerStreamEntry[] {
  return [
    {
      id: "wse-pre-tool",
      ticketId: "tkt-038ad32a",
      assignmentId: "asg-cf7cc40b",
      seq: 1,
      role: "assistant",
      kind: "tool_call",
      subject: "tool_call",
      body: "[tool_call:completed] verify:ui-static",
      toolCallId: "tc-pre-1",
      toolTitle: "npm run verify:ui-static",
      toolKind: "execute",
      toolStatus: "completed",
      toolDurationMs: 1200,
      streaming: false,
      createdAt: WI152_STARTED_1 + 5000,
      updatedAt: WI152_STARTED_1 + 6200,
    },
    {
      id: "wse-recovery",
      ticketId: "tkt-038ad32a",
      assignmentId: "asg-ca382570",
      seq: 2,
      role: "system",
      kind: "system_event",
      subject: "recovery",
      body: "服务端重启后恢复执行，请检查当前工作区进度并继续完成。",
      streaming: false,
      createdAt: WI152_RESTARTED,
      updatedAt: WI152_RESTARTED,
    },
    {
      id: "wse-resumed",
      ticketId: "tkt-038ad32a",
      assignmentId: "asg-ca382570",
      seq: 3,
      role: "system",
      kind: "system_event",
      subject: "session_started",
      body: "Worker #2 (antigravity · gemini-pro-orchestrator-neon) 已热恢复原会话（loadSession 命中: e3966b11-0c10-480f-8915-0e66c264af5c）",
      streaming: false,
      createdAt: WI152_STARTED_2,
      updatedAt: WI152_STARTED_2,
    },
    {
      id: "wse-post-tool",
      ticketId: "tkt-038ad32a",
      assignmentId: "asg-ca382570",
      seq: 4,
      role: "assistant",
      kind: "tool_call",
      subject: "tool_call",
      body: "[tool_call:running] git status --short",
      toolCallId: "tc-post-1",
      toolTitle: "git status --short",
      toolKind: "execute",
      toolStatus: "running",
      streaming: false,
      createdAt: WI152_STARTED_2 + 1000,
      updatedAt: WI152_STARTED_2 + 1800,
    },
  ];
}

describe("Worker resume session consolidation & header timer (UI)", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("localizes interrupted and lifecycle statuses with zero raw English leaks", () => {
    expect(getWorkerStatusLabel("interrupted")).toBe("已中断");
    expect(getWorkerStatusTone("interrupted")).toBe("warning");
    expect(getWorkerStatusLabel("completed")).toBe("已完成");
    expect(getWorkerStatusLabel("pending")).toBe("排队中");
    expect(getWorkerStatusLabel("cancelled")).toBe("已取消");
    expect(getWorkerStatusLabel("merged")).toBe("已完成");
    expect(getWorkerStatusLabel("waiting_human")).toBe("待确认");
    expect(getWorkerStatusLabel("blocked")).toBe("已受阻");
    expect(getWorkerStatusLabel("merge_blocked")).toBe("合入待处理");
    expect(getWorkerStatusLabel("ready_to_merge")).toBe("待合入");
    expect(getWorkerStatusLabel("merging")).toBe("合入中");

    expect(resolveWorkerJobSignal("interrupted").label).toBe("已中断");
    expect(resolveWorkerJobSignal("completed").label).toBe("已完成");
    expect(resolveWorkerJobSignal("pending").label).toBe("排队中");
    expect(resolveWorkerJobSignal("merged").label).toBe("已完成");
    expect(resolveWorkerJobSignal("waiting_human").label).toBe("待确认");
    expect(resolveWorkerJobSignal("blocked").label).toBe("已受阻");
    expect(resolveWorkerJobSignal("merge_blocked").label).toBe("合入待处理");
    expect(resolveWorkerJobSignal("ready_to_merge").label).toBe("待合入");
    expect(resolveWorkerJobSignal("merging").label).toBe("合入中");
  });

  it("formats paired restart recovery + hot-resume system events as one quiet divider without Worker #2 noise", () => {
    const entries = makeWi152Entries();
    const blocks = groupWorkerStreamBlocks(entries);
    expect(resolveQuietSystemEventDivider(blocks, 1)).toMatchObject({
      skip: true,
    });
    expect(resolveQuietSystemEventDivider(blocks, 2)).toMatchObject({
      skip: false,
      text: "服务端重启后已热恢复原会话",
      isResumeDivider: true,
      title: entries[2]!.body,
    });

    // Standalone hot-resume event keeps concise wording and original title
    const standalone = groupWorkerStreamBlocks([
      {
        ...entries[2]!,
        id: "wse-solo-resume",
        body: "Worker #1 (antigravity · gemini-pro) 已热恢复原会话",
      },
    ]);
    expect(resolveQuietSystemEventDivider(standalone, 0)).toMatchObject({
      skip: false,
      text: "已热恢复原会话",
      isResumeDivider: true,
    });

    // Fallback new session keeps full informative body
    const fallback = groupWorkerStreamBlocks([
      {
        ...entries[2]!,
        id: "wse-fallback",
        body: "Worker #2 (antigravity) loadSession 回退新建会话（原会话 e396 不可恢复）",
      },
    ]);
    expect(resolveQuietSystemEventDivider(fallback, 0)).toMatchObject({
      skip: false,
      text: "Worker #2 (antigravity) loadSession 回退新建会话（原会话 e396 不可恢复）",
    });
  });

  it("keeps formatJobDurationLabel backward-compatible and computes live elapsed time from earliest start", () => {
    const job = makeJob({ startedAt: WI152_STARTED_2, finishedAt: null });
    const sessions = consolidateWorkerSessions([
      makeSession({
        assignmentId: "asg-cf7cc40b",
        attemptNo: 1,
        status: "interrupted",
        lastError: "Host restarted while running",
        startedAt: WI152_STARTED_1,
        endedAt: WI152_RESTARTED,
      }),
      makeSession({
        assignmentId: "asg-ca382570",
        attemptNo: 2,
        status: "running",
        isActive: true,
        startedAt: WI152_STARTED_2,
        endedAt: null,
      }),
    ]);
    expect(sessions).toHaveLength(1);
    expect(resolveLogicalAttemptNo(job, sessions)).toBe(1);
    expect(resolveEffectiveSessionStartMs(job, sessions)).toBe(WI152_STARTED_1);

    // Without options.nowMs -> keeps legacy empty string contract
    expect(formatJobDurationLabel(job)).toBe("");
    // With options.nowMs -> live cumulative elapsed time instead of 00:00 clock fallback
    expect(formatJobDurationLabel(job, null, { nowMs: WI152_NOW, sessions })).toBe("已用 19m18s");
    // Finished job -> uses earliest start across restart chain
    expect(
      formatJobDurationLabel(
        { ...job, status: "done", finishedAt: WI152_NOW + 60_000 },
        null,
        { sessions },
      ),
    ).toBe("耗时 20m18s");
  });

  it("Scenario A (WI-152): renders single continuous session, no #2, ticking elapsed timer (not 00:00), quiet resume divider, and zero interrupted leak", async () => {
    vi.useFakeTimers({
      toFake: ["setInterval", "clearInterval", "setTimeout", "clearTimeout", "Date"],
    });
    vi.setSystemTime(WI152_NOW);

    const asg1 = makeSession({
      assignmentId: "asg-cf7cc40b",
      attemptNo: 1,
      status: "interrupted",
      lastError: "Host restarted while running",
      startedAt: WI152_STARTED_1,
      endedAt: WI152_RESTARTED,
      createdAt: WI152_CREATED_AT,
    });
    const asg2 = makeSession({
      assignmentId: "asg-ca382570",
      attemptNo: 2,
      status: "running",
      isActive: true,
      canSendMessage: true,
      sendMode: "live",
      startedAt: WI152_STARTED_2,
      endedAt: null,
      createdAt: WI152_RESTARTED,
    });
    const job = makeJob({
      attemptNo: 2,
      startedAt: WI152_STARTED_2, // even if stale server only sent restart timestamp
      workerSessions: [asg2, asg1],
    });
    const entries = makeWi152Entries();

    vi.spyOn(api, "getProjectDispatch").mockResolvedValue({
      thread: { projectId: "proj-resume", status: "working" } as never,
      messages: [],
      jobs: [job],
      skills: [],
    } as never);
    vi.spyOn(api, "getSchedulingTickets").mockResolvedValue({
      tickets: [],
      mergeQueue: [],
    });
    vi.spyOn(api, "listWorkItems").mockResolvedValue({ items: [] });
    vi.spyOn(api, "getDispatchWorkerLogs").mockResolvedValue({
      job,
      workers: [asg2, asg1],
      entries,
      messages: [],
      canSendMessage: true,
      sendMode: "live",
      cannotSendReason: null,
      liveActivity: null,
    } as never);

    render(
      <StudioContext.Provider value={makeStudioMock()}>
        <WorkerSessionRightDockPane
          tab={{
            id: "tab-wi152",
            kind: "worker_session",
            singletonKey: "worker:tkt-038ad32a",
            payload: { projectId: "proj-resume", jobId: "tkt-038ad32a" },
            openedAt: WI152_NOW,
          }}
          payload={{ projectId: "proj-resume", jobId: "tkt-038ad32a" }}
          active
          wide={false}
          isMobileViewport={false}
          openPane={vi.fn()}
          updateTab={vi.fn()}
          closeTab={vi.fn()}
          closeDock={vi.fn()}
          toggleWide={vi.fn()}
        />
      </StudioContext.Provider>,
    );

    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });

    const view = screen.getByTestId("drawer-focused-worker-view");
    // No split accordion cards
    expect(within(view).queryAllByTestId(/^drawer-session-card-/)).toHaveLength(0);
    // Zero raw English "interrupted" leak
    expect(view.textContent ?? "").not.toMatch(/\binterrupted\b/i);
    // No misleading #2 in focused header
    const header = within(view).getByTestId("drawer-focused-task-header");
    expect(header.textContent ?? "").not.toContain("#2");
    // Live cumulative elapsed time instead of static 00:00 clock
    const durationEl = within(header).getByTestId("drawer-focused-task-duration");
    expect(durationEl.textContent).toBe("已用 19m18s");
    expect(durationEl.textContent).not.toBe("00:00");

    // Advance 5s -> timer ticks forward cleanly
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_000);
    });
    expect(within(header).getByTestId("drawer-focused-task-duration").textContent).toBe("已用 19m23s");

    // Single quiet inline divider inside stream, pre-restart tool appears once
    const divider = within(view).getByTestId("worker-resume-divider");
    expect(divider).toHaveTextContent("服务端重启后已热恢复原会话");
    expect(within(view).queryByText(/服务端重启后恢复执行/)).toBeNull();
    expect(within(view).getAllByTestId("worker-tool-call-tc-pre-1")).toHaveLength(1);
    expect(within(view).getAllByTestId("worker-tool-call-tc-post-1")).toHaveLength(1);
  });

  it("Scenario B (real independent retry): keeps 2 distinct session cards, filters bucket entries per session, localizes status, and preserves #2 header", async () => {
    vi.useFakeTimers({
      toFake: ["setInterval", "clearInterval", "setTimeout", "clearTimeout", "Date"],
    });
    vi.setSystemTime(WI152_NOW);

    const asg1 = makeSession({
      assignmentId: "asg-indep-1",
      attemptNo: 1,
      status: "interrupted",
      driverSessionId: "sess-quota-old",
      lastError: "当前订阅/模型达到使用上限",
      startedAt: WI152_STARTED_1,
      endedAt: WI152_RESTARTED,
      createdAt: WI152_CREATED_AT,
    });
    const asg2 = makeSession({
      assignmentId: "asg-indep-2",
      attemptNo: 2,
      status: "running",
      driverSessionId: "sess-quota-new",
      isActive: true,
      canSendMessage: true,
      sendMode: "live",
      startedAt: WI152_STARTED_2,
      endedAt: null,
      createdAt: WI152_RESTARTED,
    });
    const job = makeJob({
      attemptNo: 2,
      workerSessions: [asg2, asg1],
    });
    const mixedEntries: WorkerStreamEntry[] = [
      {
        id: "wse-r1",
        ticketId: "tkt-038ad32a",
        assignmentId: "asg-indep-1",
        seq: 1,
        role: "assistant",
        kind: "assistant_message",
        subject: "message",
        body: "第一轮独立会话输出",
        streaming: false,
        createdAt: WI152_STARTED_1 + 1000,
        updatedAt: WI152_STARTED_1 + 1000,
      },
      {
        id: "wse-r2",
        ticketId: "tkt-038ad32a",
        assignmentId: "asg-indep-2",
        seq: 2,
        role: "assistant",
        kind: "assistant_message",
        subject: "message",
        body: "第二轮全新会话输出",
        streaming: false,
        createdAt: WI152_STARTED_2 + 1000,
        updatedAt: WI152_STARTED_2 + 1000,
      },
    ];

    vi.spyOn(api, "getProjectDispatch").mockResolvedValue({
      thread: { projectId: "proj-resume", status: "working" } as never,
      messages: [],
      jobs: [job],
      skills: [],
    } as never);
    vi.spyOn(api, "getSchedulingTickets").mockResolvedValue({
      tickets: [],
      mergeQueue: [],
    });
    vi.spyOn(api, "listWorkItems").mockResolvedValue({ items: [] });
    vi.spyOn(api, "getDispatchWorkerLogs").mockImplementation(
      async (_pid, _jid, _limit, _raw, assignmentId) =>
        ({
          job,
          workers: [asg2, asg1],
          entries: assignmentId
            ? mixedEntries.filter((e) => e.assignmentId === assignmentId)
            : mixedEntries,
          messages: [],
          canSendMessage: true,
          sendMode: "live",
          cannotSendReason: null,
          liveActivity: null,
        }) as never,
    );

    render(
      <StudioContext.Provider value={makeStudioMock()}>
        <WorkerSessionRightDockPane
          tab={{
            id: "tab-indep",
            kind: "worker_session",
            singletonKey: "worker:tkt-038ad32a",
            payload: { projectId: "proj-resume", jobId: "tkt-038ad32a" },
            openedAt: WI152_NOW,
          }}
          payload={{ projectId: "proj-resume", jobId: "tkt-038ad32a" }}
          active
          wide={false}
          isMobileViewport={false}
          openPane={vi.fn()}
          updateTab={vi.fn()}
          closeTab={vi.fn()}
          closeDock={vi.fn()}
          toggleWide={vi.fn()}
        />
      </StudioContext.Provider>,
    );

    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });

    const cards = screen.getAllByTestId(/^drawer-session-card-/);
    expect(cards).toHaveLength(2);
    expect(cards[0]).toHaveAttribute("data-testid", "drawer-session-card-asg-indep-2");
    expect(cards[1]).toHaveAttribute("data-testid", "drawer-session-card-asg-indep-1");

    // Header keeps #2 for true multi-session retries
    expect(screen.getByTestId("drawer-focused-task-header").textContent).toContain("#2");
    // #1 is localized to 已中断 (no raw English interrupted)
    expect(cards[1]!.textContent ?? "").toContain("已中断");
    expect(cards[1]!.textContent ?? "").not.toMatch(/\binterrupted\b/i);

    // #2 bucket must NOT include #1 entries duplicated from unfiltered initial response
    const detail2 = screen.getByTestId("drawer-session-detail-asg-indep-2");
    expect(detail2).toHaveTextContent("第二轮全新会话输出");
    expect(detail2).not.toHaveTextContent("第一轮独立会话输出");
  });

  it("hides redundant round switcher in ProjectWorkerLiveSessionView breadcrumb for hot-resumed single session", async () => {
    const user = userEvent.setup();
    const asg1 = makeSession({
      assignmentId: "asg-cf7cc40b",
      attemptNo: 1,
      status: "interrupted",
      lastError: "Host restarted while running",
      startedAt: WI152_STARTED_1,
      endedAt: WI152_RESTARTED,
    });
    const asg2 = makeSession({
      assignmentId: "asg-ca382570",
      attemptNo: 2,
      status: "running",
      isActive: true,
      canSendMessage: true,
      sendMode: "live",
      startedAt: WI152_STARTED_2,
      endedAt: null,
    });
    const job = makeJob({ workerSessions: [asg2, asg1] });
    vi.spyOn(api, "getDispatchWorkerLogs").mockResolvedValue({
      job,
      workers: [asg2, asg1],
      entries: makeWi152Entries(),
      messages: [],
      canSendMessage: true,
      sendMode: "live",
      cannotSendReason: null,
      liveActivity: null,
    } as never);

    render(
      <StudioContext.Provider value={makeStudioMock()}>
        <ProjectWorkerLiveSessionView
          projectId="proj-resume"
          projectName="GameStudio"
          jobId="tkt-038ad32a"
          jobs={[job]}
        />
      </StudioContext.Provider>,
    );

    const workerSeg = await screen.findByTestId("worker-breadcrumb-worker");
    // Single logical session with no sibling jobs -> static span, NOT a round switcher button
    expect(workerSeg.tagName).toBe("SPAN");
    await user.click(workerSeg);
    expect(screen.queryByTestId("worker-breadcrumb-switcher-menu")).toBeNull();
  });
});

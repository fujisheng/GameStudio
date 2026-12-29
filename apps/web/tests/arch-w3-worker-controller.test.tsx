import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Project, User, WorkerStreamEntry } from "@gamestudio/protocol";
import { ProjectWorkerLiveSessionView } from "../src/components/ProjectWorkerLiveSessionView";
import { ProjectOverviewRightDockPane } from "../src/components/right-dock/ProjectOverviewRightDockPane";
import { WorkerSessionRightDockPane } from "../src/components/right-dock/WorkerSessionRightDockPane";
import { WorkerLiveChatPanel } from "../src/components/WorkerLiveChatPanel";
import { api, type WorkerJob } from "../src/lib/api";
import { StudioContext, type StudioContextValue } from "../src/lib/store";
import {
  resolveWorkerResumeCapability,
  WORKER_CHAT_SEND_INTERRUPT,
} from "../src/lib/use-worker-live-session";

const NOW = 1_765_500_000_000;

function makeProject(): Project {
  return {
    id: "proj-w3",
    slug: "w3-worker",
    name: "W3 Worker Demo",
    description: "Shared controller test",
    engineType: "web",
    priority: 100,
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
    createdAt: NOW,
  };
}

function makeJob(overrides?: Partial<WorkerJob>): WorkerJob {
  return {
    id: "tkt-resume-1",
    projectId: "proj-w3",
    dispatchMessageId: "cap-1",
    orcaDispatchId: "sess-1",
    taskTitle: "战斗手感调优",
    roleLabel: "程序",
    agentId: "opencode2",
    modelId: "gemini-4-neon",
    effectiveModelLabel: "Gemini 4 Neon",
    worktreeMode: "isolated_worktree",
    skillIds: [],
    specMd: "调整受击顿帧时长",
    dependsOnJobIds: [],
    attemptNo: 1,
    maxAutoHealRounds: 2,
    status: "done",
    ticketStatus: "merged",
    lastError: null,
    resultSummary: "首轮已合入主干",
    previewUrl: null,
    startedAt: NOW - 30_000,
    createdAt: NOW - 40_000,
    updatedAt: NOW - 5_000,
    finishedAt: NOW - 5_000,
    ...overrides,
  };
}

function makeEntries(ticketId = "tkt-resume-1"): WorkerStreamEntry[] {
  return [
    {
      id: "wse-1",
      ticketId,
      assignmentId: "asg-1",
      seq: 1,
      role: "assistant",
      kind: "assistant_message",
      subject: "message",
      body: "已完成第一轮调整并合入主干。",
      streaming: false,
      createdAt: NOW - 10_000,
      updatedAt: NOW - 10_000,
    },
  ];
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
    projectViewMode: "board",
    ...overrides,
  } as unknown as StudioContextValue;
}

describe("Arch W3-2: Shared Worker Controller & Grouped WorkerLiveChatPanel", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("1. resolveWorkerResumeCapability prioritizes server sendMode/canSendMessage with compatible fallback and no 8-status whitelist", () => {
    // Priority 1: Explicit server sendMode wins
    expect(
      resolveWorkerResumeCapability({
        jobStatus: "done",
        serverCanSendMessage: true,
        serverSendMode: "reopen_session",
      }),
    ).toEqual({
      canSendMessage: true,
      sendMode: "reopen_session",
      cannotSendReason: null,
    });
    expect(
      resolveWorkerResumeCapability({
        jobStatus: "running",
        serverCanSendMessage: false,
        serverSendMode: "readonly",
        serverCannotSendReason: "已锁定只读",
      }),
    ).toEqual({
      canSendMessage: false,
      sendMode: "readonly",
      cannotSendReason: "已锁定只读",
    });
    expect(
      resolveWorkerResumeCapability({
        jobStatus: "stopped",
        serverCanSendMessage: true,
        serverSendMode: "live",
      }),
    ).toEqual({
      canSendMessage: true,
      sendMode: "live",
      cannotSendReason: null,
    });

    // Priority 2: Server canSendMessage without sendMode derives compatibly
    expect(
      resolveWorkerResumeCapability({
        jobStatus: "done",
        ticketStatus: "merged",
        serverCanSendMessage: true,
      }),
    ).toEqual({
      canSendMessage: true,
      sendMode: "reopen_session",
      cannotSendReason: null,
    });
    expect(
      resolveWorkerResumeCapability({
        jobStatus: "running",
        serverCanSendMessage: true,
      }),
    ).toEqual({
      canSendMessage: true,
      sendMode: "live",
      cannotSendReason: null,
    });
    expect(
      resolveWorkerResumeCapability({
        jobStatus: "stopped",
        serverCanSendMessage: false,
        serverCannotSendReason: "任务已归档",
      }),
    ).toEqual({
      canSendMessage: false,
      sendMode: "readonly",
      cannotSendReason: "任务已归档",
    });

    // Priority 3: Pre-load fallback without 8-active-status whitelist
    for (const st of ["done", "completed", "merged", "stopped", "failed", "blocked", "merge_blocked"]) {
      const cap = resolveWorkerResumeCapability({ jobStatus: st });
      expect(cap.canSendMessage).toBe(true);
      expect(cap.sendMode).toBe("reopen_session");
    }
    for (const ro of ["merging", "ready_to_merge"]) {
      const cap = resolveWorkerResumeCapability({ jobStatus: ro });
      expect(cap.canSendMessage).toBe(false);
      expect(cap.sendMode).toBe("readonly");
    }
    expect(
      resolveWorkerResumeCapability({ jobStatus: "stopped", archivedAt: NOW }),
    ).toMatchObject({
      canSendMessage: false,
      sendMode: "readonly",
    });
    expect(
      resolveWorkerResumeCapability({ hasJob: false, loading: false }),
    ).toMatchObject({
      canSendMessage: false,
      sendMode: "readonly",
    });
  });

  it("2. eliminates interrupt(fromChat) drift across center view and right dock pane, and restarts WS + 3s poll after terminal wake", async () => {
    vi.useFakeTimers({
      toFake: ["setInterval", "clearInterval", "setTimeout", "clearTimeout", "Date"],
    });

    const doneJob = makeJob({ status: "done", ticketStatus: "merged" });
    const wokenJob = makeJob({
      status: "queued",
      ticketStatus: "queued",
      attemptNo: 2,
      finishedAt: null,
      updatedAt: NOW + 1000,
    });
    let currentJob = doneJob;
    let currentCanSend = true;
    let currentSendMode: "reopen_session" | "live" = "reopen_session";

    const subscribeSpy = vi.fn(() => () => undefined);
    const getLogsSpy = vi.spyOn(api, "getDispatchWorkerLogs").mockImplementation(async () => ({
      job: currentJob,
      workers: [],
      messages: [],
      entries: makeEntries(currentJob.id),
      liveActivity: null,
      canSendMessage: currentCanSend,
      cannotSendReason: null,
      ...(currentSendMode ? { sendMode: currentSendMode } : {}),
    }) as Awaited<ReturnType<typeof api.getDispatchWorkerLogs>>);

    const sendMsgSpy = vi.spyOn(api, "sendDispatchWorkerMessage").mockImplementation(async () => {
      currentJob = wokenJob;
      currentSendMode = "live";
      return {
        accepted: true,
        job: wokenJob,
        deliveryStatus: "queued",
        entry: {
          id: "wse-wake-1",
          ticketId: wokenJob.id,
          assignmentId: "asg-2",
          seq: 2,
          role: "user",
          kind: "user_prompt",
          subject: "human_reply",
          body: "再加一点微震",
          deliveryStatus: "queued",
          streaming: false,
          createdAt: NOW + 1000,
          updatedAt: NOW + 1000,
        },
      };
    });

    const studioMock = makeStudioMock({
      subscribeWorkerStream: subscribeSpy,
    });

    const { unmount } = render(
      <StudioContext.Provider value={studioMock}>
        <ProjectWorkerLiveSessionView
          projectId="proj-w3"
          projectName="W3 Worker Demo"
          jobId={doneJob.id}
          jobs={[doneJob]}
        />
      </StudioContext.Provider>,
    );

    await act(async () => {
      await vi.advanceTimersByTimeAsync(50);
    });

    const panel = screen.getByTestId("worker-live-chat-panel");
    expect(panel).toHaveAttribute("data-send-mode", "reopen_session");
    expect(screen.queryByTestId("worker-composer-reopen-hint")).toBeNull();
    expect(screen.getByTestId("drawer-steer-input")).toHaveAttribute(
      "placeholder",
      expect.stringContaining("自动唤醒"),
    );
    expect(subscribeSpy).toHaveBeenCalledTimes(1);

    // Terminal job before wake should NOT poll every 3s
    const callsBeforeWake = getLogsSpy.mock.calls.length;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3500);
    });
    expect(getLogsSpy.mock.calls.length).toBe(callsBeforeWake);

    const { fireEvent } = await import("@testing-library/react");
    await act(async () => {
      fireEvent.change(screen.getByTestId("drawer-steer-input"), {
        target: { value: "再加一点微震" },
      });
    });
    await act(async () => {
      fireEvent.click(screen.getByTestId("drawer-steer-send"));
      await vi.advanceTimersByTimeAsync(50);
    });

    // Exact 4-arg call with canonical WORKER_CHAT_SEND_INTERRUPT (true)
    expect(sendMsgSpy).toHaveBeenCalledWith(
      "proj-w3",
      doneJob.id,
      "再加一点微震",
      WORKER_CHAT_SEND_INTERRUPT,
    );
    expect(WORKER_CHAT_SEND_INTERRUPT).toBe(true);
    // WS re-subscribed seamlessly after wake
    expect(subscribeSpy.mock.calls.length).toBeGreaterThanOrEqual(2);

    // 3s safety poll restarted automatically after wake without flashing loading spinner
    const callsAfterWake = getLogsSpy.mock.calls.length;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3100);
    });
    expect(getLogsSpy.mock.calls.length).toBeGreaterThan(callsAfterWake);
    expect(screen.queryByText(/同步 Worker 实时会话流中/)).toBeNull();
    unmount();

    // Now verify WorkerSessionRightDockPane uses the exact same interrupt=true (eliminated false drift)
    currentJob = makeJob({ status: "stopped", ticketStatus: "stopped" });
    currentSendMode = "reopen_session";
    sendMsgSpy.mockClear();
    vi.spyOn(api, "getProjectDispatch").mockResolvedValue({
      thread: {
        projectId: "proj-w3",
        orcaEnvironment: "local",
        orcaRepoId: null,
        orcaRepoPath: null,
        orcaRunId: null,
        dispatcherAgent: "opencode2",
        dispatcherModel: "",
        effectiveDispatcherAgent: "opencode2",
        effectiveDispatcherModel: null,
        effectiveDispatcherModelLabel: "默认模型",
        status: "idle",
        activeGoal: "",
        latestDigest: "",
        lastError: null,
        createdAt: NOW,
        updatedAt: NOW,
      },
      messages: [],
      jobs: [currentJob],
      skills: [],
    });
    vi.spyOn(api, "getSchedulingTickets").mockResolvedValue({
      tickets: [],
      mergeQueue: [],
    });
    vi.spyOn(api, "listWorkItems").mockResolvedValue({ items: [] });

    render(
      <StudioContext.Provider value={studioMock}>
        <WorkerSessionRightDockPane
          tab={{
            id: "tab-ws",
            kind: "worker_session",
            singletonKey: "ws:1",
            payload: { projectId: "proj-w3", jobId: currentJob.id },
            openedAt: NOW,
          }}
          payload={{ projectId: "proj-w3", jobId: currentJob.id }}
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

    const dockPanel = screen.getByTestId("worker-live-chat-panel");
    expect(dockPanel).toHaveAttribute("data-send-mode", "reopen_session");

    await act(async () => {
      fireEvent.change(screen.getByTestId("drawer-steer-input"), {
        target: { value: "从辅助面板唤醒" },
      });
    });
    await act(async () => {
      fireEvent.click(screen.getByTestId("drawer-steer-send"));
      await vi.advanceTimersByTimeAsync(50);
    });
    expect(sendMsgSpy).toHaveBeenCalledWith(
      "proj-w3",
      currentJob.id,
      "从辅助面板唤醒",
      true,
    );
  });

  it("3. locks composer as readonly when server reports canSendMessage=false / sendMode=readonly", async () => {
    const user = userEvent.setup();
    const mergingJob = makeJob({
      status: "running",
      ticketStatus: "merging",
      finishedAt: null,
    });
    vi.spyOn(api, "getDispatchWorkerLogs").mockResolvedValue({
      job: mergingJob,
      workers: [],
      messages: [],
      entries: makeEntries(mergingJob.id),
      liveActivity: null,
      canSendMessage: false,
      cannotSendReason: "该 Worker 正在合入主干，合并完成后可继续发送消息迭代",
      sendMode: "readonly",
    } as Awaited<ReturnType<typeof api.getDispatchWorkerLogs>>);

    render(
      <StudioContext.Provider value={makeStudioMock()}>
        <ProjectWorkerLiveSessionView
          projectId="proj-w3"
          projectName="W3 Worker Demo"
          jobId={mergingJob.id}
          jobs={[mergingJob]}
        />
      </StudioContext.Provider>,
    );

    const panel = await screen.findByTestId("worker-live-chat-panel");
    await waitFor(() => {
      expect(panel).toHaveAttribute("data-send-mode", "readonly");
    });
    expect(screen.getByTestId("drawer-steer-input")).toBeDisabled();
    expect(screen.getByTestId("worker-composer-readonly-hint")).toHaveTextContent(
      "该 Worker 正在合入主干",
    );
    expect(user).toBeDefined();
  });

  it("4. ProjectOverviewRightDockPane inline expansion honors server canSendMessage/sendMode and sends with interrupt=true", async () => {
    const user = userEvent.setup();
    const doneJob = makeJob({ status: "done", ticketStatus: "merged" });
    vi.spyOn(api, "getProjectDispatch").mockResolvedValue({
      thread: {
        projectId: "proj-w3",
        orcaEnvironment: "local",
        orcaRepoId: null,
        orcaRepoPath: null,
        orcaRunId: null,
        dispatcherAgent: "opencode2",
        dispatcherModel: "",
        effectiveDispatcherAgent: "opencode2",
        effectiveDispatcherModel: null,
        effectiveDispatcherModelLabel: "默认模型",
        status: "idle",
        activeGoal: "",
        latestDigest: "",
        lastError: null,
        createdAt: NOW,
        updatedAt: NOW,
      },
      messages: [],
      jobs: [doneJob],
      skills: [],
    });
    vi.spyOn(api, "getSchedulingTickets").mockResolvedValue({
      tickets: [],
      mergeQueue: [],
    });
    vi.spyOn(api, "getDispatchWorkerLogs").mockResolvedValue({
      job: doneJob,
      workers: [],
      messages: [],
      entries: makeEntries(doneJob.id),
      liveActivity: null,
      canSendMessage: true,
      cannotSendReason: null,
      sendMode: "reopen_session",
    } as Awaited<ReturnType<typeof api.getDispatchWorkerLogs>>);
    const sendSpy = vi.spyOn(api, "sendDispatchWorkerMessage").mockResolvedValue({
      accepted: true,
      job: makeJob({ status: "queued", ticketStatus: "queued" }),
      deliveryStatus: "queued",
      entry: {
        id: "wse-ov-1",
        ticketId: doneJob.id,
        assignmentId: "asg-2",
        seq: 2,
        role: "user",
        kind: "user_prompt",
        subject: "human_reply",
        body: "概览卡片唤醒",
        deliveryStatus: "queued",
        streaming: false,
        createdAt: NOW + 1000,
        updatedAt: NOW + 1000,
      },
    });

    render(
      <StudioContext.Provider value={makeStudioMock()}>
        <ProjectOverviewRightDockPane
          tab={{
            id: "tab-ov",
            kind: "project_overview",
            singletonKey: "ov:1",
            payload: { projectId: "proj-w3" },
            openedAt: NOW,
          }}
          payload={{ projectId: "proj-w3" }}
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

    const card = await screen.findByTestId(`drawer-worker-card-${doneJob.id}`);
    await user.click(within(card).getByTestId(`drawer-worker-more-${doneJob.id}`));
    await user.click(await screen.findByRole("menuitem", { name: "展开内联日志" }));

    const detail = await within(card).findByTestId(`drawer-worker-detail-${doneJob.id}`);
    const panel = within(detail).getByTestId("worker-live-chat-panel");
    await waitFor(() => {
      expect(panel).toHaveAttribute("data-send-mode", "reopen_session");
    });

    await user.type(within(detail).getByTestId("drawer-steer-input"), "概览卡片唤醒");
    await user.click(within(detail).getByTestId("drawer-steer-send"));
    await waitFor(() => {
      expect(sendSpy).toHaveBeenCalledWith(
        "proj-w3",
        doneJob.id,
        "概览卡片唤醒",
        true,
      );
    });
  });

  it("5. WorkerLiveChatPanel renders equivalently with grouped { session, composer, slots, ui } props and legacy flat props", () => {
    const entries = makeEntries("tkt-props");
    const groupedProps = {
      session: {
        projectId: "proj-w3",
        taskTitle: "分组属性测试",
        roleLabel: "程序",
        jobStatus: "done",
        entries,
        rawLogs: [],
        loading: false,
        liveActivity: null,
      },
      composer: {
        canSendMessage: true,
        cannotSendReason: null,
        sendMode: "reopen_session" as const,
        showComposer: true,
        draftText: "",
        onDraftChange: vi.fn(),
        sending: false,
        onSend: vi.fn(),
      },
      slots: {
        fallbackEmptySummary: null,
      },
      ui: {
        variant: "canvas" as const,
        hideHeaderContext: true,
      },
    };

    const { rerender } = render(<WorkerLiveChatPanel {...groupedProps} />);
    const panel = screen.getByTestId("worker-live-chat-panel");
    expect(panel).toHaveAttribute("data-panel-variant", "canvas");
    expect(panel).toHaveAttribute("data-send-mode", "reopen_session");
    expect(panel).toHaveTextContent("已完成第一轮调整并合入主干。");
    expect(screen.queryByTestId("worker-composer-reopen-hint")).toBeNull();
    expect(screen.getByTestId("drawer-steer-input")).toHaveAttribute(
      "placeholder",
      expect.stringContaining("自动唤醒"),
    );

    rerender(
      <WorkerLiveChatPanel
        projectId="proj-w3"
        taskTitle="分组属性测试"
        roleLabel="程序"
        jobStatus="done"
        entries={entries}
        rawLogs={[]}
        loading={false}
        liveActivity={null}
        canSendMessage={true}
        cannotSendReason={null}
        showComposer={true}
        draftText=""
        onDraftChange={vi.fn()}
        sending={false}
        onSend={vi.fn()}
        variant="canvas"
        hideHeaderContext
      />,
    );
    const legacyPanel = screen.getByTestId("worker-live-chat-panel");
    expect(legacyPanel).toHaveAttribute("data-panel-variant", "canvas");
    expect(legacyPanel).toHaveAttribute("data-send-mode", "reopen_session");
    expect(legacyPanel).toHaveTextContent("已完成第一轮调整并合入主干。");
  });
});

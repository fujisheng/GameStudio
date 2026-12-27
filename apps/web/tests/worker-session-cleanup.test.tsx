import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Project, User, WorkerStreamEntry } from "@gamestudio/protocol";
import { WorkerLiveChatPanel } from "../src/components/WorkerLiveChatPanel";
import { ProjectWorkerLiveSessionView } from "../src/components/ProjectWorkerLiveSessionView";
import { api, type WorkerJob } from "../src/lib/api";
import { StudioProvider } from "../src/lib/store";

class MockWebSocket {
  readyState = 1;
  onopen: ((ev: Event) => void) | null = null;
  onmessage: ((ev: MessageEvent) => void) | null = null;
  onerror: ((ev: Event) => void) | null = null;
  onclose: ((ev: CloseEvent) => void) | null = null;

  constructor(public readonly url: string) {
    queueMicrotask(() => {
      this.onopen?.(new Event("open"));
    });
  }

  send(): void {}
  close(): void {
    this.readyState = 3;
  }
}

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function makeRichEntries(ticketId = "tkt-b0d0a8b0"): WorkerStreamEntry[] {
  const now = 1_765_500_000_000;
  return [
    {
      id: "wse-origin-1",
      ticketId,
      assignmentId: "asg-1",
      seq: 1,
      role: "user",
      kind: "user_prompt",
      subject: "origin",
      body: "清理顶部信息条并移除冗余按钮。",
      deliveryStatus: "delivered",
      streaming: false,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: "wse-plan-1",
      ticketId,
      assignmentId: "asg-1",
      seq: 2,
      role: "assistant",
      kind: "progress_report",
      subject: "plan",
      body: "- [x] 核对组件\n- [ ] 完成精简",
      streaming: false,
      createdAt: now + 500,
      updatedAt: now + 500,
    },
    {
      id: "wse-think-1",
      ticketId,
      assignmentId: "asg-1",
      seq: 3,
      role: "assistant",
      kind: "thinking",
      subject: "thought",
      body: "先定位顶部栏和发送区。",
      streaming: false,
      createdAt: now + 1000,
      updatedAt: now + 1200,
    },
    {
      id: "wse-tool-ok",
      ticketId,
      assignmentId: "asg-1",
      seq: 4,
      role: "assistant",
      kind: "tool_call",
      subject: "tool_call_update",
      body: "[tool_call_update:completed] read_file WorkerLiveChatPanel.tsx",
      toolCallId: "tc-ok",
      toolTitle: "read_file",
      toolKind: "read",
      toolStatus: "completed",
      toolInputSummary: "apps/web/src/components/WorkerLiveChatPanel.tsx",
      toolDurationMs: 120,
      toolOutputPreview: "Read lines 1-100",
      streaming: false,
      createdAt: now + 1500,
      updatedAt: now + 1620,
    },
    {
      id: "wse-tool-fail",
      ticketId,
      assignmentId: "asg-1",
      seq: 5,
      role: "assistant",
      kind: "tool_call",
      subject: "tool_call_update",
      body: "[tool_call_update:failed] run_command npm test",
      toolCallId: "tc-fail",
      toolTitle: "run_command",
      toolKind: "execute",
      toolStatus: "failed",
      toolInputSummary: "npm test",
      toolDurationMs: 420,
      toolOutputPreview: "1 failed",
      streaming: false,
      createdAt: now + 2000,
      updatedAt: now + 2420,
    },
    {
      id: "wse-msg-1",
      ticketId,
      assignmentId: "asg-1",
      seq: 6,
      role: "assistant",
      kind: "assistant_message",
      subject: "message",
      body: "主对话正文保持纯净流畅。",
      streaming: false,
      createdAt: now + 3000,
      updatedAt: now + 3000,
    },
  ];
}

function installStudioProviderFetchMock(project: Project) {
  const now = 1_765_500_000_000;
  const user: User = {
    id: "user-producer",
    username: "producer",
    displayName: "制作人",
    role: "producer",
    isActive: true,
    mustChangePassword: false,
    allProjects: true,
    permissions: [
      "view",
      "discuss",
      "task_manage",
      "review_approve",
      "capability_manage",
      "project_manage",
      "governance_manage",
      "user_manage",
    ],
    projectAccess: [],
    createdAt: now,
  };

  vi.stubGlobal("WebSocket", MockWebSocket);
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const rawUrl = typeof input === "string" ? input : input.toString();
    const url = new URL(rawUrl, "http://127.0.0.1:3900");
    const pathname = url.pathname;

    if (pathname === "/api/auth/me") {
      return jsonResponse({ user, producerMemberId: "member-producer" });
    }
    if (pathname === "/api/projects") {
      return jsonResponse({ projects: [project] });
    }
    if (pathname === "/api/dispatch/overview") {
      return jsonResponse({
        projects: [],
        pendingDecisions: [],
        pendingEvolutionCount: 0,
        pendingEvolutions: [],
      });
    }
    if (pathname === "/api/studio/settings") {
      return jsonResponse({
        settings: {
          dispatcherAgent: "opencode2",
          dispatcherModel: "",
          workerAgent: "opencode2",
          workerModel: "",
          trustLevel: "key_decisions",
          maxAutoHealRounds: 2,
          fastPathEnabled: true,
          tierT1Model: "",
          tierT2Model: "",
          tierT3Model: "",
          dailyBudgetUsd: 0,
          workerStallTimeoutSec: 900,
          evolutionMode: "approval_required",
          maxConcurrentWorkers: 3,
          mergeAutoL0: true,
          mergeStrategy: "no_ff",
          updatedAt: now,
        },
      });
    }
    if (pathname === "/api/runtime/status") {
      return jsonResponse({
        status: {
          available: true,
          appRunning: true,
          reachable: true,
          driverName: "acp",
          runtimeId: "acp",
          appVersion: "1.0.0",
          hosts: [],
          agents: [],
          providers: [],
        },
      });
    }
    if (pathname === "/api/runtime/usage") {
      return jsonResponse({ usage: null });
    }
    return jsonResponse({});
  });
}

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("Sub-worker session top bar relocation and redundant controls removal (TDD)", () => {
  it("removes top meta strip and redundant controls in canvas mode, placing session metadata cleanly in bottom-left composer footer", async () => {
    const user = userEvent.setup();
    const onClearRoundFilter = vi.fn();
    const onSend = vi.fn();

    const { rerender } = render(
      <WorkerLiveChatPanel
        projectId="proj-gs"
        variant="canvas"
        hideHeaderContext
        taskTitle="打包最新 Android 版本"
        roleLabel="Frontend Interaction Engineer"
        jobStatus="running"
        runtimeMetaLabel="antigravity · gemini-4-hydrogen"
        elapsedLabel="11m 55s"
        selectedRoundLabel="#1 antigravity"
        onClearRoundFilter={onClearRoundFilter}
        entries={makeRichEntries()}
        rawLogs={[]}
        loading={false}
        liveActivity={null}
        canSendMessage={true}
        cannotSendReason={null}
        showComposer={true}
        draftText="请按规范继续"
        onDraftChange={vi.fn()}
        sending={false}
        onSend={onSend}
      />,
    );

    // 1. Top strip and redundant toolbar controls are completely absent
    expect(screen.queryByTestId("worker-canvas-meta-strip")).toBeNull();
    expect(screen.queryByTestId("drawer-raw-logs-toggle")).toBeNull();
    expect(screen.queryByText("原始日志")).toBeNull();
    expect(screen.queryByRole("button", { name: "刷新" })).toBeNull();
    expect(screen.queryByTestId("worker-toggle-all-process")).toBeNull();
    expect(screen.queryByText(/展开全部|折叠过程/)).toBeNull();
    expect(screen.queryByTestId("drawer-steer-interrupt-toggle")).toBeNull();
    expect(screen.queryByText(/立即插话发送|本轮后跟进/)).toBeNull();

    // 2. Relocated quiet session statistics live in top status strip; round filter stays in composer
    const statusStrip = screen.getByTestId("worker-session-status-strip");
    expect(statusStrip.className).toContain("gs-hairline-b");
    expect(statusStrip.innerHTML).toContain("tabular-nums");
    expect(statusStrip).toHaveTextContent("antigravity · gemini-4-hydrogen");
    expect(statusStrip).toHaveTextContent("已用 11m 55s");
    expect(statusStrip).toHaveTextContent("2 步工具");
    expect(statusStrip).toHaveTextContent("进度 1/2");
    const failedSpan = within(statusStrip).getByText("1 项失败");
    expect(failedSpan.className).not.toContain("gs-status-text-danger");
    expect(failedSpan.className).toContain("gs-text-muted");

    const stream = screen.getByTestId("worker-chat-stream");
    expect(
      Boolean(
        statusStrip.compareDocumentPosition(stream) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ),
    ).toBe(true);

    // Round filter chip stays clickable inside bottom-left composer hint
    const composerShell = screen.getByTestId("worker-chat-composer-shell");
    const metaFooter = within(composerShell).getByTestId(
      "worker-session-meta-footer",
    );
    const clearRoundBtn = within(metaFooter).getByRole("button", {
      name: /仅看 #1 antigravity/,
    });
    expect(clearRoundBtn.className).not.toContain("gs-badge");
    await user.click(clearRoundBtn);
    expect(onClearRoundFilter).toHaveBeenCalledTimes(1);

    // 3. Without round filter chip, composer contains ONLY ONE send button
    rerender(
      <WorkerLiveChatPanel
        projectId="proj-gs"
        variant="canvas"
        hideHeaderContext
        taskTitle="打包最新 Android 版本"
        roleLabel="Frontend Interaction Engineer"
        jobStatus="running"
        runtimeMetaLabel="antigravity · gemini-4-hydrogen"
        elapsedLabel="11m 55s"
        selectedRoundLabel={null}
        entries={makeRichEntries()}
        rawLogs={[]}
        loading={false}
        liveActivity={null}
        canSendMessage={true}
        cannotSendReason={null}
        showComposer={true}
        draftText="请按规范继续"
        onDraftChange={vi.fn()}
        sending={false}
        onSend={onSend}
      />,
    );

    const updatedShell = screen.getByTestId("worker-chat-composer-shell");
    const buttons = within(updatedShell).getAllByRole("button");
    expect(buttons).toHaveLength(2);
    expect(
      within(updatedShell).getByTestId("worker-attach-trigger-btn"),
    ).toBeInTheDocument();
    const sendBtn = within(updatedShell).getByTestId("drawer-steer-send");
    expect(sendBtn).toBeInTheDocument();
    await user.click(sendBtn);
    expect(onSend).toHaveBeenCalledTimes(1);
  });

  it("renders bottom-left metadata footer quietly after the stream when showComposer=false", () => {
    render(
      <WorkerLiveChatPanel
        projectId="proj-gs"
        variant="canvas"
        hideHeaderContext
        taskTitle="只读会话"
        roleLabel="Frontend Interaction Engineer"
        jobStatus="completed"
        runtimeMetaLabel="antigravity · gemini-4-hydrogen"
        elapsedLabel="3m 20s"
        entries={makeRichEntries()}
        rawLogs={[]}
        loading={false}
        liveActivity={null}
        canSendMessage={false}
        cannotSendReason={null}
        showComposer={false}
        draftText=""
        onDraftChange={vi.fn()}
        sending={false}
        onSend={vi.fn()}
      />,
    );

    expect(screen.queryByTestId("worker-canvas-meta-strip")).toBeNull();
    expect(screen.queryByTestId("worker-chat-composer")).toBeNull();

    const stream = screen.getByTestId("worker-chat-stream");
    const statusStrip = screen.getByTestId("worker-session-status-strip");
    expect(
      Boolean(
        statusStrip.compareDocumentPosition(stream) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ),
    ).toBe(true);
    expect(statusStrip).toHaveTextContent("antigravity · gemini-4-hydrogen");
    expect(statusStrip).toHaveTextContent("已用 3m 20s");
    expect(statusStrip).toHaveTextContent("2 步工具");
    expect(statusStrip).toHaveTextContent("1 项失败");
  });

  it("renders both bottom-left metadata and read-only reason cleanly inside composer when canSendMessage=false", () => {
    render(
      <WorkerLiveChatPanel
        projectId="proj-gs"
        variant="canvas"
        hideHeaderContext
        taskTitle="已结束会话"
        roleLabel="Frontend Interaction Engineer"
        jobStatus="completed"
        runtimeMetaLabel="antigravity · gemini-4-hydrogen"
        elapsedLabel="5m 10s"
        entries={makeRichEntries()}
        rawLogs={[]}
        loading={false}
        liveActivity={null}
        canSendMessage={false}
        cannotSendReason="该 Worker 会话已结束，当前为只读回看"
        showComposer={true}
        draftText=""
        onDraftChange={vi.fn()}
        sending={false}
        onSend={vi.fn()}
      />,
    );

    const shell = screen.getByTestId("worker-chat-composer-shell");
    expect(within(shell).getByTestId("drawer-steer-input")).toBeDisabled();
    expect(within(shell).getByTestId("drawer-steer-send")).toBeDisabled();
    const statusStrip = screen.getByTestId("worker-session-status-strip");
    expect(statusStrip).toHaveTextContent("antigravity · gemini-4-hydrogen");
    expect(shell).toHaveTextContent("该 Worker 会话已结束，当前为只读回看");
  });

  it("keeps drawer header navigation actions while removing raw-log, refresh, and interrupt controls in drawer variant", () => {
    render(
      <WorkerLiveChatPanel
        projectId="proj-gs"
        variant="drawer"
        compact
        hideHeaderContext
        taskTitle="抽屉态验证"
        roleLabel="Frontend Interaction Engineer"
        jobStatus="running"
        entries={makeRichEntries()}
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
        onExpandFocused={vi.fn()}
        onOpenInCanvas={vi.fn()}
      />,
    );

    const panel = screen.getByTestId("worker-live-chat-panel");
    expect(panel).toHaveTextContent("Worker 实时输出");
    expect(
      within(panel).getByTestId("worker-chat-expand-focused"),
    ).toBeInTheDocument();
    expect(
      within(panel).getByTestId("worker-chat-open-canvas"),
    ).toBeInTheDocument();
    expect(within(panel).queryByTestId("drawer-raw-logs-toggle")).toBeNull();
    expect(within(panel).queryByText("原始日志")).toBeNull();
    expect(within(panel).queryByRole("button", { name: "刷新" })).toBeNull();
    expect(
      within(panel).queryByTestId("drawer-steer-interrupt-toggle"),
    ).toBeNull();
    expect(within(panel).getByTestId("drawer-steer-send")).toBeInTheDocument();
  });

  it("submits messages via ProjectWorkerLiveSessionView with interrupt=true and fetches logs with includeRaw=false", async () => {
    const user = userEvent.setup();
    const now = 1_765_500_000_000;
    const project: Project = {
      id: "proj-gs",
      slug: "gamestudio",
      name: "GameStudio",
      description: "AI 工作台",
      engineType: "web",
      priority: 100,
      status: "active",
      defaultWorkspaceMode: "git_worktree",
      baseBranch: "main",
      gitRemote: "origin",
      artifactRetentionDays: 30,
      settings: {},
      createdAt: now,
      updatedAt: now,
    };
    const job: WorkerJob = {
      id: "tkt-b0d0a8b0",
      projectId: "proj-gs",
      dispatchMessageId: "msg-1",
      orcaDispatchId: null,
      taskTitle: "子 Worker 会话清理",
      roleLabel: "Frontend Interaction Engineer",
      agentId: "antigravity",
      modelId: "gemini-4-hydrogen",
      effectiveModelLabel: "gemini-4-hydrogen",
      worktreeMode: "git_worktree",
      skillIds: [],
      specMd: "清理顶部信息条",
      dependsOnJobIds: [],
      attemptNo: 1,
      maxAutoHealRounds: 2,
      status: "running",
      lastError: null,
      resultSummary: null,
      previewUrl: null,
      startedAt: now - 55_000,
      createdAt: now - 60_000,
      updatedAt: now,
      finishedAt: null,
    };

    installStudioProviderFetchMock(project);

    const getLogsSpy = vi
      .spyOn(api, "getDispatchWorkerLogs")
      .mockResolvedValue({
        job,
        workers: [],
        messages: [],
        entries: makeRichEntries("tkt-b0d0a8b0"),
        liveActivity: null,
        canSendMessage: true,
        cannotSendReason: null,
      });

    const sendMsgSpy = vi
      .spyOn(api, "sendDispatchWorkerMessage")
      .mockResolvedValue({
        accepted: true,
        job,
        deliveryStatus: "delivered",
        entry: {
          id: "wse-sent-1",
          ticketId: "tkt-b0d0a8b0",
          assignmentId: "asg-1",
          seq: 99,
          role: "user",
          kind: "user_prompt",
          subject: "human_reply",
          body: "请保留纯净发送入口",
          deliveryStatus: "delivered",
          streaming: false,
          createdAt: now + 4000,
          updatedAt: now + 4000,
        },
      });

    render(
      <StudioProvider>
        <ProjectWorkerLiveSessionView
          projectId="proj-gs"
          projectName="GameStudio"
          jobId="tkt-b0d0a8b0"
          jobs={[job]}
        />
      </StudioProvider>,
    );

    await waitFor(() => {
      expect(getLogsSpy).toHaveBeenCalled();
    });
    expect(getLogsSpy.mock.calls[0]?.[3]).toBe(false);

    const canvas = await screen.findByTestId("worker-live-session-canvas");
    expect(within(canvas).queryByTestId("worker-canvas-meta-strip")).toBeNull();
    expect(within(canvas).queryByTestId("drawer-raw-logs-toggle")).toBeNull();
    expect(within(canvas).queryByRole("button", { name: "刷新" })).toBeNull();
    expect(within(canvas).queryByTestId("worker-toggle-all-process")).toBeNull();
    expect(
      within(canvas).queryByTestId("drawer-steer-interrupt-toggle"),
    ).toBeNull();

    const statusStrip = await within(canvas).findByTestId(
      "worker-session-status-strip",
    );
    expect(statusStrip).toHaveTextContent("antigravity · gemini-4-hydrogen");

    const composerShell = within(canvas).getByTestId(
      "worker-chat-composer-shell",
    );
    await user.type(
      within(composerShell).getByTestId("drawer-steer-input"),
      "请保留纯净发送入口",
    );
    await user.click(within(composerShell).getByTestId("drawer-steer-send"));

    await waitFor(() => {
      expect(sendMsgSpy).toHaveBeenCalledWith(
        "proj-gs",
        "tkt-b0d0a8b0",
        "请保留纯净发送入口",
        true,
      );
    });
  });

  it("settles lingering running final report tool call without spinner when jobStatus is terminal", () => {
    const now = 1_765_500_000_000;
    const staleFinishedEntries: WorkerStreamEntry[] = [
      {
        id: "wse-read-1",
        ticketId: "tkt-done",
        assignmentId: "asg-1",
        seq: 1,
        role: "assistant",
        kind: "tool_call",
        subject: "tool_call_update",
        body: "[tool_call_update:completed] read_file build.gradle",
        toolCallId: "tc-1",
        toolTitle: "read_file",
        toolKind: "read",
        toolStatus: "completed",
        toolInputSummary: "build.gradle",
        toolDurationMs: 120,
        streaming: false,
        createdAt: now,
        updatedAt: now + 120,
      },
      {
        id: "wse-report-stale",
        ticketId: "tkt-done",
        assignmentId: "asg-1",
        seq: 2,
        role: "assistant",
        kind: "tool_call",
        subject: "tool_call",
        body: "[tool_call:running] mcp_gs-worker_worker_report",
        toolCallId: "tc-report-stale",
        toolTitle: "mcp_gs-worker_worker_report",
        toolKind: "other",
        toolStatus: "running",
        toolInputSummary: "已完成最新 Android IL2CPP ARM64 安装包构建",
        streaming: true,
        createdAt: now + 500,
        updatedAt: now + 500,
      },
      {
        id: "wse-msg-final",
        ticketId: "tkt-done",
        assignmentId: "asg-1",
        seq: 3,
        role: "assistant",
        kind: "assistant_message",
        subject: "message",
        body: "已完成构建并通知制作人。",
        streaming: true,
        createdAt: now + 800,
        updatedAt: now + 800,
      },
    ];

    const { rerender } = render(
      <WorkerLiveChatPanel
        projectId="proj-gs"
        variant="canvas"
        hideHeaderContext
        taskTitle="打包完成任务"
        roleLabel="开发"
        jobStatus="done"
        entries={staleFinishedEntries}
        rawLogs={[]}
        loading={false}
        liveActivity={null}
        canSendMessage={false}
        cannotSendReason="任务已结束"
        showComposer={true}
        draftText=""
        onDraftChange={vi.fn()}
        sending={false}
        onSend={vi.fn()}
      />,
    );

    const panel = screen.getByTestId("worker-live-chat-panel");
    expect(panel.querySelector('[data-studio-icon="loader"]')).toBeNull();
    expect(within(panel).queryByText("运行中")).toBeNull();
    expect(within(panel).queryByText("实时输出中")).toBeNull();
    expect(panel).toHaveTextContent("已完成 2 步过程");

    rerender(
      <WorkerLiveChatPanel
        projectId="proj-gs"
        variant="canvas"
        hideHeaderContext
        taskTitle="已停止任务"
        roleLabel="开发"
        jobStatus="stopped"
        entries={staleFinishedEntries}
        rawLogs={[]}
        loading={false}
        liveActivity={null}
        canSendMessage={false}
        cannotSendReason="任务已停止"
        showComposer={true}
        draftText=""
        onDraftChange={vi.fn()}
        sending={false}
        onSend={vi.fn()}
      />,
    );

    expect(panel.querySelector('[data-studio-icon="loader"]')).toBeNull();
    expect(within(panel).queryByText("运行中")).toBeNull();
  });

  it("renders failed tool calls and failure counts quietly without red danger styling while preserving jobErrorBanner and blocked/failed progress reports", async () => {
    const user = userEvent.setup();
    const now = 1_765_500_000_000;
    const entriesWith4ToolFailures: WorkerStreamEntry[] = [
      {
        id: "wse-read-pre",
        ticketId: "tkt-quiet",
        assignmentId: "asg-1",
        seq: 1,
        role: "assistant",
        kind: "tool_call",
        subject: "tool_call_update",
        body: "[tool_call_update:completed] read_file package.json",
        toolCallId: "tc-pre-1",
        toolTitle: "read_file",
        toolKind: "read",
        toolStatus: "completed",
        toolInputSummary: "package.json",
        toolDurationMs: 25,
        streaming: false,
        createdAt: now,
        updatedAt: now + 25,
      },
      ...Array.from({ length: 4 }, (_, idx) => ({
        id: `wse-fail-${idx + 1}`,
        ticketId: "tkt-quiet",
        assignmentId: "asg-1",
        seq: idx + 2,
        role: "assistant" as const,
        kind: "tool_call" as const,
        subject: "tool_call_update",
        body: `[tool_call_update:failed] mcp_gs-worker_worker_report 第${idx + 1}次`,
        toolCallId: `tc-fail-${idx + 1}`,
        toolTitle: "mcp_gs-worker_worker_report",
        toolKind: "other",
        toolStatus: "failed" as const,
        toolInputSummary: `汇报尝试 ${idx + 1}`,
        toolDurationMs: 42,
        toolOutputPreview: "validation failed",
        streaming: false,
        createdAt: now + (idx + 1) * 100,
        updatedAt: now + (idx + 1) * 100 + 42,
      })),
      {
        id: "wse-report-blocked",
        ticketId: "tkt-quiet",
        assignmentId: "asg-1",
        seq: 6,
        role: "assistant",
        kind: "progress_report",
        subject: "failed",
        body: "工单最终状态为 failed（保留作业级告警）。",
        streaming: false,
        createdAt: now + 600,
        updatedAt: now + 600,
      },
    ];

    render(
      <WorkerLiveChatPanel
        projectId="proj-gs"
        variant="canvas"
        hideHeaderContext
        taskTitle="工具去红验证"
        roleLabel="开发"
        jobStatus="failed"
        jobErrorBanner="Worker 执行异常终止"
        entries={entriesWith4ToolFailures}
        rawLogs={[]}
        loading={false}
        liveActivity={null}
        canSendMessage={false}
        cannotSendReason="任务已失败"
        showComposer={true}
        draftText=""
        onDraftChange={vi.fn()}
        sending={false}
        onSend={vi.fn()}
      />,
    );

    const panel = screen.getByTestId("worker-live-chat-panel");
    const processRun = within(panel).getByTestId(
      "worker-process-run-pr-wse-read-pre",
    );
    const processToggle = within(processRun).getByTestId(
      "worker-process-toggle-pr-wse-read-pre",
    );
    expect(processToggle.querySelector(".gs-icon-tone-danger")).toBeNull();
    expect(processToggle.querySelector('[data-studio-icon="alert-triangle"]')).toBeNull();

    const earlierFailuresBtn = within(processRun).getByText(/还有 2 项较早失败/);
    expect(earlierFailuresBtn.className).not.toContain("gs-status-text-danger");

    for (const tcId of ["tc-fail-3", "tc-fail-4"]) {
      const row = within(processRun).getByTestId(`worker-tool-call-${tcId}`);
      expect(row.className).not.toContain("--gs-danger");
      expect(row.className).not.toContain("gs-danger-soft");
      expect(row.querySelector(".gs-status-text-danger")).toBeNull();
      expect(row.querySelector(".gs-icon-tone-danger")).toBeNull();
    }

    const statusStrip = within(panel).getByTestId("worker-session-status-strip");
    const footerFail = within(statusStrip).getByText("4 项失败");
    expect(footerFail.className).not.toContain("gs-status-text-danger");

    // Expand process run and verify expanded failed rows also have zero danger styling
    await user.click(processToggle);
    for (const tcId of ["tc-fail-1", "tc-fail-2", "tc-fail-3", "tc-fail-4"]) {
      const row = within(processRun).getByTestId(`worker-tool-call-${tcId}`);
      expect(row.className).not.toContain("--gs-danger");
      expect(row.className).not.toContain("gs-danger-soft");
      expect(row.querySelector(".gs-status-text-danger")).toBeNull();
      expect(row.querySelector(".gs-icon-tone-danger")).toBeNull();
    }

    // Job-level error banner & failed progress report KEEP danger callout styling
    const jobBanner = within(panel).getByTestId("worker-job-error-banner");
    expect(jobBanner.className).toContain("gs-callout-danger");
    const blockedProgress = within(panel).getByTestId(
      "worker-progress-wse-report-blocked",
    );
    expect(blockedProgress.className).toContain("gs-callout-danger");
  });
});

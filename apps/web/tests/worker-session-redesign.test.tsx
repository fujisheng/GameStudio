import fs from "node:fs";
import path from "node:path";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  Project,
  User,
  WorkerSessionSummary,
  WorkerStreamEntry,
} from "@gamestudio/protocol";
import { App } from "../src/App";
import { WorkerLiveChatPanel } from "../src/components/WorkerLiveChatPanel";
import type {
  DispatchMessage,
  ProjectDispatchState,
  ProjectDispatchThread,
  WorkerJob,
} from "../src/lib/api";

class MockWebSocket {
  static instances: MockWebSocket[] = [];
  readyState = 1;
  onopen: ((ev: Event) => void) | null = null;
  onmessage: ((ev: MessageEvent) => void) | null = null;
  onerror: ((ev: Event) => void) | null = null;
  onclose: ((ev: CloseEvent) => void) | null = null;

  constructor(public readonly url: string) {
    MockWebSocket.instances.push(this);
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

function makeLongEntries(ticketId: string): WorkerStreamEntry[] {
  const now = 1_765_500_000_000;
  const list: WorkerStreamEntry[] = [
    {
      id: "wse-origin",
      ticketId,
      assignmentId: `asg-${ticketId}-1`,
      seq: 1,
      role: "user",
      kind: "user_prompt",
      subject: "origin",
      body: "消除满屏边框卡片并重构路径导航与折叠式事件流。",
      deliveryStatus: "delivered",
      streaming: false,
      createdAt: now,
      updatedAt: now,
    },
  ];
  let seq = 2;
  for (let i = 1; i <= 15; i += 1) {
    if (i % 3 === 1) {
      list.push({
        id: `wse-think-${i}`,
        ticketId,
        assignmentId: `asg-${ticketId}-1`,
        seq: seq++,
        role: "assistant",
        kind: "thinking",
        subject: "thought",
        body: `分析步骤 ${i} 的层次结构与对比度。`,
        streaming: false,
        createdAt: now + i * 1000,
        updatedAt: now + i * 1000,
      });
    }
    list.push({
      id: `wse-tool-${i}`,
      ticketId,
      assignmentId: `asg-${ticketId}-1`,
      seq: seq++,
      role: "assistant",
      kind: "tool_call",
      subject: "tool_call_update",
      body: `[tool_call_update:completed] read_file step-${i}.ts`,
      toolCallId: `tc-${i}`,
      toolTitle: i % 2 === 0 ? "edit_file" : "read_file",
      toolKind: i % 2 === 0 ? "edit" : "read",
      toolStatus: "completed",
      toolInputSummary: `apps/web/src/step-${i}.ts`,
      toolDurationMs: 250,
      toolOutputPreview: `output for step ${i}`,
      streaming: false,
      createdAt: now + i * 1000 + 200,
      updatedAt: now + i * 1000 + 400,
    });
  }
  list.push({
    id: "wse-tool-fail",
    ticketId,
    assignmentId: `asg-${ticketId}-1`,
    seq: seq++,
    role: "assistant",
    kind: "tool_call",
    subject: "tool_call_update",
    body: "[tool_call_update:failed] run_command npm run typecheck",
    toolCallId: "tc-failed-1",
    toolTitle: "run_command",
    toolKind: "execute",
    toolStatus: "failed",
    toolInputSummary: "npm run typecheck",
    toolDurationMs: 1200,
    toolOutputPreview: "error TS2322: Type mismatch",
    streaming: false,
    createdAt: now + 20_000,
    updatedAt: now + 21_200,
  });
  list.push({
    id: "wse-tool-live",
    ticketId,
    assignmentId: `asg-${ticketId}-1`,
    seq: seq++,
    role: "assistant",
    kind: "tool_call",
    subject: "tool_call",
    body: "[tool_call:running] run_command npm test",
    toolCallId: "tc-running-1",
    toolTitle: "run_command",
    toolKind: "execute",
    toolStatus: "running",
    toolInputSummary: "npm test",
    streaming: true,
    createdAt: now + 22_000,
    updatedAt: now + 22_000,
  });
  list.push({
    id: "wse-msg-main",
    ticketId,
    assignmentId: `asg-${ticketId}-1`,
    seq: seq++,
    role: "assistant",
    kind: "assistant_message",
    subject: "message",
    body: "已完成顶部路径式导航与 Orca 折叠时间线重设计。",
    streaming: false,
    createdAt: now + 25_000,
    updatedAt: now + 25_100,
  });
  return list;
}

function installRedesignAppMock() {
  const now = 1_765_500_000_000;
  const project: Project = {
    id: "proj-gs",
    slug: "gamestudio",
    name: "GameStudio",
    description: "GameStudio UI redesign test",
    engineType: "web",
    priority: 100,
    status: "active",
    defaultWorkspaceMode: "shared_locked",
    baseBranch: "main",
    gitRemote: "origin",
    artifactRetentionDays: 30,
    settings: {},
    createdAt: now,
    updatedAt: now,
  };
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

  const sessionsPrimary: WorkerSessionSummary[] = [
    {
      assignmentId: "asg-1",
      ticketId: "tkt-ui",
      attemptNo: 1,
      role: "worker",
      roleLabel: "Session Detail Designer",
      taskTitle: "Worker 会话详情页重设计",
      providerId: "antigravity",
      modelId: "gemini-3-pro",
      effectiveModelLabel: "gemini-3-pro",
      driverSessionId: "sess-1",
      status: "completed",
      ticketStatus: "running",
      isActive: false,
      canSendMessage: false,
      liveActivity: null,
      worktreeMode: "isolated_worktree",
      branchName: "gs/ticket/tkt-ui",
      lastError: null,
      startedAt: now,
      endedAt: now + 5000,
      createdAt: now,
    },
    {
      assignmentId: "asg-2",
      ticketId: "tkt-ui",
      attemptNo: 2,
      role: "worker",
      roleLabel: "Session Detail Designer",
      taskTitle: "Worker 会话详情页重设计",
      providerId: "codex",
      modelId: "gpt-5.4",
      effectiveModelLabel: "gpt-5.4",
      driverSessionId: "sess-2",
      status: "running",
      ticketStatus: "running",
      isActive: true,
      canSendMessage: true,
      liveActivity: {
        phase: "tool_running",
        currentToolTitle: "run_command npm test",
        lastEventAt: now + 22_000,
        phaseStartedAt: now + 22_000,
        toolCallCount: 17,
        consecutiveFailureStreak: 0,
      },
      worktreeMode: "isolated_worktree",
      branchName: "gs/ticket/tkt-ui",
      lastError: null,
      startedAt: now + 6000,
      endedAt: null,
      createdAt: now + 6000,
    },
  ];

  const jobs: WorkerJob[] = [
    {
      id: "tkt-ui",
      projectId: project.id,
      dispatchMessageId: "cap-1",
      orcaDispatchId: "sess-2",
      roleLabel: "Session Detail Designer",
      taskTitle: "Worker 会话详情页重设计",
      agentId: "codex",
      modelId: "gpt-5.4",
      effectiveModelLabel: "gpt-5.4",
      modelTier: "t2",
      worktreeMode: "isolated_worktree",
      skillIds: [],
      specMd: "重做顶部路径导航与内容折叠层次",
      dependsOnJobIds: [],
      attemptNo: 2,
      maxAutoHealRounds: 2,
      status: "running",
      lastError: null,
      resultSummary: null,
      previewUrl: null,
      liveActivity: sessionsPrimary[1]!.liveActivity,
      activeWorkersCount: 1,
      workerSessions: sessionsPrimary,
      createdAt: now,
      startedAt: now,
      finishedAt: null,
      updatedAt: now + 25_000,
    },
    {
      id: "tkt-signal",
      projectId: project.id,
      dispatchMessageId: "cap-1",
      orcaDispatchId: "sess-3",
      roleLabel: "Frontend Status Designer",
      taskTitle: "状态绿点体系收敛重设计",
      agentId: "antigravity",
      modelId: "gemini-3-pro",
      effectiveModelLabel: "gemini-3-pro",
      modelTier: "t2",
      worktreeMode: "isolated_worktree",
      skillIds: [],
      specMd: "消除滥用绿点",
      dependsOnJobIds: [],
      attemptNo: 1,
      maxAutoHealRounds: 2,
      status: "running",
      lastError: null,
      resultSummary: null,
      previewUrl: null,
      liveActivity: {
        phase: "thinking",
        currentToolTitle: null,
        lastEventAt: now + 10_000,
        phaseStartedAt: now + 9000,
        toolCallCount: 3,
        consecutiveFailureStreak: 0,
      },
      activeWorkersCount: 1,
      workerSessions: [],
      createdAt: now,
      startedAt: now,
      finishedAt: null,
      updatedAt: now + 10_000,
    },
  ];

  const entriesByJob: Record<string, WorkerStreamEntry[]> = {
    "tkt-ui": makeLongEntries("tkt-ui"),
    "tkt-signal": [
      {
        id: "sig-msg-1",
        ticketId: "tkt-signal",
        assignmentId: "asg-sig-1",
        seq: 1,
        role: "assistant",
        kind: "assistant_message",
        subject: "message",
        body: "正在复查状态绿点测试。",
        streaming: false,
        createdAt: now + 3000,
        updatedAt: now + 3100,
      },
    ],
  };

  const thread: ProjectDispatchThread = {
    projectId: project.id,
    orcaEnvironment: "local",
    orcaRepoId: null,
    orcaRepoPath: "/Volumes/FData/GameStudio",
    orcaRunId: null,
    dispatcherAgent: "codex",
    dispatcherModel: "gpt-5.4",
    effectiveDispatcherAgent: "codex",
    effectiveDispatcherModel: "gpt-5.4",
    effectiveDispatcherModelLabel: "gpt-5.4",
    status: "working",
    activeGoal: "UI 体验系统性升级",
    latestDigest: "2 个工单执行中",
    lastError: null,
    createdAt: now,
    updatedAt: now + 25_000,
  };

  const messages: DispatchMessage[] = [
    {
      id: "cap-1",
      projectId: project.id,
      role: "dispatcher",
      kind: "progress_capsule",
      contentMd: "执行进度：0/2 已完成",
      payload: { dispatcherAgent: "codex", jobs: [] },
      status: "sent",
      decisionChoice: null,
      createdAt: now,
      resolvedAt: null,
    },
  ];

  const dispatchState: ProjectDispatchState = {
    thread,
    messages,
    jobs,
    skills: [],
  };

  vi.stubGlobal("WebSocket", MockWebSocket);
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const rawUrl = typeof input === "string" ? input : input.toString();
      const url = new URL(rawUrl, "http://127.0.0.1:3900");
      const pathname = url.pathname;

      if (pathname === "/api/auth/me") return jsonResponse({ user });
      if (pathname === "/api/projects") return jsonResponse({ projects: [project] });
      if (pathname === "/api/dispatch/overview") {
        return jsonResponse({
          projects: [
            {
              projectId: project.id,
              projectName: project.name,
              slug: project.slug,
              engineType: project.engineType,
              status: "working",
              activeWorkersCount: 2,
              totalJobsCount: 2,
              doneJobsCount: 0,
              pendingDecisionCount: 0,
              activeGoal: thread.activeGoal,
              latestDigest: thread.latestDigest,
              repoPath: thread.orcaRepoPath,
              dispatcherAgent: "codex",
              dispatcherModel: "gpt-5.4",
              updatedAt: now + 25_000,
            },
          ],
          pendingDecisions: [],
          pendingEvolutionCount: 0,
          pendingEvolutions: [],
        });
      }
      if (pathname === "/api/studio/settings") {
        return jsonResponse({
          settings: {
            dispatcherAgent: "codex",
            dispatcherModel: "gpt-5.4",
            workerAgent: "codex",
            workerModel: "gpt-5.4",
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
            runtimeId: "self-hosted-acp",
            appVersion: "1.0.0",
            hosts: [],
            agents: [],
            providers: [],
            error: null,
          },
        });
      }
      if (pathname === "/api/runtime/usage") return jsonResponse({ usage: null });
      if (pathname === `/api/projects/${project.id}/dispatch`) return jsonResponse(dispatchState);
      if (pathname === `/api/projects/${project.id}/scheduling/tickets`) {
        return jsonResponse({ tickets: [], mergeQueue: [] });
      }
      const logsMatch = /^\/api\/projects\/[^/]+\/dispatch\/workers\/([^/]+)\/logs$/.exec(
        pathname,
      );
      if (logsMatch) {
        const jobId = decodeURIComponent(logsMatch[1]!);
        const assignmentId = url.searchParams.get("assignmentId");
        const job = jobs.find((j) => j.id === jobId) ?? jobs[0]!;
        let entries = entriesByJob[jobId] ?? [];
        if (assignmentId === "asg-1") {
          entries = entries.slice(0, 3);
        }
        return jsonResponse({
          job,
          workers: job.workerSessions ?? [],
          activeWorkersCount: job.activeWorkersCount ?? 1,
          canSendMessage: job.status === "running",
          cannotSendReason: null,
          liveActivity: job.liveActivity ?? null,
          entries,
          messages: entries.map((e) => ({
            id: e.id,
            role: e.role,
            subject: e.subject,
            body: e.body,
            createdAt: e.createdAt,
          })),
        });
      }
      if (pathname === `/api/projects/${project.id}/dag`) {
        return jsonResponse({ tasks: [], dependencies: [] });
      }
      if (pathname.startsWith("/api/lan/")) {
        return jsonResponse({ enabled: false, devices: [], pendingRequests: [] });
      }
      return jsonResponse({});
    }),
  );

  return { project };
}

describe("Worker Session Detail Page Redesign (Breadcrumb + Orca Collapsible Borderless Stream)", () => {
  beforeEach(() => {
    MockWebSocket.instances = [];
    localStorage.clear();
    window.localStorage.setItem("gamestudio_v3_startup", "last_location");
    window.localStorage.setItem("gamestudio_selected_project_id", "proj-gs");
    window.localStorage.setItem("gamestudio_active_tab", "chat");
    window.localStorage.setItem("gamestudio_project_view", "chat");
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("renders a clean single-row breadcrumb path in the topmost AppShell header with clickable navigation and sibling/round switcher", async () => {
    installRedesignAppMock();
    const user = userEvent.setup();
    render(<App />);

    // Open board (P-B mode switcher -> 看板) and switch to Kanban view, then open Worker Live Session
    await user.click(await screen.findByTestId("project-view-tab-board"));
    await user.click(await screen.findByTestId("board-view-switcher-kanban"));
    const workerRow = await screen.findByTestId("kanban-job-workers-row-tkt-ui");
    await user.click(workerRow);
    const workerDock = await screen.findByTestId("execution-inspector-drawer");
    await within(workerDock).findByTestId("drawer-focused-worker-view");
    await user.click(within(workerDock).getByTestId("worker-pane-open-center"));

    const canvas = await screen.findByTestId("worker-live-session-canvas");
    // No second full-width desktop <header> inside the Worker canvas!
    expect(canvas.querySelector("header.hidden")).toBeNull();

    // Topmost desktop header shows 3-level breadcrumb: GameStudio › Worker 会话详情页重设计 › Session Detail Designer
    const breadcrumb = await screen.findByTestId("worker-session-breadcrumb");
    expect(within(breadcrumb).getByTestId("worker-breadcrumb-project")).toHaveTextContent("GameStudio");
    expect(within(breadcrumb).getByTestId("worker-breadcrumb-task")).toHaveTextContent("Worker 会话详情页重设计");
    expect(within(breadcrumb).getByTestId("worker-breadcrumb-worker")).toHaveTextContent("Session Detail Designer");

    // Topbar drill back button uses icon-only affordance (no verbose text capsule) pointing to source view
    const backBtn = screen.getByTestId("topbar-back-button");
    expect(backBtn.textContent).toContain("项目概览");
    expect(backBtn).toHaveAttribute("aria-label", expect.stringMatching(/看板|项目概览/));
    expect(screen.queryByTestId("topbar-progress-pill")).toBeNull();

    // Open worker breadcrumb switcher menu to switch sibling Worker cleanly
    await user.click(within(breadcrumb).getByTestId("worker-breadcrumb-worker"));
    const switcherMenu = await screen.findByTestId("worker-breadcrumb-switcher-menu");
    expect(switcherMenu).toHaveTextContent("Frontend Status Designer");
    expect(switcherMenu).toHaveTextContent("#1 antigravity");
    expect(switcherMenu).toHaveTextContent("#2 codex");

    // Switch to sibling Worker
    await user.click(within(switcherMenu).getByTestId("worker-switcher-job-tkt-signal"));
    await waitFor(() => {
      expect(screen.getByTestId("worker-breadcrumb-worker")).toHaveTextContent("Frontend Status Designer");
    });

    // Click Dock Right in topmost header -> docks side-by-side cleanly
    await user.click(screen.getByTestId("worker-canvas-dock-right"));
    const drawer = await screen.findByTestId("execution-inspector-drawer");
    expect(drawer).toHaveAttribute("data-docked", "true");

    // Reopen canvas & verify clickable task/project breadcrumb navigation
    await user.click(await within(drawer).findByTestId("worker-chat-open-canvas"));
    await screen.findByTestId("worker-live-session-canvas");
    await user.click(screen.getByTestId("worker-breadcrumb-task"));
    expect(await screen.findByTestId("project-task-kanban-board")).toBeInTheDocument();

    // Reenter and click project breadcrumb -> returns to project dispatcher chat
    await user.click(await screen.findByTestId("kanban-job-workers-row-tkt-ui"));
    const reDock = await screen.findByTestId("execution-inspector-drawer");
    await within(reDock).findByTestId("drawer-focused-worker-view");
    await user.click(within(reDock).getByTestId("worker-pane-open-center"));
    await screen.findByTestId("worker-live-session-canvas");
    await user.click(screen.getByTestId("worker-breadcrumb-project"));
    expect(await screen.findByTestId("project-dispatcher-chat-view")).toBeInTheDocument();
    expect(screen.queryByTestId("worker-live-session-canvas")).toBeNull();
  });

  it("folds multi-step process runs cleanly by default, surfaces failed & running steps, supports progressive earlier slice & Expand All", async () => {
    const entries = makeLongEntries("tkt-ui");
    const user = userEvent.setup();

    render(
      <WorkerLiveChatPanel
        projectId="proj-gs"
        variant="canvas"
        hideHeaderContext
        taskTitle="Worker 会话详情页重设计"
        roleLabel="Session Detail Designer"
        jobStatus="running"
        entries={entries}
        rawLogs={[]}
        loading={false}
        showRawLogs={false}
        onToggleRawLogs={vi.fn()}
        onRefresh={vi.fn()}
        liveActivity={{
          phase: "tool_running",
          currentToolTitle: "run_command npm test",
          lastEventAt: 1_765_500_022_000,
          phaseStartedAt: 1_765_500_022_000,
          toolCallCount: 17,
          consecutiveFailureStreak: 0,
        }}
        canSendMessage={true}
        cannotSendReason={null}
        showComposer={true}
        draftText=""
        onDraftChange={vi.fn()}
        interruptMode={true}
        onInterruptModeChange={vi.fn()}
        sending={false}
        onSend={vi.fn()}
      />,
    );

    const stream = screen.getByTestId("worker-chat-stream");

    // Collapsed by default: only 1 process_run block, prior steps hidden, failed & running surfaced
    const run = within(stream).getByTestId("worker-process-run-pr-wse-think-1");
    expect(run).toHaveAttribute("data-expanded", "false");
    expect(run).toHaveTextContent("已执行 20 步过程");
    expect(within(run).getByTestId("worker-tool-call-tc-failed-1")).toBeInTheDocument();
    expect(within(run).getByTestId("worker-tool-call-tc-running-1")).toBeInTheDocument();
    expect(within(run).queryByTestId("worker-tool-call-tc-1")).toBeNull();

    // Main assistant message remains clear and unboxed in the primary stream
    expect(stream).toHaveTextContent("已完成顶部路径式导航与 Orca 折叠时间线重设计。");

    // Expand process run -> shows latest 12 steps plus earlier failure & "展开更早的" trigger
    await user.click(within(run).getByTestId("worker-process-toggle-pr-wse-think-1"));
    expect(run).toHaveAttribute("data-expanded", "true");
    const showEarlierBtn = within(run).getByTestId("worker-process-show-earlier-pr-wse-think-1");
    expect(showEarlierBtn).toBeInTheDocument();
    expect(within(run).queryByTestId("worker-tool-call-tc-1")).toBeNull();

    // Click "展开更早的" -> reveals earliest steps
    await user.click(showEarlierBtn);
    expect(within(run).getByTestId("worker-tool-call-tc-1")).toBeInTheDocument();

    // Global "折叠过程" / "展开全部" toolbar button is removed; per-run inline toggle still collapses/expands cleanly
    expect(screen.queryByTestId("worker-toggle-all-process")).toBeNull();
    const processToggle = within(run).getByTestId("worker-process-toggle-pr-wse-think-1");
    await user.click(processToggle);
    expect(run).toHaveAttribute("data-expanded", "false");
    await user.click(processToggle);
    expect(run).toHaveAttribute("data-expanded", "true");
  });

  it("includes .gs-stream-reveal and reduced-motion rules in apps/web/src/index.css", () => {
    const css = fs.readFileSync(
      path.resolve(import.meta.dirname, "../src/index.css"),
      "utf8",
    );
    expect(css).toContain(".gs-stream-reveal");
    expect(css).toContain("@keyframes gsStreamReveal");
    expect(css).toContain(".gs-process-toggle");
    expect(css).toContain(".gs-timeline-rail");
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\)[\s\S]*\.gs-stream-reveal/);
  });
});

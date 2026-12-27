import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  Project,
  User,
  WorkerSessionSummary,
  WorkerStreamEntry,
} from "@gamestudio/protocol";
import { App } from "../src/App";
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

  emitJson(payload: unknown): void {
    this.onmessage?.(
      new MessageEvent("message", { data: JSON.stringify(payload) }),
    );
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

function makeProject(): Project {
  const now = 1_765_500_000_000;
  return {
    id: "proj-worker-chat",
    slug: "worker-chat-demo",
    name: "WorkerChatDemo",
    description: "Live Worker dialogue & on-demand roster test",
    engineType: "web",
    priority: 90,
    status: "active",
    defaultWorkspaceMode: "shared_locked",
    baseBranch: "main",
    gitRemote: "origin",
    artifactRetentionDays: 30,
    settings: {},
    createdAt: now,
    updatedAt: now,
  };
}

function makeUser(): User {
  return {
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
    createdAt: 1_765_500_000_000,
  };
}

function makeWorkersForJob(
  ticketId: string,
  taskTitle: string,
  roleLabel: string,
  phase: "tool_running" | "thinking",
  toolTitle: string | null,
): WorkerSessionSummary[] {
  const now = 1_765_500_000_000;
  return [
    {
      assignmentId: `asg-${ticketId}-1`,
      ticketId,
      attemptNo: 1,
      role: "worker",
      roleLabel,
      taskTitle,
      providerId: "opencode2",
      modelId: "gemini-4-neon",
      effectiveModelLabel: "Gemini 4 Neon",
      driverSessionId: `sess-${ticketId}`,
      status: "running",
      ticketStatus: "running",
      isActive: true,
      canSendMessage: true,
      liveActivity: {
        phase,
        currentToolTitle: toolTitle,
        lastEventAt: now + 2000,
        phaseStartedAt: now + 1000,
        toolCallCount: 2,
        consecutiveFailureStreak: 0,
      },
      worktreeMode: "isolated_worktree",
      branchName: `gs/ticket/${ticketId}`,
      lastError: null,
      startedAt: now + 500,
      endedAt: null,
      createdAt: now,
    },
  ];
}

function installLiveWorkerMock() {
  const project = makeProject();
  const user = makeUser();
  const now = 1_765_500_000_000;

  const jobCombatWorkers = makeWorkersForJob(
    "tkt-combat",
    "重构战斗受击顿帧与镜头微震",
    "程序",
    "tool_running",
    "edit src/combat.ts",
  );
  const jobArtWorkers = makeWorkersForJob(
    "tkt-art",
    "打磨技能图标质感与对比度",
    "美术",
    "thinking",
    null,
  );

  const jobs: WorkerJob[] = [
    {
      id: "tkt-combat",
      projectId: project.id,
      dispatchMessageId: "cap-live-1",
      orcaDispatchId: null, // Intentionally null to test that active Worker composer does NOT require orcaDispatchId!
      roleLabel: "程序",
      taskTitle: "重构战斗受击顿帧与镜头微震",
      agentId: "opencode2",
      modelId: "gemini-4-neon",
      effectiveModelLabel: "Gemini 4 Neon",
      modelTier: "t2",
      worktreeMode: "isolated_worktree",
      skillIds: [],
      specMd: "实现 60ms 受击顿帧并遵循 prefers-reduced-motion。",
      dependsOnJobIds: [],
      attemptNo: 1,
      maxAutoHealRounds: 2,
      status: "running",
      lastError: null,
      resultSummary: null,
      previewUrl: null,
      liveActivity: jobCombatWorkers[0]!.liveActivity,
      activeWorkersCount: 1,
      workerSessions: jobCombatWorkers,
      createdAt: now + 1000,
      startedAt: now + 1500,
      finishedAt: null,
      updatedAt: now + 5000,
    },
    {
      id: "tkt-art",
      projectId: project.id,
      dispatchMessageId: "cap-live-1",
      orcaDispatchId: "sess-tkt-art",
      roleLabel: "美术",
      taskTitle: "打磨技能图标质感与对比度",
      agentId: "claude",
      modelId: "claude-sonnet-4",
      effectiveModelLabel: "Claude Sonnet 4",
      modelTier: "t2",
      worktreeMode: "isolated_worktree",
      skillIds: [],
      specMd: "统一 6 套调色板下的技能图标轮廓线。",
      dependsOnJobIds: [],
      attemptNo: 1,
      maxAutoHealRounds: 2,
      status: "running",
      lastError: null,
      resultSummary: null,
      previewUrl: null,
      liveActivity: jobArtWorkers[0]!.liveActivity,
      activeWorkersCount: 1,
      workerSessions: jobArtWorkers,
      createdAt: now + 2000,
      startedAt: now + 2500,
      finishedAt: null,
      updatedAt: now + 5500,
    },
  ];

  const entriesByJob: Record<string, WorkerStreamEntry[]> = {
    "tkt-combat": [
      {
        id: "wse-origin-1",
        ticketId: "tkt-combat",
        assignmentId: "asg-tkt-combat-1",
        seq: 1,
        role: "user",
        kind: "user_prompt",
        subject: "origin",
        body: "实现 60ms 受击顿帧并遵循 prefers-reduced-motion。",
        deliveryStatus: "delivered",
        triggerId: "msg-1",
        streaming: false,
        createdAt: now + 1000,
        updatedAt: now + 1500,
      },
      {
        id: "wse-think-1",
        ticketId: "tkt-combat",
        assignmentId: "asg-tkt-combat-1",
        seq: 2,
        role: "assistant",
        kind: "thinking",
        subject: "thought",
        body: "先分析 CombatEngine 的固定步长更新循环，确保顿帧不会破坏输入缓冲。",
        streaming: false,
        createdAt: now + 2000,
        updatedAt: now + 2200,
      },
      {
        id: "wse-tool-1",
        ticketId: "tkt-combat",
        assignmentId: "asg-tkt-combat-1",
        seq: 3,
        role: "assistant",
        kind: "tool_call",
        subject: "tool_call_update",
        body: "[tool_call_update:completed] edit src/combat.ts",
        toolCallId: "tc-combat-1",
        toolTitle: "edit src/combat.ts",
        toolKind: "edit",
        toolStatus: "completed",
        toolOutputPreview: "Added hitStopTimerMs with reduced-motion guard",
        streaming: false,
        createdAt: now + 2500,
        updatedAt: now + 2800,
      },
      {
        id: "wse-msg-1",
        ticketId: "tkt-combat",
        assignmentId: "asg-tkt-combat-1",
        seq: 4,
        role: "assistant",
        kind: "assistant_message",
        subject: "message",
        body: "已完成第一版受击顿帧逻辑，目前设为 **60ms**，如需调整手感时长可直接告诉我。",
        streaming: false,
        createdAt: now + 3000,
        updatedAt: now + 3100,
      },
    ],
    "tkt-art": [],
  };

  const sentPayloads: Array<{
    jobId: string;
    message: string;
    interrupt: boolean;
  }> = [];

  const thread: ProjectDispatchThread = {
    projectId: project.id,
    orcaEnvironment: "local",
    orcaRepoId: null,
    orcaRepoPath: "/Volumes/FData/GameStudio",
    orcaRunId: null,
    dispatcherAgent: "opencode2",
    dispatcherModel: "",
    effectiveDispatcherAgent: "opencode2",
    effectiveDispatcherModel: null,
    effectiveDispatcherModelLabel: "默认模型",
    status: "working",
    activeGoal: "同步推进战斗手感与技能图标打磨",
    latestDigest: "2 个工单正在后台推进",
    lastError: null,
    createdAt: now,
    updatedAt: now + 5000,
  };

  const messages: DispatchMessage[] = [
    {
      id: "cap-live-1",
      projectId: project.id,
      role: "dispatcher",
      kind: "progress_capsule",
      contentMd: "执行进度：0/2 已完成",
      payload: {
        dispatcherAgent: "opencode2",
        jobs: jobs.map((j) => ({
          id: j.id,
          taskTitle: j.taskTitle,
          roleLabel: j.roleLabel,
          status: j.status,
          agentId: j.agentId,
          effectiveModelLabel: j.effectiveModelLabel,
        })),
      },
      status: "sent",
      decisionChoice: null,
      createdAt: now + 1000,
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
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const rawUrl = typeof input === "string" ? input : input.toString();
      const url = new URL(rawUrl, "http://127.0.0.1:3900");
      const pathname = url.pathname;
      const method = (init?.method ?? "GET").toUpperCase();

      if (pathname === "/api/auth/me") {
        return jsonResponse({ user });
      }
      if (pathname === "/api/projects") {
        return jsonResponse({ projects: [project] });
      }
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
              dispatcherAgent: "opencode2",
              dispatcherModel: "",
              updatedAt: now + 5000,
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
            runtimeId: "self-hosted-acp",
            appVersion: "1.0.0",
            hosts: [],
            agents: [],
            providers: [],
            error: null,
          },
        });
      }
      if (pathname === "/api/runtime/usage") {
        return jsonResponse({ usage: null });
      }
      if (pathname === `/api/projects/${project.id}/dispatch`) {
        return jsonResponse(dispatchState);
      }
      if (pathname === `/api/projects/${project.id}/scheduling/tickets`) {
        return jsonResponse({
          tickets: jobs.map((j) => ({
            id: j.id,
            projectId: project.id,
            title: j.taskTitle,
            mandate: j.specMd,
            roleLabel: j.roleLabel,
            status: "running",
            workspaceMode: "isolated_worktree",
            worktreePath: `/tmp/${j.id}`,
            branchName: `gs/ticket/${j.id}`,
            baseGitRef: "abc123",
            targetBranch: "main",
            mergeCommitSha: null,
            retainedReason: null,
            dependsOn: [],
            originMessageId: "msg-1",
            activeAssignmentId: `asg-${j.id}-1`,
            providerId: j.agentId,
            modelId: j.modelId,
            latestReport: null,
            humanAction: null,
            handedBackTriggers: [],
            liveActivity: j.liveActivity,
            recovery: null,
            createdAt: j.createdAt,
            updatedAt: j.updatedAt,
            endedAt: null,
          })),
          mergeQueue: [],
        });
      }
      const logsMatch = /^\/api\/projects\/[^/]+\/dispatch\/workers\/([^/]+)\/logs$/.exec(
        pathname,
      );
      if (logsMatch && method === "GET") {
        const jobId = decodeURIComponent(logsMatch[1]!);
        const job = jobs.find((j) => j.id === jobId) ?? jobs[0]!;
        const entries = entriesByJob[jobId] ?? [];
        return jsonResponse({
          job,
          workers: job.workerSessions ?? [],
          activeWorkersCount: job.activeWorkersCount ?? 1,
          canSendMessage: true,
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
      const msgMatch = /^\/api\/projects\/[^/]+\/dispatch\/workers\/([^/]+)\/(messages|steer)$/.exec(
        pathname,
      );
      if (msgMatch && method === "POST") {
        const jobId = decodeURIComponent(msgMatch[1]!);
        const body = JSON.parse(String(init?.body ?? "{}")) as {
          message: string;
          interrupt?: boolean;
        };
        sentPayloads.push({
          jobId,
          message: body.message,
          interrupt: Boolean(body.interrupt),
        });
        const job = jobs.find((j) => j.id === jobId) ?? jobs[0]!;
        const list = entriesByJob[jobId] ?? [];
        const newEntry: WorkerStreamEntry = {
          id: `wse-user-${list.length + 1}`,
          ticketId: jobId,
          assignmentId: `asg-${jobId}-1`,
          seq: list.length + 1,
          role: "user",
          kind: "user_prompt",
          subject: "human_reply",
          body: body.message,
          deliveryStatus: "queued",
          triggerId: `steer-${list.length + 1}`,
          streaming: false,
          createdAt: Date.now(),
          updatedAt: Date.now(),
        };
        list.push(newEntry);
        entriesByJob[jobId] = list;
        return jsonResponse({
          accepted: true,
          job,
          entry: newEntry,
          deliveryStatus: "queued",
        });
      }
      if (pathname === `/api/projects/${project.id}/dag`) {
        return jsonResponse({ tasks: [], dependencies: [] });
      }
      if (pathname === "/api/skills" || pathname === "/api/roles" || pathname === "/api/members" || pathname === "/api/runners" || pathname === "/api/locks" || pathname === "/api/workflows" || pathname === "/api/discussions" || pathname === "/api/inbox" || pathname === "/api/chats") {
        return jsonResponse({
          skills: [],
          roles: [],
          members: [],
          runners: [],
          locks: [],
          templates: [],
          runs: [],
          discussions: [],
          blockers: [],
          gates: [],
          tasks: [],
        });
      }
      if (pathname.startsWith("/api/lan/")) {
        return jsonResponse({ enabled: false, devices: [], pendingRequests: [] });
      }
      if (pathname.includes("/task-reports/")) {
        return jsonResponse({ error: "not found" }, 404);
      }
      return jsonResponse({});
    }),
  );

  return { project, sentPayloads };
}

describe("Worker Live Conversation Stream & On-Demand Worker List UI (TDD)", () => {
  beforeEach(() => {
    MockWebSocket.instances = [];
    localStorage.clear();
    window.localStorage.setItem("gamestudio_v3_startup", "last_location");
    window.localStorage.setItem("gamestudio_selected_project_id", "proj-worker-chat");
    window.localStorage.setItem("gamestudio_active_tab", "chat");
    window.localStorage.setItem("gamestudio_project_view", "chat");
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("shows on-demand active Worker count/list on Task Board, updates live status via WS without polling, opens spacious Orca-style Main-Canvas session + docked drawer, and sends immediate direct messages", async () => {
    const { project, sentPayloads } = installLiveWorkerMock();
    const user = userEvent.setup();
    render(<App />);

    // 1. Switch to Task Board via v3 P-B mode switcher -> open kanban view
    await user.click(await screen.findByTestId("project-view-tab-board"));
    await user.click(await screen.findByTestId("board-view-switcher-kanban"));

    const kanban = await screen.findByTestId("project-task-kanban-board");

    // 2. Active Worker toggle pill shows count ("2 运行中") inside the unified 48px board header
    const boardHeader = await screen.findByTestId("board-page-header");
    const activeWorkersToggle = await within(boardHeader).findByTestId(
      "kanban-active-workers-toggle",
    );
    expect(activeWorkersToggle).toHaveTextContent("2 运行中");
    expect(
      within(kanban).queryByTestId("kanban-active-workers-panel"),
    ).toBeNull();

    // Also running task card shows clickable Worker status row + live phase text
    const combatCard = within(kanban).getByTestId("kanban-job-card-tkt-combat");
    const combatWorkerRow = within(combatCard).getByTestId(
      "kanban-job-workers-row-tkt-combat",
    );
    expect(combatWorkerRow).toHaveTextContent("1 Worker");
    expect(combatWorkerRow).toHaveTextContent("正在编辑 src/combat.ts");
    expect(
      within(combatCard).getByTestId("kanban-open-worker-chat-tkt-combat"),
    ).toBeInTheDocument();

    // Real-time WS worker.stream event updates live Worker phase directly on Kanban board WITHOUT polling!
    const wsBoard = MockWebSocket.instances[MockWebSocket.instances.length - 1]!;
    wsBoard.emitJson({
      type: "worker.stream",
      projectId: project.id,
      ticketId: "tkt-combat",
      assignmentId: "asg-tkt-combat-1",
      entry: {
        id: "wse-tool-live-board",
        ticketId: "tkt-combat",
        assignmentId: "asg-tkt-combat-1",
        seq: 45,
        role: "assistant",
        kind: "tool_call",
        subject: "tool_call",
        body: "[tool_call:running] run_command",
        toolCallId: "tc-board-live",
        toolTitle: "run_command",
        toolInputSummary: "npm run typecheck",
        toolStatus: "running",
        streaming: true,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      },
      liveActivity: {
        phase: "tool_running",
        currentToolTitle: "run_command npm run typecheck",
        lastEventAt: Date.now(),
        phaseStartedAt: Date.now(),
        toolCallCount: 4,
        consecutiveFailureStreak: 0,
      },
      ts: Date.now(),
    });
    await waitFor(() => {
      expect(combatWorkerRow).toHaveTextContent("npm run typecheck");
    });

    // 3. Expand on-demand active Workers list -> shows both executing Workers clearly
    await user.click(activeWorkersToggle);
    const activeWorkersPanel = await screen.findByTestId(
      "kanban-active-workers-panel",
    );
    expect(
      within(activeWorkersPanel).getByTestId(
        "kanban-active-worker-item-tkt-combat",
      ),
    ).toHaveTextContent("重构战斗受击顿帧与镜头微震");
    expect(
      within(activeWorkersPanel).getByTestId(
        "kanban-active-worker-item-tkt-art",
      ),
    ).toHaveTextContent("打磨技能图标质感与对比度");

    // 4. Click the Worker status row directly on Task Board -> opens worker_session tab in right dock keeping board intact; "宽屏打开" expands Main-Canvas
    await user.click(combatWorkerRow);
    const workerDock = await screen.findByTestId("execution-inspector-drawer");
    expect(
      await within(workerDock).findByTestId("drawer-focused-worker-view"),
    ).toBeInTheDocument();
    expect(screen.getByTestId("project-task-kanban-board")).toBeInTheDocument();
    await user.click(within(workerDock).getByTestId("worker-pane-open-center"));

    const canvasView = await screen.findByTestId("worker-live-session-canvas");
    const breadcrumb = await screen.findByTestId("worker-session-breadcrumb");
    expect(within(breadcrumb).getByTestId("worker-breadcrumb-project")).toHaveTextContent(
      "WorkerChatDemo",
    );
    expect(within(breadcrumb).getByTestId("worker-breadcrumb-task")).toHaveTextContent(
      "重构战斗受击顿帧与镜头微震",
    );
    expect(within(breadcrumb).getByTestId("worker-breadcrumb-worker")).toHaveTextContent(
      "程序",
    );

    // Stream folds prior thinking + tool steps under one borderless process run and expands on demand
    const stream = await within(canvasView).findByTestId("worker-chat-stream");
    expect(stream).toHaveTextContent("已完成第一版受击顿帧逻辑");
    const processRun = within(stream).getByTestId(
      "worker-process-run-pr-wse-think-1",
    );
    expect(processRun).toHaveTextContent("思考并编辑 src/combat.ts");
    expect(within(stream).queryByTestId("worker-tool-call-tc-combat-1")).toBeNull();
    await user.click(
      within(processRun).getByTestId("worker-process-toggle-pr-wse-think-1"),
    );
    expect(stream).toHaveTextContent("输入缓冲");
    const toolRow = within(stream).getByTestId("worker-tool-call-tc-combat-1");
    expect(toolRow).toHaveTextContent("src/combat.ts");

    // 5. Producer sends a direct message -> defaults to immediate interactive delivery (interrupt=true)
    const composerInput = within(canvasView).getByTestId("drawer-steer-input");
    await user.type(composerInput, "把受击顿帧调成 45ms，再柔和一点");
    await user.click(within(canvasView).getByTestId("drawer-steer-send"));

    await waitFor(() => {
      expect(sentPayloads).toHaveLength(1);
    });
    expect(sentPayloads[0]).toEqual({
      jobId: "tkt-combat",
      message: "把受击顿帧调成 45ms，再柔和一点",
      interrupt: true,
    });
    expect(stream).toHaveTextContent("把受击顿帧调成 45ms，再柔和一点");

    // 6. Real-time WebSocket `worker.stream` event updates delivery status & streams Worker reply immediately
    const ws = MockWebSocket.instances[MockWebSocket.instances.length - 1]!;
    ws.emitJson({
      type: "worker.stream",
      projectId: project.id,
      ticketId: "tkt-combat",
      assignmentId: "asg-tkt-combat-1",
      entry: {
        id: "wse-user-5",
        ticketId: "tkt-combat",
        assignmentId: "asg-tkt-combat-1",
        seq: 5,
        role: "user",
        kind: "user_prompt",
        subject: "human_reply",
        body: "把受击顿帧调成 45ms，再柔和一点",
        deliveryStatus: "delivered",
        triggerId: "steer-5",
        streaming: false,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      },
      ts: Date.now(),
    });
    ws.emitJson({
      type: "worker.stream",
      projectId: project.id,
      ticketId: "tkt-combat",
      assignmentId: "asg-tkt-combat-1",
      entry: {
        id: "wse-reply-live-6",
        ticketId: "tkt-combat",
        assignmentId: "asg-tkt-combat-1",
        seq: 6,
        role: "assistant",
        kind: "assistant_message",
        subject: "message",
        body: "收到！已将受击顿帧改为 45ms 并缓动衰减镜头微震。",
        streaming: false,
        createdAt: Date.now() + 100,
        updatedAt: Date.now() + 100,
      },
      ts: Date.now() + 100,
    });

    expect(
      await within(stream).findByText(
        /收到！已将受击顿帧改为 45ms 并缓动衰减镜头微震。/,
      ),
    ).toBeInTheDocument();

    // 7. Top meta strip and redundant raw-log/refresh/interrupt controls stay removed; bottom-left footer remains readable and sending stays direct
    expect(within(canvasView).queryByTestId("worker-canvas-meta-strip")).toBeNull();
    expect(within(canvasView).queryByTestId("drawer-raw-logs-toggle")).toBeNull();
    expect(within(canvasView).queryByTestId("drawer-steer-interrupt-toggle")).toBeNull();
    expect(within(canvasView).queryByRole("button", { name: "刷新" })).toBeNull();

    const statusStrip = within(canvasView).getByTestId("worker-session-status-strip");
    expect(statusStrip).toHaveTextContent("opencode2");

    await user.type(
      within(canvasView).getByTestId("drawer-steer-input"),
      "下一轮顺便补单测",
    );
    await user.click(within(canvasView).getByTestId("drawer-steer-send"));
    await waitFor(() => {
      expect(sentPayloads).toHaveLength(2);
    });
    expect(sentPayloads[1]).toEqual({
      jobId: "tkt-combat",
      message: "下一轮顺便补单测",
      interrupt: true,
    });

    // 8. Can also dock side-by-side into right inspector drawer ("停靠右侧栏") from topmost header and switch sibling Worker
    await user.click(screen.getByTestId("worker-canvas-dock-right"));
    const drawer = await screen.findByTestId("execution-inspector-drawer");
    expect(drawer).toHaveAttribute("data-docked", "true");
    expect(drawer).toHaveAttribute("data-inspector-scope", "task");
    const focusedWorker = await within(drawer).findByTestId(
      "drawer-focused-worker-view",
    );
    expect(
      await within(focusedWorker).findByTestId("worker-live-chat-panel"),
    ).toBeInTheDocument();

    // Running job Report pane (via ⋯ menu in compact RightDock) shows live Worker status + direct "进入实时会话" jump button
    expect(within(drawer).queryByTestId("task-header-open-report-tkt-combat")).toBeNull();
    await user.click(within(drawer).getByTestId("right-dock-more-menu-trigger"));
    await user.click(await screen.findByTestId("task-header-open-report-tkt-combat"));
    expect(
      await within(drawer).findByTestId("report-jump-live-worker-chat"),
    ).toBeInTheDocument();
    await user.click(within(drawer).getByTestId("report-jump-live-worker-chat"));

    // Navigate back to all Workers list via "全部 Worker" in shell ⋯ menu and switch into sibling Worker dialogue
    await user.click(within(drawer).getByTestId("right-dock-more-menu-trigger"));
    await user.click(await screen.findByTestId("drawer-back-to-worker-list"));
    expect(drawer).toHaveAttribute("data-inspector-scope", "project");
    expect(
      within(drawer).getByTestId("drawer-worker-card-tkt-art"),
    ).toBeInTheDocument();
    await user.click(within(drawer).getByTestId("drawer-worker-more-tkt-art"));
    await user.click(await screen.findByTestId("drawer-open-worker-chat-tkt-art"));
    expect(drawer).toHaveAttribute("data-inspector-scope", "task");
    expect(
      await within(drawer).findByTestId("drawer-focused-task-header"),
    ).toHaveTextContent("打磨技能图标质感与对比度");

    // Clicking shell [↗] promotes ONLY tkt-art's worker_session tab to Main-Canvas while preserving unrelated RightDock tabs (C5 / V-03)
    await user.click(await within(drawer).findByTestId("worker-pane-open-center"));
    await screen.findByTestId("worker-live-session-canvas");
    expect(screen.getByTestId("worker-session-breadcrumb")).toHaveTextContent(
      "打磨技能图标质感与对比度",
    );
    const remainingDock = screen.queryByTestId("execution-inspector-drawer");
    if (remainingDock) {
      expect(remainingDock).not.toHaveAttribute("data-active-pane-kind", "worker_session");
      expect(within(remainingDock).queryByTestId("drawer-focused-worker-view")).toBeNull();
    }

    // Clicking task segment in topmost breadcrumb exits Main-Canvas session back to Task Board cleanly
    await user.click(screen.getByTestId("worker-breadcrumb-task"));
    expect(
      await screen.findByTestId("project-task-kanban-board"),
    ).toBeInTheDocument();

    // 9. Switch back to Chat view -> TurnExecutionStatusCard task chip opens report drawer, chat button opens live canvas, AND progress capsule opens Worker (2)
    await user.click(screen.getByTestId("rail-nav-comm"));
    if (screen.queryByTestId("v1-nav-supervisor")) {
      await user.click(screen.getByTestId("v1-nav-supervisor"));
    }
    const turnWorkerChip = await screen.findByTestId(
      "turn-status-worker-chip-tkt-combat",
    );
    await user.click(turnWorkerChip);
    const statusReportDrawer = await screen.findByTestId(
      "execution-inspector-drawer",
    );
    expect(
      await within(statusReportDrawer).findByTestId("drawer-task-report-view"),
    ).toBeInTheDocument();
    await user.keyboard("{Control>}.{/Control}");
    await waitFor(() => {
      expect(screen.queryByTestId("execution-inspector-drawer")).toBeNull();
    });

    const turnWorkerChatBtn = await screen.findByTestId(
      "turn-status-worker-chat-tkt-combat",
    );
    await user.click(turnWorkerChatBtn);
    const turnWorkerDock = await screen.findByTestId("execution-inspector-drawer");
    await within(turnWorkerDock).findByTestId("drawer-focused-worker-view");
    await user.click(within(turnWorkerDock).getByTestId("worker-pane-open-center"));
    await screen.findByTestId("worker-live-session-canvas");
    expect(screen.getByTestId("worker-session-breadcrumb")).toHaveTextContent(
      "重构战斗受击顿帧与镜头微震",
    );
    await user.click(screen.getByTestId("worker-breadcrumb-project"));

    expect(screen.queryByTestId("progress-capsule-cap-live-1")).toBeNull();
    expect(screen.queryByTestId("supervisor-open-overview-dock")).toBeNull();
    fireEvent.keyDown(window, { key: "k", metaKey: true });
    const palette = await screen.findByTestId("command-palette-dialog");
    const projBoardItem = await within(palette).findByTestId("palette-item-proj-board-proj-worker-chat");
    fireEvent.mouseEnter(projBoardItem);
    fireEvent.keyDown(within(palette).getByRole("textbox"), { key: "Enter", ctrlKey: true });
    const reopenedDrawer = await screen.findByTestId("execution-inspector-drawer");
    expect(reopenedDrawer).toHaveAttribute("data-inspector-scope", "project");
    expect(
      within(reopenedDrawer).getByTestId("drawer-worker-card-tkt-combat"),
    ).toBeInTheDocument();
  });
});

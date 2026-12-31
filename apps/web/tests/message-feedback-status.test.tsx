import fs from "node:fs";
import path from "node:path";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Project, ServerToWebEvent, Skill, User } from "@gamestudio/protocol";
import { ProjectDispatcherChatView } from "../src/components/ProjectDispatcherChatView";
import type {
  DispatchMessage,
  ProjectDispatchState,
  ProjectDispatchThread,
  WorkerJob,
} from "../src/lib/api";
import {
  deriveTurnExecutionStatus,
  formatElapsedCompact,
  getWorkerJobStatusMeta,
  hasMatchingPersistedUserMessage,
  type PendingTurnRecord,
} from "../src/lib/dispatch-turn-status";
import { resetInvalidationBus } from "../src/lib/query/invalidation-bus";
import { StudioProvider } from "../src/lib/store";

class MockWebSocket {
  static instances: MockWebSocket[] = [];
  readyState = 0;
  onopen: ((ev: Event) => void) | null = null;
  onmessage: ((ev: MessageEvent) => void) | null = null;
  onerror: ((ev: Event) => void) | null = null;
  onclose: ((ev: CloseEvent) => void) | null = null;

  constructor(public readonly url: string) {
    MockWebSocket.instances.push(this);
    queueMicrotask(() => {
      this.readyState = 1;
      this.onopen?.(new Event("open"));
    });
  }

  send(): void {}

  close(): void {
    this.readyState = 3;
    this.onclose?.(new CloseEvent("close"));
  }

  emitEvent(event: ServerToWebEvent): void {
    this.onmessage?.(
      new MessageEvent("message", { data: JSON.stringify(event) }),
    );
  }
}

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason?: unknown) => void;
}

function createDeferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function createTestProject(now = 1_765_000_000_000): Project {
  return {
    id: "proj-feedback",
    slug: "feedback-game",
    name: "DemoProject",
    description: "测试消息即时反馈与执行状态",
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

function createTestThread(
  overrides: Partial<ProjectDispatchThread> = {},
): ProjectDispatchThread {
  const now = 1_765_000_000_000;
  return {
    projectId: "proj-feedback",
    orcaEnvironment: "local",
    orcaRepoId: "repo-1",
    orcaRepoPath: "/Volumes/FData/DemoProject",
    orcaRunId: "run-1",
    dispatcherAgent: "opencode2",
    dispatcherModel: "",
    effectiveDispatcherAgent: "opencode2",
    effectiveDispatcherModelLabel: "默认模型",
    status: "idle",
    activeGoal: "",
    latestDigest: "",
    lastError: null,
    interruptedTurn: null,
    compactionCount: 0,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function createTestUser(now = 1_765_000_000_000): User {
  return {
    id: "user-admin",
    username: "admin",
    displayName: "制作人",
    role: "admin",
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
}

function createDispatchState(
  overrides: Partial<ProjectDispatchState> = {},
): ProjectDispatchState {
  const skills: Skill[] = [];
  return {
    thread: createTestThread(),
    messages: [],
    jobs: [],
    skills,
    knowledgeCount: 0,
    ...overrides,
  };
}

interface HarnessOptions {
  initialDispatch?: ProjectDispatchState;
  onPostMessage?: (
    input: { text: string },
    init?: RequestInit,
  ) => Promise<Response> | Response;
}

function installChatFetchHarness(options: HarnessOptions = {}) {
  const now = 1_765_000_000_000;
  const project = createTestProject(now);
  const user = createTestUser(now);
  let dispatchState = options.initialDispatch ?? createDispatchState();
  const postCalls: Array<{ text: string }> = [];
  const recoverCalls: number[] = [];

  const fetchSpy = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async (input, init) => {
      const rawUrl = typeof input === "string" ? input : input.toString();
      const url = new URL(rawUrl, "http://localhost");
      const method = (init?.method ?? "GET").toUpperCase();
      const bodyText = typeof init?.body === "string" ? init.body : undefined;
      const body = bodyText ? (JSON.parse(bodyText) as Record<string, unknown>) : undefined;

      if (method === "GET" && url.pathname === "/api/auth/me") {
        return jsonResponse({ user, producerMemberId: "member-producer" });
      }
      if (method === "GET" && url.pathname === "/api/projects") {
        return jsonResponse({ projects: [project] });
      }
      if (method === "GET" && url.pathname === "/api/inbox") {
        return jsonResponse({ blockers: [], gates: [] });
      }
      if (method === "GET" && url.pathname === "/api/chats") {
        return jsonResponse({ items: [] });
      }
      if (method === "GET" && url.pathname === "/api/runners") {
        return jsonResponse({ runners: [] });
      }
      if (method === "GET" && url.pathname === "/api/locks") {
        return jsonResponse({ locks: [], waitQueue: [] });
      }
      if (method === "GET" && url.pathname === "/api/runner-tokens") {
        return jsonResponse({ tokens: [] });
      }
      if (method === "GET" && url.pathname === "/api/skills") {
        return jsonResponse({ skills: [] });
      }
      if (method === "GET" && url.pathname === "/api/roles") {
        return jsonResponse({ roles: [] });
      }
      if (method === "GET" && url.pathname === "/api/members") {
        return jsonResponse({ members: [] });
      }
      if (method === "GET" && url.pathname === "/api/workflows/templates") {
        return jsonResponse({ templates: [] });
      }
      if (method === "GET" && url.pathname === "/api/workflows/runs") {
        return jsonResponse({ runs: [] });
      }
      if (method === "GET" && url.pathname === "/api/discussions") {
        return jsonResponse({ discussions: [] });
      }
      if (method === "GET" && url.pathname === "/api/runtime/status") {
        return jsonResponse({
          status: {
            available: true,
            appRunning: true,
            reachable: true,
            driverName: "acp",
            runtimeId: "self-hosted-acp",
            appVersion: "2.1.0",
            hosts: [],
            agents: [
              { id: "opencode2", name: "OpenCode ACP", default: true },
              { id: "antigravity", name: "Antigravity ACP", default: false },
            ],
            providers: [],
            error: null,
          },
        });
      }
      if (method === "GET" && url.pathname === "/api/runtime/providers") {
        return jsonResponse({ driverName: "acp", providers: [] });
      }
      if (method === "GET" && url.pathname === "/api/studio/settings") {
        return jsonResponse({
          settings: {
            dispatcherAgent: "opencode2",
            dispatcherModel: "",
            workerAgent: "antigravity",
            workerModel: "",
            trustLevel: "key_decisions",
            maxAutoHealRounds: 2,
            updatedAt: now,
          },
        });
      }
      if (method === "GET" && url.pathname === "/api/dispatch/overview") {
        return jsonResponse({
          projects: [
            {
              projectId: project.id,
              projectName: project.name,
              slug: project.slug,
              engineType: project.engineType,
              status: dispatchState.thread.status,
              activeWorkersCount: dispatchState.jobs.filter((j) =>
                ["queued", "starting", "running"].includes(j.status),
              ).length,
              totalJobsCount: dispatchState.jobs.length,
              doneJobsCount: dispatchState.jobs.filter((j) => j.status === "done")
                .length,
              pendingDecisionCount: 0,
              activeGoal: dispatchState.thread.activeGoal,
              latestDigest: dispatchState.thread.latestDigest,
              repoPath: dispatchState.thread.orcaRepoPath,
              orcaEnvironment: dispatchState.thread.orcaEnvironment,
              dispatcherAgent: "opencode2",
              dispatcherModel: "",
              updatedAt: dispatchState.thread.updatedAt,
            },
          ],
          pendingDecisions: [],
          pendingEvolutionCount: 0,
          pendingEvolutions: [],
        });
      }
      if (
        method === "GET" &&
        url.pathname === `/api/projects/${project.id}/dag`
      ) {
        return jsonResponse({ tasks: [], dependencies: [] });
      }
      if (
        method === "GET" &&
        url.pathname === `/api/projects/${project.id}/dispatch`
      ) {
        return jsonResponse(dispatchState);
      }
      if (
        method === "POST" &&
        url.pathname === `/api/projects/${project.id}/dispatch/messages`
      ) {
        const text = typeof body?.text === "string" ? body.text : "";
        postCalls.push({ text });
        if (options.onPostMessage) {
          return options.onPostMessage({ text }, init);
        }
        const msgId = `msg-user-${postCalls.length}`;
        const userMessage: DispatchMessage = {
          id: msgId,
          projectId: project.id,
          role: "user",
          kind: "text",
          contentMd: text,
          payload: {},
          status: "sent",
          decisionChoice: null,
          createdAt: Date.now(),
          resolvedAt: null,
        };
        const updatedThread = {
          ...dispatchState.thread,
          status: "planning" as const,
          activeGoal: text,
          latestDigest: "已接收需求，正在进入总控调度队列",
          lastError: null,
          updatedAt: Date.now(),
        };
        dispatchState = {
          ...dispatchState,
          thread: updatedThread,
          messages: [...dispatchState.messages, userMessage],
        };
        return jsonResponse({ userMessage, thread: updatedThread }, 202);
      }
      if (
        method === "POST" &&
        url.pathname === `/api/projects/${project.id}/dispatch/recover`
      ) {
        recoverCalls.push(Date.now());
        const updatedThread = {
          ...dispatchState.thread,
          status: "planning" as const,
          lastError: null,
          interruptedTurn: null,
          updatedAt: Date.now(),
        };
        dispatchState = {
          ...dispatchState,
          thread: updatedThread,
        };
        return jsonResponse({ recovered: true, thread: updatedThread });
      }
      return jsonResponse({ error: "NOT_FOUND", message: url.pathname }, 404);
    });

  return {
    project,
    postCalls,
    recoverCalls,
    fetchSpy,
    setDispatchState(next: ProjectDispatchState) {
      dispatchState = next;
    },
    getDispatchState() {
      return dispatchState;
    },
  };
}

function renderChatView(props?: {
  sendRequestTimeoutMs?: number;
  planningTimeoutMs?: number;
}) {
  return render(
    <StudioProvider>
      <ProjectDispatcherChatView {...props} />
    </StudioProvider>,
  );
}

describe("Message send instant feedback & live execution status visibility (TDD)", () => {
  beforeEach(() => {
    window.localStorage.clear();
    resetInvalidationBus();
    Element.prototype.scrollIntoView = vi.fn();
    MockWebSocket.instances = [];
    vi.stubGlobal("WebSocket", MockWebSocket as unknown as typeof WebSocket);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("1. shows instant optimistic receipt and inline queue feedback at 0ms before backend responds", async () => {
    const deferredPost = createDeferred<Response>();
    const harness = installChatFetchHarness({
      onPostMessage: () => deferredPost.promise,
    });

    const user = userEvent.setup();
    renderChatView();

    const input = await screen.findByTestId("dispatch-chat-input");
    await user.type(input, "给主角加一个冲刺无敌帧");
    await user.click(screen.getByTestId("dispatch-chat-send"));

    // 后端尚未返回 202 之前，界面必须立刻出现可见接收反馈并清空输入框
    expect((screen.getByTestId("dispatch-chat-input") as HTMLTextAreaElement).value).toBe("");
    expect(screen.getByTestId("dispatch-chat-send")).toBeDisabled();

    const optimisticBubble = screen.getByTestId("optimistic-user-message");
    expect(optimisticBubble).toHaveTextContent("给主角加一个冲刺无敌帧");

    const receiptBadge = screen.getByTestId("message-receipt-badge");
    expect(receiptBadge).toHaveAttribute("data-receipt-state", "sending");
    expect(receiptBadge).toHaveTextContent(/已发出|已接收|队列/);

    const statusCard = screen.getByTestId("message-execution-status");
    expect(statusCard).toHaveAttribute("data-stage", "received");
    expect(statusCard).toHaveTextContent(/已收到|已进入|队列/);

    // 清理未决请求以便卸载
    const userMsg: DispatchMessage = {
      id: "msg-u-1",
      projectId: harness.project.id,
      role: "user",
      kind: "text",
      contentMd: "给主角加一个冲刺无敌帧",
      payload: {},
      status: "sent",
      decisionChoice: null,
      createdAt: Date.now(),
      resolvedAt: null,
    };
    const nextThread = createTestThread({
      status: "planning",
      activeGoal: "给主角加一个冲刺无敌帧",
      latestDigest: "已接收需求，正在进入总控调度队列",
    });
    harness.setDispatchState(
      createDispatchState({ thread: nextThread, messages: [userMsg] }),
    );
    await act(async () => {
      deferredPost.resolve(jsonResponse({ userMessage: userMsg, thread: nextThread }, 202));
    });
    await waitFor(() => {
      expect(screen.getByTestId("message-execution-status")).toHaveAttribute(
        "data-stage",
        "planning",
      );
    });
  });

  it("2. transitions seamlessly across received -> planning -> working -> completed without duplicating user message", async () => {
    const deferredPost = createDeferred<Response>();
    const harness = installChatFetchHarness({
      onPostMessage: () => deferredPost.promise,
    });
    const user = userEvent.setup();
    renderChatView();

    const input = await screen.findByTestId("dispatch-chat-input");
    await user.type(input, "实现三消连击计分与结算动画");
    await user.click(screen.getByTestId("dispatch-chat-send"));

    expect(screen.getByTestId("message-execution-status")).toHaveAttribute(
      "data-stage",
      "received",
    );

    const userMsg: DispatchMessage = {
      id: "msg-u-flow",
      projectId: harness.project.id,
      role: "user",
      kind: "text",
      contentMd: "实现三消连击计分与结算动画",
      payload: {},
      status: "sent",
      decisionChoice: null,
      createdAt: Date.now(),
      resolvedAt: null,
    };
    const planningThread = createTestThread({
      status: "planning",
      activeGoal: "实现三消连击计分与结算动画",
      latestDigest: "总控已接管，正在分析需求与规划任务",
    });
    harness.setDispatchState(
      createDispatchState({ thread: planningThread, messages: [userMsg] }),
    );

    await act(async () => {
      deferredPost.resolve(
        jsonResponse({ userMessage: userMsg, thread: planningThread }, 202),
      );
    });

    await waitFor(() => {
      expect(screen.getByTestId("message-execution-status")).toHaveAttribute(
        "data-stage",
        "planning",
      );
    });
    expect(screen.queryByTestId("optimistic-user-message")).toBeNull();
    expect(screen.getAllByText("实现三消连击计分与结算动画")).toHaveLength(1);
    expect(screen.getByTestId("message-receipt-badge")).toHaveAttribute(
      "data-receipt-state",
      "accepted",
    );
    expect(screen.getByTestId("coordinator-planning-indicator")).toHaveTextContent(
      /正在分析需求与规划任务/,
    );

    // 推进到 working：总控派出 2 个子代理（1 running + 1 queued）
    const now = Date.now();
    const jobsWorking: WorkerJob[] = [
      {
        id: "job-tech-1",
        projectId: harness.project.id,
        dispatchMessageId: "msg-cap-1",
        orcaEnvironment: "local",
        orcaRunId: "run-1",
        orcaDispatchId: "disp-1",
        taskTitle: "实现连击计分",
        roleLabel: "技术",
        agentId: "antigravity",
        modelId: null,
        effectiveModelLabel: "默认模型",
        modelTier: "t2",
        worktreeMode: "current",
        skillIds: [],
        specMd: "",
        dependsOnJobIds: [],
        attemptNo: 1,
        maxAutoHealRounds: 2,
        status: "running",
        lastError: null,
        resultSummary: null,
        previewUrl: null,
        createdAt: now,
        updatedAt: now,
        finishedAt: null,
      },
      {
        id: "job-qa-1",
        projectId: harness.project.id,
        dispatchMessageId: "msg-cap-1",
        orcaEnvironment: "local",
        orcaRunId: "run-1",
        orcaDispatchId: null,
        taskTitle: "自动化回归验证",
        roleLabel: "QA",
        agentId: "antigravity",
        modelId: null,
        effectiveModelLabel: "默认模型",
        modelTier: "t1",
        worktreeMode: "current",
        skillIds: [],
        specMd: "",
        dependsOnJobIds: ["job-tech-1"],
        attemptNo: 1,
        maxAutoHealRounds: 2,
        status: "queued",
        lastError: null,
        resultSummary: null,
        previewUrl: null,
        createdAt: now,
        updatedAt: now,
        finishedAt: null,
      },
    ];
    const capsuleMsg: DispatchMessage = {
      id: "msg-cap-1",
      projectId: harness.project.id,
      role: "dispatcher",
      kind: "progress_capsule",
      contentMd: "已调起 2 个专业 Agent 协同执行中…",
      payload: {
        totalJobs: 2,
        dispatcherAgent: "opencode2",
        dispatcherModelLabel: "默认模型",
        jobs: jobsWorking.map((j) => ({
          id: j.id,
          taskTitle: j.taskTitle,
          roleLabel: j.roleLabel,
          status: j.status,
          agentId: j.agentId,
        })),
      },
      status: "sent",
      decisionChoice: null,
      createdAt: now + 1,
      resolvedAt: null,
    };
    harness.setDispatchState(
      createDispatchState({
        thread: createTestThread({ status: "working", activeGoal: "实现三消连击计分与结算动画" }),
        messages: [userMsg, capsuleMsg],
        jobs: jobsWorking,
      }),
    );

    await act(async () => {
      MockWebSocket.instances[0]?.emitEvent({
        type: "dispatch.updated",
        projectId: harness.project.id,
        ts: Date.now(),
      });
    });

    await waitFor(() => {
      expect(screen.getByTestId("message-execution-status")).toHaveAttribute(
        "data-stage",
        "working",
      );
    });
    expect(screen.queryByTestId("progress-capsule-msg-cap-1")).toBeNull();
    expect(screen.getByTestId("message-execution-status")).toHaveTextContent(
      /执行中|进行中/,
    );
    expect(
      screen.getByTestId("turn-status-worker-chip-job-tech-1"),
    ).toHaveTextContent("执行中");
    expect(
      screen.getByTestId("turn-status-worker-chip-job-qa-1"),
    ).toHaveTextContent("排队中");

    // 推进到 completed：new_outcome
    const jobsDone = jobsWorking.map((j) => ({
      ...j,
      status: "done" as const,
      finishedAt: Date.now(),
    }));
    const outcomeMsg: DispatchMessage = {
      id: "msg-out-1",
      projectId: harness.project.id,
      role: "dispatcher",
      kind: "outcome_card",
      contentMd: "已完成连击计分与回归验证。",
      payload: { capsuleMessageId: "msg-cap-1" },
      status: "sent",
      decisionChoice: null,
      createdAt: now + 2,
      resolvedAt: null,
    };
    harness.setDispatchState(
      createDispatchState({
        thread: createTestThread({ status: "new_outcome" }),
        messages: [userMsg, capsuleMsg, outcomeMsg],
        jobs: jobsDone,
      }),
    );

    await act(async () => {
      MockWebSocket.instances[0]?.emitEvent({
        type: "dispatch.updated",
        projectId: harness.project.id,
        ts: Date.now(),
      });
    });

    await waitFor(() => {
      expect(screen.getByTestId("message-execution-status")).toHaveAttribute(
        "data-stage",
        "completed",
      );
    });
    expect(screen.getByTestId("message-execution-status")).toHaveTextContent("已完成");
  });

  it("3. marks turn completed when dispatcher replies directly with idle thread status", async () => {
    const harness = installChatFetchHarness();
    const user = userEvent.setup();
    renderChatView();

    const input = await screen.findByTestId("dispatch-chat-input");
    await user.type(input, "当前项目进度如何");
    await user.click(screen.getByTestId("dispatch-chat-send"));

    await waitFor(() => {
      expect(screen.getByTestId("message-execution-status")).toHaveAttribute(
        "data-stage",
        "planning",
      );
    });

    const cur = harness.getDispatchState();
    const replyMsg: DispatchMessage = {
      id: "msg-reply-direct",
      projectId: harness.project.id,
      role: "dispatcher",
      kind: "text",
      contentMd: "当前已完成基础玩法，暂无阻塞任务。",
      payload: {},
      status: "sent",
      decisionChoice: null,
      createdAt: Date.now(),
      resolvedAt: null,
    };
    harness.setDispatchState({
      ...cur,
      thread: createTestThread({ status: "idle", latestDigest: "已完成答复" }),
      messages: [...cur.messages, replyMsg],
    });

    await act(async () => {
      MockWebSocket.instances[0]?.emitEvent({
        type: "dispatch.updated",
        projectId: harness.project.id,
        ts: Date.now(),
      });
    });

    await waitFor(() => {
      expect(screen.getByTestId("message-execution-status")).toHaveAttribute(
        "data-stage",
        "completed",
      );
    });
    expect(screen.getByTestId("message-execution-status")).toHaveTextContent("已完成");
  });

  it("4. shows failed status with working retry and restore-draft actions when send fails", async () => {
    let attempt = 0;
    const harness = installChatFetchHarness({
      onPostMessage: ({ text }) => {
        attempt += 1;
        if (attempt === 1) {
          return jsonResponse(
            { error: "INTERNAL_ERROR", message: "调度网关暂时不可用" },
            500,
          );
        }
        const userMessage: DispatchMessage = {
          id: "msg-retry-ok",
          projectId: "proj-feedback",
          role: "user",
          kind: "text",
          contentMd: text,
          payload: {},
          status: "sent",
          decisionChoice: null,
          createdAt: Date.now(),
          resolvedAt: null,
        };
        const thread = createTestThread({
          status: "planning",
          activeGoal: text,
        });
        harness.setDispatchState(
          createDispatchState({ thread, messages: [userMessage] }),
        );
        return jsonResponse({ userMessage, thread }, 202);
      },
    });

    const user = userEvent.setup();
    renderChatView();

    const input = await screen.findByTestId("dispatch-chat-input");
    await user.type(input, "增加冰冻防御塔");
    await user.click(screen.getByTestId("dispatch-chat-send"));

    await waitFor(() => {
      expect(screen.getByTestId("message-execution-status")).toHaveAttribute(
        "data-stage",
        "failed",
      );
    });
    expect(screen.getByTestId("message-execution-status")).toHaveTextContent(
      "调度网关暂时不可用",
    );
    expect(screen.getByTestId("message-receipt-badge")).toHaveAttribute(
      "data-receipt-state",
      "failed",
    );

    const retryBtn = screen.getByTestId("retry-send-message-button");
    expect(screen.getByTestId("restore-failed-draft-button")).toBeInTheDocument();
    await user.click(retryBtn);

    await waitFor(() => {
      expect(harness.postCalls).toHaveLength(2);
      expect(harness.postCalls[1]?.text).toBe("增加冰冻防御塔");
      expect(screen.getByTestId("message-execution-status")).toHaveAttribute(
        "data-stage",
        "planning",
      );
    });

    // 校验“恢复到输入框”入口（在再次失败场景下可取回草稿）
    attempt = 0;
    const nextInput = screen.getByTestId("dispatch-chat-input");
    // 回到 idle 才能发送下一条
    harness.setDispatchState(
      createDispatchState({
        thread: createTestThread({ status: "idle" }),
        messages: harness.getDispatchState().messages,
      }),
    );
    await act(async () => {
      MockWebSocket.instances[0]?.emitEvent({
        type: "dispatch.updated",
        projectId: harness.project.id,
        ts: Date.now(),
      });
    });
    await waitFor(() => {
      expect(nextInput).toBeEnabled();
    });
    await user.type(nextInput, "第二条需要恢复草稿的消息");
    await waitFor(() => {
      expect(screen.getByTestId("dispatch-chat-send")).toBeEnabled();
    });
    await user.click(screen.getByTestId("dispatch-chat-send"));
    await waitFor(() => {
      expect(screen.getByTestId("message-execution-status")).toHaveAttribute(
        "data-stage",
        "failed",
      );
    });
    await user.click(screen.getByTestId("restore-failed-draft-button"));
    expect((screen.getByTestId("dispatch-chat-input") as HTMLTextAreaElement).value).toBe(
      "第二条需要恢复草稿的消息",
    );
  });

  it("5. shows timeout state and retry action for both hung send requests and backend coordinator timeout", async () => {
    let allowSuccess = false;
    const harness = installChatFetchHarness({
      onPostMessage: ({ text }, init) => {
        if (!allowSuccess) {
          return new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener("abort", () => {
              const abortErr = new Error("Aborted");
              abortErr.name = "AbortError";
              reject(abortErr);
            });
          });
        }
        const userMessage: DispatchMessage = {
          id: "msg-after-timeout",
          projectId: "proj-feedback",
          role: "user",
          kind: "text",
          contentMd: text,
          payload: {},
          status: "sent",
          decisionChoice: null,
          createdAt: Date.now(),
          resolvedAt: null,
        };
        const thread = createTestThread({ status: "planning", activeGoal: text });
        harness.setDispatchState(
          createDispatchState({ thread, messages: [userMessage] }),
        );
        return jsonResponse({ userMessage, thread }, 202);
      },
    });

    const user = userEvent.setup();
    const { unmount } = renderChatView({ sendRequestTimeoutMs: 40 });

    const input = await screen.findByTestId("dispatch-chat-input");
    await user.type(input, "超时重试测试消息");
    await user.click(screen.getByTestId("dispatch-chat-send"));

    await waitFor(() => {
      expect(screen.getByTestId("message-execution-status")).toHaveAttribute(
        "data-stage",
        "timeout",
      );
    });
    expect(screen.getByTestId("message-receipt-badge")).toHaveAttribute(
      "data-receipt-state",
      "timeout",
    );

    allowSuccess = true;
    await user.click(screen.getByTestId("retry-send-message-button"));
    await waitFor(() => {
      expect(screen.getByTestId("message-execution-status")).toHaveAttribute(
        "data-stage",
        "planning",
      );
    });

    unmount();

    // Case B: 后端总控超时（thread.status === "error", lastError 含 timed out）
    const now = Date.now();
    const backendTimeoutHarness = installChatFetchHarness({
      initialDispatch: createDispatchState({
        thread: createTestThread({
          status: "error",
          lastError: "Coordinator turn timed out before returning a reply",
          interruptedTurn: { userInput: "帮我生成战斗结算面板", startedAt: now - 180_000 },
        }),
        messages: [
          {
            id: "msg-u-timeout",
            projectId: "proj-feedback",
            role: "user",
            kind: "text",
            contentMd: "帮我生成战斗结算面板",
            payload: {},
            status: "sent",
            decisionChoice: null,
            createdAt: now - 180_000,
            resolvedAt: null,
          },
          {
            id: "msg-err-timeout",
            projectId: "proj-feedback",
            role: "system",
            kind: "error",
            contentMd:
              "总控调度暂时遇到障碍：Coordinator turn timed out before returning a reply",
            payload: { error: "Coordinator turn timed out before returning a reply" },
            status: "sent",
            decisionChoice: null,
            createdAt: now - 1_000,
            resolvedAt: null,
          },
        ],
      }),
    });

    renderChatView();
    const timeoutCard = await screen.findByTestId("message-execution-status");
    expect(timeoutCard).toHaveAttribute("data-stage", "timeout");
    expect(timeoutCard).toHaveTextContent(/超时/);

    const recoverRetryBtn = screen.getByTestId("retry-send-message-button");
    await user.click(recoverRetryBtn);
    await waitFor(() => {
      expect(backendTimeoutHarness.recoverCalls).toHaveLength(1);
      expect(screen.getByTestId("message-execution-status")).toHaveAttribute(
        "data-stage",
        "planning",
      );
    });
  });

  it("6. validates pure status helpers, --gs-* token usage, and prefers-reduced-motion contract", () => {
    expect(formatElapsedCompact(400)).toBe("<1s");
    expect(formatElapsedCompact(12_400)).toBe("12s");
    expect(formatElapsedCompact(75_000)).toBe("1m 15s");

    expect(getWorkerJobStatusMeta("running").label).toBe("执行中");
    expect(getWorkerJobStatusMeta("queued").label).toBe("排队中");
    expect(getWorkerJobStatusMeta("done").label).toBe("已完成");
    expect(getWorkerJobStatusMeta("failed").label).toBe("失败");

    const pending: PendingTurnRecord = {
      clientId: "c-1",
      projectId: "proj-feedback",
      text: "测试消息",
      sentAt: 1000,
      deliveryState: "accepted",
      confirmedMessageId: "m-2",
      baselineLatestMessageId: "m-1",
      errorMessage: null,
      completedAt: null,
    };
    const messages: DispatchMessage[] = [
      {
        id: "m-1",
        projectId: "proj-feedback",
        role: "user",
        kind: "text",
        contentMd: "旧消息",
        payload: {},
        status: "sent",
        decisionChoice: null,
        createdAt: 500,
        resolvedAt: null,
      },
      {
        id: "m-2",
        projectId: "proj-feedback",
        role: "user",
        kind: "text",
        contentMd: "测试消息",
        payload: {},
        status: "sent",
        decisionChoice: null,
        createdAt: 1005,
        resolvedAt: null,
      },
    ];
    expect(hasMatchingPersistedUserMessage(messages, pending)?.id).toBe("m-2");

    const planningStatus = deriveTurnExecutionStatus({
      thread: createTestThread({ status: "planning" }),
      messages,
      jobs: [],
      pendingTurn: pending,
      nowMs: 25_000,
      planningTimeoutMs: 120_000,
      activeAgent: "opencode2",
      effectiveModelLabel: "默认模型",
    });
    expect(planningStatus?.stage).toBe("planning");
    expect(planningStatus?.isPlanningCompat).toBe(true);
    expect(planningStatus?.detail).toContain("正在分析需求与规划任务");

    const cssPath = path.resolve(__dirname, "../src/styles/message-feedback.css");
    const css = fs.readFileSync(cssPath, "utf8");
    expect(css).toContain("@media (prefers-reduced-motion: reduce)");
    expect(css).toContain("--gs-");
    expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
  });
});

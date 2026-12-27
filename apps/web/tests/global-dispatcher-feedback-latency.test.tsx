import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Project, ServerToWebEvent, User } from "@gamestudio/protocol";
import { StudioGlobalDispatcherChatView } from "../src/components/StudioGlobalDispatcherChatView";
import type {
  StudioGlobalDispatchMessage,
  StudioGlobalDispatchState,
  StudioGlobalThread,
} from "../src/lib/api";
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

function createDeferred<T>() {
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

function makeUser(now = 1_765_200_000_000): User {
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
    createdAt: now,
  };
}

function makeProjects(now = 1_765_200_000_000): Project[] {
  return [
    {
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
    },
  ];
}

function makeGlobalThread(
  overrides: Partial<StudioGlobalThread> = {},
): StudioGlobalThread {
  const now = 1_765_200_000_000;
  return {
    id: "global",
    dispatcherAgent: "opencode2",
    dispatcherModel: "opencode-go/deepseek-v4.1-flash",
    effectiveDispatcherAgent: "opencode2",
    effectiveDispatcherModel: "opencode-go/deepseek-v4.1-flash",
    effectiveDispatcherModelLabel: "deepseek-v4.1-flash",
    status: "idle",
    activeGoal: "",
    latestDigest: "",
    lastError: null,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function installGlobalChatHarness(options: {
  initialState?: StudioGlobalDispatchState;
  onPostGlobalMessage?: (
    body: { text: string; targetProjectIds: string[] },
    init?: RequestInit,
  ) => Promise<Response> | Response;
} = {}) {
  const now = 1_765_200_000_000;
  const user = makeUser(now);
  const projects = makeProjects(now);
  const postCalls: Array<{ text: string; targetProjectIds: string[] }> = [];

  let globalState: StudioGlobalDispatchState = options.initialState ?? {
    thread: makeGlobalThread(),
    messages: [],
    messagePagination: {
      totalCount: 0,
      hasMoreOlder: false,
      hasMoreNewer: false,
      oldestCursor: null,
      newestCursor: null,
    },
    userMessageOutline: [],
    activeTickets: [],
  };

  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const rawUrl = typeof input === "string" ? input : input.toString();
    const url = new URL(rawUrl, "http://localhost");
    const method = (init?.method ?? "GET").toUpperCase();
    const body =
      typeof init?.body === "string"
        ? (JSON.parse(init.body) as Record<string, unknown>)
        : undefined;

    if (method === "GET" && url.pathname === "/api/auth/me") {
      return jsonResponse({ user, producerMemberId: "member-producer" });
    }
    if (method === "GET" && url.pathname === "/api/projects") {
      return jsonResponse({ projects });
    }
    if (method === "GET" && url.pathname === "/api/dispatch/overview") {
      return jsonResponse({
        projects: [],
        pendingDecisions: [],
        pendingEvolutionCount: 0,
        pendingEvolutions: [],
        globalThread: {
          status: globalState.thread.status,
          activeGoal: globalState.thread.activeGoal,
          latestDigest: globalState.thread.latestDigest,
          pendingDecisionCount: 0,
          updatedAt: globalState.thread.updatedAt,
        },
      });
    }
    if (method === "GET" && url.pathname === "/api/dispatch/global") {
      return jsonResponse(globalState);
    }
    if (method === "POST" && url.pathname === "/api/dispatch/global/messages") {
      const text = typeof body?.text === "string" ? body.text : "";
      const targetProjectIds = Array.isArray(body?.targetProjectIds)
        ? (body.targetProjectIds as string[])
        : [];
      postCalls.push({ text, targetProjectIds });
      if (options.onPostGlobalMessage) {
        return options.onPostGlobalMessage({ text, targetProjectIds }, init);
      }
      const userMessage: StudioGlobalDispatchMessage = {
        id: `gmsg-u-${postCalls.length}`,
        role: "user",
        kind: "text",
        contentMd: text,
        payload: {},
        targetProjectIds,
        linkedProjectId: null,
        linkedProjectMessageId: null,
        status: "sent",
        decisionChoice: null,
        createdAt: Date.now(),
        resolvedAt: null,
      };
      const thread = makeGlobalThread({
        status: "planning",
        activeGoal: text,
        latestDigest: "已接收跨项目调度指令，正在分配处理",
        updatedAt: Date.now(),
      });
      globalState = {
        ...globalState,
        thread,
        messages: [...globalState.messages, userMessage],
      };
      return jsonResponse({ userMessage, thread }, 202);
    }
    if (method === "GET" && url.pathname === "/api/runtime/status") {
      return jsonResponse({
        status: {
          available: true,
          appRunning: true,
          reachable: true,
          driverName: "acp",
          runtimeId: "acp",
          appVersion: "2.1.0",
          hosts: [],
          agents: [],
          providers: [],
        },
      });
    }
    if (method === "GET" && url.pathname === "/api/studio/settings") {
      return jsonResponse({
        settings: {
          dispatcherAgent: "opencode2",
          dispatcherModel: "opencode-go/deepseek-v4.1-flash",
          workerAgent: "antigravity",
          workerModel: "",
          trustLevel: "key_decisions",
          maxAutoHealRounds: 2,
        },
      });
    }
    return jsonResponse({ items: [], blockers: [], gates: [], runners: [], locks: [], waitQueue: [], tokens: [], skills: [], roles: [], members: [], templates: [], runs: [], discussions: [] });
  });

  return {
    postCalls,
    getState: () => globalState,
    setState: (next: StudioGlobalDispatchState) => {
      globalState = next;
    },
  };
}

describe("StudioGlobalDispatcherChatView 0ms feedback & live planning status (TDD)", () => {
  beforeEach(() => {
    window.localStorage.clear();
    Element.prototype.scrollIntoView = vi.fn();
    MockWebSocket.instances = [];
    vi.stubGlobal("WebSocket", MockWebSocket as unknown as typeof WebSocket);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("1. shows 0ms optimistic user bubble, receipt badge, and execution status card before 202 resolves", async () => {
    const deferred = createDeferred<Response>();
    const harness = installGlobalChatHarness({
      onPostGlobalMessage: () => deferred.promise,
    });

    const user = userEvent.setup();
    render(
      <StudioProvider>
        <StudioGlobalDispatcherChatView />
      </StudioProvider>,
    );

    const input = await screen.findByTestId("global-dispatch-chat-input");
    await user.click(screen.getByTestId("global-attach-trigger-btn"));
    await user.click(await screen.findByTestId("global-chat-mention-trigger"));
    const popover = await screen.findByTestId("global-project-mention-popover");
    await user.click(popover.querySelector('[data-testid="global-mention-option-proj-gs"]')!);

    await user.type(input, "请修复通用总控消息延迟");
    await user.click(screen.getByTestId("global-dispatch-send-btn"));

    // Immediately BEFORE 202 arrives:
    expect(
      (screen.getByTestId("global-dispatch-chat-input") as HTMLTextAreaElement).value,
    ).toBe("");
    expect(screen.getByTestId("global-dispatch-send-btn")).toBeDisabled();

    const optimistic = screen.getByTestId("optimistic-user-message");
    expect(optimistic).toHaveTextContent("请修复通用总控消息延迟");
    expect(optimistic).toHaveTextContent("@GameStudio");

    const badge = screen.getByTestId("message-receipt-badge");
    expect(badge).toHaveAttribute("data-receipt-state", "sending");

    const statusCard = screen.getByTestId("message-execution-status");
    expect(statusCard).toHaveAttribute("data-stage", "received");

    // Cleanly resolve deferred request
    const userMsg: StudioGlobalDispatchMessage = {
      id: "gmsg-u-1",
      role: "user",
      kind: "text",
      contentMd: "请修复通用总控消息延迟",
      payload: {},
      targetProjectIds: ["proj-gs"],
      linkedProjectId: null,
      linkedProjectMessageId: null,
      status: "sent",
      decisionChoice: null,
      createdAt: Date.now(),
      resolvedAt: null,
    };
    const nextThread = makeGlobalThread({
      status: "planning",
      activeGoal: "请修复通用总控消息延迟",
      latestDigest: "已接收跨项目调度指令，正在分配处理",
    });
    harness.setState({
      ...harness.getState(),
      thread: nextThread,
      messages: [userMsg],
    });
    await act(async () => {
      deferred.resolve(jsonResponse({ userMessage: userMsg, thread: nextThread }, 202));
    });

    await waitFor(() => {
      expect(screen.getByTestId("message-execution-status")).toHaveAttribute(
        "data-stage",
        "planning",
      );
    });
  });

  it("2. transitions across received -> planning (live digest updates) -> completed without duplicating user bubbles", async () => {
    const deferred = createDeferred<Response>();
    const harness = installGlobalChatHarness({
      onPostGlobalMessage: () => deferred.promise,
    });
    const user = userEvent.setup();
    render(
      <StudioProvider>
        <StudioGlobalDispatcherChatView />
      </StudioProvider>,
    );

    const input = await screen.findByTestId("global-dispatch-chat-input");
    await user.type(input, "查询 GameStudio 状态");
    await user.click(screen.getByTestId("global-dispatch-send-btn"));

    expect(screen.getByTestId("message-execution-status")).toHaveAttribute(
      "data-stage",
      "received",
    );

    const userMsg: StudioGlobalDispatchMessage = {
      id: "gmsg-u-2",
      role: "user",
      kind: "text",
      contentMd: "查询 GameStudio 状态",
      payload: {},
      targetProjectIds: [],
      linkedProjectId: null,
      linkedProjectMessageId: null,
      status: "sent",
      decisionChoice: null,
      createdAt: Date.now(),
      resolvedAt: null,
    };
    const planningThread = makeGlobalThread({
      status: "planning",
      latestDigest: "已接收跨项目调度指令，正在分配处理",
    });
    harness.setState({
      ...harness.getState(),
      thread: planningThread,
      messages: [userMsg],
    });

    await act(async () => {
      deferred.resolve(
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
    expect(screen.getAllByText("查询 GameStudio 状态")).toHaveLength(1);
    expect(screen.getByTestId("message-receipt-badge")).toHaveAttribute(
      "data-receipt-state",
      "accepted",
    );

    // Push live phase update via WebSocket
    harness.setState({
      ...harness.getState(),
      thread: makeGlobalThread({
        status: "planning",
        latestDigest: "通用总控正在查阅「GameStudio」账本…",
      }),
    });
    await act(async () => {
      MockWebSocket.instances[0]?.emitEvent({
        type: "studio_dispatch.updated",
        scope: "global",
        ts: Date.now(),
      });
    });

    await waitFor(() => {
      expect(screen.getByTestId("message-execution-status")).toHaveTextContent(
        "通用总控正在查阅「GameStudio」账本…",
      );
    });

    // Push coordinator reply -> converges to completed
    const replyMsg: StudioGlobalDispatchMessage = {
      id: "gmsg-reply-1",
      role: "dispatcher",
      kind: "text",
      contentMd: "GameStudio 当前一切正常，94/94 套件通过。",
      payload: {},
      targetProjectIds: ["proj-gs"],
      linkedProjectId: null,
      linkedProjectMessageId: null,
      status: "sent",
      decisionChoice: null,
      createdAt: Date.now(),
      resolvedAt: null,
    };
    harness.setState({
      ...harness.getState(),
      thread: makeGlobalThread({ status: "idle", latestDigest: "已完成" }),
      messages: [userMsg, replyMsg],
    });
    await act(async () => {
      MockWebSocket.instances[0]?.emitEvent({
        type: "studio_dispatch.updated",
        scope: "global",
        ts: Date.now(),
      });
    });

    await waitFor(() => {
      expect(
        screen.getByText("GameStudio 当前一切正常，94/94 套件通过。"),
      ).toBeInTheDocument();
      expect(screen.getByTestId("message-execution-status")).toHaveAttribute(
        "data-stage",
        "completed",
      );
    });
  });

  it("3. shows timeout & failure recovery actions (retry, restore draft, refresh) in global chat", async () => {
    let allowSuccess = false;
    const harness = installGlobalChatHarness({
      onPostGlobalMessage: ({ text }, init) => {
        if (!allowSuccess) {
          return new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener("abort", () => {
              const err = new Error("Aborted");
              err.name = "AbortError";
              reject(err);
            });
          });
        }
        const userMessage: StudioGlobalDispatchMessage = {
          id: "gmsg-retry-ok",
          role: "user",
          kind: "text",
          contentMd: text,
          payload: {},
          targetProjectIds: [],
          linkedProjectId: null,
          linkedProjectMessageId: null,
          status: "sent",
          decisionChoice: null,
          createdAt: Date.now(),
          resolvedAt: null,
        };
        const thread = makeGlobalThread({ status: "planning" });
        harness.setState({
          ...harness.getState(),
          thread,
          messages: [userMessage],
        });
        return jsonResponse({ userMessage, thread }, 202);
      },
    });

    const user = userEvent.setup();
    render(
      <StudioProvider>
        <StudioGlobalDispatcherChatView sendRequestTimeoutMs={40} />
      </StudioProvider>,
    );

    const input = await screen.findByTestId("global-dispatch-chat-input");
    await user.type(input, "超时重发验证消息");
    await user.click(screen.getByTestId("global-dispatch-send-btn"));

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
    expect(screen.getByTestId("retry-send-message-button")).toBeInTheDocument();
    expect(screen.getByTestId("restore-failed-draft-button")).toBeInTheDocument();
    expect(screen.queryByTestId("refresh-dispatch-status-button")).toBeNull();

    // Restore draft check -> puts failed text back in composer
    await user.click(screen.getByTestId("restore-failed-draft-button"));
    expect(
      (screen.getByTestId("global-dispatch-chat-input") as HTMLTextAreaElement).value,
    ).toBe("超时重发验证消息");

    // Re-send from composer -> fails/times out again, then use retry button
    await user.click(screen.getByTestId("global-dispatch-send-btn"));
    await waitFor(() => {
      expect(screen.getByTestId("retry-send-message-button")).toBeInTheDocument();
    });

    allowSuccess = true;
    await user.click(screen.getByTestId("retry-send-message-button"));
    await waitFor(() => {
      expect(harness.postCalls).toHaveLength(3);
      expect(screen.getByTestId("message-execution-status")).toHaveAttribute(
        "data-stage",
        "planning",
      );
    });
  });
});

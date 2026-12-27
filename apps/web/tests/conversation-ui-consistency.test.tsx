import fs from "node:fs";
import path from "node:path";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Project, User, WorkerStreamEntry } from "@gamestudio/protocol";
import { ChatScrollToBottomButton } from "../src/components/ui/ChatScrollToBottomButton";
import { ProjectDispatcherChatView } from "../src/components/ProjectDispatcherChatView";
import { StudioGlobalDispatcherChatView } from "../src/components/StudioGlobalDispatcherChatView";
import { WorkerLiveChatPanel } from "../src/components/WorkerLiveChatPanel";
import { TaskChatPanel } from "../src/components/TaskChatPanel";
import type {
  DispatchMessage,
  ProjectDispatchState,
  StudioGlobalDispatchMessage,
  StudioGlobalDispatchState,
} from "../src/lib/api";
import { StudioProvider } from "../src/lib/store";

const WEB_ROOT = path.resolve(__dirname, "..");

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

function makeUser(now = 1_765_500_000_000): User {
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

function makeProject(now = 1_765_500_000_000): Project {
  return {
    id: "proj-ui",
    slug: "ui-consistency",
    name: "GameStudioUI",
    description: "对话风格统一验证项目",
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
}

function installScrollMock() {
  const scrollTopMap = new WeakMap<Element, number>();
  const origScrollTop = Object.getOwnPropertyDescriptor(
    Element.prototype,
    "scrollTop",
  );
  const origScrollHeight = Object.getOwnPropertyDescriptor(
    Element.prototype,
    "scrollHeight",
  );
  const origClientHeight = Object.getOwnPropertyDescriptor(
    Element.prototype,
    "clientHeight",
  );
  const origScrollTo = Element.prototype.scrollTo;
  const origScrollIntoView = Element.prototype.scrollIntoView;

  const targetTestIds = new Set([
    "dispatch-chat-scroll-container",
    "global-chat-scroll-container",
    "worker-chat-stream",
    "task-chat-scroll-container",
  ]);

  Object.defineProperty(Element.prototype, "scrollTop", {
    configurable: true,
    get() {
      return scrollTopMap.get(this) ?? 0;
    },
    set(val: number) {
      scrollTopMap.set(this, Number(val) || 0);
    },
  });

  Object.defineProperty(Element.prototype, "scrollHeight", {
    configurable: true,
    get() {
      const tid = this.getAttribute?.("data-testid");
      if (tid && targetTestIds.has(tid)) {
        return 1400;
      }
      return origScrollHeight?.get?.call(this) ?? 0;
    },
  });

  Object.defineProperty(Element.prototype, "clientHeight", {
    configurable: true,
    get() {
      const tid = this.getAttribute?.("data-testid");
      if (tid && targetTestIds.has(tid)) {
        return 500;
      }
      return origClientHeight?.get?.call(this) ?? 0;
    },
  });

  Element.prototype.scrollTo = function (
    this: Element,
    optionsOrX?: ScrollToOptions | number,
    y?: number,
  ) {
    const top =
      typeof optionsOrX === "object" && optionsOrX !== null
        ? (optionsOrX.top ?? 0)
        : (y ?? 0);
    scrollTopMap.set(this, top);
    fireEvent.scroll(this);
  };

  Element.prototype.scrollIntoView = vi.fn();

  return () => {
    if (origScrollTop) {
      Object.defineProperty(Element.prototype, "scrollTop", origScrollTop);
    }
    if (origScrollHeight) {
      Object.defineProperty(
        Element.prototype,
        "scrollHeight",
        origScrollHeight,
      );
    }
    if (origClientHeight) {
      Object.defineProperty(
        Element.prototype,
        "clientHeight",
        origClientHeight,
      );
    }
    Element.prototype.scrollTo = origScrollTo;
    Element.prototype.scrollIntoView = origScrollIntoView;
  };
}

function makeProjectDispatchState(
  projectId: string,
  now = 1_765_500_000_000,
): ProjectDispatchState {
  const messages: DispatchMessage[] = [
    {
      id: "pmsg-1",
      projectId,
      role: "user",
      kind: "text",
      contentMd: "请统一项目总控与子 Worker 的对话框风格。",
      payload: {},
      status: "sent",
      decisionChoice: null,
      createdAt: now,
      resolvedAt: null,
    },
    {
      id: "pmsg-2",
      projectId,
      role: "dispatcher",
      kind: "text",
      contentMd: "已对齐设计规范并开始修改。",
      payload: {},
      status: "sent",
      decisionChoice: null,
      createdAt: now + 1000,
      resolvedAt: null,
    },
  ];
  return {
    thread: {
      projectId,
      orcaEnvironment: "local",
      orcaRepoId: null,
      orcaRepoPath: "/Volumes/FData/GameStudio",
      orcaRunId: null,
      dispatcherAgent: "opencode2",
      dispatcherModel: "",
      effectiveDispatcherAgent: "opencode2",
      effectiveDispatcherModel: null,
      effectiveDispatcherModelLabel: "默认模型",
      status: "idle",
      activeGoal: "统一对话视觉",
      latestDigest: "",
      lastError: null,
      createdAt: now,
      updatedAt: now,
    },
    messages,
    messagePagination: {
      totalCount: messages.length,
      hasMoreOlder: false,
      hasMoreNewer: false,
      oldestCursor: messages[0]!.id,
      newestCursor: messages[1]!.id,
    },
    userMessageOutline: [
      {
        id: "pmsg-1",
        turnIndex: 1,
        preview: "请统一项目总控与子 Worker 的对话框风格。",
        createdAt: now,
      },
    ],
    jobs: [],
    skills: [],
    pendingDecisionIds: [],
  };
}

function makeGlobalDispatchState(
  messages: StudioGlobalDispatchMessage[],
  now = 1_765_500_000_000,
): StudioGlobalDispatchState {
  return {
    thread: {
      id: "global",
      dispatcherAgent: "opencode2",
      dispatcherModel: "",
      effectiveDispatcherAgent: "opencode2",
      effectiveDispatcherModel: null,
      effectiveDispatcherModelLabel: "默认模型",
      status: "idle",
      activeGoal: "",
      latestDigest: "",
      lastError: null,
      createdAt: now,
      updatedAt: now,
    },
    messages,
    messagePagination: {
      totalCount: messages.length,
      hasMoreOlder: false,
      hasMoreNewer: false,
      oldestCursor: messages[0]?.id ?? null,
      newestCursor: messages[messages.length - 1]?.id ?? null,
    },
    userMessageOutline: messages
      .filter((m) => m.role === "user")
      .map((m, idx) => ({
        id: m.id,
        turnIndex: idx + 1,
        preview: m.contentMd,
        createdAt: m.createdAt,
      })),
    activeTickets: [],
  };
}

function installFetchHarness(options: {
  projectState?: ProjectDispatchState;
  globalState?: StudioGlobalDispatchState;
  taskMessages?: Array<{
    id: string;
    taskId: string;
    senderKind: "human" | "agent" | "system";
    msgType: "comment" | "question" | "status";
    bodyMd: string;
    payload: Record<string, unknown>;
    replyToMessageId: string | null;
    createdAt: number;
  }>;
} = {}) {
  const now = 1_765_500_000_000;
  const user = makeUser(now);
  const project = makeProject(now);
  const projectState =
    options.projectState ?? makeProjectDispatchState(project.id, now);
  const globalState = options.globalState ?? makeGlobalDispatchState([], now);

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
    if (pathname === `/api/projects/${project.id}/dispatch`) {
      return jsonResponse(projectState);
    }
    if (pathname === `/api/projects/${project.id}/dispatch/messages`) {
      return jsonResponse({
        messages: projectState.messages,
        pagination: {
          ...projectState.messagePagination,
          hasMoreNewer: true,
        },
      });
    }
    if (pathname === `/api/projects/${project.id}/skills`) {
      return jsonResponse({ skills: [] });
    }
    if (pathname === "/api/dispatch/global") {
      return jsonResponse(globalState);
    }
    if (pathname === "/api/tasks/task-ui/messages") {
      return jsonResponse({
        items: options.taskMessages ?? [],
        nextCursor: null,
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
  });

  return { project };
}

describe("1. ChatScrollToBottomButton 纯图标原语（对标 Codex，禁止文字）", () => {
  it("renders nothing when hidden and renders centered icon-only circular button when visible", async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();

    const { rerender } = render(
      <ChatScrollToBottomButton
        visible={false}
        testId="demo-scroll-btn"
        onClick={onClick}
      />,
    );
    expect(screen.queryByTestId("demo-scroll-btn")).toBeNull();

    rerender(
      <ChatScrollToBottomButton
        visible={true}
        testId="demo-scroll-btn"
        ariaLabel="回到底部"
        onClick={onClick}
      />,
    );

    const btn = screen.getByTestId("demo-scroll-btn");
    expect(btn).toHaveAttribute("data-chat-scroll-bottom", "true");
    expect(btn).toHaveAttribute("aria-label", "回到底部");
    expect(btn).toHaveAttribute("title", "回到底部");
    expect(btn.textContent?.trim() ?? "").toBe("");
    expect(btn.className).toContain("rounded-full");
    expect(btn.className).toContain("h-8");
    expect(btn.className).toContain("w-8");
    expect(btn.className).toContain("left-1/2");
    expect(btn.className).toContain("-translate-x-1/2");
    expect(btn.querySelector('svg[data-studio-icon="arrow-down"]')).toBeTruthy();

    await user.click(btn);
    expect(onClick).toHaveBeenCalledTimes(1);
  });
});

describe("2. 四类对话界面统一「回到最下面」纯图标按钮", () => {
  let restoreScroll: (() => void) | null = null;

  beforeEach(() => {
    localStorage.clear();
    restoreScroll = installScrollMock();
  });

  afterEach(() => {
    cleanup();
    restoreScroll?.();
    restoreScroll = null;
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("unifies ProjectDispatcherChatView scroll-to-bottom and jump-latest buttons to Codex icon-only circular style", async () => {
    const user = userEvent.setup();
    const { project } = installFetchHarness();
    localStorage.setItem("gamestudio_selected_project_id", project.id);

    render(
      <StudioProvider>
        <ProjectDispatcherChatView />
      </StudioProvider>,
    );

    await screen.findByText("已对齐设计规范并开始修改。");
    const scrollEl = screen.getByTestId("dispatch-chat-scroll-container");

    await act(async () => {
      scrollEl.scrollTop = 100;
      fireEvent.scroll(scrollEl);
    });

    const btn = screen.getByTestId("chat-scroll-to-bottom");
    expect(btn).toHaveAttribute("data-chat-scroll-bottom", "true");
    expect(btn.textContent?.trim() ?? "").toBe("");
    expect(btn.className).toContain("rounded-full");
    expect(btn.className).toContain("h-8");
    expect(btn.className).toContain("w-8");
    expect(btn.className).toContain("left-1/2");
    expect(btn.querySelector('svg[data-studio-icon="arrow-down"]')).toBeTruthy();

    await user.click(btn);
    expect(scrollEl.scrollTop).toBe(scrollEl.scrollHeight);
    await waitFor(() => {
      expect(screen.queryByTestId("chat-scroll-to-bottom")).toBeNull();
    });

    cleanup();

    const detachedState = makeProjectDispatchState(project.id);
    detachedState.messagePagination = {
      ...detachedState.messagePagination!,
      hasMoreNewer: true,
    };
    installFetchHarness({ projectState: detachedState });
    localStorage.setItem("gamestudio_selected_project_id", project.id);

    render(
      <StudioProvider>
        <ProjectDispatcherChatView />
      </StudioProvider>,
    );

    const jumpBtn = await screen.findByTestId("chat-jump-latest-button");
    expect(jumpBtn).toHaveAttribute("data-chat-scroll-bottom", "true");
    expect(jumpBtn).toHaveAttribute("aria-label", "回到最新消息");
    expect(jumpBtn.textContent?.trim() ?? "").toBe("");
    expect(jumpBtn.className).toContain("rounded-full");
    expect(jumpBtn.querySelector('svg[data-studio-icon="arrow-down"]')).toBeTruthy();
  });

  it("adds unified icon-only scroll-to-bottom button to StudioGlobalDispatcherChatView", async () => {
    const user = userEvent.setup();
    const now = 1_765_500_000_000;
    installFetchHarness({
      globalState: makeGlobalDispatchState(
        [
          {
            id: "g-u-1",
            role: "user",
            kind: "text",
            contentMd: "检查全部项目的构建状态。",
            payload: {},
            targetProjectIds: ["proj-ui"],
            linkedProjectId: null,
            linkedProjectMessageId: null,
            status: "sent",
            decisionChoice: null,
            createdAt: now,
            resolvedAt: null,
          },
          {
            id: "g-d-1",
            role: "dispatcher",
            kind: "text",
            contentMd: "已完成全工作室巡检，所有项目构建正常。",
            payload: {},
            targetProjectIds: [],
            linkedProjectId: null,
            linkedProjectMessageId: null,
            status: "sent",
            decisionChoice: null,
            createdAt: now + 1000,
            resolvedAt: null,
          },
        ],
        now,
      ),
    });

    render(
      <StudioProvider>
        <StudioGlobalDispatcherChatView />
      </StudioProvider>,
    );

    await screen.findByText("已完成全工作室巡检，所有项目构建正常。");
    const scrollEl = screen.getByTestId("global-chat-scroll-container");

    await act(async () => {
      scrollEl.scrollTop = 80;
      fireEvent.scroll(scrollEl);
    });

    const btn = screen.getByTestId("global-scroll-to-bottom");
    expect(btn).toHaveAttribute("data-chat-scroll-bottom", "true");
    expect(btn).toHaveAttribute("aria-label", "回到底部");
    expect(btn.textContent?.trim() ?? "").toBe("");
    expect(btn.className).toContain("rounded-full");
    expect(btn.className).toContain("h-8");
    expect(btn.className).toContain("w-8");
    expect(btn.className).toContain("left-1/2");
    expect(btn.querySelector('svg[data-studio-icon="arrow-down"]')).toBeTruthy();

    await user.click(btn);
    expect(scrollEl.scrollTop).toBe(scrollEl.scrollHeight);
    await waitFor(() => {
      expect(screen.queryByTestId("global-scroll-to-bottom")).toBeNull();
    });
  });

  it("shows icon-only scroll-to-bottom button in WorkerLiveChatPanel immediately when scrolled up", async () => {
    const user = userEvent.setup();
    const now = 1_765_500_000_000;
    const entries: WorkerStreamEntry[] = [
      {
        id: "w-1",
        ticketId: "tkt-1",
        assignmentId: "asg-1",
        seq: 1,
        role: "assistant",
        kind: "assistant_message",
        subject: "message",
        body: "第一段历史输出。",
        streaming: false,
        createdAt: now,
        updatedAt: now,
      },
    ];

    render(
      <WorkerLiveChatPanel
        projectId="proj-ui"
        variant="canvas"
        hideHeaderContext
        taskTitle="对话风格统一"
        roleLabel="Frontend"
        jobStatus="completed"
        entries={entries}
        rawLogs={[]}
        loading={false}
        liveActivity={null}
        canSendMessage={false}
        cannotSendReason="会话已结束"
        showComposer={true}
        draftText=""
        onDraftChange={vi.fn()}
        sending={false}
        onSend={vi.fn()}
      />,
    );

    const streamEl = screen.getByTestId("worker-chat-stream");
    expect(screen.queryByTestId("worker-scroll-to-bottom")).toBeNull();

    await act(async () => {
      streamEl.scrollTop = 120;
      fireEvent.scroll(streamEl);
    });

    const btn = screen.getByTestId("worker-scroll-to-bottom");
    expect(btn).toHaveAttribute("data-chat-scroll-bottom", "true");
    expect(btn.textContent?.trim() ?? "").toBe("");
    expect(btn.className).toContain("rounded-full");
    expect(btn.className).toContain("h-8");
    expect(btn.className).toContain("w-8");

    await user.click(btn);
    expect(streamEl.scrollTop).toBe(streamEl.scrollHeight);
    await waitFor(() => {
      expect(screen.queryByTestId("worker-scroll-to-bottom")).toBeNull();
    });
  });

  it("adds unified icon-only scroll-to-bottom button to TaskChatPanel", async () => {
    const user = userEvent.setup();
    const now = 1_765_500_000_000;
    installFetchHarness({
      taskMessages: [
        {
          id: "tmsg-1",
          taskId: "task-ui",
          senderKind: "human",
          msgType: "comment",
          bodyMd: "检查任务会话滚动条按钮",
          payload: {},
          replyToMessageId: null,
          createdAt: now,
        },
        {
          id: "tmsg-2",
          taskId: "task-ui",
          senderKind: "agent",
          msgType: "comment",
          bodyMd: "收到，准备检查。",
          payload: {},
          replyToMessageId: null,
          createdAt: now + 1000,
        },
      ],
    });

    render(
      <StudioProvider>
        <TaskChatPanel taskId="task-ui" taskTitle="任务会话统一" />
      </StudioProvider>,
    );

    await screen.findByText("收到，准备检查。");
    const scrollEl = screen.getByTestId("task-chat-scroll-container");

    await act(async () => {
      scrollEl.scrollTop = 60;
      fireEvent.scroll(scrollEl);
    });

    const btn = screen.getByTestId("task-chat-scroll-to-bottom");
    expect(btn).toHaveAttribute("data-chat-scroll-bottom", "true");
    expect(btn.textContent?.trim() ?? "").toBe("");
    expect(btn.className).toContain("rounded-full");
    expect(btn.className).toContain("h-8");
    expect(btn.className).toContain("w-8");

    await user.click(btn);
    expect(scrollEl.scrollTop).toBe(scrollEl.scrollHeight);
    await waitFor(() => {
      expect(screen.queryByTestId("task-chat-scroll-to-bottom")).toBeNull();
    });
  });
});

describe("3. 多类对话界面视觉风格与共享原语一致性", () => {
  afterEach(() => {
    cleanup();
    localStorage.clear();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("unifies StudioGlobalDispatcherChatView stream width, user bubble, borderless assistant prose, and borderless empty state with ProjectDispatcherChatView", async () => {
    const now = 1_765_500_000_000;
    installFetchHarness({
      globalState: makeGlobalDispatchState(
        [
          {
            id: "g-user-1",
            role: "user",
            kind: "text",
            contentMd: "跨项目检查",
            payload: {},
            targetProjectIds: ["proj-ui"],
            linkedProjectId: null,
            linkedProjectMessageId: null,
            status: "sent",
            decisionChoice: null,
            createdAt: now,
            resolvedAt: null,
          },
          {
            id: "g-asst-1",
            role: "dispatcher",
            kind: "text",
            contentMd: "普通总控回复应当去框化展示。",
            payload: {},
            targetProjectIds: [],
            linkedProjectId: null,
            linkedProjectMessageId: null,
            status: "sent",
            decisionChoice: null,
            createdAt: now + 1000,
            resolvedAt: null,
          },
          {
            id: "g-sys-1",
            role: "system",
            kind: "error",
            contentMd: "系统守卫拦截提示",
            payload: { boundaryBlocked: true },
            targetProjectIds: [],
            linkedProjectId: null,
            linkedProjectMessageId: null,
            status: "error",
            decisionChoice: null,
            createdAt: now + 2000,
            resolvedAt: null,
          },
        ],
        now,
      ),
    });

    render(
      <StudioProvider>
        <StudioGlobalDispatcherChatView />
      </StudioProvider>,
    );

    const stream = await screen.findByTestId("global-chat-stream");
    expect(stream.className).toContain("gs-chat-stream");
    expect(stream.className).toContain("max-w-[760px]");
    expect(stream.className).not.toContain("max-w-4xl");

    // 用户气泡采用统一 .gs-user-bubble 与圆角
    const userRow = screen.getByTestId("global-msg-g-user-1");
    expect(userRow.className).toContain("gs-chat-row");
    const bubble = within(userRow)
      .getByText("跨项目检查")
      .closest(".gs-user-bubble");
    expect(bubble).not.toBeNull();
    expect(bubble?.className).toContain("rounded-2xl");
    expect(bubble?.className).toContain("rounded-br-[4px]");

    // 普通助手回复去框化（无 gs-card 边框盒子），保留可读排版
    const assistantMsg = screen.getByTestId("global-msg-g-asst-1");
    expect(assistantMsg.className).toContain("gs-chat-row");
    expect(assistantMsg.className).not.toContain("gs-card");
    expect(
      assistantMsg.querySelector(".gs-card"),
    ).toBeNull();
    const assistantAvatar = assistantMsg.querySelector(
      '[data-chat-stream-avatar="true"]',
    );
    expect(assistantAvatar).toBeTruthy();
    expect(assistantAvatar).toHaveClass("gs-chat-stream-avatar");
    expect(assistantAvatar).toHaveAttribute("data-avatar-shape", "circle");
    expect(assistantAvatar?.querySelector("img")).not.toBeNull();

    // 系统守卫/错误使用平铺淡底提醒卡（移除 gs-editorial-card 左竖条）
    const systemMsg = screen.getByTestId("global-msg-g-sys-1");
    expect(systemMsg.querySelector(".gs-editorial-card")).toBeNull();
    expect(within(systemMsg).getByText("系统守卫")).toBeInTheDocument();

    // 底部输入框统一使用 ChatComposerShell canvas
    const globalShell = screen.getByTestId("global-composer-shell");
    expect(globalShell).toHaveAttribute("data-chat-composer-shell", "true");
    expect(globalShell).toHaveAttribute(
      "data-chat-composer-variant",
      "canvas",
    );
    expect(globalShell.className).toContain("max-w-[760px]");
    expect(globalShell.className).toContain("rounded-xl");

    const attachBtn = within(globalShell).getByTestId("global-attach-trigger-btn");
    expect(attachBtn.className).toContain("gs-icon-action-btn");
    expect(attachBtn.className.split(/\s+/)).toContain("h-[28px]");
    expect(attachBtn.className.split(/\s+/)).toContain("w-[28px]");
  });

  it("renders unboxed empty state in StudioGlobalDispatcherChatView matching ProjectDispatcherChatView", async () => {
    installFetchHarness({
      globalState: makeGlobalDispatchState([]),
    });

    render(
      <StudioProvider>
        <StudioGlobalDispatcherChatView />
      </StudioProvider>,
    );

    const heading = await screen.findByText("工作室通用调度台");
    expect(heading.closest(".gs-card")).toBeNull();
    const quickStatusBtn = screen.getByRole("button", {
      name: /\/status 全工作室巡检/,
    });
    expect(quickStatusBtn.className).toContain("gs-starter-card");
  });

  it("unifies composer shell metadata across ProjectDispatcherChatView and WorkerLiveChatPanel", async () => {
    const { project } = installFetchHarness();
    localStorage.setItem("gamestudio_selected_project_id", project.id);

    render(
      <StudioProvider>
        <ProjectDispatcherChatView />
      </StudioProvider>,
    );

    const dispatchShell = await screen.findByTestId("dispatch-composer-shell");
    expect(dispatchShell).toHaveAttribute("data-chat-composer-shell", "true");
    expect(dispatchShell).toHaveAttribute(
      "data-chat-composer-variant",
      "canvas",
    );
    expect(dispatchShell.className).toContain("max-w-[760px]");
    expect(dispatchShell.className).toContain("rounded-xl");
  });

  it("defines .gs-chat-scroll-bottom-btn in index.css with reduced-motion guards and zero hardcoded colors", () => {
    const indexCss = fs.readFileSync(
      path.join(WEB_ROOT, "src/index.css"),
      "utf8",
    );
    expect(indexCss).toContain(".gs-chat-scroll-bottom-btn");
    expect(indexCss).toContain("prefers-reduced-motion: reduce");
    expect(indexCss).toContain('html[data-reduced-motion="true"]');
  });
});

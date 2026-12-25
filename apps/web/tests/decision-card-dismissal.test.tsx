import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Project, ServerToWebEvent, User } from "@gamestudio/protocol";
import { ProjectDispatcherChatView } from "../src/components/ProjectDispatcherChatView";
import { QuickTriageView } from "../src/components/QuickTriageView";
import type {
  DispatchMessage,
  DispatchOverview,
  ProjectDispatchState,
  ProjectDispatchThread,
} from "../src/lib/api";
import { StudioProvider } from "../src/lib/store";
import {
  clearWorkspaceSnapshots,
  readCachedProjectDispatch,
  readWorkspaceSnapshot,
  writeCachedProjectDispatch,
} from "../src/lib/workspace-snapshot";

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

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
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
    updatedAt: now,
  };
}

function createTestProject(now = 1_765_000_000_000): Project {
  return {
    id: "proj-dismiss",
    slug: "dismiss-game",
    name: "DismissGame",
    description: "决策卡消退与状态同步测试项目",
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

function setupMockServer(opts: {
  messages: DispatchMessage[];
  paginateLimit?: number;
}) {
  const now = 1_765_000_000_000;
  const user = createTestUser(now);
  const project = createTestProject(now);
  const messages = opts.messages.map((m) => ({ ...m }));

  const thread: ProjectDispatchThread = {
    projectId: project.id,
    status: messages.some(
      (m) => m.kind === "decision_card" && m.status === "pending_decision",
    )
      ? "needs_you"
      : "idle",
    orcaEnvironment: "local",
    orcaRepoId: "repo-1",
    orcaRepoPath: "/Volumes/FData/GameStudio",
    orcaRunId: "run-1",
    dispatcherAgent: "antigravity",
    dispatcherModel: "gemini-2.5-pro",
    activeGoal: "测试决策卡消退",
    latestDigest: "等待处理",
    lastError: null,
    createdAt: now,
    updatedAt: now,
  };

  const buildOverview = (): DispatchOverview => {
    const pending = messages.filter(
      (m) => m.kind === "decision_card" && m.status === "pending_decision",
    );
    return {
      projects: [
        {
          projectId: project.id,
          projectName: project.name,
          slug: project.slug,
          engineType: project.engineType,
          status: pending.length > 0 ? "needs_you" : "idle",
          activeWorkersCount: 0,
          totalJobsCount: 0,
          doneJobsCount: 0,
          pendingDecisionCount: pending.length,
          activeGoal: thread.activeGoal,
          latestDigest: thread.latestDigest,
          repoPath: thread.orcaRepoPath,
          dispatcherAgent: "antigravity",
          dispatcherModel: "gemini-2.5-pro",
          updatedAt: Date.now(),
        },
      ],
      pendingDecisions: pending.map((m) => ({
        messageId: m.id,
        projectId: project.id,
        projectName: project.name,
        title: String(m.payload.title ?? "总控需要你的确认"),
        question: String(m.payload.question ?? m.contentMd),
        options: Array.isArray(m.payload.options)
          ? (m.payload.options as Array<{ id: string; label: string }>)
          : [],
        createdAt: m.createdAt,
      })),
      pendingEvolutionCount: 0,
      pendingEvolutions: [],
    };
  };

  let overviewFetchCount = 0;

  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url,
        "http://localhost:3900",
      );
      const method = (init?.method ?? "GET").toUpperCase();
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;

      if (url.pathname === "/api/auth/me") return jsonResponse({ user });
      if (url.pathname === "/api/projects") return jsonResponse({ projects: [project] });
      if (url.pathname === "/api/runners") return jsonResponse({ runners: [] });
      if (url.pathname === "/api/skills") return jsonResponse({ skills: [] });
      if (url.pathname === "/api/inbox") return jsonResponse({ blockers: [], gates: [] });
      if (url.pathname === "/api/runtime/status") {
        return jsonResponse({
          status: {
            mode: "acp",
            available: true,
            runtimeLabel: "ACP",
            defaultProviderId: "antigravity",
            providers: [],
          },
        });
      }
      if (url.pathname === "/api/runtime/providers") {
        return jsonResponse({ providers: [], fetchedAt: now });
      }
      if (url.pathname === "/api/studio/settings") {
        return jsonResponse({
          settings: {
            dispatcherAgent: "antigravity",
            dispatcherModel: "gemini-2.5-pro",
            workerAgent: "antigravity",
            workerModel: "gemini-2.5-pro",
            trustLevel: "key_decisions",
            maxAutoHealRounds: 2,
            fastPathEnabled: true,
            tierT1Model: "",
            tierT2Model: "",
            tierT3Model: "",
            dailyBudgetUsd: 50,
            workerStallTimeoutSec: 300,
            evolutionMode: "approval_required",
            maxConcurrentWorkers: 4,
            mergeAutoL0: true,
            mergeStrategy: "no_ff",
          },
        });
      }
      if (url.pathname === "/api/dispatch/overview") {
        overviewFetchCount += 1;
        return jsonResponse(buildOverview());
      }
      if (
        method === "GET" &&
        url.pathname === `/api/projects/${project.id}/dispatch`
      ) {
        const limit = opts.paginateLimit ?? 30;
        const tail = messages.slice(-limit);
        const state: ProjectDispatchState = {
          thread,
          messages: tail,
          jobs: [],
          skills: [],
          pendingDecisionIds: messages
            .filter(
              (m) =>
                m.kind === "decision_card" && m.status === "pending_decision",
            )
            .map((m) => m.id),
          messagePagination: {
            totalCount: messages.length,
            hasMoreOlder: messages.length > tail.length,
            hasMoreNewer: false,
            oldestCursor: tail[0]?.id ?? null,
            newestCursor: tail[tail.length - 1]?.id ?? null,
          },
          userMessageOutline: messages
            .filter((m) => m.role === "user")
            .map((m, idx) => ({
              id: m.id,
              turnIndex: idx + 1,
              preview: m.contentMd,
              createdAt: m.createdAt,
            })),
        };
        return jsonResponse(state);
      }
      if (
        method === "GET" &&
        url.pathname === `/api/projects/${project.id}/dispatch/messages`
      ) {
        const aroundId = url.searchParams.get("aroundMessageId");
        const beforeCursor = url.searchParams.get("beforeCursor");
        const limit = Number(url.searchParams.get("limit") ?? "30");
        let slice: DispatchMessage[] = [];
        if (aroundId) {
          const idx = messages.findIndex((m) => m.id === aroundId);
          const start = Math.max(0, idx - Math.floor(limit / 2));
          slice = messages.slice(start, start + limit);
        } else if (beforeCursor) {
          const idx = messages.findIndex((m) => m.id === beforeCursor);
          const start = Math.max(0, idx - limit);
          slice = messages.slice(start, Math.max(0, idx));
        } else {
          slice = messages.slice(-limit);
        }
        const firstIdx = slice.length > 0 ? messages.findIndex((m) => m.id === slice[0]!.id) : -1;
        const lastIdx = slice.length > 0 ? messages.findIndex((m) => m.id === slice[slice.length - 1]!.id) : -1;
        return jsonResponse({
          messages: slice,
          pagination: {
            totalCount: messages.length,
            hasMoreOlder: firstIdx > 0,
            hasMoreNewer: lastIdx >= 0 && lastIdx < messages.length - 1,
            oldestCursor: slice[0]?.id ?? null,
            newestCursor: slice[slice.length - 1]?.id ?? null,
          },
        });
      }
      if (
        method === "GET" &&
        url.pathname === `/api/projects/${project.id}/dispatch/trace`
      ) {
        return jsonResponse({
          projectId: project.id,
          selectedBatchId: null,
          batches: [],
          nodes: [],
          edges: [],
          events: [],
        });
      }
      if (
        method === "GET" &&
        url.pathname === `/api/projects/${project.id}/knowledge`
      ) {
        return jsonResponse({ projectId: project.id, files: [], totalCount: 0 });
      }
      if (
        method === "GET" &&
        url.pathname === `/api/projects/${project.id}/dag`
      ) {
        return jsonResponse({ tasks: [], edges: [] });
      }
      if (
        method === "POST" &&
        /^\/api\/projects\/[^/]+\/dispatch\/decisions\/[^/]+\/resolve$/.test(
          url.pathname,
        )
      ) {
        const messageId = decodeURIComponent(url.pathname.split("/")[6] ?? "");
        const payload = (body ?? {}) as Record<string, unknown>;
        const choice = typeof payload.choice === "string" ? payload.choice.trim() : "";
        const freeText = typeof payload.freeText === "string" ? payload.freeText.trim() : "";
        const summary = choice && freeText ? `${choice}（${freeText}）` : choice || freeText;
        const target = messages.find((m) => m.id === messageId);
        if (target) {
          target.status = "resolved";
          target.decisionChoice = summary;
          target.resolvedAt = Date.now();
        }
        thread.status = "planning";
        return jsonResponse({ message: target ?? null, thread });
      }
      return jsonResponse({});
    }),
  );

  return {
    project,
    messages,
    getOverviewFetchCount: () => overviewFetchCount,
  };
}

describe("Decision card dismissal, superseded rendering & snapshot sync", () => {
  beforeEach(() => {
    MockWebSocket.instances = [];
    vi.stubGlobal("WebSocket", MockWebSocket);
    window.localStorage.clear();
    clearWorkspaceSnapshots();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("renders superseded decision_card as closed/non-interactive without reply controls", async () => {
    const now = 1_765_000_000_000;
    setupMockServer({
      messages: [
        {
          id: "msg-superseded-1",
          projectId: "proj-dismiss",
          role: "dispatcher",
          kind: "decision_card",
          contentMd: "请提供 GitHub 用户名",
          payload: {
            title: "总控需要你的确认",
            question: "请提供 GitHub 用户名",
            options: [{ id: "opt_1", label: "回复用户名" }],
            supersededReason: "已由后续对话处理",
          },
          status: "superseded",
          decisionChoice: null,
          createdAt: now,
          resolvedAt: now + 5000,
        },
      ],
    });

    render(
      <StudioProvider>
        <ProjectDispatcherChatView />
      </StudioProvider>,
    );

    const card = await screen.findByTestId("decision-card-msg-superseded-1");
    // Superseded card MUST NOT render interactive input or submit button!
    expect(
      within(card).queryByTestId("decision-input-msg-superseded-1"),
    ).not.toBeInTheDocument();
    expect(
      within(card).queryByTestId("decision-submit-msg-superseded-1"),
    ).not.toBeInTheDocument();
    expect(within(card).getByText(/已由后续对话处理/)).toBeInTheDocument();
  });

  it("immediately dismisses an older decision_card resolved while viewing older loaded pages (>30 msgs back)", async () => {
    const now = 1_765_000_000_000;
    const msgs: DispatchMessage[] = [
      {
        id: "msg-old-dec",
        projectId: "proj-dismiss",
        role: "dispatcher",
        kind: "decision_card",
        contentMd: "历史待确认问题",
        payload: {
          title: "总控需要你的确认",
          question: "历史待确认问题",
          options: [{ id: "opt_1", label: "确认执行" }],
        },
        status: "pending_decision",
        decisionChoice: null,
        createdAt: now,
        resolvedAt: null,
      },
    ];
    // Add 35 newer messages so msg-old-dec is outside the latest 30-message tail!
    for (let i = 1; i <= 35; i += 1) {
      msgs.push({
        id: `msg-newer-${i}`,
        projectId: "proj-dismiss",
        role: i % 2 === 1 ? "user" : "dispatcher",
        kind: "text",
        contentMd: `后续消息 #${i}`,
        payload: {},
        status: "sent",
        decisionChoice: null,
        createdAt: now + i * 1000,
        resolvedAt: null,
      });
    }

    setupMockServer({ messages: msgs, paginateLimit: 30 });
    const user = userEvent.setup();

    render(
      <StudioProvider>
        <ProjectDispatcherChatView />
      </StudioProvider>,
    );

    // Load older messages so msg-old-dec is visible in the viewport (outside latest 30 tail)
    const loadOlderBtn = await screen.findByTestId("chat-load-older-button");
    await user.click(loadOlderBtn);

    const card = await screen.findByTestId("decision-card-msg-old-dec");
    const confirmBtn = within(card).getByRole("button", { name: "确认执行" });
    await user.click(confirmBtn);

    // Must immediately transition to resolved and remove reply controls even though msg-old-dec is outside tail!
    await waitFor(() => {
      expect(
        within(card).queryByTestId("decision-input-msg-old-dec"),
      ).not.toBeInTheDocument();
      expect(within(card).getByText(/已回复：确认执行/)).toBeInTheDocument();
    });
  });

  it("immediately removes resolved card from QuickTriageView AND persists clean snapshot/dispatch cache so it never resurrects", async () => {
    const now = 1_765_000_000_000;
    const decMsg: DispatchMessage = {
      id: "msg-triage-persist",
      projectId: "proj-dismiss",
      role: "dispatcher",
      kind: "decision_card",
      contentMd: "是否继续发布？",
      payload: {
        title: "总控需要你的确认",
        question: "是否继续发布？",
        options: [{ id: "opt_1", label: "确认发布" }],
      },
      status: "pending_decision",
      decisionChoice: null,
      createdAt: now,
      resolvedAt: null,
    };

    const { project } = setupMockServer({ messages: [decMsg] });

    // Pre-populate cached project dispatch (simulating user previously opened chat)
    writeCachedProjectDispatch(project.id, {
      thread: {
        projectId: project.id,
        status: "needs_you",
        orcaEnvironment: "local",
        orcaRepoId: "repo-1",
        orcaRepoPath: "/Volumes/FData/GameStudio",
        orcaRunId: "run-1",
        dispatcherAgent: "antigravity",
        dispatcherModel: "gemini-2.5-pro",
        activeGoal: "测试",
        latestDigest: "等待处理",
        lastError: null,
        createdAt: now,
        updatedAt: now,
      },
      messages: [decMsg],
      jobs: [],
      skills: [],
    });

    const user = userEvent.setup();
    render(
      <StudioProvider>
        <QuickTriageView />
      </StudioProvider>,
    );

    const triageCard = await screen.findByTestId(
      "triage-decision-msg-triage-persist",
    );
    await user.click(
      within(triageCard).getByRole("button", { name: "确认发布" }),
    );

    await waitFor(() => {
      expect(
        screen.queryByTestId("triage-decision-msg-triage-persist"),
      ).not.toBeInTheDocument();
    });

    // Wait for the 2.5s undo toast window to commit the decision to the backend & cache
    await waitFor(
      () => {
        expect(screen.queryByTestId("inbox-undo-toast")).not.toBeInTheDocument();
        expect(
          readCachedProjectDispatch(project.id)?.messages.find(
            (m) => m.id === "msg-triage-persist",
          )?.status,
        ).toBe("resolved");
      },
      { timeout: 4500 },
    );

    // Cached project dispatch MUST ALSO be updated so opening chat won't flash stale pending card
    const cachedDispatch = readCachedProjectDispatch(project.id);
    const cachedMsg = cachedDispatch?.messages.find(
      (m) => m.id === "msg-triage-persist",
    );
    expect(cachedMsg?.status).toBe("resolved");

    // Workspace snapshot MUST NOT contain the resolved decision
    const snapshot = readWorkspaceSnapshot();
    expect(snapshot?.dispatchOverview.pendingDecisions ?? []).toHaveLength(0);
  });

  it("persists updated dispatchOverview to workspace snapshot when WS dispatch.updated fires", async () => {
    const now = 1_765_000_000_000;
    const decMsg: DispatchMessage = {
      id: "msg-ws-dec",
      projectId: "proj-dismiss",
      role: "dispatcher",
      kind: "decision_card",
      contentMd: "WS 推送测试",
      payload: {
        title: "总控需要你的确认",
        question: "WS 推送测试",
        options: [{ id: "opt_1", label: "确认" }],
      },
      status: "pending_decision",
      decisionChoice: null,
      createdAt: now,
      resolvedAt: null,
    };

    const { project, messages } = setupMockServer({ messages: [decMsg] });
    render(
      <StudioProvider>
        <QuickTriageView />
      </StudioProvider>,
    );

    await screen.findByTestId("triage-decision-msg-ws-dec");
    expect(
      readWorkspaceSnapshot()?.dispatchOverview.pendingDecisions,
    ).toHaveLength(1);

    // Simulate backend resolving/superseding the decision card and broadcasting WS dispatch.updated
    messages[0]!.status = "superseded";
    MockWebSocket.instances[0]?.emitEvent({
      type: "dispatch.updated",
      projectId: project.id,
      ts: Date.now(),
    });

    await waitFor(() => {
      expect(
        screen.queryByTestId("triage-decision-msg-ws-dec"),
      ).not.toBeInTheDocument();
    });

    // LocalStorage snapshot MUST also reflect 0 pendingDecisions (not stale 1!)
    await waitFor(() => {
      expect(
        readWorkspaceSnapshot()?.dispatchOverview.pendingDecisions,
      ).toHaveLength(0);
    });
  });

  it("reconciles an older loaded pending_decision card when remote update removes it from pendingDecisionIds", async () => {
    const now = 1_765_000_000_000;
    const msgs: DispatchMessage[] = [
      {
        id: "msg-remote-old-dec",
        projectId: "proj-dismiss",
        role: "dispatcher",
        kind: "decision_card",
        contentMd: "远端将被处理的旧决策卡",
        payload: {
          title: "总控需要你的确认",
          question: "远端将被处理的旧决策卡",
          options: [{ id: "opt_1", label: "确认" }],
        },
        status: "pending_decision",
        decisionChoice: null,
        createdAt: now,
        resolvedAt: null,
      },
    ];
    for (let i = 1; i <= 35; i += 1) {
      msgs.push({
        id: `msg-tail-${i}`,
        projectId: "proj-dismiss",
        role: i % 2 === 1 ? "user" : "dispatcher",
        kind: "text",
        contentMd: `后续消息 #${i}`,
        payload: {},
        status: "sent",
        decisionChoice: null,
        createdAt: now + i * 1000,
        resolvedAt: null,
      });
    }

    const { project, messages } = setupMockServer({
      messages: msgs,
      paginateLimit: 30,
    });
    const user = userEvent.setup();

    render(
      <StudioProvider>
        <ProjectDispatcherChatView />
      </StudioProvider>,
    );

    const loadOlderBtn = await screen.findByTestId("chat-load-older-button");
    await user.click(loadOlderBtn);
    const card = await screen.findByTestId("decision-card-msg-remote-old-dec");
    expect(
      within(card).getByTestId("decision-input-msg-remote-old-dec"),
    ).toBeInTheDocument();

    // Simulate remote resolution/superseding (e.g. from QuickTriageView or mobile) + WS dispatch.updated
    messages[0]!.status = "superseded";
    MockWebSocket.instances[0]?.emitEvent({
      type: "dispatch.updated",
      projectId: project.id,
      ts: Date.now(),
    });

    await waitFor(() => {
      expect(
        within(card).queryByTestId("decision-input-msg-remote-old-dec"),
      ).not.toBeInTheDocument();
    });
  });
});

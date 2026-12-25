import fs from "node:fs";
import path from "node:path";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Project, ServerToWebEvent, User } from "@gamestudio/protocol";
import { ProjectDispatcherChatView } from "../src/components/ProjectDispatcherChatView";
import { QuickTriageView } from "../src/components/QuickTriageView";
import type {
  DispatchMessage,
  ProjectDispatchState,
  ProjectDispatchThread,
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
    id: "proj-dec",
    slug: "decision-game",
    name: "DecisionGame",
    description: "决策卡片自由输入交互测试项目",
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

interface MockServerOptions {
  messages: DispatchMessage[];
  pendingDecisions?: Array<{
    messageId: string;
    projectId: string;
    projectName: string;
    title: string;
    question: string;
    options: Array<{ id: string; label: string; description?: string }>;
    createdAt: number;
  }>;
  failNextResolveCount?: number;
  resolveErrorMessage?: string;
}

function setupMockFetch(opts: MockServerOptions) {
  const now = 1_765_000_000_000;
  const user = createTestUser(now);
  const project = createTestProject(now);
  let remainingFailures = opts.failNextResolveCount ?? 0;

  const thread: ProjectDispatchThread = {
    projectId: project.id,
    status: "needs_you",
    orcaEnvironment: "local",
    orcaRepoId: "repo-1",
    orcaRepoPath: "/Volumes/FData/GameStudio",
    orcaRunId: "run-1",
    dispatcherAgent: "antigravity",
    dispatcherModel: "gemini-2.5-pro",
    activeGoal: "测试决策卡片",
    latestDigest: "等待制作人确认",
    lastError: null,
    createdAt: now,
    updatedAt: now,
  };

  const messages = opts.messages.map((m) => ({ ...m }));
  const pendingDecisions = (opts.pendingDecisions ?? []).map((d) => ({ ...d }));
  const resolveCalls: Array<{
    messageId: string;
    body: Record<string, unknown>;
  }> = [];

  const overviewItem = {
    projectId: project.id,
    projectName: project.name,
    engineType: project.engineType,
    status: thread.status,
    latestDigest: thread.latestDigest,
    activeWorkers: 0,
    pendingDecisions: messages.filter(
      (m) => m.kind === "decision_card" && m.status === "pending_decision",
    ).length,
    totalJobs: 0,
    doneJobs: 0,
    dispatcherAgent: "antigravity",
    dispatcherModel: "gemini-2.5-pro",
    updatedAt: now,
  };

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

      if (url.pathname === "/api/auth/me") {
        return jsonResponse({ user });
      }
      if (url.pathname === "/api/projects") {
        return jsonResponse({ projects: [project] });
      }
      if (url.pathname === "/api/runners") {
        return jsonResponse({ runners: [] });
      }
      if (url.pathname === "/api/skills") {
        return jsonResponse({ skills: [] });
      }
      if (url.pathname === "/api/inbox") {
        return jsonResponse({ blockers: [], gates: [] });
      }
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
        return jsonResponse({
          items: [overviewItem],
          pendingDecisions,
          pendingEvolutions: [],
        });
      }
      if (
        method === "GET" &&
        url.pathname === `/api/projects/${project.id}/dispatch`
      ) {
        const state: ProjectDispatchState = {
          thread,
          messages,
          jobs: [],
          skills: [],
        };
        return jsonResponse(state);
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
        return jsonResponse({
          projectId: project.id,
          files: [],
          totalCount: 0,
        });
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
        resolveCalls.push({ messageId, body: payload });

        if (remainingFailures > 0) {
          remainingFailures -= 1;
          return jsonResponse(
            {
              error: {
                code: "NETWORK_ERROR",
                message: opts.resolveErrorMessage ?? "网络异常，提交决策失败",
              },
            },
            500,
          );
        }

        const choice =
          typeof payload.choice === "string" ? payload.choice.trim() : "";
        const freeText =
          typeof payload.freeText === "string"
            ? payload.freeText.trim()
            : typeof payload.customNote === "string"
              ? payload.customNote.trim()
              : "";
        const summary =
          choice && freeText
            ? `${choice}（${freeText}）`
            : choice || freeText;

        const target = messages.find((m) => m.id === messageId);
        if (target) {
          target.status = "resolved";
          target.decisionChoice = summary;
          target.resolvedAt = Date.now();
        }
        const triageIdx = pendingDecisions.findIndex(
          (d) => d.messageId === messageId,
        );
        if (triageIdx >= 0) {
          pendingDecisions.splice(triageIdx, 1);
        }
        overviewItem.pendingDecisions = messages.filter(
          (m) => m.kind === "decision_card" && m.status === "pending_decision",
        ).length;
        thread.status = "planning";

        return jsonResponse({ message: target ?? null, thread });
      }

      return jsonResponse({});
    }),
  );

  return { resolveCalls, project };
}

describe("Decision card free-text & hybrid submission UX", () => {
  beforeEach(() => {
    MockWebSocket.instances = [];
    vi.stubGlobal("WebSocket", MockWebSocket);
    window.localStorage.clear();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("disables submit with explicit reason on empty input and submits pure freeText via Enter", async () => {
    const now = 1_765_000_000_000;
    const { resolveCalls } = setupMockFetch({
      messages: [
        {
          id: "msg-dec-github",
          projectId: "proj-dec",
          role: "dispatcher",
          kind: "decision_card",
          contentMd: "请输入你的 GitHub 用户名",
          payload: {
            title: "总控需要你的确认",
            question: "请提供你的 GitHub 用户名以便拉取收藏仓库",
            options: [],
          },
          status: "pending_decision",
          decisionChoice: null,
          createdAt: now,
          resolvedAt: null,
        },
      ],
    });

    const user = userEvent.setup();
    render(
      <StudioProvider>
        <ProjectDispatcherChatView />
      </StudioProvider>,
    );

    const card = await screen.findByTestId("decision-card-msg-dec-github");
    const input = within(card).getByTestId("decision-input-msg-dec-github");
    const submitBtn = within(card).getByTestId("decision-submit-msg-dec-github");
    const hint = within(card).getByTestId("decision-hint-msg-dec-github");

    // Empty input -> button disabled + explicit reason visible
    expect(submitBtn).toBeDisabled();
    expect(hint.textContent).toMatch(/输入/);

    // Whitespace-only input stays disabled and pressing Enter does not send
    await user.type(input, "   {enter}");
    expect(submitBtn).toBeDisabled();
    expect(resolveCalls).toHaveLength(0);

    // Non-empty free text -> button enabled -> Enter submits!
    await user.clear(input);
    await user.type(input, "octocat-dev");
    expect(submitBtn).toBeEnabled();

    await user.keyboard("{Enter}");

    await waitFor(() => {
      expect(resolveCalls).toHaveLength(1);
      expect(resolveCalls[0]).toEqual({
        messageId: "msg-dec-github",
        body: { freeText: "octocat-dev" },
      });
    });

    expect(await within(card).findByText(/octocat-dev/)).toBeInTheDocument();
  });

  it("supports direct freeText send button on hybrid cards (with options) AND option + freeText combination", async () => {
    const now = 1_765_000_000_000;
    const { resolveCalls } = setupMockFetch({
      messages: [
        {
          id: "msg-dec-hybrid-1",
          projectId: "proj-dec",
          role: "dispatcher",
          kind: "decision_card",
          contentMd: "请提供 GitHub 用户名或确认操作",
          payload: {
            title: "总控需要你的确认",
            question: "请提供你的 GitHub 用户名",
            options: [
              { id: "opt_1", label: "确认方案并立即执行" },
              { id: "opt_2", label: "我再补充调整一下" },
            ],
          },
          status: "pending_decision",
          decisionChoice: null,
          createdAt: now,
          resolvedAt: null,
        },
        {
          id: "msg-dec-hybrid-2",
          projectId: "proj-dec",
          role: "dispatcher",
          kind: "decision_card",
          contentMd: "确认拉取范围",
          payload: {
            title: "调研范围确认",
            question: "请选择收藏范围并可附带补充说明",
            options: [
              { id: "opt_a", label: "仅公开收藏" },
              { id: "opt_b", label: "全部收藏" },
            ],
          },
          status: "pending_decision",
          decisionChoice: null,
          createdAt: now + 10,
          resolvedAt: null,
        },
      ],
    });

    const user = userEvent.setup();
    render(
      <StudioProvider>
        <ProjectDispatcherChatView />
      </StudioProvider>,
    );

    // Card 1: type freeText and click Send button directly without picking an option
    const card1 = await screen.findByTestId("decision-card-msg-dec-hybrid-1");
    const input1 = within(card1).getByTestId("decision-input-msg-dec-hybrid-1");
    const sendBtn1 = within(card1).getByTestId(
      "decision-submit-msg-dec-hybrid-1",
    );
    expect(sendBtn1).toBeDisabled();
    await user.type(input1, "my-github-name");
    expect(sendBtn1).toBeEnabled();
    await user.click(sendBtn1);

    await waitFor(() => {
      expect(resolveCalls).toHaveLength(1);
      expect(resolveCalls[0]).toEqual({
        messageId: "msg-dec-hybrid-1",
        body: { freeText: "my-github-name" },
      });
    });

    // Card 2: type supplementary freeText AND click an option -> sends BOTH!
    const card2 = await screen.findByTestId("decision-card-msg-dec-hybrid-2");
    const input2 = within(card2).getByTestId("decision-input-msg-dec-hybrid-2");
    await user.type(input2, "重点关注 Agent 调度仓库");
    await user.click(
      within(card2).getByRole("button", { name: "仅公开收藏" }),
    );

    await waitFor(() => {
      expect(resolveCalls).toHaveLength(2);
      expect(resolveCalls[1]).toEqual({
        messageId: "msg-dec-hybrid-2",
        body: {
          choice: "仅公开收藏",
          freeText: "重点关注 Agent 调度仓库",
          customNote: "重点关注 Agent 调度仓库",
        },
      });
    });
  });

  it("does not submit on Enter during IME composition", async () => {
    const now = 1_765_000_000_000;
    const { resolveCalls } = setupMockFetch({
      messages: [
        {
          id: "msg-dec-ime",
          projectId: "proj-dec",
          role: "dispatcher",
          kind: "decision_card",
          contentMd: "输入名称",
          payload: {
            title: "总控需要你的确认",
            question: "请输入名称",
            options: [],
          },
          status: "pending_decision",
          decisionChoice: null,
          createdAt: now,
          resolvedAt: null,
        },
      ],
    });

    const user = userEvent.setup();
    render(
      <StudioProvider>
        <ProjectDispatcherChatView />
      </StudioProvider>,
    );

    const card = await screen.findByTestId("decision-card-msg-dec-ime");
    const input = within(card).getByTestId("decision-input-msg-dec-ime");
    await user.type(input, "测试");

    fireEvent.keyDown(input, {
      key: "Enter",
      isComposing: true,
      keyCode: 229,
    });
    expect(resolveCalls).toHaveLength(0);
  });

  it("preserves user input and shows inline retry feedback when submission fails", async () => {
    const now = 1_765_000_000_000;
    const { resolveCalls } = setupMockFetch({
      messages: [
        {
          id: "msg-dec-fail",
          projectId: "proj-dec",
          role: "dispatcher",
          kind: "decision_card",
          contentMd: "请输入 GitHub 用户名",
          payload: {
            title: "总控需要你的确认",
            question: "请输入 GitHub 用户名",
            options: [{ id: "opt_1", label: "跳过" }],
          },
          status: "pending_decision",
          decisionChoice: null,
          createdAt: now,
          resolvedAt: null,
        },
      ],
      failNextResolveCount: 1,
      resolveErrorMessage: "服务暂时不可用，请重试",
    });

    const user = userEvent.setup();
    render(
      <StudioProvider>
        <ProjectDispatcherChatView />
      </StudioProvider>,
    );

    const card = await screen.findByTestId("decision-card-msg-dec-fail");
    const input = within(card).getByTestId(
      "decision-input-msg-dec-fail",
    ) as HTMLInputElement;
    const sendBtn = within(card).getByTestId("decision-submit-msg-dec-fail");

    await user.type(input, "persisted-username");
    await user.click(sendBtn);

    // Inline error appears inside card and input text is preserved!
    const errorBox = await within(card).findByTestId(
      "decision-error-msg-dec-fail",
    );
    expect(errorBox).toHaveTextContent("服务暂时不可用，请重试");
    expect(input.value).toBe("persisted-username");

    // Click inline Retry -> succeeds with preserved input!
    const retryBtn = within(card).getByTestId("decision-retry-msg-dec-fail");
    await user.click(retryBtn);

    await waitFor(() => {
      expect(resolveCalls).toHaveLength(2);
      expect(resolveCalls[1]).toEqual({
        messageId: "msg-dec-fail",
        body: { freeText: "persisted-username" },
      });
    });

    expect(
      await within(card).findByText(/persisted-username/),
    ).toBeInTheDocument();
  });

  it("supports free-text submission in QuickTriageView pending decision cards", async () => {
    const now = 1_765_000_000_000;
    const { resolveCalls } = setupMockFetch({
      messages: [
        {
          id: "msg-triage-1",
          projectId: "proj-dec",
          role: "dispatcher",
          kind: "decision_card",
          contentMd: "请输入 GitHub 用户名",
          payload: {
            title: "总控需要你的确认",
            question: "请输入 GitHub 用户名",
            options: [{ id: "opt_1", label: "确认方案并立即执行" }],
          },
          status: "pending_decision",
          decisionChoice: null,
          createdAt: now,
          resolvedAt: null,
        },
      ],
      pendingDecisions: [
        {
          messageId: "msg-triage-1",
          projectId: "proj-dec",
          projectName: "DecisionGame",
          title: "总控需要你的确认",
          question: "请输入 GitHub 用户名",
          options: [{ id: "opt_1", label: "确认方案并立即执行" }],
          createdAt: now,
        },
      ],
    });

    const user = userEvent.setup();
    render(
      <StudioProvider>
        <QuickTriageView />
      </StudioProvider>,
    );

    const card = await screen.findByTestId("triage-decision-msg-triage-1");
    const input = within(card).getByTestId("decision-input-msg-triage-1");
    const sendBtn = within(card).getByTestId("decision-submit-msg-triage-1");
    expect(sendBtn).toBeDisabled();

    await user.type(input, "triage-github-user{enter}");

    await waitFor(
      () => {
        expect(resolveCalls).toHaveLength(1);
        expect(resolveCalls[0]).toEqual({
          messageId: "msg-triage-1",
          body: { freeText: "triage-github-user" },
        });
      },
      { timeout: 4500 },
    );
  });

  it("keeps DecisionCardReplyControls strictly on --gs-* tokens without hardcoded colors", () => {
    const filePath = path.resolve(
      __dirname,
      "../src/components/DecisionCardReplyControls.tsx",
    );
    expect(fs.existsSync(filePath)).toBe(true);
    const source = fs.readFileSync(filePath, "utf8");
    expect(source).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(source).not.toMatch(
      /\b(?:bg|text|border)-(?:red|amber|yellow|emerald|green|blue|indigo|slate|gray|zinc|neutral)-\d{2,3}\b/,
    );
  });
});

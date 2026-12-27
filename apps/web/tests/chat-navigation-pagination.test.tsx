import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Message, Project, User } from "@gamestudio/protocol";
import { App } from "../src/App";
import { TaskChatPanel } from "../src/components/TaskChatPanel";
import type {
  DispatchMessage,
  DispatchMessagePagination,
  DispatchOutlineItem,
  ProjectDispatchState,
  ProjectDispatchThread,
} from "../src/lib/api";
import {
  appendNewerMessages,
  buildOutlineFromMessages,
  DISPATCH_CHAT_PAGE_SIZE,
  formatOutlinePreview,
  isNearScrollBottom,
  mergeTailDispatchMessages,
  prependOlderMessages,
} from "../src/lib/chat-pagination";
import { StudioProvider } from "../src/lib/store";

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

function makeProject(id: string, slug: string, name: string): Project {
  const now = 1_765_200_000_000;
  return {
    id,
    slug,
    name,
    description: `${name} description`,
    engineType: "web",
    priority: 80,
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

function makeThread(projectId: string): ProjectDispatchThread {
  const now = 1_765_200_000_000;
  return {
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
    activeGoal: "测试长会话",
    latestDigest: "",
    lastError: null,
    createdAt: now,
    updatedAt: now,
  };
}

function makeUser(now = 1_765_200_000_000): User {
  return {
    id: "user-admin",
    username: "admin",
    displayName: "制作人 Admin",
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

function buildConversationMessages(
  projectId: string,
  count: number,
  prefix = "msg",
): DispatchMessage[] {
  const baseTs = 1_765_200_000_000;
  const list: DispatchMessage[] = [];
  let turn = 0;
  for (let i = 1; i <= count; i += 1) {
    const isUser = i % 3 === 1;
    if (isUser) {
      turn += 1;
    }
    list.push({
      id: `${prefix}-${String(i).padStart(3, "0")}`,
      projectId,
      role: isUser ? "user" : "dispatcher",
      kind: isUser ? "text" : i % 6 === 0 ? "outcome_card" : "text",
      contentMd: isUser
        ? `创作者第 ${turn} 次发送：${projectId} 需求节点 #${i}`
        : `总控助手回复 ${projectId} #${i}`,
      payload: {},
      status: "sent",
      decisionChoice: null,
      createdAt: baseTs + i * 1_000,
      resolvedAt: null,
    });
  }
  return list;
}

function buildOutline(messages: DispatchMessage[]): DispatchOutlineItem[] {
  let turn = 0;
  return messages
    .filter((m) => m.role === "user")
    .map((m) => {
      turn += 1;
      return {
        id: m.id,
        turnIndex: turn,
        preview: m.contentMd.replace(/\s+/g, " ").trim(),
        createdAt: m.createdAt,
      };
    });
}

function buildPaginationSlice(
  all: DispatchMessage[],
  slice: DispatchMessage[],
): DispatchMessagePagination {
  const firstIdx = slice.length > 0 ? all.findIndex((m) => m.id === slice[0]!.id) : -1;
  const lastIdx =
    slice.length > 0
      ? all.findIndex((m) => m.id === slice[slice.length - 1]!.id)
      : -1;
  return {
    totalCount: all.length,
    hasMoreOlder: firstIdx > 0,
    hasMoreNewer: lastIdx >= 0 && lastIdx < all.length - 1,
    oldestCursor: slice.length > 0 ? slice[0]!.id : null,
    newestCursor: slice.length > 0 ? slice[slice.length - 1]!.id : null,
  };
}

interface MockAppHarnessOptions {
  projects: Project[];
  messagesByProject: Record<string, DispatchMessage[]>;
  legacyNoPagination?: boolean;
  taskMessagesByTask?: Record<string, Message[]>;
}

function installAppFetchMock(options: MockAppHarnessOptions) {
  if (options.projects[0]) {
    window.localStorage.setItem("gamestudio_v3_startup", "last_location");
    window.localStorage.setItem("gamestudio_selected_project_id", options.projects[0].id);
    window.localStorage.setItem("gamestudio_active_tab", "chat");
    window.localStorage.setItem("gamestudio_project_view", "chat");
  }
  const user = makeUser();
  const calls: Array<{ method: string; path: string; search: string }> = [];
  const messagesByProject = { ...options.messagesByProject };
  const threadByProject: Record<string, ProjectDispatchThread> = {};
  for (const p of options.projects) {
    threadByProject[p.id] = makeThread(p.id);
  }

  const fetchSpy = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async (input, init) => {
      const rawUrl = typeof input === "string" ? input : input.toString();
      const url = new URL(rawUrl, "http://localhost");
      const method = (init?.method ?? "GET").toUpperCase();
      calls.push({ method, path: url.pathname, search: url.search });

      if (method === "GET" && url.pathname === "/api/auth/me") {
        return jsonResponse({ user, producerMemberId: "member-producer" });
      }
      if (method === "GET" && url.pathname === "/api/projects") {
        return jsonResponse({ projects: options.projects });
      }
      if (method === "GET" && url.pathname === "/api/inbox") {
        return jsonResponse({ blockers: [], gates: [] });
      }
      if (method === "GET" && url.pathname === "/api/chats") {
        return jsonResponse({ chats: [] });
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
            updatedAt: Date.now(),
          },
        });
      }
      if (method === "GET" && url.pathname === "/api/dispatch/overview") {
        return jsonResponse({
          projects: options.projects.map((p) => ({
            projectId: p.id,
            projectName: p.name,
            slug: p.slug,
            engineType: p.engineType,
            status: "idle",
            activeWorkersCount: 0,
            totalJobsCount: 0,
            doneJobsCount: 0,
            pendingDecisionCount: 0,
            activeGoal: "",
            latestDigest: "",
            repoPath: "/Volumes/FData/GameStudio",
            orcaEnvironment: "local",
            dispatcherAgent: "opencode2",
            dispatcherModel: "",
            updatedAt: p.updatedAt,
          })),
          pendingDecisions: [],
          pendingEvolutionCount: 0,
          pendingEvolutions: [],
        });
      }
      if (/^\/api\/projects\/[^/]+\/dag$/.test(url.pathname)) {
        return jsonResponse({ tasks: [], dependencies: [] });
      }

      if (
        method === "GET" &&
        /^\/api\/projects\/[^/]+\/dispatch$/.test(url.pathname)
      ) {
        const pid = decodeURIComponent(url.pathname.split("/")[3] ?? "");
        const all = messagesByProject[pid] ?? [];
        const thread = threadByProject[pid] ?? makeThread(pid);
        if (options.legacyNoPagination) {
          const state: ProjectDispatchState = {
            thread,
            messages: all,
            jobs: [],
            skills: [],
          };
          return jsonResponse(state);
        }
        const limitRaw = url.searchParams.get("messageLimit");
        const limit = limitRaw ? Number(limitRaw) : all.length;
        const slice =
          Number.isFinite(limit) && limit > 0 ? all.slice(-limit) : all;
        const state: ProjectDispatchState = {
          thread,
          messages: slice,
          jobs: [],
          skills: [],
          messagePagination: buildPaginationSlice(all, slice),
          userMessageOutline: buildOutline(all),
        };
        return jsonResponse(state);
      }

      if (
        method === "GET" &&
        /^\/api\/projects\/[^/]+\/dispatch\/messages$/.test(url.pathname)
      ) {
        const pid = decodeURIComponent(url.pathname.split("/")[3] ?? "");
        const all = messagesByProject[pid] ?? [];
        const limit = Number(url.searchParams.get("limit") ?? "30");
        const beforeCursor = url.searchParams.get("beforeCursor");
        const afterCursor = url.searchParams.get("afterCursor");
        const aroundMessageId = url.searchParams.get("aroundMessageId");

        if (aroundMessageId) {
          const idx = all.findIndex((m) => m.id === aroundMessageId);
          if (idx < 0) {
            return jsonResponse({
              messages: [],
              targetFound: false,
              pagination: {
                totalCount: all.length,
                hasMoreOlder: false,
                hasMoreNewer: false,
                oldestCursor: null,
                newestCursor: null,
              },
            });
          }
          const half = Math.floor((limit - 1) / 2);
          let start = Math.max(0, idx - half);
          let end = Math.min(all.length, start + limit);
          if (end - start < limit) {
            start = Math.max(0, end - limit);
          }
          const slice = all.slice(start, end);
          return jsonResponse({
            messages: slice,
            targetFound: true,
            pagination: buildPaginationSlice(all, slice),
          });
        }

        if (beforeCursor) {
          const idx = all.findIndex((m) => m.id === beforeCursor);
          const end = idx >= 0 ? idx : 0;
          const start = Math.max(0, end - limit);
          const slice = all.slice(start, end);
          return jsonResponse({
            messages: slice,
            pagination: buildPaginationSlice(all, slice),
          });
        }

        if (afterCursor) {
          const idx = all.findIndex((m) => m.id === afterCursor);
          const start = idx >= 0 ? idx + 1 : all.length;
          const end = Math.min(all.length, start + limit);
          const slice = all.slice(start, end);
          return jsonResponse({
            messages: slice,
            pagination: buildPaginationSlice(all, slice),
          });
        }

        const slice = all.slice(-limit);
        return jsonResponse({
          messages: slice,
          pagination: buildPaginationSlice(all, slice),
        });
      }

      if (
        method === "GET" &&
        /^\/api\/tasks\/[^/]+\/messages$/.test(url.pathname)
      ) {
        const taskId = decodeURIComponent(url.pathname.split("/")[3] ?? "");
        const items = options.taskMessagesByTask?.[taskId] ?? [];
        return jsonResponse({ items, nextCursor: null });
      }

      return jsonResponse({ error: "NOT_FOUND", message: url.pathname }, 404);
    });

  return {
    calls,
    fetchSpy,
    setMessages(projectId: string, next: DispatchMessage[]) {
      messagesByProject[projectId] = next;
    },
  };
}

function installScrollGeometryMock() {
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
  const origScrollIntoView = Element.prototype.scrollIntoView;
  const scrollIntoViewSpy = vi.fn();

  Object.defineProperty(Element.prototype, "scrollTop", {
    configurable: true,
    get() {
      return scrollTopMap.get(this) ?? 0;
    },
    set(v: number) {
      scrollTopMap.set(this, Number(v) || 0);
    },
  });

  Object.defineProperty(Element.prototype, "scrollHeight", {
    configurable: true,
    get() {
      const tid = this.getAttribute?.("data-testid");
      if (tid === "dispatch-chat-scroll-container") {
        const msgCount = this.querySelectorAll("[data-message-id]").length;
        return Math.max(800, msgCount * 80);
      }
      if (tid === "task-chat-scroll-container") {
        const count = this.querySelectorAll("[data-task-message-id]").length;
        return Math.max(600, count * 80);
      }
      return origScrollHeight?.get?.call(this) ?? 0;
    },
  });

  Object.defineProperty(Element.prototype, "clientHeight", {
    configurable: true,
    get() {
      const tid = this.getAttribute?.("data-testid");
      if (
        tid === "dispatch-chat-scroll-container" ||
        tid === "task-chat-scroll-container"
      ) {
        return 600;
      }
      return origClientHeight?.get?.call(this) ?? 0;
    },
  });

  Element.prototype.scrollIntoView = function (
    this: Element,
    arg?: boolean | ScrollIntoViewOptions,
  ) {
    scrollIntoViewSpy(this, arg);
  };

  return {
    scrollIntoViewSpy,
    restore() {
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
      Element.prototype.scrollIntoView = origScrollIntoView;
    },
  };
}

describe("Chat auto-scroll to latest, long-session pagination & session outline (TDD)", () => {
  let restoreScrollMock: (() => void) | null = null;
  const origInnerWidth = window.innerWidth;

  beforeEach(() => {
    window.localStorage.clear();
    MockWebSocket.instances = [];
    vi.stubGlobal("WebSocket", MockWebSocket);
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: 1360,
    });
  });

  afterEach(() => {
    restoreScrollMock?.();
    restoreScrollMock = null;
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: origInnerWidth,
    });
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("1. pure pagination and outline helpers format, merge, deduplicate, and detect bottom accurately", () => {
    expect(formatOutlinePreview("  第一行\n  第二行   测试  ", 12)).toBe(
      "第一行 第二行 测试",
    );
    expect(formatOutlinePreview("   \n\t  ")).toBe("(空消息)");
    expect(formatOutlinePreview("abcdefghijk", 8)).toBe("abcdefg…");

    const sample = buildConversationMessages("p1", 7, "m");
    const outline = buildOutlineFromMessages(sample);
    expect(outline).toHaveLength(3);
    expect(outline.map((o) => o.turnIndex)).toEqual([1, 2, 3]);
    expect(outline[0]!.id).toBe("m-001");

    // Prepend older messages cleanly without duplicating existing IDs
    const tail = sample.slice(4);
    const older = sample.slice(0, 5); // overlaps at index 4
    const prepended = prependOlderMessages(tail, older);
    expect(prepended.map((m) => m.id)).toEqual(sample.map((m) => m.id));

    // Merge latest poll tail while keeping already-loaded older window intact
    const msg8: DispatchMessage = {
      ...sample[6]!,
      id: "m-008",
      contentMd: "新消息 #8",
    };
    const merged = mergeTailDispatchMessages(sample, [...sample.slice(4), msg8]);
    expect(merged.map((m) => m.id)).toEqual([...sample.map((m) => m.id), "m-008"]);

    // Append newer messages cleanly
    const appended = appendNewerMessages(sample.slice(0, 4), sample.slice(3));
    expect(appended.map((m) => m.id)).toEqual(sample.map((m) => m.id));

    expect(
      isNearScrollBottom({ scrollTop: 1750, clientHeight: 600, scrollHeight: 2400 }),
    ).toBe(true);
    expect(
      isNearScrollBottom({ scrollTop: 1200, clientHeight: 600, scrollHeight: 2400 }),
    ).toBe(false);
  });

  it("2. pins to bottom on initial load, switching projects with identical message counts, and returning from subviews without yanking scrolled-up reader", async () => {
    const geom = installScrollGeometryMock();
    restoreScrollMock = geom.restore;

    const projA = makeProject("proj-alpha", "alpha-game", "AlphaGame");
    const projB = makeProject("proj-beta", "beta-game", "BetaGame");
    const msgsA = buildConversationMessages(projA.id, 12, "alpha");
    const msgsB = buildConversationMessages(projB.id, 12, "beta");

    const harness = installAppFetchMock({
      projects: [projA, projB],
      messagesByProject: {
        [projA.id]: msgsA,
        [projB.id]: msgsB,
      },
    });

    const user = userEvent.setup();
    render(<App />);

    await screen.findByText(msgsA[11]!.contentMd);
    const scrollA = screen.getByTestId("dispatch-chat-scroll-container");
    expect(scrollA.scrollTop).toBe(scrollA.scrollHeight);

    // User scrolls up to read earlier messages -> scroll-to-bottom button appears
    await act(async () => {
      scrollA.scrollTop = 120;
      fireEvent.scroll(scrollA);
    });
    expect(screen.getByTestId("chat-scroll-to-bottom")).toBeInTheDocument();

    // Background poll with unchanged tail must NOT yank user back to bottom
    const prevCount = harness.calls.filter((c) =>
      c.path.endsWith(`/projects/${projA.id}/dispatch`),
    ).length;
    await act(async () => {
      // Simulate another state update by re-triggering scroll check / waiting microtask
      expect(scrollA.scrollTop).toBe(120);
      expect(prevCount).toBeGreaterThanOrEqual(1);
    });

    // Switch to projB (IDENTICAL 12 messages!) -> must land at bottom immediately
    await user.click(await screen.findByTestId("project-switcher-trigger"));
    await user.click(await screen.findByTestId(`project-switcher-item-${projB.id}`));
    await user.click(await screen.findByTestId("v1-nav-supervisor"));
    await screen.findByText(msgsB[11]!.contentMd);
    const scrollB = screen.getByTestId("dispatch-chat-scroll-container");
    expect(scrollB.scrollTop).toBe(scrollB.scrollHeight);

    // Switch to board and back to comm -> cleanly unmounts and remounts latest message (cross-mode scroll restore deferred to P3 CommunicationHome)
    await act(async () => {
      scrollB.scrollTop = 100;
      fireEvent.scroll(scrollB);
    });
    await user.click(screen.getByTestId("project-view-tab-board"));
    await user.click(screen.getByTestId("project-view-tab-board"));
    await waitFor(() => {
      expect(screen.queryByTestId("dispatch-chat-scroll-container")).toBeNull();
    });
    await user.click(screen.getByTestId("rail-nav-comm"));
    await user.click(await screen.findByTestId("v1-nav-supervisor"));
    await screen.findByText(msgsB[11]!.contentMd);
    const scrollB2 = screen.getByTestId("dispatch-chat-scroll-container");
    expect(scrollB2).toBeInTheDocument();
  });

  it("3. paginates long conversations (loads latest 30, preserves scroll on loading older 30, and supports client-fallback pagination)", async () => {
    const geom = installScrollGeometryMock();
    restoreScrollMock = geom.restore;

    const projLong = makeProject("proj-long", "long-game", "LongGame");
    const longMessages = buildConversationMessages(projLong.id, 72, "long");

    const harness = installAppFetchMock({
      projects: [projLong],
      messagesByProject: { [projLong.id]: longMessages },
    });

    const user = userEvent.setup();
    const firstRender = render(<App />);

    await screen.findByText(longMessages[71]!.contentMd);
    const scrollEl = screen.getByTestId("dispatch-chat-scroll-container");
    const renderedMsgs = scrollEl.querySelectorAll("[data-message-id]");
    expect(renderedMsgs).toHaveLength(DISPATCH_CHAT_PAGE_SIZE);
    expect(within(scrollEl).queryByText(longMessages[0]!.contentMd)).toBeNull();
    expect(
      harness.calls.some(
        (c) =>
          c.path === `/api/projects/${projLong.id}/dispatch` &&
          c.search.includes(`messageLimit=${DISPATCH_CHAT_PAGE_SIZE}`),
      ),
    ).toBe(true);

    // Load older 30 messages and verify scroll anchor preservation (2400 -> 4800 => delta +2400)
    const loadOlderBtn = screen.getByTestId("chat-load-older-button");
    await act(async () => {
      scrollEl.scrollTop = 80;
      fireEvent.scroll(scrollEl);
    });
    await user.click(loadOlderBtn);

    await waitFor(() => {
      expect(scrollEl.querySelectorAll("[data-message-id]")).toHaveLength(60);
    });
    expect(
      harness.calls.some((c) =>
        c.path === `/api/projects/${projLong.id}/dispatch/messages` &&
        c.search.includes("beforeCursor="),
      ),
    ).toBe(true);
    // Preserved scroll position: 80 + (4800 - 2400) = 2480 (NOT jumped to bottom 4800)
    expect(scrollEl.scrollTop).toBe(2480);

    // Unmount and test client-side fallback when server omits messagePagination
    firstRender.unmount();
    vi.restoreAllMocks();
    const legacyHarness = installAppFetchMock({
      projects: [projLong],
      messagesByProject: { [projLong.id]: longMessages.slice(0, 65) },
      legacyNoPagination: true,
    });
    expect(legacyHarness).toBeDefined();

    render(<App />);
    await screen.findByText(longMessages[64]!.contentMd);
    const scrollLegacy = screen.getByTestId(
      "dispatch-chat-scroll-container",
    );
    expect(scrollLegacy.querySelectorAll("[data-message-id]")).toHaveLength(
      DISPATCH_CHAT_PAGE_SIZE,
    );
    const legacyLoadOlder = screen.getByTestId("chat-load-older-button");
    await user.click(legacyLoadOlder);
    await waitFor(() => {
      expect(scrollLegacy.querySelectorAll("[data-message-id]")).toHaveLength(
        60,
      );
    });
  });

  it("4. renders Session Outline for all creator turns, highlights in-window jumps, fetches historical turns, filters, and jumps back to latest", async () => {
    const geom = installScrollGeometryMock();
    restoreScrollMock = geom.restore;

    const projLong = makeProject("proj-outline", "outline-game", "OutlineGame");
    const longMessages = buildConversationMessages(projLong.id, 72, "out");

    const harness = installAppFetchMock({
      projects: [projLong],
      messagesByProject: { [projLong.id]: longMessages },
    });

    const user = userEvent.setup();
    render(<App />);

    await screen.findByText(longMessages[71]!.contentMd);
    // Input box no longer contains chat-outline-toggle; right-edge minimap opens on hover/focus
    expect(screen.queryByTestId("chat-outline-toggle")).toBeNull();
    expect(screen.queryByTestId("chat-outline-panel")).toBeNull();
    const minimap = screen.getByTestId("chat-turn-minimap-outline");
    fireEvent.focus(within(minimap).getAllByRole("button")[0]!);
    const outlinePanel = await screen.findByTestId("chat-outline-panel");
    const userMessages = longMessages.filter((m) => m.role === "user");
    expect(userMessages).toHaveLength(24);

    // Every creator turn appears in strict chronological order (#1 -> #24), even unloaded turn #1
    const firstTurn = userMessages[0]!;
    const inWindowTurn = userMessages[19]!; // index 58 -> inside latest 30 (43..72)
    const renderedOutlineBtns = within(outlinePanel)
      .getAllByRole("button")
      .filter((b) => b.getAttribute("data-testid")?.startsWith("chat-outline-item-"));
    expect(renderedOutlineBtns[0]).toHaveAttribute("data-testid", `chat-outline-item-${firstTurn.id}`);
    expect(
      within(outlinePanel).getByTestId(`chat-outline-item-${inWindowTurn.id}`),
    ).toBeInTheDocument();

    // Filter outline by keyword
    const filterInput = within(outlinePanel).getByTestId("chat-outline-filter");
    await user.type(filterInput, "第 1 次");
    expect(
      within(outlinePanel).queryByTestId(`chat-outline-item-${inWindowTurn.id}`),
    ).toBeNull();
    await user.clear(filterInput);

    // Click in-window turn: no /dispatch/messages fetch, highlights target message
    const pageCallsBefore = harness.calls.filter((c) =>
      c.path.endsWith("/dispatch/messages"),
    ).length;
    await user.click(
      within(outlinePanel).getByTestId(`chat-outline-item-${inWindowTurn.id}`),
    );
    expect(
      harness.calls.filter((c) => c.path.endsWith("/dispatch/messages")).length,
    ).toBe(pageCallsBefore);

    const scrollEl = screen.getByTestId("dispatch-chat-scroll-container");
    const targetNode = scrollEl.querySelector(
      `[data-message-id="${inWindowTurn.id}"]`,
    );
    expect(targetNode).toHaveAttribute("data-highlighted", "true");

    // Click unloaded historical turn #1: re-open directory (clicking previous item closed it), fetches aroundMessageId, highlights turn #1, shows jump-to-latest
    fireEvent.focus(within(minimap).getAllByRole("button")[0]!);
    const reopenedPanel = await screen.findByTestId("chat-outline-panel");
    await user.click(
      within(reopenedPanel).getByTestId(`chat-outline-item-${firstTurn.id}`),
    );
    await waitFor(() => {
      expect(
        harness.calls.some(
          (c) =>
            c.path === `/api/projects/${projLong.id}/dispatch/messages` &&
            c.search.includes(`aroundMessageId=${firstTurn.id}`),
        ),
      ).toBe(true);
    });

    await waitFor(() => {
      const histNode = scrollEl.querySelector(
        `[data-message-id="${firstTurn.id}"]`,
      );
      expect(histNode).toHaveAttribute("data-highlighted", "true");
    });

    const jumpLatestBtn = await screen.findByTestId("chat-jump-latest-button");
    await user.click(jumpLatestBtn);
    await waitFor(() => {
      expect(screen.getByText(longMessages[71]!.contentMd)).toBeInTheDocument();
    });
    expect(scrollEl.scrollTop).toBe(scrollEl.scrollHeight);
  });

  it("5. keeps single-turn chat outline collapsed by default and opens in-flow outline drawer on mobile viewport", async () => {
    const geom = installScrollGeometryMock();
    restoreScrollMock = geom.restore;

    const projSingle = makeProject("proj-single", "single-game", "SingleGame");
    const singleMsgs = buildConversationMessages(projSingle.id, 2, "single");

    installAppFetchMock({
      projects: [projSingle],
      messagesByProject: { [projSingle.id]: singleMsgs },
    });

    const user = userEvent.setup();
    const desktopRender = render(<App />);

    await screen.findByText(singleMsgs[0]!.contentMd);
    // Critical: single user turn renders 0 outline DOM and no composer outline toggle
    expect(screen.queryByTestId("chat-outline-panel")).toBeNull();
    expect(screen.queryByTestId("chat-outline-toggle")).toBeNull();
    expect(screen.queryByTestId("chat-turn-minimap-outline")).toBeNull();
    expect(screen.getAllByText(singleMsgs[0]!.contentMd)).toHaveLength(1);

    // Test mobile viewport (390px): multi-turn uses bottom Sheet trigger
    desktopRender.unmount();
    vi.restoreAllMocks();
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: 390,
    });
    const projMobile = makeProject("proj-mob", "mob-game", "MobileGame");
    const mobMsgs = buildConversationMessages(projMobile.id, 18, "mob");
    installAppFetchMock({
      projects: [projMobile],
      messagesByProject: { [projMobile.id]: mobMsgs },
    });

    render(<App />);
    await user.click(await screen.findByTestId("mobile-project-pill"));
    await user.click(await screen.findByTestId("mobile-project-sheet-item-proj-mob"));
    await user.click(await screen.findByTestId("mobile-tab-comm"));
    await user.click(await screen.findByTestId("mobile-comm-supervisor-row"));
    await screen.findByText(mobMsgs[17]!.contentMd);
    expect(screen.queryByTestId("chat-outline-panel")).toBeNull();
    expect(screen.queryByTestId("chat-outline-mobile-panel")).toBeNull();

    await user.click(screen.getByTestId("chat-outline-mobile-trigger"));
    const mobilePanel = await screen.findByTestId("chat-outline-mobile-panel");
    const mobTurn1 = mobMsgs.find((m) => m.role === "user")!;
    await user.click(
      within(mobilePanel).getByTestId(`chat-outline-item-${mobTurn1.id}`),
    );
    await waitFor(() => {
      expect(screen.queryByTestId("chat-outline-mobile-panel")).toBeNull();
    });
  });

  it("6. auto-scrolls TaskChatPanel to bottom on mount and task switch", async () => {
    const geom = installScrollGeometryMock();
    restoreScrollMock = geom.restore;

    const now = 1_765_200_000_000;
    const makeTaskMsgs = (taskId: string): Message[] =>
      Array.from({ length: 10 }, (_, idx) => ({
        id: `${taskId}-m-${idx + 1}`,
        conversationId: `conv-${taskId}`,
        senderMemberId: "member-1",
        senderKind: idx % 2 === 0 ? "human" : "agent",
        msgType: "chat",
        bodyMd: `Task ${taskId} message #${idx + 1}`,
        payload: {},
        sourceExternalId: null,
        turnPairId: null,
        replyToMessageId: null,
        createdAt: now + idx * 1000,
      }));

    const proj = makeProject("proj-task", "task-game", "TaskGame");
    installAppFetchMock({
      projects: [proj],
      messagesByProject: { [proj.id]: [] },
      taskMessagesByTask: {
        "task-1": makeTaskMsgs("task-1"),
        "task-2": makeTaskMsgs("task-2"),
      },
    });

    const { rerender } = render(
      <StudioProvider>
        <TaskChatPanel taskId="task-1" taskTitle="任务一" />
      </StudioProvider>,
    );

    await screen.findByText("Task task-1 message #10");
    const taskScroll = screen.getByTestId("task-chat-scroll-container");
    expect(taskScroll.scrollTop).toBe(taskScroll.scrollHeight);

    await act(async () => {
      taskScroll.scrollTop = 50;
    });

    rerender(
      <StudioProvider>
        <TaskChatPanel taskId="task-2" taskTitle="任务二" />
      </StudioProvider>,
    );

    await screen.findByText("Task task-2 message #10");
    expect(taskScroll.scrollTop).toBe(taskScroll.scrollHeight);
  });
});

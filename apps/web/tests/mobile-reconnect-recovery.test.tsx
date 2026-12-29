import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Project, User } from "@gamestudio/protocol";
import { App } from "../src/App";
import { api, ApiError, type DispatchOverview, type ProjectDispatchState } from "../src/lib/api";
import { StudioWsClient } from "../src/lib/ws";

class ReconnectMockWebSocket {
  static instances: ReconnectMockWebSocket[] = [];
  static autoOpen = true;
  static replyToPing = true;

  readyState = 0;
  onopen: ((ev: Event) => void) | null = null;
  onmessage: ((ev: MessageEvent) => void) | null = null;
  onerror: ((ev: Event) => void) | null = null;
  onclose: ((ev: CloseEvent) => void) | null = null;
  sent: string[] = [];

  constructor(public readonly url: string) {
    ReconnectMockWebSocket.instances.push(this);
    if (ReconnectMockWebSocket.autoOpen) {
      queueMicrotask(() => {
        if (this.readyState === 0) {
          this.readyState = 1;
          this.onopen?.(new Event("open"));
        }
      });
    }
  }

  send(data: string): void {
    this.sent.push(data);
    if (ReconnectMockWebSocket.replyToPing) {
      try {
        const parsed = JSON.parse(data) as { type?: string };
        if (parsed.type === "ping") {
          queueMicrotask(() => {
            if (this.readyState === 1) {
              this.onmessage?.(
                new MessageEvent("message", {
                  data: JSON.stringify({ type: "pong", ts: Date.now() }),
                }),
              );
            }
          });
        }
      } catch {
        // ignore
      }
    }
  }

  close(code = 1000, reason = ""): void {
    if (this.readyState === 3) {
      return;
    }
    this.readyState = 3;
    this.onclose?.(new CloseEvent("close", { code, reason }));
  }
}

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const TEST_USER: User = {
  id: "u-producer-1",
  username: "producer",
  displayName: "制作人",
  role: "admin",
  permissions: [],
  allProjects: true,
  projectAccess: [],
  isActive: true,
  mustChangePassword: false,
  createdAt: 1_765_000_000_000,
  updatedAt: 1_765_000_000_000,
};

const TEST_PROJECT: Project = {
  id: "proj-mobile-1",
  name: "StarRogue",
  slug: "star-rogue",
  description: "移动端重连回归测试项目",
  engineType: "unity",
  priority: 50,
  status: "active",
  defaultWorkspaceMode: "shared_locked",
  baseBranch: "main",
  gitRemote: "origin",
  artifactRetentionDays: 30,
  settings: {},
  createdAt: 1_765_000_000_000,
  updatedAt: 1_765_000_000_000,
};

const TEST_PROJECT_2: Project = {
  ...TEST_PROJECT,
  id: "proj-mobile-2",
  name: "PixelTower",
  slug: "pixel-tower",
};

function makeDispatchOverview(overrides: Partial<DispatchOverview> = {}): DispatchOverview {
  return {
    projects: [
      {
        projectId: TEST_PROJECT.id,
        projectName: TEST_PROJECT.name,
        slug: TEST_PROJECT.slug,
        engineType: "unity",
        status: "working",
        activeWorkersCount: 1,
        pendingDecisionCount: 1,
        totalJobsCount: 3,
        doneJobsCount: 1,
        activeGoal: "首版关卡原型",
        latestDigest: "已完成首版关卡原型",
        repoPath: "/Volumes/FData/GameStudio",
        dispatcherAgent: "claude",
        dispatcherModel: "claude-sonnet",
        updatedAt: 1_765_000_010_000,
      },
      {
        projectId: TEST_PROJECT_2.id,
        projectName: TEST_PROJECT_2.name,
        slug: TEST_PROJECT_2.slug,
        engineType: "unity",
        status: "idle",
        activeWorkersCount: 0,
        pendingDecisionCount: 0,
        totalJobsCount: 1,
        doneJobsCount: 1,
        activeGoal: "塔防数值校准",
        latestDigest: "塔防数值已校准",
        repoPath: "/Volumes/FData/GameStudio",
        dispatcherAgent: "claude",
        dispatcherModel: "claude-sonnet",
        updatedAt: 1_765_000_005_000,
      },
    ],
    pendingDecisions: [
      {
        projectId: TEST_PROJECT.id,
        projectName: TEST_PROJECT.name,
        messageId: "dec-msg-1",
        title: "选择战斗镜头风格",
        question: "是否采用 45 度俯视角？",
        options: [
          { id: "opt-iso", label: "采用 45 度俯视角" },
          { id: "opt-top", label: "采用正俯视角" },
        ],
        createdAt: 1_765_000_010_000,
      },
    ],
    pendingEvolutionCount: 0,
    pendingEvolutions: [],
    ...overrides,
  };
}

function makeDispatchMessage(
  id: string,
  projectId: string,
  role: "user" | "dispatcher",
  contentMd: string,
  createdAt: number,
): ProjectDispatchState["messages"][number] {
  return {
    id,
    projectId,
    role,
    kind: "text",
    contentMd,
    payload: {},
    status: "sent",
    decisionChoice: null,
    createdAt,
    resolvedAt: null,
  };
}

function makeDispatchState(
  projectId: string,
  extraMessages: ProjectDispatchState["messages"] = [],
  threadStatus: ProjectDispatchState["thread"]["status"] = "idle",
): ProjectDispatchState {
  const baseMessages: ProjectDispatchState["messages"] = [
    makeDispatchMessage(
      `msg-${projectId}-1`,
      projectId,
      "user",
      "帮我检查首版战斗节奏和 UI",
      1_765_000_001_000,
    ),
    makeDispatchMessage(
      `msg-${projectId}-2`,
      projectId,
      "dispatcher",
      "已完成首版战斗节奏评估，核心循环流畅。",
      1_765_000_002_000,
    ),
    ...extraMessages,
  ];
  return {
    thread: {
      projectId,
      orcaRepoPath: "/Volumes/FData/GameStudio",
      status: threadStatus,
      dispatcherAgent: "claude",
      dispatcherModel: "claude-sonnet",
      activeGoal: "推进核心原型",
      latestDigest: "正在推进核心原型",
      lastError: null,
      interruptedTurn: null,
      createdAt: 1_765_000_000_000,
      updatedAt: 1_765_000_010_000,
    },
    messages: baseMessages,
    messagePagination: {
      totalCount: baseMessages.length,
      hasMoreOlder: false,
      hasMoreNewer: false,
      oldestCursor: baseMessages[0]?.id ?? null,
      newestCursor: baseMessages[baseMessages.length - 1]?.id ?? null,
    },
    userMessageOutline: [
      {
        id: `msg-${projectId}-1`,
        turnIndex: 1,
        preview: "帮我检查首版战斗节奏和 UI",
        createdAt: 1_765_000_001_000,
      },
    ],
    jobs: [
      {
        id: `job-${projectId}-1`,
        projectId,
        dispatchMessageId: null,
        orcaDispatchId: null,
        taskTitle: "移动端重连稳定性验证",
        roleLabel: "程序",
        agentId: "claude",
        modelId: "claude-sonnet",
        worktreeMode: "shared",
        skillIds: [],
        specMd: "回归验证",
        dependsOnJobIds: [],
        attemptNo: 1,
        maxAutoHealRounds: 2,
        status: threadStatus === "working" ? "running" : "done",
        lastError: null,
        resultSummary: "已完成回归检查",
        previewUrl: null,
        createdAt: 1_765_000_003_000,
        updatedAt: 1_765_000_004_000,
        finishedAt: threadStatus === "working" ? null : 1_765_000_004_000,
      },
    ],
    skills: [],
    knowledgeCount: 2,
    archivedJobsCount: 0,
    archivedDagTasksCount: 0,
  };
}

interface MockServerControls {
  failEndpoints: Set<string>;
  unauthorizedEndpoints?: Set<string>;
  failAllNetwork: boolean;
  returnHtmlForPath: string | null;
  dispatchExtraMessages: ProjectDispatchState["messages"];
  calls: string[];
}

function installMobileFetchMock(controls: MockServerControls) {
  return vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const rawUrl =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;
    const parsedUrl = new URL(rawUrl, "http://192.168.1.20:3900");
    const pathname = parsedUrl.pathname;
    controls.calls.push(pathname);

    if (controls.failAllNetwork) {
      throw new TypeError("Failed to fetch");
    }
    if (controls.returnHtmlForPath && pathname === controls.returnHtmlForPath) {
      return new Response("<!doctype html><html><body>SPA Shell</body></html>", {
        status: 200,
        headers: { "Content-Type": "text/html" },
      });
    }
    if (controls.unauthorizedEndpoints?.has(pathname)) {
      return jsonResponse(
        { error: "UNAUTHORIZED", message: "Authentication required" },
        401,
      );
    }
    if (controls.failEndpoints.has(pathname)) {
      throw new TypeError(`Network reset on ${pathname}`);
    }

    if (pathname === "/api/auth/me") {
      return jsonResponse({ user: TEST_USER, producerMemberId: "mem-1" });
    }
    if (pathname === "/api/projects") {
      return jsonResponse({ projects: [TEST_PROJECT, TEST_PROJECT_2] });
    }
    if (pathname === "/api/inbox") {
      return jsonResponse({ blockers: [], gates: [] });
    }
    if (pathname === "/api/chats") {
      return jsonResponse({ chats: [] });
    }
    if (pathname === "/api/runners") {
      return jsonResponse({ runners: [] });
    }
    if (pathname === "/api/locks") {
      return jsonResponse({ locks: [], waitQueue: [] });
    }
    if (pathname === "/api/runner-tokens") {
      return jsonResponse({ tokens: [] });
    }
    if (pathname === "/api/skills") {
      return jsonResponse({ skills: [] });
    }
    if (pathname === "/api/roles") {
      return jsonResponse({ roles: [] });
    }
    if (pathname === "/api/members") {
      return jsonResponse({ members: [] });
    }
    if (pathname === "/api/workflows/templates") {
      return jsonResponse({ templates: [] });
    }
    if (pathname === "/api/workflows/runs") {
      return jsonResponse({ runs: [] });
    }
    if (pathname === "/api/discussions") {
      return jsonResponse({ discussions: [] });
    }
    if (pathname === "/api/users") {
      return jsonResponse({ users: [TEST_USER] });
    }
    if (pathname === "/api/runtime/status") {
      return jsonResponse({
        status: { reachable: true, cli: "acp", providers: [], error: null },
      });
    }
    if (pathname === "/api/studio/settings") {
      return jsonResponse({
        settings: {
          dispatcherAgent: "claude",
          dispatcherModel: "",
          workerAgent: "claude",
          workerModel: "",
          trustLevel: "key_decisions",
        },
      });
    }
    if (pathname === "/api/dispatch/overview") {
      return jsonResponse(makeDispatchOverview());
    }
    if (pathname === "/api/subscription/usage") {
      return jsonResponse({
        usage: {
          providers: [],
          updatedAt: Date.now(),
          overallState: "plenty",
        },
      });
    }
    if (pathname === "/api/lan/status") {
      return jsonResponse({
        enabled: true,
        pendingRequests: [],
        pairedDevices: [],
      });
    }
    if (pathname === "/healthz") {
      return jsonResponse({
        ok: true,
        webBuildId: "test-build",
        buildMismatch: false,
        serverCodeStale: false,
        pendingMigrationsCount: 0,
      });
    }
    if (pathname === `/api/projects/${TEST_PROJECT.id}/dispatch`) {
      return jsonResponse(
        makeDispatchState(TEST_PROJECT.id, controls.dispatchExtraMessages),
      );
    }
    if (pathname === `/api/projects/${TEST_PROJECT_2.id}/dispatch`) {
      return jsonResponse(makeDispatchState(TEST_PROJECT_2.id));
    }
    if (pathname.endsWith("/dag")) {
      return jsonResponse({ tasks: [], dependencies: [] });
    }
    if (pathname === "/api/lan/discover") {
      return jsonResponse({
        proto: "gamestudio-lan-v1",
        instanceId: "desktop-1",
        serverName: "Producer Mac",
        httpPort: 3900,
        lanUrls: ["http://192.168.1.20:3900"],
        version: "0.1.0",
        pairingRequired: true,
      });
    }

    return jsonResponse({}, 200);
  });
}

describe("Mobile App Background/Foreground & Disconnect/Reconnect Recovery (tkt-57e7ad76)", () => {
  const originalWebSocket = globalThis.WebSocket;
  let appStateListeners: Array<(state: { isActive: boolean }) => void> = [];
  let resumeListeners: Array<() => void> = [];

  beforeEach(() => {
    window.localStorage.clear();
    window.localStorage.setItem("gamestudio_v3_startup", "last_location");
    window.localStorage.setItem("gamestudio_selected_project_id", "proj-mobile-1");
    window.localStorage.setItem("gamestudio_active_tab", "chat");
    window.localStorage.setItem("gamestudio_project_view", "chat");
    window.sessionStorage.clear();
    window.localStorage.setItem("gamestudio_mobile_home_v3_init", "1");
    window.localStorage.setItem("gamestudio_active_tab", "chat");
    window.localStorage.setItem("gamestudio_server_url", "http://192.168.1.20:3900");
    window.localStorage.setItem("gamestudio_app_token", "sess_mobile_valid_token");

    ReconnectMockWebSocket.instances = [];
    ReconnectMockWebSocket.autoOpen = true;
    ReconnectMockWebSocket.replyToPing = true;
    (globalThis as unknown as { WebSocket: unknown }).WebSocket =
      ReconnectMockWebSocket;

    appStateListeners = [];
    resumeListeners = [];
    (window as unknown as { Capacitor?: unknown }).Capacitor = {
      isNativePlatform: () => true,
      getPlatform: () => "android",
      Plugins: {
        App: {
          addListener: vi.fn((eventName: string, cb: unknown) => {
            if (eventName === "appStateChange") {
              appStateListeners.push(cb as (state: { isActive: boolean }) => void);
            } else if (eventName === "resume") {
              resumeListeners.push(cb as () => void);
            }
            return Promise.resolve({
              remove: vi.fn(),
            });
          }),
        },
      },
    };
  });

  afterEach(() => {
    vi.restoreAllMocks();
    (globalThis as unknown as { WebSocket: unknown }).WebSocket = originalWebSocket;
    delete (window as unknown as { Capacitor?: unknown }).Capacitor;
    window.localStorage.clear();
    window.localStorage.setItem("gamestudio_v3_startup", "last_location");
    window.localStorage.setItem("gamestudio_selected_project_id", "proj-mobile-1");
    window.localStorage.setItem("gamestudio_active_tab", "chat");
    window.localStorage.setItem("gamestudio_project_view", "chat");
    window.sessionStorage.clear();
  });

  it("1. preserves dispatchOverview and projects when reconnect/resume hits partial transient network failures instead of wiping UI data to empty", async () => {
    const origWidth = window.innerWidth;
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: 390,
    });
    try {
      const controls: MockServerControls = {
        failEndpoints: new Set(),
        failAllNetwork: false,
        returnHtmlForPath: null,
        dispatchExtraMessages: [],
        calls: [],
      };
      installMobileFetchMock(controls);
      const user = userEvent.setup();

      render(<App />);

      // Initial load succeeds and shows real chat content + pending decision badge
      await user.click(await screen.findByTestId("mobile-comm-supervisor-row"));
      expect(
        await screen.findByText("已完成首版战斗节奏评估，核心循环流畅。"),
      ).toBeInTheDocument();
      expect(screen.queryByTestId("mobile-tab-bar")).toBeNull();
      await user.click(await screen.findByTestId("unified-chat-header-back"));

      // Switch to mobile Inbox tab via Bottom-Sheet -> All Projects -> 收件箱 tab (scope preserves activeDomain)
      await user.click(await screen.findByTestId("mobile-tab-inbox"));
      await user.click(await screen.findByTestId("mobile-project-pill"));
      await user.click(await screen.findByTestId("mobile-project-sheet-all-projects"));
      expect(await screen.findByTestId("mobile-needs-you-page")).toBeInTheDocument();

      // Simulate transient network failures on reconnect (e.g. /api/dispatch/overview fails while waking up)
      controls.failEndpoints.add("/api/dispatch/overview");

      // Simulate WS disconnect then reconnect
      const firstWs = ReconnectMockWebSocket.instances[0]!;
      act(() => {
        firstWs.close(1006, "Abnormal closure");
      });

      await waitFor(
        () => {
          expect(ReconnectMockWebSocket.instances.length).toBeGreaterThan(1);
        },
        { timeout: 2500 },
      );

      // Wait for reconnect refreshAll to settle
      await new Promise((r) => setTimeout(r, 150));

      // Pending decision & projects MUST NOT be wiped out by the failed /api/dispatch/overview!
      expect(screen.getByText("选择战斗镜头风格")).toBeInTheDocument();
      expect(
        screen.queryByText("全部清空，暂无需要你拍板的事项"),
      ).not.toBeInTheDocument();
    } finally {
      Object.defineProperty(window, "innerWidth", {
        configurable: true,
        writable: true,
        value: origWidth,
      });
    }
  });

  it("2. re-syncs active project chat messages automatically when WS reconnects after disconnect", async () => {
    const controls: MockServerControls = {
      failEndpoints: new Set(),
      failAllNetwork: false,
      returnHtmlForPath: null,
      dispatchExtraMessages: [],
      calls: [],
    };
    installMobileFetchMock(controls);

    render(<App />);

    expect(
      await screen.findByText("已完成首版战斗节奏评估，核心循环流畅。"),
    ).toBeInTheDocument();

    // While app was disconnected in background, server received a new assistant reply
    controls.dispatchExtraMessages = [
      makeDispatchMessage(
        "msg-after-background-3",
        TEST_PROJECT.id,
        "dispatcher",
        "后台期间已完成断线重连后的最新交付汇报。",
        1_765_000_020_000,
      ),
    ];

    const firstWs = ReconnectMockWebSocket.instances[0]!;
    act(() => {
      firstWs.close(1006, "Background sleep");
    });

    // After WS reconnects, active project chat MUST automatically fetch & display the new message (well before 8s poll)
    expect(
      await screen.findByText(
        "后台期间已完成断线重连后的最新交付汇报。",
        {},
        { timeout: 2000 },
      ),
    ).toBeInTheDocument();
  });

  it("3. listens to Capacitor appStateChange foreground resume, detects zombie WebSocket without waiting for 15s backoff, and immediately refreshes data", async () => {
    const controls: MockServerControls = {
      failEndpoints: new Set(),
      failAllNetwork: false,
      returnHtmlForPath: null,
      dispatchExtraMessages: [],
      calls: [],
    };
    installMobileFetchMock(controls);

    render(<App />);

    expect(
      await screen.findByText("已完成首版战斗节奏评估，核心循环流畅。"),
    ).toBeInTheDocument();

    // Verify Capacitor App appStateChange listener was actually registered
    expect(appStateListeners.length).toBeGreaterThan(0);

    // Simulate going to background -> OS kills socket silently or puts it in backoff
    act(() => {
      for (const cb of appStateListeners) {
        cb({ isActive: false });
      }
    });

    // Simulate half-open zombie socket (no pong reply) AND new server message while in background
    ReconnectMockWebSocket.replyToPing = false;
    controls.dispatchExtraMessages = [
      makeDispatchMessage(
        "msg-foreground-resume-4",
        TEST_PROJECT.id,
        "dispatcher",
        "前台恢复后立即拉取到的最新消息。",
        1_765_000_030_000,
      ),
    ];

    const callsBeforeResume = controls.calls.filter(
      (p) => p === `/api/projects/${TEST_PROJECT.id}/dispatch`,
    ).length;

    // Return to foreground
    act(() => {
      for (const cb of appStateListeners) {
        cb({ isActive: true });
      }
    });

    // Must immediately trigger dispatch sync without waiting for 8s poll interval
    await waitFor(
      () => {
        const callsAfterResume = controls.calls.filter(
          (p) => p === `/api/projects/${TEST_PROJECT.id}/dispatch`,
        ).length;
        expect(callsAfterResume).toBeGreaterThan(callsBeforeResume);
      },
      { timeout: 1500 },
    );

    expect(
      await screen.findByText("前台恢复后立即拉取到的最新消息。"),
    ).toBeInTheDocument();
  });

  it("4. survives WebView cold/warm reload during transient wake-up network outage by preserving cached session/projects and showing clear recovery feedback instead of blank/empty onboarding screen", async () => {
    const controls: MockServerControls = {
      failEndpoints: new Set(),
      failAllNetwork: false,
      returnHtmlForPath: null,
      dispatchExtraMessages: [],
      calls: [],
    };
    installMobileFetchMock(controls);

    // First session: app loads normally and populates workspace + chat
    const firstRender = render(<App />);
    expect(
      await screen.findByText("已完成首版战斗节奏评估，核心循环流畅。"),
    ).toBeInTheDocument();

    // Unmount to simulate Android OS killing & recreating the WebView while backgrounded
    firstRender.unmount();

    // Now simulate waking up from background while 1 of the 17 endpoints (/api/skills) transiently fails during bootstrap
    controls.failEndpoints.add("/api/skills");

    render(<App />);

    // Projects and chat messages MUST still appear (partial failure of /api/skills MUST NOT wipe projects to []!)
    expect(
      await screen.findByText("已完成首版战斗节奏评估，核心循环流畅。"),
    ).toBeInTheDocument();
    expect(
      screen.queryByTestId("project-chat-empty-state"),
    ).not.toBeInTheDocument();
  });

  it("5. does NOT show misleading empty starter onboarding screen when initial bootstrap network fails completely after background WebView reload, and recovers when network returns", async () => {
    const controls: MockServerControls = {
      failEndpoints: new Set(),
      failAllNetwork: false,
      returnHtmlForPath: null,
      dispatchExtraMessages: [],
      calls: [],
    };
    installMobileFetchMock(controls);

    // First mount populates snapshot
    const firstRender = render(<App />);
    expect(
      await screen.findByText("已完成首版战斗节奏评估，核心循环流畅。"),
    ).toBeInTheDocument();
    firstRender.unmount();

    // Simulate WebView recreated while mobile radio is momentarily offline (non-401 network failure)
    controls.failAllNetwork = true;
    ReconnectMockWebSocket.autoOpen = false;

    render(<App />);

    // Should keep cached workspace content visible (NOT kick user to LoginView and NOT show empty onboarding)
    expect(
      await screen.findByText("已完成首版战斗节奏评估，核心循环流畅。"),
    ).toBeInTheDocument();
    expect(screen.queryByTestId("connection-sync-banner")).toBeInTheDocument();
    expect(
      screen.queryByTestId("project-chat-empty-state"),
    ).not.toBeInTheDocument();

    // Network comes back online -> clicking retry or firing online recovers cleanly
    controls.failAllNetwork = false;
    ReconnectMockWebSocket.autoOpen = true;
    controls.dispatchExtraMessages = [
      makeDispatchMessage(
        "msg-recovered-online-5",
        TEST_PROJECT.id,
        "dispatcher",
        "网络恢复后自动重拉同步成功。",
        1_765_000_040_000,
      ),
    ];

    act(() => {
      window.dispatchEvent(new Event("online"));
    });

    expect(
      await screen.findByText(
        "网络恢复后自动重拉同步成功。",
        {},
        { timeout: 3000 },
      ),
    ).toBeInTheDocument();
  });

  it("6. shows explicit sync-error recovery panel instead of empty starter welcome when chat dispatch fetch fails on initial/reloaded mount, and recovers on retry", async () => {
    const controls: MockServerControls = {
      failEndpoints: new Set([`/api/projects/${TEST_PROJECT.id}/dispatch`]),
      failAllNetwork: false,
      returnHtmlForPath: null,
      dispatchExtraMessages: [],
      calls: [],
    };
    installMobileFetchMock(controls);
    const user = userEvent.setup();

    render(<App />);

    // Must show error recovery panel instead of misleading empty starter welcome
    expect(
      await screen.findByTestId("dispatch-load-error-state"),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(`开始和「${TEST_PROJECT.name}」总控对话`),
    ).not.toBeInTheDocument();

    // Recover network and click retry
    controls.failEndpoints.delete(`/api/projects/${TEST_PROJECT.id}/dispatch`);
    await user.click(screen.getByTestId("dispatch-load-retry-button"));

    expect(
      await screen.findByText("已完成首版战斗节奏评估，核心循环流畅。"),
    ).toBeInTheDocument();
  });

  it("7. persists selectedProjectId across WebView reload so returning from background stays on the user's current project", async () => {
    const origWidth = window.innerWidth;
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: 390,
    });
    try {
      const controls: MockServerControls = {
        failEndpoints: new Set(),
        failAllNetwork: false,
        returnHtmlForPath: null,
        dispatchExtraMessages: [],
        calls: [],
      };
      installMobileFetchMock(controls);
      const user = userEvent.setup();

      const firstRender = render(<App />);
      await user.click(await screen.findByTestId("mobile-comm-supervisor-row"));
      expect(
        await screen.findByText("已完成首版战斗节奏评估，核心循环流畅。"),
      ).toBeInTheDocument();
      expect(screen.queryByTestId("mobile-tab-bar")).toBeNull();
      await user.click(await screen.findByTestId("unified-chat-header-back"));

      // Switch to second project via mobile Bottom-Sheet project switcher and stay on comm
      await user.click(await screen.findByTestId("mobile-tab-inbox"));
      await user.click(await screen.findByTestId("mobile-project-pill"));
      await user.click(
        await screen.findByTestId(`mobile-project-sheet-item-${TEST_PROJECT_2.id}`),
      );
      await user.click(await screen.findByTestId("mobile-tab-comm"));
      await waitFor(() => {
        expect(
          controls.calls.includes(`/api/projects/${TEST_PROJECT_2.id}/dispatch`),
        ).toBe(true);
      });

      // Simulate WebView reload
      firstRender.unmount();
      controls.calls = [];

      render(<App />);
      await waitFor(() => {
        expect(
          controls.calls.includes(`/api/projects/${TEST_PROJECT_2.id}/dispatch`),
        ).toBe(true);
      });
      expect(
        screen.getByTestId("mobile-header-context"),
      ).toHaveTextContent(TEST_PROJECT_2.name);
    } finally {
      Object.defineProperty(window, "innerWidth", {
        configurable: true,
        writable: true,
        value: origWidth,
      });
    }
  });

  it("8. StudioWsClient.reconnectNow detects half-open zombie socket via ping/pong timeout and opens a fresh socket", async () => {
    ReconnectMockWebSocket.replyToPing = false;
    const client = new StudioWsClient();
    client.connect();

    await waitFor(() => {
      expect(ReconnectMockWebSocket.instances.length).toBe(1);
      expect(ReconnectMockWebSocket.instances[0]!.readyState).toBe(1);
    });

    const zombieSocket = ReconnectMockWebSocket.instances[0]!;
    client.reconnectNow({ verifyOpenSocket: true, pongTimeoutMs: 60 });

    // Ping frame should have been sent over the open socket
    expect(
      zombieSocket.sent.some((frame) => frame.includes('"type":"ping"')),
    ).toBe(true);

    // Since zombie socket never replies pong, client must close it and create a fresh WS
    await waitFor(
      () => {
        expect(zombieSocket.readyState).toBe(3);
        expect(ReconnectMockWebSocket.instances.length).toBe(2);
        expect(ReconnectMockWebSocket.instances[1]!.readyState).toBe(1);
      },
      { timeout: 1000 },
    );

    client.disconnect();
  });

  it("9. clears cached workspace snapshot and transitions cleanly to LoginView when server confirms 401 session expiry on reconnect", async () => {
    const controls: MockServerControls = {
      failEndpoints: new Set(),
      unauthorizedEndpoints: new Set(),
      failAllNetwork: false,
      returnHtmlForPath: null,
      dispatchExtraMessages: [],
      calls: [],
    };
    installMobileFetchMock(controls);

    render(<App />);
    expect(
      await screen.findByText("已完成首版战斗节奏评估，核心循环流畅。"),
    ).toBeInTheDocument();

    // Server revokes/expires the session while app was in background
    controls.unauthorizedEndpoints!.add("/api/projects");
    controls.unauthorizedEndpoints!.add("/api/auth/me");

    act(() => {
      for (const cb of appStateListeners) {
        cb({ isActive: true });
      }
    });

    // Should clear cached snapshot and present clear session-expired notice on LoginView
    expect(
      await screen.findByText("当前会话已失效或设备授权已撤销，请重新登录或配对。"),
    ).toBeInTheDocument();
    expect(
      window.localStorage.getItem("gamestudio_workspace_snapshot_v1"),
    ).toBeNull();
  });

  it("10. rejects non-JSON HTML 200 responses with ApiError instead of returning null and corrupting state", async () => {
    const controls: MockServerControls = {
      failEndpoints: new Set(),
      failAllNetwork: false,
      returnHtmlForPath: "/api/projects",
      dispatchExtraMessages: [],
      calls: [],
    };
    installMobileFetchMock(controls);

    await expect(api.listProjects()).rejects.toMatchObject({
      name: "ApiError",
      status: 502,
      code: "INVALID_JSON_RESPONSE",
    } satisfies Partial<ApiError>);
  });
});

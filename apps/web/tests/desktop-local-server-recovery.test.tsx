import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Project, User } from "@gamestudio/protocol";
import { App } from "../src/App";
import {
  isLocalLoopbackServerUrl,
  setAppSessionToken,
  setServerBaseUrl,
} from "../src/lib/runtime";
import { StudioProvider, useStudio } from "../src/lib/store";

const TEST_USER: User = {
  id: "u-producer-1",
  username: "admin",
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
  id: "proj-desktop-1",
  name: "StarRogue",
  slug: "star-rogue",
  description: "桌面端断线自愈回归测试项目",
  engineType: "unity",
  priority: 90,
  status: "active",
  defaultWorkspaceMode: "git_worktree",
  baseBranch: "main",
  gitRemote: "origin",
  artifactRetentionDays: 30,
  settings: {},
  createdAt: 1_765_000_000_000,
  updatedAt: 1_765_000_000_000,
};

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

class RecoveryMockWebSocket {
  static instances: RecoveryMockWebSocket[] = [];
  static autoOpen = true;

  readyState = 0;
  onopen: ((ev: Event) => void) | null = null;
  onmessage: ((ev: MessageEvent) => void) | null = null;
  onerror: ((ev: Event) => void) | null = null;
  onclose: ((ev: CloseEvent) => void) | null = null;

  constructor(public readonly url: string) {
    RecoveryMockWebSocket.instances.push(this);
    if (RecoveryMockWebSocket.autoOpen) {
      queueMicrotask(() => {
        if (this.readyState === 0) {
          this.readyState = 1;
          this.onopen?.(new Event("open"));
        }
      });
    }
  }

  send(data: string): void {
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

  close(code = 1000, reason = ""): void {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.onclose?.(new CloseEvent("close", { code, reason }));
  }
}

interface MockControlPlaneState {
  meAvailable: boolean;
  dataAvailable: boolean;
  meAttempts: number;
  projectListAttempts: number;
}

function installDesktopFetchMock(state: MockControlPlaneState) {
  return vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const rawUrl =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;
    const pathname = new URL(rawUrl, "http://127.0.0.1:3900").pathname;

    if (pathname === "/api/auth/me") {
      state.meAttempts += 1;
      if (!state.meAvailable) {
        throw new TypeError("Failed to fetch");
      }
      return jsonResponse({ user: TEST_USER, producerMemberId: "mem-1" });
    }

    if (!state.dataAvailable) {
      throw new TypeError("Failed to fetch");
    }

    if (pathname === "/api/projects") {
      state.projectListAttempts += 1;
      return jsonResponse({ projects: [TEST_PROJECT] });
    }
    if (pathname === `/api/projects/${TEST_PROJECT.id}/dispatch`) {
      return jsonResponse({
        thread: {
          projectId: TEST_PROJECT.id,
          orcaRepoPath: "/Volumes/FData/GameStudio",
          status: "idle",
          dispatcherAgent: "opencode2",
          dispatcherModel: "",
          activeGoal: "",
          latestDigest: "",
          lastError: null,
          interruptedTurn: null,
          createdAt: 1_765_000_000_000,
          updatedAt: 1_765_000_000_000,
        },
        messages: [
          {
            id: "msg-ready-1",
            projectId: TEST_PROJECT.id,
            role: "dispatcher",
            kind: "text",
            contentMd: "桌面控制面已就绪。",
            payload: {},
            status: "sent",
            decisionChoice: null,
            createdAt: 1_765_000_001_000,
            resolvedAt: null,
          },
        ],
        messagePagination: {
          totalCount: 1,
          hasMoreOlder: false,
          hasMoreNewer: false,
          oldestCursor: "msg-ready-1",
          newestCursor: "msg-ready-1",
        },
        userMessageOutline: [],
        tickets: [],
        jobs: [],
        edges: [],
      });
    }
    if (pathname === `/api/projects/${TEST_PROJECT.id}/dag`) {
      return jsonResponse({
        tasks: [],
        runsByTask: {},
        edges: [],
      });
    }
    if (pathname === "/api/dispatch/overview") {
      return jsonResponse({
        projects: [
          {
            projectId: TEST_PROJECT.id,
            projectName: TEST_PROJECT.name,
            threadStatus: "idle",
            activeWorkersCount: 0,
            pendingDecisionCount: 0,
            totalJobsCount: 0,
            doneJobsCount: 0,
            activeGoal: "",
            latestDigest: "",
            repoPath: "/Volumes/FData/GameStudio",
            dispatcherAgent: "opencode2",
            dispatcherModel: "",
            updatedAt: 1_765_000_000_000,
          },
        ],
        pendingDecisions: [],
        pendingEvolutionCount: 0,
        pendingEvolutions: [],
      });
    }
    if (pathname === "/api/inbox") return jsonResponse({ blockers: [], gates: [] });
    if (pathname === "/api/chats") return jsonResponse({ chats: [] });
    if (pathname === "/api/runners") return jsonResponse({ runners: [] });
    if (pathname === "/api/locks") return jsonResponse({ locks: [], waitQueue: [] });
    if (pathname === "/api/runner-tokens") return jsonResponse({ tokens: [] });
    if (pathname === "/api/skills") return jsonResponse({ skills: [] });
    if (pathname === "/api/roles") return jsonResponse({ roles: [] });
    if (pathname === "/api/members") return jsonResponse({ members: [] });
    if (pathname === "/api/workflows/templates") return jsonResponse({ templates: [] });
    if (pathname === "/api/workflows/runs") return jsonResponse({ runs: [] });
    if (pathname === "/api/discussions") return jsonResponse({ discussions: [] });
    if (pathname === "/api/users") return jsonResponse({ users: [TEST_USER] });
    if (pathname === "/api/runtime/status") {
      return jsonResponse({
        status: {
          available: true,
          appRunning: true,
          reachable: true,
          driverName: "acp",
          runtimeId: "local",
          appVersion: "1.0.0",
          hosts: [],
          agents: [],
          providers: [],
          error: null,
        },
      });
    }
    if (pathname === "/api/studio/settings") {
      return jsonResponse({
        settings: {
          dispatcherAgent: "opencode2",
          dispatcherModel: "",
          workerAgent: "antigravity",
          workerModel: "",
          trustLevel: "key_decisions",
        },
      });
    }
    if (pathname === "/api/subscription/usage") {
      return jsonResponse({
        usage: { providers: [], updatedAt: Date.now(), overallState: "plenty" },
      });
    }
    if (pathname === "/api/lan/status") {
      return jsonResponse({ enabled: true, pendingRequests: [], pairedDevices: [] });
    }
    if (pathname === "/api/relay/config") {
      return jsonResponse({ config: { enabled: false } });
    }
    if (pathname === "/healthz") {
      return jsonResponse({ status: "ok", serverVersion: "0.4.4" });
    }
    return jsonResponse({});
  });
}

function installTauriInvokeMock(
  onEnsure: () => Promise<{ localServerAvailable: boolean; serverUrl: string }>,
) {
  const invokeCalls: string[] = [];
  (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = {
    invoke: vi.fn(async (cmd: string) => {
      invokeCalls.push(cmd);
      if (cmd === "get_desktop_runtime_info") {
        return {
          serverUrl: "http://127.0.0.1:3900",
          managedServer: false,
          appVersion: "0.4.4",
          localServerAvailable: true,
        };
      }
      if (cmd === "ensure_local_server") {
        return await onEnsure();
      }
      return null;
    }),
  };
  return invokeCalls;
}

describe("Desktop local server wakeup & never-give-up reconnect (TDD)", () => {
  beforeEach(() => {
    window.localStorage.clear();
    RecoveryMockWebSocket.instances = [];
    RecoveryMockWebSocket.autoOpen = true;
    vi.stubGlobal("WebSocket", RecoveryMockWebSocket);
    if (!window.matchMedia) {
      vi.stubGlobal(
        "matchMedia",
        vi.fn(() => ({
          matches: false,
          addListener: vi.fn(),
          removeListener: vi.fn(),
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
        })),
      );
    }
    if (!Element.prototype.scrollIntoView) {
      Element.prototype.scrollIntoView = vi.fn();
    }
  });

  afterEach(() => {
    vi.useRealTimers();
    delete (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("identifies loopback control-plane URLs vs remote LAN / Relay URLs", () => {
    expect(isLocalLoopbackServerUrl("http://127.0.0.1:3900")).toBe(true);
    expect(isLocalLoopbackServerUrl("http://localhost:3900")).toBe(true);
    expect(isLocalLoopbackServerUrl("http://[::1]:3900")).toBe(true);
    expect(isLocalLoopbackServerUrl("http://192.168.1.50:3900")).toBe(false);
    expect(isLocalLoopbackServerUrl("https://relay.example.com/r/node1")).toBe(false);

    setServerBaseUrl("");
    expect(isLocalLoopbackServerUrl("")).toBe(false);

    (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = {};
    expect(isLocalLoopbackServerUrl("")).toBe(true);
  });

  it("Case A: manual '立即重连' invokes ensure_local_server first and clears disconnect banner once local server wakes", async () => {
    setServerBaseUrl("http://127.0.0.1:3900");
    setAppSessionToken("desktop-token-a");

    const state: MockControlPlaneState = {
      meAvailable: true,
      dataAvailable: true,
      meAttempts: 0,
      projectListAttempts: 0,
    };
    const eventOrder: string[] = [];

    installDesktopFetchMock(state);
    installTauriInvokeMock(async () => {
      eventOrder.push("ensure_local_server");
      state.dataAvailable = true;
      RecoveryMockWebSocket.autoOpen = true;
      return {
        localServerAvailable: true,
        serverUrl: "http://127.0.0.1:3900",
      };
    });

    const user = userEvent.setup();
    render(<App />);

    expect(await screen.findByText("桌面控制面已就绪。")).toBeInTheDocument();

    // Simulate local server dying mid-session
    state.dataAvailable = false;
    RecoveryMockWebSocket.autoOpen = false;
    act(() => {
      for (const ws of RecoveryMockWebSocket.instances) {
        ws.close(1006, "server down");
      }
    });

    const retryBtn = await screen.findByTestId("connection-sync-retry-button");
    expect(screen.getByTestId("connection-sync-banner")).toBeInTheDocument();

    await user.click(retryBtn);

    await waitFor(() => {
      expect(eventOrder).toContain("ensure_local_server");
      expect(screen.queryByTestId("connection-sync-banner")).toBeNull();
    });
  });

  it("Case B: auto-retry keeps retrying beyond 3 attempts (1500 -> 3000 -> 6000 -> 15000ms) with throttled ensure_local_server wakeups", async () => {
    vi.useFakeTimers();
    setServerBaseUrl("http://127.0.0.1:3900");
    setAppSessionToken("desktop-token-b");

    const state: MockControlPlaneState = {
      meAvailable: true,
      dataAvailable: false,
      meAttempts: 0,
      projectListAttempts: 0,
    };
    RecoveryMockWebSocket.autoOpen = false;
    installDesktopFetchMock(state);

    let ensureCalls = 0;
    installTauriInvokeMock(async () => {
      ensureCalls += 1;
      // Only revive server on the 2nd throttled wakeup (attempt 4 at >= 15s)
      if (ensureCalls >= 2) {
        state.dataAvailable = true;
      }
      return {
        localServerAvailable: state.dataAvailable,
        serverUrl: "http://127.0.0.1:3900",
      };
    });

    function Probe() {
      const { syncStatus, projects } = useStudio();
      return (
        <div>
          <span data-testid="probe-sync">{syncStatus}</span>
          <span data-testid="probe-projects">{projects.length}</span>
        </div>
      );
    }

    render(
      <StudioProvider>
        <Probe />
      </StudioProvider>,
    );

    // Let bootstrap + initial failing refreshAll settle -> schedules retry 1 at 1500ms
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });
    expect(screen.getByTestId("probe-sync")).toHaveTextContent("error");
    expect(ensureCalls).toBe(0);

    // Retry 1 (1500ms): triggers 1st ensure_local_server (still down)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1500);
    });
    expect(ensureCalls).toBe(1);

    // Retry 2 (3000ms) & Retry 3 (6000ms): throttled (< 15s elapsed since Retry 1)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(6000);
    });
    expect(ensureCalls).toBe(1);

    // Retry 4 (15000ms): MUST STILL RUN beyond attempt 3 & elapsed >= 15s -> triggers 2nd ensure_local_server and recovers!
    await act(async () => {
      await vi.advanceTimersByTimeAsync(15000);
    });
    expect(ensureCalls).toBe(2);
    expect(screen.getByTestId("probe-sync")).toHaveTextContent("idle");
    expect(screen.getByTestId("probe-projects")).toHaveTextContent("1");
  });

  it("Case C: cold-start bootstrap invokes ensure_local_server when initial /api/auth/me hits network error and authenticates after wakeup", async () => {
    setServerBaseUrl("http://127.0.0.1:3900");
    setAppSessionToken("desktop-token-c");

    const state: MockControlPlaneState = {
      meAvailable: false,
      dataAvailable: true,
      meAttempts: 0,
      projectListAttempts: 0,
    };
    installDesktopFetchMock(state);

    let ensureCalls = 0;
    installTauriInvokeMock(async () => {
      ensureCalls += 1;
      state.meAvailable = true;
      return {
        localServerAvailable: true,
        serverUrl: "http://127.0.0.1:3900",
      };
    });

    function Probe() {
      const { authStatus, projects } = useStudio();
      return (
        <div>
          <span data-testid="probe-auth">{authStatus}</span>
          <span data-testid="probe-count">{projects.length}</span>
        </div>
      );
    }

    render(
      <StudioProvider>
        <Probe />
      </StudioProvider>,
    );

    await waitFor(() => {
      expect(ensureCalls).toBe(1);
      expect(screen.getByTestId("probe-auth")).toHaveTextContent("authenticated");
      expect(screen.getByTestId("probe-count")).toHaveTextContent("1");
    });
  });
});

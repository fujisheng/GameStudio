import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Project, User } from "@gamestudio/protocol";
import { App } from "../src/App";
import {
  formatDesktopDiagnosticsReport,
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
  loginAvailable?: boolean;
  meAttempts: number;
  loginAttempts?: number;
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

    if (pathname === "/api/auth/login") {
      state.loginAttempts = (state.loginAttempts ?? 0) + 1;
      if (state.loginAvailable === false) {
        throw new TypeError("Failed to fetch");
      }
      return jsonResponse({
        user: TEST_USER,
        producerMemberId: "mem-1",
        sessionToken: "desktop-login-token",
      });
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
    window.localStorage.setItem("gamestudio_v3_startup", "last_location");
    window.localStorage.setItem("gamestudio_selected_project_id", "proj-desktop-1");
    window.localStorage.setItem("gamestudio_active_tab", "chat");
    window.localStorage.setItem("gamestudio_project_view", "chat");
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
    delete (window as unknown as { __TAURI__?: unknown }).__TAURI__;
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

  it("Case D: cold-start proactively invokes ensure_local_server BEFORE /api/auth/me when localServerRunning is false", async () => {
    setServerBaseUrl("http://127.0.0.1:3900");
    setAppSessionToken("desktop-token-d");

    const state: MockControlPlaneState = {
      meAvailable: false,
      dataAvailable: true,
      meAttempts: 0,
      projectListAttempts: 0,
    };
    const timeline: string[] = [];
    const baseFetch = installDesktopFetchMock(state);
    const wrappedFetch = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const rawUrl =
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url;
      const pathname = new URL(rawUrl, "http://127.0.0.1:3900").pathname;
      if (pathname === "/api/auth/me") {
        timeline.push("fetch:/api/auth/me");
      }
      return await baseFetch.getMockImplementation()!(input, init);
    });
    expect(wrappedFetch).toBeDefined();

    (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = {
      invoke: vi.fn(async (cmd: string) => {
        timeline.push(`invoke:${cmd}`);
        if (cmd === "get_desktop_runtime_info") {
          return {
            serverUrl: "http://127.0.0.1:3900",
            managedServer: false,
            appVersion: "0.4.12",
            localServerAvailable: false,
            localServerRunning: false,
            canLaunchLocalServer: true,
          };
        }
        if (cmd === "ensure_local_server") {
          state.meAvailable = true;
          return {
            serverUrl: "http://127.0.0.1:3900",
            managedServer: true,
            appVersion: "0.4.12",
            localServerAvailable: true,
            localServerRunning: true,
            canLaunchLocalServer: true,
            serverSource: "bundled",
          };
        }
        return null;
      }),
    };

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
      expect(screen.getByTestId("probe-auth")).toHaveTextContent("authenticated");
      expect(screen.getByTestId("probe-count")).toHaveTextContent("1");
    });

    const ensureIdx = timeline.indexOf("invoke:ensure_local_server");
    const firstMeIdx = timeline.indexOf("fetch:/api/auth/me");
    expect(ensureIdx).toBeGreaterThan(-1);
    expect(firstMeIdx).toBeGreaterThan(ensureIdx);
    expect(state.meAttempts).toBe(1);
  });

  it("Case E: submitting login on LoginView wakes stopped local server and retries login transparently", async () => {
    setServerBaseUrl("http://127.0.0.1:3900");

    const state: MockControlPlaneState = {
      meAvailable: false,
      dataAvailable: true,
      loginAvailable: false,
      meAttempts: 0,
      loginAttempts: 0,
      projectListAttempts: 0,
    };
    installDesktopFetchMock(state);

    let ensureCalls = 0;
    (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = {
      invoke: vi.fn(async (cmd: string) => {
        if (cmd === "get_desktop_runtime_info") {
          return {
            serverUrl: "http://127.0.0.1:3900",
            managedServer: false,
            appVersion: "0.4.12",
            localServerAvailable: false,
            localServerRunning: false,
            canLaunchLocalServer: true,
          };
        }
        if (cmd === "ensure_local_server") {
          ensureCalls += 1;
          if (ensureCalls >= 2) {
            state.loginAvailable = true;
            state.meAvailable = true;
          }
          return {
            serverUrl: "http://127.0.0.1:3900",
            managedServer: ensureCalls >= 2,
            appVersion: "0.4.12",
            localServerAvailable: ensureCalls >= 2,
            localServerRunning: ensureCalls >= 2,
            canLaunchLocalServer: true,
          };
        }
        return null;
      }),
    };

    const user = userEvent.setup();
    render(<App />);

    const pwdInput = await screen.findByLabelText("登录口令");
    await user.type(pwdInput, "gamestudio");
    await user.click(screen.getByRole("button", { name: /进入创作台/ }));

    expect(await screen.findByText("桌面控制面已就绪。")).toBeInTheDocument();
    expect(ensureCalls).toBe(2);
    expect(state.loginAttempts).toBe(2);
  });

  it("Case F: LoginView displays desktop server diagnostic & retry button, and recovers on local-server-recovered event", async () => {
    setServerBaseUrl("http://127.0.0.1:3900");
    setAppSessionToken("desktop-token-f");

    const state: MockControlPlaneState = {
      meAvailable: false,
      dataAvailable: true,
      meAttempts: 0,
      projectListAttempts: 0,
    };
    installDesktopFetchMock(state);

    let recoveredHandler: (() => void) | null = null;
    let shouldSucceedOnRetry = false;
    (window as unknown as { __TAURI__?: unknown }).__TAURI__ = {
      event: {
        listen: vi.fn((event: string, handler: () => void) => {
          if (event === "local-server-recovered") {
            recoveredHandler = handler;
          }
          return () => {};
        }),
      },
    };
    (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = {
      invoke: vi.fn(async (cmd: string) => {
        if (cmd === "get_desktop_runtime_info") {
          return {
            serverUrl: "http://127.0.0.1:3900",
            managedServer: false,
            appVersion: "0.4.12",
            localServerAvailable: false,
            localServerRunning: false,
            canLaunchLocalServer: true,
            lastServerError: "未找到本机 node 运行环境",
          };
        }
        if (cmd === "ensure_local_server") {
          if (shouldSucceedOnRetry) {
            state.meAvailable = true;
            return {
              serverUrl: "http://127.0.0.1:3900",
              managedServer: true,
              appVersion: "0.4.12",
              localServerAvailable: true,
              localServerRunning: true,
              canLaunchLocalServer: true,
              lastServerError: null,
            };
          }
          return {
            serverUrl: "http://127.0.0.1:3900",
            managedServer: false,
            appVersion: "0.4.12",
            localServerAvailable: false,
            localServerRunning: false,
            canLaunchLocalServer: true,
            lastServerError: "未找到本机 node 运行环境",
          };
        }
        return null;
      }),
    };

    const user = userEvent.setup();
    render(<App />);

    const diagBox = await screen.findByTestId("desktop-local-server-error");
    expect(diagBox).toHaveTextContent("未找到本机 node 运行环境");

    // Clicking retry triggers ensure_local_server; when still failing it keeps diagnostic,
    // and when local-server-recovered fires with saved token, workspace recovers automatically!
    const retryBtn = screen.getByTestId("desktop-local-server-retry");
    await user.click(retryBtn);
    expect(screen.getByTestId("desktop-local-server-error")).toBeInTheDocument();

    shouldSucceedOnRetry = true;
    state.meAvailable = true;
    act(() => {
      recoveredHandler?.();
    });

    expect(await screen.findByText("桌面控制面已就绪。")).toBeInTheDocument();
  });

  it("Case G: LoginView surfaces serverLogPath and real desktopServerError on submit failure, and clears stale errorMsg on recovery", async () => {
    setServerBaseUrl("http://127.0.0.1:3900");

    const state: MockControlPlaneState = {
      meAvailable: false,
      loginAvailable: false,
      dataAvailable: true,
      meAttempts: 0,
      loginAttempts: 0,
      projectListAttempts: 0,
    };
    installDesktopFetchMock(state);

    let recoveredHandler: (() => void) | null = null;
    (window as unknown as { gsDesktop?: unknown }).gsDesktop = {
      runtime: "electron",
      platform: "win32",
      listen: vi.fn((event: string, handler: (ev: { event: string; payload: unknown }) => void) => {
        if (event === "local-server-recovered") {
          recoveredHandler = () => handler({ event, payload: { port: 3900 } });
        }
        return () => {};
      }),
      invoke: vi.fn(async (cmd: string) => {
        if (cmd === "get_desktop_runtime_info" || cmd === "ensure_local_server") {
          return {
            serverUrl: "http://127.0.0.1:3900",
            managedServer: false,
            appVersion: "0.5.0",
            localServerAvailable: false,
            localServerRunning: false,
            canLaunchLocalServer: true,
            lastServerError: "本机服务端启动后立即退出（code=1）：BOOM_WINDOWS_LOG",
            serverLogPath: "C:\\Users\\Alice\\.gamestudio\\server-daemon.log",
            launchLogPath: "C:\\Users\\Alice\\.gamestudio\\desktop-launch.log",
          };
        }
        return null;
      }),
    };

    const user = userEvent.setup();
    render(<App />);

    const diagBox = await screen.findByTestId("desktop-local-server-error");
    expect(diagBox).toHaveTextContent("BOOM_WINDOWS_LOG");
    expect(diagBox).toHaveTextContent("C:\\Users\\Alice\\.gamestudio\\server-daemon.log");

    const pwdInput = await screen.findByLabelText("登录口令");
    await user.type(pwdInput, "gamestudio");
    await user.click(screen.getByRole("button", { name: /进入创作台/ }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("BOOM_WINDOWS_LOG");
    expect(alert).not.toHaveTextContent("请检查地址和端口");

    act(() => {
      recoveredHandler?.();
    });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.queryByTestId("desktop-local-server-error")).not.toBeInTheDocument();
  });

  it("Case H: submit surfaces fresh ensure_local_server failure without stale React closure fallback", async () => {
    setServerBaseUrl("http://127.0.0.1:3900");

    const state: MockControlPlaneState = {
      meAvailable: false,
      loginAvailable: false,
      dataAvailable: true,
      meAttempts: 0,
      loginAttempts: 0,
      projectListAttempts: 0,
    };
    installDesktopFetchMock(state);

    let ensureCalls = 0;
    (window as unknown as { gsDesktop?: unknown }).gsDesktop = {
      runtime: "electron",
      platform: "win32",
      listen: vi.fn(() => () => {}),
      invoke: vi.fn(async (cmd: string) => {
        if (cmd === "get_desktop_runtime_info") {
          return {
            serverUrl: "http://127.0.0.1:3900",
            managedServer: false,
            appVersion: "0.5.1",
            localServerAvailable: true,
            localServerRunning: true,
            canLaunchLocalServer: true,
            lastServerError: null,
            serverLogPath: "C:\\Users\\Alice\\.gamestudio\\server-daemon.log",
            launchLogPath: "C:\\Users\\Alice\\.gamestudio\\desktop-launch.log",
          };
        }
        if (cmd === "ensure_local_server") {
          ensureCalls += 1;
          if (ensureCalls === 1) {
            return {
              serverUrl: "http://127.0.0.1:3900",
              managedServer: true,
              appVersion: "0.5.1",
              localServerAvailable: true,
              localServerRunning: true,
              canLaunchLocalServer: true,
              corsAllowsElectron: true,
              lastServerError: null,
              serverLogPath: "C:\\Users\\Alice\\.gamestudio\\server-daemon.log",
              launchLogPath: "C:\\Users\\Alice\\.gamestudio\\desktop-launch.log",
            };
          }
          return {
            serverUrl: "http://127.0.0.1:3900",
            managedServer: false,
            appVersion: "0.5.1",
            localServerAvailable: false,
            localServerRunning: false,
            canLaunchLocalServer: true,
            lastServerError: "STALE_CLOSURE_REAL_ERROR_42",
            serverLogPath: "C:\\Users\\Alice\\.gamestudio\\server-daemon.log",
            launchLogPath: "C:\\Users\\Alice\\.gamestudio\\desktop-launch.log",
          };
        }
        return null;
      }),
    };

    const user = userEvent.setup();
    render(<App />);

    const pwdInput = await screen.findByLabelText("登录口令");
    expect(screen.queryByTestId("desktop-local-server-error")).not.toBeInTheDocument();
    await user.type(pwdInput, "gamestudio");
    await user.click(screen.getByRole("button", { name: /进入创作台/ }));

    await waitFor(() => {
      expect(ensureCalls).toBe(2);
    });
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("STALE_CLOSURE_REAL_ERROR_42");
    expect(alert).not.toHaveTextContent("请检查地址和端口");
  });

  it("Case I: surfaces proxy interception from get_desktop_diagnostics and supports copy diagnostics + open logs actions", async () => {
    setServerBaseUrl("http://127.0.0.1:3900");

    const state: MockControlPlaneState = {
      meAvailable: false,
      loginAvailable: false,
      dataAvailable: true,
      meAttempts: 0,
      loginAttempts: 0,
      projectListAttempts: 0,
    };
    installDesktopFetchMock(state);

    const writeText = vi.fn(async (_text: string) => undefined);
    const invokeCalls: string[] = [];
    (window as unknown as { gsDesktop?: unknown }).gsDesktop = {
      runtime: "electron",
      platform: "win32",
      listen: vi.fn(() => () => {}),
      invoke: vi.fn(async (cmd: string) => {
        invokeCalls.push(cmd);
        if (cmd === "get_desktop_runtime_info" || cmd === "ensure_local_server") {
          return {
            serverUrl: "http://127.0.0.1:3900",
            managedServer: true,
            appVersion: "0.5.1",
            localServerAvailable: true,
            localServerRunning: true,
            canLaunchLocalServer: true,
            corsAllowsElectron: true,
            lastServerError: null,
            serverLogPath: "C:\\Users\\Alice\\.gamestudio\\server-daemon.log",
            launchLogPath: "C:\\Users\\Alice\\.gamestudio\\desktop-launch.log",
          };
        }
        if (cmd === "get_desktop_diagnostics") {
          return {
            appVersion: "0.5.1",
            platform: "win32",
            arch: "x64",
            electronVersion: "45.8.2",
            chromeVersion: "156.0.0.0",
            nodeVersion: "22.24.0",
            isPackaged: true,
            execPath: "C:\\Users\\Alice\\AppData\\Local\\Programs\\GameStudio\\GameStudio.exe",
            resourceDir: "C:\\Users\\Alice\\AppData\\Local\\Programs\\GameStudio\\resources",
            resolvedStudioRoot: "C:\\Users\\Alice\\AppData\\Local\\Programs\\GameStudio\\resources\\server-runtime",
            resolvedStudioSource: "bundled",
            nodeBin: "C:\\Users\\Alice\\AppData\\Local\\Programs\\GameStudio\\resources\\server-runtime\\bin\\node.exe",
            webDistDir: "C:\\Users\\Alice\\AppData\\Local\\Programs\\GameStudio\\resources\\web-dist",
            dataDir: "C:\\Users\\Alice\\.gamestudio",
            serverUrl: "http://127.0.0.1:3900",
            activePort: 3900,
            managedServer: true,
            localServerRunning: true,
            canLaunchLocalServer: true,
            serverSource: "bundled",
            spawnMode: "win32_native_create_no_window",
            nativeSpawnerAvailable: true,
            nativeSpawnerError: null,
            proxyForLocalServer: "PROXY 127.0.0.1:7890",
            probe: {
              probe: "healthy",
              serverVersion: "0.5.1",
              serverPid: 4321,
              corsAllowsElectron: true,
              error: null,
            },
            lastServerError: null,
            serverLogPath: "C:\\Users\\Alice\\.gamestudio\\server-daemon.log",
            launchLogPath: "C:\\Users\\Alice\\.gamestudio\\desktop-launch.log",
            launchLogTail: "spawnMode=win32_native_create_no_window",
            serverLogTail: "listening 3900",
          };
        }
        if (cmd === "open_log_directory") {
          return { ok: true, path: "C:\\Users\\Alice\\.gamestudio", error: null };
        }
        return null;
      }),
    };

    const user = userEvent.setup();
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });
    render(<App />);

    const pwdInput = await screen.findByLabelText("登录口令");
    await user.type(pwdInput, "gamestudio");
    await user.click(screen.getByRole("button", { name: /进入创作台/ }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("PROXY 127.0.0.1:7890");
    expect(alert).toHaveTextContent("127.0.0.1");

    const copyBtn = await screen.findByTestId("desktop-copy-diagnostics");
    await user.click(copyBtn);
    await waitFor(() => {
      expect(writeText).toHaveBeenCalledTimes(1);
    });
    const copied = String(writeText.mock.calls[0]?.[0] ?? "");
    expect(copied).toContain("win32_native_create_no_window");
    expect(copied).toContain("PROXY 127.0.0.1:7890");
    expect(copied).toContain("server-daemon.log");

    const openLogsBtn = screen.getByTestId("desktop-open-logs");
    await user.click(openLogsBtn);
    await waitFor(() => {
      expect(invokeCalls).toContain("open_log_directory");
    });
  });

  it("Case J: does NOT clear desktopServerError when localServerRunning is true alongside error or corsAllowsElectron=false", async () => {
    setServerBaseUrl("http://127.0.0.1:3900");

    const state: MockControlPlaneState = {
      meAvailable: false,
      dataAvailable: true,
      meAttempts: 0,
      projectListAttempts: 0,
    };
    installDesktopFetchMock(state);

    (window as unknown as { gsDesktop?: unknown }).gsDesktop = {
      runtime: "electron",
      platform: "win32",
      listen: vi.fn(() => () => {}),
      invoke: vi.fn(async (cmd: string) => {
        if (cmd === "get_desktop_runtime_info" || cmd === "ensure_local_server") {
          return {
            serverUrl: "http://127.0.0.1:3900",
            managedServer: false,
            appVersion: "0.5.1",
            localServerAvailable: true,
            localServerRunning: true,
            canLaunchLocalServer: true,
            corsAllowsElectron: false,
            lastServerError: "旧版服务端未允许跨域访问",
            serverLogPath: "C:\\Users\\Alice\\.gamestudio\\server-daemon.log",
            launchLogPath: "C:\\Users\\Alice\\.gamestudio\\desktop-launch.log",
          };
        }
        return null;
      }),
    };

    render(<App />);

    const diagBox = await screen.findByTestId("desktop-local-server-error");
    expect(diagBox).toHaveTextContent("旧版服务端未允许跨域访问");
  });

  it("Case K: shows stale server PID/version/path + one-click '结束旧服务并重试' button and recovers cleanly", async () => {
    setServerBaseUrl("http://127.0.0.1:3900");

    const state: MockControlPlaneState = {
      meAvailable: false,
      loginAvailable: false,
      dataAvailable: true,
      meAttempts: 0,
      loginAttempts: 0,
      projectListAttempts: 0,
    };
    installDesktopFetchMock(state);

    const invokeCalls: Array<{ cmd: string; args?: unknown }> = [];
    const writeText = vi.fn(async (_text: string) => undefined);
    const staleInfo = {
      port: 3900,
      serverVersion: "0.4.12",
      pid: 7788,
      imageName: "node.exe",
      executablePath: "C:\\Users\\Alice\\AppData\\Local\\GameStudio\\server-runtime\\bin\\node.exe",
      commandLine: '"node.exe" "C:\\Users\\Alice\\AppData\\Local\\GameStudio\\server-runtime\\apps\\server\\dist\\index.js"',
      matchedSignature: true,
      matchReason: "server_runtime",
      accessDenied: true,
      requiresElevation: true,
      stopAttempted: true,
      stopError: "Access is denied",
    };

    (window as unknown as { gsDesktop?: unknown }).gsDesktop = {
      runtime: "electron",
      platform: "win32",
      listen: vi.fn(() => () => {}),
      invoke: vi.fn(async (cmd: string, args?: unknown) => {
        invokeCalls.push({ cmd, args });
        if (cmd === "get_desktop_runtime_info" || cmd === "ensure_local_server") {
          return {
            serverUrl: "http://127.0.0.1:3900",
            managedServer: false,
            appVersion: "0.6.1",
            localServerAvailable: false,
            localServerRunning: false,
            canLaunchLocalServer: true,
            corsAllowsElectron: false,
            serverVersion: "0.4.12",
            serverPid: 7788,
            staleServer: staleInfo,
            lastServerError: "端口 3900 上运行着旧版不兼容服务端 (v0.4.12, PID=7788)，权限不足未能自动结束，请点击「结束旧服务并重试」",
            serverLogPath: "C:\\Users\\Alice\\.gamestudio\\server-daemon.log",
            launchLogPath: "C:\\Users\\Alice\\.gamestudio\\desktop-launch.log",
          };
        }
        if (cmd === "get_desktop_diagnostics") {
          return {
            appVersion: "0.6.1",
            platform: "win32",
            arch: "x64",
            electronVersion: "45.8.2",
            chromeVersion: "156.0.0.0",
            nodeVersion: "22.24.0",
            isPackaged: true,
            execPath: "C:\\Users\\Alice\\AppData\\Local\\Programs\\GameStudio\\GameStudio.exe",
            resourceDir: "C:\\Users\\Alice\\AppData\\Local\\Programs\\GameStudio\\resources",
            resolvedStudioRoot: "C:\\Users\\Alice\\AppData\\Local\\Programs\\GameStudio\\resources\\server-runtime",
            resolvedStudioSource: "bundled",
            nodeBin: "C:\\Users\\Alice\\AppData\\Local\\Programs\\GameStudio\\resources\\server-runtime\\bin\\node.exe",
            webDistDir: "C:\\Users\\Alice\\AppData\\Local\\Programs\\GameStudio\\resources\\web-dist",
            dataDir: "C:\\Users\\Alice\\.gamestudio",
            serverUrl: "http://127.0.0.1:3900",
            activePort: 3900,
            managedServer: false,
            localServerRunning: false,
            canLaunchLocalServer: true,
            serverSource: null,
            spawnMode: null,
            nativeSpawnerAvailable: true,
            nativeSpawnerError: null,
            proxyForLocalServer: "DIRECT",
            probe: {
              probe: "healthy",
              serverVersion: "0.4.12",
              serverPid: 7788,
              corsAllowsElectron: false,
              error: null,
            },
            staleServer: staleInfo,
            lastServerError: "Access is denied",
            serverLogPath: "C:\\Users\\Alice\\.gamestudio\\server-daemon.log",
            launchLogPath: "C:\\Users\\Alice\\.gamestudio\\desktop-launch.log",
            launchLogTail: "",
            serverLogTail: "",
          };
        }
        if (cmd === "stop_stale_server_and_retry") {
          state.meAvailable = true;
          state.loginAvailable = true;
          return {
            serverUrl: "http://127.0.0.1:3900",
            managedServer: true,
            appVersion: "0.6.1",
            localServerAvailable: true,
            localServerRunning: true,
            canLaunchLocalServer: true,
            corsAllowsElectron: true,
            serverVersion: "0.6.1",
            serverPid: 9900,
            staleServer: null,
            lastServerError: null,
            serverLogPath: "C:\\Users\\Alice\\.gamestudio\\server-daemon.log",
            launchLogPath: "C:\\Users\\Alice\\.gamestudio\\desktop-launch.log",
          };
        }
        return null;
      }),
    };

    const user = userEvent.setup();
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });
    render(<App />);

    const meta = await screen.findByTestId("desktop-stale-server-meta");
    expect(meta).toHaveTextContent("v0.4.12");
    expect(meta).toHaveTextContent("PID 7788");
    expect(meta).toHaveTextContent("需要管理员权限");
    expect(meta).toHaveTextContent("AppData\\Local\\GameStudio\\server-runtime");

    await user.click(screen.getByTestId("desktop-copy-diagnostics"));
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    const copied = String(writeText.mock.calls[0]?.[0] ?? "");
    expect(copied).toContain("StaleServer:");
    expect(copied).toContain("7788");
    expect(copied).toContain("0.4.12");
    expect(copied).toContain("accessDenied=true");

    const stopBtn = screen.getByTestId("desktop-stop-stale-server-retry");
    expect(stopBtn).toHaveTextContent("结束旧服务并重试");
    await user.click(stopBtn);

    await waitFor(() => {
      expect(invokeCalls.some((c) => c.cmd === "stop_stale_server_and_retry")).toBe(true);
      expect(screen.queryByTestId("desktop-local-server-error")).not.toBeInTheDocument();
    });
    const stopCall = invokeCalls.find((c) => c.cmd === "stop_stale_server_and_retry");
    expect(stopCall?.args).toEqual({ pid: 7788 });
  });

  it("Case L: does NOT flash transient stale-server error when cold-start auto-recovery succeeds", async () => {
    setServerBaseUrl("http://127.0.0.1:3900");
    const state: MockControlPlaneState = {
      meAvailable: false,
      loginAvailable: true,
      dataAvailable: true,
      meAttempts: 0,
      loginAttempts: 0,
      projectListAttempts: 0,
    };
    installDesktopFetchMock(state);

    let resolveEnsure!: (val: unknown) => void;
    (window as unknown as { gsDesktop?: unknown }).gsDesktop = {
      runtime: "electron",
      platform: "win32",
      listen: vi.fn(() => () => {}),
      invoke: vi.fn(async (cmd: string) => {
        if (cmd === "get_desktop_runtime_info") {
          return {
            serverUrl: "http://127.0.0.1:3900",
            managedServer: false,
            appVersion: "0.6.1",
            localServerAvailable: false,
            localServerRunning: false,
            canLaunchLocalServer: true,
            corsAllowsElectron: false,
            serverVersion: "0.4.12",
            lastServerError: "端口 3900 上运行着旧版不兼容服务端（v0.4.12）",
            serverLogPath: "C:\\Users\\Alice\\.gamestudio\\server-daemon.log",
            launchLogPath: "C:\\Users\\Alice\\.gamestudio\\desktop-launch.log",
          };
        }
        if (cmd === "ensure_local_server") {
          return new Promise((r) => {
            resolveEnsure = r;
          });
        }
        return null;
      }),
    };

    render(<App />);
    expect(
      await screen.findByText("检测到旧版服务端，正在自动停止并切换至新版服务..."),
    ).toBeInTheDocument();
    expect(screen.queryByTestId("desktop-local-server-error")).not.toBeInTheDocument();
    expect(screen.queryByTestId("desktop-stop-stale-server-retry")).not.toBeInTheDocument();
    expect(screen.queryByText(/结束旧服务并重试/)).not.toBeInTheDocument();

    act(() => {
      resolveEnsure({
        serverUrl: "http://127.0.0.1:3900",
        managedServer: true,
        appVersion: "0.6.1",
        localServerAvailable: true,
        localServerRunning: true,
        canLaunchLocalServer: true,
        corsAllowsElectron: true,
        serverVersion: "0.6.1",
        staleServer: null,
        lastServerError: null,
        serverLogPath: "C:\\Users\\Alice\\.gamestudio\\server-daemon.log",
        launchLogPath: "C:\\Users\\Alice\\.gamestudio\\desktop-launch.log",
      });
    });

    await waitFor(() => {
      expect(screen.getByLabelText("登录口令")).toBeInTheDocument();
      expect(screen.queryByTestId("desktop-local-server-status")).not.toBeInTheDocument();
      expect(screen.queryByTestId("desktop-local-server-error")).not.toBeInTheDocument();
      expect(screen.queryByTestId("desktop-stop-stale-server-retry")).not.toBeInTheDocument();
      expect(screen.queryByText(/结束旧服务并重试/)).not.toBeInTheDocument();
    });
  });

  it("formatDesktopDiagnosticsReport prints StudioRoot source=bundled and EnvWarnings when present", () => {
    const report = formatDesktopDiagnosticsReport({
      appVersion: "0.6.4",
      platform: "win32",
      arch: "x64",
      electronVersion: "45.8.2",
      chromeVersion: "156.0.0.0",
      nodeVersion: "22.24.0",
      isPackaged: true,
      execPath: "C:\\Users\\jishengfu\\AppData\\Local\\Programs\\GameStudio\\GameStudio.exe",
      resourceDir: "C:\\Users\\jishengfu\\AppData\\Local\\Programs\\GameStudio\\resources",
      resolvedStudioRoot: "C:\\Users\\jishengfu\\AppData\\Local\\Programs\\GameStudio\\resources\\server-runtime",
      resolvedStudioSource: "bundled",
      nodeBin: "C:\\Users\\jishengfu\\AppData\\Local\\Programs\\GameStudio\\resources\\server-runtime\\bin\\node.exe",
      envOverrideWarnings: [
        "ignored GAMESTUDIO_ROOT and GAMESTUDIO_NODE_BIN env overrides in packaged mode (using bundled server-runtime)",
      ],
      webDistDir: "C:\\Users\\jishengfu\\AppData\\Local\\Programs\\GameStudio\\resources\\web-dist",
      dataDir: "C:\\Users\\jishengfu\\.gamestudio",
      serverUrl: "http://127.0.0.1:3900",
      activePort: 3900,
      managedServer: true,
      localServerRunning: true,
      canLaunchLocalServer: true,
      serverSource: "bundled",
      spawnMode: "win32_native_create_no_window",
      nativeSpawnerAvailable: true,
      nativeSpawnerError: null,
      proxyForLocalServer: "DIRECT",
      probe: {
        probe: "healthy",
        serverVersion: "0.6.4",
        serverPid: 1234,
        corsAllowsElectron: true,
        error: null,
      },
      lastServerError: null,
      serverLogPath: "C:\\Users\\jishengfu\\.gamestudio\\server-daemon.log",
      launchLogPath: "C:\\Users\\jishengfu\\.gamestudio\\desktop-launch.log",
      launchLogTail: "",
      serverLogTail: "",
    });
    expect(report).toContain("StudioRoot: C:\\Users\\jishengfu\\AppData\\Local\\Programs\\GameStudio\\resources\\server-runtime (source=bundled)");
    expect(report).toContain("EnvWarnings: ignored GAMESTUDIO_ROOT and GAMESTUDIO_NODE_BIN env overrides in packaged mode (using bundled server-runtime)");
  });
});

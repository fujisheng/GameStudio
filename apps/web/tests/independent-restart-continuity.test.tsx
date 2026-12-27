import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "../src/App";
import { UpdateDistributionSettingsCard } from "../src/components/UpdateDistributionSettingsCard";
import { reloadClientUiOnly } from "../src/lib/runtime";
import {
  formatServerRestartBannerCopy,
  waitForServerRestartRecovery,
} from "../src/lib/server-restart";

function createStudioMockFetch(options: {
  healthzProvider: () => Promise<Response> | Response;
  onRestartServer?: (body: Record<string, unknown>) => Response;
}) {
  return vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;
    const pathname = new URL(url, "http://127.0.0.1:3900").pathname;

    const json = (payload: unknown, status = 200) =>
      new Response(JSON.stringify(payload), {
        status,
        headers: { "Content-Type": "application/json" },
      });

    if (pathname === "/healthz") {
      return await options.healthzProvider();
    }
    if (pathname === "/api/updates/restart-server" && init?.method === "POST") {
      const parsedBody = init.body ? JSON.parse(String(init.body)) : {};
      if (options.onRestartServer) {
        return options.onRestartServer(parsedBody);
      }
      return json({
        ok: true,
        mode: "self_respawn",
        scheduledAt: Date.now(),
        serverStartedAt: 1000,
        serverVersion: "0.4.18",
        continuity: {
          activeTasksCount: 2,
          runningWorkersCount: 1,
          queuedTicketsCount: 1,
          mergingTicketsCount: 0,
          willAutoResume: true,
        },
        message: "服务端正在平滑重启以加载最新版本，请稍候数秒自动重连",
      });
    }
    if (pathname === "/api/updates/status") {
      return json({
        serverVersion: "0.4.18",
        channel: "stable",
        hasDesktopLatest: false,
        hasMobileManifest: false,
        desktopLatest: null,
        mobileManifest: null,
        history: [],
      });
    }
    if (pathname === "/api/auth/me") {
      return json({
        user: {
          id: "u-admin",
          username: "admin",
          displayName: "制作人",
          role: "producer",
          isActive: true,
          permissions: ["governance_manage", "project_manage", "task_manage"],
          mustChangePassword: false,
        },
        producerMemberId: "mem-producer",
      });
    }
    if (pathname === "/api/projects") {
      return json({
        projects: [
          {
            id: "proj-1",
            name: "GameStudio",
            slug: "gamestudio",
            description: "Self-hosted AI workbench",
            engineType: "web",
            repoPath: "/Volumes/FData/GameStudio",
            status: "active",
            createdAt: Date.now(),
            updatedAt: Date.now(),
          },
        ],
      });
    }
    if (pathname === "/api/runtime/status") {
      return json({
        mode: "acp",
        orcaInstalled: true,
        orcaRunning: true,
        providers: [],
        runnersOnline: 0,
      });
    }
    if (pathname === "/api/dispatch/overview") {
      return json({ projects: [], pendingDecisions: [] });
    }
    if (pathname === "/api/subscription-usage/summary") {
      return json({
        overallBand: "unknown",
        overallLabel: "未知",
        providers: [],
        updatedAt: Date.now(),
      });
    }
    if (pathname === "/api/lan/pairings/pending") return json({ pairings: [] });
    if (pathname === "/api/inbox") return json({ blockers: [], gates: [] });
    if (pathname === "/api/runners") return json({ runners: [] });
    if (pathname === "/api/skills") return json({ skills: [] });
    if (pathname === "/api/roles") return json({ roles: [] });
    if (pathname === "/api/members") return json({ members: [] });
    if (pathname === "/api/workflows") return json({ workflows: [] });
    if (pathname === "/api/chats") return json({ chats: [] });
    if (pathname === "/api/discussions") return json({ discussions: [] });
    if (pathname === "/api/users") return json({ users: [] });
    if (pathname === "/api/blueprints") return json({ blueprints: [] });
    if (pathname.includes("/dispatch/thread")) {
      return json({
        thread: { id: "th-1", projectId: "proj-1", status: "idle" },
        messages: [],
        hasMore: false,
      });
    }
    if (pathname.includes("/tasks")) return json({ tasks: [] });
    return json({});
  });
}

describe("Independent Server & Client Restart with Task Continuity (TDD)", () => {
  const originalFetch = globalThis.fetch;
  const originalWebSocket = globalThis.WebSocket;

  beforeEach(() => {
    window.localStorage.clear();
    delete (window as unknown as Record<string, unknown>).__GS_WEB_BUILD_ID__;
    delete (window as unknown as Record<string, unknown>).__TAURI__;
    delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    globalThis.WebSocket = originalWebSocket;
    delete (window as unknown as Record<string, unknown>).__GS_WEB_BUILD_ID__;
    delete (window as unknown as Record<string, unknown>).__TAURI__;
    delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
    delete (window as unknown as Record<string, unknown>).__GS_TEST_FAST_POLL__;
    vi.restoreAllMocks();
  });

  it("1. waits through temporary downtime and resolves once /healthz returns a new serverStartedAt", async () => {
    let calls = 0;
    const result = await waitForServerRestartRecovery({
      previousServerStartedAt: 1000,
      pollIntervalMs: 5,
      timeoutMs: 1000,
      fetchHealthz: async () => {
        calls += 1;
        if (calls === 1) {
          return {
            status: "ok",
            serverVersion: "0.4.18",
            uptimeSec: 120,
            runnersOnline: 0,
            serverStartedAt: 1000,
            loadedWebBuildId: "b1",
            webBuildId: "b1",
            buildMismatch: false,
            serverCodeStale: false,
            pendingMigrationsCount: 0,
          };
        }
        if (calls === 2) {
          throw new Error("ECONNREFUSED");
        }
        return {
          status: "ok",
          serverVersion: "0.4.19",
          uptimeSec: 1,
          runnersOnline: 0,
          serverStartedAt: 2000,
          loadedWebBuildId: "b1",
          webBuildId: "b1",
          buildMismatch: false,
          serverCodeStale: false,
          pendingMigrationsCount: 0,
          continuity: {
            activeTasksCount: 2,
            runningWorkersCount: 1,
            queuedTicketsCount: 1,
            mergingTicketsCount: 0,
            willAutoResume: true,
          },
        };
      },
    });

    expect(result.recovered).toBe(true);
    expect(result.healthz?.serverStartedAt).toBe(2000);
    expect(calls).toBe(3);

    const copy = formatServerRestartBannerCopy({
      phase: "restarting",
      activeTasksCount: 2,
    });
    expect(copy).toContain("2");
    expect(copy).toContain("自动续跑");
  });

  it("2. reloadClientUiOnly reloads Tauri WebView without touching local server, and falls back to cache purge + reload on Web", async () => {
    const tauriInvoke = vi.fn(async (cmd: string) => {
      if (cmd === "reload_client_ui") return undefined;
      throw new Error(`unexpected command: ${cmd}`);
    });
    (window as unknown as Record<string, unknown>).__TAURI__ = {
      core: { invoke: tauriInvoke },
    };

    const reloadSpy = vi.fn();
    await reloadClientUiOnly({ reload: reloadSpy });
    expect(tauriInvoke).toHaveBeenCalledWith("reload_client_ui", undefined);
    expect(tauriInvoke).not.toHaveBeenCalledWith("restart_local_server", expect.anything());
    expect(reloadSpy).not.toHaveBeenCalled();

    // Browser runtime -> purges caches and calls reload without touching server
    delete (window as unknown as Record<string, unknown>).__TAURI__;
    await reloadClientUiOnly({ cachesApi: null, serviceWorker: null, reload: reloadSpy });
    expect(reloadSpy).toHaveBeenCalledTimes(1);
  });

  it("3. exposes independent Server Restart and Client UI Reload controls even when up to date, and does not misclassify client-only rebuild as server stale", async () => {
    (window as unknown as Record<string, unknown>).__GS_WEB_BUILD_ID__ = "build-old";
    const restartCalls: unknown[] = [];

    globalThis.fetch = createStudioMockFetch({
      healthzProvider: () =>
        new Response(
          JSON.stringify({
            status: "ok",
            serverVersion: "0.4.18",
            uptimeSec: 120,
            runnersOnline: 0,
            serverStartedAt: 1000,
            loadedWebBuildId: "build-old",
            webBuildId: "build-new-ui",
            buildMismatch: true,
            serverCodeStale: false,
            pendingMigrationsCount: 0,
            continuity: {
              activeTasksCount: 1,
              runningWorkersCount: 1,
              queuedTicketsCount: 0,
              mergingTicketsCount: 0,
              willAutoResume: true,
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      onRestartServer: (body) => {
        restartCalls.push(body);
        return new Response(
          JSON.stringify({
            ok: true,
            mode: "self_respawn",
            scheduledAt: Date.now(),
            serverStartedAt: 1000,
            serverVersion: "0.4.18",
            continuity: {
              activeTasksCount: 1,
              runningWorkersCount: 1,
              queuedTicketsCount: 0,
              mergingTicketsCount: 0,
              willAutoResume: true,
            },
            message: "服务端正在平滑重启",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      },
    }) as unknown as typeof fetch;

    const reloadUiSpy = vi.fn(async () => undefined);
    const notices: string[] = [];
    const user = userEvent.setup();

    render(
      <UpdateDistributionSettingsCard
        canManage={true}
        onNotice={(msg) => notices.push(msg)}
        onReloadClientUi={reloadUiSpy}
      />,
    );

    const card = await screen.findByTestId("update-settings-card");

    // Client-only update must NOT trigger server-stale warning banner
    await waitFor(() => {
      expect(within(card).getByTestId("update-client-refresh-banner")).toBeInTheDocument();
    });
    expect(within(card).queryByTestId("update-server-stale-banner")).toBeNull();

    // Contextual primary is client UI reload; server restart lives in the overflow menu
    const reloadClientBtn = within(card).getByTestId("update-reload-client-ui-button");
    const moreRestartBtn = within(card).getByTestId("update-restart-more-button");
    expect(reloadClientBtn).toBeInTheDocument();
    expect(moreRestartBtn).toBeInTheDocument();

    // Clicking client UI reload does NOT touch server restart endpoint
    await user.click(reloadClientBtn);
    expect(reloadUiSpy).toHaveBeenCalledTimes(1);
    expect(restartCalls).toHaveLength(0);

    // Clicking server restart from overflow menu calls POST /api/updates/restart-server and reports task continuity
    await user.click(moreRestartBtn);
    const overflowMenu = await screen.findByTestId("update-restart-more-menu");
    await user.click(within(overflowMenu).getByTestId("update-restart-server-button"));
    await waitFor(() => {
      expect(restartCalls).toHaveLength(1);
    });
    expect(notices.some((n) => n.includes("自动续跑") || n.includes("重启"))).toBe(true);
  });

  it("4. keeps client logged in and shows graceful restarting -> reconnected banner when WS receives server.restarting", async () => {
    (window as unknown as Record<string, unknown>).__GS_TEST_FAST_POLL__ = true;
    const sockets: FakeSocket[] = [];
    class FakeSocket {
      readyState = 1;
      onopen: (() => void) | null = null;
      onmessage: ((ev: { data: string }) => void) | null = null;
      onerror: (() => void) | null = null;
      onclose: ((ev: { code?: number; reason?: string }) => void) | null = null;
      constructor(public url: string) {
        sockets.push(this);
        queueMicrotask(() => {
          this.onopen?.();
        });
      }
      send() {}
      close() {
        this.readyState = 3;
      }
    }
    globalThis.WebSocket = FakeSocket as unknown as typeof WebSocket;

    let serverBootEpoch = 1000;
    let simulateDown = false;
    globalThis.fetch = createStudioMockFetch({
      healthzProvider: () => {
        if (simulateDown) {
          throw new Error("Server restarting");
        }
        return new Response(
          JSON.stringify({
            status: "ok",
            serverVersion: "0.4.18",
            uptimeSec: 10,
            runnersOnline: 0,
            serverStartedAt: serverBootEpoch,
            loadedWebBuildId: "b1",
            webBuildId: "b1",
            buildMismatch: false,
            serverCodeStale: false,
            pendingMigrationsCount: 0,
            continuity: {
              activeTasksCount: 2,
              runningWorkersCount: 1,
              queuedTicketsCount: 1,
              mergingTicketsCount: 0,
              willAutoResume: true,
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      },
    }) as unknown as typeof fetch;

    const user = userEvent.setup();
    render(<App />);

    const avatarTrigger = await screen.findByTestId("account-menu-trigger");
    await waitFor(() => {
      expect(sockets.length).toBeGreaterThan(0);
    });

    // Open avatar menu and confirm both independent quick actions exist inside popover
    await user.click(avatarTrigger);
    const popover = await screen.findByTestId("account-menu-popover");
    expect(within(popover).getByTestId("menu-reload-client-ui-button")).toBeInTheDocument();
    expect(within(popover).getByTestId("menu-restart-server-button")).toBeInTheDocument();
    await user.click(avatarTrigger);

    // Server broadcasts server.restarting while 2 tasks are active
    simulateDown = true;
    await act(async () => {
      sockets[0]!.onmessage?.({
        data: JSON.stringify({
          type: "server.restarting",
          reason: "manual_update_restart",
          mode: "self_respawn",
          serverVersion: "0.4.18",
          activeTasksCount: 2,
          runningWorkersCount: 1,
          queuedTicketsCount: 1,
          mergingTicketsCount: 0,
          willAutoResume: true,
          ts: Date.now(),
        }),
      });
    });

    // Client stays authenticated (avatar still present) and shows gentle restarting banner with task continuity
    const banner = await screen.findByTestId("connection-sync-banner");
    expect(banner).toHaveTextContent("服务端正在平滑重启");
    expect(banner).toHaveTextContent("2");
    expect(banner).toHaveTextContent("自动续跑");
    expect(screen.getByTestId("account-menu-trigger")).toBeInTheDocument();

    // Server comes back with a new serverStartedAt -> client auto-recovers
    serverBootEpoch = 2000;
    simulateDown = false;
    await waitFor(
      () => {
        expect(screen.getByTestId("connection-sync-banner")).toHaveTextContent("已重启并重新连接");
      },
      { timeout: 4000 },
    );
  });
});

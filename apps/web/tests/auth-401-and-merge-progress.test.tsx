import { useEffect } from "react";
import { act, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { User } from "@gamestudio/protocol";
import { WorkerLiveChatPanel } from "../src/components/WorkerLiveChatPanel";
import * as apiModule from "../src/lib/api";
import { StudioProvider, useStudio } from "../src/lib/store";

const TEST_USER: User = {
  id: "u-1",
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

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

class QuietMockWebSocket {
  static autoOpen = true;
  readyState = 1;
  onopen: ((ev: Event) => void) | null = null;
  onmessage: ((ev: MessageEvent) => void) | null = null;
  onerror: ((ev: Event) => void) | null = null;
  onclose: ((ev: CloseEvent) => void) | null = null;
  constructor(public readonly url: string) {
    if (QuietMockWebSocket.autoOpen) {
      queueMicrotask(() => this.onopen?.(new Event("open")));
    }
  }
  send(): void {}
  close(): void {
    this.readyState = 3;
  }
}

describe("Web Global 401 Interception & Merge Progress Visibility (TDD)", () => {
  beforeEach(() => {
    window.localStorage.clear();
    vi.stubGlobal("WebSocket", QuietMockWebSocket);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("exports subscribeUnauthorizedApi that fires on mid-session 401 calls but ignores /api/auth/login and /api/auth/me", async () => {
    const events: Array<{ path: string; status: number }> = [];
    const subFn = (
      apiModule as unknown as {
        subscribeUnauthorizedApi?: (
          cb: (ev: { path: string; status: number }) => void,
        ) => () => void;
      }
    ).subscribeUnauthorizedApi;
    expect(typeof subFn).toBe("function");

    const unsub = subFn!((ev) => events.push({ path: ev.path, status: ev.status }));

    vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
      jsonResponse({ error: "UNAUTHORIZED", message: "Authentication required" }, 401),
    );

    await expect(apiModule.api.login("bad-pass")).rejects.toThrow();
    await expect(apiModule.api.me()).rejects.toThrow();
    expect(events).toHaveLength(0);

    await expect(
      apiModule.api.getDispatchWorkerLogs("proj-1", "job-1"),
    ).rejects.toThrow();
    unsub();

    expect(events).toHaveLength(1);
    expect(events[0]?.status).toBe(401);
    expect(events[0]?.path).toContain("/dispatch/workers/job-1/logs");
  });

  it("logs out StudioProvider cleanly with Chinese expiry notice when any mid-session API returns 401", async () => {
    let sessionValid = true;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const rawUrl =
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url;
      const pathname = new URL(rawUrl, "http://127.0.0.1:3900").pathname;

      if (!sessionValid && pathname !== "/api/auth/logout") {
        return jsonResponse(
          { error: "UNAUTHORIZED", message: "Authentication required" },
          401,
        );
      }
      if (pathname === "/api/auth/me") {
        return jsonResponse({ user: TEST_USER, producerMemberId: "mem-1" });
      }
      if (pathname === "/api/projects") return jsonResponse({ projects: [] });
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
      if (pathname === "/api/dispatch/overview") {
        return jsonResponse({
          projects: [],
          pendingDecisions: [],
          pendingEvolutionCount: 0,
          pendingEvolutions: [],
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
      return jsonResponse({});
    });

    function Probe({ onReady }: { onReady: () => void }) {
      const { authStatus, authNotice } = useStudio();
      useEffect(() => {
        if (authStatus === "authenticated") onReady();
      }, [authStatus, onReady]);
      return (
        <div>
          <span data-testid="probe-auth-status">{authStatus}</span>
          <span data-testid="probe-auth-notice">{authNotice ?? ""}</span>
        </div>
      );
    }

    let settled = false;
    render(
      <StudioProvider>
        <Probe
          onReady={() => {
            settled = true;
          }}
        />
      </StudioProvider>,
    );

    await waitFor(() => {
      expect(settled).toBe(true);
      expect(screen.getByTestId("probe-auth-status")).toHaveTextContent(
        "authenticated",
      );
    });

    sessionValid = false;
    await act(async () => {
      await apiModule.api
        .getDispatchWorkerLogs("proj-1", "job-1")
        .catch(() => undefined);
    });

    await waitFor(() => {
      expect(screen.getByTestId("probe-auth-status")).toHaveTextContent(
        "unauthenticated",
      );
      expect(screen.getByTestId("probe-auth-notice").textContent).toMatch(
        /过期|失效|重新登录/,
      );
    });
  });

  it("renders merging live indicator and merge fallback copy in WorkerLiveChatPanel when jobStatus='merging'", () => {
    render(
      <WorkerLiveChatPanel
        projectId="proj-1"
        variant="canvas"
        hideHeaderContext
        taskTitle="任务报告改动文件 Diff"
        roleLabel="前端UI"
        jobStatus="merging"
        entries={[]}
        rawLogs={[]}
        loading={false}
        showRawLogs={false}
        onToggleRawLogs={vi.fn()}
        onRefresh={vi.fn()}
        liveActivity={{
          phase: "tool_running",
          currentToolTitle: "L1 合并整合: 正在自动消解 2 个冲突文件（第 1 轮）",
          lastEventAt: Date.now(),
          phaseStartedAt: Date.now(),
          toolCallCount: 303,
          consecutiveFailureStreak: 0,
        }}
        canSendMessage
        cannotSendReason={null}
        showComposer={false}
        draftText=""
        onDraftChange={vi.fn()}
        interruptMode
        onInterruptModeChange={vi.fn()}
        sending={false}
        onSend={vi.fn()}
      />,
    );

    expect(
      screen.getByText("Worker 已完成开发，正在自动合入主干并执行门禁校验…"),
    ).toBeInTheDocument();
    expect(screen.getByTestId("worker-chat-live-indicator")).toHaveTextContent(
      "L1 合并整合: 正在自动消解 2 个冲突文件（第 1 轮）",
    );
  });
});

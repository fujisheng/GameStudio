import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ProjectDispatcherChatView } from "../src/components/ProjectDispatcherChatView";
import { TurnExecutionStatusCard } from "../src/components/TurnExecutionStatusCard";
import { StudioProvider, useStudio } from "../src/lib/store";
import type { DerivedTurnExecutionStatus } from "../src/lib/dispatch-turn-status";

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

  emitJson(payload: unknown): void {
    this.onmessage?.(
      new MessageEvent("message", { data: JSON.stringify(payload) }),
    );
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

function installBaseFetchMock() {
  const counts = { overview: 0, runtime: 0 };
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = typeof input === "string" ? input : input.toString();
    if (url.includes("/api/auth/me")) {
      return jsonResponse({
        user: {
          id: "u1",
          username: "admin",
          displayName: "Admin",
          role: "admin",
          isActive: true,
          mustChangePassword: false,
          allProjects: true,
          permissions: [],
          projectAccess: [],
          createdAt: 1,
          updatedAt: 1,
        },
        producerMemberId: "m1",
      });
    }
    if (url.includes("/api/dispatch/overview")) {
      counts.overview += 1;
      return jsonResponse({
        projects: [],
        pendingDecisions: [],
        activeWorkersTotal: 0,
      });
    }
    if (url.includes("/api/dispatch/runtime/status")) {
      counts.runtime += 1;
      return jsonResponse({
        status: {
          online: true,
          providers: [],
          checkedAt: 1000,
        },
      });
    }
    if (url.includes("/api/dispatch/settings")) {
      return jsonResponse({ settings: { activeAgent: "codex" } });
    }
    if (url.includes("/api/dispatch/subscription-usage")) {
      return jsonResponse({ usage: { checkedAt: 1000, providers: [] } });
    }
    if (url.includes("/api/projects")) {
      return jsonResponse({ projects: [] });
    }
    if (url.includes("/api/inbox")) {
      return jsonResponse({ blockers: [], gates: [] });
    }
    if (url.includes("/api/healthz") || url.includes("/healthz")) {
      return jsonResponse({ status: "ok", serverVersion: "0.4.17" });
    }
    return jsonResponse({});
  });
  vi.stubGlobal("fetch", fetchMock);
  return { fetchMock, counts };
}

describe("Frontend rendering, localized 1s clock, and WS-aware polling optimizations", () => {
  beforeEach(() => {
    MockWebSocket.instances = [];
    vi.stubGlobal("WebSocket", MockWebSocket as unknown as typeof WebSocket);
    localStorage.clear();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("ticks elapsed time inside TurnExecutionStatusCard every second without re-rendering its parent", () => {
    vi.useFakeTimers();
    let parentRenders = 0;

    const status: DerivedTurnExecutionStatus = {
      stage: "working",
      stageLabel: "执行中",
      headline: "后台正在并行推进",
      detail: "",
      elapsedMs: 2_000,
      isPlanningCompat: false,
      activeWorkersCount: 1,
      queuedWorkersCount: 0,
      needsInputWorkersCount: 0,
      doneWorkersCount: 0,
      failedWorkersCount: 0,
      totalWorkersCount: 1,
      activeWorkerLabel: "开发",
      canRetry: false,
      retryKind: null,
      retryText: null,
      canRestoreDraft: false,
      canRefresh: false,
      steps: [
        { key: "received", label: "已接收", state: "done" },
        { key: "planning", label: "拆解任务", state: "done" },
        { key: "working", label: "执行中", state: "active" },
      ],
    };

    function ParentWrapper() {
      parentRenders += 1;
      return (
        <TurnExecutionStatusCard
          status={status}
          activeAgent="codex"
          effectiveModelLabel="gpt-5"
          activeWorkers={[]}
        />
      );
    }

    render(<ParentWrapper />);
    expect(screen.getByText(/已耗时\s*2s/)).toBeInTheDocument();
    expect(parentRenders).toBe(1);

    act(() => {
      vi.advanceTimersByTime(4_000);
    });

    expect(screen.getByText(/已耗时\s*6s/)).toBeInTheDocument();
    expect(parentRenders).toBe(1);
  });

  it("delivers all worker.stream chunks to subscribers while throttling redundant StudioContext re-renders and flushing trailing latestSnippet", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    installBaseFetchMock();
    const receivedChunks: string[] = [];
    let unrelatedRenders = 0;
    let latestObservedSnippet: string | null = null;

    function SubscriberProbe() {
      const { projects, wsStatus, subscribeWorkerStream, liveWorkerActivityByTicketId } =
        useStudio();
      unrelatedRenders += 1;
      latestObservedSnippet =
        liveWorkerActivityByTicketId["tkt-stream-1"]?.latestSnippet ?? null;
      useEffect(() => {
        return subscribeWorkerStream("tkt-stream-1", (ev) => {
          receivedChunks.push(ev.entry.body);
        });
      }, [subscribeWorkerStream]);
      return (
        <div data-testid="probe">
          {wsStatus}:{projects.length}
        </div>
      );
    }

    render(
      <StudioProvider>
        <SubscriberProbe />
      </StudioProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId("probe").textContent).toContain("connected:");
    });
    const ws = MockWebSocket.instances[MockWebSocket.instances.length - 1]!;
    const rendersBeforeBurst = unrelatedRenders;

    const baseTs = Date.now();
    for (let i = 1; i <= 10; i += 1) {
      act(() => {
        ws.emitJson({
          type: "worker.stream",
          projectId: "proj-1",
          ticketId: "tkt-stream-1",
          assignmentId: "asg-1",
          ts: baseTs + i * 20,
          entry: {
            id: "entry-1",
            ticketId: "tkt-stream-1",
            assignmentId: "asg-1",
            seq: 1,
            role: "assistant",
            kind: "assistant_message",
            subject: "message",
            body: `Streaming chunk ${i}`,
            streaming: true,
            createdAt: baseTs,
            updatedAt: baseTs + i * 20,
          },
          liveActivity: {
            phase: "responding",
            currentToolTitle: null,
            lastEventAt: baseTs + i * 20,
            phaseStartedAt: baseTs,
            toolCallCount: 0,
            consecutiveFailureStreak: 0,
          },
        });
      });
    }

    expect(receivedChunks).toHaveLength(10);
    // Unrelated StudioContext consumers must NOT re-render 10 times for a single 200ms burst
    expect(unrelatedRenders - rendersBeforeBurst).toBeLessThanOrEqual(2);

    // After the 500ms throttle window closes, the trailing latestSnippet ("Streaming chunk 10") must be flushed!
    await act(async () => {
      vi.advanceTimersByTime(600);
    });
    expect(latestObservedSnippet).toContain("Streaming chunk 10");
  });

  it("does not enter a 250ms infinite timeout loop when a turn stays in received stage past planningTimeoutMs", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const now = Date.now();
    const project = {
      id: "proj-loop",
      slug: "proj-loop",
      name: "LoopProj",
      description: "",
      engineType: "web",
      priority: 80,
      createdAt: now,
      updatedAt: now,
    };
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/auth/me")) {
        return jsonResponse({
          user: {
            id: "u1",
            username: "admin",
            displayName: "Admin",
            role: "admin",
            isActive: true,
            mustChangePassword: false,
            allProjects: true,
            permissions: [],
            projectAccess: [],
            createdAt: 1,
            updatedAt: 1,
          },
          producerMemberId: "m1",
        });
      }
      const baseDispatchState = {
        thread: {
          projectId: "proj-loop",
          status: "idle",
          activeGoal: "",
          latestDigest: "",
          updatedAt: now,
        },
        messages: [],
        jobs: [],
        skills: [],
        knowledgeCount: 0,
        compactionsCount: 0,
        pendingEvolutionsCount: 0,
        archivedJobsCount: 0,
        archivedDagTasksCount: 0,
      };
      if (url.includes("/api/projects/proj-loop/dispatch/messages") && init?.method === "POST") {
        // Accepted 202 while thread stays idle -> stage stays "received"
        return jsonResponse(
          {
            thread: baseDispatchState.thread,
            userMessage: {
              id: "msg-u1",
              projectId: "proj-loop",
              role: "user",
              kind: "text",
              contentMd: "hello loop guard",
              payload: {},
              status: "sent",
              decisionChoice: null,
              createdAt: Date.now(),
              resolvedAt: null,
            },
          },
          202,
        );
      }
      if (url.includes("/api/projects/proj-loop/dispatch/harness")) {
        return jsonResponse({ explorePlan: null, tasteProfile: null, hooks: { rules: [] } });
      }
      if (url.includes("/api/projects/proj-loop/dispatch")) {
        return jsonResponse(baseDispatchState);
      }
      if (url.includes("/api/projects")) return jsonResponse({ projects: [project] });
      if (url.includes("/api/dispatch/overview")) {
        return jsonResponse({ projects: [], pendingDecisions: [], activeWorkersTotal: 0 });
      }
      if (url.includes("/api/dispatch/runtime/status")) {
        return jsonResponse({ status: { online: true, providers: [], checkedAt: now } });
      }
      if (url.includes("/api/dispatch/settings")) {
        return jsonResponse({ settings: { activeAgent: "codex" } });
      }
      if (url.includes("/api/dispatch/subscription-usage")) {
        return jsonResponse({ usage: { checkedAt: now, providers: [] } });
      }
      if (url.includes("/api/inbox")) return jsonResponse({ blockers: [], gates: [] });
      if (url.includes("/healthz")) return jsonResponse({ status: "ok", serverVersion: "0.4.17" });
      return jsonResponse({});
    });
    vi.stubGlobal("fetch", fetchMock);

    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    render(
      <StudioProvider>
        <ProjectDispatcherChatView planningTimeoutMs={400} />
      </StudioProvider>,
    );

    const input = await screen.findByTestId("dispatch-chat-input");
    await user.type(input, "hello loop guard");
    await user.click(screen.getByTestId("dispatch-chat-send"));

    await waitFor(() => {
      const card = screen.queryByTestId("message-execution-status");
      expect(card).not.toBeNull();
      expect(card?.getAttribute("data-stage")).toBe("received");
    });

    const timeoutSpy = vi.spyOn(globalThis, "setTimeout");
    const callsBefore = timeoutSpy.mock.calls.filter(([, ms]) => ms === 250).length;

    await act(async () => {
      vi.advanceTimersByTime(2_500);
    });

    const callsAfter = timeoutSpy.mock.calls.filter(([, ms]) => ms === 250).length;
    // Must NOT enter a 250ms re-render loop (was ~8 calls in 2s!)
    expect(callsAfter - callsBefore).toBe(0);
  });

  it("backs off global background polling when WebSocket is connected and restores fast fallback on disconnect", async () => {
    vi.useFakeTimers();
    const { counts } = installBaseFetchMock();

    function StatusProbe() {
      const { wsStatus } = useStudio();
      return <div data-testid="ws-probe">{wsStatus}</div>;
    }

    render(
      <StudioProvider>
        <StatusProbe />
      </StudioProvider>,
    );

    for (let i = 0; i < 4; i += 1) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(50);
      });
    }
    expect(screen.getByTestId("ws-probe").textContent).toBe("connected");
    expect(counts.overview).toBeGreaterThanOrEqual(1);
    const overviewBefore = counts.overview;

    // While WS is connected, advancing 20s must NOT fire the old unconditional 10s poll
    await act(async () => {
      await vi.advanceTimersByTimeAsync(20_000);
    });
    expect(counts.overview).toBe(overviewBefore);

    // When WS disconnects, fast 10s fallback polling resumes
    const ws = MockWebSocket.instances[MockWebSocket.instances.length - 1]!;
    await act(async () => {
      ws.onclose?.(new CloseEvent("close"));
      await vi.advanceTimersByTimeAsync(0);
    });
    const overviewAfterClose = counts.overview;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_500);
    });
    expect(counts.overview).toBeGreaterThan(overviewAfterClose);
  });
});

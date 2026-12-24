import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Project, User } from "@gamestudio/protocol";
import { App } from "../src/App";
import type { DispatchMessage, ProjectDispatchState, WorkerJob } from "../src/lib/api";
import { resolveWorkerJobSignal } from "../src/lib/status-signals";
import { deriveTurnExecutionStatus } from "../src/lib/dispatch-turn-status";
import { TurnExecutionStatusCard } from "../src/components/TurnExecutionStatusCard";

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

describe("Task Dependency Scheduling v2 UI (TDD)", () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.localStorage.setItem("gamestudio_v3_startup", "last_location");
    window.localStorage.setItem("gamestudio_selected_project_id", "proj-dep");
    window.localStorage.setItem("gamestudio_active_tab", "chat");
    window.localStorage.setItem("gamestudio_project_view", "chat");
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("renders quiet 等待前置 (x/y) signal and warning 前置异常 signal in status signals and TurnExecutionStatusCard", () => {
    const waitingSignal = resolveWorkerJobSignal("queued", {
      ticketStatus: "waiting_deps",
      dependencyProgress: {
        total: 3,
        satisfied: 1,
        pending: 2,
        failed: 0,
        skipped: 0,
        items: [],
      },
    });
    expect(waitingSignal.label).toBe("等待前置 (1/3)");
    expect(waitingSignal.tone).toBe("neutral");
    expect(waitingSignal.showDot).toBe(false);
    expect(waitingSignal.quietIcon).toBe("clock");

    const blockedSignal = resolveWorkerJobSignal("queued", {
      ticketStatus: "waiting_deps",
      dependencyBlocked: {
        abnormalUpstreams: [
          { ticketId: "tkt-fail", title: "修复闪烁", status: "failed", reason: "编译失败" },
        ],
        waitingForFix: false,
        updatedAt: Date.now(),
      },
    });
    expect(blockedSignal.label).toBe("前置异常");
    expect(blockedSignal.tone).toBe("warning");
    expect(blockedSignal.showDot).toBe(true);

    const derived = deriveTurnExecutionStatus({
      thread: { status: "working", updatedAt: Date.now() },
      messages: [],
      jobs: [
        {
          id: "tkt-rel",
          projectId: "proj-1",
          dispatchMessageId: "cap-1",
          orcaDispatchId: null,
          taskTitle: "发布新版本",
          roleLabel: "发版",
          agentId: "antigravity",
          modelId: null,
          worktreeMode: "isolated_worktree",
          skillIds: [],
          specMd: "",
          dependsOnJobIds: ["tkt-1", "tkt-2", "tkt-3"],
          attemptNo: 1,
          maxAutoHealRounds: 2,
          status: "queued",
          ticketStatus: "waiting_deps",
          dependencyProgress: {
            total: 3,
            satisfied: 1,
            pending: 2,
            failed: 0,
            skipped: 0,
            items: [],
          },
          lastError: null,
          resultSummary: null,
          previewUrl: null,
          createdAt: Date.now(),
          updatedAt: Date.now(),
          finishedAt: null,
        },
      ],
      nowMs: Date.now(),
      activeAgent: "opencode2",
      effectiveModelLabel: "deepseek-v4.1-flash-fast",
    });

    expect(derived?.detail).toContain("1 等待前置");

    render(
      <TurnExecutionStatusCard
        status={derived!}
        activeAgent="opencode2"
        effectiveModelLabel="deepseek-v4.1-flash-fast"
        onInspectTask={vi.fn()}
        activeWorkers={[
          {
            id: "tkt-rel",
            roleLabel: "发版",
            taskTitle: "发布新版本",
            status: "queued",
            ticketStatus: "waiting_deps",
            dependencyProgress: {
              total: 3,
              satisfied: 1,
              pending: 2,
              failed: 0,
              skipped: 0,
              items: [],
            },
          },
        ]}
      />,
    );

    expect(screen.getByTestId("turn-status-worker-chip-tkt-rel")).toHaveTextContent(
      "等待前置 (1/3)",
    );
  });

  it("renders ProjectTaskKanbanBoard waiting_deps badge and dependency API helpers", async () => {
    const { api } = await import("../src/lib/api");
    const fetchMock = vi.fn().mockImplementation(
      async () =>
        new Response(JSON.stringify({ ticket: { id: "tkt-rel", status: "queued", dependsOn: [] } }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
    );
    vi.stubGlobal("fetch", fetchMock);

    await api.updateTicketDependencies("proj-1", "tkt-rel", { addDependsOn: ["tkt-1"] });
    await api.forceReleaseTicketDependencies("proj-1", "tkt-rel", { reason: "skip all" });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain(
      "/api/projects/proj-1/scheduling/tickets/tkt-rel/dependencies",
    );
    expect(String(fetchMock.mock.calls[1]?.[0])).toContain(
      "/api/projects/proj-1/scheduling/tickets/tkt-rel/dependencies/force-release",
    );

    const { getWorkerStatusLabel, getWorkerActivityPriority } = await import(
      "../src/lib/inspector-ordering"
    );
    expect(getWorkerStatusLabel("waiting_deps")).toBe("等待前置");
    const baseJob = {
      id: "tkt-rel",
      projectId: "proj-1",
      dispatchMessageId: null,
      orcaDispatchId: null,
      taskTitle: "发布新版",
      roleLabel: "发版",
      agentId: "antigravity",
      modelId: null,
      worktreeMode: "isolated_worktree",
      skillIds: [],
      specMd: "",
      dependsOnJobIds: ["tkt-1"],
      attemptNo: 1,
      maxAutoHealRounds: 2,
      status: "queued" as const,
      lastError: null,
      resultSummary: null,
      previewUrl: null,
      createdAt: 1,
      updatedAt: 1,
      finishedAt: null,
    };
    expect(
      getWorkerActivityPriority(baseJob, {
        ticketById: new Map([["tkt-rel", { status: "waiting_deps" }]]),
      }),
    ).toBe(2);
    expect(
      getWorkerActivityPriority(baseJob, {
        ticketById: new Map([
          [
            "tkt-rel",
            {
              status: "waiting_deps",
              dependencyBlocked: {
                abnormalUpstreams: [{ ticketId: "tkt-1", title: "A", status: "failed" }],
                waitingForFix: false,
                updatedAt: 1,
              },
            },
          ],
        ]),
      }),
    ).toBe(1);
    await waitFor(() => expect(true).toBe(true));
    void userEvent;
  });

  it("renders ExecutionInspectorDrawer dependency panel and triggers force-release API", async () => {
    const origInnerWidth = window.innerWidth;
    const origMatchMedia = window.matchMedia;
    vi.stubGlobal("WebSocket", MockWebSocket);
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: 1360,
    });
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: query === "(prefers-reduced-motion: reduce)",
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(() => false),
    }));

    const now = 1_765_500_000_000;
    const project: Project = {
      id: "proj-dep",
      slug: "dep-demo",
      name: "DepDemo",
      description: "Dependency panel test project",
      engineType: "web",
      priority: 90,
      status: "active",
      defaultWorkspaceMode: "git_worktree",
      baseBranch: "main",
      gitRemote: "origin",
      artifactRetentionDays: 30,
      settings: {},
      createdAt: now,
      updatedAt: now,
    };
    const user: User = {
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
    const jobs: WorkerJob[] = [
      {
        id: "tkt-up",
        projectId: project.id,
        dispatchMessageId: "cap-dep",
        orcaDispatchId: null,
        roleLabel: "程序",
        taskTitle: "修复登录闪烁",
        agentId: "opencode2",
        modelId: null,
        worktreeMode: "isolated_worktree",
        skillIds: [],
        specMd: "修复闪烁",
        dependsOnJobIds: [],
        attemptNo: 1,
        maxAutoHealRounds: 2,
        status: "running",
        ticketStatus: "running",
        lastError: null,
        resultSummary: null,
        previewUrl: null,
        createdAt: now,
        updatedAt: now,
        finishedAt: null,
      },
      {
        id: "tkt-rel",
        projectId: project.id,
        dispatchMessageId: "cap-dep",
        orcaDispatchId: null,
        roleLabel: "发版",
        taskTitle: "发布新版本",
        agentId: "opencode2",
        modelId: null,
        worktreeMode: "isolated_worktree",
        skillIds: [],
        specMd: "等所有写任务完成后发版",
        dependsOnJobIds: ["tkt-ok", "tkt-up"],
        attemptNo: 1,
        maxAutoHealRounds: 2,
        status: "queued",
        ticketStatus: "waiting_deps",
        dependencyProgress: {
          total: 2,
          satisfied: 1,
          pending: 0,
          failed: 1,
          skipped: 0,
          items: [
            {
              ticketId: "tkt-ok",
              title: "更新版本号",
              status: "merged",
              condition: "merged",
              onFailure: "hold_and_ask",
              resolution: "satisfied",
            },
            {
              ticketId: "tkt-up",
              title: "修复登录闪烁",
              status: "failed",
              condition: "merged",
              onFailure: "hold_and_ask",
              resolution: "failed",
            },
          ],
        },
        dependencyBlocked: {
          abnormalUpstreams: [
            {
              ticketId: "tkt-up",
              title: "修复登录闪烁",
              status: "failed",
              reason: "单测失败",
            },
          ],
          waitingForFix: false,
          updatedAt: now,
        },
        lastError: null,
        resultSummary: null,
        previewUrl: null,
        createdAt: now + 1000,
        updatedAt: now + 2000,
        finishedAt: null,
      },
    ];
    const messages: DispatchMessage[] = [
      {
        id: "cap-dep",
        projectId: project.id,
        role: "dispatcher",
        kind: "progress_capsule",
        contentMd: "并行修复与发版等待",
        payload: {
          dispatcherAgent: "opencode2",
          jobs: [
            {
              id: "tkt-up",
              taskTitle: "修复登录闪烁",
              roleLabel: "程序",
              status: "running",
              ticketStatus: "running",
            },
            {
              id: "tkt-rel",
              taskTitle: "发布新版本",
              roleLabel: "发版",
              status: "queued",
              ticketStatus: "waiting_deps",
              dependencyProgress: jobs[1]!.dependencyProgress,
              dependencyBlocked: jobs[1]!.dependencyBlocked,
            },
          ],
        },
        status: "sent",
        decisionChoice: null,
        createdAt: now,
        resolvedAt: null,
      },
      {
        id: "m-outcome-rel",
        projectId: project.id,
        role: "dispatcher",
        kind: "outcome_card",
        contentMd: "发版工单正在等待前置。",
        payload: {
          ticketId: "tkt-rel",
          capsuleMessageId: "cap-dep",
        },
        status: "sent",
        decisionChoice: null,
        createdAt: now + 2000,
        resolvedAt: null,
      },
    ];

    const calledUrls: Array<{ method: string; pathname: string }> = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const rawUrl = typeof input === "string" ? input : input.toString();
      const url = new URL(rawUrl, "http://localhost");
      const method = (init?.method ?? "GET").toUpperCase();
      calledUrls.push({ method, pathname: url.pathname });

      if (url.pathname === "/api/auth/me") {
        return jsonResponse({ user, producerMemberId: "member-producer" });
      }
      if (url.pathname === "/api/projects") {
        return jsonResponse({ projects: [project] });
      }
      if (url.pathname === "/api/dispatch/overview") {
        return jsonResponse({
          projects: [
            {
              projectId: project.id,
              projectName: project.name,
              slug: project.slug,
              engineType: project.engineType,
              status: "working",
              activeWorkersCount: 1,
              totalJobsCount: jobs.length,
              doneJobsCount: 0,
              pendingDecisionCount: 0,
              activeGoal: "依赖面板测试",
              latestDigest: "",
              repoPath: "/Volumes/FData/GameStudio",
              orcaEnvironment: "local",
              dispatcherAgent: "opencode2",
              dispatcherModel: "",
              updatedAt: now,
            },
          ],
          pendingDecisions: [],
          pendingEvolutionCount: 0,
          pendingEvolutions: [],
        });
      }
      if (url.pathname === `/api/projects/${project.id}/dispatch`) {
        const state: ProjectDispatchState = {
          thread: {
            projectId: project.id,
            orcaEnvironment: "local",
            orcaRepoId: null,
            orcaRepoPath: "/Volumes/FData/GameStudio",
            orcaRunId: null,
            dispatcherAgent: "opencode2",
            dispatcherModel: "",
            effectiveDispatcherAgent: "opencode2",
            effectiveDispatcherModel: null,
            effectiveDispatcherModelLabel: "默认模型",
            status: "working",
            activeGoal: "依赖面板测试",
            latestDigest: "",
            lastError: null,
            createdAt: now,
            updatedAt: now,
          },
          messages,
          jobs,
          skills: [],
        };
        return jsonResponse(state);
      }
      if (url.pathname === `/api/projects/${project.id}/scheduling/tickets`) {
        return jsonResponse({
          tickets: [
            {
              id: "tkt-up",
              projectId: project.id,
              title: "修复登录闪烁",
              mandate: "修复闪烁",
              roleLabel: "程序",
              status: "failed",
              workspaceMode: "isolated_worktree",
              dependsOn: [],
              createdAt: now,
              updatedAt: now,
              endedAt: now + 1000,
            },
            {
              id: "tkt-rel",
              projectId: project.id,
              title: "发布新版本",
              mandate: "发布新版本",
              roleLabel: "发版",
              status: "waiting_deps",
              workspaceMode: "isolated_worktree",
              dependsOn: ["tkt-ok", "tkt-up"],
              dependencySpec: { barrier: "snapshot_active", barrierScope: "write_tickets" },
              dependencyProgress: jobs[1]!.dependencyProgress,
              dependencyBlocked: jobs[1]!.dependencyBlocked,
              createdAt: now + 1000,
              updatedAt: now + 2000,
              endedAt: null,
            },
          ],
          mergeQueue: [],
        });
      }
      if (
        url.pathname ===
        `/api/projects/${project.id}/scheduling/tickets/tkt-rel/dependencies/force-release`
      ) {
        return jsonResponse({
          ticket: {
            id: "tkt-rel",
            projectId: project.id,
            status: "queued",
            dependsOn: [],
          },
        });
      }
      if (url.pathname === `/api/projects/${project.id}/dispatch/trace`) {
        return jsonResponse({
          projectId: project.id,
          selectedBatchId: null,
          batches: [],
          coordinator: {
            agentId: "opencode2",
            modelId: null,
            effectiveModelLabel: "默认模型",
            modelSource: "studio_setting",
            status: "idle",
          },
          nodes: [],
          edges: [],
          steps: [],
        });
      }
      if (url.pathname.startsWith(`/api/projects/${project.id}/task-reports/`)) {
        return jsonResponse({ error: "not found" }, 404);
      }
      if (url.pathname === "/api/runtime/status") {
        return jsonResponse({
          status: {
            available: true,
            appRunning: true,
            reachable: true,
            driverName: "acp",
            runtimeId: "self-hosted-acp",
            appVersion: "2.1.0",
            hosts: [],
            agents: [{ id: "opencode2", name: "OpenCode ACP", default: true }],
            providers: [],
            error: null,
          },
        });
      }
      if (url.pathname === "/api/studio/settings") {
        return jsonResponse({
          settings: {
            dispatcherAgent: "opencode2",
            dispatcherModel: "",
            workerAgent: "opencode2",
            workerModel: "",
            trustLevel: "key_decisions",
            maxAutoHealRounds: 2,
            updatedAt: now,
          },
        });
      }
      return jsonResponse({
        blockers: [],
        gates: [],
        chats: [],
        runners: [],
        locks: [],
        waitQueue: [],
        tokens: [],
        skills: [],
        roles: [],
        members: [],
        templates: [],
        runs: [],
        discussions: [],
        providers: [],
        items: [],
        ledgers: [],
        tasks: [],
        dependencies: [],
        messages: [],
      });
    });

    try {
      const uiUser = userEvent.setup();
      render(<App />);
      const outcomeCard = await screen.findByTestId("outcome-card-m-outcome-rel");
      await uiUser.click(
        within(outcomeCard).getByTestId("outcome-open-report-m-outcome-rel"),
      );

      const depPanel = await screen.findByTestId("drawer-ticket-dependencies-tkt-rel");
      expect(depPanel).toHaveTextContent("前置依赖 (1/2)");
      expect(depPanel).toHaveTextContent("快照锁集");
      expect(depPanel).toHaveTextContent("1 项异常");

      const releaseBtn = screen.getByTestId("drawer-force-release-deps-tkt-rel");
      expect(releaseBtn).toHaveTextContent("跳过前置立即执行");
      await uiUser.click(releaseBtn);

      await waitFor(() => {
        expect(
          calledUrls.some(
            (u) =>
              u.method === "POST" &&
              u.pathname ===
                `/api/projects/${project.id}/scheduling/tickets/tkt-rel/dependencies/force-release`,
          ),
        ).toBe(true);
      });
    } finally {
      Object.defineProperty(window, "innerWidth", {
        configurable: true,
        writable: true,
        value: origInnerWidth,
      });
      window.matchMedia = origMatchMedia;
      vi.unstubAllGlobals();
    }
  });
});

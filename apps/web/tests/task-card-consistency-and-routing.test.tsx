import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  Project,
  User,
  WorkerSessionSummary,
  WorkerStreamEntry,
} from "@gamestudio/protocol";
import { App } from "../src/App";
import { ProjectTaskKanbanBoard } from "../src/components/ProjectTaskKanbanBoard";
import { TurnExecutionStatusCard } from "../src/components/TurnExecutionStatusCard";
import { deriveTurnExecutionStatus } from "../src/lib/dispatch-turn-status";
import type {
  DispatchMessage,
  ProjectDispatchState,
  ProjectDispatchThread,
  WorkerJob,
} from "../src/lib/api";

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

function makeProject(overrides: Partial<Project> = {}): Project {
  const now = 1_765_800_000_000;
  return {
    id: "proj-card-fix",
    slug: "card-fix",
    name: "CardFixGame",
    description: "Task card consistency and routing test project",
    engineType: "web",
    priority: 95,
    status: "active",
    defaultWorkspaceMode: "git_worktree",
    baseBranch: "main",
    gitRemote: "origin",
    artifactRetentionDays: 30,
    settings: {},
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function makeUser(): User {
  return {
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
    createdAt: 1_765_800_000_000,
  };
}

function makeThread(
  overrides: Partial<ProjectDispatchThread> = {},
): ProjectDispatchThread {
  const now = 1_765_800_000_000;
  return {
    projectId: "proj-card-fix",
    orcaEnvironment: "local",
    orcaRepoId: "repo-1",
    orcaRepoPath: "/Volumes/FData/GameStudio",
    orcaRunId: "run-1",
    dispatcherAgent: "opencode2",
    dispatcherModel: "opencode-go/deepseek-v4.1-flash-fast",
    effectiveDispatcherAgent: "opencode2",
    effectiveDispatcherModelLabel: "opencode-go/deepseek-v4.1-flash-fast",
    status: "working",
    activeGoal: "并行推进发布与热切换修复",
    latestDigest: "",
    lastError: null,
    interruptedTurn: null,
    compactionCount: 0,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function makeJob(overrides: Partial<WorkerJob> & { id: string }): WorkerJob {
  const now = 1_765_800_000_000;
  return {
    projectId: "proj-card-fix",
    dispatchMessageId: "cap-1",
    orcaDispatchId: null,
    roleLabel: "Release & Git Ops",
    taskTitle: `任务 ${overrides.id}`,
    agentId: "opencode2",
    modelId: "opencode-go/deepseek-v4.1-flash-fast",
    effectiveModelLabel: "opencode-go/deepseek-v4.1-flash-fast",
    modelTier: "t2",
    worktreeMode: "isolated_worktree",
    skillIds: [],
    specMd: "# 任务书",
    dependsOnJobIds: [],
    attemptNo: 1,
    maxAutoHealRounds: 2,
    status: "running",
    lastError: null,
    resultSummary: null,
    previewUrl: null,
    deliverables: [],
    createdAt: now,
    startedAt: now + 500,
    finishedAt: null,
    updatedAt: now + 2000,
    ...overrides,
  };
}

function makeCapsuleMessage(
  id: string,
  jobIds: string[],
  createdAt: number,
): DispatchMessage {
  return {
    id,
    projectId: "proj-card-fix",
    role: "dispatcher",
    kind: "progress_capsule",
    contentMd: `已派发 ${jobIds.length} 项任务`,
    payload: {
      jobs: jobIds.map((jid, idx) => ({
        id: jid,
        taskTitle: `任务 ${jid}`,
        roleLabel: idx === 0 ? "Release & Git Ops" : "Model Switch Runtime Engineer",
        status: "running",
        agentId: "opencode2",
        modelId: "opencode-go/deepseek-v4.1-flash-fast",
        effectiveModelLabel: "opencode-go/deepseek-v4.1-flash-fast",
      })),
    },
    status: "sent",
    decisionChoice: null,
    createdAt,
    resolvedAt: null,
  };
}

function makeWorkersSummary(job: WorkerJob): WorkerSessionSummary[] {
  return [
    {
      assignmentId: `asg-${job.id}-1`,
      ticketId: job.id,
      attemptNo: 1,
      role: "worker",
      roleLabel: job.roleLabel,
      taskTitle: job.taskTitle,
      providerId: job.agentId,
      modelId: job.modelId ?? "default",
      effectiveModelLabel: job.effectiveModelLabel ?? "默认模型",
      driverSessionId: `sess-${job.id}`,
      status: job.status === "done" ? "completed" : "running",
      ticketStatus: job.status === "done" ? "merged" : "running",
      isActive: job.status === "running",
      canSendMessage: job.status === "running",
      liveActivity: job.liveActivity ?? null,
      worktreeMode: "isolated_worktree",
      branchName: `gs/ticket/${job.id}`,
      lastError: null,
      startedAt: job.startedAt ?? job.createdAt,
      endedAt: job.finishedAt ?? null,
      createdAt: job.createdAt,
    },
  ];
}

describe("Task Card Consistency & Unified Task Status vs Sub-Worker Session Routing (TDD)", () => {
  const originalFetch = globalThis.fetch;
  const originalWebSocket = globalThis.WebSocket;

  beforeEach(() => {
    window.localStorage.clear();
    MockWebSocket.instances = [];
    globalThis.WebSocket = MockWebSocket as unknown as typeof WebSocket;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    globalThis.WebSocket = originalWebSocket;
    vi.restoreAllMocks();
  });

  describe("1. deriveTurnExecutionStatus multi-batch counting consistency", () => {
    it("counts all running tasks across multiple progress capsules while excluding historical done batches", () => {
      const t0 = 1_765_800_000_000;
      const messages: DispatchMessage[] = [
        makeCapsuleMessage("cap-old", ["job-old-1", "job-old-2", "job-old-3"], t0),
        makeCapsuleMessage("cap-batch-1", ["job-release"], t0 + 10_000),
        makeCapsuleMessage("cap-batch-2", ["job-switch"], t0 + 20_000),
      ];
      const jobs: WorkerJob[] = [
        makeJob({
          id: "job-old-1",
          dispatchMessageId: "cap-old",
          status: "done",
          createdAt: t0,
          finishedAt: t0 + 5_000,
        }),
        makeJob({
          id: "job-old-2",
          dispatchMessageId: "cap-old",
          status: "done",
          createdAt: t0 + 100,
          finishedAt: t0 + 5_100,
        }),
        makeJob({
          id: "job-old-3",
          dispatchMessageId: "cap-old",
          status: "done",
          createdAt: t0 + 200,
          finishedAt: t0 + 5_200,
        }),
        makeJob({
          id: "job-release",
          dispatchMessageId: "cap-batch-1",
          roleLabel: "Release & Git Ops",
          taskTitle: "提交当前项目改动到 GitHub",
          status: "running",
          createdAt: t0 + 10_000,
        }),
        makeJob({
          id: "job-switch",
          dispatchMessageId: "cap-batch-2",
          roleLabel: "Model Switch Runtime Engineer",
          taskTitle: "运行中切换总控模型导致报错修复",
          status: "running",
          createdAt: t0 + 20_000,
        }),
      ];

      const derived = deriveTurnExecutionStatus({
        thread: makeThread(),
        messages,
        jobs,
        nowMs: t0 + 30_000,
        activeAgent: "opencode2",
        effectiveModelLabel: "opencode-go/deepseek-v4.1-flash-fast",
      })!;

      expect(derived.stage).toBe("working");
      expect(derived.totalWorkersCount).toBe(2);
      expect(derived.activeWorkersCount).toBe(2);
      expect(derived.queuedWorkersCount).toBe(0);
      expect(derived.doneWorkersCount).toBe(0);
      expect(derived.detail).toContain(
        "共 2 项任务：2 执行中、0 排队中、0 已完成",
      );
      expect(derived.detail).not.toContain("共 1 项任务");
    });

    it("accounts for mixed active/queued/needs_input/done counts across active batches accurately", () => {
      const t0 = 1_765_800_000_000;
      const messages: DispatchMessage[] = [
        makeCapsuleMessage("cap-1", ["job-1-run", "job-1-done"], t0),
        makeCapsuleMessage("cap-2", ["job-2-run", "job-2-input"], t0 + 5_000),
      ];
      const jobs: WorkerJob[] = [
        makeJob({
          id: "job-1-run",
          dispatchMessageId: "cap-1",
          status: "running",
          createdAt: t0,
        }),
        makeJob({
          id: "job-1-done",
          dispatchMessageId: "cap-1",
          status: "done",
          createdAt: t0 + 100,
          finishedAt: t0 + 2_000,
        }),
        makeJob({
          id: "job-2-run",
          dispatchMessageId: "cap-2",
          status: "running",
          createdAt: t0 + 5_000,
        }),
        makeJob({
          id: "job-2-input",
          dispatchMessageId: "cap-2",
          status: "needs_input",
          createdAt: t0 + 5_100,
        }),
      ];

      const derived = deriveTurnExecutionStatus({
        thread: makeThread(),
        messages,
        jobs,
        nowMs: t0 + 15_000,
        activeAgent: "opencode2",
        effectiveModelLabel: "opencode-go/deepseek-v4.1-flash-fast",
      })!;

      expect(derived.totalWorkersCount).toBe(4);
      expect(derived.activeWorkersCount).toBe(2);
      expect(derived.queuedWorkersCount).toBe(0);
      expect(derived.doneWorkersCount).toBe(1);
      expect(derived.detail).toContain(
        "共 4 项任务：2 执行中、0 排队中、1 待确认、1 已完成",
      );
    });

    it("counts active job without dispatchMessageId while excluding historical done jobs", () => {
      const t0 = 1_765_800_000_000;
      const jobs: WorkerJob[] = [
        makeJob({
          id: "job-hist-done-1",
          dispatchMessageId: "cap-old",
          status: "done",
          createdAt: t0,
          finishedAt: t0 + 1_000,
        }),
        makeJob({
          id: "job-hist-done-2",
          dispatchMessageId: null,
          status: "done",
          createdAt: t0 + 500,
          finishedAt: t0 + 1_500,
        }),
        makeJob({
          id: "job-solo-running",
          dispatchMessageId: null,
          status: "running",
          createdAt: t0 + 5_000,
        }),
      ];

      const derived = deriveTurnExecutionStatus({
        thread: makeThread(),
        messages: [],
        jobs,
        nowMs: t0 + 10_000,
        activeAgent: "opencode2",
        effectiveModelLabel: "opencode-go/deepseek-v4.1-flash-fast",
      })!;

      expect(derived.totalWorkersCount).toBe(1);
      expect(derived.activeWorkersCount).toBe(1);
      expect(derived.doneWorkersCount).toBe(0);
      expect(derived.detail).toContain("共 1 项任务：1 执行中、0 排队中、0 已完成");
    });
  });

  describe("2. TurnExecutionStatusCard layout, removed buttons, and split click actions", () => {
    it("preserves top model label, removes 刷新状态 & 查看执行详情 across stages, keeps retry/restore, and splits task status vs worker chat buttons", async () => {
      const t0 = 1_765_800_000_000;
      const jobs = [
        makeJob({
          id: "job-a",
          dispatchMessageId: "cap-a",
          roleLabel: "Release & Git Ops",
          taskTitle: "提交改动",
          status: "running",
        }),
        makeJob({
          id: "job-b",
          dispatchMessageId: "cap-b",
          roleLabel: "Runtime Eng",
          taskTitle: "切换模型修复",
          status: "running",
        }),
      ];

      const workingStatus = deriveTurnExecutionStatus({
        thread: makeThread({ status: "working" }),
        messages: [
          makeCapsuleMessage("cap-a", ["job-a"], t0),
          makeCapsuleMessage("cap-b", ["job-b"], t0 + 1_000),
        ],
        jobs,
        nowMs: t0 + 5_000,
        activeAgent: "opencode2",
        effectiveModelLabel: "opencode-go/deepseek-v4.1-flash-fast",
      })!;

      const onInspectTask = vi.fn();
      const onOpenWorker = vi.fn();
      const user = userEvent.setup();

      const { rerender } = render(
        <TurnExecutionStatusCard
          status={workingStatus}
          activeAgent="opencode2"
          effectiveModelLabel="opencode-go/deepseek-v4.1-flash-fast"
          activeWorkers={[
            {
              id: "job-a",
              dispatchMessageId: "cap-a",
              roleLabel: "Release & Git Ops",
              taskTitle: "提交改动",
              status: "running",
              livePhaseText: "模型思考中",
            },
            {
              id: "job-b",
              dispatchMessageId: "cap-b",
              roleLabel: "Runtime Eng",
              taskTitle: "切换模型修复",
              status: "running",
              livePhaseText: "模型思考中",
            },
          ]}
          onInspectTask={onInspectTask}
          onOpenWorker={onOpenWorker}
        />,
      );

      const card = screen.getByTestId("message-execution-status");
      expect(card).toHaveTextContent(
        "opencode2 · opencode-go/deepseek-v4.1-flash-fast",
      );
      expect(card).toHaveTextContent("共 2 项任务：2 执行中、0 排队中、0 已完成");
      expect(
        within(card).queryByTestId("refresh-dispatch-status-button"),
      ).toBeNull();
      expect(
        within(card).queryByTestId("status-card-open-workers-button"),
      ).toBeNull();
      expect(within(card).queryByText("刷新状态")).toBeNull();
      expect(within(card).queryByText(/查看执行详情/)).toBeNull();

      // Clicking task chip opens task status (report), NOT worker live session
      await user.click(within(card).getByTestId("turn-status-worker-chip-job-a"));
      expect(onInspectTask).toHaveBeenCalledTimes(1);
      expect(onInspectTask).toHaveBeenCalledWith("job-a", "cap-a");
      expect(onOpenWorker).not.toHaveBeenCalled();

      // Clicking right-side message button opens sub-Worker live session, NOT task report
      await user.click(within(card).getByTestId("turn-status-worker-chat-job-b"));
      expect(onOpenWorker).toHaveBeenCalledTimes(1);
      expect(onOpenWorker).toHaveBeenCalledWith("job-b");
      expect(onInspectTask).toHaveBeenCalledTimes(1);

      // Timeout stage keeps retry & restore buttons, never shows 刷新状态 or 查看执行详情
      const timeoutStatus = deriveTurnExecutionStatus({
        thread: makeThread({ status: "idle" }),
        messages: [],
        jobs: [],
        pendingTurn: {
          clientId: "p-timeout",
          projectId: "proj-card-fix",
          text: "重发草稿",
          sentAt: t0,
          deliveryState: "timeout",
          confirmedMessageId: null,
          baselineLatestMessageId: null,
          errorMessage: "控制面暂未响应",
          completedAt: t0 + 15_000,
        },
        nowMs: t0 + 16_000,
        activeAgent: "opencode2",
        effectiveModelLabel: "opencode-go/deepseek-v4.1-flash-fast",
      })!;

      rerender(
        <TurnExecutionStatusCard
          status={timeoutStatus}
          activeAgent="opencode2"
          effectiveModelLabel="opencode-go/deepseek-v4.1-flash-fast"
          onRetry={vi.fn()}
          onRestoreDraft={vi.fn()}
        />,
      );
      expect(screen.getByTestId("retry-send-message-button")).toBeInTheDocument();
      expect(screen.getByTestId("restore-failed-draft-button")).toBeInTheDocument();
      expect(screen.queryByTestId("refresh-dispatch-status-button")).toBeNull();
      expect(screen.queryByTestId("status-card-open-workers-button")).toBeNull();
    });
  });

  describe("3. End-to-end routing across all 7 surfaces (Task Status -> report drawer, Chat Icon -> Worker live session)", () => {
    function installFullRoutingMock() {
      const now = 1_765_800_000_000;
      const user = makeUser();
      const project = makeProject();

      const jobRelease = makeJob({
        id: "tkt-release",
        dispatchMessageId: "cap-1",
        roleLabel: "Release & Git Ops",
        taskTitle: "提交当前项目改动到 GitHub",
        status: "running",
        liveActivity: {
          phase: "thinking",
          currentToolTitle: null,
          lastEventAt: now + 5_000,
          phaseStartedAt: now + 2_000,
          toolCallCount: 1,
          consecutiveFailureStreak: 0,
        },
      });
      const jobSwitch = makeJob({
        id: "tkt-switch",
        dispatchMessageId: "cap-2",
        roleLabel: "Model Switch Runtime Engineer",
        taskTitle: "运行中切换总控模型导致报错修复",
        status: "running",
        createdAt: now + 3_000,
        liveActivity: {
          phase: "thinking",
          currentToolTitle: null,
          lastEventAt: now + 6_000,
          phaseStartedAt: now + 4_000,
          toolCallCount: 2,
          consecutiveFailureStreak: 0,
        },
      });

      const messages: DispatchMessage[] = [
        {
          id: "msg-user-1",
          projectId: project.id,
          role: "user",
          kind: "text",
          contentMd: "并行处理两个任务",
          payload: {},
          status: "sent",
          decisionChoice: null,
          createdAt: now,
          resolvedAt: null,
        },
        {
          id: "cap-1",
          projectId: project.id,
          role: "dispatcher",
          kind: "progress_capsule",
          contentMd: "已派发 1 项任务",
          payload: {
            dispatcherAgent: "opencode2",
            dispatcherModelLabel: "opencode-go/deepseek-v4.1-flash-fast",
            jobs: [
              {
                id: jobRelease.id,
                taskTitle: jobRelease.taskTitle,
                roleLabel: jobRelease.roleLabel,
                status: "running",
                agentId: "opencode2",
                modelId: "opencode-go/deepseek-v4.1-flash-fast",
                effectiveModelLabel: "opencode-go/deepseek-v4.1-flash-fast",
              },
            ],
          },
          status: "sent",
          decisionChoice: null,
          createdAt: now + 500,
          resolvedAt: null,
        },
        {
          id: "cap-2",
          projectId: project.id,
          role: "dispatcher",
          kind: "progress_capsule",
          contentMd: "已派发 1 项任务",
          payload: {
            dispatcherAgent: "opencode2",
            dispatcherModelLabel: "opencode-go/deepseek-v4.1-flash-fast",
            jobs: [
              {
                id: jobSwitch.id,
                taskTitle: jobSwitch.taskTitle,
                roleLabel: jobSwitch.roleLabel,
                status: "running",
                agentId: "opencode2",
                modelId: "opencode-go/deepseek-v4.1-flash-fast",
                effectiveModelLabel: "opencode-go/deepseek-v4.1-flash-fast",
              },
            ],
          },
          status: "sent",
          decisionChoice: null,
          createdAt: now + 3_000,
          resolvedAt: null,
        },
      ];

      const projectDispatchState: ProjectDispatchState = {
        thread: makeThread(),
        messages,
        jobs: [jobRelease, jobSwitch],
        skills: [],
        knowledgeCount: 0,
      };

      const globalDispatchState = {
        thread: {
          id: "global",
          dispatcherAgent: "opencode2",
          dispatcherModel: "opencode-go/deepseek-v4.1-flash-fast",
          effectiveDispatcherAgent: "opencode2",
          effectiveDispatcherModel: "opencode-go/deepseek-v4.1-flash-fast",
          effectiveDispatcherModelLabel: "opencode-go/deepseek-v4.1-flash-fast",
          status: "working",
          activeGoal: "跨项目联调",
          latestDigest: "执行中",
          lastError: null,
          createdAt: now,
          updatedAt: now,
        },
        messages: [
          {
            id: "gcap-1",
            role: "dispatcher",
            kind: "progress_capsule",
            contentMd: "跨项目调度进度：0/1 已完成",
            payload: {
              jobs: [
                {
                  id: jobRelease.id,
                  projectId: project.id,
                  projectName: project.name,
                  taskTitle: jobRelease.taskTitle,
                  roleLabel: jobRelease.roleLabel,
                  status: "running",
                  agentId: "opencode2",
                  modelId: "opencode-go/deepseek-v4.1-flash-fast",
                },
              ],
            },
            targetProjectIds: [project.id],
            linkedProjectId: null,
            linkedProjectMessageId: null,
            status: "sent",
            decisionChoice: null,
            createdAt: now,
            resolvedAt: null,
          },
        ],
        messagePagination: {
          totalCount: 1,
          hasMoreOlder: false,
          hasMoreNewer: false,
          oldestCursor: null,
          newestCursor: null,
        },
        userMessageOutline: [],
        activeTickets: [],
      };

      const boardResponse = {
        generatedAt: now,
        capacity: { used: 2, max: 3, queued: 0 },
        projects: [
          {
            projectId: project.id,
            projectName: project.name,
            slug: project.slug,
            engineType: "web",
            status: "working",
            activeGoal: "修复卡片",
            latestDigest: "2 任务执行中",
            repoPath: "/Volumes/FData/GameStudio",
            runningCount: 2,
            queuedCount: 0,
            attentionCount: 0,
            doneTodayCount: 0,
            doneCount: 0,
            totalCount: 2,
            reportCount: 0,
            updatedAt: now,
          },
        ],
        tasks: [
          {
            id: jobRelease.id,
            projectId: project.id,
            projectName: project.name,
            projectSlug: project.slug,
            title: jobRelease.taskTitle,
            roleLabel: jobRelease.roleLabel,
            taskType: "coding",
            status: "running",
            ticketStatus: "running",
            originScope: "studio_global",
            originGlobalMessageId: "gmsg-1",
            agentId: "opencode2",
            modelId: "opencode-go/deepseek-v4.1-flash-fast",
            effectiveModelLabel: "opencode-go/deepseek-v4.1-flash-fast",
            modelTier: "t2",
            livePhase: "thinking",
            liveToolTitle: null,
            blockedReason: null,
            lastError: null,
            resultSummary: null,
            hasReport: false,
            reportSummary: null,
            isStale: false,
            staleReason: null,
            createdAt: now,
            updatedAt: now + 5_000,
            finishedAt: null,
          },
        ],
        recentReports: [],
        totals: {
          projectCount: 1,
          activeProjectCount: 1,
          runningCount: 2,
          queuedCount: 0,
          attentionCount: 0,
          doneTodayCount: 0,
          reportCount: 0,
        },
      };

      const streamEntry = (job: WorkerJob): WorkerStreamEntry[] => [
        {
          id: `wse-${job.id}`,
          ticketId: job.id,
          assignmentId: `asg-${job.id}-1`,
          seq: 1,
          role: "assistant",
          kind: "assistant_message",
          subject: "message",
          body: `正在执行 ${job.taskTitle}`,
          streaming: false,
          createdAt: now + 1000,
          updatedAt: now + 1200,
        },
      ];

      vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
        const url = typeof input === "string" ? input : input.toString();
        if (url.includes("/api/auth/me")) {
          return jsonResponse({ user, producerMemberId: "m-1" });
        }
        if (url.includes("/api/healthz")) {
          return jsonResponse({
            ok: true,
            webBuildId: null,
            serverCodeStale: false,
            pendingMigrationsCount: 0,
          });
        }
        if (
          url.includes("/api/projects") &&
          !url.includes("/dispatch") &&
          !url.includes("/scheduling") &&
          !url.includes("/task-reports") &&
          !url.includes("/knowledge") &&
          !url.includes("/dag")
        ) {
          return jsonResponse({ projects: [project] });
        }
        if (url.includes("/api/dispatch/overview")) {
          return jsonResponse({
            projects: boardResponse.projects,
            pendingDecisions: [],
            pendingEvolutionCount: 0,
            pendingEvolutions: [],
          });
        }
        if (url.includes("/api/dispatch/global/board")) {
          return jsonResponse(boardResponse);
        }
        if (url.includes("/api/dispatch/global")) {
          return jsonResponse(globalDispatchState);
        }
        if (
          url.match(/\/api\/projects\/[^/]+\/dispatch\/workers\/([^/]+)\/logs/)
        ) {
          const jobId = url.match(/\/workers\/([^/]+)\/logs/)![1]!;
          const job = jobId === jobSwitch.id ? jobSwitch : jobRelease;
          return jsonResponse({
            messages: [],
            entries: streamEntry(job),
            workers: makeWorkersSummary(job),
            canSendMessage: true,
          });
        }
        if (url.match(/\/api\/projects\/[^/]+\/dispatch\/trace/)) {
          return jsonResponse({
            projectId: project.id,
            selectedBatchId: "cap-1",
            batches: [],
            coordinator: {
              agentId: "opencode2",
              modelId: "opencode-go/deepseek-v4.1-flash-fast",
              effectiveModelLabel: "opencode-go/deepseek-v4.1-flash-fast",
              modelSource: "studio_setting",
              status: "working",
            },
            nodes: [],
            edges: [],
            steps: [],
          });
        }
        if (url.match(/\/api\/projects\/[^/]+\/dispatch/)) {
          return jsonResponse(projectDispatchState);
        }
        if (url.match(/\/api\/projects\/[^/]+\/scheduling\/tickets/)) {
          return jsonResponse({ tickets: [], mergeQueue: [] });
        }
        if (url.match(/\/api\/projects\/[^/]+\/task-reports\/[^/]+\/diff-files/)) {
          return jsonResponse({
            taskId: jobRelease.id,
            files: [],
            totals: { files: 0, additions: 0, deletions: 0 },
            unavailableReason: null,
          });
        }
        if (url.match(/\/api\/projects\/[^/]+\/task-reports\/[^/]+/)) {
          return jsonResponse({ report: null });
        }
        if (url.match(/\/api\/projects\/[^/]+\/task-reports/)) {
          return jsonResponse({
            reports: [],
            rollups: {
              decisions: [],
              technicalChoices: [],
              architectureHighlights: [],
            },
            legacyArtifacts: [],
          });
        }
        if (url.includes("/api/runtime/status")) {
          return jsonResponse({
            status: {
              available: true,
              appRunning: true,
              reachable: true,
              driverName: "acp",
              runtimeId: "acp",
              appVersion: "1.0",
              hosts: [],
              agents: [],
              providers: [],
            },
          });
        }
        if (url.includes("/api/runtime/usage")) {
          return jsonResponse({
            usage: {
              generatedAt: now,
              dailyBudgetUsd: 10,
              overall: {
                level: "plenty",
                label: "充裕",
                ratio: 0.1,
                percent: 10,
                enabledCount: 1,
                measurableCount: 1,
                unavailableCount: 0,
                bottleneckId: null,
                bottleneckName: null,
                totalTodayRuns: 0,
                totalActiveRuns: 0,
                totalTodayTokens: 0,
                totalTodayCostUsd: 0,
              },
              items: [],
            },
          });
        }
        if (url.includes("/api/studio/settings")) {
          return jsonResponse({
            settings: {
              dispatcherAgent: "opencode2",
              dispatcherModel: "opencode-go/deepseek-v4.1-flash-fast",
              workerAgent: "opencode2",
              workerModel: "",
              trustLevel: "key_decisions",
              maxAutoHealRounds: 2,
              fastPathEnabled: true,
              maxConcurrentWorkers: 3,
            },
          });
        }
        if (url.includes("/api/inbox")) {
          return jsonResponse({ blockers: [], gates: [] });
        }
        return jsonResponse({ items: [], tasks: [], dependencies: [], runs: [] });
      });
    }

    it("surfaces 1, 2, 3, 4, 6: TurnExecutionStatusCard, progress_capsule, global chat, global board, and global queue route task clicks to report drawer and chat-icon clicks to worker live session", async () => {
      installFullRoutingMock();
      const user = userEvent.setup();
      render(<App />);

      // Surface 1: TurnExecutionStatusCard shows 2/2 count, preserves model, hides redundant buttons, splits click targets
      const statusCard = await screen.findByTestId("message-execution-status");
      expect(statusCard).toHaveTextContent("共 2 项任务：2 执行中、0 排队中、0 已完成");
      expect(statusCard).toHaveTextContent(
        "opencode2 · opencode-go/deepseek-v4.1-flash-fast",
      );
      expect(
        within(statusCard).queryByTestId("refresh-dispatch-status-button"),
      ).toBeNull();
      expect(
        within(statusCard).queryByTestId("status-card-open-workers-button"),
      ).toBeNull();

      await user.click(
        within(statusCard).getByTestId("turn-status-worker-chip-tkt-release"),
      );
      const drawer1 = await screen.findByTestId("execution-inspector-drawer");
      expect(drawer1).toHaveAttribute("data-inspector-scope", "task");
      expect(
        await within(drawer1).findByTestId("drawer-task-report-view"),
      ).toBeInTheDocument();

      await user.click(screen.getByTestId("open-execution-drawer-button"));
      await waitFor(() => {
        expect(screen.queryByTestId("execution-inspector-drawer")).toBeNull();
      });

      // Clicking chat icon on TurnExecutionStatusCard opens worker_session tab in right dock (center stays intact) -> "宽屏打开" enters canvas
      await user.click(
        within(statusCard).getByTestId("turn-status-worker-chat-tkt-switch"),
      );
      const workerDrawer1 = await screen.findByTestId("execution-inspector-drawer");
      expect(
        await within(workerDrawer1).findByTestId("drawer-focused-worker-view"),
      ).toBeInTheDocument();
      await user.click(within(workerDrawer1).getByTestId("worker-pane-open-center"));
      expect(
        await screen.findByTestId("worker-live-session-canvas"),
      ).toBeInTheDocument();
      await user.click(screen.getByTestId("worker-breadcrumb-project"));

      // Surface 2: redundant progress_capsule cards are removed from chat stream (all active routing lives in Surface 1)
      expect(screen.queryByTestId("progress-capsule-cap-1")).toBeNull();
      expect(screen.queryByTestId("progress-capsule-cap-2")).toBeNull();
      expect(screen.queryByTestId("capsule-job-chip-tkt-release")).toBeNull();

      // Surface 3: StudioGlobalDispatcherChatView
      await user.click(screen.getByTestId("nav-global-chat"));
      const globalChat = await screen.findByTestId(
        "studio-global-dispatcher-chat",
      );
      await user.click(
        within(globalChat).getByTestId("global-capsule-job-tkt-release"),
      );
      const drawer3 = await screen.findByTestId("execution-inspector-drawer");
      expect(
        await within(drawer3).findByTestId("drawer-task-report-view"),
      ).toBeInTheDocument();
      await user.click(screen.getByTestId("open-execution-drawer-button"));
      await waitFor(() => {
        expect(screen.queryByTestId("execution-inspector-drawer")).toBeNull();
      });

      await user.click(
        within(globalChat).getByTestId("global-capsule-job-chat-tkt-release"),
      );
      const workerDrawer3 = await screen.findByTestId("execution-inspector-drawer");
      expect(
        await within(workerDrawer3).findByTestId("drawer-focused-worker-view"),
      ).toBeInTheDocument();
      await user.click(within(workerDrawer3).getByTestId("worker-pane-open-center"));
      expect(
        await screen.findByTestId("worker-live-session-canvas"),
      ).toBeInTheDocument();

      // Surface 6: ExecutionInspectorDrawer global queue
      await user.click(screen.getByTestId("nav-global-board"));
      await screen.findByTestId("studio-global-board-view");
      await user.click(screen.getByTestId("open-execution-drawer-button"));
      const queueDrawer = await screen.findByTestId("execution-inspector-drawer");
      await user.click(
        await within(queueDrawer).findByTestId("drawer-global-task-tkt-release"),
      );
      expect(
        await within(queueDrawer).findByTestId("drawer-task-report-view"),
      ).toBeInTheDocument();
      await user.click(screen.getByTestId("open-execution-drawer-button"));
      await waitFor(() => {
        expect(screen.queryByTestId("execution-inspector-drawer")).toBeNull();
      });

      await user.click(screen.getByTestId("open-execution-drawer-button"));
      const queueDrawer2 = await screen.findByTestId("execution-inspector-drawer");
      await user.click(
        await within(queueDrawer2).findByTestId(
          "drawer-global-task-chat-tkt-release",
        ),
      );
      const queueWorkerDrawer = await screen.findByTestId("execution-inspector-drawer");
      expect(
        await within(queueWorkerDrawer).findByTestId("drawer-focused-worker-view"),
      ).toBeInTheDocument();
      await user.click(within(queueWorkerDrawer).getByTestId("worker-pane-open-center"));
      expect(
        await screen.findByTestId("worker-live-session-canvas"),
      ).toBeInTheDocument();

      // Surface 4: StudioGlobalBoardView (by_project + kanban)
      await user.click(screen.getByTestId("nav-global-board"));
      const globalBoard2 = await screen.findByTestId("studio-global-board-view");
      await user.click(
        await within(globalBoard2).findByTestId("global-board-task-tkt-release"),
      );
      const drawer4a = await screen.findByTestId("execution-inspector-drawer");
      expect(
        await within(drawer4a).findByTestId("drawer-task-report-view"),
      ).toBeInTheDocument();
      await user.click(screen.getByTestId("open-execution-drawer-button"));
      await waitFor(() => {
        expect(screen.queryByTestId("execution-inspector-drawer")).toBeNull();
      });

      await user.click(
        within(globalBoard2).getByTestId("global-board-task-chat-tkt-release"),
      );
      const boardWorkerDrawer4a = await screen.findByTestId("execution-inspector-drawer");
      expect(
        await within(boardWorkerDrawer4a).findByTestId("drawer-focused-worker-view"),
      ).toBeInTheDocument();
      await user.click(within(boardWorkerDrawer4a).getByTestId("worker-pane-open-center"));
      expect(
        await screen.findByTestId("worker-live-session-canvas"),
      ).toBeInTheDocument();

      await user.click(screen.getByTestId("nav-global-board"));
      const boardReopened = await screen.findByTestId("studio-global-board-view");
      await user.click(
        within(boardReopened).getByTestId("global-board-mode-kanban"),
      );
      await user.click(
        await within(boardReopened).findByTestId(
          "global-kanban-card-tkt-release",
        ),
      );
      const drawer4b = await screen.findByTestId("execution-inspector-drawer");
      expect(
        await within(drawer4b).findByTestId("drawer-task-report-view"),
      ).toBeInTheDocument();
      await user.click(screen.getByTestId("open-execution-drawer-button"));
      await waitFor(() => {
        expect(screen.queryByTestId("execution-inspector-drawer")).toBeNull();
      });

      await user.click(
        await within(boardReopened).findByTestId(
          "global-kanban-card-chat-tkt-release",
        ),
      );
      const boardWorkerDrawer4b = await screen.findByTestId("execution-inspector-drawer");
      expect(
        await within(boardWorkerDrawer4b).findByTestId("drawer-focused-worker-view"),
      ).toBeInTheDocument();
      await user.click(within(boardWorkerDrawer4b).getByTestId("worker-pane-open-center"));
      expect(
        await screen.findByTestId("worker-live-session-canvas"),
      ).toBeInTheDocument();
    });

    it("surface 5: ProjectTaskKanbanBoard expanded active-workers row routes task body to report and 实时对话 button to Worker live chat", async () => {
      const user = userEvent.setup();
      const onSelectJob = vi.fn();
      const onOpenWorkerChat = vi.fn();

      render(
        <ProjectTaskKanbanBoard
          projectName="CardFixGame"
          jobs={[
            makeJob({
              id: "tkt-kanban-run",
              roleLabel: "程序",
              taskTitle: "状态统计修复",
              status: "running",
            }),
          ]}
          dagTasks={[]}
          threadStatus="working"
          loading={false}
          autoRefresh
          onToggleAutoRefresh={vi.fn()}
          refreshIntervalSec={5}
          lastUpdatedAt={Date.now()}
          onRefreshNow={vi.fn()}
          onSelectJob={onSelectJob}
          onOpenWorkerChat={onOpenWorkerChat}
          onBackToChat={vi.fn()}
        />,
      );

      await user.click(screen.getByTestId("kanban-active-workers-toggle"));
      await user.click(
        screen.getByTestId("kanban-active-worker-inspect-tkt-kanban-run"),
      );
      expect(onSelectJob).toHaveBeenCalledWith("tkt-kanban-run");
      expect(onOpenWorkerChat).not.toHaveBeenCalled();

      await user.click(
        screen.getByTestId("kanban-active-worker-chat-tkt-kanban-run"),
      );
      expect(onOpenWorkerChat).toHaveBeenCalledWith("tkt-kanban-run");
      expect(onSelectJob).toHaveBeenCalledTimes(1);
    });

    it("surface 7: AppShell MobileGlobalHomeView onInspectTask opens report tab for running tasks", async () => {
      const originalInnerWidth = window.innerWidth;
      Object.defineProperty(window, "innerWidth", {
        configurable: true,
        writable: true,
        value: 390,
      });
      try {
        installFullRoutingMock();
        const user = userEvent.setup();
        window.localStorage.setItem("gamestudio.proMode", "true");
        window.localStorage.setItem("gamestudio_active_tab", "global_home");
        render(<App />);

        const home = await screen.findByTestId("mobile-global-home");
        await user.click(
          await within(home).findByTestId("global-live-task-tkt-release"),
        );
        const drawer = await screen.findByTestId("execution-inspector-drawer");
        expect(
          await within(drawer).findByTestId("drawer-task-report-view"),
        ).toBeInTheDocument();
      } finally {
        Object.defineProperty(window, "innerWidth", {
          configurable: true,
          writable: true,
          value: originalInnerWidth,
        });
      }
    });
  });
});

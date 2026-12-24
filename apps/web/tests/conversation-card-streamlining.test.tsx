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
import type {
  DispatchMessage,
  ProjectDispatchState,
  ProjectDispatchThread,
  SprintContract,
  WorkerJob,
} from "../src/lib/api";
import {
  classifyChatMessageSpacing,
  classifyTrailingBlockSpacing,
} from "../src/lib/chat-spacing";
import {
  buildActiveTurnWorkerChips,
  extractActiveL2ContractHint,
  filterVisibleDispatchMessages,
  resolveLatestActiveCapsuleId,
  resolveWorkerRecoveryState,
  shouldRenderDispatchMessageInStream,
} from "../src/lib/chat-stream-cards";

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
  const now = 1_765_900_000_000;
  return {
    id: "proj-streamline",
    slug: "streamline-game",
    name: "StreamlineGame",
    description: "会话卡片精简测试项目",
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
    createdAt: 1_765_900_000_000,
  };
}

function makeThread(
  overrides: Partial<ProjectDispatchThread> = {},
): ProjectDispatchThread {
  const now = 1_765_900_000_000;
  return {
    projectId: "proj-streamline",
    orcaEnvironment: "local",
    orcaRepoId: "repo-1",
    orcaRepoPath: "/Volumes/FData/GameStudio",
    orcaRunId: "run-1",
    dispatcherAgent: "opencode2",
    dispatcherModel: "opencode-go/deepseek-v4.1-flash-fast",
    effectiveDispatcherAgent: "opencode2",
    effectiveDispatcherModelLabel: "opencode-go/deepseek-v4.1-flash-fast",
    status: "working",
    activeGoal: "精简会话卡片",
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
  const now = 1_765_900_000_000;
  return {
    projectId: "proj-streamline",
    dispatchMessageId: "cap-active-1",
    orcaDispatchId: null,
    roleLabel: "前端",
    taskTitle: `任务 ${overrides.id}`,
    agentId: "antigravity",
    modelId: "gemini-3-pro",
    effectiveModelLabel: "gemini-3-pro",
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

function makeWorkersSummary(job: WorkerJob): WorkerSessionSummary[] {
  return [
    {
      assignmentId: `asg-${job.id}-1`,
      ticketId: job.id,
      attemptNo: job.attemptNo,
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
      lastError: job.lastError,
      startedAt: job.startedAt ?? job.createdAt,
      endedAt: job.finishedAt ?? null,
      createdAt: job.createdAt,
    },
  ];
}

describe("Conversation Card Streamlining (TDD)", () => {
  const originalFetch = globalThis.fetch;
  const originalWebSocket = globalThis.WebSocket;

  beforeEach(() => {
    window.localStorage.clear();
    window.localStorage.setItem("gamestudio_v3_startup", "last_location");
    window.localStorage.setItem("gamestudio_selected_project_id", "proj-streamline");
    window.localStorage.setItem("gamestudio_active_tab", "chat");
    window.localStorage.setItem("gamestudio_project_view", "chat");
    MockWebSocket.instances = [];
    globalThis.WebSocket = MockWebSocket as unknown as typeof WebSocket;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    globalThis.WebSocket = originalWebSocket;
    vi.restoreAllMocks();
  });

  describe("1. Pure helper contracts (chat-stream-cards)", () => {
    it("shouldRenderDispatchMessageInStream & filterVisibleDispatchMessages exclude progress_capsule only", () => {
      const base = {
        projectId: "p1",
        status: "sent" as const,
        decisionChoice: null,
        resolvedAt: null,
        payload: {},
      };
      const msgs: DispatchMessage[] = [
        { ...base, id: "m-cap-0", role: "dispatcher", kind: "progress_capsule", contentMd: "进度0", createdAt: 1 },
        { ...base, id: "m-u1", role: "user", kind: "text", contentMd: "你好", createdAt: 2 },
        { ...base, id: "m-txt", role: "dispatcher", kind: "text", contentMd: "收到", createdAt: 3 },
        { ...base, id: "m-cap-1", role: "dispatcher", kind: "progress_capsule", contentMd: "进度1", createdAt: 4 },
        { ...base, id: "m-dec", role: "dispatcher", kind: "decision_card", contentMd: "确认?", createdAt: 5 },
        { ...base, id: "m-out", role: "dispatcher", kind: "outcome_card", contentMd: "已完成", createdAt: 6 },
        { ...base, id: "m-err", role: "system", kind: "error", contentMd: "异常", createdAt: 7 },
      ];

      expect(shouldRenderDispatchMessageInStream(msgs[0]!)).toBe(false);
      expect(shouldRenderDispatchMessageInStream(msgs[1]!)).toBe(true);
      expect(shouldRenderDispatchMessageInStream(msgs[2]!)).toBe(true);
      expect(shouldRenderDispatchMessageInStream(msgs[4]!)).toBe(true);
      expect(shouldRenderDispatchMessageInStream(msgs[5]!)).toBe(true);
      expect(shouldRenderDispatchMessageInStream(msgs[6]!)).toBe(true);

      const visible = filterVisibleDispatchMessages(msgs);
      expect(visible.map((m) => m.id)).toEqual([
        "m-u1",
        "m-txt",
        "m-dec",
        "m-out",
        "m-err",
      ]);
    });

    it("preserves spacing rhythm after filtering leading, middle, and trailing progress_capsule", () => {
      const t0 = 1_765_900_000_000;
      const base = {
        projectId: "p1",
        status: "sent" as const,
        decisionChoice: null,
        resolvedAt: null,
        payload: {},
      };
      const msgs: DispatchMessage[] = [
        { ...base, id: "m-cap-head", role: "dispatcher", kind: "progress_capsule", contentMd: "前置", createdAt: t0 },
        { ...base, id: "m-txt", role: "dispatcher", kind: "text", contentMd: "正在分析", createdAt: t0 + 1000 },
        { ...base, id: "m-cap-mid", role: "dispatcher", kind: "progress_capsule", contentMd: "进度", createdAt: t0 + 2000 },
        { ...base, id: "m-out", role: "dispatcher", kind: "outcome_card", contentMd: "成果", createdAt: t0 + 3000 },
        { ...base, id: "m-u1", role: "user", kind: "text", contentMd: "继续", createdAt: t0 + 4000 },
        { ...base, id: "m-cap-tail", role: "dispatcher", kind: "progress_capsule", contentMd: "新进度", createdAt: t0 + 5000 },
      ];

      const visible = filterVisibleDispatchMessages(msgs);
      expect(visible.map((m) => m.id)).toEqual(["m-txt", "m-out", "m-u1"]);

      // First visible item gets "first"
      expect(classifyChatMessageSpacing(null, visible[0]!).tier).toBe("first");
      // dispatcher text -> outcome_card (after hiding m-cap-mid) remains "card-group"
      expect(classifyChatMessageSpacing(visible[0]!, visible[1]!).tier).toBe(
        "card-group",
      );
      // Trailing status card falls back to lastVisibleMessage (m-u1), so tier is "turn"
      const lastVisible = visible[visible.length - 1] ?? null;
      expect(classifyTrailingBlockSpacing(lastVisible, "status_card")).toBe(
        "turn",
      );
    });

    it("resolveWorkerRecoveryState prefers capsule payload recoveryState then lastError prefix", () => {
      expect(
        resolveWorkerRecoveryState(
          { lastError: "auto_retrying:transient" },
          {
            id: "j1",
            taskTitle: "T",
            roleLabel: "R",
            status: "queued",
            recoveryState: "waiting_network",
          },
        ),
      ).toBe("waiting_network");

      expect(
        resolveWorkerRecoveryState(
          { lastError: "waiting_network:ENOTFOUND" },
          null,
        ),
      ).toBe("waiting_network");

      expect(
        resolveWorkerRecoveryState(
          { lastError: "auto_retrying:rate limit" },
          null,
        ),
      ).toBe("auto_retrying");

      expect(
        resolveWorkerRecoveryState({ lastError: "some error" }, null),
      ).toBeNull();
    });

    it("buildActiveTurnWorkerChips merges capsule metadata for active jobs only and ignores done/failed", () => {
      const t0 = 1_765_900_000_000;
      const l2Contract: SprintContract = {
        contractId: "sc-unit-1",
        lane: "L2_optimistic",
        verificationDomain: "objective",
        goals: ["完成 HUD 精简"],
        nonGoalsAndProtectedInvariants: ["不触碰底部输入区"],
        protectedPaths: ["apps/web/src/components/AppShell.tsx"],
        defaultAssumptions: [],
        targetFiles: [],
        visualAnchorRefs: [],
        acceptanceCriteria: ["单测全绿"],
      };
      const messages: DispatchMessage[] = [
        {
          id: "cap-old",
          projectId: "proj-streamline",
          role: "dispatcher",
          kind: "progress_capsule",
          contentMd: "旧进度",
          payload: {
            jobs: [
              {
                id: "job-run",
                taskTitle: "运行任务",
                roleLabel: "前端",
                status: "running",
                attemptNo: 1,
                agentId: "claude",
                effectiveModelLabel: "claude-sonnet-4",
              },
            ],
          },
          status: "sent",
          decisionChoice: null,
          createdAt: t0,
          resolvedAt: null,
        },
        {
          id: "cap-new",
          projectId: "proj-streamline",
          role: "dispatcher",
          kind: "progress_capsule",
          contentMd: "新进度",
          payload: {
            jobs: [
              {
                id: "job-run",
                taskTitle: "运行任务",
                roleLabel: "前端",
                status: "running",
                attemptNo: 2,
                agentId: "opencode2",
                effectiveModelLabel: "glm-5",
                modelTier: "t3",
                sprintContract: l2Contract,
              },
              {
                id: "job-net",
                taskTitle: "同步资源",
                roleLabel: "程序",
                status: "queued",
                recoveryState: "waiting_network",
                lastError: "网络中断，等待恢复",
              },
            ],
          },
          status: "sent",
          decisionChoice: null,
          createdAt: t0 + 1000,
          resolvedAt: null,
        },
      ];

      const jobs: WorkerJob[] = [
        makeJob({
          id: "job-done",
          status: "done",
          dispatchMessageId: "cap-old",
        }),
        makeJob({
          id: "job-run",
          status: "running",
          dispatchMessageId: "cap-new",
          attemptNo: 1,
          agentId: "antigravity",
          effectiveModelLabel: undefined,
          modelId: null,
        }),
        makeJob({
          id: "job-net",
          status: "queued",
          dispatchMessageId: "cap-new",
          agentId: "codex",
          modelId: "gpt-5",
          effectiveModelLabel: "gpt-5",
          lastError: null,
        }),
      ];

      const chips = buildActiveTurnWorkerChips(jobs, messages, "antigravity");
      expect(chips.map((c) => c.id)).toEqual(["job-run", "job-net"]);

      expect(chips[0]).toMatchObject({
        id: "job-run",
        attemptNo: 2,
        agentId: "opencode2",
        effectiveModelLabel: "glm-5",
        modelTier: "t3",
        sprintContract: l2Contract,
      });

      expect(chips[1]).toMatchObject({
        id: "job-net",
        recoveryState: "waiting_network",
        lastError: "网络中断，等待恢复",
        agentId: "codex",
        effectiveModelLabel: "gpt-5",
      });

      expect(extractActiveL2ContractHint(chips)).toBe(
        "默认假设推进（保护边界：不触碰底部输入区）",
      );
      expect(resolveLatestActiveCapsuleId(jobs, messages)).toBe("cap-new");
    });
  });

  describe("2. End-to-end stream rendering & lossless TurnExecutionStatusCard capabilities", () => {
    function installStreamliningMock(options?: {
      onlyProgressCapsules?: boolean;
    }) {
      const now = 1_765_900_000_000;
      const user = makeUser();
      const project = makeProject();
      const steerCalls: Array<{ jobId: string; message: string }> = [];
      const traceRequests: Array<string | null> = [];

      const l2Contract: SprintContract = {
        contractId: "sc-e2e-1",
        lane: "L2_optimistic",
        verificationDomain: "objective",
        goals: ["移除冗余执行进度卡"],
        nonGoalsAndProtectedInvariants: ["不修改底部输入区与通用总控"],
        protectedPaths: [],
        defaultAssumptions: [],
        targetFiles: [],
        visualAnchorRefs: [],
        acceptanceCriteria: ["1360x860 验收通过"],
      };

      const jobDone = makeJob({
        id: "job-hist-done",
        dispatchMessageId: "cap-hist-1",
        roleLabel: "策划",
        taskTitle: "编写基础设定文档",
        status: "done",
        createdAt: now - 40_000,
        finishedAt: now - 30_000,
      });

      const jobRunning = makeJob({
        id: "job-active-run",
        dispatchMessageId: "cap-active-1",
        roleLabel: "前端",
        taskTitle: "会话流卡片精简实现",
        status: "running",
        agentId: "claude",
        modelId: "claude-sonnet-4",
        effectiveModelLabel: "claude-sonnet-4",
        modelTier: "t3",
        attemptNo: 2,
        sprintContract: l2Contract,
        liveActivity: {
          phase: "tool_running",
          currentToolTitle: "edit_file",
          lastEventAt: now + 3_000,
          phaseStartedAt: now + 1_000,
          toolCallCount: 4,
          consecutiveFailureStreak: 0,
        },
      });

      const jobWaitingNet = makeJob({
        id: "job-active-net",
        dispatchMessageId: "cap-active-2",
        roleLabel: "程序",
        taskTitle: "远端构建状态同步",
        status: "queued",
        agentId: "antigravity",
        modelId: null,
        effectiveModelLabel: "默认模型",
        modelTier: "t2",
        lastError: "waiting_network:ENOTFOUND",
      });

      const messages: DispatchMessage[] = options?.onlyProgressCapsules
        ? [
            {
              id: "cap-only-1",
              projectId: project.id,
              role: "dispatcher",
              kind: "progress_capsule",
              contentMd: "执行进度：0/2 已完成",
              payload: {
                jobs: [
                  {
                    id: jobRunning.id,
                    taskTitle: jobRunning.taskTitle,
                    roleLabel: jobRunning.roleLabel,
                    status: "running",
                    attemptNo: 2,
                    agentId: "claude",
                    effectiveModelLabel: "claude-sonnet-4",
                    modelTier: "t3",
                    sprintContract: l2Contract,
                  },
                ],
              },
              status: "sent",
              decisionChoice: null,
              createdAt: now,
              resolvedAt: null,
            },
          ]
        : [
            {
              id: "msg-u1",
              projectId: project.id,
              role: "user",
              kind: "text",
              contentMd: "请开始第一阶段并精简后续卡片",
              payload: {},
              status: "sent",
              decisionChoice: null,
              createdAt: now - 50_000,
              resolvedAt: null,
            },
            {
              id: "cap-hist-1",
              projectId: project.id,
              role: "dispatcher",
              kind: "progress_capsule",
              contentMd: "历史执行进度：1/1 已完成",
              payload: {
                jobs: [
                  {
                    id: jobDone.id,
                    taskTitle: jobDone.taskTitle,
                    roleLabel: jobDone.roleLabel,
                    status: "done",
                  },
                ],
              },
              status: "sent",
              decisionChoice: null,
              createdAt: now - 40_000,
              resolvedAt: null,
            },
            {
              id: "cap-hist-2",
              projectId: project.id,
              role: "dispatcher",
              kind: "progress_capsule",
              contentMd: "历史冗余进度卡片 2",
              payload: { jobs: [] },
              status: "sent",
              decisionChoice: null,
              createdAt: now - 35_000,
              resolvedAt: null,
            },
            {
              id: "out-hist-1",
              projectId: project.id,
              role: "dispatcher",
              kind: "outcome_card",
              contentMd: "基础设定文档已交付验收。",
              payload: {
                ticketId: jobDone.id,
                capsuleMessageId: "cap-hist-1",
              },
              status: "sent",
              decisionChoice: null,
              createdAt: now - 30_000,
              resolvedAt: null,
            },
            {
              id: "dec-ask-1",
              projectId: project.id,
              role: "dispatcher",
              kind: "decision_card",
              contentMd: "是否保留桌面端默认宽度？",
              payload: {
                title: "需要你的确认",
                question: "是否保留桌面端侧栏默认宽度 252px？",
                options: [
                  { id: "opt-yes", label: "保留默认 252px" },
                  { id: "opt-no", label: "另行调整" },
                ],
              },
              status: "pending_decision",
              decisionChoice: null,
              createdAt: now - 20_000,
              resolvedAt: null,
            },
            {
              id: "cap-active-1",
              projectId: project.id,
              role: "dispatcher",
              kind: "progress_capsule",
              contentMd: "执行进度：0/1 已完成",
              payload: {
                jobs: [
                  {
                    id: jobRunning.id,
                    taskTitle: jobRunning.taskTitle,
                    roleLabel: jobRunning.roleLabel,
                    status: "running",
                    attemptNo: 2,
                    agentId: "claude",
                    effectiveModelLabel: "claude-sonnet-4",
                    modelTier: "t3",
                    sprintContract: l2Contract,
                  },
                ],
              },
              status: "sent",
              decisionChoice: null,
              createdAt: now - 10_000,
              resolvedAt: null,
            },
            {
              id: "cap-active-2",
              projectId: project.id,
              role: "dispatcher",
              kind: "progress_capsule",
              contentMd: "执行进度：0/1 已完成",
              payload: {
                jobs: [
                  {
                    id: jobWaitingNet.id,
                    taskTitle: jobWaitingNet.taskTitle,
                    roleLabel: jobWaitingNet.roleLabel,
                    status: "queued",
                    recoveryState: "waiting_network",
                    lastError: "网络中断，等待恢复 (ENOTFOUND)",
                  },
                ],
              },
              status: "sent",
              decisionChoice: null,
              createdAt: now - 5_000,
              resolvedAt: null,
            },
          ];

      const dispatchState: ProjectDispatchState = {
        thread: makeThread({ status: "working" }),
        messages,
        jobs: options?.onlyProgressCapsules
          ? [jobRunning]
          : [jobDone, jobRunning, jobWaitingNet],
        skills: [],
        knowledgeCount: 0,
      };

      const allJobs = [jobDone, jobRunning, jobWaitingNet];
      const streamEntry = (job: WorkerJob): WorkerStreamEntry[] => [
        {
          id: `wse-${job.id}`,
          ticketId: job.id,
          assignmentId: `asg-${job.id}-1`,
          seq: 1,
          role: "assistant",
          kind: "assistant_message",
          subject: "message",
          body: `正在处理 ${job.taskTitle}`,
          streaming: false,
          createdAt: now + 1000,
          updatedAt: now + 1200,
        },
      ];

      vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
        const rawUrl = typeof input === "string" ? input : input.toString();
        const url = new URL(rawUrl, "http://localhost");
        const method = (init?.method ?? "GET").toUpperCase();

        if (url.pathname === "/api/auth/me") {
          return jsonResponse({ user, producerMemberId: "m-1" });
        }
        if (url.pathname === "/api/healthz") {
          return jsonResponse({
            ok: true,
            webBuildId: null,
            serverCodeStale: false,
            pendingMigrationsCount: 0,
          });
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
                activeWorkersCount: 2,
                totalJobsCount: 3,
                doneJobsCount: 1,
                pendingDecisionCount: 1,
                activeGoal: "精简会话卡片",
                latestDigest: "",
                repoPath: "/Volumes/FData/GameStudio",
                updatedAt: now,
              },
            ],
            pendingDecisions: [],
            pendingEvolutionCount: 0,
            pendingEvolutions: [],
          });
        }
        if (url.pathname === `/api/projects/${project.id}/dispatch`) {
          return jsonResponse(dispatchState);
        }
        if (url.pathname === `/api/projects/${project.id}/dispatch/trace`) {
          traceRequests.push(url.searchParams.get("capsuleMessageId"));
          return jsonResponse({
            projectId: project.id,
            selectedBatchId: "cap-active-2",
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
        const logsMatch = url.pathname.match(
          /\/api\/projects\/[^/]+\/dispatch\/workers\/([^/]+)\/logs$/,
        );
        if (logsMatch) {
          const jobId = logsMatch[1]!;
          const matched = allJobs.find((j) => j.id === jobId) ?? jobRunning;
          return jsonResponse({
            messages: [],
            entries: streamEntry(matched),
            workers: makeWorkersSummary(matched),
            canSendMessage: true,
          });
        }
        const steerMatch = url.pathname.match(
          /\/api\/projects\/[^/]+\/dispatch\/workers\/([^/]+)\/steer$/,
        );
        if (steerMatch && method === "POST") {
          const body = JSON.parse(String(init?.body ?? "{}")) as {
            message?: string;
          };
          steerCalls.push({
            jobId: steerMatch[1]!,
            message: String(body.message ?? ""),
          });
          return jsonResponse({ ok: true });
        }
        if (url.pathname.startsWith(`/api/projects/${project.id}/task-reports/`)) {
          return jsonResponse({ report: null });
        }
        if (url.pathname === `/api/projects/${project.id}/task-reports`) {
          return jsonResponse({
            summary: {
              totalTasks: 3,
              completedTasks: 1,
              runningTasks: 2,
              attentionTasks: 0,
              structuredReportsCount: 0,
              synthesizedReportsCount: 0,
              coveragePercent: 0,
              totalDecisionsCount: 0,
              totalTechChoicesCount: 0,
              totalProcessArtifactsCount: 0,
              recentDecisions: [],
              recentTechChoices: [],
              architectureHighlights: [],
            },
            reports: [],
            unlinkedProcessArtifacts: [],
          });
        }
        if (url.pathname === `/api/projects/${project.id}/scheduling/tickets`) {
          return jsonResponse({ tickets: [], mergeQueue: [] });
        }
        if (url.pathname === `/api/projects/${project.id}/dag`) {
          return jsonResponse({ tasks: [], dependencies: [] });
        }
        if (url.pathname === `/api/projects/${project.id}/harness/state`) {
          return jsonResponse({
            activePlan: null,
            plans: [],
            hooks: { version: 1, rules: [] },
            projectTasteProfile: {
              version: 1,
              scope: "project",
              items: [],
              updatedAt: now,
            },
            studioTasteProfile: {
              version: 1,
              scope: "studio",
              items: [],
              updatedAt: now,
            },
          });
        }
        if (url.pathname === "/api/runtime/status") {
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
        if (url.pathname === "/api/runtime/usage") {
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
        if (url.pathname === "/api/studio/settings") {
          return jsonResponse({
            settings: {
              dispatcherAgent: "opencode2",
              dispatcherModel: "opencode-go/deepseek-v4.1-flash-fast",
              workerAgent: "antigravity",
              workerModel: "",
              trustLevel: "key_decisions",
              maxAutoHealRounds: 2,
              fastPathEnabled: true,
              maxConcurrentWorkers: 3,
            },
          });
        }
        if (url.pathname === "/api/inbox") {
          return jsonResponse({ blockers: [], gates: [] });
        }
        return jsonResponse({ items: [], tasks: [], dependencies: [], runs: [] });
      });

      return { steerCalls, traceRequests };
    }

    it("hides all progress_capsule cards while keeping status summary, outcome, decision cards and full interactions", async () => {
      const { steerCalls, traceRequests } = installStreamliningMock();
      const user = userEvent.setup();
      render(<App />);

      // 1. Trailing summary card renders with merged worker chips & zero progress_capsule cards
      const statusCard = await screen.findByTestId("message-execution-status");
      expect(statusCard).toHaveAttribute("data-stage", "working");

      const stream = screen.getByTestId("dispatch-chat-stream");
      expect(
        stream.querySelectorAll('[data-testid^="progress-capsule-"]'),
      ).toHaveLength(0);
      expect(
        stream.querySelectorAll('[data-testid^="capsule-job-"]'),
      ).toHaveLength(0);

      // Core cards preserved
      expect(screen.getByTestId("outcome-card-out-hist-1")).toBeInTheDocument();
      expect(screen.getByTestId("decision-card-dec-ask-1")).toBeInTheDocument();

      // 2. Trailing summary card surfaces runtime, recoveryState, attemptNo, and L2 hint cleanly
      const runRuntime = within(statusCard).getByTestId(
        "turn-status-worker-runtime-job-active-run",
      );
      expect(runRuntime).toHaveTextContent(/claude \/ claude-sonnet-4 \(T3\)/);
      expect(
        within(statusCard).getByTestId("turn-status-worker-item-job-active-run"),
      ).toHaveTextContent(/自愈#2/);

      const netChip = within(statusCard).getByTestId(
        "turn-status-worker-chip-job-active-net",
      );
      expect(netChip).toHaveTextContent("等待网络恢复");

      expect(
        within(statusCard).getByTestId("turn-status-contract-hint"),
      ).toHaveTextContent("默认假设推进（保护边界：不修改底部输入区与通用总控）");

      // Forbidden legacy buttons stay absent
      expect(
        within(statusCard).queryByTestId("refresh-dispatch-status-button"),
      ).toBeNull();
      expect(
        within(statusCard).queryByTestId("status-card-open-workers-button"),
      ).toBeNull();

      // 3. Collaboration trace opens via trailing summary card
      await user.click(within(statusCard).getByTestId("turn-status-open-trace"));
      const traceDrawer = await screen.findByTestId("execution-inspector-drawer");
      expect(
        await within(traceDrawer).findByTestId("execution-trace-view"),
      ).toBeInTheDocument();
      await waitFor(() => {
        expect(traceRequests.length).toBeGreaterThan(0);
      });

      // Collapse drawer once
      await user.click(screen.getByTestId("open-execution-drawer-button"));
      await waitFor(() => {
        expect(screen.queryByTestId("execution-inspector-drawer")).toBeNull();
      });

      // 4. Clicking worker chip opens single-task report drawer
      await user.click(
        within(statusCard).getByTestId("turn-status-worker-chip-job-active-run"),
      );
      const reportDrawer = await screen.findByTestId("execution-inspector-drawer");
      expect(reportDrawer).toHaveAttribute("data-inspector-scope", "task");
      expect(
        await within(reportDrawer).findByTestId("drawer-task-report-view"),
      ).toBeInTheDocument();

      await user.click(screen.getByTestId("open-execution-drawer-button"));
      await waitFor(() => {
        expect(screen.queryByTestId("execution-inspector-drawer")).toBeNull();
      });

      // 5. Inline steer from trailing summary card works
      await user.click(
        within(statusCard).getByTestId(
          "turn-status-worker-steer-btn-job-active-run",
        ),
      );
      const steerInput = await within(statusCard).findByTestId(
        "turn-status-worker-steer-input-job-active-run",
      );
      await user.type(steerInput, "请确保胶囊完全移除");
      await user.click(
        within(statusCard).getByTestId(
          "turn-status-worker-steer-submit-job-active-run",
        ),
      );
      await waitFor(() => {
        expect(steerCalls).toHaveLength(1);
      });
      expect(steerCalls[0]).toEqual({
        jobId: "job-active-run",
        message: "请确保胶囊完全移除",
      });

      // 6. Outcome card actions still work
      await user.click(screen.getByTestId("outcome-open-trace-out-hist-1"));
      const outcomeTraceDrawer = await screen.findByTestId(
        "execution-inspector-drawer",
      );
      expect(
        await within(outcomeTraceDrawer).findByTestId("execution-trace-view"),
      ).toBeInTheDocument();

      await user.click(screen.getByTestId("outcome-open-report-out-hist-1"));
      expect(
        await within(outcomeTraceDrawer).findByTestId("drawer-task-report-view"),
      ).toBeInTheDocument();
      await user.click(screen.getByTestId("right-dock-rail-files"));

      // 7. Clicking chat icon opens Worker session tab in right dock while keeping center chat intact; "宽屏打开" enters full canvas
      await user.click(
        within(statusCard).getByTestId("turn-status-worker-chat-job-active-run"),
      );
      const workerDrawer = await screen.findByTestId("execution-inspector-drawer");
      expect(
        await within(workerDrawer).findByTestId("drawer-focused-worker-view"),
      ).toBeInTheDocument();
      expect(screen.getByTestId("message-execution-status")).toBeInTheDocument();
      await user.click(within(workerDrawer).getByTestId("worker-pane-open-center"));
      expect(
        await screen.findByTestId("worker-live-session-canvas"),
      ).toBeInTheDocument();
    });

    it("does not fall back to empty welcome screen when messages contain only progress_capsule and active jobs exist", async () => {
      installStreamliningMock({ onlyProgressCapsules: true });
      render(<App />);

      const statusCard = await screen.findByTestId("message-execution-status");
      expect(statusCard).toHaveAttribute("data-stage", "working");
      expect(
        screen.queryByText(/开始和「StreamlineGame」总控对话/),
      ).toBeNull();
      expect(screen.queryByTestId("progress-capsule-cap-only-1")).toBeNull();
    });
  });
});

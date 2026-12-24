import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  Project,
  TaskReportDiffFilesResponse,
  TaskReportFileDiffResponse,
  User,
} from "@gamestudio/protocol";
import { App } from "../src/App";
import type {
  DispatchMessage,
  MergeQueueItem,
  ProjectDispatchState,
  ProjectDispatchThread,
  SchedulingTicket,
  TaskReportRecord,
  WorkerJob,
  WorkerSessionSummary,
  WorkerStreamEntry,
} from "../src/lib/api";
import {
  getWorkerActivityPriority,
  isJobCurrentlyActive,
  sortJobsActiveFirst,
  sortWorkerSessionsActiveFirst,
} from "../src/lib/inspector-ordering";
import { selectCurrentTaskJobs } from "../src/lib/inspector-focus";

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

function makeProject(): Project {
  const now = 1_765_600_000_000;
  return {
    id: "proj-curr",
    slug: "curr-task",
    name: "CurrTaskGame",
    description: "Current task inspector refactor test project",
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
    createdAt: 1_765_600_000_000,
  };
}

function makeJob(overrides: Partial<WorkerJob> & { id: string }): WorkerJob {
  const t0 = 1_765_600_000_000;
  return {
    projectId: "proj-curr",
    dispatchMessageId: "cap-curr",
    orcaDispatchId: null,
    roleLabel: "程序",
    taskTitle: `任务 ${overrides.id}`,
    agentId: "antigravity",
    modelId: "gemini-4-neon",
    effectiveModelLabel: "Gemini 4 Neon",
    modelTier: "t3",
    worktreeMode: "isolated_worktree",
    skillIds: [],
    specMd: "# 任务书",
    dependsOnJobIds: [],
    attemptNo: 1,
    maxAutoHealRounds: 2,
    status: "done",
    lastError: null,
    resultSummary: "已完成。",
    previewUrl: null,
    deliverables: [],
    createdAt: t0,
    startedAt: t0 + 1000,
    finishedAt: t0 + 5000,
    updatedAt: t0 + 5000,
    ...overrides,
  };
}

function makeSession(
  overrides: Partial<WorkerSessionSummary> & {
    assignmentId: string;
    ticketId: string;
  },
): WorkerSessionSummary {
  const now = 1_765_600_000_000;
  return {
    attemptNo: 1,
    role: "worker",
    roleLabel: "前端",
    taskTitle: "执行详情重构",
    providerId: "antigravity",
    modelId: "gemini-4-neon",
    effectiveModelLabel: "Gemini 4 Neon",
    driverSessionId: `sess-${overrides.assignmentId}`,
    status: "completed",
    ticketStatus: "running",
    isActive: false,
    canSendMessage: false,
    liveActivity: null,
    worktreeMode: "isolated_worktree",
    branchName: `gs/ticket/${overrides.ticketId}`,
    lastError: null,
    startedAt: now,
    endedAt: now + 5000,
    createdAt: now,
    ...overrides,
  };
}

function makeStreamEntry(
  ticketId: string,
  assignmentId: string | null,
  seq: number,
  body: string,
): WorkerStreamEntry {
  const now = 1_765_600_000_000 + seq * 1000;
  return {
    id: `wse-${ticketId}-${assignmentId ?? "all"}-${seq}`,
    ticketId,
    assignmentId,
    seq,
    role: "assistant",
    kind: "assistant_message",
    subject: "message",
    body,
    createdAt: now,
    updatedAt: now,
  };
}

function makeStructuredReport(projectId: string, taskId: string): TaskReportRecord {
  const t0 = 1_765_600_000_000;
  return {
    taskId,
    projectId,
    title: `任务报告 ${taskId}`,
    roleLabel: "前端",
    status: "done",
    source: "structured",
    agentId: "antigravity",
    modelId: "gemini-4-neon",
    modelTier: "t3",
    attemptNo: 1,
    branchName: `gs/ticket/${taskId}`,
    mergeCommitSha: "abc123456789",
    durationMs: 12_000,
    executiveSummary: `${taskId} 结构化执行总结`,
    decisions: [],
    technicalChoices: [],
    architecture: {
      overview: "",
      modules: [],
      dataFlow: "",
      boundaries: [],
    },
    implementation: {
      approach: "完成右侧检查栏信息重构。",
      steps: ["改造 ExecutionInspectorDrawer.tsx"],
      changedFiles: ["apps/web/src/components/ExecutionInspectorDrawer.tsx"],
    },
    outcome: {
      achieved: "仅展示当前任务与就地展开输出。",
      metrics: ["0 console errors"],
      verification: "Vitest 通过",
      risksOrFollowups: [],
    },
    gateReport: null,
    processArtifacts: [],
    wikiDocsUpdated: [],
    completeness: { score: 3, total: 5, missingSections: [] },
    reportMdPath: `.gamestudio/task-reports/${taskId}.md`,
    markdownContent: "# Report",
    createdAt: t0,
    updatedAt: t0 + 12_000,
    finishedAt: t0 + 12_000,
  };
}

function makeDiffFilesManifest(
  projectId: string,
  taskId: string,
): TaskReportDiffFilesResponse {
  return {
    taskId,
    projectId,
    sourceKind: "merge_commit",
    baseRef: "11111111",
    headRef: "22222222",
    branchName: `gs/ticket/${taskId}`,
    mergeCommitSha: "abc123456789",
    unavailableReason: null,
    totals: { files: 1, additions: 10, deletions: 2 },
    files: [
      {
        path: "apps/web/src/components/ExecutionInspectorDrawer.tsx",
        oldPath: null,
        status: "modified",
        additions: 10,
        deletions: 2,
        isBinary: false,
        isImage: false,
        similarity: null,
        inReport: true,
        inGit: true,
      },
    ],
  };
}

function makeFileDiffPayload(
  projectId: string,
  taskId: string,
  filePath: string,
): TaskReportFileDiffResponse {
  return {
    taskId,
    projectId,
    requestedPath: filePath,
    path: filePath,
    oldPath: null,
    status: "modified",
    sourceKind: "merge_commit",
    state: "ok",
    message: null,
    baseRef: "11111111",
    headRef: "22222222",
    additions: 10,
    deletions: 2,
    similarity: null,
    isBinary: false,
    isImage: false,
    mimeType: null,
    oldSizeBytes: 100,
    newSizeBytes: 140,
    imagePreviewUrl: null,
    oldImagePreviewUrl: null,
    totalLines: 2,
    loadedStartLine: 0,
    loadedLineCount: 2,
    hasMoreLines: false,
    truncatedBySize: false,
    rawByteLength: 80,
    hunks: [
      {
        header: "@@ -1,1 +1,2 @@",
        oldStart: 1,
        oldCount: 1,
        newStart: 1,
        newCount: 2,
        lines: [
          { type: "delete", oldLine: 1, newLine: null, content: "oldCode();" },
          { type: "add", oldLine: null, newLine: 1, content: "newInspectorCode();" },
        ],
      },
    ],
  };
}

interface MockScenarioOptions {
  jobs: WorkerJob[];
  messages?: DispatchMessage[];
  tickets?: SchedulingTicket[];
  mergeQueue?: MergeQueueItem[];
  threadStatus?: ProjectDispatchThread["status"];
  logsByJob?: Record<
    string,
    {
      entries?: WorkerStreamEntry[];
      messages?: Array<{ id: string; role: string; body: string }>;
      workers?: WorkerSessionSummary[];
      entriesByAssignment?: Record<string, WorkerStreamEntry[]>;
    }
  >;
}

function installScenarioMock(opts: MockScenarioOptions) {
  const project = makeProject();
  const user = makeUser();
  const logsCalls: Array<{ jobId: string; assignmentId: string | null }> = [];
  const t0 = 1_765_600_000_000;

  const messages: DispatchMessage[] = opts.messages ?? [
    {
      id: "msg-user-curr",
      projectId: project.id,
      role: "user",
      kind: "text",
      contentMd: "重构右侧检查栏并保持当前任务聚焦",
      payload: {},
      status: "sent",
      decisionChoice: null,
      createdAt: t0 + 9_000,
      resolvedAt: null,
    },
    {
      id: "cap-curr",
      projectId: project.id,
      role: "dispatcher",
      kind: "progress_capsule",
      contentMd: "正在执行当前任务",
      payload: {
        dispatcherAgent: "opencode2",
        jobs: opts.jobs
          .filter((j) => j.dispatchMessageId === "cap-curr")
          .map((j) => ({
            id: j.id,
            taskTitle: j.taskTitle,
            roleLabel: j.roleLabel,
            status: j.status,
            agentId: j.agentId,
            effectiveModelLabel: j.effectiveModelLabel,
          })),
      },
      status: "sent",
      decisionChoice: null,
      createdAt: t0 + 10_000,
      resolvedAt: null,
    },
  ];

  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const rawUrl = typeof input === "string" ? input : input.toString();
    const url = new URL(rawUrl, "http://localhost");
    const p = url.pathname;

    if (p === "/api/auth/me") {
      return jsonResponse({ user, producerMemberId: "member-producer" });
    }
    if (p === "/api/projects") {
      return jsonResponse({ projects: [project] });
    }
    if (p === "/api/dispatch/overview") {
      const activeCount = opts.jobs.filter((j) =>
        ["queued", "starting", "running", "needs_input"].includes(j.status),
      ).length;
      return jsonResponse({
        projects: [
          {
            projectId: project.id,
            projectName: project.name,
            slug: project.slug,
            engineType: project.engineType,
            status: opts.threadStatus ?? (activeCount > 0 ? "working" : "idle"),
            activeWorkersCount: activeCount,
            totalJobsCount: opts.jobs.length,
            doneJobsCount: opts.jobs.filter((j) => j.status === "done").length,
            pendingDecisionCount: 0,
            activeGoal: "执行详情右侧检查栏信息重构",
            latestDigest: "",
            repoPath: "/Volumes/FData/GameStudio",
            orcaEnvironment: "local",
            dispatcherAgent: "opencode2",
            dispatcherModel: "",
            updatedAt: project.updatedAt,
          },
        ],
        pendingDecisions: [],
        pendingEvolutionCount: 0,
        pendingEvolutions: [],
      });
    }
    if (p === `/api/projects/${project.id}/dispatch`) {
      const thread: ProjectDispatchThread = {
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
        status:
          opts.threadStatus ??
          (opts.jobs.some((j) =>
            ["queued", "starting", "running", "needs_input"].includes(j.status),
          )
            ? "working"
            : "idle"),
        activeGoal: "执行详情右侧检查栏信息重构",
        latestDigest: "",
        lastError: null,
        createdAt: t0,
        updatedAt: t0 + 30_000,
      };
      const state: ProjectDispatchState = {
        thread,
        messages,
        jobs: opts.jobs,
        skills: [],
        metrics: {
          projectId: project.id,
          totalJobs: opts.jobs.length,
          doneJobs: opts.jobs.filter((j) => j.status === "done").length,
          failedJobs: opts.jobs.filter((j) => j.status === "failed").length,
          activeJobs: opts.jobs.filter((j) =>
            ["queued", "starting", "running", "needs_input"].includes(j.status),
          ).length,
          tierBreakdown: { t1: 0, t2: 0, t3: opts.jobs.length },
          gatePassedCount: 0,
          gateFailedCount: 0,
          totalDurationMs: 0,
          avgDurationMs: 0,
          totalInputTokens: 0,
          totalCachedTokens: 0,
          totalOutputTokens: 0,
          totalCostUsd: 0.1052,
          todayStudioCostUsd: 0.1052,
          dailyBudgetUsd: 10,
          compactionCount: 6,
          estimatedTokensSaved: 0,
          skillsSummary: { activeCount: 0, staleCount: 0, lowSuccessCount: 0 },
        },
      };
      return jsonResponse(state);
    }
    if (p === `/api/projects/${project.id}/scheduling/tickets`) {
      return jsonResponse({
        tickets: opts.tickets ?? [],
        mergeQueue: opts.mergeQueue ?? [],
      });
    }
    if (p === `/api/projects/${project.id}/dag`) {
      return jsonResponse({ tasks: [], dependencies: [] });
    }
    const logsMatch = /^\/api\/projects\/[^/]+\/dispatch\/workers\/([^/]+)\/logs$/.exec(
      p,
    );
    if (logsMatch) {
      const jobId = decodeURIComponent(logsMatch[1]!);
      const assignmentId = url.searchParams.get("assignmentId");
      logsCalls.push({ jobId, assignmentId });
      const cfg = opts.logsByJob?.[jobId];
      const job = opts.jobs.find((j) => j.id === jobId);
      const entries =
        assignmentId && cfg?.entriesByAssignment?.[assignmentId]
          ? cfg.entriesByAssignment[assignmentId]!
          : (cfg?.entries ?? []);
      return jsonResponse({
        messages: cfg?.messages ?? [],
        entries,
        workers: cfg?.workers ?? job?.workerSessions ?? [],
        canSendMessage: job ? job.status !== "done" : false,
        cannotSendReason: job?.status === "done" ? "会话已结束" : null,
        liveActivity: job?.liveActivity ?? null,
      });
    }
    const reportMatch = /^\/api\/projects\/[^/]+\/task-reports\/([^/]+)$/.exec(p);
    if (reportMatch) {
      const taskId = decodeURIComponent(reportMatch[1]!);
      return jsonResponse({ report: makeStructuredReport(project.id, taskId) });
    }
    const diffFilesMatch =
      /^\/api\/projects\/[^/]+\/task-reports\/([^/]+)\/diff-files$/.exec(p);
    if (diffFilesMatch) {
      const taskId = decodeURIComponent(diffFilesMatch[1]!);
      return jsonResponse(makeDiffFilesManifest(project.id, taskId));
    }
    const diffFileMatch =
      /^\/api\/projects\/[^/]+\/task-reports\/([^/]+)\/diff$/.exec(p);
    if (diffFileMatch) {
      const taskId = decodeURIComponent(diffFileMatch[1]!);
      const filePath = url.searchParams.get("path") ?? "";
      return jsonResponse(makeFileDiffPayload(project.id, taskId, filePath));
    }
    if (p === `/api/projects/${project.id}/dispatch/trace`) {
      return jsonResponse({
        projectId: project.id,
        selectedBatchId: "cap-curr",
        batches: [],
        coordinator: {
          agentId: "opencode2",
          modelId: "gpt-4.1",
          effectiveModelLabel: "gpt-4.1",
          modelSource: "studio_setting",
          status: "idle",
        },
        nodes: [],
        edges: [],
        steps: [],
      });
    }
    if (p === "/api/runtime/status") {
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
    if (p === "/api/studio/settings") {
      return jsonResponse({
        settings: {
          dispatcherAgent: "opencode2",
          dispatcherModel: "",
          workerAgent: "antigravity",
          workerModel: "",
          trustLevel: "key_decisions",
          maxAutoHealRounds: 2,
          updatedAt: t0,
        },
      });
    }
    return jsonResponse({
      items: [],
      ledgers: [],
      skills: [],
      blockers: [],
      gates: [],
      chats: [],
      runners: [],
      locks: [],
      waitQueue: [],
      tokens: [],
      roles: [],
      members: [],
      templates: [],
      runs: [],
      discussions: [],
      providers: [],
    });
  });

  return { project, logsCalls };
}

describe("1. Pure current-task scoping & active-first ordering helpers", () => {
  it("ranks running > attention (needs_input/merge_blocked/recovery) > queued > terminal without mutating input", () => {
    const t0 = 1_765_600_000_000;
    const jobDoneNewest = makeJob({
      id: "job-done-newest",
      status: "done",
      createdAt: t0 + 50_000,
      finishedAt: t0 + 55_000,
    });
    const jobQueued = makeJob({
      id: "job-queued",
      status: "queued",
      createdAt: t0 + 40_000,
      finishedAt: null,
    });
    const jobNeedsInput = makeJob({
      id: "job-needs-input",
      status: "needs_input",
      createdAt: t0 + 30_000,
      finishedAt: null,
    });
    const jobMergeBlocked = makeJob({
      id: "job-merge-blocked",
      status: "done",
      createdAt: t0 + 25_000,
      finishedAt: t0 + 26_000,
    });
    const jobRunningOldest = makeJob({
      id: "job-running-oldest",
      status: "running",
      createdAt: t0 + 10_000,
      finishedAt: null,
    });
    const jobDoneWithActiveSession = makeJob({
      id: "job-active-session",
      status: "done",
      createdAt: t0 + 5_000,
      workerSessions: [
        makeSession({
          assignmentId: "asg-live",
          ticketId: "job-active-session",
          status: "running",
          isActive: true,
        }),
      ],
    });

    const ticketById = new Map<
      string,
      Pick<SchedulingTicket, "status" | "recovery">
    >([
      [
        "job-merge-blocked",
        {
          status: "merge_blocked",
          recovery: null,
        },
      ],
    ]);
    const mergeByTicketId = new Map<string, Pick<MergeQueueItem, "status">>([
      ["job-merge-blocked", { status: "needs_human" }],
    ]);
    const ctx = { ticketById, mergeByTicketId };

    expect(getWorkerActivityPriority(jobRunningOldest, ctx)).toBe(0);
    expect(getWorkerActivityPriority(jobDoneWithActiveSession, ctx)).toBe(0);
    expect(getWorkerActivityPriority(jobNeedsInput, ctx)).toBe(1);
    expect(getWorkerActivityPriority(jobMergeBlocked, ctx)).toBe(1);
    expect(getWorkerActivityPriority(jobQueued, ctx)).toBe(2);
    expect(getWorkerActivityPriority(jobDoneNewest, ctx)).toBe(3);

    expect(isJobCurrentlyActive(jobRunningOldest, ctx)).toBe(true);
    expect(isJobCurrentlyActive(jobDoneWithActiveSession, ctx)).toBe(true);
    expect(isJobCurrentlyActive(jobNeedsInput, ctx)).toBe(true);
    expect(isJobCurrentlyActive(jobMergeBlocked, ctx)).toBe(true);
    expect(isJobCurrentlyActive(jobQueued, ctx)).toBe(true);
    expect(isJobCurrentlyActive(jobDoneNewest, ctx)).toBe(false);

    const input = [
      jobDoneNewest,
      jobQueued,
      jobNeedsInput,
      jobMergeBlocked,
      jobRunningOldest,
    ];
    const snapshotIds = input.map((j) => j.id);
    const sorted = sortJobsActiveFirst(input, ctx);

    expect(sorted.map((j) => j.id)).toEqual([
      "job-running-oldest",
      "job-needs-input",
      "job-merge-blocked",
      "job-queued",
      "job-done-newest",
    ]);
    expect(input.map((j) => j.id)).toEqual(snapshotIds);
  });

  it("sorts WorkerSessionSummary instances with active running session first and descending attemptNo", () => {
    const s1 = makeSession({
      assignmentId: "asg-1",
      ticketId: "tkt-1",
      attemptNo: 1,
      status: "completed",
      isActive: false,
    });
    const s2 = makeSession({
      assignmentId: "asg-2",
      ticketId: "tkt-1",
      attemptNo: 2,
      status: "failed",
      isActive: false,
    });
    const s3 = makeSession({
      assignmentId: "asg-3",
      ticketId: "tkt-1",
      attemptNo: 3,
      status: "running",
      isActive: true,
    });
    const s4 = makeSession({
      assignmentId: "asg-4",
      ticketId: "tkt-1",
      attemptNo: 2,
      status: "pending",
      isActive: true,
    });

    const input = [s1, s2, s4, s3];
    const sorted = sortWorkerSessionsActiveFirst(input);
    expect(sorted.map((s) => s.assignmentId)).toEqual([
      "asg-3",
      "asg-4",
      "asg-2",
      "asg-1",
    ]);
    expect(input.map((s) => s.assignmentId)).toEqual([
      "asg-1",
      "asg-2",
      "asg-4",
      "asg-3",
    ]);
  });

  it("selects strictly the current task/batch jobs across capsule, active, and idle modes while excluding historical clutter", () => {
    const t0 = 1_765_600_000_000;
    const oldBatchJob = makeJob({
      id: "job-old-1",
      dispatchMessageId: "cap-old",
      status: "done",
      createdAt: t0,
    });
    const nullCapsuleOldJob = makeJob({
      id: "job-old-null",
      dispatchMessageId: null,
      status: "done",
      createdAt: t0 + 5_000,
    });
    const currRunning = makeJob({
      id: "job-curr-run",
      dispatchMessageId: "cap-curr",
      status: "running",
      createdAt: t0 + 10_000,
      finishedAt: null,
    });
    const currDoneNewer = makeJob({
      id: "job-curr-done",
      dispatchMessageId: "cap-curr",
      status: "done",
      createdAt: t0 + 20_000,
    });
    const allJobs = [oldBatchJob, nullCapsuleOldJob, currRunning, currDoneNewer];

    // 1. Active without explicit selectedCapsuleId -> current batch only, active first
    expect(selectCurrentTaskJobs(allJobs).map((j) => j.id)).toEqual([
      "job-curr-run",
      "job-curr-done",
    ]);

    // 2. Explicit capsule selection -> only matching capsule
    expect(
      selectCurrentTaskJobs(allJobs, { selectedCapsuleId: "cap-old" }).map(
        (j) => j.id,
      ),
    ).toEqual(["job-old-1"]);

    // 3. Idle project (no active jobs) -> only latest batch
    const idleJobs = [
      oldBatchJob,
      nullCapsuleOldJob,
      makeJob({
        id: "job-curr-a",
        dispatchMessageId: "cap-latest",
        status: "done",
        createdAt: t0 + 30_000,
      }),
      makeJob({
        id: "job-curr-b",
        dispatchMessageId: "cap-latest",
        status: "done",
        createdAt: t0 + 25_000,
      }),
    ];
    expect(selectCurrentTaskJobs(idleJobs).map((j) => j.id)).toEqual([
      "job-curr-a",
      "job-curr-b",
    ]);

    // 4. Idle project whose newest job has dispatchMessageId: null -> returns only that single newest job
    const idleNullLatest = [
      oldBatchJob,
      makeJob({
        id: "job-latest-null",
        dispatchMessageId: null,
        status: "done",
        createdAt: t0 + 99_000,
      }),
    ];
    expect(selectCurrentTaskJobs(idleNullLatest).map((j) => j.id)).toEqual([
      "job-latest-null",
    ]);
  });
});

describe("2. ExecutionInspectorDrawer current-task refactor (DOM integration)", () => {
  const origInnerWidth = window.innerWidth;
  const origMatchMedia = window.matchMedia;

  beforeEach(() => {
    MockWebSocket.instances = [];
    window.localStorage.clear();
    window.localStorage.setItem("gamestudio_v3_startup", "last_location");
    window.localStorage.setItem("gamestudio_selected_project_id", "proj-curr");
    window.localStorage.setItem("gamestudio_active_tab", "chat");
    window.localStorage.setItem("gamestudio_project_view", "chat");
    Element.prototype.scrollIntoView = vi.fn();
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
  });

  afterEach(() => {
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: origInnerWidth,
    });
    window.matchMedia = origMatchMedia;
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("shows ONLY the current task in the right inspector without historical stacking or 查看全部历史", async () => {
    const t0 = 1_765_600_000_000;
    const historicalJobs = Array.from({ length: 8 }, (_, idx) =>
      makeJob({
        id: `job-hist-${idx + 1}`,
        dispatchMessageId: idx % 2 === 0 ? `cap-hist-${idx}` : null,
        taskTitle: `无关历史工单 #${idx + 1}`,
        status: "done",
        createdAt: t0 + idx * 1000,
        finishedAt: t0 + idx * 1000 + 500,
      }),
    );
    const activeCurrentJob = makeJob({
      id: "job-current-active",
      dispatchMessageId: "cap-curr",
      roleLabel: "前端",
      taskTitle: "当前唯一活跃任务",
      status: "running",
      createdAt: t0 + 20_000,
      finishedAt: null,
      liveActivity: {
        phase: "tool_running",
        currentToolTitle: "edit ExecutionInspectorDrawer.tsx",
        lastEventAt: t0 + 25_000,
        phaseStartedAt: t0 + 24_000,
        toolCallCount: 3,
        consecutiveFailureStreak: 0,
      },
    });

    installScenarioMock({
      jobs: [...historicalJobs, activeCurrentJob],
    });
    const user = userEvent.setup();
    render(<App />);

    // Redundant buttons on TurnExecutionStatusCard are removed; open overview via topbar progress pill
    await screen.findByTestId("message-execution-status");
    expect(screen.queryByTestId("status-card-open-workers-button")).toBeNull();
    expect(screen.queryByTestId("refresh-dispatch-status-button")).toBeNull();
    await user.click(await screen.findByTestId("right-dock-rail-files"));

    const drawer = await screen.findByTestId("execution-inspector-drawer");
    expect(drawer).toHaveAttribute("data-docked", "true");
    expect(drawer.className).toContain("lg:relative");

    // Overview header & card list reflect ONLY the 1 current-task Worker, not 9
    expect(
      await within(drawer).findByTestId("drawer-current-task-workers-header"),
    ).toBeInTheDocument();
    expect(
      within(drawer).queryAllByTestId(/^drawer-worker-card-/),
    ).toHaveLength(1);

    // Current task Worker card is rendered; NO historical cards or "查看全部历史"
    await within(drawer).findByTestId("drawer-worker-card-job-current-active");
    expect(within(drawer).queryByTestId("drawer-toggle-all-history")).toBeNull();
    expect(drawer).not.toHaveTextContent("查看全部历史");
    for (const h of historicalJobs) {
      expect(
        within(drawer).queryByTestId(`drawer-worker-card-${h.id}`),
      ).toBeNull();
      expect(drawer).not.toHaveTextContent(h.taskTitle);
    }

    // Also close and reopen via top-right inspector toggle -> still strictly current task only
    await user.click(screen.getByTestId("right-dock-rail-files"));
    expect(screen.queryByTestId("execution-inspector-drawer")).toBeNull();
    await user.click(screen.getByTestId("right-dock-rail-files"));
    const reopened = await screen.findByTestId("execution-inspector-drawer");
    await within(reopened).findByTestId("drawer-worker-card-job-current-active");
    expect(
      within(reopened).queryAllByTestId(/^drawer-worker-card-/),
    ).toHaveLength(1);
  });

  it("places the active Worker strictly on top and expands Worker output in-place via 查看 Worker 详情 instead of a bottom detached panel", async () => {
    const t0 = 1_765_600_000_000;
    const histJobs = Array.from({ length: 4 }, (_, idx) =>
      makeJob({
        id: `job-old-${idx + 1}`,
        dispatchMessageId: "cap-old",
        taskTitle: `历史旧批次任务 #${idx + 1}`,
        status: "done",
        createdAt: t0 + idx * 1000,
      }),
    );

    // Intentionally give done job NEWER createdAt than queued, and queued NEWER than running!
    const jobDone = makeJob({
      id: "job-done",
      dispatchMessageId: "cap-curr",
      roleLabel: "美术",
      taskTitle: "当前任务：图标配色收尾",
      status: "done",
      createdAt: t0 + 30_000,
      finishedAt: t0 + 35_000,
    });
    const jobQueued = makeJob({
      id: "job-queued",
      dispatchMessageId: "cap-curr",
      roleLabel: "QA",
      taskTitle: "当前任务：实机验收排队",
      status: "queued",
      createdAt: t0 + 25_000,
      finishedAt: null,
    });
    const jobRunning = makeJob({
      id: "job-running",
      dispatchMessageId: "cap-curr",
      roleLabel: "前端",
      taskTitle: "当前任务：重构右侧检查栏",
      status: "running",
      createdAt: t0 + 20_000,
      finishedAt: null,
      liveActivity: {
        phase: "responding",
        currentToolTitle: null,
        lastEventAt: t0 + 40_000,
        phaseStartedAt: t0 + 38_000,
        toolCallCount: 4,
        consecutiveFailureStreak: 0,
      },
    });

    const { logsCalls } = installScenarioMock({
      jobs: [...histJobs, jobDone, jobQueued, jobRunning],
      logsByJob: {
        "job-running": {
          entries: [
            makeStreamEntry(
              "job-running",
              "asg-run-1",
              1,
              "正在将 Worker 输出改为条目内就地展开。",
            ),
          ],
        },
        "job-done": {
          entries: [
            makeStreamEntry(
              "job-done",
              "asg-done-1",
              1,
              "图标配色收尾已完成并通过对比度检查。",
            ),
          ],
        },
      },
    });

    const user = userEvent.setup();
    render(<App />);

    await user.click(await screen.findByTestId("right-dock-rail-files"));
    const drawer = await screen.findByTestId("execution-inspector-drawer");

    // 1. Only the 3 current-task Workers appear, strictly ordered: running -> queued -> done
    const cards = await within(drawer).findAllByTestId(/^drawer-worker-card-/);
    expect(cards.map((el) => el.getAttribute("data-testid"))).toEqual([
      "drawer-worker-card-job-running",
      "drawer-worker-card-job-queued",
      "drawer-worker-card-job-done",
    ]);
    expect(cards[0]).toHaveTextContent("当前活动");
    expect(cards[0]).toHaveAttribute("data-worker-active", "true");

    // 2. NO standalone detached WorkerLiveChatPanel stacked at the bottom initially
    expect(within(drawer).queryByTestId("worker-live-chat-panel")).toBeNull();

    // 3. Every card has a "查看 Worker 详情" button (collapsed initially)
    const runToggle = within(cards[0]!).getByTestId(
      "drawer-worker-detail-toggle-job-running",
    );
    expect(runToggle).toHaveTextContent("查看 Worker 详情");
    expect(runToggle).toHaveAttribute("aria-expanded", "false");

    // 4. Expanding job-running renders WorkerLiveChatPanel INSIDE job-running's card
    await user.click(runToggle);
    expect(runToggle).toHaveTextContent("收起 Worker 详情");
    expect(runToggle).toHaveAttribute("aria-expanded", "true");

    const runDetail = await within(cards[0]!).findByTestId(
      "drawer-worker-detail-job-running",
    );
    expect(cards[0]!.contains(runDetail)).toBe(true);
    expect(
      await within(runDetail).findByText(
        /正在将 Worker 输出改为条目内就地展开。/,
      ),
    ).toBeInTheDocument();
    expect(within(runDetail).getByTestId("worker-live-chat-panel")).toBeInTheDocument();
    expect(within(runDetail).getByTestId("worker-chat-stream")).toBeInTheDocument();
    expect(within(runDetail).queryByTestId("drawer-raw-logs-toggle")).toBeNull();
    expect(within(runDetail).getByTestId("worker-chat-open-canvas")).toBeInTheDocument();
    expect(logsCalls.some((c) => c.jobId === "job-running")).toBe(true);

    // Only 1 WorkerLiveChatPanel is mounted in the entire drawer (inline inside card 0)
    expect(within(drawer).getAllByTestId("worker-live-chat-panel")).toHaveLength(
      1,
    );

    // 5. Expanding job-done collapses job-running and renders job-done's output inside cards[2] without leaking job-running text
    const doneToggle = within(cards[2]!).getByTestId(
      "drawer-worker-detail-toggle-job-done",
    );
    await user.click(doneToggle);
    expect(
      within(cards[0]!).queryByTestId("drawer-worker-detail-job-running"),
    ).toBeNull();
    const doneDetail = await within(cards[2]!).findByTestId(
      "drawer-worker-detail-job-done",
    );
    expect(cards[2]!.contains(doneDetail)).toBe(true);
    expect(
      await within(doneDetail).findByText(
        /图标配色收尾已完成并通过对比度检查。/,
      ),
    ).toBeInTheDocument();
    expect(doneDetail).not.toHaveTextContent("正在将 Worker 输出改为条目内就地展开。");

    // 6. Clicking job-done toggle again collapses it cleanly
    await user.click(doneToggle);
    expect(within(drawer).queryByTestId("worker-live-chat-panel")).toBeNull();
  });

  it("orders active session on top and expands session output inline when a focused task has multiple Worker sessions", async () => {
    const t0 = 1_765_600_000_000;
    const s1OldDone = makeSession({
      assignmentId: "asg-old-1",
      ticketId: "job-multi-sess",
      attemptNo: 1,
      role: "worker",
      roleLabel: "前端",
      status: "completed",
      isActive: false,
      startedAt: t0 + 1000,
      endedAt: t0 + 5000,
    });
    const s2ActiveRunning = makeSession({
      assignmentId: "asg-live-2",
      ticketId: "job-multi-sess",
      attemptNo: 2,
      role: "worker",
      roleLabel: "前端",
      status: "running",
      isActive: true,
      canSendMessage: true,
      startedAt: t0 + 6000,
      endedAt: null,
      liveActivity: {
        phase: "tool_running",
        currentToolTitle: "vitest",
        lastEventAt: t0 + 8000,
        phaseStartedAt: t0 + 7000,
        toolCallCount: 2,
        consecutiveFailureStreak: 0,
      },
    });

    const multiJob = makeJob({
      id: "job-multi-sess",
      dispatchMessageId: "cap-curr",
      roleLabel: "前端",
      taskTitle: "多实例任务焦点验证",
      status: "running",
      attemptNo: 2,
      finishedAt: null,
      workerSessions: [s1OldDone, s2ActiveRunning], // Intentionally inactive first
    });

    installScenarioMock({
      jobs: [multiJob],
      logsByJob: {
        "job-multi-sess": {
          workers: [s1OldDone, s2ActiveRunning],
          entries: [
            makeStreamEntry(
              "job-multi-sess",
              "asg-live-2",
              2,
              "第 2 轮活跃实例实时输出内容。",
            ),
          ],
          entriesByAssignment: {
            "asg-live-2": [
              makeStreamEntry(
                "job-multi-sess",
                "asg-live-2",
                2,
                "第 2 轮活跃实例实时输出内容。",
              ),
            ],
            "asg-old-1": [
              makeStreamEntry(
                "job-multi-sess",
                "asg-old-1",
                1,
                "第 1 轮历史实例输出内容。",
              ),
            ],
          },
        },
      },
    });

    const user = userEvent.setup();
    render(<App />);

    // Open single-task focus on job-multi-sess via trailing status card worker chip (opens report tab first, then switch to workers tab)
    expect(screen.queryByTestId("progress-capsule-cap-curr")).toBeNull();
    await user.click(
      await screen.findByTestId("turn-status-worker-chip-job-multi-sess"),
    );
    const drawer = await screen.findByTestId("execution-inspector-drawer");
    expect(drawer).toHaveAttribute("data-inspector-scope", "task");
    await within(drawer).findByTestId("drawer-task-report-view");
    await user.click(within(drawer).getByTestId("task-header-open-worker-job-multi-sess"));

    const focusedView = await within(drawer).findByTestId(
      "drawer-focused-worker-view",
    );
    const sessionCards = await within(focusedView).findAllByTestId(
      /^drawer-session-card-/,
    );
    expect(sessionCards.map((el) => el.getAttribute("data-testid"))).toEqual([
      "drawer-session-card-asg-live-2",
      "drawer-session-card-asg-old-1",
    ]);

    // Active session card is expanded in-place by default
    const activeDetail = await within(sessionCards[0]!).findByTestId(
      "drawer-session-detail-asg-live-2",
    );
    expect(sessionCards[0]!.contains(activeDetail)).toBe(true);
    expect(
      await within(activeDetail).findByText(/第 2 轮活跃实例实时输出内容。/),
    ).toBeInTheDocument();

    // Clicking historical session toggle expands its output inline inside its own card
    await user.click(
      within(sessionCards[1]!).getByTestId("task-worker-session-asg-old-1"),
    );
    const oldDetail = await within(sessionCards[1]!).findByTestId(
      "drawer-session-detail-asg-old-1",
    );
    expect(sessionCards[1]!.contains(oldDetail)).toBe(true);
    expect(
      await within(oldDetail).findByText(/第 1 轮历史实例输出内容。/),
    ).toBeInTheDocument();
  });

  it("scopes Report tab to current task only and preserves clickable file diff inspection", async () => {
    const t0 = 1_765_600_000_000;
    const oldHistJob = makeJob({
      id: "job-hist-report",
      dispatchMessageId: "cap-old",
      taskTitle: "历史旧报告任务",
      status: "done",
      createdAt: t0,
    });
    const currJob = makeJob({
      id: "job-curr-report",
      dispatchMessageId: "cap-curr",
      roleLabel: "前端",
      taskTitle: "当前任务报告与 Diff",
      status: "done",
      createdAt: t0 + 10_000,
    });

    installScenarioMock({
      jobs: [oldHistJob, currJob],
    });
    const user = userEvent.setup();
    render(<App />);

    await user.click(await screen.findByTestId("right-dock-rail-files"));
    const drawer = await screen.findByTestId("execution-inspector-drawer");

    // Open current task Report pane -> NO historical job pills, shows current task report directly
    const currCard = await within(drawer).findByTestId(
      "drawer-worker-card-job-curr-report",
    );
    await user.click(within(currCard).getByRole("button", { name: "报告" }));
    const reportPane = await within(drawer).findByTestId(
      "right-dock-task-report-pane",
    );
    expect(within(reportPane).queryByTestId("report-job-pill-job-hist-report")).toBeNull();
    expect(reportPane).not.toHaveTextContent("历史旧报告任务");
    expect(reportPane).toHaveTextContent("当前任务报告与 Diff");

    // Changed file list starts collapsed; expanding it lets click open TaskReportFileDiffPanel cleanly
    const filesSection = await within(drawer).findByTestId(
      "drawer-report-changed-files-section",
    );
    const filesToggle = within(filesSection).getByTestId(
      "report-changed-files-toggle",
    );
    expect(filesToggle).toHaveAttribute("aria-expanded", "false");
    await user.click(filesToggle);
    const fileItem = within(filesSection).getByTestId("report-changed-file-item");
    await user.click(fileItem);

    const diffPanel = await within(drawer).findByTestId(
      "task-report-file-diff-panel",
    );
    expect(diffPanel).toHaveTextContent(
      "apps/web/src/components/ExecutionInspectorDrawer.tsx",
    );
    expect(diffPanel).toHaveTextContent("newInspectorCode();");
  });
});

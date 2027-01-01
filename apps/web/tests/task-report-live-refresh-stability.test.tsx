import {
  act,
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  ExplorePlan,
  Project,
  TaskReportDiffFilesResponse,
  TaskReportFileDiffResponse,
  User,
} from "@gamestudio/protocol";
import { App } from "../src/App";
import { ProjectTaskReportsView } from "../src/components/ProjectTaskReportsView";
import { ProjectWorkerLiveSessionView } from "../src/components/ProjectWorkerLiveSessionView";
import { TaskReportFileDiffPanel } from "../src/components/TaskReportFileDiffPanel";
import {
  api,
  type DispatchMessage,
  type ProjectDispatchState,
  type ProjectDispatchThread,
  type ProjectTaskReportsResponse,
  type TaskReportRecord,
  type WorkerJob,
  type WorkerLogEntry,
  type WorkerStreamEntry,
} from "../src/lib/api";
import { useEffect } from "react";
import { StudioProvider, useStudio } from "../src/lib/store";
import { resetInvalidationBus } from "../src/lib/query/invalidation-bus";
import {
  createCoalescedRefresher,
  isSameJsonSnapshot,
  preserveIfUnchanged,
} from "../src/lib/stable-refresh";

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

  emitServerEvent(payload: unknown): void {
    this.onmessage?.(
      new MessageEvent("message", { data: JSON.stringify(payload) }),
    );
  }
}

function createDeferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function makeProject(id = "proj-live"): Project {
  const now = 1_766_000_000_000;
  return {
    id,
    slug: "live-stability",
    name: "LiveStabilityDemo",
    description: "进行中任务报告刷新稳定性测试",
    engineType: "web",
    priority: 100,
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
    createdAt: 1_766_000_000_000,
  };
}

function makeThread(projectId: string): ProjectDispatchThread {
  const now = 1_766_000_000_000;
  return {
    projectId,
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
    activeGoal: "修复进行中任务报告闪烁",
    latestDigest: "",
    lastError: null,
    createdAt: now,
    updatedAt: now,
  };
}

function makeRunningJob(projectId: string, taskId = "job-live-1"): WorkerJob {
  const t0 = 1_766_000_000_000;
  return {
    id: taskId,
    projectId,
    dispatchMessageId: "cap-live-1",
    orcaDispatchId: null,
    roleLabel: "前端",
    taskTitle: "进行中任务：实时状态栏重构",
    agentId: "antigravity",
    modelId: "gemini-4-neon",
    effectiveModelLabel: "Gemini 4 Neon",
    modelTier: "t2",
    worktreeMode: "isolated_worktree",
    skillIds: [],
    specMd: "# 任务书\n修复进行中任务报告持续刷新闪烁问题。",
    dependsOnJobIds: [],
    attemptNo: 1,
    maxAutoHealRounds: 2,
    status: "running",
    lastError: null,
    resultSummary: "正在推进第一阶段重构。",
    previewUrl: null,
    deliverables: [],
    liveActivity: {
      phase: "tool_running",
      currentToolTitle: "正在运行单元测试",
      lastEventAt: t0 + 15_000,
      phaseStartedAt: t0 + 12_000,
      toolCallCount: 4,
      consecutiveFailureStreak: 0,
    },
    createdAt: t0,
    startedAt: t0 + 1000,
    finishedAt: null,
    updatedAt: t0 + 15_000,
  };
}

function makeLiveReport(
  projectId: string,
  taskId: string,
  overrides?: Partial<TaskReportRecord>,
): TaskReportRecord {
  const t0 = 1_766_000_000_000;
  return {
    taskId,
    projectId,
    title: "进行中任务：实时状态栏重构",
    roleLabel: "前端",
    status: "running",
    source: "structured",
    agentId: "antigravity",
    modelId: "gemini-4-neon",
    modelTier: "t2",
    attemptNo: 1,
    branchName: "gs/ticket/live-stability",
    mergeCommitSha: null,
    durationMs: null,
    executiveSummary: "第 1 阶段进度：已定位刷新闪烁根因，准备合入修复。",
    decisions: [
      {
        title: "保持旧快照直至新数据到达",
        decision: "后台刷新时禁止清空既有报告内容与重切 loading 状态",
        rationale: "消除右侧栏与独立报告页反复塌陷重建",
        alternatives: ["刷新前先置 null"],
        owner: "worker",
      },
    ],
    technicalChoices: [
      {
        topic: "并发刷新治理",
        chosen: "合并尾随请求 + 内容相等保引用",
        alternatives: ["每次 dispatch.updated 直接触发无节流请求"],
        rationale: "避免请求饥饿与整树闪烁",
      },
    ],
    architecture: {
      overview: "稳定刷新控制器隔离瞬时态切换",
      modules: [
        {
          name: "ExecutionInspectorDrawer",
          paths: ["apps/web/src/components/ExecutionInspectorDrawer.tsx"],
          responsibility: "右侧检查栏增量保活刷新",
        },
      ],
      dataFlow: "WS dispatch.updated -> CoalescedRefresher -> preserveIfUnchanged",
      boundaries: ["跨任务切换仍须重置旧数据"],
    },
    implementation: {
      approach: "分模块实施静默增量刷新。",
      steps: ["定位闪烁点", "编写红灯测试", "实施增量更新"],
      changedFiles: [
        "apps/web/src/components/ExecutionInspectorDrawer.tsx",
        "apps/web/src/components/ProjectTaskReportsView.tsx",
      ],
    },
    outcome: {
      achieved: "进行中报告不闪烁且内容实时更新",
      metrics: ["0 DOM 卸载"],
      verification: "Vitest + Chromium 实机验证",
      risksOrFollowups: [],
    },
    gateReport: null,
    processArtifacts: [
      {
        path: "docs/live-notes.md",
        name: "live-notes.md",
        title: "实时调试笔记",
        category: "tech",
        kind: "markdown",
      },
    ],
    wikiDocsUpdated: [],
    completeness: { score: 5, total: 5, missingSections: [] },
    reportMdPath: `.gamestudio/task-reports/${taskId}.md`,
    markdownContent: "# 进行中任务报告\n",
    createdAt: t0,
    updatedAt: t0 + 15_000,
    finishedAt: null,
    ...overrides,
  };
}

function makeDiffManifest(
  projectId: string,
  taskId: string,
  overrides?: Partial<TaskReportDiffFilesResponse>,
): TaskReportDiffFilesResponse {
  return {
    taskId,
    projectId,
    sourceKind: "worktree",
    baseRef: "11111111",
    headRef: "WORKTREE",
    branchName: "gs/ticket/live-stability",
    mergeCommitSha: null,
    unavailableReason: null,
    totals: { files: 2, additions: 12, deletions: 3 },
    files: [
      {
        path: "apps/web/src/components/ExecutionInspectorDrawer.tsx",
        oldPath: null,
        status: "modified",
        additions: 8,
        deletions: 2,
        isBinary: false,
        isImage: false,
        similarity: null,
        inReport: true,
        inGit: true,
      },
      {
        path: "apps/web/src/components/ProjectTaskReportsView.tsx",
        oldPath: null,
        status: "modified",
        additions: 4,
        deletions: 1,
        isBinary: false,
        isImage: false,
        similarity: null,
        inReport: true,
        inGit: true,
      },
    ],
    ...overrides,
  };
}

function makeExplorePlan(projectId: string, id = "plan-active-1"): ExplorePlan {
  const now = 1_766_000_000_000;
  return {
    id,
    projectId,
    status: "ready",
    lane: "L3_tech_explore",
    title: "进行中探索方案：统一状态刷新控制器",
    summary: "梳理实时状态刷新与防抖边界。",
    proposalMd: "",
    openQuestions: [],
    revision: 1,
    revisions: [],
    revising: false,
    latestExplorerNote: "",
    goals: ["消除进行中报告刷新闪烁"],
    nonGoals: ["不改动图标旋转样式"],
    lockedDecisions: ["沿用 --gs-* 主题变量"],
    defaultAssumptions: ["桌面端 1360x860"],
    visualAnchorRefs: [],
    previewHtmlPath: null,
    acceptanceCriteria: ["npm test 全绿"],
    tasks: [
      {
        key: "t1",
        title: "重构右侧检查栏报告刷新",
        goal: "保持现有节点不卸载",
        roleLabel: "前端",
        taskType: "frontend_ui",
        executionGranularity: "ticket",
        targetFiles: ["apps/web/src/components/ExecutionInspectorDrawer.tsx"],
        dependsOnKeys: [],
        acceptanceCriteria: ["0 闪烁"],
        selected: true,
      },
    ],
    writeScopeWarnings: [],
    expandedTicketIds: [],
    createdAt: now,
    updatedAt: now + 5000,
  };
}

describe("Task Report & Live Progress Refresh Stability (TDD)", () => {
  const origInnerWidth = window.innerWidth;
  const origMatchMedia = window.matchMedia;

  beforeEach(() => {
    resetInvalidationBus();
    MockWebSocket.instances = [];
    window.localStorage.clear();
    window.localStorage.setItem("gamestudio_v3_startup", "last_location");
    window.localStorage.setItem("gamestudio_selected_project_id", "proj-live");
    window.localStorage.setItem("gamestudio_active_tab", "chat");
    window.localStorage.setItem("gamestudio_project_view", "chat");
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
    cleanup();
    resetInvalidationBus();
    vi.useRealTimers();
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: origInnerWidth,
    });
    window.matchMedia = origMatchMedia;
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("1. ExecutionInspectorDrawer 进行中任务报告在高频 dispatch.updated 下不清空卸挂、保留展开态与交付文档缓存，并及时更新新进度且容错降级", async () => {
    const project = makeProject("proj-live-drawer");
    const user = makeUser();
    let currentJob = makeRunningJob(project.id, "job-live-1");
    let currentReport = makeLiveReport(project.id, "job-live-1");
    let currentManifest = makeDiffManifest(project.id, "job-live-1");
    const messages: DispatchMessage[] = [
      {
        id: "m-cap-live",
        projectId: project.id,
        role: "dispatcher",
        kind: "progress_capsule",
        contentMd: "正在推进实时状态栏重构",
        payload: {
          jobs: [
            {
              id: currentJob.id,
              taskTitle: currentJob.taskTitle,
              roleLabel: currentJob.roleLabel,
              status: "running",
              agentId: currentJob.agentId,
              effectiveModelLabel: currentJob.effectiveModelLabel,
            },
          ],
        },
        status: "sent",
        decisionChoice: null,
        createdAt: 1_766_000_002_000,
        resolvedAt: null,
      },
      {
        id: "m-card-live",
        projectId: project.id,
        role: "dispatcher",
        kind: "outcome_card",
        contentMd: "实时进度追踪中，可点击查看报告。",
        payload: {
          ticketId: currentJob.id,
          capsuleMessageId: "m-cap-live",
        },
        status: "sent",
        decisionChoice: null,
        createdAt: 1_766_000_003_000,
        resolvedAt: null,
      },
    ];

    let reportDeferred: ReturnType<typeof createDeferred<() => Response>> | null = null;
    let diffDeferred: ReturnType<typeof createDeferred<() => Response>> | null = null;
    let knowledgeFileFetchCount = 0;

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const rawUrl = typeof input === "string" ? input : input.toString();
      const url = new URL(rawUrl, "http://localhost");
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
              activeWorkersCount: currentJob.status === "running" ? 1 : 0,
              totalJobsCount: 1,
              doneJobsCount: currentJob.status === "done" ? 1 : 0,
              pendingDecisionCount: 0,
              activeGoal: "修复进行中任务报告闪烁",
              latestDigest: "",
              repoPath: "/Volumes/FData/GameStudio",
              orcaEnvironment: "local",
              dispatcherAgent: "opencode2",
              dispatcherModel: "",
              updatedAt: currentJob.updatedAt,
            },
          ],
          pendingDecisions: [],
          pendingEvolutionCount: 0,
          pendingEvolutions: [],
        });
      }
      if (url.pathname === `/api/projects/${project.id}/dispatch`) {
        const state: ProjectDispatchState = {
          thread: makeThread(project.id),
          messages,
          jobs: [currentJob],
          skills: [],
        };
        return jsonResponse(state);
      }
      if (
        url.pathname ===
        `/api/projects/${project.id}/task-reports/${currentJob.id}/diff-files`
      ) {
        if (diffDeferred) {
          return diffDeferred.promise.then((makeRes) => makeRes());
        }
        return jsonResponse(currentManifest);
      }
      if (
        url.pathname ===
        `/api/projects/${project.id}/task-reports/${currentJob.id}`
      ) {
        if (reportDeferred) {
          return reportDeferred.promise.then((makeRes) => makeRes());
        }
        return jsonResponse({ report: currentReport });
      }
      if (url.pathname.includes("/knowledge/file")) {
        knowledgeFileFetchCount += 1;
        return jsonResponse({
          item: {
            path: "docs/live-notes.md",
            name: "live-notes.md",
            kind: "markdown",
          },
          content: "实时笔记正文：第一版已确认无泄露。",
        });
      }
      if (url.pathname.endsWith("/report-annotations")) {
        return jsonResponse({ annotations: [], conversions: [] });
      }
      if (url.pathname.endsWith("/harness/state")) {
        return jsonResponse({ activePlan: null, plans: [] });
      }
      if (url.pathname.endsWith("/scheduling/tickets")) {
        return jsonResponse({ tickets: [], mergeQueue: [] });
      }
      if (url.pathname.endsWith("/knowledge")) {
        return jsonResponse({ items: [], ledgers: [] });
      }
      if (url.pathname.endsWith("/dag")) {
        return jsonResponse({ tasks: [], dependencies: [] });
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
            updatedAt: Date.now(),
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
      });
    });

    const userEvt = userEvent.setup();
    window.localStorage.setItem("gamestudio_selected_project_id", project.id);
    render(<App />);

    const openBtn = await screen.findByTestId("outcome-open-report-m-card-live");
    await userEvt.click(openBtn);

    const drawer = await screen.findByTestId("execution-inspector-drawer");
    const reportView = await within(drawer).findByTestId("drawer-task-report-view");
    await within(reportView).findByText(/第 1 阶段进度：已定位刷新闪烁根因/);
    await within(reportView).findByText(/实时笔记正文：第一版已确认无泄露/);

    const changedToggle = within(reportView).getByTestId(
      "report-changed-files-toggle",
    );
    expect(changedToggle).toHaveAttribute("data-open", "true");

    const dimsEl = within(reportView).getByTestId(
      "drawer-structured-report-dimensions",
    );
    const badgeEl = within(reportView).getByTestId("drawer-report-type-badge");
    const changedSectionEl = within(reportView).getByTestId(
      "drawer-report-changed-files-section",
    );
    const initialKnowledgeFetches = knowledgeFileFetchCount;
    expect(initialKnowledgeFetches).toBe(1);

    // 挂起后续报告与 diff 清单刷新请求，模拟网络耗时期间的连续 dispatch.updated
    reportDeferred = createDeferred<() => Response>();
    diffDeferred = createDeferred<() => Response>();

    await waitFor(() => {
      expect(MockWebSocket.instances.length).toBeGreaterThan(0);
    });
    const ws = MockWebSocket.instances[MockWebSocket.instances.length - 1]!;

    await act(async () => {
      ws.emitServerEvent({
        type: "dispatch.updated",
        projectId: project.id,
        ts: Date.now(),
      });
      ws.emitServerEvent({
        type: "dispatch.updated",
        projectId: project.id,
        ts: Date.now() + 50,
      });
    });

    // 请求尚未 resolve 期间：节点不得卸挂，展开态不得丢失，正文不得塌陷
    expect(
      within(reportView).getByTestId("drawer-structured-report-dimensions"),
    ).toBe(dimsEl);
    expect(within(reportView).getByTestId("drawer-report-type-badge")).toBe(
      badgeEl,
    );
    expect(
      within(reportView).getByTestId("drawer-report-changed-files-section"),
    ).toBe(changedSectionEl);
    expect(
      within(reportView).getByTestId("report-changed-files-toggle"),
    ).toHaveAttribute("data-open", "true");
    expect(
      within(reportView).getByText(/实时笔记正文：第一版已确认无泄露/),
    ).toBeInTheDocument();

    // 返回第 2 阶段最新报告内容
    currentJob = {
      ...currentJob,
      status: "done",
      updatedAt: currentJob.updatedAt + 10_000,
      finishedAt: currentJob.updatedAt + 10_000,
    };
    currentReport = makeLiveReport(project.id, "job-live-1", {
      status: "done",
      executiveSummary: "第 2 阶段进度：已完成静默增量更新并通过回归。",
      decisions: [
        ...currentReport.decisions,
        {
          title: "新增第二条进展决策",
          decision: "仅在内容快照变更时提交状态更新",
          rationale: "防止引用抖动",
          alternatives: [],
          owner: "worker",
        },
      ],
      updatedAt: currentReport.updatedAt + 10_000,
      finishedAt: currentReport.updatedAt + 10_000,
    });

    const resolvedReport = reportDeferred;
    const resolvedDiff = diffDeferred;
    reportDeferred = null;
    diffDeferred = null;

    await act(async () => {
      resolvedReport.resolve(() => jsonResponse({ report: currentReport }));
      resolvedDiff.resolve(() => jsonResponse(currentManifest));
    });

    await waitFor(() => {
      expect(
        within(reportView).getByText(
          /第 2 阶段进度：已完成静默增量更新并通过回归/,
        ),
      ).toBeInTheDocument();
    });
    expect(within(reportView).getByText("新增第二条进展决策")).toBeInTheDocument();
    expect(
      within(reportView).getByTestId("drawer-structured-report-dimensions"),
    ).toBe(dimsEl);
    expect(knowledgeFileFetchCount).toBe(initialKnowledgeFetches);

    // 再次模拟偶发 HTTP 500 抖动：已有内容必须稳妥保留，不得被清空
    reportDeferred = createDeferred<() => Response>();
    await act(async () => {
      ws.emitServerEvent({
        type: "dispatch.updated",
        projectId: project.id,
        ts: Date.now() + 2000,
      });
    });
    const failedDeferred = reportDeferred;
    reportDeferred = null;
    await act(async () => {
      failedDeferred.resolve(() => jsonResponse({ error: "temporary error" }, 500));
    });
    await waitFor(() => {
      expect(
        within(reportView).getByText(
          /第 2 阶段进度：已完成静默增量更新并通过回归/,
        ),
      ).toBeInTheDocument();
    });
    expect(
      within(reportView).getByTestId("drawer-structured-report-dimensions"),
    ).toBe(dimsEl);
  });

  it("2. ExecutionInspectorDrawer 探索方案与任务报告切换在 dispatch.updated 下不闪烁且不强行切回探索方案", async () => {
    const project = makeProject("proj-live-explore");
    const user = makeUser();
    const job = makeRunningJob(project.id, "job-live-plan");
    const report = makeLiveReport(project.id, "job-live-plan");
    const plan = makeExplorePlan(project.id, "plan-active-1");

    let harnessDeferred: ReturnType<typeof createDeferred<() => Response>> | null =
      null;

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const rawUrl = typeof input === "string" ? input : input.toString();
      const url = new URL(rawUrl, "http://localhost");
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
              totalJobsCount: 1,
              doneJobsCount: 0,
              pendingDecisionCount: 0,
              activeGoal: "探索方案切报告稳定性",
              latestDigest: "",
              repoPath: "/Volumes/FData/GameStudio",
              orcaEnvironment: "local",
              dispatcherAgent: "opencode2",
              dispatcherModel: "",
              updatedAt: job.updatedAt,
            },
          ],
          pendingDecisions: [],
          pendingEvolutionCount: 0,
          pendingEvolutions: [],
        });
      }
      if (url.pathname === `/api/projects/${project.id}/dispatch`) {
        return jsonResponse({
          thread: makeThread(project.id),
          messages: [],
          jobs: [job],
          skills: [],
        } satisfies ProjectDispatchState);
      }
      if (url.pathname === `/api/projects/${project.id}/harness/state`) {
        if (harnessDeferred) {
          return harnessDeferred.promise.then((makeRes) => makeRes());
        }
        return jsonResponse({ activePlan: plan, plans: [plan] });
      }
      if (
        url.pathname === `/api/projects/${project.id}/task-reports/${job.id}`
      ) {
        return jsonResponse({ report });
      }
      if (
        url.pathname ===
        `/api/projects/${project.id}/task-reports/${job.id}/diff-files`
      ) {
        return jsonResponse(makeDiffManifest(project.id, job.id));
      }
      if (url.pathname.endsWith("/report-annotations")) {
        return jsonResponse({ annotations: [], conversions: [] });
      }
      if (url.pathname.endsWith("/scheduling/tickets")) {
        return jsonResponse({ tickets: [], mergeQueue: [] });
      }
      if (url.pathname.endsWith("/knowledge")) {
        return jsonResponse({ items: [], ledgers: [] });
      }
      if (url.pathname.endsWith("/dag")) {
        return jsonResponse({ tasks: [], dependencies: [] });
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
            updatedAt: Date.now(),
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
      });
    });

    const userEvt = userEvent.setup();
    window.localStorage.setItem("gamestudio_selected_project_id", project.id);
    render(<App />);

    const openPlanBtn = await screen.findByTestId("open-active-explore-plan-btn");
    await userEvt.click(openPlanBtn);

    const drawer = await screen.findByTestId("execution-inspector-drawer");
    const planPanel = await within(drawer).findByTestId("explore-plan-panel");
    expect(planPanel).toBeInTheDocument();

    await waitFor(() => {
      expect(MockWebSocket.instances.length).toBeGreaterThan(0);
    });
    const ws = MockWebSocket.instances[MockWebSocket.instances.length - 1]!;

    // 1. harness/state 请求 pending 时探索方案不能闪失
    harnessDeferred = createDeferred<() => Response>();
    await act(async () => {
      ws.emitServerEvent({
        type: "dispatch.updated",
        projectId: project.id,
        ts: Date.now(),
      });
    });

    expect(within(drawer).getByTestId("explore-plan-panel")).toBe(planPanel);

    const resolveFirstHarness = harnessDeferred;
    harnessDeferred = null;
    await act(async () => {
      resolveFirstHarness.resolve(() =>
        jsonResponse({ activePlan: plan, plans: [plan] }),
      );
    });

    // 2. 用户主动点击「查看任务报告」切换到任务报告后，收到同一方案的更新不能强行切回探索方案
    const viewReportsBtn = within(planPanel).getByRole("button", {
      name: "查看任务报告",
    });
    await userEvt.click(viewReportsBtn);
    await within(drawer).findByTestId("drawer-task-report-view");
    expect(within(drawer).queryByTestId("explore-plan-panel")).toBeNull();

    await act(async () => {
      ws.emitServerEvent({
        type: "dispatch.updated",
        projectId: project.id,
        ts: Date.now() + 1000,
      });
    });

    // 稍作等待以允许请求返回并触发重渲染
    await act(async () => {
      await new Promise((r) => setTimeout(r, 60));
    });

    expect(
      within(drawer).getByTestId("drawer-task-report-view"),
    ).toBeInTheDocument();
    expect(within(drawer).queryByTestId("explore-plan-panel")).toBeNull();
  });

  it("3. TaskReportFileDiffPanel 同文件 refreshNonce 刷新不闪白屏且及时呈现新改动行，切换文件时正常进入加载态", async () => {
    const firstDiff: TaskReportFileDiffResponse = {
      taskId: "tkt-diff-live",
      projectId: "proj-diff-live",
      requestedPath: "src/a.ts",
      path: "src/a.ts",
      oldPath: null,
      status: "modified",
      sourceKind: "worktree",
      state: "ok",
      message: null,
      baseRef: "11111111",
      headRef: "WORKTREE",
      additions: 1,
      deletions: 0,
      similarity: null,
      isBinary: false,
      isImage: false,
      mimeType: null,
      oldSizeBytes: 100,
      newSizeBytes: 120,
      imagePreviewUrl: null,
      oldImagePreviewUrl: null,
      totalLines: 1,
      loadedStartLine: 0,
      loadedLineCount: 1,
      hasMoreLines: false,
      truncatedBySize: false,
      rawByteLength: 64,
      hunks: [
        {
          header: "@@ -1,1 +1,2 @@",
          oldStart: 1,
          oldCount: 1,
          newStart: 1,
          newCount: 2,
          lines: [
            {
              type: "add",
              oldLine: null,
              newLine: 1,
              content: "const phase = 'v1';",
            },
          ],
        },
      ],
    };
    const updatedDiff: TaskReportFileDiffResponse = {
      ...firstDiff,
      additions: 2,
      totalLines: 2,
      loadedLineCount: 2,
      hunks: [
        {
          header: "@@ -1,1 +1,3 @@",
          oldStart: 1,
          oldCount: 1,
          newStart: 1,
          newCount: 3,
          lines: [
            {
              type: "add",
              oldLine: null,
              newLine: 1,
              content: "const phase = 'v1';",
            },
            {
              type: "add",
              oldLine: null,
              newLine: 2,
              content: "const phaseNext = 'v2-updated';",
            },
          ],
        },
      ],
    };
    const secondFileDiff: TaskReportFileDiffResponse = {
      ...firstDiff,
      requestedPath: "src/b.ts",
      path: "src/b.ts",
      hunks: [
        {
          header: "@@ -1,1 +1,2 @@",
          oldStart: 1,
          oldCount: 1,
          newStart: 1,
          newCount: 2,
          lines: [
            {
              type: "add",
              oldLine: null,
              newLine: 1,
              content: "export const fileBReady = true;",
            },
          ],
        },
      ],
    };

    const files = [
      {
        path: "src/a.ts",
        oldPath: null,
        status: "modified" as const,
        additions: 1,
        deletions: 0,
        isBinary: false,
        isImage: false,
        similarity: null,
        inReport: true,
        inGit: true,
      },
      {
        path: "src/b.ts",
        oldPath: null,
        status: "added" as const,
        additions: 1,
        deletions: 0,
        isBinary: false,
        isImage: false,
        similarity: null,
        inReport: true,
        inGit: true,
      },
    ];

    let nextDeferred: ReturnType<
      typeof createDeferred<TaskReportFileDiffResponse>
    > | null = null;
    const diffSpy = vi
      .spyOn(api, "getTaskReportFileDiff")
      .mockImplementation(async (_pid, _tid, params) => {
        if (nextDeferred) {
          return nextDeferred.promise;
        }
        return params.path === "src/b.ts" ? secondFileDiff : firstDiff;
      });

    const { rerender } = render(
      <TaskReportFileDiffPanel
        projectId="proj-diff-live"
        taskId="tkt-diff-live"
        filePath="src/a.ts"
        files={files}
        refreshNonce={0}
        onSelectFile={vi.fn()}
        onBackToReport={vi.fn()}
      />,
    );

    expect(await screen.findByText("const phase = 'v1';")).toBeInTheDocument();

    // 同文件 refreshNonce 递增，请求挂起期间不得切回 loading 白屏
    nextDeferred = createDeferred<TaskReportFileDiffResponse>();
    rerender(
      <TaskReportFileDiffPanel
        projectId="proj-diff-live"
        taskId="tkt-diff-live"
        filePath="src/a.ts"
        files={files}
        refreshNonce={1}
        onSelectFile={vi.fn()}
        onBackToReport={vi.fn()}
      />,
    );

    expect(screen.queryByTestId("diff-state-loading")).toBeNull();
    expect(screen.getByText("const phase = 'v1';")).toBeInTheDocument();

    const resolveV2 = nextDeferred;
    nextDeferred = null;
    await act(async () => {
      resolveV2.resolve(updatedDiff);
    });

    expect(
      await screen.findByText("const phaseNext = 'v2-updated';"),
    ).toBeInTheDocument();

    // 切换不同文件时必须清理旧文件内容并展示加载态
    nextDeferred = createDeferred<TaskReportFileDiffResponse>();
    rerender(
      <TaskReportFileDiffPanel
        projectId="proj-diff-live"
        taskId="tkt-diff-live"
        filePath="src/b.ts"
        files={files}
        refreshNonce={1}
        onSelectFile={vi.fn()}
        onBackToReport={vi.fn()}
      />,
    );

    expect(screen.getByTestId("diff-state-loading")).toBeInTheDocument();
    expect(screen.queryByText("const phase = 'v1';")).toBeNull();

    const resolveB = nextDeferred;
    nextDeferred = null;
    await act(async () => {
      resolveB.resolve(secondFileDiff);
    });

    expect(
      await screen.findByText("export const fileBReady = true;"),
    ).toBeInTheDocument();
    expect(diffSpy).toHaveBeenCalledTimes(3);
  });

  it("4. ProjectTaskReportsView 与批注栏在高频 dispatchVersion 更新下不闪回加载态、保留 DOM 实例与展开态并及时同步新内容", async () => {
    const project = makeProject("proj-reports-live");
    const user = makeUser();
    let currentReport = makeLiveReport(project.id, "tkt-live-rpt");
    const manifest = makeDiffManifest(project.id, "tkt-live-rpt");

    let reportsDeferred: ReturnType<
      typeof createDeferred<ProjectTaskReportsResponse>
    > | null = null;
    let diffDeferred: ReturnType<
      typeof createDeferred<TaskReportDiffFilesResponse>
    > | null = null;
    let annotationsDeferred: ReturnType<
      typeof createDeferred<{ annotations: []; conversions: [] }>
    > | null = null;

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const rawUrl = typeof input === "string" ? input : input.toString();
      const url = new URL(rawUrl, "http://localhost");
      if (url.pathname === "/api/auth/me") {
        return jsonResponse({ user, producerMemberId: "member-producer" });
      }
      if (url.pathname === "/api/projects") {
        return jsonResponse({ projects: [project] });
      }
      if (url.pathname === "/api/dispatch/overview") {
        return jsonResponse({
          projects: [],
          pendingDecisions: [],
          pendingEvolutionCount: 0,
          pendingEvolutions: [],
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
      });
    });

    const buildResponse = (
      rep: TaskReportRecord,
    ): ProjectTaskReportsResponse => ({
      summary: {
        totalTasks: 1,
        completedTasks: rep.status === "done" ? 1 : 0,
        runningTasks: rep.status === "running" ? 1 : 0,
        attentionTasks: 0,
        structuredReportsCount: 1,
        synthesizedReportsCount: 0,
        coveragePercent: 100,
        totalDecisionsCount: rep.decisions.length,
        totalTechChoicesCount: rep.technicalChoices.length,
        totalProcessArtifactsCount: rep.processArtifacts.length,
        reportTypeCounts: {
          engineering_feature: 1,
          bugfix_investigation: 0,
          ui_ux_craft: 0,
          art_asset: 0,
          game_design: 0,
          research_evaluation: 0,
          qa_verification: 0,
          release_ops: 0,
        },
        recentDecisions: [],
        recentTechChoices: [],
        architectureHighlights: [],
        recentVisualDeliverables: [],
        recentDesignAndResearchHighlights: [],
        recentQaAndBugfixHighlights: [],
      },
      reports: [rep],
      unlinkedProcessArtifacts: [],
    });

    vi.spyOn(api, "listProjectTaskReports").mockImplementation(async () => {
      if (reportsDeferred) return reportsDeferred.promise;
      return buildResponse(currentReport);
    });
    vi.spyOn(api, "getTaskReportDiffFiles").mockImplementation(async () => {
      if (diffDeferred) return diffDeferred.promise;
      return manifest;
    });
    vi.spyOn(api, "listReportAnnotations").mockImplementation(async () => {
      if (annotationsDeferred) return annotationsDeferred.promise;
      return { annotations: [], conversions: [] };
    });
    vi.spyOn(api, "getProjectReportAnnotationCounts").mockResolvedValue({
      counts: [],
    });

    function SelectReportOnMount({ taskId }: { taskId: string }) {
      const { setSelectedTaskReportId } = useStudio();
      useEffect(() => {
        setSelectedTaskReportId(taskId);
      }, [setSelectedTaskReportId, taskId]);
      return null;
    }

    const userEvt = userEvent.setup();
    render(
      <StudioProvider>
        <SelectReportOnMount taskId={currentReport.taskId} />
        <ProjectTaskReportsView
          projectId={project.id}
          projectName={project.name}
        />
      </StudioProvider>,
    );

    const detailArticle = await screen.findByTestId("task-report-detail-view");
    expect(
      within(detailArticle).getByText(/第 1 阶段进度：已定位刷新闪烁根因/),
    ).toBeInTheDocument();

    // 改动文件列表默认展开（前 5 项） & 打开左侧批注栏（0 批注）
    const changedToggle = within(detailArticle).getByTestId(
      "report-changed-files-toggle",
    );
    expect(changedToggle).toHaveAttribute("data-open", "true");

    await userEvt.click(
      screen.getByTestId("task-report-annotations-toggle"),
    );
    const annSidebar = await screen.findByTestId(
      "task-report-annotations-sidebar",
    );
    expect(
      await within(annSidebar).findByText(/暂无划词批注。直接在正文划选文字/),
    ).toBeInTheDocument();

    await waitFor(() => {
      expect(MockWebSocket.instances.length).toBeGreaterThan(0);
    });
    const ws = MockWebSocket.instances[MockWebSocket.instances.length - 1]!;

    // 挂起全部后台刷新接口后触发多次 dispatch.updated
    reportsDeferred = createDeferred<ProjectTaskReportsResponse>();
    diffDeferred = createDeferred<TaskReportDiffFilesResponse>();
    annotationsDeferred = createDeferred<{
      annotations: [];
      conversions: [];
    }>();

    await act(async () => {
      ws.emitServerEvent({
        type: "dispatch.updated",
        projectId: project.id,
        ts: Date.now(),
      });
      ws.emitServerEvent({
        type: "dispatch.updated",
        projectId: project.id,
        ts: Date.now() + 80,
      });
    });

    // 断言 0 批注状态不闪回「正在加载批注记录…」，改动文件展开态与 DOM 实例不变，后台静默刷新不转圈
    expect(within(annSidebar).queryByText(/正在加载批注记录/)).toBeNull();
    expect(
      within(annSidebar).getByText(/暂无划词批注。直接在正文划选文字/),
    ).toBeInTheDocument();
    expect(screen.getByTestId("task-report-detail-view")).toBe(detailArticle);
    expect(
      within(detailArticle).getByTestId("report-changed-files-toggle"),
    ).toHaveAttribute("data-open", "true");
    expect(
      changedToggle.querySelector('[data-studio-icon="loader"]'),
    ).toBeNull();
    const refreshBtn = screen.queryByTestId("reports-header-refresh-btn");
    expect(
      refreshBtn?.querySelector(".gs-icon-spin") ?? null,
    ).toBeNull();

    // 释放更新后的报告，验证及时更新且 article 仍为同一实例
    currentReport = makeLiveReport(project.id, "tkt-live-rpt", {
      status: "done",
      executiveSummary: "第 2 阶段进度：独立任务报告视图零闪烁同步完成。",
      updatedAt: currentReport.updatedAt + 12_000,
      finishedAt: currentReport.updatedAt + 12_000,
    });
    const resReports = reportsDeferred;
    const resDiff = diffDeferred;
    const resAnn = annotationsDeferred;
    reportsDeferred = null;
    diffDeferred = null;
    annotationsDeferred = null;

    await act(async () => {
      resReports.resolve(buildResponse(currentReport));
      resDiff.resolve(manifest);
      resAnn.resolve({ annotations: [], conversions: [] });
    });

    await waitFor(() => {
      expect(
        within(detailArticle).getByText(
          /第 2 阶段进度：独立任务报告视图零闪烁同步完成/,
        ),
      ).toBeInTheDocument();
    });
    expect(screen.getByTestId("task-report-detail-view")).toBe(detailArticle);
  });

  it("5. ProjectWorkerLiveSessionView 进行中空流 3 秒后台轮询不闪回同步加载态，新条目到达时及时展现", async () => {
    vi.useFakeTimers({
      toFake: ["setInterval", "clearInterval", "setTimeout", "clearTimeout", "Date"],
    });

    const project = makeProject("proj-worker-live");
    const user = makeUser();
    const job = makeRunningJob(project.id, "job-stream-live");

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const rawUrl = typeof input === "string" ? input : input.toString();
      const url = new URL(rawUrl, "http://localhost");
      if (url.pathname === "/api/auth/me") {
        return jsonResponse({ user, producerMemberId: "member-producer" });
      }
      if (url.pathname === "/api/projects") {
        return jsonResponse({ projects: [project] });
      }
      if (url.pathname === "/api/dispatch/overview") {
        return jsonResponse({
          projects: [],
          pendingDecisions: [],
          pendingEvolutionCount: 0,
          pendingEvolutions: [],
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
      });
    });

    let logsDeferred: ReturnType<
      typeof createDeferred<{
        job: WorkerJob;
        workers: [];
        messages: WorkerLogEntry[];
        entries: WorkerStreamEntry[];
        liveActivity: WorkerJob["liveActivity"];
        canSendMessage: boolean;
        cannotSendReason: string | null;
      }>
    > | null = null;

    const getLogsSpy = vi
      .spyOn(api, "getDispatchWorkerLogs")
      .mockImplementation(async () => {
        if (logsDeferred) return logsDeferred.promise;
        return {
          job,
          workers: [],
          messages: [],
          entries: [],
          liveActivity: job.liveActivity ?? null,
          canSendMessage: true,
          cannotSendReason: null,
        };
      });

    render(
      <StudioProvider>
        <ProjectWorkerLiveSessionView
          projectId={project.id}
          projectName={project.name}
          jobId={job.id}
          jobs={[job]}
        />
      </StudioProvider>,
    );

    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });

    expect(getLogsSpy).toHaveBeenCalledTimes(1);
    expect(
      screen.getByText("Worker 已就绪，正在等待首条输出…"),
    ).toBeInTheDocument();

    // 挂起第 2 次 3s 后台轮询请求并推进定时器
    logsDeferred = createDeferred();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3100);
    });

    expect(getLogsSpy).toHaveBeenCalledTimes(2);
    // 后台轮询期间绝不能闪回「同步 Worker 实时会话流中…」
    expect(screen.queryByText(/同步 Worker 实时会话流中/)).toBeNull();
    expect(
      screen.getByText("Worker 已就绪，正在等待首条输出…"),
    ).toBeInTheDocument();

    // 返回新条目后及时渲染
    const resolveLogs = logsDeferred;
    logsDeferred = null;
    await act(async () => {
      resolveLogs.resolve({
        job,
        workers: [],
        messages: [],
        entries: [
          {
            id: "wse-live-1",
            ticketId: job.id,
            assignmentId: "asg-1",
            seq: 1,
            role: "assistant",
            kind: "assistant_message",
            subject: "progress",
            body: "已完成首轮分析并开始编写稳定刷新补丁。",
            deliveryStatus: null,
            streaming: false,
            createdAt: Date.now(),
            updatedAt: Date.now(),
          },
        ],
        liveActivity: job.liveActivity ?? null,
        canSendMessage: true,
        cannotSendReason: null,
      });
      await vi.advanceTimersByTimeAsync(50);
    });

    expect(
      screen.getByText(/已完成首轮分析并开始编写稳定刷新补丁/),
    ).toBeInTheDocument();
  });

  it("6. stable-refresh 工具函数支持结构相等保引用与单飞尾随合并刷新", async () => {
    const prevObj = { a: 1, nested: [{ k: "v" }] };
    const equalObj = { a: 1, nested: [{ k: "v" }] };
    const changedObj = { a: 2, nested: [{ k: "v" }] };

    expect(isSameJsonSnapshot(prevObj, equalObj)).toBe(true);
    expect(isSameJsonSnapshot(prevObj, changedObj)).toBe(false);
    expect(preserveIfUnchanged(prevObj, equalObj)).toBe(prevObj);
    expect(preserveIfUnchanged(prevObj, changedObj)).toBe(changedObj);

    vi.useFakeTimers({
      toFake: ["setTimeout", "clearTimeout", "Date"],
    });

    let calls = 0;
    let firstDeferred = createDeferred<void>();
    const refresher = createCoalescedRefresher(
      async () => {
        calls += 1;
        if (calls === 1) {
          await firstDeferred.promise;
        }
      },
      { minIntervalMs: 300 },
    );

    // 首次后台 trigger 立即直发
    refresher.trigger();
    expect(calls).toBe(1);

    // 请求在途期间多次 trigger 应合并为至多一次尾随刷新
    refresher.trigger();
    refresher.trigger();
    expect(calls).toBe(1);

    await act(async () => {
      firstDeferred.resolve();
    });

    // 在 300ms 冷却窗内不会立即补发，推进到 300ms 后补发合并后的那一次
    expect(calls).toBe(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(310);
    });
    expect(calls).toBe(2);

    // reset 清空冷却窗并允许立即执行，dispose 后屏蔽一切后续触发
    refresher.reset();
    refresher.trigger({ immediate: true });
    expect(calls).toBe(3);

    refresher.dispose();
    refresher.trigger();
    refresher.trigger({ immediate: true });
    expect(calls).toBe(3);
  });
});

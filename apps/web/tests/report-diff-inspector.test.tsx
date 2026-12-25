import fs from "node:fs";
import path from "node:path";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  Project,
  TaskReportDiffFilesResponse,
  TaskReportFileDiffResponse,
  User,
} from "@gamestudio/protocol";
import { App } from "../src/App";
import { TaskReportFileDiffPanel } from "../src/components/TaskReportFileDiffPanel";
import {
  api,
  type DispatchMessage,
  type ProjectDispatchState,
  type ProjectDispatchThread,
  type ProjectTaskReportsResponse,
  type TaskReportRecord,
  type WorkerJob,
} from "../src/lib/api";

const WEB_ROOT = path.resolve(__dirname, "..");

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
  const now = 1_765_500_000_000;
  return {
    id: "proj-diff",
    slug: "diff-demo",
    name: "DiffDemo",
    description: "Task report file diff inspector verification",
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
    createdAt: 1_765_500_000_000,
  };
}

function makeThread(projectId: string): ProjectDispatchThread {
  const now = 1_765_500_000_000;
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
    status: "idle",
    activeGoal: "支持任务报告点击查看代码 Diff",
    latestDigest: "",
    lastError: null,
    createdAt: now,
    updatedAt: now,
  };
}

function makeJob(projectId: string): WorkerJob {
  const t0 = 1_765_500_000_000;
  return {
    id: "job-diff-1",
    projectId,
    dispatchMessageId: "cap-diff-1",
    orcaDispatchId: null,
    roleLabel: "前端",
    taskTitle: "战斗 HUD 与音效模块升级",
    agentId: "codex",
    modelId: "gpt-5",
    effectiveModelLabel: "GPT-5",
    modelTier: "t2",
    worktreeMode: "isolated_worktree",
    skillIds: [],
    specMd: "# 战斗 HUD 升级",
    dependsOnJobIds: [],
    attemptNo: 1,
    maxAutoHealRounds: 2,
    status: "done",
    lastError: null,
    resultSummary: "已完成战斗 HUD 与音效模块改动。",
    previewUrl: null,
    deliverables: [],
    createdAt: t0,
    startedAt: t0 + 1000,
    finishedAt: t0 + 15_000,
    updatedAt: t0 + 15_000,
  };
}

function makeReport(projectId: string): TaskReportRecord {
  const t0 = 1_765_500_000_000;
  return {
    taskId: "job-diff-1",
    projectId,
    title: "战斗 HUD 与音效模块升级",
    roleLabel: "前端",
    status: "done",
    source: "structured",
    agentId: "codex",
    modelId: "gpt-5",
    modelTier: "t2",
    attemptNo: 1,
    branchName: "gs/ticket/diff-1",
    mergeCommitSha: "abcdef123456",
    durationMs: 14_000,
    executiveSummary: "重构 HUD 刷新逻辑并新增音效文件。",
    decisions: [
      {
        title: "采用事件驱动更新",
        decision: "仅在状态变化时更新 DOM",
        rationale: "避免 rAF 帧抖动",
        alternatives: [],
        owner: "worker",
      },
    ],
    technicalChoices: [
      {
        topic: "Diff 分页加载",
        chosen: "按 250 行分片按需拉取",
        alternatives: ["全量 DOM 渲染"],
        rationale: "保证大文件不卡顿",
      },
    ],
    architecture: {
      overview: "HUD 模块与 AudioBus 解耦",
      modules: [],
      dataFlow: "CombatCore -> EventBus -> HudOverlay",
      boundaries: [],
    },
    implementation: {
      approach: "分模块完成重构并补齐单元测试。",
      steps: ["改造 HudOverlay.tsx", "新增 audio-sfx.ts"],
      changedFiles: [
        "src/ui/HudOverlay.tsx",
        "src/audio/audio-sfx.ts",
      ],
    },
    outcome: {
      achieved: "帧时间下降且零控制台报错",
      metrics: ["0 errors"],
      verification: "Vitest + Chromium passed",
      risksOrFollowups: [],
    },
    gateReport: null,
    processArtifacts: [],
    wikiDocsUpdated: [],
    completeness: { score: 5, total: 5, missingSections: [] },
    reportMdPath: ".gamestudio/task-reports/job-diff-1.md",
    markdownContent: "# Report",
    createdAt: t0,
    updatedAt: t0 + 15_000,
    finishedAt: t0 + 15_000,
  };
}

function makeManifest(projectId: string, taskId: string): TaskReportDiffFilesResponse {
  return {
    taskId,
    projectId,
    sourceKind: "merge_commit",
    baseRef: "11111111",
    headRef: "abcdef12",
    branchName: "gs/ticket/diff-1",
    mergeCommitSha: "abcdef123456",
    unavailableReason: null,
    totals: { files: 3, additions: 14, deletions: 4 },
    files: [
      {
        path: "src/ui/HudOverlay.tsx",
        oldPath: null,
        status: "modified",
        additions: 6,
        deletions: 4,
        isBinary: false,
        isImage: false,
        similarity: null,
        inReport: true,
        inGit: true,
      },
      {
        path: "src/audio/audio-sfx.ts",
        oldPath: null,
        status: "added",
        additions: 8,
        deletions: 0,
        isBinary: false,
        isImage: false,
        similarity: null,
        inReport: true,
        inGit: true,
      },
      {
        path: "assets/hud-badge.png",
        oldPath: null,
        status: "added",
        additions: 0,
        deletions: 0,
        isBinary: true,
        isImage: true,
        similarity: null,
        inReport: false,
        inGit: true,
      },
    ],
  };
}

function makeDiffPayload(
  projectId: string,
  taskId: string,
  filePath: string,
): TaskReportFileDiffResponse {
  if (filePath === "src/audio/audio-sfx.ts") {
    return {
      taskId,
      projectId,
      requestedPath: filePath,
      path: filePath,
      oldPath: null,
      status: "added",
      sourceKind: "merge_commit",
      state: "ok",
      message: null,
      baseRef: "11111111",
      headRef: "abcdef12",
      additions: 8,
      deletions: 0,
      similarity: null,
      isBinary: false,
      isImage: false,
      mimeType: null,
      oldSizeBytes: null,
      newSizeBytes: 210,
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
          header: "@@ -0,0 +1,2 @@",
          oldStart: 0,
          oldCount: 0,
          newStart: 1,
          newCount: 2,
          lines: [
            { type: "add", oldLine: null, newLine: 1, content: "export function playHit() {" },
            { type: "add", oldLine: null, newLine: 2, content: "  return true;" },
          ],
        },
      ],
    };
  }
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
    headRef: "abcdef12",
    additions: 6,
    deletions: 4,
    similarity: null,
    isBinary: false,
    isImage: false,
    mimeType: null,
    oldSizeBytes: 500,
    newSizeBytes: 540,
    imagePreviewUrl: null,
    oldImagePreviewUrl: null,
    totalLines: 3,
    loadedStartLine: 0,
    loadedLineCount: 3,
    hasMoreLines: false,
    truncatedBySize: false,
    rawByteLength: 140,
    hunks: [
      {
        header: "@@ -10,3 +10,3 @@",
        oldStart: 10,
        oldCount: 3,
        newStart: 10,
        newCount: 3,
        lines: [
          { type: "context", oldLine: 10, newLine: 10, content: "const hudRoot = el;" },
          { type: "delete", oldLine: 11, newLine: null, content: "renderEveryFrame();" },
          { type: "add", oldLine: null, newLine: 11, content: "renderOnStateChange();" },
        ],
      },
    ],
  };
}

function installAppFetchMock() {
  const project = makeProject();
  const user = makeUser();
  const job = makeJob(project.id);
  const report = makeReport(project.id);
  const manifest = makeManifest(project.id, job.id);
  const messages: DispatchMessage[] = [
    {
      id: "m-cap-1",
      projectId: project.id,
      role: "dispatcher",
      kind: "progress_capsule",
      contentMd: "派单推进",
      payload: {
        jobs: [
          {
            id: job.id,
            taskTitle: job.taskTitle,
            roleLabel: job.roleLabel,
            status: "done",
            agentId: job.agentId,
            effectiveModelLabel: job.effectiveModelLabel,
          },
        ],
      },
      status: "sent",
      decisionChoice: null,
      createdAt: 1_765_500_002_000,
      resolvedAt: null,
    },
    {
      id: "m-outcome-1",
      projectId: project.id,
      role: "dispatcher",
      kind: "outcome_card",
      contentMd: "已完成 HUD 与音效改造，可点开查看详情与代码 diff。",
      payload: {
        ticketId: job.id,
        capsuleMessageId: "m-cap-1",
      },
      status: "sent",
      decisionChoice: null,
      createdAt: 1_765_500_016_000,
      resolvedAt: null,
    },
  ];

  const reportsResp: ProjectTaskReportsResponse = {
    summary: {
      totalTasks: 1,
      completedTasks: 1,
      runningTasks: 0,
      attentionTasks: 0,
      structuredReportsCount: 1,
      synthesizedReportsCount: 0,
      coveragePercent: 100,
      totalDecisionsCount: 1,
      totalTechChoicesCount: 1,
      totalProcessArtifactsCount: 0,
      recentDecisions: [],
      recentTechChoices: [],
      architectureHighlights: [],
    },
    reports: [report],
    unlinkedProcessArtifacts: [],
  };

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
            status: "idle",
            activeWorkersCount: 0,
            totalJobsCount: 1,
            doneJobsCount: 1,
            pendingDecisionCount: 0,
            activeGoal: "支持任务报告点击查看代码 Diff",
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
    if (url.pathname === `/api/projects/${project.id}/dispatch`) {
      const state: ProjectDispatchState = {
        thread: makeThread(project.id),
        messages,
        jobs: [job],
        skills: [],
      };
      return jsonResponse(state);
    }
    if (url.pathname === `/api/projects/${project.id}/task-reports`) {
      return jsonResponse(reportsResp);
    }
    if (url.pathname === `/api/projects/${project.id}/task-reports/${job.id}`) {
      return jsonResponse({ report });
    }
    if (
      url.pathname ===
      `/api/projects/${project.id}/task-reports/${job.id}/diff-files`
    ) {
      return jsonResponse(manifest);
    }
    if (
      url.pathname === `/api/projects/${project.id}/task-reports/${job.id}/diff`
    ) {
      const filePath = url.searchParams.get("path") ?? "";
      return jsonResponse(makeDiffPayload(project.id, job.id, filePath));
    }
    if (url.pathname === `/api/projects/${project.id}/scheduling/tickets`) {
      return jsonResponse({ tickets: [], mergeQueue: [] });
    }
    if (url.pathname === `/api/projects/${project.id}/knowledge`) {
      return jsonResponse({ items: [], ledgers: [] });
    }
    if (url.pathname === `/api/projects/${project.id}/dag`) {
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
          workerAgent: "codex",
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

  return { project, job, manifest };
}

describe("Task report changed files -> right docked diff inspector", () => {
  const origInnerWidth = window.innerWidth;
  const origMatchMedia = window.matchMedia;

  beforeEach(() => {
    MockWebSocket.instances = [];
    window.localStorage.clear();
    window.localStorage.setItem("gamestudio_v3_startup", "last_location");
    window.localStorage.setItem("gamestudio_selected_project_id", "proj-diff");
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
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: origInnerWidth,
    });
    window.matchMedia = origMatchMedia;
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("1. renders discoverable changed-file buttons in Task Reports view, opens right docked diff on click, supports in-drawer multi-file switching, and keeps 1-click collapse invariant", async () => {
    installAppFetchMock();
    const user = userEvent.setup();
    render(<App />);

    // Navigate to project Task Reports view
    await user.click(await screen.findByTestId("project-view-tab-board"));
    await user.click(await screen.findByTestId("project-view-tab-reports"));
    await user.click(await screen.findByTestId("task-report-item"));

    const detail = await screen.findByTestId("task-report-detail-view");
    const filesToggle = await within(detail).findByTestId(
      "report-changed-files-toggle",
    );
    expect(filesToggle).toHaveAttribute("aria-expanded", "false");
    expect(within(detail).queryAllByTestId("report-changed-file-item")).toHaveLength(0);
    await user.click(filesToggle);
    expect(filesToggle).toHaveAttribute("aria-expanded", "true");
    const fileButtons = await within(detail).findAllByTestId(
      "report-changed-file-item",
    );
    expect(fileButtons.length).toBeGreaterThanOrEqual(3);
    expect(fileButtons[0]).toHaveTextContent("HudOverlay.tsx");
    expect(fileButtons[0]).toHaveTextContent("+6");
    expect(fileButtons[0]).toHaveTextContent("-4");
    expect(fileButtons[0]).toHaveTextContent("Diff");

    // Click file 1 -> opens right docked ExecutionInspectorDrawer with diff
    await user.click(fileButtons[0]!);
    const drawer = await screen.findByTestId("execution-inspector-drawer");
    expect(drawer).toHaveAttribute("data-docked", "true");
    expect(drawer.className).toContain("lg:relative");
    // Unified UI v3 exposes only the single shell close button (right-dock-close-btn)
    const nonTabCloseButtons = within(drawer)
      .queryAllByRole("button", { name: /关闭|收起/ })
      .filter((el) => {
        const tid = el.getAttribute("data-testid") ?? "";
        return (
          !tid.startsWith("right-dock-tab-close-") &&
          tid !== "right-dock-close-all" &&
          tid !== "right-dock-close-btn"
        );
      });
    expect(nonTabCloseButtons).toHaveLength(0);

    const diffPanel = await within(drawer).findByTestId(
      "task-report-file-diff-panel",
    );
    expect(diffPanel).toHaveTextContent("HudOverlay.tsx");
    expect(diffPanel).toHaveTextContent("renderEveryFrame();");
    expect(diffPanel).toHaveTextContent("renderOnStateChange();");
    expect(fileButtons[0]).toHaveAttribute("data-active", "true");

    // Click same file again -> drawer stays open idempotently
    await user.click(fileButtons[0]!);
    expect(screen.getByTestId("execution-inspector-drawer")).toBeInTheDocument();

    // Switch to next file inside right drawer via Next button
    await user.click(within(diffPanel).getByTestId("diff-next-file"));
    await waitFor(() => {
      expect(within(drawer).getByTestId("task-report-file-diff-panel")).toHaveTextContent(
        "audio-sfx.ts",
      );
    });
    expect(
      within(drawer).getByTestId("task-report-file-diff-panel"),
    ).toHaveTextContent("export function playHit()");
    expect(fileButtons[1]).toHaveAttribute("data-active", "true");

    // Switch back via Prev button, then via StudioSelect switcher
    await user.click(within(drawer).getByTestId("diff-prev-file"));
    await waitFor(() => {
      expect(within(drawer).getByTestId("task-report-file-diff-panel")).toHaveTextContent(
        "HudOverlay.tsx",
      );
    });

    await user.click(within(drawer).getByTestId("diff-file-switcher"));
    const optionSfx = await screen.findByRole("option", {
      name: /audio-sfx\.ts/,
    });
    await user.click(optionSfx);
    await waitFor(() => {
      expect(within(drawer).getByTestId("task-report-file-diff-panel")).toHaveTextContent(
        "audio-sfx.ts",
      );
    });

    // Click "返回任务报告" inside shell ⋯ menu -> returns to InspectorTaskReportBody inside drawer while keeping drawer open
    await user.click(within(drawer).getByTestId("right-dock-more-menu-trigger"));
    await user.click(await screen.findByTestId("drawer-diff-back-to-report"));
    await within(drawer).findByTestId("drawer-task-report-view");
    expect(screen.getByTestId("execution-inspector-drawer")).toBeInTheDocument();

    // External toggle collapses drawer in 1 click
    await user.keyboard("{Control>}.{/Control}");
    expect(screen.queryByTestId("execution-inspector-drawer")).toBeNull();
  });

  it("2. opens clickable changed files directly from main chat outcome card -> InspectorTaskReportBody -> docked diff without leaving chat", async () => {
    installAppFetchMock();
    const user = userEvent.setup();
    render(<App />);

    // Open report from main chat outcome card
    await user.click(await screen.findByTestId("outcome-open-report-m-outcome-1"));
    const drawer = await screen.findByTestId("execution-inspector-drawer");
    const filesSection = await within(drawer).findByTestId(
      "drawer-report-changed-files-section",
    );
    const drawerFilesToggle = within(filesSection).getByTestId(
      "report-changed-files-toggle",
    );
    expect(drawerFilesToggle).toHaveAttribute("aria-expanded", "false");
    expect(within(filesSection).queryAllByTestId("report-changed-file-item")).toHaveLength(0);
    await user.click(drawerFilesToggle);
    expect(drawerFilesToggle).toHaveAttribute("aria-expanded", "true");
    const fileItems = within(filesSection).getAllByTestId(
      "report-changed-file-item",
    );
    expect(fileItems.length).toBeGreaterThanOrEqual(2);

    // Main chat view remains mounted alongside docked drawer
    expect(screen.getByTestId("project-dispatcher-chat-view")).toBeInTheDocument();

    // Click a file directly inside drawer -> shows diff inside right docked drawer
    await user.click(fileItems[0]!);
    const diffPanel = await within(drawer).findByTestId(
      "task-report-file-diff-panel",
    );
    expect(diffPanel).toHaveTextContent("HudOverlay.tsx");
    expect(screen.getByTestId("project-dispatcher-chat-view")).toBeInTheDocument();
  });

  it("3. prevents out-of-order async diff race condition and renders every edge state clearly (too_large pagination, binary, image, rename, unchanged, permission_denied, unavailable, error retry)", async () => {
    const user = userEvent.setup();

    // 3A. Out-of-order race test: File A resolves AFTER File B
    let resolveSlowA!: (val: TaskReportFileDiffResponse) => void;
    const slowAPromise = new Promise<TaskReportFileDiffResponse>((res) => {
      resolveSlowA = res;
    });
    const spy = vi
      .spyOn(api, "getTaskReportFileDiff")
      .mockImplementation((_pid, _tid, params) => {
        if (params.path === "src/a.ts") return slowAPromise;
        return Promise.resolve(makeDiffPayload("proj-1", "tkt-1", params.path));
      });

    const files = makeManifest("proj-1", "tkt-1").files.concat([
      {
        path: "src/a.ts",
        status: "modified",
        additions: 1,
        deletions: 1,
        isBinary: false,
        isImage: false,
        inReport: true,
        inGit: true,
      },
    ]);

    const { rerender } = render(
      <TaskReportFileDiffPanel
        projectId="proj-1"
        taskId="tkt-1"
        filePath="src/a.ts"
        files={files}
        onSelectFile={vi.fn()}
        onBackToReport={vi.fn()}
      />,
    );

    rerender(
      <TaskReportFileDiffPanel
        projectId="proj-1"
        taskId="tkt-1"
        filePath="src/audio/audio-sfx.ts"
        files={files}
        onSelectFile={vi.fn()}
        onBackToReport={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId("task-report-file-diff-panel")).toHaveTextContent(
        "export function playHit()",
      );
    });

    // Resolve slow File A late -> UI must still show File B
    resolveSlowA({
      ...makeDiffPayload("proj-1", "tkt-1", "src/a.ts"),
      hunks: [
        {
          header: "@@ -1,1 +1,1 @@",
          oldStart: 1,
          oldCount: 1,
          newStart: 1,
          newCount: 1,
          lines: [{ type: "add", oldLine: null, newLine: 1, content: "STALE_A_CONTENT" }],
        },
      ],
    });
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.getByTestId("task-report-file-diff-panel")).not.toHaveTextContent(
      "STALE_A_CONTENT",
    );
    expect(screen.getByTestId("task-report-file-diff-panel")).toHaveTextContent(
      "export function playHit()",
    );

    // 3B. too_large -> force load -> load more pagination
    spy.mockImplementation((_pid, _tid, params) => {
      if (!params.forceLarge) {
        return Promise.resolve({
          ...makeDiffPayload("proj-1", "tkt-1", "src/huge.ts"),
          state: "too_large",
          totalLines: 400,
          rawByteLength: 600_000,
          hunks: [],
          message: "文件 Diff 过大（400 行），默认折叠。",
        });
      }
      if ((params.offsetLines ?? 0) === 0) {
        return Promise.resolve({
          ...makeDiffPayload("proj-1", "tkt-1", "src/huge.ts"),
          state: "ok",
          totalLines: 400,
          loadedStartLine: 0,
          loadedLineCount: 250,
          hasMoreLines: true,
          hunks: [
            {
              header: "@@ -1,400 +1,400 @@",
              oldStart: 1,
              oldCount: 400,
              newStart: 1,
              newCount: 400,
              lines: [{ type: "add", oldLine: null, newLine: 1, content: "PAGE_1_ROW" }],
            },
          ],
        });
      }
      return Promise.resolve({
        ...makeDiffPayload("proj-1", "tkt-1", "src/huge.ts"),
        state: "ok",
        totalLines: 400,
        loadedStartLine: 250,
        loadedLineCount: 150,
        hasMoreLines: false,
        hunks: [
          {
            header: "@@ -1,400 +1,400 @@",
            oldStart: 1,
            oldCount: 400,
            newStart: 1,
            newCount: 400,
            lines: [{ type: "add", oldLine: null, newLine: 251, content: "PAGE_2_ROW" }],
          },
        ],
      });
    });

    rerender(
      <TaskReportFileDiffPanel
        projectId="proj-1"
        taskId="tkt-1"
        filePath="src/huge.ts"
        files={files}
        onSelectFile={vi.fn()}
        onBackToReport={vi.fn()}
      />,
    );
    await screen.findByTestId("diff-state-too-large");
    await user.click(screen.getByTestId("diff-force-load-btn"));
    await waitFor(() => {
      expect(screen.getByTestId("task-report-file-diff-panel")).toHaveTextContent(
        "PAGE_1_ROW",
      );
    });
    const loadMoreBtn = screen.getByTestId("diff-load-more-btn");
    expect(loadMoreBtn.closest(".gs-diff-code-scroll")).toBeNull();
    await user.click(loadMoreBtn);
    await waitFor(() => {
      expect(screen.getByTestId("task-report-file-diff-panel")).toHaveTextContent(
        "PAGE_2_ROW",
      );
    });
    expect(screen.getByTestId("task-report-file-diff-panel")).toHaveTextContent(
      "PAGE_1_ROW",
    );

    // 3C. binary non-image, binary image, renamed unchanged, permission_denied, unavailable, error retry
    const edgeCases: Array<{
      path: string;
      testId: string;
      response: TaskReportFileDiffResponse;
      assertExtra?: () => void;
    }> = [
      {
        path: "assets/data.bin",
        testId: "diff-state-binary",
        response: {
          ...makeDiffPayload("proj-1", "tkt-1", "assets/data.bin"),
          state: "binary",
          isBinary: true,
          isImage: false,
          newSizeBytes: 2048,
          hunks: [],
          message: "二进制文件不支持逐行文本对比。",
        },
      },
      {
        path: "assets/badge.png",
        testId: "diff-state-binary",
        response: {
          ...makeDiffPayload("proj-1", "tkt-1", "assets/badge.png"),
          state: "binary",
          isBinary: true,
          isImage: true,
          mimeType: "image/png",
          newSizeBytes: 1024,
          imagePreviewUrl: "/api/projects/proj-1/task-reports/tkt-1/diff-raw?path=assets/badge.png&side=new",
          hunks: [],
          message: "图片资源文件变更。",
        },
        assertExtra: () => {
          expect(screen.getByRole("img", { name: /badge\.png/ })).toBeInTheDocument();
          expect(screen.queryByTestId("diff-toggle-wrap")).toBeNull();
        },
      },
      {
        path: "src/renamed.ts",
        testId: "diff-state-unchanged",
        response: {
          ...makeDiffPayload("proj-1", "tkt-1", "src/renamed.ts"),
          status: "renamed",
          oldPath: "src/old-name.ts",
          similarity: 100,
          state: "unchanged",
          hunks: [],
          message: "文件已重命名，内容 100% 一致。",
        },
        assertExtra: () => {
          expect(screen.getByTestId("task-report-file-diff-panel")).toHaveTextContent(
            "src/old-name.ts → src/renamed.ts",
          );
        },
      },
      {
        path: "src/locked.ts",
        testId: "diff-state-permission-denied",
        response: {
          ...makeDiffPayload("proj-1", "tkt-1", "src/locked.ts"),
          state: "permission_denied",
          hunks: [],
          message: "无权读取该文件（EACCES）。",
        },
      },
      {
        path: "src/unavailable.ts",
        testId: "diff-state-unavailable",
        response: {
          ...makeDiffPayload("proj-1", "tkt-1", "src/unavailable.ts"),
          state: "unavailable",
          sourceKind: "no_commit",
          hunks: [],
          message: "该任务未产生 Git 提交记录。",
        },
      },
    ];

    for (const edge of edgeCases) {
      spy.mockResolvedValueOnce(edge.response);
      rerender(
        <TaskReportFileDiffPanel
          projectId="proj-1"
          taskId="tkt-1"
          filePath={edge.path}
          files={files}
          onSelectFile={vi.fn()}
          onBackToReport={vi.fn()}
        />,
      );
      await screen.findByTestId(edge.testId);
      edge.assertExtra?.();
    }

    // Error -> retry recovers (both rejected promise and resolved state="error")
    spy
      .mockRejectedValueOnce(new Error("网络请求超时"))
      .mockResolvedValueOnce(makeDiffPayload("proj-1", "tkt-1", "src/retry.ts"));
    rerender(
      <TaskReportFileDiffPanel
        projectId="proj-1"
        taskId="tkt-1"
        filePath="src/retry.ts"
        files={files}
        onSelectFile={vi.fn()}
        onBackToReport={vi.fn()}
      />,
    );
    await screen.findByTestId("diff-state-error");
    await user.click(screen.getByTestId("diff-retry-btn"));
    await waitFor(() => {
      expect(screen.getByTestId("task-report-file-diff-panel")).toHaveTextContent(
        "renderOnStateChange();",
      );
    });

    // Resolved HTTP 200 payload with state: "error" -> renders error callout + retry recovers
    spy
      .mockResolvedValueOnce({
        ...makeDiffPayload("proj-1", "tkt-1", "src/corrupt.ts"),
        state: "error",
        hunks: [],
        message: "git diff 失败：对象损坏",
      })
      .mockResolvedValueOnce(makeDiffPayload("proj-1", "tkt-1", "src/corrupt.ts"));
    rerender(
      <TaskReportFileDiffPanel
        projectId="proj-1"
        taskId="tkt-1"
        filePath="src/corrupt.ts"
        files={files}
        onSelectFile={vi.fn()}
        onBackToReport={vi.fn()}
      />,
    );
    const resolvedErrorBox = await screen.findByTestId("diff-state-error");
    expect(resolvedErrorBox).toHaveTextContent("git diff 失败：对象损坏");
    await user.click(screen.getByTestId("diff-retry-btn"));
    await waitFor(() => {
      expect(screen.getByTestId("task-report-file-diff-panel")).toHaveTextContent(
        "renderOnStateChange();",
      );
    });

    // Resolved state="ok" with empty hunks -> renders clear non-blank fallback instead of empty table
    spy.mockResolvedValueOnce({
      ...makeDiffPayload("proj-1", "tkt-1", "src/empty-ok.ts"),
      state: "ok",
      hunks: [],
      additions: 0,
      deletions: 0,
      message: undefined,
    });
    rerender(
      <TaskReportFileDiffPanel
        projectId="proj-1"
        taskId="tkt-1"
        filePath="src/empty-ok.ts"
        files={files}
        onSelectFile={vi.fn()}
        onBackToReport={vi.fn()}
      />,
    );
    await screen.findByTestId("diff-state-unchanged");
  });

  it("4. enforces zero hardcoded Tailwind color classes in report diff components", () => {
    const files = [
      "src/components/TaskReportChangedFilesList.tsx",
      "src/components/TaskReportFileDiffPanel.tsx",
      "src/components/InspectorTaskReportBody.tsx",
      "src/components/ProjectTaskReportsView.tsx",
    ];
    const forbidden = [
      /\bbg-(?:indigo|cyan|slate|emerald|rose|amber|green|red|blue)-\d+\b/,
      /\btext-(?:indigo|cyan|slate|emerald|rose|amber|green|red|blue)-\d+\b/,
      /\bborder-(?:indigo|cyan|slate|emerald|rose|amber|green|red|blue)-\d+\b/,
    ];
    for (const rel of files) {
      const content = fs.readFileSync(path.join(WEB_ROOT, rel), "utf8");
      for (const re of forbidden) {
        expect(content, `${rel} matched ${re}`).not.toMatch(re);
      }
    }
  });
});

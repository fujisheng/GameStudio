import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Task } from "@gamestudio/protocol";
import { api, type WorkerJob } from "../src/lib/api";
import { ProjectTaskKanbanBoard } from "../src/components/ProjectTaskKanbanBoard";

afterEach(() => {
  cleanup();
});

const HOUR_MS = 3600 * 1000;
const DAY_MS = 24 * HOUR_MS;

function makeJob(overrides: Partial<WorkerJob> & { id: string }): WorkerJob {
  const now = Date.now();
  return {
    projectId: "proj-1",
    dispatchMessageId: null,
    orcaDispatchId: null,
    taskTitle: `任务 ${overrides.id}`,
    roleLabel: "程序",
    agentId: "antigravity",
    modelId: "gemini-pro",
    effectiveModelLabel: "Gemini Pro",
    worktreeMode: "serial_shared",
    skillIds: [],
    specMd: "",
    dependsOnJobIds: [],
    attemptNo: 1,
    maxAutoHealRounds: 2,
    status: "queued",
    lastError: null,
    resultSummary: null,
    previewUrl: null,
    blockedReason: null,
    createdAt: now - 30 * 60 * 1000,
    updatedAt: now - 30 * 60 * 1000,
    finishedAt: null,
    ...overrides,
  };
}

function makeDagTask(overrides: Partial<Task> & { id: string }): Task {
  const now = Date.now();
  return {
    projectId: "proj-1",
    parentTaskId: null,
    title: `DAG ${overrides.id}`,
    description: "",
    acceptanceCriteria: "",
    taskType: "code",
    priority: "p2",
    assigneeMemberId: null,
    creatorMemberId: "m-1",
    reviewerMemberId: null,
    status: "blocked",
    workspaceMode: "inherit",
    epicBranch: null,
    requiredLocks: [],
    requireFinalGate: false,
    capabilityIds: [],
    preferredAgentId: null,
    workflowRunId: null,
    workflowStageKey: null,
    progressPct: 0,
    statusSummary: "",
    activeRunId: null,
    createdAt: now - 3 * DAY_MS,
    updatedAt: now - 3 * DAY_MS,
    ...overrides,
  };
}

describe("ProjectTaskKanbanBoard redesign, stale cleanup, and completed pileup governance", () => {
  it("auto-detects stale blocked jobs, supports single delete confirmation + Undo restore", async () => {
    const user = userEvent.setup();
    const now = Date.now();
    const onDeleteJob = vi.fn().mockResolvedValue(undefined);
    const onRestoreItems = vi.fn().mockResolvedValue(undefined);

    const staleBlocked = makeJob({
      id: "job-stale-1",
      taskTitle: "旧版受阻关卡配置",
      status: "failed",
      blockedReason: "旧依赖已废弃",
      createdAt: now - 4 * DAY_MS,
      updatedAt: now - 4 * DAY_MS,
    });
    const runningJob = makeJob({
      id: "job-running-1",
      taskTitle: "正在构建核心战斗",
      status: "running",
      createdAt: now - 10 * 60 * 1000,
      updatedAt: now - 10 * 60 * 1000,
    });

    render(
      <ProjectTaskKanbanBoard
        projectName="GameStudio"
        jobs={[staleBlocked, runningJob]}
        dagTasks={[]}
        archivedJobsCount={0}
        threadStatus="error"
        loading={false}
        autoRefresh={true}
        onToggleAutoRefresh={vi.fn()}
        refreshIntervalSec={5}
        lastUpdatedAt={now}
        onRefreshNow={vi.fn()}
        onSelectJob={vi.fn()}
        onDeleteJob={onDeleteJob}
        onRestoreItems={onRestoreItems}
        onBackToChat={vi.fn()}
      />,
    );

    // Auto-detected stale badge appears on stale blocked job, not on running job
    expect(screen.getByTestId("kanban-stale-badge-job-stale-1")).toBeInTheDocument();
    expect(screen.queryByTestId("kanban-stale-badge-job-running-1")).toBeNull();

    // Clicking delete opens confirmation modal (does NOT delete immediately)
    await user.click(screen.getByTestId("kanban-delete-job-job-stale-1"));
    const modal = await screen.findByTestId("kanban-delete-modal");
    expect(within(modal).getByText(/旧版受阻关卡配置/)).toBeInTheDocument();
    expect(onDeleteJob).not.toHaveBeenCalled();

    // Confirm archive (default mode)
    await user.click(within(modal).getByTestId("kanban-delete-confirm-button"));
    expect(onDeleteJob).toHaveBeenCalledWith(
      "job-stale-1",
      expect.objectContaining({ mode: "archive" }),
    );

    // Undo toast appears and triggers restore
    const undoToast = await screen.findByTestId("kanban-undo-toast");
    await user.click(within(undoToast).getByTestId("kanban-undo-button"));
    expect(onRestoreItems).toHaveBeenCalledWith({
      jobIds: ["job-stale-1"],
      dagTaskIds: [],
    });
  });

  it("provides batch cleanup modal pre-selecting stale/blocked items while excluding running/done items", async () => {
    const user = userEvent.setup();
    const now = Date.now();
    const onBatchCleanup = vi.fn().mockResolvedValue({
      cleanedJobIds: ["job-b1", "job-s2"],
      cleanedDagTaskIds: ["dag-b1"],
    });

    const jobs = [
      makeJob({
        id: "job-b1",
        taskTitle: "过期阻塞工单",
        status: "queued",
        blockedReason: "等待确认超时",
        createdAt: now - 3 * DAY_MS,
        updatedAt: now - 3 * DAY_MS,
      }),
      makeJob({
        id: "job-s2",
        taskTitle: "已停止旧任务",
        status: "stopped",
        createdAt: now - 2 * HOUR_MS,
        updatedAt: now - 2 * HOUR_MS,
      }),
      makeJob({
        id: "job-run",
        taskTitle: "实时运行任务",
        status: "running",
      }),
      makeJob({
        id: "job-done",
        taskTitle: "已完成任务",
        status: "done",
        finishedAt: now - HOUR_MS,
      }),
    ];
    const dagTasks = [
      makeDagTask({
        id: "dag-b1",
        title: "受阻 DAG 节点",
        status: "blocked",
      }),
    ];

    render(
      <ProjectTaskKanbanBoard
        projectName="GameStudio"
        jobs={jobs}
        dagTasks={dagTasks}
        archivedJobsCount={0}
        threadStatus="working"
        loading={false}
        autoRefresh={true}
        onToggleAutoRefresh={vi.fn()}
        refreshIntervalSec={5}
        lastUpdatedAt={now}
        onRefreshNow={vi.fn()}
        onSelectJob={vi.fn()}
        onBatchCleanup={onBatchCleanup}
        onBackToChat={vi.fn()}
      />,
    );

    await user.click(screen.getByTestId("kanban-batch-actions-trigger"));
    await user.click(screen.getByTestId("kanban-batch-cleanup-trigger"));
    const modal = await screen.findByTestId("kanban-batch-cleanup-modal");
    expect(within(modal).getByText("过期阻塞工单")).toBeInTheDocument();
    expect(within(modal).getByText("已停止旧任务")).toBeInTheDocument();
    expect(within(modal).getByText("受阻 DAG 节点")).toBeInTheDocument();
    expect(within(modal).queryByText("实时运行任务")).toBeNull();
    expect(within(modal).queryByText("已完成任务")).toBeNull();

    await user.click(within(modal).getByTestId("kanban-batch-cleanup-confirm"));
    expect(onBatchCleanup).toHaveBeenCalledWith(
      expect.objectContaining({
        jobIds: expect.arrayContaining(["job-b1", "job-s2"]),
        dagTaskIds: ["dag-b1"],
        mode: "archive",
      }),
    );
  });

  it("folds piled-up completed tasks (>3) by default, groups by time on expand, supports search auto-reveal, and virtualizes large lists", async () => {
    const user = userEvent.setup();
    const now = Date.now();
    const doneJobs: WorkerJob[] = Array.from({ length: 42 }, (_, idx) => {
      const ageMs =
        idx < 4
          ? (idx + 1) * 1000
          : idx < 10
            ? DAY_MS + idx * 1000
            : idx < 20
              ? 4 * DAY_MS + idx * 1000
              : 45 * DAY_MS + idx * 1000;
      return makeJob({
        id: `done-${idx + 1}`,
        taskTitle:
          idx === 35
            ? "特殊关键词：粒子特效管线优化"
            : `已完成历史任务 #${idx + 1}`,
        status: "done",
        createdAt: now - ageMs - 60_000,
        updatedAt: now - ageMs,
        finishedAt: now - ageMs,
      });
    });

    render(
      <ProjectTaskKanbanBoard
        projectName="GameStudio"
        jobs={doneJobs}
        dagTasks={[]}
        archivedJobsCount={0}
        threadStatus="new_outcome"
        loading={false}
        autoRefresh={true}
        onToggleAutoRefresh={vi.fn()}
        refreshIntervalSec={5}
        lastUpdatedAt={now}
        onRefreshNow={vi.fn()}
        onSelectJob={vi.fn()}
        onBackToChat={vi.fn()}
      />,
    );

    const doneCol = screen.getByTestId("kanban-column-completed");
    // Piled-up completed column displays top 5 newest items + frameless expand-more button (no 42-card dump)
    expect(within(doneCol).getByTestId("kanban-job-card-done-1")).toBeInTheDocument();
    expect(within(doneCol).getByTestId("kanban-job-card-done-5")).toBeInTheDocument();
    expect(within(doneCol).queryByTestId("kanban-job-card-done-6")).toBeNull();
    expect(within(doneCol).queryByTestId("kanban-job-card-done-36")).toBeNull();
    expect(within(doneCol).getByTestId("kanban-done-expand-button")).toHaveTextContent(
      "展开查看更多（还有 37 项）",
    );

    // Searching auto-reveals matching completed task ("找得到")
    const searchInput = screen.getByTestId("kanban-search-input");
    fireEvent.change(searchInput, { target: { value: "粒子特效管线优化" } });
    expect(
      await within(doneCol).findByTestId("kanban-job-card-done-36"),
    ).toBeInTheDocument();

    // Clearing search returns to top-5 preview + expand-more button; clicking expand reveals time-grouped virtualized list
    fireEvent.change(searchInput, { target: { value: "" } });
    expect(within(doneCol).queryByTestId("kanban-job-card-done-6")).toBeNull();
    expect(within(doneCol).getByTestId("kanban-done-expand-button")).toHaveTextContent(
      "展开查看更多（还有 37 项）",
    );

    await user.click(within(doneCol).getByTestId("kanban-done-expand-button"));
    expect(within(doneCol).getByTestId("kanban-done-group-today")).toBeInTheDocument();
    expect(within(doneCol).getByTestId("kanban-done-virtual-viewport")).toBeInTheDocument();
    expect(within(doneCol).getByTestId("kanban-done-collapse-button")).toHaveTextContent(
      "收起（仅显示前 5 项）",
    );
    // Virtualization caps rendered DOM nodes well below 42
    const renderedDoneCards = within(doneCol).getAllByTestId(/^kanban-job-card-done-/);
    expect(renderedDoneCards.length).toBeLessThan(30);
    expect(renderedDoneCards.length).toBeGreaterThan(0);

    // Clicking collapse button returns to top 5 preview
    await user.click(within(doneCol).getByTestId("kanban-done-collapse-button"));
    expect(within(doneCol).queryByTestId("kanban-job-card-done-6")).toBeNull();
    expect(within(doneCol).getByTestId("kanban-done-expand-button")).toHaveTextContent(
      "展开查看更多（还有 37 项）",
    );
  });

  it("supports archived recycle bin panel loading and restoring archived tasks", async () => {
    const user = userEvent.setup();
    const now = Date.now();
    const archivedJob = makeJob({
      id: "job-arch-1",
      taskTitle: "已归档的旧阻塞任务",
      status: "stopped",
      archivedAt: now - 3600 * 1000,
      archivedReason: "已过期不需要",
    });
    const onLoadArchivedItems = vi.fn().mockResolvedValue({
      jobs: [archivedJob],
      dagTasks: [],
    });
    const onRestoreItems = vi.fn().mockResolvedValue(undefined);

    render(
      <ProjectTaskKanbanBoard
        projectName="GameStudio"
        jobs={[makeJob({ id: "job-active-1", status: "running" })]}
        dagTasks={[]}
        archivedJobsCount={1}
        threadStatus="working"
        loading={false}
        autoRefresh={true}
        onToggleAutoRefresh={vi.fn()}
        refreshIntervalSec={5}
        lastUpdatedAt={now}
        onRefreshNow={vi.fn()}
        onSelectJob={vi.fn()}
        onLoadArchivedItems={onLoadArchivedItems}
        onRestoreItems={onRestoreItems}
        onBackToChat={vi.fn()}
      />,
    );

    await user.click(screen.getByTestId("kanban-batch-actions-trigger"));
    await user.click(screen.getByTestId("kanban-archived-drawer-trigger"));
    expect(onLoadArchivedItems).toHaveBeenCalledTimes(1);
    const panel = await screen.findByTestId("kanban-archived-panel");
    expect(within(panel).getByText("已归档的旧阻塞任务")).toBeInTheDocument();

    await user.click(within(panel).getByTestId("kanban-restore-job-job-arch-1"));
    expect(onRestoreItems).toHaveBeenCalledWith({
      jobIds: ["job-arch-1"],
      dagTaskIds: [],
    });
  });

  it("shows delete error directly inside delete modal, resets submitting state, and allows retry to succeed", async () => {
    const user = userEvent.setup();
    const now = Date.now();
    const onDeleteJob = vi
      .fn()
      .mockRejectedValueOnce(new Error("网络波动：删除失败"))
      .mockResolvedValueOnce(undefined);
    const onRestoreItems = vi.fn().mockResolvedValue(undefined);

    render(
      <ProjectTaskKanbanBoard
        projectName="GameStudio"
        jobs={[
          makeJob({
            id: "job-retry-del",
            taskTitle: "重试删除测试任务",
            status: "failed",
            createdAt: now - 3 * DAY_MS,
            updatedAt: now - 3 * DAY_MS,
          }),
        ]}
        dagTasks={[]}
        archivedJobsCount={0}
        threadStatus="error"
        loading={false}
        autoRefresh={true}
        onToggleAutoRefresh={vi.fn()}
        refreshIntervalSec={5}
        lastUpdatedAt={now}
        onRefreshNow={vi.fn()}
        onSelectJob={vi.fn()}
        onDeleteJob={onDeleteJob}
        onRestoreItems={onRestoreItems}
        onBackToChat={vi.fn()}
      />,
    );

    await user.click(screen.getByTestId("kanban-delete-job-job-retry-del"));
    const modal = await screen.findByTestId("kanban-delete-modal");

    // First confirm fails -> error MUST be visible inside modal, button re-enabled for retry
    await user.click(within(modal).getByTestId("kanban-delete-confirm-button"));
    const modalErr = await within(modal).findByTestId("kanban-delete-modal-error");
    expect(modalErr).toHaveTextContent("网络波动：删除失败");
    expect(within(modal).getByTestId("kanban-delete-confirm-button")).not.toBeDisabled();

    // Clicking confirm again retries and succeeds -> modal closes & undo toast appears
    await user.click(within(modal).getByTestId("kanban-delete-confirm-button"));
    expect(onDeleteJob).toHaveBeenCalledTimes(2);
    expect(screen.queryByTestId("kanban-delete-modal")).toBeNull();
    expect(await screen.findByTestId("kanban-undo-toast")).toBeInTheDocument();
  });

  it("shows batch cleanup error inside batch modal with retry, and surfaces partial failures while preserving undo for succeeded items", async () => {
    const user = userEvent.setup();
    const now = Date.now();
    const onBatchCleanup = vi
      .fn()
      .mockRejectedValueOnce(new Error("服务端超时"))
      .mockResolvedValueOnce({
        cleanedJobIds: ["job-ok-1"],
        cleanedDagTaskIds: [],
        skippedJobIds: [],
        skippedDagTaskIds: [],
        failedItems: [{ kind: "job", id: "job-fail-2", error: "状态冲突" }],
      });
    const onRestoreItems = vi.fn().mockResolvedValue(undefined);

    render(
      <ProjectTaskKanbanBoard
        projectName="GameStudio"
        jobs={[
          makeJob({
            id: "job-ok-1",
            taskTitle: "可清理项 A",
            status: "failed",
            createdAt: now - 3 * DAY_MS,
            updatedAt: now - 3 * DAY_MS,
          }),
          makeJob({
            id: "job-fail-2",
            taskTitle: "部分失败项 B",
            status: "stopped",
            createdAt: now - 3 * DAY_MS,
            updatedAt: now - 3 * DAY_MS,
          }),
        ]}
        dagTasks={[]}
        archivedJobsCount={0}
        threadStatus="error"
        loading={false}
        autoRefresh={true}
        onToggleAutoRefresh={vi.fn()}
        refreshIntervalSec={5}
        lastUpdatedAt={now}
        onRefreshNow={vi.fn()}
        onSelectJob={vi.fn()}
        onBatchCleanup={onBatchCleanup}
        onRestoreItems={onRestoreItems}
        onBackToChat={vi.fn()}
      />,
    );

    await user.click(screen.getByTestId("kanban-batch-actions-trigger"));
    await user.click(screen.getByTestId("kanban-batch-cleanup-trigger"));
    const modal = await screen.findByTestId("kanban-batch-cleanup-modal");

    // 1st attempt fails -> error shown inside modal
    await user.click(within(modal).getByTestId("kanban-batch-cleanup-confirm"));
    const batchErr = await within(modal).findByTestId("kanban-batch-modal-error");
    expect(batchErr).toHaveTextContent("服务端超时");
    expect(within(modal).getByTestId("kanban-batch-cleanup-confirm")).not.toBeDisabled();

    // 2nd attempt partially succeeds -> modal closes, alert mentions partial failure, AND undo toast restores only succeeded item
    await user.click(within(modal).getByTestId("kanban-batch-cleanup-confirm"));
    expect(screen.queryByTestId("kanban-batch-cleanup-modal")).toBeNull();
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(/1 项.*失败/);
    const undoToast = await screen.findByTestId("kanban-undo-toast");
    await user.click(within(undoToast).getByTestId("kanban-undo-button"));
    expect(onRestoreItems).toHaveBeenCalledWith({
      jobIds: ["job-ok-1"],
      dagTaskIds: [],
    });
  });

  it("prevents duplicate concurrent delete submission and supports permanent delete mode without undo toast", async () => {
    const user = userEvent.setup();
    const now = Date.now();
    let resolveDelete!: () => void;
    const onDeleteJob = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveDelete = resolve;
        }),
    );

    render(
      <ProjectTaskKanbanBoard
        projectName="GameStudio"
        jobs={[
          makeJob({
            id: "job-perm-1",
            taskTitle: "永久删除测试",
            status: "stopped",
            createdAt: now - 3 * DAY_MS,
            updatedAt: now - 3 * DAY_MS,
          }),
        ]}
        dagTasks={[]}
        archivedJobsCount={0}
        threadStatus="idle"
        loading={false}
        autoRefresh={true}
        onToggleAutoRefresh={vi.fn()}
        refreshIntervalSec={5}
        lastUpdatedAt={now}
        onRefreshNow={vi.fn()}
        onSelectJob={vi.fn()}
        onDeleteJob={onDeleteJob}
        onRestoreItems={vi.fn()}
        onBackToChat={vi.fn()}
      />,
    );

    await user.click(screen.getByTestId("kanban-delete-job-job-perm-1"));
    const modal = await screen.findByTestId("kanban-delete-modal");
    // Switch to permanent delete
    await user.click(within(modal).getByLabelText(/彻底永久删除/));
    const confirmBtn = within(modal).getByTestId("kanban-delete-confirm-button");
    expect(confirmBtn).toHaveTextContent("确认彻底删除");

    // Rapid double click -> only 1 call
    fireEvent.click(confirmBtn);
    fireEvent.click(confirmBtn);
    expect(onDeleteJob).toHaveBeenCalledTimes(1);
    expect(onDeleteJob).toHaveBeenCalledWith(
      "job-perm-1",
      expect.objectContaining({ mode: "permanent" }),
    );

    resolveDelete();
    await vi.waitFor(() => {
      expect(screen.queryByTestId("kanban-delete-modal")).toBeNull();
    });
    // Permanent delete must NOT display an Undo toast
    expect(screen.queryByTestId("kanban-undo-toast")).toBeNull();
  });

  it("refreshes open archived recycle bin panel after archiving a new item and shows error on failed permanent purge", async () => {
    const user = userEvent.setup();
    const now = Date.now();
    const archivedInitial = makeJob({
      id: "job-arch-old",
      taskTitle: "旧归档项",
      status: "stopped",
      archivedAt: now - HOUR_MS,
    });
    const newlyArchived = makeJob({
      id: "job-to-archive",
      taskTitle: "新移入归档任务",
      status: "failed",
      createdAt: now - 3 * DAY_MS,
      updatedAt: now - 3 * DAY_MS,
    });

    const onLoadArchivedItems = vi
      .fn()
      .mockResolvedValueOnce({ jobs: [archivedInitial], dagTasks: [] })
      .mockResolvedValueOnce({
        jobs: [newlyArchived, archivedInitial],
        dagTasks: [],
      });
    const onDeleteJob = vi
      .fn()
      .mockResolvedValueOnce(undefined) // archive
      .mockRejectedValueOnce(new Error("彻底删除接口拒绝")); // permanent purge in recycle bin

    render(
      <ProjectTaskKanbanBoard
        projectName="GameStudio"
        jobs={[newlyArchived]}
        dagTasks={[]}
        archivedJobsCount={1}
        threadStatus="error"
        loading={false}
        autoRefresh={true}
        onToggleAutoRefresh={vi.fn()}
        refreshIntervalSec={5}
        lastUpdatedAt={now}
        onRefreshNow={vi.fn()}
        onSelectJob={vi.fn()}
        onDeleteJob={onDeleteJob}
        onRestoreItems={vi.fn().mockResolvedValue(undefined)}
        onLoadArchivedItems={onLoadArchivedItems}
        onBackToChat={vi.fn()}
      />,
    );

    // Open recycle bin panel first
    await user.click(screen.getByTestId("kanban-batch-actions-trigger"));
    await user.click(screen.getByTestId("kanban-archived-drawer-trigger"));
    const panel = await screen.findByTestId("kanban-archived-panel");
    expect(within(panel).getByText("旧归档项")).toBeInTheDocument();

    // Archive another active item while recycle bin is open -> panel auto-refreshes!
    await user.click(screen.getByTestId("kanban-delete-job-job-to-archive"));
    const modal = await screen.findByTestId("kanban-delete-modal");
    await user.click(within(modal).getByTestId("kanban-delete-confirm-button"));
    expect(onLoadArchivedItems).toHaveBeenCalledTimes(2);
    expect(await within(panel).findByText("新移入归档任务")).toBeInTheDocument();

    // Permanent purge failure inside recycle bin shows error alert & keeps item
    await user.click(within(panel).getByTestId("kanban-purge-job-job-arch-old"));
    expect(await screen.findByRole("alert")).toHaveTextContent("彻底删除接口拒绝");
    expect(within(panel).getByText("旧归档项")).toBeInTheDocument();
  });

  it("supports deleting a DAG task with undo restore and sends proxy-safe query+body DELETE requests in api client", async () => {
    const user = userEvent.setup();
    const now = Date.now();
    const onDeleteDagTask = vi.fn().mockResolvedValue(undefined);
    const onRestoreItems = vi.fn().mockResolvedValue(undefined);

    render(
      <ProjectTaskKanbanBoard
        projectName="GameStudio"
        jobs={[]}
        dagTasks={[
          makeDagTask({
            id: "dag-del-1",
            title: "待删除 DAG 节点",
            status: "blocked",
          }),
        ]}
        archivedJobsCount={0}
        threadStatus="idle"
        loading={false}
        autoRefresh={true}
        onToggleAutoRefresh={vi.fn()}
        refreshIntervalSec={5}
        lastUpdatedAt={now}
        onRefreshNow={vi.fn()}
        onSelectJob={vi.fn()}
        onDeleteDagTask={onDeleteDagTask}
        onRestoreItems={onRestoreItems}
        onBackToChat={vi.fn()}
      />,
    );

    await user.click(screen.getByTestId("kanban-delete-dag-dag-del-1"));
    const modal = await screen.findByTestId("kanban-delete-modal");
    await user.click(within(modal).getByTestId("kanban-delete-confirm-button"));
    expect(onDeleteDagTask).toHaveBeenCalledWith(
      "dag-del-1",
      expect.objectContaining({ mode: "archive" }),
    );
    const undoToast = await screen.findByTestId("kanban-undo-toast");
    await user.click(within(undoToast).getByTestId("kanban-undo-button"));
    expect(onRestoreItems).toHaveBeenCalledWith({
      jobIds: [],
      dagTaskIds: ["dag-del-1"],
    });

    // Verify API client sends mode in BOTH query string and JSON body for DELETE proxy resilience
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
      new Response(
        JSON.stringify({
          ok: true,
          jobId: "j-1",
          taskId: "t-1",
          mode: "permanent",
          archivedAt: null,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );
    try {
      await api.archiveDispatchWorker("proj-1", "j-1", {
        mode: "permanent",
        reason: "彻底清除",
      });
      expect(fetchSpy).toHaveBeenLastCalledWith(
        "/api/projects/proj-1/dispatch/workers/j-1?mode=permanent",
        expect.objectContaining({
          method: "DELETE",
          body: JSON.stringify({ mode: "permanent", reason: "彻底清除" }),
        }),
      );

      await api.archiveDagTask("t-1", { mode: "archive", reason: "归档" });
      expect(fetchSpy).toHaveBeenLastCalledWith(
        "/api/tasks/t-1?mode=archive",
        expect.objectContaining({
          method: "DELETE",
          body: JSON.stringify({ mode: "archive", reason: "归档" }),
        }),
      );
    } finally {
      fetchSpy.mockRestore();
    }
  });
});

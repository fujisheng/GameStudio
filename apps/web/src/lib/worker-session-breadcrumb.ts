import type { ProjectViewMode } from "./store";

export interface WorkerSessionBreadcrumbInput {
  projectId: string;
  projectName?: string | null;
  jobId: string;
  taskTitle?: string | null;
  roleLabel?: string | null;
  returnView?: ProjectViewMode | null;
}

export interface WorkerBreadcrumbSegment {
  id: "project" | "task" | "worker";
  label: string;
  fullLabel: string;
  clickable: boolean;
  isCurrent: boolean;
  targetView: ProjectViewMode | null;
  tooltip: string;
}

/** Resolves the destination project subview for clickable breadcrumb segments. */
export function resolveWorkerBreadcrumbTarget(
  segmentId: "project" | "task",
  returnView?: ProjectViewMode | null,
): ProjectViewMode {
  if (segmentId === "project") {
    return "chat";
  }
  return returnView === "reports" ? "reports" : "board";
}

/** Builds the 3-level hierarchical path (Project › Task › Worker) for the session header. */
export function buildWorkerSessionBreadcrumb(
  input: WorkerSessionBreadcrumbInput,
): WorkerBreadcrumbSegment[] {
  const projectLabel = input.projectName?.trim() || "项目";
  const taskLabel = input.taskTitle?.trim() || input.jobId;
  const workerLabel = input.roleLabel?.trim() || "Worker";

  const taskTargetView = resolveWorkerBreadcrumbTarget("task", input.returnView);
  const taskReturnPrefix =
    taskTargetView === "reports" ? "返回任务报告" : "返回任务看板";

  return [
    {
      id: "project",
      label: projectLabel,
      fullLabel: projectLabel,
      clickable: true,
      isCurrent: false,
      targetView: resolveWorkerBreadcrumbTarget("project", input.returnView),
      tooltip: `返回项目总控对话 · ${projectLabel}`,
    },
    {
      id: "task",
      label: taskLabel,
      fullLabel: taskLabel,
      clickable: true,
      isCurrent: false,
      targetView: taskTargetView,
      tooltip: `${taskReturnPrefix} · ${taskLabel}`,
    },
    {
      id: "worker",
      label: workerLabel,
      fullLabel: workerLabel,
      clickable: false,
      isCurrent: true,
      targetView: null,
      tooltip: workerLabel,
    },
  ];
}

/** Returns true when the worker breadcrumb segment should expose a sibling/round switcher menu. */
export function canSwitchWorkerInBreadcrumb(
  siblingJobsCount: number,
  attemptWorkersCount: number,
): boolean {
  return siblingJobsCount > 1 || attemptWorkersCount > 1;
}

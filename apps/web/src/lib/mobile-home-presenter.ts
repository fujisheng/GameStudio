import type { StudioIconName } from "../components/icons";
import type { StudioGlobalBoardTaskItem } from "./api";

export type MobileHomeTaskFilter = "all" | "active" | "done";

export interface TaskRowStatusMeta {
  showBadge: boolean;
  breathing: boolean;
  badgeClass: string;
  dotClass: string;
  label: string;
  quietIcon: Extract<StudioIconName, "check" | "clock" | "pause" | "none"> | "check" | "clock" | "pause" | "none";
}

const HOME_TASK_PRIORITY: Readonly<Record<StudioGlobalBoardTaskItem["status"], number>> = {
  needs_input: 0,
  failed: 1,
  running: 2,
  starting: 3,
  queued: 4,
  done: 5,
  stopped: 6,
};

const ACTIVE_TASK_STATUSES: ReadonlySet<StudioGlobalBoardTaskItem["status"]> = new Set([
  "needs_input",
  "failed",
  "running",
  "starting",
  "queued",
]);

const DONE_TASK_STATUSES: ReadonlySet<StudioGlobalBoardTaskItem["status"]> = new Set([
  "done",
  "stopped",
]);

function collapseWhitespace(input: string | null | undefined): string {
  if (!input) return "";
  return input.replace(/\s+/g, " ").trim();
}

export function formatCompactRelativeTime(
  timestampMs: number | null | undefined,
  nowMs: number = Date.now(),
): string {
  if (
    timestampMs === null ||
    timestampMs === undefined ||
    !Number.isFinite(timestampMs) ||
    timestampMs <= 0
  ) {
    return "";
  }
  const diffSec = Math.max(0, Math.floor((nowMs - timestampMs) / 1000));
  if (diffSec < 60) return "刚刚";
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h`;
  return `${Math.floor(diffSec / 86400)}d`;
}

export function formatTaskLiveSignalLine(task: StudioGlobalBoardTaskItem): string {
  switch (task.status) {
    case "running":
    case "starting": {
      const toolTitle = collapseWhitespace(task.liveToolTitle);
      if (toolTitle) return toolTitle;
      switch (task.livePhase) {
        case "tool_running":
          return "调用工具中";
        case "thinking":
          return "思考规划中";
        case "responding":
          return "输出汇报中";
        case "waiting_human":
          return "等待你的确认";
        case "initializing":
          return "初始化会话中";
        default: {
          const summary = collapseWhitespace(task.resultSummary);
          if (summary) return summary;
          return task.status === "starting" ? "启动会话中" : "后台推进中";
        }
      }
    }
    case "needs_input":
      return (
        collapseWhitespace(task.blockedReason) ||
        collapseWhitespace(task.resultSummary) ||
        "等待你的确认"
      );
    case "failed":
      return (
        collapseWhitespace(task.lastError) ||
        collapseWhitespace(task.blockedReason) ||
        "执行异常，需排查"
      );
    case "done":
      return (
        collapseWhitespace(task.reportSummary) ||
        collapseWhitespace(task.resultSummary) ||
        (task.hasReport ? "已产出任务报告" : "已完成")
      );
    case "queued":
      return (
        collapseWhitespace(task.blockedReason) ||
        collapseWhitespace(task.resultSummary) ||
        "排队等待算力"
      );
    case "stopped":
      return collapseWhitespace(task.resultSummary) || "已停止";
  }
}

export function getTaskRowStatusMeta(
  status: StudioGlobalBoardTaskItem["status"],
): {
  showBadge: boolean;
  breathing: boolean;
  badgeClass: string;
  dotClass: string;
  label: string;
  quietIcon: "check" | "clock" | "pause" | "none";
} {
  switch (status) {
    case "running":
    case "starting":
      return {
        showBadge: true,
        breathing: true,
        badgeClass: "gs-badge gs-badge-success px-2 py-0.5 text-[11px]",
        dotClass: "gs-dot gs-dot-success gs-dot-breathe h-1.5 w-1.5",
        label: status === "starting" ? "启动中" : "进行中",
        quietIcon: "none",
      };
    case "needs_input":
      return {
        showBadge: true,
        breathing: false,
        badgeClass: "gs-badge gs-badge-warning px-2 py-0.5 text-[11px]",
        dotClass: "gs-dot gs-dot-warning h-1.5 w-1.5",
        label: "待确认",
        quietIcon: "none",
      };
    case "failed":
      return {
        showBadge: true,
        breathing: false,
        badgeClass: "gs-badge gs-badge-danger px-2 py-0.5 text-[11px]",
        dotClass: "gs-dot gs-dot-danger h-1.5 w-1.5",
        label: "异常",
        quietIcon: "none",
      };
    case "queued":
      return {
        showBadge: false,
        breathing: false,
        badgeClass: "",
        dotClass: "",
        label: "排队中",
        quietIcon: "clock",
      };
    case "stopped":
      return {
        showBadge: false,
        breathing: false,
        badgeClass: "",
        dotClass: "",
        label: "已停止",
        quietIcon: "pause",
      };
    case "done":
    default:
      return {
        showBadge: false,
        breathing: false,
        badgeClass: "",
        dotClass: "",
        label: "已完成",
        quietIcon: "check",
      };
  }
}

export function sortAndFilterHomeTasks(
  tasks: ReadonlyArray<StudioGlobalBoardTaskItem>,
  filter: MobileHomeTaskFilter = "all",
): StudioGlobalBoardTaskItem[] {
  const filtered = tasks.filter((task) => {
    if (filter === "active") return ACTIVE_TASK_STATUSES.has(task.status);
    if (filter === "done") return DONE_TASK_STATUSES.has(task.status);
    return true;
  });

  return [...filtered].sort((a, b) => {
    const pa = HOME_TASK_PRIORITY[a.status] ?? 9;
    const pb = HOME_TASK_PRIORITY[b.status] ?? 9;
    if (pa !== pb) return pa - pb;
    return b.updatedAt - a.updatedAt;
  });
}

export function extractDecisionContextSnippet(
  title: string,
  question: string | null | undefined,
): string | null {
  if (!question) return null;
  const cleaned = collapseWhitespace(
    question
      .replace(/```[\s\S]*?```/g, " ")
      .replace(/`([^`]+)`/g, "$1")
      .replace(/\*\*([^*]+)\*\*/g, "$1")
      .replace(/__([^_]+)__/g, "$1")
      .replace(/^\s{0,3}(?:#{1,6}|>|-|\*)\s+/gm, ""),
  );
  if (!cleaned) return null;
  if (cleaned === collapseWhitespace(title)) return null;
  return cleaned;
}

export function buildProjectDrawerCompactMeta(input: {
  runningCount?: number;
  pendingDecisionCount?: number;
  projectStatus?: string | null;
}): { count: number; tone: "warning" | "success" } | null {
  if (input.projectStatus === "paused") {
    return null;
  }
  const pending = input.pendingDecisionCount ?? 0;
  if (pending > 0) {
    return { count: pending, tone: "warning" };
  }
  const running = input.runningCount ?? 0;
  if (running > 0) {
    return { count: running, tone: "success" };
  }
  return null;
}

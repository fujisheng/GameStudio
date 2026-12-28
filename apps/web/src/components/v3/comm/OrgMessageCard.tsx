import { useState } from "react";
import type { OrgMessage, StructuredMention } from "@gamestudio/protocol";
import { api } from "../../../lib/api";
import { extractMentionsFromOrgMessage } from "../../../lib/mentions/parser";
import type { MentionMemberLike } from "../../../lib/mentions/types";
import { splitDiffFilePath } from "../../../lib/report-diff-utils";
import { useOptionalRightDockActions } from "../../../lib/right-dock";
import { ChatAutolinkText } from "../../right-dock/ChatAutolinkText";
import { Button } from "../../ui/Button";
import { StatusDot, type StatusDotTone } from "../../ui/StatusDot";

export interface OrgMessageCardProps {
  projectId: string;
  message: OrgMessage;
  members?: ReadonlyArray<MentionMemberLike>;
  onMentionClick?: (mention: StructuredMention) => void;
  onOpenWorkItem?: (itemId: string) => void;
  onOpenDiff?: (taskId: string, filePath: string) => void;
  onOpenReport?: (taskId: string) => void;
  onActionDone?: () => void;
}

interface DiffLine {
  kind: "add" | "del" | "ctx";
  text: string;
}

function readString(obj: Record<string, unknown>, keys: readonly string[]): string | null {
  for (const key of keys) {
    const val = obj[key];
    if (typeof val === "string" && val.trim()) return val.trim();
  }
  return null;
}

function readNumber(obj: Record<string, unknown>, key: string): number | null {
  const val = obj[key];
  return typeof val === "number" && Number.isFinite(val) ? val : null;
}

function parseDiffLines(raw: unknown): DiffLine[] {
  if (!Array.isArray(raw)) return [];
  const out: DiffLine[] = [];
  for (const entry of raw.slice(0, 8)) {
    if (typeof entry === "string") {
      if (entry.startsWith("+")) out.push({ kind: "add", text: entry });
      else if (entry.startsWith("-")) out.push({ kind: "del", text: entry });
      else out.push({ kind: "ctx", text: entry });
    } else if (entry && typeof entry === "object") {
      const rec = entry as Record<string, unknown>;
      const text = typeof rec.text === "string" ? rec.text : "";
      const k = rec.kind === "add" || rec.kind === "del" ? rec.kind : "ctx";
      if (text) out.push({ kind: k, text });
    }
  }
  return out;
}

const STATUS_LABELS_ZH: Record<string, string> = {
  backlog: "待整理",
  planned: "已规划",
  ready: "就绪",
  queued: "排队中",
  in_progress: "进行中",
  running: "运行中",
  needs_you: "待拍板",
  in_review: "待验收",
  waiting: "等待中",
  blocked: "阻塞中",
  changes_requested: "待修改",
  done: "已完成",
  completed: "已完成",
  succeeded: "已成功",
  failed: "失败",
  cancelled: "已取消",
};

function formatStatusZh(status: string | null): string {
  if (!status) return "";
  return STATUS_LABELS_ZH[status.toLowerCase()] ?? status;
}

function statusToTone(status: string | null): StatusDotTone {
  switch ((status ?? "").toLowerCase()) {
    case "done":
    case "completed":
    case "succeeded":
      return "success";
    case "needs_you":
    case "in_review":
    case "waiting":
      return "warning";
    case "blocked":
    case "failed":
      return "danger";
    case "in_progress":
    case "running":
      return "accent";
    default:
      return "neutral";
  }
}

/**
 * 群聊 / 1v1 消息内嵌结构化卡片（api-gaps G-09）：
 * - `ticket_merge` / Diff 预览：含 `ticketId` 时支持批准合入/退回修改，否则降级为只读报告/Diff 链接卡
 * - `work_item`（或 `message.workItemId`）：点击打开右侧工作项详情
 * - `report`：点击打开任务报告右栏
 * - `artifact`：关联产物条带
 */
export function OrgMessageCard({
  projectId,
  message,
  members,
  onMentionClick,
  onOpenWorkItem,
  onOpenDiff,
  onOpenReport,
  onActionDone,
}: OrgMessageCardProps) {
  const rightDock = useOptionalRightDockActions();
  const msgMentions = extractMentionsFromOrgMessage(message);
  const [busyAction, setBusyAction] = useState<"approve" | "discard" | null>(null);
  const [resolvedState, setResolvedState] = useState<"approved" | "discarded" | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const payload = (message.payload ?? {}) as Record<string, unknown>;
  const cardKind = readString(payload, ["card", "cardKind"]);
  const ticketId = readString(payload, ["ticketId"]);
  const taskId = readString(payload, ["taskId", "reportTaskId"]);
  const filePath = readString(payload, ["filePath"]);
  const diffLines = parseDiffLines(payload.diffLines);
  const additions = readNumber(payload, "additions");
  const deletions = readNumber(payload, "deletions");

  const hasDiffCard =
    cardKind === "ticket_merge" || Boolean(filePath) || diffLines.length > 0;
  const workItemId = message.workItemId || readString(payload, ["workItemId"]);
  const hasWorkItemCard = cardKind === "work_item" || Boolean(workItemId);
  const hasReportCard =
    cardKind === "report" || (!hasDiffCard && Boolean(readString(payload, ["reportTaskId"])));
  const artifactObj =
    payload.artifact && typeof payload.artifact === "object"
      ? (payload.artifact as Record<string, unknown>)
      : null;

  if (!hasDiffCard && !hasWorkItemCard && !hasReportCard && !artifactObj) {
    return null;
  }

  const openWorkItem = (id: string) => {
    if (onOpenWorkItem) {
      onOpenWorkItem(id);
      return;
    }
    rightDock?.openRightDockPane({
      kind: "work_item",
      payload: { projectId, itemId: id },
    });
  };

  const openDiff = (targetTaskId: string, targetPath: string) => {
    if (onOpenDiff) {
      onOpenDiff(targetTaskId, targetPath);
      return;
    }
    rightDock?.openRightDockPane({
      kind: "file_diff",
      payload: { projectId, taskId: targetTaskId, filePath: targetPath },
    });
  };

  const openReport = (targetTaskId: string) => {
    if (onOpenReport) {
      onOpenReport(targetTaskId);
      return;
    }
    rightDock?.openRightDockPane({
      kind: "task_report",
      payload: { projectId, taskId: targetTaskId },
    });
  };

  const handleMergeAction = async (action: "approve" | "discard") => {
    if (!ticketId || busyAction) return;
    setBusyAction(action);
    setActionError(null);
    try {
      if (action === "approve") {
        await api.approveTicketMerge(projectId, ticketId);
        setResolvedState("approved");
      } else {
        await api.discardTicketMerge(projectId, ticketId);
        setResolvedState("discarded");
      }
      onActionDone?.();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "操作失败");
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <div className="mt-2 space-y-2" data-testid={`org-msg-card-${message.id}`}>
      {hasDiffCard ? (
        <div
          data-testid={`org-msg-diff-card-${message.id}`}
          className="gs-ring-hairline overflow-hidden rounded-[10px] bg-[var(--surface,var(--gs-surface-elevated))]"
        >
          <div className="gs-hairline-b flex items-center justify-between gap-2 px-3 py-1.5 text-[11px]">
            <span className="min-w-0 truncate font-mono font-semibold text-[var(--foreground,var(--gs-text-strong))]">
              DIFF · {filePath ? splitDiffFilePath(filePath).name || filePath : "变更审阅"}
            </span>
            {(additions !== null || deletions !== null) ? (
              <span className="shrink-0 font-mono text-[11px] font-medium tabular-nums">
                {additions !== null ? (
                  <span className="text-[var(--success,var(--gs-success))]">+{additions}</span>
                ) : null}
                {additions !== null && deletions !== null ? " " : null}
                {deletions !== null ? (
                  <span className="text-[var(--destructive,var(--gs-danger))]">-{deletions}</span>
                ) : null}
              </span>
            ) : null}
          </div>

          {diffLines.length > 0 ? (
            <div className="space-y-0.5 px-2.5 py-2 font-mono text-[11px] leading-5">
              {diffLines.map((line, idx) => (
                <div
                  key={idx}
                  className={`truncate rounded-[4px] px-2.5 ${
                    line.kind === "add"
                      ? "gs-comm-diff-add"
                      : line.kind === "del"
                        ? "gs-comm-diff-del"
                        : "text-[var(--muted-foreground,var(--gs-text-muted))]"
                  }`}
                >
                  {line.text}
                </div>
              ))}
            </div>
          ) : (
            <div className="px-3 py-2 text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
              <ChatAutolinkText
                text={readString(payload, ["summary"]) || "可打开辅助面板查看完整变更或任务报告。"}
                mentions={msgMentions}
                members={members}
                onMentionClick={onMentionClick}
              />
            </div>
          )}

          {actionError ? (
            <div
              role="alert"
              className="gs-hairline-t px-3 py-1.5 text-[11px] text-[var(--destructive,var(--gs-danger))]"
            >
              {actionError}
            </div>
          ) : null}

          <div className="gs-hairline-t flex flex-wrap items-center gap-1.5 px-3 py-2">
            {ticketId && !resolvedState ? (
              <>
                <Button
                  variant="primary"
                  size="sm"
                  testId={`org-msg-merge-approve-${message.id}`}
                  disabled={busyAction !== null}
                  loading={busyAction === "approve"}
                  onClick={() => void handleMergeAction("approve")}
                >
                  批准合入
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  testId={`org-msg-merge-discard-${message.id}`}
                  disabled={busyAction !== null}
                  loading={busyAction === "discard"}
                  onClick={() => void handleMergeAction("discard")}
                >
                  退回修改
                </Button>
              </>
            ) : resolvedState ? (
              <span
                className={`inline-flex items-center gap-1.5 text-[11px] font-medium ${
                  resolvedState === "approved"
                    ? "text-[var(--success,var(--gs-success))]"
                    : "text-[var(--muted-foreground,var(--gs-text-muted))]"
                }`}
              >
                <StatusDot tone={resolvedState === "approved" ? "success" : "neutral"} size={6} />
                <span>{resolvedState === "approved" ? "已批准合入" : "已退回修改"}</span>
              </span>
            ) : null}

            {taskId && filePath ? (
              <Button
                variant="ghost"
                size="sm"
                testId={`org-msg-open-diff-${message.id}`}
                onClick={() => openDiff(taskId, filePath)}
                className="gs-comm-link"
              >
                在辅助面板看完整 Diff ›
              </Button>
            ) : taskId ? (
              <Button
                variant="ghost"
                size="sm"
                testId={`org-msg-open-report-${message.id}`}
                onClick={() => openReport(taskId)}
                className="gs-comm-link"
              >
                打开任务报告 ›
              </Button>
            ) : !ticketId ? (
              <span className="text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                暂无可审批工单，请前往任务报告核查
              </span>
            ) : null}
          </div>
        </div>
      ) : null}

      {hasWorkItemCard && workItemId ? (
        <button
          type="button"
          data-testid={`org-msg-work-item-${message.id}`}
          onClick={() => openWorkItem(workItemId)}
          className="gs-ring-hairline flex min-h-[44px] w-full items-center justify-between gap-3 rounded-[10px] bg-[var(--surface,var(--gs-surface-elevated))] px-3 py-2.5 text-left transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
        >
          <div className="min-w-0 flex-1 space-y-0.5">
            <div className="flex items-center gap-2 text-[12px] font-semibold text-[var(--foreground,var(--gs-text-strong))]">
              <StatusDot tone={statusToTone(readString(payload, ["itemStatus"]))} size={6} />
              <span className="truncate">
                {readString(payload, ["itemKey"]) ? `${readString(payload, ["itemKey"])} · ` : ""}
                {readString(payload, ["itemTitle"]) || message.subject || "关联工作项"}
              </span>
            </div>
            {(readString(payload, ["summary"]) || readString(payload, ["itemStatus"])) ? (
              <div className="truncate text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                {readString(payload, ["summary"]) ? (
                  <ChatAutolinkText
                    text={readString(payload, ["summary"])!}
                    mentions={msgMentions}
                    members={members}
                    onMentionClick={onMentionClick}
                  />
                ) : (
                  `状态：${formatStatusZh(readString(payload, ["itemStatus"]))}`
                )}
              </div>
            ) : null}
          </div>
          <span className="gs-comm-link shrink-0 text-[11px] font-medium">
            打开详情 ›
          </span>
        </button>
      ) : null}

      {hasReportCard && taskId ? (
        <button
          type="button"
          data-testid={`org-msg-report-card-${message.id}`}
          onClick={() => openReport(taskId)}
          className="gs-ring-hairline flex min-h-[44px] w-full items-center justify-between gap-3 rounded-[10px] bg-[var(--surface,var(--gs-surface-elevated))] px-3 py-2 text-left transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
        >
          <div className="min-w-0 flex-1">
            <div className="truncate text-[12px] font-medium text-[var(--foreground,var(--gs-text-strong))]">
              {readString(payload, ["title"]) || message.subject || "任务报告"}
            </div>
            {readString(payload, ["summary"]) ? (
              <div className="truncate text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                <ChatAutolinkText
                  text={readString(payload, ["summary"])!}
                  mentions={msgMentions}
                  members={members}
                  onMentionClick={onMentionClick}
                />
              </div>
            ) : null}
          </div>
          <span className="gs-comm-link shrink-0 text-[11px] font-medium">
            打开任务报告 ›
          </span>
        </button>
      ) : null}

      {artifactObj ? (
        <div
          data-testid={`org-msg-artifact-${message.id}`}
          className="gs-ring-hairline flex w-full items-center justify-between gap-2 rounded-[8px] bg-[var(--surface,var(--gs-surface-elevated))] px-3 py-2 text-[11px]"
        >
          <span className="flex min-w-0 items-center gap-2 text-[var(--foreground,var(--gs-text-secondary))]">
            <StatusDot tone="success" size={6} />
            <span className="truncate">
              关联产物：{readString(artifactObj, ["label", "name", "filePath"]) || "已生成产物"}
            </span>
          </span>
          {(readString(artifactObj, ["taskId"]) && readString(artifactObj, ["filePath"])) ? (
            <button
              type="button"
              onClick={() =>
                openDiff(
                  readString(artifactObj, ["taskId"])!,
                  readString(artifactObj, ["filePath"])!,
                )
              }
              className="gs-comm-link shrink-0 font-medium hover:underline"
            >
              查看 ›
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

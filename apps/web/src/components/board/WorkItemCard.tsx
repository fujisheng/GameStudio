import { useState } from "react";
import {
  isBotMemberKind,
  type OrgMemberSummary,
  type WorkItem,
  type WorkItemStatus,
} from "@gamestudio/protocol";
import type { WorkerJob } from "../../lib/api";
import {
  formatMemberDisplayLabel,
  looksLikeRawMemberId,
} from "../../lib/member-display";
import { StudioIcon } from "../icons";
import { MemberAvatar } from "../MemberAvatar";
import { Badge } from "../ui/Badge";
import { HighlightedText } from "../v3/board/BoardFilterBar";
import { formatWorkItemKey, isFocusWorkItem } from "../../lib/v3/key-tasks";

export interface WorkItemCardProps {
  item: WorkItem;
  linkedJobs?: WorkerJob[];
  currentMemberId?: string | null;
  searchQuery?: string;
  onOpen: (itemId: string) => void;
  onClaim?: (item: WorkItem) => void;
  onComplete?: (item: WorkItem) => void;
  onArchive?: (item: WorkItem) => void;
  onOpenJob?: (job: WorkerJob) => void;
  draggable?: boolean;
  onDragStart?: (e: React.DragEvent, item: WorkItem) => void;
}

const PRIORITY_BADGE: Record<string, string> = {
  p0: "bg-[var(--gs-danger-soft)] text-[var(--gs-danger)]",
  p1: "bg-[var(--gs-warning-soft)] text-[var(--gs-warning)]",
  p2: "bg-[var(--gs-surface-subtle)] text-[var(--gs-text-muted)]",
  p3: "bg-[var(--gs-surface-subtle)] text-[var(--gs-text-muted)]",
};

const STATUS_LABELS: Record<WorkItemStatus, string> = {
  planned: "待办",
  in_progress: "进行中",
  waiting: "等待外部",
  needs_you: "待拍板",
  blocked: "受阻",
  done: "已完成",
  canceled: "已取消",
};

function readAvatarString(
  avatar: Record<string, unknown> | null | undefined,
  keys: readonly string[],
): string | null {
  if (!avatar || typeof avatar !== "object") return null;
  for (const key of keys) {
    const v = avatar[key];
    if (typeof v === "string" && v.trim()) return v.trim();
  }
  return null;
}

export function MemberMicroBadge({
  member,
  memberId,
  roleHint,
  isCurrentUser = false,
  fallbackLabel = "未知成员",
}: {
  member: OrgMemberSummary | null | undefined;
  memberId?: string | null;
  roleHint?: string;
  isCurrentUser?: boolean;
  fallbackLabel?: string;
}) {
  if (!member) {
    if (!memberId?.trim()) return null;
    return (
      <span
        className="inline-flex items-center gap-1 text-[11px] text-[var(--gs-text-muted)] max-w-[120px] min-w-0"
        title={roleHint ? `${roleHint}：${fallbackLabel}` : fallbackLabel}
      >
        <span className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] text-[9px] font-medium text-[var(--gs-text-muted)]">
          ?
        </span>
        <span className="truncate">{fallbackLabel}</span>
      </span>
    );
  }
  const isBot = isBotMemberKind(member.kind);
  const rawName = member.displayName?.trim() ?? "";
  const safeBaseName =
    rawName && !looksLikeRawMemberId(rawName) ? rawName : fallbackLabel;
  const label = isBot
    ? safeBaseName
    : formatMemberDisplayLabel(safeBaseName, isCurrentUser);
  const avatarId = readAvatarString(member.avatar, ["avatarId", "presetId"]);
  const avatarUrl = readAvatarString(member.avatar, ["customUrl", "avatarUrl", "url"]);
  return (
    <span
      className="inline-flex items-center gap-1 text-[11px] text-[var(--gs-text-secondary)] max-w-[140px] min-w-0"
      title={roleHint ? `${roleHint}：${label}` : label}
    >
      <MemberAvatar
        kind={isBot ? "bot" : "human"}
        avatarId={avatarId}
        avatarUrl={avatarUrl}
        displayName={label}
        size="xs"
        className="shrink-0"
      />
      <span className="truncate">{label}</span>
    </span>
  );
}

function formatDueShort(dueAt: number | null): string | null {
  if (!dueAt) return null;
  const d = new Date(dueAt);
  return `${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function visibleWorkItemLabels(labels: readonly string[] | undefined): string[] {
  if (!Array.isArray(labels)) return [];
  return labels.filter((raw) => {
    const trimmed = raw.trim();
    if (!trimmed) return false;
    if (trimmed === "ui-v3-demo") return false;
    if (trimmed.startsWith("ref:")) return false;
    return true;
  });
}

export function WorkItemCard({
  item,
  linkedJobs = [],
  currentMemberId,
  searchQuery,
  onOpen,
  onClaim,
  onComplete,
  onArchive,
  onOpenJob,
  draggable = false,
  onDragStart,
}: WorkItemCardProps) {
  const [ticketsExpanded, setTicketsExpanded] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);

  const isClosed = item.status === "done" || item.status === "canceled";
  const overdue = Boolean(item.healthFlags?.includes("overdue"));
  const atRisk = Boolean(item.healthFlags?.includes("at_risk"));
  const dueLabel = formatDueShort(item.dueAt);
  const displayLabels = visibleWorkItemLabels(item.labels);
  const focusItem = isFocusWorkItem(item);
  const activeJobCount = linkedJobs.filter(
    (j) => j.status === "running" || j.status === "starting",
  ).length;
  const checklistTotal = item.checklistTotal ?? 0;
  const checklistDone = item.checklistDone ?? 0;

  return (
    <article
      data-testid={`kanban-work-item-card-${item.id}`}
      draggable={draggable}
      onDragStart={(e) => onDragStart?.(e, item)}
      className="group relative rounded-[10px] border border-[var(--gs-border)] bg-[var(--gs-card,var(--gs-surface-elevated))] p-3 transition-colors hover:border-[var(--gs-border-strong)]"
    >
      <div className="flex items-start justify-between gap-2">
        <button
          type="button"
          onClick={() => onOpen(item.id)}
          className="min-w-0 flex-1 text-left"
        >
          <div className="mb-1 flex flex-wrap items-center gap-1">
            <span className="font-mono text-[10.5px] tabular-nums text-[var(--gs-text-muted)]">
              {formatWorkItemKey(item)}
            </span>
            <span
              className={`rounded px-1 py-0.5 text-[10px] font-medium uppercase ${
                PRIORITY_BADGE[item.priority] ?? PRIORITY_BADGE.p2
              }`}
            >
              {item.priority}
            </span>
            {focusItem && <Badge tone="accent">重点</Badge>}
            {item.isMilestone && (
              <span className="rounded bg-[var(--gs-accent-soft)] px-1 py-0.5 text-[10px] text-[var(--gs-accent-text,var(--gs-accent))]">
                里程碑
              </span>
            )}
            {item.itemType !== "task" && !item.isMilestone ? (
              <span className="truncate text-[10px] text-[var(--gs-text-subtle)]">
                {item.itemType}
              </span>
            ) : null}
          </div>
          <div
            className={`line-clamp-2 text-[13px] font-medium leading-snug ${
              isClosed
                ? "text-[var(--gs-text-muted)] line-through"
                : "text-[var(--gs-text-strong)]"
            }`}
          >
            <HighlightedText text={item.title} query={searchQuery} />
          </div>
          {displayLabels.length > 0 && (
            <div className="mt-1.5 flex flex-wrap gap-1">
              {displayLabels
                .filter((lb) => lb.trim().toLowerCase() !== "重点" && lb.trim().toLowerCase() !== "focus")
                .slice(0, 2)
                .map((lb) => (
                  <span
                    key={lb}
                    className="max-w-[120px] truncate rounded bg-[var(--gs-surface-subtle)] px-1.5 py-0.5 text-[10px] text-[var(--gs-text-muted)]"
                  >
                    {lb}
                  </span>
                ))}
            </div>
          )}
        </button>

        <div className="relative shrink-0">
          <button
            type="button"
            aria-label="任务操作菜单"
            onClick={(e) => {
              e.stopPropagation();
              setMenuOpen((v) => !v);
            }}
            className="rounded-md p-1 text-[var(--gs-text-muted)] hover:bg-[var(--gs-surface-subtle)] hover:text-[var(--gs-text)]"
          >
            <StudioIcon name="more-horizontal" className="h-3.5 w-3.5" />
          </button>
          {menuOpen && (
            <div
              role="menu"
              onMouseLeave={() => setMenuOpen(false)}
              className="absolute right-0 top-7 z-20 min-w-[120px] rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface)] py-1"
            >
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMenuOpen(false);
                  onOpen(item.id);
                }}
                className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs text-[var(--gs-text)] hover:bg-[var(--gs-surface-subtle)]"
              >
                <StudioIcon name="eye" className="h-3.5 w-3.5" />
                查看详情
              </button>
              {!isClosed && onComplete && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMenuOpen(false);
                    onComplete(item);
                  }}
                  className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs text-[var(--gs-text)] hover:bg-[var(--gs-surface-subtle)]"
                >
                  <StudioIcon name="check-circle" className="h-3.5 w-3.5" />
                  标记完成
                </button>
              )}
              {onArchive && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMenuOpen(false);
                    onArchive(item);
                  }}
                  className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs text-[var(--gs-danger)] hover:bg-[var(--gs-danger-soft)]"
                >
                  <StudioIcon name="archive" className="h-3.5 w-3.5" />
                  归档
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Meta row: assignee/claim, due date, checklist, progress */}
      <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <div className="flex items-center gap-2 min-w-0">
          {item.assignee || item.assigneeMemberId ? (
            <MemberMicroBadge
              member={item.assignee}
              memberId={item.assigneeMemberId}
              isCurrentUser={Boolean(
                currentMemberId && item.assigneeMemberId === currentMemberId,
              )}
              roleHint="执行"
            />
          ) : onClaim && !isClosed ? (
            <button
              type="button"
              data-testid={`work-item-claim-${item.id}`}
              onClick={(e) => {
                e.stopPropagation();
                onClaim(item);
              }}
              className="rounded-md border border-[var(--gs-border-strong)] bg-[var(--gs-surface-subtle)] px-2 py-0.5 text-[11px] font-medium text-[var(--gs-text)] hover:bg-[var(--gs-surface-subtle)]"
            >
              认领
            </button>
          ) : (
            <MemberMicroBadge
              member={item.owner}
              memberId={item.ownerMemberId}
              isCurrentUser={Boolean(
                currentMemberId && item.ownerMemberId === currentMemberId,
              )}
              roleHint="负责"
            />
          )}
          {item.status === "needs_you" && (
            <span className="rounded bg-[var(--gs-warning-soft)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--gs-warning)]">
              待拍板
            </span>
          )}
          {item.status === "blocked" && (
            <span className="rounded bg-[var(--gs-danger-soft)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--gs-danger)]">
              受阻
            </span>
          )}
        </div>

        <div className="flex items-center gap-2 text-[10px] text-[var(--gs-text-muted)] tabular-nums">
          {checklistTotal > 0 && (
            <span>
              ✓ {checklistDone}/{checklistTotal}
            </span>
          )}
          {dueLabel && (
            <span
              className={
                overdue
                  ? "font-medium text-[var(--gs-danger)]"
                  : atRisk
                    ? "font-medium text-[var(--gs-warning)]"
                    : ""
              }
            >
              {overdue ? "逾期 " : "截止 "}
              {dueLabel}
            </span>
          )}
          {!isClosed && onComplete && linkedJobs.length === 0 && (
            <button
              type="button"
              data-testid={`work-item-complete-${item.id}`}
              onClick={(e) => {
                e.stopPropagation();
                onComplete(item);
              }}
              className="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[10px] text-[var(--gs-text-secondary)] hover:bg-[var(--gs-surface-subtle)] hover:text-[var(--gs-success)]"
              title="标记完成"
            >
              <StudioIcon name="check" className="h-3 w-3" />
              完成
            </button>
          )}
        </div>
      </div>

      {/* Thin progress bar when progress > 0 */}
      {item.progressPct > 0 && item.progressPct < 100 && (
        <div className="mt-2 h-1 w-full overflow-hidden rounded-full bg-[var(--gs-surface-subtle)]">
          <div
            className="h-full rounded-full bg-[var(--gs-accent)] transition-all"
            style={{ width: `${Math.min(100, item.progressPct)}%` }}
          />
        </div>
      )}

      {/* Embedded CLI execution rows (OD-3: zero duplicate cards) */}
      {linkedJobs.length > 0 && (
        <div className="mt-2.5 border-t border-[var(--gs-border)] pt-2">
          <button
            type="button"
            data-testid={`work-item-toggle-tickets-${item.id}`}
            onClick={(e) => {
              e.stopPropagation();
              setTicketsExpanded((v) => !v);
            }}
            className="flex w-full items-center justify-between text-[11px] text-[var(--gs-text-secondary)] hover:text-[var(--gs-text)]"
          >
            <span className="inline-flex items-center gap-1.5">
              {activeJobCount > 0 && (
                <span className="gs-dot-breathe h-1.5 w-1.5 rounded-full bg-[var(--gs-success)]" />
              )}
              <StudioIcon name="terminal" className="h-3 w-3" />
              <span>
                {linkedJobs.length} 条执行工单
                {activeJobCount > 0 ? ` · ${activeJobCount} 运行中` : ""}
              </span>
            </span>
            <StudioIcon
              name={ticketsExpanded ? "chevron-down" : "chevron-right"}
              className="h-3 w-3"
            />
          </button>

          {ticketsExpanded && (
            <div className="mt-1.5 space-y-1">
              {linkedJobs.map((job) => {
                const isRunning = job.status === "running" || job.status === "starting";
                return (
                  <button
                    key={job.id}
                    type="button"
                    data-testid={`embedded-ticket-row-${job.id}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      onOpenJob?.(job);
                    }}
                    className="flex w-full items-center justify-between gap-2 rounded-md border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] px-2 py-1 text-left text-[11px] hover:bg-[var(--gs-surface-subtle)]"
                  >
                    <span className="flex items-center gap-1.5 min-w-0">
                      {isRunning ? (
                        <span className="gs-dot-breathe h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--gs-success)]" />
                      ) : (
                        <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--gs-text-muted)]" />
                      )}
                      <span className="truncate text-[var(--gs-text)]">{job.taskTitle}</span>
                    </span>
                    <span className="shrink-0 text-[10px] text-[var(--gs-text-muted)]">
                      {job.status}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}

      {item.waitingNote && item.status === "waiting" && (
        <div className="mt-1.5 truncate text-[10px] text-[var(--gs-text-muted)]">
          {STATUS_LABELS.waiting}：{item.waitingNote}
        </div>
      )}
    </article>
  );
}

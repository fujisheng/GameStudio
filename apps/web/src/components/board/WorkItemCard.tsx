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
        <span data-testid="work-item-member-name" className="truncate">{fallbackLabel}</span>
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
      <span data-testid="work-item-member-name" className="truncate">{label}</span>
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
  const singleChip =
    item.phaseName?.trim() ||
    displayLabels.find(
      (lb) => lb.trim().toLowerCase() !== "重点" && lb.trim().toLowerCase() !== "focus",
    ) ||
    null;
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
      className="gs-v2-board-card gs-squircle group relative flex flex-col gap-1.5"
    >
      {/* Row 1: Priority bars + key + running/focus pill + hover menu */}
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => onOpen(item.id)}
          className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
        >
          <span
            data-priority={item.priority}
            aria-label={`优先级 ${item.priority.toUpperCase()}`}
            className="gs-v2-prio-bar"
          >
            <i />
            <i />
            <i />
          </span>
          <span className="shrink-0 font-mono text-[11px] leading-[15px] tabular-nums text-[var(--muted-foreground,var(--gs-text-muted))]">
            {formatWorkItemKey(item)}
          </span>
          {activeJobCount > 0 && (
            <span className="inline-flex shrink-0 items-center gap-1 text-[11px] leading-[15px] text-[var(--muted-foreground,var(--gs-text-muted))]">
              <span
                aria-hidden="true"
                className="gs-dot-breathe h-1.5 w-1.5 rounded-full bg-[var(--status-in-progress,var(--gs-warning))]"
              />
              <span>运行中</span>
            </span>
          )}
          {focusItem && activeJobCount === 0 && <Badge tone="accent">重点</Badge>}
          {item.isMilestone && (
            <span className="shrink-0 rounded-[4px] bg-[var(--brand-soft,var(--gs-accent-soft))] px-1.5 py-0 text-[11px] leading-[15px] text-[var(--brand,var(--gs-accent-text))]">
              里程碑
            </span>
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
            className="rounded-[6px] p-0.5 text-[var(--faint-foreground,var(--gs-text-muted))] opacity-70 transition hover:bg-[var(--surface-hover,var(--gs-surface-subtle))] hover:text-[var(--foreground,var(--gs-text))] group-hover:opacity-100"
          >
            <StudioIcon name="more-horizontal" className="h-3.5 w-3.5" />
          </button>
          {menuOpen && (
            <div
              role="menu"
              onMouseLeave={() => setMenuOpen(false)}
              className="gs-v2-board-menu gs-squircle absolute right-0 top-6 z-20 min-w-[128px] space-y-0.5"
            >
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMenuOpen(false);
                  onOpen(item.id);
                }}
                className="flex w-full items-center gap-2 rounded-[6px] px-2.5 py-1.5 text-left text-[12px] text-[var(--foreground,var(--gs-text))] hover:bg-[var(--surface-hover,var(--gs-surface-subtle))]"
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
                  className="flex w-full items-center gap-2 rounded-[6px] px-2.5 py-1.5 text-left text-[12px] text-[var(--foreground,var(--gs-text))] hover:bg-[var(--surface-hover,var(--gs-surface-subtle))]"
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
                  className="flex w-full items-center gap-2 rounded-[6px] px-2.5 py-1.5 text-left text-[12px] text-[var(--destructive,var(--gs-danger))] hover:bg-[var(--destructive-soft,var(--gs-danger-soft))]"
                >
                  <StudioIcon name="archive" className="h-3.5 w-3.5" />
                  归档
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Row 2: Title */}
      <button
        type="button"
        onClick={() => onOpen(item.id)}
        className="w-full min-w-0 text-left"
      >
        <div
          className={`line-clamp-2 text-[13px] font-medium leading-[18px] ${
            isClosed
              ? "text-[var(--muted-foreground,var(--gs-text-muted))] line-through"
              : "text-[var(--foreground,var(--gs-text-strong))]"
          }`}
        >
          <HighlightedText text={item.title} query={searchQuery} />
        </div>
      </button>

      {/* Row 3: Milestone / phase / label chip */}
      {singleChip && (
        <div
          data-testid={`work-item-chip-row-${item.id}`}
          className="flex min-w-0 items-center gap-1.5"
        >
          <span
            title={singleChip}
            className="inline-block max-w-full truncate rounded-full bg-[var(--muted-fill,var(--gs-surface-subtle))] px-1.5 py-0 text-[11px] leading-[15px] text-[var(--muted-foreground,var(--gs-text-muted))]"
          >
            {singleChip}
          </span>
        </div>
      )}

      {/* Row 4: Assignee/claim + compact progress/due/complete metadata */}
      <div
        data-testid={`work-item-meta-row-${item.id}`}
        className="flex items-center justify-between gap-2 pt-0.5 text-[11px] leading-[15px]"
      >
        <div className="flex min-w-0 flex-1 items-center gap-1.5">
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
              className="gs-ring-hairline shrink-0 whitespace-nowrap rounded-[6px] bg-[var(--muted-fill,var(--gs-surface-subtle))] px-2 py-0.5 text-[11px] font-medium text-[var(--foreground,var(--gs-text))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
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
        </div>

        <div className="flex shrink-0 items-center gap-1.5 text-[11px] leading-[15px] tabular-nums text-[var(--faint-foreground,var(--gs-text-muted))]">
          {checklistTotal > 0 && (
            <span>
              ✓ {checklistDone}/{checklistTotal}
            </span>
          )}
          {dueLabel && checklistTotal === 0 && (
            <span
              className={
                overdue
                  ? "font-medium text-[var(--destructive,var(--gs-danger))]"
                  : atRisk
                    ? "font-medium text-[var(--warning,var(--gs-warning))]"
                    : ""
              }
            >
              {overdue ? "逾期 " : ""}
              {dueLabel}
            </span>
          )}
          {!dueLabel && checklistTotal === 0 && item.progressPct > 0 && item.progressPct < 100 && (
            <span>{Math.min(100, item.progressPct)}%</span>
          )}
          {!isClosed && onComplete && linkedJobs.length === 0 && (
            <button
              type="button"
              data-testid={`work-item-complete-${item.id}`}
              onClick={(e) => {
                e.stopPropagation();
                onComplete(item);
              }}
              className="inline-flex items-center gap-0.5 rounded-[5px] px-1 py-0.5 text-[11px] text-[var(--muted-foreground,var(--gs-text-secondary))] hover:bg-[var(--surface-hover,var(--gs-surface-subtle))] hover:text-[var(--success,var(--gs-success))]"
              title="标记完成"
            >
              <StudioIcon name="check" className="h-3 w-3" />
              <span>完成</span>
            </button>
          )}
        </div>
      </div>

      {/* Embedded CLI execution rows (OD-3: zero duplicate cards) */}
      {linkedJobs.length > 0 && (
        <div className="gs-hairline-t mt-0.5 pt-1.5">
          <button
            type="button"
            data-testid={`work-item-toggle-tickets-${item.id}`}
            onClick={(e) => {
              e.stopPropagation();
              setTicketsExpanded((v) => !v);
            }}
            className="flex w-full items-center justify-between text-[11px] leading-[15px] text-[var(--muted-foreground,var(--gs-text-secondary))] hover:text-[var(--foreground,var(--gs-text))]"
          >
            <span className="inline-flex items-center gap-1.5">
              {activeJobCount > 0 && (
                <span className="gs-dot-breathe h-1.5 w-1.5 rounded-full bg-[var(--status-in-progress,var(--gs-warning))]" />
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
            <div className="mt-1 space-y-1">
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
                    className="gs-ring-hairline flex w-full items-center justify-between gap-2 rounded-[6px] bg-[var(--page-canvas,var(--gs-surface-subtle))] px-2 py-1 text-left text-[11px] leading-[15px] hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
                  >
                    <span className="flex min-w-0 items-center gap-1.5">
                      {isRunning ? (
                        <span className="gs-dot-breathe h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--status-in-progress,var(--gs-warning))]" />
                      ) : (
                        <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--faint-foreground,var(--gs-text-muted))]" />
                      )}
                      <span className="truncate text-[var(--foreground,var(--gs-text))]">{job.taskTitle}</span>
                    </span>
                    <span className="shrink-0 text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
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
        <div className="truncate text-[11px] leading-[15px] text-[var(--muted-foreground,var(--gs-text-muted))]">
          {STATUS_LABELS.waiting}：{item.waitingNote}
        </div>
      )}
    </article>
  );
}

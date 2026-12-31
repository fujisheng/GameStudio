import { useRef, useState } from "react";
import {
  computeEffectiveTaskProgress,
  deriveTaskLifecycleStage,
  isBotMemberKind,
  type OrgMemberSummary,
  type TaskLifecycleStage,
  type WorkItem,
  type WorkItemPriority,
  type WorkItemStatus,
} from "@gamestudio/protocol";
import type { WorkerJob } from "../../lib/api";
import {
  formatMemberDisplayLabel,
  looksLikeRawMemberId,
} from "../../lib/member-display";
import {
  getPureExecutionStateLabel,
  getSessionPurposeLabel,
  getWorkItemSessionProgressSummary,
  isSessionsDoneAwaitingBotReview,
} from "../../lib/session-lineage-ui";
import { formatWorkItemKey } from "../../lib/v3/key-tasks";
import { resolveWorkItemAssigneeDisplay } from "../../lib/work-item-assignee";
import { StudioIcon } from "../icons";
import { MemberAvatar } from "../MemberAvatar";
import { HighlightedText } from "../ui/HighlightedText";
import { Menu, type MenuItem } from "../ui/Menu";
import { StudioTooltip } from "../ui/StudioTooltip";
import { TaskStatusRingIcon } from "../v3/shared/TaskStatusRingIcon";
import "../../styles/work-detail-v5.css";

export interface WorkItemCardProps {
  item: WorkItem;
  projectName?: string;
  linkedJobs?: WorkerJob[];
  currentMemberId?: string | null;
  searchQuery?: string;
  onOpen: (itemId: string) => void;
  onOpenInDock?: (itemId: string) => void;
  onOpenReport?: (itemId: string) => void;
  onFocusNeedsYou?: (itemId: string) => void;
  onClaim?: (item: WorkItem) => void;
  onComplete?: (item: WorkItem) => void;
  onArchive?: (item: WorkItem) => void;
  onStatusChange?: (item: WorkItem, nextStatus: WorkItemStatus) => void;
  onStageChange?: (
    item: WorkItem,
    nextStatus: WorkItemStatus,
    nextStage: TaskLifecycleStage,
  ) => void;
  onOpenJob?: (job: WorkerJob) => void;
  onQuickDispatch?: (item: WorkItem) => void;
  onOpenDiscussion?: (item: WorkItem) => void;
  draggable?: boolean;
  onDragStart?: (e: React.DragEvent, item: WorkItem) => void;
}

const PRIORITY_META: Record<
  WorkItemPriority,
  { label: string; tooltip: string; className: string }
> = {
  p0: {
    label: "P0",
    tooltip: "优先级：紧急 (P0)",
    className: "font-semibold text-[var(--destructive,var(--gs-danger))]",
  },
  p1: {
    label: "P1",
    tooltip: "优先级：高 (P1)",
    className: "font-semibold text-[var(--priority-high,var(--gs-warning))]",
  },
  p2: {
    label: "P2",
    tooltip: "优先级：中 (P2)",
    className: "font-medium text-[var(--muted-foreground,var(--gs-text-muted))]",
  },
  p3: {
    label: "P3",
    tooltip: "优先级：低 (P3)",
    className: "font-normal text-[var(--faint-foreground,var(--gs-text-subtle))]",
  },
};

/**
 * Owner 拍板：无边框等宽微字优先级（取代晦涩三格信号条）。
 * - P0：柔红
 * - P1：柔琥珀
 * - P2 / P3：在看板卡片上传 omitNormal 默认省略，列表视图弱灰显示。
 */
export function PriorityMicroText({
  priority,
  omitNormal = false,
  className = "",
}: {
  priority: WorkItemPriority | string;
  omitNormal?: boolean;
  className?: string;
}) {
  const key = (priority?.toLowerCase() ?? "p2") as WorkItemPriority;
  if (omitNormal && (key === "p2" || key === "p3")) {
    return null;
  }
  const meta = PRIORITY_META[key] ?? PRIORITY_META.p2;
  return (
    <StudioTooltip content={meta.tooltip} placement="top">
      <span
        data-testid="work-item-priority-label"
        data-priority={key}
        aria-label={meta.tooltip}
        className={`inline-flex shrink-0 items-center font-mono text-[11px] leading-[15px] tracking-tight tabular-nums ${meta.className} ${className}`.trim()}
      >
        {meta.label}
      </span>
    </StudioTooltip>
  );
}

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
        className="inline-flex min-w-0 max-w-full flex-1 items-center gap-1.5 text-[11px] leading-[15px] text-[var(--muted-foreground,var(--gs-text-muted))]"
        title={roleHint ? `${roleHint}：${fallbackLabel}` : fallbackLabel}
      >
        <span className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-[var(--muted-fill,var(--gs-surface-subtle))] text-[11px] font-medium leading-none text-[var(--muted-foreground,var(--gs-text-muted))]">
          ?
        </span>
        <span data-testid="work-item-member-name" className="min-w-0 truncate">
          {fallbackLabel}
        </span>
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
      className="inline-flex min-w-0 max-w-full flex-1 items-center gap-1.5 text-[11px] leading-[15px] text-[var(--muted-foreground,var(--gs-text-secondary))]"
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
      <span data-testid="work-item-member-name" className="min-w-0 truncate">
        {label}
      </span>
    </span>
  );
}

function formatDueShort(dueAt: number | null): string | null {
  if (!dueAt) return null;
  const d = new Date(dueAt);
  return `${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

const STAGE_MENU_OPTIONS: ReadonlyArray<{
  key: string;
  label: string;
  status: WorkItemStatus;
  stage: TaskLifecycleStage;
}> = [
  { key: "backlog", label: "待办", status: "planned", stage: "backlog" },
  { key: "executing", label: "进行中", status: "in_progress", stage: "executing" },
  { key: "reviewing", label: "待审阅", status: "in_progress", stage: "reviewing" },
];

export function WorkItemCard({
  item,
  projectName,
  linkedJobs = [],
  currentMemberId,
  searchQuery,
  onOpen,
  onOpenInDock,
  onOpenReport,
  onFocusNeedsYou,
  onClaim,
  onComplete,
  onArchive,
  onStatusChange,
  onStageChange,
  onOpenJob,
  onQuickDispatch,
  onOpenDiscussion,
  draggable = false,
  onDragStart,
}: WorkItemCardProps) {
  const [ticketsExpanded, setTicketsExpanded] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuBtnRef = useRef<HTMLButtonElement | null>(null);

  const derived = deriveTaskLifecycleStage({
    status: item.status,
    lifecycleStage: item.lifecycleStage,
    actualStartAt: item.actualStartAt,
    archivedAt: item.archivedAt,
    needsYouPayload: item.needsYouPayload,
    linkedTickets:
      item.linkedTickets && item.linkedTickets.length > 0
        ? item.linkedTickets
        : linkedJobs.map((j) => ({
            status: j.status,
            ticketStatus: j.ticketStatus ?? null,
            dependencyBlocked: j.blockedReason ?? null,
          })),
    hasPlan: item.hasPlan,
    explorePlanIds: item.explorePlanIds,
    reportCount: item.reportCount,
  });

  const isClosed = derived.stage === "completed";
  const overdue = Boolean(item.healthFlags?.includes("overdue"));
  const atRisk = Boolean(item.healthFlags?.includes("at_risk"));
  const dueLabel = formatDueShort(item.dueAt);
  const sessionProgress = getWorkItemSessionProgressSummary(item, linkedJobs);
  const awaitingBotReview = isSessionsDoneAwaitingBotReview(item, derived.stage, linkedJobs);
  const activeJobCount = sessionProgress.running;
  const displaySessions = (() => {
    const byId = new Map<
      string,
      {
        id: string;
        title: string;
        status: string;
        ticketStatus?: string | null;
        roleLabel?: string | null;
        sessionPurpose?: WorkerJob["sessionPurpose"];
        job?: WorkerJob;
      }
    >();
    for (const j of linkedJobs) {
      byId.set(j.id, {
        id: j.id,
        title: j.taskTitle,
        status: j.status,
        ticketStatus: j.ticketStatus ?? null,
        roleLabel: j.roleLabel,
        sessionPurpose: j.sessionPurpose ?? null,
        job: j,
      });
    }
    for (const t of item.linkedTickets ?? []) {
      const existing = byId.get(t.id);
      if (existing) {
        if (!existing.sessionPurpose && t.sessionPurpose) {
          existing.sessionPurpose = t.sessionPurpose;
        }
        if (!existing.ticketStatus && t.ticketStatus) {
          existing.ticketStatus = t.ticketStatus;
        }
      } else {
        byId.set(t.id, {
          id: t.id,
          title: t.title,
          status: t.status,
          ticketStatus: t.ticketStatus ?? null,
          roleLabel: t.roleLabel,
          sessionPurpose: t.sessionPurpose ?? null,
        });
      }
    }
    return Array.from(byId.values());
  })();
  const checklistTotal = item.checklistTotal ?? 0;
  const checklistDone = item.checklistDone ?? 0;
  const reportCount = item.reportCount ?? 0;
  const effectiveProgress = computeEffectiveTaskProgress({
    status:
      derived.exception === "blocked" || derived.exception === "failed"
        ? "blocked"
        : derived.stage === "completed"
          ? "done"
          : item.status,
    lifecycleStage: derived.stage,
    progressPct: item.effectiveProgress ?? item.progressPct,
    totalSubtasks: item.childCount ?? 0,
    doneSubtasks: item.childDoneCount ?? 0,
    totalTickets: sessionProgress.total,
    doneTickets: sessionProgress.completed,
    checklistTotal,
    checklistDone,
  });
  const ringStatus =
    derived.exception === "blocked" || derived.exception === "failed"
      ? "blocked"
      : derived.needsYou
        ? "reviewing"
        : item.status;
  const isUnassigned = !item.assignee && !item.assigneeMemberId;
  const exceptionText =
    derived.exception === "blocked"
      ? `阻塞：${item.blockedReason?.trim() || item.waitingNote?.trim() || "依赖未就绪"}`
      : derived.exception === "failed"
        ? "失败：执行异常"
        : null;

  const menuItems: MenuItem[] = [
    {
      id: "open",
      label: "查看详情",
      icon: "eye",
      onSelect: () => onOpen(item.id),
    },
    ...(onOpenInDock
      ? [
          {
            id: "open-dock",
            label: "在辅助面板打开",
            icon: "panel-right-open" as const,
            testId: `work-item-open-dock-${item.id}`,
            onSelect: () => onOpenInDock(item.id),
          },
        ]
      : []),
    ...(reportCount > 0 && onOpenReport
      ? [
          {
            id: "open-report",
            label: "查看交付报告",
            icon: "clipboard-check" as const,
            onSelect: () => onOpenReport(item.id),
          },
        ]
      : []),
    ...(isUnassigned && !isClosed && onClaim
      ? [
          {
            id: "claim",
            label: "认领",
            icon: "user-check" as const,
            testId: `work-item-claim-${item.id}`,
            onSelect: () => onClaim(item),
          },
        ]
      : []),
    ...(!isClosed && onComplete
      ? [
          {
            id: "complete",
            label: "标记完成",
            icon: "check-circle" as const,
            testId: `work-item-complete-${item.id}`,
            onSelect: () => onComplete(item),
          },
        ]
      : []),
    ...(onStageChange || onStatusChange
      ? STAGE_MENU_OPTIONS.filter((opt) => {
          if (opt.key === "backlog") return derived.stage !== "backlog" && derived.stage !== "planning";
          return derived.stage !== opt.stage;
        }).map((opt, idx) => ({
          id: `stage-${opt.key}`,
          label: `移至${opt.label}`,
          dividerBefore: idx === 0,
          onSelect: () => {
            if (onStageChange) {
              onStageChange(item, opt.status, opt.stage);
            } else if (onStatusChange) {
              onStatusChange(item, opt.status);
            }
          },
        }))
      : []),
    ...(onArchive
      ? [
          {
            id: "archive",
            label: "归档",
            icon: "archive" as const,
            tone: "danger" as const,
            dividerBefore: true,
            testId: `work-item-archive-${item.id}`,
            onSelect: () => onArchive(item),
          },
        ]
      : []),
  ];

  const resolvedAssignee = resolveWorkItemAssigneeDisplay(item, null, {
    currentMemberId,
    fallbackJobs: linkedJobs,
  });

  const assigneeNode = (() => {
    if (resolvedAssignee.kind === "member") {
      if (!item.assignee) {
        if (!item.assigneeMemberId?.trim()) return null;
        return (
          <StudioTooltip content="未知成员" placement="top">
            <span
              data-testid={`work-item-assignee-avatar-${item.id}`}
              aria-label="未知成员"
              className="inline-flex h-[20px] w-[20px] shrink-0 items-center justify-center rounded-full bg-[var(--muted-fill,var(--gs-surface-subtle))] text-[11px] font-medium leading-none text-[var(--muted-foreground,var(--gs-text-muted))]"
            >
              ?
            </span>
          </StudioTooltip>
        );
      }
      const isBot = isBotMemberKind(item.assignee.kind);
      const rawName = item.assignee.displayName?.trim() ?? "";
      const safeBaseName =
        rawName && !looksLikeRawMemberId(rawName) ? rawName : "未知成员";
      const label = isBot
        ? safeBaseName
        : formatMemberDisplayLabel(safeBaseName, resolvedAssignee.isCurrentUser);
      const avatarId = readAvatarString(item.assignee.avatar, ["avatarId", "presetId"]);
      const avatarUrl = readAvatarString(item.assignee.avatar, ["customUrl", "avatarUrl", "url"]);
      return (
        <StudioTooltip content={label} placement="top">
          <span
            data-testid={`work-item-assignee-avatar-${item.id}`}
            aria-label={label}
            className="inline-flex h-[20px] w-[20px] shrink-0 items-center justify-center rounded-full"
          >
            <MemberAvatar
              kind={isBot ? "bot" : "human"}
              avatarId={avatarId}
              avatarUrl={avatarUrl}
              displayName={label}
              size="xs"
              className="h-[20px] w-[20px] shrink-0"
            />
          </span>
        </StudioTooltip>
      );
    }
    if (resolvedAssignee.kind === "delegated_worker") {
      return (
        <StudioTooltip content={resolvedAssignee.displayName} placement="top">
          <span
            data-testid={`work-item-effective-assignee-${item.id}`}
            aria-label={resolvedAssignee.displayName}
            className="inline-flex h-[20px] w-[20px] shrink-0 items-center justify-center rounded-full bg-[var(--muted-fill,var(--gs-surface-subtle))] text-[var(--muted-foreground,var(--gs-text-muted))]"
          >
            <StudioIcon name="cpu" size="xs" aria-hidden />
          </span>
        </StudioTooltip>
      );
    }
    return null;
  })();

  const hasSessions = displaySessions.length > 0 || sessionProgress.total > 0;
  let primaryKind: "exception" | "needs_you" | "sessions" | "running" | "project" | "milestone" | null = null;
  let primaryNode: React.ReactNode = null;

  if (derived.exception === "blocked" || derived.exception === "failed") {
    primaryKind = "exception";
    primaryNode = (
      <span
        data-testid={`work-item-exception-line-${item.id}`}
        title={exceptionText ?? undefined}
        className="inline-flex min-w-0 items-center gap-1.5 text-[11px] font-medium leading-[15px] text-[var(--destructive,var(--gs-danger))]"
      >
        <span
          aria-hidden="true"
          className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--destructive,var(--gs-danger))]"
        />
        <span className="truncate">{derived.exception === "blocked" ? "阻塞" : "执行异常"}</span>
      </span>
    );
  } else if (derived.needsYou) {
    primaryKind = "needs_you";
    primaryNode = (
      <button
        type="button"
        data-testid={`work-item-needs-you-badge-${item.id}`}
        onClick={(e) => {
          e.stopPropagation();
          if (onFocusNeedsYou) {
            onFocusNeedsYou(item.id);
          } else {
            onOpen(item.id);
          }
        }}
        className="inline-flex shrink-0 items-center gap-1.5 rounded border-0 bg-transparent p-0 text-[11px] font-medium leading-[15px] text-[var(--warning,var(--gs-warning))] hover:underline"
      >
        <span
          aria-hidden="true"
          className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--warning,var(--gs-warning))]"
        />
        <span>待拍板</span>
      </button>
    );
  } else if (awaitingBotReview && hasSessions) {
    primaryKind = "sessions";
    primaryNode = (
      <button
        type="button"
        data-testid={`work-item-toggle-tickets-${item.id}`}
        onClick={(e) => {
          e.stopPropagation();
          setTicketsExpanded((v) => !v);
        }}
        className="inline-flex min-w-0 items-center gap-1 rounded border-0 bg-transparent p-0 text-[11px] leading-[15px] text-[var(--muted-foreground,var(--gs-text-secondary))] hover:text-[var(--foreground,var(--gs-text-strong))]"
      >
        <StudioIcon name="terminal" size="xs" className="shrink-0" aria-hidden />
        <span
          data-testid={`work-item-session-progress-${item.id}`}
          className="truncate"
        >
          {sessionProgress.completed}/{sessionProgress.total} 子会话已完成 · 待负责机器人复核
        </span>
        <StudioIcon
          name={ticketsExpanded ? "chevron-down" : "chevron-right"}
          size="xs"
          className="shrink-0"
          aria-hidden
        />
      </button>
    );
  } else if (activeJobCount > 0) {
    primaryKind = "running";
    primaryNode = hasSessions ? (
      <button
        type="button"
        data-testid={`work-item-toggle-tickets-${item.id}`}
        onClick={(e) => {
          e.stopPropagation();
          setTicketsExpanded((v) => !v);
        }}
        className="inline-flex min-w-0 items-center gap-1.5 rounded border-0 bg-transparent p-0 text-[11px] leading-[15px] text-[var(--muted-foreground,var(--gs-text-muted))] hover:text-[var(--foreground,var(--gs-text-strong))]"
      >
        <span
          aria-hidden="true"
          className="gs-dot-breathe h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--status-in-progress,var(--gs-warning))]"
        />
        <span
          data-testid={`work-item-session-progress-${item.id}`}
          className="truncate"
        >
          {activeJobCount}/{sessionProgress.total} 会话运行中
        </span>
        <StudioIcon
          name={ticketsExpanded ? "chevron-down" : "chevron-right"}
          size="xs"
          className="shrink-0"
          aria-hidden
        />
      </button>
    ) : (
      <span className="inline-flex shrink-0 items-center gap-1.5 text-[11px] leading-[15px] text-[var(--muted-foreground,var(--gs-text-muted))]">
        <span
          aria-hidden="true"
          className="gs-dot-breathe h-1.5 w-1.5 rounded-full bg-[var(--status-in-progress,var(--gs-warning))]"
        />
        <span>运行中</span>
      </span>
    );
  } else if (hasSessions && !isClosed) {
    primaryKind = "sessions";
    primaryNode = (
      <button
        type="button"
        data-testid={`work-item-toggle-tickets-${item.id}`}
        onClick={(e) => {
          e.stopPropagation();
          setTicketsExpanded((v) => !v);
        }}
        className="inline-flex min-w-0 items-center gap-1 rounded border-0 bg-transparent p-0 text-[11px] leading-[15px] text-[var(--muted-foreground,var(--gs-text-muted))] hover:text-[var(--foreground,var(--gs-text-strong))]"
      >
        <StudioIcon name="terminal" size="xs" className="shrink-0" aria-hidden />
        <span
          data-testid={`work-item-session-progress-${item.id}`}
          className="truncate"
        >
          {sessionProgress.total} 条会话
        </span>
        <StudioIcon
          name={ticketsExpanded ? "chevron-down" : "chevron-right"}
          size="xs"
          className="shrink-0"
          aria-hidden
        />
      </button>
    );
  } else if (projectName) {
    primaryKind = "project";
    primaryNode = (
      <span
        data-testid="work-item-project-badge"
        title={projectName}
        className="max-w-[120px] truncate text-[11px] leading-[15px] text-[var(--muted-foreground,var(--gs-text-muted))]"
      >
        {projectName}
      </span>
    );
  } else if (item.isMilestone) {
    primaryKind = "milestone";
    primaryNode = (
      <span className="inline-flex shrink-0 items-center gap-1 text-[11px] font-medium leading-[15px] text-[var(--brand,var(--gs-accent-text))]">
        <span aria-hidden="true">◆</span>
        <span>里程碑</span>
      </span>
    );
  }

  let secondaryNode: React.ReactNode = null;
  if (projectName && primaryKind !== "project") {
    secondaryNode = (
      <span
        data-testid="work-item-project-badge"
        title={projectName}
        className="max-w-[104px] shrink-0 truncate text-[11px] leading-[15px] text-[var(--muted-foreground,var(--gs-text-muted))]"
      >
        {projectName}
      </span>
    );
  } else if (checklistTotal > 0) {
    secondaryNode = (
      <span
        data-testid={`work-item-subcount-${item.id}`}
        className="inline-flex items-center gap-1 font-mono text-[11px] leading-[15px] tabular-nums text-[var(--faint-foreground,var(--gs-text-muted))]"
      >
        <StudioIcon name="git-branch" size="xs" aria-hidden />
        <span>
          {checklistDone}/{checklistTotal}
        </span>
      </span>
    );
  } else if ((item.childCount ?? 0) > 0) {
    secondaryNode = (
      <span
        data-testid={`work-item-subcount-${item.id}`}
        className="inline-flex items-center gap-1 font-mono text-[11px] leading-[15px] tabular-nums text-[var(--faint-foreground,var(--gs-text-muted))]"
      >
        <StudioIcon name="git-branch" size="xs" aria-hidden />
        <span>{item.childCount}</span>
      </span>
    );
  } else if (reportCount > 0) {
    secondaryNode = (
      <button
        type="button"
        data-testid={`work-item-report-indicator-${item.id}`}
        aria-label={`查看 ${reportCount} 份交付报告`}
        title={`${reportCount} 份交付报告`}
        onClick={(e) => {
          e.stopPropagation();
          if (onOpenReport) {
            onOpenReport(item.id);
          } else {
            onOpen(item.id);
          }
        }}
        className="inline-flex items-center gap-1 rounded border-0 bg-transparent p-0 font-mono text-[11px] leading-[15px] tabular-nums text-[var(--muted-foreground,var(--gs-text-muted))] hover:text-[var(--foreground,var(--gs-text-strong))]"
      >
        <StudioIcon name="clipboard-check" size="xs" aria-hidden />
        <span>{reportCount}</span>
      </button>
    );
  } else if (overdue && dueLabel) {
    secondaryNode = (
      <span className="font-mono text-[11px] font-medium leading-[15px] tabular-nums text-[var(--destructive,var(--gs-danger))]">
        逾期 {dueLabel}
      </span>
    );
  } else if (!isClosed && item.progressPct > 0 && item.progressPct < 100) {
    secondaryNode = (
      <span className="font-mono text-[11px] leading-[15px] tabular-nums text-[var(--faint-foreground,var(--gs-text-muted))]">
        {Math.min(100, item.progressPct)}%
      </span>
    );
  } else if (!isClosed && dueLabel) {
    secondaryNode = (
      <span
        className={`font-mono text-[11px] leading-[15px] tabular-nums ${
          atRisk
            ? "font-medium text-[var(--warning,var(--gs-warning))]"
            : "text-[var(--faint-foreground,var(--gs-text-muted))]"
        }`}
      >
        {dueLabel}
      </span>
    );
  }

  return (
    <article
      data-testid={`kanban-work-item-card-${item.id}`}
      draggable={draggable}
      onDragStart={(e) => onDragStart?.(e, item)}
      onClick={(e) => {
        // Ignore clicks that originated in a portaled menu outside this article
        if (!(e.currentTarget as HTMLElement).contains(e.target as Node)) return;
        if (e.metaKey || e.ctrlKey) {
          (onOpenInDock ?? onOpen)(item.id);
          return;
        }
        onOpen(item.id);
      }}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return;
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onOpen(item.id);
        }
      }}
      tabIndex={0}
      className="gs-v2-board-card gs-squircle group relative flex cursor-pointer flex-col gap-2.5 outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand,var(--gs-ring))]"
    >
      {/* Layer 1: minimal eyebrow — priority + WI-# left, circular assignee avatar right */}
      <div className="flex min-h-[20px] items-center justify-between gap-2">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <TaskStatusRingIcon
            status={ringStatus}
            lifecycleStage={derived.stage}
            progress={effectiveProgress}
            size={14}
          />
          <PriorityMicroText
            priority={item.priority}
            className={isClosed ? "opacity-55" : ""}
          />
          <span className="shrink-0 font-mono text-[11px] leading-[15px] tabular-nums text-[var(--muted-foreground,var(--gs-text-muted))]">
            {formatWorkItemKey(item)}
          </span>
        </div>
        {assigneeNode ? <div className="flex shrink-0 items-center">{assigneeNode}</div> : null}
      </div>

      {/* Hover-revealed absolute 24x24 L1 icon actions (zero layout shift, zero left bars) */}
      <div
        data-testid={`work-item-hover-actions-${item.id}`}
        data-open={menuOpen ? "true" : "false"}
        className="gs-work-card-hover-actions"
      >
        <StudioTooltip content="快速派发 / 续跑" placement="top">
          <button
            type="button"
            data-testid={`work-item-quick-run-${item.id}`}
            aria-label="快速派发或续跑"
            onClick={(e) => {
              e.stopPropagation();
              if (onQuickDispatch) {
                onQuickDispatch(item);
              } else if (linkedJobs[0] && onOpenJob) {
                onOpenJob(linkedJobs[0]);
              } else {
                onOpen(item.id);
              }
            }}
            className="inline-flex h-[24px] w-[24px] shrink-0 items-center justify-center rounded-[5px] border-0 bg-transparent text-[var(--muted-foreground,var(--gs-text-muted))] transition-colors hover:bg-[var(--surface-selected,var(--gs-sidebar-active))] hover:text-[var(--foreground,var(--gs-text-strong))]"
          >
            <StudioIcon name="play" size="xs" strokeWidth={1.6} aria-hidden />
          </button>
        </StudioTooltip>

        <StudioTooltip content="打开任务讨论" placement="top">
          <button
            type="button"
            data-testid={`work-item-quick-chat-${item.id}`}
            aria-label="打开任务讨论"
            onClick={(e) => {
              e.stopPropagation();
              if (onOpenDiscussion) {
                onOpenDiscussion(item);
              } else {
                onOpen(item.id);
              }
            }}
            className="inline-flex h-[24px] w-[24px] shrink-0 items-center justify-center rounded-[5px] border-0 bg-transparent text-[var(--muted-foreground,var(--gs-text-muted))] transition-colors hover:bg-[var(--surface-selected,var(--gs-sidebar-active))] hover:text-[var(--foreground,var(--gs-text-strong))]"
          >
            <StudioIcon name="message" size="xs" strokeWidth={1.6} aria-hidden />
          </button>
        </StudioTooltip>

        <StudioTooltip content="更多操作" placement="top">
          <button
            ref={menuBtnRef}
            type="button"
            data-testid={`work-item-menu-trigger-${item.id}`}
            aria-label="任务操作菜单"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            onClick={(e) => {
              e.stopPropagation();
              setMenuOpen((v) => !v);
            }}
            className={`inline-flex h-[24px] w-[24px] shrink-0 items-center justify-center rounded-[5px] border-0 text-[var(--muted-foreground,var(--gs-text-muted))] transition-colors hover:bg-[var(--surface-selected,var(--gs-sidebar-active))] hover:text-[var(--foreground,var(--gs-text-strong))] ${
              menuOpen ? "bg-[var(--surface-selected,var(--gs-sidebar-active))] text-[var(--foreground,var(--gs-text-strong))]" : "bg-transparent"
            }`}
          >
            <StudioIcon name="more-horizontal" size="xs" strokeWidth={1.6} aria-hidden />
          </button>
        </StudioTooltip>

        <Menu
          open={menuOpen}
          items={menuItems}
          onClose={() => setMenuOpen(false)}
          anchorRef={menuBtnRef}
          ignoreOutsideRefs={[menuBtnRef]}
          align="end"
          minWidth={144}
          ariaLabel="任务操作菜单"
          testId={`work-item-menu-${item.id}`}
        />
      </div>

      {/* Layer 2: title body (14px, 1.45 line height, <= 2 lines) */}
      <div
        className={`gs-v2-board-card-title line-clamp-2 text-[14px] font-medium leading-[1.45] ${
          isClosed
            ? "text-[var(--muted-foreground,var(--gs-text-muted))] line-through"
            : "text-[var(--foreground,var(--gs-text-strong))]"
        }`}
      >
        <HighlightedText text={item.title} query={searchQuery} />
      </div>

      {/* Layer 3: optional minimal footer (<= 2 high-value signals total) */}
      {primaryNode || secondaryNode ? (
        <div
          data-testid={`work-item-meta-row-${item.id}`}
          className="flex min-h-[18px] items-center justify-between gap-2 text-[11px] leading-[15px]"
        >
          <div className="flex min-w-0 flex-1 items-center gap-1.5">
            {primaryNode}
          </div>
          {secondaryNode ? (
            <div className="flex shrink-0 items-center">{secondaryNode}</div>
          ) : null}
        </div>
      ) : null}

      {/* Expanded linked AgentSessions (only rendered when user toggles open) */}
      {ticketsExpanded && displaySessions.length > 0 ? (
        <div className="gs-hairline-t pt-2 space-y-1">
          {displaySessions.map((sess) => {
            const execState = getPureExecutionStateLabel(sess.status, sess.ticketStatus);
            const purposeLabel = getSessionPurposeLabel(sess.sessionPurpose, {
              roleLabel: sess.roleLabel,
            });
            return (
              <button
                key={sess.id}
                type="button"
                data-testid={`embedded-ticket-row-${sess.id}`}
                onClick={(e) => {
                  e.stopPropagation();
                  if (sess.job) {
                    onOpenJob?.(sess.job);
                  } else {
                    onOpen(item.id);
                  }
                }}
                className="flex w-full items-center justify-between gap-2 rounded-[6px] border-0 bg-transparent px-1.5 py-1 text-left text-[11px] leading-[15px] transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
              >
                <span className="flex min-w-0 items-center gap-1.5">
                  <TaskStatusRingIcon
                    status={sess.ticketStatus ?? sess.status}
                    progress={execState.pulse ? 50 : undefined}
                    size={12}
                  />
                  {purposeLabel ? (
                    <span className="shrink-0 font-medium text-[var(--muted-foreground,var(--gs-text-secondary))]">
                      {purposeLabel}
                    </span>
                  ) : null}
                  <span className="truncate text-[var(--foreground,var(--gs-text))]">
                    {sess.title}
                  </span>
                </span>
                <span className="shrink-0 text-[11px] leading-[15px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                  {execState.label}
                </span>
              </button>
            );
          })}
        </div>
      ) : null}
    </article>
  );
}

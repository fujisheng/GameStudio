import { useMemo, useRef, useState } from "react";
import {
  TASK_ARCHETYPE_LABELS,
  type DerivedTaskLifecycle,
  type TaskArchetype,
  type TaskDetailViewModel,
  type WorkItem,
  type WorkItemDependency,
  type WorkItemPriority,
  type WorkItemReviewPolicy,
} from "@gamestudio/protocol";
import { resolveMemberDisplay, type ResolvedMemberDisplay } from "../../../lib/member-display";
import type { StudioSelectOption } from "../../../lib/select-controls";
import { WORK_ITEM_REVIEW_POLICY_LABELS } from "../../../lib/session-lineage-ui";
import { formatWorkItemKey } from "../../../lib/v3/key-tasks";
import type { ResolvedWorkItemAssignee } from "../../../lib/work-item-assignee";
import { StudioIcon } from "../../icons";
import { MemberAvatar } from "../../MemberAvatar";
import { Menu, type MenuItem } from "../../ui/Menu";
import { StudioSelect } from "../../ui/StudioSelect";
import { TaskStatusRingIcon } from "../shared/TaskStatusRingIcon";

const STATUS_OPTIONS: ReadonlyArray<{ value: string; label: string }> = [
  { value: "planned", label: "待办" },
  { value: "in_progress", label: "进行中" },
  { value: "discussing", label: "讨论中" },
  { value: "reviewing", label: "待审阅" },
  { value: "waiting", label: "等待外部" },
  { value: "needs_you", label: "待我拍板" },
  { value: "blocked", label: "阻塞" },
  { value: "done", label: "已完成" },
  { value: "canceled", label: "已取消" },
];

const PRIORITY_OPTIONS: ReadonlyArray<{ value: WorkItemPriority; short: string; label: string }> = [
  { value: "p0", short: "P0", label: "P0 · 紧急" },
  { value: "p1", short: "P1", label: "P1 · 高" },
  { value: "p2", short: "P2", label: "P2 · 中" },
  { value: "p3", short: "P3", label: "P3 · 低" },
];

const ARCHETYPE_OPTIONS: ReadonlyArray<{ value: TaskArchetype; label: string }> = [
  { value: "discovery", label: TASK_ARCHETYPE_LABELS.discovery },
  { value: "epic", label: TASK_ARCHETYPE_LABELS.epic },
  { value: "implementation", label: TASK_ARCHETYPE_LABELS.implementation },
  { value: "lightweight", label: TASK_ARCHETYPE_LABELS.lightweight },
];

const REVIEW_POLICY_OPTIONS: ReadonlyArray<{ value: WorkItemReviewPolicy; label: string }> = [
  { value: "require_review", label: WORK_ITEM_REVIEW_POLICY_LABELS.require_review },
  { value: "auto_complete", label: WORK_ITEM_REVIEW_POLICY_LABELS.auto_complete },
];

function stripDelegatedPrefix(label: string): string {
  return label.replace(/^委派执行[:：]\s*/, "");
}

function toDateInput(ts: number | null | undefined): string {
  if (!ts) return "";
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(
    d.getDate(),
  ).padStart(2, "0")}`;
}

function fromDateInput(val: string): number | null {
  if (!val) return null;
  const ms = Date.parse(`${val}T00:00:00`);
  return Number.isFinite(ms) ? ms : null;
}

function PrioritySignalBars({ priority }: { priority: WorkItemPriority }) {
  const activeCount = priority === "p0" ? 3 : priority === "p1" ? 3 : priority === "p2" ? 2 : 1;
  const activeColor =
    priority === "p0"
      ? "var(--destructive, var(--gs-danger))"
      : priority === "p1"
        ? "var(--warning, var(--gs-warning))"
        : "var(--muted-foreground, var(--gs-text-muted))";
  const idleColor = "var(--border, var(--gs-border))";
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true" className="shrink-0">
      <rect x="1.5" y="7" width="2" height="3.5" rx="0.6" fill={activeCount >= 1 ? activeColor : idleColor} />
      <rect x="5" y="4.5" width="2" height="6" rx="0.6" fill={activeCount >= 2 ? activeColor : idleColor} />
      <rect x="8.5" y="2" width="2" height="8.5" rx="0.6" fill={activeCount >= 3 ? activeColor : idleColor} />
    </svg>
  );
}

export interface TaskInlinePropertiesBarProps {
  item: WorkItem;
  hasDetail: boolean;
  derivedLifecycle: DerivedTaskLifecycle | null;
  viewModel: TaskDetailViewModel;
  busy: boolean;
  memberOptions: StudioSelectOption[];
  memberMap: ReadonlyMap<string, ResolvedMemberDisplay>;
  effectiveAssigneeDisplay: ResolvedWorkItemAssignee | null;
  currentMemberId: string | null;
  dependencies: ReadonlyArray<WorkItemDependency>;
  dependents: ReadonlyArray<WorkItemDependency>;
  itemIndexById: Record<string, { number?: number | null; title: string }>;
  workItems: ReadonlyArray<WorkItem>;
  onStatusChange: (next: string) => void;
  onPatch: (patch: {
    priority?: WorkItemPriority;
    taskArchetype?: TaskArchetype;
    startAt?: number | null;
    dueAt?: number | null;
    reviewPolicy?: WorkItemReviewPolicy;
  }) => void;
  onAssign: (memberId: string | null) => void;
  onOpenOriginThread: () => void;
  onOpenWorkItemInCol4: (targetItemId: string) => void;
}

/**
 * 版式 A 标题下无框内联属性行：
 * - 状态 / 优先级 / 任务类型 / 负责人：纯图标+文字，悬停柔底、点击弹出轻选单
 * - 里程碑 / 截止日期 / 标签 / 来源对话：仅在已有值时自然展示，零空框、零滑块
 * - 低频字段（需求方、看板负责、验收策略、起止日期、前后置依赖）收纳于「更多」折叠面板
 */
export function TaskInlinePropertiesBar({
  item,
  hasDetail,
  derivedLifecycle,
  viewModel,
  busy,
  memberOptions,
  memberMap,
  effectiveAssigneeDisplay,
  currentMemberId,
  dependencies,
  dependents,
  itemIndexById,
  workItems,
  onStatusChange,
  onPatch,
  onAssign,
  onOpenOriginThread,
  onOpenWorkItemInCol4,
}: TaskInlinePropertiesBarProps) {
  const [statusOpen, setStatusOpen] = useState(false);
  const [priorityOpen, setPriorityOpen] = useState(false);
  const [archetypeOpen, setArchetypeOpen] = useState(false);
  const [assigneeOpen, setAssigneeOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);

  const statusBtnRef = useRef<HTMLButtonElement | null>(null);
  const priorityBtnRef = useRef<HTMLButtonElement | null>(null);
  const archetypeBtnRef = useRef<HTMLButtonElement | null>(null);
  const assigneeBtnRef = useRef<HTMLButtonElement | null>(null);

  const controlsDisabled = busy || !hasDetail;

  const statusValue =
    item.status === "in_progress" && derivedLifecycle?.stage === "reviewing"
      ? "reviewing"
      : item.status === "in_progress" && derivedLifecycle?.stage === "planning"
        ? "discussing"
        : item.status;
  const statusLabel =
    STATUS_OPTIONS.find((o) => o.value === statusValue)?.label ?? statusValue;
  const ringStatus =
    derivedLifecycle?.exception === "blocked" || derivedLifecycle?.exception === "failed"
      ? "blocked"
      : derivedLifecycle?.exception === "canceled"
        ? "cancelled"
        : statusValue;

  const priorityMeta =
    PRIORITY_OPTIONS.find((o) => o.value === item.priority) ?? PRIORITY_OPTIONS[2]!;
  const archetypeLabel = TASK_ARCHETYPE_LABELS[viewModel.taskArchetype];

  const assigneeCleanName = useMemo(() => {
    const raw = effectiveAssigneeDisplay?.displayName?.trim() || "";
    if (!raw || raw === "未指派（待认领）") return "未指派";
    return stripDelegatedPrefix(raw);
  }, [effectiveAssigneeDisplay?.displayName]);

  const assigneeMember = item.assigneeMemberId
    ? memberMap.get(item.assigneeMemberId)
    : null;

  const requesterName =
    item.requesterMemberId || item.requester
      ? resolveMemberDisplay(item.requesterMemberId, memberMap, {
          preferredName: item.requester?.displayName,
          fallbackLabel: "未记录",
          currentMemberId,
        }).displayName
      : "未记录";

  const ownerName = resolveMemberDisplay(item.ownerMemberId, memberMap, {
    preferredName: item.owner?.displayName,
    fallbackLabel: "未指派",
    currentMemberId,
  }).displayName;

  const reviewerName =
    item.reviewerMemberId || item.reviewer
      ? resolveMemberDisplay(item.reviewerMemberId, memberMap, {
          preferredName: item.reviewer?.displayName,
          fallbackLabel: "",
          currentMemberId,
        }).displayName
      : "";

  const statusMenuItems: MenuItem[] = useMemo(
    () =>
      STATUS_OPTIONS.filter((opt) => opt.value !== "discussing").map((opt) => ({
        id: opt.value,
        label: opt.label,
        checked: opt.value === statusValue || (opt.value === "in_progress" && statusValue === "discussing"),
        onSelect: () => onStatusChange(opt.value),
      })),
    [onStatusChange, statusValue],
  );

  const priorityMenuItems: MenuItem[] = useMemo(
    () =>
      PRIORITY_OPTIONS.map((opt) => ({
        id: opt.value,
        label: opt.label,
        checked: opt.value === item.priority,
        onSelect: () => onPatch({ priority: opt.value }),
      })),
    [item.priority, onPatch],
  );

  const archetypeMenuItems: MenuItem[] = useMemo(
    () =>
      ARCHETYPE_OPTIONS.map((opt) => ({
        id: opt.value,
        label: opt.label,
        checked: opt.value === viewModel.taskArchetype,
        onSelect: () => onPatch({ taskArchetype: opt.value }),
      })),
    [onPatch, viewModel.taskArchetype],
  );

  const assigneeMenuItems: MenuItem[] = useMemo(
    () =>
      memberOptions.map((opt) => ({
        id: opt.value || "__unassigned__",
        label: opt.value
          ? stripDelegatedPrefix(opt.label)
          : stripDelegatedPrefix(opt.label === "未指派（待认领）" ? "未指派" : opt.label),
        checked: opt.value === (item.assigneeMemberId ?? ""),
        onSelect: () => onAssign(opt.value || null),
      })),
    [item.assigneeMemberId, memberOptions, onAssign],
  );

  const dueIso = toDateInput(item.dueAt);
  const startIso = toDateInput(item.startAt);
  const hasDeps = dependencies.length + dependents.length > 0;
  const visibleLabels = Array.isArray(item.labels) ? item.labels.filter(Boolean) : [];

  return (
    <div className="space-y-2">
      <div
        data-testid="work-detail-inline-props"
        className="flex flex-wrap items-center gap-x-1 gap-y-1.5 border-b border-[var(--border,var(--gs-hairline))] pb-3.5 text-[12px]"
      >
        {/* Status */}
        <button
          ref={statusBtnRef}
          type="button"
          data-testid="work-detail-prop-status"
          aria-label="工作项状态"
          aria-haspopup="menu"
          aria-expanded={statusOpen}
          disabled={controlsDisabled}
          onClick={() => setStatusOpen((v) => !v)}
          className="inline-flex h-[26px] shrink-0 items-center gap-1.5 rounded-[6px] border-0 bg-transparent px-1.5 font-medium text-[var(--foreground,var(--gs-text))] transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))] disabled:opacity-60"
        >
          <TaskStatusRingIcon
            status={ringStatus}
            lifecycleStage={derivedLifecycle?.stage ?? item.lifecycleStage}
            progress={viewModel.effectiveProgress}
            size={14}
          />
          <span>{statusLabel}</span>
        </button>

        <span aria-hidden="true" className="mx-0.5 h-[11px] w-[1px] shrink-0 bg-[var(--border,var(--gs-hairline))]" />

        {/* Priority */}
        <button
          ref={priorityBtnRef}
          type="button"
          role="combobox"
          data-testid="work-detail-prop-priority"
          aria-label="工作项优先级"
          aria-haspopup="menu"
          aria-expanded={priorityOpen}
          aria-controls="work-detail-priority-menu"
          data-value={item.priority}
          disabled={controlsDisabled}
          onClick={() => setPriorityOpen((v) => !v)}
          className="gs-work-detail-priority-select inline-flex h-[26px] shrink-0 items-center gap-1.5 rounded-[6px] border-0 bg-transparent px-1.5 font-medium text-[var(--foreground,var(--gs-text))] transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))] disabled:opacity-60"
        >
          <PrioritySignalBars priority={item.priority} />
          <span className="font-mono text-[12px] tabular-nums">{priorityMeta.short}</span>
        </button>

        <span aria-hidden="true" className="mx-0.5 h-[11px] w-[1px] shrink-0 bg-[var(--border,var(--gs-hairline))]" />

        {/* Task Archetype */}
        <button
          ref={archetypeBtnRef}
          type="button"
          data-testid="work-detail-prop-archetype"
          aria-label="任务类型"
          aria-haspopup="menu"
          aria-expanded={archetypeOpen}
          disabled={controlsDisabled}
          onClick={() => setArchetypeOpen((v) => !v)}
          className="inline-flex h-[26px] shrink-0 items-center gap-1.5 rounded-[6px] border-0 bg-transparent px-1.5 text-[var(--foreground,var(--gs-text))] transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))] disabled:opacity-60"
        >
          <span className="text-[11px] text-[var(--faint-foreground,var(--gs-text-subtle))]">类型</span>
          <span>{archetypeLabel}</span>
        </button>

        <span aria-hidden="true" className="mx-0.5 h-[11px] w-[1px] shrink-0 bg-[var(--border,var(--gs-hairline))]" />

        {/* Assignee */}
        <button
          ref={assigneeBtnRef}
          type="button"
          data-testid="work-detail-prop-assignee"
          aria-label="工作项执行人"
          aria-haspopup="menu"
          aria-expanded={assigneeOpen}
          data-value={item.assigneeMemberId ?? ""}
          disabled={controlsDisabled}
          onClick={() => setAssigneeOpen((v) => !v)}
          className="inline-flex h-[26px] max-w-[200px] shrink-0 items-center gap-1.5 rounded-[6px] border-0 bg-transparent px-1.5 text-[var(--foreground,var(--gs-text))] transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))] disabled:opacity-60"
        >
          {assigneeCleanName !== "未指派" ? (
            <MemberAvatar
              size="xs"
              kind={assigneeMember?.kind ?? (effectiveAssigneeDisplay?.kind === "delegated_worker" ? "bot" : "human")}
              avatar={item.assignee?.avatar ?? null}
              avatarId={
                item.assignee?.avatar || assigneeMember?.avatarUrl
                  ? undefined
                  : (assigneeMember?.avatarId ?? undefined)
              }
              avatarUrl={assigneeMember?.avatarUrl ?? null}
              displayName={assigneeCleanName}
            />
          ) : (
            <StudioIcon name="user" size="xs" className="shrink-0 text-[var(--faint-foreground)]" aria-hidden />
          )}
          <span className="truncate">{assigneeCleanName}</span>
        </button>

        {/* Value-only optional metadata */}
        {item.phaseName || item.isMilestone ? (
          <>
            <span aria-hidden="true" className="mx-0.5 h-[11px] w-[1px] shrink-0 bg-[var(--border,var(--gs-hairline))]" />
            <span className="inline-flex h-[26px] shrink-0 items-center gap-1.5 px-1.5 text-[12px] text-[var(--muted-foreground,var(--gs-text-muted))]">
              {item.isMilestone ? (
                <span className="text-[var(--brand,var(--gs-accent-text))]" aria-hidden="true">◆</span>
              ) : null}
              {item.phaseName ? <span>{item.phaseName}</span> : <span>里程碑</span>}
            </span>
          </>
        ) : null}

        {dueIso ? (
          <>
            <span aria-hidden="true" className="mx-0.5 h-[11px] w-[1px] shrink-0 bg-[var(--border,var(--gs-hairline))]" />
            <span className="inline-flex h-[26px] shrink-0 items-center gap-1 px-1.5 font-mono text-[11px] tabular-nums text-[var(--muted-foreground,var(--gs-text-muted))]">
              <StudioIcon name="clock" size="xs" aria-hidden />
              <span>{dueIso}</span>
            </span>
          </>
        ) : null}

        {visibleLabels.length > 0 ? (
          <div className="flex flex-wrap items-center gap-1 px-1">
            {visibleLabels.slice(0, 4).map((tag) => (
              <span
                key={tag}
                className="rounded-[4px] bg-[var(--muted-fill,var(--gs-surface-subtle))] px-1.5 py-0.5 text-[11px] font-medium text-[var(--muted-foreground,var(--gs-text-secondary))]"
              >
                {tag}
              </span>
            ))}
          </div>
        ) : null}

        {item.originThreadId ? (
          <button
            type="button"
            data-testid="work-detail-origin-thread-link"
            onClick={onOpenOriginThread}
            className="inline-flex h-[26px] shrink-0 items-center gap-1 rounded-[6px] border-0 bg-transparent px-1.5 text-[12px] font-medium text-[var(--brand,var(--gs-accent-text))] transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
          >
            <StudioIcon name="message" size="xs" aria-hidden />
            <span>来源对话</span>
          </button>
        ) : null}

        {/* More properties collapsible toggle */}
        <button
          type="button"
          data-testid="work-detail-more-props-toggle"
          aria-expanded={moreOpen}
          onClick={() => setMoreOpen((v) => !v)}
          className="ml-auto inline-flex h-[26px] shrink-0 items-center gap-1 rounded-[6px] border-0 bg-transparent px-1.5 text-[12px] text-[var(--muted-foreground,var(--gs-text-muted))] transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text-strong))]"
        >
          <span>更多</span>
          <StudioIcon
            name="chevron-down"
            size="xs"
            className={moreOpen ? "rotate-180 transition-transform" : "transition-transform"}
            aria-hidden
          />
        </button>
      </div>

      {moreOpen ? (
        <div
          data-testid="work-detail-more-props-panel"
          className="gs-ring-hairline grid grid-cols-1 gap-x-6 gap-y-3 rounded-[8px] bg-[var(--surface,var(--gs-surface-subtle))] px-3.5 py-3 text-[12px] sm:grid-cols-2"
        >
          <div className="grid grid-cols-[68px_minmax(0,1fr)] items-center gap-2">
            <span className="text-[11px] text-[var(--faint-foreground,var(--gs-text-subtle))]">需求方</span>
            <span
              data-testid="work-detail-requester"
              className="truncate text-[var(--foreground,var(--gs-text))]"
            >
              {requesterName}
            </span>
          </div>

          <div className="grid grid-cols-[68px_minmax(0,1fr)] items-center gap-2">
            <span className="text-[11px] text-[var(--faint-foreground,var(--gs-text-subtle))]">看板负责</span>
            <span
              data-testid="work-detail-owner"
              className="truncate text-[var(--foreground,var(--gs-text))]"
            >
              {ownerName}
            </span>
          </div>

          {reviewerName ? (
            <div className="grid grid-cols-[68px_minmax(0,1fr)] items-center gap-2">
              <span className="text-[11px] text-[var(--faint-foreground,var(--gs-text-subtle))]">审阅人</span>
              <span className="truncate text-[var(--foreground,var(--gs-text))]">
                {reviewerName}
              </span>
            </div>
          ) : null}

          <div
            data-testid="work-detail-review-policy"
            className="grid grid-cols-[68px_minmax(0,1fr)] items-center gap-2"
          >
            <span className="text-[11px] text-[var(--faint-foreground,var(--gs-text-subtle))]">验收策略</span>
            <StudioSelect
              ariaLabel="验收策略"
              testId="work-detail-review-policy-select"
              value={item.reviewPolicy ?? "require_review"}
              onChange={(v) => onPatch({ reviewPolicy: v as WorkItemReviewPolicy })}
              options={[...REVIEW_POLICY_OPTIONS]}
              size="sm"
              disabled={controlsDisabled}
            />
          </div>

          <div className="grid grid-cols-[68px_minmax(0,1fr)] items-center gap-2">
            <span className="text-[11px] text-[var(--faint-foreground,var(--gs-text-subtle))]">开始日期</span>
            <input
              type="date"
              aria-label="开始日期"
              defaultValue={startIso}
              key={`start-${startIso}`}
              disabled={controlsDisabled}
              onChange={(e) => {
                const next = fromDateInput(e.target.value);
                if (next !== item.startAt) onPatch({ startAt: next });
              }}
              className="h-[26px] rounded-[6px] border border-[var(--input-border,var(--gs-border))] bg-[var(--page-canvas,var(--gs-surface))] px-2 font-mono text-[11px] tabular-nums text-[var(--foreground,var(--gs-text))] outline-none"
            />
          </div>

          <div className="grid grid-cols-[68px_minmax(0,1fr)] items-center gap-2">
            <span className="text-[11px] text-[var(--faint-foreground,var(--gs-text-subtle))]">截止日期</span>
            <input
              type="date"
              aria-label="截止日期"
              defaultValue={dueIso}
              key={`due-${dueIso}`}
              disabled={controlsDisabled}
              onChange={(e) => {
                const next = fromDateInput(e.target.value);
                if (next !== item.dueAt) onPatch({ dueAt: next });
              }}
              className="h-[26px] rounded-[6px] border border-[var(--input-border,var(--gs-border))] bg-[var(--page-canvas,var(--gs-surface))] px-2 font-mono text-[11px] tabular-nums text-[var(--foreground,var(--gs-text))] outline-none"
            />
          </div>

          {hasDeps ? (
            <div className="space-y-1.5 sm:col-span-2 gs-hairline-t pt-2.5">
              <div className="text-[11px] font-medium text-[var(--faint-foreground,var(--gs-text-subtle))]">
                前后置依赖（{dependencies.length + dependents.length}）
              </div>
              <div className="flex flex-col gap-0.5">
                {dependencies.map((dep) => {
                  const info = itemIndexById[dep.dependsOnItemId];
                  const linked = workItems.find((w) => w.id === dep.dependsOnItemId);
                  return (
                    <button
                      key={`up-${dep.dependsOnItemId}`}
                      type="button"
                      onClick={() => onOpenWorkItemInCol4(dep.dependsOnItemId)}
                      className="flex w-full items-center justify-between gap-2 rounded-[6px] border-0 bg-transparent px-1.5 py-1 text-left text-[12px] transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
                    >
                      <span className="flex min-w-0 items-center gap-1.5">
                        <TaskStatusRingIcon
                          status={linked?.status ?? "backlog"}
                          progress={linked?.effectiveProgress ?? linked?.progressPct ?? 0}
                          size={12}
                        />
                        <span className="truncate text-[var(--foreground,var(--gs-text))]">
                          {info?.number ? `${formatWorkItemKey({ number: info.number })} ` : ""}
                          {info?.title ?? dep.dependsOnItemId}
                        </span>
                      </span>
                      <span className="shrink-0 text-[11px] text-[var(--faint-foreground)]">前置</span>
                    </button>
                  );
                })}
                {dependents.map((dep) => {
                  const info = itemIndexById[dep.itemId];
                  const linked = workItems.find((w) => w.id === dep.itemId);
                  return (
                    <button
                      key={`down-${dep.itemId}`}
                      type="button"
                      onClick={() => onOpenWorkItemInCol4(dep.itemId)}
                      className="flex w-full items-center justify-between gap-2 rounded-[6px] border-0 bg-transparent px-1.5 py-1 text-left text-[12px] transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
                    >
                      <span className="flex min-w-0 items-center gap-1.5">
                        <TaskStatusRingIcon
                          status={linked?.status ?? "backlog"}
                          progress={linked?.effectiveProgress ?? linked?.progressPct ?? 0}
                          size={12}
                        />
                        <span className="truncate text-[var(--foreground,var(--gs-text))]">
                          {info?.number ? `${formatWorkItemKey({ number: info.number })} ` : ""}
                          {info?.title ?? dep.itemId}
                        </span>
                      </span>
                      <span className="shrink-0 text-[11px] text-[var(--faint-foreground)]">后续</span>
                    </button>
                  );
                })}
              </div>
            </div>
          ) : null}
        </div>
      ) : null}

      <Menu
        open={statusOpen}
        items={statusMenuItems}
        onClose={() => setStatusOpen(false)}
        anchorRef={statusBtnRef}
        ignoreOutsideRefs={[statusBtnRef]}
        ariaLabel="切换任务状态"
        testId="work-detail-status-menu"
        minWidth={148}
      />
      <Menu
        open={priorityOpen}
        items={priorityMenuItems}
        onClose={() => setPriorityOpen(false)}
        anchorRef={priorityBtnRef}
        ignoreOutsideRefs={[priorityBtnRef]}
        ariaLabel="切换任务优先级"
        testId="work-detail-priority-menu"
        minWidth={148}
      />
      <Menu
        open={archetypeOpen}
        items={archetypeMenuItems}
        onClose={() => setArchetypeOpen(false)}
        anchorRef={archetypeBtnRef}
        ignoreOutsideRefs={[archetypeBtnRef]}
        ariaLabel="切换任务类型"
        testId="work-detail-archetype-menu"
        minWidth={152}
      />
      <Menu
        open={assigneeOpen}
        items={assigneeMenuItems}
        onClose={() => setAssigneeOpen(false)}
        anchorRef={assigneeBtnRef}
        ignoreOutsideRefs={[assigneeBtnRef]}
        ariaLabel="选择执行人"
        testId="work-detail-assignee-menu"
        minWidth={180}
      />
    </div>
  );
}

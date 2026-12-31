import { useRef, type CSSProperties } from "react";
import type {
  DerivedTaskLifecycle,
  TaskArtifactOpenTarget,
  TaskDetailViewModel,
  WorkItem,
  WorkItemDependency,
  WorkItemPriority,
  WorkItemReviewPolicy,
  WorkItemStatus,
} from "@gamestudio/protocol";
import { resolveMemberDisplay, type ResolvedMemberDisplay } from "../../../lib/member-display";
import type { StudioSelectOption } from "../../../lib/select-controls";
import { WORK_ITEM_REVIEW_POLICY_LABELS } from "../../../lib/session-lineage-ui";
import { formatWorkItemKey } from "../../../lib/v3/key-tasks";
import { StudioIcon } from "../../icons";
import { IconActionButton } from "../../ui/IconActionButton";
import { StatusDot, type StatusDotTone } from "../../ui/StatusDot";
import { StudioSelect } from "../../ui/StudioSelect";

const STATUS_OPTIONS: ReadonlyArray<{ value: string; label: string }> = [
  { value: "planned", label: "待办" },
  { value: "in_progress", label: "进行中" },
  { value: "reviewing", label: "待审阅" },
  { value: "waiting", label: "等待外部" },
  { value: "needs_you", label: "待我拍板" },
  { value: "blocked", label: "阻塞" },
  { value: "done", label: "已完成" },
  { value: "canceled", label: "已取消" },
];

const PRIORITY_OPTIONS: ReadonlyArray<{ value: string; label: string }> = [
  { value: "p0", label: "P0 · 紧急" },
  { value: "p1", label: "P1 · 高" },
  { value: "p2", label: "P2 · 中" },
  { value: "p3", label: "P3 · 低" },
];

const REVIEW_POLICY_OPTIONS: ReadonlyArray<{ value: WorkItemReviewPolicy; label: string }> = [
  { value: "require_review", label: WORK_ITEM_REVIEW_POLICY_LABELS.require_review },
  { value: "auto_complete", label: WORK_ITEM_REVIEW_POLICY_LABELS.auto_complete },
];

const STATUS_TONE: Readonly<Record<WorkItemStatus, StatusDotTone>> = {
  planned: "neutral",
  in_progress: "info",
  waiting: "neutral",
  needs_you: "warning",
  blocked: "danger",
  done: "success",
  canceled: "neutral",
};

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

function IsoDateField({
  label,
  value,
  onCommit,
}: {
  label: string;
  value: number | null | undefined;
  onCommit: (next: number | null) => void;
}) {
  const iso = toDateInput(value);
  const inputRef = useRef<HTMLInputElement | null>(null);
  return (
    <div className="relative flex h-[26px] min-w-[92px] flex-1 items-center rounded-[6px] border-0 bg-[var(--muted-fill,var(--gs-surface-subtle))] px-2 text-[11px] tabular-nums">
      <button
        type="button"
        onClick={() => {
          const el = inputRef.current;
          if (!el) return;
          if (typeof el.showPicker === "function") {
            try {
              el.showPicker();
              return;
            } catch {
              // fallback
            }
          }
          el.focus();
          el.click();
        }}
        className={`flex w-full min-w-0 items-center text-left font-mono text-[11px] tabular-nums ${
          iso
            ? "text-[var(--foreground,var(--gs-text))]"
            : "text-[var(--faint-foreground,var(--gs-text-subtle))]"
        }`}
      >
        <span className="truncate" data-date-iso={iso || ""}>
          {iso || "YYYY-MM-DD"}
        </span>
      </button>
      <input
        ref={inputRef}
        type="date"
        aria-label={label}
        lang="zh-CN"
        key={iso}
        defaultValue={iso}
        onChange={(e) => {
          if (e.target.value === iso) return;
          onCommit(fromDateInput(e.target.value));
        }}
        className="pointer-events-none absolute inset-0 h-full w-full opacity-0"
        tabIndex={-1}
      />
    </div>
  );
}

export interface TaskPropertiesInspectorProps {
  item: WorkItem;
  hasDetail: boolean;
  derivedLifecycle: DerivedTaskLifecycle | null;
  busy: boolean;
  memberOptions: StudioSelectOption[];
  memberMap: ReadonlyMap<string, ResolvedMemberDisplay>;
  currentMemberId: string | null;
  dependencies: ReadonlyArray<WorkItemDependency>;
  dependents: ReadonlyArray<WorkItemDependency>;
  itemIndexById: Record<string, { number?: number | null; title: string }>;
  workItems: ReadonlyArray<WorkItem>;
  viewModel: TaskDetailViewModel;
  variant: "aside" | "sheet";
  onCloseSheet?: () => void;
  onStatusChange: (next: string) => void;
  onPatch: (patch: {
    priority?: WorkItemPriority;
    startAt?: number | null;
    dueAt?: number | null;
    progressPct?: number;
    reviewPolicy?: WorkItemReviewPolicy;
  }) => void;
  onAssign: (memberId: string | null) => void;
  onOpenOriginThread: () => void;
  onOpenWorkItemInCol4: (targetItemId: string) => void;
  onOpenTarget: (target: TaskArtifactOpenTarget) => void;
  onOpenSummary: () => void;
}

/**
 * 静默任务属性栏：将原先挤在叙事主干的 3×3 属性表收纳至辅助侧，
 * 并提供关联文档快捷目录；辅助面板打开时自动让位，确保零双栏冗余。
 */
export function TaskPropertiesInspector({
  item,
  hasDetail,
  derivedLifecycle,
  busy,
  memberOptions,
  memberMap,
  currentMemberId,
  dependencies,
  dependents,
  itemIndexById,
  workItems,
  viewModel,
  variant,
  onCloseSheet,
  onStatusChange,
  onPatch,
  onAssign,
  onOpenOriginThread,
  onOpenWorkItemInCol4,
  onOpenTarget,
  onOpenSummary,
}: TaskPropertiesInspectorProps) {
  const statusValue =
    item.status === "in_progress" && derivedLifecycle?.stage === "reviewing"
      ? "reviewing"
      : item.status;

  const ownerName = resolveMemberDisplay(item.ownerMemberId, memberMap, {
    preferredName: item.owner?.displayName,
    fallbackLabel: "未指派",
    currentMemberId,
  }).displayName;

  const requesterName =
    item.requesterMemberId || item.requester
      ? resolveMemberDisplay(item.requesterMemberId, memberMap, {
          preferredName: item.requester?.displayName,
          fallbackLabel: "未记录",
          currentMemberId,
        }).displayName
      : "未记录";

  const hasDeps = dependencies.length + dependents.length > 0;

  const body = (
    <div className="flex flex-1 min-h-0 flex-col overflow-y-auto overscroll-contain gs-scroll-pane px-4 py-3.5 space-y-5 text-[12px]">
      <div className="space-y-3">
        <div className="grid grid-cols-[68px_minmax(0,1fr)] items-center gap-2">
          <span className="text-[11px] text-[var(--faint-foreground,var(--gs-text-subtle))]">
            状态
          </span>
          <StudioSelect
            ariaLabel="工作项状态"
            value={statusValue}
            onChange={onStatusChange}
            options={[...STATUS_OPTIONS]}
            size="sm"
            disabled={busy || !hasDetail}
          />
        </div>

        <div className="grid grid-cols-[68px_minmax(0,1fr)] items-center gap-2">
          <span className="text-[11px] text-[var(--faint-foreground,var(--gs-text-subtle))]">
            优先级
          </span>
          <StudioSelect
            ariaLabel="工作项优先级"
            value={item.priority}
            onChange={(v) => onPatch({ priority: v as WorkItemPriority })}
            options={[...PRIORITY_OPTIONS]}
            size="sm"
            className="gs-work-detail-priority-select"
            disabled={busy || !hasDetail}
          />
        </div>

        <div className="grid grid-cols-[68px_minmax(0,1fr)] items-center gap-2">
          <span className="text-[11px] text-[var(--faint-foreground,var(--gs-text-subtle))]">
            执行人
          </span>
          <StudioSelect
            ariaLabel="工作项执行人"
            value={item.assigneeMemberId ?? ""}
            preserveUnknownValue={false}
            onChange={(v) => onAssign(v || null)}
            options={memberOptions}
            size="sm"
            disabled={busy || !hasDetail}
          />
        </div>

        <div className="grid grid-cols-[68px_minmax(0,1fr)] items-center gap-2">
          <span className="text-[11px] text-[var(--faint-foreground,var(--gs-text-subtle))]">
            需求方
          </span>
          <span
            data-testid="work-detail-requester"
            className="truncate px-2 text-[12px] text-[var(--foreground,var(--gs-text))]"
          >
            {requesterName}
          </span>
        </div>

        <div className="grid grid-cols-[68px_minmax(0,1fr)] items-center gap-2">
          <span className="text-[11px] text-[var(--faint-foreground,var(--gs-text-subtle))]">
            看板负责
          </span>
          <span
            data-testid="work-detail-owner"
            className="truncate px-2 text-[12px] text-[var(--foreground,var(--gs-text))]"
          >
            {ownerName}
          </span>
        </div>

        <div
          className="grid grid-cols-[68px_minmax(0,1fr)] items-center gap-2"
          data-testid="work-detail-review-policy"
        >
          <span className="text-[11px] text-[var(--faint-foreground,var(--gs-text-subtle))]">
            验收策略
          </span>
          <StudioSelect
            ariaLabel="验收策略"
            testId="work-detail-review-policy-select"
            value={item.reviewPolicy ?? "require_review"}
            onChange={(v) => onPatch({ reviewPolicy: v as WorkItemReviewPolicy })}
            options={[...REVIEW_POLICY_OPTIONS]}
            size="sm"
            disabled={busy || !hasDetail}
          />
        </div>

        <div className="grid grid-cols-[68px_minmax(0,1fr)] items-center gap-2">
          <span className="text-[11px] text-[var(--faint-foreground,var(--gs-text-subtle))]">
            阶段
          </span>
          <div className="flex min-w-0 items-center gap-1.5 px-2 text-[12px] text-[var(--foreground,var(--gs-text))]">
            <span className="truncate">{item.phaseName || "未分阶段"}</span>
            {item.isMilestone ? (
              <span className="shrink-0 text-[11px] font-medium text-[var(--brand,var(--gs-accent-text))]">
                ◆ 里程碑
              </span>
            ) : null}
          </div>
        </div>

        <div className="space-y-1.5 pt-0.5">
          <span className="block text-[11px] text-[var(--faint-foreground,var(--gs-text-subtle))]">
            开始 / 截止
          </span>
          <div className="flex items-center gap-1.5">
            <IsoDateField
              label="开始日期"
              value={item.startAt}
              onCommit={(next) => {
                if (next !== item.startAt) onPatch({ startAt: next });
              }}
            />
            <IsoDateField
              label="截止日期"
              value={item.dueAt}
              onCommit={(next) => {
                if (next !== item.dueAt) onPatch({ dueAt: next });
              }}
            />
          </div>
        </div>

        <div className="space-y-1">
          <div className="flex items-center justify-between text-[11px] text-[var(--faint-foreground,var(--gs-text-subtle))]">
            <span>进度</span>
            <span className="font-mono tabular-nums text-[var(--foreground,var(--gs-text))]">
              {item.progressPct}%
            </span>
          </div>
          <input
            type="range"
            aria-label="工作项进度"
            min={0}
            max={100}
            step={5}
            value={item.progressPct}
            disabled={!hasDetail}
            style={{ "--gs-range-pct": `${item.progressPct}%` } as CSSProperties}
            onChange={(e) => onPatch({ progressPct: Number(e.target.value) })}
            className="gs-work-progress-range h-[24px] w-full"
          />
        </div>

        {item.originThreadId ? (
          <div className="grid grid-cols-[68px_minmax(0,1fr)] items-center gap-2">
            <span className="text-[11px] text-[var(--faint-foreground,var(--gs-text-subtle))]">
              需求来源
            </span>
            <button
              type="button"
              data-testid="work-detail-origin-thread-link"
              onClick={onOpenOriginThread}
              className="inline-flex h-[24px] items-center gap-1 justify-self-start rounded-[6px] border-0 bg-transparent px-2 text-[12px] font-medium text-[var(--brand,var(--gs-accent-text))] hover:underline"
            >
              <StudioIcon name="message" size="xs" aria-hidden />
              <span>来源对话</span>
            </button>
          </div>
        ) : null}
      </div>

      {/* Quick Artifact Directory */}
      {viewModel.allArtifacts.length > 0 || viewModel.consolidatedSummary?.canShowSummary ? (
        <div className="gs-hairline-t space-y-1.5 pt-3.5">
          <div className="flex items-center justify-between text-[11px] font-medium text-[var(--faint-foreground,var(--gs-text-subtle))]">
            <span>关联产出目录</span>
            <span className="font-mono tabular-nums">{viewModel.allArtifacts.length}</span>
          </div>
          <div className="space-y-0.5">
            {viewModel.consolidatedSummary?.canShowSummary ? (
              <button
                type="button"
                data-testid="props-quick-summary-link"
                onClick={onOpenSummary}
                className="flex w-full items-center justify-between gap-2 rounded-[6px] border-0 bg-transparent px-1.5 py-1.5 text-left text-[12px] font-medium text-[var(--foreground,var(--gs-text-strong))] transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
              >
                <span className="flex min-w-0 items-center gap-1.5">
                  <StudioIcon name="clipboard-check" size="xs" className="shrink-0 opacity-75" aria-hidden />
                  <span className="truncate">汇总验收报告</span>
                </span>
                <StudioIcon name="chevron-right" size="xs" className="shrink-0 opacity-50" aria-hidden />
              </button>
            ) : null}
            {viewModel.artifactGroups.map((group) => (
              <button
                key={group.kind}
                type="button"
                data-testid={`props-quick-group-${group.kind}`}
                onClick={() => onOpenTarget(group.items[0]!.openTarget)}
                className="flex w-full items-center justify-between gap-2 rounded-[6px] border-0 bg-transparent px-1.5 py-1.5 text-left text-[12px] text-[var(--muted-foreground,var(--gs-text-secondary))] transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text-strong))]"
              >
                <span className="truncate">{group.label}</span>
                <span className="shrink-0 font-mono text-[11px] tabular-nums text-[var(--faint-foreground,var(--gs-text-subtle))]">
                  {group.count}
                </span>
              </button>
            ))}
          </div>
        </div>
      ) : null}

      {/* Dependencies */}
      {hasDeps ? (
        <div className="gs-hairline-t space-y-1.5 pt-3.5">
          <div className="text-[11px] font-medium text-[var(--faint-foreground,var(--gs-text-subtle))]">
            前后置依赖 ({dependencies.length + dependents.length})
          </div>
          <div className="space-y-0.5">
            {dependencies.map((dep) => {
              const info = itemIndexById[dep.dependsOnItemId];
              const linked = workItems.find((w) => w.id === dep.dependsOnItemId);
              return (
                <button
                  key={`up-${dep.dependsOnItemId}`}
                  type="button"
                  onClick={() => onOpenWorkItemInCol4(dep.dependsOnItemId)}
                  className="flex w-full items-center justify-between gap-2 rounded-[6px] border-0 bg-transparent px-1.5 py-1.5 text-left text-[12px] transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
                >
                  <span className="flex min-w-0 items-center gap-1.5">
                    <StatusDot tone={linked ? STATUS_TONE[linked.status] : "neutral"} size={6} />
                    <span className="truncate text-[var(--foreground,var(--gs-text))]">
                      {info?.number ? `${formatWorkItemKey({ number: info.number })} ` : ""}
                      {info?.title ?? dep.dependsOnItemId}
                    </span>
                  </span>
                  <span className="shrink-0 text-[11px] text-[var(--faint-foreground,var(--gs-text-subtle))]">
                    前置
                  </span>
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
                  className="flex w-full items-center justify-between gap-2 rounded-[6px] border-0 bg-transparent px-1.5 py-1.5 text-left text-[12px] transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
                >
                  <span className="flex min-w-0 items-center gap-1.5">
                    <StatusDot tone={linked ? STATUS_TONE[linked.status] : "neutral"} size={6} />
                    <span className="truncate text-[var(--foreground,var(--gs-text))]">
                      {info?.number ? `${formatWorkItemKey({ number: info.number })} ` : ""}
                      {info?.title ?? dep.itemId}
                    </span>
                  </span>
                  <span className="shrink-0 text-[11px] text-[var(--faint-foreground,var(--gs-text-subtle))]">
                    后续
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      ) : null}
    </div>
  );

  if (variant === "sheet") {
    return (
      <div
        data-testid="work-detail-properties-sheet"
        className="fixed inset-0 z-[60] flex items-end justify-center bg-black/45 lg:items-center"
        onClick={(e) => {
          if (e.target === e.currentTarget) onCloseSheet?.();
        }}
      >
        <div className="flex max-h-[80%] w-full max-w-[440px] flex-col overflow-hidden rounded-t-[16px] lg:rounded-[14px] gs-ring-hairline-menu bg-[var(--page-canvas,var(--gs-surface))]">
          <div className="gs-hairline-b flex h-[44px] shrink-0 items-center justify-between px-4">
            <span className="text-[13px] font-semibold text-[var(--foreground,var(--gs-text-strong))]">
              任务属性
            </span>
            <IconActionButton
              icon="close"
              size="sm"
              label="关闭任务属性"
              onClick={() => onCloseSheet?.()}
            />
          </div>
          {body}
        </div>
      </div>
    );
  }

  return (
    <aside
      data-col3-allowed-aside="true"
      data-testid="work-detail-properties-inspector"
      aria-label="任务属性"
      className="gs-task-properties-aside gs-hairline-l flex w-[288px] shrink-0 min-h-0 flex-col overflow-hidden bg-[var(--sidebar,var(--gs-sidebar))]"
    >
      <div className="gs-hairline-b flex h-[38px] shrink-0 items-center justify-between px-4">
        <span className="text-[11px] font-semibold text-[var(--muted-foreground,var(--gs-text-muted))]">
          任务属性
        </span>
        <span className="font-mono text-[11px] tabular-nums text-[var(--faint-foreground,var(--gs-text-subtle))]">
          {formatWorkItemKey(item)}
        </span>
      </div>
      {body}
    </aside>
  );
}

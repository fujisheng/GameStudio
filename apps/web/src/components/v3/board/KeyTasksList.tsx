import type { WorkItem } from "@gamestudio/protocol";
import { formatWorkItemKey, isFocusWorkItem } from "../../../lib/v3/key-tasks";
import { StudioIcon } from "../../icons";
import { Badge } from "../../ui/Badge";
import { Card } from "../../ui/Card";
import { ProgressBar } from "../../ui/ProgressBar";
import { StatusDot, type StatusDotTone } from "../../ui/StatusDot";
import { MemberAvatar } from "../../MemberAvatar";

export interface KeyTasksListProps {
  items: ReadonlyArray<WorkItem>;
  onOpenWorkItem: (itemId: string) => void;
  onViewAll?: () => void;
}

const STATUS_META: Record<string, { label: string; tone: StatusDotTone }> = {
  planned: { label: "待办", tone: "neutral" },
  in_progress: { label: "进行中", tone: "accent" },
  waiting: { label: "等待外部", tone: "neutral" },
  needs_you: { label: "待拍板", tone: "warning" },
  blocked: { label: "受阻", tone: "danger" },
  done: { label: "已完成", tone: "success" },
  canceled: { label: "已取消", tone: "neutral" },
};

const PRIORITY_TONE: Record<string, "danger" | "warning" | "neutral"> = {
  p0: "danger",
  p1: "warning",
  p2: "neutral",
  p3: "neutral",
};

function formatShortMonthDay(ts: number | null): string | null {
  if (!ts) return null;
  const d = new Date(ts);
  return `${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function readAvatarField(
  avatar: Record<string, unknown> | null | undefined,
  keys: readonly string[],
): string | null {
  if (!avatar || typeof avatar !== "object") return null;
  for (const k of keys) {
    const v = avatar[k];
    if (typeof v === "string" && v.trim()) return v.trim();
  }
  return null;
}

export function KeyTasksList({ items, onOpenWorkItem, onViewAll }: KeyTasksListProps) {
  return (
    <Card testId="key-tasks-list" padding="none" className="gs-v2-board-card-shell gs-squircle overflow-hidden">
      <div className="gs-hairline-b flex items-center justify-between gap-2 px-3.5 py-2.5">
        <div className="flex items-center gap-2 min-w-0">
          <h2 className="gs-v3-board-section-title truncate">重点任务</h2>
          <span className="text-[11px] leading-[15px] tabular-nums text-[var(--muted-foreground,var(--gs-text-muted))]">
            {items.length} 项
          </span>
        </div>
        {onViewAll ? (
          <button
            type="button"
            onClick={onViewAll}
            className="inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-[11px] leading-[15px] text-[var(--muted-foreground,var(--gs-text-muted))] transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text-strong))]"
          >
            <span>查看全部</span>
            <StudioIcon name="arrow-right" size="xs" aria-hidden />
          </button>
        ) : null}
      </div>

      {items.length === 0 ? (
        <div className="px-4 py-6 text-center text-[12px] leading-4 text-[var(--muted-foreground,var(--gs-text-muted))]">
          当前筛选下暂无重点任务。
        </div>
      ) : (
        <div className="divide-y divide-[var(--border,var(--gs-border))]">
          {items.map((item) => {
            const st = STATUS_META[item.status] ?? { label: item.status, tone: "neutral" as const };
            const focus = isFocusWorkItem(item);
            const due = formatShortMonthDay(item.dueAt);
            const assignee = item.assignee ?? item.owner ?? null;
            const overdue = Boolean(item.healthFlags?.includes("overdue"));
            return (
              <button
                key={item.id}
                type="button"
                data-testid={`key-task-row-${item.id}`}
                onClick={() => onOpenWorkItem(item.id)}
                className="flex w-full min-w-0 items-center gap-3 px-3.5 py-2.5 text-left transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
              >
                <StatusDot
                  tone={st.tone}
                  size={7}
                  pulse={item.status === "in_progress"}
                />
                <span className="w-12 shrink-0 font-mono text-[11px] leading-[15px] tabular-nums text-[var(--muted-foreground,var(--gs-text-muted))]">
                  {formatWorkItemKey(item)}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex min-w-0 items-center gap-1.5">
                    <span className="truncate text-[13px] font-medium leading-[18px] text-[var(--foreground,var(--gs-text-strong))]">
                      {item.title}
                    </span>
                    {focus ? <Badge tone="accent">重点</Badge> : null}
                    <Badge tone={PRIORITY_TONE[item.priority] ?? "neutral"}>
                      {item.priority.toUpperCase()}
                    </Badge>
                  </div>
                </div>
                <div className="hidden w-24 shrink-0 sm:block">
                  <ProgressBar
                    value={item.progressPct}
                    tone={item.status === "blocked" ? "danger" : "accent"}
                    size="sm"
                    label={`${item.title} 进度`}
                    showValue
                  />
                </div>
                {due ? (
                  <span
                    className={`hidden w-16 shrink-0 text-right text-[11px] leading-[15px] tabular-nums md:inline ${
                      overdue ? "font-medium text-[var(--destructive,var(--gs-danger))]" : "text-[var(--muted-foreground,var(--gs-text-muted))]"
                    }`}
                  >
                    截止 {due}
                  </span>
                ) : (
                  <span className="hidden w-16 shrink-0 text-right text-[11px] leading-[15px] text-[var(--faint-foreground,var(--gs-text-subtle))] md:inline">
                    未排期
                  </span>
                )}
                <div className="hidden w-20 shrink-0 items-center justify-end gap-1.5 lg:flex">
                  {assignee ? (
                    <>
                      <MemberAvatar
                        kind={assignee.kind === "human" ? "human" : "bot"}
                        avatarId={readAvatarField(assignee.avatar, ["avatarId", "presetId"])}
                        avatarUrl={readAvatarField(assignee.avatar, ["customUrl", "avatarUrl", "url"])}
                        displayName={assignee.displayName}
                        size="xs"
                      />
                      <span className="truncate text-[11px] leading-[15px] text-[var(--muted-foreground,var(--gs-text-secondary))]">
                        {assignee.displayName}
                      </span>
                    </>
                  ) : (
                    <span className="text-[11px] leading-[15px] text-[var(--faint-foreground,var(--gs-text-subtle))]">未指派</span>
                  )}
                </div>
                <span className="shrink-0 text-[11px] leading-[15px] text-[var(--muted-foreground,var(--gs-text-muted))] sm:hidden">
                  {st.label}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </Card>
  );
}

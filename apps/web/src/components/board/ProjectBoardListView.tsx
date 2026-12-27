import { useEffect, useState } from "react";
import {
  deriveTaskLifecycleStage,
  type OrgMemberSummary,
  type ProjectOrgMember,
  type WorkItem,
  type WorkItemStatus,
} from "@gamestudio/protocol";
import { buildMemberDisplayMap, resolveMemberDisplay } from "../../lib/member-display";
import { useOptionalStudio } from "../../lib/store";
import { StudioIcon } from "../icons";
import { StudioSelect } from "../ui/StudioSelect";
import { ProgressBar } from "../ui/ProgressBar";
import { HighlightedText } from "../ui/HighlightedText";
import { StatusDot, type StatusDotTone } from "../ui/StatusDot";
import { formatWorkItemKey } from "../../lib/v3/key-tasks";
import { MemberMicroBadge, PriorityMicroText } from "./WorkItemCard";

interface ProjectBoardListViewProps {
  items: WorkItem[];
  projectMembers?: ProjectOrgMember[];
  currentMemberId?: string | null;
  searchQuery?: string;
  onOpen: (itemId: string) => void;
  onOpenInDock?: (itemId: string) => void;
  onOpenReport?: (itemId: string) => void;
  onClaim: (item: WorkItem) => void;
  onStatusChange: (item: WorkItem, nextStatus: WorkItemStatus) => void;
}

const STATUS_OPTIONS = [
  { value: "planned", label: "待办" },
  { value: "in_progress", label: "进行中" },
  { value: "waiting", label: "等待外部" },
  { value: "needs_you", label: "待我拍板" },
  { value: "blocked", label: "阻塞" },
  { value: "done", label: "已完成" },
  { value: "canceled", label: "已取消" },
];

const STATUS_TONE: Record<WorkItemStatus, StatusDotTone> = {
  planned: "neutral",
  in_progress: "info",
  waiting: "neutral",
  needs_you: "warning",
  blocked: "danger",
  done: "success",
  canceled: "neutral",
};

function fmtDate(ts: number | null): string {
  if (!ts) return "—";
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function ProjectBoardListView({
  items,
  projectMembers = [],
  currentMemberId,
  searchQuery,
  onOpen,
  onOpenInDock,
  onOpenReport,
  onClaim,
  onStatusChange,
}: ProjectBoardListViewProps) {
  const studio = useOptionalStudio();
  const [isMobileList, setIsMobileList] = useState(
    typeof window !== "undefined" ? window.innerWidth < 768 : false,
  );
  useEffect(() => {
    const onResize = () => setIsMobileList(window.innerWidth < 768);
    onResize();
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  const effectiveCurrentMemberId = currentMemberId ?? studio?.currentMemberId ?? null;
  const memberMap = buildMemberDisplayMap(
    [
      ...projectMembers,
      ...(studio?.members ?? []),
      ...items.flatMap((it) => [it.owner, it.assignee]),
    ],
    {
      currentMemberId: effectiveCurrentMemberId,
      currentUserId: studio?.user?.id ?? null,
      currentUser: studio?.user ?? null,
    },
  );
  if (items.length === 0) {
    return (
      <div className="rounded-2xl border border-dashed border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] p-10 text-center text-[12px] leading-4 text-[var(--gs-text-muted)]">
        当前筛选条件下暂无任务。
      </div>
    );
  }

  return (
    <div
      className="gs-v2-board-surface gs-board-list-wrap gs-squircle overflow-hidden"
      data-testid="board-list-view"
    >
      {/* Mobile (<768px) compact card rows */}
      {isMobileList ? (
      <div
        data-testid="board-list-mobile-cards"
        className="divide-y divide-[var(--border,var(--gs-border))] md:hidden"
      >
        {items.map((item) => {
          const overdue = Boolean(item.healthFlags?.includes("overdue"));
          const statusLabel =
            STATUS_OPTIONS.find((opt) => opt.value === item.status)?.label ?? item.status;
          const resolved = item.assigneeMemberId
            ? resolveMemberDisplay(item.assigneeMemberId, memberMap, {
                preferredName: item.assignee?.displayName,
                kind: item.assignee?.kind,
                currentMemberId: effectiveCurrentMemberId,
              })
            : null;
          return (
            <button
              key={`m-${item.id}`}
              type="button"
              data-testid={`board-list-mobile-card-${item.id}`}
              onClick={() => onOpen(item.id)}
              className="flex w-full flex-col items-stretch gap-2 overflow-hidden px-3 py-2.5 text-left transition-colors active:bg-[var(--surface-hover,var(--gs-surface-hover))]"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 text-[11px] leading-[15px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                    <span className="font-mono tabular-nums">{formatWorkItemKey(item)}</span>
                    {item.phaseName ? (
                      <span className="truncate text-[11px] leading-[15px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                        ◇ {item.phaseName}
                      </span>
                    ) : null}
                  </div>
                  <div className="mt-0.5 text-[13px] font-medium leading-[18px] text-[var(--foreground,var(--gs-text-strong))]">
                    <HighlightedText text={item.title} query={searchQuery} />
                  </div>
                </div>
                <span className="inline-flex shrink-0 items-center gap-1.5 text-[11px] font-medium leading-[15px] text-[var(--muted-foreground,var(--gs-text-secondary))]">
                  {item.status === "done" ? (
                    <StudioIcon
                      name="check-circle"
                      size="xs"
                      className="shrink-0 text-[var(--muted-foreground,var(--gs-text-muted))]"
                      aria-hidden
                    />
                  ) : (
                    <StatusDot
                      tone={STATUS_TONE[item.status] ?? "neutral"}
                      size={6}
                      pulse={item.status === "in_progress"}
                    />
                  )}
                  <span>{statusLabel}</span>
                </span>
              </div>
              <div className="flex items-center justify-between gap-2 text-[11px] leading-[15px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                <div className="flex min-w-0 items-center gap-2">
                  <PriorityMicroText priority={item.priority} />
                  <span className="truncate">
                    {resolved && !resolved.isUnknown
                      ? resolved.displayName
                      : item.assignee?.displayName || "未指派"}
                  </span>
                </div>
                <span
                  className={`shrink-0 tabular-nums ${
                    overdue ? "font-medium text-[var(--destructive,var(--gs-danger))]" : ""
                  }`}
                >
                  {fmtDate(item.dueAt)}
                </span>
              </div>
              <ProgressBar
                value={item.progressPct}
                size="sm"
                tone={item.status === "blocked" ? "danger" : item.status === "done" ? "success" : "accent"}
                label={`${item.title} 进度`}
                showValue
              />
            </button>
          );
        })}
      </div>
      ) : (
      /* Desktop table */
      <div className="hidden overflow-x-auto md:block">
      <table className="gs-board-list-table w-full table-fixed border-collapse text-left text-[12px] leading-4">
        <thead>
          <tr className="gs-hairline-b bg-[color-mix(in_oklab,var(--muted-fill,var(--gs-surface-subtle))_60%,transparent)] text-[11px] font-medium leading-[15px] text-[var(--muted-foreground,var(--gs-text-muted))]">
            <th className="gs-bl-col-key w-[68px] whitespace-nowrap px-3 py-2.5">编号</th>
            <th className="gs-bl-col-title min-w-[160px] whitespace-nowrap px-3 py-2.5">标题</th>
            <th className="gs-bl-col-status w-[124px] whitespace-nowrap px-3 py-2.5">状态</th>
            <th className="gs-bl-col-priority w-[64px] whitespace-nowrap px-3 py-2.5">优先级</th>
            <th className="gs-bl-col-assignee w-[124px] whitespace-nowrap px-3 py-2.5">执行人</th>
            <th className="gs-bl-col-due w-[104px] whitespace-nowrap px-3 py-2.5">截止日期</th>
            <th className="gs-bl-col-progress w-[124px] whitespace-nowrap px-3 py-2.5 text-right">进度</th>
          </tr>
        </thead>
        <tbody>
          {items.map((item) => {
            const overdue = Boolean(item.healthFlags?.includes("overdue"));
            const isClosed = item.status === "done" || item.status === "canceled";
            const showPhase =
              Boolean(item.phaseName?.trim()) &&
              !(item.isMilestone && item.phaseName?.trim() === item.title.trim());
            return (
              <tr
                key={item.id}
                className={`gs-v2-board-list-row group ${isClosed ? "opacity-75" : ""}`}
              >
                <td className="gs-bl-col-key h-[42px] px-3 py-1.5 align-middle font-mono text-[11px] leading-[15px] tabular-nums text-[var(--muted-foreground,var(--gs-text-muted))]">
                  {formatWorkItemKey(item)}
                </td>
                <td className="gs-bl-col-title h-[42px] min-w-[160px] px-3 py-1.5 align-middle">
                  <div className="flex min-w-0 items-center gap-2 overflow-hidden">
                    {item.isMilestone ? (
                      <span
                        title="里程碑"
                        className="shrink-0 text-[11px] leading-[15px] text-[var(--brand,var(--gs-accent))]"
                      >
                        ◆
                      </span>
                    ) : null}
                    <button
                      type="button"
                      onClick={(e) => {
                        if (e.metaKey || e.ctrlKey) {
                          (onOpenInDock ?? onOpen)(item.id);
                          return;
                        }
                        onOpen(item.id);
                      }}
                      className={`min-w-0 flex-1 truncate text-left text-[13px] font-medium leading-[18px] hover:text-[var(--brand,var(--gs-accent-text))] ${
                        isClosed
                          ? "text-[var(--muted-foreground,var(--gs-text-muted))] line-through"
                          : "text-[var(--foreground,var(--gs-text-strong))]"
                      }`}
                    >
                      <HighlightedText text={item.title} query={searchQuery} />
                    </button>
                    {(() => {
                      const derived = deriveTaskLifecycleStage({
                        status: item.status,
                        lifecycleStage: item.lifecycleStage,
                        actualStartAt: item.actualStartAt,
                        archivedAt: item.archivedAt,
                        needsYouPayload: item.needsYouPayload,
                        linkedTickets: item.linkedTickets,
                        hasPlan: item.hasPlan,
                        explorePlanIds: item.explorePlanIds,
                        reportCount: item.reportCount,
                      });
                      return (
                        <>
                          {derived.needsYou ? (
                            <span className="inline-flex shrink-0 items-center gap-1 text-[11px] font-medium text-[var(--warning,var(--gs-warning))]">
                              <StatusDot tone="warning" size={6} />
                              <span>待拍板</span>
                            </span>
                          ) : derived.exception === "blocked" ? (
                            <span className="shrink-0 text-[11px] font-medium text-[var(--destructive,var(--gs-danger))]">
                              阻塞
                            </span>
                          ) : derived.exception === "failed" ? (
                            <span className="shrink-0 text-[11px] font-medium text-[var(--destructive,var(--gs-danger))]">
                              失败
                            </span>
                          ) : derived.stage === "reviewing" ? (
                            <span className="shrink-0 text-[11px] text-[var(--info,var(--gs-accent-text))]">
                              验收中
                            </span>
                          ) : derived.stage === "planning" ? (
                            <span className="shrink-0 text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                              方案中
                            </span>
                          ) : null}
                          {(item.reportCount ?? 0) > 0 ? (
                            <button
                              type="button"
                              data-testid={`board-list-report-btn-${item.id}`}
                              aria-label="查看交付报告"
                              title={`${item.reportCount} 份交付报告`}
                              onClick={(e) => {
                                e.stopPropagation();
                                if (onOpenReport) {
                                  onOpenReport(item.id);
                                } else {
                                  onOpen(item.id);
                                }
                              }}
                              className="inline-flex h-5 shrink-0 items-center gap-0.5 rounded border-0 bg-transparent px-1 text-[11px] font-mono tabular-nums text-[var(--muted-foreground,var(--gs-text-muted))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text-strong))]"
                            >
                              <StudioIcon name="clipboard-check" size="xs" aria-hidden />
                              <span>{item.reportCount}</span>
                            </button>
                          ) : null}
                        </>
                      );
                    })()}
                    {showPhase ? (
                      <span className="gs-bl-phase-tag max-w-[136px] shrink-0 truncate whitespace-nowrap text-[11px] leading-[15px] text-[var(--faint-foreground,var(--gs-text-subtle))]">
                        ◇ {item.phaseName}
                      </span>
                    ) : null}
                  </div>
                </td>
                <td className="gs-bl-col-status h-[42px] px-3 py-1.5 align-middle">
                  <div className="flex w-full min-w-0 items-center gap-1.5">
                    {item.status === "done" ? (
                      <StudioIcon
                        name="check-circle"
                        size="xs"
                        className="shrink-0 text-[var(--muted-foreground,var(--gs-text-muted))]"
                        aria-hidden
                      />
                    ) : (
                      <StatusDot
                        tone={STATUS_TONE[item.status] ?? "neutral"}
                        size={6}
                        pulse={item.status === "in_progress"}
                      />
                    )}
                    <div className="min-w-0 flex-1">
                      <StudioSelect
                        value={item.status}
                        onChange={(v) => onStatusChange(item, v as WorkItemStatus)}
                        options={STATUS_OPTIONS}
                        size="sm"
                        className="w-full"
                      />
                    </div>
                  </div>
                </td>
                <td className="gs-bl-col-priority h-[42px] px-3 py-1.5 align-middle">
                  <PriorityMicroText
                    priority={item.priority}
                    className={isClosed ? "opacity-60" : ""}
                  />
                </td>
                <td className="gs-bl-col-assignee h-[42px] px-3 py-1.5 align-middle">
                  {item.assignee || item.assigneeMemberId ? (
                    (() => {
                      const resolved = item.assigneeMemberId
                        ? resolveMemberDisplay(item.assigneeMemberId, memberMap, {
                            preferredName: item.assignee?.displayName,
                            kind: item.assignee?.kind,
                            currentMemberId: effectiveCurrentMemberId,
                          })
                        : null;
                      const summary: OrgMemberSummary | null =
                        item.assignee ??
                        (resolved && !resolved.isUnknown
                          ? {
                              id: resolved.id,
                              kind: resolved.kind as OrgMemberSummary["kind"],
                              displayName: resolved.displayName,
                              slug: null,
                              userId: null,
                              avatar: {
                                ...(resolved.avatarId ? { avatarId: resolved.avatarId } : {}),
                                ...(resolved.avatarUrl ? { avatarUrl: resolved.avatarUrl } : {}),
                              },
                            }
                          : null);
                      return (
                        <MemberMicroBadge
                          member={summary}
                          memberId={item.assigneeMemberId}
                          isCurrentUser={Boolean(
                            effectiveCurrentMemberId &&
                              item.assigneeMemberId === effectiveCurrentMemberId,
                          )}
                        />
                      );
                    })()
                  ) : (
                    <div className="inline-flex min-w-0 items-center gap-1.5 text-[11px] leading-[15px]">
                      <span
                        aria-hidden="true"
                        className="inline-block h-4 w-4 shrink-0 rounded-full border border-dashed border-[var(--faint-foreground,var(--gs-border-strong))]"
                      />
                      <span className="truncate text-[var(--faint-foreground,var(--gs-text-subtle))]">
                        未指派
                      </span>
                      <button
                        type="button"
                        onClick={() => onClaim(item)}
                        className="shrink-0 rounded px-1 py-0.5 text-[11px] font-medium leading-[15px] text-[var(--muted-foreground,var(--gs-text-muted))] opacity-0 transition hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text-strong))] group-hover:opacity-100 focus-visible:opacity-100"
                      >
                        认领
                      </button>
                    </div>
                  )}
                </td>
                <td
                  className={`gs-bl-col-due h-[42px] whitespace-nowrap px-3 py-1.5 align-middle text-[12px] leading-4 tabular-nums ${
                    overdue
                      ? "font-medium text-[var(--destructive,var(--gs-danger))]"
                      : "text-[var(--muted-foreground,var(--gs-text-secondary))]"
                  }`}
                >
                  {fmtDate(item.dueAt)}
                </td>
                <td className="gs-bl-col-progress gs-board-progress-track h-[42px] px-3 py-1.5 align-middle text-right tabular-nums text-[var(--muted-foreground,var(--gs-text-secondary))]">
                  <ProgressBar
                    value={item.progressPct}
                    size="sm"
                    tone={
                      item.status === "blocked"
                        ? "danger"
                        : item.status === "done"
                          ? "success"
                          : item.status === "needs_you"
                            ? "warning"
                            : "accent"
                    }
                    label={`${item.title} 进度`}
                    showValue
                  />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      </div>
      )}
    </div>
  );
}

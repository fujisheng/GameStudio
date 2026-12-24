import { useEffect, useState } from "react";
import type {
  OrgMemberSummary,
  ProjectOrgMember,
  WorkItem,
  WorkItemStatus,
} from "@gamestudio/protocol";
import { buildMemberDisplayMap, resolveMemberDisplay } from "../../lib/member-display";
import { useOptionalStudio } from "../../lib/store";
import { StudioSelect } from "../ui/StudioSelect";
import { ProgressBar } from "../ui/ProgressBar";
import { HighlightedText } from "../v3/board/BoardFilterBar";
import { formatWorkItemKey } from "../../lib/v3/key-tasks";
import { MemberMicroBadge } from "./WorkItemCard";

interface ProjectBoardListViewProps {
  items: WorkItem[];
  projectMembers?: ProjectOrgMember[];
  currentMemberId?: string | null;
  searchQuery?: string;
  onOpen: (itemId: string) => void;
  onClaim: (item: WorkItem) => void;
  onStatusChange: (item: WorkItem, nextStatus: WorkItemStatus) => void;
}

const STATUS_OPTIONS = [
  { value: "planned", label: "待办" },
  { value: "in_progress", label: "进行中" },
  { value: "waiting", label: "等待外部" },
  { value: "needs_you", label: "待拍板" },
  { value: "blocked", label: "受阻" },
  { value: "done", label: "已完成" },
  { value: "canceled", label: "已取消" },
];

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
      <div className="rounded-2xl border border-dashed border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] p-10 text-center text-xs text-[var(--gs-text-muted)]">
        当前筛选条件下暂无任务。
      </div>
    );
  }

  return (
    <div
      className="rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface)]"
      data-testid="board-list-view"
    >
      {/* Mobile (<768px) compact card rows */}
      {isMobileList ? (
      <div
        data-testid="board-list-mobile-cards"
        className="divide-y divide-[var(--gs-border)] md:hidden"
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
              className="flex w-full flex-col items-stretch gap-2 overflow-hidden px-3 py-2.5 text-left transition-colors active:bg-[var(--gs-surface-hover)]"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 text-[10.5px] text-[var(--gs-text-muted)]">
                    <span className="font-mono tabular-nums">{formatWorkItemKey(item)}</span>
                    {item.phaseName ? (
                      <span className="rounded bg-[var(--gs-surface-subtle)] px-1.5 py-0.5 text-[10px]">
                        {item.phaseName}
                      </span>
                    ) : null}
                  </div>
                  <div className="mt-0.5 text-[13px] font-medium leading-5 text-[var(--gs-text-strong)]">
                    <HighlightedText text={item.title} query={searchQuery} />
                  </div>
                </div>
                <span className="shrink-0 rounded-full border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--gs-text-secondary)]">
                  {statusLabel}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--gs-text-muted)]">
                <div className="flex min-w-0 items-center gap-2">
                  <span className="uppercase font-medium text-[var(--gs-text-secondary)]">
                    {item.priority}
                  </span>
                  <span className="truncate">
                    {resolved && !resolved.isUnknown
                      ? resolved.displayName
                      : item.assignee?.displayName || "未指派"}
                  </span>
                </div>
                <span
                  className={`shrink-0 tabular-nums ${
                    overdue ? "font-medium text-[var(--gs-danger)]" : ""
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
      <table className="w-full min-w-[720px] border-collapse text-left text-xs">
        <thead>
          <tr className="border-b border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] text-[11px] font-medium text-[var(--gs-text-muted)]">
            <th className="px-3 py-2.5 w-16">编号</th>
            <th className="px-3 py-2.5">标题</th>
            <th className="px-3 py-2.5 w-28">状态</th>
            <th className="px-3 py-2.5 w-16">优先级</th>
            <th className="px-3 py-2.5 w-32">执行人</th>
            <th className="px-3 py-2.5 w-28">截止日期</th>
            <th className="px-3 py-2.5 w-24 text-right">进度</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-[var(--gs-border)]">
          {items.map((item) => {
            const overdue = Boolean(item.healthFlags?.includes("overdue"));
            return (
              <tr
                key={item.id}
                className="hover:bg-[var(--gs-surface-subtle)] transition-colors"
              >
                <td className="px-3 py-2 font-mono text-[var(--gs-text-muted)] tabular-nums">
                  {formatWorkItemKey(item)}
                </td>
                <td className="px-3 py-2">
                  <button
                    type="button"
                    onClick={() => onOpen(item.id)}
                    className="font-medium text-[var(--gs-text-strong)] hover:text-[var(--gs-accent-text,var(--gs-accent))] text-left"
                  >
                    <HighlightedText text={item.title} query={searchQuery} />
                  </button>
                  {item.phaseName && (
                    <span className="ml-2 rounded bg-[var(--gs-surface-subtle)] px-1.5 py-0.5 text-[10px] text-[var(--gs-text-muted)]">
                      {item.phaseName}
                    </span>
                  )}
                </td>
                <td className="px-3 py-2">
                  <StudioSelect
                    value={item.status}
                    onChange={(v) => onStatusChange(item, v as WorkItemStatus)}
                    options={STATUS_OPTIONS}
                    size="sm"
                  />
                </td>
                <td className="px-3 py-2 uppercase text-[11px] font-medium text-[var(--gs-text-secondary)]">
                  {item.priority}
                </td>
                <td className="px-3 py-2">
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
                    <button
                      type="button"
                      onClick={() => onClaim(item)}
                      className="rounded border border-[var(--gs-border-strong)] px-2 py-0.5 text-[11px] text-[var(--gs-text)] hover:bg-[var(--gs-surface-subtle)]"
                    >
                      认领
                    </button>
                  )}
                </td>
                <td
                  className={`px-3 py-2 tabular-nums ${
                    overdue ? "font-medium text-[var(--gs-danger)]" : "text-[var(--gs-text-secondary)]"
                  }`}
                >
                  {fmtDate(item.dueAt)}
                </td>
                <td className="px-3 py-2 text-right tabular-nums text-[var(--gs-text-secondary)]">
                  <ProgressBar
                    value={item.progressPct}
                    size="sm"
                    tone={item.status === "blocked" ? "danger" : item.status === "done" ? "success" : "accent"}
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

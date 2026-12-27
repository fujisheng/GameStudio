import { useCallback, useEffect, useMemo, useState } from "react";
import { api, type StudioGlobalBoardResponse } from "../../lib/api";
import {
  getWorkerStatusLabel,
  getWorkerStatusTone,
} from "../../lib/inspector-ordering";
import type {
  GlobalQueuePanePayload,
  RightDockPaneRenderContext,
} from "../../lib/right-dock";
import { useStudio } from "../../lib/store";
import { useScrollFeather } from "../../lib/use-scroll-feather";
import { StudioIcon } from "../icons";
import { FilterTrigger } from "../ui/FilterTrigger";
import { StatusDot } from "../ui/StatusDot";
import { InlineMenu } from "../v3/pages/PageHeader";
import { dispatchRightDockOpenMain, useRegisterRightDockShell } from "./RightDockShellBridge";

export function GlobalQueueRightDockPane({
  tab,
  openPane,
}: RightDockPaneRenderContext<GlobalQueuePanePayload>) {
  const { globalBoardVersion } = useStudio();
  const [board, setBoard] = useState<StudioGlobalBoardResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [projectFilter, setProjectFilter] = useState<string>("all");
  const { scrollRef } = useScrollFeather<HTMLDivElement>();

  const loadQueue = useCallback(async () => {
    if (typeof api.getGlobalDispatchBoard !== "function") return;
    setLoading(true);
    setError(null);
    try {
      const res = await api.getGlobalDispatchBoard({ limit: 40 });
      setBoard(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载全工作室执行队列失败");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadQueue();
  }, [loadQueue, globalBoardVersion]);

  useRegisterRightDockShell(tab.id, {
    openInMain: {
      label: "在全局调度看板打开",
      onClick: () => dispatchRightDockOpenMain({ target: "global_board" }),
    },
    onRefresh: () => void loadQueue(),
    refreshing: loading,
  });

  const projectOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const t of board?.tasks ?? []) {
      if (t.projectId) map.set(t.projectId, t.projectName || t.projectId);
    }
    return Array.from(map.entries()).map(([id, name]) => ({ id, name }));
  }, [board?.tasks]);

  const filteredTasks = useMemo(
    () =>
      (board?.tasks ?? []).filter(
        (t) => projectFilter === "all" || t.projectId === projectFilter,
      ),
    [board?.tasks, projectFilter],
  );
  const filteredReports = useMemo(
    () =>
      (board?.recentReports ?? []).filter(
        (r) => projectFilter === "all" || r.projectId === projectFilter,
      ),
    [board?.recentReports, projectFilter],
  );

  const capacityText =
    board?.capacity &&
    typeof board.capacity.max === "number" &&
    board.capacity.max > 0
      ? `${board.capacity.used ?? 0}/${board.capacity.max}`
      : null;

  return (
    <div
      ref={scrollRef}
      data-testid="drawer-global-queue-panel"
      className="flex-1 min-h-0 min-w-0 overflow-y-auto overflow-x-hidden overscroll-contain gs-scroll-pane gs-scroll-feather p-3.5 space-y-3 bg-[var(--page-canvas,var(--gs-surface))]"
    >
      <div className="flex h-8 items-center justify-between gap-2 border-b border-[var(--gs-hairline)] pb-1.5">
        <div className="flex items-center gap-2 min-w-0 text-[12px] text-[var(--gs-text-muted)]">
          <span className="tabular-nums font-medium text-[var(--gs-text)]">
            {capacityText ? `算力 ${capacityText}` : `排队 ${(board?.tasks ?? []).length}`}
          </span>
        </div>
        {projectOptions.length > 1 ? (
          <InlineMenu
            align="end"
            trigger={(tp) => (
              <FilterTrigger
                {...tp}
                label={
                  projectFilter === "all"
                    ? "全部项目"
                    : (projectOptions.find((o) => o.id === projectFilter)?.name ?? "筛选项目")
                }
                active={projectFilter !== "all"}
                testId="global-queue-project-filter"
              />
            )}
            items={[
              {
                id: "all",
                label: "全部项目",
                onSelect: () => setProjectFilter("all"),
              },
              ...projectOptions.map((opt) => ({
                id: opt.id,
                label: opt.name,
                onSelect: () => setProjectFilter(opt.id),
              })),
            ]}
          />
        ) : null}
      </div>

      {error && (
        <div className="gs-callout gs-callout-danger rounded-xl px-3 py-2 text-xs">
          {error}
        </div>
      )}

      {loading && !board ? (
        <div className="py-8 text-xs gs-text-muted text-center">
          正在加载全工作室执行队列…
        </div>
      ) : filteredTasks.length === 0 && filteredReports.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-10 px-4 text-center space-y-2">
          <StudioIcon name="layers" size="md" tone="muted" strokeWidth={1.5} />
          <div className="text-[13px] font-medium text-[var(--foreground,var(--gs-text))]">
            全工作室当前暂无运行或待处理工单
          </div>
          <p className="text-[12px] text-[var(--muted-foreground,var(--gs-text-muted))]">
            可在「通用调度」或单项目发起需求。
          </p>
        </div>
      ) : (
        <>
          {filteredTasks.length > 0 && (
            <div className="space-y-1">
              <div className="gs-section-label px-1 pb-1">
                跨项目工单 ({filteredTasks.length})
              </div>
              <div className="divide-y divide-[var(--border,var(--gs-hairline))]">
              {filteredTasks.map((task) => {
                const tone = getWorkerStatusTone(task.status);
                const openReport = () =>
                  openPane({
                    kind: "task_report",
                    fromRightDock: true,
                    title: task.title,
                    payload: {
                      projectId: task.projectId,
                      taskId: task.id,
                    },
                  });
                return (
                  <div
                    key={`${task.projectId}:${task.id}`}
                    role="button"
                    tabIndex={0}
                    data-testid={`drawer-global-task-${task.id}`}
                    title="点击在辅助面板打开任务报告"
                    onClick={openReport}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        openReport();
                      }
                    }}
                    className="w-full min-w-0 cursor-pointer overflow-hidden rounded-[6px] px-2 py-2.5 text-left space-y-1 transition hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
                  >
                    <div className="flex items-center justify-between gap-2 min-w-0">
                      <button
                        type="button"
                        title={`查看项目「${task.projectName}」概览`}
                        onClick={(e) => {
                          e.stopPropagation();
                          openPane({
                            kind: "project_overview",
                            fromRightDock: true,
                            payload: { projectId: task.projectId },
                          });
                        }}
                        className="border-0 bg-transparent p-0 text-[11px] font-medium truncate max-w-[140px] text-[var(--muted-foreground,var(--gs-text-secondary))] hover:text-[var(--foreground,var(--gs-text))] hover:underline"
                      >
                        {task.projectName}
                      </button>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <span className="inline-flex shrink-0 items-center gap-1.5 text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                          <StatusDot tone={tone} size={6} />
                          <span>{getWorkerStatusLabel(task.status)}</span>
                        </span>
                        <button
                          type="button"
                          data-testid={`drawer-global-task-chat-${task.id}`}
                          aria-label={`查看 ${task.title} 实时会话`}
                          title="查看实时会话"
                          onClick={(e) => {
                            e.stopPropagation();
                            openPane({
                              kind: "worker_session",
                              fromRightDock: true,
                              title: task.title,
                              payload: {
                                projectId: task.projectId,
                                jobId: task.id,
                              },
                            });
                          }}
                          className="gs-icon-btn inline-flex h-6 w-6 items-center justify-center rounded-md border-0 text-[var(--muted-foreground,var(--gs-text-muted))] transition hover:bg-[var(--muted-fill,var(--gs-surface-subtle))] hover:text-[var(--foreground,var(--gs-text))]"
                        >
                          <StudioIcon name="message" size="xs" />
                        </button>
                      </div>
                    </div>
                    <div className="text-xs font-semibold text-[var(--gs-text)] line-clamp-2 break-words [overflow-wrap:anywhere]">
                      {task.title}
                    </div>
                    {(task.reportSummary ||
                      task.blockedReason ||
                      task.liveToolTitle ||
                      task.resultSummary) && (
                      <div className="text-[11px] gs-text-muted line-clamp-2 break-words [overflow-wrap:anywhere]">
                        {task.reportSummary ||
                          task.blockedReason ||
                          task.liveToolTitle ||
                          task.resultSummary}
                      </div>
                    )}
                  </div>
                );
              })}
              </div>
            </div>
          )}

          {filteredReports.length > 0 && (
            <div className="space-y-1 pt-2 border-t border-[var(--border,var(--gs-hairline))]">
              <div className="gs-section-label px-1 pb-1">
                最新任务报告 ({filteredReports.length})
              </div>
              <div className="divide-y divide-[var(--border,var(--gs-hairline))]">
              {filteredReports.slice(0, 6).map((r) => (
                <button
                  key={`${r.projectId}:${r.taskId}`}
                  type="button"
                  onClick={() =>
                    openPane({
                      kind: "task_report",
                      fromRightDock: true,
                      title: r.title,
                      payload: { projectId: r.projectId, taskId: r.taskId },
                    })
                  }
                  className="w-full min-w-0 overflow-hidden rounded-[6px] border-0 bg-transparent px-2 py-2.5 text-left space-y-1 transition hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
                >
                  <div className="flex items-center justify-between gap-2 min-w-0">
                    <span className="text-[11px] font-medium text-[var(--muted-foreground,var(--gs-text-muted))] truncate max-w-[140px]">
                      {r.projectName}
                    </span>
                    <span className="text-[11px] gs-text-muted font-medium tabular-nums shrink-0">
                      完整度 {r.completenessScore}/{r.completenessTotal}
                    </span>
                  </div>
                  <div className="text-xs font-medium text-[var(--gs-text)] truncate">
                    {r.title}
                  </div>
                  <div className="text-[11px] gs-text-muted line-clamp-2 break-words [overflow-wrap:anywhere]">
                    {r.executiveSummary}
                  </div>
                </button>
              ))}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}

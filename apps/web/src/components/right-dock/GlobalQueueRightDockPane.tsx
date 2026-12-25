import { useCallback, useEffect, useState } from "react";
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
import { getStatusBadgeClass } from "../../lib/theme-tokens";
import { useScrollFeather } from "../../lib/use-scroll-feather";
import { StudioIcon } from "../icons";

export function GlobalQueueRightDockPane({
  openPane,
}: RightDockPaneRenderContext<GlobalQueuePanePayload>) {
  const { globalBoardVersion } = useStudio();
  const [board, setBoard] = useState<StudioGlobalBoardResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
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

  return (
    <div
      ref={scrollRef}
      data-testid="drawer-global-queue-panel"
      className="flex-1 min-h-0 min-w-0 overflow-y-auto overflow-x-hidden overscroll-contain gs-scroll-pane gs-scroll-feather p-4 space-y-3 bg-[var(--gs-surface)]"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <StudioIcon name="layers" size="sm" tone="muted" />
          <span className="text-[13px] font-semibold tracking-[-0.015em] text-[var(--gs-text)] truncate">
            全工作室执行队列
          </span>
          {board?.capacity &&
            typeof board.capacity.max === "number" &&
            board.capacity.max > 0 && (
              <span className="gs-badge gs-badge-neutral px-1.5 py-0 text-[10px] tabular-nums shrink-0">
                {board.capacity.used ?? 0}/{board.capacity.max}
              </span>
            )}
        </div>
        <button
          type="button"
          aria-label="刷新全局执行队列"
          onClick={() => void loadQueue()}
          className="gs-icon-btn rounded-md p-1 gs-text-muted hover:text-[var(--gs-text)]"
        >
          <StudioIcon name="refresh" size="xs" spin={loading} />
        </button>
      </div>

      {error && (
        <div className="gs-callout gs-callout-danger rounded-xl px-3 py-2 text-xs">
          {error}
        </div>
      )}

      {loading && !board ? (
        <div className="gs-card rounded-xl border p-4 text-xs gs-text-muted text-center">
          正在加载全工作室执行队列…
        </div>
      ) : (board?.tasks ?? []).length === 0 &&
        (board?.recentReports ?? []).length === 0 ? (
        <div className="gs-card rounded-xl border p-5 text-center space-y-1.5">
          <div className="text-xs font-medium text-[var(--gs-text)]">
            全工作室当前暂无运行或待处理工单
          </div>
          <p className="text-[11px] gs-text-muted">
            可在「通用调度」或单项目发起需求。
          </p>
        </div>
      ) : (
        <>
          {(board?.tasks ?? []).length > 0 && (
            <div className="space-y-2">
              <div className="gs-section-label px-0.5">
                跨项目工单 ({(board?.tasks ?? []).length})
              </div>
              {(board?.tasks ?? []).map((task) => {
                const tone = getWorkerStatusTone(task.status);
                const openReport = () =>
                  openPane({
                    kind: "task_report",
                    singletonKey: `report:${task.id}`,
                    title: task.title,
                    payload: { projectId: task.projectId, taskId: task.id },
                  });
                return (
                  <div
                    key={`${task.projectId}:${task.id}`}
                    role="button"
                    tabIndex={0}
                    data-testid={`drawer-global-task-${task.id}`}
                    title="点击查看任务状态与报告"
                    onClick={openReport}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        openReport();
                      }
                    }}
                    className="gs-list-item w-full min-w-0 cursor-pointer overflow-hidden rounded-xl border border-[var(--gs-border)] p-3 text-left space-y-1.5 hover:border-[var(--gs-border-strong)] transition"
                  >
                    <div className="flex items-center justify-between gap-2 min-w-0">
                      <span
                        title={task.projectName}
                        className="gs-badge gs-badge-neutral px-1.5 py-0 text-[10px] font-medium truncate max-w-[140px]"
                      >
                        {task.projectName}
                      </span>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <span
                          className={`${getStatusBadgeClass(tone)} shrink-0 px-1.5 py-0 text-[10px]`}
                        >
                          {getWorkerStatusLabel(task.status)}
                        </span>
                        <button
                          type="button"
                          data-testid={`drawer-global-task-chat-${task.id}`}
                          aria-label={`查看 ${task.title} 对话详情`}
                          title="在右侧栏打开子 Worker 实时会话"
                          onClick={(e) => {
                            e.stopPropagation();
                            openPane({
                              kind: "worker_session",
                              singletonKey: `worker:${task.id}`,
                              title: task.title,
                              payload: {
                                projectId: task.projectId,
                                jobId: task.id,
                              },
                            });
                          }}
                          className="gs-btn-ghost inline-flex h-5 w-5 items-center justify-center rounded-md border gs-text-muted transition hover:text-[var(--gs-text)]"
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
          )}

          {(board?.recentReports ?? []).length > 0 && (
            <div className="space-y-2 pt-1">
              <div className="gs-section-label px-0.5">
                最新任务报告 ({(board?.recentReports ?? []).length})
              </div>
              {(board?.recentReports ?? []).slice(0, 6).map((r) => (
                <button
                  key={`${r.projectId}:${r.taskId}`}
                  type="button"
                  onClick={() =>
                    openPane({
                      kind: "task_report",
                      singletonKey: `report:${r.taskId}`,
                      title: r.title,
                      payload: { projectId: r.projectId, taskId: r.taskId },
                    })
                  }
                  className="gs-list-item w-full min-w-0 overflow-hidden rounded-xl border border-[var(--gs-border)] p-3 text-left space-y-1 hover:border-[var(--gs-border-strong)] transition"
                >
                  <div className="flex items-center justify-between gap-2 min-w-0">
                    <span className="gs-badge gs-badge-neutral px-1.5 py-0 text-[10px] font-medium truncate max-w-[140px]">
                      {r.projectName}
                    </span>
                    <span className="text-[10px] gs-text-muted font-medium tabular-nums shrink-0">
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
          )}
        </>
      )}
    </div>
  );
}

import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import { StudioIcon } from "./icons";
import { api, type TaskDetailResponse } from "../lib/api";
import {
  BLOCKER_CATEGORY_LABELS,
  GATE_TYPE_LABELS,
  RUN_STATUS_LABELS,
  TASK_STATUS_LABELS,
  formatTimeShort,
  taskStatusBadgeClass,
} from "../lib/format";
import { MOTION_DURATIONS, useAnimatedPresence } from "../lib/motion";
import {
  clampRightPanelWidth,
  DEFAULT_RIGHT_PANEL_WIDTH,
  MIN_RIGHT_PANEL_WIDTH,
  useStudio,
} from "../lib/store";
import { ArtifactPreview } from "./ArtifactPreview";
import { TaskChatPanel } from "./TaskChatPanel";
import { PanelResizeHandle } from "./ui/PanelResizeHandle";
import { useScrollFeather } from "../lib/use-scroll-feather";

const GATE_STATUS_LABELS: Readonly<Record<string, string>> = {
  pending: "待处理",
  approved: "已通过",
  rejected: "已驳回",
  changes_requested: "待修改",
};

const BLOCKER_STATUS_LABELS: Readonly<Record<string, string>> = {
  open: "待解决",
  resolved: "已解决",
  waived: "已豁免",
};

type InspectorTab = "artifacts" | "chat" | "gates";

export function TaskInspectorDrawer() {
  const {
    activeInspectorTaskId,
    setActiveInspectorTaskId,
    openTaskInspector,
    taskVersionById,
    producerMemberId,
    members,
    refreshInbox,
    refreshChats,
    effectiveRightPanelWidth,
    rightPanelMaxAllowed,
    setRightPanelWidth,
    resetRightPanelWidth,
  } = useStudio();

  const [tab, setTab] = useState<InspectorTab>("artifacts");
  const [isResizing, setIsResizing] = useState(false);
  const [detail, setDetail] = useState<TaskDetailResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [actionBusyId, setActionBusyId] = useState<string | null>(null);
  const { scrollRef: bodyScrollRef } = useScrollFeather<HTMLDivElement>();
  const [actionError, setActionError] = useState<string | null>(null);
  const loadSeqRef = useRef(0);
  const displayTaskIdRef = useRef<string | null>(null);
  if (activeInspectorTaskId) {
    displayTaskIdRef.current = activeInspectorTaskId;
  }
  const presence = useAnimatedPresence(
    Boolean(activeInspectorTaskId),
    MOTION_DURATIONS.panel,
  );
  const effectiveTaskId =
    activeInspectorTaskId ?? (presence.mounted ? displayTaskIdRef.current : null);

  const loadDetail = useCallback(async (taskId: string) => {
    const reqSeq = ++loadSeqRef.current;
    setLoading(true);
    setActionError(null);
    try {
      const res = await api.getTaskDetail(taskId);
      if (loadSeqRef.current !== reqSeq) {
        return;
      }
      setDetail(res);
    } catch (err) {
      if (loadSeqRef.current !== reqSeq) {
        return;
      }
      setDetail(null);
      setActionError(err instanceof Error ? err.message : "加载任务详情失败");
    } finally {
      if (loadSeqRef.current === reqSeq) {
        setLoading(false);
      }
    }
  }, []);

  const inspectorTaskVersion = activeInspectorTaskId
    ? (taskVersionById[activeInspectorTaskId] ?? 0)
    : 0;

  useEffect(() => {
    if (!activeInspectorTaskId) {
      loadSeqRef.current += 1;
      setDetail(null);
      setActionError(null);
      setLoading(false);
      return;
    }
    setDetail((prev) => (prev?.task.id === activeInspectorTaskId ? prev : null));
    void loadDetail(activeInspectorTaskId);
  }, [activeInspectorTaskId, inspectorTaskVersion, loadDetail]);

  if (!presence.mounted || !effectiveTaskId) {
    return null;
  }

  const activeDetail =
    detail && detail.task.id === effectiveTaskId ? detail : null;
  const task = activeDetail?.task;
  const assignee = task?.assigneeMemberId
    ? members.find((m) => m.id === task.assigneeMemberId)
    : undefined;
  const latestRun = activeDetail?.runs[activeDetail.runs.length - 1] ?? null;

  const quickDecideGate = async (
    gateId: string,
    decision: "approved" | "changes_requested",
  ) => {
    setActionBusyId(gateId);
    setActionError(null);
    try {
      await api.decideGate(gateId, { decision });
      await Promise.all([
        loadDetail(effectiveTaskId),
        refreshInbox(),
        refreshChats(),
      ]);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "闸门裁决失败");
    } finally {
      setActionBusyId((prev) => (prev === gateId ? null : prev));
    }
  };

  const quickResolveBlocker = async (blockerId: string) => {
    setActionBusyId(blockerId);
    setActionError(null);
    try {
      await api.resolveBlocker(blockerId, {
        resolutionNote: "在任务检查器中标记已解决",
        resolvedByMemberId: producerMemberId ?? undefined,
      });
      await Promise.all([
        loadDetail(effectiveTaskId),
        refreshInbox(),
        refreshChats(),
      ]);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "解决卡点失败");
    } finally {
      setActionBusyId((prev) => (prev === blockerId ? null : prev));
    }
  };

  return (
    <>
      <div
        data-motion-state={presence.phase}
        onClick={() => setActiveInspectorTaskId(null)}
        className="gs-sheet-backdrop gs-modal-scrim fixed inset-0 z-30 lg:hidden"
      />
      <aside
        aria-label="任务检查器抽屉"
        data-motion-state={presence.phase}
        data-resizing={isResizing ? "true" : "false"}
        style={{ "--gs-right-panel-w": `${effectiveRightPanelWidth}px` } as CSSProperties}
        className="gs-execution-drawer gs-surface gs-desktop-dock fixed inset-x-0 bottom-0 z-40 flex h-[86dvh] max-h-[86dvh] flex-col rounded-t-[24px] border-t border-[var(--gs-border-strong)] gs-sheet pb-safe-flush lg:relative lg:inset-auto lg:z-auto lg:my-[var(--gs-shell-inset)] lg:mr-[var(--gs-shell-inset)] lg:h-[calc(100%-var(--gs-shell-inset)*2)] lg:max-h-none lg:w-[var(--gs-right-panel-w)] lg:shrink-0 lg:rounded-[var(--gs-shell-radius)] lg:border lg:border-[var(--gs-border)] lg:pb-0"
      >
        {Boolean(activeInspectorTaskId) && (
          <PanelResizeHandle
            side="right"
            testId="task-inspector-resize-handle"
            ariaLabel="调整任务检查栏宽度"
            width={effectiveRightPanelWidth}
            minWidth={MIN_RIGHT_PANEL_WIDTH}
            maxWidth={rightPanelMaxAllowed}
            defaultWidth={DEFAULT_RIGHT_PANEL_WIDTH}
            onWidthChange={(nextWidth) =>
              setRightPanelWidth(clampRightPanelWidth(nextWidth))
            }
            onReset={resetRightPanelWidth}
            onResizeStart={() => setIsResizing(true)}
            onResizeEnd={() => setIsResizing(false)}
          />
        )}
        <div className="flex h-full w-full min-w-0 flex-1 flex-col overflow-hidden rounded-[inherit]">
        <div className="flex shrink-0 justify-center pt-2.5 pb-1 lg:hidden">
          <div className="h-1 w-10 rounded-full bg-[var(--gs-border-strong)]" />
        </div>
      <div className="flex items-start justify-between gap-2 border-b border-[var(--gs-hairline)] p-4">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            {task && (
              <span
                className={`px-1.5 py-0.5 ${taskStatusBadgeClass(
                  task.status,
                )}`}
              >
                {TASK_STATUS_LABELS[task.status]}
              </span>
            )}
            <span className="gs-text-muted">
              {assignee ? assignee.displayName : "未指派"}
            </span>
          </div>
          <h3
            title={task?.title ?? undefined}
            className="text-sm font-semibold tracking-[-0.01em] text-[var(--gs-text)] truncate"
          >
            {task?.title ?? `加载任务 ${effectiveTaskId}...`}
          </h3>
          {task && (
            <div className="text-[11px] gs-text-muted min-w-0 break-words">
              进度 {task.progressPct}% ·{" "}
              {task.statusSummary || "等待状态更新"}
            </div>
          )}
        </div>

        <button
          type="button"
          aria-label="关闭任务检查器"
          onClick={() => setActiveInspectorTaskId(null)}
          className="gs-icon-btn gs-nav-item rounded-lg p-1 gs-text-muted hover:text-[var(--gs-text)]"
        >
          <StudioIcon name="close" size="md" />
        </button>
      </div>

      <div className="grid grid-cols-3 border-b border-[var(--gs-hairline)] bg-[var(--gs-surface-subtle)]/55 text-xs">
        {(
          [
            ["artifacts", "产物预览"],
            ["chat", "实时会话"],
            ["gates", "闸门与卡点"],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setTab(key)}
            className={`py-2 font-medium transition border-b-2 ${
              tab === key
                ? "border-[var(--gs-accent)] text-[var(--gs-text)] font-semibold bg-[var(--gs-surface)]"
                : "border-transparent gs-text-muted hover:text-[var(--gs-text)]"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      <div
        ref={bodyScrollRef}
        className="flex-1 min-w-0 overflow-y-auto overflow-x-hidden gs-scroll-pane gs-scroll-feather p-4 space-y-4"
      >
        {actionError && (
          <div
            role="alert"
            className="gs-callout gs-callout-danger rounded-xl px-3 py-2 text-xs"
          >
            {actionError}
          </div>
        )}

        {loading && !activeDetail ? (
          <p className="text-xs gs-text-muted">正在加载任务详情...</p>
        ) : null}

        {activeDetail && tab === "artifacts" && (
          <div className="space-y-4">
            {activeDetail.task.description && (
              <div className="gs-surface-subtle rounded-xl border p-3 text-xs text-[var(--gs-text-secondary)] whitespace-pre-wrap leading-relaxed">
                {activeDetail.task.description}
              </div>
            )}

            <div className="space-y-2">
              <h4 className="gs-section-label">
                任务产物 ({activeDetail.artifacts.length})
              </h4>
              {activeDetail.artifacts.length === 0 ? (
                <p className="text-xs gs-text-muted">暂无产出物</p>
              ) : (
                activeDetail.artifacts.map((art) => (
                  <ArtifactPreview
                    key={art.id}
                    artifact={art}
                    galleryArtifacts={activeDetail.artifacts}
                  />
                ))
              )}
            </div>

            {activeDetail.subtasks.length > 0 && (
              <div className="space-y-2">
                <h4 className="gs-section-label">
                  子任务 ({activeDetail.subtasks.length})
                </h4>
                <div className="space-y-1.5">
                  {activeDetail.subtasks.map((sub) => (
                    <button
                      key={sub.id}
                      type="button"
                      onClick={() => openTaskInspector(sub.id)}
                      className="gs-card gs-card-interactive flex w-full min-w-0 overflow-hidden items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs text-[var(--gs-text)]"
                    >
                      <span className="min-w-0 flex-1 truncate">{sub.title}</span>
                      <span className="text-[11px] gs-text-muted shrink-0">
                        {TASK_STATUS_LABELS[sub.status]}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {activeDetail && tab === "chat" && (
          <TaskChatPanel
            taskId={activeDetail.task.id}
            taskTitle={activeDetail.task.title}
            taskStatus={activeDetail.task.status}
            activeRunId={activeDetail.task.activeRunId ?? latestRun?.id ?? null}
            agentLabel={latestRun?.agentId ?? null}
            compact
          />
        )}

        {activeDetail && tab === "gates" && (
          <div className="space-y-4 text-xs">
            <div className="space-y-2">
              <h4 className="gs-section-label">
                审批闸门 ({activeDetail.gates.length})
              </h4>
              {activeDetail.gates.length === 0 ? (
                <p className="gs-text-muted">暂无闸门记录</p>
              ) : (
                activeDetail.gates.map((g) => (
                  <div
                    key={g.id}
                    className="gs-card rounded-xl border p-3 space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2 min-w-0">
                      <span className="min-w-0 font-medium text-[var(--gs-text)] break-words">
                        {g.title}
                      </span>
                      <span
                        className={`text-[11px] shrink-0 ${
                          g.status === "pending"
                            ? "gs-status-text-warning"
                            : g.status === "rejected" ||
                                g.status === "changes_requested"
                              ? "gs-status-text-danger"
                              : "gs-text-muted"
                        }`}
                      >
                        {GATE_TYPE_LABELS[g.gateType]} ·{" "}
                        {GATE_STATUS_LABELS[g.status] ?? g.status}
                      </span>
                    </div>
                    {g.status === "pending" && (
                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          disabled={actionBusyId === g.id}
                          onClick={() =>
                            void quickDecideGate(g.id, "changes_requested")
                          }
                          className="gs-callout gs-callout-danger rounded-lg px-2.5 py-1 text-[11px] disabled:opacity-50"
                        >
                          打回修改
                        </button>
                        <button
                          type="button"
                          disabled={actionBusyId === g.id}
                          onClick={() => void quickDecideGate(g.id, "approved")}
                          className="gs-btn-primary rounded-lg px-2.5 py-1 text-[11px] font-semibold disabled:opacity-50"
                        >
                          通过
                        </button>
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>

            <div className="space-y-2">
              <h4 className="gs-section-label">
                卡点记录 ({activeDetail.blockers.length})
              </h4>
              {activeDetail.blockers.length === 0 ? (
                <p className="gs-text-muted">暂无卡点记录</p>
              ) : (
                activeDetail.blockers.map((b) => (
                  <div
                    key={b.id}
                    className="gs-card rounded-xl border p-3 space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2 min-w-0">
                      <span className="min-w-0 font-medium text-[var(--gs-text)] break-words">
                        {b.title}
                      </span>
                      <span
                        className={`text-[11px] shrink-0 ${
                          b.status === "open"
                            ? "gs-status-text-danger"
                            : "gs-text-muted"
                        }`}
                      >
                        {BLOCKER_CATEGORY_LABELS[b.category]} ·{" "}
                        {BLOCKER_STATUS_LABELS[b.status] ?? b.status}
                      </span>
                    </div>
                    {b.status === "open" && (
                      <div className="flex justify-end">
                        <button
                          type="button"
                          disabled={actionBusyId === b.id}
                          onClick={() => void quickResolveBlocker(b.id)}
                          className="gs-btn-primary rounded-lg px-2.5 py-1 text-[11px] font-semibold disabled:opacity-50"
                        >
                          标记解决
                        </button>
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>

            <div className="space-y-2">
              <h4 className="gs-section-label">
                执行历史 ({activeDetail.runs.length})
              </h4>
              {activeDetail.runs.length === 0 ? (
                <p className="gs-text-muted">尚未触发过运行</p>
              ) : (
                activeDetail.runs.map((r) => (
                  <div
                    key={r.id}
                    className="gs-doc-entry py-0.5 space-y-1 text-[11px]"
                  >
                    <div className="flex items-center justify-between gap-2 min-w-0">
                      <span className="min-w-0 truncate font-medium text-[var(--gs-text)]">
                        #{r.attemptNo} · {r.agentId} ({r.runKind})
                      </span>
                      <span
                        className={`font-medium shrink-0 ${
                          r.status === "running" || r.status === "starting"
                            ? "gs-status-text-success"
                            : r.status === "failed" || r.status === "lost"
                              ? "gs-status-text-danger"
                              : r.status === "waiting_input" ||
                                  r.status === "waiting_reply" ||
                                  r.status === "paused_gate"
                                ? "gs-status-text-warning"
                                : "gs-text-muted"
                        }`}
                      >
                        {RUN_STATUS_LABELS[r.status]}
                      </span>
                    </div>
                    <div className="gs-text-muted flex items-center justify-between gap-2 min-w-0">
                      <span
                        title={r.branchName ?? "共享工作区"}
                        className="min-w-0 flex-1 truncate font-mono"
                      >
                        {r.branchName ?? "共享工作区"}
                      </span>
                      <span className="tabular-nums shrink-0">
                        {formatTimeShort(r.startedAt)}
                      </span>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        )}
        </div>
      </div>
    </aside>
    </>
  );
}

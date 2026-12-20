import { useCallback, useEffect, useRef, useState } from "react";
import { api, type TaskDetailResponse } from "../../lib/api";
import {
  BLOCKER_CATEGORY_LABELS,
  GATE_TYPE_LABELS,
  RUN_STATUS_LABELS,
  TASK_STATUS_LABELS,
  formatTimeShort,
  taskStatusBadgeClass,
} from "../../lib/format";
import type {
  DagTaskPanePayload,
  RightDockPaneRenderContext,
} from "../../lib/right-dock";
import { useStudio } from "../../lib/store";
import { useScrollFeather } from "../../lib/use-scroll-feather";
import { ArtifactPreview } from "../ArtifactPreview";
import { TaskChatPanel } from "../TaskChatPanel";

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

type DagSubSection = "artifacts" | "chat" | "gates";

export function DagTaskRightDockPane({
  payload,
  openPane,
  updateTab,
}: RightDockPaneRenderContext<DagTaskPanePayload>) {
  const {
    taskVersionById,
    producerMemberId,
    members,
    refreshInbox,
    refreshChats,
  } = useStudio();
  const taskId = payload.taskId;
  const taskVersion = taskVersionById[taskId] ?? 0;

  const [section, setSection] = useState<DagSubSection>("artifacts");
  const [detail, setDetail] = useState<TaskDetailResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [actionBusyId, setActionBusyId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const { scrollRef } = useScrollFeather<HTMLDivElement>();
  const seqRef = useRef(0);

  const loadDetail = useCallback(async () => {
    const seq = ++seqRef.current;
    setLoading(true);
    setActionError(null);
    try {
      const res = await api.getTaskDetail(taskId);
      if (seqRef.current !== seq) return;
      setDetail(res);
      if (res.task?.title) {
        updateTab({ title: res.task.title });
      }
    } catch (err) {
      if (seqRef.current !== seq) return;
      setDetail(null);
      setActionError(err instanceof Error ? err.message : "加载任务详情失败");
    } finally {
      if (seqRef.current === seq) {
        setLoading(false);
      }
    }
  }, [taskId, updateTab]);

  useEffect(() => {
    void loadDetail();
  }, [loadDetail, taskVersion]);

  const task = detail?.task;
  const assignee = task?.assigneeMemberId
    ? members.find((m) => m.id === task.assigneeMemberId)
    : undefined;
  const latestRun = detail?.runs[detail.runs.length - 1] ?? null;

  const quickDecideGate = async (
    gateId: string,
    decision: "approved" | "changes_requested",
  ) => {
    setActionBusyId(gateId);
    setActionError(null);
    try {
      await api.decideGate(gateId, { decision });
      await Promise.all([loadDetail(), refreshInbox(), refreshChats()]);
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
      await Promise.all([loadDetail(), refreshInbox(), refreshChats()]);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "解决卡点失败");
    } finally {
      setActionBusyId((prev) => (prev === blockerId ? null : prev));
    }
  };

  return (
    <div
      data-testid="right-dock-dag-task-pane"
      className="flex flex-1 min-h-0 flex-col overflow-hidden bg-[var(--gs-surface)]"
    >
      <div className="shrink-0 border-b border-[var(--gs-hairline)] p-3.5 space-y-1">
        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
          {task && (
            <span className={`px-1.5 py-0.5 ${taskStatusBadgeClass(task.status)}`}>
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
          {task?.title ?? `加载任务 ${taskId}...`}
        </h3>
        {task && (
          <div className="text-[11px] gs-text-muted break-words">
            进度 {task.progressPct}% · {task.statusSummary || "等待状态更新"}
          </div>
        )}
      </div>

      <div className="shrink-0 grid grid-cols-3 border-b border-[var(--gs-hairline)] bg-[var(--gs-surface-subtle)]/55 text-xs">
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
            onClick={() => setSection(key)}
            className={`py-2 font-medium transition border-b-2 ${
              section === key
                ? "border-[var(--gs-accent)] text-[var(--gs-text)] font-semibold bg-[var(--gs-surface)]"
                : "border-transparent gs-text-muted hover:text-[var(--gs-text)]"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      <div
        ref={scrollRef}
        className="flex-1 min-w-0 overflow-y-auto overflow-x-hidden gs-scroll-pane gs-scroll-feather p-4 space-y-4"
      >
        {actionError && (
          <div role="alert" className="gs-callout gs-callout-danger rounded-xl px-3 py-2 text-xs">
            {actionError}
          </div>
        )}
        {loading && !detail && (
          <p className="text-xs gs-text-muted">正在加载任务详情...</p>
        )}

        {detail && section === "artifacts" && (
          <div className="space-y-4">
            {detail.task.description && (
              <div className="gs-surface-subtle rounded-xl border p-3 text-xs text-[var(--gs-text-secondary)] whitespace-pre-wrap leading-relaxed">
                {detail.task.description}
              </div>
            )}
            <div className="space-y-2">
              <h4 className="gs-section-label">
                任务产物 ({detail.artifacts.length})
              </h4>
              {detail.artifacts.length === 0 ? (
                <p className="text-xs gs-text-muted">暂无产出物</p>
              ) : (
                detail.artifacts.map((art) => (
                  <ArtifactPreview
                    key={art.id}
                    artifact={art}
                    galleryArtifacts={detail.artifacts}
                  />
                ))
              )}
            </div>
            {detail.subtasks.length > 0 && (
              <div className="space-y-2">
                <h4 className="gs-section-label">
                  子任务 ({detail.subtasks.length})
                </h4>
                <div className="space-y-1.5">
                  {detail.subtasks.map((sub) => (
                    <button
                      key={sub.id}
                      type="button"
                      onClick={() =>
                        openPane({
                          kind: "dag_task",
                          singletonKey: `dag:${sub.id}`,
                          payload: { taskId: sub.id },
                        })
                      }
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

        {detail && section === "chat" && (
          <TaskChatPanel
            taskId={detail.task.id}
            taskTitle={detail.task.title}
            taskStatus={detail.task.status}
            activeRunId={detail.task.activeRunId ?? latestRun?.id ?? null}
            agentLabel={latestRun?.agentId ?? null}
            compact
          />
        )}

        {detail && section === "gates" && (
          <div className="space-y-4 text-xs">
            <div className="space-y-2">
              <h4 className="gs-section-label">
                审批闸门 ({detail.gates.length})
              </h4>
              {detail.gates.length === 0 ? (
                <p className="gs-text-muted">暂无闸门记录</p>
              ) : (
                detail.gates.map((g) => (
                  <div key={g.id} className="gs-card rounded-xl border p-3 space-y-2">
                    <div className="flex items-center justify-between gap-2 min-w-0">
                      <span className="min-w-0 font-medium text-[var(--gs-text)] break-words">
                        {g.title}
                      </span>
                      <span className="text-[11px] shrink-0 gs-text-muted">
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
                卡点记录 ({detail.blockers.length})
              </h4>
              {detail.blockers.length === 0 ? (
                <p className="gs-text-muted">暂无卡点记录</p>
              ) : (
                detail.blockers.map((b) => (
                  <div key={b.id} className="gs-card rounded-xl border p-3 space-y-2">
                    <div className="flex items-center justify-between gap-2 min-w-0">
                      <span className="min-w-0 font-medium text-[var(--gs-text)] break-words">
                        {b.title}
                      </span>
                      <span className="text-[11px] shrink-0 gs-text-muted">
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
                执行历史 ({detail.runs.length})
              </h4>
              {detail.runs.length === 0 ? (
                <p className="gs-text-muted">尚未触发过运行</p>
              ) : (
                detail.runs.map((r) => (
                  <div key={r.id} className="gs-doc-entry py-0.5 space-y-1 text-[11px]">
                    <div className="flex items-center justify-between gap-2 min-w-0">
                      <span className="min-w-0 truncate font-medium text-[var(--gs-text)]">
                        #{r.attemptNo} · {r.agentId} ({r.runKind})
                      </span>
                      <span className="font-medium shrink-0 gs-text-muted">
                        {RUN_STATUS_LABELS[r.status]}
                      </span>
                    </div>
                    <div className="gs-text-muted flex items-center justify-between gap-2 min-w-0">
                      <span className="min-w-0 flex-1 truncate font-mono">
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
  );
}

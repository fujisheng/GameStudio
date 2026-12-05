import { useCallback, useEffect, useState } from "react";
import { X } from "lucide-react";
import { api, type TaskDetailResponse } from "../lib/api";
import {
  BLOCKER_CATEGORY_LABELS,
  GATE_TYPE_LABELS,
  RUN_STATUS_LABELS,
  TASK_STATUS_LABELS,
  formatTimeShort,
  taskStatusBadgeClass,
} from "../lib/format";
import { useStudio } from "../lib/store";
import { ArtifactPreview } from "./ArtifactPreview";
import { TaskChatPanel } from "./TaskChatPanel";

type InspectorTab = "artifacts" | "chat" | "gates";

export function TaskInspectorDrawer() {
  const {
    activeInspectorTaskId,
    setActiveInspectorTaskId,
    openTaskInspector,
    taskDetailsVersion,
    producerMemberId,
    members,
    refreshInbox,
    refreshChats,
  } = useStudio();

  const [tab, setTab] = useState<InspectorTab>("artifacts");
  const [detail, setDetail] = useState<TaskDetailResponse | null>(null);
  const [loading, setLoading] = useState(false);

  const loadDetail = useCallback(async (taskId: string) => {
    setLoading(true);
    try {
      const res = await api.getTaskDetail(taskId);
      setDetail(res);
    } catch {
      setDetail(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!activeInspectorTaskId) {
      setDetail(null);
      return;
    }
    void loadDetail(activeInspectorTaskId);
  }, [activeInspectorTaskId, taskDetailsVersion, loadDetail]);

  if (!activeInspectorTaskId) {
    return null;
  }

  const task = detail?.task;
  const assignee = task?.assigneeMemberId
    ? members.find((m) => m.id === task.assigneeMemberId)
    : undefined;
  const latestRun = detail?.runs[detail.runs.length - 1] ?? null;

  const quickDecideGate = async (
    gateId: string,
    decision: "approved" | "changes_requested",
  ) => {
    await api.decideGate(gateId, { decision });
    await Promise.all([
      loadDetail(activeInspectorTaskId),
      refreshInbox(),
      refreshChats(),
    ]);
  };

  const quickResolveBlocker = async (blockerId: string) => {
    await api.resolveBlocker(blockerId, {
      resolutionNote: "在任务检查器中标记已解决",
      resolvedByMemberId: producerMemberId ?? undefined,
    });
    await Promise.all([
      loadDetail(activeInspectorTaskId),
      refreshInbox(),
      refreshChats(),
    ]);
  };

  return (
    <aside
      aria-label="任务检查器抽屉"
      className="fixed inset-0 z-40 flex flex-col bg-slate-950/95 lg:static lg:inset-auto lg:z-auto lg:w-[400px] xl:w-[430px] lg:shrink-0 lg:border-l lg:border-slate-800 lg:bg-slate-900/95"
    >
      <div className="flex items-start justify-between gap-2 border-b border-slate-800 p-4">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            {task && (
              <span
                className={`rounded border px-1.5 py-0.5 ${taskStatusBadgeClass(
                  task.status,
                )}`}
              >
                {TASK_STATUS_LABELS[task.status]}
              </span>
            )}
            <span className="text-slate-400">
              {assignee ? assignee.displayName : "未指派"}
            </span>
          </div>
          <h3 className="text-sm font-semibold text-slate-100 truncate">
            {task?.title ?? `加载任务 ${activeInspectorTaskId}...`}
          </h3>
          {task && (
            <div className="text-[11px] text-slate-400">
              进度 {task.progressPct}% ·{" "}
              {task.statusSummary || "等待状态更新"}
            </div>
          )}
        </div>

        <button
          type="button"
          aria-label="关闭任务检查器"
          onClick={() => setActiveInspectorTaskId(null)}
          className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="grid grid-cols-3 border-b border-slate-800 text-xs">
        {(
          [
            ["artifacts", "产物预览"],
            ["chat", "会话(实时)"],
            ["gates", "闸门与卡点"],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setTab(key)}
            className={`py-2 font-medium transition border-b-2 ${
              tab === key
                ? "border-cyan-400 text-cyan-300 bg-slate-900/80"
                : "border-transparent text-slate-400 hover:text-slate-200"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        {loading && !detail ? (
          <p className="text-xs text-slate-400">正在加载任务详情...</p>
        ) : null}

        {detail && tab === "artifacts" && (
          <div className="space-y-4">
            {detail.task.description && (
              <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3 text-xs text-slate-300 whitespace-pre-wrap">
                {detail.task.description}
              </div>
            )}

            <div className="space-y-2">
              <h4 className="text-xs font-semibold text-slate-300">
                任务产物 ({detail.artifacts.length})
              </h4>
              {detail.artifacts.length === 0 ? (
                <p className="text-xs text-slate-500">暂无产出物</p>
              ) : (
                detail.artifacts.map((art) => (
                  <ArtifactPreview key={art.id} artifact={art} />
                ))
              )}
            </div>

            {detail.subtasks.length > 0 && (
              <div className="space-y-2">
                <h4 className="text-xs font-semibold text-slate-300">
                  子任务 ({detail.subtasks.length})
                </h4>
                <div className="space-y-1.5">
                  {detail.subtasks.map((sub) => (
                    <button
                      key={sub.id}
                      type="button"
                      onClick={() => openTaskInspector(sub.id)}
                      className="flex w-full items-center justify-between rounded-xl border border-slate-800 bg-slate-950/70 px-3 py-2 text-xs text-slate-200 hover:border-cyan-500/40"
                    >
                      <span className="truncate">{sub.title}</span>
                      <span className="text-[11px] text-slate-400 shrink-0 ml-2">
                        {TASK_STATUS_LABELS[sub.status]}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {detail && tab === "chat" && (
          <TaskChatPanel
            taskId={detail.task.id}
            taskTitle={detail.task.title}
            taskStatus={detail.task.status}
            activeRunId={detail.task.activeRunId ?? latestRun?.id ?? null}
            agentLabel={latestRun?.agentId ?? null}
            compact
          />
        )}

        {detail && tab === "gates" && (
          <div className="space-y-4 text-xs">
            <div className="space-y-2">
              <h4 className="font-semibold text-slate-300">
                审批闸门 ({detail.gates.length})
              </h4>
              {detail.gates.length === 0 ? (
                <p className="text-slate-500">暂无闸门记录</p>
              ) : (
                detail.gates.map((g) => (
                  <div
                    key={g.id}
                    className="rounded-xl border border-slate-800 bg-slate-950/80 p-3 space-y-2"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-medium text-slate-100">
                        {g.title}
                      </span>
                      <span className="text-[11px] text-amber-300">
                        {GATE_TYPE_LABELS[g.gateType]} · {g.status}
                      </span>
                    </div>
                    {g.status === "pending" && (
                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            void quickDecideGate(g.id, "changes_requested")
                          }
                          className="rounded-lg border border-rose-500/40 bg-rose-500/15 px-2.5 py-1 text-[11px] text-rose-200"
                        >
                          打回修改
                        </button>
                        <button
                          type="button"
                          onClick={() => void quickDecideGate(g.id, "approved")}
                          className="rounded-lg bg-emerald-500 px-2.5 py-1 text-[11px] font-semibold text-slate-950"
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
              <h4 className="font-semibold text-slate-300">
                卡点记录 ({detail.blockers.length})
              </h4>
              {detail.blockers.length === 0 ? (
                <p className="text-slate-500">暂无卡点记录</p>
              ) : (
                detail.blockers.map((b) => (
                  <div
                    key={b.id}
                    className="rounded-xl border border-slate-800 bg-slate-950/80 p-3 space-y-2"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-medium text-slate-100">
                        {b.title}
                      </span>
                      <span className="text-[11px] text-rose-300">
                        {BLOCKER_CATEGORY_LABELS[b.category]} · {b.status}
                      </span>
                    </div>
                    {b.status === "open" && (
                      <div className="flex justify-end">
                        <button
                          type="button"
                          onClick={() => void quickResolveBlocker(b.id)}
                          className="rounded-lg bg-emerald-500 px-2.5 py-1 text-[11px] font-semibold text-slate-950"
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
              <h4 className="font-semibold text-slate-300">
                执行 Run 历史 ({detail.runs.length})
              </h4>
              {detail.runs.length === 0 ? (
                <p className="text-slate-500">尚未触发过运行</p>
              ) : (
                detail.runs.map((r) => (
                  <div
                    key={r.id}
                    className="rounded-xl border border-slate-800 bg-slate-950/60 p-2.5 space-y-1 text-[11px]"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-medium text-slate-200">
                        #{r.attemptNo} · {r.agentId} ({r.runKind})
                      </span>
                      <span className="text-cyan-300">
                        {RUN_STATUS_LABELS[r.status]}
                      </span>
                    </div>
                    <div className="text-slate-400 flex items-center justify-between">
                      <span>{r.branchName ?? "共享工作区"}</span>
                      <span className="tabular-nums">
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
    </aside>
  );
}

import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import { api, type TaskDetailResponse } from "../../lib/api";
import {
  BLOCKER_CATEGORY_LABELS,
  GATE_TYPE_LABELS,
  RUN_STATUS_LABELS,
  TASK_STATUS_LABELS,
  formatTimeShort,
} from "../../lib/format";
import type {
  DagTaskPanePayload,
  RightDockPaneRenderContext,
} from "../../lib/right-dock";
import { useStudio } from "../../lib/store";
import { useScrollFeather } from "../../lib/use-scroll-feather";
import {
  buildEntityChainNodes,
  type EntityChainKind,
} from "../../lib/v3/studio-col2-store";
import { ArtifactPreview } from "../ArtifactPreview";
import { StudioIcon } from "../icons";
import { TaskChatPanel } from "../TaskChatPanel";
import { QuietTabs } from "../ui/QuietTabs";
import { StatusDot, type StatusDotTone } from "../ui/StatusDot";
import {
  dispatchRightDockOpenMain,
  useRegisterRightDockShell,
} from "./RightDockShellBridge";

function dagTaskStatusTone(status: string): StatusDotTone {
  if (status === "in_progress") return "success";
  if (status === "in_review") return "warning";
  if (status === "blocked" || status === "changes_requested") return "danger";
  return "neutral";
}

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
  tab,
  payload,
  openPane,
  updateTab,
  closeTab,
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
  const [linkedWorkItem, setLinkedWorkItem] = useState<{
    id: string;
    number: number;
    title: string;
    status?: string;
  } | null>(null);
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
      const [res, wiRes] = await Promise.all([
        api.getTaskDetail(taskId),
        payload.projectId && typeof api.listWorkItems === "function"
          ? api.listWorkItems(payload.projectId).catch(() => ({ items: [] }))
          : Promise.resolve({ items: [] }),
      ]);
      if (seqRef.current !== seq) return;
      setDetail(res);
      const matchedWi = (wiRes.items ?? []).find(
        (wi) => wi && (wi.legacyTaskId === taskId || wi.id === taskId),
      );
      setLinkedWorkItem(
        matchedWi
          ? {
              id: matchedWi.id,
              number: matchedWi.number,
              title: matchedWi.title,
              status: matchedWi.status,
            }
          : null,
      );
      if (res.task?.title) {
        updateTab({ title: res.task.title });
      }
    } catch (err) {
      if (seqRef.current !== seq) return;
      setDetail(null);
      setLinkedWorkItem(null);
      setActionError(err instanceof Error ? err.message : "加载任务详情失败");
    } finally {
      if (seqRef.current === seq) {
        setLoading(false);
      }
    }
  }, [payload.projectId, taskId, updateTab]);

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

  useRegisterRightDockShell(tab.id, {
    openInMain: payload.projectId
      ? {
          label: linkedWorkItem ? "在主区打开工作项" : "在依赖视图定位",
          onClick: () => {
            dispatchRightDockOpenMain({
              target: "board",
              projectId: payload.projectId,
              boardView: linkedWorkItem ? "kanban" : "dependency",
              itemId: linkedWorkItem?.id ?? null,
              taskId,
              tabId: tab.id,
            });
            closeTab();
          },
        }
      : null,
    onRefresh: () => void loadDetail(),
    refreshing: loading,
  });

  const linkedRunId = task?.activeRunId ?? latestRun?.id ?? null;
  const entityChainIcon = (kind: EntityChainKind) =>
    kind === "work_item"
      ? "kanban"
      : kind === "dag_task"
        ? "git-branch"
        : "terminal";
  const entityChainNodes = buildEntityChainNodes({
    currentKind: "dag_task",
    workItem: linkedWorkItem
      ? {
          id: linkedWorkItem.id,
          label: `WI-${linkedWorkItem.number} ${linkedWorkItem.title}`,
          status: linkedWorkItem.status,
        }
      : null,
    dagTask: {
      id: taskId,
      label: task?.title ?? taskId,
      status: task?.status ?? null,
    },
    workerSession: linkedRunId
      ? {
          id: linkedRunId,
          label: latestRun
            ? `#${latestRun.attemptNo} ${latestRun.agentId}`
            : `Worker ${linkedRunId.slice(0, 8)}`,
          status: latestRun?.status ?? null,
        }
      : null,
  });

  return (
    <div
      data-testid="right-dock-dag-task-pane"
      className="flex flex-1 min-h-0 flex-col overflow-hidden bg-[var(--page-canvas,var(--gs-surface))]"
    >
      <nav
        aria-label="关联实体链"
        data-testid="right-dock-entity-chain"
        data-chain-current="dag_task"
        className="flex shrink-0 items-center gap-1 overflow-x-auto border-b border-[var(--border,var(--gs-hairline))] bg-[var(--page-canvas,var(--gs-surface))] px-3.5 py-1.5 text-[11px]"
      >
        {entityChainNodes.map((node, idx) => (
          <Fragment key={node.kind}>
            {idx > 0 ? (
              <StudioIcon
                name="chevron-right"
                size="xs"
                className="shrink-0 text-[var(--faint-foreground)]"
              />
            ) : null}
            {node.active ? (
              <span
                aria-current="step"
                data-testid={`entity-chain-node-${node.kind}`}
                data-active="true"
                title={`${node.shortTag}：${node.label}`}
                className="inline-flex max-w-[160px] shrink-0 items-center gap-1 rounded-[6px] bg-[var(--surface-selected,var(--gs-surface-hover))] px-1.5 py-0.5 font-semibold text-[var(--foreground,var(--gs-text-strong))]"
              >
                <StudioIcon name={entityChainIcon(node.kind)} size="xs" className="shrink-0" />
                <span className="truncate">{node.label}</span>
              </span>
            ) : (
              <button
                type="button"
                data-testid={`entity-chain-link-${node.kind}`}
                title={`在辅助面板打开${node.shortTag}：${node.label}`}
                onClick={() => {
                  if (node.kind === "work_item") {
                    openPane({
                      kind: "work_item",
                      payload: {
                        projectId: payload.projectId ?? "",
                        itemId: node.id,
                      },
                      fromRightDock: true,
                    });
                  } else if (node.kind === "worker_session") {
                    openPane({
                      kind: "worker_session",
                      payload: {
                        projectId: payload.projectId ?? null,
                        jobId: node.id,
                      },
                      fromRightDock: true,
                    });
                  }
                }}
                className="inline-flex max-w-[150px] shrink-0 items-center gap-1 rounded-[6px] border-0 bg-transparent px-1.5 py-0.5 text-[var(--muted-foreground,var(--gs-text-muted))] transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text))]"
              >
                <StudioIcon name={entityChainIcon(node.kind)} size="xs" className="shrink-0" />
                <span className="truncate">{node.label}</span>
              </button>
            )}
          </Fragment>
        ))}
      </nav>

      <div className="shrink-0 border-b border-[var(--border,var(--gs-hairline))] px-3.5 py-2 space-y-1">
        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
          {task && (
            <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[var(--foreground,var(--gs-text))]">
              <StatusDot tone={dagTaskStatusTone(task.status)} size={6} />
              <span>{TASK_STATUS_LABELS[task.status]}</span>
            </span>
          )}
          {assignee ? (
            <button
              type="button"
              onClick={() =>
                openPane({
                  kind: "member_profile",
                  payload: {
                    projectId: payload.projectId ?? "",
                    memberId: assignee.id,
                    initialTab: "profile",
                  },
                  fromRightDock: true,
                })
              }
              className="text-[var(--muted-foreground,var(--gs-text-muted))] hover:text-[var(--foreground,var(--gs-text))] hover:underline"
            >
              {assignee.displayName}
            </button>
          ) : (
            <span className="text-[var(--muted-foreground,var(--gs-text-muted))]">未指派</span>
          )}
          {task && (
            <span className="ml-auto tabular-nums text-[var(--muted-foreground,var(--gs-text-muted))]">
              {task.progressPct}%
            </span>
          )}
        </div>
        <h3
          title={task?.title ?? undefined}
          className="text-[13px] font-semibold tracking-[-0.01em] text-[var(--foreground,var(--gs-text))] truncate"
        >
          {task?.title ?? `加载任务 ${taskId}...`}
        </h3>
      </div>

      <div className="shrink-0 border-b border-[var(--border,var(--gs-hairline))] px-3">
        <QuietTabs<DagSubSection>
          ariaLabel="DAG 节点分区"
          variant="underline"
          height="subbar"
          value={section}
          onChange={setSection}
          items={[
            { value: "artifacts", label: "产物" },
            { value: "chat", label: "会话" },
            { value: "gates", label: "闸门" },
          ]}
        />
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
              <div className="rounded-lg bg-[var(--muted-fill,var(--gs-surface-subtle))] p-3 text-xs text-[var(--gs-text-secondary)] whitespace-pre-wrap leading-relaxed">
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
                <div className="divide-y divide-[var(--border,var(--gs-hairline))]">
                  {detail.subtasks.map((sub) => (
                    <button
                      key={sub.id}
                      type="button"
                      onClick={() =>
                        openPane({
                          kind: "dag_task",
                          payload: { projectId: payload.projectId ?? null, taskId: sub.id },
                          fromRightDock: true,
                        })
                      }
                      className="flex w-full min-w-0 overflow-hidden items-center justify-between gap-2 rounded-[6px] border-0 bg-transparent px-2 py-1.5 text-xs text-[var(--foreground,var(--gs-text))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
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
                  <div key={g.id} className="border-t border-[var(--border,var(--gs-hairline))] pt-2.5 space-y-2">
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
                          className="border-0 rounded-[6px] bg-[var(--destructive-soft,var(--gs-danger-soft))] px-2.5 h-[24px] text-[11px] font-medium text-[var(--destructive,var(--gs-danger))] disabled:opacity-50"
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
                  <div key={b.id} className="border-t border-[var(--border,var(--gs-hairline))] pt-2.5 space-y-2">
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
                <div className="divide-y divide-[var(--border,var(--gs-hairline))]">
                {detail.runs.map((r) => (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() =>
                      openPane({
                        kind: "worker_session",
                        payload: { projectId: payload.projectId ?? null, jobId: r.id },
                        fromRightDock: true,
                      })
                    }
                    className="flex w-full flex-col items-stretch overflow-hidden rounded-[6px] border-0 bg-transparent px-2 py-1.5 text-left space-y-1 text-[11px] hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
                  >
                    <div className="flex w-full items-center justify-between gap-2 min-w-0">
                      <span className="min-w-0 truncate font-medium text-[var(--foreground,var(--gs-text))]">
                        #{r.attemptNo} · {r.agentId} ({r.runKind})
                      </span>
                      <span className="font-medium shrink-0 text-[var(--muted-foreground,var(--gs-text-muted))]">
                        {RUN_STATUS_LABELS[r.status]}
                      </span>
                    </div>
                    <div className="text-[var(--muted-foreground,var(--gs-text-muted))] flex w-full items-center justify-between gap-2 min-w-0">
                      <span className="min-w-0 flex-1 truncate font-mono">
                        {r.branchName ?? "共享工作区"}
                      </span>
                      <span className="tabular-nums shrink-0">
                        {formatTimeShort(r.startedAt)}
                      </span>
                    </div>
                  </button>
                ))}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

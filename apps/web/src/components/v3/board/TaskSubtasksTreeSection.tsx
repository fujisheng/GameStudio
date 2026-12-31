import { useState } from "react";
import {
  EXECUTION_PHASE_META,
  deriveExecutionPhaseFromLegacy,
  type ExecutionTelemetry,
  type SchedulingErrorCategory,
  type SessionPurpose,
  type TaskSubtaskNode,
  type WorkItemChecklistItem,
  type WorkspaceModeV2,
} from "@gamestudio/protocol";
import {
  getPureExecutionStateLabel,
  getSessionPurposeLabel,
} from "../../../lib/session-lineage-ui";
import { ExecutionTelemetryStrip } from "../../execution/ExecutionTelemetryStrip";
import { StudioIcon } from "../../icons";
import { Button } from "../../ui/Button";
import { IconActionButton } from "../../ui/IconActionButton";
import { StatusDot, type StatusDotTone } from "../../ui/StatusDot";

export interface TicketTelemetryLookupEntry {
  id: string;
  title: string;
  status: string;
  ticketStatus?: string | null;
  phase?: string | null;
  telemetry?: ExecutionTelemetry | null;
  recoveryState?: string | null;
  retainedReason?: string | null;
  lastError?: string | null;
  errorCategory?: SchedulingErrorCategory | null;
  workspaceMode?: WorkspaceModeV2 | null;
  sessionPurpose?: SessionPurpose | null;
  taskType?: string | null;
  roleLabel?: string | null;
  initiatorName?: string | null;
}

export interface TaskSubtasksTreeSectionProps {
  projectId: string;
  subtasks: ReadonlyArray<TaskSubtaskNode>;
  ticketLookup: ReadonlyMap<string, TicketTelemetryLookupEntry>;
  checklists: ReadonlyArray<WorkItemChecklistItem>;
  busy: boolean;
  onSelectChildWorkItem: (itemId: string, openInDock: boolean) => void;
  onOpenTicketSession: (ticketId: string) => void;
  onRetryTicket: (ticket: TicketTelemetryLookupEntry) => void;
  onDispatchTicket: () => void;
  onToggleChecklist: (checklistId: string, isDone: boolean) => void;
  onDeleteChecklist: (checklistId: string) => void;
  onAddChecklist: (title: string) => Promise<void> | void;
  onRecovered?: () => void;
}

function subtaskTone(status: string, ticketStatus?: string | null): StatusDotTone {
  const s = (ticketStatus ?? status).toLowerCase();
  if (s === "done" || s === "merged" || s === "completed") return "success";
  if (s === "running" || s === "starting" || s === "in_progress") return "info";
  if (s === "failed" || s === "blocked" || s === "stopped") return "danger";
  if (s === "needs_you" || s === "reviewing" || s === "waiting_auth_recovery") return "warning";
  return "neutral";
}

function isRetryableTicket(t: TicketTelemetryLookupEntry): boolean {
  const s = (t.ticketStatus ?? t.status).toLowerCase();
  const p = (t.phase ?? t.telemetry?.phase ?? "").toLowerCase();
  return (
    s === "failed" ||
    s === "stopped" ||
    p === "waiting_auth_recovery" ||
    p === "waiting_auto_retry"
  );
}

/**
 * 子任务与执行拆解树 + 轻量检查清单：
 * - 无子任务/工单时不渲染冗余空壳分组
 * - 存在时以清晰层级展示职能、状态、进度、遥测与就地重试入口
 */
export function TaskSubtasksTreeSection({
  projectId,
  subtasks,
  ticketLookup,
  checklists,
  busy,
  onSelectChildWorkItem,
  onOpenTicketSession,
  onRetryTicket,
  onDispatchTicket,
  onToggleChecklist,
  onDeleteChecklist,
  onAddChecklist,
  onRecovered,
}: TaskSubtasksTreeSectionProps) {
  const [checklistInput, setChecklistInput] = useState("");
  const [showAddChecklist, setShowAddChecklist] = useState(checklists.length > 0);

  const doneCount = checklists.filter((c) => c.isDone).length;
  const completedSubtasks = subtasks.filter((s) =>
    ["done", "merged", "completed"].includes((s.ticketStatus ?? s.status).toLowerCase()),
  ).length;

  const submitChecklist = async () => {
    const val = checklistInput.trim();
    if (!val) return;
    await onAddChecklist(val);
    setChecklistInput("");
  };

  return (
    <section
      data-testid="work-detail-subtasks-section"
      className="gs-hairline-t space-y-4 pt-5"
    >
      {subtasks.length > 0 ? (
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <h2 className="m-0 flex items-center gap-2 text-[12px] font-semibold text-[var(--muted-foreground,var(--gs-text-muted))]">
              <span>子任务与执行拆解</span>
              <span className="font-mono text-[11px] font-normal tabular-nums text-[var(--faint-foreground,var(--gs-text-subtle))]">
                {completedSubtasks}/{subtasks.length}
              </span>
            </h2>
            <Button
              variant="ghost"
              size="sm"
              leadingIcon="play"
              disabled={busy}
              onClick={onDispatchTicket}
            >
              派发
            </Button>
          </div>

          <div className="divide-y divide-[var(--border,var(--gs-hairline))] border-y border-[var(--border,var(--gs-hairline))]">
            {subtasks.map((node) => {
              const tone = subtaskTone(node.status, node.ticketStatus);
              const isRunning =
                (node.ticketStatus ?? node.status) === "running" ||
                (node.ticketStatus ?? node.status) === "starting";
              const ticket = node.kind === "ticket" ? ticketLookup.get(node.id) : undefined;
              const retryable = ticket ? isRetryableTicket(ticket) : false;
              const purposeLabel = ticket
                ? getSessionPurposeLabel(ticket.sessionPurpose, {
                    taskType: ticket.taskType,
                    roleLabel: ticket.roleLabel,
                  })
                : "";
              const pureExecState = ticket
                ? getPureExecutionStateLabel(ticket.status, ticket.ticketStatus)
                : null;
              const ticketPhase = (ticket?.phase ?? ticket?.telemetry?.phase ?? "").toLowerCase();
              const isRecoveryPhase =
                ticketPhase === "waiting_auth_recovery" ||
                ticketPhase === "waiting_auto_retry";
              const derivedPhase = ticket
                ? deriveExecutionPhaseFromLegacy({
                    telemetry: ticket.telemetry,
                    ticketStatus: ticket.ticketStatus,
                    jobStatus: ticket.status,
                    recoveryState: ticket.recoveryState,
                    retainedReason: ticket.retainedReason,
                    lastError: ticket.lastError,
                    errorCategory: ticket.errorCategory,
                  })
                : null;
              const stripShortLabel = derivedPhase
                ? EXECUTION_PHASE_META[derivedPhase]?.shortLabelZh
                : null;
              const showSeparateExecState = Boolean(
                !isRecoveryPhase &&
                  pureExecState &&
                  pureExecState.label !== stripShortLabel,
              );
              const displayOwner = ticket?.initiatorName ?? node.assigneeName;

              return (
                <div
                  key={`${node.kind}:${node.id}`}
                  data-testid={
                    node.kind === "ticket"
                      ? `work-detail-linked-ticket-${node.id}`
                      : `work-detail-subtask-${node.id}`
                  }
                  className="flex flex-wrap items-center justify-between gap-2 px-1.5 py-2 transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))] rounded-[6px]"
                >
                  <button
                    type="button"
                    onClick={(e) => {
                      if (node.kind === "ticket") {
                        onOpenTicketSession(node.id);
                      } else {
                        onSelectChildWorkItem(node.id, e.metaKey || e.ctrlKey);
                      }
                    }}
                    className="flex min-w-0 flex-1 items-center gap-2 border-0 bg-transparent p-0 text-left"
                  >
                    <StatusDot tone={tone} size={6} pulse={isRunning} />
                    <span className="shrink-0 font-mono text-[11px] tabular-nums text-[var(--faint-foreground,var(--gs-text-subtle))]">
                      {node.code}
                    </span>
                    <span className="shrink-0 rounded-[4px] bg-[var(--muted-fill,var(--gs-surface-subtle))] px-1.5 py-0.5 text-[11px] font-medium text-[var(--muted-foreground,var(--gs-text-secondary))]">
                      {purposeLabel || node.discipline}
                    </span>
                    <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-[var(--foreground,var(--gs-text-strong))]">
                      {node.title}
                    </span>
                  </button>

                  <div className="flex shrink-0 items-center gap-2 text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                    {displayOwner ? (
                      <span className="truncate max-w-[112px]">
                        {displayOwner}
                      </span>
                    ) : null}
                    {ticket ? (
                      <>
                        {showSeparateExecState && pureExecState ? (
                          <span className="shrink-0 text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                            {pureExecState.label}
                          </span>
                        ) : null}
                        <ExecutionTelemetryStrip
                          variant="compact"
                          projectId={projectId}
                          ticketId={ticket.id}
                          telemetry={ticket.telemetry}
                          ticketStatus={ticket.ticketStatus}
                          jobStatus={ticket.status}
                          recoveryState={ticket.recoveryState}
                          retainedReason={ticket.retainedReason}
                          lastError={ticket.lastError}
                          errorCategory={ticket.errorCategory}
                          workspaceMode={ticket.workspaceMode}
                          onRetryFallback={() => onRetryTicket(ticket)}
                          onRecovered={onRecovered}
                        />
                      </>
                    ) : (
                      <span className="font-mono tabular-nums">{node.progress}%</span>
                    )}
                    {retryable && ticket ? (
                      <Button
                        variant="ghost"
                        size="sm"
                        leadingIcon="retry"
                        testId="work-detail-ticket-retry-btn"
                        disabled={busy}
                        onClick={() => onRetryTicket(ticket)}
                      >
                        重试
                      </Button>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            {!showAddChecklist && checklists.length === 0 ? (
              <button
                type="button"
                onClick={() => setShowAddChecklist(true)}
                className="inline-flex h-[24px] items-center gap-1 rounded-[6px] border-0 bg-transparent px-1.5 text-[12px] font-medium text-[var(--muted-foreground,var(--gs-text-muted))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text-strong))]"
              >
                <StudioIcon name="plus" size="xs" aria-hidden />
                <span>添加检查项</span>
              </button>
            ) : null}
          </div>
          <Button
            variant="ghost"
            size="sm"
            leadingIcon="play"
            disabled={busy}
            onClick={onDispatchTicket}
          >
            派发执行
          </Button>
        </div>
      )}

      {(checklists.length > 0 || showAddChecklist) ? (
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-medium text-[var(--faint-foreground,var(--gs-text-subtle))]">
              检查清单
            </span>
            <span className="font-mono text-[11px] tabular-nums text-[var(--faint-foreground,var(--gs-text-subtle))]">
              {doneCount}/{checklists.length}
            </span>
          </div>
          {checklists.length > 0 ? (
            <div className="space-y-1">
              {checklists.map((cl) => (
                <div key={cl.id} className="flex items-center justify-between gap-2 py-0.5">
                  <label className="flex min-w-0 cursor-pointer items-center gap-2 text-[13px]">
                    <input
                      type="checkbox"
                      className="gs-checkbox gs-work-detail-checkbox"
                      checked={cl.isDone}
                      onChange={(e) => onToggleChecklist(cl.id, e.target.checked)}
                    />
                    <span
                      className={
                        cl.isDone
                          ? "text-[var(--faint-foreground,var(--gs-text-subtle))] line-through"
                          : "text-[var(--foreground,var(--gs-text))]"
                      }
                    >
                      {cl.title}
                    </span>
                  </label>
                  <IconActionButton
                    icon="close"
                    size="sm"
                    label="删除检查项"
                    tooltip="删除检查项"
                    className="-mr-1"
                    onClick={() => onDeleteChecklist(cl.id)}
                  />
                </div>
              ))}
            </div>
          ) : null}
          <div className="flex items-center gap-2">
            <input
              type="text"
              value={checklistInput}
              onChange={(e) => setChecklistInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && checklistInput.trim()) {
                  e.preventDefault();
                  void submitChecklist();
                }
              }}
              placeholder="添加子任务检查项…"
              className="h-[28px] flex-1 rounded-[6px] border border-[var(--input-border,var(--gs-border))] bg-[var(--surface,var(--gs-surface))] px-2.5 text-[12px] outline-none placeholder:text-[var(--faint-foreground,var(--gs-text-subtle))]"
            />
            <Button
              variant="ghost"
              size="md"
              disabled={!checklistInput.trim()}
              className={
                checklistInput.trim()
                  ? "gs-work-detail-inline-submit gs-work-detail-send-active"
                  : "gs-work-detail-inline-submit"
              }
              onClick={() => void submitChecklist()}
            >
              添加
            </Button>
          </div>
        </div>
      ) : null}
    </section>
  );
}

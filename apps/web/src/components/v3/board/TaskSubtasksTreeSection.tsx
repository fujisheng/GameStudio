import { useEffect, useState } from "react";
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
import type { ResolvedMemberDisplay } from "../../../lib/member-display";
import {
  getPureExecutionStateLabel,
  getSessionPurposeLabel,
} from "../../../lib/session-lineage-ui";
import { ExecutionTelemetryStrip } from "../../execution/ExecutionTelemetryStrip";
import { MemberAvatar } from "../../MemberAvatar";
import { Button } from "../../ui/Button";
import { IconActionButton } from "../../ui/IconActionButton";
import { TaskStatusRingIcon } from "../shared/TaskStatusRingIcon";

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
  memberMap?: ReadonlyMap<string, ResolvedMemberDisplay>;
  checklists: ReadonlyArray<WorkItemChecklistItem>;
  busy: boolean;
  showAddChecklistExternal?: boolean;
  onSelectChildWorkItem: (itemId: string, openInDock: boolean) => void;
  onToggleChildWorkItemStatus?: (itemId: string, nextDone: boolean) => Promise<void> | void;
  onOpenTicketSession: (ticketId: string) => void;
  onRetryTicket: (ticket: TicketTelemetryLookupEntry) => void;
  onToggleChecklist: (checklistId: string, isDone: boolean) => void;
  onDeleteChecklist: (checklistId: string) => void;
  onAddChecklist: (title: string) => Promise<void> | void;
  onRecovered?: () => void;
}

function isDoneStatus(status: string | null | undefined): boolean {
  const s = (status ?? "").trim().toLowerCase();
  return s === "done" || s === "merged" || s === "completed" || s === "passed" || s === "pass";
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

function isActiveOrProblemTicket(t: TicketTelemetryLookupEntry): boolean {
  const s = (t.ticketStatus ?? t.status).toLowerCase();
  const p = (t.phase ?? t.telemetry?.phase ?? "").toLowerCase();
  if (isRetryableTicket(t)) return true;
  if (
    s === "running" ||
    s === "starting" ||
    s === "queued" ||
    s === "in_progress" ||
    s === "waiting"
  ) {
    return true;
  }
  return p === "running" || p === "starting" || p === "queued";
}

function flattenSubtasks(nodes: ReadonlyArray<TaskSubtaskNode>): TaskSubtaskNode[] {
  const out: TaskSubtaskNode[] = [];
  for (const n of nodes) {
    out.push(n);
    if (n.children && n.children.length > 0) {
      out.push(...flattenSubtasks(n.children));
    }
  }
  return out;
}

/**
 * 子任务 C 位单行树 + 按需检查清单：
 * - 零 AI 控制台黑话（无派发/执行拆解文案）
 * - 支持两级缩进与点击圆形状态图标实时勾选完成（驱动父任务进度扇形）
 * - 0 子任务且 0 检查项且未手动展开添加栏时彻底隐藏
 */
export function TaskSubtasksTreeSection({
  projectId,
  subtasks,
  ticketLookup,
  memberMap,
  checklists,
  busy,
  showAddChecklistExternal = false,
  onSelectChildWorkItem,
  onToggleChildWorkItemStatus,
  onOpenTicketSession,
  onRetryTicket,
  onToggleChecklist,
  onDeleteChecklist,
  onAddChecklist,
  onRecovered,
}: TaskSubtasksTreeSectionProps) {
  const [checklistInput, setChecklistInput] = useState("");
  const [showAddChecklist, setShowAddChecklist] = useState(
    checklists.length > 0 || showAddChecklistExternal,
  );

  useEffect(() => {
    if (showAddChecklistExternal || checklists.length > 0) {
      setShowAddChecklist(true);
    }
  }, [checklists.length, showAddChecklistExternal]);

  if (subtasks.length === 0 && checklists.length === 0 && !showAddChecklist) {
    return null;
  }

  const allFlat = flattenSubtasks(subtasks);
  const doneCount = checklists.filter((c) => c.isDone).length;
  const completedSubtasks = allFlat.filter((s) => isDoneStatus(s.ticketStatus ?? s.status)).length;

  const submitChecklist = async () => {
    const val = checklistInput.trim();
    if (!val) return;
    await onAddChecklist(val);
    setChecklistInput("");
  };

  const renderNode = (node: TaskSubtaskNode, depth: number) => {
    const isChild = depth > 0;
    const nodeStatus = node.ticketStatus ?? node.status;
    const nodeDone = isDoneStatus(nodeStatus);
    const ticket = node.kind === "ticket" ? ticketLookup.get(node.id) : undefined;
    const retryable = ticket ? isRetryableTicket(ticket) : false;
    const showTelemetry = ticket ? isActiveOrProblemTicket(ticket) : false;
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
      ticketPhase === "waiting_auth_recovery" || ticketPhase === "waiting_auto_retry";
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
        (!showTelemetry || pureExecState.label !== stripShortLabel),
    );
    const displayOwner = ticket?.initiatorName ?? node.assigneeName;
    const ownerMember = (() => {
      if (!memberMap || !displayOwner) return null;
      for (const m of memberMap.values()) {
        if (m.displayName === displayOwner) return m;
      }
      return null;
    })();

    return (
      <div key={`${node.kind}:${node.id}`}>
        <div
          data-testid={
            node.kind === "ticket"
              ? `work-detail-linked-ticket-${node.id}`
              : `work-detail-subtask-${node.id}`
          }
          className={`relative flex min-h-[34px] items-center gap-2 rounded-[6px] py-1 pr-2 transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))] ${
            isChild ? "pl-7" : "pl-2"
          }`}
        >
          {isChild ? (
            <span
              aria-hidden="true"
              className="pointer-events-none absolute left-[15px] top-0 bottom-0 w-[1px] bg-[var(--border,var(--gs-hairline))]"
            />
          ) : null}

          <span className="min-w-[76px] shrink-0 whitespace-nowrap font-mono text-[11px] tabular-nums text-[var(--faint-foreground,var(--gs-text-subtle))]">
            {node.code}
          </span>

          {node.kind === "work_item" && onToggleChildWorkItemStatus ? (
            <button
              type="button"
              data-testid={`work-detail-subtask-toggle-${node.id}`}
              aria-label={nodeDone ? "标记子任务为进行中" : "标记子任务为已完成"}
              disabled={busy}
              onClick={(e) => {
                e.stopPropagation();
                void onToggleChildWorkItemStatus(node.id, !nodeDone);
              }}
              className="inline-flex h-[20px] w-[20px] shrink-0 items-center justify-center rounded-full border-0 bg-transparent p-0 transition-colors hover:bg-[var(--surface-selected,var(--gs-surface-hover))] disabled:opacity-50"
            >
              <TaskStatusRingIcon status={nodeStatus} progress={node.progress} size={14} />
            </button>
          ) : (
            <span className="inline-flex h-[20px] w-[20px] shrink-0 items-center justify-center">
              <TaskStatusRingIcon status={nodeStatus} progress={node.progress} size={14} />
            </span>
          )}

          <button
            type="button"
            onClick={(e) => {
              if (node.kind === "ticket") {
                onOpenTicketSession(node.id);
              } else {
                onSelectChildWorkItem(node.id, e.metaKey || e.ctrlKey);
              }
            }}
            className={`min-w-0 flex-1 truncate border-0 bg-transparent p-0 text-left text-[13px] ${
              nodeDone
                ? "text-[var(--muted-foreground,var(--gs-text-secondary))]"
                : "font-medium text-[var(--foreground,var(--gs-text-strong))]"
            }`}
          >
            {node.title}
          </button>

          <div className="flex shrink-0 items-center gap-2 text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
            <span className="hidden rounded-[4px] bg-[var(--muted-fill,var(--gs-surface-subtle))] px-1.5 py-0.5 text-[11px] font-medium text-[var(--muted-foreground,var(--gs-text-secondary))] sm:inline">
              {purposeLabel || node.discipline}
            </span>

            {ticket ? (
              <>
                {showSeparateExecState && pureExecState ? (
                  <span className="shrink-0 text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                    {pureExecState.label}
                  </span>
                ) : null}
                {showTelemetry ? (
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
                ) : null}
                {retryable ? (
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
              </>
            ) : node.outputCount > 0 ? (
              <span className="hidden font-mono text-[11px] tabular-nums text-[var(--faint-foreground)] sm:inline">
                {node.outputCount} 项
              </span>
            ) : null}

            {displayOwner ? (
              <span className="inline-flex shrink-0 items-center gap-1" title={displayOwner}>
                <MemberAvatar
                  size="xs"
                  kind={ownerMember?.kind ?? (ticket ? "bot" : "human")}
                  avatarId={ownerMember?.avatarUrl || node.assigneeAvatarUrl ? undefined : ownerMember?.avatarId ?? undefined}
                  avatarUrl={node.assigneeAvatarUrl ?? ownerMember?.avatarUrl ?? null}
                  displayName={displayOwner}
                />
                {ticket ? (
                  <span className="hidden max-w-[96px] truncate md:inline">{displayOwner}</span>
                ) : null}
              </span>
            ) : null}
          </div>
        </div>

        {node.children && node.children.length > 0
          ? node.children.map((child) => renderNode(child, depth + 1))
          : null}
      </div>
    );
  };

  return (
    <section
      data-testid="work-detail-subtasks-section"
      className="gs-hairline-t space-y-3 pt-5"
    >
      {subtasks.length > 0 ? (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <h2 className="m-0 text-[12px] font-semibold text-[var(--muted-foreground,var(--gs-text-muted))]">
                子任务
              </h2>
              <span className="font-mono text-[11px] tabular-nums text-[var(--faint-foreground,var(--gs-text-subtle))]">
                {completedSubtasks}/{allFlat.length}
              </span>
            </div>
          </div>

          <div className="flex flex-col gap-0.5">
            {subtasks.map((node) => renderNode(node, 0))}
          </div>
        </div>
      ) : null}

      {checklists.length > 0 || showAddChecklist ? (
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

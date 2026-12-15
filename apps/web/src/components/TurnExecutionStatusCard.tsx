import { StudioIcon } from "./icons";
import { StatusSignalIndicator } from "./ui/StatusSignalIndicator";
import { resolveWorkerJobSignal } from "../lib/status-signals";
import {
  formatElapsedCompact,
  type DerivedTurnExecutionStatus,
  type TurnReceiptState,
} from "../lib/dispatch-turn-status";
import type { ChatSpacingTier } from "../lib/chat-spacing";
import "../styles/message-feedback.css";

interface MessageReceiptBadgeProps {
  state: TurnReceiptState;
}

export function MessageReceiptBadge({ state }: MessageReceiptBadgeProps) {
  if (state === "sending") {
    return (
      <div
        data-testid="message-receipt-badge"
        data-receipt-state="sending"
        className="gs-receipt-pop inline-flex items-center gap-1.5 text-[11px] gs-text-muted tabular-nums"
      >
        <span className="gs-status-beacon h-2 w-2 rounded-full bg-[var(--gs-accent)]" />
        <span>已发出 · 进入队列中</span>
      </div>
    );
  }

  if (state === "accepted") {
    return (
      <div
        data-testid="message-receipt-badge"
        data-receipt-state="accepted"
        className="gs-receipt-pop inline-flex items-center gap-1 text-[11px] gs-text-muted"
      >
        <StudioIcon name="check" size="xs" tone="success" />
        <span>总控已接收 · 已入队</span>
      </div>
    );
  }

  if (state === "timeout") {
    return (
      <div
        data-testid="message-receipt-badge"
        data-receipt-state="timeout"
        className="gs-receipt-pop inline-flex items-center gap-1 text-[11px] gs-status-text-warning font-medium"
      >
        <StudioIcon name="clock" size="xs" />
        <span>发送超时 · 未收到确认</span>
      </div>
    );
  }

  return (
    <div
      data-testid="message-receipt-badge"
      data-receipt-state="failed"
      className="gs-receipt-pop inline-flex items-center gap-1 text-[11px] gs-status-text-danger font-medium"
    >
      <StudioIcon name="alert-triangle" size="xs" />
      <span>发送失败 · 可重试</span>
    </div>
  );
}

export interface TurnActiveWorkerChip {
  id: string;
  roleLabel: string;
  taskTitle: string;
  status?: string;
  livePhaseText?: string | null;
}

interface TurnExecutionStatusCardProps {
  status: DerivedTurnExecutionStatus;
  spacingTier?: ChatSpacingTier;
  activeAgent: string;
  effectiveModelLabel: string;
  activeWorkers?: TurnActiveWorkerChip[];
  retrying?: boolean;
  refreshing?: boolean;
  onRetry?: () => void;
  onRestoreDraft?: () => void;
  onRefresh?: () => void;
  onOpenWorkers?: () => void;
  onOpenWorker?: (jobId: string) => void;
}

export function TurnExecutionStatusCard({
  status,
  spacingTier = "turn",
  activeAgent,
  effectiveModelLabel,
  activeWorkers = [],
  retrying = false,
  refreshing = false,
  onRetry,
  onRestoreDraft,
  onRefresh,
  onOpenWorkers,
  onOpenWorker,
}: TurnExecutionStatusCardProps) {
  const isActive =
    status.stage === "received" ||
    status.stage === "planning" ||
    status.stage === "working";
  const isError = status.stage === "failed";
  const isTimeout = status.stage === "timeout";
  const isNeedsYou = status.stage === "needs_you";
  const isCompleted = status.stage === "completed";

  const avatarClass = isError
    ? "bg-[var(--gs-danger-soft)] gs-status-text-danger border border-[var(--gs-danger-border)]"
    : isTimeout || isNeedsYou
      ? "bg-[var(--gs-warning-soft)] gs-status-text-warning border border-[var(--gs-warning-border)]"
      : isCompleted
        ? "bg-[var(--gs-surface-subtle)] text-[var(--gs-text-secondary)] border border-[var(--gs-border)]"
        : "bg-[var(--gs-surface-subtle)] border border-[var(--gs-border)] text-[var(--gs-text-secondary)]";

  const cardSurfaceClass = isError
    ? "gs-editorial-card gs-editorial-card-danger"
    : isTimeout || isNeedsYou
      ? "gs-editorial-card gs-editorial-card-warning"
      : "gs-card";

  const badgeClass = isError
    ? "gs-badge gs-badge-danger"
    : isTimeout || isNeedsYou
      ? "gs-badge gs-badge-warning"
      : "gs-badge gs-badge-neutral";

  const deterministicProgressPct =
    status.stage === "working" && status.totalWorkersCount > 0
      ? Math.max(
          15,
          Math.min(
            96,
            Math.round(
              ((status.doneWorkersCount + status.activeWorkersCount * 0.45) /
                status.totalWorkersCount) *
                100,
            ),
          ),
        )
      : null;

  return (
    <div
      data-testid="message-execution-status"
      data-stage={status.stage}
      data-spacing-tier={spacingTier}
      role="status"
      aria-live="polite"
      className="gs-status-enter gs-chat-row flex items-start gap-3"
    >
      <div
        className={`mt-1 flex h-6 w-6 shrink-0 items-center justify-center rounded-full ${avatarClass}`}
      >
        {isError ? (
          <StudioIcon name="alert-triangle" size="sm" />
        ) : isTimeout ? (
          <StudioIcon name="clock" size="sm" />
        ) : isNeedsYou ? (
          <StudioIcon name="alert-triangle" size="sm" />
        ) : isCompleted ? (
          <StudioIcon name="check-circle" size="sm" />
        ) : status.stage === "received" ? (
          <span className="gs-status-beacon h-2 w-2 rounded-full bg-[var(--gs-accent)]" />
        ) : (
          <StudioIcon name="loader" size="sm" spin />
        )}
      </div>

      <div
        data-testid={
          status.isPlanningCompat ? "coordinator-planning-indicator" : undefined
        }
        className={`min-w-0 flex-1 overflow-hidden rounded-2xl border ${cardSurfaceClass}`}
      >
        {isActive &&
          (deterministicProgressPct !== null ? (
            <div className="gs-status-track" aria-hidden="true">
              <div
                className="gs-status-track-fill"
                style={{ width: `${deterministicProgressPct}%` }}
              />
            </div>
          ) : (
            <div className="gs-status-sweep" aria-hidden="true" />
          ))}

        <div className="gs-stack-tight px-3.5 py-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <span
                className={`px-2 py-0.5 text-[10px] font-semibold ${badgeClass}`}
              >
                {status.stageLabel}
              </span>
              <span className="text-xs font-semibold text-[var(--gs-text)]">
                {status.headline}
              </span>
            </div>

            <div className="flex items-center gap-2 text-[11px] gs-text-muted tabular-nums shrink-0">
              <span className="hidden sm:inline font-mono">
                {activeAgent} · {effectiveModelLabel}
              </span>
              <span>已耗时 {formatElapsedCompact(status.elapsedMs)}</span>
            </div>
          </div>

          <div
            data-testid="execution-status-stepper"
            className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px]"
          >
            {status.steps.map((step, idx) => {
              const dotClass =
                step.state === "active"
                  ? "bg-[var(--gs-accent)] gs-dot-breathe"
                  : step.state === "error"
                    ? "gs-dot gs-dot-danger"
                    : step.state === "timeout"
                      ? "gs-dot gs-dot-warning"
                      : "bg-[var(--gs-border-strong)]";
              const textClass =
                step.state === "active"
                  ? "font-semibold text-[var(--gs-text)]"
                  : step.state === "done"
                    ? "text-[var(--gs-text-secondary)]"
                    : step.state === "error"
                      ? "font-medium gs-status-text-danger"
                      : step.state === "timeout"
                        ? "font-medium gs-status-text-warning"
                        : "gs-text-muted";

              return (
                <span key={step.key} className="inline-flex items-center gap-1.5">
                  {idx > 0 && (
                    <span className="gs-text-muted opacity-50" aria-hidden="true">
                      →
                    </span>
                  )}
                  {step.state === "done" ? (
                    <StudioIcon name="check" size="xs" tone="muted" />
                  ) : (
                    <span className={`h-1.5 w-1.5 rounded-full shrink-0 ${dotClass}`} />
                  )}
                  <span className={textClass}>{step.label}</span>
                </span>
              );
            })}
          </div>

          <p className="text-xs gs-text-secondary leading-relaxed break-words">
            {status.detail}
          </p>

          {activeWorkers.length > 0 && onOpenWorker && (
            <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
              {activeWorkers.map((w) => (
                <button
                  key={w.id}
                  type="button"
                  data-testid={`turn-status-worker-chip-${w.id}`}
                  onClick={() => onOpenWorker(w.id)}
                  title="点击进入该 Worker 实时对话流"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] px-2 py-1 text-[11px] text-[var(--gs-text)] hover:border-[var(--gs-border-strong)] hover:bg-[var(--gs-surface-hover)] transition"
                >
                  <StatusSignalIndicator
                    signal={resolveWorkerJobSignal(w.status ?? "running")}
                    showQuietIcon
                  />
                  <span
                    title={w.roleLabel}
                    className="font-semibold shrink-0 max-w-[100px] truncate"
                  >
                    {w.roleLabel}
                  </span>
                  <span
                    title={w.taskTitle}
                    className="truncate max-w-[140px] gs-text-secondary"
                  >
                    {w.taskTitle}
                  </span>
                  {w.livePhaseText && (
                    <span
                      title={w.livePhaseText}
                      className="truncate max-w-[140px] gs-text-muted"
                    >
                      · {w.livePhaseText}
                    </span>
                  )}
                  <StudioIcon name="message" size="xs" tone="muted" />
                </button>
              ))}
            </div>
          )}

          {(status.canRetry ||
            status.canRestoreDraft ||
            status.canRefresh ||
            (status.totalWorkersCount > 0 && onOpenWorkers)) && (
            <div className="flex flex-wrap items-center gap-2 pt-0.5">
              {status.canRetry && onRetry && (
                <button
                  type="button"
                  data-testid="retry-send-message-button"
                  disabled={retrying}
                  onClick={onRetry}
                  className="gs-btn-primary inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11px] font-semibold disabled:opacity-50"
                >
                  {retrying ? (
                    <StudioIcon name="loader" size="xs" spin />
                  ) : (
                    <StudioIcon name="retry" size="xs" />
                  )}
                  <span>
                    {status.retryKind === "recover" ? "一键恢复调度" : "重试发送"}
                  </span>
                </button>
              )}

              {status.canRestoreDraft && onRestoreDraft && (
                <button
                  type="button"
                  data-testid="restore-failed-draft-button"
                  onClick={onRestoreDraft}
                  className="gs-btn-ghost inline-flex items-center gap-1 rounded-lg border border-[var(--gs-border-strong)] px-2.5 py-1 text-[11px] font-medium"
                >
                  <span>恢复到输入框</span>
                </button>
              )}

              {status.canRefresh && onRefresh && (
                <button
                  type="button"
                  data-testid="refresh-dispatch-status-button"
                  disabled={refreshing}
                  onClick={onRefresh}
                  className="gs-btn-ghost inline-flex items-center gap-1 rounded-lg border border-[var(--gs-border)] px-2 py-1 text-[11px] font-medium disabled:opacity-50"
                >
                  <StudioIcon name="refresh" size="xs" spin={refreshing} />
                  <span>刷新状态</span>
                </button>
              )}

              {status.totalWorkersCount > 0 && onOpenWorkers && (
                <button
                  type="button"
                  data-testid="status-card-open-workers-button"
                  onClick={onOpenWorkers}
                  className="gs-btn-ghost inline-flex items-center gap-1 rounded-lg border border-[var(--gs-border)] px-2 py-1 text-[11px] font-medium"
                >
                  <span>查看执行详情 ▸</span>
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

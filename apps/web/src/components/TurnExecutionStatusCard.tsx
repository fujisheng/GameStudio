import { useEffect, useState, type MouseEvent, type ReactNode } from "react";
import { StudioIcon } from "./icons";
import { QuoteSourceBadge } from "./quotes";
import { StatusSignalIndicator } from "./ui/StatusSignalIndicator";
import { resolveWorkerJobSignal } from "../lib/status-signals";
import {
  isEditableEventTarget,
  shouldIgnoreCardSelectClick,
  type QuotedTargetSummary,
} from "../lib/chat-quotes-ui";
import {
  formatElapsedCompact,
  type DerivedTurnExecutionStatus,
  type TurnReceiptState,
} from "../lib/dispatch-turn-status";
import type { ChatSpacingTier } from "../lib/chat-spacing";
import type {
  PendingCoordinatorSwitch,
  SprintContract,
  TicketDependencyBlockedState,
  TicketDependencyProgress,
} from "../lib/api";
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
        <span>已发出 · 排队中</span>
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
        <StudioIcon name="check" size="xs" tone="secondary" />
        <span>总控已接收</span>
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
        <span>发送超时</span>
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
  dispatchMessageId?: string | null;
  roleLabel: string;
  taskTitle: string;
  status?: string;
  ticketStatus?: string | null;
  dependencyProgress?: TicketDependencyProgress | null;
  dependencyBlocked?: TicketDependencyBlockedState | null;
  livePhaseText?: string | null;
  recoveryState?: "waiting_network" | "auto_retrying" | null;
  attemptNo?: number;
  lastError?: string | null;
  agentId?: string;
  effectiveModelLabel?: string;
  modelTier?: string;
  sprintContract?: SprintContract | null;
}

interface TurnExecutionStatusCardProps {
  status: DerivedTurnExecutionStatus;
  spacingTier?: ChatSpacingTier;
  activeAgent: string;
  effectiveModelLabel: string;
  pendingSwitch?: PendingCoordinatorSwitch | null;
  activeWorkers?: TurnActiveWorkerChip[];
  l2ContractHint?: string | null;
  retrying?: boolean;
  onRetry?: () => void;
  onRestoreDraft?: () => void;
  onInspectTask?: (jobId: string, dispatchMessageId?: string | null) => void;
  onOpenWorker?: (jobId: string) => void;
  onOpenTrace?: () => void;
  onSteerWorker?: (jobId: string, message: string) => Promise<void> | void;
  quoteTargetId?: string;
  quoteSummary?: QuotedTargetSummary;
  selected?: boolean;
  selectedWorkerId?: string | null;
  onSelectStatusCard?: () => void;
  onContextMenuStatusCard?: (e: MouseEvent<HTMLElement>) => void;
  onContextMenuWorkerChip?: (
    e: MouseEvent<HTMLElement>,
    worker: TurnActiveWorkerChip,
  ) => void;
  onJumpToReferencingMessage?: () => void;
  inlineComposer?: ReactNode;
  estimatedCostUsd?: number | null;
  totalTokens?: number | null;
  recentCostSparkline?: ReadonlyArray<number>;
}

const EMPTY_STATUS_QUOTE_SUMMARY: QuotedTargetSummary = {
  state: "none",
  draftCount: 0,
  referencedCount: 0,
  draftQuotes: [],
  referencedQuotes: [],
  referencingMessageIds: [],
};

function LiveElapsedDuration({
  baseElapsedMs,
  active,
}: {
  baseElapsedMs: number;
  active: boolean;
}) {
  const [extraMs, setExtraMs] = useState(0);

  useEffect(() => {
    setExtraMs(0);
    if (!active) {
      return;
    }
    const timer = setInterval(() => {
      setExtraMs((prev) => prev + 1000);
    }, 1000);
    return () => clearInterval(timer);
  }, [baseElapsedMs, active]);

  return <span>已耗时 {formatElapsedCompact(baseElapsedMs + extraMs)}</span>;
}

export function TurnExecutionStatusCard({
  status,
  spacingTier = "turn",
  activeAgent,
  effectiveModelLabel,
  pendingSwitch = null,
  activeWorkers = [],
  l2ContractHint = null,
  retrying = false,
  onRetry,
  onRestoreDraft,
  onInspectTask,
  onOpenWorker,
  onOpenTrace,
  onSteerWorker,
  quoteTargetId = "turn-status-card",
  quoteSummary = EMPTY_STATUS_QUOTE_SUMMARY,
  selected = false,
  selectedWorkerId = null,
  onSelectStatusCard,
  onContextMenuStatusCard,
  onContextMenuWorkerChip,
  onJumpToReferencingMessage,
  inlineComposer,
  estimatedCostUsd = null,
  totalTokens = null,
  recentCostSparkline,
}: TurnExecutionStatusCardProps) {
  const [openSteerJobId, setOpenSteerJobId] = useState<string | null>(null);
  const [inlineSteerText, setInlineSteerText] = useState("");
  const [submittingSteer, setSubmittingSteer] = useState(false);

  const handleSubmitSteer = async () => {
    const trimmed = inlineSteerText.trim();
    if (!openSteerJobId || !trimmed || submittingSteer || !onSteerWorker) {
      return;
    }
    setSubmittingSteer(true);
    try {
      await onSteerWorker(openSteerJobId, trimmed);
      setInlineSteerText("");
      setOpenSteerJobId(null);
    } finally {
      setSubmittingSteer(false);
    }
  };
  const isActive =
    status.stage === "received" ||
    status.stage === "planning" ||
    status.stage === "working";
  const isError = status.stage === "failed";
  const isTimeout = status.stage === "timeout";
  const isNeedsYou = status.stage === "needs_you";
  const isCompleted = status.stage === "completed";

  const avatarClass = isError
    ? "bg-[var(--gs-danger-soft)] gs-status-text-danger"
    : isTimeout || isNeedsYou
      ? "bg-[var(--gs-warning-soft)] gs-status-text-warning"
      : isCompleted
        ? "text-[var(--gs-text-muted)]"
        : "text-[var(--gs-text-secondary)]";

  const cardSurfaceClass = isError
    ? "bg-[var(--destructive-soft,var(--gs-danger-soft))]"
    : isTimeout || isNeedsYou
      ? "bg-[var(--warning-soft,var(--gs-warning-soft))]"
      : "bg-[var(--muted-fill,var(--gs-surface-subtle))]";

  const stageTextClass = isError
    ? "text-[var(--destructive,var(--gs-danger))]"
    : isTimeout || isNeedsYou
      ? "text-[var(--warning,var(--gs-warning))]"
      : "text-[var(--muted-foreground,var(--gs-text-secondary))]";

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

  const cardQuoteStateClass =
    quoteSummary.state === "draft"
      ? "gs-quoted-target-draft"
      : quoteSummary.state === "referenced"
        ? "gs-quoted-target-referenced"
        : "";

  return (
    <div
      data-testid="message-execution-status"
      data-stage={status.stage}
      data-spacing-tier={spacingTier}
      data-quote-target-id={quoteTargetId}
      data-quote-target-kind="status_card"
      data-quote-source-label="执行状态卡"
      data-quote-title={`${status.stageLabel} · ${status.headline}`}
      data-quote-state={quoteSummary.state}
      role="status"
      aria-live="polite"
      onContextMenu={(e) => {
        if (!onContextMenuStatusCard || isEditableEventTarget(e.target)) return;
        e.preventDefault();
        e.stopPropagation();
        onContextMenuStatusCard(e);
      }}
      className="gs-status-enter gs-chat-row flex items-start gap-3"
    >
      <div
        className={`mt-1 flex h-[24px] w-[24px] shrink-0 items-center justify-center rounded-full ${avatarClass}`}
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
        data-card-selected={selected ? "true" : "false"}
        onClick={(e) => {
          if (!onSelectStatusCard || shouldIgnoreCardSelectClick(e)) return;
          onSelectStatusCard();
        }}
        className={`gs-quote-card-selectable min-w-0 flex-1 overflow-hidden rounded-[12px] ${cardSurfaceClass} ${cardQuoteStateClass} ${
          selected ? "gs-quote-card-selected" : ""
        }`}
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
              <span className={`inline-flex items-center gap-1 text-[11px] font-semibold ${stageTextClass}`}>
                {status.stageLabel}
              </span>
              <span aria-hidden="true" className="text-[var(--faint-foreground,var(--gs-text-subtle))]">·</span>
              <span className="text-[12px] font-semibold text-[var(--foreground,var(--gs-text))]">
                {status.headline}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-[11px] gs-text-muted tabular-nums shrink-0">
              <span className="hidden sm:inline font-mono">
                {activeAgent} · {effectiveModelLabel}
              </span>
              <LiveElapsedDuration
                baseElapsedMs={status.elapsedMs}
                active={isActive}
              />
              {onOpenTrace &&
                (status.stage === "working" || activeWorkers.length > 0) && (
                  <button
                    type="button"
                    data-testid="turn-status-open-trace"
                    onClick={onOpenTrace}
                    title="在右侧检查栏查看协作轨迹与执行步骤"
                    className="gs-btn-ghost inline-flex h-[24px] items-center gap-1 rounded-[6px] px-2 text-[11px] font-medium"
                  >
                    <StudioIcon name="network" size="xs" />
                    <span>协作轨迹</span>
                  </button>
                )}
              <QuoteSourceBadge
                targetId={quoteTargetId}
                summary={quoteSummary}
                onJumpToReference={onJumpToReferencingMessage}
              />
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

          <p className="text-[12px] leading-relaxed text-[var(--muted-foreground,var(--gs-text-secondary))] break-words">
            {status.detail}
          </p>

          {(estimatedCostUsd !== null ||
            totalTokens !== null ||
            (recentCostSparkline && recentCostSparkline.length > 0)) && (
            <div
              data-testid="turn-status-cost-strip"
              className="flex flex-wrap items-center gap-3 rounded-lg bg-[var(--surface,var(--gs-surface))] px-2.5 py-1.5 text-[11px] gs-text-muted tabular-nums"
            >
              {typeof totalTokens === "number" && Number.isFinite(totalTokens) && (
                <span>Token {totalTokens.toLocaleString()}</span>
              )}
              {typeof estimatedCostUsd === "number" && Number.isFinite(estimatedCostUsd) && (
                <span>预估 ${estimatedCostUsd < 0.01 && estimatedCostUsd > 0 ? estimatedCostUsd.toFixed(4) : estimatedCostUsd.toFixed(2)}</span>
              )}
              {recentCostSparkline && recentCostSparkline.length > 0 && (() => {
                const maxVal = Math.max(0.0001, ...recentCostSparkline);
                return (
                  <span className="inline-flex h-4 items-end gap-0.5" aria-label="近期回合成本趋势">
                    {recentCostSparkline.slice(-8).map((val, idx) => (
                      <span
                        key={idx}
                        className="w-1 rounded-sm bg-[var(--gs-accent)]"
                        style={{ height: `${Math.max(18, Math.round((Math.max(0, val) / maxVal) * 100))}%` }}
                      />
                    ))}
                  </span>
                );
              })()}
            </div>
          )}

          {isActive && pendingSwitch && (
            <div
              data-testid="coordinator-pending-model-switch"
              className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--surface,var(--gs-surface))] px-2.5 py-1 text-[11px] gs-text-muted"
            >
              <StudioIcon name="clock" size="xs" tone="muted" />
              <span>
                本轮沿用原模型完成，下一轮自动切至 {pendingSwitch.toProviderId}
                {pendingSwitch.toModelId ? ` · ${pendingSwitch.toModelId}` : " · 默认模型"}
              </span>
            </div>
          )}

          {activeWorkers.length > 0 && (onInspectTask || onOpenWorker) && (
            <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
              {activeWorkers.map((w) => {
                const workerSignal = resolveWorkerJobSignal(
                  w.status ?? "running",
                  {
                    recoveryState: w.recoveryState,
                    ticketStatus: w.ticketStatus,
                    dependencyProgress: w.dependencyProgress,
                    dependencyBlocked: w.dependencyBlocked,
                  },
                );
                const showRecoveryLabel =
                  w.recoveryState === "waiting_network" ||
                  w.recoveryState === "auto_retrying";
                const runtimeTitle =
                  w.agentId || w.effectiveModelLabel
                    ? `（${w.agentId ?? "antigravity"} / ${w.effectiveModelLabel ?? "默认模型"}${w.modelTier ? ` ${w.modelTier.toUpperCase()}` : ""}）`
                    : "";
                const chipTitle =
                  w.dependencyBlocked?.abnormalUpstreams?.length
                    ? `前置异常：${w.dependencyBlocked.abnormalUpstreams.map((u) => u.title).join("、")}`
                    : w.ticketStatus === "waiting_deps" &&
                        w.dependencyProgress?.items?.length
                      ? `等待前置：${w.dependencyProgress.items
                          .filter((it) => it.resolution === "pending" || it.resolution === "failed")
                          .map((it) => it.title)
                          .join("、")}`
                      : w.lastError ??
                        `${w.roleLabel} · ${w.taskTitle}${runtimeTitle} · 点击查看任务状态与报告`;
                return (
                  <div
                    key={w.id}
                    data-testid={`turn-status-worker-item-${w.id}`}
                    data-card-selected={selectedWorkerId === w.id ? "true" : "false"}
                    onContextMenu={(e) => {
                      if (!onContextMenuWorkerChip || isEditableEventTarget(e.target)) {
                        return;
                      }
                      e.preventDefault();
                      e.stopPropagation();
                      onContextMenuWorkerChip(e, w);
                    }}
                    className={`gs-quote-card-selectable inline-flex max-w-full items-stretch overflow-hidden rounded-lg bg-[var(--surface,var(--gs-surface))] text-[11px] text-[var(--foreground,var(--gs-text))] transition-colors ${
                      selectedWorkerId === w.id ? "gs-quote-card-selected" : ""
                    }`}
                  >
                    <button
                      type="button"
                      data-testid={`turn-status-worker-chip-${w.id}`}
                      onClick={() =>
                        (onInspectTask ?? onOpenWorker)?.(
                          w.id,
                          w.dispatchMessageId ?? null,
                        )
                      }
                      title={chipTitle}
                      className="inline-flex min-w-0 flex-wrap items-center gap-1.5 px-2 py-1 text-left transition hover:bg-[var(--gs-surface-hover)]"
                    >
                      <StatusSignalIndicator
                        signal={workerSignal}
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
                      {showRecoveryLabel ? (
                        <span
                          className={`text-[11px] font-medium shrink-0 ${workerSignal.textClass}`}
                        >
                          {workerSignal.label}
                        </span>
                      ) : w.livePhaseText ? (
                        <span
                          title={w.livePhaseText}
                          className="truncate max-w-[140px] gs-text-muted"
                        >
                          · {w.livePhaseText}
                        </span>
                      ) : (
                        <span
                          className={`text-[11px] font-medium shrink-0 ${workerSignal.textClass}`}
                        >
                          {workerSignal.label}
                        </span>
                      )}
                      {(w.agentId || w.effectiveModelLabel) && (
                        <span
                          data-testid={`turn-status-worker-runtime-${w.id}`}
                          className="hidden sm:inline font-mono text-[11px] gs-text-muted opacity-70 shrink-0"
                        >
                          · {w.agentId ?? "antigravity"} /{" "}
                          {w.effectiveModelLabel ?? "默认模型"}
                          {w.modelTier ? ` (${w.modelTier.toUpperCase()})` : ""}
                        </span>
                      )}
                      {w.attemptNo && w.attemptNo > 1 && (
                        <span className="gs-status-text-warning font-medium shrink-0">
                          · 自愈#{w.attemptNo}
                        </span>
                      )}
                    </button>
                    {onSteerWorker && (
                      <button
                        type="button"
                        data-testid={`turn-status-worker-steer-btn-${w.id}`}
                        aria-expanded={openSteerJobId === w.id}
                        title={`向 ${w.taskTitle} 发送定向纠偏`}
                        onClick={() => {
                          setOpenSteerJobId((prev) =>
                            prev === w.id ? null : w.id,
                          );
                          setInlineSteerText("");
                        }}
                        className="inline-flex shrink-0 items-center justify-center border-l border-[var(--gs-hairline)] px-2 py-1 text-[11px] font-medium gs-text-muted transition hover:bg-[var(--gs-surface-hover)] hover:text-[var(--gs-text)]"
                      >
                        纠偏
                      </button>
                    )}
                    {onOpenWorker && (
                      <button
                        type="button"
                        data-testid={`turn-status-worker-chat-${w.id}`}
                        aria-label={`查看 ${w.taskTitle} 对话详情`}
                        title="查看对话详情（进入子 Worker 实时会话）"
                        onClick={() => onOpenWorker(w.id)}
                        className="inline-flex shrink-0 items-center justify-center border-l border-[var(--gs-hairline)] px-2 py-1 gs-text-muted transition hover:bg-[var(--gs-surface-hover)] hover:text-[var(--gs-text)]"
                      >
                        <StudioIcon name="message" size="xs" />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {isActive && l2ContractHint && (
            <div
              data-testid="turn-status-contract-hint"
              className="text-[11px] gs-text-muted truncate"
            >
              {l2ContractHint}
            </div>
          )}

          {openSteerJobId &&
            onSteerWorker &&
            activeWorkers.some((w) => w.id === openSteerJobId) && (
              <div className="flex items-center gap-1.5 pt-1 border-t border-[var(--gs-hairline)]">
                <input
                  type="text"
                  data-testid={`turn-status-worker-steer-input-${openSteerJobId}`}
                  value={inlineSteerText}
                  onChange={(e) => setInlineSteerText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      void handleSubmitSteer();
                    }
                  }}
                  placeholder="输入定向纠偏说明并回车下发…"
                  className="gs-input flex-1 h-7 px-2 text-[11px]"
                />
                <button
                  type="button"
                  data-testid={`turn-status-worker-steer-submit-${openSteerJobId}`}
                  disabled={!inlineSteerText.trim() || submittingSteer}
                  onClick={() => void handleSubmitSteer()}
                  className="gs-btn-primary h-7 shrink-0 rounded-lg px-2.5 text-[11px] font-semibold disabled:opacity-40"
                >
                  发送纠偏
                </button>
              </div>
            )}

          {((status.canRetry && onRetry) ||
            (status.canRestoreDraft && onRestoreDraft)) && (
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
                  className="gs-btn-ghost inline-flex h-[24px] items-center gap-1 rounded-[6px] px-2 text-[11px] font-medium"
                >
                  <span>恢复到输入框</span>
                </button>
              )}
            </div>
          )}

          {inlineComposer}
        </div>
      </div>
    </div>
  );
}

import { useEffect, useMemo, useState, type ReactNode } from "react";
import {
  EXECUTION_PHASE_META,
  SCHEDULING_ERROR_META,
  classifySchedulingError,
  deriveExecutionPhaseFromLegacy,
  isActivelyExecutingPhase,
  redactSensitiveText,
  type ExecutionPhase,
  type ExecutionRecoveryAction,
  type ExecutionTelemetry,
  type SchedulingErrorCategory,
  type WorkspaceModeV2,
} from "@gamestudio/protocol";
import { api } from "../../lib/api";
import { formatWorkspaceModeLabel } from "../../lib/org-labels";
import { useOptionalStudio } from "../../lib/store";
import { StudioIcon } from "../icons";
import { Button } from "../ui/Button";
import { StatusDot } from "../ui/StatusDot";
import { StudioTooltip } from "../ui/StudioTooltip";

export function formatElapsedTimer(elapsedMs: number): string {
  const safeSec = Math.max(0, Math.floor(elapsedMs / 1000));
  const hrs = Math.floor(safeSec / 3600);
  const mins = Math.floor((safeSec % 3600) / 60);
  const secs = safeSec % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return hrs > 0 ? `${hrs}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`;
}

export function formatBytesCompact(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  let val = bytes;
  let idx = 0;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx += 1;
  }
  return `${idx === 0 ? Math.round(val) : val >= 100 ? Math.round(val) : val.toFixed(1)} ${units[idx]}`;
}

export function formatRelativeActivityAge(lastActivityAt: number, nowMs: number): string {
  const diffSec = Math.max(0, Math.floor((nowMs - lastActivityAt) / 1000));
  if (diffSec < 5) return "刚刚活跃";
  if (diffSec < 60) return `${diffSec}秒前活跃`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}分钟前活跃`;
  const diffHr = Math.floor(diffMin / 60);
  return `${diffHr}小时前活跃`;
}

export interface ExecutionTelemetryStripProps {
  variant?: "compact" | "full";
  projectId?: string | null;
  ticketId?: string | null;
  telemetry?: ExecutionTelemetry | null;
  ticketStatus?: string | null;
  jobStatus?: string | null;
  recoveryState?: string | null;
  retainedReason?: string | null;
  lastError?: string | null;
  errorCategory?: SchedulingErrorCategory | null;
  liveActivity?: { phase?: string | null; lastEventAt?: number | null } | null;
  executorLabel?: string | null;
  modelLabel?: string | null;
  workspaceMode?: WorkspaceModeV2 | string | null;
  startedAt?: number | null;
  updatedAt?: number | null;
  finishedAt?: number | null;
  extraMeta?: ReactNode;
  /** 仅渲染异常/恢复操作横幅，隐藏常规运行时的冗长单行遥测元数据。 */
  recoveryOnly?: boolean;
  onOpenModelSettings?: () => void;
  onSwitchModel?: () => void;
  onRetryFallback?: () => Promise<void> | void;
  onRecovered?: () => void;
  className?: string;
}

const CHECKOUT_PHASES: ReadonlySet<ExecutionPhase> = new Set([
  "preparing_workspace",
  "checking_out_files",
  "downloading_lfs",
]);

function resolveDefaultRecoveryActions(
  phase: ExecutionPhase,
  errorCategory: SchedulingErrorCategory | null,
): ExecutionRecoveryAction[] {
  if (
    phase === "waiting_auth_recovery" ||
    errorCategory === "auth_failed" ||
    errorCategory === "credential_expired"
  ) {
    return [
      { kind: "open_model_settings", label: "去修复认证", primary: false },
      { kind: "reauthenticate_and_resume", label: "认证已恢复，继续执行", primary: true },
    ];
  }
  if (errorCategory === "model_capability_mismatch") {
    return [
      { kind: "open_model_settings", label: "模型设置", primary: false },
      { kind: "switch_model_handoff", label: "切换可用模型", primary: true },
    ];
  }
  if (errorCategory === "workspace_create_failed" || errorCategory === "disk_space_low") {
    return [
      { kind: "retry_now", label: "立即重试", primary: false },
      {
        kind: "upgrade_workspace",
        label: "切换稀疏工作区重试",
        primary: true,
        targetWorkspaceMode: "sparse_worktree",
      },
    ];
  }
  if (phase === "waiting_auto_retry") {
    return [{ kind: "retry_now", label: "立即重试", primary: false }];
  }
  if (phase === "failed") {
    return [{ kind: "retry_now", label: "立即重试", primary: true }];
  }
  return [];
}

/**
 * Quiet Style v4 18-phase execution telemetry strip with live checkout/LFS progress,
 * model degradation tooltip notice, and one-click resume-in-place recovery actions.
 * ZERO left vertical accent bars, ZERO hardcoded hex colors, >=44px mobile touch targets.
 */
export function ExecutionTelemetryStrip({
  variant = "full",
  projectId,
  ticketId,
  telemetry: propTelemetry,
  ticketStatus,
  jobStatus,
  recoveryState,
  retainedReason,
  lastError,
  errorCategory: propErrorCategory,
  liveActivity,
  executorLabel,
  modelLabel,
  workspaceMode,
  startedAt,
  updatedAt,
  finishedAt,
  extraMeta,
  recoveryOnly = false,
  onOpenModelSettings,
  onSwitchModel,
  onRetryFallback,
  onRecovered,
  className = "",
}: ExecutionTelemetryStripProps) {
  const studio = useOptionalStudio();
  const [busyKind, setBusyKind] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const liveStoreTelemetry = ticketId
    ? (studio?.executionTelemetryByTicketId?.[ticketId] ?? null)
    : null;

  const effectiveTelemetry = useMemo<ExecutionTelemetry | null>(() => {
    if (liveStoreTelemetry && propTelemetry) {
      return liveStoreTelemetry.updatedAt >= propTelemetry.updatedAt
        ? liveStoreTelemetry
        : propTelemetry;
    }
    return liveStoreTelemetry ?? propTelemetry ?? null;
  }, [liveStoreTelemetry, propTelemetry]);

  const phase = useMemo<ExecutionPhase>(
    () =>
      deriveExecutionPhaseFromLegacy({
        telemetry: effectiveTelemetry,
        ticketStatus,
        jobStatus,
        recoveryState,
        retainedReason,
        lastError,
        liveActivity,
        errorCategory: effectiveTelemetry?.errorCategory ?? propErrorCategory ?? null,
      }),
    [
      effectiveTelemetry,
      jobStatus,
      lastError,
      liveActivity,
      propErrorCategory,
      recoveryState,
      retainedReason,
      ticketStatus,
    ],
  );

  const meta = EXECUTION_PHASE_META[phase];
  const needsTick = isActivelyExecutingPhase(phase) || phase === "waiting_auto_retry";
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (!needsTick) return;
    setNowMs(Date.now());
    const id = setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => clearInterval(id);
  }, [needsTick]);

  const effectiveErrorText =
    effectiveTelemetry?.errorSummary ??
    effectiveTelemetry?.waitingReason ??
    lastError ??
    retainedReason ??
    null;

  const effectiveErrorCategory = useMemo<SchedulingErrorCategory | null>(() => {
    const raw = effectiveTelemetry?.errorCategory ?? propErrorCategory ?? null;
    if (raw) return raw;
    if (phase === "waiting_auth_recovery") return "auth_failed";
    if (effectiveErrorText && (phase === "failed" || phase === "waiting_auto_retry")) {
      return classifySchedulingError({ message: effectiveErrorText }).category;
    }
    return null;
  }, [effectiveErrorText, effectiveTelemetry?.errorCategory, phase, propErrorCategory]);

  const errorMeta = effectiveErrorCategory ? SCHEDULING_ERROR_META[effectiveErrorCategory] : null;
  const safeErrorSummary = effectiveErrorText ? redactSensitiveText(effectiveErrorText) : null;

  const baseStartedAt = effectiveTelemetry?.startedAt ?? startedAt ?? null;
  const elapsedMs = useMemo(() => {
    if (baseStartedAt !== null && baseStartedAt > 0) {
      const end = isActivelyExecutingPhase(phase)
        ? nowMs
        : (finishedAt ?? updatedAt ?? effectiveTelemetry?.updatedAt ?? nowMs);
      return Math.max(0, end - baseStartedAt);
    }
    if (typeof effectiveTelemetry?.elapsedMs === "number" && effectiveTelemetry.elapsedMs > 0) {
      return effectiveTelemetry.elapsedMs;
    }
    return null;
  }, [baseStartedAt, effectiveTelemetry?.elapsedMs, effectiveTelemetry?.updatedAt, finishedAt, nowMs, phase, updatedAt]);

  const displayExecutor = effectiveTelemetry?.executorId || executorLabel || null;
  const displayModel =
    effectiveTelemetry?.effectiveModelLabel ||
    effectiveTelemetry?.modelId ||
    modelLabel ||
    null;
  const runtimeLabel = [displayExecutor, displayModel].filter(Boolean).join(" · ");
  const rawDegradedFrom = effectiveTelemetry?.degradedFrom ?? null;
  const degradedFrom =
    rawDegradedFrom &&
    rawDegradedFrom.reasonCode !== "matrix_soft_capability_fallback" &&
    rawDegradedFrom.reasonCode !== "explicit_override_soft_capability_bypass"
      ? rawDegradedFrom
      : null;
  const wsModeLabel = formatWorkspaceModeLabel(
    effectiveTelemetry?.workspaceMode ?? workspaceMode ?? null,
    variant === "compact",
  );
  const lastActivityAt = effectiveTelemetry?.lastActivityAt ?? liveActivity?.lastEventAt ?? null;
  const checkoutProgress = effectiveTelemetry?.checkoutProgress ?? null;
  const showCheckoutProgress =
    variant === "full" && CHECKOUT_PHASES.has(phase) && Boolean(checkoutProgress);

  const showRecoveryBar =
    variant === "full" &&
    (phase === "waiting_auth_recovery" ||
      phase === "failed" ||
      phase === "waiting_auto_retry" ||
      effectiveErrorCategory === "model_capability_mismatch" ||
      effectiveErrorCategory === "workspace_create_failed" ||
      effectiveErrorCategory === "auth_failed" ||
      effectiveErrorCategory === "credential_expired" ||
      effectiveErrorCategory === "disk_space_low");

  const recoveryActions = useMemo<ExecutionRecoveryAction[]>(() => {
    if (effectiveTelemetry?.recoveryActions && effectiveTelemetry.recoveryActions.length > 0) {
      return effectiveTelemetry.recoveryActions;
    }
    return resolveDefaultRecoveryActions(phase, effectiveErrorCategory);
  }, [effectiveErrorCategory, effectiveTelemetry?.recoveryActions, phase]);

  const retryCountdownSec =
    effectiveTelemetry?.nextRetryAt && effectiveTelemetry.nextRetryAt > nowMs
      ? Math.max(1, Math.ceil((effectiveTelemetry.nextRetryAt - nowMs) / 1000))
      : null;

  const checkoutPct = useMemo(() => {
    if (!checkoutProgress) return null;
    if (typeof checkoutProgress.percent === "number" && Number.isFinite(checkoutProgress.percent)) {
      return Math.max(0, Math.min(100, Math.round(checkoutProgress.percent)));
    }
    if (checkoutProgress.totalFiles && checkoutProgress.totalFiles > 0) {
      return Math.max(
        0,
        Math.min(100, Math.round((checkoutProgress.checkedOutFiles / checkoutProgress.totalFiles) * 100)),
      );
    }
    return null;
  }, [checkoutProgress]);

  const handleRecoveryAction = async (action: ExecutionRecoveryAction) => {
    if (busyKind) return;
    setActionError(null);
    if (action.kind === "open_model_settings" || action.kind === "open_cli_diagnostics") {
      if (onOpenModelSettings) onOpenModelSettings();
      else studio?.openSettings("models");
      return;
    }
    if (action.kind === "switch_model_handoff") {
      if (onSwitchModel) onSwitchModel();
      else if (onOpenModelSettings) onOpenModelSettings();
      else studio?.openSettings("models");
      return;
    }
    if (!projectId || !ticketId) {
      if (action.kind === "retry_now" && onRetryFallback) {
        setBusyKind(action.kind);
        try {
          await onRetryFallback();
          onRecovered?.();
        } catch (err) {
          setActionError(err instanceof Error ? redactSensitiveText(err.message) : "操作失败");
        } finally {
          setBusyKind(null);
        }
      }
      return;
    }

    setBusyKind(action.kind);
    try {
      if (action.kind === "reauthenticate_and_resume") {
        await api.resumeTicketRecovery(projectId, ticketId, { mode: "auth_recovered" });
      } else if (action.kind === "upgrade_workspace") {
        await api.resumeTicketRecovery(projectId, ticketId, {
          mode: "upgrade_workspace",
          targetWorkspaceMode: action.targetWorkspaceMode ?? "sparse_worktree",
        });
      } else if (action.kind === "retry_now") {
        if (typeof api.resumeTicketRecovery === "function") {
          await api.resumeTicketRecovery(projectId, ticketId, { mode: "retry_now" });
        } else if (onRetryFallback) {
          await onRetryFallback();
        } else {
          await api.retryDispatchWorker(projectId, ticketId, "incremental");
        }
      } else if (action.kind === "stop_ticket") {
        await api.stopDispatchWorker(projectId, ticketId);
      }
      onRecovered?.();
    } catch (err) {
      setActionError(err instanceof Error ? redactSensitiveText(err.message) : "恢复操作失败");
    } finally {
      setBusyKind(null);
    }
  };

  if (variant === "compact") {
    return (
      <span
        data-testid="execution-telemetry-strip"
        data-phase={phase}
        data-variant="compact"
        className={`inline-flex max-w-full min-w-0 items-center gap-1.5 text-[11px] leading-[15px] tabular-nums text-[var(--muted-foreground,var(--gs-text-muted))] ${className}`.trim()}
      >
        <StatusDot tone={meta.tone} size={6} pulse={meta.pulse} />
        <span data-testid="execution-phase-label" className="truncate font-medium">
          {meta.shortLabelZh}
          {(phase === "checking_out_files" || phase === "downloading_lfs") && checkoutPct !== null
            ? ` ${checkoutPct}%`
            : ""}
        </span>
        {degradedFrom ? (
          <StudioTooltip
            content={`${degradedFrom.reasonSummary}${
              degradedFrom.capabilityLoss.length > 0
                ? `（损失能力：${degradedFrom.capabilityLoss.join("、")}）`
                : ""
            }`}
          >
            <span
              data-testid="execution-degraded-notice"
              className="shrink-0 text-[11px] text-[var(--warning,var(--gs-warning))]"
            >
              降级自 {degradedFrom.requestedModelId || degradedFrom.requestedProviderId}
            </span>
          </StudioTooltip>
        ) : null}
        {wsModeLabel ? (
          <span className="hidden shrink-0 text-[var(--faint-foreground,var(--gs-text-subtle))] sm:inline">
            · {wsModeLabel}
          </span>
        ) : null}
      </span>
    );
  }

  const isDangerBar = phase === "failed" && effectiveErrorCategory !== "model_capability_mismatch";

  if (recoveryOnly && !showRecoveryBar) {
    return null;
  }

  return (
    <div
      data-testid="execution-telemetry-strip"
      data-phase={phase}
      data-variant={recoveryOnly ? "recovery-only" : "full"}
      className={`flex min-w-0 flex-col gap-2 ${className}`.trim()}
    >
      {/* Single-line quiet status bar */}
      {!recoveryOnly ? (
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-[11px] leading-[15px] tabular-nums text-[var(--muted-foreground,var(--gs-text-muted))]">
        <span className="inline-flex min-w-0 items-center gap-1.5 font-medium text-[var(--foreground,var(--gs-text))]">
          <StatusDot tone={meta.tone} size={6} pulse={meta.pulse} />
          <span data-testid="execution-phase-label">{meta.labelZh}</span>
        </span>
        {elapsedMs !== null ? (
          <>
            <span aria-hidden="true" className="opacity-45">·</span>
            <span className="font-mono shrink-0">{formatElapsedTimer(elapsedMs)}</span>
          </>
        ) : null}
        {runtimeLabel ? (
          <>
            <span aria-hidden="true" className="opacity-45">·</span>
            <span className="truncate font-mono max-w-[240px] sm:max-w-[340px]" title={runtimeLabel}>
              {runtimeLabel}
            </span>
          </>
        ) : null}
        {degradedFrom ? (
          <StudioTooltip
            content={`${degradedFrom.reasonSummary}${
              degradedFrom.capabilityLoss.length > 0
                ? `（损失能力：${degradedFrom.capabilityLoss.join("、")}）`
                : ""
            }`}
          >
            <span
              data-testid="execution-degraded-notice"
              className="shrink-0 font-medium text-[var(--warning,var(--gs-warning))]"
            >
              降级自 {degradedFrom.requestedModelId || degradedFrom.requestedProviderId}
            </span>
          </StudioTooltip>
        ) : null}
        {wsModeLabel ? (
          <>
            <span aria-hidden="true" className="opacity-45">·</span>
            <span className="shrink-0">{wsModeLabel}</span>
          </>
        ) : null}
        {lastActivityAt ? (
          <>
            <span aria-hidden="true" className="opacity-45 hidden sm:inline">·</span>
            <span className="hidden shrink-0 sm:inline">
              {formatRelativeActivityAge(lastActivityAt, nowMs)}
            </span>
          </>
        ) : null}
        {extraMeta ? (
          <>
            <span aria-hidden="true" className="opacity-45">·</span>
            <span className="inline-flex min-w-0 items-center gap-2">{extraMeta}</span>
          </>
        ) : null}
      </div>
      ) : null}

      {/* Checkout / LFS progress bar */}
      {!recoveryOnly && showCheckoutProgress && checkoutProgress ? (
        <div
          data-testid="execution-checkout-progress"
          className="flex flex-col gap-1 text-[11px] leading-[15px] tabular-nums text-[var(--muted-foreground,var(--gs-text-muted))]"
        >
          <div className="h-[4px] w-full overflow-hidden rounded-full bg-[var(--muted-fill,var(--gs-surface-subtle))]">
            <div
              className="h-full rounded-full bg-[var(--brand,var(--gs-accent))] transition-[width] duration-200"
              style={{ width: `${checkoutPct ?? 12}%` }}
            />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="truncate">
              检出 {checkoutProgress.checkedOutFiles.toLocaleString("en-US")}
              {checkoutProgress.totalFiles !== null
                ? ` / ${checkoutProgress.totalFiles.toLocaleString("en-US")}`
                : ""}{" "}
              文件
              {checkoutProgress.bytesProcessed > 0
                ? ` · ${formatBytesCompact(checkoutProgress.bytesProcessed)}`
                : ""}
              {checkoutProgress.lfsTotalFiles !== null || checkoutProgress.lfsFilesDownloaded > 0
                ? ` · LFS ${checkoutProgress.lfsFilesDownloaded}${
                    checkoutProgress.lfsTotalFiles !== null
                      ? ` / ${checkoutProgress.lfsTotalFiles}`
                      : ""
                  }`
                : ""}
            </span>
            {checkoutPct !== null ? (
              <span className="shrink-0 font-mono">{checkoutPct}%</span>
            ) : null}
          </div>
        </div>
      ) : null}

      {/* Quiet Style v4 recovery bar (hairline ring + soft wash, ZERO left bar) */}
      {showRecoveryBar ? (
        <div
          role={isDangerBar ? "alert" : "status"}
          data-testid="execution-recovery-bar"
          className={`gs-ring-hairline flex flex-col gap-2 rounded-[10px] px-3 py-2.5 text-[12px] leading-[17px] ${
            isDangerBar
              ? "bg-[var(--destructive-soft,var(--gs-danger-soft))]"
              : "bg-[var(--warning-soft,var(--gs-warning-soft))]"
          }`}
        >
          <div className="flex items-start gap-2">
            <StudioIcon
              name="alert-triangle"
              size="sm"
              tone={isDangerBar ? "danger" : "warning"}
              className="mt-0.5 shrink-0"
              aria-hidden
            />
            <div className="min-w-0 flex-1 space-y-0.5">
              <div className="font-medium text-[var(--foreground,var(--gs-text-strong))]">
                {meta.labelZh}
                {errorMeta ? ` · ${errorMeta.labelZh}` : ""}
                {retryCountdownSec !== null ? ` · 将于 ${retryCountdownSec} 秒后自动重试` : ""}
              </div>
              {safeErrorSummary ? (
                <div className="break-words text-[var(--foreground,var(--gs-text-secondary))]">
                  {safeErrorSummary}
                </div>
              ) : null}
              {errorMeta?.defaultRecoveryHintZh ? (
                <div className="text-[11px] leading-[15px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                  {errorMeta.defaultRecoveryHintZh}
                </div>
              ) : null}
              {actionError ? (
                <div
                  role="alert"
                  className="pt-0.5 text-[11px] text-[var(--destructive,var(--gs-danger))]"
                >
                  {actionError}
                </div>
              ) : null}
            </div>
          </div>

          {recoveryActions.length > 0 ? (
            <div className="flex flex-col gap-1.5 sm:flex-row sm:flex-wrap sm:items-center sm:justify-end">
              {recoveryActions.map((action, idx) => {
                const isPrimary = action.primary || (idx === recoveryActions.length - 1 && !recoveryActions.some((a) => a.primary));
                return (
                  <Button
                    key={action.kind}
                    variant={isPrimary ? "primary" : "ghost"}
                    size="sm"
                    loading={busyKind === action.kind}
                    disabled={Boolean(busyKind)}
                    testId={`execution-recovery-btn-${action.kind}`}
                    className="min-h-[44px] w-full justify-center sm:min-h-[28px] sm:w-auto"
                    onClick={() => void handleRecoveryAction(action)}
                  >
                    {action.label}
                  </Button>
                );
              })}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

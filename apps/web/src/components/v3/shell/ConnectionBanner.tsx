import type { ServerRestartBannerState } from "../../../lib/server-restart";
import type { WsConnectionStatus } from "../../../lib/ws";
import { StudioIcon } from "../../icons";
import { Button } from "../../ui/Button";

export interface ConnectionBannerProps {
  visible: boolean;
  serverRestartState: ServerRestartBannerState;
  wsStatus: WsConnectionStatus;
  syncStatus: "idle" | "syncing" | "error";
  syncError: string | null;
  reconnectAttempt?: number;
  nextRetrySeconds?: number | null;
  staleVersionMessage?: string | null;
  onOpenRecoveryDialog?: () => void;
  onRetry: () => void;
}

/**
 * UI v3 连接/同步异常横幅（保留既有 connection-sync-banner / connection-sync-retry-button testid）。
 */
export function ConnectionBanner({
  visible,
  serverRestartState,
  wsStatus,
  syncStatus,
  syncError,
  reconnectAttempt,
  nextRetrySeconds,
  staleVersionMessage,
  onOpenRecoveryDialog,
  onRetry,
}: ConnectionBannerProps) {
  if (!visible) {
    return null;
  }
  const isReconnected = serverRestartState.phase === "reconnected";
  const isSpinning =
    serverRestartState.phase === "restarting" ||
    wsStatus === "connecting" ||
    syncStatus === "syncing";

  const retryHint =
    !isReconnected && (reconnectAttempt || typeof nextRetrySeconds === "number")
      ? `（${reconnectAttempt ? `第 ${reconnectAttempt} 次` : ""}${
          reconnectAttempt && typeof nextRetrySeconds === "number" ? " · " : ""
        }${typeof nextRetrySeconds === "number" ? `${nextRetrySeconds}s 后重试` : ""}）`
      : "";

  return (
    <div
      data-testid="connection-sync-banner"
      data-reconnected={isReconnected ? "true" : "false"}
      role="status"
      aria-live="polite"
      className="gs-v3-recovery-banner flex shrink-0 flex-wrap sm:flex-nowrap items-center justify-between gap-2 px-3.5 py-2 sm:py-1.5 text-[12px]"
    >
      <div className="flex min-w-0 flex-1 items-center gap-2">
        {isReconnected ? (
          <StudioIcon name="check-circle" size="xs" tone="success" />
        ) : isSpinning ? (
          <StudioIcon name="loader" size="xs" tone="warning" spin />
        ) : (
          <StudioIcon name="alert-triangle" size="xs" tone="warning" />
        )}
        <span className="min-w-0 break-words sm:truncate">
          {staleVersionMessage
            ? staleVersionMessage
            : serverRestartState.phase !== "idle" && serverRestartState.message
              ? serverRestartState.message
              : syncError
                ? syncError
                : wsStatus === "connecting"
                  ? "连接恢复中，正在重新同步工作台数据…"
                  : "与控制面连接已断开，已保留当前内容，等待自动重连…"}
          {retryHint ? (
            <span className="ml-1 font-mono text-[11px] text-[var(--gs-text-muted)] tabular-nums">
              {retryHint}
            </span>
          ) : null}
        </span>
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        {onOpenRecoveryDialog ? (
          <Button
            variant="ghost"
            size="sm"
            testId="connection-sync-recovery-details-btn"
            onClick={onOpenRecoveryDialog}
          >
            详情
          </Button>
        ) : null}
        {!isReconnected ? (
          <button
            type="button"
            data-testid="connection-sync-retry-button"
            disabled={syncStatus === "syncing"}
            aria-busy={syncStatus === "syncing" ? true : undefined}
            onClick={onRetry}
            className="inline-flex h-[24px] shrink-0 items-center gap-1 rounded-[6px] px-1.5 text-[12px] font-medium text-[var(--brand,var(--gs-accent-text,var(--gs-accent)))] transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:underline disabled:cursor-not-allowed disabled:opacity-60"
          >
            <StudioIcon
              name={syncStatus === "syncing" ? "loader" : "retry"}
              size="xs"
              spin={syncStatus === "syncing"}
              aria-hidden
            />
            <span>立即重连</span>
          </button>
        ) : null}
      </div>
    </div>
  );
}

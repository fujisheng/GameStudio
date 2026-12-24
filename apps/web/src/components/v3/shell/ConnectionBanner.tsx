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

  return (
    <div
      data-testid="connection-sync-banner"
      role="status"
      aria-live="polite"
      className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] px-3.5 py-1.5 text-[11.5px] text-[var(--gs-text)]"
    >
      <div className="flex min-w-0 items-center gap-2">
        {isReconnected ? (
          <StudioIcon name="check-circle" size="xs" tone="success" />
        ) : isSpinning ? (
          <StudioIcon name="loader" size="xs" tone="warning" spin />
        ) : (
          <StudioIcon name="alert-triangle" size="xs" tone="warning" />
        )}
        <span className="truncate">
          {serverRestartState.phase !== "idle" && serverRestartState.message
            ? serverRestartState.message
            : syncError
              ? syncError
              : wsStatus === "connecting"
                ? "连接恢复中，正在重新同步工作台数据…"
                : "与控制面连接已断开，已保留当前内容，等待自动重连…"}
        </span>
      </div>
      {!isReconnected ? (
        <Button
          variant="secondary"
          size="sm"
          leadingIcon="retry"
          loading={syncStatus === "syncing"}
          testId="connection-sync-retry-button"
          onClick={onRetry}
        >
          立即重连
        </Button>
      ) : null}
    </div>
  );
}

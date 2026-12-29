import { classifySchedulingError, redactSensitiveText } from "@gamestudio/protocol";
import type { LatestBotTurnOutcome } from "../../lib/stores/types";
import { StatusDot } from "../ui/StatusDot";

export interface BotTurnOutcomeNoticeProps {
  turnOutcome: LatestBotTurnOutcome;
  onOpenReplay?: (turnId: string) => void;
  onOpenModelSettings?: () => void;
  onRetry?: () => void;
  className?: string;
}

/**
 * Quiet Style v4 borderless single-line turn outcome caption shown inline in chat
 * when a bot turn concludes without posting a visible message (`noop`/`no_reply`,
 * `held`, or `failed`). ZERO border, ZERO background box, ZERO left accent bar.
 */
export function BotTurnOutcomeNotice({
  turnOutcome,
  onOpenReplay,
  onOpenModelSettings,
  onRetry,
  className = "",
}: BotTurnOutcomeNoticeProps) {
  const status = (turnOutcome.status ?? "").trim().toLowerCase();
  const outcome = (turnOutcome.outcome ?? "").trim().toLowerCase();

  const isNoReply =
    status === "noop" || outcome === "no_reply" || outcome === "empty_turn";
  const isHeld = status === "held" || outcome === "held";
  const isFailed = status === "failed" || outcome === "failed";

  if (!isNoReply && !isHeld && !isFailed) {
    return null;
  }

  const rawReason = turnOutcome.errorSummary || turnOutcome.reasonSummary || turnOutcome.heldReason || "";
  const safeReason = rawReason ? redactSensitiveText(rawReason) : "";
  const isAuthError =
    isFailed &&
    Boolean(
      safeReason &&
        ["auth_failed", "credential_expired"].includes(
          classifySchedulingError({ message: safeReason }).category,
        ),
    );
  const degraded = turnOutcome.degradedFrom ?? null;

  return (
    <div
      data-testid="bot-turn-outcome-hint"
      data-turn-id={turnOutcome.turnId}
      data-turn-outcome={outcome || status}
      className={`mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] leading-[15px] text-[var(--faint-foreground,var(--gs-text-subtle))] ${className}`.trim()}
    >
      {isHeld ? <StatusDot tone="warning" size={6} /> : null}
      {isFailed ? <StatusDot tone="danger" size={6} /> : null}

      <span className="min-w-0 break-words">
        {isNoReply
          ? `本轮无需回复${turnOutcome.reasonSummary ? `（${redactSensitiveText(turnOutcome.reasonSummary)}）` : ""}`
          : isHeld
            ? `已挂起：${safeReason || "等待条件满足"}`
            : safeReason || "本轮执行失败"}
      </span>

      {degraded ? (
        <span className="shrink-0 text-[var(--warning,var(--gs-warning))]">
          · 降级自 {degraded.requestedModelId || degraded.requestedProviderId}
        </span>
      ) : null}

      {isAuthError && onOpenModelSettings ? (
        <button
          type="button"
          data-testid="bot-turn-outcome-auth-btn"
          onClick={onOpenModelSettings}
          className="border-0 bg-transparent p-0 text-[11px] font-medium text-[var(--brand,var(--gs-accent-text))] hover:underline"
        >
          去修复认证
        </button>
      ) : null}

      {isFailed && onRetry ? (
        <button
          type="button"
          data-testid="bot-turn-outcome-retry-btn"
          onClick={onRetry}
          className="border-0 bg-transparent p-0 text-[11px] font-medium text-[var(--muted-foreground,var(--gs-text-muted))] hover:underline"
        >
          重试
        </button>
      ) : null}

      {onOpenReplay ? (
        <button
          type="button"
          data-testid="bot-turn-outcome-replay-btn"
          onClick={() => onOpenReplay(turnOutcome.turnId)}
          className="border-0 bg-transparent p-0 text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))] hover:text-[var(--foreground,var(--gs-text))] hover:underline"
        >
          {isHeld ? "查看详情 ›" : "查看回放 ›"}
        </button>
      ) : null}
    </div>
  );
}

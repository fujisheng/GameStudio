import { useMemo, useState } from "react";
import type { OrgMessage } from "@gamestudio/protocol";
import type { ActiveBotTurnSnapshot } from "../../../lib/stores/types";
import { formatReplyPreviewSnippet } from "../../../lib/v3/chat-message-evolution";
import { StudioIcon } from "../../icons";
import { StatusDot } from "../../ui/StatusDot";

export interface ChatTurnQueueStripProps {
  activeTurns: ReadonlyArray<ActiveBotTurnSnapshot>;
  messages: ReadonlyArray<OrgMessage>;
  onJumpToMessage?: (messageId: string) => void;
}

/**
 * Quiet single-line queue strip rendered right above the composer ONLY when
 * >= 2 turns (running + queued) coexist on the same thread. Zero footprint otherwise.
 */
export function ChatTurnQueueStrip({
  activeTurns,
  messages,
  onJumpToMessage,
}: ChatTurnQueueStripProps) {
  const [expanded, setExpanded] = useState(false);

  const messageMap = useMemo(() => {
    const map = new Map<string, OrgMessage>();
    for (const msg of messages) {
      map.set(msg.id, msg);
    }
    return map;
  }, [messages]);

  if (activeTurns.length < 2) {
    return null;
  }

  const running = activeTurns.find((t) => t.status === "running") ?? activeTurns[0]!;
  const queued = activeTurns.filter((t) => t.turnId !== running.turnId);
  const runningSnippet = running.triggerMessageId
    ? formatReplyPreviewSnippet(messageMap.get(running.triggerMessageId)?.bodyMd ?? "", 18)
    : "";

  return (
    <div
      data-testid="chat-turn-queue-strip"
      className="gs-ring-hairline mb-1.5 rounded-[9px] bg-[var(--surface,var(--gs-surface-elevated))] px-3 py-1.5 text-[12px]"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="flex min-w-0 items-center gap-1.5 text-[var(--muted-foreground,var(--gs-text-muted))]">
          <StatusDot tone="accent" pulse size={6} />
          <span className="truncate">
            {running.status === "running"
              ? runningSnippet
                ? `正在回应「${runningSnippet}」`
                : "正在回应第 1 条"
              : "正在准备回应"}
            {` · 排队 ${queued.length} 条`}
          </span>
        </span>
        <button
          type="button"
          data-testid="chat-turn-queue-toggle"
          aria-expanded={expanded}
          onClick={() => setExpanded((v) => !v)}
          className="inline-flex shrink-0 items-center gap-1 rounded-[5px] border-0 bg-transparent px-1.5 py-0.5 text-[11px] font-medium text-[var(--muted-foreground,var(--gs-text-muted))] transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text-strong))]"
        >
          <span>{expanded ? "收起" : "查看"}</span>
          <StudioIcon
            name="chevron-down"
            size="xs"
            className={expanded ? "rotate-180 transition-transform" : "transition-transform"}
          />
        </button>
      </div>

      {expanded && queued.length > 0 ? (
        <div
          data-testid="chat-turn-queue-list"
          className="gs-hairline-t mt-1.5 space-y-1 pt-1.5"
        >
          {queued.map((turn, idx) => {
            const msg = turn.triggerMessageId ? messageMap.get(turn.triggerMessageId) : undefined;
            const snippet = msg
              ? formatReplyPreviewSnippet(msg.bodyMd || msg.subject || "排队消息", 36)
              : `排队消息 #${idx + 2}`;
            return (
              <button
                key={turn.turnId}
                type="button"
                data-testid={`chat-turn-queue-item-${turn.turnId}`}
                disabled={!turn.triggerMessageId || !onJumpToMessage}
                onClick={() => {
                  if (turn.triggerMessageId) {
                    onJumpToMessage?.(turn.triggerMessageId);
                  }
                }}
                className="flex w-full items-center justify-between gap-2 rounded-[6px] border-0 bg-transparent px-2 py-1 text-left text-[11px] text-[var(--foreground,var(--gs-text))] transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))] disabled:cursor-default disabled:hover:bg-transparent"
              >
                <span className="flex min-w-0 items-center gap-1.5">
                  <StatusDot tone="warning" size={6} />
                  <span className="truncate">{snippet}</span>
                </span>
                <span className="shrink-0 font-mono tabular-nums text-[var(--muted-foreground,var(--gs-text-muted))]">
                  #{idx + 2}
                </span>
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

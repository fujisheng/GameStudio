import { MarkdownContent } from "../../MarkdownContent";
import {
  ChatSenderHeaderLine,
  ChatStreamAvatar,
  type ChatSenderIdentity,
} from "../../chat/ChatSenderIdentity";

export interface BotLiveTurnRowProps {
  projectId: string;
  identity: ChatSenderIdentity;
  statusLabel: string;
  draftText: string;
  replyAnchor?: { messageId: string; preview: string } | null;
  onJumpToMessage?: (messageId: string) => void;
  onClickAvatar?: () => void;
}

/**
 * Single live Bot message row rendered while a turn is active.
 * - Keeps the inner `[data-chat-stream-avatar="true"]` at exact 36×36 with a sibling spinning ring
 * - Shows optional quiet reply anchor when replying across newer messages
 * - Seamlessly expands streamed Markdown in the exact same row once text deltas arrive
 */
export function BotLiveTurnRow({
  projectId,
  identity,
  statusLabel,
  draftText,
  replyAnchor = null,
  onJumpToMessage,
  onClickAvatar,
}: BotLiveTurnRowProps) {
  const hasDraft = draftText.length > 0;
  const avatarNode = (
    <span className="relative inline-flex h-[36px] w-[36px] shrink-0 items-center justify-center">
      <ChatStreamAvatar identity={identity} status={null} />
      <span
        data-testid="bot-live-turn-avatar-ring"
        data-avatar-running-spin="true"
        aria-label="运行中"
        className="gs-comm-avatar-running-ring pointer-events-none absolute -inset-[2px] rounded-full ring-[1.5px] ring-[color-mix(in_oklab,var(--brand,var(--gs-accent))_28%,transparent)]"
      >
        <svg
          aria-hidden="true"
          viewBox="0 0 40 40"
          className="gs-comm-avatar-running-arc h-full w-full"
        >
          <circle
            cx="20"
            cy="20"
            r="18.5"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeDasharray="32 84"
          />
        </svg>
      </span>
    </span>
  );

  return (
    <div
      data-testid="bot-live-turn-row"
      aria-live="polite"
      className="group flex min-w-0 items-start gap-2.5"
    >
      {onClickAvatar ? (
        <button
          type="button"
          aria-label={`查看 ${identity.displayName} 资料`}
          onClick={onClickAvatar}
          className="mt-0.5 shrink-0 rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand)]"
        >
          {avatarNode}
        </button>
      ) : (
        <div className="mt-0.5 shrink-0">{avatarNode}</div>
      )}

      <div className="min-w-0 flex-1">
        <ChatSenderHeaderLine
          displayName={identity.displayName}
          roleTitle={identity.roleTitle}
          onClickName={onClickAvatar}
        />
        {replyAnchor ? (
          <button
            type="button"
            data-testid="bot-live-turn-reply-anchor"
            onClick={() => onJumpToMessage?.(replyAnchor.messageId)}
            className="gs-comm-reply-anchor mt-0.5"
          >
            <span className="truncate">↩ 回应「{replyAnchor.preview}」</span>
          </button>
        ) : null}
        {hasDraft ? (
          <div
            data-testid="bot-streaming-draft"
            className="mt-1 min-w-0 break-words text-[14px] leading-[20px] text-[var(--foreground,var(--gs-text))]"
          >
            <MarkdownContent
              content={draftText}
              context={{ surface: "chat", projectId }}
            />
          </div>
        ) : (
          <div
            data-testid="bot-typing-indicator"
            className="mt-1 inline-flex items-center gap-1.5 text-[13px] leading-[20px] text-[var(--muted-foreground,var(--gs-text-muted))]"
          >
            <span>{statusLabel}</span>
            <span className="gs-typing-dots" aria-hidden="true">
              <span className="gs-typing-dot" />
              <span className="gs-typing-dot" />
              <span className="gs-typing-dot" />
            </span>
          </div>
        )}
      </div>
    </div>
  );
}

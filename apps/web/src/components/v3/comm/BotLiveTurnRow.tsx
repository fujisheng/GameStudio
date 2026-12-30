import { MarkdownContent } from "../../MarkdownContent";
import {
  ChatSenderHeaderLine,
  ChatStreamAvatar,
  type ChatSenderIdentity,
} from "../../chat/ChatSenderIdentity";
import { UNIFIED_BOT_BUBBLE_CLASS } from "../../chat/UnifiedMessageStream";
import { AvatarRunningAura } from "./AvatarRunningAura";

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
    <span className="relative isolate inline-flex h-[36px] w-[36px] shrink-0 items-center justify-center">
      <AvatarRunningAura size="chat" testId="bot-live-turn-avatar-ring" />
      <ChatStreamAvatar identity={identity} status={null} className="relative" />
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
            data-bubble-tail="left"
            className={`mt-1 ${UNIFIED_BOT_BUBBLE_CLASS}`}
          >
            <MarkdownContent
              content={draftText}
              context={{ surface: "chat", projectId }}
            />
          </div>
        ) : (
          <div
            data-testid="bot-typing-indicator"
            data-bubble-tail="left"
            className="mt-1 gs-unified-bot-bubble inline-flex w-fit max-w-full items-center gap-1.5 rounded-[14px] rounded-tl-[4px] px-3.5 py-2 text-[13px] leading-[20px] text-[var(--muted-foreground,var(--gs-text-muted))]"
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

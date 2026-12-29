import { StudioIcon } from "../icons";

export interface ChatScrollToBottomButtonProps {
  visible: boolean;
  onClick: () => void;
  hasNewMessages?: boolean;
  testId?: string;
  ariaLabel?: string;
  title?: string;
  className?: string;
}

/**
 * 全站统一的 Codex 风格「回到最下面」纯图标悬浮按钮（禁止在按钮内部显示文字）。
 */
export function ChatScrollToBottomButton({
  visible,
  onClick,
  hasNewMessages = false,
  testId,
  ariaLabel = "回到底部",
  title,
  className = "",
}: ChatScrollToBottomButtonProps) {
  if (!visible) {
    return null;
  }

  const resolvedAriaLabel =
    hasNewMessages && ariaLabel === "回到底部"
      ? "有新消息，回到底部"
      : ariaLabel;
  const resolvedTitle = title
    ? hasNewMessages && title === "回到底部"
      ? "有新消息，回到底部"
      : title
    : resolvedAriaLabel;

  return (
    <button
      type="button"
      data-testid={testId}
      data-chat-scroll-bottom="true"
      aria-label={resolvedAriaLabel}
      title={resolvedTitle}
      onClick={onClick}
      className={`gs-ring-hairline-menu gs-chat-scroll-bottom-btn absolute bottom-3 left-1/2 -translate-x-1/2 z-10 inline-flex h-8 w-8 items-center justify-center rounded-full border-0 bg-[var(--surface-raised,var(--gs-surface-elevated))] text-[var(--muted-foreground,var(--gs-text-muted))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text))] transition ${className}`.trim()}
    >
      <StudioIcon name="arrow-down" size="xs" />
      {hasNewMessages ? (
        <span
          aria-hidden="true"
          data-chat-scroll-new-dot="true"
          className="pointer-events-none absolute -top-0.5 -right-0.5 h-[6px] w-[6px] rounded-full bg-[var(--brand,var(--gs-accent))]"
        />
      ) : null}
    </button>
  );
}

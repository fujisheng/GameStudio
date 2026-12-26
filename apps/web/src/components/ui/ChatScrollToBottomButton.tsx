import { StudioIcon } from "../icons";

export interface ChatScrollToBottomButtonProps {
  visible: boolean;
  onClick: () => void;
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
  testId,
  ariaLabel = "回到底部",
  title,
  className = "",
}: ChatScrollToBottomButtonProps) {
  if (!visible) {
    return null;
  }

  const resolvedTitle = title ?? ariaLabel;

  return (
    <button
      type="button"
      data-testid={testId}
      data-chat-scroll-bottom="true"
      aria-label={ariaLabel}
      title={resolvedTitle}
      onClick={onClick}
      className={`gs-floating gs-chat-scroll-bottom-btn absolute bottom-3 left-1/2 -translate-x-1/2 z-10 inline-flex h-8 w-8 items-center justify-center rounded-full border-0 bg-[var(--surface-raised,var(--gs-surface-elevated))] text-[var(--muted-foreground,var(--gs-text-muted))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text))] transition ${className}`.trim()}
    >
      <StudioIcon name="arrow-down" size="xs" />
    </button>
  );
}

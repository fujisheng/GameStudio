import { useRef, type MouseEventHandler, type ReactNode, type RefObject, type UIEventHandler } from "react";
import "../../styles/v3/comm.css";
import { useSwipeDismissKeyboard } from "../../lib/v3/use-swipe-dismiss-keyboard";
import { ChatScrollToBottomButton } from "../ui/ChatScrollToBottomButton";
import { useIsCompactViewport } from "../ui/Sheet";
import type { ChatSurfaceVariant } from "./UnifiedChatComposer";

export const UNIFIED_MESSAGE_COLUMN_CLASS = "mx-auto w-full max-w-[760px]";

export const UNIFIED_USER_BUBBLE_CLASS =
  "gs-unified-user-bubble gs-user-bubble gs-selectable px-3.5 py-2 text-[14px] leading-[20px] whitespace-pre-wrap break-words [overflow-wrap:anywhere]";

export interface UnifiedMessageStreamProps {
  variant: ChatSurfaceVariant;
  children: ReactNode;
  scrollRef?: RefObject<HTMLDivElement | null>;
  innerRef?: RefObject<HTMLDivElement | null>;
  onScroll?: UIEventHandler<HTMLDivElement>;
  onClickBackground?: MouseEventHandler<HTMLDivElement>;
  showScrollToBottom?: boolean;
  onScrollToBottom?: () => void;
  scrollToBottomTestId?: string;
  aboveContent?: ReactNode;
  overlays?: ReactNode;
  testId?: string;
  columnClassName?: string;
}

/**
 * 全站唯一消息流容器：canvas 统一 max-w-[760px] 中柱与 --page-canvas 纸感底色。
 */
export function UnifiedMessageStream({
  variant,
  children,
  scrollRef,
  innerRef,
  onScroll,
  onClickBackground,
  showScrollToBottom = false,
  onScrollToBottom,
  scrollToBottomTestId,
  aboveContent,
  overlays,
  testId,
  columnClassName = "space-y-5",
}: UnifiedMessageStreamProps) {
  const isCanvas = variant === "canvas";
  const isCompact = useIsCompactViewport();
  const internalScrollRef = useRef<HTMLDivElement | null>(null);
  const resolvedScrollRef = scrollRef ?? internalScrollRef;
  useSwipeDismissKeyboard(resolvedScrollRef, {
    enabled: isCompact,
  });

  return (
    <div className="gs-message-stream-host relative flex min-h-0 flex-1 flex-col overflow-hidden">
      <div
        ref={resolvedScrollRef}
        data-testid={testId}
        onScroll={onScroll}
        onClick={onClickBackground}
        className={`gs-scroll-feather min-h-0 min-w-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-contain gs-scroll-pane bg-[var(--page-canvas,var(--gs-bg))] ${
          isCanvas ? "px-3 pt-4 pb-6 sm:px-6 sm:py-5" : "px-3 py-3"
        }`}
      >
        <div
          ref={innerRef}
          className={
            isCanvas
              ? `${UNIFIED_MESSAGE_COLUMN_CLASS} ${columnClassName}`
              : `w-full ${columnClassName}`
          }
        >
          {aboveContent}
          {children}
        </div>
      </div>

      {overlays}

      {onScrollToBottom ? (
        <ChatScrollToBottomButton
          visible={showScrollToBottom}
          testId={scrollToBottomTestId}
          ariaLabel="回到底部"
          title="回到底部"
          onClick={onScrollToBottom}
        />
      ) : null}
    </div>
  );
}

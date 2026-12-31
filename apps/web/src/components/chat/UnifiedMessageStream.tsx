import { useRef, type MouseEventHandler, type ReactNode, type RefObject, type UIEventHandler } from "react";
import "../../styles/v3/comm.css";
import { useScrollFeather } from "../../lib/use-scroll-feather";
import { useSwipeDismissKeyboard } from "../../lib/v3/use-swipe-dismiss-keyboard";
import { ChatScrollToBottomButton } from "../ui/ChatScrollToBottomButton";
import { useIsCompactViewport } from "../ui/Sheet";
import type { ChatSurfaceVariant } from "./UnifiedChatComposer";

export const UNIFIED_MESSAGE_COLUMN_CLASS = "mx-auto w-full max-w-[760px]";

export const UNIFIED_USER_BUBBLE_CLASS =
  "gs-unified-user-bubble gs-user-bubble gs-selectable rounded-[14px] rounded-tr-[4px] px-3.5 py-2 text-[14px] leading-[20px] whitespace-pre-wrap break-words [overflow-wrap:anywhere]";

export const UNIFIED_BOT_BUBBLE_CLASS =
  "gs-unified-bot-bubble gs-selectable w-fit max-w-full min-w-0 rounded-[14px] rounded-tl-[4px] px-3.5 py-2 text-[14px] leading-[20px] break-words [overflow-wrap:anywhere]";

export interface UnifiedMessageStreamProps {
  variant: ChatSurfaceVariant;
  children: ReactNode;
  scrollRef?: RefObject<HTMLDivElement | null>;
  innerRef?: RefObject<HTMLDivElement | null>;
  onScroll?: UIEventHandler<HTMLDivElement>;
  onClickBackground?: MouseEventHandler<HTMLDivElement>;
  showScrollToBottom?: boolean;
  hasNewMessages?: boolean;
  onScrollToBottom?: () => void;
  scrollToBottomTestId?: string;
  scrollToBottomAriaLabel?: string;
  scrollToBottomTitle?: string;
  aboveContent?: ReactNode;
  overlays?: ReactNode;
  testId?: string;
  columnClassName?: string;
  hostClassName?: string;
  scrollClassName?: string;
  featherDeps?: ReadonlyArray<unknown>;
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
  hasNewMessages = false,
  onScrollToBottom,
  scrollToBottomTestId,
  scrollToBottomAriaLabel = "回到底部",
  scrollToBottomTitle,
  aboveContent,
  overlays,
  testId,
  columnClassName = "space-y-5",
  hostClassName = "min-h-0 flex-1",
  scrollClassName = "min-h-0 flex-1",
  featherDeps = [],
}: UnifiedMessageStreamProps) {
  const isCanvas = variant === "canvas";
  const isCompact = useIsCompactViewport();
  const internalScrollRef = useRef<HTMLDivElement | null>(null);
  const internalInnerRef = useRef<HTMLDivElement | null>(null);
  const resolvedScrollRef = scrollRef ?? internalScrollRef;
  const resolvedInnerRef = innerRef ?? internalInnerRef;
  const { scrollRef: featherScrollRef } = useScrollFeather(
    resolvedScrollRef,
    featherDeps,
  );
  useSwipeDismissKeyboard(resolvedScrollRef, {
    enabled: isCompact,
  });

  return (
    <div
      className={`gs-message-stream-host relative flex flex-col overflow-hidden ${hostClassName}`.trim()}
    >
      <div
        ref={featherScrollRef}
        data-testid={testId}
        onScroll={onScroll}
        onClick={onClickBackground}
        className={`gs-scroll-feather min-w-0 overflow-y-auto overflow-x-hidden overscroll-contain gs-scroll-pane bg-[var(--page-canvas,var(--gs-bg))] ${scrollClassName} ${
          isCanvas ? "px-3 pt-5 pb-6 sm:px-6 sm:pt-6 sm:pb-6" : "px-3 py-3"
        }`.trim()}
      >
        <div
          ref={resolvedInnerRef}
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
          hasNewMessages={hasNewMessages}
          testId={scrollToBottomTestId}
          ariaLabel={scrollToBottomAriaLabel}
          title={scrollToBottomTitle}
          onClick={onScrollToBottom}
        />
      ) : null}
    </div>
  );
}

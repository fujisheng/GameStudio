/**
 * 全站多类对话界面的统一视觉表面与尺寸类名原语（基于 `--gs-*` 令牌与既有语义类）。
 * 统一服务于项目总控对话、全局总控对话、子 Worker 会话及任务会话。
 */

export const CHAT_CANVAS_MAX_WIDTH_CLASS = "mx-auto w-full max-w-[760px]";

export const CHAT_CANVAS_SCROLL_CLASS =
  "gs-scroll-feather flex-1 min-w-0 min-h-0 overflow-y-auto overflow-x-hidden overscroll-contain gs-scroll-pane bg-[var(--page-canvas,var(--gs-bg))] px-3.5 sm:px-8 py-4 sm:py-6";

export const CHAT_USER_BUBBLE_CANVAS_CLASS =
  "gs-unified-user-bubble gs-user-bubble gs-selectable gs-chat-prose max-w-[86%] sm:max-w-[78%] min-w-0 rounded-[14px] rounded-tr-[4px] px-3.5 py-2 whitespace-pre-wrap break-words [overflow-wrap:anywhere]";

export const CHAT_BOT_BUBBLE_CANVAS_CLASS =
  "gs-unified-bot-bubble gs-selectable gs-chat-prose w-fit max-w-full min-w-0 rounded-[14px] rounded-tl-[4px] px-3.5 py-2 break-words [overflow-wrap:anywhere]";

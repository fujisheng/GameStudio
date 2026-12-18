/**
 * 全站多类对话界面的统一视觉表面与尺寸类名原语（基于 `--gs-*` 令牌与既有语义类）。
 * 统一服务于项目总控对话、全局总控对话、子 Worker 会话及任务会话。
 */

export const CHAT_CANVAS_MAX_WIDTH_CLASS = "mx-auto w-full max-w-[760px]";

export const CHAT_CANVAS_SCROLL_CLASS =
  "gs-scroll-feather flex-1 min-w-0 min-h-0 overflow-y-auto overflow-x-hidden overscroll-contain gs-scroll-pane bg-[var(--gs-bg)] px-3.5 sm:px-8 py-4 sm:py-6";

export const CHAT_USER_BUBBLE_CANVAS_CLASS =
  "gs-user-bubble gs-selectable gs-chat-prose max-w-[86%] sm:max-w-[78%] min-w-0 rounded-[18px] rounded-br-[5px] px-4 py-2.5 whitespace-pre-wrap break-words [overflow-wrap:anywhere]";

export const CHAT_USER_BUBBLE_COMPACT_CLASS =
  "gs-user-bubble gs-selectable gs-chat-prose-compact max-w-[88%] min-w-0 rounded-[16px] rounded-br-[4px] px-3.5 py-2 whitespace-pre-wrap break-words [overflow-wrap:anywhere]";

export const CHAT_ASSISTANT_AVATAR_CLASS =
  "mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[var(--gs-surface-subtle)] text-[var(--gs-text-secondary)]";

export const CHAT_LOAD_OLDER_PILL_CLASS =
  "gs-surface-subtle inline-flex items-center gap-1.5 rounded-full border border-[var(--gs-border)] px-3.5 py-1.5 text-[11px] font-medium text-[var(--gs-text-secondary)] hover:border-[var(--gs-border-strong)] hover:text-[var(--gs-text)] disabled:opacity-50 transition";

export const CHAT_COMPOSER_ICON_BTN_CLASS =
  "gs-icon-btn inline-flex h-8 w-8 sm:h-7 sm:w-7 shrink-0 items-center justify-center rounded-lg gs-text-muted hover:text-[var(--gs-text)] hover:bg-[var(--gs-surface-hover)] disabled:opacity-40 transition";

export const CHAT_COMPOSER_SEND_BTN_CANVAS_CLASS =
  "gs-btn-primary inline-flex h-8 sm:h-7 shrink-0 items-center gap-1.5 rounded-xl px-3.5 sm:px-3 text-[12.5px] sm:text-xs font-semibold disabled:opacity-40 disabled:cursor-not-allowed transition";

export const CHAT_COMPOSER_SEND_BTN_DRAWER_CLASS =
  "gs-btn-primary inline-flex h-7 shrink-0 items-center gap-1.5 rounded-xl px-3 text-xs font-semibold disabled:opacity-40 disabled:cursor-not-allowed transition";

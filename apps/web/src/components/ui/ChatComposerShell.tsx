import type { DragEventHandler, ReactNode } from "react";
import { CHAT_CANVAS_MAX_WIDTH_CLASS } from "../../lib/chat-surface";

export interface ChatComposerShellProps {
  variant: "canvas" | "drawer";
  wrapperTestId?: string;
  shellTestId?: string;
  wrapperClassName?: string;
  shellClassName?: string;
  composerMode?: "auto" | "explore";
  composerModePulse?: "auto" | "explore" | null;
  aboveShell?: ReactNode;
  relativeInner?: boolean;
  onDragOver?: DragEventHandler<HTMLDivElement>;
  onDragLeave?: DragEventHandler<HTMLDivElement>;
  onDrop?: DragEventHandler<HTMLDivElement>;
  children: ReactNode;
}

/**
 * 全站统一的悬浮圆角对话输入卡片外壳：
 * - canvas：主对话画布统一 max-w-[760px] + rounded-[20px] + 移动端安全区底部留白
 * - drawer：停靠抽屉与次级会话统一全宽紧凑 rounded-[16px]
 */
export function ChatComposerShell({
  variant,
  wrapperTestId,
  shellTestId,
  wrapperClassName = "",
  shellClassName = "",
  composerMode,
  composerModePulse = null,
  aboveShell,
  relativeInner = false,
  onDragOver,
  onDragLeave,
  onDrop,
  children,
}: ChatComposerShellProps) {
  const isCanvas = variant === "canvas";

  const resolvedWrapperClass = isCanvas
    ? `shrink-0 bg-[var(--gs-bg)] px-3 sm:px-8 pb-[max(0.75rem,env(safe-area-inset-bottom,0px))] sm:pb-5 pt-1.5 sm:pt-2 ${wrapperClassName}`
    : `shrink-0 bg-[var(--gs-bg)] px-2.5 pb-2.5 pt-1.5 ${wrapperClassName}`;

  const resolvedShellClass = isCanvas
    ? `gs-composer gs-mobile-composer-shell ${CHAT_CANVAS_MAX_WIDTH_CLASS} rounded-[20px] border px-3.5 sm:px-4 pt-2.5 sm:pt-3 pb-2.5 transition ${shellClassName}`
    : `gs-composer w-full rounded-[16px] border px-3 pt-2 pb-2 transition ${shellClassName}`;

  const shellNode = (
    <div
      data-testid={shellTestId}
      data-chat-composer-shell="true"
      data-chat-composer-variant={variant}
      data-composer-mode={composerMode}
      data-composer-mode-pulse={composerModePulse ?? undefined}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
      className={resolvedShellClass.trim()}
    >
      {children}
    </div>
  );

  if (isCanvas && (aboveShell || relativeInner)) {
    return (
      <div data-testid={wrapperTestId} className={resolvedWrapperClass.trim()}>
        <div
          className={`${CHAT_CANVAS_MAX_WIDTH_CLASS} ${relativeInner ? "relative" : ""}`.trim()}
        >
          {aboveShell}
          {shellNode}
        </div>
      </div>
    );
  }

  return (
    <div data-testid={wrapperTestId} className={resolvedWrapperClass.trim()}>
      {aboveShell}
      {shellNode}
    </div>
  );
}

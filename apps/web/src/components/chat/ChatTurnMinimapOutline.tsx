import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FocusEvent,
  type KeyboardEvent,
} from "react";
import {
  CHAT_OUTLINE_MAX_TICKS,
  resolveNearestTickId,
  sampleOutlineTicks,
  type ChatOutlineTurnItem,
} from "../../lib/chat-outline";
import { formatTimeShort } from "../../lib/format";
import { StudioIcon } from "../icons";
import { IconActionButton } from "../ui/IconActionButton";
import { Sheet } from "../ui/Sheet";

const OPEN_DELAY_MS = 100;
const CLOSE_DELAY_MS = 180;
const SEARCH_THRESHOLD = 10;

export interface ChatTurnMinimapOutlineProps {
  items: ReadonlyArray<ChatOutlineTurnItem>;
  activeId: string | null;
  highlightedId?: string | null;
  jumpingId?: string | null;
  enabled?: boolean;
  onSelectTurn: (turnId: string) => void;
  mobileOpen?: boolean;
  onMobileOpenChange?: (open: boolean) => void;
  hideDefaultMobileTrigger?: boolean;
  testId?: string;
}

interface OutlineDirectoryRowProps {
  item: ChatOutlineTurnItem;
  isActive: boolean;
  isHovered: boolean;
  isHighlighted: boolean;
  isJumping: boolean;
  disabled: boolean;
  onSelect: (id: string) => void;
}

const OutlineDirectoryRow = memo(function OutlineDirectoryRow({
  item,
  isActive,
  isHovered,
  isHighlighted,
  isJumping,
  disabled,
  onSelect,
}: OutlineDirectoryRowProps) {
  const shortTime =
    item.createdAt > 0
      ? formatTimeShort(item.createdAt).replace(/:\d{2}$/, "")
      : "";

  return (
    <button
      type="button"
      data-testid={`chat-outline-item-${item.id}`}
      data-active={isActive ? "true" : "false"}
      data-highlighted={isHighlighted ? "true" : "false"}
      data-in-window={item.loaded ? "true" : "false"}
      disabled={disabled}
      onClick={() => onSelect(item.id)}
      className={`gs-chat-outline-row flex w-full min-w-0 items-start gap-2 rounded-[6px] border-0 px-2.5 py-2 text-left transition-colors ${
        isActive
          ? "bg-[var(--surface-selected,var(--gs-surface-hover))] font-semibold text-[var(--foreground,var(--gs-text-strong))]"
          : isHovered
            ? "bg-[var(--surface-hover,var(--gs-surface-hover))] text-[var(--foreground,var(--gs-text))]"
            : "bg-transparent text-[var(--muted-foreground,var(--gs-text-muted))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text))]"
      }`}
    >
      <span className="mt-[5px] flex h-[6px] w-[6px] shrink-0 items-center justify-center">
        {isJumping ? (
          <StudioIcon name="loader" size="xs" tone="primary" spin />
        ) : (
          <span
            aria-hidden="true"
            className={`h-[6px] w-[6px] rounded-full ${
              isActive
                ? "bg-[var(--brand,var(--gs-accent))]"
                : !item.loaded
                  ? "bg-[var(--faint-foreground,var(--gs-text-muted))] opacity-35"
                  : item.role === "assistant"
                    ? "bg-[var(--faint-foreground,var(--gs-text-muted))] opacity-45"
                    : item.role === "milestone"
                      ? "bg-[var(--warning,var(--gs-warning))] opacity-80"
                      : "bg-[var(--muted-foreground,var(--gs-text-muted))] opacity-70"
            }`}
          />
        )}
      </span>
      <div className="min-w-0 flex-1 space-y-0.5">
        <div className="flex items-center justify-between gap-2 text-[11px] leading-[15px] text-[var(--muted-foreground,var(--gs-text-muted))]">
          <span className="flex min-w-0 items-center gap-1.5">
            <span className="font-mono font-medium tabular-nums">
              #{item.turnIndex}
            </span>
            {item.authorLabel ? (
              <span className="truncate">{item.authorLabel}</span>
            ) : null}
          </span>
          <span className="shrink-0 font-mono tabular-nums">
            {!item.loaded ? (shortTime ? `历史 · ${shortTime}` : "历史") : shortTime}
          </span>
        </div>
        <div className="line-clamp-2 text-[12px] leading-[17px] break-words [overflow-wrap:anywhere] text-[var(--foreground,var(--gs-text))]">
          {item.preview}
        </div>
      </div>
    </button>
  );
});

/**
 * 现代 AI Agent 右缘刻度条会话大纲（零布局抖动浮层）：
 * - 桌面端（>=640px）挂载于消息流外层 relative 容器右侧，宽 16px 透明轨，悬停/聚焦左弹 268px 目录卡；
 * - 严格时间正序（#1 -> #N），<=48 条等比例采样刻度，>=10 轮出现搜索过滤；
 * - 移动端（<640px）隐藏右缘轨，改为顶栏或角落单枚图标唤起底部 Sheet（max-h-[55dvh]）。
 */
export function ChatTurnMinimapOutline({
  items,
  activeId,
  highlightedId = null,
  jumpingId = null,
  enabled = true,
  onSelectTurn,
  mobileOpen,
  onMobileOpenChange,
  hideDefaultMobileTrigger = false,
  testId = "chat-turn-minimap-outline",
}: ChatTurnMinimapOutlineProps) {
  const [popoverOpen, setPopoverOpen] = useState(false);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [internalMobileOpen, setInternalMobileOpen] = useState(false);

  const railRef = useRef<HTMLElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const openTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const isMobileControlled = typeof mobileOpen === "boolean";
  const effectiveMobileOpen = isMobileControlled ? mobileOpen : internalMobileOpen;

  const setMobileSheetOpen = useCallback(
    (next: boolean) => {
      if (!isMobileControlled) {
        setInternalMobileOpen(next);
      }
      onMobileOpenChange?.(next);
    },
    [isMobileControlled, onMobileOpenChange],
  );

  const clearTimers = useCallback(() => {
    if (openTimerRef.current !== null) {
      clearTimeout(openTimerRef.current);
      openTimerRef.current = null;
    }
    if (closeTimerRef.current !== null) {
      clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }, []);

  useEffect(() => clearTimers, [clearTimers]);

  const scheduleOpen = useCallback(() => {
    if (closeTimerRef.current !== null) {
      clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
    if (popoverOpen) return;
    if (openTimerRef.current !== null) return;
    openTimerRef.current = setTimeout(() => {
      openTimerRef.current = null;
      setPopoverOpen(true);
    }, OPEN_DELAY_MS);
  }, [popoverOpen]);

  const scheduleClose = useCallback(() => {
    if (openTimerRef.current !== null) {
      clearTimeout(openTimerRef.current);
      openTimerRef.current = null;
    }
    if (closeTimerRef.current !== null) {
      clearTimeout(closeTimerRef.current);
    }
    closeTimerRef.current = setTimeout(() => {
      closeTimerRef.current = null;
      setPopoverOpen(false);
      setHoveredId(null);
    }, CLOSE_DELAY_MS);
  }, []);

  const closeImmediately = useCallback(() => {
    clearTimers();
    setPopoverOpen(false);
    setHoveredId(null);
  }, [clearTimers]);

  const sampledTicks = useMemo(
    () => sampleOutlineTicks(items, CHAT_OUTLINE_MAX_TICKS),
    [items],
  );

  const effectiveActiveId = highlightedId ?? activeId;
  const activeTickId = useMemo(
    () => resolveNearestTickId(items, sampledTicks, effectiveActiveId),
    [items, sampledTicks, effectiveActiveId],
  );

  const filteredItems = useMemo(() => {
    const trimmed = query.trim().toLowerCase();
    if (!trimmed) return items;
    return items.filter(
      (item) =>
        item.preview.toLowerCase().includes(trimmed) ||
        String(item.turnIndex).includes(trimmed) ||
        (item.authorLabel?.toLowerCase().includes(trimmed) ?? false),
    );
  }, [items, query]);

  useEffect(() => {
    if (!popoverOpen || !effectiveActiveId) return;
    const container = listRef.current;
    if (!container) return;
    const activeEl = container.querySelector<HTMLElement>(
      `[data-active="true"]`,
    );
    activeEl?.scrollIntoView?.({ block: "nearest" });
  }, [popoverOpen, effectiveActiveId]);

  const handleSelect = useCallback(
    (id: string) => {
      onSelectTurn(id);
      closeImmediately();
      setMobileSheetOpen(false);
    },
    [closeImmediately, onSelectTurn, setMobileSheetOpen],
  );

  const handleBlurCapture = (event: FocusEvent<HTMLElement>) => {
    const nextTarget = event.relatedTarget as Node | null;
    if (
      nextTarget &&
      (railRef.current?.contains(nextTarget) ||
        popoverRef.current?.contains(nextTarget))
    ) {
      return;
    }
    closeImmediately();
  };

  const handlePopoverKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      closeImmediately();
      return;
    }
    const target = event.target as HTMLElement | null;
    if (target?.tagName === "INPUT") {
      return;
    }
    const listEl = listRef.current;
    if (!listEl) return;
    const rowButtons = Array.from(
      listEl.querySelectorAll<HTMLButtonElement>(
        'button[data-testid^="chat-outline-item-"]:not(:disabled)',
      ),
    );
    if (rowButtons.length === 0) return;

    const currentIdx = rowButtons.indexOf(
      document.activeElement as HTMLButtonElement,
    );
    if (event.key === "ArrowDown") {
      event.preventDefault();
      const next = currentIdx < 0 ? 0 : (currentIdx + 1) % rowButtons.length;
      rowButtons[next]?.focus();
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      const prev =
        currentIdx < 0
          ? rowButtons.length - 1
          : (currentIdx - 1 + rowButtons.length) % rowButtons.length;
      rowButtons[prev]?.focus();
    } else if (event.key === "Home") {
      event.preventDefault();
      rowButtons[0]?.focus();
    } else if (event.key === "End") {
      event.preventDefault();
      rowButtons[rowButtons.length - 1]?.focus();
    }
  };

  if (!enabled || items.length < 2) {
    return null;
  }

  const renderDirectoryList = () => (
    <>
      {items.length >= SEARCH_THRESHOLD ? (
        <div className="shrink-0 px-2.5 pt-2 pb-1">
          <div className="relative flex items-center">
            <StudioIcon
              name="search"
              size="xs"
              tone="muted"
              className="pointer-events-none absolute left-2"
            />
            <input
              type="text"
              data-testid="chat-outline-filter"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="筛选轮次…"
              className="gs-ring-hairline h-[28px] w-full rounded-[6px] border-0 bg-[var(--muted-fill,var(--gs-surface-subtle))] pl-6 pr-6 text-[11px] text-[var(--foreground,var(--gs-text))] outline-none placeholder:text-[var(--muted-foreground,var(--gs-text-muted))]"
            />
            {query ? (
              <button
                type="button"
                aria-label="清空大纲筛选"
                onClick={() => setQuery("")}
                className="absolute right-1.5 rounded border-0 bg-transparent p-0.5 text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
              >
                <StudioIcon name="close" size="xs" />
              </button>
            ) : null}
          </div>
        </div>
      ) : null}

      <div
        ref={listRef}
        data-testid="chat-outline-list"
        className="min-h-0 flex-1 space-y-0.5 overflow-y-auto overflow-x-hidden px-2 py-2 gs-scroll-pane"
      >
        {filteredItems.length === 0 ? (
          <div className="px-2 py-4 text-center text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
            没有匹配的轮次
          </div>
        ) : (
          filteredItems.map((item) => {
            const isHighlighted = highlightedId === item.id;
            const isActive = isHighlighted || activeId === item.id;
            const isHovered = !isActive && hoveredId === item.id;
            return (
              <OutlineDirectoryRow
                key={item.id}
                item={item}
                isActive={isActive}
                isHovered={isHovered}
                isHighlighted={isHighlighted}
                isJumping={jumpingId === item.id}
                disabled={Boolean(jumpingId)}
                onSelect={handleSelect}
              />
            );
          })
        )}
      </div>
    </>
  );

  return (
    <>
      {/* 桌面端右缘透明刻度轨（position: absolute; 宽 16px; 0px 布局抖动） */}
      <nav
        ref={railRef}
        data-testid={testId}
        role="navigation"
        aria-label="会话大纲"
        onMouseEnter={scheduleOpen}
        onMouseLeave={scheduleClose}
        onFocusCapture={() => {
          clearTimers();
          setPopoverOpen(true);
        }}
        onBlurCapture={handleBlurCapture}
        className="gs-chat-minimap-rail hidden sm:flex flex-col items-end justify-center gap-[5px] border-0 bg-transparent py-1"
      >
        {sampledTicks.map((item) => {
          const isTickActive =
            activeTickId === item.id || hoveredId === item.id;
          const barClass = isTickActive
            ? "w-[16px] h-[3px] bg-[var(--foreground,var(--gs-text-strong))] opacity-100"
            : !item.loaded
              ? "w-[6px] h-[2px] bg-[var(--faint-foreground,var(--gs-text-muted))] opacity-[0.22] group-hover/tick:opacity-60"
              : item.role === "assistant"
                ? "w-[6px] h-[2px] bg-[var(--faint-foreground,var(--gs-text-muted))] opacity-25 group-hover/tick:opacity-70"
                : "w-[10px] h-[2px] bg-[var(--faint-foreground,var(--gs-text-muted))] opacity-45 group-hover/tick:opacity-85";

          return (
            <button
              key={item.id}
              type="button"
              data-testid={`chat-outline-tick-${item.id}`}
              data-active={isTickActive ? "true" : "false"}
              aria-label={`跳转到第 ${item.turnIndex} 轮：${item.preview}`}
              onMouseEnter={() => setHoveredId(item.id)}
              onFocus={() => setHoveredId(item.id)}
              onClick={() => handleSelect(item.id)}
              className="group/tick flex h-[8px] w-full shrink-0 items-center justify-end border-0 bg-transparent p-0 outline-none focus-visible:ring-1 focus-visible:ring-[var(--brand,var(--gs-ring))]"
            >
              <span
                aria-hidden="true"
                className={`gs-chat-minimap-tick rounded-full ${barClass}`}
              />
            </button>
          );
        })}
      </nav>

      {/* 左侧浮动轮次目录卡（严格时间正序 #1 -> #N） */}
      {popoverOpen ? (
        <div
          ref={popoverRef}
          data-testid="chat-outline-panel"
          role="region"
          aria-label="会话大纲目录"
          onMouseEnter={scheduleOpen}
          onMouseLeave={scheduleClose}
          onFocusCapture={() => {
            clearTimers();
            setPopoverOpen(true);
          }}
          onBlurCapture={handleBlurCapture}
          onKeyDown={handlePopoverKeyDown}
          className="gs-chat-minimap-popover gs-ring-hairline-menu hidden sm:flex flex-col overflow-hidden rounded-[12px] bg-[var(--surface-raised,var(--gs-surface-elevated))] shadow-[var(--menu-shadow,var(--gs-shadow-floating))]"
        >
          <div className="gs-hairline-b flex shrink-0 items-center justify-between gap-2 px-3 py-2">
            <div className="flex min-w-0 items-center gap-1.5">
              <StudioIcon name="chat-outline" size="sm" tone="secondary" />
              <span className="truncate text-[12px] font-semibold text-[var(--foreground,var(--gs-text-strong))]">
                会话大纲
              </span>
              <span className="font-mono text-[11px] tabular-nums text-[var(--muted-foreground,var(--gs-text-muted))]">
                {items.length}
              </span>
            </div>
            <IconActionButton
              icon="close"
              size="sm"
              label="关闭会话大纲"
              tooltip={false}
              onClick={closeImmediately}
            />
          </div>
          {renderDirectoryList()}
        </div>
      ) : null}

      {/* 移动端紧凑触发器（仅在未托管到顶栏时显示） */}
      {!hideDefaultMobileTrigger ? (
        <button
          type="button"
          data-testid="chat-outline-mobile-trigger"
          aria-label="会话大纲"
          title="会话大纲"
          onClick={() => setMobileSheetOpen(true)}
          className="gs-floating gs-ring-hairline-menu absolute bottom-3 right-3 z-20 inline-flex h-8 w-8 items-center justify-center rounded-full border-0 bg-[var(--surface-raised,var(--gs-surface-elevated))] text-[var(--muted-foreground,var(--gs-text-muted))] shadow-[var(--menu-shadow,var(--gs-shadow-floating))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text))] transition sm:hidden"
        >
          <StudioIcon name="chat-outline" size="xs" />
        </button>
      ) : null}

      {/* 移动端底部 Sheet 目录 */}
      <Sheet
        open={effectiveMobileOpen}
        onClose={() => setMobileSheetOpen(false)}
        title="会话大纲"
        testId="chat-outline-mobile-panel"
        className="max-h-[55dvh]"
        bodyClassName="flex flex-col p-0"
      >
        {renderDirectoryList()}
      </Sheet>
    </>
  );
}

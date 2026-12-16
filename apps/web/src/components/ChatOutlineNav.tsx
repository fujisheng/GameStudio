import { useMemo, useState } from "react";
import { StudioIcon } from "./icons";
import { StudioHelpTip } from "./ui/StudioHelpTip";
import { UI_HELP_COPY } from "../lib/ui-help-copy";
import type { DispatchOutlineItem } from "../lib/api";
import { formatTimeShort } from "../lib/format";

export interface ChatOutlineNavProps {
  items: DispatchOutlineItem[];
  loadedMessageIds: Set<string>;
  activeMessageId: string | null;
  highlightedMessageId: string | null;
  jumpingMessageId: string | null;
  variant: "desktop" | "desktop-rail" | "mobile";
  onSelectItem: (messageId: string) => void;
  onCollapse: () => void;
  onExpand?: () => void;
}

export function ChatOutlineNav({
  items,
  loadedMessageIds,
  activeMessageId,
  highlightedMessageId,
  jumpingMessageId,
  variant,
  onSelectItem,
  onCollapse,
  onExpand,
}: ChatOutlineNavProps) {
  const [query, setQuery] = useState("");

  const orderedItems = useMemo(() => [...items].reverse(), [items]);

  const filteredItems = useMemo(() => {
    const trimmed = query.trim().toLowerCase();
    if (!trimmed) {
      return orderedItems;
    }
    return orderedItems.filter(
      (item) =>
        item.preview.toLowerCase().includes(trimmed) ||
        String(item.turnIndex).includes(trimmed),
    );
  }, [orderedItems, query]);

  if (items.length === 0) {
    return null;
  }

  if (variant === "desktop-rail") {
    const railItems = items.slice(-24);
    return (
      <aside
        data-testid="chat-outline-rail"
        aria-label="会话大纲快捷条"
        className="w-8 shrink-0 flex flex-col items-center border-l border-[var(--gs-border)] bg-[var(--gs-bg)] py-2.5 gap-1.5 min-h-0 overflow-hidden"
      >
        <button
          type="button"
          data-testid="chat-outline-rail-expand"
          onClick={onExpand}
          aria-label="展开会话大纲"
          title={`展开会话大纲（${items.length} 条发送记录）`}
          className="gs-btn-ghost flex h-6 w-6 items-center justify-center rounded-md border border-transparent hover:border-[var(--gs-border)] transition"
        >
          <StudioIcon name="chevron-left" size="sm" />
        </button>

        <div className="w-4 border-t border-[var(--gs-border)] my-0.5" />

        <div className="flex-1 min-h-0 w-full flex flex-col items-center gap-1 overflow-y-auto py-1">
          {railItems.map((item) => {
            const isActive =
              highlightedMessageId === item.id || activeMessageId === item.id;
            const isLoaded = loadedMessageIds.has(item.id);
            return (
              <button
                key={item.id}
                type="button"
                aria-label={`跳转到第 ${item.turnIndex} 次发送`}
                title={`#${item.turnIndex} ${item.preview}`}
                onClick={() => onSelectItem(item.id)}
                className="group flex h-4 w-5 items-center justify-center rounded transition hover:bg-[var(--gs-surface-hover)]"
              >
                <span
                  className={`rounded-full transition-all ${
                    isActive
                      ? "h-2 w-2 bg-[var(--gs-accent)]"
                      : isLoaded
                        ? "h-1.5 w-1.5 bg-[var(--gs-text-secondary)] opacity-60 group-hover:opacity-100"
                        : "h-1.5 w-1.5 border border-[var(--gs-text-muted)] opacity-45 group-hover:opacity-90"
                  }`}
                />
              </button>
            );
          })}
        </div>
      </aside>
    );
  }

  const isMobile = variant === "mobile";

  return (
    <aside
      data-testid={isMobile ? "chat-outline-mobile-panel" : "chat-outline-panel"}
      aria-label="会话大纲"
      className={
        isMobile
          ? "shrink-0 max-h-[38dvh] flex flex-col border-t border-[var(--gs-border)] bg-[var(--gs-surface)] min-h-0 overflow-hidden"
          : "w-[216px] xl:w-[228px] shrink-0 flex flex-col border-l border-[var(--gs-border)] bg-[var(--gs-bg)] min-h-0 overflow-hidden"
      }
    >
      <div className="flex items-center justify-between gap-2 border-b border-[var(--gs-border)] px-3 py-2 shrink-0">
        <div className="flex items-center gap-1.5 min-w-0">
          <StudioIcon name="chat-outline" size="sm" weight="duotone" tone="secondary" />
          <span className="text-xs font-semibold text-[var(--gs-text-strong)] truncate">
            会话大纲
          </span>
          <span className="rounded-full bg-[var(--gs-surface-subtle)] px-1.5 py-0.5 text-[10px] font-medium gs-text-muted tabular-nums">
            {items.length}
          </span>
          <StudioHelpTip
            title={UI_HELP_COPY.chatOutline.title}
            content={UI_HELP_COPY.chatOutline.body}
          />
        </div>

        <button
          type="button"
          data-testid="chat-outline-close-button"
          onClick={onCollapse}
          aria-label="收起会话大纲"
          title="收起会话大纲"
          className="gs-btn-ghost flex h-6 w-6 items-center justify-center rounded-md border border-transparent hover:border-[var(--gs-border)] transition shrink-0"
        >
          {isMobile ? (
            <StudioIcon name="close" size="sm" />
          ) : (
            <StudioIcon name="chevron-right" size="sm" />
          )}
        </button>
      </div>

      {items.length >= 8 && (
        <div className="px-2.5 pt-2 pb-1 shrink-0">
          <div className="relative flex items-center">
            <StudioIcon name="search" size="xs" tone="muted" className="pointer-events-none absolute left-2" />
            <input
              type="text"
              data-testid="chat-outline-filter"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="筛选我的发送…"
              className="gs-input w-full rounded-lg border py-1 pl-6 pr-6 text-[11px]"
            />
            {query && (
              <button
                type="button"
                aria-label="清空大纲筛选"
                onClick={() => setQuery("")}
                className="absolute right-1.5 rounded p-0.5 gs-text-muted hover:text-[var(--gs-text)]"
              >
                <StudioIcon name="close" size="xs" />
              </button>
            )}
          </div>
        </div>
      )}

      <div
        data-testid="chat-outline-list"
        className="flex-1 min-h-0 min-w-0 overflow-y-auto overflow-x-hidden overscroll-contain gs-scroll-pane px-2 py-2 space-y-1"
      >
        {filteredItems.length === 0 ? (
          <div className="px-2 py-4 text-center text-[11px] gs-text-muted">
            没有匹配的发送记录
          </div>
        ) : (
          filteredItems.map((item) => {
            const isHighlighted = highlightedMessageId === item.id;
            const isActive = isHighlighted || activeMessageId === item.id;
            const isLoaded = loadedMessageIds.has(item.id);
            const isJumping = jumpingMessageId === item.id;

            return (
              <button
                key={item.id}
                type="button"
                data-testid={`chat-outline-item-${item.id}`}
                data-active={isActive ? "true" : "false"}
                data-highlighted={isHighlighted ? "true" : "false"}
                data-in-window={isLoaded ? "true" : "false"}
                disabled={Boolean(jumpingMessageId)}
                onClick={() => onSelectItem(item.id)}
                className={`group flex w-full min-w-0 overflow-hidden items-start gap-2 rounded-lg border px-2 py-1.5 text-left transition ${
                  isActive
                    ? "border-[var(--gs-border-strong)] bg-[var(--gs-accent-soft)] text-[var(--gs-text)]"
                    : "border-transparent hover:bg-[var(--gs-surface-hover)] text-[var(--gs-text-secondary)]"
                }`}
              >
                <span className="mt-1.5 flex h-2 w-2 shrink-0 items-center justify-center">
                  {isJumping ? (
                    <StudioIcon name="loader" size="xs" tone="primary" spin />
                  ) : (
                    <span
                      className={`rounded-full transition ${
                        isActive
                          ? "h-2 w-2 bg-[var(--gs-accent)]"
                          : isLoaded
                            ? "h-1.5 w-1.5 bg-[var(--gs-text-muted)] group-hover:bg-[var(--gs-text)]"
                            : "h-1.5 w-1.5 border border-[var(--gs-text-muted)] opacity-60"
                      }`}
                    />
                  )}
                </span>

                <div className="min-w-0 flex-1 space-y-0.5">
                  <div className="flex items-center justify-between gap-1 text-[10px] gs-text-muted">
                    <span className="font-mono font-medium text-[var(--gs-text-secondary)] tabular-nums">
                      #{item.turnIndex}
                    </span>
                    <div className="flex items-center gap-1 shrink-0">
                      {!isLoaded && (
                        <span className="rounded bg-[var(--gs-surface-subtle)] px-1 py-0 text-[9px] gs-text-muted">
                          历史
                        </span>
                      )}
                      <span className="tabular-nums">
                        {formatTimeShort(item.createdAt)}
                      </span>
                    </div>
                  </div>
                  <div className="line-clamp-2 text-[11.5px] leading-snug break-words [overflow-wrap:anywhere] text-[var(--gs-text)]">
                    {item.preview}
                  </div>
                </div>
              </button>
            );
          })
        )}
      </div>
    </aside>
  );
}

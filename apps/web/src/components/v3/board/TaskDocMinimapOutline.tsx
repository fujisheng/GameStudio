import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FocusEvent,
  type KeyboardEvent,
  type RefObject,
} from "react";
import { StudioIcon } from "../../icons";
import { IconActionButton } from "../../ui/IconActionButton";

const MAX_TICKS = 40;
const MIN_HEADINGS = 3;
const OPEN_DELAY_MS = 100;
const CLOSE_DELAY_MS = 180;
const SPY_OFFSET_PX = 80;
const EXCLUDED_SELECTOR =
  '[hidden], [aria-hidden="true"], [data-testid="work-detail-annotations-aside"]';

export interface TaskDocMinimapOutlineProps {
  scrollContainerRef: RefObject<HTMLElement | null>;
  contentContainerRef: RefObject<HTMLElement | null>;
  contentKey: string;
  enabled?: boolean;
  testId?: string;
}

interface DocHeadingItem {
  id: string;
  index: number;
  level: 2 | 3;
  text: string;
  count?: string;
  el: HTMLElement;
}

function extractHeadingParts(el: HTMLElement): { text: string; count?: string } {
  const parts: string[] = [];
  let count: string | undefined;
  const children = Array.from(el.childNodes);
  for (let i = 0; i < children.length; i += 1) {
    const node = children[i]!;
    if (node.nodeType === 1) {
      const elem = node as HTMLElement;
      if (elem.getAttribute("aria-hidden") === "true" || elem.tagName === "SVG") continue;
      const chunk = (elem.textContent ?? "").replace(/\s+/g, " ").trim();
      if (!chunk) continue;
      const isTrailing = i === children.length - 1;
      if (isTrailing && parts.length > 0 && /^\d+$/.test(chunk)) {
        count = chunk;
        continue;
      }
      parts.push(chunk);
    } else if (node.nodeType === 3) {
      const chunk = (node.textContent ?? "").replace(/\s+/g, " ").trim();
      if (chunk) parts.push(chunk);
    }
  }
  const text = parts.join(" ").replace(/\s+/g, " ").trim();
  if (!text) {
    return { text: (el.textContent ?? "").replace(/\s+/g, " ").trim() };
  }
  return { text, count };
}

function sampleHeadingTicks(
  items: ReadonlyArray<DocHeadingItem>,
  maxTicks: number,
): DocHeadingItem[] {
  if (items.length <= maxTicks) return items.slice();
  if (maxTicks <= 1) return [items[0]!];
  const result: DocHeadingItem[] = [];
  const step = (items.length - 1) / (maxTicks - 1);
  const seen = new Set<number>();
  for (let i = 0; i < maxTicks; i += 1) {
    const idx = Math.round(i * step);
    if (!seen.has(idx) && items[idx]) {
      seen.add(idx);
      result.push(items[idx]!);
    }
  }
  return result;
}

function resolveNearestHeadingTickId(
  items: ReadonlyArray<DocHeadingItem>,
  sampled: ReadonlyArray<DocHeadingItem>,
  activeId: string | null,
): string | null {
  if (sampled.length === 0) return null;
  if (!activeId) return sampled[0]!.id;
  if (sampled.some((t) => t.id === activeId)) return activeId;
  const activeIdx = items.findIndex((it) => it.id === activeId);
  if (activeIdx < 0) return sampled[0]!.id;
  let best = sampled[0]!;
  let bestDist = Number.POSITIVE_INFINITY;
  for (const tick of sampled) {
    const tickIdx = items.findIndex((it) => it.id === tick.id);
    const dist = Math.abs(tickIdx - activeIdx);
    if (dist < bestDist) {
      bestDist = dist;
      best = tick;
    }
  }
  return best.id;
}

interface DocOutlineRowProps {
  item: DocHeadingItem;
  isActive: boolean;
  isHovered: boolean;
  onSelect: (item: DocHeadingItem) => void;
}

const DocOutlineRow = memo(function DocOutlineRow({
  item,
  isActive,
  isHovered,
  onSelect,
}: DocOutlineRowProps) {
  const indentClass = item.level === 3 ? "pl-6 pr-2.5 py-1" : "px-2.5 py-1.5";
  const textClass =
    item.level === 3
      ? "text-[11px] leading-[16px]"
      : "text-[12px] leading-[17px]";

  return (
    <button
      type="button"
      data-testid={`task-doc-outline-item-${item.id}`}
      data-active={isActive ? "true" : "false"}
      data-level={String(item.level)}
      onClick={() => onSelect(item)}
      className={`flex w-full min-w-0 items-center gap-2 rounded-[6px] border-0 text-left transition-colors ${indentClass} ${textClass} ${
        isActive
          ? "bg-[var(--surface-selected,var(--gs-surface-hover))] font-semibold text-[var(--foreground,var(--gs-text-strong))]"
          : isHovered
            ? "bg-[var(--surface-hover,var(--gs-surface-hover))] text-[var(--foreground,var(--gs-text))]"
            : "bg-transparent text-[var(--muted-foreground,var(--gs-text-muted))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text))]"
      }`}
    >
      <span
        aria-hidden="true"
        className={`h-[5px] w-[5px] shrink-0 rounded-full ${
          isActive
            ? "bg-[var(--brand,var(--gs-accent))]"
            : item.level === 2
              ? "bg-[var(--muted-foreground,var(--gs-text-muted))] opacity-65"
              : "bg-[var(--faint-foreground,var(--gs-text-muted))] opacity-45"
        }`}
      />
      <span className="min-w-0 flex-1 truncate">{item.text}</span>
      {item.count ? (
        <span className="shrink-0 font-mono text-[11px] font-normal tabular-nums text-[var(--faint-foreground,var(--gs-text-subtle))]">
          {item.count}
        </span>
      ) : null}
    </button>
  );
});

/**
 * Right-edge 16px tick minimap outline for WorkItemDetailCanvas document panes.
 * - Scans h2/h3 headings inside `contentContainerRef` (auto-hides when < 3 headings).
 * - Zero layout shift (position: absolute), zero blur filters, keyboard navigable.
 */
export function TaskDocMinimapOutline({
  scrollContainerRef,
  contentContainerRef,
  contentKey,
  enabled = true,
  testId = "task-doc-minimap-outline",
}: TaskDocMinimapOutlineProps) {
  const [headings, setHeadings] = useState<DocHeadingItem[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [popoverOpen, setPopoverOpen] = useState(false);

  const railRef = useRef<HTMLElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const openTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const headingsRef = useRef<DocHeadingItem[]>([]);

  headingsRef.current = headings;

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

  const syncActiveHeading = useCallback(() => {
    const list = headingsRef.current;
    if (list.length === 0) {
      setActiveId(null);
      return;
    }
    const scrollEl = scrollContainerRef.current;
    if (!scrollEl) {
      setActiveId(list[0]!.id);
      return;
    }
    const containerTop = scrollEl.getBoundingClientRect().top;
    let current = list[0]!;
    for (const item of list) {
      const top = item.el.getBoundingClientRect().top - containerTop;
      if (top <= SPY_OFFSET_PX) {
        current = item;
      } else {
        break;
      }
    }
    setActiveId(current.id);
  }, [scrollContainerRef]);

  // Scan headings on contentKey/enabled change and observe dynamic subtree updates
  useEffect(() => {
    if (!enabled) {
      setHeadings([]);
      setActiveId(null);
      return;
    }

    let rafId: number | null = null;
    let mutationTimer: ReturnType<typeof setTimeout> | null = null;

    const scan = () => {
      const root = contentContainerRef.current;
      if (!root) {
        setHeadings((prev) => (prev.length === 0 ? prev : []));
        return;
      }
      const rawNodes = Array.from(root.querySelectorAll<HTMLElement>("h2, h3"));
      const next: DocHeadingItem[] = [];
      let idx = 0;
      for (const el of rawNodes) {
        if (el.closest(EXCLUDED_SELECTOR)) continue;
        const { text, count } = extractHeadingParts(el);
        if (!text) continue;
        const level = el.tagName === "H3" ? 3 : 2;
        const id = el.id?.trim() ? el.id.trim() : `h-${idx}`;
        next.push({ id, index: idx, level, text, count, el });
        idx += 1;
      }
      setHeadings((prev) => {
        if (
          prev.length === next.length &&
          prev.every(
            (p, i) =>
              p.id === next[i]!.id &&
              p.text === next[i]!.text &&
              p.count === next[i]!.count &&
              p.level === next[i]!.level &&
              p.el === next[i]!.el,
          )
        ) {
          return prev;
        }
        return next;
      });
      headingsRef.current = next;
      if (next.length > 0) {
        const scrollEl = scrollContainerRef.current;
        if (!scrollEl) {
          setActiveId((prev) =>
            prev && next.some((it) => it.id === prev) ? prev : next[0]!.id,
          );
        } else {
          const containerTop = scrollEl.getBoundingClientRect().top;
          let current = next[0]!;
          for (const item of next) {
            if (item.el.getBoundingClientRect().top - containerTop <= SPY_OFFSET_PX) {
              current = item;
            } else {
              break;
            }
          }
          setActiveId(current.id);
        }
      } else {
        setActiveId(null);
      }
    };

    const scheduleScan = () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => {
        rafId = null;
        scan();
      });
    };

    scheduleScan();

    const target = contentContainerRef.current;
    const observer =
      target && typeof MutationObserver !== "undefined"
        ? new MutationObserver(() => {
            if (mutationTimer !== null) clearTimeout(mutationTimer);
            mutationTimer = setTimeout(() => {
              mutationTimer = null;
              scheduleScan();
            }, 80);
          })
        : null;
    if (observer && target) {
      observer.observe(target, { childList: true, subtree: true });
    }

    return () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
      if (mutationTimer !== null) clearTimeout(mutationTimer);
      observer?.disconnect();
    };
  }, [contentContainerRef, contentKey, enabled, scrollContainerRef]);

  // Passive scroll spy
  useEffect(() => {
    if (!enabled || headings.length < MIN_HEADINGS) return;
    const scrollEl = scrollContainerRef.current;
    if (!scrollEl) return;
    let ticking = false;
    const onScroll = () => {
      if (ticking) return;
      ticking = true;
      requestAnimationFrame(() => {
        ticking = false;
        syncActiveHeading();
      });
    };
    scrollEl.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      scrollEl.removeEventListener("scroll", onScroll);
    };
  }, [enabled, headings.length, scrollContainerRef, syncActiveHeading]);

  // Keep active row visible when directory opens
  useEffect(() => {
    if (!popoverOpen || !activeId) return;
    const container = listRef.current;
    if (!container) return;
    const activeEl = container.querySelector<HTMLElement>('[data-active="true"]');
    activeEl?.scrollIntoView?.({ block: "nearest" });
  }, [popoverOpen, activeId]);

  const sampledTicks = useMemo(
    () => sampleHeadingTicks(headings, MAX_TICKS),
    [headings],
  );

  const activeTickId = useMemo(
    () => resolveNearestHeadingTickId(headings, sampledTicks, activeId),
    [headings, sampledTicks, activeId],
  );

  const handleSelect = useCallback(
    (item: DocHeadingItem) => {
      setActiveId(item.id);
      item.el.scrollIntoView?.({ behavior: "smooth", block: "start" });
      closeImmediately();
    },
    [closeImmediately],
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
    const listEl = listRef.current;
    if (!listEl) return;
    const buttons = Array.from(
      listEl.querySelectorAll<HTMLButtonElement>(
        'button[data-testid^="task-doc-outline-item-"]',
      ),
    );
    if (buttons.length === 0) return;
    const currentIdx = buttons.indexOf(
      document.activeElement as HTMLButtonElement,
    );
    if (event.key === "ArrowDown") {
      event.preventDefault();
      const next = currentIdx < 0 ? 0 : (currentIdx + 1) % buttons.length;
      buttons[next]?.focus();
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      const prev =
        currentIdx < 0
          ? buttons.length - 1
          : (currentIdx - 1 + buttons.length) % buttons.length;
      buttons[prev]?.focus();
    } else if (event.key === "Home") {
      event.preventDefault();
      buttons[0]?.focus();
    } else if (event.key === "End") {
      event.preventDefault();
      buttons[buttons.length - 1]?.focus();
    }
  };

  if (!enabled || headings.length < MIN_HEADINGS) {
    return null;
  }

  return (
    <>
      <nav
        ref={railRef}
        data-testid={testId}
        role="navigation"
        aria-label="文档大纲"
        onMouseEnter={scheduleOpen}
        onMouseLeave={scheduleClose}
        onFocusCapture={() => {
          clearTimers();
          setPopoverOpen(true);
        }}
        onBlurCapture={handleBlurCapture}
        className="gs-task-doc-minimap-rail hidden sm:flex flex-col items-end justify-center gap-[5px] border-0 bg-transparent py-1"
      >
        {sampledTicks.map((item) => {
          const isTickActive =
            activeTickId === item.id || hoveredId === item.id;
          const barClass = isTickActive
            ? "w-[16px] h-[3px] bg-[var(--foreground,var(--gs-text-strong))] opacity-100"
            : item.level === 2
              ? "w-[12px] h-[2px] bg-[var(--faint-foreground,var(--gs-text-muted))] opacity-55 group-hover/tick:opacity-90"
              : "w-[7px] h-[2px] bg-[var(--faint-foreground,var(--gs-text-muted))] opacity-35 group-hover/tick:opacity-80";

          return (
            <button
              key={item.id}
              type="button"
              data-testid={`task-doc-outline-tick-${item.id}`}
              data-active={isTickActive ? "true" : "false"}
              aria-label={`跳转到章节：${item.text}`}
              onMouseEnter={() => setHoveredId(item.id)}
              onFocus={() => setHoveredId(item.id)}
              onClick={() => handleSelect(item)}
              className="group/tick flex h-[8px] w-full shrink-0 items-center justify-end border-0 bg-transparent p-0 outline-none focus-visible:ring-1 focus-visible:ring-[var(--brand,var(--gs-ring))]"
            >
              <span
                aria-hidden="true"
                className={`gs-task-doc-minimap-tick rounded-full ${barClass}`}
              />
            </button>
          );
        })}
      </nav>

      {popoverOpen ? (
        <div
          ref={popoverRef}
          data-testid="task-doc-minimap-panel"
          role="region"
          aria-label="文档目录"
          onMouseEnter={scheduleOpen}
          onMouseLeave={scheduleClose}
          onFocusCapture={() => {
            clearTimers();
            setPopoverOpen(true);
          }}
          onBlurCapture={handleBlurCapture}
          onKeyDown={handlePopoverKeyDown}
          className="gs-task-doc-minimap-popover gs-ring-hairline-menu hidden sm:flex flex-col overflow-hidden rounded-[12px] bg-[var(--surface-raised,var(--gs-surface-elevated))] shadow-[var(--menu-shadow,var(--gs-shadow-floating))]"
        >
          <div className="gs-hairline-b flex shrink-0 items-center justify-between gap-2 px-3 py-2">
            <div className="flex min-w-0 items-center gap-1.5">
              <StudioIcon name="chat-outline" size="sm" tone="secondary" />
              <span className="truncate text-[12px] font-semibold text-[var(--foreground,var(--gs-text-strong))]">
                文档目录
              </span>
              <span className="font-mono text-[11px] tabular-nums text-[var(--muted-foreground,var(--gs-text-muted))]">
                {headings.length}
              </span>
            </div>
            <IconActionButton
              icon="close"
              size="sm"
              label="关闭文档目录"
              tooltip={false}
              onClick={closeImmediately}
            />
          </div>

          <div
            ref={listRef}
            data-testid="task-doc-minimap-list"
            className="gs-scroll-pane min-h-0 flex-1 space-y-0.5 overflow-y-auto overflow-x-hidden px-2 py-2"
          >
            {headings.map((item) => {
              const isActive = activeId === item.id;
              const isHovered = !isActive && hoveredId === item.id;
              return (
                <DocOutlineRow
                  key={item.id}
                  item={item}
                  isActive={isActive}
                  isHovered={isHovered}
                  onSelect={handleSelect}
                />
              );
            })}
          </div>
        </div>
      ) : null}
    </>
  );
}

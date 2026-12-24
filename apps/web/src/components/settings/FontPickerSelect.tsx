import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
} from "react";
import { createPortal } from "react-dom";
import {
  buildGroupedFontOptions,
  type CatalogFontEntry,
} from "../../lib/font-catalog";
import {
  computeSelectPopoverPosition,
  shouldAutoFocusSearchInput,
  type SelectPopoverPosition,
} from "../../lib/select-controls";
import {
  buildFontFamilyStack,
  type FontDomain,
} from "../../lib/typography";
import { StudioIcon } from "../icons";
import { useIsCompactViewport } from "../ui/Sheet";

const INITIAL_GROUP_RENDER_LIMIT = 60;
const SEARCH_GROUP_RENDER_LIMIT = 120;

export interface FontPickerSelectProps {
  value: string;
  onChange: (familyName: string) => void;
  domain: FontDomain;
  systemFonts: ReadonlyArray<CatalogFontEntry>;
  loadingSystemFonts?: boolean;
  defaultFontFamily: string;
  testId: string;
  ariaLabel: string;
  className?: string;
}

interface VisibleGroup {
  id: string;
  label: string;
  totalCount: number;
  visibleOptions: CatalogFontEntry[];
  hasMore: boolean;
}

export function FontPickerSelect({
  value,
  onChange,
  domain,
  systemFonts,
  loadingSystemFonts = false,
  defaultFontFamily,
  testId,
  ariaLabel,
  className = "",
}: FontPickerSelectProps) {
  const listboxId = useId();
  const isCompact = useIsCompactViewport();
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const listboxRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const [open, setOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [highlightedIndex, setHighlightedIndex] = useState(-1);
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({});
  const [popoverPos, setPopoverPos] = useState<SelectPopoverPosition | null>(null);

  const allGroups = useMemo(
    () => buildGroupedFontOptions(domain, systemFonts, value),
    [domain, systemFonts, value],
  );

  const visibleGroups = useMemo<VisibleGroup[]>(() => {
    const q = searchQuery.trim().toLowerCase();
    const result: VisibleGroup[] = [];

    for (const group of allGroups) {
      const matched = q
        ? group.options.filter((opt) => {
            const hay = [
              opt.family,
              group.label,
              opt.monospace ? "mono 等宽" : "",
              opt.category,
            ]
              .join(" ")
              .toLowerCase();
            return hay.includes(q);
          })
        : group.options;

      if (matched.length === 0) continue;

      const isExpanded = Boolean(expandedGroups[group.id]);
      const limit = q
        ? SEARCH_GROUP_RENDER_LIMIT
        : isExpanded
          ? matched.length
          : INITIAL_GROUP_RENDER_LIMIT;

      let visibleOptions = matched.slice(0, limit);
      // Always keep the currently selected font visible even if past the cap
      if (
        !q &&
        matched.length > limit &&
        !visibleOptions.some((opt) => opt.family === value)
      ) {
        const selectedEntry = matched.find((opt) => opt.family === value);
        if (selectedEntry) {
          visibleOptions = [...visibleOptions, selectedEntry];
        }
      }

      result.push({
        id: group.id,
        label: group.label,
        totalCount: matched.length,
        visibleOptions,
        hasMore: visibleOptions.length < matched.length,
      });
    }

    return result;
  }, [allGroups, expandedGroups, searchQuery, value]);

  const flatOptions = useMemo(
    () => visibleGroups.flatMap((g) => g.visibleOptions),
    [visibleGroups],
  );

  const indexByFamily = useMemo(() => {
    const map = new Map<string, number>();
    flatOptions.forEach((opt, idx) => map.set(opt.family, idx));
    return map;
  }, [flatOptions]);

  const closeMenu = useCallback((restoreFocus = false) => {
    setOpen(false);
    setSearchQuery("");
    setHighlightedIndex(-1);
    setExpandedGroups({});
    if (restoreFocus) {
      triggerRef.current?.focus();
    }
  }, []);

  const openMenu = useCallback(
    (direction?: "first" | "last") => {
      setSearchQuery("");
      setExpandedGroups({});
      const ordered = buildGroupedFontOptions(domain, systemFonts, value).flatMap(
        (g) => g.options,
      );
      let nextIdx = ordered.findIndex((item) => item.family === value);
      if (direction === "first") nextIdx = 0;
      else if (direction === "last") nextIdx = Math.max(0, ordered.length - 1);
      else if (nextIdx < 0) nextIdx = 0;
      setHighlightedIndex(nextIdx < INITIAL_GROUP_RENDER_LIMIT ? nextIdx : 0);
      setOpen(true);
    },
    [domain, systemFonts, value],
  );

  const handleSelectFont = useCallback(
    (familyName: string) => {
      if (familyName !== value) {
        onChange(familyName);
      }
      closeMenu(true);
    },
    [closeMenu, onChange, value],
  );

  useEffect(() => {
    if (!open || !shouldAutoFocusSearchInput()) return;
    const raf = window.requestAnimationFrame(() => {
      searchInputRef.current?.focus?.({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(raf);
  }, [open]);

  useEffect(() => {
    if (!open || !searchQuery.trim()) return;
    setHighlightedIndex(flatOptions.length > 0 ? 0 : -1);
  }, [open, searchQuery, flatOptions.length]);

  const updatePosition = useCallback(() => {
    const triggerEl = triggerRef.current;
    if (!triggerEl || typeof window === "undefined") return;
    const rect = triggerEl.getBoundingClientRect();
    const pos = computeSelectPopoverPosition({
      triggerRect: {
        left: rect.left,
        right: rect.right,
        top: rect.top,
        bottom: rect.bottom,
        width: rect.width,
        height: rect.height,
      },
      viewportWidth: window.innerWidth || 1280,
      viewportHeight: window.innerHeight || 800,
      optionCount: flatOptions.length + 1,
      groupCount: visibleGroups.length,
      minWidth: Math.max(240, Math.round(rect.width)),
      preferredMinWidth: 310,
      maxMenuHeight: 360,
    });
    setPopoverPos(pos);
  }, [flatOptions.length, visibleGroups.length]);

  useLayoutEffect(() => {
    if (!open || isCompact) return;
    updatePosition();
    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", updatePosition, true);
    return () => {
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition, true);
    };
  }, [isCompact, open, updatePosition]);

  useEffect(() => {
    if (!open || highlightedIndex < 0) return;
    optionRefs.current[highlightedIndex]?.scrollIntoView?.({ block: "nearest" });
  }, [open, highlightedIndex]);

  useEffect(() => {
    if (!open) return;

    const handleMouseDown = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (triggerRef.current?.contains(target)) return;
      if (listboxRef.current?.contains(target)) return;
      closeMenu(false);
    };

    const handleWindowKeyDown = (event: globalThis.KeyboardEvent) => {
      const target = event.target;
      const isSearchFocused = Boolean(
        searchInputRef.current &&
          (document.activeElement === searchInputRef.current ||
            (target instanceof Node && searchInputRef.current.contains(target))),
      );
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        closeMenu(true);
        return;
      }
      if (event.key === "Tab") {
        closeMenu(false);
        return;
      }
      if (event.key === "ArrowDown") {
        event.preventDefault();
        event.stopPropagation();
        if (flatOptions.length === 0) return;
        setHighlightedIndex((prev) =>
          prev < 0 ? 0 : (prev + 1) % flatOptions.length,
        );
        return;
      }
      if (event.key === "ArrowUp") {
        event.preventDefault();
        event.stopPropagation();
        if (flatOptions.length === 0) return;
        setHighlightedIndex((prev) =>
          prev < 0
            ? flatOptions.length - 1
            : (prev - 1 + flatOptions.length) % flatOptions.length,
        );
        return;
      }
      if (event.key === "Home" && !isSearchFocused) {
        event.preventDefault();
        event.stopPropagation();
        if (flatOptions.length > 0) setHighlightedIndex(0);
        return;
      }
      if (event.key === "End" && !isSearchFocused) {
        event.preventDefault();
        event.stopPropagation();
        if (flatOptions.length > 0) setHighlightedIndex(flatOptions.length - 1);
        return;
      }
      if (event.key === "Enter" || (event.key === " " && !isSearchFocused)) {
        event.preventDefault();
        event.stopPropagation();
        const opt = flatOptions[highlightedIndex];
        if (opt) {
          handleSelectFont(opt.family);
        } else {
          closeMenu(true);
        }
      }
    };

    window.addEventListener("mousedown", handleMouseDown, true);
    window.addEventListener("keydown", handleWindowKeyDown, true);
    return () => {
      window.removeEventListener("mousedown", handleMouseDown, true);
      window.removeEventListener("keydown", handleWindowKeyDown, true);
    };
  }, [closeMenu, flatOptions, handleSelectFont, highlightedIndex, open]);

  const handleTriggerKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (open) return;
    if (event.key === "ArrowDown" || event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      event.stopPropagation();
      openMenu();
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      event.stopPropagation();
      openMenu("last");
    } else if (event.key === "Home") {
      event.preventDefault();
      event.stopPropagation();
      openMenu("first");
    } else if (event.key === "End") {
      event.preventDefault();
      event.stopPropagation();
      openMenu("last");
    }
  };

  const handleListboxScroll = () => {
    const el = listboxRef.current;
    if (!el || searchQuery.trim()) return;
    if (el.scrollTop + el.clientHeight < el.scrollHeight - 80) return;
    const unexpanded = visibleGroups.find((g) => g.hasMore);
    if (unexpanded) {
      setExpandedGroups((prev) => ({ ...prev, [unexpanded.id]: true }));
    }
  };

  const menuStyle: CSSProperties = popoverPos
    ? {
        position: "fixed",
        left: popoverPos.left,
        top: popoverPos.top,
        bottom: popoverPos.bottom,
        width: popoverPos.width,
        maxHeight: popoverPos.maxHeight,
      }
    : {
        position: "fixed",
        left: 0,
        top: 0,
        minWidth: 280,
        maxHeight: 360,
      };

  const activeDescendantId =
    open && highlightedIndex >= 0
      ? `${listboxId}-opt-${highlightedIndex}`
      : undefined;

  const listboxContent = (
    <>
            <div className="gs-select-search">
              <StudioIcon
                name="search"
                size="xs"
                tone="muted"
                className="shrink-0"
              />
              <input
                ref={searchInputRef}
                type="text"
                data-testid={`${testId}-search`}
                aria-label={`搜索${ariaLabel}`}
                placeholder="搜索字体名称（如 PingFang、Inter、JetBrains）…"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="gs-select-search-input"
              />
              {searchQuery && (
                <button
                  type="button"
                  aria-label="清空搜索"
                  onClick={() => {
                    setSearchQuery("");
                    searchInputRef.current?.focus();
                  }}
                  className="gs-icon-btn rounded p-0.5 gs-text-muted hover:text-[var(--gs-text)] shrink-0"
                >
                  <StudioIcon name="close" size="xs" />
                </button>
              )}
            </div>

            <div className={isCompact ? "min-h-0 flex-1 overflow-y-auto overscroll-contain gs-scroll-pane px-1 pb-2" : undefined}>
            {loadingSystemFonts && systemFonts.length === 0 && (
              <div className="px-2.5 py-1.5 text-[11px] gs-text-muted">
                正在读取系统已安装字体…
              </div>
            )}

            {flatOptions.length === 0 ? (
              <div className="px-2.5 py-4 text-center text-[11.5px] gs-text-muted">
                无匹配字体
              </div>
            ) : (
              visibleGroups.map((group) => (
                <div
                  key={group.id}
                  role="group"
                  aria-label={group.label}
                  className="mt-1 first:mt-0"
                >
                  <div className="gs-select-group-label flex items-center justify-between gap-2">
                    <span>{group.label}</span>
                    <span className="tabular-nums opacity-75">
                      {group.totalCount}
                    </span>
                  </div>
                  {group.visibleOptions.map((item) => {
                    const idx = indexByFamily.get(item.family) ?? -1;
                    const isSelected = item.family === value;
                    const isHighlighted = idx === highlightedIndex;
                    const isDefault = item.family === defaultFontFamily;
                    return (
                      <button
                        key={`${group.id}-${item.family}`}
                        ref={(el) => {
                          if (idx >= 0) optionRefs.current[idx] = el;
                        }}
                        id={idx >= 0 ? `${listboxId}-opt-${idx}` : undefined}
                        type="button"
                        role="option"
                        aria-selected={isSelected}
                        data-value={item.family}
                        data-font-source={item.source}
                        data-selected={isSelected ? "true" : "false"}
                        data-highlighted={isHighlighted ? "true" : "false"}
                        onMouseEnter={() => {
                          if (idx >= 0) setHighlightedIndex(idx);
                        }}
                        onClick={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          handleSelectFont(item.family);
                        }}
                        className={`gs-select-option gs-no-press ${isCompact ? "min-h-[44px]" : ""}`}
                      >
                        <span
                          title={item.family}
                          style={{
                            fontFamily: buildFontFamilyStack(item.family, domain),
                          }}
                          className="min-w-0 flex-1 truncate text-left text-[12.5px]"
                        >
                          {item.family}
                        </span>
                        {item.monospace && (
                          <span className="gs-select-option-badge shrink-0">
                            等宽
                          </span>
                        )}
                        {isDefault && !isSelected && (
                          <span className="gs-select-option-badge shrink-0">
                            默认
                          </span>
                        )}
                        {isSelected && (
                          <StudioIcon
                            name="check"
                            size="xs"
                            tone="primary"
                            className="shrink-0"
                          />
                        )}
                      </button>
                    );
                  })}
                  {group.hasMore && (
                    <button
                      type="button"
                      data-testid={`${testId}-expand-${group.id}`}
                      onClick={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        setExpandedGroups((prev) => ({
                          ...prev,
                          [group.id]: true,
                        }));
                      }}
                      className="gs-btn-ghost w-full rounded-md px-2.5 py-1.5 text-center text-[11px] font-medium gs-text-muted hover:text-[var(--gs-text)]"
                    >
                      展开全部 {group.totalCount} 款字体
                    </button>
                  )}
                </div>
              ))
            )}
            </div>
    </>
  );

  const listboxPortal =
    open && typeof document !== "undefined"
      ? createPortal(
          isCompact ? (
            <div
              data-testid={`${testId}-sheet-backdrop`}
              className="gs-modal-scrim fixed inset-0 z-[80] flex items-end justify-center"
              onClick={() => closeMenu(false)}
            >
              <div
                ref={listboxRef}
                id={listboxId}
                role="listbox"
                data-testid={`${testId}-listbox`}
                data-presentation="sheet"
                aria-label={ariaLabel}
                onClick={(e) => e.stopPropagation()}
                onScroll={handleListboxScroll}
                className="gs-surface-elevated flex max-h-[82dvh] w-full flex-col overflow-hidden rounded-t-2xl border-t border-[var(--gs-border)] pt-2 pb-[calc(env(safe-area-inset-bottom,0px)+8px)]"
              >
                <div aria-hidden="true" className="gs-v3-mobile-sheet-handle mb-2" />
                <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--gs-border)] px-3.5 pb-2">
                  <span className="text-[13.5px] font-semibold text-[var(--gs-text-strong)]">
                    选择{ariaLabel}
                  </span>
                  <button
                    type="button"
                    aria-label="关闭字体选择"
                    onClick={() => closeMenu(true)}
                    className="gs-icon-btn inline-flex h-8 w-8 items-center justify-center rounded-lg text-[var(--gs-text-muted)]"
                  >
                    <StudioIcon name="close" size="xs" />
                  </button>
                </div>
                {listboxContent}
              </div>
            </div>
          ) : (
            <div
              ref={listboxRef}
              id={listboxId}
              role="listbox"
              data-testid={`${testId}-listbox`}
              aria-label={ariaLabel}
              data-placement={popoverPos?.placement ?? "bottom"}
              style={menuStyle}
              onClick={(e) => e.stopPropagation()}
              onScroll={handleListboxScroll}
              className="gs-select-popover gs-glass-popover z-[70] overflow-y-auto overscroll-contain gs-scroll-pane"
            >
              {listboxContent}
            </div>
          ),
          document.body,
        )
      : null;

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        role="combobox"
        data-testid={testId}
        data-value={value}
        data-open={open ? "true" : "false"}
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listboxId : undefined}
        aria-activedescendant={activeDescendantId}
        title={value}
        onClick={(e) => {
          e.stopPropagation();
          if (open) closeMenu(false);
          else openMenu();
        }}
        onKeyDown={handleTriggerKeyDown}
        className={`gs-select-trigger gs-no-press h-8 min-w-0 max-w-full rounded-lg px-2.5 text-xs ${className}`.trim()}
      >
        <span
          style={{ fontFamily: buildFontFamilyStack(value, domain) }}
          className="min-w-0 flex-1 truncate text-left"
        >
          {value}
        </span>
        <StudioIcon
          name="chevron-down"
          size="xs"
          tone="muted"
          data-open={open ? "true" : "false"}
          className="gs-chevron-flip shrink-0 opacity-75"
        />
      </button>
      {listboxPortal}
    </>
  );
}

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
import { StudioIcon, type StudioIconName } from "../icons";
import { UserAvatar } from "../UserAvatar";
import {
  computeSelectPopoverPosition,
  filterNormalizedSelectOptions,
  findNextEnabledOptionIndex,
  findTypeaheadOptionIndex,
  normalizeSelectOptions,
  resolveSelectedOptionLabel,
  shouldAutoFocusSearchInput,
  type SelectPopoverPosition,
  type StudioSelectOption,
  type StudioSelectOptionAvatar,
  type StudioSelectOptionOrGroup,
} from "../../lib/select-controls";
import { getFlatControlSizeClass } from "../../lib/theme-tokens";

function SelectOptionAvatarBadge({
  avatar,
  label,
}: {
  avatar: StudioSelectOptionAvatar;
  label: string;
}) {
  if (avatar.isBot) {
    return (
      <span className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] text-[var(--gs-text-secondary)]">
        <StudioIcon name="bot" className="h-2.5 w-2.5" />
      </span>
    );
  }
  if (avatar.avatarId || avatar.avatarUrl) {
    return (
      <UserAvatar
        avatarId={avatar.avatarId}
        avatarUrl={avatar.avatarUrl}
        displayName={label}
        size="xs"
        className="!h-4 !w-4 shrink-0"
      />
    );
  }
  const initial = (avatar.initial || label || "?").slice(0, 1).toUpperCase();
  return (
    <span className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] text-[9px] font-medium text-[var(--gs-text)]">
      {initial}
    </span>
  );
}

export interface StudioSelectProps {
  value: string;
  onChange: (nextValue: string) => void;
  options: ReadonlyArray<StudioSelectOptionOrGroup>;
  disabled?: boolean;
  placeholder?: string;
  emptyLabel?: string;
  preserveUnknownValue?: boolean;
  size?: "sm" | "md";
  leadingIcon?: StudioIconName;
  searchable?: boolean;
  searchPlaceholder?: string;
  preferredMenuWidth?: number;
  triggerMeta?: string;
  id?: string;
  ariaLabel?: string;
  ariaLabelledBy?: string;
  testId?: string;
  className?: string;
  menuClassName?: string;
  tabularNums?: boolean;
  title?: string;
  required?: boolean;
}

export function StudioSelect({
  value,
  onChange,
  options,
  disabled = false,
  placeholder = "请选择",
  emptyLabel,
  preserveUnknownValue = true,
  size = "md",
  leadingIcon,
  searchable = false,
  searchPlaceholder = "搜索选项…",
  preferredMenuWidth = 0,
  triggerMeta,
  id,
  ariaLabel,
  ariaLabelledBy,
  testId,
  className = "",
  menuClassName = "",
  tabularNums = false,
  title,
  required = false,
}: StudioSelectProps) {
  const listboxId = useId();
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const listboxRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const typeaheadRef = useRef<{ buffer: string; timer: number | null }>({
    buffer: "",
    timer: null,
  });

  const [open, setOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [highlightedIndex, setHighlightedIndex] = useState(-1);
  const [popoverPos, setPopoverPos] = useState<SelectPopoverPosition | null>(
    null,
  );

  const normalized = useMemo(
    () =>
      normalizeSelectOptions(options, {
        currentValue: value,
        preserveUnknownValue,
        emptyLabel,
      }),
    [options, value, preserveUnknownValue, emptyLabel],
  );

  const displayed = useMemo(
    () =>
      searchable
        ? filterNormalizedSelectOptions(normalized, searchQuery)
        : normalized,
    [normalized, searchable, searchQuery],
  );

  const { topOptions, groups, flatOptions } = displayed;
  const selectedOption = normalized.flatOptions.find((opt) => opt.value === value);
  const selectedLabel = resolveSelectedOptionLabel(
    normalized.flatOptions,
    value,
    placeholder,
  );
  const isPlaceholderShown =
    value === "" && !normalized.flatOptions.some((o) => o.value === "");

  const optionIndexByValue = useMemo(() => {
    const map = new Map<string, number>();
    flatOptions.forEach((opt, idx) => map.set(opt.value, idx));
    return map;
  }, [flatOptions]);

  const closeMenu = useCallback((restoreFocus = false) => {
    setOpen(false);
    setSearchQuery("");
    setHighlightedIndex(-1);
    if (restoreFocus) {
      triggerRef.current?.focus();
    }
  }, []);

  const openMenu = useCallback(
    (initialDirection?: "first" | "last") => {
      if (disabled) return;
      setSearchQuery("");
      const selectedIdx = normalized.flatOptions.findIndex(
        (opt) => opt.value === value && !opt.disabled,
      );
      let nextIdx = selectedIdx;
      if (initialDirection) {
        nextIdx = findNextEnabledOptionIndex(
          normalized.flatOptions,
          -1,
          initialDirection,
        );
      } else if (nextIdx < 0) {
        nextIdx = findNextEnabledOptionIndex(
          normalized.flatOptions,
          -1,
          "first",
        );
      }
      setHighlightedIndex(nextIdx);
      setOpen(true);
    },
    [disabled, normalized.flatOptions, value],
  );

  useEffect(() => {
    if (!open || !searchable || !shouldAutoFocusSearchInput()) return;
    const raf = window.requestAnimationFrame(() => {
      searchInputRef.current?.focus?.({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(raf);
  }, [open, searchable]);

  useEffect(() => {
    if (!open || !searchable) return;
    if (!searchQuery.trim()) return;
    setHighlightedIndex(
      findNextEnabledOptionIndex(flatOptions, -1, "first"),
    );
  }, [open, searchable, searchQuery, flatOptions]);

  useEffect(() => {
    if (disabled && open) {
      setOpen(false);
      setSearchQuery("");
    }
  }, [disabled, open]);

  useEffect(() => {
    const typeaheadState = typeaheadRef.current;
    return () => {
      if (typeaheadState.timer !== null && typeof window !== "undefined") {
        window.clearTimeout(typeaheadState.timer);
      }
    };
  }, []);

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
      optionCount: flatOptions.length + (searchable ? 1 : 0),
      groupCount: groups.length,
      minWidth: Math.max(160, Math.round(rect.width)),
      preferredMinWidth: preferredMenuWidth,
    });
    setPopoverPos(pos);
  }, [flatOptions.length, groups.length, searchable, preferredMenuWidth]);

  useLayoutEffect(() => {
    if (!open) return;
    updatePosition();
    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", updatePosition, true);
    return () => {
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition, true);
    };
  }, [open, updatePosition]);

  useEffect(() => {
    if (!open || highlightedIndex < 0) return;
    const el = optionRefs.current[highlightedIndex];
    el?.scrollIntoView?.({ block: "nearest" });
  }, [open, highlightedIndex]);

  const handleSelectOption = useCallback(
    (opt: StudioSelectOption) => {
      if (opt.disabled) return;
      if (opt.value !== value) {
        onChange(opt.value);
      }
      closeMenu(true);
    },
    [closeMenu, onChange, value],
  );

  const handleTypeaheadChar = useCallback(
    (char: string) => {
      if (typeof window !== "undefined" && typeaheadRef.current.timer !== null) {
        window.clearTimeout(typeaheadRef.current.timer);
      }
      typeaheadRef.current.buffer += char;
      if (typeof window !== "undefined") {
        typeaheadRef.current.timer = window.setTimeout(() => {
          typeaheadRef.current.buffer = "";
          typeaheadRef.current.timer = null;
        }, 550);
      }
      const nextIdx = findTypeaheadOptionIndex(
        flatOptions,
        typeaheadRef.current.buffer,
        Math.max(0, highlightedIndex),
      );
      if (nextIdx >= 0) {
        setHighlightedIndex(nextIdx);
      }
    },
    [flatOptions, highlightedIndex],
  );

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
      const target = event.target as Node | null;
      const isSearchFocused = Boolean(
        searchInputRef.current &&
          (document.activeElement === searchInputRef.current ||
            (target && searchInputRef.current.contains(target))),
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
        setHighlightedIndex((prev) =>
          findNextEnabledOptionIndex(flatOptions, prev, "next"),
        );
        return;
      }
      if (event.key === "ArrowUp") {
        event.preventDefault();
        event.stopPropagation();
        setHighlightedIndex((prev) =>
          findNextEnabledOptionIndex(flatOptions, prev, "prev"),
        );
        return;
      }
      if (event.key === "Home" && !isSearchFocused) {
        event.preventDefault();
        event.stopPropagation();
        setHighlightedIndex(
          findNextEnabledOptionIndex(flatOptions, -1, "first"),
        );
        return;
      }
      if (event.key === "End" && !isSearchFocused) {
        event.preventDefault();
        event.stopPropagation();
        setHighlightedIndex(
          findNextEnabledOptionIndex(flatOptions, -1, "last"),
        );
        return;
      }
      if (event.key === "Enter" || (event.key === " " && !isSearchFocused)) {
        event.preventDefault();
        event.stopPropagation();
        const opt = flatOptions[highlightedIndex];
        if (opt && !opt.disabled) {
          handleSelectOption(opt);
        } else if (!isSearchFocused) {
          closeMenu(true);
        }
        return;
      }
      if (
        !isSearchFocused &&
        event.key.length === 1 &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey
      ) {
        handleTypeaheadChar(event.key);
      }
    };

    window.addEventListener("mousedown", handleMouseDown, true);
    window.addEventListener("keydown", handleWindowKeyDown, true);
    return () => {
      window.removeEventListener("mousedown", handleMouseDown, true);
      window.removeEventListener("keydown", handleWindowKeyDown, true);
    };
  }, [
    open,
    flatOptions,
    highlightedIndex,
    closeMenu,
    handleSelectOption,
    handleTypeaheadChar,
  ]);

  const handleTriggerKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (disabled) return;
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

  const sizeClass = getFlatControlSizeClass(size);

  const activeDescendantId =
    open && highlightedIndex >= 0
      ? `${listboxId}-opt-${highlightedIndex}`
      : undefined;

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
        minWidth: 160,
        maxHeight: 280,
      };

  const renderOption = (opt: StudioSelectOption) => {
    const idx = optionIndexByValue.get(opt.value) ?? -1;
    const isSelected = opt.value === value;
    const isHighlighted = idx === highlightedIndex;
    return (
      <button
        key={`${opt.value}-${idx}`}
        ref={(el) => {
          if (idx >= 0) {
            optionRefs.current[idx] = el;
          }
        }}
        id={idx >= 0 ? `${listboxId}-opt-${idx}` : undefined}
        type="button"
        role="option"
        aria-selected={isSelected}
        aria-disabled={opt.disabled || undefined}
        disabled={opt.disabled}
        data-value={opt.value}
        data-selected={isSelected ? "true" : "false"}
        data-highlighted={isHighlighted ? "true" : "false"}
        onMouseEnter={() => {
          if (!opt.disabled && idx >= 0) {
            setHighlightedIndex(idx);
          }
        }}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          handleSelectOption(opt);
        }}
        className={`gs-select-option gs-no-press ${tabularNums ? "tabular-nums" : ""}`}
      >
        {opt.avatar && (
          <SelectOptionAvatarBadge avatar={opt.avatar} label={opt.label} />
        )}
        <span
          title={opt.hint ? `${opt.label} ${opt.hint}` : opt.label}
          className="min-w-0 flex-1 truncate text-left"
        >
          <span style={opt.fontFamily ? { fontFamily: opt.fontFamily } : undefined}>
            {opt.label}
          </span>
          {opt.hint && (
            <span className="ml-1.5 text-[10.5px] gs-text-muted">
              {opt.hint}
            </span>
          )}
        </span>
        {opt.badge && (
          <span className="gs-select-option-badge shrink-0 tabular-nums">
            {opt.badge}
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
  };

  const listboxPortal =
    open && !disabled && typeof document !== "undefined"
      ? createPortal(
          <div
            ref={listboxRef}
            id={listboxId}
            role="listbox"
            aria-label={ariaLabel}
            aria-labelledby={ariaLabelledBy}
            data-placement={popoverPos?.placement ?? "bottom"}
            style={menuStyle}
            onClick={(e) => e.stopPropagation()}
            className={`gs-select-popover gs-glass-popover z-[70] overflow-y-auto overscroll-contain gs-scroll-pane ${menuClassName}`.trim()}
          >
            {searchable && (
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
                  data-testid={testId ? `${testId}-search` : undefined}
                  aria-label={searchPlaceholder}
                  placeholder={searchPlaceholder}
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
            )}
            {flatOptions.length === 0 ? (
              <div className="px-2.5 py-2.5 text-center text-[11.5px] gs-text-muted">
                {searchQuery.trim() ? "无匹配选项" : "暂无可选项"}
              </div>
            ) : (
              <>
                {topOptions.map((opt) => renderOption(opt))}
                {groups.map((group) => (
                  <div
                    key={group.label}
                    role="group"
                    aria-label={group.label}
                    className="mt-1 first:mt-0"
                  >
                    <div title={group.label} className="gs-select-group-label">{group.label}</div>
                    {group.options.map((opt) => renderOption(opt))}
                  </div>
                ))}
              </>
            )}
          </div>,
          document.body,
        )
      : null;

  return (
    <>
      <button
        ref={triggerRef}
        id={id}
        type="button"
        role="combobox"
        data-testid={testId}
        data-value={value}
        data-open={open ? "true" : "false"}
        data-size={size}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listboxId : undefined}
        aria-activedescendant={activeDescendantId}
        aria-label={ariaLabel}
        aria-labelledby={ariaLabelledBy}
        aria-required={required || undefined}
        disabled={disabled}
        title={title ?? selectedLabel}
        onClick={(e) => {
          e.stopPropagation();
          if (open) {
            closeMenu(false);
          } else {
            openMenu();
          }
        }}
        onKeyDown={handleTriggerKeyDown}
        className={`gs-select-trigger gs-no-press min-w-0 max-w-full ${sizeClass} ${
          tabularNums ? "tabular-nums" : ""
        } ${className}`.trim()}
      >
        {leadingIcon && (
          <StudioIcon
            name={leadingIcon}
            size="xs"
            tone="muted"
            className="shrink-0"
          />
        )}
        {selectedOption?.avatar && (
          <SelectOptionAvatarBadge
            avatar={selectedOption.avatar}
            label={selectedLabel}
          />
        )}
        <span
          title={selectedLabel}
          style={
            selectedOption?.fontFamily
              ? { fontFamily: selectedOption.fontFamily }
              : undefined
          }
          className={`min-w-0 flex-1 truncate text-left ${
            isPlaceholderShown ? "gs-text-muted" : ""
          }`}
        >
          <span>{selectedLabel}</span>
          {triggerMeta && (
            <span className="ml-1 text-[10.5px] font-normal gs-text-muted">
              {triggerMeta}
            </span>
          )}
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

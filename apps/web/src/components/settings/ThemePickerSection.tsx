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
  computeSelectPopoverPosition,
  shouldAutoFocusSearchInput,
  type SelectPopoverPosition,
} from "../../lib/select-controls";
import {
  DEFAULT_STUDIO_THEME_ID,
  STUDIO_THEMES,
  buildThemeCssVariables,
  getStudioTheme,
  getThemeSwatchStyle,
  type StudioThemeId,
  type StudioThemePreset,
} from "../../lib/themes";
import {
  getSystemColorScheme,
  resolveActiveThemeMode,
  useThemeModePreference,
  type ThemeModePreference,
} from "../../lib/v3/theme-mode";
import { StudioIcon } from "../icons";
import { SettingsSection } from "./SettingsControls";

/** 外观主区精选调色板（Quiet 默认 + 5 套），其余预设收在「更多主题」下拉。 */
export interface CuratedThemeChoice {
  id: string;
  label: string;
  hint: string;
  dark?: StudioThemeId;
  light?: StudioThemeId;
  isDefault?: boolean;
}

export const CURATED_THEME_CHOICES: ReadonlyArray<CuratedThemeChoice> = [
  {
    id: "quiet",
    label: "Quiet 静谧",
    hint: "默认 · 深浅双版",
    dark: "studio-quiet-dark",
    light: "studio-quiet-light",
    isDefault: true,
  },
  {
    id: "neutral",
    label: "Neutral 中性",
    hint: "深浅双版",
    dark: "studio-neutral-dark",
    light: "studio-neutral-light",
  },
  { id: "github-dark-dimmed", label: "GitHub Dimmed", hint: "深色", dark: "github-dark-dimmed" },
  { id: "nord", label: "Nord 北境", hint: "深色", dark: "nord" },
  { id: "one-light", label: "One Light", hint: "浅色", light: "one-light" },
  {
    id: "github-light-default",
    label: "GitHub Light",
    hint: "浅色",
    light: "github-light-default",
  },
];

export const CURATED_THEME_IDS: ReadonlySet<StudioThemeId> = new Set(
  CURATED_THEME_CHOICES.flatMap((choice) =>
    [choice.dark, choice.light].filter((id): id is StudioThemeId => Boolean(id)),
  ),
);

/** 纯函数：精选卡片在当前明暗下应用的主题 ID（双版按当前模式，单版直接使用）。 */
export function resolveCuratedThemeId(
  choice: CuratedThemeChoice,
  mode: "dark" | "light",
): StudioThemeId {
  if (mode === "light") return choice.light ?? choice.dark!;
  return choice.dark ?? choice.light!;
}

const THEME_MODE_OPTIONS: ReadonlyArray<{
  id: ThemeModePreference;
  label: string;
  icon: "sun" | "moon" | "cpu";
}> = [
  { id: "light", label: "浅色", icon: "sun" },
  { id: "dark", label: "深色", icon: "moon" },
  { id: "system", label: "跟随系统", icon: "cpu" },
];

export interface ThemePickerSectionProps {
  studioThemeId: StudioThemeId;
  onSelectTheme: (themeId: StudioThemeId) => void;
  onToggleMode: () => void;
  onResetTheme: () => void;
  highlighted?: boolean;
}

function ThemeSwatchDots({ theme }: { theme: StudioThemePreset }) {
  return (
    <span
      aria-hidden="true"
      className="gs-theme-swatch-dots shrink-0"
      style={getThemeSwatchStyle(theme)}
    >
      <span className="gs-theme-swatch-dot gs-theme-swatch-dot-sidebar" />
      <span className="gs-theme-swatch-dot gs-theme-swatch-dot-bg" />
      <span className="gs-theme-swatch-dot gs-theme-swatch-dot-accent" />
    </span>
  );
}

export function ThemePickerSection({
  studioThemeId,
  onSelectTheme,
  onToggleMode,
  onResetTheme,
  highlighted = false,
}: ThemePickerSectionProps) {
  const listboxId = useId();
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const listboxRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const activeTheme = useMemo(
    () => getStudioTheme(studioThemeId),
    [studioThemeId],
  );
  const [modePreference, setModePreference] = useThemeModePreference();
  const activeMode = resolveActiveThemeMode(modePreference, activeTheme.mode);

  const handleSelectMode = (mode: ThemeModePreference) => {
    setModePreference(mode);
    const targetMode = mode === "system" ? getSystemColorScheme() : mode;
    if (targetMode !== activeTheme.mode) {
      onToggleMode();
    }
  };

  /** 选择具体调色板：处于「跟随系统」且明暗与系统不一致时，退出跟随改为固定模式。 */
  const applyThemeSelection = (themeId: StudioThemeId) => {
    const nextMode = getStudioTheme(themeId).mode;
    if (modePreference === "system") {
      if (nextMode !== getSystemColorScheme()) setModePreference(nextMode);
    } else if (modePreference && modePreference !== nextMode) {
      setModePreference(nextMode);
    }
    onSelectTheme(themeId);
  };

  const [open, setOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [highlightedIndex, setHighlightedIndex] = useState(-1);
  const [previewThemeId, setPreviewThemeId] = useState<StudioThemeId | null>(null);
  const [popoverPos, setPopoverPos] = useState<SelectPopoverPosition | null>(null);

  const filteredThemes = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return STUDIO_THEMES;
    return STUDIO_THEMES.filter((item) =>
      item.keywords.some((kw) => kw.toLowerCase().includes(q)),
    );
  }, [searchQuery]);

  const darkThemes = useMemo(
    () => filteredThemes.filter((item) => item.mode === "dark"),
    [filteredThemes],
  );
  const lightThemes = useMemo(
    () => filteredThemes.filter((item) => item.mode === "light"),
    [filteredThemes],
  );
  const flatThemes = useMemo(
    () => [...darkThemes, ...lightThemes],
    [darkThemes, lightThemes],
  );

  const indexById = useMemo(() => {
    const map = new Map<StudioThemeId, number>();
    flatThemes.forEach((item, idx) => map.set(item.id, idx));
    return map;
  }, [flatThemes]);

  const resolvedPreviewId = previewThemeId ?? studioThemeId;
  const previewTheme = useMemo(
    () => getStudioTheme(resolvedPreviewId),
    [resolvedPreviewId],
  );
  const isHoverPreviewing =
    previewThemeId !== null && previewThemeId !== studioThemeId;

  const previewCssVars = useMemo(
    () => buildThemeCssVariables(previewTheme) as CSSProperties,
    [previewTheme],
  );

  const closeMenu = useCallback((restoreFocus = false) => {
    setOpen(false);
    setSearchQuery("");
    setHighlightedIndex(-1);
    setPreviewThemeId(null);
    if (restoreFocus) {
      triggerRef.current?.focus();
    }
  }, []);

  const openMenu = useCallback(
    (direction?: "first" | "last") => {
      setSearchQuery("");
      const allOrdered = [
        ...STUDIO_THEMES.filter((item) => item.mode === "dark"),
        ...STUDIO_THEMES.filter((item) => item.mode === "light"),
      ];
      let nextIdx = allOrdered.findIndex((item) => item.id === studioThemeId);
      if (direction === "first") nextIdx = 0;
      else if (direction === "last") nextIdx = allOrdered.length - 1;
      else if (nextIdx < 0) nextIdx = 0;
      setHighlightedIndex(nextIdx);
      setPreviewThemeId(allOrdered[nextIdx]?.id ?? studioThemeId);
      setOpen(true);
    },
    [studioThemeId],
  );

  const applyThemeSelectionRef = useRef(applyThemeSelection);
  applyThemeSelectionRef.current = applyThemeSelection;
  const handleSelectTheme = useCallback(
    (theme: StudioThemePreset) => {
      applyThemeSelectionRef.current(theme.id);
      closeMenu(true);
    },
    [closeMenu],
  );

  useEffect(() => {
    if (!open || !shouldAutoFocusSearchInput()) return;
    const raf = window.requestAnimationFrame(() => {
      searchInputRef.current?.focus?.({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(raf);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    if (!searchQuery.trim()) return;
    if (flatThemes.length > 0) {
      setHighlightedIndex(0);
      setPreviewThemeId(flatThemes[0]!.id);
    } else {
      setHighlightedIndex(-1);
      setPreviewThemeId(null);
    }
  }, [open, searchQuery, flatThemes]);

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
      optionCount: flatThemes.length + 1,
      groupCount: (darkThemes.length > 0 ? 1 : 0) + (lightThemes.length > 0 ? 1 : 0),
      minWidth: Math.max(260, Math.round(rect.width)),
      preferredMinWidth: 320,
      maxMenuHeight: 360,
    });
    setPopoverPos(pos);
  }, [darkThemes.length, flatThemes.length, lightThemes.length]);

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
        if (flatThemes.length === 0) return;
        setHighlightedIndex((prev) => {
          const next = prev < 0 ? 0 : (prev + 1) % flatThemes.length;
          setPreviewThemeId(flatThemes[next]?.id ?? null);
          return next;
        });
        return;
      }
      if (event.key === "ArrowUp") {
        event.preventDefault();
        event.stopPropagation();
        if (flatThemes.length === 0) return;
        setHighlightedIndex((prev) => {
          const next =
            prev < 0
              ? flatThemes.length - 1
              : (prev - 1 + flatThemes.length) % flatThemes.length;
          setPreviewThemeId(flatThemes[next]?.id ?? null);
          return next;
        });
        return;
      }
      if (event.key === "Home" && !isSearchFocused) {
        event.preventDefault();
        event.stopPropagation();
        if (flatThemes.length === 0) return;
        setHighlightedIndex(0);
        setPreviewThemeId(flatThemes[0]!.id);
        return;
      }
      if (event.key === "End" && !isSearchFocused) {
        event.preventDefault();
        event.stopPropagation();
        if (flatThemes.length === 0) return;
        const lastIdx = flatThemes.length - 1;
        setHighlightedIndex(lastIdx);
        setPreviewThemeId(flatThemes[lastIdx]!.id);
        return;
      }
      if (event.key === "Enter" || (event.key === " " && !isSearchFocused)) {
        event.preventDefault();
        event.stopPropagation();
        const theme = flatThemes[highlightedIndex];
        if (theme) {
          handleSelectTheme(theme);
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
  }, [closeMenu, flatThemes, handleSelectTheme, highlightedIndex, open]);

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

  const renderOption = (item: StudioThemePreset) => {
    const idx = indexById.get(item.id) ?? -1;
    const isSelected = item.id === studioThemeId;
    const isHighlighted = idx === highlightedIndex;
    return (
      <button
        key={item.id}
        ref={(el) => {
          if (idx >= 0) {
            optionRefs.current[idx] = el;
          }
        }}
        id={idx >= 0 ? `${listboxId}-opt-${idx}` : undefined}
        type="button"
        role="option"
        aria-selected={isSelected}
        data-testid={`settings-theme-option-${item.id}`}
        data-value={item.id}
        data-theme-mode={item.mode}
        data-selected={isSelected ? "true" : "false"}
        data-highlighted={isHighlighted ? "true" : "false"}
        onMouseEnter={() => {
          if (idx >= 0) {
            setHighlightedIndex(idx);
          }
          setPreviewThemeId(item.id);
        }}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          handleSelectTheme(item);
        }}
        className="gs-select-option gs-no-press"
      >
        <span className="flex min-w-0 flex-1 items-center gap-2.5">
          <ThemeSwatchDots theme={item} />
          <span className="min-w-0 flex-1 truncate text-left">
            <span className="text-[12.5px] font-medium">{item.label}</span>
            <span className="ml-1.5 text-[10.5px] gs-text-muted">
              {item.family}
            </span>
          </span>
        </span>
        {item.isDefault && !isSelected && (
          <span className="gs-select-option-badge shrink-0">默认</span>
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
        maxHeight: 340,
      };

  const activeDescendantId =
    open && highlightedIndex >= 0
      ? `${listboxId}-opt-${highlightedIndex}`
      : undefined;

  const listboxPortal =
    open && typeof document !== "undefined"
      ? createPortal(
          <div
            ref={listboxRef}
            id={listboxId}
            role="listbox"
            data-testid="settings-theme-listbox"
            aria-label="选择界面主题"
            data-placement={popoverPos?.placement ?? "bottom"}
            style={menuStyle}
            onClick={(e) => e.stopPropagation()}
            onMouseLeave={() => setPreviewThemeId(null)}
            className="gs-select-popover gs-glass-popover z-[70] overflow-y-auto overscroll-contain gs-scroll-pane"
          >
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
                data-testid="settings-theme-search"
                aria-label="搜索主题"
                placeholder="搜索主题名称或风格（如 VS Code、GitHub、Catppuccin）…"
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

            {flatThemes.length === 0 ? (
              <div className="px-2.5 py-4 text-center text-[11.5px] gs-text-muted">
                无匹配主题
              </div>
            ) : (
              <>
                {darkThemes.length > 0 && (
                  <div role="group" aria-label="深色主题" className="mt-1 first:mt-0">
                    <div className="gs-select-group-label flex items-center gap-1.5">
                      <StudioIcon name="moon" size="xs" tone="muted" />
                      <span>深色主题 · {darkThemes.length}</span>
                    </div>
                    {darkThemes.map((item) => renderOption(item))}
                  </div>
                )}
                {lightThemes.length > 0 && (
                  <div role="group" aria-label="浅色主题" className="mt-1.5 first:mt-0">
                    <div className="gs-select-group-label flex items-center gap-1.5">
                      <StudioIcon name="sun" size="xs" tone="muted" />
                      <span>浅色主题 · {lightThemes.length}</span>
                    </div>
                    {lightThemes.map((item) => renderOption(item))}
                  </div>
                )}
              </>
            )}
          </div>,
          document.body,
        )
      : null;

  return (
    <SettingsSection
      id="settings-appearance-section"
      testId="settings-appearance-card"
      title="主题与配色"
      highlighted={highlighted}
      bare
      right={
        <>
          <button
            type="button"
            data-testid="theme-toggle-button"
            onClick={() => {
              if (modePreference) {
                setModePreference(activeTheme.mode === "light" ? "dark" : "light");
              }
              onToggleMode();
            }}
            className="gs-btn-ghost inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium transition"
          >
            {activeTheme.mode === "light" ? (
              <>
                <StudioIcon name="moon" size="xs" />
                <span>深色</span>
              </>
            ) : (
              <>
                <StudioIcon name="sun" size="xs" />
                <span>浅色</span>
              </>
            )}
          </button>
          <button
            type="button"
            data-testid="settings-theme-reset-button"
            disabled={
              studioThemeId === DEFAULT_STUDIO_THEME_ID &&
              modePreference !== "system"
            }
            onClick={() => {
              if (modePreference === "system") {
                setModePreference("dark");
              }
              onResetTheme();
            }}
            className="gs-btn-ghost inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium disabled:opacity-40 transition"
          >
            <StudioIcon name="retry" size="xs" />
            <span>重置</span>
          </button>
        </>
      }
    >
      <div className="space-y-3">
        {/* 主题模式：浅色 / 深色 / 跟随系统 */}
        <div className="gs-settings-list">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-x-4 gap-y-2.5 px-4 py-3 text-xs min-w-0">
            <div className="min-w-0 flex-1">
              <div className="font-medium text-[var(--gs-text)]">主题模式</div>
              <div className="mt-0.5 text-[11px] gs-text-muted leading-snug">
                {activeMode === "system"
                  ? `跟随系统配色（当前为${activeTheme.mode === "light" ? "浅色" : "深色"}）`
                  : "固定为所选明暗，或跟随操作系统自动切换"}
              </div>
            </div>
            <div
              role="radiogroup"
              aria-label="主题模式"
              data-testid="settings-theme-mode"
              data-active-mode={activeMode}
              className="gs-v3-settings-segmented w-full sm:w-auto"
            >
              {THEME_MODE_OPTIONS.map((option) => {
                const selected = activeMode === option.id;
                return (
                  <button
                    key={option.id}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    data-testid={`settings-theme-mode-${option.id}`}
                    data-selected={selected ? "true" : "false"}
                    onClick={() => handleSelectMode(option.id)}
                    className="gs-v3-settings-segment"
                  >
                    <StudioIcon name={option.icon} size="xs" />
                    <span>{option.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* 精选调色板（6 套） */}
        <div
          data-testid="settings-theme-curated"
          role="radiogroup"
          aria-label="精选调色板"
          className="gs-v3-theme-curated-grid"
        >
          {CURATED_THEME_CHOICES.map((choice) => {
            const themeId = resolveCuratedThemeId(choice, activeTheme.mode);
            const preset = getStudioTheme(themeId);
            const selected =
              activeTheme.id === choice.dark || activeTheme.id === choice.light;
            return (
              <button
                key={choice.id}
                type="button"
                role="radio"
                aria-checked={selected}
                data-testid={`settings-theme-curated-${choice.id}`}
                data-theme-id={themeId}
                data-selected={selected ? "true" : "false"}
                onMouseEnter={() => setPreviewThemeId(themeId)}
                onMouseLeave={() => setPreviewThemeId(null)}
                onClick={() => applyThemeSelection(themeId)}
                className="gs-v3-theme-curated-card"
              >
                <svg
                  viewBox="0 0 112 48"
                  aria-hidden="true"
                  className="gs-v3-theme-curated-swatch-svg"
                >
                  <rect x="0" y="0" width="112" height="48" fill={preset.tokens.bg} />
                  <rect x="0" y="0" width="28" height="48" fill={preset.tokens.sidebar} />
                  <rect x="6" y="8" width="16" height="4" rx="2" fill={preset.tokens.accent} opacity="0.9" />
                  <rect x="6" y="17" width="14" height="3" rx="1.5" fill={preset.tokens.textMuted} opacity="0.45" />
                  <rect x="6" y="24" width="12" height="3" rx="1.5" fill={preset.tokens.textMuted} opacity="0.3" />
                  <rect x="35" y="7" width="70" height="34" rx="5" fill={preset.tokens.surface} />
                  <rect x="42" y="14" width="38" height="4" rx="2" fill={preset.tokens.textMuted} opacity="0.5" />
                  <rect x="42" y="22" width="52" height="3" rx="1.5" fill={preset.tokens.textMuted} opacity="0.28" />
                  <rect x="42" y="30" width="24" height="5" rx="2.5" fill={preset.tokens.accent} />
                </svg>
                <span className="flex min-w-0 items-center justify-between gap-1.5">
                  <span className="truncate text-[12px] font-medium text-[var(--gs-text)]">
                    {choice.label}
                  </span>
                  {selected ? (
                    <StudioIcon name="check" size="xs" tone="primary" className="shrink-0" />
                  ) : null}
                </span>
                <span className="truncate text-[10.5px] gs-text-muted">
                  {choice.isDefault ? "默认 · " : ""}
                  {choice.hint.replace(/^默认 · /, "")}
                </span>
              </button>
            );
          })}
        </div>

        {/* 更多主题：其余预设折叠在下拉中（含全部预设，支持搜索与悬停预览） */}
        <div className="gs-settings-list">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-x-4 gap-y-2.5 px-4 py-3 text-xs min-w-0">
            <div className="min-w-0 flex-1">
              <div className="font-medium text-[var(--gs-text)]">
                更多主题
              </div>
              <div
                data-testid="settings-theme-more-hint"
                className="mt-0.5 text-[11px] gs-text-muted leading-snug"
              >
                另有 {STUDIO_THEMES.length - CURATED_THEME_IDS.size} 套预设（共 {STUDIO_THEMES.length} 套深浅主题），悬停或方向键可实时预览，点击立即应用
              </div>
            </div>
            <div className="w-full sm:w-[290px] max-w-full min-w-0">
              <button
                ref={triggerRef}
                type="button"
                role="combobox"
                data-testid="settings-theme-select"
                data-value={activeTheme.id}
                data-open={open ? "true" : "false"}
                aria-label="选择界面主题"
                aria-haspopup="listbox"
                aria-expanded={open}
                aria-controls={open ? listboxId : undefined}
                aria-activedescendant={activeDescendantId}
                onClick={(e) => {
                  e.stopPropagation();
                  if (open) closeMenu(false);
                  else openMenu();
                }}
                onKeyDown={handleTriggerKeyDown}
                className="gs-select-trigger gs-no-press h-9 w-full rounded-lg px-2.5 text-xs"
              >
                <span className="flex min-w-0 flex-1 items-center gap-2.5">
                  <ThemeSwatchDots theme={activeTheme} />
                  <StudioIcon
                    name={activeTheme.mode === "light" ? "sun" : "moon"}
                    size="xs"
                    tone="muted"
                    className="shrink-0"
                  />
                  <span className="min-w-0 flex-1 truncate text-left">
                    <span className="font-medium text-[var(--gs-text)]">
                      {activeTheme.label}
                    </span>
                    <span className="ml-1.5 text-[10.5px] font-normal gs-text-muted">
                      {activeTheme.family}
                    </span>
                  </span>
                </span>
                <StudioIcon
                  name="chevron-down"
                  size="xs"
                  tone="muted"
                  data-open={open ? "true" : "false"}
                  className="gs-chevron-flip shrink-0 opacity-75"
                />
              </button>
            </div>
          </div>
        </div>

        {/* Live Switch Preview Card ("切换预览") */}
        <div
          data-testid="settings-theme-preview"
          className="rounded-xl bg-[var(--gs-surface-subtle)] p-3.5 space-y-2.5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
            <div className="flex items-center gap-2 min-w-0">
              <span className="text-[11.5px] font-semibold text-[var(--gs-text)]">
                切换预览
              </span>
              <span className="text-[11.5px] gs-text-secondary truncate">
                {previewTheme.label}
              </span>
              <span
                data-testid="settings-theme-preview-status"
                className="gs-badge gs-badge-neutral px-1.5 py-0.5 text-[10px]"
              >
                {isHoverPreviewing ? "预览中 · 点击应用" : "当前已应用"}
              </span>
            </div>

            <div
              style={previewCssVars}
              className="flex items-center gap-1.5 shrink-0"
              aria-label="当前预览主题核心色块"
            >
              <span
                title="侧栏"
                className="gs-theme-preview-chip"
                style={{ backgroundColor: "var(--gs-sidebar)" }}
              />
              <span
                title="画布"
                className="gs-theme-preview-chip"
                style={{ backgroundColor: "var(--gs-bg)" }}
              />
              <span
                title="面板"
                className="gs-theme-preview-chip"
                style={{ backgroundColor: "var(--gs-surface)" }}
              />
              <span
                title="强调色"
                className="gs-theme-preview-chip"
                style={{ backgroundColor: "var(--gs-accent)" }}
              />
            </div>
          </div>

          <div
            data-testid="settings-theme-preview-stage"
            data-preview-theme-id={previewTheme.id}
            data-preview-theme-mode={previewTheme.mode}
            style={previewCssVars}
            className="gs-theme-preview-stage rounded-[10px] p-1.5"
          >
            <div className="flex min-h-[144px] gap-1.5 overflow-hidden">
              {/* Mini Sidebar */}
              <div className="hidden sm:flex w-[112px] shrink-0 flex-col justify-between rounded-[7px] p-2 bg-[var(--gs-sidebar)] text-[var(--gs-text)]">
                <div className="space-y-1">
                  <div className="flex items-center gap-1.5 px-1 pb-1.5">
                    <span className="h-3.5 w-3.5 rounded-[4px] bg-[var(--gs-accent)] inline-block shrink-0" />
                    <span className="text-[10px] font-semibold truncate text-[var(--gs-text-strong)]">
                      GameStudio
                    </span>
                  </div>
                  <div className="rounded-md px-1.5 py-1 text-[10px] font-medium bg-[var(--gs-sidebar-active)] text-[var(--gs-text)] truncate">
                    项目看板
                  </div>
                  <div className="rounded-md px-1.5 py-1 text-[10px] text-[var(--gs-text-muted)] truncate">
                    沟通
                  </div>
                  <div className="rounded-md px-1.5 py-1 text-[10px] text-[var(--gs-text-muted)] truncate">
                    项目 Wiki
                  </div>
                </div>
                <div className="flex items-center gap-1.5 px-1 pt-1">
                  <span className="h-4 w-4 rounded-full bg-[var(--gs-surface-hover)] text-[var(--gs-text-secondary)] text-[9px] font-semibold inline-flex items-center justify-center shrink-0">
                    制
                  </span>
                  <span className="text-[9.5px] text-[var(--gs-text-muted)] truncate">
                    {previewTheme.mode === "dark" ? "深色" : "浅色"}
                  </span>
                </div>
              </div>

              {/* Mini Center Workspace Card */}
              <div className="flex flex-1 min-w-0 flex-col justify-between gap-2 rounded-[7px] p-2.5 bg-[var(--gs-bg)] text-[var(--gs-text)]">
                <div className="space-y-2 min-w-0">
                  <div className="flex items-center justify-between gap-2 text-[10px]">
                    <div className="flex items-center gap-1 min-w-0 overflow-hidden">
                      <span className="text-[var(--gs-text-muted)]">StarRunner</span>
                      <span className="text-[var(--gs-text-subtle)]">/</span>
                      <span className="font-medium text-[var(--gs-text)] truncate">
                        主管汇报
                      </span>
                    </div>
                    <span
                      className="rounded-full px-1.5 py-0.5 text-[9px] font-medium shrink-0"
                      style={{
                        backgroundColor: "var(--gs-success-soft)",
                        color: "var(--gs-success)",
                      }}
                    >
                      进行中
                    </span>
                  </div>

                  <div className="ml-auto max-w-[78%] rounded-xl rounded-br-[4px] bg-[var(--gs-user-bubble)] px-2.5 py-1 text-[10px] text-[var(--gs-user-bubble-text)]">
                    帮我调整成扁平无框风格并切换主题。
                  </div>

                  <div className="space-y-1 text-[10px] leading-snug">
                    <div className="text-[var(--gs-text-secondary)]">
                      已应用{" "}
                      <code
                        className="rounded px-1 py-0.5 font-mono text-[9.5px]"
                        style={{
                          backgroundColor: "var(--gs-code-bg)",
                          color: "var(--gs-code-text)",
                        }}
                      >
                        {previewTheme.id}
                      </code>{" "}
                      平面令牌与低对比度分割。
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                      <span
                        className="rounded-full px-1.5 py-0.5 text-[9px] font-medium"
                        style={{
                          backgroundColor: "var(--gs-warning-soft)",
                          color: "var(--gs-warning)",
                        }}
                      >
                        待确认 1
                      </span>
                      <span className="rounded-full bg-[var(--gs-surface-subtle)] px-1.5 py-0.5 text-[9px] text-[var(--gs-text-secondary)]">
                        {previewTheme.family}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Mini Composer */}
                <div className="flex items-center justify-between gap-2 rounded-lg bg-[var(--gs-composer)] px-2.5 py-1.5">
                  <span className="text-[10px] text-[var(--gs-text-muted)] truncate">
                    输入需求或调用能力…
                  </span>
                  <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[var(--gs-accent)] text-[var(--gs-accent-fg)]">
                    <StudioIcon name="arrow-up" size="xs" />
                  </span>
                </div>
              </div>

              {/* Mini Right Companion Dock */}
              <div className="hidden md:flex w-[118px] shrink-0 flex-col gap-2 rounded-[7px] p-2 bg-[var(--gs-surface)] text-[var(--gs-text)]">
                <div className="flex items-center gap-1 text-[9.5px]">
                  <span className="rounded-md bg-[var(--gs-surface-subtle)] px-1.5 py-0.5 font-medium text-[var(--gs-text)] truncate">
                    连接器
                  </span>
                  <span className="rounded-md px-1 py-0.5 text-[var(--gs-text-muted)] truncate">
                    浏览器
                  </span>
                </div>
                <div className="rounded-md bg-[var(--gs-surface-subtle)] p-1.5 space-y-1">
                  <div className="text-[9.5px] font-medium text-[var(--gs-text)] truncate">
                    OpenCode ACP
                  </div>
                  <div className="text-[9px] text-[var(--gs-text-muted)] truncate">
                    已就绪
                  </div>
                </div>
                <div className="mt-auto flex items-center gap-1">
                  <span className="flex-1 rounded-md bg-[var(--gs-accent)] py-1 text-center text-[9.5px] font-medium text-[var(--gs-accent-fg)]">
                    应用
                  </span>
                  <span className="rounded-md bg-[var(--gs-surface-subtle)] px-1.5 py-1 text-[9.5px] text-[var(--gs-text-secondary)]">
                    重置
                  </span>
                </div>
              </div>
            </div>
          </div>

          <div className="text-[11px] gs-text-muted truncate">
            {previewTheme.description}
          </div>
        </div>
      </div>
      {listboxPortal}
    </SettingsSection>
  );
}

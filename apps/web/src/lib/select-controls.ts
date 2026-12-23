import { isCapacitorRuntime } from "./runtime";

export interface StudioSelectOptionAvatar {
  isBot?: boolean;
  initial?: string;
  avatarId?: string | null;
  avatarUrl?: string | null;
}

export interface StudioSelectOption {
  value: string;
  label: string;
  disabled?: boolean;
  hint?: string;
  badge?: string;
  keywords?: string;
  fontFamily?: string;
  avatar?: StudioSelectOptionAvatar;
}

export interface StudioSelectGroup {
  label: string;
  options: StudioSelectOption[];
}

export type StudioSelectOptionOrGroup = StudioSelectOption | StudioSelectGroup;

export function isStudioSelectGroup(
  item: StudioSelectOptionOrGroup,
): item is StudioSelectGroup {
  return "options" in item && Array.isArray(item.options);
}

export function shouldAutoFocusSearchInput(): boolean {
  if (typeof window === "undefined" || isCapacitorRuntime()) {
    return false;
  }
  if (typeof window.matchMedia === "function") {
    if (
      window.matchMedia("(pointer: coarse)").matches ||
      window.matchMedia("(hover: none)").matches
    ) {
      return false;
    }
    if (window.matchMedia("(pointer: fine)").matches) {
      return !(window.innerWidth > 0 && window.innerWidth < 640);
    }
  }
  if (
    typeof navigator !== "undefined" &&
    navigator.maxTouchPoints > 0 &&
    window.innerWidth > 0 &&
    window.innerWidth < 1024
  ) {
    return false;
  }
  return !(window.innerWidth > 0 && window.innerWidth < 640);
}

export interface NormalizedSelectOptions {
  topOptions: StudioSelectOption[];
  groups: StudioSelectGroup[];
  flatOptions: StudioSelectOption[];
}

export function normalizeSelectOptions(
  items: ReadonlyArray<StudioSelectOptionOrGroup>,
  options?: {
    currentValue?: string;
    preserveUnknownValue?: boolean;
    emptyLabel?: string;
  },
): NormalizedSelectOptions {
  const seen = new Set<string>();
  const topOptions: StudioSelectOption[] = [];
  const groups: StudioSelectGroup[] = [];

  if (options?.emptyLabel !== undefined) {
    seen.add("");
    topOptions.push({ value: "", label: options.emptyLabel });
  }

  for (const item of items) {
    if (isStudioSelectGroup(item)) {
      const nextGroupOptions: StudioSelectOption[] = [];
      for (const opt of item.options) {
        if (seen.has(opt.value)) continue;
        seen.add(opt.value);
        nextGroupOptions.push(opt);
      }
      if (nextGroupOptions.length > 0) {
        groups.push({ label: item.label, options: nextGroupOptions });
      }
    } else {
      if (seen.has(item.value)) continue;
      seen.add(item.value);
      topOptions.push(item);
    }
  }

  const currentValue = options?.currentValue ?? "";
  if (
    options?.preserveUnknownValue !== false &&
    currentValue !== "" &&
    !seen.has(currentValue)
  ) {
    seen.add(currentValue);
    const emptyIdx = topOptions.findIndex((o) => o.value === "");
    const unknownOpt: StudioSelectOption = {
      value: currentValue,
      label: currentValue,
    };
    if (emptyIdx >= 0) {
      topOptions.splice(emptyIdx + 1, 0, unknownOpt);
    } else {
      topOptions.unshift(unknownOpt);
    }
  }

  const flatOptions: StudioSelectOption[] = [
    ...topOptions,
    ...groups.flatMap((g) => g.options),
  ];

  return { topOptions, groups, flatOptions };
}

export function resolveSelectedOptionLabel(
  flatOptions: ReadonlyArray<StudioSelectOption>,
  value: string,
  placeholder = "",
): string {
  const matched = flatOptions.find((opt) => opt.value === value);
  if (matched) return matched.label;
  if (value !== "") return value;
  return placeholder;
}

/** 按关键词过滤规范化后的下拉选项与分组（保留匹配项及对应分组标题） */
export function filterNormalizedSelectOptions(
  normalized: NormalizedSelectOptions,
  query: string,
): NormalizedSelectOptions {
  const clean = query.trim().toLowerCase();
  if (!clean) return normalized;

  const matches = (opt: StudioSelectOption, groupLabel?: string): boolean => {
    const haystack = [
      opt.label,
      opt.value,
      opt.hint ?? "",
      opt.badge ?? "",
      opt.keywords ?? "",
      groupLabel ?? "",
    ]
      .join(" ")
      .toLowerCase();
    return haystack.includes(clean);
  };

  const topOptions = normalized.topOptions.filter((opt) => matches(opt));
  const groups: StudioSelectGroup[] = [];
  for (const group of normalized.groups) {
    const filtered = group.options.filter((opt) => matches(opt, group.label));
    if (filtered.length > 0) {
      groups.push({ label: group.label, options: filtered });
    }
  }
  const flatOptions = [
    ...topOptions,
    ...groups.flatMap((group) => group.options),
  ];

  return { topOptions, groups, flatOptions };
}

export function findNextEnabledOptionIndex(
  flatOptions: ReadonlyArray<StudioSelectOption>,
  currentIndex: number,
  direction: "next" | "prev" | "first" | "last",
): number {
  const len = flatOptions.length;
  if (len === 0) return -1;

  if (direction === "first") {
    for (let i = 0; i < len; i += 1) {
      if (!flatOptions[i]?.disabled) return i;
    }
    return -1;
  }

  if (direction === "last") {
    for (let i = len - 1; i >= 0; i -= 1) {
      if (!flatOptions[i]?.disabled) return i;
    }
    return -1;
  }

  const step = direction === "next" ? 1 : -1;
  const start =
    currentIndex < 0
      ? direction === "next"
        ? 0
        : len - 1
      : (currentIndex + step + len) % len;

  for (let offset = 0; offset < len; offset += 1) {
    const idx = (start + offset * step + len * 2) % len;
    if (!flatOptions[idx]?.disabled) {
      return idx;
    }
  }
  return -1;
}

export function findTypeaheadOptionIndex(
  flatOptions: ReadonlyArray<StudioSelectOption>,
  query: string,
  startIndex = 0,
): number {
  const clean = query.trim().toLowerCase();
  if (!clean || flatOptions.length === 0) return -1;

  const len = flatOptions.length;
  const normalizedStart = ((startIndex % len) + len) % len;

  // Prefix match pass
  for (let offset = 0; offset < len; offset += 1) {
    const idx = (normalizedStart + offset) % len;
    const opt = flatOptions[idx];
    if (!opt || opt.disabled) continue;
    if (opt.label.trim().toLowerCase().startsWith(clean)) {
      return idx;
    }
  }

  // Substring fallback pass
  for (let offset = 0; offset < len; offset += 1) {
    const idx = (normalizedStart + offset) % len;
    const opt = flatOptions[idx];
    if (!opt || opt.disabled) continue;
    if (
      opt.label.trim().toLowerCase().includes(clean) ||
      opt.value.toLowerCase().includes(clean)
    ) {
      return idx;
    }
  }

  return -1;
}

export interface SelectPopoverPosition {
  placement: "bottom" | "top";
  left: number;
  top?: number;
  bottom?: number;
  width: number;
  maxHeight: number;
}

export function computeSelectPopoverPosition(params: {
  triggerRect: {
    left: number;
    right: number;
    top: number;
    bottom: number;
    width: number;
    height: number;
  };
  viewportWidth: number;
  viewportHeight: number;
  optionCount: number;
  groupCount?: number;
  minWidth?: number;
  preferredMinWidth?: number;
  maxMenuHeight?: number;
  margin?: number;
  gap?: number;
}): SelectPopoverPosition {
  const {
    triggerRect,
    viewportWidth,
    viewportHeight,
    optionCount,
    groupCount = 0,
    minWidth = 160,
    preferredMinWidth = 0,
    maxMenuHeight = 320,
    margin = 8,
    gap = 4,
  } = params;

  const safeVw = Math.max(240, viewportWidth);
  const safeVh = Math.max(240, viewportHeight);
  const width = Math.min(
    Math.max(Math.round(triggerRect.width), minWidth, preferredMinWidth),
    Math.max(120, safeVw - margin * 2),
  );
  const left = Math.max(
    margin,
    Math.min(Math.round(triggerRect.left), safeVw - width - margin),
  );

  const estimatedHeight = Math.min(
    maxMenuHeight,
    Math.max(44, optionCount * 32 + groupCount * 24 + 12),
  );

  const spaceBelow = Math.max(0, safeVh - triggerRect.bottom - margin - gap);
  const spaceAbove = Math.max(0, triggerRect.top - margin - gap);

  const shouldFlipUp =
    spaceBelow < Math.min(estimatedHeight, 200) && spaceAbove > spaceBelow;

  if (shouldFlipUp) {
    return {
      placement: "top",
      left,
      bottom: Math.max(margin, Math.round(safeVh - triggerRect.top + gap)),
      width,
      maxHeight: Math.max(110, Math.min(maxMenuHeight, Math.floor(spaceAbove))),
    };
  }

  return {
    placement: "bottom",
    left,
    top: Math.max(margin, Math.round(triggerRect.bottom + gap)),
    width,
    maxHeight: Math.max(110, Math.min(maxMenuHeight, Math.floor(spaceBelow))),
  };
}

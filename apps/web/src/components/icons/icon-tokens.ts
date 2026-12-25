export type BaseIconSize = "xs" | "sm" | "md" | "lg" | "xl" | "2xl";

export type IconSize = BaseIconSize | "toolbar";

export type IconWeight =
  | "thin"
  | "light"
  | "regular"
  | "bold"
  | "fill"
  | "duotone";

export type IconTone =
  | "inherit"
  | "primary"
  | "secondary"
  | "muted"
  | "accent"
  | "on-accent"
  | "info"
  | "success"
  | "warning"
  | "danger";

export type StudioIconCategory =
  | "navigation"
  | "action"
  | "status"
  | "domain"
  | "brand";

export type StudioIconSource = "lucide" | "studio-craft";

/**
 * Optical icon sizing aligned to the 4/8px grid (with 14px inline step for
 * 12-13px compact Chinese UI typography).
 */
export const ICON_SIZE_PX: Readonly<Record<BaseIconSize, number>> = {
  xs: 12,
  sm: 14,
  md: 16,
  lg: 20,
  xl: 24,
  "2xl": 32,
};

export const TOOLBAR_ICON_SIZE_PX = 15;
export const TOOLBAR_ICON_STROKE_WIDTH = 1.6;

export const SEMANTIC_ICON_SIZE_PX: Readonly<Record<IconSize, number>> = {
  ...ICON_SIZE_PX,
  toolbar: TOOLBAR_ICON_SIZE_PX,
};

export function resolveIconPixelSize(size: IconSize | number = "sm"): number {
  if (typeof size === "number") {
    if (!Number.isFinite(size) || size <= 0) {
      return ICON_SIZE_PX.sm;
    }
    return Math.round(size);
  }
  return SEMANTIC_ICON_SIZE_PX[size] ?? ICON_SIZE_PX.sm;
}

/**
 * Optical weight selection:
 * - Compact/standard UI sizes (<24px): crisp "regular"
 * - Empty states & hero badges (>=24px): subtle layered "duotone"
 * - Explicit caller weight always takes precedence
 */
export function resolveIconWeight(
  weight: IconWeight | undefined,
  size: IconSize | number = "sm",
): IconWeight {
  if (weight) {
    return weight;
  }
  const px = resolveIconPixelSize(size);
  return px >= ICON_SIZE_PX.xl ? "duotone" : "regular";
}

/**
 * Optical stroke compensation engine on the unified 24x24 Lucide viewBox
 * (aligned with Orca's crisp outline grammar: ~1.75 at 16px, lighter in menus,
 * firmer on active/bold actions).
 */
export function resolveOpticalStrokeWidth(
  weight: IconWeight = "regular",
  pixelSize: number = ICON_SIZE_PX.md,
): number {
  const px =
    Number.isFinite(pixelSize) && pixelSize > 0 ? pixelSize : ICON_SIZE_PX.md;
  let base: number;
  if (px <= 12) {
    base = 2.0;
  } else if (px <= 14) {
    base = 1.85;
  } else if (Math.round(px) === TOOLBAR_ICON_SIZE_PX) {
    base = TOOLBAR_ICON_STROKE_WIDTH;
  } else if (px <= 16) {
    base = 1.75;
  } else if (px <= 20) {
    base = 1.65;
  } else {
    base = 1.5;
  }

  let mult = 1;
  switch (weight) {
    case "thin":
      mult = 0.78;
      break;
    case "light":
      mult = 0.86;
      break;
    case "bold":
      mult = 1.28;
      break;
    case "fill":
      mult = 1.15;
      break;
    case "regular":
    case "duotone":
    default:
      mult = 1;
      break;
  }
  return Number((base * mult).toFixed(2));
}

export function resolveIconToneClass(tone: IconTone = "inherit"): string {
  return `gs-icon-tone-${tone}`;
}

export function buildStudioIconClassName(options: {
  tone?: IconTone;
  spin?: boolean;
  className?: string;
}): string {
  const parts = ["gs-icon", resolveIconToneClass(options.tone ?? "inherit")];
  if (options.spin) {
    parts.push("gs-icon-spin");
  }
  if (options.className?.trim()) {
    parts.push(options.className.trim());
  }
  return parts.join(" ");
}

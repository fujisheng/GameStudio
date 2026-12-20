import { createStudioGlyph } from "./icon-primitives";

const LOADER_RADIUS = 8;
const LOADER_CIRCUMFERENCE = Number((2 * Math.PI * LOADER_RADIUS).toFixed(4));
const LOADER_ARC_LENGTH = Number(((LOADER_CIRCUMFERENCE * 240) / 360).toFixed(4));
const LOADER_GAP_LENGTH = Number(
  (LOADER_CIRCUMFERENCE - LOADER_ARC_LENGTH).toFixed(4),
);
const LOADER_ARC_OFFSET = Number((LOADER_CIRCUMFERENCE * 0.25).toFixed(4));

/** GameStudio brand emblem: open geometric G-arc with centered play triangle (24x24). */
export const BrandMarkGlyph = createStudioGlyph(
  "BrandMarkGlyph",
  ({ sw, isDuotone, duotoneProps }) => (
    <>
      {isDuotone && <circle cx="12" cy="12" r="7.5" {...duotoneProps} />}
      <path
        d="M18 7.5A7.5 7.5 0 1 0 18 16.5"
        stroke="currentColor"
        strokeWidth={sw + 0.5}
      />
      <path
        d="M11 9.25L15.4 11.65Q16 12 15.4 12.35L11 14.75Q10.3 15.1 10.3 14.3V9.7Q10.3 8.9 11 9.25Z"
        fill="currentColor"
      />
    </>
  ),
);

/** Strictly concentric spinner: stationary track + equal-stroke 240° arc around (12, 12). */
export const LoaderArcGlyph = createStudioGlyph(
  "LoaderArcGlyph",
  ({ sw, weight }) => (
    <>
      <circle
        cx="12"
        cy="12"
        r={LOADER_RADIUS}
        stroke="currentColor"
        strokeWidth={sw}
        opacity={weight === "duotone" ? 0.26 : 0.22}
        className="gs-loader-track"
      />
      <circle
        cx="12"
        cy="12"
        r={LOADER_RADIUS}
        stroke="currentColor"
        strokeWidth={sw}
        strokeDasharray={`${LOADER_ARC_LENGTH} ${LOADER_GAP_LENGTH}`}
        strokeDashoffset={LOADER_ARC_OFFSET}
        className="gs-loader-arc"
      />
    </>
  ),
);

/** Provider mark: OpenCode ACP */
export const ProviderOpenCodeGlyph = createStudioGlyph(
  "ProviderOpenCodeGlyph",
  ({ sw, isDuotone, duotoneProps }) => (
    <>
      {isDuotone && <rect x="3" y="4" width="18" height="16" rx="3" {...duotoneProps} />}
      <rect x="3" y="4" width="18" height="16" rx="3" stroke="currentColor" strokeWidth={sw} />
      <polyline points="7.5 9.5 10.5 12 7.5 14.5" stroke="currentColor" strokeWidth={sw} />
      <line x1="12.5" y1="14.5" x2="16.5" y2="14.5" stroke="currentColor" strokeWidth={sw} />
    </>
  ),
);

/** Provider mark: Antigravity */
export const ProviderAntigravityGlyph = createStudioGlyph(
  "ProviderAntigravityGlyph",
  ({ sw, isDuotone, duotoneProps }) => (
    <>
      {isDuotone && <path d="M12 3.5L19 19H5L12 3.5Z" {...duotoneProps} />}
      <path d="M6 19L12 4L18 19" stroke="currentColor" strokeWidth={sw} />
      <path d="M4 15C6.5 13 9.5 12 12 12C14.5 12 17.5 13 20 15" stroke="currentColor" strokeWidth={sw} />
      <circle cx="12" cy="9" r="1.2" fill="currentColor" />
    </>
  ),
);

/** Provider mark: Claude Code */
export const ProviderClaudeGlyph = createStudioGlyph(
  "ProviderClaudeGlyph",
  ({ sw, isDuotone, duotoneProps }) => (
    <>
      {isDuotone && <circle cx="12" cy="12" r="5" {...duotoneProps} />}
      <line x1="12" y1="3" x2="12" y2="21" stroke="currentColor" strokeWidth={sw} />
      <line x1="3" y1="12" x2="21" y2="12" stroke="currentColor" strokeWidth={sw} />
      <line x1="5.6" y1="5.6" x2="18.4" y2="18.4" stroke="currentColor" strokeWidth={sw} />
      <line x1="18.4" y1="5.6" x2="5.6" y2="18.4" stroke="currentColor" strokeWidth={sw} />
      <circle cx="12" cy="12" r="1.6" fill="currentColor" />
    </>
  ),
);

/** Provider mark: Codex CLI */
export const ProviderCodexGlyph = createStudioGlyph(
  "ProviderCodexGlyph",
  ({ sw, isDuotone, duotoneProps }) => (
    <>
      {isDuotone && <polygon points="12 3 20 7.5 20 16.5 12 21 4 16.5 4 7.5" {...duotoneProps} />}
      <polygon
        points="12 3 20 7.5 20 16.5 12 21 4 16.5 4 7.5"
        stroke="currentColor"
        strokeWidth={sw}
      />
      <circle cx="12" cy="12" r="3.2" stroke="currentColor" strokeWidth={sw} />
      <line x1="12" y1="3" x2="12" y2="8.8" stroke="currentColor" strokeWidth={sw} />
      <line x1="14.8" y1="13.6" x2="20" y2="16.5" stroke="currentColor" strokeWidth={sw} />
      <line x1="9.2" y1="13.6" x2="4" y2="16.5" stroke="currentColor" strokeWidth={sw} />
    </>
  ),
);

/** Provider mark: Daily Budget */
export const ProviderBudgetGlyph = createStudioGlyph(
  "ProviderBudgetGlyph",
  ({ sw, isDuotone, duotoneProps }) => (
    <>
      {isDuotone && <circle cx="12" cy="12" r="8.5" {...duotoneProps} />}
      <circle cx="12" cy="12" r="8.5" stroke="currentColor" strokeWidth={sw} />
      <path
        d="M14.5 9.2c0-1.2-1.1-2-2.5-2s-2.5.8-2.5 1.9c0 1.3 1.3 1.7 2.5 2s2.5.8 2.5 2c0 1.1-1.1 2-2.5 2s-2.5-.8-2.5-2"
        stroke="currentColor"
        strokeWidth={sw}
      />
      <line x1="12" y1="5.8" x2="12" y2="18.2" stroke="currentColor" strokeWidth={sw} />
    </>
  ),
);

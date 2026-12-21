export type FontDomain = "ui" | "chat" | "code";

export type UiFontId = string;
export type UiFontSizeId = "compact" | "default" | "comfortable";
export type ChatFontId = string;
export type ChatLineHeightId = "compact" | "default" | "relaxed";
export type CodeFontId = string;
export type CodeLineHeightId = "compact" | "default" | "relaxed";

export interface StudioTypographySettings {
  uiFont: UiFontId;
  uiFontSize: UiFontSizeId;
  chatFont: ChatFontId;
  chatFontSize: number;
  chatLineHeight: ChatLineHeightId;
  codeFont: CodeFontId;
  codeFontSize: number;
  codeLineHeight: CodeLineHeightId;
}

export const STUDIO_TYPOGRAPHY_STORAGE_KEY = "gamestudio_typography_v1";

export const DEFAULT_UI_FONT_FAMILY = "Geist";
export const DEFAULT_CHAT_FONT_FAMILY = "Geist";
export const DEFAULT_CODE_FONT_FAMILY = "JetBrains Mono";

export const MIN_CHAT_FONT_SIZE = 13;
export const MAX_CHAT_FONT_SIZE = 18;
export const DEFAULT_CHAT_FONT_SIZE = 14;

export const MIN_CODE_FONT_SIZE = 11;
export const MAX_CODE_FONT_SIZE = 16;
export const DEFAULT_CODE_FONT_SIZE = 13;

const CJK_SANS_FALLBACK =
  '"PingFang SC", "Hiragino Sans GB", "HarmonyOS Sans SC", "MiSans", "OPPO Sans", "vivo Sans", "Noto Sans CJK SC", "Noto Sans SC", "Source Han Sans SC", "Microsoft YaHei UI", "Microsoft YaHei", "WenQuanYi Micro Hei", sans-serif';

const CJK_SERIF_FALLBACK =
  '"Songti SC", "STSong", "Noto Serif CJK SC", "Noto Serif SC", "Source Han Serif SC", "SimSun", "NSimSun", Georgia, serif';

const CJK_CODE_FALLBACK =
  '"SF Mono", Menlo, Consolas, "PingFang SC", "HarmonyOS Sans SC", "Noto Sans CJK SC", "Microsoft YaHei UI", monospace';

const LEGACY_FONT_ALIASES: Readonly<Record<string, string>> = {
  "studio-sans": "Geist",
  "studio-reading": "Geist",
  "studio sans": "Geist",
  "studio reading": "Geist",
  "gs-geist": "Geist",
  "gs geist": "Geist",
  "gs-inter": "Inter",
  "gs inter": "Inter",
  "humanist-sans": "Plus Jakarta Sans",
  "humanist-reading": "Plus Jakarta Sans",
  "rounded-soft": "Plus Jakarta Sans",
  "gs-plus-jakarta-sans": "Plus Jakarta Sans",
  "gs plus jakarta sans": "Plus Jakarta Sans",
  "tech-plex": "IBM Plex Sans",
  "gs-ibm-plex-sans": "IBM Plex Sans",
  "gs ibm plex sans": "IBM Plex Sans",
  "editorial-serif": "Source Serif 4",
  "gs-source-serif-4": "Source Serif 4",
  "gs source serif 4": "Source Serif 4",
  "calligraphic-kai": "Kaiti SC",
  "system-native": "SF Pro Text",
  "studio-mono": "JetBrains Mono",
  "studio-code": "JetBrains Mono",
  "studio mono": "JetBrains Mono",
  "studio code": "JetBrains Mono",
  "jetbrains-mono": "JetBrains Mono",
  "gs-jetbrains-mono": "JetBrains Mono",
  "gs jetbrains mono": "JetBrains Mono",
  "fira-code": "Fira Code",
  "gs-fira-code": "Fira Code",
  "gs fira code": "Fira Code",
  "ibm-plex-mono": "IBM Plex Mono",
  "gs-ibm-plex-mono": "IBM Plex Mono",
  "gs ibm plex mono": "IBM Plex Mono",
  "system-mono": "SF Mono",
  "classic-menlo": "Menlo",
};

const SERIF_NAME_HINT_RE =
  /serif|song|ming|kai|fangsong|baskerville|georgia|times|palatino|didot|cambria|garamond|lora|merriweather|playfair|crimson|bitter|mincho|new york/i;

const LIGATURE_MONO_RE =
  /jetbrains mono|fira code|cascadia code|victor mono|geist mono|iosevka|monaspace|hasklig/i;

export function getDefaultFontForDomain(domain: FontDomain): string {
  if (domain === "code") return DEFAULT_CODE_FONT_FAMILY;
  if (domain === "chat") return DEFAULT_CHAT_FONT_FAMILY;
  return DEFAULT_UI_FONT_FAMILY;
}

export function sanitizeFontFamilyName(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 120) return null;
  if (/[\u0000-\u001f\u007f;{}\\"'<>]/.test(trimmed)) return null;
  return trimmed;
}

/**
 * Migrates legacy preset IDs and "GS ..." aliases to exact real font family names.
 * Any valid real family name (e.g. "PingFang SC", "Menlo", "Inter") passes through unchanged.
 */
export function migrateLegacyFontName(raw: unknown, domain: FontDomain): string {
  const fallback = getDefaultFontForDomain(domain);
  const cleaned = sanitizeFontFamilyName(raw);
  if (!cleaned) return fallback;

  const lower = cleaned.toLowerCase();
  const mapped = LEGACY_FONT_ALIASES[lower];
  if (mapped) {
    return mapped;
  }

  // Generic strip for any historical "GS <Family>" alias
  if (/^gs\s+.+/i.test(cleaned)) {
    const stripped = sanitizeFontFamilyName(cleaned.slice(3));
    if (stripped) return stripped;
  }

  return cleaned;
}

export function buildFontFamilyStack(familyName: string, domain: FontDomain): string {
  const real = migrateLegacyFontName(familyName, domain);
  const quoted = `"${real}"`;
  if (domain === "code") {
    return `${quoted}, ${CJK_CODE_FALLBACK}`;
  }
  if (SERIF_NAME_HINT_RE.test(real)) {
    return `${quoted}, ${CJK_SERIF_FALLBACK}`;
  }
  return `${quoted}, ${CJK_SANS_FALLBACK}`;
}

export function resolveCodeFontFeatures(familyName: string): {
  fontFeatures: string;
  ligatures: "contextual" | "none";
} {
  if (LIGATURE_MONO_RE.test(familyName)) {
    return {
      fontFeatures: '"liga" 1, "calt" 1',
      ligatures: "contextual",
    };
  }
  return {
    fontFeatures: '"liga" 0, "calt" 0',
    ligatures: "none",
  };
}

export const UI_FONT_SIZE_OPTIONS: ReadonlyArray<{
  value: UiFontSizeId;
  label: string;
  px: number;
}> = [
  { value: "compact", label: "紧凑（13px）", px: 13 },
  { value: "default", label: "标准（14px）", px: 14 },
  { value: "comfortable", label: "舒朗（15px）", px: 15 },
];

export const CHAT_FONT_SIZE_OPTIONS: ReadonlyArray<{
  value: number;
  label: string;
}> = [
  { value: 13, label: "13px" },
  { value: 14, label: "14px（默认）" },
  { value: 15, label: "15px" },
  { value: 16, label: "16px" },
  { value: 17, label: "17px" },
  { value: 18, label: "18px" },
];

export const CHAT_LINE_HEIGHT_OPTIONS: ReadonlyArray<{
  value: ChatLineHeightId;
  label: string;
  ratio: number;
}> = [
  { value: "compact", label: "紧凑 1.55", ratio: 1.55 },
  { value: "default", label: "适中 1.72", ratio: 1.72 },
  { value: "relaxed", label: "宽松 1.88", ratio: 1.88 },
];

export const CODE_FONT_SIZE_OPTIONS: ReadonlyArray<{
  value: number;
  label: string;
}> = [
  { value: 11, label: "11px" },
  { value: 12, label: "12px" },
  { value: 13, label: "13px（默认）" },
  { value: 14, label: "14px" },
  { value: 15, label: "15px" },
  { value: 16, label: "16px" },
];

export const CODE_LINE_HEIGHT_OPTIONS: ReadonlyArray<{
  value: CodeLineHeightId;
  label: string;
  ratio: number;
}> = [
  { value: "compact", label: "紧凑 1.48", ratio: 1.48 },
  { value: "default", label: "适中 1.62", ratio: 1.62 },
  { value: "relaxed", label: "宽松 1.78", ratio: 1.78 },
];

export const DEFAULT_STUDIO_TYPOGRAPHY: StudioTypographySettings = {
  uiFont: DEFAULT_UI_FONT_FAMILY,
  uiFontSize: "default",
  chatFont: DEFAULT_CHAT_FONT_FAMILY,
  chatFontSize: DEFAULT_CHAT_FONT_SIZE,
  chatLineHeight: "default",
  codeFont: DEFAULT_CODE_FONT_FAMILY,
  codeFontSize: DEFAULT_CODE_FONT_SIZE,
  codeLineHeight: "default",
};

function clampInt(
  value: unknown,
  min: number,
  max: number,
  fallback: number,
): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return fallback;
  }
  return Math.min(max, Math.max(min, Math.round(value)));
}

export function isUiFontSizeId(value: unknown): value is UiFontSizeId {
  return (
    typeof value === "string" &&
    UI_FONT_SIZE_OPTIONS.some((o) => o.value === value)
  );
}

export function isChatLineHeightId(value: unknown): value is ChatLineHeightId {
  return (
    typeof value === "string" &&
    CHAT_LINE_HEIGHT_OPTIONS.some((o) => o.value === value)
  );
}

export function isCodeLineHeightId(value: unknown): value is CodeLineHeightId {
  return (
    typeof value === "string" &&
    CODE_LINE_HEIGHT_OPTIONS.some((o) => o.value === value)
  );
}

export function normalizeStudioTypography(
  raw: unknown,
): StudioTypographySettings {
  if (!raw || typeof raw !== "object") {
    return { ...DEFAULT_STUDIO_TYPOGRAPHY };
  }
  const obj = raw as Record<string, unknown>;
  return {
    uiFont: migrateLegacyFontName(obj.uiFont, "ui"),
    uiFontSize: isUiFontSizeId(obj.uiFontSize)
      ? obj.uiFontSize
      : DEFAULT_STUDIO_TYPOGRAPHY.uiFontSize,
    chatFont: migrateLegacyFontName(obj.chatFont, "chat"),
    chatFontSize: clampInt(
      obj.chatFontSize,
      MIN_CHAT_FONT_SIZE,
      MAX_CHAT_FONT_SIZE,
      DEFAULT_STUDIO_TYPOGRAPHY.chatFontSize,
    ),
    chatLineHeight: isChatLineHeightId(obj.chatLineHeight)
      ? obj.chatLineHeight
      : DEFAULT_STUDIO_TYPOGRAPHY.chatLineHeight,
    codeFont: migrateLegacyFontName(obj.codeFont, "code"),
    codeFontSize: clampInt(
      obj.codeFontSize,
      MIN_CODE_FONT_SIZE,
      MAX_CODE_FONT_SIZE,
      DEFAULT_STUDIO_TYPOGRAPHY.codeFontSize,
    ),
    codeLineHeight: isCodeLineHeightId(obj.codeLineHeight)
      ? obj.codeLineHeight
      : DEFAULT_STUDIO_TYPOGRAPHY.codeLineHeight,
  };
}

export function isDefaultStudioTypography(
  settings: StudioTypographySettings,
): boolean {
  const normalized = normalizeStudioTypography(settings);
  return (
    normalized.uiFont === DEFAULT_STUDIO_TYPOGRAPHY.uiFont &&
    normalized.uiFontSize === DEFAULT_STUDIO_TYPOGRAPHY.uiFontSize &&
    normalized.chatFont === DEFAULT_STUDIO_TYPOGRAPHY.chatFont &&
    normalized.chatFontSize === DEFAULT_STUDIO_TYPOGRAPHY.chatFontSize &&
    normalized.chatLineHeight === DEFAULT_STUDIO_TYPOGRAPHY.chatLineHeight &&
    normalized.codeFont === DEFAULT_STUDIO_TYPOGRAPHY.codeFont &&
    normalized.codeFontSize === DEFAULT_STUDIO_TYPOGRAPHY.codeFontSize &&
    normalized.codeLineHeight === DEFAULT_STUDIO_TYPOGRAPHY.codeLineHeight
  );
}

export function readInitialStudioTypography(
  storage: Pick<Storage, "getItem"> | null | undefined,
): StudioTypographySettings {
  if (!storage) {
    return { ...DEFAULT_STUDIO_TYPOGRAPHY };
  }
  try {
    const raw = storage.getItem(STUDIO_TYPOGRAPHY_STORAGE_KEY);
    if (!raw) {
      return { ...DEFAULT_STUDIO_TYPOGRAPHY };
    }
    return normalizeStudioTypography(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_STUDIO_TYPOGRAPHY };
  }
}

export function persistStudioTypography(
  storage: Pick<Storage, "setItem"> | null | undefined,
  settings: StudioTypographySettings,
): void {
  if (!storage) {
    return;
  }
  try {
    const normalized = normalizeStudioTypography(settings);
    storage.setItem(STUDIO_TYPOGRAPHY_STORAGE_KEY, JSON.stringify(normalized));
  } catch {
    // ignore storage quota or privacy-mode errors
  }
}

export function resolveStudioTypographyCssVars(
  settings: StudioTypographySettings,
): Record<string, string> {
  const normalized = normalizeStudioTypography(settings);
  const codeFeatures = resolveCodeFontFeatures(normalized.codeFont);

  const uiSizePx =
    UI_FONT_SIZE_OPTIONS.find((o) => o.value === normalized.uiFontSize)?.px ??
    14;
  const chatLineHeightRatio =
    CHAT_LINE_HEIGHT_OPTIONS.find((o) => o.value === normalized.chatLineHeight)
      ?.ratio ?? 1.72;
  const codeLineHeightRatio =
    CODE_LINE_HEIGHT_OPTIONS.find((o) => o.value === normalized.codeLineHeight)
      ?.ratio ?? 1.62;

  return {
    "--gs-font-ui": buildFontFamilyStack(normalized.uiFont, "ui"),
    "--gs-font-ui-features": "normal",
    "--gs-ui-font-size": `${uiSizePx}px`,
    "--gs-font-chat": buildFontFamilyStack(normalized.chatFont, "chat"),
    "--gs-font-chat-features": "normal",
    "--gs-chat-font-size": `${normalized.chatFontSize}px`,
    "--gs-chat-line-height": String(chatLineHeightRatio),
    "--gs-font-mono": buildFontFamilyStack(normalized.codeFont, "code"),
    "--gs-font-mono-features": codeFeatures.fontFeatures,
    "--gs-font-mono-ligatures": codeFeatures.ligatures,
    "--gs-code-font-size": `${normalized.codeFontSize}px`,
    "--gs-code-line-height": String(codeLineHeightRatio),
  };
}

export function applyStudioTypographyAttributes(
  rootElement: HTMLElement | null | undefined,
  settings: StudioTypographySettings,
): void {
  if (!rootElement) {
    return;
  }
  const normalized = normalizeStudioTypography(settings);
  const vars = resolveStudioTypographyCssVars(normalized);
  rootElement.dataset.uiFont = normalized.uiFont;
  rootElement.dataset.uiFontSize = normalized.uiFontSize;
  rootElement.dataset.chatFont = normalized.chatFont;
  rootElement.dataset.codeFont = normalized.codeFont;
  for (const [name, value] of Object.entries(vars)) {
    rootElement.style.setProperty(name, value);
  }
}

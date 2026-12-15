export type UiFontId =
  | "studio-sans"
  | "system-native"
  | "humanist-sans"
  | "tech-plex"
  | "rounded-soft";

export type UiFontSizeId = "compact" | "default" | "comfortable";

export type ChatFontId =
  | "studio-reading"
  | "system-native"
  | "humanist-reading"
  | "editorial-serif"
  | "calligraphic-kai"
  | "tech-plex";

export type ChatLineHeightId = "compact" | "default" | "relaxed";

export type CodeFontId =
  | "jetbrains-mono"
  | "fira-code"
  | "ibm-plex-mono"
  | "system-mono"
  | "classic-menlo";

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

export interface FontPresetDefinition<TId extends string> {
  id: TId;
  label: string;
  hint: string;
  fontFamily: string;
  fontFeatures: string;
  ligatures?: "contextual" | "none";
}

export const STUDIO_TYPOGRAPHY_STORAGE_KEY = "gamestudio_typography_v1";

export const MIN_CHAT_FONT_SIZE = 13;
export const MAX_CHAT_FONT_SIZE = 18;
export const DEFAULT_CHAT_FONT_SIZE = 14;

export const MIN_CODE_FONT_SIZE = 11;
export const MAX_CODE_FONT_SIZE = 16;
export const DEFAULT_CODE_FONT_SIZE = 13;

const CJK_SANS_FALLBACK =
  '"PingFang SC", "Hiragino Sans GB", "HarmonyOS Sans SC", "MiSans", "OPPO Sans", "vivo Sans", "Noto Sans CJK SC", "Noto Sans SC", "Source Han Sans SC", "Microsoft YaHei UI", "Microsoft YaHei", "WenQuanYi Micro Hei", sans-serif';

const CJK_CODE_FALLBACK =
  '"PingFang SC", "HarmonyOS Sans SC", "Noto Sans CJK SC", "Microsoft YaHei UI", monospace';

export const UI_FONT_PRESETS: ReadonlyArray<FontPresetDefinition<UiFontId>> = [
  {
    id: "studio-sans",
    label: "Studio 默认",
    hint: "GS Inter + 现代黑体（推荐）",
    fontFamily: `"GS Inter", "Inter", -apple-system, BlinkMacSystemFont, "SF Pro Text", ${CJK_SANS_FALLBACK}`,
    fontFeatures: '"cv02", "cv03", "cv04", "cv11"',
  },
  {
    id: "system-native",
    label: "系统原生",
    hint: "SF Pro / 苹方 / 鸿蒙 / MiSans",
    fontFamily: `-apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", Roboto, ${CJK_SANS_FALLBACK}`,
    fontFeatures: "normal",
  },
  {
    id: "humanist-sans",
    label: "几何人文",
    hint: "Plus Jakarta Sans + 冬青黑体",
    fontFamily: `"GS Plus Jakarta Sans", "Hiragino Sans GB", "PingFang SC", "HarmonyOS Sans SC", "MiSans", "Noto Sans CJK SC", "Microsoft YaHei UI", sans-serif`,
    fontFeatures: "normal",
  },
  {
    id: "tech-plex",
    label: "精密工程",
    hint: "IBM Plex Sans + 兰亭黑 / 思源黑体",
    fontFamily: `"GS IBM Plex Sans", "Lantinghei SC", "PingFang SC", "Hiragino Sans GB", "HarmonyOS Sans SC", "MiSans", "Noto Sans CJK SC", "Microsoft YaHei UI", sans-serif`,
    fontFeatures: "normal",
  },
  {
    id: "rounded-soft",
    label: "柔和圆体",
    hint: "Jakarta + 圆体 / SF Rounded",
    fontFamily: `"GS Plus Jakarta Sans", "SF Pro Rounded", "Yuanti SC", "Hiragino Maru Gothic ProN", "PingFang SC", "HarmonyOS Sans SC", "MiSans", "Noto Sans CJK SC", "Microsoft YaHei UI", sans-serif`,
    fontFeatures: "normal",
  },
];

export const CHAT_FONT_PRESETS: ReadonlyArray<FontPresetDefinition<ChatFontId>> = [
  {
    id: "studio-reading",
    label: "现代清晰",
    hint: "GS Inter + 现代黑体（推荐）",
    fontFamily: `"GS Inter", "Inter", -apple-system, BlinkMacSystemFont, "SF Pro Text", ${CJK_SANS_FALLBACK}`,
    fontFeatures: '"cv02", "cv03", "cv04", "cv11"',
  },
  {
    id: "system-native",
    label: "系统原生",
    hint: "苹方 / 思源黑体 / 微软雅黑",
    fontFamily: `-apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", Roboto, ${CJK_SANS_FALLBACK}`,
    fontFeatures: "normal",
  },
  {
    id: "humanist-reading",
    label: "温润人文",
    hint: "Plus Jakarta Sans + 冬青黑体",
    fontFamily: `"GS Plus Jakarta Sans", "Hiragino Sans GB", "PingFang SC", "HarmonyOS Sans SC", "MiSans", "Noto Sans CJK SC", "Microsoft YaHei UI", sans-serif`,
    fontFeatures: "normal",
  },
  {
    id: "editorial-serif",
    label: "书卷宋体",
    hint: "Source Serif 4 + 宋体 / 思源宋体",
    fontFamily: `"GS Source Serif 4", "Songti SC", "STSong", "Noto Serif CJK SC", "Noto Serif SC", "Source Han Serif SC", "SimSun", "NSimSun", Georgia, serif`,
    fontFeatures: "normal",
  },
  {
    id: "calligraphic-kai",
    label: "文雅楷体",
    hint: "Source Serif 4 + 楷体 / 霞鹜文楷",
    fontFamily: `"GS Source Serif 4", "LXGW WenKai", "Kaiti SC", "STKaiti", "BiauKai", "KaiTi", "FangSong", "Songti SC", "Noto Serif CJK SC", serif`,
    fontFeatures: "normal",
  },
  {
    id: "tech-plex",
    label: "精密工程",
    hint: "IBM Plex Sans + 思源黑体",
    fontFamily: `"GS IBM Plex Sans", "Lantinghei SC", "PingFang SC", "Hiragino Sans GB", "HarmonyOS Sans SC", "MiSans", "Noto Sans CJK SC", "Microsoft YaHei UI", sans-serif`,
    fontFeatures: "normal",
  },
];

export const CODE_FONT_PRESETS: ReadonlyArray<FontPresetDefinition<CodeFontId>> = [
  {
    id: "jetbrains-mono",
    label: "JetBrains Mono",
    hint: "推荐等宽 · 易辨 0/O 与编程连字",
    fontFamily: `"GS JetBrains Mono", "JetBrains Mono", "SF Mono", Menlo, Consolas, ${CJK_CODE_FALLBACK}`,
    fontFeatures: '"liga" 1, "calt" 1',
    ligatures: "contextual",
  },
  {
    id: "fira-code",
    label: "Fira Code",
    hint: "清晰连字 · 箭头与运算符高亮流畅",
    fontFamily: `"GS Fira Code", "Fira Code", "SF Mono", Menlo, Consolas, ${CJK_CODE_FALLBACK}`,
    fontFeatures: '"liga" 1, "calt" 1',
    ligatures: "contextual",
  },
  {
    id: "ibm-plex-mono",
    label: "IBM Plex Mono",
    hint: "清爽工程感 · 无连字精确对齐",
    fontFamily: `"GS IBM Plex Mono", "IBM Plex Mono", "SF Mono", Menlo, Consolas, ${CJK_CODE_FALLBACK}`,
    fontFeatures: '"liga" 0, "calt" 0',
    ligatures: "none",
  },
  {
    id: "system-mono",
    label: "系统原生等宽",
    hint: "SF Mono / Menlo / Consolas / Roboto Mono",
    fontFamily: `ui-monospace, "SF Mono", SFMono-Regular, Menlo, Monaco, Consolas, "HarmonyOS Sans Mono", "Roboto Mono", ${CJK_CODE_FALLBACK}`,
    fontFeatures: '"liga" 0, "calt" 0',
    ligatures: "none",
  },
  {
    id: "classic-menlo",
    label: "经典终端",
    hint: "Menlo / Monaco / PT Mono / Courier",
    fontFamily: `Menlo, Monaco, "PT Mono", Consolas, "Courier New", ${CJK_CODE_FALLBACK}`,
    fontFeatures: '"liga" 0, "calt" 0',
    ligatures: "none",
  },
];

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
  uiFont: "studio-sans",
  uiFontSize: "default",
  chatFont: "studio-reading",
  chatFontSize: DEFAULT_CHAT_FONT_SIZE,
  chatLineHeight: "default",
  codeFont: "jetbrains-mono",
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

export function getUiFontPreset(id: UiFontId): FontPresetDefinition<UiFontId> {
  return UI_FONT_PRESETS.find((p) => p.id === id) ?? UI_FONT_PRESETS[0]!;
}

export function getChatFontPreset(
  id: ChatFontId,
): FontPresetDefinition<ChatFontId> {
  return CHAT_FONT_PRESETS.find((p) => p.id === id) ?? CHAT_FONT_PRESETS[0]!;
}

export function getCodeFontPreset(
  id: CodeFontId,
): FontPresetDefinition<CodeFontId> {
  return CODE_FONT_PRESETS.find((p) => p.id === id) ?? CODE_FONT_PRESETS[0]!;
}

export function isUiFontId(value: unknown): value is UiFontId {
  return typeof value === "string" && UI_FONT_PRESETS.some((p) => p.id === value);
}

export function isUiFontSizeId(value: unknown): value is UiFontSizeId {
  return (
    typeof value === "string" &&
    UI_FONT_SIZE_OPTIONS.some((o) => o.value === value)
  );
}

export function isChatFontId(value: unknown): value is ChatFontId {
  return (
    typeof value === "string" && CHAT_FONT_PRESETS.some((p) => p.id === value)
  );
}

export function isChatLineHeightId(value: unknown): value is ChatLineHeightId {
  return (
    typeof value === "string" &&
    CHAT_LINE_HEIGHT_OPTIONS.some((o) => o.value === value)
  );
}

export function isCodeFontId(value: unknown): value is CodeFontId {
  return (
    typeof value === "string" && CODE_FONT_PRESETS.some((p) => p.id === value)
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
    uiFont: isUiFontId(obj.uiFont)
      ? obj.uiFont
      : DEFAULT_STUDIO_TYPOGRAPHY.uiFont,
    uiFontSize: isUiFontSizeId(obj.uiFontSize)
      ? obj.uiFontSize
      : DEFAULT_STUDIO_TYPOGRAPHY.uiFontSize,
    chatFont: isChatFontId(obj.chatFont)
      ? obj.chatFont
      : DEFAULT_STUDIO_TYPOGRAPHY.chatFont,
    chatFontSize: clampInt(
      obj.chatFontSize,
      MIN_CHAT_FONT_SIZE,
      MAX_CHAT_FONT_SIZE,
      DEFAULT_STUDIO_TYPOGRAPHY.chatFontSize,
    ),
    chatLineHeight: isChatLineHeightId(obj.chatLineHeight)
      ? obj.chatLineHeight
      : DEFAULT_STUDIO_TYPOGRAPHY.chatLineHeight,
    codeFont: isCodeFontId(obj.codeFont)
      ? obj.codeFont
      : DEFAULT_STUDIO_TYPOGRAPHY.codeFont,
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
  return (
    settings.uiFont === DEFAULT_STUDIO_TYPOGRAPHY.uiFont &&
    settings.uiFontSize === DEFAULT_STUDIO_TYPOGRAPHY.uiFontSize &&
    settings.chatFont === DEFAULT_STUDIO_TYPOGRAPHY.chatFont &&
    settings.chatFontSize === DEFAULT_STUDIO_TYPOGRAPHY.chatFontSize &&
    settings.chatLineHeight === DEFAULT_STUDIO_TYPOGRAPHY.chatLineHeight &&
    settings.codeFont === DEFAULT_STUDIO_TYPOGRAPHY.codeFont &&
    settings.codeFontSize === DEFAULT_STUDIO_TYPOGRAPHY.codeFontSize &&
    settings.codeLineHeight === DEFAULT_STUDIO_TYPOGRAPHY.codeLineHeight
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
  const uiPreset = getUiFontPreset(normalized.uiFont);
  const chatPreset = getChatFontPreset(normalized.chatFont);
  const codePreset = getCodeFontPreset(normalized.codeFont);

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
    "--gs-font-ui": uiPreset.fontFamily,
    "--gs-font-ui-features": uiPreset.fontFeatures,
    "--gs-ui-font-size": `${uiSizePx}px`,
    "--gs-font-chat": chatPreset.fontFamily,
    "--gs-font-chat-features": chatPreset.fontFeatures,
    "--gs-chat-font-size": `${normalized.chatFontSize}px`,
    "--gs-chat-line-height": String(chatLineHeightRatio),
    "--gs-font-mono": codePreset.fontFamily,
    "--gs-font-mono-features": codePreset.fontFeatures,
    "--gs-font-mono-ligatures": codePreset.ligatures ?? "none",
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

import type { SystemFontEntry } from "@gamestudio/protocol";
import { api } from "./api";
import { getCapacitorPlatform, isCapacitorRuntime } from "./runtime";
import type { FontDomain } from "./typography";

export interface CatalogFontEntry {
  family: string;
  source: "open_source" | "system";
  category: "sans" | "serif" | "display" | "mono";
  monospace: boolean;
}

export interface FontOptionGroup {
  id: string;
  label: string;
  options: CatalogFontEntry[];
}

/**
 * 38 self-hosted SIL OFL open-source font families (exact real names, zero aliases).
 * Every entry matches an @font-face declaration in apps/web/src/styles/fonts.css.
 */
export const OPEN_SOURCE_FONT_CATALOG: ReadonlyArray<CatalogFontEntry> = [
  // Sans (18)
  { family: "Geist", source: "open_source", category: "sans", monospace: false },
  { family: "Inter", source: "open_source", category: "sans", monospace: false },
  { family: "Plus Jakarta Sans", source: "open_source", category: "sans", monospace: false },
  { family: "IBM Plex Sans", source: "open_source", category: "sans", monospace: false },
  { family: "Roboto", source: "open_source", category: "sans", monospace: false },
  { family: "Open Sans", source: "open_source", category: "sans", monospace: false },
  { family: "Lato", source: "open_source", category: "sans", monospace: false },
  { family: "Montserrat", source: "open_source", category: "sans", monospace: false },
  { family: "Poppins", source: "open_source", category: "sans", monospace: false },
  { family: "DM Sans", source: "open_source", category: "sans", monospace: false },
  { family: "Manrope", source: "open_source", category: "sans", monospace: false },
  { family: "Space Grotesk", source: "open_source", category: "sans", monospace: false },
  { family: "Work Sans", source: "open_source", category: "sans", monospace: false },
  { family: "Nunito", source: "open_source", category: "sans", monospace: false },
  { family: "Raleway", source: "open_source", category: "sans", monospace: false },
  { family: "Source Sans 3", source: "open_source", category: "sans", monospace: false },
  { family: "Outfit", source: "open_source", category: "sans", monospace: false },
  { family: "Rubik", source: "open_source", category: "sans", monospace: false },
  // Serif (8)
  { family: "Source Serif 4", source: "open_source", category: "serif", monospace: false },
  { family: "Merriweather", source: "open_source", category: "serif", monospace: false },
  { family: "Lora", source: "open_source", category: "serif", monospace: false },
  { family: "Playfair Display", source: "open_source", category: "serif", monospace: false },
  { family: "Libre Baskerville", source: "open_source", category: "serif", monospace: false },
  { family: "Crimson Pro", source: "open_source", category: "serif", monospace: false },
  { family: "Noto Serif", source: "open_source", category: "serif", monospace: false },
  { family: "Bitter", source: "open_source", category: "serif", monospace: false },
  // Script / Display (1)
  { family: "Caveat", source: "open_source", category: "display", monospace: false },
  // Monospace (11)
  { family: "JetBrains Mono", source: "open_source", category: "mono", monospace: true },
  { family: "Fira Code", source: "open_source", category: "mono", monospace: true },
  { family: "IBM Plex Mono", source: "open_source", category: "mono", monospace: true },
  { family: "Geist Mono", source: "open_source", category: "mono", monospace: true },
  { family: "Source Code Pro", source: "open_source", category: "mono", monospace: true },
  { family: "Inconsolata", source: "open_source", category: "mono", monospace: true },
  { family: "Space Mono", source: "open_source", category: "mono", monospace: true },
  { family: "Roboto Mono", source: "open_source", category: "mono", monospace: true },
  { family: "Cascadia Code", source: "open_source", category: "mono", monospace: true },
  { family: "Victor Mono", source: "open_source", category: "mono", monospace: true },
  { family: "Ubuntu Mono", source: "open_source", category: "mono", monospace: true },
];

const SERIF_HINT_RE =
  /serif|song|ming|kai|fangsong|baskerville|georgia|times|palatino|didot|cambria|garamond|mincho|new york/i;

function classifySystemFont(entry: SystemFontEntry): CatalogFontEntry {
  if (entry.monospace) {
    return {
      family: entry.family,
      source: "system",
      category: "mono",
      monospace: true,
    };
  }
  return {
    family: entry.family,
    source: "system",
    category: SERIF_HINT_RE.test(entry.family) ? "serif" : "sans",
    monospace: false,
  };
}

/** Fallback system fonts used when the backend endpoint is unreachable (e.g. offline browser/tests). */
export const CURATED_SYSTEM_FALLBACK_FONTS: ReadonlyArray<CatalogFontEntry> = [
  "PingFang SC",
  "Hiragino Sans GB",
  "Heiti SC",
  "Songti SC",
  "Kaiti SC",
  "Yuanti SC",
  "Lantinghei SC",
  "STHeiti",
  "STSong",
  "STFangsong",
  "STKaiti",
  "SF Pro Text",
  "SF Pro Display",
  "SF Pro Rounded",
  "New York",
  "Helvetica Neue",
  "Helvetica",
  "Arial",
  "Avenir Next",
  "Avenir",
  "Optima",
  "Gill Sans",
  "Futura",
  "Georgia",
  "Times New Roman",
  "Baskerville",
  "Palatino",
  "Didot",
  "Segoe UI",
  "Microsoft YaHei UI",
  "Microsoft YaHei",
  "SimSun",
  "KaiTi",
  "FangSong",
  "Verdana",
  "Tahoma",
  "Trebuchet MS",
  "Calibri",
  "Cambria",
  "Noto Sans CJK SC",
  "Noto Serif CJK SC",
  "HarmonyOS Sans SC",
  "MiSans",
  "LXGW WenKai",
  "Ubuntu",
  "DejaVu Sans",
  "Liberation Sans",
]
  .map((family) => classifySystemFont({ family, monospace: false }))
  .concat(
    [
      "SF Mono",
      "Menlo",
      "Monaco",
      "PT Mono",
      "Andale Mono",
      "Courier New",
      "Consolas",
      "Cascadia Mono",
      "Lucida Console",
      "DejaVu Sans Mono",
      "Liberation Mono",
    ].map((family) => classifySystemFont({ family, monospace: true })),
  );

/** Curated iOS / iPadOS WKWebView built-in system fonts (non-overlapping with 38 bundled OFL fonts). */
export const IOS_SYSTEM_FONTS: ReadonlyArray<CatalogFontEntry> = [
  "PingFang SC",
  "Hiragino Sans",
  "Heiti SC",
  "Songti SC",
  "Kaiti SC",
  "SF Pro Text",
  "SF Pro Display",
  "SF Pro Rounded",
  "New York",
  "Helvetica Neue",
  "Helvetica",
  "Avenir Next",
  "Avenir",
  "Georgia",
  "Times New Roman",
  "Baskerville",
  "Palatino",
  "Optima",
  "Futura",
  "Gill Sans",
]
  .map((family) => classifySystemFont({ family, monospace: false }))
  .concat(
    ["SF Mono", "Menlo", "Courier New", "Courier"].map((family) =>
      classifySystemFont({ family, monospace: true }),
    ),
  );

/** Curated Android WebView built-in system fonts (non-overlapping with 38 bundled OFL fonts). */
export const ANDROID_SYSTEM_FONTS: ReadonlyArray<CatalogFontEntry> = [
  "Noto Sans CJK SC",
  "Noto Serif CJK SC",
  "Noto Sans SC",
  "Noto Serif SC",
  "Source Han Sans SC",
  "HarmonyOS Sans SC",
  "MiSans",
  "Droid Sans",
  "Droid Serif",
  "Roboto Condensed",
  "Roboto Slab",
]
  .map((family) => classifySystemFont({ family, monospace: false }))
  .concat(
    ["Droid Sans Mono", "Cutive Mono", "Noto Sans Mono"].map((family) =>
      classifySystemFont({ family, monospace: true }),
    ),
  );

export function getMobilePlatformSystemFonts(
  platform: "android" | "ios",
): CatalogFontEntry[] {
  return platform === "ios" ? [...IOS_SYSTEM_FONTS] : [...ANDROID_SYSTEM_FONTS];
}

const PINNED_SYSTEM_UI_ORDER = [
  "pingfang sc",
  "sf pro text",
  "sf pro display",
  "sf pro rounded",
  "noto sans cjk sc",
  "noto serif cjk sc",
  "noto sans sc",
  "hiragino sans gb",
  "heiti sc",
  "songti sc",
  "kaiti sc",
  "yuanti sc",
  "lantinghei sc",
  "stheiti",
  "stsong",
  "stfangsong",
  "helvetica neue",
  "arial",
  "avenir next",
  "georgia",
  "times new roman",
  "segoe ui",
  "microsoft yahei ui",
  "microsoft yahei",
  "harmonyos sans sc",
  "misans",
  "lxgw wenkai",
];

const PINNED_SYSTEM_MONO_ORDER = [
  "sf mono",
  "menlo",
  "monaco",
  "droid sans mono",
  "noto sans mono",
  "consolas",
  "cascadia mono",
  "courier new",
  "pt mono",
  "andale mono",
  "lucida console",
  "dejavu sans mono",
  "liberation mono",
];

function sortByPinnedThenAlpha(
  list: CatalogFontEntry[],
  pinnedOrder: ReadonlyArray<string>,
): CatalogFontEntry[] {
  const rank = new Map(pinnedOrder.map((name, idx) => [name, idx]));
  return [...list].sort((a, b) => {
    const ra = rank.get(a.family.toLowerCase());
    const rb = rank.get(b.family.toLowerCase());
    if (ra !== undefined && rb !== undefined) return ra - rb;
    if (ra !== undefined) return -1;
    if (rb !== undefined) return 1;
    return a.family.localeCompare(b.family, "en", { sensitivity: "base" });
  });
}

let cachedSystemFonts: CatalogFontEntry[] | null = null;
let inFlightSystemFonts: Promise<CatalogFontEntry[]> | null = null;

export function resetRuntimeSystemFontsCacheForTests(): void {
  cachedSystemFonts = null;
  inFlightSystemFonts = null;
}

export async function loadRuntimeSystemFonts(
  forceRefresh = false,
): Promise<CatalogFontEntry[]> {
  if (isCapacitorRuntime()) {
    const platform = getCapacitorPlatform() === "ios" ? "ios" : "android";
    return getMobilePlatformSystemFonts(platform);
  }
  if (!forceRefresh && cachedSystemFonts) {
    return cachedSystemFonts;
  }
  if (!forceRefresh && inFlightSystemFonts) {
    return inFlightSystemFonts;
  }

  const req = (async () => {
    try {
      const res = await api.getSystemFonts(forceRefresh);
      if (res && Array.isArray(res.fonts) && res.fonts.length > 0) {
        const mapped = res.fonts
          .filter(
            (item): item is SystemFontEntry =>
              Boolean(item) && typeof item.family === "string" && item.family.trim().length > 0,
          )
          .map((item) =>
            classifySystemFont({
              family: item.family.trim(),
              monospace: Boolean(item.monospace),
            }),
          );
        if (mapped.length > 0) {
          cachedSystemFonts = mapped;
          return mapped;
        }
      }
    } catch {
      // Fallback cleanly when offline or running in environments without backend route
    }
    cachedSystemFonts = [...CURATED_SYSTEM_FALLBACK_FONTS];
    return cachedSystemFonts;
  })();

  inFlightSystemFonts = req;
  try {
    return await req;
  } finally {
    if (inFlightSystemFonts === req) {
      inFlightSystemFonts = null;
    }
  }
}

export function buildGroupedFontOptions(
  domain: FontDomain,
  systemFonts: ReadonlyArray<CatalogFontEntry>,
  currentValue?: string,
): FontOptionGroup[] {
  const openSourceLower = new Set(
    OPEN_SOURCE_FONT_CATALOG.map((f) => f.family.toLowerCase()),
  );
  const seenLower = new Set<string>(openSourceLower);

  const dedupedSystem: CatalogFontEntry[] = [];
  for (const item of systemFonts) {
    const key = item.family.toLowerCase();
    if (seenLower.has(key)) continue;
    seenLower.add(key);
    dedupedSystem.push(item);
  }

  const groups: FontOptionGroup[] = [];

  if (domain === "code") {
    const openMono = OPEN_SOURCE_FONT_CATALOG.filter((f) => f.monospace);
    const openOther = OPEN_SOURCE_FONT_CATALOG.filter((f) => !f.monospace);
    const sysMono = sortByPinnedThenAlpha(
      dedupedSystem.filter((f) => f.monospace),
      PINNED_SYSTEM_MONO_ORDER,
    );
    const sysOther = sortByPinnedThenAlpha(
      dedupedSystem.filter((f) => !f.monospace),
      PINNED_SYSTEM_UI_ORDER,
    );

    if (openMono.length > 0) {
      groups.push({ id: "open-mono", label: "开源等宽字体", options: openMono });
    }
    if (sysMono.length > 0) {
      groups.push({ id: "system-mono", label: "系统等宽字体", options: sysMono });
    }
    if (openOther.length > 0) {
      groups.push({ id: "open-other", label: "其他开源字体", options: openOther });
    }
    if (sysOther.length > 0) {
      groups.push({ id: "system-other", label: "其他系统字体", options: sysOther });
    }
  } else {
    const openSorted =
      domain === "chat"
        ? [
            ...OPEN_SOURCE_FONT_CATALOG.filter((f) => f.category === "sans"),
            ...OPEN_SOURCE_FONT_CATALOG.filter((f) => f.category === "serif"),
            ...OPEN_SOURCE_FONT_CATALOG.filter((f) => f.category === "display"),
            ...OPEN_SOURCE_FONT_CATALOG.filter((f) => f.category === "mono"),
          ]
        : [
            ...OPEN_SOURCE_FONT_CATALOG.filter((f) => f.category === "sans"),
            ...OPEN_SOURCE_FONT_CATALOG.filter((f) => f.category === "serif"),
            ...OPEN_SOURCE_FONT_CATALOG.filter((f) => f.category === "mono"),
            ...OPEN_SOURCE_FONT_CATALOG.filter((f) => f.category === "display"),
          ];
    const sysSorted = sortByPinnedThenAlpha(dedupedSystem, PINNED_SYSTEM_UI_ORDER);

    groups.push({ id: "open-source", label: "开源字体", options: openSorted });
    if (sysSorted.length > 0) {
      groups.push({ id: "system", label: "系统字体", options: sysSorted });
    }
  }

  // Preserve any custom/migrated persisted family even before OS list finishes loading
  const cleanCurrent = currentValue?.trim();
  if (cleanCurrent && !seenLower.has(cleanCurrent.toLowerCase())) {
    const preserved = classifySystemFont({
      family: cleanCurrent,
      monospace: domain === "code",
    });
    groups.push({
      id: "current",
      label: "当前已选",
      options: [preserved],
    });
  }

  return groups;
}

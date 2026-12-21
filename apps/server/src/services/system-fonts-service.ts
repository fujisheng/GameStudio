import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { SystemFontEntry, SystemFontsResponse } from "@gamestudio/protocol";

const defaultExecFileAsync = promisify(execFile);

const CACHE_TTL_MS = 10 * 60 * 1000;
const MAX_BUFFER_BYTES = 4 * 1024 * 1024;

export interface ExecFileResult {
  stdout: string;
  stderr?: string;
}

export type ExecFileLike = (
  file: string,
  args: readonly string[],
  options: { timeout: number; maxBuffer: number; windowsHide?: boolean },
) => Promise<ExecFileResult>;

export interface SystemFontsServiceOptions {
  platform?: NodeJS.Platform;
  execFileAsync?: ExecFileLike;
  now?: () => number;
  cacheTtlMs?: number;
}

/** Curated cross-platform system font fallback list (real family names only). */
export const CURATED_SYSTEM_FONT_FALLBACK: ReadonlyArray<SystemFontEntry> = [
  // CJK & macOS / Windows / Linux common UI & reading families
  { family: "PingFang SC", monospace: false },
  { family: "PingFang TC", monospace: false },
  { family: "PingFang HK", monospace: false },
  { family: "Hiragino Sans GB", monospace: false },
  { family: "Heiti SC", monospace: false },
  { family: "Songti SC", monospace: false },
  { family: "Kaiti SC", monospace: false },
  { family: "Yuanti SC", monospace: false },
  { family: "Lantinghei SC", monospace: false },
  { family: "STHeiti", monospace: false },
  { family: "STSong", monospace: false },
  { family: "STFangsong", monospace: false },
  { family: "STKaiti", monospace: false },
  { family: "SF Pro Text", monospace: false },
  { family: "SF Pro Display", monospace: false },
  { family: "SF Pro Rounded", monospace: false },
  { family: "New York", monospace: false },
  { family: "Helvetica Neue", monospace: false },
  { family: "Helvetica", monospace: false },
  { family: "Arial", monospace: false },
  { family: "Avenir Next", monospace: false },
  { family: "Avenir", monospace: false },
  { family: "Optima", monospace: false },
  { family: "Gill Sans", monospace: false },
  { family: "Futura", monospace: false },
  { family: "Georgia", monospace: false },
  { family: "Times New Roman", monospace: false },
  { family: "Baskerville", monospace: false },
  { family: "Palatino", monospace: false },
  { family: "Didot", monospace: false },
  { family: "American Typewriter", monospace: false },
  { family: "Segoe UI", monospace: false },
  { family: "Microsoft YaHei UI", monospace: false },
  { family: "Microsoft YaHei", monospace: false },
  { family: "SimSun", monospace: false },
  { family: "KaiTi", monospace: false },
  { family: "FangSong", monospace: false },
  { family: "Verdana", monospace: false },
  { family: "Tahoma", monospace: false },
  { family: "Trebuchet MS", monospace: false },
  { family: "Calibri", monospace: false },
  { family: "Cambria", monospace: false },
  { family: "Noto Sans CJK SC", monospace: false },
  { family: "Noto Serif CJK SC", monospace: false },
  { family: "HarmonyOS Sans SC", monospace: false },
  { family: "MiSans", monospace: false },
  { family: "LXGW WenKai", monospace: false },
  { family: "Ubuntu", monospace: false },
  { family: "DejaVu Sans", monospace: false },
  { family: "DejaVu Serif", monospace: false },
  { family: "Liberation Sans", monospace: false },
  { family: "Liberation Serif", monospace: false },
  // System monospace families
  { family: "SF Mono", monospace: true },
  { family: "Menlo", monospace: true },
  { family: "Monaco", monospace: true },
  { family: "PT Mono", monospace: true },
  { family: "Andale Mono", monospace: true },
  { family: "Courier New", monospace: true },
  { family: "Consolas", monospace: true },
  { family: "Cascadia Code", monospace: true },
  { family: "Cascadia Mono", monospace: true },
  { family: "Lucida Console", monospace: true },
  { family: "DejaVu Sans Mono", monospace: true },
  { family: "Liberation Mono", monospace: true },
];

/** Apple UI system fonts exposed by macOS WebKit/Chromium even though NSFontManager hides dot-prefixed entries. */
const MACOS_IMPLICIT_SYSTEM_FONTS: ReadonlyArray<SystemFontEntry> = [
  { family: "SF Pro Text", monospace: false },
  { family: "SF Pro Display", monospace: false },
  { family: "SF Pro Rounded", monospace: false },
  { family: "SF Mono", monospace: true },
  { family: "New York", monospace: false },
];

const KNOWN_MONOSPACE_FAMILIES = new Set(
  [
    "sf mono",
    "menlo",
    "monaco",
    "courier new",
    "courier",
    "pt mono",
    "andale mono",
    "consolas",
    "cascadia code",
    "cascadia mono",
    "lucida console",
    "dejavu sans mono",
    "liberation mono",
    "ubuntu mono",
    "noto sans mono",
    "roboto mono",
    "jetbrains mono",
    "fira code",
    "ibm plex mono",
    "source code pro",
    "inconsolata",
    "space mono",
    "victor mono",
    "hack",
    "iosevka",
    "geist mono",
    "sarasa mono",
    "maple mono",
    "meslo",
    "operator mono",
    "input mono",
    "fantasque",
  ].map((s) => s.toLowerCase()),
);

/** CJK/legacy fonts whose OS fixed-pitch trait produces false positives for code editing. */
const MONOSPACE_FALSE_POSITIVES = new Set(
  [
    "lantinghei tc",
    "lantinghei sc",
    "pcmyungjo",
    "biz udmincho",
    "biz udgothic",
    "nsimsun",
    "osaka",
  ].map((s) => s.toLowerCase()),
);

export function isLikelyMonospaceFamily(
  family: string,
  osReportedFixed = false,
): boolean {
  const lower = family.trim().toLowerCase();
  if (!lower) return false;
  if (MONOSPACE_FALSE_POSITIVES.has(lower)) return false;
  if (KNOWN_MONOSPACE_FAMILIES.has(lower)) return true;
  if (/\bmono\b|monospace|nerdfont|nerd font|courier|consolas|menlo|monaco|code pro|fira code|cascadia|iosevka|meslo|hack\b/i.test(lower)) {
    return true;
  }
  return osReportedFixed;
}

export function sanitizeAndDedupeSystemFonts(
  rawEntries: ReadonlyArray<{ family: string; monospace?: boolean }>,
): SystemFontEntry[] {
  const byLower = new Map<string, SystemFontEntry>();
  for (const entry of rawEntries) {
    const family = typeof entry.family === "string" ? entry.family.trim() : "";
    if (!family || family.length > 160) continue;
    // Skip internal OS hidden fonts (.), hash variants (#), and vertical CJK aliases (@)
    if (family.startsWith(".") || family.startsWith("#") || family.startsWith("@")) {
      continue;
    }
    if (/[\u0000-\u001f\u007f;{}\\"'<>]/.test(family)) {
      continue;
    }
    const key = family.toLowerCase();
    const monospace = isLikelyMonospaceFamily(family, Boolean(entry.monospace));
    const existing = byLower.get(key);
    if (existing) {
      if (monospace && !existing.monospace) {
        byLower.set(key, { family: existing.family, monospace: true });
      }
      continue;
    }
    byLower.set(key, { family, monospace });
  }
  return Array.from(byLower.values()).sort((a, b) =>
    a.family.localeCompare(b.family, "en", { sensitivity: "base" }),
  );
}

export function parseMacOsJxaFontsOutput(stdout: string): SystemFontEntry[] {
  const trimmed = stdout.trim();
  if (!trimmed) return [];
  const parsed = JSON.parse(trimmed) as {
    families?: unknown;
    monoFamilies?: unknown;
  };
  const families = Array.isArray(parsed.families)
    ? parsed.families.filter((f): f is string => typeof f === "string")
    : [];
  const monoSet = new Set(
    Array.isArray(parsed.monoFamilies)
      ? parsed.monoFamilies
          .filter((f): f is string => typeof f === "string")
          .map((f) => f.trim().toLowerCase())
      : [],
  );
  if (families.length === 0) return [];
  const combined: Array<{ family: string; monospace: boolean }> = [
    ...families.map((family) => ({
      family,
      monospace: monoSet.has(family.trim().toLowerCase()),
    })),
    ...MACOS_IMPLICIT_SYSTEM_FONTS,
  ];
  return sanitizeAndDedupeSystemFonts(combined);
}

export function parseWindowsFontLinesOutput(stdout: string): SystemFontEntry[] {
  const lines = stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      // Registry fallback may include "(TrueType)" / "(OpenType)" suffixes
      return line
        .replace(/\s*\((?:TrueType|OpenType|All res)\)\s*$/i, "")
        .split(/\s*&\s*/)[0]!
        .trim();
    })
    .filter(Boolean);
  return sanitizeAndDedupeSystemFonts(
    lines.map((family) => ({ family, monospace: false })),
  );
}

export function parseFcListOutput(stdout: string): SystemFontEntry[] {
  const entries: Array<{ family: string; monospace: boolean }> = [];
  for (const rawLine of stdout.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const colonIdx = line.indexOf(":");
    const familyPart = colonIdx >= 0 ? line.slice(0, colonIdx) : line;
    const propsPart = colonIdx >= 0 ? line.slice(colonIdx + 1) : "";
    const isFixed = /spacing\s*=\s*(?:100|110)\b/i.test(propsPart);
    for (const fam of familyPart.split(",")) {
      const clean = fam.trim();
      if (clean) {
        entries.push({ family: clean, monospace: isFixed });
      }
    }
  }
  return sanitizeAndDedupeSystemFonts(entries);
}

const MACOS_JXA_SCRIPT = [
  'ObjC.import("AppKit");',
  "const fm = $.NSFontManager.sharedFontManager;",
  "const fams = ObjC.deepUnwrap(fm.availableFontFamilies) || [];",
  "const fixedNames = ObjC.deepUnwrap(fm.availableFontNamesWithTraits($.NSFixedPitchFontMask)) || [];",
  "const monoSet = {};",
  "for (const ps of fixedNames) {",
  "  const f = $.NSFont.fontWithNameSize(ps, 12);",
  "  if (f && !f.isNil()) {",
  "    const fn = ObjC.unwrap(f.familyName);",
  "    if (fn) monoSet[String(fn)] = true;",
  "  }",
  "}",
  "JSON.stringify({ families: fams, monoFamilies: Object.keys(monoSet) });",
].join(" ");

const WINDOWS_PS_SCRIPT =
  "try { Add-Type -AssemblyName System.Drawing -ErrorAction Stop; (New-Object System.Drawing.Text.InstalledFontCollection).Families | ForEach-Object { $_.Name } } catch { (Get-ItemProperty 'HKLM:\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Fonts').PSObject.Properties | Where-Object { $_.Name -notlike 'PS*' } | ForEach-Object { $_.Name } }";

export class SystemFontsService {
  private readonly platform: NodeJS.Platform;
  private readonly execFileAsync: ExecFileLike;
  private readonly now: () => number;
  private readonly cacheTtlMs: number;
  private cache: SystemFontsResponse | null = null;
  private inFlight: Promise<SystemFontsResponse> | null = null;

  constructor(options?: SystemFontsServiceOptions) {
    this.platform = options?.platform ?? process.platform;
    this.execFileAsync =
      options?.execFileAsync ??
      ((file, args, opts) => defaultExecFileAsync(file, [...args], opts));
    this.now = options?.now ?? (() => Date.now());
    this.cacheTtlMs = options?.cacheTtlMs ?? CACHE_TTL_MS;
  }

  async listSystemFonts(forceRefresh = false): Promise<SystemFontsResponse> {
    const nowMs = this.now();
    if (
      !forceRefresh &&
      this.cache &&
      nowMs - this.cache.cachedAt < this.cacheTtlMs
    ) {
      return this.cache;
    }
    if (!forceRefresh && this.inFlight) {
      return this.inFlight;
    }

    const promise = this.detectSystemFonts().then((result) => {
      this.cache = result;
      this.inFlight = null;
      return result;
    });
    this.inFlight = promise;
    return promise;
  }

  private async detectSystemFonts(): Promise<SystemFontsResponse> {
    const cachedAt = this.now();
    try {
      if (this.platform === "darwin") {
        const { stdout } = await this.execFileAsync(
          "osascript",
          ["-l", "JavaScript", "-e", MACOS_JXA_SCRIPT],
          { timeout: 4000, maxBuffer: MAX_BUFFER_BYTES, windowsHide: true },
        );
        const fonts = parseMacOsJxaFontsOutput(stdout);
        if (fonts.length > 0) {
          return { platform: this.platform, source: "os_native", fonts, cachedAt };
        }
      } else if (this.platform === "win32") {
        const { stdout } = await this.execFileAsync(
          "powershell",
          ["-NoProfile", "-NonInteractive", "-Command", WINDOWS_PS_SCRIPT],
          { timeout: 5000, maxBuffer: MAX_BUFFER_BYTES, windowsHide: true },
        );
        const fonts = parseWindowsFontLinesOutput(stdout);
        if (fonts.length > 0) {
          return { platform: this.platform, source: "os_native", fonts, cachedAt };
        }
      }
    } catch {
      // Fall through to fc-list or curated fallback
    }

    if (this.platform !== "win32") {
      try {
        const { stdout } = await this.execFileAsync(
          "fc-list",
          [":", "family", "spacing"],
          { timeout: 4000, maxBuffer: MAX_BUFFER_BYTES, windowsHide: true },
        );
        const fonts = parseFcListOutput(stdout);
        if (fonts.length > 0) {
          return { platform: this.platform, source: "os_native", fonts, cachedAt };
        }
      } catch {
        // Fall through to curated fallback
      }
    }

    return {
      platform: this.platform,
      source: "fallback",
      fonts: sanitizeAndDedupeSystemFonts(CURATED_SYSTEM_FONT_FALLBACK),
      cachedAt,
    };
  }
}

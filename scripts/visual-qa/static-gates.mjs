/**
 * Static source-text scanner for UI v3/v8/R1-R7 iron laws.
 */
import fs from "node:fs";
import path from "node:path";
import { BANNED_HEX_RE, REPO_ROOT, STATIC_GATE_PATTERNS } from "./constants.mjs";

/**
 * Explicit allowlist for static banned-hex rule:
 * - apps/web/src/lib/themes.ts: historical theme preset swatch literals.
 */
const BANNED_HEX_ALLOWLIST = new Set([
  "apps/web/src/lib/themes.ts",
]);

function stripAllowedCheckboxCheckmarkBlock(content) {
  return content.replace(/\.gs-checkbox:checked::after\s*\{[^}]*\}/g, (m) => " ".repeat(m.length));
}

/** Static source-text scanner for UI v3 iron laws (Gates 1 & 2 + anti-left-bar). */
export function auditStaticSourceText(content, filePath = "<memory>") {
  const hits = [];
  const normalizedPath = String(filePath).replace(/\\/g, "/");
  const pushMatches = (text, rule, regex) => {
    const re = new RegExp(regex.source, regex.flags);
    let m;
    while ((m = re.exec(text)) !== null) {
      hits.push({ rule, match: m[0], filePath });
    }
  };
  pushMatches(content, "typography:no-fractional-font-size", STATIC_GATE_PATTERNS.fractionalFontSize);
  pushMatches(content, "typography:min-font-size", STATIC_GATE_PATTERNS.subMinFontSize);
  pushMatches(content, "style:no-backdrop-filter", STATIC_GATE_PATTERNS.backdropFilter);
  pushMatches(content, "style:no-left-accent-border-tw", STATIC_GATE_PATTERNS.leftAccentBorderTw);
  pushMatches(
    stripAllowedCheckboxCheckmarkBlock(content),
    "style:no-left-accent-border-css",
    STATIC_GATE_PATTERNS.leftAccentBorderCss,
  );
  pushMatches(content, "style:no-left-inset-bar", STATIC_GATE_PATTERNS.leftInsetBarCss);
  pushMatches(content, "copy:no-directional-dock-label", STATIC_GATE_PATTERNS.directionalDockCopy);
  if (!BANNED_HEX_ALLOWLIST.has(normalizedPath)) {
    pushMatches(content, "color:banned-hex", BANNED_HEX_RE);
  }
  return { ok: hits.length === 0, hits };
}

export function runStaticSourceGates({
  rootDir = REPO_ROOT,
  includePaths = ["apps/web/src"],
} = {}) {
  const hits = [];
  const visited = [];
  const walk = (target) => {
    if (!fs.existsSync(target)) return;
    const st = fs.statSync(target);
    if (st.isDirectory()) {
      for (const name of fs.readdirSync(target)) {
        if (name === "node_modules" || name === "dist") continue;
        walk(path.join(target, name));
      }
      return;
    }
    if (!/\.(?:tsx?|css|mjs|jsx?)$/.test(target)) return;
    visited.push(path.relative(rootDir, target));
    const res = auditStaticSourceText(fs.readFileSync(target, "utf8"), path.relative(rootDir, target));
    hits.push(...res.hits);
  };
  for (const rel of includePaths) {
    walk(path.resolve(rootDir, rel));
  }
  return { ok: hits.length === 0, filesScanned: visited.length, hits };
}

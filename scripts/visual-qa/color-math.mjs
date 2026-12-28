/**
 * CSS color parsing (hex/rgb/srgb/oklab/oklch) and token-set tolerance matching.
 */
import { BANNED_HEXES, COLOR_TOLERANCE } from "./constants.mjs";

export function hexToRgb(hex) {
  const h = hex.replace("#", "");
  const full = h.length === 3 ? h.split("").map((c) => c + c).join("") : h.slice(0, 6);
  return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16));
}

function parseCssAlpha(raw) {
  if (raw === undefined || raw === null || raw === "") return 1;
  const s = String(raw).trim().toLowerCase();
  if (s === "none") return 0;
  return s.endsWith("%") ? parseFloat(s) / 100 : parseFloat(s);
}

function parseCssComponent(raw, ref = 1) {
  if (!raw) return 0;
  const s = String(raw).trim().toLowerCase();
  if (s === "none") return 0;
  return s.endsWith("%") ? (parseFloat(s) / 100) * ref : parseFloat(s);
}

function parseCssAngleRad(raw) {
  if (!raw) return 0;
  const s = String(raw).trim().toLowerCase();
  if (s === "none") return 0;
  if (s.endsWith("rad")) return parseFloat(s);
  if (s.endsWith("grad")) return (parseFloat(s) * Math.PI) / 200;
  if (s.endsWith("turn")) return parseFloat(s) * 2 * Math.PI;
  return (parseFloat(s) * Math.PI) / 180;
}

function linearToSrgb255(c) {
  const clamped = Math.max(0, Math.min(1, c));
  const gamma =
    clamped <= 0.0031308
      ? 12.92 * clamped
      : 1.055 * Math.pow(clamped, 1 / 2.4) - 0.055;
  return gamma * 255;
}

function oklabToRgba(L, a, b, alpha) {
  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.2914855480 * b;
  const l = l_ * l_ * l_;
  const m = m_ * m_ * m_;
  const s = s_ * s_ * s_;
  const r = 4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s;
  const g = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s;
  const bl = -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s;
  return [linearToSrgb255(r), linearToSrgb255(g), linearToSrgb255(bl), alpha];
}

/** 解析 Chrome computed 颜色：rgb()/rgba()/空格语法/color(srgb …)/oklab()/oklch()。返回 [r,g,b,a] 或 null。 */
export function parseCssColor(value) {
  if (!value) return null;
  const v = String(value).trim().toLowerCase();
  if (v === "transparent") return [0, 0, 0, 0];
  let m = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/.exec(v);
  if (m) {
    return [Number(m[1]), Number(m[2]), Number(m[3]), parseCssAlpha(m[4])];
  }
  m = /^color\(srgb\s+([\d.e-]+)\s+([\d.e-]+)\s+([\d.e-]+)(?:\s*\/\s*([\d.]+%?))?\s*\)$/.exec(v);
  if (m) {
    return [Number(m[1]) * 255, Number(m[2]) * 255, Number(m[3]) * 255, parseCssAlpha(m[4])];
  }
  m = /^oklab\(\s*([^\s/]+)\s+([^\s/]+)\s+([^\s/]+)(?:\s*\/\s*([^\s)]+))?\s*\)$/.exec(v);
  if (m) {
    const L = parseCssComponent(m[1], 1);
    const a = parseCssComponent(m[2], 0.4);
    const b = parseCssComponent(m[3], 0.4);
    return oklabToRgba(L, a, b, parseCssAlpha(m[4]));
  }
  m = /^oklch\(\s*([^\s/]+)\s+([^\s/]+)\s+([^\s/]+)(?:\s*\/\s*([^\s)]+))?\s*\)$/.exec(v);
  if (m) {
    const L = parseCssComponent(m[1], 1);
    const C = parseCssComponent(m[2], 0.4);
    const H = parseCssAngleRad(m[3]);
    return oklabToRgba(L, C * Math.cos(H), C * Math.sin(H), parseCssAlpha(m[4]));
  }
  return null;
}

function maxChannelDiff(a, b) {
  return Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]), Math.abs(a[2] - b[2]));
}

export function isBannedColor(rgba, tolerance = 1) {
  if (!rgba || rgba[3] <= 0) return null;
  for (const hex of BANNED_HEXES) {
    if (maxChannelDiff(rgba, hexToRgb(hex)) <= tolerance) return hex;
  }
  return null;
}

/** 颜色是否属于 token 集合：与某 token 同 RGB（忽略 alpha），或位于两 token 的线性混合线上。 */
export function matchesTokenSet(rgba, tokenRgbs, tolerance = COLOR_TOLERANCE) {
  if (!rgba) return true;
  for (const t of tokenRgbs) {
    if (maxChannelDiff(rgba, t) <= tolerance) return true;
  }
  for (let i = 0; i < tokenRgbs.length; i += 1) {
    const a = tokenRgbs[i];
    for (let j = i + 1; j < tokenRgbs.length; j += 1) {
      const b = tokenRgbs[j];
      const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
      const len2 = d[0] * d[0] + d[1] * d[1] + d[2] * d[2];
      if (len2 === 0) continue;
      let t = ((rgba[0] - a[0]) * d[0] + (rgba[1] - a[1]) * d[1] + (rgba[2] - a[2]) * d[2]) / len2;
      t = Math.max(0, Math.min(1, t));
      const p = [a[0] + t * d[0], a[1] + t * d[1], a[2] + t * d[2]];
      if (maxChannelDiff(rgba, p) <= tolerance) return true;
    }
  }
  return false;
}

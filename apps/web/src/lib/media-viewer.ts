export const DEFAULT_MIN_MEDIA_SCALE = 0.25;
export const ABSOLUTE_MIN_MEDIA_SCALE = 0.1;
export const MAX_MEDIA_SCALE = 8;
export const MEDIA_ZOOM_STOPS = [
  0.25, 0.33, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4, 6, 8,
] as const;

export type MediaZoomMode = "fit" | "actual" | "custom";

export interface MediaSize {
  width: number;
  height: number;
}

export interface MediaPoint {
  x: number;
  y: number;
}

export interface MediaTransformState {
  scale: number;
  offsetX: number;
  offsetY: number;
  mode: MediaZoomMode;
}

export interface MediaLightboxItem {
  id: string;
  /** Primary full-resolution URL for Lightbox viewing */
  src: string;
  /** Optional lighter thumbnail URL for inline display */
  thumbnailSrc?: string;
  alt: string;
  title?: string;
  sourcePath?: string;
  sourceLabel?: string;
  mimeType?: string;
  sizeBytes?: number;
  width?: number;
  height?: number;
  /** Optional secondary navigation path (e.g. Wiki path) */
  wikiPath?: string;
}

const IMAGE_PATH_EXT_RE = /\.(?:png|jpe?g|webp|gif|svg|bmp|avif)$/i;

export function isImagePath(pathOrUrl: string): boolean {
  const trimmed = pathOrUrl.trim();
  if (!trimmed) return false;
  if (/^data:image\//i.test(trimmed)) return true;
  try {
    const parsed = new URL(trimmed, "http://local.invalid");
    const pathParam = parsed.searchParams.get("path");
    const candidate = pathParam || parsed.pathname;
    return IMAGE_PATH_EXT_RE.test(candidate);
  } catch {
    const clean = trimmed.split(/[?#]/)[0] ?? trimmed;
    return IMAGE_PATH_EXT_RE.test(clean);
  }
}

export function extractDisplaySourcePath(
  rawSrc: string,
  explicitPath?: string | null,
): string {
  const candidate = explicitPath?.trim() || rawSrc.trim();
  if (!candidate) return "";
  if (candidate.toLowerCase().startsWith("data:")) {
    const m = /^data:image\/([a-z0-9+.-]+)/i.exec(candidate);
    const fmt = m?.[1]
      ? m[1].replace(/jpeg/i, "jpg").split("+")[0]!.toUpperCase()
      : "";
    return fmt ? `inline data URI (${fmt})` : "inline data URI";
  }

  try {
    const parsed = new URL(candidate, "http://local.invalid");
    const pathParam = parsed.searchParams.get("path");
    if (pathParam) {
      return pathParam;
    }
    parsed.searchParams.delete("sessionToken");
    parsed.searchParams.delete("relayToken");
    parsed.searchParams.delete("token");
    if (parsed.origin === "http://local.invalid") {
      const qs = parsed.searchParams.toString();
      const base = parsed.pathname.replace(/^\/+/, "");
      // Keep API routes leading slash, keep plain relative paths relative
      const pathname = candidate.startsWith("/") ? parsed.pathname : base;
      return qs ? `${pathname}?${qs}` : pathname;
    }
    return parsed.toString();
  } catch {
    return candidate
      .replace(/([?&])(sessionToken|relayToken|token)=[^&]*/gi, "$1")
      .replace(/[?&]+$/, "");
  }
}

export function inferMediaFormatLabel(
  src: string,
  mimeType?: string | null,
  fileName?: string | null,
): string {
  const mime = mimeType?.trim().toLowerCase() ?? "";
  if (mime.startsWith("image/")) {
    const sub = mime.slice(6).split("+")[0] ?? "";
    if (sub === "jpeg") return "JPG";
    if (sub === "svg+xml" || sub === "svg") return "SVG";
    if (sub) return sub.toUpperCase();
  }
  const probe = fileName?.trim() || extractDisplaySourcePath(src);
  if (probe.toLowerCase().startsWith("inline data uri")) {
    const m = /\(([A-Z0-9]+)\)/.exec(probe);
    if (m?.[1]) return m[1];
  }
  const clean = probe.split(/[?#]/)[0] ?? probe;
  const dot = clean.lastIndexOf(".");
  if (dot >= 0 && dot < clean.length - 1) {
    const ext = clean.slice(dot + 1).toUpperCase();
    return ext === "JPEG" ? "JPG" : ext;
  }
  return "IMG";
}

export function computeFitScale(
  natural: MediaSize,
  viewport: MediaSize,
  padding = 32,
): number {
  if (
    !Number.isFinite(natural.width) ||
    !Number.isFinite(natural.height) ||
    natural.width <= 0 ||
    natural.height <= 0
  ) {
    return 1;
  }
  if (
    !Number.isFinite(viewport.width) ||
    !Number.isFinite(viewport.height) ||
    viewport.width <= 0 ||
    viewport.height <= 0
  ) {
    return 1;
  }
  const availW = Math.max(64, viewport.width - Math.max(0, padding));
  const availH = Math.max(64, viewport.height - Math.max(0, padding));
  const raw = Math.min(availW / natural.width, availH / natural.height, 1);
  return Math.max(ABSOLUTE_MIN_MEDIA_SCALE, raw);
}

export function computeZoomBounds(fitScale: number): {
  minScale: number;
  maxScale: number;
} {
  const safeFit = Number.isFinite(fitScale) && fitScale > 0 ? fitScale : 1;
  const minScale = Math.max(
    ABSOLUTE_MIN_MEDIA_SCALE,
    Math.min(DEFAULT_MIN_MEDIA_SCALE, safeFit),
  );
  return {
    minScale,
    maxScale: MAX_MEDIA_SCALE,
  };
}

export function clampMediaScale(
  scale: number,
  minScale: number,
  maxScale: number,
): number {
  const lo = Number.isFinite(minScale) && minScale > 0 ? minScale : ABSOLUTE_MIN_MEDIA_SCALE;
  const hi = Number.isFinite(maxScale) && maxScale >= lo ? maxScale : MAX_MEDIA_SCALE;
  if (!Number.isFinite(scale)) {
    return lo;
  }
  return Math.min(hi, Math.max(lo, scale));
}

export function clampPanOffset(
  offsetX: number,
  offsetY: number,
  scale: number,
  natural: MediaSize,
  viewport: MediaSize,
): { offsetX: number; offsetY: number } {
  const safeX = Number.isFinite(offsetX) ? offsetX : 0;
  const safeY = Number.isFinite(offsetY) ? offsetY : 0;
  const safeScale = Number.isFinite(scale) && scale > 0 ? scale : 1;

  if (
    !Number.isFinite(viewport.width) ||
    !Number.isFinite(viewport.height) ||
    viewport.width <= 0 ||
    viewport.height <= 0
  ) {
    return { offsetX: 0, offsetY: 0 };
  }

  let maxX = 0;
  let maxY = 0;

  if (
    Number.isFinite(natural.width) &&
    Number.isFinite(natural.height) &&
    natural.width > 0 &&
    natural.height > 0
  ) {
    const scaledW = natural.width * safeScale;
    const scaledH = natural.height * safeScale;
    maxX = scaledW > viewport.width ? (scaledW - viewport.width) / 2 : 0;
    maxY = scaledH > viewport.height ? (scaledH - viewport.height) / 2 : 0;
  } else if (safeScale > 1.001) {
    maxX = (viewport.width * (safeScale - 1)) / 2;
    maxY = (viewport.height * (safeScale - 1)) / 2;
  }

  const clampedX = Math.min(maxX, Math.max(-maxX, safeX)) + 0;
  const clampedY = Math.min(maxY, Math.max(-maxY, safeY)) + 0;
  return { offsetX: clampedX, offsetY: clampedY };
}

export function createFitTransform(
  natural: MediaSize,
  viewport: MediaSize,
  padding = 0,
): MediaTransformState {
  const scale = computeFitScale(natural, viewport, padding);
  return {
    scale,
    offsetX: 0,
    offsetY: 0,
    mode: "fit",
  };
}

export function createActualTransform(
  _natural: MediaSize,
  _viewport: MediaSize,
): MediaTransformState {
  return {
    scale: 1,
    offsetX: 0,
    offsetY: 0,
    mode: "actual",
  };
}

function resolveZoomMode(
  scale: number,
  offsetX: number,
  offsetY: number,
  fitScale: number,
): MediaZoomMode {
  if (
    Math.abs(scale - fitScale) < 0.002 &&
    Math.abs(offsetX) < 0.5 &&
    Math.abs(offsetY) < 0.5
  ) {
    return "fit";
  }
  if (Math.abs(scale - 1) < 0.002) {
    return "actual";
  }
  return "custom";
}

export function zoomTransformAtPoint(
  current: MediaTransformState,
  targetScale: number,
  cursor: MediaPoint,
  natural: MediaSize,
  viewport: MediaSize,
  fitScale: number,
): MediaTransformState {
  const bounds = computeZoomBounds(fitScale);
  const nextScale = clampMediaScale(targetScale, bounds.minScale, bounds.maxScale);
  const curScale = current.scale > 0 ? current.scale : 1;

  const imgX = (cursor.x - current.offsetX) / curScale;
  const imgY = (cursor.y - current.offsetY) / curScale;
  const rawX = cursor.x - imgX * nextScale;
  const rawY = cursor.y - imgY * nextScale;

  const clamped = clampPanOffset(rawX, rawY, nextScale, natural, viewport);
  return {
    scale: nextScale,
    offsetX: clamped.offsetX,
    offsetY: clamped.offsetY,
    mode: resolveZoomMode(nextScale, clamped.offsetX, clamped.offsetY, fitScale),
  };
}

export function applyWheelZoom(
  current: MediaTransformState,
  input: {
    deltaY: number;
    deltaMode?: number;
    ctrlKey?: boolean;
    cursor: MediaPoint;
    natural: MediaSize;
    viewport: MediaSize;
    fitScale: number;
  },
): MediaTransformState {
  if (!Number.isFinite(input.deltaY) || input.deltaY === 0) {
    return current;
  }
  let dy = input.deltaY;
  if (input.deltaMode === 1) {
    dy *= 16;
  } else if (input.deltaMode === 2) {
    dy *= input.viewport.height || 600;
  }
  const capped = Math.max(-240, Math.min(240, dy));
  const sensitivity = input.ctrlKey ? 0.008 : 0.0022;
  const factor = Math.exp(-capped * sensitivity);
  return zoomTransformAtPoint(
    current,
    current.scale * factor,
    input.cursor,
    input.natural,
    input.viewport,
    input.fitScale,
  );
}

export function stepMediaZoom(
  current: MediaTransformState,
  direction: "in" | "out",
  natural: MediaSize,
  viewport: MediaSize,
  fitScale: number,
): MediaTransformState {
  const bounds = computeZoomBounds(fitScale);
  const stops = Array.from(
    new Set(
      [...MEDIA_ZOOM_STOPS, fitScale].map((s) =>
        Number(clampMediaScale(s, bounds.minScale, bounds.maxScale).toFixed(4)),
      ),
    ),
  ).sort((a, b) => a - b);

  let target = current.scale;
  if (direction === "in") {
    const next = stops.find((s) => s > current.scale + 0.01);
    target = next ?? bounds.maxScale;
  } else {
    const prev = [...stops].reverse().find((s) => s < current.scale - 0.01);
    target = prev ?? bounds.minScale;
  }

  return zoomTransformAtPoint(
    current,
    target,
    { x: 0, y: 0 },
    natural,
    viewport,
    fitScale,
  );
}

export function toggleQuickZoom(
  current: MediaTransformState,
  cursor: MediaPoint,
  natural: MediaSize,
  viewport: MediaSize,
  fitScale: number,
): MediaTransformState {
  const isAtFit =
    current.mode === "fit" || Math.abs(current.scale - fitScale) < 0.02;
  if (isAtFit) {
    const targetScale = fitScale < 0.98 ? 1 : 2;
    return zoomTransformAtPoint(
      current,
      targetScale,
      cursor,
      natural,
      viewport,
      fitScale,
    );
  }
  return {
    scale: fitScale,
    offsetX: 0,
    offsetY: 0,
    mode: "fit",
  };
}

export function computePinchMetrics(
  p1: MediaPoint,
  p2: MediaPoint,
): { distance: number; center: MediaPoint } {
  return {
    distance: Math.hypot(p2.x - p1.x, p2.y - p1.y),
    center: {
      x: (p1.x + p2.x) / 2,
      y: (p1.y + p2.y) / 2,
    },
  };
}

export function applyPinchZoom(
  startTransform: MediaTransformState,
  startMetrics: { distance: number; center: MediaPoint },
  currentMetrics: { distance: number; center: MediaPoint },
  stageCenter: MediaPoint,
  natural: MediaSize,
  viewport: MediaSize,
  fitScale: number,
): MediaTransformState {
  if (startMetrics.distance <= 1) {
    return startTransform;
  }
  const bounds = computeZoomBounds(fitScale);
  const ratio = currentMetrics.distance / startMetrics.distance;
  const nextScale = clampMediaScale(
    startTransform.scale * ratio,
    bounds.minScale,
    bounds.maxScale,
  );

  const startRelX = startMetrics.center.x - stageCenter.x;
  const startRelY = startMetrics.center.y - stageCenter.y;
  const currRelX = currentMetrics.center.x - stageCenter.x;
  const currRelY = currentMetrics.center.y - stageCenter.y;

  const baseScale = startTransform.scale > 0 ? startTransform.scale : 1;
  const imgX = (startRelX - startTransform.offsetX) / baseScale;
  const imgY = (startRelY - startTransform.offsetY) / baseScale;
  const rawX = currRelX - imgX * nextScale;
  const rawY = currRelY - imgY * nextScale;

  const clamped = clampPanOffset(rawX, rawY, nextScale, natural, viewport);
  return {
    scale: nextScale,
    offsetX: clamped.offsetX,
    offsetY: clamped.offsetY,
    mode: resolveZoomMode(nextScale, clamped.offsetX, clamped.offsetY, fitScale),
  };
}

export function stepGalleryIndex(
  currentIndex: number,
  delta: number,
  total: number,
): number {
  if (!Number.isFinite(total) || total <= 1) {
    return 0;
  }
  const safeCur = Number.isFinite(currentIndex) ? Math.trunc(currentIndex) : 0;
  const safeDelta = Number.isFinite(delta) ? Math.trunc(delta) : 0;
  return (((safeCur + safeDelta) % total) + total) % total;
}

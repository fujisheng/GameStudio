import type { UnityProjectInspection } from "@gamestudio/protocol";
import type { GamePreviewViewport } from "../types";

export interface ResolutionSize {
  width: number;
  height: number;
}

export interface RectBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

function roundEven(value: number, min: number, max: number): number {
  const rounded = Math.round(value / 2) * 2;
  return Math.min(max, Math.max(min, rounded));
}

export function resolveDefaultViewportFromInspection(
  inspection?: UnityProjectInspection | null,
): GamePreviewViewport {
  if (!inspection) return "responsive";
  const w = inspection.defaultScreenWidth;
  const h = inspection.defaultScreenHeight;
  if (typeof w === "number" && w > 0 && typeof h === "number" && h > 0) {
    const ratio = w / h;
    if (ratio < 0.65) return "9:16";
    if (ratio < 0.9) return "3:4";
    if (ratio > 1.5) return "16:9";
    if (ratio > 1.1) return "4:3";
  }
  if (inspection.defaultOrientation === "portrait") return "9:16";
  if (inspection.defaultOrientation === "landscape") return "16:9";
  return "responsive";
}

export function flipPreviewViewportOrientation(
  viewport: GamePreviewViewport,
): GamePreviewViewport {
  switch (viewport) {
    case "16:9":
      return "9:16";
    case "9:16":
      return "16:9";
    case "4:3":
      return "3:4";
    case "3:4":
      return "4:3";
    default:
      return "responsive";
  }
}

export function getViewportAspectRatio(
  viewport: GamePreviewViewport,
): number | null {
  switch (viewport) {
    case "16:9":
      return 16 / 9;
    case "9:16":
      return 9 / 16;
    case "4:3":
      return 4 / 3;
    case "3:4":
      return 3 / 4;
    default:
      return null;
  }
}

export function resolveTargetUnityResolution(
  viewport: GamePreviewViewport,
  containerSize: ResolutionSize | null,
  dpr = 1,
): ResolutionSize {
  switch (viewport) {
    case "16:9":
      return { width: 1280, height: 720 };
    case "9:16":
      return { width: 540, height: 960 };
    case "4:3":
      return { width: 960, height: 720 };
    case "3:4":
      return { width: 600, height: 800 };
    case "responsive": {
      if (
        !containerSize ||
        !Number.isFinite(containerSize.width) ||
        !Number.isFinite(containerSize.height) ||
        containerSize.width < 120 ||
        containerSize.height < 120
      ) {
        return { width: 1280, height: 720 };
      }
      const safeDpr = Number.isFinite(dpr) && dpr > 0 ? Math.min(dpr, 2) : 1;
      const rawW = containerSize.width * safeDpr;
      const rawH = containerSize.height * safeDpr;
      const maxW = 1280;
      const maxH = 900;
      const scale = Math.min(1, maxW / rawW, maxH / rawH);
      return {
        width: roundEven(rawW * scale, 320, maxW),
        height: roundEven(rawH * scale, 240, maxH),
      };
    }
  }
}

export function computeFittedStageBox(
  containerW: number,
  containerH: number,
  aspect: number | null,
): ResolutionSize {
  const safeW = Number.isFinite(containerW) && containerW > 0 ? containerW : 0;
  const safeH = Number.isFinite(containerH) && containerH > 0 ? containerH : 0;
  if (safeW === 0 || safeH === 0 || aspect === null || !Number.isFinite(aspect) || aspect <= 0) {
    return { width: safeW, height: safeH };
  }
  const containerAspect = safeW / safeH;
  if (containerAspect > aspect) {
    const height = Math.floor(safeH);
    const width = Math.floor(height * aspect);
    return { width: Math.max(1, width), height: Math.max(1, height) };
  }
  const width = Math.floor(safeW);
  const height = Math.floor(width / aspect);
  return { width: Math.max(1, width), height: Math.max(1, height) };
}

export function computeContainedContentRect(
  box: RectBox,
  contentW: number,
  contentH: number,
): RectBox {
  if (
    box.width <= 0 ||
    box.height <= 0 ||
    contentW <= 0 ||
    contentH <= 0
  ) {
    return box;
  }
  const boxAspect = box.width / box.height;
  const contentAspect = contentW / contentH;
  if (Math.abs(boxAspect - contentAspect) < 0.005) {
    return box;
  }
  if (boxAspect > contentAspect) {
    const renderedW = box.height * contentAspect;
    return {
      left: box.left + (box.width - renderedW) / 2,
      top: box.top,
      width: renderedW,
      height: box.height,
    };
  }
  const renderedH = box.width / contentAspect;
  return {
    left: box.left,
    top: box.top + (box.height - renderedH) / 2,
    width: box.width,
    height: renderedH,
  };
}

export function computeNormalizedFrameCoords(
  el: HTMLElement,
  clientX: number,
  clientY: number,
  frameSize: ResolutionSize | null,
): { x: number; y: number } {
  const rawRect = el.getBoundingClientRect();
  if (!rawRect || rawRect.width <= 0 || rawRect.height <= 0) {
    return { x: 0.5, y: 0.5 };
  }
  const targetRect =
    frameSize && frameSize.width > 0 && frameSize.height > 0
      ? computeContainedContentRect(
          {
            left: rawRect.left,
            top: rawRect.top,
            width: rawRect.width,
            height: rawRect.height,
          },
          frameSize.width,
          frameSize.height,
        )
      : rawRect;
  if (targetRect.width <= 0 || targetRect.height <= 0) {
    return { x: 0.5, y: 0.5 };
  }
  const x = Math.min(1, Math.max(0, (clientX - targetRect.left) / targetRect.width));
  const y = Math.min(1, Math.max(0, (clientY - targetRect.top) / targetRect.height));
  return { x: Number(x.toFixed(4)), y: Number(y.toFixed(4)) };
}

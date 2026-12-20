export {
  DEFAULT_RESPONSIVE_VIEWPORT,
  PREVIEW_CUSTOM_MAX_DIMENSION,
  PREVIEW_DEVICE_GROUPS,
  PREVIEW_DEVICE_PROFILES,
  PREVIEW_RENDER_CAP_MAX_HEIGHT,
  PREVIEW_RENDER_CAP_MAX_WIDTH,
  areViewportsEqual,
  createCustomViewport,
  createViewportForProfile,
  flipPreviewViewportOrientation,
  formatProfileOptionLabel,
  formatViewportSummaryLabel,
  getCutoutKind,
  getCutoutLabel,
  getPreviewDeviceProfile,
  getViewportAspectRatio,
  resolveDefaultViewportFromInspection,
  resolveEffectiveLogicalSize,
  resolveEffectiveSafeAreaInsets,
  resolveNormalizedSafeAreaPayload,
  resolveRenderScaleDescription,
  resolveScaledDeviceOverlayGeometry,
  resolveTargetUnityResolution,
  type DeviceOverlayGeometry,
  type ResolutionSize,
} from "./preview-device-profiles";

import type { ResolutionSize } from "./preview-device-profiles";

export interface RectBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

export function computeFittedStageBox(
  containerW: number,
  containerH: number,
  aspect: number | null,
): ResolutionSize {
  const safeW = Number.isFinite(containerW) && containerW > 0 ? containerW : 0;
  const safeH = Number.isFinite(containerH) && containerH > 0 ? containerH : 0;
  if (
    safeW === 0 ||
    safeH === 0 ||
    aspect === null ||
    !Number.isFinite(aspect) ||
    aspect <= 0
  ) {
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

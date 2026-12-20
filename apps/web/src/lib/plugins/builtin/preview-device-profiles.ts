import type {
  UnityLiveSafeArea,
  UnityProjectInspection,
} from "@gamestudio/protocol";
import type {
  GamePreviewViewport,
  PreviewDeviceCutoutType,
  PreviewDeviceGroup,
  PreviewDeviceProfile,
  PreviewSafeAreaInsets,
} from "../types";

export const PREVIEW_CUSTOM_MAX_DIMENSION = 5120;
export const PREVIEW_RENDER_CAP_MAX_WIDTH = 1920;
export const PREVIEW_RENDER_CAP_MAX_HEIGHT = 1920;

export interface ResolutionSize {
  width: number;
  height: number;
}

export interface DeviceOverlayGeometry {
  cornerRadius: number;
  cutoutKind: number; // 0 = none, 1 = dynamic_island, 2 = notch, 3 = punch_hole
  cutoutType: PreviewDeviceCutoutType;
  cutoutX: number;
  cutoutY: number;
  cutoutW: number;
  cutoutH: number;
  cutoutRadius: number;
  showSafeArea: boolean;
  safeTop: number;
  safeBottom: number;
  safeLeft: number;
  safeRight: number;
  hasHomeIndicator: boolean;
  isLandscape: boolean;
  insetTopLogical: number;
  insetBottomLogical: number;
  insetLeftLogical: number;
  insetRightLogical: number;
}

export const PREVIEW_DEVICE_GROUPS: ReadonlyArray<{
  id: Exclude<PreviewDeviceGroup, "custom">;
  label: string;
}> = [
  { id: "phone", label: "手机（含超宽/异形屏）" },
  { id: "tablet", label: "平板" },
  { id: "desktop", label: "桌面显示器" },
];

export const PREVIEW_DEVICE_PROFILES: ReadonlyArray<PreviewDeviceProfile> = [
  // 手机（含超宽/异形屏） — 真实物理分辨率（竖屏基准，支持横竖屏翻转）
  {
    id: "phone-iphone-16-pro",
    group: "phone",
    label: "iPhone 16 Pro",
    shortLabel: "iPhone 16 Pro",
    ratioLabel: "19.5:9",
    width: 1206,
    height: 2622,
    defaultOrientation: "portrait",
    cornerRadius: 165,
    cutoutType: "dynamic_island",
    cutoutWidth: 378,
    cutoutHeight: 111,
    cutoutTopOffset: 33,
    hasHomeIndicator: true,
    safeArea: { top: 186, bottom: 102, left: 0, right: 0 },
  },
  {
    id: "phone-iphone-16-pro-max",
    group: "phone",
    label: "iPhone 16 Pro Max",
    shortLabel: "iPhone 16 Pro Max",
    ratioLabel: "19.5:9",
    width: 1320,
    height: 2868,
    defaultOrientation: "portrait",
    cornerRadius: 165,
    cutoutType: "dynamic_island",
    cutoutWidth: 378,
    cutoutHeight: 111,
    cutoutTopOffset: 36,
    hasHomeIndicator: true,
    safeArea: { top: 186, bottom: 102, left: 0, right: 0 },
  },
  {
    id: "phone-iphone-16",
    group: "phone",
    label: "iPhone 16 / 15",
    shortLabel: "iPhone 16/15",
    ratioLabel: "19.5:9",
    width: 1179,
    height: 2556,
    defaultOrientation: "portrait",
    cornerRadius: 165,
    cutoutType: "dynamic_island",
    cutoutWidth: 378,
    cutoutHeight: 111,
    cutoutTopOffset: 33,
    hasHomeIndicator: true,
    safeArea: { top: 177, bottom: 102, left: 0, right: 0 },
  },
  {
    id: "phone-iphone-16-plus",
    group: "phone",
    label: "iPhone 16 Plus / 15 Plus",
    shortLabel: "iPhone 16 Plus",
    ratioLabel: "19.5:9",
    width: 1290,
    height: 2796,
    defaultOrientation: "portrait",
    cornerRadius: 165,
    cutoutType: "dynamic_island",
    cutoutWidth: 378,
    cutoutHeight: 111,
    cutoutTopOffset: 33,
    hasHomeIndicator: true,
    safeArea: { top: 177, bottom: 102, left: 0, right: 0 },
  },
  {
    id: "phone-iphone-14",
    group: "phone",
    label: "iPhone 14 / 13",
    shortLabel: "iPhone 14/13",
    ratioLabel: "19.5:9",
    width: 1170,
    height: 2532,
    defaultOrientation: "portrait",
    cornerRadius: 141,
    cutoutType: "notch",
    cutoutWidth: 486,
    cutoutHeight: 96,
    cutoutTopOffset: 0,
    hasHomeIndicator: true,
    safeArea: { top: 141, bottom: 102, left: 0, right: 0 },
  },
  {
    id: "phone-galaxy-s24-ultra",
    group: "phone",
    label: "Galaxy S24 Ultra",
    shortLabel: "S24 Ultra",
    ratioLabel: "19.5:9",
    width: 1440,
    height: 3120,
    defaultOrientation: "portrait",
    cornerRadius: 16,
    cutoutType: "punch_hole",
    cutoutWidth: 54,
    cutoutHeight: 54,
    cutoutTopOffset: 36,
    hasHomeIndicator: true,
    safeArea: { top: 120, bottom: 72, left: 0, right: 0 },
  },
  {
    id: "phone-android-19-5-9",
    group: "phone",
    label: "主流 Android 19.5:9",
    shortLabel: "Android 19.5:9",
    ratioLabel: "19.5:9",
    width: 1080,
    height: 2340,
    defaultOrientation: "portrait",
    cornerRadius: 88,
    cutoutType: "punch_hole",
    cutoutWidth: 42,
    cutoutHeight: 42,
    cutoutTopOffset: 28,
    hasHomeIndicator: true,
    safeArea: { top: 96, bottom: 64, left: 0, right: 0 },
  },
  {
    id: "phone-android-20-9",
    group: "phone",
    label: "Android 20:9 FHD+",
    shortLabel: "Android 20:9",
    ratioLabel: "20:9",
    width: 1080,
    height: 2400,
    defaultOrientation: "portrait",
    cornerRadius: 88,
    cutoutType: "punch_hole",
    cutoutWidth: 44,
    cutoutHeight: 44,
    cutoutTopOffset: 28,
    hasHomeIndicator: true,
    safeArea: { top: 96, bottom: 64, left: 0, right: 0 },
  },
  {
    id: "phone-android-20-9-qhd",
    group: "phone",
    label: "Android 20:9 QHD+",
    shortLabel: "Android QHD+",
    ratioLabel: "20:9",
    width: 1440,
    height: 3200,
    defaultOrientation: "portrait",
    cornerRadius: 116,
    cutoutType: "punch_hole",
    cutoutWidth: 58,
    cutoutHeight: 58,
    cutoutTopOffset: 36,
    hasHomeIndicator: true,
    safeArea: { top: 128, bottom: 84, left: 0, right: 0 },
  },
  {
    id: "phone-pixel-8-pro",
    group: "phone",
    label: "Pixel 8 Pro",
    shortLabel: "Pixel 8 Pro",
    ratioLabel: "20:9",
    width: 1344,
    height: 2992,
    defaultOrientation: "portrait",
    cornerRadius: 112,
    cutoutType: "punch_hole",
    cutoutWidth: 54,
    cutoutHeight: 54,
    cutoutTopOffset: 34,
    hasHomeIndicator: true,
    safeArea: { top: 124, bottom: 78, left: 0, right: 0 },
  },
  {
    id: "phone-21-9-tall",
    group: "phone",
    label: "Xperia 21:9",
    shortLabel: "Xperia 21:9",
    ratioLabel: "21:9",
    width: 1644,
    height: 3840,
    defaultOrientation: "portrait",
    cornerRadius: 48,
    cutoutType: "none",
    hasHomeIndicator: true,
    safeArea: { top: 96, bottom: 72, left: 0, right: 0 },
  },
  {
    id: "phone-fold-cover",
    group: "phone",
    label: "Galaxy Z Fold 外屏",
    shortLabel: "Fold 外屏",
    ratioLabel: "22.1:9",
    width: 968,
    height: 2376,
    defaultOrientation: "portrait",
    cornerRadius: 72,
    cutoutType: "punch_hole",
    cutoutWidth: 38,
    cutoutHeight: 38,
    cutoutTopOffset: 26,
    hasHomeIndicator: true,
    safeArea: { top: 92, bottom: 60, left: 0, right: 0 },
  },
  {
    id: "phone-18-9",
    group: "phone",
    label: "全面屏 18:9",
    shortLabel: "18:9 手机",
    ratioLabel: "18:9",
    width: 1080,
    height: 2160,
    defaultOrientation: "portrait",
    cornerRadius: 60,
    cutoutType: "none",
    hasHomeIndicator: true,
    safeArea: { top: 72, bottom: 48, left: 0, right: 0 },
  },
  {
    id: "phone-16-9-legacy",
    group: "phone",
    label: "经典 16:9",
    shortLabel: "经典 16:9",
    ratioLabel: "16:9",
    width: 1080,
    height: 1920,
    defaultOrientation: "portrait",
    cornerRadius: 0,
    cutoutType: "none",
    safeArea: { top: 0, bottom: 0, left: 0, right: 0 },
  },

  // 平板 — 真实物理分辨率
  {
    id: "tablet-ipad-pro-13",
    group: "tablet",
    label: 'iPad Pro 13" (M4)',
    shortLabel: 'iPad Pro 13"',
    ratioLabel: "4:3",
    width: 2064,
    height: 2752,
    defaultOrientation: "portrait",
    cornerRadius: 36,
    cutoutType: "none",
    hasHomeIndicator: true,
    safeArea: { top: 48, bottom: 40, left: 0, right: 0 },
  },
  {
    id: "tablet-ipad-pro-11",
    group: "tablet",
    label: 'iPad Pro 11" (M4)',
    shortLabel: 'iPad Pro 11"',
    ratioLabel: "11:16",
    width: 1668,
    height: 2420,
    defaultOrientation: "portrait",
    cornerRadius: 36,
    cutoutType: "none",
    hasHomeIndicator: true,
    safeArea: { top: 48, bottom: 40, left: 0, right: 0 },
  },
  {
    id: "tablet-ipad-air-11",
    group: "tablet",
    label: 'iPad Air 11"',
    shortLabel: 'iPad Air 11"',
    ratioLabel: "1.44:1",
    width: 1640,
    height: 2360,
    defaultOrientation: "portrait",
    cornerRadius: 36,
    cutoutType: "none",
    hasHomeIndicator: true,
    safeArea: { top: 48, bottom: 40, left: 0, right: 0 },
  },
  {
    id: "tablet-ipad-mini-6",
    group: "tablet",
    label: "iPad mini 6",
    shortLabel: "iPad mini 6",
    ratioLabel: "3:2",
    width: 1488,
    height: 2266,
    defaultOrientation: "portrait",
    cornerRadius: 42,
    cutoutType: "none",
    hasHomeIndicator: true,
    safeArea: { top: 48, bottom: 40, left: 0, right: 0 },
  },
  {
    id: "tablet-ipad-4-3",
    group: "tablet",
    label: 'iPad 10.2"',
    shortLabel: 'iPad 10.2"',
    ratioLabel: "4:3",
    width: 1620,
    height: 2160,
    defaultOrientation: "portrait",
    cornerRadius: 0,
    cutoutType: "none",
    safeArea: { top: 40, bottom: 0, left: 0, right: 0 },
  },
  {
    id: "tablet-android-16-10",
    group: "tablet",
    label: "Android 平板 16:10",
    shortLabel: "Android 平板",
    ratioLabel: "16:10",
    width: 1600,
    height: 2560,
    defaultOrientation: "portrait",
    cornerRadius: 28,
    cutoutType: "none",
    hasHomeIndicator: true,
    safeArea: { top: 48, bottom: 32, left: 0, right: 0 },
  },
  {
    id: "tablet-surface-3-2",
    group: "tablet",
    label: "Surface 3:2",
    shortLabel: "Surface 3:2",
    ratioLabel: "3:2",
    width: 2880,
    height: 1920,
    defaultOrientation: "landscape",
    cornerRadius: 20,
    cutoutType: "none",
    safeArea: { top: 0, bottom: 0, left: 0, right: 0 },
  },

  // 桌面显示器
  {
    id: "responsive",
    group: "desktop",
    label: "自适应窗口",
    shortLabel: "自适应窗口",
    ratioLabel: "自适应",
    width: null,
    height: null,
    defaultOrientation: "landscape",
    cornerRadius: 0,
    cutoutType: "none",
    safeArea: { top: 0, bottom: 0, left: 0, right: 0 },
  },
  {
    id: "desktop-16-9-fhd",
    group: "desktop",
    label: "1080p FHD",
    shortLabel: "1080p FHD",
    ratioLabel: "16:9",
    width: 1920,
    height: 1080,
    defaultOrientation: "landscape",
    cornerRadius: 0,
    cutoutType: "none",
    safeArea: { top: 0, bottom: 0, left: 0, right: 0 },
  },
  {
    id: "desktop-16-9-qhd",
    group: "desktop",
    label: "2K QHD",
    shortLabel: "2K QHD",
    ratioLabel: "16:9",
    width: 2560,
    height: 1440,
    defaultOrientation: "landscape",
    cornerRadius: 0,
    cutoutType: "none",
    safeArea: { top: 0, bottom: 0, left: 0, right: 0 },
  },
  {
    id: "desktop-16-9-4k",
    group: "desktop",
    label: "4K UHD",
    shortLabel: "4K UHD",
    ratioLabel: "16:9",
    width: 3840,
    height: 2160,
    defaultOrientation: "landscape",
    cornerRadius: 0,
    cutoutType: "none",
    safeArea: { top: 0, bottom: 0, left: 0, right: 0 },
  },
  {
    id: "desktop-16-10",
    group: "desktop",
    label: "宽屏 WUXGA",
    shortLabel: "宽屏 16:10",
    ratioLabel: "16:10",
    width: 1920,
    height: 1200,
    defaultOrientation: "landscape",
    cornerRadius: 0,
    cutoutType: "none",
    safeArea: { top: 0, bottom: 0, left: 0, right: 0 },
  },
  {
    id: "desktop-16-10-wqxga",
    group: "desktop",
    label: "宽屏 WQXGA",
    shortLabel: "WQXGA",
    ratioLabel: "16:10",
    width: 2560,
    height: 1600,
    defaultOrientation: "landscape",
    cornerRadius: 0,
    cutoutType: "none",
    safeArea: { top: 0, bottom: 0, left: 0, right: 0 },
  },
  {
    id: "desktop-21-9-uwfhd",
    group: "desktop",
    label: "带鱼屏 UWFHD",
    shortLabel: "带鱼屏 21:9",
    ratioLabel: "21:9",
    width: 2560,
    height: 1080,
    defaultOrientation: "landscape",
    cornerRadius: 0,
    cutoutType: "none",
    safeArea: { top: 0, bottom: 0, left: 0, right: 0 },
  },
  {
    id: "desktop-21-9-uwqhd",
    group: "desktop",
    label: "带鱼屏 UWQHD",
    shortLabel: "UWQHD",
    ratioLabel: "21:9",
    width: 3440,
    height: 1440,
    defaultOrientation: "landscape",
    cornerRadius: 0,
    cutoutType: "none",
    safeArea: { top: 0, bottom: 0, left: 0, right: 0 },
  },
  {
    id: "desktop-32-9",
    group: "desktop",
    label: "超宽屏 DFHD",
    shortLabel: "超宽屏 32:9",
    ratioLabel: "32:9",
    width: 3840,
    height: 1080,
    defaultOrientation: "landscape",
    cornerRadius: 0,
    cutoutType: "none",
    safeArea: { top: 0, bottom: 0, left: 0, right: 0 },
  },
  {
    id: "desktop-32-9-dqhd",
    group: "desktop",
    label: "超宽屏 DQHD",
    shortLabel: "DQHD",
    ratioLabel: "32:9",
    width: 5120,
    height: 1440,
    defaultOrientation: "landscape",
    cornerRadius: 0,
    cutoutType: "none",
    safeArea: { top: 0, bottom: 0, left: 0, right: 0 },
  },
  {
    id: "desktop-4-3",
    group: "desktop",
    label: "经典 4:3",
    shortLabel: "经典 4:3",
    ratioLabel: "4:3",
    width: 1024,
    height: 768,
    defaultOrientation: "landscape",
    cornerRadius: 0,
    cutoutType: "none",
    safeArea: { top: 0, bottom: 0, left: 0, right: 0 },
  },
];

const PROFILE_BY_ID = new Map<string, PreviewDeviceProfile>(
  PREVIEW_DEVICE_PROFILES.map((p) => [p.id, p]),
);

export const DEFAULT_RESPONSIVE_VIEWPORT: GamePreviewViewport = {
  profileId: "responsive",
  orientation: "landscape",
  showSafeArea: false,
};

function roundEven(value: number, min: number, max: number): number {
  const rounded = Math.round(value / 2) * 2;
  return Math.min(max, Math.max(min, rounded));
}

function fitEvenWithinBox(
  w: number,
  h: number,
  maxW: number,
  maxH: number,
): ResolutionSize {
  const safeMaxW = Math.max(160, Math.floor(maxW / 2) * 2);
  const safeMaxH = Math.max(120, Math.floor(maxH / 2) * 2);
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) {
    return { width: Math.min(1280, safeMaxW), height: Math.min(720, safeMaxH) };
  }
  const scale = Math.min(1, safeMaxW / w, safeMaxH / h);
  return {
    width: roundEven(w * scale, 160, safeMaxW),
    height: roundEven(h * scale, 120, safeMaxH),
  };
}

export function getPreviewDeviceProfile(
  profileId: string,
): PreviewDeviceProfile | null {
  return PROFILE_BY_ID.get(profileId) ?? null;
}

export function getCutoutLabel(cutoutType: PreviewDeviceCutoutType): string {
  switch (cutoutType) {
    case "dynamic_island":
      return "灵动岛";
    case "notch":
      return "刘海";
    case "punch_hole":
      return "挖孔";
    default:
      return "无缺口";
  }
}

export function getCutoutKind(cutoutType: PreviewDeviceCutoutType): number {
  switch (cutoutType) {
    case "dynamic_island":
      return 1;
    case "notch":
      return 2;
    case "punch_hole":
      return 3;
    default:
      return 0;
  }
}

export function createViewportForProfile(
  profileId: string,
  showSafeArea = false,
): GamePreviewViewport {
  const profile = getPreviewDeviceProfile(profileId);
  if (!profile) {
    return { ...DEFAULT_RESPONSIVE_VIEWPORT, showSafeArea };
  }
  return {
    profileId: profile.id,
    orientation: profile.defaultOrientation,
    showSafeArea,
  };
}

export function createCustomViewport(
  width: number,
  height: number,
  showSafeArea = false,
): GamePreviewViewport {
  const safeW = Math.min(PREVIEW_CUSTOM_MAX_DIMENSION, Math.max(160, Math.round(width)));
  const safeH = Math.min(PREVIEW_CUSTOM_MAX_DIMENSION, Math.max(120, Math.round(height)));
  return {
    profileId: "custom",
    orientation: safeH > safeW ? "portrait" : "landscape",
    customWidth: safeW,
    customHeight: safeH,
    showSafeArea,
  };
}

export function resolveEffectiveLogicalSize(
  viewport: GamePreviewViewport,
): ResolutionSize | null {
  if (viewport.profileId === "responsive") return null;
  if (viewport.profileId === "custom") {
    const cw = viewport.customWidth ?? 1280;
    const ch = viewport.customHeight ?? 720;
    if (cw <= 0 || ch <= 0) return null;
    return { width: Math.round(cw), height: Math.round(ch) };
  }
  const profile = getPreviewDeviceProfile(viewport.profileId);
  if (!profile || !profile.width || !profile.height) return null;
  const isPortrait = viewport.orientation === "portrait";
  const basePortrait = profile.height >= profile.width;
  if (isPortrait === basePortrait) {
    return { width: profile.width, height: profile.height };
  }
  return { width: profile.height, height: profile.width };
}

export function resolveEffectiveSafeAreaInsets(
  viewport: GamePreviewViewport,
): PreviewSafeAreaInsets {
  const profile = getPreviewDeviceProfile(viewport.profileId);
  if (!profile) {
    return { top: 0, bottom: 0, left: 0, right: 0 };
  }
  const isRotatedToLandscape =
    profile.defaultOrientation === "portrait" &&
    viewport.orientation === "landscape";
  if (!isRotatedToLandscape || profile.cutoutType === "none") {
    return profile.safeArea;
  }
  const topInset = profile.safeArea.top;
  return {
    top: 0,
    bottom: profile.safeArea.bottom > 0 ? Math.round(profile.safeArea.bottom * 0.62) : 0,
    left: topInset,
    right: topInset > 0 ? Math.round(topInset * 0.6) : 0,
  };
}

export function resolveNormalizedSafeAreaPayload(
  viewport: GamePreviewViewport,
): UnityLiveSafeArea | undefined {
  const size = resolveEffectiveLogicalSize(viewport);
  const profile = getPreviewDeviceProfile(viewport.profileId);
  if (!size || size.width <= 0 || size.height <= 0) {
    return undefined;
  }
  const insets = resolveEffectiveSafeAreaInsets(viewport);
  return {
    top: Number(Math.min(0.5, Math.max(0, insets.top / size.height)).toFixed(4)),
    bottom: Number(
      Math.min(0.5, Math.max(0, insets.bottom / size.height)).toFixed(4),
    ),
    left: Number(Math.min(0.5, Math.max(0, insets.left / size.width)).toFixed(4)),
    right: Number(
      Math.min(0.5, Math.max(0, insets.right / size.width)).toFixed(4),
    ),
    cutoutType: profile?.cutoutType ?? "none",
    profileId: viewport.profileId,
  };
}

export function resolveScaledDeviceOverlayGeometry(
  viewport: GamePreviewViewport,
  boxW: number,
  boxH: number,
): DeviceOverlayGeometry {
  const profile = getPreviewDeviceProfile(viewport.profileId);
  const logical = resolveEffectiveLogicalSize(viewport);
  const insets = resolveEffectiveSafeAreaInsets(viewport);
  const showSafeArea = Boolean(viewport.showSafeArea);

  if (!profile || !logical || boxW <= 0 || boxH <= 0) {
    return {
      cornerRadius: 0,
      cutoutKind: 0,
      cutoutType: "none",
      cutoutX: 0,
      cutoutY: 0,
      cutoutW: 0,
      cutoutH: 0,
      cutoutRadius: 0,
      showSafeArea,
      safeTop: 0,
      safeBottom: 0,
      safeLeft: 0,
      safeRight: 0,
      hasHomeIndicator: false,
      isLandscape: viewport.orientation === "landscape",
      insetTopLogical: 0,
      insetBottomLogical: 0,
      insetLeftLogical: 0,
      insetRightLogical: 0,
    };
  }

  const scaleX = boxW / logical.width;
  const scaleY = boxH / logical.height;
  const uniformScale = Math.min(scaleX, scaleY);
  const isRotatedToLandscape =
    profile.defaultOrientation === "portrait" &&
    viewport.orientation === "landscape";

  let cutoutX = 0;
  let cutoutY = 0;
  let cutoutW = 0;
  let cutoutH = 0;
  let cutoutRadius = 0;

  if (
    profile.cutoutType !== "none" &&
    profile.cutoutWidth &&
    profile.cutoutHeight
  ) {
    const topOff = profile.cutoutTopOffset ?? 0;
    if (!isRotatedToLandscape) {
      cutoutW = profile.cutoutWidth * uniformScale;
      cutoutH = profile.cutoutHeight * uniformScale;
      cutoutX = (boxW - cutoutW) / 2;
      cutoutY = topOff * uniformScale;
    } else {
      // Rotate cutout cleanly onto the left bezel edge in landscape
      cutoutW = profile.cutoutHeight * uniformScale;
      cutoutH = profile.cutoutWidth * uniformScale;
      cutoutX = topOff * uniformScale;
      cutoutY = (boxH - cutoutH) / 2;
    }
    cutoutRadius =
      profile.cutoutType === "notch"
        ? Math.min(cutoutW, cutoutH) * 0.42
        : Math.min(cutoutW, cutoutH) * 0.5;
  }

  return {
    cornerRadius: Math.max(0, profile.cornerRadius * uniformScale),
    cutoutKind: getCutoutKind(profile.cutoutType),
    cutoutType: profile.cutoutType,
    cutoutX,
    cutoutY,
    cutoutW,
    cutoutH,
    cutoutRadius,
    showSafeArea,
    safeTop: insets.top * scaleY,
    safeBottom: insets.bottom * scaleY,
    safeLeft: insets.left * scaleX,
    safeRight: insets.right * scaleX,
    hasHomeIndicator: Boolean(profile.hasHomeIndicator),
    isLandscape: viewport.orientation === "landscape",
    insetTopLogical: insets.top,
    insetBottomLogical: insets.bottom,
    insetLeftLogical: insets.left,
    insetRightLogical: insets.right,
  };
}

export function resolveDefaultViewportFromInspection(
  inspection?: UnityProjectInspection | null,
): GamePreviewViewport {
  if (!inspection) return { ...DEFAULT_RESPONSIVE_VIEWPORT };
  const w = inspection.defaultScreenWidth;
  const h = inspection.defaultScreenHeight;
  if (typeof w === "number" && w > 0 && typeof h === "number" && h > 0) {
    // 1. Exact resolution match in base orientation first
    for (const profile of PREVIEW_DEVICE_PROFILES) {
      if (profile.width === w && profile.height === h) {
        return createViewportForProfile(profile.id);
      }
    }
    // 2. Swapped orientation match (only if no exact match exists)
    for (const profile of PREVIEW_DEVICE_PROFILES) {
      if (profile.width === h && profile.height === w) {
        return {
          ...createViewportForProfile(profile.id),
          orientation:
            profile.defaultOrientation === "portrait" ? "landscape" : "portrait",
        };
      }
    }

    // 3. Fallback to aspect-ratio matching
    const ratio = w / h;
    const isPortrait = h > w;
    if (isPortrait && Math.abs(ratio - 1206 / 2622) < 0.025) {
      return createViewportForProfile("phone-iphone-16-pro");
    }
    if (!isPortrait && Math.abs(ratio - 2622 / 1206) < 0.03) {
      return {
        ...createViewportForProfile("phone-iphone-16-pro"),
        orientation: "landscape",
      };
    }
    if (isPortrait && Math.abs(ratio - 9 / 16) < 0.04) {
      return createViewportForProfile("phone-16-9-legacy");
    }
    if (!isPortrait && Math.abs(ratio - 16 / 9) < 0.04) {
      return createViewportForProfile("desktop-16-9-fhd");
    }
    if (isPortrait && Math.abs(ratio - 10 / 16) < 0.04) {
      return createViewportForProfile("tablet-android-16-10");
    }
    if (!isPortrait && Math.abs(ratio - 16 / 10) < 0.04) {
      return createViewportForProfile("desktop-16-10");
    }
    if (!isPortrait && Math.abs(ratio - 21 / 9) < 0.08) {
      return createViewportForProfile("desktop-21-9-uwfhd");
    }
    if (!isPortrait && Math.abs(ratio - 32 / 9) < 0.12) {
      return createViewportForProfile("desktop-32-9");
    }
    if (Math.abs(ratio - 4 / 3) < 0.05) {
      return createViewportForProfile("desktop-4-3");
    }
    if (Math.abs(ratio - 3 / 4) < 0.05) {
      return createViewportForProfile("tablet-ipad-pro-13");
    }
    if (isPortrait && Math.abs(ratio - 9 / 20) < 0.02) {
      return createViewportForProfile("phone-android-20-9");
    }
    if (isPortrait && Math.abs(ratio - 9 / 18) < 0.02) {
      return createViewportForProfile("phone-18-9");
    }
    if (isPortrait && ratio < 0.44) {
      return createViewportForProfile("phone-21-9-tall");
    }
    return createCustomViewport(w, h);
  }
  if (inspection.defaultOrientation === "portrait") {
    return createViewportForProfile("phone-16-9-legacy");
  }
  if (inspection.defaultOrientation === "landscape") {
    return createViewportForProfile("desktop-16-9-fhd");
  }
  return { ...DEFAULT_RESPONSIVE_VIEWPORT };
}

export function flipPreviewViewportOrientation(
  viewport: GamePreviewViewport,
): GamePreviewViewport {
  if (viewport.profileId === "responsive") {
    return viewport;
  }
  if (viewport.profileId === "custom") {
    const cw = viewport.customWidth ?? 1280;
    const ch = viewport.customHeight ?? 720;
    return {
      ...viewport,
      customWidth: ch,
      customHeight: cw,
      orientation: cw > ch ? "portrait" : "landscape",
    };
  }
  return {
    ...viewport,
    orientation: viewport.orientation === "portrait" ? "landscape" : "portrait",
  };
}

export function getViewportAspectRatio(
  viewport: GamePreviewViewport,
): number | null {
  const size = resolveEffectiveLogicalSize(viewport);
  if (!size || size.width <= 0 || size.height <= 0) return null;
  return size.width / size.height;
}

export function resolveTargetUnityResolution(
  viewport: GamePreviewViewport,
  containerSize: ResolutionSize | null,
  dpr = 1,
): ResolutionSize {
  if (viewport.profileId === "responsive") {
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
    return fitEvenWithinBox(
      containerSize.width * safeDpr,
      containerSize.height * safeDpr,
      1280,
      900,
    );
  }

  const logical = resolveEffectiveLogicalSize(viewport);
  if (!logical) {
    return { width: 1280, height: 720 };
  }

  // Fit real physical resolutions proportionally inside 1920×1920 for smooth capture/streaming
  // without upscaling or distorting portrait/ultrawide aspect ratios.
  return fitEvenWithinBox(
    logical.width,
    logical.height,
    PREVIEW_RENDER_CAP_MAX_WIDTH,
    PREVIEW_RENDER_CAP_MAX_HEIGHT,
  );
}

export function formatProfileOptionLabel(
  profile: PreviewDeviceProfile,
): string {
  if (!profile.width || !profile.height) {
    return profile.label;
  }
  return `${profile.label} · ${profile.width}×${profile.height} · ${profile.ratioLabel}`;
}

export function formatViewportSummaryLabel(
  viewport: GamePreviewViewport,
): string {
  if (viewport.profileId === "responsive") {
    return "自适应窗口";
  }
  const size = resolveEffectiveLogicalSize(viewport);
  if (viewport.profileId === "custom") {
    return size ? `自定义 · ${size.width}×${size.height}` : "自定义";
  }
  const profile = getPreviewDeviceProfile(viewport.profileId);
  if (!profile) return "自适应窗口";
  if (!size) return profile.shortLabel;
  if (profile.shortLabel.includes(profile.ratioLabel)) {
    return `${profile.shortLabel} · ${size.width}×${size.height}`;
  }
  return `${profile.shortLabel} · ${size.width}×${size.height} · ${profile.ratioLabel}`;
}

export function resolveRenderScaleDescription(
  viewport: GamePreviewViewport,
  actualSize?: ResolutionSize | null,
): string | null {
  if (viewport.profileId === "responsive") {
    return null;
  }
  const logical = resolveEffectiveLogicalSize(viewport);
  if (!logical) {
    return null;
  }
  const target = actualSize ?? resolveTargetUnityResolution(viewport, null);
  if (target.width < logical.width || target.height < logical.height) {
    return `渲染等比缩放至 ${target.width}×${target.height}（保持原始比例）`;
  }
  return null;
}

export function areViewportsEqual(
  a: GamePreviewViewport,
  b: GamePreviewViewport,
): boolean {
  return (
    a.profileId === b.profileId &&
    a.orientation === b.orientation &&
    a.customWidth === b.customWidth &&
    a.customHeight === b.customHeight &&
    Boolean(a.showSafeArea) === Boolean(b.showSafeArea)
  );
}

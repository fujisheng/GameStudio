import {
  DEFAULT_V3_BOT_AVATAR_PRESET_ID,
  DEFAULT_V3_HUMAN_AVATAR_PRESET_ID,
  isValidAvatarToneId,
  mapLegacyAvatarPresetId,
  type AvatarToneId,
  type V3AvatarPresetId,
} from "@gamestudio/protocol";

export interface AvatarToneMeta {
  id: AvatarToneId;
  label: string;
  shortLabel: string;
}

export const AVATAR_TONE_META: readonly AvatarToneMeta[] = [
  { id: "slate", label: "雾灰蓝", shortLabel: "雾灰" },
  { id: "stone", label: "冷岩灰", shortLabel: "冷岩" },
  { id: "sage", label: "鼠尾草", shortLabel: "鼠尾" },
  { id: "sand", label: "暖砂灰", shortLabel: "暖砂" },
  { id: "dusk", label: "暮烟紫", shortLabel: "暮烟" },
  { id: "iron", label: "深铁灰", shortLabel: "深铁" },
] as const;

const AVATAR_TONE_META_MAP = new Map<AvatarToneId, AvatarToneMeta>(
  AVATAR_TONE_META.map((item) => [item.id, item]),
);

export function getAvatarToneMeta(tone: AvatarToneId): AvatarToneMeta {
  return AVATAR_TONE_META_MAP.get(tone) ?? AVATAR_TONE_META[0]!;
}

export interface AvatarToneCssVars {
  bg: string;
  fg: string;
  mid: string;
}

/** Resolves CSS custom properties for a tone without hardcoding hex values. */
export function getAvatarToneCssVars(tone: AvatarToneId): AvatarToneCssVars {
  return {
    bg: `var(--gs-avatar-${tone}-bg, var(--gs-surface-elevated))`,
    fg: `var(--gs-avatar-${tone}-fg, var(--gs-text))`,
    mid: `var(--gs-avatar-${tone}-mid, var(--gs-text-muted))`,
  };
}

export type AvatarColorSlot = "fg" | "mid" | "none";

export type AvatarGlyphShape =
  | {
      tag: "circle";
      cx: number;
      cy: number;
      r: number;
      fill?: AvatarColorSlot;
      fillOpacity?: number;
      stroke?: AvatarColorSlot;
      strokeOpacity?: number;
      strokeWidth?: number;
      strokeDasharray?: string;
    }
  | {
      tag: "ellipse";
      cx: number;
      cy: number;
      rx: number;
      ry: number;
      transform?: string;
      fill?: AvatarColorSlot;
      fillOpacity?: number;
      stroke?: AvatarColorSlot;
      strokeOpacity?: number;
      strokeWidth?: number;
    }
  | {
      tag: "rect";
      x: number;
      y: number;
      width: number;
      height: number;
      rx?: number;
      fill?: AvatarColorSlot;
      fillOpacity?: number;
      stroke?: AvatarColorSlot;
      strokeOpacity?: number;
      strokeWidth?: number;
    }
  | {
      tag: "line";
      x1: number;
      y1: number;
      x2: number;
      y2: number;
      stroke: AvatarColorSlot;
      strokeOpacity?: number;
      strokeWidth?: number;
      strokeLinecap?: "round" | "butt" | "square";
    }
  | {
      tag: "polyline";
      points: string;
      fill?: AvatarColorSlot;
      fillOpacity?: number;
      stroke?: AvatarColorSlot;
      strokeOpacity?: number;
      strokeWidth?: number;
      strokeLinecap?: "round" | "butt" | "square";
      strokeLinejoin?: "round" | "miter" | "bevel";
    }
  | {
      tag: "polygon";
      points: string;
      fill?: AvatarColorSlot;
      fillOpacity?: number;
      stroke?: AvatarColorSlot;
      strokeOpacity?: number;
      strokeWidth?: number;
      strokeLinejoin?: "round" | "miter" | "bevel";
    }
  | {
      tag: "path";
      d: string;
      fill?: AvatarColorSlot;
      fillOpacity?: number;
      stroke?: AvatarColorSlot;
      strokeOpacity?: number;
      strokeWidth?: number;
      strokeLinecap?: "round" | "butt" | "square";
      strokeLinejoin?: "round" | "miter" | "bevel";
    };

export interface AvatarGlyphSpec {
  id: string;
  shapes: readonly AvatarGlyphShape[];
  cornerDot?: {
    cx: number;
    cy: number;
    r: number;
    fill: AvatarColorSlot;
  };
}

export interface AvatarPresetDefinition {
  id: V3AvatarPresetId;
  kind: "bot" | "human";
  name: string;
  defaultTone: AvatarToneId;
  glyph: AvatarGlyphSpec;
}

/** 12 Bot geometric presets ported verbatim from core/_src/avatars.py (rounded-square frame). */
export const V3_BOT_AVATAR_PRESETS: readonly AvatarPresetDefinition[] = [
  {
    id: "b01",
    kind: "bot",
    name: "星轨",
    defaultTone: "slate",
    glyph: {
      id: "orbit",
      shapes: [
        { tag: "ellipse", cx: 20, cy: 20, rx: 11, ry: 5.5, transform: "rotate(-24 20 20)", fill: "none", stroke: "fg", strokeWidth: 1.5 },
        { tag: "circle", cx: 20, cy: 20, r: 4, fill: "fg" },
        { tag: "circle", cx: 28.5, cy: 14, r: 2.1, fill: "mid" },
      ],
      cornerDot: { cx: 32, cy: 8, r: 2.2, fill: "mid" },
    },
  },
  {
    id: "b02",
    kind: "bot",
    name: "脉冲",
    defaultTone: "stone",
    glyph: {
      id: "pulse",
      shapes: [
        { tag: "rect", x: 9, y: 13, width: 22, height: 14, rx: 4, fill: "none", stroke: "fg", strokeWidth: 1.5 },
        { tag: "polyline", points: "12.5,20 16,20 18,15.5 21.5,24.5 23.5,20 27.5,20", fill: "none", stroke: "mid", strokeWidth: 1.6, strokeLinecap: "round", strokeLinejoin: "round" },
      ],
    },
  },
  {
    id: "b03",
    kind: "bot",
    name: "棱镜",
    defaultTone: "dusk",
    glyph: {
      id: "prism",
      shapes: [
        { tag: "polygon", points: "20,9 30,27 10,27", fill: "none", stroke: "fg", strokeWidth: 1.5, strokeLinejoin: "round" },
        { tag: "line", x1: 20, y1: 9, x2: 20, y2: 27, stroke: "mid", strokeWidth: 1.3 },
        { tag: "polygon", points: "20,16 25.5,27 14.5,27", fill: "mid", fillOpacity: 0.28 },
      ],
    },
  },
  {
    id: "b04",
    kind: "bot",
    name: "罗盘",
    defaultTone: "sage",
    glyph: {
      id: "compass",
      shapes: [
        { tag: "circle", cx: 20, cy: 20, r: 10, fill: "none", stroke: "fg", strokeWidth: 1.4 },
        { tag: "polygon", points: "20,12.5 23,20 20,27.5 17,20", fill: "fg", fillOpacity: 0.22, stroke: "fg", strokeWidth: 1.2, strokeLinejoin: "round" },
        { tag: "polygon", points: "20,12.5 23,20 17,20", fill: "mid" },
      ],
    },
  },
  {
    id: "b05",
    kind: "bot",
    name: "蓝图",
    defaultTone: "slate",
    glyph: {
      id: "blueprint",
      shapes: [
        { tag: "rect", x: 10, y: 10, width: 20, height: 20, rx: 3, fill: "none", stroke: "fg", strokeWidth: 1.4 },
        { tag: "line", x1: 10, y1: 17, x2: 30, y2: 17, stroke: "fg", strokeOpacity: 0.5, strokeWidth: 1.1 },
        { tag: "line", x1: 20, y1: 17, x2: 20, y2: 30, stroke: "fg", strokeOpacity: 0.5, strokeWidth: 1.1 },
        { tag: "rect", x: 13, y: 20, width: 4, height: 7, rx: 1, fill: "mid" },
        { tag: "circle", cx: 25, cy: 13.5, r: 1.4, fill: "mid" },
      ],
    },
  },
  {
    id: "b06",
    kind: "bot",
    name: "谐波",
    defaultTone: "iron",
    glyph: {
      id: "wave",
      shapes: [
        { tag: "line", x1: 11, y1: 17, x2: 11, y2: 23, stroke: "fg", strokeWidth: 2, strokeLinecap: "round" },
        { tag: "line", x1: 15.5, y1: 13, x2: 15.5, y2: 27, stroke: "mid", strokeWidth: 2, strokeLinecap: "round" },
        { tag: "line", x1: 20, y1: 10.5, x2: 20, y2: 29.5, stroke: "fg", strokeWidth: 2, strokeLinecap: "round" },
        { tag: "line", x1: 24.5, y1: 14.5, x2: 24.5, y2: 25.5, stroke: "mid", strokeWidth: 2, strokeLinecap: "round" },
        { tag: "line", x1: 29, y1: 17.5, x2: 29, y2: 22.5, stroke: "fg", strokeWidth: 2, strokeLinecap: "round" },
      ],
    },
  },
  {
    id: "b07",
    kind: "bot",
    name: "灯塔",
    defaultTone: "sand",
    glyph: {
      id: "beacon",
      shapes: [
        { tag: "polygon", points: "16,29 24,29 22,16 18,16", fill: "fg", fillOpacity: 0.28, stroke: "fg", strokeWidth: 1.4, strokeLinejoin: "round" },
        { tag: "circle", cx: 20, cy: 13.5, r: 2.8, fill: "mid" },
        { tag: "path", d: "M 13 13.5 A 7 7 0 0 1 15 8.8", fill: "none", stroke: "fg", strokeWidth: 1.3, strokeLinecap: "round" },
        { tag: "path", d: "M 27 13.5 A 7 7 0 0 0 25 8.8", fill: "none", stroke: "fg", strokeWidth: 1.3, strokeLinecap: "round" },
      ],
    },
  },
  {
    id: "b08",
    kind: "bot",
    name: "星云",
    defaultTone: "dusk",
    glyph: {
      id: "nodes",
      shapes: [
        { tag: "line", x1: 13, y1: 14, x2: 26, y2: 12, stroke: "fg", strokeOpacity: 0.6, strokeWidth: 1.2 },
        { tag: "line", x1: 13, y1: 14, x2: 20, y2: 25, stroke: "fg", strokeOpacity: 0.6, strokeWidth: 1.2 },
        { tag: "line", x1: 26, y1: 12, x2: 20, y2: 25, stroke: "fg", strokeOpacity: 0.6, strokeWidth: 1.2 },
        { tag: "line", x1: 20, y1: 25, x2: 28, y2: 27, stroke: "fg", strokeOpacity: 0.6, strokeWidth: 1.2 },
        { tag: "circle", cx: 13, cy: 14, r: 2.6, fill: "fg" },
        { tag: "circle", cx: 26, cy: 12, r: 2.2, fill: "mid" },
        { tag: "circle", cx: 20, cy: 25, r: 3, fill: "mid" },
        { tag: "circle", cx: 28, cy: 27, r: 1.9, fill: "fg" },
      ],
    },
  },
  {
    id: "b09",
    kind: "bot",
    name: "护盾",
    defaultTone: "sage",
    glyph: {
      id: "shield",
      shapes: [
        { tag: "path", d: "M 20 9.5 L 29 13 V 20.5 C 29 25.5 24.8 28.8 20 30.8 C 15.2 28.8 11 25.5 11 20.5 V 13 Z", fill: "fg", fillOpacity: 0.16, stroke: "fg", strokeWidth: 1.4, strokeLinejoin: "round" },
        { tag: "polyline", points: "16,20 19,23 24.5,16.5", fill: "none", stroke: "mid", strokeWidth: 1.8, strokeLinecap: "round", strokeLinejoin: "round" },
      ],
    },
  },
  {
    id: "b10",
    kind: "bot",
    name: "折纸",
    defaultTone: "stone",
    glyph: {
      id: "origami",
      shapes: [
        { tag: "polygon", points: "10,20 28,11 22,29 18,21", fill: "fg", fillOpacity: 0.26, stroke: "fg", strokeWidth: 1.35, strokeLinejoin: "round" },
        { tag: "polygon", points: "18,21 28,11 22,29", fill: "mid", fillOpacity: 0.45 },
      ],
    },
  },
  {
    id: "b11",
    kind: "bot",
    name: "晶格",
    defaultTone: "iron",
    glyph: {
      id: "lattice",
      shapes: [
        { tag: "rect", x: 11, y: 11, width: 7, height: 7, rx: 1.8, fill: "fg" },
        { tag: "rect", x: 22, y: 11, width: 7, height: 7, rx: 1.8, fill: "mid", fillOpacity: 0.65 },
        { tag: "rect", x: 11, y: 22, width: 7, height: 7, rx: 1.8, fill: "mid", fillOpacity: 0.35 },
        { tag: "rect", x: 22, y: 22, width: 7, height: 7, rx: 1.8, fill: "none", stroke: "fg", strokeWidth: 1.4 },
      ],
    },
  },
  {
    id: "b12",
    kind: "bot",
    name: "透镜",
    defaultTone: "sand",
    glyph: {
      id: "lens",
      shapes: [
        { tag: "circle", cx: 20, cy: 20, r: 9.5, fill: "none", stroke: "fg", strokeWidth: 1.4 },
        { tag: "circle", cx: 20, cy: 20, r: 5, fill: "mid", fillOpacity: 0.32, stroke: "mid", strokeWidth: 1.3 },
        { tag: "circle", cx: 18, cy: 18, r: 1.4, fill: "fg" },
      ],
    },
  },
] as const;

/** 12 Human geometric presets ported verbatim from core/_src/avatars.py (circular frame). */
export const V3_HUMAN_AVATAR_PRESETS: readonly AvatarPresetDefinition[] = [
  {
    id: "h01",
    kind: "human",
    name: "晨山",
    defaultTone: "slate",
    glyph: {
      id: "hills",
      shapes: [
        { tag: "circle", cx: 25.5, cy: 13.5, r: 2.7, fill: "mid" },
        { tag: "path", d: "M 8.5 27.5 L 17 17 L 23 23.5 L 27.5 19 L 32 27.5 Z", fill: "fg", fillOpacity: 0.82 },
        { tag: "path", d: "M 17 17 L 23 23.5 L 15 27.5 L 8.5 27.5 Z", fill: "mid", fillOpacity: 0.35 },
      ],
    },
  },
  {
    id: "h02",
    kind: "human",
    name: "弦月",
    defaultTone: "dusk",
    glyph: {
      id: "crescent",
      shapes: [
        { tag: "path", d: "M 24.5 12 A 9.5 9.5 0 1 0 28 24.8 A 7.5 7.5 0 1 1 24.5 12 Z", fill: "fg" },
        { tag: "circle", cx: 25.5, cy: 15.5, r: 1.5, fill: "mid" },
      ],
    },
  },
  {
    id: "h03",
    kind: "human",
    name: "镜框",
    defaultTone: "stone",
    glyph: {
      id: "glasses",
      shapes: [
        { tag: "circle", cx: 14.2, cy: 20, r: 4.6, fill: "none", stroke: "fg", strokeWidth: 1.6 },
        { tag: "circle", cx: 25.8, cy: 20, r: 4.6, fill: "none", stroke: "fg", strokeWidth: 1.6 },
        { tag: "path", d: "M 18.8 19.6 Q 20 17.8 21.2 19.6", fill: "none", stroke: "mid", strokeWidth: 1.6, strokeLinecap: "round" },
        { tag: "line", x1: 9.6, y1: 19, x2: 7.2, y2: 17.8, stroke: "fg", strokeWidth: 1.4, strokeLinecap: "round" },
        { tag: "line", x1: 30.4, y1: 19, x2: 32.8, y2: 17.8, stroke: "fg", strokeWidth: 1.4, strokeLinecap: "round" },
      ],
    },
  },
  {
    id: "h04",
    kind: "human",
    name: "松叶",
    defaultTone: "sage",
    glyph: {
      id: "leaf",
      shapes: [
        { tag: "path", d: "M 12 28 C 12 16 21 10 29 10 C 29 19 23 28 12 28 Z", fill: "fg", fillOpacity: 0.28, stroke: "fg", strokeWidth: 1.4, strokeLinejoin: "round" },
        { tag: "line", x1: 12.5, y1: 27.5, x2: 25, y2: 14.5, stroke: "mid", strokeWidth: 1.5, strokeLinecap: "round" },
      ],
    },
  },
  {
    id: "h05",
    kind: "human",
    name: "纸舟",
    defaultTone: "slate",
    glyph: {
      id: "boat",
      shapes: [
        { tag: "polygon", points: "20,10 20,22 27.5,22", fill: "fg" },
        { tag: "polygon", points: "18.5,14 18.5,22 12.5,22", fill: "mid", fillOpacity: 0.72 },
        { tag: "path", d: "M 9.5 24 H 30.5 L 27.5 28.5 H 12.5 Z", fill: "fg", fillOpacity: 0.78 },
      ],
    },
  },
  {
    id: "h06",
    kind: "human",
    name: "叠石",
    defaultTone: "iron",
    glyph: {
      id: "pebbles",
      shapes: [
        { tag: "ellipse", cx: 20, cy: 26.5, rx: 9, ry: 3.2, fill: "fg", fillOpacity: 0.72 },
        { tag: "ellipse", cx: 20, cy: 20.5, rx: 6.5, ry: 2.8, fill: "fg", fillOpacity: 0.9 },
        { tag: "ellipse", cx: 20, cy: 14.8, rx: 4.2, ry: 2.4, fill: "mid" },
      ],
    },
  },
  {
    id: "h07",
    kind: "human",
    name: "流云",
    defaultTone: "stone",
    glyph: {
      id: "cloud",
      shapes: [
        { tag: "path", d: "M 12.5 25.5 H 27 A 4.3 4.3 0 0 0 26.8 17 A 6.2 6.2 0 0 0 15.2 15.8 A 4.6 4.6 0 0 0 12.5 25.5 Z", fill: "fg", fillOpacity: 0.28, stroke: "fg", strokeWidth: 1.4, strokeLinejoin: "round" },
        { tag: "circle", cx: 24, cy: 21, r: 1.4, fill: "mid" },
      ],
    },
  },
  {
    id: "h08",
    kind: "human",
    name: "书脊",
    defaultTone: "sand",
    glyph: {
      id: "book",
      shapes: [
        { tag: "rect", x: 11, y: 11, width: 6, height: 18, rx: 1.5, fill: "fg", fillOpacity: 0.8 },
        { tag: "rect", x: 18, y: 13, width: 5, height: 16, rx: 1.3, fill: "mid", fillOpacity: 0.8 },
        { tag: "rect", x: 24, y: 10, width: 5, height: 19, rx: 1.4, fill: "none", stroke: "fg", strokeWidth: 1.3 },
      ],
    },
  },
  {
    id: "h09",
    kind: "human",
    name: "键帽",
    defaultTone: "iron",
    glyph: {
      id: "keycap",
      shapes: [
        { tag: "rect", x: 10, y: 11, width: 20, height: 18, rx: 4, fill: "none", stroke: "fg", strokeWidth: 1.4 },
        { tag: "rect", x: 13, y: 13, width: 14, height: 11, rx: 2.5, fill: "fg", fillOpacity: 0.2 },
        { tag: "circle", cx: 20, cy: 18.5, r: 2.2, fill: "mid" },
      ],
    },
  },
  {
    id: "h10",
    kind: "human",
    name: "声环",
    defaultTone: "dusk",
    glyph: {
      id: "ring",
      shapes: [
        { tag: "circle", cx: 20, cy: 20, r: 9.5, fill: "none", stroke: "fg", strokeWidth: 1.4, strokeDasharray: "14 4" },
        { tag: "circle", cx: 20, cy: 20, r: 5, fill: "none", stroke: "mid", strokeWidth: 1.8 },
        { tag: "circle", cx: 20, cy: 20, r: 1.7, fill: "fg" },
      ],
    },
  },
  {
    id: "h11",
    kind: "human",
    name: "晨杯",
    defaultTone: "sand",
    glyph: {
      id: "cup",
      shapes: [
        { tag: "path", d: "M 11 16 H 25 V 23 A 5 5 0 0 1 20 28 H 16 A 5 5 0 0 1 11 23 Z", fill: "fg", fillOpacity: 0.28, stroke: "fg", strokeWidth: 1.4 },
        { tag: "path", d: "M 25 18 H 27.5 A 2.5 2.5 0 0 1 27.5 23 H 25", fill: "none", stroke: "fg", strokeWidth: 1.3 },
        { tag: "path", d: "M 15.5 11.5 Q 16.5 13.5 15.5 14.5 M 20 10.5 Q 21 12.5 20 14", fill: "none", stroke: "mid", strokeWidth: 1.3, strokeLinecap: "round" },
      ],
    },
  },
  {
    id: "h12",
    kind: "human",
    name: "微笑",
    defaultTone: "sage",
    glyph: {
      id: "smile",
      shapes: [
        { tag: "circle", cx: 15, cy: 16.5, r: 1.7, fill: "fg" },
        { tag: "circle", cx: 25, cy: 16.5, r: 1.7, fill: "fg" },
        { tag: "path", d: "M 13.5 23.2 Q 20 28.2 26.5 23.2", fill: "none", stroke: "mid", strokeWidth: 1.8, strokeLinecap: "round" },
      ],
    },
  },
] as const;

export const V3_AVATAR_PRESETS: readonly AvatarPresetDefinition[] = [
  ...V3_BOT_AVATAR_PRESETS,
  ...V3_HUMAN_AVATAR_PRESETS,
];

const V3_PRESET_MAP = new Map<V3AvatarPresetId, AvatarPresetDefinition>(
  V3_AVATAR_PRESETS.map((preset) => [preset.id, preset]),
);

export function getV3AvatarPreset(
  presetId: string | null | undefined,
  fallbackKind: "bot" | "human" = "human",
): AvatarPresetDefinition {
  const fallbackId =
    fallbackKind === "bot"
      ? DEFAULT_V3_BOT_AVATAR_PRESET_ID
      : DEFAULT_V3_HUMAN_AVATAR_PRESET_ID;
  const mapped = mapLegacyAvatarPresetId(presetId, fallbackId);
  return V3_PRESET_MAP.get(mapped) ?? V3_PRESET_MAP.get(fallbackId)!;
}

export function resolveAvatarTone(
  preset: AvatarPresetDefinition,
  toneOverride?: string | null,
): AvatarToneId {
  return isValidAvatarToneId(toneOverride) ? toneOverride : preset.defaultTone;
}

import {
  DEFAULT_USER_AVATAR_PRESET_ID,
  resolveEffectiveAvatarId,
  type UserAvatarPresetId,
} from "@gamestudio/protocol";

export type AvatarShapeSpec =
  | {
      tag: "circle";
      cx: number;
      cy: number;
      r: number;
      fill?: string;
      stroke?: string;
      strokeWidth?: number;
      opacity?: number;
    }
  | {
      tag: "ellipse";
      cx: number;
      cy: number;
      rx: number;
      ry: number;
      fill?: string;
      stroke?: string;
      strokeWidth?: number;
      opacity?: number;
    }
  | {
      tag: "rect";
      x: number;
      y: number;
      width: number;
      height: number;
      rx?: number;
      fill?: string;
      stroke?: string;
      strokeWidth?: number;
      opacity?: number;
    }
  | {
      tag: "path";
      d: string;
      fill?: string;
      stroke?: string;
      strokeWidth?: number;
      strokeLinecap?: "round" | "butt" | "square";
      strokeLinejoin?: "round" | "miter" | "bevel";
      opacity?: number;
    }
  | {
      tag: "polygon";
      points: string;
      fill?: string;
      stroke?: string;
      strokeWidth?: number;
      opacity?: number;
    };

export interface UserAvatarPreset {
  id: UserAvatarPresetId;
  label: string;
  bg: string;
  shapes: readonly AvatarShapeSpec[];
}

/**
 * 8 built-in GameStudio avatar presets.
 * All palette hex values live in this TS module to keep component TSX files
 * strictly free of hardcoded colors.
 */
export const USER_AVATAR_PRESETS: readonly UserAvatarPreset[] = [
  {
    id: "preset-1",
    label: "制作人",
    bg: "#2b3556",
    shapes: [
      { tag: "circle", cx: 20, cy: 20, r: 16, fill: "#384673", opacity: 0.7 },
      { tag: "rect", x: 9, y: 15, width: 22, height: 12, rx: 6, fill: "#f4f6fb" },
      { tag: "path", d: "M15 18.5v5M12.5 21h5", stroke: "#2b3556", strokeWidth: 2, strokeLinecap: "round" },
      { tag: "circle", cx: 24.5, cy: 19.8, r: 1.3, fill: "#7c93ff" },
      { tag: "circle", cx: 27, cy: 22.2, r: 1.3, fill: "#f59e0b" },
    ],
  },
  {
    id: "preset-2",
    label: "像素狐",
    bg: "#8c3d2a",
    shapes: [
      { tag: "polygon", points: "10,19 12,8 19,15", fill: "#f59e62" },
      { tag: "polygon", points: "30,19 28,8 21,15", fill: "#f59e62" },
      { tag: "polygon", points: "11.5,17 13,10.5 17.5,15", fill: "#fde2c7" },
      { tag: "polygon", points: "28.5,17 27,10.5 22.5,15", fill: "#fde2c7" },
      { tag: "path", d: "M9 21c0-6 4.8-9.5 11-9.5s11 3.5 11 9.5c0 6.5-5 11-11 11s-11-4.5-11-11z", fill: "#f27d42" },
      { tag: "path", d: "M10.5 23.5c2.8 0 6.2 2.4 9.5 8.2 3.3-5.8 6.7-8.2 9.5-8.2-1.8 5.2-5.4 8.5-9.5 8.5s-7.7-3.3-9.5-8.5z", fill: "#fff7ef" },
      { tag: "circle", cx: 15.8, cy: 21, r: 1.5, fill: "#2a1810" },
      { tag: "circle", cx: 24.2, cy: 21, r: 1.5, fill: "#2a1810" },
      { tag: "circle", cx: 20, cy: 25.5, r: 1.6, fill: "#2a1810" },
    ],
  },
  {
    id: "preset-3",
    label: "灵猫",
    bg: "#4a2c5a",
    shapes: [
      { tag: "polygon", points: "10,20 11,9 18,14", fill: "#e9dff5" },
      { tag: "polygon", points: "30,20 29,9 22,14", fill: "#e9dff5" },
      { tag: "polygon", points: "12,18 12.6,11.5 17,14.8", fill: "#f0a7c7" },
      { tag: "polygon", points: "28,18 27.4,11.5 23,14.8", fill: "#f0a7c7" },
      { tag: "ellipse", cx: 20, cy: 22.5, rx: 11, ry: 9.5, fill: "#f5effa" },
      { tag: "circle", cx: 15.8, cy: 21.8, r: 1.6, fill: "#321942" },
      { tag: "circle", cx: 24.2, cy: 21.8, r: 1.6, fill: "#321942" },
      { tag: "path", d: "M18.6 25.2h2.8l-1.4 1.6z", fill: "#e07aa7" },
      { tag: "path", d: "M17.2 27.4c1 1 2 1 2.8.1.8.9 1.8.9 2.8-.1", stroke: "#4a2c5a", strokeWidth: 1.4, strokeLinecap: "round" },
    ],
  },
  {
    id: "preset-4",
    label: "勇者",
    bg: "#1f5f5b",
    shapes: [
      { tag: "path", d: "M19 6h2c5 0 8 2.8 8 6.5v1.5H11v-1.5C11 8.8 14 6 19 6z", fill: "#6ee7c8" },
      { tag: "path", d: "M10 19c0-5.8 4.4-9 10-9s10 3.2 10 9v6c0 4.5-4.4 8-10 8s-10-3.5-10-8v-6z", fill: "#e6f2ef" },
      { tag: "rect", x: 12.5, y: 17, width: 15, height: 6, rx: 2.5, fill: "#133a38" },
      { tag: "rect", x: 15.2, y: 19, width: 3.2, height: 2, rx: 1, fill: "#5eead4" },
      { tag: "rect", x: 21.6, y: 19, width: 3.2, height: 2, rx: 1, fill: "#5eead4" },
      { tag: "rect", x: 18.8, y: 24.5, width: 2.4, height: 6, rx: 1, fill: "#8fb6af" },
    ],
  },
  {
    id: "preset-5",
    label: "机甲",
    bg: "#1d4466",
    shapes: [
      { tag: "path", d: "M20 7.5v4.5", stroke: "#7dd3fc", strokeWidth: 2, strokeLinecap: "round" },
      { tag: "circle", cx: 20, cy: 7, r: 2, fill: "#7dd3fc" },
      { tag: "rect", x: 7, y: 17.5, width: 3, height: 7, rx: 1.5, fill: "#93c5fd" },
      { tag: "rect", x: 30, y: 17.5, width: 3, height: 7, rx: 1.5, fill: "#93c5fd" },
      { tag: "rect", x: 9.5, y: 12, width: 21, height: 18, rx: 5, fill: "#e8f2fc" },
      { tag: "rect", x: 12.5, y: 16, width: 15, height: 8, rx: 3, fill: "#12293e" },
      { tag: "circle", cx: 16.5, cy: 20, r: 1.8, fill: "#38bdf8" },
      { tag: "circle", cx: 23.5, cy: 20, r: 1.8, fill: "#38bdf8" },
      { tag: "rect", x: 16, y: 26, width: 8, height: 2, rx: 1, fill: "#6495bd" },
    ],
  },
  {
    id: "preset-6",
    label: "宇航员",
    bg: "#1b2845",
    shapes: [
      { tag: "circle", cx: 10.5, cy: 10, r: 1, fill: "#fef08a", opacity: 0.9 },
      { tag: "circle", cx: 30.5, cy: 9.5, r: 1.2, fill: "#e0f2fe", opacity: 0.85 },
      { tag: "circle", cx: 20, cy: 21, r: 12, fill: "#f1f5f9" },
      { tag: "ellipse", cx: 20, cy: 20.5, rx: 8.6, ry: 7.2, fill: "#1d4ed8" },
      { tag: "path", d: "M14 18.2c1.2-2.2 3.5-3.4 6.2-3.4", stroke: "#bae6fd", strokeWidth: 2, strokeLinecap: "round", opacity: 0.85 },
      { tag: "circle", cx: 24.5, cy: 23, r: 1.4, fill: "#93c5fd", opacity: 0.55 },
      { tag: "rect", x: 14, y: 31, width: 12, height: 4, rx: 2, fill: "#cbd5e1" },
    ],
  },
  {
    id: "preset-7",
    label: "音律",
    bg: "#7a2e4d",
    shapes: [
      { tag: "circle", cx: 20, cy: 22, r: 8.8, fill: "#ffe4ec" },
      { tag: "path", d: "M10.5 21.5a9.5 9.5 0 0 1 19 0", stroke: "#fbcfe8", strokeWidth: 2.8, strokeLinecap: "round" },
      { tag: "rect", x: 7.5, y: 18.5, width: 4.5, height: 8, rx: 2.2, fill: "#fb7185" },
      { tag: "rect", x: 28, y: 18.5, width: 4.5, height: 8, rx: 2.2, fill: "#fb7185" },
      { tag: "circle", cx: 17, cy: 22, r: 1.5, fill: "#4c1d33" },
      { tag: "circle", cx: 23, cy: 22, r: 1.5, fill: "#4c1d33" },
      { tag: "path", d: "M17.5 26c1.4 1.3 3.6 1.3 5 0", stroke: "#7a2e4d", strokeWidth: 1.5, strokeLinecap: "round" },
    ],
  },
  {
    id: "preset-8",
    label: "史莱姆",
    bg: "#2d5a3d",
    shapes: [
      { tag: "path", d: "M9 24.5C9 15.5 14 10 20 10s11 5.5 11 14.5c0 4.8-4.5 7.5-11 7.5S9 29.3 9 24.5z", fill: "#86efac" },
      { tag: "path", d: "M13.5 18.5c1.1-2.7 3-4.3 5.2-4.8", stroke: "#dcfce7", strokeWidth: 2.2, strokeLinecap: "round", opacity: 0.9 },
      { tag: "circle", cx: 16, cy: 22.8, r: 1.7, fill: "#143521" },
      { tag: "circle", cx: 24, cy: 22.8, r: 1.7, fill: "#143521" },
      { tag: "circle", cx: 13.5, cy: 25.4, r: 1.6, fill: "#f9a8d4", opacity: 0.65 },
      { tag: "circle", cx: 26.5, cy: 25.4, r: 1.6, fill: "#f9a8d4", opacity: 0.65 },
      { tag: "path", d: "M17.8 26.2c1.2 1.1 3.2 1.1 4.4 0", stroke: "#143521", strokeWidth: 1.6, strokeLinecap: "round" },
    ],
  },
];

export const DEFAULT_USER_AVATAR_PRESET: UserAvatarPreset =
  USER_AVATAR_PRESETS.find((p) => p.id === DEFAULT_USER_AVATAR_PRESET_ID) ??
  USER_AVATAR_PRESETS[0]!;

export function getUserAvatarPreset(
  avatarId: string | null | undefined,
): UserAvatarPreset {
  const effectiveId = resolveEffectiveAvatarId(avatarId);
  return (
    USER_AVATAR_PRESETS.find((preset) => preset.id === effectiveId) ??
    DEFAULT_USER_AVATAR_PRESET
  );
}

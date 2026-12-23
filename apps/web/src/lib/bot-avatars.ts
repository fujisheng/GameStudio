import {
  DEFAULT_BOT_AVATAR_PRESET_ID,
  resolveEffectiveBotAvatarId,
  type BotAvatarPresetId,
} from "@gamestudio/protocol";
import type { AvatarShapeSpec } from "./user-avatars";

export interface BotAvatarPreset {
  id: BotAvatarPresetId;
  label: string;
  roleHint: string;
  bg: string;
  shapes: readonly AvatarShapeSpec[];
}

export const BOT_AVATAR_PRESETS: readonly BotAvatarPreset[] = [
  {
    id: "bot-1",
    label: "星领",
    roleHint: "总控协调",
    bg: "#1E293B",
    shapes: [
      { tag: "rect", x: 18.5, y: 4, width: 3, height: 6, rx: 1.5, fill: "#60A5FA" },
      { tag: "circle", cx: 20, cy: 4.5, r: 2.6, fill: "#93C5FD" },
      { tag: "rect", x: 8, y: 10, width: 24, height: 22, rx: 7, fill: "#334155", stroke: "#60A5FA", strokeWidth: 1.5 },
      { tag: "rect", x: 12, y: 15, width: 16, height: 10, rx: 4, fill: "#0F172A" },
      { tag: "circle", cx: 16, cy: 20, r: 2.2, fill: "#38BDF8" },
      { tag: "circle", cx: 24, cy: 20, r: 2.2, fill: "#38BDF8" },
      { tag: "path", d: "M16 28.2h8", stroke: "#93C5FD", strokeWidth: 1.8, strokeLinecap: "round" },
    ],
  },
  {
    id: "bot-2",
    label: "蓝图",
    roleHint: "策划叙事",
    bg: "#1F2937",
    shapes: [
      { tag: "polygon", points: "20,4 24,10 16,10", fill: "#FBBF24" },
      { tag: "rect", x: 8.5, y: 11, width: 23, height: 21, rx: 6, fill: "#FEF3C7", stroke: "#D97706", strokeWidth: 1.5 },
      { tag: "rect", x: 12.5, y: 16, width: 15, height: 8, rx: 3, fill: "#1F2937" },
      { tag: "path", d: "M15 20h2.5M22.5 20H25", stroke: "#FCD34D", strokeWidth: 2.2, strokeLinecap: "round" },
      { tag: "path", d: "M16 27.5c1.3 1.4 6.7 1.4 8 0", stroke: "#B45309", strokeWidth: 1.8, strokeLinecap: "round" },
    ],
  },
  {
    id: "bot-3",
    label: "棱镜",
    roleHint: "美术视觉",
    bg: "#312E81",
    shapes: [
      { tag: "circle", cx: 12, cy: 11, r: 3.5, fill: "#F472B6" },
      { tag: "circle", cx: 28, cy: 11, r: 3.5, fill: "#A78BFA" },
      { tag: "rect", x: 9, y: 11, width: 22, height: 21, rx: 8, fill: "#E0E7FF" },
      { tag: "rect", x: 12, y: 16, width: 16, height: 9, rx: 4.5, fill: "#1E1B4B" },
      { tag: "circle", cx: 16.5, cy: 20.5, r: 2.3, fill: "#F472B6" },
      { tag: "circle", cx: 23.5, cy: 20.5, r: 2.3, fill: "#34D399" },
      { tag: "path", d: "M17 28h6", stroke: "#4F46E5", strokeWidth: 1.8, strokeLinecap: "round" },
    ],
  },
  {
    id: "bot-4",
    label: "脉冲",
    roleHint: "程序开发",
    bg: "#064E3B",
    shapes: [
      { tag: "rect", x: 14, y: 6, width: 12, height: 5, rx: 2, fill: "#10B981" },
      { tag: "rect", x: 8, y: 11, width: 24, height: 21, rx: 5, fill: "#0F172A", stroke: "#34D399", strokeWidth: 1.5 },
      { tag: "path", d: "M13 19l3-3 3 3M22 19h5", stroke: "#6EE7B7", strokeWidth: 2, strokeLinecap: "round", strokeLinejoin: "round" },
      { tag: "rect", x: 13, y: 25, width: 14, height: 3, rx: 1.5, fill: "#10B981", opacity: 0.85 },
    ],
  },
  {
    id: "bot-5",
    label: "罗盘",
    roleHint: "测试审查",
    bg: "#1E3A5F",
    shapes: [
      { tag: "circle", cx: 20, cy: 20.5, r: 12.5, fill: "#F1F5F9", stroke: "#0EA5E9", strokeWidth: 1.8 },
      { tag: "rect", x: 11, y: 15, width: 18, height: 9, rx: 4, fill: "#0F172A" },
      { tag: "circle", cx: 16, cy: 19.5, r: 2.3, fill: "#38BDF8" },
      { tag: "circle", cx: 24, cy: 19.5, r: 2.3, fill: "#38BDF8" },
      { tag: "circle", cx: 24, cy: 19.5, r: 4, stroke: "#0EA5E9", strokeWidth: 1.2 },
      { tag: "path", d: "M16 27.5l2.5 2 5.5-3.5", stroke: "#0284C7", strokeWidth: 1.8, strokeLinecap: "round", strokeLinejoin: "round" },
    ],
  },
  {
    id: "bot-6",
    label: "谐波",
    roleHint: "音频音效",
    bg: "#4C1D95",
    shapes: [
      { tag: "rect", x: 5, y: 16, width: 4, height: 10, rx: 2, fill: "#C4B5FD" },
      { tag: "rect", x: 31, y: 16, width: 4, height: 10, rx: 2, fill: "#C4B5FD" },
      { tag: "rect", x: 9.5, y: 10.5, width: 21, height: 21.5, rx: 8, fill: "#EDE9FE" },
      { tag: "rect", x: 13, y: 16.5, width: 14, height: 7.5, rx: 3.5, fill: "#2E1065" },
      { tag: "path", d: "M15.5 20.5v-1.8M18 22v-3.5M20.5 21.5v-2.5M23 22v-3.5M25.5 20.5v-1.8", stroke: "#A78BFA", strokeWidth: 1.6, strokeLinecap: "round" },
      { tag: "path", d: "M17 28c1.5 1.2 4.5 1.2 6 0", stroke: "#6D28D9", strokeWidth: 1.8, strokeLinecap: "round" },
    ],
  },
  {
    id: "bot-7",
    label: "灯塔",
    roleHint: "运维发布",
    bg: "#7C2D12",
    shapes: [
      { tag: "circle", cx: 20, cy: 6.5, r: 3, fill: "#FDBA74" },
      { tag: "rect", x: 9, y: 10.5, width: 22, height: 22, rx: 5.5, fill: "#FFEDD5", stroke: "#EA580C", strokeWidth: 1.5 },
      { tag: "rect", x: 12, y: 15, width: 16, height: 9, rx: 3, fill: "#1C1917" },
      { tag: "rect", x: 14.5, y: 18, width: 4, height: 3, rx: 1, fill: "#FB923C" },
      { tag: "rect", x: 21.5, y: 18, width: 4, height: 3, rx: 1, fill: "#FB923C" },
      { tag: "rect", x: 15, y: 27, width: 10, height: 2.5, rx: 1.2, fill: "#C2410C" },
    ],
  },
  {
    id: "bot-8",
    label: "星云",
    roleHint: "调研分析",
    bg: "#0F172A",
    shapes: [
      { tag: "circle", cx: 20, cy: 20, r: 13, fill: "#1E293B", stroke: "#14B8A6", strokeWidth: 1.6 },
      { tag: "rect", x: 12, y: 14.5, width: 16, height: 10, rx: 5, fill: "#042F2E" },
      { tag: "circle", cx: 16.5, cy: 19.5, r: 2.1, fill: "#2DD4BF" },
      { tag: "circle", cx: 23.5, cy: 19.5, r: 2.1, fill: "#5EEAD4" },
      { tag: "path", d: "M15 28h10", stroke: "#2DD4BF", strokeWidth: 1.6, strokeLinecap: "round" },
      { tag: "circle", cx: 30, cy: 9.5, r: 2.2, fill: "#99F6E4" },
    ],
  },
];

const BOT_AVATAR_MAP = new Map<BotAvatarPresetId, BotAvatarPreset>(
  BOT_AVATAR_PRESETS.map((p) => [p.id, p]),
);

export function getBotAvatarPreset(
  avatarId: string | null | undefined,
  fallbackId: BotAvatarPresetId = DEFAULT_BOT_AVATAR_PRESET_ID,
): BotAvatarPreset {
  const effective = resolveEffectiveBotAvatarId(avatarId, fallbackId);
  return BOT_AVATAR_MAP.get(effective) ?? BOT_AVATAR_PRESETS[0]!;
}

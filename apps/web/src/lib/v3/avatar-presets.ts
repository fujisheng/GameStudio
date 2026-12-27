import {
  DEFAULT_STUDIO_BOT_AVATAR_PRESET_ID,
  DEFAULT_STUDIO_HUMAN_AVATAR_PRESET_ID,
  isValidAvatarToneId,
  mapToStudioAvatarPresetId,
  type AvatarToneId,
  type StudioAvatarPresetId,
  type StudioAvatarRoleKey,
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

/** Resolves CSS custom properties for fallback avatar tone without hardcoding hex values. */
export function getAvatarToneCssVars(tone: AvatarToneId): AvatarToneCssVars {
  return {
    bg: `var(--gs-avatar-${tone}-bg, var(--gs-surface-elevated))`,
    fg: `var(--gs-avatar-${tone}-fg, var(--gs-text))`,
    mid: `var(--gs-avatar-${tone}-mid, var(--gs-text-muted))`,
  };
}

export interface StudioAvatarRoleMeta {
  key: StudioAvatarRoleKey;
  label: string;
}

/** 9 occupational categories (4 avatars each = 36 total). */
export const STUDIO_AVATAR_ROLES: readonly StudioAvatarRoleMeta[] = [
  { key: "producer", label: "制作人 / 主管" },
  { key: "designer", label: "游戏策划" },
  { key: "engineer", label: "程序 / 引擎" },
  { key: "art2d", label: "2D 原画 / UI" },
  { key: "art3d", label: "3D 建模 / 动作" },
  { key: "vfx", label: "特效 / 技术美术" },
  { key: "audio", label: "音频 / 音效" },
  { key: "qa", label: "QA 测试" },
  { key: "ops", label: "发行 / 运营" },
] as const;

export interface AvatarPresetDefinition {
  id: StudioAvatarPresetId;
  kind: "unified" | "bot" | "human";
  roleKey: StudioAvatarRoleKey;
  roleLabel: string;
  name: string;
  label: string;
  file: string;
  defaultTone: AvatarToneId;
}

/** 36 Style A unified occupational avatars (shared 100% by humans and bots). */
export const STUDIO_AVATAR_PRESETS: readonly AvatarPresetDefinition[] = [
  // producer (4)
  { id: "studio-a-producer-1-otter-headset", kind: "unified", roleKey: "producer", roleLabel: "制作人 / 主管", name: "耳机水獭", label: "耳机水獭", file: "producer-1-otter-headset.webp", defaultTone: "slate" },
  { id: "studio-a-producer-2-bear-director", kind: "unified", roleKey: "producer", roleLabel: "制作人 / 主管", name: "导演小熊", label: "导演小熊", file: "producer-2-bear-director.webp", defaultTone: "sand" },
  { id: "studio-a-producer-3-shiba-compass", kind: "unified", roleKey: "producer", roleLabel: "制作人 / 主管", name: "指南针柴犬", label: "指南针柴犬", file: "producer-3-shiba-compass.webp", defaultTone: "sand" },
  { id: "studio-a-producer-4-cat-clipboard", kind: "unified", roleKey: "producer", roleLabel: "制作人 / 主管", name: "场记虎斑猫", label: "场记虎斑猫", file: "producer-4-cat-clipboard.webp", defaultTone: "stone" },
  // designer (4)
  { id: "studio-a-designer-1-owl-die", kind: "unified", roleKey: "designer", roleLabel: "游戏策划", name: "骰子猫头鹰", label: "骰子猫头鹰", file: "designer-1-owl-die.webp", defaultTone: "dusk" },
  { id: "studio-a-designer-2-redpanda-blueprint", kind: "unified", roleKey: "designer", roleLabel: "游戏策划", name: "蓝图小熊猫", label: "蓝图小熊猫", file: "designer-2-redpanda-blueprint.webp", defaultTone: "slate" },
  { id: "studio-a-designer-3-bunny-notebook", kind: "unified", roleKey: "designer", roleLabel: "游戏策划", name: "手账垂耳兔", label: "手账垂耳兔", file: "designer-3-bunny-notebook.webp", defaultTone: "sand" },
  { id: "studio-a-designer-4-corgi-bulb", kind: "unified", roleKey: "designer", roleLabel: "游戏策划", name: "灵感柯基", label: "灵感柯基", file: "designer-4-corgi-bulb.webp", defaultTone: "sand" },
  // engineer (4)
  { id: "studio-a-engineer-1-robocat-code", kind: "unified", roleKey: "engineer", roleLabel: "程序 / 引擎", name: "代码机器猫", label: "代码机器猫", file: "engineer-1-robocat-code.webp", defaultTone: "slate" },
  { id: "studio-a-engineer-2-raccoon-wrench", kind: "unified", roleKey: "engineer", roleLabel: "程序 / 引擎", name: "扳手浣熊", label: "扳手浣熊", file: "engineer-2-raccoon-wrench.webp", defaultTone: "iron" },
  { id: "studio-a-engineer-3-penguin-laptop", kind: "unified", roleKey: "engineer", roleLabel: "程序 / 引擎", name: "笔电企鹅", label: "笔电企鹅", file: "engineer-3-penguin-laptop.webp", defaultTone: "stone" },
  { id: "studio-a-engineer-4-hedgehog-chip", kind: "unified", roleKey: "engineer", roleLabel: "程序 / 引擎", name: "芯片刺猬", label: "芯片刺猬", file: "engineer-4-hedgehog-chip.webp", defaultTone: "sage" },
  // art2d (4)
  { id: "studio-a-art2d-1-fox-brush", kind: "unified", roleKey: "art2d", roleLabel: "2D 原画 / UI", name: "画笔小狐狸", label: "画笔小狐狸", file: "art2d-1-fox-brush.webp", defaultTone: "sand" },
  { id: "studio-a-art2d-2-poodle-stylus", kind: "unified", roleKey: "art2d", roleLabel: "2D 原画 / UI", name: "贝雷帽贵宾", label: "贝雷帽贵宾", file: "art2d-2-poodle-stylus.webp", defaultTone: "dusk" },
  { id: "studio-a-art2d-3-duckling-palette", kind: "unified", roleKey: "art2d", roleLabel: "2D 原画 / UI", name: "调色盘小鸭", label: "调色盘小鸭", file: "art2d-3-duckling-palette.webp", defaultTone: "sand" },
  { id: "studio-a-art2d-4-deer-sketchbook", kind: "unified", roleKey: "art2d", roleLabel: "2D 原画 / UI", name: "速写小鹿", label: "速写小鹿", file: "art2d-4-deer-sketchbook.webp", defaultTone: "sage" },
  // art3d (4)
  { id: "studio-a-art3d-1-koala-cube", kind: "unified", roleKey: "art3d", roleLabel: "3D 建模 / 动作", name: "线框考拉", label: "线框考拉", file: "art3d-1-koala-cube.webp", defaultTone: "stone" },
  { id: "studio-a-art3d-2-badger-prism", kind: "unified", roleKey: "art3d", roleLabel: "3D 建模 / 动作", name: "多面体小獾", label: "多面体小獾", file: "art3d-2-badger-prism.webp", defaultTone: "iron" },
  { id: "studio-a-art3d-3-sloth-sculpt", kind: "unified", roleKey: "art3d", roleLabel: "3D 建模 / 动作", name: "雕刻树懒", label: "雕刻树懒", file: "art3d-3-sloth-sculpt.webp", defaultTone: "sand" },
  { id: "studio-a-art3d-4-capybara-gizmo", kind: "unified", roleKey: "art3d", roleLabel: "3D 建模 / 动作", name: "坐标水豚", label: "坐标水豚", file: "art3d-4-capybara-gizmo.webp", defaultTone: "sage" },
  // vfx (4)
  { id: "studio-a-vfx-1-cat-goggles", kind: "unified", roleKey: "vfx", roleLabel: "特效 / 技术美术", name: "星芒黑猫", label: "星芒黑猫", file: "vfx-1-cat-goggles.webp", defaultTone: "dusk" },
  { id: "studio-a-vfx-2-fennec-flame", kind: "unified", roleKey: "vfx", roleLabel: "特效 / 技术美术", name: "火苗耳廓狐", label: "火苗耳廓狐", file: "vfx-2-fennec-flame.webp", defaultTone: "sand" },
  { id: "studio-a-vfx-3-axolotl-prism", kind: "unified", roleKey: "vfx", roleLabel: "特效 / 技术美术", name: "棱镜六角龙", label: "棱镜六角龙", file: "vfx-3-axolotl-prism.webp", defaultTone: "dusk" },
  { id: "studio-a-vfx-4-dragon-orb", kind: "unified", roleKey: "vfx", roleLabel: "特效 / 技术美术", name: "光球小幼龙", label: "光球小幼龙", file: "vfx-4-dragon-orb.webp", defaultTone: "slate" },
  // audio (4)
  { id: "studio-a-audio-1-bear-headphones", kind: "unified", roleKey: "audio", roleLabel: "音频 / 音效", name: "监听小熊", label: "监听小熊", file: "audio-1-bear-headphones.webp", defaultTone: "iron" },
  { id: "studio-a-audio-2-frog-mic", kind: "unified", roleKey: "audio", roleLabel: "音频 / 音效", name: "麦克风青蛙", label: "麦克风青蛙", file: "audio-2-frog-mic.webp", defaultTone: "sage" },
  { id: "studio-a-audio-3-seal-wave", kind: "unified", roleKey: "audio", roleLabel: "音频 / 音效", name: "声波小海豹", label: "声波小海豹", file: "audio-3-seal-wave.webp", defaultTone: "slate" },
  { id: "studio-a-audio-4-hamster-dial", kind: "unified", roleKey: "audio", roleLabel: "音频 / 音效", name: "旋钮仓鼠", label: "旋钮仓鼠", file: "audio-4-hamster-dial.webp", defaultTone: "sand" },
  // qa (4)
  { id: "studio-a-qa-1-beagle-magnifier", kind: "unified", roleKey: "qa", roleLabel: "QA 测试", name: "侦探比格", label: "侦探比格", file: "qa-1-beagle-magnifier.webp", defaultTone: "stone" },
  { id: "studio-a-qa-2-turtle-shield", kind: "unified", roleKey: "qa", roleLabel: "QA 测试", name: "盾检小海龟", label: "盾检小海龟", file: "qa-2-turtle-shield.webp", defaultTone: "sage" },
  { id: "studio-a-qa-3-squirrel-controller", kind: "unified", roleKey: "qa", roleLabel: "QA 测试", name: "手柄松鼠", label: "手柄松鼠", file: "qa-3-squirrel-controller.webp", defaultTone: "sand" },
  { id: "studio-a-qa-4-sparrow-checklist", kind: "unified", roleKey: "qa", roleLabel: "QA 测试", name: "清单小雀", label: "清单小雀", file: "qa-4-sparrow-checklist.webp", defaultTone: "slate" },
  // ops (4)
  { id: "studio-a-ops-1-shiba-plane", kind: "unified", roleKey: "ops", roleLabel: "发行 / 运营", name: "纸飞机柴犬", label: "纸飞机柴犬", file: "ops-1-shiba-plane.webp", defaultTone: "slate" },
  { id: "studio-a-ops-2-penguin-megaphone", kind: "unified", roleKey: "ops", roleLabel: "发行 / 运营", name: "喇叭企鹅", label: "喇叭企鹅", file: "ops-2-penguin-megaphone.webp", defaultTone: "stone" },
  { id: "studio-a-ops-3-golden-globe", kind: "unified", roleKey: "ops", roleLabel: "发行 / 运营", name: "地球金毛", label: "地球金毛", file: "ops-3-golden-globe.webp", defaultTone: "sand" },
  { id: "studio-a-ops-4-bunny-rocket", kind: "unified", roleKey: "ops", roleLabel: "发行 / 运营", name: "火箭垂耳兔", label: "火箭垂耳兔", file: "ops-4-bunny-rocket.webp", defaultTone: "dusk" },
] as const;

/** Unified aliases — humans and bots share the exact same 36 occupational avatars. */
export const V3_BOT_AVATAR_PRESETS: readonly AvatarPresetDefinition[] = STUDIO_AVATAR_PRESETS;
export const V3_HUMAN_AVATAR_PRESETS: readonly AvatarPresetDefinition[] = STUDIO_AVATAR_PRESETS;
export const V3_AVATAR_PRESETS: readonly AvatarPresetDefinition[] = STUDIO_AVATAR_PRESETS;

const STUDIO_PRESET_MAP = new Map<StudioAvatarPresetId, AvatarPresetDefinition>(
  STUDIO_AVATAR_PRESETS.map((preset) => [preset.id, preset]),
);

/** Resolves static avatar WebP URL safely across HTTP (:3900/:3989) and Electron file:// bundles. */
export function resolveAvatarAssetPath(fileName: string): string {
  const clean = fileName.replace(/^\/+/, "");
  const isFileProtocol =
    typeof window !== "undefined" &&
    typeof window.location?.protocol === "string" &&
    window.location.protocol === "file:";
  if (isFileProtocol) {
    return `./avatars/studio-a/${clean}`;
  }
  const rawBase =
    typeof import.meta !== "undefined" && import.meta.env?.BASE_URL
      ? String(import.meta.env.BASE_URL)
      : "/";
  if (rawBase === "./" || rawBase.startsWith("./")) {
    const normalizedRel = rawBase.endsWith("/") ? rawBase : `${rawBase}/`;
    return `${normalizedRel}avatars/studio-a/${clean}`;
  }
  const normalizedBase = rawBase.endsWith("/") ? rawBase : `${rawBase}/`;
  return `${normalizedBase}avatars/studio-a/${clean}`;
}

export function getV3AvatarPreset(
  presetId: string | null | undefined,
  fallbackKind: "bot" | "human" = "human",
): AvatarPresetDefinition {
  const fallbackId =
    fallbackKind === "bot"
      ? DEFAULT_STUDIO_BOT_AVATAR_PRESET_ID
      : DEFAULT_STUDIO_HUMAN_AVATAR_PRESET_ID;
  const mapped = mapToStudioAvatarPresetId(presetId, fallbackId);
  return STUDIO_PRESET_MAP.get(mapped) ?? STUDIO_PRESET_MAP.get(fallbackId)!;
}

/** Deterministically resolves any current or legacy preset ID to a Style A WebP URL. */
export function resolveAvatarPresetUrl(
  presetId: string | null | undefined,
  fallbackKind: "bot" | "human" = "human",
): string {
  const preset = getV3AvatarPreset(presetId, fallbackKind);
  return resolveAvatarAssetPath(preset.file);
}

export function resolveAvatarTone(
  preset: AvatarPresetDefinition,
  toneOverride?: string | null,
): AvatarToneId {
  return isValidAvatarToneId(toneOverride) ? toneOverride : preset.defaultTone;
}

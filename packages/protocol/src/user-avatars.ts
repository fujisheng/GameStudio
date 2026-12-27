import { z } from "zod";

export const STUDIO_AVATAR_ROLE_KEYS = [
  "producer",
  "designer",
  "engineer",
  "art2d",
  "art3d",
  "vfx",
  "audio",
  "qa",
  "ops",
] as const;

export type StudioAvatarRoleKey = (typeof STUDIO_AVATAR_ROLE_KEYS)[number];

export const STUDIO_AVATAR_PRESET_IDS = [
  "studio-a-producer-1-otter-headset",
  "studio-a-producer-2-bear-director",
  "studio-a-producer-3-shiba-compass",
  "studio-a-producer-4-cat-clipboard",
  "studio-a-designer-1-owl-die",
  "studio-a-designer-2-redpanda-blueprint",
  "studio-a-designer-3-bunny-notebook",
  "studio-a-designer-4-corgi-bulb",
  "studio-a-engineer-1-robocat-code",
  "studio-a-engineer-2-raccoon-wrench",
  "studio-a-engineer-3-penguin-laptop",
  "studio-a-engineer-4-hedgehog-chip",
  "studio-a-art2d-1-fox-brush",
  "studio-a-art2d-2-poodle-stylus",
  "studio-a-art2d-3-duckling-palette",
  "studio-a-art2d-4-deer-sketchbook",
  "studio-a-art3d-1-koala-cube",
  "studio-a-art3d-2-badger-prism",
  "studio-a-art3d-3-sloth-sculpt",
  "studio-a-art3d-4-capybara-gizmo",
  "studio-a-vfx-1-cat-goggles",
  "studio-a-vfx-2-fennec-flame",
  "studio-a-vfx-3-axolotl-prism",
  "studio-a-vfx-4-dragon-orb",
  "studio-a-audio-1-bear-headphones",
  "studio-a-audio-2-frog-mic",
  "studio-a-audio-3-seal-wave",
  "studio-a-audio-4-hamster-dial",
  "studio-a-qa-1-beagle-magnifier",
  "studio-a-qa-2-turtle-shield",
  "studio-a-qa-3-squirrel-controller",
  "studio-a-qa-4-sparrow-checklist",
  "studio-a-ops-1-shiba-plane",
  "studio-a-ops-2-penguin-megaphone",
  "studio-a-ops-3-golden-globe",
  "studio-a-ops-4-bunny-rocket",
] as const;

export type StudioAvatarPresetId = (typeof STUDIO_AVATAR_PRESET_IDS)[number];

export const StudioAvatarPresetIdSchema = z.enum(STUDIO_AVATAR_PRESET_IDS);

export function isValidStudioAvatarPresetId(
  value: unknown,
): value is StudioAvatarPresetId {
  return (
    typeof value === "string" &&
    (STUDIO_AVATAR_PRESET_IDS as readonly string[]).includes(value)
  );
}

export const DEFAULT_STUDIO_AVATAR_PRESET_ID: StudioAvatarPresetId =
  "studio-a-producer-1-otter-headset";
export const DEFAULT_STUDIO_HUMAN_AVATAR_PRESET_ID: StudioAvatarPresetId =
  "studio-a-producer-1-otter-headset";
export const DEFAULT_STUDIO_BOT_AVATAR_PRESET_ID: StudioAvatarPresetId =
  "studio-a-engineer-1-robocat-code";

export const DEFAULT_USER_AVATAR_PRESET_ID = "preset-1" as const;

export const LEGACY_USER_AVATAR_PRESET_IDS = [
  "preset-1",
  "preset-2",
  "preset-3",
  "preset-4",
  "preset-5",
  "preset-6",
  "preset-7",
  "preset-8",
] as const;

export const V3_HUMAN_AVATAR_PRESET_IDS = [
  "h01",
  "h02",
  "h03",
  "h04",
  "h05",
  "h06",
  "h07",
  "h08",
  "h09",
  "h10",
  "h11",
  "h12",
] as const;

export type V3HumanAvatarPresetId = (typeof V3_HUMAN_AVATAR_PRESET_IDS)[number];

export const V3HumanAvatarPresetIdSchema = z.enum(V3_HUMAN_AVATAR_PRESET_IDS);

export const DEFAULT_V3_HUMAN_AVATAR_PRESET_ID = DEFAULT_STUDIO_HUMAN_AVATAR_PRESET_ID;

export const USER_AVATAR_PRESET_IDS = [
  ...STUDIO_AVATAR_PRESET_IDS,
  ...LEGACY_USER_AVATAR_PRESET_IDS,
  ...V3_HUMAN_AVATAR_PRESET_IDS,
] as const;

export type UserAvatarPresetId = (typeof USER_AVATAR_PRESET_IDS)[number];

export const UserAvatarPresetIdSchema = z.enum(USER_AVATAR_PRESET_IDS);

export const USER_AVATAR_MAX_BYTES = 2 * 1024 * 1024;

export const ALLOWED_USER_AVATAR_MIME_TYPES = [
  "image/png",
  "image/jpeg",
  "image/webp",
] as const;

export type UserAvatarMimeType = (typeof ALLOWED_USER_AVATAR_MIME_TYPES)[number];

export function isValidUserAvatarPresetId(
  value: unknown,
): value is UserAvatarPresetId {
  return (
    typeof value === "string" &&
    (USER_AVATAR_PRESET_IDS as readonly string[]).includes(value)
  );
}

export function resolveEffectiveAvatarId(
  avatarId: string | null | undefined,
): UserAvatarPresetId {
  return isValidUserAvatarPresetId(avatarId)
    ? avatarId
    : DEFAULT_USER_AVATAR_PRESET_ID;
}

export const DEFAULT_BOT_AVATAR_PRESET_ID = "bot-1" as const;

export const LEGACY_BOT_AVATAR_PRESET_IDS = [
  "bot-1",
  "bot-2",
  "bot-3",
  "bot-4",
  "bot-5",
  "bot-6",
  "bot-7",
  "bot-8",
] as const;

export const V3_BOT_AVATAR_PRESET_IDS = [
  "b01",
  "b02",
  "b03",
  "b04",
  "b05",
  "b06",
  "b07",
  "b08",
  "b09",
  "b10",
  "b11",
  "b12",
] as const;

export type V3BotAvatarPresetId = (typeof V3_BOT_AVATAR_PRESET_IDS)[number];

export const V3BotAvatarPresetIdSchema = z.enum(V3_BOT_AVATAR_PRESET_IDS);

export const DEFAULT_V3_BOT_AVATAR_PRESET_ID = DEFAULT_STUDIO_BOT_AVATAR_PRESET_ID;

export const BOT_AVATAR_PRESET_IDS = [
  ...STUDIO_AVATAR_PRESET_IDS,
  ...LEGACY_BOT_AVATAR_PRESET_IDS,
  ...V3_BOT_AVATAR_PRESET_IDS,
] as const;

export type BotAvatarPresetId = (typeof BOT_AVATAR_PRESET_IDS)[number];

export const BotAvatarPresetIdSchema = z.enum(BOT_AVATAR_PRESET_IDS);

export function isValidBotAvatarPresetId(
  value: unknown,
): value is BotAvatarPresetId {
  return (
    typeof value === "string" &&
    (BOT_AVATAR_PRESET_IDS as readonly string[]).includes(value)
  );
}

export function resolveEffectiveBotAvatarId(
  avatarId: string | null | undefined,
  fallbackPresetId: BotAvatarPresetId = DEFAULT_BOT_AVATAR_PRESET_ID,
): BotAvatarPresetId {
  return isValidBotAvatarPresetId(avatarId) ? avatarId : fallbackPresetId;
}

export const V3_AVATAR_PRESET_IDS = [
  ...STUDIO_AVATAR_PRESET_IDS,
  ...V3_BOT_AVATAR_PRESET_IDS,
  ...V3_HUMAN_AVATAR_PRESET_IDS,
] as const;

export type V3AvatarPresetId = (typeof V3_AVATAR_PRESET_IDS)[number];

export const V3AvatarPresetIdSchema = z.enum(V3_AVATAR_PRESET_IDS);

export const ALL_AVATAR_PRESET_IDS = [
  ...STUDIO_AVATAR_PRESET_IDS,
  ...LEGACY_USER_AVATAR_PRESET_IDS,
  ...V3_HUMAN_AVATAR_PRESET_IDS,
  ...LEGACY_BOT_AVATAR_PRESET_IDS,
  ...V3_BOT_AVATAR_PRESET_IDS,
] as const;

export type AnyAvatarPresetId = (typeof ALL_AVATAR_PRESET_IDS)[number];

export const AnyAvatarPresetIdSchema = z.enum(ALL_AVATAR_PRESET_IDS);

export function isValidAnyAvatarPresetId(
  value: unknown,
): value is AnyAvatarPresetId {
  return (
    typeof value === "string" &&
    (ALL_AVATAR_PRESET_IDS as readonly string[]).includes(value)
  );
}

export const AVATAR_TONE_IDS = [
  "slate",
  "stone",
  "sage",
  "sand",
  "dusk",
  "iron",
] as const;

export type AvatarToneId = (typeof AVATAR_TONE_IDS)[number];

export const AvatarToneIdSchema = z.enum(AVATAR_TONE_IDS);

export function isValidAvatarToneId(value: unknown): value is AvatarToneId {
  return (
    typeof value === "string" &&
    (AVATAR_TONE_IDS as readonly string[]).includes(value)
  );
}

const LEGACY_AVATAR_PRESET_MAP: Readonly<Record<string, V3AvatarPresetId>> = {
  "preset-1": "h01",
  "preset-2": "h02",
  "preset-3": "h03",
  "preset-4": "h04",
  "preset-5": "h05",
  "preset-6": "h06",
  "preset-7": "h07",
  "preset-8": "h08",
  "bot-1": "b01",
  "bot-2": "b02",
  "bot-3": "b03",
  "bot-4": "b04",
  "bot-5": "b05",
  "bot-6": "b06",
  "bot-7": "b07",
  "bot-8": "b08",
};

/** Maps legacy preset-1..8 / bot-1..8 IDs losslessly to v3 h01..h08 / b01..b08 IDs while passing studio-a-* through. */
export function mapLegacyAvatarPresetId(
  id: string | null | undefined,
  fallback: V3AvatarPresetId = "h01",
): V3AvatarPresetId {
  if (typeof id !== "string") return fallback;
  const trimmed = id.trim();
  if (!trimmed) return fallback;
  if ((V3_AVATAR_PRESET_IDS as readonly string[]).includes(trimmed)) {
    return trimmed as V3AvatarPresetId;
  }
  return LEGACY_AVATAR_PRESET_MAP[trimmed] ?? fallback;
}

const LEGACY_TO_STUDIO_AVATAR_MAP: Readonly<Record<string, StudioAvatarPresetId>> = {
  "preset-1": "studio-a-producer-1-otter-headset",
  "h01": "studio-a-producer-1-otter-headset",
  "preset-2": "studio-a-designer-1-owl-die",
  "h02": "studio-a-designer-1-owl-die",
  "preset-3": "studio-a-engineer-3-penguin-laptop",
  "h03": "studio-a-engineer-3-penguin-laptop",
  "preset-4": "studio-a-art2d-1-fox-brush",
  "h04": "studio-a-art2d-1-fox-brush",
  "preset-5": "studio-a-ops-1-shiba-plane",
  "h05": "studio-a-ops-1-shiba-plane",
  "preset-6": "studio-a-art3d-1-koala-cube",
  "h06": "studio-a-art3d-1-koala-cube",
  "preset-7": "studio-a-vfx-3-axolotl-prism",
  "h07": "studio-a-vfx-3-axolotl-prism",
  "preset-8": "studio-a-designer-3-bunny-notebook",
  "h08": "studio-a-designer-3-bunny-notebook",
  "h09": "studio-a-engineer-4-hedgehog-chip",
  "h10": "studio-a-audio-3-seal-wave",
  "h11": "studio-a-producer-2-bear-director",
  "h12": "studio-a-qa-3-squirrel-controller",
  "bot-1": "studio-a-producer-3-shiba-compass",
  "b01": "studio-a-producer-3-shiba-compass",
  "bot-2": "studio-a-designer-2-redpanda-blueprint",
  "b02": "studio-a-designer-2-redpanda-blueprint",
  "bot-3": "studio-a-art2d-2-poodle-stylus",
  "b03": "studio-a-art2d-2-poodle-stylus",
  "bot-4": "studio-a-engineer-1-robocat-code",
  "b04": "studio-a-engineer-1-robocat-code",
  "bot-5": "studio-a-qa-1-beagle-magnifier",
  "b05": "studio-a-qa-1-beagle-magnifier",
  "bot-6": "studio-a-audio-1-bear-headphones",
  "b06": "studio-a-audio-1-bear-headphones",
  "bot-7": "studio-a-ops-4-bunny-rocket",
  "b07": "studio-a-ops-4-bunny-rocket",
  "bot-8": "studio-a-vfx-1-cat-goggles",
  "b08": "studio-a-vfx-1-cat-goggles",
  "b09": "studio-a-qa-2-turtle-shield",
  "b10": "studio-a-art3d-2-badger-prism",
  "b11": "studio-a-engineer-2-raccoon-wrench",
  "b12": "studio-a-vfx-4-dragon-orb",
};

/** Deterministically maps any legacy (preset-1..8, bot-1..8, h01..h12, b01..b12) or unknown ID to a Style A occupational avatar ID. */
export function mapToStudioAvatarPresetId(
  id: string | null | undefined,
  fallback: StudioAvatarPresetId = DEFAULT_STUDIO_HUMAN_AVATAR_PRESET_ID,
): StudioAvatarPresetId {
  if (typeof id !== "string") return fallback;
  const trimmed = id.trim();
  if (!trimmed) return fallback;
  if (isValidStudioAvatarPresetId(trimmed)) {
    return trimmed;
  }
  return LEGACY_TO_STUDIO_AVATAR_MAP[trimmed] ?? fallback;
}

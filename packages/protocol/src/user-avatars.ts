import { z } from "zod";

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

export const DEFAULT_V3_HUMAN_AVATAR_PRESET_ID = "h01" as const;

export const USER_AVATAR_PRESET_IDS = [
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

export const DEFAULT_V3_BOT_AVATAR_PRESET_ID = "b01" as const;

export const BOT_AVATAR_PRESET_IDS = [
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
  ...V3_BOT_AVATAR_PRESET_IDS,
  ...V3_HUMAN_AVATAR_PRESET_IDS,
] as const;

export type V3AvatarPresetId = (typeof V3_AVATAR_PRESET_IDS)[number];

export const V3AvatarPresetIdSchema = z.enum(V3_AVATAR_PRESET_IDS);

export const ALL_AVATAR_PRESET_IDS = [
  ...USER_AVATAR_PRESET_IDS,
  ...BOT_AVATAR_PRESET_IDS,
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

/** Maps legacy preset-1..8 / bot-1..8 IDs losslessly to v3 h01..h08 / b01..b08 IDs. */
export function mapLegacyAvatarPresetId(
  id: string | null | undefined,
  fallback: V3AvatarPresetId = DEFAULT_V3_HUMAN_AVATAR_PRESET_ID,
): V3AvatarPresetId {
  if (typeof id !== "string") return fallback;
  const trimmed = id.trim();
  if (!trimmed) return fallback;
  if ((V3_AVATAR_PRESET_IDS as readonly string[]).includes(trimmed)) {
    return trimmed as V3AvatarPresetId;
  }
  return LEGACY_AVATAR_PRESET_MAP[trimmed] ?? fallback;
}

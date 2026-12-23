import { z } from "zod";

export const DEFAULT_USER_AVATAR_PRESET_ID = "preset-1" as const;

export const USER_AVATAR_PRESET_IDS = [
  "preset-1",
  "preset-2",
  "preset-3",
  "preset-4",
  "preset-5",
  "preset-6",
  "preset-7",
  "preset-8",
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

export const BOT_AVATAR_PRESET_IDS = [
  "bot-1",
  "bot-2",
  "bot-3",
  "bot-4",
  "bot-5",
  "bot-6",
  "bot-7",
  "bot-8",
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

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

import { useMemo } from "react";
import type { AvatarToneId, StudioAvatarPresetId } from "@gamestudio/protocol";
import { userAvatarUrl } from "./api";
import { useOptionalStudio } from "./store";
import { getV3AvatarPreset, resolveAvatarPresetUrl } from "./v3/avatar-presets";

export const DEFAULT_USER_DISPLAY_NAME_FALLBACK = "创作者";
export const DEFAULT_USER_ROLE_TITLE = "制作人";

export interface CurrentUserAvatarIdentity {
  presetId: StudioAvatarPresetId;
  tone: AvatarToneId | null;
  customUrl: string | null;
  url: string;
}

export interface CurrentUserIdentity {
  userId: string | null;
  username: string;
  displayName: string;
  roleTitle: string;
  avatar: CurrentUserAvatarIdentity;
  avatarId: StudioAvatarPresetId;
  avatarUrl: string | null;
}

export type CurrentUserIdentityInput =
  | {
      id?: string | null;
      username?: string | null;
      displayName?: string | null;
      roleTitle?: string | null;
      avatarId?: string | null;
      avatarTone?: AvatarToneId | string | null;
      avatarUrl?: string | null;
    }
  | null
  | undefined;

/**
 * Resolves the current human user's unified identity ({ displayName, avatar, roleTitle })
 * for chat streams, headers, and settings without ever falling back displayName to "制作人".
 */
export function resolveCurrentUserIdentity(
  user?: CurrentUserIdentityInput,
): CurrentUserIdentity {
  const userId = user?.id?.trim() || null;
  const username = user?.username?.trim() || "admin";
  const displayName =
    user?.displayName?.trim() ||
    user?.username?.trim() ||
    DEFAULT_USER_DISPLAY_NAME_FALLBACK;
  const roleTitle = user?.roleTitle?.trim() || DEFAULT_USER_ROLE_TITLE;
  const preset = getV3AvatarPreset(user?.avatarId, "human");
  const customUrl = userAvatarUrl(user?.avatarUrl ?? null);
  const url = customUrl ?? resolveAvatarPresetUrl(preset.id, "human");
  const tone = (user?.avatarTone ?? preset.defaultTone) as AvatarToneId | null;

  return {
    userId,
    username,
    displayName,
    roleTitle,
    avatar: {
      presetId: preset.id,
      tone,
      customUrl,
      url,
    },
    avatarId: preset.id,
    avatarUrl: customUrl,
  };
}

/** Reactive hook returning the current user's unified identity across the app. */
export function useCurrentUserIdentity(): CurrentUserIdentity {
  const studio = useOptionalStudio();
  const user = studio?.user;
  return useMemo(() => resolveCurrentUserIdentity(user), [user]);
}

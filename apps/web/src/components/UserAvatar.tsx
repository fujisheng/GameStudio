import { useEffect, useState } from "react";
import type { AvatarToneId, User } from "@gamestudio/protocol";
import { userAvatarUrl } from "../lib/api";
import {
  getV3AvatarPreset,
  resolveAvatarTone,
} from "../lib/v3/avatar-presets";
import { PresetAvatar } from "./v3/avatar/PresetAvatar";

export type UserAvatarSize =
  | "xs"
  | "sm"
  | "md"
  | "chat"
  | "chat-lg"
  | "36"
  | "38"
  | 36
  | 38
  | "lg"
  | "xl";

const SIZE_CLASSES: Readonly<Record<string, string>> = {
  xs: "h-5 w-5",
  sm: "h-6 w-6",
  md: "h-7 w-7",
  chat: "h-[36px] w-[36px]",
  "36": "h-[36px] w-[36px]",
  "chat-lg": "h-[38px] w-[38px]",
  "38": "h-[38px] w-[38px]",
  lg: "h-10 w-10",
  xl: "h-14 w-14",
};

export interface UserAvatarProps {
  user?: Pick<
    User,
    "avatarId" | "avatarTone" | "avatarUrl" | "displayName" | "username"
  > | null;
  avatarId?: string | null;
  avatarTone?: AvatarToneId | string | null;
  avatarUrl?: string | null;
  displayName?: string | null;
  size?: UserAvatarSize;
  className?: string;
  testId?: string;
}

export function UserAvatar({
  user,
  avatarId,
  avatarTone,
  avatarUrl,
  displayName,
  size = "md",
  className = "",
  testId,
}: UserAvatarProps) {
  const effectiveAvatarId = avatarId ?? user?.avatarId;
  const effectiveToneInput =
    avatarTone !== undefined ? avatarTone : user?.avatarTone;
  const rawAvatarUrl = avatarUrl !== undefined ? avatarUrl : user?.avatarUrl;
  const resolvedSrc = userAvatarUrl(rawAvatarUrl);
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [resolvedSrc]);

  const preset = getV3AvatarPreset(effectiveAvatarId, "human");
  const effectiveTone = resolveAvatarTone(preset, effectiveToneInput);
  const altLabel =
    displayName || user?.displayName || user?.username || "用户头像";
  const showCustom = Boolean(resolvedSrc && !imgFailed);

  return (
    <span
      data-testid={testId}
      data-avatar-kind={showCustom ? "custom" : "preset"}
      data-avatar-shape="circle"
      data-avatar-preset={showCustom ? undefined : preset.id}
      data-avatar-tone={showCustom ? undefined : effectiveTone}
      className={`inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full select-none ${SIZE_CLASSES[String(size)] ?? SIZE_CLASSES.md} ${className}`.trim()}
    >
      <PresetAvatar
        kind="human"
        presetId={preset.id}
        tone={effectiveTone}
        imageUrl={showCustom ? resolvedSrc : null}
        alt={altLabel}
        onImageError={() => setImgFailed(true)}
        className="h-full w-full"
      />
    </span>
  );
}

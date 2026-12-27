import { useEffect, useState } from "react";
import { isBotMemberKind, type AvatarToneId } from "@gamestudio/protocol";
import { userAvatarUrl } from "../lib/api";
import {
  getV3AvatarPreset,
  resolveAvatarTone,
} from "../lib/v3/avatar-presets";
import { PresetAvatar } from "./v3/avatar/PresetAvatar";

export type MemberAvatarSize =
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
  | "xl"
  | "2xl";

const SIZE_CLASSES: Readonly<Record<string, string>> = {
  xs: "h-4 w-4",
  sm: "h-6 w-6",
  md: "h-7 w-7",
  chat: "h-[36px] w-[36px]",
  "36": "h-[36px] w-[36px]",
  "chat-lg": "h-[38px] w-[38px]",
  "38": "h-[38px] w-[38px]",
  lg: "h-10 w-10",
  xl: "h-14 w-14",
  "2xl": "h-16 w-16",
};

export interface MemberAvatarProps {
  kind?: string | null;
  avatar?: Record<string, unknown> | null;
  avatarId?: string | null;
  avatarTone?: AvatarToneId | string | null;
  avatarUrl?: string | null;
  displayName?: string | null;
  size?: MemberAvatarSize;
  status?: "idle" | "running" | "paused" | null;
  className?: string;
  testId?: string;
}

function readAvatarProp(
  avatar: Record<string, unknown> | null | undefined,
  keys: readonly string[],
): string | null {
  if (!avatar || typeof avatar !== "object") return null;
  for (const key of keys) {
    const val = avatar[key];
    if (typeof val === "string" && val.trim()) {
      return val.trim();
    }
  }
  return null;
}

export function MemberAvatar({
  kind = "bot",
  avatar,
  avatarId,
  avatarTone,
  avatarUrl,
  displayName,
  size = "md",
  status = null,
  className = "",
  testId,
}: MemberAvatarProps) {
  const isBot = isBotMemberKind(kind ?? "human");
  const resolvedAvatarId =
    avatarId ?? readAvatarProp(avatar, ["presetId", "avatarId"]);
  const resolvedToneInput =
    avatarTone !== undefined
      ? avatarTone
      : readAvatarProp(avatar, ["tone", "avatarTone"]);
  const rawAvatarUrl =
    avatarUrl !== undefined
      ? avatarUrl
      : readAvatarProp(avatar, ["customUrl", "avatarUrl", "url"]);
  const resolvedSrc = userAvatarUrl(rawAvatarUrl);
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [resolvedSrc]);

  const showCustom = Boolean(resolvedSrc && !imgFailed);
  const preset = getV3AvatarPreset(resolvedAvatarId, isBot ? "bot" : "human");
  const effectiveTone = resolveAvatarTone(preset, resolvedToneInput);
  const altLabel = displayName || (isBot ? "机器人头像" : "成员头像");
  const dotClass =
    status === "running"
      ? "bg-[var(--gs-status-running)]"
      : status === "paused"
        ? "bg-[var(--gs-status-warning)]"
        : null;

  return (
    <span
      data-testid={testId}
      data-avatar-kind={isBot ? "bot" : "human"}
      data-avatar-shape="circle"
      data-avatar-preset={showCustom ? undefined : preset.id}
      data-avatar-tone={showCustom ? undefined : effectiveTone}
      className={`relative inline-flex shrink-0 items-center justify-center rounded-full select-none ${SIZE_CLASSES[String(size)] ?? SIZE_CLASSES.md} ${className}`.trim()}
    >
      <PresetAvatar
        kind={isBot ? "bot" : "human"}
        presetId={preset.id}
        tone={effectiveTone}
        imageUrl={showCustom ? resolvedSrc : null}
        alt={altLabel}
        onImageError={() => setImgFailed(true)}
        className="h-full w-full"
      />
      {dotClass ? (
        <span
          aria-hidden="true"
          className={`absolute rounded-full ring-[var(--gs-surface)] ${
            size === "xs" || size === "sm"
              ? "right-0 bottom-0 h-2 w-2 ring-[1.5px]"
              : "-right-0.5 -bottom-0.5 h-2.5 w-2.5 ring-2"
          } ${dotClass}`}
        />
      ) : null}
    </span>
  );
}

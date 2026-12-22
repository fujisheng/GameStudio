import { useEffect, useState } from "react";
import type { User } from "@gamestudio/protocol";
import { userAvatarUrl } from "../lib/api";
import {
  getUserAvatarPreset,
  type AvatarShapeSpec,
} from "../lib/user-avatars";

export type UserAvatarSize = "xs" | "sm" | "md" | "lg" | "xl";

const SIZE_CLASSES: Readonly<Record<UserAvatarSize, string>> = {
  xs: "h-5 w-5",
  sm: "h-6 w-6",
  md: "h-7 w-7",
  lg: "h-10 w-10",
  xl: "h-14 w-14",
};

export interface UserAvatarProps {
  user?: Pick<User, "avatarId" | "avatarUrl" | "displayName" | "username"> | null;
  avatarId?: string | null;
  avatarUrl?: string | null;
  displayName?: string | null;
  size?: UserAvatarSize;
  className?: string;
  testId?: string;
}

function renderShape(shape: AvatarShapeSpec, index: number) {
  switch (shape.tag) {
    case "circle":
      return (
        <circle
          key={index}
          cx={shape.cx}
          cy={shape.cy}
          r={shape.r}
          fill={shape.fill ?? "none"}
          stroke={shape.stroke}
          strokeWidth={shape.strokeWidth}
          opacity={shape.opacity}
        />
      );
    case "ellipse":
      return (
        <ellipse
          key={index}
          cx={shape.cx}
          cy={shape.cy}
          rx={shape.rx}
          ry={shape.ry}
          fill={shape.fill ?? "none"}
          stroke={shape.stroke}
          strokeWidth={shape.strokeWidth}
          opacity={shape.opacity}
        />
      );
    case "rect":
      return (
        <rect
          key={index}
          x={shape.x}
          y={shape.y}
          width={shape.width}
          height={shape.height}
          rx={shape.rx}
          fill={shape.fill ?? "none"}
          stroke={shape.stroke}
          strokeWidth={shape.strokeWidth}
          opacity={shape.opacity}
        />
      );
    case "path":
      return (
        <path
          key={index}
          d={shape.d}
          fill={shape.fill ?? "none"}
          stroke={shape.stroke}
          strokeWidth={shape.strokeWidth}
          strokeLinecap={shape.strokeLinecap}
          strokeLinejoin={shape.strokeLinejoin}
          opacity={shape.opacity}
        />
      );
    case "polygon":
      return (
        <polygon
          key={index}
          points={shape.points}
          fill={shape.fill ?? "none"}
          stroke={shape.stroke}
          strokeWidth={shape.strokeWidth}
          opacity={shape.opacity}
        />
      );
  }
}

export function UserAvatar({
  user,
  avatarId,
  avatarUrl,
  displayName,
  size = "md",
  className = "",
  testId,
}: UserAvatarProps) {
  const effectiveAvatarId = avatarId ?? user?.avatarId;
  const rawAvatarUrl = avatarUrl !== undefined ? avatarUrl : user?.avatarUrl;
  const resolvedSrc = userAvatarUrl(rawAvatarUrl);
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [resolvedSrc]);

  const preset = getUserAvatarPreset(effectiveAvatarId);
  const altLabel =
    displayName || user?.displayName || user?.username || "用户头像";
  const showCustom = Boolean(resolvedSrc && !imgFailed);

  return (
    <span
      data-testid={testId}
      data-avatar-kind={showCustom ? "custom" : "preset"}
      data-avatar-preset={showCustom ? undefined : preset.id}
      className={`inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full ring-1 ring-inset ring-[var(--gs-hairline)] select-none ${SIZE_CLASSES[size]} ${className}`.trim()}
    >
      {showCustom ? (
        <img
          src={resolvedSrc!}
          alt={altLabel}
          onError={() => setImgFailed(true)}
          className="h-full w-full object-cover"
        />
      ) : (
        <svg
          viewBox="0 0 40 40"
          role="img"
          aria-label={`${altLabel}（${preset.label}）`}
          className="h-full w-full block"
        >
          <rect width="40" height="40" fill={preset.bg} />
          {preset.shapes.map((shape, idx) => renderShape(shape, idx))}
        </svg>
      )}
    </span>
  );
}

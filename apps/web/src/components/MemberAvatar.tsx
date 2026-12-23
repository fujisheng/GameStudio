import { useEffect, useState } from "react";
import { isBotMemberKind } from "@gamestudio/protocol";
import { userAvatarUrl } from "../lib/api";
import { getBotAvatarPreset } from "../lib/bot-avatars";
import {
  getUserAvatarPreset,
  type AvatarShapeSpec,
} from "../lib/user-avatars";

export type MemberAvatarSize = "xs" | "sm" | "md" | "lg" | "xl" | "2xl";

const SIZE_CLASSES: Readonly<Record<MemberAvatarSize, string>> = {
  xs: "h-4 w-4",
  sm: "h-6 w-6",
  md: "h-7 w-7",
  lg: "h-10 w-10",
  xl: "h-14 w-14",
  "2xl": "h-16 w-16",
};

const BOT_RADIUS_CLASSES: Readonly<Record<MemberAvatarSize, string>> = {
  xs: "rounded-[5px]",
  sm: "rounded-md",
  md: "rounded-lg",
  lg: "rounded-xl",
  xl: "rounded-2xl",
  "2xl": "rounded-2xl",
};

export interface MemberAvatarProps {
  kind?: string | null;
  avatar?: Record<string, unknown> | null;
  avatarId?: string | null;
  avatarUrl?: string | null;
  displayName?: string | null;
  size?: MemberAvatarSize;
  status?: "idle" | "running" | "paused" | null;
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
  avatarUrl,
  displayName,
  size = "md",
  status = null,
  className = "",
  testId,
}: MemberAvatarProps) {
  const isBot = isBotMemberKind(kind ?? "human");
  const resolvedAvatarId =
    avatarId ?? readAvatarProp(avatar, ["avatarId", "presetId"]);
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
  const botPreset = isBot ? getBotAvatarPreset(resolvedAvatarId) : null;
  const humanPreset = !isBot ? getUserAvatarPreset(resolvedAvatarId) : null;
  const preset = botPreset ?? humanPreset!;
  const altLabel = displayName || (isBot ? "机器人头像" : "成员头像");
  const shapeClass = isBot ? BOT_RADIUS_CLASSES[size] : "rounded-full";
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
      data-avatar-preset={showCustom ? undefined : preset.id}
      className={`relative inline-flex shrink-0 items-center justify-center select-none ${SIZE_CLASSES[size]} ${className}`.trim()}
    >
      <span
        className={`inline-flex h-full w-full items-center justify-center overflow-hidden ring-1 ring-inset ring-[var(--gs-hairline)] ${shapeClass}`}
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
      {dotClass ? (
        <span
          aria-hidden="true"
          className={`absolute -right-0.5 -bottom-0.5 h-2.5 w-2.5 rounded-full ring-2 ring-[var(--gs-surface)] ${dotClass}`}
        />
      ) : null}
    </span>
  );
}

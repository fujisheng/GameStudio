import { useEffect, useState } from "react";
import {
  getAvatarToneCssVars,
  getV3AvatarPreset,
  resolveAvatarAssetPath,
  resolveAvatarTone,
} from "../../../lib/v3/avatar-presets";

export interface PresetAvatarProps {
  presetId?: string | null;
  tone?: string | null;
  size?: number;
  imageUrl?: string | null;
  kind?: "bot" | "human";
  active?: boolean;
  alt?: string;
  className?: string;
  testId?: string;
  onImageError?: () => void;
}

export function PresetAvatar({
  presetId,
  tone,
  size,
  imageUrl,
  kind,
  active = false,
  alt,
  className = "",
  testId,
  onImageError,
}: PresetAvatarProps) {
  const [customImgFailed, setCustomImgFailed] = useState(false);
  const [presetImgFailed, setPresetImgFailed] = useState(false);

  const preset = getV3AvatarPreset(presetId, kind ?? "human");
  const presetUrl = resolveAvatarAssetPath(preset.file);

  useEffect(() => {
    setCustomImgFailed(false);
  }, [imageUrl]);

  useEffect(() => {
    setPresetImgFailed(false);
  }, [presetUrl]);

  const effectiveKind: "bot" | "human" = kind ?? "human";
  const effectiveTone = resolveAvatarTone(preset, tone);
  const toneVars = getAvatarToneCssVars(effectiveTone);
  const showCustom = Boolean(imageUrl && !customImgFailed);
  const ariaLabel = alt ? `${alt}（${preset.name}）` : preset.name;
  const frameStroke = active
    ? "var(--gs-accent)"
    : "var(--gs-border-strong, var(--gs-border))";
  const ringClass = active
    ? "ring-[1.5px] ring-inset ring-[var(--gs-accent)]"
    : "ring-1 ring-inset ring-[var(--gs-border-strong,var(--gs-border))]";

  return (
    <span
      data-testid={testId}
      data-avatar-kind={showCustom ? "custom" : effectiveKind}
      data-avatar-shape="circle"
      data-avatar-preset={showCustom ? undefined : preset.id}
      data-avatar-role={showCustom ? undefined : preset.roleKey}
      data-avatar-tone={showCustom ? undefined : effectiveTone}
      style={size !== undefined ? { width: size, height: size } : undefined}
      className={`inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full select-none ${className}`.trim()}
    >
      {showCustom ? (
        <img
          src={imageUrl!}
          alt={alt ?? preset.name}
          draggable={false}
          decoding="async"
          onError={() => {
            setCustomImgFailed(true);
            onImageError?.();
          }}
          className={`block h-full w-full rounded-full object-cover object-center ${ringClass}`}
        />
      ) : !presetImgFailed ? (
        <img
          src={presetUrl}
          alt={ariaLabel}
          draggable={false}
          decoding="async"
          onError={() => setPresetImgFailed(true)}
          className={`block h-full w-full rounded-full object-cover object-center ${ringClass}`}
        />
      ) : (
        <svg
          viewBox="0 0 40 40"
          role="img"
          aria-label={ariaLabel}
          className="block h-full w-full"
        >
          <circle
            data-avatar-frame={effectiveKind}
            cx={20}
            cy={20}
            r={19.5}
            fill={toneVars.bg}
            stroke={frameStroke}
            strokeOpacity={active ? 0.72 : 0.7}
            strokeWidth={active ? 1.5 : 1}
          />
        </svg>
      )}
    </span>
  );
}

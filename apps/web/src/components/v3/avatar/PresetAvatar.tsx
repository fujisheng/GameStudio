import { useEffect, useState } from "react";
import {
  getAvatarToneCssVars,
  getV3AvatarPreset,
  resolveAvatarTone,
  type AvatarColorSlot,
  type AvatarGlyphShape,
  type AvatarToneCssVars,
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

function resolveColorSlot(
  slot: AvatarColorSlot | undefined,
  toneVars: AvatarToneCssVars,
): string | undefined {
  if (!slot) return undefined;
  if (slot === "none") return "none";
  return slot === "fg" ? toneVars.fg : toneVars.mid;
}

function renderGlyphShape(
  shape: AvatarGlyphShape,
  index: number,
  toneVars: AvatarToneCssVars,
) {
  switch (shape.tag) {
    case "circle":
      return (
        <circle
          key={index}
          cx={shape.cx}
          cy={shape.cy}
          r={shape.r}
          fill={resolveColorSlot(shape.fill, toneVars) ?? "none"}
          fillOpacity={shape.fillOpacity}
          stroke={resolveColorSlot(shape.stroke, toneVars)}
          strokeOpacity={shape.strokeOpacity}
          strokeWidth={shape.strokeWidth}
          strokeDasharray={shape.strokeDasharray}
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
          transform={shape.transform}
          fill={resolveColorSlot(shape.fill, toneVars) ?? "none"}
          fillOpacity={shape.fillOpacity}
          stroke={resolveColorSlot(shape.stroke, toneVars)}
          strokeOpacity={shape.strokeOpacity}
          strokeWidth={shape.strokeWidth}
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
          fill={resolveColorSlot(shape.fill, toneVars) ?? "none"}
          fillOpacity={shape.fillOpacity}
          stroke={resolveColorSlot(shape.stroke, toneVars)}
          strokeOpacity={shape.strokeOpacity}
          strokeWidth={shape.strokeWidth}
        />
      );
    case "line":
      return (
        <line
          key={index}
          x1={shape.x1}
          y1={shape.y1}
          x2={shape.x2}
          y2={shape.y2}
          stroke={resolveColorSlot(shape.stroke, toneVars)}
          strokeOpacity={shape.strokeOpacity}
          strokeWidth={shape.strokeWidth}
          strokeLinecap={shape.strokeLinecap}
        />
      );
    case "polyline":
      return (
        <polyline
          key={index}
          points={shape.points}
          fill={resolveColorSlot(shape.fill, toneVars) ?? "none"}
          fillOpacity={shape.fillOpacity}
          stroke={resolveColorSlot(shape.stroke, toneVars)}
          strokeOpacity={shape.strokeOpacity}
          strokeWidth={shape.strokeWidth}
          strokeLinecap={shape.strokeLinecap}
          strokeLinejoin={shape.strokeLinejoin}
        />
      );
    case "polygon":
      return (
        <polygon
          key={index}
          points={shape.points}
          fill={resolveColorSlot(shape.fill, toneVars) ?? "none"}
          fillOpacity={shape.fillOpacity}
          stroke={resolveColorSlot(shape.stroke, toneVars)}
          strokeOpacity={shape.strokeOpacity}
          strokeWidth={shape.strokeWidth}
          strokeLinejoin={shape.strokeLinejoin}
        />
      );
    case "path":
      return (
        <path
          key={index}
          d={shape.d}
          fill={resolveColorSlot(shape.fill, toneVars) ?? "none"}
          fillOpacity={shape.fillOpacity}
          stroke={resolveColorSlot(shape.stroke, toneVars)}
          strokeOpacity={shape.strokeOpacity}
          strokeWidth={shape.strokeWidth}
          strokeLinecap={shape.strokeLinecap}
          strokeLinejoin={shape.strokeLinejoin}
        />
      );
  }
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
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [imageUrl]);

  const preset = getV3AvatarPreset(presetId, kind ?? "human");
  const effectiveKind = kind ?? preset.kind;
  const effectiveTone = resolveAvatarTone(preset, tone);
  const toneVars = getAvatarToneCssVars(effectiveTone);
  const showCustom = Boolean(imageUrl && !imgFailed);
  const shapeClass = effectiveKind === "bot" ? "rounded-[25%]" : "rounded-full";
  const ariaLabel = alt ? `${alt}（${preset.name}）` : preset.name;
  const frameStroke = active
    ? "var(--gs-accent)"
    : "var(--gs-border-strong, var(--gs-border))";

  return (
    <span
      data-testid={testId}
      data-avatar-kind={showCustom ? "custom" : effectiveKind}
      data-avatar-shape={effectiveKind === "bot" ? "rounded-square" : "circle"}
      data-avatar-preset={showCustom ? undefined : preset.id}
      data-avatar-tone={showCustom ? undefined : effectiveTone}
      style={size !== undefined ? { width: size, height: size } : undefined}
      className={`inline-flex shrink-0 items-center justify-center overflow-hidden select-none ${shapeClass} ${className}`.trim()}
    >
      {showCustom ? (
        <img
          src={imageUrl!}
          alt={alt ?? preset.name}
          onError={() => {
            setImgFailed(true);
            onImageError?.();
          }}
          className={`h-full w-full object-cover ${shapeClass} ring-1 ring-inset ${
            active
              ? "ring-[var(--gs-accent)]"
              : "ring-[var(--gs-border-strong,var(--gs-border))]"
          }`}
        />
      ) : (
        <svg
          viewBox="0 0 40 40"
          role="img"
          aria-label={ariaLabel}
          className="block h-full w-full"
        >
          {effectiveKind === "bot" ? (
            <rect
              data-avatar-frame="bot"
              x={0.5}
              y={0.5}
              width={39}
              height={39}
              rx={10}
              fill={toneVars.bg}
              stroke={frameStroke}
              strokeOpacity={active ? 0.72 : 0.7}
              strokeWidth={active ? 1.5 : 1}
            />
          ) : (
            <circle
              data-avatar-frame="human"
              cx={20}
              cy={20}
              r={19.5}
              fill={toneVars.bg}
              stroke={frameStroke}
              strokeOpacity={active ? 0.72 : 0.7}
              strokeWidth={active ? 1.5 : 1}
            />
          )}
          {preset.glyph.shapes.map((shape, index) =>
            renderGlyphShape(shape, index, toneVars),
          )}
          {effectiveKind === "bot" && preset.glyph.cornerDot ? (
            <circle
              cx={preset.glyph.cornerDot.cx}
              cy={preset.glyph.cornerDot.cy}
              r={preset.glyph.cornerDot.r}
              fill={resolveColorSlot(preset.glyph.cornerDot.fill, toneVars)}
            />
          ) : null}
        </svg>
      )}
    </span>
  );
}

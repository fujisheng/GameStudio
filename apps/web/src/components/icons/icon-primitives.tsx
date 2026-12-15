import { forwardRef, type ReactNode, type SVGProps } from "react";
import {
  ICON_SIZE_PX,
  resolveOpticalStrokeWidth,
  type IconWeight,
} from "./icon-tokens";

export interface StudioGlyphProps extends SVGProps<SVGSVGElement> {
  size?: number | string;
  weight?: IconWeight;
  color?: string;
  mirrored?: boolean;
}

export interface StudioGlyphRenderContext {
  sw: number;
  weight: IconWeight;
  isDuotone: boolean;
  isFill: boolean;
  pixelSize: number;
  duotoneProps: {
    fill: "currentColor";
    className: "gs-icon-duotone-fill";
  };
}

const DUOTONE_PROPS = {
  fill: "currentColor" as const,
  className: "gs-icon-duotone-fill" as const,
};

function parseNumericSize(size: number | string | undefined): number {
  if (typeof size === "number" && Number.isFinite(size) && size > 0) {
    return size;
  }
  if (typeof size === "string") {
    const parsed = Number.parseFloat(size);
    if (Number.isFinite(parsed) && parsed > 0) {
      return parsed;
    }
  }
  return ICON_SIZE_PX.md;
}

export function createStudioGlyph(
  displayName: string,
  renderGlyph: (ctx: StudioGlyphRenderContext) => ReactNode,
) {
  const Comp = forwardRef<SVGSVGElement, StudioGlyphProps>(
    (
      {
        size = ICON_SIZE_PX.md,
        weight = "regular",
        color = "currentColor",
        mirrored = false,
        transform,
        ...rest
      },
      ref,
    ) => {
      const pixelSize = parseNumericSize(size);
      const sw = resolveOpticalStrokeWidth(weight, pixelSize);
      const isDuotone = weight === "duotone" || weight === "fill";
      const isFill = weight === "fill";
      const mergedTransform = mirrored
        ? [transform, "scale(-1, 1)"].filter(Boolean).join(" ")
        : transform;

      return (
        <svg
          ref={ref}
          xmlns="http://www.w3.org/2000/svg"
          width={size}
          height={size}
          viewBox="0 0 256 256"
          fill="none"
          color={color}
          strokeLinecap="round"
          strokeLinejoin="round"
          transform={mergedTransform || undefined}
          {...rest}
        >
          {renderGlyph({
            sw,
            weight,
            isDuotone,
            isFill,
            pixelSize,
            duotoneProps: DUOTONE_PROPS,
          })}
        </svg>
      );
    },
  );
  Comp.displayName = displayName;
  return Comp;
}

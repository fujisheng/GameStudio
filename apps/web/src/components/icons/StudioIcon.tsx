import { forwardRef, type SVGProps } from "react";
import {
  STUDIO_ICON_REGISTRY,
  type StudioIconName,
} from "./icon-registry";
import {
  buildStudioIconClassName,
  resolveIconPixelSize,
  resolveIconWeight,
  type IconSize,
  type IconTone,
  type IconWeight,
} from "./icon-tokens";

export interface StudioIconProps
  extends Omit<SVGProps<SVGSVGElement>, "color" | "name"> {
  name: StudioIconName;
  size?: IconSize | number;
  weight?: IconWeight;
  tone?: IconTone;
  spin?: boolean;
  mirrored?: boolean;
  /** Provide an accessible label when the icon carries standalone meaning. */
  label?: string;
}

export const StudioIcon = forwardRef<SVGSVGElement, StudioIconProps>(
  (
    {
      name,
      size = "sm",
      weight,
      tone = "inherit",
      spin = false,
      mirrored = false,
      label,
      className,
      ...rest
    },
    ref,
  ) => {
    const entry = STUDIO_ICON_REGISTRY[name];
    const Glyph = entry.component;
    const pixelSize = resolveIconPixelSize(size);
    const resolvedWeight = resolveIconWeight(weight, size);
    const mergedClass = buildStudioIconClassName({ tone, spin, className });

    const a11yProps = label
      ? { role: "img" as const, "aria-label": label }
      : { "aria-hidden": true as const };

    return (
      <Glyph
        ref={ref}
        size={pixelSize}
        weight={resolvedWeight}
        color="currentColor"
        mirrored={mirrored}
        className={mergedClass}
        data-studio-icon={name}
        data-icon-size={typeof size === "number" ? String(size) : size}
        data-icon-weight={resolvedWeight}
        data-icon-source={entry.source}
        data-icon-category={entry.category}
        {...a11yProps}
        {...rest}
      />
    );
  },
);

StudioIcon.displayName = "StudioIcon";

import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from "react";
import { StudioIcon, type StudioIconName } from "../icons";
import { getFlatButtonClass, type FlatButtonVariant } from "../../lib/theme-tokens";

/**
 * UI v3 L4 通用按钮原语。
 *
 * - primary：Multica 墨黑/瓷白主按钮；
 * - secondary：轻 .gs-ring-hairline 次按钮；
 * - ghost：无框透明幽灵按钮；
 * - danger：柔和浅红危险按钮（仅确认弹窗终确认传 `dangerSolid` 显实红）；
 * - 尺寸固定：sm = 24px（12px）、md = 28px（12px）、lg = 32px（13px）。
 */
export type ButtonVariant = FlatButtonVariant | "secondary";
export type ButtonSize = "sm" | "md" | "lg";

const SIZE_CLASS: Record<ButtonSize, string> = {
  sm: "h-[24px] gap-1 rounded-[6px] px-2 text-[12px] leading-4",
  md: "h-[28px] gap-1.5 rounded-[var(--radius-cta,7px)] px-2.5 text-[12px] leading-4",
  lg: "h-[32px] gap-1.5 rounded-[var(--radius-cta,7px)] px-3 text-[13px] leading-[18px]",
};

const ICON_BUTTON_SIZE_CLASS: Record<ButtonSize, string> = {
  sm: "h-[24px] w-[24px] rounded-[6px]",
  md: "h-[28px] w-[28px] rounded-[6px]",
  lg: "h-[32px] w-[32px] rounded-[var(--radius-cta,7px)]",
};

const ICON_SIZE: Record<ButtonSize, "xs" | "sm" | "toolbar"> = {
  sm: "xs",
  md: "toolbar",
  lg: "sm",
};

const SECONDARY_CLASS =
  "gs-ring-hairline border-0 bg-[var(--surface,var(--gs-surface))] text-[var(--foreground,var(--gs-text))] hover:enabled:bg-[var(--surface-hover,var(--gs-surface-hover))]";

const DANGER_SOLID_CLASS =
  "border border-transparent bg-[var(--destructive,var(--gs-danger))] text-[var(--primary-foreground,var(--gs-accent-fg))] hover:enabled:opacity-90";

const BASE_CLASS =
  "inline-flex shrink-0 select-none items-center justify-center whitespace-nowrap font-medium leading-none outline-none transition-colors focus-visible:ring-2 focus-visible:ring-[var(--brand,var(--gs-ring))] disabled:cursor-not-allowed disabled:opacity-60";

export function getButtonVariantClass(
  variant: ButtonVariant,
  options?: { dangerSolid?: boolean },
): string {
  if (variant === "secondary") return SECONDARY_CLASS;
  if (variant === "danger" && options?.dangerSolid) return DANGER_SOLID_CLASS;
  return getFlatButtonClass(variant);
}

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  leadingIcon?: StudioIconName;
  trailingIcon?: StudioIconName;
  loading?: boolean;
  fullWidth?: boolean;
  /** Only use for the final confirmation button inside a destructive confirmation dialog. */
  dangerSolid?: boolean;
  testId?: string;
  children?: ReactNode;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  {
    variant = "secondary",
    size = "md",
    leadingIcon,
    trailingIcon,
    loading = false,
    fullWidth = false,
    dangerSolid = false,
    testId,
    className = "",
    type = "button",
    disabled,
    children,
    ...rest
  },
  ref,
) {
  const isDisabled = Boolean(disabled || loading);
  return (
    <button
      ref={ref}
      type={type}
      data-testid={testId}
      data-variant={variant}
      data-size={size}
      data-danger-solid={variant === "danger" && dangerSolid ? "true" : undefined}
      disabled={isDisabled}
      aria-busy={loading ? true : undefined}
      className={`${BASE_CLASS} ${SIZE_CLASS[size]} ${getButtonVariantClass(variant, { dangerSolid })} ${
        fullWidth ? "w-full" : ""
      } ${className}`.trim()}
      {...rest}
    >
      {loading ? (
        <StudioIcon name="loader" size={ICON_SIZE[size]} spin aria-hidden />
      ) : leadingIcon ? (
        <StudioIcon name={leadingIcon} size={ICON_SIZE[size]} aria-hidden />
      ) : null}
      {children !== undefined && children !== null ? (
        <span className="min-w-0 truncate">{children}</span>
      ) : null}
      {trailingIcon && !loading ? (
        <StudioIcon name={trailingIcon} size={ICON_SIZE[size]} aria-hidden />
      ) : null}
    </button>
  );
});

export interface IconButtonProps
  extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children"> {
  icon: StudioIconName;
  /** 必填：图标按钮必须有可访问名称。 */
  label: string;
  variant?: ButtonVariant;
  size?: ButtonSize;
  testId?: string;
  /** 是否同时把 label 写到原生 title 提示，默认 true。 */
  showTitle?: boolean;
}

export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  {
    icon,
    label,
    variant = "ghost",
    size = "md",
    testId,
    showTitle = true,
    className = "",
    type = "button",
    ...rest
  },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      aria-label={label}
      title={showTitle ? label : undefined}
      data-testid={testId}
      data-variant={variant}
      data-size={size}
      className={`${BASE_CLASS} ${ICON_BUTTON_SIZE_CLASS[size]} ${getButtonVariantClass(variant)} ${className}`.trim()}
      {...rest}
    >
      <StudioIcon name={icon} size={ICON_SIZE[size]} strokeWidth={1.6} aria-hidden />
    </button>
  );
});

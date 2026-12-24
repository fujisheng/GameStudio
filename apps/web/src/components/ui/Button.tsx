import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from "react";
import { StudioIcon, type StudioIconName } from "../icons";
import { getFlatButtonClass, type FlatButtonVariant } from "../../lib/theme-tokens";

/**
 * UI v3 通用按钮原语。
 *
 * - 变体包装既有 `getFlatButtonClass()`（primary / ghost / danger / warning / success），
 *   另增 `secondary`（中性描边按钮，用于「取消」等次要动作）。
 * - 尺寸固定：sm = 24px、md = 28px、lg = 32px（plan §2.4）。
 * - 颜色只来自 `var(--gs-*)`。
 */
export type ButtonVariant = FlatButtonVariant | "secondary";
export type ButtonSize = "sm" | "md" | "lg";

const SIZE_CLASS: Record<ButtonSize, string> = {
  sm: "h-6 gap-1 rounded-md px-2 text-[11.5px]",
  md: "h-7 gap-1.5 rounded-md px-2.5 text-xs",
  lg: "h-8 gap-1.5 rounded-lg px-3 text-[13px]",
};

const ICON_BUTTON_SIZE_CLASS: Record<ButtonSize, string> = {
  sm: "h-6 w-6 rounded-md",
  md: "h-7 w-7 rounded-md",
  lg: "h-8 w-8 rounded-lg",
};

const ICON_SIZE: Record<ButtonSize, "xs" | "sm"> = {
  sm: "xs",
  md: "sm",
  lg: "sm",
};

const SECONDARY_CLASS =
  "border border-[var(--gs-border)] bg-[var(--gs-surface)] text-[var(--gs-text)] hover:enabled:bg-[var(--gs-surface-hover)] hover:enabled:border-[var(--gs-border-strong)]";

const BASE_CLASS =
  "inline-flex shrink-0 select-none items-center justify-center whitespace-nowrap font-medium leading-none outline-none transition-colors focus-visible:ring-2 focus-visible:ring-[var(--gs-ring)] disabled:cursor-not-allowed disabled:opacity-60";

export function getButtonVariantClass(variant: ButtonVariant): string {
  return variant === "secondary" ? SECONDARY_CLASS : getFlatButtonClass(variant);
}

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  leadingIcon?: StudioIconName;
  trailingIcon?: StudioIconName;
  loading?: boolean;
  fullWidth?: boolean;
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
      disabled={isDisabled}
      aria-busy={loading ? true : undefined}
      className={`${BASE_CLASS} ${SIZE_CLASS[size]} ${getButtonVariantClass(variant)} ${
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
      <StudioIcon name={icon} size={ICON_SIZE[size]} aria-hidden />
    </button>
  );
});

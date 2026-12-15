import { StudioIcon } from "../icons";
import type { StatusSignalSpec } from "../../lib/status-signals";

export interface StatusSignalIndicatorProps {
  signal: StatusSignalSpec;
  size?: "xs" | "sm";
  showQuietIcon?: boolean;
  className?: string;
  testId?: string;
  title?: string;
  ariaLabel?: string;
}

export function StatusSignalIndicator({
  signal,
  size = "xs",
  showQuietIcon = false,
  className = "",
  testId,
  title,
  ariaLabel,
}: StatusSignalIndicatorProps) {
  if (signal.showDot && signal.dotClass) {
    const dimClass = size === "sm" ? "h-2 w-2" : "h-1.5 w-1.5";
    return (
      <span
        data-testid={testId}
        data-status-signal={signal.kind}
        data-signal-breathing={signal.breathing ? "true" : "false"}
        title={title ?? signal.label}
        aria-label={ariaLabel}
        aria-hidden={ariaLabel ? undefined : true}
        className={`${dimClass} rounded-full shrink-0 ${signal.dotClass}${className ? ` ${className}` : ""}`}
      />
    );
  }

  if (!showQuietIcon || signal.quietIcon === "none") {
    return null;
  }

  const iconName =
    signal.quietIcon === "check"
      ? "check"
      : signal.quietIcon === "clock"
        ? "clock"
        : "pause";

  return (
    <span
      data-testid={testId}
      data-status-signal={signal.kind}
      data-signal-breathing="false"
      title={title ?? signal.label}
      aria-label={ariaLabel}
      aria-hidden={ariaLabel ? undefined : true}
      className={`inline-flex items-center justify-center shrink-0${className ? ` ${className}` : ""}`}
    >
      <StudioIcon name={iconName} size="xs" tone="muted" />
    </span>
  );
}

import { StudioIcon } from "../icons";
import { formatModKey } from "../../lib/platform-shortcuts";

export interface ComposerSendButtonProps {
  testId: string;
  disabled: boolean;
  sending: boolean;
  justSentPulse?: boolean;
  sendShortcut?: "enter" | "mod_enter";
  ariaLabel?: string;
  onClick: () => void;
}

/**
 * 纯图标圆形发送按钮（对齐 Codex 克制圆点发送质感，不显示文本文字）。
 */
export function ComposerSendButton({
  testId,
  disabled,
  sending,
  justSentPulse = false,
  sendShortcut = "enter",
  ariaLabel = "发送消息",
  onClick,
}: ComposerSendButtonProps) {
  const shortcutHint = sendShortcut === "mod_enter" ? formatModKey("Enter") : "Enter";

  return (
    <button
      type="button"
      data-testid={testId}
      aria-label={sending ? "正在发送" : ariaLabel}
      title={sending ? "正在发送…" : `${ariaLabel} (${shortcutHint})`}
      disabled={disabled}
      onClick={onClick}
      className={`gs-btn-primary inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full disabled:opacity-40 transition ${
        justSentPulse ? "gs-send-feedback-pulse" : ""
      }`}
    >
      {sending ? (
        <StudioIcon name="loader" size="sm" spin />
      ) : (
        <StudioIcon name="arrow-up" size="md" weight="bold" />
      )}
    </button>
  );
}

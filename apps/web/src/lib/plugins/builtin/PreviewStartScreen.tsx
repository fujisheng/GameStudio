import type { ReactNode } from "react";
import { StudioIcon } from "../../../components/icons";

export interface PreviewStartScreenProps {
  modeLabel: string;
  metaLabel?: string | null;
  errorMsg?: string | null;
  startLabel?: string;
  startButtonTestId?: string;
  disabled?: boolean;
  busy?: boolean;
  onStart: () => void;
  secondaryAction?: ReactNode;
}

/**
 * 极简居中启动屏：所有预览模式（Unity 实时/真机包/WebGL/Web/自定义插件）
 * 默认不自动拉起运行时或 iframe，仅在用户显式点击「开始预览」后启动。
 */
export function PreviewStartScreen({
  modeLabel,
  metaLabel,
  errorMsg,
  startLabel,
  startButtonTestId = "preview-start-btn",
  disabled = false,
  busy = false,
  onStart,
  secondaryAction,
}: PreviewStartScreenProps) {
  const effectiveLabel = startLabel ?? (errorMsg ? "重试预览" : "开始预览");
  const isDisabled = disabled || busy;

  return (
    <div
      data-testid="preview-idle-start-screen"
      className="flex h-full w-full min-h-[200px] flex-col items-center justify-center gap-3.5 bg-[var(--app-shell,var(--gs-stage-bg))] px-5 py-6 text-center text-[var(--foreground,var(--gs-text))]"
    >
      <span className="gs-empty-medallion h-11 w-11">
        <StudioIcon
          name={errorMsg ? "alert-triangle" : "gamepad"}
          size="md"
          tone={errorMsg ? "danger" : "muted"}
        />
      </span>
      <div className="space-y-1.5 max-w-sm min-w-0">
        <div className="text-[14px] font-semibold leading-5 text-[var(--foreground,var(--gs-text-strong))] truncate">
          {modeLabel}
        </div>
        {metaLabel && !errorMsg && (
          <div className="text-[11px] font-mono leading-4 text-[var(--muted-foreground,var(--gs-text-muted))] truncate tabular-nums">
            {metaLabel}
          </div>
        )}
        {errorMsg && (
          <div
            data-testid="preview-start-error"
            className="text-[12px] font-medium leading-5 text-[var(--destructive,var(--gs-danger))] break-words"
          >
            {errorMsg}
          </div>
        )}
      </div>
      <div className="flex flex-wrap items-center justify-center gap-2 pt-0.5">
        <button
          type="button"
          data-testid={startButtonTestId}
          data-preview-start="true"
          data-tone={errorMsg || isDisabled ? "neutral" : "primary"}
          disabled={isDisabled}
          onClick={onStart}
          className="gs-v2-preview-start-btn"
        >
          <StudioIcon
            name={busy ? "loader" : errorMsg ? "refresh" : "play"}
            size="xs"
            tone="inherit"
            className="!opacity-100 !text-current"
            spin={busy}
          />
          <span>{effectiveLabel}</span>
        </button>
        {secondaryAction}
      </div>
    </div>
  );
}

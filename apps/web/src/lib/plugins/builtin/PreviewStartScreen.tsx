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

  return (
    <div
      data-testid="preview-idle-start-screen"
      className="flex h-full w-full min-h-[200px] flex-col items-center justify-center gap-3 bg-[var(--gs-surface)] p-4 text-center text-[var(--gs-text)]"
    >
      <span className="gs-empty-medallion h-10 w-10">
        <StudioIcon
          name={errorMsg ? "alert-triangle" : "gamepad"}
          size="md"
          tone={errorMsg ? "danger" : "muted"}
        />
      </span>
      <div className="space-y-1 max-w-xs min-w-0">
        <div className="text-[13px] font-semibold text-[var(--gs-text)] truncate">
          {modeLabel}
        </div>
        {metaLabel && !errorMsg && (
          <div className="text-[11px] font-mono gs-text-muted truncate tabular-nums">
            {metaLabel}
          </div>
        )}
        {errorMsg && (
          <div
            data-testid="preview-start-error"
            className="text-[11px] font-medium leading-[16px] text-[var(--destructive,var(--gs-danger))] break-words"
          >
            {errorMsg}
          </div>
        )}
      </div>
      <div className="flex flex-wrap items-center justify-center gap-2">
        <button
          type="button"
          data-testid={startButtonTestId}
          data-preview-start="true"
          disabled={disabled || busy}
          onClick={onStart}
          className="inline-flex items-center gap-1.5 rounded-[8px] border-0 bg-[var(--muted-fill,var(--gs-surface-subtle))] px-3.5 py-1.5 text-[12px] font-medium text-[var(--foreground,var(--gs-text-strong))] transition hover:bg-[var(--surface-hover,var(--gs-surface-hover))] disabled:opacity-45 disabled:cursor-not-allowed"
        >
          <StudioIcon
            name={busy ? "loader" : errorMsg ? "refresh" : "play"}
            size="xs"
            spin={busy}
          />
          <span>{effectiveLabel}</span>
        </button>
        {secondaryAction}
      </div>
    </div>
  );
}

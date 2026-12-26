import type { ReactNode } from "react";
import { StudioIcon } from "../../../components/icons";

export interface PreviewStartScreenProps {
  modeLabel: string;
  metaLabel?: string | null;
  errorMsg?: string | null;
  hint?: string | null;
  startLabel?: string;
  startButtonTestId?: string;
  disabled?: boolean;
  busy?: boolean;
  onStart: () => void;
  onOpenProjectSettings?: () => void;
  onSwitchToWebgl?: () => void;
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
  hint,
  startLabel,
  startButtonTestId = "preview-start-btn",
  disabled = false,
  busy = false,
  onStart,
  onOpenProjectSettings,
  onSwitchToWebgl,
  secondaryAction,
}: PreviewStartScreenProps) {
  const effectiveLabel = startLabel ?? (errorMsg ? "重试预览" : "开始预览");
  const isDisabled = disabled || busy;
  const isUnityError = Boolean(errorMsg && errorMsg.includes("Unity"));
  const hasUnityRecoveryActions =
    isUnityError && Boolean(onOpenProjectSettings || onSwitchToWebgl);
  const recoveryHint =
    hint ??
    (errorMsg
      ? isUnityError
        ? hasUnityRecoveryActions
          ? "绑定 Unity 工程目录或切换至 WebGL 预览即可开始。"
          : "前往「团队与能力 → 项目设置」绑定 Unity 目录，或切至 WebGL 预览。"
        : "确认预览服务与工程目录就绪后重试，或从左侧切换其他预览源。"
      : null);

  return (
    <div
      data-testid="preview-idle-start-screen"
      className="flex h-full w-full min-h-[200px] items-center justify-center bg-[var(--app-shell,var(--gs-stage-bg))] px-5 py-6"
    >
      <div
        data-testid="preview-start-card"
        className="gs-v2-preview-card gs-ring-hairline gs-squircle flex w-full max-w-[440px] flex-col items-center justify-center gap-3.5 rounded-[14px] px-6 py-7 text-center text-[var(--foreground,var(--gs-text))]"
      >
        <span className="gs-empty-medallion h-11 w-11">
          <StudioIcon
            name={errorMsg ? "alert-triangle" : "gamepad"}
            size="md"
            tone={errorMsg ? "danger" : "muted"}
          />
        </span>
        <div className="space-y-1.5 w-full min-w-0">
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
          {recoveryHint && (
            <p
              data-testid="preview-start-recovery-hint"
              className="text-[12px] leading-[18px] text-[var(--muted-foreground,var(--gs-text-muted))] break-words"
            >
              {recoveryHint}
            </p>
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
          {hasUnityRecoveryActions && onOpenProjectSettings && (
            <button
              type="button"
              data-testid="preview-goto-project-settings-btn"
              onClick={onOpenProjectSettings}
              className="gs-btn-ghost inline-flex h-8 items-center gap-1.5 rounded-[8px] px-3 text-xs font-medium"
            >
              <StudioIcon name="settings" size="xs" />
              <span>前往项目设置</span>
            </button>
          )}
          {hasUnityRecoveryActions && onSwitchToWebgl && (
            <button
              type="button"
              data-testid="preview-switch-webgl-btn"
              onClick={onSwitchToWebgl}
              className="gs-btn-ghost inline-flex h-8 items-center gap-1.5 rounded-[8px] px-3 text-xs font-medium"
            >
              <StudioIcon name="globe" size="xs" />
              <span>切至 WebGL 预览</span>
            </button>
          )}
          {secondaryAction}
        </div>
      </div>
    </div>
  );
}

import type { ChatInteractionMode } from "../../lib/api";

export interface ComposerModeSwitchProps {
  mode: ChatInteractionMode;
  onChange: (next: ChatInteractionMode) => void;
  disabled?: boolean;
}

/**
 * 紧凑型「自动 / 探索」交互模式 Switch 开关，置于发送按钮左侧紧邻位置。
 */
export function ComposerModeSwitch({
  mode,
  onChange,
  disabled = false,
}: ComposerModeSwitchProps) {
  const isExplore = mode === "explore";

  return (
    <div
      role="group"
      aria-label="交互模式切换"
      data-testid="dispatch-chat-mode-toggle"
      className="gs-composer-mode-switch inline-flex items-center gap-1.5 rounded-full px-1.5 py-0.5 text-[11.5px] select-none"
    >
      <button
        type="button"
        data-testid="dispatch-chat-mode-auto"
        aria-pressed={!isExplore}
        disabled={disabled}
        title="自动调度模式：可直接拆单并推进开发 (Shift+Tab)"
        onClick={() => onChange("auto")}
        className={`rounded-md px-1 py-0.5 leading-none transition disabled:opacity-50 ${
          !isExplore
            ? "font-medium text-[var(--gs-text-strong)]"
            : "font-normal text-[var(--gs-text-muted)] hover:text-[var(--gs-text-secondary)]"
        }`}
      >
        自动
      </button>

      <button
        type="button"
        role="switch"
        data-testid="dispatch-chat-mode-switch"
        aria-label="切换自动或探索模式"
        aria-checked={isExplore}
        disabled={disabled}
        title={
          isExplore
            ? "当前为只读探索模式，点击切回自动调度 (Shift+Tab)"
            : "当前为自动调度模式，点击切换只读探索模式 (Shift+Tab)"
        }
        onClick={() => onChange(isExplore ? "auto" : "explore")}
        className="gs-composer-switch-btn inline-flex items-center justify-center rounded-full p-0.5 disabled:opacity-50 disabled:cursor-not-allowed"
      >
        <span
          className="gs-composer-switch-track"
          data-checked={isExplore ? "true" : "false"}
          aria-hidden="true"
        >
          <span className="gs-composer-switch-thumb" />
        </span>
      </button>

      <button
        type="button"
        data-testid="dispatch-chat-mode-explore"
        aria-pressed={isExplore}
        disabled={disabled}
        title="切换为只读方案探索模式 (Shift+Tab)"
        onClick={() => onChange("explore")}
        className={`rounded-md px-1 py-0.5 leading-none transition disabled:opacity-50 ${
          isExplore
            ? "font-medium text-[var(--gs-text-strong)]"
            : "font-normal text-[var(--gs-text-muted)] hover:text-[var(--gs-text-secondary)]"
        }`}
      >
        探索
      </button>
    </div>
  );
}

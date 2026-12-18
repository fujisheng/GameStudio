import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import type { ChatInteractionMode } from "../../lib/api";
import { triggerHapticFeedback } from "../../lib/runtime";
import { StudioIcon } from "../icons";

export const COMPOSER_MODE_HINT_DURATION_MS = 1400;

export interface ComposerModeSwitchProps {
  mode: ChatInteractionMode;
  onChange: (next: ChatInteractionMode) => void;
  disabled?: boolean;
  hintDurationMs?: number;
}

/**
 * 极简纯符号交互模式开关（单颗圆形图标钮：闪电=自动，灯泡=探索），
 * 按钮自身不渲染任何常驻文字，仅在切换瞬间于上方轻巧提示目标模式。
 */
export function ComposerModeSwitch({
  mode,
  onChange,
  disabled = false,
  hintDurationMs = COMPOSER_MODE_HINT_DURATION_MS,
}: ComposerModeSwitchProps) {
  const isExplore = mode === "explore";
  const prevModeRef = useRef<ChatInteractionMode>(mode);
  const hintTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [transientHintMode, setTransientHintMode] =
    useState<ChatInteractionMode | null>(null);
  const [hintSeq, setHintSeq] = useState(0);

  useEffect(() => {
    if (prevModeRef.current === mode) return;
    prevModeRef.current = mode;

    if (hintTimerRef.current) {
      clearTimeout(hintTimerRef.current);
      hintTimerRef.current = null;
    }

    setTransientHintMode(mode);
    setHintSeq((seq) => seq + 1);

    hintTimerRef.current = setTimeout(() => {
      setTransientHintMode(null);
      hintTimerRef.current = null;
    }, hintDurationMs);
  }, [mode, hintDurationMs]);

  useEffect(() => {
    return () => {
      if (hintTimerRef.current) {
        clearTimeout(hintTimerRef.current);
      }
    };
  }, []);

  const selectMode = (next: ChatInteractionMode) => {
    if (disabled || mode === next) return;
    void triggerHapticFeedback("selection");
    onChange(next);
  };

  const toggleMode = () => {
    selectMode(isExplore ? "auto" : "explore");
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (disabled) return;
    if (event.key === "ArrowLeft" || event.key === "Home") {
      event.preventDefault();
      selectMode("auto");
    } else if (event.key === "ArrowRight" || event.key === "End") {
      event.preventDefault();
      selectMode("explore");
    }
  };

  const accessibleLabel = isExplore
    ? "当前探索模式，点击切回自动模式 (Shift+Tab)"
    : "当前自动模式，点击切换探索模式 (Shift+Tab)";

  const titleText = isExplore
    ? "探索模式（只读梳理方案，不改代码）· 点击切回自动 (Shift+Tab)"
    : "自动模式（直接拆单执行）· 点击切换探索 (Shift+Tab)";

  return (
    <div
      data-testid="dispatch-chat-mode-control"
      className="relative inline-flex shrink-0 items-center"
    >
      {transientHintMode !== null && (
        <span
          key={`${transientHintMode}-${hintSeq}`}
          role="status"
          aria-live="polite"
          data-testid="dispatch-chat-mode-hint"
          data-mode={transientHintMode}
          className="gs-composer-mode-hint pointer-events-none absolute bottom-[calc(100%+8px)] right-0 z-30 inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium whitespace-nowrap select-none"
        >
          <StudioIcon
            name={transientHintMode === "explore" ? "lightbulb" : "zap"}
            size="xs"
            weight={transientHintMode === "explore" ? "duotone" : "regular"}
            className="shrink-0"
          />
          <span>{transientHintMode === "explore" ? "探索" : "自动"}</span>
        </span>
      )}

      <button
        type="button"
        role="switch"
        aria-checked={isExplore}
        aria-label={accessibleLabel}
        title={titleText}
        data-testid="dispatch-chat-mode-toggle"
        data-mode={mode}
        data-disabled={disabled ? "true" : "false"}
        disabled={disabled}
        onClick={toggleMode}
        onKeyDown={handleKeyDown}
        className="gs-composer-mode-btn inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full"
      >
        <span
          key={mode}
          className="gs-composer-mode-glyph inline-flex items-center justify-center"
        >
          <StudioIcon
            name={isExplore ? "lightbulb" : "zap"}
            size="md"
            weight={isExplore ? "duotone" : "regular"}
          />
        </span>
      </button>
    </div>
  );
}

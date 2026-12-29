import {
  useRef,
  type ClipboardEventHandler,
  type DragEventHandler,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { useAutoResizeTextarea, COMPOSER_TEXTAREA_MIN_HEIGHT_PX } from "../../lib/composer-controls";
import type { MentionAutocompleteController } from "../../lib/mentions/use-mention-autocomplete";
import { formatModKey } from "../../lib/platform-shortcuts";
import "../../styles/v3/comm.css";
import {
  ComposerModelSelector,
  type ComposerModelSelectorProps,
} from "../composer/ComposerModelSelector";
import { StudioIcon } from "../icons";
import { IconActionButton } from "../ui/IconActionButton";
import {
  ComposerPlusMenu,
  type ComposerModeOptionSpec,
  type ComposerPlusAttachmentsSpec,
  type ComposerPlusCommandsSpec,
  type ComposerPlusMentionSpec,
} from "./ComposerPlusMenu";
import { MentionPopover } from "./MentionPopover";

export type {
  ComposerModeOptionSpec,
  ComposerModeRadioOption,
  ComposerModeRadioSubmenuSpec,
  ComposerModeToggleSpec,
  ComposerMultiSelectOption,
  ComposerMultiSelectSpec,
} from "./ComposerPlusMenu";

export type ChatSurfaceVariant = "canvas" | "drawer" | "compact";

export interface UnifiedChatComposerActionState {
  sending: boolean;
  isGenerating?: boolean;
  canSendWhileGenerating?: boolean;
  canSubmit: boolean;
  justSentPulse?: boolean;
  disabled?: boolean;
  disabledReason?: string | null;
  sendShortcut?: "enter" | "mod_enter";
}

export interface UnifiedChatComposerSlots {
  attachments?: ComposerPlusAttachmentsSpec & {
    pendingNode?: ReactNode;
    triggerTestId?: string;
    menuTestId?: string;
  };
  mention?: ComposerPlusMentionSpec & {
    controller?: MentionAutocompleteController;
    popoverTestId?: string;
    popoverNode?: ReactNode;
    /** 禁止独立外露 @ 触发器，统一收口进 [+] 菜单 */
    renderTrigger?: never;
    triggerTestId?: never;
    buttonRef?: never;
  };
  commands?: ComposerPlusCommandsSpec & {
    open?: boolean;
    popoverNode?: ReactNode;
    /** 禁止独立外露 / 触发器，统一收口进 [+] 菜单 */
    renderTrigger?: never;
    triggerTestId?: never;
    buttonRef?: never;
  };
  /** 结构化发送模式 / 消息类型配置（自动渲染进 [+] 分组 4 及条件态可关闭轻标签） */
  modeOption?: ComposerModeOptionSpec;
  plusTriggerTestId?: string;
  plusMenuTestId?: string;
  modelSelector?: ComposerModelSelectorProps | null;
  /** 极简瞬态状态提示（纯文字单行截断，如“规划中…”“已结束只读”） */
  statusHint?: ReactNode;
  /** 输入浮卡正上方的横幅（中断恢复条、创意报告入口、stale binding 条、错误提示） */
  aboveShell?: ReactNode;
}

export interface UnifiedChatComposerProps {
  variant: ChatSurfaceVariant;
  value: string;
  onChange: (next: string) => void;
  placeholder: string;
  action: UnifiedChatComposerActionState;
  onSend: () => void;
  onStop?: () => void;
  onKeyDown?: (event: KeyboardEvent<HTMLTextAreaElement>) => void;
  onSelectionChange?: (selectionStart: number, selectionEnd: number) => void;
  onPaste?: ClipboardEventHandler<HTMLTextAreaElement>;
  onDragOver?: DragEventHandler<HTMLDivElement>;
  onDragLeave?: DragEventHandler<HTMLDivElement>;
  onDrop?: DragEventHandler<HTMLDivElement>;
  tone?: "default" | "explore" | "drag-active";
  composerMode?: "auto" | "explore";
  composerModePulse?: "auto" | "explore" | null;
  slots?: UnifiedChatComposerSlots;
  inputNode?: ReactNode;
  textareaRef?: RefObject<HTMLTextAreaElement | null>;
  testIdPrefix: string;
  wrapperTestId?: string;
  shellTestId?: string;
  textareaTestId?: string;
  sendButtonTestId?: string;
  stopButtonTestId?: string;
  ariaLabel?: string;
  sendAriaLabel?: string;
}

/**
 * 全站唯一极简统一会话输入浮卡（v8 单 `[+]` 规范）：
 * - canvas: mx-auto max-w-[760px], 12px 圆角, 0.5px .gs-ring-hairline, 零内部 border-t
 * - rows=1 自适应增高（canvas 36..220 / drawer 32..140 / compact 28..120），<640px 强制 16px/22px 防 iOS 缩放
 * - 底部唯一一行 32px 操作条：左侧仅 1 枚 `[+]` 图标钮（非默认模式才浮现 1 枚可点 × 复位轻片）；
 *   右侧仅主动作 28×28 圆形 [↑]/[■]（仅 Worker canSwitch === true 时右置 1 枚 modelLabel ▾）。
 */
export function UnifiedChatComposer({
  variant,
  value,
  onChange,
  placeholder,
  action,
  onSend,
  onStop,
  onKeyDown,
  onSelectionChange,
  onPaste,
  onDragOver,
  onDragLeave,
  onDrop,
  tone = "default",
  composerMode,
  composerModePulse = null,
  slots,
  inputNode,
  textareaRef,
  testIdPrefix,
  wrapperTestId,
  shellTestId,
  textareaTestId,
  sendButtonTestId,
  stopButtonTestId,
  ariaLabel,
  sendAriaLabel = "发送消息",
}: UnifiedChatComposerProps) {
  const internalTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const isComposingRef = useRef(false);

  const activeTextareaRef = textareaRef ?? internalTextareaRef;
  const isCanvas = variant === "canvas";

  useAutoResizeTextarea(activeTextareaRef, value, {
    minHeight:
      variant === "canvas"
        ? COMPOSER_TEXTAREA_MIN_HEIGHT_PX
        : variant === "drawer"
          ? 32
          : 28,
    maxHeight:
      variant === "canvas"
        ? undefined
        : variant === "drawer"
          ? 140
          : 120,
  });

  const handleTextareaKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (slots?.mention?.controller?.handleKeyDown(event)) {
      return;
    }
    onKeyDown?.(event);
    if (event.defaultPrevented) {
      return;
    }
    const nativeIsComposing =
      isComposingRef.current ||
      event.nativeEvent.isComposing ||
      event.keyCode === 229;
    if (nativeIsComposing) {
      return;
    }
    const shortcut = action.sendShortcut ?? "enter";
    const isSendTrigger =
      shortcut === "mod_enter"
        ? event.key === "Enter" && (event.metaKey || event.ctrlKey)
        : event.key === "Enter" && !event.shiftKey;

    if (!isSendTrigger) {
      return;
    }
    event.preventDefault();
    if (action.disabled || action.sending || !action.canSubmit) {
      return;
    }
    onSend();
  };

  const showStopOnly = Boolean(
    action.isGenerating &&
      onStop &&
      !(action.canSendWhileGenerating && action.canSubmit),
  );
  const showDualStopAndSend = Boolean(
    action.isGenerating &&
      onStop &&
      action.canSendWhileGenerating &&
      action.canSubmit,
  );

  const shortcutHint =
    (action.sendShortcut ?? "enter") === "mod_enter"
      ? formatModKey("Enter")
      : "Enter";

  const resolvedWrapperClass = isCanvas
    ? "shrink-0 bg-transparent px-2.5 sm:px-6 pt-1.5 pb-[max(8px,env(safe-area-inset-bottom,0px))] sm:pb-4"
    : "shrink-0 bg-transparent px-2.5 pt-1.5 pb-[max(8px,env(safe-area-inset-bottom,0px))]";

  const resolvedShellClass = isCanvas
    ? "gs-unified-composer gs-composer gs-mobile-composer-shell gs-squircle rounded-xl mx-auto w-full max-w-[760px] px-[12px] pt-[10px] pb-[8px]"
    : "gs-unified-composer gs-composer gs-squircle rounded-xl w-full px-2.5 pt-2 pb-1.5";

  const attachments = slots?.attachments;
  const modeOption = slots?.modeOption;

  const activeModeChip = (() => {
    if (!modeOption) return null;
    if (modeOption.kind === "toggle") {
      if (!modeOption.active) return null;
      const toneClass =
        modeOption.tone === "info"
          ? "bg-[var(--info-soft,var(--gs-info-soft))] text-[var(--info,var(--gs-info))]"
          : modeOption.tone === "warning"
            ? "bg-[var(--warning-soft,var(--gs-warning-soft))] text-[var(--warning,var(--gs-warning))]"
            : "bg-[var(--brand-soft,var(--gs-accent-soft))] text-[var(--brand,var(--gs-accent-text))]";
      return {
        label: modeOption.activeChipLabel,
        icon: modeOption.icon,
        ariaLabel: modeOption.resetLabel ?? `取消${modeOption.activeChipLabel}模式`,
        testId: modeOption.chipTestId ?? `${testIdPrefix}-mode-chip`,
        toneClass,
        disabled: Boolean(modeOption.disabled || action.disabled),
        onReset: () => modeOption.onChange(false),
      };
    }
    if (modeOption.value === modeOption.defaultValue) return null;
    const activeOpt = modeOption.options.find(
      (opt) => opt.value === modeOption.value,
    );
    return {
      label: activeOpt?.shortLabel ?? modeOption.value,
      icon: activeOpt?.icon ?? modeOption.icon,
      ariaLabel: `重置${modeOption.label}为默认`,
      testId: modeOption.chipTestId ?? `${testIdPrefix}-mode-chip`,
      toneClass:
        "bg-[var(--brand-soft,var(--gs-accent-soft))] text-[var(--brand,var(--gs-accent-text))]",
      disabled: Boolean(modeOption.disabled || action.disabled),
      onReset: () => modeOption.onChange(modeOption.defaultValue),
    };
  })();

  const hasPlusMenuEntries = Boolean(
    attachments?.enabled || slots?.mention || slots?.commands || modeOption,
  );

  const showModelSelector = Boolean(
    slots?.modelSelector && slots.modelSelector.canSwitch,
  );

  const shellNode = (
    <div
      data-testid={shellTestId ?? `${testIdPrefix}-composer-shell`}
      data-chat-composer-shell="true"
      data-chat-composer-variant={variant}
      data-tone={tone}
      data-composer-mode={composerMode}
      data-composer-mode-pulse={composerModePulse ?? undefined}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
      className={resolvedShellClass}
    >
      {inputNode}
      {attachments?.pendingNode}
      {slots?.commands?.popoverNode}
      {slots?.mention?.popoverNode ??
        (slots?.mention?.controller ? (
          <MentionPopover
            controller={slots.mention.controller}
            anchorRef={activeTextareaRef}
            testId={slots.mention.popoverTestId ?? `${testIdPrefix}-mention-autocomplete`}
          />
        ) : null)}

      <textarea
        ref={activeTextareaRef}
        rows={1}
        data-testid={textareaTestId ?? `${testIdPrefix}-input`}
        aria-label={ariaLabel ?? placeholder}
        value={value}
        disabled={action.disabled}
        onChange={(e) => {
          onChange(e.target.value);
          slots?.mention?.controller?.syncFromTextarea(e.currentTarget);
          onSelectionChange?.(
            e.currentTarget.selectionStart ?? e.currentTarget.value.length,
            e.currentTarget.selectionEnd ?? e.currentTarget.value.length,
          );
        }}
        onSelect={(e) => {
          slots?.mention?.controller?.syncFromTextarea(e.currentTarget);
          onSelectionChange?.(
            e.currentTarget.selectionStart ?? e.currentTarget.value.length,
            e.currentTarget.selectionEnd ?? e.currentTarget.value.length,
          );
        }}
        onClick={(e) => {
          slots?.mention?.controller?.syncFromTextarea(e.currentTarget);
          onSelectionChange?.(
            e.currentTarget.selectionStart ?? e.currentTarget.value.length,
            e.currentTarget.selectionEnd ?? e.currentTarget.value.length,
          );
        }}
        onKeyUp={(e) => {
          slots?.mention?.controller?.syncFromTextarea(e.currentTarget);
          onSelectionChange?.(
            e.currentTarget.selectionStart ?? e.currentTarget.value.length,
            e.currentTarget.selectionEnd ?? e.currentTarget.value.length,
          );
        }}
        onPaste={onPaste}
        onCompositionStart={() => {
          isComposingRef.current = true;
        }}
        onCompositionEnd={() => {
          isComposingRef.current = false;
        }}
        onKeyDown={handleTextareaKeyDown}
        placeholder={placeholder}
        className="gs-unified-composer-textarea gs-composer-textarea bg-transparent"
      />

      <div
        data-testid={`${testIdPrefix}-composer-bar`}
        data-unified-composer-bar="true"
        className="mt-[6px] flex h-[32px] flex-nowrap items-center justify-between gap-2"
      >
        <div className="flex min-w-0 flex-1 flex-nowrap items-center gap-1.5 overflow-hidden">
          {hasPlusMenuEntries ? (
            <ComposerPlusMenu
              testIdPrefix={testIdPrefix}
              disabled={action.disabled}
              sending={action.sending}
              triggerTestId={
                slots?.plusTriggerTestId ?? attachments?.triggerTestId
              }
              menuTestId={slots?.plusMenuTestId ?? attachments?.menuTestId}
              attachments={attachments}
              mention={slots?.mention}
              commands={slots?.commands}
              modeOption={modeOption}
            />
          ) : null}

          {activeModeChip ? (
            <button
              type="button"
              data-unified-mode-chip="true"
              data-testid={activeModeChip.testId}
              aria-label={activeModeChip.ariaLabel}
              disabled={activeModeChip.disabled}
              onClick={activeModeChip.onReset}
              className={`inline-flex h-[22px] shrink-0 items-center gap-1 rounded-[6px] border-0 px-2 text-[11px] font-medium whitespace-nowrap transition hover:opacity-85 disabled:opacity-45 ${activeModeChip.toneClass}`}
            >
              <StudioIcon name={activeModeChip.icon} size="xs" />
              <span>{activeModeChip.label}</span>
              <StudioIcon name="close" size="xs" className="opacity-75" />
            </button>
          ) : null}

          {slots?.statusHint ? (
            <div className="flex min-w-0 flex-1 items-center overflow-hidden whitespace-nowrap text-[11px] leading-[15px] text-[var(--muted-foreground,var(--gs-text-muted))]">
              {slots.statusHint}
            </div>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {showModelSelector && slots?.modelSelector ? (
            <div className="inline-flex min-w-0 shrink items-center">
              <ComposerModelSelector
                {...slots.modelSelector}
                compact={slots.modelSelector.compact ?? !isCanvas}
              />
            </div>
          ) : null}

          {showDualStopAndSend && onStop ? (
            <IconActionButton
              icon="stop"
              size="md"
              tone="danger"
              label="停止生成"
              tooltip="停止生成"
              tooltipPlacement="top"
              testId={stopButtonTestId ?? `${testIdPrefix}-stop-btn`}
              className="max-lg:!h-[40px] max-lg:!w-[40px]"
              onClick={onStop}
            />
          ) : null}

          {showStopOnly && onStop ? (
            <button
              type="button"
              data-testid={stopButtonTestId ?? `${testIdPrefix}-stop-btn`}
              data-unified-primary-action="true"
              aria-label="停止生成"
              title="停止生成"
              onClick={onStop}
              className="gs-unified-stop-btn"
            >
              <StudioIcon name="stop" size="sm" strokeWidth={1.6} />
            </button>
          ) : (
            <button
              type="button"
              data-testid={sendButtonTestId ?? `${testIdPrefix}-send-btn`}
              data-unified-primary-action="true"
              aria-label={action.sending ? "正在发送" : sendAriaLabel}
              title={
                action.sending
                  ? "正在发送…"
                  : action.disabled && action.disabledReason
                    ? action.disabledReason
                    : `${sendAriaLabel} (${shortcutHint})`
              }
              disabled={Boolean(
                action.disabled || action.sending || !action.canSubmit,
              )}
              onClick={onSend}
              className={`gs-unified-send-btn gs-btn-primary disabled:!opacity-100 disabled:!bg-[color-mix(in_oklab,var(--foreground,var(--gs-text))_14%,var(--surface,var(--gs-surface)))] disabled:!text-[color-mix(in_oklab,var(--foreground,var(--gs-text))_72%,transparent)] disabled:!shadow-[inset_0_0_0_var(--gs-ring-w,1px)_var(--input-border,var(--gs-border-strong))] ${
                action.justSentPulse ? "gs-send-feedback-pulse" : ""
              }`.trim()}
            >
              {action.sending ? (
                <StudioIcon name="loader" size="sm" spin />
              ) : (
                <StudioIcon name="arrow-up" size="sm" weight="bold" />
              )}
            </button>
          )}
        </div>
      </div>
    </div>
  );

  if (isCanvas) {
    return (
      <div
        data-testid={wrapperTestId ?? `${testIdPrefix}-composer-wrapper`}
        className={resolvedWrapperClass}
      >
        <div className="relative mx-auto w-full max-w-[760px]">
          {slots?.aboveShell}
          {shellNode}
        </div>
      </div>
    );
  }

  return (
    <div
      data-testid={wrapperTestId ?? `${testIdPrefix}-composer-wrapper`}
      className={resolvedWrapperClass}
    >
      {slots?.aboveShell}
      {shellNode}
    </div>
  );
}

import {
  useEffect,
  useRef,
  useState,
  type ClipboardEventHandler,
  type DragEventHandler,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from "react";
import {
  COMPOSER_MAX_LINK_ATTACHMENTS,
  COMPOSER_TEXTAREA_MIN_HEIGHT_PX,
  normalizeComposerLinkInput,
  useAutoResizeTextarea,
  type PendingLinkAttachment,
} from "../../lib/composer-controls";
import { formatModKey } from "../../lib/platform-shortcuts";
import "../../styles/v3/comm.css";
import {
  ComposerModelSelector,
  type ComposerModelSelectorProps,
} from "../composer/ComposerModelSelector";
import { StudioIcon } from "../icons";
import { IconActionButton } from "../ui/IconActionButton";
import { ComposerPopoverAnchor } from "./ComposerPopoverAnchor";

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
  attachments?: {
    enabled: boolean;
    accept?: "image" | "image+file";
    allowLinks?: boolean;
    imageCount: number;
    maxImages: number;
    linkCount?: number;
    maxLinks?: number;
    onPickFiles: () => void;
    onAddLink?: (link: PendingLinkAttachment) => void;
    pendingNode?: ReactNode;
    triggerTestId?: string;
    menuTestId?: string;
    imageItemTestId?: string;
    linkItemTestId?: string;
    linkFormTestId?: string;
    fileAcceptLabel?: string;
  };
  mention?: {
    label: string;
    active?: boolean;
    hasSelection?: boolean;
    onTrigger: () => void;
    popoverNode?: ReactNode;
    triggerTestId?: string;
    buttonRef?: RefObject<HTMLButtonElement | null>;
  };
  commands?: {
    label: string;
    open?: boolean;
    onToggle: () => void;
    popoverNode?: ReactNode;
    triggerTestId?: string;
    buttonRef?: RefObject<HTMLButtonElement | null>;
  };
  /** 业务专属单枚微开关（自动/探索、消息类型、只读/可编辑、排队/中断） */
  modeControl?: ReactNode;
  modelSelector?: ComposerModelSelectorProps | null;
  /** 精简单行状态文案（如“规划中…”“已结束只读”） */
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
 * 全站唯一统一会话输入浮卡：
 * - canvas: mx-auto max-w-[760px], 12px 圆角, 0.5px .gs-ring-hairline, 零内部 border-t
 * - rows=1 自适应增高（canvas 36..220 / drawer 32..140 / compact 28..120），<640px 强制 16px/22px 防 iOS 缩放
 * - 底部唯一一行 32px 操作条：左侧 28×28 无框 L1 图标 + 可选微开关/模型切换；右侧单一 28×28 圆形 [↑]/[■]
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
  const attachBtnRef = useRef<HTMLButtonElement | null>(null);
  const urlInputRef = useRef<HTMLInputElement | null>(null);
  const isComposingRef = useRef(false);

  const [attachMenuOpen, setAttachMenuOpen] = useState(false);
  const [linkViewOpen, setLinkViewOpen] = useState(false);
  const [urlInput, setUrlInput] = useState("");
  const [titleInput, setTitleInput] = useState("");
  const [linkError, setLinkError] = useState<string | null>(null);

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

  useEffect(() => {
    if (attachMenuOpen && linkViewOpen) {
      urlInputRef.current?.focus();
    }
  }, [attachMenuOpen, linkViewOpen]);

  const closeAttachMenu = () => {
    setAttachMenuOpen(false);
    setLinkViewOpen(false);
    setLinkError(null);
  };

  const attachments = slots?.attachments;
  const hasAttachmentsEnabled = Boolean(attachments?.enabled);
  const imageCount = attachments?.imageCount ?? 0;
  const maxImages = attachments?.maxImages ?? 4;
  const linkCount = attachments?.linkCount ?? 0;
  const maxLinks = attachments?.maxLinks ?? COMPOSER_MAX_LINK_ATTACHMENTS;
  const allowLinks = attachments?.allowLinks !== false && Boolean(attachments?.onAddLink);
  const totalAttachments = imageCount + linkCount;

  const handleSubmitLink = () => {
    if (!attachments?.onAddLink) return;
    if (linkCount >= maxLinks) {
      setLinkError(`单条消息最多添加 ${maxLinks} 个链接`);
      return;
    }
    const result = normalizeComposerLinkInput(urlInput, titleInput);
    if (!result.ok) {
      setLinkError(result.message);
      return;
    }
    attachments.onAddLink(result.link);
    setUrlInput("");
    setTitleInput("");
    setLinkError(null);
    closeAttachMenu();
  };

  const handleTextareaKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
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
    ? "shrink-0 bg-transparent px-3 sm:px-6 pt-1.5 pb-[max(0.5rem,env(safe-area-inset-bottom,0px))] sm:pb-4"
    : "shrink-0 bg-transparent px-2.5 pt-1.5 pb-[max(0.5rem,env(safe-area-inset-bottom,0px))]";

  const resolvedShellClass = isCanvas
    ? "gs-unified-composer gs-composer gs-mobile-composer-shell gs-squircle rounded-xl mx-auto w-full max-w-[760px] px-[12px] pt-[10px] pb-[8px]"
    : "gs-unified-composer gs-composer gs-squircle rounded-xl w-full px-2.5 pt-2 pb-1.5";

  const fileLabel =
    attachments?.fileAcceptLabel ??
    (attachments?.accept === "image+file" ? "上传图片 / 文件" : "上传图片");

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
      {slots?.mention?.popoverNode}

      <textarea
        ref={activeTextareaRef}
        rows={1}
        data-testid={textareaTestId ?? `${testIdPrefix}-input`}
        aria-label={ariaLabel ?? placeholder}
        value={value}
        disabled={action.disabled}
        onChange={(e) => onChange(e.target.value)}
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
        <div className="flex min-w-0 flex-1 flex-nowrap items-center gap-1 overflow-hidden">
          {hasAttachmentsEnabled && attachments ? (
            <>
              <IconActionButton
                ref={attachBtnRef}
                icon="paperclip"
                size="md"
                label="添加附件"
                tooltip="附件 / 图片 / 链接"
                tooltipPlacement="top"
                active={attachMenuOpen}
                disabled={action.disabled || action.sending}
                dotTone={totalAttachments > 0 && !attachMenuOpen ? "brand" : null}
                testId={attachments.triggerTestId ?? `${testIdPrefix}-attach-trigger-btn`}
                aria-expanded={attachMenuOpen}
                aria-haspopup="menu"
                onClick={() => {
                  if (attachMenuOpen) {
                    closeAttachMenu();
                  } else {
                    setLinkViewOpen(false);
                    setLinkError(null);
                    setAttachMenuOpen(true);
                  }
                }}
              />
              <ComposerPopoverAnchor
                open={attachMenuOpen}
                anchorRef={attachBtnRef}
                onClose={closeAttachMenu}
                width={linkViewOpen ? 288 : 216}
                role={linkViewOpen ? "dialog" : "menu"}
                ariaLabel={linkViewOpen ? "添加参考链接" : "附件菜单"}
                testId={attachments.menuTestId ?? `${testIdPrefix}-attach-menu`}
              >
                {linkViewOpen ? (
                  <div
                    data-testid={attachments.linkFormTestId ?? `${testIdPrefix}-link-form`}
                    className="space-y-2 p-1.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <IconActionButton
                        icon="arrow-left"
                        size="sm"
                        label="返回附件菜单"
                        tooltip={false}
                        onClick={() => {
                          setLinkViewOpen(false);
                          setLinkError(null);
                        }}
                      />
                      <span className="flex-1 text-[12px] font-semibold text-[var(--foreground)]">
                        添加参考链接
                      </span>
                      <IconActionButton
                        icon="close"
                        size="sm"
                        label="关闭添加链接弹窗"
                        tooltip={false}
                        onClick={closeAttachMenu}
                      />
                    </div>
                    <div className="space-y-1.5">
                      <input
                        ref={urlInputRef}
                        type="url"
                        data-testid="dispatch-link-url-input"
                        aria-label="链接地址"
                        value={urlInput}
                        onChange={(e) => {
                          setUrlInput(e.target.value);
                          if (linkError) setLinkError(null);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            e.stopPropagation();
                            handleSubmitLink();
                          }
                        }}
                        placeholder="https://example.com/spec"
                        className="gs-ring-hairline h-8 w-full rounded-[8px] bg-[var(--muted-fill,var(--gs-surface-subtle))] px-2.5 text-[12px] text-[var(--foreground)] outline-none placeholder:text-[var(--muted-foreground)]"
                      />
                      <input
                        type="text"
                        data-testid="dispatch-link-title-input"
                        aria-label="链接标题（可选）"
                        value={titleInput}
                        onChange={(e) => setTitleInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            e.stopPropagation();
                            handleSubmitLink();
                          }
                        }}
                        placeholder="链接说明（可选）"
                        className="gs-ring-hairline h-8 w-full rounded-[8px] bg-[var(--muted-fill,var(--gs-surface-subtle))] px-2.5 text-[12px] text-[var(--foreground)] outline-none placeholder:text-[var(--muted-foreground)]"
                      />
                    </div>
                    {linkError ? (
                      <div role="alert" className="text-[11px] text-[var(--destructive)]">
                        {linkError}
                      </div>
                    ) : null}
                    <div className="flex justify-end gap-1.5">
                      <button
                        type="button"
                        data-testid="dispatch-link-submit-btn"
                        onClick={handleSubmitLink}
                        className="gs-btn-primary inline-flex h-7 items-center rounded-[7px] px-3 text-[12px] font-medium"
                      >
                        添加
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-0.5">
                    <button
                      type="button"
                      role="menuitem"
                      data-testid={attachments.imageItemTestId ?? `${testIdPrefix}-attach-image-item`}
                      disabled={imageCount >= maxImages}
                      onClick={() => {
                        closeAttachMenu();
                        attachments.onPickFiles();
                      }}
                      className="gs-composer-menu-item flex w-full items-center gap-2 rounded-[8px] px-2.5 py-1.5 text-left text-[12px] font-medium disabled:opacity-45"
                    >
                      <StudioIcon name="image" size="sm" strokeWidth={1.6} />
                      <span className="truncate">{fileLabel}</span>
                    </button>
                    {allowLinks ? (
                      <button
                        type="button"
                        role="menuitem"
                        data-testid={attachments.linkItemTestId ?? `${testIdPrefix}-attach-link-item`}
                        disabled={linkCount >= maxLinks}
                        onClick={() => {
                          setLinkError(null);
                          setLinkViewOpen(true);
                        }}
                        className="gs-composer-menu-item flex w-full items-center gap-2 rounded-[8px] px-2.5 py-1.5 text-left text-[12px] font-medium disabled:opacity-45"
                      >
                        <StudioIcon name="link" size="sm" strokeWidth={1.6} />
                        <span className="truncate">添加链接</span>
                      </button>
                    ) : null}
                  </div>
                )}
              </ComposerPopoverAnchor>
            </>
          ) : null}

          {slots?.mention ? (
            <IconActionButton
              ref={slots.mention.buttonRef}
              icon="at-sign"
              size="md"
              label={slots.mention.label}
              tooltip={slots.mention.label}
              tooltipPlacement="top"
              active={Boolean(slots.mention.active)}
              disabled={action.disabled}
              dotTone={slots.mention.hasSelection ? "brand" : null}
              testId={slots.mention.triggerTestId ?? `${testIdPrefix}-mention-trigger-btn`}
              aria-expanded={slots.mention.active}
              onClick={slots.mention.onTrigger}
            />
          ) : null}

          {slots?.commands ? (
            <IconActionButton
              ref={slots.commands.buttonRef}
              icon="sparkles"
              size="md"
              label={slots.commands.label}
              tooltip={slots.commands.label}
              tooltipPlacement="top"
              active={Boolean(slots.commands.open)}
              disabled={action.disabled}
              testId={slots.commands.triggerTestId ?? `${testIdPrefix}-slash-trigger-btn`}
              aria-expanded={slots.commands.open}
              onClick={slots.commands.onToggle}
            />
          ) : null}

          {slots?.modeControl ? (
            <div className="inline-flex shrink-0 items-center">{slots.modeControl}</div>
          ) : null}

          {slots?.modelSelector ? (
            <div className="inline-flex min-w-0 shrink items-center">
              <ComposerModelSelector
                {...slots.modelSelector}
                compact={slots.modelSelector.compact ?? !isCanvas}
              />
            </div>
          ) : null}

          {slots?.statusHint ? (
            <div className="flex min-w-0 flex-1 items-center overflow-hidden whitespace-nowrap text-[11px] leading-[15px] text-[var(--muted-foreground,var(--gs-text-muted))]">
              {slots.statusHint}
            </div>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {showDualStopAndSend && onStop ? (
            <IconActionButton
              icon="stop"
              size="md"
              tone="danger"
              label="停止生成"
              tooltip="停止生成"
              tooltipPlacement="top"
              testId={stopButtonTestId ?? `${testIdPrefix}-stop-btn`}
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
              disabled={Boolean(action.disabled || action.sending || !action.canSubmit)}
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

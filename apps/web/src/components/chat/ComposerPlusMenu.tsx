import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import {
  COMPOSER_MAX_LINK_ATTACHMENTS,
  normalizeComposerLinkInput,
  type PendingLinkAttachment,
} from "../../lib/composer-controls";
import { StudioIcon, type StudioIconName } from "../icons";
import { IconActionButton } from "../ui/IconActionButton";
import { Sheet, useIsCompactViewport } from "../ui/Sheet";
import { ComposerPopoverAnchor } from "./ComposerPopoverAnchor";

export interface ComposerMultiSelectOption {
  id: string;
  label: string;
  meta?: string;
  testId?: string;
  disabled?: boolean;
}

export interface ComposerMultiSelectSpec {
  title: string;
  emptyLabel?: string;
  searchable?: boolean;
  searchPlaceholder?: string;
  selectedIds: ReadonlyArray<string>;
  options: ReadonlyArray<ComposerMultiSelectOption>;
  onToggle: (id: string) => void;
  onClear?: () => void;
  subviewTestId?: string;
}

export interface ComposerModeToggleSpec {
  kind: "toggle";
  label: string;
  description?: string;
  shortcutHint?: string;
  icon: StudioIconName;
  active: boolean;
  activeChipLabel: string;
  resetLabel?: string;
  tone?: "info" | "brand" | "warning";
  onChange: (next: boolean) => void;
  menuItemTestId?: string;
  chipTestId?: string;
  disabled?: boolean;
}

export interface ComposerModeRadioOption {
  value: string;
  label: string;
  shortLabel: string;
  description?: string;
  icon?: StudioIconName;
  testId?: string;
}

export interface ComposerModeRadioSubmenuSpec {
  kind: "radio_submenu";
  label: string;
  icon: StudioIconName;
  value: string;
  defaultValue: string;
  options: ReadonlyArray<ComposerModeRadioOption>;
  onChange: (next: string) => void;
  submenuTriggerTestId?: string;
  chipTestId?: string;
  disabled?: boolean;
}

export type ComposerModeOptionSpec =
  | ComposerModeToggleSpec
  | ComposerModeRadioSubmenuSpec;

export interface ComposerPlusAttachmentsSpec {
  enabled: boolean;
  accept?: "image" | "image+file";
  allowLinks?: boolean;
  imageCount: number;
  maxImages: number;
  linkCount?: number;
  maxLinks?: number;
  onPickFiles: () => void;
  onAddLink?: (link: PendingLinkAttachment) => void;
  imageItemTestId?: string;
  linkItemTestId?: string;
  linkFormTestId?: string;
  fileAcceptLabel?: string;
}

export interface ComposerPlusMentionSpec {
  label: string;
  shortcutHint?: string;
  hasSelection?: boolean;
  selectedCount?: number;
  onTrigger: () => void;
  multiSelect?: ComposerMultiSelectSpec;
  menuItemTestId?: string;
}

export interface ComposerPlusCommandsSpec {
  label: string;
  hasSelection?: boolean;
  selectedCount?: number;
  onToggle: () => void;
  multiSelect?: ComposerMultiSelectSpec;
  menuItemTestId?: string;
}

export interface ComposerPlusMenuProps {
  testIdPrefix: string;
  disabled?: boolean;
  sending?: boolean;
  triggerTestId?: string;
  menuTestId?: string;
  attachments?: ComposerPlusAttachmentsSpec;
  mention?: ComposerPlusMentionSpec;
  commands?: ComposerPlusCommandsSpec;
  modeOption?: ComposerModeOptionSpec;
}

type PlusSubview =
  | "root"
  | "link"
  | "mention_multi"
  | "commands_multi"
  | "mode_radio";

export function isModeOptionNonDefault(
  modeOption?: ComposerModeOptionSpec,
): boolean {
  if (!modeOption) return false;
  return modeOption.kind === "toggle"
    ? modeOption.active
    : modeOption.value !== modeOption.defaultValue;
}

/**
 * 全站唯一 `[+]` 统一聊天动作菜单（4 个上下文自适应分组，Portal 渲染，零毛玻璃）：
 * 1) 附件与链接  2) @ 提及成员 / 目标项目  3) / 能力指令 / 挂载能力包  4) 发送模式与消息类型
 */
export function ComposerPlusMenu({
  testIdPrefix,
  disabled = false,
  sending = false,
  triggerTestId,
  menuTestId,
  attachments,
  mention,
  commands,
  modeOption,
}: ComposerPlusMenuProps) {
  const isCompact = useIsCompactViewport();
  const [open, setOpen] = useState(false);
  const [subview, setSubview] = useState<PlusSubview>("root");
  const [urlInput, setUrlInput] = useState("");
  const [titleInput, setTitleInput] = useState("");
  const [linkError, setLinkError] = useState<string | null>(null);
  const [multiSearch, setMultiSearch] = useState("");

  const plusBtnRef = useRef<HTMLButtonElement | null>(null);
  const menuBodyRef = useRef<HTMLDivElement | null>(null);
  const urlInputRef = useRef<HTMLInputElement | null>(null);
  const openRef = useRef(open);
  const subviewRef = useRef(subview);
  openRef.current = open;
  subviewRef.current = subview;

  // 在 ComposerPopoverAnchor 的捕获监听之前注册，确保子视图按 Esc 优先返回根菜单
  useEffect(() => {
    const handleSubViewEscape = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (!openRef.current || subviewRef.current === "root") return;
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      setSubview("root");
      setLinkError(null);
      setMultiSearch("");
    };
    window.addEventListener("keydown", handleSubViewEscape, true);
    return () => {
      window.removeEventListener("keydown", handleSubViewEscape, true);
    };
  }, []);

  useEffect(() => {
    if (open && subview === "link") {
      urlInputRef.current?.focus();
    }
  }, [open, subview]);

  const closeMenu = (restoreFocus = false) => {
    setOpen(false);
    setSubview("root");
    setLinkError(null);
    setMultiSearch("");
    if (restoreFocus) {
      queueMicrotask(() => plusBtnRef.current?.focus());
    }
  };

  const hasAttachmentsGroup = Boolean(attachments?.enabled);
  const imageCount = attachments?.imageCount ?? 0;
  const maxImages = attachments?.maxImages ?? 4;
  const linkCount = attachments?.linkCount ?? 0;
  const maxLinks = attachments?.maxLinks ?? COMPOSER_MAX_LINK_ATTACHMENTS;
  const allowLinks =
    Boolean(attachments?.enabled) &&
    attachments?.allowLinks !== false &&
    Boolean(attachments?.onAddLink);
  const fileLabel =
    attachments?.fileAcceptLabel ??
    (attachments?.accept === "image+file" ? "上传图片 / 文件" : "上传图片");

  const hasMentionGroup = Boolean(mention);
  const hasCommandsGroup = Boolean(commands);
  const hasModeGroup = Boolean(modeOption);

  const hasActiveState =
    imageCount + linkCount > 0 ||
    Boolean(mention?.hasSelection) ||
    Boolean(commands?.hasSelection) ||
    isModeOptionNonDefault(modeOption);

  const activeMultiSpec =
    subview === "mention_multi"
      ? mention?.multiSelect
      : subview === "commands_multi"
        ? commands?.multiSelect
        : undefined;

  const filteredMultiOptions = useMemo(() => {
    if (!activeMultiSpec) return [];
    const needle = multiSearch.trim().toLowerCase();
    if (!needle) return activeMultiSpec.options;
    return activeMultiSpec.options.filter(
      (opt) =>
        opt.label.toLowerCase().includes(needle) ||
        (opt.meta?.toLowerCase().includes(needle) ?? false),
    );
  }, [activeMultiSpec, multiSearch]);

  if (
    !hasAttachmentsGroup &&
    !hasMentionGroup &&
    !hasCommandsGroup &&
    !hasModeGroup
  ) {
    return null;
  }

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
    closeMenu(true);
  };

  const handleMenuKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement | null;
    if (target?.tagName === "INPUT") {
      return;
    }
    if (event.key === "ArrowLeft" && subview !== "root") {
      event.preventDefault();
      setSubview("root");
      setLinkError(null);
      setMultiSearch("");
      return;
    }
    const body = menuBodyRef.current;
    if (!body) return;
    const items = Array.from(
      body.querySelectorAll<HTMLButtonElement>(
        'button[role^="menuitem"]:not(:disabled)',
      ),
    );
    if (items.length === 0) return;
    const idx = items.indexOf(document.activeElement as HTMLButtonElement);
    if (event.key === "ArrowDown") {
      event.preventDefault();
      items[idx < 0 ? 0 : (idx + 1) % items.length]?.focus();
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      items[idx < 0 ? items.length - 1 : (idx - 1 + items.length) % items.length]?.focus();
    } else if (event.key === "Home") {
      event.preventDefault();
      items[0]?.focus();
    } else if (event.key === "End") {
      event.preventDefault();
      items[items.length - 1]?.focus();
    }
  };

  const currentRadioOption =
    modeOption?.kind === "radio_submenu"
      ? (modeOption.options.find((opt) => opt.value === modeOption.value) ??
        modeOption.options[0] ??
        null)
      : null;

  const menuItemSizeClass = isCompact
    ? "min-h-[44px] py-2.5 text-[14px]"
    : "py-1.5 text-[12px]";

  const groups: Array<{ id: string; node: React.ReactNode }> = [];

  if (hasAttachmentsGroup && attachments) {
    groups.push({
      id: "attachments",
      node: (
        <div className="space-y-0.5">
          <button
            type="button"
            role="menuitem"
            data-testid={
              attachments.imageItemTestId ??
              `${testIdPrefix}-attach-image-item`
            }
            disabled={imageCount >= maxImages}
            onClick={() => {
              closeMenu(false);
              attachments.onPickFiles();
            }}
            className={`gs-composer-menu-item flex w-full items-center justify-between gap-2 rounded-[8px] border-0 px-2.5 text-left font-medium disabled:opacity-45 ${menuItemSizeClass}`}
          >
            <span className="flex min-w-0 items-center gap-2">
              <StudioIcon name="image" size="sm" strokeWidth={1.6} />
              <span className="truncate">{fileLabel}</span>
            </span>
            <span className="shrink-0 font-mono text-[11px] tabular-nums text-[var(--muted-foreground)]">
              {imageCount}/{maxImages}
            </span>
          </button>
          {allowLinks ? (
            <button
              type="button"
              role="menuitem"
              data-testid={
                attachments.linkItemTestId ??
                `${testIdPrefix}-attach-link-item`
              }
              disabled={linkCount >= maxLinks}
              onClick={() => {
                setLinkError(null);
                setSubview("link");
              }}
              className={`gs-composer-menu-item flex w-full items-center justify-between gap-2 rounded-[8px] border-0 px-2.5 text-left font-medium disabled:opacity-45 ${menuItemSizeClass}`}
            >
              <span className="flex min-w-0 items-center gap-2">
                <StudioIcon name="link" size="sm" strokeWidth={1.6} />
                <span className="truncate">添加参考链接</span>
              </span>
              <span className="shrink-0 font-mono text-[11px] tabular-nums text-[var(--muted-foreground)]">
                {linkCount}/{maxLinks}
              </span>
            </button>
          ) : null}
        </div>
      ),
    });
  }

  if (hasMentionGroup && mention) {
    const selectedCount =
      mention.selectedCount ?? mention.multiSelect?.selectedIds.length ?? 0;
    groups.push({
      id: "mention",
      node: (
        <div className="space-y-0.5">
          <button
            type="button"
            role="menuitem"
            aria-haspopup={mention.multiSelect ? "dialog" : undefined}
            data-testid={
              mention.menuItemTestId ?? `${testIdPrefix}-mention-menu-item`
            }
            onClick={() => {
              if (mention.multiSelect) {
                setMultiSearch("");
                setSubview("mention_multi");
              } else {
                closeMenu(false);
                mention.onTrigger();
              }
            }}
            className={`gs-composer-menu-item flex w-full items-center justify-between gap-2 rounded-[8px] border-0 px-2.5 text-left font-medium ${menuItemSizeClass}`}
          >
            <span className="flex min-w-0 items-center gap-2">
              <StudioIcon name="at-sign" size="sm" strokeWidth={1.6} />
              <span className="truncate">{mention.label}</span>
            </span>
            {mention.multiSelect ? (
              <span className="flex shrink-0 items-center gap-1 text-[11px] text-[var(--muted-foreground)]">
                {selectedCount > 0 ? (
                  <span className="font-mono tabular-nums">{selectedCount}</span>
                ) : null}
                <StudioIcon name="chevron-right" size="xs" />
              </span>
            ) : mention.shortcutHint ? (
              <span className="shrink-0 font-mono text-[11px] text-[var(--muted-foreground)]">
                {mention.shortcutHint}
              </span>
            ) : null}
          </button>
        </div>
      ),
    });
  }

  if (hasCommandsGroup && commands) {
    const selectedCount =
      commands.selectedCount ?? commands.multiSelect?.selectedIds.length ?? 0;
    groups.push({
      id: "commands",
      node: (
        <div className="space-y-0.5">
          <button
            type="button"
            role="menuitem"
            aria-haspopup={commands.multiSelect ? "dialog" : undefined}
            data-testid={
              commands.menuItemTestId ?? `${testIdPrefix}-slash-menu-item`
            }
            onClick={() => {
              if (commands.multiSelect) {
                setMultiSearch("");
                setSubview("commands_multi");
              } else {
                closeMenu(false);
                commands.onToggle();
              }
            }}
            className={`gs-composer-menu-item flex w-full items-center justify-between gap-2 rounded-[8px] border-0 px-2.5 text-left font-medium ${menuItemSizeClass}`}
          >
            <span className="flex min-w-0 items-center gap-2">
              <StudioIcon name="sparkles" size="sm" strokeWidth={1.6} />
              <span className="truncate">{commands.label}</span>
            </span>
            {commands.multiSelect ? (
              <span className="flex shrink-0 items-center gap-1 text-[11px] text-[var(--muted-foreground)]">
                {selectedCount > 0 ? (
                  <span className="font-mono tabular-nums">{selectedCount}</span>
                ) : null}
                <StudioIcon name="chevron-right" size="xs" />
              </span>
            ) : null}
          </button>
        </div>
      ),
    });
  }

  if (hasModeGroup && modeOption) {
    groups.push({
      id: "mode",
      node:
        modeOption.kind === "toggle" ? (
          <div className="space-y-0.5">
            <button
              type="button"
              role="menuitemcheckbox"
              aria-checked={modeOption.active}
              disabled={modeOption.disabled}
              data-testid={
                modeOption.menuItemTestId ?? `${testIdPrefix}-mode-menu-item`
              }
              onClick={() => {
                if (modeOption.disabled) return;
                modeOption.onChange(!modeOption.active);
                closeMenu(true);
              }}
              className={`gs-composer-menu-item flex w-full items-center justify-between gap-2 rounded-[8px] border-0 px-2.5 text-left disabled:opacity-45 ${menuItemSizeClass}`}
            >
              <span className="flex min-w-0 items-start gap-2">
                <StudioIcon
                  name={modeOption.icon}
                  size="sm"
                  strokeWidth={1.6}
                  className="mt-[1px] shrink-0"
                />
                <span className="min-w-0">
                  <span className="block truncate font-medium leading-[18px]">
                    {modeOption.label}
                  </span>
                  {modeOption.description ? (
                    <span className="block truncate text-[11px] leading-[15px] text-[var(--muted-foreground)]">
                      {modeOption.description}
                    </span>
                  ) : null}
                </span>
              </span>
              <span className="flex shrink-0 items-center gap-1.5">
                {modeOption.shortcutHint ? (
                  <span className="font-mono text-[11px] text-[var(--muted-foreground)]">
                    {modeOption.shortcutHint}
                  </span>
                ) : null}
                {modeOption.active ? (
                  <StudioIcon
                    name="check"
                    size="xs"
                    className="text-[var(--brand,var(--gs-accent))]"
                  />
                ) : null}
              </span>
            </button>
          </div>
        ) : (
          <div className="space-y-0.5">
            <button
              type="button"
              role="menuitem"
              aria-haspopup="menu"
              disabled={modeOption.disabled}
              data-testid={
                modeOption.submenuTriggerTestId ??
                `${testIdPrefix}-mode-submenu-trigger`
              }
              onClick={() => {
                if (modeOption.disabled) return;
                setSubview("mode_radio");
              }}
              className={`gs-composer-menu-item flex w-full items-center justify-between gap-2 rounded-[8px] border-0 px-2.5 text-left font-medium disabled:opacity-45 ${menuItemSizeClass}`}
            >
              <span className="flex min-w-0 items-center gap-2">
                <StudioIcon name={modeOption.icon} size="sm" strokeWidth={1.6} />
                <span className="truncate">{modeOption.label}</span>
              </span>
              <span className="flex shrink-0 items-center gap-1 text-[11px] text-[var(--muted-foreground)]">
                <span>{currentRadioOption?.shortLabel ?? ""}</span>
                <StudioIcon name="chevron-right" size="xs" />
              </span>
            </button>
          </div>
        ),
    });
  }

  const menuTitle =
    subview === "link"
      ? "添加参考链接"
      : subview === "mode_radio"
        ? modeOption?.label ?? "选择模式"
        : activeMultiSpec?.title ?? "添加内容或切换模式";

  const menuBodyNode = (
    <div ref={menuBodyRef} onKeyDown={handleMenuKeyDown}>
      {subview === "link" ? (
        <div
          data-testid={
            attachments?.linkFormTestId ?? `${testIdPrefix}-link-form`
          }
          className="space-y-2 p-1.5"
        >
          <div className="flex items-center justify-between gap-2">
            <IconActionButton
              icon="arrow-left"
              size="sm"
              label="返回菜单"
              tooltip={false}
              className={isCompact ? "!h-[44px] !w-[44px]" : ""}
              onClick={() => {
                setSubview("root");
                setLinkError(null);
              }}
            />
            <span className="flex-1 text-[12px] font-semibold text-[var(--foreground)]">
              添加参考链接
            </span>
            {!isCompact ? (
              <IconActionButton
                icon="close"
                size="sm"
                label="关闭添加链接弹窗"
                tooltip={false}
                onClick={() => closeMenu(true)}
              />
            ) : null}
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
              className={`gs-ring-hairline w-full rounded-[8px] border-0 bg-[var(--muted-fill,var(--gs-surface-subtle))] px-2.5 text-[var(--foreground)] outline-none placeholder:text-[var(--muted-foreground)] ${isCompact ? "h-11 text-[16px]" : "h-8 text-[12px]"}`}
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
              className={`gs-ring-hairline w-full rounded-[8px] border-0 bg-[var(--muted-fill,var(--gs-surface-subtle))] px-2.5 text-[var(--foreground)] outline-none placeholder:text-[var(--muted-foreground)] ${isCompact ? "h-11 text-[16px]" : "h-8 text-[12px]"}`}
            />
          </div>
          {linkError ? (
            <div
              role="alert"
              className="text-[11px] text-[var(--destructive)]"
            >
              {linkError}
            </div>
          ) : null}
          <div className="flex justify-end gap-1.5">
            <button
              type="button"
              data-testid="dispatch-link-submit-btn"
              onClick={handleSubmitLink}
              className={`gs-btn-primary inline-flex items-center rounded-[7px] px-3 font-medium ${isCompact ? "h-11 text-[14px]" : "h-7 text-[12px]"}`}
            >
              添加
            </button>
          </div>
        </div>
      ) : activeMultiSpec ? (
        <div
          data-testid={
            activeMultiSpec.subviewTestId ?? `${testIdPrefix}-multi-popover`
          }
          className="space-y-1.5 p-1"
        >
          <div className="flex items-center justify-between gap-2 px-1">
            <div className="flex min-w-0 items-center gap-1.5">
              <IconActionButton
                icon="arrow-left"
                size="sm"
                label="返回菜单"
                tooltip={false}
                className={isCompact ? "!h-[44px] !w-[44px]" : ""}
                onClick={() => {
                  setSubview("root");
                  setMultiSearch("");
                }}
              />
              <span className="truncate text-[12px] font-semibold text-[var(--foreground)]">
                {activeMultiSpec.title}
              </span>
            </div>
            {activeMultiSpec.onClear &&
            activeMultiSpec.selectedIds.length > 0 ? (
              <button
                type="button"
                onClick={activeMultiSpec.onClear}
                className="shrink-0 border-0 bg-transparent px-1 text-[11px] text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
              >
                清空
              </button>
            ) : null}
          </div>

          {activeMultiSpec.searchable &&
          activeMultiSpec.options.length >= 6 ? (
            <div className="px-1">
              <input
                type="text"
                value={multiSearch}
                onChange={(e) => setMultiSearch(e.target.value)}
                placeholder={activeMultiSpec.searchPlaceholder ?? "搜索…"}
                aria-label="搜索选项"
                className={`gs-ring-hairline w-full rounded-[6px] border-0 bg-[var(--muted-fill,var(--gs-surface-subtle))] px-2.5 text-[var(--foreground)] outline-none placeholder:text-[var(--muted-foreground)] ${isCompact ? "h-11 text-[16px]" : "h-7 text-[12px]"}`}
              />
            </div>
          ) : null}

          <div className="max-h-[220px] space-y-0.5 overflow-y-auto gs-scroll-pane">
            {filteredMultiOptions.length === 0 ? (
              <div className="px-2 py-3 text-center text-[12px] text-[var(--muted-foreground)]">
                {activeMultiSpec.emptyLabel ?? "暂无可选项"}
              </div>
            ) : (
              filteredMultiOptions.map((opt) => {
                const checked = activeMultiSpec.selectedIds.includes(opt.id);
                return (
                  <button
                    key={opt.id}
                    type="button"
                    disabled={opt.disabled}
                    data-testid={opt.testId}
                    onClick={() => activeMultiSpec.onToggle(opt.id)}
                    className={`flex w-full items-center justify-between gap-2 rounded-[8px] border-0 px-2.5 text-left transition disabled:opacity-45 ${menuItemSizeClass} ${
                      checked
                        ? "bg-[var(--brand-soft,var(--gs-accent-soft))] text-[var(--foreground)]"
                        : "bg-transparent text-[var(--muted-foreground)] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]"
                    }`}
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <input
                        type="checkbox"
                        readOnly
                        tabIndex={-1}
                        checked={checked}
                        className="gs-checkbox pointer-events-none"
                      />
                      <span className="truncate font-medium">
                        {opt.label}
                      </span>
                    </span>
                    {opt.meta ? (
                      <span className="shrink-0 text-[11px] uppercase text-[var(--muted-foreground)]">
                        {opt.meta}
                      </span>
                    ) : null}
                  </button>
                );
              })
            )}
          </div>
        </div>
      ) : subview === "mode_radio" &&
        modeOption?.kind === "radio_submenu" ? (
        <div
          data-testid={`${testIdPrefix}-mode-submenu`}
          className="space-y-1 p-1"
        >
          <div className="flex items-center gap-1.5 px-1 pb-0.5">
            <IconActionButton
              icon="arrow-left"
              size="sm"
              label="返回菜单"
              tooltip={false}
              className={isCompact ? "!h-[44px] !w-[44px]" : ""}
              onClick={() => setSubview("root")}
            />
            <span className="truncate text-[12px] font-semibold text-[var(--foreground)]">
              {modeOption.label}
            </span>
          </div>
          <div className="space-y-0.5">
            {modeOption.options.map((opt) => {
              const checked = modeOption.value === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  role="menuitemradio"
                  aria-checked={checked}
                  data-testid={opt.testId}
                  onClick={() => {
                    modeOption.onChange(opt.value);
                    closeMenu(true);
                  }}
                  className={`flex w-full items-center gap-2.5 rounded-[8px] border-0 px-2.5 py-2 text-left transition-colors ${isCompact ? "min-h-[44px]" : ""} ${
                    checked
                      ? "bg-[var(--surface-selected,var(--gs-surface-hover))] text-[var(--foreground,var(--gs-text-strong))]"
                      : "bg-transparent text-[var(--foreground,var(--gs-text))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
                  }`}
                >
                  {opt.icon ? (
                    <StudioIcon
                      name={opt.icon}
                      size="sm"
                      className="shrink-0 text-[var(--muted-foreground)]"
                    />
                  ) : null}
                  <span className="min-w-0 flex-1">
                    <span className={`block truncate font-medium leading-[18px] ${isCompact ? "text-[14px]" : "text-[12px]"}`}>
                      {opt.label}
                    </span>
                    {opt.description ? (
                      <span className="block truncate text-[11px] leading-[15px] text-[var(--muted-foreground)]">
                        {opt.description}
                      </span>
                    ) : null}
                  </span>
                  {checked ? (
                    <StudioIcon
                      name="check"
                      size="xs"
                      className="shrink-0 text-[var(--foreground)]"
                    />
                  ) : null}
                </button>
              );
            })}
          </div>
        </div>
      ) : (
        <div className="space-y-1">
          {groups.map((group, idx) => (
            <div key={group.id}>
              {idx > 0 ? (
                <div
                  aria-hidden="true"
                  className="my-1 border-t border-[var(--border,var(--gs-border))]"
                />
              ) : null}
              {group.node}
            </div>
          ))}
        </div>
      )}
    </div>
  );

  return (
    <>
      <IconActionButton
        ref={plusBtnRef}
        icon="plus"
        size="md"
        label="添加内容或切换模式"
        tooltip="添加内容或切换模式"
        tooltipPlacement="top"
        active={open}
        disabled={disabled || sending}
        dotTone={hasActiveState && !open ? "brand" : null}
        testId={triggerTestId ?? `${testIdPrefix}-plus-trigger-btn`}
        data-unified-plus-trigger="true"
        data-open={open ? "true" : "false"}
        aria-expanded={open}
        aria-haspopup="menu"
        className="gs-composer-plus-trigger"
        onClick={() => {
          if (open) {
            closeMenu(false);
          } else {
            setSubview("root");
            setLinkError(null);
            setMultiSearch("");
            setOpen(true);
          }
        }}
      />

      {isCompact ? (
        <Sheet
          open={open}
          onClose={() => closeMenu(false)}
          variant="bottom"
          showHandle
          title={menuTitle}
          testId={menuTestId ?? `${testIdPrefix}-plus-menu`}
          bodyClassName="px-2 pb-[max(12px,env(safe-area-inset-bottom,0px))] pt-1"
        >
          {menuBodyNode}
        </Sheet>
      ) : (
        <ComposerPopoverAnchor
          open={open}
          anchorRef={plusBtnRef}
          onClose={() => closeMenu(false)}
          width={312}
          maxHeight={340}
          align="start"
          role={subview === "root" || subview === "mode_radio" ? "menu" : "dialog"}
          ariaLabel={menuTitle}
          testId={menuTestId ?? `${testIdPrefix}-plus-menu`}
          className="!border-0 gs-ring-hairline-menu bg-[var(--surface-raised,var(--gs-surface-elevated))]"
        >
          {menuBodyNode}
        </ComposerPopoverAnchor>
      )}
    </>
  );
}

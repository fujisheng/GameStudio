import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
} from "react";
import { createPortal } from "react-dom";
import { StudioIcon } from "../icons";
import {
  COMPOSER_MAX_LINK_ATTACHMENTS,
  normalizeComposerLinkInput,
  type PendingLinkAttachment,
} from "../../lib/composer-controls";

export interface ComposerAttachMenuProps {
  disabled?: boolean;
  imageCount: number;
  maxImages: number;
  linkCount: number;
  maxLinks?: number;
  onPickImages: () => void;
  onAddLink: (link: PendingLinkAttachment) => void;
  onOpenSlashCommands?: () => void;
  slashOpen?: boolean;
  /** 停靠抽屉等 overflow-hidden 容器中启用 Portal 渲染，避免浮层被裁切 */
  portal?: boolean;
  triggerTestId?: string;
  menuTestId?: string;
  imageItemTestId?: string;
  linkItemTestId?: string;
  slashItemTestId?: string;
  linkFormTestId?: string;
}

/**
 * Codex 风格极简加号聚合附件菜单：收口上传图片、添加参考链接与能力指令入口。
 */
export function ComposerAttachMenu({
  disabled = false,
  imageCount,
  maxImages,
  linkCount,
  maxLinks = COMPOSER_MAX_LINK_ATTACHMENTS,
  onPickImages,
  onAddLink,
  onOpenSlashCommands,
  slashOpen = false,
  portal = false,
  triggerTestId = "dispatch-attach-trigger-btn",
  menuTestId = "dispatch-attach-menu",
  imageItemTestId = "dispatch-attach-image-item",
  linkItemTestId = "dispatch-attach-link-item",
  slashItemTestId = "cui-slash-trigger-btn",
  linkFormTestId = "dispatch-link-form",
}: ComposerAttachMenuProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [linkViewOpen, setLinkViewOpen] = useState(false);
  const [urlInput, setUrlInput] = useState("");
  const [titleInput, setTitleInput] = useState("");
  const [linkError, setLinkError] = useState<string | null>(null);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const urlInputRef = useRef<HTMLInputElement | null>(null);
  const [portalStyle, setPortalStyle] = useState<CSSProperties>({});

  const syncPortalPosition = useCallback(() => {
    if (!portal || !triggerRef.current || typeof window === "undefined") {
      return;
    }
    const rect = triggerRef.current.getBoundingClientRect();
    const shellEl = triggerRef.current.closest<HTMLElement>(
      '[data-chat-composer-shell="true"]',
    );
    const shellRect = shellEl?.getBoundingClientRect() ?? null;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const desiredWidth = linkViewOpen
      ? Math.min(288, Math.max(200, vw - 24))
      : Math.min(228, Math.max(192, vw - 24));
    const left = Math.max(8, Math.min(rect.left, vw - desiredWidth - 8));
    // 优先锚定整张输入卡片顶边上方，避免弹出菜单遮挡输入框占位文字
    const topAnchor = shellRect ? shellRect.top : rect.top;
    const spaceAbove = topAnchor - 12;
    const spaceBelow = vh - rect.bottom - 12;
    if (spaceAbove >= 180 || spaceAbove >= spaceBelow) {
      setPortalStyle({
        position: "fixed",
        left,
        bottom: Math.max(8, vh - topAnchor + 8),
        width: desiredWidth,
        zIndex: 90,
        transformOrigin: "bottom left",
      });
    } else {
      setPortalStyle({
        position: "fixed",
        left,
        top: Math.max(8, rect.bottom + 8),
        width: desiredWidth,
        zIndex: 90,
        transformOrigin: "top left",
      });
    }
  }, [portal, linkViewOpen]);

  const closeMenu = useCallback(() => {
    setMenuOpen(false);
    setLinkViewOpen(false);
    setLinkError(null);
  }, []);

  useLayoutEffect(() => {
    if (menuOpen && portal) {
      syncPortalPosition();
    }
  }, [menuOpen, portal, linkViewOpen, syncPortalPosition]);

  useEffect(() => {
    if (!menuOpen) return;

    const handleMouseDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (
        containerRef.current &&
        !containerRef.current.contains(target) &&
        !popoverRef.current?.contains(target)
      ) {
        closeMenu();
      }
    };

    const handleKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        closeMenu();
      }
    };

    const handleReposition = () => {
      if (portal) syncPortalPosition();
    };

    document.addEventListener("mousedown", handleMouseDown);
    window.addEventListener("keydown", handleKeyDown, true);
    if (portal) {
      window.addEventListener("resize", handleReposition);
      window.addEventListener("scroll", handleReposition, true);
    }
    return () => {
      document.removeEventListener("mousedown", handleMouseDown);
      window.removeEventListener("keydown", handleKeyDown, true);
      if (portal) {
        window.removeEventListener("resize", handleReposition);
        window.removeEventListener("scroll", handleReposition, true);
      }
    };
  }, [menuOpen, closeMenu, portal, syncPortalPosition]);

  useEffect(() => {
    if (menuOpen && linkViewOpen) {
      urlInputRef.current?.focus();
    }
  }, [menuOpen, linkViewOpen]);

  const handleSubmitLink = () => {
    if (linkCount >= maxLinks) {
      setLinkError(`单条消息最多添加 ${maxLinks} 个链接`);
      return;
    }
    const result = normalizeComposerLinkInput(urlInput, titleInput);
    if (!result.ok) {
      setLinkError(result.message);
      return;
    }
    onAddLink(result.link);
    setUrlInput("");
    setTitleInput("");
    setLinkError(null);
    closeMenu();
  };

  const handleLinkInputKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter") {
      event.preventDefault();
      event.stopPropagation();
      handleSubmitLink();
    }
  };

  const totalAttachments = imageCount + linkCount;
  const imageLimitReached = imageCount >= maxImages;
  const linkLimitReached = linkCount >= maxLinks;

  return (
    <div ref={containerRef} className="relative inline-flex items-center">
      <button
        ref={triggerRef}
        type="button"
        data-testid={triggerTestId}
        aria-label="添加附件或指令"
        aria-expanded={menuOpen}
        aria-haspopup="menu"
        disabled={disabled}
        onClick={() => {
          if (menuOpen) {
            closeMenu();
          } else {
            setLinkViewOpen(false);
            setLinkError(null);
            setMenuOpen(true);
          }
        }}
        title="添加图片、链接或调用能力指令"
        className={`gs-icon-btn relative inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] transition-colors disabled:opacity-40 ${
          menuOpen || slashOpen
            ? "bg-[var(--surface-selected,var(--gs-surface-subtle))] text-[var(--foreground,var(--gs-text-strong))]"
            : "text-[var(--muted-foreground,var(--gs-text-secondary))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text))]"
        }`}
      >
        <span
          className="gs-composer-plus-glyph inline-flex items-center justify-center"
          data-open={menuOpen ? "true" : "false"}
        >
          <StudioIcon name="plus" size="md" />
        </span>
        {totalAttachments > 0 && !menuOpen && (
          <span
            aria-hidden="true"
            className="absolute -right-0.5 -top-0.5 min-w-[14px] rounded-full bg-[var(--gs-accent)] px-1 text-[11px] font-semibold leading-[14px] text-[var(--gs-accent-fg)] tabular-nums"
          >
            {totalAttachments}
          </span>
        )}
      </button>

      {menuOpen &&
        (() => {
          const popoverNode = (
            <div
              ref={popoverRef}
              data-testid={menuTestId}
              role={linkViewOpen ? "dialog" : "menu"}
              aria-label={linkViewOpen ? "添加参考链接" : "附件与指令菜单"}
              style={portal ? portalStyle : undefined}
              className={`gs-composer-popover rounded-[12px] border p-1.5 text-xs ${
                portal
                  ? ""
                  : `absolute bottom-[calc(100%+8px)] left-0 z-30 ${
                      linkViewOpen
                        ? "w-[288px] max-w-[calc(100vw-3rem)]"
                        : "w-[228px]"
                    }`
              }`}
            >
          {linkViewOpen ? (
            <div data-testid={linkFormTestId} className="space-y-2 p-1.5">
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  aria-label="返回附件菜单"
                  onClick={() => {
                    setLinkViewOpen(false);
                    setLinkError(null);
                  }}
                  className="gs-icon-btn inline-flex h-6 w-6 items-center justify-center rounded-lg text-[var(--gs-text-secondary)] hover:text-[var(--gs-text)]"
                >
                  <StudioIcon name="arrow-left" size="xs" />
                </button>
                <span className="flex-1 text-[12px] font-semibold text-[var(--gs-text-strong)]">
                  添加参考链接
                </span>
                <button
                  type="button"
                  aria-label="关闭添加链接弹窗"
                  onClick={closeMenu}
                  className="gs-icon-btn inline-flex h-6 w-6 items-center justify-center rounded-lg text-[var(--gs-text-muted)] hover:text-[var(--gs-text)]"
                >
                  <StudioIcon name="close" size="xs" />
                </button>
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
                  onKeyDown={handleLinkInputKeyDown}
                  placeholder="https://example.com/spec"
                  className="gs-input w-full rounded-lg border px-2.5 py-1.5 text-xs"
                />
                <input
                  type="text"
                  data-testid="dispatch-link-title-input"
                  aria-label="链接标题（可选）"
                  value={titleInput}
                  onChange={(e) => setTitleInput(e.target.value)}
                  onKeyDown={handleLinkInputKeyDown}
                  placeholder="备注标题（可选）"
                  className="gs-input w-full rounded-lg border px-2.5 py-1.5 text-xs"
                />
              </div>

              {linkError && (
                <div className="px-0.5 text-[11px] gs-status-text-danger">
                  {linkError}
                </div>
              )}

              <div className="flex items-center justify-end gap-1.5 pt-0.5">
                <button
                  type="button"
                  onClick={() => {
                    setLinkViewOpen(false);
                    setLinkError(null);
                  }}
                  className="gs-btn-ghost inline-flex h-[24px] items-center rounded-[6px] px-2.5 text-[11px] font-medium"
                >
                  取消
                </button>
                <button
                  type="button"
                  data-testid="dispatch-link-submit-btn"
                  onClick={handleSubmitLink}
                  className="gs-btn-primary inline-flex h-[24px] items-center rounded-[6px] px-2.5 text-[11px] font-semibold"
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
                data-testid={imageItemTestId}
                disabled={imageLimitReached}
                onClick={() => {
                  closeMenu();
                  onPickImages();
                }}
                className="gs-composer-menu-item flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left transition disabled:opacity-45 disabled:cursor-not-allowed"
              >
                <span className="flex min-w-0 items-center gap-2 text-[var(--gs-text)]">
                  <StudioIcon name="image" size="md" weight="light" className="shrink-0 text-[var(--gs-text-secondary)]" />
                  <span className="truncate font-medium">上传图片</span>
                </span>
                <span className="shrink-0 text-[11px] gs-text-muted tabular-nums">
                  {imageCount > 0 ? `${imageCount}/${maxImages}` : "参考图"}
                </span>
              </button>

              <button
                type="button"
                role="menuitem"
                data-testid={linkItemTestId}
                disabled={linkLimitReached}
                onClick={() => {
                  setLinkError(null);
                  setLinkViewOpen(true);
                }}
                className="gs-composer-menu-item flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left transition disabled:opacity-45 disabled:cursor-not-allowed"
              >
                <span className="flex min-w-0 items-center gap-2 text-[var(--gs-text)]">
                  <StudioIcon name="link" size="md" weight="light" className="shrink-0 text-[var(--gs-text-secondary)]" />
                  <span className="truncate font-medium">添加链接</span>
                </span>
                <span className="shrink-0 text-[11px] gs-text-muted tabular-nums">
                  {linkCount > 0 ? `${linkCount}/${maxLinks}` : "URL"}
                </span>
              </button>

              {onOpenSlashCommands && (
                <>
                  <div className="my-1 border-t border-[var(--gs-hairline)]" />
                  <button
                    type="button"
                    role="menuitem"
                    data-testid={slashItemTestId}
                    onClick={() => {
                      closeMenu();
                      onOpenSlashCommands();
                    }}
                    className="gs-composer-menu-item flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left transition"
                  >
                    <span className="flex min-w-0 items-center gap-2 text-[var(--gs-text)]">
                      <StudioIcon name="sparkles" size="md" weight="light" className="shrink-0 text-[var(--gs-text-secondary)]" />
                      <span className="truncate font-medium">能力指令</span>
                    </span>
                    <kbd className="shrink-0 rounded bg-[var(--muted-fill,var(--gs-surface-subtle))] px-1.5 py-0.5 font-mono text-[11px] leading-none text-[var(--muted-foreground,var(--gs-text-muted))]">
                      /
                    </kbd>
                  </button>
                </>
              )}
            </div>
          )}
            </div>
          );
          if (portal && typeof document !== "undefined") {
            return createPortal(popoverNode, document.body);
          }
          return popoverNode;
        })()}
    </div>
  );
}

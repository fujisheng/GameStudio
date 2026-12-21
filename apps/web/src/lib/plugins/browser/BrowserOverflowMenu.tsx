import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import type {
  BuiltinBrowserSpace,
  BuiltinBrowserViewportPreset,
} from "@gamestudio/protocol";
import { StudioIcon } from "../../../components/icons";
import { useBackOverlay } from "../../back-overlay-registry";

const VIEWPORT_OPTIONS: ReadonlyArray<{
  preset: BuiltinBrowserViewportPreset;
  label: string;
}> = [
  { preset: "desktop", label: "桌面" },
  { preset: "tablet", label: "平板" },
  { preset: "mobile", label: "手机" },
];

export interface BrowserOverflowMenuProps {
  isRunning: boolean;
  isHeaded: boolean;
  isDirectRenderMode: boolean;
  viewportPreset: BuiltinBrowserViewportPreset;
  nativeDevToolsOpen: boolean;
  devtoolsOpen: boolean;
  spaces: ReadonlyArray<BuiltinBrowserSpace>;
  watchedSpaceId: string;
  pendingHandoffCount: number;
  busyAction: string | null;
  onSelectViewport: (preset: BuiltinBrowserViewportPreset) => void;
  onToggleLoginWindow: () => void;
  onWatchSpace: (spaceId: string) => void;
  onToggleNativeDevTools: () => void;
  onToggleDebugDrawer: () => void;
  onOpenImport?: () => void;
  onOpenPasswords?: () => void;
  onOpenSettings?: () => void;
  onStop?: () => void;
}

/**
 * 内置浏览器唯一溢出操作菜单（React Portal 挂载于 document.body）：
 * 显式携带 role="menu" 与 data-gs-overlay="true"，确保触发 Electron 原生视图自动冻结防穿透。
 */
export function BrowserOverflowMenu({
  isRunning,
  isHeaded,
  isDirectRenderMode,
  viewportPreset,
  nativeDevToolsOpen,
  devtoolsOpen,
  spaces,
  watchedSpaceId,
  pendingHandoffCount,
  busyAction,
  onSelectViewport,
  onToggleLoginWindow,
  onWatchSpace,
  onToggleNativeDevTools,
  onToggleDebugDrawer,
  onOpenImport,
  onOpenPasswords,
  onOpenSettings,
  onStop,
}: BrowserOverflowMenuProps) {
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<{ top: number; left: number }>({
    top: 40,
    left: 8,
  });
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const menuId = useId();

  useBackOverlay(open, () => setOpen(false), "builtin-browser-overflow-menu");

  const activeAgentSpaces = spaces.filter(
    (s) => s.kind === "agent" && s.status !== "finished",
  );

  const updatePosition = useCallback(() => {
    const btn = buttonRef.current;
    if (!btn) return;
    const rect = btn.getBoundingClientRect();
    const vw = window.innerWidth || 1024;
    const vh = window.innerHeight || 768;
    const menuEl = menuRef.current;
    const menuW = Math.min(248, vw - 16);
    const measuredH = menuEl ? Math.ceil(menuEl.getBoundingClientRect().height) : 0;
    const menuH = measuredH || 280;

    const left = Math.max(8, Math.min(rect.right - menuW, vw - menuW - 8));
    let top = rect.bottom + 6;
    if (top + menuH > vh - 8 && rect.top - 6 - menuH >= 8) {
      top = rect.top - menuH - 6;
    }
    top = Math.max(8, Math.min(top, Math.max(8, vh - menuH - 8)));
    setCoords({ top, left });
  }, []);

  useLayoutEffect(() => {
    if (!open) return;
    updatePosition();
    const rafId = window.requestAnimationFrame(() => updatePosition());
    return () => window.cancelAnimationFrame(rafId);
  }, [open, updatePosition, activeAgentSpaces.length, isRunning, isDirectRenderMode]);

  useEffect(() => {
    if (!open) return;
    const handleMouseDown = (ev: MouseEvent) => {
      const target = ev.target as Node | null;
      const inTrigger = Boolean(target && wrapRef.current?.contains(target));
      const inMenu = Boolean(target && menuRef.current?.contains(target));
      if (!inTrigger && !inMenu) {
        setOpen(false);
      }
    };
    const handleKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        ev.stopPropagation();
        setOpen(false);
        buttonRef.current?.focus();
      }
    };
    const handleScroll = (ev: Event) => {
      const target = ev.target as Node | null;
      if (target && menuRef.current?.contains(target)) {
        return;
      }
      setOpen(false);
    };
    window.addEventListener("mousedown", handleMouseDown);
    window.addEventListener("keydown", handleKeyDown, true);
    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", handleScroll, true);
    return () => {
      window.removeEventListener("mousedown", handleMouseDown);
      window.removeEventListener("keydown", handleKeyDown, true);
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", handleScroll, true);
    };
  }, [open, updatePosition]);

  const menuNode = open ? (
    <div
      ref={menuRef}
      id={menuId}
      role="menu"
      aria-label="内置浏览器操作菜单"
      data-gs-overlay="true"
      data-testid="browser-more-menu"
      style={{
        top: `${coords.top}px`,
        left: `${coords.left}px`,
      }}
      className="gs-select-popover fixed z-[80] w-[248px] max-w-[calc(100vw-16px)] border border-[var(--gs-border-strong)] p-1.5 text-xs space-y-1"
    >
      {/* 1. 视口尺寸 */}
      <div className="px-2 py-1 space-y-1.5">
        <div className="text-[10.5px] font-medium gs-text-muted">视口尺寸</div>
        <div className="grid grid-cols-3 gap-1 rounded-lg bg-[var(--gs-surface-subtle)] p-0.5">
          {VIEWPORT_OPTIONS.map((opt) => {
            const active = viewportPreset === opt.preset;
            return (
              <button
                key={opt.preset}
                type="button"
                role="menuitemradio"
                aria-checked={active}
                disabled={!isRunning || busyAction === "viewport"}
                data-testid={`browser-viewport-${opt.preset}`}
                data-active={active ? "true" : "false"}
                onClick={() => {
                  onSelectViewport(opt.preset);
                  setOpen(false);
                }}
                className={`rounded-md px-2 py-1 text-[11px] font-medium transition disabled:opacity-45 ${
                  active
                    ? "bg-[var(--gs-surface)] text-[var(--gs-text)]"
                    : "gs-text-muted hover:text-[var(--gs-text)]"
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      </div>

      <div className="my-1 border-t border-[var(--gs-hairline)]" />

      {/* 2. 登录窗口与会话导入 */}
      <button
        type="button"
        role="menuitem"
        data-testid="browser-menu-login-window"
        disabled={busyAction === "login_open" || busyAction === "login_close"}
        onClick={() => {
          setOpen(false);
          onToggleLoginWindow();
        }}
        className="gs-select-option text-[11.5px]"
      >
        <span className="inline-flex min-w-0 items-center gap-2">
          <StudioIcon name="external-link" size="xs" tone="muted" className="shrink-0" />
          <span className="truncate">
            {isHeaded ? "返回后台运行" : "在独立窗口中打开当前页"}
          </span>
        </span>
      </button>

      {(onOpenImport || onOpenSettings) && (
        <button
          type="button"
          role="menuitem"
          data-testid="browser-menu-import"
          onClick={() => {
            setOpen(false);
            (onOpenImport ?? onOpenSettings)?.();
          }}
          className="gs-select-option text-[11.5px]"
        >
          <span className="inline-flex min-w-0 items-center gap-2">
            <StudioIcon name="download" size="xs" tone="muted" className="shrink-0" />
            <span className="truncate">导入其他浏览器数据…</span>
          </span>
        </button>
      )}

      {(onOpenPasswords || onOpenSettings) && (
        <button
          type="button"
          role="menuitem"
          data-testid="browser-menu-passwords"
          onClick={() => {
            setOpen(false);
            (onOpenPasswords ?? onOpenSettings)?.();
          }}
          className="gs-select-option text-[11.5px]"
        >
          <span className="inline-flex min-w-0 items-center gap-2">
            <StudioIcon name="key" size="xs" tone="muted" className="shrink-0" />
            <span className="truncate">已保存密码管理…</span>
          </span>
        </button>
      )}

      <div className="my-1 border-t border-[var(--gs-hairline)]" />

      {/* 3. AI 浏览空间概览与快捷切换 */}
      <div className="px-2 py-1 space-y-1">
        <div className="flex items-center justify-between gap-2 text-[11px]">
          <span className="inline-flex items-center gap-1.5 text-[var(--gs-text-secondary)]">
            <StudioIcon name="bot" size="xs" tone="muted" className="shrink-0" />
            <span>AI 浏览空间</span>
          </span>
          <span
            className={`text-[10.5px] tabular-nums ${
              pendingHandoffCount > 0 ? "text-[var(--gs-warning)] font-medium" : "gs-text-muted"
            }`}
          >
            {pendingHandoffCount > 0
              ? `${pendingHandoffCount} 待接管`
              : `${activeAgentSpaces.length} 活跃`}
          </span>
        </div>
        {spaces.length > 1 && (
          <div className="space-y-0.5 pt-0.5">
            {spaces
              .filter((s) => s.status !== "finished")
              .map((space) => {
                const isCurrent = space.id === watchedSpaceId;
                const isPending =
                  space.kind === "agent" &&
                  space.status === "handoff_pending" &&
                  space.ownership === "agentDelegatedToUser";
                return (
                  <button
                    key={space.id}
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setOpen(false);
                      onWatchSpace(space.id);
                    }}
                    className={`gs-select-option py-1 text-[11px] ${
                      isCurrent ? "bg-[var(--gs-surface-subtle)] text-[var(--gs-text)] font-medium" : ""
                    }`}
                  >
                    <span className="inline-flex min-w-0 items-center gap-1.5">
                      <StudioIcon
                        name={space.kind === "user" ? "user" : "bot"}
                        size="xs"
                        tone={isPending ? "warning" : "muted"}
                        className="shrink-0"
                      />
                      <span className="truncate">{space.name}</span>
                    </span>
                    {isPending && (
                      <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--gs-warning)]" />
                    )}
                  </button>
                );
              })}
          </div>
        )}
      </div>

      <div className="my-1 border-t border-[var(--gs-hairline)]" />

      {/* 4. 调试能力 */}
      {isDirectRenderMode && isRunning && (
        <button
          type="button"
          role="menuitemcheckbox"
          aria-checked={nativeDevToolsOpen}
          data-testid="browser-menu-devtools"
          onClick={() => {
            setOpen(false);
            onToggleNativeDevTools();
          }}
          className="gs-select-option text-[11.5px]"
        >
          <span className="inline-flex min-w-0 items-center gap-2">
            <StudioIcon name="terminal" size="xs" tone="muted" className="shrink-0" />
            <span className="truncate">Chrome DevTools</span>
          </span>
          {nativeDevToolsOpen && (
            <StudioIcon name="check" size="xs" tone="primary" className="shrink-0" />
          )}
        </button>
      )}

      <button
        type="button"
        role="menuitemcheckbox"
        aria-checked={devtoolsOpen}
        data-testid="browser-menu-debug-drawer"
        onClick={() => {
          setOpen(false);
          onToggleDebugDrawer();
        }}
        className="gs-select-option text-[11.5px]"
      >
        <span className="inline-flex min-w-0 items-center gap-2">
          <StudioIcon name="code" size="xs" tone="muted" className="shrink-0" />
          <span className="truncate">调试抽屉（Console/快照/CLI）</span>
        </span>
        {devtoolsOpen && (
          <StudioIcon name="check" size="xs" tone="primary" className="shrink-0" />
        )}
      </button>

      {/* 5. 设置与停止实例 */}
      {(onOpenSettings || (isRunning && onStop)) && (
        <div className="my-1 border-t border-[var(--gs-hairline)]" />
      )}

      {onOpenSettings && (
        <button
          type="button"
          role="menuitem"
          data-testid="browser-menu-settings"
          onClick={() => {
            setOpen(false);
            onOpenSettings();
          }}
          className="gs-select-option text-[11.5px]"
        >
          <span className="inline-flex min-w-0 items-center gap-2">
            <StudioIcon name="settings" size="xs" tone="muted" className="shrink-0" />
            <span className="truncate">浏览器设置…</span>
          </span>
        </button>
      )}

      {isRunning && onStop && (
        <button
          type="button"
          role="menuitem"
          data-testid="browser-menu-stop"
          disabled={busyAction === "stop"}
          onClick={() => {
            setOpen(false);
            onStop();
          }}
          className="gs-select-option text-[11.5px] gs-status-text-danger"
        >
          <span className="inline-flex min-w-0 items-center gap-2">
            <StudioIcon name="stop" size="xs" tone="danger" className="shrink-0" />
            <span className="truncate">停止浏览器实例</span>
          </span>
        </button>
      )}
    </div>
  ) : null;

  return (
    <div ref={wrapRef} className="relative inline-flex shrink-0">
      <button
        ref={buttonRef}
        type="button"
        data-testid="browser-more-menu-btn"
        aria-label="更多浏览器操作"
        title={pendingHandoffCount > 0 ? `更多操作（${pendingHandoffCount} 个 AI 空间待接管）` : "更多操作"}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => setOpen((prev) => !prev)}
        className={`gs-icon-btn relative inline-flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-md transition ${
          open
            ? "bg-[var(--gs-surface-subtle)] text-[var(--gs-text)]"
            : "gs-text-muted hover:text-[var(--gs-text)]"
        }`}
      >
        <StudioIcon name="more-horizontal" size="xs" />
        {pendingHandoffCount > 0 && (
          <span
            data-testid="browser-more-menu-badge"
            className="pointer-events-none absolute top-0.5 right-0.5 h-1.5 w-1.5 rounded-full bg-[var(--gs-warning)]"
          />
        )}
      </button>

      {menuNode && typeof document !== "undefined"
        ? createPortal(menuNode, document.body)
        : menuNode}
    </div>
  );
}

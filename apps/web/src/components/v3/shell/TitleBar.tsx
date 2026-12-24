import {
  getDesktopPlatform,
  isElectronRuntime,
  isWindowsElectronRuntime,
} from "../../../lib/runtime";
import { StudioIcon } from "../../icons";

export interface TitleBarProps {
  onOpenCommandPalette: () => void;
  contextLabel?: string;
}

/**
 * UI v3 桌面顶部 32px TitleBar（无导航 Tab）。
 * - macOS Electron：左侧预留 72px 给原生红绿灯。
 * - Windows Electron：外层即 data-testid="windows-titlebar" 并保留 brand-mark 与右侧 overlay 预留宽度。
 * - Web/移动端：不渲染系统控件，保留居中 ⌘K 搜索入口。
 */
export function TitleBar({ onOpenCommandPalette, contextLabel }: TitleBarProps) {
  const isWinElectron = isWindowsElectronRuntime();
  const isMacElectron = isElectronRuntime() && getDesktopPlatform() === "darwin";

  return (
    <div
      data-testid="titlebar"
      data-tauri-drag-region
      className={`gs-v3-titlebar relative hidden lg:flex h-8 w-full shrink-0 items-center justify-between px-3 ${
        isMacElectron ? "pl-[72px]" : ""
      } ${isWinElectron ? "h-[var(--gs-win-caption-h,32px)] pr-[var(--gs-win-caption-w,138px)]" : ""}`}
    >
      {isWinElectron ? (
        <div
          data-testid="windows-titlebar"
          data-tauri-drag-region
          className="flex min-w-0 items-center gap-2 text-[11.5px] font-medium text-[var(--gs-text-muted)] h-[var(--gs-win-caption-h,32px)] pr-[var(--gs-win-caption-w,138px)]"
        >
          <StudioIcon name="brand-mark" size="xs" className="gs-brand-mark shrink-0" />
          <span className="truncate">GameStudio</span>
          {contextLabel ? (
            <>
              <span className="text-[var(--gs-text-subtle)]">/</span>
              <span className="truncate text-[var(--gs-text)]">{contextLabel}</span>
            </>
          ) : null}
        </div>
      ) : (
        <div
          data-tauri-drag-region
          className="flex min-w-0 items-center gap-2 text-[11.5px] font-medium text-[var(--gs-text-muted)]"
        >
          <StudioIcon name="brand-mark" size="xs" className="gs-brand-mark shrink-0" />
          <span className="truncate">GameStudio</span>
          {contextLabel ? (
            <>
              <span className="text-[var(--gs-text-subtle)]">/</span>
              <span className="truncate text-[var(--gs-text)]">{contextLabel}</span>
            </>
          ) : null}
        </div>
      )}

      <button
        type="button"
        data-testid="titlebar-command-trigger"
        data-tauri-drag-region="false"
        onClick={onOpenCommandPalette}
        className="gs-v3-titlebar-nodrag flex h-[22px] w-[280px] max-w-[42vw] items-center justify-between gap-2 rounded-md border border-[var(--gs-border)] bg-[var(--gs-surface)] px-2 text-[11px] text-[var(--gs-text-muted)] transition-colors hover:border-[var(--gs-border-strong)] hover:text-[var(--gs-text)]"
        aria-label="搜索或快速跳转 (⌘K)"
      >
        <span className="flex min-w-0 items-center gap-1.5">
          <StudioIcon name="search" size="xs" />
          <span className="truncate">搜索项目、视图或指令…</span>
        </span>
        <kbd className="shrink-0 font-mono text-[10px] text-[var(--gs-text-subtle)]">
          ⌘K
        </kbd>
      </button>

      <div className="w-[100px] shrink-0" aria-hidden="true" />
    </div>
  );
}

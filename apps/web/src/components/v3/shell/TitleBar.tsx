import type { ReactNode } from "react";
import {
  getDesktopPlatform,
  isElectronRuntime,
  isWindowsElectronRuntime,
} from "../../../lib/runtime";
import { StudioIcon } from "../../icons";
import { formatModKey } from "../../../lib/platform-shortcuts";
import { IconButton } from "../../ui/Button";

export interface TitleBarProps {
  onOpenCommandPalette: () => void;
  contextLabel?: string;
  projectName?: string | null;
  subviewLabel?: string | null;
  onClickBrand?: () => void;
  onClickProject?: () => void;
  showExpandSidebar?: boolean;
  onExpandSidebar?: () => void;
  leading?: ReactNode;
}

/**
 * UI v3 桌面顶部 32px TitleBar（无导航 Tab，可点击面包屑回全局总览/项目看板概览）。
 * - macOS Electron：左侧预留 72px 给原生红绿灯。
 * - Windows Electron：外层即 data-testid="windows-titlebar" 并保留 brand-mark 与右侧 overlay 预留宽度。
 * - Web/移动端：不渲染系统控件，保留居中 ⌘K 搜索入口。
 */
export function TitleBar({
  onOpenCommandPalette,
  contextLabel,
  projectName,
  subviewLabel,
  onClickBrand,
  onClickProject,
  showExpandSidebar = false,
  onExpandSidebar,
  leading,
}: TitleBarProps) {
  const isWinElectron = isWindowsElectronRuntime();
  const isMacElectron = isElectronRuntime() && getDesktopPlatform() === "darwin";

  const breadcrumb = (
    <>
      {showExpandSidebar && onExpandSidebar ? (
        <span data-tauri-drag-region="false" className="gs-v3-titlebar-nodrag flex shrink-0 items-center">
          <IconButton
            icon="panel-left-open"
            label="展开侧边栏"
            size="sm"
            onClick={onExpandSidebar}
            testId="workspace-expand-sidebar"
          />
        </span>
      ) : null}
      {leading ? (
        <span data-tauri-drag-region="false" className="gs-v3-titlebar-nodrag flex shrink-0 items-center">
          {leading}
        </span>
      ) : null}
      <button
        type="button"
        data-testid="titlebar-brand-home"
        data-tauri-drag-region="false"
        onClick={onClickBrand}
        disabled={!onClickBrand}
        className="gs-v3-titlebar-nodrag inline-flex min-w-0 shrink-0 items-center gap-1.5 rounded px-1 py-0.5 text-[11.5px] font-medium text-[var(--gs-text-muted)] transition-colors hover:bg-[var(--gs-surface-hover)] hover:text-[var(--gs-text-strong)] disabled:hover:bg-transparent"
        title="返回全局总览"
      >
        <StudioIcon name="brand-mark" size="xs" className="gs-brand-mark shrink-0" />
        <span className="truncate">GameStudio</span>
      </button>
      {projectName ? (
        <>
          <span className="shrink-0 text-[var(--gs-text-subtle)]">/</span>
          <button
            type="button"
            data-testid="topbar-breadcrumb-project"
            data-tauri-drag-region="false"
            onClick={onClickProject}
            disabled={!onClickProject}
            className="gs-v3-titlebar-nodrag max-w-[200px] truncate rounded px-1 py-0.5 text-[11.5px] font-medium text-[var(--gs-text)] transition-colors hover:bg-[var(--gs-surface-hover)] hover:text-[var(--gs-text-strong)] disabled:hover:bg-transparent"
            title={`回到 ${projectName} 项目看板概览`}
          >
            {projectName}
          </button>
          {subviewLabel ? (
            <>
              <span className="shrink-0 text-[var(--gs-text-subtle)]">/</span>
              <span className="truncate text-[11.5px] text-[var(--gs-text-muted)]">
                {subviewLabel}
              </span>
            </>
          ) : null}
        </>
      ) : contextLabel ? (
        <>
          <span className="shrink-0 text-[var(--gs-text-subtle)]">/</span>
          <span className="truncate text-[11.5px] text-[var(--gs-text)]">{contextLabel}</span>
        </>
      ) : null}
    </>
  );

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
          className="flex min-w-0 items-center gap-1 text-[11.5px] font-medium text-[var(--gs-text-muted)] h-[var(--gs-win-caption-h,32px)] pr-[var(--gs-win-caption-w,138px)]"
        >
          {breadcrumb}
        </div>
      ) : (
        <div
          data-tauri-drag-region
          className="flex min-w-0 items-center gap-1 text-[11.5px] font-medium text-[var(--gs-text-muted)]"
        >
          {breadcrumb}
        </div>
      )}

      <button
        type="button"
        data-testid="titlebar-command-trigger"
        data-tauri-drag-region="false"
        onClick={onOpenCommandPalette}
        className="gs-v3-titlebar-nodrag flex h-[22px] w-[280px] max-w-[42vw] items-center justify-between gap-2 rounded-md border border-[var(--gs-border)] bg-[var(--gs-surface)] px-2 text-[11px] text-[var(--gs-text-muted)] transition-colors hover:border-[var(--gs-border-strong)] hover:text-[var(--gs-text)]"
        aria-label={`搜索或快速跳转 (${formatModKey("K")})`}
      >
        <span className="flex min-w-0 items-center gap-1.5">
          <StudioIcon name="search" size="xs" />
          <span className="truncate">搜索项目、视图或指令…</span>
        </span>
        <kbd className="shrink-0 font-mono text-[10px] text-[var(--gs-text-subtle)]">
          {formatModKey("K")}
        </kbd>
      </button>

      <div className="w-[100px] shrink-0" aria-hidden="true" />
    </div>
  );
}

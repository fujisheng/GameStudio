import {
  Component,
  lazy,
  type ComponentType,
  type ErrorInfo,
  type LazyExoticComponent,
  type ReactNode,
} from "react";
import { purgeCachesAndReloadLatestWeb } from "./web-build";

const CHUNK_RELOAD_GUARD_KEY = "gs.chunkReloadGuardAt";
const DEFAULT_CHUNK_RELOAD_COOLDOWN_MS = 15_000;
const DEFAULT_LAZY_RETRY_DELAY_MS = 200;

const CHUNK_ERROR_MESSAGE_RE =
  /Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module|Loading chunk [\w-]+ failed|Unable to preload CSS|Failed to load module script/i;

export function isChunkLoadError(err: unknown): boolean {
  if (!err || typeof err !== "object") {
    return typeof err === "string" ? CHUNK_ERROR_MESSAGE_RE.test(err) : false;
  }
  const rec = err as { name?: unknown; message?: unknown };
  if (typeof rec.name === "string" && rec.name === "ChunkLoadError") {
    return true;
  }
  if (typeof rec.message === "string" && CHUNK_ERROR_MESSAGE_RE.test(rec.message)) {
    return true;
  }
  return false;
}

export interface ChunkReloadGuardOptions {
  reload?: () => void;
  cooldownMs?: number;
  storage?: Storage | null;
}

/**
 * 在检测到前端构建产物切换/动态分包 404 时触发防抖强刷：
 * 同一次会话在 cooldownMs 内最多触发一次自动刷新，避免无限循环白屏。
 */
export function triggerGuardedChunkReload(
  _reason: string,
  options?: ChunkReloadGuardOptions,
): boolean {
  const cooldownMs = options?.cooldownMs ?? DEFAULT_CHUNK_RELOAD_COOLDOWN_MS;
  const storage =
    options && "storage" in options
      ? options.storage
      : typeof window !== "undefined"
        ? window.sessionStorage
        : null;
  const now = Date.now();
  if (storage) {
    try {
      const prevRaw = storage.getItem(CHUNK_RELOAD_GUARD_KEY);
      const prevAt = prevRaw ? Number.parseInt(prevRaw, 10) : NaN;
      if (Number.isFinite(prevAt) && now - prevAt < cooldownMs) {
        return false;
      }
      storage.setItem(CHUNK_RELOAD_GUARD_KEY, String(now));
    } catch {
      // Ignore storage access errors in restricted WebViews
    }
  }
  if (options?.reload) {
    options.reload();
  } else {
    void purgeCachesAndReloadLatestWeb();
  }
  return true;
}

export interface LazyWithRetryOptions {
  retryDelayMs?: number;
  reload?: () => void;
  cooldownMs?: number;
}

/**
 * 带瞬时重试与 chunk-404 恢复守卫的 React.lazy 封装：
 * 首次动态导入遇到 chunk 错误先短暂重试一次，仍失败则触发防抖强刷并交由 ChunkErrorBoundary 呈现恢复界面。
 */
export function lazyWithRetry<T extends ComponentType<any>>(
  factory: () => Promise<{ default: T }>,
  options?: LazyWithRetryOptions,
): LazyExoticComponent<T> {
  const retryDelayMs = options?.retryDelayMs ?? DEFAULT_LAZY_RETRY_DELAY_MS;
  return lazy(async () => {
    try {
      return await factory();
    } catch (firstErr) {
      if (!isChunkLoadError(firstErr)) {
        throw firstErr;
      }
      await new Promise((resolve) => setTimeout(resolve, retryDelayMs));
      try {
        return await factory();
      } catch (secondErr) {
        if (isChunkLoadError(secondErr)) {
          triggerGuardedChunkReload("lazy_chunk_load_failed", {
            reload: options?.reload,
            cooldownMs: options?.cooldownMs,
          });
        }
        throw secondErr;
      }
    }
  });
}

/**
 * 监听 Vite 预加载失败事件（vite:preloadError），阻止默认未捕获异常并执行防抖强刷。
 */
export function installGlobalChunkPreloadRecovery(
  options?: ChunkReloadGuardOptions,
): () => void {
  if (typeof window === "undefined") {
    return () => undefined;
  }
  const handlePreloadError = (event: Event) => {
    event.preventDefault();
    triggerGuardedChunkReload("vite_preload_error", options);
  };
  window.addEventListener("vite:preloadError", handlePreloadError);
  return () => {
    window.removeEventListener("vite:preloadError", handlePreloadError);
  };
}

export interface ChunkErrorBoundaryProps {
  children: ReactNode;
  onReload?: () => void;
}

interface ChunkErrorBoundaryState {
  error: Error | null;
}

/**
 * 顶层错误恢复边界：在前端更新导致旧 chunk 丢失或组件渲染异常时，
 * 渲染可一键清缓存重装的恢复面板，彻底杜绝白屏卡死。
 */
export class ChunkErrorBoundary extends Component<
  ChunkErrorBoundaryProps,
  ChunkErrorBoundaryState
> {
  override state: ChunkErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: unknown): ChunkErrorBoundaryState {
    return {
      error: error instanceof Error ? error : new Error(String(error)),
    };
  }

  override componentDidCatch(_error: Error, _info: ErrorInfo): void {
    // React logs error in dev/test; recovery UI provides explicit reload action.
  }

  private handleReload = () => {
    if (this.props.onReload) {
      this.props.onReload();
      return;
    }
    void purgeCachesAndReloadLatestWeb();
  };

  private handleRetry = () => {
    this.setState({ error: null });
  };

  override render() {
    const { error } = this.state;
    if (!error) {
      return this.props.children;
    }
    const isChunk = isChunkLoadError(error);
    return (
      <div
        data-testid="chunk-error-boundary"
        className="gs-page h-dvh w-full overflow-hidden flex items-center justify-center p-6"
      >
        <div className="w-full max-w-md rounded-2xl border border-[var(--gs-border)] bg-[var(--gs-surface)] p-6 shadow-lg space-y-4">
          <div className="space-y-1.5">
            <h2 className="text-base font-semibold text-[var(--gs-text-primary)]">
              {isChunk ? "检测到新版前端资源，需要刷新页面" : "页面渲染遇到异常"}
            </h2>
            <p className="text-xs leading-relaxed text-[var(--gs-text-secondary)]">
              {isChunk
                ? "GameStudio 刚刚完成了前端构建或更新，当前标签页引用的旧脚本分片已失效。点击下方按钮清除旧缓存并加载最新版本（后端任务与数据不会丢失）。"
                : error.message || "渲染组件时出现未预期错误，可尝试重新渲染或刷新页面恢复。"}
            </p>
          </div>
          <div className="flex items-center gap-2 pt-1">
            <button
              type="button"
              data-testid="chunk-error-reload-btn"
              onClick={this.handleReload}
              className="px-3.5 py-2 rounded-lg text-xs font-medium bg-[var(--gs-accent)] text-white hover:opacity-90 transition cursor-pointer"
            >
              清缓存并加载最新版
            </button>
            {!isChunk && (
              <button
                type="button"
                onClick={this.handleRetry}
                className="px-3 py-2 rounded-lg text-xs font-medium border border-[var(--gs-border)] text-[var(--gs-text-secondary)] hover:text-[var(--gs-text-primary)] transition cursor-pointer"
              >
                尝试重新渲染
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }
}

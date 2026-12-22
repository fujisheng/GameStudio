import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import type { Project, StudioPluginRecord } from "@gamestudio/protocol";
import { StudioIcon } from "./icons";
import { type ProjectDispatchState } from "../lib/api";
import {
  getWorkerStatusLabel,
  getWorkerStatusTone,
  sortJobsNewestFirst,
} from "../lib/inspector-ordering";
import { isCapacitorRuntime, resolveApiUrl, resolveMediaUrl } from "../lib/runtime";
import type { MediaLightboxItem } from "../lib/media-viewer";
import { getStatusBadgeClass } from "../lib/theme-tokens";
import { InlineMediaThumbnail, MediaLightbox } from "./media";
import { PluginErrorBoundary } from "../lib/markdown-plugins";
import {
  createDefaultBuiltinPluginRecords,
  defaultGamePreviewPluginRegistry,
  defaultStudioToolPluginRegistry,
  findDisabledMatchingPreviewPlugin,
  resolveActiveGamePreviewPlugin,
  resolveActiveToolPlugins,
  useGamePreviewPlugins,
  useStudioToolPlugins,
  type GamePreviewViewport,
} from "../lib/plugins";
import {
  DEFAULT_RESPONSIVE_VIEWPORT,
  PREVIEW_CUSTOM_MAX_DIMENSION,
  PREVIEW_DEVICE_GROUPS,
  PREVIEW_DEVICE_PROFILES,
  computeFittedStageBox,
  createCustomViewport,
  createViewportForProfile,
  flipPreviewViewportOrientation,
  formatProfileOptionLabel,
  formatViewportSummaryLabel,
  getCutoutLabel,
  getPreviewDeviceProfile,
  resolveEffectiveLogicalSize,
  resolveRenderScaleDescription,
} from "../lib/plugins/builtin/unity-live-viewport";
import { usePreviewFullscreen } from "../lib/preview-fullscreen";
import { useOptionalStudio } from "../lib/store";

export interface ProjectPreviewViewProps {
  project: Project;
  dispatchState: ProjectDispatchState | null;
  loading: boolean;
  onRefresh: () => void;
  onOpenReport: (jobId?: string | null) => void;
  onBackToChat: () => void;
  studioPlugins?: ReadonlyArray<StudioPluginRecord>;
  onOpenPluginStore?: () => void;
}

export function ProjectPreviewView({
  project,
  dispatchState,
  loading,
  onRefresh,
  onOpenReport,
  onBackToChat,
  studioPlugins: studioPluginsProp,
  onOpenPluginStore: onOpenPluginStoreProp,
}: ProjectPreviewViewProps) {
  const studio =
    typeof useOptionalStudio === "function" ? useOptionalStudio() : null;
  useGamePreviewPlugins(defaultGamePreviewPluginRegistry);
  useStudioToolPlugins(defaultStudioToolPluginRegistry);

  const [viewport, setViewport] = useState<GamePreviewViewport>(() => ({
    ...DEFAULT_RESPONSIVE_VIEWPORT,
  }));
  const [viewportTouched, setViewportTouched] = useState(false);
  const [deviceMenuOpen, setDeviceMenuOpen] = useState(false);
  const [customWidthInput, setCustomWidthInput] = useState("1280");
  const [customHeightInput, setCustomHeightInput] = useState("720");
  const deviceMenuRef = useRef<HTMLDivElement | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [canPreview, setCanPreview] = useState<boolean>(
    project.engineType === "web",
  );
  const [externalPreviewUrl, setExternalPreviewUrl] = useState<string | null>(
    null,
  );
  const [copiedPath, setCopiedPath] = useState(false);
  const [lightboxIdx, setLightboxIdx] = useState<number | null>(null);
  const fullscreenContainerRef = useRef<HTMLDivElement | null>(null);
  const fullscreenStageBodyRef = useRef<HTMLDivElement | null>(null);
  const [fullscreenBodySize, setFullscreenBodySize] = useState<{
    width: number;
    height: number;
  } | null>(null);
  const { isFullscreen, toggleFullscreen, exitFullscreen } =
    usePreviewFullscreen(fullscreenContainerRef);

  const studioPlugins = useMemo(
    () =>
      studioPluginsProp ??
      studio?.studioPlugins ??
      createDefaultBuiltinPluginRecords(),
    [studioPluginsProp, studio?.studioPlugins],
  );

  const handleOpenPluginStore = useCallback(() => {
    if (onOpenPluginStoreProp) {
      onOpenPluginStoreProp();
      return;
    }
    studio?.openSettings?.("plugins", "plugin-store");
  }, [onOpenPluginStoreProp, studio]);

  const activePluginMatch = useMemo(
    () =>
      resolveActiveGamePreviewPlugin(
        defaultGamePreviewPluginRegistry,
        project,
        studioPlugins,
      ),
    [project, studioPlugins],
  );

  const disabledMatchingPlugin = useMemo(
    () =>
      activePluginMatch
        ? null
        : findDisabledMatchingPreviewPlugin(project, studioPlugins),
    [activePluginMatch, project, studioPlugins],
  );

  useEffect(() => {
    setReloadNonce(0);
    setLightboxIdx(null);
    setViewport({ ...DEFAULT_RESPONSIVE_VIEWPORT });
    setViewportTouched(false);
    setDeviceMenuOpen(false);
    setCanPreview(project.engineType === "web");
    setExternalPreviewUrl(null);
    void exitFullscreen();
  }, [project.id, project.engineType, exitFullscreen]);

  useEffect(() => {
    if (isFullscreen) {
      setDeviceMenuOpen(false);
      setLightboxIdx(null);
    }
  }, [isFullscreen]);

  useEffect(() => {
    if (!isFullscreen) {
      setFullscreenBodySize(null);
      return;
    }
    const el = fullscreenStageBodyRef.current;
    if (!el) return;
    const sync = () => {
      const rect = el.getBoundingClientRect();
      if (
        !Number.isFinite(rect.width) ||
        !Number.isFinite(rect.height) ||
        rect.width <= 0 ||
        rect.height <= 0
      ) {
        return;
      }
      const rw = Math.floor(rect.width);
      const rh = Math.floor(rect.height);
      setFullscreenBodySize((prev) =>
        prev && Math.abs(prev.width - rw) < 2 && Math.abs(prev.height - rh) < 2
          ? prev
          : { width: rw, height: rh },
      );
    };
    sync();
    const rafId =
      typeof window !== "undefined" && typeof window.requestAnimationFrame === "function"
        ? window.requestAnimationFrame(sync)
        : null;
    const ro =
      typeof ResizeObserver !== "undefined" ? new ResizeObserver(sync) : null;
    ro?.observe(el);
    window.addEventListener("resize", sync);
    window.addEventListener("orientationchange", sync);
    document.addEventListener("fullscreenchange", sync);
    document.addEventListener("webkitfullscreenchange", sync);
    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      ro?.disconnect();
      window.removeEventListener("resize", sync);
      window.removeEventListener("orientationchange", sync);
      document.removeEventListener("fullscreenchange", sync);
      document.removeEventListener("webkitfullscreenchange", sync);
    };
  }, [isFullscreen]);

  useEffect(() => {
    const logical = resolveEffectiveLogicalSize(viewport);
    if (logical) {
      setCustomWidthInput(String(logical.width));
      setCustomHeightInput(String(logical.height));
    }
  }, [viewport]);

  useEffect(() => {
    if (!deviceMenuOpen) return;
    const onDocMouseDown = (ev: MouseEvent) => {
      if (
        deviceMenuRef.current &&
        ev.target instanceof Node &&
        !deviceMenuRef.current.contains(ev.target)
      ) {
        setDeviceMenuOpen(false);
      }
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") setDeviceMenuOpen(false);
    };
    document.addEventListener("mousedown", onDocMouseDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onDocMouseDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [deviceMenuOpen]);

  const handleSuggestDefaultViewport = useCallback(
    (suggested: GamePreviewViewport) => {
      if (!viewportTouched && suggested.profileId !== "responsive") {
        setViewport(suggested);
      }
    },
    [viewportTouched],
  );

  const handleApplyCustomResolution = () => {
    const w = Number.parseInt(customWidthInput, 10);
    const h = Number.parseInt(customHeightInput, 10);
    if (!Number.isFinite(w) || !Number.isFinite(h) || w < 160 || h < 120) {
      return;
    }
    setViewportTouched(true);
    setViewport(createCustomViewport(w, h, Boolean(viewport.showSafeArea)));
    setDeviceMenuOpen(false);
  };

  const handleCanPreviewChange = useCallback(
    (nextCanPreview: boolean, nextExternalUrl?: string | null) => {
      setCanPreview(nextCanPreview);
      setExternalPreviewUrl(nextExternalUrl ?? null);
    },
    [],
  );

  const sortedJobs = useMemo(
    () => sortJobsNewestFirst(dispatchState?.jobs ?? []),
    [dispatchState?.jobs],
  );
  const latestJob = sortedJobs[0] ?? null;

  const galleryItems = useMemo<MediaLightboxItem[]>(() => {
    const items: MediaLightboxItem[] = [];
    const seen = new Set<string>();

    const shots = [...(dispatchState?.screenshots ?? [])].reverse();
    for (const shot of shots) {
      const src = resolveApiUrl(shot.url);
      if (seen.has(src)) continue;
      seen.add(src);
      items.push({
        id: `shot:${shot.name}`,
        src,
        alt: shot.name,
        title: shot.name,
        sourcePath: shot.name,
        sourceLabel: "QA 验收截图",
      });
    }

    for (const job of sortedJobs) {
      for (const deliv of job.deliverables ?? []) {
        if (deliv.kind !== "image" || !deliv.rawUrl) continue;
        const src = resolveMediaUrl(deliv.rawUrl);
        if (seen.has(src)) continue;
        seen.add(src);
        items.push({
          id: `deliv:${job.id}:${deliv.path}`,
          src,
          alt: deliv.name,
          title: deliv.name,
          sourcePath: deliv.path,
          sourceLabel: `${job.roleLabel} 产出`,
        });
      }
    }

    return items;
  }, [dispatchState?.screenshots, sortedJobs]);

  const repoPath = dispatchState?.thread.orcaRepoPath ?? null;

  const handleReload = () => {
    setReloadNonce((n) => n + 1);
    onRefresh();
  };

  const handleCopyPath = async () => {
    if (!repoPath) return;
    try {
      await navigator.clipboard?.writeText(repoPath);
      setCopiedPath(true);
      setTimeout(() => setCopiedPath(false), 1800);
    } catch {
      // ignore
    }
  };

  const effectiveLogicalSize = resolveEffectiveLogicalSize(viewport);
  const viewportSummary = formatViewportSummaryLabel(viewport);
  const renderScaleNote = resolveRenderScaleDescription(viewport);
  const responsiveProfile = getPreviewDeviceProfile("responsive");
  const bezelSizeClass = isFullscreen
    ? !effectiveLogicalSize
      ? "w-full h-full"
      : "shrink-0"
    : !effectiveLogicalSize
      ? "w-full h-full min-h-[440px]"
      : effectiveLogicalSize.width >= effectiveLogicalSize.height
        ? "w-full max-h-full"
        : "h-full max-w-full";
  const bezelStyle = useMemo<CSSProperties | undefined>(() => {
    if (!effectiveLogicalSize) return undefined;
    if (isFullscreen) {
      const aspect = effectiveLogicalSize.width / effectiveLogicalSize.height;
      if (
        fullscreenBodySize &&
        fullscreenBodySize.width > 0 &&
        fullscreenBodySize.height > 0
      ) {
        const fitted = computeFittedStageBox(
          fullscreenBodySize.width,
          fullscreenBodySize.height,
          aspect,
        );
        return {
          width: `${fitted.width}px`,
          height: `${fitted.height}px`,
        };
      }
      return {
        aspectRatio: `${effectiveLogicalSize.width} / ${effectiveLogicalSize.height}`,
        maxWidth: "100%",
        maxHeight: "100%",
      };
    }
    const landscape = effectiveLogicalSize.width >= effectiveLogicalSize.height;
    return {
      aspectRatio: `${effectiveLogicalSize.width} / ${effectiveLogicalSize.height}`,
      maxWidth: landscape ? "1120px" : "100%",
      maxHeight: "820px",
    };
  }, [effectiveLogicalSize, fullscreenBodySize, isFullscreen]);

  const headerSubtitle = activePluginMatch
    ? `${activePluginMatch.plugin.name} · 安全沙箱实时试玩画布`
    : `${project.engineType.toUpperCase()} 原生引擎工程 · 可检视验收截图与最新构建报告`;

  return (
    <div
      data-testid="project-preview-view"
      className="flex flex-1 min-h-0 flex-col w-full h-full overflow-hidden"
    >
      {/* 顶部预览工作台工具条 */}
      <div className="gs-wiki-header shrink-0 flex flex-wrap items-center justify-between gap-2 lg:gap-3 px-3.5 py-2.5 lg:px-5 lg:py-3">
        <div className="hidden lg:flex items-center gap-2.5 min-w-0">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[var(--gs-surface-subtle)] text-[var(--gs-text)]">
            <StudioIcon name="gamepad" size="md" weight="duotone" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 min-w-0">
              <h1
                title={`${project.name} · 实时预览`}
                className="min-w-0 flex-1 text-[14.5px] font-semibold tracking-[-0.015em] text-[var(--gs-text)] truncate"
              >
                {project.name} · 实时预览
              </h1>
              <span className="gs-badge gs-badge-neutral shrink-0 px-2 py-0.5 text-[10px] uppercase">
                {project.engineType}
              </span>
            </div>
            <div className="text-[11px] gs-text-muted truncate">
              {headerSubtitle}
            </div>
          </div>
        </div>

        <span className="lg:hidden shrink-0">
          <span className="gs-badge gs-badge-neutral px-2 py-0.5 text-[10.5px] uppercase">
            {project.engineType}
          </span>
        </span>

        {/* 分辨率 / 设备预设下拉菜单 + 横竖屏翻转 + 安全区参考线 */}
        {activePluginMatch && canPreview && (
          <div className="hidden md:inline-flex items-center gap-1">
            <div ref={deviceMenuRef} className="relative">
              <button
                type="button"
                data-testid="preview-device-dropdown-trigger"
                aria-label="选择预览设备或分辨率"
                aria-haspopup="listbox"
                aria-expanded={deviceMenuOpen}
                title={
                  renderScaleNote
                    ? `${viewportSummary}（${renderScaleNote}）`
                    : viewportSummary
                }
                onClick={() => setDeviceMenuOpen((prev) => !prev)}
                className="gs-btn-ghost inline-flex items-center gap-1.5 rounded-lg bg-[var(--gs-surface-subtle)] px-2.5 py-1 text-[11.5px] font-medium max-w-[290px]"
              >
                <StudioIcon
                  name={
                    viewport.profileId === "responsive"
                      ? "fit-screen"
                      : effectiveLogicalSize &&
                          effectiveLogicalSize.height > effectiveLogicalSize.width
                        ? "smartphone"
                        : "layers"
                  }
                  size="xs"
                />
                <span className="truncate">{viewportSummary}</span>
                <StudioIcon name="chevron-down" size="xs" />
              </button>

              {deviceMenuOpen && (
                <div
                  data-testid="preview-device-dropdown-menu"
                  data-gs-overlay="true"
                  role="listbox"
                  aria-label="设备与分辨率预设"
                  className="gs-select-popover flex flex-col overflow-hidden absolute right-0 xl:left-0 xl:right-auto top-full z-50 mt-1.5 w-[360px] max-w-[calc(100vw-24px)] max-h-[min(540px,calc(100vh-148px))] p-2 text-xs"
                >
                  <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain gs-scroll-pane pr-0.5">
                    {responsiveProfile && (
                      <div className="mb-2 border-b border-[var(--gs-border-subtle)] pb-1.5">
                        <button
                          type="button"
                          role="option"
                          aria-selected={viewport.profileId === "responsive"}
                          aria-label={formatProfileOptionLabel(responsiveProfile)}
                          data-testid="preview-device-option-responsive"
                          onClick={() => {
                            setViewportTouched(true);
                            setViewport(
                              createViewportForProfile(
                                responsiveProfile.id,
                                Boolean(viewport.showSafeArea),
                              ),
                            );
                            setDeviceMenuOpen(false);
                          }}
                          className={`flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left transition ${
                            viewport.profileId === "responsive"
                              ? "bg-[var(--gs-accent-soft)] text-[var(--gs-text)] font-semibold"
                              : "hover:bg-[var(--gs-surface-hover)] text-[var(--gs-text)]"
                          }`}
                        >
                          <span className="truncate">{responsiveProfile.label}</span>
                          <span className="shrink-0 font-mono text-[10.5px] gs-text-muted tabular-nums">
                            {responsiveProfile.ratioLabel}
                          </span>
                        </button>
                      </div>
                    )}

                    {PREVIEW_DEVICE_GROUPS.map((group) => {
                      const items = PREVIEW_DEVICE_PROFILES.filter(
                        (p) => p.group === group.id && p.id !== "responsive",
                      );
                      return (
                        <div key={group.id} className="mb-2 last:mb-0">
                          <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wide gs-text-muted">
                            {group.label}
                          </div>
                          <div className="space-y-0.5">
                            {items.map((profile) => {
                              const selected = viewport.profileId === profile.id;
                              const sizeLabel =
                                profile.width && profile.height
                                  ? `${profile.width}×${profile.height}`
                                  : "自适应";
                              return (
                                <button
                                  key={profile.id}
                                  type="button"
                                  role="option"
                                  aria-selected={selected}
                                  aria-label={formatProfileOptionLabel(profile)}
                                  data-testid={`preview-device-option-${profile.id}`}
                                  onClick={() => {
                                    setViewportTouched(true);
                                    setViewport(
                                      createViewportForProfile(
                                        profile.id,
                                        Boolean(viewport.showSafeArea),
                                      ),
                                    );
                                    setDeviceMenuOpen(false);
                                  }}
                                  className={`flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left transition ${
                                    selected
                                      ? "bg-[var(--gs-accent-soft)] text-[var(--gs-text)] font-semibold"
                                      : "hover:bg-[var(--gs-surface-hover)] text-[var(--gs-text)]"
                                  }`}
                                >
                                  <span className="flex min-w-0 items-center gap-1.5">
                                    <span className="truncate">{profile.label}</span>
                                    {profile.cutoutType !== "none" && (
                                      <span className="shrink-0 rounded bg-[var(--gs-surface-subtle)] px-1 py-0.5 text-[9.5px] leading-none gs-text-muted">
                                        {getCutoutLabel(profile.cutoutType)}
                                      </span>
                                    )}
                                  </span>
                                  <span className="shrink-0 font-mono text-[10.5px] gs-text-muted tabular-nums">
                                    {sizeLabel} · {profile.ratioLabel}
                                  </span>
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  <div className="shrink-0 mt-2 border-t border-[var(--gs-border-subtle)] pt-2 px-1 space-y-1.5">
                    <div className="text-[10px] font-semibold uppercase tracking-wide gs-text-muted px-1">
                      自定义分辨率
                    </div>
                    <div className="flex items-center gap-1.5">
                      <input
                        type="number"
                        min={160}
                        max={PREVIEW_CUSTOM_MAX_DIMENSION}
                        data-testid="preview-custom-width-input"
                        aria-label="自定义宽度"
                        value={customWidthInput}
                        onChange={(e) => setCustomWidthInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") handleApplyCustomResolution();
                        }}
                        className="gs-input h-7 w-20 rounded-md border px-2 font-mono text-[11px] tabular-nums"
                      />
                      <span className="gs-text-muted text-[11px]">×</span>
                      <input
                        type="number"
                        min={120}
                        max={PREVIEW_CUSTOM_MAX_DIMENSION}
                        data-testid="preview-custom-height-input"
                        aria-label="自定义高度"
                        value={customHeightInput}
                        onChange={(e) => setCustomHeightInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") handleApplyCustomResolution();
                        }}
                        className="gs-input h-7 w-20 rounded-md border px-2 font-mono text-[11px] tabular-nums"
                      />
                      <button
                        type="button"
                        data-testid="preview-custom-apply-btn"
                        onClick={handleApplyCustomResolution}
                        className="gs-btn-primary h-7 flex-1 rounded-md px-2.5 text-[11px] font-medium"
                      >
                        应用
                      </button>
                    </div>
                    {renderScaleNote && (
                      <div
                        data-testid="preview-render-scale-note"
                        className="px-1 text-[10px] gs-text-muted"
                      >
                        {renderScaleNote}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>

            <button
              type="button"
              data-testid="preview-viewport-flip"
              disabled={viewport.profileId === "responsive"}
              title={
                viewport.profileId === "responsive"
                  ? "选择固定设备或自定义分辨率后可切换横竖屏"
                  : "切换横竖屏"
              }
              aria-label="切换横竖屏"
              onClick={() => {
                setViewportTouched(true);
                setViewport((prev) => flipPreviewViewportOrientation(prev));
              }}
              className="gs-btn-ghost inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <StudioIcon name="arrow-up-down" size="xs" />
              <span>横竖</span>
            </button>

            <button
              type="button"
              data-testid="preview-safe-area-toggle"
              aria-pressed={Boolean(viewport.showSafeArea)}
              title="显示 / 隐藏安全区参考线与异形屏边距"
              onClick={() => {
                setViewport((prev) => ({
                  ...prev,
                  showSafeArea: !prev.showSafeArea,
                }));
              }}
              className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium transition ${
                viewport.showSafeArea
                  ? "border-[var(--gs-accent)] bg-[var(--gs-accent-soft)] text-[var(--gs-text)]"
                  : "gs-btn-ghost"
              }`}
            >
              <StudioIcon name="sliders" size="xs" />
              <span>安全区</span>
            </button>
          </div>
        )}

        {/* 右侧操作簇 */}
        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
          {activePluginMatch && canPreview && (
            <button
              type="button"
              data-testid="preview-fullscreen-toggle"
              aria-label={isFullscreen ? "退出全屏" : "全屏预览"}
              aria-pressed={isFullscreen}
              title={isFullscreen ? "退出全屏 (Esc)" : "全屏预览"}
              onClick={() => void toggleFullscreen()}
              className="gs-btn-ghost inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium"
            >
              <StudioIcon
                name={isFullscreen ? "minimize" : "maximize"}
                size="xs"
              />
              <span>{isFullscreen ? "退出全屏" : "全屏"}</span>
            </button>
          )}

          <button
            type="button"
            data-testid="preview-reload-button"
            onClick={handleReload}
            className="gs-btn-ghost inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium"
          >
            <StudioIcon name="refresh" size="xs" spin={loading} />
            <span>重新加载</span>
          </button>

          {activePluginMatch && canPreview && externalPreviewUrl && (
            <a
              href={externalPreviewUrl}
              target="_blank"
              rel="noreferrer"
              data-testid="preview-open-new-tab"
              className="gs-btn-ghost inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium"
            >
              <StudioIcon name="external-link" size="xs" />
              <span>新窗口</span>
            </a>
          )}

          {studio?.openPluginDock &&
            resolveActiveToolPlugins(
              defaultStudioToolPluginRegistry,
              studioPlugins,
            )
              .filter((entry) => {
                const action = entry.plugin.previewToolbarAction;
                if (!action) return false;
                if ((action.desktopOnly || entry.plugin.desktopOnly) && isCapacitorRuntime()) {
                  return false;
                }
                return true;
              })
              .map(({ plugin }) => {
                const action = plugin.previewToolbarAction!;
                const isDesktopOnly = Boolean(action.desktopOnly || plugin.desktopOnly);
                return (
                  <button
                    key={plugin.id}
                    type="button"
                    data-testid={action.testId}
                    onClick={() => {
                      const payload = action.buildPayload
                        ? action.buildPayload({ externalPreviewUrl })
                        : null;
                      studio.openPluginDock(plugin.id, payload);
                    }}
                    className={`${isDesktopOnly ? "hidden lg:inline-flex" : "inline-flex"} gs-btn-ghost items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium`}
                    title={action.title}
                  >
                    <StudioIcon name={action.icon} size="xs" />
                    <span>{action.label}</span>
                  </button>
                );
              })}

          {latestJob && (
            <button
              type="button"
              data-testid="preview-open-latest-report"
              onClick={() => onOpenReport(latestJob.id)}
              className="gs-btn-ghost inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium"
            >
              <StudioIcon name="file-text" size="xs" />
              <span>最新报告</span>
            </button>
          )}
        </div>
      </div>

      {/* 主舞台区：通过游戏预览插件注册表动态分发 */}
      <div
        ref={fullscreenContainerRef}
        data-testid="project-preview-fullscreen-container"
        data-fullscreen={isFullscreen ? "true" : "false"}
        className={
          isFullscreen
            ? "gs-preview-stage gs-preview-fullscreen fixed inset-0 z-[60] flex h-dvh w-full flex-col overflow-hidden"
            : "gs-preview-stage flex-1 min-h-0 flex flex-col overflow-hidden"
        }
      >
        {isFullscreen && (
          <div
            data-testid="preview-fullscreen-controls"
            className="gs-preview-fullscreen-controls pointer-events-none absolute inset-x-0 top-0 z-20 flex items-center justify-end gap-1.5"
          >
            {viewport.profileId !== "responsive" && (
              <button
                type="button"
                data-testid="preview-fullscreen-flip"
                aria-label="切换横竖屏"
                title="切换横竖屏"
                onClick={() => {
                  setViewportTouched(true);
                  setViewport((prev) => flipPreviewViewportOrientation(prev));
                }}
                className="gs-preview-fs-pill pointer-events-auto inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium transition"
              >
                <StudioIcon name="arrow-up-down" size="xs" />
                <span>横竖</span>
              </button>
            )}
            <button
              type="button"
              data-testid="preview-fullscreen-exit-floating"
              aria-label="退出全屏"
              title="退出全屏 (Esc)"
              onClick={() => void exitFullscreen()}
              className="gs-preview-fs-pill pointer-events-auto inline-flex items-center gap-1 rounded-full px-3 py-1 text-[11px] font-medium transition"
            >
              <StudioIcon name="minimize" size="xs" />
              <span>退出全屏</span>
            </button>
          </div>
        )}
        <div
          ref={fullscreenStageBodyRef}
          className={
            isFullscreen
              ? "gs-preview-fullscreen-body relative flex-1 min-h-0 w-full h-full overflow-hidden p-0 flex items-center justify-center"
              : "flex-1 min-h-0 overflow-auto gs-scroll-pane p-2.5 sm:p-6 flex items-center justify-center"
          }
        >
          {activePluginMatch ? (
            <PluginErrorBoundary
              pluginId={activePluginMatch.plugin.id}
              pluginName={activePluginMatch.plugin.name}
            >
              {activePluginMatch.plugin.renderStage({
                project,
                dispatchState,
                pluginRecord: activePluginMatch.record,
                viewport,
                bezelSizeClass,
                bezelStyle,
                reloadNonce,
                loading,
                onRefresh: handleReload,
                onBackToChat,
                onOpenReport,
                onOpenPluginStore: handleOpenPluginStore,
                onCanPreviewChange: handleCanPreviewChange,
                onSuggestDefaultViewport: handleSuggestDefaultViewport,
                isFullscreen,
                onToggleFullscreen: () => void toggleFullscreen(),
                onExitFullscreen: () => void exitFullscreen(),
              })}
            </PluginErrorBoundary>
          ) : disabledMatchingPlugin ? (
            <div
              data-testid="preview-plugin-disabled-card"
              className="gs-wiki-paper max-w-md w-full rounded-2xl p-6 text-center flex flex-col items-center gap-3.5"
            >
              <span className="gs-empty-medallion h-12 w-12">
                <StudioIcon name="blocks" size="lg" tone="warning" />
              </span>
              <div className="space-y-1.5">
                <h2 className="text-[14.5px] font-semibold text-[var(--gs-text)]">
                  「{disabledMatchingPlugin.manifest.name}」
                  {disabledMatchingPlugin.installed ? "已禁用" : "未安装"}
                </h2>
                <p className="text-xs gs-text-muted leading-relaxed">
                  当前项目类型为 {project.engineType.toUpperCase()}，需在设置中心的插件 Store 安装并启用「
                  {disabledMatchingPlugin.manifest.name}」后才能进行应用内预览。
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                <button
                  type="button"
                  data-testid="preview-open-plugin-store"
                  onClick={handleOpenPluginStore}
                  className="gs-btn-primary inline-flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-semibold"
                >
                  <StudioIcon name="settings" size="xs" />
                  <span>前往插件 Store 启用</span>
                </button>
                <button
                  type="button"
                  onClick={onBackToChat}
                  className="gs-btn-ghost inline-flex items-center gap-1 rounded-xl border px-3 py-1.5 text-xs font-medium"
                >
                  <StudioIcon name="message" size="xs" />
                  <span>返回对话</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="gs-wiki-paper max-w-lg w-full rounded-2xl p-6 space-y-5 text-left">
              <div className="flex items-start gap-3.5">
                <span className="gs-empty-medallion h-11 w-11 shrink-0">
                  <StudioIcon name="gamepad" size="lg" />
                </span>
                <div className="space-y-1 min-w-0">
                  <div className="flex items-center gap-2">
                    <h2 className="text-[15px] font-semibold text-[var(--gs-text)]">
                      {project.engineType.toUpperCase()} 原生引擎工程
                    </h2>
                    <span className="gs-badge gs-badge-neutral px-2 py-0.5 text-[10px]">
                      本地编辑器运行
                    </span>
                  </div>
                  <p className="text-xs gs-text-muted leading-relaxed">
                    当前暂无匹配的「{project.engineType.toUpperCase()}」预览插件。你可以在本地编辑器试玩，或前往设置中心插件 Store 注册新的游戏预览插件。
                  </p>
                </div>
              </div>

              <div className="gs-inspector-meta-cell flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-[10px] gs-text-muted">绑定工程路径</div>
                  <div className="mt-0.5 font-mono text-xs text-[var(--gs-text)] truncate">
                    {repoPath ?? "尚未绑定本地工程路径"}
                  </div>
                </div>
                {repoPath && (
                  <button
                    type="button"
                    onClick={() => void handleCopyPath()}
                    className="gs-btn-ghost inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium shrink-0"
                  >
                    <StudioIcon
                      name={copiedPath ? "check" : "copy"}
                      size="xs"
                    />
                    <span>{copiedPath ? "已复制" : "复制路径"}</span>
                  </button>
                )}
              </div>

              {latestJob && (
                <div className="gs-surface-subtle rounded-xl border p-3.5 flex items-center justify-between gap-3">
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`${getStatusBadgeClass(getWorkerStatusTone(latestJob.status))} px-1.5 py-0 text-[10px]`}
                      >
                        {getWorkerStatusLabel(latestJob.status)}
                      </span>
                      <span className="text-xs font-semibold text-[var(--gs-text)] truncate">
                        {latestJob.taskTitle}
                      </span>
                    </div>
                    <div className="text-[11px] gs-text-muted truncate">
                      最新执行 · {latestJob.roleLabel} ({latestJob.agentId})
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onOpenReport(latestJob.id)}
                    className="gs-btn-primary rounded-lg px-3 py-1.5 text-xs font-semibold shrink-0"
                  >
                    查看报告
                  </button>
                </div>
              )}

              <div className="flex items-center justify-end">
                <button
                  type="button"
                  data-testid="preview-open-plugin-store"
                  onClick={handleOpenPluginStore}
                  className="gs-btn-ghost inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium"
                >
                  <StudioIcon name="blocks" size="xs" />
                  <span>前往插件 Store 扩展</span>
                </button>
              </div>
            </div>
          )}
        </div>

        {/* 底部 QA 验收截图画廊条 */}
        {!isFullscreen && galleryItems.length > 0 && (
          <div
            data-testid="preview-qa-screenshots"
            className="gs-surface shrink-0 border-t px-3.5 py-2.5 sm:px-5 sm:py-3 space-y-2 sm:space-y-2.5"
          >
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--gs-text)]">
                <StudioIcon name="image" size="sm" tone="secondary" />
                <span>验收截图与视觉产出 ({galleryItems.length})</span>
              </span>
              <span className="hidden sm:inline text-[11px] gs-text-muted">
                点击缩略图放大检视
              </span>
            </div>
            <div className="flex gap-2.5 overflow-x-auto pb-1 gs-scroll-pane">
              {galleryItems.map((shot, idx) => (
                <InlineMediaThumbnail
                  key={shot.id}
                  item={shot}
                  variant="strip"
                  onOpen={() => setLightboxIdx(idx)}
                />
              ))}
            </div>
          </div>
        )}
      </div>

      {/* 截图放大检视 Lightbox */}
      <MediaLightbox
        open={lightboxIdx !== null && galleryItems.length > 0}
        items={galleryItems}
        index={lightboxIdx ?? 0}
        onIndexChange={(next) => setLightboxIdx(next)}
        onClose={() => setLightboxIdx(null)}
        dialogAriaLabel="验收截图放大预览"
      />
    </div>
  );
}

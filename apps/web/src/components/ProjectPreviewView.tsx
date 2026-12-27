import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { createPortal } from "react-dom";
import type { Project, StudioPluginRecord } from "@gamestudio/protocol";
import { StudioIcon } from "./icons";
import { useOptionalStudio } from "../lib/store";
import {
  publishPreviewCol2StageSnapshot,
  setPreviewCol2Viewport,
  usePreviewCol2ProjectState,
  type PreviewArtifactShot,
  type PreviewBuildReportItem,
} from "../lib/v3/preview-col2-store";
import { useOptionalWorkspaceV3 } from "../lib/v3/workspace-context";
import { setGlobalPreviewProjectId } from "../lib/v3/workspace-scope";
import { api, type ProjectDispatchState } from "../lib/api";
import { Button } from "./ui/Button";
import { FilterTrigger } from "./ui/FilterTrigger";
import { IconActionButton } from "./ui/IconActionButton";
import { StatusDot } from "./ui/StatusDot";
import { StudioTooltip } from "./ui/StudioTooltip";
import { RightDockUtilityCluster } from "./right-dock";
import { Col2RestoreTrigger } from "./v3/shell/Col2DomainHost";
import "../styles/v3/preview-team-v2.css";
import {
  getWorkerStatusLabel,
  getWorkerStatusTone,
  sortJobsNewestFirst,
} from "../lib/inspector-ordering";
import { isCapacitorRuntime, resolveApiUrl, resolveMediaUrl } from "../lib/runtime";
import type { MediaLightboxItem } from "../lib/media-viewer";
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
  type PreviewToolbarSlots,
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
import {
  useOptionalRightDockActions,
  type RightDockOverflowMenuItem,
} from "../lib/right-dock";

export interface ProjectPreviewViewProps {
  project: Project;
  dispatchState: ProjectDispatchState | null;
  loading: boolean;
  onRefresh: () => void;
  onOpenReport: (jobId?: string | null) => void;
  onBackToChat: () => void;
  studioPlugins?: ReadonlyArray<StudioPluginRecord>;
  onOpenPluginStore?: () => void;
  onLiveActiveChange?: (active: boolean) => void;
  onSwitchToFullWidth?: () => void;
  onSwitchToSideDock?: () => void;
  variant?: "page" | "dock";
  active?: boolean;
  wide?: boolean;
  initialMode?: string | null;
  onRegisterOverflowItems?: (items: RightDockOverflowMenuItem[]) => void;
}

interface FloatingPos {
  top: number;
  right: number;
}

function computeAnchoredRightPos(triggerEl: HTMLElement | null): FloatingPos {
  if (!triggerEl || typeof window === "undefined") {
    return { top: 44, right: 8 };
  }
  const rect = triggerEl.getBoundingClientRect();
  const top = Math.max(8, Math.min(window.innerHeight - 80, rect.bottom + 6));
  const right = Math.max(8, window.innerWidth - rect.right);
  return { top, right };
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
  onLiveActiveChange,
  onSwitchToFullWidth,
  onSwitchToSideDock,
  variant = "page",
  active = true,
  wide = false,
  initialMode = null,
  onRegisterOverflowItems,
}: ProjectPreviewViewProps) {
  const studio =
    typeof useOptionalStudio === "function" ? useOptionalStudio() : null;
  const rightDockActions =
    typeof useOptionalRightDockActions === "function"
      ? useOptionalRightDockActions()
      : null;
  const v3 =
    typeof useOptionalWorkspaceV3 === "function"
      ? useOptionalWorkspaceV3()
      : null;
  const previewCol2 = usePreviewCol2ProjectState(
    variant === "page" ? project.id : null,
  );
  useGamePreviewPlugins(defaultGamePreviewPluginRegistry);
  useStudioToolPlugins(defaultStudioToolPluginRegistry);

  const [liveActive, setLiveActive] = useState(false);
  const handleLiveActiveChange = useCallback(
    (nextActive: boolean) => {
      setLiveActive(nextActive);
      onLiveActiveChange?.(nextActive);
    },
    [onLiveActiveChange],
  );

  const rootRef = useRef<HTMLDivElement | null>(null);
  const [containerWidth, setContainerWidth] = useState(0);
  const [modeSlotEl, setModeSlotEl] = useState<HTMLDivElement | null>(null);
  const [quickSlotEl, setQuickSlotEl] = useState<HTMLDivElement | null>(null);
  const [overflowSlotEl, setOverflowSlotEl] = useState<HTMLDivElement | null>(null);

  const [viewport, setViewportState] = useState<GamePreviewViewport>(() =>
    variant === "page" && previewCol2.viewportRevision > 0
      ? { ...previewCol2.viewport }
      : { ...DEFAULT_RESPONSIVE_VIEWPORT },
  );
  const [viewportTouched, setViewportTouched] = useState(
    () => variant === "page" && previewCol2.viewportRevision > 0,
  );
  const [capturingScreenshot, setCapturingScreenshot] = useState(false);
  const lastSyncedCol2ViewportRevRef = useRef(previewCol2.viewportRevision);
  const lastHandledReloadSeqRef = useRef(previewCol2.reloadSeq);
  const lastHandledScreenshotSeqRef = useRef(previewCol2.screenshotSeq);

  const viewportRef = useRef(viewport);
  viewportRef.current = viewport;

  const setViewport = useCallback(
    (
      updater:
        | GamePreviewViewport
        | ((prev: GamePreviewViewport) => GamePreviewViewport),
    ) => {
      const next =
        typeof updater === "function" ? updater(viewportRef.current) : updater;
      viewportRef.current = next;
      setViewportState(next);
      if (variant === "page") {
        setPreviewCol2Viewport(project.id, next, "col3");
      }
    },
    [project.id, variant],
  );
  const [deviceMenuOpen, setDeviceMenuOpen] = useState(false);
  const [overflowMenuOpen, setOverflowMenuOpen] = useState(false);
  const [deviceMenuPos, setDeviceMenuPos] = useState<FloatingPos>({ top: 44, right: 8 });
  const [overflowMenuPos, setOverflowMenuPos] = useState<FloatingPos>({ top: 44, right: 8 });
  const [customWidthInput, setCustomWidthInput] = useState("1280");
  const [customHeightInput, setCustomHeightInput] = useState("720");

  const deviceTriggerRef = useRef<HTMLButtonElement | null>(null);
  const devicePopoverRef = useRef<HTMLDivElement | null>(null);
  const overflowTriggerRef = useRef<HTMLButtonElement | null>(null);
  const overflowPopoverRef = useRef<HTMLDivElement | null>(null);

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

  const effectiveProject = useMemo<Project>(() => {
    if (variant !== "page" || !previewCol2.selectedSource) return project;
    if (previewCol2.selectedSource === project.engineType) return project;
    return {
      ...project,
      engineType: previewCol2.selectedSource,
    };
  }, [previewCol2.selectedSource, project, variant]);

  const activePluginMatch = useMemo(
    () =>
      resolveActiveGamePreviewPlugin(
        defaultGamePreviewPluginRegistry,
        effectiveProject,
        studioPlugins,
      ),
    [effectiveProject, studioPlugins],
  );

  const disabledMatchingPlugin = useMemo(
    () =>
      activePluginMatch
        ? null
        : findDisabledMatchingPreviewPlugin(effectiveProject, studioPlugins),
    [activePluginMatch, effectiveProject, studioPlugins],
  );

  const isCompactToolbar =
    variant === "dock"
      ? containerWidth === 0
        ? !wide
        : containerWidth < 540
      : containerWidth > 0 && containerWidth < 540;

  useEffect(() => {
    if (!modeSlotEl || typeof document === "undefined") return;
    const syncWebglIcon = () => {
      const webglBtn = modeSlotEl.querySelector<HTMLButtonElement>(
        '[data-testid="unity-mode-webgl"]',
      );
      if (!webglBtn) return;
      const existingIcon = webglBtn.querySelector<SVGElement>(
        '[data-preview-webgl-icon="true"]',
      );
      if (isCompactToolbar) {
        existingIcon?.remove();
        return;
      }
      webglBtn.classList.add("inline-flex", "items-center", "gap-1");
      if (!webglBtn.querySelector("svg")) {
        const svgNS = "http://www.w3.org/2000/svg";
        const svg = document.createElementNS(svgNS, "svg");
        svg.setAttribute("data-preview-webgl-icon", "true");
        svg.setAttribute("width", "12");
        svg.setAttribute("height", "12");
        svg.setAttribute("viewBox", "0 0 24 24");
        svg.setAttribute("fill", "none");
        svg.setAttribute("stroke", "currentColor");
        svg.setAttribute("stroke-width", "1.75");
        svg.setAttribute("stroke-linecap", "round");
        svg.setAttribute("stroke-linejoin", "round");
        svg.setAttribute("aria-hidden", "true");
        svg.setAttribute("class", "shrink-0");
        const circle = document.createElementNS(svgNS, "circle");
        circle.setAttribute("cx", "12");
        circle.setAttribute("cy", "12");
        circle.setAttribute("r", "10");
        const pathA = document.createElementNS(svgNS, "path");
        pathA.setAttribute("d", "M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20");
        const pathB = document.createElementNS(svgNS, "path");
        pathB.setAttribute("d", "M2 12h20");
        svg.append(circle, pathA, pathB);
        webglBtn.prepend(svg);
      }
    };
    syncWebglIcon();
    if (typeof MutationObserver === "undefined") return;
    const obs = new MutationObserver(() => syncWebglIcon());
    obs.observe(modeSlotEl, { childList: true, subtree: true });
    return () => obs.disconnect();
  }, [isCompactToolbar, modeSlotEl]);

  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const sync = () => {
      const w = Math.floor(el.getBoundingClientRect().width);
      if (w > 0) {
        setContainerWidth((prev) => (Math.abs(prev - w) < 2 ? prev : w));
      }
    };
    sync();
    const ro =
      typeof ResizeObserver !== "undefined" ? new ResizeObserver(sync) : null;
    ro?.observe(el);
    window.addEventListener("resize", sync);
    return () => {
      ro?.disconnect();
      window.removeEventListener("resize", sync);
    };
  }, [active, wide]);

  useEffect(() => {
    setReloadNonce(0);
    setLightboxIdx(null);
    if (variant !== "page") {
      setViewportState({ ...DEFAULT_RESPONSIVE_VIEWPORT });
      setViewportTouched(false);
    }
    setDeviceMenuOpen(false);
    setOverflowMenuOpen(false);
    setCanPreview(effectiveProject.engineType === "web");
    setExternalPreviewUrl(null);
    setLiveActive(false);
    void exitFullscreen();
  }, [project.id, effectiveProject.engineType, exitFullscreen, variant]);

  // Sync viewport chosen in Col 2 into Col 3 center stage
  useEffect(() => {
    if (variant !== "page") return;
    if (previewCol2.viewportRevision === lastSyncedCol2ViewportRevRef.current) {
      return;
    }
    lastSyncedCol2ViewportRevRef.current = previewCol2.viewportRevision;
    if (previewCol2.lastViewportWriter === "col2") {
      setViewportTouched(true);
      setViewportState({ ...previewCol2.viewport });
    }
  }, [
    previewCol2.lastViewportWriter,
    previewCol2.viewport,
    previewCol2.viewportRevision,
    variant,
  ]);

  useEffect(() => {
    if (isFullscreen) {
      setDeviceMenuOpen(false);
      setOverflowMenuOpen(false);
      setLightboxIdx(null);
    }
  }, [isFullscreen]);

  useEffect(() => {
    if (!active) {
      setDeviceMenuOpen(false);
      setOverflowMenuOpen(false);
    }
  }, [active]);

  useLayoutEffect(() => {
    if (!deviceMenuOpen) return;
    const update = () => setDeviceMenuPos(computeAnchoredRightPos(deviceTriggerRef.current));
    update();
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, true);
    return () => {
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update, true);
    };
  }, [deviceMenuOpen]);

  useLayoutEffect(() => {
    if (!overflowMenuOpen) return;
    const update = () => setOverflowMenuPos(computeAnchoredRightPos(overflowTriggerRef.current));
    update();
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, true);
    return () => {
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update, true);
    };
  }, [overflowMenuOpen]);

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
      typeof window !== "undefined" &&
      typeof window.requestAnimationFrame === "function"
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
      const target = ev.target;
      if (!(target instanceof Node)) return;
      if (deviceTriggerRef.current?.contains(target)) return;
      if (devicePopoverRef.current?.contains(target)) return;
      setDeviceMenuOpen(false);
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

  useEffect(() => {
    if (!overflowMenuOpen) return;
    const onDocMouseDown = (ev: MouseEvent) => {
      const target = ev.target;
      if (!(target instanceof Node)) return;
      if (overflowTriggerRef.current?.contains(target)) return;
      if (overflowPopoverRef.current?.contains(target)) return;
      if (
        target instanceof Element &&
        target.closest('[role="listbox"]') !== null
      ) {
        return;
      }
      setOverflowMenuOpen(false);
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") setOverflowMenuOpen(false);
    };
    document.addEventListener("mousedown", onDocMouseDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onDocMouseDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [overflowMenuOpen]);

  const closeOverflowMenu = useCallback(() => {
    setOverflowMenuOpen(false);
  }, []);

  const toolbarSlots = useMemo<PreviewToolbarSlots>(
    () => ({
      modeEl: modeSlotEl,
      quickEl: quickSlotEl,
      overflowEl: overflowSlotEl,
      closeOverflowMenu,
      compact: isCompactToolbar,
    }),
    [closeOverflowMenu, isCompactToolbar, modeSlotEl, overflowSlotEl, quickSlotEl],
  );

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

  const handleReload = useCallback(() => {
    setOverflowMenuOpen(false);
    setReloadNonce((n) => n + 1);
    onRefresh();
  }, [onRefresh]);

  const openSideDock =
    rightDockActions?.openRightDockPane ?? studio?.openRightDockPane;

  const handleCaptureScreenshot = useCallback(async () => {
    if (capturingScreenshot) return;
    setCapturingScreenshot(true);
    try {
      if (
        effectiveProject.engineType === "unity" &&
        typeof api.captureUnityLiveScreenshot === "function"
      ) {
        await api.captureUnityLiveScreenshot(project.id).catch(() => null);
      }
      onRefresh();
      if (galleryItems.length > 0) {
        const newest = galleryItems[0]!;
        if (
          typeof window !== "undefined" &&
          window.innerWidth >= 1024 &&
          openSideDock
        ) {
          openSideDock({
            kind: "image_viewer",
            title: newest.title,
            payload: {
              src: newest.src,
              alt: newest.alt,
              title: newest.title,
              sourcePath: newest.sourcePath,
              sourceLabel: newest.sourceLabel,
              gallery: galleryItems,
            },
          });
        } else {
          setLightboxIdx(0);
        }
      }
    } finally {
      setCapturingScreenshot(false);
    }
  }, [
    capturingScreenshot,
    effectiveProject.engineType,
    galleryItems,
    onRefresh,
    openSideDock,
    project.id,
  ]);

  // Publish stage live status, screenshots and build reports to Col 2
  useEffect(() => {
    if (variant !== "page") return;
    const shots: PreviewArtifactShot[] = galleryItems.map((item) => ({
      id: item.id,
      src: item.src,
      title: item.title ?? item.alt,
      alt: item.alt,
      sourcePath: item.sourcePath,
      sourceLabel: item.sourceLabel,
    }));
    const reports: PreviewBuildReportItem[] = sortedJobs
      .slice(0, 8)
      .map((job) => {
        const tone = getWorkerStatusTone(job.status);
        return {
          id: job.id,
          title: job.taskTitle,
          status: job.status,
          statusLabel: getWorkerStatusLabel(job.status),
          statusTone:
            tone === "success" || tone === "warning" || tone === "danger"
              ? tone
              : tone === "info"
                ? "accent"
                : "neutral",
          updatedAt: job.finishedAt ?? job.updatedAt ?? job.startedAt ?? job.createdAt,
        };
      });
    publishPreviewCol2StageSnapshot(project.id, {
      liveActive,
      canPreview,
      screenshots: shots,
      buildReports: reports,
    });
  }, [canPreview, galleryItems, liveActive, project.id, sortedJobs, variant]);

  // Execute Col 2 [RotateCw] reload requests
  useEffect(() => {
    if (variant !== "page") return;
    if (previewCol2.reloadSeq === lastHandledReloadSeqRef.current) return;
    lastHandledReloadSeqRef.current = previewCol2.reloadSeq;
    handleReload();
  }, [handleReload, previewCol2.reloadSeq, variant]);

  // Execute Col 2 [Camera] screenshot requests
  useEffect(() => {
    if (variant !== "page") return;
    if (previewCol2.screenshotSeq === lastHandledScreenshotSeqRef.current) {
      return;
    }
    lastHandledScreenshotSeqRef.current = previewCol2.screenshotSeq;
    void handleCaptureScreenshot();
  }, [handleCaptureScreenshot, previewCol2.screenshotSeq, variant]);

  // Enforce strict C1: zero dual highlight between Col 3 center preview and RightDock game_preview
  const dockPreviewActive = Boolean(
    studio?.rightDockOpen && studio?.activeRightDockTab?.kind === "game_preview",
  );
  const prevDockPreviewActiveRef = useRef(dockPreviewActive);
  useEffect(() => {
    if (variant !== "page" || !active) return;
    const dockPreviewTab = studio?.rightDockTabs?.find(
      (t) => t.kind === "game_preview",
    );
    if (dockPreviewTab) {
      studio?.closeRightDockTab?.(dockPreviewTab.id);
    }
    prevDockPreviewActiveRef.current = false;
  }, [active, project.id, variant]);

  useEffect(() => {
    if (variant !== "page" || !active) {
      prevDockPreviewActiveRef.current = dockPreviewActive;
      return;
    }
    if (!prevDockPreviewActiveRef.current && dockPreviewActive) {
      if (v3?.enterProjectBoard) {
        v3.enterProjectBoard(project.id, { navigationMode: "peer" });
      } else {
        onBackToChat();
      }
    }
    prevDockPreviewActiveRef.current = dockPreviewActive;
  }, [active, dockPreviewActive, onBackToChat, project.id, v3, variant]);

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

  const engineDisplayLabel =
    project.engineType === "custom"
      ? "自定义引擎"
      : project.engineType === "web"
        ? "Web"
        : project.engineType === "unity"
          ? "Unity"
          : project.engineType === "godot"
            ? "Godot"
            : project.engineType === "unreal"
              ? "Unreal"
              : String(project.engineType).toUpperCase();
  const effectiveLogicalSize = resolveEffectiveLogicalSize(viewport);
  const viewportSummary = formatViewportSummaryLabel(viewport);
  const renderScaleNote = resolveRenderScaleDescription(viewport);
  const responsiveProfile = getPreviewDeviceProfile("responsive");
  const bezelSizeClass = isFullscreen
    ? !effectiveLogicalSize
      ? "w-full h-full"
      : "shrink-0"
    : !effectiveLogicalSize
      ? "w-full h-full min-h-0"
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
    return {
      aspectRatio: `${effectiveLogicalSize.width} / ${effectiveLogicalSize.height}`,
      maxWidth: "100%",
      maxHeight: "100%",
    };
  }, [effectiveLogicalSize, fullscreenBodySize, isFullscreen]);

  const activeToolActions = useMemo(
    () =>
      studio?.openPluginDock
        ? resolveActiveToolPlugins(
            defaultStudioToolPluginRegistry,
            studioPlugins,
          ).filter((entry) => {
            const action = entry.plugin.previewToolbarAction;
            if (!action) return false;
            if (
              (action.desktopOnly || entry.plugin.desktopOnly) &&
              isCapacitorRuntime()
            ) {
              return false;
            }
            return true;
          })
        : [],
    [studio?.openPluginDock, studioPlugins],
  );

  const canSwitchToFullWidth =
    variant === "dock" && Boolean(onSwitchToFullWidth);
  const canSwitchToSideDock =
    variant === "page" &&
    Boolean(onSwitchToSideDock || openSideDock);

  const handleSwitchLayoutMode = useCallback(() => {
    setDeviceMenuOpen(false);
    setOverflowMenuOpen(false);
    if (variant === "dock") {
      if (onSwitchToFullWidth) {
        onSwitchToFullWidth();
        return;
      }
      if (v3?.isAllProjectsScope) {
        setGlobalPreviewProjectId(project.id);
      }
      studio?.openProjectView?.(project.id, "preview", {
        navigationMode: "peer",
      });
      onBackToChat();
      return;
    }
    if (onSwitchToSideDock) {
      onSwitchToSideDock();
      return;
    }
    openSideDock?.({
      kind: "game_preview",
      singletonKey: "game_preview",
      title: `预览 · ${project.name}`,
      payload: { projectId: project.id, mode: null },
    });
    if (v3?.enterProjectBoard) {
      v3.enterProjectBoard(project.id, { navigationMode: "peer" });
    } else {
      onBackToChat();
    }
  }, [
    onBackToChat,
    onSwitchToFullWidth,
    onSwitchToSideDock,
    openSideDock,
    project.id,
    project.name,
    studio,
    v3,
    variant,
  ]);

  const deviceDropdownPortal =
    deviceMenuOpen &&
    activePluginMatch &&
    canPreview &&
    typeof document !== "undefined"
      ? createPortal(
          <div
            ref={devicePopoverRef}
            data-testid="preview-device-dropdown-menu"
            data-gs-overlay="true"
            role="listbox"
            aria-label="设备与分辨率预设"
            className="gs-select-popover gs-v2-preview-dropdown gs-ring-hairline-menu gs-squircle z-[65] flex flex-col overflow-hidden w-[360px] max-w-[calc(100vw-24px)] max-h-[min(540px,calc(100vh-148px))] p-2.5 text-xs"
            style={{
              position: "fixed",
              top: `${deviceMenuPos.top}px`,
              right: `${deviceMenuPos.right}px`,
            }}
          >
            <div
              role="group"
              aria-label="快捷比例预设"
              className="gs-v2-preview-preset-seg shrink-0"
            >
              {(
                [
                  { id: "responsive", testId: "preview-quick-preset-responsive", label: "自适应" },
                  { id: "desktop-16-9-fhd", testId: "preview-quick-preset-16-9", label: "16:9" },
                  { id: "phone-16-9-legacy", testId: "preview-quick-preset-9-16", label: "9:16" },
                ] as const
              ).map((preset) => {
                const isSelected = viewport.profileId === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    data-testid={preset.testId}
                    data-active={isSelected ? "true" : "false"}
                    aria-pressed={isSelected}
                    onClick={() => {
                      setViewportTouched(true);
                      setViewport(
                        createViewportForProfile(
                          preset.id,
                          Boolean(viewport.showSafeArea),
                        ),
                      );
                      setDeviceMenuOpen(false);
                    }}
                    className="gs-v2-preview-preset-btn"
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain gs-scroll-pane pr-0.5">
              {responsiveProfile && (
                <div className="mb-2 gs-hairline-b pb-1.5">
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
                        ? "bg-[var(--surface-selected,var(--gs-accent-soft))] text-[var(--foreground,var(--gs-text))] font-semibold"
                        : "hover:bg-[var(--surface-hover,var(--gs-surface-hover))] text-[var(--foreground,var(--gs-text))]"
                    }`}
                  >
                    <span className="truncate">{responsiveProfile.label}</span>
                    <span className="shrink-0 font-mono text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))] tabular-nums">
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
                    <div className="px-2 py-1 text-[11px] font-medium text-[var(--faint-foreground,var(--gs-text-muted))]">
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
                                ? "bg-[var(--surface-selected,var(--gs-accent-soft))] text-[var(--foreground,var(--gs-text))] font-semibold"
                                : "hover:bg-[var(--surface-hover,var(--gs-surface-hover))] text-[var(--foreground,var(--gs-text))]"
                            }`}
                          >
                            <span className="flex min-w-0 items-center gap-1.5">
                              <span className="truncate">{profile.label}</span>
                              {profile.cutoutType !== "none" && (
                                <span className="shrink-0 text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                                  · {getCutoutLabel(profile.cutoutType)}
                                </span>
                              )}
                            </span>
                            <span className="shrink-0 font-mono text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))] tabular-nums">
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

            <div className="shrink-0 mt-2 gs-hairline-t pt-2 px-1 space-y-1.5">
              <div className="text-[11px] font-medium text-[var(--faint-foreground,var(--gs-text-muted))] px-1">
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
                  className="gs-v2-input h-7 w-20 px-2 font-mono text-[11px] tabular-nums"
                />
                <span className="text-[var(--muted-foreground,var(--gs-text-muted))] text-[11px]">×</span>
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
                  className="gs-v2-input h-7 w-20 px-2 font-mono text-[11px] tabular-nums"
                />
                <button
                  type="button"
                  data-testid="preview-custom-apply-btn"
                  onClick={handleApplyCustomResolution}
                  className="gs-v2-btn-pri h-7 flex-1 px-2.5 text-[12px]"
                >
                  应用
                </button>
              </div>
              {renderScaleNote && (
                <div
                  data-testid="preview-render-scale-note"
                  className="px-1 text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]"
                >
                  {renderScaleNote}
                </div>
              )}
            </div>
          </div>,
          document.body,
        )
      : null;

  const dockOverflowDelegated = Boolean(variant === "dock" && onRegisterOverflowItems);
  const showDockStreamControlsBtn = Boolean(
    dockOverflowDelegated && activePluginMatch?.plugin.providesModeSwitcher,
  );
  const showLocalOverflowTrigger = !dockOverflowDelegated || showDockStreamControlsBtn;

  const latestOverflowActionsRef = useRef({
    flipViewport: () => {
      setViewportTouched(true);
      setViewport((prev) => flipPreviewViewportOrientation(prev));
    },
    captureScreenshot: () => {
      void handleCaptureScreenshot();
    },
    toggleSafeArea: () => {
      setViewport((prev) => ({
        ...prev,
        showSafeArea: !prev.showSafeArea,
      }));
    },
    reload: handleReload,
    openReport: (jobId: string) => onOpenReport(jobId),
    openPluginDock: (pluginId: string, payload: Record<string, unknown> | null | undefined) => {
      studio?.openPluginDock?.(pluginId, payload);
    },
  });
  latestOverflowActionsRef.current = {
    flipViewport: () => {
      setViewportTouched(true);
      setViewport((prev) => flipPreviewViewportOrientation(prev));
    },
    captureScreenshot: () => {
      void handleCaptureScreenshot();
    },
    toggleSafeArea: () => {
      setViewport((prev) => ({
        ...prev,
        showSafeArea: !prev.showSafeArea,
      }));
    },
    reload: handleReload,
    openReport: (jobId: string) => onOpenReport(jobId),
    openPluginDock: (pluginId: string, payload: Record<string, unknown> | null | undefined) => {
      studio?.openPluginDock?.(pluginId, payload);
    },
  };

  useEffect(() => {
    if (!dockOverflowDelegated || !onRegisterOverflowItems) return;
    const items: RightDockOverflowMenuItem[] = [];
    if (activePluginMatch && canPreview) {
      if (isCompactToolbar) {
        items.push({
          id: "flip-viewport",
          label: "切换横竖屏",
          icon: "smartphone",
          disabled: viewport.profileId === "responsive",
          testId: "preview-viewport-flip",
          onSelect: () => latestOverflowActionsRef.current.flipViewport(),
        });
      }
      items.push(
        {
          id: "capture-screenshot",
          label: "截取当前画面",
          icon: "camera",
          disabled: capturingScreenshot,
          testId: "preview-screenshot-btn",
          onSelect: () => latestOverflowActionsRef.current.captureScreenshot(),
        },
        {
          id: "safe-area",
          label: viewport.showSafeArea ? "隐藏安全区参考线" : "安全区参考线",
          icon: "sliders",
          testId: "preview-safe-area-toggle",
          onSelect: () => latestOverflowActionsRef.current.toggleSafeArea(),
        },
      );
    }
    items.push({
      id: "reload-preview",
      label: "重新加载",
      icon: "refresh",
      testId: "preview-reload-button",
      onSelect: () => latestOverflowActionsRef.current.reload(),
    });
    if (activePluginMatch && canPreview && externalPreviewUrl) {
      items.push({
        id: "open-external",
        label: "新窗口打开",
        icon: "external-link",
        testId: "preview-open-new-tab",
        onSelect: () => {
          window.open(externalPreviewUrl, "_blank", "noopener,noreferrer");
        },
      });
    }
    for (const { plugin } of activeToolActions) {
      const action = plugin.previewToolbarAction!;
      items.push({
        id: `plugin-${plugin.id}`,
        label: action.label,
        icon: action.icon,
        testId: action.testId,
        onSelect: () => {
          const payload = action.buildPayload
            ? action.buildPayload({ externalPreviewUrl })
            : null;
          latestOverflowActionsRef.current.openPluginDock(plugin.id, payload);
        },
      });
    }
    if (latestJob) {
      items.push({
        id: "open-latest-report",
        label: "最新报告",
        icon: "file-text",
        testId: "preview-open-latest-report",
        onSelect: () => latestOverflowActionsRef.current.openReport(latestJob.id),
      });
    }
    onRegisterOverflowItems(items);
    return () => onRegisterOverflowItems([]);
  }, [
    activePluginMatch,
    activeToolActions,
    canPreview,
    capturingScreenshot,
    dockOverflowDelegated,
    externalPreviewUrl,
    isCompactToolbar,
    latestJob?.id,
    onRegisterOverflowItems,
    viewport.profileId,
    viewport.showSafeArea,
  ]);

  const overflowMenuPortal =
    overflowMenuOpen && typeof document !== "undefined"
      ? createPortal(
          <div
            ref={overflowPopoverRef}
            data-testid="preview-overflow-menu"
            data-gs-overlay="true"
            role="menu"
            aria-label="更多预览选项"
            style={{
              position: "fixed",
              top: `${overflowMenuPos.top}px`,
              right: `${overflowMenuPos.right}px`,
            }}
            className="gs-select-popover gs-v2-preview-dropdown gs-ring-hairline-menu gs-squircle z-[65] w-60 max-w-[calc(100vw-24px)] p-1.5 text-xs space-y-1"
          >
            <div
              ref={setOverflowSlotEl}
              className="empty:hidden space-y-1 pb-1 mb-1 gs-hairline-b"
            />

            {!showDockStreamControlsBtn && activePluginMatch && canPreview && (
              <>
                {isCompactToolbar && (
                  <button
                    type="button"
                    role="menuitem"
                    data-testid="preview-viewport-flip"
                    disabled={viewport.profileId === "responsive"}
                    onClick={() => {
                      setViewportTouched(true);
                      setViewport((prev) => flipPreviewViewportOrientation(prev));
                      setOverflowMenuOpen(false);
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[12px] text-[var(--foreground,var(--gs-text))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))] disabled:opacity-45 transition"
                  >
                    <StudioIcon name="smartphone" size="xs" tone="muted" />
                    <span className="truncate">切换横竖屏</span>
                  </button>
                )}
                <button
                  type="button"
                  role="menuitem"
                  data-testid="preview-screenshot-btn"
                  disabled={capturingScreenshot}
                  onClick={() => {
                    setOverflowMenuOpen(false);
                    void handleCaptureScreenshot();
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[12px] text-[var(--foreground,var(--gs-text))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))] disabled:opacity-45 transition"
                >
                  <StudioIcon name="camera" size="xs" tone="muted" />
                  <span className="truncate">截取当前画面</span>
                </button>
                <button
                  type="button"
                  role="menuitemcheckbox"
                  data-testid="preview-safe-area-toggle"
                  aria-checked={Boolean(viewport.showSafeArea)}
                  aria-pressed={Boolean(viewport.showSafeArea)}
                  onClick={() => {
                    setViewport((prev) => ({
                      ...prev,
                      showSafeArea: !prev.showSafeArea,
                    }));
                  }}
                  className="flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-[12px] text-[var(--foreground,var(--gs-text))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))] transition"
                >
                  <span className="inline-flex items-center gap-2 min-w-0">
                    <StudioIcon name="sliders" size="xs" tone="muted" />
                    <span className="truncate">安全区参考线</span>
                  </span>
                  {viewport.showSafeArea && (
                    <StudioIcon name="check" size="xs" tone="primary" />
                  )}
                </button>
              </>
            )}

            {!showDockStreamControlsBtn && (
              <button
                type="button"
                role="menuitem"
                data-testid="preview-reload-button"
                onClick={handleReload}
                className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[12px] text-[var(--foreground,var(--gs-text))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))] transition"
              >
                <StudioIcon name="refresh" size="xs" spin={loading} tone="muted" />
                <span className="truncate">重新加载</span>
              </button>
            )}

            {!showDockStreamControlsBtn && activePluginMatch && canPreview && externalPreviewUrl && (
              <a
                href={externalPreviewUrl}
                target="_blank"
                rel="noreferrer"
                role="menuitem"
                data-testid="preview-open-new-tab"
                onClick={() => setOverflowMenuOpen(false)}
                className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[12px] text-[var(--foreground,var(--gs-text))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))] transition"
              >
                <StudioIcon name="external-link" size="xs" tone="muted" />
                <span className="truncate">新窗口打开</span>
              </a>
            )}

            {!showDockStreamControlsBtn && activeToolActions.map(({ plugin }) => {
              const action = plugin.previewToolbarAction!;
              return (
                <button
                  key={plugin.id}
                  type="button"
                  role="menuitem"
                  data-testid={action.testId}
                  onClick={() => {
                    const payload = action.buildPayload
                      ? action.buildPayload({ externalPreviewUrl })
                      : null;
                    studio?.openPluginDock?.(plugin.id, payload);
                    setOverflowMenuOpen(false);
                  }}
                  title={action.title}
                  className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[12px] text-[var(--foreground,var(--gs-text))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))] transition"
                >
                  <StudioIcon name={action.icon} size="xs" tone="muted" />
                  <span className="truncate">{action.label}</span>
                </button>
              );
            })}

            {!showDockStreamControlsBtn && latestJob && (
              <button
                type="button"
                role="menuitem"
                data-testid="preview-open-latest-report"
                onClick={() => {
                  setOverflowMenuOpen(false);
                  onOpenReport(latestJob.id);
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[12px] text-[var(--foreground,var(--gs-text))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))] transition"
              >
                <StudioIcon name="file-text" size="xs" tone="muted" />
                <span className="truncate">最新报告</span>
              </button>
            )}
          </div>,
          document.body,
        )
      : null;

  return (
    <div
      ref={rootRef}
      data-testid="project-preview-view"
      data-preview-variant={variant}
      className="gs-v2-preview-root flex flex-1 min-h-0 min-w-0 flex-col w-full h-full overflow-hidden"
    >
      {/* 极简单行预览工具栏：主区 48px 页头 / 右栏 32px 紧凑条 */}
      <div
        data-testid="preview-toolbar"
        data-v3-title-row={variant === "page" ? "true" : undefined}
        className={`gs-preview-toolbar gs-v2-preview-toolbar gs-hairline-b shrink-0 flex items-center justify-between gap-1.5 min-w-0 max-w-full ${
          variant === "page" ? "h-[48px] px-4" : "gs-v2-preview-dock-strip h-[32px] px-2.5"
        }`}
      >
        <div className="flex items-center gap-1.5 min-w-0 shrink">
          {variant === "page" ? (
            <Col2RestoreTrigger slotMode="inline" className="hidden lg:inline-flex" />
          ) : null}
          <div
            ref={setModeSlotEl}
            className={`flex items-center gap-1 min-w-0 empty:hidden [&_.gs-wiki-category-tray]:border-0! [&_.gs-wiki-category-tray]:bg-transparent! [&_.gs-wiki-category-tray]:p-0! [&_.gs-wiki-category-tray]:gap-1! [&_button]:py-0! [&_button]:px-2! [&_button]:border-0! [&_button]:shadow-none! [&_button]:rounded-[6px]! [&_button]:text-[12px]! [&_button]:leading-[16px]! [&_button]:bg-transparent! [&_button:hover]:bg-[var(--surface-hover,var(--gs-surface-hover))]! [&_button[data-active='true']]:bg-[var(--surface-selected,var(--gs-surface-hover))]! [&_button[data-active='true']]:text-[var(--foreground,var(--gs-text-strong))]! ${
              variant === "page" ? "[&_button]:h-[28px]!" : "[&_button]:h-[24px]!"
            }`}
          />
          {!activePluginMatch?.plugin.providesModeSwitcher && (
            <span
              data-testid="preview-mode-label"
              className="gs-v2-preview-mode-crumb inline-flex items-center gap-1.5 min-w-0 px-1"
            >
              <StudioIcon name="gamepad" size="xs" tone="muted" className="shrink-0" />
              {variant === "page" ? (
                <>
                  <span className="truncate text-[var(--muted-foreground,var(--gs-text-muted))] font-normal">
                    {project.name}
                  </span>
                  <span aria-hidden="true" className="gs-v2-preview-mode-sep">
                    /
                  </span>
                </>
              ) : null}
              <span className="truncate font-semibold">
                {activePluginMatch
                  ? activePluginMatch.plugin.name
                  : project.engineType === "custom"
                    ? "自定义引擎预览"
                    : `${engineDisplayLabel} 预览`}
              </span>
              {liveActive ? (
                <span
                  data-testid="preview-live-dot"
                  title="直播流运行中"
                  className="gs-v2-preview-live-dot"
                />
              ) : null}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {activePluginMatch && canPreview && (
            <>
              <FilterTrigger
                ref={deviceTriggerRef}
                testId="preview-device-dropdown-trigger"
                label={viewportSummary}
                icon={
                  viewport.profileId === "responsive"
                    ? "fit-screen"
                    : effectiveLogicalSize &&
                        effectiveLogicalSize.height > effectiveLogicalSize.width
                      ? "smartphone"
                      : "layers"
                }
                open={deviceMenuOpen}
                active={deviceMenuOpen}
                aria-label="选择预览设备或分辨率"
                aria-haspopup="listbox"
                aria-expanded={deviceMenuOpen}
                title={
                  renderScaleNote
                    ? `${viewportSummary}（${renderScaleNote}）`
                    : viewportSummary
                }
                onClick={() => {
                  setOverflowMenuOpen(false);
                  setDeviceMenuOpen((prev) => !prev);
                }}
                className={
                  isCompactToolbar
                    ? "max-w-[96px]"
                    : "max-w-[210px] xl:max-w-[250px]"
                }
              />

              {!isCompactToolbar && (
                <IconActionButton
                  icon="smartphone"
                  label="切换横竖屏"
                  testId="preview-viewport-flip"
                  disabled={viewport.profileId === "responsive"}
                  tooltip={
                    viewport.profileId === "responsive"
                      ? "选择固定设备或自定义分辨率后可切换横竖屏"
                      : "切换横竖屏"
                  }
                  onClick={() => {
                    setViewportTouched(true);
                    setViewport((prev) => flipPreviewViewportOrientation(prev));
                  }}
                />
              )}
            </>
          )}

          <div
            ref={setQuickSlotEl}
            className={`flex items-center gap-1 shrink-0 empty:hidden [&_button]:border-0! [&_button]:shadow-none! ${
              variant === "page" ? "[&_button]:h-[28px]!" : "[&_button]:h-[24px]!"
            }`}
          />

          {(canSwitchToFullWidth || canSwitchToSideDock) && (
            <IconActionButton
              icon={variant === "dock" ? "arrow-left" : "external-link"}
              label={variant === "dock" ? "居中舞台展开" : "停靠辅助面板"}
              testId="preview-layout-mode-toggle"
              data-layout-target={variant === "dock" ? "page" : "dock"}
              tooltip={
                variant === "dock"
                  ? "在主画布展开预览"
                  : "在辅助面板打开预览"
              }
              onClick={handleSwitchLayoutMode}
              className="hidden lg:inline-flex"
            />
          )}

          {activePluginMatch && canPreview && (
            <IconActionButton
              icon={isFullscreen ? "minimize" : "maximize"}
              label={isFullscreen ? "退出全屏" : "全屏预览"}
              testId="preview-fullscreen-toggle"
              active={isFullscreen}
              tooltip={isFullscreen ? "退出全屏 (Esc)" : "全屏预览"}
              onClick={() => void toggleFullscreen()}
            />
          )}

          {showLocalOverflowTrigger ? (
            <IconActionButton
              ref={overflowTriggerRef}
              icon={showDockStreamControlsBtn ? "sliders" : "more-horizontal"}
              label={showDockStreamControlsBtn ? "流控制选项" : "更多预览选项"}
              testId="preview-overflow-menu-trigger"
              aria-haspopup="menu"
              aria-expanded={overflowMenuOpen}
              active={overflowMenuOpen}
              onClick={() => {
                setDeviceMenuOpen(false);
                setOverflowMenuOpen((prev) => !prev);
              }}
            />
          ) : null}
          {variant === "page" ? (
            <div className="hidden lg:inline-flex items-center">
              <RightDockUtilityCluster showDivider />
            </div>
          ) : null}
        </div>
      </div>

      {deviceDropdownPortal}
      {overflowMenuPortal}

      {/* 主舞台区：通过游戏预览插件注册表动态分发 */}
      <div
        ref={fullscreenContainerRef}
        data-testid="project-preview-fullscreen-container"
        data-fullscreen={isFullscreen ? "true" : "false"}
        className={
          isFullscreen
            ? "gs-preview-stage gs-preview-fullscreen fixed inset-0 z-[60] flex h-dvh w-full flex-col overflow-hidden"
            : "gs-preview-stage gs-v2-preview-stage flex-1 min-h-0 flex flex-col overflow-hidden"
        }
      >
        {isFullscreen && (
          <div
            data-testid="preview-fullscreen-controls"
            className="gs-preview-fullscreen-controls pointer-events-none absolute inset-x-0 top-0 z-20 flex items-center justify-end gap-1.5 p-3"
          >
            {viewport.profileId !== "responsive" && (
              <StudioTooltip content="切换横竖屏" placement="bottom">
                <button
                  type="button"
                  data-testid="preview-fullscreen-flip"
                  aria-label="切换横竖屏"
                  title="切换横竖屏"
                  onClick={() => {
                    setViewportTouched(true);
                    setViewport((prev) => flipPreviewViewportOrientation(prev));
                  }}
                  className="gs-v2-preview-overlay-icon-btn pointer-events-auto"
                >
                  <StudioIcon name="smartphone" size="xs" />
                </button>
              </StudioTooltip>
            )}
            <StudioTooltip content="截取当前画面" placement="bottom">
              <button
                type="button"
                data-testid="preview-fullscreen-screenshot"
                aria-label="截取当前画面"
                title="截取当前画面"
                disabled={capturingScreenshot}
                onClick={() => void handleCaptureScreenshot()}
                className="gs-v2-preview-overlay-icon-btn pointer-events-auto"
              >
                <StudioIcon name="camera" size="xs" />
              </button>
            </StudioTooltip>
            <StudioTooltip content="重启预览" placement="bottom">
              <button
                type="button"
                data-testid="preview-fullscreen-restart"
                aria-label="重启预览"
                title="重启预览"
                onClick={handleReload}
                className="gs-v2-preview-overlay-icon-btn pointer-events-auto"
              >
                <StudioIcon name="retry" size="xs" />
              </button>
            </StudioTooltip>
            <StudioTooltip content="退出全屏 (Esc)" placement="bottom">
              <button
                type="button"
                data-testid="preview-fullscreen-exit-floating"
                aria-label="退出全屏"
                title="退出全屏 (Esc)"
                onClick={() => void exitFullscreen()}
                className="gs-v2-preview-overlay-icon-btn pointer-events-auto"
              >
                <StudioIcon name="minimize" size="xs" />
              </button>
            </StudioTooltip>
          </div>
        )}
        <div
          ref={fullscreenStageBodyRef}
          className={
            isFullscreen
              ? "gs-preview-fullscreen-body relative flex-1 min-h-0 w-full h-full overflow-hidden p-0 flex items-center justify-center"
              : variant === "page"
                ? "flex-1 min-h-0 overflow-hidden p-4 sm:p-5 flex items-center justify-center"
                : "flex-1 min-h-0 overflow-hidden p-2 flex items-center justify-center"
          }
        >
          {activePluginMatch ? (
            <PluginErrorBoundary
              pluginId={activePluginMatch.plugin.id}
              pluginName={activePluginMatch.plugin.name}
            >
              {activePluginMatch.plugin.renderStage({
                project: effectiveProject,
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
                onLiveActiveChange: handleLiveActiveChange,
                onSuggestDefaultViewport: handleSuggestDefaultViewport,
                isFullscreen,
                onToggleFullscreen: () => void toggleFullscreen(),
                onExitFullscreen: () => void exitFullscreen(),
                toolbarSlots,
                initialMode,
                paneActive: active,
                layoutVariant: variant,
                layoutKey: `${variant}:${wide ? "wide" : "normal"}:${containerWidth}`,
              })}
            </PluginErrorBoundary>
          ) : disabledMatchingPlugin ? (
            <div
              data-testid="preview-plugin-disabled-card"
              className="gs-v2-preview-card gs-ring-hairline gs-squircle max-w-md w-full p-5 text-center flex flex-col items-center gap-3"
            >
              <span className="gs-empty-medallion h-10 w-10">
                <StudioIcon name="blocks" size="md" tone="warning" />
              </span>
              <div className="space-y-1">
                <h2 className="text-[14px] font-semibold leading-5 text-[var(--foreground,var(--gs-text))]">
                  「{disabledMatchingPlugin.manifest.name}」
                  {disabledMatchingPlugin.installed ? "已禁用" : "未安装"}
                </h2>
                <p className="text-[12px] text-[var(--muted-foreground,var(--gs-text-muted))] leading-4">
                  {engineDisplayLabel} 预览需在插件商店启用该插件。
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-2">
                <Button
                  variant="primary"
                  size="md"
                  leadingIcon="settings"
                  testId="preview-open-plugin-store"
                  onClick={handleOpenPluginStore}
                >
                  前往插件商店
                </Button>
                <Button variant="ghost" size="md" onClick={onBackToChat}>
                  返回
                </Button>
              </div>
            </div>
          ) : (
            <div className="gs-v2-preview-card gs-ring-hairline gs-squircle max-w-md w-full p-5 space-y-4 text-left">
              <div className="flex items-center gap-3">
                <span className="gs-empty-medallion h-10 w-10 shrink-0">
                  <StudioIcon name="gamepad" size="md" />
                </span>
                <div className="min-w-0">
                  <h2 className="text-[14px] font-semibold leading-5 text-[var(--foreground,var(--gs-text))] truncate">
                    {project.engineType === "custom"
                      ? "自定义引擎工程"
                      : `${engineDisplayLabel} 原生引擎工程`}
                  </h2>
                  <p className="text-[12px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                    当前项目暂无内置预览插件，可在插件商店安装或配置自定义预览。
                  </p>
                </div>
              </div>

              <div className="flex items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle,var(--gs-border))] bg-[var(--surface-muted,var(--gs-surface-subtle))] px-3 py-2">
                <div className="min-w-0">
                  <div className="text-[11px] text-[var(--faint-foreground,var(--gs-text-muted))]">工程路径</div>
                  <div className="mt-0.5 font-mono text-[12px] text-[var(--foreground,var(--gs-text))] truncate">
                    {repoPath ?? "未绑定"}
                  </div>
                </div>
                {repoPath && (
                  <Button
                    variant="ghost"
                    size="sm"
                    leadingIcon={copiedPath ? "check" : "copy"}
                    onClick={() => void handleCopyPath()}
                  >
                    {copiedPath ? "已复制" : "复制"}
                  </Button>
                )}
              </div>

              {latestJob && (
                <div className="flex items-center justify-between gap-3 rounded-lg bg-[var(--muted-fill,var(--gs-surface-subtle))] p-3">
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex items-center gap-2">
                      <span className="inline-flex shrink-0 items-center gap-1.5 text-[11px] font-medium text-[var(--muted-foreground,var(--gs-text-muted))]">
                        <StatusDot tone={getWorkerStatusTone(latestJob.status)} size={6} />
                        <span>{getWorkerStatusLabel(latestJob.status)}</span>
                      </span>
                      <span className="text-[12px] font-semibold text-[var(--foreground,var(--gs-text))] truncate">
                        {latestJob.taskTitle}
                      </span>
                    </div>
                  </div>
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={() => onOpenReport(latestJob.id)}
                  >
                    报告
                  </Button>
                </div>
              )}

              <div className="flex items-center justify-end">
                <Button
                  variant="secondary"
                  size="md"
                  leadingIcon="blocks"
                  testId="preview-open-plugin-store"
                  onClick={handleOpenPluginStore}
                >
                  插件商店
                </Button>
              </div>
            </div>
          )}
        </div>

        {/* 底部 QA 验收截图画廊条（紧凑显示） */}
        {!isFullscreen && galleryItems.length > 0 && (
          <div
            data-testid="preview-qa-screenshots"
            className="gs-v2-preview-qa-strip gs-hairline-t shrink-0 px-2.5 py-1.5 space-y-1.5"
          >
            <div className="flex items-center justify-between gap-2 text-[11px]">
              <span className="inline-flex items-center gap-1.5 font-medium text-[var(--foreground,var(--gs-text))]">
                <StudioIcon name="image" size="xs" tone="secondary" />
                <span>截图 ({galleryItems.length})</span>
              </span>
            </div>
            <div className="flex gap-2 overflow-x-auto pb-0.5 gs-scroll-pane">
              {galleryItems.map((shot, idx) => (
                <InlineMediaThumbnail
                  key={shot.id}
                  item={shot}
                  variant="strip"
                  onOpen={() => {
                    if (
                      typeof window !== "undefined" &&
                      window.innerWidth >= 1024 &&
                      openSideDock
                    ) {
                      openSideDock({
                        kind: "image_viewer",
                        title: shot.title,
                        payload: {
                          src: shot.src,
                          alt: shot.alt,
                          title: shot.title,
                          sourcePath: shot.sourcePath,
                          sourceLabel: shot.sourceLabel,
                          gallery: galleryItems,
                        },
                      });
                      return;
                    }
                    setLightboxIdx(idx);
                  }}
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

import { Suspense, lazy, useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  UNITY_GAME_PREVIEW_PLUGIN_ID,
  type StudioPluginRecord,
  type UnityPreviewStatusResponse,
} from "@gamestudio/protocol";
import { StudioIcon } from "../../../components/icons";
import { PreviewDeviceOverlay } from "../../../components/PreviewDeviceOverlay";
import { Button } from "../../../components/ui/Button";
import {
  api,
  resolvePluginSandboxPreviewUrl,
  unityPreviewSandboxUrl,
} from "../../api";
import { useOptionalStudio } from "../../store";
import { useOptionalWorkspaceV3 } from "../../v3/workspace-context";
import type { GamePreviewPlugin, GamePreviewStageProps } from "../types";
import { PreviewStartScreen } from "./PreviewStartScreen";
import type { UnityLiveMode } from "./UnityLiveStreamStage";
import { resolveDefaultViewportFromInspection } from "./unity-live-viewport";

const LazyUnityLiveStreamStage = lazy(() =>
  import("./UnityLiveStreamStage").then((m) => ({
    default: m.UnityLiveStreamStage,
  })),
);

type UnityPreviewMode = "webgl" | "live";

function readExplicitUnityPreviewMode(
  pluginRecord?: StudioPluginRecord | null,
): UnityPreviewMode | null {
  const raw = pluginRecord?.config?.defaultPreviewMode;
  if (raw === "webgl") return "webgl";
  if (raw === "live") return "live";
  return null;
}

export function resolveInitialUnityPreviewMode(
  pluginRecord?: StudioPluginRecord | null,
): UnityPreviewMode {
  return readExplicitUnityPreviewMode(pluginRecord) ?? "live";
}

interface UnityTelemetryState {
  wasmVersion: number;
  fps: number;
  score: number;
  ticks: number;
}

export function UnityGamePreviewStage({
  project,
  pluginRecord,
  viewport,
  bezelSizeClass,
  bezelStyle,
  reloadNonce,
  onBackToChat,
  onOpenPluginStore,
  onCanPreviewChange,
  onLiveActiveChange,
  onSuggestDefaultViewport,
  isFullscreen = false,
  onToggleFullscreen,
  toolbarSlots,
  initialMode = null,
  paneActive = true,
  layoutKey,
}: GamePreviewStageProps) {
  const studio = useOptionalStudio();
  const v3 = useOptionalWorkspaceV3();
  const [status, setStatus] = useState<UnityPreviewStatusResponse | null>(null);
  const [loadingStatus, setLoadingStatus] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<
    "sample" | "build" | "config" | null
  >(null);
  const [bindPathOpen, setBindPathOpen] = useState(false);
  const [bindPathInput, setBindPathInput] = useState("");
  const [iframeLoaded, setIframeLoaded] = useState(false);
  const [webglStarted, setWebglStarted] = useState(false);
  const [resolvedSandboxUrl, setResolvedSandboxUrl] = useState<string | null>(
    null,
  );
  const [externalSandboxUrl, setExternalSandboxUrl] = useState<string | null>(
    null,
  );
  const [localNonce, setLocalNonce] = useState(0);
  const [telemetry, setTelemetry] = useState<UnityTelemetryState | null>(null);
  const explicitDefaultMode = readExplicitUnityPreviewMode(pluginRecord);
  const [previewMode, setPreviewMode] = useState<UnityPreviewMode>(() =>
    initialMode === "webgl"
      ? "webgl"
      : initialMode === "editor_play" || initialMode === "packaged"
        ? "live"
        : resolveInitialUnityPreviewMode(pluginRecord),
  );
  const [liveMode, setLiveMode] = useState<UnityLiveMode>(() =>
    initialMode === "packaged" ? "packaged" : "editor_play",
  );
  const [modeTouched, setModeTouched] = useState(() => Boolean(initialMode));
  const prevProjectIdRef = useRef(project.id);
  const prevInitialModeRef = useRef(initialMode);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const webglStageRef = useRef<HTMLDivElement | null>(null);
  const [webglStageSize, setWebglStageSize] = useState<{
    width: number;
    height: number;
  } | null>(null);

  useEffect(() => {
    if (prevProjectIdRef.current !== project.id) {
      prevProjectIdRef.current = project.id;
      prevInitialModeRef.current = initialMode;
      setModeTouched(Boolean(initialMode));
      setWebglStarted(false);
      setResolvedSandboxUrl(null);
      setExternalSandboxUrl(null);
      setLiveMode(initialMode === "packaged" ? "packaged" : "editor_play");
      setPreviewMode(
        initialMode === "webgl"
          ? "webgl"
          : initialMode === "editor_play" || initialMode === "packaged"
            ? "live"
            : resolveInitialUnityPreviewMode(pluginRecord),
      );
      return;
    }
    if (prevInitialModeRef.current !== initialMode) {
      prevInitialModeRef.current = initialMode;
      if (initialMode === "webgl") {
        setModeTouched(true);
        setWebglStarted(false);
        setPreviewMode("webgl");
      } else if (initialMode === "packaged" || initialMode === "editor_play") {
        setModeTouched(true);
        setWebglStarted(false);
        setPreviewMode("live");
        setLiveMode(initialMode);
      }
      return;
    }
    if (!modeTouched && explicitDefaultMode) {
      setPreviewMode(explicitDefaultMode);
    }
  }, [project.id, pluginRecord, explicitDefaultMode, modeTouched, initialMode]);

  const effectiveNonce = reloadNonce + localNonce;
  const fallbackNonce = effectiveNonce > 0 ? effectiveNonce : undefined;

  const loadStatus = useCallback(async () => {
    setLoadingStatus(true);
    setErrorMsg(null);
    try {
      const res = await api.getUnityPreviewStatus(project.id);
      if (res && typeof res === "object" && "build" in res) {
        setStatus(res);
        setBindPathInput(res.inspection?.configuredBuildPath ?? "");
        const suggestedViewport = resolveDefaultViewportFromInspection(
          res.inspection,
        );
        if (suggestedViewport.profileId !== "responsive") {
          onSuggestDefaultViewport?.(suggestedViewport);
        }
        const canPreview = Boolean(
          res.pluginEnabled &&
            (res.inspection?.isUnityProject || res.build?.available),
        );
        onCanPreviewChange?.(
          canPreview,
          res.build?.available ? unityPreviewSandboxUrl(project.id) : null,
        );
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "读取 Unity 预览状态失败",
      );
      onCanPreviewChange?.(false, null);
    } finally {
      setLoadingStatus(false);
    }
  }, [project.id, onCanPreviewChange, onSuggestDefaultViewport]);

  useEffect(() => {
    if (!status) return;
    if (previewMode === "live") {
      const canLive = Boolean(
        status.pluginEnabled && status.inspection?.isUnityProject,
      );
      onCanPreviewChange?.(canLive, null);
    } else {
      const canWebgl = Boolean(status.pluginEnabled && status.build?.available);
      onCanPreviewChange?.(
        canWebgl,
        canWebgl ? (externalSandboxUrl ?? unityPreviewSandboxUrl(project.id)) : null,
      );
    }
  }, [previewMode, status, project.id, externalSandboxUrl, onCanPreviewChange]);

  useEffect(() => {
    setIframeLoaded(false);
    setTelemetry(null);
    void loadStatus();
  }, [loadStatus, reloadNonce]);

  const webglAvailable = previewMode === "webgl" && Boolean(status?.build?.available);

  useEffect(() => {
    if (!webglAvailable || !webglStarted) {
      setResolvedSandboxUrl(null);
      return;
    }
    let cancelled = false;
    setResolvedSandboxUrl(null);
    const fallbackUrl = unityPreviewSandboxUrl(project.id, fallbackNonce);
    const fallbackBase = unityPreviewSandboxUrl(project.id);

    const acquireToken = async () => {
      let nextUrl = fallbackUrl;
      let nextBase = fallbackBase;
      try {
        if (typeof api.requestPluginSandboxToken === "function") {
          const res = await api.requestPluginSandboxToken(
            project.id,
            UNITY_GAME_PREVIEW_PLUGIN_ID,
          );
          if (
            res &&
            typeof res.unityPreviewUrl === "string" &&
            res.unityPreviewUrl.trim()
          ) {
            nextUrl = resolvePluginSandboxPreviewUrl(
              res.unityPreviewUrl.trim(),
              fallbackNonce,
            );
            nextBase = resolvePluginSandboxPreviewUrl(
              res.unityPreviewUrl.trim(),
            );
          } else if (res && typeof res.token === "string" && res.token.trim()) {
            nextUrl = unityPreviewSandboxUrl(
              project.id,
              fallbackNonce,
              res.token.trim(),
            );
            nextBase = unityPreviewSandboxUrl(
              project.id,
              undefined,
              res.token.trim(),
            );
          }
        }
      } catch {
        nextUrl = fallbackUrl;
        nextBase = fallbackBase;
      }
      if (!cancelled) {
        setResolvedSandboxUrl(nextUrl);
        setExternalSandboxUrl(nextBase);
      }
    };

    void acquireToken();
    return () => {
      cancelled = true;
    };
  }, [webglAvailable, webglStarted, project.id, fallbackNonce]);

  useEffect(() => {
    if (!webglAvailable) {
      setWebglStageSize(null);
      return;
    }
    const el = webglStageRef.current;
    if (!el) return;
    const sync = (w: number, h: number) => {
      if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) return;
      const rw = Math.floor(w);
      const rh = Math.floor(h);
      setWebglStageSize((prev) =>
        prev && Math.abs(prev.width - rw) < 2 && Math.abs(prev.height - rh) < 2
          ? prev
          : { width: rw, height: rh },
      );
    };
    const syncRect = () => {
      const rect = el.getBoundingClientRect();
      sync(rect.width, rect.height);
    };
    syncRect();
    const rafId =
      typeof window !== "undefined" &&
      typeof window.requestAnimationFrame === "function"
        ? window.requestAnimationFrame(syncRect)
        : null;
    const ro =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver((entries) => {
            const entry = entries[0];
            if (!entry) return;
            sync(entry.contentRect.width, entry.contentRect.height);
          })
        : null;
    ro?.observe(el);
    window.addEventListener("resize", syncRect);
    window.addEventListener("orientationchange", syncRect);
    document.addEventListener("fullscreenchange", syncRect);
    document.addEventListener("webkitfullscreenchange", syncRect);
    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      ro?.disconnect();
      window.removeEventListener("resize", syncRect);
      window.removeEventListener("orientationchange", syncRect);
      document.removeEventListener("fullscreenchange", syncRect);
      document.removeEventListener("webkitfullscreenchange", syncRect);
    };
  }, [webglAvailable, isFullscreen, webglStarted]);

  useEffect(() => {
    if (status?.buildJob?.status !== "building") {
      return;
    }
    const timer = window.setInterval(() => {
      void loadStatus();
    }, 2500);
    return () => window.clearInterval(timer);
  }, [status?.buildJob?.status, loadStatus]);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const data = event.data as Record<string, unknown> | null;
      if (!data || typeof data !== "object") return;
      if (data.type !== "gs-unity-preview:telemetry") return;
      const msgProjectId =
        typeof data.projectId === "string" ? data.projectId : "";
      if (
        msgProjectId &&
        msgProjectId !== project.id &&
        event.source !== iframeRef.current?.contentWindow
      ) {
        return;
      }
      setTelemetry({
        wasmVersion: Number(data.wasmVersion) || 6000,
        fps: Number(data.fps) || 60,
        score: Number(data.score) || 0,
        ticks: Number(data.ticks) || 0,
      });
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [project.id]);

  const handleGenerateSample = async () => {
    setBusyAction("sample");
    setErrorMsg(null);
    try {
      const next = await api.generateUnityPreviewSample(project.id, {
        title: project.name,
      });
      setStatus(next);
      setIframeLoaded(false);
      setTelemetry(null);
      setWebglStarted(true);
      setLocalNonce((n) => n + 1);
      onCanPreviewChange?.(true, unityPreviewSandboxUrl(project.id));
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "生成 Unity 校验样本失败",
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleTriggerBuild = async () => {
    setBusyAction("build");
    setErrorMsg(null);
    try {
      const res = await api.triggerUnityWebGLBuild(project.id, {});
      setStatus(res.status);
      const canPreview = Boolean(res.status.build?.available);
      onCanPreviewChange?.(
        canPreview,
        canPreview ? unityPreviewSandboxUrl(project.id) : null,
      );
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "触发 Unity WebGL 构建失败",
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleSaveBuildPath = async () => {
    setBusyAction("config");
    setErrorMsg(null);
    try {
      const next = await api.updateUnityPreviewConfig(project.id, {
        webglBuildPath: bindPathInput.trim() || null,
      });
      setStatus(next);
      setBindPathOpen(false);
      setIframeLoaded(false);
      setLocalNonce((n) => n + 1);
      const canPreview = Boolean(next.build?.available);
      onCanPreviewChange?.(
        canPreview,
        canPreview ? unityPreviewSandboxUrl(project.id) : null,
      );
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "绑定 WebGL 构建目录失败",
      );
    } finally {
      setBusyAction(null);
    }
  };

  const compact = Boolean(toolbarSlots?.compact);

  const modeSwitcher = (
    <div
      role="group"
      aria-label="Unity 预览模式"
      className="gs-wiki-category-tray inline-flex items-center gap-0.5 rounded-lg p-0.5 text-[11px] shrink-0"
    >
      <button
        type="button"
        data-testid="unity-mode-editor-play"
        data-active={
          previewMode === "live" && liveMode === "editor_play" ? "true" : "false"
        }
        title="Unity 编辑器实时预览"
        onClick={() => {
          setModeTouched(true);
          setWebglStarted(false);
          setPreviewMode("live");
          setLiveMode("editor_play");
        }}
        className="gs-wiki-category-tab inline-flex items-center gap-1 rounded-md px-1.5 sm:px-2 py-0.5 font-medium whitespace-nowrap"
      >
        {!compact && <StudioIcon name="play" size="xs" />}
        <span>{compact ? "Unity" : "Unity 预览"}</span>
      </button>
      <button
        type="button"
        data-testid="unity-mode-packaged"
        data-active={
          previewMode === "live" && liveMode === "packaged" ? "true" : "false"
        }
        title="真机包预览"
        onClick={() => {
          setModeTouched(true);
          setWebglStarted(false);
          setPreviewMode("live");
          setLiveMode("packaged");
        }}
        className="gs-wiki-category-tab inline-flex items-center gap-1 rounded-md px-1.5 sm:px-2 py-0.5 font-medium whitespace-nowrap"
      >
        {!compact && <StudioIcon name="layers" size="xs" />}
        <span>{compact ? "真机包" : "真机包预览"}</span>
      </button>
      <button
        type="button"
        data-testid="unity-mode-webgl"
        data-active={previewMode === "webgl" ? "true" : "false"}
        title="外部 WebGL 沙箱预览"
        onClick={() => {
          setModeTouched(true);
          setWebglStarted(false);
          setPreviewMode("webgl");
        }}
        className="gs-wiki-category-tab rounded-md px-1.5 sm:px-2 py-0.5 font-medium whitespace-nowrap"
      >
        WebGL
      </button>
    </div>
  );

  const renderedModeSwitcher =
    toolbarSlots?.modeEl ? createPortal(modeSwitcher, toolbarSlots.modeEl) : null;

  if (loadingStatus && !status) {
    return (
      <>
        {renderedModeSwitcher}
        <div className="flex h-full w-full items-center justify-center gap-2 text-xs gs-text-muted">
          <StudioIcon name="loader" size="sm" spin />
          <span>正在检测 Unity…</span>
        </div>
      </>
    );
  }

  if (status && !status.pluginEnabled) {
    return (
      <>
        {renderedModeSwitcher}
        <div
          data-testid="preview-plugin-disabled-card"
          className="gs-v2-preview-card gs-ring-hairline gs-squircle max-w-sm w-full rounded-2xl p-6 text-center flex flex-col items-center gap-3.5"
        >
          <span className="gs-empty-medallion h-10 w-10">
            <StudioIcon name="gamepad" size="md" tone="warning" />
          </span>
          <h2 className="text-[14px] font-semibold text-[var(--foreground,var(--gs-text-strong))]">
            「Unity 游戏预览」已禁用
          </h2>
          <Button
            variant="primary"
            size="md"
            leadingIcon="settings"
            testId="preview-open-plugin-store"
            onClick={onOpenPluginStore}
          >
            前往插件商店
          </Button>
        </div>
      </>
    );
  }

  const inspection = status?.inspection;
  const build = status?.build;
  const buildJob = status?.buildJob;

  if (previewMode === "live") {
    return (
      <>
        {renderedModeSwitcher}
        <Suspense
          fallback={
            <div className="flex h-full w-full items-center justify-center gap-2 text-xs gs-text-muted">
              <StudioIcon name="loader" size="sm" spin />
              <span>正在加载 Unity 实时画面…</span>
            </div>
          }
        >
          <LazyUnityLiveStreamStage
            project={project}
            inspection={inspection}
            inspectionLoaded={!loadingStatus}
            viewport={viewport}
            bezelSizeClass={bezelSizeClass}
            liveMode={liveMode}
            onLiveModeChange={setLiveMode}
            modeSwitcher={toolbarSlots?.modeEl ? null : modeSwitcher}
            onBackToChat={onBackToChat}
            onLiveActiveChange={(active) => {
              if (active) {
                onCanPreviewChange?.(true, null);
              }
              onLiveActiveChange?.(active);
            }}
            onOpenProjectSettings={() => {
              if (v3) {
                v3.setActiveDomain("team", { projectId: project.id });
                v3.setTeamSubView("project_settings");
              } else {
                studio?.setProjectViewMode("team");
              }
            }}
            onSwitchToWebgl={() => {
              setModeTouched(true);
              setWebglStarted(false);
              setPreviewMode("webgl");
            }}
            isFullscreen={isFullscreen}
            onToggleFullscreen={onToggleFullscreen}
            toolbarSlots={toolbarSlots}
            paneActive={paneActive}
            layoutKey={layoutKey}
          />
        </Suspense>
      </>
    );
  }

  if (build?.available) {
    const telemetryPortal =
      telemetry && toolbarSlots?.quickEl
        ? createPortal(
            <span
              data-testid="unity-preview-telemetry-badge"
              className="gs-badge gs-badge-neutral inline-flex items-center gap-1 px-1.5 py-0.5 text-[11px] font-mono tabular-nums"
            >
              <span>WASM v{telemetry.wasmVersion}</span>
              <span>·</span>
              <span>{telemetry.fps} FPS</span>
              <span>·</span>
              <span>{telemetry.score}</span>
            </span>,
            toolbarSlots.quickEl,
          )
        : null;

    const overflowPortal = toolbarSlots?.overflowEl
      ? createPortal(
          <button
            type="button"
            role="menuitem"
            data-testid="unity-preview-toggle-bind-path"
            onClick={() => {
              setBindPathOpen((prev) => !prev);
              toolbarSlots.closeOverflowMenu();
            }}
            className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[12px] text-[var(--gs-text)] hover:bg-[var(--gs-surface-hover)] transition"
          >
            <StudioIcon name="folder-open" size="xs" tone="muted" />
            <span className="truncate">切换构建目录</span>
          </button>,
          toolbarSlots.overflowEl,
        )
      : null;

    return (
      <>
        {renderedModeSwitcher}
        {telemetryPortal}
        {overflowPortal}
        <div
          style={bezelStyle}
          className={`gs-preview-bezel flex flex-col overflow-hidden ${
            isFullscreen ? "rounded-none border-0" : "rounded-xl"
          } ${bezelSizeClass}`}
        >
          {!isFullscreen && !toolbarSlots?.modeEl && (
            <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--gs-terminal-border)] px-2.5 py-1 text-[11px]">
              {modeSwitcher}
              <button
                type="button"
                data-testid="unity-preview-toggle-bind-path"
                onClick={() => setBindPathOpen((prev) => !prev)}
                className="inline-flex shrink-0 whitespace-nowrap items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium text-[var(--gs-terminal-text)] hover:bg-[var(--gs-terminal-border)] transition"
              >
                <StudioIcon name="folder-open" size="xs" />
                <span>目录</span>
              </button>
            </div>
          )}

          {!isFullscreen && bindPathOpen && (
            <div className="gs-surface border-b px-2.5 py-1.5 flex items-center gap-1.5 text-xs">
              <input
                type="text"
                data-testid="unity-preview-bind-path-input"
                aria-label="Unity WebGL 构建目录"
                placeholder="Builds/WebGL 或绝对路径"
                value={bindPathInput}
                onChange={(e) => setBindPathInput(e.target.value)}
                className="gs-v2-input h-7 flex-1 min-w-0 font-mono"
              />
              <button
                type="button"
                data-testid="unity-preview-bind-path-save"
                disabled={busyAction !== null}
                onClick={() => void handleSaveBuildPath()}
                className="gs-v2-btn-pri h-7 shrink-0 px-2.5 text-[11px]"
              >
                应用
              </button>
            </div>
          )}

          {errorMsg && (
            <div className="gs-callout gs-callout-danger px-2.5 py-1 text-[11px] truncate">
              {errorMsg}
            </div>
          )}

          <div ref={webglStageRef} className="relative flex-1 min-h-0 w-full">
            {!webglStarted ? (
              <PreviewStartScreen
                modeLabel="WebGL 预览"
                startButtonTestId="preview-start-btn"
                onStart={() => {
                  setIframeLoaded(false);
                  setWebglStarted(true);
                }}
              />
            ) : (
              <>
                {(!resolvedSandboxUrl || !iframeLoaded) && (
                  <div className="pointer-events-none absolute inset-0 flex items-center justify-center gap-2 text-xs text-[var(--gs-terminal-muted)]">
                    <StudioIcon name="loader" size="sm" spin />
                    <span>正在加载 WebGL…</span>
                  </div>
                )}
                {resolvedSandboxUrl && (
                  <iframe
                    ref={iframeRef}
                    key={`${project.id}:unity:${effectiveNonce}`}
                    title={`Unity 游戏预览: ${project.name}`}
                    data-testid="unity-preview-iframe"
                    src={resolvedSandboxUrl}
                    sandbox="allow-scripts allow-pointer-lock"
                    allow="fullscreen; pointer-lock"
                    onLoad={() => setIframeLoaded(true)}
                    className="block h-full w-full border-0 bg-transparent"
                  />
                )}
                {webglStageSize &&
                  webglStageSize.width > 0 &&
                  webglStageSize.height > 0 && (
                    <PreviewDeviceOverlay
                      viewport={viewport}
                      width={webglStageSize.width}
                      height={webglStageSize.height}
                    />
                  )}
              </>
            )}
          </div>
        </div>
      </>
    );
  }

  return (
    <>
      {renderedModeSwitcher}
      <div
        data-testid="unity-preview-setup-card"
        className="gs-v2-preview-card gs-ring-hairline gs-squircle max-w-lg w-full rounded-2xl p-5 sm:p-6 space-y-4 text-left"
      >
        <div className="flex items-center justify-between gap-2 min-w-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="gs-empty-medallion h-9 w-9 shrink-0">
              <StudioIcon name="gamepad" size="md" />
            </span>
            <div className="min-w-0">
              <h2 className="text-[14px] font-semibold text-[var(--gs-text)] truncate">
                WebGL 未就绪
              </h2>
              <div className="text-[11px] font-mono gs-text-muted truncate">
                {inspection?.unityVersion ?? "Unity WebGL"}
                {inspection?.scenes.length
                  ? ` · ${inspection.scenes[0]}`
                  : ""}
              </div>
            </div>
          </div>
          {!toolbarSlots?.modeEl && <div className="shrink-0">{modeSwitcher}</div>}
        </div>

        {errorMsg && (
          <div className="gs-callout gs-callout-danger rounded-lg px-3 py-1.5 text-[11px]">
            {errorMsg}
          </div>
        )}

        <div className="flex items-center gap-1.5">
          <input
            type="text"
            data-testid="unity-preview-bind-path-input"
            aria-label="WebGL 构建目录"
            placeholder="Builds/WebGL 或绝对路径"
            value={bindPathInput}
            onChange={(e) => setBindPathInput(e.target.value)}
            className="gs-v2-input h-8 flex-1 min-w-0 font-mono"
          />
          <button
            type="button"
            data-testid="unity-preview-bind-path-save"
            disabled={busyAction !== null}
            onClick={() => void handleSaveBuildPath()}
            className="gs-v2-btn-ghost h-8 shrink-0 px-2.5 text-xs font-medium"
          >
            绑定
          </button>
        </div>

        {buildJob &&
          (buildJob.status === "building" ||
            buildJob.status === "failed" ||
            buildJob.logTail.length > 0) && (
            <div className="gs-keep-dark gs-terminal rounded-xl border p-2.5 space-y-1 text-[11px] font-mono">
              <div className="flex items-center justify-between gap-2 text-[var(--gs-terminal-muted)]">
                <span>构建：{buildJob.status}</span>
                {buildJob.error && (
                  <span className="gs-status-text-danger truncate">
                    {buildJob.error}
                  </span>
                )}
              </div>
              <pre className="max-h-24 overflow-auto gs-scroll-chain-both whitespace-pre-wrap text-[var(--gs-terminal-text)]">
                {buildJob.logTail.join("\n")}
              </pre>
            </div>
          )}

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            data-testid="unity-preview-generate-sample-btn"
            disabled={busyAction !== null}
            onClick={() => void handleGenerateSample()}
            className="gs-v2-btn-pri h-8 px-3 text-xs font-medium"
          >
            {busyAction === "sample" ? (
              <StudioIcon name="loader" size="xs" spin />
            ) : (
              <StudioIcon name="play" size="xs" />
            )}
            <span>启动校验样本 (WASM)</span>
          </button>

          <button
            type="button"
            data-testid="unity-preview-build-btn"
            disabled={!inspection?.webglBuildReady || busyAction !== null}
            title={inspection?.buildSupportNote}
            onClick={() => void handleTriggerBuild()}
            className="gs-v2-btn-ghost h-8 px-3 text-xs font-medium"
          >
            {busyAction === "build" || buildJob?.status === "building" ? (
              <StudioIcon name="loader" size="xs" spin />
            ) : (
              <StudioIcon name="wrench" size="xs" />
            )}
            <span>构建 WebGL</span>
          </button>
        </div>
      </div>
    </>
  );
}

export const unityGamePreviewPlugin: GamePreviewPlugin = {
  id: UNITY_GAME_PREVIEW_PLUGIN_ID,
  name: "Unity 游戏预览",
  description:
    "支持「原生实时画面推流（附着 Editor / 后台 Standalone Player）」与「WebGL/WASM 沙箱」双模运行 Unity 游戏。",
  engineTypes: ["unity"],
  priority: 200,
  providesModeSwitcher: true,
  match: (project) => project.engineType === "unity",
  renderStage: (props) => <UnityGamePreviewStage {...props} />,
};

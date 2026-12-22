import { useCallback, useEffect, useRef, useState } from "react";
import {
  UNITY_GAME_PREVIEW_PLUGIN_ID,
  type StudioPluginRecord,
  type UnityPreviewStatusResponse,
} from "@gamestudio/protocol";
import { StudioIcon } from "../../../components/icons";
import { PreviewDeviceOverlay } from "../../../components/PreviewDeviceOverlay";
import { api, unityPreviewSandboxUrl } from "../../api";
import type { GamePreviewPlugin, GamePreviewStageProps } from "../types";
import { UnityLiveStreamStage, type UnityLiveMode } from "./UnityLiveStreamStage";
import { resolveDefaultViewportFromInspection } from "./unity-live-viewport";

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

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function resolveBuildSourceLabel(
  source: UnityPreviewStatusResponse["build"]["source"],
): string {
  if (source === "workspace_build") return "工程 WebGL 构建";
  if (source === "managed_build") return "托管无头构建";
  if (source === "sample_build") return "WASM 交互校验样本";
  return "未就绪";
}

function UnityGamePreviewStage({
  project,
  pluginRecord,
  viewport,
  bezelSizeClass,
  bezelStyle,
  reloadNonce,
  onBackToChat,
  onOpenPluginStore,
  onCanPreviewChange,
  onSuggestDefaultViewport,
  isFullscreen = false,
  onToggleFullscreen,
}: GamePreviewStageProps) {
  const [status, setStatus] = useState<UnityPreviewStatusResponse | null>(null);
  const [loadingStatus, setLoadingStatus] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<
    "sample" | "build" | "config" | null
  >(null);
  const [bindPathOpen, setBindPathOpen] = useState(false);
  const [bindPathInput, setBindPathInput] = useState("");
  const [iframeLoaded, setIframeLoaded] = useState(false);
  const [localNonce, setLocalNonce] = useState(0);
  const [telemetry, setTelemetry] = useState<UnityTelemetryState | null>(null);
  const explicitDefaultMode = readExplicitUnityPreviewMode(pluginRecord);
  const [previewMode, setPreviewMode] = useState<UnityPreviewMode>(() =>
    resolveInitialUnityPreviewMode(pluginRecord),
  );
  const [liveMode, setLiveMode] = useState<UnityLiveMode>("editor_play");
  const [modeTouched, setModeTouched] = useState(false);
  const prevProjectIdRef = useRef(project.id);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const webglStageRef = useRef<HTMLDivElement | null>(null);
  const [webglStageSize, setWebglStageSize] = useState<{
    width: number;
    height: number;
  } | null>(null);

  useEffect(() => {
    if (prevProjectIdRef.current !== project.id) {
      prevProjectIdRef.current = project.id;
      setModeTouched(false);
      setLiveMode("editor_play");
      setPreviewMode(resolveInitialUnityPreviewMode(pluginRecord));
      return;
    }
    if (!modeTouched && explicitDefaultMode) {
      setPreviewMode(explicitDefaultMode);
    }
  }, [project.id, pluginRecord, explicitDefaultMode, modeTouched]);

  const effectiveNonce = reloadNonce + localNonce;
  const sandboxUrl = unityPreviewSandboxUrl(
    project.id,
    effectiveNonce > 0 ? effectiveNonce : undefined,
  );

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
        canWebgl ? unityPreviewSandboxUrl(project.id) : null,
      );
    }
  }, [previewMode, status, project.id, onCanPreviewChange]);

  useEffect(() => {
    setIframeLoaded(false);
    setTelemetry(null);
    void loadStatus();
  }, [loadStatus, reloadNonce]);

  const webglAvailable = previewMode === "webgl" && Boolean(status?.build?.available);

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
      typeof window !== "undefined" && typeof window.requestAnimationFrame === "function"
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
  }, [webglAvailable, isFullscreen]);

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

  if (loadingStatus && !status) {
    return (
      <div className="gs-wiki-paper max-w-md w-full rounded-2xl p-6 text-center flex flex-col items-center gap-3">
        <StudioIcon name="loader" size="lg" spin tone="muted" />
        <p className="text-xs gs-text-muted">
          正在检测 Unity 工程与 WebGL 构建产物…
        </p>
      </div>
    );
  }

  if (status && !status.pluginEnabled) {
    return (
      <div
        data-testid="preview-plugin-disabled-card"
        className="gs-wiki-paper max-w-md w-full rounded-2xl p-6 text-center flex flex-col items-center gap-3.5"
      >
        <span className="gs-empty-medallion h-12 w-12">
          <StudioIcon name="gamepad" size="lg" tone="warning" />
        </span>
        <div className="space-y-1.5">
          <h2 className="text-[14.5px] font-semibold text-[var(--gs-text)]">
            「Unity 游戏预览」插件当前未启用
          </h2>
          <p className="text-xs gs-text-muted leading-relaxed">
            请在设置中心的插件 Store 启用该内置插件后，即可在当前画布中直接试玩 Unity WebGL 游戏。
          </p>
        </div>
        <button
          type="button"
          data-testid="preview-open-plugin-store"
          onClick={onOpenPluginStore}
          className="gs-btn-primary inline-flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-semibold"
        >
          <StudioIcon name="settings" size="xs" />
          <span>前往插件 Store 启用</span>
        </button>
      </div>
    );
  }

  const inspection = status?.inspection;
  const build = status?.build;
  const buildJob = status?.buildJob;

  const modeSwitcher = (
    <div
      role="group"
      aria-label="Unity 预览模式"
      className="gs-wiki-category-tray inline-flex items-center gap-0.5 rounded-lg text-[10.5px]"
    >
      <button
        type="button"
        data-testid="unity-mode-editor-play"
        data-active={
          previewMode === "live" && liveMode === "editor_play" ? "true" : "false"
        }
        onClick={() => {
          setModeTouched(true);
          setPreviewMode("live");
          setLiveMode("editor_play");
        }}
        className="gs-wiki-category-tab inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-medium"
      >
        <StudioIcon name="play" size="xs" />
        <span>Unity Play 模式</span>
      </button>
      <button
        type="button"
        data-testid="unity-mode-packaged"
        data-active={
          previewMode === "live" && liveMode === "packaged" ? "true" : "false"
        }
        onClick={() => {
          setModeTouched(true);
          setPreviewMode("live");
          setLiveMode("packaged");
        }}
        className="gs-wiki-category-tab inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-medium"
      >
        <StudioIcon name="layers" size="xs" />
        <span>打包构建模式</span>
      </button>
      <button
        type="button"
        data-testid="unity-mode-webgl"
        data-active={previewMode === "webgl" ? "true" : "false"}
        onClick={() => {
          setModeTouched(true);
          setPreviewMode("webgl");
        }}
        className="gs-wiki-category-tab rounded-md px-2 py-0.5 font-medium"
      >
        WebGL
      </button>
    </div>
  );

  if (previewMode === "live") {
    return (
      <UnityLiveStreamStage
        project={project}
        inspection={inspection}
        inspectionLoaded={!loadingStatus}
        viewport={viewport}
        bezelSizeClass={bezelSizeClass}
        liveMode={liveMode}
        onLiveModeChange={setLiveMode}
        modeSwitcher={modeSwitcher}
        onBackToChat={onBackToChat}
        onLiveActiveChange={(active) => {
          if (active) {
            onCanPreviewChange?.(true, null);
          }
        }}
        isFullscreen={isFullscreen}
        onToggleFullscreen={onToggleFullscreen}
      />
    );
  }

  if (build?.available) {
    return (
      <div
        style={bezelStyle}
        className={`gs-preview-bezel flex flex-col overflow-hidden ${
          isFullscreen ? "rounded-none border-0 shadow-none" : "rounded-2xl"
        } ${bezelSizeClass}`}
      >
        {!isFullscreen && (
        <div className="gs-terminal-header flex shrink-0 flex-wrap items-center justify-between gap-2 px-3.5 py-2 text-[10.5px]">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            {modeSwitcher}
            <StudioIcon
              name="gamepad"
              size="xs"
              className="gs-preview-bezel-meta text-[var(--gs-terminal-muted)] shrink-0"
            />
            <span className="gs-preview-bezel-meta font-mono text-[var(--gs-terminal-text)] truncate">
              {resolveBuildSourceLabel(build.source)}
            </span>
            {build.compression !== "none" && (
              <span className="gs-preview-bezel-meta gs-badge gs-badge-neutral px-1.5 py-0 text-[9.5px] uppercase">
                {build.compression}
              </span>
            )}
            <span className="gs-preview-bezel-meta text-[var(--gs-terminal-muted)] tabular-nums shrink-0">
              {build.fileCount} files · {formatBytes(build.totalSizeBytes)}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {telemetry && (
              <span
                data-testid="unity-preview-telemetry-badge"
                className="gs-badge gs-badge-neutral inline-flex items-center gap-1.5 px-2 py-0.5 text-[10px] font-mono tabular-nums"
              >
                <span>WASM v{telemetry.wasmVersion}</span>
                <span>·</span>
                <span>{telemetry.fps} FPS</span>
                <span>·</span>
                <span>得分 {telemetry.score}</span>
              </span>
            )}
            <button
              type="button"
              data-testid="unity-preview-toggle-bind-path"
              onClick={() => setBindPathOpen((prev) => !prev)}
              className="inline-flex shrink-0 whitespace-nowrap items-center gap-1 rounded-md bg-[var(--gs-surface-subtle)]/20 px-2 py-0.5 text-[10.5px] font-medium text-[var(--gs-terminal-text)] hover:bg-[var(--gs-terminal-border)] transition"
            >
              <StudioIcon name="folder-open" size="xs" />
              <span>切换构建目录</span>
            </button>
            <span className="gs-preview-bezel-meta inline-flex shrink-0 whitespace-nowrap items-center gap-1 text-[var(--gs-terminal-muted)]">
              <StudioIcon name="shield-check" size="xs" />
              <span>WebGL Sandbox</span>
            </span>
          </div>
        </div>
        )}

        {!isFullscreen && bindPathOpen && (
          <div className="gs-surface border-b px-3.5 py-2 flex flex-wrap items-center gap-2 text-xs">
            <input
              type="text"
              data-testid="unity-preview-bind-path-input"
              aria-label="Unity WebGL 构建目录"
              placeholder="相对工程目录（如 Builds/WebGL）或本地绝对路径"
              value={bindPathInput}
              onChange={(e) => setBindPathInput(e.target.value)}
              className="gs-input h-7 flex-1 min-w-[200px] rounded-lg border px-2.5 text-xs font-mono"
            />
            <button
              type="button"
              data-testid="unity-preview-bind-path-save"
              disabled={busyAction !== null}
              onClick={() => void handleSaveBuildPath()}
              className="gs-btn-primary h-7 rounded-lg px-2.5 text-[11px] font-semibold disabled:opacity-50"
            >
              应用目录
            </button>
          </div>
        )}

        {errorMsg && (
          <div className="gs-callout gs-callout-danger px-3.5 py-1.5 text-[11px]">
            {errorMsg}
          </div>
        )}

        <div ref={webglStageRef} className="relative flex-1 min-h-0 w-full">
          {!iframeLoaded && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center gap-2 text-xs text-[var(--gs-terminal-muted)]">
              <StudioIcon name="loader" size="sm" spin />
              <span>正在启动 Unity WebGL / WASM 运行时…</span>
            </div>
          )}
          <iframe
            ref={iframeRef}
            key={`${project.id}:unity:${effectiveNonce}`}
            title={`Unity 游戏预览: ${project.name}`}
            data-testid="unity-preview-iframe"
            src={sandboxUrl}
            sandbox="allow-scripts allow-pointer-lock"
            allow="fullscreen; pointer-lock"
            onLoad={() => setIframeLoaded(true)}
            className="block h-full w-full border-0 bg-transparent"
          />
          {webglStageSize && webglStageSize.width > 0 && webglStageSize.height > 0 && (
            <PreviewDeviceOverlay
              viewport={viewport}
              width={webglStageSize.width}
              height={webglStageSize.height}
            />
          )}
        </div>
      </div>
    );
  }

  return (
    <div
      data-testid="unity-preview-setup-card"
      className="gs-wiki-paper max-w-xl w-full rounded-2xl p-6 space-y-5 text-left"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-3.5 min-w-0">
          <span className="gs-empty-medallion h-11 w-11 shrink-0">
            <StudioIcon name="gamepad" size="lg" />
          </span>
          <div className="space-y-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-[15px] font-semibold text-[var(--gs-text)]">
                Unity 游戏预览
              </h2>
              <span className="gs-badge gs-badge-neutral px-2 py-0.5 text-[10px]">
                内置插件 ·{" "}
                {inspection?.unityProjectSubdir
                  ? `${inspection.unityProjectSubdir} · `
                  : ""}
                {inspection?.unityVersion ?? "Unity WebGL"}
              </span>
            </div>
            <p className="text-xs gs-text-muted leading-relaxed">
              {inspection?.buildSupportNote ??
                "支持「原生实时推流（附着 Editor / 后台 Standalone Player）」与「WebGL/WASM 沙箱」双模预览。"}
            </p>
          </div>
        </div>
        <div className="shrink-0">{modeSwitcher}</div>
      </div>

      {errorMsg && (
        <div className="gs-callout gs-callout-danger rounded-xl px-3.5 py-2 text-xs">
          {errorMsg}
        </div>
      )}

      <div className="grid gap-2.5 sm:grid-cols-2">
        <div className="gs-inspector-meta-cell">
          <div className="text-[10px] gs-text-muted">绑定工程目录</div>
          <div className="mt-0.5 font-mono text-xs text-[var(--gs-text)] truncate">
            {inspection?.workspacePath ?? "未绑定本地 Unity 目录"}
          </div>
        </div>
        <div className="gs-inspector-meta-cell">
          <div className="text-[10px] gs-text-muted">场景与 Editor 环境</div>
          <div className="mt-0.5 text-xs text-[var(--gs-text)] truncate">
            {inspection?.scenes.length
              ? inspection.scenes.slice(0, 2).join("、")
              : "未扫描到 .unity 场景"}
          </div>
        </div>
      </div>

      {/* 绑定已有 WebGL 构建目录 */}
      <div className="gs-surface-subtle rounded-xl border p-3.5 space-y-2">
        <label className="block text-[11px] font-medium text-[var(--gs-text)]">
          绑定已有 WebGL 构建目录（含 index.html 与 Build/）
        </label>
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="text"
            data-testid="unity-preview-bind-path-input"
            aria-label="WebGL 构建目录"
            placeholder="例如 Builds/WebGL 或本地绝对路径"
            value={bindPathInput}
            onChange={(e) => setBindPathInput(e.target.value)}
            className="gs-input h-8 flex-1 min-w-[200px] rounded-lg border px-2.5 text-xs font-mono"
          />
          <button
            type="button"
            data-testid="unity-preview-bind-path-save"
            disabled={busyAction !== null}
            onClick={() => void handleSaveBuildPath()}
            className="gs-btn-ghost h-8 rounded-lg border px-3 text-xs font-medium disabled:opacity-50"
          >
            绑定并检测
          </button>
        </div>
      </div>

      {buildJob &&
        (buildJob.status === "building" ||
          buildJob.status === "failed" ||
          buildJob.logTail.length > 0) && (
          <div className="gs-keep-dark gs-terminal rounded-xl border p-3 space-y-1.5 text-[11px] font-mono">
            <div className="flex items-center justify-between gap-2 text-[var(--gs-terminal-muted)]">
              <span>
                Unity 无头构建状态：{buildJob.status}
                {buildJob.editorVersion ? ` (${buildJob.editorVersion})` : ""}
              </span>
              {buildJob.error && (
                <span className="gs-status-text-danger">{buildJob.error}</span>
              )}
            </div>
            <pre className="max-h-28 overflow-auto whitespace-pre-wrap text-[var(--gs-terminal-text)]">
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
          className="gs-btn-primary inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold disabled:opacity-50"
        >
          {busyAction === "sample" ? (
            <StudioIcon name="loader" size="xs" spin />
          ) : (
            <StudioIcon name="play" size="xs" />
          )}
          <span>启动交互校验预览 (WASM)</span>
        </button>

        <button
          type="button"
          data-testid="unity-preview-build-btn"
          disabled={!inspection?.webglBuildReady || busyAction !== null}
          title={inspection?.buildSupportNote}
          onClick={() => void handleTriggerBuild()}
          className="gs-btn-ghost inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-medium disabled:opacity-45"
        >
          {busyAction === "build" || buildJob?.status === "building" ? (
            <StudioIcon name="loader" size="xs" spin />
          ) : (
            <StudioIcon name="wrench" size="xs" />
          )}
          <span>无头构建 WebGL</span>
        </button>

        <button
          type="button"
          onClick={onBackToChat}
          className="gs-btn-ghost inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-medium"
        >
          <StudioIcon name="message" size="xs" />
          <span>返回总控对话</span>
        </button>
      </div>
    </div>
  );
}

export const unityGamePreviewPlugin: GamePreviewPlugin = {
  id: UNITY_GAME_PREVIEW_PLUGIN_ID,
  name: "Unity 游戏预览",
  description:
    "支持「原生实时画面推流（附着 Editor / 后台 Standalone Player）」与「WebGL/WASM 沙箱」双模运行 Unity 游戏。",
  engineTypes: ["unity"],
  priority: 200,
  match: (project) => project.engineType === "unity",
  renderStage: (props) => <UnityGamePreviewStage {...props} />,
};

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
  type WheelEvent as ReactWheelEvent,
} from "react";
import type {
  Project,
  UnityLiveCarrier,
  UnityLiveClientWsMessage,
  UnityLiveConsoleEntry,
  UnityLiveControlBody,
  UnityLiveServerWsEvent,
  UnityLiveStatus,
  UnityProjectInspection,
} from "@gamestudio/protocol";
import { StudioIcon } from "../../../components/icons";
import { StudioSelect } from "../../../components/ui/StudioSelect";
import { api, resolveUnityLiveWsUrl } from "../../api";

export interface UnityLiveStreamStageProps {
  project: Project;
  inspection: UnityProjectInspection | undefined;
  bezelSizeClass: string;
  modeSwitcher: ReactNode;
  onBackToChat: () => void;
  onLiveActiveChange?: (active: boolean) => void;
}

function resolveStateLabel(state: UnityLiveStatus["state"] | undefined): string {
  switch (state) {
    case "preparing":
      return "正在准备桥接";
    case "building_player":
      return "增量构建 Player 中";
    case "starting":
      return "等待 Unity 接入";
    case "streaming":
      return "原生推流中";
    case "paused":
      return "已暂停";
    case "error":
      return "推流异常";
    default:
      return "待机";
  }
}

function extractSceneShortName(scenePath: string): string {
  const normalized = scenePath.replace(/\\/g, "/");
  const base = normalized.split("/").pop() ?? normalized;
  return base.replace(/\.unity$/i, "");
}

function computeNormalizedCoords(
  canvas: HTMLCanvasElement,
  clientX: number,
  clientY: number,
): { x: number; y: number } {
  const rect = canvas.getBoundingClientRect();
  if (!rect || rect.width <= 0 || rect.height <= 0) {
    return { x: 0.5, y: 0.5 };
  }
  const x = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
  const y = Math.min(1, Math.max(0, (clientY - rect.top) / rect.height));
  return { x: Number(x.toFixed(4)), y: Number(y.toFixed(4)) };
}

/**
 * Unity 原生实时画面推流（Live）舞台组件：
 * - 双载体：附着运行中 Unity Editor（零编译） / 后台无头 Standalone Player（免开 Editor）；
 * - 复用单端口 WsHub 通道（/ws/plugins/gs.unity-game-preview/live?projectId=...），实时渲染画面帧并回传键鼠事件；
 * - 支持 Play/Pause/Step/Reload/Scene 切换、截帧落盘与实时 Console 抽屉。
 */
export function UnityLiveStreamStage({
  project,
  inspection,
  bezelSizeClass,
  modeSwitcher,
  onBackToChat,
  onLiveActiveChange,
}: UnityLiveStreamStageProps) {
  const [liveStatus, setLiveStatus] = useState<UnityLiveStatus | null>(null);
  const [carrier, setCarrier] = useState<UnityLiveCarrier>(() =>
    inspection?.editorRunning ? "editor_attach" : "standalone_player",
  );
  const [carrierTouched, setCarrierTouched] = useState(false);
  const [wsConnected, setWsConnected] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);
  const [consoleOpen, setConsoleOpen] = useState(false);
  const [consoleEntries, setConsoleEntries] = useState<UnityLiveConsoleEntry[]>(
    [],
  );
  const [lastFrameSize, setLastFrameSize] = useState<{
    width: number;
    height: number;
  } | null>(null);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const lastMoveSentAtRef = useRef(0);

  const webCodecsReady = useMemo(
    () => typeof window !== "undefined" && "VideoDecoder" in window,
    [],
  );

  const editorRunning = Boolean(
    liveStatus?.editorRunning ?? inspection?.editorRunning,
  );
  const standaloneReady = Boolean(liveStatus?.standalonePlayerReady);
  const state = liveStatus?.state ?? "idle";
  const isStreamActive =
    state === "streaming" || state === "paused" || Boolean(liveStatus?.bridgeConnected);

  useEffect(() => {
    onLiveActiveChange?.(isStreamActive);
  }, [isStreamActive, onLiveActiveChange]);

  // Auto-select editor_attach when Editor is detected running (unless user explicitly switched)
  useEffect(() => {
    if (!carrierTouched && editorRunning) {
      setCarrier("editor_attach");
    }
  }, [carrierTouched, editorRunning]);

  const loadLiveStatus = useCallback(async () => {
    try {
      const next = await api.getUnityLiveStatus(project.id);
      if (next && typeof next === "object" && "state" in next) {
        setLiveStatus(next);
        if (next.error) {
          setErrorMsg(next.error);
        }
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "读取 Unity 实时推流状态失败",
      );
    }
  }, [project.id]);

  useEffect(() => {
    setErrorMsg(null);
    setNoticeMsg(null);
    void loadLiveStatus();
  }, [loadLiveStatus]);

  // Connect live WS channel for real-time frames, state updates, console entries, and input forwarding
  useEffect(() => {
    if (typeof WebSocket === "undefined") {
      return;
    }
    let closed = false;
    let reconnectTimer: number | null = null;

    const connect = () => {
      if (closed) return;
      const ws = new WebSocket(resolveUnityLiveWsUrl(project.id));
      wsRef.current = ws;

      ws.onopen = () => {
        if (!closed) setWsConnected(true);
      };
      ws.onclose = () => {
        if (wsRef.current === ws) {
          wsRef.current = null;
        }
        if (!closed) {
          setWsConnected(false);
          reconnectTimer = window.setTimeout(connect, 2000);
        }
      };
      ws.onerror = () => {
        if (!closed) setWsConnected(false);
      };
      ws.onmessage = (event) => {
        if (closed) return;
        let parsed: UnityLiveServerWsEvent;
        try {
          parsed = JSON.parse(String(event.data)) as UnityLiveServerWsEvent;
        } catch {
          return;
        }
        if (parsed.type === "state") {
          setLiveStatus(parsed.status);
          if (parsed.status.error) {
            setErrorMsg(parsed.status.error);
          }
          return;
        }
        if (parsed.type === "console") {
          setConsoleEntries((prev) => [...prev.slice(-199), parsed.entry]);
          return;
        }
        if (parsed.type === "error") {
          setErrorMsg(parsed.message);
          return;
        }
        if (parsed.type === "frame") {
          setLastFrameSize({ width: parsed.width, height: parsed.height });
          const canvas = canvasRef.current;
          if (!canvas) return;
          if (parsed.codec === "jpeg") {
            const img = new Image();
            img.onload = () => {
              const ctx = canvas.getContext("2d");
              if (!ctx) return;
              const targetW = img.naturalWidth || parsed.width;
              const targetH = img.naturalHeight || parsed.height;
              if (canvas.width !== targetW || canvas.height !== targetH) {
                canvas.width = targetW;
                canvas.height = targetH;
              }
              ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
            };
            img.src = `data:image/jpeg;base64,${parsed.dataBase64}`;
          }
        }
      };
    };

    connect();

    return () => {
      closed = true;
      if (reconnectTimer !== null) {
        window.clearTimeout(reconnectTimer);
      }
      const ws = wsRef.current;
      wsRef.current = null;
      if (ws && ws.readyState !== WebSocket.CLOSED) {
        try {
          ws.close();
        } catch {
          // ignore
        }
      }
      setWsConnected(false);
    };
  }, [project.id]);

  const sendWsMessage = useCallback((msg: UnityLiveClientWsMessage): boolean => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      return false;
    }
    try {
      ws.send(JSON.stringify(msg));
      return true;
    } catch {
      return false;
    }
  }, []);

  const handleStartLive = async (rebuildPlayer = false) => {
    setBusyAction(rebuildPlayer ? "rebuild" : "start");
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      const next = await api.startUnityLive(project.id, {
        carrier,
        fps: 24,
        quality: 75,
        rebuildPlayer,
      });
      setLiveStatus(next);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "启动 Unity 原生实时推流失败",
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleStopLive = async () => {
    setBusyAction("stop");
    setErrorMsg(null);
    try {
      const next = await api.stopUnityLive(project.id);
      setLiveStatus(next);
      setNoticeMsg("已停止推流并回收后台进程");
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "停止 Unity 实时推流失败",
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleControl = async (command: UnityLiveControlBody) => {
    setErrorMsg(null);
    try {
      await api.controlUnityLive(project.id, command);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "发送 Unity 控制指令失败",
      );
    }
  };

  const handleCaptureScreenshot = async () => {
    setBusyAction("screenshot");
    setErrorMsg(null);
    try {
      const shot = await api.captureUnityLiveScreenshot(project.id);
      const shortName = shot.filePath.split(/[/\\]/).pop() ?? shot.filePath;
      setNoticeMsg(
        `已截帧 ${shot.width}×${shot.height} 并保存：${shortName}`,
      );
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "截取实时画面失败",
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleCanvasMouseMove = (e: ReactMouseEvent<HTMLCanvasElement>) => {
    const now = performance.now();
    if (now - lastMoveSentAtRef.current < 33) return;
    lastMoveSentAtRef.current = now;
    const { x, y } = computeNormalizedCoords(
      e.currentTarget,
      e.clientX,
      e.clientY,
    );
    sendWsMessage({
      type: "input",
      event: { type: "pointer_move", x, y, buttons: e.buttons },
    });
  };

  const handleCanvasMouseDown = (e: ReactMouseEvent<HTMLCanvasElement>) => {
    e.currentTarget.focus();
    const { x, y } = computeNormalizedCoords(
      e.currentTarget,
      e.clientX,
      e.clientY,
    );
    sendWsMessage({
      type: "input",
      event: { type: "pointer_down", x, y, button: Math.min(4, Math.max(0, e.button)) },
    });
  };

  const handleCanvasMouseUp = (e: ReactMouseEvent<HTMLCanvasElement>) => {
    const { x, y } = computeNormalizedCoords(
      e.currentTarget,
      e.clientX,
      e.clientY,
    );
    sendWsMessage({
      type: "input",
      event: { type: "pointer_up", x, y, button: Math.min(4, Math.max(0, e.button)) },
    });
  };

  const handleCanvasWheel = (e: ReactWheelEvent<HTMLCanvasElement>) => {
    const { x, y } = computeNormalizedCoords(
      e.currentTarget,
      e.clientX,
      e.clientY,
    );
    sendWsMessage({
      type: "input",
      event: {
        type: "wheel",
        x,
        y,
        deltaX: e.deltaX,
        deltaY: e.deltaY,
      },
    });
  };

  const handleCanvasKeyDown = (e: ReactKeyboardEvent<HTMLCanvasElement>) => {
    sendWsMessage({
      type: "input",
      event: {
        type: "key_down",
        code: e.code || e.key,
        key: e.key.slice(0, 32),
        repeat: e.repeat,
      },
    });
  };

  const handleCanvasKeyUp = (e: ReactKeyboardEvent<HTMLCanvasElement>) => {
    sendWsMessage({
      type: "input",
      event: {
        type: "key_up",
        code: e.code || e.key,
        key: e.key.slice(0, 32),
      },
    });
  };

  const sceneOptions = useMemo(() => {
    const list = inspection?.scenes ?? [];
    return list.map((scenePath) => {
      const shortName = extractSceneShortName(scenePath);
      return {
        value: shortName,
        label: shortName,
        description: scenePath,
      };
    });
  }, [inspection?.scenes]);

  const errorCount = useMemo(
    () =>
      consoleEntries.filter(
        (e) => e.level === "error" || e.level === "exception",
      ).length,
    [consoleEntries],
  );

  return (
    <div
      data-testid="unity-live-stage"
      className={`gs-preview-bezel flex flex-col overflow-hidden rounded-2xl ${bezelSizeClass}`}
    >
      {/* 顶部控制条（遵循极简终端头规范，不新增全局栏） */}
      <div className="gs-terminal-header flex shrink-0 flex-wrap items-center justify-between gap-2 border-b px-3.5 py-2 text-[10.5px]">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          {modeSwitcher}
          <span
            data-testid="unity-live-state-badge"
            className={`gs-badge px-2 py-0.5 text-[10px] inline-flex items-center gap-1 ${
              isStreamActive ? "gs-badge-success" : "gs-badge-neutral"
            }`}
          >
            <StudioIcon
              name={isStreamActive ? "radio" : "video"}
              size="xs"
            />
            <span>{resolveStateLabel(state)}</span>
          </span>
          {liveStatus && isStreamActive && (
            <span className="font-mono text-[var(--gs-terminal-muted)] tabular-nums">
              {liveStatus.fps} FPS ·{" "}
              {lastFrameSize?.width ?? liveStatus.width}×
              {lastFrameSize?.height ?? liveStatus.height} ·{" "}
              {liveStatus.codec.toUpperCase()}
              {webCodecsReady ? " (WebCodecs)" : ""}
            </span>
          )}
          {liveStatus?.sceneName && (
            <span className="font-mono text-[var(--gs-terminal-text)] truncate max-w-[160px]">
              场景: {liveStatus.sceneName}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
          {isStreamActive && (
            <>
              {liveStatus?.isPaused ? (
                <button
                  type="button"
                  data-testid="unity-live-play-btn"
                  onClick={() => void handleControl({ action: "play" })}
                  className="inline-flex items-center gap-1 rounded-md border border-[var(--gs-terminal-border)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--gs-terminal-text)] hover:bg-[var(--gs-terminal-border)] transition"
                >
                  <StudioIcon name="play" size="xs" />
                  <span>继续</span>
                </button>
              ) : (
                <button
                  type="button"
                  data-testid="unity-live-pause-btn"
                  onClick={() => void handleControl({ action: "pause" })}
                  className="inline-flex items-center gap-1 rounded-md border border-[var(--gs-terminal-border)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--gs-terminal-text)] hover:bg-[var(--gs-terminal-border)] transition"
                >
                  <StudioIcon name="pause" size="xs" />
                  <span>暂停</span>
                </button>
              )}

              <button
                type="button"
                data-testid="unity-live-step-btn"
                onClick={() => void handleControl({ action: "step" })}
                className="inline-flex items-center gap-1 rounded-md border border-[var(--gs-terminal-border)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--gs-terminal-text)] hover:bg-[var(--gs-terminal-border)] transition"
              >
                <StudioIcon name="activity" size="xs" />
                <span>单步</span>
              </button>

              <button
                type="button"
                data-testid="unity-live-reload-btn"
                onClick={() => void handleControl({ action: "reload_scene" })}
                className="inline-flex items-center gap-1 rounded-md border border-[var(--gs-terminal-border)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--gs-terminal-text)] hover:bg-[var(--gs-terminal-border)] transition"
              >
                <StudioIcon name="refresh" size="xs" />
                <span>重载场景</span>
              </button>

              {sceneOptions.length > 0 && (
                <div className="w-36">
                  <StudioSelect
                    testId="unity-live-scene-select"
                    ariaLabel="切换 Unity 场景"
                    size="sm"
                    placeholder="切换场景"
                    value={liveStatus?.sceneName ?? ""}
                    options={sceneOptions}
                    onChange={(sceneName) => {
                      if (sceneName) {
                        void handleControl({ action: "load_scene", sceneName });
                      }
                    }}
                  />
                </div>
              )}

              <button
                type="button"
                data-testid="unity-live-screenshot-btn"
                disabled={busyAction !== null}
                onClick={() => void handleCaptureScreenshot()}
                className="inline-flex items-center gap-1 rounded-md border border-[var(--gs-terminal-border)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--gs-terminal-text)] hover:bg-[var(--gs-terminal-border)] transition disabled:opacity-50"
              >
                <StudioIcon name="image" size="xs" />
                <span>截帧</span>
              </button>
            </>
          )}

          <button
            type="button"
            data-testid="unity-live-console-toggle"
            onClick={() => setConsoleOpen((prev) => !prev)}
            className="inline-flex items-center gap-1 rounded-md border border-[var(--gs-terminal-border)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--gs-terminal-text)] hover:bg-[var(--gs-terminal-border)] transition"
          >
            <StudioIcon name="terminal" size="xs" />
            <span>Console</span>
            {consoleEntries.length > 0 && (
              <span
                className={`ml-0.5 rounded px-1 text-[9.5px] tabular-nums ${
                  errorCount > 0
                    ? "bg-[var(--gs-danger)] text-white"
                    : "bg-[var(--gs-terminal-border)] text-[var(--gs-terminal-text)]"
                }`}
              >
                {consoleEntries.length}
              </span>
            )}
          </button>

          {state !== "idle" && (
            <button
              type="button"
              data-testid="unity-live-stop-btn"
              disabled={busyAction !== null}
              onClick={() => void handleStopLive()}
              className="inline-flex items-center gap-1 rounded-md border border-[var(--gs-terminal-border)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--gs-terminal-text)] hover:bg-[var(--gs-terminal-border)] transition disabled:opacity-50"
            >
              <StudioIcon name="stop" size="xs" />
              <span>停止回收</span>
            </button>
          )}
        </div>
      </div>

      {errorMsg && (
        <div className="gs-callout gs-callout-danger px-3.5 py-1.5 text-[11px] flex items-center justify-between gap-2">
          <span>{errorMsg}</span>
          <button
            type="button"
            onClick={() => setErrorMsg(null)}
            className="text-[10.5px] underline shrink-0"
          >
            关闭
          </button>
        </div>
      )}

      {noticeMsg && (
        <div className="gs-surface-subtle border-b px-3.5 py-1.5 text-[11px] text-[var(--gs-text)] flex items-center justify-between gap-2">
          <span>{noticeMsg}</span>
          <button
            type="button"
            onClick={() => setNoticeMsg(null)}
            className="text-[10.5px] gs-text-muted underline shrink-0"
          >
            关闭
          </button>
        </div>
      )}

      {/* 主舞台：推流中展示交互 Canvas，否则展示双载体启动卡片 / 增量编译日志 */}
      <div className="relative flex-1 min-h-0 w-full flex items-center justify-center bg-[var(--gs-canvas)] overflow-auto p-4">
        {isStreamActive ? (
          <canvas
            ref={canvasRef}
            data-testid="unity-live-canvas"
            tabIndex={0}
            width={liveStatus?.width ?? 1280}
            height={liveStatus?.height ?? 720}
            onMouseMove={handleCanvasMouseMove}
            onMouseDown={handleCanvasMouseDown}
            onMouseUp={handleCanvasMouseUp}
            onWheel={handleCanvasWheel}
            onKeyDown={handleCanvasKeyDown}
            onKeyUp={handleCanvasKeyUp}
            onContextMenu={(e) => e.preventDefault()}
            className="max-h-full max-w-full rounded-lg border border-[var(--gs-border)] bg-black object-contain outline-none focus:ring-2 focus:ring-[var(--gs-accent)] cursor-crosshair"
          />
        ) : (
          <div className="gs-wiki-paper max-w-xl w-full rounded-2xl p-5 space-y-4 text-left">
            <div className="flex items-start gap-3">
              <span className="gs-empty-medallion h-10 w-10 shrink-0">
                <StudioIcon name="video" size="md" />
              </span>
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-[14px] font-semibold text-[var(--gs-text)]">
                    Unity 原生实时画面推流（Live）
                  </h3>
                  <span className="gs-badge gs-badge-neutral px-2 py-0.5 text-[10px]">
                    {inspection?.unityProjectSubdir
                      ? `${inspection.unityProjectSubdir} · `
                      : ""}
                    {inspection?.unityVersion ?? "Unity"}
                  </span>
                  <span className="gs-badge gs-badge-neutral px-2 py-0.5 text-[10px]">
                    {wsConnected ? "WS 已就绪" : "WS 连接中"}
                  </span>
                </div>
                <p className="text-xs gs-text-muted leading-relaxed">
                  不依赖 WebGL 导出，直连本机原生 Unity GPU 渲染管线，支持键鼠实时试玩、场景切换、Console 采集与 Worker QA 截帧核验。
                </p>
              </div>
            </div>

            {/* 双载体切换 */}
            <div className="grid gap-2.5 sm:grid-cols-2">
              <button
                type="button"
                data-testid="unity-live-carrier-editor"
                onClick={() => {
                  setCarrierTouched(true);
                  setCarrier("editor_attach");
                }}
                className={`rounded-xl border p-3 text-left transition ${
                  carrier === "editor_attach"
                    ? "border-[var(--gs-accent)] bg-[var(--gs-surface)]"
                    : "border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] hover:border-[var(--gs-border-strong)]"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[var(--gs-text)]">
                    附着运行中 Editor
                  </span>
                  <span
                    className={`gs-badge px-1.5 py-0 text-[9.5px] ${
                      editorRunning ? "gs-badge-success" : "gs-badge-neutral"
                    }`}
                  >
                    {editorRunning ? "检测到 Editor 运行中" : "零编译直连"}
                  </span>
                </div>
                <p className="mt-1 text-[11px] gs-text-muted leading-relaxed">
                  自动安装零 Git 污染 C# 桥接，在 Unity Editor 点击 Play 即可秒级推流。
                </p>
              </button>

              <button
                type="button"
                data-testid="unity-live-carrier-standalone"
                onClick={() => {
                  setCarrierTouched(true);
                  setCarrier("standalone_player");
                }}
                className={`rounded-xl border p-3 text-left transition ${
                  carrier === "standalone_player"
                    ? "border-[var(--gs-accent)] bg-[var(--gs-surface)]"
                    : "border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] hover:border-[var(--gs-border-strong)]"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[var(--gs-text)]">
                    后台 Standalone Player
                  </span>
                  <span
                    className={`gs-badge px-1.5 py-0 text-[9.5px] ${
                      standaloneReady ? "gs-badge-success" : "gs-badge-neutral"
                    }`}
                  >
                    {standaloneReady ? "已缓存可秒启" : "免开 Editor"}
                  </span>
                </div>
                <p className="mt-1 text-[11px] gs-text-muted leading-relaxed">
                  增量构建原生 Player 并在后台 GPU 拉起，无观看者时自动休眠回收。
                </p>
              </button>
            </div>

            {state === "starting" && carrier === "editor_attach" && (
              <div className="gs-surface-subtle rounded-xl border p-3 flex items-center gap-2.5 text-xs text-[var(--gs-text)]">
                <StudioIcon name="loader" size="sm" spin />
                <span>
                  桥接脚本已零污染就绪（已加入 .git/info/exclude），请在 Unity Editor 中点击 Play 即自动接入实时画面。
                </span>
              </div>
            )}

            {(state === "building_player" ||
              (liveStatus?.buildLogTail && liveStatus.buildLogTail.length > 0)) && (
              <div className="gs-keep-dark gs-terminal rounded-xl border p-3 space-y-1.5 text-[11px] font-mono">
                <div className="flex items-center gap-2 text-[var(--gs-terminal-muted)]">
                  {state === "building_player" && (
                    <StudioIcon name="loader" size="xs" spin />
                  )}
                  <span>Standalone Player 增量构建输出</span>
                </div>
                <pre className="max-h-32 overflow-auto whitespace-pre-wrap text-[var(--gs-terminal-text)]">
                  {(liveStatus?.buildLogTail ?? []).join("\n") || "正在启动 Unity 批处理构建…"}
                </pre>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                data-testid="unity-live-start-btn"
                disabled={
                  busyAction !== null ||
                  state === "building_player" ||
                  !inspection?.isUnityProject
                }
                onClick={() => void handleStartLive(false)}
                className="gs-btn-primary inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold disabled:opacity-50"
              >
                {busyAction === "start" ? (
                  <StudioIcon name="loader" size="xs" spin />
                ) : (
                  <StudioIcon name="play" size="xs" />
                )}
                <span>
                  {carrier === "editor_attach"
                    ? "准备并等待 Editor 接入"
                    : standaloneReady
                      ? "启动原生 Player 推流"
                      : "构建并启动原生 Player"}
                </span>
              </button>

              {carrier === "standalone_player" && standaloneReady && (
                <button
                  type="button"
                  data-testid="unity-live-rebuild-btn"
                  disabled={busyAction !== null || state === "building_player"}
                  onClick={() => void handleStartLive(true)}
                  className="gs-btn-ghost inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-medium disabled:opacity-50"
                >
                  <StudioIcon name="wrench" size="xs" />
                  <span>重新增量编译</span>
                </button>
              )}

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
        )}
      </div>

      {/* Unity Console 底部抽屉 */}
      {consoleOpen && (
        <div
          data-testid="unity-live-console-drawer"
          className="gs-keep-dark gs-terminal shrink-0 border-t border-[var(--gs-terminal-border)] h-40 flex flex-col text-[11px] font-mono"
        >
          <div className="flex items-center justify-between px-3 py-1.5 border-b border-[var(--gs-terminal-border)] text-[var(--gs-terminal-muted)]">
            <span>Unity Runtime Console ({consoleEntries.length})</span>
            <button
              type="button"
              onClick={() => setConsoleEntries([])}
              className="text-[10.5px] hover:text-[var(--gs-terminal-text)]"
            >
              清空
            </button>
          </div>
          <div className="flex-1 overflow-auto p-2 space-y-1">
            {consoleEntries.length === 0 ? (
              <div className="text-[var(--gs-terminal-muted)] px-1">
                暂无 Unity 运行时日志（接入推流后自动采集 Application.logMessageReceived）。
              </div>
            ) : (
              consoleEntries.map((entry) => (
                <div
                  key={entry.id}
                  className="flex items-start gap-2 rounded px-1.5 py-0.5 hover:bg-white/5"
                >
                  <span
                    className={`uppercase text-[9.5px] px-1 rounded shrink-0 ${
                      entry.level === "error" || entry.level === "exception"
                        ? "bg-red-500/20 text-red-300"
                        : entry.level === "warning"
                          ? "bg-amber-500/20 text-amber-300"
                          : "bg-white/10 text-[var(--gs-terminal-muted)]"
                    }`}
                  >
                    {entry.level}
                  </span>
                  <span className="text-[var(--gs-terminal-text)] break-all">
                    {entry.message}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type WheelEvent as ReactWheelEvent,
  type CSSProperties,
} from "react";
import type {
  Project,
  UnityLiveCaptureMode,
  UnityLiveCarrier,
  UnityLiveClientWsMessage,
  UnityLiveConsoleEntry,
  UnityLiveControlBody,
  UnityLiveServerWsEvent,
  UnityLiveStatus,
  UnityLiveTransport,
  UnityProjectInspection,
} from "@gamestudio/protocol";
import { StudioIcon } from "../../../components/icons";
import { PreviewDeviceOverlay } from "../../../components/PreviewDeviceOverlay";
import { StudioSelect } from "../../../components/ui/StudioSelect";
import { api, resolveUnityLiveWsUrl } from "../../api";
import {
  getUnityNativeSurfaceCapabilities,
  isConnectedToLocalDesktopServer,
  type UnityNativeSurfaceCapabilities,
  type UnityNativeSurfaceOverlay,
} from "../../runtime";
import {
  detectBrowserH264DecodeCapabilities,
  parseGsufBinaryFrame,
  UnityBinaryJpegDecoder,
  UnityMseH264Decoder,
  UnityWebCodecsDecoder,
} from "./unity-live-decoder";
import type { GamePreviewViewport } from "../types";
import {
  areViewportsEqual,
  computeFittedStageBox,
  computeNormalizedFrameCoords,
  getViewportAspectRatio,
  resolveDefaultViewportFromInspection,
  resolveNormalizedSafeAreaPayload,
  resolveRenderScaleDescription,
  resolveScaledDeviceOverlayGeometry,
  resolveTargetUnityResolution,
} from "./unity-live-viewport";
import { useUnityNativeSurface } from "./useUnityNativeSurface";

export type UnityLiveMode = "editor_play" | "packaged";

export interface UnityLiveStreamStageProps {
  project: Project;
  inspection: UnityProjectInspection | undefined;
  inspectionLoaded?: boolean;
  viewport: GamePreviewViewport;
  bezelSizeClass: string;
  liveMode?: UnityLiveMode;
  onLiveModeChange?: (mode: UnityLiveMode) => void;
  modeSwitcher: ReactNode;
  onBackToChat: () => void;
  onLiveActiveChange?: (active: boolean) => void;
  isFullscreen?: boolean;
  onToggleFullscreen?: () => void;
}

function resolveStateLabel(state: UnityLiveStatus["state"] | undefined): string {
  switch (state) {
    case "preparing":
      return "正在准备";
    case "building_player":
      return "后台构建中";
    case "starting":
      return "连接运行时";
    case "streaming":
      return "实时运行中";
    case "paused":
      return "已暂停";
    case "error":
      return "预览异常";
    default:
      return "已停止";
  }
}

function extractSceneShortName(scenePath: string): string {
  const normalized = scenePath.replace(/\\/g, "/");
  const base = normalized.split("/").pop() ?? normalized;
  return base.replace(/\.unity$/i, "");
}

const TRANSPORT_OPTIONS: ReadonlyArray<{
  value: UnityLiveTransport;
  label: string;
}> = [
  { value: "auto", label: "自动择优" },
  { value: "native_surface", label: "本地原生 (0延迟)" },
  { value: "hw_h264", label: "硬件编码 H.264" },
  { value: "mjpeg_binary", label: "兼容 JPEG" },
];

function resolveTransportLabel(transport: UnityLiveTransport): string {
  switch (transport) {
    case "native_surface":
      return "本地原生 (0延迟)";
    case "hw_h264":
      return "硬件编码 H.264";
    case "mjpeg_binary":
      return "兼容 JPEG";
    default:
      return "自动择优";
  }
}

function mapDomButtonToUnity(domButton: number): number {
  if (domButton === 2) return 1; // right
  if (domButton === 1) return 2; // middle
  return 0; // left
}

function mapDomButtonsMaskToUnity(domMask: number): number {
  // DOM: bit0=left(1), bit1=right(2), bit2=middle(4).
  // Keep bitmask identical to protocol/bridge: 1=left, 2=right, 4=middle.
  return domMask & 7;
}

/**
 * Unity 原生实时画面推流（Live）舞台组件：
 * - 运行时优先：进入预览即自动拉起/复用后台隐藏 Standalone Player，零弹窗、零 Editor 提示；
 * - 工程变更时立即启动缓存 Player，并在工具栏显示非阻塞「工程已更新 · 重新构建」徽章；
 * - 真实视口比例联动（16:9 / 9:16 / 4:3 / 3:4 / 自适应），通过 set_resolution 实时同步 Unity 分辨率；
 * - 双通道：本地桌面零拷贝原生层（IOSurface / DXGI） + 硬件 H.264（WebCodecs / LAN MSE） + 二进制 JPEG 兜底。
 */
export function UnityLiveStreamStage({
  project,
  inspection,
  inspectionLoaded = true,
  viewport,
  liveMode = "editor_play",
  modeSwitcher,
  onBackToChat,
  onLiveActiveChange,
  isFullscreen = false,
  onToggleFullscreen,
}: UnityLiveStreamStageProps) {
  const [liveStatus, setLiveStatus] = useState<UnityLiveStatus | null>(null);
  const [preferredTransport, setPreferredTransport] =
    useState<UnityLiveTransport>("auto");
  const [effectiveTransport, setEffectiveTransport] =
    useState<UnityLiveTransport | null>(null);
  const [, setCaptureMode] = useState<UnityLiveCaptureMode>("off");
  const [nativeCaps, setNativeCaps] =
    useState<UnityNativeSurfaceCapabilities | null>(null);
  const [wsConnected, setWsConnected] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);
  const [consoleOpen, setConsoleOpen] = useState(false);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [consoleEntries, setConsoleEntries] = useState<UnityLiveConsoleEntry[]>(
    [],
  );
  const [lastFrameSize, setLastFrameSize] = useState<{
    width: number;
    height: number;
  } | null>(null);
  const [stageSize, setStageSize] = useState<{
    width: number;
    height: number;
  } | null>(null);
  const [userStopped, setUserStopped] = useState(false);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const nativeSlotRef = useRef<HTMLDivElement | null>(null);
  const stageBodyRef = useRef<HTMLDivElement | null>(null);
  const moreMenuRef = useRef<HTMLDivElement | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const webCodecsDecoderRef = useRef<UnityWebCodecsDecoder | null>(null);
  const webCodecsCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const mseDecoderRef = useRef<UnityMseH264Decoder | null>(null);
  const mseVideoElRef = useRef<HTMLVideoElement | null>(null);
  const jpegDecoderRef = useRef<UnityBinaryJpegDecoder | null>(null);
  const jpegCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const lastMoveSentAtRef = useRef(0);
  const lastKeyframeReqAtRef = useRef(0);
  const pointerEventsSeenRef = useRef(false);
  const activePointerIdRef = useRef<number | null>(null);
  const pressedButtonsRef = useRef(0);
  const lastSentPosRef = useRef<{ x: number; y: number } | null>(null);
  const lastSentButtonsRef = useRef(0);
  const autoStartAttemptedRef = useRef<string | null>(null);
  const userStoppedRef = useRef(false);
  const lastRequestedResRef = useRef<{ width: number; height: number } | null>(
    null,
  );
  const prevViewportRef = useRef<GamePreviewViewport>(viewport);
  const prevLiveModeRef = useRef<UnityLiveMode>(liveMode);
  const resizeTimerRef = useRef<number | null>(null);
  const activeFrameSizeRef = useRef<{ width: number; height: number } | null>(
    null,
  );

  const decodeCaps = useMemo(() => detectBrowserH264DecodeCapabilities(), []);
  const isLocalDesktop = useMemo(() => isConnectedToLocalDesktopServer(), []);

  const preferredTransportRef = useRef<UnityLiveTransport>(preferredTransport);
  const effectiveClientKindRef = useRef<"desktop_local" | "remote_web">(
    isLocalDesktop ? "desktop_local" : "remote_web",
  );

  preferredTransportRef.current = preferredTransport;

  const updateFrameSize = useCallback((width: number, height: number) => {
    if (width <= 0 || height <= 0) return;
    setLastFrameSize((prev) =>
      prev && prev.width === width && prev.height === height
        ? prev
        : { width, height },
    );
  }, []);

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

  const requestKeyframeThrottled = useCallback(() => {
    const now = performance.now();
    if (now - lastKeyframeReqAtRef.current < 500) {
      return;
    }
    lastKeyframeReqAtRef.current = now;
    sendWsMessage({ type: "request_keyframe" });
  }, [sendWsMessage]);

  const disposeDecoders = useCallback(() => {
    webCodecsDecoderRef.current?.dispose();
    webCodecsDecoderRef.current = null;
    webCodecsCanvasRef.current = null;

    mseDecoderRef.current?.dispose();
    mseDecoderRef.current = null;
    mseVideoElRef.current = null;

    jpegDecoderRef.current?.dispose();
    jpegDecoderRef.current = null;
    jpegCanvasRef.current = null;
  }, []);

  // Query Tauri native surface host capabilities on local desktop runtime
  useEffect(() => {
    if (!isLocalDesktop) {
      setNativeCaps({ supported: false, platform: "web", backend: "none" });
      return;
    }
    let cancelled = false;
    void getUnityNativeSurfaceCapabilities().then((caps) => {
      if (cancelled) return;
      setNativeCaps(caps);
      if (!caps.supported) {
        effectiveClientKindRef.current = "remote_web";
        sendWsMessage({
          type: "subscribe",
          projectId: project.id,
          clientKind: "remote_web",
          preferredTransport: preferredTransportRef.current,
          supportsWebCodecs: decodeCaps.supportsWebCodecs,
          supportsMseH264: decodeCaps.supportsMseH264,
          binaryFrames: true,
        });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [decodeCaps.supportsMseH264, decodeCaps.supportsWebCodecs, isLocalDesktop, project.id, sendWsMessage]);

  const standaloneReady = Boolean(liveStatus?.standalonePlayerReady);
  const state = liveStatus?.state ?? "idle";
  const isStreamActive =
    state === "streaming" || state === "paused" || Boolean(liveStatus?.bridgeConnected);
  const activeFrameSize = useMemo<{ width: number; height: number } | null>(() => {
    if (lastFrameSize && lastFrameSize.width > 0 && lastFrameSize.height > 0) {
      return lastFrameSize;
    }
    if (
      liveStatus?.nativeSurface &&
      liveStatus.nativeSurface.width > 0 &&
      liveStatus.nativeSurface.height > 0
    ) {
      return {
        width: liveStatus.nativeSurface.width,
        height: liveStatus.nativeSurface.height,
      };
    }
    if (liveStatus && liveStatus.width > 0 && liveStatus.height > 0) {
      return { width: liveStatus.width, height: liveStatus.height };
    }
    return null;
  }, [lastFrameSize, liveStatus]);
  activeFrameSizeRef.current = activeFrameSize;

  const displayedTransport: UnityLiveTransport =
    effectiveTransport ?? liveStatus?.transport ?? preferredTransport;
  const nativeSurfaceActive =
    isStreamActive &&
    effectiveTransport === "native_surface" &&
    isLocalDesktop &&
    Boolean(nativeCaps?.supported);
  const useMseVideo =
    isStreamActive &&
    effectiveTransport === "hw_h264" &&
    !decodeCaps.supportsWebCodecs &&
    decodeCaps.supportsMseH264;

  const targetAspect = getViewportAspectRatio(viewport);
  const frameAspect =
    targetAspect ??
    (nativeSurfaceActive &&
    activeFrameSize &&
    activeFrameSize.width > 0 &&
    activeFrameSize.height > 0
      ? activeFrameSize.width / activeFrameSize.height
      : null);

  const framePixelBox = useMemo<{ width: number; height: number } | null>(() => {
    if (frameAspect !== null && stageSize && stageSize.width > 0 && stageSize.height > 0) {
      return computeFittedStageBox(stageSize.width, stageSize.height, frameAspect);
    }
    if (stageSize && stageSize.width > 0 && stageSize.height > 0) {
      return stageSize;
    }
    return activeFrameSize;
  }, [activeFrameSize, frameAspect, stageSize]);

  const overlayGeom = useMemo(() => {
    if (!framePixelBox || framePixelBox.width <= 0 || framePixelBox.height <= 0) {
      return null;
    }
    return resolveScaledDeviceOverlayGeometry(
      viewport,
      framePixelBox.width,
      framePixelBox.height,
    );
  }, [framePixelBox, viewport]);

  const nativeOverlay = useMemo<UnityNativeSurfaceOverlay | null>(() => {
    if (!overlayGeom) return null;
    return {
      cornerRadius: overlayGeom.cornerRadius,
      cutoutKind: overlayGeom.cutoutKind,
      cutoutX: overlayGeom.cutoutX,
      cutoutY: overlayGeom.cutoutY,
      cutoutW: overlayGeom.cutoutW,
      cutoutH: overlayGeom.cutoutH,
      cutoutRadius: overlayGeom.cutoutRadius,
      showSafeArea: overlayGeom.showSafeArea,
      safeTop: overlayGeom.safeTop,
      safeBottom: overlayGeom.safeBottom,
      safeLeft: overlayGeom.safeLeft,
      safeRight: overlayGeom.safeRight,
    };
  }, [overlayGeom]);

  const { overlayBlocked: nativeOverlayBlocked } = useUnityNativeSurface({
    slotRef: nativeSlotRef,
    active: nativeSurfaceActive,
    surface: liveStatus?.nativeSurface ?? null,
    capabilities: nativeCaps,
    overlay: nativeOverlay,
    layoutKey: isFullscreen ? "fullscreen" : "normal",
    onAttachError: (msg) => setErrorMsg(msg),
  });

  // Dispose inactive decoders whenever transport/target switches or stream stops
  useEffect(() => {
    if (!isStreamActive || nativeSurfaceActive) {
      disposeDecoders();
      return;
    }
    if (!useMseVideo) {
      mseDecoderRef.current?.dispose();
      mseDecoderRef.current = null;
      mseVideoElRef.current = null;
    }
    if (effectiveTransport !== "hw_h264" || useMseVideo) {
      webCodecsDecoderRef.current?.dispose();
      webCodecsDecoderRef.current = null;
      webCodecsCanvasRef.current = null;
    }
    if (
      effectiveTransport === "hw_h264" ||
      effectiveTransport === "native_surface"
    ) {
      jpegDecoderRef.current?.dispose();
      jpegDecoderRef.current = null;
      jpegCanvasRef.current = null;
    }
  }, [
    disposeDecoders,
    effectiveTransport,
    isStreamActive,
    nativeSurfaceActive,
    useMseVideo,
  ]);

  useEffect(() => {
    return () => {
      disposeDecoders();
    };
  }, [disposeDecoders]);

  useEffect(() => {
    onLiveActiveChange?.(isStreamActive);
  }, [isStreamActive, onLiveActiveChange]);

  // Reset project-scoped auto-start & UI state when switching projects
  useEffect(() => {
    autoStartAttemptedRef.current = null;
    userStoppedRef.current = false;
    setUserStopped(false);
    lastRequestedResRef.current = null;
    setLiveStatus(null);
    setLastFrameSize(null);
    setConsoleEntries([]);
    setMoreMenuOpen(false);
    setErrorMsg(null);
    setNoticeMsg(null);
  }, [project.id]);

  useEffect(() => {
    if (isFullscreen) {
      setMoreMenuOpen(false);
    }
  }, [isFullscreen]);

  // Dismiss secondary overflow menu on outside click or Escape
  useEffect(() => {
    if (!moreMenuOpen) return;
    const onDocMouseDown = (ev: MouseEvent) => {
      if (
        moreMenuRef.current &&
        ev.target instanceof Node &&
        !moreMenuRef.current.contains(ev.target)
      ) {
        setMoreMenuOpen(false);
      }
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        setMoreMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", onDocMouseDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onDocMouseDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [moreMenuOpen]);

  // Track available preview stage body dimensions for real-time aspect fitting & adaptive resize
  useEffect(() => {
    const el = stageBodyRef.current;
    if (!el) return;
    const updateSize = (w: number, h: number) => {
      if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) return;
      const rw = Math.floor(w);
      const rh = Math.floor(h);
      setStageSize((prev) =>
        prev && Math.abs(prev.width - rw) < 2 && Math.abs(prev.height - rh) < 2
          ? prev
          : { width: rw, height: rh },
      );
    };
    const syncRect = () => {
      const rect = el.getBoundingClientRect();
      updateSize(rect.width, rect.height);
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
            updateSize(entry.contentRect.width, entry.contentRect.height);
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
  }, [isFullscreen]);

  // Release held virtual pointer buttons if window loses focus mid-drag
  useEffect(() => {
    if (typeof window === "undefined") return;
    const handleWindowBlur = () => {
      const held = pressedButtonsRef.current;
      if (held === 0) return;
      const pos = lastSentPosRef.current ?? { x: 0.5, y: 0.5 };
      for (const btn of [0, 1, 2]) {
        if ((held & (1 << btn)) !== 0) {
          sendWsMessage({
            type: "input",
            event: { type: "pointer_up", x: pos.x, y: pos.y, button: btn },
          });
        }
      }
      pressedButtonsRef.current = 0;
      lastSentButtonsRef.current = 0;
      activePointerIdRef.current = null;
    };
    window.addEventListener("blur", handleWindowBlur);
    return () => window.removeEventListener("blur", handleWindowBlur);
  }, [sendWsMessage]);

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

  const handleBinaryFrame = useCallback(
    (buffer: ArrayBuffer) => {
      const parsed = parseGsufBinaryFrame(buffer);
      if (!parsed) return;
      updateFrameSize(parsed.width, parsed.height);

      if (parsed.codec === "h264") {
        const shouldUseMse =
          !decodeCaps.supportsWebCodecs && decodeCaps.supportsMseH264;
        if (shouldUseMse) {
          const video = videoRef.current;
          if (!video) {
            requestKeyframeThrottled();
            return;
          }
          if (!mseDecoderRef.current || mseVideoElRef.current !== video) {
            mseDecoderRef.current?.dispose();
            mseVideoElRef.current = video;
            mseDecoderRef.current = new UnityMseH264Decoder({
              video,
              onFrameSize: updateFrameSize,
              onNeedKeyframe: requestKeyframeThrottled,
              onError: (err) => setErrorMsg(err.message),
            });
          }
          mseDecoderRef.current.pushFrame({
            payload: parsed.payload,
            width: parsed.width,
            height: parsed.height,
            keyframe: parsed.keyframe,
          });
          return;
        }
        if (decodeCaps.supportsWebCodecs) {
          const canvas = canvasRef.current;
          if (!canvas) {
            requestKeyframeThrottled();
            return;
          }
          if (
            !webCodecsDecoderRef.current ||
            webCodecsCanvasRef.current !== canvas
          ) {
            webCodecsDecoderRef.current?.dispose();
            webCodecsCanvasRef.current = canvas;
            webCodecsDecoderRef.current = new UnityWebCodecsDecoder({
              canvas,
              onFramePainted: updateFrameSize,
              onNeedKeyframe: requestKeyframeThrottled,
              onError: (err) => setErrorMsg(err.message),
            });
          }
          webCodecsDecoderRef.current.pushFrame({
            payload: parsed.payload,
            width: parsed.width,
            height: parsed.height,
            keyframe: parsed.keyframe,
          });
        }
        return;
      }

      if (parsed.codec === "jpeg") {
        const canvas = canvasRef.current;
        if (!canvas) return;
        if (!jpegDecoderRef.current || jpegCanvasRef.current !== canvas) {
          jpegDecoderRef.current?.dispose();
          jpegCanvasRef.current = canvas;
          jpegDecoderRef.current = new UnityBinaryJpegDecoder({
            canvas,
            onFramePainted: updateFrameSize,
            onError: (err) => setErrorMsg(err.message),
          });
        }
        jpegDecoderRef.current.pushFrame({
          payload: parsed.payload,
          width: parsed.width,
          height: parsed.height,
        });
      }
    },
    [
      decodeCaps.supportsMseH264,
      decodeCaps.supportsWebCodecs,
      requestKeyframeThrottled,
      updateFrameSize,
    ],
  );

  const handleBinaryFrameRef = useRef(handleBinaryFrame);
  handleBinaryFrameRef.current = handleBinaryFrame;

  // Connect live WS channel for real-time binary/JSON frames, state updates, console entries, and input forwarding
  useEffect(() => {
    if (typeof WebSocket === "undefined") {
      return;
    }
    let closed = false;
    let reconnectTimer: number | null = null;

    const connect = () => {
      if (closed) return;
      const baseUrl = resolveUnityLiveWsUrl(project.id);
      const sep = baseUrl.includes("?") ? "&" : "?";
      const wsUrl = `${baseUrl}${sep}clientKind=${encodeURIComponent(
        effectiveClientKindRef.current,
      )}&preferredTransport=${encodeURIComponent(
        preferredTransportRef.current,
      )}&supportsWebCodecs=${decodeCaps.supportsWebCodecs ? "1" : "0"}&supportsMseH264=${
        decodeCaps.supportsMseH264 ? "1" : "0"
      }&binaryFrames=1`;
      const ws = new WebSocket(wsUrl);
      ws.binaryType = "arraybuffer";
      wsRef.current = ws;

      ws.onopen = () => {
        if (closed) return;
        setWsConnected(true);
        sendWsMessage({
          type: "subscribe",
          projectId: project.id,
          clientKind: effectiveClientKindRef.current,
          preferredTransport: preferredTransportRef.current,
          supportsWebCodecs: decodeCaps.supportsWebCodecs,
          supportsMseH264: decodeCaps.supportsMseH264,
          binaryFrames: true,
        });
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
        if (event.data instanceof ArrayBuffer) {
          handleBinaryFrameRef.current(event.data);
          return;
        }
        let parsed: UnityLiveServerWsEvent;
        try {
          parsed = JSON.parse(String(event.data)) as UnityLiveServerWsEvent;
        } catch {
          return;
        }
        if (parsed.type === "subscriber_state") {
          setEffectiveTransport(parsed.effectiveTransport);
          setCaptureMode(parsed.captureMode);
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
          updateFrameSize(parsed.width, parsed.height);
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
  }, [
    decodeCaps.supportsMseH264,
    decodeCaps.supportsWebCodecs,
    project.id,
    sendWsMessage,
    updateFrameSize,
  ]);

  const handleTransportChange = (nextValue: string) => {
    const next = nextValue as UnityLiveTransport;
    setPreferredTransport(next);
    preferredTransportRef.current = next;
    sendWsMessage({ type: "set_transport", transport: next });
  };

  const startLiveWithOptions = useCallback(
    async (opts: {
      carrier?: UnityLiveCarrier;
      rebuildPlayer?: boolean;
      launchEditor?: boolean;
      autoEnterPlay?: boolean;
      targetSize?: { width: number; height: number };
    }) => {
      const defaultCarrier: UnityLiveCarrier =
        liveMode === "packaged" ? "standalone_player" : "editor_attach";
      const nextCarrier = opts.carrier ?? defaultCarrier;
      const rebuildPlayer = Boolean(opts.rebuildPlayer);
      setBusyAction(rebuildPlayer ? "rebuild" : "start");
      setErrorMsg(null);
      setNoticeMsg(null);
      setMoreMenuOpen(false);
      userStoppedRef.current = false;
      setUserStopped(false);

      const dpr =
        typeof window !== "undefined" &&
        Number.isFinite(window.devicePixelRatio) &&
        window.devicePixelRatio > 0
          ? window.devicePixelRatio
          : 1;
      const effectiveViewport =
        viewport.profileId !== "responsive"
          ? viewport
          : resolveDefaultViewportFromInspection(inspection);
      const targetSize =
        opts.targetSize ??
        resolveTargetUnityResolution(effectiveViewport, stageSize, dpr);
      const safeArea = resolveNormalizedSafeAreaPayload(effectiveViewport);
      lastRequestedResRef.current = targetSize;

      try {
        const next = await api.startUnityLive(project.id, {
          carrier: nextCarrier,
          fps: 24,
          quality: 75,
          width: targetSize.width,
          height: targetSize.height,
          streamWidth: targetSize.width,
          streamHeight: targetSize.height,
          rebuildPlayer,
          ...(nextCarrier === "editor_attach"
            ? {
                launchEditor: opts.launchEditor ?? true,
                autoEnterPlay: opts.autoEnterPlay ?? true,
              }
            : {}),
          ...(safeArea ? { safeArea } : {}),
          transport: preferredTransportRef.current,
        });
        setLiveStatus(next);
      } catch (err) {
        setErrorMsg(
          err instanceof Error ? err.message : "启动 Unity 实时预览失败",
        );
      } finally {
        setBusyAction(null);
      }
    },
    [inspection, liveMode, project.id, stageSize, viewport],
  );

  // Zero-dialog auto-start for the active preview mode:
  // - "editor_play" (DEFAULT): auto-launches Unity Editor if needed & auto-enters Play mode
  // - "packaged": auto-launches cached hidden Standalone Player immediately (or triggers silent build)
  useEffect(() => {
    if (!inspectionLoaded || !liveStatus || !inspection?.isUnityProject) return;
    const modeKey = `${project.id}:${liveMode}`;
    const modeSwitched = prevLiveModeRef.current !== liveMode;
    if (modeSwitched) {
      prevLiveModeRef.current = liveMode;
      autoStartAttemptedRef.current = modeKey;
      userStoppedRef.current = false;
      setUserStopped(false);
      void startLiveWithOptions({
        carrier: liveMode === "packaged" ? "standalone_player" : "editor_attach",
        launchEditor: liveMode === "editor_play",
        autoEnterPlay: liveMode === "editor_play",
        rebuildPlayer: false,
      });
      return;
    }
    if (liveStatus.state !== "idle") return;
    if (userStoppedRef.current) return;
    if (autoStartAttemptedRef.current === modeKey) return;
    autoStartAttemptedRef.current = modeKey;
    void startLiveWithOptions({
      carrier: liveMode === "packaged" ? "standalone_player" : "editor_attach",
      launchEditor: liveMode === "editor_play",
      autoEnterPlay: liveMode === "editor_play",
      rebuildPlayer: false,
    });
  }, [inspection, inspectionLoaded, liveMode, liveStatus, project.id, startLiveWithOptions]);

  // Synchronize selected device profile / resolution / safe area / responsive container resize to Unity in BOTH modes
  useEffect(() => {
    if (resizeTimerRef.current !== null) {
      window.clearTimeout(resizeTimerRef.current);
      resizeTimerRef.current = null;
    }
    if (!isStreamActive) {
      prevViewportRef.current = viewport;
      return;
    }
    if (
      viewport.profileId === "responsive" &&
      (!stageSize || stageSize.width < 120 || stageSize.height < 120)
    ) {
      prevViewportRef.current = viewport;
      return;
    }
    const dpr =
      typeof window !== "undefined" &&
      Number.isFinite(window.devicePixelRatio) &&
      window.devicePixelRatio > 0
        ? window.devicePixelRatio
        : 1;
    const desired = resolveTargetUnityResolution(viewport, stageSize, dpr);
    const safeArea = resolveNormalizedSafeAreaPayload(viewport);
    const baseline =
      lastRequestedResRef.current ??
      (liveStatus && liveStatus.width > 0 && liveStatus.height > 0
        ? { width: liveStatus.width, height: liveStatus.height }
        : null);
    const viewportChanged = !areViewportsEqual(prevViewportRef.current, viewport);
    prevViewportRef.current = viewport;

    if (
      !viewportChanged &&
      baseline &&
      Math.abs(baseline.width - desired.width) < 4 &&
      Math.abs(baseline.height - desired.height) < 4
    ) {
      return;
    }

    const sendResize = () => {
      lastRequestedResRef.current = desired;
      void api
        .controlUnityLive(project.id, {
          action: "set_resolution",
          width: desired.width,
          height: desired.height,
          ...(safeArea ? { safeArea } : {}),
        })
        .catch(() => {
          // ignore transient resize errors during reconnect/rebuild
        });
    };

    if (viewportChanged || viewport.profileId !== "responsive") {
      sendResize();
      return;
    }

    resizeTimerRef.current = window.setTimeout(() => {
      resizeTimerRef.current = null;
      sendResize();
    }, 200);

    return () => {
      if (resizeTimerRef.current !== null) {
        window.clearTimeout(resizeTimerRef.current);
        resizeTimerRef.current = null;
      }
    };
  }, [isStreamActive, liveStatus, project.id, stageSize, viewport]);

  const handleStartLive = async (rebuildPlayer = false) => {
    await startLiveWithOptions({
      carrier: liveMode === "packaged" ? "standalone_player" : "editor_attach",
      launchEditor: liveMode === "editor_play",
      autoEnterPlay: liveMode === "editor_play",
      rebuildPlayer,
    });
  };

  const handleStopLive = async () => {
    setBusyAction("stop");
    setErrorMsg(null);
    userStoppedRef.current = true;
    setUserStopped(true);
    try {
      const next = await api.stopUnityLive(project.id);
      setLiveStatus(next);
      setNoticeMsg("已停止预览并回收后台进程");
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "停止 Unity 实时预览失败",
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

  const emitPointerMove = (
    el: HTMLElement,
    clientX: number,
    clientY: number,
    rawButtons: number,
    pointerId: number | null,
    force = false,
  ) => {
    const inferredButtons =
      rawButtons !== 0
        ? mapDomButtonsMaskToUnity(rawButtons)
        : pointerId !== null && activePointerIdRef.current === pointerId
          ? pressedButtonsRef.current
          : 0;
    const buttonsChanged = inferredButtons !== lastSentButtonsRef.current;
    const minIntervalMs = inferredButtons !== 0 ? 16 : 33;
    const now = performance.now();
    if (!force && !buttonsChanged && now - lastMoveSentAtRef.current < minIntervalMs) {
      return;
    }
    const { x, y } = computeNormalizedFrameCoords(
      el,
      clientX,
      clientY,
      activeFrameSizeRef.current,
    );
    if (
      force &&
      !buttonsChanged &&
      lastSentPosRef.current &&
      lastSentPosRef.current.x === x &&
      lastSentPosRef.current.y === y
    ) {
      return;
    }
    lastMoveSentAtRef.current = now;
    lastSentPosRef.current = { x, y };
    lastSentButtonsRef.current = inferredButtons;
    sendWsMessage({
      type: "input",
      event: { type: "pointer_move", x, y, buttons: inferredButtons },
    });
  };

  const emitPointerDown = (
    el: HTMLElement,
    clientX: number,
    clientY: number,
    domButton: number,
    pointerId: number | null,
  ) => {
    el.focus();
    const unityBtn = mapDomButtonToUnity(domButton);
    const bit = 1 << unityBtn;
    pressedButtonsRef.current |= bit;
    lastSentButtonsRef.current = pressedButtonsRef.current;
    lastMoveSentAtRef.current = 0;
    if (pointerId !== null) {
      activePointerIdRef.current = pointerId;
    }
    const { x, y } = computeNormalizedFrameCoords(
      el,
      clientX,
      clientY,
      activeFrameSizeRef.current,
    );
    lastSentPosRef.current = { x, y };
    sendWsMessage({
      type: "input",
      event: { type: "pointer_down", x, y, button: unityBtn },
    });
  };

  const emitPointerUp = (
    el: HTMLElement,
    clientX: number,
    clientY: number,
    domButton: number,
    pointerId: number | null,
  ) => {
    const unityBtn = mapDomButtonToUnity(domButton);
    const bit = 1 << unityBtn;
    const wasHeld = (pressedButtonsRef.current & bit) !== 0;
    const { x, y } = computeNormalizedFrameCoords(
      el,
      clientX,
      clientY,
      activeFrameSizeRef.current,
    );
    // Flush the final drag coordinate before releasing the button so drags never end short.
    if (
      wasHeld &&
      (!lastSentPosRef.current ||
        lastSentPosRef.current.x !== x ||
        lastSentPosRef.current.y !== y)
    ) {
      emitPointerMove(el, clientX, clientY, pressedButtonsRef.current, pointerId, true);
    }
    pressedButtonsRef.current &= ~bit;
    lastSentButtonsRef.current = pressedButtonsRef.current;
    lastSentPosRef.current = { x, y };
    if (pressedButtonsRef.current === 0 && activePointerIdRef.current === pointerId) {
      activePointerIdRef.current = null;
    }
    sendWsMessage({
      type: "input",
      event: { type: "pointer_up", x, y, button: unityBtn },
    });
  };

  const handleSurfacePointerDown = (e: ReactPointerEvent<HTMLElement>) => {
    pointerEventsSeenRef.current = true;
    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture?.(e.pointerId);
    } catch {
      // ignore if capture unavailable
    }
    emitPointerDown(e.currentTarget, e.clientX, e.clientY, e.button, e.pointerId);
  };

  const handleSurfacePointerMove = (e: ReactPointerEvent<HTMLElement>) => {
    pointerEventsSeenRef.current = true;
    emitPointerMove(e.currentTarget, e.clientX, e.clientY, e.buttons, e.pointerId);
  };

  const handleSurfacePointerUp = (e: ReactPointerEvent<HTMLElement>) => {
    pointerEventsSeenRef.current = true;
    try {
      if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
        e.currentTarget.releasePointerCapture?.(e.pointerId);
      }
    } catch {
      // ignore
    }
    emitPointerUp(e.currentTarget, e.clientX, e.clientY, e.button, e.pointerId);
  };

  const handleSurfacePointerCancel = (e: ReactPointerEvent<HTMLElement>) => {
    pointerEventsSeenRef.current = true;
    if (pressedButtonsRef.current === 0) return;
    const held = pressedButtonsRef.current;
    for (const btn of [0, 1, 2]) {
      if ((held & (1 << btn)) !== 0) {
        const domBtn = btn === 1 ? 2 : btn === 2 ? 1 : 0;
        emitPointerUp(e.currentTarget, e.clientX, e.clientY, domBtn, e.pointerId);
      }
    }
  };

  const handleSurfaceLostPointerCapture = (e: ReactPointerEvent<HTMLElement>) => {
    if (activePointerIdRef.current !== e.pointerId || pressedButtonsRef.current === 0) {
      return;
    }
    handleSurfacePointerCancel(e);
  };

  const handleSurfaceMouseMove = (e: ReactMouseEvent<HTMLElement>) => {
    if (pointerEventsSeenRef.current) return;
    emitPointerMove(e.currentTarget, e.clientX, e.clientY, e.buttons, null);
  };

  const handleSurfaceMouseDown = (e: ReactMouseEvent<HTMLElement>) => {
    if (pointerEventsSeenRef.current) return;
    e.preventDefault();
    emitPointerDown(e.currentTarget, e.clientX, e.clientY, e.button, null);
  };

  const handleSurfaceMouseUp = (e: ReactMouseEvent<HTMLElement>) => {
    if (pointerEventsSeenRef.current) return;
    emitPointerUp(e.currentTarget, e.clientX, e.clientY, e.button, null);
  };

  const handleSurfaceWheel = (e: ReactWheelEvent<HTMLElement>) => {
    const { x, y } = computeNormalizedFrameCoords(
      e.currentTarget,
      e.clientX,
      e.clientY,
      activeFrameSizeRef.current,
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

  const handleSurfaceKeyDown = (e: ReactKeyboardEvent<HTMLElement>) => {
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

  const handleSurfaceKeyUp = (e: ReactKeyboardEvent<HTMLElement>) => {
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

  const renderScaleHint = useMemo(
    () =>
      resolveRenderScaleDescription(
        viewport,
        activeFrameSize ?? resolveTargetUnityResolution(viewport, stageSize, 1),
      ),
    [activeFrameSize, stageSize, viewport],
  );

  const errorCount = useMemo(
    () =>
      consoleEntries.filter(
        (e) => e.level === "error" || e.level === "exception",
      ).length,
    [consoleEntries],
  );

  const frameBoxStyle = useMemo<CSSProperties>(() => {
    const radiusStyle =
      overlayGeom && overlayGeom.cornerRadius > 0
        ? { borderRadius: `${overlayGeom.cornerRadius}px` }
        : {};
    if (frameAspect !== null) {
      if (stageSize && stageSize.width > 0 && stageSize.height > 0) {
        const fitted = computeFittedStageBox(
          stageSize.width,
          stageSize.height,
          frameAspect,
        );
        return {
          width: `${fitted.width}px`,
          height: `${fitted.height}px`,
          ...radiusStyle,
        };
      }
      return {
        aspectRatio: String(frameAspect),
        maxWidth: "100%",
        maxHeight: "100%",
        width: frameAspect >= 1 ? "100%" : "auto",
        height: frameAspect < 1 ? "100%" : "auto",
        ...radiusStyle,
      };
    }
    return { width: "100%", height: "100%", ...radiusStyle };
  }, [frameAspect, overlayGeom, stageSize]);

  const isAutoStarting =
    !isStreamActive &&
    state !== "building_player" &&
    state !== "error" &&
    !errorMsg &&
    !userStopped &&
    Boolean(inspection?.isUnityProject) &&
    (liveStatus === null ||
      !inspectionLoaded ||
      state === "preparing" ||
      state === "starting" ||
      state === "idle");

  const reserveNativeTopBar = Boolean(
    isFullscreen &&
      nativeSurfaceActive &&
      (frameAspect === null || frameAspect >= 1),
  );

  return (
    <div
      data-testid="unity-live-stage"
      data-fullscreen={isFullscreen ? "true" : "false"}
      className={
        isFullscreen
          ? "gs-preview-bezel flex flex-col overflow-hidden rounded-none border-0 shadow-none w-full h-full"
          : "gs-preview-bezel flex flex-col overflow-hidden rounded-2xl w-full h-full min-h-[440px]"
      }
    >
      {/* 顶部控制条（遵循极简终端头规范，全屏时隐藏以最大化画面占比） */}
      {!isFullscreen && (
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
          <span
            data-testid="unity-live-transport-badge"
            className="gs-badge gs-badge-neutral px-2 py-0.5 text-[10px] inline-flex items-center gap-1"
          >
            {resolveTransportLabel(displayedTransport)}
          </span>
          {liveStatus && isStreamActive && (
            <span
              data-testid="unity-live-resolution-meta"
              title={renderScaleHint ?? undefined}
              className="font-mono text-[var(--gs-terminal-muted)] tabular-nums"
            >
              {liveStatus.fps} FPS ·{" "}
              {lastFrameSize?.width ?? liveStatus.width}×
              {lastFrameSize?.height ?? liveStatus.height} ·{" "}
              {nativeSurfaceActive
                ? (nativeCaps?.backend || "native").toUpperCase()
                : effectiveTransport === "hw_h264"
                  ? `H264 (${useMseVideo ? "MSE" : decodeCaps.supportsWebCodecs ? "WebCodecs" : "JPEG"})`
                  : `${liveStatus.codec.toUpperCase()}${decodeCaps.supportsWebCodecs ? " (WebCodecs)" : ""}`}
            </span>
          )}
          {liveStatus?.sceneName && (
            <span className="font-mono text-[var(--gs-terminal-text)] truncate max-w-[160px]">
              场景: {liveStatus.sceneName}
            </span>
          )}
          {isStreamActive && liveStatus?.carrier === "editor_attach" && !liveStatus?.isPlaying && (
            <span
              data-testid="unity-live-edit-mode-badge"
              className="gs-badge gs-badge-neutral px-2 py-0.5 text-[10px] inline-flex items-center gap-1"
            >
              Edit 模式
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
          {isStreamActive &&
            liveStatus?.standaloneBuildStale &&
            liveStatus?.carrier !== "editor_attach" && (
              <button
                type="button"
                data-testid="unity-live-stale-rebuild-btn"
                disabled={busyAction !== null}
                title={
                  liveStatus.standaloneBuildStaleReason ??
                  "检测到工程文件变化，点击后台增量重建并热切换"
                }
                onClick={() => void handleStartLive(true)}
                className="inline-flex items-center gap-1 rounded-md border border-[var(--gs-warning-border)] bg-[var(--gs-warning-soft)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--gs-warning)] hover:bg-[var(--gs-warning)]/20 transition disabled:opacity-50"
              >
                <StudioIcon
                  name={busyAction === "rebuild" ? "loader" : "wrench"}
                  size="xs"
                  spin={busyAction === "rebuild"}
                />
                <span>工程已更新 · 重新构建</span>
              </button>
            )}
          <div className="w-36">
            <StudioSelect
              testId="unity-live-transport-select"
              ariaLabel="选择 Unity 传输模式"
              size="sm"
              value={preferredTransport}
              options={TRANSPORT_OPTIONS}
              onChange={handleTransportChange}
            />
          </div>
          {isStreamActive && (
            <>
              {liveStatus?.carrier === "editor_attach" && !liveStatus?.isPlaying ? (
                <button
                  type="button"
                  data-testid="unity-live-play-btn"
                  onClick={() => void handleControl({ action: "play" })}
                  className="inline-flex items-center gap-1 rounded-md border border-[var(--gs-terminal-border)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--gs-terminal-text)] hover:bg-[var(--gs-terminal-border)] transition"
                >
                  <StudioIcon name="play" size="xs" />
                  <span>进入 Play</span>
                </button>
              ) : liveStatus?.isPaused ? (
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
                    ? "bg-[var(--gs-danger)] text-[var(--gs-terminal-text)]"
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
              <span>停止</span>
            </button>
          )}

          {onToggleFullscreen && (
            <button
              type="button"
              data-testid="unity-live-fullscreen-btn"
              aria-label={isFullscreen ? "退出全屏" : "全屏预览"}
              aria-pressed={Boolean(isFullscreen)}
              title={isFullscreen ? "退出全屏 (Esc)" : "全屏预览"}
              onClick={onToggleFullscreen}
              className="inline-flex items-center gap-1 rounded-md border border-[var(--gs-terminal-border)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--gs-terminal-text)] hover:bg-[var(--gs-terminal-border)] transition"
            >
              <StudioIcon
                name={isFullscreen ? "minimize" : "maximize"}
                size="xs"
              />
              <span>{isFullscreen ? "退出" : "全屏"}</span>
            </button>
          )}

          {/* 打包构建模式专用溢出菜单（重新构建打包运行时） */}
          {liveMode === "packaged" && (
            <div ref={moreMenuRef} className="relative">
              <button
                type="button"
                data-testid="unity-live-more-menu-btn"
                aria-label="更多打包预览选项"
                aria-haspopup="menu"
                aria-expanded={moreMenuOpen}
                onClick={() => setMoreMenuOpen((prev) => !prev)}
                className="inline-flex items-center justify-center rounded-md border border-[var(--gs-terminal-border)] px-1.5 py-0.5 text-[var(--gs-terminal-text)] hover:bg-[var(--gs-terminal-border)] transition"
              >
                <StudioIcon name="more-horizontal" size="xs" />
              </button>
              {moreMenuOpen && (
                <div
                  data-gs-overlay="true"
                  role="menu"
                  aria-label="打包预览选项"
                  className="gs-select-popover absolute right-0 top-full z-40 mt-1 w-48 text-xs"
                >
                  <button
                    type="button"
                    role="menuitem"
                    data-testid="unity-live-rebuild-btn"
                    disabled={
                      busyAction !== null ||
                      state === "building_player" ||
                      !inspection?.isUnityProject
                    }
                    onClick={() => void handleStartLive(true)}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left hover:bg-[var(--gs-surface-hover)] disabled:opacity-45"
                  >
                    <StudioIcon name="wrench" size="xs" />
                    <span>重新构建打包运行时</span>
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
      )}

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

      {/* 主舞台：运行时优先自动拉起并按真实视口比例自适应渲染 */}
      <div
        className={`relative flex-1 min-h-0 w-full flex flex-col ${
          isFullscreen ? (reserveNativeTopBar ? "pt-12 px-0 pb-0" : "p-0") : "p-3"
        } ${
          nativeSurfaceActive ? "bg-transparent" : "bg-[var(--gs-terminal-bg)]"
        }`}
      >
        <div
          ref={stageBodyRef}
          className="relative flex-1 min-h-0 w-full flex items-center justify-center overflow-hidden"
        >
        {isStreamActive ? (
          <div
            data-testid="unity-live-frame-box"
            style={frameBoxStyle}
            className={`relative flex items-center justify-center overflow-hidden ${
              isFullscreen ? "rounded-none" : "rounded-lg"
            }`}
          >
          {nativeSurfaceActive ? (
            <div
              ref={nativeSlotRef}
              data-testid="unity-native-surface-slot"
              data-overlay-blocked={nativeOverlayBlocked ? "true" : "false"}
              tabIndex={0}
              draggable={false}
              onDragStart={(e) => e.preventDefault()}
              onPointerDown={handleSurfacePointerDown}
              onPointerMove={handleSurfacePointerMove}
              onPointerUp={handleSurfacePointerUp}
              onPointerCancel={handleSurfacePointerCancel}
              onLostPointerCapture={handleSurfaceLostPointerCapture}
              onMouseMove={handleSurfaceMouseMove}
              onMouseDown={handleSurfaceMouseDown}
              onMouseUp={handleSurfaceMouseUp}
              onWheel={handleSurfaceWheel}
              onKeyDown={handleSurfaceKeyDown}
              onKeyUp={handleSurfaceKeyUp}
              onContextMenu={(e) => e.preventDefault()}
              className="h-full w-full min-h-[160px] rounded-lg border border-transparent bg-transparent outline-none focus:ring-2 focus:ring-[var(--gs-accent)] cursor-crosshair select-none touch-none"
            />
          ) : useMseVideo ? (
            <div className="relative flex h-full w-full items-center justify-center">
              <video
                ref={videoRef}
                data-testid="unity-live-mse-video"
                autoPlay
                muted
                playsInline
                className={`h-full w-full bg-black object-contain ${
                  isFullscreen ? "rounded-none border-0" : "rounded-lg border border-[var(--gs-border)]"
                }`}
              />
              <div
                data-testid="unity-live-input-overlay"
                tabIndex={0}
                draggable={false}
                onDragStart={(e) => e.preventDefault()}
                onPointerDown={handleSurfacePointerDown}
                onPointerMove={handleSurfacePointerMove}
                onPointerUp={handleSurfacePointerUp}
                onPointerCancel={handleSurfacePointerCancel}
                onLostPointerCapture={handleSurfaceLostPointerCapture}
                onMouseMove={handleSurfaceMouseMove}
                onMouseDown={handleSurfaceMouseDown}
                onMouseUp={handleSurfaceMouseUp}
                onWheel={handleSurfaceWheel}
                onKeyDown={handleSurfaceKeyDown}
                onKeyUp={handleSurfaceKeyUp}
                onContextMenu={(e) => e.preventDefault()}
                className="absolute inset-0 rounded-lg outline-none focus:ring-2 focus:ring-[var(--gs-accent)] cursor-crosshair select-none touch-none"
              />
            </div>
          ) : (
            <canvas
              ref={canvasRef}
              data-testid="unity-live-canvas"
              tabIndex={0}
              width={activeFrameSize?.width ?? liveStatus?.width ?? 1280}
              height={activeFrameSize?.height ?? liveStatus?.height ?? 720}
              draggable={false}
              onDragStart={(e) => e.preventDefault()}
              onPointerDown={handleSurfacePointerDown}
              onPointerMove={handleSurfacePointerMove}
              onPointerUp={handleSurfacePointerUp}
              onPointerCancel={handleSurfacePointerCancel}
              onLostPointerCapture={handleSurfaceLostPointerCapture}
              onMouseMove={handleSurfaceMouseMove}
              onMouseDown={handleSurfaceMouseDown}
              onMouseUp={handleSurfaceMouseUp}
              onWheel={handleSurfaceWheel}
              onKeyDown={handleSurfaceKeyDown}
              onKeyUp={handleSurfaceKeyUp}
              onContextMenu={(e) => e.preventDefault()}
              className={`max-h-full max-w-full h-full w-full bg-black object-contain outline-none focus:ring-2 focus:ring-[var(--gs-accent)] cursor-crosshair select-none touch-none ${
                isFullscreen ? "rounded-none border-0" : "rounded-lg border border-[var(--gs-border)]"
              }`}
            />
          )}
          {framePixelBox && (
            <PreviewDeviceOverlay
              viewport={viewport}
              width={framePixelBox.width}
              height={framePixelBox.height}
              nativeLayerHandlesCutout={nativeSurfaceActive}
            />
          )}
          </div>
        ) : state === "building_player" ? (
          <div
            data-testid="unity-live-building-card"
            className="gs-wiki-paper max-w-xl w-full rounded-2xl p-5 space-y-4 text-left"
          >
            <div className="flex items-start gap-3">
              <span className="gs-empty-medallion h-10 w-10 shrink-0">
                <StudioIcon name="loader" size="md" spin />
              </span>
              <div className="min-w-0 space-y-1">
                <h3 className="text-[14px] font-semibold text-[var(--gs-text)]">
                  正在后台构建实时预览运行时…
                </h3>
                <p className="text-xs gs-text-muted leading-relaxed">
                  无需打开编辑器，构建完成后将自动启动隐藏运行时并接入画面。
                </p>
              </div>
            </div>
            <div className="gs-keep-dark gs-terminal rounded-xl border p-3 space-y-1.5 text-[11px] font-mono">
              <pre className="max-h-36 overflow-auto whitespace-pre-wrap text-[var(--gs-terminal-text)]">
                {(liveStatus?.buildLogTail ?? []).join("\n") || "正在执行静默增量构建…"}
              </pre>
            </div>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => void handleStopLive()}
                className="gs-btn-ghost inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium"
              >
                <StudioIcon name="stop" size="xs" />
                <span>取消</span>
              </button>
            </div>
          </div>
        ) : isAutoStarting ? (
          <div
            data-testid="unity-live-auto-starting"
            className="flex flex-col items-center justify-center gap-3 text-center px-6"
          >
            <StudioIcon name="loader" size="lg" spin tone="muted" />
            <div className="space-y-1">
              <p className="text-sm font-medium text-[var(--gs-text)]">
                {liveStatus?.reconnecting
                  ? "正在自动重连 Unity Play 模式…"
                  : liveMode === "editor_play"
                    ? "正在进入 Unity Play 模式…"
                    : state === "starting"
                      ? "正在连接后台运行时…"
                      : "正在启动实时预览…"}
              </p>
              <p className="text-xs gs-text-muted">
                {liveStatus?.reconnecting
                  ? "脚本编译或域重载完成后将自动恢复 Play 画面，无需手动操作。"
                  : liveMode === "editor_play"
                    ? "正在自动连接工程并进入 Play 模式，无需在 Unity 内手动点击。"
                    : standaloneReady
                      ? "已命中本地缓存运行时，即将秒级呈现实机画面。"
                      : wsConnected
                        ? "正在准备无窗口实时渲染通道…"
                        : "正在建立实时预览连接…"}
              </p>
            </div>
          </div>
        ) : userStopped && state === "idle" && !errorMsg ? (
          <div
            data-testid="unity-live-stopped-card"
            className="gs-wiki-paper max-w-md w-full rounded-2xl p-6 text-center flex flex-col items-center gap-3.5"
          >
            <span className="gs-empty-medallion h-11 w-11">
              <StudioIcon name="video" size="md" tone="muted" />
            </span>
            <div className="space-y-1">
              <h3 className="text-[14px] font-semibold text-[var(--gs-text)]">
                实时预览已停止
              </h3>
              <p className="text-xs gs-text-muted leading-relaxed">
                后台运行时进程已回收，点击下方按钮可随时恢复。
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                data-testid="unity-live-start-btn"
                disabled={busyAction !== null || !inspection?.isUnityProject}
                onClick={() => void handleStartLive(false)}
                className="gs-btn-primary inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold disabled:opacity-50"
              >
                <StudioIcon name="play" size="xs" />
                <span>恢复实时预览</span>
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
        ) : state === "error" || errorMsg ? (
          <div
            data-testid="unity-live-error-card"
            className="gs-wiki-paper max-w-md w-full rounded-2xl p-6 text-center flex flex-col items-center gap-3.5"
          >
            <span className="gs-empty-medallion h-11 w-11">
              <StudioIcon name="alert-triangle" size="md" tone="danger" />
            </span>
            <div className="space-y-1">
              <h3 className="text-[14px] font-semibold text-[var(--gs-text)]">
                实时预览暂未就绪
              </h3>
              <p className="text-xs gs-text-muted leading-relaxed break-words">
                {errorMsg || liveStatus?.error || "启动后台运行时时遇到异常，请重试。"}
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                data-testid="unity-live-start-btn"
                disabled={busyAction !== null || !inspection?.isUnityProject}
                onClick={() => void handleStartLive(false)}
                className="gs-btn-primary inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold disabled:opacity-50"
              >
                <StudioIcon name="refresh" size="xs" />
                <span>重试预览</span>
              </button>
              {liveMode === "packaged" && inspection?.standaloneBuildReady && (
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => void handleStartLive(true)}
                  className="gs-btn-ghost inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-medium disabled:opacity-50"
                >
                  <StudioIcon name="wrench" size="xs" />
                  <span>重新构建</span>
                </button>
              )}
            </div>
          </div>
        ) : (
          <div
            data-testid="unity-live-no-runtime-card"
            className="gs-wiki-paper max-w-md w-full rounded-2xl p-6 text-center flex flex-col items-center gap-3.5"
          >
            <span className="gs-empty-medallion h-11 w-11">
              <StudioIcon name="gamepad" size="md" tone="muted" />
            </span>
            <div className="space-y-1">
              <h3 className="text-[14px] font-semibold text-[var(--gs-text)]">
                未检测到可运行的 Unity 预览环境
              </h3>
              <p className="text-xs gs-text-muted leading-relaxed">
                当前项目尚未缓存独立运行时，且本机未检测到可用构建环境。请在插件设置中配置 Unity 路径或切换至 WebGL 沙箱。
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2">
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
      </div>

      {/* Unity Console 底部抽屉 */}
      {!isFullscreen && consoleOpen && (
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
                        ? "bg-[var(--gs-danger-soft)] text-[var(--gs-danger)]"
                        : entry.level === "warning"
                          ? "bg-[var(--gs-warning-soft)] text-[var(--gs-warning)]"
                          : "bg-[var(--gs-terminal-border)] text-[var(--gs-terminal-muted)]"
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

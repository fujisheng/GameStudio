import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CompositionEvent as ReactCompositionEvent,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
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
import type { GamePreviewViewport, PreviewToolbarSlots } from "../types";
import { PreviewStartScreen } from "./PreviewStartScreen";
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
  onOpenProjectSettings?: () => void;
  onSwitchToWebgl?: () => void;
  isFullscreen?: boolean;
  onToggleFullscreen?: () => void;
  toolbarSlots?: PreviewToolbarSlots;
  paneActive?: boolean;
  layoutKey?: string;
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

function extractModifiersMask(ev: {
  shiftKey?: boolean;
  ctrlKey?: boolean;
  altKey?: boolean;
  metaKey?: boolean;
}): number {
  let mask = 0;
  if (ev.shiftKey) mask |= 1;
  if (ev.ctrlKey) mask |= 2;
  if (ev.altKey) mask |= 4;
  if (ev.metaKey) mask |= 8;
  return mask;
}

function normalizePointerType(raw: string | undefined): "mouse" | "touch" | "pen" {
  if (raw === "touch") return "touch";
  if (raw === "pen") return "pen";
  return "mouse";
}

function shouldPreventGameplayKey(ev: ReactKeyboardEvent<HTMLElement>): boolean {
  if (ev.metaKey) return false;
  if (ev.key === "Escape") return false;
  return (
    ev.code === "Space" ||
    ev.code === "Tab" ||
    ev.code === "Backspace" ||
    ev.code === "Enter" ||
    ev.code === "Home" ||
    ev.code === "End" ||
    ev.code === "PageUp" ||
    ev.code === "PageDown" ||
    ev.code.startsWith("Arrow")
  );
}

/**
 * Unity 原生实时画面推流（Live）舞台组件：
 * - 显式点击「开始预览」后拉起/复用后台隐藏 Standalone Player 或附着 Editor Play；
 * - 若服务端已存在运行中的会话，则自动重连同步状态；
 * - 极简无冗余顶栏：核心模式/日志/更多控制统一通过 Portal 收口至 ProjectPreviewView 单行工具栏；
 * - 全方式输入对齐：鼠标左/右/中键、拖拽、双击、悬停、非被动滚轮、键盘+修饰键、文本/IME 与多指触控。
 */
export function UnityLiveStreamStage({
  project,
  inspection,
  viewport,
  liveMode = "editor_play",
  modeSwitcher,
  onLiveActiveChange,
  onOpenProjectSettings,
  onSwitchToWebgl,
  isFullscreen = false,
  onToggleFullscreen,
  toolbarSlots,
  paneActive = true,
  layoutKey,
}: UnityLiveStreamStageProps) {
  const [liveStatus, setLiveStatus] = useState<UnityLiveStatus | null>(null);
  const [preferredTransport, setPreferredTransport] =
    useState<UnityLiveTransport>("auto");
  const [effectiveTransport, setEffectiveTransport] =
    useState<UnityLiveTransport | null>(null);
  const [, setCaptureMode] = useState<UnityLiveCaptureMode>("off");
  const [nativeCaps, setNativeCaps] =
    useState<UnityNativeSurfaceCapabilities | null>(null);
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
  const [surfaceFocused, setSurfaceFocused] = useState(false);
  const [modeSwitchedAfterMount, setModeSwitchedAfterMount] = useState(false);
  const [activeSurfaceEl, setActiveSurfaceEl] = useState<HTMLElement | null>(null);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const nativeSlotRef = useRef<HTMLDivElement | null>(null);
  const inputOverlayRef = useRef<HTMLDivElement | null>(null);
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
  const activePointersRef = useRef<
    Map<
      number,
      {
        pointerType: "mouse" | "touch" | "pen";
        button: number;
        lastPos: { x: number; y: number };
      }
    >
  >(new Map());
  const pressedButtonsRef = useRef(0);
  const pressedKeysRef = useRef<Map<string, string>>(new Map());
  const composingRef = useRef(false);
  const surfaceFocusedRef = useRef(false);
  const lastClickRef = useRef<{
    ts: number;
    x: number;
    y: number;
    button: number;
    count: number;
  } | null>(null);
  const lastSentPosRef = useRef<{ x: number; y: number } | null>(null);
  const lastSentButtonsRef = useRef(0);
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

  const bindNativeSlotEl = useCallback((el: HTMLDivElement | null) => {
    nativeSlotRef.current = el;
    setActiveSurfaceEl((prev) => (prev === el ? prev : el));
  }, []);

  const bindInputOverlayEl = useCallback((el: HTMLDivElement | null) => {
    inputOverlayRef.current = el;
    setActiveSurfaceEl((prev) => (prev === el ? prev : el));
  }, []);

  const bindCanvasEl = useCallback((el: HTMLCanvasElement | null) => {
    canvasRef.current = el;
    setActiveSurfaceEl((prev) => (prev === el ? prev : el));
  }, []);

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

  const state = liveStatus?.state ?? "idle";
  const isStreamActive =
    state === "streaming" || state === "paused" || Boolean(liveStatus?.bridgeConnected);
  const expectedCarrier: UnityLiveCarrier =
    liveMode === "packaged" ? "standalone_player" : "editor_attach";
  const carrierMismatched =
    modeSwitchedAfterMount &&
    isStreamActive &&
    Boolean(liveStatus?.carrier) &&
    liveStatus?.carrier !== expectedCarrier;
  const effectiveStreamActive = isStreamActive && !carrierMismatched;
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
    paneActive &&
    effectiveStreamActive &&
    effectiveTransport === "native_surface" &&
    isLocalDesktop &&
    Boolean(nativeCaps?.supported);
  const useMseVideo =
    effectiveStreamActive &&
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
    layoutKey: `${isFullscreen ? "fullscreen" : "normal"}:${paneActive ? "active" : "hidden"}:${layoutKey ?? ""}`,
    onAttachError: (msg) => setErrorMsg(msg),
  });

  // Dispose inactive decoders whenever transport/target switches or stream stops
  useEffect(() => {
    if (!effectiveStreamActive || nativeSurfaceActive) {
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
    effectiveStreamActive,
    nativeSurfaceActive,
    useMseVideo,
  ]);

  useEffect(() => {
    return () => {
      disposeDecoders();
    };
  }, [disposeDecoders]);

  useEffect(() => {
    onLiveActiveChange?.(effectiveStreamActive);
  }, [effectiveStreamActive, onLiveActiveChange]);

  // Reset project-scoped UI state when switching projects
  useEffect(() => {
    userStoppedRef.current = false;
    setUserStopped(false);
    setModeSwitchedAfterMount(false);
    prevLiveModeRef.current = liveMode;
    lastRequestedResRef.current = null;
    setLiveStatus(null);
    setLastFrameSize(null);
    setConsoleEntries([]);
    setMoreMenuOpen(false);
    setErrorMsg(null);
    setNoticeMsg(null);
  }, [project.id]);

  // Switching preview mode only updates selection — never auto-starts a runtime
  useEffect(() => {
    if (prevLiveModeRef.current !== liveMode) {
      prevLiveModeRef.current = liveMode;
      setModeSwitchedAfterMount(true);
      setErrorMsg(null);
      setNoticeMsg(null);
    }
  }, [liveMode]);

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

  const releaseAllInputs = useCallback(
    (emitFocusLost = true) => {
      const hadActivity =
        pressedButtonsRef.current !== 0 ||
        activePointersRef.current.size > 0 ||
        pressedKeysRef.current.size > 0 ||
        surfaceFocusedRef.current;

      for (const [ptrId, info] of activePointersRef.current.entries()) {
        if (info.pointerType === "touch") {
          sendWsMessage({
            type: "input",
            event: {
              type: "pointer_cancel",
              x: info.lastPos.x,
              y: info.lastPos.y,
              button: info.button,
              pointerId: ptrId,
              pointerType: info.pointerType,
            },
          });
        }
      }
      activePointersRef.current.clear();

      const heldButtons = pressedButtonsRef.current;
      if (heldButtons !== 0) {
        const pos = lastSentPosRef.current ?? { x: 0.5, y: 0.5 };
        for (const btn of [0, 1, 2]) {
          if ((heldButtons & (1 << btn)) !== 0) {
            sendWsMessage({
              type: "input",
              event: {
                type: "pointer_up",
                x: pos.x,
                y: pos.y,
                button: btn,
                buttons: 0,
              },
            });
          }
        }
      }
      pressedButtonsRef.current = 0;
      lastSentButtonsRef.current = 0;
      activePointerIdRef.current = null;

      if (pressedKeysRef.current.size > 0) {
        for (const [code, key] of pressedKeysRef.current.entries()) {
          sendWsMessage({
            type: "input",
            event: { type: "key_up", code, key },
          });
        }
        pressedKeysRef.current.clear();
      }
      composingRef.current = false;

      if (emitFocusLost && hadActivity) {
        surfaceFocusedRef.current = false;
        setSurfaceFocused(false);
        sendWsMessage({
          type: "input",
          event: { type: "focus_change", focused: false },
        });
      }
    },
    [sendWsMessage],
  );

  // Release held virtual pointer buttons, touches, and keys if window loses focus or tab hides
  useEffect(() => {
    if (typeof window === "undefined") return;
    const handleWindowBlur = () => releaseAllInputs(true);
    const handleVisibilityChange = () => {
      if (document.hidden) {
        releaseAllInputs(true);
      }
    };
    window.addEventListener("blur", handleWindowBlur);
    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      window.removeEventListener("blur", handleWindowBlur);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [releaseAllInputs]);

  useEffect(() => {
    if (!paneActive || !effectiveStreamActive) {
      releaseAllInputs(true);
    }
  }, [effectiveStreamActive, paneActive, releaseAllInputs]);

  useEffect(() => {
    return () => {
      releaseAllInputs(true);
    };
  }, [releaseAllInputs]);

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
          reconnectTimer = window.setTimeout(connect, 2000);
        }
      };
      ws.onerror = () => {
        // ignore transient socket error; onclose handles reconnect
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
      setModeSwitchedAfterMount(false);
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

  // Synchronize selected device profile / resolution / safe area / responsive container resize to Unity in BOTH modes
  useEffect(() => {
    if (resizeTimerRef.current !== null) {
      window.clearTimeout(resizeTimerRef.current);
      resizeTimerRef.current = null;
    }
    if (!effectiveStreamActive) {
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
  }, [effectiveStreamActive, liveStatus, project.id, stageSize, viewport]);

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

  // Native non-passive wheel listener so scrolling inside preview never scrolls outer chat/page
  useEffect(() => {
    const el = activeSurfaceEl;
    if (!el || !effectiveStreamActive) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const { x, y } = computeNormalizedFrameCoords(
        el,
        e.clientX,
        e.clientY,
        activeFrameSizeRef.current,
      );
      const deltaMode: 0 | 1 | 2 =
        e.deltaMode === 1 ? 1 : e.deltaMode === 2 ? 2 : 0;
      sendWsMessage({
        type: "input",
        event: {
          type: "wheel",
          x,
          y,
          deltaX: e.deltaX,
          deltaY: e.deltaY,
          deltaMode,
          modifiers: extractModifiersMask(e),
        },
      });
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      el.removeEventListener("wheel", onWheel);
    };
  }, [activeSurfaceEl, effectiveStreamActive, sendWsMessage]);

  const emitPointerMove = (
    el: HTMLElement,
    clientX: number,
    clientY: number,
    rawButtons: number,
    pointerId: number | null,
    force = false,
    meta?: {
      pointerType?: "mouse" | "touch" | "pen";
      modifiers?: number;
      pressure?: number;
    },
  ) => {
    const isTouch = meta?.pointerType === "touch";
    const inferredButtons =
      isTouch
        ? rawButtons
        : rawButtons !== 0
          ? mapDomButtonsMaskToUnity(rawButtons)
          : pointerId !== null && activePointerIdRef.current === pointerId
            ? pressedButtonsRef.current
            : 0;
    const buttonsChanged = !isTouch && inferredButtons !== lastSentButtonsRef.current;
    const minIntervalMs = inferredButtons !== 0 || isTouch ? 16 : 33;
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
      !isTouch &&
      lastSentPosRef.current &&
      lastSentPosRef.current.x === x &&
      lastSentPosRef.current.y === y
    ) {
      return;
    }
    lastMoveSentAtRef.current = now;
    if (!isTouch) {
      lastSentPosRef.current = { x, y };
      lastSentButtonsRef.current = inferredButtons;
    }
    if (pointerId !== null && activePointersRef.current.has(pointerId)) {
      const existing = activePointersRef.current.get(pointerId)!;
      existing.lastPos = { x, y };
    }
    sendWsMessage({
      type: "input",
      event: {
        type: "pointer_move",
        x,
        y,
        buttons: inferredButtons,
        ...(pointerId !== null ? { pointerId } : {}),
        ...(meta?.pointerType ? { pointerType: meta.pointerType } : {}),
        ...(meta?.modifiers !== undefined ? { modifiers: meta.modifiers } : {}),
        ...(meta?.pressure !== undefined ? { pressure: meta.pressure } : {}),
      },
    });
  };

  const emitPointerDown = (
    el: HTMLElement,
    clientX: number,
    clientY: number,
    domButton: number,
    pointerId: number | null,
    meta?: {
      pointerType?: "mouse" | "touch" | "pen";
      modifiers?: number;
      pressure?: number;
    },
  ) => {
    el.focus();
    const pointerType = meta?.pointerType ?? "mouse";
    const isTouch = pointerType === "touch";
    const unityBtn = mapDomButtonToUnity(domButton);
    if (!isTouch) {
      const bit = 1 << unityBtn;
      pressedButtonsRef.current |= bit;
      lastSentButtonsRef.current = pressedButtonsRef.current;
      lastMoveSentAtRef.current = 0;
      if (pointerId !== null) {
        activePointerIdRef.current = pointerId;
      }
    }
    const { x, y } = computeNormalizedFrameCoords(
      el,
      clientX,
      clientY,
      activeFrameSizeRef.current,
    );
    const now = performance.now();
    const prevClick = lastClickRef.current;
    let clickCount = 1;
    if (
      prevClick &&
      prevClick.button === unityBtn &&
      now - prevClick.ts <= 350 &&
      Math.hypot(clientX - prevClick.x, clientY - prevClick.y) <= 12
    ) {
      clickCount = Math.min(4, prevClick.count + 1);
    }
    lastClickRef.current = { ts: now, x: clientX, y: clientY, button: unityBtn, count: clickCount };
    if (!isTouch) {
      lastSentPosRef.current = { x, y };
    }
    if (pointerId !== null) {
      activePointersRef.current.set(pointerId, {
        pointerType,
        button: unityBtn,
        lastPos: { x, y },
      });
    }
    sendWsMessage({
      type: "input",
      event: {
        type: "pointer_down",
        x,
        y,
        button: unityBtn,
        buttons: isTouch ? 1 : pressedButtonsRef.current,
        clickCount,
        ...(pointerId !== null ? { pointerId } : {}),
        pointerType,
        ...(meta?.modifiers !== undefined ? { modifiers: meta.modifiers } : {}),
        ...(meta?.pressure !== undefined ? { pressure: meta.pressure } : {}),
      },
    });
  };

  const emitPointerUp = (
    el: HTMLElement,
    clientX: number,
    clientY: number,
    domButton: number,
    pointerId: number | null,
    meta?: {
      pointerType?: "mouse" | "touch" | "pen";
      modifiers?: number;
      cancel?: boolean;
    },
  ) => {
    const pointerType = meta?.pointerType ?? "mouse";
    const isTouch = pointerType === "touch";
    const unityBtn = mapDomButtonToUnity(domButton);
    const bit = 1 << unityBtn;
    const wasHeld = !isTouch && (pressedButtonsRef.current & bit) !== 0;
    const { x, y } = computeNormalizedFrameCoords(
      el,
      clientX,
      clientY,
      activeFrameSizeRef.current,
    );
    // Flush the final drag coordinate before releasing the button so drags never end short.
    if (
      !meta?.cancel &&
      wasHeld &&
      (!lastSentPosRef.current ||
        lastSentPosRef.current.x !== x ||
        lastSentPosRef.current.y !== y)
    ) {
      emitPointerMove(el, clientX, clientY, pressedButtonsRef.current, pointerId, true, {
        pointerType,
        modifiers: meta?.modifiers,
      });
    }
    if (!isTouch) {
      pressedButtonsRef.current &= ~bit;
      lastSentButtonsRef.current = pressedButtonsRef.current;
      lastSentPosRef.current = { x, y };
      if (pressedButtonsRef.current === 0 && activePointerIdRef.current === pointerId) {
        activePointerIdRef.current = null;
      }
    }
    if (pointerId !== null) {
      activePointersRef.current.delete(pointerId);
    }
    sendWsMessage({
      type: "input",
      event: {
        type: meta?.cancel ? "pointer_cancel" : "pointer_up",
        x,
        y,
        button: unityBtn,
        ...(meta?.cancel ? {} : { buttons: isTouch ? 0 : pressedButtonsRef.current }),
        ...(pointerId !== null ? { pointerId } : {}),
        pointerType,
        ...(meta?.modifiers !== undefined ? { modifiers: meta.modifiers } : {}),
      },
    });
  };

  const handleSurfacePointerEnter = (e: ReactPointerEvent<HTMLElement>) => {
    const { x, y } = computeNormalizedFrameCoords(
      e.currentTarget,
      e.clientX,
      e.clientY,
      activeFrameSizeRef.current,
    );
    sendWsMessage({
      type: "input",
      event: {
        type: "pointer_enter",
        x,
        y,
        pointerId: e.pointerId,
        pointerType: normalizePointerType(e.pointerType),
        modifiers: extractModifiersMask(e),
      },
    });
  };

  const handleSurfacePointerLeave = (e: ReactPointerEvent<HTMLElement>) => {
    const { x, y } = computeNormalizedFrameCoords(
      e.currentTarget,
      e.clientX,
      e.clientY,
      activeFrameSizeRef.current,
    );
    sendWsMessage({
      type: "input",
      event: {
        type: "pointer_leave",
        x,
        y,
        pointerId: e.pointerId,
        pointerType: normalizePointerType(e.pointerType),
        modifiers: extractModifiersMask(e),
      },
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
    const ptrType = normalizePointerType(e.pointerType);
    const pressure = Number.isFinite(e.pressure) ? Math.min(1, Math.max(0, e.pressure)) : 1;
    emitPointerDown(e.currentTarget, e.clientX, e.clientY, e.button, e.pointerId, {
      pointerType: ptrType,
      modifiers: extractModifiersMask(e),
      pressure,
    });
  };

  const handleSurfacePointerMove = (e: ReactPointerEvent<HTMLElement>) => {
    pointerEventsSeenRef.current = true;
    const ptrType = normalizePointerType(e.pointerType);
    const pressure = Number.isFinite(e.pressure) ? Math.min(1, Math.max(0, e.pressure)) : undefined;
    emitPointerMove(e.currentTarget, e.clientX, e.clientY, e.buttons, e.pointerId, false, {
      pointerType: ptrType,
      modifiers: extractModifiersMask(e),
      pressure,
    });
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
    emitPointerUp(e.currentTarget, e.clientX, e.clientY, e.button, e.pointerId, {
      pointerType: normalizePointerType(e.pointerType),
      modifiers: extractModifiersMask(e),
    });
  };

  const handleSurfacePointerCancel = (e: ReactPointerEvent<HTMLElement>) => {
    pointerEventsSeenRef.current = true;
    const ptrType = normalizePointerType(e.pointerType);
    if (ptrType === "touch") {
      emitPointerUp(e.currentTarget, e.clientX, e.clientY, e.button, e.pointerId, {
        pointerType: ptrType,
        modifiers: extractModifiersMask(e),
        cancel: true,
      });
      return;
    }
    if (pressedButtonsRef.current === 0) return;
    const held = pressedButtonsRef.current;
    for (const btn of [0, 1, 2]) {
      if ((held & (1 << btn)) !== 0) {
        const domBtn = btn === 1 ? 2 : btn === 2 ? 1 : 0;
        emitPointerUp(e.currentTarget, e.clientX, e.clientY, domBtn, e.pointerId, {
          pointerType: ptrType,
          modifiers: extractModifiersMask(e),
          cancel: true,
        });
      }
    }
  };

  const handleSurfaceLostPointerCapture = (e: ReactPointerEvent<HTMLElement>) => {
    const ptrType = normalizePointerType(e.pointerType);
    if (ptrType === "touch" && activePointersRef.current.has(e.pointerId)) {
      handleSurfacePointerCancel(e);
      return;
    }
    if (activePointerIdRef.current !== e.pointerId || pressedButtonsRef.current === 0) {
      return;
    }
    handleSurfacePointerCancel(e);
  };

  const handleSurfaceMouseMove = (e: ReactMouseEvent<HTMLElement>) => {
    if (pointerEventsSeenRef.current) return;
    emitPointerMove(e.currentTarget, e.clientX, e.clientY, e.buttons, null, false, {
      pointerType: "mouse",
      modifiers: extractModifiersMask(e),
    });
  };

  const handleSurfaceMouseDown = (e: ReactMouseEvent<HTMLElement>) => {
    if (pointerEventsSeenRef.current) return;
    e.preventDefault();
    emitPointerDown(e.currentTarget, e.clientX, e.clientY, e.button, null, {
      pointerType: "mouse",
      modifiers: extractModifiersMask(e),
    });
  };

  const handleSurfaceMouseUp = (e: ReactMouseEvent<HTMLElement>) => {
    if (pointerEventsSeenRef.current) return;
    emitPointerUp(e.currentTarget, e.clientX, e.clientY, e.button, null, {
      pointerType: "mouse",
      modifiers: extractModifiersMask(e),
    });
  };

  const handleSurfaceFocus = () => {
    surfaceFocusedRef.current = true;
    setSurfaceFocused(true);
    sendWsMessage({
      type: "input",
      event: { type: "focus_change", focused: true },
    });
  };

  const handleSurfaceBlur = () => {
    releaseAllInputs(true);
  };

  const handleSurfaceCompositionStart = () => {
    composingRef.current = true;
  };

  const handleSurfaceCompositionEnd = (e: ReactCompositionEvent<HTMLElement>) => {
    composingRef.current = false;
    if (e.data) {
      sendWsMessage({
        type: "input",
        event: { type: "text_input", text: e.data.slice(0, 200) },
      });
    }
  };

  const handleSurfaceKeyDown = (e: ReactKeyboardEvent<HTMLElement>) => {
    if (composingRef.current || e.nativeEvent.isComposing) {
      return;
    }
    if (shouldPreventGameplayKey(e)) {
      e.preventDefault();
    }
    const code = e.code || e.key;
    const key = e.key.slice(0, 32);
    const modifiers = extractModifiersMask(e);
    pressedKeysRef.current.set(code, key);
    sendWsMessage({
      type: "input",
      event: {
        type: "key_down",
        code,
        key,
        repeat: e.repeat,
        modifiers,
        ctrlKey: e.ctrlKey,
        shiftKey: e.shiftKey,
        altKey: e.altKey,
        metaKey: e.metaKey,
      },
    });
    if (
      !composingRef.current &&
      !e.ctrlKey &&
      !e.metaKey &&
      !e.altKey &&
      e.key.length === 1
    ) {
      sendWsMessage({
        type: "input",
        event: {
          type: "text_input",
          text: e.key,
          modifiers,
        },
      });
    }
  };

  const handleSurfaceKeyUp = (e: ReactKeyboardEvent<HTMLElement>) => {
    const code = e.code || e.key;
    const key = e.key.slice(0, 32);
    const modifiers = extractModifiersMask(e);
    pressedKeysRef.current.delete(code);
    sendWsMessage({
      type: "input",
      event: {
        type: "key_up",
        code,
        key,
        modifiers,
        ctrlKey: e.ctrlKey,
        shiftKey: e.shiftKey,
        altKey: e.altKey,
        metaKey: e.metaKey,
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

  const isConnecting =
    !effectiveStreamActive &&
    !carrierMismatched &&
    (busyAction === "start" || state === "preparing" || state === "starting");

  const reserveNativeTopBar = Boolean(
    isFullscreen &&
      nativeSurfaceActive &&
      (frameAspect === null || frameAspect >= 1),
  );

  const hasToolbarPortals = Boolean(toolbarSlots?.quickEl || toolbarSlots?.overflowEl);
  const compactToolbar = Boolean(toolbarSlots?.compact);

  const quickControls = (
    <>
      {effectiveStreamActive &&
        liveStatus?.standaloneBuildStale &&
        liveStatus?.carrier !== "editor_attach" && (
          <button
            type="button"
            data-testid="unity-live-stale-rebuild-btn"
            disabled={busyAction !== null}
            title={
              liveStatus.standaloneBuildStaleReason ??
              "工程已更新，点击重新构建"
            }
            onClick={() => void handleStartLive(true)}
            className="inline-flex h-7 items-center gap-1 rounded-md border border-[var(--gs-warning-border)] bg-[var(--gs-warning-soft)] px-1.5 sm:px-2 text-[11px] font-medium text-[var(--gs-warning)] hover:opacity-90 transition disabled:opacity-50 whitespace-nowrap"
          >
            <StudioIcon
              name={busyAction === "rebuild" ? "loader" : "wrench"}
              size="xs"
              spin={busyAction === "rebuild"}
            />
            <span>{compactToolbar ? "重建" : "工程已更新 · 重新构建"}</span>
          </button>
        )}
      <button
        type="button"
        data-testid="unity-live-console-toggle"
        aria-label="切换控制台日志"
        aria-pressed={consoleOpen}
        title="日志"
        onClick={() => setConsoleOpen((prev) => !prev)}
        className={`gs-icon-btn inline-flex h-7 items-center gap-1 rounded-md border border-transparent px-1.5 sm:px-2 text-[11px] font-medium transition ${
          consoleOpen
            ? "bg-[var(--gs-accent-soft)] text-[var(--gs-text)]"
            : "text-[var(--gs-text-secondary)] hover:bg-[var(--gs-surface-hover)] hover:text-[var(--gs-text)]"
        }`}
      >
        <StudioIcon name="terminal" size="xs" />
        {!compactToolbar && <span>日志</span>}
        {consoleEntries.length > 0 && (
          <span
            className={`rounded px-1 text-[11px] leading-tight tabular-nums ${
              errorCount > 0
                ? "bg-[var(--gs-danger)] text-[var(--gs-terminal-text)]"
                : "bg-[var(--gs-surface-subtle)] text-[var(--gs-text-muted)]"
            }`}
          >
            {consoleEntries.length}
          </span>
        )}
      </button>
    </>
  );

  const overflowControls = (
    <div className="space-y-1.5">
      {effectiveStreamActive && (
        <>
          <div className="grid grid-cols-2 gap-1">
            {liveStatus?.carrier === "editor_attach" && !liveStatus?.isPlaying ? (
              <button
                type="button"
                role="menuitem"
                data-testid="unity-live-play-btn"
                onClick={() => void handleControl({ action: "play" })}
                className="flex items-center gap-1.5 rounded-md border-0 bg-[var(--muted-fill,var(--gs-surface-subtle))]/70 px-2 py-1.5 text-[11px] font-medium text-[var(--foreground,var(--gs-text))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))] transition"
              >
                <StudioIcon name="play" size="xs" />
                <span>进入 Play</span>
              </button>
            ) : liveStatus?.isPaused ? (
              <button
                type="button"
                role="menuitem"
                data-testid="unity-live-play-btn"
                onClick={() => void handleControl({ action: "play" })}
                className="flex items-center gap-1.5 rounded-md border-0 bg-[var(--muted-fill,var(--gs-surface-subtle))]/70 px-2 py-1.5 text-[11px] font-medium text-[var(--foreground,var(--gs-text))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))] transition"
              >
                <StudioIcon name="play" size="xs" />
                <span>继续</span>
              </button>
            ) : (
              <button
                type="button"
                role="menuitem"
                data-testid="unity-live-pause-btn"
                onClick={() => void handleControl({ action: "pause" })}
                className="flex items-center gap-1.5 rounded-md border-0 bg-[var(--muted-fill,var(--gs-surface-subtle))]/70 px-2 py-1.5 text-[11px] font-medium text-[var(--foreground,var(--gs-text))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))] transition"
              >
                <StudioIcon name="pause" size="xs" />
                <span>暂停</span>
              </button>
            )}

            <button
              type="button"
              role="menuitem"
              data-testid="unity-live-step-btn"
              onClick={() => void handleControl({ action: "step" })}
              className="flex items-center gap-1.5 rounded-md border-0 bg-[var(--muted-fill,var(--gs-surface-subtle))]/70 px-2 py-1.5 text-[11px] font-medium text-[var(--foreground,var(--gs-text))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))] transition"
            >
              <StudioIcon name="activity" size="xs" />
              <span>单步</span>
            </button>

            <button
              type="button"
              role="menuitem"
              data-testid="unity-live-reload-btn"
              onClick={() => void handleControl({ action: "reload_scene" })}
              className="flex items-center gap-1.5 rounded-md border-0 bg-[var(--muted-fill,var(--gs-surface-subtle))]/70 px-2 py-1.5 text-[11px] font-medium text-[var(--foreground,var(--gs-text))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))] transition"
            >
              <StudioIcon name="refresh" size="xs" />
              <span>重载场景</span>
            </button>

            <button
              type="button"
              role="menuitem"
              data-testid="unity-live-screenshot-btn"
              disabled={busyAction !== null}
              onClick={() => {
                void handleCaptureScreenshot();
                toolbarSlots?.closeOverflowMenu();
              }}
              className="flex items-center gap-1.5 rounded-md border-0 bg-[var(--muted-fill,var(--gs-surface-subtle))]/70 px-2 py-1.5 text-[11px] font-medium text-[var(--foreground,var(--gs-text))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))] transition disabled:opacity-50"
            >
              <StudioIcon name="image" size="xs" />
              <span>截帧</span>
            </button>
          </div>

          {sceneOptions.length > 0 && (
            <div className="px-0.5">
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
                    toolbarSlots?.closeOverflowMenu();
                  }
                }}
              />
            </div>
          )}
        </>
      )}

      <div className="space-y-1 px-0.5">
        <div className="flex items-center justify-between gap-2 text-[11px] gs-text-muted px-1">
          <span>传输通道</span>
          <span
            data-testid="unity-live-transport-badge"
            className="font-mono text-[var(--gs-text-secondary)]"
          >
            {resolveTransportLabel(displayedTransport)}
          </span>
        </div>
        <StudioSelect
          testId="unity-live-transport-select"
          ariaLabel="选择 Unity 传输模式"
          size="sm"
          value={preferredTransport}
          options={TRANSPORT_OPTIONS}
          onChange={handleTransportChange}
        />
      </div>

      {liveMode === "packaged" && (
        <button
          type="button"
          role="menuitem"
          data-testid="unity-live-rebuild-btn"
          disabled={
            busyAction !== null ||
            state === "building_player" ||
            !inspection?.isUnityProject
          }
          onClick={() => {
            void handleStartLive(true);
            toolbarSlots?.closeOverflowMenu();
          }}
          className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[12px] text-[var(--gs-text)] hover:bg-[var(--gs-surface-hover)] disabled:opacity-45 transition"
        >
          <StudioIcon name="wrench" size="xs" tone="muted" />
          <span className="truncate">重新构建打包运行时</span>
        </button>
      )}

      {state !== "idle" && (
        <button
          type="button"
          role="menuitem"
          data-testid="unity-live-stop-btn"
          disabled={busyAction !== null}
          onClick={() => {
            void handleStopLive();
            toolbarSlots?.closeOverflowMenu();
          }}
          className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[12px] gs-status-text-danger hover:bg-[var(--gs-danger-soft)] disabled:opacity-45 transition"
        >
          <StudioIcon name="stop" size="xs" />
          <span className="truncate">停止预览</span>
        </button>
      )}
    </div>
  );

  const modeLabel = liveMode === "packaged" ? "真机包预览" : "Unity 预览";
  const currentError = errorMsg || (state === "error" ? liveStatus?.error : null) || null;
  const startStateTestId =
    userStopped && state === "idle" && !currentError
      ? "unity-live-stopped-card"
      : state === "error" || currentError
        ? "unity-live-error-card"
        : !inspection?.isUnityProject
          ? "unity-live-no-runtime-card"
          : undefined;

  return (
    <>
      {toolbarSlots?.quickEl ? createPortal(quickControls, toolbarSlots.quickEl) : null}
      {toolbarSlots?.overflowEl ? createPortal(overflowControls, toolbarSlots.overflowEl) : null}
      <div
        data-testid="unity-live-stage"
        data-fullscreen={isFullscreen ? "true" : "false"}
        data-surface-focused={surfaceFocused ? "true" : "false"}
        className={
          isFullscreen
            ? "gs-preview-bezel flex flex-col overflow-hidden rounded-none border-0 w-full h-full"
            : "gs-preview-bezel flex flex-col overflow-hidden rounded-xl w-full h-full min-h-0"
        }
      >
        {/* 仅在脱离 ProjectPreviewView 单独渲染时保留极简内联控制条 */}
        {!isFullscreen && !hasToolbarPortals && (
          <div className="flex shrink-0 items-center justify-between gap-1.5 border-b border-[var(--gs-terminal-border)] px-2 h-9 text-[11px]">
            <div className="flex items-center gap-1 min-w-0">{modeSwitcher}</div>
            <div className="flex items-center gap-1 shrink-0">
              {quickControls}
              {onToggleFullscreen && (
                <button
                  type="button"
                  data-testid="unity-live-fullscreen-btn"
                  aria-label={isFullscreen ? "退出全屏" : "全屏预览"}
                  onClick={onToggleFullscreen}
                  className="gs-icon-btn inline-flex h-7 w-7 items-center justify-center rounded-md border border-transparent text-[var(--gs-terminal-text)] hover:bg-[var(--gs-terminal-border)] transition"
                >
                  <StudioIcon name="maximize" size="xs" />
                </button>
              )}
              <div ref={moreMenuRef} className="relative">
                <button
                  type="button"
                  data-testid="unity-live-more-menu-btn"
                  aria-label="更多"
                  onClick={() => setMoreMenuOpen((prev) => !prev)}
                  className="gs-icon-btn inline-flex h-7 w-7 items-center justify-center rounded-md border border-transparent text-[var(--gs-terminal-text)] hover:bg-[var(--gs-terminal-border)] transition"
                >
                  <StudioIcon name="more-horizontal" size="xs" />
                </button>
                {moreMenuOpen && (
                  <div
                    data-gs-overlay="true"
                    role="menu"
                    className="gs-select-popover absolute right-0 top-full z-40 mt-1 w-60 p-1.5 text-xs"
                  >
                    {overflowControls}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {!isFullscreen && effectiveStreamActive && errorMsg && (
          <div className="gs-callout gs-callout-danger px-2.5 py-1 text-[11px] flex items-center justify-between gap-2 shrink-0">
            <span className="truncate">{errorMsg}</span>
            <button
              type="button"
              onClick={() => setErrorMsg(null)}
              className="text-[11px] underline shrink-0"
            >
              关闭
            </button>
          </div>
        )}

        {!isFullscreen && noticeMsg && (
          <div className="gs-surface-subtle border-b px-2.5 py-1 text-[11px] text-[var(--gs-text)] flex items-center justify-between gap-2 shrink-0">
            <span className="truncate">{noticeMsg}</span>
            <button
              type="button"
              onClick={() => setNoticeMsg(null)}
              className="text-[11px] gs-text-muted underline shrink-0"
            >
              关闭
            </button>
          </div>
        )}

        {/* 主舞台：0 多余内边距，最大化游戏画面占比 */}
        <div
          className={`relative flex-1 min-h-0 w-full flex flex-col ${
            isFullscreen ? (reserveNativeTopBar ? "pt-12 px-0 pb-0" : "p-0") : "p-0"
          } ${
            nativeSurfaceActive ? "bg-transparent" : "bg-[var(--gs-terminal-bg)]"
          }`}
        >
          <div
            ref={stageBodyRef}
            className="relative flex-1 min-h-0 w-full flex items-center justify-center overflow-hidden"
          >
            {effectiveStreamActive ? (
              <div
                data-testid="unity-live-frame-box"
                style={frameBoxStyle}
                className={`relative flex items-center justify-center overflow-hidden ${
                  isFullscreen ? "rounded-none" : "rounded-lg"
                }`}
              >
                {nativeSurfaceActive ? (
                  <div
                    ref={bindNativeSlotEl}
                    data-testid="unity-native-surface-slot"
                    data-overlay-blocked={nativeOverlayBlocked ? "true" : "false"}
                    data-surface-focused={surfaceFocused ? "true" : "false"}
                    tabIndex={0}
                    draggable={false}
                    onDragStart={(e) => e.preventDefault()}
                    onFocus={handleSurfaceFocus}
                    onBlur={handleSurfaceBlur}
                    onPointerEnter={handleSurfacePointerEnter}
                    onPointerLeave={handleSurfacePointerLeave}
                    onPointerDown={handleSurfacePointerDown}
                    onPointerMove={handleSurfacePointerMove}
                    onPointerUp={handleSurfacePointerUp}
                    onPointerCancel={handleSurfacePointerCancel}
                    onLostPointerCapture={handleSurfaceLostPointerCapture}
                    onMouseMove={handleSurfaceMouseMove}
                    onMouseDown={handleSurfaceMouseDown}
                    onMouseUp={handleSurfaceMouseUp}
                    onKeyDown={handleSurfaceKeyDown}
                    onKeyUp={handleSurfaceKeyUp}
                    onCompositionStart={handleSurfaceCompositionStart}
                    onCompositionEnd={handleSurfaceCompositionEnd}
                    onContextMenu={(e) => e.preventDefault()}
                    className="h-full w-full min-h-[120px] rounded-lg border border-transparent bg-transparent outline-none focus:ring-1 focus:ring-[var(--gs-accent)] cursor-crosshair select-none touch-none"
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
                      ref={bindInputOverlayEl}
                      data-testid="unity-live-input-overlay"
                      data-surface-focused={surfaceFocused ? "true" : "false"}
                      tabIndex={0}
                      draggable={false}
                      onDragStart={(e) => e.preventDefault()}
                      onFocus={handleSurfaceFocus}
                      onBlur={handleSurfaceBlur}
                      onPointerEnter={handleSurfacePointerEnter}
                      onPointerLeave={handleSurfacePointerLeave}
                      onPointerDown={handleSurfacePointerDown}
                      onPointerMove={handleSurfacePointerMove}
                      onPointerUp={handleSurfacePointerUp}
                      onPointerCancel={handleSurfacePointerCancel}
                      onLostPointerCapture={handleSurfaceLostPointerCapture}
                      onMouseMove={handleSurfaceMouseMove}
                      onMouseDown={handleSurfaceMouseDown}
                      onMouseUp={handleSurfaceMouseUp}
                      onKeyDown={handleSurfaceKeyDown}
                      onKeyUp={handleSurfaceKeyUp}
                      onCompositionStart={handleSurfaceCompositionStart}
                      onCompositionEnd={handleSurfaceCompositionEnd}
                      onContextMenu={(e) => e.preventDefault()}
                      className="absolute inset-0 rounded-lg outline-none focus:ring-1 focus:ring-[var(--gs-accent)] cursor-crosshair select-none touch-none"
                    />
                  </div>
                ) : (
                  <canvas
                    ref={bindCanvasEl}
                    data-testid="unity-live-canvas"
                    data-surface-focused={surfaceFocused ? "true" : "false"}
                    tabIndex={0}
                    width={activeFrameSize?.width ?? liveStatus?.width ?? 1280}
                    height={activeFrameSize?.height ?? liveStatus?.height ?? 720}
                    draggable={false}
                    onDragStart={(e) => e.preventDefault()}
                    onFocus={handleSurfaceFocus}
                    onBlur={handleSurfaceBlur}
                    onPointerEnter={handleSurfacePointerEnter}
                    onPointerLeave={handleSurfacePointerLeave}
                    onPointerDown={handleSurfacePointerDown}
                    onPointerMove={handleSurfacePointerMove}
                    onPointerUp={handleSurfacePointerUp}
                    onPointerCancel={handleSurfacePointerCancel}
                    onLostPointerCapture={handleSurfaceLostPointerCapture}
                    onMouseMove={handleSurfaceMouseMove}
                    onMouseDown={handleSurfaceMouseDown}
                    onMouseUp={handleSurfaceMouseUp}
                    onKeyDown={handleSurfaceKeyDown}
                    onKeyUp={handleSurfaceKeyUp}
                    onCompositionStart={handleSurfaceCompositionStart}
                    onCompositionEnd={handleSurfaceCompositionEnd}
                    onContextMenu={(e) => e.preventDefault()}
                    className={`max-h-full max-w-full h-full w-full bg-black object-contain outline-none focus:ring-1 focus:ring-[var(--gs-accent)] cursor-crosshair select-none touch-none ${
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
                className="gs-v2-preview-card gs-ring-hairline gs-squircle max-w-md w-full rounded-2xl p-5 space-y-3 text-left m-3"
              >
                <div className="flex items-center gap-2.5">
                  <StudioIcon name="loader" size="md" spin />
                  <span className="text-[13px] font-semibold text-[var(--foreground,var(--gs-text-strong))]">
                    正在后台构建真机包…
                  </span>
                </div>
                <div className="gs-keep-dark gs-terminal rounded-xl border p-2.5 text-[11px] font-mono">
                  <pre className="max-h-32 overflow-auto gs-scroll-chain-both whitespace-pre-wrap text-[var(--gs-terminal-text)]">
                    {(liveStatus?.buildLogTail ?? []).join("\n") || "构建中…"}
                  </pre>
                </div>
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => void handleStopLive()}
                    className="gs-v2-btn-ghost h-7 px-2.5 text-xs font-medium"
                  >
                    <StudioIcon name="stop" size="xs" />
                    <span>取消</span>
                  </button>
                </div>
              </div>
            ) : isConnecting ? (
              <div
                data-testid="unity-live-connecting"
                className="flex flex-col items-center justify-center gap-2.5 text-center px-4"
              >
                <StudioIcon name="loader" size="md" spin tone="muted" />
                <p className="text-xs font-medium text-[var(--gs-terminal-text)]">
                  {liveStatus?.reconnecting
                    ? "正在重连 Unity 预览…"
                    : liveMode === "packaged"
                      ? "正在启动真机包…"
                      : "正在启动 Unity 预览…"}
                </p>
              </div>
            ) : (
              <div data-testid={startStateTestId} className="h-full w-full">
                <PreviewStartScreen
                  modeLabel={modeLabel}
                  metaLabel={
                    liveStatus?.sceneName
                      ? liveStatus.sceneName
                      : inspection?.scenes?.[0]
                        ? extractSceneShortName(inspection.scenes[0])
                        : null
                  }
                  errorMsg={
                    !inspection?.isUnityProject && !currentError
                      ? "未检测到 Unity 工程"
                      : currentError
                  }
                  startButtonTestId="unity-live-start-btn"
                  disabled={busyAction !== null || !inspection?.isUnityProject}
                  busy={busyAction === "start"}
                  onStart={() => void handleStartLive(false)}
                  onOpenProjectSettings={onOpenProjectSettings}
                  onSwitchToWebgl={onSwitchToWebgl}
                  secondaryAction={
                    liveMode === "packaged" &&
                    currentError &&
                    inspection?.standaloneBuildReady ? (
                      <button
                        type="button"
                        disabled={busyAction !== null}
                        onClick={() => void handleStartLive(true)}
                        className="gs-v2-btn-ghost h-8 px-3 text-xs font-medium"
                      >
                        <StudioIcon name="wrench" size="xs" />
                        <span>重新构建</span>
                      </button>
                    ) : undefined
                  }
                />
              </div>
            )}
          </div>
        </div>

        {/* 可折叠日志抽屉（默认收起，不常驻占用顶部空间） */}
        {!isFullscreen && consoleOpen && (
          <div
            data-testid="unity-live-console-drawer"
            className="gs-keep-dark gs-terminal shrink-0 border-t border-[var(--gs-terminal-border)] h-36 flex flex-col text-[11px] font-mono"
          >
            <div className="flex items-center justify-between gap-2 px-2.5 py-1 border-b border-[var(--gs-terminal-border)] text-[var(--gs-terminal-muted)]">
              <div className="flex items-center gap-2 min-w-0 truncate">
                <span>日志 ({consoleEntries.length})</span>
                {liveStatus && effectiveStreamActive && (
                  <span
                    data-testid="unity-live-resolution-meta"
                    title={renderScaleHint ?? undefined}
                    className="text-[11px] tabular-nums"
                  >
                    {liveStatus.fps} FPS · {lastFrameSize?.width ?? liveStatus.width}×{lastFrameSize?.height ?? liveStatus.height}
                  </span>
                )}
                {effectiveStreamActive &&
                  liveStatus?.carrier === "editor_attach" &&
                  !liveStatus?.isPlaying && (
                    <span
                      data-testid="unity-live-edit-mode-badge"
                      className="gs-badge gs-badge-neutral px-1.5 py-0 text-[11px]"
                    >
                      Edit
                    </span>
                  )}
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setConsoleEntries([])}
                  className="text-[11px] hover:text-[var(--gs-terminal-text)]"
                >
                  清空
                </button>
                <button
                  type="button"
                  aria-label="关闭日志"
                  onClick={() => setConsoleOpen(false)}
                  className="text-[var(--gs-terminal-muted)] hover:text-[var(--gs-terminal-text)]"
                >
                  <StudioIcon name="close" size="xs" />
                </button>
              </div>
            </div>
            <div className="flex-1 overflow-auto p-2 space-y-1">
              {consoleEntries.length === 0 ? (
                <div className="text-[var(--gs-terminal-muted)] px-1">
                  暂无日志
                </div>
              ) : (
                consoleEntries.map((entry) => (
                  <div
                    key={entry.id}
                    className="flex items-start gap-2 rounded px-1.5 py-0.5 hover:bg-white/5"
                  >
                    <span
                      className={`uppercase text-[11px] px-1 rounded shrink-0 ${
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
    </>
  );
}

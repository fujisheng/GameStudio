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
import { StudioSelect } from "../../../components/ui/StudioSelect";
import { api, resolveUnityLiveWsUrl } from "../../api";
import {
  getUnityNativeSurfaceCapabilities,
  isConnectedToLocalDesktopServer,
  type UnityNativeSurfaceCapabilities,
} from "../../runtime";
import {
  detectBrowserH264DecodeCapabilities,
  parseGsufBinaryFrame,
  UnityBinaryJpegDecoder,
  UnityMseH264Decoder,
  UnityWebCodecsDecoder,
} from "./unity-live-decoder";
import { useUnityNativeSurface } from "./useUnityNativeSurface";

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

function computeNormalizedCoords(
  el: HTMLElement,
  clientX: number,
  clientY: number,
): { x: number; y: number } {
  const rect = el.getBoundingClientRect();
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
 * - 双通道：本地桌面零拷贝原生层（IOSurface / DXGI） + 硬件 H.264（WebCodecs / LAN MSE） + 二进制 JPEG 兜底；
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
  const [consoleEntries, setConsoleEntries] = useState<UnityLiveConsoleEntry[]>(
    [],
  );
  const [lastFrameSize, setLastFrameSize] = useState<{
    width: number;
    height: number;
  } | null>(null);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const nativeSlotRef = useRef<HTMLDivElement | null>(null);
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

  const editorRunning = Boolean(
    liveStatus?.editorRunning ?? inspection?.editorRunning,
  );
  const hasDiscoveredEditor = (inspection?.discoveredEditors?.length ?? 0) > 0;
  const standaloneReady = Boolean(liveStatus?.standalonePlayerReady);
  const state = liveStatus?.state ?? "idle";
  const isStreamActive =
    state === "streaming" || state === "paused" || Boolean(liveStatus?.bridgeConnected);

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

  const { overlayBlocked: nativeOverlayBlocked } = useUnityNativeSurface({
    slotRef: nativeSlotRef,
    active: nativeSurfaceActive,
    surface: liveStatus?.nativeSurface ?? null,
    capabilities: nativeCaps,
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

  // Auto-select editor_attach when Editor is detected running or session is already starting as editor_attach
  useEffect(() => {
    if (carrierTouched) return;
    if (liveStatus?.state === "starting" && liveStatus.carrier) {
      setCarrier(liveStatus.carrier);
      return;
    }
    if (editorRunning) {
      setCarrier("editor_attach");
    }
  }, [carrierTouched, editorRunning, liveStatus?.carrier, liveStatus?.state]);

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

  const handleStartLive = async (rebuildPlayer = false, launchEditor = false) => {
    setBusyAction(rebuildPlayer ? "rebuild" : "start");
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      const next = await api.startUnityLive(project.id, {
        carrier,
        fps: 24,
        quality: 75,
        rebuildPlayer,
        ...(carrier === "editor_attach" && launchEditor ? { launchEditor: true } : {}),
        transport: preferredTransport,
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
    const { x, y } = computeNormalizedCoords(el, clientX, clientY);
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
    const { x, y } = computeNormalizedCoords(el, clientX, clientY);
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
    const { x, y } = computeNormalizedCoords(el, clientX, clientY);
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
          <span
            data-testid="unity-live-transport-badge"
            className="gs-badge gs-badge-neutral px-2 py-0.5 text-[10px] inline-flex items-center gap-1"
          >
            {resolveTransportLabel(displayedTransport)}
          </span>
          {liveStatus && isStreamActive && (
            <span className="font-mono text-[var(--gs-terminal-muted)] tabular-nums">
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

      {/* 主舞台：推流中按传输协议渲染透明原生槽位 / MSE Video / Canvas，否则展示双载体启动卡片 */}
      <div
        className={`relative flex-1 min-h-0 w-full flex items-center justify-center overflow-auto p-4 ${
          nativeSurfaceActive ? "bg-transparent" : "bg-[var(--gs-canvas)]"
        }`}
      >
        {isStreamActive ? (
          nativeSurfaceActive ? (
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
              className="h-full w-full min-h-[240px] rounded-lg border border-transparent bg-transparent outline-none focus:ring-2 focus:ring-[var(--gs-accent)] cursor-crosshair select-none touch-none"
            />
          ) : useMseVideo ? (
            <div className="relative flex max-h-full max-w-full items-center justify-center">
              <video
                ref={videoRef}
                data-testid="unity-live-mse-video"
                autoPlay
                muted
                playsInline
                className="max-h-full max-w-full rounded-lg border border-[var(--gs-border)] bg-black object-contain"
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
              width={liveStatus?.width ?? 1280}
              height={liveStatus?.height ?? 720}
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
              className="max-h-full max-w-full rounded-lg border border-[var(--gs-border)] bg-black object-contain outline-none focus:ring-2 focus:ring-[var(--gs-accent)] cursor-crosshair select-none touch-none"
            />
          )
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
                    {editorRunning
                      ? "检测到 Editor 运行中"
                      : hasDiscoveredEditor
                        ? "Editor 未运行（可一键拉起）"
                        : "未检测到 Unity Editor"}
                  </span>
                </div>
                <p className="mt-1 text-[11px] gs-text-muted leading-relaxed">
                  自动安装零 Git 污染 Edit/Play 双态 C# 桥接，直连 Unity Editor 实时画面并支持一键切入 Play。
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

            {carrier === "editor_attach" && !editorRunning && !hasDiscoveredEditor && (
              <div
                data-testid="unity-live-editor-missing-notice"
                className="gs-callout gs-callout-danger rounded-xl px-3.5 py-2 text-xs leading-relaxed"
              >
                未检测到运行中或已安装的 Unity Editor；当前模式通过工程内 C# 桥接推流 Unity 视口（macOS 不支持直接嵌入跨进程 Editor 窗口）。请在插件设置中指定 Unity Editor 路径，或改用「后台 Standalone Player」。
              </div>
            )}

            {state === "starting" && (liveStatus?.carrier === "editor_attach" || carrier === "editor_attach") && (
              <div className="gs-surface-subtle rounded-xl border p-3 flex items-center gap-2.5 text-xs text-[var(--gs-text)]">
                <StudioIcon name="loader" size="sm" spin />
                <span>
                  {editorRunning
                    ? "桥接脚本已零污染就绪（已加入 .git/info/exclude）；Unity Editor 完成脚本刷新后将在 Edit 与 Play 模式自动接入实时画面。"
                    : "已写入 live-attach.json 并等待 Unity Editor 连接；若尚未启动，可点击「启动 Unity Editor 并接入」或手动打开工程。"}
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
                  !inspection?.isUnityProject ||
                  (carrier === "editor_attach" && !editorRunning && !hasDiscoveredEditor)
                }
                onClick={() =>
                  void handleStartLive(
                    false,
                    carrier === "editor_attach" && !editorRunning && hasDiscoveredEditor,
                  )
                }
                className="gs-btn-primary inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold disabled:opacity-50"
              >
                {busyAction === "start" ? (
                  <StudioIcon name="loader" size="xs" spin />
                ) : (
                  <StudioIcon name="play" size="xs" />
                )}
                <span>
                  {carrier === "editor_attach"
                    ? editorRunning
                      ? "准备并接入运行中 Editor"
                      : hasDiscoveredEditor
                        ? "启动 Unity Editor 并接入"
                        : "未检测到 Unity Editor"
                    : standaloneReady
                      ? "启动原生 Player 推流"
                      : "构建并启动原生 Player"}
                </span>
              </button>

              {carrier === "editor_attach" && !editorRunning && hasDiscoveredEditor && (
                <button
                  type="button"
                  data-testid="unity-live-wait-editor-btn"
                  disabled={busyAction !== null || !inspection?.isUnityProject}
                  onClick={() => void handleStartLive(false, false)}
                  className="gs-btn-ghost inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-medium disabled:opacity-50"
                >
                  <StudioIcon name="clock" size="xs" />
                  <span>仅等待手动打开</span>
                </button>
              )}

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

import { useCallback, useEffect, useRef, useState, type ChangeEvent } from "react";
import {
  decodePairingQrFromFile,
  decodeQrFromCanvasSource,
  isLiveCameraQrSupported,
  validateDecodedPairingText,
} from "../../../lib/v3/qr-pairing";
import { StudioIcon } from "../../icons";
import { Button } from "../../ui/Button";

export interface QrPairingScannerProps {
  onDecodedPairingString: (raw: string) => void;
  disabled?: boolean;
}

const SCAN_INTERVAL_MS = 280;

/**
 * Pure-Web QR scanner section for LoginView pairing tab (G-15).
 * Supports system camera photo (`capture="environment"`), album image selection,
 * and optional live `getUserMedia` camera preview with graceful fallback.
 * All decoding runs locally via BarcodeDetector / dynamic `jsqr` with zero uploads.
 */
export function QrPairingScanner({
  onDecodedPairingString,
  disabled = false,
}: QrPairingScannerProps) {
  const cameraFileRef = useRef<HTMLInputElement | null>(null);
  const albumFileRef = useRef<HTMLInputElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const scanningFrameRef = useRef(false);
  const mountedRef = useRef(true);

  const [decodingFile, setDecodingFile] = useState(false);
  const [cameraActive, setCameraActive] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);

  const cameraSupported = isLiveCameraQrSupported();

  const stopCamera = useCallback(() => {
    if (timerRef.current !== null) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        try {
          track.stop();
        } catch {
          // ignore track stop errors
        }
      }
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    scanningFrameRef.current = false;
    if (mountedRef.current) {
      setCameraActive(false);
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      stopCamera();
    };
  }, [stopCamera]);

  const handleFileChange = async (ev: ChangeEvent<HTMLInputElement>) => {
    const file = ev.target.files?.[0];
    // Reset value so choosing the same image twice still fires onChange.
    ev.target.value = "";
    if (!file) {
      return;
    }
    setDecodingFile(true);
    setScanError(null);
    try {
      const result = await decodePairingQrFromFile(file);
      if (!mountedRef.current) return;
      if (!result.ok) {
        setScanError(result.message);
        return;
      }
      stopCamera();
      onDecodedPairingString(result.rawText);
    } catch {
      if (mountedRef.current) {
        setScanError("二维码图片解析失败，请重试或改用粘贴配对串。");
      }
    } finally {
      if (mountedRef.current) {
        setDecodingFile(false);
      }
    }
  };

  const startLiveCamera = async () => {
    setScanError(null);
    if (!isLiveCameraQrSupported()) {
      setScanError(
        "当前环境不支持实时相机预览，请使用「拍照 / 扫码」或「从相册选图」。",
      );
      return;
    }
    stopCamera();
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: "environment" } },
        audio: false,
      });
      if (!mountedRef.current) {
        for (const track of stream.getTracks()) {
          track.stop();
        }
        return;
      }
      streamRef.current = stream;
      setCameraActive(true);
    } catch {
      stopCamera();
      if (mountedRef.current) {
        setScanError(
          "无法打开实时相机（可能未授予权限或当前非 HTTPS 环境），请使用「拍照 / 扫码」或「从相册选图」。",
        );
      }
    }
  };

  useEffect(() => {
    if (!cameraActive || !streamRef.current) {
      return;
    }
    const video = videoRef.current;
    if (video) {
      video.srcObject = streamRef.current;
      void video.play?.().catch(() => undefined);
    }
    timerRef.current = setInterval(() => {
      const currentVideo = videoRef.current;
      if (
        !currentVideo ||
        scanningFrameRef.current ||
        currentVideo.readyState < 2 ||
        currentVideo.videoWidth <= 0 ||
        currentVideo.videoHeight <= 0
      ) {
        return;
      }
      scanningFrameRef.current = true;
      void decodeQrFromCanvasSource(
        currentVideo,
        currentVideo.videoWidth,
        currentVideo.videoHeight,
      )
        .then((rawText) => {
          if (!rawText || !mountedRef.current) {
            return;
          }
          const validated = validateDecodedPairingText(rawText);
          stopCamera();
          if (!validated.ok) {
            setScanError(validated.message);
            return;
          }
          setScanError(null);
          onDecodedPairingString(validated.rawText);
        })
        .catch(() => undefined)
        .finally(() => {
          scanningFrameRef.current = false;
        });
    }, SCAN_INTERVAL_MS);

    return () => {
      if (timerRef.current !== null) {
        clearInterval(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [cameraActive, onDecodedPairingString, stopCamera]);

  return (
    <div
      data-testid="login-pairing-qr-section"
      className="relative gs-squircle gs-ring-hairline rounded-[12px] bg-[var(--surface,var(--gs-surface))] p-3 space-y-2.5"
    >
      <div className="space-y-0.5">
        <div className="flex items-center gap-1.5 text-[12px] font-semibold text-[var(--gs-text-strong)]">
          <StudioIcon name="qr-code" size="xs" tone="muted" />
          <span>扫码或粘贴配对串</span>
        </div>
        <p className="text-[11px] leading-relaxed gs-text-muted">
          支持拍照、从相册选择二维码图片或实时相机扫描桌面端配对码（纯本地识别，不上传图片）。
        </p>
      </div>

      <input
        ref={cameraFileRef}
        type="file"
        accept="image/*"
        capture="environment"
        aria-label="拍照识别配对二维码"
        data-testid="login-pairing-qr-file-input"
        disabled={disabled || decodingFile}
        onChange={(ev) => void handleFileChange(ev)}
        className="sr-only top-0 left-0"
      />
      <input
        ref={albumFileRef}
        type="file"
        accept="image/*"
        aria-label="从相册选择配对二维码图片"
        data-testid="login-pairing-qr-album-input"
        disabled={disabled || decodingFile}
        onChange={(ev) => void handleFileChange(ev)}
        className="sr-only top-0 left-0"
      />

      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant="primary"
          size="lg"
          leadingIcon="camera"
          loading={decodingFile}
          disabled={disabled || decodingFile}
          testId="login-pairing-qr-scan-btn"
          onClick={() => cameraFileRef.current?.click()}
        >
          {decodingFile ? "正在识别..." : "拍照 / 扫码"}
        </Button>

        <Button
          variant="ghost"
          size="lg"
          leadingIcon="image"
          disabled={disabled || decodingFile}
          testId="login-pairing-qr-album-btn"
          onClick={() => albumFileRef.current?.click()}
        >
          从相册选图
        </Button>

        {cameraSupported && !cameraActive ? (
          <Button
            variant="ghost"
            size="lg"
            leadingIcon="qr-code"
            disabled={disabled || decodingFile}
            testId="login-pairing-qr-camera-btn"
            onClick={() => void startLiveCamera()}
          >
            实时相机
          </Button>
        ) : null}
      </div>

      {cameraActive ? (
        <div
          data-testid="login-pairing-qr-camera-preview"
          className="space-y-2 rounded-[10px] bg-[var(--muted-fill,var(--gs-surface-subtle))] p-2"
        >
          <video
            ref={videoRef}
            playsInline
            muted
            autoPlay
            className="block max-h-[220px] w-full rounded-[6px] gs-ring-hairline object-cover"
          />
          <div className="flex items-center justify-between gap-2 text-[11px] gs-text-muted">
            <span>请将桌面端配对二维码对准取景框</span>
            <Button
              variant="ghost"
              size="sm"
              testId="login-pairing-qr-camera-stop"
              onClick={stopCamera}
            >
              关闭相机
            </Button>
          </div>
        </div>
      ) : null}

      {scanError ? (
        <div
          data-testid="login-pairing-qr-error"
          role="alert"
          className="gs-callout gs-callout-danger rounded-lg px-2.5 py-2 text-[11px] leading-relaxed"
        >
          {scanError}
        </div>
      ) : null}
    </div>
  );
}

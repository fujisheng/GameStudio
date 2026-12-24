import {
  parseRelayPairingString,
  type RelayPairingBundle,
} from "@gamestudio/protocol";

export interface QrSvgModel {
  moduleCount: number;
  margin: number;
  viewBoxSize: number;
  pathData: string;
  errorCorrectionLevel: "M" | "L";
}

export interface QrImageDataLike {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

export type QrDecodeFileResult =
  | {
      ok: true;
      rawText: string;
      bundle: RelayPairingBundle;
      endpointUrl: string;
    }
  | {
      ok: false;
      code:
        | "INVALID_FILE"
        | "IMAGE_DECODE_FAILED"
        | "QR_NOT_FOUND"
        | "INVALID_PAIRING_PAYLOAD";
      message: string;
      rawText?: string;
    };

interface BarcodeDetectorLike {
  detect(source: CanvasImageSource): Promise<Array<{ rawValue?: string }>>;
}

interface BarcodeDetectorCtorLike {
  new (options?: { formats?: string[] }): BarcodeDetectorLike;
  getSupportedFormats?: () => Promise<string[]>;
}

const MAX_DECODE_DIMENSION = 1280;

/**
 * Dynamically generates a crisp run-length-merged SVG path for a QR code.
 * Uses local `qrcode` (MIT) with zero CDN or network requests.
 */
export async function buildQrSvgModel(
  payload: string,
  options?: { errorCorrectionLevel?: "L" | "M"; margin?: number },
): Promise<QrSvgModel> {
  const trimmed = payload.trim();
  if (!trimmed) {
    throw new Error("配对内容为空，无法生成二维码");
  }
  const errorCorrectionLevel: "L" | "M" =
    options?.errorCorrectionLevel ?? (trimmed.length <= 320 ? "M" : "L");
  const margin = Math.max(2, Math.floor(options?.margin ?? 4));

  const mod = await import("qrcode");
  const qrApi = ((mod as { default?: unknown }).default ?? mod) as typeof import("qrcode");
  const qr = qrApi.create(trimmed, { errorCorrectionLevel });
  const moduleCount = qr.modules.size;
  const data = qr.modules.data;

  const segments: string[] = [];
  for (let row = 0; row < moduleCount; row += 1) {
    let col = 0;
    while (col < moduleCount) {
      if (!data[row * moduleCount + col]) {
        col += 1;
        continue;
      }
      const start = col;
      while (col < moduleCount && data[row * moduleCount + col]) {
        col += 1;
      }
      const runLength = col - start;
      segments.push(`M${start + margin},${row + margin}h${runLength}v1h-${runLength}z`);
    }
  }

  return {
    moduleCount,
    margin,
    viewBoxSize: moduleCount + margin * 2,
    pathData: segments.join(""),
    errorCorrectionLevel,
  };
}

/**
 * Decodes QR text from raw RGBA image pixels using dynamically imported `jsqr`.
 */
export async function decodeQrFromImageData(
  imageData: QrImageDataLike,
): Promise<string | null> {
  const mod = await import("jsqr");
  const jsQR = ((mod as { default?: unknown }).default ?? mod) as (
    data: Uint8ClampedArray,
    width: number,
    height: number,
    options?: { inversionAttempts?: "dontInvert" | "onlyInvert" | "attemptBoth" | "invertFirst" },
  ) => { data?: string } | null;

  const result = jsQR(imageData.data, imageData.width, imageData.height, {
    inversionAttempts: "attemptBoth",
  });
  const text = result?.data?.trim();
  return text || null;
}

async function tryBarcodeDetector(
  source: CanvasImageSource,
): Promise<string | null> {
  if (typeof window === "undefined") {
    return null;
  }
  const DetectorCtor = (
    window as unknown as { BarcodeDetector?: BarcodeDetectorCtorLike }
  ).BarcodeDetector;
  if (!DetectorCtor) {
    return null;
  }
  try {
    if (typeof DetectorCtor.getSupportedFormats === "function") {
      const formats = await DetectorCtor.getSupportedFormats();
      if (!formats.includes("qr_code")) {
        return null;
      }
    }
    const detector = new DetectorCtor({ formats: ["qr_code"] });
    const detected = await detector.detect(source);
    for (const item of detected) {
      const value = item.rawValue?.trim();
      if (value) {
        return value;
      }
    }
  } catch {
    // Fall back cleanly to jsQR canvas decoding.
  }
  return null;
}

/**
 * Decodes a QR code from an image bitmap, HTMLImageElement, or HTMLVideoElement.
 * Prefers browser-native BarcodeDetector when available and falls back to jsQR.
 */
export async function decodeQrFromCanvasSource(
  source: CanvasImageSource,
  width: number,
  height: number,
): Promise<string | null> {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return null;
  }

  const nativeDecoded = await tryBarcodeDetector(source);
  if (nativeDecoded) {
    return nativeDecoded;
  }

  if (typeof document === "undefined") {
    return null;
  }

  const maxSide = Math.max(width, height);
  const scale = maxSide > MAX_DECODE_DIMENSION ? MAX_DECODE_DIMENSION / maxSide : 1;
  const targetWidth = Math.max(1, Math.round(width * scale));
  const targetHeight = Math.max(1, Math.round(height * scale));

  const canvas = document.createElement("canvas");
  canvas.width = targetWidth;
  canvas.height = targetHeight;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) {
    return null;
  }
  ctx.drawImage(source, 0, 0, targetWidth, targetHeight);
  const imageData = ctx.getImageData(0, 0, targetWidth, targetHeight);
  return decodeQrFromImageData({
    data: imageData.data,
    width: imageData.width,
    height: imageData.height,
  });
}

/** Validates decoded QR text as a GameStudio `gsrelay://pair?...` or JSON bundle. */
export function validateDecodedPairingText(rawText: string): QrDecodeFileResult {
  const trimmed = rawText.trim();
  const parsed = parseRelayPairingString(trimmed);
  if (!parsed.ok) {
    return {
      ok: false,
      code: "INVALID_PAIRING_PAYLOAD",
      rawText: trimmed,
      message: `识别到二维码内容，但不是有效的 GameStudio 配对码（${parsed.message}）。`,
    };
  }
  return {
    ok: true,
    rawText: trimmed,
    bundle: parsed.bundle,
    endpointUrl: parsed.endpointUrl,
  };
}

function loadImageElement(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("image load failed"));
    img.src = url;
  });
}

/**
 * Decodes a GameStudio pairing QR code purely locally from a user-selected image file.
 * Never uploads the image to any server.
 */
export async function decodePairingQrFromFile(
  file: File,
): Promise<QrDecodeFileResult> {
  if (!file || file.size <= 0) {
    return {
      ok: false,
      code: "INVALID_FILE",
      message: "未选择有效图片文件，请重新选择二维码截图或照片。",
    };
  }
  if (file.type && !file.type.startsWith("image/")) {
    return {
      ok: false,
      code: "INVALID_FILE",
      message: "仅支持图片文件（PNG / JPG / WebP 等），请重新选择二维码图片。",
    };
  }

  let decoded: string | null = null;
  if (typeof createImageBitmap === "function") {
    let bitmap: ImageBitmap | null = null;
    try {
      bitmap = await createImageBitmap(file);
      decoded = await decodeQrFromCanvasSource(bitmap, bitmap.width, bitmap.height);
    } catch {
      return {
        ok: false,
        code: "IMAGE_DECODE_FAILED",
        message: "图片无法解码，请确认文件未损坏且为常见图片格式。",
      };
    } finally {
      bitmap?.close?.();
    }
  } else {
    if (typeof URL === "undefined" || typeof URL.createObjectURL !== "function") {
      return {
        ok: false,
        code: "IMAGE_DECODE_FAILED",
        message: "当前环境不支持本地图片解码，请改用粘贴配对串或局域网发现。",
      };
    }
    const objectUrl = URL.createObjectURL(file);
    try {
      const img = await loadImageElement(objectUrl);
      decoded = await decodeQrFromCanvasSource(
        img,
        img.naturalWidth || img.width,
        img.naturalHeight || img.height,
      );
    } catch {
      return {
        ok: false,
        code: "IMAGE_DECODE_FAILED",
        message: "图片无法解码，请确认文件未损坏且为常见图片格式。",
      };
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  }

  if (!decoded) {
    return {
      ok: false,
      code: "QR_NOT_FOUND",
      message: "未在图片中识别到二维码，请确保二维码清晰完整后重试。",
    };
  }

  return validateDecodedPairingText(decoded);
}

/** Returns true when the browser exposes `getUserMedia` for optional live camera scanning. */
export function isLiveCameraQrSupported(): boolean {
  return (
    typeof navigator !== "undefined" &&
    typeof navigator.mediaDevices?.getUserMedia === "function"
  );
}

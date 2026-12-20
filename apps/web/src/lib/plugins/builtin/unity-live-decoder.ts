import {
  UNITY_LIVE_CODEC_ID_H264,
  UNITY_LIVE_CODEC_ID_JPEG,
  UNITY_LIVE_FRAME_FLAG_KEYFRAME,
  UNITY_LIVE_FRAME_FLAG_SPS_PPS,
  UNITY_LIVE_FRAME_HEADER_BYTES,
  UNITY_LIVE_FRAME_MAGIC,
  type UnityLiveCodec,
} from "@gamestudio/protocol";
import {
  Fmp4H264Muxer,
  parseAvcCodecFromAnnexB,
  splitAnnexBNalus,
} from "./unity-live-fmp4-muxer";

export interface ParsedGsufFrame {
  version: number;
  codec: UnityLiveCodec;
  width: number;
  height: number;
  keyframe: boolean;
  spsPpsPrepended: boolean;
  payload: Uint8Array;
}

export interface DecodableH264Frame {
  payload: Uint8Array;
  width: number;
  height: number;
  keyframe: boolean;
  timestampUs?: number;
}

export interface DecodableJpegFrame {
  payload: Uint8Array;
  width: number;
  height: number;
}

export interface BrowserH264DecodeCapabilities {
  supportsWebCodecs: boolean;
  supportsMseH264: boolean;
}

function toOwnedBytes(src: Uint8Array): Uint8Array<ArrayBuffer> {
  const copy = new Uint8Array(src.byteLength);
  copy.set(src);
  return copy;
}

function buildSpsPpsKey(sps: Uint8Array, pps: Uint8Array): string {
  let out = "";
  for (let i = 0; i < sps.byteLength; i += 1) {
    out += sps[i].toString(16).padStart(2, "0");
  }
  out += ":";
  for (let i = 0; i < pps.byteLength; i += 1) {
    out += pps[i].toString(16).padStart(2, "0");
  }
  return out;
}

function toError(err: unknown): Error {
  return err instanceof Error ? err : new Error(String(err));
}

function scheduleAnimationFrame(cb: FrameRequestCallback): number {
  if (typeof globalThis.requestAnimationFrame === "function") {
    return globalThis.requestAnimationFrame(cb);
  }
  return globalThis.setTimeout(() => cb(Date.now()), 16) as unknown as number;
}

function cancelScheduledAnimationFrame(id: number): void {
  if (typeof globalThis.cancelAnimationFrame === "function") {
    globalThis.cancelAnimationFrame(id);
    return;
  }
  globalThis.clearTimeout(id);
}

/**
 * Parses a 16-byte big-endian `GSUF` binary live preview frame header and returns
 * a zero-copy view over its payload bytes, or `null` if truncated or malformed.
 */
export function parseGsufBinaryFrame(buffer: ArrayBuffer): ParsedGsufFrame | null {
  if (buffer.byteLength < UNITY_LIVE_FRAME_HEADER_BYTES) {
    return null;
  }
  const view = new DataView(buffer);
  const magic = view.getUint32(0, false);
  if (magic !== UNITY_LIVE_FRAME_MAGIC) {
    return null;
  }
  const version = view.getUint8(4);
  if (version !== 1) {
    return null;
  }
  const codecId = view.getUint8(5);
  let codec: UnityLiveCodec;
  if (codecId === UNITY_LIVE_CODEC_ID_JPEG) {
    codec = "jpeg";
  } else if (codecId === UNITY_LIVE_CODEC_ID_H264) {
    codec = "h264";
  } else {
    return null;
  }
  const width = view.getUint16(6, false);
  const height = view.getUint16(8, false);
  if (width === 0 || height === 0) {
    return null;
  }
  const flags = view.getUint16(10, false);
  const payloadLength = view.getUint32(12, false);
  if (payloadLength > buffer.byteLength - UNITY_LIVE_FRAME_HEADER_BYTES) {
    return null;
  }
  const payload = new Uint8Array(buffer, UNITY_LIVE_FRAME_HEADER_BYTES, payloadLength);
  return {
    version,
    codec,
    width,
    height,
    keyframe: (flags & UNITY_LIVE_FRAME_FLAG_KEYFRAME) !== 0,
    spsPpsPrepended: (flags & UNITY_LIVE_FRAME_FLAG_SPS_PPS) !== 0,
    payload,
  };
}

/**
 * Detects whether the current browser runtime supports WebCodecs H.264 decoding
 * and/or fragmented MP4 MSE H.264 playback (used on plain-HTTP LAN origins).
 */
export function detectBrowserH264DecodeCapabilities(): BrowserH264DecodeCapabilities {
  const g = globalThis as {
    VideoDecoder?: unknown;
    EncodedVideoChunk?: unknown;
    MediaSource?: unknown;
  };
  const supportsWebCodecs =
    typeof g.VideoDecoder === "function" && typeof g.EncodedVideoChunk === "function";
  const ms = g.MediaSource as
    | ({ new (): MediaSource } & { isTypeSupported?: (mime: string) => boolean })
    | undefined;
  const supportsMseH264 =
    typeof ms === "function" &&
    typeof ms.isTypeSupported === "function" &&
    (ms.isTypeSupported('video/mp4; codecs="avc1.42E01F"') ||
      ms.isTypeSupported('video/mp4; codecs="avc1.4D401F"') ||
      ms.isTypeSupported('video/mp4; codecs="avc1.64001F"'));
  return { supportsWebCodecs, supportsMseH264 };
}

export interface UnityWebCodecsDecoderOptions {
  canvas: HTMLCanvasElement;
  defaultFps?: number;
  onFramePainted?: (width: number, height: number) => void;
  onError?: (err: Error) => void;
  onNeedKeyframe?: () => void;
}

type AnnexBVideoDecoderConfig = VideoDecoderConfig & {
  avc: { format: "annexb" };
};

/**
 * Hardware-accelerated WebCodecs H.264 Annex-B decoder for HTTPS/localhost contexts.
 * Drops leading delta frames before the first IDR keyframe and keeps only a single
 * pending `VideoFrame` slot so stale frames are closed immediately before rAF paints.
 */
export class UnityWebCodecsDecoder {
  private readonly options: UnityWebCodecsDecoderOptions;
  private readonly frameIntervalUs: number;
  private decoder: VideoDecoder | null = null;
  private configuredCodec: string | null = null;
  private configuredSpsKey: string | null = null;
  private configuredWidth = 0;
  private configuredHeight = 0;
  private waitingForKeyframe = true;
  private nextTimestampUs = 0;
  private pendingFrame: VideoFrame | null = null;
  private rafId: number | null = null;
  private disposed = false;

  constructor(options: UnityWebCodecsDecoderOptions) {
    this.options = options;
    const fps = Math.max(1, options.defaultFps ?? 60);
    this.frameIntervalUs = Math.round(1_000_000 / fps);
  }

  pushFrame(frame: DecodableH264Frame): boolean {
    if (this.disposed || frame.payload.byteLength === 0) {
      return false;
    }
    const g = globalThis as {
      VideoDecoder?: typeof VideoDecoder;
      EncodedVideoChunk?: typeof EncodedVideoChunk;
    };
    if (typeof g.VideoDecoder !== "function" || typeof g.EncodedVideoChunk !== "function") {
      return false;
    }

    if (frame.keyframe) {
      const parsed = parseAvcCodecFromAnnexB(frame.payload);
      if (parsed) {
        const spsKey = buildSpsPpsKey(parsed.sps, parsed.pps);
        const needsReconfigure =
          !this.decoder ||
          this.decoder.state !== "configured" ||
          this.configuredCodec !== parsed.codec ||
          this.configuredSpsKey !== spsKey ||
          this.configuredWidth !== frame.width ||
          this.configuredHeight !== frame.height;
        if (needsReconfigure) {
          if (
            !this.configureDecoder(
              parsed.codec,
              spsKey,
              frame.width,
              frame.height,
              g.VideoDecoder,
            )
          ) {
            return false;
          }
        }
        this.waitingForKeyframe = false;
      } else if (this.waitingForKeyframe || !this.decoder || this.decoder.state !== "configured") {
        this.waitingForKeyframe = true;
        this.options.onNeedKeyframe?.();
        return false;
      }
    } else if (this.waitingForKeyframe || !this.decoder || this.decoder.state !== "configured") {
      return false;
    }

    const timestamp = frame.timestampUs ?? this.nextTimestampUs;
    this.nextTimestampUs = Math.max(this.nextTimestampUs + this.frameIntervalUs, timestamp + 1);

    try {
      const chunk = new g.EncodedVideoChunk({
        type: frame.keyframe ? "key" : "delta",
        timestamp,
        data: frame.payload,
      });
      this.decoder!.decode(chunk);
      return true;
    } catch (err) {
      this.waitingForKeyframe = true;
      this.options.onError?.(toError(err));
      this.options.onNeedKeyframe?.();
      return false;
    }
  }

  reset(): void {
    this.clearPendingFrame();
    if (this.decoder && this.decoder.state !== "closed") {
      try {
        this.decoder.reset();
      } catch {
        // ignore reset errors on unconfigured/closing decoders
      }
    }
    this.configuredCodec = null;
    this.configuredSpsKey = null;
    this.configuredWidth = 0;
    this.configuredHeight = 0;
    this.waitingForKeyframe = true;
    this.nextTimestampUs = 0;
  }

  dispose(): void {
    this.disposed = true;
    this.clearPendingFrame();
    this.closeDecoder();
    this.configuredCodec = null;
    this.configuredSpsKey = null;
    this.configuredWidth = 0;
    this.configuredHeight = 0;
    this.waitingForKeyframe = true;
  }

  private configureDecoder(
    codec: string,
    spsKey: string,
    width: number,
    height: number,
    VideoDecoderCtor: typeof VideoDecoder,
  ): boolean {
    this.clearPendingFrame();
    this.closeDecoder();

    const decoder = new VideoDecoderCtor({
      output: (videoFrame) => {
        if (this.disposed || this.decoder !== decoder) {
          videoFrame.close();
          return;
        }
        this.handleDecodedFrame(videoFrame);
      },
      error: (err) => {
        if (this.disposed || this.decoder !== decoder) return;
        this.waitingForKeyframe = true;
        this.options.onError?.(toError(err));
        this.options.onNeedKeyframe?.();
      },
    });
    const config: AnnexBVideoDecoderConfig = {
      codec,
      codedWidth: width,
      codedHeight: height,
      hardwareAcceleration: "prefer-hardware",
      optimizeForLatency: true,
      avc: { format: "annexb" },
    };
    this.decoder = decoder;
    try {
      decoder.configure(config);
    } catch (err) {
      this.closeDecoder();
      this.configuredCodec = null;
      this.configuredSpsKey = null;
      this.configuredWidth = 0;
      this.configuredHeight = 0;
      this.waitingForKeyframe = true;
      this.options.onError?.(toError(err));
      this.options.onNeedKeyframe?.();
      return false;
    }
    this.configuredCodec = codec;
    this.configuredSpsKey = spsKey;
    this.configuredWidth = width;
    this.configuredHeight = height;
    return true;
  }

  private handleDecodedFrame(videoFrame: VideoFrame): void {
    if (this.disposed) {
      videoFrame.close();
      return;
    }
    if (this.pendingFrame) {
      this.pendingFrame.close();
    }
    this.pendingFrame = videoFrame;
    if (this.rafId === null) {
      this.rafId = scheduleAnimationFrame(() => this.paintPendingFrame());
    }
  }

  private paintPendingFrame(): void {
    this.rafId = null;
    const frame = this.pendingFrame;
    this.pendingFrame = null;
    if (!frame) return;
    try {
      if (this.disposed) return;
      const ctx = this.options.canvas.getContext("2d");
      if (!ctx) return;
      const width = frame.displayWidth || frame.codedWidth || this.configuredWidth;
      const height = frame.displayHeight || frame.codedHeight || this.configuredHeight;
      if (width > 0 && height > 0) {
        if (this.options.canvas.width !== width || this.options.canvas.height !== height) {
          this.options.canvas.width = width;
          this.options.canvas.height = height;
        }
        ctx.drawImage(frame as unknown as CanvasImageSource, 0, 0, width, height);
        this.options.onFramePainted?.(width, height);
      }
    } finally {
      frame.close();
    }
  }

  private clearPendingFrame(): void {
    if (this.rafId !== null) {
      cancelScheduledAnimationFrame(this.rafId);
      this.rafId = null;
    }
    if (this.pendingFrame) {
      this.pendingFrame.close();
      this.pendingFrame = null;
    }
  }

  private closeDecoder(): void {
    const decoder = this.decoder;
    this.decoder = null;
    if (decoder && decoder.state !== "closed") {
      try {
        decoder.close();
      } catch {
        // ignore close errors during teardown
      }
    }
  }
}

export interface UnityMseH264DecoderOptions {
  video: HTMLVideoElement;
  timescale?: number;
  defaultFps?: number;
  maxQueueLength?: number;
  liveEdgeThresholdSec?: number;
  trimBehindSec?: number;
  onFrameSize?: (width: number, height: number) => void;
  onError?: (err: Error) => void;
  onNeedKeyframe?: () => void;
}

interface QueuedMseSegment {
  data: Uint8Array<ArrayBuffer>;
  isInit: boolean;
  isKeyframe: boolean;
}

/**
 * Plain-HTTP LAN H.264 decoder backed by Media Source Extensions (Annex-B -> fMP4).
 * Serializes `SourceBuffer.appendBuffer` calls, chases live edge when lag > 0.25s,
 * trims buffered media > 5s behind live edge, and revokes the ObjectURL on dispose.
 */
export class UnityMseH264Decoder {
  private readonly options: UnityMseH264DecoderOptions;
  private readonly timescale: number;
  private readonly defaultDurationTicks: number;
  private readonly maxQueueLength: number;
  private readonly liveEdgeThresholdSec: number;
  private readonly trimBehindSec: number;
  private readonly muxer: Fmp4H264Muxer;

  private mediaSource: MediaSource | null = null;
  private sourceBuffer: SourceBuffer | null = null;
  private objectUrl: string | null = null;
  private sourceOpen = false;
  private activeCodec: string | null = null;
  private activeSpsKey: string | null = null;
  private initialized = false;
  private waitingForKeyframe = true;
  private lastTimestampUs: number | null = null;
  private lastTrimmedBufferStart: number | null = null;
  private lastTrimmedBufferEnd: number | null = null;
  private appendQueue: QueuedMseSegment[] = [];
  private disposed = false;

  private readonly handleSourceOpen = (): void => {
    if (this.disposed) return;
    this.sourceOpen = true;
    this.flushQueue();
  };

  private readonly handleUpdateEnd = (): void => {
    if (this.disposed) return;
    const sb = this.sourceBuffer;
    if (!sb || sb.updating) return;

    this.chaseLiveEdgeAndTrim(sb);
    if (!sb.updating) {
      this.flushQueue();
    }
  };

  private readonly handleSourceBufferError = (): void => {
    if (this.disposed) return;
    this.options.onError?.(new Error("MSE SourceBuffer encountered a decode error"));
  };

  constructor(options: UnityMseH264DecoderOptions) {
    this.options = options;
    this.timescale = Math.max(1, Math.round(options.timescale ?? 90_000));
    const fps = Math.max(1, options.defaultFps ?? 60);
    this.defaultDurationTicks = Math.max(1, Math.round(this.timescale / fps));
    this.maxQueueLength = Math.max(2, options.maxQueueLength ?? 8);
    this.liveEdgeThresholdSec = options.liveEdgeThresholdSec ?? 0.25;
    this.trimBehindSec = options.trimBehindSec ?? 5;
    this.muxer = new Fmp4H264Muxer(this.timescale);
  }

  pushFrame(frame: DecodableH264Frame): boolean {
    if (this.disposed || frame.payload.byteLength === 0) {
      return false;
    }
    if (typeof MediaSource !== "function") {
      return false;
    }

    const nalus = splitAnnexBNalus(frame.payload);
    if (nalus.length === 0) {
      return false;
    }

    let queuedInit = false;
    if (frame.keyframe) {
      const parsed = parseAvcCodecFromAnnexB(frame.payload);
      if (parsed) {
        const spsKey = buildSpsPpsKey(parsed.sps, parsed.pps);
        const codecChanged = this.activeCodec !== null && this.activeCodec !== parsed.codec;
        if (codecChanged) {
          this.teardownMediaSource();
        }
        if (!this.mediaSource) {
          this.muxer.reset();
          this.createMediaSource();
        }
        if (!this.initialized || this.activeSpsKey !== spsKey) {
          const initSegment = this.muxer.buildInitSegment(
            parsed.sps,
            parsed.pps,
            frame.width,
            frame.height,
          );
          this.activeCodec = parsed.codec;
          this.activeSpsKey = spsKey;
          this.initialized = true;
          this.appendQueue.push({ data: initSegment, isInit: true, isKeyframe: false });
          queuedInit = true;
        }
      } else if (!this.initialized) {
        this.waitingForKeyframe = true;
        this.options.onNeedKeyframe?.();
        return false;
      }
    } else if (this.waitingForKeyframe || !this.initialized) {
      return false;
    }

    const prevTimestampUs = this.lastTimestampUs;
    const durationTicks = this.computeDurationTicks(frame.timestampUs);
    const mediaSegment = this.muxer.buildMediaSegment(nalus, frame.keyframe, durationTicks);
    if (mediaSegment.byteLength === 0) {
      this.lastTimestampUs = prevTimestampUs;
      if (queuedInit) {
        this.flushQueue();
      }
      if (frame.keyframe) {
        this.waitingForKeyframe = true;
      }
      return false;
    }
    if (frame.keyframe) {
      this.waitingForKeyframe = false;
    }
    this.enqueueMediaSegment(mediaSegment, frame.keyframe);
    this.options.onFrameSize?.(frame.width, frame.height);
    this.flushQueue();
    return true;
  }

  reset(): void {
    this.teardownMediaSource();
    this.muxer.reset();
    this.activeCodec = null;
    this.activeSpsKey = null;
    this.initialized = false;
    this.waitingForKeyframe = true;
    this.lastTimestampUs = null;
  }

  dispose(): void {
    this.disposed = true;
    this.teardownMediaSource();
    this.activeCodec = null;
    this.activeSpsKey = null;
    this.initialized = false;
    this.waitingForKeyframe = true;
    this.lastTimestampUs = null;
  }

  private computeDurationTicks(timestampUs?: number): number {
    if (timestampUs !== undefined && this.lastTimestampUs !== null && timestampUs > this.lastTimestampUs) {
      const deltaTicks = Math.round(((timestampUs - this.lastTimestampUs) * this.timescale) / 1_000_000);
      this.lastTimestampUs = timestampUs;
      const minTicks = Math.max(1, Math.round(this.timescale / 240));
      const maxTicks = this.timescale * 2;
      return Math.min(maxTicks, Math.max(minTicks, deltaTicks));
    }
    if (timestampUs !== undefined) {
      this.lastTimestampUs = timestampUs;
    }
    return this.defaultDurationTicks;
  }

  private enqueueMediaSegment(data: Uint8Array<ArrayBuffer>, isKeyframe: boolean): void {
    this.appendQueue.push({ data, isInit: false, isKeyframe });
    let droppedDelta = false;
    while (this.appendQueue.length > this.maxQueueLength) {
      const nextKeyframeIdx = this.appendQueue.findIndex((item) => !item.isInit && item.isKeyframe);
      const dropBeforeKfIdx =
        nextKeyframeIdx > 0
          ? this.appendQueue.findIndex(
              (item, idx) => idx < nextKeyframeIdx && !item.isInit && !item.isKeyframe,
            )
          : -1;
      const dropDeltaIdx =
        dropBeforeKfIdx >= 0
          ? dropBeforeKfIdx
          : this.appendQueue.findIndex((item) => !item.isInit && !item.isKeyframe);
      if (dropDeltaIdx >= 0) {
        this.appendQueue.splice(dropDeltaIdx, 1);
        droppedDelta = true;
        continue;
      }
      const dropOldestMediaIdx = this.appendQueue.findIndex((item) => !item.isInit);
      if (dropOldestMediaIdx >= 0) {
        const [removed] = this.appendQueue.splice(dropOldestMediaIdx, 1);
        if (removed && !removed.isKeyframe) {
          droppedDelta = true;
        }
        continue;
      }
      break;
    }
    if (droppedDelta) {
      this.options.onNeedKeyframe?.();
    }
  }

  private createMediaSource(): void {
    const ms = new MediaSource();
    ms.addEventListener("sourceopen", this.handleSourceOpen);
    const url = URL.createObjectURL(ms);
    this.mediaSource = ms;
    this.objectUrl = url;
    this.sourceOpen = ms.readyState === "open";
    this.options.video.src = url;
  }

  private resetInitStateAndRequestKeyframe(): void {
    this.initialized = false;
    this.activeCodec = null;
    this.activeSpsKey = null;
    this.waitingForKeyframe = true;
    this.appendQueue = [];
    this.options.onNeedKeyframe?.();
  }

  private ensureSourceBuffer(): SourceBuffer | null {
    if (this.sourceBuffer) {
      return this.sourceBuffer;
    }
    if (!this.mediaSource || !this.sourceOpen || !this.activeCodec || this.disposed) {
      return null;
    }
    if (this.mediaSource.readyState !== "open") {
      return null;
    }
    const mime = `video/mp4; codecs="${this.activeCodec}"`;
    try {
      const sb = this.mediaSource.addSourceBuffer(mime);
      try {
        sb.mode = "segments";
      } catch {
        // Ignore read-only mode on mocks
      }
      sb.addEventListener("updateend", this.handleUpdateEnd);
      sb.addEventListener("error", this.handleSourceBufferError);
      this.sourceBuffer = sb;
      return sb;
    } catch (err) {
      this.resetInitStateAndRequestKeyframe();
      this.options.onError?.(toError(err));
      return null;
    }
  }

  private flushQueue(): void {
    if (this.disposed || !this.sourceOpen || !this.activeCodec || this.appendQueue.length === 0) {
      return;
    }
    const sb = this.ensureSourceBuffer();
    if (!sb || sb.updating) {
      return;
    }
    const next = this.appendQueue.shift();
    if (!next) {
      return;
    }
    try {
      sb.appendBuffer(next.data);
    } catch (err) {
      if (next.isInit) {
        this.resetInitStateAndRequestKeyframe();
      }
      this.options.onError?.(toError(err));
    }
  }

  private chaseLiveEdgeAndTrim(sb: SourceBuffer): void {
    const buffered =
      sb.buffered && sb.buffered.length > 0 ? sb.buffered : this.options.video.buffered;
    if (!buffered || buffered.length === 0) {
      return;
    }
    const start = buffered.start(0);
    const end = buffered.end(buffered.length - 1);

    if (end - this.options.video.currentTime > this.liveEdgeThresholdSec) {
      this.options.video.currentTime = Math.max(start, end - 0.05);
    }

    const trimEnd = end - this.trimBehindSec;
    const advancedSinceLastTrim =
      this.lastTrimmedBufferEnd === null ||
      this.lastTrimmedBufferStart === null ||
      end - this.lastTrimmedBufferEnd >= 1.0 ||
      Math.abs(start - this.lastTrimmedBufferStart) >= 0.1;
    if (!sb.updating && trimEnd > start + 0.1 && advancedSinceLastTrim) {
      this.lastTrimmedBufferStart = start;
      this.lastTrimmedBufferEnd = end;
      try {
        sb.remove(start, trimEnd);
      } catch (err) {
        this.options.onError?.(toError(err));
      }
    }
  }

  private teardownMediaSource(): void {
    this.appendQueue = [];
    this.sourceOpen = false;
    this.initialized = false;
    this.lastTrimmedBufferStart = null;
    this.lastTrimmedBufferEnd = null;

    const sb = this.sourceBuffer;
    this.sourceBuffer = null;
    if (sb) {
      sb.removeEventListener("updateend", this.handleUpdateEnd);
      sb.removeEventListener("error", this.handleSourceBufferError);
    }

    const ms = this.mediaSource;
    this.mediaSource = null;
    if (ms) {
      ms.removeEventListener("sourceopen", this.handleSourceOpen);
      if (sb && ms.readyState === "open") {
        try {
          ms.removeSourceBuffer(sb);
        } catch {
          // ignore teardown errors
        }
      }
      if (ms.readyState === "open") {
        try {
          ms.endOfStream();
        } catch {
          // ignore teardown errors
        }
      }
    }

    const url = this.objectUrl;
    this.objectUrl = null;
    if (url) {
      this.options.video.removeAttribute("src");
      if (typeof URL !== "undefined" && typeof URL.revokeObjectURL === "function") {
        URL.revokeObjectURL(url);
      }
    }
  }
}

export interface UnityBinaryJpegDecoderOptions {
  canvas: HTMLCanvasElement;
  onFramePainted?: (width: number, height: number) => void;
  onError?: (err: Error) => void;
}

/**
 * Binary JPEG decoder using `createImageBitmap` with single-slot coalescing:
 * intermediate frames arriving while a decode is in flight are dropped, and every
 * decoded `ImageBitmap` is closed immediately in `finally` after `drawImage`.
 */
export class UnityBinaryJpegDecoder {
  private readonly options: UnityBinaryJpegDecoderOptions;
  private inFlight = false;
  private latestPending: DecodableJpegFrame | null = null;
  private disposed = false;

  constructor(options: UnityBinaryJpegDecoderOptions) {
    this.options = options;
  }

  pushFrame(frame: DecodableJpegFrame): void {
    if (this.disposed || frame.payload.byteLength === 0) {
      return;
    }
    if (this.inFlight) {
      this.latestPending = frame;
      return;
    }
    void this.decodeLoop(frame);
  }

  reset(): void {
    this.latestPending = null;
  }

  dispose(): void {
    this.disposed = true;
    this.latestPending = null;
  }

  private async decodeLoop(initialFrame: DecodableJpegFrame): Promise<void> {
    this.inFlight = true;
    let current: DecodableJpegFrame | null = initialFrame;
    try {
      while (current && !this.disposed) {
        try {
          await this.decodeAndPaint(current);
        } catch (err) {
          if (!this.disposed) {
            this.options.onError?.(toError(err));
          }
        }
        current = this.latestPending;
        this.latestPending = null;
      }
    } finally {
      this.inFlight = false;
    }
  }

  private async decodeAndPaint(frame: DecodableJpegFrame): Promise<void> {
    const blob = new Blob([toOwnedBytes(frame.payload)], { type: "image/jpeg" });
    if (typeof globalThis.createImageBitmap === "function") {
      const bitmap = await globalThis.createImageBitmap(blob);
      try {
        if (this.disposed) return;
        const width = bitmap.width || frame.width;
        const height = bitmap.height || frame.height;
        this.paintToCanvas(bitmap, width, height);
      } finally {
        bitmap.close();
      }
      return;
    }

    // Fallback for environments without createImageBitmap
    if (typeof Image === "undefined" || typeof URL === "undefined" || !URL.createObjectURL) {
      return;
    }
    const url = URL.createObjectURL(blob);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error("Failed to decode binary JPEG fallback image"));
        el.src = url;
      });
      if (this.disposed) return;
      const width = img.naturalWidth || frame.width;
      const height = img.naturalHeight || frame.height;
      this.paintToCanvas(img, width, height);
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  private paintToCanvas(source: CanvasImageSource, width: number, height: number): void {
    const ctx = this.options.canvas.getContext("2d");
    if (!ctx || width <= 0 || height <= 0) {
      return;
    }
    if (this.options.canvas.width !== width || this.options.canvas.height !== height) {
      this.options.canvas.width = width;
      this.options.canvas.height = height;
    }
    ctx.drawImage(source, 0, 0, width, height);
    this.options.onFramePainted?.(width, height);
  }
}

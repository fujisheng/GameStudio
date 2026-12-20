import { afterEach, describe, expect, it, vi } from "vitest";
import {
  UNITY_LIVE_CODEC_ID_H264,
  UNITY_LIVE_CODEC_ID_JPEG,
  UNITY_LIVE_FRAME_FLAG_KEYFRAME,
  UNITY_LIVE_FRAME_FLAG_SPS_PPS,
  UNITY_LIVE_FRAME_HEADER_BYTES,
  UNITY_LIVE_FRAME_MAGIC,
} from "@gamestudio/protocol";
import {
  Fmp4H264Muxer,
  parseAvcCodecFromAnnexB,
  splitAnnexBNalus,
} from "../src/lib/plugins/builtin/unity-live-fmp4-muxer";
import {
  UnityBinaryJpegDecoder,
  UnityMseH264Decoder,
  UnityWebCodecsDecoder,
  detectBrowserH264DecodeCapabilities,
  parseGsufBinaryFrame,
} from "../src/lib/plugins/builtin/unity-live-decoder";

function buildGsufPacket(opts: {
  magic?: number;
  version?: number;
  codecId: number;
  width: number;
  height: number;
  flags?: number;
  payload: Uint8Array;
  declaredLength?: number;
}): ArrayBuffer {
  const buf = new ArrayBuffer(UNITY_LIVE_FRAME_HEADER_BYTES + opts.payload.byteLength);
  const view = new DataView(buf);
  view.setUint32(0, opts.magic ?? UNITY_LIVE_FRAME_MAGIC, false);
  view.setUint8(4, opts.version ?? 1);
  view.setUint8(5, opts.codecId);
  view.setUint16(6, opts.width, false);
  view.setUint16(8, opts.height, false);
  view.setUint16(10, opts.flags ?? 0, false);
  view.setUint32(12, opts.declaredLength ?? opts.payload.byteLength, false);
  new Uint8Array(buf, UNITY_LIVE_FRAME_HEADER_BYTES).set(opts.payload);
  return buf;
}

function concatBytes(...chunks: Uint8Array[]): Uint8Array {
  const total = chunks.reduce((acc, c) => acc + c.byteLength, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

interface ParsedBox {
  type: string;
  start: number;
  size: number;
  payloadStart: number;
  payloadEnd: number;
}

function readBoxes(data: Uint8Array, start = 0, end = data.byteLength): ParsedBox[] {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const boxes: ParsedBox[] = [];
  let offset = start;
  while (offset + 8 <= end) {
    const size = view.getUint32(offset, false);
    const type = String.fromCharCode(
      data[offset + 4],
      data[offset + 5],
      data[offset + 6],
      data[offset + 7],
    );
    if (size < 8 || offset + size > end) {
      throw new Error(`Invalid box ${type} at ${offset} with size ${size} (end ${end})`);
    }
    boxes.push({
      type,
      start: offset,
      size,
      payloadStart: offset + 8,
      payloadEnd: offset + size,
    });
    offset += size;
  }
  if (offset !== end) {
    throw new Error(`Trailing bytes after boxes: offset=${offset}, end=${end}`);
  }
  return boxes;
}

function findBox(boxes: ParsedBox[], type: string): ParsedBox {
  const found = boxes.find((b) => b.type === type);
  if (!found) {
    throw new Error(`Box "${type}" not found in [${boxes.map((b) => b.type).join(", ")}]`);
  }
  return found;
}

const SAMPLE_SPS = new Uint8Array([0x67, 0x42, 0xe0, 0x1f, 0x8d, 0x68, 0x0a, 0x02]);
const SAMPLE_PPS = new Uint8Array([0x68, 0xce, 0x3c, 0x80]);
const SAMPLE_IDR = new Uint8Array([0x65, 0x88, 0x84, 0x21, 0xa0]);
const SAMPLE_DELTA = new Uint8Array([0x41, 0x9a, 0x24, 0x6c, 0x41]);
const START4 = new Uint8Array([0x00, 0x00, 0x00, 0x01]);
const START3 = new Uint8Array([0x00, 0x00, 0x01]);

const SAMPLE_ANNEX_B_IDR = concatBytes(
  START4,
  SAMPLE_SPS,
  START4,
  SAMPLE_PPS,
  START4,
  SAMPLE_IDR,
);
const SAMPLE_ANNEX_B_DELTA = concatBytes(START3, SAMPLE_DELTA);

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function createMockCanvas() {
  const drawImage = vi.fn();
  const ctx = { drawImage };
  const canvas = {
    width: 0,
    height: 0,
    getContext: vi.fn(() => ctx),
  } as unknown as HTMLCanvasElement;
  return { canvas, ctx, drawImage };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("parseGsufBinaryFrame", () => {
  it("parses valid JPEG and H.264 GSUF packets and rejects invalid ones", () => {
    const jpegPayload = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x01, 0x02, 0xff, 0xd9]);
    const jpegPacket = buildGsufPacket({
      codecId: UNITY_LIVE_CODEC_ID_JPEG,
      width: 1280,
      height: 720,
      flags: UNITY_LIVE_FRAME_FLAG_KEYFRAME,
      payload: jpegPayload,
    });
    const parsedJpeg = parseGsufBinaryFrame(jpegPacket);
    expect(parsedJpeg).not.toBeNull();
    expect(parsedJpeg?.version).toBe(1);
    expect(parsedJpeg?.codec).toBe("jpeg");
    expect(parsedJpeg?.width).toBe(1280);
    expect(parsedJpeg?.height).toBe(720);
    expect(parsedJpeg?.keyframe).toBe(true);
    expect(parsedJpeg?.payload).toEqual(jpegPayload);

    const h264Packet = buildGsufPacket({
      codecId: UNITY_LIVE_CODEC_ID_H264,
      width: 1920,
      height: 1080,
      flags: UNITY_LIVE_FRAME_FLAG_KEYFRAME | UNITY_LIVE_FRAME_FLAG_SPS_PPS,
      payload: SAMPLE_ANNEX_B_IDR,
    });
    const parsedH264 = parseGsufBinaryFrame(h264Packet);
    expect(parsedH264).not.toBeNull();
    expect(parsedH264?.codec).toBe("h264");
    expect(parsedH264?.width).toBe(1920);
    expect(parsedH264?.height).toBe(1080);
    expect(parsedH264?.keyframe).toBe(true);
    expect(parsedH264?.payload).toEqual(SAMPLE_ANNEX_B_IDR);

    // Truncated header
    expect(parseGsufBinaryFrame(new ArrayBuffer(UNITY_LIVE_FRAME_HEADER_BYTES - 1))).toBeNull();
    // Wrong magic
    expect(
      parseGsufBinaryFrame(
        buildGsufPacket({
          magic: 0x12345678,
          codecId: UNITY_LIVE_CODEC_ID_JPEG,
          width: 640,
          height: 360,
          payload: jpegPayload,
        }),
      ),
    ).toBeNull();
    // Declared length exceeds buffer
    expect(
      parseGsufBinaryFrame(
        buildGsufPacket({
          codecId: UNITY_LIVE_CODEC_ID_H264,
          width: 640,
          height: 360,
          payload: SAMPLE_DELTA,
          declaredLength: SAMPLE_DELTA.byteLength + 10,
        }),
      ),
    ).toBeNull();
    // Unsupported codec
    expect(
      parseGsufBinaryFrame(
        buildGsufPacket({
          codecId: 99,
          width: 640,
          height: 360,
          payload: SAMPLE_DELTA,
        }),
      ),
    ).toBeNull();
  });
});

describe("Annex-B parsing & Fmp4H264Muxer", () => {
  it("splits 3-byte and 4-byte Annex-B start codes and extracts avc1.42E01F with exact SPS/PPS", () => {
    const mixed = concatBytes(START3, SAMPLE_SPS, START4, SAMPLE_PPS, START3, SAMPLE_IDR);
    const nalus = splitAnnexBNalus(mixed);
    expect(nalus).toHaveLength(3);
    expect(nalus[0]).toEqual(SAMPLE_SPS);
    expect(nalus[1]).toEqual(SAMPLE_PPS);
    expect(nalus[2]).toEqual(SAMPLE_IDR);

    const parsed = parseAvcCodecFromAnnexB(SAMPLE_ANNEX_B_IDR);
    expect(parsed).not.toBeNull();
    expect(parsed?.codec).toBe("avc1.42E01F");
    expect(parsed?.sps).toEqual(SAMPLE_SPS);
    expect(parsed?.pps).toEqual(SAMPLE_PPS);

    expect(parseAvcCodecFromAnnexB(SAMPLE_ANNEX_B_DELTA)).toBeNull();
  });

  it("builds valid ftyp+moov init segment with avcC and moof+mdat media segments with sync/delta flags", () => {
    const muxer = new Fmp4H264Muxer(90000);
    const init = muxer.buildInitSegment(SAMPLE_SPS, SAMPLE_PPS, 1280, 720);
    const topInit = readBoxes(init);
    expect(topInit.map((b) => b.type)).toEqual(["ftyp", "moov"]);

    // Verify avcC inside moov/trak/mdia/minf/stbl/stsd/avc1
    const moov = findBox(topInit, "moov");
    const moovChildren = readBoxes(init, moov.payloadStart, moov.payloadEnd);
    const trak = findBox(moovChildren, "trak");
    const mdia = findBox(readBoxes(init, trak.payloadStart, trak.payloadEnd), "mdia");
    const minf = findBox(readBoxes(init, mdia.payloadStart, mdia.payloadEnd), "minf");
    const stbl = findBox(readBoxes(init, minf.payloadStart, minf.payloadEnd), "stbl");
    const stsd = findBox(readBoxes(init, stbl.payloadStart, stbl.payloadEnd), "stsd");
    // stsd is FullBox (4 bytes version/flags + 4 bytes entry_count)
    const stsdEntries = readBoxes(init, stsd.payloadStart + 8, stsd.payloadEnd);
    const avc1 = findBox(stsdEntries, "avc1");
    // VisualSampleEntry has 78 bytes of fields after box header before child boxes
    const avc1Children = readBoxes(init, avc1.payloadStart + 78, avc1.payloadEnd);
    const avcC = findBox(avc1Children, "avcC");
    const avcCBytes = init.subarray(avcC.payloadStart, avcC.payloadEnd);
    const avcCView = new DataView(avcCBytes.buffer, avcCBytes.byteOffset, avcCBytes.byteLength);

    expect(avcCBytes[0]).toBe(1); // configurationVersion
    expect(avcCBytes[1]).toBe(SAMPLE_SPS[1]);
    expect(avcCBytes[2]).toBe(SAMPLE_SPS[2]);
    expect(avcCBytes[3]).toBe(SAMPLE_SPS[3]);
    expect(avcCBytes[4]).toBe(0xff); // 4-byte NAL lengths
    expect(avcCBytes[5]).toBe(0xe1); // 1 SPS
    const spsLen = avcCView.getUint16(6, false);
    expect(spsLen).toBe(SAMPLE_SPS.byteLength);
    expect(avcCBytes.subarray(8, 8 + spsLen)).toEqual(SAMPLE_SPS);
    const ppsCountOffset = 8 + spsLen;
    expect(avcCBytes[ppsCountOffset]).toBe(1);
    const ppsLen = avcCView.getUint16(ppsCountOffset + 1, false);
    expect(ppsLen).toBe(SAMPLE_PPS.byteLength);
    expect(avcCBytes.subarray(ppsCountOffset + 3, ppsCountOffset + 3 + ppsLen)).toEqual(SAMPLE_PPS);

    // Build IDR media segment (passing SPS/PPS/IDR verifies non-VCL 7/8 are stripped from mdat)
    const keySeg = muxer.buildMediaSegment([SAMPLE_SPS, SAMPLE_PPS, SAMPLE_IDR], true, 1500);
    const keyTop = readBoxes(keySeg);
    expect(keyTop.map((b) => b.type)).toEqual(["moof", "mdat"]);
    const keyMoof = findBox(keyTop, "moof");
    const keyMdat = findBox(keyTop, "mdat");
    const keyMoofChildren = readBoxes(keySeg, keyMoof.payloadStart, keyMoof.payloadEnd);
    const keyMfhd = findBox(keyMoofChildren, "mfhd");
    const keyTraf = findBox(keyMoofChildren, "traf");
    const keyTrafChildren = readBoxes(keySeg, keyTraf.payloadStart, keyTraf.payloadEnd);
    const keyTfhd = findBox(keyTrafChildren, "tfhd");
    const keyTfdt = findBox(keyTrafChildren, "tfdt");
    const keyTrun = findBox(keyTrafChildren, "trun");

    const keyView = new DataView(keySeg.buffer, keySeg.byteOffset, keySeg.byteLength);
    expect(keyView.getUint32(keyMfhd.payloadStart + 4, false)).toBe(1); // sequenceNumber
    expect(keyView.getUint32(keyTfhd.payloadStart, false) & 0x020000).toBe(0x020000); // default-base-is-moof
    expect(keyView.getUint8(keyTfdt.payloadStart)).toBe(1); // version 1 64-bit tfdt
    expect(keyView.getBigUint64(keyTfdt.payloadStart + 4, false)).toBe(0n);

    const keyDataOffset = keyView.getUint32(keyTrun.payloadStart + 8, false);
    const keySampleDur = keyView.getUint32(keyTrun.payloadStart + 12, false);
    const keySampleSize = keyView.getUint32(keyTrun.payloadStart + 16, false);
    const keySampleFlags = keyView.getUint32(keyTrun.payloadStart + 20, false);
    expect(keyDataOffset).toBe(keyMoof.size + 8);
    expect(keySampleDur).toBe(1500);
    expect(keySampleSize).toBe(4 + SAMPLE_IDR.byteLength);
    expect(keySampleFlags).toBe(0x02000000); // IDR sync flag

    const keyMdatPayload = keySeg.subarray(keyMdat.payloadStart, keyMdat.payloadEnd);
    expect(new DataView(keyMdatPayload.buffer, keyMdatPayload.byteOffset, keyMdatPayload.byteLength).getUint32(0, false)).toBe(
      SAMPLE_IDR.byteLength,
    );
    expect(keyMdatPayload.subarray(4)).toEqual(SAMPLE_IDR);

    // Build Delta media segment
    const deltaSeg = muxer.buildMediaSegment([SAMPLE_DELTA], false, 1500);
    const deltaTop = readBoxes(deltaSeg);
    const deltaMoof = findBox(deltaTop, "moof");
    const deltaTraf = findBox(readBoxes(deltaSeg, deltaMoof.payloadStart, deltaMoof.payloadEnd), "traf");
    const deltaTrafChildren = readBoxes(deltaSeg, deltaTraf.payloadStart, deltaTraf.payloadEnd);
    const deltaMfhd = findBox(readBoxes(deltaSeg, deltaMoof.payloadStart, deltaMoof.payloadEnd), "mfhd");
    const deltaTfdt = findBox(deltaTrafChildren, "tfdt");
    const deltaTrun = findBox(deltaTrafChildren, "trun");
    const deltaView = new DataView(deltaSeg.buffer, deltaSeg.byteOffset, deltaSeg.byteLength);

    expect(deltaView.getUint32(deltaMfhd.payloadStart + 4, false)).toBe(2);
    expect(deltaView.getBigUint64(deltaTfdt.payloadStart + 4, false)).toBe(1500n);
    expect(deltaView.getUint32(deltaTrun.payloadStart + 20, false)).toBe(0x01010000); // delta non-sync flag
  });

  it("appends mandatory 4-byte avcC extension for High Profile (profile_idc=100) and omits it for Baseline (0x42)", () => {
    const muxer = new Fmp4H264Muxer(90000);
    const extractAvcC = (sps: Uint8Array, pps: Uint8Array) => {
      const init = muxer.buildInitSegment(sps, pps, 1280, 720);
      const topInit = readBoxes(init);
      const moov = findBox(topInit, "moov");
      const trak = findBox(readBoxes(init, moov.payloadStart, moov.payloadEnd), "trak");
      const mdia = findBox(readBoxes(init, trak.payloadStart, trak.payloadEnd), "mdia");
      const minf = findBox(readBoxes(init, mdia.payloadStart, mdia.payloadEnd), "minf");
      const stbl = findBox(readBoxes(init, minf.payloadStart, minf.payloadEnd), "stbl");
      const stsd = findBox(readBoxes(init, stbl.payloadStart, stbl.payloadEnd), "stsd");
      const avc1 = findBox(readBoxes(init, stsd.payloadStart + 8, stsd.payloadEnd), "avc1");
      const avcC = findBox(readBoxes(init, avc1.payloadStart + 78, avc1.payloadEnd), "avcC");
      return init.subarray(avcC.payloadStart, avcC.payloadEnd);
    };

    const baselineBytes = extractAvcC(SAMPLE_SPS, SAMPLE_PPS);
    const expectedBaseLen = 6 + 2 + SAMPLE_SPS.byteLength + 1 + 2 + SAMPLE_PPS.byteLength;
    expect(baselineBytes.byteLength).toBe(expectedBaseLen);

    const highSps = new Uint8Array([0x67, 0x64, 0x00, 0x28, 0xac, 0xd9, 0x40, 0x50]);
    const highBytes = extractAvcC(highSps, SAMPLE_PPS);
    const expectedHighBaseLen = 6 + 2 + highSps.byteLength + 1 + 2 + SAMPLE_PPS.byteLength;
    expect(highBytes.byteLength).toBe(expectedHighBaseLen + 4);
    expect(Array.from(highBytes.subarray(expectedHighBaseLen))).toEqual([
      0xfd,
      0xf8,
      0xf8,
      0x00,
    ]);
  });
});

describe("UnityWebCodecsDecoder", () => {
  it("ignores leading delta frames, configures avc annexb with extracted codec, and drops stale VideoFrames", () => {
    const configureSpy = vi.fn();
    const decodeSpy = vi.fn();
    const closeSpy = vi.fn();
    const resetSpy = vi.fn();
    let capturedOutput: ((frame: VideoFrame) => void) | null = null;

    class MockVideoDecoder {
      state = "unconfigured";
      constructor(init: { output: (frame: VideoFrame) => void }) {
        capturedOutput = init.output;
      }
      configure(config: Record<string, unknown>) {
        this.state = "configured";
        configureSpy(config);
      }
      decode(chunk: unknown) {
        decodeSpy(chunk);
      }
      reset() {
        this.state = "unconfigured";
        resetSpy();
      }
      close() {
        this.state = "closed";
        closeSpy();
      }
    }

    class MockEncodedVideoChunk {
      type: string;
      timestamp: number;
      data: Uint8Array;
      constructor(init: { type: string; timestamp: number; data: Uint8Array }) {
        this.type = init.type;
        this.timestamp = init.timestamp;
        this.data = init.data;
      }
    }

    const rafCallbacks: FrameRequestCallback[] = [];
    vi.stubGlobal("VideoDecoder", MockVideoDecoder);
    vi.stubGlobal("EncodedVideoChunk", MockEncodedVideoChunk);
    vi.stubGlobal("requestAnimationFrame", vi.fn((cb: FrameRequestCallback) => {
      rafCallbacks.push(cb);
      return rafCallbacks.length;
    }));
    vi.stubGlobal("cancelAnimationFrame", vi.fn());

    const { canvas, drawImage } = createMockCanvas();
    const decoder = new UnityWebCodecsDecoder({ canvas });

    // Leading delta before first IDR must be ignored
    expect(
      decoder.pushFrame({
        payload: SAMPLE_ANNEX_B_DELTA,
        width: 1280,
        height: 720,
        keyframe: false,
      }),
    ).toBe(false);
    expect(configureSpy).not.toHaveBeenCalled();
    expect(decodeSpy).not.toHaveBeenCalled();

    // First IDR with SPS/PPS configures and decodes
    expect(
      decoder.pushFrame({
        payload: SAMPLE_ANNEX_B_IDR,
        width: 1280,
        height: 720,
        keyframe: true,
      }),
    ).toBe(true);
    expect(configureSpy).toHaveBeenCalledTimes(1);
    expect(configureSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        codec: "avc1.42E01F",
        codedWidth: 1280,
        codedHeight: 720,
        hardwareAcceleration: "prefer-hardware",
        avc: { format: "annexb" },
      }),
    );
    expect(decodeSpy).toHaveBeenCalledTimes(1);

    // Subsequent delta now decodes
    expect(
      decoder.pushFrame({
        payload: SAMPLE_ANNEX_B_DELTA,
        width: 1280,
        height: 720,
        keyframe: false,
      }),
    ).toBe(true);
    expect(decodeSpy).toHaveBeenCalledTimes(2);

    // Two decoded frames arrive before rAF fires -> first must be closed immediately
    const frame1 = {
      displayWidth: 1280,
      displayHeight: 720,
      codedWidth: 1280,
      codedHeight: 720,
      close: vi.fn(),
    } as unknown as VideoFrame;
    const frame2 = {
      displayWidth: 1280,
      displayHeight: 720,
      codedWidth: 1280,
      codedHeight: 720,
      close: vi.fn(),
    } as unknown as VideoFrame;

    capturedOutput!(frame1);
    expect(frame1.close).not.toHaveBeenCalled();
    capturedOutput!(frame2);
    expect(frame1.close).toHaveBeenCalledTimes(1);
    expect(frame2.close).not.toHaveBeenCalled();

    // rAF paints only frame2 and closes it
    expect(rafCallbacks).toHaveLength(1);
    rafCallbacks[0](16);
    expect(drawImage).toHaveBeenCalledTimes(1);
    expect(drawImage).toHaveBeenCalledWith(frame2, 0, 0, 1280, 720);
    expect(frame2.close).toHaveBeenCalledTimes(1);

    decoder.dispose();
    expect(closeSpy).toHaveBeenCalledTimes(1);
  });

  it("cleans up when configure throws and closes stale callbacks from a replaced decoder", () => {
    const instances: Array<{
      state: string;
      output: (frame: VideoFrame) => void;
      error: (err: unknown) => void;
      close: ReturnType<typeof vi.fn>;
    }> = [];
    let shouldThrowOnConfigure = true;

    class FlakyVideoDecoder {
      state = "unconfigured";
      output: (frame: VideoFrame) => void;
      error: (err: unknown) => void;
      close = vi.fn(() => {
        this.state = "closed";
      });
      constructor(init: { output: (frame: VideoFrame) => void; error: (err: unknown) => void }) {
        this.output = init.output;
        this.error = init.error;
        instances.push(this);
      }
      configure() {
        if (shouldThrowOnConfigure) {
          throw new Error("hardware decoder unavailable");
        }
        this.state = "configured";
      }
      decode() {
        // noop
      }
      reset() {
        this.state = "unconfigured";
      }
    }

    class MockEncodedVideoChunk {
      constructor(_init: { type: string; timestamp: number; data: Uint8Array }) {}
    }

    vi.stubGlobal("VideoDecoder", FlakyVideoDecoder);
    vi.stubGlobal("EncodedVideoChunk", MockEncodedVideoChunk);
    vi.stubGlobal("requestAnimationFrame", vi.fn(() => 1));
    vi.stubGlobal("cancelAnimationFrame", vi.fn());

    const onError = vi.fn();
    const onNeedKeyframe = vi.fn();
    const { canvas, drawImage } = createMockCanvas();
    const decoder = new UnityWebCodecsDecoder({ canvas, onError, onNeedKeyframe });

    // configure() throw must close the newly created instance and keep waiting for keyframe
    expect(
      decoder.pushFrame({
        payload: SAMPLE_ANNEX_B_IDR,
        width: 1280,
        height: 720,
        keyframe: true,
      }),
    ).toBe(false);
    expect(instances).toHaveLength(1);
    expect(instances[0].close).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onNeedKeyframe).toHaveBeenCalledTimes(1);
    expect(
      decoder.pushFrame({
        payload: SAMPLE_ANNEX_B_DELTA,
        width: 1280,
        height: 720,
        keyframe: false,
      }),
    ).toBe(false);

    // Recover with decoder #2, then replace it with decoder #3 via dimension change
    shouldThrowOnConfigure = false;
    onError.mockClear();
    onNeedKeyframe.mockClear();
    expect(
      decoder.pushFrame({
        payload: SAMPLE_ANNEX_B_IDR,
        width: 1280,
        height: 720,
        keyframe: true,
      }),
    ).toBe(true);
    expect(
      decoder.pushFrame({
        payload: SAMPLE_ANNEX_B_IDR,
        width: 1920,
        height: 1080,
        keyframe: true,
      }),
    ).toBe(true);
    expect(instances).toHaveLength(3);

    // Stale output/error from decoder #2 must close the VideoFrame and be ignored
    const staleFrame = {
      displayWidth: 1280,
      displayHeight: 720,
      codedWidth: 1280,
      codedHeight: 720,
      close: vi.fn(),
    } as unknown as VideoFrame;
    instances[1].output(staleFrame);
    instances[1].error(new Error("late stale error"));
    expect(staleFrame.close).toHaveBeenCalledTimes(1);
    expect(drawImage).not.toHaveBeenCalled();
    expect(onError).not.toHaveBeenCalled();
    expect(onNeedKeyframe).not.toHaveBeenCalled();

    decoder.dispose();
  });
});

describe("UnityMseH264Decoder", () => {
  it("appends init and media segments sequentially, chases live edge, trims >5s behind, and revokes ObjectURL", () => {
    let bufferedStart = 0;
    let bufferedEnd = 0;
    const appended: Uint8Array[] = [];
    const removeCalls: Array<[number, number]> = [];
    let overlapDetected = false;
    const sbListeners = new Map<string, Array<() => void>>();

    const mockSourceBuffer = {
      updating: false,
      mode: "segments",
      get buffered() {
        return {
          length: bufferedEnd > bufferedStart ? 1 : 0,
          start: () => bufferedStart,
          end: () => bufferedEnd,
        };
      },
      addEventListener(type: string, cb: () => void) {
        const list = sbListeners.get(type) ?? [];
        list.push(cb);
        sbListeners.set(type, list);
      },
      removeEventListener(type: string, cb: () => void) {
        const list = sbListeners.get(type) ?? [];
        sbListeners.set(type, list.filter((fn) => fn !== cb));
      },
      appendBuffer(data: BufferSource) {
        if (this.updating) {
          overlapDetected = true;
          throw new Error("appendBuffer called while updating === true");
        }
        this.updating = true;
        const view = data instanceof ArrayBuffer ? new Uint8Array(data) : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
        appended.push(view.slice());
      },
      remove(start: number, end: number) {
        if (this.updating) {
          overlapDetected = true;
          throw new Error("remove called while updating === true");
        }
        this.updating = true;
        removeCalls.push([start, end]);
        bufferedStart = end;
      },
    };

    const emitSb = (type: string) => {
      mockSourceBuffer.updating = false;
      for (const cb of [...(sbListeners.get(type) ?? [])]) {
        cb();
      }
    };

    const msListeners = new Map<string, Array<() => void>>();
    const addSourceBuffer = vi.fn((_mime: string) => mockSourceBuffer);
    const removeSourceBuffer = vi.fn();
    const endOfStream = vi.fn();

    class MockMediaSource {
      static isTypeSupported(mime: string) {
        return mime.includes("avc1.");
      }
      readyState = "closed";
      addEventListener(type: string, cb: () => void) {
        const list = msListeners.get(type) ?? [];
        list.push(cb);
        msListeners.set(type, list);
      }
      removeEventListener(type: string, cb: () => void) {
        const list = msListeners.get(type) ?? [];
        msListeners.set(type, list.filter((fn) => fn !== cb));
      }
      addSourceBuffer(mime: string) {
        return addSourceBuffer(mime);
      }
      removeSourceBuffer(sb: unknown) {
        removeSourceBuffer(sb);
      }
      endOfStream() {
        this.readyState = "ended";
        endOfStream();
      }
      __open() {
        this.readyState = "open";
        for (const cb of [...(msListeners.get("sourceopen") ?? [])]) {
          cb();
        }
      }
    }

    let createdMs: MockMediaSource | null = null;
    const createObjectURL = vi.fn((ms: MediaSource) => {
      createdMs = ms as unknown as MockMediaSource;
      return "blob:mock-mse-url";
    });
    const revokeObjectURL = vi.fn();

    vi.stubGlobal("MediaSource", MockMediaSource);
    vi.stubGlobal("URL", { createObjectURL, revokeObjectURL });

    const caps = detectBrowserH264DecodeCapabilities();
    expect(caps.supportsMseH264).toBe(true);

    const video = {
      src: "",
      currentTime: 0,
      removeAttribute(this: { src: string }, name: string) {
        if (name === "src") this.src = "";
      },
    } as unknown as HTMLVideoElement;

    const decoder = new UnityMseH264Decoder({ video });

    // Push IDR + delta before sourceopen -> queued cleanly
    expect(
      decoder.pushFrame({
        payload: SAMPLE_ANNEX_B_IDR,
        width: 1280,
        height: 720,
        keyframe: true,
      }),
    ).toBe(true);
    expect(
      decoder.pushFrame({
        payload: SAMPLE_ANNEX_B_DELTA,
        width: 1280,
        height: 720,
        keyframe: false,
      }),
    ).toBe(true);

    expect(createObjectURL).toHaveBeenCalledTimes(1);
    expect(video.src).toBe("blob:mock-mse-url");
    expect(appended).toHaveLength(0);

    // Open MediaSource -> init segment appended first
    createdMs!.__open();
    expect(addSourceBuffer).toHaveBeenCalledWith('video/mp4; codecs="avc1.42E01F"');
    expect(appended).toHaveLength(1);
    expect(readBoxes(appended[0]).map((b) => b.type)).toEqual(["ftyp", "moov"]);

    // While init is updating, push another delta -> must NOT overlap
    decoder.pushFrame({
      payload: SAMPLE_ANNEX_B_DELTA,
      width: 1280,
      height: 720,
      keyframe: false,
    });
    expect(appended).toHaveLength(1);
    expect(overlapDetected).toBe(false);

    // Complete init append -> first media segment (IDR) appends
    emitSb("updateend");
    expect(appended).toHaveLength(2);
    expect(readBoxes(appended[1]).map((b) => b.type)).toEqual(["moof", "mdat"]);

    // Simulate > 0.25s live-edge lag and > 5s buffered range
    bufferedStart = 0;
    bufferedEnd = 8.0;
    video.currentTime = 7.0;
    emitSb("updateend");

    // Must chase live edge forward (end - currentTime <= 0.25) and trim old range > 5s behind
    expect(video.currentTime).toBeGreaterThan(7.75);
    expect(removeCalls.length).toBeGreaterThanOrEqual(1);
    expect(removeCalls[0][0]).toBe(0);
    expect(removeCalls[0][1]).toBeCloseTo(3.0, 2);

    // After trim updateend finishes, remaining queued media segment appends
    emitSb("updateend");
    expect(appended).toHaveLength(3);
    expect(overlapDetected).toBe(false);

    decoder.dispose();
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:mock-mse-url");
  });

  it("prevents remove() GOP-snap starvation, requests keyframe on delta drop, and flushes SPS/PPS-only init", () => {
    const createHarness = (opts: { snapRemoveNoOp?: boolean; maxQueueLength?: number } = {}) => {
      let bufferedStart = 0;
      let bufferedEnd = 0;
      const appended: Uint8Array[] = [];
      const removeCalls: Array<[number, number]> = [];
      const sbListeners = new Map<string, Array<() => void>>();

      const sb = {
        updating: false,
        mode: "segments",
        get buffered() {
          return {
            length: bufferedEnd > bufferedStart ? 1 : 0,
            start: () => bufferedStart,
            end: () => bufferedEnd,
          };
        },
        addEventListener(type: string, cb: () => void) {
          const list = sbListeners.get(type) ?? [];
          list.push(cb);
          sbListeners.set(type, list);
        },
        removeEventListener(type: string, cb: () => void) {
          const list = sbListeners.get(type) ?? [];
          sbListeners.set(type, list.filter((fn) => fn !== cb));
        },
        appendBuffer(data: BufferSource) {
          this.updating = true;
          const view =
            data instanceof ArrayBuffer
              ? new Uint8Array(data)
              : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
          appended.push(view.slice());
        },
        remove(start: number, end: number) {
          this.updating = true;
          removeCalls.push([start, end]);
          if (!opts.snapRemoveNoOp) {
            bufferedStart = end;
          }
        },
      };

      const msListeners = new Map<string, Array<() => void>>();
      class LocalMediaSource {
        static isTypeSupported(mime: string) {
          return mime.includes("avc1.");
        }
        readyState = "closed";
        addEventListener(type: string, cb: () => void) {
          const list = msListeners.get(type) ?? [];
          list.push(cb);
          msListeners.set(type, list);
        }
        removeEventListener(type: string, cb: () => void) {
          const list = msListeners.get(type) ?? [];
          msListeners.set(type, list.filter((fn) => fn !== cb));
        }
        addSourceBuffer() {
          return sb;
        }
        removeSourceBuffer() {}
        endOfStream() {
          this.readyState = "ended";
        }
        open() {
          this.readyState = "open";
          for (const cb of [...(msListeners.get("sourceopen") ?? [])]) {
            cb();
          }
        }
      }

      let createdMs: LocalMediaSource | null = null;
      vi.stubGlobal("MediaSource", LocalMediaSource);
      vi.stubGlobal("URL", {
        createObjectURL: vi.fn((ms: MediaSource) => {
          createdMs = ms as unknown as LocalMediaSource;
          return "blob:mock-mse-edge";
        }),
        revokeObjectURL: vi.fn(),
      });

      const video = {
        src: "",
        currentTime: 0,
        removeAttribute(this: { src: string }, name: string) {
          if (name === "src") this.src = "";
        },
      } as unknown as HTMLVideoElement;

      const onNeedKeyframe = vi.fn();
      const decoder = new UnityMseH264Decoder({
        video,
        maxQueueLength: opts.maxQueueLength ?? 8,
        onNeedKeyframe,
      });

      const emitUpdateEnd = () => {
        sb.updating = false;
        for (const cb of [...(sbListeners.get("updateend") ?? [])]) {
          cb();
        }
      };

      return {
        decoder,
        onNeedKeyframe,
        appended,
        removeCalls,
        open: () => createdMs!.open(),
        emitUpdateEnd,
        setBuffered: (start: number, end: number) => {
          bufferedStart = start;
          bufferedEnd = end;
        },
      };
    };

    // 1) GOP-snap remove() starvation guard: remove leaves start=0, next updateend MUST flush queue
    const h1 = createHarness({ snapRemoveNoOp: true });
    h1.decoder.pushFrame({ payload: SAMPLE_ANNEX_B_IDR, width: 1280, height: 720, keyframe: true });
    h1.decoder.pushFrame({ payload: SAMPLE_ANNEX_B_DELTA, width: 1280, height: 720, keyframe: false });
    h1.open();
    expect(h1.appended).toHaveLength(1);
    h1.setBuffered(0, 8.0);
    h1.emitUpdateEnd(); // attempts remove(0, 3.0) which leaves start=0
    expect(h1.removeCalls).toHaveLength(1);
    h1.emitUpdateEnd(); // must NOT call remove again; must flush queued IDR
    expect(h1.removeCalls).toHaveLength(1);
    expect(h1.appended).toHaveLength(2);
    // Once buffer end advances by >= 1.0s, trimming retries
    h1.setBuffered(0, 9.0);
    h1.emitUpdateEnd();
    expect(h1.removeCalls).toHaveLength(2);
    h1.decoder.dispose();

    // 2) Backpressure delta drop invokes onNeedKeyframe
    const h2 = createHarness({ maxQueueLength: 3 });
    h2.decoder.pushFrame({ payload: SAMPLE_ANNEX_B_IDR, width: 1280, height: 720, keyframe: true });
    h2.open(); // init appended (updating=true), queue holds [idr]
    h2.decoder.pushFrame({ payload: SAMPLE_ANNEX_B_DELTA, width: 1280, height: 720, keyframe: false });
    h2.decoder.pushFrame({ payload: SAMPLE_ANNEX_B_DELTA, width: 1280, height: 720, keyframe: false });
    expect(h2.onNeedKeyframe).not.toHaveBeenCalled();
    h2.decoder.pushFrame({ payload: SAMPLE_ANNEX_B_DELTA, width: 1280, height: 720, keyframe: false });
    expect(h2.onNeedKeyframe).toHaveBeenCalledTimes(1);
    h2.decoder.dispose();

    // 3) SPS/PPS-only keyframe flushes init segment but stays waitingForKeyframe until real IDR VCL
    const h3 = createHarness();
    const spsPpsOnly = concatBytes(START4, SAMPLE_SPS, START4, SAMPLE_PPS);
    expect(
      h3.decoder.pushFrame({ payload: spsPpsOnly, width: 1280, height: 720, keyframe: true }),
    ).toBe(false);
    h3.open();
    expect(h3.appended).toHaveLength(1);
    expect(readBoxes(h3.appended[0]).map((b) => b.type)).toEqual(["ftyp", "moov"]);
    h3.emitUpdateEnd();
    // Delta must still be rejected until a real VCL IDR arrives
    expect(
      h3.decoder.pushFrame({
        payload: SAMPLE_ANNEX_B_DELTA,
        width: 1280,
        height: 720,
        keyframe: false,
      }),
    ).toBe(false);
    expect(h3.appended).toHaveLength(1);
    // Real VCL IDR unlocks streaming
    expect(
      h3.decoder.pushFrame({
        payload: concatBytes(START4, SAMPLE_IDR),
        width: 1280,
        height: 720,
        keyframe: true,
      }),
    ).toBe(true);
    expect(h3.appended).toHaveLength(2);
    expect(readBoxes(h3.appended[1]).map((b) => b.type)).toEqual(["moof", "mdat"]);
    h3.emitUpdateEnd();
    expect(
      h3.decoder.pushFrame({
        payload: SAMPLE_ANNEX_B_DELTA,
        width: 1280,
        height: 720,
        keyframe: false,
      }),
    ).toBe(true);
    expect(h3.appended).toHaveLength(3);
    h3.decoder.dispose();
  });

  it("resets decoder state and invokes onNeedKeyframe when addSourceBuffer or init appendBuffer throws", () => {
    const createFailingHarness = (opts: { failAdd?: boolean; failInitAppend?: boolean }) => {
      let addThrows = Boolean(opts.failAdd);
      let initAppendThrows = Boolean(opts.failInitAppend);
      const appended: Uint8Array[] = [];
      const sbListeners = new Map<string, Array<() => void>>();

      const sb = {
        updating: false,
        mode: "segments",
        buffered: { length: 0, start: () => 0, end: () => 0 },
        addEventListener(type: string, cb: () => void) {
          const list = sbListeners.get(type) ?? [];
          list.push(cb);
          sbListeners.set(type, list);
        },
        removeEventListener(type: string, cb: () => void) {
          const list = sbListeners.get(type) ?? [];
          sbListeners.set(type, list.filter((fn) => fn !== cb));
        },
        appendBuffer(data: BufferSource) {
          if (initAppendThrows) {
            initAppendThrows = false;
            throw new Error("init append failed");
          }
          this.updating = true;
          const view =
            data instanceof ArrayBuffer
              ? new Uint8Array(data)
              : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
          appended.push(view.slice());
        },
        remove() {},
      };

      const msListeners = new Map<string, Array<() => void>>();
      class LocalMediaSource {
        readyState = "closed";
        addEventListener(type: string, cb: () => void) {
          const list = msListeners.get(type) ?? [];
          list.push(cb);
          msListeners.set(type, list);
        }
        removeEventListener(type: string, cb: () => void) {
          const list = msListeners.get(type) ?? [];
          msListeners.set(type, list.filter((fn) => fn !== cb));
        }
        addSourceBuffer() {
          if (addThrows) {
            addThrows = false;
            throw new Error("addSourceBuffer failed");
          }
          return sb;
        }
        removeSourceBuffer() {}
        endOfStream() {
          this.readyState = "ended";
        }
        open() {
          this.readyState = "open";
          for (const cb of [...(msListeners.get("sourceopen") ?? [])]) {
            cb();
          }
        }
      }

      let createdMs: LocalMediaSource | null = null;
      vi.stubGlobal("MediaSource", LocalMediaSource);
      vi.stubGlobal("URL", {
        createObjectURL: vi.fn((ms: MediaSource) => {
          createdMs = ms as unknown as LocalMediaSource;
          return "blob:mock-mse-fail";
        }),
        revokeObjectURL: vi.fn(),
      });

      const video = {
        src: "",
        currentTime: 0,
        removeAttribute(this: { src: string }, name: string) {
          if (name === "src") this.src = "";
        },
      } as unknown as HTMLVideoElement;
      const onError = vi.fn();
      const onNeedKeyframe = vi.fn();
      const decoder = new UnityMseH264Decoder({ video, onError, onNeedKeyframe });
      return {
        decoder,
        appended,
        onError,
        onNeedKeyframe,
        open: () => createdMs!.open(),
        emitUpdateEnd: () => {
          sb.updating = false;
          for (const cb of [...(sbListeners.get("updateend") ?? [])]) cb();
        },
      };
    };

    // Case 1: addSourceBuffer throws -> resets state, invokes onNeedKeyframe, ignores delta, recovers on next IDR
    const hAdd = createFailingHarness({ failAdd: true });
    hAdd.decoder.pushFrame({ payload: SAMPLE_ANNEX_B_IDR, width: 1280, height: 720, keyframe: true });
    hAdd.open();
    expect(hAdd.onError).toHaveBeenCalledTimes(1);
    expect(hAdd.onNeedKeyframe).toHaveBeenCalledTimes(1);
    expect(
      hAdd.decoder.pushFrame({ payload: SAMPLE_ANNEX_B_DELTA, width: 1280, height: 720, keyframe: false }),
    ).toBe(false);
    expect(hAdd.appended).toHaveLength(0);
    expect(
      hAdd.decoder.pushFrame({ payload: SAMPLE_ANNEX_B_IDR, width: 1280, height: 720, keyframe: true }),
    ).toBe(true);
    expect(hAdd.appended).toHaveLength(1);
    expect(readBoxes(hAdd.appended[0]).map((b) => b.type)).toEqual(["ftyp", "moov"]);
    hAdd.emitUpdateEnd();
    expect(hAdd.appended).toHaveLength(2);
    hAdd.decoder.dispose();

    // Case 2: init appendBuffer throws -> resets state, invokes onNeedKeyframe, ignores delta, recovers on next IDR
    const hInit = createFailingHarness({ failInitAppend: true });
    hInit.decoder.pushFrame({ payload: SAMPLE_ANNEX_B_IDR, width: 1280, height: 720, keyframe: true });
    hInit.open();
    expect(hInit.onError).toHaveBeenCalledTimes(1);
    expect(hInit.onNeedKeyframe).toHaveBeenCalledTimes(1);
    expect(
      hInit.decoder.pushFrame({ payload: SAMPLE_ANNEX_B_DELTA, width: 1280, height: 720, keyframe: false }),
    ).toBe(false);
    expect(hInit.appended).toHaveLength(0);
    expect(
      hInit.decoder.pushFrame({ payload: SAMPLE_ANNEX_B_IDR, width: 1280, height: 720, keyframe: true }),
    ).toBe(true);
    expect(hInit.appended).toHaveLength(1);
    expect(readBoxes(hInit.appended[0]).map((b) => b.type)).toEqual(["ftyp", "moov"]);
    hInit.emitUpdateEnd();
    expect(hInit.appended).toHaveLength(2);
    hInit.decoder.dispose();
  });
});

describe("UnityBinaryJpegDecoder", () => {
  it("coalesces rapid JPEG frames while createImageBitmap is in-flight and closes every bitmap", async () => {
    const deferreds: Array<ReturnType<typeof createDeferred<ImageBitmap>>> = [];
    const createImageBitmapSpy = vi.fn(() => {
      const d = createDeferred<ImageBitmap>();
      deferreds.push(d);
      return d.promise;
    });
    vi.stubGlobal("createImageBitmap", createImageBitmapSpy);

    const { canvas, drawImage } = createMockCanvas();
    const decoder = new UnityBinaryJpegDecoder({ canvas });

    const f1 = new Uint8Array([0xff, 0xd8, 0x01, 0xff, 0xd9]);
    const f2 = new Uint8Array([0xff, 0xd8, 0x02, 0xff, 0xd9]);
    const f3 = new Uint8Array([0xff, 0xd8, 0x03, 0xff, 0xd9]);

    decoder.pushFrame({ payload: f1, width: 640, height: 360 });
    decoder.pushFrame({ payload: f2, width: 640, height: 360 });
    decoder.pushFrame({ payload: f3, width: 640, height: 360 });

    // Only f1 should be decoding while in-flight
    expect(createImageBitmapSpy).toHaveBeenCalledTimes(1);

    const bmp1 = { width: 640, height: 360, close: vi.fn() } as unknown as ImageBitmap;
    deferreds[0].resolve(bmp1);
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();

    expect(drawImage).toHaveBeenCalledTimes(1);
    expect(drawImage).toHaveBeenCalledWith(bmp1, 0, 0, 640, 360);
    expect(bmp1.close).toHaveBeenCalledTimes(1);

    // f2 must have been dropped; only f3 starts decoding next
    expect(createImageBitmapSpy).toHaveBeenCalledTimes(2);
    const bmp3 = { width: 640, height: 360, close: vi.fn() } as unknown as ImageBitmap;
    deferreds[1].resolve(bmp3);
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();

    expect(drawImage).toHaveBeenCalledTimes(2);
    expect(drawImage).toHaveBeenCalledWith(bmp3, 0, 0, 640, 360);
    expect(bmp3.close).toHaveBeenCalledTimes(1);

    decoder.dispose();
  });
});

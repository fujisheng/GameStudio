/**
 * Pure, zero-dependency H.264 Annex-B parser and ISO-BMFF fragmented MP4 (fMP4) muxer
 * for plain-HTTP LAN / non-WebCodecs MSE live preview playback.
 */

const H264_NAL_SPS = 7;
const H264_NAL_PPS = 8;
const H264_NAL_AUD = 9;

const IDENTITY_MATRIX = new Uint8Array([
  0x00, 0x01, 0x00, 0x00,
  0x00, 0x00, 0x00, 0x00,
  0x00, 0x00, 0x00, 0x00,
  0x00, 0x00, 0x00, 0x00,
  0x00, 0x01, 0x00, 0x00,
  0x00, 0x00, 0x00, 0x00,
  0x00, 0x00, 0x00, 0x00,
  0x00, 0x00, 0x00, 0x00,
  0x40, 0x00, 0x00, 0x00,
]);

const VIDEO_HANDLER_NAME = new Uint8Array([
  0x56, 0x69, 0x64, 0x65, 0x6f, 0x48, 0x61, 0x6e, 0x64, 0x6c, 0x65, 0x72, 0x00,
]); // "VideoHandler\0"

function toHex2(value: number): string {
  return value.toString(16).toUpperCase().padStart(2, "0");
}

function concatBytes(...chunks: Uint8Array[]): Uint8Array<ArrayBuffer> {
  let total = 0;
  for (const chunk of chunks) {
    total += chunk.byteLength;
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

function ascii4(tag: string): Uint8Array {
  return new Uint8Array([
    tag.charCodeAt(0) & 0xff,
    tag.charCodeAt(1) & 0xff,
    tag.charCodeAt(2) & 0xff,
    tag.charCodeAt(3) & 0xff,
  ]);
}

function u16be(value: number): Uint8Array {
  const out = new Uint8Array(2);
  new DataView(out.buffer).setUint16(0, value & 0xffff, false);
  return out;
}

function u32be(value: number): Uint8Array {
  const out = new Uint8Array(4);
  new DataView(out.buffer).setUint32(0, value >>> 0, false);
  return out;
}

function u64be(value: number): Uint8Array {
  const out = new Uint8Array(8);
  const view = new DataView(out.buffer);
  const safe = Math.max(0, Math.floor(value));
  const hi = Math.floor(safe / 0x1_0000_0000);
  const lo = safe >>> 0;
  view.setUint32(0, hi, false);
  view.setUint32(4, lo, false);
  return out;
}

function fixed16_16(value: number): Uint8Array {
  return u32be((Math.max(0, Math.round(value)) & 0xffff) << 16);
}

function box(type: string, ...payloads: Uint8Array[]): Uint8Array<ArrayBuffer> {
  let payloadSize = 0;
  for (const p of payloads) {
    payloadSize += p.byteLength;
  }
  const out = new Uint8Array(8 + payloadSize);
  new DataView(out.buffer).setUint32(0, out.byteLength, false);
  out.set(ascii4(type), 4);
  let offset = 8;
  for (const p of payloads) {
    out.set(p, offset);
    offset += p.byteLength;
  }
  return out;
}

function fullBox(
  type: string,
  version: number,
  flags: number,
  ...payloads: Uint8Array[]
): Uint8Array<ArrayBuffer> {
  const header = new Uint8Array([
    version & 0xff,
    (flags >>> 16) & 0xff,
    (flags >>> 8) & 0xff,
    flags & 0xff,
  ]);
  return box(type, header, ...payloads);
}

function findStartCode(data: Uint8Array, from: number): { index: number; length: number } | null {
  const len = data.byteLength;
  for (let i = from; i + 2 < len; i += 1) {
    if (data[i] !== 0 || data[i + 1] !== 0) {
      continue;
    }
    if (i + 3 < len && data[i + 2] === 0 && data[i + 3] === 1) {
      return { index: i, length: 4 };
    }
    if (data[i + 2] === 1) {
      return { index: i, length: 3 };
    }
  }
  return null;
}

/**
 * Splits an H.264 Annex-B byte stream into raw NAL unit slices (start codes stripped).
 * Handles both 3-byte (`00 00 01`) and 4-byte (`00 00 00 01`) start codes.
 */
export function splitAnnexBNalus(data: Uint8Array): Uint8Array[] {
  const nalus: Uint8Array[] = [];
  let current = findStartCode(data, 0);
  if (!current) {
    return nalus;
  }
  while (current) {
    const nalStart = current.index + current.length;
    const next = findStartCode(data, nalStart);
    const nalEnd = next ? next.index : data.byteLength;
    if (nalEnd > nalStart) {
      nalus.push(data.subarray(nalStart, nalEnd));
    }
    current = next;
  }
  return nalus;
}

export interface ParsedAvcCodec {
  codec: string;
  sps: Uint8Array;
  pps: Uint8Array;
}

/**
 * Extracts the RFC 6381 `avc1.PPCCLL` codec string plus raw SPS and PPS NAL bytes
 * from an H.264 Annex-B bitstream (typically an IDR keyframe payload).
 */
export function parseAvcCodecFromAnnexB(data: Uint8Array): ParsedAvcCodec | null {
  const nalus = splitAnnexBNalus(data);
  let sps: Uint8Array | null = null;
  let pps: Uint8Array | null = null;
  for (const nal of nalus) {
    if (nal.byteLength === 0) continue;
    const nalType = nal[0] & 0x1f;
    if (nalType === H264_NAL_SPS && !sps && nal.byteLength >= 4) {
      sps = nal;
    } else if (nalType === H264_NAL_PPS && !pps) {
      pps = nal;
    }
    if (sps && pps) {
      break;
    }
  }
  if (!sps || !pps) {
    return null;
  }
  const codec = `avc1.${toHex2(sps[1])}${toHex2(sps[2])}${toHex2(sps[3])}`;
  return { codec, sps, pps };
}

/**
 * Stateful ISO-BMFF fragmented MP4 muxer for live H.264 Annex-B streams fed into MSE.
 */
export class Fmp4H264Muxer {
  private readonly timescale: number;
  private readonly trackId = 1;
  private sequenceNumber = 1;
  private baseMediaDecodeTime = 0;

  constructor(timescale = 90_000) {
    this.timescale = Math.max(1, Math.round(timescale));
  }

  reset(): void {
    this.sequenceNumber = 1;
    this.baseMediaDecodeTime = 0;
  }

  buildInitSegment(
    sps: Uint8Array,
    pps: Uint8Array,
    width: number,
    height: number,
  ): Uint8Array<ArrayBuffer> {
    if (sps.byteLength < 4 || pps.byteLength < 1) {
      throw new Error("Invalid SPS/PPS lengths for avcC initialization segment");
    }
    const w = Math.max(1, Math.round(width));
    const h = Math.max(1, Math.round(height));

    const ftyp = box(
      "ftyp",
      ascii4("isom"),
      u32be(0x200),
      ascii4("isom"),
      ascii4("iso5"),
      ascii4("iso6"),
      ascii4("avc1"),
    );

    const profileIdc = sps[1];
    const needsHighProfileExt =
      profileIdc === 100 ||
      profileIdc === 110 ||
      profileIdc === 122 ||
      profileIdc === 244 ||
      profileIdc === 44 ||
      profileIdc === 83 ||
      profileIdc === 86 ||
      profileIdc === 118 ||
      profileIdc === 128 ||
      profileIdc === 138 ||
      profileIdc === 139 ||
      profileIdc === 134 ||
      profileIdc === 135;

    const avcCChunks: Uint8Array[] = [
      new Uint8Array([
        0x01, // configurationVersion
        sps[1], // AVCProfileIndication
        sps[2], // profile_compatibility
        sps[3], // AVCLevelIndication
        0xff, // lengthSizeMinusOne = 3 (4-byte length prefix)
        0xe1, // numOfSequenceParameterSets = 1
      ]),
      u16be(sps.byteLength),
      sps,
      new Uint8Array([0x01]), // numOfPictureParameterSets = 1
      u16be(pps.byteLength),
      pps,
    ];
    if (needsHighProfileExt) {
      // ISO/IEC 14496-15 §5.3.3.1.2 mandatory extension for High/Extended profiles
      avcCChunks.push(
        new Uint8Array([
          0xfc | 1, // reserved(6) + chroma_format=1 (4:2:0)
          0xf8, // reserved(5) + bit_depth_luma_minus8=0 (8-bit)
          0xf8, // reserved(5) + bit_depth_chroma_minus8=0 (8-bit)
          0x00, // numOfSequenceParameterSetExt=0
        ]),
      );
    }
    const avcC = box("avcC", ...avcCChunks);

    const avc1 = box(
      "avc1",
      new Uint8Array(6), // reserved
      u16be(1), // data_reference_index
      new Uint8Array(16), // pre_defined + reserved + pre_defined
      u16be(w),
      u16be(h),
      u32be(0x00480000), // horizresolution 72 dpi
      u32be(0x00480000), // vertresolution 72 dpi
      u32be(0), // reserved
      u16be(1), // frame_count
      new Uint8Array(32), // compressorname
      u16be(0x0018), // depth 24-bit
      u16be(0xffff), // pre_defined = -1
      avcC,
    );

    const stsd = fullBox("stsd", 0, 0, u32be(1), avc1);
    const stts = fullBox("stts", 0, 0, u32be(0));
    const stsc = fullBox("stsc", 0, 0, u32be(0));
    const stsz = fullBox("stsz", 0, 0, u32be(0), u32be(0));
    const stco = fullBox("stco", 0, 0, u32be(0));
    const stbl = box("stbl", stsd, stts, stsc, stsz, stco);

    const url = fullBox("url ", 0, 1); // self-contained flag
    const dref = fullBox("dref", 0, 0, u32be(1), url);
    const dinf = box("dinf", dref);

    const vmhd = fullBox("vmhd", 0, 1, u16be(0), new Uint8Array(6));
    const minf = box("minf", vmhd, dinf, stbl);

    const mdhd = fullBox(
      "mdhd",
      0,
      0,
      u32be(0), // creation_time
      u32be(0), // modification_time
      u32be(this.timescale),
      u32be(0), // duration
      u16be(0x55c4), // language "und"
      u16be(0), // pre_defined
    );
    const hdlr = fullBox(
      "hdlr",
      0,
      0,
      u32be(0), // pre_defined
      ascii4("vide"),
      new Uint8Array(12), // reserved
      VIDEO_HANDLER_NAME,
    );
    const mdia = box("mdia", mdhd, hdlr, minf);

    const tkhd = fullBox(
      "tkhd",
      0,
      0x03, // track_enabled | track_in_movie
      u32be(0), // creation_time
      u32be(0), // modification_time
      u32be(this.trackId),
      u32be(0), // reserved
      u32be(0), // duration
      new Uint8Array(8), // reserved
      u16be(0), // layer
      u16be(0), // alternate_group
      u16be(0), // volume
      u16be(0), // reserved
      IDENTITY_MATRIX,
      fixed16_16(w),
      fixed16_16(h),
    );
    const trak = box("trak", tkhd, mdia);

    const mvhd = fullBox(
      "mvhd",
      0,
      0,
      u32be(0), // creation_time
      u32be(0), // modification_time
      u32be(this.timescale),
      u32be(0), // duration
      u32be(0x00010000), // rate 1.0
      u16be(0x0100), // volume 1.0
      new Uint8Array(10), // reserved
      IDENTITY_MATRIX,
      new Uint8Array(24), // pre_defined
      u32be(this.trackId + 1), // next_track_ID
    );

    const trex = fullBox(
      "trex",
      0,
      0,
      u32be(this.trackId),
      u32be(1), // default_sample_description_index
      u32be(0), // default_sample_duration
      u32be(0), // default_sample_size
      u32be(0), // default_sample_flags
    );
    const mvex = box("mvex", trex);
    const moov = box("moov", mvhd, trak, mvex);

    return concatBytes(ftyp, moov);
  }

  buildMediaSegment(
    nalus: Uint8Array[],
    isKeyframe: boolean,
    durationTicks: number,
  ): Uint8Array<ArrayBuffer> {
    // Strip parameter sets (SPS/PPS) and AUD; ISO-BMFF carries SPS/PPS in avcC.
    const mediaNalus = nalus.filter((nal) => {
      if (nal.byteLength === 0) return false;
      const nalType = nal[0] & 0x1f;
      return nalType !== H264_NAL_SPS && nalType !== H264_NAL_PPS && nalType !== H264_NAL_AUD;
    });
    if (mediaNalus.length === 0) {
      return new Uint8Array(0);
    }

    let mdatPayloadSize = 0;
    for (const nal of mediaNalus) {
      mdatPayloadSize += 4 + nal.byteLength;
    }
    const mdatPayload = new Uint8Array(mdatPayloadSize);
    const mdatView = new DataView(mdatPayload.buffer);
    let offset = 0;
    for (const nal of mediaNalus) {
      mdatView.setUint32(offset, nal.byteLength, false);
      mdatPayload.set(nal, offset + 4);
      offset += 4 + nal.byteLength;
    }
    const mdat = box("mdat", mdatPayload);

    const duration = Math.max(1, Math.round(durationTicks));
    const sampleFlags = isKeyframe ? 0x02000000 : 0x01010000;

    const mfhd = fullBox("mfhd", 0, 0, u32be(this.sequenceNumber));
    const tfhd = fullBox("tfhd", 0, 0x020000, u32be(this.trackId)); // default-base-is-moof
    const tfdt = fullBox("tfdt", 1, 0, u64be(this.baseMediaDecodeTime));

    // trun flags: data-offset(0x01) | duration(0x100) | size(0x200) | flags(0x400)
    const trunSize = 32; // 8 header + 4 ver/flags + 4 count + 4 dataOffset + 12 sample fields
    const trafSize = 8 + tfhd.byteLength + tfdt.byteLength + trunSize;
    const moofSize = 8 + mfhd.byteLength + trafSize;
    const dataOffset = moofSize + 8; // points directly to byte 0 of mdat payload

    const trun = fullBox(
      "trun",
      0,
      0x000701,
      u32be(1), // sample_count
      u32be(dataOffset),
      u32be(duration),
      u32be(mdatPayload.byteLength),
      u32be(sampleFlags),
    );

    const traf = box("traf", tfhd, tfdt, trun);
    const moof = box("moof", mfhd, traf);

    this.sequenceNumber += 1;
    this.baseMediaDecodeTime += duration;

    return concatBytes(moof, mdat);
  }
}

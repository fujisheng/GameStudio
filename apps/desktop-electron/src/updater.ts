import { execFile } from "node:child_process";
import crypto from "node:crypto";
import { once } from "node:events";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import {
  DEFAULT_MINISIGN_PUBKEY_B64,
  type DesktopUpdateCheckResult,
  type DesktopUpdateProgressEvent,
} from "./contracts.js";
import {
  compareSemverStrings,
  isInstallDirWritable,
  isMacAppTranslocated,
  parseNodeSemver,
  resolveCurrentAppBundlePath,
} from "./paths.js";
import type { WindowsHiddenProcessSpawner } from "./unity-surface.js";
import {
  buildWindowsNsisSilentSpawnSpec,
  readUpdateHandoffState,
  stageAndLaunchMacosUpdateHandoff,
  stageAndLaunchWindowsUpdateHandoff,
} from "./updater-handoff.js";

export { buildWindowsNsisSilentSpawnSpec };

const execFileAsync = promisify(execFile);

export type UpdateFetchLike = (
  input: string | URL,
  init?: RequestInit,
) => Promise<Response>;

export interface ElectronIncomingMessageLike {
  statusCode?: number;
  headers?: Record<string, string | string[] | undefined>;
  on(event: "data", listener: (chunk: Buffer | Uint8Array) => void): unknown;
  on(event: "end", listener: () => void): unknown;
  on(event: "error", listener: (error: Error) => void): unknown;
  on(event: "aborted", listener: () => void): unknown;
}

export interface ElectronClientRequestLike {
  on(
    event: "redirect",
    listener: (
      statusCode: number,
      method: string,
      redirectUrl: string,
      responseHeaders?: Record<string, string[] | string | undefined>,
    ) => void,
  ): unknown;
  on(event: "response", listener: (response: ElectronIncomingMessageLike) => void): unknown;
  on(event: "error", listener: (error: Error) => void): unknown;
  abort(): void;
  end(): void;
}

export interface ElectronNetLike {
  request(options: {
    url: string;
    method?: string;
    headers?: Record<string, string>;
    redirect?: "follow" | "error" | "manual";
    credentials?: "include" | "omit" | "same-origin";
    cache?: "default" | "no-store" | "reload" | "no-cache" | "force-cache";
  }): ElectronClientRequestLike;
}

function makeAbortError(): Error {
  const err = new Error("This operation was aborted");
  err.name = "AbortError";
  return err;
}

function appendNodeHeaders(
  target: Headers,
  source?: Record<string, string | string[] | undefined>,
): void {
  if (!source) return;
  for (const [key, value] of Object.entries(source)) {
    if (value === undefined) continue;
    if (Array.isArray(value)) {
      for (const item of value) {
        target.append(key, item);
      }
    } else {
      target.set(key, value);
    }
  }
}

/**
 * Electron 45+ Chromium `net.fetch(url, { redirect: "manual" })` rejects with
 * `Error("Redirect was cancelled")` instead of returning a 3xx Response.
 * This adapter wraps `net.request({ redirect: "manual" })` so hop-by-hop HTTPS
 * downgrade blocking, cross-origin credential stripping, proxy inheritance, and
 * idle-timeout streaming all work reliably inside real Electron processes.
 */
export function createElectronNetFetchAdapter(netLike: ElectronNetLike): UpdateFetchLike {
  return (input: string | URL, init?: RequestInit): Promise<Response> => {
    const url = String(input);
    const signal = init?.signal ?? undefined;
    if (signal?.aborted) {
      return Promise.reject(makeAbortError());
    }

    const method = init?.method || "GET";
    const headers: Record<string, string> = {};
    if (init?.headers) {
      new Headers(init.headers).forEach((value, key) => {
        headers[key] = value;
      });
    }
    const rawRedirect = init?.redirect ?? "manual";
    const redirect: "follow" | "error" | "manual" =
      rawRedirect === "follow" || rawRedirect === "error" || rawRedirect === "manual"
        ? rawRedirect
        : "manual";
    const rawCache = init?.cache;
    const validCache =
      rawCache === "default" ||
      rawCache === "no-store" ||
      rawCache === "reload" ||
      rawCache === "no-cache" ||
      rawCache === "force-cache"
        ? rawCache
        : undefined;

    return new Promise<Response>((resolve, reject) => {
      let settled = false;
      let streamClosed = false;
      let streamController: ReadableStreamDefaultController<Uint8Array> | null = null;

      const req = netLike.request({
        url,
        method,
        headers,
        redirect,
        credentials: "omit",
        ...(validCache ? { cache: validCache } : {}),
      });

      const cleanupAbortListener = () => {
        if (signal) {
          signal.removeEventListener("abort", onAbort);
        }
      };

      const onAbort = () => {
        if (!settled) {
          settled = true;
          cleanupAbortListener();
          try {
            req.abort();
          } catch {
            // ignore
          }
          reject(makeAbortError());
        } else if (streamController && !streamClosed) {
          streamClosed = true;
          cleanupAbortListener();
          try {
            req.abort();
          } catch {
            // ignore
          }
          try {
            streamController.error(makeAbortError());
          } catch {
            // ignore
          }
        }
      };

      if (signal) {
        signal.addEventListener("abort", onAbort, { once: true });
      }

      req.on("redirect", (statusCode, _method, redirectUrl, responseHeaders) => {
        if (settled) return;
        settled = true;
        cleanupAbortListener();
        const resHeaders = new Headers();
        appendNodeHeaders(resHeaders, responseHeaders);
        resHeaders.set("location", redirectUrl);
        try {
          req.abort();
        } catch {
          // ignore
        }
        resolve(new Response(null, { status: statusCode, headers: resHeaders }));
      });

      req.on("response", (incoming) => {
        if (settled) return;
        settled = true;
        const resHeaders = new Headers();
        appendNodeHeaders(resHeaders, incoming.headers);
        const status = incoming.statusCode || 200;

        if (status === 101 || status === 204 || status === 205 || status === 304) {
          cleanupAbortListener();
          incoming.on("error", () => undefined);
          resolve(new Response(null, { status, headers: resHeaders }));
          return;
        }

        const body = new ReadableStream<Uint8Array>({
          start(controller) {
            streamController = controller;
            incoming.on("data", (chunk) => {
              if (streamClosed) return;
              const bytes =
                chunk instanceof Uint8Array
                  ? new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength)
                  : new Uint8Array(Buffer.from(chunk));
              try {
                controller.enqueue(bytes);
              } catch {
                streamClosed = true;
              }
            });
            incoming.on("end", () => {
              if (streamClosed) return;
              streamClosed = true;
              cleanupAbortListener();
              try {
                controller.close();
              } catch {
                // ignore
              }
            });
            incoming.on("error", (err) => {
              if (streamClosed) return;
              streamClosed = true;
              cleanupAbortListener();
              try {
                controller.error(signal?.aborted ? makeAbortError() : err);
              } catch {
                // ignore
              }
            });
            incoming.on("aborted", () => {
              if (streamClosed) return;
              streamClosed = true;
              cleanupAbortListener();
              try {
                controller.error(
                  signal?.aborted ? makeAbortError() : new Error("HTTP response stream aborted"),
                );
              } catch {
                // ignore
              }
            });
          },
          cancel() {
            streamClosed = true;
            cleanupAbortListener();
            try {
              req.abort();
            } catch {
              // ignore
            }
          },
        });
        resolve(new Response(body, { status, headers: resHeaders }));
      });

      req.on("error", (err) => {
        if (!settled) {
          settled = true;
          cleanupAbortListener();
          reject(signal?.aborted ? makeAbortError() : err);
        } else if (streamController && !streamClosed) {
          streamClosed = true;
          cleanupAbortListener();
          try {
            streamController.error(signal?.aborted ? makeAbortError() : err);
          } catch {
            // ignore
          }
        }
      });

      req.end();
    });
  };
}

const DEFAULT_MAX_REDIRECTS = 10;
const DEFAULT_IDLE_TIMEOUT_MS = 60_000;
const DEFAULT_MAX_TOTAL_TIMEOUT_MS = 30 * 60_000;
const DEFAULT_PROGRESS_THROTTLE_MS = 150;

const SPKI_ED25519_PREFIX = Buffer.from("302a300506032b6570032100", "hex");

export type EndpointTransportPolicy = "LanHttp" | "StrictHttps";

export interface ParsedMinisignPublicKey {
  comment: string;
  algo: string;
  keyId: Buffer;
  keyIdHex: string;
  pubKey32: Buffer;
  keyObject: crypto.KeyObject;
}

export interface ParsedMinisignSignature {
  comment: string;
  algo: "ED" | "Ed";
  keyId: Buffer;
  keyIdHex: string;
  signature: Buffer;
  trustedComment: string;
  globalSignature: Buffer;
}

export interface MinisignVerifyResult {
  valid: boolean;
  reason?: string;
  algo?: string;
  keyIdHex?: string;
  trustedComment?: string;
}

export interface SyntheticMinisignKeypair {
  keyIdHex: string;
  keyId: Buffer;
  privateKey: crypto.KeyObject;
  publicKeyBase64: string;
}

export interface DesktopUpdateCandidateMeta {
  endpointIndex: number;
  version: string;
  endpoint: string;
}

export interface ResolvedDesktopUpdateCandidate {
  meta: DesktopUpdateCandidateMeta;
  notes: string | null;
  pubDate: string | null;
  downloadUrl: string;
  signature: string;
}

function decodeTextOrBase64(input: string, label: string): string {
  const trimmed = String(input || "").trim();
  if (!trimmed) throw new Error(`Empty ${label}`);
  if (trimmed.startsWith("untrusted comment:")) return trimmed;
  const decoded = Buffer.from(trimmed, "base64").toString("utf8").trim();
  if (!decoded.startsWith("untrusted comment:")) {
    throw new Error(`Invalid ${label}: missing 'untrusted comment:' header`);
  }
  return decoded;
}

export function parseMinisignPublicKey(pubkeyInput: string): ParsedMinisignPublicKey {
  const text = decodeTextOrBase64(pubkeyInput, "minisign public key");
  const lines = text.split(/\r?\n/);
  if (lines.length < 2) throw new Error("Minisign public key must have 2 lines");
  const raw = Buffer.from(lines[1]!.trim(), "base64");
  if (raw.length !== 42) throw new Error(`Unexpected public key byte length: ${raw.length}`);
  const algo = raw.subarray(0, 2).toString("ascii");
  if (algo !== "Ed") throw new Error(`Unsupported Minisign public key algorithm: ${algo}`);
  const keyId = raw.subarray(2, 10);
  const pubKey32 = raw.subarray(10, 42);
  const keyObject = crypto.createPublicKey({
    key: Buffer.concat([SPKI_ED25519_PREFIX, pubKey32]),
    format: "der",
    type: "spki",
  });
  return {
    comment: lines[0]!,
    algo,
    keyId,
    keyIdHex: keyId.toString("hex"),
    pubKey32,
    keyObject,
  };
}

export function parseMinisignSignature(sigInput: string): ParsedMinisignSignature {
  const text = decodeTextOrBase64(sigInput, "minisign signature");
  const lines = text.split(/\r?\n/);
  if (lines.length < 4) {
    throw new Error(`Minisign signature must have 4 lines, got ${lines.length}`);
  }
  const sigBin = Buffer.from(lines[1]!.trim(), "base64");
  if (sigBin.length !== 74) {
    throw new Error(`Unexpected signature byte length: ${sigBin.length}`);
  }
  const algo = sigBin.subarray(0, 2).toString("ascii");
  if (algo !== "ED" && algo !== "Ed") {
    throw new Error(`Unsupported Minisign signature algorithm: ${algo}`);
  }
  const keyId = sigBin.subarray(2, 10);
  const signature = sigBin.subarray(10, 74);

  const trustedPrefix = "trusted comment: ";
  if (!lines[2]!.startsWith(trustedPrefix)) {
    throw new Error("Minisign line 3 missing 'trusted comment: ' prefix");
  }
  const trustedComment = lines[2]!.slice(trustedPrefix.length);
  const globalSignature = Buffer.from(lines[3]!.trim(), "base64");
  if (globalSignature.length !== 64) {
    throw new Error(`Unexpected global signature length: ${globalSignature.length}`);
  }
  return {
    comment: lines[0]!,
    algo,
    keyId,
    keyIdHex: keyId.toString("hex"),
    signature,
    trustedComment,
    globalSignature,
  };
}

const BLAKE2B_IV_LO = new Uint32Array([
  0xf3bcc908, 0x84caa73b, 0xfe94f82b, 0x5f1d36f1,
  0xade682d1, 0x2b3e6c1f, 0xfb41bd6b, 0x137e2179,
]);
const BLAKE2B_IV_HI = new Uint32Array([
  0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
  0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
]);
const BLAKE2B_SIGMA = new Uint8Array([
  0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15,
  14, 10, 4, 8, 9, 15, 13, 6, 1, 12, 0, 2, 11, 7, 5, 3,
  11, 8, 12, 0, 5, 2, 15, 13, 10, 14, 3, 6, 7, 1, 9, 4,
  7, 9, 3, 1, 13, 12, 11, 14, 2, 6, 5, 10, 4, 0, 15, 8,
  9, 0, 5, 7, 2, 4, 10, 15, 14, 1, 11, 12, 6, 8, 3, 13,
  2, 12, 6, 10, 0, 11, 8, 3, 4, 13, 7, 5, 15, 14, 1, 9,
  12, 5, 1, 15, 14, 13, 4, 10, 0, 7, 6, 3, 9, 2, 8, 11,
  13, 11, 7, 14, 12, 1, 3, 9, 5, 0, 15, 4, 8, 6, 2, 10,
  6, 15, 14, 9, 11, 3, 0, 8, 12, 2, 13, 7, 1, 4, 10, 5,
  10, 2, 8, 4, 7, 6, 1, 5, 15, 11, 9, 14, 3, 12, 13, 0,
  0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15,
  14, 10, 4, 8, 9, 15, 13, 6, 1, 12, 0, 2, 11, 7, 5, 3,
]);

/**
 * Pure-JS streaming RFC 7693 BLAKE2b-512 hasher (Uint32Array lo/hi pairs).
 * Needed because Electron 45 links BoringSSL, which omits `blake2b512` from
 * `node:crypto` (`Digest method not supported`), whereas Node.js links OpenSSL.
 */
export class Blake2b512Hasher {
  private readonly hLo = new Uint32Array(BLAKE2B_IV_LO);
  private readonly hHi = new Uint32Array(BLAKE2B_IV_HI);
  private readonly vLo = new Uint32Array(16);
  private readonly vHi = new Uint32Array(16);
  private readonly mLo = new Uint32Array(16);
  private readonly mHi = new Uint32Array(16);
  private readonly buf = new Uint8Array(128);
  private bufLen = 0;
  private t0Lo = 0;
  private t0Hi = 0;
  private finalized = false;

  constructor() {
    // Parameter block for unkeyed BLAKE2b: fanout=1, depth=1, outlen=64 (0x40)
    this.hLo[0] = (this.hLo[0]! ^ 0x01010040) >>> 0;
  }

  private compress(block: Uint8Array, byteCountInc: number, isLast: boolean): void {
    const newTLo = this.t0Lo + byteCountInc;
    if (newTLo >= 0x100000000) {
      this.t0Hi = (this.t0Hi + 1) >>> 0;
    }
    this.t0Lo = newTLo >>> 0;

    const mLo = this.mLo;
    const mHi = this.mHi;
    for (let i = 0; i < 16; i += 1) {
      const o = i * 8;
      mLo[i] =
        (block[o]! |
          (block[o + 1]! << 8) |
          (block[o + 2]! << 16) |
          (block[o + 3]! << 24)) >>>
        0;
      mHi[i] =
        (block[o + 4]! |
          (block[o + 5]! << 8) |
          (block[o + 6]! << 16) |
          (block[o + 7]! << 24)) >>>
        0;
    }

    const vLo = this.vLo;
    const vHi = this.vHi;
    const hLo = this.hLo;
    const hHi = this.hHi;
    for (let i = 0; i < 8; i += 1) {
      vLo[i] = hLo[i]!;
      vHi[i] = hHi[i]!;
      vLo[i + 8] = BLAKE2B_IV_LO[i]!;
      vHi[i + 8] = BLAKE2B_IV_HI[i]!;
    }
    vLo[12] = (vLo[12]! ^ this.t0Lo) >>> 0;
    vHi[12] = (vHi[12]! ^ this.t0Hi) >>> 0;
    if (isLast) {
      vLo[14] = (vLo[14]! ^ 0xffffffff) >>> 0;
      vHi[14] = (vHi[14]! ^ 0xffffffff) >>> 0;
    }

    const g = (a: number, b: number, c: number, d: number, xIdx: number, yIdx: number) => {
      let aLo = vLo[a]!;
      let aHi = vHi[a]!;
      let bLo = vLo[b]!;
      let bHi = vHi[b]!;
      let cLo = vLo[c]!;
      let cHi = vHi[c]!;
      let dLo = vLo[d]!;
      let dHi = vHi[d]!;

      // a = a + b + x
      let s1 = aLo + bLo;
      let s2 = (s1 >>> 0) + mLo[xIdx]!;
      aHi = (aHi + bHi + mHi[xIdx]! + (s1 >= 0x100000000 ? 1 : 0) + (s2 >= 0x100000000 ? 1 : 0)) >>> 0;
      aLo = s2 >>> 0;

      // d = rotr64(d ^ a, 32)
      let xLo = (dLo ^ aLo) >>> 0;
      let xHi = (dHi ^ aHi) >>> 0;
      dLo = xHi;
      dHi = xLo;

      // c = c + d
      s1 = cLo + dLo;
      cHi = (cHi + dHi + (s1 >= 0x100000000 ? 1 : 0)) >>> 0;
      cLo = s1 >>> 0;

      // b = rotr64(b ^ c, 24)
      xLo = (bLo ^ cLo) >>> 0;
      xHi = (bHi ^ cHi) >>> 0;
      bLo = ((xLo >>> 24) | (xHi << 8)) >>> 0;
      bHi = ((xHi >>> 24) | (xLo << 8)) >>> 0;

      // a = a + b + y
      s1 = aLo + bLo;
      s2 = (s1 >>> 0) + mLo[yIdx]!;
      aHi = (aHi + bHi + mHi[yIdx]! + (s1 >= 0x100000000 ? 1 : 0) + (s2 >= 0x100000000 ? 1 : 0)) >>> 0;
      aLo = s2 >>> 0;

      // d = rotr64(d ^ a, 16)
      xLo = (dLo ^ aLo) >>> 0;
      xHi = (dHi ^ aHi) >>> 0;
      dLo = ((xLo >>> 16) | (xHi << 16)) >>> 0;
      dHi = ((xHi >>> 16) | (xLo << 16)) >>> 0;

      // c = c + d
      s1 = cLo + dLo;
      cHi = (cHi + dHi + (s1 >= 0x100000000 ? 1 : 0)) >>> 0;
      cLo = s1 >>> 0;

      // b = rotr64(b ^ c, 63)
      xLo = (bLo ^ cLo) >>> 0;
      xHi = (bHi ^ cHi) >>> 0;
      bLo = ((xLo << 1) | (xHi >>> 31)) >>> 0;
      bHi = ((xHi << 1) | (xLo >>> 31)) >>> 0;

      vLo[a] = aLo;
      vHi[a] = aHi;
      vLo[b] = bLo;
      vHi[b] = bHi;
      vLo[c] = cLo;
      vHi[c] = cHi;
      vLo[d] = dLo;
      vHi[d] = dHi;
    };

    for (let round = 0; round < 12; round += 1) {
      const r = round * 16;
      g(0, 4, 8, 12, BLAKE2B_SIGMA[r]!, BLAKE2B_SIGMA[r + 1]!);
      g(1, 5, 9, 13, BLAKE2B_SIGMA[r + 2]!, BLAKE2B_SIGMA[r + 3]!);
      g(2, 6, 10, 14, BLAKE2B_SIGMA[r + 4]!, BLAKE2B_SIGMA[r + 5]!);
      g(3, 7, 11, 15, BLAKE2B_SIGMA[r + 6]!, BLAKE2B_SIGMA[r + 7]!);
      g(0, 5, 10, 15, BLAKE2B_SIGMA[r + 8]!, BLAKE2B_SIGMA[r + 9]!);
      g(1, 6, 11, 12, BLAKE2B_SIGMA[r + 10]!, BLAKE2B_SIGMA[r + 11]!);
      g(2, 7, 8, 13, BLAKE2B_SIGMA[r + 12]!, BLAKE2B_SIGMA[r + 13]!);
      g(3, 4, 9, 14, BLAKE2B_SIGMA[r + 14]!, BLAKE2B_SIGMA[r + 15]!);
    }

    for (let i = 0; i < 8; i += 1) {
      hLo[i] = (hLo[i]! ^ vLo[i]! ^ vLo[i + 8]!) >>> 0;
      hHi[i] = (hHi[i]! ^ vHi[i]! ^ vHi[i + 8]!) >>> 0;
    }
  }

  update(chunk: Uint8Array): this {
    if (this.finalized) {
      throw new Error("Blake2b512Hasher already finalized");
    }
    let offset = 0;
    const len = chunk.length;
    while (offset < len) {
      if (this.bufLen === 128) {
        this.compress(this.buf, 128, false);
        this.bufLen = 0;
      }
      const space = 128 - this.bufLen;
      const take = Math.min(space, len - offset);
      this.buf.set(chunk.subarray(offset, offset + take), this.bufLen);
      this.bufLen += take;
      offset += take;
    }
    return this;
  }

  digest(): Buffer {
    if (this.finalized) {
      throw new Error("Blake2b512Hasher already finalized");
    }
    this.finalized = true;
    this.buf.fill(0, this.bufLen, 128);
    this.compress(this.buf, this.bufLen, true);
    const out = Buffer.allocUnsafe(64);
    for (let i = 0; i < 8; i += 1) {
      out.writeUInt32LE(this.hLo[i]!, i * 8);
      out.writeUInt32LE(this.hHi[i]!, i * 8 + 4);
    }
    return out;
  }
}

export function hashBufferBlake2b512PureJs(data: Uint8Array): Buffer {
  return new Blake2b512Hasher().update(data).digest();
}

let cachedNativeBlake2b512Support: boolean | null = null;
function supportsNativeBlake2b512(): boolean {
  if (cachedNativeBlake2b512Support === null) {
    try {
      crypto.createHash("blake2b512");
      cachedNativeBlake2b512Support = true;
    } catch {
      cachedNativeBlake2b512Support = false;
    }
  }
  return cachedNativeBlake2b512Support;
}

export function hashBufferBlake2b512(data: Buffer): Buffer {
  if (supportsNativeBlake2b512()) {
    return crypto.createHash("blake2b512").update(data).digest();
  }
  return hashBufferBlake2b512PureJs(data);
}

function hashFileBlake2b512(filePath: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const nativeHash = supportsNativeBlake2b512() ? crypto.createHash("blake2b512") : null;
    const pureHash = nativeHash ? null : new Blake2b512Hasher();
    const stream = fs.createReadStream(filePath);
    stream.on("data", (chunk) => {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      if (nativeHash) {
        nativeHash.update(buf);
      } else {
        pureHash!.update(buf);
      }
    });
    stream.on("error", reject);
    stream.on("end", () => resolve(nativeHash ? nativeHash.digest() : pureHash!.digest()));
  });
}

export async function verifyMinisignSignature(
  filePathOrBuffer: string | Buffer,
  sigInput: string,
  pubkeyInput: string = DEFAULT_MINISIGN_PUBKEY_B64,
): Promise<MinisignVerifyResult> {
  try {
    const pub = parseMinisignPublicKey(pubkeyInput);
    const sig = parseMinisignSignature(sigInput);
    if (!pub.keyId.equals(sig.keyId)) {
      return {
        valid: false,
        reason: `keyId mismatch (${sig.keyIdHex} !== ${pub.keyIdHex})`,
        algo: sig.algo,
        keyIdHex: sig.keyIdHex,
      };
    }

    let messageToVerify: Buffer;
    if (sig.algo === "ED") {
      messageToVerify = Buffer.isBuffer(filePathOrBuffer)
        ? hashBufferBlake2b512(filePathOrBuffer)
        : await hashFileBlake2b512(filePathOrBuffer);
    } else {
      messageToVerify = Buffer.isBuffer(filePathOrBuffer)
        ? filePathOrBuffer
        : fs.readFileSync(filePathOrBuffer);
    }

    const sigValid = crypto.verify(null, messageToVerify, pub.keyObject, sig.signature);
    if (!sigValid) {
      return {
        valid: false,
        reason: "primary Ed25519 signature verification failed",
        algo: sig.algo,
        keyIdHex: sig.keyIdHex,
      };
    }

    const globalPayload = Buffer.concat([
      sig.signature,
      Buffer.from(sig.trustedComment, "utf8"),
    ]);
    const globalValid = crypto.verify(null, globalPayload, pub.keyObject, sig.globalSignature);
    if (!globalValid) {
      return {
        valid: false,
        reason: "trusted comment global signature verification failed",
        algo: sig.algo,
        keyIdHex: sig.keyIdHex,
      };
    }

    return {
      valid: true,
      algo: sig.algo,
      keyIdHex: sig.keyIdHex,
      trustedComment: sig.trustedComment,
    };
  } catch (err) {
    return {
      valid: false,
      reason: err instanceof Error ? err.message : String(err),
    };
  }
}

export function generateSyntheticMinisignKeypair(): SyntheticMinisignKeypair {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
  const keyId = crypto.randomBytes(8);
  const spki = publicKey.export({ format: "der", type: "spki" });
  const rawPub32 = spki.subarray(spki.length - 32);
  const pubBin = Buffer.concat([Buffer.from("Ed", "ascii"), keyId, rawPub32]);
  const pubText = `untrusted comment: synthetic minisign public key\n${pubBin.toString("base64")}\n`;
  return {
    keyIdHex: keyId.toString("hex"),
    keyId,
    privateKey,
    publicKeyBase64: Buffer.from(pubText, "utf8").toString("base64"),
  };
}

export function signMinisignSynthetic(
  filePathOrBuffer: string | Buffer,
  keypair: SyntheticMinisignKeypair,
  opts: { prehashed?: boolean; trustedComment?: string } = {},
): string {
  const algo = opts.prehashed === false ? "Ed" : "ED";
  const trustedComment =
    opts.trustedComment ??
    `timestamp:${Math.floor(Date.now() / 1000)}\tfile:update.app.tar.gz`;
  const data = Buffer.isBuffer(filePathOrBuffer)
    ? filePathOrBuffer
    : fs.readFileSync(filePathOrBuffer);
  const msg = algo === "ED" ? hashBufferBlake2b512(data) : data;
  const sig64 = crypto.sign(null, msg, keypair.privateKey);
  const sigBin = Buffer.concat([Buffer.from(algo, "ascii"), keypair.keyId, sig64]);
  const globalSig64 = crypto.sign(
    null,
    Buffer.concat([sig64, Buffer.from(trustedComment, "utf8")]),
    keypair.privateKey,
  );
  const text = [
    "untrusted comment: signature from synthetic test key",
    sigBin.toString("base64"),
    `trusted comment: ${trustedComment}`,
    globalSig64.toString("base64"),
    "",
  ].join("\n");
  return Buffer.from(text, "utf8").toString("base64");
}

function isPrivateIpv4(host: string): boolean {
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!match) return false;
  const octets = match.slice(1).map((n) => Number.parseInt(n, 10));
  if (octets.some((o) => o < 0 || o > 255)) return false;
  const [a, b] = octets as [number, number, number, number];
  return (
    a === 127 ||
    a === 10 ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 169 && b === 254)
  );
}

function isPrivateIpv6(cleanHost: string): boolean {
  if (cleanHost === "::1") return true;
  if (!cleanHost.includes(":")) return false;
  const firstGroup = cleanHost.split(":")[0] || "0";
  if (!/^[0-9a-f]{1,4}$/.test(firstGroup)) return false;
  const seg0 = Number.parseInt(firstGroup, 16);
  return (seg0 & 0xfe00) === 0xfc00 || (seg0 & 0xffc0) === 0xfe80;
}

export interface ControlledTestUpdaterOptions {
  allowed: boolean;
  publicKeyOverride?: string;
  targetAppPathOverride?: string;
  captureInstallerFile?: string;
  idleTimeoutMsOverride?: number;
  maxRetriesOverride?: number;
  handoffTimeoutMsOverride?: number;
  forceHandoffSpawnFail?: boolean;
}

export function isLoopbackUrl(rawUrl: string): boolean {
  const trimmed = String(rawUrl || "").trim();
  if (!trimmed) return false;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return false;
  }
  if (parsed.username || parsed.password) {
    return false;
  }
  const host = parsed.hostname
    .trim()
    .replace(/^\[/, "")
    .replace(/\]$/, "")
    .toLowerCase();
  return host === "127.0.0.1" || host === "localhost" || host === "::1";
}

export function resolveControlledTestUpdaterOptions(
  env: NodeJS.ProcessEnv,
  endpoints: readonly string[],
): ControlledTestUpdaterOptions {
  if (env.GAMESTUDIO_TEST_UPDATER_ALLOW_OVERRIDES !== "1") {
    return { allowed: false };
  }
  if (endpoints.length === 0 || !endpoints.every((ep) => isLoopbackUrl(ep))) {
    return { allowed: false };
  }
  const out: ControlledTestUpdaterOptions = { allowed: true };
  const pubkey = env.GAMESTUDIO_TEST_UPDATER_PUBKEY_B64?.trim();
  if (pubkey) {
    out.publicKeyOverride = pubkey;
  }
  const targetApp = env.GAMESTUDIO_TEST_UPDATER_TARGET_APP_PATH?.trim();
  if (targetApp) {
    out.targetAppPathOverride = targetApp;
  }
  const captureFile = env.GAMESTUDIO_TEST_UPDATER_CAPTURE_INSTALLER_FILE?.trim();
  if (captureFile) {
    out.captureInstallerFile = captureFile;
  }
  const rawIdle = env.GAMESTUDIO_TEST_UPDATER_IDLE_TIMEOUT_MS?.trim();
  if (rawIdle) {
    const parsedIdle = Number.parseInt(rawIdle, 10);
    if (Number.isFinite(parsedIdle)) {
      out.idleTimeoutMsOverride = Math.max(50, Math.min(60_000, parsedIdle));
    }
  }
  const rawRetries = env.GAMESTUDIO_TEST_UPDATER_MAX_RETRIES?.trim();
  if (rawRetries) {
    const parsedRetries = Number.parseInt(rawRetries, 10);
    if (Number.isFinite(parsedRetries)) {
      out.maxRetriesOverride = Math.max(0, Math.min(2, parsedRetries));
    }
  }
  const rawHandoffTimeout = env.GAMESTUDIO_TEST_UPDATER_HANDOFF_TIMEOUT_MS?.trim();
  if (rawHandoffTimeout) {
    const parsedTimeout = Number.parseInt(rawHandoffTimeout, 10);
    if (Number.isFinite(parsedTimeout)) {
      out.handoffTimeoutMsOverride = Math.max(100, Math.min(30_000, parsedTimeout));
    }
  }
  if (env.GAMESTUDIO_TEST_UPDATER_FORCE_HANDOFF_SPAWN_FAIL === "1") {
    out.forceHandoffSpawnFail = true;
  }
  return out;
}

export function isPrivateOrLoopbackHost(host: string): boolean {
  const clean = host
    .trim()
    .replace(/^\[/, "")
    .replace(/\]$/, "")
    .toLowerCase();
  if (!clean) return false;
  if (clean === "localhost" || clean.endsWith(".local")) return true;
  return isPrivateIpv4(clean) || isPrivateIpv6(clean);
}

export function classifyUpdateEndpoint(rawUrl: string): EndpointTransportPolicy {
  const trimmed = String(rawUrl || "").trim();
  if (!trimmed) {
    throw new Error("更新源地址不能为空");
  }
  const parsed = new URL(trimmed);
  if (parsed.username || parsed.password) {
    throw new Error("更新源 URL 不允许内嵌认证凭据");
  }
  if (!parsed.hostname) {
    throw new Error("更新源 URL 缺少主机名");
  }
  if (parsed.protocol === "https:") {
    return "StrictHttps";
  }
  if (parsed.protocol === "http:" && isPrivateOrLoopbackHost(parsed.hostname)) {
    return "LanHttp";
  }
  if (parsed.protocol === "http:") {
    throw new Error(`公网更新源必须使用 HTTPS（已拦截明文 HTTP 源: ${parsed.hostname}）`);
  }
  throw new Error(`不支持的更新源协议: ${parsed.protocol}`);
}

export function resolvePlatformTargetArch(
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch,
): { target: string; arch: string; platformKey: string } {
  const target =
    platform === "darwin" ? "darwin" : platform === "win32" ? "windows" : "linux";
  const mappedArch =
    arch === "arm64" || arch === "aarch64"
      ? "aarch64"
      : arch === "x64" || arch === "x86_64"
        ? "x86_64"
        : arch;
  return {
    target,
    arch: mappedArch,
    platformKey: `${target}-${mappedArch}`,
  };
}

export function expandUpdateEndpointTemplate(
  rawUrl: string,
  params: { target: string; arch: string; currentVersion: string },
): string {
  return rawUrl
    .replaceAll("{{target}}", encodeURIComponent(params.target))
    .replaceAll("{{arch}}", encodeURIComponent(params.arch))
    .replaceAll("{{current_version}}", encodeURIComponent(params.currentVersion));
}

export function pickBestDesktopUpdateIndex(
  candidates: readonly DesktopUpdateCandidateMeta[],
  preferredEndpoint?: string | null,
): number | null {
  if (candidates.length === 0) return null;
  const preferred = preferredEndpoint?.trim() || null;
  let bestIdx = 0;
  for (let i = 1; i < candidates.length; i += 1) {
    const cur = candidates[i]!;
    const best = candidates[bestIdx]!;
    const cmp = compareSemverStrings(cur.version, best.version);
    if (cmp > 0) {
      bestIdx = i;
      continue;
    }
    if (cmp === 0) {
      const curPref = preferred !== null && cur.endpoint === preferred;
      const bestPref = preferred !== null && best.endpoint === preferred;
      if (curPref && !bestPref) {
        bestIdx = i;
      } else if (curPref === bestPref && cur.endpointIndex < best.endpointIndex) {
        bestIdx = i;
      }
    }
  }
  return bestIdx;
}

export function parseDesktopUpdateResponse(params: {
  status: number;
  bodyJson: unknown;
  endpointUrl: string;
  endpointIndex: number;
  platformKey: string;
  currentVersion: string;
}): ResolvedDesktopUpdateCandidate | null {
  if (params.status === 204) return null;
  if (!params.bodyJson || typeof params.bodyJson !== "object") {
    throw new Error("Invalid update manifest JSON");
  }
  const obj = params.bodyJson as Record<string, unknown>;
  const version = typeof obj.version === "string" ? obj.version.trim() : "";
  if (!version) {
    throw new Error("Update manifest missing version");
  }
  if (!parseNodeSemver(version)) {
    throw new Error(`Invalid SemVer in update manifest: ${version}`);
  }
  if (compareSemverStrings(version, params.currentVersion) <= 0) {
    return null;
  }

  let rawDownloadUrl = "";
  let signature = "";

  if (obj.platforms && typeof obj.platforms === "object") {
    const platforms = obj.platforms as Record<string, unknown>;
    const entry =
      platforms[params.platformKey] ??
      (params.platformKey === "darwin-arm64" ? platforms["darwin-aarch64"] : undefined) ??
      (params.platformKey === "darwin-aarch64" || params.platformKey === "darwin-x86_64"
        ? platforms["darwin-universal"]
        : undefined);
    if (!entry || typeof entry !== "object") {
      return null;
    }
    const platObj = entry as Record<string, unknown>;
    rawDownloadUrl = typeof platObj.url === "string" ? platObj.url.trim() : "";
    signature = typeof platObj.signature === "string" ? platObj.signature.trim() : "";
  } else {
    rawDownloadUrl = typeof obj.url === "string" ? obj.url.trim() : "";
    signature = typeof obj.signature === "string" ? obj.signature.trim() : "";
  }

  if (!rawDownloadUrl || !signature) {
    throw new Error("Update manifest missing download url or signature");
  }

  const downloadUrl = new URL(rawDownloadUrl, params.endpointUrl).toString();
  // Defense-in-depth: validate manifest-supplied download URL policy
  classifyUpdateEndpoint(downloadUrl);

  return {
    meta: {
      endpointIndex: params.endpointIndex,
      version,
      endpoint: params.endpointUrl,
    },
    notes: typeof obj.notes === "string" ? obj.notes : null,
    pubDate: typeof obj.pub_date === "string" ? obj.pub_date : null,
    downloadUrl,
    signature,
  };
}

function isRedirectStatus(status: number): boolean {
  return (
    status === 301 ||
    status === 302 ||
    status === 303 ||
    status === 307 ||
    status === 308
  );
}

function stripSensitiveHeaders(headers: Record<string, string>): Record<string, string> {
  const next: Record<string, string> = {};
  for (const [k, v] of Object.entries(headers)) {
    const lk = k.toLowerCase();
    if (lk === "authorization" || lk === "cookie") continue;
    next[k] = v;
  }
  return next;
}

function describeFetchError(err: unknown, context?: { abortedReason?: "idle" | "total" | null; idleTimeoutMs?: number }): string {
  if (context?.abortedReason === "idle") {
    const secs = Math.max(1, Math.round((context.idleTimeoutMs ?? DEFAULT_IDLE_TIMEOUT_MS) / 1000));
    return `下载连接空闲超时（连续 ${secs} 秒未收到数据，请检查网络或代理设置）`;
  }
  if (context?.abortedReason === "total") {
    return "下载总耗时超过上限，请稍后重试或手动下载安装包";
  }
  if (err instanceof Error) {
    const cause = (err as Error & { cause?: { code?: string; message?: string } }).cause;
    const suffix = cause?.code ? ` (${cause.code})` : cause?.message ? ` (${cause.message})` : "";
    return `${err.message}${suffix}`;
  }
  return String(err);
}

function isNonRetryableDownloadError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /HTTP 4\d\d|HTTPS|降级|凭据|协议|重定向|Location|ENOSPC|EACCES|EPERM/i.test(msg);
}

export async function fetchFollowingSafeRedirects(params: {
  url: string;
  init?: RequestInit;
  fetchImpl?: UpdateFetchLike;
  maxRedirects?: number;
  initialPolicy?: EndpointTransportPolicy;
  userAgent?: string;
}): Promise<{ response: Response; finalUrl: string }> {
  const fetchFn: UpdateFetchLike =
    params.fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
  const maxRedirects = params.maxRedirects ?? DEFAULT_MAX_REDIRECTS;
  let currentUrl = params.url;
  const initialPolicy = params.initialPolicy ?? classifyUpdateEndpoint(currentUrl);
  let currentOrigin = new URL(currentUrl).origin;

  let headers: Record<string, string> = {};
  if (params.init?.headers) {
    const rawHeaders = new Headers(params.init.headers);
    rawHeaders.forEach((v, k) => {
      headers[k] = v;
    });
  }
  if (params.userAgent && !Object.keys(headers).some((k) => k.toLowerCase() === "user-agent")) {
    headers["User-Agent"] = params.userAgent;
  }

  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    const hopPolicy = classifyUpdateEndpoint(currentUrl);
    if (initialPolicy === "StrictHttps" && hopPolicy !== "StrictHttps") {
      throw new Error(`已阻止 HTTPS 更新源降级重定向到非 HTTPS 地址: ${currentUrl}`);
    }
    const res = await fetchFn(currentUrl, {
      ...params.init,
      headers,
      redirect: "manual",
    });
    if (isRedirectStatus(res.status)) {
      const location = res.headers.get("location");
      void res.body?.cancel?.().catch?.(() => undefined);
      if (!location || !location.trim()) {
        throw new Error(`更新源重定向缺少 Location 响应头 (HTTP ${res.status})`);
      }
      const nextUrl = new URL(location.trim(), currentUrl).toString();
      const nextPolicy = classifyUpdateEndpoint(nextUrl);
      if (initialPolicy === "StrictHttps" && nextPolicy !== "StrictHttps") {
        throw new Error(`已阻止 HTTPS 更新源降级重定向到非 HTTPS 地址: ${nextUrl}`);
      }
      const nextOrigin = new URL(nextUrl).origin;
      if (nextOrigin !== currentOrigin) {
        headers = stripSensitiveHeaders(headers);
      }
      currentUrl = nextUrl;
      currentOrigin = nextOrigin;
      continue;
    }
    return { response: res, finalUrl: currentUrl };
  }

  throw new Error(`更新源重定向次数超过上限（${maxRedirects} 次）`);
}

async function fetchManifestCandidate(params: {
  rawEndpoint: string;
  endpointIndex: number;
  target: string;
  arch: string;
  platformKey: string;
  currentVersion: string;
  timeoutMs: number;
  fetchImpl?: UpdateFetchLike;
}): Promise<{
  checkedUrl: string;
  candidate: ResolvedDesktopUpdateCandidate | null;
}> {
  const expanded = expandUpdateEndpointTemplate(params.rawEndpoint, {
    target: params.target,
    arch: params.arch,
    currentVersion: params.currentVersion,
  });
  const initialPolicy = classifyUpdateEndpoint(expanded);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), params.timeoutMs);
  try {
    const { response: res, finalUrl } = await fetchFollowingSafeRedirects({
      url: expanded,
      init: {
        method: "GET",
        cache: "no-store",
        headers: { Accept: "application/json" },
        signal: controller.signal,
      },
      fetchImpl: params.fetchImpl,
      initialPolicy,
      userAgent: `GameStudio-Desktop-Updater/${params.currentVersion}`,
    });
    if (res.status === 204) {
      return { checkedUrl: expanded, candidate: null };
    }
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} (${finalUrl})`);
    }
    const bodyJson = (await res.json()) as unknown;
    const candidate = parseDesktopUpdateResponse({
      status: res.status,
      bodyJson,
      endpointUrl: expanded,
      endpointIndex: params.endpointIndex,
      platformKey: params.platformKey,
      currentVersion: params.currentVersion,
    });
    return { checkedUrl: expanded, candidate };
  } finally {
    clearTimeout(timer);
  }
}

export async function checkDesktopUpdate(
  endpoints: readonly string[],
  opts: {
    currentVersion: string;
    platform?: NodeJS.Platform;
    arch?: string;
    installDirWritable?: boolean;
    timeoutMs?: number;
    fetchImpl?: UpdateFetchLike;
  },
): Promise<DesktopUpdateCheckResult> {
  const { target, arch, platformKey } = resolvePlatformTargetArch(opts.platform, opts.arch);
  const writable = opts.installDirWritable ?? isInstallDirWritable();
  const checkedEndpoints: string[] = [];
  const errors: string[] = [];
  const candidates: ResolvedDesktopUpdateCandidate[] = [];
  let firstUpToDateSource: string | null = null;
  const timeoutMs = opts.timeoutMs ?? 12_000;

  for (let i = 0; i < endpoints.length; i += 1) {
    const raw = endpoints[i]!;
    let expandedForError = raw;
    try {
      const expanded = expandUpdateEndpointTemplate(raw, {
        target,
        arch,
        currentVersion: opts.currentVersion,
      });
      expandedForError = expanded;
      classifyUpdateEndpoint(expanded);
      checkedEndpoints.push(expanded);
      const { candidate } = await fetchManifestCandidate({
        rawEndpoint: raw,
        endpointIndex: i,
        target,
        arch,
        platformKey,
        currentVersion: opts.currentVersion,
        timeoutMs,
        fetchImpl: opts.fetchImpl,
      });
      if (candidate) {
        candidates.push(candidate);
      } else if (firstUpToDateSource === null) {
        firstUpToDateSource = expanded;
      }
    } catch (err) {
      const msg = describeFetchError(err);
      errors.push(checkedEndpoints.includes(expandedForError) ? `${expandedForError}: ${msg}` : msg);
    }
  }

  const bestIdx = pickBestDesktopUpdateIndex(candidates.map((c) => c.meta));
  if (bestIdx !== null) {
    const best = candidates[bestIdx]!;
    return {
      available: true,
      currentVersion: opts.currentVersion,
      version: best.meta.version,
      notes: best.notes,
      pubDate: best.pubDate,
      sourceEndpoint: best.meta.endpoint,
      checkedEndpoints,
      errors,
      installDirWritable: writable,
    };
  }

  return {
    available: false,
    currentVersion: opts.currentVersion,
    version: null,
    notes: null,
    pubDate: null,
    sourceEndpoint: firstUpToDateSource,
    checkedEndpoints,
    errors,
    installDirWritable: writable,
  };
}

export function cleanupStaleStagingFiles(
  stagingDir: string,
  opts?: {
    maxAgeMs?: number;
    preservePath?: string | null;
    preservePaths?: readonly string[];
  },
): void {
  if (!stagingDir || !fs.existsSync(stagingDir)) return;
  const maxAgeMs = opts?.maxAgeMs ?? 60 * 60 * 1000;
  const protectedSet = new Set<string>();
  if (opts?.preservePath) {
    protectedSet.add(path.resolve(opts.preservePath));
  }
  if (opts?.preservePaths) {
    for (const p of opts.preservePaths) {
      if (p) protectedSet.add(path.resolve(p));
    }
  }
  const now = Date.now();
  let entries: string[] = [];
  try {
    entries = fs.readdirSync(stagingDir);
  } catch {
    return;
  }
  for (const name of entries) {
    const isManagedTemp =
      name.startsWith("update-") ||
      name.startsWith("extract-") ||
      name.startsWith("gs-handoff-node-") ||
      name.startsWith("gs-updater-handoff-") ||
      name.startsWith("gs-handoff-config-") ||
      name.startsWith("gs-relaunch-state-");
    if (!isManagedTemp) continue;
    const full = path.join(stagingDir, name);
    if (protectedSet.has(path.resolve(full))) continue;
    try {
      const st = fs.statSync(full);
      if (maxAgeMs <= 0 || now - st.mtimeMs >= maxAgeMs) {
        fs.rmSync(full, { recursive: true, force: true });
      }
    } catch {
      // ignore EBUSY / locked files from an active installer or running helper copy
    }
  }
}

export async function applyMacosAppSwap(opts: {
  archivePath: string;
  targetAppPath: string;
  stagingDir: string;
}): Promise<{ swappedAppName: string }> {
  // Always extract inside the SAME parent directory as targetAppPath so POSIX rename(2)
  // is guaranteed same-volume atomic (eliminates EXDEV when userData is on another APFS volume).
  const targetParent = path.dirname(opts.targetAppPath);
  fs.mkdirSync(targetParent, { recursive: true });
  const extractDir = path.join(
    targetParent,
    `.GameStudio-update-extract-${Date.now()}-${process.pid}`,
  );
  fs.mkdirSync(extractDir, { recursive: true });
  try {
    await execFileAsync(
      "tar",
      ["-xzpf", opts.archivePath, "--no-same-owner", "-C", extractDir],
      { windowsHide: true },
    );
    const appBundleName = fs
      .readdirSync(extractDir)
      .find((entry) => entry.endsWith(".app"));
    if (!appBundleName) {
      throw new Error("更新压缩包内未找到 .app 应用包");
    }
    const newAppPath = path.join(extractDir, appBundleName);
    const infoPlistPath = path.join(newAppPath, "Contents", "Info.plist");
    if (!fs.existsSync(infoPlistPath)) {
      throw new Error("解压后的 .app 缺少 Contents/Info.plist");
    }
    const macosDir = path.join(newAppPath, "Contents", "MacOS");
    if (!fs.existsSync(macosDir) || fs.readdirSync(macosDir).length === 0) {
      throw new Error("解压后的 .app 缺少 Contents/MacOS 可执行文件");
    }

    // Best-effort clear quarantine attribute on newly extracted staging bundle (never touches TCC).
    if (process.platform === "darwin") {
      try {
        await execFileAsync("xattr", ["-dr", "com.apple.quarantine", newAppPath]);
      } catch {
        // ignore if xattr missing or attribute absent
      }
    }

    const backupPath = `${opts.targetAppPath}.prev-${Date.now()}`;
    let movedOld = false;
    try {
      if (fs.existsSync(opts.targetAppPath)) {
        fs.renameSync(opts.targetAppPath, backupPath);
        movedOld = true;
      }
      fs.renameSync(newAppPath, opts.targetAppPath);
      if (movedOld) {
        fs.rmSync(backupPath, { recursive: true, force: true });
      }
    } catch (err) {
      if (movedOld && !fs.existsSync(opts.targetAppPath) && fs.existsSync(backupPath)) {
        fs.renameSync(backupPath, opts.targetAppPath);
      }
      throw err;
    }
    fs.rmSync(opts.archivePath, { force: true });
    return { swappedAppName: appBundleName };
  } finally {
    fs.rmSync(extractDir, { recursive: true, force: true });
  }
}

async function downloadFileOnce(params: {
  url: string;
  destPath: string;
  version: string;
  idleTimeoutMs: number;
  maxTotalTimeoutMs: number;
  fetchImpl?: UpdateFetchLike;
  onProgress: (ev: DesktopUpdateProgressEvent) => void;
}): Promise<void> {
  const controller = new AbortController();
  let abortedReason: "idle" | "total" | null = null;
  let idleTimer: ReturnType<typeof setTimeout> | null = null;
  const resetIdle = () => {
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      abortedReason = "idle";
      controller.abort();
    }, params.idleTimeoutMs);
  };
  const totalTimer = setTimeout(() => {
    abortedReason = "total";
    controller.abort();
  }, params.maxTotalTimeoutMs);
  resetIdle();

  const out = fs.createWriteStream(params.destPath);
  let streamError: Error | null = null;
  const handleStreamError = (err: Error) => {
    streamError = err;
  };
  out.on("error", handleStreamError);

  try {
    const { response: res } = await fetchFollowingSafeRedirects({
      url: params.url,
      init: {
        method: "GET",
        cache: "no-store",
        signal: controller.signal,
      },
      fetchImpl: params.fetchImpl,
      userAgent: `GameStudio-Desktop-Updater/${params.version}`,
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const lenHeader = res.headers.get("content-length");
    const parsedLen = lenHeader ? Number.parseInt(lenHeader, 10) : NaN;
    const totalBytes = Number.isFinite(parsedLen) && parsedLen > 0 ? parsedLen : null;
    let downloadedBytes = 0;
    let lastProgressAt = 0;

    const emitThrottled = (force = false) => {
      const now = Date.now();
      if (!force && now - lastProgressAt < DEFAULT_PROGRESS_THROTTLE_MS) return;
      lastProgressAt = now;
      params.onProgress({
        phase: "downloading",
        downloadedBytes,
        totalBytes,
        version: params.version,
        message: null,
      });
    };

    if (!res.body) {
      const buf = Buffer.from(await res.arrayBuffer());
      resetIdle();
      if (streamError) throw streamError;
      if (!out.write(buf)) {
        await once(out, "drain");
      }
      downloadedBytes = buf.length;
      emitThrottled(true);
    } else {
      const reader = res.body.getReader();
      while (true) {
        if (streamError) throw streamError;
        const { done, value } = await reader.read();
        if (done) break;
        if (value && value.byteLength > 0) {
          resetIdle();
          if (!out.write(Buffer.from(value))) {
            await once(out, "drain");
          }
          downloadedBytes += value.byteLength;
          emitThrottled(downloadedBytes === value.byteLength);
        }
      }
      emitThrottled(true);
    }

    if (streamError) throw streamError;
    await new Promise<void>((resolve, reject) => {
      const onClose = () => {
        out.off("error", onErr);
        if (streamError) reject(streamError);
        else resolve();
      };
      const onErr = (err: Error) => {
        out.off("close", onClose);
        reject(err);
      };
      out.once("close", onClose);
      out.once("error", onErr);
      out.end();
    });
  } catch (err) {
    out.destroy();
    fs.rmSync(params.destPath, { force: true });
    throw new Error(describeFetchError(err, { abortedReason, idleTimeoutMs: params.idleTimeoutMs }));
  } finally {
    if (idleTimer) clearTimeout(idleTimer);
    clearTimeout(totalTimer);
  }
}

async function downloadFileWithProgress(params: {
  url: string;
  destPath: string;
  version: string;
  idleTimeoutMs: number;
  maxTotalTimeoutMs: number;
  maxRetries?: number;
  fetchImpl?: UpdateFetchLike;
  onProgress: (ev: DesktopUpdateProgressEvent) => void;
}): Promise<void> {
  const maxRetries = params.maxRetries ?? 2;
  let lastErr: unknown = null;
  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    try {
      await downloadFileOnce(params);
      return;
    } catch (err) {
      lastErr = err;
      if (attempt >= maxRetries || isNonRetryableDownloadError(err)) {
        throw err;
      }
      params.onProgress({
        phase: "downloading",
        downloadedBytes: 0,
        totalBytes: null,
        version: params.version,
        message: `下载中断，正在第 ${attempt + 1} 次自动重试...`,
      });
      await new Promise((r) => setTimeout(r, 1000 * (attempt + 1)));
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
}

export interface InstallDesktopUpdateDeps {
  currentVersion: string;
  publicKey?: string;
  publicKeyOnlyForLoopbackDownload?: boolean;
  stagingDir: string;
  userDataDir?: string;
  dataDir?: string;
  resourceDir?: string | null;
  studioRoot?: string | null;
  targetAppPath?: string | null;
  platform?: NodeJS.Platform;
  arch?: string;
  installDirWritable?: boolean;
  fetchImpl?: UpdateFetchLike;
  nativeSpawner?: WindowsHiddenProcessSpawner | null;
  handoffTimeoutMs?: number;
  forceHandoffSpawnFail?: boolean;
  onProgress?: (ev: DesktopUpdateProgressEvent) => void;
  setUpdating?: (val: boolean) => void;
  writeUpgradeMarker?: (version: string) => void;
  clearUpgradeMarker?: () => void;
  stopLocalServerBeforeInstall?: () => Promise<void>;
  prepareBeforeExternalInstaller?: () => Promise<void>;
  runWindowsInstaller?: (installerPath: string) => Promise<void>;
  runMacosHandoff?: (params: {
    targetAppPath: string;
    fromVersion: string;
    targetVersion: string;
  }) => Promise<void>;
  quitForExternalInstaller?: () => void;
  relaunch?: () => void;
  timeoutMs?: number;
  idleTimeoutMs?: number;
  maxTotalTimeoutMs?: number;
  maxRetries?: number;
}

export async function installDesktopUpdate(
  args: {
    endpoints: readonly string[];
    preferredEndpoint?: string | null;
    expectedVersion?: string | null;
    relaunch?: boolean;
    reuseStagedArtifact?: boolean;
  },
  deps: InstallDesktopUpdateDeps,
): Promise<string> {
  const platform = deps.platform ?? process.platform;
  const resolvedTargetApp = deps.targetAppPath ?? resolveCurrentAppBundlePath();
  const writable = deps.installDirWritable ?? isInstallDirWritable(resolvedTargetApp);
  if (!writable) {
    if (platform === "darwin" && isMacAppTranslocated(resolvedTargetApp)) {
      throw new Error(
        "当前 GameStudio.app 正处于 macOS 临时隔离路径（AppTranslocation）下，无法原地更新。请先将应用拖入「应用程序」(/Applications) 目录后重新打开再更新。",
      );
    }
    if (platform === "darwin") {
      throw new Error(
        "当前 GameStudio.app 所在目录不可写，无法原地覆盖更新。请先将 GameStudio.app 移至 /Applications 或 ~/Applications/ 后重试。",
      );
    }
    throw new Error(
      "当前应用安装目录不可写，无法原地覆盖更新。请以管理员身份运行或从 GitHub Releases 下载最新安装包覆盖安装。",
    );
  }

  const emitProgress = deps.onProgress ?? (() => undefined);
  let targetVersion = "";
  let archivePath = "";
  let chosenSignature = "";
  let chosenEndpoint: string | null = null;
  let reusedVerifiedStaged = false;

  // Attempt staged retry ONLY with mandatory Minisign Ed25519 re-verification.
  if (args.reuseStagedArtifact && platform === "win32" && deps.userDataDir) {
    const stagedState = readUpdateHandoffState(deps.userDataDir);
    if (
      stagedState?.stagedArtifactPath &&
      stagedState.stagedSignature &&
      stagedState.targetVersion &&
      compareSemverStrings(stagedState.targetVersion, deps.currentVersion) > 0 &&
      fs.existsSync(stagedState.stagedArtifactPath)
    ) {
      targetVersion = stagedState.targetVersion;
      archivePath = stagedState.stagedArtifactPath;
      chosenSignature = stagedState.stagedSignature;
      chosenEndpoint = stagedState.stagedEndpoint ?? null;
      emitProgress({
        phase: "verifying",
        downloadedBytes: 0,
        totalBytes: null,
        version: targetVersion,
        message: "正在重新校验已暂存安装包的 Minisign Ed25519 数字签名...",
      });
      const verify = await verifyMinisignSignature(
        archivePath,
        chosenSignature,
        deps.publicKey ?? DEFAULT_MINISIGN_PUBKEY_B64,
      );
      if (!verify.valid) {
        fs.rmSync(archivePath, { force: true });
        throw new Error(
          `桌面端更新下载或验签安装失败（当前版本未受损）: Minisign Ed25519 验签失败: ${verify.reason ?? "invalid signature"}`,
        );
      }
      reusedVerifiedStaged = true;
    }
  }

  let chosenDownloadUrl: string | null = null;
  if (!reusedVerifiedStaged) {
    const { target, arch, platformKey } = resolvePlatformTargetArch(platform, deps.arch);
    const errors: string[] = [];
    let sawUpToDate = false;
    const available: ResolvedDesktopUpdateCandidate[] = [];
    const manifestTimeoutMs = deps.timeoutMs ?? 15_000;

    for (let i = 0; i < args.endpoints.length; i += 1) {
      const raw = args.endpoints[i]!;
      try {
        const { candidate } = await fetchManifestCandidate({
          rawEndpoint: raw,
          endpointIndex: i,
          target,
          arch,
          platformKey,
          currentVersion: deps.currentVersion,
          timeoutMs: manifestTimeoutMs,
          fetchImpl: deps.fetchImpl,
        });
        if (candidate) {
          available.push(candidate);
        } else {
          sawUpToDate = true;
        }
      } catch (err) {
        errors.push(`${raw}: ${describeFetchError(err)}`);
      }
    }

    const bestIdx = pickBestDesktopUpdateIndex(
      available.map((c) => c.meta),
      args.preferredEndpoint,
    );
    if (bestIdx === null) {
      if (sawUpToDate && errors.length === 0) {
        throw new Error("当前桌面端已是最新版本");
      }
      throw new Error(
        errors.length === 0
          ? "未配置可用的桌面更新源"
          : `桌面端更新检查失败: ${errors.join(" | ")}`,
      );
    }

    const chosen = available[bestIdx]!;
    targetVersion = chosen.meta.version;
    chosenSignature = chosen.signature;
    chosenEndpoint = chosen.meta.endpoint;
    chosenDownloadUrl = chosen.downloadUrl;
    if (args.expectedVersion?.trim()) {
      if (compareSemverStrings(targetVersion, args.expectedVersion.trim()) < 0) {
        throw new Error(
          `更新源返回的版本 v${targetVersion} 低于预期最新版本 v${args.expectedVersion.trim()}，已中止安装以避免回退`,
        );
      }
    }
  }

  deps.setUpdating?.(true);
  deps.writeUpgradeMarker?.(targetVersion);

  fs.mkdirSync(deps.stagingDir, { recursive: true });
  cleanupStaleStagingFiles(deps.stagingDir, {
    preservePath: reusedVerifiedStaged ? archivePath : null,
  });
  if (!reusedVerifiedStaged) {
    const ext = platform === "win32" ? "-setup.exe" : ".app.tar.gz";
    archivePath = path.join(deps.stagingDir, `update-${targetVersion}-${Date.now()}${ext}`);
  }

  const idleTimeoutMs = deps.idleTimeoutMs ?? deps.timeoutMs ?? DEFAULT_IDLE_TIMEOUT_MS;
  const maxTotalTimeoutMs = deps.maxTotalTimeoutMs ?? DEFAULT_MAX_TOTAL_TIMEOUT_MS;
  let preserveStagedOnError = reusedVerifiedStaged && platform === "win32";

  try {
    if (!reusedVerifiedStaged) {
      emitProgress({
        phase: "downloading",
        downloadedBytes: 0,
        totalBytes: null,
        version: targetVersion,
        message: `正在下载并校验桌面端 v${targetVersion}...`,
      });

      await downloadFileWithProgress({
        url: chosenDownloadUrl!,
        destPath: archivePath,
        version: targetVersion,
        idleTimeoutMs,
        maxTotalTimeoutMs,
        maxRetries: deps.maxRetries,
        fetchImpl: deps.fetchImpl,
        onProgress: emitProgress,
      });

      emitProgress({
        phase: "verifying",
        downloadedBytes: 0,
        totalBytes: null,
        version: targetVersion,
        message: "正在校验安装包 Minisign Ed25519 数字签名...",
      });

      if (deps.publicKeyOnlyForLoopbackDownload && !isLoopbackUrl(chosenDownloadUrl!)) {
        throw new Error("测试公钥覆盖仅允许用于本机回环下载地址");
      }

      const verify = await verifyMinisignSignature(
        archivePath,
        chosenSignature,
        deps.publicKey ?? DEFAULT_MINISIGN_PUBKEY_B64,
      );
      if (!verify.valid) {
        throw new Error(`Minisign Ed25519 验签失败: ${verify.reason ?? "invalid signature"}`);
      }
      if (platform === "win32") {
        preserveStagedOnError = true;
      }
    }

    emitProgress({
      phase: "installing",
      downloadedBytes: 0,
      totalBytes: null,
      version: targetVersion,
      message:
        platform === "win32"
          ? "Minisign 验签通过，正在停止本地服务并准备交接安装器..."
          : "Minisign 验签通过，正在替换应用包并准备重启...",
    });

    if (platform === "darwin") {
      const targetApp = resolvedTargetApp;
      if (!targetApp || !targetApp.endsWith(".app")) {
        throw new Error(
          `当前运行实例不是打包后的 .app（${targetApp ?? "unknown"}），请在打包版应用中执行原位更新`,
        );
      }
      await applyMacosAppSwap({
        archivePath,
        targetAppPath: targetApp,
        stagingDir: deps.stagingDir,
      });
      if (deps.stopLocalServerBeforeInstall) {
        await deps.stopLocalServerBeforeInstall();
      }
      if (args.relaunch !== false) {
        if (deps.runMacosHandoff) {
          await deps.runMacosHandoff({
            targetAppPath: targetApp,
            fromVersion: deps.currentVersion,
            targetVersion,
          });
        } else if (deps.userDataDir && deps.dataDir) {
          await stageAndLaunchMacosUpdateHandoff({
            userDataDir: deps.userDataDir,
            dataDir: deps.dataDir,
            stagingDir: deps.stagingDir,
            targetAppPath: targetApp,
            fromVersion: deps.currentVersion,
            targetVersion,
            parentPid: process.pid,
            resourceDir: deps.resourceDir ?? null,
            studioRoot: deps.studioRoot ?? null,
            handshakeTimeoutMs: deps.handoffTimeoutMs,
            forceSpawnFail: deps.forceHandoffSpawnFail,
          });
        }
      }
    } else if (platform === "win32") {
      // Stop local server STRICTLY AFTER download & Minisign verification succeed (fixes LAN ECONNREFUSED & leaves backend alive on failed download).
      if (deps.stopLocalServerBeforeInstall) {
        await deps.stopLocalServerBeforeInstall();
      }
      if (deps.prepareBeforeExternalInstaller) {
        await deps.prepareBeforeExternalInstaller();
      }
      if (deps.runWindowsInstaller) {
        await deps.runWindowsInstaller(archivePath);
      } else {
        const winTarget = resolvedTargetApp || path.dirname(process.execPath);
        const isExeTarget = /\.exe$/i.test(winTarget);
        const installDir = isExeTarget ? path.dirname(winTarget) : winTarget;
        const appExecutablePath = isExeTarget
          ? winTarget
          : path.join(winTarget, "GameStudio.exe");
        const resolvedUserDataDir = deps.userDataDir ?? path.dirname(deps.stagingDir);
        const resolvedDataDir = deps.dataDir ?? resolvedUserDataDir;
        await stageAndLaunchWindowsUpdateHandoff({
          userDataDir: resolvedUserDataDir,
          dataDir: resolvedDataDir,
          stagingDir: deps.stagingDir,
          installDir,
          appExecutablePath,
          installerPath: archivePath,
          fromVersion: deps.currentVersion,
          targetVersion,
          parentPid: process.pid,
          resourceDir: deps.resourceDir ?? null,
          studioRoot: deps.studioRoot ?? null,
          stagedSignature: chosenSignature,
          stagedEndpoint: chosenEndpoint,
          nativeSpawner: deps.nativeSpawner ?? null,
          handshakeTimeoutMs: deps.handoffTimeoutMs,
          forceSpawnFail: deps.forceHandoffSpawnFail,
        });
      }
    } else {
      throw new Error(`当前平台 (${platform}) 暂不支持自动原地更新安装`);
    }

    emitProgress({
      phase: "installed",
      downloadedBytes: 0,
      totalBytes: null,
      version: targetVersion,
      message:
        platform === "win32"
          ? `v${targetVersion} 已就绪：正在交接安装器并重启完成升级...`
          : args.relaunch !== false
            ? `v${targetVersion} 替换完成，正在交接并重启桌面端...`
            : `v${targetVersion} 安装完成，正在原位重启桌面端...`,
    });

    if (args.relaunch !== false) {
      if (deps.quitForExternalInstaller) {
        deps.quitForExternalInstaller();
      } else {
        deps.relaunch?.();
      }
    } else {
      deps.setUpdating?.(false);
    }
    return targetVersion;
  } catch (err) {
    if (!preserveStagedOnError && archivePath) {
      fs.rmSync(archivePath, { force: true });
    }
    deps.setUpdating?.(false);
    deps.clearUpgradeMarker?.();
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(`桌面端更新下载或验签安装失败（当前版本未受损）: ${msg}`);
  }
}

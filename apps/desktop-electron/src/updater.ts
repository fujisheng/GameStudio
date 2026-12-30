import { execFile, spawn, type ChildProcess } from "node:child_process";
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

const execFileAsync = promisify(execFile);

export type UpdateFetchLike = (
  input: string | URL,
  init?: RequestInit,
) => Promise<Response>;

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

function hashFileBlake2b512(filePath: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash("blake2b512");
    const stream = fs.createReadStream(filePath);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("error", reject);
    stream.on("end", () => resolve(hash.digest()));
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
        ? crypto.createHash("blake2b512").update(filePathOrBuffer).digest()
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
  const msg =
    algo === "ED" ? crypto.createHash("blake2b512").update(data).digest() : data;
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
  opts?: { maxAgeMs?: number; preservePath?: string | null },
): void {
  if (!stagingDir || !fs.existsSync(stagingDir)) return;
  const maxAgeMs = opts?.maxAgeMs ?? 60 * 60 * 1000;
  const preserveAbs = opts?.preservePath ? path.resolve(opts.preservePath) : null;
  const now = Date.now();
  let entries: string[] = [];
  try {
    entries = fs.readdirSync(stagingDir);
  } catch {
    return;
  }
  for (const name of entries) {
    if (!name.startsWith("update-") && !name.startsWith("extract-")) continue;
    const full = path.join(stagingDir, name);
    if (preserveAbs && path.resolve(full) === preserveAbs) continue;
    try {
      const st = fs.statSync(full);
      if (maxAgeMs <= 0 || now - st.mtimeMs >= maxAgeMs) {
        fs.rmSync(full, { recursive: true, force: true });
      }
    } catch {
      // ignore EBUSY / locked files from an active installer
    }
  }
}

export function buildWindowsDelayedInstallerCommand(params: {
  installerPath: string;
  parentPid: number;
  waitTimeoutMs?: number;
}): { executable: string; args: string[] } {
  const escapedPath = params.installerPath.replace(/'/g, "''");
  const maxWaitSec = Math.max(2, Math.ceil((params.waitTimeoutMs ?? 15_000) / 1000));
  const iterations = Math.max(20, maxWaitSec * 10);
  const psScript = [
    `$ErrorActionPreference = 'SilentlyContinue'`,
    `$parentPid = ${Math.max(0, Math.floor(params.parentPid))}`,
    `$installer = '${escapedPath}'`,
    `if ($parentPid -gt 0) { for ($i = 0; $i -lt ${iterations}; $i++) { if (-not (Get-Process -Id $parentPid -ErrorAction SilentlyContinue)) { break }; Start-Sleep -Milliseconds 100 } }`,
    `Start-Sleep -Milliseconds 300`,
    `Start-Process -FilePath $installer -ArgumentList '/S'`,
  ].join("; ");
  const encoded = Buffer.from(psScript, "utf16le").toString("base64");
  return {
    executable: "powershell.exe",
    args: [
      "-NoProfile",
      "-NonInteractive",
      "-ExecutionPolicy",
      "Bypass",
      "-WindowStyle",
      "Hidden",
      "-EncodedCommand",
      encoded,
    ],
  };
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

function spawnDetachedOnce(
  executable: string,
  args: readonly string[],
  spawnFn: typeof spawn,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const child: ChildProcess = spawnFn(executable, [...args], {
      detached: true,
      windowsHide: true,
      stdio: "ignore",
    });
    child.once("error", reject);
    child.once("spawn", () => {
      child.unref();
      resolve();
    });
  });
}

export async function installWindowsNsisPassive(
  installerPath: string,
  opts?: {
    waitForPid?: number | null;
    waitTimeoutMs?: number;
    spawnImpl?: typeof spawn;
    retryDelayMs?: number;
  },
): Promise<void> {
  const spawnFn = opts?.spawnImpl ?? spawn;
  const retryDelayMs = opts?.retryDelayMs ?? 250;
  const waitForPid = opts?.waitForPid === undefined ? process.pid : opts.waitForPid;

  const trySpawnWithRetry = async (exe: string, args: readonly string[]) => {
    let lastErr: unknown = null;
    for (let attempt = 0; attempt < 5; attempt += 1) {
      try {
        await spawnDetachedOnce(exe, args, spawnFn);
        return;
      } catch (err) {
        lastErr = err;
        const code = (err as NodeJS.ErrnoException)?.code;
        if (code !== "EBUSY" && code !== "EACCES") {
          throw err;
        }
        await new Promise((r) => setTimeout(r, retryDelayMs * (attempt + 1)));
      }
    }
    throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
  };

  if (waitForPid && waitForPid > 0) {
    const delayed = buildWindowsDelayedInstallerCommand({
      installerPath,
      parentPid: waitForPid,
      waitTimeoutMs: opts?.waitTimeoutMs,
    });
    try {
      await trySpawnWithRetry(delayed.executable, delayed.args);
      return;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code !== "ENOENT") {
        throw err;
      }
    }
  }
  await trySpawnWithRetry(installerPath, ["/S"]);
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
  stagingDir: string;
  targetAppPath?: string | null;
  platform?: NodeJS.Platform;
  arch?: string;
  installDirWritable?: boolean;
  fetchImpl?: UpdateFetchLike;
  onProgress?: (ev: DesktopUpdateProgressEvent) => void;
  setUpdating?: (val: boolean) => void;
  writeUpgradeMarker?: (version: string) => void;
  clearUpgradeMarker?: () => void;
  stopLocalServerBeforeInstall?: () => Promise<void>;
  prepareBeforeExternalInstaller?: () => Promise<void>;
  runWindowsInstaller?: (installerPath: string) => Promise<void>;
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
  const targetVersion = chosen.meta.version;
  if (args.expectedVersion?.trim()) {
    if (compareSemverStrings(targetVersion, args.expectedVersion.trim()) < 0) {
      throw new Error(
        `更新源返回的版本 v${targetVersion} 低于预期最新版本 v${args.expectedVersion.trim()}，已中止安装以避免回退`,
      );
    }
  }

  const emitProgress = deps.onProgress ?? (() => undefined);
  deps.setUpdating?.(true);
  deps.writeUpgradeMarker?.(targetVersion);

  fs.mkdirSync(deps.stagingDir, { recursive: true });
  cleanupStaleStagingFiles(deps.stagingDir);
  const ext = platform === "win32" ? "-setup.exe" : ".app.tar.gz";
  const archivePath = path.join(deps.stagingDir, `update-${targetVersion}-${Date.now()}${ext}`);

  const idleTimeoutMs = deps.idleTimeoutMs ?? deps.timeoutMs ?? DEFAULT_IDLE_TIMEOUT_MS;
  const maxTotalTimeoutMs = deps.maxTotalTimeoutMs ?? DEFAULT_MAX_TOTAL_TIMEOUT_MS;

  try {
    emitProgress({
      phase: "downloading",
      downloadedBytes: 0,
      totalBytes: null,
      version: targetVersion,
      message: `正在下载并校验桌面端 v${targetVersion}...`,
    });

    await downloadFileWithProgress({
      url: chosen.downloadUrl,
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

    const verify = await verifyMinisignSignature(
      archivePath,
      chosen.signature,
      deps.publicKey ?? DEFAULT_MINISIGN_PUBKEY_B64,
    );
    if (!verify.valid) {
      throw new Error(`Minisign Ed25519 验签失败: ${verify.reason ?? "invalid signature"}`);
    }

    emitProgress({
      phase: "installing",
      downloadedBytes: 0,
      totalBytes: null,
      version: targetVersion,
      message: "Minisign 验签通过，正在替换应用包并准备重启...",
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
        await installWindowsNsisPassive(archivePath);
      }
    } else {
      throw new Error(`当前平台 (${platform}) 暂不支持自动原地更新安装`);
    }

    emitProgress({
      phase: "installed",
      downloadedBytes: 0,
      totalBytes: null,
      version: targetVersion,
      message: `v${targetVersion} 安装完成，正在原位重启桌面端...`,
    });

    if (args.relaunch !== false) {
      if (platform === "win32" && deps.quitForExternalInstaller) {
        deps.quitForExternalInstaller();
      } else {
        deps.relaunch?.();
      }
    } else {
      deps.setUpdating?.(false);
    }
    return targetVersion;
  } catch (err) {
    fs.rmSync(archivePath, { force: true });
    deps.setUpdating?.(false);
    deps.clearUpgradeMarker?.();
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(`桌面端更新下载或验签安装失败（当前版本未受损）: ${msg}`);
  }
}

import { execFileSync, spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  DEFAULT_MINISIGN_PUBKEY_B64,
  type DesktopUpdateCheckResult,
  type DesktopUpdateProgressEvent,
} from "./contracts.js";
import {
  compareSemverStrings,
  isInstallDirWritable,
  parseNodeSemver,
  resolveCurrentAppBundlePath,
} from "./paths.js";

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
      (params.platformKey === "darwin-aarch64" ? platforms["darwin-universal"] : undefined);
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

async function fetchManifestCandidate(params: {
  rawEndpoint: string;
  endpointIndex: number;
  target: string;
  arch: string;
  platformKey: string;
  currentVersion: string;
  timeoutMs: number;
}): Promise<{
  checkedUrl: string;
  candidate: ResolvedDesktopUpdateCandidate | null;
}> {
  const expanded = expandUpdateEndpointTemplate(params.rawEndpoint, {
    target: params.target,
    arch: params.arch,
    currentVersion: params.currentVersion,
  });
  classifyUpdateEndpoint(expanded);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), params.timeoutMs);
  try {
    const res = await fetch(expanded, {
      method: "GET",
      cache: "no-store",
      headers: { Accept: "application/json" },
      signal: controller.signal,
    });
    if (res.status === 204) {
      return { checkedUrl: expanded, candidate: null };
    }
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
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
      });
      if (candidate) {
        candidates.push(candidate);
      } else if (firstUpToDateSource === null) {
        firstUpToDateSource = expanded;
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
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

export function applyMacosAppSwap(opts: {
  archivePath: string;
  targetAppPath: string;
  stagingDir: string;
}): { swappedAppName: string } {
  const extractDir = path.join(opts.stagingDir, `extract-${Date.now()}-${process.pid}`);
  fs.mkdirSync(extractDir, { recursive: true });
  try {
    execFileSync("tar", ["-xzf", opts.archivePath, "-C", extractDir]);
    const appBundleName = fs
      .readdirSync(extractDir)
      .find((entry) => entry.endsWith(".app"));
    if (!appBundleName) {
      throw new Error("Archive did not contain a .app bundle");
    }
    const newAppPath = path.join(extractDir, appBundleName);
    if (!fs.existsSync(path.join(newAppPath, "Contents", "Info.plist"))) {
      throw new Error("Extracted .app missing Contents/Info.plist");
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
    return { swappedAppName: appBundleName };
  } finally {
    fs.rmSync(extractDir, { recursive: true, force: true });
  }
}

export function installWindowsNsisPassive(installerPath: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(installerPath, ["/S"], {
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

async function downloadFileWithProgress(params: {
  url: string;
  destPath: string;
  version: string;
  timeoutMs: number;
  onProgress: (ev: DesktopUpdateProgressEvent) => void;
}): Promise<void> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), params.timeoutMs);
  const out = fs.createWriteStream(params.destPath);
  try {
    const res = await fetch(params.url, {
      method: "GET",
      cache: "no-store",
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const lenHeader = res.headers.get("content-length");
    const totalBytes = lenHeader ? Number.parseInt(lenHeader, 10) : null;
    let downloadedBytes = 0;

    if (!res.body) {
      const buf = Buffer.from(await res.arrayBuffer());
      out.write(buf);
      downloadedBytes = buf.length;
      params.onProgress({
        phase: "downloading",
        downloadedBytes,
        totalBytes: Number.isFinite(totalBytes) ? totalBytes : downloadedBytes,
        version: params.version,
        message: null,
      });
    } else {
      const reader = res.body.getReader();
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value && value.byteLength > 0) {
          out.write(Buffer.from(value));
          downloadedBytes += value.byteLength;
          params.onProgress({
            phase: "downloading",
            downloadedBytes,
            totalBytes: totalBytes !== null && Number.isFinite(totalBytes) ? totalBytes : null,
            version: params.version,
            message: null,
          });
        }
      }
    }

    await new Promise<void>((resolve, reject) => {
      out.end(() => resolve());
      out.on("error", reject);
    });
  } catch (err) {
    out.destroy();
    fs.rmSync(params.destPath, { force: true });
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

export interface InstallDesktopUpdateDeps {
  currentVersion: string;
  publicKey?: string;
  stagingDir: string;
  targetAppPath?: string | null;
  platform?: NodeJS.Platform;
  arch?: string;
  installDirWritable?: boolean;
  onProgress?: (ev: DesktopUpdateProgressEvent) => void;
  setUpdating?: (val: boolean) => void;
  writeUpgradeMarker?: (version: string) => void;
  clearUpgradeMarker?: () => void;
  stopLocalServerBeforeInstall?: () => Promise<void>;
  quitForExternalInstaller?: () => void;
  relaunch?: () => void;
  timeoutMs?: number;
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
  const writable =
    deps.installDirWritable ??
    isInstallDirWritable(deps.targetAppPath ?? resolveCurrentAppBundlePath());
  if (!writable) {
    if (platform === "darwin") {
      throw new Error(
        "当前 GameStudio.app 所在目录不可写，无法原地覆盖更新。请先将 GameStudio.app 移至 ~/Applications/ 后重试。",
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
        timeoutMs: deps.timeoutMs ?? 60_000,
      });
      if (candidate) {
        available.push(candidate);
      } else {
        sawUpToDate = true;
      }
    } catch (err) {
      errors.push(`${raw}: ${err instanceof Error ? err.message : String(err)}`);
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
  const ext = platform === "win32" ? "-setup.exe" : ".app.tar.gz";
  const archivePath = path.join(deps.stagingDir, `update-${targetVersion}-${Date.now()}${ext}`);

  try {
    emitProgress({
      phase: "downloading",
      downloadedBytes: 0,
      totalBytes: null,
      version: targetVersion,
      message: `正在下载并校验桌面端 v${targetVersion}...`,
    });

    if (platform === "win32" && deps.stopLocalServerBeforeInstall) {
      await deps.stopLocalServerBeforeInstall();
    }

    await downloadFileWithProgress({
      url: chosen.downloadUrl,
      destPath: archivePath,
      version: targetVersion,
      timeoutMs: deps.timeoutMs ?? 60_000,
      onProgress: emitProgress,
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
      message: "Minisign 验签通过，正在替换应用包并准备重启服务端...",
    });

    if (platform === "darwin") {
      const targetApp = deps.targetAppPath ?? resolveCurrentAppBundlePath();
      if (!targetApp || !targetApp.endsWith(".app")) {
        throw new Error(
          `当前运行实例不是打包后的 .app（${targetApp ?? "unknown"}），请在打包版应用中执行原位更新`,
        );
      }
      applyMacosAppSwap({
        archivePath,
        targetAppPath: targetApp,
        stagingDir: deps.stagingDir,
      });
    } else if (platform === "win32") {
      await installWindowsNsisPassive(archivePath);
    } else {
      throw new Error(`当前平台 (${platform}) 暂不支持自动原地更新安装`);
    }

    if (platform !== "win32" && deps.stopLocalServerBeforeInstall) {
      await deps.stopLocalServerBeforeInstall();
    }

    emitProgress({
      phase: "installed",
      downloadedBytes: 0,
      totalBytes: null,
      version: targetVersion,
      message: `v${targetVersion} 安装完成，正在原位重启桌面端与本地服务端...`,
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

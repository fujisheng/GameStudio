import { z } from "zod";
import { isSafeLanDiscoveryUrl } from "./lan-discovery.js";

export const UPDATE_MANIFEST_SCHEMA_VERSION = 1 as const;
export const DEFAULT_UPDATE_CHANNEL = "stable" as const;
export const DEFAULT_GITHUB_UPDATE_REPO = "fujisheng/GameStudio" as const;
/**
 * 固化于协议层的 Ed25519 公钥（对应 `update-manifest-ed25519.pub.b64`，绝非私钥）。
 * 供客户端与服务端同步 GitHub Release 时统一强制验签（红线 1）。
 */
export const UPDATE_MANIFEST_PUBLIC_KEY_B64 =
  "h4uM4wAS2eQrTJ8354nsxWNAvWGHJShW5wEsqiIE7cA=";

export const UpdateChannelSchema = z.enum(["stable", "lan-dev"]);
export type UpdateChannel = z.infer<typeof UpdateChannelSchema>;

export const UpdateSourceKindSchema = z.enum(["lan", "mirror", "github"]);
export type UpdateSourceKind = z.infer<typeof UpdateSourceKindSchema>;

const Sha256HexSchema = z
  .string()
  .trim()
  .regex(/^[a-f0-9]{64}$/, "必须是 64 位小写十六进制 SHA-256 摘要");

const SemverStringSchema = z
  .string()
  .trim()
  .regex(
    /^v?\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/,
    "必须是合法的 SemVer 版本号",
  );

/** Tauri v2 Updater 单个目标平台条目 */
export const TauriPlatformEntrySchema = z.object({
  signature: z.string().trim().min(1),
  url: z.string().trim().min(1),
});
export type TauriPlatformEntry = z.infer<typeof TauriPlatformEntrySchema>;

/** 桌面端更新清单（100% 兼容 Tauri v2 Updater 官方 latest.json 格式） */
export const DesktopUpdateManifestSchema = z.object({
  version: SemverStringSchema,
  notes: z.string().default(""),
  pub_date: z.string().trim().min(1),
  platforms: z.record(z.string().min(1), TauriPlatformEntrySchema),
});
export type DesktopUpdateManifest = z.infer<typeof DesktopUpdateManifestSchema>;

/** Tauri v2 动态更新接口响应格式 */
export const TauriDynamicUpdateResponseSchema = z.object({
  version: SemverStringSchema,
  notes: z.string().default(""),
  pub_date: z.string().trim().min(1),
  url: z.string().trim().min(1),
  signature: z.string().trim().min(1),
});
export type TauriDynamicUpdateResponse = z.infer<
  typeof TauriDynamicUpdateResponseSchema
>;

/** 移动端 L1 Web OTA 资源包描述 */
export const MobileWebBundleSchema = z.object({
  version: SemverStringSchema,
  buildId: z.string().trim().min(1).max(128),
  url: z.string().trim().min(1),
  sha256: Sha256HexSchema,
  signature: z.string().trim().min(1),
  sizeBytes: z.number().int().positive(),
  minNativeVersion: SemverStringSchema,
  minServerApiVersion: SemverStringSchema,
  notes: z.string().optional().default(""),
});
export type MobileWebBundle = z.infer<typeof MobileWebBundleSchema>;

/** 移动端 L2 Android 原生 APK 分架构变体描述 */
export const MobileAndroidApkAbiVariantSchema = z.object({
  url: z.string().trim().min(1),
  sha256: Sha256HexSchema,
  signature: z.string().trim().min(1).optional().default(""),
  sizeBytes: z.number().int().positive(),
});
export type MobileAndroidApkAbiVariant = z.infer<
  typeof MobileAndroidApkAbiVariantSchema
>;

/** 移动端 L2 Android 原生 APK 更新描述 */
export const MobileAndroidApkSchema = z.object({
  version: SemverStringSchema,
  versionCode: z.number().int().positive(),
  url: z.string().trim().min(1),
  sha256: Sha256HexSchema,
  signature: z.string().trim().min(1).optional().default(""),
  sizeBytes: z.number().int().positive(),
  minSdkVersion: z.number().int().min(21).default(23),
  notes: z.string().default(""),
  abis: z.record(z.string().min(1), MobileAndroidApkAbiVariantSchema).optional(),
});
export type MobileAndroidApk = z.infer<typeof MobileAndroidApkSchema>;

export interface SelectedAndroidApkArtifact {
  abi: string;
  version: string;
  versionCode: number;
  url: string;
  sha256: string;
  signature: string;
  sizeBytes: number;
  minSdkVersion: number;
  notes: string;
}

/** 按设备支持的 ABI 优先级选择最匹配的 APK，未命中时回退 universal APK */
export function selectAndroidApkForAbis(
  apk: MobileAndroidApk,
  supportedAbis?: readonly string[] | null,
): SelectedAndroidApkArtifact {
  const abiMap = apk.abis;
  if (abiMap && Array.isArray(supportedAbis)) {
    for (const rawAbi of supportedAbis) {
      const abi = String(rawAbi || "").trim();
      if (!abi) continue;
      const variant = abiMap[abi];
      if (variant) {
        return {
          abi,
          version: apk.version,
          versionCode: apk.versionCode,
          url: variant.url,
          sha256: variant.sha256,
          signature: variant.signature ?? "",
          sizeBytes: variant.sizeBytes,
          minSdkVersion: apk.minSdkVersion,
          notes: apk.notes,
        };
      }
    }
  }
  return {
    abi: "universal",
    version: apk.version,
    versionCode: apk.versionCode,
    url: apk.url,
    sha256: apk.sha256,
    signature: apk.signature ?? "",
    sizeBytes: apk.sizeBytes,
    minSdkVersion: apk.minSdkVersion,
    notes: apk.notes,
  };
}

/** 移动端 iOS 最低壳版本与 TestFlight 引导 */
export const MobileIosInfoSchema = z.object({
  minVersion: SemverStringSchema,
  testflightUrl: z.string().trim().default(""),
});
export type MobileIosInfo = z.infer<typeof MobileIosInfoSchema>;

/** 移动端双层更新清单（mobile-manifest.json） */
export const MobileUpdateManifestSchema = z.object({
  schemaVersion: z.literal(UPDATE_MANIFEST_SCHEMA_VERSION),
  channel: UpdateChannelSchema,
  publishedAt: z.string().trim().min(1),
  gitCommit: z.string().trim().min(1).max(64),
  webBundle: MobileWebBundleSchema.optional(),
  androidApk: MobileAndroidApkSchema.optional(),
  ios: MobileIosInfoSchema.optional(),
});
export type MobileUpdateManifest = z.infer<typeof MobileUpdateManifestSchema>;

/** 发布槽位历史快照记录（支持服务端一键回滚） */
export const UpdateReleaseHistoryEntrySchema = z.object({
  releaseId: z.string().trim().min(1),
  channel: UpdateChannelSchema,
  publishedAt: z.string().trim().min(1),
  version: z.string().trim().min(1),
  kind: z.enum(["web-only", "desktop", "android", "full"]),
  gitCommit: z.string().trim().default("unknown"),
  hasDesktop: z.boolean(),
  hasMobile: z.boolean(),
});
export type UpdateReleaseHistoryEntry = z.infer<
  typeof UpdateReleaseHistoryEntrySchema
>;

/** 最近一次从 GitHub Releases 同步至本机分发槽位的元信息 */
export const GithubReleaseSyncMetaSchema = z.object({
  repo: z.string().trim().min(1),
  tag: z.string().trim().min(1),
  version: z.string().trim().min(1),
  syncedAt: z.string().trim().min(1),
  releaseUrl: z.string().trim().default(""),
});
export type GithubReleaseSyncMeta = z.infer<typeof GithubReleaseSyncMetaSchema>;

/** 服务端 `GET /api/updates/status` 返回的当前分发槽位总览 */
export const UpdateDistributionStatusSchema = z.object({
  serverVersion: z.string().trim().min(1),
  channel: UpdateChannelSchema,
  hasDesktopLatest: z.boolean(),
  hasMobileManifest: z.boolean(),
  desktopLatest: DesktopUpdateManifestSchema.nullable(),
  mobileManifest: MobileUpdateManifestSchema.nullable(),
  history: z.array(UpdateReleaseHistoryEntrySchema),
  githubSync: GithubReleaseSyncMetaSchema.nullable().optional(),
});
export type UpdateDistributionStatus = z.infer<
  typeof UpdateDistributionStatusSchema
>;

/** 服务端回滚发布槽位请求体 */
export const RollbackReleaseInputSchema = z.object({
  channel: UpdateChannelSchema.default("stable"),
  releaseId: z.string().trim().min(1).max(128),
});
export type RollbackReleaseInput = z.infer<typeof RollbackReleaseInputSchema>;

/** 服务端从 GitHub Releases 拉取同步热更请求体 */
export const GithubReleaseSyncInputSchema = z.object({
  repo: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/, "GitHub 仓库格式必须为 owner/repo")
    .optional(),
  tag: z.string().trim().min(1).max(128).optional(),
  channel: UpdateChannelSchema.default("stable"),
});
export type GithubReleaseSyncInput = z.infer<typeof GithubReleaseSyncInputSchema>;

/** 服务端从 GitHub Releases 同步完成返回体 */
export const GithubReleaseSyncResultSchema = z.object({
  ok: z.literal(true),
  repo: z.string().trim().min(1),
  tag: z.string().trim().min(1),
  releaseUrl: z.string().trim(),
  channel: UpdateChannelSchema,
  version: z.string().trim().min(1),
  versionCode: z.number().int().positive().nullable(),
  webBuildId: z.string().trim().nullable(),
  syncedAssets: z.array(z.string()),
  releaseId: z.string().trim().min(1),
  syncedAt: z.string().trim().min(1),
});
export type GithubReleaseSyncResult = z.infer<typeof GithubReleaseSyncResultSchema>;

interface ParsedSemver {
  major: number;
  minor: number;
  patch: number;
  prerelease: string[];
}

function parseSemver(raw: string): ParsedSemver | null {
  const cleaned = raw.trim().replace(/^v/i, "");
  const [coreAndPre] = cleaned.split("+");
  if (!coreAndPre) return null;
  const dashIdx = coreAndPre.indexOf("-");
  const core = dashIdx >= 0 ? coreAndPre.slice(0, dashIdx) : coreAndPre;
  const pre = dashIdx >= 0 ? coreAndPre.slice(dashIdx + 1) : "";
  const parts = core.split(".");
  if (parts.length !== 3) return null;
  const major = Number.parseInt(parts[0]!, 10);
  const minor = Number.parseInt(parts[1]!, 10);
  const patch = Number.parseInt(parts[2]!, 10);
  if (
    !Number.isInteger(major) ||
    !Number.isInteger(minor) ||
    !Number.isInteger(patch) ||
    major < 0 ||
    minor < 0 ||
    patch < 0
  ) {
    return null;
  }
  return {
    major,
    minor,
    patch,
    prerelease: pre ? pre.split(".").filter(Boolean) : [],
  };
}

/** 比较两个 SemVer 字符串：a > b 返回 1，a < b 返回 -1，相等返回 0 */
export function compareSemver(a: string, b: string): -1 | 0 | 1 {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (!pa && !pb) return 0;
  if (!pa) return -1;
  if (!pb) return 1;

  if (pa.major !== pb.major) return pa.major > pb.major ? 1 : -1;
  if (pa.minor !== pb.minor) return pa.minor > pb.minor ? 1 : -1;
  if (pa.patch !== pb.patch) return pa.patch > pb.patch ? 1 : -1;

  const aPre = pa.prerelease;
  const bPre = pb.prerelease;
  if (aPre.length === 0 && bPre.length === 0) return 0;
  if (aPre.length === 0) return 1;
  if (bPre.length === 0) return -1;

  const maxLen = Math.max(aPre.length, bPre.length);
  for (let i = 0; i < maxLen; i += 1) {
    const ai = aPre[i];
    const bi = bPre[i];
    if (ai === undefined) return -1;
    if (bi === undefined) return 1;
    const aNum = /^\d+$/.test(ai) ? Number.parseInt(ai, 10) : null;
    const bNum = /^\d+$/.test(bi) ? Number.parseInt(bi, 10) : null;
    if (aNum !== null && bNum !== null) {
      if (aNum !== bNum) return aNum > bNum ? 1 : -1;
    } else if (aNum !== null) {
      return -1;
    } else if (bNum !== null) {
      return 1;
    } else if (ai !== bi) {
      return ai > bi ? 1 : -1;
    }
  }
  return 0;
}

export function isSemverGreater(candidate: string, current: string): boolean {
  return compareSemver(candidate, current) === 1;
}

export function isSemverGte(current: string, minimum: string): boolean {
  return compareSemver(current, minimum) >= 0;
}

/** 校验更新源 URL 的传输安全边界：局域网仅限私网/回环，公网镜像与 GitHub 强制 HTTPS */
export function isAllowedUpdateEndpointUrl(
  rawUrl: string,
  kind: UpdateSourceKind,
): boolean {
  const trimmed = rawUrl.trim();
  if (!trimmed) return false;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }
  if (parsed.username || parsed.password || !parsed.hostname) {
    return false;
  }
  if (kind === "lan") {
    return isSafeLanDiscoveryUrl(trimmed);
  }
  return parsed.protocol === "https:";
}

/** 构造 L1 Web OTA 规范签名载荷（绑定版本、buildId、SHA-256、体积与最低兼容壳/服务版本） */
export function buildWebBundleSigningPayload(
  bundle: Pick<
    MobileWebBundle,
    | "version"
    | "buildId"
    | "sha256"
    | "sizeBytes"
    | "minNativeVersion"
    | "minServerApiVersion"
  >,
): string {
  return [
    "gamestudio-web-v1",
    bundle.version.trim(),
    bundle.buildId.trim(),
    bundle.sha256.trim().toLowerCase(),
    String(bundle.sizeBytes),
    bundle.minNativeVersion.trim(),
    bundle.minServerApiVersion.trim(),
  ].join(":");
}

/** 构造 L2 Android APK 规范签名载荷（绑定版本、versionCode、SHA-256、体积与 minSdkVersion） */
export function buildAndroidApkSigningPayload(
  apk: Pick<
    MobileAndroidApk,
    "version" | "versionCode" | "sha256" | "sizeBytes" | "minSdkVersion"
  >,
): string {
  return [
    "gamestudio-android-apk-v1",
    apk.version.trim(),
    String(apk.versionCode),
    apk.sha256.trim().toLowerCase(),
    String(apk.sizeBytes),
    String(apk.minSdkVersion),
  ].join(":");
}

export interface MobileUpdateEvaluationInput {
  manifest: MobileUpdateManifest;
  platform: "android" | "ios";
  installedNativeVersion: string;
  installedVersionCode: number;
  currentWebBuildId: string | null;
  currentWebVersion: string;
  serverVersion: string | null;
  blacklistedVersions: string[];
}

export type MobileUpdateAction =
  | "up_to_date"
  | "web_ota"
  | "native_apk_required"
  | "native_apk_available"
  | "ios_native_required"
  | "server_upgrade_required"
  | "blocked_blacklisted";

export interface MobileUpdatePlan {
  action: MobileUpdateAction;
  reason: string;
  webBundle?: MobileWebBundle;
  androidApk?: MobileAndroidApk;
  ios?: MobileIosInfo;
}

/**
 * 移动端三方兼容性判定引擎（Native Shell ↔ Web Bundle ↔ Control Plane Server）：
 * 1. 先检查 `installedNativeVersion >= webBundle.minNativeVersion`（低于最低壳版本时严禁下发 Web OTA，直接切 L2 原生壳升级）；
 * 2. 再检查已连控制面 `serverVersion >= webBundle.minServerApiVersion`（防止前端超前破坏旧服务端会话）；
 * 3. 检查本地坏版本黑名单（防止崩溃回滚后死循环重装同一坏包）；
 * 4. 判定是否需要 L1 Web OTA 或 L2 Android APK 升级。
 */
export function evaluateMobileUpdatePlan(
  input: MobileUpdateEvaluationInput,
): MobileUpdatePlan {
  const { manifest, platform } = input;
  const webBundle = manifest.webBundle;
  const androidApk = manifest.androidApk;
  const ios = manifest.ios;

  const hasNewerAndroidApk = Boolean(
    platform === "android" &&
      androidApk &&
      (androidApk.versionCode > input.installedVersionCode ||
        isSemverGreater(androidApk.version, input.installedNativeVersion)),
  );

  if (webBundle) {
    const nativeCompatible = isSemverGte(
      input.installedNativeVersion,
      webBundle.minNativeVersion,
    );
    if (!nativeCompatible) {
      if (platform === "android" && androidApk) {
        return {
          action: "native_apk_required",
          reason: `当前原生壳版本 ${input.installedNativeVersion} 低于新版界面要求的 ${webBundle.minNativeVersion}，需先一键升级 Android 安装包`,
          androidApk,
        };
      }
      if (platform === "ios") {
        return {
          action: "ios_native_required",
          reason: `当前 iOS 壳版本 ${input.installedNativeVersion} 低于要求的 ${webBundle.minNativeVersion}，需通过 TestFlight 或 Xcode 更新原生壳`,
          ios,
        };
      }
    }

    const normalizedCurrentBuildId = input.currentWebBuildId?.trim() || "";
    const sameBuildId = Boolean(
      normalizedCurrentBuildId && webBundle.buildId === normalizedCurrentBuildId,
    );
    const webSemverCmp = compareSemver(webBundle.version, input.currentWebVersion);
    const isWebNewer = sameBuildId
      ? false
      : webSemverCmp > 0
        ? true
        : webSemverCmp < 0
          ? false
          : Boolean(normalizedCurrentBuildId);

    if (isWebNewer) {
      if (
        input.blacklistedVersions.includes(webBundle.version) ||
        input.blacklistedVersions.includes(webBundle.buildId)
      ) {
        return {
          action: "blocked_blacklisted",
          reason: `版本 ${webBundle.version} 曾触发启动回滚并已加入黑名单，已跳过自动应用`,
          webBundle,
        };
      }

      if (
        input.serverVersion &&
        !isSemverGte(input.serverVersion, webBundle.minServerApiVersion)
      ) {
        return {
          action: "server_upgrade_required",
          reason: `当前连接的服务端版本 ${input.serverVersion} 低于新版界面最低要求 ${webBundle.minServerApiVersion}，请先升级控制面服务端`,
          webBundle,
        };
      }

      return {
        action: "web_ota",
        reason: `发现兼容的新版前端资源 ${webBundle.version}（无需重装原生壳）`,
        webBundle,
        ...(hasNewerAndroidApk && androidApk ? { androidApk } : {}),
      };
    }
  }

  if (hasNewerAndroidApk && androidApk) {
    return {
      action: "native_apk_available",
      reason: `发现新版 Android 原生壳 ${androidApk.version} (b${androidApk.versionCode})`,
      androidApk,
    };
  }

  return {
    action: "up_to_date",
    reason: "当前已是最新版本",
  };
}

// ============================================================================
// Cross-runtime Ed25519 signature verification (WebCrypto + RFC 8032 fallback)
// ============================================================================

const ED25519_SPKI_PREFIX = new Uint8Array([
  0x30, 0x2a, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x03, 0x21, 0x00,
]);

function decodeBase64(raw: string): Uint8Array | null {
  const cleaned = raw.trim();
  if (!cleaned) return null;
  try {
    if (typeof Buffer !== "undefined") {
      return new Uint8Array(Buffer.from(cleaned, "base64"));
    }
    const bin = atob(cleaned);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) {
      out[i] = bin.charCodeAt(i);
    }
    return out;
  } catch {
    return null;
  }
}

function bytesToBigIntLE(bytes: Uint8Array): bigint {
  let result = 0n;
  for (let i = bytes.length - 1; i >= 0; i -= 1) {
    result = (result << 8n) + BigInt(bytes[i]!);
  }
  return result;
}

const ED_P = (1n << 255n) - 19n;
const ED_L = (1n << 252n) + 27742317777372353535851937790883648493n;
const ED_D =
  37095705934669439343138083508754565189542113879843219016388785533085940283555n;
const ED_I =
  19681161376707505956807079304988542015446066515923890162744021073123829784752n;
const ED_BY =
  46316835694926478169428394003475163141307993866256225615783033603165251855960n;
const ED_BX =
  15112221349535400772501151409588531511454012693041857206046113283949847762202n;

function mod(a: bigint, m = ED_P): bigint {
  const r = a % m;
  return r >= 0n ? r : r + m;
}

function modPow(base: bigint, exp: bigint, m: bigint): bigint {
  let result = 1n;
  let b = mod(base, m);
  let e = exp;
  while (e > 0n) {
    if (e & 1n) result = (result * b) % m;
    b = (b * b) % m;
    e >>= 1n;
  }
  return result;
}

type ExtPoint = [bigint, bigint, bigint, bigint];

const ED_NEUTRAL: ExtPoint = [0n, 1n, 1n, 0n];
const ED_BASE: ExtPoint = [ED_BX, ED_BY, 1n, mod(ED_BX * ED_BY)];

function pointAdd(p1: ExtPoint, p2: ExtPoint): ExtPoint {
  const [x1, y1, z1, t1] = p1;
  const [x2, y2, z2, t2] = p2;
  const a = mod((y1 - x1) * (y2 - x2));
  const b = mod((y1 + x1) * (y2 + x2));
  const c = mod(t1 * 2n * ED_D * t2);
  const d = mod(z1 * 2n * z2);
  const e = mod(b - a);
  const f = mod(d - c);
  const g = mod(d + c);
  const h = mod(b + a);
  return [mod(e * f), mod(g * h), mod(f * g), mod(e * h)];
}

function pointMul(point: ExtPoint, scalar: bigint): ExtPoint {
  let q: ExtPoint = ED_NEUTRAL;
  let p: ExtPoint = point;
  let s = scalar;
  while (s > 0n) {
    if (s & 1n) q = pointAdd(q, p);
    p = pointAdd(p, p);
    s >>= 1n;
  }
  return q;
}

function pointEqual(p1: ExtPoint, p2: ExtPoint): boolean {
  const [x1, y1, z1] = p1;
  const [x2, y2, z2] = p2;
  return mod(x1 * z2 - x2 * z1) === 0n && mod(y1 * z2 - y2 * z1) === 0n;
}

function decodePoint(bytes: Uint8Array): ExtPoint | null {
  if (bytes.length !== 32) return null;
  const copy = new Uint8Array(bytes);
  const sign = (copy[31]! & 0x80) >> 7;
  copy[31] = copy[31]! & 0x7f;
  const y = bytesToBigIntLE(copy);
  if (y >= ED_P) return null;
  const y2 = mod(y * y);
  const u = mod(y2 - 1n);
  const v = mod(ED_D * y2 + 1n);
  const v3 = mod(v * v * v);
  const v7 = mod(v3 * v3 * v);
  let x = mod(u * v3 * modPow(u * v7, (ED_P - 5n) >> 3n, ED_P));
  const vx2 = mod(v * x * x);
  if (vx2 === mod(-u)) {
    x = mod(x * ED_I);
  } else if (vx2 !== u) {
    return null;
  }
  if (x === 0n && sign === 1) return null;
  if (Number(x & 1n) !== sign) x = mod(-x);
  return [x, y, 1n, mod(x * y)];
}

async function sha512(data: Uint8Array): Promise<Uint8Array | null> {
  if (typeof globalThis.crypto?.subtle?.digest === "function") {
    const ab = data.buffer.slice(
      data.byteOffset,
      data.byteOffset + data.byteLength,
    ) as ArrayBuffer;
    const digest = await globalThis.crypto.subtle.digest("SHA-512", ab);
    return new Uint8Array(digest);
  }
  return null;
}

async function verifyEd25519Rfc8032Fallback(
  message: Uint8Array,
  signature: Uint8Array,
  publicKey: Uint8Array,
): Promise<boolean> {
  if (signature.length !== 64 || publicKey.length !== 32) return false;
  const rBytes = signature.subarray(0, 32);
  const sBytes = signature.subarray(32, 64);
  const s = bytesToBigIntLE(sBytes);
  if (s >= ED_L) return false;
  const aPoint = decodePoint(publicKey);
  const rPoint = decodePoint(rBytes);
  if (!aPoint || !rPoint) return false;

  const combined = new Uint8Array(32 + 32 + message.length);
  combined.set(rBytes, 0);
  combined.set(publicKey, 32);
  combined.set(message, 64);
  const hDigest = await sha512(combined);
  if (!hDigest) return false;
  const k = bytesToBigIntLE(hDigest) % ED_L;
  const lhs = pointMul(ED_BASE, s);
  const rhs = pointAdd(rPoint, pointMul(aPoint, k));
  return pointEqual(lhs, rhs);
}

/**
 * 校验 Ed25519 签名（优先使用原生 WebCrypto Ed25519，不支持的旧 WebView 自动降级到 RFC 8032 纯 TS 实现）。
 * `publicKeyBase64` 支持 32 字节 raw 公钥 Base64 或 44 字节 SPKI DER Base64。
 */
export async function verifyEd25519Signature(
  payloadUtf8: string,
  signatureBase64: string,
  publicKeyBase64: string,
): Promise<boolean> {
  const sigBytes = decodeBase64(signatureBase64);
  const pubRaw = decodeBase64(publicKeyBase64);
  if (!sigBytes || sigBytes.length !== 64 || !pubRaw) {
    return false;
  }
  const rawPub32 =
    pubRaw.length === 32
      ? pubRaw
      : pubRaw.length === 44
        ? pubRaw.subarray(12)
        : null;
  if (!rawPub32 || rawPub32.length !== 32) {
    return false;
  }
  const msgBytes = new TextEncoder().encode(payloadUtf8);

  if (typeof globalThis.crypto?.subtle?.importKey === "function") {
    try {
      const spki = new Uint8Array(ED25519_SPKI_PREFIX.length + 32);
      spki.set(ED25519_SPKI_PREFIX, 0);
      spki.set(rawPub32, ED25519_SPKI_PREFIX.length);
      const key = await globalThis.crypto.subtle.importKey(
        "spki",
        spki,
        { name: "Ed25519" },
        false,
        ["verify"],
      );
      const sigAb = sigBytes.buffer.slice(
        sigBytes.byteOffset,
        sigBytes.byteOffset + sigBytes.byteLength,
      ) as ArrayBuffer;
      const msgAb = msgBytes.buffer.slice(
        msgBytes.byteOffset,
        msgBytes.byteOffset + msgBytes.byteLength,
      ) as ArrayBuffer;
      return await globalThis.crypto.subtle.verify("Ed25519", key, sigAb, msgAb);
    } catch {
      // Fallback to pure RFC 8032 implementation on runtimes without WebCrypto Ed25519
    }
  }

  return verifyEd25519Rfc8032Fallback(msgBytes, sigBytes, rawPub32);
}

import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import { once } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  DEFAULT_GITHUB_UPDATE_REPO,
  DesktopUpdateManifestSchema,
  MobileUpdateManifestSchema,
  UPDATE_MANIFEST_PUBLIC_KEY_B64,
  UpdateChannelSchema,
  buildAndroidApkSigningPayload,
  buildWebBundleSigningPayload,
  verifyEd25519Signature,
  type DesktopUpdateManifest,
  type GithubReleaseSyncResult,
  type MobileUpdateManifest,
  type UpdateChannel,
} from "@gamestudio/protocol";
import { ServiceError } from "./json-helpers.js";

const GITHUB_REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const SAFE_ASSET_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,160}$/;
const DEFAULT_GITHUB_API_BASE = "https://api.github.com";

interface GitHubReleaseAsset {
  id: number;
  name: string;
  url: string;
  browser_download_url?: string;
  size?: number;
}

interface GitHubReleaseResponse {
  tag_name: string;
  html_url?: string;
  published_at?: string;
  assets?: GitHubReleaseAsset[];
}

export interface SyncReleaseFromGitHubOptions {
  repo?: string;
  tag?: string;
  channel?: UpdateChannel;
  releasesDir: string;
  token?: string | null;
  apiBaseUrl?: string;
  publicKeyBase64?: string;
  stagingParentDir?: string;
  timeoutMs?: number;
  now?: Date;
}

function atomicWrite(filePath: string, content: string | Buffer): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, content);
  fs.renameSync(tmpPath, filePath);
}

function formatStamp(date: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${date.getUTCFullYear()}${p(date.getUTCMonth() + 1)}${p(date.getUTCDate())}-${p(date.getUTCHours())}${p(date.getUTCMinutes())}${p(date.getUTCSeconds())}Z`;
}

function assertSafeAssetName(raw: string): string {
  const base = path.posix.basename(raw.trim().split("?")[0] || "");
  if (!base || !SAFE_ASSET_NAME_RE.test(base) || base.includes("..")) {
    throw new ServiceError(`非法的更新产物文件名: ${raw}`, 400, "INVALID_GITHUB_ASSET_NAME");
  }
  return base;
}

function parseSha256Sums(content: string): Map<string, string> {
  const map = new Map<string, string>();
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const match = /^([a-fA-F0-9]{64})\s+\*?(.+)$/.exec(line);
    if (!match) continue;
    map.set(path.posix.basename(match[2]!.trim()), match[1]!.toLowerCase());
  }
  return map;
}

/**
 * 解析服务端 GitHub 鉴权 Token（绝不落盘、绝不打印至日志）：
 * 1. 显式传入的 token；
 * 2. 环境变量 `STUDIO_GITHUB_TOKEN` / `GITHUB_TOKEN` / `GH_TOKEN`；
 * 3. 本机已登录的 `gh auth token`（私有仓库零额外配置即用）。
 */
export function resolveGithubAuthToken(explicitToken?: string | null): string | null {
  if (typeof explicitToken === "string" && explicitToken.trim()) {
    return explicitToken.trim();
  }
  const fromEnv =
    process.env.STUDIO_GITHUB_TOKEN?.trim() ||
    process.env.GITHUB_TOKEN?.trim() ||
    process.env.GH_TOKEN?.trim();
  if (fromEnv) {
    return fromEnv;
  }
  try {
    const out = execFileSync("gh", ["auth", "token"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 3000,
      windowsHide: true,
    }).trim();
    return out || null;
  } catch {
    return null;
  }
}

function assertAllowedDownloadUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new ServiceError(`无效的 GitHub 下载地址: ${rawUrl}`, 400, "INVALID_GITHUB_DOWNLOAD_URL");
  }
  const isLoopback =
    parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost" || parsed.hostname === "::1";
  if (parsed.protocol !== "https:" && !isLoopback) {
    throw new ServiceError(
      `拒绝通过非 HTTPS 下载 GitHub Release 资产: ${parsed.origin}`,
      400,
      "INSECURE_GITHUB_DOWNLOAD_URL",
    );
  }
  return parsed;
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 安全下载 GitHub Release 资产：
 * - 第一跳请求 GitHub API 端点携带 `Authorization: Bearer` 与 `Accept: application/octet-stream`（`redirect: "manual"`）；
 * - 若返回 301/302/303/307/308 重定向至签名 CDN/S3 地址，第二跳强制剥离 `Authorization` 请求头，杜绝 Token 泄露。
 */
async function openAssetResponseFollowingSafeRedirects(
  asset: GitHubReleaseAsset,
  token: string | null,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<Response> {
  const initialUrl = assertAllowedDownloadUrl(asset.url);
  const initialWasHttps = initialUrl.protocol === "https:";
  let currentUrl = initialUrl;
  let currentOrigin = initialUrl.origin;

  const baseHeaders: Record<string, string> = {
    Accept: "application/octet-stream",
    "User-Agent": "GameStudio-Release-Sync/1.0",
    "X-GitHub-Api-Version": "2022-11-28",
  };
  let sendAuth = Boolean(token);

  for (let hop = 0; hop <= 10; hop += 1) {
    const reqHeaders = { ...baseHeaders };
    if (sendAuth && token) {
      reqHeaders.Authorization = `Bearer ${token}`;
    }
    const res = signal
      ? await fetch(currentUrl.toString(), {
          method: "GET",
          headers: reqHeaders,
          redirect: "manual",
          signal,
        })
      : await fetchWithTimeout(
          currentUrl.toString(),
          {
            method: "GET",
            headers: reqHeaders,
            redirect: "manual",
          },
          timeoutMs,
        );

    if (
      res.status === 301 ||
      res.status === 302 ||
      res.status === 303 ||
      res.status === 307 ||
      res.status === 308
    ) {
      const location = res.headers.get("location");
      if (!location) {
        throw new ServiceError(
          `GitHub 资产 ${asset.name} 重定向缺少 Location 头`,
          502,
          "GITHUB_ASSET_REDIRECT_MISSING",
        );
      }
      const nextUrl = assertAllowedDownloadUrl(new URL(location, currentUrl).toString());
      if (initialWasHttps && nextUrl.protocol !== "https:") {
        throw new ServiceError(
          `拒绝将 GitHub 资产 ${asset.name} 的 HTTPS 下载降级为明文 HTTP: ${nextUrl.origin}`,
          502,
          "GITHUB_ASSET_DOWNGRADE_BLOCKED",
        );
      }
      if (nextUrl.origin !== currentOrigin) {
        sendAuth = false;
      }
      currentUrl = nextUrl;
      currentOrigin = nextUrl.origin;
      continue;
    }

    if (!res.ok) {
      throw new ServiceError(
        `下载 GitHub 资产 ${asset.name} 失败 (HTTP ${res.status})`,
        502,
        "GITHUB_ASSET_DOWNLOAD_FAILED",
      );
    }
    return res;
  }

  throw new ServiceError(
    `GitHub 资产 ${asset.name} 重定向次数超过上限（10 次）`,
    502,
    "GITHUB_ASSET_REDIRECT_LIMIT",
  );
}

async function downloadGitHubAssetBytes(
  asset: GitHubReleaseAsset,
  token: string | null,
  timeoutMs: number,
): Promise<Buffer> {
  const res = await openAssetResponseFollowingSafeRedirects(asset, token, timeoutMs);
  return Buffer.from(await res.arrayBuffer());
}

/**
 * 流式下载 GitHub Release 大体积二进制资产至暂存文件，边写边算 SHA-256：
 * - 空闲超时（idleTimeoutMs）在每次收到数据块后重置，避免 154-191 MB 安装包在慢速网络下被 60s 总超时误杀；
 * - 跨源重定向自动剥离 Authorization，并阻止 HTTPS -> HTTP 降级。
 */
async function downloadGitHubAssetToFile(
  asset: GitHubReleaseAsset,
  destPath: string,
  opts: {
    token: string | null;
    idleTimeoutMs: number;
    maxTotalTimeoutMs: number;
  },
): Promise<{ sha256: string; sizeBytes: number }> {
  const controller = new AbortController();
  let abortedReason: "idle" | "total" | null = null;
  let idleTimer: ReturnType<typeof setTimeout> | null = null;
  const resetIdle = () => {
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      abortedReason = "idle";
      controller.abort();
    }, opts.idleTimeoutMs);
  };
  const totalTimer = setTimeout(() => {
    abortedReason = "total";
    controller.abort();
  }, opts.maxTotalTimeoutMs);
  resetIdle();

  const out = fs.createWriteStream(destPath);
  let streamError: Error | null = null;
  const onStreamErr = (err: Error) => {
    streamError = err;
  };
  out.on("error", onStreamErr);
  const hash = crypto.createHash("sha256");
  let sizeBytes = 0;

  try {
    const res = await openAssetResponseFollowingSafeRedirects(
      asset,
      opts.token,
      opts.idleTimeoutMs,
      controller.signal,
    );
    if (!res.body) {
      const buf = Buffer.from(await res.arrayBuffer());
      resetIdle();
      hash.update(buf);
      sizeBytes = buf.length;
      if (!out.write(buf)) {
        await once(out, "drain");
      }
    } else {
      const reader = res.body.getReader();
      while (true) {
        if (streamError) throw streamError;
        const { done, value } = await reader.read();
        if (done) break;
        if (value && value.byteLength > 0) {
          resetIdle();
          const chunk = Buffer.from(value);
          hash.update(chunk);
          sizeBytes += chunk.byteLength;
          if (!out.write(chunk)) {
            await once(out, "drain");
          }
        }
      }
    }
    if (streamError) throw streamError;
    await new Promise<void>((resolve, reject) => {
      const handleClose = () => {
        out.off("error", handleErr);
        if (streamError) reject(streamError);
        else resolve();
      };
      const handleErr = (err: Error) => {
        out.off("close", handleClose);
        reject(err);
      };
      out.once("close", handleClose);
      out.once("error", handleErr);
      out.end();
    });
    return { sha256: hash.digest("hex"), sizeBytes };
  } catch (err) {
    out.destroy();
    fs.rmSync(destPath, { force: true });
    if (abortedReason === "idle") {
      throw new ServiceError(
        `下载 GitHub 资产 ${asset.name} 空闲超时（超过 ${Math.round(opts.idleTimeoutMs / 1000)} 秒无数据）`,
        504,
        "GITHUB_ASSET_TIMEOUT",
      );
    }
    if (abortedReason === "total") {
      throw new ServiceError(
        `下载 GitHub 资产 ${asset.name} 总耗时超过上限`,
        504,
        "GITHUB_ASSET_TIMEOUT",
      );
    }
    throw err;
  } finally {
    if (idleTimer) clearTimeout(idleTimer);
    clearTimeout(totalTimer);
  }
}

/**
 * 从 GitHub Releases（兼容私有仓库与公开仓库）拉取最新或指定 Tag 发布包，
 * 完成 Ed25519 验签 + 全文件 SHA-256 校验后原子落盘到 `$STUDIO_DATA_DIR/releases/<channel>/`，
 * 让现有桌面端（Tauri）与手机端（L1 Web OTA / L2 APK）热更通道立即感知并拉取最新版本。
 */
export async function syncReleaseFromGitHub(
  options: SyncReleaseFromGitHubOptions,
): Promise<GithubReleaseSyncResult> {
  const repo = (
    options.repo?.trim() ||
    process.env.STUDIO_GITHUB_UPDATE_REPO?.trim() ||
    DEFAULT_GITHUB_UPDATE_REPO
  )
    .replace(/^https?:\/\/github\.com\//i, "")
    .replace(/\.git$/i, "")
    .replace(/\/+$/, "");

  if (!GITHUB_REPO_RE.test(repo)) {
    throw new ServiceError(
      `无效的 GitHub 仓库标识: ${repo}（格式应为 owner/repo）`,
      400,
      "INVALID_GITHUB_REPO",
    );
  }

  const channel: UpdateChannel = UpdateChannelSchema.parse(options.channel || "stable");
  const apiBase = (options.apiBaseUrl?.trim() || DEFAULT_GITHUB_API_BASE).replace(/\/+$/, "");
  assertAllowedDownloadUrl(apiBase);

  const timeoutMs = options.timeoutMs ?? 60_000;
  const token = resolveGithubAuthToken(options.token);
  const publicKeyBase64 = options.publicKeyBase64?.trim() || UPDATE_MANIFEST_PUBLIC_KEY_B64;
  const now = options.now instanceof Date ? options.now : new Date();

  const releaseApiUrl = options.tag?.trim()
    ? `${apiBase}/repos/${repo}/releases/tags/${encodeURIComponent(options.tag.trim())}`
    : `${apiBase}/repos/${repo}/releases/latest`;

  const apiHeaders: Record<string, string> = {
    Accept: "application/vnd.github+json",
    "User-Agent": "GameStudio-Release-Sync/1.0",
    "X-GitHub-Api-Version": "2022-11-28",
  };
  if (token) {
    apiHeaders.Authorization = `Bearer ${token}`;
  }

  const releaseRes = await fetchWithTimeout(
    releaseApiUrl,
    { method: "GET", headers: apiHeaders },
    timeoutMs,
  );
  if (releaseRes.status === 401 || releaseRes.status === 403) {
    throw new ServiceError(
      `GitHub API 鉴权失败 (HTTP ${releaseRes.status})：私有仓库需在本机执行 gh auth login 或设置 STUDIO_GITHUB_TOKEN`,
      502,
      "GITHUB_AUTH_FAILED",
    );
  }
  if (releaseRes.status === 404) {
    throw new ServiceError(
      `未在 GitHub 仓库 ${repo} 找到${options.tag ? ` Tag ${options.tag}` : "最新 Release"}（若为私有仓库，请确认本机已登录 gh 或配置 STUDIO_GITHUB_TOKEN）`,
      404,
      "GITHUB_RELEASE_NOT_FOUND",
    );
  }
  if (!releaseRes.ok) {
    throw new ServiceError(
      `查询 GitHub Release 失败 (HTTP ${releaseRes.status})`,
      502,
      "GITHUB_API_ERROR",
    );
  }

  const releaseJson = (await releaseRes.json()) as GitHubReleaseResponse;
  const assets = Array.isArray(releaseJson.assets) ? releaseJson.assets : [];
  const assetByName = new Map<string, GitHubReleaseAsset>();
  for (const asset of assets) {
    if (asset && typeof asset.name === "string" && typeof asset.url === "string") {
      assetByName.set(asset.name, asset);
    }
  }

  const mobileManifestAsset = assetByName.get("mobile-manifest.json");
  if (!mobileManifestAsset) {
    throw new ServiceError(
      `GitHub Release ${releaseJson.tag_name} 缺少 mobile-manifest.json`,
      502,
      "GITHUB_RELEASE_MISSING_MANIFEST",
    );
  }

  const rawMobileBuf = await downloadGitHubAssetBytes(mobileManifestAsset, token, timeoutMs);
  let mobileManifest: MobileUpdateManifest;
  try {
    mobileManifest = MobileUpdateManifestSchema.parse(JSON.parse(rawMobileBuf.toString("utf8")));
  } catch (err) {
    throw new ServiceError(
      `GitHub Release mobile-manifest.json 格式校验失败: ${err instanceof Error ? err.message : String(err)}`,
      502,
      "INVALID_GITHUB_MOBILE_MANIFEST",
    );
  }

  // 强验签：Ed25519 校验通过才允许继续拉取二进制资产（红线 1）
  if (mobileManifest.webBundle) {
    const ok = await verifyEd25519Signature(
      buildWebBundleSigningPayload(mobileManifest.webBundle),
      mobileManifest.webBundle.signature,
      publicKeyBase64,
    );
    if (!ok) {
      throw new ServiceError(
        "GitHub Release webBundle Ed25519 签名校验失败，已中止同步",
        502,
        "GITHUB_WEB_SIGNATURE_INVALID",
      );
    }
  }
  if (mobileManifest.androidApk?.signature) {
    const ok = await verifyEd25519Signature(
      buildAndroidApkSigningPayload(mobileManifest.androidApk),
      mobileManifest.androidApk.signature,
      publicKeyBase64,
    );
    if (!ok) {
      throw new ServiceError(
        "GitHub Release androidApk Ed25519 签名校验失败，已中止同步",
        502,
        "GITHUB_APK_SIGNATURE_INVALID",
      );
    }
  }
  if (mobileManifest.androidApk?.abis) {
    for (const [abi, variant] of Object.entries(mobileManifest.androidApk.abis)) {
      if (!variant.signature) continue;
      const ok = await verifyEd25519Signature(
        buildAndroidApkSigningPayload({
          version: mobileManifest.androidApk.version,
          versionCode: mobileManifest.androidApk.versionCode,
          sha256: variant.sha256,
          sizeBytes: variant.sizeBytes,
          minSdkVersion: mobileManifest.androidApk.minSdkVersion,
        }),
        variant.signature,
        publicKeyBase64,
      );
      if (!ok) {
        throw new ServiceError(
          `GitHub Release androidApk.abis[${abi}] Ed25519 签名校验失败，已中止同步`,
          502,
          "GITHUB_APK_SIGNATURE_INVALID",
        );
      }
    }
  }

  let desktopManifest: DesktopUpdateManifest | null = null;
  const desktopManifestAsset = assetByName.get("latest.json");
  if (desktopManifestAsset) {
    const rawDesktopBuf = await downloadGitHubAssetBytes(desktopManifestAsset, token, timeoutMs);
    try {
      desktopManifest = DesktopUpdateManifestSchema.parse(
        JSON.parse(rawDesktopBuf.toString("utf8")),
      );
    } catch (err) {
      throw new ServiceError(
        `GitHub Release latest.json 格式校验失败: ${err instanceof Error ? err.message : String(err)}`,
        502,
        "INVALID_GITHUB_DESKTOP_MANIFEST",
      );
    }
  }

  let shaSums = new Map<string, string>();
  let rawChecksumText: string | null = null;
  const checksumAsset = assetByName.get("SHA256SUMS.txt");
  if (checksumAsset) {
    const rawSumBuf = await downloadGitHubAssetBytes(checksumAsset, token, timeoutMs);
    rawChecksumText = rawSumBuf.toString("utf8");
    shaSums = parseSha256Sums(rawChecksumText);
  }

  const releasesDir = path.resolve(options.releasesDir);
  const stagingParent =
    options.stagingParentDir?.trim() ||
    process.env.TMPDIR?.trim() ||
    path.join(releasesDir, ".staging");
  fs.mkdirSync(stagingParent, { recursive: true });
  const stagingDir = fs.mkdtempSync(path.join(stagingParent, "gs-gh-sync-"));

  try {
    const stagedFiles = new Map<string, string>();
    const syncedAssets: string[] = [];

    const downloadAndVerify = async (fileName: string, expectedSha256?: string) => {
      const safeName = assertSafeAssetName(fileName);
      if (stagedFiles.has(safeName)) {
        return;
      }
      const asset = assetByName.get(safeName);
      if (!asset) {
        throw new ServiceError(
          `GitHub Release ${releaseJson.tag_name} 缺少清单引用的产物文件: ${safeName}`,
          502,
          "GITHUB_RELEASE_ASSET_MISSING",
        );
      }
      const stagedPath = path.join(stagingDir, safeName);
      const { sha256: actualSha } = await downloadGitHubAssetToFile(asset, stagedPath, {
        token,
        idleTimeoutMs: timeoutMs,
        maxTotalTimeoutMs: Math.max(timeoutMs * 15, 15 * 60_000),
      });
      const expected = expectedSha256?.toLowerCase() || shaSums.get(safeName);
      if (expected && actualSha !== expected) {
        fs.rmSync(stagedPath, { force: true });
        throw new ServiceError(
          `资产 ${safeName} SHA-256 校验失败（期望 ${expected}，实际 ${actualSha}），已中止同步`,
          502,
          "GITHUB_ASSET_SHA256_MISMATCH",
        );
      }
      stagedFiles.set(safeName, stagedPath);
      syncedAssets.push(safeName);
    };

    const rewrittenMobile: MobileUpdateManifest = {
      ...mobileManifest,
      channel,
    };

    if (mobileManifest.webBundle) {
      const zipName = assertSafeAssetName(mobileManifest.webBundle.url);
      await downloadAndVerify(zipName, mobileManifest.webBundle.sha256);
      rewrittenMobile.webBundle = {
        ...mobileManifest.webBundle,
        url: `artifacts/${zipName}`,
      };
    }

    if (mobileManifest.androidApk) {
      const apkName = assertSafeAssetName(mobileManifest.androidApk.url);
      const rewrittenAbis: NonNullable<typeof mobileManifest.androidApk.abis> = {};
      if (mobileManifest.androidApk.abis) {
        for (const [abi, variant] of Object.entries(mobileManifest.androidApk.abis)) {
          const abiName = assertSafeAssetName(variant.url);
          if (assetByName.has(abiName)) {
            await downloadAndVerify(abiName, variant.sha256);
            rewrittenAbis[abi] = { ...variant, url: `artifacts/${abiName}` };
          } else {
            assertAllowedDownloadUrl(variant.url);
            rewrittenAbis[abi] = { ...variant };
          }
        }
      }
      const hasAbis = Object.keys(rewrittenAbis).length > 0;
      if (assetByName.has(apkName)) {
        await downloadAndVerify(apkName, mobileManifest.androidApk.sha256);
        rewrittenMobile.androidApk = {
          ...mobileManifest.androidApk,
          url: `artifacts/${apkName}`,
          ...(hasAbis ? { abis: rewrittenAbis } : {}),
        };
      } else if (hasAbis) {
        rewrittenMobile.androidApk = {
          ...mobileManifest.androidApk,
          abis: rewrittenAbis,
        };
      }
    }

    let rewrittenDesktop: DesktopUpdateManifest | null = null;
    if (desktopManifest) {
      const platforms: DesktopUpdateManifest["platforms"] = {};
      for (const [platformKey, entry] of Object.entries(desktopManifest.platforms)) {
        const tarName = assertSafeAssetName(entry.url);
        await downloadAndVerify(tarName);
        platforms[platformKey] = {
          signature: entry.signature,
          url: `artifacts/${tarName}`,
        };
      }
      rewrittenDesktop = {
        ...desktopManifest,
        platforms,
      };
    }

    // 全部校验通过后，原子落盘至发布槽位并写入历史回滚快照
    const slotDir = path.join(releasesDir, channel);
    const artifactsDir = path.join(slotDir, "artifacts");
    fs.mkdirSync(artifactsDir, { recursive: true });

    for (const [safeName, stagedPath] of stagedFiles.entries()) {
      const destPath = path.join(artifactsDir, safeName);
      const tmpDest = `${destPath}.${process.pid}.${Date.now()}.tmp`;
      fs.copyFileSync(stagedPath, tmpDest);
      fs.renameSync(tmpDest, destPath);
    }

    const mobileJsonStr = `${JSON.stringify(rewrittenMobile, null, 2)}\n`;
    atomicWrite(path.join(slotDir, "mobile-manifest.json"), mobileJsonStr);

    let desktopJsonStr: string | null = null;
    if (rewrittenDesktop) {
      desktopJsonStr = `${JSON.stringify(rewrittenDesktop, null, 2)}\n`;
      atomicWrite(path.join(slotDir, "latest.json"), desktopJsonStr);
    }

    if (rawChecksumText) {
      atomicWrite(path.join(slotDir, "SHA256SUMS.txt"), rawChecksumText);
    }

    const resolvedVersion =
      rewrittenDesktop?.version ||
      rewrittenMobile.webBundle?.version ||
      rewrittenMobile.androidApk?.version ||
      releaseJson.tag_name.replace(/^v/i, "");

    const syncedAt = now.toISOString();
    const releaseUrl =
      releaseJson.html_url || `https://github.com/${repo}/releases/tag/${releaseJson.tag_name}`;

    atomicWrite(
      path.join(slotDir, "github-sync-meta.json"),
      `${JSON.stringify(
        {
          repo,
          tag: releaseJson.tag_name,
          version: resolvedVersion,
          syncedAt,
          releaseUrl,
        },
        null,
        2,
      )}\n`,
    );

    const kind =
      rewrittenDesktop && rewrittenMobile.androidApk
        ? "full"
        : rewrittenDesktop
          ? "desktop"
          : rewrittenMobile.androidApk
            ? "android"
            : "web-only";
    const releaseId = `rel-gh-${releaseJson.tag_name.replace(/[^A-Za-z0-9._-]/g, "_")}-${formatStamp(now)}`;
    const historyDir = path.join(releasesDir, "history", channel, releaseId);
    fs.mkdirSync(historyDir, { recursive: true });
    atomicWrite(path.join(historyDir, "mobile-manifest.json"), mobileJsonStr);
    if (desktopJsonStr) {
      atomicWrite(path.join(historyDir, "latest.json"), desktopJsonStr);
    }
    atomicWrite(
      path.join(historyDir, "release-meta.json"),
      `${JSON.stringify(
        {
          releaseId,
          channel,
          publishedAt: syncedAt,
          version: resolvedVersion,
          kind,
          gitCommit: rewrittenMobile.gitCommit,
          hasDesktop: Boolean(rewrittenDesktop),
          hasMobile: true,
        },
        null,
        2,
      )}\n`,
    );

    return {
      ok: true,
      repo,
      tag: releaseJson.tag_name,
      releaseUrl,
      channel,
      version: resolvedVersion,
      versionCode: rewrittenMobile.androidApk?.versionCode ?? null,
      webBuildId: rewrittenMobile.webBundle?.buildId ?? null,
      syncedAssets,
      releaseId,
      syncedAt,
    };
  } finally {
    fs.rmSync(stagingDir, { recursive: true, force: true });
  }
}

export function resolveDefaultStagingDir(): string {
  return process.env.TMPDIR?.trim() || os.tmpdir();
}

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  DesktopUpdateManifestSchema,
  GithubReleaseSyncMetaSchema,
  MobileUpdateManifestSchema,
  UpdateChannelSchema,
  UpdateReleaseHistoryEntrySchema,
  isSemverGreater,
  type DesktopUpdateManifest,
  type GithubReleaseSyncInput,
  type GithubReleaseSyncMeta,
  type GithubReleaseSyncResult,
  type MobileUpdateManifest,
  type TauriDynamicUpdateResponse,
  type UpdateChannel,
  type UpdateDistributionStatus,
  type UpdateReleaseHistoryEntry,
} from "@gamestudio/protocol";
import { syncReleaseFromGitHub } from "./github-release-sync.js";
import { ServiceError } from "./json-helpers.js";

const SAFE_SEGMENT_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,160}$/;

const ARTIFACT_MIME_BY_EXT: Readonly<Record<string, string>> = {
  ".zip": "application/zip",
  ".apk": "application/vnd.android.package-archive",
  ".gz": "application/gzip",
  ".tgz": "application/gzip",
  ".dmg": "application/x-apple-diskimage",
  ".exe": "application/vnd.microsoft.portable-executable",
  ".msi": "application/x-msi",
  ".sig": "text/plain; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
};

function readServerPackageVersion(): string {
  try {
    const currentDir = path.dirname(fileURLToPath(import.meta.url));
    const candidates = [
      path.resolve(currentDir, "../../package.json"),
      path.resolve(currentDir, "../../../package.json"),
    ];
    for (const candidate of candidates) {
      if (fs.existsSync(candidate)) {
        const parsed = JSON.parse(fs.readFileSync(candidate, "utf8")) as {
          version?: unknown;
        };
        if (typeof parsed.version === "string" && parsed.version.trim()) {
          return parsed.version.trim();
        }
      }
    }
  } catch {
    // ignore
  }
  return "0.4.0";
}

function parseChannel(raw: unknown): UpdateChannel {
  const input = typeof raw === "string" && raw.trim() ? raw.trim() : "stable";
  const parsed = UpdateChannelSchema.safeParse(input);
  if (!parsed.success) {
    throw new ServiceError(`无效的更新通道: ${input}`, 400, "INVALID_UPDATE_CHANNEL");
  }
  return parsed.data;
}

function assertSafeFilename(raw: string, label = "文件名"): string {
  const trimmed = raw.trim();
  if (
    !trimmed ||
    trimmed.includes("/") ||
    trimmed.includes("\\") ||
    trimmed.includes("..") ||
    path.basename(trimmed) !== trimmed ||
    !SAFE_SEGMENT_RE.test(trimmed)
  ) {
    throw new ServiceError(`非法${label}: ${raw}`, 400, "INVALID_UPDATE_PATH");
  }
  return trimmed;
}

function atomicWriteFile(filePath: string, content: string): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, content, "utf8");
  fs.renameSync(tmpPath, filePath);
}

export interface ResolvedUpdateArtifact {
  filePath: string;
  fileName: string;
  sizeBytes: number;
  etag: string;
  contentType: string;
}

/**
 * 服务端本地/局域网更新分发服务（读写 `$STUDIO_DATA_DIR/releases/` 外置盘槽位）：
 * - 严格路径穿越防御与通道白名单校验；
 * - 按请求 Host 动态拼装局域网产物下载 URL（无需在清单里硬编码变化中的局域网 IP）；
 * - 支持历史快照列表与原子化一键回滚。
 */
export class UpdateDistributionService {
  readonly releasesRoot: string;
  readonly serverVersion: string;

  constructor(options: { dataDir: string; releasesDir?: string }) {
    this.releasesRoot = path.resolve(
      options.releasesDir?.trim() || path.join(options.dataDir, "releases"),
    );
    this.serverVersion = readServerPackageVersion();
  }

  getChannelDir(channel: UpdateChannel): string {
    return path.join(this.releasesRoot, channel);
  }

  getArtifactsDir(channel: UpdateChannel): string {
    return path.join(this.getChannelDir(channel), "artifacts");
  }

  getHistoryRoot(channel: UpdateChannel): string {
    return path.join(this.releasesRoot, "history", channel);
  }

  private rewriteArtifactUrl(
    rawUrl: string,
    channel: UpdateChannel,
    baseOrigin: string | null,
  ): string {
    const trimmed = rawUrl.trim();
    if (!baseOrigin) {
      return trimmed;
    }
    const cleanOrigin = baseOrigin.replace(/\/+$/, "");

    if (/^https?:\/\//i.test(trimmed)) {
      return trimmed;
    }
    if (trimmed.startsWith("/api/updates/artifacts/")) {
      return `${cleanOrigin}${trimmed}`;
    }
    if (trimmed.startsWith("artifacts/")) {
      const fileName = assertSafeFilename(trimmed.slice("artifacts/".length));
      return `${cleanOrigin}/api/updates/artifacts/${channel}/${encodeURIComponent(fileName)}`;
    }
    if (SAFE_SEGMENT_RE.test(trimmed)) {
      return `${cleanOrigin}/api/updates/artifacts/${channel}/${encodeURIComponent(trimmed)}`;
    }
    return trimmed;
  }

  private readDesktopLatestRaw(channel: UpdateChannel): DesktopUpdateManifest | null {
    const manifestPath = path.join(this.getChannelDir(channel), "latest.json");
    if (!fs.existsSync(manifestPath)) {
      return null;
    }
    try {
      const parsed = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
      const checked = DesktopUpdateManifestSchema.safeParse(parsed);
      return checked.success ? checked.data : null;
    } catch {
      return null;
    }
  }

  private readMobileManifestRaw(channel: UpdateChannel): MobileUpdateManifest | null {
    const manifestPath = path.join(this.getChannelDir(channel), "mobile-manifest.json");
    if (!fs.existsSync(manifestPath)) {
      return null;
    }
    try {
      const parsed = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
      const checked = MobileUpdateManifestSchema.safeParse(parsed);
      return checked.success ? checked.data : null;
    } catch {
      return null;
    }
  }

  getDesktopLatestManifest(
    rawChannel: unknown,
    baseOrigin: string | null,
  ): DesktopUpdateManifest | null {
    const channel = parseChannel(rawChannel);
    const raw = this.readDesktopLatestRaw(channel);
    if (!raw) return null;

    const platforms: DesktopUpdateManifest["platforms"] = {};
    for (const [key, entry] of Object.entries(raw.platforms)) {
      platforms[key] = {
        signature: entry.signature,
        url: this.rewriteArtifactUrl(entry.url, channel, baseOrigin),
      };
    }

    return {
      ...raw,
      platforms,
    };
  }

  /**
   * 响应 Tauri v2 Updater 动态查询 `GET /api/updates/desktop/:target/:arch/:current_version`：
   * - 无可用更新或当前版本 >= 最新版本时返回 `null`（路由返回 204 No Content）；
   * - 有更高版本且匹配 `target-arch` 时返回单目标更新描述。
   */
  getDesktopDynamicUpdate(params: {
    target: string;
    arch: string;
    currentVersion: string;
    channel?: unknown;
    baseOrigin: string | null;
  }): TauriDynamicUpdateResponse | null {
    const channel = parseChannel(params.channel);
    const latest = this.getDesktopLatestManifest(channel, params.baseOrigin);
    if (!latest) return null;
    if (!isSemverGreater(latest.version, params.currentVersion)) {
      return null;
    }

    const platformKey = `${params.target.trim().toLowerCase()}-${params.arch.trim().toLowerCase()}`;
    const entry =
      latest.platforms[platformKey] ??
      (platformKey === "darwin-arm64" ? latest.platforms["darwin-aarch64"] : undefined) ??
      (platformKey === "darwin-aarch64" ? latest.platforms["darwin-universal"] : undefined);

    if (!entry) {
      return null;
    }

    return {
      version: latest.version,
      notes: latest.notes,
      pub_date: latest.pub_date,
      url: entry.url,
      signature: entry.signature,
    };
  }

  getMobileManifest(
    rawChannel: unknown,
    baseOrigin: string | null,
  ): MobileUpdateManifest | null {
    const channel = parseChannel(rawChannel);
    const raw = this.readMobileManifestRaw(channel);
    if (!raw) return null;

    return {
      ...raw,
      ...(raw.webBundle
        ? {
            webBundle: {
              ...raw.webBundle,
              url: this.rewriteArtifactUrl(raw.webBundle.url, channel, baseOrigin),
            },
          }
        : {}),
      ...(raw.androidApk
        ? {
            androidApk: {
              ...raw.androidApk,
              url: this.rewriteArtifactUrl(raw.androidApk.url, channel, baseOrigin),
              ...(raw.androidApk.abis
                ? {
                    abis: Object.fromEntries(
                      Object.entries(raw.androidApk.abis).map(([abi, variant]) => [
                        abi,
                        {
                          ...variant,
                          url: this.rewriteArtifactUrl(variant.url, channel, baseOrigin),
                        },
                      ]),
                    ),
                  }
                : {}),
            },
          }
        : {}),
    };
  }

  listHistory(rawChannel: unknown): UpdateReleaseHistoryEntry[] {
    const channel = parseChannel(rawChannel);
    const histRoot = this.getHistoryRoot(channel);
    if (!fs.existsSync(histRoot)) {
      return [];
    }
    const entries: UpdateReleaseHistoryEntry[] = [];
    for (const dirent of fs.readdirSync(histRoot, { withFileTypes: true })) {
      if (!dirent.isDirectory()) continue;
      const metaPath = path.join(histRoot, dirent.name, "release-meta.json");
      if (!fs.existsSync(metaPath)) continue;
      try {
        const parsed = JSON.parse(fs.readFileSync(metaPath, "utf8"));
        const checked = UpdateReleaseHistoryEntrySchema.safeParse(parsed);
        if (checked.success) {
          entries.push(checked.data);
        }
      } catch {
        // skip corrupted history metadata
      }
    }
    return entries.sort((a, b) => b.publishedAt.localeCompare(a.publishedAt));
  }

  private readGithubSyncMeta(channel: UpdateChannel): GithubReleaseSyncMeta | null {
    const metaPath = path.join(this.getChannelDir(channel), "github-sync-meta.json");
    if (!fs.existsSync(metaPath)) {
      return null;
    }
    try {
      const parsed = JSON.parse(fs.readFileSync(metaPath, "utf8"));
      const checked = GithubReleaseSyncMetaSchema.safeParse(parsed);
      return checked.success ? checked.data : null;
    } catch {
      return null;
    }
  }

  getStatus(rawChannel: unknown, baseOrigin: string | null): UpdateDistributionStatus {
    const channel = parseChannel(rawChannel);
    const desktopLatest = this.getDesktopLatestManifest(channel, baseOrigin);
    const mobileManifest = this.getMobileManifest(channel, baseOrigin);
    const history = this.listHistory(channel);
    const githubSync = this.readGithubSyncMeta(channel);
    return {
      serverVersion: this.serverVersion,
      channel,
      hasDesktopLatest: Boolean(desktopLatest),
      hasMobileManifest: Boolean(mobileManifest),
      desktopLatest,
      mobileManifest,
      history,
      githubSync,
    };
  }

  async syncFromGitHub(
    input: Partial<GithubReleaseSyncInput>,
    baseOrigin: string | null,
  ): Promise<{ sync: GithubReleaseSyncResult; status: UpdateDistributionStatus }> {
    const channel = parseChannel(input.channel);
    const sync = await syncReleaseFromGitHub({
      repo: input.repo,
      tag: input.tag,
      channel,
      releasesDir: this.releasesRoot,
    });
    const status = this.getStatus(channel, baseOrigin);
    return { sync, status };
  }

  resolveArtifactFile(
    rawChannel: unknown,
    rawFileName: string,
  ): ResolvedUpdateArtifact {
    const channel = parseChannel(rawChannel);
    const fileName = assertSafeFilename(rawFileName, "产物文件名");
    const artifactsDir = path.resolve(this.getArtifactsDir(channel));
    const resolved = path.resolve(artifactsDir, fileName);

    if (
      !resolved.startsWith(`${artifactsDir}${path.sep}`) ||
      !fs.existsSync(resolved) ||
      !fs.statSync(resolved).isFile()
    ) {
      throw new ServiceError("更新产物不存在", 404, "UPDATE_ARTIFACT_NOT_FOUND");
    }

    const stat = fs.statSync(resolved);
    const ext = path.extname(fileName).toLowerCase();
    const contentType = ARTIFACT_MIME_BY_EXT[ext] ?? "application/octet-stream";
    const etag = `"${crypto
      .createHash("sha1")
      .update(`${fileName}:${stat.size}:${Math.floor(stat.mtimeMs)}`)
      .digest("hex")}"`;

    return {
      filePath: resolved,
      fileName,
      sizeBytes: stat.size,
      etag,
      contentType,
    };
  }

  /**
   * 原子回滚服务端指定通道的发布槽位到某个历史快照：
   * - 不删除任何历史归档，也不触碰数据库或项目数据；
   * - 仅原子替换 `latest.json` 与 `mobile-manifest.json`。
   */
  rollbackReleaseSlot(
    rawChannel: unknown,
    rawReleaseId: string,
    baseOrigin: string | null,
  ): UpdateDistributionStatus {
    const channel = parseChannel(rawChannel);
    const releaseId = assertSafeFilename(rawReleaseId, "历史发布 ID");
    const histRoot = path.resolve(this.getHistoryRoot(channel));
    const snapshotDir = path.resolve(histRoot, releaseId);

    if (
      !snapshotDir.startsWith(`${histRoot}${path.sep}`) ||
      !fs.existsSync(snapshotDir) ||
      !fs.statSync(snapshotDir).isDirectory()
    ) {
      throw new ServiceError(
        `未找到可回滚的历史发布快照: ${releaseId}`,
        404,
        "UPDATE_HISTORY_NOT_FOUND",
      );
    }

    const slotDir = this.getChannelDir(channel);
    const desktopSrc = path.join(snapshotDir, "latest.json");
    const mobileSrc = path.join(snapshotDir, "mobile-manifest.json");

    if (!fs.existsSync(desktopSrc) && !fs.existsSync(mobileSrc)) {
      throw new ServiceError(
        `历史快照 ${releaseId} 不包含有效的更新清单`,
        400,
        "UPDATE_HISTORY_EMPTY",
      );
    }

    let desktopRaw: string | null = null;
    if (fs.existsSync(desktopSrc)) {
      desktopRaw = fs.readFileSync(desktopSrc, "utf8");
      try {
        DesktopUpdateManifestSchema.parse(JSON.parse(desktopRaw));
      } catch (err) {
        throw new ServiceError(
          `历史快照 ${releaseId} 的 desktop 清单格式损坏: ${err instanceof Error ? err.message : String(err)}`,
          400,
          "UPDATE_HISTORY_CORRUPT_MANIFEST",
        );
      }
    }
    let mobileRaw: string | null = null;
    if (fs.existsSync(mobileSrc)) {
      mobileRaw = fs.readFileSync(mobileSrc, "utf8");
      try {
        MobileUpdateManifestSchema.parse(JSON.parse(mobileRaw));
      } catch (err) {
        throw new ServiceError(
          `历史快照 ${releaseId} 的 mobile 清单格式损坏: ${err instanceof Error ? err.message : String(err)}`,
          400,
          "UPDATE_HISTORY_CORRUPT_MANIFEST",
        );
      }
    }

    if (desktopRaw !== null) {
      atomicWriteFile(path.join(slotDir, "latest.json"), desktopRaw);
    }
    if (mobileRaw !== null) {
      atomicWriteFile(path.join(slotDir, "mobile-manifest.json"), mobileRaw);
    }

    return this.getStatus(channel, baseOrigin);
  }
}

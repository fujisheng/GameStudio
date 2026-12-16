import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type Database from "better-sqlite3";
import sharp from "sharp";
import { z } from "zod";
import {
  ArtifactKindSchema,
  type Artifact,
  type ArtifactKind,
} from "@gamestudio/protocol";
import type { ServerConfig } from "../config.js";
import {
  ServiceError,
  assertFound,
  ensureRowExists,
  parseJson,
  parseWithSchema,
  stringifyJson,
} from "./json-helpers.js";
import {
  ensureProjectGitExcludeEntries,
  resolveProjectGamestudioSubdir,
  resolveWorkspaceRootForProjectDb,
} from "./gamestudio-paths.js";

const DAY_MS = 24 * 3600 * 1000;

const SaveArtifactMetaSchema = z.object({
  projectId: z.string().min(1),
  taskId: z.string().min(1),
  runId: z.string().min(1).nullable().optional(),
  uploadedByMemberId: z.string().min(1),
  kind: ArtifactKindSchema,
  name: z.string().min(1),
  fileName: z.string().min(1).optional(),
  mimeType: z.string().min(1).optional(),
  entryFile: z.string().min(1).nullable().optional(),
  pinned: z.boolean().default(false),
  metadata: z.record(z.unknown()).default({}),
});

export interface SaveArtifactStreamMeta {
  projectId: string;
  taskId: string;
  runId?: string | null;
  uploadedByMemberId: string;
  kind: ArtifactKind;
  name: string;
  fileName?: string;
  mimeType?: string;
  entryFile?: string | null;
  pinned?: boolean;
  metadata?: Record<string, unknown>;
}

export interface ArtifactRecord extends Artifact {
  thumbnailReady: boolean;
}

export interface ResolvedArtifactFile {
  artifact: ArtifactRecord;
  absPath: string;
  storageRelPath: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
}

export interface PruneArtifactsResult {
  deletedCount: number;
  freedBytes: number;
}

export interface ArtifactServiceOptions {
  config?: Pick<ServerConfig, "dataDir">;
  artifactsDir?: string;
  resolveProjectWorkspaceRoot?: (projectId: string) => string | null;
}

interface ArtifactRow {
  id: string;
  project_id: string;
  task_id: string;
  run_id: string | null;
  uploaded_by_member_id: string;
  kind: string;
  name: string;
  storage_rel_path: string;
  entry_file: string | null;
  mime_type: string;
  size_bytes: number;
  metadata_json: string;
  pinned: number;
  created_at: number;
}

interface ExpiredArtifactRow extends ArtifactRow {
  artifact_retention_days: number;
}

const MIME_BY_EXTENSION: Readonly<Record<string, string>> = {
  ".html": "text/html; charset=utf-8",
  ".htm": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".wasm": "application/wasm",
};

const TEXT_UTF8_MIME_TYPES = new Set([
  "text/html",
  "text/plain",
  "text/css",
  "text/markdown",
  "text/javascript",
  "application/javascript",
  "application/json",
]);

function normalizeTextMimeType(rawMime: string): string {
  const trimmed = rawMime.trim();
  const baseType = trimmed.split(";")[0]?.trim().toLowerCase() ?? "";
  if (TEXT_UTF8_MIME_TYPES.has(baseType) && !/;\s*charset=/i.test(trimmed)) {
    return `${trimmed}; charset=utf-8`;
  }
  return trimmed;
}

function inferMimeType(filePath: string): string {
  const ext = path.posix.extname(filePath.toLowerCase());
  return MIME_BY_EXTENSION[ext] ?? "application/octet-stream";
}

function isImageArtifact(kind: ArtifactKind, mimeType: string): boolean {
  return kind === "image" || mimeType.toLowerCase().startsWith("image/");
}

function mapArtifactRow(row: ArtifactRow): ArtifactRecord {
  const metadata = parseJson<Record<string, unknown>>(row.metadata_json, {});
  return {
    id: row.id,
    projectId: row.project_id,
    taskId: row.task_id,
    runId: row.run_id,
    uploadedByMemberId: row.uploaded_by_member_id,
    kind: ArtifactKindSchema.parse(row.kind),
    name: row.name,
    storageRelPath: row.storage_rel_path,
    entryFile: row.entry_file,
    mimeType: row.mime_type,
    sizeBytes: row.size_bytes,
    metadata,
    pinned: row.pinned === 1,
    createdAt: row.created_at,
    thumbnailReady: metadata.thumbnailReady === true,
  };
}

function resolveInsideBase(baseDir: string, relPath: string): string {
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(resolvedBase, relPath);
  if (
    resolvedTarget !== resolvedBase &&
    !resolvedTarget.startsWith(resolvedBase + path.sep)
  ) {
    throw new ServiceError(
      `Path '${relPath}' escapes allowed directory`,
      400,
      "INVALID_PATH",
    );
  }
  return resolvedTarget;
}

function removeFileCountingBytes(filePath: string): number {
  if (!fs.existsSync(filePath)) {
    return 0;
  }
  const stat = fs.statSync(filePath);
  if (stat.isDirectory()) {
    let total = 0;
    for (const entry of fs.readdirSync(filePath)) {
      total += removeFileCountingBytes(path.join(filePath, entry));
    }
    fs.rmSync(filePath, { recursive: true, force: true });
    return total;
  }
  fs.rmSync(filePath, { force: true });
  return stat.size;
}

/** 流式产物网关：路径穿越校验、pipeline 流式落盘、480px WebP 缩略图降级与过期清理 */
export class ArtifactService {
  readonly artifactsDir: string;
  private readonly resolveProjectWorkspaceRoot: (
    projectId: string,
  ) => string | null;

  constructor(
    private readonly db: Database.Database,
    options: ArtifactServiceOptions = {},
  ) {
    const rawDir =
      options.artifactsDir ??
      (options.config
        ? path.join(options.config.dataDir, "artifacts")
        : undefined);
    if (!rawDir) {
      throw new ServiceError(
        "ArtifactService requires either config.dataDir or artifactsDir",
        400,
        "INVALID_ARTIFACT_CONFIG",
      );
    }
    this.artifactsDir = path.resolve(rawDir);
    fs.mkdirSync(this.artifactsDir, { recursive: true });
    this.resolveProjectWorkspaceRoot =
      options.resolveProjectWorkspaceRoot ??
      ((projectId) => resolveWorkspaceRootForProjectDb(this.db, projectId));
  }

  resolveProjectArtifactsDir(projectId: string): string {
    const ws = this.resolveProjectWorkspaceRoot(projectId);
    const localDir = resolveProjectGamestudioSubdir(ws, "artifacts");
    if (localDir) {
      ensureProjectGitExcludeEntries(ws);
      return localDir;
    }
    return this.artifactsDir;
  }

  private candidateArtifactDirs(projectId: string): string[] {
    const out: string[] = [];
    const ws = this.resolveProjectWorkspaceRoot(projectId);
    if (ws) {
      const localDir = path.resolve(ws, ".gamestudio", "artifacts");
      if (fs.existsSync(localDir)) {
        out.push(localDir);
      }
    }
    out.push(this.artifactsDir);
    return Array.from(new Set(out.map((d) => path.resolve(d))));
  }

  resolveArtifactBundleDir(artifact: ArtifactRecord): string {
    for (const baseDir of this.candidateArtifactDirs(artifact.projectId)) {
      const bundleAbs = resolveInsideBase(
        baseDir,
        path.posix.join(artifact.projectId, artifact.taskId, artifact.id),
      );
      if (fs.existsSync(bundleAbs)) {
        return bundleAbs;
      }
    }
    return resolveInsideBase(
      this.resolveProjectArtifactsDir(artifact.projectId),
      path.posix.join(artifact.projectId, artifact.taskId, artifact.id),
    );
  }

  deleteUploadedArtifact(artifact: ArtifactRecord): void {
    for (const baseDir of this.candidateArtifactDirs(artifact.projectId)) {
      const artifactRootAbs = resolveInsideBase(
        baseDir,
        path.posix.join(artifact.projectId, artifact.taskId, artifact.id),
      );
      fs.rmSync(artifactRootAbs, { recursive: true, force: true });
      const thumbAbs = resolveInsideBase(
        baseDir,
        path.posix.join(artifact.projectId, artifact.taskId, `${artifact.id}.thumb.webp`),
      );
      fs.rmSync(thumbAbs, { force: true });
    }
    this.db.prepare("DELETE FROM artifacts WHERE id = ?").run(artifact.id);
  }

  /**
   * 校验安全相对文件名 / 相对子路径：
   * 拒绝空串、空字节、反斜杠、`..`、`.`、绝对路径、驱动器前缀与空路径段。
   */
  validateSafeRelFileName(name: string): string {
    if (typeof name !== "string") {
      throw new ServiceError("File path must be a string", 400, "INVALID_PATH");
    }

    const trimmed = name.trim();
    if (
      !trimmed ||
      trimmed !== name ||
      trimmed.includes("\0") ||
      trimmed.includes("\\") ||
      trimmed.startsWith("/") ||
      trimmed.endsWith("/") ||
      /^[a-zA-Z]:/.test(trimmed) ||
      /[\x00-\x1f]/.test(trimmed)
    ) {
      throw new ServiceError(
        `Unsafe relative path '${name}'`,
        400,
        "INVALID_PATH",
      );
    }

    const segments = trimmed.split("/");
    for (const seg of segments) {
      if (!seg || seg === "." || seg === "..") {
        throw new ServiceError(
          `Path traversal segment rejected in '${name}'`,
          400,
          "INVALID_PATH",
        );
      }
    }

    return segments.join("/");
  }

  /** 使用 stream pipeline 流式落盘产物，并为图片生成 480x480 WebP 缩略图（损坏图片静默降级） */
  async saveUploadedStream(
    meta: SaveArtifactStreamMeta,
    stream: Readable,
  ): Promise<ArtifactRecord> {
    const data = parseWithSchema(
      SaveArtifactMetaSchema,
      meta,
      "INVALID_ARTIFACT_INPUT",
    );

    const safeFileName = this.validateSafeRelFileName(data.fileName ?? data.name);
    const safeEntryFile =
      data.entryFile !== undefined && data.entryFile !== null
        ? this.validateSafeRelFileName(data.entryFile)
        : null;

    ensureRowExists(
      this.db,
      "projects",
      data.projectId,
      `Project '${data.projectId}' not found`,
      "PROJECT_NOT_FOUND",
    );
    ensureRowExists(
      this.db,
      "members",
      data.uploadedByMemberId,
      `Member '${data.uploadedByMemberId}' not found`,
      "MEMBER_NOT_FOUND",
    );

    const taskRow = assertFound(
      this.db
        .prepare("SELECT id, project_id FROM tasks WHERE id = ? LIMIT 1")
        .get(data.taskId) as { id: string; project_id: string } | undefined,
      `Task '${data.taskId}' not found`,
      "TASK_NOT_FOUND",
    );
    if (taskRow.project_id !== data.projectId) {
      throw new ServiceError(
        `Task '${data.taskId}' belongs to a different project`,
        403,
        "CROSS_PROJECT_FORBIDDEN",
      );
    }

    if (data.runId) {
      const runRow = assertFound(
        this.db
          .prepare(
            "SELECT id, project_id, task_id FROM task_runs WHERE id = ? LIMIT 1",
          )
          .get(data.runId) as
          | { id: string; project_id: string; task_id: string }
          | undefined,
        `Task run '${data.runId}' not found`,
        "RUN_NOT_FOUND",
      );
      if (runRow.project_id !== data.projectId) {
        throw new ServiceError(
          `Run '${data.runId}' belongs to a different project`,
          403,
          "CROSS_PROJECT_FORBIDDEN",
        );
      }
      if (runRow.task_id !== data.taskId) {
        throw new ServiceError(
          `Run '${data.runId}' does not belong to task '${data.taskId}'`,
          400,
          "RUN_TASK_MISMATCH",
        );
      }
    }

    const targetBaseDir = this.resolveProjectArtifactsDir(data.projectId);
    const artifactId = crypto.randomUUID();
    const relDir = path.posix.join(data.projectId, data.taskId, artifactId);
    const storageRelPath = path.posix.join(relDir, safeFileName);
    const absPath = resolveInsideBase(targetBaseDir, storageRelPath);
    fs.mkdirSync(path.dirname(absPath), { recursive: true });

    try {
      await pipeline(stream, fs.createWriteStream(absPath));
    } catch (err) {
      fs.rmSync(path.dirname(absPath), { recursive: true, force: true });
      throw err;
    }

    const sizeBytes = fs.statSync(absPath).size;
    const mimeType = normalizeTextMimeType(
      data.mimeType?.trim() || inferMimeType(safeFileName),
    );

    let thumbnailReady = false;
    let thumbnailRelPath: string | null = null;

    if (isImageArtifact(data.kind, mimeType)) {
      const relThumb = path.posix.join(
        data.projectId,
        data.taskId,
        `${artifactId}.thumb.webp`,
      );
      const absThumb = resolveInsideBase(targetBaseDir, relThumb);
      try {
        await sharp(absPath)
          .resize(480, 480, { fit: "inside", withoutEnlargement: true })
          .webp({ quality: 75 })
          .toFile(absThumb);
        thumbnailReady = true;
        thumbnailRelPath = relThumb;
      } catch {
        fs.rmSync(absThumb, { force: true });
        thumbnailReady = false;
        thumbnailRelPath = null;
      }
    }

    const now = Date.now();
    const {
      thumbnailRelPath: _ignoredThumbRelPath,
      thumbnailReady: _ignoredThumbReady,
      ...sanitizedMetadata
    } = data.metadata;
    const nextMetadata: Record<string, unknown> = {
      ...sanitizedMetadata,
      thumbnailReady,
      ...(thumbnailRelPath ? { thumbnailRelPath } : {}),
    };

    this.db
      .prepare(
        `INSERT INTO artifacts (
           id, project_id, task_id, run_id, uploaded_by_member_id, kind, name,
           storage_rel_path, entry_file, mime_type, size_bytes, metadata_json,
           pinned, created_at
         )
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        artifactId,
        data.projectId,
        data.taskId,
        data.runId ?? null,
        data.uploadedByMemberId,
        data.kind,
        data.name,
        storageRelPath,
        safeEntryFile,
        mimeType,
        sizeBytes,
        stringifyJson(nextMetadata),
        data.pinned ? 1 : 0,
        now,
      );

    return this.requireArtifactById(artifactId);
  }

  /** 解析单个产物或 HTML 沙箱子路径的本地绝对路径与 MIME 类型 */
  getArtifactFile(artifactId: string, subPath?: string): ResolvedArtifactFile {
    const artifact = this.requireArtifactById(artifactId);
    const deterministicRootRel = path.posix.join(
      artifact.projectId,
      artifact.taskId,
      artifact.id,
    );
    const normalizedStorageRel = artifact.storageRelPath.replace(/\\/g, "/");
    const usesDeterministicRoot =
      normalizedStorageRel === deterministicRootRel ||
      normalizedStorageRel.startsWith(`${deterministicRootRel}/`);
    const bundleRootRel = usesDeterministicRoot
      ? deterministicRootRel
      : path.posix.dirname(normalizedStorageRel);

    let lastMissingRel = artifact.storageRelPath;
    for (const baseDir of this.candidateArtifactDirs(artifact.projectId)) {
      const storedAbs = resolveInsideBase(baseDir, artifact.storageRelPath);
      const bundleRootAbs = resolveInsideBase(baseDir, bundleRootRel);

      const storedIsDirectory =
        fs.existsSync(storedAbs) && fs.statSync(storedAbs).isDirectory();
      let targetAbs: string;
      let targetRel: string;
      let mimeType: string;

      if (storedIsDirectory) {
        const relChild =
          subPath !== undefined
            ? this.validateSafeRelFileName(subPath)
            : artifact.entryFile
              ? this.validateSafeRelFileName(artifact.entryFile)
              : "index.html";
        targetAbs = resolveInsideBase(storedAbs, relChild);
        targetRel = path.posix.join(artifact.storageRelPath, relChild);
        mimeType = inferMimeType(relChild);
      } else if (subPath !== undefined) {
        const safeSub = this.validateSafeRelFileName(subPath);
        targetAbs = resolveInsideBase(bundleRootAbs, safeSub);
        targetRel = path.posix.join(bundleRootRel, safeSub);
        mimeType = inferMimeType(safeSub);
      } else if (artifact.kind === "html_bundle" && artifact.entryFile) {
        const safeEntry = this.validateSafeRelFileName(artifact.entryFile);
        targetAbs = resolveInsideBase(bundleRootAbs, safeEntry);
        targetRel = path.posix.join(bundleRootRel, safeEntry);
        mimeType =
          targetRel === artifact.storageRelPath
            ? artifact.mimeType
            : inferMimeType(safeEntry);
      } else {
        targetAbs = storedAbs;
        targetRel = artifact.storageRelPath;
        mimeType = artifact.mimeType;
      }

      lastMissingRel = targetRel;
      if (fs.existsSync(targetAbs) && fs.statSync(targetAbs).isFile()) {
        return {
          artifact,
          absPath: targetAbs,
          storageRelPath: targetRel,
          fileName: path.basename(targetAbs),
          mimeType: normalizeTextMimeType(mimeType),
          sizeBytes: fs.statSync(targetAbs).size,
        };
      }
    }

    throw new ServiceError(
      `Artifact file '${lastMissingRel}' not found`,
      404,
      "ARTIFACT_FILE_NOT_FOUND",
    );
  }

  /** 解析产物 480px WebP 缩略图文件；若无缩略图或降级未生成返回 null */
  getThumbnailFile(artifactId: string): ResolvedArtifactFile | null {
    const artifact = this.requireArtifactById(artifactId);
    if (!artifact.thumbnailReady) {
      return null;
    }

    const deterministicThumbRel = path.posix.join(
      artifact.projectId,
      artifact.taskId,
      `${artifact.id}.thumb.webp`,
    );
    for (const baseDir of this.candidateArtifactDirs(artifact.projectId)) {
      const absThumb = resolveInsideBase(baseDir, deterministicThumbRel);
      if (fs.existsSync(absThumb) && fs.statSync(absThumb).isFile()) {
        return {
          artifact,
          absPath: absThumb,
          storageRelPath: deterministicThumbRel,
          fileName: path.basename(absThumb),
          mimeType: "image/webp",
          sizeBytes: fs.statSync(absThumb).size,
        };
      }
    }
    return null;
  }

  /** 清理超过项目保留天数且 pinned = 0 的临时产物文件与数据库记录 */
  pruneExpiredArtifacts(nowMs = Date.now()): PruneArtifactsResult {
    if (!Number.isFinite(nowMs)) {
      throw new ServiceError(
        "nowMs must be a finite timestamp",
        400,
        "INVALID_TIMESTAMP",
      );
    }

    const expiredRows = this.db
      .prepare(
        `SELECT a.*, p.artifact_retention_days
         FROM artifacts a
         INNER JOIN projects p ON p.id = a.project_id
         WHERE a.pinned = 0
           AND (a.created_at + (p.artifact_retention_days * ?)) <= ?
         ORDER BY a.created_at ASC, a.id ASC`,
      )
      .all(DAY_MS, Math.trunc(nowMs)) as ExpiredArtifactRow[];

    let deletedCount = 0;
    let freedBytes = 0;

    const deleteStmt = this.db.prepare("DELETE FROM artifacts WHERE id = ?");

    for (const row of expiredRows) {
      const artifact = mapArtifactRow(row);
      const artifactRootRel = path.posix.join(
        artifact.projectId,
        artifact.taskId,
        artifact.id,
      );
      for (const baseDir of this.candidateArtifactDirs(artifact.projectId)) {
        const artifactRootAbs = resolveInsideBase(baseDir, artifactRootRel);
        if (fs.existsSync(artifactRootAbs)) {
          freedBytes += removeFileCountingBytes(artifactRootAbs);
        } else {
          const fallbackAbs = resolveInsideBase(baseDir, artifact.storageRelPath);
          if (fs.existsSync(fallbackAbs)) {
            freedBytes += removeFileCountingBytes(fallbackAbs);
          }
        }

        if (artifact.thumbnailReady) {
          const deterministicThumbRel = path.posix.join(
            artifact.projectId,
            artifact.taskId,
            `${artifact.id}.thumb.webp`,
          );
          const absThumb = resolveInsideBase(baseDir, deterministicThumbRel);
          if (fs.existsSync(absThumb)) {
            freedBytes += removeFileCountingBytes(absThumb);
          }
        }
      }

      deleteStmt.run(artifact.id);
      deletedCount += 1;
    }

    return { deletedCount, freedBytes };
  }

  getArtifactById(artifactId: string): ArtifactRecord | null {
    const row = this.db
      .prepare("SELECT * FROM artifacts WHERE id = ? LIMIT 1")
      .get(artifactId) as ArtifactRow | undefined;
    return row ? mapArtifactRow(row) : null;
  }

  requireArtifactById(artifactId: string): ArtifactRecord {
    const row = this.db
      .prepare("SELECT * FROM artifacts WHERE id = ? LIMIT 1")
      .get(artifactId) as ArtifactRow | undefined;
    return mapArtifactRow(
      assertFound(row, `Artifact '${artifactId}' not found`, "ARTIFACT_NOT_FOUND"),
    );
  }

  listArtifactsForTask(taskId: string): ArtifactRecord[] {
    const rows = this.db
      .prepare(
        "SELECT * FROM artifacts WHERE task_id = ? ORDER BY created_at ASC, id ASC",
      )
      .all(taskId) as ArtifactRow[];
    return rows.map(mapArtifactRow);
  }

  listArtifactsByProject(projectId: string, limit = 60): ArtifactRecord[] {
    const safeLimit = Math.max(1, Math.min(200, Math.trunc(limit)));
    const rows = this.db
      .prepare(
        "SELECT * FROM artifacts WHERE project_id = ? ORDER BY created_at DESC, id DESC LIMIT ?",
      )
      .all(projectId, safeLimit) as ArtifactRow[];
    return rows.map(mapArtifactRow);
  }
}

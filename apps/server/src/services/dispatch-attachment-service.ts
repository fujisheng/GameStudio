import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import type Database from "better-sqlite3";
import {
  DISPATCH_IMAGE_MAX_BYTES,
  STUDIO_GLOBAL_SCOPE_ID,
  type DispatchAttachment,
  type DispatchImageMimeType,
  validateDispatchImageMeta,
} from "@gamestudio/protocol";
import type { ServerConfig } from "../config.js";
import type { PromptImageInput } from "../scheduling/runtime-driver.js";
import { assertFound, ServiceError } from "./json-helpers.js";
import {
  ensureProjectGitExcludeEntries,
  resolveProjectGamestudioSubdir,
  resolveWorkspaceRootForProjectDb,
} from "./gamestudio-paths.js";

interface DispatchAttachmentRow {
  id: string;
  project_id: string;
  message_id: string | null;
  worker_trigger_id?: string | null;
  uploaded_by_user_id: string | null;
  name: string;
  mime_type: string;
  storage_rel_path: string;
  size_bytes: number;
  is_image: number;
  created_at: number;
}

const MIME_TO_EXT: Readonly<Record<DispatchImageMimeType, string>> = {
  "image/png": ".png",
  "image/jpeg": ".jpg",
  "image/webp": ".webp",
  "image/gif": ".gif",
};

/** 依据文件头魔数识别允许的图片 MIME，防止伪造扩展名或脚本注入 */
export function sniffImageMimeType(buf: Buffer): DispatchImageMimeType | null {
  if (buf.length >= 8) {
    // PNG: 89 50 4E 47 0D 0A 1A 0A
    if (
      buf[0] === 0x89 &&
      buf[1] === 0x50 &&
      buf[2] === 0x4e &&
      buf[3] === 0x47 &&
      buf[4] === 0x0d &&
      buf[5] === 0x0a &&
      buf[6] === 0x1a &&
      buf[7] === 0x0a
    ) {
      return "image/png";
    }
  }
  if (buf.length >= 3) {
    // JPEG: FF D8 FF
    if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
      return "image/jpeg";
    }
  }
  if (buf.length >= 6) {
    // GIF87a / GIF89a
    const header6 = buf.subarray(0, 6).toString("ascii");
    if (header6 === "GIF87a" || header6 === "GIF89a") {
      return "image/gif";
    }
  }
  if (buf.length >= 12) {
    // WEBP: RIFF....WEBP
    if (
      buf.subarray(0, 4).toString("ascii") === "RIFF" &&
      buf.subarray(8, 12).toString("ascii") === "WEBP"
    ) {
      return "image/webp";
    }
  }
  return null;
}

function sanitizeImageFileName(
  rawName: string,
  mimeType: DispatchImageMimeType,
): string {
  const base = path.basename((rawName || "").trim() || "image");
  const cleaned = base
    .replace(/[\x00-\x1f<>:"/\\|?*]+/g, "_")
    .replace(/^\.+/, "")
    .slice(0, 120);
  const fallbackExt = MIME_TO_EXT[mimeType];
  if (!cleaned || cleaned === "." || cleaned === "..") {
    return `image${fallbackExt}`;
  }
  const hasExt = /\.[a-z0-9]{2,5}$/i.test(cleaned);
  return hasExt ? cleaned : `${cleaned}${fallbackExt}`;
}

export function buildDispatchAttachmentUrl(
  projectId: string,
  attachmentId: string,
): string {
  if (projectId === STUDIO_GLOBAL_SCOPE_ID) {
    return `/api/dispatch/global/attachments/${encodeURIComponent(attachmentId)}`;
  }
  return `/api/projects/${encodeURIComponent(projectId)}/dispatch/attachments/${encodeURIComponent(attachmentId)}`;
}

function mapAttachmentRow(row: DispatchAttachmentRow): DispatchAttachment {
  return {
    id: row.id,
    projectId: row.project_id,
    messageId: row.message_id,
    name: row.name,
    mimeType: row.mime_type,
    sizeBytes: row.size_bytes,
    isImage: row.is_image === 1,
    url: buildDispatchAttachmentUrl(row.project_id, row.id),
    createdAt: row.created_at,
  };
}

export function formatDispatchAttachmentSummary(
  attachments: ReadonlyArray<{ name: string }>,
): string {
  if (attachments.length === 0) {
    return "";
  }
  const firstName = attachments[0]!.name;
  if (attachments.length === 1) {
    return `[图片] ${firstName}`;
  }
  return `[图片 ×${attachments.length}] ${firstName}`;
}

/** 管理项目调度会话的图片附件落盘、校验、鉴权读取与多模态转发加载 */
export class DispatchAttachmentService {
  private readonly artifactsDir: string;
  private readonly resolveProjectWorkspaceRoot: (
    projectId: string,
  ) => string | null;

  constructor(
    private readonly db: Database.Database,
    config: ServerConfig,
    options?: {
      resolveProjectWorkspaceRoot?: (projectId: string) => string | null;
    },
  ) {
    this.artifactsDir = path.resolve(config.dataDir, "artifacts");
    fs.mkdirSync(this.artifactsDir, { recursive: true });
    this.resolveProjectWorkspaceRoot =
      options?.resolveProjectWorkspaceRoot ??
      ((projectId) => resolveWorkspaceRootForProjectDb(this.db, projectId));
  }

  private resolveSafePathInBase(baseDir: string, storageRelPath: string): string {
    const resolvedBase = path.resolve(baseDir);
    const absPath = path.resolve(resolvedBase, storageRelPath);
    if (
      absPath !== resolvedBase &&
      !absPath.startsWith(resolvedBase + path.sep)
    ) {
      throw new ServiceError("Invalid attachment path", 400, "INVALID_PATH");
    }
    return absPath;
  }

  private resolveSafePath(storageRelPath: string): string {
    return this.resolveSafePathInBase(this.artifactsDir, storageRelPath);
  }

  private resolveProjectArtifactsBaseDir(projectId: string): string {
    const ws = this.resolveProjectWorkspaceRoot(projectId);
    const localDir = resolveProjectGamestudioSubdir(ws, "artifacts");
    if (localDir) {
      ensureProjectGitExcludeEntries(ws);
      return localDir;
    }
    return this.artifactsDir;
  }

  private resolveExistingProjectAttachmentPath(
    projectId: string,
    storageRelPath: string,
  ): string | null {
    const candidateBases: string[] = [];
    const ws = this.resolveProjectWorkspaceRoot(projectId);
    if (ws) {
      const localDir = path.resolve(ws, ".gamestudio", "artifacts");
      if (fs.existsSync(localDir)) {
        candidateBases.push(localDir);
      }
    }
    candidateBases.push(this.artifactsDir);
    const seen = new Set<string>();
    for (const base of candidateBases) {
      const resolvedBase = path.resolve(base);
      if (seen.has(resolvedBase)) continue;
      seen.add(resolvedBase);
      const absPath = this.resolveSafePathInBase(resolvedBase, storageRelPath);
      if (fs.existsSync(absPath)) {
        return absPath;
      }
    }
    return null;
  }

  private async persistUploadedImageStream(params: {
    baseDir: string;
    scopeSubDir: string;
    fileName: string;
    mimeType: string;
    fileStream: NodeJS.ReadableStream & { truncated?: boolean };
  }): Promise<{
    attId: string;
    safeFileName: string;
    sniffedMime: DispatchImageMimeType;
    finalRelPath: string;
    totalBytes: number;
  }> {
    const attId = `datt-${crypto.randomUUID().slice(0, 12)}`;
    const preCheck = validateDispatchImageMeta(
      params.mimeType,
      1,
      params.fileName,
    );
    if (!preCheck.ok || !preCheck.normalizedMime) {
      params.fileStream.resume();
      throw new ServiceError(
        preCheck.message ?? "仅支持 PNG、JPEG、WebP、GIF 格式的图片",
        400,
        preCheck.code ?? "UNSUPPORTED_IMAGE_TYPE",
      );
    }

    const tempDir = path.resolve(
      params.baseDir,
      "dispatch",
      params.scopeSubDir,
      attId,
    );
    fs.mkdirSync(tempDir, { recursive: true });
    const tempFilePath = path.join(tempDir, "upload.tmp");

    let totalBytes = 0;
    let exceededLimit = false;
    const limiter = new Transform({
      transform(chunk, _encoding, callback) {
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        totalBytes += buf.length;
        if (totalBytes > DISPATCH_IMAGE_MAX_BYTES) {
          exceededLimit = true;
          callback(
            new ServiceError(
              `单张图片不能超过 ${Math.round(DISPATCH_IMAGE_MAX_BYTES / (1024 * 1024))}MB`,
              413,
              "IMAGE_TOO_LARGE",
            ),
          );
          return;
        }
        callback(null, buf);
      },
    });

    try {
      await pipeline(params.fileStream, limiter, fs.createWriteStream(tempFilePath));
    } catch (err) {
      fs.rmSync(tempDir, { recursive: true, force: true });
      if (err instanceof ServiceError) {
        throw err;
      }
      if (
        exceededLimit ||
        params.fileStream.truncated ||
        (err &&
          typeof err === "object" &&
          "code" in err &&
          (err as { code?: string }).code === "FST_REQ_FILE_TOO_LARGE")
      ) {
        throw new ServiceError(
          `单张图片不能超过 ${Math.round(DISPATCH_IMAGE_MAX_BYTES / (1024 * 1024))}MB`,
          413,
          "IMAGE_TOO_LARGE",
        );
      }
      throw err;
    }

    if (params.fileStream.truncated || totalBytes > DISPATCH_IMAGE_MAX_BYTES) {
      fs.rmSync(tempDir, { recursive: true, force: true });
      throw new ServiceError(
        `单张图片不能超过 ${Math.round(DISPATCH_IMAGE_MAX_BYTES / (1024 * 1024))}MB`,
        413,
        "IMAGE_TOO_LARGE",
      );
    }

    if (totalBytes <= 0) {
      fs.rmSync(tempDir, { recursive: true, force: true });
      throw new ServiceError(
        "图片文件为空，请选择有效的图片",
        400,
        "EMPTY_FILE",
      );
    }

    const headerBuf = Buffer.alloc(16);
    const fd = fs.openSync(tempFilePath, "r");
    let bytesRead = 0;
    try {
      bytesRead = fs.readSync(fd, headerBuf, 0, 16, 0);
    } finally {
      fs.closeSync(fd);
    }

    const sniffedMime = sniffImageMimeType(headerBuf.subarray(0, bytesRead));
    if (!sniffedMime) {
      fs.rmSync(tempDir, { recursive: true, force: true });
      throw new ServiceError(
        "文件内容不是有效的 PNG、JPEG、WebP 或 GIF 图片",
        400,
        "UNSUPPORTED_IMAGE_TYPE",
      );
    }

    const safeFileName = sanitizeImageFileName(params.fileName, sniffedMime);
    const finalRelPath = path.posix.join(
      "dispatch",
      params.scopeSubDir,
      attId,
      safeFileName,
    );
    const finalAbsPath = this.resolveSafePathInBase(params.baseDir, finalRelPath);
    fs.renameSync(tempFilePath, finalAbsPath);
    return { attId, safeFileName, sniffedMime, finalRelPath, totalBytes };
  }

  async saveImageStream(params: {
    projectId: string;
    uploadedByUserId: string | null;
    fileName: string;
    mimeType: string;
    fileStream: NodeJS.ReadableStream & { truncated?: boolean };
  }): Promise<DispatchAttachment> {
    const { attId, safeFileName, sniffedMime, finalRelPath, totalBytes } =
      await this.persistUploadedImageStream({
        baseDir: this.resolveProjectArtifactsBaseDir(params.projectId),
        scopeSubDir: params.projectId,
        fileName: params.fileName,
        mimeType: params.mimeType,
        fileStream: params.fileStream,
      });

    const now = Date.now();
    this.db
      .prepare(
        `INSERT INTO dispatch_attachments (
           id, project_id, message_id, uploaded_by_user_id, name, mime_type,
           storage_rel_path, size_bytes, is_image, created_at
         )
         VALUES (?, ?, NULL, ?, ?, ?, ?, ?, 1, ?)`,
      )
      .run(
        attId,
        params.projectId,
        params.uploadedByUserId,
        safeFileName,
        sniffedMime,
        finalRelPath,
        totalBytes,
        now,
      );

    const inserted = this.db
      .prepare("SELECT * FROM dispatch_attachments WHERE id = ? LIMIT 1")
      .get(attId) as DispatchAttachmentRow;
    return mapAttachmentRow(inserted);
  }

  async saveGlobalImageStream(params: {
    uploadedByUserId: string | null;
    fileName: string;
    mimeType: string;
    fileStream: NodeJS.ReadableStream & { truncated?: boolean };
  }): Promise<DispatchAttachment> {
    const { attId, safeFileName, sniffedMime, finalRelPath, totalBytes } =
      await this.persistUploadedImageStream({
        baseDir: this.artifactsDir,
        scopeSubDir: "global",
        fileName: params.fileName,
        mimeType: params.mimeType,
        fileStream: params.fileStream,
      });

    const now = Date.now();
    this.db
      .prepare(
        `INSERT INTO studio_dispatch_attachments (
           id, message_id, uploaded_by_user_id, name, mime_type,
           storage_rel_path, size_bytes, is_image, created_at
         )
         VALUES (?, NULL, ?, ?, ?, ?, ?, 1, ?)`,
      )
      .run(
        attId,
        params.uploadedByUserId,
        safeFileName,
        sniffedMime,
        finalRelPath,
        totalBytes,
        now,
      );

    const inserted = this.db
      .prepare("SELECT * FROM studio_dispatch_attachments WHERE id = ? LIMIT 1")
      .get(attId) as Omit<DispatchAttachmentRow, "project_id">;
    return mapAttachmentRow({
      ...inserted,
      project_id: STUDIO_GLOBAL_SCOPE_ID,
    });
  }

  getAttachmentFile(
    projectId: string,
    attachmentId: string,
  ): {
    attachment: DispatchAttachment;
    absPath: string;
  } {
    const row = this.db
      .prepare(
        "SELECT * FROM dispatch_attachments WHERE id = ? AND project_id = ? LIMIT 1",
      )
      .get(attachmentId, projectId) as DispatchAttachmentRow | undefined;
    const found = assertFound(
      row,
      `Dispatch attachment '${attachmentId}' not found`,
      "ATTACHMENT_NOT_FOUND",
    );
    const absPath = this.resolveExistingProjectAttachmentPath(
      projectId,
      found.storage_rel_path,
    );
    if (!absPath) {
      throw new ServiceError(
        `Attachment file '${attachmentId}' missing on disk`,
        404,
        "ATTACHMENT_FILE_MISSING",
      );
    }
    return {
      attachment: mapAttachmentRow(found),
      absPath,
    };
  }

  resolveAttachmentsForSend(
    projectId: string,
    attachmentIds: ReadonlyArray<string>,
  ): DispatchAttachment[] {
    const uniqueIds = Array.from(
      new Set(attachmentIds.map((id) => id.trim()).filter(Boolean)),
    );
    if (uniqueIds.length === 0) {
      return [];
    }

    const placeholders = uniqueIds.map(() => "?").join(", ");
    const rows = this.db
      .prepare(
        `SELECT * FROM dispatch_attachments
         WHERE project_id = ? AND id IN (${placeholders})`,
      )
      .all(projectId, ...uniqueIds) as DispatchAttachmentRow[];

    const byId = new Map(rows.map((r) => [r.id, r]));
    const resolved: DispatchAttachment[] = [];

    for (const id of uniqueIds) {
      const row = byId.get(id);
      if (!row) {
        throw new ServiceError(
          `图片附件 '${id}' 不存在或不属于当前项目`,
          404,
          "ATTACHMENT_NOT_FOUND",
        );
      }
      if (row.message_id || row.worker_trigger_id) {
        throw new ServiceError(
          `图片附件 '${id}' 已关联到其他消息，请重新上传`,
          400,
          "ATTACHMENT_ALREADY_USED",
        );
      }
      const absPath = this.resolveExistingProjectAttachmentPath(
        projectId,
        row.storage_rel_path,
      );
      if (!absPath) {
        throw new ServiceError(
          `图片附件 '${id}' 文件已丢失，请重新上传`,
          404,
          "ATTACHMENT_FILE_MISSING",
        );
      }
      resolved.push(mapAttachmentRow(row));
    }

    return resolved;
  }

  bindAttachmentsToMessage(
    projectId: string,
    messageId: string,
    attachmentIds: ReadonlyArray<string>,
  ): void {
    if (attachmentIds.length === 0) {
      return;
    }
    const stmt = this.db.prepare(
      `UPDATE dispatch_attachments
       SET message_id = ?
       WHERE id = ? AND project_id = ?`,
    );
    for (const id of attachmentIds) {
      stmt.run(messageId, id, projectId);
    }
  }

  /** 将已上传图片绑定到 Worker 直发消息 triggerId（独立列规避 dispatch_messages 外键约束） */
  bindAttachmentsToWorkerTrigger(
    projectId: string,
    triggerId: string,
    attachmentIds: ReadonlyArray<string>,
  ): void {
    if (attachmentIds.length === 0) {
      return;
    }
    const stmt = this.db.prepare(
      `UPDATE dispatch_attachments
       SET worker_trigger_id = ?
       WHERE id = ? AND project_id = ?`,
    );
    for (const id of attachmentIds) {
      stmt.run(triggerId, id, projectId);
    }
  }

  /** 读取关联到指定消息 triggerId 集合的图片附件，附带本地只读路径与 base64 数据供 ACP 多模态透传 */
  listPromptImagesForTriggers(
    projectId: string,
    triggerIds: ReadonlyArray<string>,
    explicitAttachmentIds?: ReadonlyArray<string>,
  ): PromptImageInput[] {
    const rowsById = new Map<string, DispatchAttachmentRow>();

    const cleanTriggers = Array.from(
      new Set(triggerIds.map((t) => t.trim()).filter(Boolean)),
    );
    if (cleanTriggers.length > 0) {
      const placeholders = cleanTriggers.map(() => "?").join(", ");
      const byMsg = this.db
        .prepare(
          `SELECT * FROM dispatch_attachments
           WHERE project_id = ? AND (message_id IN (${placeholders}) OR worker_trigger_id IN (${placeholders}))
           ORDER BY created_at ASC`,
        )
        .all(projectId, ...cleanTriggers, ...cleanTriggers) as DispatchAttachmentRow[];
      for (const r of byMsg) {
        rowsById.set(r.id, r);
      }
    }

    const cleanExplicit = Array.from(
      new Set((explicitAttachmentIds ?? []).map((id) => id.trim()).filter(Boolean)),
    );
    if (cleanExplicit.length > 0) {
      const placeholders = cleanExplicit.map(() => "?").join(", ");
      const byId = this.db
        .prepare(
          `SELECT * FROM dispatch_attachments
           WHERE project_id = ? AND id IN (${placeholders})
           ORDER BY created_at ASC`,
        )
        .all(projectId, ...cleanExplicit) as DispatchAttachmentRow[];
      for (const r of byId) {
        rowsById.set(r.id, r);
      }
    }

    const out: PromptImageInput[] = [];
    for (const row of rowsById.values()) {
      try {
        const absPath = this.resolveExistingProjectAttachmentPath(
          projectId,
          row.storage_rel_path,
        );
        if (!absPath) continue;
        const dataBase64 = fs.readFileSync(absPath).toString("base64");
        out.push({
          attachmentId: row.id,
          name: row.name,
          mimeType: row.mime_type,
          sizeBytes: row.size_bytes,
          absPath,
          dataBase64,
        });
      } catch {
        // Skip unreadable attachment rather than crashing entire orchestration turn
      }
    }
    return out;
  }

  getGlobalAttachmentFile(attachmentId: string): {
    attachment: DispatchAttachment;
    absPath: string;
  } {
    const row = this.db
      .prepare("SELECT * FROM studio_dispatch_attachments WHERE id = ? LIMIT 1")
      .get(attachmentId) as Omit<DispatchAttachmentRow, "project_id"> | undefined;
    const found = assertFound(
      row,
      `Global dispatch attachment '${attachmentId}' not found`,
      "ATTACHMENT_NOT_FOUND",
    );
    const absPath = this.resolveSafePath(found.storage_rel_path);
    if (!fs.existsSync(absPath)) {
      throw new ServiceError(
        `Attachment file '${attachmentId}' missing on disk`,
        404,
        "ATTACHMENT_FILE_MISSING",
      );
    }
    return {
      attachment: mapAttachmentRow({
        ...found,
        project_id: STUDIO_GLOBAL_SCOPE_ID,
      }),
      absPath,
    };
  }

  resolveGlobalAttachmentsForSend(
    attachmentIds: ReadonlyArray<string>,
  ): DispatchAttachment[] {
    const uniqueIds = Array.from(
      new Set(attachmentIds.map((id) => id.trim()).filter(Boolean)),
    );
    if (uniqueIds.length === 0) return [];
    const placeholders = uniqueIds.map(() => "?").join(", ");
    const rows = this.db
      .prepare(
        `SELECT * FROM studio_dispatch_attachments WHERE id IN (${placeholders})`,
      )
      .all(...uniqueIds) as Array<Omit<DispatchAttachmentRow, "project_id">>;
    const byId = new Map(rows.map((r) => [r.id, r]));
    const resolved: DispatchAttachment[] = [];
    for (const id of uniqueIds) {
      const row = byId.get(id);
      if (!row) {
        throw new ServiceError(
          `图片附件 '${id}' 不存在`,
          404,
          "ATTACHMENT_NOT_FOUND",
        );
      }
      if (row.message_id) {
        throw new ServiceError(
          `图片附件 '${id}' 已关联到其他消息，请重新上传`,
          400,
          "ATTACHMENT_ALREADY_USED",
        );
      }
      const absPath = this.resolveSafePath(row.storage_rel_path);
      if (!fs.existsSync(absPath)) {
        throw new ServiceError(
          `图片附件 '${id}' 文件已丢失，请重新上传`,
          404,
          "ATTACHMENT_FILE_MISSING",
        );
      }
      resolved.push(
        mapAttachmentRow({ ...row, project_id: STUDIO_GLOBAL_SCOPE_ID }),
      );
    }
    return resolved;
  }

  bindGlobalAttachmentsToMessage(
    messageId: string,
    attachmentIds: ReadonlyArray<string>,
  ): void {
    if (attachmentIds.length === 0) return;
    const stmt = this.db.prepare(
      `UPDATE studio_dispatch_attachments SET message_id = ? WHERE id = ?`,
    );
    for (const id of attachmentIds) {
      stmt.run(messageId, id);
    }
  }

  listGlobalPromptImagesForTriggers(
    triggerIds: ReadonlyArray<string>,
    explicitAttachmentIds?: ReadonlyArray<string>,
  ): PromptImageInput[] {
    const rowsById = new Map<string, Omit<DispatchAttachmentRow, "project_id">>();
    const cleanTriggers = Array.from(
      new Set(triggerIds.map((t) => t.trim()).filter(Boolean)),
    );
    if (cleanTriggers.length > 0) {
      const placeholders = cleanTriggers.map(() => "?").join(", ");
      const byMsg = this.db
        .prepare(
          `SELECT * FROM studio_dispatch_attachments
           WHERE message_id IN (${placeholders})
           ORDER BY created_at ASC`,
        )
        .all(...cleanTriggers) as Array<Omit<DispatchAttachmentRow, "project_id">>;
      for (const r of byMsg) rowsById.set(r.id, r);
    }
    const cleanExplicit = Array.from(
      new Set((explicitAttachmentIds ?? []).map((id) => id.trim()).filter(Boolean)),
    );
    if (cleanExplicit.length > 0) {
      const placeholders = cleanExplicit.map(() => "?").join(", ");
      const byId = this.db
        .prepare(
          `SELECT * FROM studio_dispatch_attachments
           WHERE id IN (${placeholders})
           ORDER BY created_at ASC`,
        )
        .all(...cleanExplicit) as Array<Omit<DispatchAttachmentRow, "project_id">>;
      for (const r of byId) rowsById.set(r.id, r);
    }
    const out: PromptImageInput[] = [];
    for (const row of rowsById.values()) {
      try {
        const absPath = this.resolveSafePath(row.storage_rel_path);
        if (!fs.existsSync(absPath)) continue;
        out.push({
          attachmentId: row.id,
          name: row.name,
          mimeType: row.mime_type,
          sizeBytes: row.size_bytes,
          absPath,
          dataBase64: fs.readFileSync(absPath).toString("base64"),
        });
      } catch {
        // Skip unreadable attachment
      }
    }
    return out;
  }
}

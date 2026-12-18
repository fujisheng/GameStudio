import { z } from "zod";
import {
  CHAT_MESSAGE_MAX_QUOTES,
  ChatQuoteSchema,
} from "./chat-quotes.js";
import { ChatInteractionModeSchema } from "./super-agent-harness.js";

export const DISPATCH_IMAGE_ALLOWED_MIME_TYPES = [
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
] as const;

export type DispatchImageMimeType =
  (typeof DISPATCH_IMAGE_ALLOWED_MIME_TYPES)[number];

/** 单张会话图片最大体积：10MB */
export const DISPATCH_IMAGE_MAX_BYTES = 10 * 1024 * 1024;

/** 单条会话消息最多附带图片张数 */
export const DISPATCH_MESSAGE_MAX_ATTACHMENTS = 6;

const ALLOWED_MIME_SET: ReadonlySet<string> = new Set(
  DISPATCH_IMAGE_ALLOWED_MIME_TYPES,
);

const ALLOWED_EXT_TO_MIME: Readonly<Record<string, DispatchImageMimeType>> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
};

export const DispatchAttachmentSchema = z.object({
  id: z.string().min(1),
  projectId: z.string().min(1),
  messageId: z.string().nullable().default(null),
  name: z.string().min(1),
  mimeType: z.string().min(1),
  sizeBytes: z.number().int().nonnegative(),
  isImage: z.boolean().default(true),
  url: z.string().min(1),
  createdAt: z.number().int().nonnegative(),
});

export type DispatchAttachment = z.infer<typeof DispatchAttachmentSchema>;

export const SendDispatchMessageSchema = z
  .object({
    text: z.string().max(8000).optional().default(""),
    attachmentIds: z
      .array(z.string().trim().min(1).max(120))
      .max(DISPATCH_MESSAGE_MAX_ATTACHMENTS)
      .optional()
      .default([]),
    mode: ChatInteractionModeSchema.optional(),
    quotes: z
      .array(ChatQuoteSchema)
      .max(CHAT_MESSAGE_MAX_QUOTES)
      .optional()
      .default([]),
  })
  .transform((data) => ({
    text: data.text.trim(),
    attachmentIds: Array.from(new Set(data.attachmentIds)),
    ...(data.mode !== undefined ? { mode: data.mode } : {}),
    ...(data.quotes.length > 0 ? { quotes: data.quotes } : {}),
  }))
  .refine(
    (data) =>
      data.text.length > 0 ||
      data.attachmentIds.length > 0 ||
      Boolean(data.quotes?.some((q) => Boolean(q.note?.trim()))),
    {
      message: "请输入消息内容或至少附带一张图片",
      path: ["text"],
    },
  );

export type SendDispatchMessageInput = z.infer<typeof SendDispatchMessageSchema>;

export interface DispatchImageValidationResult {
  ok: boolean;
  code?: "UNSUPPORTED_IMAGE_TYPE" | "EMPTY_FILE" | "IMAGE_TOO_LARGE";
  message?: string;
  normalizedMime?: DispatchImageMimeType;
}

export function normalizeDispatchImageMime(
  mimeType: string | undefined | null,
  fileName?: string,
): DispatchImageMimeType | null {
  const cleanMime = (mimeType ?? "").split(";")[0]!.trim().toLowerCase();
  if (cleanMime === "image/jpg") {
    return "image/jpeg";
  }
  if (ALLOWED_MIME_SET.has(cleanMime)) {
    return cleanMime as DispatchImageMimeType;
  }
  if (!cleanMime || cleanMime === "application/octet-stream") {
    const ext = fileName
      ? (/\.[a-z0-9]+$/i.exec(fileName.trim())?.[0]?.toLowerCase() ?? "")
      : "";
    if (ext && ext in ALLOWED_EXT_TO_MIME) {
      return ALLOWED_EXT_TO_MIME[ext]!;
    }
  }
  return null;
}

export function validateDispatchImageMeta(
  mimeType: string | undefined | null,
  sizeBytes: number,
  fileName?: string,
): DispatchImageValidationResult {
  const normalizedMime = normalizeDispatchImageMime(mimeType, fileName);
  if (!normalizedMime) {
    return {
      ok: false,
      code: "UNSUPPORTED_IMAGE_TYPE",
      message: "仅支持 PNG、JPEG、WebP、GIF 格式的图片",
    };
  }
  if (!Number.isFinite(sizeBytes) || sizeBytes <= 0) {
    return {
      ok: false,
      code: "EMPTY_FILE",
      message: "图片文件为空，请选择有效的图片",
    };
  }
  if (sizeBytes > DISPATCH_IMAGE_MAX_BYTES) {
    return {
      ok: false,
      code: "IMAGE_TOO_LARGE",
      message: `单张图片不能超过 ${Math.round(DISPATCH_IMAGE_MAX_BYTES / (1024 * 1024))}MB`,
    };
  }
  return { ok: true, normalizedMime };
}

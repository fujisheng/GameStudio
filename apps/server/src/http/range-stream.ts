import fs from "node:fs";
import type { FastifyReply, FastifyRequest } from "fastify";

export interface ParsedByteRange {
  start: number;
  end: number;
}

export type ByteRangeParseResult =
  | { kind: "none" }
  | { kind: "satisfiable"; range: ParsedByteRange }
  | { kind: "unsatisfiable" };

/** 解析 HTTP Range 字节范围请求头（支持 bytes=start-end、bytes=start- 与 bytes=-suffix） */
export function parseHttpByteRange(
  rangeHeader: string | undefined,
  totalBytes: number,
): ByteRangeParseResult {
  if (!rangeHeader || !rangeHeader.trim()) {
    return { kind: "none" };
  }
  const trimmed = rangeHeader.trim();
  if (!/^bytes=/i.test(trimmed)) {
    return { kind: "none" };
  }
  if (totalBytes <= 0) {
    return { kind: "unsatisfiable" };
  }
  const spec = trimmed.slice(6).split(",")[0]?.trim() ?? "";
  const dashIdx = spec.indexOf("-");
  if (dashIdx === -1) {
    return { kind: "unsatisfiable" };
  }
  const startRaw = spec.slice(0, dashIdx).trim();
  const endRaw = spec.slice(dashIdx + 1).trim();

  if (startRaw === "") {
    if (!/^\d+$/.test(endRaw)) {
      return { kind: "unsatisfiable" };
    }
    const suffix = Number(endRaw);
    if (!Number.isSafeInteger(suffix) || suffix <= 0) {
      return { kind: "unsatisfiable" };
    }
    const start = Math.max(0, totalBytes - suffix);
    return {
      kind: "satisfiable",
      range: { start, end: totalBytes - 1 },
    };
  }

  if (!/^\d+$/.test(startRaw) || (endRaw !== "" && !/^\d+$/.test(endRaw))) {
    return { kind: "unsatisfiable" };
  }
  const start = Number(startRaw);
  if (!Number.isSafeInteger(start) || start < 0 || start >= totalBytes) {
    return { kind: "unsatisfiable" };
  }
  const requestedEnd = endRaw === "" ? totalBytes - 1 : Number(endRaw);
  if (!Number.isSafeInteger(requestedEnd) || requestedEnd < start) {
    return { kind: "unsatisfiable" };
  }
  const end = Math.min(requestedEnd, totalBytes - 1);
  return {
    kind: "satisfiable",
    range: { start, end },
  };
}

export interface SendRangeAwareFileOptions {
  absPath: string;
  mimeType: string;
  sizeBytes: number;
  cacheControl: string;
  contentDisposition?: string;
}

/** 统一输出支持 Range 206/416 与 nosniff/CSP 沙箱头的受控媒体/文件流 */
export function sendRangeAwareFile(
  req: FastifyRequest,
  reply: FastifyReply,
  options: SendRangeAwareFileOptions,
) {
  reply.header("Content-Type", options.mimeType);
  reply.header("Accept-Ranges", "bytes");
  reply.header("X-Content-Type-Options", "nosniff");
  reply.header("Content-Security-Policy", "sandbox; default-src 'none'");
  reply.header("Cache-Control", options.cacheControl);
  if (options.contentDisposition) {
    reply.header("Content-Disposition", options.contentDisposition);
  }

  const rawRangeHeader =
    typeof req.headers.range === "string" ? req.headers.range : undefined;
  const parsed = parseHttpByteRange(rawRangeHeader, options.sizeBytes);

  if (parsed.kind === "unsatisfiable") {
    reply.header("Content-Range", `bytes */${options.sizeBytes}`);
    return reply.code(416).send();
  }

  if (parsed.kind === "satisfiable") {
    const { start, end } = parsed.range;
    const chunkSize = end - start + 1;
    reply.header("Content-Range", `bytes ${start}-${end}/${options.sizeBytes}`);
    reply.header("Content-Length", String(chunkSize));
    return reply
      .code(206)
      .send(fs.createReadStream(options.absPath, { start, end }));
  }

  reply.header("Content-Length", String(options.sizeBytes));
  return reply.send(fs.createReadStream(options.absPath));
}

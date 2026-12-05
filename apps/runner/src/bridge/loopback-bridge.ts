import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { McpToolNameSchema, type McpToolName } from "@gamestudio/protocol";

export interface BridgeRunRegistration {
  runId: string;
  taskToken: string;
  projectId: string;
  taskId: string;
  runnerId: string;
  localPath: string;
  sandboxDir?: string;
}

interface StoredBridgeRun extends BridgeRunRegistration {
  revoked: boolean;
}

export interface ServerUploadConfig {
  serverHttpBaseUrl: string;
  runnerToken: string;
}

export interface ForwardMcpInvokeInput {
  runId: string;
  taskToken: string;
  toolName: McpToolName;
  args: Record<string, unknown>;
}

export interface ForwardMcpInvokeResult {
  ok: boolean;
  status?: number;
  result?: unknown;
  error?: {
    code: number | string;
    message: string;
  };
}

export type ForwardMcpInvokeFn = (
  input: ForwardMcpInvokeInput,
) => Promise<ForwardMcpInvokeResult>;

export interface LoopbackBridgeOptions {
  port?: number;
  serverHttpBaseUrl?: string;
  runnerToken?: string;
  forwardMcpInvoke?: ForwardMcpInvokeFn;
  maxJsonBodyBytes?: number;
}

interface MultipartFileItem {
  absPath: string;
  relPosixPath: string;
}

class BridgeHttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "BridgeHttpError";
  }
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

function inferContentType(relPath: string): string {
  const ext = path.posix.extname(relPath.toLowerCase());
  return MIME_BY_EXTENSION[ext] ?? "application/octet-stream";
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function sanitizeHeaderParam(value: string): string {
  return value.replace(/[\r\n"]/g, "_");
}

function validateSafeRelativeSubPath(raw: string): string {
  const trimmed = raw.trim();
  if (
    !trimmed ||
    trimmed.includes("\0") ||
    trimmed.includes("\\") ||
    trimmed.startsWith("/") ||
    trimmed.endsWith("/") ||
    /^[a-zA-Z]:/.test(trimmed)
  ) {
    throw new BridgeHttpError(
      400,
      "INVALID_ENTRY_FILE",
      `Unsafe relative path '${raw}'`,
    );
  }
  const segments = trimmed.split("/");
  for (const seg of segments) {
    if (!seg || seg === "." || seg === "..") {
      throw new BridgeHttpError(
        400,
        "INVALID_ENTRY_FILE",
        `Path traversal segment rejected in '${raw}'`,
      );
    }
  }
  return segments.join("/");
}

function collectUploadFiles(targetPath: string): {
  isDirectory: boolean;
  files: MultipartFileItem[];
} {
  let rootStat: fs.Stats;
  try {
    rootStat = fs.lstatSync(targetPath);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "ENOENT") {
      throw new BridgeHttpError(
        404,
        "ARTIFACT_SOURCE_NOT_FOUND",
        `Local artifact path does not exist: '${targetPath}'`,
      );
    }
    throw err;
  }

  if (rootStat.isSymbolicLink()) {
    throw new BridgeHttpError(
      400,
      "SYMLINK_REJECTED",
      `Symbolic link artifact source rejected: '${targetPath}'`,
    );
  }

  if (rootStat.isFile()) {
    return {
      isDirectory: false,
      files: [
        {
          absPath: targetPath,
          relPosixPath: path.basename(targetPath),
        },
      ],
    };
  }

  if (!rootStat.isDirectory()) {
    throw new BridgeHttpError(
      400,
      "INVALID_ARTIFACT_SOURCE",
      `Artifact path must be a regular file or directory: '${targetPath}'`,
    );
  }

  const realRoot = fs.realpathSync(targetPath);
  const files: MultipartFileItem[] = [];

  const walk = (dirAbs: string) => {
    const entries = fs.readdirSync(dirAbs);
    entries.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

    for (const entryName of entries) {
      const entryAbs = path.join(dirAbs, entryName);
      const stat = fs.lstatSync(entryAbs);

      if (stat.isSymbolicLink()) {
        throw new BridgeHttpError(
          400,
          "SYMLINK_REJECTED",
          `Symbolic link rejected inside artifact bundle: '${entryAbs}'`,
        );
      }

      const relLogical = path.relative(targetPath, entryAbs);
      if (
        !relLogical ||
        relLogical.startsWith("..") ||
        path.isAbsolute(relLogical)
      ) {
        throw new BridgeHttpError(
          400,
          "PATH_ESCAPE_REJECTED",
          `Artifact entry '${entryAbs}' escapes bundle root`,
        );
      }

      const realEntry = fs.realpathSync(entryAbs);
      const relReal = path.relative(realRoot, realEntry);
      if (!relReal || relReal.startsWith("..") || path.isAbsolute(relReal)) {
        throw new BridgeHttpError(
          400,
          "PATH_ESCAPE_REJECTED",
          `Artifact entry realpath '${realEntry}' escapes bundle root`,
        );
      }

      if (stat.isDirectory()) {
        walk(entryAbs);
      } else if (stat.isFile()) {
        files.push({
          absPath: entryAbs,
          relPosixPath: relLogical.split(path.sep).join("/"),
        });
      } else {
        throw new BridgeHttpError(
          400,
          "INVALID_ARTIFACT_ENTRY",
          `Unsupported file type inside bundle: '${entryAbs}'`,
        );
      }
    }
  };

  walk(targetPath);

  if (files.length === 0) {
    throw new BridgeHttpError(
      400,
      "EMPTY_DIRECTORY",
      `Artifact directory contains no files: '${targetPath}'`,
    );
  }

  return { isDirectory: true, files };
}

/** 严格流式生成 Multipart Body：所有文本字段先于文件流发出，文件按块读取零整包缓冲 */
async function* generateMultipartChunks(
  boundary: string,
  fields: Array<[string, string]>,
  files: MultipartFileItem[],
): AsyncGenerator<Buffer> {
  for (const [fieldName, value] of fields) {
    const safeName = sanitizeHeaderParam(fieldName);
    const header =
      `--${boundary}\r\n` +
      `Content-Disposition: form-data; name="${safeName}"\r\n\r\n`;
    yield Buffer.from(header, "utf8");
    yield Buffer.from(value, "utf8");
    yield Buffer.from("\r\n", "utf8");
  }

  for (const file of files) {
    const safeRel = sanitizeHeaderParam(file.relPosixPath);
    const contentType = inferContentType(file.relPosixPath);
    const header =
      `--${boundary}\r\n` +
      `Content-Disposition: form-data; name="file"; filename="${safeRel}"\r\n` +
      `Content-Type: ${contentType}\r\n\r\n`;
    yield Buffer.from(header, "utf8");

    const fileStream = fs.createReadStream(file.absPath);
    try {
      for await (const chunk of fileStream) {
        yield Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      }
    } finally {
      fileStream.destroy();
    }
    yield Buffer.from("\r\n", "utf8");
  }

  yield Buffer.from(`--${boundary}--\r\n`, "utf8");
}

function sendJson(
  res: http.ServerResponse,
  status: number,
  payload: unknown,
): void {
  if (res.headersSent) {
    return;
  }
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body, "utf8"),
  });
  res.end(body);
}

async function readJsonBody(
  req: http.IncomingMessage,
  maxBytes: number,
): Promise<unknown> {
  const chunks: Buffer[] = [];
  let totalBytes = 0;

  for await (const rawChunk of req) {
    const chunk = Buffer.isBuffer(rawChunk) ? rawChunk : Buffer.from(rawChunk);
    totalBytes += chunk.length;
    if (totalBytes > maxBytes) {
      throw new BridgeHttpError(
        413,
        "PAYLOAD_TOO_LARGE",
        "Request body exceeds limit",
      );
    }
    chunks.push(chunk);
  }

  const rawText = Buffer.concat(chunks).toString("utf8");
  try {
    return JSON.parse(rawText);
  } catch {
    throw new BridgeHttpError(400, "INVALID_JSON", "Request body must be valid JSON");
  }
}

async function postStreamingMultipart(
  uploadUrl: string,
  headers: Record<string, string>,
  multipartStream: Readable,
): Promise<{ status: number; bodyText: string }> {
  const url = new URL(uploadUrl);
  const transport = url.protocol === "https:" ? https : http;

  return new Promise((resolve, reject) => {
    let responseStarted = false;
    let settled = false;

    const clientReq = transport.request(
      url,
      {
        method: "POST",
        headers: {
          ...headers,
          "Transfer-Encoding": "chunked",
        },
      },
      (res) => {
        responseStarted = true;
        const respChunks: Buffer[] = [];
        res.on("data", (c: Buffer) => respChunks.push(c));
        res.on("end", () => {
          if (!settled) {
            settled = true;
            resolve({
              status: res.statusCode ?? 500,
              bodyText: Buffer.concat(respChunks).toString("utf8"),
            });
          }
        });
        res.on("error", (err) => {
          if (!settled) {
            settled = true;
            reject(err);
          }
        });
      },
    );

    clientReq.on("error", (err) => {
      multipartStream.destroy();
      if (!responseStarted && !settled) {
        settled = true;
        reject(err);
      }
    });

    pipeline(multipartStream, clientReq).catch((err) => {
      // 若服务端已发送早退错误响应并关闭连接，保留服务端响应而非覆盖为流错误
      if (!responseStarted && !settled) {
        settled = true;
        clientReq.destroy();
        reject(err);
      }
    });
  });
}

/**
 * 本地 127.0.0.1 Loopback 鉴权桥：
 * - taskToken 仅驻留内存，绝不暴露给子进程或磁盘配置；
 * - 校验并代理 studio-mcp / studio-cli 的 /mcp/invoke 调用；
 * - 为本地文件与多文件 html_bundle 目录提供纯流式 HTTP Multipart 直传。
 */
export class LoopbackBridge {
  private readonly requestedPort: number;
  private readonly maxJsonBodyBytes: number;
  private serverHttpBaseUrl?: string;
  private runnerToken?: string;
  private forwardMcpInvoke?: ForwardMcpInvokeFn;

  private readonly runs = new Map<string, StoredBridgeRun>();
  private server: http.Server | null = null;
  private boundPort: number | null = null;

  constructor(options: LoopbackBridgeOptions = {}) {
    this.requestedPort = options.port ?? 3910;
    this.maxJsonBodyBytes = options.maxJsonBodyBytes ?? 4 * 1024 * 1024;
    if (options.serverHttpBaseUrl && options.runnerToken) {
      this.configureServerUpload({
        serverHttpBaseUrl: options.serverHttpBaseUrl,
        runnerToken: options.runnerToken,
      });
    } else {
      this.serverHttpBaseUrl = options.serverHttpBaseUrl?.replace(/\/+$/, "");
      this.runnerToken = options.runnerToken;
    }
    this.forwardMcpInvoke = options.forwardMcpInvoke;
  }

  registerRun(entry: BridgeRunRegistration): void {
    this.runs.set(entry.runId, {
      ...entry,
      localPath: path.resolve(entry.localPath),
      revoked: false,
    });
  }

  updateTaskToken(runId: string, taskToken: string): boolean {
    const existing = this.runs.get(runId);
    if (!existing) {
      return false;
    }
    existing.taskToken = taskToken;
    return true;
  }

  revokeRun(runId: string): boolean {
    const existing = this.runs.get(runId);
    if (!existing) {
      return false;
    }
    existing.revoked = true;
    return true;
  }

  isRevoked(runId: string): boolean {
    return this.runs.get(runId)?.revoked === true;
  }

  unregisterRun(runId: string): boolean {
    return this.runs.delete(runId);
  }

  configureServerUpload(config: ServerUploadConfig): void {
    this.serverHttpBaseUrl = config.serverHttpBaseUrl.trim().replace(/\/+$/, "");
    this.runnerToken = config.runnerToken.trim();
  }

  setForwardMcpInvoke(fn: ForwardMcpInvokeFn): void {
    this.forwardMcpInvoke = fn;
  }

  getPort(): number {
    if (this.boundPort === null) {
      throw new Error("LoopbackBridge is not started");
    }
    return this.boundPort;
  }

  getBaseUrl(): string {
    return `http://127.0.0.1:${this.getPort()}`;
  }

  async start(): Promise<number> {
    if (this.server && this.boundPort !== null) {
      return this.boundPort;
    }

    const server = http.createServer((req, res) => {
      void this.handleRequest(req, res);
    });

    await new Promise<void>((resolve, reject) => {
      const onError = (err: Error) => {
        server.off("listening", onListening);
        reject(err);
      };
      const onListening = () => {
        server.off("error", onError);
        resolve();
      };
      server.once("error", onError);
      server.once("listening", onListening);
      server.listen(this.requestedPort, "127.0.0.1");
    });

    const address = server.address();
    if (!address || typeof address === "string") {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      throw new Error("Expected TCP address from LoopbackBridge");
    }

    this.server = server;
    this.boundPort = address.port;
    return address.port;
  }

  async stop(): Promise<void> {
    const server = this.server;
    this.server = null;
    this.boundPort = null;
    if (!server) {
      return;
    }
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  }

  private async handleRequest(
    req: http.IncomingMessage,
    res: http.ServerResponse,
  ): Promise<void> {
    try {
      const urlPath = (req.url ?? "").split("?")[0];
      if (urlPath !== "/mcp/invoke") {
        throw new BridgeHttpError(404, "NOT_FOUND", "Unknown bridge endpoint");
      }
      if (req.method !== "POST") {
        throw new BridgeHttpError(
          405,
          "METHOD_NOT_ALLOWED",
          "Only POST is supported on /mcp/invoke",
        );
      }

      const rawBody = await readJsonBody(req, this.maxJsonBodyBytes);
      if (!isPlainRecord(rawBody)) {
        throw new BridgeHttpError(
          400,
          "INVALID_BODY",
          "Request payload must be a JSON object",
        );
      }

      const headerRunIdRaw = req.headers["x-studio-run-id"];
      const headerRunId =
        typeof headerRunIdRaw === "string" ? headerRunIdRaw.trim() : "";
      const bodyRunId =
        typeof rawBody.runId === "string" ? rawBody.runId.trim() : "";

      if (bodyRunId && headerRunId && bodyRunId !== headerRunId) {
        throw new BridgeHttpError(
          403,
          "RUN_ID_MISMATCH",
          "Body runId does not match x-studio-run-id header",
        );
      }

      const runId = bodyRunId || headerRunId;
      if (!runId) {
        throw new BridgeHttpError(
          403,
          "MISSING_RUN_ID",
          "Missing registered runId",
        );
      }

      const run = this.runs.get(runId);
      if (!run) {
        throw new BridgeHttpError(
          403,
          "UNKNOWN_RUN",
          `Run '${runId}' is not registered on this bridge`,
        );
      }
      if (run.revoked) {
        throw new BridgeHttpError(
          403,
          "RUN_REVOKED",
          `Run '${runId}' has been revoked`,
        );
      }

      const toolParsed = McpToolNameSchema.safeParse(rawBody.toolName);
      if (!toolParsed.success) {
        throw new BridgeHttpError(
          400,
          "INVALID_TOOL_NAME",
          `Unsupported studio-mcp tool '${String(rawBody.toolName ?? "")}'`,
        );
      }
      const toolName = toolParsed.data;

      if (rawBody.args !== undefined && !isPlainRecord(rawBody.args)) {
        throw new BridgeHttpError(
          400,
          "INVALID_ARGS",
          "Tool args must be a plain JSON object",
        );
      }
      const args: Record<string, unknown> = rawBody.args
        ? { ...rawBody.args }
        : {};

      if (
        typeof args.runId === "string" &&
        args.runId.trim().length > 0 &&
        args.runId.trim() !== runId
      ) {
        throw new BridgeHttpError(
          403,
          "RUN_ID_MISMATCH",
          "Tool args.runId does not match active runId",
        );
      }

      if (
        toolName === "studio_upload_artifact" &&
        typeof args.localPath === "string" &&
        args.localPath.trim().length > 0
      ) {
        const uploadResult = await this.handleLocalArtifactUpload(run, args);
        sendJson(res, 200, uploadResult);
        return;
      }

      if (!this.forwardMcpInvoke) {
        throw new BridgeHttpError(
          503,
          "BRIDGE_FORWARDER_NOT_CONFIGURED",
          "No MCP forwarder configured on LoopbackBridge",
        );
      }

      const forwarded = await this.forwardMcpInvoke({
        runId: run.runId,
        taskToken: run.taskToken,
        toolName,
        args,
      });

      if (forwarded.ok) {
        sendJson(res, forwarded.status ?? 200, {
          ok: true,
          result: forwarded.result,
        });
        return;
      }

      const errCode = forwarded.error?.code;
      const status =
        forwarded.status ??
        (typeof errCode === "number" && errCode >= 400 && errCode < 600
          ? errCode
          : 400);
      sendJson(res, status, {
        ok: false,
        error: forwarded.error ?? {
          code: "MCP_FORWARD_FAILED",
          message: "MCP tool execution failed",
        },
      });
    } catch (err) {
      if (err instanceof BridgeHttpError) {
        sendJson(res, err.status, {
          ok: false,
          error: {
            code: err.code,
            message: err.message,
          },
        });
        return;
      }
      sendJson(res, 500, {
        ok: false,
        error: {
          code: "INTERNAL_BRIDGE_ERROR",
          message: err instanceof Error ? err.message : String(err),
        },
      });
    }
  }

  private async handleLocalArtifactUpload(
    run: StoredBridgeRun,
    args: Record<string, unknown>,
  ): Promise<{
    ok: true;
    artifactId: string;
    kind: string;
    thumbnailReady: boolean;
  }> {
    if (!this.serverHttpBaseUrl || !this.runnerToken) {
      throw new BridgeHttpError(
        503,
        "UPLOAD_NOT_CONFIGURED",
        "Server upload endpoint or runnerToken is not configured on LoopbackBridge",
      );
    }

    const rawLocalPath = String(args.localPath).trim();
    if (rawLocalPath.includes("\0")) {
      throw new BridgeHttpError(
        400,
        "INVALID_PATH",
        "Null byte rejected in localPath",
      );
    }

    const targetPath = path.isAbsolute(rawLocalPath)
      ? path.resolve(rawLocalPath)
      : path.resolve(run.localPath, rawLocalPath);

    const { isDirectory, files } = collectUploadFiles(targetPath);

    const kind =
      typeof args.kind === "string" && args.kind.trim().length > 0
        ? args.kind.trim()
        : "file";
    const name =
      typeof args.name === "string" && args.name.trim().length > 0
        ? args.name.trim()
        : path.basename(targetPath);

    let entryFile: string | undefined;
    if (typeof args.entryFile === "string" && args.entryFile.trim().length > 0) {
      entryFile = validateSafeRelativeSubPath(args.entryFile);
    } else if (isDirectory && kind === "html_bundle") {
      if (files.some((f) => f.relPosixPath === "index.html")) {
        entryFile = "index.html";
      } else {
        const firstHtml = files.find((f) => /\.html?$/i.test(f.relPosixPath));
        if (firstHtml) {
          entryFile = firstHtml.relPosixPath;
        }
      }
    }

    const pinned = args.pin === true || args.pinned === true ? "true" : "false";

    // 关键顺序约束：所有文本字段必须严格位于任何文件流 Part 之前发出以配合 Fastify Multipart
    const fields: Array<[string, string]> = [
      ["taskToken", run.taskToken],
      ["projectId", run.projectId],
      ["taskId", run.taskId],
      ["runId", run.runId],
      ["kind", kind],
      ["name", name],
    ];
    if (!isDirectory) {
      fields.push(["fileName", files[0].relPosixPath]);
    }
    if (entryFile !== undefined) {
      fields.push(["entryFile", entryFile]);
    }
    fields.push(["pinned", pinned]);
    if (args.metadata !== undefined) {
      fields.push(["metadata", JSON.stringify(args.metadata)]);
    }

    const boundary = `----GameStudioBoundary${crypto.randomBytes(16).toString("hex")}`;
    const multipartStream = Readable.from(
      generateMultipartChunks(boundary, fields, files),
    );

    const uploadResp = await postStreamingMultipart(
      `${this.serverHttpBaseUrl}/api/runner/artifacts/upload`,
      {
        Authorization: `Bearer ${this.runnerToken}`,
        "x-task-token": run.taskToken,
        "Content-Type": `multipart/form-data; boundary=${boundary}`,
      },
      multipartStream,
    );

    let parsedResp: unknown;
    try {
      parsedResp = JSON.parse(uploadResp.bodyText);
    } catch {
      parsedResp = undefined;
    }

    if (uploadResp.status < 200 || uploadResp.status >= 300) {
      if (isPlainRecord(parsedResp) && isPlainRecord(parsedResp.error)) {
        throw new BridgeHttpError(
          uploadResp.status,
          String(parsedResp.error.code ?? "UPLOAD_FAILED"),
          String(parsedResp.error.message ?? `Upload failed with HTTP ${uploadResp.status}`),
        );
      }
      throw new BridgeHttpError(
        uploadResp.status,
        "UPLOAD_FAILED",
        uploadResp.bodyText.trim() || `Upload failed with HTTP ${uploadResp.status}`,
      );
    }

    const artifact = isPlainRecord(parsedResp) && isPlainRecord(parsedResp.artifact)
      ? parsedResp.artifact
      : null;
    const artifactId = artifact && typeof artifact.id === "string" ? artifact.id : null;
    const artifactKind =
      artifact && typeof artifact.kind === "string" ? artifact.kind : null;

    if (!artifact || !artifactId || !artifactKind) {
      throw new BridgeHttpError(
        502,
        "INVALID_SERVER_UPLOAD_RESPONSE",
        "Server upload response did not include artifact metadata",
      );
    }

    const metadata = isPlainRecord(artifact.metadata)
      ? artifact.metadata
      : undefined;
    const thumbnailReady = Boolean(
      metadata?.thumbnailReady ?? artifact.thumbnailReady,
    );

    return {
      ok: true,
      artifactId,
      kind: artifactKind,
      thumbnailReady,
    };
  }
}

import crypto from "node:crypto";
import fs from "node:fs";
import http, { type IncomingMessage, type ServerResponse } from "node:http";
import https from "node:https";
import type { AddressInfo } from "node:net";
import type { Duplex } from "node:stream";
import { WebSocket, WebSocketServer, type RawData } from "ws";
import {
  RELAY_BINARY_KIND_WS_FORWARD,
  RELAY_PROTOCOL_VERSION,
  RELAY_TOKEN_HEADER,
  RELAY_TOKEN_QUERY_PARAM,
  UNITY_LIVE_FRAME_HEADER_BYTES,
  UNITY_LIVE_FRAME_MAGIC,
  RedeemRelayPairingCodeSchema,
  RelayNodeIdSchema,
  RelayTunnelMessageSchema,
  decodeRelayBinaryFrame,
  encodeRelayBinaryFrame,
  isGsufNonKeyframePacket,
  type RelayTunnelMessage,
} from "@gamestudio/protocol";

function isGsufKeyframePacket(payload: Uint8Array): boolean {
  if (payload.byteLength < UNITY_LIVE_FRAME_HEADER_BYTES) {
    return false;
  }
  const view = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
  if (view.getUint32(0, false) !== UNITY_LIVE_FRAME_MAGIC) {
    return false;
  }
  return !isGsufNonKeyframePacket(payload);
}

const HTTP_CHUNK_BYTES = 64 * 1024;
const DEFAULT_MAX_VIDEO_BUFFERED_BYTES = 2 * 1024 * 1024;
const MAX_PENDING_CLIENT_WS_MESSAGES = 64;
const MAX_PAIRING_TTL_MS = 10 * 60 * 1000;
const RELAY_SERVER_VERSION = "0.1.0";

function rawDataToBuffer(raw: RawData): Buffer {
  if (Buffer.isBuffer(raw)) {
    return raw;
  }
  if (Array.isArray(raw)) {
    return Buffer.concat(raw);
  }
  return Buffer.from(raw);
}

const HOP_BY_HOP_HEADERS = new Set([
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailer",
  "trailers",
  "transfer-encoding",
  "upgrade",
  "host",
]);

const ALLOWED_NATIVE_ORIGINS = new Set([
  "tauri://localhost",
  "http://tauri.localhost",
  "https://tauri.localhost",
  "capacitor://localhost",
  "http://localhost",
  "https://localhost",
]);

export interface RelayServerConfig {
  host: string;
  port: number;
  sharedSecret: string;
  publicBaseUrl?: string;
  requireTls?: boolean;
  tlsCertPath?: string;
  tlsKeyPath?: string;
  allowedOrigins?: string[];
  heartbeatIntervalMs?: number;
  heartbeatTimeoutMs?: number;
  requestTimeoutMs?: number;
  maxBodyBytes?: number;
  maxConcurrentHttpPerNode?: number;
  maxConcurrentWsPerNode?: number;
  maxVideoBufferedBytes?: number;
  rateLimitWindowMs?: number;
  rateLimitMaxRequests?: number;
  authFailMaxAttempts?: number;
  pairingRateLimitMaxRequests?: number;
}

interface PendingHttpTunnelRequest {
  reqId: string;
  res: ServerResponse;
  nodeId: string;
  corsOrigin: string | null;
  headersSent: boolean;
  finished: boolean;
  responseBytes: number;
  timer: ReturnType<typeof setTimeout>;
}

interface PendingClientWsBridge {
  connId: string;
  nodeId: string;
  clientWs: WebSocket;
  opened: boolean;
  awaitingKeyframe: boolean;
  queuedMessages: Array<
    | { isBinary: true; data: Buffer }
    | { isBinary: false; data: string }
  >;
}

interface RegisteredNode {
  nodeId: string;
  nodeName: string;
  sessionId: string;
  clientAccessToken: string;
  ws: WebSocket;
  connectedAt: number;
  lastPongAt: number;
  binaryWsNegotiated: boolean;
  activeHttp: Map<string, PendingHttpTunnelRequest>;
  activeWs: Map<string, PendingClientWsBridge>;
}

interface PairingCodeEntry {
  code: string;
  nodeId: string;
  expiresAt: number;
}

interface RateCounter {
  count: number;
  resetAt: number;
}

function timingSafeEqualString(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) {
    // Keep comparison work constant-ish even when lengths mismatch
    crypto.timingSafeEqual(bufA, bufA);
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

function extractClientIp(req: IncomingMessage): string {
  const xff = req.headers["x-forwarded-for"];
  if (typeof xff === "string" && xff.trim()) {
    return xff.split(",")[0]!.trim();
  }
  return req.socket.remoteAddress ?? "unknown";
}

function isRequestTls(req: IncomingMessage): boolean {
  if ((req.socket as { encrypted?: boolean }).encrypted) {
    return true;
  }
  const forwardedProto = req.headers["x-forwarded-proto"];
  if (typeof forwardedProto === "string") {
    const first = forwardedProto.split(",")[0]?.trim().toLowerCase();
    if (first === "https" || first === "wss") {
      return true;
    }
  }
  return false;
}

function sendJson(
  res: ServerResponse,
  statusCode: number,
  body: Record<string, unknown>,
  extraHeaders?: Record<string, string>,
): void {
  if (res.writableEnded || res.destroyed) {
    return;
  }
  const payload = JSON.stringify(body);
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": String(Buffer.byteLength(payload)),
    "X-Content-Type-Options": "nosniff",
    ...(extraHeaders ?? {}),
  });
  res.end(payload);
}

function rejectUpgrade(
  socket: Duplex,
  statusCode: 400 | 401 | 404 | 426 | 429 | 503,
  code: string,
  extraHeaders = "",
): void {
  const statusTextMap: Record<number, string> = {
    400: "Bad Request",
    401: "Unauthorized",
    404: "Not Found",
    426: "Upgrade Required",
    429: "Too Many Requests",
    503: "Service Unavailable",
  };
  const body = JSON.stringify({ error: code });
  socket.write(
    `HTTP/1.1 ${statusCode} ${statusTextMap[statusCode] ?? "Error"}\r\n` +
      "Content-Type: application/json; charset=utf-8\r\n" +
      `Content-Length: ${Buffer.byteLength(body)}\r\n` +
      extraHeaders +
      "Connection: close\r\n\r\n" +
      body,
  );
  socket.destroy();
}

function sanitizeIncomingHeaders(
  headers: IncomingMessage["headers"],
): Record<string, string | string[]> {
  const clean: Record<string, string | string[]> = {};
  for (const [rawKey, value] of Object.entries(headers)) {
    if (value === undefined) {
      continue;
    }
    const key = rawKey.toLowerCase();
    if (HOP_BY_HOP_HEADERS.has(key) || key === RELAY_TOKEN_HEADER) {
      continue;
    }
    clean[key] = value;
  }
  return clean;
}

function stripRelayTokenFromSearch(search: string): {
  queryToken: string;
  cleanSearch: string;
} {
  if (!search || search === "?") {
    return { queryToken: "", cleanSearch: "" };
  }
  const raw = search.startsWith("?") ? search.slice(1) : search;
  const kept: string[] = [];
  let queryToken = "";
  for (const segment of raw.split("&")) {
    if (!segment) {
      continue;
    }
    const eqIdx = segment.indexOf("=");
    const rawKey = eqIdx >= 0 ? segment.slice(0, eqIdx) : segment;
    let decodedKey = rawKey;
    try {
      decodedKey = decodeURIComponent(rawKey);
    } catch {
      // keep raw
    }
    if (decodedKey === RELAY_TOKEN_QUERY_PARAM) {
      const rawVal = eqIdx >= 0 ? segment.slice(eqIdx + 1) : "";
      try {
        queryToken = decodeURIComponent(rawVal).trim();
      } catch {
        queryToken = rawVal.trim();
      }
      continue;
    }
    kept.push(segment);
  }
  return {
    queryToken,
    cleanSearch: kept.length > 0 ? `?${kept.join("&")}` : "",
  };
}

function parseNodeRoute(rawUrl: string): {
  nodeId: string;
  forwardedPath: string;
  queryRelayToken: string;
} | null {
  const qIndex = rawUrl.indexOf("?");
  const pathname = qIndex >= 0 ? rawUrl.slice(0, qIndex) : rawUrl;
  const search = qIndex >= 0 ? rawUrl.slice(qIndex) : "";

  const match = /^\/r\/([^/]+)(\/.*)?$/.exec(pathname);
  if (!match) {
    return null;
  }
  let nodeId = match[1] ?? "";
  try {
    nodeId = decodeURIComponent(nodeId);
  } catch {
    return null;
  }
  if (!RelayNodeIdSchema.safeParse(nodeId).success) {
    return null;
  }

  const tailPath = match[2] && match[2].length > 0 ? match[2] : "/";
  const { queryToken, cleanSearch } = stripRelayTokenFromSearch(search);
  return {
    nodeId,
    forwardedPath: `${tailPath}${cleanSearch}`,
    queryRelayToken: queryToken,
  };
}

function normalizePairingCode(raw: string): string {
  return raw.trim().toUpperCase().replace(/\s+/g, "");
}

/**
 * GameStudio 自建外网中转服务器（Relay）：
 * - `/relay/tunnel`：接收桌面端出站 WSS/WS 持久隧道并按 nodeId 注册寻址
 * - `/r/:nodeId/*`：校验客户端中转令牌并双向流式转发 HTTP（完整保留 /knowledge/raw 安全头与 ?sessionToken=）
 * - `/r/:nodeId/ws/client`：校验客户端中转令牌并双向透传实时 WebSocket
 * - `/relay/pair/redeem`：支持短时单次配对码兑换，零第三方穿透依赖
 */
export class RelayServer {
  private readonly server: http.Server | https.Server;
  private readonly tunnelWss = new WebSocketServer({ noServer: true });
  private readonly clientWss = new WebSocketServer({ noServer: true });

  private readonly nodes = new Map<string, RegisteredNode>();
  private readonly pairingCodes = new Map<string, PairingCodeEntry>();

  private readonly requestRateMap = new Map<string, RateCounter>();
  private readonly authFailMap = new Map<string, RateCounter>();
  private readonly pairingRateMap = new Map<string, RateCounter>();

  private readonly heartbeatIntervalMs: number;
  private readonly heartbeatTimeoutMs: number;
  private readonly requestTimeoutMs: number;
  private readonly maxBodyBytes: number;
  private readonly maxConcurrentHttpPerNode: number;
  private readonly maxConcurrentWsPerNode: number;
  private readonly maxVideoBufferedBytes: number;
  private readonly rateLimitWindowMs: number;
  private readonly rateLimitMaxRequests: number;
  private readonly authFailMaxAttempts: number;
  private readonly pairingRateLimitMaxRequests: number;
  private readonly requireTls: boolean;
  private readonly extraAllowedOrigins: ReadonlySet<string>;

  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private startedAt = Date.now();
  private closed = false;

  constructor(private readonly config: RelayServerConfig) {
    if (!config.sharedSecret || config.sharedSecret.trim().length < 8) {
      throw new Error("RelayServer requires a sharedSecret of at least 8 characters");
    }

    this.heartbeatIntervalMs = config.heartbeatIntervalMs ?? 20_000;
    this.heartbeatTimeoutMs = config.heartbeatTimeoutMs ?? 60_000;
    this.requestTimeoutMs = config.requestTimeoutMs ?? 60_000;
    this.maxBodyBytes = config.maxBodyBytes ?? 64 * 1024 * 1024;
    this.maxConcurrentHttpPerNode = config.maxConcurrentHttpPerNode ?? 64;
    this.maxConcurrentWsPerNode = config.maxConcurrentWsPerNode ?? 32;
    this.maxVideoBufferedBytes =
      config.maxVideoBufferedBytes ?? DEFAULT_MAX_VIDEO_BUFFERED_BYTES;
    this.rateLimitWindowMs = config.rateLimitWindowMs ?? 60_000;
    this.rateLimitMaxRequests = config.rateLimitMaxRequests ?? 300;
    this.authFailMaxAttempts = config.authFailMaxAttempts ?? 20;
    this.pairingRateLimitMaxRequests = config.pairingRateLimitMaxRequests ?? 10;
    this.requireTls = Boolean(config.requireTls);
    this.extraAllowedOrigins = new Set(
      (config.allowedOrigins ?? []).map((o) => o.trim()).filter(Boolean),
    );

    if (config.tlsCertPath && config.tlsKeyPath) {
      this.server = https.createServer(
        {
          cert: fs.readFileSync(config.tlsCertPath),
          key: fs.readFileSync(config.tlsKeyPath),
        },
        (req, res) => {
          void this.handleHttpRequest(req, res);
        },
      );
    } else {
      this.server = http.createServer((req, res) => {
        void this.handleHttpRequest(req, res);
      });
    }

    this.server.on("upgrade", (req, socket, head) => {
      this.handleUpgrade(req, socket, head);
    });
    this.tunnelWss.on("error", () => {});
    this.clientWss.on("error", () => {});
  }

  async start(): Promise<void> {
    this.startedAt = Date.now();
    await new Promise<void>((resolve, reject) => {
      const onError = (err: Error) => {
        this.server.off("listening", onListening);
        reject(err);
      };
      const onListening = () => {
        this.server.off("error", onError);
        resolve();
      };
      this.server.once("error", onError);
      this.server.once("listening", onListening);
      this.server.listen(this.config.port, this.config.host);
    });

    this.heartbeatTimer = setInterval(() => {
      this.runHeartbeatSweep();
    }, this.heartbeatIntervalMs);
    this.heartbeatTimer.unref?.();
  }

  getAddress(): AddressInfo {
    const addr = this.server.address();
    if (!addr || typeof addr === "string") {
      throw new Error("RelayServer is not listening on a TCP port");
    }
    return addr;
  }

  getConnectedNodeIds(): string[] {
    return Array.from(this.nodes.keys());
  }

  async close(): Promise<void> {
    if (this.closed) {
      return;
    }
    this.closed = true;
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }

    for (const node of this.nodes.values()) {
      this.teardownNode(node, 1001, "Relay shutting down");
    }
    this.nodes.clear();
    this.pairingCodes.clear();

    await new Promise<void>((resolve) => {
      this.tunnelWss.close(() => resolve());
    });
    await new Promise<void>((resolve) => {
      this.clientWss.close(() => resolve());
    });
    await new Promise<void>((resolve) => {
      this.server.close(() => resolve());
      this.server.closeAllConnections?.();
    });
  }

  private resolveCorsOrigin(originHeader: string | undefined): string | null {
    if (!originHeader) {
      return null;
    }
    const normalized = originHeader.trim();
    if (
      ALLOWED_NATIVE_ORIGINS.has(normalized) ||
      this.extraAllowedOrigins.has(normalized) ||
      /^http:\/\/localhost:\d+$/i.test(normalized) ||
      /^http:\/\/127\.0\.0\.1:\d+$/i.test(normalized)
    ) {
      return normalized;
    }
    // Allow HTTPS web origins when using explicit token auth
    if (/^https:\/\/[a-z0-9.-]+(?::\d+)?$/i.test(normalized)) {
      return normalized;
    }
    return null;
  }

  private buildCorsHeaders(origin: string | null): Record<string, string> {
    if (!origin) {
      return {};
    }
    return {
      "Access-Control-Allow-Origin": origin,
      Vary: "Origin",
      "Access-Control-Allow-Credentials": "true",
      "Access-Control-Allow-Headers":
        "Content-Type, Authorization, X-GameStudio-Client, X-Relay-Token",
      "Access-Control-Allow-Methods":
        "GET, POST, PATCH, PUT, DELETE, HEAD, OPTIONS",
    };
  }

  private consumeRateLimit(
    map: Map<string, RateCounter>,
    key: string,
    limit: number,
  ): { allowed: boolean; retryAfterSec: number } {
    const now = Date.now();
    const existing = map.get(key);
    if (!existing || existing.resetAt <= now) {
      map.set(key, { count: 1, resetAt: now + this.rateLimitWindowMs });
      return { allowed: true, retryAfterSec: 0 };
    }
    if (existing.count >= limit) {
      return {
        allowed: false,
        retryAfterSec: Math.max(1, Math.ceil((existing.resetAt - now) / 1000)),
      };
    }
    existing.count += 1;
    return { allowed: true, retryAfterSec: 0 };
  }

  private isAuthLockedOut(clientIp: string): {
    locked: boolean;
    retryAfterSec: number;
  } {
    const now = Date.now();
    const existing = this.authFailMap.get(clientIp);
    if (!existing || existing.resetAt <= now) {
      return { locked: false, retryAfterSec: 0 };
    }
    if (existing.count >= this.authFailMaxAttempts) {
      return {
        locked: true,
        retryAfterSec: Math.max(1, Math.ceil((existing.resetAt - now) / 1000)),
      };
    }
    return { locked: false, retryAfterSec: 0 };
  }

  private recordAuthFailure(clientIp: string): void {
    this.consumeRateLimit(this.authFailMap, clientIp, this.authFailMaxAttempts + 1);
  }

  private async handleHttpRequest(
    req: IncomingMessage,
    res: ServerResponse,
  ): Promise<void> {
    const rawUrl = req.url ?? "/";
    const pathname = rawUrl.split("?")[0] ?? "/";
    const corsOrigin = this.resolveCorsOrigin(
      typeof req.headers.origin === "string" ? req.headers.origin : undefined,
    );
    const corsHeaders = this.buildCorsHeaders(corsOrigin);

    if (pathname === "/healthz") {
      sendJson(res, 200, {
        status: "ok",
        version: RELAY_SERVER_VERSION,
        uptimeSec: Math.floor((Date.now() - this.startedAt) / 1000),
        connectedNodes: this.nodes.size,
      });
      return;
    }

    if (req.method === "OPTIONS") {
      res.writeHead(204, corsHeaders);
      res.end();
      return;
    }

    if (this.requireTls && !isRequestTls(req)) {
      sendJson(
        res,
        426,
        {
          error: "TLS_REQUIRED",
          message: "Relay requires HTTPS / WSS transport",
        },
        corsHeaders,
      );
      return;
    }

    const clientIp = extractClientIp(req);
    const lockout = this.isAuthLockedOut(clientIp);
    if (lockout.locked) {
      sendJson(
        res,
        429,
        {
          error: "RATE_LIMITED",
          message: "Too many failed authentication attempts",
        },
        {
          ...corsHeaders,
          "Retry-After": String(lockout.retryAfterSec),
        },
      );
      return;
    }

    if (pathname === "/relay/pair/redeem" && req.method === "POST") {
      const rl = this.consumeRateLimit(
        this.pairingRateMap,
        clientIp,
        this.pairingRateLimitMaxRequests,
      );
      if (!rl.allowed) {
        sendJson(
          res,
          429,
          { error: "RATE_LIMITED", message: "Too many pairing attempts" },
          { ...corsHeaders, "Retry-After": String(rl.retryAfterSec) },
        );
        return;
      }
      await this.handlePairingRedeem(req, res, clientIp, corsHeaders);
      return;
    }

    const route = parseNodeRoute(rawUrl);
    if (!route) {
      sendJson(
        res,
        404,
        { error: "NOT_FOUND", message: "Relay route not found" },
        corsHeaders,
      );
      return;
    }

    const rl = this.consumeRateLimit(
      this.requestRateMap,
      clientIp,
      this.rateLimitMaxRequests,
    );
    if (!rl.allowed) {
      sendJson(
        res,
        429,
        { error: "RATE_LIMITED", message: "Rate limit exceeded" },
        { ...corsHeaders, "Retry-After": String(rl.retryAfterSec) },
      );
      return;
    }

    const node = this.nodes.get(route.nodeId);
    if (!node || node.ws.readyState !== WebSocket.OPEN) {
      sendJson(
        res,
        503,
        {
          error: "NODE_OFFLINE",
          message: `Desktop node '${route.nodeId}' is offline`,
        },
        corsHeaders,
      );
      return;
    }

    const headerToken =
      typeof req.headers[RELAY_TOKEN_HEADER] === "string"
        ? req.headers[RELAY_TOKEN_HEADER].trim()
        : "";
    const providedToken = headerToken || route.queryRelayToken;
    if (
      !providedToken ||
      !timingSafeEqualString(providedToken, node.clientAccessToken)
    ) {
      this.recordAuthFailure(clientIp);
      sendJson(
        res,
        401,
        {
          error: "RELAY_UNAUTHORIZED",
          message: "Valid relay access token is required",
        },
        corsHeaders,
      );
      return;
    }

    if (node.activeHttp.size >= this.maxConcurrentHttpPerNode) {
      sendJson(
        res,
        503,
        {
          error: "NODE_BUSY",
          message: "Desktop tunnel concurrent request limit reached",
        },
        corsHeaders,
      );
      return;
    }

    this.forwardHttpToNode(node, req, res, route.forwardedPath, clientIp, corsOrigin);
  }

  private async handlePairingRedeem(
    req: IncomingMessage,
    res: ServerResponse,
    clientIp: string,
    corsHeaders: Record<string, string>,
  ): Promise<void> {
    let rawBody = "";
    try {
      rawBody = await new Promise<string>((resolve, reject) => {
        const chunks: Buffer[] = [];
        let total = 0;
        req.on("data", (chunk: Buffer) => {
          total += chunk.length;
          if (total > 4096) {
            reject(new Error("BODY_TOO_LARGE"));
            req.destroy();
            return;
          }
          chunks.push(chunk);
        });
        req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
        req.on("error", reject);
      });
    } catch {
      sendJson(
        res,
        400,
        { error: "INVALID_BODY", message: "Invalid pairing request body" },
        corsHeaders,
      );
      return;
    }

    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(rawBody || "{}");
    } catch {
      sendJson(
        res,
        400,
        { error: "INVALID_JSON", message: "Request body must be valid JSON" },
        corsHeaders,
      );
      return;
    }

    const validated = RedeemRelayPairingCodeSchema.safeParse(parsedJson);
    if (!validated.success) {
      sendJson(
        res,
        400,
        {
          error: "VALIDATION_ERROR",
          message: validated.error.issues[0]?.message ?? "Invalid pairing code",
        },
        corsHeaders,
      );
      return;
    }

    const codeKey = normalizePairingCode(validated.data.code);
    const entry = this.pairingCodes.get(codeKey);
    const now = Date.now();
    if (!entry || entry.expiresAt <= now) {
      this.pairingCodes.delete(codeKey);
      this.recordAuthFailure(clientIp);
      sendJson(
        res,
        404,
        {
          error: "PAIRING_CODE_INVALID",
          message: "配对码无效或已过期，请在桌面端重新生成",
        },
        corsHeaders,
      );
      return;
    }

    // Consume immediately (single-use)
    this.pairingCodes.delete(codeKey);

    const node = this.nodes.get(entry.nodeId);
    if (!node || node.ws.readyState !== WebSocket.OPEN) {
      sendJson(
        res,
        503,
        {
          error: "NODE_OFFLINE",
          message: "目标桌面端当前离线，请确认桌面服务已连接中转",
        },
        corsHeaders,
      );
      return;
    }

    const publicBase = this.resolvePublicBaseUrl(req);
    sendJson(
      res,
      200,
      {
        nodeId: node.nodeId,
        nodeName: node.nodeName,
        relayToken: node.clientAccessToken,
        endpointUrl: `${publicBase}/r/${encodeURIComponent(node.nodeId)}`,
      },
      corsHeaders,
    );
  }

  private resolvePublicBaseUrl(req: IncomingMessage): string {
    if (this.config.publicBaseUrl?.trim()) {
      return this.config.publicBaseUrl.trim().replace(/\/+$/, "");
    }
    const proto = isRequestTls(req) ? "https" : "http";
    const host = req.headers.host ?? `${this.config.host}:${this.getAddress().port}`;
    return `${proto}://${host}`;
  }

  private forwardHttpToNode(
    node: RegisteredNode,
    req: IncomingMessage,
    res: ServerResponse,
    forwardedPath: string,
    clientIp: string,
    corsOrigin: string | null,
  ): void {
    const reqId = crypto.randomUUID();
    const timer = setTimeout(() => {
      const pending = node.activeHttp.get(reqId);
      if (!pending || pending.finished) {
        return;
      }
      pending.finished = true;
      node.activeHttp.delete(reqId);
      this.sendTunnelMessage(node.ws, { type: "http.request.abort", reqId });
      if (!pending.headersSent) {
        sendJson(
          res,
          504,
          {
            error: "RELAY_GATEWAY_TIMEOUT",
            message: "Desktop node did not respond in time",
          },
          this.buildCorsHeaders(corsOrigin),
        );
      } else {
        res.destroy();
      }
    }, this.requestTimeoutMs);
    timer.unref?.();

    const pending: PendingHttpTunnelRequest = {
      reqId,
      res,
      nodeId: node.nodeId,
      corsOrigin,
      headersSent: false,
      finished: false,
      responseBytes: 0,
      timer,
    };
    node.activeHttp.set(reqId, pending);

    const headers = sanitizeIncomingHeaders(req.headers);
    headers["x-forwarded-for"] = clientIp;
    headers["x-forwarded-proto"] = isRequestTls(req) ? "https" : "http";

    this.sendTunnelMessage(node.ws, {
      type: "http.request.start",
      reqId,
      method: req.method ?? "GET",
      path: forwardedPath,
      headers,
      clientIp,
    });

    let requestBytes = 0;
    let bodyTooLarge = false;

    req.on("data", (chunk: Buffer) => {
      if (pending.finished || bodyTooLarge) {
        return;
      }
      requestBytes += chunk.length;
      if (requestBytes > this.maxBodyBytes) {
        bodyTooLarge = true;
        pending.finished = true;
        clearTimeout(pending.timer);
        node.activeHttp.delete(reqId);
        this.sendTunnelMessage(node.ws, { type: "http.request.abort", reqId });
        sendJson(
          res,
          413,
          { error: "PAYLOAD_TOO_LARGE", message: "Request body exceeds relay limit" },
          this.buildCorsHeaders(corsOrigin),
        );
        req.destroy();
        return;
      }

      for (let offset = 0; offset < chunk.length; offset += HTTP_CHUNK_BYTES) {
        const slice = chunk.subarray(offset, offset + HTTP_CHUNK_BYTES);
        this.sendTunnelMessage(node.ws, {
          type: "http.request.chunk",
          reqId,
          dataBase64: slice.toString("base64"),
        });
      }
    });

    req.on("end", () => {
      if (!pending.finished && !bodyTooLarge) {
        this.sendTunnelMessage(node.ws, { type: "http.request.end", reqId });
      }
    });

    req.on("aborted", () => {
      if (!pending.finished) {
        pending.finished = true;
        clearTimeout(pending.timer);
        node.activeHttp.delete(reqId);
        this.sendTunnelMessage(node.ws, { type: "http.request.abort", reqId });
      }
    });

    res.on("close", () => {
      if (!pending.finished && !res.writableEnded) {
        pending.finished = true;
        clearTimeout(pending.timer);
        node.activeHttp.delete(reqId);
        this.sendTunnelMessage(node.ws, { type: "http.request.abort", reqId });
      }
    });
  }

  private handleUpgrade(
    req: IncomingMessage,
    socket: Duplex,
    head: Buffer,
  ): void {
    const rawUrl = req.url ?? "/";
    const pathname = rawUrl.split("?")[0] ?? "/";

    if (this.requireTls && !isRequestTls(req)) {
      rejectUpgrade(socket, 426, "TLS_REQUIRED");
      return;
    }

    const clientIp = extractClientIp(req);
    const lockout = this.isAuthLockedOut(clientIp);
    if (lockout.locked) {
      rejectUpgrade(
        socket,
        429,
        "RATE_LIMITED",
        `Retry-After: ${lockout.retryAfterSec}\r\n`,
      );
      return;
    }

    if (pathname === "/relay/tunnel") {
      this.tunnelWss.handleUpgrade(req, socket, head, (ws) => {
        this.onTunnelSocketConnected(ws, clientIp);
      });
      return;
    }

    const route = parseNodeRoute(rawUrl);
    if (!route) {
      rejectUpgrade(socket, 404, "NOT_FOUND");
      return;
    }

    const node = this.nodes.get(route.nodeId);
    if (!node || node.ws.readyState !== WebSocket.OPEN) {
      rejectUpgrade(socket, 503, "NODE_OFFLINE");
      return;
    }

    const headerToken =
      typeof req.headers[RELAY_TOKEN_HEADER] === "string"
        ? req.headers[RELAY_TOKEN_HEADER].trim()
        : "";
    const providedToken = headerToken || route.queryRelayToken;
    if (
      !providedToken ||
      !timingSafeEqualString(providedToken, node.clientAccessToken)
    ) {
      this.recordAuthFailure(clientIp);
      rejectUpgrade(socket, 401, "RELAY_UNAUTHORIZED");
      return;
    }

    if (node.activeWs.size >= this.maxConcurrentWsPerNode) {
      rejectUpgrade(socket, 503, "NODE_WS_LIMIT");
      return;
    }

    const forwardHeaders: Record<string, string> = {};
    for (const key of ["cookie", "origin", "user-agent"] as const) {
      const val = req.headers[key];
      if (typeof val === "string" && val.trim()) {
        forwardHeaders[key] = val;
      }
    }

    this.clientWss.handleUpgrade(req, socket, head, (clientWs) => {
      this.onClientWsConnected(node, clientWs, route.forwardedPath, forwardHeaders);
    });
  }

  private onTunnelSocketConnected(ws: WebSocket, clientIp: string): void {
    let registeredNode: RegisteredNode | null = null;

    const registerTimer = setTimeout(() => {
      if (!registeredNode) {
        this.sendTunnelMessage(ws, {
          type: "tunnel.error",
          code: "REGISTER_TIMEOUT",
          message: "Tunnel registration timed out",
        });
        ws.close(4000, "Register timeout");
      }
    }, 10_000);
    registerTimer.unref?.();

    ws.on("pong", () => {
      if (registeredNode) {
        registeredNode.lastPongAt = Date.now();
      }
    });

    ws.on("message", (rawData, isBinary) => {
      if (isBinary) {
        if (!registeredNode) {
          this.sendTunnelMessage(ws, {
            type: "tunnel.error",
            code: "NOT_REGISTERED",
            message: "First frame must be tunnel.register",
          });
          ws.close(4001, "Registration required");
          return;
        }
        const frame = decodeRelayBinaryFrame(rawDataToBuffer(rawData));
        if (!frame || frame.kind !== RELAY_BINARY_KIND_WS_FORWARD) {
          return;
        }
        const bridge = registeredNode.activeWs.get(frame.connId);
        if (!bridge || bridge.clientWs.readyState !== WebSocket.OPEN) {
          return;
        }
        if (isGsufNonKeyframePacket(frame.payload)) {
          if (
            bridge.awaitingKeyframe ||
            bridge.clientWs.bufferedAmount > this.maxVideoBufferedBytes
          ) {
            bridge.awaitingKeyframe = true;
            return;
          }
        } else if (isGsufKeyframePacket(frame.payload)) {
          bridge.awaitingKeyframe = false;
        }
        try {
          bridge.clientWs.send(frame.payload, { binary: true });
        } catch {
          // ignore send errors; close handler cleans up
        }
        return;
      }

      let rawJson: unknown;
      try {
        rawJson = JSON.parse(rawData.toString("utf8"));
      } catch {
        this.sendTunnelMessage(ws, {
          type: "tunnel.error",
          code: "INVALID_JSON",
          message: "Tunnel frame must be valid JSON",
        });
        return;
      }

      const parsed = RelayTunnelMessageSchema.safeParse(rawJson);
      if (!parsed.success) {
        this.sendTunnelMessage(ws, {
          type: "tunnel.error",
          code: "INVALID_FRAME",
          message: parsed.error.issues[0]?.message ?? "Invalid tunnel frame",
        });
        return;
      }

      const msg = parsed.data;
      if (!registeredNode) {
        if (msg.type !== "tunnel.register") {
          this.sendTunnelMessage(ws, {
            type: "tunnel.error",
            code: "NOT_REGISTERED",
            message: "First frame must be tunnel.register",
          });
          ws.close(4001, "Registration required");
          return;
        }
        clearTimeout(registerTimer);

        if (
          msg.protocolVersion !== RELAY_PROTOCOL_VERSION ||
          !timingSafeEqualString(msg.authSecret, this.config.sharedSecret)
        ) {
          this.recordAuthFailure(clientIp);
          this.sendTunnelMessage(ws, {
            type: "tunnel.error",
            code: "AUTH_FAILED",
            message: "Invalid relay shared secret",
          });
          ws.close(4001, "Invalid secret");
          return;
        }

        const existing = this.nodes.get(msg.nodeId);
        if (existing) {
          this.nodes.delete(msg.nodeId);
          this.teardownNode(existing, 4002, "Replaced by newer tunnel connection");
        }

        const now = Date.now();
        const binaryWsNegotiated = Boolean(msg.capabilities?.binaryWsFrames);
        registeredNode = {
          nodeId: msg.nodeId,
          nodeName: msg.nodeName || msg.nodeId,
          sessionId: crypto.randomUUID(),
          clientAccessToken: msg.clientAccessToken,
          ws,
          connectedAt: now,
          lastPongAt: now,
          binaryWsNegotiated,
          activeHttp: new Map(),
          activeWs: new Map(),
        };
        this.nodes.set(msg.nodeId, registeredNode);

        this.sendTunnelMessage(ws, {
          type: "tunnel.registered",
          nodeId: registeredNode.nodeId,
          sessionId: registeredNode.sessionId,
          heartbeatIntervalMs: this.heartbeatIntervalMs,
          serverTime: now,
          negotiatedCapabilities: {
            binaryWsFrames: binaryWsNegotiated,
          },
        });
        return;
      }

      this.handleNodeTunnelMessage(registeredNode, msg);
    });

    const cleanup = () => {
      clearTimeout(registerTimer);
      if (registeredNode) {
        const current = this.nodes.get(registeredNode.nodeId);
        if (current === registeredNode) {
          this.nodes.delete(registeredNode.nodeId);
        }
        this.teardownNode(registeredNode);
        registeredNode = null;
      }
    };

    ws.on("close", cleanup);
    ws.on("error", cleanup);
  }

  private handleNodeTunnelMessage(
    node: RegisteredNode,
    msg: RelayTunnelMessage,
  ): void {
    switch (msg.type) {
      case "tunnel.ping":
        node.lastPongAt = Date.now();
        this.sendTunnelMessage(node.ws, { type: "tunnel.pong", ts: msg.ts });
        break;
      case "tunnel.pong":
        node.lastPongAt = Date.now();
        break;
      case "pairing.register": {
        const codeKey = normalizePairingCode(msg.code);
        const now = Date.now();
        const cappedExpiry = Math.min(msg.expiresAt, now + MAX_PAIRING_TTL_MS);
        if (cappedExpiry > now) {
          this.pairingCodes.set(codeKey, {
            code: codeKey,
            nodeId: node.nodeId,
            expiresAt: cappedExpiry,
          });
        }
        break;
      }
      case "http.response.start": {
        const pending = node.activeHttp.get(msg.reqId);
        if (!pending || pending.finished || pending.headersSent) {
          return;
        }
        pending.headersSent = true;
        const headers: Record<string, string | string[]> = {};
        for (const [k, v] of Object.entries(msg.headers)) {
          const lower = k.toLowerCase();
          if (HOP_BY_HOP_HEADERS.has(lower)) {
            continue;
          }
          headers[lower] = v;
        }
        if (pending.corsOrigin) {
          if (!headers["access-control-allow-origin"]) {
            headers["access-control-allow-origin"] = pending.corsOrigin;
            headers["access-control-allow-credentials"] = "true";
            headers["vary"] = "Origin";
          }
          const existingAllowHeaders = headers["access-control-allow-headers"];
          if (
            typeof existingAllowHeaders === "string" &&
            !existingAllowHeaders.toLowerCase().includes("x-relay-token")
          ) {
            headers["access-control-allow-headers"] =
              `${existingAllowHeaders}, X-Relay-Token`;
          }
        }
        pending.res.writeHead(msg.statusCode, headers);
        break;
      }
      case "http.response.chunk": {
        const pending = node.activeHttp.get(msg.reqId);
        if (!pending || pending.finished || !pending.headersSent) {
          return;
        }
        const buf = Buffer.from(msg.dataBase64, "base64");
        pending.responseBytes += buf.length;
        if (pending.responseBytes > this.maxBodyBytes) {
          pending.finished = true;
          clearTimeout(pending.timer);
          node.activeHttp.delete(msg.reqId);
          pending.res.destroy();
          this.sendTunnelMessage(node.ws, {
            type: "http.request.abort",
            reqId: msg.reqId,
          });
          return;
        }
        if (!pending.res.destroyed && !pending.res.writableEnded) {
          pending.res.write(buf);
        }
        break;
      }
      case "http.response.end": {
        const pending = node.activeHttp.get(msg.reqId);
        if (!pending || pending.finished) {
          return;
        }
        pending.finished = true;
        clearTimeout(pending.timer);
        node.activeHttp.delete(msg.reqId);
        if (!pending.res.writableEnded && !pending.res.destroyed) {
          pending.res.end();
        }
        break;
      }
      case "http.response.error": {
        const pending = node.activeHttp.get(msg.reqId);
        if (!pending || pending.finished) {
          return;
        }
        pending.finished = true;
        clearTimeout(pending.timer);
        node.activeHttp.delete(msg.reqId);
        if (!pending.headersSent) {
          sendJson(
            pending.res,
            msg.statusCode,
            { error: msg.code, message: msg.message },
            this.buildCorsHeaders(pending.corsOrigin),
          );
        } else {
          pending.res.destroy();
        }
        break;
      }
      case "ws.opened": {
        const bridge = node.activeWs.get(msg.connId);
        if (!bridge) {
          return;
        }
        bridge.opened = true;
        for (const queued of bridge.queuedMessages.splice(0)) {
          if (queued.isBinary) {
            this.forwardClientBinaryToNode(node, bridge.connId, queued.data);
          } else {
            this.sendTunnelMessage(node.ws, {
              type: "ws.message",
              connId: bridge.connId,
              isBinary: false,
              data: queued.data,
            });
          }
        }
        break;
      }
      case "ws.message": {
        const bridge = node.activeWs.get(msg.connId);
        if (!bridge || bridge.clientWs.readyState !== WebSocket.OPEN) {
          return;
        }
        if (msg.isBinary) {
          bridge.clientWs.send(Buffer.from(msg.data, "base64"));
        } else {
          bridge.clientWs.send(msg.data);
        }
        break;
      }
      case "ws.close": {
        const bridge = node.activeWs.get(msg.connId);
        if (!bridge) {
          return;
        }
        node.activeWs.delete(msg.connId);
        if (
          bridge.clientWs.readyState === WebSocket.OPEN ||
          bridge.clientWs.readyState === WebSocket.CONNECTING
        ) {
          const safeCode =
            msg.code && msg.code >= 1000 && msg.code <= 4999 && msg.code !== 1005 && msg.code !== 1006
              ? msg.code
              : 1000;
          bridge.clientWs.close(safeCode, msg.reason ?? "");
        }
        break;
      }
      default:
        break;
    }
  }

  private onClientWsConnected(
    node: RegisteredNode,
    clientWs: WebSocket,
    forwardedPath: string,
    headers: Record<string, string>,
  ): void {
    const connId = crypto.randomUUID();
    const bridge: PendingClientWsBridge = {
      connId,
      nodeId: node.nodeId,
      clientWs,
      opened: false,
      awaitingKeyframe: false,
      queuedMessages: [],
    };
    node.activeWs.set(connId, bridge);

    this.sendTunnelMessage(node.ws, {
      type: "ws.open",
      connId,
      path: forwardedPath,
      headers,
    });

    clientWs.on("message", (raw, isBinary) => {
      if (isBinary) {
        const buf = rawDataToBuffer(raw);
        if (!bridge.opened) {
          if (bridge.queuedMessages.length < MAX_PENDING_CLIENT_WS_MESSAGES) {
            bridge.queuedMessages.push({
              isBinary: true,
              data: Buffer.from(buf),
            });
          }
          return;
        }
        this.forwardClientBinaryToNode(node, connId, buf);
        return;
      }

      const text = raw.toString("utf8");
      if (!bridge.opened) {
        if (bridge.queuedMessages.length < MAX_PENDING_CLIENT_WS_MESSAGES) {
          bridge.queuedMessages.push({ isBinary: false, data: text });
        }
        return;
      }
      this.sendTunnelMessage(node.ws, {
        type: "ws.message",
        connId,
        isBinary: false,
        data: text,
      });
    });

    const closeBridge = (code?: number, reason?: string) => {
      if (!node.activeWs.has(connId)) {
        return;
      }
      node.activeWs.delete(connId);
      this.sendTunnelMessage(node.ws, {
        type: "ws.close",
        connId,
        ...(code && code >= 1000 && code <= 4999 && code !== 1005 && code !== 1006
          ? { code }
          : {}),
        ...(reason ? { reason: reason.slice(0, 120) } : {}),
      });
    };

    clientWs.on("close", (code, reasonBuf) => {
      closeBridge(code, reasonBuf.toString("utf8"));
    });
    clientWs.on("error", () => {
      closeBridge(1011, "Client socket error");
    });
  }

  private teardownNode(
    node: RegisteredNode,
    closeCode?: number,
    closeReason?: string,
  ): void {
    for (const pending of node.activeHttp.values()) {
      if (!pending.finished) {
        pending.finished = true;
        clearTimeout(pending.timer);
        if (!pending.headersSent) {
          sendJson(
            pending.res,
            502,
            {
              error: "TUNNEL_DISCONNECTED",
              message: "Desktop tunnel disconnected during request",
            },
            this.buildCorsHeaders(pending.corsOrigin),
          );
        } else {
          pending.res.destroy();
        }
      }
    }
    node.activeHttp.clear();

    for (const bridge of node.activeWs.values()) {
      if (
        bridge.clientWs.readyState === WebSocket.OPEN ||
        bridge.clientWs.readyState === WebSocket.CONNECTING
      ) {
        bridge.clientWs.close(1001, "Desktop node disconnected");
      }
    }
    node.activeWs.clear();

    for (const [code, entry] of this.pairingCodes) {
      if (entry.nodeId === node.nodeId) {
        this.pairingCodes.delete(code);
      }
    }

    if (
      closeCode !== undefined &&
      (node.ws.readyState === WebSocket.OPEN ||
        node.ws.readyState === WebSocket.CONNECTING)
    ) {
      try {
        node.ws.close(closeCode, closeReason ?? "");
      } catch {
        node.ws.terminate();
      }
    }
  }

  private runHeartbeatSweep(): void {
    const now = Date.now();
    for (const [code, entry] of this.pairingCodes) {
      if (entry.expiresAt <= now) {
        this.pairingCodes.delete(code);
      }
    }

    for (const map of [
      this.requestRateMap,
      this.authFailMap,
      this.pairingRateMap,
    ]) {
      for (const [key, entry] of map) {
        if (entry.resetAt <= now) {
          map.delete(key);
        }
      }
    }

    for (const node of this.nodes.values()) {
      if (now - node.lastPongAt > this.heartbeatTimeoutMs) {
        this.nodes.delete(node.nodeId);
        this.teardownNode(node, 4008, "Heartbeat timeout");
        continue;
      }
      if (node.ws.readyState === WebSocket.OPEN) {
        this.sendTunnelMessage(node.ws, { type: "tunnel.ping", ts: now });
        try {
          node.ws.ping();
        } catch {
          // ignore ping failure; close event handles teardown
        }
      }
    }
  }

  private forwardClientBinaryToNode(
    node: RegisteredNode,
    connId: string,
    buf: Buffer,
  ): void {
    if (node.binaryWsNegotiated) {
      if (node.ws.readyState !== WebSocket.OPEN) {
        return;
      }
      if (
        node.ws.bufferedAmount > this.maxVideoBufferedBytes &&
        isGsufNonKeyframePacket(buf)
      ) {
        return;
      }
      this.sendTunnelBinary(node.ws, encodeRelayBinaryFrame(connId, buf));
      return;
    }
    this.sendTunnelMessage(node.ws, {
      type: "ws.message",
      connId,
      isBinary: true,
      data: buf.toString("base64"),
    });
  }

  private sendTunnelMessage(ws: WebSocket, msg: RelayTunnelMessage): void {
    if (ws.readyState !== WebSocket.OPEN) {
      return;
    }
    try {
      ws.send(JSON.stringify(msg));
    } catch {
      // ignore send errors; close handler cleans up
    }
  }

  private sendTunnelBinary(ws: WebSocket, frame: Uint8Array): void {
    if (ws.readyState !== WebSocket.OPEN) {
      return;
    }
    try {
      ws.send(frame, { binary: true });
    } catch {
      // ignore send errors; close handler cleans up
    }
  }
}

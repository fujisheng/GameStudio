import http from "node:http";
import path from "node:path";
import { WebSocket, type RawData } from "ws";
import {
  RELAY_BINARY_KIND_WS_FORWARD,
  RELAY_PROTOCOL_VERSION,
  UNITY_LIVE_FRAME_HEADER_BYTES,
  UNITY_LIVE_FRAME_MAGIC,
  RelayTunnelMessageSchema,
  buildRelayTunnelWsUrl,
  decodeRelayBinaryFrame,
  encodeRelayBinaryFrame,
  isGsufNonKeyframePacket,
  type RelayConnectionState,
  type RelayRuntimeStatus,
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
const BLOCKED_RELAY_LOCAL_AUTH_PATH = "/api/auth/local-desktop-bootstrap";

/**
 * Returns true if the incoming relayed path targets the local-only desktop
 * auto-auth bootstrap endpoint (after stripping query/hash, decoding percent
 * encodings, normalizing slashes, and resolving dot segments).
 */
export function isBlockedRelayLocalPath(rawPath: string): boolean {
  const pathOnly = (rawPath ?? "").split(/[?#]/, 1)[0] ?? "";
  let decoded = pathOnly;
  for (let i = 0; i < 3; i += 1) {
    try {
      const next = decodeURIComponent(decoded);
      if (next === decoded) {
        break;
      }
      decoded = next;
    } catch {
      if (decoded.toLowerCase().includes("local-desktop-bootstrap")) {
        return true;
      }
      break;
    }
  }
  const slashNormalized = decoded.replace(/\\/g, "/");
  const prefixed = slashNormalized.startsWith("/")
    ? slashNormalized
    : `/${slashNormalized}`;
  const posixNormalized = path.posix
    .normalize(prefixed)
    .replace(/\/+$/, "")
    .toLowerCase();
  return (
    posixNormalized === BLOCKED_RELAY_LOCAL_AUTH_PATH ||
    posixNormalized.startsWith(`${BLOCKED_RELAY_LOCAL_AUTH_PATH}/`)
  );
}
const DEFAULT_RECONNECT_BACKOFF_MS = [500, 1000, 2000, 5000, 15000];
const DEFAULT_HEARTBEAT_INTERVAL_MS = 20_000;
const DEFAULT_HEARTBEAT_TIMEOUT_MS = 45_000;

function rawDataToBuffer(raw: RawData): Buffer {
  if (Buffer.isBuffer(raw)) {
    return raw;
  }
  if (Array.isArray(raw)) {
    return Buffer.concat(raw);
  }
  return Buffer.from(raw);
}

export interface RelayTunnelConnectParams {
  relayUrl: string;
  nodeId: string;
  nodeName: string;
  authSecret: string;
  clientAccessToken: string;
}

export interface RelayTunnelClientOptions {
  resolveLocalPort: () => number;
  reconnectBackoffMs?: number[];
  heartbeatIntervalMs?: number;
  heartbeatTimeoutMs?: number;
  maxVideoBufferedBytes?: number;
}

interface ActiveLocalHttpRequest {
  reqId: string;
  localReq: http.ClientRequest;
  aborted: boolean;
}

/**
 * 桌面端出站中转隧道客户端（Desktop ↔ Self-Hosted Relay）：
 * - 主动向自建中转服务器建立出站 WSS/WS 持久隧道（无需公网 IP 或第三方穿透）
 * - 支持心跳保活、RTT 测算、指数退避自动重连
 * - 将中转下发的 HTTP / WebSocket 请求透明转发至本机 Fastify 控制面（127.0.0.1:<port>）
 */
export class RelayTunnelClient {
  private ws: WebSocket | null = null;
  private params: RelayTunnelConnectParams | null = null;
  private state: RelayConnectionState = "disabled";
  private connectedAt: number | null = null;
  private lastError: string | null = null;
  private reconnectAttempts = 0;
  private latencyMs: number | null = null;
  private stopped = true;
  private binaryWsNegotiated = false;

  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private lastHeartbeatAckAt = 0;

  private readonly activeHttp = new Map<string, ActiveLocalHttpRequest>();
  private readonly activeWs = new Map<string, WebSocket>();
  private readonly wsAwaitingKeyframe = new Set<string>();
  private readonly localHttpAgent = new http.Agent({
    keepAlive: true,
    maxSockets: 64,
  });
  private readonly backoffMs: number[];
  private readonly heartbeatIntervalMs: number;
  private readonly heartbeatTimeoutMs: number;
  private readonly maxVideoBufferedBytes: number;

  constructor(private readonly options: RelayTunnelClientOptions) {
    this.backoffMs = options.reconnectBackoffMs ?? DEFAULT_RECONNECT_BACKOFF_MS;
    this.heartbeatIntervalMs =
      options.heartbeatIntervalMs ?? DEFAULT_HEARTBEAT_INTERVAL_MS;
    this.heartbeatTimeoutMs =
      options.heartbeatTimeoutMs ?? DEFAULT_HEARTBEAT_TIMEOUT_MS;
    this.maxVideoBufferedBytes =
      options.maxVideoBufferedBytes ?? DEFAULT_MAX_VIDEO_BUFFERED_BYTES;
  }

  getStatus(): RelayRuntimeStatus {
    return {
      state: this.state,
      connectedAt: this.connectedAt,
      lastError: this.lastError,
      reconnectAttempts: this.reconnectAttempts,
      latencyMs: this.latencyMs,
      activeHttpRequests: this.activeHttp.size,
      activeWsConnections: this.activeWs.size,
    };
  }

  start(params: RelayTunnelConnectParams): void {
    this.stopInternal(false);
    this.params = { ...params };
    this.stopped = false;
    this.reconnectAttempts = 0;
    this.lastError = null;
    this.connectNow();
  }

  reconnectNow(): void {
    if (!this.params) {
      return;
    }
    const current = this.params;
    this.start(current);
  }

  stop(): void {
    this.stopInternal(true);
  }

  registerPairingCode(code: string, expiresAt: number): boolean {
    if (
      this.state !== "connected" ||
      !this.ws ||
      this.ws.readyState !== WebSocket.OPEN
    ) {
      return false;
    }
    return this.sendMessage({
      type: "pairing.register",
      code,
      expiresAt,
    });
  }

  private stopInternal(markDisabled: boolean): void {
    this.stopped = true;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    this.teardownActiveStreams();
    this.localHttpAgent.destroy();
    if (this.ws) {
      const sock = this.ws;
      this.ws = null;
      try {
        sock.close(1000, "Client stopped");
      } catch {
        sock.terminate();
      }
    }
    this.connectedAt = null;
    this.latencyMs = null;
    this.binaryWsNegotiated = false;
    if (markDisabled) {
      this.params = null;
      this.state = "disabled";
      this.lastError = null;
      this.reconnectAttempts = 0;
    } else {
      this.state = "disconnected";
    }
  }

  private connectNow(): void {
    if (this.stopped || !this.params) {
      return;
    }
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }

    const params = this.params;
    let tunnelWsUrl: string;
    try {
      tunnelWsUrl = buildRelayTunnelWsUrl(params.relayUrl);
    } catch (err) {
      this.state = "error";
      this.lastError =
        err instanceof Error ? err.message : "无效的中转服务器地址";
      return;
    }

    this.state = this.reconnectAttempts > 0 ? "reconnecting" : "connecting";

    let socket: WebSocket;
    try {
      socket = new WebSocket(tunnelWsUrl);
    } catch (err) {
      this.lastError =
        err instanceof Error ? err.message : "无法发起中转 WebSocket 连接";
      this.scheduleReconnect();
      return;
    }

    this.ws = socket;
    this.binaryWsNegotiated = false;

    socket.on("open", () => {
      if (this.ws !== socket || this.stopped) {
        socket.close();
        return;
      }
      this.sendMessage({
        type: "tunnel.register",
        protocolVersion: RELAY_PROTOCOL_VERSION,
        nodeId: params.nodeId,
        nodeName: params.nodeName,
        authSecret: params.authSecret,
        clientAccessToken: params.clientAccessToken,
        serverVersion: "0.1.0",
        capabilities: {
          binaryWsFrames: true,
        },
      });
    });

    socket.on("pong", () => {
      this.lastHeartbeatAckAt = Date.now();
    });

    socket.on("message", (rawData, isBinary) => {
      if (this.ws !== socket) {
        return;
      }
      if (isBinary) {
        const frame = decodeRelayBinaryFrame(rawDataToBuffer(rawData));
        if (!frame || frame.kind !== RELAY_BINARY_KIND_WS_FORWARD) {
          return;
        }
        const localWs = this.activeWs.get(frame.connId);
        if (localWs && localWs.readyState === WebSocket.OPEN) {
          if (
            localWs.bufferedAmount > this.maxVideoBufferedBytes &&
            isGsufNonKeyframePacket(frame.payload)
          ) {
            return;
          }
          try {
            localWs.send(frame.payload, { binary: true });
          } catch {
            // ignore send errors; close handler cleans up
          }
        }
        return;
      }
      let parsedJson: unknown;
      try {
        parsedJson = JSON.parse(rawData.toString("utf8"));
      } catch {
        return;
      }
      const parsed = RelayTunnelMessageSchema.safeParse(parsedJson);
      if (!parsed.success) {
        return;
      }
      this.handleRelayMessage(parsed.data);
    });

    socket.on("error", (err) => {
      if (this.ws !== socket) {
        return;
      }
      this.lastError = err.message || "中转隧道网络异常";
    });

    socket.on("close", (code, reasonBuf) => {
      if (this.ws !== socket) {
        return;
      }
      this.ws = null;
      this.connectedAt = null;
      this.binaryWsNegotiated = false;
      this.stopHeartbeat();
      this.teardownActiveStreams();
    this.localHttpAgent.destroy();

      if (this.stopped) {
        return;
      }

      const reasonText = reasonBuf.toString("utf8");
      if (code === 4001) {
        // Auth failure: stop retrying until user fixes secret in settings
        this.state = "error";
        this.lastError =
          this.lastError ||
          reasonText ||
          "中转服务器鉴权失败，请检查中转密钥配置";
        return;
      }
      if (code === 4002) {
        this.lastError = "当前节点 ID 已被新连接接管";
      } else if (!this.lastError && reasonText) {
        this.lastError = reasonText;
      }
      this.scheduleReconnect();
    });
  }

  private startHeartbeat(intervalMs: number): void {
    this.stopHeartbeat();
    const effectiveInterval = Math.min(intervalMs, this.heartbeatIntervalMs);
    this.lastHeartbeatAckAt = Date.now();
    this.heartbeatTimer = setInterval(() => {
      if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
        return;
      }
      const now = Date.now();
      if (now - this.lastHeartbeatAckAt > this.heartbeatTimeoutMs) {
        this.lastError = "中转隧道心跳超时，正在重连";
        try {
          this.ws.terminate();
        } catch {
          // ignore
        }
        return;
      }
      this.sendMessage({ type: "tunnel.ping", ts: now });
      try {
        this.ws.ping();
      } catch {
        // ignore
      }
    }, effectiveInterval);
    this.heartbeatTimer.unref?.();
  }

  private stopHeartbeat(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  private scheduleReconnect(): void {
    if (this.stopped || this.reconnectTimer) {
      return;
    }
    this.state = "reconnecting";
    const idx = Math.min(this.reconnectAttempts, this.backoffMs.length - 1);
    const delay = this.backoffMs[idx] ?? 15_000;
    this.reconnectAttempts += 1;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.stopped) {
        this.connectNow();
      }
    }, delay);
    this.reconnectTimer.unref?.();
  }

  private handleRelayMessage(msg: RelayTunnelMessage): void {
    switch (msg.type) {
      case "tunnel.registered":
        this.state = "connected";
        this.connectedAt = Date.now();
        this.lastError = null;
        this.reconnectAttempts = 0;
        this.binaryWsNegotiated = Boolean(
          msg.negotiatedCapabilities?.binaryWsFrames,
        );
        this.lastHeartbeatAckAt = Date.now();
        this.startHeartbeat(msg.heartbeatIntervalMs);
        break;
      case "tunnel.error":
        this.lastError = `${msg.code}: ${msg.message}`;
        break;
      case "tunnel.ping":
        this.lastHeartbeatAckAt = Date.now();
        this.sendMessage({ type: "tunnel.pong", ts: msg.ts });
        break;
      case "tunnel.pong":
        this.lastHeartbeatAckAt = Date.now();
        this.latencyMs = Math.max(0, Date.now() - msg.ts);
        break;
      case "http.request.start":
        this.handleHttpStart(msg);
        break;
      case "http.request.chunk": {
        const active = this.activeHttp.get(msg.reqId);
        if (active && !active.aborted) {
          active.localReq.write(Buffer.from(msg.dataBase64, "base64"));
        }
        break;
      }
      case "http.request.end": {
        const active = this.activeHttp.get(msg.reqId);
        if (active && !active.aborted) {
          active.localReq.end();
        }
        break;
      }
      case "http.request.abort": {
        const active = this.activeHttp.get(msg.reqId);
        if (active) {
          active.aborted = true;
          this.activeHttp.delete(msg.reqId);
          active.localReq.destroy();
        }
        break;
      }
      case "ws.open":
        this.handleWsOpen(msg);
        break;
      case "ws.message": {
        const localWs = this.activeWs.get(msg.connId);
        if (localWs && localWs.readyState === WebSocket.OPEN) {
          if (msg.isBinary) {
            localWs.send(Buffer.from(msg.data, "base64"));
          } else {
            localWs.send(msg.data);
          }
        }
        break;
      }
      case "ws.close": {
        const localWs = this.activeWs.get(msg.connId);
        this.wsAwaitingKeyframe.delete(msg.connId);
        if (localWs) {
          this.activeWs.delete(msg.connId);
          if (
            localWs.readyState === WebSocket.OPEN ||
            localWs.readyState === WebSocket.CONNECTING
          ) {
            const safeCode =
              msg.code &&
              msg.code >= 1000 &&
              msg.code <= 4999 &&
              msg.code !== 1005 &&
              msg.code !== 1006
                ? msg.code
                : 1000;
            localWs.close(safeCode, msg.reason ?? "");
          }
        }
        break;
      }
      default:
        break;
    }
  }

  private handleHttpStart(
    msg: Extract<RelayTunnelMessage, { type: "http.request.start" }>,
  ): void {
    if (isBlockedRelayLocalPath(msg.path)) {
      const body = JSON.stringify({
        error: "Local desktop auto-auth is forbidden over relay",
        code: "LOCAL_AUTO_AUTH_FORBIDDEN",
      });
      this.sendMessage({
        type: "http.response.start",
        reqId: msg.reqId,
        statusCode: 403,
        headers: {
          "content-type": "application/json; charset=utf-8",
        },
      });
      this.sendMessage({
        type: "http.response.chunk",
        reqId: msg.reqId,
        dataBase64: Buffer.from(body, "utf8").toString("base64"),
      });
      this.sendMessage({
        type: "http.response.end",
        reqId: msg.reqId,
      });
      return;
    }

    const localPort = this.options.resolveLocalPort();
    if (!localPort || localPort <= 0) {
      this.sendMessage({
        type: "http.response.error",
        reqId: msg.reqId,
        statusCode: 503,
        code: "LOCAL_SERVER_NOT_READY",
        message: "Local GameStudio server is not listening yet",
      });
      return;
    }

    const headers: http.OutgoingHttpHeaders = {};
    for (const [k, v] of Object.entries(msg.headers)) {
      const lower = k.toLowerCase();
      if (
        lower === "x-gamestudio-local-bootstrap-secret" ||
        lower === "x-gamestudio-via-relay"
      ) {
        continue;
      }
      headers[k] = v;
    }
    headers["x-gamestudio-via-relay"] = "1";
    headers["host"] = `127.0.0.1:${localPort}`;

    let responseStarted = false;
    const localReq = http.request(
      {
        hostname: "127.0.0.1",
        port: localPort,
        agent: this.localHttpAgent,
        method: msg.method,
        path: msg.path,
        headers,
      },
      (localRes) => {
        const active = this.activeHttp.get(msg.reqId);
        if (!active || active.aborted) {
          localRes.destroy();
          return;
        }
        responseStarted = true;
        const cleanHeaders: Record<string, string | string[]> = {};
        for (const [k, v] of Object.entries(localRes.headers)) {
          if (v !== undefined) {
            cleanHeaders[k] = v;
          }
        }
        this.sendMessage({
          type: "http.response.start",
          reqId: msg.reqId,
          statusCode: localRes.statusCode ?? 200,
          headers: cleanHeaders,
        });

        localRes.on("data", (chunk: Buffer) => {
          const cur = this.activeHttp.get(msg.reqId);
          if (!cur || cur.aborted) {
            localRes.destroy();
            return;
          }
          for (let offset = 0; offset < chunk.length; offset += HTTP_CHUNK_BYTES) {
            const slice = chunk.subarray(offset, offset + HTTP_CHUNK_BYTES);
            this.sendMessage({
              type: "http.response.chunk",
              reqId: msg.reqId,
              dataBase64: slice.toString("base64"),
            });
          }
        });

        localRes.on("end", () => {
          const cur = this.activeHttp.get(msg.reqId);
          this.activeHttp.delete(msg.reqId);
          if (cur && !cur.aborted) {
            this.sendMessage({ type: "http.response.end", reqId: msg.reqId });
          }
        });

        localRes.on("error", (err) => {
          const cur = this.activeHttp.get(msg.reqId);
          this.activeHttp.delete(msg.reqId);
          if (cur && !cur.aborted) {
            this.sendMessage({
              type: "http.response.error",
              reqId: msg.reqId,
              statusCode: 502,
              code: "LOCAL_STREAM_ERROR",
              message: err.message,
            });
          }
        });
      },
    );

    this.activeHttp.set(msg.reqId, {
      reqId: msg.reqId,
      localReq,
      aborted: false,
    });

    localReq.on("error", (err) => {
      const cur = this.activeHttp.get(msg.reqId);
      this.activeHttp.delete(msg.reqId);
      if (cur && !cur.aborted && !responseStarted) {
        this.sendMessage({
          type: "http.response.error",
          reqId: msg.reqId,
          statusCode: 502,
          code: "LOCAL_PROXY_ERROR",
          message: err.message,
        });
      }
    });
  }

  private handleWsOpen(
    msg: Extract<RelayTunnelMessage, { type: "ws.open" }>,
  ): void {
    const localPort = this.options.resolveLocalPort();
    if (!localPort || localPort <= 0) {
      this.sendMessage({
        type: "ws.close",
        connId: msg.connId,
        code: 1011,
        reason: "Local server not ready",
      });
      return;
    }

    const localUrl = `ws://127.0.0.1:${localPort}${msg.path}`;
    const localWs = new WebSocket(localUrl, {
      headers: msg.headers,
    });
    this.activeWs.set(msg.connId, localWs);

    localWs.on("open", () => {
      if (this.activeWs.get(msg.connId) !== localWs) {
        localWs.close();
        return;
      }
      this.sendMessage({
        type: "ws.opened",
        connId: msg.connId,
      });
    });

    localWs.on("message", (raw, isBinary) => {
      if (this.activeWs.get(msg.connId) !== localWs) {
        return;
      }
      if (isBinary && this.binaryWsNegotiated) {
        if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
          return;
        }
        const buf = rawDataToBuffer(raw);
        if (isGsufNonKeyframePacket(buf)) {
          if (
            this.wsAwaitingKeyframe.has(msg.connId) ||
            this.ws.bufferedAmount > this.maxVideoBufferedBytes
          ) {
            this.wsAwaitingKeyframe.add(msg.connId);
            return;
          }
        } else if (isGsufKeyframePacket(buf)) {
          this.wsAwaitingKeyframe.delete(msg.connId);
        }
        this.sendBinaryFrame(encodeRelayBinaryFrame(msg.connId, buf));
        return;
      }
      const data = isBinary
        ? rawDataToBuffer(raw).toString("base64")
        : raw.toString("utf8");
      this.sendMessage({
        type: "ws.message",
        connId: msg.connId,
        isBinary,
        data,
      });
    });

    localWs.on("close", (code, reasonBuf) => {
      if (this.activeWs.get(msg.connId) !== localWs) {
        return;
      }
      this.activeWs.delete(msg.connId);
      this.wsAwaitingKeyframe.delete(msg.connId);
      const safeCode =
        code >= 1000 && code <= 4999 && code !== 1005 && code !== 1006
          ? code
          : 1000;
      this.sendMessage({
        type: "ws.close",
        connId: msg.connId,
        code: safeCode,
        reason: reasonBuf.toString("utf8").slice(0, 120),
      });
    });

    localWs.on("error", () => {
      if (this.activeWs.get(msg.connId) !== localWs) {
        return;
      }
      this.activeWs.delete(msg.connId);
      this.wsAwaitingKeyframe.delete(msg.connId);
      this.sendMessage({
        type: "ws.close",
        connId: msg.connId,
        code: 1011,
        reason: "Local WS upstream rejected or failed",
      });
    });
  }

  private teardownActiveStreams(): void {
    for (const active of this.activeHttp.values()) {
      active.aborted = true;
      try {
        active.localReq.destroy();
      } catch {
        // ignore
      }
    }
    this.activeHttp.clear();

    for (const localWs of this.activeWs.values()) {
      try {
        localWs.close(1001, "Relay tunnel disconnected");
      } catch {
        localWs.terminate();
      }
    }
    this.activeWs.clear();
    this.wsAwaitingKeyframe.clear();
  }

  private sendMessage(msg: RelayTunnelMessage): boolean {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return false;
    }
    try {
      this.ws.send(JSON.stringify(msg));
      return true;
    } catch {
      return false;
    }
  }

  private sendBinaryFrame(frame: Uint8Array): boolean {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return false;
    }
    try {
      this.ws.send(frame, { binary: true });
      return true;
    } catch {
      return false;
    }
  }
}

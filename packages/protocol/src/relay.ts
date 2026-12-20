import { z } from "zod";
import {
  UNITY_LIVE_FRAME_FLAG_KEYFRAME,
  UNITY_LIVE_FRAME_HEADER_BYTES,
  UNITY_LIVE_FRAME_MAGIC,
} from "./unity-live-preview.js";

export const RELAY_PROTOCOL_VERSION = 1 as const;
export const RELAY_BINARY_FRAME_MAGIC = 0x47535242; // "GSRB"
export const RELAY_BINARY_FRAME_VERSION = 1;
export const RELAY_BINARY_FRAME_HEADER_MIN_BYTES = 8;
export const RELAY_BINARY_KIND_WS_FORWARD = 1;

const relayTextEncoder = new TextEncoder();
const relayTextDecoder = new TextDecoder();

export interface DecodedRelayBinaryFrame {
  version: number;
  kind: number;
  connId: string;
  payload: Uint8Array;
}

/**
 * 编码 Relay Binary Tunnel v2 (`GSRB`) 帧：
 * - `[0..3]` Magic: `0x47535242` (`"GSRB"`)
 * - `[4]`    Version: `1`
 * - `[5]`    Kind (`1 = ws_binary_forward`)
 * - `[6..7]` connIdLen (uint16 BE)
 * - `[8..8+connIdLen)` UTF-8 connId
 * - `[8+connIdLen..)` 原始二进制负载
 */
export function encodeRelayBinaryFrame(
  connId: string,
  payload: Uint8Array,
  kind: number = RELAY_BINARY_KIND_WS_FORWARD,
): Uint8Array {
  const connIdBytes = relayTextEncoder.encode(connId);
  if (connIdBytes.byteLength === 0 || connIdBytes.byteLength > 0xffff) {
    throw new RangeError(`Invalid relay binary frame connId byte length: ${connIdBytes.byteLength}`);
  }
  if (!Number.isInteger(kind) || kind < 0 || kind > 0xff) {
    throw new RangeError(`Invalid relay binary frame kind: ${kind}`);
  }
  const out = new Uint8Array(
    RELAY_BINARY_FRAME_HEADER_MIN_BYTES + connIdBytes.byteLength + payload.byteLength,
  );
  const view = new DataView(out.buffer, out.byteOffset, out.byteLength);
  view.setUint32(0, RELAY_BINARY_FRAME_MAGIC, false);
  view.setUint8(4, RELAY_BINARY_FRAME_VERSION);
  view.setUint8(5, kind);
  view.setUint16(6, connIdBytes.byteLength, false);
  out.set(connIdBytes, RELAY_BINARY_FRAME_HEADER_MIN_BYTES);
  out.set(payload, RELAY_BINARY_FRAME_HEADER_MIN_BYTES + connIdBytes.byteLength);
  return out;
}

/**
 * 解码 Relay Binary Tunnel v2 (`GSRB`) 帧；魔数不匹配、版本非法或截断返回 `null`。
 */
export function decodeRelayBinaryFrame(raw: Uint8Array): DecodedRelayBinaryFrame | null {
  if (raw.byteLength < RELAY_BINARY_FRAME_HEADER_MIN_BYTES) {
    return null;
  }
  const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  if (view.getUint32(0, false) !== RELAY_BINARY_FRAME_MAGIC) {
    return null;
  }
  const version = view.getUint8(4);
  if (version !== RELAY_BINARY_FRAME_VERSION) {
    return null;
  }
  const kind = view.getUint8(5);
  const connIdLen = view.getUint16(6, false);
  const payloadOffset = RELAY_BINARY_FRAME_HEADER_MIN_BYTES + connIdLen;
  if (connIdLen === 0 || payloadOffset > raw.byteLength) {
    return null;
  }
  const connId = relayTextDecoder.decode(
    raw.subarray(RELAY_BINARY_FRAME_HEADER_MIN_BYTES, payloadOffset),
  );
  const payload = raw.subarray(payloadOffset);
  return { version, kind, connId, payload };
}

/**
 * 判定二进制负载是否为 `GSUF` 非关键帧（`flags & UNITY_LIVE_FRAME_FLAG_KEYFRAME === 0`），
 * 用于 Relay / WS 链路拥塞时执行 GOP 感知丢帧，绝不误丢关键帧或非 GSUF 控制/未知消息。
 */
export function isGsufNonKeyframePacket(payload: Uint8Array): boolean {
  if (payload.byteLength < UNITY_LIVE_FRAME_HEADER_BYTES) {
    return false;
  }
  const view = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
  if (view.getUint32(0, false) !== UNITY_LIVE_FRAME_MAGIC) {
    return false;
  }
  const flags = view.getUint16(10, false);
  return (flags & UNITY_LIVE_FRAME_FLAG_KEYFRAME) === 0;
}

export const RELAY_TOKEN_HEADER = "x-relay-token" as const;
export const RELAY_TOKEN_QUERY_PARAM = "relayToken" as const;

export const RelayNodeIdSchema = z
  .string()
  .trim()
  .regex(
    /^[a-z0-9][a-z0-9_-]{1,47}$/,
    "节点 ID 仅支持 2-48 位小写字母、数字、连字符或下划线，且须以字母或数字开头",
  );

export type RelayNodeId = z.infer<typeof RelayNodeIdSchema>;

export interface ValidateRelayUrlOptions {
  allowInsecureLan?: boolean;
}

export type ValidateRelayUrlResult =
  | {
      ok: true;
      normalizedUrl: string;
      isLoopback: boolean;
      isPrivateLan: boolean;
      isTls: boolean;
    }
  | {
      ok: false;
      code:
        | "RELAY_URL_INVALID"
        | "RELAY_URL_CREDENTIALS_FORBIDDEN"
        | "RELAY_TLS_REQUIRED";
      message: string;
    };

function stripIpv6Brackets(hostname: string): string {
  const lower = hostname.trim().toLowerCase();
  if (lower.startsWith("[") && lower.endsWith("]")) {
    return lower.slice(1, -1);
  }
  return lower;
}

export function isLoopbackHostname(hostname: string): boolean {
  const host = stripIpv6Brackets(hostname);
  if (host === "localhost" || host === "::1" || host === "0:0:0:0:0:0:0:1") {
    return true;
  }
  if (/^127(?:\.\d{1,3}){3}$/.test(host)) {
    return true;
  }
  return false;
}

export function isPrivateLanHostname(hostname: string): boolean {
  const host = stripIpv6Brackets(hostname);
  if (host.endsWith(".local") || host.endsWith(".lan")) {
    return true;
  }
  const ipv4Match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!ipv4Match) {
    return false;
  }
  const a = Number(ipv4Match[1]);
  const b = Number(ipv4Match[2]);
  const c = Number(ipv4Match[3]);
  const d = Number(ipv4Match[4]);
  if (
    [a, b, c, d].some((n) => !Number.isInteger(n) || n < 0 || n > 255)
  ) {
    return false;
  }
  if (a === 10) {
    return true;
  }
  if (a === 172 && b >= 16 && b <= 31) {
    return true;
  }
  if (a === 192 && b === 168) {
    return true;
  }
  return false;
}

/**
 * 校验并规范化自建中转服务器地址：
 * - 外网域名与公网 IP 强制要求 HTTPS（对应 WSS 隧道）
 * - 仅回环地址（127.0.0.1 / localhost / ::1）默认允许 HTTP 供本地测试
 * - 私网局域网（10/8、172.16/12、192.168/16、*.local）仅在显式开启 allowInsecureLan 时允许 HTTP 测试
 */
export function validateRelayUrl(
  rawUrl: string,
  options?: ValidateRelayUrlOptions,
): ValidateRelayUrlResult {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return {
      ok: false,
      code: "RELAY_URL_INVALID",
      message: "中转服务器地址不能为空",
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return {
      ok: false,
      code: "RELAY_URL_INVALID",
      message: "中转服务器地址格式无效，请使用完整的 https:// 域名地址",
    };
  }

  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return {
      ok: false,
      code: "RELAY_URL_INVALID",
      message: "中转服务器仅支持 https://（外网）或本地测试 http:// 协议",
    };
  }

  if (parsed.username || parsed.password) {
    return {
      ok: false,
      code: "RELAY_URL_CREDENTIALS_FORBIDDEN",
      message: "中转服务器地址不得内嵌用户名或密码",
    };
  }

  if (!parsed.hostname) {
    return {
      ok: false,
      code: "RELAY_URL_INVALID",
      message: "中转服务器缺少有效主机名",
    };
  }

  const isLoopback = isLoopbackHostname(parsed.hostname);
  const isPrivateLan = !isLoopback && isPrivateLanHostname(parsed.hostname);
  const isTls = parsed.protocol === "https:";

  if (!isTls) {
    if (isLoopback) {
      // 允许本地回环测试
    } else if (isPrivateLan && options?.allowInsecureLan) {
      // 允许显式开启的局域网测试
    } else {
      return {
        ok: false,
        code: "RELAY_TLS_REQUIRED",
        message: "外网中转链路必须使用 HTTPS / WSS 加密地址",
      };
    }
  }

  const cleanPath = parsed.pathname.replace(/\/+$/, "");
  const normalizedUrl = `${parsed.protocol}//${parsed.host}${cleanPath}`;

  return {
    ok: true,
    normalizedUrl,
    isLoopback,
    isPrivateLan,
    isTls,
  };
}

/** 构造桌面端出站连接中转服务器的 WebSocket 隧道地址（/relay/tunnel） */
export function buildRelayTunnelWsUrl(relayUrl: string): string {
  const parsed = new URL(relayUrl.trim());
  const wsProto = parsed.protocol === "https:" ? "wss:" : "ws:";
  const basePath = parsed.pathname.replace(/\/+$/, "");
  return `${wsProto}//${parsed.host}${basePath}/relay/tunnel`;
}

/** 构造手机端经中转接入指定桌面节点的入口基地址（/r/<nodeId>） */
export function buildRelayNodeEndpointUrl(
  relayUrl: string,
  nodeId: string,
): string {
  const parsed = new URL(relayUrl.trim());
  const basePath = parsed.pathname.replace(/\/+$/, "");
  return `${parsed.protocol}//${parsed.host}${basePath}/r/${encodeURIComponent(nodeId.trim())}`;
}

export const HttpHeadersRecordSchema = z.record(
  z.string(),
  z.union([z.string(), z.array(z.string())]),
);

export const RelayTunnelCapabilitiesSchema = z.object({
  binaryWsFrames: z.boolean().optional(),
});
export type RelayTunnelCapabilities = z.infer<typeof RelayTunnelCapabilitiesSchema>;

export const RelayTunnelRegisterMessageSchema = z.object({
  type: z.literal("tunnel.register"),
  protocolVersion: z.literal(RELAY_PROTOCOL_VERSION),
  nodeId: RelayNodeIdSchema,
  nodeName: z.string().trim().max(80).default(""),
  authSecret: z.string().min(1).max(512),
  clientAccessToken: z.string().min(12).max(256),
  serverVersion: z.string().max(40).optional(),
  capabilities: RelayTunnelCapabilitiesSchema.optional(),
});

export const RelayTunnelRegisteredMessageSchema = z.object({
  type: z.literal("tunnel.registered"),
  nodeId: RelayNodeIdSchema,
  sessionId: z.string().min(1),
  heartbeatIntervalMs: z.number().int().positive(),
  serverTime: z.number().int().nonnegative(),
  negotiatedCapabilities: RelayTunnelCapabilitiesSchema.optional(),
});

export const RelayTunnelErrorMessageSchema = z.object({
  type: z.literal("tunnel.error"),
  code: z.string().min(1),
  message: z.string(),
});

export const RelayTunnelPingMessageSchema = z.object({
  type: z.literal("tunnel.ping"),
  ts: z.number().int().nonnegative(),
});

export const RelayTunnelPongMessageSchema = z.object({
  type: z.literal("tunnel.pong"),
  ts: z.number().int().nonnegative(),
});

export const RelayPairingRegisterMessageSchema = z.object({
  type: z.literal("pairing.register"),
  code: z.string().trim().min(6).max(32),
  expiresAt: z.number().int().positive(),
});

export const RelayHttpRequestStartMessageSchema = z.object({
  type: z.literal("http.request.start"),
  reqId: z.string().min(1),
  method: z.string().min(1).max(16),
  path: z.string().min(1).max(8192),
  headers: HttpHeadersRecordSchema,
  clientIp: z.string().max(128).optional(),
});

export const RelayHttpRequestChunkMessageSchema = z.object({
  type: z.literal("http.request.chunk"),
  reqId: z.string().min(1),
  dataBase64: z.string(),
});

export const RelayHttpRequestEndMessageSchema = z.object({
  type: z.literal("http.request.end"),
  reqId: z.string().min(1),
});

export const RelayHttpRequestAbortMessageSchema = z.object({
  type: z.literal("http.request.abort"),
  reqId: z.string().min(1),
});

export const RelayHttpResponseStartMessageSchema = z.object({
  type: z.literal("http.response.start"),
  reqId: z.string().min(1),
  statusCode: z.number().int().min(100).max(599),
  headers: HttpHeadersRecordSchema,
});

export const RelayHttpResponseChunkMessageSchema = z.object({
  type: z.literal("http.response.chunk"),
  reqId: z.string().min(1),
  dataBase64: z.string(),
});

export const RelayHttpResponseEndMessageSchema = z.object({
  type: z.literal("http.response.end"),
  reqId: z.string().min(1),
});

export const RelayHttpResponseErrorMessageSchema = z.object({
  type: z.literal("http.response.error"),
  reqId: z.string().min(1),
  statusCode: z.number().int().min(400).max(599),
  code: z.string().min(1),
  message: z.string(),
});

export const RelayWsOpenMessageSchema = z.object({
  type: z.literal("ws.open"),
  connId: z.string().min(1),
  path: z.string().min(1).max(8192),
  headers: z.record(z.string(), z.string()).default({}),
});

export const RelayWsOpenedMessageSchema = z.object({
  type: z.literal("ws.opened"),
  connId: z.string().min(1),
});

export const RelayWsDataMessageSchema = z.object({
  type: z.literal("ws.message"),
  connId: z.string().min(1),
  isBinary: z.boolean(),
  data: z.string(),
});

export const RelayWsCloseMessageSchema = z.object({
  type: z.literal("ws.close"),
  connId: z.string().min(1),
  code: z.number().int().min(1000).max(4999).optional(),
  reason: z.string().max(256).optional(),
});

export const RelayTunnelMessageSchema = z.discriminatedUnion("type", [
  RelayTunnelRegisterMessageSchema,
  RelayTunnelRegisteredMessageSchema,
  RelayTunnelErrorMessageSchema,
  RelayTunnelPingMessageSchema,
  RelayTunnelPongMessageSchema,
  RelayPairingRegisterMessageSchema,
  RelayHttpRequestStartMessageSchema,
  RelayHttpRequestChunkMessageSchema,
  RelayHttpRequestEndMessageSchema,
  RelayHttpRequestAbortMessageSchema,
  RelayHttpResponseStartMessageSchema,
  RelayHttpResponseChunkMessageSchema,
  RelayHttpResponseEndMessageSchema,
  RelayHttpResponseErrorMessageSchema,
  RelayWsOpenMessageSchema,
  RelayWsOpenedMessageSchema,
  RelayWsDataMessageSchema,
  RelayWsCloseMessageSchema,
]);

export type RelayTunnelMessage = z.infer<typeof RelayTunnelMessageSchema>;

export const RelayConnectionStateSchema = z.enum([
  "disabled",
  "disconnected",
  "connecting",
  "connected",
  "reconnecting",
  "error",
]);

export type RelayConnectionState = z.infer<typeof RelayConnectionStateSchema>;

export const RelayRuntimeStatusSchema = z.object({
  state: RelayConnectionStateSchema,
  connectedAt: z.number().int().nullable(),
  lastError: z.string().nullable(),
  reconnectAttempts: z.number().int().nonnegative(),
  latencyMs: z.number().int().nonnegative().nullable(),
  activeHttpRequests: z.number().int().nonnegative(),
  activeWsConnections: z.number().int().nonnegative(),
});

export type RelayRuntimeStatus = z.infer<typeof RelayRuntimeStatusSchema>;

export const RelayPublicConfigSchema = z.object({
  enabled: z.boolean(),
  relayUrl: z.string(),
  nodeId: RelayNodeIdSchema,
  nodeName: z.string(),
  hasRelaySecret: z.boolean(),
  allowInsecureLan: z.boolean(),
  endpointUrl: z.string().nullable(),
  clientAccessToken: z.string().optional(),
  updatedAt: z.number().int(),
  status: RelayRuntimeStatusSchema,
});

export type RelayPublicConfig = z.infer<typeof RelayPublicConfigSchema>;

export const UpdateRelayConfigSchema = z
  .object({
    enabled: z.boolean().optional(),
    relayUrl: z.string().trim().max(512).optional(),
    nodeId: RelayNodeIdSchema.optional(),
    nodeName: z.string().trim().max(80).optional(),
    relaySecret: z.string().max(512).optional(),
    clearRelaySecret: z.boolean().optional(),
    allowInsecureLan: z.boolean().optional(),
  })
  .superRefine((val, ctx) => {
    if (val.relayUrl !== undefined && val.relayUrl !== "") {
      const check = validateRelayUrl(val.relayUrl, {
        allowInsecureLan: Boolean(val.allowInsecureLan),
      });
      if (!check.ok) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["relayUrl"],
          message: check.message,
        });
      }
    }
  });

export type UpdateRelayConfigInput = z.infer<typeof UpdateRelayConfigSchema>;

export const RedeemRelayPairingCodeSchema = z.object({
  code: z
    .string()
    .trim()
    .min(6, "配对码长度不足")
    .max(32, "配对码过长"),
});

export type RedeemRelayPairingCodeInput = z.infer<
  typeof RedeemRelayPairingCodeSchema
>;

export const RelayPairingBundleSchema = z.object({
  relayUrl: z.string().trim().min(1),
  nodeId: RelayNodeIdSchema,
  relayToken: z.string().trim().min(12).max(256),
  nodeName: z.string().trim().max(80).optional(),
  allowInsecureLan: z.boolean().optional(),
});

export type RelayPairingBundle = z.infer<typeof RelayPairingBundleSchema>;

export const RelayPairingCodeResponseSchema = z.object({
  code: z.string().min(6),
  expiresAt: z.number().int().positive(),
  relayUrl: z.string().min(1),
  nodeId: RelayNodeIdSchema,
  endpointUrl: z.string().min(1),
  pairingString: z.string().min(1),
});

export type RelayPairingCodeResponse = z.infer<
  typeof RelayPairingCodeResponseSchema
>;

/** 生成可一键复制粘贴的 `gsrelay://pair?...` 配对串（不包含中转主密钥） */
export function encodeRelayPairingString(bundle: RelayPairingBundle): string {
  const params = new URLSearchParams();
  params.set("relayUrl", bundle.relayUrl.trim().replace(/\/+$/, ""));
  params.set("nodeId", bundle.nodeId.trim());
  params.set("token", bundle.relayToken.trim());
  if (bundle.nodeName?.trim()) {
    params.set("name", bundle.nodeName.trim());
  }
  if (bundle.allowInsecureLan) {
    params.set("lan", "1");
  }
  return `gsrelay://pair?${params.toString()}`;
}

/** 解析 `gsrelay://pair?...` 或 JSON 格式的中转配对串，并校验 TLS 安全策略 */
export function parseRelayPairingString(
  raw: string,
):
  | { ok: true; bundle: RelayPairingBundle; endpointUrl: string }
  | { ok: false; message: string } {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: false, message: "请输入配对串或配对信息" };
  }

  let candidate: unknown = null;
  if (trimmed.toLowerCase().startsWith("gsrelay://")) {
    try {
      const parsed = new URL(trimmed);
      candidate = {
        relayUrl: parsed.searchParams.get("relayUrl") ?? "",
        nodeId: parsed.searchParams.get("nodeId") ?? "",
        relayToken:
          parsed.searchParams.get("token") ??
          parsed.searchParams.get("relayToken") ??
          "",
        nodeName: parsed.searchParams.get("name") ?? undefined,
        allowInsecureLan: parsed.searchParams.get("lan") === "1",
      };
    } catch {
      return { ok: false, message: "无法解析 gsrelay:// 配对链接" };
    }
  } else if (trimmed.startsWith("{")) {
    try {
      candidate = JSON.parse(trimmed);
    } catch {
      return { ok: false, message: "配对 JSON 格式不正确" };
    }
  } else {
    return {
      ok: false,
      message: "请粘贴以 gsrelay://pair? 开头或 JSON 格式的配对配置串",
    };
  }

  const parsedBundle = RelayPairingBundleSchema.safeParse(candidate);
  if (!parsedBundle.success) {
    return {
      ok: false,
      message:
        parsedBundle.error.issues[0]?.message ?? "配对配置缺少必要字段",
    };
  }

  const urlCheck = validateRelayUrl(parsedBundle.data.relayUrl, {
    allowInsecureLan: Boolean(parsedBundle.data.allowInsecureLan),
  });
  if (!urlCheck.ok) {
    return { ok: false, message: urlCheck.message };
  }

  const normalizedBundle: RelayPairingBundle = {
    ...parsedBundle.data,
    relayUrl: urlCheck.normalizedUrl,
  };

  return {
    ok: true,
    bundle: normalizedBundle,
    endpointUrl: buildRelayNodeEndpointUrl(
      normalizedBundle.relayUrl,
      normalizedBundle.nodeId,
    ),
  };
}

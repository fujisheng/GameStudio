import { z } from "zod";
import { isLoopbackHostname, isPrivateLanHostname } from "./relay.js";

export const LAN_DISCOVERY_PROTOCOL = "gamestudio-lan-v1" as const;
export const LAN_DISCOVERY_UDP_PORT = 39010 as const;
export const LAN_DISCOVERY_MDNS_TYPE = "_gamestudio._tcp" as const;

export const DevicePlatformSchema = z.enum(["android", "ios", "web", "desktop"]);
export type DevicePlatform = z.infer<typeof DevicePlatformSchema>;

export const LanPairingStatusSchema = z.enum([
  "pending",
  "approved",
  "rejected",
  "expired",
]);
export type LanPairingStatus = z.infer<typeof LanPairingStatusSchema>;

/** 校验局域网发现 URL 仅允许私有局域网或本机回环 HTTP(S) 且禁止内嵌凭据 */
export function isSafeLanDiscoveryUrl(rawUrl: string): boolean {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return false;
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return false;
  }
  if (parsed.username || parsed.password) {
    return false;
  }
  if (!parsed.hostname) {
    return false;
  }
  return (
    isPrivateLanHostname(parsed.hostname) || isLoopbackHostname(parsed.hostname)
  );
}

const SafeLanUrlSchema = z
  .string()
  .trim()
  .min(1)
  .max(256)
  .refine((value) => isSafeLanDiscoveryUrl(value), {
    message: "仅允许私网局域网或本机回环 HTTP(S) 服务地址",
  });

/** 局域网 UDP 探测请求包（手机 -> 局域网广播） */
export const LanDiscoveryProbePacketSchema = z
  .object({
    proto: z.literal(LAN_DISCOVERY_PROTOCOL),
    kind: z.literal("probe"),
    nonce: z.string().trim().min(4).max(64),
  })
  .strict();
export type LanDiscoveryProbePacket = z.infer<
  typeof LanDiscoveryProbePacketSchema
>;

/**
 * 局域网 UDP / mDNS 发现应答包（桌面服务端 -> 手机）：
 * 使用 `.strict()` 强制限定最小无敏感字段集合，杜绝令牌、口令或业务数据泄漏。
 */
export const LanDiscoveryBeaconSchema = z
  .object({
    proto: z.literal(LAN_DISCOVERY_PROTOCOL),
    kind: z.literal("announce"),
    instanceId: z.string().trim().min(2).max(64),
    serverName: z.string().trim().min(1).max(80),
    httpPort: z.number().int().min(1).max(65535),
    lanUrls: z.array(SafeLanUrlSchema).max(12),
    version: z.string().trim().min(1).max(32),
    pairingRequired: z.literal(true),
  })
  .strict();
export type LanDiscoveryBeacon = z.infer<typeof LanDiscoveryBeaconSchema>;

/** `GET /api/lan/discover` 返回的最小服务标识（免鉴权、无敏感数据） */
export const LanServerInfoSchema = z
  .object({
    proto: z.literal(LAN_DISCOVERY_PROTOCOL),
    instanceId: z.string().trim().min(2).max(64),
    serverName: z.string().trim().min(1).max(80),
    httpPort: z.number().int().min(1).max(65535),
    lanUrls: z.array(SafeLanUrlSchema).max(12),
    version: z.string().trim().min(1).max(32),
    pairingRequired: z.literal(true),
  })
  .strict();
export type LanServerInfo = z.infer<typeof LanServerInfoSchema>;

/** 手机端发起局域网配对授权请求体 */
export const CreateLanPairingRequestSchema = z.object({
  deviceId: z.string().trim().min(4).max(128),
  deviceName: z.string().trim().min(1).max(80),
  devicePlatform: DevicePlatformSchema,
  deviceModel: z.string().trim().max(120).optional().default(""),
  appVersion: z.string().trim().max(32).optional().default(""),
});
export type CreateLanPairingRequestInput = z.infer<
  typeof CreateLanPairingRequestSchema
>;

/** 手机端轮询配对状态请求体（须携带创建时下发的一次性 pollSecret） */
export const PollLanPairingStatusInputSchema = z.object({
  pollSecret: z.string().trim().min(12).max(256),
});
export type PollLanPairingStatusInput = z.infer<
  typeof PollLanPairingStatusInputSchema
>;

/** 桌面端展示的待确认配对请求实体（不含 pollSecret 与任何令牌） */
export const LanPairingRequestPublicSchema = z.object({
  id: z.string().min(1),
  deviceId: z.string().min(1),
  deviceName: z.string().min(1),
  devicePlatform: DevicePlatformSchema,
  deviceModel: z.string(),
  appVersion: z.string(),
  clientIp: z.string(),
  verificationCode: z.string().min(6).max(16),
  status: LanPairingStatusSchema,
  expiresAt: z.number().int().positive(),
  decidedAt: z.number().int().nullable(),
  createdAt: z.number().int().positive(),
});
export type LanPairingRequestPublic = z.infer<
  typeof LanPairingRequestPublicSchema
>;

/** 桌面端记住的已授权设备记录（不含会话原始令牌或哈希） */
export const PairedDeviceSchema = z.object({
  id: z.string().min(1),
  deviceId: z.string().min(1),
  deviceName: z.string().min(1),
  devicePlatform: DevicePlatformSchema,
  deviceModel: z.string(),
  appVersion: z.string(),
  userId: z.string().min(1),
  lastIp: z.string(),
  lastSeenAt: z.number().int().nonnegative(),
  approvedAt: z.number().int().positive(),
  revokedAt: z.number().int().nullable(),
  createdAt: z.number().int().positive(),
});
export type PairedDevice = z.infer<typeof PairedDeviceSchema>;

/** 桌面端设置中心「多端与远程」展示的局域网发现与配对总览 */
export const LanDiscoveryStatusResponseSchema = z.object({
  enabled: z.boolean(),
  udpPort: z.number().int().nonnegative(),
  mdnsActive: z.boolean(),
  mdnsServiceType: z.string(),
  instanceId: z.string().min(1),
  serverName: z.string().min(1),
  httpPort: z.number().int().min(1).max(65535),
  lanUrls: z.array(z.string()),
  pendingRequests: z.array(LanPairingRequestPublicSchema),
  pairedDevices: z.array(PairedDeviceSchema),
});
export type LanDiscoveryStatusResponse = z.infer<
  typeof LanDiscoveryStatusResponseSchema
>;

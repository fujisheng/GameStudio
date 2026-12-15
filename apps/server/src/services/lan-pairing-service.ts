import crypto from "node:crypto";
import type Database from "better-sqlite3";
import {
  LAN_DISCOVERY_MDNS_TYPE,
  LAN_DISCOVERY_PROTOCOL,
  type CreateLanPairingRequestInput,
  type DevicePlatform,
  type LanDiscoveryStatusResponse,
  type LanPairingRequestPublic,
  type LanPairingStatus,
  type LanServerInfo,
  type PairedDevice,
} from "@gamestudio/protocol";
import type { AuthService, AuthUser } from "../auth/auth-service.js";
import { AuthError, generateOpaqueToken, hashToken } from "../auth/tokens.js";
import type { ServerConfig } from "../config.js";
import type { RelayService } from "../relay/relay-service.js";
import type { WsHub } from "../realtime/ws-hub.js";
import { ServiceError } from "./json-helpers.js";
import {
  collectLanUrls,
  type LanDiscoveryResponder,
} from "./lan-discovery-service.js";

const PAIRING_REQUEST_TTL_MS = 2 * 60 * 1000;
const APPROVED_TOKEN_CLAIM_TTL_MS = 60 * 1000;
const MAX_PENDING_PAIRING_REQUESTS = 12;
const SERVER_VERSION = "0.1.0";

interface LanPairingRequestRow {
  id: string;
  device_id: string;
  device_name: string;
  device_platform: DevicePlatform;
  device_model: string;
  app_version: string;
  client_ip: string;
  verification_code: string;
  poll_secret_hash: string;
  status: LanPairingStatus;
  approved_user_id: string | null;
  issued_device_record_id: string | null;
  issued_session_token_enc: string | null;
  token_claimed_at: number | null;
  expires_at: number;
  decided_at: number | null;
  created_at: number;
}

interface PairedDeviceRow {
  id: string;
  device_id: string;
  device_name: string;
  device_platform: DevicePlatform;
  device_model: string;
  app_version: string;
  user_id: string;
  session_token_hash: string;
  last_ip: string;
  last_seen_at: number;
  approved_at: number;
  revoked_at: number | null;
  created_at: number;
}

export interface LanPairingServiceDeps {
  db: Database.Database;
  config: ServerConfig;
  authService: AuthService;
  relayService: RelayService;
  wsHub: WsHub;
  producerMemberId: string;
  resolveHttpPort: () => number;
  getDiscoveryResponder: () => LanDiscoveryResponder | null;
  requestTtlMs?: number;
}

function generateSixDigitCode(): string {
  const num = crypto.randomInt(0, 1_000_000);
  const padded = String(num).padStart(6, "0");
  return `${padded.slice(0, 3)}-${padded.slice(3)}`;
}

function deriveEncryptionKey(secret: string): Buffer {
  return crypto.createHash("sha256").update(secret, "utf8").digest();
}

function encryptOneTimeToken(plainToken: string, secret: string): string {
  const key = deriveEncryptionKey(secret);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([
    cipher.update(plainToken, "utf8"),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  return `${iv.toString("base64url")}.${tag.toString("base64url")}.${encrypted.toString("base64url")}`;
}

function decryptOneTimeToken(encoded: string, secret: string): string | null {
  const parts = encoded.split(".");
  if (parts.length !== 3) {
    return null;
  }
  try {
    const key = deriveEncryptionKey(secret);
    const iv = Buffer.from(parts[0]!, "base64url");
    const tag = Buffer.from(parts[1]!, "base64url");
    const payload = Buffer.from(parts[2]!, "base64url");
    const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([
      decipher.update(payload),
      decipher.final(),
    ]).toString("utf8");
  } catch {
    return null;
  }
}

function timingSafeHexEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) {
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

function mapPairingRequestRow(row: LanPairingRequestRow): LanPairingRequestPublic {
  return {
    id: row.id,
    deviceId: row.device_id,
    deviceName: row.device_name,
    devicePlatform: row.device_platform,
    deviceModel: row.device_model,
    appVersion: row.app_version,
    clientIp: row.client_ip,
    verificationCode: row.verification_code,
    status: row.status,
    expiresAt: row.expires_at,
    decidedAt: row.decided_at,
    createdAt: row.created_at,
  };
}

function mapPairedDeviceRow(row: PairedDeviceRow): PairedDevice {
  return {
    id: row.id,
    deviceId: row.device_id,
    deviceName: row.device_name,
    devicePlatform: row.device_platform,
    deviceModel: row.device_model,
    appVersion: row.app_version,
    userId: row.user_id,
    lastIp: row.last_ip,
    lastSeenAt: row.last_seen_at,
    approvedAt: row.approved_at,
    revokedAt: row.revoked_at,
    createdAt: row.created_at,
  };
}

/**
 * 手机局域网自发现配对授权与已记住设备管理服务：
 * - 首次连接需桌面端人工核对 6 位验证码并明确点击授权；
 * - 批准后复用标准 `sessions` 令牌机制并通过 AES-256-GCM 一次性下发，领取后立即擦除；
 * - 撤销设备时同步删除 SQLite 会话并立即踢下线对应 WebSocket 连接。
 */
export class LanPairingService {
  private readonly requestTtlMs: number;

  constructor(private readonly deps: LanPairingServiceDeps) {
    this.requestTtlMs = deps.requestTtlMs ?? PAIRING_REQUEST_TTL_MS;
  }

  getServerInfo(): LanServerInfo {
    const httpPort = this.deps.resolveHttpPort();
    const relaySummary = this.deps.relayService.getConnectSummary();
    const lanUrls = collectLanUrls(httpPort);
    return {
      proto: LAN_DISCOVERY_PROTOCOL,
      instanceId: relaySummary.nodeId,
      serverName: relaySummary.nodeName || "GameStudio Desktop",
      httpPort,
      lanUrls,
      version: SERVER_VERSION,
      pairingRequired: true,
    };
  }

  getDiscoveryStatus(): LanDiscoveryStatusResponse {
    this.expireStaleRequests();
    const info = this.getServerInfo();
    const responder = this.deps.getDiscoveryResponder();

    return {
      enabled: this.deps.config.lanDiscoveryEnabled,
      udpPort: responder?.getUdpPort() ?? 0,
      mdnsActive: responder?.isMdnsActive() ?? false,
      mdnsServiceType: LAN_DISCOVERY_MDNS_TYPE,
      instanceId: info.instanceId,
      serverName: info.serverName,
      httpPort: info.httpPort,
      lanUrls: info.lanUrls,
      pendingRequests: this.listPendingRequests(),
      pairedDevices: this.listPairedDevices(),
    };
  }

  private expireStaleRequests(now = Date.now()): void {
    this.deps.db
      .prepare(
        `UPDATE lan_pairing_requests
         SET status = 'expired', decided_at = COALESCE(decided_at, ?)
         WHERE status = 'pending' AND expires_at <= ?`,
      )
      .run(now, now);

    // 超过领取窗口的一次性加密令牌自动擦除
    this.deps.db
      .prepare(
        `UPDATE lan_pairing_requests
         SET issued_session_token_enc = NULL
         WHERE status = 'approved'
           AND issued_session_token_enc IS NOT NULL
           AND decided_at IS NOT NULL
           AND decided_at <= ?`,
      )
      .run(now - APPROVED_TOKEN_CLAIM_TTL_MS);
  }

  createPairingRequest(
    input: CreateLanPairingRequestInput,
    clientIp: string,
  ): { request: LanPairingRequestPublic; pollSecret: string } {
    const now = Date.now();
    this.expireStaleRequests(now);

    // 同一设备重复发起时将旧 pending 置为 expired，避免桌面弹出重复卡片
    this.deps.db
      .prepare(
        `UPDATE lan_pairing_requests
         SET status = 'expired', decided_at = ?
         WHERE device_id = ? AND status = 'pending'`,
      )
      .run(now, input.deviceId);

    const pendingCount = (
      this.deps.db
        .prepare(
          "SELECT COUNT(*) AS count FROM lan_pairing_requests WHERE status = 'pending'",
        )
        .get() as { count: number }
    ).count;

    if (pendingCount >= MAX_PENDING_PAIRING_REQUESTS) {
      throw new ServiceError(
        "当前待确认的配对请求过多，请稍后再试或在桌面端处理已有请求",
        429,
        "TOO_MANY_PAIRING_REQUESTS",
      );
    }

    const id = crypto.randomUUID();
    const verificationCode = generateSixDigitCode();
    const pollSecret = `gsps_${generateOpaqueToken(24)}`;
    const pollSecretHash = hashToken(pollSecret);
    const expiresAt = now + this.requestTtlMs;
    const normalizedIp = clientIp.replace(/^::ffff:/, "").slice(0, 64);

    this.deps.db
      .prepare(
        `INSERT INTO lan_pairing_requests (
           id, device_id, device_name, device_platform, device_model, app_version,
           client_ip, verification_code, poll_secret_hash, status,
           approved_user_id, issued_device_record_id, issued_session_token_enc,
           token_claimed_at, expires_at, decided_at, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', NULL, NULL, NULL, NULL, ?, NULL, ?)`,
      )
      .run(
        id,
        input.deviceId,
        input.deviceName,
        input.devicePlatform,
        input.deviceModel ?? "",
        input.appVersion ?? "",
        normalizedIp,
        verificationCode,
        pollSecretHash,
        expiresAt,
        now,
      );

    const row = this.deps.db
      .prepare("SELECT * FROM lan_pairing_requests WHERE id = ? LIMIT 1")
      .get(id) as LanPairingRequestRow;

    this.deps.wsHub.broadcastToWeb(null, {
      type: "lan.pairing_updated",
      requestId: id,
      status: "pending",
      ts: now,
    });

    return {
      request: mapPairingRequestRow(row),
      pollSecret,
    };
  }

  pollPairingRequest(
    requestId: string,
    pollSecret: string,
  ): {
    status: LanPairingStatus;
    expiresAt: number;
    claimed?: boolean;
    sessionToken?: string;
    deviceRecordId?: string;
    user?: AuthUser;
    producerMemberId?: string;
  } {
    const now = Date.now();
    this.expireStaleRequests(now);

    const row = this.deps.db
      .prepare("SELECT * FROM lan_pairing_requests WHERE id = ? LIMIT 1")
      .get(requestId) as LanPairingRequestRow | undefined;

    if (!row) {
      throw new ServiceError("配对请求不存在或已过期", 404, "PAIRING_NOT_FOUND");
    }

    const candidateHash = hashToken(pollSecret);
    if (!timingSafeHexEqual(row.poll_secret_hash, candidateHash)) {
      throw new AuthError("配对轮询凭证无效", 403, "INVALID_PAIRING_SECRET");
    }

    if (row.status !== "approved") {
      return {
        status: row.status,
        expiresAt: row.expires_at,
      };
    }

    if (!row.issued_session_token_enc || row.token_claimed_at !== null) {
      return {
        status: "approved",
        expiresAt: row.expires_at,
        claimed: true,
      };
    }

    const plainToken = decryptOneTimeToken(
      row.issued_session_token_enc,
      this.deps.config.tokenSecret,
    );

    // 原子擦除一次性加密令牌，确保即使并发或重复轮询也只能下发一次
    const claimResult = this.deps.db
      .prepare(
        `UPDATE lan_pairing_requests
         SET issued_session_token_enc = NULL, token_claimed_at = ?
         WHERE id = ? AND token_claimed_at IS NULL AND issued_session_token_enc IS NOT NULL`,
      )
      .run(now, requestId);

    if (claimResult.changes === 0 || !plainToken) {
      return {
        status: "approved",
        expiresAt: row.expires_at,
        claimed: true,
      };
    }

    const user = row.approved_user_id
      ? this.deps.authService.getUserById(row.approved_user_id)
      : null;

    return {
      status: "approved",
      expiresAt: row.expires_at,
      sessionToken: plainToken,
      deviceRecordId: row.issued_device_record_id ?? undefined,
      ...(user ? { user, producerMemberId: this.deps.producerMemberId } : {}),
    };
  }

  approvePairingRequest(
    requestId: string,
    approverUser: AuthUser,
  ): { request: LanPairingRequestPublic; device: PairedDevice } {
    const now = Date.now();
    this.expireStaleRequests(now);

    const row = this.deps.db
      .prepare("SELECT * FROM lan_pairing_requests WHERE id = ? LIMIT 1")
      .get(requestId) as LanPairingRequestRow | undefined;

    if (!row) {
      throw new ServiceError("配对请求不存在", 404, "PAIRING_NOT_FOUND");
    }
    if (row.status !== "pending") {
      throw new ServiceError(
        `该配对请求已处于「${row.status}」状态，无法重复授权`,
        409,
        "PAIRING_NOT_PENDING",
      );
    }

    const existingDevice = this.deps.db
      .prepare("SELECT * FROM paired_devices WHERE device_id = ? LIMIT 1")
      .get(row.device_id) as PairedDeviceRow | undefined;

    const userAgent = `GameStudioMobile/${row.app_version || "0.1.0"} (${row.device_platform}; ${row.device_name})`;
    const { sessionToken, tokenHash } = this.deps.authService.createSessionForUser(
      approverUser.id,
      userAgent,
    );
    const encryptedToken = encryptOneTimeToken(
      sessionToken,
      this.deps.config.tokenSecret,
    );

    const deviceRecordId = existingDevice?.id ?? crypto.randomUUID();

    this.deps.db.transaction(() => {
      if (existingDevice) {
        this.deps.authService.revokeSessionByHash(existingDevice.session_token_hash);
        this.deps.db
          .prepare(
            `UPDATE paired_devices
             SET device_name = ?,
                 device_platform = ?,
                 device_model = ?,
                 app_version = ?,
                 user_id = ?,
                 session_token_hash = ?,
                 last_ip = ?,
                 last_seen_at = ?,
                 approved_at = ?,
                 revoked_at = NULL
             WHERE id = ?`,
          )
          .run(
            row.device_name,
            row.device_platform,
            row.device_model,
            row.app_version,
            approverUser.id,
            tokenHash,
            row.client_ip,
            now,
            now,
            deviceRecordId,
          );
      } else {
        this.deps.db
          .prepare(
            `INSERT INTO paired_devices (
               id, device_id, device_name, device_platform, device_model, app_version,
               user_id, session_token_hash, last_ip, last_seen_at, approved_at, revoked_at, created_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)`,
          )
          .run(
            deviceRecordId,
            row.device_id,
            row.device_name,
            row.device_platform,
            row.device_model,
            row.app_version,
            approverUser.id,
            tokenHash,
            row.client_ip,
            now,
            now,
            now,
          );
      }

      this.deps.db
        .prepare(
          `UPDATE lan_pairing_requests
           SET status = 'approved',
               approved_user_id = ?,
               issued_device_record_id = ?,
               issued_session_token_enc = ?,
               decided_at = ?
           WHERE id = ?`,
        )
        .run(approverUser.id, deviceRecordId, encryptedToken, now, requestId);
    })();

    if (existingDevice) {
      this.deps.wsHub.disconnectClientBySessionTokenHash(
        existingDevice.session_token_hash,
        4401,
        "DEVICE_REPAIRED",
      );
    }

    this.deps.wsHub.broadcastToWeb(null, {
      type: "lan.pairing_updated",
      requestId,
      status: "approved",
      ts: now,
    });

    const updatedReq = this.deps.db
      .prepare("SELECT * FROM lan_pairing_requests WHERE id = ? LIMIT 1")
      .get(requestId) as LanPairingRequestRow;
    const updatedDevice = this.deps.db
      .prepare("SELECT * FROM paired_devices WHERE id = ? LIMIT 1")
      .get(deviceRecordId) as PairedDeviceRow;

    return {
      request: mapPairingRequestRow(updatedReq),
      device: mapPairedDeviceRow(updatedDevice),
    };
  }

  rejectPairingRequest(requestId: string): LanPairingRequestPublic {
    const now = Date.now();
    this.expireStaleRequests(now);

    const row = this.deps.db
      .prepare("SELECT * FROM lan_pairing_requests WHERE id = ? LIMIT 1")
      .get(requestId) as LanPairingRequestRow | undefined;

    if (!row) {
      throw new ServiceError("配对请求不存在", 404, "PAIRING_NOT_FOUND");
    }
    if (row.status !== "pending") {
      throw new ServiceError(
        `该配对请求已处于「${row.status}」状态，无法拒绝`,
        409,
        "PAIRING_NOT_PENDING",
      );
    }

    this.deps.db
      .prepare(
        `UPDATE lan_pairing_requests
         SET status = 'rejected', issued_session_token_enc = NULL, decided_at = ?
         WHERE id = ?`,
      )
      .run(now, requestId);

    this.deps.wsHub.broadcastToWeb(null, {
      type: "lan.pairing_updated",
      requestId,
      status: "rejected",
      ts: now,
    });

    const updated = this.deps.db
      .prepare("SELECT * FROM lan_pairing_requests WHERE id = ? LIMIT 1")
      .get(requestId) as LanPairingRequestRow;
    return mapPairingRequestRow(updated);
  }

  listPendingRequests(): LanPairingRequestPublic[] {
    this.expireStaleRequests();
    const rows = this.deps.db
      .prepare(
        `SELECT * FROM lan_pairing_requests
         WHERE status = 'pending'
         ORDER BY created_at DESC`,
      )
      .all() as LanPairingRequestRow[];
    return rows.map(mapPairingRequestRow);
  }

  listPairedDevices(): PairedDevice[] {
    const rows = this.deps.db
      .prepare(
        `SELECT * FROM paired_devices
         WHERE revoked_at IS NULL
         ORDER BY approved_at DESC`,
      )
      .all() as PairedDeviceRow[];
    return rows.map(mapPairedDeviceRow);
  }

  revokePairedDevice(deviceRecordId: string): {
    device: PairedDevice;
    disconnectedSockets: number;
  } {
    const row = this.deps.db
      .prepare("SELECT * FROM paired_devices WHERE id = ? LIMIT 1")
      .get(deviceRecordId) as PairedDeviceRow | undefined;

    if (!row) {
      throw new ServiceError("已配对设备记录不存在", 404, "PAIRED_DEVICE_NOT_FOUND");
    }

    const now = Date.now();
    this.deps.db.transaction(() => {
      this.deps.db
        .prepare("UPDATE paired_devices SET revoked_at = ? WHERE id = ?")
        .run(now, deviceRecordId);
      this.deps.authService.revokeSessionByHash(row.session_token_hash);
    })();

    const disconnectedSockets =
      this.deps.wsHub.disconnectClientBySessionTokenHash(
        row.session_token_hash,
        4401,
        "DEVICE_REVOKED",
      );

    this.deps.wsHub.broadcastToWeb(null, {
      type: "lan.device_revoked",
      deviceRecordId,
      ts: now,
    });

    const updated = this.deps.db
      .prepare("SELECT * FROM paired_devices WHERE id = ? LIMIT 1")
      .get(deviceRecordId) as PairedDeviceRow;

    return {
      device: mapPairedDeviceRow(updated),
      disconnectedSockets,
    };
  }
}

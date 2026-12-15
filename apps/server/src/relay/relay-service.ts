import crypto from "node:crypto";
import os from "node:os";
import type Database from "better-sqlite3";
import {
  buildRelayNodeEndpointUrl,
  encodeRelayPairingString,
  validateRelayUrl,
  type RelayPairingCodeResponse,
  type RelayPublicConfig,
  type RelayRuntimeStatus,
  type UpdateRelayConfigInput,
} from "@gamestudio/protocol";
import { ServiceError } from "../services/json-helpers.js";
import { RelayTunnelClient } from "./relay-tunnel-client.js";

const PAIRING_CODE_TTL_MS = 5 * 60 * 1000;
const PAIRING_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

interface RelayConfigRow {
  id: string;
  enabled: number;
  relay_url: string;
  node_id: string;
  node_name: string;
  relay_secret: string;
  client_access_token: string;
  allow_insecure_lan: number;
  updated_at: number;
}

export interface RelayServiceOptions {
  resolveLocalPort: () => number;
  reconnectBackoffMs?: number[];
}

function generateDefaultNodeId(): string {
  const hostSlug = os
    .hostname()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 20);
  const suffix = crypto.randomBytes(3).toString("hex");
  const candidate = hostSlug ? `${hostSlug}-${suffix}` : `studio-${suffix}`;
  return /^[a-z0-9]/.test(candidate) ? candidate : `gs-${candidate}`;
}

function generateClientAccessToken(): string {
  return `gsrt_${crypto.randomBytes(24).toString("base64url")}`;
}

function generatePairingCode(): string {
  const bytes = crypto.randomBytes(8);
  let raw = "";
  for (let i = 0; i < 8; i += 1) {
    raw += PAIRING_ALPHABET[bytes[i]! % PAIRING_ALPHABET.length]!;
  }
  return `${raw.slice(0, 4)}-${raw.slice(4)}`;
}

/**
 * 桌面控制面中转配置持久化与隧道生命周期管理服务：
 * - 配置与密钥全部落盘于 SQLite `relay_config` 表，禁止代码中硬编码地址或凭据
 * - 负责校验外网 TLS/WSS 规则、启停出站隧道、令牌轮换及一次性配对码签发
 */
export class RelayService {
  private readonly tunnelClient: RelayTunnelClient;

  constructor(
    private readonly db: Database.Database,
    options: RelayServiceOptions,
  ) {
    this.tunnelClient = new RelayTunnelClient({
      resolveLocalPort: options.resolveLocalPort,
      reconnectBackoffMs: options.reconnectBackoffMs,
    });
  }

  private ensureRow(): RelayConfigRow {
    const existing = this.db
      .prepare("SELECT * FROM relay_config WHERE id = 'default'")
      .get() as RelayConfigRow | undefined;
    if (existing) {
      return existing;
    }

    const now = Date.now();
    const nodeId = generateDefaultNodeId();
    const nodeName = os.hostname() || "GameStudio Desktop";
    const clientAccessToken = generateClientAccessToken();

    this.db
      .prepare(
        `INSERT INTO relay_config (
          id, enabled, relay_url, node_id, node_name, relay_secret,
          client_access_token, allow_insecure_lan, updated_at
        ) VALUES ('default', 0, '', ?, ?, '', ?, 0, ?)`,
      )
      .run(nodeId, nodeName, clientAccessToken, now);

    return this.db
      .prepare("SELECT * FROM relay_config WHERE id = 'default'")
      .get() as RelayConfigRow;
  }

  private toPublicConfig(
    row: RelayConfigRow,
    includeClientToken: boolean,
  ): RelayPublicConfig {
    const endpointUrl =
      row.relay_url.trim().length > 0
        ? buildRelayNodeEndpointUrl(row.relay_url, row.node_id)
        : null;

    return {
      enabled: Boolean(row.enabled),
      relayUrl: row.relay_url,
      nodeId: row.node_id,
      nodeName: row.node_name,
      hasRelaySecret: row.relay_secret.length > 0,
      allowInsecureLan: Boolean(row.allow_insecure_lan),
      endpointUrl,
      ...(includeClientToken
        ? { clientAccessToken: row.client_access_token }
        : {}),
      updatedAt: row.updated_at,
      status: this.tunnelClient.getStatus(),
    };
  }

  getPublicConfig(includeClientToken = false): RelayPublicConfig {
    const row = this.ensureRow();
    return this.toPublicConfig(row, includeClientToken);
  }

  getConnectSummary(): {
    enabled: boolean;
    state: RelayRuntimeStatus["state"];
    nodeId: string;
    nodeName: string;
    endpointUrl: string | null;
  } {
    const cfg = this.getPublicConfig(false);
    return {
      enabled: cfg.enabled,
      state: cfg.status.state,
      nodeId: cfg.nodeId,
      nodeName: cfg.nodeName,
      endpointUrl: cfg.endpointUrl,
    };
  }

  /** 服务监听就绪后，若已启用且配置完整则自动拉起出站中转隧道 */
  startIfConfigured(): void {
    const row = this.ensureRow();
    if (
      !row.enabled ||
      !row.relay_url.trim() ||
      !row.relay_secret.trim()
    ) {
      this.tunnelClient.stop();
      return;
    }

    const check = validateRelayUrl(row.relay_url, {
      allowInsecureLan: Boolean(row.allow_insecure_lan),
    });
    if (!check.ok) {
      this.tunnelClient.stop();
      return;
    }

    this.tunnelClient.start({
      relayUrl: check.normalizedUrl,
      nodeId: row.node_id,
      nodeName: row.node_name,
      authSecret: row.relay_secret,
      clientAccessToken: row.client_access_token,
    });
  }

  updateConfig(input: UpdateRelayConfigInput): RelayPublicConfig {
    const current = this.ensureRow();
    const nextEnabled =
      input.enabled !== undefined ? input.enabled : Boolean(current.enabled);
    const nextAllowInsecureLan =
      input.allowInsecureLan !== undefined
        ? input.allowInsecureLan
        : Boolean(current.allow_insecure_lan);
    const rawUrl =
      input.relayUrl !== undefined ? input.relayUrl.trim() : current.relay_url;
    const nextNodeId =
      input.nodeId !== undefined ? input.nodeId.trim() : current.node_id;
    const nextNodeName =
      input.nodeName !== undefined ? input.nodeName.trim() : current.node_name;

    let nextSecret = current.relay_secret;
    if (input.clearRelaySecret) {
      nextSecret = "";
    } else if (input.relaySecret !== undefined && input.relaySecret.trim() !== "") {
      nextSecret = input.relaySecret.trim();
    }

    let normalizedUrl = "";
    if (rawUrl) {
      const check = validateRelayUrl(rawUrl, {
        allowInsecureLan: nextAllowInsecureLan,
      });
      if (!check.ok) {
        throw new ServiceError(check.message, 400, check.code);
      }
      normalizedUrl = check.normalizedUrl;
    }

    if (nextEnabled) {
      if (!normalizedUrl) {
        throw new ServiceError(
          "启用外网中转前请填写有效的中转服务器地址（https://...）",
          400,
          "RELAY_URL_REQUIRED",
        );
      }
      if (nextSecret.length < 8) {
        throw new ServiceError(
          "启用外网中转前请填写中转服务器共享密钥（至少 8 位）",
          400,
          "RELAY_SECRET_REQUIRED",
        );
      }
    }

    const now = Date.now();
    this.db
      .prepare(
        `UPDATE relay_config
         SET enabled = ?,
             relay_url = ?,
             node_id = ?,
             node_name = ?,
             relay_secret = ?,
             allow_insecure_lan = ?,
             updated_at = ?
         WHERE id = 'default'`,
      )
      .run(
        nextEnabled ? 1 : 0,
        normalizedUrl,
        nextNodeId,
        nextNodeName,
        nextSecret,
        nextAllowInsecureLan ? 1 : 0,
        now,
      );

    this.startIfConfigured();
    return this.getPublicConfig(true);
  }

  rotateClientAccessToken(): RelayPublicConfig {
    this.ensureRow();
    const nextToken = generateClientAccessToken();
    const now = Date.now();
    this.db
      .prepare(
        `UPDATE relay_config
         SET client_access_token = ?, updated_at = ?
         WHERE id = 'default'`,
      )
      .run(nextToken, now);

    this.startIfConfigured();
    return this.getPublicConfig(true);
  }

  reconnect(): RelayRuntimeStatus {
    const row = this.ensureRow();
    if (!row.enabled || !row.relay_url.trim() || !row.relay_secret.trim()) {
      throw new ServiceError(
        "请先配置并启用中转服务器后再执行重连",
        400,
        "RELAY_NOT_CONFIGURED",
      );
    }
    this.startIfConfigured();
    return this.tunnelClient.getStatus();
  }

  createPairingCode(): RelayPairingCodeResponse {
    const row = this.ensureRow();
    const status = this.tunnelClient.getStatus();
    if (!row.enabled || !row.relay_url.trim() || status.state !== "connected") {
      throw new ServiceError(
        "当前未连接到中转服务器，请在隧道状态显示「已连接」后再生成配对码",
        409,
        "RELAY_NOT_CONNECTED",
      );
    }

    const code = generatePairingCode();
    const expiresAt = Date.now() + PAIRING_CODE_TTL_MS;
    const sent = this.tunnelClient.registerPairingCode(code, expiresAt);
    if (!sent) {
      throw new ServiceError(
        "向中转服务器注册配对码失败，请稍后重试",
        503,
        "RELAY_PAIRING_REGISTER_FAILED",
      );
    }

    const endpointUrl = buildRelayNodeEndpointUrl(row.relay_url, row.node_id);
    const pairingString = encodeRelayPairingString({
      relayUrl: row.relay_url,
      nodeId: row.node_id,
      relayToken: row.client_access_token,
      nodeName: row.node_name || undefined,
      allowInsecureLan: Boolean(row.allow_insecure_lan) || undefined,
    });

    return {
      code,
      expiresAt,
      relayUrl: row.relay_url,
      nodeId: row.node_id,
      endpointUrl,
      pairingString,
    };
  }

  async close(): Promise<void> {
    this.tunnelClient.stop();
  }
}

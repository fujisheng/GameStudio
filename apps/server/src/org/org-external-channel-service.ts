import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type Database from "better-sqlite3";
import {
  CreateExternalChannelBindingInputSchema,
  EXTERNAL_WEBHOOK_MAX_SKEW_MS,
  ExternalChannelBindingSchema,
  ExternalChannelDeliverySchema,
  InboundWebhookPayloadSchema,
  UpdateExternalChannelBindingInputSchema,
  formatExternalChannelOutboundPayload,
  redactChannelSecretHint,
  type CreateExternalChannelBindingInput,
  type ExternalChannelBinding,
  type ExternalChannelDelivery,
  type ExternalChannelEventType,
  type ExternalChannelKind,
  type ExternalChannelOutboundEvent,
  type ExternalChannelStatus,
  type UpdateExternalChannelBindingInput,
} from "@gamestudio/protocol";
import {
  ServiceError,
  assertFound,
  parseJson,
  parseWithSchema,
  stringifyJson,
} from "../services/json-helpers.js";
import type { MemberTemplateService } from "./member-template-service.js";
import type { OrgMessageBus } from "./org-message-bus.js";
import type { OrgSettingsService } from "./org-settings-service.js";

function newId(prefix: string): string {
  return `${prefix}-${crypto.randomUUID().slice(0, 12)}`;
}

function sha256Hex(raw: string): string {
  return crypto.createHash("sha256").update(raw).digest("hex");
}

function computeHmacSha256(secret: string, data: string): string {
  return crypto.createHmac("sha256", secret).update(data).digest("hex");
}

function timingSafeHexEqual(expectedHex: string, receivedHex: string): boolean {
  try {
    const a = Buffer.from(expectedHex.trim().toLowerCase(), "hex");
    const b = Buffer.from(receivedHex.trim().toLowerCase(), "hex");
    if (a.length === 0 || a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

function validateEndpointUrl(raw: string | null | undefined): string | null {
  if (!raw || !raw.trim()) return null;
  let parsed: URL;
  try {
    parsed = new URL(raw.trim());
  } catch {
    throw new ServiceError("Webhook URL 格式无效", 400, "INVALID_WEBHOOK_URL");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new ServiceError("Webhook URL 仅允许 http:// 或 https:// 协议", 400, "INVALID_WEBHOOK_URL");
  }
  return parsed.toString();
}

function loadOrCreateChannelKey(dataDir: string, fallbackSecret: string): Buffer {
  try {
    fs.mkdirSync(dataDir, { recursive: true });
    const keyFile = path.join(dataDir, ".org-channel-key");
    if (fs.existsSync(keyFile)) {
      const hex = fs.readFileSync(keyFile, "utf8").trim();
      if (/^[0-9a-f]{64}$/i.test(hex)) {
        return Buffer.from(hex, "hex");
      }
    }
    const key = crypto.randomBytes(32);
    fs.writeFileSync(keyFile, key.toString("hex"), { mode: 0o600 });
    return key;
  } catch {
    return crypto.createHash("sha256").update(fallbackSecret).digest();
  }
}

function encryptSecret(plain: string, key: Buffer): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString("base64")}:${tag.toString("base64")}:${encrypted.toString("base64")}`;
}

function decryptSecret(encoded: string, key: Buffer): string | null {
  try {
    const parts = encoded.split(":");
    if (parts.length !== 3) return null;
    const iv = Buffer.from(parts[0]!, "base64");
    const tag = Buffer.from(parts[1]!, "base64");
    const data = Buffer.from(parts[2]!, "base64");
    const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
}

function getHeader(headers: Record<string, string | string[] | undefined>, name: string): string | null {
  const lower = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === lower) {
      if (Array.isArray(v)) return v[0] ?? null;
      return typeof v === "string" ? v : null;
    }
  }
  return null;
}

export interface ExternalChannelAdapter {
  readonly kind: ExternalChannelKind;
  isConfigured(binding: ChannelBindingRow, secret: string | null): boolean;
  buildOutboundRequest(
    binding: ChannelBindingRow,
    event: ExternalChannelOutboundEvent,
    deliveryId: string,
    secret: string | null,
  ): { url: string; headers: Record<string, string>; body: string } | null;
  verifyInboundSignature(
    rawBody: string,
    headers: Record<string, string | string[] | undefined>,
    secret: string | null,
    nowMs: number,
  ): { ok: boolean; reason?: string };
}

interface ChannelBindingRow {
  id: string;
  project_id: string | null;
  member_id: string | null;
  name: string;
  channel_kind: ExternalChannelKind;
  direction: "inbound" | "outbound" | "both";
  endpoint_url: string | null;
  secret_encrypted: string | null;
  secret_hash: string | null;
  secret_hint: string | null;
  routing_config_json: string;
  enabled: number;
  status: ExternalChannelStatus;
  last_error: string | null;
  last_delivery_at: number | null;
  created_by_user_id: string | null;
  created_at: number;
  updated_at: number;
}

interface ChannelDeliveryRow {
  id: string;
  binding_id: string;
  project_id: string | null;
  direction: "inbound" | "outbound";
  event_type: string;
  idempotency_key: string;
  status: ExternalChannelDelivery["status"];
  http_status: number | null;
  error_message: string | null;
  payload_summary_json: string;
  created_at: number;
}

function mapBindingRow(row: ChannelBindingRow): ExternalChannelBinding {
  return ExternalChannelBindingSchema.parse({
    id: row.id,
    projectId: row.project_id ?? null,
    memberId: row.member_id ?? null,
    name: row.name,
    channelKind: row.channel_kind,
    direction: row.direction,
    endpointUrl: row.endpoint_url ?? null,
    hasSecret: Boolean(row.secret_encrypted || row.secret_hash),
    secretHint: row.secret_hint ?? null,
    routingConfig: parseJson<Record<string, unknown>>(row.routing_config_json ?? "{}", {}),
    enabled: row.enabled === 1,
    status: row.status,
    lastError: row.last_error ?? null,
    lastDeliveryAt: row.last_delivery_at ?? null,
    createdByUserId: row.created_by_user_id ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  });
}

function mapDeliveryRow(row: ChannelDeliveryRow): ExternalChannelDelivery {
  return ExternalChannelDeliverySchema.parse({
    id: row.id,
    bindingId: row.binding_id,
    projectId: row.project_id ?? null,
    direction: row.direction,
    eventType: row.event_type,
    idempotencyKey: row.idempotency_key,
    status: row.status,
    httpStatus: row.http_status ?? null,
    errorMessage: row.error_message ?? null,
    payloadSummary: parseJson<Record<string, unknown>>(row.payload_summary_json ?? "{}", {}),
    createdAt: row.created_at,
  });
}

function verifyGenericHmacInbound(
  rawBody: string,
  headers: Record<string, string | string[] | undefined>,
  secret: string | null,
  nowMs: number,
): { ok: boolean; reason?: string } {
  if (!secret) {
    return { ok: false, reason: "CHANNEL_SECRET_NOT_CONFIGURED" };
  }
  const tsHeader = getHeader(headers, "x-gamestudio-timestamp");
  const sigHeader = getHeader(headers, "x-gamestudio-signature-256");
  if (!tsHeader || !sigHeader) {
    return { ok: false, reason: "MISSING_SIGNATURE_HEADERS" };
  }
  const parsedTs = Number(tsHeader);
  if (!Number.isFinite(parsedTs) || parsedTs <= 0) {
    return { ok: false, reason: "INVALID_TIMESTAMP" };
  }
  const tsMs = parsedTs < 1e12 ? parsedTs * 1000 : parsedTs;
  if (Math.abs(nowMs - tsMs) > EXTERNAL_WEBHOOK_MAX_SKEW_MS) {
    return { ok: false, reason: "TIMESTAMP_OUT_OF_WINDOW" };
  }
  const cleanSig = sigHeader.replace(/^sha256=/i, "").trim();
  const expected = computeHmacSha256(secret, `${tsHeader}.${rawBody}`);
  if (!timingSafeHexEqual(expected, cleanSig)) {
    return { ok: false, reason: "SIGNATURE_MISMATCH" };
  }
  return { ok: true };
}

function createStandardAdapter(kind: ExternalChannelKind): ExternalChannelAdapter {
  return {
    kind,
    isConfigured(binding, secret) {
      if (binding.direction === "inbound") {
        return Boolean(secret);
      }
      if (!binding.endpoint_url) {
        return false;
      }
      if (kind === "telegram") {
        const routing = parseJson<Record<string, unknown>>(binding.routing_config_json ?? "{}", {});
        return Boolean(routing.chatId);
      }
      return true;
    },
    buildOutboundRequest(binding, event, deliveryId, secret) {
      if (!binding.endpoint_url) return null;
      const routing = parseJson<Record<string, unknown>>(binding.routing_config_json ?? "{}", {});
      const payload = formatExternalChannelOutboundPayload(kind, event, routing);
      if (kind === "feishu" && secret) {
        const tsSec = String(Math.floor(event.ts / 1000));
        const sign = crypto
          .createHmac("sha256", `${tsSec}\n${secret}`)
          .digest("base64");
        payload.timestamp = tsSec;
        payload.sign = sign;
      }
      const body = JSON.stringify(payload);
      const tsStr = String(event.ts);
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
        "X-GameStudio-Delivery": deliveryId,
        "X-GameStudio-Event": event.eventType,
        "X-GameStudio-Timestamp": tsStr,
      };
      if (secret) {
        headers["X-GameStudio-Signature-256"] = `sha256=${computeHmacSha256(secret, `${tsStr}.${body}`)}`;
      }
      return { url: binding.endpoint_url, headers, body };
    },
    verifyInboundSignature(rawBody, headers, secret, nowMs) {
      if (kind === "telegram") {
        const tgSecret = getHeader(headers, "x-telegram-bot-api-secret-token");
        if (tgSecret && secret) {
          const expectedBuf = Buffer.from(secret, "utf8");
          const actualBuf = Buffer.from(tgSecret.trim(), "utf8");
          return expectedBuf.length === actualBuf.length &&
            crypto.timingSafeEqual(expectedBuf, actualBuf)
            ? { ok: true }
            : { ok: false, reason: "SIGNATURE_MISMATCH" };
        }
      }
      if (kind === "slack") {
        const slackTs = getHeader(headers, "x-slack-request-timestamp");
        const slackSig = getHeader(headers, "x-slack-signature");
        if (slackTs && slackSig && secret) {
          const tsSec = Number(slackTs);
          if (!Number.isFinite(tsSec) || Math.abs(nowMs - tsSec * 1000) > EXTERNAL_WEBHOOK_MAX_SKEW_MS) {
            return { ok: false, reason: "TIMESTAMP_OUT_OF_WINDOW" };
          }
          const expected = computeHmacSha256(secret, `v0:${slackTs}:${rawBody}`);
          const actual = slackSig.replace(/^v0=/i, "").trim();
          return timingSafeHexEqual(expected, actual)
            ? { ok: true }
            : { ok: false, reason: "SIGNATURE_MISMATCH" };
        }
      }
      return verifyGenericHmacInbound(rawBody, headers, secret, nowMs);
    },
  };
}

export interface OrgExternalChannelServiceOptions {
  dataDir: string;
  tokenSecret: string;
  fetchImpl?: typeof fetch;
  nowFn?: () => number;
  enqueueOutboundDispatch?: (bindingId: string, event: ExternalChannelOutboundEvent, deliveryId: string) => void;
  onChannelUpdated?: (projectId: string | null, bindingId: string) => void;
}

/**
 * Manages external channel bindings (`generic_webhook`, `slack`, `feishu`, `telegram`, `orca_bridge`, `custom`),
 * AES-256-GCM encrypted secrets at rest (redacted on all API reads), HMAC-SHA256 outbound signing,
 * authenticated inbound webhook verification with replay protection & idempotency, and safe untrusted routing.
 */
export class OrgExternalChannelService {
  private readonly encryptionKey: Buffer;
  private readonly fetchImpl: typeof fetch;
  private readonly adapters = new Map<ExternalChannelKind, ExternalChannelAdapter>();

  constructor(
    private readonly db: Database.Database,
    private readonly orgSettingsService: OrgSettingsService,
    private readonly memberTemplateService: MemberTemplateService,
    private readonly orgMessageBus: OrgMessageBus,
    private readonly options: OrgExternalChannelServiceOptions,
  ) {
    this.encryptionKey = loadOrCreateChannelKey(options.dataDir, options.tokenSecret);
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch;
    for (const kind of [
      "generic_webhook",
      "slack",
      "feishu",
      "telegram",
      "orca_bridge",
      "custom",
    ] as const) {
      this.adapters.set(kind, createStandardAdapter(kind));
    }
  }

  private now(): number {
    return this.options.nowFn ? this.options.nowFn() : Date.now();
  }

  private assertCrossProjectEnabled(): void {
    if (!this.orgSettingsService.isFeatureEnabled("org_cross_project_v1")) {
      throw new ServiceError(
        "外部渠道与桥接特性开关 (org_cross_project_v1) 当前已关闭",
        403,
        "ORG_CROSS_PROJECT_DISABLED",
      );
    }
  }

  private computeBindingStatus(
    row: Pick<ChannelBindingRow, "channel_kind" | "direction" | "endpoint_url" | "secret_encrypted" | "routing_config_json" | "enabled">,
  ): ExternalChannelStatus {
    const adapter = this.adapters.get(row.channel_kind) ?? this.adapters.get("generic_webhook")!;
    const secret = row.secret_encrypted ? decryptSecret(row.secret_encrypted, this.encryptionKey) : null;
    if (!adapter.isConfigured(row as ChannelBindingRow, secret)) {
      return "unconfigured";
    }
    return row.enabled === 1 ? "ready" : "disabled";
  }

  listBindings(projectId?: string | null): ExternalChannelBinding[] {
    const rows = (
      projectId
        ? this.db
            .prepare(
              `SELECT * FROM org_external_channel_bindings
               WHERE project_id = ? OR project_id IS NULL
               ORDER BY created_at DESC`,
            )
            .all(projectId)
        : this.db
            .prepare("SELECT * FROM org_external_channel_bindings ORDER BY created_at DESC")
            .all()
    ) as ChannelBindingRow[];
    return rows.map(mapBindingRow);
  }

  getBinding(bindingId: string): ExternalChannelBinding | null {
    const row = this.db
      .prepare("SELECT * FROM org_external_channel_bindings WHERE id = ? LIMIT 1")
      .get(bindingId) as ChannelBindingRow | undefined;
    return row ? mapBindingRow(row) : null;
  }

  listDeliveries(bindingId: string, limit = 50): ExternalChannelDelivery[] {
    const clamped = Math.min(200, Math.max(1, Math.floor(limit)));
    const rows = this.db
      .prepare(
        `SELECT * FROM org_external_channel_deliveries
         WHERE binding_id = ?
         ORDER BY created_at DESC
         LIMIT ?`,
      )
      .all(bindingId, clamped) as ChannelDeliveryRow[];
    return rows.map(mapDeliveryRow);
  }

  createBinding(
    rawInput: CreateExternalChannelBindingInput,
    actorUserId?: string | null,
  ): ExternalChannelBinding {
    this.assertCrossProjectEnabled();
    const input = parseWithSchema(CreateExternalChannelBindingInputSchema, rawInput);
    const id = newId("chb");
    const nowMs = this.now();
    const endpointUrl = validateEndpointUrl(input.endpointUrl);
    const cleanSecret = input.secret?.trim() || "";
    const secretEncrypted = cleanSecret ? encryptSecret(cleanSecret, this.encryptionKey) : null;
    const secretHash = cleanSecret ? sha256Hex(cleanSecret) : null;
    const secretHint = redactChannelSecretHint(cleanSecret);
    const routingJson = stringifyJson(input.routingConfig ?? {});
    const status = this.computeBindingStatus({
      channel_kind: input.channelKind,
      direction: input.direction,
      endpoint_url: endpointUrl,
      secret_encrypted: secretEncrypted,
      routing_config_json: routingJson,
      enabled: input.enabled ? 1 : 0,
    });
    const effectiveEnabled = status === "unconfigured" ? 0 : input.enabled ? 1 : 0;

    this.db
      .prepare(
        `INSERT INTO org_external_channel_bindings (
           id, project_id, member_id, name, channel_kind, direction,
           endpoint_url, secret_encrypted, secret_hash, secret_hint,
           routing_config_json, enabled, status, last_error, last_delivery_at,
           created_by_user_id, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?, ?)`,
      )
      .run(
        id,
        input.projectId ?? null,
        input.memberId ?? null,
        input.name,
        input.channelKind,
        input.direction,
        endpointUrl,
        secretEncrypted,
        secretHash,
        secretHint,
        routingJson,
        effectiveEnabled,
        status,
        actorUserId ?? null,
        nowMs,
        nowMs,
      );

    this.options.onChannelUpdated?.(input.projectId ?? null, id);
    return this.getBinding(id)!;
  }

  updateBinding(
    bindingId: string,
    rawPatch: UpdateExternalChannelBindingInput,
  ): ExternalChannelBinding {
    this.assertCrossProjectEnabled();
    const patch = parseWithSchema(UpdateExternalChannelBindingInputSchema, rawPatch);
    const existing = assertFound(
      this.db
        .prepare("SELECT * FROM org_external_channel_bindings WHERE id = ? LIMIT 1")
        .get(bindingId) as ChannelBindingRow | undefined,
      `Channel binding '${bindingId}' not found`,
      "CHANNEL_BINDING_NOT_FOUND",
    );

    const nextEndpoint =
      patch.endpointUrl !== undefined
        ? validateEndpointUrl(patch.endpointUrl)
        : existing.endpoint_url;
    let nextEncrypted = existing.secret_encrypted;
    let nextHash = existing.secret_hash;
    let nextHint = existing.secret_hint;
    if (patch.secret !== undefined) {
      const cleaned = patch.secret?.trim() || "";
      if (cleaned) {
        nextEncrypted = encryptSecret(cleaned, this.encryptionKey);
        nextHash = sha256Hex(cleaned);
        nextHint = redactChannelSecretHint(cleaned);
      } else {
        nextEncrypted = null;
        nextHash = null;
        nextHint = null;
      }
    }
    const nextRoutingJson =
      patch.routingConfig !== undefined
        ? stringifyJson(patch.routingConfig)
        : existing.routing_config_json;
    const nextDirection = patch.direction ?? existing.direction;
    const desiredEnabled = patch.enabled !== undefined ? (patch.enabled ? 1 : 0) : existing.enabled;
    const status = this.computeBindingStatus({
      channel_kind: existing.channel_kind,
      direction: nextDirection,
      endpoint_url: nextEndpoint,
      secret_encrypted: nextEncrypted,
      routing_config_json: nextRoutingJson,
      enabled: desiredEnabled,
    });
    const effectiveEnabled = status === "unconfigured" ? 0 : desiredEnabled;
    const nextProjectId = patch.projectId !== undefined ? patch.projectId : existing.project_id;

    this.db
      .prepare(
        `UPDATE org_external_channel_bindings SET
           project_id = ?, member_id = ?, name = ?, direction = ?,
           endpoint_url = ?, secret_encrypted = ?, secret_hash = ?, secret_hint = ?,
           routing_config_json = ?, enabled = ?, status = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(
        nextProjectId,
        patch.memberId !== undefined ? patch.memberId : existing.member_id,
        patch.name ?? existing.name,
        nextDirection,
        nextEndpoint,
        nextEncrypted,
        nextHash,
        nextHint,
        nextRoutingJson,
        effectiveEnabled,
        status,
        this.now(),
        bindingId,
      );

    this.options.onChannelUpdated?.(nextProjectId, bindingId);
    return this.getBinding(bindingId)!;
  }

  deleteBinding(bindingId: string): void {
    this.assertCrossProjectEnabled();
    const res = this.db
      .prepare("DELETE FROM org_external_channel_bindings WHERE id = ?")
      .run(bindingId);
    if (res.changes === 0) {
      throw new ServiceError(`Channel binding '${bindingId}' not found`, 404, "CHANNEL_BINDING_NOT_FOUND");
    }
  }

  private recordDelivery(params: {
    bindingId: string;
    projectId: string | null;
    direction: "inbound" | "outbound";
    eventType: string;
    idempotencyKey: string;
    status: ExternalChannelDelivery["status"];
    httpStatus?: number | null;
    errorMessage?: string | null;
    payloadSummary?: Record<string, unknown>;
    nowMs: number;
  }): { recorded: boolean; delivery: ExternalChannelDelivery | null } {
    const id = newId("chdel");
    try {
      this.db
        .prepare(
          `INSERT INTO org_external_channel_deliveries (
             id, binding_id, project_id, direction, event_type,
             idempotency_key, status, http_status, error_message,
             payload_summary_json, created_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          id,
          params.bindingId,
          params.projectId,
          params.direction,
          params.eventType,
          params.idempotencyKey,
          params.status,
          params.httpStatus ?? null,
          params.errorMessage ?? null,
          stringifyJson(params.payloadSummary ?? {}),
          params.nowMs,
        );
      const row = this.db
        .prepare("SELECT * FROM org_external_channel_deliveries WHERE id = ? LIMIT 1")
        .get(id) as ChannelDeliveryRow;
      return { recorded: true, delivery: mapDeliveryRow(row) };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes("UNIQUE constraint")) {
        return { recorded: false, delivery: null };
      }
      throw err;
    }
  }

  private shouldRouteEvent(row: ChannelBindingRow, event: ExternalChannelOutboundEvent): boolean {
    if (row.enabled !== 1) return false;
    if (row.direction !== "outbound" && row.direction !== "both") return false;
    if (row.status === "unconfigured" || row.status === "disabled") return false;
    if (row.project_id && event.projectId && row.project_id !== event.projectId) {
      return false;
    }
    const routing = parseJson<{ eventTypes?: string[] }>(row.routing_config_json ?? "{}", {});
    if (
      event.eventType !== "test" &&
      Array.isArray(routing.eventTypes) &&
      routing.eventTypes.length > 0 &&
      !routing.eventTypes.includes(event.eventType)
    ) {
      return false;
    }
    return true;
  }

  /** Executes a single outbound webhook POST using the binding's adapter & HMAC signature. */
  async executeOutboundDelivery(
    bindingId: string,
    event: ExternalChannelOutboundEvent,
    idempotencyKey?: string,
  ): Promise<ExternalChannelDelivery> {
    const row = assertFound(
      this.db
        .prepare("SELECT * FROM org_external_channel_bindings WHERE id = ? LIMIT 1")
        .get(bindingId) as ChannelBindingRow | undefined,
      `Channel binding '${bindingId}' not found`,
      "CHANNEL_BINDING_NOT_FOUND",
    );
    const adapter = this.adapters.get(row.channel_kind) ?? this.adapters.get("generic_webhook")!;
    const secret = row.secret_encrypted ? decryptSecret(row.secret_encrypted, this.encryptionKey) : null;
    const nowMs = this.now();
    const key =
      idempotencyKey ??
      `out:${event.eventType}:${event.messageId ?? event.workItemId ?? "ev"}:${event.ts}`;
    const reqSpec = adapter.buildOutboundRequest(row, event, key, secret);

    if (!reqSpec) {
      const rec = this.recordDelivery({
        bindingId,
        projectId: event.projectId ?? row.project_id,
        direction: "outbound",
        eventType: event.eventType,
        idempotencyKey: key,
        status: "failed",
        errorMessage: "Channel endpoint is not configured",
        nowMs,
      });
      this.db
        .prepare("UPDATE org_external_channel_bindings SET status = 'unconfigured', last_error = ?, updated_at = ? WHERE id = ?")
        .run("未配置接收地址", nowMs, bindingId);
      return rec.delivery!;
    }

    try {
      const res = await this.fetchImpl(reqSpec.url, {
        method: "POST",
        headers: reqSpec.headers,
        body: reqSpec.body,
      });
      const ok = res.ok;
      const status = ok ? "delivered" : "failed";
      const errMsg = ok ? null : `HTTP ${res.status}`;
      this.db
        .prepare(
          `UPDATE org_external_channel_bindings
           SET status = ?, last_error = ?, last_delivery_at = ?, updated_at = ?
           WHERE id = ?`,
        )
        .run(ok ? "ready" : "error", errMsg, nowMs, nowMs, bindingId);
      const rec = this.recordDelivery({
        bindingId,
        projectId: event.projectId ?? row.project_id,
        direction: "outbound",
        eventType: event.eventType,
        idempotencyKey: key,
        status,
        httpStatus: res.status,
        errorMessage: errMsg,
        payloadSummary: { title: event.title, eventType: event.eventType },
        nowMs,
      });
      if (!rec.recorded) {
        return {
          id: "dup",
          bindingId,
          projectId: event.projectId ?? row.project_id,
          direction: "outbound",
          eventType: event.eventType,
          idempotencyKey: key,
          status: "duplicate",
          httpStatus: res.status,
          errorMessage: null,
          payloadSummary: {},
          createdAt: nowMs,
        };
      }
      return rec.delivery!;
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err);
      this.db
        .prepare(
          `UPDATE org_external_channel_bindings
           SET status = 'error', last_error = ?, updated_at = ?
           WHERE id = ?`,
        )
        .run(errMsg.slice(0, 300), nowMs, bindingId);
      const rec = this.recordDelivery({
        bindingId,
        projectId: event.projectId ?? row.project_id,
        direction: "outbound",
        eventType: event.eventType,
        idempotencyKey: key,
        status: "failed",
        errorMessage: errMsg.slice(0, 300),
        payloadSummary: { title: event.title, eventType: event.eventType },
        nowMs,
      });
      return rec.delivery!;
    }
  }

  /** Queues matching enabled outbound channel bindings for an org event (non-blocking). */
  dispatchOutboundEvent(event: ExternalChannelOutboundEvent): number {
    if (!this.orgSettingsService.isFeatureEnabled("org_cross_project_v1")) {
      return 0;
    }
    const rows = this.db
      .prepare(
        `SELECT * FROM org_external_channel_bindings
         WHERE enabled = 1 AND direction IN ('outbound', 'both')`,
      )
      .all() as ChannelBindingRow[];

    let queued = 0;
    for (const row of rows) {
      if (!this.shouldRouteEvent(row, event)) continue;
      const key = `out:${event.eventType}:${event.messageId ?? event.workItemId ?? "ev"}:${event.ts}`;
      if (this.options.enqueueOutboundDispatch) {
        this.options.enqueueOutboundDispatch(row.id, event, key);
      } else {
        void this.executeOutboundDelivery(row.id, event, key);
      }
      queued += 1;
    }
    return queued;
  }

  async testBinding(bindingId: string): Promise<ExternalChannelDelivery> {
    this.assertCrossProjectEnabled();
    const binding = assertFound(
      this.getBinding(bindingId) ?? undefined,
      `Channel binding '${bindingId}' not found`,
      "CHANNEL_BINDING_NOT_FOUND",
    );
    const nowMs = this.now();
    return this.executeOutboundDelivery(
      bindingId,
      {
        eventType: "test",
        projectId: binding.projectId,
        title: "GameStudio 渠道连通性测试",
        body: `渠道「${binding.name}」(${binding.channelKind}) 测试消息发送成功。`,
        ts: nowMs,
      },
      `test:${bindingId}:${nowMs}`,
    );
  }

  /**
   * Authenticates and routes an inbound webhook HTTP call into OrgMessageBus.
   * Enforces: feature flag, enabled, inbound direction, HMAC signature + timestamp replay window,
   * idempotency dedupe, project isolation, and untrusted external data fencing (no privilege escalation).
   */
  handleInboundWebhook(
    bindingId: string,
    rawBody: string,
    headers: Record<string, string | string[] | undefined>,
    nowMs = this.now(),
  ): {
    ok: boolean;
    duplicate?: boolean;
    messageId?: string;
    deliveryId?: string;
  } {
    this.assertCrossProjectEnabled();
    const row = assertFound(
      this.db
        .prepare("SELECT * FROM org_external_channel_bindings WHERE id = ? LIMIT 1")
        .get(bindingId) as ChannelBindingRow | undefined,
      `Channel binding '${bindingId}' not found`,
      "CHANNEL_BINDING_NOT_FOUND",
    );
    if (row.enabled !== 1) {
      throw new ServiceError("External channel binding is disabled", 403, "CHANNEL_DISABLED");
    }
    if (row.direction !== "inbound" && row.direction !== "both") {
      throw new ServiceError("External channel binding does not accept inbound webhooks", 403, "CHANNEL_DIRECTION_DENIED");
    }

    const adapter = this.adapters.get(row.channel_kind) ?? this.adapters.get("generic_webhook")!;
    const secret = row.secret_encrypted ? decryptSecret(row.secret_encrypted, this.encryptionKey) : null;
    const verification = adapter.verifyInboundSignature(rawBody, headers, secret, nowMs);
    if (!verification.ok) {
      this.recordDelivery({
        bindingId,
        projectId: row.project_id,
        direction: "inbound",
        eventType: "inbound_rejected",
        idempotencyKey: `rej:${sha256Hex(`${nowMs}:${rawBody}`).slice(0, 24)}`,
        status: "rejected",
        errorMessage: verification.reason ?? "SIGNATURE_INVALID",
        nowMs,
      });
      throw new ServiceError(
        `Inbound webhook authentication failed (${verification.reason ?? "SIGNATURE_INVALID"})`,
        401,
        verification.reason ?? "SIGNATURE_INVALID",
      );
    }

    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(rawBody);
    } catch {
      throw new ServiceError("Invalid JSON body", 400, "INVALID_JSON");
    }
    const payload = parseWithSchema(InboundWebhookPayloadSchema, parsedJson);

    // Project isolation guard
    if (row.project_id && payload.projectId && payload.projectId !== row.project_id) {
      throw new ServiceError(
        `Inbound webhook project '${payload.projectId}' does not match binding project '${row.project_id}'`,
        403,
        "CHANNEL_PROJECT_MISMATCH",
      );
    }
    const targetProjectId = row.project_id ?? payload.projectId ?? null;
    if (!targetProjectId) {
      throw new ServiceError("Inbound webhook missing target projectId", 400, "PROJECT_ID_REQUIRED");
    }

    const headerKey = getHeader(headers, "x-gamestudio-delivery") ?? getHeader(headers, "idempotency-key");
    const idempotencyKey =
      payload.idempotencyKey ??
      payload.eventId ??
      headerKey ??
      `in:${sha256Hex(rawBody).slice(0, 32)}`;

    const existingDup = this.db
      .prepare(
        `SELECT id FROM org_external_channel_deliveries
         WHERE binding_id = ? AND direction = 'inbound' AND idempotency_key = ?
         LIMIT 1`,
      )
      .get(bindingId, idempotencyKey) as { id: string } | undefined;
    if (existingDup) {
      return { ok: true, duplicate: true, deliveryId: existingDup.id };
    }

    const projectMembers = this.memberTemplateService.listProjectOrgMembers(targetProjectId);
    let targetMemberId = row.member_id ?? null;
    if (!targetMemberId) {
      targetMemberId =
        projectMembers.find((m) => m.enabled && m.orgRole === "director")?.memberId ??
        projectMembers.find((m) => m.enabled && m.orgRole === "owner")?.memberId ??
        projectMembers.find((m) => m.enabled)?.memberId ??
        null;
    }

    let threadId = payload.threadId ?? null;
    if (!threadId) {
      if (payload.workItemId) {
        threadId = this.orgMessageBus.ensureItemThread(
          targetProjectId,
          payload.workItemId,
          `外部渠道 · ${row.name}`,
        ).id;
      } else if (targetMemberId) {
        threadId = this.orgMessageBus.ensureHomeThread(
          targetProjectId,
          targetMemberId,
          `${row.name} 外部消息`,
        ).id;
      } else {
        throw new ServiceError("目标项目无可用成员接收外部消息", 400, "NO_TARGET_MEMBER");
      }
    }

    const mentionPrefix =
      payload.mentions && payload.mentions.length > 0
        ? payload.mentions.map((m) => (m.startsWith("@") ? m : `@${m}`)).join(" ") + " "
        : "";
    const senderLabel = payload.senderName || payload.senderId || row.channel_kind;
    // External content is explicitly fenced as untrusted data; `@` never grants permissions.
    const fencedBody = `[External:${row.name}/${senderLabel}]\n${mentionPrefix}${payload.text}`;

    const sent = this.orgMessageBus.postMessage(
      targetProjectId,
      threadId,
      {
        msgType: payload.msgType ?? "chat",
        subject: payload.subject ?? `外部消息 · ${row.name}`,
        bodyMd: fencedBody,
        workItemId: payload.workItemId,
        recipientMemberIds: targetMemberId ? [targetMemberId] : undefined,
        idempotencyKey: `extin:${bindingId}:${idempotencyKey}`,
        payload: {
          untrustedExternal: true,
          channelBindingId: bindingId,
          channelKind: row.channel_kind,
          externalSenderId: payload.senderId ?? null,
          externalSenderName: payload.senderName ?? null,
        },
      },
      { isSystem: true },
    );

    const rec = this.recordDelivery({
      bindingId,
      projectId: targetProjectId,
      direction: "inbound",
      eventType: "inbound_message",
      idempotencyKey,
      status: "delivered",
      httpStatus: 200,
      payloadSummary: {
        messageId: sent.message.id,
        senderName: senderLabel,
      },
      nowMs,
    });
    this.db
      .prepare("UPDATE org_external_channel_bindings SET last_delivery_at = ?, last_error = NULL, updated_at = ? WHERE id = ?")
      .run(nowMs, nowMs, bindingId);

    return {
      ok: true,
      duplicate: sent.deduplicated,
      messageId: sent.message.id,
      deliveryId: rec.delivery?.id,
    };
  }
}

export type { ExternalChannelEventType };

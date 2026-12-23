import { spawn } from "node:child_process";
import crypto from "node:crypto";
import type Database from "better-sqlite3";
import {
  CreateExternalChannelBindingInputSchema,
  CreateOrgBridgeTokenInputSchema,
  OrgBridgeAckInputSchema,
  OrgBridgePollQuerySchema,
  OrgBridgeScopeSchema,
  OrgBridgeSendInputSchema,
  OrgBridgeTokenSummarySchema,
  type OrgBridgeScope,
  type OrgBridgeSendInput,
  type OrgBridgeTokenSummary,
  type OrgDelivery,
  type OrgMessage,
} from "@gamestudio/protocol";
import type { AuthService, AuthUser } from "../auth/auth-service.js";
import {
  ServiceError,
  assertFound,
  parseJson,
  parseWithSchema,
  stringifyJson,
} from "../services/json-helpers.js";
import type { MemberIdentityService } from "./member-identity-service.js";
import type { MemberTemplateService } from "./member-template-service.js";
import type { OrgMessageBus } from "./org-message-bus.js";
import type { OrgSettingsService } from "./org-settings-service.js";

function newId(prefix: string): string {
  return `${prefix}-${crypto.randomUUID().slice(0, 12)}`;
}

function sha256Hex(raw: string): string {
  return crypto.createHash("sha256").update(raw).digest("hex");
}

export interface OrcaCommandResult {
  ok: boolean;
  code?: string;
  exitCode?: number | null;
  stdout?: string;
  stderr?: string;
  error?: string;
}

export type OrcaCommandRunner = (args: string[]) => Promise<OrcaCommandResult>;

const defaultOrcaCommandRunner: OrcaCommandRunner = async (args) =>
  new Promise<OrcaCommandResult>((resolve) => {
    let stdout = "";
    let stderr = "";
    let settled = false;
    const finish = (res: OrcaCommandResult) => {
      if (!settled) {
        settled = true;
        resolve(res);
      }
    };
    try {
      const child = spawn("orca", args, {
        stdio: ["ignore", "pipe", "pipe"],
        windowsHide: true,
      });
      const timer = setTimeout(() => {
        child.kill("SIGTERM");
        finish({ ok: false, code: "ORCA_CLI_TIMEOUT", error: "orca command timed out" });
      }, 15_000);
      child.stdout?.on("data", (d: Buffer) => {
        stdout += d.toString("utf8");
      });
      child.stderr?.on("data", (d: Buffer) => {
        stderr += d.toString("utf8");
      });
      child.on("error", (err: NodeJS.ErrnoException) => {
        clearTimeout(timer);
        if (err.code === "ENOENT") {
          finish({
            ok: false,
            code: "ORCA_CLI_UNAVAILABLE",
            error: "orca CLI 未安装或不在 PATH 中（请先安装 Orca 或改用 HTTP Webhook 桥接）",
          });
          return;
        }
        finish({ ok: false, code: "ORCA_CLI_ERROR", error: err.message });
      });
      child.on("exit", (exitCode) => {
        clearTimeout(timer);
        finish({
          ok: exitCode === 0,
          code: exitCode === 0 ? "OK" : "ORCA_CLI_NONZERO",
          exitCode,
          stdout: stdout.trim(),
          stderr: stderr.trim(),
        });
      });
    } catch (err) {
      finish({
        ok: false,
        code: "ORCA_CLI_UNAVAILABLE",
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

interface BridgeTokenRow {
  id: string;
  name: string;
  token_hash: string;
  token_prefix: string;
  project_id: string | null;
  actor_member_id: string | null;
  actor_user_id: string | null;
  scopes_json: string;
  external_peer_id: string | null;
  enabled: number;
  expires_at: number | null;
  last_used_at: number | null;
  created_at: number;
}

export interface AuthenticatedBridgeContext {
  token: OrgBridgeTokenSummary;
  user: AuthUser;
  memberId: string;
}

function mapTokenRow(row: BridgeTokenRow): OrgBridgeTokenSummary {
  const rawScopes = parseJson<string[]>(row.scopes_json ?? "[]", []);
  const scopes: OrgBridgeScope[] = rawScopes
    .map((s) => OrgBridgeScopeSchema.safeParse(s))
    .filter((r): r is { success: true; data: OrgBridgeScope } => r.success)
    .map((r) => r.data);
  return OrgBridgeTokenSummarySchema.parse({
    id: row.id,
    name: row.name,
    tokenPrefix: row.token_prefix,
    projectId: row.project_id ?? null,
    actorMemberId: row.actor_member_id ?? null,
    actorUserId: row.actor_user_id ?? null,
    scopes,
    externalPeerId: row.external_peer_id ?? null,
    enabled: row.enabled === 1,
    expiresAt: row.expires_at ?? null,
    lastUsedAt: row.last_used_at ?? null,
    createdAt: row.created_at,
  });
}

export interface OrgBridgeServiceOptions {
  orcaCommandRunner?: OrcaCommandRunner;
}

/**
 * Authenticated CLI / HTTP / Orca bidirectional bridge service.
 * Issues scoped `gsb_*` bearer tokens (only SHA-256 hash stored; plaintext returned once),
 * strictly enforcing token scope, project boundary, and user/member ACLs (never escalates).
 */
export class OrgBridgeService {
  private readonly orcaRunner: OrcaCommandRunner;

  constructor(
    private readonly db: Database.Database,
    private readonly authService: AuthService,
    private readonly orgSettingsService: OrgSettingsService,
    private readonly memberIdentityService: MemberIdentityService,
    private readonly memberTemplateService: MemberTemplateService,
    private readonly orgMessageBus: OrgMessageBus,
    private readonly producerMemberId: string,
    options: OrgBridgeServiceOptions = {},
  ) {
    this.orcaRunner = options.orcaCommandRunner ?? defaultOrcaCommandRunner;
  }

  private assertCrossProjectEnabled(): void {
    if (!this.orgSettingsService.isFeatureEnabled("org_cross_project_v1")) {
      throw new ServiceError(
        "跨项目与桥接特性开关 (org_cross_project_v1) 当前已关闭",
        403,
        "ORG_CROSS_PROJECT_DISABLED",
      );
    }
  }

  createToken(
    rawInput: unknown,
    creator: AuthUser,
  ): { token: string; summary: OrgBridgeTokenSummary } {
    this.assertCrossProjectEnabled();
    const input = parseWithSchema(CreateOrgBridgeTokenInputSchema, rawInput);
    const id = newId("btok");
    const rawSecret = `gsb_${crypto.randomBytes(24).toString("hex")}`;
    const tokenHash = sha256Hex(rawSecret);
    const tokenPrefix = `${rawSecret.slice(0, 12)}…`;
    const now = Date.now();
    const expiresAt =
      typeof input.expiresInDays === "number" && input.expiresInDays > 0
        ? now + input.expiresInDays * 86_400_000
        : null;
    const actorMemberId =
      input.actorMemberId ??
      this.memberIdentityService.resolveMemberIdForUser(creator, this.producerMemberId);

    this.db
      .prepare(
        `INSERT INTO org_bridge_tokens (
           id, name, token_hash, token_prefix, project_id,
           actor_member_id, actor_user_id, scopes_json, external_peer_id,
           enabled, expires_at, last_used_at, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, NULL, ?)`,
      )
      .run(
        id,
        input.name,
        tokenHash,
        tokenPrefix,
        input.projectId ?? null,
        actorMemberId,
        creator.id,
        stringifyJson(Array.from(new Set(input.scopes))),
        input.externalPeerId ?? null,
        expiresAt,
        now,
      );

    const row = this.db
      .prepare("SELECT * FROM org_bridge_tokens WHERE id = ? LIMIT 1")
      .get(id) as BridgeTokenRow;
    return { token: rawSecret, summary: mapTokenRow(row) };
  }

  listTokens(projectId?: string | null): OrgBridgeTokenSummary[] {
    const rows = (
      projectId
        ? this.db
            .prepare(
              `SELECT * FROM org_bridge_tokens
               WHERE project_id = ? OR project_id IS NULL
               ORDER BY created_at DESC`,
            )
            .all(projectId)
        : this.db.prepare("SELECT * FROM org_bridge_tokens ORDER BY created_at DESC").all()
    ) as BridgeTokenRow[];
    return rows.map(mapTokenRow);
  }

  revokeToken(tokenId: string): void {
    const res = this.db
      .prepare("UPDATE org_bridge_tokens SET enabled = 0 WHERE id = ?")
      .run(tokenId);
    if (res.changes === 0) {
      throw new ServiceError(`Bridge token '${tokenId}' not found`, 404, "BRIDGE_TOKEN_NOT_FOUND");
    }
  }

  authenticateToken(
    rawToken: string,
    requiredScope?: OrgBridgeScope,
    targetProjectId?: string | null,
  ): AuthenticatedBridgeContext {
    this.assertCrossProjectEnabled();
    const cleaned = rawToken.trim();
    if (!cleaned.startsWith("gsb_")) {
      throw new ServiceError("Invalid bridge token format", 401, "BRIDGE_TOKEN_INVALID");
    }
    const tokenHash = sha256Hex(cleaned);
    const row = this.db
      .prepare("SELECT * FROM org_bridge_tokens WHERE token_hash = ? LIMIT 1")
      .get(tokenHash) as BridgeTokenRow | undefined;

    if (!row || row.enabled !== 1) {
      throw new ServiceError("Bridge token invalid or revoked", 401, "BRIDGE_TOKEN_INVALID");
    }
    const now = Date.now();
    if (row.expires_at && row.expires_at <= now) {
      throw new ServiceError("Bridge token expired", 401, "BRIDGE_TOKEN_EXPIRED");
    }

    const summary = mapTokenRow(row);
    if (requiredScope && !summary.scopes.includes(requiredScope)) {
      throw new ServiceError(
        `Bridge token missing required scope '${requiredScope}'`,
        403,
        "BRIDGE_SCOPE_DENIED",
      );
    }
    if (targetProjectId && summary.projectId && summary.projectId !== targetProjectId) {
      throw new ServiceError(
        `Bridge token is scoped to project '${summary.projectId}'`,
        403,
        "BRIDGE_PROJECT_SCOPE_DENIED",
      );
    }

    if (!summary.actorUserId) {
      throw new ServiceError("Bridge token has no bound user", 401, "BRIDGE_USER_MISSING");
    }
    const user = this.authService.getUserById(summary.actorUserId);
    if (!user || !user.isActive) {
      throw new ServiceError("Bridge token owner user inactive", 401, "BRIDGE_USER_INACTIVE");
    }
    if (targetProjectId && !this.authService.canUserAccessProject(user, targetProjectId)) {
      throw new ServiceError("Bridge token owner lacks project access", 403, "FORBIDDEN");
    }

    this.db
      .prepare("UPDATE org_bridge_tokens SET last_used_at = ? WHERE id = ?")
      .run(now, row.id);

    const memberId =
      summary.actorMemberId ??
      this.memberIdentityService.resolveMemberIdForUser(user, this.producerMemberId);
    return { token: summary, user, memberId };
  }

  sendMessage(
    rawInput: OrgBridgeSendInput,
    actor: {
      user: AuthUser;
      memberId: string;
      bridgeToken?: OrgBridgeTokenSummary | null;
    },
  ): { message: OrgMessage; deliveries: OrgDelivery[]; deduplicated: boolean } {
    this.assertCrossProjectEnabled();
    const input = parseWithSchema(OrgBridgeSendInputSchema, rawInput);
    if (actor.bridgeToken?.projectId && actor.bridgeToken.projectId !== input.projectId) {
      throw new ServiceError(
        `Bridge token is scoped to project '${actor.bridgeToken.projectId}'`,
        403,
        "BRIDGE_PROJECT_SCOPE_DENIED",
      );
    }
    if (!this.authService.canUserAccessProject(actor.user, input.projectId)) {
      throw new ServiceError("Project access denied", 403, "FORBIDDEN");
    }

    const projectMembers = this.memberTemplateService.listProjectOrgMembers(input.projectId);
    const resolvedRecipientIds = new Set<string>();
    const mentionTokens: string[] = [];

    for (const rawTarget of input.to ?? []) {
      const cleaned = rawTarget.replace(/^@/, "").trim().toLowerCase();
      if (!cleaned) continue;
      if (cleaned === "all") {
        mentionTokens.push("@all");
        continue;
      }
      const match = projectMembers.find(
        (m) =>
          m.enabled &&
          (m.memberId.toLowerCase() === cleaned ||
            (m.slug && m.slug.toLowerCase() === cleaned) ||
            m.displayName.toLowerCase() === cleaned),
      );
      if (match) {
        resolvedRecipientIds.add(match.memberId);
      } else {
        mentionTokens.push(`@${cleaned}`);
      }
    }

    let threadId = input.threadId ?? null;
    if (!threadId) {
      if (input.workItemId) {
        threadId = this.orgMessageBus.ensureItemThread(
          input.projectId,
          input.workItemId,
          input.subject || "桥接协作线程",
        ).id;
      } else {
        const firstRecipient = Array.from(resolvedRecipientIds)[0];
        const fallbackOwner =
          firstRecipient ??
          projectMembers.find((m) => m.enabled && m.orgRole === "director")?.memberId ??
          actor.memberId;
        threadId = this.orgMessageBus.ensureHomeThread(
          input.projectId,
          fallbackOwner,
          "桥接协作",
        ).id;
      }
    }

    const peer = input.externalPeerId ?? actor.bridgeToken?.externalPeerId ?? null;
    const bodyMd =
      mentionTokens.length > 0 && !input.bodyMd.includes(mentionTokens[0]!)
        ? `${mentionTokens.join(" ")} ${input.bodyMd}`
        : input.bodyMd;

    return this.orgMessageBus.postMessage(
      input.projectId,
      threadId,
      {
        msgType: input.msgType,
        subject: input.subject,
        bodyMd,
        workItemId: input.workItemId,
        replyToMessageId: input.replyToMessageId,
        recipientMemberIds:
          resolvedRecipientIds.size > 0 ? Array.from(resolvedRecipientIds) : undefined,
        idempotencyKey: input.idempotencyKey,
        payload: {
          viaBridge: true,
          externalPeerId: peer,
          bridgeTokenId: actor.bridgeToken?.id ?? null,
        },
      },
      {
        user: actor.user,
        userId: actor.user.id,
        memberId: actor.memberId,
      },
    );
  }

  pollDeliveries(
    rawQuery: unknown,
    actor: {
      user: AuthUser;
      memberId: string;
      bridgeToken?: OrgBridgeTokenSummary | null;
    },
  ): {
    deliveries: Array<{
      deliveryId: string;
      projectId: string;
      threadId: string;
      messageId: string;
      msgType: string;
      subject: string;
      bodyMd: string;
      authorMemberId: string | null;
      status: string;
      reason: string;
      workItemId: string | null;
      createdAt: number;
    }>;
  } {
    this.assertCrossProjectEnabled();
    const query = parseWithSchema(OrgBridgePollQuerySchema, rawQuery ?? {});
    const targetProjectId = query.projectId ?? actor.bridgeToken?.projectId ?? null;
    if (
      actor.bridgeToken?.projectId &&
      targetProjectId &&
      actor.bridgeToken.projectId !== targetProjectId
    ) {
      throw new ServiceError(
        `Bridge token is scoped to project '${actor.bridgeToken.projectId}'`,
        403,
        "BRIDGE_PROJECT_SCOPE_DENIED",
      );
    }

    const clauses: string[] = [
      "(d.recipient_member_id = ? OR d.recipient_user_id = ?)",
    ];
    const params: unknown[] = [actor.memberId, actor.user.id];

    if (targetProjectId) {
      clauses.push("d.project_id = ?");
      params.push(targetProjectId);
    }
    if (!query.includeRead) {
      clauses.push("d.status = 'unread'");
    }
    if (typeof query.since === "number" && query.since > 0) {
      clauses.push("d.created_at > ?");
      params.push(query.since);
    }
    params.push(query.limit);

    const rows = this.db
      .prepare(
        `SELECT d.id AS delivery_id, d.project_id, d.thread_id, d.message_id,
                d.status, d.reason, d.created_at,
                m.msg_type, m.subject, m.body_md, m.author_member_id, m.work_item_id
         FROM org_deliveries d
         INNER JOIN org_messages m ON m.id = d.message_id
         WHERE ${clauses.join(" AND ")}
         ORDER BY d.created_at ASC
         LIMIT ?`,
      )
      .all(...params) as Array<{
      delivery_id: string;
      project_id: string;
      thread_id: string;
      message_id: string;
      status: string;
      reason: string;
      created_at: number;
      msg_type: string;
      subject: string;
      body_md: string;
      author_member_id: string | null;
      work_item_id: string | null;
    }>;

    const allowed = this.authService.getAccessibleProjectIds(actor.user);
    return {
      deliveries: rows
        .filter((r) => !allowed || allowed.has(r.project_id))
        .map((r) => ({
          deliveryId: r.delivery_id,
          projectId: r.project_id,
          threadId: r.thread_id,
          messageId: r.message_id,
          msgType: r.msg_type,
          subject: r.subject ?? "",
          bodyMd: r.body_md ?? "",
          authorMemberId: r.author_member_id ?? null,
          status: r.status,
          reason: r.reason,
          workItemId: r.work_item_id ?? null,
          createdAt: r.created_at,
        })),
    };
  }

  ackDeliveries(
    rawInput: unknown,
    actor: { user: AuthUser; memberId: string },
  ): { updated: number } {
    this.assertCrossProjectEnabled();
    const input = parseWithSchema(OrgBridgeAckInputSchema, rawInput);
    const now = Date.now();
    let updated = 0;
    const stmt = this.db.prepare(
      `UPDATE org_deliveries
       SET status = ?, read_at = COALESCE(read_at, ?),
           acted_at = CASE WHEN ? = 'acted' THEN ? ELSE acted_at END,
           updated_at = ?
       WHERE id = ? AND (recipient_member_id = ? OR recipient_user_id = ?)`,
    );
    for (const id of input.deliveryIds) {
      const res = stmt.run(
        input.status,
        now,
        input.status,
        now,
        now,
        id,
        actor.memberId,
        actor.user.id,
      );
      updated += res.changes;
    }
    return { updated };
  }

  /** Optional Orca CLI relay wrapper (`orca orchestration send`). Cleanly degrades if unavailable. */
  async relayToOrca(input: {
    fromSessionId?: string;
    type?: "question" | "status" | "handoff" | "escalation";
    subject: string;
    body: string;
    to?: string;
  }): Promise<OrcaCommandResult> {
    this.assertCrossProjectEnabled();
    const args = ["orchestration", "send"];
    if (input.fromSessionId?.trim()) {
      args.push("--from", input.fromSessionId.trim());
    }
    if (input.to?.trim()) {
      args.push("--to", input.to.trim());
    }
    args.push("--type", input.type ?? "status");
    args.push("--subject", input.subject.slice(0, 140));
    args.push("--body", input.body.slice(0, 4000));
    return this.orcaRunner(args);
  }
}

export { CreateExternalChannelBindingInputSchema };

import crypto from "node:crypto";
import type Database from "better-sqlite3";
import {
  AutoGroupPolicyModeSchema,
  DEFAULT_MEMBER_RUNTIME_POLICY,
  DEFAULT_RUNTIME_POLICY_MODES,
  DelegationPolicyModeSchema,
  MemberMindCheckpointSchema,
  MemberResidentSessionSchema,
  MemberResidentSessionStatusSchema,
  SummaryCadenceModeSchema,
  TokenEconomyModeSchema,
  resolveMemberRuntimePolicy,
  type AutoGroupPolicyMode,
  type DelegationPolicyMode,
  type MemberMindCheckpoint,
  type MemberResidentSession,
  type MemberResidentSessionStatus,
  type MemberRuntimeTokenPolicy,
  type SummaryCadenceMode,
  type TokenEconomyMode,
} from "@gamestudio/protocol";
import { parseJson } from "../services/json-helpers.js";
import { getOrgScopedTables } from "./org-scope.js";

function newId(prefix: string): string {
  return `${prefix}-${crypto.randomUUID().slice(0, 12)}`;
}

const SECRET_REDACTION_PATTERNS: ReadonlyArray<[RegExp, string]> = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, "[REDACTED_PRIVATE_KEY]"],
  [/\bBearer\s+[A-Za-z0-9._\-]{16,}/gi, "Bearer [REDACTED_TOKEN]"],
  [/\bsk-[A-Za-z0-9_\-]{16,}\b/g, "[REDACTED_API_KEY]"],
  [/\bgh[pousr]_[A-Za-z0-9]{20,}\b/g, "[REDACTED_GH_TOKEN]"],
  [/\bAIza[0-9A-Za-z\-_]{25,}\b/g, "[REDACTED_API_KEY]"],
  [/((?:api[_-]?key|secret|password|token)\s*[:=]\s*["']?)[^\s"',;]{8,}/gi, "$1[REDACTED]"],
];

function redactDeltaSecrets(text: string): string {
  let out = text;
  for (const [pat, repl] of SECRET_REDACTION_PATTERNS) {
    out = out.replace(pat, repl);
  }
  return out;
}

function clampSummaryChars(text: string, maxChars: number): string {
  const limit = Math.max(16, Math.floor(maxChars));
  const compact = text.replace(/\s+/g, " ").trim();
  if (compact.length <= limit) return compact;
  return `${compact.slice(0, Math.max(1, limit - 1))}…`;
}

/** Deterministic SHA-256 hex hash over the three project ledgers (normalizes CRLF to LF). */
export function computeLedgerHash(
  parts:
    | {
        constraintsMd?: string | null;
        stateDigestMd?: string | null;
        repoMapMd?: string | null;
      }
    | ReadonlyArray<string | null | undefined>,
): string {
  const normalized = Array.isArray(parts)
    ? parts.map((p) => String(p ?? "").replace(/\r\n/g, "\n")).join("\n---\n")
    : (() => {
        const obj = parts as {
          constraintsMd?: string | null;
          stateDigestMd?: string | null;
          repoMapMd?: string | null;
        };
        return [
          `CONSTRAINTS:${String(obj.constraintsMd ?? "").replace(/\r\n/g, "\n")}`,
          `STATE_DIGEST:${String(obj.stateDigestMd ?? "").replace(/\r\n/g, "\n")}`,
          `REPO_MAP:${String(obj.repoMapMd ?? "").replace(/\r\n/g, "\n")}`,
        ].join("\n---\n");
      })();
  return crypto.createHash("sha256").update(normalized, "utf8").digest("hex");
}

export interface EffectiveMemberRuntimePolicy extends MemberRuntimeTokenPolicy {
  projectId: string;
  tokenEconomyMode: TokenEconomyMode;
  delegationMode: DelegationPolicyMode;
  autoGroupMode: AutoGroupPolicyMode;
  summaryCadence: SummaryCadenceMode;
  tokenPolicy: MemberRuntimeTokenPolicy;
}

export interface RecordResidentTurnCompletionInput {
  projectId: string;
  memberId: string;
  driverSessionId?: string | null;
  providerId?: string | null;
  modelId?: string | null;
  status?: MemberResidentSessionStatus;
  lastEventCursor?: string | null;
  lastLedgerHash?: string | null;
  turnCount?: number;
  incrementTurnCount?: boolean;
  approxContextTokens?: number;
  latestCheckpointId?: string | null;
  hibernatedAt?: number | null;
  now?: number;
}

export interface CrossThreadDeltaEvent {
  sourceKind: "dm" | "channel" | "home" | "item" | "work_item_event";
  threadId: string | null;
  threadTitle: string;
  eventId: string;
  workItemId: string | null;
  authorMemberId: string | null;
  authorDisplayName: string | null;
  isPrivate: boolean;
  summary: string;
  tag: string;
  createdAt: number;
  cursor: string;
}

export interface CrossThreadDeltaResult {
  events: CrossThreadDeltaEvent[];
  latestCursor: string | null;
  formattedMd: string;
}

export interface CheckpointCompactionDecision {
  shouldCompact: boolean;
  reason: "context_ratio" | "turn_rotation" | null;
  approxContextTokens: number;
  thresholdTokens: number;
  turnCount: number;
  rotationTurns: number;
}

export interface WriteMindCheckpointInput {
  projectId: string;
  memberId: string;
  summaryMd: string;
  coveredUntilCursor?: string | null;
  ledgerHash?: string | null;
  approxTokens?: number;
  /** Reset resident session turn counter and clear driver session id for clean rotation (default: true). */
  markRotating?: boolean;
  now?: number;
}

interface ResidentSessionRow {
  id: string;
  project_id: string;
  member_id: string;
  provider_id: string | null;
  model_id: string | null;
  driver_session_id: string | null;
  status: string;
  last_event_cursor: string | null;
  last_ledger_hash: string | null;
  turn_count: number;
  approx_context_tokens: number;
  latest_checkpoint_id: string | null;
  last_active_at: number;
  hibernated_at: number | null;
  created_at: number;
  updated_at: number;
}

interface MindCheckpointRow {
  id: string;
  project_id: string;
  member_id: string;
  resident_session_id: string;
  checkpoint_seq: number;
  summary_md: string;
  covered_until_cursor: string | null;
  ledger_hash: string | null;
  approx_tokens: number;
  created_at: number;
}

function mapSessionRow(row: ResidentSessionRow): MemberResidentSession {
  return MemberResidentSessionSchema.parse({
    id: row.id,
    projectId: row.project_id,
    memberId: row.member_id,
    providerId: row.provider_id ?? null,
    modelId: row.model_id ?? null,
    driverSessionId: row.driver_session_id ?? null,
    status: MemberResidentSessionStatusSchema.catch("active").parse(row.status),
    lastEventCursor: row.last_event_cursor ?? null,
    lastLedgerHash: row.last_ledger_hash ?? null,
    turnCount: Math.max(0, Math.floor(row.turn_count ?? 0)),
    approxContextTokens: Math.max(0, Math.floor(row.approx_context_tokens ?? 0)),
    latestCheckpointId: row.latest_checkpoint_id ?? null,
    lastActiveAt: Math.max(0, Math.floor(row.last_active_at ?? 0)),
    hibernatedAt: row.hibernated_at !== null && row.hibernated_at !== undefined
      ? Math.max(0, Math.floor(row.hibernated_at))
      : null,
    createdAt: Math.max(0, Math.floor(row.created_at ?? 0)),
    updatedAt: Math.max(0, Math.floor(row.updated_at ?? 0)),
  });
}

function mapCheckpointRow(row: MindCheckpointRow): MemberMindCheckpoint {
  return MemberMindCheckpointSchema.parse({
    id: row.id,
    projectId: row.project_id,
    memberId: row.member_id,
    residentSessionId: row.resident_session_id,
    checkpointSeq: Math.max(1, Math.floor(row.checkpoint_seq ?? 1)),
    summaryMd: row.summary_md ?? "",
    coveredUntilCursor: row.covered_until_cursor ?? null,
    ledgerHash: row.ledger_hash ?? null,
    approxTokens: Math.max(0, Math.floor(row.approx_tokens ?? 0)),
    createdAt: Math.max(0, Math.floor(row.created_at ?? 0)),
  });
}

interface ParsedCursor {
  ts: number;
  msgRowId: number;
  wiRowId: number;
}

function parseCursor(cursor: string | null | undefined): ParsedCursor | null {
  if (!cursor) return null;
  const trimmed = cursor.trim();
  if (!trimmed) return null;
  const parts = trimmed.split(":");
  const ts = Number(parts[0]);
  if (!Number.isFinite(ts) || ts < 0) return null;
  if (parts.length >= 3) {
    const msgRowId = Number(parts[1]);
    const wiRowId = Number(parts[2]);
    return {
      ts: Math.floor(ts),
      msgRowId: Number.isFinite(msgRowId) && msgRowId >= 0 ? Math.floor(msgRowId) : 0,
      wiRowId: Number.isFinite(wiRowId) && wiRowId >= 0 ? Math.floor(wiRowId) : 0,
    };
  }
  return { ts: Math.floor(ts), msgRowId: 0, wiRowId: 0 };
}

function formatCursor(ts: number, msgRowId: number, wiRowId: number): string {
  return `${Math.max(0, Math.floor(ts))}:${Math.max(0, Math.floor(msgRowId))}:${Math.max(0, Math.floor(wiRowId))}`;
}

/**
 * Persists and manages per-(projectId, memberId) logical resident brain sessions,
 * per-project runtime policies (`project_org_configs`), cross-thread cursor deltas,
 * mind checkpoints, and idle hibernation using INTEGER epoch ms timestamps (migration 050).
 */
export class MemberResidentSessionService {
  constructor(private readonly db: Database.Database) {}

  computeLedgerHash(
    parts:
      | {
          constraintsMd?: string | null;
          stateDigestMd?: string | null;
          repoMapMd?: string | null;
        }
      | ReadonlyArray<string | null | undefined>,
  ): string {
    return computeLedgerHash(parts);
  }

  getEffectiveRuntimePolicy(projectId: string): EffectiveMemberRuntimePolicy {
    const t = getOrgScopedTables(projectId);
    const row = t.isGlobal
      ? undefined
      : (this.db
          .prepare(
            `SELECT token_economy_mode, delegation_mode, auto_group_mode, summary_cadence
             FROM project_org_configs
             WHERE project_id = ?
             LIMIT 1`,
          )
          .get(projectId) as
          | {
              token_economy_mode: string | null;
              delegation_mode: string | null;
              auto_group_mode: string | null;
              summary_cadence: string | null;
            }
          | undefined);

    const tokenEconomyMode = TokenEconomyModeSchema.catch(
      DEFAULT_RUNTIME_POLICY_MODES.tokenEconomyMode,
    ).parse(row?.token_economy_mode ?? DEFAULT_RUNTIME_POLICY_MODES.tokenEconomyMode);
    const delegationMode = DelegationPolicyModeSchema.catch(
      DEFAULT_RUNTIME_POLICY_MODES.delegationMode,
    ).parse(row?.delegation_mode ?? DEFAULT_RUNTIME_POLICY_MODES.delegationMode);
    const autoGroupMode = AutoGroupPolicyModeSchema.catch(
      DEFAULT_RUNTIME_POLICY_MODES.autoGroupMode,
    ).parse(row?.auto_group_mode ?? DEFAULT_RUNTIME_POLICY_MODES.autoGroupMode);
    const summaryCadence = SummaryCadenceModeSchema.catch(
      DEFAULT_RUNTIME_POLICY_MODES.summaryCadence,
    ).parse(row?.summary_cadence ?? DEFAULT_RUNTIME_POLICY_MODES.summaryCadence);

    const tokenPolicy = resolveMemberRuntimePolicy(tokenEconomyMode);
    return {
      ...tokenPolicy,
      projectId,
      tokenEconomyMode,
      delegationMode,
      autoGroupMode,
      summaryCadence,
      tokenPolicy,
    };
  }

  getResidentSession(projectId: string, memberId: string): MemberResidentSession | null {
    const t = getOrgScopedTables(projectId);
    const row = this.db
      .prepare(
        `SELECT * FROM ${t.residentSessions}
         WHERE project_id = ? AND member_id = ?
         LIMIT 1`,
      )
      .get(projectId, memberId) as ResidentSessionRow | undefined;
    return row ? mapSessionRow(row) : null;
  }

  getOrCreateResidentSession(
    projectId: string,
    memberId: string,
    now = Date.now(),
  ): MemberResidentSession {
    const t = getOrgScopedTables(projectId);
    const ts = Math.max(0, Math.floor(now));
    return this.db.transaction(() => {
      const existing = this.db
        .prepare(
          `SELECT * FROM ${t.residentSessions}
           WHERE project_id = ? AND member_id = ?
           LIMIT 1`,
        )
        .get(projectId, memberId) as ResidentSessionRow | undefined;
      if (existing) return mapSessionRow(existing);

      const id = newId("mrbs");
      this.db
        .prepare(
          `INSERT OR IGNORE INTO ${t.residentSessions} (
             id, project_id, member_id, status, turn_count, approx_context_tokens,
             last_active_at, created_at, updated_at
           ) VALUES (?, ?, ?, 'active', 0, 0, ?, ?, ?)`,
        )
        .run(id, projectId, memberId, ts, ts, ts);

      const row = this.db
        .prepare(
          `SELECT * FROM ${t.residentSessions}
           WHERE project_id = ? AND member_id = ?
           LIMIT 1`,
        )
        .get(projectId, memberId) as ResidentSessionRow;
      return mapSessionRow(row);
    })();
  }

  recordTurnCompletion(input: RecordResidentTurnCompletionInput): MemberResidentSession {
    const t = getOrgScopedTables(input.projectId);
    const now = Math.max(0, Math.floor(input.now ?? Date.now()));
    return this.db.transaction(() => {
      const current = this.getOrCreateResidentSession(input.projectId, input.memberId, now);
      const nextDriverSessionId =
        input.driverSessionId !== undefined ? input.driverSessionId : current.driverSessionId;
      const nextProviderId =
        input.providerId !== undefined ? input.providerId : current.providerId;
      const nextModelId =
        input.modelId !== undefined ? input.modelId : current.modelId;
      const nextStatus: MemberResidentSessionStatus = input.status ?? "active";
      const nextCursor =
        input.lastEventCursor !== undefined ? input.lastEventCursor : current.lastEventCursor;
      const nextLedgerHash =
        input.lastLedgerHash !== undefined ? input.lastLedgerHash : current.lastLedgerHash;
      const nextTurnCount =
        input.turnCount !== undefined
          ? Math.max(0, Math.floor(input.turnCount))
          : input.incrementTurnCount
            ? current.turnCount + 1
            : current.turnCount;
      const nextApproxTokens =
        input.approxContextTokens !== undefined
          ? Math.max(0, Math.floor(input.approxContextTokens))
          : current.approxContextTokens;
      const nextCheckpointId =
        input.latestCheckpointId !== undefined
          ? input.latestCheckpointId
          : current.latestCheckpointId;
      const nextHibernatedAt =
        input.hibernatedAt !== undefined
          ? input.hibernatedAt
          : nextStatus === "hibernated"
            ? current.hibernatedAt ?? now
            : null;

      this.db
        .prepare(
          `UPDATE ${t.residentSessions}
           SET driver_session_id = ?,
               provider_id = ?,
               model_id = ?,
               status = ?,
               last_event_cursor = ?,
               last_ledger_hash = ?,
               turn_count = ?,
               approx_context_tokens = ?,
               latest_checkpoint_id = ?,
               last_active_at = ?,
               hibernated_at = ?,
               updated_at = ?
           WHERE id = ?`,
        )
        .run(
          nextDriverSessionId,
          nextProviderId,
          nextModelId,
          nextStatus,
          nextCursor,
          nextLedgerHash,
          nextTurnCount,
          nextApproxTokens,
          nextCheckpointId,
          now,
          nextHibernatedAt,
          now,
          current.id,
        );

      const updated = this.db
        .prepare(`SELECT * FROM ${t.residentSessions} WHERE id = ? LIMIT 1`)
        .get(current.id) as ResidentSessionRow;
      return mapSessionRow(updated);
    })();
  }

  private getDirectorMemberIds(projectId: string): Set<string> {
    const t = getOrgScopedTables(projectId);
    const rows = this.db
      .prepare(
        `SELECT member_id FROM ${t.projectMembers}
         WHERE project_id = ? AND enabled = 1 AND org_role = 'director'`,
      )
      .all(projectId) as Array<{ member_id: string }>;
    return new Set(rows.map((r) => r.member_id));
  }

  collectCrossThreadDelta(
    projectId: string,
    memberId: string,
    sinceCursor: string | null,
    excludeThreadId?: string | null,
    opts?: { maxSummaryChars?: number; limit?: number },
  ): CrossThreadDeltaResult {
    const t = getOrgScopedTables(projectId);
    const policy = this.getEffectiveRuntimePolicy(projectId);
    const maxSummaryChars =
      opts?.maxSummaryChars ??
      policy.passByReferenceMaxSummaryChars ??
      DEFAULT_MEMBER_RUNTIME_POLICY.passByReferenceMaxSummaryChars;
    const limit = Math.max(1, Math.min(100, Math.floor(opts?.limit ?? 30)));
    const parsedSince = parseCursor(sinceCursor);
    const directorIds = this.getDirectorMemberIds(projectId);

    const msgParams: unknown[] = [projectId];
    let msgCursorClause = "";
    if (parsedSince) {
      msgCursorClause =
        "AND (om.created_at > ? OR (om.created_at = ? AND om.rowid > ?))";
      msgParams.push(parsedSince.ts, parsedSince.ts, parsedSince.msgRowId);
    }
    if (excludeThreadId) {
      msgCursorClause += " AND om.thread_id <> ?";
      msgParams.push(excludeThreadId);
    }
    msgParams.push(memberId, limit * 3);

    const msgRows = this.db
      .prepare(
        `SELECT om.rowid AS row_id, om.id, om.thread_id, om.msg_type, om.subject, om.body_md,
                om.author_member_id, om.work_item_id, om.created_at,
                ot.kind AS thread_kind, ot.title AS thread_title, ot.owner_member_id AS thread_owner_id,
                ot.is_private, ot.participants_json,
                m.display_name AS author_display_name,
                EXISTS (
                  SELECT 1 FROM ${t.orgDeliveries} od
                  WHERE od.message_id = om.id AND od.recipient_member_id = ?
                ) AS has_delivery
         FROM ${t.orgMessages} om
         INNER JOIN ${t.orgThreads} ot ON ot.id = om.thread_id
         LEFT JOIN members m ON m.id = om.author_member_id
         WHERE om.project_id = ?
           ${msgCursorClause}
         ORDER BY om.created_at ASC, om.rowid ASC
         LIMIT ?`,
      )
      .all(
        memberId,
        ...msgParams.slice(0, -2),
        msgParams[msgParams.length - 1],
      ) as Array<{
      row_id: number;
      id: string;
      thread_id: string;
      msg_type: string;
      subject: string;
      body_md: string;
      author_member_id: string | null;
      work_item_id: string | null;
      created_at: number;
      thread_kind: string;
      thread_title: string;
      thread_owner_id: string | null;
      is_private: number;
      participants_json: string;
      author_display_name: string | null;
      has_delivery: number;
    }>;

    const collected: Array<CrossThreadDeltaEvent & { kind: "msg" | "wi"; rowId: number }> = [];

    for (const row of msgRows) {
      const participants = parseJson<string[]>(row.participants_json ?? "[]", []);
      const isPrivate = row.thread_kind === "dm" || row.is_private === 1;
      const isParticipant =
        participants.includes(memberId) || row.thread_owner_id === memberId;

      // Strict DM / private thread privacy enforcement
      if (isPrivate && !isParticipant) {
        continue;
      }

      const isVisibleNonPrivate =
        isParticipant ||
        row.author_member_id === memberId ||
        row.has_delivery === 1 ||
        (row.thread_kind === "home" &&
          Boolean(row.thread_owner_id && directorIds.has(row.thread_owner_id)));

      if (!isPrivate && !isVisibleNonPrivate) {
        continue;
      }

      const threadTitle =
        row.thread_title?.trim() ||
        (row.thread_kind === "dm"
          ? "私聊"
          : row.thread_kind === "home"
            ? "主管线程"
            : row.thread_kind === "item"
              ? "任务线程"
              : "群聊");
      const rawContent = [row.subject?.trim(), row.body_md?.trim()]
        .filter(Boolean)
        .join(" | ");
      const safeSummary = clampSummaryChars(
        redactDeltaSecrets(rawContent || `[${row.msg_type}]`),
        maxSummaryChars,
      );
      const sourceKind: CrossThreadDeltaEvent["sourceKind"] =
        row.thread_kind === "dm"
          ? "dm"
          : row.thread_kind === "home"
            ? "home"
            : row.thread_kind === "item"
              ? "item"
              : "channel";
      const privNote = isPrivate ? " [PRIVATE_DM_DO_NOT_MEMORIZE]" : "";
      const tag = `[来源: ${sourceKind}/${threadTitle}]${privNote}`;

      collected.push({
        kind: "msg",
        rowId: row.row_id,
        sourceKind,
        threadId: row.thread_id,
        threadTitle,
        eventId: row.id,
        workItemId: row.work_item_id ?? null,
        authorMemberId: row.author_member_id ?? null,
        authorDisplayName: row.author_display_name ?? null,
        isPrivate,
        summary: safeSummary,
        tag,
        createdAt: Math.max(0, Math.floor(row.created_at)),
        cursor: formatCursor(row.created_at, row.row_id, 0),
      });
    }

    if (!t.isGlobal) {
      const wiParams: unknown[] = [projectId, memberId, memberId, memberId, memberId];
      let wiCursorClause = "";
      if (parsedSince) {
        wiCursorClause =
          "AND (wie.created_at > ? OR (wie.created_at = ? AND wie.rowid > ?))";
        wiParams.push(parsedSince.ts, parsedSince.ts, parsedSince.wiRowId);
      }
      wiParams.push(limit * 2);

      const wiRows = this.db
        .prepare(
          `SELECT wie.rowid AS row_id, wie.id, wie.item_id, wie.actor_member_id, wie.kind, wie.body_md, wie.created_at,
                  wi.number AS item_number, wi.title AS item_title,
                  m.display_name AS actor_display_name
           FROM work_item_events wie
           INNER JOIN work_items wi ON wi.id = wie.item_id
           LEFT JOIN members m ON m.id = wie.actor_member_id
           WHERE wi.project_id = ?
             AND (
               wi.owner_member_id = ?
               OR wi.assignee_member_id = ?
               OR wi.needs_you_member_id = ?
               OR EXISTS (
                 SELECT 1 FROM work_item_watchers wiw
                 WHERE wiw.item_id = wi.id AND wiw.member_id = ?
               )
             )
             ${wiCursorClause}
           ORDER BY wie.created_at ASC, wie.rowid ASC
           LIMIT ?`,
        )
        .all(...wiParams) as Array<{
        row_id: number;
        id: string;
        item_id: string;
        actor_member_id: string | null;
        kind: string;
        body_md: string;
        created_at: number;
        item_number: number;
        item_title: string;
        actor_display_name: string | null;
      }>;

      for (const row of wiRows) {
        const label = `item:${row.item_number} ${clampSummaryChars(row.item_title ?? "", 40)}`;
        const safeBody = clampSummaryChars(
          redactDeltaSecrets(row.body_md?.trim() || `${row.kind}`),
          maxSummaryChars,
        );
        collected.push({
          kind: "wi",
          rowId: row.row_id,
          sourceKind: "work_item_event",
          threadId: null,
          threadTitle: label,
          eventId: row.id,
          workItemId: row.item_id,
          authorMemberId: row.actor_member_id ?? null,
          authorDisplayName: row.actor_display_name ?? null,
          isPrivate: false,
          summary: safeBody,
          tag: `[来源: item/${label}]`,
          createdAt: Math.max(0, Math.floor(row.created_at)),
          cursor: formatCursor(row.created_at, 0, row.row_id),
        });
      }
    }

    collected.sort((a, b) => {
      if (a.createdAt !== b.createdAt) return a.createdAt - b.createdAt;
      if (a.kind !== b.kind) return a.kind === "msg" ? -1 : 1;
      return a.rowId - b.rowId;
    });

    const trimmed = collected.slice(0, limit);
    let maxTs = parsedSince?.ts ?? -1;
    let maxMsgRowId = parsedSince?.msgRowId ?? 0;
    let maxWiRowId = parsedSince?.wiRowId ?? 0;
    for (const ev of trimmed) {
      if (ev.createdAt > maxTs) {
        maxTs = ev.createdAt;
        maxMsgRowId = ev.kind === "msg" ? ev.rowId : 0;
        maxWiRowId = ev.kind === "wi" ? ev.rowId : 0;
      } else if (ev.createdAt === maxTs) {
        if (ev.kind === "msg" && ev.rowId > maxMsgRowId) maxMsgRowId = ev.rowId;
        if (ev.kind === "wi" && ev.rowId > maxWiRowId) maxWiRowId = ev.rowId;
      }
    }

    const latestCursor =
      maxTs >= 0 ? formatCursor(maxTs, maxMsgRowId, maxWiRowId) : sinceCursor ?? null;

    const events: CrossThreadDeltaEvent[] = trimmed.map(({ kind: _k, rowId: _r, ...rest }) => rest);
    const formattedMd = events
      .map((ev) => {
        const who = ev.authorDisplayName ?? ev.authorMemberId ?? "系统";
        return `- ${ev.tag} ${who}: ${ev.summary}`;
      })
      .join("\n");

    return {
      events,
      latestCursor,
      formattedMd,
    };
  }

  getLatestProjectEventCursor(projectId: string, memberId: string): string | null {
    const t = getOrgScopedTables(projectId);
    const directorIds = this.getDirectorMemberIds(projectId);
    const msgRows = this.db
      .prepare(
        `SELECT om.rowid AS row_id, om.created_at, om.author_member_id,
                ot.kind AS thread_kind, ot.owner_member_id AS thread_owner_id,
                ot.is_private, ot.participants_json,
                EXISTS (
                  SELECT 1 FROM ${t.orgDeliveries} od
                  WHERE od.message_id = om.id AND od.recipient_member_id = ?
                ) AS has_delivery
         FROM ${t.orgMessages} om
         INNER JOIN ${t.orgThreads} ot ON ot.id = om.thread_id
         WHERE om.project_id = ?
         ORDER BY om.created_at DESC, om.rowid DESC
         LIMIT 50`,
      )
      .all(memberId, projectId) as Array<{
      row_id: number;
      created_at: number;
      author_member_id: string | null;
      thread_kind: string;
      thread_owner_id: string | null;
      is_private: number;
      participants_json: string;
      has_delivery: number;
    }>;

    let maxTs = -1;
    let maxMsgRowId = 0;
    let maxWiRowId = 0;

    for (const row of msgRows) {
      const participants = parseJson<string[]>(row.participants_json ?? "[]", []);
      const isPrivate = row.thread_kind === "dm" || row.is_private === 1;
      const isParticipant =
        participants.includes(memberId) || row.thread_owner_id === memberId;
      if (isPrivate && !isParticipant) continue;
      if (
        !isPrivate &&
        !isParticipant &&
        row.author_member_id !== memberId &&
        row.has_delivery !== 1 &&
        !(row.thread_kind === "home" && row.thread_owner_id && directorIds.has(row.thread_owner_id))
      ) {
        continue;
      }
      if (row.created_at > maxTs) {
        maxTs = row.created_at;
        maxMsgRowId = row.row_id;
      } else if (row.created_at === maxTs && row.row_id > maxMsgRowId) {
        maxMsgRowId = row.row_id;
      }
      break;
    }

    const wiRow = t.isGlobal
      ? undefined
      : (this.db
          .prepare(
            `SELECT wie.rowid AS row_id, wie.created_at
             FROM work_item_events wie
             INNER JOIN work_items wi ON wi.id = wie.item_id
             WHERE wi.project_id = ?
               AND (
                 wi.owner_member_id = ?
                 OR wi.assignee_member_id = ?
                 OR wi.needs_you_member_id = ?
                 OR EXISTS (
                   SELECT 1 FROM work_item_watchers wiw
                   WHERE wiw.item_id = wi.id AND wiw.member_id = ?
                 )
               )
             ORDER BY wie.created_at DESC, wie.rowid DESC
             LIMIT 1`,
          )
          .get(projectId, memberId, memberId, memberId, memberId) as
          | { row_id: number; created_at: number }
          | undefined);

    if (wiRow) {
      if (wiRow.created_at > maxTs) {
        maxTs = wiRow.created_at;
        maxMsgRowId = 0;
        maxWiRowId = wiRow.row_id;
      } else if (wiRow.created_at === maxTs) {
        maxWiRowId = wiRow.row_id;
      }
    }

    return maxTs >= 0 ? formatCursor(maxTs, maxMsgRowId, maxWiRowId) : null;
  }

  shouldCompactCheckpoint(
    session: Pick<MemberResidentSession, "approxContextTokens" | "turnCount">,
    policy: Pick<
      MemberRuntimeTokenPolicy,
      "residentCompactThresholdRatio" | "warmSessionRotationTurns"
    >,
    contextWindowTokens = 128_000,
  ): CheckpointCompactionDecision {
    const windowTokens = Math.max(1024, Math.floor(contextWindowTokens));
    const thresholdTokens = Math.floor(windowTokens * policy.residentCompactThresholdRatio);
    const approxContextTokens = Math.max(0, Math.floor(session.approxContextTokens ?? 0));
    const turnCount = Math.max(0, Math.floor(session.turnCount ?? 0));
    const rotationTurns = Math.max(1, Math.floor(policy.warmSessionRotationTurns));

    if (approxContextTokens >= thresholdTokens) {
      return {
        shouldCompact: true,
        reason: "context_ratio",
        approxContextTokens,
        thresholdTokens,
        turnCount,
        rotationTurns,
      };
    }
    if (turnCount >= rotationTurns) {
      return {
        shouldCompact: true,
        reason: "turn_rotation",
        approxContextTokens,
        thresholdTokens,
        turnCount,
        rotationTurns,
      };
    }
    return {
      shouldCompact: false,
      reason: null,
      approxContextTokens,
      thresholdTokens,
      turnCount,
      rotationTurns,
    };
  }

  writeMindCheckpoint(input: WriteMindCheckpointInput): MemberMindCheckpoint {
    const t = getOrgScopedTables(input.projectId);
    const now = Math.max(0, Math.floor(input.now ?? Date.now()));
    const markRotating = input.markRotating !== false;
    return this.db.transaction(() => {
      const session = this.getOrCreateResidentSession(input.projectId, input.memberId, now);
      const maxRow = this.db
        .prepare(
          `SELECT COALESCE(MAX(checkpoint_seq), 0) AS max_seq
           FROM ${t.mindCheckpoints}
           WHERE project_id = ? AND member_id = ?`,
        )
        .get(input.projectId, input.memberId) as { max_seq: number };
      const checkpointSeq = (maxRow?.max_seq ?? 0) + 1;
      const id = newId("mmcp");
      const approxTokens = Math.max(
        0,
        Math.floor(input.approxTokens ?? Math.ceil((input.summaryMd ?? "").length / 4)),
      );
      const coveredUntilCursor =
        input.coveredUntilCursor !== undefined
          ? input.coveredUntilCursor
          : session.lastEventCursor;
      const ledgerHash =
        input.ledgerHash !== undefined ? input.ledgerHash : session.lastLedgerHash;

      this.db
        .prepare(
          `INSERT INTO ${t.mindCheckpoints} (
             id, project_id, member_id, resident_session_id, checkpoint_seq,
             summary_md, covered_until_cursor, ledger_hash, approx_tokens, created_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          id,
          input.projectId,
          input.memberId,
          session.id,
          checkpointSeq,
          input.summaryMd,
          coveredUntilCursor ?? null,
          ledgerHash ?? null,
          approxTokens,
          now,
        );

      if (markRotating) {
        this.db
          .prepare(
            `UPDATE ${t.residentSessions}
             SET latest_checkpoint_id = ?,
                 status = 'rotating',
                 turn_count = 0,
                 approx_context_tokens = ?,
                 driver_session_id = NULL,
                 last_event_cursor = COALESCE(?, last_event_cursor),
                 last_ledger_hash = COALESCE(?, last_ledger_hash),
                 updated_at = ?
             WHERE id = ?`,
          )
          .run(
            id,
            approxTokens,
            coveredUntilCursor ?? null,
            ledgerHash ?? null,
            now,
            session.id,
          );
      } else {
        this.db
          .prepare(
            `UPDATE ${t.residentSessions}
             SET latest_checkpoint_id = ?,
                 updated_at = ?
             WHERE id = ?`,
          )
          .run(id, now, session.id);
      }

      const row = this.db
        .prepare(`SELECT * FROM ${t.mindCheckpoints} WHERE id = ? LIMIT 1`)
        .get(id) as MindCheckpointRow;
      return mapCheckpointRow(row);
    })();
  }

  getLatestMindCheckpoint(
    projectId: string,
    memberId: string,
  ): MemberMindCheckpoint | null {
    const t = getOrgScopedTables(projectId);
    const row = this.db
      .prepare(
        `SELECT * FROM ${t.mindCheckpoints}
         WHERE project_id = ? AND member_id = ?
         ORDER BY checkpoint_seq DESC
         LIMIT 1`,
      )
      .get(projectId, memberId) as MindCheckpointRow | undefined;
    return row ? mapCheckpointRow(row) : null;
  }

  markSessionHibernated(
    projectId: string,
    memberId: string,
    now = Date.now(),
  ): MemberResidentSession | null {
    const t = getOrgScopedTables(projectId);
    const ts = Math.max(0, Math.floor(now));
    const existing = this.getResidentSession(projectId, memberId);
    if (!existing) return null;
    this.db
      .prepare(
        `UPDATE ${t.residentSessions}
         SET status = 'hibernated',
             hibernated_at = ?,
             updated_at = ?
         WHERE id = ?`,
      )
      .run(ts, ts, existing.id);
    return this.getResidentSession(projectId, memberId);
  }

  hibernateIdleSessions(now = Date.now()): MemberResidentSession[] {
    const ts = Math.max(0, Math.floor(now));
    const hibernated: MemberResidentSession[] = [];
    const tableNames = ["member_resident_sessions", "studio_global_resident_sessions"] as const;

    this.db.transaction(() => {
      for (const tbl of tableNames) {
        const activeRows = this.db
          .prepare(
            `SELECT * FROM ${tbl}
             WHERE status = 'active'
             ORDER BY last_active_at ASC`,
          )
          .all() as ResidentSessionRow[];
        const updateStmt = this.db.prepare(
          `UPDATE ${tbl}
           SET status = 'hibernated',
               hibernated_at = ?,
               updated_at = ?
           WHERE id = ? AND status = 'active'`,
        );
        for (const row of activeRows) {
          const policy = this.getEffectiveRuntimePolicy(row.project_id);
          if (ts - row.last_active_at >= policy.residentIdleHibernateMs) {
            const info = updateStmt.run(ts, ts, row.id);
            if (info.changes > 0) {
              const updated = this.db
                .prepare(`SELECT * FROM ${tbl} WHERE id = ? LIMIT 1`)
                .get(row.id) as ResidentSessionRow | undefined;
              if (updated) {
                hibernated.push(mapSessionRow(updated));
              }
            }
          }
        }
      }
    })();

    return hibernated;
  }
}

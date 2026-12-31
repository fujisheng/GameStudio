import crypto from "node:crypto";
import type Database from "better-sqlite3";
import { z } from "zod";
import {
  AutoGroupPolicyModeSchema,
  BotTurnStatusSchema,
  CreateOrgThreadInputSchema,
  DEFAULT_RUNTIME_POLICY_MODES,
  DelegationPolicyModeSchema,
  DynamicGroupStatusSchema,
  INBOX_UNREAD_REASONS,
  ListOrgThreadsQuerySchema,
  OrgConcludeGroupInputSchema,
  OrgCreateGroupInputSchema,
  OrgDeliveryReasonSchema,
  OrgDeliveryStatusSchema,
  OrgMessageTypeSchema,
  OrgThreadKindSchema,
  OrgThreadSettingsSchema,
  PostOrgMessageInputSchema,
  StructuredMentionSchema,
  SummaryCadenceModeSchema,
  TokenEconomyModeSchema,
  UpdateOrgThreadInputSchema,
  auditCoordinatorBoundary,
  evaluateOrgMessageWake,
  extractMentionsWithOffsets,
  extractStructuredMentionsFromPayload,
  findMarkdownCodeRanges,
  formatCoordinatorBoundaryRejection,
  isBotMemberKind,
  isOffsetInsideRanges,
  resolveBotReplyPolicy,
  resolveMemberRuntimePolicy,
  type AutoGroupPolicyMode,
  type BotReplyPolicy,
  type BotTurnStatus,
  type DelegationPolicyMode,
  type DynamicGroupMeta,
  type DynamicGroupStatus,
  type ListOrgThreadsQuery,
  type MemberRuntimeTokenPolicy,
  type MentionEntityKind,
  type OrgDelivery,
  type OrgDeliveryReason,
  type OrgInboxMessageItem,
  type OrgMessage,
  type OrgThread,
  type OrgThreadKind,
  type OrgThreadSettings,
  type ProjectOrgMember,
  type StructuredMention,
  type SummaryCadenceMode,
  type TokenEconomyMode,
} from "@gamestudio/protocol";
import { getOrgScopedTables } from "./org-scope.js";

export const PostOrgMessageWithMentionsInputSchema = PostOrgMessageInputSchema.extend({
  mentions: z.array(StructuredMentionSchema).max(50).optional(),
});
export type PostOrgMessageWithMentionsInput = z.infer<
  typeof PostOrgMessageWithMentionsInputSchema
>;

export type HydratedOrgMessage = OrgMessage & { mentions?: StructuredMention[] };

interface MentionRow {
  id: string;
  project_id: string;
  message_id: string;
  mention_kind: "member" | "role" | "template" | "all";
  mention_key: string;
  resolved_member_id: string | null;
  created_at: number;
}

function spansOverlap(
  aStart: number,
  aEnd: number,
  bStart: number,
  bEnd: number,
): boolean {
  return aStart < bEnd && aEnd > bStart;
}

function locateMentionInText(
  text: string,
  handle: string,
  codeRanges: ReadonlyArray<{ start: number; end: number }>,
  occupiedSpans: ReadonlyArray<{ start: number; end: number }>,
): { offset: number; length: number } | null {
  if (!text || !handle) return null;
  const hay = text.toLowerCase();
  const needle = handle.toLowerCase();
  let searchFrom = 0;
  while (searchFrom <= hay.length - needle.length) {
    const idx = hay.indexOf(needle, searchFrom);
    if (idx === -1) break;
    const end = idx + needle.length;
    const insideCode = isOffsetInsideRanges(idx, codeRanges);
    const overlaps = occupiedSpans.some((sp) => spansOverlap(idx, end, sp.start, sp.end));
    if (!insideCode && !overlaps) {
      return { offset: idx, length: needle.length };
    }
    searchFrom = idx + 1;
  }
  return null;
}

function stripLeadingAt(raw: string): string {
  return raw.startsWith("@") ? raw.slice(1) : raw;
}
import type { AuthService, AuthUser } from "../auth/auth-service.js";
import {
  assertFound,
  parseJson,
  parseWithSchema,
  ServiceError,
  stringifyJson,
} from "../services/json-helpers.js";
import type { MemberIdentityService } from "./member-identity-service.js";
import type { MemberProfileService } from "./member-profile-service.js";
import type { MemberTemplateService } from "./member-template-service.js";

function newId(prefix: string): string {
  return `${prefix}-${crypto.randomUUID().slice(0, 12)}`;
}

const INBOX_UNREAD_REASON_SET: ReadonlySet<OrgDeliveryReason> = new Set(
  INBOX_UNREAD_REASONS,
);
const INBOX_UNREAD_REASON_PLACEHOLDERS = INBOX_UNREAD_REASONS.map(() => "?").join(", ");

export type DynamicGroupOrgThread = OrgThread & DynamicGroupMeta;

interface ThreadRow {
  id: string;
  project_id: string;
  kind: string;
  title: string;
  description?: string;
  settings_json?: string;
  owner_member_id: string | null;
  work_item_id: string | null;
  is_private: number;
  participants_json: string;
  version: number;
  created_by_member_id: string | null;
  archived_at?: number | null;
  is_dynamic_group?: number | null;
  group_max_messages?: number | null;
  group_max_turns_per_member?: number | null;
  group_status?: string | null;
  mission_id?: string | null;
  concluded_at?: number | null;
  created_at: number;
  updated_at: number;
}

interface MessageRow {
  id: string;
  project_id: string;
  thread_id: string;
  msg_type: string;
  author_member_id: string | null;
  author_user_id: string | null;
  reply_to_message_id: string | null;
  work_item_id: string | null;
  subject: string;
  body_md: string;
  payload_json: string;
  hop_count: number;
  idempotency_key: string | null;
  source_dispatch_message_id?: string | null;
  version: number;
  created_at: number;
}

export type StructuredOrgCardKind =
  | "progress_capsule"
  | "decision_card"
  | "explore_plan_card"
  | "outcome_card"
  | "mission_summary";

export interface PostStructuredCardInput {
  projectId: string;
  threadId?: string | null;
  missionId?: string | null;
  ownerMemberId?: string | null;
  cardKind: StructuredOrgCardKind;
  subject?: string;
  bodyMd: string;
  payload?: Record<string, unknown>;
  workItemId?: string | null;
  replyToMessageId?: string | null;
  authorMemberId?: string | null;
  idempotencyKey?: string | null;
  sourceDispatchMessageId?: string | null;
  onDuplicate?: "update" | "skip";
  createdAt?: number;
}

export interface PostStructuredCardResult {
  threadId: string | null;
  message: OrgMessage | null;
  created: boolean;
  updated: boolean;
  skipped: boolean;
}

export interface StructuredCardPersistedEvent {
  projectId: string;
  threadId: string;
  messageId: string;
  msgType: OrgMessage["msgType"];
  ts: number;
  created: boolean;
  updated: boolean;
}

export interface UpsertStructuredCardOptions {
  onCardPersisted?: (event: StructuredCardPersistedEvent) => void;
}

export interface LegacyDispatchBackfillResult {
  migrated: number;
  skipped: number;
  threadId: string | null;
  directorMemberId: string | null;
}

interface LegacyDispatchMessageRow {
  id: string;
  project_id: string;
  role: string;
  kind: string;
  content_md: string;
  payload_json: string;
  status: string;
  decision_choice: string | null;
  author_user_id: string | null;
  author_member_id: string | null;
  resolved_by_user_id: string | null;
  resolved_by_member_id: string | null;
  created_at: number;
  resolved_at: number | null;
}

function resolveCardMsgType(cardKind: StructuredOrgCardKind): OrgMessage["msgType"] {
  if (cardKind === "progress_capsule") return "status";
  if (cardKind === "decision_card") return "decision";
  return "report";
}

function resolveCardThreadIdInDb(
  db: Database.Database,
  input: Pick<PostStructuredCardInput, "projectId" | "threadId" | "missionId" | "ownerMemberId">,
): string | null {
  if (input.threadId?.trim()) {
    const explicit = db
      .prepare("SELECT id FROM org_threads WHERE id = ? AND project_id = ? LIMIT 1")
      .get(input.threadId.trim(), input.projectId) as { id: string } | undefined;
    if (explicit) return explicit.id;
  }

  let missionOwnerMemberId: string | null = null;
  if (input.missionId?.trim()) {
    const mRow = db
      .prepare(
        `SELECT origin_thread_id, owner_member_id
         FROM supervisor_missions
         WHERE id = ? AND (project_id = ? OR project_id IS NULL)
         LIMIT 1`,
      )
      .get(input.missionId.trim(), input.projectId) as
      | { origin_thread_id: string | null; owner_member_id: string | null }
      | undefined;
    if (mRow?.origin_thread_id?.trim()) {
      const originRow = db
        .prepare("SELECT id FROM org_threads WHERE id = ? AND project_id = ? LIMIT 1")
        .get(mRow.origin_thread_id.trim(), input.projectId) as { id: string } | undefined;
      if (originRow) return originRow.id;
    }
    missionOwnerMemberId = mRow?.owner_member_id?.trim() || null;
  }

  const ensureMemberHomeThread = (memberId: string, defaultTitle: string): string | null => {
    const existingHome = db
      .prepare(
        `SELECT id FROM org_threads
         WHERE project_id = ? AND kind = 'home' AND owner_member_id = ?
         LIMIT 1`,
      )
      .get(input.projectId, memberId) as { id: string } | undefined;
    if (existingHome) return existingHome.id;

    const memberExists = db
      .prepare("SELECT id, display_name FROM members WHERE id = ? LIMIT 1")
      .get(memberId) as { id: string; display_name?: string | null } | undefined;
    if (!memberExists) return null;

    const now = Date.now();
    const title = memberExists.display_name?.trim() || defaultTitle;
    const participantsJson = stringifyJson([memberId]);
    const primaryId = `thread-home-${input.projectId}-${memberId}`;
    db.prepare(
      `INSERT OR IGNORE INTO org_threads (
         id, project_id, kind, title, owner_member_id, work_item_id,
         is_private, participants_json, version, created_by_member_id, created_at, updated_at
       ) VALUES (?, ?, 'home', ?, ?, NULL, 0, ?, 1, ?, ?, ?)`,
    ).run(primaryId, input.projectId, title, memberId, participantsJson, memberId, now, now);
    const createdHome = db
      .prepare(
        `SELECT id FROM org_threads
         WHERE project_id = ? AND kind = 'home' AND owner_member_id = ?
         LIMIT 1`,
      )
      .get(input.projectId, memberId) as { id: string } | undefined;
    return createdHome?.id ?? null;
  };

  const preferredMemberId = input.ownerMemberId?.trim() || missionOwnerMemberId;
  if (preferredMemberId) {
    const resolved = ensureMemberHomeThread(preferredMemberId, "成员对话");
    if (resolved) return resolved;
  }

  const directorRow = db
    .prepare(
      `SELECT pm.member_id, m.display_name
       FROM project_members pm
       INNER JOIN members m ON m.id = pm.member_id
       WHERE pm.project_id = ? AND pm.enabled = 1 AND m.is_active = 1
         AND pm.org_role = 'director' AND m.kind IN ('bot', 'agent')
       LIMIT 1`,
    )
    .get(input.projectId) as { member_id: string; display_name?: string | null } | undefined;
  if (directorRow?.member_id) {
    return ensureMemberHomeThread(
      directorRow.member_id,
      directorRow.display_name?.trim() || "项目总管对话",
    );
  }
  return null;
}

function resolveCardAuthorMemberIdInDb(
  db: Database.Database,
  input: Pick<PostStructuredCardInput, "projectId" | "ownerMemberId" | "authorMemberId">,
  targetThreadId: string,
): string | null {
  if (input.authorMemberId?.trim()) {
    return input.authorMemberId.trim();
  }
  if (input.ownerMemberId?.trim()) {
    const ownerBot = db
      .prepare(
        `SELECT id FROM members
         WHERE id = ? AND kind IN ('bot', 'agent')
         LIMIT 1`,
      )
      .get(input.ownerMemberId.trim()) as { id: string } | undefined;
    if (ownerBot) return ownerBot.id;
  }
  const threadOwner = db
    .prepare(
      `SELECT ot.owner_member_id
       FROM org_threads ot
       INNER JOIN members m ON m.id = ot.owner_member_id
       WHERE ot.id = ? AND ot.owner_member_id IS NOT NULL AND m.kind IN ('bot', 'agent')
       LIMIT 1`,
    )
    .get(targetThreadId) as { owner_member_id: string } | undefined;
  if (threadOwner?.owner_member_id) {
    return threadOwner.owner_member_id;
  }
  const directorRow = db
    .prepare(
      `SELECT pm.member_id
       FROM project_members pm
       INNER JOIN members m ON m.id = pm.member_id
       WHERE pm.project_id = ? AND pm.enabled = 1 AND m.is_active = 1
         AND pm.org_role = 'director' AND m.kind IN ('bot', 'agent')
       LIMIT 1`,
    )
    .get(input.projectId) as { member_id: string } | undefined;
  return directorRow?.member_id ?? null;
}

/**
 * Idempotently inserts or updates a structured rich-media card in an `org_threads` thread
 * WITHOUT creating `org_deliveries`, waking any Bot, or triggering unread inbox storms.
 * Safe to invoke from orchestrator modules (`mcp-handlers.ts`, `projections.ts`).
 */
export function upsertStructuredCardMessageInDb(
  db: Database.Database,
  input: PostStructuredCardInput,
  options?: UpsertStructuredCardOptions,
): PostStructuredCardResult {
  const targetThreadId = resolveCardThreadIdInDb(db, input);
  if (!targetThreadId) {
    return { threadId: null, message: null, created: false, updated: false, skipped: true };
  }
  const resolvedAuthorMemberId = resolveCardAuthorMemberIdInDb(db, input, targetThreadId);

  const msgType = resolveCardMsgType(input.cardKind);
  const idempotencyKey = input.idempotencyKey?.trim() || null;
  const sourceDispatchMsgId = input.sourceDispatchMessageId?.trim() || null;
  const now = input.createdAt !== undefined ? Math.max(0, Math.floor(input.createdAt)) : Date.now();
  const payloadToStore: Record<string, unknown> = {
    ...(input.payload ?? {}),
    cardKind: input.cardKind,
    systemMirrored: true,
    ...(input.missionId?.trim() ? { missionId: input.missionId.trim() } : {}),
    ...(sourceDispatchMsgId ? { sourceDispatchMessageId: sourceDispatchMsgId } : {}),
  };
  const subject = (input.subject ?? "").slice(0, 160);
  const bodyMd = input.bodyMd ?? "";

  const result = db.transaction((): PostStructuredCardResult => {
    let existing: MessageRow | undefined;
    if (idempotencyKey) {
      existing = db
        .prepare(
          `SELECT * FROM org_messages
           WHERE project_id = ? AND idempotency_key = ?
           LIMIT 1`,
        )
        .get(input.projectId, idempotencyKey) as MessageRow | undefined;
    }
    if (!existing && sourceDispatchMsgId) {
      existing = db
        .prepare(
          `SELECT * FROM org_messages
           WHERE source_dispatch_message_id = ?
           LIMIT 1`,
        )
        .get(sourceDispatchMsgId) as MessageRow | undefined;
    }

    if (existing) {
      const dupMode =
        input.onDuplicate ??
        (input.cardKind === "progress_capsule" ||
        input.cardKind === "explore_plan_card" ||
        input.cardKind === "decision_card"
          ? "update"
          : "skip");
      if (dupMode === "skip") {
        return {
          threadId: existing.thread_id,
          message: mapMessageRow(existing),
          created: false,
          updated: false,
          skipped: true,
        };
      }

      const prevPayload = parseJson<Record<string, unknown>>(existing.payload_json, {});
      const mergedPayload: Record<string, unknown> = {
        ...prevPayload,
        ...payloadToStore,
        cardKind: input.cardKind,
        systemMirrored: true,
      };
      let nextSourceId = existing.source_dispatch_message_id ?? null;
      if (!nextSourceId && sourceDispatchMsgId) {
        const taken = db
          .prepare(
            `SELECT id FROM org_messages
             WHERE source_dispatch_message_id = ? AND id <> ?
             LIMIT 1`,
          )
          .get(sourceDispatchMsgId, existing.id) as { id: string } | undefined;
        if (!taken) {
          nextSourceId = sourceDispatchMsgId;
        }
      }

      db.prepare(
        `UPDATE org_messages
         SET msg_type = ?,
             author_member_id = COALESCE(author_member_id, ?),
             reply_to_message_id = COALESCE(reply_to_message_id, ?),
             subject = ?,
             body_md = ?,
             payload_json = ?,
             work_item_id = COALESCE(?, work_item_id),
             source_dispatch_message_id = ?,
             version = version + 1
         WHERE id = ?`,
      ).run(
        msgType,
        resolvedAuthorMemberId,
        input.replyToMessageId?.trim() || null,
        subject || existing.subject,
        bodyMd,
        stringifyJson(mergedPayload),
        input.workItemId ?? null,
        nextSourceId,
        existing.id,
      );
      db.prepare(
        `UPDATE org_threads
         SET version = version + 1,
             updated_at = MAX(updated_at, ?)
         WHERE id = ?`,
      ).run(now, existing.thread_id);

      const updatedRow = db
        .prepare("SELECT * FROM org_messages WHERE id = ? LIMIT 1")
        .get(existing.id) as MessageRow;
      return {
        threadId: existing.thread_id,
        message: mapMessageRow(updatedRow),
        created: false,
        updated: true,
        skipped: false,
      };
    }

    const messageId = newId("omsg");
    db.prepare(
      `INSERT INTO org_messages (
         id, project_id, thread_id, msg_type, author_member_id, author_user_id,
         reply_to_message_id, work_item_id, subject, body_md, payload_json,
         hop_count, idempotency_key, source_dispatch_message_id, version, created_at
       ) VALUES (?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, 0, ?, ?, 1, ?)`,
    ).run(
      messageId,
      input.projectId,
      targetThreadId,
      msgType,
      resolvedAuthorMemberId,
      input.replyToMessageId?.trim() || null,
      input.workItemId ?? null,
      subject,
      bodyMd,
      stringifyJson(payloadToStore),
      idempotencyKey,
      sourceDispatchMsgId,
      now,
    );
    db.prepare(
      `UPDATE org_threads
       SET version = version + 1,
           updated_at = MAX(updated_at, ?)
       WHERE id = ?`,
    ).run(now, targetThreadId);

    const insertedRow = db
      .prepare("SELECT * FROM org_messages WHERE id = ? LIMIT 1")
      .get(messageId) as MessageRow;
    return {
      threadId: targetThreadId,
      message: mapMessageRow(insertedRow),
      created: true,
      updated: false,
      skipped: false,
    };
  })();

  if (result.message && result.threadId && (result.created || result.updated)) {
    try {
      options?.onCardPersisted?.({
        projectId: input.projectId,
        threadId: result.threadId,
        messageId: result.message.id,
        msgType: result.message.msgType,
        ts: result.updated ? now : result.message.createdAt,
        created: result.created,
        updated: result.updated,
      });
    } catch {
      // Non-fatal: never fail card persistence because of a listener error
    }
  }
  return result;
}

interface DeliveryRow {
  id: string;
  project_id: string;
  thread_id: string;
  message_id: string;
  recipient_member_id: string;
  recipient_user_id: string | null;
  reason: string;
  wake_requested: number;
  status: string;
  held_reason: string | null;
  read_at: number | null;
  acted_at: number | null;
  version: number;
  created_at: number;
  updated_at: number;
}

function parseThreadSettings(raw?: string | null): OrgThreadSettings {
  const parsed = parseJson<Record<string, unknown>>(raw ?? "{}", {});
  const result = OrgThreadSettingsSchema.safeParse(parsed);
  return result.success ? result.data : OrgThreadSettingsSchema.parse({});
}

function mapThreadRow(row: ThreadRow): DynamicGroupOrgThread {
  return {
    id: row.id,
    projectId: row.project_id,
    kind: OrgThreadKindSchema.catch("channel").parse(row.kind),
    title: row.title ?? "",
    description: row.description ?? "",
    settings: parseThreadSettings(row.settings_json),
    ownerMemberId: row.owner_member_id ?? null,
    workItemId: row.work_item_id ?? null,
    isPrivate: row.is_private === 1,
    participants: parseJson<string[]>(row.participants_json, []),
    version: Math.max(1, row.version ?? 1),
    createdByMemberId: row.created_by_member_id ?? null,
    archivedAt: row.archived_at ?? null,
    isDynamicGroup: row.is_dynamic_group === 1,
    groupMaxMessages:
      typeof row.group_max_messages === "number" && row.group_max_messages > 0
        ? row.group_max_messages
        : null,
    groupMaxTurnsPerMember:
      typeof row.group_max_turns_per_member === "number" && row.group_max_turns_per_member > 0
        ? row.group_max_turns_per_member
        : null,
    groupStatus: DynamicGroupStatusSchema.catch("active").parse(row.group_status ?? "active"),
    missionId: row.mission_id ?? null,
    concludedAt: typeof row.concluded_at === "number" ? row.concluded_at : null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function truncateSummaryRef(raw: string, maxChars: number): string {
  const limit = Math.max(1, Math.min(300, maxChars));
  const clean = raw.trim();
  return clean.length > limit ? `${clean.slice(0, limit - 1)}…` : clean;
}

function mapMessageRow(row: MessageRow): OrgMessage {
  return {
    id: row.id,
    projectId: row.project_id,
    threadId: row.thread_id,
    msgType: OrgMessageTypeSchema.catch("chat").parse(row.msg_type),
    authorMemberId: row.author_member_id ?? null,
    authorUserId: row.author_user_id ?? null,
    replyToMessageId: row.reply_to_message_id ?? null,
    workItemId: row.work_item_id ?? null,
    subject: row.subject ?? "",
    bodyMd: row.body_md ?? "",
    payload: parseJson<Record<string, unknown>>(row.payload_json, {}),
    hopCount: row.hop_count ?? 0,
    idempotencyKey: row.idempotency_key ?? null,
    version: Math.max(1, row.version ?? 1),
    createdAt: row.created_at,
  };
}

function mapDeliveryRow(row: DeliveryRow): OrgDelivery {
  return {
    id: row.id,
    projectId: row.project_id,
    threadId: row.thread_id,
    messageId: row.message_id,
    recipientMemberId: row.recipient_member_id,
    recipientUserId: row.recipient_user_id ?? null,
    reason: OrgDeliveryReasonSchema.catch("direct").parse(row.reason),
    wakeRequested: row.wake_requested === 1,
    status: OrgDeliveryStatusSchema.catch("unread").parse(row.status),
    heldReason: row.held_reason ?? null,
    readAt: row.read_at ?? null,
    actedAt: row.acted_at ?? null,
    version: Math.max(1, row.version ?? 1),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export interface OrgMessageBusActor {
  userId?: string | null;
  memberId?: string | null;
  user?: AuthUser | null;
  isBot?: boolean;
  isSystem?: boolean;
}

export interface OrgMessageBusOptions {
  onProjectMessageCreated?: (
    projectId: string,
    payload: { threadId: string; messageId: string; msgType: string; ts: number },
  ) => void;
  onUserMessageCreated?: (
    userId: string,
    payload: { projectId: string; threadId: string; messageId: string; msgType: string; ts: number },
  ) => void;
  onProjectMessageUpdated?: (
    projectId: string,
    payload: { threadId: string; messageId: string; msgType: string; ts: number },
  ) => void;
  onUserMessageUpdated?: (
    userId: string,
    payload: { projectId: string; threadId: string; messageId: string; msgType: string; ts: number },
  ) => void;
  onInboxUpdated?: (userId: string) => void;
  onBotWakeRequested?: (payload: {
    projectId: string;
    threadId: string;
    messageId: string;
    deliveryId?: string | null;
    recipientMemberId: string;
    msgType: string;
    hopCount?: number;
    authorMemberId?: string | null;
    authorUserId?: string | null;
    workItemId?: string | null;
    isPrivateThread?: boolean;
    senderKind?: "human" | "bot" | "agent" | "pipeline";
  }) => void;
  onMessageCommitted?: (payload: {
    projectId: string;
    threadId: string;
    message: OrgMessage;
    deliveries: OrgDelivery[];
    isPrivateThread: boolean;
  }) => void;
}

export interface OrgMessageBusPhase2Hooks {
  checkMessageGuardrails?: (input: {
    projectId: string;
    threadId: string;
    senderKind: "human" | "bot" | "agent" | "pipeline";
    msgType: OrgMessage["msgType"];
    bodyMd: string;
    hopCount: number;
    replyPolicy?: BotReplyPolicy | null;
    threadKind?: string | null;
  }) => {
    action: "allow" | "suppress_ack" | "hold_and_escalate";
    heldReason: string | null;
    detail?: Record<string, unknown>;
  };
  getLatestBotHopInThread?: (projectId: string, threadId: string) => number;
  recordGuardrailEvent?: (input: {
    projectId: string;
    memberId?: string | null;
    threadId?: string | null;
    messageId?: string | null;
    workItemId?: string | null;
    guardrailCode: string;
    severity?: "info" | "warning" | "critical";
    summary: string;
    detail?: Record<string, unknown>;
  }) => void;
  findNearestHumanEscalationTarget?: (projectId: string, fromMemberId: string) => string | null;
}

/**
 * Org message bus with server-enforced wake matrix, `@` mention resolution,
 * private DM ACL enforcement, coordinator boundary auditing, optimistic versioning,
 * Phase 2 anti-loop/hop guardrails, and per-user realtime delivery notifications via `broadcastToUser`.
 */
export class OrgMessageBus {
  private phase2Hooks: OrgMessageBusPhase2Hooks | null = null;

  constructor(
    private readonly db: Database.Database,
    private readonly authService: AuthService,
    private readonly memberIdentityService: MemberIdentityService,
    private readonly memberTemplateService: MemberTemplateService,
    private readonly memberProfileService: MemberProfileService,
    private readonly options: OrgMessageBusOptions = {},
  ) {}

  setPhase2Hooks(hooks: OrgMessageBusPhase2Hooks | null): void {
    this.phase2Hooks = hooks;
  }

  private isProjectOwnerOrAdmin(projectId: string, actor: OrgMessageBusActor): boolean {
    if (actor.isSystem) return true;
    if (actor.user?.role === "admin") return true;
    if (actor.memberId) {
      const t = getOrgScopedTables(projectId);
      const pm = this.db
        .prepare(
          `SELECT org_role FROM ${t.projectMembers}
           WHERE project_id = ? AND member_id = ? AND enabled = 1
           LIMIT 1`,
        )
        .get(projectId, actor.memberId) as { org_role?: string } | undefined;
      if (pm?.org_role === "owner") return true;
    }
    return false;
  }

  private canViewThread(thread: OrgThread, actor: OrgMessageBusActor): boolean {
    if (!thread.isPrivate && thread.kind !== "dm") {
      return true;
    }
    if (actor.isSystem) {
      return true;
    }
    if (actor.memberId && thread.participants.includes(actor.memberId)) {
      return true;
    }
    if (actor.memberId && thread.ownerMemberId === actor.memberId) {
      return true;
    }
    // 1v1 DM threads are strictly isolated to participants (even against admins)
    if (thread.kind !== "dm" && this.isProjectOwnerOrAdmin(thread.projectId, actor)) {
      return true;
    }
    return false;
  }

  private canManageThread(thread: OrgThread, actor: OrgMessageBusActor): boolean {
    if (thread.isPrivate || thread.kind === "dm") {
      return this.canViewThread(thread, actor);
    }
    if (this.isProjectOwnerOrAdmin(thread.projectId, actor)) {
      return true;
    }
    if (actor.memberId && thread.participants.includes(actor.memberId)) {
      return true;
    }
    if (
      actor.memberId &&
      (thread.createdByMemberId === actor.memberId || thread.ownerMemberId === actor.memberId)
    ) {
      return true;
    }
    return false;
  }

  private getActiveTurnStatusMap(projectId: string, threadIds: string[]): Map<string, BotTurnStatus> {
    const result = new Map<string, BotTurnStatus>();
    if (threadIds.length === 0) return result;
    const t = getOrgScopedTables(projectId);
    const chunkSize = 200;
    for (let i = 0; i < threadIds.length; i += chunkSize) {
      const chunk = threadIds.slice(i, i + chunkSize);
      const placeholders = chunk.map(() => "?").join(", ");
      const rows = this.db
        .prepare(
          `SELECT thread_id, status
           FROM ${t.botTurns}
           WHERE project_id = ? AND thread_id IN (${placeholders})
           ORDER BY CASE status WHEN 'running' THEN 0 WHEN 'queued' THEN 1 ELSE 2 END ASC,
                    updated_at DESC, created_at DESC, rowid DESC`,
        )
        .all(projectId, ...chunk) as Array<{ thread_id: string | null; status: string }>;
      for (const row of rows) {
        if (!row.thread_id || result.has(row.thread_id)) continue;
        const parsed = BotTurnStatusSchema.safeParse(row.status);
        if (parsed.success) {
          result.set(row.thread_id, parsed.data);
        }
      }
    }
    return result;
  }

  private attachActiveTurnStatus(projectId: string, thread: OrgThread): OrgThread {
    const activeTurnMap = this.getActiveTurnStatusMap(projectId, [thread.id]);
    return {
      ...thread,
      activeTurnStatus: activeTurnMap.get(thread.id) ?? null,
    };
  }

  private loadThreadRowOrThrow(projectId: string, threadId: string): ThreadRow {
    const t = getOrgScopedTables(projectId);
    return assertFound(
      this.db
        .prepare(`SELECT * FROM ${t.orgThreads} WHERE id = ? AND project_id = ? LIMIT 1`)
        .get(threadId, projectId) as ThreadRow | undefined,
      `Thread '${threadId}' not found`,
      "THREAD_NOT_FOUND",
    );
  }

  private hydrateMessages(messages: OrgMessage[]): HydratedOrgMessage[] {
    if (messages.length === 0) return [];

    // 1. Batch query org_mentions / studio_global_org_mentions per scope (no N+1)
    const projectMessageIds: string[] = [];
    const globalMessageIds: string[] = [];
    const seenIds = new Set<string>();
    for (const m of messages) {
      if (seenIds.has(m.id)) continue;
      seenIds.add(m.id);
      if (getOrgScopedTables(m.projectId).isGlobal) globalMessageIds.push(m.id);
      else projectMessageIds.push(m.id);
    }
    const mentionRowsByMsg = new Map<string, MentionRow[]>();
    const chunkSize = 500;
    const loadMentions = (tableName: string, ids: string[]) => {
      for (let i = 0; i < ids.length; i += chunkSize) {
        const chunk = ids.slice(i, i + chunkSize);
        const placeholders = chunk.map(() => "?").join(", ");
        const rows = this.db
          .prepare(
            `SELECT id, project_id, message_id, mention_kind, mention_key, resolved_member_id, created_at
             FROM ${tableName}
             WHERE message_id IN (${placeholders})
             ORDER BY created_at ASC, rowid ASC`,
          )
          .all(...chunk) as MentionRow[];
        for (const row of rows) {
          const list = mentionRowsByMsg.get(row.message_id);
          if (list) list.push(row);
          else mentionRowsByMsg.set(row.message_id, [row]);
        }
      }
    };
    loadMentions("org_mentions", projectMessageIds);
    loadMentions("studio_global_org_mentions", globalMessageIds);

    // 2. Collect author + mentioned member IDs in ONE summary lookup
    const memberIdSet = new Set<string>();
    const payloadMentionsByMsg = new Map<string, StructuredMention[]>();
    for (const m of messages) {
      if (m.authorMemberId) memberIdSet.add(m.authorMemberId);
      const pMentions = extractStructuredMentionsFromPayload(m.payload);
      payloadMentionsByMsg.set(m.id, pMentions);
      for (const sm of pMentions) {
        if (sm.kind === "member" && sm.id) {
          memberIdSet.add(sm.id);
        }
      }
      for (const mr of mentionRowsByMsg.get(m.id) ?? []) {
        if (mr.resolved_member_id) {
          memberIdSet.add(mr.resolved_member_id);
        }
      }
    }

    const summaries = this.memberIdentityService.getMemberSummariesByIds(
      Array.from(memberIdSet),
    );
    const missingAuthorUserIds = Array.from(
      new Set(
        messages
          .filter((m) => (!m.authorMemberId || !summaries.has(m.authorMemberId)) && m.authorUserId)
          .map((m) => m.authorUserId!)
          .filter(Boolean),
      ),
    );
    const userDisplayById = new Map<string, string>();
    for (let i = 0; i < missingAuthorUserIds.length; i += chunkSize) {
      const chunk = missingAuthorUserIds.slice(i, i + chunkSize);
      const placeholders = chunk.map(() => "?").join(", ");
      const userRows = this.db
        .prepare(
          `SELECT id, display_name, username FROM users WHERE id IN (${placeholders})`,
        )
        .all(...chunk) as Array<{ id: string; display_name: string | null; username: string }>;
      for (const u of userRows) {
        const label = u.display_name?.trim() || u.username;
        if (label) userDisplayById.set(u.id, label);
      }
    }

    return messages.map((m) => {
      const author = m.authorMemberId ? summaries.get(m.authorMemberId) : undefined;
      const legacyRole =
        typeof m.payload?.legacyRole === "string"
          ? m.payload.legacyRole.trim().toLowerCase()
          : null;
      const inferredAuthorMeta: {
        authorDisplayName?: string;
        authorKind?: "human" | "bot" | "agent" | "pipeline";
      } = author
        ? { authorDisplayName: author.displayName, authorKind: author.kind }
        : m.authorUserId || legacyRole === "user"
          ? {
              authorKind: "human",
              ...(m.authorUserId && userDisplayById.has(m.authorUserId)
                ? { authorDisplayName: userDisplayById.get(m.authorUserId)! }
                : {}),
            }
          : legacyRole === "dispatcher"
            ? { authorKind: "bot" }
            : {};
      const codeRanges = findMarkdownCodeRanges(m.bodyMd);
      const occupiedSpans: Array<{ start: number; end: number }> = [];
      const hydrated: StructuredMention[] = [];
      const coveredKeys = new Set<string>();

      for (const sm of payloadMentionsByMsg.get(m.id) ?? []) {
        const memberSummary = sm.kind === "member" ? summaries.get(sm.id) : undefined;
        let offset = sm.offset;
        let length = sm.length;
        if (
          offset !== undefined &&
          length !== undefined &&
          offset >= 0 &&
          offset + length <= m.bodyMd.length &&
          !isOffsetInsideRanges(offset, codeRanges)
        ) {
          occupiedSpans.push({ start: offset, end: offset + length });
        } else {
          const located = locateMentionInText(m.bodyMd, sm.handle, codeRanges, occupiedSpans);
          if (located) {
            offset = located.offset;
            length = located.length;
            occupiedSpans.push({ start: located.offset, end: located.offset + located.length });
          } else {
            offset = undefined;
            length = undefined;
          }
        }
        const entry: StructuredMention = {
          id: sm.id,
          kind: sm.kind,
          handle: sm.handle,
          displayLabel: memberSummary?.displayName || sm.displayLabel,
          ...(offset !== undefined && length !== undefined ? { offset, length } : {}),
        };
        hydrated.push(entry);
        coveredKeys.add(`${entry.kind}:${entry.id.toLowerCase()}`);
        coveredKeys.add(`${entry.kind}:${stripLeadingAt(entry.handle).toLowerCase()}`);
      }

      for (const mr of mentionRowsByMsg.get(m.id) ?? []) {
        const mappedKind: MentionEntityKind =
          mr.mention_kind === "all"
            ? "all"
            : mr.mention_kind === "role" || mr.mention_kind === "template"
              ? "role"
              : "member";
        const resolvedId = mr.resolved_member_id ?? mr.mention_key;
        const handle =
          mr.mention_kind === "all"
            ? "@all"
            : mr.mention_kind === "role"
              ? `@role:${mr.mention_key}`
              : mr.mention_kind === "template"
                ? `@template:${mr.mention_key}`
                : `@${mr.mention_key}`;
        const keyById = `${mappedKind}:${resolvedId.toLowerCase()}`;
        const keyByHandle = `${mappedKind}:${stripLeadingAt(handle).toLowerCase()}`;
        const keyByMentionKey = `${mappedKind}:${mr.mention_key.toLowerCase()}`;
        if (
          coveredKeys.has(keyById) ||
          coveredKeys.has(keyByHandle) ||
          coveredKeys.has(keyByMentionKey)
        ) {
          continue;
        }
        const memberSummary =
          mr.resolved_member_id ? summaries.get(mr.resolved_member_id) : undefined;
        let located = locateMentionInText(m.bodyMd, handle, codeRanges, occupiedSpans);
        if (!located && mr.mention_kind === "all") {
          located = locateMentionInText(m.bodyMd, "@所有人", codeRanges, occupiedSpans);
        }
        if (located) {
          occupiedSpans.push({ start: located.offset, end: located.offset + located.length });
        }
        hydrated.push({
          id: resolvedId,
          kind: mappedKind,
          handle,
          displayLabel:
            memberSummary?.displayName ||
            (mr.mention_kind === "all" ? "所有人" : mr.mention_key),
          ...(located ? { offset: located.offset, length: located.length } : {}),
        });
        coveredKeys.add(keyById);
        coveredKeys.add(keyByHandle);
        coveredKeys.add(keyByMentionKey);
      }

      return {
        ...m,
        ...inferredAuthorMeta,
        mentions: hydrated,
      };
    });
  }

  ensureHomeThread(projectId: string, memberId: string, title?: string): OrgThread {
    const t = getOrgScopedTables(projectId);
    const findExisting = () =>
      this.db
        .prepare(
          `SELECT * FROM ${t.orgThreads}
           WHERE project_id = ? AND kind = 'home' AND owner_member_id = ?
           LIMIT 1`,
        )
        .get(projectId, memberId) as ThreadRow | undefined;

    const existing = findExisting();
    if (existing) {
      return mapThreadRow(existing);
    }

    const now = Date.now();
    const insertStmt = this.db.prepare(
      `INSERT OR IGNORE INTO ${t.orgThreads} (
         id, project_id, kind, title, owner_member_id, work_item_id,
         is_private, participants_json, version, created_by_member_id, created_at, updated_at
       ) VALUES (?, ?, 'home', ?, ?, NULL, 0, ?, 1, ?, ?, ?)`,
    );
    const threadTitle = title?.trim() || "成员对话";
    const participantsJson = stringifyJson([memberId]);

    const primaryId = `thread-home-${projectId}-${memberId}`;
    insertStmt.run(primaryId, projectId, threadTitle, memberId, participantsJson, memberId, now, now);

    let row = findExisting();
    if (!row) {
      const fallbackId = `thread-home-${projectId}-${memberId}-${crypto.randomUUID().slice(0, 8)}`;
      insertStmt.run(
        fallbackId,
        projectId,
        threadTitle,
        memberId,
        participantsJson,
        memberId,
        now,
        now,
      );
      row = findExisting();
    }
    if (!row) {
      throw new ServiceError(
        `Failed to create home thread for member '${memberId}' in project '${projectId}'`,
        500,
        "HOME_THREAD_CREATE_FAILED",
      );
    }
    return mapThreadRow(row);
  }

  ensureItemThread(
    projectId: string,
    workItemId: string,
    title?: string,
    opts?: { participants?: string[]; description?: string; createdByMemberId?: string | null },
  ): OrgThread {
    const existing = this.db
      .prepare(
        `SELECT * FROM org_threads
         WHERE project_id = ? AND kind = 'item' AND work_item_id = ?
         LIMIT 1`,
      )
      .get(projectId, workItemId) as ThreadRow | undefined;
    if (existing) {
      return mapThreadRow(existing);
    }
    const id = `thread-item-${workItemId}`;
    const now = Date.now();
    const participants = Array.from(new Set(opts?.participants ?? []));
    this.db
      .prepare(
        `INSERT OR IGNORE INTO org_threads (
           id, project_id, kind, title, description, settings_json, owner_member_id, work_item_id,
           is_private, participants_json, version, created_by_member_id, archived_at, created_at, updated_at
         ) VALUES (?, ?, 'item', ?, ?, '{}', NULL, ?, 0, ?, 1, ?, NULL, ?, ?)`,
      )
      .run(
        id,
        projectId,
        title?.trim() || "任务讨论",
        opts?.description ?? "",
        workItemId,
        stringifyJson(participants),
        opts?.createdByMemberId ?? null,
        now,
        now,
      );

    const row = this.db
      .prepare(
        `SELECT * FROM org_threads
         WHERE project_id = ? AND kind = 'item' AND work_item_id = ?
         LIMIT 1`,
      )
      .get(projectId, workItemId) as ThreadRow;
    return mapThreadRow(row);
  }

  createThread(projectId: string, input: unknown, actor: OrgMessageBusActor): OrgThread {
    const data = parseWithSchema(CreateOrgThreadInputSchema, input, "INVALID_THREAD_INPUT");
    if (data.kind === "home" && data.ownerMemberId) {
      return this.attachActiveTurnStatus(
        projectId,
        this.ensureHomeThread(projectId, data.ownerMemberId, data.title),
      );
    }
    if (data.kind === "item" && data.workItemId) {
      return this.attachActiveTurnStatus(
        projectId,
        this.ensureItemThread(projectId, data.workItemId, data.title, {
          participants: data.participants,
          description: data.description,
          createdByMemberId: actor.memberId ?? null,
        }),
      );
    }

    const t = getOrgScopedTables(projectId);
    const participants = new Set<string>(data.participants);
    if (actor.memberId) participants.add(actor.memberId);
    const isPrivate = data.kind === "dm" ? true : Boolean(data.isPrivate);
    const settings = OrgThreadSettingsSchema.parse(data.settings ?? {});
    const description = data.description ?? "";
    const now = Date.now();
    const id = newId("othread");

    this.db
      .prepare(
        `INSERT INTO ${t.orgThreads} (
           id, project_id, kind, title, description, settings_json, owner_member_id, work_item_id,
           is_private, participants_json, version, created_by_member_id, archived_at, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, NULL, ?, ?)`,
      )
      .run(
        id,
        projectId,
        data.kind,
        data.title || (data.kind === "dm" ? "私信" : "频道讨论"),
        description,
        stringifyJson(settings),
        data.ownerMemberId ?? null,
        data.workItemId ?? null,
        isPrivate ? 1 : 0,
        stringifyJson(Array.from(participants)),
        actor.memberId ?? null,
        now,
        now,
      );

    return {
      ...mapThreadRow(
        this.db.prepare(`SELECT * FROM ${t.orgThreads} WHERE id = ? LIMIT 1`).get(id) as ThreadRow,
      ),
      activeTurnStatus: null,
    };
  }

  listThreads(
    projectId: string,
    actor: OrgMessageBusActor,
    rawQuery?: Partial<ListOrgThreadsQuery>,
  ): OrgThread[] {
    const t = getOrgScopedTables(projectId);
    const query = parseWithSchema(ListOrgThreadsQuerySchema, rawQuery ?? {}, "INVALID_THREADS_QUERY");
    const rows = (
      query.includeArchived
        ? this.db
            .prepare(
              `SELECT * FROM ${t.orgThreads}
               WHERE project_id = ?
               ORDER BY updated_at DESC`,
            )
            .all(projectId)
        : this.db
            .prepare(
              `SELECT * FROM ${t.orgThreads}
               WHERE project_id = ? AND archived_at IS NULL
               ORDER BY updated_at DESC`,
            )
            .all(projectId)
    ) as ThreadRow[];

    const allowedKinds: Set<OrgThreadKind> | null =
      query.kinds && query.kinds.length > 0
        ? new Set(query.kinds)
        : query.memberId
          ? new Set<OrgThreadKind>(["dm", "item"])
          : null;

    const memberId = query.memberId;
    const memberWorkItemIds = new Set<string>();
    const memberActivityThreadIds = new Set<string>();
    if (!t.isGlobal && memberId && (!allowedKinds || allowedKinds.has("item"))) {
      const wiRows = this.db
        .prepare(
          `SELECT id FROM work_items
           WHERE project_id = ?
             AND (
               owner_member_id = ?
               OR assignee_member_id = ?
               OR reviewer_member_id = ?
               OR needs_you_member_id = ?
               OR id IN (SELECT item_id FROM work_item_watchers WHERE member_id = ?)
             )`,
        )
        .all(projectId, memberId, memberId, memberId, memberId, memberId) as Array<{ id: string }>;
      for (const r of wiRows) memberWorkItemIds.add(r.id);

      const actRows = this.db
        .prepare(
          `SELECT DISTINCT thread_id FROM ${t.orgMessages}
           WHERE project_id = ? AND author_member_id = ?
           UNION
           SELECT DISTINCT thread_id FROM ${t.orgDeliveries}
           WHERE project_id = ? AND recipient_member_id = ?`,
        )
        .all(projectId, memberId, projectId, memberId) as Array<{ thread_id: string }>;
      for (const r of actRows) memberActivityThreadIds.add(r.thread_id);
    }

    const unreadByThread = new Map<string, number>();
    if (actor.memberId) {
      const uRows = this.db
        .prepare(
          `SELECT thread_id, COUNT(*) AS cnt
           FROM ${t.orgDeliveries}
           WHERE project_id = ? AND recipient_member_id = ? AND status = 'unread'
           GROUP BY thread_id`,
        )
        .all(projectId, actor.memberId) as Array<{ thread_id: string; cnt: number }>;
      for (const r of uRows) unreadByThread.set(r.thread_id, r.cnt);
    }

    const visibleThreads: OrgThread[] = [];
    for (const row of rows) {
      const thread = mapThreadRow(row);
      if (allowedKinds && !allowedKinds.has(thread.kind)) continue;
      if (!this.canViewThread(thread, actor)) continue;
      if (memberId) {
        let matchesMember = false;
        if (thread.kind === "dm") {
          matchesMember =
            thread.participants.includes(memberId) || thread.ownerMemberId === memberId;
        } else if (thread.kind === "item") {
          matchesMember =
            thread.participants.includes(memberId) ||
            thread.ownerMemberId === memberId ||
            thread.createdByMemberId === memberId ||
            (thread.workItemId !== null && memberWorkItemIds.has(thread.workItemId)) ||
            memberActivityThreadIds.has(thread.id);
        } else if (thread.kind === "channel") {
          matchesMember = thread.participants.includes(memberId);
        } else if (thread.kind === "home") {
          matchesMember =
            thread.ownerMemberId === memberId || thread.participants.includes(memberId);
        }
        if (!matchesMember) continue;
      }
      visibleThreads.push(thread);
    }

    const activeTurnMap = this.getActiveTurnStatusMap(
      projectId,
      visibleThreads.map((t) => t.id),
    );

    const threads: OrgThread[] = [];
    for (const thread of visibleThreads) {
      const lastMsg = this.db
        .prepare(
          `SELECT body_md FROM ${t.orgMessages}
           WHERE thread_id = ?
           ORDER BY created_at DESC
           LIMIT 1`,
        )
        .get(thread.id) as { body_md?: string } | undefined;
      threads.push({
        ...thread,
        activeTurnStatus: activeTurnMap.get(thread.id) ?? null,
        lastMessagePreview: lastMsg?.body_md ? lastMsg.body_md.slice(0, 120) : null,
        unreadCount: unreadByThread.get(thread.id) ?? 0,
      });
    }
    return threads;
  }

  getProjectRuntimePolicyConfig(projectId: string): {
    tokenEconomyMode: TokenEconomyMode;
    delegationMode: DelegationPolicyMode;
    autoGroupMode: AutoGroupPolicyMode;
    summaryCadence: SummaryCadenceMode;
    policy: MemberRuntimeTokenPolicy;
  } {
    let row:
      | {
          token_economy_mode?: string | null;
          delegation_mode?: string | null;
          auto_group_mode?: string | null;
          summary_cadence?: string | null;
        }
      | undefined;
    try {
      row = getOrgScopedTables(projectId).isGlobal
        ? undefined
        : (this.db
            .prepare(
              `SELECT token_economy_mode, delegation_mode, auto_group_mode, summary_cadence
               FROM project_org_configs
               WHERE project_id = ?
               LIMIT 1`,
            )
            .get(projectId) as typeof row);
    } catch {
      row = undefined;
    }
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
    return {
      tokenEconomyMode,
      delegationMode,
      autoGroupMode,
      summaryCadence,
      policy: resolveMemberRuntimePolicy(tokenEconomyMode),
    };
  }

  private assertMissionBelongsToProject(projectId: string, missionId?: string | null): void {
    if (!missionId?.trim()) return;
    if (getOrgScopedTables(projectId).isGlobal) {
      throw new ServiceError("全局作用域不支持绑定项目根任务", 400, "GLOBAL_MISSION_UNSUPPORTED");
    }
    const row = this.db
      .prepare("SELECT id, project_id FROM supervisor_missions WHERE id = ? LIMIT 1")
      .get(missionId.trim()) as { id: string; project_id: string | null } | undefined;
    if (!row) {
      throw new ServiceError(`Mission '${missionId}' not found`, 404, "MISSION_NOT_FOUND");
    }
    if (row.project_id && row.project_id !== projectId) {
      throw new ServiceError(
        `Mission '${missionId}' does not belong to project '${projectId}'`,
        403,
        "MISSION_PROJECT_MISMATCH",
      );
    }
  }

  createDynamicGroupThread(
    projectId: string,
    input: unknown,
    actor: OrgMessageBusActor,
  ): {
    thread: DynamicGroupOrgThread;
    initialMessage: HydratedOrgMessage | null;
    deliveries: OrgDelivery[];
  } {
    const data = parseWithSchema(
      OrgCreateGroupInputSchema,
      input,
      "INVALID_DYNAMIC_GROUP_INPUT",
    );
    this.assertMissionBelongsToProject(projectId, data.missionId);

    const activeMembers = this.memberTemplateService
      .listProjectOrgMembers(projectId)
      .filter((m) => m.enabled && m.isActive);
    const activeById = new Map(activeMembers.map((m) => [m.memberId, m]));

    for (const memberId of data.participantMemberIds) {
      if (!activeById.has(memberId)) {
        const exists = this.db
          .prepare("SELECT 1 FROM members WHERE id = ? LIMIT 1")
          .get(memberId);
        if (exists) {
          throw new ServiceError(
            `动态群聊禁止跨项目或停用成员注入: '${memberId}'`,
            403,
            "CROSS_PROJECT_MEMBER_FORBIDDEN",
          );
        }
        throw new ServiceError(`成员不存在: '${memberId}'`, 404, "MEMBER_NOT_FOUND");
      }
    }

    const participants = Array.from(
      new Set([
        ...data.participantMemberIds,
        ...(actor.memberId && activeById.has(actor.memberId) ? [actor.memberId] : []),
      ]),
    );
    const runtimeCfg = this.getProjectRuntimePolicyConfig(projectId);
    const groupMaxMessages =
      data.maxMessages ?? runtimeCfg.policy.maxGroupMessagesPerDynamicGroup;
    const groupMaxTurnsPerMember =
      data.maxTurnsPerMember ?? runtimeCfg.policy.maxGroupTurnsPerMember;
    const settings = OrgThreadSettingsSchema.parse({
      mentionOnly: data.mentionOnly ?? false,
    });
    const t = getOrgScopedTables(projectId);
    const now = Date.now();
    const id = newId("othread");

    this.db
      .prepare(
        `INSERT INTO ${t.orgThreads} (
           id, project_id, kind, title, description, settings_json, owner_member_id, work_item_id,
           is_private, participants_json, version, created_by_member_id, archived_at,
           is_dynamic_group, group_max_messages, group_max_turns_per_member,
           group_status, mission_id, concluded_at, created_at, updated_at
         ) VALUES (?, ?, 'channel', ?, ?, ?, ?, ?, 0, ?, 1, ?, NULL, 1, ?, ?, 'active', ?, NULL, ?, ?)`,
      )
      .run(
        id,
        projectId,
        data.title,
        data.description ?? "",
        stringifyJson(settings),
        actor.memberId ?? null,
        data.workItemId ?? null,
        stringifyJson(participants),
        actor.memberId ?? null,
        groupMaxMessages,
        groupMaxTurnsPerMember,
        data.missionId ?? null,
        now,
        now,
      );

    let initialMessage: HydratedOrgMessage | null = null;
    let deliveries: OrgDelivery[] = [];
    if (data.initialPromptMd?.trim()) {
      const invitedNonSelf = Array.from(
        new Set(data.participantMemberIds.filter((mid) => mid !== actor.memberId)),
      );
      const posted = this.postMessage(
        projectId,
        id,
        {
          msgType: "question",
          subject: data.title.slice(0, 160),
          bodyMd: data.initialPromptMd.trim(),
          workItemId: data.workItemId ?? undefined,
          recipientMemberIds: invitedNonSelf,
          payload: {
            dynamicGroupKickoff: true,
            ...(data.missionId ? { missionId: data.missionId } : {}),
          },
          idempotencyKey: `dyn-group-init:${id}`,
        },
        actor,
        { isDynamicGroupKickoff: true },
      );
      initialMessage = posted.message;
      deliveries = posted.deliveries;
    }

    const freshRow = this.loadThreadRowOrThrow(projectId, id);
    const thread = this.attachActiveTurnStatus(
      projectId,
      mapThreadRow(freshRow),
    ) as DynamicGroupOrgThread;
    return { thread, initialMessage, deliveries };
  }

  concludeDynamicGroupThread(
    projectId: string,
    threadId: string,
    input: {
      summaryMd: string;
      archive?: boolean;
      missionId?: string | null;
      parentThreadId?: string | null;
    },
    actor: OrgMessageBusActor,
  ): {
    thread: DynamicGroupOrgThread;
    summaryMd: string;
    parentMessageId: string | null;
    alreadyConcluded: boolean;
  } {
    const parsed = parseWithSchema(
      OrgConcludeGroupInputSchema,
      { ...input, threadId },
      "INVALID_CONCLUDE_GROUP_INPUT",
    );
    const row = this.loadThreadRowOrThrow(projectId, threadId);
    const thread = mapThreadRow(row);
    if (row.is_dynamic_group !== 1) {
      throw new ServiceError(`线程 '${threadId}' 不是动态协作群聊`, 400, "NOT_A_DYNAMIC_GROUP");
    }
    if (!this.canManageThread(thread, actor)) {
      throw new ServiceError("无权结束此动态群聊", 403, "THREAD_FORBIDDEN");
    }
    this.assertMissionBelongsToProject(projectId, parsed.missionId);

    const runtimeCfg = this.getProjectRuntimePolicyConfig(projectId);
    const truncatedSummary = truncateSummaryRef(
      parsed.summaryMd,
      Math.min(300, runtimeCfg.policy.passByReferenceMaxSummaryChars),
    );
    const shouldArchive = parsed.archive !== false;
    const effectiveMissionId = parsed.missionId ?? row.mission_id ?? null;
    const now = Date.now();

    if (row.group_status === "concluded" || row.group_status === "archived") {
      if (shouldArchive && row.group_status !== "archived") {
        const t = getOrgScopedTables(projectId);
        this.db
          .prepare(
            `UPDATE ${t.orgThreads} SET
               group_status = 'archived',
               archived_at = COALESCE(archived_at, ?),
               concluded_at = COALESCE(concluded_at, ?),
               version = version + 1,
               updated_at = ?
             WHERE id = ? AND project_id = ?`,
          )
          .run(now, now, now, threadId, projectId);
      }
      const fresh = this.attachActiveTurnStatus(
        projectId,
        mapThreadRow(this.loadThreadRowOrThrow(projectId, threadId)),
      ) as DynamicGroupOrgThread;
      return {
        thread: fresh,
        summaryMd: truncatedSummary,
        parentMessageId: null,
        alreadyConcluded: true,
      };
    }

    const t = getOrgScopedTables(projectId);
    const nextStatus: DynamicGroupStatus = shouldArchive ? "archived" : "concluded";
    this.db
      .prepare(
        `UPDATE ${t.orgThreads} SET
           group_status = ?,
           concluded_at = ?,
           archived_at = CASE WHEN ? = 1 THEN COALESCE(archived_at, ?) ELSE archived_at END,
           mission_id = COALESCE(?, mission_id),
           version = version + 1,
           updated_at = ?
         WHERE id = ? AND project_id = ?`,
      )
      .run(
        nextStatus,
        now,
        shouldArchive ? 1 : 0,
        now,
        effectiveMissionId,
        now,
        threadId,
        projectId,
      );

    let targetParentThreadId: string | null = null;
    if (input.parentThreadId?.trim() && input.parentThreadId.trim() !== threadId) {
      const candidate = this.db
        .prepare(`SELECT id FROM ${t.orgThreads} WHERE id = ? AND project_id = ? LIMIT 1`)
        .get(input.parentThreadId.trim(), projectId) as { id: string } | undefined;
      if (candidate) targetParentThreadId = candidate.id;
    }
    if (!targetParentThreadId && effectiveMissionId && !t.isGlobal) {
      const mRow = this.db
        .prepare("SELECT origin_thread_id FROM supervisor_missions WHERE id = ? LIMIT 1")
        .get(effectiveMissionId) as { origin_thread_id: string | null } | undefined;
      const originTid = mRow?.origin_thread_id?.trim() || null;
      if (originTid && originTid !== threadId) {
        const candidate = this.db
          .prepare(`SELECT id FROM ${t.orgThreads} WHERE id = ? AND project_id = ? LIMIT 1`)
          .get(originTid, projectId) as { id: string } | undefined;
        if (candidate) targetParentThreadId = candidate.id;
      }
    }
    if (!targetParentThreadId && row.work_item_id) {
      const itemThread = this.ensureItemThread(projectId, row.work_item_id);
      if (itemThread.id !== threadId) {
        targetParentThreadId = itemThread.id;
      }
    }

    let parentMessageId: string | null = null;
    if (targetParentThreadId) {
      const posted = this.postMessage(
        projectId,
        targetParentThreadId,
        {
          msgType: "report",
          subject: `动态群结论 · ${thread.title}`.slice(0, 160),
          bodyMd: truncatedSummary,
          workItemId: row.work_item_id ?? undefined,
          payload: {
            concludedGroupThreadId: threadId,
            missionId: effectiveMissionId,
            groupStatus: nextStatus,
          },
          idempotencyKey: `conclude-group:${threadId}`,
        },
        { isSystem: true },
      );
      parentMessageId = posted.message.id;
    }

    const fresh = this.attachActiveTurnStatus(
      projectId,
      mapThreadRow(this.loadThreadRowOrThrow(projectId, threadId)),
    ) as DynamicGroupOrgThread;
    return {
      thread: fresh,
      summaryMd: truncatedSummary,
      parentMessageId,
      alreadyConcluded: false,
    };
  }

  getThread(projectId: string, threadId: string, actor: OrgMessageBusActor): DynamicGroupOrgThread {
    const row = this.loadThreadRowOrThrow(projectId, threadId);
    const thread = mapThreadRow(row);
    if (!this.canViewThread(thread, actor)) {
      throw new ServiceError("无权访问此私信线程", 403, "DM_FORBIDDEN");
    }
    return this.attachActiveTurnStatus(projectId, thread) as DynamicGroupOrgThread;
  }

  updateThread(
    projectId: string,
    threadId: string,
    input: unknown,
    actor: OrgMessageBusActor,
  ): OrgThread {
    const data = parseWithSchema(UpdateOrgThreadInputSchema, input, "INVALID_THREAD_UPDATE");
    const row = this.loadThreadRowOrThrow(projectId, threadId);
    const thread = mapThreadRow(row);
    if (!this.canManageThread(thread, actor)) {
      throw new ServiceError("无权修改此线程", 403, "THREAD_FORBIDDEN");
    }
    if (data.expectedVersion !== undefined && thread.version !== data.expectedVersion) {
      throw new ServiceError("线程版本冲突，请刷新后重试", 409, "THREAD_VERSION_CONFLICT");
    }

    let nextParticipants = thread.participants;
    if (data.participants !== undefined) {
      nextParticipants = Array.from(new Set(data.participants));
    } else if (data.addParticipants !== undefined || data.removeParticipants !== undefined) {
      const nextSet = new Set<string>(thread.participants);
      for (const pid of data.addParticipants ?? []) nextSet.add(pid);
      for (const pid of data.removeParticipants ?? []) nextSet.delete(pid);
      nextParticipants = Array.from(nextSet);
      if (nextParticipants.length > 50) {
        throw new ServiceError("线程参与者不能超过 50 人", 400, "TOO_MANY_PARTICIPANTS");
      }
    }

    const nextTitle = data.title !== undefined ? data.title : thread.title;
    const nextDescription =
      data.description !== undefined ? data.description : (thread.description ?? "");
    const nextSettings = OrgThreadSettingsSchema.parse({
      ...(thread.settings ?? {}),
      ...(data.settings ?? {}),
    });
    const now = Date.now();

    const t = getOrgScopedTables(projectId);
    const res = this.db
      .prepare(
        `UPDATE ${t.orgThreads} SET
           title = ?,
           description = ?,
           participants_json = ?,
           settings_json = ?,
           version = version + 1,
           updated_at = ?
         WHERE id = ? AND project_id = ? AND version = ?`,
      )
      .run(
        nextTitle,
        nextDescription,
        stringifyJson(nextParticipants),
        stringifyJson(nextSettings),
        now,
        threadId,
        projectId,
        thread.version,
      );
    if (res.changes === 0) {
      throw new ServiceError("线程版本冲突，请刷新后重试", 409, "THREAD_VERSION_CONFLICT");
    }

    return this.attachActiveTurnStatus(
      projectId,
      mapThreadRow(this.loadThreadRowOrThrow(projectId, threadId)),
    );
  }

  archiveThread(projectId: string, threadId: string, actor: OrgMessageBusActor): OrgThread {
    const row = this.loadThreadRowOrThrow(projectId, threadId);
    const thread = mapThreadRow(row);
    if (!this.canManageThread(thread, actor)) {
      throw new ServiceError("无权归档此线程", 403, "THREAD_FORBIDDEN");
    }
    if (thread.kind === "home") {
      throw new ServiceError("不能归档成员主线程", 400, "CANNOT_ARCHIVE_HOME_THREAD");
    }
    if (thread.archivedAt !== null && thread.archivedAt !== undefined) {
      return this.attachActiveTurnStatus(projectId, thread);
    }

    const t = getOrgScopedTables(projectId);
    const now = Date.now();
    this.db
      .prepare(
        `UPDATE ${t.orgThreads} SET
           archived_at = ?,
           version = version + 1,
           updated_at = ?
         WHERE id = ? AND project_id = ?`,
      )
      .run(now, now, threadId, projectId);

    return this.attachActiveTurnStatus(
      projectId,
      mapThreadRow(this.loadThreadRowOrThrow(projectId, threadId)),
    );
  }

  restoreThread(projectId: string, threadId: string, actor: OrgMessageBusActor): OrgThread {
    const row = this.loadThreadRowOrThrow(projectId, threadId);
    const thread = mapThreadRow(row);
    if (!this.canManageThread(thread, actor)) {
      throw new ServiceError("无权恢复此线程", 403, "THREAD_FORBIDDEN");
    }
    if (thread.archivedAt === null || thread.archivedAt === undefined) {
      return this.attachActiveTurnStatus(projectId, thread);
    }

    const t = getOrgScopedTables(projectId);
    const now = Date.now();
    this.db
      .prepare(
        `UPDATE ${t.orgThreads} SET
           archived_at = NULL,
           version = version + 1,
           updated_at = ?
         WHERE id = ? AND project_id = ?`,
      )
      .run(now, threadId, projectId);

    return this.attachActiveTurnStatus(
      projectId,
      mapThreadRow(this.loadThreadRowOrThrow(projectId, threadId)),
    );
  }

  listThreadMessages(
    projectId: string,
    threadId: string,
    actor: OrgMessageBusActor,
    limit = 100,
    beforeCursor?: string,
  ): { thread: OrgThread; messages: HydratedOrgMessage[] } {
    const t = getOrgScopedTables(projectId);
    const thread = this.getThread(projectId, threadId, actor);
    const safeLimit = Math.max(1, Math.min(500, Math.floor(limit)));
    const trimmedCursor = beforeCursor?.trim() || "";

    let rows: MessageRow[];
    if (trimmedCursor) {
      const anchor = this.db
        .prepare(
          `SELECT rowid AS _rowid, created_at
           FROM ${t.orgMessages}
           WHERE id = ? AND project_id = ? AND thread_id = ?
           LIMIT 1`,
        )
        .get(trimmedCursor, projectId, threadId) as
        | { _rowid: number; created_at: number }
        | undefined;
      if (anchor) {
        rows = this.db
          .prepare(
            `SELECT * FROM ${t.orgMessages}
             WHERE project_id = ? AND thread_id = ?
               AND (created_at < ? OR (created_at = ? AND rowid < ?))
             ORDER BY created_at DESC, rowid DESC
             LIMIT ?`,
          )
          .all(
            projectId,
            threadId,
            anchor.created_at,
            anchor.created_at,
            anchor._rowid,
            safeLimit,
          ) as MessageRow[];
      } else {
        const pairMatch = /^(-?\d+):(\d+)$/.exec(trimmedCursor);
        if (pairMatch) {
          const ts = Number(pairMatch[1]);
          const rid = Number(pairMatch[2]);
          rows = this.db
            .prepare(
              `SELECT * FROM ${t.orgMessages}
               WHERE project_id = ? AND thread_id = ?
                 AND (created_at < ? OR (created_at = ? AND rowid < ?))
               ORDER BY created_at DESC, rowid DESC
               LIMIT ?`,
            )
            .all(projectId, threadId, ts, ts, rid, safeLimit) as MessageRow[];
        } else {
          const parsedTs = Number(trimmedCursor);
          if (Number.isFinite(parsedTs)) {
            rows = this.db
              .prepare(
                `SELECT * FROM ${t.orgMessages}
                 WHERE project_id = ? AND thread_id = ?
                   AND created_at < ?
                 ORDER BY created_at DESC, rowid DESC
                 LIMIT ?`,
              )
              .all(projectId, threadId, Math.floor(parsedTs), safeLimit) as MessageRow[];
          } else {
            rows = [];
          }
        }
      }
    } else {
      rows = this.db
        .prepare(
          `SELECT * FROM ${t.orgMessages}
           WHERE project_id = ? AND thread_id = ?
           ORDER BY created_at DESC, rowid DESC
           LIMIT ?`,
        )
        .all(projectId, threadId, safeLimit) as MessageRow[];
    }
    rows.reverse();
    return {
      thread,
      messages: this.hydrateMessages(rows.map(mapMessageRow)),
    };
  }

  getThreadMessage(
    projectId: string,
    threadId: string,
    messageId: string,
    actor: OrgMessageBusActor,
  ): { thread: OrgThread; message: HydratedOrgMessage } {
    const t = getOrgScopedTables(projectId);
    const thread = this.getThread(projectId, threadId, actor);
    const row = assertFound(
      this.db
        .prepare(
          `SELECT * FROM ${t.orgMessages}
           WHERE id = ? AND project_id = ? AND thread_id = ?
           LIMIT 1`,
        )
        .get(messageId, projectId, threadId) as MessageRow | undefined,
      `Message '${messageId}' not found`,
      "MESSAGE_NOT_FOUND",
    );
    return {
      thread,
      message: this.hydrateMessages([mapMessageRow(row)])[0]!,
    };
  }

  private getMessageDeliveries(messageId: string, projectId?: string): OrgDelivery[] {
    const t = getOrgScopedTables(projectId);
    const rows = this.db
      .prepare(`SELECT * FROM ${t.orgDeliveries} WHERE message_id = ? ORDER BY created_at ASC`)
      .all(messageId) as DeliveryRow[];
    return rows.map(mapDeliveryRow);
  }

  postMessage(
    projectId: string,
    threadId: string,
    input: unknown,
    actor: OrgMessageBusActor,
    internalOpts?: { isDynamicGroupKickoff?: boolean },
  ): { message: HydratedOrgMessage; deliveries: OrgDelivery[]; deduplicated: boolean } {
    const data = parseWithSchema(
      PostOrgMessageWithMentionsInputSchema,
      input,
      "INVALID_MESSAGE_INPUT",
    );
    const rawPayloadMentions =
      data.mentions === undefined &&
      data.payload &&
      "mentions" in data.payload &&
      data.payload.mentions !== undefined
        ? parseWithSchema(
            z.array(StructuredMentionSchema).max(50),
            data.payload.mentions,
            "INVALID_MESSAGE_MENTIONS",
          )
        : undefined;
    const explicitMentions: StructuredMention[] = data.mentions ?? rawPayloadMentions ?? [];
    const t = getOrgScopedTables(projectId);
    const thread = this.getThread(projectId, threadId, actor);

    // Idempotency guard
    if (data.idempotencyKey) {
      const existingMsg = this.db
        .prepare(
          `SELECT * FROM ${t.orgMessages}
           WHERE project_id = ? AND idempotency_key = ?
           LIMIT 1`,
        )
        .get(projectId, data.idempotencyKey) as MessageRow | undefined;
      if (existingMsg) {
        return {
          message: this.hydrateMessages([mapMessageRow(existingMsg)])[0]!,
          deliveries: this.getMessageDeliveries(existingMsg.id, projectId),
          deduplicated: true,
        };
      }
    }

    if (thread.archivedAt !== null && thread.archivedAt !== undefined && !actor.isSystem) {
      throw new ServiceError("线程已归档，请先恢复后再发送消息", 409, "THREAD_ARCHIVED");
    }

    if (thread.isDynamicGroup && thread.groupStatus !== "active" && !actor.isSystem) {
      throw new ServiceError("动态群聊已结束，无法继续发言", 409, "DYNAMIC_GROUP_CONCLUDED");
    }

    if (data.expectedThreadVersion !== undefined && thread.version !== data.expectedThreadVersion) {
      throw new ServiceError("线程版本冲突，请刷新后重试", 409, "THREAD_VERSION_CONFLICT");
    }

    const authorMember = actor.memberId
      ? this.memberIdentityService.getMemberById(actor.memberId)
      : null;
    const senderKind: "human" | "bot" | "agent" | "pipeline" = actor.isSystem
      ? "pipeline"
      : authorMember?.kind ?? (actor.isBot ? "bot" : "human");

    // CONSTRAINTS §5: coordinator/director bots must pass boundary audit on org_send
    if (isBotMemberKind(senderKind) && actor.memberId) {
      const profile = this.memberProfileService.getBotProfile(actor.memberId);
      if (profile?.behaviorProfile === "coordinator") {
        const audit = auditCoordinatorBoundary({
          channel: "org_send",
          text: `${data.subject}\n${data.bodyMd}`,
        });
        if (!audit.allowed) {
          throw new ServiceError(
            formatCoordinatorBoundaryRejection(audit),
            400,
            "COORDINATOR_BOUNDARY_VIOLATION",
          );
        }
      }
    }

    const now = Date.now();
    const messageId = newId("omsg");
    const replyParent = data.replyToMessageId
      ? (this.db
          .prepare(
            `SELECT om.author_member_id, om.author_user_id, om.msg_type, om.hop_count,
                    m.kind AS author_member_kind
             FROM ${t.orgMessages} om
             LEFT JOIN members m ON m.id = om.author_member_id
             WHERE om.id = ? AND om.project_id = ?
             LIMIT 1`,
          )
          .get(data.replyToMessageId, projectId) as
          | {
              author_member_id: string | null;
              author_user_id: string | null;
              msg_type: string;
              hop_count: number;
              author_member_kind: string | null;
            }
          | undefined)
      : undefined;
    const triggerHopFromPayload =
      typeof data.payload?.triggerHopCount === "number" && Number.isFinite(data.payload.triggerHopCount)
        ? data.payload.triggerHopCount
        : null;
    const hopCount =
      senderKind === "human" || actor.isSystem
        ? 0
        : replyParent
          ? replyParent.hop_count + 1
          : triggerHopFromPayload !== null
            ? triggerHopFromPayload + 1
            : (this.phase2Hooks?.getLatestBotHopInThread?.(projectId, threadId) ?? 0) + 1;

    let effectiveReplyPolicy: BotReplyPolicy | undefined;
    if (isBotMemberKind(senderKind)) {
      const payloadPolicy = data.payload?.replyPolicy;
      if (payloadPolicy === "mandatory_reply" || payloadPolicy === "optional_no_reply") {
        effectiveReplyPolicy = payloadPolicy;
      } else if (replyParent) {
        const parentAuthorKind =
          !replyParent.author_member_id && !replyParent.author_user_id
            ? "system"
            : replyParent.author_member_kind === "pipeline"
              ? "system"
              : replyParent.author_member_kind
                ? replyParent.author_member_kind
                : replyParent.author_user_id
                  ? "human"
                  : "system";
        if (parentAuthorKind === "human") {
          const parentMentionRows = this.db
            .prepare(
              `SELECT resolved_member_id FROM ${t.orgMentions}
               WHERE message_id = ? AND resolved_member_id IS NOT NULL`,
            )
            .all(data.replyToMessageId!) as Array<{ resolved_member_id: string }>;
          effectiveReplyPolicy = resolveBotReplyPolicy({
            authorKind: "human",
            threadKind: thread.kind,
            msgType: replyParent.msg_type,
            mentionedMemberIds: parentMentionRows.map((r) => r.resolved_member_id),
            targetMemberId: actor.memberId ?? null,
          }).replyPolicy;
        }
      } else if (thread.kind === "dm" || thread.kind === "home") {
        const lastOther = this.db
          .prepare(
            `SELECT om.author_member_id, om.author_user_id, om.msg_type,
                    m.kind AS author_member_kind
             FROM ${t.orgMessages} om
             LEFT JOIN members m ON m.id = om.author_member_id
             WHERE om.project_id = ? AND om.thread_id = ?
               AND (? IS NULL OR om.author_member_id IS NULL OR om.author_member_id <> ?)
             ORDER BY om.created_at DESC, om.rowid DESC
             LIMIT 1`,
          )
          .get(projectId, threadId, actor.memberId ?? null, actor.memberId ?? null) as
          | {
              author_member_id: string | null;
              author_user_id: string | null;
              msg_type: string;
              author_member_kind: string | null;
            }
          | undefined;
        if (lastOther) {
          const lastKind =
            !lastOther.author_member_id && !lastOther.author_user_id
              ? "system"
              : lastOther.author_member_kind === "pipeline"
                ? "system"
                : lastOther.author_member_kind
                  ? lastOther.author_member_kind
                  : lastOther.author_user_id
                    ? "human"
                    : "system";
          if (lastKind === "human") {
            effectiveReplyPolicy = resolveBotReplyPolicy({
              authorKind: "human",
              threadKind: thread.kind,
              msgType: lastOther.msg_type,
            }).replyPolicy;
          }
        }
      }
    }

    const guardrailDecision =
      !actor.isSystem && this.phase2Hooks?.checkMessageGuardrails
        ? this.phase2Hooks.checkMessageGuardrails({
            projectId,
            threadId,
            senderKind,
            msgType: data.msgType,
            bodyMd: data.bodyMd,
            hopCount,
            replyPolicy: effectiveReplyPolicy,
            threadKind: thread.kind,
          })
        : { action: "allow" as const, heldReason: null };

    if (guardrailDecision.action === "suppress_ack") {
      this.phase2Hooks?.recordGuardrailEvent?.({
        projectId,
        memberId: actor.memberId ?? null,
        threadId,
        workItemId: data.workItemId ?? thread.workItemId ?? null,
        guardrailCode: "ack_suppressed",
        severity: "info",
        summary: "已拦截纯确认/客套 Bot 消息，防止无意义往返",
        detail: guardrailDecision.detail ?? {},
      });
      const syntheticMsg: OrgMessage = {
        id: newId("omsg-ack"),
        projectId,
        threadId,
        msgType: data.msgType,
        authorMemberId: actor.memberId ?? null,
        authorUserId: actor.userId ?? null,
        replyToMessageId: data.replyToMessageId ?? null,
        workItemId: data.workItemId ?? thread.workItemId ?? null,
        subject: data.subject,
        bodyMd: data.bodyMd,
        payload: { ...(data.payload ?? {}), suppressed: true, heldReason: "ack_suppressed" },
        hopCount,
        idempotencyKey: data.idempotencyKey ?? null,
        version: 1,
        createdAt: now,
      };
      return { message: syntheticMsg, deliveries: [], deduplicated: false };
    }

    const forceHoldReason =
      guardrailDecision.action === "hold_and_escalate" ? guardrailDecision.heldReason : null;

    // Resolve project members for mention matching & permission verification
    const projectMembers = this.memberTemplateService
      .listProjectOrgMembers(projectId)
      .filter((m) => m.enabled && m.isActive);
    const byId = new Map<string, ProjectOrgMember>();
    const bySlug = new Map<string, ProjectOrgMember>();
    const byName = new Map<string, ProjectOrgMember[]>();
    for (const pm of projectMembers) {
      byId.set(pm.memberId, pm);
      if (pm.slug) bySlug.set(pm.slug.toLowerCase(), pm);
      const nameKey = pm.displayName.toLowerCase();
      const bucket = byName.get(nameKey);
      if (bucket) bucket.push(pm);
      else byName.set(nameKey, [pm]);
    }

    const resolveMemberByHandle = (rawHandle: string): ProjectOrgMember | null => {
      const lower = stripLeadingAt(rawHandle).toLowerCase();
      if (!lower) return null;
      const slugHit = bySlug.get(lower);
      if (slugHit) return slugHit;
      const nameMatches = byName.get(lower) ?? [];
      if (nameMatches.length === 1) return nameMatches[0]!;
      if (nameMatches.length > 1) {
        const participantMatches = nameMatches.filter((pm) =>
          thread.participants.includes(pm.memberId),
        );
        if (participantMatches.length === 1) return participantMatches[0]!;
      }
      return null;
    };

    const recipientReasons = new Map<string, OrgDeliveryReason>();
    const mentionRecords: Array<{
      kind: "member" | "role" | "template" | "all";
      key: string;
      resolvedMemberId: string | null;
    }> = [];
    const normalizedStructuredMentions: StructuredMention[] = [];
    const bodyCodeRanges = findMarkdownCodeRanges(data.bodyMd);
    const occupiedSpans: Array<{ start: number; end: number }> = [];

    const REASON_RANK: Record<OrgDeliveryReason, number> = {
      thread_participant: 0,
      reply: 1,
      all_mention: 2,
      role_mention: 3,
      mention: 4,
      direct: 5,
      digest: 5,
      escalation: 5,
    };
    const explicitlyMentionedMemberIds = new Set<string>();

    const addRecipient = (memberId: string, reason: OrgDeliveryReason) => {
      // Explicit/direct/mention reasons override softer reply and thread_participant
      const existingReason = recipientReasons.get(memberId);
      if (!existingReason || REASON_RANK[reason] > REASON_RANK[existingReason]) {
        recipientReasons.set(memberId, reason);
      }
    };

    // 1. Explicit recipients
    for (const mid of data.recipientMemberIds ?? []) {
      if (byId.has(mid)) {
        addRecipient(mid, data.payload?.isDigest ? "digest" : "direct");
      }
    }

    // 2. Reply parent author
    if (replyParent?.author_member_id && byId.has(replyParent.author_member_id)) {
      addRecipient(replyParent.author_member_id, "reply");
    }

    // 3. Home / DM / Channel thread participants
    if (thread.kind === "home" && thread.ownerMemberId && byId.has(thread.ownerMemberId)) {
      addRecipient(thread.ownerMemberId, "direct");
    }
    if (thread.kind === "dm") {
      for (const pid of thread.participants) {
        if (pid !== actor.memberId && byId.has(pid)) {
          addRecipient(pid, "direct");
        }
      }
    }
    if (thread.kind === "channel") {
      const mentionOnly = Boolean(thread.settings?.mentionOnly);
      for (const pid of thread.participants) {
        if (pid === actor.memberId) continue;
        const pm = byId.get(pid);
        if (!pm) continue;
        if (mentionOnly && isBotMemberKind(pm.kind)) continue;
        addRecipient(pid, "thread_participant");
      }
    }

    // 4a. Structured mentions[] (authoritative IDs + exact offsets; never grants project access!)
    const seenSubjectMentions = new Set<string>();
    for (const sm of explicitMentions) {
      const handle = sm.handle.startsWith("@") ? sm.handle : `@${sm.handle}`;
      const handleBody = stripLeadingAt(handle);
      let offset = sm.offset;
      let length = sm.length;
      if (
        offset !== undefined &&
        length !== undefined &&
        offset >= 0 &&
        offset + length <= data.bodyMd.length &&
        !isOffsetInsideRanges(offset, bodyCodeRanges) &&
        data.bodyMd.slice(offset, offset + length).toLowerCase() === handle.toLowerCase()
      ) {
        occupiedSpans.push({ start: offset, end: offset + length });
      } else {
        const located = locateMentionInText(data.bodyMd, handle, bodyCodeRanges, occupiedSpans);
        if (located) {
          offset = located.offset;
          length = located.length;
          occupiedSpans.push({ start: located.offset, end: located.offset + located.length });
        } else {
          offset = undefined;
          length = undefined;
        }
      }

      if (sm.kind === "all") {
        mentionRecords.push({ kind: "all", key: "all", resolvedMemberId: null });
        normalizedStructuredMentions.push({
          id: "all",
          kind: "all",
          handle,
          displayLabel: sm.displayLabel || "所有人",
          ...(offset !== undefined && length !== undefined ? { offset, length } : {}),
        });
        for (const pm of projectMembers) {
          if (pm.memberId === actor.memberId) continue;
          addRecipient(pm.memberId, "all_mention");
        }
      } else if (sm.kind === "role") {
        const roleKey = handleBody.toLowerCase().startsWith("role:")
          ? handleBody.slice(5).toLowerCase()
          : sm.id.toLowerCase().startsWith("role:")
            ? sm.id.slice(5).toLowerCase()
            : handleBody.toLowerCase();
        const matched = projectMembers.filter(
          (pm) => pm.orgRole.toLowerCase() === roleKey || pm.title.toLowerCase() === roleKey,
        );
        if (matched.length === 0) {
          mentionRecords.push({ kind: "role", key: roleKey, resolvedMemberId: null });
        } else {
          for (const pm of matched) {
            mentionRecords.push({ kind: "role", key: roleKey, resolvedMemberId: pm.memberId });
            if (pm.memberId !== actor.memberId) {
              explicitlyMentionedMemberIds.add(pm.memberId);
              addRecipient(pm.memberId, "role_mention");
            }
          }
        }
        normalizedStructuredMentions.push({
          id: sm.id,
          kind: "role",
          handle,
          displayLabel: sm.displayLabel,
          ...(offset !== undefined && length !== undefined ? { offset, length } : {}),
        });
      } else if (sm.kind === "member") {
        const found = byId.get(sm.id) ?? resolveMemberByHandle(handleBody);
        mentionRecords.push({
          kind: "member",
          key: handleBody,
          resolvedMemberId: found?.memberId ?? null,
        });
        if (found && found.memberId !== actor.memberId) {
          explicitlyMentionedMemberIds.add(found.memberId);
          addRecipient(found.memberId, "mention");
        }
        normalizedStructuredMentions.push({
          id: found?.memberId ?? sm.id,
          kind: "member",
          handle,
          displayLabel: found?.displayName ?? sm.displayLabel,
          ...(offset !== undefined && length !== undefined ? { offset, length } : {}),
        });
      } else {
        // task | doc entities stay in payload.mentions (org_mentions CHECK covers member/role/template/all)
        normalizedStructuredMentions.push({
          id: sm.id,
          kind: sm.kind,
          handle,
          displayLabel: sm.displayLabel,
          ...(offset !== undefined && length !== undefined ? { offset, length } : {}),
        });
      }
      seenSubjectMentions.add(`${sm.kind}:${handleBody.toLowerCase()}`);
    }

    // 4b. Code-aware plain-text fallback for subject & uncovered body spans
    const applyFallbackMention = (
      span: ReturnType<typeof extractMentionsWithOffsets>[number],
      inBody: boolean,
    ) => {
      if (span.kind === "all") {
        mentionRecords.push({ kind: "all", key: "all", resolvedMemberId: null });
        normalizedStructuredMentions.push({
          id: "all",
          kind: "all",
          handle: span.raw,
          displayLabel: "所有人",
          ...(inBody ? { offset: span.offset, length: span.length } : {}),
        });
        for (const pm of projectMembers) {
          if (pm.memberId === actor.memberId) continue;
          addRecipient(pm.memberId, "all_mention");
        }
      } else if (span.kind === "role") {
        const matched = projectMembers.filter(
          (pm) => pm.orgRole.toLowerCase() === span.key || pm.title.toLowerCase() === span.key,
        );
        if (matched.length === 0) {
          mentionRecords.push({ kind: "role", key: span.key, resolvedMemberId: null });
        } else {
          for (const pm of matched) {
            mentionRecords.push({ kind: "role", key: span.key, resolvedMemberId: pm.memberId });
            if (pm.memberId !== actor.memberId) {
              explicitlyMentionedMemberIds.add(pm.memberId);
              addRecipient(pm.memberId, "role_mention");
            }
          }
        }
        normalizedStructuredMentions.push({
          id: `role:${span.key}`,
          kind: "role",
          handle: span.raw,
          displayLabel: span.key,
          ...(inBody ? { offset: span.offset, length: span.length } : {}),
        });
      } else if (span.kind === "template") {
        const matched = projectMembers.filter(
          (pm) =>
            pm.sourceTemplateId?.toLowerCase() === span.key ||
            (pm.slug && pm.slug.toLowerCase().startsWith(span.key)),
        );
        if (matched.length === 0) {
          mentionRecords.push({ kind: "template", key: span.key, resolvedMemberId: null });
        } else {
          for (const pm of matched) {
            mentionRecords.push({ kind: "template", key: span.key, resolvedMemberId: pm.memberId });
            if (pm.memberId !== actor.memberId) {
              explicitlyMentionedMemberIds.add(pm.memberId);
              addRecipient(pm.memberId, "role_mention");
            }
          }
        }
        normalizedStructuredMentions.push({
          id: `template:${span.key}`,
          kind: "role",
          handle: span.raw,
          displayLabel: span.key,
          ...(inBody ? { offset: span.offset, length: span.length } : {}),
        });
      } else if (span.kind === "task" || span.kind === "doc") {
        normalizedStructuredMentions.push({
          id: span.key,
          kind: span.kind,
          handle: span.raw,
          displayLabel: span.key,
          ...(inBody ? { offset: span.offset, length: span.length } : {}),
        });
      } else {
        const found = resolveMemberByHandle(span.key);
        mentionRecords.push({
          kind: "member",
          key: span.key,
          resolvedMemberId: found?.memberId ?? null,
        });
        if (found && found.memberId !== actor.memberId) {
          explicitlyMentionedMemberIds.add(found.memberId);
          addRecipient(found.memberId, "mention");
        }
        normalizedStructuredMentions.push({
          id: found?.memberId ?? span.key,
          kind: "member",
          handle: span.raw,
          displayLabel: found?.displayName ?? span.key,
          ...(inBody ? { offset: span.offset, length: span.length } : {}),
        });
      }
    };

    if (data.subject) {
      for (const span of extractMentionsWithOffsets(data.subject)) {
        const key = `${span.kind}:${span.key.toLowerCase()}`;
        if (seenSubjectMentions.has(key)) continue;
        seenSubjectMentions.add(key);
        applyFallbackMention(span, false);
      }
    }
    for (const span of extractMentionsWithOffsets(data.bodyMd)) {
      const spanEnd = span.offset + span.length;
      if (occupiedSpans.some((sp) => spansOverlap(span.offset, spanEnd, sp.start, sp.end))) {
        continue;
      }
      occupiedSpans.push({ start: span.offset, end: spanEnd });
      applyFallbackMention(span, true);
    }

    const payloadToStore: Record<string, unknown> =
      normalizedStructuredMentions.length > 0
        ? { ...(data.payload ?? {}), mentions: normalizedStructuredMentions }
        : { ...(data.payload ?? {}) };

    const workItemId = data.workItemId ?? thread.workItemId ?? null;
    const hasNeedsYou = Boolean(data.hasNeedsYou || data.payload?.hasNeedsYou);
    const createdDeliveries: OrgDelivery[] = [];
    const notifiedHumanUserIds = new Set<string>();
    const wakeBotTargets: Array<{ memberId: string; deliveryId: string }> = [];

    this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO ${t.orgMessages} (
             id, project_id, thread_id, msg_type, author_member_id, author_user_id,
             reply_to_message_id, work_item_id, subject, body_md, payload_json,
             hop_count, idempotency_key, version, created_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`,
        )
        .run(
          messageId,
          projectId,
          threadId,
          data.msgType,
          actor.memberId ?? null,
          actor.userId ?? null,
          data.replyToMessageId ?? null,
          workItemId,
          data.subject,
          data.bodyMd,
          stringifyJson(payloadToStore),
          hopCount,
          data.idempotencyKey ?? null,
          now,
        );

      this.db
        .prepare(
          `UPDATE ${t.orgThreads} SET version = version + 1, updated_at = ? WHERE id = ?`,
        )
        .run(now, threadId);

      // Append status updates as silent comment events on the linked Work Item (never wakes)
      if (!t.isGlobal && data.msgType === "status" && workItemId) {
        this.db
          .prepare(
            `INSERT INTO work_item_events (
               id, item_id, actor_member_id, actor_user_id, kind, body_md, payload_json, created_at
             ) VALUES (?, ?, ?, ?, 'comment', ?, ?, ?)`,
          )
          .run(
            newId("wie"),
            workItemId,
            actor.memberId ?? null,
            actor.userId ?? null,
            data.bodyMd,
            stringifyJson({ orgMessageId: messageId, source: "org_status" }),
            now,
          );
      }

      const mentionStmt = this.db.prepare(
        `INSERT INTO ${t.orgMentions} (
           id, project_id, message_id, mention_kind, mention_key, resolved_member_id, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const mr of mentionRecords) {
        mentionStmt.run(
          newId("omnt"),
          projectId,
          messageId,
          mr.kind,
          mr.key,
          mr.resolvedMemberId,
          now,
        );
      }

      const deliveryStmt = this.db.prepare(
        `INSERT OR IGNORE INTO ${t.orgDeliveries} (
           id, project_id, thread_id, message_id, recipient_member_id, recipient_user_id,
           reason, wake_requested, status, held_reason, read_at, acted_at, version, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, 1, ?, ?)`,
      );

      for (const [recipientMemberId, reason] of recipientReasons.entries()) {
        const pm = byId.get(recipientMemberId);
        if (!pm) continue;

        // Strictly restrict dynamic group deliveries to explicitly invited participants
        if (thread.isDynamicGroup && !thread.participants.includes(recipientMemberId)) {
          continue;
        }

        // Enforce private thread participant restriction on delivery too
        if (
          (thread.kind === "dm" || thread.isPrivate) &&
          !thread.participants.includes(recipientMemberId)
        ) {
          continue;
        }

        // Group mentionOnly gate: unmentioned bots never receive deliveries in mentionOnly channels
        // (except explicit direct kickoff invitations during dynamic group creation)
        const isKickoffDirect =
          Boolean(internalOpts?.isDynamicGroupKickoff) &&
          thread.isDynamicGroup &&
          reason === "direct";
        if (
          thread.kind === "channel" &&
          Boolean(thread.settings?.mentionOnly) &&
          isBotMemberKind(pm.kind) &&
          !actor.isSystem &&
          !isKickoffDirect &&
          !explicitlyMentionedMemberIds.has(recipientMemberId)
        ) {
          continue;
        }

        // Security invariant: @ never grants project access to unauthorized human users
        if (pm.kind === "human" && pm.userId && !t.isGlobal) {
          const canAccess = this.authService.canUserAccessProject(pm.userId, projectId);
          if (!canAccess) {
            continue;
          }
        }

        const isSelf = Boolean(actor.memberId && actor.memberId === recipientMemberId);
        const wake = evaluateOrgMessageWake({
          msgType: data.msgType,
          senderKind,
          recipientKind: pm.kind,
          deliveryReason: reason,
          threadKind: thread.kind,
          hasNeedsYou,
          isSelf,
        });

        if (!wake.shouldDeliver) {
          if (wake.heldReason) {
            const heldId = newId("odel");
            deliveryStmt.run(
              heldId,
              projectId,
              threadId,
              messageId,
              recipientMemberId,
              pm.userId ?? null,
              reason,
              0,
              "held",
              wake.heldReason,
              now,
              now,
            );
            const row = this.db
              .prepare(`SELECT * FROM ${t.orgDeliveries} WHERE id = ? LIMIT 1`)
              .get(heldId) as DeliveryRow | undefined;
            if (row) createdDeliveries.push(mapDeliveryRow(row));
          }
          continue;
        }

        const delId = newId("odel");
        const isHeldByGuardrail = Boolean(forceHoldReason && isBotMemberKind(pm.kind));
        deliveryStmt.run(
          delId,
          projectId,
          threadId,
          messageId,
          recipientMemberId,
          pm.userId ?? null,
          reason,
          wake.shouldWake && !isHeldByGuardrail ? 1 : 0,
          isHeldByGuardrail ? "held" : "unread",
          isHeldByGuardrail ? forceHoldReason : wake.heldReason,
          now,
          now,
        );
        const row = this.db
          .prepare(`SELECT * FROM ${t.orgDeliveries} WHERE id = ? LIMIT 1`)
          .get(delId) as DeliveryRow | undefined;
        if (row) createdDeliveries.push(mapDeliveryRow(row));

        if (pm.kind === "human" && pm.userId) {
          if (wake.shouldWake || INBOX_UNREAD_REASON_SET.has(reason)) {
            notifiedHumanUserIds.add(pm.userId);
          }
        } else if (isBotMemberKind(pm.kind) && wake.shouldWake) {
          // Always pass through to onBotWakeRequested so held turns are persisted in bot_turns
          wakeBotTargets.push({ memberId: pm.memberId, deliveryId: delId });
        }
      }
    })();

    // Realtime WebSocket notifications strictly post-commit
    if (thread.isPrivate || thread.kind === "dm") {
      const targetUserIds = new Set<string>();
      if (actor.userId) targetUserIds.add(actor.userId);
      for (const pid of thread.participants) {
        const pm = byId.get(pid);
        if (pm?.kind === "human" && pm.userId && (t.isGlobal || this.authService.canUserAccessProject(pm.userId, projectId))) {
          targetUserIds.add(pm.userId);
        }
      }
      for (const uid of targetUserIds) {
        this.options.onUserMessageCreated?.(uid, {
          projectId,
          threadId,
          messageId,
          msgType: data.msgType,
          ts: now,
        });
      }
    } else {
      this.options.onProjectMessageCreated?.(projectId, {
        threadId,
        messageId,
        msgType: data.msgType,
        ts: now,
      });
    }

    for (const uid of notifiedHumanUserIds) {
      this.options.onInboxUpdated?.(uid);
    }

    if (forceHoldReason && wakeBotTargets.length === 0) {
      this.phase2Hooks?.recordGuardrailEvent?.({
        projectId,
        memberId: actor.memberId ?? null,
        threadId,
        messageId,
        workItemId: workItemId ?? null,
        guardrailCode: forceHoldReason,
        severity: "critical",
        summary: `消息触发防失控护栏 (${forceHoldReason})`,
        detail: guardrailDecision.detail ?? {},
      });
      const humanId = actor.memberId
        ? this.phase2Hooks?.findNearestHumanEscalationTarget?.(projectId, actor.memberId) ?? null
        : null;
      if (humanId) {
        try {
          this.postMessage(
            projectId,
            threadId,
            {
              msgType: "escalation",
              subject: `护栏拦截升级 · ${forceHoldReason}`,
              bodyMd: `线程检测到 \`${forceHoldReason}\`，已暂停自动 Bot 唤醒等待人工介入。`,
              workItemId: workItemId ?? undefined,
              recipientMemberIds: [humanId],
              idempotencyKey: `msg-esc:${threadId}:${forceHoldReason}:${Math.floor(now / 60_000)}`,
            },
            { isSystem: true },
          );
        } catch {
          // Non-fatal
        }
      }
    }

    for (const target of wakeBotTargets) {
      this.options.onBotWakeRequested?.({
        projectId,
        threadId,
        messageId,
        deliveryId: target.deliveryId,
        recipientMemberId: target.memberId,
        msgType: data.msgType,
        hopCount,
        authorMemberId: actor.memberId ?? null,
        authorUserId: actor.userId ?? null,
        workItemId,
        isPrivateThread: thread.isPrivate || thread.kind === "dm",
        senderKind,
      });
    }

    const msgRow = this.db
      .prepare(`SELECT * FROM ${t.orgMessages} WHERE id = ? LIMIT 1`)
      .get(messageId) as MessageRow;
    const hydratedMessage = this.hydrateMessages([mapMessageRow(msgRow)])[0]!;
    this.options.onMessageCommitted?.({
      projectId,
      threadId,
      message: hydratedMessage,
      deliveries: createdDeliveries,
      isPrivateThread: thread.isPrivate || thread.kind === "dm",
    });
    return {
      message: hydratedMessage,
      deliveries: createdDeliveries,
      deduplicated: false,
    };
  }

  /** Reads the raw `studio_settings.org_settings_json` opt-in flag for unified supervisor chat. */
  isUnifiedSupervisorChatEnabled(): boolean {
    try {
      const row = this.db
        .prepare("SELECT org_settings_json FROM studio_settings WHERE id = 'default' LIMIT 1")
        .get() as { org_settings_json?: string | null } | undefined;
      if (!row?.org_settings_json) return false;
      const raw = parseJson<Record<string, unknown>>(row.org_settings_json, {});
      if (raw.unified_supervisor_chat === true) return true;
      const flags =
        raw.featureFlags && typeof raw.featureFlags === "object"
          ? (raw.featureFlags as Record<string, unknown>)
          : null;
      return flags?.unified_supervisor_chat === true;
    } catch {
      return false;
    }
  }

  /** Binds `org_threads.mission_id` so subsequent `BotTurnRunner` turns inherit the mission ID. */
  bindThreadMission(
    projectId: string,
    threadId: string,
    missionId: string,
    now = Date.now(),
  ): void {
    this.db
      .prepare(
        `UPDATE org_threads
         SET mission_id = ?, updated_at = ?
         WHERE id = ? AND project_id = ?`,
      )
      .run(missionId, now, threadId, projectId);
  }

  /** Sets `supervisor_missions.origin_message_id` after the originating message is persisted. */
  setMissionOriginMessage(
    missionId: string,
    messageId: string,
    now = Date.now(),
  ): void {
    this.db
      .prepare(
        `UPDATE supervisor_missions
         SET origin_message_id = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(messageId, now, missionId);
  }

  /** Reads the raw `project_dispatch_threads` row without leaking DB handles into HTTP routes. */
  getProjectDispatchThreadRow(projectId: string): Record<string, unknown> | undefined {
    return this.db
      .prepare("SELECT * FROM project_dispatch_threads WHERE project_id = ? LIMIT 1")
      .get(projectId) as Record<string, unknown> | undefined;
  }

  /** Updates `project_dispatch_threads` status/goal/digest when unified chat accepts a turn. */
  markDispatchThreadPlanning(
    projectId: string,
    goal: string,
    digest: string,
    now = Date.now(),
  ): void {
    this.db
      .prepare(
        `UPDATE project_dispatch_threads
         SET status = 'planning',
             active_goal = CASE WHEN ? <> '' THEN ? ELSE active_goal END,
             latest_digest = ?,
             last_error = NULL,
             updated_at = ?
         WHERE project_id = ?`,
      )
      .run(goal, goal, digest, now, projectId);
  }

  /**
   * Idempotently mirrors historical `dispatch_messages` into the project director Bot's `home`
   * thread, preserving chronological `created_at` epoch ms and full `payload_json` (plus mapped
   * `cardKind` for rich cards). Strictly silent: zero `org_deliveries`, zero bot wake storms.
   */
  backfillLegacyDispatchMessagesToHomeThread(
    projectId: string,
  ): LegacyDispatchBackfillResult {
    const director = this.memberProfileService.getProjectDirectorMember(projectId);
    if (!director || !isBotMemberKind(director.kind)) {
      return {
        migrated: 0,
        skipped: 0,
        threadId: null,
        directorMemberId: null,
      };
    }

    const homeThread = this.ensureHomeThread(
      projectId,
      director.memberId,
      director.displayName?.trim() || "项目总管对话",
    );

    const pendingRows = this.db
      .prepare(
        `SELECT dm.id, dm.project_id, dm.role, dm.kind, dm.content_md, dm.payload_json,
                dm.status, dm.decision_choice, dm.author_user_id, dm.author_member_id,
                dm.resolved_by_user_id, dm.resolved_by_member_id, dm.created_at, dm.resolved_at
         FROM dispatch_messages dm
         WHERE dm.project_id = ?
           AND NOT EXISTS (
             SELECT 1 FROM org_messages om WHERE om.source_dispatch_message_id = dm.id
           )
         ORDER BY dm.created_at ASC, dm.rowid ASC`,
      )
      .all(projectId) as LegacyDispatchMessageRow[];

    if (pendingRows.length === 0) {
      return {
        migrated: 0,
        skipped: 0,
        threadId: homeThread.id,
        directorMemberId: director.memberId,
      };
    }

    const defaultHumanAuthor =
      (this.db
        .prepare(
          `SELECT pm.member_id, m.user_id
           FROM project_members pm
           INNER JOIN members m ON m.id = pm.member_id
           WHERE pm.project_id = ?
             AND pm.enabled = 1
             AND m.kind = 'human'
             AND m.is_active = 1
           ORDER BY CASE pm.org_role WHEN 'owner' THEN 0 ELSE 1 END, pm.joined_at ASC
           LIMIT 1`,
        )
        .get(projectId) as { member_id: string; user_id: string | null } | undefined) ??
      (this.db
        .prepare(
          `SELECT m.id AS member_id, m.user_id
           FROM members m
           WHERE m.kind = 'human'
             AND m.is_active = 1
           ORDER BY m.created_at ASC, m.rowid ASC
           LIMIT 1`,
        )
        .get() as { member_id: string; user_id: string | null } | undefined) ??
      null;

    let migrated = 0;
    let skipped = 0;
    let maxCreatedAt = 0;

    this.db.transaction(() => {
      const findExistingByIdem = this.db.prepare(
        `SELECT id, source_dispatch_message_id
         FROM org_messages
         WHERE project_id = ? AND idempotency_key IN (?, ?, ?)
         LIMIT 1`,
      );
      const findExistingByCardKey = this.db.prepare(
        `SELECT id, source_dispatch_message_id
         FROM org_messages
         WHERE project_id = ? AND idempotency_key = ?
         LIMIT 1`,
      );
      const linkSourceId = this.db.prepare(
        `UPDATE org_messages
         SET source_dispatch_message_id = ?
         WHERE id = ? AND source_dispatch_message_id IS NULL`,
      );
      const insertStmt = this.db.prepare(
        `INSERT OR IGNORE INTO org_messages (
           id, project_id, thread_id, msg_type, author_member_id, author_user_id,
           reply_to_message_id, work_item_id, subject, body_md, payload_json,
           hop_count, idempotency_key, source_dispatch_message_id, version, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?, ?, 0, ?, ?, 1, ?)`,
      );

      const progressCapsuleRows = this.db
        .prepare(
          `SELECT payload_json FROM org_messages
           WHERE thread_id = ? AND json_extract(payload_json, '$.cardKind') = 'progress_capsule'`,
        )
        .all(homeThread.id) as Array<{ payload_json: string }>;
      const capsuleTicketIds = new Set<string>();
      const capsuleMissionIds = new Set<string>();
      for (const cr of progressCapsuleRows) {
        const cp = parseJson<Record<string, unknown>>(cr.payload_json, {});
        if (typeof cp.missionId === "string" && cp.missionId.trim()) {
          capsuleMissionIds.add(cp.missionId.trim());
        }
        const jobs = Array.isArray(cp.jobs) ? cp.jobs : [];
        for (const job of jobs) {
          if (job && typeof job === "object") {
            const jid = (job as { id?: unknown; ticketId?: unknown }).id ?? (job as { ticketId?: unknown }).ticketId;
            if (typeof jid === "string" && jid.trim()) {
              capsuleTicketIds.add(jid.trim());
            }
          }
        }
      }

      for (const dm of pendingRows) {
        const rawPayload = parseJson<Record<string, unknown>>(dm.payload_json, {});
        if (dm.kind === "error") {
          const errTicketId =
            typeof rawPayload.ticketId === "string" ? rawPayload.ticketId.trim() : "";
          const errMissionId =
            typeof rawPayload.missionId === "string" ? rawPayload.missionId.trim() : "";
          if (
            errTicketId &&
            (rawPayload.coveredByProgressCapsule === true ||
              capsuleTicketIds.has(errTicketId) ||
              (errMissionId && capsuleMissionIds.has(errMissionId)))
          ) {
            skipped += 1;
            continue;
          }
        }
        const legacyKey = `legacy-dispatch:${dm.id}`;
        const mentionKey = `dispatch-mention:${dm.id}`;
        const cardDirectKey = `card:${dm.kind}:${dm.id}`;
        const preExisting =
          (findExistingByIdem.get(projectId, legacyKey, mentionKey, cardDirectKey) as
            | { id: string; source_dispatch_message_id: string | null }
            | undefined) ??
          (dm.kind === "outcome_card" &&
          typeof rawPayload.ticketId === "string" &&
          rawPayload.ticketId.trim()
            ? (findExistingByCardKey.get(
                projectId,
                `card:outcome_card:${rawPayload.ticketId.trim()}`,
              ) as { id: string; source_dispatch_message_id: string | null } | undefined)
            : undefined) ??
          (rawPayload.creativeReportCard &&
          typeof rawPayload.creativeReportCard === "object" &&
          typeof (rawPayload.creativeReportCard as { planId?: unknown }).planId === "string"
            ? (findExistingByCardKey.get(
                projectId,
                `card:explore_plan_card:${(rawPayload.creativeReportCard as { planId: string }).planId}`,
              ) as { id: string; source_dispatch_message_id: string | null } | undefined)
            : undefined);
        if (preExisting) {
          if (!preExisting.source_dispatch_message_id) {
            linkSourceId.run(dm.id, preExisting.id);
          }
          skipped += 1;
          continue;
        }
        let msgType: OrgMessage["msgType"] = "chat";
        let cardKind: StructuredOrgCardKind | undefined;
        if (dm.kind === "progress_capsule") {
          msgType = "status";
          cardKind = "progress_capsule";
        } else if (dm.kind === "decision_card") {
          msgType = "decision";
          cardKind = "decision_card";
        } else if (dm.kind === "outcome_card") {
          msgType = "report";
          cardKind = "outcome_card";
        } else if (dm.kind === "error") {
          msgType = "system";
        } else if (
          (rawPayload.creativeReportCard && typeof rawPayload.creativeReportCard === "object") ||
          rawPayload.cardKind === "explore_plan_card"
        ) {
          msgType = "report";
          cardKind = "explore_plan_card";
        } else if (rawPayload.cardKind === "mission_summary") {
          msgType = "report";
          cardKind = "mission_summary";
        } else if (dm.role === "system") {
          msgType = "system";
        }

        const payloadToStore: Record<string, unknown> = {
          ...rawPayload,
          ...(cardKind ? { cardKind } : {}),
          cardStatus: dm.status,
          ...(dm.decision_choice !== null && dm.decision_choice !== undefined
            ? { decisionChoice: dm.decision_choice }
            : {}),
          ...(dm.resolved_at !== null && dm.resolved_at !== undefined
            ? { resolvedAt: dm.resolved_at }
            : {}),
          ...(dm.resolved_by_user_id ? { resolvedByUserId: dm.resolved_by_user_id } : {}),
          ...(dm.resolved_by_member_id ? { resolvedByMemberId: dm.resolved_by_member_id } : {}),
          sourceDispatchMessageId: dm.id,
          dispatchMessageId: dm.id,
          legacyRole: dm.role,
          legacyKind: dm.kind,
          backfilledFromDispatch: true,
        };

        const authorMemberId =
          dm.role === "dispatcher"
            ? director.memberId
            : dm.role === "user"
              ? (dm.author_member_id ?? defaultHumanAuthor?.member_id ?? null)
              : null;
        const authorUserId =
          dm.role === "user"
            ? (dm.author_user_id ?? defaultHumanAuthor?.user_id ?? null)
            : null;
        const subject =
          typeof rawPayload.title === "string" ? rawPayload.title.slice(0, 160) : "";

        const res = insertStmt.run(
          newId("omsg"),
          projectId,
          homeThread.id,
          msgType,
          authorMemberId,
          authorUserId,
          subject,
          dm.content_md ?? "",
          stringifyJson(payloadToStore),
          legacyKey,
          dm.id,
          dm.created_at,
        );
        if (res.changes > 0) {
          migrated += 1;
          if (dm.created_at > maxCreatedAt) maxCreatedAt = dm.created_at;
        } else {
          skipped += 1;
        }
      }

      if (migrated > 0) {
        this.db
          .prepare(
            `UPDATE org_threads
             SET updated_at = MAX(updated_at, ?)
             WHERE id = ?`,
          )
          .run(maxCreatedAt, homeThread.id);
      }
    })();

    return {
      migrated,
      skipped,
      threadId: homeThread.id,
      directorMemberId: director.memberId,
    };
  }

  /**
   * Idempotently posts or updates a structured rich-media card in an `org_threads` thread
   * (explicit `threadId`, or resolved via `missionId` / `ownerMemberId` / active director).
   * Never creates `org_deliveries`, never wakes bots, and never triggers unread inbox storms.
   */
  postStructuredCardToThread(input: PostStructuredCardInput): {
    threadId: string | null;
    message: HydratedOrgMessage | null;
    created: boolean;
    updated: boolean;
    skipped: boolean;
  } {
    const result = upsertStructuredCardMessageInDb(this.db, input);
    if (result.message && result.threadId && (result.created || result.updated)) {
      const threadRow = this.db
        .prepare("SELECT kind, is_private, participants_json FROM org_threads WHERE id = ? LIMIT 1")
        .get(result.threadId) as
        | { kind: string; is_private: number; participants_json: string }
        | undefined;
      const isPrivate = Boolean(
        threadRow && (threadRow.is_private === 1 || threadRow.kind === "dm"),
      );
      if (isPrivate && threadRow) {
        const participantIds = parseJson<string[]>(threadRow.participants_json, []);
        if (participantIds.length > 0) {
          const ph = participantIds.map(() => "?").join(", ");
          const userRows = this.db
            .prepare(
              `SELECT user_id FROM members
               WHERE id IN (${ph}) AND kind = 'human' AND user_id IS NOT NULL`,
            )
            .all(...participantIds) as Array<{ user_id: string }>;
          for (const u of userRows) {
            if (result.updated && !result.created) {
              this.options.onUserMessageUpdated?.(u.user_id, {
                projectId: input.projectId,
                threadId: result.threadId,
                messageId: result.message.id,
                msgType: result.message.msgType,
                ts: Date.now(),
              });
            } else {
              this.options.onUserMessageCreated?.(u.user_id, {
                projectId: input.projectId,
                threadId: result.threadId,
                messageId: result.message.id,
                msgType: result.message.msgType,
                ts: result.message.createdAt,
              });
            }
          }
        }
      } else if (result.updated && !result.created) {
        this.options.onProjectMessageUpdated?.(input.projectId, {
          threadId: result.threadId,
          messageId: result.message.id,
          msgType: result.message.msgType,
          ts: Date.now(),
        });
      } else {
        this.options.onProjectMessageCreated?.(input.projectId, {
          threadId: result.threadId,
          messageId: result.message.id,
          msgType: result.message.msgType,
          ts: result.message.createdAt,
        });
      }
      return {
        ...result,
        message: this.hydrateMessages([result.message])[0]!,
      };
    }
    return {
      ...result,
      message: result.message ? this.hydrateMessages([result.message])[0]! : null,
    };
  }

  /**
   * Records a user message (and optional deterministic 0-token reply) into an `org_threads` thread
   * WITHOUT creating `org_deliveries`, waking any Bot, or triggering unread inbox storms.
   * Used for fast-path slash commands / waiting_human replies and silent `mode="explore"` sends.
   */
  recordFastPathExchangeInThread(
    projectId: string,
    threadId: string,
    input: {
      userBodyMd: string;
      userPayload?: Record<string, unknown>;
      replyBodyMd?: string | null;
      replySubject?: string;
      replyPayload?: Record<string, unknown>;
      replyAuthorMemberId?: string | null;
      action?: string;
      idempotencyKey?: string | null;
      author: OrgMessageBusActor;
      workItemId?: string | null;
    },
  ): {
    userMessage: HydratedOrgMessage;
    replyMessage: HydratedOrgMessage | null;
    deduplicated: boolean;
  } {
    const thread = this.getThread(projectId, threadId, input.author);
    if (thread.archivedAt !== null && thread.archivedAt !== undefined && !input.author.isSystem) {
      throw new ServiceError("线程已归档，请先恢复后再发送消息", 409, "THREAD_ARCHIVED");
    }
    if (thread.isDynamicGroup && thread.groupStatus !== "active" && !input.author.isSystem) {
      throw new ServiceError("动态群聊已结束，无法继续发言", 409, "DYNAMIC_GROUP_CONCLUDED");
    }

    const idempotencyKey = input.idempotencyKey?.trim() || null;
    if (idempotencyKey) {
      const existingUser = this.db
        .prepare(
          `SELECT * FROM org_messages
           WHERE project_id = ? AND idempotency_key = ?
           LIMIT 1`,
        )
        .get(projectId, idempotencyKey) as MessageRow | undefined;
      if (existingUser) {
        const existingReply = this.db
          .prepare(
            `SELECT * FROM org_messages
             WHERE project_id = ? AND idempotency_key = ?
             LIMIT 1`,
          )
          .get(projectId, `${idempotencyKey}:reply`) as MessageRow | undefined;
        return {
          userMessage: this.hydrateMessages([mapMessageRow(existingUser)])[0]!,
          replyMessage: existingReply
            ? this.hydrateMessages([mapMessageRow(existingReply)])[0]!
            : null,
          deduplicated: true,
        };
      }
    }

    const now = Date.now();
    const userMsgId = newId("omsg");
    const hasReply = Boolean(input.replyBodyMd?.trim());
    const replyMsgId = hasReply ? newId("omsg") : null;
    const workItemId = input.workItemId ?? thread.workItemId ?? null;

    this.db.transaction(() => {
      const insertStmt = this.db.prepare(
        `INSERT INTO org_messages (
           id, project_id, thread_id, msg_type, author_member_id, author_user_id,
           reply_to_message_id, work_item_id, subject, body_md, payload_json,
           hop_count, idempotency_key, version, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, 1, ?)`,
      );
      insertStmt.run(
        userMsgId,
        projectId,
        threadId,
        "chat",
        input.author.memberId ?? null,
        input.author.userId ?? null,
        null,
        workItemId,
        "",
        input.userBodyMd,
        stringifyJson(input.userPayload ?? {}),
        idempotencyKey,
        now,
      );
      if (hasReply && replyMsgId) {
        insertStmt.run(
          replyMsgId,
          projectId,
          threadId,
          "status",
          input.replyAuthorMemberId ?? null,
          null,
          userMsgId,
          workItemId,
          (input.replySubject ?? "").slice(0, 160),
          input.replyBodyMd!.trim(),
          stringifyJson({
            ...(input.replyPayload ?? {}),
            fastPath: true,
            ...(input.action ? { action: input.action } : {}),
          }),
          idempotencyKey ? `${idempotencyKey}:reply` : null,
          now + 1,
        );
      }
      this.db
        .prepare("UPDATE org_threads SET version = version + 1, updated_at = ? WHERE id = ?")
        .run(hasReply ? now + 1 : now, threadId);
    })();

    const userRow = this.db
      .prepare("SELECT * FROM org_messages WHERE id = ? LIMIT 1")
      .get(userMsgId) as MessageRow;
    const replyRow = replyMsgId
      ? (this.db
          .prepare("SELECT * FROM org_messages WHERE id = ? LIMIT 1")
          .get(replyMsgId) as MessageRow)
      : undefined;

    const notify = (msgId: string, msgType: string, ts: number) => {
      if (thread.isPrivate || thread.kind === "dm") {
        if (input.author.userId) {
          this.options.onUserMessageCreated?.(input.author.userId, {
            projectId,
            threadId,
            messageId: msgId,
            msgType,
            ts,
          });
        }
      } else {
        this.options.onProjectMessageCreated?.(projectId, {
          threadId,
          messageId: msgId,
          msgType,
          ts,
        });
      }
    };
    notify(userMsgId, "chat", now);
    if (replyMsgId) {
      notify(replyMsgId, "status", now + 1);
    }

    return {
      userMessage: this.hydrateMessages([mapMessageRow(userRow)])[0]!,
      replyMessage: replyRow ? this.hydrateMessages([mapMessageRow(replyRow)])[0]! : null,
      deduplicated: false,
    };
  }

  /** Mirrors `@` mentions typed in classic project chat into the org delivery bus. */
  mirrorDispatchMentions(
    projectId: string,
    text: string,
    author: { userId: string; memberId: string },
    sourceDispatchMessageId: string,
  ): void {
    const mentions = extractMentionsWithOffsets(text);
    if (mentions.length === 0) return;

    const director = this.memberProfileService.getProjectDirectorMember(projectId);
    const ownerMemberId = director?.memberId ?? author.memberId;
    const thread = this.ensureHomeThread(projectId, ownerMemberId, director?.displayName ?? "项目总管对话");
    this.postMessage(
      projectId,
      thread.id,
      {
        msgType: "chat",
        subject: "",
        bodyMd: text.slice(0, 4000),
        payload: { sourceDispatchMessageId },
        idempotencyKey: `dispatch-mention:${sourceDispatchMessageId}`,
      },
      { userId: author.userId, memberId: author.memberId },
    );
  }

  countUnreadMentionsForUser(userId: string, memberId: string | null): number {
    let total = 0;
    for (const tbl of ["org_deliveries", "studio_global_org_deliveries"] as const) {
      const row = (
        memberId
          ? this.db
              .prepare(
                `SELECT COUNT(*) AS cnt FROM ${tbl}
                 WHERE (recipient_user_id = ? OR recipient_member_id = ?)
                   AND status = 'unread'
                   AND reason IN (${INBOX_UNREAD_REASON_PLACEHOLDERS})`,
              )
              .get(userId, memberId, ...INBOX_UNREAD_REASONS)
          : this.db
              .prepare(
                `SELECT COUNT(*) AS cnt FROM ${tbl}
                 WHERE recipient_user_id = ?
                   AND status = 'unread'
                   AND reason IN (${INBOX_UNREAD_REASON_PLACEHOLDERS})`,
              )
              .get(userId, ...INBOX_UNREAD_REASONS)
      ) as { cnt: number };
      total += row?.cnt ?? 0;
    }
    return total;
  }

  listUserInboxDeliveries(
    _user: AuthUser,
    memberId: string | null,
    allowedProjectIds: Set<string> | null,
    opts?: { includeRead?: boolean; limit?: number },
  ): {
    deliveries: OrgInboxMessageItem[];
    directorDigests: OrgInboxMessageItem[];
    unreadMentions: number;
    unreadMessages: number;
  } {
    const limit = Math.max(1, Math.min(200, opts?.limit ?? 80));
    const statusClause = opts?.includeRead ? "d.status IN ('unread', 'read', 'acted')" : "d.status = 'unread'";
    const projRows = (
      memberId
        ? this.db
            .prepare(
              `SELECT d.*, t.title AS thread_title, t.kind AS thread_kind, p.name AS project_name
               FROM org_deliveries d
               INNER JOIN org_threads t ON t.id = d.thread_id
               INNER JOIN projects p ON p.id = d.project_id
               WHERE (d.recipient_user_id = ? OR d.recipient_member_id = ?)
                 AND ${statusClause}
                 AND d.reason IN (${INBOX_UNREAD_REASON_PLACEHOLDERS})
               ORDER BY d.created_at DESC
               LIMIT ?`,
            )
            .all(_user.id, memberId, ...INBOX_UNREAD_REASONS, limit)
        : this.db
            .prepare(
              `SELECT d.*, t.title AS thread_title, t.kind AS thread_kind, p.name AS project_name
               FROM org_deliveries d
               INNER JOIN org_threads t ON t.id = d.thread_id
               INNER JOIN projects p ON p.id = d.project_id
               WHERE d.recipient_user_id = ?
                 AND ${statusClause}
                 AND d.reason IN (${INBOX_UNREAD_REASON_PLACEHOLDERS})
               ORDER BY d.created_at DESC
               LIMIT ?`,
            )
            .all(_user.id, ...INBOX_UNREAD_REASONS, limit)
    ) as Array<
      DeliveryRow & { thread_title: string; thread_kind: string; project_name: string }
    >;

    const globalRows = (
      memberId
        ? this.db
            .prepare(
              `SELECT d.*, t.title AS thread_title, t.kind AS thread_kind, '全局协作' AS project_name
               FROM studio_global_org_deliveries d
               INNER JOIN studio_global_org_threads t ON t.id = d.thread_id
               WHERE (d.recipient_user_id = ? OR d.recipient_member_id = ?)
                 AND ${statusClause}
                 AND d.reason IN (${INBOX_UNREAD_REASON_PLACEHOLDERS})
               ORDER BY d.created_at DESC
               LIMIT ?`,
            )
            .all(_user.id, memberId, ...INBOX_UNREAD_REASONS, limit)
        : this.db
            .prepare(
              `SELECT d.*, t.title AS thread_title, t.kind AS thread_kind, '全局协作' AS project_name
               FROM studio_global_org_deliveries d
               INNER JOIN studio_global_org_threads t ON t.id = d.thread_id
               WHERE d.recipient_user_id = ?
                 AND ${statusClause}
                 AND d.reason IN (${INBOX_UNREAD_REASON_PLACEHOLDERS})
               ORDER BY d.created_at DESC
               LIMIT ?`,
            )
            .all(_user.id, ...INBOX_UNREAD_REASONS, limit)
    ) as Array<
      DeliveryRow & { thread_title: string; thread_kind: string; project_name: string }
    >;

    const visibleRows = [
      ...projRows.filter((r) => !allowedProjectIds || allowedProjectIds.has(r.project_id)),
      ...globalRows,
    ]
      .sort((a, b) => b.created_at - a.created_at)
      .slice(0, limit);

    const projectMessageIds: string[] = [];
    const globalMessageIds: string[] = [];
    const seenMsgIds = new Set<string>();
    for (const r of visibleRows) {
      if (seenMsgIds.has(r.message_id)) continue;
      seenMsgIds.add(r.message_id);
      if (getOrgScopedTables(r.project_id).isGlobal) globalMessageIds.push(r.message_id);
      else projectMessageIds.push(r.message_id);
    }
    const messagesById = new Map<string, OrgMessage>();
    const loadMsgs = (tableName: string, ids: string[]) => {
      if (ids.length === 0) return;
      const ph = ids.map(() => "?").join(", ");
      const msgRows = this.db
        .prepare(`SELECT * FROM ${tableName} WHERE id IN (${ph})`)
        .all(...ids) as MessageRow[];
      for (const m of this.hydrateMessages(msgRows.map(mapMessageRow))) {
        messagesById.set(m.id, m);
      }
    };
    loadMsgs("org_messages", projectMessageIds);
    loadMsgs("studio_global_org_messages", globalMessageIds);

    const deliveries: OrgInboxMessageItem[] = [];
    const directorDigests: OrgInboxMessageItem[] = [];
    let unreadMentions = 0;
    let unreadMessages = 0;

    for (const r of visibleRows) {
      const message = messagesById.get(r.message_id);
      if (!message) continue;
      const delivery = mapDeliveryRow(r);
      const item: OrgInboxMessageItem = {
        delivery,
        message,
        threadTitle: r.thread_title ?? "",
        threadKind: OrgThreadKindSchema.catch("channel").parse(r.thread_kind),
        projectName: r.project_name,
      };
      if (delivery.status === "unread" && INBOX_UNREAD_REASON_SET.has(delivery.reason)) {
        unreadMessages += 1;
        unreadMentions += 1;
      }
      if (delivery.reason === "digest") {
        directorDigests.push(item);
      } else {
        deliveries.push(item);
      }
    }

    return { deliveries, directorDigests, unreadMentions, unreadMessages };
  }

  updateDeliveryStatus(
    messageId: string,
    recipientMemberId: string,
    userId: string,
    action: "read" | "act" | "dismiss",
    expectedVersion?: number,
  ): OrgDelivery {
    let targetTable: "org_deliveries" | "studio_global_org_deliveries" = "org_deliveries";
    let found = this.db
      .prepare(
        `SELECT * FROM org_deliveries
         WHERE message_id = ? AND (recipient_member_id = ? OR recipient_user_id = ?)
         LIMIT 1`,
      )
      .get(messageId, recipientMemberId, userId) as DeliveryRow | undefined;
    if (!found) {
      targetTable = "studio_global_org_deliveries";
      found = this.db
        .prepare(
          `SELECT * FROM studio_global_org_deliveries
           WHERE message_id = ? AND (recipient_member_id = ? OR recipient_user_id = ?)
           LIMIT 1`,
        )
        .get(messageId, recipientMemberId, userId) as DeliveryRow | undefined;
    }
    const row = assertFound(found, "Delivery not found", "DELIVERY_NOT_FOUND");
    if (expectedVersion !== undefined && row.version !== expectedVersion) {
      throw new ServiceError("投递状态版本冲突，请刷新后重试", 409, "DELIVERY_VERSION_CONFLICT");
    }

    const now = Date.now();
    const nextStatus = action === "read" ? "read" : action === "act" ? "acted" : "dismissed";
    const readAt = row.read_at ?? now;
    const actedAt = action === "act" ? now : row.acted_at;

    const res = this.db
      .prepare(
        `UPDATE ${targetTable} SET
           status = ?, read_at = ?, acted_at = ?, version = version + 1, updated_at = ?
         WHERE id = ? AND version = ?`,
      )
      .run(nextStatus, readAt, actedAt, now, row.id, row.version);
    if (res.changes === 0) {
      throw new ServiceError("投递状态版本冲突，请刷新后重试", 409, "DELIVERY_VERSION_CONFLICT");
    }

    this.options.onInboxUpdated?.(userId);
    return mapDeliveryRow(
      this.db.prepare(`SELECT * FROM ${targetTable} WHERE id = ? LIMIT 1`).get(row.id) as DeliveryRow,
    );
  }

  markAllDeliveriesRead(recipientMemberId: string, userId: string, projectId?: string): number {
    const now = Date.now();
    let totalChanges = 0;
    if (projectId) {
      const tbl = getOrgScopedTables(projectId).orgDeliveries;
      totalChanges = this.db
        .prepare(
          `UPDATE ${tbl} SET
             status = 'read', read_at = COALESCE(read_at, ?),
             version = version + 1, updated_at = ?
           WHERE project_id = ? AND (recipient_member_id = ? OR recipient_user_id = ?)
             AND status = 'unread'`,
        )
        .run(now, now, projectId, recipientMemberId, userId).changes;
    } else {
      for (const tbl of ["org_deliveries", "studio_global_org_deliveries"] as const) {
        totalChanges += this.db
          .prepare(
            `UPDATE ${tbl} SET
               status = 'read', read_at = COALESCE(read_at, ?),
               version = version + 1, updated_at = ?
             WHERE (recipient_member_id = ? OR recipient_user_id = ?)
               AND status = 'unread'`,
          )
          .run(now, now, recipientMemberId, userId).changes;
      }
    }
    if (totalChanges > 0) {
      this.options.onInboxUpdated?.(userId);
    }
    return totalChanges;
  }

  markThreadDeliveriesRead(
    projectId: string,
    threadId: string,
    recipientMemberId: string | null,
    userId: string,
  ): number {
    const tbl = getOrgScopedTables(projectId).orgDeliveries;
    const now = Date.now();
    const res = recipientMemberId
      ? this.db
          .prepare(
            `UPDATE ${tbl} SET
               status = 'read', read_at = COALESCE(read_at, ?),
               version = version + 1, updated_at = ?
             WHERE project_id = ? AND thread_id = ?
               AND (recipient_member_id = ? OR recipient_user_id = ?)
               AND status = 'unread'`,
          )
          .run(now, now, projectId, threadId, recipientMemberId, userId)
      : this.db
          .prepare(
            `UPDATE ${tbl} SET
               status = 'read', read_at = COALESCE(read_at, ?),
               version = version + 1, updated_at = ?
             WHERE project_id = ? AND thread_id = ?
               AND recipient_user_id = ?
               AND status = 'unread'`,
          )
          .run(now, now, projectId, threadId, userId);
    if (res.changes > 0) {
      this.options.onInboxUpdated?.(userId);
    }
    return res.changes;
  }
}

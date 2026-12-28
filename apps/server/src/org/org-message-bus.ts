import crypto from "node:crypto";
import type Database from "better-sqlite3";
import { z } from "zod";
import {
  BotTurnStatusSchema,
  CreateOrgThreadInputSchema,
  ListOrgThreadsQuerySchema,
  OrgDeliveryReasonSchema,
  OrgDeliveryStatusSchema,
  OrgMessageTypeSchema,
  OrgThreadKindSchema,
  OrgThreadSettingsSchema,
  PostOrgMessageInputSchema,
  StructuredMentionSchema,
  UpdateOrgThreadInputSchema,
  auditCoordinatorBoundary,
  evaluateOrgMessageWake,
  extractMentionsWithOffsets,
  extractStructuredMentionsFromPayload,
  findMarkdownCodeRanges,
  formatCoordinatorBoundaryRejection,
  isBotMemberKind,
  isOffsetInsideRanges,
  type BotTurnStatus,
  type ListOrgThreadsQuery,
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
} from "@gamestudio/protocol";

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
  version: number;
  created_at: number;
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

function mapThreadRow(row: ThreadRow): OrgThread {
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
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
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
      const pm = this.db
        .prepare(
          `SELECT org_role FROM project_members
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
    if (this.isProjectOwnerOrAdmin(thread.projectId, actor)) {
      return true;
    }
    if (actor.memberId && thread.participants.includes(actor.memberId)) {
      return true;
    }
    if (actor.memberId && thread.ownerMemberId === actor.memberId) {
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
    const chunkSize = 200;
    for (let i = 0; i < threadIds.length; i += chunkSize) {
      const chunk = threadIds.slice(i, i + chunkSize);
      const placeholders = chunk.map(() => "?").join(", ");
      const rows = this.db
        .prepare(
          `SELECT thread_id, status
           FROM bot_turns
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
    return assertFound(
      this.db
        .prepare("SELECT * FROM org_threads WHERE id = ? AND project_id = ? LIMIT 1")
        .get(threadId, projectId) as ThreadRow | undefined,
      `Thread '${threadId}' not found`,
      "THREAD_NOT_FOUND",
    );
  }

  private hydrateMessages(messages: OrgMessage[]): HydratedOrgMessage[] {
    if (messages.length === 0) return [];

    // 1. Batch query org_mentions with a single IN clause per chunk (no N+1)
    const messageIds = Array.from(new Set(messages.map((m) => m.id)));
    const mentionRowsByMsg = new Map<string, MentionRow[]>();
    const chunkSize = 500;
    for (let i = 0; i < messageIds.length; i += chunkSize) {
      const chunk = messageIds.slice(i, i + chunkSize);
      const placeholders = chunk.map(() => "?").join(", ");
      const rows = this.db
        .prepare(
          `SELECT id, project_id, message_id, mention_kind, mention_key, resolved_member_id, created_at
           FROM org_mentions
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

    return messages.map((m) => {
      const author = m.authorMemberId ? summaries.get(m.authorMemberId) : undefined;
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
        ...(author ? { authorDisplayName: author.displayName, authorKind: author.kind } : {}),
        mentions: hydrated,
      };
    });
  }

  ensureHomeThread(projectId: string, memberId: string, title?: string): OrgThread {
    const findExisting = () =>
      this.db
        .prepare(
          `SELECT * FROM org_threads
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
      `INSERT OR IGNORE INTO org_threads (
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

    const participants = new Set<string>(data.participants);
    if (actor.memberId) participants.add(actor.memberId);
    const isPrivate = data.kind === "dm" ? true : Boolean(data.isPrivate);
    const settings = OrgThreadSettingsSchema.parse(data.settings ?? {});
    const description = data.description ?? "";
    const now = Date.now();
    const id = newId("othread");

    this.db
      .prepare(
        `INSERT INTO org_threads (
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
        this.db.prepare("SELECT * FROM org_threads WHERE id = ? LIMIT 1").get(id) as ThreadRow,
      ),
      activeTurnStatus: null,
    };
  }

  listThreads(
    projectId: string,
    actor: OrgMessageBusActor,
    rawQuery?: Partial<ListOrgThreadsQuery>,
  ): OrgThread[] {
    const query = parseWithSchema(ListOrgThreadsQuerySchema, rawQuery ?? {}, "INVALID_THREADS_QUERY");
    const rows = (
      query.includeArchived
        ? this.db
            .prepare(
              `SELECT * FROM org_threads
               WHERE project_id = ?
               ORDER BY updated_at DESC`,
            )
            .all(projectId)
        : this.db
            .prepare(
              `SELECT * FROM org_threads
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
    if (memberId && (!allowedKinds || allowedKinds.has("item"))) {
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
          `SELECT DISTINCT thread_id FROM org_messages
           WHERE project_id = ? AND author_member_id = ?
           UNION
           SELECT DISTINCT thread_id FROM org_deliveries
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
           FROM org_deliveries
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
          `SELECT body_md FROM org_messages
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

  getThread(projectId: string, threadId: string, actor: OrgMessageBusActor): OrgThread {
    const row = this.loadThreadRowOrThrow(projectId, threadId);
    const thread = mapThreadRow(row);
    if (!this.canViewThread(thread, actor)) {
      throw new ServiceError("无权访问此私信线程", 403, "DM_FORBIDDEN");
    }
    return this.attachActiveTurnStatus(projectId, thread);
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

    const res = this.db
      .prepare(
        `UPDATE org_threads SET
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

    const now = Date.now();
    this.db
      .prepare(
        `UPDATE org_threads SET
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

    const now = Date.now();
    this.db
      .prepare(
        `UPDATE org_threads SET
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
  ): { thread: OrgThread; messages: HydratedOrgMessage[] } {
    const thread = this.getThread(projectId, threadId, actor);
    const rows = this.db
      .prepare(
        `SELECT * FROM org_messages
         WHERE project_id = ? AND thread_id = ?
         ORDER BY created_at ASC
         LIMIT ?`,
      )
      .all(projectId, threadId, Math.max(1, Math.min(500, limit))) as MessageRow[];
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
    const thread = this.getThread(projectId, threadId, actor);
    const row = assertFound(
      this.db
        .prepare(
          `SELECT * FROM org_messages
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

  private getMessageDeliveries(messageId: string): OrgDelivery[] {
    const rows = this.db
      .prepare("SELECT * FROM org_deliveries WHERE message_id = ? ORDER BY created_at ASC")
      .all(messageId) as DeliveryRow[];
    return rows.map(mapDeliveryRow);
  }

  postMessage(
    projectId: string,
    threadId: string,
    input: unknown,
    actor: OrgMessageBusActor,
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
    const thread = this.getThread(projectId, threadId, actor);

    // Idempotency guard
    if (data.idempotencyKey) {
      const existingMsg = this.db
        .prepare(
          `SELECT * FROM org_messages
           WHERE project_id = ? AND idempotency_key = ?
           LIMIT 1`,
        )
        .get(projectId, data.idempotencyKey) as MessageRow | undefined;
      if (existingMsg) {
        return {
          message: this.hydrateMessages([mapMessageRow(existingMsg)])[0]!,
          deliveries: this.getMessageDeliveries(existingMsg.id),
          deduplicated: true,
        };
      }
    }

    if (thread.archivedAt !== null && thread.archivedAt !== undefined && !actor.isSystem) {
      throw new ServiceError("线程已归档，请先恢复后再发送消息", 409, "THREAD_ARCHIVED");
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
            "SELECT author_member_id, hop_count FROM org_messages WHERE id = ? AND project_id = ? LIMIT 1",
          )
          .get(data.replyToMessageId, projectId) as
          | { author_member_id: string | null; hop_count: number }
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

    const guardrailDecision =
      !actor.isSystem && this.phase2Hooks?.checkMessageGuardrails
        ? this.phase2Hooks.checkMessageGuardrails({
            projectId,
            threadId,
            senderKind,
            msgType: data.msgType,
            bodyMd: data.bodyMd,
            hopCount,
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
          `INSERT INTO org_messages (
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
          `UPDATE org_threads SET version = version + 1, updated_at = ? WHERE id = ?`,
        )
        .run(now, threadId);

      // Append status updates as silent comment events on the linked Work Item (never wakes)
      if (data.msgType === "status" && workItemId) {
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
        `INSERT INTO org_mentions (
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
        `INSERT OR IGNORE INTO org_deliveries (
           id, project_id, thread_id, message_id, recipient_member_id, recipient_user_id,
           reason, wake_requested, status, held_reason, read_at, acted_at, version, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, 1, ?, ?)`,
      );

      for (const [recipientMemberId, reason] of recipientReasons.entries()) {
        const pm = byId.get(recipientMemberId);
        if (!pm) continue;

        // Enforce private thread participant restriction on delivery too
        if (
          (thread.kind === "dm" || thread.isPrivate) &&
          !thread.participants.includes(recipientMemberId)
        ) {
          continue;
        }

        // Group mentionOnly gate: unmentioned bots never receive deliveries in mentionOnly channels
        if (
          thread.kind === "channel" &&
          Boolean(thread.settings?.mentionOnly) &&
          isBotMemberKind(pm.kind) &&
          !actor.isSystem &&
          !explicitlyMentionedMemberIds.has(recipientMemberId)
        ) {
          continue;
        }

        // Security invariant: @ never grants project access to unauthorized human users
        if (pm.kind === "human" && pm.userId) {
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
              .prepare("SELECT * FROM org_deliveries WHERE id = ? LIMIT 1")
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
          .prepare("SELECT * FROM org_deliveries WHERE id = ? LIMIT 1")
          .get(delId) as DeliveryRow | undefined;
        if (row) createdDeliveries.push(mapDeliveryRow(row));

        if (pm.kind === "human" && pm.userId) {
          if (wake.shouldWake || reason === "mention" || reason === "role_mention" || reason === "all_mention" || reason === "digest") {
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
        if (pm?.kind === "human" && pm.userId && this.authService.canUserAccessProject(pm.userId, projectId)) {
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
      });
    }

    const msgRow = this.db
      .prepare("SELECT * FROM org_messages WHERE id = ? LIMIT 1")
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
    const row = (
      memberId
        ? this.db
            .prepare(
              `SELECT COUNT(*) AS cnt FROM org_deliveries
               WHERE (recipient_user_id = ? OR recipient_member_id = ?)
                 AND status = 'unread'
                 AND reason IN ('mention', 'role_mention', 'all_mention', 'direct', 'reply', 'escalation', 'digest')`,
            )
            .get(userId, memberId)
        : this.db
            .prepare(
              `SELECT COUNT(*) AS cnt FROM org_deliveries
               WHERE recipient_user_id = ?
                 AND status = 'unread'`,
            )
            .get(userId)
    ) as { cnt: number };
    return row?.cnt ?? 0;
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
    const rows = (
      memberId
        ? this.db
            .prepare(
              `SELECT d.*, t.title AS thread_title, t.kind AS thread_kind, p.name AS project_name
               FROM org_deliveries d
               INNER JOIN org_threads t ON t.id = d.thread_id
               INNER JOIN projects p ON p.id = d.project_id
               WHERE (d.recipient_user_id = ? OR d.recipient_member_id = ?)
                 AND ${statusClause}
               ORDER BY d.created_at DESC
               LIMIT ?`,
            )
            .all(_user.id, memberId, limit)
        : this.db
            .prepare(
              `SELECT d.*, t.title AS thread_title, t.kind AS thread_kind, p.name AS project_name
               FROM org_deliveries d
               INNER JOIN org_threads t ON t.id = d.thread_id
               INNER JOIN projects p ON p.id = d.project_id
               WHERE d.recipient_user_id = ?
                 AND ${statusClause}
               ORDER BY d.created_at DESC
               LIMIT ?`,
            )
            .all(_user.id, limit)
    ) as Array<
      DeliveryRow & { thread_title: string; thread_kind: string; project_name: string }
    >;

    const visibleRows = rows.filter(
      (r) => !allowedProjectIds || allowedProjectIds.has(r.project_id),
    );

    const messageIds = Array.from(new Set(visibleRows.map((r) => r.message_id)));
    const messagesById = new Map<string, OrgMessage>();
    if (messageIds.length > 0) {
      const ph = messageIds.map(() => "?").join(", ");
      const msgRows = this.db
        .prepare(`SELECT * FROM org_messages WHERE id IN (${ph})`)
        .all(...messageIds) as MessageRow[];
      for (const m of this.hydrateMessages(msgRows.map(mapMessageRow))) {
        messagesById.set(m.id, m);
      }
    }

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
      if (delivery.status === "unread") {
        unreadMessages += 1;
        if (
          delivery.reason === "mention" ||
          delivery.reason === "role_mention" ||
          delivery.reason === "all_mention"
        ) {
          unreadMentions += 1;
        }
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
    const row = assertFound(
      this.db
        .prepare(
          `SELECT * FROM org_deliveries
           WHERE message_id = ? AND (recipient_member_id = ? OR recipient_user_id = ?)
           LIMIT 1`,
        )
        .get(messageId, recipientMemberId, userId) as DeliveryRow | undefined,
      "Delivery not found",
      "DELIVERY_NOT_FOUND",
    );
    if (expectedVersion !== undefined && row.version !== expectedVersion) {
      throw new ServiceError("投递状态版本冲突，请刷新后重试", 409, "DELIVERY_VERSION_CONFLICT");
    }

    const now = Date.now();
    const nextStatus = action === "read" ? "read" : action === "act" ? "acted" : "dismissed";
    const readAt = row.read_at ?? now;
    const actedAt = action === "act" ? now : row.acted_at;

    const res = this.db
      .prepare(
        `UPDATE org_deliveries SET
           status = ?, read_at = ?, acted_at = ?, version = version + 1, updated_at = ?
         WHERE id = ? AND version = ?`,
      )
      .run(nextStatus, readAt, actedAt, now, row.id, row.version);
    if (res.changes === 0) {
      throw new ServiceError("投递状态版本冲突，请刷新后重试", 409, "DELIVERY_VERSION_CONFLICT");
    }

    this.options.onInboxUpdated?.(userId);
    return mapDeliveryRow(
      this.db.prepare("SELECT * FROM org_deliveries WHERE id = ? LIMIT 1").get(row.id) as DeliveryRow,
    );
  }

  markAllDeliveriesRead(recipientMemberId: string, userId: string, projectId?: string): number {
    const now = Date.now();
    const res = projectId
      ? this.db
          .prepare(
            `UPDATE org_deliveries SET
               status = 'read', read_at = COALESCE(read_at, ?),
               version = version + 1, updated_at = ?
             WHERE project_id = ? AND (recipient_member_id = ? OR recipient_user_id = ?)
               AND status = 'unread'`,
          )
          .run(now, now, projectId, recipientMemberId, userId)
      : this.db
          .prepare(
            `UPDATE org_deliveries SET
               status = 'read', read_at = COALESCE(read_at, ?),
               version = version + 1, updated_at = ?
             WHERE (recipient_member_id = ? OR recipient_user_id = ?)
               AND status = 'unread'`,
          )
          .run(now, now, recipientMemberId, userId);
    if (res.changes > 0) {
      this.options.onInboxUpdated?.(userId);
    }
    return res.changes;
  }
}

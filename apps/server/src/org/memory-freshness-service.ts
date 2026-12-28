import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type Database from "better-sqlite3";
import {
  CreateMemoryFactInputSchema,
  CreateMemoryTopicInputSchema,
  DEFAULT_MEMORY_POLICY,
  DEFAULT_MEMORY_TTL_DAYS_BY_KIND,
  MEMORY_AUTHORITY_BY_SOURCE_KIND,
  MemberMemoryExportBundleSchema,
  MemoryFactKindSchema,
  MemoryFactScopeSchema,
  MemoryFreshnessStateSchema,
  MemoryJournalEntryKindSchema,
  MemorySourceKindSchema,
  MemoryTopicFreshnessStateSchema,
  UpdateMemoryFactInputSchema,
  UpdateMemoryTopicInputSchema,
  computeJaccardSimilarity,
  computeMemoryFreshness,
  computeMemoryNormalizedKey,
  detectMemorySecret,
  detectPromptInjection,
  detectWorkContentOverlap,
  detectWorkStateText,
  formatMemberMemoryPromptSection,
  hasProjectEntityReference,
  matchesForgottenTombstone,
  normalizeMemoryFactText,
  sanitizeMemoryMirrorSlug,
  type MemberMemoryAuditEntry,
  type MemberMemoryExportBundle,
  type MemberMemoryFact,
  type MemberMemoryJournalEntry,
  type MemberMemoryTopic,
  type MemoryAuditAction,
  type MemoryCompactionProposal,
  type MemoryFreshnessState,
  type MemoryFreshnessSummary,
  type MemoryJournalEntryKind,
  type MemoryPolicy,
  type MemorySourceKind,
  type WorkItem,
} from "@gamestudio/protocol";
import {
  assertFound,
  parseJson,
  parseWithSchema,
  ServiceError,
  stringifyJson,
} from "../services/json-helpers.js";
import type { MemberProfileService } from "./member-profile-service.js";
import type { OrgSettingsService } from "./org-settings-service.js";

const DAY_MS = 86_400_000;

function newId(prefix: string): string {
  return `${prefix}-${crypto.randomUUID().slice(0, 12)}`;
}

function sha256Hex(value: string): string {
  return crypto.createHash("sha256").update(value).digest("hex");
}

function formatMonthKey(ts: number): string {
  const d = new Date(ts);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

function formatDateYmd(ts: number): string {
  const d = new Date(ts);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
}

interface FactRow {
  id: string;
  member_id: string;
  project_id: string | null;
  scope: string;
  kind: string;
  topic_key: string | null;
  text: string;
  normalized_hash: string;
  source_kind: string;
  source_ref: string | null;
  author_member_id: string | null;
  confidence: number;
  authority_weight: number;
  pinned: number;
  ttl_days: number;
  freshness_state: string;
  observed_at: number;
  last_verified_at: number;
  expires_at: number | null;
  superseded_by_fact_id: string | null;
  forgotten_at: number | null;
  forgotten_by_user_id: string | null;
  forget_reason: string | null;
  last_used_at: number | null;
  use_count: number;
  version: number;
  created_at: number;
  updated_at: number;
}

interface TopicRow {
  id: string;
  member_id: string;
  project_id: string | null;
  slug: string;
  title: string;
  summary: string;
  body_md: string;
  source_refs_json: string;
  ttl_days: number;
  freshness_state: string;
  last_verified_at: number;
  version: number;
  created_at: number;
  updated_at: number;
}

interface JournalRow {
  id: string;
  member_id: string;
  project_id: string;
  month_key: string;
  entry_kind: string;
  source_ref: string | null;
  line_text: string;
  created_at: number;
}

interface AuditRow {
  id: string;
  member_id: string;
  project_id: string | null;
  action: string;
  fact_id: string | null;
  actor_kind: string;
  actor_id: string | null;
  detail_json: string;
  created_at: number;
}

interface ProposalRow {
  id: string;
  member_id: string;
  project_id: string | null;
  proposal_kind: string;
  title: string;
  rationale: string;
  source_fact_ids_json: string;
  proposed_payload_json: string;
  status: string;
  resolved_by_user_id: string | null;
  resolved_at: number | null;
  created_at: number;
}

export interface MemoryActor {
  actorKind: "human" | "bot" | "system";
  userId?: string | null;
  memberId?: string | null;
  isOwner?: boolean;
}

export interface MemoryResourceScope {
  projectId: string;
  memberId: string;
}

export interface WriteFactResult {
  fact: MemberMemoryFact;
  action: "added" | "refreshed" | "superseded" | "flagged_review";
  supersededFactId?: string | null;
  reroutedScope?: "project";
}

function mapFactRow(row: FactRow, nowMs = Date.now()): MemberMemoryFact {
  const kind = MemoryFactKindSchema.catch("fact").parse(row.kind);
  const storedState = MemoryFreshnessStateSchema.catch("fresh").parse(row.freshness_state);
  const freshness = computeMemoryFreshness({
    kind,
    lastVerifiedAt: row.last_verified_at,
    nowMs,
    ttlDays: row.ttl_days,
    pinned: row.pinned === 1,
    expiresAt: row.expires_at,
    currentState: storedState,
    authorityWeight: row.authority_weight,
    confidence: row.confidence,
  });

  return {
    id: row.id,
    memberId: row.member_id,
    projectId: row.project_id ?? null,
    scope: MemoryFactScopeSchema.catch("project").parse(row.scope),
    kind,
    topicKey: row.topic_key ?? null,
    text: row.text,
    normalizedHash: row.normalized_hash,
    sourceKind: MemorySourceKindSchema.catch("bot_observation").parse(row.source_kind),
    sourceRef: row.source_ref ?? null,
    authorMemberId: row.author_member_id ?? null,
    confidence: row.confidence,
    authorityWeight: row.authority_weight,
    pinned: row.pinned === 1,
    ttlDays: row.ttl_days,
    freshnessState: storedState,
    computedFreshnessState: freshness.freshnessState,
    ageDays: Math.round(freshness.ageDays * 10) / 10,
    rankScore: Math.round(freshness.rankScore * 1000) / 1000,
    excludeFromPrompt: freshness.excludeFromPrompt,
    observedAt: row.observed_at,
    lastVerifiedAt: row.last_verified_at,
    expiresAt: row.expires_at ?? null,
    supersededByFactId: row.superseded_by_fact_id ?? null,
    forgottenAt: row.forgotten_at ?? null,
    forgottenByUserId: row.forgotten_by_user_id ?? null,
    forgetReason: row.forget_reason ?? null,
    lastUsedAt: row.last_used_at ?? null,
    useCount: row.use_count ?? 0,
    version: row.version ?? 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapTopicRow(row: TopicRow): MemberMemoryTopic {
  return {
    id: row.id,
    memberId: row.member_id,
    projectId: row.project_id ?? null,
    slug: row.slug,
    title: row.title,
    summary: row.summary ?? "",
    bodyMd: row.body_md ?? "",
    sourceRefs: parseJson<string[]>(row.source_refs_json, []),
    ttlDays: row.ttl_days ?? 60,
    freshnessState: MemoryTopicFreshnessStateSchema.catch("fresh").parse(row.freshness_state),
    lastVerifiedAt: row.last_verified_at,
    version: row.version ?? 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapJournalRow(row: JournalRow): MemberMemoryJournalEntry {
  return {
    id: row.id,
    memberId: row.member_id,
    projectId: row.project_id,
    monthKey: row.month_key,
    entryKind: MemoryJournalEntryKindSchema.catch("item_done").parse(row.entry_kind),
    sourceRef: row.source_ref ?? null,
    lineText: row.line_text,
    createdAt: row.created_at,
  };
}

function mapAuditRow(row: AuditRow): MemberMemoryAuditEntry {
  return {
    id: row.id,
    memberId: row.member_id,
    projectId: row.project_id ?? null,
    action: row.action as MemoryAuditAction,
    factId: row.fact_id ?? null,
    actorKind:
      row.actor_kind === "human" || row.actor_kind === "bot" ? row.actor_kind : "system",
    actorId: row.actor_id ?? null,
    detail: parseJson<Record<string, unknown>>(row.detail_json, {}),
    createdAt: row.created_at,
  };
}

function mapProposalRow(row: ProposalRow): MemoryCompactionProposal {
  return {
    id: row.id,
    memberId: row.member_id,
    projectId: row.project_id ?? null,
    proposalKind:
      row.proposal_kind === "distill_topic" || row.proposal_kind === "forget_stale"
        ? row.proposal_kind
        : "merge_similar",
    title: row.title,
    rationale: row.rationale ?? "",
    sourceFactIds: parseJson<string[]>(row.source_fact_ids_json, []),
    proposedPayload: parseJson<Record<string, unknown>>(row.proposed_payload_json, {}),
    status:
      row.status === "approved" || row.status === "rejected" ? row.status : "pending",
    resolvedByUserId: row.resolved_by_user_id ?? null,
    resolvedAt: row.resolved_at ?? null,
    createdAt: row.created_at,
  };
}

const RELATIVE_ENTITY_PATH_RE = /(?:^|[\s(`"'])((?:apps|packages|src|docs|assets)\/[a-zA-Z0-9._/-]+)/g;

function extractRelativeEntityPaths(text: string): string[] {
  const out = new Set<string>();
  RELATIVE_ENTITY_PATH_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = RELATIVE_ENTITY_PATH_RE.exec(text)) !== null) {
    const clean = m[1]?.replace(/[),.:;'"`]+$/, "");
    if (clean) out.add(clean);
  }
  return Array.from(out);
}

/**
 * 4-Layer Member Memory & Freshness Service (SQLite authoritative source of truth).
 * Enforces 5 server-side write guards, tombstone anti-resurrection, authority-based
 * conflict resolution, project isolation, 0-token sweep/compaction, OD-7 human-confirm
 * Stage-2 proposals, sanitized import/export, and optional one-way workspace mirror.
 */
export class MemoryFreshnessService {
  constructor(
    private readonly db: Database.Database,
    private readonly memberProfileService: MemberProfileService,
    private readonly orgSettingsService: OrgSettingsService,
  ) {}

  private getPolicy(memberId: string): MemoryPolicy {
    const profile = this.memberProfileService.getBotProfile(memberId);
    return profile?.memoryPolicy ?? DEFAULT_MEMORY_POLICY;
  }

  private recordAudit(input: {
    memberId: string;
    projectId: string | null;
    action: MemoryAuditAction;
    factId?: string | null;
    actor: MemoryActor;
    detail?: Record<string, unknown>;
    nowMs?: number;
  }): void {
    this.db
      .prepare(
        `INSERT INTO member_memory_audit (
           id, member_id, project_id, action, fact_id,
           actor_kind, actor_id, detail_json, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        newId("maud"),
        input.memberId,
        input.projectId,
        input.action,
        input.factId ?? null,
        input.actor.actorKind,
        input.actor.userId ?? input.actor.memberId ?? null,
        stringifyJson(input.detail ?? {}),
        input.nowMs ?? Date.now(),
      );
  }

  private resolveProjectLocalPath(projectId: string): string | null {
    const row = this.db
      .prepare(
        `SELECT local_path FROM runner_project_bindings
         WHERE project_id = ? AND enabled = 1
         ORDER BY is_primary DESC
         LIMIT 1`,
      )
      .get(projectId) as { local_path?: string } | undefined;
    return row?.local_path?.trim() || null;
  }

  private getFactRow(factId: string): FactRow | undefined {
    return this.db
      .prepare("SELECT * FROM member_memory_facts WHERE id = ? LIMIT 1")
      .get(factId) as FactRow | undefined;
  }

  /** Checks all 5 server-enforced write guards before inserting or updating a fact. */
  private runWriteGuards(params: {
    memberId: string;
    projectId: string | null;
    requestedScope: "project" | "studio_shared";
    rawText: string;
    sourceKind: MemorySourceKind;
    pinnedRequested: boolean;
    kind: "fact" | "preference" | "decision" | "convention" | "entity_ref";
    isFromPrivateDm?: boolean;
    explicitRemember?: boolean;
    actor: MemoryActor;
    policy: MemoryPolicy;
    excludeFactId?: string;
    nowMs: number;
  }): {
    normalizedText: string;
    normalizedHash: string;
    effectiveScope: "project" | "studio_shared";
    effectiveProjectId: string | null;
    effectiveSourceKind: MemorySourceKind;
    effectivePinned: boolean;
    effectiveKind: "fact" | "preference" | "decision" | "convention" | "entity_ref";
    reroutedScope?: "project";
  } {
    const normalizedText = normalizeMemoryFactText(params.rawText);
    if (!normalizedText) {
      throw new ServiceError("记忆内容不能为空", 400, "MEMORY_EMPTY_TEXT");
    }

    if (params.actor.actorKind === "bot") {
      this.recordAudit({
        memberId: params.memberId,
        projectId: params.projectId,
        action: "reject_guard",
        actor: params.actor,
        detail: { guard: "bot_memory_write_forbidden" },
        nowMs: params.nowMs,
      });
      throw new ServiceError(
        "机器人禁止自行写入或修改人设偏好记忆，仅具备权限的人类可维护",
        403,
        "BOT_MEMORY_WRITE_FORBIDDEN",
      );
    }

    const overlapHit = detectWorkContentOverlap(normalizedText, params.kind);
    if (overlapHit) {
      this.recordAudit({
        memberId: params.memberId,
        projectId: params.projectId,
        action: "reject_guard",
        actor: params.actor,
        detail: { guard: "work_content_overlap", rule: overlapHit, kind: params.kind },
        nowMs: params.nowMs,
      });
      throw new ServiceError(
        `人设偏好记忆禁止写入工作内容或非偏好类型 (${overlapHit})；Wiki、任务报告、Work Items、产物与代码请通过只读工具按需实时读取。`,
        400,
        "MEMORY_WORK_CONTENT_OVERLAP",
      );
    }

    // Guard 1: Secrets & credentials rejection
    const secretHit = detectMemorySecret(params.rawText);
    if (secretHit) {
      this.recordAudit({
        memberId: params.memberId,
        projectId: params.projectId,
        action: "reject_guard",
        actor: params.actor,
        detail: { guard: "secret", rule: secretHit },
        nowMs: params.nowMs,
      });
      throw new ServiceError(
        `记忆写入被拒绝：检测到疑似密钥或凭证 (${secretHit})`,
        400,
        "MEMORY_SECRET_DETECTED",
      );
    }

    // Guard 2: Transient work-state rejection (redirect to Work Items)
    const workStateHit = detectWorkStateText(normalizedText);
    if (workStateHit) {
      this.recordAudit({
        memberId: params.memberId,
        projectId: params.projectId,
        action: "reject_guard",
        actor: params.actor,
        detail: { guard: "work_state", rule: workStateHit },
        nowMs: params.nowMs,
      });
      throw new ServiceError(
        "请改用 Work Item 评论记录工单进度，记忆仅保存长期稳定事实。",
        400,
        "MEMORY_WORK_STATE_REJECTED",
      );
    }

    // Guard 3: Private DM, prompt injection, source trust & project-leak prevention
    if (
      params.isFromPrivateDm &&
      (params.policy.privateDmIngestion === "never" || !params.explicitRemember)
    ) {
      this.recordAudit({
        memberId: params.memberId,
        projectId: params.projectId,
        action: "reject_guard",
        actor: params.actor,
        detail: { guard: "private_dm" },
        nowMs: params.nowMs,
      });
      throw new ServiceError(
        "私信内容默认禁止进入成员记忆（OD-9 privateDmIngestion='never'）",
        403,
        "MEMORY_PRIVATE_DM_FORBIDDEN",
      );
    }

    const injectionHit = detectPromptInjection(normalizedText);
    if (injectionHit) {
      this.recordAudit({
        memberId: params.memberId,
        projectId: params.projectId,
        action: "reject_guard",
        actor: params.actor,
        detail: { guard: "prompt_injection", rule: injectionHit },
        nowMs: params.nowMs,
      });
      throw new ServiceError(
        `记忆写入被拒绝：检测到疑似指令劫持内容 (${injectionHit})`,
        400,
        "MEMORY_PROMPT_INJECTION_REJECTED",
      );
    }

    let effectiveSourceKind: MemorySourceKind = params.sourceKind;
    let effectivePinned = params.pinnedRequested;
    let effectiveKind = params.kind;

    if (
      params.actor.actorKind === "human" &&
      !params.actor.isOwner &&
      effectiveSourceKind === "owner_direct"
    ) {
      effectiveSourceKind = "human_member";
    }

    let effectiveScope: "project" | "studio_shared" = params.requestedScope;
    let effectiveProjectId: string | null =
      effectiveScope === "studio_shared" ? null : params.projectId;
    let reroutedScope: "project" | undefined;

    if (effectiveScope === "studio_shared" && hasProjectEntityReference(normalizedText)) {
      if (params.projectId) {
        effectiveScope = "project";
        effectiveProjectId = params.projectId;
        reroutedScope = "project";
      } else {
        this.recordAudit({
          memberId: params.memberId,
          projectId: null,
          action: "reject_guard",
          actor: params.actor,
          detail: { guard: "project_leak_in_shared" },
          nowMs: params.nowMs,
        });
        throw new ServiceError(
          "跨项目共享记忆禁止引用具体项目实体（Item/工单/路径），请写入项目级记忆",
          400,
          "MEMORY_PROJECT_LEAK_IN_SHARED",
        );
      }
    }

    if (effectiveScope === "project" && !effectiveProjectId) {
      throw new ServiceError("项目级记忆必须指定 projectId", 400, "MEMORY_PROJECT_REQUIRED");
    }

    const normalizedKey = computeMemoryNormalizedKey(normalizedText);
    const normalizedHash = sha256Hex(normalizedKey || normalizedText.toLowerCase());

    // Guard 4: Forgotten tombstone anti-resurrection
    const tombstoneRows = (
      effectiveProjectId === null
        ? this.db
            .prepare(
              `SELECT id, normalized_hash, text FROM member_memory_facts
               WHERE member_id = ? AND project_id IS NULL AND freshness_state = 'forgotten'`,
            )
            .all(params.memberId)
        : this.db
            .prepare(
              `SELECT id, normalized_hash, text FROM member_memory_facts
               WHERE member_id = ? AND project_id = ? AND freshness_state = 'forgotten'`,
            )
            .all(params.memberId, effectiveProjectId)
    ) as Array<{ id: string; normalized_hash: string; text: string }>;

    const filteredTombstones = tombstoneRows
      .filter((t) => t.id !== params.excludeFactId)
      .map((t) => ({ normalizedHash: t.normalized_hash, text: t.text }));

    if (matchesForgottenTombstone(normalizedHash, normalizedText, filteredTombstones, 0.85)) {
      this.recordAudit({
        memberId: params.memberId,
        projectId: effectiveProjectId,
        action: "reject_guard",
        actor: params.actor,
        detail: { guard: "tombstone", normalizedHash },
        nowMs: params.nowMs,
      });
      throw new ServiceError(
        "此说法此前已被遗忘（墓碑保护），仅人类可在 UI 显式点击「恢复」解封。",
        409,
        "MEMORY_PREVIOUSLY_FORGOTTEN",
      );
    }

    return {
      normalizedText,
      normalizedHash,
      effectiveScope,
      effectiveProjectId,
      effectiveSourceKind,
      effectivePinned,
      effectiveKind,
      reroutedScope,
    };
  }

  writeFact(
    memberId: string,
    projectId: string | null,
    input: unknown,
    actor: MemoryActor,
    options?: { forceNeedsReview?: boolean; nowMs?: number },
  ): WriteFactResult {
    const data = parseWithSchema(CreateMemoryFactInputSchema, input, "INVALID_MEMORY_FACT_INPUT");
    const policy = this.getPolicy(memberId);
    const nowMs = options?.nowMs ?? Date.now();

    const defaultSource: MemorySourceKind =
      actor.actorKind === "bot"
        ? "bot_observation"
        : actor.actorKind === "system"
          ? "item_outcome"
          : actor.isOwner
            ? "owner_direct"
            : "manual_ui";

    const checked = this.runWriteGuards({
      memberId,
      projectId,
      requestedScope: data.scope,
      rawText: data.text,
      sourceKind: data.sourceKind ?? defaultSource,
      pinnedRequested: Boolean(data.pinned),
      kind: data.kind,
      isFromPrivateDm: data.isFromPrivateDm,
      explicitRemember: data.explicitRemember,
      actor,
      policy,
      nowMs,
    });

    const authorityWeight = MEMORY_AUTHORITY_BY_SOURCE_KIND[checked.effectiveSourceKind] ?? 0.65;
    const confidence =
      data.confidence ??
      (checked.effectiveSourceKind === "owner_direct"
        ? 1.0
        : checked.effectiveSourceKind === "decision_card"
          ? 0.95
          : checked.effectiveSourceKind === "manual_ui"
            ? 0.9
            : checked.effectiveSourceKind === "item_outcome"
              ? 0.85
              : checked.effectiveSourceKind === "bot_observation"
                ? 0.7
                : 0.75);
    const ttlDays =
      data.ttlDays ??
      policy.ttlDaysByKind[checked.effectiveKind] ??
      DEFAULT_MEMORY_TTL_DAYS_BY_KIND[checked.effectiveKind];
    const topicKey = data.topicKey?.trim() || null;

    // Guard 5a: Exact normalized_hash dedup -> refresh existing row
    const existingExact = (
      checked.effectiveProjectId === null
        ? this.db
            .prepare(
              `SELECT * FROM member_memory_facts
               WHERE member_id = ? AND project_id IS NULL AND normalized_hash = ?
                 AND freshness_state NOT IN ('forgotten', 'superseded')
               LIMIT 1`,
            )
            .get(memberId, checked.normalizedHash)
        : this.db
            .prepare(
              `SELECT * FROM member_memory_facts
               WHERE member_id = ? AND project_id = ? AND normalized_hash = ?
                 AND freshness_state NOT IN ('forgotten', 'superseded')
               LIMIT 1`,
            )
            .get(memberId, checked.effectiveProjectId, checked.normalizedHash)
    ) as FactRow | undefined;

    if (existingExact) {
      const nextSourceKind =
        authorityWeight > existingExact.authority_weight
          ? checked.effectiveSourceKind
          : (existingExact.source_kind as MemorySourceKind);
      const nextAuthority = Math.max(authorityWeight, existingExact.authority_weight);
      const nextConfidence = Math.max(confidence, existingExact.confidence);
      const nextPinned = existingExact.pinned === 1 || checked.effectivePinned ? 1 : 0;
      const nextExpiresAt =
        nextPinned === 1
          ? null
          : data.expiresAt !== undefined
            ? data.expiresAt
            : nowMs + existingExact.ttl_days * DAY_MS;

      this.db
        .prepare(
          `UPDATE member_memory_facts SET
             source_kind = ?, authority_weight = ?, confidence = ?,
             source_ref = COALESCE(?, source_ref),
             pinned = ?, freshness_state = ?, last_verified_at = ?,
             expires_at = ?, version = version + 1, updated_at = ?
           WHERE id = ?`,
        )
        .run(
          nextSourceKind,
          nextAuthority,
          nextConfidence,
          data.sourceRef ?? null,
          nextPinned,
          options?.forceNeedsReview ? "needs_review" : "fresh",
          nowMs,
          nextExpiresAt,
          nowMs,
          existingExact.id,
        );

      this.recordAudit({
        memberId,
        projectId: checked.effectiveProjectId,
        action: "refresh",
        factId: existingExact.id,
        actor,
        detail: { sourceKind: checked.effectiveSourceKind, sourceRef: data.sourceRef ?? null },
        nowMs,
      });

      return {
        fact: mapFactRow(this.getFactRow(existingExact.id)!, nowMs),
        action: "refreshed",
        reroutedScope: checked.reroutedScope,
      };
    }

    // Guard 5b: Same topic_key conflict detection & authority-ordered supersede
    const existingTopicRow = topicKey
      ? ((checked.effectiveProjectId === null
          ? this.db
              .prepare(
                `SELECT * FROM member_memory_facts
                 WHERE member_id = ? AND project_id IS NULL AND topic_key = ?
                   AND freshness_state IN ('fresh', 'aging', 'stale', 'needs_review')
                 ORDER BY authority_weight DESC, last_verified_at DESC
                 LIMIT 1`,
              )
              .get(memberId, topicKey)
          : this.db
              .prepare(
                `SELECT * FROM member_memory_facts
                 WHERE member_id = ? AND project_id = ? AND topic_key = ?
                   AND freshness_state IN ('fresh', 'aging', 'stale', 'needs_review')
                 ORDER BY authority_weight DESC, last_verified_at DESC
                 LIMIT 1`,
              )
              .get(memberId, checked.effectiveProjectId, topicKey)) as FactRow | undefined)
      : undefined;

    const newFactId = newId("mfact");
    const expiresAt =
      checked.effectivePinned
        ? null
        : data.expiresAt !== undefined
          ? data.expiresAt
          : nowMs + ttlDays * DAY_MS;

    let initialState: MemoryFreshnessState = options?.forceNeedsReview ? "needs_review" : "fresh";
    let resultAction: WriteFactResult["action"] = "added";
    let supersededFactId: string | null = null;

    if (existingTopicRow && !options?.forceNeedsReview) {
      if (authorityWeight >= existingTopicRow.authority_weight) {
        resultAction = "superseded";
        supersededFactId = existingTopicRow.id;
      } else {
        // Lower authority cannot overwrite higher authority -> flag new row for human review
        initialState = "needs_review";
        resultAction = "flagged_review";
      }
    }

    this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO member_memory_facts (
             id, member_id, project_id, scope, kind, topic_key, text, normalized_hash,
             source_kind, source_ref, author_member_id, confidence, authority_weight,
             pinned, ttl_days, freshness_state, observed_at, last_verified_at, expires_at,
             superseded_by_fact_id, version, created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 1, ?, ?)`,
        )
        .run(
          newFactId,
          memberId,
          checked.effectiveProjectId,
          checked.effectiveScope,
          checked.effectiveKind,
          topicKey,
          checked.normalizedText,
          checked.normalizedHash,
          checked.effectiveSourceKind,
          data.sourceRef ?? null,
          actor.memberId ?? null,
          confidence,
          authorityWeight,
          checked.effectivePinned ? 1 : 0,
          ttlDays,
          initialState,
          nowMs,
          nowMs,
          expiresAt,
          nowMs,
          nowMs,
        );

      if (resultAction === "superseded" && supersededFactId) {
        this.db
          .prepare(
            `UPDATE member_memory_facts SET
               freshness_state = 'superseded',
               superseded_by_fact_id = ?,
               version = version + 1,
               updated_at = ?
             WHERE id = ?`,
          )
          .run(newFactId, nowMs, supersededFactId);

        this.recordAudit({
          memberId,
          projectId: checked.effectiveProjectId,
          action: "supersede",
          factId: newFactId,
          actor,
          detail: {
            supersededFactId,
            topicKey,
            newText: checked.normalizedText,
            oldText: existingTopicRow?.text ?? "",
          },
          nowMs,
        });
      } else if (resultAction === "flagged_review") {
        this.recordAudit({
          memberId,
          projectId: checked.effectiveProjectId,
          action: "flag_review",
          factId: newFactId,
          actor,
          detail: {
            reason: "lower_authority_conflict",
            existingFactId: existingTopicRow?.id ?? null,
            topicKey,
            newAuthority: authorityWeight,
            existingAuthority: existingTopicRow?.authority_weight ?? null,
          },
          nowMs,
        });
      } else {
        this.recordAudit({
          memberId,
          projectId: checked.effectiveProjectId,
          action: "add",
          factId: newFactId,
          actor,
          detail: {
            scope: checked.effectiveScope,
            kind: checked.effectiveKind,
            sourceKind: checked.effectiveSourceKind,
            topicKey,
            reroutedScope: checked.reroutedScope ?? null,
          },
          nowMs,
        });
      }
    })();

    return {
      fact: mapFactRow(this.getFactRow(newFactId)!, nowMs),
      action: resultAction,
      supersededFactId,
      reroutedScope: checked.reroutedScope,
    };
  }

  getFact(factId: string, nowMs = Date.now()): MemberMemoryFact | null {
    const row = this.getFactRow(factId);
    return row ? mapFactRow(row, nowMs) : null;
  }

  listFacts(
    memberId: string,
    projectId: string | null,
    filter?: {
      scope?: "all" | "project" | "studio_shared";
      state?: "active" | "fresh" | "aging" | "stale" | "needs_review" | "pinned" | "superseded" | "forgotten" | "all";
      q?: string;
      topicKey?: string;
      nowMs?: number;
    },
  ): { facts: MemberMemoryFact[]; summary: MemoryFreshnessSummary } {
    const nowMs = filter?.nowMs ?? Date.now();
    const rows = (
      projectId
        ? this.db
            .prepare(
              `SELECT * FROM member_memory_facts
               WHERE member_id = ? AND (project_id = ? OR scope = 'studio_shared')`,
            )
            .all(memberId, projectId)
        : this.db
            .prepare(
              `SELECT * FROM member_memory_facts
               WHERE member_id = ? AND scope = 'studio_shared'`,
            )
            .all(memberId)
    ) as FactRow[];

    const mappedAll = rows.map((r) => mapFactRow(r, nowMs));
    const summary: MemoryFreshnessSummary = {
      fresh: 0,
      aging: 0,
      stale: 0,
      needsReview: 0,
      superseded: 0,
      forgotten: 0,
      pinned: 0,
      totalActive: 0,
      lastVerifiedAt: null,
    };

    for (const f of mappedAll) {
      const state = f.computedFreshnessState ?? f.freshnessState;
      if (state === "fresh") summary.fresh += 1;
      else if (state === "aging") summary.aging += 1;
      else if (state === "stale") summary.stale += 1;
      else if (state === "needs_review") summary.needsReview += 1;
      else if (state === "superseded") summary.superseded += 1;
      else if (state === "forgotten") summary.forgotten += 1;

      if (state !== "superseded" && state !== "forgotten") {
        summary.totalActive += 1;
        if (f.pinned) summary.pinned += 1;
        if (summary.lastVerifiedAt === null || f.lastVerifiedAt > summary.lastVerifiedAt) {
          summary.lastVerifiedAt = f.lastVerifiedAt;
        }
      }
    }

    const q = filter?.q?.trim().toLowerCase() ?? "";
    const stateFilter = filter?.state ?? "active";
    const scopeFilter = filter?.scope ?? "all";

    const filtered = mappedAll.filter((f) => {
      if (scopeFilter !== "all" && f.scope !== scopeFilter) return false;
      if (filter?.topicKey && f.topicKey !== filter.topicKey) return false;
      const effState = f.computedFreshnessState ?? f.freshnessState;
      if (stateFilter === "active") {
        if (effState === "forgotten" || effState === "superseded") return false;
      } else if (stateFilter === "pinned") {
        if (!f.pinned || effState === "forgotten" || effState === "superseded") return false;
      } else if (stateFilter !== "all") {
        if (effState !== stateFilter) return false;
      }
      if (q) {
        const hay = `${f.text} ${f.topicKey ?? ""} ${f.sourceRef ?? ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    filtered.sort((a, b) => (b.rankScore ?? 0) - (a.rankScore ?? 0));
    return { facts: filtered, summary };
  }

  private assertFactMatchesScope(row: FactRow, scope?: MemoryResourceScope): void {
    if (!scope) return;
    if (row.member_id !== scope.memberId) {
      throw new ServiceError(
        "Memory fact does not belong to target member",
        403,
        "MEMORY_SCOPE_MISMATCH",
      );
    }
    if (row.project_id !== null && row.project_id !== scope.projectId) {
      throw new ServiceError(
        "Memory fact does not belong to target project",
        403,
        "MEMORY_SCOPE_MISMATCH",
      );
    }
  }

  private assertTopicMatchesScope(row: TopicRow, scope?: MemoryResourceScope): void {
    if (!scope) return;
    if (row.member_id !== scope.memberId) {
      throw new ServiceError(
        "Memory topic does not belong to target member",
        403,
        "TOPIC_SCOPE_MISMATCH",
      );
    }
    if (row.project_id !== null && row.project_id !== scope.projectId) {
      throw new ServiceError(
        "Memory topic does not belong to target project",
        403,
        "TOPIC_SCOPE_MISMATCH",
      );
    }
  }

  private assertProposalMatchesScope(row: ProposalRow, scope?: MemoryResourceScope): void {
    if (!scope) return;
    if (row.member_id !== scope.memberId) {
      throw new ServiceError(
        "Compaction proposal does not belong to target member",
        403,
        "PROPOSAL_SCOPE_MISMATCH",
      );
    }
    if (row.project_id !== null && row.project_id !== scope.projectId) {
      throw new ServiceError(
        "Compaction proposal does not belong to target project",
        403,
        "PROPOSAL_SCOPE_MISMATCH",
      );
    }
  }

  updateFact(
    factId: string,
    input: unknown,
    actor: MemoryActor,
    nowMs = Date.now(),
    scope?: MemoryResourceScope,
  ): MemberMemoryFact {
    const data = parseWithSchema(UpdateMemoryFactInputSchema, input, "INVALID_MEMORY_UPDATE");
    const existing = assertFound(this.getFactRow(factId), `Memory fact '${factId}' not found`, "MEMORY_NOT_FOUND");
    this.assertFactMatchesScope(existing, scope);
    if (actor.actorKind === "bot") {
      this.recordAudit({
        memberId: existing.member_id,
        projectId: existing.project_id,
        action: "reject_guard",
        factId,
        actor,
        detail: { guard: "bot_memory_write_forbidden" },
        nowMs,
      });
      throw new ServiceError(
        "机器人禁止自行写入或修改人设偏好记忆，仅具备权限的人类可维护",
        403,
        "BOT_MEMORY_WRITE_FORBIDDEN",
      );
    }
    if (existing.version !== data.expectedVersion) {
      throw new ServiceError("记忆版本冲突，请刷新后重试", 409, "MEMORY_VERSION_CONFLICT");
    }
    const policy = this.getPolicy(existing.member_id);
    const nextKind = data.kind ?? (existing.kind as MemberMemoryFact["kind"]);
    if (data.kind !== undefined && data.kind !== "preference") {
      this.recordAudit({
        memberId: existing.member_id,
        projectId: existing.project_id,
        action: "reject_guard",
        factId,
        actor,
        detail: { guard: "work_content_overlap", rule: "non_persona_kind", kind: data.kind },
        nowMs,
      });
      throw new ServiceError(
        "人设偏好记忆仅支持 preference（个人交互偏好）类型",
        400,
        "MEMORY_WORK_CONTENT_OVERLAP",
      );
    }
    const nextPinned = data.pinned !== undefined ? data.pinned : existing.pinned === 1;
    let nextText = existing.text;
    let nextHash = existing.normalized_hash;

    if (data.text !== undefined) {
      const checked = this.runWriteGuards({
        memberId: existing.member_id,
        projectId: existing.project_id,
        requestedScope: existing.scope as "project" | "studio_shared",
        rawText: data.text,
        sourceKind: existing.source_kind as MemorySourceKind,
        pinnedRequested: nextPinned,
        kind: nextKind,
        actor,
        policy,
        excludeFactId: factId,
        nowMs,
      });
      nextText = checked.normalizedText;
      nextHash = checked.normalizedHash;
    }

    const nextTopic = data.topicKey !== undefined ? data.topicKey : existing.topic_key;
    const nextTtl = data.ttlDays ?? existing.ttl_days;
    const nextConfidence = data.confidence ?? existing.confidence;
    const nextExpiresAt =
      nextPinned
        ? null
        : data.expiresAt !== undefined
          ? data.expiresAt
          : existing.expires_at;

    const res = this.db
      .prepare(
        `UPDATE member_memory_facts SET
           text = ?, normalized_hash = ?, kind = ?, topic_key = ?,
           pinned = ?, ttl_days = ?, confidence = ?, expires_at = ?,
           version = version + 1, updated_at = ?
         WHERE id = ? AND version = ?`,
      )
      .run(
        nextText,
        nextHash,
        nextKind,
        nextTopic,
        nextPinned ? 1 : 0,
        nextTtl,
        nextConfidence,
        nextExpiresAt,
        nowMs,
        factId,
        data.expectedVersion,
      );
    if (res.changes === 0) {
      throw new ServiceError("记忆版本冲突，请刷新后重试", 409, "MEMORY_VERSION_CONFLICT");
    }

    this.recordAudit({
      memberId: existing.member_id,
      projectId: existing.project_id,
      action: "edit",
      factId,
      actor,
      detail: {
        before: { text: existing.text, kind: existing.kind, pinned: existing.pinned === 1 },
        after: { text: nextText, kind: nextKind, pinned: nextPinned },
        reason: data.reason ?? "",
      },
      nowMs,
    });
    return mapFactRow(this.getFactRow(factId)!, nowMs);
  }

  verifyFact(
    factId: string,
    actor: MemoryActor,
    nowMs = Date.now(),
    scope?: MemoryResourceScope,
  ): MemberMemoryFact {
    const existing = assertFound(this.getFactRow(factId), `Memory fact '${factId}' not found`, "MEMORY_NOT_FOUND");
    this.assertFactMatchesScope(existing, scope);
    if (actor.actorKind === "bot") {
      this.recordAudit({
        memberId: existing.member_id,
        projectId: existing.project_id,
        action: "reject_guard",
        factId,
        actor,
        detail: { guard: "bot_memory_write_forbidden" },
        nowMs,
      });
      throw new ServiceError(
        "机器人禁止自行写入或修改人设偏好记忆，仅具备权限的人类可维护",
        403,
        "BOT_MEMORY_WRITE_FORBIDDEN",
      );
    }
    if (existing.freshness_state === "forgotten") {
      throw new ServiceError("已遗忘条目不可直接复核，请先恢复", 409, "MEMORY_FORGOTTEN");
    }
    const nextExpiresAt = existing.pinned === 1 ? null : nowMs + existing.ttl_days * DAY_MS;
    this.db
      .prepare(
        `UPDATE member_memory_facts SET
           freshness_state = 'fresh', last_verified_at = ?, expires_at = ?,
           version = version + 1, updated_at = ?
         WHERE id = ?`,
      )
      .run(nowMs, nextExpiresAt, nowMs, factId);

    this.recordAudit({
      memberId: existing.member_id,
      projectId: existing.project_id,
      action: "verify",
      factId,
      actor,
      detail: { prevState: existing.freshness_state },
      nowMs,
    });
    return mapFactRow(this.getFactRow(factId)!, nowMs);
  }

  setFactPinned(
    factId: string,
    pinned: boolean,
    actor: MemoryActor,
    nowMs = Date.now(),
    scope?: MemoryResourceScope,
  ): MemberMemoryFact {
    if (actor.actorKind === "bot") {
      throw new ServiceError("机器人不能置顶或取消置顶记忆", 403, "FORBIDDEN");
    }
    const existing = assertFound(this.getFactRow(factId), `Memory fact '${factId}' not found`, "MEMORY_NOT_FOUND");
    this.assertFactMatchesScope(existing, scope);
    const nextExpiresAt = pinned ? null : existing.last_verified_at + existing.ttl_days * DAY_MS;
    this.db
      .prepare(
        `UPDATE member_memory_facts SET
           pinned = ?, expires_at = ?, version = version + 1, updated_at = ?
         WHERE id = ?`,
      )
      .run(pinned ? 1 : 0, nextExpiresAt, nowMs, factId);

    this.recordAudit({
      memberId: existing.member_id,
      projectId: existing.project_id,
      action: pinned ? "pin" : "unpin",
      factId,
      actor,
      nowMs,
    });
    return mapFactRow(this.getFactRow(factId)!, nowMs);
  }

  forgetFact(
    factId: string,
    actor: MemoryActor,
    reason = "",
    nowMs = Date.now(),
    scope?: MemoryResourceScope,
  ): MemberMemoryFact {
    const existing = assertFound(this.getFactRow(factId), `Memory fact '${factId}' not found`, "MEMORY_NOT_FOUND");
    this.assertFactMatchesScope(existing, scope);
    if (actor.actorKind === "bot") {
      this.recordAudit({
        memberId: existing.member_id,
        projectId: existing.project_id,
        action: "reject_guard",
        factId,
        actor,
        detail: { guard: "bot_memory_write_forbidden" },
        nowMs,
      });
      throw new ServiceError(
        "机器人禁止自行写入或修改人设偏好记忆，仅具备权限的人类可维护",
        403,
        "BOT_MEMORY_WRITE_FORBIDDEN",
      );
    }
    this.db
      .prepare(
        `UPDATE member_memory_facts SET
           freshness_state = 'forgotten', pinned = 0,
           forgotten_at = ?, forgotten_by_user_id = ?, forget_reason = ?,
           version = version + 1, updated_at = ?
         WHERE id = ?`,
      )
      .run(nowMs, actor.userId ?? null, reason.trim() || null, nowMs, factId);

    this.recordAudit({
      memberId: existing.member_id,
      projectId: existing.project_id,
      action: "forget",
      factId,
      actor,
      detail: { reason: reason.trim() || "", text: existing.text },
      nowMs,
    });
    return mapFactRow(this.getFactRow(factId)!, nowMs);
  }

  restoreFact(
    factId: string,
    actor: MemoryActor,
    nowMs = Date.now(),
    scope?: MemoryResourceScope,
  ): MemberMemoryFact {
    if (actor.actorKind !== "human") {
      throw new ServiceError(
        "仅人类可从墓碑回收站恢复被遗忘的记忆",
        403,
        "MEMORY_RESTORE_HUMAN_ONLY",
      );
    }
    const existing = assertFound(this.getFactRow(factId), `Memory fact '${factId}' not found`, "MEMORY_NOT_FOUND");
    this.assertFactMatchesScope(existing, scope);
    const nextExpiresAt = nowMs + existing.ttl_days * DAY_MS;
    this.db
      .prepare(
        `UPDATE member_memory_facts SET
           freshness_state = 'fresh', forgotten_at = NULL, forgotten_by_user_id = NULL,
           forget_reason = NULL, last_verified_at = ?, expires_at = ?,
           version = version + 1, updated_at = ?
         WHERE id = ?`,
      )
      .run(nowMs, nextExpiresAt, nowMs, factId);

    this.recordAudit({
      memberId: existing.member_id,
      projectId: existing.project_id,
      action: "restore",
      factId,
      actor,
      nowMs,
    });
    return mapFactRow(this.getFactRow(factId)!, nowMs);
  }

  flagFactNeedsReview(
    factId: string,
    reason: string,
    actor: MemoryActor,
    nowMs = Date.now(),
    scope?: MemoryResourceScope,
  ): MemberMemoryFact {
    const existing = assertFound(this.getFactRow(factId), `Memory fact '${factId}' not found`, "MEMORY_NOT_FOUND");
    this.assertFactMatchesScope(existing, scope);
    if (existing.freshness_state === "forgotten" || existing.freshness_state === "superseded") {
      return mapFactRow(existing, nowMs);
    }
    this.db
      .prepare(
        `UPDATE member_memory_facts SET
           freshness_state = 'needs_review', version = version + 1, updated_at = ?
         WHERE id = ?`,
      )
      .run(nowMs, factId);
    this.recordAudit({
      memberId: existing.member_id,
      projectId: existing.project_id,
      action: "flag_review",
      factId,
      actor,
      detail: { reason },
      nowMs,
    });
    return mapFactRow(this.getFactRow(factId)!, nowMs);
  }

  // ==================== Topics (L3) ====================

  listTopics(memberId: string, projectId: string | null): MemberMemoryTopic[] {
    const rows = (
      projectId
        ? this.db
            .prepare(
              `SELECT * FROM member_memory_topics
               WHERE member_id = ? AND (project_id = ? OR project_id IS NULL)
               ORDER BY updated_at DESC`,
            )
            .all(memberId, projectId)
        : this.db
            .prepare(
              `SELECT * FROM member_memory_topics
               WHERE member_id = ? AND project_id IS NULL
               ORDER BY updated_at DESC`,
            )
            .all(memberId)
    ) as TopicRow[];
    return rows.map(mapTopicRow);
  }

  getTopicBySlug(memberId: string, projectId: string | null, slug: string): MemberMemoryTopic | null {
    const row = (
      projectId
        ? this.db
            .prepare(
              `SELECT * FROM member_memory_topics
               WHERE member_id = ? AND project_id = ? AND slug = ?
               LIMIT 1`,
            )
            .get(memberId, projectId, slug)
        : this.db
            .prepare(
              `SELECT * FROM member_memory_topics
               WHERE member_id = ? AND project_id IS NULL AND slug = ?
               LIMIT 1`,
            )
            .get(memberId, slug)
    ) as TopicRow | undefined;
    return row ? mapTopicRow(row) : null;
  }

  upsertTopic(
    memberId: string,
    projectId: string | null,
    input: unknown,
    actor: MemoryActor,
    nowMs = Date.now(),
  ): MemberMemoryTopic {
    if (actor.actorKind === "bot") {
      this.recordAudit({
        memberId,
        projectId,
        action: "reject_guard",
        actor,
        detail: { guard: "bot_memory_write_forbidden", target: "topic" },
        nowMs,
      });
      throw new ServiceError(
        "机器人禁止自行写入或修改人设偏好记忆，仅具备权限的人类可维护",
        403,
        "BOT_MEMORY_WRITE_FORBIDDEN",
      );
    }
    const data = parseWithSchema(CreateMemoryTopicInputSchema, input, "INVALID_TOPIC_INPUT");
    const policy = this.getPolicy(memberId);
    if (data.isFromPrivateDm && policy.privateDmIngestion === "never") {
      throw new ServiceError("私信内容禁止写入主题记忆", 403, "MEMORY_PRIVATE_DM_FORBIDDEN");
    }
    const topicCombined = `${data.title}\n${data.summary}\n${data.bodyMd}`;
    const overlapHit = detectWorkContentOverlap(topicCombined, "preference");
    if (overlapHit) {
      this.recordAudit({
        memberId,
        projectId,
        action: "reject_guard",
        actor,
        detail: { guard: "work_content_overlap", rule: overlapHit, target: "topic" },
        nowMs,
      });
      throw new ServiceError(
        `人设偏好档案禁止写入工作内容 (${overlapHit})；Wiki、任务报告、Work Items、产物与代码请按需实时读取。`,
        400,
        "MEMORY_WORK_CONTENT_OVERLAP",
      );
    }
    const secretHit = detectMemorySecret(topicCombined);
    if (secretHit) {
      throw new ServiceError(`主题记忆检测到密钥 (${secretHit})`, 400, "MEMORY_SECRET_DETECTED");
    }
    const injHit = detectPromptInjection(`${data.title}\n${data.summary}\n${data.bodyMd}`);
    if (injHit) {
      throw new ServiceError(`主题记忆检测到指令劫持 (${injHit})`, 400, "MEMORY_PROMPT_INJECTION_REJECTED");
    }

    const safeSlug = sanitizeMemoryMirrorSlug(data.slug);
    const existing = this.getTopicBySlug(memberId, projectId, safeSlug);
    if (existing) {
      this.db
        .prepare(
          `UPDATE member_memory_topics SET
             title = ?, summary = ?, body_md = ?, source_refs_json = ?,
             ttl_days = ?, freshness_state = 'fresh', last_verified_at = ?,
             version = version + 1, updated_at = ?
           WHERE id = ?`,
        )
        .run(
          data.title,
          data.summary,
          data.bodyMd,
          stringifyJson(data.sourceRefs),
          data.ttlDays ?? existing.ttlDays,
          nowMs,
          nowMs,
          existing.id,
        );
      return this.getTopicBySlug(memberId, projectId, safeSlug)!;
    }

    const id = newId("mtopic");
    this.db
      .prepare(
        `INSERT INTO member_memory_topics (
           id, member_id, project_id, slug, title, summary, body_md,
           source_refs_json, ttl_days, freshness_state, last_verified_at,
           version, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'fresh', ?, 1, ?, ?)`,
      )
      .run(
        id,
        memberId,
        projectId,
        safeSlug,
        data.title,
        data.summary,
        data.bodyMd,
        stringifyJson(data.sourceRefs),
        data.ttlDays ?? 60,
        nowMs,
        nowMs,
        nowMs,
      );
    this.recordAudit({
      memberId,
      projectId,
      action: "add",
      actor,
      detail: { topicSlug: safeSlug },
      nowMs,
    });
    return this.getTopicBySlug(memberId, projectId, safeSlug)!;
  }

  updateTopic(
    topicId: string,
    input: unknown,
    nowMs = Date.now(),
    actor?: MemoryActor,
    scope?: MemoryResourceScope,
  ): MemberMemoryTopic {
    if (actor?.actorKind === "bot") {
      throw new ServiceError(
        "机器人禁止自行写入或修改人设偏好记忆，仅具备权限的人类可维护",
        403,
        "BOT_MEMORY_WRITE_FORBIDDEN",
      );
    }
    const data = parseWithSchema(UpdateMemoryTopicInputSchema, input, "INVALID_TOPIC_UPDATE");
    const row = assertFound(
      this.db.prepare("SELECT * FROM member_memory_topics WHERE id = ? LIMIT 1").get(topicId) as TopicRow | undefined,
      `Topic '${topicId}' not found`,
      "TOPIC_NOT_FOUND",
    );
    this.assertTopicMatchesScope(row, scope);
    if (data.expectedVersion !== undefined && row.version !== data.expectedVersion) {
      throw new ServiceError("主题记忆版本冲突", 409, "TOPIC_VERSION_CONFLICT");
    }
    const mergedText = `${data.title ?? row.title}\n${data.summary ?? row.summary}\n${data.bodyMd ?? row.body_md}`;
    const overlapHit = detectWorkContentOverlap(mergedText, "preference");
    if (overlapHit) {
      throw new ServiceError(
        `人设偏好档案禁止写入工作内容 (${overlapHit})；Wiki、任务报告、Work Items、产物与代码请按需实时读取。`,
        400,
        "MEMORY_WORK_CONTENT_OVERLAP",
      );
    }
    const secretHit = detectMemorySecret(mergedText);
    if (secretHit) {
      throw new ServiceError(`主题记忆检测到密钥 (${secretHit})`, 400, "MEMORY_SECRET_DETECTED");
    }
    this.db
      .prepare(
        `UPDATE member_memory_topics SET
           title = ?, summary = ?, body_md = ?, source_refs_json = ?,
           ttl_days = ?, freshness_state = 'fresh', last_verified_at = ?,
           version = version + 1, updated_at = ?
         WHERE id = ?`,
      )
      .run(
        data.title ?? row.title,
        data.summary ?? row.summary,
        data.bodyMd ?? row.body_md,
        data.sourceRefs ? stringifyJson(data.sourceRefs) : row.source_refs_json,
        data.ttlDays ?? row.ttl_days,
        nowMs,
        nowMs,
        topicId,
      );
    return mapTopicRow(
      this.db.prepare("SELECT * FROM member_memory_topics WHERE id = ? LIMIT 1").get(topicId) as TopicRow,
    );
  }

  // ==================== Journal (L4) ====================

  appendJournalEntry(input: {
    memberId: string;
    projectId: string;
    entryKind: MemoryJournalEntryKind;
    sourceRef?: string | null;
    lineText: string;
    nowMs?: number;
  }): MemberMemoryJournalEntry | null {
    const nowMs = input.nowMs ?? Date.now();
    const monthKey = formatMonthKey(nowMs);
    const id = newId("mjrn");
    const lineText = normalizeMemoryFactText(input.lineText);
    const res = this.db
      .prepare(
        `INSERT OR IGNORE INTO member_memory_journal (
           id, member_id, project_id, month_key, entry_kind, source_ref, line_text, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(id, input.memberId, input.projectId, monthKey, input.entryKind, input.sourceRef ?? null, lineText, nowMs);
    if (res.changes === 0) {
      return null;
    }
    return mapJournalRow(
      this.db.prepare("SELECT * FROM member_memory_journal WHERE id = ? LIMIT 1").get(id) as JournalRow,
    );
  }

  listJournal(memberId: string, projectId: string, monthKey?: string): MemberMemoryJournalEntry[] {
    const rows = (
      monthKey
        ? this.db
            .prepare(
              `SELECT * FROM member_memory_journal
               WHERE member_id = ? AND project_id = ? AND month_key = ?
               ORDER BY created_at DESC`,
            )
            .all(memberId, projectId, monthKey)
        : this.db
            .prepare(
              `SELECT * FROM member_memory_journal
               WHERE member_id = ? AND project_id = ?
               ORDER BY month_key DESC, created_at DESC
               LIMIT 200`,
            )
            .all(memberId, projectId)
    ) as JournalRow[];
    return rows.map(mapJournalRow);
  }

  /** No-op by owner directive: persona-only memory must never auto-record Work Item closures into journal or mutate facts. */
  onWorkItemClosed(_item: WorkItem, _nowMs = Date.now()): void {
    // Work Item history is read live from work_items; never duplicated into bot memory.
  }

  // ==================== Audit & Search ====================

  listAudit(memberId: string, projectId?: string | null, limit = 100): MemberMemoryAuditEntry[] {
    const rows = (
      projectId !== undefined && projectId !== null
        ? this.db
            .prepare(
              `SELECT * FROM member_memory_audit
               WHERE member_id = ? AND (project_id = ? OR project_id IS NULL)
               ORDER BY created_at DESC
               LIMIT ?`,
            )
            .all(memberId, projectId, limit)
        : this.db
            .prepare(
              `SELECT * FROM member_memory_audit
               WHERE member_id = ?
               ORDER BY created_at DESC
               LIMIT ?`,
            )
            .all(memberId, limit)
    ) as AuditRow[];
    return rows.map(mapAuditRow);
  }

  searchMemory(
    memberId: string,
    projectId: string,
    query: string,
    nowMs = Date.now(),
  ): {
    facts: MemberMemoryFact[];
    topics: MemberMemoryTopic[];
    journal: MemberMemoryJournalEntry[];
    closedItems: Array<{ id: string; number: number; title: string; status: string }>;
  } {
    const q = query.trim().toLowerCase();
    const { facts } = this.listFacts(memberId, projectId, { state: "active", q, nowMs });
    const topics = this.listTopics(memberId, projectId).filter(
      (t) =>
        !q ||
        `${t.slug} ${t.title} ${t.summary} ${t.bodyMd}`.toLowerCase().includes(q),
    );
    const journal = this.listJournal(memberId, projectId).filter(
      (j) => !q || j.lineText.toLowerCase().includes(q),
    );
    const closedItems = (
      q
        ? this.db
            .prepare(
              `SELECT id, number, title, status FROM work_items
               WHERE project_id = ? AND status IN ('done', 'canceled')
                 AND archived_at IS NULL
                 AND (lower(title) LIKE ? OR lower(description_md) LIKE ?)
               ORDER BY updated_at DESC
               LIMIT 20`,
            )
            .all(projectId, `%${q}%`, `%${q}%`)
        : this.db
            .prepare(
              `SELECT id, number, title, status FROM work_items
               WHERE project_id = ? AND status IN ('done', 'canceled')
                 AND archived_at IS NULL
               ORDER BY updated_at DESC
               LIMIT 10`,
            )
            .all(projectId)
    ) as Array<{ id: string; number: number; title: string; status: string }>;

    return { facts, topics, journal, closedItems };
  }

  buildMemberPromptMemorySection(
    memberId: string,
    projectId: string,
    opts?: { nowMs?: number },
  ): { text: string; includedFactIds: string[]; approxTokens: number } {
    const nowMs = opts?.nowMs ?? Date.now();
    const policy = this.getPolicy(memberId);
    const { facts } = this.listFacts(memberId, projectId, { state: "active", nowMs });
    const personaPreferences = facts.filter((f) => f.kind === "preference");

    const formatted = formatMemberMemoryPromptSection({
      facts: personaPreferences,
      topics: [],
      nowMs,
      maxActiveFacts: policy.maxActiveFacts,
      loadTokenBudget: policy.loadTokenBudget,
    });

    if (formatted.includedFactIds.length > 0) {
      const stmt = this.db.prepare(
        `UPDATE member_memory_facts SET last_used_at = ?, use_count = use_count + 1 WHERE id = ?`,
      );
      this.db.transaction(() => {
        for (const id of formatted.includedFactIds) {
          stmt.run(nowMs, id);
        }
      })();
    }

    return formatted;
  }

  // ==================== Background Sweep & Compaction (OD-7) ====================

  runFreshnessSweep(opts?: {
    memberId?: string;
    projectId?: string;
    nowMs?: number;
  }): {
    updatedCount: number;
    flaggedMissingPathCount: number;
    byState: Record<string, number>;
  } {
    const nowMs = opts?.nowMs ?? Date.now();
    const clauses = ["freshness_state IN ('fresh', 'aging', 'stale', 'needs_review')"];
    const params: unknown[] = [];
    if (opts?.memberId) {
      clauses.push("member_id = ?");
      params.push(opts.memberId);
    }
    if (opts?.projectId) {
      clauses.push("project_id = ?");
      params.push(opts.projectId);
    }

    const rows = this.db
      .prepare(`SELECT * FROM member_memory_facts WHERE ${clauses.join(" AND ")}`)
      .all(...params) as FactRow[];

    const localPathCache = new Map<string, string | null>();
    let updatedCount = 0;
    let flaggedMissingPathCount = 0;
    const byState: Record<string, number> = {};

    const updateStmt = this.db.prepare(
      `UPDATE member_memory_facts SET freshness_state = ?, updated_at = ? WHERE id = ?`,
    );

    this.db.transaction(() => {
      for (const row of rows) {
        let missingPath: string | null = null;
        if (row.kind === "entity_ref" && row.project_id && row.freshness_state !== "needs_review") {
          let localPath = localPathCache.get(row.project_id);
          if (localPath === undefined) {
            localPath = this.resolveProjectLocalPath(row.project_id);
            localPathCache.set(row.project_id, localPath);
          }
          if (localPath && fs.existsSync(localPath)) {
            for (const rel of extractRelativeEntityPaths(row.text)) {
              const abs = path.resolve(localPath, rel);
              if (abs.startsWith(path.resolve(localPath)) && !fs.existsSync(abs)) {
                missingPath = rel;
                break;
              }
            }
          }
        }

        if (missingPath) {
          updateStmt.run("needs_review", nowMs, row.id);
          this.recordAudit({
            memberId: row.member_id,
            projectId: row.project_id,
            action: "flag_review",
            factId: row.id,
            actor: { actorKind: "system" },
            detail: { reason: "missing_entity_path", path: missingPath },
            nowMs,
          });
          updatedCount += 1;
          flaggedMissingPathCount += 1;
          byState.needs_review = (byState.needs_review ?? 0) + 1;
          continue;
        }

        const calc = computeMemoryFreshness({
          kind: MemoryFactKindSchema.catch("fact").parse(row.kind),
          lastVerifiedAt: row.last_verified_at,
          nowMs,
          ttlDays: row.ttl_days,
          pinned: row.pinned === 1,
          expiresAt: row.expires_at,
          currentState: MemoryFreshnessStateSchema.catch("fresh").parse(row.freshness_state),
          authorityWeight: row.authority_weight,
          confidence: row.confidence,
        });
        if (calc.freshnessState !== row.freshness_state) {
          updateStmt.run(calc.freshnessState, nowMs, row.id);
          updatedCount += 1;
        }
        byState[calc.freshnessState] = (byState[calc.freshnessState] ?? 0) + 1;
      }
    })();

    return { updatedCount, flaggedMissingPathCount, byState };
  }

  runCompaction(
    memberId: string,
    projectId: string,
    opts?: { nowMs?: number; actor?: MemoryActor },
  ): {
    dedupedCount: number;
    archivedStaleCount: number;
    backfilledJournalCount: number;
    proposalsCreated: MemoryCompactionProposal[];
    mirrorWritten: boolean;
  } {
    const nowMs = opts?.nowMs ?? Date.now();
    const actor: MemoryActor = opts?.actor ?? { actorKind: "system" };
    const policy = this.getPolicy(memberId);

    // Stage 1 (0-Token auto cleanup)
    let dedupedCount = 0;
    let archivedStaleCount = 0;
    let backfilledJournalCount = 0;

    const activeRows = this.db
      .prepare(
        `SELECT * FROM member_memory_facts
         WHERE member_id = ? AND project_id = ?
           AND freshness_state IN ('fresh', 'aging', 'stale', 'needs_review')
         ORDER BY authority_weight DESC, last_verified_at DESC`,
      )
      .all(memberId, projectId) as FactRow[];

    const seenHash = new Map<string, FactRow>();
    this.db.transaction(() => {
      for (const row of activeRows) {
        const winner = seenHash.get(row.normalized_hash);
        if (winner) {
          this.db
            .prepare(
              `UPDATE member_memory_facts SET freshness_state = 'superseded', superseded_by_fact_id = ?, updated_at = ? WHERE id = ?`,
            )
            .run(winner.id, nowMs, row.id);
          dedupedCount += 1;
          continue;
        }
        seenHash.set(row.normalized_hash, row);

        // Enforce deep stale marking (>2x TTL) on non-pinned non-owner_direct items
        const ageDays = Math.max(0, (nowMs - row.last_verified_at) / DAY_MS);
        if (
          row.pinned === 0 &&
          row.source_kind !== "owner_direct" &&
          ageDays >= row.ttl_days * 2 &&
          row.freshness_state !== "stale" &&
          row.freshness_state !== "needs_review"
        ) {
          this.db
            .prepare(`UPDATE member_memory_facts SET freshness_state = 'stale', updated_at = ? WHERE id = ?`)
            .run(nowMs, row.id);
          archivedStaleCount += 1;
        }
      }
      // Persona-only memory: never backfill closed Work Items into member_memory_journal.
    })();

    // Stage 2 (OD-7 human-confirm proposals; NEVER auto-deletes pinned or owner_direct facts)
    const remainingActive = this.db
      .prepare(
        `SELECT * FROM member_memory_facts
         WHERE member_id = ? AND project_id = ?
           AND freshness_state IN ('fresh', 'aging', 'stale', 'needs_review')
         ORDER BY last_verified_at DESC`,
      )
      .all(memberId, projectId) as FactRow[];

    const existingPending = this.listCompactionProposals(memberId, projectId, "pending");
    const existingKeys = new Set(
      existingPending.map((p) => `${p.proposalKind}:${[...p.sourceFactIds].sort().join(",")}`),
    );
    const proposalsCreated: MemoryCompactionProposal[] = [];

    const insertProposal = (input: {
      proposalKind: "merge_similar" | "distill_topic" | "forget_stale";
      title: string;
      rationale: string;
      sourceFactIds: string[];
      proposedPayload: Record<string, unknown>;
    }) => {
      const key = `${input.proposalKind}:${[...input.sourceFactIds].sort().join(",")}`;
      if (existingKeys.has(key)) return;
      existingKeys.add(key);
      const id = newId("mprop");
      this.db
        .prepare(
          `INSERT INTO memory_compaction_proposals (
             id, member_id, project_id, proposal_kind, title, rationale,
             source_fact_ids_json, proposed_payload_json, status, created_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)`,
        )
        .run(
          id,
          memberId,
          projectId,
          input.proposalKind,
          input.title,
          input.rationale,
          stringifyJson(input.sourceFactIds),
          stringifyJson(input.proposedPayload),
          nowMs,
        );
      const row = this.db
        .prepare("SELECT * FROM memory_compaction_proposals WHERE id = ? LIMIT 1")
        .get(id) as ProposalRow;
      proposalsCreated.push(mapProposalRow(row));
    };

    // Detect similar pairs (0.55 <= Jaccard < 0.85)
    for (let i = 0; i < remainingActive.length; i += 1) {
      for (let j = i + 1; j < remainingActive.length; j += 1) {
        const a = remainingActive[i]!;
        const b = remainingActive[j]!;
        const sim = computeJaccardSimilarity(a.text, b.text);
        if (sim >= 0.55 && sim < 0.85) {
          insertProposal({
            proposalKind: "merge_similar",
            title: `合并相似记忆（相似度 ${Math.round(sim * 100)}%）`,
            rationale: "检测到两条高度相似的活跃记忆，建议合并保留较权威/较新的一条。",
            sourceFactIds: [a.id, b.id],
            proposedPayload: { mergedText: a.authority_weight >= b.authority_weight ? a.text : b.text },
          });
        }
      }
    }

    // Propose forgetting deep-stale non-pinned non-owner_direct entries
    const deepStaleCandidates = remainingActive.filter((r) => {
      if (r.pinned === 1 || r.source_kind === "owner_direct") return false;
      const ageDays = Math.max(0, (nowMs - r.last_verified_at) / DAY_MS);
      return ageDays >= r.ttl_days * 2;
    });
    if (deepStaleCandidates.length > 0) {
      insertProposal({
        proposalKind: "forget_stale",
        title: `建议遗忘 ${deepStaleCandidates.length} 条超期记忆（>2×TTL）`,
        rationale: "这些条目已超过有效期两倍且未置顶/非 Owner 直述，经人类确认后写入墓碑归档。",
        sourceFactIds: deepStaleCandidates.map((r) => r.id),
        proposedPayload: { texts: deepStaleCandidates.map((r) => r.text) },
      });
    }

    this.recordAudit({
      memberId,
      projectId,
      action: "compact",
      actor,
      detail: {
        dedupedCount,
        archivedStaleCount,
        backfilledJournalCount,
        proposalsCreated: proposalsCreated.length,
      },
      nowMs,
    });

    let mirrorWritten = false;
    const orgSettings = this.orgSettingsService.getOrgSettings();
    if (policy.exportMirrorToWorkspace || orgSettings.exportMemoryMirrorToWorkspace) {
      const mirrored = this.syncWorkspaceMirror(memberId, projectId, nowMs);
      mirrorWritten = mirrored.written;
    }

    return {
      dedupedCount,
      archivedStaleCount,
      backfilledJournalCount,
      proposalsCreated,
      mirrorWritten,
    };
  }

  listCompactionProposals(
    memberId: string,
    projectId: string | null,
    status?: "pending" | "approved" | "rejected",
  ): MemoryCompactionProposal[] {
    const clauses = ["member_id = ?"];
    const params: unknown[] = [memberId];
    if (projectId !== null) {
      clauses.push("(project_id = ? OR project_id IS NULL)");
      params.push(projectId);
    }
    if (status) {
      clauses.push("status = ?");
      params.push(status);
    }
    const rows = this.db
      .prepare(
        `SELECT * FROM memory_compaction_proposals
         WHERE ${clauses.join(" AND ")}
         ORDER BY created_at DESC`,
      )
      .all(...params) as ProposalRow[];
    return rows.map(mapProposalRow);
  }

  decideCompactionProposal(
    proposalId: string,
    decision: "approved" | "rejected",
    actorUserId: string,
    nowMs = Date.now(),
    scope?: MemoryResourceScope,
  ): MemoryCompactionProposal {
    const row = assertFound(
      this.db
        .prepare("SELECT * FROM memory_compaction_proposals WHERE id = ? LIMIT 1")
        .get(proposalId) as ProposalRow | undefined,
      `Compaction proposal '${proposalId}' not found`,
      "PROPOSAL_NOT_FOUND",
    );
    this.assertProposalMatchesScope(row, scope);
    if (row.status !== "pending") {
      throw new ServiceError("该整理提案已处理", 409, "PROPOSAL_ALREADY_RESOLVED");
    }

    const factIds = parseJson<string[]>(row.source_fact_ids_json, []);
    const payload = parseJson<Record<string, unknown>>(row.proposed_payload_json, {});

    if (decision === "approved") {
      if (row.proposal_kind === "forget_stale") {
        for (const fid of factIds) {
          const fRow = this.getFactRow(fid);
          if (!fRow || fRow.pinned === 1 || fRow.source_kind === "owner_direct") continue;
          this.forgetFact(
            fid,
            { actorKind: "human", userId: actorUserId },
            "Compaction proposal approved",
            nowMs,
          );
        }
      } else if (row.proposal_kind === "merge_similar" && factIds.length >= 2) {
        const mergedText =
          typeof payload.mergedText === "string" && payload.mergedText.trim()
            ? payload.mergedText.trim()
            : this.getFactRow(factIds[0]!)?.text ?? "";
        if (mergedText && row.project_id) {
          const keeper = this.writeFact(
            row.member_id,
            row.project_id,
            { text: mergedText, sourceKind: "manual_ui", kind: "preference" },
            { actorKind: "human", userId: actorUserId },
            { nowMs },
          );
          for (const fid of factIds) {
            if (fid !== keeper.fact.id) {
              this.db
                .prepare(
                  `UPDATE member_memory_facts SET freshness_state = 'superseded', superseded_by_fact_id = ?, updated_at = ? WHERE id = ?`,
                )
                .run(keeper.fact.id, nowMs, fid);
            }
          }
        }
      }
    }

    this.db
      .prepare(
        `UPDATE memory_compaction_proposals SET
           status = ?, resolved_by_user_id = ?, resolved_at = ?
         WHERE id = ?`,
      )
      .run(decision, actorUserId, nowMs, proposalId);

    this.recordAudit({
      memberId: row.member_id,
      projectId: row.project_id,
      action:
        decision === "approved"
          ? "compaction_proposal_approved"
          : "compaction_proposal_rejected",
      actor: { actorKind: "human", userId: actorUserId },
      detail: { proposalId, proposalKind: row.proposal_kind, factIds },
      nowMs,
    });

    return mapProposalRow(
      this.db
        .prepare("SELECT * FROM memory_compaction_proposals WHERE id = ? LIMIT 1")
        .get(proposalId) as ProposalRow,
    );
  }

  // ==================== Export / Import / One-Way Workspace Mirror ====================

  exportMemoryBundle(
    memberId: string,
    projectId: string,
    actor: MemoryActor,
    nowMs = Date.now(),
  ): MemberMemoryExportBundle {
    const memberRow = this.db
      .prepare("SELECT slug, id FROM members WHERE id = ? LIMIT 1")
      .get(memberId) as { slug?: string | null; id: string } | undefined;
    const memberSlug = sanitizeMemoryMirrorSlug(memberRow?.slug || memberRow?.id || memberId);
    const { facts } = this.listFacts(memberId, projectId, { state: "active", nowMs });

    const safeFacts = facts
      .filter((f) => f.kind === "preference" && detectMemorySecret(f.text) === null)
      .map((f) => ({
        scope: f.scope,
        kind: f.kind,
        topicKey: f.topicKey,
        text: f.text,
        sourceRef: f.sourceRef,
        pinned: f.pinned,
        ttlDays: f.ttlDays,
      }));

    const safeTopics: Array<{
      slug: string;
      title: string;
      summary: string;
      bodyMd: string;
      sourceRefs: string[];
      ttlDays?: number;
    }> = [];

    this.recordAudit({
      memberId,
      projectId,
      action: "export",
      actor,
      detail: { factsCount: safeFacts.length, topicsCount: safeTopics.length },
      nowMs,
    });

    return MemberMemoryExportBundleSchema.parse({
      format: "gamestudio.member-memory.v1",
      schemaVersion: 1,
      exportedAt: new Date(nowMs).toISOString(),
      memberSlug,
      facts: safeFacts,
      topics: safeTopics,
    });
  }

  importMemoryBundle(
    memberId: string,
    projectId: string,
    rawBundle: unknown,
    actor: MemoryActor,
    nowMs = Date.now(),
  ): {
    importedFacts: MemberMemoryFact[];
    rejected: Array<{ text: string; code: string; message: string }>;
    importedTopics: MemberMemoryTopic[];
  } {
    const bundle = parseWithSchema(
      MemberMemoryExportBundleSchema,
      rawBundle,
      "INVALID_MEMORY_BUNDLE",
    );
    const importedFacts: MemberMemoryFact[] = [];
    const rejected: Array<{ text: string; code: string; message: string }> = [];

    for (const item of bundle.facts) {
      try {
        // D25: all imported facts go through all 5 guards and land in needs_review
        const res = this.writeFact(
          memberId,
          projectId,
          {
            scope: item.scope,
            kind: item.kind,
            topicKey: item.topicKey,
            text: item.text,
            sourceKind: "import",
            sourceRef: item.sourceRef ?? `import:${bundle.memberSlug}`,
            pinned: false,
            ttlDays: item.ttlDays,
          },
          actor,
          { forceNeedsReview: true, nowMs },
        );
        importedFacts.push(res.fact);
      } catch (err) {
        rejected.push({
          text: item.text,
          code: err instanceof ServiceError ? err.code : "IMPORT_ERROR",
          message: err instanceof Error ? err.message : String(err),
        });
      }
    }

    const importedTopics: MemberMemoryTopic[] = [];
    for (const topic of bundle.topics) {
      try {
        importedTopics.push(
          this.upsertTopic(memberId, projectId, topic, actor, nowMs),
        );
      } catch {
        // Skip invalid topics without aborting valid entries
      }
    }

    this.recordAudit({
      memberId,
      projectId,
      action: "import",
      actor,
      detail: {
        importedFactsCount: importedFacts.length,
        rejectedCount: rejected.length,
        importedTopicsCount: importedTopics.length,
      },
      nowMs,
    });

    return { importedFacts, rejected, importedTopics };
  }

  /** One-way read-only workspace mirror into `<projectRoot>/.gamestudio/members/<safe-slug>/`. */
  syncWorkspaceMirror(
    memberId: string,
    projectId: string,
    nowMs = Date.now(),
    explicitProjectRoot?: string,
  ): { written: boolean; targetDir: string | null; files: string[] } {
    const root = explicitProjectRoot?.trim() || this.resolveProjectLocalPath(projectId);
    if (!root || !fs.existsSync(root)) {
      return { written: false, targetDir: null, files: [] };
    }
    const memberRow = this.db
      .prepare("SELECT slug, display_name FROM members WHERE id = ? LIMIT 1")
      .get(memberId) as { slug?: string | null; display_name: string } | undefined;
    if (!memberRow) {
      return { written: false, targetDir: null, files: [] };
    }
    const safeSlug = sanitizeMemoryMirrorSlug(memberRow.slug || memberRow.display_name || memberId);
    const membersRoot = path.resolve(root, ".gamestudio", "members");
    const targetDir = path.resolve(membersRoot, safeSlug);
    if (!targetDir.startsWith(membersRoot + path.sep)) {
      return { written: false, targetDir: null, files: [] };
    }

    const memoryDir = path.join(targetDir, "memory");
    const journalDir = path.join(memoryDir, "journal");
    fs.mkdirSync(journalDir, { recursive: true });

    const files: string[] = [];
    const profile = this.memberProfileService.getBotProfile(memberId);
    const charterContent = [
      `# ${memberRow.display_name} · 章程（只读镜像）`,
      "",
      "> 权威真源在 GameStudio SQLite 数据库，请勿直接手改此镜像文件。",
      "",
      profile?.charterMd || "（暂无章程内容）",
      "",
      ...(profile && profile.neverRules.length > 0
        ? ["## Never 红线", ...profile.neverRules.map((r) => `- ${r}`)]
        : []),
    ].join("\n");
    const charterPath = path.join(targetDir, "CHARTER.md");
    fs.writeFileSync(charterPath, charterContent, "utf8");
    files.push(charterPath);

    const { facts } = this.listFacts(memberId, projectId, { state: "active", nowMs });
    const personaPreferences = facts.filter((f) => f.kind === "preference");
    const memoryContent = [
      `# ${memberRow.display_name} · 成员人设与偏好（只读镜像 · ${formatDateYmd(nowMs)}）`,
      "",
      "> 权威真源在 GameStudio SQLite 数据库，手动编辑不会回写。仅同步个人交互偏好，不含 Wiki/任务报告/Work Items/日志内容。",
      "",
      ...personaPreferences.map((f) => {
        const state = f.computedFreshnessState ?? f.freshnessState;
        return `- [${formatDateYmd(f.lastVerifiedAt)} | ${f.sourceKind} | ${state}] ${f.text}`;
      }),
    ].join("\n");
    const memoryPath = path.join(targetDir, "MEMORY.md");
    fs.writeFileSync(memoryPath, memoryContent, "utf8");
    files.push(memoryPath);

    return { written: true, targetDir, files };
  }
}

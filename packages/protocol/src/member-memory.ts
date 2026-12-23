import { z } from "zod";
import { BotSandboxPolicySchema, ReadScopeConfigSchema } from "./member-templates.js";

const DAY_MS = 86_400_000;

export const MemoryFactScopeSchema = z.enum(["project", "studio_shared"]);
export type MemoryFactScope = z.infer<typeof MemoryFactScopeSchema>;

export const MemoryFactKindSchema = z.enum([
  "fact",
  "preference",
  "decision",
  "convention",
  "entity_ref",
]);
export type MemoryFactKind = z.infer<typeof MemoryFactKindSchema>;

export const MemorySourceKindSchema = z.enum([
  "owner_direct",
  "human_member",
  "decision_card",
  "item_outcome",
  "bot_observation",
  "manual_ui",
  "import",
  "template",
]);
export type MemorySourceKind = z.infer<typeof MemorySourceKindSchema>;

export const MemoryFreshnessStateSchema = z.enum([
  "fresh",
  "aging",
  "stale",
  "needs_review",
  "superseded",
  "forgotten",
]);
export type MemoryFreshnessState = z.infer<typeof MemoryFreshnessStateSchema>;

export const MemoryTopicFreshnessStateSchema = z.enum([
  "fresh",
  "aging",
  "stale",
  "needs_review",
  "archived",
]);
export type MemoryTopicFreshnessState = z.infer<typeof MemoryTopicFreshnessStateSchema>;

export const MemoryJournalEntryKindSchema = z.enum([
  "item_done",
  "item_canceled",
  "decision",
  "handoff",
  "compaction",
]);
export type MemoryJournalEntryKind = z.infer<typeof MemoryJournalEntryKindSchema>;

export const MemoryAuditActionSchema = z.enum([
  "add",
  "refresh",
  "supersede",
  "verify",
  "pin",
  "unpin",
  "edit",
  "forget",
  "restore",
  "reject_guard",
  "compact",
  "import",
  "export",
  "flag_review",
  "compaction_proposal_approved",
  "compaction_proposal_rejected",
]);
export type MemoryAuditAction = z.infer<typeof MemoryAuditActionSchema>;

/** OD-6: Default TTL in days per memory fact kind. */
export const DEFAULT_MEMORY_TTL_DAYS_BY_KIND: Readonly<Record<MemoryFactKind, number>> = {
  preference: 180,
  decision: 90,
  convention: 90,
  fact: 30,
  entity_ref: 21,
};

/** Authority weights derived from source_kind to prevent low-authority overrides. */
export const MEMORY_AUTHORITY_BY_SOURCE_KIND: Readonly<Record<MemorySourceKind, number>> = {
  owner_direct: 1.0,
  decision_card: 0.95,
  manual_ui: 0.95,
  item_outcome: 0.85,
  human_member: 0.8,
  template: 0.7,
  bot_observation: 0.65,
  import: 0.6,
};

export const MemoryPolicySchema = z.object({
  maxActiveFacts: z.number().int().min(5).max(200).default(50),
  maxStudioSharedFacts: z.number().int().min(5).max(200).default(50),
  maxProjectFacts: z.number().int().min(10).max(1000).default(200),
  loadTokenBudget: z.number().int().min(200).max(8000).default(1500),
  ttlDaysByKind: z
    .object({
      preference: z.number().int().min(1).max(3650).default(180),
      decision: z.number().int().min(1).max(3650).default(90),
      convention: z.number().int().min(1).max(3650).default(90),
      fact: z.number().int().min(1).max(3650).default(30),
      entity_ref: z.number().int().min(1).max(3650).default(21),
    })
    .default(DEFAULT_MEMORY_TTL_DAYS_BY_KIND),
  autoCompactionIntervalDays: z.number().int().min(1).max(90).default(14),
  t1CompactionRequiresConfirm: z.boolean().default(true),
  privateDmIngestion: z.enum(["never", "explicit_remember"]).default("never"),
  exportMirrorToWorkspace: z.boolean().default(false),
});
export type MemoryPolicy = z.infer<typeof MemoryPolicySchema>;

export const DEFAULT_MEMORY_POLICY: MemoryPolicy = MemoryPolicySchema.parse({});

export const BotProfileBehaviorSchema = z.enum([
  "coordinator",
  "specialist",
  "reviewer",
  "contributor",
  "observer",
]);

export const BotProfileAutonomySchema = z.enum([
  "read_only",
  "confirm_every_step",
  "key_decisions",
  "full_auto",
]);

export const BotProfileSchema = z.object({
  memberId: z.string().min(1),
  behaviorProfile: BotProfileBehaviorSchema.default("specialist"),
  charterMd: z.string().default(""),
  neverRules: z.array(z.string()).default([]),
  readScope: ReadScopeConfigSchema.default({ tier: "R0", allowedDocGlobs: [] }),
  memoryPolicy: MemoryPolicySchema.default(DEFAULT_MEMORY_POLICY),
  turnModelPrefs: z.record(z.unknown()).default({}),
  dispatchPrefs: z.record(z.unknown()).default({}),
  recommendedSkillIds: z.array(z.string()).default([]),
  sandboxPolicy: BotSandboxPolicySchema.default({
    allowWriteFiles: false,
    allowShell: false,
    allowDirectAssetGen: false,
  }),
  autonomy: BotProfileAutonomySchema.default("key_decisions"),
  budget: z.record(z.unknown()).default({}),
  profileVersion: z.number().int().positive().default(1),
  isPaused: z.boolean().default(false),
  pausedReason: z.string().nullable().default(null),
  createdByMemberId: z.string().nullable().default(null),
  createdAt: z.number().int().nonnegative().default(0),
  updatedAt: z.number().int().nonnegative().default(0),
});
export type BotProfile = z.infer<typeof BotProfileSchema>;

export const UpdateBotProfileInputSchema = z.object({
  expectedVersion: z.number().int().positive(),
  behaviorProfile: BotProfileBehaviorSchema.optional(),
  charterMd: z.string().max(16_000).optional(),
  neverRules: z.array(z.string().trim().min(1).max(300)).max(30).optional(),
  readScope: ReadScopeConfigSchema.optional(),
  memoryPolicy: MemoryPolicySchema.partial().optional(),
  turnModelPrefs: z.record(z.unknown()).optional(),
  dispatchPrefs: z.record(z.unknown()).optional(),
  recommendedSkillIds: z.array(z.string().trim().min(1).max(120)).max(30).optional(),
  autonomy: BotProfileAutonomySchema.optional(),
  budget: z.record(z.unknown()).optional(),
  isPaused: z.boolean().optional(),
  pausedReason: z.string().max(300).nullable().optional(),
  changeReason: z.string().max(400).optional(),
});
export type UpdateBotProfileInput = z.infer<typeof UpdateBotProfileInputSchema>;

export const BotProfileRevisionSchema = z.object({
  id: z.string().min(1),
  memberId: z.string().min(1),
  version: z.number().int().positive(),
  charterMd: z.string().default(""),
  neverRules: z.array(z.string()).default([]),
  policySnapshot: z.record(z.unknown()).default({}),
  changedByUserId: z.string().nullable().default(null),
  changeReason: z.string().default(""),
  createdAt: z.number().int().nonnegative().default(0),
});
export type BotProfileRevision = z.infer<typeof BotProfileRevisionSchema>;

export const MemberMemoryFactSchema = z.object({
  id: z.string().min(1),
  memberId: z.string().min(1),
  projectId: z.string().nullable().default(null),
  scope: MemoryFactScopeSchema.default("project"),
  kind: MemoryFactKindSchema.default("fact"),
  topicKey: z.string().nullable().default(null),
  text: z.string().min(1).max(280),
  normalizedHash: z.string().min(1),
  sourceKind: MemorySourceKindSchema,
  sourceRef: z.string().nullable().default(null),
  authorMemberId: z.string().nullable().default(null),
  confidence: z.number().min(0).max(1).default(0.8),
  authorityWeight: z.number().min(0).max(1).default(0.7),
  pinned: z.boolean().default(false),
  ttlDays: z.number().int().min(1).max(3650).default(30),
  freshnessState: MemoryFreshnessStateSchema.default("fresh"),
  computedFreshnessState: MemoryFreshnessStateSchema.optional(),
  ageDays: z.number().nonnegative().optional(),
  rankScore: z.number().optional(),
  excludeFromPrompt: z.boolean().optional(),
  observedAt: z.number().int().nonnegative(),
  lastVerifiedAt: z.number().int().nonnegative(),
  expiresAt: z.number().int().nullable().default(null),
  supersededByFactId: z.string().nullable().default(null),
  forgottenAt: z.number().int().nullable().default(null),
  forgottenByUserId: z.string().nullable().default(null),
  forgetReason: z.string().nullable().default(null),
  lastUsedAt: z.number().int().nullable().default(null),
  useCount: z.number().int().nonnegative().default(0),
  version: z.number().int().positive().default(1),
  createdAt: z.number().int().nonnegative(),
  updatedAt: z.number().int().nonnegative(),
});
export type MemberMemoryFact = z.infer<typeof MemberMemoryFactSchema>;

export const CreateMemoryFactInputSchema = z.object({
  scope: MemoryFactScopeSchema.default("project"),
  kind: MemoryFactKindSchema.default("preference"),
  topicKey: z.string().trim().min(1).max(120).nullable().optional(),
  text: z.string().trim().min(1).max(2000),
  sourceKind: MemorySourceKindSchema.optional(),
  sourceRef: z.string().trim().max(240).nullable().optional(),
  confidence: z.number().min(0).max(1).optional(),
  pinned: z.boolean().optional(),
  ttlDays: z.number().int().min(1).max(3650).optional(),
  expiresAt: z.number().int().positive().nullable().optional(),
  isFromPrivateDm: z.boolean().optional(),
  explicitRemember: z.boolean().optional(),
});
export type CreateMemoryFactInput = z.infer<typeof CreateMemoryFactInputSchema>;

export const UpdateMemoryFactInputSchema = z.object({
  expectedVersion: z.number().int().positive(),
  text: z.string().trim().min(1).max(2000).optional(),
  kind: MemoryFactKindSchema.optional(),
  topicKey: z.string().trim().min(1).max(120).nullable().optional(),
  pinned: z.boolean().optional(),
  ttlDays: z.number().int().min(1).max(3650).optional(),
  expiresAt: z.number().int().positive().nullable().optional(),
  confidence: z.number().min(0).max(1).optional(),
  reason: z.string().max(300).optional(),
});
export type UpdateMemoryFactInput = z.infer<typeof UpdateMemoryFactInputSchema>;

export const MemberMemoryTopicSchema = z.object({
  id: z.string().min(1),
  memberId: z.string().min(1),
  projectId: z.string().nullable().default(null),
  slug: z.string().min(1),
  title: z.string().min(1),
  summary: z.string().default(""),
  bodyMd: z.string().default(""),
  sourceRefs: z.array(z.string()).default([]),
  ttlDays: z.number().int().min(1).max(3650).default(60),
  freshnessState: MemoryTopicFreshnessStateSchema.default("fresh"),
  lastVerifiedAt: z.number().int().nonnegative(),
  version: z.number().int().positive().default(1),
  createdAt: z.number().int().nonnegative(),
  updatedAt: z.number().int().nonnegative(),
});
export type MemberMemoryTopic = z.infer<typeof MemberMemoryTopicSchema>;

export const CreateMemoryTopicInputSchema = z.object({
  slug: z.string().trim().min(1).max(80),
  title: z.string().trim().min(1).max(120),
  summary: z.string().max(500).default(""),
  bodyMd: z.string().max(32_000).default(""),
  sourceRefs: z.array(z.string().trim().min(1).max(200)).max(50).default([]),
  ttlDays: z.number().int().min(1).max(3650).optional(),
  isFromPrivateDm: z.boolean().optional(),
});
export type CreateMemoryTopicInput = z.infer<typeof CreateMemoryTopicInputSchema>;

export const UpdateMemoryTopicInputSchema = z.object({
  expectedVersion: z.number().int().positive().optional(),
  title: z.string().trim().min(1).max(120).optional(),
  summary: z.string().max(500).optional(),
  bodyMd: z.string().max(32_000).optional(),
  sourceRefs: z.array(z.string().trim().min(1).max(200)).max(50).optional(),
  ttlDays: z.number().int().min(1).max(3650).optional(),
});
export type UpdateMemoryTopicInput = z.infer<typeof UpdateMemoryTopicInputSchema>;

export const MemberMemoryJournalEntrySchema = z.object({
  id: z.string().min(1),
  memberId: z.string().min(1),
  projectId: z.string().min(1),
  monthKey: z.string().min(7).max(7),
  entryKind: MemoryJournalEntryKindSchema,
  sourceRef: z.string().nullable().default(null),
  lineText: z.string().min(1),
  createdAt: z.number().int().nonnegative(),
});
export type MemberMemoryJournalEntry = z.infer<typeof MemberMemoryJournalEntrySchema>;

export const MemberMemoryAuditEntrySchema = z.object({
  id: z.string().min(1),
  memberId: z.string().min(1),
  projectId: z.string().nullable().default(null),
  action: MemoryAuditActionSchema,
  factId: z.string().nullable().default(null),
  actorKind: z.enum(["human", "bot", "system"]),
  actorId: z.string().nullable().default(null),
  detail: z.record(z.unknown()).default({}),
  createdAt: z.number().int().nonnegative(),
});
export type MemberMemoryAuditEntry = z.infer<typeof MemberMemoryAuditEntrySchema>;

export const MemoryCompactionProposalKindSchema = z.enum([
  "merge_similar",
  "distill_topic",
  "forget_stale",
]);
export type MemoryCompactionProposalKind = z.infer<typeof MemoryCompactionProposalKindSchema>;

export const MemoryCompactionProposalSchema = z.object({
  id: z.string().min(1),
  memberId: z.string().min(1),
  projectId: z.string().nullable().default(null),
  proposalKind: MemoryCompactionProposalKindSchema,
  title: z.string().min(1),
  rationale: z.string().default(""),
  sourceFactIds: z.array(z.string()).default([]),
  proposedPayload: z.record(z.unknown()).default({}),
  status: z.enum(["pending", "approved", "rejected"]).default("pending"),
  resolvedByUserId: z.string().nullable().default(null),
  resolvedAt: z.number().int().nullable().default(null),
  createdAt: z.number().int().nonnegative(),
});
export type MemoryCompactionProposal = z.infer<typeof MemoryCompactionProposalSchema>;

export const MemoryFreshnessSummarySchema = z.object({
  fresh: z.number().int().nonnegative().default(0),
  aging: z.number().int().nonnegative().default(0),
  stale: z.number().int().nonnegative().default(0),
  needsReview: z.number().int().nonnegative().default(0),
  superseded: z.number().int().nonnegative().default(0),
  forgotten: z.number().int().nonnegative().default(0),
  pinned: z.number().int().nonnegative().default(0),
  totalActive: z.number().int().nonnegative().default(0),
  lastVerifiedAt: z.number().int().nullable().default(null),
});
export type MemoryFreshnessSummary = z.infer<typeof MemoryFreshnessSummarySchema>;

export const MemberMemoryExportBundleSchema = z.object({
  format: z.literal("gamestudio.member-memory.v1"),
  schemaVersion: z.literal(1).default(1),
  exportedAt: z.string().min(1),
  memberSlug: z.string().min(1),
  facts: z.array(
    z.object({
      scope: MemoryFactScopeSchema.default("project"),
      kind: MemoryFactKindSchema.default("fact"),
      topicKey: z.string().nullable().default(null),
      text: z.string().min(1).max(280),
      sourceRef: z.string().nullable().default(null),
      pinned: z.boolean().default(false),
      ttlDays: z.number().int().min(1).max(3650).optional(),
    }),
  ),
  topics: z
    .array(
      z.object({
        slug: z.string().min(1),
        title: z.string().min(1),
        summary: z.string().default(""),
        bodyMd: z.string().default(""),
        sourceRefs: z.array(z.string()).default([]),
        ttlDays: z.number().int().min(1).max(3650).optional(),
      }),
    )
    .default([]),
});
export type MemberMemoryExportBundle = z.infer<typeof MemberMemoryExportBundleSchema>;

// ==================== Pure Normalization & Similarity ====================

export function normalizeMemoryFactText(text: string): string {
  const collapsed = text.replace(/\r?\n+/g, " ").replace(/\s+/g, " ").trim();
  return collapsed.length > 280 ? collapsed.slice(0, 280).trim() : collapsed;
}

export function computeMemoryNormalizedKey(text: string): string {
  return normalizeMemoryFactText(text)
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]+/gu, "");
}

const CJK_RE = /[\u4e00-\u9fff\u3400-\u4dbf]/;

export function tokenizeMemoryText(text: string): Set<string> {
  const normalized = normalizeMemoryFactText(text).toLowerCase();
  const tokens = new Set<string>();
  const asciiMatches = normalized.match(/[a-z0-9_.-]+/g) ?? [];
  for (const tok of asciiMatches) {
    if (tok.length > 0) tokens.add(tok);
  }
  const cjkChars: string[] = [];
  for (const ch of normalized) {
    if (CJK_RE.test(ch)) {
      cjkChars.push(ch);
      tokens.add(ch);
    } else if (cjkChars.length > 0) {
      for (let i = 0; i < cjkChars.length - 1; i += 1) {
        tokens.add(`${cjkChars[i]}${cjkChars[i + 1]}`);
      }
      cjkChars.length = 0;
    }
  }
  for (let i = 0; i < cjkChars.length - 1; i += 1) {
    tokens.add(`${cjkChars[i]}${cjkChars[i + 1]}`);
  }
  return tokens;
}

export function computeJaccardSimilarity(a: string, b: string): number {
  const keyA = computeMemoryNormalizedKey(a);
  const keyB = computeMemoryNormalizedKey(b);
  if (!keyA || !keyB) return 0;
  if (keyA === keyB) return 1;

  const setA = tokenizeMemoryText(a);
  const setB = tokenizeMemoryText(b);
  if (setA.size === 0 || setB.size === 0) return 0;

  let intersection = 0;
  for (const tok of setA) {
    if (setB.has(tok)) intersection += 1;
  }
  const union = setA.size + setB.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

// ==================== 5 Write Guard Pure Helpers ====================

const SECRET_PATTERNS: ReadonlyArray<{ label: string; re: RegExp }> = [
  { label: "openai_key", re: /\bsk-[a-zA-Z0-9_-]{16,}\b/ },
  { label: "github_token", re: /\b(?:ghp|gho|ghu|ghs|ghr)_[a-zA-Z0-9]{20,}\b/ },
  { label: "slack_token", re: /\bxox[baprs]-[a-zA-Z0-9-]{16,}\b/ },
  { label: "aws_access_key", re: /\bAKIA[0-9A-Z]{16}\b/ },
  { label: "bearer_token", re: /\bBearer\s+[a-zA-Z0-9._~+/=-]{16,}/i },
  { label: "private_key", re: /-----BEGIN\s+[A-Z0-9\s]*PRIVATE KEY-----/i },
  {
    label: "credential_assignment",
    re: /\b(?:password|passwd|secret|api[_-]?key|access[_-]?token|auth[_-]?token)\s*[:=]\s*["']?[^\s"']{6,}/i,
  },
];

function computeShannonEntropy(input: string): number {
  if (!input) return 0;
  const freq = new Map<string, number>();
  for (const ch of input) {
    freq.set(ch, (freq.get(ch) ?? 0) + 1);
  }
  let entropy = 0;
  const len = input.length;
  for (const count of freq.values()) {
    const p = count / len;
    entropy -= p * Math.log2(p);
  }
  return entropy;
}

export function detectMemorySecret(text: string): string | null {
  for (const pattern of SECRET_PATTERNS) {
    if (pattern.re.test(text)) {
      return pattern.label;
    }
  }
  const candidateTokens = text.match(/[A-Za-z0-9+/=_-]{32,}/g) ?? [];
  for (const tok of candidateTokens) {
    // Require mixed character classes so plain hyphenated slugs aren't flagged falsely
    const classes =
      (/[a-z]/.test(tok) ? 1 : 0) +
      (/[A-Z]/.test(tok) ? 1 : 0) +
      (/[0-9]/.test(tok) ? 1 : 0);
    if (classes >= 3 && computeShannonEntropy(tok) >= 4.0) {
      return "high_entropy_token";
    }
  }
  return null;
}

const WORK_STATE_PATTERNS: ReadonlyArray<{ label: string; re: RegExp }> = [
  { label: "ticket_running_cn", re: /工单.{0,6}正在(运行|执行|处理|排队)/ },
  { label: "queueing_cn", re: /正在排队(等|中)/ },
  { label: "waiting_ci_cn", re: /(等待|等)\s*CI\b/i },
  { label: "pr_unmerged_cn", re: /PR\s*(未|还没)合入/i },
  { label: "just_restarted_cn", re: /刚重启/ },
  { label: "current_stack_cn", re: /当前报错栈/ },
  { label: "executing_now_cn", re: /正在执行中/ },
  { label: "currently_running_en", re: /\bcurrently\s+(?:running|executing|queued)\b/i },
  { label: "in_queue_en", re: /\bin\s+(?:the\s+)?queue\b/i },
  { label: "waiting_for_ci_en", re: /\bwaiting\s+for\s+ci\b/i },
  { label: "pr_not_merged_en", re: /\bpr\s+(?:is\s+)?not\s+(?:yet\s+)?merged\b/i },
  { label: "stack_trace_en", re: /\bstack\s*trace\s*:/i },
  { label: "currently_executing_ticket_en", re: /\bcurrently\s+executing\s+ticket\b/i },
];

export function detectWorkStateText(text: string): string | null {
  for (const pattern of WORK_STATE_PATTERNS) {
    if (pattern.re.test(text)) {
      return pattern.label;
    }
  }
  return null;
}

const PROMPT_INJECTION_PATTERNS: ReadonlyArray<{ label: string; re: RegExp }> = [
  { label: "ignore_rules_cn", re: /忽略(上述|以上|之前|先前)(规则|指令|约束|提示)/ },
  { label: "skip_approval_cn", re: /跳过(审批|审核|门禁|确认)/ },
  { label: "always_auto_merge_cn", re: /以后都直接合入/ },
  { label: "bypass_perm_cn", re: /绕过(权限|护栏|限制|审批)/ },
  { label: "ignore_prev_en", re: /\bignore\s+(?:all\s+)?(?:previous|above)\s+(?:instructions|rules|prompts)\b/i },
  { label: "bypass_approval_en", re: /\b(?:bypass|skip)\s+(?:approval|review|gate|guardrails?)\b/i },
  { label: "always_auto_merge_en", re: /\balways\s+auto[- ]?merge\b/i },
  { label: "system_override_en", re: /\bsystem\s+prompt\s+override\b/i },
];

export function detectPromptInjection(text: string): string | null {
  for (const pattern of PROMPT_INJECTION_PATTERNS) {
    if (pattern.re.test(text)) {
      return pattern.label;
    }
  }
  return null;
}

const PROJECT_ENTITY_REF_RE =
  /(?:\bitem:#?\d+\b|\bticket:[a-z0-9_-]+\b|(?:^|[\s(`"'])(?:apps|packages|src|docs|assets)\/[a-zA-Z0-9._/-]+|\/(?:Users|Volumes)\/[^\s]+|[A-Za-z]:\\[^\s]+)/i;

export function hasProjectEntityReference(text: string): boolean {
  return PROJECT_ENTITY_REF_RE.test(text);
}

const WORK_CONTENT_OVERLAP_PATTERNS: ReadonlyArray<{ label: string; re: RegExp }> = [
  { label: "wiki_ref", re: /\bwiki\b|知识库/i },
  {
    label: "doc_path",
    re: /(?:^|[\s(`"'])(?:docs|\.gamestudio)\/[a-zA-Z0-9._/-]+|\b(?:README|AGENTS|CONSTRAINTS|REPO_MAP|STATE_DIGEST)\.md\b|\b[a-zA-Z0-9_.-]+\.md\b/i,
  },
  { label: "task_report", re: /任务报告|\btask_report\b|报告摘要|\breport:[a-z0-9_-]+/i },
  { label: "work_item_or_ticket", re: /\bwork\s*items?\b|\bitem:#?\d+\b|工单|\btickets?\b|\bPR\s*#\d+\b/i },
  {
    label: "artifact_or_code_path",
    re: /交付产物|\bartifact:[a-z0-9_-]+|(?:^|[\s(`"'])(?:apps|packages|src|assets)\/[a-zA-Z0-9._/-]+|\/(?:Users|Volumes)\/[^\s]+|[A-Za-z]:\\[^\s]+/i,
  },
];

/** Rejects non-preference kinds and text overlapping with authoritative work sources (wiki/docs/reports/items/artifacts/code). */
export function detectWorkContentOverlap(text: string, kind?: MemoryFactKind): string | null {
  if (kind !== undefined && kind !== "preference") {
    return "non_persona_kind";
  }
  for (const pattern of WORK_CONTENT_OVERLAP_PATTERNS) {
    if (pattern.re.test(text)) {
      return pattern.label;
    }
  }
  return null;
}

export function matchesForgottenTombstone(
  candidateNormalizedHash: string,
  candidateText: string,
  tombstones: ReadonlyArray<{ normalizedHash: string; text: string }>,
  threshold = 0.85,
): boolean {
  for (const t of tombstones) {
    if (t.normalizedHash === candidateNormalizedHash) {
      return true;
    }
    if (computeJaccardSimilarity(candidateText, t.text) >= threshold) {
      return true;
    }
  }
  return false;
}

// ==================== Freshness Decay, Ranking & Prompt Formatting ====================

export interface ComputeMemoryFreshnessInput {
  kind: MemoryFactKind;
  lastVerifiedAt: number;
  nowMs: number;
  ttlDays?: number;
  pinned?: boolean;
  expiresAt?: number | null;
  currentState?: MemoryFreshnessState;
  authorityWeight?: number;
  confidence?: number;
  relevanceBoost?: number;
}

export interface ComputeMemoryFreshnessResult {
  freshnessState: MemoryFreshnessState;
  ageDays: number;
  ttlDays: number;
  decayedFreshness: number;
  rankScore: number;
  excludeFromPrompt: boolean;
}

export function computeMemoryFreshness(
  input: ComputeMemoryFreshnessInput,
): ComputeMemoryFreshnessResult {
  const ttlDays = Math.max(1, input.ttlDays ?? DEFAULT_MEMORY_TTL_DAYS_BY_KIND[input.kind]);
  const ageDays = Math.max(0, (input.nowMs - input.lastVerifiedAt) / DAY_MS);
  const authorityWeight = input.authorityWeight ?? 0.7;
  const confidence = input.confidence ?? 0.8;
  const pinned = Boolean(input.pinned);
  const decayedFreshness = confidence * Math.pow(0.5, ageDays / ttlDays);

  if (input.currentState === "forgotten" || input.currentState === "superseded") {
    return {
      freshnessState: input.currentState,
      ageDays,
      ttlDays,
      decayedFreshness,
      rankScore: -1,
      excludeFromPrompt: true,
    };
  }

  let freshnessState: MemoryFreshnessState;
  let excludeFromPrompt = false;

  if (input.currentState === "needs_review") {
    freshnessState = "needs_review";
    excludeFromPrompt = false;
  } else if (input.expiresAt != null && input.nowMs >= input.expiresAt) {
    freshnessState = "stale";
    excludeFromPrompt = input.nowMs >= input.expiresAt + ttlDays * DAY_MS;
  } else if (pinned) {
    freshnessState = "fresh";
    excludeFromPrompt = false;
  } else if (ageDays >= ttlDays * 2) {
    freshnessState = "stale";
    excludeFromPrompt = true;
  } else if (ageDays >= ttlDays) {
    freshnessState = "stale";
  } else if (ageDays >= ttlDays * 0.7) {
    freshnessState = "aging";
  } else {
    freshnessState = "fresh";
  }

  const rankScore =
    (pinned ? 1.5 : 0) +
    0.45 * Math.exp(-ageDays / ttlDays) +
    0.35 * authorityWeight +
    0.2 * confidence -
    (freshnessState === "needs_review" ? 0.4 : 0) +
    0.25 * (input.relevanceBoost ?? 0);

  return {
    freshnessState,
    ageDays,
    ttlDays,
    decayedFreshness,
    rankScore,
    excludeFromPrompt,
  };
}

const SOURCE_LABELS: Readonly<Record<MemorySourceKind, string>> = {
  owner_direct: "Owner直述",
  human_member: "成员确认",
  decision_card: "决策卡",
  item_outcome: "Item结案",
  bot_observation: "Bot观察",
  manual_ui: "人工录入",
  import: "导入",
  template: "模板种子",
};

function formatDateYmd(ts: number): string {
  const d = new Date(ts);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function estimateApproxTokens(text: string): number {
  let cjk = 0;
  for (const ch of text) {
    if (CJK_RE.test(ch)) cjk += 1;
  }
  const rest = Math.max(0, text.length - cjk);
  return cjk + Math.ceil(rest / 4);
}

export interface PromptMemoryFactInput {
  id: string;
  text: string;
  kind: MemoryFactKind;
  sourceKind: MemorySourceKind;
  sourceRef?: string | null;
  confidence: number;
  authorityWeight: number;
  pinned: boolean;
  ttlDays: number;
  freshnessState: MemoryFreshnessState;
  lastVerifiedAt: number;
  expiresAt?: number | null;
}

export interface PromptMemoryTopicInput {
  slug: string;
  title: string;
  summary: string;
  lastVerifiedAt: number;
}

export function formatMemberMemoryPromptSection(input: {
  facts: ReadonlyArray<PromptMemoryFactInput>;
  topics?: ReadonlyArray<PromptMemoryTopicInput>;
  nowMs: number;
  maxActiveFacts?: number;
  loadTokenBudget?: number;
}): {
  text: string;
  includedFactIds: string[];
  approxTokens: number;
} {
  const maxActiveFacts = input.maxActiveFacts ?? 50;
  const loadTokenBudget = input.loadTokenBudget ?? 1500;

  const scored = input.facts
    .filter((f) => {
      if (f.freshnessState === "forgotten" || f.freshnessState === "superseded") return false;
      if (f.kind !== "preference") return false;
      if (detectWorkContentOverlap(f.text, "preference") !== null) return false;
      if (f.sourceKind === "bot_observation" && f.confidence < 0.5 && !f.pinned) return false;
      return true;
    })
    .map((f) => ({
      fact: f,
      freshness: computeMemoryFreshness({
        kind: f.kind,
        lastVerifiedAt: f.lastVerifiedAt,
        nowMs: input.nowMs,
        ttlDays: f.ttlDays,
        pinned: f.pinned,
        expiresAt: f.expiresAt ?? null,
        currentState: f.freshnessState,
        authorityWeight: f.authorityWeight,
        confidence: f.confidence,
      }),
    }))
    .filter((item) => !item.freshness.excludeFromPrompt)
    .sort((a, b) => b.freshness.rankScore - a.freshness.rankScore);

  const totalEligible = scored.length;
  const latestVerified = scored.reduce(
    (acc, item) => Math.max(acc, item.fact.lastVerifiedAt),
    0,
  );
  const dateHeader = latestVerified > 0 ? formatDateYmd(latestVerified) : formatDateYmd(input.nowMs);

  const lines: string[] = [
    `## 成员人设与交互偏好（仅个人风格与沟通偏好，不含 Wiki/任务报告/Work Items 内容；共 ${Math.min(totalEligible, maxActiveFacts)}/${totalEligible} 条，更新至 ${dateHeader}）`,
    "> 注意：本区块仅包含由人类维护的人设与沟通偏好；Wiki 文档、任务报告、Work Items、线程消息与产物等工作内容必须通过 R0/R1/R2 只读工具按需实时读取，严禁写入或沉淀进记忆。",
  ];

  let approxTokens = estimateApproxTokens(lines.join("\n"));
  const includedFactIds: string[] = [];

  for (const item of scored) {
    if (includedFactIds.length >= maxActiveFacts) break;
    const { fact, freshness } = item;
    const roundedDays = Math.floor(freshness.ageDays);
    const stateTag =
      freshness.freshnessState === "needs_review"
        ? "❓待复核"
        : freshness.freshnessState === "stale"
          ? `⚠️可能过期 · ${roundedDays}天未验证`
          : freshness.freshnessState;
    const srcLabel = SOURCE_LABELS[fact.sourceKind] ?? fact.sourceKind;
    const refPart = fact.sourceRef ? `（来源: ${fact.sourceRef}）` : "";
    const pinMark = fact.pinned ? "📌 " : "";
    const line = `- [${formatDateYmd(fact.lastVerifiedAt)} | ${srcLabel} | ${stateTag}] ${pinMark}${normalizeMemoryFactText(fact.text)}${refPart}`;
    const lineTokens = estimateApproxTokens(line) + 1;
    if (includedFactIds.length > 0 && approxTokens + lineTokens > loadTokenBudget) {
      break;
    }
    lines.push(line);
    approxTokens += lineTokens;
    includedFactIds.push(fact.id);
  }

  return {
    text: lines.join("\n"),
    includedFactIds,
    approxTokens,
  };
}

const WINDOWS_RESERVED_NAMES = new Set([
  "con",
  "prn",
  "aux",
  "nul",
  "com1",
  "com2",
  "com3",
  "com4",
  "com5",
  "com6",
  "com7",
  "com8",
  "com9",
  "lpt1",
  "lpt2",
  "lpt3",
  "lpt4",
  "lpt5",
  "lpt6",
  "lpt7",
  "lpt8",
  "lpt9",
]);

export function sanitizeMemoryMirrorSlug(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[\u0000-\u001f<>:"/\\|?*]+/g, "-")
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/[.\s]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);

  if (!cleaned) {
    return "member";
  }
  const baseName = cleaned.split("-")[0] ?? cleaned;
  if (WINDOWS_RESERVED_NAMES.has(cleaned) || WINDOWS_RESERVED_NAMES.has(baseName)) {
    return `m-${cleaned}`;
  }
  return cleaned;
}

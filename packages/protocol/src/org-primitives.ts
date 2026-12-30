import { z } from "zod";

/** Read-scope tier shared across org profiles, turns, and guardrails. */
export const BotTurnReadScopeTierSchema = z.enum(["R0", "R1", "R2"]);
export type BotTurnReadScopeTier = z.infer<typeof BotTurnReadScopeTierSchema>;

/** Execution status of a bot turn (shared by org-phase2 & org-bus without cycles). */
export const BotTurnStatusSchema = z.enum([
  "queued",
  "running",
  "completed",
  "held",
  "failed",
  "canceled",
  "noop",
]);
export type BotTurnStatus = z.infer<typeof BotTurnStatusSchema>;

// ==================== Guardrail Configuration ====================

export const OrgGuardrailConfigSchema = z.object({
  maxHopCount: z.number().int().min(1).max(20).default(4),
  maxConsecutiveBotMessagesInThread: z.number().int().min(1).max(50).default(6),
  maxTurnsPerBotPerHour: z.number().int().min(1).max(500).default(30),
  maxTurnsPerBotPerDay: z.number().int().min(1).max(5000).default(300),
  defaultBotDailyTokens: z.number().int().min(0).max(50_000_000).default(0),
  defaultBotDailyUsd: z.number().min(0).max(10_000).default(0),
  projectDailyBudgetUsd: z.number().min(0).max(100_000).default(0),
  maxConsecutiveEmptyTurns: z.number().int().min(1).max(10).default(3),
  ticketFailureCircuitBreakerThreshold: z.number().int().min(1).max(10).default(3),
  suppressBotAckOnlyMessages: z.boolean().default(true),
  botPoolProjectConcurrency: z.number().int().min(1).max(8).default(2),
  botPoolStudioConcurrency: z.number().int().min(1).max(16).default(4),
  defaultAllowR2CodeSummary: z.boolean().default(false),
});
export type OrgGuardrailConfig = z.infer<typeof OrgGuardrailConfigSchema>;

export const DEFAULT_ORG_GUARDRAIL_CONFIG: OrgGuardrailConfig =
  OrgGuardrailConfigSchema.parse({});

export function normalizeOrgGuardrailConfig(raw: unknown): OrgGuardrailConfig {
  if (!raw || typeof raw !== "object") {
    return { ...DEFAULT_ORG_GUARDRAIL_CONFIG };
  }
  const parsed = OrgGuardrailConfigSchema.safeParse({
    ...DEFAULT_ORG_GUARDRAIL_CONFIG,
    ...(raw as Record<string, unknown>),
  });
  return parsed.success ? parsed.data : { ...DEFAULT_ORG_GUARDRAIL_CONFIG };
}

export const BotBudgetPolicySchema = z.object({
  hourlyTurns: z.number().int().min(0).max(10_000).optional(),
  dailyTurns: z.number().int().min(0).max(100_000).optional(),
  dailyTokens: z.number().int().min(0).max(50_000_000).optional(),
  dailyUsd: z.number().min(0).max(10_000).optional(),
});
export type BotBudgetPolicy = z.infer<typeof BotBudgetPolicySchema>;

function readNonNegBudgetNumber(
  obj: Record<string, unknown>,
  keys: ReadonlyArray<string>,
  opts: { integer?: boolean; max: number },
): number | undefined {
  for (const key of keys) {
    const raw = obj[key];
    if (typeof raw !== "number" || !Number.isFinite(raw) || raw < 0 || raw > opts.max) {
      continue;
    }
    return opts.integer ? Math.floor(raw) : raw;
  }
  return undefined;
}

/**
 * Normalizes per-bot / per-member budget JSON into canonical keys (`hourlyTurns`,
 * `dailyTurns`, `dailyTokens`, `dailyUsd`, where `0` explicitly means unlimited).
 * Accepts legacy mistyped `*Limit` keys as fallback when canonical keys are absent.
 */
export function normalizeBotBudgetPolicy(raw: unknown): BotBudgetPolicy {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return {};
  }
  const obj = raw as Record<string, unknown>;
  const out: BotBudgetPolicy = {};
  const hourlyTurns = readNonNegBudgetNumber(obj, ["hourlyTurns", "hourlyTurnsLimit"], {
    integer: true,
    max: 10_000,
  });
  if (hourlyTurns !== undefined) out.hourlyTurns = hourlyTurns;
  const dailyTurns = readNonNegBudgetNumber(obj, ["dailyTurns", "dailyTurnsLimit"], {
    integer: true,
    max: 100_000,
  });
  if (dailyTurns !== undefined) out.dailyTurns = dailyTurns;
  const dailyTokens = readNonNegBudgetNumber(obj, ["dailyTokens", "dailyTokensLimit"], {
    integer: true,
    max: 50_000_000,
  });
  if (dailyTokens !== undefined) out.dailyTokens = dailyTokens;
  const dailyUsd = readNonNegBudgetNumber(obj, ["dailyUsd", "dailyUsdLimit"], {
    integer: false,
    max: 10_000,
  });
  if (dailyUsd !== undefined) out.dailyUsd = dailyUsd;
  return out;
}

// ==================== Org Project Permission Primitives ====================

/** Fine-grained project-level org permissions (17 keys covering templates, claim, schedule, groups, memory & org). */
export const OrgProjectPermissionSchema = z.enum([
  "message",
  "create_group",
  "edit_items",
  "claim",
  "plan_schedule",
  "manage_timeline",
  "assign",
  "dispatch",
  "approve_merge",
  "approve_gate",
  "manage_org",
  "edit_charter",
  "memory_review",
  "memory_admin",
  "budget",
  "template_manage",
  "template_use",
]);
export type OrgProjectPermission = z.infer<typeof OrgProjectPermissionSchema>;

export const ALL_ORG_PROJECT_PERMISSIONS: ReadonlyArray<OrgProjectPermission> =
  OrgProjectPermissionSchema.options;

export const OrgProjectPermissionsMapSchema = z.object({
  message: z.boolean().default(true),
  create_group: z.boolean().default(false),
  edit_items: z.boolean().default(false),
  claim: z.boolean().default(false),
  plan_schedule: z.boolean().default(false),
  manage_timeline: z.boolean().default(false),
  assign: z.boolean().default(false),
  dispatch: z.boolean().default(false),
  approve_merge: z.boolean().default(false),
  approve_gate: z.boolean().default(false),
  manage_org: z.boolean().default(false),
  edit_charter: z.boolean().default(false),
  memory_review: z.boolean().default(false),
  memory_admin: z.boolean().default(false),
  budget: z.boolean().default(false),
  template_manage: z.boolean().default(false),
  template_use: z.boolean().default(false),
});
export type OrgProjectPermissionsMap = z.infer<typeof OrgProjectPermissionsMapSchema>;

export function makeOrgPermissionsMap(
  overrides: Partial<OrgProjectPermissionsMap> = {},
): OrgProjectPermissionsMap {
  return OrgProjectPermissionsMapSchema.parse({
    message: false,
    create_group: false,
    edit_items: false,
    claim: false,
    plan_schedule: false,
    manage_timeline: false,
    assign: false,
    dispatch: false,
    approve_merge: false,
    approve_gate: false,
    manage_org: false,
    edit_charter: false,
    memory_review: false,
    memory_admin: false,
    budget: false,
    template_manage: false,
    template_use: false,
    ...overrides,
  });
}

export const ALL_TRUE_ORG_PERMISSIONS: OrgProjectPermissionsMap = makeOrgPermissionsMap({
  message: true,
  create_group: true,
  edit_items: true,
  claim: true,
  plan_schedule: true,
  manage_timeline: true,
  assign: true,
  dispatch: true,
  approve_merge: true,
  approve_gate: true,
  manage_org: true,
  edit_charter: true,
  memory_review: true,
  memory_admin: true,
  budget: true,
  template_manage: true,
  template_use: true,
});

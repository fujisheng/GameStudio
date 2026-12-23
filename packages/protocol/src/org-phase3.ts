import { z } from "zod";
import { MemberKindSchema } from "./enums.js";
import { OrgProjectPermissionsMapSchema } from "./org.js";

// ==================== Constants ====================

/** Default fallback checkback window for `once` / `watch_merge` waits without explicit due time (7 days). */
export const DEFAULT_WAIT_CHECKBACK_FALLBACK_MS = 7 * 24 * 3600_000;

/** Maximum allowed timestamp skew for inbound webhook replay protection (5 minutes). */
export const EXTERNAL_WEBHOOK_MAX_SKEW_MS = 5 * 60_000;

// ==================== Cross-Project Studio Members ====================

export const StudioMemberBindingSummarySchema = z.object({
  projectId: z.string().min(1),
  projectName: z.string().default(""),
  projectSlug: z.string().default(""),
  orgRole: z.string().default("member"),
  title: z.string().default(""),
  reportsToMemberId: z.string().nullable().default(null),
  permissions: OrgProjectPermissionsMapSchema.partial().default({}),
  budgetOverride: z.record(z.unknown()).default({}),
  readScopeOverride: z.record(z.unknown()).default({}),
  enabled: z.boolean().default(true),
  joinedAt: z.number().int().nonnegative().default(0),
});
export type StudioMemberBindingSummary = z.infer<typeof StudioMemberBindingSummarySchema>;

export const StudioDirectoryMemberSchema = z.object({
  memberId: z.string().min(1),
  kind: MemberKindSchema,
  slug: z.string().nullable().default(null),
  displayName: z.string().min(1),
  userId: z.string().nullable().default(null),
  avatar: z.record(z.unknown()).default({}),
  studioShared: z.boolean().default(false),
  studioMemberNote: z.string().default(""),
  isActive: z.boolean().default(true),
  personaSummary: z
    .object({
      behaviorProfile: z.string().optional(),
      charterExcerpt: z.string().default(""),
      neverRulesCount: z.number().int().nonnegative().default(0),
      sharedPreferencesCount: z.number().int().nonnegative().default(0),
    })
    .nullable()
    .default(null),
  bindings: z.array(StudioMemberBindingSummarySchema).default([]),
  createdAt: z.number().int().nonnegative().default(0),
  updatedAt: z.number().int().nonnegative().default(0),
});
export type StudioDirectoryMember = z.infer<typeof StudioDirectoryMemberSchema>;

export const CreateStudioMemberInputSchema = z.object({
  kind: z.enum(["human", "bot"]).default("bot"),
  displayName: z.string().trim().min(1).max(80),
  slug: z.string().trim().min(1).max(60).optional(),
  avatar: z.record(z.unknown()).optional(),
  studioShared: z.boolean().default(true),
  studioMemberNote: z.string().max(500).default(""),
  behaviorProfile: z
    .enum(["coordinator", "specialist", "reviewer", "contributor", "observer"])
    .optional(),
  charterMd: z.string().max(8000).optional(),
  neverRules: z.array(z.string().trim().min(1).max(240)).max(32).optional(),
  userId: z.string().trim().min(1).nullable().optional(),
  initialProjectId: z.string().trim().min(1).nullable().optional(),
  initialOrgRole: z.string().trim().min(1).max(40).optional(),
  initialTitle: z.string().trim().max(80).optional(),
  initialPermissions: OrgProjectPermissionsMapSchema.partial().optional(),
});
export type CreateStudioMemberInput = z.infer<typeof CreateStudioMemberInputSchema>;

export const UpdateStudioMemberInputSchema = z.object({
  displayName: z.string().trim().min(1).max(80).optional(),
  avatar: z.record(z.unknown()).optional(),
  studioShared: z.boolean().optional(),
  studioMemberNote: z.string().max(500).optional(),
  isActive: z.boolean().optional(),
});
export type UpdateStudioMemberInput = z.infer<typeof UpdateStudioMemberInputSchema>;

export const AttachStudioMemberToProjectInputSchema = z.object({
  memberId: z.string().trim().min(1),
  orgRole: z.string().trim().min(1).max(40).default("member"),
  title: z.string().trim().max(80).default(""),
  reportsToMemberId: z.string().trim().min(1).nullable().optional(),
  permissions: OrgProjectPermissionsMapSchema.partial().optional(),
  budgetOverride: z.record(z.unknown()).optional(),
  readScopeOverride: z.record(z.unknown()).optional(),
});
export type AttachStudioMemberToProjectInput = z.infer<
  typeof AttachStudioMemberToProjectInputSchema
>;

export const UpdateProjectMemberBindingInputSchema = z.object({
  orgRole: z.string().trim().min(1).max(40).optional(),
  title: z.string().trim().max(80).optional(),
  reportsToMemberId: z.string().trim().min(1).nullable().optional(),
  permissions: OrgProjectPermissionsMapSchema.partial().optional(),
  budgetOverride: z.record(z.unknown()).optional(),
  readScopeOverride: z.record(z.unknown()).optional(),
  enabled: z.boolean().optional(),
});
export type UpdateProjectMemberBindingInput = z.infer<
  typeof UpdateProjectMemberBindingInputSchema
>;

// ==================== Automations & Event Waits ====================

export const OrgAutomationTriggerKindSchema = z.enum([
  "scheduled",
  "event",
  "once",
  "watch_merge",
]);
export type OrgAutomationTriggerKind = z.infer<typeof OrgAutomationTriggerKindSchema>;

export const OrgAutomationActionKindSchema = z.enum([
  "wake_member",
  "post_message",
  "checkback_item",
  "escalate_owner",
]);
export type OrgAutomationActionKind = z.infer<typeof OrgAutomationActionKindSchema>;

export const OrgAutomationStatusSchema = z.enum([
  "active",
  "paused",
  "completed",
  "escalated",
  "failed",
]);
export type OrgAutomationStatus = z.infer<typeof OrgAutomationStatusSchema>;

export const OrgAutomationEventNameSchema = z.enum([
  "work_item.created",
  "work_item.updated",
  "work_item.closed",
  "work_item.needs_you",
  "ticket.completed",
  "ticket.failed",
  "ticket.merged",
  "ticket.merge_blocked",
  "decision.resolved",
  "preview.ready",
  "ci.failed",
  "ci.passed",
]);
export type OrgAutomationEventName = z.infer<typeof OrgAutomationEventNameSchema>;

export const OrgAutomationTriggerConfigSchema = z.object({
  intervalMinutes: z.number().int().min(1).max(43_200).optional(),
  cronHint: z.string().trim().max(64).optional(),
  eventTypes: z.array(OrgAutomationEventNameSchema).max(20).optional(),
  workItemId: z.string().trim().min(1).nullable().optional(),
  ticketId: z.string().trim().min(1).nullable().optional(),
  dueAt: z.number().int().positive().nullable().optional(),
  watchMergeMaxFixAttempts: z.number().int().min(0).max(10).optional().default(2),
});
export type OrgAutomationTriggerConfig = z.infer<typeof OrgAutomationTriggerConfigSchema>;

export const OrgAutomationPrecheckSchema = z.object({
  requireItemStatusIn: z.array(z.string().min(1)).max(10).optional(),
  requireTicketStatusIn: z.array(z.string().min(1)).max(10).optional(),
  requireUnreadDeliveries: z.boolean().optional(),
  skipIfMemberPaused: z.boolean().optional().default(true),
});
export type OrgAutomationPrecheck = z.infer<typeof OrgAutomationPrecheckSchema>;

export const OrgAutomationActionConfigSchema = z.object({
  targetMemberId: z.string().trim().min(1).nullable().optional(),
  threadId: z.string().trim().min(1).nullable().optional(),
  workItemId: z.string().trim().min(1).nullable().optional(),
  msgType: z
    .enum(["chat", "question", "status", "report", "escalation", "system"])
    .optional(),
  subject: z.string().trim().max(200).optional(),
  promptTemplate: z.string().max(4000).optional(),
  escalateToMemberId: z.string().trim().min(1).nullable().optional(),
});
export type OrgAutomationActionConfig = z.infer<typeof OrgAutomationActionConfigSchema>;

export const OrgMemberAutomationSchema = z.object({
  id: z.string().min(1),
  projectId: z.string().min(1),
  memberId: z.string().min(1),
  name: z.string().min(1),
  description: z.string().default(""),
  triggerKind: OrgAutomationTriggerKindSchema,
  triggerConfig: OrgAutomationTriggerConfigSchema.default({}),
  precheck: OrgAutomationPrecheckSchema.default({}),
  actionKind: OrgAutomationActionKindSchema,
  actionConfig: OrgAutomationActionConfigSchema.default({}),
  enabled: z.boolean().default(true),
  status: OrgAutomationStatusSchema.default("active"),
  dueAt: z.number().int().nullable().default(null),
  nextRunAt: z.number().int().nullable().default(null),
  lastRunAt: z.number().int().nullable().default(null),
  lastStatus: z.string().nullable().default(null),
  lastError: z.string().nullable().default(null),
  attempts: z.number().int().nonnegative().default(0),
  maxAttempts: z.number().int().min(1).max(1000).default(100),
  cooldownSeconds: z.number().int().min(0).max(86_400).default(60),
  maxRunsPerHour: z.number().int().min(1).max(120).default(12),
  maxRunsPerDay: z.number().int().min(1).max(1000).default(48),
  createdByMemberId: z.string().nullable().default(null),
  createdByUserId: z.string().nullable().default(null),
  version: z.number().int().positive().default(1),
  createdAt: z.number().int().nonnegative(),
  updatedAt: z.number().int().nonnegative(),
});
export type OrgMemberAutomation = z.infer<typeof OrgMemberAutomationSchema>;

export const CreateOrgAutomationInputSchema = z.object({
  memberId: z.string().trim().min(1),
  name: z.string().trim().min(1).max(120),
  description: z.string().max(1000).default(""),
  triggerKind: OrgAutomationTriggerKindSchema,
  triggerConfig: OrgAutomationTriggerConfigSchema.default({}),
  precheck: OrgAutomationPrecheckSchema.default({}),
  actionKind: OrgAutomationActionKindSchema,
  actionConfig: OrgAutomationActionConfigSchema.default({}),
  enabled: z.boolean().default(true),
  dueAt: z.number().int().positive().nullable().optional(),
  maxAttempts: z.number().int().min(1).max(1000).default(100),
  cooldownSeconds: z.number().int().min(0).max(86_400).default(60),
  maxRunsPerHour: z.number().int().min(1).max(120).default(12),
  maxRunsPerDay: z.number().int().min(1).max(1000).default(48),
});
export type CreateOrgAutomationInput = z.infer<typeof CreateOrgAutomationInputSchema>;

export const UpdateOrgAutomationInputSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  description: z.string().max(1000).optional(),
  triggerConfig: OrgAutomationTriggerConfigSchema.optional(),
  precheck: OrgAutomationPrecheckSchema.optional(),
  actionKind: OrgAutomationActionKindSchema.optional(),
  actionConfig: OrgAutomationActionConfigSchema.optional(),
  enabled: z.boolean().optional(),
  status: OrgAutomationStatusSchema.optional(),
  dueAt: z.number().int().positive().nullable().optional(),
  maxAttempts: z.number().int().min(1).max(1000).optional(),
  cooldownSeconds: z.number().int().min(0).max(86_400).optional(),
  maxRunsPerHour: z.number().int().min(1).max(120).optional(),
  maxRunsPerDay: z.number().int().min(1).max(1000).optional(),
  resetAttempts: z.boolean().optional(),
});
export type UpdateOrgAutomationInput = z.infer<typeof UpdateOrgAutomationInputSchema>;

export const OrgAutomationRunSchema = z.object({
  id: z.string().min(1),
  automationId: z.string().min(1),
  projectId: z.string().min(1),
  triggerEvent: z.string().min(1),
  idempotencyKey: z.string().min(1),
  status: z.enum([
    "executed",
    "skipped_precheck",
    "skipped_rate_limit",
    "skipped_dedupe",
    "escalated",
    "failed",
  ]),
  summary: z.string().default(""),
  detail: z.record(z.unknown()).default({}),
  createdAt: z.number().int().nonnegative(),
});
export type OrgAutomationRun = z.infer<typeof OrgAutomationRunSchema>;

/** Computes the next due timestamp for an automation trigger (pure). */
export function computeNextAutomationRunAt(
  triggerKind: OrgAutomationTriggerKind,
  triggerConfig: OrgAutomationTriggerConfig,
  nowMs: number,
  explicitDueAt?: number | null,
): number | null {
  if (triggerKind === "scheduled") {
    if (typeof triggerConfig.intervalMinutes === "number" && triggerConfig.intervalMinutes >= 1) {
      return nowMs + triggerConfig.intervalMinutes * 60_000;
    }
    const hint = (triggerConfig.cronHint ?? "").trim().toLowerCase();
    if (hint === "@hourly" || hint === "hourly") {
      return nowMs + 3600_000;
    }
    if (hint === "@daily" || hint === "daily") {
      return nowMs + 24 * 3600_000;
    }
    if (hint === "@weekly" || hint === "weekly") {
      return nowMs + 7 * 24 * 3600_000;
    }
    const hhmm = /^(\d{1,2}):(\d{2})$/.exec(hint);
    if (hhmm) {
      const targetHour = Math.min(23, Math.max(0, Number(hhmm[1])));
      const targetMin = Math.min(59, Math.max(0, Number(hhmm[2])));
      const next = new Date(nowMs);
      next.setUTCHours(targetHour, targetMin, 0, 0);
      if (next.getTime() <= nowMs) {
        next.setUTCDate(next.getUTCDate() + 1);
      }
      return next.getTime();
    }
    return nowMs + 60 * 60_000;
  }

  if (triggerKind === "once") {
    if (typeof explicitDueAt === "number" && explicitDueAt > 0) {
      return explicitDueAt;
    }
    if (typeof triggerConfig.dueAt === "number" && triggerConfig.dueAt > 0) {
      return triggerConfig.dueAt;
    }
    return nowMs + DEFAULT_WAIT_CHECKBACK_FALLBACK_MS;
  }

  if (triggerKind === "watch_merge") {
    if (typeof explicitDueAt === "number" && explicitDueAt > 0) {
      return explicitDueAt;
    }
    if (typeof triggerConfig.dueAt === "number" && triggerConfig.dueAt > 0) {
      return triggerConfig.dueAt;
    }
    return nowMs + DEFAULT_WAIT_CHECKBACK_FALLBACK_MS;
  }

  // `event` triggers do not have a scheduled next run unless explicitly set
  return typeof explicitDueAt === "number" && explicitDueAt > 0 ? explicitDueAt : null;
}

export interface AutomationGuardrailCheckInput {
  attempts: number;
  maxAttempts: number;
  lastRunAt: number | null;
  cooldownSeconds: number;
  runsInLastHour: number;
  maxRunsPerHour: number;
  runsToday: number;
  maxRunsPerDay: number;
  nowMs: number;
}

export interface AutomationGuardrailCheckResult {
  allowed: boolean;
  reason: "ok" | "cooldown" | "rate_limit_hour" | "rate_limit_day" | "max_attempts_exceeded";
  retryAfterMs?: number;
}

/** Deterministic anti-storm guardrail evaluator for automation executions. */
export function evaluateAutomationGuardrails(
  input: AutomationGuardrailCheckInput,
): AutomationGuardrailCheckResult {
  if (input.attempts >= input.maxAttempts) {
    return { allowed: false, reason: "max_attempts_exceeded" };
  }
  if (input.cooldownSeconds > 0 && input.lastRunAt !== null) {
    const elapsedMs = input.nowMs - input.lastRunAt;
    const cooldownMs = input.cooldownSeconds * 1000;
    if (elapsedMs >= 0 && elapsedMs < cooldownMs) {
      return {
        allowed: false,
        reason: "cooldown",
        retryAfterMs: cooldownMs - elapsedMs,
      };
    }
  }
  if (input.runsInLastHour >= input.maxRunsPerHour) {
    return { allowed: false, reason: "rate_limit_hour", retryAfterMs: 60 * 60_000 };
  }
  if (input.runsToday >= input.maxRunsPerDay) {
    return { allowed: false, reason: "rate_limit_day", retryAfterMs: 24 * 3600_000 };
  }
  return { allowed: true, reason: "ok" };
}

// ==================== External Channel Bindings & Adapters ====================

export const ExternalChannelKindSchema = z.enum([
  "generic_webhook",
  "slack",
  "feishu",
  "telegram",
  "orca_bridge",
  "custom",
]);
export type ExternalChannelKind = z.infer<typeof ExternalChannelKindSchema>;

export const ExternalChannelDirectionSchema = z.enum(["inbound", "outbound", "both"]);
export type ExternalChannelDirection = z.infer<typeof ExternalChannelDirectionSchema>;

export const ExternalChannelEventTypeSchema = z.enum([
  "needs_you",
  "mention",
  "director_digest",
  "escalation",
  "work_item_done",
  "automation_alert",
  "bridge_message",
  "test",
]);
export type ExternalChannelEventType = z.infer<typeof ExternalChannelEventTypeSchema>;

export const ExternalChannelStatusSchema = z.enum([
  "unconfigured",
  "ready",
  "error",
  "disabled",
]);
export type ExternalChannelStatus = z.infer<typeof ExternalChannelStatusSchema>;

export const ExternalChannelBindingSchema = z.object({
  id: z.string().min(1),
  projectId: z.string().nullable().default(null),
  memberId: z.string().nullable().default(null),
  name: z.string().min(1),
  channelKind: ExternalChannelKindSchema,
  direction: ExternalChannelDirectionSchema.default("both"),
  endpointUrl: z.string().nullable().default(null),
  hasSecret: z.boolean().default(false),
  secretHint: z.string().nullable().default(null),
  routingConfig: z.record(z.unknown()).default({}),
  enabled: z.boolean().default(false),
  status: ExternalChannelStatusSchema.default("unconfigured"),
  lastError: z.string().nullable().default(null),
  lastDeliveryAt: z.number().int().nullable().default(null),
  createdByUserId: z.string().nullable().default(null),
  createdAt: z.number().int().nonnegative(),
  updatedAt: z.number().int().nonnegative(),
});
export type ExternalChannelBinding = z.infer<typeof ExternalChannelBindingSchema>;

export const CreateExternalChannelBindingInputSchema = z.object({
  projectId: z.string().trim().min(1).nullable().optional(),
  memberId: z.string().trim().min(1).nullable().optional(),
  name: z.string().trim().min(1).max(100),
  channelKind: ExternalChannelKindSchema,
  direction: ExternalChannelDirectionSchema.default("both"),
  endpointUrl: z.string().trim().max(2048).nullable().optional(),
  secret: z.string().max(512).optional(),
  routingConfig: z.record(z.unknown()).default({}),
  enabled: z.boolean().default(false),
});
export type CreateExternalChannelBindingInput = z.infer<
  typeof CreateExternalChannelBindingInputSchema
>;

export const UpdateExternalChannelBindingInputSchema = z.object({
  projectId: z.string().trim().min(1).nullable().optional(),
  memberId: z.string().trim().min(1).nullable().optional(),
  name: z.string().trim().min(1).max(100).optional(),
  direction: ExternalChannelDirectionSchema.optional(),
  endpointUrl: z.string().trim().max(2048).nullable().optional(),
  secret: z.string().max(512).nullable().optional(),
  routingConfig: z.record(z.unknown()).optional(),
  enabled: z.boolean().optional(),
});
export type UpdateExternalChannelBindingInput = z.infer<
  typeof UpdateExternalChannelBindingInputSchema
>;

export const ExternalChannelDeliverySchema = z.object({
  id: z.string().min(1),
  bindingId: z.string().min(1),
  projectId: z.string().nullable().default(null),
  direction: z.enum(["inbound", "outbound"]),
  eventType: z.string().min(1),
  idempotencyKey: z.string().min(1),
  status: z.enum(["queued", "delivered", "rejected", "failed", "duplicate"]),
  httpStatus: z.number().int().nullable().default(null),
  errorMessage: z.string().nullable().default(null),
  payloadSummary: z.record(z.unknown()).default({}),
  createdAt: z.number().int().nonnegative(),
});
export type ExternalChannelDelivery = z.infer<typeof ExternalChannelDeliverySchema>;

export const InboundWebhookPayloadSchema = z.object({
  idempotencyKey: z.string().trim().min(1).max(200).optional(),
  eventId: z.string().trim().min(1).max(200).optional(),
  projectId: z.string().trim().min(1).optional(),
  threadId: z.string().trim().min(1).optional(),
  workItemId: z.string().trim().min(1).optional(),
  senderName: z.string().trim().min(1).max(120).optional(),
  senderId: z.string().trim().min(1).max(120).optional(),
  msgType: z
    .enum(["chat", "question", "answer", "status", "report", "escalation"])
    .optional(),
  subject: z.string().max(200).optional(),
  text: z.string().min(1).max(8000),
  mentions: z.array(z.string().trim().min(1).max(80)).max(20).optional(),
});
export type InboundWebhookPayload = z.infer<typeof InboundWebhookPayloadSchema>;

/** Safely redacts a channel secret to a short non-sensitive hint. */
export function redactChannelSecretHint(secret: string | null | undefined): string | null {
  if (!secret || typeof secret !== "string") return null;
  const trimmed = secret.trim();
  if (!trimmed) return null;
  if (trimmed.length <= 4) return "••••";
  return `••••${trimmed.slice(-4)}`;
}

export interface ExternalChannelOutboundEvent {
  eventType: ExternalChannelEventType;
  projectId?: string | null;
  projectName?: string | null;
  title: string;
  body: string;
  workItemId?: string | null;
  messageId?: string | null;
  ts: number;
  metadata?: Record<string, unknown>;
}

/** Formats outbound notification payload matching each adapter's real incoming webhook format. */
export function formatExternalChannelOutboundPayload(
  channelKind: ExternalChannelKind,
  event: ExternalChannelOutboundEvent,
  routingConfig: Record<string, unknown> = {},
): Record<string, unknown> {
  const header = event.projectName ? `[${event.projectName}] ${event.title}` : event.title;
  const text = `${header}\n${event.body}`.trim();

  switch (channelKind) {
    case "slack":
      return {
        text,
        blocks: [
          {
            type: "section",
            text: {
              type: "mrkdwn",
              text: `*${header}*\n${event.body}`,
            },
          },
        ],
      };
    case "feishu":
      return {
        msg_type: "interactive",
        card: {
          header: {
            title: {
              tag: "plain_text",
              content: header.slice(0, 120),
            },
          },
          elements: [
            {
              tag: "div",
              text: {
                tag: "lark_md",
                content: event.body.slice(0, 3500),
              },
            },
          ],
        },
        content: { text },
      };
    case "telegram":
      return {
        chat_id:
          typeof routingConfig.chatId === "string" || typeof routingConfig.chatId === "number"
            ? routingConfig.chatId
            : "",
        text,
        disable_web_page_preview: true,
      };
    case "orca_bridge":
      return {
        source: "gamestudio",
        kind: "org.bridge.event",
        eventType: event.eventType,
        projectId: event.projectId ?? null,
        title: event.title,
        body: event.body,
        workItemId: event.workItemId ?? null,
        messageId: event.messageId ?? null,
        ts: event.ts,
        metadata: event.metadata ?? {},
      };
    case "generic_webhook":
    case "custom":
    default:
      return {
        source: "gamestudio",
        eventType: event.eventType,
        projectId: event.projectId ?? null,
        projectName: event.projectName ?? null,
        title: event.title,
        body: event.body,
        workItemId: event.workItemId ?? null,
        messageId: event.messageId ?? null,
        ts: event.ts,
        metadata: event.metadata ?? {},
      };
  }
}

// ==================== Authenticated Bridge Tokens & Orca Bridge ====================

export const OrgBridgeScopeSchema = z.enum([
  "org:read",
  "org:message",
  "org:items",
  "org:persona",
  "org:templates",
  "org:automations",
  "org:channels",
  "org:bridge",
]);
export type OrgBridgeScope = z.infer<typeof OrgBridgeScopeSchema>;

export const ALL_ORG_BRIDGE_SCOPES: ReadonlyArray<OrgBridgeScope> =
  OrgBridgeScopeSchema.options;

export const OrgBridgeTokenSummarySchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  tokenPrefix: z.string().min(1),
  projectId: z.string().nullable().default(null),
  actorMemberId: z.string().nullable().default(null),
  actorUserId: z.string().nullable().default(null),
  scopes: z.array(OrgBridgeScopeSchema).default([]),
  externalPeerId: z.string().nullable().default(null),
  enabled: z.boolean().default(true),
  expiresAt: z.number().int().nullable().default(null),
  lastUsedAt: z.number().int().nullable().default(null),
  createdAt: z.number().int().nonnegative(),
});
export type OrgBridgeTokenSummary = z.infer<typeof OrgBridgeTokenSummarySchema>;

export const CreateOrgBridgeTokenInputSchema = z.object({
  name: z.string().trim().min(1).max(100),
  projectId: z.string().trim().min(1).nullable().optional(),
  actorMemberId: z.string().trim().min(1).nullable().optional(),
  scopes: z.array(OrgBridgeScopeSchema).min(1).max(16).default(["org:read", "org:bridge"]),
  externalPeerId: z.string().trim().max(120).nullable().optional(),
  expiresInDays: z.number().int().min(1).max(365).nullable().optional(),
});
export type CreateOrgBridgeTokenInput = z.infer<typeof CreateOrgBridgeTokenInputSchema>;

export const OrgBridgeSendInputSchema = z.object({
  projectId: z.string().trim().min(1),
  threadId: z.string().trim().min(1).optional(),
  workItemId: z.string().trim().min(1).optional(),
  to: z.array(z.string().trim().min(1)).max(20).optional(),
  msgType: z
    .enum(["chat", "question", "answer", "handoff", "status", "report", "escalation"])
    .default("question"),
  subject: z.string().max(200).default(""),
  bodyMd: z.string().min(1).max(8000),
  replyToMessageId: z.string().trim().min(1).optional(),
  idempotencyKey: z.string().trim().min(1).max(200).optional(),
  externalPeerId: z.string().trim().max(120).optional(),
});
export type OrgBridgeSendInput = z.infer<typeof OrgBridgeSendInputSchema>;

export const OrgBridgePollQuerySchema = z.object({
  projectId: z.string().trim().min(1).optional(),
  since: z.coerce.number().int().nonnegative().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  includeRead: z
    .union([z.boolean(), z.enum(["true", "false"])])
    .transform((v) => v === true || v === "true")
    .default(false),
});
export type OrgBridgePollQuery = z.infer<typeof OrgBridgePollQuerySchema>;

export const OrgBridgeAckInputSchema = z.object({
  deliveryIds: z.array(z.string().trim().min(1)).min(1).max(100),
  status: z.enum(["read", "acted", "dismissed"]).default("read"),
});
export type OrgBridgeAckInput = z.infer<typeof OrgBridgeAckInputSchema>;

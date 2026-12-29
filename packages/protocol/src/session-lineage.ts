import { z } from "zod";

/**
 * Pure leaf module defining unified session x work-item x task-report lineage
 * enums, schemas, and deterministic dispatch purpose inference.
 *
 * Imports ONLY `zod` to guarantee zero circular dependencies across
 * `@gamestudio/protocol`.
 */

export const SESSION_PURPOSES = [
  "implement",
  "explore",
  "verify_qa",
  "review",
  "ad_hoc",
] as const;

export const SessionPurposeSchema = z.enum(SESSION_PURPOSES);
export type SessionPurpose = z.infer<typeof SessionPurposeSchema>;

export const SESSION_PURPOSE_LABELS_ZH: Readonly<Record<SessionPurpose, string>> = {
  implement: "开发",
  explore: "调研",
  verify_qa: "QA 验收",
  review: "盲审",
  ad_hoc: "个人自由会话",
};

export const WORK_ITEM_REVIEW_POLICIES = [
  "require_review",
  "auto_complete",
] as const;

export const WorkItemReviewPolicySchema = z.enum(WORK_ITEM_REVIEW_POLICIES);
export type WorkItemReviewPolicy = z.infer<typeof WorkItemReviewPolicySchema>;

export const WorkItemSessionStatsSchema = z.object({
  totalSessions: z.number().int().nonnegative().default(0),
  runningSessions: z.number().int().nonnegative().default(0),
  completedSessions: z.number().int().nonnegative().default(0),
  failedSessions: z.number().int().nonnegative().default(0),
  waitingHumanSessions: z.number().int().nonnegative().default(0),
});
export type WorkItemSessionStats = z.infer<typeof WorkItemSessionStatsSchema>;

export const AgentSessionLineageSchema = z.object({
  initiatorMemberId: z.string().nullable().default(null),
  sessionPurpose: SessionPurposeSchema.default("implement"),
  workItemId: z.string().nullable().default(null),
  originThreadId: z.string().nullable().default(null),
  originMessageId: z.string().nullable().default(null),
});
export type AgentSessionLineage = z.infer<typeof AgentSessionLineageSchema>;

export const TaskReportLineageSchema = z.object({
  sourceSessionId: z.string().nullable().default(null),
  initiatorMemberId: z.string().nullable().default(null),
  initiatorDisplayName: z.string().nullable().default(null),
  workItemId: z.string().nullable().default(null),
  sessionPurpose: SessionPurposeSchema.nullable().default(null),
  isPersonalSessionReport: z.boolean().default(false),
});
export type TaskReportLineage = z.infer<typeof TaskReportLineageSchema>;

export const ConvertSessionInitialStatusSchema = z.enum([
  "planned",
  "in_progress",
  "in_review",
  "done",
]);
export type ConvertSessionInitialStatus = z.infer<
  typeof ConvertSessionInitialStatusSchema
>;

export const ConvertSessionToWorkItemInputSchema = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  ownerMemberId: z.string().trim().min(1).optional(),
  reviewPolicy: WorkItemReviewPolicySchema.optional(),
  initialStatus: ConvertSessionInitialStatusSchema.optional(),
});
export type ConvertSessionToWorkItemInput = z.infer<
  typeof ConvertSessionToWorkItemInputSchema
>;

export const LinkSessionToWorkItemInputSchema = z.object({
  sessionId: z.string().trim().min(1),
  updateSessionPurpose: SessionPurposeSchema.optional(),
});
export type LinkSessionToWorkItemInput = z.infer<
  typeof LinkSessionToWorkItemInputSchema
>;

export interface InferSessionPurposeInput {
  isHumanInitiator?: boolean | null;
  isHumanAdHoc?: boolean | null;
  hasItemId?: boolean | null;
  taskType?: string | null;
  roleLabel?: string | null;
  explicitPurpose?: string | null;
}

/**
 * Deterministically infers the canonical `SessionPurpose` for a dispatch:
 * 1. Valid `explicitPurpose` always wins.
 * 2. Human-initiated session without a WorkItem (or explicit `isHumanAdHoc`) -> `"ad_hoc"`.
 * 3. QA taskType or QA/验收/质检 role label -> `"verify_qa"`.
 * 4. Review taskType or 盲审/审阅/评审/review role label -> `"review"`.
 * 5. Explore/research taskType or 探索/调研/explore/research role label -> `"explore"`.
 * 6. Default -> `"implement"`.
 */
export function inferSessionPurposeFromDispatch(
  input: InferSessionPurposeInput,
): SessionPurpose {
  if (typeof input.explicitPurpose === "string") {
    const parsed = SessionPurposeSchema.safeParse(input.explicitPurpose.trim());
    if (parsed.success) {
      return parsed.data;
    }
  }

  if (
    input.isHumanAdHoc === true ||
    (input.isHumanInitiator === true && !input.hasItemId)
  ) {
    return "ad_hoc";
  }

  const taskType = (input.taskType ?? "").trim().toLowerCase();
  const roleLabel = (input.roleLabel ?? "").trim();
  const roleLower = roleLabel.toLowerCase();

  if (
    taskType === "qa_verify" ||
    /\bqa\b/i.test(roleLabel) ||
    roleLabel.includes("验收") ||
    roleLabel.includes("质检")
  ) {
    return "verify_qa";
  }

  if (
    taskType === "review" ||
    roleLabel.includes("盲审") ||
    roleLabel.includes("审阅") ||
    roleLabel.includes("评审") ||
    roleLower.includes("review")
  ) {
    return "review";
  }

  if (
    taskType === "explore" ||
    taskType === "research" ||
    roleLabel.includes("探索") ||
    roleLabel.includes("调研") ||
    roleLower.includes("explore") ||
    roleLower.includes("research")
  ) {
    return "explore";
  }

  return "implement";
}

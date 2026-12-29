import { z } from "zod";

export const INBOX_GLOBAL_SCOPE_KEY = "*" as const;

export const InboxItemReadStateValueSchema = z.enum(["read", "unread"]);
export type InboxItemReadStateValue = z.infer<typeof InboxItemReadStateValueSchema>;

export const InboxItemReadOverrideSchema = z.object({
  state: InboxItemReadStateValueSchema,
  updatedAt: z.number().int().nonnegative(),
  projectId: z.string().min(1).nullable().optional(),
});
export type InboxItemReadOverride = z.infer<typeof InboxItemReadOverrideSchema>;

export const InboxReadStateSchema = z.object({
  watermarkByScope: z.record(z.string(), z.number().int().nonnegative()),
  itemOverrides: z.record(z.string(), InboxItemReadOverrideSchema),
});
export type InboxReadState = z.infer<typeof InboxReadStateSchema>;

export const MarkAllInboxReadInputSchema = z.object({
  projectId: z.string().trim().min(1).optional(),
  upToTs: z.number().int().nonnegative().optional(),
});
export type MarkAllInboxReadInput = z.infer<typeof MarkAllInboxReadInputSchema>;

export const SetInboxItemReadStateInputSchema = z.object({
  state: InboxItemReadStateValueSchema,
  projectId: z.string().trim().min(1).nullable().optional(),
});
export type SetInboxItemReadStateInput = z.infer<typeof SetInboxItemReadStateInputSchema>;

/**
 * Normalizes inbox item IDs across `report:<id>`, `task_done:<id>`, and
 * `task_outcome:<id>` into a single canonical key so pagination-boundary
 * transitions cannot resurrect already-read task outcomes.
 */
export function normalizeInboxReadItemKey(rawKey: string): string {
  const trimmed = rawKey.trim();
  if (trimmed.startsWith("report:")) {
    const rest = trimmed.slice("report:".length).trim();
    return rest ? `task_outcome:${rest}` : trimmed;
  }
  if (trimmed.startsWith("task_done:")) {
    const rest = trimmed.slice("task_done:".length).trim();
    return rest ? `task_outcome:${rest}` : trimmed;
  }
  if (trimmed.startsWith("task_outcome:")) {
    const rest = trimmed.slice("task_outcome:".length).trim();
    return rest ? `task_outcome:${rest}` : trimmed;
  }
  return trimmed;
}

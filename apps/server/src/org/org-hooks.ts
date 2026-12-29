import type { EffectRecord } from "../scheduling/effects-queue.js";
import type { SchedulingTicket } from "../scheduling/types.js";

export interface OrgMessageAuthor {
  userId: string;
  memberId: string;
}

export interface OrgDecisionActor {
  userId?: string | null;
  memberId?: string | null;
}

export interface OrgDecisionResolvedEvent {
  projectId: string;
  messageId: string;
  choice: string | null;
  freeText: string | null;
  summary: string;
  actorUserId?: string | null;
  actorMemberId?: string | null;
}

/**
 * Narrow surgical seam contract connecting SchedulingOrchestrator (12k lines)
 * to the decoupled org domain module (`apps/server/src/org/`).
 */
export interface OrgLifecycleHooks {
  /** Seam 2: Resolve default ticket owner member when not explicitly provided. */
  resolveDefaultOwnerMemberId?: (
    projectId: string,
    onBehalfOfMemberId?: string | null,
  ) => string | null;
  /** Seam 2: Fired when a ticket is accepted from coordinator routing. */
  onTicketAccepted?: (
    ticket: SchedulingTicket,
    context: {
      onBehalfOfMemberId?: string | null;
      originThreadId?: string | null;
      originMessageId?: string | null;
      requesterMemberId?: string | null;
      source?: string;
    },
  ) => void;
  /** Seam 3: Delegate handler for org-domain EffectsQueue kinds (zero WorkerSlots usage). */
  handleOrgEffect?: (effect: EffectRecord) => Promise<void>;
  /** Seam 4: Fired after SchedulingEngine mutates a ticket and projects to orca_worker_jobs. */
  onTicketChanged?: (ticketId: string) => void;
  /** Seam 5: Optional fenced prompt context appended to coordinator routing turns. */
  getCoordinatorPromptAppendix?: (projectId: string) => string | null;
  /** Seam 6: Fired when a dispatch decision card is resolved so linked Work Items converge atomically. */
  onDecisionResolved?: (event: OrgDecisionResolvedEvent) => void;
}

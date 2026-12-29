import {
  deriveExecutionPhaseFromLegacy,
  isActivelyExecutingPhase,
  isAttentionPhase,
  type ExecutionAssigneeDisplay,
  type WorkItemLinkedTicketSummary,
} from "@gamestudio/protocol";

export interface AssigneeMemberLike {
  memberId?: string | null;
  id?: string | null;
  displayName?: string | null;
  kind?: string | null;
  title?: string | null;
  avatar?: Record<string, unknown> | null;
}

export interface AssigneeFallbackJobLike {
  id: string;
  roleLabel?: string | null;
  agentId?: string | null;
  modelId?: string | null;
  ownerMemberId?: string | null;
  status?: string | null;
  ticketStatus?: string | null;
  updatedAt?: number | null;
}

export type AssigneeMemberMapLike =
  | ReadonlyMap<string, AssigneeMemberLike>
  | Readonly<Record<string, AssigneeMemberLike | undefined>>
  | null
  | undefined;

export interface ResolveWorkItemAssigneeOptions {
  currentMemberId?: string | null;
  fallbackJobs?: ReadonlyArray<AssigneeFallbackJobLike> | null;
}

export interface ResolvedWorkItemAssignee {
  kind: "member" | "delegated_worker" | "unassigned";
  memberId: string | null;
  displayName: string;
  member: AssigneeMemberLike | null;
  isCurrentUser: boolean;
  roleLabel: string | null;
  executorLabel: string | null;
}

export type WorkItemAssigneeInput = {
  assignee?: Pick<AssigneeMemberLike, "memberId" | "id" | "displayName" | "kind" | "title" | "avatar"> | null;
  assigneeMemberId?: string | null;
  owner?: Pick<AssigneeMemberLike, "memberId" | "id" | "displayName" | "kind" | "title" | "avatar"> | null;
  ownerMemberId?: string | null;
  linkedTickets?: ReadonlyArray<WorkItemLinkedTicketSummary> | null;
  effectiveAssignee?: ExecutionAssigneeDisplay | null;
};

function lookupMember(
  memberMap: AssigneeMemberMapLike,
  memberId: string | null | undefined,
): AssigneeMemberLike | null {
  const id = (memberId ?? "").trim();
  if (!id || !memberMap) return null;
  if (memberMap instanceof Map) {
    return memberMap.get(id) ?? null;
  }
  return (memberMap as Readonly<Record<string, AssigneeMemberLike | undefined>>)[id] ?? null;
}

function scoreTicketPriority(ticket: {
  status?: string | null;
  ticketStatus?: string | null;
  telemetry?: { phase?: string | null } | null;
}): number {
  const phase = deriveExecutionPhaseFromLegacy({
    telemetry: ticket.telemetry ?? null,
    ticketStatus: ticket.ticketStatus ?? null,
    jobStatus: ticket.status ?? null,
  });
  if (isActivelyExecutingPhase(phase)) return 3;
  if (isAttentionPhase(phase)) return 2;
  if (phase === "waiting_schedule" || phase === "waiting_executor" || phase === "waiting_auto_retry") {
    return 1;
  }
  return 0;
}

function pickBestTicket(
  tickets: ReadonlyArray<WorkItemLinkedTicketSummary> | null | undefined,
  fallbackJobs: ReadonlyArray<AssigneeFallbackJobLike> | null | undefined,
): {
  roleLabel: string | null;
  executorLabel: string | null;
  ownerMemberId: string | null;
} | null {
  if (tickets && tickets.length > 0) {
    const best = [...tickets].sort((a, b) => {
      const sp = scoreTicketPriority(b) - scoreTicketPriority(a);
      if (sp !== 0) return sp;
      return (b.updatedAt ?? 0) - (a.updatedAt ?? 0);
    })[0]!;
    return {
      roleLabel: best.roleLabel?.trim() || null,
      executorLabel: best.effectiveModelLabel?.trim() || best.agentId?.trim() || null,
      ownerMemberId: best.ownerMemberId ?? null,
    };
  }
  if (fallbackJobs && fallbackJobs.length > 0) {
    const best = [...fallbackJobs].sort((a, b) => {
      const sp = scoreTicketPriority(b) - scoreTicketPriority(a);
      if (sp !== 0) return sp;
      return (b.updatedAt ?? 0) - (a.updatedAt ?? 0);
    })[0]!;
    return {
      roleLabel: best.roleLabel?.trim() || null,
      executorLabel: best.agentId?.trim() || null,
      ownerMemberId: best.ownerMemberId ?? null,
    };
  }
  return null;
}

/**
 * Resolves honest assignee display for a WorkItem without falling back to `owner`
 * on undispatched items (which preserves true `未指派` state), while eliminating
 * false `未指派` when the item has an `effectiveAssignee` or linked ticket/job.
 */
export function resolveWorkItemAssigneeDisplay(
  item: WorkItemAssigneeInput,
  memberMap?: AssigneeMemberMapLike,
  options?: ResolveWorkItemAssigneeOptions,
): ResolvedWorkItemAssignee {
  // 1. Explicit assignee always wins
  const explicitId = (item.assigneeMemberId ?? item.assignee?.memberId ?? "").trim() || null;
  if (explicitId || item.assignee) {
    const mapped = lookupMember(memberMap, explicitId);
    const merged: AssigneeMemberLike = {
      memberId: explicitId ?? mapped?.memberId ?? "",
      displayName:
        mapped?.displayName?.trim() ||
        item.assignee?.displayName?.trim() ||
        explicitId ||
        "未知成员",
      kind: mapped?.kind ?? item.assignee?.kind ?? null,
      title: mapped?.title ?? item.assignee?.title ?? null,
      avatar: mapped?.avatar ?? item.assignee?.avatar ?? null,
    };
    return {
      kind: "member",
      memberId: explicitId,
      displayName: merged.displayName || "未知成员",
      member: merged,
      isCurrentUser: Boolean(options?.currentMemberId && explicitId === options.currentMemberId),
      roleLabel: merged.title ?? null,
      executorLabel: null,
    };
  }

  // 2. Backend-computed effectiveAssignee
  const eff = item.effectiveAssignee;
  if (eff && eff.kind !== "unassigned") {
    const cleanName = eff.displayName?.trim() || eff.roleLabel?.trim() || eff.executorLabel?.trim();
    if (cleanName) {
      const effMember = lookupMember(memberMap, eff.memberId);
      return {
        kind: "delegated_worker",
        memberId: eff.memberId ?? null,
        displayName: cleanName,
        member: effMember,
        isCurrentUser: Boolean(
          options?.currentMemberId && eff.memberId && eff.memberId === options.currentMemberId,
        ),
        roleLabel: eff.roleLabel ?? null,
        executorLabel: eff.executorLabel ?? null,
      };
    }
  }

  // 3. Linked ticket / fallback job delegation display
  const bestTicket = pickBestTicket(item.linkedTickets, options?.fallbackJobs);
  if (bestTicket) {
    const ownerMember =
      lookupMember(memberMap, bestTicket.ownerMemberId) ??
      lookupMember(memberMap, item.ownerMemberId);
    const ownerName =
      ownerMember?.displayName?.trim() ||
      item.owner?.displayName?.trim() ||
      null;
    const workerRole =
      bestTicket.roleLabel ||
      bestTicket.executorLabel ||
      "执行助手";
    const displayName =
      ownerName && ownerName !== workerRole
        ? `${ownerName} · ${workerRole}`
        : workerRole || ownerName || "执行助手";
    return {
      kind: "delegated_worker",
      memberId: bestTicket.ownerMemberId ?? item.ownerMemberId ?? null,
      displayName,
      member: null,
      isCurrentUser: false,
      roleLabel: bestTicket.roleLabel,
      executorLabel: bestTicket.executorLabel,
    };
  }

  // 4. Truly unassigned and undispatched
  return {
    kind: "unassigned",
    memberId: null,
    displayName: "未指派",
    member: null,
    isCurrentUser: false,
    roleLabel: null,
    executorLabel: null,
  };
}

import type { OrgMessage } from "@gamestudio/protocol";

const CARD_PROGRESS_KIND = "progress_capsule";
const CARD_OUTCOME_KINDS = new Set(["outcome_card", "mission_summary"]);
const CAUSAL_REORDER_WINDOW_MS = 120_000;

function readNonEmptyString(
  obj: Record<string, unknown> | null | undefined,
  keys: readonly string[],
): string | null {
  if (!obj || typeof obj !== "object") return null;
  for (const key of keys) {
    const raw = obj[key];
    if (typeof raw === "string" && raw.trim()) {
      return raw.trim();
    }
  }
  return null;
}

export function readOrgMessageCardKind(msg: OrgMessage): string | null {
  const payload = (msg.payload ?? {}) as Record<string, unknown>;
  const raw = readNonEmptyString(payload, ["cardKind", "card", "kind"]);
  return raw ? raw.toLowerCase() : null;
}

/**
 * Resolves the originating user message ID for a Bot reply or card.
 * Backward-compatible across `replyToMessageId` and legacy `payload` keys.
 */
export function resolveMessageTriggerId(msg: OrgMessage): string | null {
  if (typeof msg.replyToMessageId === "string" && msg.replyToMessageId.trim()) {
    return msg.replyToMessageId.trim();
  }
  const payload = (msg.payload ?? {}) as Record<string, unknown>;
  return readNonEmptyString(payload, [
    "replyToMessageId",
    "triggerMessageId",
    "originMessageId",
  ]);
}

export function formatReplyPreviewSnippet(raw: string, maxChars = 28): string {
  const cleaned = raw.replace(/\s+/g, " ").trim();
  if (!cleaned) return "原消息";
  if (cleaned.length <= maxChars) return cleaned;
  return `${cleaned.slice(0, maxChars).trimEnd()}…`;
}

/**
 * Computes a lightweight reply anchor ONLY when a Bot reply crosses over
 * newer messages (interleaved multi-message burst) instead of directly following its trigger.
 */
export function resolveInterleavedReplyAnchor(
  msg: OrgMessage,
  index: number,
  orderedMessages: ReadonlyArray<OrgMessage>,
  messagesById: ReadonlyMap<string, OrgMessage>,
): { targetId: string; preview: string } | null {
  const triggerId = resolveMessageTriggerId(msg);
  if (!triggerId || triggerId === msg.id) return null;
  const target = messagesById.get(triggerId);
  if (!target) return null;
  // Walk backwards across same-turn replies and non-human status/system/capsule noise;
  // only emit a reply anchor when an unrelated human message or different turn intervenes.
  for (let i = index - 1; i >= 0; i -= 1) {
    const cur = orderedMessages[i]!;
    if (cur.id === triggerId) return null;
    if (resolveMessageTriggerId(cur) === triggerId) continue;
    const isNonHumanNoise =
      !cur.authorUserId &&
      cur.authorKind !== "human" &&
      (!cur.authorMemberId ||
        cur.msgType === "status" ||
        cur.msgType === "system" ||
        isProgressCapsuleMessage(cur));
    if (isNonHumanNoise) continue;
    break;
  }
  return {
    targetId: triggerId,
    preview: formatReplyPreviewSnippet(target.bodyMd || target.subject || "原消息"),
  };
}

const TERMINAL_CAPSULE_STATUSES = new Set([
  "completed",
  "done",
  "merged",
  "failed",
  "error",
  "canceled",
  "cancelled",
  "stopped",
  "resolved",
  "archived",
  "expanded",
  "plan_ready",
  "ready",
  "converted",
  "superseded",
]);

const CONVERGED_PLAN_STATUSES = new Set([
  "plan_ready",
  "ready",
  "expanded",
  "converted",
  "completed",
  "done",
  "archived",
  "superseded",
]);

function readPlanIdCandidates(obj: Record<string, unknown>): string[] {
  const out: string[] = [];
  for (const key of ["planId", "explorePlanId", "creativePlanId"]) {
    const val = readNonEmptyString(obj, [key]);
    if (val) out.push(val);
  }
  const nested = obj.creativeReportCard;
  if (nested && typeof nested === "object" && !Array.isArray(nested)) {
    const rec = nested as Record<string, unknown>;
    for (const key of ["planId", "explorePlanId", "id"]) {
      const val = readNonEmptyString(rec, [key]);
      if (val) out.push(val);
    }
  }
  return out;
}

const EXPLORE_TITLE_HINT_RE =
  /(?:只读探查|探索方案|仓库现状探查|调研与探查|技术落地方案|explore)/i;

function normalizeExploreTitleKey(raw: string): string {
  return raw
    .replace(/[\s「」『』《》【】\[\]()（）·.,，。；;：:!?！？"'`]+/g, "")
    .toLowerCase();
}

export interface ConvergedExploreContext {
  planIds: Set<string>;
  normalizedTitles: Set<string>;
  sourceMessageIds: Set<string>;
  latestConvergedAt: number | null;
}

/**
 * Collects rich convergence signals (plan/ticket/mission IDs, normalized titles,
 * trigger/source message IDs, and latest timestamp) for explore/creative plans
 * whose report card has already arrived or reached a ready/expanded/completed state.
 */
export function collectConvergedExploreContext(
  messages: ReadonlyArray<OrgMessage>,
): ConvergedExploreContext {
  const planIds = new Set<string>();
  const normalizedTitles = new Set<string>();
  const sourceMessageIds = new Set<string>();
  let latestConvergedAt: number | null = null;

  for (const msg of messages) {
    const payload = (msg.payload ?? {}) as Record<string, unknown>;
    const cardKind = readOrgMessageCardKind(msg);
    const isPlanCard =
      cardKind === "explore_plan_card" ||
      cardKind === "explore_plan" ||
      cardKind === "creative_plan";
    const nestedCard =
      payload.creativeReportCard &&
      typeof payload.creativeReportCard === "object" &&
      !Array.isArray(payload.creativeReportCard)
        ? (payload.creativeReportCard as Record<string, unknown>)
        : null;
    const planStatus = (
      readNonEmptyString(payload, ["planStatus", "cardStatus", "status"]) ??
      (nestedCard ? readNonEmptyString(nestedCard, ["status", "planStatus"]) : null) ??
      ""
    ).toLowerCase();
    const isConverged =
      isPlanCard ||
      (nestedCard !== null && CONVERGED_PLAN_STATUSES.has(planStatus)) ||
      (CONVERGED_PLAN_STATUSES.has(planStatus) && readPlanIdCandidates(payload).length > 0);
    if (!isConverged) continue;

    for (const pid of readPlanIdCandidates(payload)) {
      planIds.add(pid);
    }
    const ticketId = readNonEmptyString(payload, ["ticketId", "jobId"]);
    if (ticketId && isPlanCard) {
      planIds.add(ticketId);
    }
    const missionId = readNonEmptyString(payload, ["missionId"]);
    if (missionId && isPlanCard) {
      planIds.add(missionId);
    }
    const titleCandidates = [
      readNonEmptyString(payload, ["title", "planTitle", "goal", "label"]),
      nestedCard ? readNonEmptyString(nestedCard, ["title", "goal", "summary"]) : null,
      msg.subject?.trim() || null,
    ];
    for (const t of titleCandidates) {
      if (t) {
        const key = normalizeExploreTitleKey(t);
        if (key) normalizedTitles.add(key);
      }
    }
    const triggerRef = resolveMessageTriggerId(msg);
    if (triggerRef) sourceMessageIds.add(triggerRef);
    const srcMsgId = readNonEmptyString(payload, ["sourceDispatchMessageId", "sourceMessageId"]);
    if (srcMsgId) sourceMessageIds.add(srcMsgId);
    const ts = typeof msg.createdAt === "number" && Number.isFinite(msg.createdAt) ? msg.createdAt : null;
    if (ts !== null && (latestConvergedAt === null || ts > latestConvergedAt)) {
      latestConvergedAt = ts;
    }
  }
  return { planIds, normalizedTitles, sourceMessageIds, latestConvergedAt };
}

/**
 * Collects IDs of explore/creative plans (and linked ticket/mission ids) whose
 * report card has already arrived or reached a ready/expanded/completed state.
 */
export function collectConvergedExplorePlanIds(
  messages: ReadonlyArray<OrgMessage>,
): Set<string> {
  return collectConvergedExploreContext(messages).planIds;
}

/**
 * Collects job/ticket IDs that have reached a terminal status anywhere in the message list
 * (e.g., merged outcome cards, later progress capsule snapshots, or ticket status updates).
 */
export function collectTerminalTicketIdsFromMessages(
  messages: ReadonlyArray<OrgMessage>,
): Set<string> {
  const terminalIds = new Set<string>();
  for (const msg of messages) {
    const payload = (msg.payload ?? {}) as Record<string, unknown>;
    const kind = readOrgMessageCardKind(msg);
    const topStatus = (
      readNonEmptyString(payload, ["ticketStatus", "cardStatus", "status", "outcome"]) ?? ""
    ).toLowerCase();
    const topId = readNonEmptyString(payload, ["ticketId", "jobId"]);
    if (
      topId &&
      ((kind && CARD_OUTCOME_KINDS.has(kind)) ||
        kind === "ticket_result" ||
        TERMINAL_CAPSULE_STATUSES.has(topStatus))
    ) {
      terminalIds.add(topId);
    }
    const steps = extractRawSteps(payload);
    for (const step of steps) {
      const s = (
        readNonEmptyString(step, ["ticketStatus", "status", "cardStatus", "outcome"]) ?? ""
      ).toLowerCase();
      if (!TERMINAL_CAPSULE_STATUSES.has(s)) continue;
      const stepId = readNonEmptyString(step, ["jobId", "ticketId", "id"]);
      if (stepId) terminalIds.add(stepId);
    }
  }
  return terminalIds;
}

export function looksLikeExploreProgressText(raw: string | null | undefined): boolean {
  if (!raw) return false;
  return EXPLORE_TITLE_HINT_RE.test(raw);
}

/**
 * Returns true when an active `progress_capsule` corresponds strictly to an
 * already-converged explore/creative plan report (including legacy unkeyed capsules).
 */
export function isProgressCapsuleConvergedByPlan(
  msg: OrgMessage,
  convergedIds: ReadonlySet<string>,
  context?: Partial<ConvergedExploreContext>,
): boolean {
  if (!isProgressCapsuleMessage(msg)) return false;
  const hasAnySignal =
    convergedIds.size > 0 ||
    (context?.normalizedTitles?.size ?? 0) > 0 ||
    (context?.sourceMessageIds?.size ?? 0) > 0 ||
    context?.latestConvergedAt != null;
  if (!hasAnySignal) return false;

  const payload = (msg.payload ?? {}) as Record<string, unknown>;
  const mode = (readNonEmptyString(payload, ["mode", "kind", "taskKind"]) ?? "").toLowerCase();
  const isExploreMode = mode === "explore" || mode === "research" || mode === "creative_plan";
  const topTitle = readNonEmptyString(payload, ["title", "label"]) ?? msg.subject?.trim() ?? msg.bodyMd?.trim() ?? "";
  const topTitleKey = topTitle ? normalizeExploreTitleKey(topTitle) : "";
  const msgTs = typeof msg.createdAt === "number" && Number.isFinite(msg.createdAt) ? msg.createdAt : null;

  const isLegacyUnkeyedExploreConverged = (
    stepTitle: string,
    hasExplicitId: boolean,
  ): boolean => {
    if (hasExplicitId) return false;
    if (context?.sourceMessageIds?.has(msg.id)) return true;
    const triggerRef = resolveMessageTriggerId(msg);
    if (triggerRef && context?.sourceMessageIds?.has(triggerRef)) return true;
    const key = stepTitle ? normalizeExploreTitleKey(stepTitle) : topTitleKey;
    if (key && context?.normalizedTitles?.has(key)) return true;
    if (
      context?.latestConvergedAt != null &&
      msgTs !== null &&
      msgTs <= context.latestConvergedAt &&
      (isExploreMode || looksLikeExploreProgressText(stepTitle || topTitle))
    ) {
      return true;
    }
    return false;
  };

  const steps = extractRawSteps(payload);
  if (steps.length > 0) {
    return steps.every((step) => {
      const s = (
        readNonEmptyString(step, ["ticketStatus", "status", "cardStatus"]) ?? "in_progress"
      ).toLowerCase();
      if (TERMINAL_CAPSULE_STATUSES.has(s)) return true;
      const pids = readPlanIdCandidates(step);
      if (pids.some((id) => convergedIds.has(id))) return true;
      const jid = readNonEmptyString(step, ["jobId", "ticketId", "id"]);
      if (jid && convergedIds.has(jid)) return true;
      const stepTitle = readNonEmptyString(step, ["title", "taskTitle", "label", "name"]) ?? "";
      return isLegacyUnkeyedExploreConverged(stepTitle, Boolean(jid || pids.length > 0));
    });
  }
  const pids = readPlanIdCandidates(payload);
  if (pids.some((id) => convergedIds.has(id))) return true;
  const ticketId = readNonEmptyString(payload, ["ticketId", "jobId"]);
  if (ticketId && convergedIds.has(ticketId)) return true;
  const missionId = readNonEmptyString(payload, ["missionId"]);
  if (missionId && convergedIds.has(missionId)) return true;
  return isLegacyUnkeyedExploreConverged(topTitle, Boolean(ticketId || pids.length > 0));
}

function isProgressCapsuleMessage(msg: OrgMessage): boolean {
  return readOrgMessageCardKind(msg) === CARD_PROGRESS_KIND;
}

/**
 * Returns true when a `progress_capsule` message still represents active/in-progress work
 * (used to fold live progress cards into the single dynamic "当前执行任务" card).
 */
export function isActiveProgressCapsuleMessage(msg: OrgMessage): boolean {
  if (!isProgressCapsuleMessage(msg)) return false;
  const payload = (msg.payload ?? {}) as Record<string, unknown>;
  const steps = extractRawSteps(payload);
  if (steps.length > 0) {
    return steps.some((step) => {
      const s = (
        readNonEmptyString(step, ["ticketStatus", "status", "cardStatus"]) ?? "in_progress"
      ).toLowerCase();
      return !TERMINAL_CAPSULE_STATUSES.has(s);
    });
  }
  const status = (readNonEmptyString(payload, ["cardStatus", "status"]) ?? "in_progress").toLowerCase();
  return !TERMINAL_CAPSULE_STATUSES.has(status);
}

function deduplicateOrgMessagesById(messages: ReadonlyArray<OrgMessage>): OrgMessage[] {
  const byId = new Map<string, { msg: OrgMessage; index: number }>();
  for (let i = 0; i < messages.length; i += 1) {
    const msg = messages[i]!;
    const existing = byId.get(msg.id);
    if (!existing) {
      byId.set(msg.id, { msg, index: i });
      continue;
    }
    const existingVer = typeof existing.msg.version === "number" ? existing.msg.version : 0;
    const nextVer = typeof msg.version === "number" ? msg.version : 0;
    const existingTs =
      typeof (existing.msg as unknown as { updatedAt?: unknown }).updatedAt === "number"
        ? ((existing.msg as unknown as { updatedAt: number }).updatedAt)
        : existing.msg.createdAt;
    const nextTs =
      typeof (msg as unknown as { updatedAt?: unknown }).updatedAt === "number"
        ? ((msg as unknown as { updatedAt: number }).updatedAt)
        : msg.createdAt;
    if (nextVer > existingVer || (nextVer === existingVer && nextTs >= existingTs)) {
      byId.set(msg.id, { msg, index: existing.index });
    }
  }
  return [...byId.values()]
    .sort((a, b) => a.index - b.index)
    .map((entry) => entry.msg);
}

function isOutcomeOrSummaryMessage(msg: OrgMessage): boolean {
  const kind = readOrgMessageCardKind(msg);
  if (kind && CARD_OUTCOME_KINDS.has(kind)) return true;
  if (!kind && msg.msgType === "report") {
    const payload = (msg.payload ?? {}) as Record<string, unknown>;
    if (readNonEmptyString(payload, ["missionId"])) {
      return (
        typeof payload.skippedLlm === "boolean" ||
        typeof payload.hasAnomalies === "boolean" ||
        Boolean(readNonEmptyString(payload, ["botTurnId"]))
      );
    }
  }
  return false;
}

function extractRawSteps(payload: Record<string, unknown>): Array<Record<string, unknown>> {
  const candidates = [payload.evolvedSteps, payload.steps, payload.jobs, payload.items, payload.agents, payload.tickets];
  for (const list of candidates) {
    if (Array.isArray(list) && list.length > 0) {
      return list.filter((x): x is Record<string, unknown> => Boolean(x && typeof x === "object"));
    }
  }
  return [];
}

function extractRawMedia(payload: Record<string, unknown>): Array<unknown> {
  const out: Array<unknown> = [];
  for (const key of ["evolvedMedia", "media", "screenshots", "previewImages", "images"]) {
    const val = payload[key];
    if (Array.isArray(val)) out.push(...val);
  }
  return out;
}

function collectCorrelationKeys(msg: OrgMessage): Set<string> {
  const keys = new Set<string>();
  const payload = (msg.payload ?? {}) as Record<string, unknown>;
  const missionId = readNonEmptyString(payload, ["missionId"]);
  const capsuleId = readNonEmptyString(payload, ["capsuleMessageId"]);
  const ticketId = readNonEmptyString(payload, ["ticketId"]);
  if (missionId) keys.add(`mission:${missionId}`);
  if (capsuleId) keys.add(`capsule:${capsuleId}`);
  if (ticketId) keys.add(`ticket:${ticketId}`);
  const jobs = extractRawSteps(payload);
  for (const job of jobs) {
    const jobId = readNonEmptyString(job, ["id", "ticketId", "jobId"]);
    if (jobId) keys.add(`ticket:${jobId}`);
  }
  return keys;
}

function mergeProgressIntoOutcome(progress: OrgMessage, outcome: OrgMessage): OrgMessage {
  const pPayload = (progress.payload ?? {}) as Record<string, unknown>;
  const oPayload = (outcome.payload ?? {}) as Record<string, unknown>;
  const pSteps = extractRawSteps(pPayload);
  const oSteps = extractRawSteps(oPayload);
  const mergedSteps: Array<Record<string, unknown>> = [];
  const seenIds = new Set<string>();
  for (const entry of [...pSteps, ...oSteps]) {
    const id = readNonEmptyString(entry, ["jobId", "ticketId", "id"]) ?? `step-${mergedSteps.length}`;
    if (seenIds.has(id)) {
      const idx = mergedSteps.findIndex(
        (cur) => (readNonEmptyString(cur, ["jobId", "ticketId", "id"]) ?? "") === id,
      );
      if (idx >= 0) mergedSteps[idx] = { ...mergedSteps[idx], ...entry };
      continue;
    }
    seenIds.add(id);
    mergedSteps.push(entry);
  }

  const mergedMedia = [...extractRawMedia(pPayload), ...extractRawMedia(oPayload)];
  const workItemId = outcome.workItemId ?? progress.workItemId ?? null;
  const workItemNumber = oPayload.workItemNumber ?? pPayload.workItemNumber;
  const resolvedTrigger = resolveMessageTriggerId(outcome) ?? resolveMessageTriggerId(progress);

  return {
    ...outcome,
    workItemId,
    replyToMessageId: outcome.replyToMessageId ?? resolvedTrigger ?? null,
    payload: {
      ...oPayload,
      ...(workItemNumber !== undefined ? { workItemNumber } : {}),
      ...(mergedSteps.length > 0 ? { evolvedSteps: mergedSteps } : {}),
      ...(mergedMedia.length > 0 ? { evolvedMedia: mergedMedia } : {}),
      evolvedFromProgressCapsule: true,
    },
  };
}

function isBotTextReplyCandidate(msg: OrgMessage): boolean {
  if (msg.msgType !== "chat" && msg.msgType !== "answer") return false;
  if (msg.authorUserId) return false;
  if (readOrgMessageCardKind(msg)) return false;
  return Boolean(msg.bodyMd.trim());
}

/**
 * Plan A+ stream transformation:
 * 1. In-place card evolution: folds earlier `progress_capsule` rows into their matching
 *    later `outcome_card` / `mission_summary` (preserving steps & media, zero duplicate card spam).
 * 2. Causal ordering fix: places a Bot's conversational confirmation reply ahead of an
 *    immediately preceding `progress_capsule` written during the same turn tool-call.
 */
export function evolveOrgThreadMessages(
  messages: ReadonlyArray<OrgMessage>,
): OrgMessage[] {
  const sorted = deduplicateOrgMessagesById(messages).sort((a, b) => a.createdAt - b.createdAt);
  const absorbedIds = new Set<string>();
  const mergedOutcomes = new Map<string, OrgMessage>();

  // Map each progress_capsule correlation key -> capsule message (keep latest per key)
  const capsules = sorted.filter(isProgressCapsuleMessage);
  for (const outcome of sorted) {
    if (!isOutcomeOrSummaryMessage(outcome)) continue;
    const outcomeKeys = collectCorrelationKeys(outcome);
    if (outcomeKeys.size === 0) continue;

    let currentOutcome = outcome;
    for (const cap of capsules) {
      if (absorbedIds.has(cap.id)) continue;
      if (cap.createdAt > outcome.createdAt + 1_000) continue;
      const capKeys = collectCorrelationKeys(cap);
      let sharesKey = false;
      for (const k of outcomeKeys) {
        if (capKeys.has(k)) {
          sharesKey = true;
          break;
        }
      }
      if (!sharesKey) continue;
      // Only absorb progress_capsule when capsule covers <=1 distinct ticket OR shares mission/capsuleId
      const sharesMissionOrCapsule =
        (outcomeKeys.has(`mission:${readNonEmptyString(cap.payload as Record<string, unknown>, ["missionId"]) ?? "__none__"}`)) ||
        (outcomeKeys.has(`capsule:${readNonEmptyString(cap.payload as Record<string, unknown>, ["capsuleMessageId"]) ?? "__none__"}`));
      const capSteps = extractRawSteps((cap.payload ?? {}) as Record<string, unknown>);
      if (!sharesMissionOrCapsule && capSteps.length > 1) continue;

      currentOutcome = mergeProgressIntoOutcome(cap, currentOutcome);
      absorbedIds.add(cap.id);
    }
    if (currentOutcome !== outcome) {
      mergedOutcomes.set(outcome.id, currentOutcome);
    }
  }

  const evolved = sorted
    .filter((m) => !absorbedIds.has(m.id))
    .map((m) => mergedOutcomes.get(m.id) ?? m);

  // Causal cluster stable reorder: hoist a Bot's conversational reply ahead of
  // any earlier same-turn/mission progress_capsule & intervening non-human status/system events
  // so [human trigger] -> [bot reply] -> [progress_capsule] -> [related events] stays ordered.
  for (let i = 0; i < evolved.length; i += 1) {
    const bot = evolved[i]!;
    if (!isBotTextReplyCandidate(bot)) continue;
    const botPayload = (bot.payload ?? {}) as Record<string, unknown>;
    const botMission = readNonEmptyString(botPayload, ["missionId"]);
    const botTurn = readNonEmptyString(botPayload, ["botTurnId"]);
    const botTrigger = resolveMessageTriggerId(bot);

    let insertAt = i;
    let foundSameClusterCard = false;
    for (let j = i - 1; j >= 0; j -= 1) {
      const prev = evolved[j]!;
      if (prev.authorUserId || prev.authorKind === "human") break;
      if (isBotTextReplyCandidate(prev)) break;

      const prevIsCapsule = isProgressCapsuleMessage(prev);
      const prevIsSystemOrStatus =
        !prev.authorMemberId || prev.msgType === "status" || prev.msgType === "system";
      if (!prevIsCapsule && !prevIsSystemOrStatus) break;

      const closeInTime =
        bot.createdAt >= prev.createdAt &&
        bot.createdAt - prev.createdAt <= CAUSAL_REORDER_WINDOW_MS;
      const prevPayload = (prev.payload ?? {}) as Record<string, unknown>;
      const prevMission = readNonEmptyString(prevPayload, ["missionId"]);
      const prevTurn = readNonEmptyString(prevPayload, ["botTurnId"]);
      const prevTrigger = resolveMessageTriggerId(prev);
      const sameAuthor =
        Boolean(prev.authorMemberId && bot.authorMemberId && prev.authorMemberId === bot.authorMemberId);

      const sharesClusterKey =
        Boolean(botMission && prevMission && botMission === prevMission) ||
        Boolean(botTurn && prevTurn && botTurn === prevTurn) ||
        Boolean(botTrigger && prevTrigger && botTrigger === prevTrigger);

      if (!sharesClusterKey && !(prevIsCapsule && sameAuthor && closeInTime) && !(prevIsSystemOrStatus && closeInTime)) {
        break;
      }
      if (sharesClusterKey || (prevIsCapsule && sameAuthor && closeInTime)) {
        foundSameClusterCard = true;
        insertAt = j;
      }
    }

    if (foundSameClusterCard && insertAt < i) {
      evolved.splice(i, 1);
      evolved.splice(insertAt, 0, bot);
    }
  }

  return evolved;
}

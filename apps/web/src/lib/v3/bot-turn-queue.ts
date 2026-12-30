import type { ActiveBotTurnSnapshot } from "../stores/types";

export type ActiveBotTurnQueueMap = Record<string, ReadonlyArray<ActiveBotTurnSnapshot>>;
export type PrimaryActiveBotTurnsMap = Record<string, ActiveBotTurnSnapshot>;

function compareActiveTurns(a: ActiveBotTurnSnapshot, b: ActiveBotTurnSnapshot): number {
  const rankA = a.status === "running" ? 0 : 1;
  const rankB = b.status === "running" ? 0 : 1;
  if (rankA !== rankB) return rankA - rankB;
  if (a.startedAt !== b.startedAt) return a.startedAt - b.startedAt;
  return a.turnId.localeCompare(b.turnId);
}

/**
 * Inserts or updates a single turn snapshot inside a thread's multi-slot active queue.
 * Keeps `running` ahead of `queued`, ordered chronologically by `startedAt`.
 */
export function upsertActiveBotTurn(
  prev: ActiveBotTurnQueueMap,
  snapshot: ActiveBotTurnSnapshot,
): ActiveBotTurnQueueMap {
  const threadId = snapshot.threadId.trim();
  if (!threadId) return prev;
  const current = prev[threadId] ?? [];
  const existingIdx = current.findIndex((t) => t.turnId === snapshot.turnId);
  if (
    existingIdx >= 0 &&
    current[existingIdx]!.status === snapshot.status &&
    current[existingIdx]!.triggerMessageId === snapshot.triggerMessageId &&
    current[existingIdx]!.memberId === snapshot.memberId
  ) {
    return prev;
  }
  const nextList =
    existingIdx >= 0
      ? current.map((item, idx) => (idx === existingIdx ? snapshot : item))
      : [...current, snapshot];
  const sorted = [...nextList].sort(compareActiveTurns);
  return { ...prev, [threadId]: sorted };
}

/**
 * Removes ONLY the specified `turnId` from the thread queue so completing Turn 1
 * never wipes out still-queued Turn 2 / Turn 3 indicators.
 */
export function removeActiveBotTurn(
  prev: ActiveBotTurnQueueMap,
  threadId: string,
  turnId: string,
): ActiveBotTurnQueueMap {
  const normalized = threadId.trim();
  if (!normalized) return prev;
  const current = prev[normalized];
  if (!current || current.length === 0) return prev;
  const nextList = current.filter((t) => t.turnId !== turnId);
  if (nextList.length === current.length) return prev;
  const next = { ...prev };
  if (nextList.length === 0) {
    delete next[normalized];
  } else {
    next[normalized] = [...nextList].sort(compareActiveTurns);
  }
  return next;
}

/** Returns the primary active turn (prefers `running`, then earliest `queued`). */
export function selectPrimaryActiveBotTurn(
  queue: ReadonlyArray<ActiveBotTurnSnapshot> | null | undefined,
): ActiveBotTurnSnapshot | null {
  if (!queue || queue.length === 0) return null;
  if (queue.length === 1) return queue[0] ?? null;
  return [...queue].sort(compareActiveTurns)[0] ?? null;
}

/** Derives backward-compatible single-slot map from the multi-slot queue map. */
export function derivePrimaryActiveTurnsMap(
  queueMap: ActiveBotTurnQueueMap,
): PrimaryActiveBotTurnsMap {
  const out: PrimaryActiveBotTurnsMap = {};
  for (const [threadId, queue] of Object.entries(queueMap)) {
    const primary = selectPrimaryActiveBotTurn(queue);
    if (primary) {
      out[threadId] = primary;
    }
  }
  return out;
}

/** Reads the ordered turn queue for a thread, falling back cleanly to the legacy single-slot map. */
export function resolveThreadTurnQueue(
  threadId: string | null | undefined,
  queueMap?: ActiveBotTurnQueueMap | null,
  legacyMap?: Record<string, ActiveBotTurnSnapshot> | null,
): ActiveBotTurnSnapshot[] {
  const normalized = typeof threadId === "string" ? threadId.trim() : "";
  if (!normalized) return [];
  const multi = queueMap?.[normalized];
  if (multi && multi.length > 0) {
    return [...multi].sort(compareActiveTurns);
  }
  const single = legacyMap?.[normalized];
  if (single && (single.status === "queued" || single.status === "running")) {
    return [single];
  }
  return [];
}

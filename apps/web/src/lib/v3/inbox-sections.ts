import { useSyncExternalStore } from "react";
import {
  INBOX_GLOBAL_SCOPE_KEY,
  normalizeInboxReadItemKey,
  type DirectorDailyDigest,
  type InboxReadState,
  type OrgInboxMessageItem,
  type WorkItem,
} from "@gamestudio/protocol";
import {
  stripRepeatedIdPrefix,
  type NeedsYouItem,
  type NeedsYouOption,
  type NeedsYouProposalMeta,
  type NeedsYouSource,
} from "./needs-you";

export { normalizeInboxReadItemKey };

export const INBOX_UNDO_WINDOW_MS = 2500;
export const INBOX_SNOOZE_STORAGE_KEY = "gamestudio_v2_inbox_snoozed_v1";
export const INBOX_READ_STORAGE_KEY = "gamestudio_v2_inbox_read_v1";
const MAX_SNOOZED_IDS = 200;
const MAX_READ_RECORDS = 300;

export type InboxSectionId = "needs_me" | "updates" | "alerts";
export type InboxScope = "all" | "current_project";
export type InboxSortMode = "newest" | "priority";

export type InboxContextTarget =
  | { kind: "work_item"; projectId: string; itemId: string; title?: string }
  | { kind: "task_report"; projectId: string; taskId: string; title?: string }
  | { kind: "worker_session"; projectId: string; jobId: string; title?: string }
  | { kind: "file_diff"; projectId: string; taskId: string; filePath: string; title?: string }
  | { kind: "game_preview"; projectId: string; title?: string }
  | { kind: "project_overview"; projectId: string; title?: string }
  | { kind: "org_thread"; projectId: string; threadId: string; title?: string }
  | { kind: "needs_you_queue"; projectId?: string | null; title?: string };

export interface InboxBoardTaskLike {
  id: string;
  projectId: string;
  projectName?: string | null;
  title: string;
  roleLabel?: string | null;
  status: string;
  livePhase?: string | null;
  liveToolTitle?: string | null;
  reportSummary?: string | null;
  resultSummary?: string | null;
  lastError?: string | null;
  previewUrl?: string | null;
  hasReport?: boolean;
  entryKind?: string | null;
  workItemId?: string | null;
  workItemNumber?: number | null;
  blockedReason?: string | null;
  priority?: string | null;
  assigneeDisplayName?: string | null;
  ownerDisplayName?: string | null;
  updatedAt?: number;
  createdAt?: number;
  finishedAt?: number | null;
}

/** @deprecated Use InboxBoardTaskLike; retained for caller compatibility. */
export type InboxRunningJobLike = InboxBoardTaskLike;

export interface InboxRecentReportLike {
  taskId: string;
  projectId: string;
  projectName?: string | null;
  title: string;
  roleLabel?: string | null;
  status?: string | null;
  workItemId?: string | null;
  workItemNumber?: number | null;
  executiveSummary?: string | null;
  previewUrl?: string | null;
  changedFiles?: ReadonlyArray<string> | null;
  completenessScore?: number | null;
  completenessTotal?: number | null;
  updatedAt?: number;
  finishedAt?: number | null;
}

export type InboxSourceKind =
  | NeedsYouSource
  | "recent_report"
  | "completed_task"
  | "director_digest"
  | "failed_task"
  | "waiting_work_item";

export interface TurnBasedInboxItem {
  id: string;
  section: InboxSectionId;
  rawEntityId: string;
  sourceKind: InboxSourceKind;
  sourceLabel: string;
  projectId: string | null;
  projectName: string;
  itemKey: string | null;
  title: string;
  summary: string;
  priority?: string | null;
  timestamp: number;
  isSnoozed?: boolean;
  isRead?: boolean;
  readAt?: number;
  readActionLabel?: string | null;
  canUndoAction?: boolean;
  options?: NeedsYouOption[];
  respond?: NeedsYouItem["respond"];
  contextTarget: InboxContextTarget;
  diffTarget?: InboxContextTarget;
  previewTarget?: InboxContextTarget;
  deliveryVersion?: number;
  // Rich inline context fields
  workItemId?: string | null;
  taskId?: string | null;
  threadId?: string | null;
  dispatchMessageId?: string | null;
  authorName?: string | null;
  authorAvatarPresetId?: string | null;
  question?: string | null;
  bodyMd?: string | null;
  blockedReason?: string | null;
  lastError?: string | null;
  stageLabel?: string | null;
  artifactIds?: string[];
  suggestedOptions?: string[];
  mergeConflictBrief?: Record<string, unknown> | null;
  conflictingFiles?: string[];
  proposalMeta?: NeedsYouProposalMeta | null;
  digestPayload?: DirectorDailyDigest | null;
  changedFiles?: string[];
  completenessScore?: number | null;
  completenessTotal?: number | null;
}

export interface InboxReadRecord {
  id: string;
  section: InboxSectionId;
  sourceKind: InboxSourceKind;
  sourceLabel: string;
  rawEntityId: string;
  projectId: string | null;
  projectName: string;
  itemKey: string | null;
  title: string;
  summary: string;
  bodyMd?: string | null;
  readAt: number;
  actionLabel?: string | null;
  workItemId?: string | null;
  taskId?: string | null;
  threadId?: string | null;
  authorName?: string | null;
  question?: string | null;
  blockedReason?: string | null;
  stageLabel?: string | null;
  contextTarget: InboxContextTarget;
  diffTarget?: InboxContextTarget;
  previewTarget?: InboxContextTarget;
  digestPayload?: DirectorDailyDigest | null;
}

export interface TurnBasedInboxSections {
  needs_me: TurnBasedInboxItem[];
  updates: TurnBasedInboxItem[];
  alerts: TurnBasedInboxItem[];
}

export interface BuildTurnBasedInboxInput {
  needsYouItems?: ReadonlyArray<NeedsYouItem>;
  boardTasks?: ReadonlyArray<InboxBoardTaskLike>;
  /** @deprecated Alias for boardTasks; in_progress/running/queued entries are strictly excluded. */
  runningJobs?: ReadonlyArray<InboxBoardTaskLike>;
  assignedToMeItems?: ReadonlyArray<WorkItem>;
  waitingWorkItems?: ReadonlyArray<WorkItem>;
  recentReports?: ReadonlyArray<InboxRecentReportLike>;
  directorDigests?: ReadonlyArray<OrgInboxMessageItem>;
  projectNameById?: ReadonlyMap<string, string> | Record<string, string>;
  snoozedIds?: ReadonlyArray<string> | ReadonlySet<string>;
  hiddenPendingIds?: ReadonlyArray<string> | ReadonlySet<string>;
  readIds?: ReadonlyArray<string> | ReadonlySet<string>;
  readState?: InboxReadState | null;
  sortMode?: InboxSortMode;
}

/**
 * Actionable decision/blocker items that require explicit human action.
 * Per Owner decision (Option A), "Mark all read" never hides or marks these read.
 */
export const ACTIONABLE_INBOX_SOURCE_KINDS: ReadonlySet<InboxSourceKind> = new Set([
  "dispatch_decision",
  "work_item",
  "gate",
  "org_proposal",
  "evolution",
  "blocker",
]);

export function isInboxItemMarkAllReadable(
  item: Pick<TurnBasedInboxItem, "sourceKind">,
): boolean {
  return !ACTIONABLE_INBOX_SOURCE_KINDS.has(item.sourceKind);
}

/**
 * Evaluates server-persisted read watermark + per-item read/unread overrides
 * for non-actionable inbox items. Returns `"read"`, `"unread"`, or `null`.
 */
export function resolveServerItemReadState(
  item: { id: string; projectId?: string | null; timestamp?: number },
  readState?: InboxReadState | null,
): "read" | "unread" | null {
  if (!readState) return null;
  const canonicalKey = normalizeInboxReadItemKey(item.id);
  const override =
    readState.itemOverrides[canonicalKey] ?? readState.itemOverrides[item.id];
  const globalWm = readState.watermarkByScope[INBOX_GLOBAL_SCOPE_KEY] ?? 0;
  const projectWm =
    item.projectId && item.projectId.trim().length > 0
      ? (readState.watermarkByScope[item.projectId] ?? 0)
      : 0;
  const effectiveWm = Math.max(globalWm, projectWm);

  if (override) {
    if (override.state === "read") return "read";
    if (effectiveWm === 0 || override.updatedAt > effectiveWm) {
      return "unread";
    }
    return "read";
  }

  const ts = item.timestamp ?? 0;
  if (effectiveWm > 0 && ts <= effectiveWm) {
    return "read";
  }
  return null;
}

export const NEEDS_YOU_SOURCE_LABELS: Record<NeedsYouSource, string> = {
  work_item: "工单拍板",
  dispatch_decision: "调度决策",
  org_message: "协作提醒",
  org_proposal: "成员提议",
  evolution: "自进化",
  gate: "门禁审批",
  blocker: "阻塞排障",
};

const ACTIVE_RUNNING_STATUS_SET = new Set([
  "queued",
  "starting",
  "running",
  "in_progress",
  "planning",
]);
const EXCLUDED_REPORT_STATUS_SET = new Set([
  ...ACTIVE_RUNNING_STATUS_SET,
  "stopped",
  "canceled",
]);
const FAILED_STATUS_SET = new Set(["failed", "error"]);
const WAITING_WORK_ITEM_STATUS_SET = new Set(["waiting", "blocked"]);

const PRIORITY_RANK: Record<string, number> = {
  p0: 0,
  urgent: 0,
  p1: 1,
  high: 1,
  p2: 2,
  medium: 2,
  p3: 3,
  low: 3,
};

// ---------------- Snoozed IDs Registry ----------------

let snoozeInitialized = false;
let snoozeIdsState: string[] = [];
const snoozeListeners = new Set<() => void>();

function safeReadSnoozed(): string[] {
  try {
    if (typeof window === "undefined" || !window.localStorage) return [];
    const raw = window.localStorage.getItem(INBOX_SNOOZE_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((entry): entry is string => typeof entry === "string" && entry.trim().length > 0)
      .slice(-MAX_SNOOZED_IDS);
  } catch {
    return [];
  }
}

function safeWriteSnoozed(ids: string[]): void {
  try {
    if (typeof window === "undefined" || !window.localStorage) return;
    window.localStorage.setItem(INBOX_SNOOZE_STORAGE_KEY, JSON.stringify(ids));
  } catch {
    // ignore storage quota / privacy mode errors
  }
}

function ensureSnoozeInitialized(): void {
  if (snoozeInitialized) return;
  snoozeInitialized = true;
  snoozeIdsState = safeReadSnoozed();
}

function emitSnooze(next: string[]): void {
  snoozeIdsState = next;
  safeWriteSnoozed(next);
  for (const listener of snoozeListeners) {
    listener();
  }
}

export function readSnoozedInboxIds(): string[] {
  ensureSnoozeInitialized();
  return snoozeIdsState;
}

export function subscribeSnoozedInboxIds(listener: () => void): () => void {
  ensureSnoozeInitialized();
  snoozeListeners.add(listener);
  return () => {
    snoozeListeners.delete(listener);
  };
}

export function useSnoozedInboxIds(): string[] {
  return useSyncExternalStore(
    subscribeSnoozedInboxIds,
    readSnoozedInboxIds,
    readSnoozedInboxIds,
  );
}

export function snoozeInboxItem(id: string): void {
  ensureSnoozeInitialized();
  const normalized = id.trim();
  if (!normalized || snoozeIdsState.includes(normalized)) return;
  emitSnooze([...snoozeIdsState, normalized].slice(-MAX_SNOOZED_IDS));
}

export function unsnoozeInboxItem(id: string): void {
  ensureSnoozeInitialized();
  const normalized = id.trim();
  if (!normalized || !snoozeIdsState.includes(normalized)) return;
  emitSnooze(snoozeIdsState.filter((entry) => entry !== normalized));
}

export function resetSnoozedInboxIdsForTests(): void {
  snoozeInitialized = true;
  snoozeIdsState = [];
  safeWriteSnoozed([]);
  for (const listener of snoozeListeners) {
    listener();
  }
  resetPendingHiddenInboxIdsForTests();
  resetInboxReadRecordsForTests();
}

// ---------------- Pending Hidden IDs Registry (2.5s Respond Undo) ----------------

let pendingHiddenIdsState: string[] = [];
const pendingHiddenListeners = new Set<() => void>();

function emitPendingHidden(next: string[]): void {
  pendingHiddenIdsState = next;
  for (const listener of pendingHiddenListeners) {
    listener();
  }
}

export function readPendingHiddenInboxIds(): string[] {
  return pendingHiddenIdsState;
}

export function subscribePendingHiddenInboxIds(listener: () => void): () => void {
  pendingHiddenListeners.add(listener);
  return () => {
    pendingHiddenListeners.delete(listener);
  };
}

export function usePendingHiddenInboxIds(): string[] {
  return useSyncExternalStore(
    subscribePendingHiddenInboxIds,
    readPendingHiddenInboxIds,
    readPendingHiddenInboxIds,
  );
}

export function addPendingHiddenInboxId(id: string): void {
  const normalized = id.trim();
  if (!normalized || pendingHiddenIdsState.includes(normalized)) return;
  emitPendingHidden([...pendingHiddenIdsState, normalized].slice(-MAX_SNOOZED_IDS));
}

export function removePendingHiddenInboxId(id: string): void {
  const normalized = id.trim();
  if (!normalized || !pendingHiddenIdsState.includes(normalized)) return;
  emitPendingHidden(pendingHiddenIdsState.filter((entry) => entry !== normalized));
}

export function resetPendingHiddenInboxIdsForTests(): void {
  if (pendingHiddenIdsState.length === 0) return;
  emitPendingHidden([]);
}

// ---------------- Persistent Read Records Registry (Inbox Zero) ----------------

let readInitialized = false;
let readRecordsState: InboxReadRecord[] = [];
let readIdsState: string[] = [];
const readListeners = new Set<() => void>();

function safeReadRecords(): InboxReadRecord[] {
  try {
    if (typeof window === "undefined" || !window.localStorage) return [];
    const raw = window.localStorage.getItem(INBOX_READ_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (entry): entry is InboxReadRecord =>
          Boolean(entry) &&
          typeof entry === "object" &&
          typeof (entry as InboxReadRecord).id === "string" &&
          (entry as InboxReadRecord).id.trim().length > 0 &&
          typeof (entry as InboxReadRecord).title === "string",
      )
      .slice(0, MAX_READ_RECORDS);
  } catch {
    return [];
  }
}

function safeWriteReadRecords(records: InboxReadRecord[]): void {
  try {
    if (typeof window === "undefined" || !window.localStorage) return;
    window.localStorage.setItem(INBOX_READ_STORAGE_KEY, JSON.stringify(records));
  } catch {
    // ignore storage quota / privacy mode errors
  }
}

function ensureReadInitialized(): void {
  if (readInitialized) return;
  readInitialized = true;
  readRecordsState = safeReadRecords();
  readIdsState = readRecordsState.map((r) => r.id);
}

function emitReadRecords(next: InboxReadRecord[]): void {
  const capped = next.slice(0, MAX_READ_RECORDS);
  readRecordsState = capped;
  readIdsState = capped.map((r) => r.id);
  safeWriteReadRecords(capped);
  for (const listener of readListeners) {
    listener();
  }
}

export function readInboxReadRecords(): InboxReadRecord[] {
  ensureReadInitialized();
  return readRecordsState;
}

export function readInboxReadIds(): string[] {
  ensureReadInitialized();
  return readIdsState;
}

export function subscribeInboxReadRecords(listener: () => void): () => void {
  ensureReadInitialized();
  readListeners.add(listener);
  return () => {
    readListeners.delete(listener);
  };
}

export function useInboxReadRecords(): InboxReadRecord[] {
  return useSyncExternalStore(
    subscribeInboxReadRecords,
    readInboxReadRecords,
    readInboxReadRecords,
  );
}

export function useInboxReadIds(): string[] {
  return useSyncExternalStore(
    subscribeInboxReadRecords,
    readInboxReadIds,
    readInboxReadIds,
  );
}

export function toInboxReadRecord(
  item: TurnBasedInboxItem,
  actionLabel = "已读",
  readAt = Date.now(),
): InboxReadRecord {
  return {
    id: item.id,
    section: item.section,
    sourceKind: item.sourceKind,
    sourceLabel: item.sourceLabel,
    rawEntityId: item.rawEntityId,
    projectId: item.projectId,
    projectName: item.projectName,
    itemKey: item.itemKey,
    title: item.title,
    summary: item.summary,
    bodyMd: item.bodyMd ?? null,
    readAt,
    actionLabel,
    workItemId: item.workItemId ?? null,
    taskId: item.taskId ?? null,
    threadId: item.threadId ?? null,
    authorName: item.authorName ?? null,
    question: item.question ?? null,
    blockedReason: item.blockedReason ?? null,
    stageLabel: item.stageLabel ?? null,
    contextTarget: item.contextTarget,
    diffTarget: item.diffTarget,
    previewTarget: item.previewTarget,
    digestPayload: item.digestPayload ?? null,
  };
}

export function markInboxItemRead(record: InboxReadRecord): void {
  ensureReadInitialized();
  const normalizedId = record.id.trim();
  if (!normalizedId) return;
  const normalized: InboxReadRecord = { ...record, id: normalizedId };
  const next = [normalized, ...readRecordsState.filter((r) => r.id !== normalizedId)];
  emitReadRecords(next);
}

export function markInboxItemsRead(records: ReadonlyArray<InboxReadRecord>): void {
  ensureReadInitialized();
  if (records.length === 0) return;
  const incomingIds = new Set<string>();
  const dedupedIncoming: InboxReadRecord[] = [];
  for (const rec of records) {
    const nid = rec.id.trim();
    if (!nid || incomingIds.has(nid)) continue;
    incomingIds.add(nid);
    dedupedIncoming.push({ ...rec, id: nid });
  }
  if (dedupedIncoming.length === 0) return;
  const next = [
    ...dedupedIncoming,
    ...readRecordsState.filter((r) => !incomingIds.has(r.id)),
  ];
  emitReadRecords(next);
}

export function unmarkInboxItemRead(id: string): void {
  ensureReadInitialized();
  const normalized = id.trim();
  if (!normalized) return;
  const canonical = normalizeInboxReadItemKey(normalized);
  const next = readRecordsState.filter(
    (r) => r.id !== normalized && normalizeInboxReadItemKey(r.id) !== canonical,
  );
  if (next.length === readRecordsState.length) return;
  emitReadRecords(next);
}

export function unmarkInboxItemsRead(ids: ReadonlyArray<string>): void {
  ensureReadInitialized();
  if (ids.length === 0) return;
  const removeSet = new Set(ids.map((id) => id.trim()).filter(Boolean));
  if (removeSet.size === 0) return;
  const canonicalRemoveSet = new Set(
    Array.from(removeSet, (id) => normalizeInboxReadItemKey(id)),
  );
  const next = readRecordsState.filter(
    (r) =>
      !removeSet.has(r.id) &&
      !canonicalRemoveSet.has(normalizeInboxReadItemKey(r.id)),
  );
  if (next.length === readRecordsState.length) return;
  emitReadRecords(next);
}

export function resetInboxReadRecordsForTests(): void {
  readInitialized = true;
  if (readRecordsState.length === 0 && readIdsState.length === 0) {
    safeWriteReadRecords([]);
    return;
  }
  emitReadRecords([]);
}

// ---------------- Helpers ----------------

function toIdSet(input?: ReadonlyArray<string> | ReadonlySet<string>): ReadonlySet<string> {
  if (!input) return new Set();
  if (input instanceof Set) return input;
  return new Set(input);
}

function resolveProjectName(
  projectId: string | null | undefined,
  explicitName: string | null | undefined,
  lookup?: ReadonlyMap<string, string> | Record<string, string>,
): string {
  const trimmed = explicitName?.trim();
  if (trimmed && trimmed !== projectId) return trimmed;
  if (projectId && lookup) {
    if (lookup instanceof Map || typeof (lookup as ReadonlyMap<string, string>).get === "function") {
      const mapped = (lookup as ReadonlyMap<string, string>).get(projectId)?.trim();
      if (mapped) return mapped;
    } else {
      const mapped = (lookup as Record<string, string>)[projectId]?.trim();
      if (mapped) return mapped;
    }
  }
  if (trimmed) return trimmed;
  return projectId || "工作室通用";
}

function normalizeCanonicalNeedsYouId(item: NeedsYouItem): { id: string; rawEntityId: string } {
  const prefix = item.source === "dispatch_decision" ? "dispatch" : item.source;
  const base = item.rawEntityId?.trim() || stripRepeatedIdPrefix(prefix, item.id);
  const cleanRaw = stripRepeatedIdPrefix(prefix, base);
  return {
    id: `${prefix}:${cleanRaw}`,
    rawEntityId: cleanRaw,
  };
}

function buildNeedsYouContextTarget(item: NeedsYouItem, rawEntityId: string): InboxContextTarget {
  if (item.source === "work_item" && item.projectId) {
    return {
      kind: "work_item",
      projectId: item.projectId,
      itemId: rawEntityId,
      title: item.title,
    };
  }
  if (item.source === "org_message" && item.projectId && item.threadId) {
    return {
      kind: "org_thread",
      projectId: item.projectId,
      threadId: item.threadId,
      title: item.itemKey || item.title,
    };
  }
  if (item.source === "blocker" && item.projectId && item.taskId) {
    return {
      kind: "worker_session",
      projectId: item.projectId,
      jobId: item.taskId,
      title: item.title,
    };
  }
  if (item.projectId) {
    return {
      kind: "project_overview",
      projectId: item.projectId,
      title: item.projectName || item.title,
    };
  }
  return {
    kind: "needs_you_queue",
    projectId: null,
    title: "待我拍板",
  };
}

function formatPriorityRank(priority?: string | null): number {
  if (!priority) return 4;
  return PRIORITY_RANK[priority.trim().toLowerCase()] ?? 4;
}

function sortItems(items: TurnBasedInboxItem[], sortMode: InboxSortMode): TurnBasedInboxItem[] {
  return [...items].sort((a, b) => {
    if (sortMode === "priority") {
      const pa = formatPriorityRank(a.priority);
      const pb = formatPriorityRank(b.priority);
      if (pa !== pb) return pa - pb;
    }
    if (b.timestamp !== a.timestamp) {
      return b.timestamp - a.timestamp;
    }
    return a.id.localeCompare(b.id);
  });
}

function formatWorkItemKey(item: Pick<WorkItem, "number">): string | null {
  return typeof item.number === "number" && Number.isFinite(item.number)
    ? `WI-${item.number}`
    : null;
}

function extractDigestPayload(rawPayload: unknown): DirectorDailyDigest | null {
  if (!rawPayload || typeof rawPayload !== "object") return null;
  const candidate = (rawPayload as { digest?: unknown }).digest;
  if (!candidate || typeof candidate !== "object") return null;
  const d = candidate as Partial<DirectorDailyDigest>;
  if (typeof d.projectId === "string" && Array.isArray(d.completed)) {
    return d as DirectorDailyDigest;
  }
  return null;
}

export function normalizeWorkItemTitlePrefix(raw: string): string {
  return raw.replace(/^#(\d+)(?=\s|$)/, "WI-$1");
}

export function stripInlineMarkdownPreview(raw: string): string {
  return raw
    .replace(/\bitem:(\d+)\b/g, "WI-$1")
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/__([^_]+)__/g, "$1")
    .replace(/(^|[^\*])\*([^*\n]+)\*/g, "$1$2")
    .replace(/(^|[^_])_([^_\n]+)_/g, "$1$2")
    .replace(/^\s*(?:#{1,6}|[-*+]|>)\s+/gm, "")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeReportDedupTitleKey(
  projectId: string | null | undefined,
  title: string,
): string {
  const stripped = normalizeWorkItemTitlePrefix(title)
    .replace(/^WI-\d+\s*/i, "")
    .trim()
    .toLowerCase();
  return stripped ? `${projectId ?? ""}::${stripped}` : "";
}

/**
 * Computes the next selected inbox item after removing one or more IDs (mark read / resolve / snooze).
 * Picks the next remaining item after the current index, falling back to the previous remaining item, else null.
 */
export function computeNextSelectedInboxId(
  orderedIds: ReadonlyArray<string>,
  removedIds: ReadonlySet<string>,
  currentSelectedId: string | null,
): string | null {
  const remaining = orderedIds.filter((id) => !removedIds.has(id));
  if (remaining.length === 0) return null;
  if (!currentSelectedId) return remaining[0] ?? null;
  const idx = orderedIds.indexOf(currentSelectedId);
  if (idx < 0) return remaining[0] ?? null;
  for (let i = idx + 1; i < orderedIds.length; i += 1) {
    const candidate = orderedIds[i]!;
    if (!removedIds.has(candidate)) return candidate;
  }
  for (let i = idx - 1; i >= 0; i -= 1) {
    const candidate = orderedIds[i]!;
    if (!removedIds.has(candidate)) return candidate;
  }
  return null;
}

/**
 * Pure Turn-Based 3-section inbox classifier (Inbox Zero):
 * - `needs_me` (待我拍板): Actionable NeedsYou items (excluding blockers, snoozed, hidden, and read).
 * - `updates` (已完成交付): Completed task reports, done board tasks (deduped), and unread director digests.
 * - `alerts` (异常提醒): Blockers, failed/error tasks & reports, waiting/blocked work items, and snoozed items.
 * Note: `in_progress` / `running` / `starting` / `queued` items are strictly excluded from the Inbox.
 */
export function buildTurnBasedInbox(input: BuildTurnBasedInboxInput = {}): TurnBasedInboxSections {
  const sortMode = input.sortMode ?? "newest";
  const snoozedSet = toIdSet(input.snoozedIds);
  const hiddenSet = toIdSet(input.hiddenPendingIds);
  const readSet = toIdSet(input.readIds);
  const readCanonicalSet = new Set<string>();
  for (const rid of readSet) {
    readCanonicalSet.add(rid);
    readCanonicalSet.add(normalizeInboxReadItemKey(rid));
  }
  const projectLookup = input.projectNameById;

  const isActionableHidden = (id: string, altId?: string) =>
    hiddenSet.has(id) || (altId ? hiddenSet.has(altId) : false);

  const isReadableItemSuppressed = (
    id: string,
    projectId: string | null | undefined,
    timestamp: number,
    altId?: string,
  ) => {
    if (isActionableHidden(id, altId)) return true;
    const canonical = normalizeInboxReadItemKey(id);
    const canonicalAlt = altId ? normalizeInboxReadItemKey(altId) : null;
    if (
      readCanonicalSet.has(id) ||
      readCanonicalSet.has(canonical) ||
      (altId ? readCanonicalSet.has(altId) : false) ||
      (canonicalAlt ? readCanonicalSet.has(canonicalAlt) : false)
    ) {
      return true;
    }
    const serverState = resolveServerItemReadState(
      { id, projectId, timestamp },
      input.readState,
    );
    return serverState === "read";
  };

  const needsMe: TurnBasedInboxItem[] = [];
  const updates: TurnBasedInboxItem[] = [];
  const alerts: TurnBasedInboxItem[] = [];

  const seenNeedsYouIds = new Set<string>();
  const seenWorkItemIds = new Set<string>();
  const seenReportTaskIds = new Set<string>();
  const seenReportWorkItemIds = new Set<string>();
  const seenReportTitleKeys = new Set<string>();
  const seenDoneWorkItemIds = new Set<string>();
  const seenDoneTitleKeys = new Set<string>();
  const seenAlertIds = new Set<string>();
  const seenUpdateIds = new Set<string>();

  for (const item of input.needsYouItems ?? []) {
    const { id, rawEntityId } = normalizeCanonicalNeedsYouId(item);
    if (seenNeedsYouIds.has(id) || seenNeedsYouIds.has(item.id)) continue;
    seenNeedsYouIds.add(id);
    seenNeedsYouIds.add(item.id);
    if (item.source === "work_item") {
      seenWorkItemIds.add(rawEntityId);
    }
    const suppressed = ACTIONABLE_INBOX_SOURCE_KINDS.has(item.source)
      ? isActionableHidden(id, item.id)
      : isReadableItemSuppressed(id, item.projectId, item.createdAt ?? 0, item.id);
    if (suppressed) {
      continue;
    }

    const isSnoozed = snoozedSet.has(id) || snoozedSet.has(item.id);
    const isBlocker = item.source === "blocker";
    const section: InboxSectionId = isBlocker || isSnoozed ? "alerts" : "needs_me";

    const entry: TurnBasedInboxItem = {
      id,
      section,
      rawEntityId,
      sourceKind: item.source,
      sourceLabel: NEEDS_YOU_SOURCE_LABELS[item.source],
      projectId: item.projectId,
      projectName: resolveProjectName(item.projectId, item.projectName, projectLookup),
      itemKey: item.itemKey ?? null,
      title: normalizeWorkItemTitlePrefix(item.title),
      summary: item.summary || item.rationale || "",
      priority: item.priority ?? null,
      timestamp: item.createdAt ?? 0,
      isSnoozed,
      canUndoAction: !isBlocker,
      options: item.options,
      respond: item.respond,
      contextTarget: buildNeedsYouContextTarget(item, rawEntityId),
      workItemId: item.workItemId ?? (item.source === "work_item" ? rawEntityId : null),
      taskId: item.taskId ?? null,
      threadId: item.threadId ?? null,
      dispatchMessageId: item.dispatchMessageId ?? null,
      authorName: item.authorName ?? null,
      authorAvatarPresetId: item.avatarPresetId ?? null,
      question: item.question ?? item.rationale ?? null,
      bodyMd: item.bodyMd ?? null,
      blockedReason: item.blockedReason ?? (isBlocker ? item.summary : null),
      stageLabel: item.stageLabel ?? null,
      artifactIds: item.artifactIds,
      suggestedOptions: item.suggestedOptions,
      mergeConflictBrief: item.mergeConflictBrief ?? null,
      conflictingFiles: item.conflictingFiles,
      proposalMeta: item.proposalMeta ?? null,
    };

    if (section === "alerts") {
      seenAlertIds.add(id);
      alerts.push(entry);
    } else {
      needsMe.push(entry);
    }
  }

  for (const report of input.recentReports ?? []) {
    const rawTaskId = stripRepeatedIdPrefix("report", report.taskId);
    const normalizedStatus = (report.status ?? "done").trim().toLowerCase();
    if (EXCLUDED_REPORT_STATUS_SET.has(normalizedStatus)) {
      continue;
    }

    seenReportTaskIds.add(rawTaskId);
    if (report.workItemId) {
      seenReportWorkItemIds.add(stripRepeatedIdPrefix("work_item", report.workItemId));
    }
    const reportTitleKey = normalizeReportDedupTitleKey(report.projectId, report.title);
    if (reportTitleKey) {
      seenReportTitleKeys.add(reportTitleKey);
    }

    const reportTs = report.finishedAt ?? report.updatedAt ?? 0;

    if (FAILED_STATUS_SET.has(normalizedStatus)) {
      const alertId = `failed_task:${rawTaskId}`;
      if (
        seenAlertIds.has(alertId) ||
        isReadableItemSuppressed(alertId, report.projectId, reportTs, `report:${rawTaskId}`)
      ) {
        continue;
      }
      seenAlertIds.add(alertId);
      alerts.push({
        id: alertId,
        section: "alerts",
        rawEntityId: rawTaskId,
        sourceKind: "failed_task",
        sourceLabel: "执行失败",
        projectId: report.projectId,
        projectName: resolveProjectName(report.projectId, report.projectName, projectLookup),
        itemKey: report.roleLabel?.trim() || "异常",
        title: normalizeWorkItemTitlePrefix(report.title),
        summary: report.executiveSummary?.trim() || "任务执行失败，请查看异常详情。",
        timestamp: reportTs,
        taskId: rawTaskId,
        workItemId: report.workItemId ?? null,
        contextTarget: {
          kind: "task_report",
          projectId: report.projectId,
          taskId: rawTaskId,
          title: report.title,
        },
      });
      continue;
    }

    const id = `report:${rawTaskId}`;
    if (
      seenUpdateIds.has(id) ||
      isReadableItemSuppressed(id, report.projectId, reportTs, `task_done:${rawTaskId}`)
    ) {
      continue;
    }
    seenUpdateIds.add(id);

    const firstChangedFile = report.changedFiles?.find((f) => typeof f === "string" && f.trim());
    updates.push({
      id,
      section: "updates",
      rawEntityId: rawTaskId,
      sourceKind: "recent_report",
      sourceLabel: "交付报告",
      projectId: report.projectId,
      projectName: resolveProjectName(report.projectId, report.projectName, projectLookup),
      itemKey:
        typeof report.workItemNumber === "number"
          ? `WI-${report.workItemNumber}`
          : report.roleLabel?.trim() || "报告",
      title: normalizeWorkItemTitlePrefix(report.title),
      summary: report.executiveSummary?.trim() || "交付报告已生成，点击原地查看完整报告。",
      timestamp: report.finishedAt ?? report.updatedAt ?? 0,
      taskId: rawTaskId,
      workItemId: report.workItemId ?? null,
      authorName: report.roleLabel?.trim() || null,
      changedFiles: report.changedFiles ? [...report.changedFiles] : undefined,
      completenessScore: report.completenessScore ?? null,
      completenessTotal: report.completenessTotal ?? null,
      contextTarget: {
        kind: "task_report",
        projectId: report.projectId,
        taskId: rawTaskId,
        title: report.title,
      },
      diffTarget: firstChangedFile
        ? {
            kind: "file_diff",
            projectId: report.projectId,
            taskId: rawTaskId,
            filePath: firstChangedFile,
            title: firstChangedFile,
          }
        : undefined,
      previewTarget: report.previewUrl
        ? {
            kind: "game_preview",
            projectId: report.projectId,
            title: `预览 · ${resolveProjectName(report.projectId, report.projectName, projectLookup)}`,
          }
        : undefined,
    });
  }

  const allBoardTasks = [
    ...(input.boardTasks ?? []),
    ...(input.runningJobs ?? []),
  ];
  const seenBoardTaskIds = new Set<string>();

  for (const job of allBoardTasks) {
    const rawJobId = stripRepeatedIdPrefix("running_job", job.id);
    if (seenBoardTaskIds.has(rawJobId)) continue;
    seenBoardTaskIds.add(rawJobId);

    const normalizedStatus = (job.status ?? "").trim().toLowerCase();
    // Strictly exclude in-progress / running / starting / queued / planning from Inbox
    if (ACTIVE_RUNNING_STATUS_SET.has(normalizedStatus)) {
      continue;
    }

    const rawWiId = job.workItemId
      ? stripRepeatedIdPrefix("work_item", job.workItemId)
      : job.entryKind === "work_item"
        ? stripRepeatedIdPrefix("work_item", rawJobId)
        : null;

    if (job.entryKind === "work_item" && rawWiId) {
      if (seenWorkItemIds.has(rawWiId)) continue;
      if (normalizedStatus === "needs_input" && job.blockedReason?.trim()) {
        const alertId = `waiting_wi:${rawWiId}`;
        const jobTs = job.updatedAt ?? job.createdAt ?? 0;
        if (
          seenAlertIds.has(alertId) ||
          isReadableItemSuppressed(alertId, job.projectId, jobTs)
        ) {
          continue;
        }
        seenWorkItemIds.add(rawWiId);
        seenAlertIds.add(alertId);
        alerts.push({
          id: alertId,
          section: "alerts",
          rawEntityId: rawWiId,
          sourceKind: "waiting_work_item",
          sourceLabel: "阻塞提醒",
          projectId: job.projectId,
          projectName: resolveProjectName(job.projectId, job.projectName, projectLookup),
          itemKey:
            typeof job.workItemNumber === "number"
              ? `WI-${job.workItemNumber}`
              : job.roleLabel?.trim() || null,
          title: normalizeWorkItemTitlePrefix(job.title),
          summary: job.blockedReason.trim(),
          blockedReason: job.blockedReason.trim(),
          priority: job.priority ?? null,
          timestamp: job.updatedAt ?? job.createdAt ?? 0,
          isSnoozed: false,
          workItemId: rawWiId,
          authorName: job.assigneeDisplayName ?? job.ownerDisplayName ?? null,
          contextTarget: {
            kind: "work_item",
            projectId: job.projectId,
            itemId: rawWiId,
            title: normalizeWorkItemTitlePrefix(job.title),
          },
        });
        continue;
      }
    }

    if (FAILED_STATUS_SET.has(normalizedStatus)) {
      const alertId = `failed_task:${rawJobId}`;
      const jobTs = job.finishedAt ?? job.updatedAt ?? job.createdAt ?? 0;
      if (
        seenAlertIds.has(alertId) ||
        isReadableItemSuppressed(alertId, job.projectId, jobTs)
      ) {
        continue;
      }
      seenAlertIds.add(alertId);
      const errText =
        job.lastError?.trim() ||
        job.blockedReason?.trim() ||
        job.resultSummary?.trim() ||
        "任务执行失败，请排查日志。";
      alerts.push({
        id: alertId,
        section: "alerts",
        rawEntityId: rawJobId,
        sourceKind: "failed_task",
        sourceLabel: "执行失败",
        projectId: job.projectId,
        projectName: resolveProjectName(job.projectId, job.projectName, projectLookup),
        itemKey:
          typeof job.workItemNumber === "number"
            ? `WI-${job.workItemNumber}`
            : job.roleLabel?.trim() || "异常",
        title: normalizeWorkItemTitlePrefix(job.title),
        summary: errText,
        lastError: job.lastError?.trim() || errText,
        blockedReason: job.blockedReason?.trim() || null,
        priority: job.priority ?? null,
        timestamp: job.finishedAt ?? job.updatedAt ?? job.createdAt ?? 0,
        taskId: rawJobId,
        workItemId: rawWiId,
        authorName: job.assigneeDisplayName ?? job.ownerDisplayName ?? job.roleLabel ?? null,
        contextTarget: rawWiId
          ? {
              kind: "work_item",
              projectId: job.projectId,
              itemId: rawWiId,
              title: normalizeWorkItemTitlePrefix(job.title),
            }
          : {
              kind: "worker_session",
              projectId: job.projectId,
              jobId: rawJobId,
              title: normalizeWorkItemTitlePrefix(job.title),
            },
      });
      continue;
    }

    if (normalizedStatus === "done") {
      if (seenReportTaskIds.has(rawJobId)) continue;
      if (rawWiId && seenReportWorkItemIds.has(rawWiId)) continue;
      const doneTitleKey = normalizeReportDedupTitleKey(job.projectId, job.title);
      if (doneTitleKey && seenReportTitleKeys.has(doneTitleKey)) continue;
      if (rawWiId && seenDoneWorkItemIds.has(rawWiId)) continue;
      if (doneTitleKey && seenDoneTitleKeys.has(doneTitleKey)) continue;
      const doneId = `task_done:${rawJobId}`;
      const doneTs = job.finishedAt ?? job.updatedAt ?? job.createdAt ?? 0;
      if (
        seenUpdateIds.has(doneId) ||
        isReadableItemSuppressed(doneId, job.projectId, doneTs, `report:${rawJobId}`)
      ) {
        continue;
      }
      seenUpdateIds.add(doneId);
      if (rawWiId) seenDoneWorkItemIds.add(rawWiId);
      if (doneTitleKey) seenDoneTitleKeys.add(doneTitleKey);
      updates.push({
        id: doneId,
        section: "updates",
        rawEntityId: rawJobId,
        sourceKind: "completed_task",
        sourceLabel: "已完成交付",
        projectId: job.projectId,
        projectName: resolveProjectName(job.projectId, job.projectName, projectLookup),
        itemKey:
          typeof job.workItemNumber === "number"
            ? `WI-${job.workItemNumber}`
            : job.roleLabel?.trim() || "交付",
        title: normalizeWorkItemTitlePrefix(job.title),
        summary:
          job.reportSummary?.trim() ||
          job.resultSummary?.trim() ||
          "任务已完成，点击查看交付详情。",
        priority: job.priority ?? null,
        timestamp: job.finishedAt ?? job.updatedAt ?? job.createdAt ?? 0,
        taskId: job.entryKind === "work_item" ? null : rawJobId,
        workItemId: rawWiId,
        authorName: job.assigneeDisplayName ?? job.ownerDisplayName ?? job.roleLabel ?? null,
        contextTarget:
          job.entryKind === "work_item" && rawWiId
            ? {
                kind: "work_item",
                projectId: job.projectId,
                itemId: rawWiId,
                title: normalizeWorkItemTitlePrefix(job.title),
              }
            : {
                kind: "task_report",
                projectId: job.projectId,
                taskId: rawJobId,
                title: normalizeWorkItemTitlePrefix(job.title),
              },
        previewTarget: job.previewUrl
          ? {
              kind: "game_preview",
              projectId: job.projectId,
              title: `预览 · ${resolveProjectName(job.projectId, job.projectName, projectLookup)}`,
            }
          : undefined,
      });
    }
  }

  const allWorkItems = [
    ...(input.assignedToMeItems ?? []),
    ...(input.waitingWorkItems ?? []),
  ];

  for (const wi of allWorkItems) {
    const rawId = stripRepeatedIdPrefix("work_item", wi.id);
    if (seenWorkItemIds.has(rawId)) continue;
    // Strictly skip in_progress work items
    if (WAITING_WORK_ITEM_STATUS_SET.has(wi.status)) {
      const alertId = `waiting_wi:${rawId}`;
      const wiTs = wi.updatedAt ?? wi.createdAt ?? 0;
      if (
        seenAlertIds.has(alertId) ||
        isReadableItemSuppressed(alertId, wi.projectId, wiTs)
      ) {
        continue;
      }
      seenWorkItemIds.add(rawId);
      seenAlertIds.add(alertId);
      alerts.push({
        id: alertId,
        section: "alerts",
        rawEntityId: rawId,
        sourceKind: "waiting_work_item",
        sourceLabel: wi.status === "blocked" ? "阻塞提醒" : "等待前置",
        projectId: wi.projectId,
        projectName: resolveProjectName(wi.projectId, null, projectLookup),
        itemKey: formatWorkItemKey(wi),
        title: normalizeWorkItemTitlePrefix(wi.title),
        summary:
          wi.blockedReason?.trim() ||
          wi.descriptionMd?.trim().slice(0, 120) ||
          (wi.status === "blocked" ? "受阻，等待前置处理" : "等待外部依赖确认"),
        blockedReason: wi.blockedReason?.trim() || null,
        bodyMd: wi.descriptionMd?.trim() || null,
        priority: wi.priority ?? null,
        timestamp: wi.updatedAt ?? wi.createdAt ?? 0,
        isSnoozed: false,
        workItemId: rawId,
        authorName: wi.assignee?.displayName ?? wi.owner?.displayName ?? null,
        contextTarget: {
          kind: "work_item",
          projectId: wi.projectId,
          itemId: rawId,
          title: normalizeWorkItemTitlePrefix(wi.title),
        },
      });
    }
  }

  for (const digest of input.directorDigests ?? []) {
    if (digest.delivery.status && digest.delivery.status !== "unread") {
      continue;
    }
    const msgId = stripRepeatedIdPrefix(
      "digest",
      digest.delivery.messageId || digest.message.id || digest.delivery.id,
    );
    const id = `digest:${msgId}`;
    const digTs = digest.message.createdAt ?? 0;
    if (
      seenUpdateIds.has(id) ||
      isReadableItemSuppressed(id, digest.delivery.projectId, digTs)
    ) {
      continue;
    }
    seenUpdateIds.add(id);

    updates.push({
      id,
      section: "updates",
      rawEntityId: msgId,
      sourceKind: "director_digest",
      sourceLabel: "主管简报",
      projectId: digest.delivery.projectId,
      projectName: resolveProjectName(
        digest.delivery.projectId,
        digest.projectName,
        projectLookup,
      ),
      itemKey: digest.threadTitle?.trim() || "日报",
      title: digest.message.subject?.trim() || "每日项目简报",
      summary: (digest.message.bodyMd ?? "").trim().slice(0, 140),
      bodyMd: digest.message.bodyMd ?? "",
      authorName: digest.message.authorDisplayName ?? "项目总管",
      threadId: digest.delivery.threadId ?? digest.message.threadId ?? null,
      timestamp: digest.message.createdAt ?? 0,
      deliveryVersion: digest.delivery.version,
      digestPayload: extractDigestPayload(digest.message.payload),
      contextTarget: {
        kind: "project_overview",
        projectId: digest.delivery.projectId,
        title: digest.message.subject?.trim() || "简报详情",
      },
    });
  }

  const activeAlerts = sortItems(
    alerts.filter((entry) => !entry.isSnoozed),
    sortMode,
  );
  const snoozedAlerts = sortItems(
    alerts.filter((entry) => entry.isSnoozed),
    sortMode,
  );

  return {
    needs_me: sortItems(needsMe, sortMode),
    updates: sortItems(updates, "newest"),
    alerts: [...activeAlerts, ...snoozedAlerts],
  };
}

export function buildReadHistoryItems(input: {
  localRecords?: ReadonlyArray<InboxReadRecord>;
  serverReadDeliveries?: ReadonlyArray<OrgInboxMessageItem>;
  serverReadDigests?: ReadonlyArray<OrgInboxMessageItem>;
  serverReadReports?: ReadonlyArray<InboxRecentReportLike>;
  serverReadBoardTasks?: ReadonlyArray<InboxBoardTaskLike>;
  readState?: InboxReadState | null;
  projectNameById?: ReadonlyMap<string, string> | Record<string, string>;
}): TurnBasedInboxItem[] {
  const byId = new Map<string, TurnBasedInboxItem>();
  const seenCanonicalKeys = new Set<string>();

  const registerItem = (item: TurnBasedInboxItem) => {
    const canonical = normalizeInboxReadItemKey(item.id);
    if (byId.has(item.id) || seenCanonicalKeys.has(canonical)) return;
    seenCanonicalKeys.add(canonical);
    byId.set(item.id, item);
  };

  for (const rec of input.localRecords ?? []) {
    registerItem({
      id: rec.id,
      section: rec.section,
      rawEntityId: rec.rawEntityId,
      sourceKind: rec.sourceKind,
      sourceLabel: rec.sourceLabel,
      projectId: rec.projectId,
      projectName: resolveProjectName(rec.projectId, rec.projectName, input.projectNameById),
      itemKey: rec.itemKey,
      title: rec.title,
      summary: rec.summary,
      bodyMd: rec.bodyMd ?? null,
      timestamp: rec.readAt,
      isRead: true,
      readAt: rec.readAt,
      readActionLabel: rec.actionLabel ?? "已读",
      workItemId: rec.workItemId ?? null,
      taskId: rec.taskId ?? null,
      threadId: rec.threadId ?? null,
      authorName: rec.authorName ?? null,
      question: rec.question ?? null,
      blockedReason: rec.blockedReason ?? null,
      stageLabel: rec.stageLabel ?? null,
      contextTarget: rec.contextTarget,
      diffTarget: rec.diffTarget,
      previewTarget: rec.previewTarget,
      digestPayload: rec.digestPayload ?? null,
    });
  }

  const mergeServerOrgItem = (
    item: OrgInboxMessageItem,
    kind: "org_message" | "director_digest",
  ) => {
    if (item.delivery.status === "unread") return;
    const prefix = kind === "director_digest" ? "digest" : "org_message";
    const rawMsgId = stripRepeatedIdPrefix(
      prefix,
      item.delivery.messageId || item.message.id || item.delivery.id,
    );
    const id = `${prefix}:${rawMsgId}`;
    const readAt = item.delivery.readAt ?? item.delivery.actedAt ?? item.delivery.updatedAt ?? item.message.createdAt ?? 0;
    registerItem({
      id,
      section: kind === "director_digest" ? "updates" : "needs_me",
      rawEntityId: rawMsgId,
      sourceKind: kind,
      sourceLabel: kind === "director_digest" ? "主管简报" : "协作提醒",
      projectId: item.delivery.projectId,
      projectName: resolveProjectName(
        item.delivery.projectId,
        item.projectName,
        input.projectNameById,
      ),
      itemKey: item.threadTitle?.trim() || (kind === "director_digest" ? "日报" : "消息"),
      title: item.message.subject?.trim() || (kind === "director_digest" ? "每日项目简报" : "协作提醒"),
      summary: (item.message.bodyMd ?? "").trim().slice(0, 140),
      bodyMd: item.message.bodyMd ?? "",
      authorName: item.message.authorDisplayName ?? "团队成员",
      threadId: item.delivery.threadId ?? item.message.threadId ?? null,
      workItemId: item.message.workItemId ?? null,
      timestamp: readAt,
      isRead: true,
      readAt,
      readActionLabel: item.delivery.status === "acted" ? "已处理" : "已读",
      digestPayload: kind === "director_digest" ? extractDigestPayload(item.message.payload) : null,
      contextTarget:
        kind === "director_digest"
          ? {
              kind: "project_overview",
              projectId: item.delivery.projectId,
              title: item.message.subject?.trim() || "简报详情",
            }
          : {
              kind: "org_thread",
              projectId: item.delivery.projectId,
              threadId: item.delivery.threadId ?? item.message.threadId ?? "",
              title: item.threadTitle?.trim() || item.message.subject?.trim() || "协作消息",
            },
    });
  };

  for (const del of input.serverReadDeliveries ?? []) {
    mergeServerOrgItem(del, "org_message");
  }
  for (const dig of input.serverReadDigests ?? []) {
    mergeServerOrgItem(dig, "director_digest");
  }

  if (input.readState) {
    for (const report of input.serverReadReports ?? []) {
      const normalizedStatus = (report.status ?? "done").trim().toLowerCase();
      if (EXCLUDED_REPORT_STATUS_SET.has(normalizedStatus)) continue;
      const rawTaskId = stripRepeatedIdPrefix("report", report.taskId);
      const isFailed = FAILED_STATUS_SET.has(normalizedStatus);
      const id = isFailed ? `failed_task:${rawTaskId}` : `report:${rawTaskId}`;
      const ts = report.finishedAt ?? report.updatedAt ?? 0;
      if (resolveServerItemReadState({ id, projectId: report.projectId, timestamp: ts }, input.readState) !== "read") {
        continue;
      }
      registerItem({
        id,
        section: isFailed ? "alerts" : "updates",
        rawEntityId: rawTaskId,
        sourceKind: isFailed ? "failed_task" : "recent_report",
        sourceLabel: isFailed ? "执行失败" : "交付报告",
        projectId: report.projectId,
        projectName: resolveProjectName(report.projectId, report.projectName, input.projectNameById),
        itemKey:
          typeof report.workItemNumber === "number"
            ? `WI-${report.workItemNumber}`
            : report.roleLabel?.trim() || (isFailed ? "异常" : "报告"),
        title: normalizeWorkItemTitlePrefix(report.title),
        summary: report.executiveSummary?.trim() || (isFailed ? "任务执行失败。" : "交付报告已生成。"),
        timestamp: ts,
        isRead: true,
        readAt: ts,
        readActionLabel: "已读",
        taskId: rawTaskId,
        workItemId: report.workItemId ?? null,
        authorName: report.roleLabel?.trim() || null,
        contextTarget: {
          kind: "task_report",
          projectId: report.projectId,
          taskId: rawTaskId,
          title: report.title,
        },
      });
    }

    for (const job of input.serverReadBoardTasks ?? []) {
      const normalizedStatus = (job.status ?? "").trim().toLowerCase();
      if (normalizedStatus !== "done" && !FAILED_STATUS_SET.has(normalizedStatus)) continue;
      const rawJobId = stripRepeatedIdPrefix("running_job", job.id);
      const isFailed = FAILED_STATUS_SET.has(normalizedStatus);
      const id = isFailed ? `failed_task:${rawJobId}` : `task_done:${rawJobId}`;
      const ts = job.finishedAt ?? job.updatedAt ?? job.createdAt ?? 0;
      if (resolveServerItemReadState({ id, projectId: job.projectId, timestamp: ts }, input.readState) !== "read") {
        continue;
      }
      registerItem({
        id,
        section: isFailed ? "alerts" : "updates",
        rawEntityId: rawJobId,
        sourceKind: isFailed ? "failed_task" : "completed_task",
        sourceLabel: isFailed ? "执行失败" : "已完成交付",
        projectId: job.projectId,
        projectName: resolveProjectName(job.projectId, job.projectName, input.projectNameById),
        itemKey:
          typeof job.workItemNumber === "number"
            ? `WI-${job.workItemNumber}`
            : job.roleLabel?.trim() || (isFailed ? "异常" : "交付"),
        title: normalizeWorkItemTitlePrefix(job.title),
        summary: job.reportSummary?.trim() || job.resultSummary?.trim() || "任务已完成。",
        timestamp: ts,
        isRead: true,
        readAt: ts,
        readActionLabel: "已读",
        taskId: job.entryKind === "work_item" ? null : rawJobId,
        workItemId: job.workItemId ?? null,
        contextTarget:
          job.entryKind === "work_item" && job.workItemId
            ? {
                kind: "work_item",
                projectId: job.projectId,
                itemId: stripRepeatedIdPrefix("work_item", job.workItemId),
                title: normalizeWorkItemTitlePrefix(job.title),
              }
            : {
                kind: "task_report",
                projectId: job.projectId,
                taskId: rawJobId,
                title: normalizeWorkItemTitlePrefix(job.title),
              },
      });
    }
  }

  return Array.from(byId.values()).sort((a, b) => {
    const ta = a.readAt ?? a.timestamp ?? 0;
    const tb = b.readAt ?? b.timestamp ?? 0;
    if (tb !== ta) return tb - ta;
    return a.id.localeCompare(b.id);
  });
}

export function filterTurnBasedInboxByScope(
  sections: TurnBasedInboxSections,
  scope: InboxScope,
  currentProjectId: string | null | undefined,
): TurnBasedInboxSections {
  if (scope === "all") return sections;
  const targetId = currentProjectId && currentProjectId !== "all" ? currentProjectId : null;
  if (!targetId) {
    return {
      needs_me: [],
      updates: [],
      alerts: [],
    };
  }
  const match = (item: TurnBasedInboxItem) => item.projectId === targetId;
  return {
    needs_me: sections.needs_me.filter(match),
    updates: sections.updates.filter(match),
    alerts: sections.alerts.filter(match),
  };
}

export function countTurnBasedInbox(sections: TurnBasedInboxSections): {
  needsMe: number;
  updates: number;
  alerts: number;
  total: number;
} {
  const needsMe = sections.needs_me.length;
  const updates = sections.updates.length;
  const alerts = sections.alerts.length;
  return {
    needsMe,
    updates,
    alerts,
    total: needsMe + updates + alerts,
  };
}

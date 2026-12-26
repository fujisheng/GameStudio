import { useSyncExternalStore } from "react";
import type { OrgInboxMessageItem, WorkItem } from "@gamestudio/protocol";
import {
  stripRepeatedIdPrefix,
  type NeedsYouItem,
  type NeedsYouOption,
  type NeedsYouSource,
} from "./needs-you";

export const INBOX_UNDO_WINDOW_MS = 2500;
export const INBOX_SNOOZE_STORAGE_KEY = "gamestudio_v2_inbox_snoozed_v1";
const MAX_SNOOZED_IDS = 200;

export type InboxSectionId = "needs_me" | "working" | "updates" | "waiting";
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

export interface InboxRunningJobLike {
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
  entryKind?: string | null;
  workItemId?: string | null;
  workItemNumber?: number | null;
  blockedReason?: string | null;
  priority?: string | null;
  updatedAt?: number;
  createdAt?: number;
}

export interface InboxRecentReportLike {
  taskId: string;
  projectId: string;
  projectName?: string | null;
  title: string;
  roleLabel?: string | null;
  status?: string | null;
  executiveSummary?: string | null;
  previewUrl?: string | null;
  changedFiles?: ReadonlyArray<string> | null;
  updatedAt?: number;
  finishedAt?: number | null;
}

export interface TurnBasedInboxItem {
  id: string;
  section: InboxSectionId;
  rawEntityId: string;
  sourceKind: NeedsYouSource | "running_job" | "recent_report" | "director_digest" | "waiting_work_item";
  sourceLabel: string;
  projectId: string | null;
  projectName: string;
  itemKey: string | null;
  title: string;
  summary: string;
  priority?: string | null;
  timestamp: number;
  isSnoozed?: boolean;
  canUndoAction?: boolean;
  options?: NeedsYouOption[];
  respond?: NeedsYouItem["respond"];
  contextTarget: InboxContextTarget;
  diffTarget?: InboxContextTarget;
  previewTarget?: InboxContextTarget;
  deliveryVersion?: number;
}

export interface TurnBasedInboxSections {
  needs_me: TurnBasedInboxItem[];
  working: TurnBasedInboxItem[];
  updates: TurnBasedInboxItem[];
  waiting: TurnBasedInboxItem[];
}

export interface BuildTurnBasedInboxInput {
  needsYouItems?: ReadonlyArray<NeedsYouItem>;
  runningJobs?: ReadonlyArray<InboxRunningJobLike>;
  assignedToMeItems?: ReadonlyArray<WorkItem>;
  waitingWorkItems?: ReadonlyArray<WorkItem>;
  recentReports?: ReadonlyArray<InboxRecentReportLike>;
  directorDigests?: ReadonlyArray<OrgInboxMessageItem>;
  projectNameById?: ReadonlyMap<string, string> | Record<string, string>;
  snoozedIds?: ReadonlyArray<string> | ReadonlySet<string>;
  hiddenPendingIds?: ReadonlyArray<string> | ReadonlySet<string>;
  sortMode?: InboxSortMode;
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

const RUNNING_JOB_STATUS_SET = new Set(["queued", "starting", "running"]);
const RUNNING_WORK_ITEM_STATUS_SET = new Set(["starting", "running"]);
const WAITING_WORK_ITEM_STATUS_SET = new Set(["waiting", "blocked"]);
const LIVE_PHASE_LABELS: Record<string, string> = {
  planning: "规划中",
  thinking: "思考中",
  running_tool: "调用工具",
  editing: "修改文件",
  testing: "执行验证",
  verifying: "检查结果",
  starting: "启动中",
};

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
}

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

export function normalizeWorkItemTitlePrefix(raw: string): string {
  return raw.replace(/^#(\d+)(?=\s|$)/, "WI-$1");
}

/**
 * Pure Turn-Based 4-section inbox classifier:
 * - `needs_me` (轮到你): All 7 NeedsYouSource items (deduped, minus pending-undo and snoozed).
 * - `working` (推进中): Active queued/starting/running jobs + in-progress assigned work items.
 * - `updates` (新交付): Recent task reports (with optional Diff/Preview shortcuts) + director digests.
 * - `waiting` (稍后): Snoozed needs-you items (1-click restore) + waiting/blocked work items.
 */
export function buildTurnBasedInbox(input: BuildTurnBasedInboxInput = {}): TurnBasedInboxSections {
  const sortMode = input.sortMode ?? "newest";
  const snoozedSet = toIdSet(input.snoozedIds);
  const hiddenSet = toIdSet(input.hiddenPendingIds);
  const projectLookup = input.projectNameById;

  const needsMe: TurnBasedInboxItem[] = [];
  const working: TurnBasedInboxItem[] = [];
  const updates: TurnBasedInboxItem[] = [];
  const waiting: TurnBasedInboxItem[] = [];

  const seenNeedsYouIds = new Set<string>();
  const seenWorkItemIds = new Set<string>();
  const seenJobIds = new Set<string>();
  const seenUpdateIds = new Set<string>();

  for (const item of input.needsYouItems ?? []) {
    const { id, rawEntityId } = normalizeCanonicalNeedsYouId(item);
    if (seenNeedsYouIds.has(id) || seenNeedsYouIds.has(item.id)) continue;
    seenNeedsYouIds.add(id);
    seenNeedsYouIds.add(item.id);
    if (item.source === "work_item") {
      seenWorkItemIds.add(rawEntityId);
    }
    if (hiddenSet.has(id) || hiddenSet.has(item.id)) {
      continue;
    }

    const isSnoozed = snoozedSet.has(id) || snoozedSet.has(item.id);
    const entry: TurnBasedInboxItem = {
      id,
      section: isSnoozed ? "waiting" : "needs_me",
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
      canUndoAction: item.source !== "blocker",
      options: item.options,
      respond: item.respond,
      contextTarget: buildNeedsYouContextTarget(item, rawEntityId),
    };

    if (isSnoozed) {
      waiting.push(entry);
    } else {
      needsMe.push(entry);
    }
  }

  for (const job of input.runningJobs ?? []) {
    const rawJobId = stripRepeatedIdPrefix("running_job", job.id);
    if (seenJobIds.has(rawJobId)) continue;

    if (job.entryKind === "work_item") {
      const rawWiId = job.workItemId
        ? stripRepeatedIdPrefix("work_item", job.workItemId)
        : rawJobId;
      if (seenWorkItemIds.has(rawWiId)) continue;

      if (job.status === "needs_input" && job.blockedReason?.trim()) {
        seenWorkItemIds.add(rawWiId);
        seenJobIds.add(rawJobId);
        waiting.push({
          id: `waiting_wi:${rawWiId}`,
          section: "waiting",
          rawEntityId: rawWiId,
          sourceKind: "waiting_work_item",
          sourceLabel: "等待解除阻塞",
          projectId: job.projectId,
          projectName: resolveProjectName(job.projectId, job.projectName, projectLookup),
          itemKey:
            typeof job.workItemNumber === "number"
              ? `WI-${job.workItemNumber}`
              : job.roleLabel?.trim() || null,
          title: normalizeWorkItemTitlePrefix(job.title),
          summary: job.blockedReason.trim(),
          priority: job.priority ?? null,
          timestamp: job.updatedAt ?? job.createdAt ?? 0,
          isSnoozed: false,
          contextTarget: {
            kind: "work_item",
            projectId: job.projectId,
            itemId: rawWiId,
            title: normalizeWorkItemTitlePrefix(job.title),
          },
        });
        continue;
      }

      if (!RUNNING_WORK_ITEM_STATUS_SET.has(job.status)) continue;
      seenWorkItemIds.add(rawWiId);
    } else if (!RUNNING_JOB_STATUS_SET.has(job.status)) {
      continue;
    }

    seenJobIds.add(rawJobId);

    const rawRoleLabel = job.roleLabel?.trim() || "";
    const WORK_ITEM_KIND_LABELS: Record<string, string> = {
      milestone: "里程碑",
      task: "任务",
      epic: "史诗",
      bug: "缺陷",
    };
    const localizedRoleLabel = WORK_ITEM_KIND_LABELS[rawRoleLabel] ?? rawRoleLabel;

    const stepSummary =
      job.liveToolTitle?.trim() ||
      (job.livePhase ? LIVE_PHASE_LABELS[job.livePhase] ?? job.livePhase : "") ||
      job.reportSummary?.trim() ||
      job.resultSummary?.trim() ||
      localizedRoleLabel ||
      "正在推进中";

    const contextTarget: InboxContextTarget =
      job.entryKind === "work_item" && job.workItemId
        ? {
            kind: "work_item",
            projectId: job.projectId,
            itemId: job.workItemId,
            title: job.title,
          }
        : {
            kind: "worker_session",
            projectId: job.projectId,
            jobId: rawJobId,
            title: job.title,
          };

    working.push({
      id: `running_job:${rawJobId}`,
      section: "working",
      rawEntityId: rawJobId,
      sourceKind: "running_job",
      sourceLabel: job.status === "queued" ? "排队中" : "推进中",
      projectId: job.projectId,
      projectName: resolveProjectName(job.projectId, job.projectName, projectLookup),
      itemKey:
        typeof job.workItemNumber === "number"
          ? `WI-${job.workItemNumber}`
          : job.roleLabel?.trim() || null,
      title: normalizeWorkItemTitlePrefix(job.title),
      summary: stepSummary,
      priority: job.priority ?? null,
      timestamp: job.updatedAt ?? job.createdAt ?? 0,
      contextTarget,
    });
  }

  const allWorkItems = [
    ...(input.assignedToMeItems ?? []),
    ...(input.waitingWorkItems ?? []),
  ];

  for (const wi of allWorkItems) {
    const rawId = stripRepeatedIdPrefix("work_item", wi.id);
    if (seenWorkItemIds.has(rawId)) continue;
    if (wi.status === "in_progress") {
      seenWorkItemIds.add(rawId);
      working.push({
        id: `working_wi:${rawId}`,
        section: "working",
        rawEntityId: rawId,
        sourceKind: "running_job",
        sourceLabel: "推进中",
        projectId: wi.projectId,
        projectName: resolveProjectName(wi.projectId, null, projectLookup),
        itemKey: formatWorkItemKey(wi),
        title: normalizeWorkItemTitlePrefix(wi.title),
        summary: wi.descriptionMd?.trim().slice(0, 100) || "指派给你 · 进行中",
        priority: wi.priority ?? null,
        timestamp: wi.updatedAt ?? wi.createdAt ?? 0,
        contextTarget: {
          kind: "work_item",
          projectId: wi.projectId,
          itemId: rawId,
          title: normalizeWorkItemTitlePrefix(wi.title),
        },
      });
    } else if (WAITING_WORK_ITEM_STATUS_SET.has(wi.status)) {
      seenWorkItemIds.add(rawId);
      waiting.push({
        id: `waiting_wi:${rawId}`,
        section: "waiting",
        rawEntityId: rawId,
        sourceKind: "waiting_work_item",
        sourceLabel: wi.status === "blocked" ? "等待解除阻塞" : "等待前置",
        projectId: wi.projectId,
        projectName: resolveProjectName(wi.projectId, null, projectLookup),
        itemKey: formatWorkItemKey(wi),
        title: normalizeWorkItemTitlePrefix(wi.title),
        summary:
          wi.blockedReason?.trim() ||
          wi.descriptionMd?.trim().slice(0, 120) ||
          (wi.status === "blocked" ? "受阻，等待前置处理" : "等待外部依赖确认"),
        priority: wi.priority ?? null,
        timestamp: wi.updatedAt ?? wi.createdAt ?? 0,
        isSnoozed: false,
        contextTarget: {
          kind: "work_item",
          projectId: wi.projectId,
          itemId: rawId,
          title: normalizeWorkItemTitlePrefix(wi.title),
        },
      });
    }
  }

  for (const report of input.recentReports ?? []) {
    const rawTaskId = stripRepeatedIdPrefix("report", report.taskId);
    const id = `report:${rawTaskId}`;
    if (seenUpdateIds.has(id)) continue;
    seenUpdateIds.add(id);

    const firstChangedFile = report.changedFiles?.find((f) => typeof f === "string" && f.trim());
    updates.push({
      id,
      section: "updates",
      rawEntityId: rawTaskId,
      sourceKind: "recent_report",
      sourceLabel: "任务报告",
      projectId: report.projectId,
      projectName: resolveProjectName(report.projectId, report.projectName, projectLookup),
      itemKey: report.roleLabel?.trim() || "报告",
      title: report.title,
      summary: report.executiveSummary?.trim() || "新报告已生成，点击在右栏审阅。",
      timestamp: report.finishedAt ?? report.updatedAt ?? 0,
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

  for (const digest of input.directorDigests ?? []) {
    const msgId = stripRepeatedIdPrefix(
      "digest",
      digest.delivery.messageId || digest.message.id || digest.delivery.id,
    );
    const id = `digest:${msgId}`;
    if (seenUpdateIds.has(id)) continue;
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
        null,
        projectLookup,
      ),
      itemKey: digest.threadTitle?.trim() || "日报",
      title: digest.message.subject?.trim() || "每日项目简报",
      summary: (digest.message.bodyMd ?? "").trim().slice(0, 140),
      timestamp: digest.message.createdAt ?? 0,
      deliveryVersion: digest.delivery.version,
      contextTarget: {
        kind: "project_overview",
        projectId: digest.delivery.projectId,
        title: digest.message.subject?.trim() || "简报详情",
      },
    });
  }

  const snoozedWaiting = sortItems(
    waiting.filter((entry) => entry.isSnoozed),
    sortMode,
  );
  const dependencyWaiting = sortItems(
    waiting.filter((entry) => !entry.isSnoozed),
    sortMode,
  );

  return {
    needs_me: sortItems(needsMe, sortMode),
    working: sortItems(working, "newest"),
    updates: sortItems(updates, "newest"),
    waiting: [...snoozedWaiting, ...dependencyWaiting],
  };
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
      working: [],
      updates: [],
      waiting: [],
    };
  }
  const match = (item: TurnBasedInboxItem) => item.projectId === targetId;
  return {
    needs_me: sections.needs_me.filter(match),
    working: sections.working.filter(match),
    updates: sections.updates.filter(match),
    waiting: sections.waiting.filter(match),
  };
}

export function countTurnBasedInbox(sections: TurnBasedInboxSections): {
  needsMe: number;
  working: number;
  updates: number;
  waiting: number;
  total: number;
} {
  const needsMe = sections.needs_me.length;
  const working = sections.working.length;
  const updates = sections.updates.length;
  const waiting = sections.waiting.length;
  return {
    needsMe,
    working,
    updates,
    waiting,
    total: needsMe + working + updates + waiting,
  };
}

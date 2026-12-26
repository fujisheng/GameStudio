import { useSyncExternalStore } from "react";
import type {
  OrgInboxMessageItem,
  OrgMemberProposal,
  WorkItem,
} from "@gamestudio/protocol";
import {
  addPendingHiddenInboxId,
  INBOX_UNDO_WINDOW_MS,
  removePendingHiddenInboxId,
  snoozeInboxItem,
  unsnoozeInboxItem,
  type InboxRecentReportLike,
  type InboxRunningJobLike,
  type InboxScope,
  type InboxSortMode,
  type TurnBasedInboxItem,
} from "./inbox-sections";
import type { NeedsYouSource } from "./needs-you";

export interface PersonalInboxStateV5 {
  needsYouItems: WorkItem[];
  assignedToMeItems: WorkItem[];
  deliveries: OrgInboxMessageItem[];
  directorDigests: OrgInboxMessageItem[];
  pendingMemberProposals: OrgMemberProposal[];
}

export interface RecentResolvedInboxEntry {
  id: string;
  title: string;
  label: string;
  projectName: string;
  resolvedAt: number;
}

export interface InboxPendingUndo {
  id: string;
  item: TurnBasedInboxItem;
  kind: "respond" | "snooze";
  label: string;
  choice?: string;
  freeText?: string;
  previousSelectedId?: string | null;
}

export interface InboxCol2StoreSnapshot {
  scope: InboxScope;
  sortMode: InboxSortMode;
  searchQuery: string;
  sourceFilter: "all" | NeedsYouSource;
  selectedItemId: string | null;
  col2MountCount: number;
  col3MountCount: number;
  personalInbox: PersonalInboxStateV5;
  runningJobs: InboxRunningJobLike[];
  recentReports: InboxRecentReportLike[];
  loading: boolean;
  error: string | null;
  resolvedIds: string[];
  recentResolved: RecentResolvedInboxEntry[];
  pendingUndo: InboxPendingUndo | null;
}

const EMPTY_PERSONAL_INBOX: PersonalInboxStateV5 = {
  needsYouItems: [],
  assignedToMeItems: [],
  deliveries: [],
  directorDigests: [],
  pendingMemberProposals: [],
};

function createInitialSnapshot(): InboxCol2StoreSnapshot {
  return {
    scope: "all",
    sortMode: "newest",
    searchQuery: "",
    sourceFilter: "all",
    selectedItemId: null,
    col2MountCount: 0,
    col3MountCount: 0,
    personalInbox: EMPTY_PERSONAL_INBOX,
    runningJobs: [],
    recentReports: [],
    loading: false,
    error: null,
    resolvedIds: [],
    recentResolved: [],
    pendingUndo: null,
  };
}

let state: InboxCol2StoreSnapshot = createInitialSnapshot();
let undoTimer: ReturnType<typeof setTimeout> | null = null;
const listeners = new Set<() => void>();

function emit(patch: Partial<InboxCol2StoreSnapshot>): void {
  state = { ...state, ...patch };
  for (const listener of listeners) {
    listener();
  }
}

function clearUndoTimer(): void {
  if (undoTimer !== null) {
    clearTimeout(undoTimer);
    undoTimer = null;
  }
}

function commitRespondUndo(pending: InboxPendingUndo): void {
  if (pending.kind !== "respond") return;
  const { item, choice, freeText } = pending;
  if (!state.resolvedIds.includes(item.id)) {
    emit({ resolvedIds: [...state.resolvedIds, item.id] });
  }
  void Promise.resolve(item.respond?.(choice ?? "", freeText))
    .then(() => {
      const nextRecent: RecentResolvedInboxEntry[] = [
        {
          id: item.id,
          title: item.title,
          label: pending.label || choice || "已处理",
          projectName: item.projectName,
          resolvedAt: Date.now(),
        },
        ...state.recentResolved.filter((entry) => entry.id !== item.id),
      ].slice(0, 5);
      emit({ recentResolved: nextRecent });
    })
    .catch((err: unknown) => {
      removePendingHiddenInboxId(item.id);
      emit({
        resolvedIds: state.resolvedIds.filter((id) => id !== item.id),
        error: err instanceof Error ? err.message : "提交操作失败，请重试",
      });
    });
}

function resetTransientState(): void {
  state = {
    ...createInitialSnapshot(),
    col2MountCount: state.col2MountCount,
    col3MountCount: state.col3MountCount,
  };
  for (const listener of listeners) {
    listener();
  }
}

export function getInboxCol2Snapshot(): InboxCol2StoreSnapshot {
  return state;
}

export function subscribeInboxCol2Store(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useInboxCol2Store(): InboxCol2StoreSnapshot {
  return useSyncExternalStore(
    subscribeInboxCol2Store,
    getInboxCol2Snapshot,
    getInboxCol2Snapshot,
  );
}

export function registerInboxCol2Mount(): () => void {
  emit({ col2MountCount: state.col2MountCount + 1 });
  return () => {
    const nextCol2 = Math.max(0, state.col2MountCount - 1);
    const total = nextCol2 + state.col3MountCount;
    state = { ...state, col2MountCount: nextCol2 };
    if (total === 0) {
      flushInboxUndoAction();
      resetTransientState();
    } else {
      for (const listener of listeners) listener();
    }
  };
}

export function registerInboxCol3Mount(): () => void {
  emit({ col3MountCount: state.col3MountCount + 1 });
  return () => {
    const nextCol3 = Math.max(0, state.col3MountCount - 1);
    const total = state.col2MountCount + nextCol3;
    state = { ...state, col3MountCount: nextCol3 };
    if (total === 0) {
      flushInboxUndoAction();
      resetTransientState();
    } else {
      for (const listener of listeners) listener();
    }
  };
}

export function setInboxScope(scope: InboxScope): void {
  if (state.scope === scope) return;
  emit({ scope });
}

export function setInboxSortMode(sortMode: InboxSortMode): void {
  if (state.sortMode === sortMode) return;
  emit({ sortMode });
}

export function setInboxSearchQuery(searchQuery: string): void {
  if (state.searchQuery === searchQuery) return;
  emit({ searchQuery });
}

export function setInboxSourceFilter(sourceFilter: "all" | NeedsYouSource): void {
  if (state.sourceFilter === sourceFilter) return;
  emit({ sourceFilter });
}

export function setSelectedInboxItemId(selectedItemId: string | null): void {
  if (state.selectedItemId === selectedItemId) return;
  emit({ selectedItemId });
}

export function setInboxError(error: string | null): void {
  if (state.error === error) return;
  emit({ error });
}

export function syncInboxRemoteData(
  patch: Partial<
    Pick<
      InboxCol2StoreSnapshot,
      "personalInbox" | "runningJobs" | "recentReports" | "loading" | "error"
    >
  >,
): void {
  emit(patch);
}

export function reconcileResolvedIds(aliveIds: ReadonlySet<string>): void {
  if (state.resolvedIds.length === 0) return;
  const next = state.resolvedIds.filter((id) => aliveIds.has(id));
  if (next.length !== state.resolvedIds.length) {
    emit({ resolvedIds: next });
  }
}

export function flushInboxUndoAction(): void {
  clearUndoTimer();
  const prev = state.pendingUndo;
  if (!prev) return;
  emit({ pendingUndo: null });
  if (prev.kind === "respond") {
    commitRespondUndo(prev);
  }
}

export function scheduleInboxUndoAction(
  next: InboxPendingUndo,
  undoWindowMs = INBOX_UNDO_WINDOW_MS,
): void {
  flushInboxUndoAction();
  if (next.kind === "snooze") {
    snoozeInboxItem(next.item.id);
  } else if (next.kind === "respond") {
    addPendingHiddenInboxId(next.item.id);
  }
  emit({ pendingUndo: next, error: null });
  undoTimer = setTimeout(() => {
    undoTimer = null;
    const current = state.pendingUndo;
    if (!current || current.id !== next.id) return;
    emit({ pendingUndo: null });
    if (current.kind === "respond") {
      commitRespondUndo(current);
    }
  }, undoWindowMs);
}

export function undoInboxAction(): void {
  clearUndoTimer();
  const current = state.pendingUndo;
  if (!current) return;
  const restoreSelectedId =
    current.previousSelectedId !== undefined
      ? current.previousSelectedId
      : state.selectedItemId;
  emit({
    pendingUndo: null,
    selectedItemId: restoreSelectedId,
  });
  if (current.kind === "snooze") {
    unsnoozeInboxItem(current.item.id);
  } else if (current.kind === "respond") {
    removePendingHiddenInboxId(current.item.id);
  }
}

export function restoreSnoozedInboxItem(itemId: string): void {
  const current = state.pendingUndo;
  if (current && current.kind === "snooze" && current.item.id === itemId) {
    clearUndoTimer();
    emit({ pendingUndo: null });
  }
  unsnoozeInboxItem(itemId);
}

export function resetInboxCol2StoreForTests(): void {
  clearUndoTimer();
  state = createInitialSnapshot();
  for (const listener of listeners) {
    listener();
  }
}

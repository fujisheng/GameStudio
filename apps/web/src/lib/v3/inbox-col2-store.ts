import { useSyncExternalStore } from "react";
import type {
  InboxReadState,
  OrgInboxMessageItem,
  OrgMemberProposal,
  WorkItem,
} from "@gamestudio/protocol";
import { api } from "../api";
import {
  addPendingHiddenInboxId,
  INBOX_UNDO_WINDOW_MS,
  markInboxItemRead,
  markInboxItemsRead,
  normalizeInboxReadItemKey,
  removePendingHiddenInboxId,
  snoozeInboxItem,
  toInboxReadRecord,
  unmarkInboxItemRead,
  unmarkInboxItemsRead,
  unsnoozeInboxItem,
  type InboxBoardTaskLike,
  type InboxRecentReportLike,
  type InboxScope,
  type InboxSortMode,
  type TurnBasedInboxItem,
} from "./inbox-sections";
import type { NeedsYouSource } from "./needs-you";

export const INBOX_GLOBAL_BOARD_LIMIT = 100;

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
  items?: TurnBasedInboxItem[];
  kind: "respond" | "snooze" | "mark_read" | "mark_all_read";
  label: string;
  choice?: string;
  freeText?: string;
  projectIdScope?: string | null;
  upToTs?: number;
  previousSelectedId?: string | null;
  onCommitted?: () => Promise<void> | void;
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
  readState: InboxReadState | null;
  readHistoryOrgDeliveries: OrgInboxMessageItem[];
  readHistoryOrgDigests: OrgInboxMessageItem[];
  readHistoryLoaded: boolean;
  runningJobs: InboxBoardTaskLike[];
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
    readState: null,
    readHistoryOrgDeliveries: [],
    readHistoryOrgDigests: [],
    readHistoryLoaded: false,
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
let remoteFetchSeq = 0;
let latestAppliedSeq = 0;
let inFlightFetch: Promise<FetchInboxRemoteDataResult> | null = null;
let inFlightFetchSeq = 0;
const listeners = new Set<() => void>();

export interface FetchInboxRemoteDataResult {
  orgRes: Awaited<ReturnType<typeof api.getPersonalOrgInbox>> | null;
  boardRes: Awaited<ReturnType<typeof api.getGlobalDispatchBoard>> | null;
}

/**
 * Single-source inbox remote fetch shared by WorkspaceV3Provider, InboxCol2Panel,
 * and TurnBasedInboxView. Always uses INBOX_GLOBAL_BOARD_LIMIT (100) and sequence
 * guards so stale responses can never overwrite fresher data.
 */
export function fetchInboxRemoteData(options?: {
  force?: boolean;
  setLoading?: boolean;
}): Promise<FetchInboxRemoteDataResult> {
  if (!options?.force && inFlightFetch) {
    return inFlightFetch;
  }
  const seq = ++remoteFetchSeq;
  if (options?.setLoading) {
    emit({ loading: true, error: null });
  }
  const promise = (async (): Promise<FetchInboxRemoteDataResult> => {
    try {
      const [orgRes, boardRes] = await Promise.all([
        typeof api.getPersonalOrgInbox === "function"
          ? api.getPersonalOrgInbox(false).catch(() => null)
          : Promise.resolve(null),
        typeof api.getGlobalDispatchBoard === "function"
          ? api
              .getGlobalDispatchBoard({ limit: INBOX_GLOBAL_BOARD_LIMIT })
              .catch(() => null)
          : Promise.resolve(null),
      ]);

      if (seq >= latestAppliedSeq) {
        latestAppliedSeq = seq;
        const patch: Partial<InboxCol2StoreSnapshot> = {};
        if (orgRes && typeof orgRes === "object") {
          patch.personalInbox = {
            needsYouItems: Array.isArray(orgRes.needsYouItems)
              ? orgRes.needsYouItems
              : [],
            assignedToMeItems: Array.isArray(orgRes.assignedToMeItems)
              ? orgRes.assignedToMeItems
              : [],
            deliveries: Array.isArray(orgRes.deliveries)
              ? orgRes.deliveries
              : [],
            directorDigests: Array.isArray(orgRes.directorDigests)
              ? orgRes.directorDigests
              : [],
            pendingMemberProposals: Array.isArray(orgRes.pendingMemberProposals)
              ? orgRes.pendingMemberProposals
              : [],
          };
          if (orgRes.readState && typeof orgRes.readState === "object") {
            patch.readState = orgRes.readState;
          }
        }
        if (boardRes && typeof boardRes === "object") {
          patch.runningJobs = Array.isArray(boardRes.tasks)
            ? boardRes.tasks
            : [];
          patch.recentReports = Array.isArray(boardRes.recentReports)
            ? boardRes.recentReports
            : [];
        }
        if (Object.keys(patch).length > 0) {
          emit(patch);
        }
      }

      return { orgRes, boardRes };
    } finally {
      if (inFlightFetchSeq === seq) {
        inFlightFetch = null;
        inFlightFetchSeq = 0;
      }
      if (options?.setLoading && seq === remoteFetchSeq) {
        emit({ loading: false });
      }
    }
  })();

  inFlightFetch = promise;
  inFlightFetchSeq = seq;
  return promise;
}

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
      markInboxItemRead(toInboxReadRecord(item, pending.label || choice || "已处理"));
      const nextRecent: RecentResolvedInboxEntry[] = [
        {
          id: item.id,
          title: item.title,
          label: pending.label || choice || "已处理",
          projectName: item.projectName,
          resolvedAt: Date.now(),
        },
        ...state.recentResolved.filter((entry) => entry.id !== item.id),
      ].slice(0, 20);
      emit({ recentResolved: nextRecent });
      void pending.onCommitted?.();
    })
    .catch((err: unknown) => {
      removePendingHiddenInboxId(item.id);
      emit({
        resolvedIds: state.resolvedIds.filter((id) => id !== item.id),
        error: err instanceof Error ? err.message : "提交操作失败，请重试",
      });
    });
}

function commitMarkReadUndo(pending: InboxPendingUndo): void {
  if (pending.kind !== "mark_read") return;
  const { item } = pending;
  const shouldCallOrgDelivery =
    (item.sourceKind === "org_message" || item.sourceKind === "director_digest") &&
    typeof api.actOnOrgDelivery === "function";
  if (shouldCallOrgDelivery) {
    void Promise.resolve(
      api.actOnOrgDelivery(item.rawEntityId, "read", item.deliveryVersion),
    )
      .catch(() => undefined)
      .finally(() => {
        void pending.onCommitted?.();
      });
    return;
  }
  if (typeof api.setInboxItemReadState === "function") {
    void Promise.resolve(
      api.setInboxItemReadState(normalizeInboxReadItemKey(item.id), {
        state: "read",
        projectId: item.projectId ?? null,
      }),
    )
      .then((res) => {
        if (res?.readState) {
          syncInboxRemoteData({ readState: res.readState });
        }
      })
      .catch(() => undefined)
      .finally(() => {
        void pending.onCommitted?.();
      });
    return;
  }
  void pending.onCommitted?.();
}

function commitMarkAllReadUndo(pending: InboxPendingUndo): void {
  if (pending.kind !== "mark_all_read") return;
  if (typeof api.markAllInboxRead === "function") {
    void Promise.resolve(
      api.markAllInboxRead({
        ...(pending.projectIdScope ? { projectId: pending.projectIdScope } : {}),
        ...(pending.upToTs !== undefined ? { upToTs: pending.upToTs } : {}),
      }),
    )
      .then((res) => {
        if (res?.readState) {
          syncInboxRemoteData({ readState: res.readState });
        }
      })
      .catch(() => undefined)
      .finally(() => {
        void pending.onCommitted?.();
      });
    return;
  }
  if (typeof api.markAllOrgDeliveriesRead === "function") {
    void Promise.resolve(
      api.markAllOrgDeliveriesRead(pending.projectIdScope ?? undefined),
    )
      .catch(() => undefined)
      .finally(() => {
        void pending.onCommitted?.();
      });
    return;
  }
  void pending.onCommitted?.();
}

function commitPendingUndo(pending: InboxPendingUndo): void {
  if (pending.kind === "respond") {
    commitRespondUndo(pending);
  } else if (pending.kind === "mark_read") {
    commitMarkReadUndo(pending);
  } else if (pending.kind === "mark_all_read") {
    commitMarkAllReadUndo(pending);
  }
}

function resetTransientState(): void {
  state = {
    ...createInitialSnapshot(),
    col2MountCount: state.col2MountCount,
    col3MountCount: state.col3MountCount,
    recentReports: state.recentReports,
    runningJobs: state.runningJobs,
    personalInbox: state.personalInbox,
    readState: state.readState,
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
      | "personalInbox"
      | "readState"
      | "readHistoryOrgDeliveries"
      | "readHistoryOrgDigests"
      | "readHistoryLoaded"
      | "runningJobs"
      | "recentReports"
      | "loading"
      | "error"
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
  commitPendingUndo(prev);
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
  } else if (next.kind === "mark_read") {
    markInboxItemRead(toInboxReadRecord(next.item, next.label || "已读"));
  } else if (next.kind === "mark_all_read") {
    const batch = next.items ?? [];
    if (batch.length > 0) {
      markInboxItemsRead(batch.map((entry) => toInboxReadRecord(entry, "已读")));
    }
  }
  emit({ pendingUndo: next, error: null });
  undoTimer = setTimeout(() => {
    undoTimer = null;
    const current = state.pendingUndo;
    if (!current || current.id !== next.id) return;
    emit({ pendingUndo: null });
    commitPendingUndo(current);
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
  } else if (current.kind === "mark_read") {
    unmarkInboxItemRead(current.item.id);
  } else if (current.kind === "mark_all_read") {
    unmarkInboxItemsRead((current.items ?? []).map((entry) => entry.id));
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

export function restoreReadInboxItem(itemId: string, projectId?: string | null): void {
  const current = state.pendingUndo;
  if (current && current.kind === "mark_read" && current.item.id === itemId) {
    clearUndoTimer();
    emit({ pendingUndo: null });
  }
  unmarkInboxItemRead(itemId);
  const canonicalKey = normalizeInboxReadItemKey(itemId);
  const now = Date.now();
  const prevReadState: InboxReadState = state.readState ?? {
    watermarkByScope: {},
    itemOverrides: {},
  };
  emit({
    readState: {
      watermarkByScope: prevReadState.watermarkByScope,
      itemOverrides: {
        ...prevReadState.itemOverrides,
        [canonicalKey]: {
          state: "unread",
          updatedAt: now,
          projectId: projectId ?? null,
        },
      },
    },
  });
  if (typeof api.setInboxItemReadState === "function") {
    void Promise.resolve(
      api.setInboxItemReadState(canonicalKey, {
        state: "unread",
        projectId: projectId ?? null,
      }),
    )
      .then((res) => {
        if (res?.readState) {
          syncInboxRemoteData({ readState: res.readState });
        }
      })
      .catch(() => undefined);
  }
}

export function resetInboxCol2StoreForTests(): void {
  clearUndoTimer();
  remoteFetchSeq = 0;
  latestAppliedSeq = 0;
  inFlightFetch = null;
  inFlightFetchSeq = 0;
  state = createInitialSnapshot();
  for (const listener of listeners) {
    listener();
  }
}

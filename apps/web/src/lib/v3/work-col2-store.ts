import { useSyncExternalStore } from "react";

export type WorkCol2SortKey = "updated" | "priority" | "due";

export type WorkCol2StatusFilter =
  | "active"
  | "all"
  | "backlog"
  | "executing"
  | "reviewing"
  | "exception"
  | "completed"
  | "unlinked_reports";

export type WorkDetailSubTab = "overview" | "plan" | "execution" | "report";
export type WorkDetailSubTabInput = WorkDetailSubTab | "detail" | "diff" | "trace";

export function normalizeWorkDetailSubTab(
  tab: WorkDetailSubTabInput | string | null | undefined,
): WorkDetailSubTab {
  switch (tab) {
    case "plan":
      return "plan";
    case "report":
      return "report";
    case "execution":
    case "diff":
    case "trace":
      return "execution";
    case "overview":
    case "detail":
    default:
      return "overview";
  }
}

export interface WorkCol2ProjectState {
  sortBy: WorkCol2SortKey;
  statusFilter: WorkCol2StatusFilter;
  selectedItemId: string | null;
  activeSubTabByItemId: Record<string, WorkDetailSubTab>;
  bookmarkedItemIds: string[];
}

const BOOKMARK_STORAGE_PREFIX = "gamestudio_work_bookmarks_v5:";

const EMPTY_STATE: WorkCol2ProjectState = Object.freeze({
  sortBy: "updated" as const,
  statusFilter: "active" as const,
  selectedItemId: null,
  activeSubTabByItemId: Object.freeze({}) as Record<string, WorkDetailSubTab>,
  bookmarkedItemIds: Object.freeze([]) as unknown as string[],
});

const stateByProject = new Map<string, WorkCol2ProjectState>();
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) {
    listener();
  }
}

function readBookmarksFromStorage(projectId: string): string[] {
  if (!projectId || typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(`${BOOKMARK_STORAGE_PREFIX}${projectId}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((id): id is string => typeof id === "string" && id.trim().length > 0);
  } catch {
    return [];
  }
}

function writeBookmarksToStorage(projectId: string, ids: readonly string[]): void {
  if (!projectId || typeof window === "undefined") return;
  try {
    window.localStorage.setItem(`${BOOKMARK_STORAGE_PREFIX}${projectId}`, JSON.stringify(ids));
  } catch {
    // ignore storage quota/security errors
  }
}

function ensureProjectState(projectId: string): WorkCol2ProjectState {
  if (!projectId) return EMPTY_STATE;
  let existing = stateByProject.get(projectId);
  if (!existing) {
    existing = {
      sortBy: "updated",
      statusFilter: "active",
      selectedItemId: null,
      activeSubTabByItemId: {},
      bookmarkedItemIds: readBookmarksFromStorage(projectId),
    };
    stateByProject.set(projectId, existing);
  }
  return existing;
}

function patchProjectState(
  projectId: string,
  updater: (prev: WorkCol2ProjectState) => WorkCol2ProjectState,
): WorkCol2ProjectState {
  if (!projectId) return EMPTY_STATE;
  const prev = ensureProjectState(projectId);
  const next = updater(prev);
  if (next === prev) return prev;
  stateByProject.set(projectId, next);
  emit();
  return next;
}

export function getWorkCol2State(projectId: string): WorkCol2ProjectState {
  if (!projectId) return EMPTY_STATE;
  return ensureProjectState(projectId);
}

export function useWorkCol2State(projectId: string): WorkCol2ProjectState {
  return useSyncExternalStore(
    (onStoreChange) => {
      listeners.add(onStoreChange);
      return () => {
        listeners.delete(onStoreChange);
      };
    },
    () => (projectId ? ensureProjectState(projectId) : EMPTY_STATE),
    () => EMPTY_STATE,
  );
}

export function setWorkCol2SortBy(projectId: string, sortBy: WorkCol2SortKey): void {
  patchProjectState(projectId, (prev) => (prev.sortBy === sortBy ? prev : { ...prev, sortBy }));
}

export function setWorkCol2StatusFilter(
  projectId: string,
  statusFilter: WorkCol2StatusFilter,
): void {
  patchProjectState(projectId, (prev) =>
    prev.statusFilter === statusFilter ? prev : { ...prev, statusFilter },
  );
}

export function setWorkCol2SelectedItemId(projectId: string, itemId: string | null): void {
  patchProjectState(projectId, (prev) =>
    prev.selectedItemId === itemId ? prev : { ...prev, selectedItemId: itemId },
  );
}

export function getWorkDetailSubTab(
  state: WorkCol2ProjectState,
  itemId: string,
): WorkDetailSubTab {
  if (!itemId) return "overview";
  return normalizeWorkDetailSubTab(state.activeSubTabByItemId[itemId]);
}

export function setWorkDetailSubTab(
  projectId: string,
  itemId: string,
  tab: WorkDetailSubTabInput,
): void {
  if (!projectId || !itemId) return;
  const normalized = normalizeWorkDetailSubTab(tab);
  patchProjectState(projectId, (prev) => {
    if (prev.activeSubTabByItemId[itemId] === normalized) return prev;
    return {
      ...prev,
      activeSubTabByItemId: {
        ...prev.activeSubTabByItemId,
        [itemId]: normalized,
      },
    };
  });
}

export function toggleWorkItemBookmark(projectId: string, itemId: string): boolean {
  if (!projectId || !itemId) return false;
  let bookmarked = false;
  patchProjectState(projectId, (prev) => {
    const exists = prev.bookmarkedItemIds.includes(itemId);
    const nextIds = exists
      ? prev.bookmarkedItemIds.filter((id) => id !== itemId)
      : [...prev.bookmarkedItemIds, itemId];
    bookmarked = !exists;
    writeBookmarksToStorage(projectId, nextIds);
    return {
      ...prev,
      bookmarkedItemIds: nextIds,
    };
  });
  return bookmarked;
}

export function resetWorkCol2Store(): void {
  stateByProject.clear();
  emit();
}

import { useCallback, useSyncExternalStore } from "react";
import type { KnowledgeSortBy } from "../api";
import {
  DEFAULT_WIKI_FILTERS,
  readPersistedDocsBucketFilter,
  readPersistedWikiActivePath,
  readPersistedWikiFilters,
  writePersistedDocsBucketFilter,
  writePersistedWikiActivePath,
  writePersistedWikiFilters,
  type DocsBucketFilter,
  type DocsPurifiedSortKey,
  type WikiFilterState,
} from "../wiki-filters";

export type { DocsBucketFilter, DocsPurifiedSortKey };

export type DocsGroupMode = "type" | "task";

export interface DocsCol2ProjectState {
  searchQuery: string;
  docsBucketFilter: DocsBucketFilter;
  docsSort: DocsPurifiedSortKey;
  docsGroupMode: DocsGroupMode;
  wikiFilters: WikiFilterState;
  wikiActivePath: string | null;
  wikiSelectionNonce: number;
  createWikiNonce: number;
  dataVersion: number;
}

const EMPTY_PROJECT_STATE: DocsCol2ProjectState = Object.freeze({
  searchQuery: "",
  docsBucketFilter: "active",
  docsSort: "recommended",
  docsGroupMode: "type",
  wikiFilters: Object.freeze({ ...DEFAULT_WIKI_FILTERS }) as WikiFilterState,
  wikiActivePath: null,
  wikiSelectionNonce: 0,
  createWikiNonce: 0,
  dataVersion: 0,
});

const projectStates = new Map<string, DocsCol2ProjectState>();
const projectListeners = new Map<string, Set<() => void>>();
const subscriberCountsByProject = new Map<string, number>();

let docsCol2MountedCount = 0;
const docsCol2MountedListeners = new Set<() => void>();

function toPurifiedDocsSort(sortBy: KnowledgeSortBy): DocsPurifiedSortKey {
  if (
    sortBy === "recommended" ||
    sortBy === "updated_desc" ||
    sortBy === "title_asc"
  ) {
    return sortBy;
  }
  return "recommended";
}

function createInitialProjectState(projectId: string): DocsCol2ProjectState {
  const wikiFilters = readPersistedWikiFilters(projectId);
  const docsBucketFilter = readPersistedDocsBucketFilter(projectId);
  const wikiActivePath = readPersistedWikiActivePath(projectId);
  return {
    searchQuery: wikiFilters.query,
    docsBucketFilter,
    docsSort: toPurifiedDocsSort(wikiFilters.sortBy),
    docsGroupMode: "type",
    wikiFilters,
    wikiActivePath,
    wikiSelectionNonce: 0,
    createWikiNonce: 0,
    dataVersion: 0,
  };
}

function getOrCreateProjectState(projectId: string): DocsCol2ProjectState {
  const existing = projectStates.get(projectId);
  if (existing) {
    return existing;
  }
  const initial = createInitialProjectState(projectId);
  projectStates.set(projectId, initial);
  return initial;
}

function emitProject(projectId: string): void {
  const listeners = projectListeners.get(projectId);
  if (!listeners || listeners.size === 0) {
    return;
  }
  for (const listener of listeners) {
    listener();
  }
}

function updateProjectState(
  projectId: string | null | undefined,
  updater: (prev: DocsCol2ProjectState) => DocsCol2ProjectState,
): void {
  if (!projectId) {
    return;
  }
  const prev = getOrCreateProjectState(projectId);
  const next = updater(prev);
  if (next === prev) {
    return;
  }
  projectStates.set(projectId, next);
  emitProject(projectId);
}

function noopSubscribe(): () => void {
  return () => {};
}

function areWikiFiltersEqual(a: WikiFilterState, b: WikiFilterState): boolean {
  return (
    a.category === b.category &&
    (a.docType ?? "all") === (b.docType ?? "all") &&
    a.status === b.status &&
    a.source === b.source &&
    a.kind === b.kind &&
    a.sortBy === b.sortBy &&
    a.query === b.query
  );
}

function subscribeProject(
  projectId: string,
  listener: () => void,
): () => void {
  const prevCount = subscriberCountsByProject.get(projectId) ?? 0;
  if (prevCount === 0) {
    // Re-hydrate from persisted storage on 0 -> 1 subscriber transition.
    // Keep existing object reference when persisted storage has not changed
    // so React useSyncExternalStore never triggers redundant re-renders.
    const existing = projectStates.get(projectId);
    const hydrated = createInitialProjectState(projectId);
    if (
      !existing ||
      existing.docsBucketFilter !== hydrated.docsBucketFilter ||
      !areWikiFiltersEqual(existing.wikiFilters, hydrated.wikiFilters) ||
      existing.wikiActivePath !== hydrated.wikiActivePath
    ) {
      projectStates.set(projectId, hydrated);
    }
  }
  subscriberCountsByProject.set(projectId, prevCount + 1);

  let listeners = projectListeners.get(projectId);
  if (!listeners) {
    listeners = new Set();
    projectListeners.set(projectId, listeners);
  }
  listeners.add(listener);

  return () => {
    listeners?.delete(listener);
    if (listeners && listeners.size === 0) {
      projectListeners.delete(projectId);
    }
    const nextCount = Math.max(
      0,
      (subscriberCountsByProject.get(projectId) ?? 1) - 1,
    );
    if (nextCount === 0) {
      subscriberCountsByProject.delete(projectId);
    } else {
      subscriberCountsByProject.set(projectId, nextCount);
    }
  };
}

export function getDocsCol2Snapshot(
  projectId: string | null | undefined,
): DocsCol2ProjectState {
  if (!projectId) {
    return EMPTY_PROJECT_STATE;
  }
  return getOrCreateProjectState(projectId);
}

export function useDocsCol2State(
  projectId: string | null | undefined,
): DocsCol2ProjectState {
  const subscribe = useCallback(
    (listener: () => void) =>
      projectId ? subscribeProject(projectId, listener) : noopSubscribe(),
    [projectId],
  );
  const getSnapshot = useCallback(
    () => getDocsCol2Snapshot(projectId),
    [projectId],
  );
  return useSyncExternalStore(
    subscribe,
    getSnapshot,
    () => EMPTY_PROJECT_STATE,
  );
}

function emitDocsCol2Mounted(): void {
  for (const listener of docsCol2MountedListeners) {
    listener();
  }
}

export function markDocsCol2Mounted(): () => void {
  docsCol2MountedCount += 1;
  if (docsCol2MountedCount === 1) {
    emitDocsCol2Mounted();
  }
  let disposed = false;
  return () => {
    if (disposed) return;
    disposed = true;
    docsCol2MountedCount = Math.max(0, docsCol2MountedCount - 1);
    if (docsCol2MountedCount === 0) {
      emitDocsCol2Mounted();
    }
  };
}

function subscribeDocsCol2Mounted(listener: () => void): () => void {
  docsCol2MountedListeners.add(listener);
  return () => {
    docsCol2MountedListeners.delete(listener);
  };
}

export function useIsDocsCol2Mounted(): boolean {
  return useSyncExternalStore(
    subscribeDocsCol2Mounted,
    () => docsCol2MountedCount > 0,
    () => false,
  );
}

export function setDocsSearchQuery(
  projectId: string | null | undefined,
  query: string,
): void {
  updateProjectState(projectId, (prev) => {
    if (prev.searchQuery === query && prev.wikiFilters.query === query) {
      return prev;
    }
    const nextWikiFilters: WikiFilterState = { ...prev.wikiFilters, query };
    if (projectId) {
      writePersistedWikiFilters(projectId, nextWikiFilters);
    }
    return {
      ...prev,
      searchQuery: query,
      wikiFilters: nextWikiFilters,
    };
  });
}

export function setDocsBucketFilter(
  projectId: string | null | undefined,
  docsBucketFilter: DocsBucketFilter,
): void {
  updateProjectState(projectId, (prev) => {
    if (prev.docsBucketFilter === docsBucketFilter) {
      return prev;
    }
    if (projectId) {
      writePersistedDocsBucketFilter(projectId, docsBucketFilter);
    }
    return { ...prev, docsBucketFilter };
  });
}

export function setDocsSort(
  projectId: string | null | undefined,
  docsSort: DocsPurifiedSortKey,
): void {
  updateProjectState(projectId, (prev) => {
    const nextWikiSort: KnowledgeSortBy = docsSort;
    const nextWikiFilters: WikiFilterState =
      prev.wikiFilters.sortBy === nextWikiSort
        ? prev.wikiFilters
        : { ...prev.wikiFilters, sortBy: nextWikiSort };
    if (projectId && nextWikiFilters !== prev.wikiFilters) {
      writePersistedWikiFilters(projectId, nextWikiFilters);
    }
    if (
      prev.docsSort === docsSort &&
      nextWikiFilters === prev.wikiFilters
    ) {
      return prev;
    }
    return {
      ...prev,
      docsSort,
      wikiFilters: nextWikiFilters,
    };
  });
}

export function setDocsGroupMode(
  projectId: string | null | undefined,
  docsGroupMode: DocsGroupMode,
): void {
  updateProjectState(projectId, (prev) => {
    if (prev.docsGroupMode === docsGroupMode) {
      return prev;
    }
    return { ...prev, docsGroupMode };
  });
}

export function resetDocsFilters(
  projectId: string | null | undefined,
): void {
  updateProjectState(projectId, (prev) => {
    const nextWikiFilters: WikiFilterState = { ...DEFAULT_WIKI_FILTERS };
    if (projectId) {
      writePersistedDocsBucketFilter(projectId, "active");
      writePersistedWikiFilters(projectId, nextWikiFilters);
    }
    return {
      ...prev,
      searchQuery: "",
      docsBucketFilter: "active",
      docsSort: "recommended",
      wikiFilters: nextWikiFilters,
    };
  });
}

export function updateDocsWikiFilter<K extends keyof WikiFilterState>(
  projectId: string | null | undefined,
  key: K,
  value: WikiFilterState[K],
): void {
  updateProjectState(projectId, (prev) => {
    if (prev.wikiFilters[key] === value) {
      return prev;
    }
    const nextWikiFilters: WikiFilterState = {
      ...prev.wikiFilters,
      [key]: value,
    };
    if (projectId) {
      writePersistedWikiFilters(projectId, nextWikiFilters);
    }
    const nextSearchQuery =
      key === "query" ? String(value ?? "") : prev.searchQuery;
    const nextDocsSort: DocsPurifiedSortKey =
      key === "sortBy" &&
      (value === "recommended" ||
        value === "updated_desc" ||
        value === "title_asc")
        ? value
        : prev.docsSort;
    return {
      ...prev,
      searchQuery: nextSearchQuery,
      docsSort: nextDocsSort,
      wikiFilters: nextWikiFilters,
    };
  });
}

export function toggleDocsWikiCanonicalOnly(
  projectId: string | null | undefined,
): void {
  updateProjectState(projectId, (prev) => {
    const nextStatus =
      prev.wikiFilters.status === "active" ||
      prev.wikiFilters.status === "canonical"
        ? "all"
        : "active";
    const nextWikiFilters: WikiFilterState = {
      ...prev.wikiFilters,
      status: nextStatus,
    };
    if (projectId) {
      writePersistedWikiFilters(projectId, nextWikiFilters);
    }
    return { ...prev, wikiFilters: nextWikiFilters };
  });
}

export function resetDocsWikiFilters(
  projectId: string | null | undefined,
): void {
  resetDocsFilters(projectId);
}

export function selectDocsWikiPath(
  projectId: string | null | undefined,
  docPath: string,
): void {
  updateProjectState(projectId, (prev) => {
    if (projectId) {
      writePersistedWikiActivePath(projectId, docPath);
    }
    return {
      ...prev,
      wikiActivePath: docPath,
      wikiSelectionNonce: prev.wikiSelectionNonce + 1,
    };
  });
}

export function syncDocsWikiActivePathFromCol3(
  projectId: string | null | undefined,
  docPath: string | null,
): void {
  updateProjectState(projectId, (prev) =>
    prev.wikiActivePath === docPath
      ? prev
      : { ...prev, wikiActivePath: docPath },
  );
}

export function requestCreateWikiDoc(
  projectId: string | null | undefined,
): void {
  updateProjectState(projectId, (prev) => ({
    ...prev,
    createWikiNonce: prev.createWikiNonce + 1,
  }));
}

export function bumpDocsDataVersion(
  projectId: string | null | undefined,
): void {
  updateProjectState(projectId, (prev) => ({
    ...prev,
    dataVersion: prev.dataVersion + 1,
  }));
}

export function resetDocsCol2StoreForTest(): void {
  projectStates.clear();
  projectListeners.clear();
  subscriberCountsByProject.clear();
  docsCol2MountedCount = 0;
  docsCol2MountedListeners.clear();
}

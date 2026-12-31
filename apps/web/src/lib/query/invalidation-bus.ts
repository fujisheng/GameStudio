import { useSyncExternalStore } from "react";

export type InvalidationDomain =
  | "work_items"
  | "org_members"
  | "org_messages"
  | "org_turns"
  | "org_inbox"
  | "dispatch"
  | "global_board"
  | "global_dispatch"
  | "task_details"
  | "docs";

export interface InvalidationTarget {
  domain: InvalidationDomain;
  scopeKey?: string;
  reason?: string;
}

export interface InvalidationSnapshot {
  workItemsVersionByProject: Record<string, number>;
  orgMembersVersionByProject: Record<string, number>;
  orgMessagesVersionByProject: Record<string, number>;
  orgTurnsVersionByProject: Record<string, number>;
  orgInboxVersion: number;
  dispatchVersionByProject: Record<string, number>;
  globalBoardVersion: number;
  globalDispatchVersion: number;
  taskDetailsVersion: number;
  taskVersionById: Record<string, number>;
  docsVersionByProject: Record<string, number>;
}

export interface StudioWindowEventMap {
  "gs:mobile-comm-detail-change": { inDetail?: boolean };
  "gs:v3-open-empty-dock": { source?: string } | undefined;
  "gs:right-dock-open-main": Record<string, unknown>;
  "gs:right-dock-action": Record<string, unknown>;
  "gamestudio:v3-theme-mode": "light" | "dark" | "system";
  "gs:board-highlight-work-item": { projectId?: string; itemId?: string };
}

type Listener = () => void;

const GLOBAL_SCOPE_SENTINEL = "*";

function listenerKey(domain: InvalidationDomain, scopeKey?: string): string {
  return `${domain}::${scopeKey && scopeKey.trim() ? scopeKey : GLOBAL_SCOPE_SENTINEL}`;
}

function createInitialSnapshot(): InvalidationSnapshot {
  return {
    workItemsVersionByProject: {},
    orgMembersVersionByProject: {},
    orgMessagesVersionByProject: {},
    orgTurnsVersionByProject: {},
    orgInboxVersion: 0,
    dispatchVersionByProject: {},
    globalBoardVersion: 0,
    globalDispatchVersion: 0,
    taskDetailsVersion: 0,
    taskVersionById: {},
    docsVersionByProject: {},
  };
}

function sumRecordValues(map: Record<string, number>): number {
  let sum = 0;
  for (const val of Object.values(map)) {
    if (typeof val === "number") {
      sum += val;
    }
  }
  return sum;
}

export const DEFAULT_INVALIDATION_COALESCE_MS = 200;

export interface CreateInvalidationBusOptions {
  /** Minimum interval per (domain, scopeKey) before emitting another invalidation (leading + trailing). */
  coalesceWindowMs?: number;
}

export interface SingleFlightRunner {
  run: (key: string, fn: () => Promise<void>) => Promise<void>;
  hasInFlight: (key: string) => boolean;
  reset: () => void;
}

/**
 * Deduplicates concurrent async refreshes sharing the same key into
 * at most one in-flight call plus one trailing rerun.
 */
export function createSingleFlightRunner(): SingleFlightRunner {
  const inFlight = new Map<string, Promise<void>>();
  const pendingTail = new Map<string, () => Promise<void>>();

  const run = (key: string, fn: () => Promise<void>): Promise<void> => {
    const existing = inFlight.get(key);
    if (existing) {
      pendingTail.set(key, fn);
      return existing;
    }

    const promise = (async () => {
      let nextFn: (() => Promise<void>) | undefined = fn;
      while (nextFn) {
        try {
          await nextFn();
        } catch {
          // Callers handle their own errors/state; runner guarantees tail drain.
        }
        nextFn = pendingTail.get(key);
        if (nextFn) {
          pendingTail.delete(key);
        }
      }
    })().finally(() => {
      if (inFlight.get(key) === promise) {
        inFlight.delete(key);
      }
      pendingTail.delete(key);
    });

    inFlight.set(key, promise);
    return promise;
  };

  return {
    run,
    hasInFlight: (key: string) => inFlight.has(key),
    reset: () => {
      inFlight.clear();
      pendingTail.clear();
    },
  };
}

export const studioSingleFlight = createSingleFlightRunner();

export interface InvalidationBus {
  invalidate: (domain: InvalidationDomain, scopeKey?: string, reason?: string) => void;
  invalidateMany: (targets: ReadonlyArray<InvalidationTarget>) => void;
  flushPending: () => void;
  getVersion: (domain: InvalidationDomain, scopeKey?: string) => number;
  getDomainSum: (domain: InvalidationDomain) => number;
  getSnapshot: () => InvalidationSnapshot;
  subscribe: (listener: Listener) => () => void;
  subscribeKey: (
    domain: InvalidationDomain,
    scopeKey: string | undefined,
    listener: Listener,
  ) => () => void;
  subscribeDomain: (domain: InvalidationDomain, listener: Listener) => () => void;
  reset: () => void;
}

export function createInvalidationBus(
  options: CreateInvalidationBusOptions = {},
): InvalidationBus {
  const coalesceWindowMs = Math.max(0, options.coalesceWindowMs ?? 0);
  let snapshot: InvalidationSnapshot = createInitialSnapshot();
  const globalListeners = new Set<Listener>();
  const domainListeners = new Map<InvalidationDomain, Set<Listener>>();
  const keyListeners = new Map<string, Set<Listener>>();
  const domainSums = new Map<InvalidationDomain, number>();
  const lastFlushedAtByKey = new Map<string, number>();
  const pendingTargetsByKey = new Map<string, InvalidationTarget>();
  let flushTimer: ReturnType<typeof setTimeout> | null = null;

  const applyTargetToSnapshot = (
    draft: InvalidationSnapshot,
    mutatedMaps: Set<InvalidationDomain>,
    target: InvalidationTarget,
  ): boolean => {
    const scope = target.scopeKey?.trim() || "";
    switch (target.domain) {
      case "work_items": {
        if (!scope) return false;
        const base = mutatedMaps.has("work_items")
          ? draft.workItemsVersionByProject
          : { ...draft.workItemsVersionByProject };
        base[scope] = (base[scope] ?? 0) + 1;
        draft.workItemsVersionByProject = base;
        mutatedMaps.add("work_items");
        domainSums.set("work_items", (domainSums.get("work_items") ?? 0) + 1);
        return true;
      }
      case "org_members": {
        if (!scope) return false;
        const base = mutatedMaps.has("org_members")
          ? draft.orgMembersVersionByProject
          : { ...draft.orgMembersVersionByProject };
        base[scope] = (base[scope] ?? 0) + 1;
        draft.orgMembersVersionByProject = base;
        mutatedMaps.add("org_members");
        domainSums.set("org_members", (domainSums.get("org_members") ?? 0) + 1);
        return true;
      }
      case "org_messages": {
        if (!scope) return false;
        const base = mutatedMaps.has("org_messages")
          ? draft.orgMessagesVersionByProject
          : { ...draft.orgMessagesVersionByProject };
        base[scope] = (base[scope] ?? 0) + 1;
        draft.orgMessagesVersionByProject = base;
        mutatedMaps.add("org_messages");
        domainSums.set("org_messages", (domainSums.get("org_messages") ?? 0) + 1);
        return true;
      }
      case "org_turns": {
        if (!scope) return false;
        const base = mutatedMaps.has("org_turns")
          ? draft.orgTurnsVersionByProject
          : { ...draft.orgTurnsVersionByProject };
        base[scope] = (base[scope] ?? 0) + 1;
        draft.orgTurnsVersionByProject = base;
        mutatedMaps.add("org_turns");
        domainSums.set("org_turns", (domainSums.get("org_turns") ?? 0) + 1);
        return true;
      }
      case "dispatch": {
        if (!scope) return false;
        const base = mutatedMaps.has("dispatch")
          ? draft.dispatchVersionByProject
          : { ...draft.dispatchVersionByProject };
        base[scope] = (base[scope] ?? 0) + 1;
        draft.dispatchVersionByProject = base;
        mutatedMaps.add("dispatch");
        domainSums.set("dispatch", (domainSums.get("dispatch") ?? 0) + 1);
        return true;
      }
      case "docs": {
        if (!scope) return false;
        const base = mutatedMaps.has("docs")
          ? draft.docsVersionByProject
          : { ...draft.docsVersionByProject };
        base[scope] = (base[scope] ?? 0) + 1;
        draft.docsVersionByProject = base;
        mutatedMaps.add("docs");
        domainSums.set("docs", (domainSums.get("docs") ?? 0) + 1);
        return true;
      }
      case "org_inbox": {
        draft.orgInboxVersion += 1;
        mutatedMaps.add("org_inbox");
        domainSums.set("org_inbox", draft.orgInboxVersion);
        return true;
      }
      case "global_board": {
        draft.globalBoardVersion += 1;
        mutatedMaps.add("global_board");
        domainSums.set("global_board", draft.globalBoardVersion);
        return true;
      }
      case "global_dispatch": {
        draft.globalDispatchVersion += 1;
        mutatedMaps.add("global_dispatch");
        domainSums.set("global_dispatch", draft.globalDispatchVersion);
        return true;
      }
      case "task_details": {
        draft.taskDetailsVersion += 1;
        if (scope) {
          const base = mutatedMaps.has("task_details")
            ? draft.taskVersionById
            : { ...draft.taskVersionById };
          base[scope] = (base[scope] ?? 0) + 1;
          draft.taskVersionById = base;
        }
        mutatedMaps.add("task_details");
        domainSums.set("task_details", draft.taskDetailsVersion);
        return true;
      }
    }
  };

  const notifyTargets = (
    domains: ReadonlySet<InvalidationDomain>,
    keys: ReadonlySet<string>,
  ): void => {
    const toNotify = new Set<Listener>();
    for (const listener of globalListeners) {
      toNotify.add(listener);
    }
    for (const domain of domains) {
      const set = domainListeners.get(domain);
      if (set) {
        for (const listener of set) {
          toNotify.add(listener);
        }
      }
    }
    for (const key of keys) {
      const set = keyListeners.get(key);
      if (set) {
        for (const listener of set) {
          toNotify.add(listener);
        }
      }
    }
    for (const listener of toNotify) {
      listener();
    }
  };

  const clearFlushTimer = (): void => {
    if (flushTimer !== null) {
      clearTimeout(flushTimer);
      flushTimer = null;
    }
  };

  const commitBatch = (targets: ReadonlyArray<InvalidationTarget>, now: number): void => {
    if (targets.length === 0) return;
    const nextDraft: InvalidationSnapshot = { ...snapshot };
    const mutatedDomains = new Set<InvalidationDomain>();
    const mutatedKeys = new Set<string>();
    const seenKeys = new Set<string>();
    let changed = false;

    for (const target of targets) {
      const k = listenerKey(target.domain, target.scopeKey);
      if (seenKeys.has(k)) continue;
      seenKeys.add(k);
      if (applyTargetToSnapshot(nextDraft, mutatedDomains, target)) {
        changed = true;
        mutatedKeys.add(k);
        mutatedKeys.add(listenerKey(target.domain, undefined));
        lastFlushedAtByKey.set(k, now);
      }
    }
    if (!changed) return;
    snapshot = nextDraft;
    notifyTargets(mutatedDomains, mutatedKeys);
  };

  const scheduleFlushTimer = (now: number): void => {
    if (pendingTargetsByKey.size === 0 || coalesceWindowMs <= 0) {
      clearFlushTimer();
      return;
    }
    let earliestDueAt = Number.POSITIVE_INFINITY;
    for (const key of pendingTargetsByKey.keys()) {
      const last = lastFlushedAtByKey.get(key) ?? 0;
      const dueAt = last + coalesceWindowMs;
      if (dueAt < earliestDueAt) {
        earliestDueAt = dueAt;
      }
    }
    const delay = Math.max(0, earliestDueAt - now);
    clearFlushTimer();
    flushTimer = setTimeout(() => {
      flushTimer = null;
      const tickNow = Date.now();
      const dueTargets: InvalidationTarget[] = [];
      for (const [key, target] of Array.from(pendingTargetsByKey.entries())) {
        const last = lastFlushedAtByKey.get(key) ?? 0;
        if (tickNow - last >= coalesceWindowMs) {
          dueTargets.push(target);
          pendingTargetsByKey.delete(key);
        }
      }
      if (dueTargets.length > 0) {
        commitBatch(dueTargets, tickNow);
      }
      if (pendingTargetsByKey.size > 0) {
        scheduleFlushTimer(tickNow);
      }
    }, delay);
  };

  const flushPending = (): void => {
    clearFlushTimer();
    if (pendingTargetsByKey.size === 0) return;
    const dueTargets = Array.from(pendingTargetsByKey.values());
    pendingTargetsByKey.clear();
    commitBatch(dueTargets, Date.now());
  };

  const invalidateMany = (targets: ReadonlyArray<InvalidationTarget>): void => {
    if (targets.length === 0) return;
    if (coalesceWindowMs <= 0) {
      commitBatch(targets, Date.now());
      return;
    }
    const now = Date.now();
    const immediate: InvalidationTarget[] = [];
    const seenImmediate = new Set<string>();
    let queuedAny = false;

    for (const target of targets) {
      const k = listenerKey(target.domain, target.scopeKey);
      const last = lastFlushedAtByKey.get(k);
      if (last === undefined || now - last >= coalesceWindowMs) {
        if (!seenImmediate.has(k)) {
          seenImmediate.add(k);
          immediate.push(target);
        }
        pendingTargetsByKey.delete(k);
      } else {
        pendingTargetsByKey.set(k, target);
        queuedAny = true;
      }
    }

    if (immediate.length > 0) {
      commitBatch(immediate, now);
    }
    if (queuedAny) {
      scheduleFlushTimer(now);
    }
  };

  const invalidate = (
    domain: InvalidationDomain,
    scopeKey?: string,
    reason?: string,
  ): void => {
    invalidateMany([{ domain, scopeKey, reason }]);
  };

  const getVersion = (domain: InvalidationDomain, scopeKey?: string): number => {
    const scope = scopeKey?.trim() || "";
    switch (domain) {
      case "work_items":
        return scope
          ? (snapshot.workItemsVersionByProject[scope] ?? 0)
          : sumRecordValues(snapshot.workItemsVersionByProject);
      case "org_members":
        return scope
          ? (snapshot.orgMembersVersionByProject[scope] ?? 0)
          : sumRecordValues(snapshot.orgMembersVersionByProject);
      case "org_messages":
        return scope
          ? (snapshot.orgMessagesVersionByProject[scope] ?? 0)
          : sumRecordValues(snapshot.orgMessagesVersionByProject);
      case "org_turns":
        return scope
          ? (snapshot.orgTurnsVersionByProject[scope] ?? 0)
          : sumRecordValues(snapshot.orgTurnsVersionByProject);
      case "dispatch":
        return scope
          ? (snapshot.dispatchVersionByProject[scope] ?? 0)
          : sumRecordValues(snapshot.dispatchVersionByProject);
      case "docs":
        return scope
          ? (snapshot.docsVersionByProject[scope] ?? 0)
          : sumRecordValues(snapshot.docsVersionByProject);
      case "org_inbox":
        return snapshot.orgInboxVersion;
      case "global_board":
        return snapshot.globalBoardVersion;
      case "global_dispatch":
        return snapshot.globalDispatchVersion;
      case "task_details":
        return scope
          ? (snapshot.taskVersionById[scope] ?? 0)
          : snapshot.taskDetailsVersion;
    }
  };

  const getDomainSum = (domain: InvalidationDomain): number => {
    return domainSums.get(domain) ?? getVersion(domain);
  };

  const getSnapshot = (): InvalidationSnapshot => snapshot;

  const subscribe = (listener: Listener): (() => void) => {
    globalListeners.add(listener);
    return () => {
      globalListeners.delete(listener);
    };
  };

  const subscribeDomain = (
    domain: InvalidationDomain,
    listener: Listener,
  ): (() => void) => {
    let set = domainListeners.get(domain);
    if (!set) {
      set = new Set();
      domainListeners.set(domain, set);
    }
    set.add(listener);
    return () => {
      const current = domainListeners.get(domain);
      if (!current) return;
      current.delete(listener);
      if (current.size === 0) {
        domainListeners.delete(domain);
      }
    };
  };

  const subscribeKey = (
    domain: InvalidationDomain,
    scopeKey: string | undefined,
    listener: Listener,
  ): (() => void) => {
    const key = listenerKey(domain, scopeKey);
    let set = keyListeners.get(key);
    if (!set) {
      set = new Set();
      keyListeners.set(key, set);
    }
    set.add(listener);
    return () => {
      const current = keyListeners.get(key);
      if (!current) return;
      current.delete(listener);
      if (current.size === 0) {
        keyListeners.delete(key);
      }
    };
  };

  const reset = (): void => {
    clearFlushTimer();
    lastFlushedAtByKey.clear();
    pendingTargetsByKey.clear();
    snapshot = createInitialSnapshot();
    domainSums.clear();
    const allDomains = new Set<InvalidationDomain>([
      "work_items",
      "org_members",
      "org_messages",
      "org_turns",
      "org_inbox",
      "dispatch",
      "global_board",
      "global_dispatch",
      "task_details",
      "docs",
    ]);
    const allKeys = new Set<string>(keyListeners.keys());
    notifyTargets(allDomains, allKeys);
  };

  return {
    invalidate,
    invalidateMany,
    flushPending,
    getVersion,
    getDomainSum,
    getSnapshot,
    subscribe,
    subscribeKey,
    subscribeDomain,
    reset,
  };
}

export const studioInvalidationBus = createInvalidationBus({
  coalesceWindowMs: DEFAULT_INVALIDATION_COALESCE_MS,
});

export function invalidateDomain(
  domain: InvalidationDomain,
  scopeKey?: string,
  reason?: string,
): void {
  studioInvalidationBus.invalidate(domain, scopeKey, reason);
}

export function invalidateDomains(
  targets: ReadonlyArray<InvalidationTarget>,
): void {
  studioInvalidationBus.invalidateMany(targets);
}

export function resetInvalidationBus(): void {
  studioInvalidationBus.reset();
}

export function useInvalidationVersion(
  domain: InvalidationDomain,
  scopeKey?: string,
  bus: InvalidationBus = studioInvalidationBus,
): number {
  return useSyncExternalStore(
    (listener) => bus.subscribeKey(domain, scopeKey, listener),
    () => bus.getVersion(domain, scopeKey),
    () => 0,
  );
}

export function useDomainVersionSum(
  domain: InvalidationDomain,
  bus: InvalidationBus = studioInvalidationBus,
): number {
  return useSyncExternalStore(
    (listener) => bus.subscribeDomain(domain, listener),
    () => bus.getDomainSum(domain),
    () => 0,
  );
}

export function useInvalidationSnapshot(
  bus: InvalidationBus = studioInvalidationBus,
): InvalidationSnapshot {
  return useSyncExternalStore(bus.subscribe, bus.getSnapshot, bus.getSnapshot);
}

export function emitStudioWindowEvent<K extends keyof StudioWindowEventMap>(
  eventName: K,
  detail: StudioWindowEventMap[K],
): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(eventName, { detail }));
}

export function subscribeStudioWindowEvent<
  K extends keyof StudioWindowEventMap,
>(
  eventName: K,
  handler: (detail: StudioWindowEventMap[K]) => void,
): () => void {
  if (typeof window === "undefined") return () => {};
  const wrapped = (ev: Event) => {
    handler((ev as CustomEvent<StudioWindowEventMap[K]>).detail);
  };
  window.addEventListener(eventName, wrapped);
  return () => {
    window.removeEventListener(eventName, wrapped);
  };
}

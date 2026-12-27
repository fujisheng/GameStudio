import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Project, ProjectOrgMember, WorkItem } from "@gamestudio/protocol";
import { api, type ProjectDispatchState, type WorkerJob } from "../api";
import { useOptionalStudio } from "../store";
import type { WorkspaceScope } from "./workspace-scope";

interface ScopedProjectCacheEntry {
  workItems: WorkItem[];
  jobs: WorkerJob[];
  dispatchState: ProjectDispatchState | null;
  members: ProjectOrgMember[];
  workItemsVersion: number;
  dispatchVersion: number;
  membersVersion: number;
  loadedWorkItems: boolean;
  loadedDispatch: boolean;
  loadedMembers: boolean;
  fetchedAt: number;
}

const projectCache = new Map<string, ScopedProjectCacheEntry>();
const cacheListeners = new Set<() => void>();
let cacheRevision = 0;

function emitCacheChange(): void {
  cacheRevision += 1;
  for (const listener of cacheListeners) {
    listener();
  }
}

function getOrCreateEntry(projectId: string): ScopedProjectCacheEntry {
  let entry = projectCache.get(projectId);
  if (!entry) {
    entry = {
      workItems: [],
      jobs: [],
      dispatchState: null,
      members: [],
      workItemsVersion: -1,
      dispatchVersion: -1,
      membersVersion: -1,
      loadedWorkItems: false,
      loadedDispatch: false,
      loadedMembers: false,
      fetchedAt: 0,
    };
    projectCache.set(projectId, entry);
  }
  return entry;
}

const inFlightByKey = new Map<string, Promise<void>>();
const seqByProject = new Map<string, number>();

async function fetchProjectSlice(
  projectId: string,
  opts: {
    needWorkItems: boolean;
    needDispatch: boolean;
    needMembers: boolean;
    wiVer: number;
    dpVer: number;
    memVer: number;
    force?: boolean;
  },
): Promise<void> {
  if (!projectId) return;
  const entry = getOrCreateEntry(projectId);
  const fetchWi =
    opts.needWorkItems &&
    (opts.force || !entry.loadedWorkItems || entry.workItemsVersion !== opts.wiVer);
  const fetchDp =
    opts.needDispatch &&
    (opts.force || !entry.loadedDispatch || entry.dispatchVersion !== opts.dpVer);
  const fetchMem =
    opts.needMembers &&
    (opts.force || !entry.loadedMembers || entry.membersVersion !== opts.memVer);

  if (!fetchWi && !fetchDp && !fetchMem) return;

  const inflightKey = `${projectId}:${fetchWi ? 1 : 0}:${fetchDp ? 1 : 0}:${fetchMem ? 1 : 0}:${opts.wiVer}:${opts.dpVer}:${opts.memVer}:${opts.force ? "f" : "n"}`;
  if (!opts.force) {
    const existingPromise = inFlightByKey.get(inflightKey);
    if (existingPromise) return existingPromise;
  }

  const reqSeq = (seqByProject.get(projectId) ?? 0) + 1;
  seqByProject.set(projectId, reqSeq);

  const promise = (async () => {
    let changed = false;
    const tasks: Array<Promise<void>> = [];

    if (fetchWi && typeof api.listWorkItems === "function") {
      tasks.push(
        api
          .listWorkItems(projectId)
          .then((res) => {
            if ((seqByProject.get(projectId) ?? 0) > reqSeq) return;
            const cur = getOrCreateEntry(projectId);
            const rawItems = Array.isArray(res?.items) ? res.items : [];
            cur.workItems = rawItems.map((it) =>
              it.projectId ? it : { ...it, projectId },
            );
            cur.workItemsVersion = opts.wiVer;
            cur.loadedWorkItems = true;
            cur.fetchedAt = Date.now();
            changed = true;
          })
          .catch(() => {
            if ((seqByProject.get(projectId) ?? 0) > reqSeq) return;
            const cur = getOrCreateEntry(projectId);
            cur.workItemsVersion = opts.wiVer;
            cur.loadedWorkItems = true;
          }),
      );
    }

    if (fetchDp && typeof api.getProjectDispatch === "function") {
      tasks.push(
        api
          .getProjectDispatch(projectId, { messageLimit: 1 })
          .then((res) => {
            if ((seqByProject.get(projectId) ?? 0) > reqSeq) return;
            const cur = getOrCreateEntry(projectId);
            cur.dispatchState = res ?? null;
            const rawJobs = Array.isArray(res?.jobs) ? res.jobs : [];
            cur.jobs = rawJobs.map((j) =>
              j.projectId ? j : { ...j, projectId },
            );
            cur.dispatchVersion = opts.dpVer;
            cur.loadedDispatch = true;
            cur.fetchedAt = Date.now();
            changed = true;
          })
          .catch(() => {
            if ((seqByProject.get(projectId) ?? 0) > reqSeq) return;
            const cur = getOrCreateEntry(projectId);
            cur.dispatchVersion = opts.dpVer;
            cur.loadedDispatch = true;
          }),
      );
    }

    if (fetchMem && typeof api.listProjectOrgMembers === "function") {
      tasks.push(
        api
          .listProjectOrgMembers(projectId)
          .then((res) => {
            if ((seqByProject.get(projectId) ?? 0) > reqSeq) return;
            const cur = getOrCreateEntry(projectId);
            cur.members = Array.isArray(res?.members) ? res.members : [];
            cur.membersVersion = opts.memVer;
            cur.loadedMembers = true;
            cur.fetchedAt = Date.now();
            changed = true;
          })
          .catch(() => {
            if ((seqByProject.get(projectId) ?? 0) > reqSeq) return;
            const cur = getOrCreateEntry(projectId);
            cur.membersVersion = opts.memVer;
            cur.loadedMembers = true;
          }),
      );
    }

    await Promise.allSettled(tasks);
    if (changed) {
      emitCacheChange();
    }
  })().finally(() => {
    if (inFlightByKey.get(inflightKey) === promise) {
      inFlightByKey.delete(inflightKey);
    }
  });

  inFlightByKey.set(inflightKey, promise);
  return promise;
}

export function invalidateScopedWorkItemsCache(projectId?: string): void {
  if (projectId) {
    const entry = projectCache.get(projectId);
    if (entry) {
      entry.loadedWorkItems = false;
      entry.loadedDispatch = false;
      entry.loadedMembers = false;
      entry.workItemsVersion = -1;
      entry.dispatchVersion = -1;
      entry.membersVersion = -1;
    }
  } else {
    for (const entry of projectCache.values()) {
      entry.loadedWorkItems = false;
      entry.loadedDispatch = false;
      entry.loadedMembers = false;
      entry.workItemsVersion = -1;
      entry.dispatchVersion = -1;
      entry.membersVersion = -1;
    }
  }
  emitCacheChange();
}

export function resetScopedWorkItemsCacheForTests(): void {
  projectCache.clear();
  inFlightByKey.clear();
  seqByProject.clear();
  cacheRevision = 0;
}

export interface UseScopedWorkItemsOptions {
  enabled?: boolean;
  includeDispatch?: boolean;
  includeMembers?: boolean;
}

export interface UseScopedWorkItemsResult {
  workItemsByProject: Map<string, WorkItem[]>;
  allWorkItems: WorkItem[];
  jobsByProject: Map<string, WorkerJob[]>;
  allJobs: WorkerJob[];
  dispatchStateByProject: Map<string, ProjectDispatchState | null>;
  membersByProject: Map<string, ProjectOrgMember[]>;
  allMembers: ProjectOrgMember[];
  projectNameById: Map<string, string>;
  loading: boolean;
  refreshProject: (projectId: string) => Promise<void>;
  refreshAll: () => Promise<void>;
}

/**
 * Shared work-items / jobs / members aggregator for both `scope="all"` and `scope="project"`.
 * Uses a module-level cache keyed by projectId + store version so Col 2 and Col 3 stay synchronized
 * with zero duplicate fetches and guaranteed real `projectId` attribution on every entity.
 */
export function useScopedWorkItems(
  scope: WorkspaceScope,
  projects: ReadonlyArray<Project>,
  options?: UseScopedWorkItemsOptions,
): UseScopedWorkItemsResult {
  const studio = useOptionalStudio();
  const enabled = options?.enabled ?? true;
  const includeDispatch = options?.includeDispatch ?? true;
  const includeMembers = options?.includeMembers ?? true;

  const [rev, setRev] = useState(cacheRevision);
  const [loading, setLoading] = useState(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    const listener = () => {
      if (mountedRef.current) setRev(cacheRevision);
    };
    cacheListeners.add(listener);
    return () => {
      mountedRef.current = false;
      cacheListeners.delete(listener);
    };
  }, []);

  const targetProjectIds = useMemo(() => {
    if (scope.kind === "project") {
      return scope.projectId ? [scope.projectId] : [];
    }
    return projects.map((p) => p.id).filter(Boolean);
  }, [projects, scope]);

  const targetIdsKey = targetProjectIds.join("|");
  const wiVersions = studio?.workItemsVersionByProject;
  const dpVersions = studio?.dispatchVersionByProject;
  const memVersions = studio?.orgMembersVersionByProject;

  const versionFingerprint = useMemo(
    () =>
      targetProjectIds
        .map(
          (pid) =>
            `${pid}:${wiVersions?.[pid] ?? 0}:${dpVersions?.[pid] ?? 0}:${memVersions?.[pid] ?? 0}`,
        )
        .join(","),
    [dpVersions, memVersions, targetProjectIds, wiVersions],
  );

  useEffect(() => {
    if (!enabled || targetProjectIds.length === 0) {
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    const promises = targetProjectIds.map((pid) =>
      fetchProjectSlice(pid, {
        needWorkItems: true,
        needDispatch: includeDispatch,
        needMembers: includeMembers,
        wiVer: wiVersions?.[pid] ?? 0,
        dpVer: dpVersions?.[pid] ?? 0,
        memVer: memVersions?.[pid] ?? 0,
      }),
    );
    void Promise.allSettled(promises).finally(() => {
      if (!cancelled && mountedRef.current) {
        setLoading(false);
      }
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, includeDispatch, includeMembers, targetIdsKey, versionFingerprint]);

  const refreshProject = useCallback(
    async (projectId: string) => {
      if (!projectId) return;
      await fetchProjectSlice(projectId, {
        needWorkItems: true,
        needDispatch: includeDispatch,
        needMembers: includeMembers,
        wiVer: wiVersions?.[projectId] ?? 0,
        dpVer: dpVersions?.[projectId] ?? 0,
        memVer: memVersions?.[projectId] ?? 0,
        force: true,
      });
    },
    [dpVersions, includeDispatch, includeMembers, memVersions, wiVersions],
  );

  const refreshAll = useCallback(async () => {
    if (targetProjectIds.length === 0) return;
    setLoading(true);
    try {
      await Promise.allSettled(
        targetProjectIds.map((pid) =>
          fetchProjectSlice(pid, {
            needWorkItems: true,
            needDispatch: includeDispatch,
            needMembers: includeMembers,
            wiVer: wiVersions?.[pid] ?? 0,
            dpVer: dpVersions?.[pid] ?? 0,
            memVer: memVersions?.[pid] ?? 0,
            force: true,
          }),
        ),
      );
    } finally {
      if (mountedRef.current) setLoading(false);
    }
  }, [dpVersions, includeDispatch, includeMembers, memVersions, targetProjectIds, wiVersions]);

  const projectNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const p of projects) {
      map.set(p.id, p.name);
    }
    return map;
  }, [projects]);

  const snapshot = useMemo(() => {
    void rev;
    const workItemsByProject = new Map<string, WorkItem[]>();
    const allWorkItems: WorkItem[] = [];
    const jobsByProject = new Map<string, WorkerJob[]>();
    const allJobs: WorkerJob[] = [];
    const dispatchStateByProject = new Map<string, ProjectDispatchState | null>();
    const membersByProject = new Map<string, ProjectOrgMember[]>();
    const allMembers: ProjectOrgMember[] = [];
    const seenMemberIds = new Set<string>();

    for (const pid of targetProjectIds) {
      const entry = projectCache.get(pid);
      const items = entry?.workItems ?? [];
      const jobs = entry?.jobs ?? [];
      const members = entry?.members ?? [];
      workItemsByProject.set(pid, items);
      jobsByProject.set(pid, jobs);
      dispatchStateByProject.set(pid, entry?.dispatchState ?? null);
      membersByProject.set(pid, members);
      allWorkItems.push(...items);
      allJobs.push(...jobs);
      for (const m of members) {
        const key = `${pid}:${m.memberId}`;
        if (!seenMemberIds.has(key)) {
          seenMemberIds.add(key);
          allMembers.push(m);
        }
      }
    }

    return {
      workItemsByProject,
      allWorkItems,
      jobsByProject,
      allJobs,
      dispatchStateByProject,
      membersByProject,
      allMembers,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rev, targetIdsKey]);

  return {
    ...snapshot,
    projectNameById,
    loading,
    refreshProject,
    refreshAll,
  };
}

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { isBotMemberKind, type ProjectOrgMember } from "@gamestudio/protocol";
import {
  ApiError,
  api,
  STUDIO_GLOBAL_SCOPE_ID,
  type ProjectDispatchState,
  type StudioGlobalDispatchState,
  type WorkerJob,
} from "../api";
import {
  listMemberAgents,
  subscribeMemberAgentsChanged,
  type MemberAgentRecord,
} from "../api-v3/member-agents";
import {
  GLOBAL_COMM_SCOPE,
  areCommScopesEqual,
  areUnifiedCommSelectionsEqual,
  commScopeKey,
  fromGlobalCommInlineTarget,
  fromProjectCommSelection,
  isGlobalCommScope,
  isGlobalOrgThreadsEnabled,
  listThreads,
  resolveCommScopeId,
  subscribeCommThreadsChanged,
  toCommScope,
  toGlobalCommInlineTarget,
  toProjectCommSelection,
  type CommScope,
  type CommScopeInput,
  type OrgThreadV3,
  type UnifiedCommSelection,
} from "../api-v3/threads";
import {
  useInvalidationSnapshot,
  type InvalidationSnapshot,
} from "../query/invalidation-bus";
import { useOptionalStudio } from "../store";
import {
  getCachedGlobalDispatch,
  setCachedGlobalDispatch,
} from "../view-cache";
import { resolveDirectorMember } from "./chat-bot-tree";

function isUnsupportedOrgEndpointError(err: unknown): boolean {
  return (
    err instanceof ApiError &&
    (err.status === 404 || err.status === 405 || err.status === 501)
  );
}

export {
  GLOBAL_COMM_SCOPE,
  areCommScopesEqual,
  areUnifiedCommSelectionsEqual,
  commScopeKey,
  fromGlobalCommInlineTarget,
  fromProjectCommSelection,
  isGlobalCommScope,
  resolveCommScopeId,
  toCommScope,
  toGlobalCommInlineTarget,
  toProjectCommSelection,
  type CommScope,
  type CommScopeInput,
  type UnifiedCommSelection,
};

export interface ScopedCommSlice {
  scope: CommScope;
  scopeKey: string;
  members: ProjectOrgMember[];
  enabledMembers: ProjectOrgMember[];
  directorMember: ProjectOrgMember | null;
  threads: OrgThreadV3[];
  jobs: WorkerJob[];
  memberAgentsByMemberId: Record<string, MemberAgentRecord[]>;
  loadedMemberAgentsByMemberId: Record<string, boolean>;
  loadingMemberAgentsByMemberId: Record<string, boolean>;
  dispatchState: ProjectDispatchState | null;
  globalDispatchState: StudioGlobalDispatchState | null;
  loaded: boolean;
  loading: boolean;
  loadedMembersThreads: boolean;
  loadedJobs: boolean;
  loadingMembersThreads: boolean;
  loadingJobs: boolean;
  error: string | null;
  fetchedAt: number;
}

interface InternalCommCacheEntry extends ScopedCommSlice {
  membersThreadsVersionKey: string;
  jobsVersionKey: string;
  memberAgentsVersionKeyByMemberId: Record<string, string>;
  memberAgentsSeqByMemberId: Record<string, number>;
  staleAfterIdle: boolean;
  membersThreadsSeq: number;
  jobsSeq: number;
  globalDispatchSeq: number;
}

const commCache = new Map<string, InternalCommCacheEntry>();
const cacheListeners = new Set<() => void>();
const subscriberCountByKey = new Map<string, number>();
const inFlightMembersThreads = new Map<string, Promise<void>>();
const pendingMembersThreadsVerByKey = new Map<string, string>();
const inFlightJobs = new Map<string, Promise<void>>();
const pendingJobsVerByKey = new Map<string, string>();
const inFlightMemberAgents = new Map<string, Promise<void>>();
const inFlightGlobalDispatch = new Map<string, Promise<void>>();
let pendingGlobalDispatchVer: string | null = null;
const latestVersionKeyByKey = new Map<string, { mt: string; jobs: string }>();
let cacheRevision = 0;
let threadsChangedBridgeInstalled = false;
let memberAgentsChangedBridgeInstalled = false;

function emitCacheChange(): void {
  cacheRevision += 1;
  for (const listener of cacheListeners) {
    listener();
  }
}

function createEntry(scope: CommScope): InternalCommCacheEntry {
  const key = commScopeKey(scope);
  return {
    scope,
    scopeKey: key,
    members: [],
    enabledMembers: [],
    directorMember: null,
    threads: [],
    jobs: [],
    memberAgentsByMemberId: {},
    loadedMemberAgentsByMemberId: {},
    loadingMemberAgentsByMemberId: {},
    dispatchState: null,
    globalDispatchState: null,
    loaded: false,
    loading: false,
    loadedMembersThreads: false,
    loadedJobs: false,
    loadingMembersThreads: false,
    loadingJobs: false,
    error: null,
    fetchedAt: 0,
    membersThreadsVersionKey: "",
    jobsVersionKey: "",
    memberAgentsVersionKeyByMemberId: {},
    memberAgentsSeqByMemberId: {},
    staleAfterIdle: false,
    membersThreadsSeq: 0,
    jobsSeq: 0,
    globalDispatchSeq: 0,
  };
}

function getOrCreateEntry(scopeInput: CommScopeInput): InternalCommCacheEntry {
  const scope = toCommScope(scopeInput);
  const key = commScopeKey(scope);
  let entry = commCache.get(key);
  if (!entry) {
    entry = createEntry(scope);
    commCache.set(key, entry);
  }
  return entry;
}

function syncDerivedMembers(entry: InternalCommCacheEntry, members: ProjectOrgMember[]): void {
  entry.members = members;
  entry.enabledMembers = members.filter((m) => m.enabled);
  entry.directorMember = resolveDirectorMember(entry.enabledMembers);
}

function syncDerivedFlags(entry: InternalCommCacheEntry): void {
  entry.loaded = entry.loadedMembersThreads || entry.loadedJobs;
  entry.loading = entry.loadingMembersThreads || entry.loadingJobs;
}

function retainScopeKey(key: string): void {
  subscriberCountByKey.set(key, (subscriberCountByKey.get(key) ?? 0) + 1);
  const entry = commCache.get(key);
  if (entry) {
    entry.staleAfterIdle = false;
  }
}

function evictScopeKey(key: string): void {
  commCache.delete(key);
  inFlightMembersThreads.delete(key);
  pendingMembersThreadsVerByKey.delete(key);
  inFlightJobs.delete(key);
  pendingJobsVerByKey.delete(key);
  inFlightGlobalDispatch.delete(key);
  if (key === commScopeKey(GLOBAL_COMM_SCOPE)) {
    pendingGlobalDispatchVer = null;
  }
  const prefix = `${key}::`;
  for (const agentKey of Array.from(inFlightMemberAgents.keys())) {
    if (agentKey.startsWith(prefix)) {
      inFlightMemberAgents.delete(agentKey);
    }
  }
  latestVersionKeyByKey.delete(key);
}

function releaseScopeKey(key: string): void {
  const next = Math.max(0, (subscriberCountByKey.get(key) ?? 0) - 1);
  if (next === 0) {
    subscriberCountByKey.delete(key);
    const entry = commCache.get(key);
    if (entry) {
      entry.staleAfterIdle = true;
    }
    queueMicrotask(() => {
      if ((subscriberCountByKey.get(key) ?? 0) === 0) {
        evictScopeKey(key);
      }
    });
  } else {
    subscriberCountByKey.set(key, next);
  }
}

function fetchMembersAndThreads(
  scopeInput: CommScopeInput,
  versionKey: string,
  opts?: { force?: boolean },
): Promise<void> {
  const scope = toCommScope(scopeInput);
  if (scope.kind === "project" && !scope.projectId) {
    return Promise.resolve();
  }
  const key = commScopeKey(scope);
  const entry = getOrCreateEntry(scope);
  const force = Boolean(opts?.force || entry.staleAfterIdle);

  if (scope.kind === "global" && !isGlobalOrgThreadsEnabled()) {
    entry.loadedMembersThreads = true;
    entry.loadingMembersThreads = false;
    entry.membersThreadsVersionKey = versionKey;
    entry.staleAfterIdle = false;
    syncDerivedFlags(entry);
    return Promise.resolve();
  }

  if (
    !force &&
    entry.loadedMembersThreads &&
    entry.membersThreadsVersionKey === versionKey
  ) {
    return Promise.resolve();
  }

  const existing = inFlightMembersThreads.get(key);
  if (existing && !force) {
    if (latestVersionKeyByKey.get(key)?.mt !== versionKey) {
      pendingMembersThreadsVerByKey.set(key, versionKey);
    }
    return existing;
  }
  if (existing && force && latestVersionKeyByKey.get(key)?.mt === versionKey && !entry.membersThreadsVersionKey) {
    return existing;
  }

  const prevLatest = latestVersionKeyByKey.get(key) ?? { mt: "", jobs: "" };
  latestVersionKeyByKey.set(key, { ...prevLatest, mt: versionKey });

  entry.staleAfterIdle = false;
  entry.loadingMembersThreads = true;
  entry.error = null;
  syncDerivedFlags(entry);
  emitCacheChange();

  const reqSeq = (entry.membersThreadsSeq += 1);
  const targetId = scope.kind === "project" ? scope.projectId : STUDIO_GLOBAL_SCOPE_ID;

  const promise = (async () => {
    try {
      const membersPromise =
        scope.kind === "project" && typeof api.listProjectOrgMembers === "function"
          ? api.listProjectOrgMembers(scope.projectId)
          : scope.kind === "global"
            ? (typeof api.listGlobalOrgMembers === "function"
                ? api.listGlobalOrgMembers().catch(() =>
                    typeof api.listProjectOrgMembers === "function"
                      ? api.listProjectOrgMembers(STUDIO_GLOBAL_SCOPE_ID)
                      : Promise.resolve({ members: [] as ProjectOrgMember[] }),
                  )
                : typeof api.listProjectOrgMembers === "function"
                  ? api.listProjectOrgMembers(STUDIO_GLOBAL_SCOPE_ID)
                  : Promise.resolve({ members: [] as ProjectOrgMember[] }))
            : Promise.resolve({ members: [] as ProjectOrgMember[] });
      const threadsPromise = listThreads(
        scope.kind === "project" ? targetId : GLOBAL_COMM_SCOPE,
      );

      const [memSettled, threadSettled] = await Promise.allSettled([
        membersPromise,
        threadsPromise,
      ]);
      const current = getOrCreateEntry(scope);
      if (current.membersThreadsSeq !== reqSeq) return;

      let firstError: string | null = null;
      if (memSettled.status === "fulfilled") {
        syncDerivedMembers(
          current,
          Array.isArray(memSettled.value?.members) ? memSettled.value.members : [],
        );
      } else if (!isUnsupportedOrgEndpointError(memSettled.reason)) {
        const err = memSettled.reason;
        firstError = err instanceof Error ? err.message : "加载成员列表失败";
      }

      if (threadSettled.status === "fulfilled") {
        current.threads = Array.isArray(threadSettled.value)
          ? threadSettled.value
          : [];
      } else if (!isUnsupportedOrgEndpointError(threadSettled.reason) && !firstError) {
        const err = threadSettled.reason;
        firstError = err instanceof Error ? err.message : "加载会话列表失败";
      }

      if (firstError === null) {
        current.membersThreadsVersionKey = versionKey;
      }
      current.loadedMembersThreads = true;
      current.loadingMembersThreads = false;
      current.fetchedAt = Date.now();
      current.error = firstError;
      syncDerivedFlags(current);
      emitCacheChange();
    } catch (err) {
      const current = getOrCreateEntry(scope);
      if (current.membersThreadsSeq !== reqSeq) return;
      current.loadedMembersThreads = true;
      current.loadingMembersThreads = false;
      current.error = err instanceof Error ? err.message : "加载会话数据失败";
      syncDerivedFlags(current);
      emitCacheChange();
    }
  })().finally(() => {
    if (inFlightMembersThreads.get(key) === promise) {
      inFlightMembersThreads.delete(key);
    }
    const pendingVer = pendingMembersThreadsVerByKey.get(key);
    if (pendingVer) {
      pendingMembersThreadsVerByKey.delete(key);
      if ((subscriberCountByKey.get(key) ?? 0) > 0 && pendingVer !== versionKey) {
        void fetchMembersAndThreads(scope, pendingVer, { force: true });
      }
    }
  });

  inFlightMembersThreads.set(key, promise);
  return promise;
}

function fetchProjectJobs(
  projectId: string,
  versionKey: string,
  opts?: { force?: boolean },
): Promise<void> {
  if (!projectId) return Promise.resolve();
  const scope: CommScope = { kind: "project", projectId };
  const key = commScopeKey(scope);
  const entry = getOrCreateEntry(scope);
  const force = Boolean(opts?.force || entry.staleAfterIdle);

  if (!force && entry.loadedJobs && entry.jobsVersionKey === versionKey) {
    return Promise.resolve();
  }

  const existing = inFlightJobs.get(key);
  if (existing && !force) {
    if (latestVersionKeyByKey.get(key)?.jobs !== versionKey) {
      pendingJobsVerByKey.set(key, versionKey);
    }
    return existing;
  }

  const prevLatest = latestVersionKeyByKey.get(key) ?? { mt: "", jobs: "" };
  latestVersionKeyByKey.set(key, { ...prevLatest, jobs: versionKey });

  entry.staleAfterIdle = false;
  entry.loadingJobs = true;
  syncDerivedFlags(entry);
  emitCacheChange();

  const reqSeq = (entry.jobsSeq += 1);

  const promise = (async () => {
    try {
      const res =
        typeof api.getProjectDispatch === "function"
          ? await api.getProjectDispatch(projectId, { messageLimit: 1 })
          : null;
      const current = getOrCreateEntry(scope);
      if (current.jobsSeq !== reqSeq) return;
      current.dispatchState = res ?? null;
      current.jobs = Array.isArray(res?.jobs) ? res.jobs : [];
      current.jobsVersionKey = versionKey;
      current.loadedJobs = true;
      current.loadingJobs = false;
      current.fetchedAt = Date.now();
      syncDerivedFlags(current);
      emitCacheChange();
    } catch {
      const current = getOrCreateEntry(scope);
      if (current.jobsSeq !== reqSeq) return;
      current.loadedJobs = true;
      current.loadingJobs = false;
      syncDerivedFlags(current);
      emitCacheChange();
    }
  })().finally(() => {
    if (inFlightJobs.get(key) === promise) {
      inFlightJobs.delete(key);
    }
    const pendingVer = pendingJobsVerByKey.get(key);
    if (pendingVer) {
      pendingJobsVerByKey.delete(key);
      if ((subscriberCountByKey.get(key) ?? 0) > 0 && pendingVer !== versionKey) {
        void fetchProjectJobs(projectId, pendingVer, { force: true });
      }
    }
  });

  inFlightJobs.set(key, promise);
  return promise;
}

function fetchGlobalDispatchSnapshot(
  versionKey: string,
  opts?: { force?: boolean },
): Promise<void> {
  const key = commScopeKey(GLOBAL_COMM_SCOPE);
  const entry = getOrCreateEntry(GLOBAL_COMM_SCOPE);
  const force = Boolean(opts?.force || entry.staleAfterIdle);

  if (
    !force &&
    entry.globalDispatchState &&
    entry.jobsVersionKey === versionKey
  ) {
    return Promise.resolve();
  }
  const existing = inFlightGlobalDispatch.get(key);
  if (existing && !force) {
    if (entry.jobsVersionKey !== versionKey) {
      pendingGlobalDispatchVer = versionKey;
    }
    return existing;
  }

  const reqSeq = (entry.globalDispatchSeq += 1);
  entry.loadingJobs = true;
  syncDerivedFlags(entry);

  const promise = (async () => {
    try {
      if (typeof api.getGlobalDispatch !== "function") return;
      const res = await api.getGlobalDispatch({ messageLimit: 40 });
      const current = getOrCreateEntry(GLOBAL_COMM_SCOPE);
      if (current.globalDispatchSeq !== reqSeq) return;
      setCachedGlobalDispatch(res);
      current.globalDispatchState = res;
      current.jobsVersionKey = versionKey;
      current.loadedJobs = true;
      current.loadingJobs = false;
      current.fetchedAt = Date.now();
      syncDerivedFlags(current);
      emitCacheChange();
    } catch {
      const current = getOrCreateEntry(GLOBAL_COMM_SCOPE);
      if (current.globalDispatchSeq !== reqSeq) return;
      current.loadingJobs = false;
      syncDerivedFlags(current);
      emitCacheChange();
    }
  })().finally(() => {
    if (inFlightGlobalDispatch.get(key) === promise) {
      inFlightGlobalDispatch.delete(key);
    }
    const pendingVer = pendingGlobalDispatchVer;
    if (pendingVer) {
      pendingGlobalDispatchVer = null;
      if ((subscriberCountByKey.get(key) ?? 0) > 0 && pendingVer !== versionKey) {
        void fetchGlobalDispatchSnapshot(pendingVer, { force: true });
      }
    }
  });

  inFlightGlobalDispatch.set(key, promise);
  return promise;
}

function resolveSelfHumanMemberId(
  entry: Pick<ScopedCommSlice, "enabledMembers"> | undefined,
  currentMemberId?: string | null,
  currentUserId?: string | null,
): string | null {
  if (!entry || (!currentMemberId && !currentUserId)) return null;
  const match = entry.enabledMembers.find(
    (m) =>
      !isBotMemberKind(m.kind) &&
      Boolean(
        (currentMemberId && m.memberId === currentMemberId) ||
          (currentUserId && m.userId === currentUserId),
      ),
  );
  return match?.memberId ?? null;
}

function fetchProjectMemberAgents(
  projectId: string,
  memberId: string,
  versionKey: string,
  opts?: { force?: boolean },
): Promise<void> {
  const pid = projectId.trim();
  const mid = memberId.trim();
  if (!pid || !mid) return Promise.resolve();
  const scope: CommScope = { kind: "project", projectId: pid };
  const key = commScopeKey(scope);
  const agentKey = `${key}::${mid}`;
  const entry = getOrCreateEntry(scope);
  const force = Boolean(opts?.force || entry.staleAfterIdle);

  if (
    !force &&
    entry.loadedMemberAgentsByMemberId[mid] &&
    entry.memberAgentsVersionKeyByMemberId[mid] === versionKey
  ) {
    return Promise.resolve();
  }

  const existing = inFlightMemberAgents.get(agentKey);
  if (existing && !force) {
    return existing;
  }

  entry.staleAfterIdle = false;
  entry.loadingMemberAgentsByMemberId = {
    ...entry.loadingMemberAgentsByMemberId,
    [mid]: true,
  };
  const nextSeq = (entry.memberAgentsSeqByMemberId[mid] ?? 0) + 1;
  entry.memberAgentsSeqByMemberId = {
    ...entry.memberAgentsSeqByMemberId,
    [mid]: nextSeq,
  };
  emitCacheChange();

  const promise = (async () => {
    try {
      const res = await listMemberAgents(pid, mid);
      const current = getOrCreateEntry(scope);
      if ((current.memberAgentsSeqByMemberId[mid] ?? 0) !== nextSeq) return;
      current.memberAgentsByMemberId = {
        ...current.memberAgentsByMemberId,
        [mid]: Array.isArray(res?.agents) ? res.agents : [],
      };
      current.memberAgentsVersionKeyByMemberId = {
        ...current.memberAgentsVersionKeyByMemberId,
        [mid]: versionKey,
      };
      current.loadedMemberAgentsByMemberId = {
        ...current.loadedMemberAgentsByMemberId,
        [mid]: true,
      };
      current.loadingMemberAgentsByMemberId = {
        ...current.loadingMemberAgentsByMemberId,
        [mid]: false,
      };
      emitCacheChange();
    } catch {
      const current = getOrCreateEntry(scope);
      if ((current.memberAgentsSeqByMemberId[mid] ?? 0) !== nextSeq) return;
      current.memberAgentsByMemberId = {
        ...current.memberAgentsByMemberId,
        [mid]: current.memberAgentsByMemberId[mid] ?? [],
      };
      current.memberAgentsVersionKeyByMemberId = {
        ...current.memberAgentsVersionKeyByMemberId,
        [mid]: versionKey,
      };
      current.loadedMemberAgentsByMemberId = {
        ...current.loadedMemberAgentsByMemberId,
        [mid]: true,
      };
      current.loadingMemberAgentsByMemberId = {
        ...current.loadingMemberAgentsByMemberId,
        [mid]: false,
      };
      emitCacheChange();
    }
  })().finally(() => {
    if (inFlightMemberAgents.get(agentKey) === promise) {
      inFlightMemberAgents.delete(agentKey);
    }
  });

  inFlightMemberAgents.set(agentKey, promise);
  return promise;
}

function ensureThreadsChangedBridge(): void {
  if (threadsChangedBridgeInstalled) return;
  threadsChangedBridgeInstalled = true;
  subscribeCommThreadsChanged((changedId) => {
    const scope = toCommScope(changedId);
    const key = commScopeKey(scope);
    if ((subscriberCountByKey.get(key) ?? 0) === 0) {
      return;
    }
    const ver = latestVersionKeyByKey.get(key)?.mt ?? "0:0:0";
    void fetchMembersAndThreads(scope, ver, { force: true });
  });
}

function ensureMemberAgentsChangedBridge(): void {
  if (memberAgentsChangedBridgeInstalled) return;
  memberAgentsChangedBridgeInstalled = true;
  subscribeMemberAgentsChanged(({ projectId, memberId }) => {
    const scope = toCommScope(projectId);
    if (scope.kind !== "project") return;
    const key = commScopeKey(scope);
    if ((subscriberCountByKey.get(key) ?? 0) === 0) {
      return;
    }
    const entry = commCache.get(key);
    const jobsVer = latestVersionKeyByKey.get(key)?.jobs ?? "0";
    const targetIds = memberId
      ? [memberId]
      : Object.keys(entry?.loadedMemberAgentsByMemberId ?? {});
    for (const mid of targetIds) {
      void fetchProjectMemberAgents(scope.projectId, mid, jobsVer, { force: true });
    }
  });
}

ensureThreadsChangedBridge();
ensureMemberAgentsChangedBridge();

function buildProjectMtVersionKey(
  projectId: string,
  studioMembersMap?: Record<string, number>,
  studioMessagesMap?: Record<string, number>,
  studioTurnsMap?: Record<string, number>,
  bus?: InvalidationSnapshot,
): string {
  const mem = Math.max(
    studioMembersMap?.[projectId] ?? 0,
    bus?.orgMembersVersionByProject?.[projectId] ?? 0,
  );
  const msg = Math.max(
    studioMessagesMap?.[projectId] ?? 0,
    bus?.orgMessagesVersionByProject?.[projectId] ?? 0,
  );
  const turn = Math.max(
    studioTurnsMap?.[projectId] ?? 0,
    bus?.orgTurnsVersionByProject?.[projectId] ?? 0,
  );
  return `${mem}:${msg}:${turn}`;
}

function buildProjectJobsVersionKey(
  projectId: string,
  studioDispatchMap?: Record<string, number>,
  bus?: InvalidationSnapshot,
): string {
  return String(
    Math.max(
      studioDispatchMap?.[projectId] ?? 0,
      bus?.dispatchVersionByProject?.[projectId] ?? 0,
    ),
  );
}

function snapshotEntry(entry: InternalCommCacheEntry): ScopedCommSlice {
  return {
    scope: entry.scope,
    scopeKey: entry.scopeKey,
    members: entry.members,
    enabledMembers: entry.enabledMembers,
    directorMember: entry.directorMember,
    threads: entry.threads,
    jobs: entry.jobs,
    memberAgentsByMemberId: entry.memberAgentsByMemberId,
    loadedMemberAgentsByMemberId: entry.loadedMemberAgentsByMemberId,
    loadingMemberAgentsByMemberId: entry.loadingMemberAgentsByMemberId,
    dispatchState: entry.dispatchState,
    globalDispatchState: entry.globalDispatchState,
    loaded: entry.loaded,
    loading: entry.loading,
    loadedMembersThreads: entry.loadedMembersThreads,
    loadedJobs: entry.loadedJobs,
    loadingMembersThreads: entry.loadingMembersThreads,
    loadingJobs: entry.loadingJobs,
    error: entry.error,
    fetchedAt: entry.fetchedAt,
  };
}

export function peekScopedCommSlice(
  scopeInput: CommScopeInput,
): ScopedCommSlice | null {
  const key = commScopeKey(scopeInput);
  const entry = commCache.get(key);
  return entry ? snapshotEntry(entry) : null;
}

export function updateScopedCommThreads(
  scopeInput: CommScopeInput,
  updater: (prev: OrgThreadV3[]) => OrgThreadV3[],
): void {
  const entry = getOrCreateEntry(scopeInput);
  entry.threads = updater(entry.threads);
  entry.loadedMembersThreads = true;
  syncDerivedFlags(entry);
  emitCacheChange();
}

export function upsertScopedCommThread(
  scopeInput: CommScopeInput,
  thread: OrgThreadV3,
): void {
  updateScopedCommThreads(scopeInput, (prev) => [
    thread,
    ...prev.filter((t) => t.id !== thread.id),
  ]);
}

export function removeScopedCommThread(
  scopeInput: CommScopeInput,
  threadId: string,
): void {
  updateScopedCommThreads(scopeInput, (prev) =>
    prev.filter((t) => t.id !== threadId),
  );
}

export function updateScopedCommMembers(
  scopeInput: CommScopeInput,
  updater: (prev: ProjectOrgMember[]) => ProjectOrgMember[],
): void {
  const entry = getOrCreateEntry(scopeInput);
  syncDerivedMembers(entry, updater(entry.members));
  entry.loadedMembersThreads = true;
  syncDerivedFlags(entry);
  emitCacheChange();
}

export function getScopedGlobalDispatchSnapshot(): StudioGlobalDispatchState | null {
  const entry = commCache.get(commScopeKey(GLOBAL_COMM_SCOPE));
  return entry?.globalDispatchState ?? getCachedGlobalDispatch() ?? null;
}

export function setScopedGlobalDispatchSnapshot(
  state: StudioGlobalDispatchState,
): void {
  setCachedGlobalDispatch(state);
  const entry = getOrCreateEntry(GLOBAL_COMM_SCOPE);
  entry.globalDispatchState = state;
  entry.loadedJobs = true;
  entry.loadingJobs = false;
  entry.fetchedAt = Date.now();
  syncDerivedFlags(entry);
  emitCacheChange();
}

export function invalidateScopedCommCache(scopeInput?: CommScopeInput): void {
  if (scopeInput !== undefined) {
    const key = commScopeKey(scopeInput);
    const entry = commCache.get(key);
    if (entry) {
      entry.loadedMembersThreads = false;
      entry.loadedJobs = false;
      entry.membersThreadsVersionKey = "";
      entry.jobsVersionKey = "";
      entry.loadedMemberAgentsByMemberId = {};
      entry.memberAgentsVersionKeyByMemberId = {};
      syncDerivedFlags(entry);
      const latest = latestVersionKeyByKey.get(key) ?? { mt: "0:0:0", jobs: "0" };
      if ((subscriberCountByKey.get(key) ?? 0) > 0) {
        if (entry.scope.kind === "project") {
          void fetchMembersAndThreads(entry.scope, latest.mt, { force: true });
          void fetchProjectJobs(entry.scope.projectId, latest.jobs, { force: true });
          for (const mid of Object.keys(entry.memberAgentsByMemberId)) {
            void fetchProjectMemberAgents(entry.scope.projectId, mid, latest.jobs, { force: true });
          }
        } else if (isGlobalOrgThreadsEnabled()) {
          void fetchMembersAndThreads(GLOBAL_COMM_SCOPE, latest.mt, { force: true });
        }
      }
    }
  } else {
    for (const entry of commCache.values()) {
      entry.loadedMembersThreads = false;
      entry.loadedJobs = false;
      entry.membersThreadsVersionKey = "";
      entry.jobsVersionKey = "";
      entry.loadedMemberAgentsByMemberId = {};
      entry.memberAgentsVersionKeyByMemberId = {};
      syncDerivedFlags(entry);
    }
  }
  emitCacheChange();
}

export function resetScopedCommDataCacheForTests(): void {
  commCache.clear();
  subscriberCountByKey.clear();
  inFlightMembersThreads.clear();
  pendingMembersThreadsVerByKey.clear();
  inFlightJobs.clear();
  inFlightMemberAgents.clear();
  inFlightGlobalDispatch.clear();
  latestVersionKeyByKey.clear();
  cacheRevision = 0;
}

export interface UseScopedCommDataOptions {
  enabled?: boolean;
  includeMembersThreads?: boolean;
  includeJobs?: boolean;
  includeMemberAgents?: boolean;
  includeGlobalDispatch?: boolean;
  projectIds?: ReadonlyArray<string>;
  activeProjectIds?: ReadonlyArray<string>;
}

export interface ScopedCommSnapshot extends ScopedCommSlice {
  projectSlices: Record<string, ScopedCommSlice>;
  ensureProjectLoaded: (
    projectId: string,
    opts?: { force?: boolean; includeJobs?: boolean },
  ) => Promise<void>;
  refresh: (targetProjectId?: string) => Promise<void>;
  refreshMemberAgents: (
    targetProjectId?: string,
    targetMemberId?: string,
  ) => Promise<void>;
  updateThreads: (
    updater: (prev: OrgThreadV3[]) => OrgThreadV3[],
    targetProjectId?: string,
  ) => void;
  upsertThread: (thread: OrgThreadV3, targetProjectId?: string) => void;
  removeThread: (threadId: string, targetProjectId?: string) => void;
  updateMembers: (
    updater: (prev: ProjectOrgMember[]) => ProjectOrgMember[],
    targetProjectId?: string,
  ) => void;
  setGlobalDispatchSnapshot: (state: StudioGlobalDispatchState) => void;
}

export function useScopedCommData(
  scopeInput: CommScope,
  options?: UseScopedCommDataOptions,
): ScopedCommSnapshot {
  const studio = useOptionalStudio();
  const busSnapshot = useInvalidationSnapshot();
  const enabled = options?.enabled ?? true;
  const includeMembersThreads = options?.includeMembersThreads ?? true;
  const includeJobs = options?.includeJobs ?? true;
  const includeMemberAgents = options?.includeMemberAgents ?? includeJobs;
  const includeGlobalDispatch = options?.includeGlobalDispatch ?? false;
  const currentMemberId = studio?.currentMemberId ?? null;
  const currentUserId = studio?.user?.id ?? null;

  const scope = useMemo(() => toCommScope(scopeInput), [scopeInput.kind, scopeInput.kind === "project" ? scopeInput.projectId : ""]);
  const scopeKey = commScopeKey(scope);
  const projectId = scope.kind === "project" ? scope.projectId : "";

  const [rev, setRev] = useState(cacheRevision);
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

  const trackedProjectIds = useMemo(() => {
    if (scope.kind === "project") {
      return projectId ? [projectId] : [];
    }
    const merged = new Set<string>();
    for (const id of options?.projectIds ?? []) {
      if (id) merged.add(id);
    }
    for (const id of options?.activeProjectIds ?? []) {
      if (id) merged.add(id);
    }
    return Array.from(merged);
  }, [options?.activeProjectIds, options?.projectIds, projectId, scope.kind]);

  const activeGlobalProjectIdsKey = (options?.activeProjectIds ?? []).filter(Boolean).join("|");
  const trackedKeysSignature = useMemo(() => {
    const keys: string[] = [];
    if (enabled) {
      if (scope.kind === "project" && projectId) {
        keys.push(commScopeKey(scope));
      } else if (scope.kind === "global") {
        keys.push(commScopeKey(GLOBAL_COMM_SCOPE));
        for (const pid of trackedProjectIds) {
          keys.push(commScopeKey({ kind: "project", projectId: pid }));
        }
      }
    }
    return keys.join(",");
  }, [enabled, projectId, scope, trackedProjectIds]);

  useEffect(() => {
    if (!trackedKeysSignature) return;
    const keys = trackedKeysSignature.split(",").filter(Boolean);
    for (const k of keys) {
      retainScopeKey(k);
    }
    return () => {
      for (const k of keys) {
        releaseScopeKey(k);
      }
    };
  }, [trackedKeysSignature]);

  const studioMembersVersions = studio?.orgMembersVersionByProject;
  const studioMessagesVersions = studio?.orgMessagesVersionByProject;
  const studioTurnsVersions = studio?.orgTurnsVersionByProject;
  const studioDispatchVersions = studio?.dispatchVersionByProject;
  const globalDispatchVer = String(
    Math.max(studio?.globalDispatchVersion ?? 0, busSnapshot.globalDispatchVersion),
  );
  const globalOrgMtVer = buildProjectMtVersionKey(
    STUDIO_GLOBAL_SCOPE_ID,
    studioMembersVersions,
    studioMessagesVersions,
    studioTurnsVersions,
    busSnapshot,
  );
  const globalOrgVersionKey = `${globalDispatchVer}:${globalOrgMtVer}`;

  const projectVersionSignature = useMemo(() => {
    if (scope.kind === "project") {
      if (!projectId) return "";
      const mt = buildProjectMtVersionKey(
        projectId,
        studioMembersVersions,
        studioMessagesVersions,
        studioTurnsVersions,
        busSnapshot,
      );
      const jobs = buildProjectJobsVersionKey(
        projectId,
        studioDispatchVersions,
        busSnapshot,
      );
      return `${projectId}:${mt}:${jobs}`;
    }
    const activeIds = activeGlobalProjectIdsKey ? activeGlobalProjectIdsKey.split("|") : [];
    return activeIds
      .map((pid) => {
        const mt = buildProjectMtVersionKey(
          pid,
          studioMembersVersions,
          studioMessagesVersions,
          studioTurnsVersions,
          busSnapshot,
        );
        const jobs = buildProjectJobsVersionKey(
          pid,
          studioDispatchVersions,
          busSnapshot,
        );
        return `${pid}:${mt}:${jobs}`;
      })
      .join("||");
  }, [
    activeGlobalProjectIdsKey,
    busSnapshot,
    projectId,
    scope.kind,
    studioDispatchVersions,
    studioMembersVersions,
    studioMessagesVersions,
    studioTurnsVersions,
  ]);

  useEffect(() => {
    if (!enabled) return;

    if (scope.kind === "project") {
      if (!projectId) return;
      const mtVer = buildProjectMtVersionKey(
        projectId,
        studioMembersVersions,
        studioMessagesVersions,
        studioTurnsVersions,
        busSnapshot,
      );
      const jobsVer = buildProjectJobsVersionKey(
        projectId,
        studioDispatchVersions,
        busSnapshot,
      );
      if (includeMembersThreads) {
        void fetchMembersAndThreads(scope, mtVer);
      }
      if (includeJobs) {
        void fetchProjectJobs(projectId, jobsVer);
      }
      return;
    }

    // Global scope: load global org members/threads (when enabled) + global dispatch + active project slices
    if (includeMembersThreads && isGlobalOrgThreadsEnabled()) {
      void fetchMembersAndThreads(GLOBAL_COMM_SCOPE, globalOrgVersionKey);
    }
    if (includeGlobalDispatch) {
      void fetchGlobalDispatchSnapshot(globalDispatchVer);
    }
    const activeIds = activeGlobalProjectIdsKey ? activeGlobalProjectIdsKey.split("|") : [];
    for (const pid of activeIds) {
      const mtVer = buildProjectMtVersionKey(
        pid,
        studioMembersVersions,
        studioMessagesVersions,
        studioTurnsVersions,
        busSnapshot,
      );
      const jobsVer = buildProjectJobsVersionKey(
        pid,
        studioDispatchVersions,
        busSnapshot,
      );
      if (includeMembersThreads) {
        void fetchMembersAndThreads({ kind: "project", projectId: pid }, mtVer);
      }
      if (includeJobs) {
        void fetchProjectJobs(pid, jobsVer);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    enabled,
    globalDispatchVer,
    globalOrgVersionKey,
    includeGlobalDispatch,
    includeJobs,
    includeMembersThreads,
    projectId,
    projectVersionSignature,
    scope.kind,
  ]);

  const memberAgentsSyncSignature = useMemo(() => {
    void rev;
    if (!enabled || !includeMemberAgents) return "";
    if (scope.kind === "project") {
      if (!projectId) return "";
      const entry = commCache.get(scopeKey);
      if (!entry?.loadedMembersThreads) return "";
      const selfMid = resolveSelfHumanMemberId(entry, currentMemberId, currentUserId);
      if (!selfMid) return "";
      const jobsVer = buildProjectJobsVersionKey(
        projectId,
        studioDispatchVersions,
        busSnapshot,
      );
      return `${projectId}::${selfMid}::${jobsVer}`;
    }
    const activeIds = activeGlobalProjectIdsKey ? activeGlobalProjectIdsKey.split("|") : [];
    const parts: string[] = [];
    for (const pid of activeIds) {
      const entry = commCache.get(commScopeKey({ kind: "project", projectId: pid }));
      if (!entry?.loadedMembersThreads) continue;
      const selfMid = resolveSelfHumanMemberId(entry, currentMemberId, currentUserId);
      if (!selfMid) continue;
      const jobsVer = buildProjectJobsVersionKey(
        pid,
        studioDispatchVersions,
        busSnapshot,
      );
      parts.push(`${pid}::${selfMid}::${jobsVer}`);
    }
    return parts.join("||");
  }, [
    activeGlobalProjectIdsKey,
    busSnapshot,
    currentMemberId,
    currentUserId,
    enabled,
    includeMemberAgents,
    projectId,
    rev,
    scope.kind,
    scopeKey,
    studioDispatchVersions,
  ]);

  useEffect(() => {
    if (!memberAgentsSyncSignature) return;
    for (const part of memberAgentsSyncSignature.split("||")) {
      const [pid, mid, jobsVer] = part.split("::");
      if (pid && mid) {
        void fetchProjectMemberAgents(pid, mid, jobsVer ?? "0");
      }
    }
  }, [memberAgentsSyncSignature]);

  const refreshMemberAgents = useCallback(
    async (targetProjectId?: string, targetMemberId?: string) => {
      const tasks: Array<Promise<void>> = [];
      const queueProject = (pid: string) => {
        if (!pid) return;
        const entry = commCache.get(commScopeKey({ kind: "project", projectId: pid }));
        const jobsVer = buildProjectJobsVersionKey(
          pid,
          studioDispatchVersions,
          busSnapshot,
        );
        const resolvedMid =
          targetMemberId?.trim() ||
          resolveSelfHumanMemberId(entry, currentMemberId, currentUserId);
        if (resolvedMid) {
          tasks.push(
            fetchProjectMemberAgents(pid, resolvedMid, jobsVer, { force: true }),
          );
        }
        tasks.push(fetchProjectJobs(pid, jobsVer, { force: true }));
      };
      if (targetProjectId) {
        queueProject(targetProjectId);
      } else if (scope.kind === "project") {
        queueProject(projectId);
      } else {
        const activeIds = activeGlobalProjectIdsKey ? activeGlobalProjectIdsKey.split("|") : [];
        for (const pid of activeIds) {
          queueProject(pid);
        }
      }
      await Promise.allSettled(tasks);
    },
    [
      activeGlobalProjectIdsKey,
      busSnapshot,
      currentMemberId,
      currentUserId,
      projectId,
      scope.kind,
      studioDispatchVersions,
    ],
  );

  const ensureProjectLoaded = useCallback(
    async (
      targetPid: string,
      loadOpts?: { force?: boolean; includeJobs?: boolean },
    ) => {
      if (!targetPid) return;
      const mtVer = buildProjectMtVersionKey(
        targetPid,
        studioMembersVersions,
        studioMessagesVersions,
        studioTurnsVersions,
        busSnapshot,
      );
      const jobsVer = buildProjectJobsVersionKey(
        targetPid,
        studioDispatchVersions,
        busSnapshot,
      );
      const tasks: Array<Promise<void>> = [];
      if (includeMembersThreads) {
        tasks.push(
          fetchMembersAndThreads({ kind: "project", projectId: targetPid }, mtVer, {
            force: loadOpts?.force,
          }),
        );
      }
      if (loadOpts?.includeJobs ?? includeJobs) {
        tasks.push(
          fetchProjectJobs(targetPid, jobsVer, { force: loadOpts?.force }),
        );
      }
      await Promise.allSettled(tasks);
    },
    [
      busSnapshot,
      includeJobs,
      includeMembersThreads,
      studioDispatchVersions,
      studioMembersVersions,
      studioMessagesVersions,
      studioTurnsVersions,
    ],
  );

  const refresh = useCallback(
    async (targetProjectId?: string) => {
      if (targetProjectId) {
        await ensureProjectLoaded(targetProjectId, { force: true });
        return;
      }
      if (scope.kind === "project") {
        if (!projectId) return;
        await ensureProjectLoaded(projectId, { force: true });
        return;
      }
      const tasks: Array<Promise<void>> = [];
      if (includeMembersThreads && isGlobalOrgThreadsEnabled()) {
        tasks.push(
          fetchMembersAndThreads(GLOBAL_COMM_SCOPE, globalOrgVersionKey, {
            force: true,
          }),
        );
      }
      if (includeGlobalDispatch) {
        tasks.push(
          fetchGlobalDispatchSnapshot(globalDispatchVer, { force: true }),
        );
      }
      const activeIds = activeGlobalProjectIdsKey ? activeGlobalProjectIdsKey.split("|") : [];
      for (const pid of activeIds) {
        tasks.push(ensureProjectLoaded(pid, { force: true }));
      }
      await Promise.allSettled(tasks);
    },
    [
      activeGlobalProjectIdsKey,
      ensureProjectLoaded,
      globalDispatchVer,
      globalOrgVersionKey,
      includeGlobalDispatch,
      includeMembersThreads,
      projectId,
      scope.kind,
    ],
  );

  const resolveMutationScope = useCallback(
    (targetProjectId?: string): CommScope =>
      targetProjectId
        ? toCommScope(targetProjectId)
        : scope,
    [scope],
  );

  const updateThreads = useCallback(
    (updater: (prev: OrgThreadV3[]) => OrgThreadV3[], targetProjectId?: string) => {
      updateScopedCommThreads(resolveMutationScope(targetProjectId), updater);
    },
    [resolveMutationScope],
  );

  const upsertThread = useCallback(
    (thread: OrgThreadV3, targetProjectId?: string) => {
      upsertScopedCommThread(resolveMutationScope(targetProjectId), thread);
    },
    [resolveMutationScope],
  );

  const removeThread = useCallback(
    (threadId: string, targetProjectId?: string) => {
      removeScopedCommThread(resolveMutationScope(targetProjectId), threadId);
    },
    [resolveMutationScope],
  );

  const updateMembers = useCallback(
    (
      updater: (prev: ProjectOrgMember[]) => ProjectOrgMember[],
      targetProjectId?: string,
    ) => {
      updateScopedCommMembers(resolveMutationScope(targetProjectId), updater);
    },
    [resolveMutationScope],
  );

  const snapshot = useMemo(() => {
    void rev;
    const baseEntry = commCache.get(scopeKey);
    const baseSlice: ScopedCommSlice = baseEntry
      ? snapshotEntry(baseEntry)
      : {
          scope,
          scopeKey,
          members: [],
          enabledMembers: [],
          directorMember: null,
          threads: [],
          jobs: [],
          memberAgentsByMemberId: {},
          loadedMemberAgentsByMemberId: {},
          loadingMemberAgentsByMemberId: {},
          dispatchState: null,
          globalDispatchState:
            scope.kind === "global" ? getCachedGlobalDispatch() ?? null : null,
          loaded: false,
          loading: false,
          loadedMembersThreads: false,
          loadedJobs: false,
          loadingMembersThreads: false,
          loadingJobs: false,
          error: null,
          fetchedAt: 0,
        };
    const projectSlices: Record<string, ScopedCommSlice> = {};
    for (const pid of trackedProjectIds) {
      const entry = commCache.get(commScopeKey({ kind: "project", projectId: pid }));
      if (entry) {
        projectSlices[pid] = snapshotEntry(entry);
      }
    }
    return { baseSlice, projectSlices };
  }, [rev, scope, scopeKey, trackedProjectIds]);

  return {
    ...snapshot.baseSlice,
    projectSlices: snapshot.projectSlices,
    ensureProjectLoaded,
    refresh,
    refreshMemberAgents,
    updateThreads,
    upsertThread,
    removeThread,
    updateMembers,
    setGlobalDispatchSnapshot: setScopedGlobalDispatchSnapshot,
  };
}

import type { Project, User } from "@gamestudio/protocol";
import type {
  DispatchMessage,
  DispatchOverview,
  ProjectDispatchState,
  ProjectDispatchThread,
} from "./api";
import { getServerBaseUrl } from "./runtime";

const SELECTED_PROJECT_KEY = "gamestudio_selected_project_id";
const WORKSPACE_SNAPSHOT_KEY = "gamestudio_workspace_snapshot_v1";
const DISPATCH_CACHE_KEY = "gamestudio_dispatch_cache_v1";
const SNAPSHOT_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_CACHED_PROJECTS = 3;
const MAX_CACHED_MESSAGES_PER_PROJECT = 30;

export interface PersistedWorkspaceSnapshot {
  version: 1;
  serverUrl: string;
  savedAt: number;
  user: User;
  producerMemberId: string | null;
  projects: Project[];
  dispatchOverview: DispatchOverview;
  selectedProjectId: "all" | string;
}

interface PersistedDispatchCacheMap {
  version: 1;
  serverUrl: string;
  entries: Record<
    string,
    {
      savedAt: number;
      state: ProjectDispatchState;
    }
  >;
}

const memoryDispatchCache = new Map<string, ProjectDispatchState>();

function normalizeScopeServerUrl(): string {
  return getServerBaseUrl().trim().replace(/\/+$/, "");
}

function getDispatchMemoryKey(serverUrl: string, projectId: string): string {
  return `${serverUrl}::${projectId}`;
}

export function readPersistedSelectedProjectId(): "all" | string {
  if (typeof window === "undefined") {
    return "all";
  }
  try {
    const raw = window.localStorage.getItem(SELECTED_PROJECT_KEY)?.trim();
    return raw && raw.length > 0 ? raw : "all";
  } catch {
    return "all";
  }
}

export function writePersistedSelectedProjectId(projectId: "all" | string): void {
  if (typeof window === "undefined") {
    return;
  }
  try {
    if (!projectId || projectId === "all") {
      window.localStorage.removeItem(SELECTED_PROJECT_KEY);
    } else {
      window.localStorage.setItem(SELECTED_PROJECT_KEY, projectId);
    }
  } catch {
    // ignore storage quota errors
  }
}

export function readWorkspaceSnapshot(): PersistedWorkspaceSnapshot | null {
  if (typeof window === "undefined") {
    return null;
  }
  try {
    const raw = window.localStorage.getItem(WORKSPACE_SNAPSHOT_KEY);
    if (!raw) {
      return null;
    }
    const parsed = JSON.parse(raw) as Partial<PersistedWorkspaceSnapshot>;
    if (
      parsed.version !== 1 ||
      typeof parsed.savedAt !== "number" ||
      Date.now() - parsed.savedAt > SNAPSHOT_TTL_MS ||
      !parsed.user ||
      !Array.isArray(parsed.projects)
    ) {
      return null;
    }
    const currentServerUrl = normalizeScopeServerUrl();
    if ((parsed.serverUrl ?? "") !== currentServerUrl) {
      return null;
    }
    return {
      version: 1,
      serverUrl: currentServerUrl,
      savedAt: parsed.savedAt,
      user: parsed.user,
      producerMemberId: parsed.producerMemberId ?? null,
      projects: parsed.projects,
      dispatchOverview: parsed.dispatchOverview ?? {
        projects: [],
        pendingDecisions: [],
      },
      selectedProjectId:
        typeof parsed.selectedProjectId === "string" &&
        parsed.selectedProjectId.trim()
          ? parsed.selectedProjectId
          : "all",
    };
  } catch {
    return null;
  }
}

export function writeWorkspaceSnapshot(input: {
  user: User;
  producerMemberId: string | null;
  projects: Project[];
  dispatchOverview: DispatchOverview;
  selectedProjectId: "all" | string;
}): void {
  if (typeof window === "undefined") {
    return;
  }
  try {
    const snapshot: PersistedWorkspaceSnapshot = {
      version: 1,
      serverUrl: normalizeScopeServerUrl(),
      savedAt: Date.now(),
      user: input.user,
      producerMemberId: input.producerMemberId,
      projects: input.projects,
      dispatchOverview: input.dispatchOverview,
      selectedProjectId: input.selectedProjectId,
    };
    window.localStorage.setItem(
      WORKSPACE_SNAPSHOT_KEY,
      JSON.stringify(snapshot),
    );
  } catch {
    // ignore storage quota errors
  }
}

export function readCachedProjectDispatch(
  projectId: string,
): ProjectDispatchState | null {
  if (!projectId) {
    return null;
  }
  const serverUrl = normalizeScopeServerUrl();
  if (typeof window !== "undefined") {
    try {
      const rawCheck = window.localStorage.getItem(DISPATCH_CACHE_KEY);
      if (!rawCheck) {
        memoryDispatchCache.clear();
        return null;
      }
    } catch {
      // fall through to memory cache if storage is unavailable
    }
  }
  const memHit = memoryDispatchCache.get(
    getDispatchMemoryKey(serverUrl, projectId),
  );
  if (memHit) {
    return memHit;
  }
  if (typeof window === "undefined") {
    return null;
  }
  try {
    const raw = window.localStorage.getItem(DISPATCH_CACHE_KEY);
    if (!raw) {
      return null;
    }
    const parsed = JSON.parse(raw) as Partial<PersistedDispatchCacheMap>;
    if (
      parsed.version !== 1 ||
      (parsed.serverUrl ?? "") !== serverUrl ||
      !parsed.entries ||
      typeof parsed.entries !== "object"
    ) {
      return null;
    }
    const entry = parsed.entries[projectId];
    if (
      !entry ||
      typeof entry.savedAt !== "number" ||
      Date.now() - entry.savedAt > SNAPSHOT_TTL_MS ||
      !entry.state ||
      entry.state.thread?.projectId !== projectId
    ) {
      return null;
    }
    memoryDispatchCache.set(
      getDispatchMemoryKey(serverUrl, projectId),
      entry.state,
    );
    return entry.state;
  } catch {
    return null;
  }
}

export function writeCachedProjectDispatch(
  projectId: string,
  state: ProjectDispatchState,
): void {
  if (!projectId || state.thread?.projectId !== projectId) {
    return;
  }
  const serverUrl = normalizeScopeServerUrl();
  const compactState: ProjectDispatchState = {
    ...state,
    messages: state.messages.slice(-MAX_CACHED_MESSAGES_PER_PROJECT),
  };
  memoryDispatchCache.set(
    getDispatchMemoryKey(serverUrl, projectId),
    compactState,
  );
  if (typeof window === "undefined") {
    return;
  }
  try {
    let entries: PersistedDispatchCacheMap["entries"] = {};
    const existingRaw = window.localStorage.getItem(DISPATCH_CACHE_KEY);
    if (existingRaw) {
      try {
        const parsed = JSON.parse(
          existingRaw,
        ) as Partial<PersistedDispatchCacheMap>;
        if (
          parsed.version === 1 &&
          (parsed.serverUrl ?? "") === serverUrl &&
          parsed.entries &&
          typeof parsed.entries === "object"
        ) {
          entries = { ...parsed.entries };
        }
      } catch {
        entries = {};
      }
    }
    entries[projectId] = {
      savedAt: Date.now(),
      state: compactState,
    };
    const sortedIds = Object.keys(entries).sort(
      (a, b) => (entries[b]?.savedAt ?? 0) - (entries[a]?.savedAt ?? 0),
    );
    const trimmedEntries: PersistedDispatchCacheMap["entries"] = {};
    for (const id of sortedIds.slice(0, MAX_CACHED_PROJECTS)) {
      const item = entries[id];
      if (item) {
        trimmedEntries[id] = item;
      }
    }
    const payload: PersistedDispatchCacheMap = {
      version: 1,
      serverUrl,
      entries: trimmedEntries,
    };
    window.localStorage.setItem(DISPATCH_CACHE_KEY, JSON.stringify(payload));
  } catch {
    // ignore storage quota errors
  }
}

export function patchCachedProjectDispatchDecision(
  projectId: string,
  messageId: string,
  updatedMessage?: DispatchMessage | null,
  updatedThread?: ProjectDispatchThread | null,
): void {
  if (!projectId || !messageId) {
    return;
  }
  const existing = readCachedProjectDispatch(projectId);
  if (!existing) {
    return;
  }
  const nextMessages = existing.messages.map((m) => {
    if (m.id !== messageId) {
      return m;
    }
    if (updatedMessage && updatedMessage.id === messageId) {
      return updatedMessage;
    }
    return {
      ...m,
      status: "resolved" as const,
      resolvedAt: m.resolvedAt ?? Date.now(),
    };
  });
  const nextPendingIds = Array.isArray(existing.pendingDecisionIds)
    ? existing.pendingDecisionIds.filter((id) => id !== messageId)
    : existing.pendingDecisionIds;
  writeCachedProjectDispatch(projectId, {
    ...existing,
    thread: updatedThread ?? existing.thread,
    messages: nextMessages,
    ...(nextPendingIds !== undefined
      ? { pendingDecisionIds: nextPendingIds }
      : {}),
  });
}

export function clearWorkspaceSnapshots(): void {
  memoryDispatchCache.clear();
  if (typeof window === "undefined") {
    return;
  }
  try {
    window.localStorage.removeItem(WORKSPACE_SNAPSHOT_KEY);
    window.localStorage.removeItem(DISPATCH_CACHE_KEY);
    window.localStorage.removeItem(SELECTED_PROJECT_KEY);
  } catch {
    // ignore
  }
}

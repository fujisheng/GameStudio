import type { Project, User } from "@gamestudio/protocol";
import type {
  DispatchMessage,
  DispatchOverview,
  ProjectDispatchState,
  ProjectDispatchThread,
} from "./api";
import { getServerBaseUrl } from "./runtime";
import { clearAllViewCaches } from "./view-cache";

const SELECTED_PROJECT_KEY = "gamestudio_selected_project_id";
const WORKSPACE_SNAPSHOT_KEY = "gamestudio_workspace_snapshot_v1";
const DISPATCH_CACHE_KEY = "gamestudio_dispatch_cache_v1";
const DISPATCH_CACHE_SENTINEL_KEY = "gamestudio_dispatch_cache_rev_v1";
const SNAPSHOT_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_MEMORY_CACHED_PROJECTS = 16;
const MAX_CACHED_PROJECTS = 3;
const MAX_CACHED_MESSAGES_PER_PROJECT = 30;
const MAX_CACHED_JOBS_PER_PROJECT = 25;
const MAX_CACHED_OUTLINE_ITEMS = 60;
const MAX_MESSAGE_CONTENT_CHARS = 16_000;
const MAX_JOB_TEXT_CHARS = 1_000;
const MAX_STORAGE_CACHE_CHARS = 450_000;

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
let lastSerializedDispatchCache: string | null = null;
let dispatchCacheRevision = 0;

function truncateText(value: unknown, maxChars: number): unknown {
  if (typeof value !== "string" || value.length <= maxChars) return value;
  return value.slice(0, maxChars);
}

function compactProjectDispatchForStorage(
  state: ProjectDispatchState,
): ProjectDispatchState {
  const messages = state.messages
    .slice(-MAX_CACHED_MESSAGES_PER_PROJECT)
    .map((m) =>
      typeof m.contentMd === "string" && m.contentMd.length > MAX_MESSAGE_CONTENT_CHARS
        ? { ...m, contentMd: m.contentMd.slice(0, MAX_MESSAGE_CONTENT_CHARS) }
        : m,
    );

  const rawJobs = Array.isArray(state.jobs) ? state.jobs : [];
  const activeStatuses = new Set(["queued", "starting", "running", "needs_input"]);
  const activeJobs = rawJobs.filter((j) => activeStatuses.has(j.status));
  const otherJobs = rawJobs
    .filter((j) => !activeStatuses.has(j.status))
    .slice(-Math.max(0, MAX_CACHED_JOBS_PER_PROJECT - activeJobs.length));
  const compactJobs = [...activeJobs, ...otherJobs]
    .slice(0, MAX_CACHED_JOBS_PER_PROJECT)
    .map((j) => {
      const rec = j as unknown as Record<string, unknown>;
      const slim: Record<string, unknown> = { ...rec };
      if (typeof slim.mandate === "string") slim.mandate = truncateText(slim.mandate, MAX_JOB_TEXT_CHARS);
      if (typeof slim.summary === "string") slim.summary = truncateText(slim.summary, MAX_JOB_TEXT_CHARS);
      if (typeof slim.lastError === "string") slim.lastError = truncateText(slim.lastError, MAX_JOB_TEXT_CHARS);
      if (typeof slim.stdout === "string") delete slim.stdout;
      if (typeof slim.stderr === "string") delete slim.stderr;
      if (typeof slim.diff === "string") delete slim.diff;
      return slim as unknown as typeof j;
    });

  const outline = Array.isArray(state.userMessageOutline)
    ? state.userMessageOutline.slice(-MAX_CACHED_OUTLINE_ITEMS).map((o) => {
        const rec = o as unknown as Record<string, unknown>;
        return typeof rec.preview === "string" && rec.preview.length > 200
          ? ({ ...rec, preview: rec.preview.slice(0, 200) } as typeof o)
          : o;
      })
    : undefined;

  return {
    ...state,
    messages,
    jobs: compactJobs,
    skills: [],
    ...(outline !== undefined ? { userMessageOutline: outline } : {}),
  };
}

function setMemoryDispatchCache(key: string, state: ProjectDispatchState): void {
  if (memoryDispatchCache.has(key)) {
    memoryDispatchCache.delete(key);
  }
  while (memoryDispatchCache.size >= MAX_MEMORY_CACHED_PROJECTS) {
    const oldest = memoryDispatchCache.keys().next().value;
    if (!oldest) break;
    memoryDispatchCache.delete(oldest);
  }
  memoryDispatchCache.set(key, state);
}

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
      const sentinel = window.localStorage.getItem(DISPATCH_CACHE_SENTINEL_KEY);
      if (!sentinel) {
        memoryDispatchCache.clear();
        lastSerializedDispatchCache = null;
        return null;
      }
    } catch {
      // fall through to memory cache if storage is unavailable
    }
  }
  const memKey = getDispatchMemoryKey(serverUrl, projectId);
  const memHit = memoryDispatchCache.get(memKey);
  if (memHit) {
    setMemoryDispatchCache(memKey, memHit);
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
  const compactMemoryState: ProjectDispatchState = {
    ...state,
    messages: state.messages.slice(-MAX_CACHED_MESSAGES_PER_PROJECT),
  };
  setMemoryDispatchCache(
    getDispatchMemoryKey(serverUrl, projectId),
    compactMemoryState,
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
      state: compactProjectDispatchForStorage(compactMemoryState),
    };
    const sortedIds = Object.keys(entries).sort(
      (a, b) => (entries[b]?.savedAt ?? 0) - (entries[a]?.savedAt ?? 0),
    );
    const keptIds = sortedIds.slice(0, MAX_CACHED_PROJECTS);
    let serialized = "";
    while (keptIds.length > 0) {
      const trimmedEntries: PersistedDispatchCacheMap["entries"] = {};
      for (const id of keptIds) {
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
      serialized = JSON.stringify(payload);
      if (serialized.length <= MAX_STORAGE_CACHE_CHARS || keptIds.length === 1) {
        break;
      }
      keptIds.pop();
    }
    if (serialized.length > MAX_STORAGE_CACHE_CHARS) {
      // Single-project emergency compaction: trim messages/jobs harder to stay well within quota
      const single = entries[keptIds[0]!]?.state;
      if (single) {
        const emergencyPayload: PersistedDispatchCacheMap = {
          version: 1,
          serverUrl,
          entries: {
            [keptIds[0]!]: {
              savedAt: Date.now(),
              state: {
                ...single,
                messages: single.messages.slice(-10).map((m) => ({
                  ...m,
                  contentMd:
                    typeof m.contentMd === "string" && m.contentMd.length > 4000
                      ? m.contentMd.slice(0, 4000)
                      : m.contentMd,
                })),
                jobs: single.jobs.slice(0, 10),
                userMessageOutline: [],
                skills: [],
              },
            },
          },
        };
        serialized = JSON.stringify(emergencyPayload);
      }
    }
    if (serialized && serialized !== lastSerializedDispatchCache) {
      window.localStorage.setItem(DISPATCH_CACHE_KEY, serialized);
      lastSerializedDispatchCache = serialized;
    }
    dispatchCacheRevision += 1;
    window.localStorage.setItem(
      DISPATCH_CACHE_SENTINEL_KEY,
      String(dispatchCacheRevision),
    );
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
  lastSerializedDispatchCache = null;
  clearAllViewCaches();
  if (typeof window === "undefined") {
    return;
  }
  try {
    window.localStorage.removeItem(WORKSPACE_SNAPSHOT_KEY);
    window.localStorage.removeItem(DISPATCH_CACHE_KEY);
    window.localStorage.removeItem(DISPATCH_CACHE_SENTINEL_KEY);
    window.localStorage.removeItem(SELECTED_PROJECT_KEY);
  } catch {
    // ignore
  }
}

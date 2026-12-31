import type {
  ProjectKnowledgeListing,
  ProjectTaskReportsResponse,
  ReportAnnotationCountEntry,
  StudioGlobalBoardResponse,
  StudioGlobalDispatchState,
} from "./api";
import { getServerBaseUrl } from "./runtime";

const MAX_PROJECT_ENTRIES = 16;
const MAX_KNOWLEDGE_FILES = 40;
const MAX_BOARD_ENTRIES = 12;

function scopePrefix(): string {
  return getServerBaseUrl().trim().replace(/\/+$/, "");
}

function lruGet<T>(map: Map<string, T>, key: string): T | null {
  if (!map.has(key)) return null;
  const val = map.get(key)!;
  map.delete(key);
  map.set(key, val);
  return val;
}

function lruSet<T>(map: Map<string, T>, key: string, value: T, maxSize: number): void {
  if (map.has(key)) {
    map.delete(key);
  }
  while (map.size >= maxSize) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
  map.set(key, value);
}

const taskReportsCache = new Map<string, ProjectTaskReportsResponse>();
const annotationCountsCache = new Map<string, Record<string, ReportAnnotationCountEntry>>();
const knowledgeListingCache = new Map<string, ProjectKnowledgeListing>();
const knowledgeFileCache = new Map<string, string>();
const globalBoardCache = new Map<string, StudioGlobalBoardResponse>();
const globalDispatchCache = new Map<string, StudioGlobalDispatchState>();

export function getCachedTaskReports(projectId: string): ProjectTaskReportsResponse | null {
  if (!projectId) return null;
  return lruGet(taskReportsCache, `${scopePrefix()}::${projectId}`);
}

export function setCachedTaskReports(projectId: string, data: ProjectTaskReportsResponse): void {
  if (!projectId) return;
  lruSet(taskReportsCache, `${scopePrefix()}::${projectId}`, data, MAX_PROJECT_ENTRIES);
}

export function getCachedReportAnnotationCounts(
  projectId: string,
): Record<string, ReportAnnotationCountEntry> | null {
  if (!projectId) return null;
  return lruGet(annotationCountsCache, `${scopePrefix()}::${projectId}`);
}

export function setCachedReportAnnotationCounts(
  projectId: string,
  counts: Record<string, ReportAnnotationCountEntry>,
): void {
  if (!projectId) return;
  lruSet(annotationCountsCache, `${scopePrefix()}::${projectId}`, counts, MAX_PROJECT_ENTRIES);
}

export function getCachedKnowledgeListing(projectId: string): ProjectKnowledgeListing | null {
  if (!projectId) return null;
  return lruGet(knowledgeListingCache, `${scopePrefix()}::${projectId}`);
}

export function setCachedKnowledgeListing(projectId: string, listing: ProjectKnowledgeListing): void {
  if (!projectId) return;
  lruSet(knowledgeListingCache, `${scopePrefix()}::${projectId}`, listing, MAX_PROJECT_ENTRIES);
}

export function invalidateKnowledgeListingCache(projectId: string): void {
  if (!projectId) return;
  knowledgeListingCache.delete(`${scopePrefix()}::${projectId}`);
}

export function getCachedKnowledgeFile(projectId: string, docPath: string): string | null {
  if (!projectId || !docPath) return null;
  return lruGet(knowledgeFileCache, `${scopePrefix()}::${projectId}::${docPath}`);
}

export function setCachedKnowledgeFile(projectId: string, docPath: string, content: string): void {
  if (!projectId || !docPath) return;
  lruSet(knowledgeFileCache, `${scopePrefix()}::${projectId}::${docPath}`, content, MAX_KNOWLEDGE_FILES);
}

export function getCachedGlobalBoard(filterKey: string): StudioGlobalBoardResponse | null {
  return lruGet(globalBoardCache, `${scopePrefix()}::${filterKey}`);
}

export function setCachedGlobalBoard(filterKey: string, board: StudioGlobalBoardResponse): void {
  lruSet(globalBoardCache, `${scopePrefix()}::${filterKey}`, board, MAX_BOARD_ENTRIES);
}

export function getCachedGlobalDispatch(): StudioGlobalDispatchState | null {
  return lruGet(globalDispatchCache, scopePrefix());
}

export function setCachedGlobalDispatch(data: StudioGlobalDispatchState): void {
  lruSet(globalDispatchCache, scopePrefix(), data, 4);
}

export function clearAllViewCaches(): void {
  taskReportsCache.clear();
  annotationCountsCache.clear();
  knowledgeListingCache.clear();
  knowledgeFileCache.clear();
  globalBoardCache.clear();
  globalDispatchCache.clear();
}

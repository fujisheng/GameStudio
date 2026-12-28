import { useSyncExternalStore } from "react";
import type { BoardView } from "./workspace-state";
import type { WorkDetailSubTab } from "./work-col2-store";

export type WorkspaceScope =
  | { kind: "all" }
  | { kind: "project"; projectId: string };

export function resolveWorkspaceScope(
  isAllProjectsScope: boolean,
  projectId: string | null | undefined,
): WorkspaceScope {
  if (isAllProjectsScope) return { kind: "all" };
  return { kind: "project", projectId: projectId ?? "" };
}

export function isAllWorkspaceScope(scope: WorkspaceScope | undefined): boolean {
  return scope?.kind === "all";
}

export type GlobalCommInlineTarget =
  | { kind: "global_chat" }
  | { kind: "global_member"; memberId: string; threadId?: string }
  | { kind: "global_group"; threadId: string }
  | { kind: "discussions" }
  | { kind: "project_supervisor"; projectId: string }
  | { kind: "project_member"; projectId: string; memberId: string; threadId?: string }
  | { kind: "project_group"; projectId: string; threadId: string }
  | { kind: "project_worker"; projectId: string; jobId: string };

export interface GlobalTaskTarget {
  projectId: string;
  itemId: string;
  subTab?: WorkDetailSubTab;
}

export interface GlobalDocTarget {
  projectId: string;
  path: string | null;
}

export interface AllProjectsInlineSnapshot {
  commTarget: GlobalCommInlineTarget;
  taskTarget: GlobalTaskTarget | null;
  standaloneTaskProjectId: string | null;
  tasksProjectFilter: string;
  tasksSearchQuery: string;
  boardProjectFilter: string;
  crossBoardView: Exclude<BoardView, "overview">;
  docTarget: GlobalDocTarget | null;
  previewProjectId: string | null;
}

const DEFAULT_INLINE_STATE: AllProjectsInlineSnapshot = {
  commTarget: { kind: "global_chat" },
  taskTarget: null,
  standaloneTaskProjectId: null,
  tasksProjectFilter: "all",
  tasksSearchQuery: "",
  boardProjectFilter: "all",
  crossBoardView: "kanban",
  docTarget: null,
  previewProjectId: null,
};

let inlineState: AllProjectsInlineSnapshot = { ...DEFAULT_INLINE_STATE };
const inlineListeners = new Set<() => void>();

function emitInlineState(patch: Partial<AllProjectsInlineSnapshot>): void {
  inlineState = { ...inlineState, ...patch };
  for (const listener of inlineListeners) {
    listener();
  }
}

function subscribeInlineState(listener: () => void): () => void {
  inlineListeners.add(listener);
  return () => {
    inlineListeners.delete(listener);
  };
}

export function getAllProjectsInlineState(): AllProjectsInlineSnapshot {
  return inlineState;
}

export function useAllProjectsInlineState(): AllProjectsInlineSnapshot {
  return useSyncExternalStore(
    subscribeInlineState,
    getAllProjectsInlineState,
    getAllProjectsInlineState,
  );
}

export function setGlobalCommTarget(commTarget: GlobalCommInlineTarget): void {
  const normalized: GlobalCommInlineTarget =
    (commTarget.kind as string) === "discussions" ||
    (commTarget.kind as string) === "global_discussions"
      ? { kind: "global_chat" }
      : commTarget;
  const prev = inlineState.commTarget;
  if (
    prev.kind === normalized.kind &&
    (prev.kind === "global_chat" ||
      prev.kind === "discussions" ||
      (prev.kind === "global_member" &&
        normalized.kind === "global_member" &&
        prev.memberId === normalized.memberId &&
        prev.threadId === normalized.threadId) ||
      (prev.kind === "global_group" &&
        normalized.kind === "global_group" &&
        prev.threadId === normalized.threadId) ||
      (prev.kind === "project_supervisor" &&
        normalized.kind === "project_supervisor" &&
        prev.projectId === normalized.projectId) ||
      (prev.kind === "project_member" &&
        normalized.kind === "project_member" &&
        prev.projectId === normalized.projectId &&
        prev.memberId === normalized.memberId &&
        prev.threadId === normalized.threadId) ||
      (prev.kind === "project_group" &&
        normalized.kind === "project_group" &&
        prev.projectId === normalized.projectId &&
        prev.threadId === normalized.threadId) ||
      (prev.kind === "project_worker" &&
        normalized.kind === "project_worker" &&
        prev.projectId === normalized.projectId &&
        prev.jobId === normalized.jobId))
  ) {
    return;
  }
  emitInlineState({ commTarget: normalized });
}

export function setGlobalTaskTarget(taskTarget: GlobalTaskTarget | null): void {
  const prev = inlineState.taskTarget;
  if (
    prev === taskTarget ||
    (prev &&
      taskTarget &&
      prev.projectId === taskTarget.projectId &&
      prev.itemId === taskTarget.itemId &&
      prev.subTab === taskTarget.subTab)
  ) {
    return;
  }
  emitInlineState({ taskTarget });
}

export function setGlobalStandaloneTaskProjectId(projectId: string | null): void {
  if (inlineState.standaloneTaskProjectId === projectId) return;
  emitInlineState({ standaloneTaskProjectId: projectId });
}

export function setGlobalTasksProjectFilter(projectId: string): void {
  const next = projectId || "all";
  if (inlineState.tasksProjectFilter === next) return;
  emitInlineState({ tasksProjectFilter: next });
}

export function setGlobalTasksSearchQuery(query: string): void {
  if (inlineState.tasksSearchQuery === query) return;
  emitInlineState({ tasksSearchQuery: query });
}

export function setGlobalBoardProjectFilter(projectId: string): void {
  const next = projectId || "all";
  if (inlineState.boardProjectFilter === next) return;
  emitInlineState({ boardProjectFilter: next });
}

export function setGlobalCrossBoardView(
  view: Exclude<BoardView, "overview">,
): void {
  if (inlineState.crossBoardView === view) return;
  emitInlineState({ crossBoardView: view });
}

export function setGlobalDocTarget(docTarget: GlobalDocTarget | null): void {
  const prev = inlineState.docTarget;
  if (
    prev === docTarget ||
    (prev &&
      docTarget &&
      prev.projectId === docTarget.projectId &&
      prev.path === docTarget.path)
  ) {
    return;
  }
  emitInlineState({ docTarget });
}

export function setGlobalPreviewProjectId(projectId: string | null): void {
  if (inlineState.previewProjectId === projectId) return;
  emitInlineState({ previewProjectId: projectId });
}

export type GlobalCommSubView = "global_chat" | "discussions";
export type GlobalBoardSubView = "overview" | "cross_board" | "workflows" | "studio";
export type GlobalTeamSubView =
  | "member_templates"
  | "capabilities"
  | "nodes"
  | "users"
  | "workflows"
  | "studio"
  | "overview"
  | "global_chat";

export interface AllProjectsSubViewSnapshot {
  comm: GlobalCommSubView;
  board: GlobalBoardSubView;
  team: GlobalTeamSubView;
}

const DEFAULT_ALL_PROJECTS_SUB_VIEW: AllProjectsSubViewSnapshot = {
  comm: "global_chat",
  board: "overview",
  team: "member_templates",
};

let allProjectsSubViewState: AllProjectsSubViewSnapshot = {
  ...DEFAULT_ALL_PROJECTS_SUB_VIEW,
};
const allProjectsSubViewListeners = new Set<() => void>();

function emitAllProjectsSubView(next: Partial<AllProjectsSubViewSnapshot>): void {
  allProjectsSubViewState = { ...allProjectsSubViewState, ...next };
  for (const listener of allProjectsSubViewListeners) {
    listener();
  }
}

function subscribeAllProjectsSubView(listener: () => void): () => void {
  allProjectsSubViewListeners.add(listener);
  return () => {
    allProjectsSubViewListeners.delete(listener);
  };
}

export function getAllProjectsSubViewSnapshot(): AllProjectsSubViewSnapshot {
  return allProjectsSubViewState;
}

export function useAllProjectsSubView(): AllProjectsSubViewSnapshot {
  return useSyncExternalStore(
    subscribeAllProjectsSubView,
    getAllProjectsSubViewSnapshot,
    getAllProjectsSubViewSnapshot,
  );
}

export function setAllProjectsCommSubView(comm: GlobalCommSubView): void {
  const normalized: GlobalCommSubView =
    (comm as string) === "discussions" || (comm as string) === "global_discussions"
      ? "global_chat"
      : comm;
  if (allProjectsSubViewState.comm === normalized) return;
  emitAllProjectsSubView({ comm: normalized });
}

export function setAllProjectsBoardSubView(board: GlobalBoardSubView): void {
  if (allProjectsSubViewState.board === board) return;
  emitAllProjectsSubView({ board });
}

export function setAllProjectsTeamSubView(team: GlobalTeamSubView): void {
  const normalized: GlobalTeamSubView =
    (team as string) === "discussions" || (team as string) === "global_discussions"
      ? "member_templates"
      : team;
  if (allProjectsSubViewState.team === normalized) return;
  emitAllProjectsSubView({ team: normalized });
}

export function resetAllProjectsSubViewState(): void {
  allProjectsSubViewState = { ...DEFAULT_ALL_PROJECTS_SUB_VIEW };
  for (const listener of allProjectsSubViewListeners) {
    listener();
  }
}

export function resetAllProjectsInlineStateForTests(): void {
  inlineState = { ...DEFAULT_INLINE_STATE };
  for (const listener of inlineListeners) {
    listener();
  }
  resetAllProjectsSubViewState();
}

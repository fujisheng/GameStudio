import { useSyncExternalStore } from "react";
import type { CapabilityCategory } from "@gamestudio/protocol";

export type StudioDiscussionFilter = "all" | "active" | "running" | "promoted";
export type StudioCapabilitiesScope = "studio" | "all";

export interface StudioCol2Snapshot {
  hostCount: number;
  shellHosted: boolean;
  discussionsDrilledIn: boolean;
  discussionFilter: StudioDiscussionFilter;
  discussionSearch: string;
  createDiscussionNonce: number;
  capabilitiesDrilledIn: boolean;
  capabilitiesCategory: "all" | CapabilityCategory;
  capabilitiesScope: StudioCapabilitiesScope;
  capabilitiesSearch: string;
  capabilitiesSelectedSkillId: string | null;
  pendingSettingsAnchorId: string | null;
}

const DEFAULT_SNAPSHOT: StudioCol2Snapshot = {
  hostCount: 0,
  shellHosted: false,
  discussionsDrilledIn: false,
  discussionFilter: "all",
  discussionSearch: "",
  createDiscussionNonce: 0,
  capabilitiesDrilledIn: false,
  capabilitiesCategory: "all",
  capabilitiesScope: "studio",
  capabilitiesSearch: "",
  capabilitiesSelectedSkillId: null,
  pendingSettingsAnchorId: null,
};

let snapshot: StudioCol2Snapshot = { ...DEFAULT_SNAPSHOT };
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) {
    listener();
  }
}

function updateSnapshot(patch: Partial<StudioCol2Snapshot>): void {
  let changed = false;
  for (const key of Object.keys(patch) as Array<keyof StudioCol2Snapshot>) {
    if (snapshot[key] !== patch[key]) {
      changed = true;
      break;
    }
  }
  if (!changed) return;
  snapshot = { ...snapshot, ...patch };
  emit();
}

export function getStudioCol2Snapshot(): StudioCol2Snapshot {
  return snapshot;
}

export function subscribeStudioCol2(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useStudioCol2Store(): StudioCol2Snapshot {
  return useSyncExternalStore(
    subscribeStudioCol2,
    getStudioCol2Snapshot,
    getStudioCol2Snapshot,
  );
}

/**
 * Marks that StudioCenterCol2Panel is mounted inside the 3+1 shell.
 * `shellHosted` stays true even if Col 2 collapses so Studio 通用能力库 does not
 * re-spawn a duplicate nested `gs-split-grid` sidebar inside Col 3.
 */
export function registerStudioCol2Host(): () => void {
  updateSnapshot({
    hostCount: snapshot.hostCount + 1,
    shellHosted: true,
  });
  return () => {
    updateSnapshot({
      hostCount: Math.max(0, snapshot.hostCount - 1),
    });
  };
}

export function setStudioDiscussionsDrilledIn(drilledIn: boolean): void {
  updateSnapshot({ discussionsDrilledIn: drilledIn });
}

export function setStudioDiscussionFilter(filter: StudioDiscussionFilter): void {
  updateSnapshot({ discussionFilter: filter });
}

export function setStudioDiscussionSearch(query: string): void {
  updateSnapshot({ discussionSearch: query });
}

export function requestOpenCreateDiscussion(): void {
  updateSnapshot({ createDiscussionNonce: snapshot.createDiscussionNonce + 1 });
}

export function setStudioCapabilitiesDrilledIn(drilledIn: boolean): void {
  updateSnapshot({ capabilitiesDrilledIn: drilledIn });
}

export function setStudioCapabilitiesCategory(
  category: "all" | CapabilityCategory,
): void {
  updateSnapshot({ capabilitiesCategory: category });
}

export function setStudioCapabilitiesScope(
  scope: StudioCapabilitiesScope,
): void {
  updateSnapshot({ capabilitiesScope: scope });
}

export function setStudioCapabilitiesSearch(query: string): void {
  updateSnapshot({ capabilitiesSearch: query });
}

export function setStudioCapabilitiesSelectedSkillId(id: string | null): void {
  updateSnapshot({ capabilitiesSelectedSkillId: id });
}

export function setPendingSettingsAnchorId(anchorId: string | null): void {
  updateSnapshot({ pendingSettingsAnchorId: anchorId });
}

export function resetStudioCol2Store(): void {
  snapshot = { ...DEFAULT_SNAPSHOT };
  emit();
}

export type EntityChainKind = "work_item" | "dag_task" | "worker_session";

export interface EntityChainNode {
  kind: EntityChainKind;
  id: string;
  label: string;
  shortTag: string;
  active: boolean;
  status?: string | null;
}

export interface EntityChainEndpointInput {
  id: string;
  label: string;
  status?: string | null;
}

export interface BuildEntityChainInput {
  currentKind: EntityChainKind;
  workItem?: EntityChainEndpointInput | null;
  dagTask?: EntityChainEndpointInput | null;
  workerSession?: EntityChainEndpointInput | null;
}

/**
 * Pure shared model for the RightDock entity chain breadcrumb strip
 * linking work_item <-> dag_task <-> worker_session without cross-importing heavy panes.
 */
export function buildEntityChainNodes(
  input: BuildEntityChainInput,
): EntityChainNode[] {
  const nodes: EntityChainNode[] = [];
  if (input.workItem && input.workItem.id) {
    nodes.push({
      kind: "work_item",
      id: input.workItem.id,
      label: input.workItem.label,
      shortTag: "工作项",
      active: input.currentKind === "work_item",
      status: input.workItem.status ?? null,
    });
  }
  if (input.dagTask && input.dagTask.id) {
    nodes.push({
      kind: "dag_task",
      id: input.dagTask.id,
      label: input.dagTask.label,
      shortTag: "DAG 节点",
      active: input.currentKind === "dag_task",
      status: input.dagTask.status ?? null,
    });
  }
  if (input.workerSession && input.workerSession.id) {
    nodes.push({
      kind: "worker_session",
      id: input.workerSession.id,
      label: input.workerSession.label,
      shortTag: "Worker 会话",
      active: input.currentKind === "worker_session",
      status: input.workerSession.status ?? null,
    });
  }
  return nodes;
}

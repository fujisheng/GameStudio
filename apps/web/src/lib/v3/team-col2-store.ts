import { useSyncExternalStore } from "react";
import type { CapabilityCategory } from "@gamestudio/protocol";

export type TeamCol2DrillMode = "root" | "capabilities";
export type TeamCol2CapabilitiesScope = "project" | "all";

export interface TeamCol2State {
  hostCount: number;
  shellHosted: boolean;
  drillMode: TeamCol2DrillMode;
  capabilitiesCategory: "all" | CapabilityCategory;
  capabilitiesScope: TeamCol2CapabilitiesScope;
  capabilitiesSearch: string;
  capabilitiesSelectedSkillId: string | null;
  pendingProposalsByProject: Readonly<Record<string, number>>;
  addMemberRequestSeq: number;
  addMemberProjectId: string | null;
}

const INITIAL_STATE: TeamCol2State = Object.freeze({
  hostCount: 0,
  shellHosted: false,
  drillMode: "root",
  capabilitiesCategory: "all",
  capabilitiesScope: "project",
  capabilitiesSearch: "",
  capabilitiesSelectedSkillId: null,
  pendingProposalsByProject: Object.freeze({}),
  addMemberRequestSeq: 0,
  addMemberProjectId: null,
});

let state: TeamCol2State = INITIAL_STATE;
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) {
    listener();
  }
}

function updateState(patch: Partial<TeamCol2State>): void {
  const next: TeamCol2State = { ...state, ...patch };
  state = next;
  emit();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot(): TeamCol2State {
  return state;
}

export function useTeamCol2State(): TeamCol2State {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

export function getTeamCol2State(): TeamCol2State {
  return state;
}

/**
 * Marks that TeamCol2Panel is mounted inside the 3+1 shell.
 * `shellHosted` stays true even if the user collapses Col 2 so Col 3 does not
 * re-spawn a fake nested `gs-split-grid` sidebar while Col 2 is folded.
 */
export function registerTeamCol2Host(): () => void {
  updateState({
    hostCount: state.hostCount + 1,
    shellHosted: true,
  });
  return () => {
    updateState({
      hostCount: Math.max(0, state.hostCount - 1),
    });
  };
}

export function setTeamCol2DrillMode(mode: TeamCol2DrillMode): void {
  if (state.drillMode === mode) return;
  updateState({ drillMode: mode });
}

export function setTeamCol2CapabilitiesCategory(
  category: "all" | CapabilityCategory,
): void {
  if (state.capabilitiesCategory === category) return;
  updateState({ capabilitiesCategory: category });
}

export function setTeamCol2CapabilitiesScope(
  scope: TeamCol2CapabilitiesScope,
): void {
  if (state.capabilitiesScope === scope) return;
  updateState({ capabilitiesScope: scope });
}

export function setTeamCol2CapabilitiesSearch(search: string): void {
  if (state.capabilitiesSearch === search) return;
  updateState({ capabilitiesSearch: search });
}

export function setTeamCol2SelectedSkillId(id: string | null): void {
  if (state.capabilitiesSelectedSkillId === id) return;
  updateState({ capabilitiesSelectedSkillId: id });
}

export function setTeamCol2PendingProposals(
  projectId: string,
  count: number,
): void {
  if (!projectId) return;
  const safeCount = Number.isFinite(count) && count > 0 ? Math.floor(count) : 0;
  if (state.pendingProposalsByProject[projectId] === safeCount) return;
  updateState({
    pendingProposalsByProject: {
      ...state.pendingProposalsByProject,
      [projectId]: safeCount,
    },
  });
}

export function requestTeamCol2AddMember(projectId: string): void {
  if (!projectId) return;
  updateState({
    addMemberRequestSeq: state.addMemberRequestSeq + 1,
    addMemberProjectId: projectId,
  });
}

export function resetTeamCol2StoreForTests(): void {
  state = {
    ...INITIAL_STATE,
    pendingProposalsByProject: Object.freeze({}),
  };
  emit();
}

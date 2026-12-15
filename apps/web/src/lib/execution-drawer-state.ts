export type ExecutionDrawerTab = "report" | "trace" | "workers";
export type ExecutionDrawerScope = "project" | "global_queue";

/**
 * Single source of truth for the right docked execution inspector panel.
 *
 * Visibility is strictly governed by `open`. Selected content (`tab`,
 * `selectedJobId`, `selectedCapsuleId`) is display data only and never
 * participates in deriving visibility or re-opening a collapsed panel.
 */
export interface ExecutionDrawerState {
  open: boolean;
  tab: ExecutionDrawerTab;
  selectedJobId: string | null;
  selectedCapsuleId: string | null;
  selectedProjectId?: string | null;
  scope?: ExecutionDrawerScope;
  selectedDiffFilePath?: string | null;
}

export type ExecutionDrawerAction =
  | {
      type: "open";
      tab?: ExecutionDrawerTab;
      jobId?: string | null;
      capsuleMessageId?: string | null;
      projectId?: string | null;
      scope?: ExecutionDrawerScope;
      diffFilePath?: string | null;
    }
  | { type: "close" }
  | {
      type: "toggle";
      defaultTabWhenOpening?: ExecutionDrawerTab;
      defaultScope?: ExecutionDrawerScope;
    };

export const INITIAL_EXECUTION_DRAWER_STATE: ExecutionDrawerState = {
  open: false,
  tab: "workers",
  selectedJobId: null,
  selectedCapsuleId: null,
};

export function executionDrawerReducer(
  state: ExecutionDrawerState,
  action: ExecutionDrawerAction,
): ExecutionDrawerState {
  switch (action.type) {
    case "open": {
      const nextTab = action.tab ?? state.tab;
      const nextJobId =
        action.jobId !== undefined ? action.jobId : state.selectedJobId;
      const nextCapsuleId =
        action.capsuleMessageId !== undefined
          ? action.capsuleMessageId
          : state.selectedCapsuleId;
      const nextProjectId =
        action.projectId !== undefined ? action.projectId : state.selectedProjectId;
      const nextScope =
        action.scope !== undefined ? action.scope : state.scope;
      const nextDiffFilePath =
        action.diffFilePath !== undefined
          ? action.diffFilePath?.trim() || null
          : null;
      if (
        state.open &&
        state.tab === nextTab &&
        state.selectedJobId === nextJobId &&
        state.selectedCapsuleId === nextCapsuleId &&
        state.selectedProjectId === nextProjectId &&
        state.scope === nextScope &&
        (state.selectedDiffFilePath ?? null) === nextDiffFilePath
      ) {
        return state;
      }
      return {
        open: true,
        tab: nextTab,
        selectedJobId: nextJobId,
        selectedCapsuleId: nextCapsuleId,
        ...(nextProjectId !== undefined ? { selectedProjectId: nextProjectId } : {}),
        ...(nextScope !== undefined ? { scope: nextScope } : {}),
        ...(nextDiffFilePath ? { selectedDiffFilePath: nextDiffFilePath } : {}),
      };
    }
    case "close": {
      if (!state.open) {
        return state;
      }
      return {
        ...state,
        open: false,
      };
    }
    case "toggle": {
      // When already open, collapsing MUST unconditionally close in a single action
      // regardless of the currently active tab or selected content.
      if (state.open) {
        return {
          ...state,
          open: false,
        };
      }
      if (action.defaultScope === "global_queue") {
        return {
          open: true,
          tab: action.defaultTabWhenOpening ?? "workers",
          selectedJobId: null,
          selectedCapsuleId: null,
          selectedProjectId: null,
          scope: "global_queue",
        };
      }
      return {
        ...state,
        open: true,
        tab: action.defaultTabWhenOpening ?? state.tab,
      };
    }
  }
}

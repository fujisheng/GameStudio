import type {
  OpenRightDockPaneInput,
  RightDockPaneDefinition,
  RightDockState,
  RightDockTab,
} from "./types";
import type { RightDockPaneRegistry } from "./registry";

export const INITIAL_RIGHT_DOCK_STATE: RightDockState = {
  open: false,
  tabs: [],
  activeTabId: null,
  wide: false,
};

export type RightDockAction =
  | {
      type: "open_pane";
      id: string;
      input: OpenRightDockPaneInput<Record<string, unknown>>;
      resolvedSingletonKey?: string | null;
      now?: number;
    }
  | {
      type: "activate_tab";
      tabId: string;
      openDock?: boolean;
    }
  | {
      type: "close_tab";
      tabId: string;
    }
  | {
      type: "close_all_tabs";
    }
  | {
      type: "update_tab";
      tabId: string;
      title?: string;
      payloadPatch?: Record<string, unknown>;
    }
  | {
      type: "set_open";
      open: boolean;
    }
  | {
      type: "toggle_open";
      fallbackId?: string;
      fallbackPane?: OpenRightDockPaneInput<Record<string, unknown>>;
      fallbackSingletonKey?: string | null;
      forceFallback?: boolean;
      now?: number;
    }
  | {
      type: "set_wide";
      wide: boolean;
    }
  | {
      type: "toggle_wide";
    };

function shallowEqualRecord(
  a: Record<string, unknown>,
  b: Record<string, unknown>,
): boolean {
  if (a === b) return true;
  const aKeys = Object.keys(a);
  const bKeys = Object.keys(b);
  if (aKeys.length !== bKeys.length) return false;
  for (const key of aKeys) {
    if (!Object.prototype.hasOwnProperty.call(b, key)) return false;
    if (!Object.is(a[key], b[key])) return false;
  }
  return true;
}

export function resolveSingletonKeyForOpen(
  input: OpenRightDockPaneInput<Record<string, unknown>>,
  registry?: RightDockPaneRegistry,
): string | null {
  if (input.singletonKey !== undefined) {
    return input.singletonKey;
  }
  const def = registry?.get(input.kind);
  if (def?.resolveSingletonKey) {
    return def.resolveSingletonKey(input.payload ?? {});
  }
  return null;
}

export function rightDockReducer(
  state: RightDockState,
  action: RightDockAction,
): RightDockState {
  switch (action.type) {
    case "open_pane": {
      const { input } = action;
      const incomingPayload: Record<string, unknown> = input.payload ?? {};
      const matchKey =
        input.singletonKey !== undefined
          ? input.singletonKey
          : (action.resolvedSingletonKey ?? null);
      const shouldActivate = input.activate !== false;
      const shouldOpenDock = input.openDock !== false ? true : state.open;

      if (matchKey !== null) {
        const existingIndex = state.tabs.findIndex(
          (t) => t.kind === input.kind && t.singletonKey === matchKey,
        );
        if (existingIndex >= 0) {
          const existing = state.tabs[existingIndex]!;
          const mergedPayload = { ...existing.payload, ...incomingPayload };
          const nextTitle =
            input.title !== undefined ? input.title : existing.title;
          const payloadUnchanged = shallowEqualRecord(
            existing.payload,
            mergedPayload,
          );
          const titleUnchanged = existing.title === nextTitle;
          const nextActiveTabId = shouldActivate
            ? existing.id
            : (state.activeTabId ?? existing.id);

          if (
            state.open === shouldOpenDock &&
            state.activeTabId === nextActiveTabId &&
            payloadUnchanged &&
            titleUnchanged
          ) {
            return state;
          }

          const nextTabs =
            payloadUnchanged && titleUnchanged
              ? state.tabs
              : state.tabs.map((t, idx) =>
                  idx === existingIndex
                    ? {
                        ...t,
                        payload: mergedPayload,
                        ...(nextTitle !== undefined ? { title: nextTitle } : {}),
                      }
                    : t,
                );
          return {
            ...state,
            open: shouldOpenDock,
            tabs: nextTabs,
            activeTabId: nextActiveTabId,
          };
        }
      }

      const nextTab: RightDockTab = {
        id: action.id,
        kind: input.kind,
        ...(input.title !== undefined ? { title: input.title } : {}),
        singletonKey: matchKey,
        payload: { ...incomingPayload },
        openedAt: action.now ?? Date.now(),
      };
      return {
        ...state,
        open: shouldOpenDock,
        tabs: [...state.tabs, nextTab],
        activeTabId: shouldActivate
          ? nextTab.id
          : (state.activeTabId ?? nextTab.id),
      };
    }

    case "activate_tab": {
      const target = state.tabs.find((t) => t.id === action.tabId);
      if (!target) {
        return state;
      }
      const nextOpen = action.openDock !== false ? true : state.open;
      if (state.activeTabId === target.id && state.open === nextOpen) {
        return state;
      }
      return {
        ...state,
        open: nextOpen,
        activeTabId: target.id,
      };
    }

    case "close_tab": {
      const idx = state.tabs.findIndex((t) => t.id === action.tabId);
      if (idx < 0) {
        return state;
      }
      const nextTabs = state.tabs.filter((t) => t.id !== action.tabId);
      if (nextTabs.length === 0) {
        return INITIAL_RIGHT_DOCK_STATE;
      }
      const nextActiveTabId =
        state.activeTabId === action.tabId
          ? nextTabs[Math.min(idx, nextTabs.length - 1)]!.id
          : state.activeTabId;
      return {
        ...state,
        tabs: nextTabs,
        activeTabId: nextActiveTabId,
      };
    }

    case "close_all_tabs": {
      if (
        !state.open &&
        state.tabs.length === 0 &&
        state.activeTabId === null &&
        !state.wide
      ) {
        return state;
      }
      return INITIAL_RIGHT_DOCK_STATE;
    }

    case "update_tab": {
      const idx = state.tabs.findIndex((t) => t.id === action.tabId);
      if (idx < 0) {
        return state;
      }
      const existing = state.tabs[idx]!;
      const nextPayload = action.payloadPatch
        ? { ...existing.payload, ...action.payloadPatch }
        : existing.payload;
      const nextTitle =
        action.title !== undefined ? action.title : existing.title;
      if (
        existing.title === nextTitle &&
        shallowEqualRecord(existing.payload, nextPayload)
      ) {
        return state;
      }
      const nextTabs = state.tabs.map((t, i) =>
        i === idx
          ? {
              ...t,
              payload: nextPayload,
              ...(nextTitle !== undefined ? { title: nextTitle } : {}),
            }
          : t,
      );
      return {
        ...state,
        tabs: nextTabs,
      };
    }

    case "set_open": {
      if (state.open === action.open) {
        return state;
      }
      return {
        ...state,
        open: action.open,
      };
    }

    case "toggle_open": {
      if (state.open) {
        return {
          ...state,
          open: false,
        };
      }
      if (action.forceFallback && action.fallbackPane) {
        return rightDockReducer(state, {
          type: "open_pane",
          id: action.fallbackId ?? `rd-tab-${action.now ?? Date.now()}`,
          input: action.fallbackPane,
          resolvedSingletonKey: action.fallbackSingletonKey ?? null,
          now: action.now,
        });
      }
      if (state.tabs.length > 0) {
        return {
          ...state,
          open: true,
          activeTabId:
            state.activeTabId && state.tabs.some((t) => t.id === state.activeTabId)
              ? state.activeTabId
              : state.tabs[state.tabs.length - 1]!.id,
        };
      }
      if (action.fallbackPane) {
        return rightDockReducer(state, {
          type: "open_pane",
          id: action.fallbackId ?? `rd-tab-${action.now ?? Date.now()}`,
          input: action.fallbackPane,
          resolvedSingletonKey: action.fallbackSingletonKey ?? null,
          now: action.now,
        });
      }
      return state;
    }

    case "set_wide": {
      if (state.wide === action.wide) {
        return state;
      }
      return {
        ...state,
        wide: action.wide,
      };
    }

    case "toggle_wide": {
      return {
        ...state,
        wide: !state.wide,
      };
    }
  }
}

export function resolveRightDockTabTitle(
  tab: RightDockTab,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  def?: RightDockPaneDefinition<any>,
): string {
  const explicit = tab.title?.trim();
  if (explicit) {
    return explicit;
  }
  if (def?.resolveTitle) {
    const resolved = def.resolveTitle(tab)?.trim();
    if (resolved) {
      return resolved;
    }
  }
  return def?.defaultTitle ?? String(tab.kind);
}

import type { StudioIconName } from "../../components/icons";
import type {
  BuiltinRightDockPaneKind,
  OpenRightDockPaneInput,
  RightDockPaneDefinition,
  RightDockPaneKind,
  RightDockPaneScope,
  RightDockState,
  RightDockTab,
} from "./types";
import type { RightDockPaneRegistry } from "./registry";

export const MAX_RIGHT_DOCK_TABS = 8;

export const INITIAL_RIGHT_DOCK_STATE: RightDockState = {
  open: false,
  tabs: [],
  activeTabId: null,
  wide: false,
  lastCollapsedSnapshot: null,
};

export const BUILTIN_PANE_SCOPE_MAP: Readonly<
  Record<BuiltinRightDockPaneKind, RightDockPaneScope>
> = {
  work_item: "project",
  task_summary: "project",
  task_report: "project",
  knowledge_doc: "project",
  worker_session: "project",
  file_diff: "project",
  dag_task: "project",
  member_profile: "project",
  bot_turn_replay: "project",
  org_thread: "project",
  creative_plan: "project",
  trace: "project",
  project_overview: "project",
  game_preview: "project_synced",
  needs_you_queue: "global",
  global_queue: "global",
  browser: "utility",
  connectors: "utility",
  image_viewer: "utility",
  capability_run: "utility",
  plugin: "utility",
};

const PLAN_PANE_KIND_ALIASES: ReadonlySet<string> = new Set([
  "creative_plan",
  "explore_plan",
  "explore_plan_card",
]);

/**
 * Normalizes legacy/alias pane kind identifiers to their canonical built-in kind.
 */
export function normalizeRightDockPaneKind(
  kind: RightDockPaneKind,
): RightDockPaneKind {
  const clean = typeof kind === "string" ? kind.trim().toLowerCase() : "";
  if (PLAN_PANE_KIND_ALIASES.has(clean)) {
    return "creative_plan";
  }
  return kind;
}

export function extractCanonicalPlanId(
  payload?: Record<string, unknown> | null,
): string {
  if (!payload) return "";
  for (const key of [
    "planId",
    "explorePlanId",
    "creativePlanId",
    "reportId",
    "id",
  ]) {
    const raw = readTrimmedString(payload, key);
    if (!raw) continue;
    const normalized = raw
      .replace(/\\/g, "/")
      .replace(/^\.?\/?\.gamestudio\/plans\//i, "")
      .replace(/\.md$/i, "")
      .trim();
    if (normalized) return normalized;
  }
  return "";
}

export function resolveRightDockPaneScope(
  kind: RightDockPaneKind,
  defScope?: RightDockPaneScope,
): RightDockPaneScope {
  if (defScope) return defScope;
  const normalizedKind = normalizeRightDockPaneKind(kind);
  return (
    (BUILTIN_PANE_SCOPE_MAP as Record<string, RightDockPaneScope | undefined>)[
      normalizedKind
    ] ?? "utility"
  );
}

function readTrimmedString(
  payload: Record<string, unknown> | null | undefined,
  key: string,
): string {
  const val = payload?.[key];
  return typeof val === "string" ? val.trim() : "";
}

/**
 * Generates the single canonical `singletonKey` for all built-in right-dock pane kinds
 * (Master Spec §2.4). Returns `undefined` for non-builtin plugin pane kinds.
 */
export function resolveCanonicalSingletonKey(
  kind: RightDockPaneKind,
  payload?: Record<string, unknown> | null,
): string | null | undefined {
  const normalizedKind = normalizeRightDockPaneKind(kind);
  const p = payload ?? {};
  const pid = readTrimmedString(p, "projectId") || "current";

  switch (normalizedKind) {
    case "work_item": {
      const itemId = readTrimmedString(p, "itemId");
      return itemId ? `wi:${pid}:${itemId}` : null;
    }
    case "task_summary": {
      const itemId = readTrimmedString(p, "itemId");
      return itemId ? `tsum:${pid}:${itemId}` : null;
    }
    case "task_report": {
      const taskId = readTrimmedString(p, "taskId");
      return taskId ? `report:${pid}:${taskId}` : null;
    }
    case "knowledge_doc": {
      const docPath = readTrimmedString(p, "path");
      return docPath ? `kdoc:${pid}:${docPath}` : null;
    }
    case "worker_session": {
      const jobId = readTrimmedString(p, "jobId");
      return jobId ? `worker:${pid}:${jobId}` : null;
    }
    case "file_diff": {
      const taskId = readTrimmedString(p, "taskId");
      const filePath = readTrimmedString(p, "filePath");
      if (!taskId) return null;
      return filePath ? `diff:${pid}:${taskId}:${filePath}` : `diff:${pid}:${taskId}`;
    }
    case "dag_task": {
      const taskId = readTrimmedString(p, "taskId");
      return taskId ? `dag:${pid}:${taskId}` : null;
    }
    case "member_profile": {
      const memberId = readTrimmedString(p, "memberId");
      return memberId ? `member:${pid}:${memberId}` : null;
    }
    case "bot_turn_replay": {
      const turnId = readTrimmedString(p, "turnId");
      return turnId ? `turn:${pid}:${turnId}` : null;
    }
    case "org_thread": {
      const threadId = readTrimmedString(p, "threadId");
      const rootMessageId = readTrimmedString(p, "rootMessageId") || "root";
      return threadId ? `thread:${pid}:${threadId}:${rootMessageId}` : null;
    }
    case "creative_plan": {
      const planId = extractCanonicalPlanId(p);
      return planId ? `plan:${planId}` : null;
    }
    case "trace": {
      const jobId = readTrimmedString(p, "jobId");
      const capsuleMessageId = readTrimmedString(p, "capsuleMessageId");
      return `trace:${pid}:${jobId || capsuleMessageId || "latest"}`;
    }
    case "project_overview": {
      return `overview:${pid}`;
    }
    case "game_preview":
      return "game_preview";
    case "needs_you_queue":
      return "needs_you_queue";
    case "global_queue":
      return "global_queue";
    case "browser": {
      const tabSlot = readTrimmedString(p, "tabSlot") || "default";
      return `browser:${tabSlot}`;
    }
    case "connectors":
      return "connectors";
    case "image_viewer": {
      const src = readTrimmedString(p, "src");
      return src ? `img:${src}` : null;
    }
    case "capability_run": {
      const result = p.result as { slug?: unknown } | undefined;
      const slug = typeof result?.slug === "string" ? result.slug.trim() : readTrimmedString(p, "slug");
      return slug ? `cap_run:${slug}` : null;
    }
    case "plugin": {
      const pluginId = readTrimmedString(p, "pluginId");
      return pluginId ? `plugin:${pluginId}` : null;
    }
    default:
      return undefined;
  }
}

export type RightDockAction =
  | {
      type: "open_pane";
      id: string;
      input: OpenRightDockPaneInput<Record<string, unknown>>;
      resolvedSingletonKey?: string | null;
      resolvedScope?: RightDockPaneScope;
      now?: number;
    }
  | {
      type: "activate_tab";
      tabId: string;
      openDock?: boolean;
      now?: number;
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
    }
  | {
      type: "reconcile_project_scope";
      projectId: string | null;
      projectName?: string | null;
    }
  | {
      type: "pop_escape";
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
  if (input.singletonKey === null) {
    return null;
  }
  const canonical = resolveCanonicalSingletonKey(input.kind, input.payload);
  if (canonical !== undefined) {
    return canonical;
  }
  if (input.singletonKey !== undefined) {
    return input.singletonKey;
  }
  const def = registry?.get(input.kind);
  if (def?.resolveSingletonKey) {
    return def.resolveSingletonKey(input.payload ?? {});
  }
  return null;
}

function evictTabsOverLimit(
  tabs: RightDockTab[],
  protectedIds: ReadonlySet<string>,
  maxTabs: number,
): RightDockTab[] {
  if (tabs.length <= maxTabs) return tabs;
  let next = [...tabs];
  const evictedIds = new Set<string>();

  while (next.length > maxTabs) {
    const pickOldest = (candidates: RightDockTab[]): RightDockTab | null => {
      if (candidates.length === 0) return null;
      return candidates.reduce((oldest, cur) => {
        const oldestTs = oldest.lastActiveAt ?? oldest.openedAt;
        const curTs = cur.lastActiveAt ?? cur.openedAt;
        return curTs < oldestTs ? cur : oldest;
      });
    };

    const inactiveProjectTabs = next.filter(
      (t) =>
        !protectedIds.has(t.id) &&
        resolveRightDockPaneScope(t.kind, t.scope) === "project",
    );
    const inactiveAnyTabs = next.filter((t) => !protectedIds.has(t.id));
    const victim = pickOldest(inactiveProjectTabs) ?? pickOldest(inactiveAnyTabs);
    if (!victim) break;
    evictedIds.add(victim.id);
    next = next.filter((t) => t.id !== victim.id);
  }

  if (evictedIds.size === 0) return next;
  return next.map((t) =>
    t.parentTabId && evictedIds.has(t.parentTabId)
      ? { ...t, parentTabId: null }
      : t,
  );
}

function closeTabInternal(state: RightDockState, tabId: string): RightDockState {
  const idx = state.tabs.findIndex((t) => t.id === tabId);
  if (idx < 0) {
    return state;
  }
  const closedTab = state.tabs[idx]!;
  const fallbackParentId = closedTab.parentTabId ?? null;
  const remaining = state.tabs
    .filter((t) => t.id !== tabId)
    .map((t) =>
      t.parentTabId === tabId
        ? { ...t, parentTabId: fallbackParentId }
        : t,
    );
  if (remaining.length === 0) {
    return INITIAL_RIGHT_DOCK_STATE;
  }
  const hasParent =
    fallbackParentId !== null && remaining.some((t) => t.id === fallbackParentId);
  const nextActiveTabId =
    state.activeTabId === tabId
      ? hasParent
        ? fallbackParentId
        : remaining[Math.min(idx, remaining.length - 1)]!.id
      : state.activeTabId;
  return {
    ...state,
    tabs: remaining,
    activeTabId: nextActiveTabId,
  };
}

export function rightDockReducer(
  state: RightDockState,
  action: RightDockAction,
): RightDockState {
  switch (action.type) {
    case "open_pane": {
      const { input } = action;
      const effectiveKind = normalizeRightDockPaneKind(input.kind);
      const rawPayload: Record<string, unknown> = input.payload ?? {};
      const incomingPayload: Record<string, unknown> =
        effectiveKind === "creative_plan"
          ? (() => {
              const canonicalPlanId = extractCanonicalPlanId(rawPayload);
              return canonicalPlanId && !readTrimmedString(rawPayload, "planId")
                ? { ...rawPayload, planId: canonicalPlanId }
                : rawPayload;
            })()
          : rawPayload;
      const canonical =
        input.singletonKey === null
          ? null
          : resolveCanonicalSingletonKey(effectiveKind, incomingPayload);
      const matchKey =
        input.singletonKey === null
          ? null
          : canonical !== undefined
            ? canonical
            : input.singletonKey !== undefined
              ? input.singletonKey
              : (action.resolvedSingletonKey ?? null);
      const shouldActivate = input.activate !== false;
      const shouldOpenDock = input.openDock !== false ? true : state.open;

      if (matchKey !== null) {
        const existingIndex = state.tabs.findIndex(
          (t) =>
            normalizeRightDockPaneKind(t.kind) === effectiveKind &&
            t.singletonKey === matchKey,
        );
        if (existingIndex >= 0) {
          const existing = state.tabs[existingIndex]!;
          const existingPid = readTrimmedString(existing.payload, "projectId");
          const incomingPid = readTrimmedString(incomingPayload, "projectId");
          const mergedPayload = {
            ...existing.payload,
            ...incomingPayload,
            ...(existingPid && !incomingPid ? { projectId: existingPid } : {}),
          };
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

          const now = action.now ?? Date.now();
          const nextTabs = state.tabs.map((t, idx) =>
            idx === existingIndex
              ? {
                  ...t,
                  kind: effectiveKind,
                  payload: payloadUnchanged ? t.payload : mergedPayload,
                  ...(nextTitle !== undefined ? { title: nextTitle } : {}),
                  ...(shouldActivate ? { lastActiveAt: now } : {}),
                }
              : t,
          );
          return {
            ...state,
            open: shouldOpenDock,
            tabs: nextTabs,
            activeTabId: nextActiveTabId,
            ...(shouldOpenDock ? { lastCollapsedSnapshot: null } : {}),
          };
        }
      }

      const now = action.now ?? Date.now();
      const explicitParentValid =
        typeof input.parentTabId === "string" &&
        state.tabs.some((t) => t.id === input.parentTabId);
      const implicitParentValid =
        Boolean(input.fromRightDock) &&
        state.open &&
        state.activeTabId !== null &&
        state.tabs.some((t) => t.id === state.activeTabId);
      const resolvedParentTabId = explicitParentValid
        ? input.parentTabId!
        : implicitParentValid
          ? state.activeTabId
          : null;
      const resolvedScope = resolveRightDockPaneScope(
        effectiveKind,
        input.scope ?? action.resolvedScope,
      );

      const nextTab: RightDockTab = {
        id: action.id,
        kind: effectiveKind,
        ...(input.title !== undefined ? { title: input.title } : {}),
        singletonKey: matchKey,
        payload: { ...incomingPayload },
        openedAt: now,
        lastActiveAt: now,
        parentTabId: resolvedParentTabId,
        scope: resolvedScope,
      };

      const anchorId = resolvedParentTabId ?? state.activeTabId;
      const anchorIndex = anchorId
        ? state.tabs.findIndex((t) => t.id === anchorId)
        : -1;
      const insertedTabs =
        anchorIndex >= 0
          ? [
              ...state.tabs.slice(0, anchorIndex + 1),
              nextTab,
              ...state.tabs.slice(anchorIndex + 1),
            ]
          : [...state.tabs, nextTab];

      const nextActiveTabId = shouldActivate
        ? nextTab.id
        : (state.activeTabId ?? nextTab.id);
      const protectedIds = new Set<string>([nextTab.id]);
      if (nextActiveTabId) protectedIds.add(nextActiveTabId);
      const boundedTabs = evictTabsOverLimit(
        insertedTabs,
        protectedIds,
        MAX_RIGHT_DOCK_TABS,
      );

      return {
        ...state,
        open: shouldOpenDock,
        tabs: boundedTabs,
        activeTabId: nextActiveTabId,
        ...(shouldOpenDock ? { lastCollapsedSnapshot: null } : {}),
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
      const now = action.now ?? Date.now();
      return {
        ...state,
        open: nextOpen,
        activeTabId: target.id,
        tabs:
          state.activeTabId === target.id
            ? state.tabs
            : state.tabs.map((t) =>
                t.id === target.id ? { ...t, lastActiveAt: now } : t,
              ),
        ...(nextOpen ? { lastCollapsedSnapshot: null } : {}),
      };
    }

    case "close_tab": {
      return closeTabInternal(state, action.tabId);
    }

    case "close_all_tabs": {
      if (
        !state.open &&
        state.tabs.length === 0 &&
        state.activeTabId === null &&
        !state.wide &&
        !state.lastCollapsedSnapshot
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
      if (!action.open) {
        return {
          ...state,
          open: false,
          lastCollapsedSnapshot: {
            activeTabId: state.activeTabId,
            wide: state.wide,
          },
        };
      }
      const snap = state.lastCollapsedSnapshot;
      const restoredActiveId =
        snap?.activeTabId && state.tabs.some((t) => t.id === snap.activeTabId)
          ? snap.activeTabId
          : state.activeTabId && state.tabs.some((t) => t.id === state.activeTabId)
            ? state.activeTabId
            : (state.tabs[state.tabs.length - 1]?.id ?? null);
      return {
        ...state,
        open: true,
        activeTabId: restoredActiveId,
        wide: snap ? snap.wide : state.wide,
        lastCollapsedSnapshot: null,
      };
    }

    case "toggle_open": {
      if (state.open) {
        return {
          ...state,
          open: false,
          lastCollapsedSnapshot: {
            activeTabId: state.activeTabId,
            wide: state.wide,
          },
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
        const snap = state.lastCollapsedSnapshot;
        const restoredActiveId =
          snap?.activeTabId && state.tabs.some((t) => t.id === snap.activeTabId)
            ? snap.activeTabId
            : state.activeTabId && state.tabs.some((t) => t.id === state.activeTabId)
              ? state.activeTabId
              : state.tabs[state.tabs.length - 1]!.id;
        return {
          ...state,
          open: true,
          activeTabId: restoredActiveId,
          wide: snap ? snap.wide : state.wide,
          lastCollapsedSnapshot: null,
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

    case "reconcile_project_scope": {
      if (state.tabs.length === 0) {
        return state;
      }
      const nextProjectId = action.projectId?.trim() || null;
      const nextProjectName = action.projectName?.trim() || null;
      let changed = false;
      const keptTabs: RightDockTab[] = [];

      for (const tab of state.tabs) {
        const scope = resolveRightDockPaneScope(tab.kind, tab.scope);
        if (scope === "project") {
          const tabPid = readTrimmedString(tab.payload, "projectId");
          if (!nextProjectId || !tabPid || tabPid !== nextProjectId) {
            changed = true;
            continue;
          }
          keptTabs.push(tab);
        } else if (scope === "project_synced") {
          const prevPid = readTrimmedString(tab.payload, "projectId") || null;
          const nextTitle =
            nextProjectId && prevPid !== nextProjectId && nextProjectName
              ? `预览 · ${nextProjectName}`
              : tab.title;
          if (prevPid !== nextProjectId || nextTitle !== tab.title) {
            changed = true;
            keptTabs.push({
              ...tab,
              payload: { ...tab.payload, projectId: nextProjectId },
              ...(nextTitle !== undefined ? { title: nextTitle } : {}),
            });
          } else {
            keptTabs.push(tab);
          }
        } else {
          keptTabs.push(tab);
        }
      }

      if (!changed) {
        return state;
      }
      if (keptTabs.length === 0) {
        return INITIAL_RIGHT_DOCK_STATE;
      }

      const validIds = new Set(keptTabs.map((t) => t.id));
      const cleanedTabs = keptTabs.map((t) =>
        t.parentTabId && !validIds.has(t.parentTabId)
          ? { ...t, parentTabId: null }
          : t,
      );
      const nextActiveTabId =
        state.activeTabId && validIds.has(state.activeTabId)
          ? state.activeTabId
          : cleanedTabs[cleanedTabs.length - 1]!.id;

      return {
        ...state,
        tabs: cleanedTabs,
        activeTabId: nextActiveTabId,
      };
    }

    case "pop_escape": {
      if (!state.open) {
        return state;
      }
      const active = state.activeTabId
        ? state.tabs.find((t) => t.id === state.activeTabId)
        : undefined;
      if (active?.parentTabId) {
        return closeTabInternal(state, active.id);
      }
      return {
        ...state,
        open: false,
        lastCollapsedSnapshot: {
          activeTabId: state.activeTabId,
          wide: state.wide,
        },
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

const REDUNDANT_TITLE_PREFIX_RE = /^(?:报告|方案|会话|任务|概览|预览|文档)\s*·\s*/;

export function resolveRightDockTabShortTitle(
  tab: RightDockTab,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  def?: RightDockPaneDefinition<any>,
): string {
  if (def?.resolveShortTitle) {
    const resolved = def.resolveShortTitle(tab)?.trim();
    if (resolved) {
      return resolved;
    }
  }
  const full = resolveRightDockTabTitle(tab, def);
  return full.replace(REDUNDANT_TITLE_PREFIX_RE, "").trim() || full;
}

export function resolveRightDockTabIcon(
  tab: RightDockTab,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  def?: RightDockPaneDefinition<any>,
): StudioIconName {
  if (def?.resolveIcon) {
    return def.resolveIcon(tab);
  }
  return def?.icon ?? "file-text";
}

export type ExternalLinkSurface =
  | "chat"
  | "report"
  | "wiki"
  | "composer"
  | "capability"
  | "generic";

export interface ExternalLinkClickEventLike {
  metaKey?: boolean;
  ctrlKey?: boolean;
  shiftKey?: boolean;
  altKey?: boolean;
  button?: number;
}

export function isExternalLinkBypassEvent(
  event?: ExternalLinkClickEventLike | null,
): boolean {
  if (!event) return false;
  return Boolean(
    event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey ||
      (typeof event.button === "number" && event.button !== 0),
  );
}

export interface OpenExternalLinkOptions {
  event?: ExternalLinkClickEventLike | null;
  openPane?: <TPayload = Record<string, unknown>>(
    input: OpenRightDockPaneInput<TPayload>,
  ) => string;
  openExternalHandler?: (url: string, surface?: ExternalLinkSurface) => boolean;
  fromRightDock?: boolean;
}

/**
 * Unified external link router helper:
 * - Bypasses (`returns false`) on `⌘/Ctrl+Click`, `Shift`/`Alt+Click`, or middle-click so native browser handles it;
 * - Otherwise routes `http(s)` links to the right-dock `browser` tab with `openInNewTab: true`.
 */
export function openExternalLink(
  url: string,
  surface: ExternalLinkSurface = "generic",
  options?: OpenExternalLinkOptions,
): boolean {
  const cleanUrl = url.trim();
  if (!cleanUrl) return false;
  if (isExternalLinkBypassEvent(options?.event)) {
    return false;
  }
  if (options?.openExternalHandler) {
    return options.openExternalHandler(cleanUrl, surface);
  }
  if (!/^https?:\/\//i.test(cleanUrl) || !options?.openPane) {
    return false;
  }
  options.openPane({
    kind: "browser",
    payload: {
      url: cleanUrl,
      navNonce: Date.now(),
      openInNewTab: true,
    },
    fromRightDock: options.fromRightDock,
  });
  return true;
}

export type RightDockEscapeOutcome =
  | "overlay"
  | "blur_input"
  | "pop_child_tab"
  | "collapse_dock"
  | "none";

export interface HandleRightDockEscapeOptions {
  hasActiveOverlay: boolean;
  consumeOverlay: () => boolean;
  activeElement?: HTMLElement | null;
  dockOpen: boolean;
  popDockEscape: () => "pop_child_tab" | "collapse_dock" | "none";
}

function isBlurEligibleElement(el: HTMLElement | null | undefined): el is HTMLElement {
  if (!el) return false;
  return (
    el.tagName === "INPUT" ||
    el.tagName === "TEXTAREA" ||
    el.tagName === "SELECT" ||
    el.isContentEditable
  );
}

/**
 * Strict LIFO Escape stack (Master Spec C7):
 * 1. `back-overlay-registry` topmost overlay
 * 2. Focused editable input `blur()`
 * 3. Chained child tab (`parentTabId !== null`) close
 * 4. Collapse right dock preserving restore snapshot
 */
export function handleRightDockEscape(
  options: HandleRightDockEscapeOptions,
): RightDockEscapeOutcome {
  if (options.hasActiveOverlay && options.consumeOverlay()) {
    return "overlay";
  }
  if (isBlurEligibleElement(options.activeElement)) {
    options.activeElement.blur();
    return "blur_input";
  }
  if (!options.dockOpen) {
    return "none";
  }
  return options.popDockEscape();
}

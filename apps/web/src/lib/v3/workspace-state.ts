import type { ProjectViewMode, StudioTab } from "../stores/types";

export type StartupPreference =
  | "last_project_board"
  | "global_overview"
  | "last_location";

export type WorkspaceMode = "board" | "comm";

export type BoardView =
  | "overview"
  | "kanban"
  | "list"
  | "gantt"
  | "dependency";

export type StandaloneWorkView = "rollup" | "creative_plan" | null;

export type WorkDetailTargetSubTab =
  | "overview"
  | "detail"
  | "plan"
  | "execution"
  | "report"
  | "diff"
  | "trace";

export interface StartupDeepLink {
  projectId: string | null;
  itemId: string | null;
  tab: WorkDetailTargetSubTab | null;
  reportId: string | null;
  planId: string | null;
}

const VALID_WORK_DETAIL_SUBTABS: ReadonlySet<string> = new Set([
  "overview",
  "detail",
  "plan",
  "execution",
  "report",
  "diff",
  "trace",
]);

/** Maps v8 sub-tab names to legacy v7 WorkDetailSubTab keys for Wave 0 compatibility. */
export function normalizeWorkDetailSubTabForLegacy(
  tab: WorkDetailTargetSubTab | null | undefined,
): "detail" | "plan" | "report" | "diff" | "trace" {
  switch (tab) {
    case "plan":
      return "plan";
    case "report":
      return "report";
    case "diff":
    case "execution":
      return "diff";
    case "trace":
      return "trace";
    case "overview":
    case "detail":
    default:
      return "detail";
  }
}

/** Parses `/?project=&item=&tab=&report=&plan=` startup deep links safely. */
export function parseStartupDeepLink(
  search?: string | null,
): StartupDeepLink | null {
  const raw =
    search !== undefined
      ? search
      : typeof window !== "undefined"
        ? window.location.search
        : "";
  if (!raw) return null;
  try {
    const sp = new URLSearchParams(raw);
    const projectId = sp.get("project")?.trim() || null;
    const itemId = sp.get("item")?.trim() || null;
    const rawTab = sp.get("tab")?.trim().toLowerCase() || null;
    const tab =
      rawTab && VALID_WORK_DETAIL_SUBTABS.has(rawTab)
        ? (rawTab as WorkDetailTargetSubTab)
        : null;
    const reportId = sp.get("report")?.trim() || null;
    const planId = sp.get("plan")?.trim() || null;
    if (!projectId && !itemId && !tab && !reportId && !planId) {
      return null;
    }
    return { projectId, itemId, tab, reportId, planId };
  } catch {
    return null;
  }
}

export type CommSelection =
  | { kind: "supervisor" }
  | { kind: "group"; threadId: string }
  | { kind: "member"; memberId: string; threadId?: string };

export interface CommMemberPrefs {
  expanded?: boolean;
  pinned?: boolean;
  muted?: boolean;
}

export type GlobalOverviewFilter = "all" | "attention" | "running" | "needs_you";

export const STARTUP_PREF_KEY = "gamestudio_v3_startup";
export const GLOBAL_FILTER_KEY = "gamestudio_v3_global_filter";
export const AUTOMATION_PROJECT_KEY = "gamestudio_v3_automation_project";
export const ARCHIVED_PROJECTS_KEY = "gamestudio_archived_projects";
export const PINNED_PROJECTS_KEY = "gamestudio_pinned_projects";
export const ALL_PROJECTS_SCOPE_KEY = "gamestudio_v8_all_projects_scope";

const VALID_STARTUP_PREFS: ReadonlySet<string> = new Set([
  "last_project_board",
  "global_overview",
  "last_location",
]);

const VALID_BOARD_VIEWS: ReadonlySet<string> = new Set([
  "overview",
  "kanban",
  "list",
  "gantt",
  "dependency",
]);

const VALID_GLOBAL_FILTERS: ReadonlySet<string> = new Set([
  "all",
  "attention",
  "running",
  "needs_you",
]);

const VALID_PROJECT_VIEW_MODES: ReadonlySet<string> = new Set([
  "overview",
  "comm",
  "chat",
  "board",
  "reports",
  "knowledge",
  "skills",
  "preview",
  "team",
]);

const VALID_BOARD_SUBVIEWS: ReadonlySet<string> = new Set([
  "overview",
  "board",
  "reports",
  "knowledge",
  "skills",
  "preview",
  "team",
]);

export function boardViewStorageKey(projectId: string): string {
  return `gamestudio_v3_board_view:${projectId}`;
}

export function commSelectionStorageKey(projectId: string): string {
  return `gamestudio_v3_comm_sel:${projectId}`;
}

export function commPrefsStorageKey(projectId: string): string {
  return `gamestudio_v3_comm_prefs:${projectId}`;
}

export function boardLastSubviewStorageKey(projectId: string): string {
  return `gamestudio_v3_board_subview:${projectId}`;
}

function defaultStorage(): Pick<Storage, "getItem" | "setItem"> | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function deriveWorkspaceMode(viewMode: ProjectViewMode): WorkspaceMode {
  return viewMode === "comm" || viewMode === "chat" ? "comm" : "board";
}

export function normalizeLegacyProjectViewMode(
  raw?: string | null,
): ProjectViewMode {
  if (!raw) return "overview";
  const trimmed = raw.trim();
  if (trimmed === "chat") return "comm";
  if (trimmed === "reports") return "board";
  if (VALID_PROJECT_VIEW_MODES.has(trimmed)) {
    return trimmed as ProjectViewMode;
  }
  return "overview";
}

export interface StartupProjectRef {
  id: string;
  status?: string | null;
}

export interface ResolveStartupLocationInput {
  pref?: StartupPreference | string | null;
  lastProjectId?: string | null;
  projects: ReadonlyArray<StartupProjectRef>;
  accessibleProjectIds?: ReadonlySet<string> | ReadonlyArray<string> | null;
  archivedProjectIds?: ReadonlySet<string> | ReadonlyArray<string> | null;
  savedTab?: string | null;
  savedProjectView?: string | null;
  isMobile?: boolean;
}

export interface StartupLocationResult {
  activeTab: StudioTab;
  projectId: string | "all";
  viewMode: ProjectViewMode;
}

function toIdSet(
  input?: ReadonlySet<string> | ReadonlyArray<string> | null,
): ReadonlySet<string> | null {
  if (!input) return null;
  if (input instanceof Set) return input;
  return new Set(input);
}

function isProjectUsable(
  projectId: string | null | undefined,
  projects: ReadonlyArray<StartupProjectRef>,
  accessibleSet: ReadonlySet<string> | null,
  archivedSet: ReadonlySet<string> | null,
): projectId is string {
  if (!projectId || projectId === "all") return false;
  const matched = projects.find((p) => p.id === projectId);
  if (!matched) return false;
  if (matched.status === "archived") return false;
  if (archivedSet?.has(projectId)) return false;
  if (accessibleSet && !accessibleSet.has(projectId)) return false;
  return true;
}

export function resolveStartupLocation(
  input: ResolveStartupLocationInput,
): StartupLocationResult {
  const pref: StartupPreference =
    typeof input.pref === "string" && VALID_STARTUP_PREFS.has(input.pref)
      ? (input.pref as StartupPreference)
      : "last_project_board";

  if (pref === "global_overview") {
    return {
      activeTab: "global_board",
      projectId: "all",
      viewMode: "overview",
    };
  }

  const accessibleSet = toIdSet(input.accessibleProjectIds);
  const archivedSet = toIdSet(input.archivedProjectIds);
  const canOpenLastProject = isProjectUsable(
    input.lastProjectId,
    input.projects,
    accessibleSet,
    archivedSet,
  );

  if (pref === "last_location") {
    const savedTab = input.savedTab?.trim() ?? "";
    if (savedTab === "global_home" || savedTab === "global_board") {
      return {
        activeTab: "global_board",
        projectId: "all",
        viewMode: "overview",
      };
    }
    if (savedTab === "global_chat") {
      return {
        activeTab: "global_chat",
        projectId: "all",
        viewMode: input.isMobile ? "comm" : "overview",
      };
    }
    if (savedTab === "capabilities") {
      return {
        activeTab: "capabilities",
        projectId: "all",
        viewMode: "overview",
      };
    }
    if (canOpenLastProject) {
      return {
        activeTab: "chat",
        projectId: input.lastProjectId!,
        viewMode: normalizeLegacyProjectViewMode(input.savedProjectView),
      };
    }
    return input.isMobile
      ? {
          activeTab: "global_chat",
          projectId: "all",
          viewMode: "comm",
        }
      : {
          activeTab: "global_board",
          projectId: "all",
          viewMode: "overview",
        };
  }

  // Mobile v9.0 cold-start default: land on Tab 1 沟通 (comm)
  if (input.isMobile) {
    if (canOpenLastProject) {
      return {
        activeTab: "chat",
        projectId: input.lastProjectId!,
        viewMode: "comm",
      };
    }
    const firstUsable = input.projects.find((p) =>
      isProjectUsable(p.id, input.projects, accessibleSet, archivedSet),
    );
    if (firstUsable) {
      return {
        activeTab: "chat",
        projectId: firstUsable.id,
        viewMode: "comm",
      };
    }
    return {
      activeTab: "global_chat",
      projectId: "all",
      viewMode: "comm",
    };
  }

  // Default: last_project_board (desktop)
  if (canOpenLastProject) {
    return {
      activeTab: "chat",
      projectId: input.lastProjectId!,
      viewMode: "overview",
    };
  }

  return {
    activeTab: "global_board",
    projectId: "all",
    viewMode: "overview",
  };
}

export function readStartupPreference(
  storage?: Pick<Storage, "getItem"> | null,
): StartupPreference {
  const s = storage ?? defaultStorage();
  if (!s) return "last_project_board";
  try {
    const raw = s.getItem(STARTUP_PREF_KEY)?.trim();
    return raw && VALID_STARTUP_PREFS.has(raw)
      ? (raw as StartupPreference)
      : "last_project_board";
  } catch {
    return "last_project_board";
  }
}

export function writeStartupPreference(
  pref: StartupPreference,
  storage?: Pick<Storage, "setItem"> | null,
): void {
  const s = storage ?? defaultStorage();
  if (!s) return;
  try {
    s.setItem(STARTUP_PREF_KEY, pref);
  } catch {
    // ignore storage errors
  }
}

export function readGlobalFilter(
  storage?: Pick<Storage, "getItem"> | null,
): GlobalOverviewFilter {
  const s = storage ?? defaultStorage();
  if (!s) return "all";
  try {
    const raw = s.getItem(GLOBAL_FILTER_KEY)?.trim();
    return raw && VALID_GLOBAL_FILTERS.has(raw)
      ? (raw as GlobalOverviewFilter)
      : "all";
  } catch {
    return "all";
  }
}

export function writeGlobalFilter(
  filter: GlobalOverviewFilter,
  storage?: Pick<Storage, "setItem"> | null,
): void {
  const s = storage ?? defaultStorage();
  if (!s) return;
  try {
    s.setItem(GLOBAL_FILTER_KEY, filter);
  } catch {
    // ignore storage errors
  }
}

export function readBoardView(
  projectId: string,
  storage?: Pick<Storage, "getItem"> | null,
): BoardView {
  if (!projectId) return "kanban";
  const s = storage ?? defaultStorage();
  if (!s) return "kanban";
  try {
    const raw = s.getItem(boardViewStorageKey(projectId))?.trim();
    return raw && VALID_BOARD_VIEWS.has(raw) ? (raw as BoardView) : "kanban";
  } catch {
    return "kanban";
  }
}

export function writeBoardView(
  projectId: string,
  view: BoardView,
  storage?: Pick<Storage, "setItem"> | null,
): void {
  if (!projectId) return;
  const s = storage ?? defaultStorage();
  if (!s) return;
  try {
    s.setItem(boardViewStorageKey(projectId), view);
  } catch {
    // ignore storage errors
  }
}

export function readBoardLastSubview(
  projectId: string,
  storage?: Pick<Storage, "getItem"> | null,
): ProjectViewMode {
  if (!projectId) return "overview";
  const s = storage ?? defaultStorage();
  if (!s) return "overview";
  try {
    const raw = s.getItem(boardLastSubviewStorageKey(projectId))?.trim();
    return raw && VALID_BOARD_SUBVIEWS.has(raw)
      ? (raw as ProjectViewMode)
      : "overview";
  } catch {
    return "overview";
  }
}

export function writeBoardLastSubview(
  projectId: string,
  viewMode: ProjectViewMode,
  storage?: Pick<Storage, "setItem"> | null,
): void {
  if (!projectId || !VALID_BOARD_SUBVIEWS.has(viewMode)) return;
  const s = storage ?? defaultStorage();
  if (!s) return;
  try {
    s.setItem(boardLastSubviewStorageKey(projectId), viewMode);
  } catch {
    // ignore storage errors
  }
}

export function readCommSelection(
  projectId: string,
  storage?: Pick<Storage, "getItem"> | null,
): CommSelection {
  if (!projectId) return { kind: "supervisor" };
  const s = storage ?? defaultStorage();
  if (!s) return { kind: "supervisor" };
  try {
    const raw = s.getItem(commSelectionStorageKey(projectId));
    if (!raw) return { kind: "supervisor" };
    const parsed = JSON.parse(raw) as Partial<CommSelection> & {
      threadId?: unknown;
      memberId?: unknown;
    };
    if (parsed.kind === "group" && typeof parsed.threadId === "string" && parsed.threadId) {
      return { kind: "group", threadId: parsed.threadId };
    }
    if (parsed.kind === "member" && typeof parsed.memberId === "string" && parsed.memberId) {
      return {
        kind: "member",
        memberId: parsed.memberId,
        ...(typeof parsed.threadId === "string" && parsed.threadId
          ? { threadId: parsed.threadId }
          : {}),
      };
    }
    return { kind: "supervisor" };
  } catch {
    return { kind: "supervisor" };
  }
}

export function writeCommSelection(
  projectId: string,
  selection: CommSelection,
  storage?: Pick<Storage, "setItem"> | null,
): void {
  if (!projectId) return;
  const s = storage ?? defaultStorage();
  if (!s) return;
  try {
    s.setItem(commSelectionStorageKey(projectId), JSON.stringify(selection));
  } catch {
    // ignore storage errors
  }
}

export function readCommPrefs(
  projectId: string,
  storage?: Pick<Storage, "getItem"> | null,
): Record<string, CommMemberPrefs> {
  if (!projectId) return {};
  const s = storage ?? defaultStorage();
  if (!s) return {};
  try {
    const raw = s.getItem(commPrefsStorageKey(projectId));
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return {};
    }
    return parsed as Record<string, CommMemberPrefs>;
  } catch {
    return {};
  }
}

export function writeCommPrefs(
  projectId: string,
  prefs: Record<string, CommMemberPrefs>,
  storage?: Pick<Storage, "setItem"> | null,
): void {
  if (!projectId) return;
  const s = storage ?? defaultStorage();
  if (!s) return;
  try {
    s.setItem(commPrefsStorageKey(projectId), JSON.stringify(prefs));
  } catch {
    // ignore storage errors
  }
}

export function readArchivedProjectIds(
  storage?: Pick<Storage, "getItem"> | null,
): string[] {
  const s = storage ?? defaultStorage();
  if (!s) return [];
  try {
    const raw = s.getItem(ARCHIVED_PROJECTS_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed)
      ? parsed.filter((x): x is string => typeof x === "string")
      : [];
  } catch {
    return [];
  }
}

export function readPinnedProjectIds(
  storage?: Pick<Storage, "getItem"> | null,
): string[] {
  const s = storage ?? defaultStorage();
  if (!s) return [];
  try {
    const raw = s.getItem(PINNED_PROJECTS_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed)
      ? parsed.filter((x): x is string => typeof x === "string")
      : [];
  } catch {
    return [];
  }
}

export function readAutomationProjectId(
  storage?: Pick<Storage, "getItem"> | null,
): string {
  const s = storage ?? defaultStorage();
  if (!s) return "";
  try {
    return s.getItem(AUTOMATION_PROJECT_KEY)?.trim() ?? "";
  } catch {
    return "";
  }
}

export function writeAutomationProjectId(
  projectId: string,
  storage?: Pick<Storage, "setItem"> | null,
): void {
  const s = storage ?? defaultStorage();
  if (!s) return;
  try {
    if (projectId.trim()) {
      s.setItem(AUTOMATION_PROJECT_KEY, projectId.trim());
    }
  } catch {
    // ignore storage errors
  }
}

export function readAllProjectsScope(
  storage?: Pick<Storage, "getItem"> | null,
): boolean {
  const s = storage ?? defaultStorage();
  if (!s) return false;
  try {
    const raw = s.getItem(ALL_PROJECTS_SCOPE_KEY)?.trim().toLowerCase();
    return raw === "true" || raw === "1";
  } catch {
    return false;
  }
}

export function writeAllProjectsScope(
  enabled: boolean,
  storage?: Pick<Storage, "setItem"> | null,
): void {
  const s = storage ?? defaultStorage();
  if (!s) return;
  try {
    s.setItem(ALL_PROJECTS_SCOPE_KEY, enabled ? "true" : "false");
  } catch {
    // ignore storage errors
  }
}

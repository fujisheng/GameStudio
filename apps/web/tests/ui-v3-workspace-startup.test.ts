import { beforeEach, describe, expect, it } from "vitest";
import { MOBILE_HOME_MIGRATION_KEY } from "../src/lib/mobile-navigation";
import {
  ALL_PROJECTS_SCOPE_KEY,
  GLOBAL_FILTER_KEY,
  STARTUP_PREF_KEY,
  boardLastSubviewStorageKey,
  boardViewStorageKey,
  commPrefsStorageKey,
  commSelectionStorageKey,
  deriveWorkspaceMode,
  normalizeLegacyProjectViewMode,
  parseStartupDeepLink,
  readAllProjectsScope,
  readBoardLastSubview,
  readBoardView,
  readCommPrefs,
  readCommSelection,
  readGlobalFilter,
  readStartupPreference,
  resolveStartupLocation,
  writeAllProjectsScope,
  writeBoardLastSubview,
  writeBoardView,
  writeCommPrefs,
  writeCommSelection,
  writeGlobalFilter,
  writeStartupPreference,
} from "../src/lib/v3/workspace-state";

const PROJECTS = [
  { id: "p-star", status: "active" },
  { id: "p-mist", status: "active" },
  { id: "p-archived", status: "archived" },
];

describe("UI v3 workspace startup resolution", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("1. lands on project overview board for valid lastProjectId under default last_project_board", () => {
    expect(
      resolveStartupLocation({
        pref: "last_project_board",
        lastProjectId: "p-star",
        projects: PROJECTS,
        accessibleProjectIds: new Set(["p-star", "p-mist"]),
      }),
    ).toEqual({
      activeTab: "chat",
      projectId: "p-star",
      viewMode: "overview",
    });
  });

  it("2. falls back to global_board when lastProjectId was deleted", () => {
    expect(
      resolveStartupLocation({
        pref: "last_project_board",
        lastProjectId: "p-deleted",
        projects: PROJECTS,
        accessibleProjectIds: new Set(["p-star", "p-mist"]),
      }),
    ).toEqual({
      activeTab: "global_board",
      projectId: "all",
      viewMode: "overview",
    });
  });

  it("3. falls back to global_board when there are no projects or no history", () => {
    expect(
      resolveStartupLocation({
        pref: "last_project_board",
        lastProjectId: null,
        projects: [],
      }),
    ).toEqual({
      activeTab: "global_board",
      projectId: "all",
      viewMode: "overview",
    });
    expect(
      resolveStartupLocation({
        pref: "last_project_board",
        lastProjectId: "all",
        projects: PROJECTS,
      }),
    ).toEqual({
      activeTab: "global_board",
      projectId: "all",
      viewMode: "overview",
    });
  });

  it("4. falls back to global_board when lastProjectId is inaccessible", () => {
    expect(
      resolveStartupLocation({
        pref: "last_project_board",
        lastProjectId: "p-mist",
        projects: PROJECTS,
        accessibleProjectIds: ["p-star"],
      }),
    ).toEqual({
      activeTab: "global_board",
      projectId: "all",
      viewMode: "overview",
    });
  });

  it("5. falls back to global_board when lastProjectId is archived locally or by status", () => {
    expect(
      resolveStartupLocation({
        pref: "last_project_board",
        lastProjectId: "p-star",
        projects: PROJECTS,
        archivedProjectIds: ["p-star"],
      }),
    ).toEqual({
      activeTab: "global_board",
      projectId: "all",
      viewMode: "overview",
    });
    expect(
      resolveStartupLocation({
        pref: "last_project_board",
        lastProjectId: "p-archived",
        projects: PROJECTS,
      }),
    ).toEqual({
      activeTab: "global_board",
      projectId: "all",
      viewMode: "overview",
    });
  });

  it("6. honors global_overview preference even with a valid lastProjectId", () => {
    expect(
      resolveStartupLocation({
        pref: "global_overview",
        lastProjectId: "p-star",
        projects: PROJECTS,
      }),
    ).toEqual({
      activeTab: "global_board",
      projectId: "all",
      viewMode: "overview",
    });
  });

  it("7. maps legacy gamestudio_project_view=chat to comm and global_home to global_board", () => {
    expect(normalizeLegacyProjectViewMode("chat")).toBe("comm");
    expect(normalizeLegacyProjectViewMode("reports")).toBe("board");
    expect(normalizeLegacyProjectViewMode("board")).toBe("board");
    expect(normalizeLegacyProjectViewMode("unknown")).toBe("overview");

    expect(
      resolveStartupLocation({
        pref: "last_location",
        lastProjectId: "p-star",
        projects: PROJECTS,
        savedTab: "chat",
        savedProjectView: "chat",
      }),
    ).toEqual({
      activeTab: "chat",
      projectId: "p-star",
      viewMode: "comm",
    });

    expect(
      resolveStartupLocation({
        pref: "last_location",
        lastProjectId: "p-star",
        projects: PROJECTS,
        savedTab: "global_home",
        savedProjectView: "board",
      }),
    ).toEqual({
      activeTab: "global_board",
      projectId: "all",
      viewMode: "overview",
    });
    expect(
      resolveStartupLocation({
        pref: "last_location",
        lastProjectId: "p-star",
        projects: PROJECTS,
        savedTab: "capabilities",
      }),
    ).toEqual({
      activeTab: "capabilities",
      projectId: "all",
      viewMode: "overview",
    });
    expect(
      resolveStartupLocation({
        pref: "last_location",
        lastProjectId: "p-star",
        projects: PROJECTS,
        savedTab: "chat",
        savedProjectView: "skills",
      }),
    ).toEqual({
      activeTab: "chat",
      projectId: "p-star",
      viewMode: "skills",
    });
  });

  it("8. applies the same startup preference on mobile without forcing global_home", () => {
    expect(MOBILE_HOME_MIGRATION_KEY).toBe("gamestudio_mobile_home_v4_init");
    expect(
      resolveStartupLocation({
        pref: "last_project_board",
        lastProjectId: "p-star",
        projects: PROJECTS,
        isMobile: true,
      }),
    ).toEqual({
      activeTab: "chat",
      projectId: "p-star",
      viewMode: "overview",
    });
  });

  it("derives workspaceMode cleanly from ProjectViewMode", () => {
    expect(deriveWorkspaceMode("comm")).toBe("comm");
    expect(deriveWorkspaceMode("chat")).toBe("comm");
    expect(deriveWorkspaceMode("overview")).toBe("board");
    expect(deriveWorkspaceMode("board")).toBe("board");
    expect(deriveWorkspaceMode("reports")).toBe("board");
    expect(deriveWorkspaceMode("knowledge")).toBe("board");
    expect(deriveWorkspaceMode("skills")).toBe("board");
    expect(deriveWorkspaceMode("preview")).toBe("board");
    expect(deriveWorkspaceMode("team")).toBe("board");
  });

  it("persists and restores per-project board/comm/global preferences safely", () => {
    expect(STARTUP_PREF_KEY).toBe("gamestudio_v3_startup");
    expect(GLOBAL_FILTER_KEY).toBe("gamestudio_v3_global_filter");
    expect(boardViewStorageKey("p-1")).toBe("gamestudio_v3_board_view:p-1");
    expect(commSelectionStorageKey("p-1")).toBe("gamestudio_v3_comm_sel:p-1");
    expect(commPrefsStorageKey("p-1")).toBe("gamestudio_v3_comm_prefs:p-1");
    expect(boardLastSubviewStorageKey("p-1")).toBe("gamestudio_v3_board_subview:p-1");

    expect(readStartupPreference()).toBe("last_project_board");
    writeStartupPreference("global_overview");
    expect(readStartupPreference()).toBe("global_overview");

    expect(readGlobalFilter()).toBe("all");
    writeGlobalFilter("attention");
    expect(readGlobalFilter()).toBe("attention");

    expect(readBoardView("p-1")).toBe("kanban");
    writeBoardView("p-1", "gantt");
    expect(readBoardView("p-1")).toBe("gantt");

    expect(readBoardLastSubview("p-1")).toBe("overview");
    writeBoardLastSubview("p-1", "reports");
    expect(readBoardLastSubview("p-1")).toBe("reports");

    expect(readCommSelection("p-1")).toEqual({ kind: "supervisor" });
    writeCommSelection("p-1", { kind: "group", threadId: "t-1" });
    expect(readCommSelection("p-1")).toEqual({ kind: "group", threadId: "t-1" });
    window.localStorage.setItem(commSelectionStorageKey("p-1"), "{bad json");
    expect(readCommSelection("p-1")).toEqual({ kind: "supervisor" });

    expect(readCommPrefs("p-1")).toEqual({});
    writeCommPrefs("p-1", { m1: { expanded: true, pinned: true, muted: false } });
    expect(readCommPrefs("p-1")).toEqual({ m1: { expanded: true, pinned: true, muted: false } });
  });

  it("parses startup deep links (?project=&item=&tab=&report=&plan=)", () => {
    expect(parseStartupDeepLink("")).toBeNull();
    expect(parseStartupDeepLink("?foo=bar")).toBeNull();
    expect(
      parseStartupDeepLink("?project=p-star&item=wi-12&tab=report"),
    ).toEqual({
      projectId: "p-star",
      itemId: "wi-12",
      tab: "report",
      reportId: null,
      planId: null,
    });
    expect(
      parseStartupDeepLink("?project=p-star&report=tkt-9&tab=invalid"),
    ).toEqual({
      projectId: "p-star",
      itemId: null,
      tab: null,
      reportId: "tkt-9",
      planId: null,
    });
  });

  it("persists isAllProjectsScope safely with default false", () => {
    expect(ALL_PROJECTS_SCOPE_KEY).toBe("gamestudio_v8_all_projects_scope");
    expect(readAllProjectsScope()).toBe(false);
    writeAllProjectsScope(true);
    expect(readAllProjectsScope()).toBe(true);
    window.localStorage.setItem(ALL_PROJECTS_SCOPE_KEY, "1");
    expect(readAllProjectsScope()).toBe(true);
    writeAllProjectsScope(false);
    expect(readAllProjectsScope()).toBe(false);
    window.localStorage.setItem(ALL_PROJECTS_SCOPE_KEY, "invalid");
    expect(readAllProjectsScope()).toBe(false);
  });
});

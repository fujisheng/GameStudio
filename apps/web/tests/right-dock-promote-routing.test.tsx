import { act, render, waitFor } from "@testing-library/react";
import { useState, type ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import type { Project } from "@gamestudio/protocol";
import {
  StudioContext,
  type PendingWorkRouteTarget,
  type ProjectViewMode,
  type StudioContextValue,
  type StudioTab,
} from "../src/lib/store";
import {
  WorkspaceV3Provider,
  useWorkspaceV3,
  type WorkspaceV3ContextValue,
} from "../src/lib/v3/workspace-context";
import { resetWorkCol2Store } from "../src/lib/v3/work-col2-store";

const NOW = 1_700_000_000_000;

const PROJECT: Project = {
  id: "proj-promote",
  name: "星际幸存者",
  slug: "star-survivor",
  description: "测试项目",
  engineType: "unity",
  priority: 90,
  status: "active",
  defaultWorkspaceMode: "git_worktree",
  baseBranch: "main",
  gitRemote: "origin",
  artifactRetentionDays: 30,
  settings: {},
  createdAt: NOW,
  updatedAt: NOW,
};

function Harness({
  onReady,
}: {
  onReady: (api: {
    getV3: () => WorkspaceV3ContextValue;
    getCol2Open: () => boolean;
    getSelectedCreativePlanId: () => string | null;
    emitRoute: (target: Omit<PendingWorkRouteTarget, "nonce">) => void;
    switchToDocs: () => void;
  }) => void;
}) {
  const [activeTab, setActiveTabState] = useState<StudioTab>("chat");
  const [projectViewMode, setProjectViewMode] = useState<ProjectViewMode>("overview");
  const [selectedProjectId, setSelectedProjectId] = useState<string>(PROJECT.id);
  const [col2Open, setCol2Open] = useState<boolean>(true);
  const [selectedTaskReportId, setSelectedTaskReportId] = useState<string | null>(null);
  const [selectedCreativePlanId, setSelectedCreativePlanId] = useState<string | null>(null);
  const [pendingWorkRouteTarget, setPendingWorkRouteTarget] =
    useState<PendingWorkRouteTarget | null>(null);
  const [nonce, setNonce] = useState(1);

  const mockStudio = {
    authStatus: "authenticated",
    projects: [PROJECT],
    selectedProjectId,
    setSelectedProjectId,
    activeTab,
    setActiveTab: (tab: StudioTab) => setActiveTabState(tab),
    projectViewMode,
    setProjectViewMode,
    openProjectView: (pid: string, mode: ProjectViewMode) => {
      setSelectedProjectId(pid);
      setProjectViewMode(mode);
      setActiveTabState("chat");
    },
    col2Open,
    setCol2Open,
    selectedTaskReportId,
    setSelectedTaskReportId,
    selectedCreativePlanId,
    setSelectedCreativePlanId,
    pendingWorkRouteTarget,
    clearPendingWorkRouteTarget: (appliedNonce?: number) => {
      setPendingWorkRouteTarget((cur) =>
        !cur || appliedNonce === undefined || cur.nonce === appliedNonce ? null : cur,
      );
    },
    dispatchOverview: { projects: [], pendingDecisions: [], pendingEvolutions: [] },
    inbox: { blockers: [], gates: [] },
    globalBoardVersion: 0,
    orgInboxVersion: 0,
    workItemsVersionByProject: {},
    refreshAll: vi.fn(),
  } as unknown as StudioContextValue;

  function Capture({ children }: { children?: ReactNode }) {
    const v3 = useWorkspaceV3();
    onReady({
      getV3: () => v3,
      getCol2Open: () => col2Open,
      getSelectedCreativePlanId: () => selectedCreativePlanId,
      emitRoute: (target) => {
        const nextNonce = nonce + 1;
        setNonce(nextNonce);
        setProjectViewMode("board");
        setActiveTabState("chat");
        setPendingWorkRouteTarget({ ...target, nonce: nextNonce });
      },
      switchToDocs: () => {
        setProjectViewMode("knowledge");
        setActiveTabState("chat");
      },
    });
    return <>{children}</>;
  }

  return (
    <StudioContext.Provider value={mockStudio}>
      <WorkspaceV3Provider>
        <Capture />
      </WorkspaceV3Provider>
    </StudioContext.Provider>
  );
}

describe("HF-03 RightDock promote routing after visiting Board", () => {
  it("routes task_report, file_diff, and creative_plan into tasks domain and restores Col 2", async () => {
    resetWorkCol2Store();
    let apiRef!: {
      getV3: () => WorkspaceV3ContextValue;
      getCol2Open: () => boolean;
      getSelectedCreativePlanId: () => string | null;
      emitRoute: (target: Omit<PendingWorkRouteTarget, "nonce">) => void;
      switchToDocs: () => void;
    };

    render(<Harness onReady={(a) => (apiRef = a)} />);

    // Step 1: Visit Board (sets internal workEntryDomain = "board" and auto-collapses Col 2)
    act(() => {
      apiRef.getV3().enterProjectBoard(PROJECT.id, { view: "kanban" });
    });
    await waitFor(() => {
      expect(apiRef.getV3().activeDomain).toBe("board");
      expect(apiRef.getCol2Open()).toBe(false);
    });

    // Step 2: Switch to Docs while workEntryDomain stays "board"
    act(() => {
      apiRef.switchToDocs();
    });
    await waitFor(() => {
      expect(apiRef.getV3().activeDomain).toBe("docs");
      expect(apiRef.getCol2Open()).toBe(false);
    });

    // Step 3a: Promote linked task_report -> tasks domain, report tab, Col 2 restored
    act(() => {
      apiRef.emitRoute({
        projectId: PROJECT.id,
        workItemId: "wi-combat-1",
        subTab: "report",
        standaloneReportId: null,
        standaloneWorkView: null,
        creativePlanId: null,
      });
    });
    await waitFor(() => {
      expect(apiRef.getV3().activeDomain).toBe("tasks");
      expect(apiRef.getV3().selectedWorkItemId).toBe("wi-combat-1");
      expect(apiRef.getV3().selectedWorkDetailSubTab).toBe("report");
      expect(apiRef.getCol2Open()).toBe(true);
    });

    // Step 3b: Re-visit Board & Docs, then promote unlinked file_diff/standalone report
    act(() => {
      apiRef.getV3().enterProjectBoard(PROJECT.id, { view: "kanban" });
    });
    await waitFor(() => {
      expect(apiRef.getV3().activeDomain).toBe("board");
      expect(apiRef.getCol2Open()).toBe(false);
    });
    act(() => {
      apiRef.switchToDocs();
    });
    act(() => {
      apiRef.emitRoute({
        projectId: PROJECT.id,
        workItemId: null,
        subTab: null,
        standaloneReportId: "job-diff-standalone",
        standaloneWorkView: null,
        creativePlanId: null,
      });
    });
    await waitFor(() => {
      expect(apiRef.getV3().activeDomain).toBe("tasks");
      expect(apiRef.getV3().selectedStandaloneReportId).toBe("job-diff-standalone");
      expect(apiRef.getCol2Open()).toBe(true);
    });

    // Step 3c: Re-visit Board & Docs, then promote creative_plan
    act(() => {
      apiRef.getV3().enterProjectBoard(PROJECT.id, { view: "kanban" });
    });
    await waitFor(() => {
      expect(apiRef.getV3().activeDomain).toBe("board");
      expect(apiRef.getCol2Open()).toBe(false);
    });
    act(() => {
      apiRef.switchToDocs();
    });
    act(() => {
      apiRef.emitRoute({
        projectId: PROJECT.id,
        workItemId: null,
        subTab: null,
        standaloneReportId: null,
        standaloneWorkView: "creative_plan",
        creativePlanId: "plan-boss-phase2",
      });
    });
    await waitFor(() => {
      expect(apiRef.getV3().activeDomain).toBe("tasks");
      expect(apiRef.getV3().standaloneWorkView).toBe("creative_plan");
      expect(apiRef.getSelectedCreativePlanId()).toBe("plan-boss-phase2");
      expect(apiRef.getCol2Open()).toBe(true);
    });
  });
});

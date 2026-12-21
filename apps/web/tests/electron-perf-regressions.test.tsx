import { render, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { StudioProvider, useStudio } from "../src/lib/store";
import {
  clearWorkspaceSnapshots,
  readCachedProjectDispatch,
  writeCachedProjectDispatch,
} from "../src/lib/workspace-snapshot";
import {
  clearAllViewCaches,
  getCachedGlobalBoard,
  getCachedGlobalDispatch,
  getCachedKnowledgeFile,
  getCachedKnowledgeListing,
  getCachedReportAnnotationCounts,
  getCachedTaskReports,
  setCachedGlobalBoard,
  setCachedGlobalDispatch,
  setCachedKnowledgeFile,
  setCachedKnowledgeListing,
  setCachedReportAnnotationCounts,
  setCachedTaskReports,
} from "../src/lib/view-cache";
import type { ProjectDispatchState, WorkerJob } from "../src/lib/api";

function makeProjectDispatch(projectId: string, jobCount = 2, bigText = ""): ProjectDispatchState {
  const now = 1_797_000_000_000;
  const jobs: WorkerJob[] = Array.from({ length: jobCount }, (_, idx) => ({
    id: `job-${projectId}-${idx}`,
    projectId,
    threadId: `thread-${projectId}`,
    dispatchMessageId: null,
    taskId: `task-${idx}`,
    taskTitle: `Task ${idx}`,
    roleId: "tech",
    roleLabel: "Tech",
    agentId: "antigravity",
    modelId: "gemini-4-neon",
    status: idx < 2 ? "running" : "done",
    mandate: bigText ? `MANDATE-${bigText}` : "Do work",
    summary: bigText ? `SUMMARY-${bigText}` : "Done",
    createdAt: now + idx,
    updatedAt: now + idx,
    startedAt: now + idx,
    finishedAt: idx < 2 ? null : now + idx,
  })) as unknown as WorkerJob[];

  return {
    thread: {
      projectId,
      status: "idle",
      orcaEnvironment: "local",
      orcaRepoId: "repo-1",
      orcaRepoPath: `/tmp/${projectId}`,
      orcaRunId: null,
      dispatcherAgent: "opencode2",
      dispatcherModel: "opencode-go/deepseek-v4.1-flash",
      activeGoal: "Perf",
      latestDigest: "",
      lastError: null,
      createdAt: now,
      updatedAt: now,
    },
    messages: Array.from({ length: 5 }, (_, i) => ({
      id: `msg-${projectId}-${i}`,
      projectId,
      role: i % 2 === 0 ? "user" : "dispatcher",
      kind: "text" as const,
      contentMd: `Message ${i}`,
      payload: {},
      status: "sent",
      decisionChoice: null,
      createdAt: now + i,
      resolvedAt: null,
    })),
    jobs,
    skills: [
      {
        id: `skill-${projectId}`,
        name: "Big Skill",
        description: bigText || "desc",
        scope: "project",
        projectId,
        enabled: true,
        updatedAt: now,
      } as unknown as ProjectDispatchState["skills"][number],
    ],
    userMessageOutline: Array.from({ length: 120 }, (_, i) => ({
      id: `msg-out-${i}`,
      turnIndex: i + 1,
      preview: `Outline ${i} ${bigText.slice(0, 80)}`,
      createdAt: now + i,
    })),
  };
}

describe("Electron performance regressions (B1, B3, B4)", () => {
  beforeEach(() => {
    window.localStorage.clear();
    clearWorkspaceSnapshots();
    clearAllViewCaches();
    vi.restoreAllMocks();
  });

  it("B1: refreshAll populates core state and clears loadingData without waiting on slow /api/runtime/usage", async () => {
    let resolveUsage!: (val: Response) => void;
    const usagePromise = new Promise<Response>((res) => {
      resolveUsage = res;
    });

    const user = {
      id: "u1",
      username: "admin",
      displayName: "Admin",
      role: "admin",
      permissions: ["project_manage", "governance_manage", "user_manage"],
      mustChangePassword: false,
    };
    const project = {
      id: "proj-fast",
      slug: "proj-fast",
      name: "FastProject",
      description: "",
      engineType: "web",
      priority: 50,
      status: "active",
      defaultWorkspaceMode: "shared_locked",
      baseBranch: "main",
      gitRemote: "origin",
      artifactRetentionDays: 30,
      settings: {},
      createdAt: 1,
      updatedAt: 1,
    };
    const jsonResp = (body: unknown) =>
      new Response(JSON.stringify(body), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });

    vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes("/api/runtime/usage")) return usagePromise;
      if (url.includes("/api/auth/me")) return Promise.resolve(jsonResp({ user, producerMemberId: "m1" }));
      if (url.includes("/api/projects")) return Promise.resolve(jsonResp({ projects: [project] }));
      if (url.includes("/api/dispatch/overview")) {
        return Promise.resolve(jsonResp({ projects: [], pendingDecisions: [] }));
      }
      if (url.includes("/api/plugins")) {
        return Promise.resolve(
          jsonResp({
            plugins: [
              {
                id: "gs.ego-browser",
                enabled: true,
                installed: true,
                source: "local",
                kind: "tool",
                config: {},
                manifest: { id: "gs.ego-browser", name: "Browser", version: "1.0.0", kind: "tool" },
              },
            ],
          }),
        );
      }
      if (url.includes("/api/inbox")) return Promise.resolve(jsonResp({ blockers: [], gates: [] }));
      if (url.includes("/api/chats")) return Promise.resolve(jsonResp({ chats: [] }));
      if (url.includes("/api/runners")) return Promise.resolve(jsonResp({ runners: [] }));
      if (url.includes("/api/locks")) return Promise.resolve(jsonResp({ locks: [] }));
      if (url.includes("/api/runner-tokens")) return Promise.resolve(jsonResp({ tokens: [] }));
      if (url.includes("/api/skills")) return Promise.resolve(jsonResp({ skills: [] }));
      if (url.includes("/api/roles")) return Promise.resolve(jsonResp({ roles: [] }));
      if (url.includes("/api/members")) return Promise.resolve(jsonResp({ members: [] }));
      if (url.includes("/api/workflows/templates")) return Promise.resolve(jsonResp({ templates: [] }));
      if (url.includes("/api/workflows/runs")) return Promise.resolve(jsonResp({ runs: [] }));
      if (url.includes("/api/discussions")) return Promise.resolve(jsonResp({ discussions: [] }));
      if (url.includes("/api/users")) return Promise.resolve(jsonResp({ users: [user] }));
      if (url.includes("/api/runtime/status")) {
        return Promise.resolve(jsonResp({ status: { providers: [], workersOnline: 0 } }));
      }
      if (url.includes("/api/studio/settings")) {
        return Promise.resolve(jsonResp({ settings: { orcaEnvironment: "local" } }));
      }
      if (url.includes("/healthz")) return Promise.resolve(jsonResp({ status: "ok", serverVersion: "0.4.20" }));
      return Promise.resolve(jsonResp({}));
    });

    function Probe() {
      const { projects, studioPlugins, loadingData, subscriptionUsage } = useStudio();
      return (
        <div
          data-testid="probe"
          data-projects={String(projects.length)}
          data-plugins={String(studioPlugins.length)}
          data-loading={String(loadingData)}
          data-usage={subscriptionUsage ? "ready" : "pending"}
        />
      );
    }

    const { getByTestId } = render(
      <StudioProvider>
        <Probe />
      </StudioProvider>,
    );

    await waitFor(
      () => {
        const el = getByTestId("probe");
        expect(el.getAttribute("data-projects")).toBe("1");
        expect(el.getAttribute("data-plugins")).toBe("1");
        expect(el.getAttribute("data-loading")).toBe("false");
        expect(el.getAttribute("data-usage")).toBe("pending");
      },
      { timeout: 1000 },
    );

    resolveUsage(
      jsonResp({
        usage: {
          generatedAt: Date.now(),
          dailyBudgetUsd: 0,
          overall: {
            level: "plenty",
            label: "充裕",
            ratio: 0.1,
            percent: 10,
            enabledCount: 1,
            measurableCount: 1,
            unavailableCount: 0,
            bottleneckId: null,
            bottleneckName: null,
            totalTodayRuns: 0,
            totalActiveRuns: 0,
            totalTodayTokens: 0,
            totalTodayCostUsd: 0,
          },
          items: [],
        },
      }),
    );

    await waitFor(() => {
      expect(getByTestId("probe").getAttribute("data-usage")).toBe("ready");
    });
  });

  it("B3: retains 6+ projects in memory cache, compacts localStorage below 250KB, and respects localStorage.clear()", () => {
    for (let i = 0; i < 6; i += 1) {
      writeCachedProjectDispatch(`p-${i}`, makeProjectDispatch(`p-${i}`, 3));
    }
    for (let i = 0; i < 6; i += 1) {
      expect(readCachedProjectDispatch(`p-${i}`)?.thread.projectId).toBe(`p-${i}`);
    }

    // Write huge project payload (>1MB raw with 200 big jobs)
    const huge = "x".repeat(6_000);
    writeCachedProjectDispatch("p-huge", makeProjectDispatch("p-huge", 200, huge));
    const storedRaw = window.localStorage.getItem("gamestudio_dispatch_cache_v1") ?? "";
    expect(storedRaw.length).toBeGreaterThan(0);
    expect(storedRaw.length).toBeLessThan(250_000);

    // Clearing localStorage still invalidates memory cache
    window.localStorage.clear();
    expect(readCachedProjectDispatch("p-huge")).toBeNull();
  });

  it("B4: view-cache stores and clears server-scoped SWR entries cleanly", () => {
    setCachedTaskReports("proj-1", { reports: [], rollup: null } as unknown as Parameters<typeof setCachedTaskReports>[1]);
    setCachedReportAnnotationCounts("proj-1", {
      "task_report:t1": {
        targetKind: "task_report",
        targetKey: "t1",
        openCount: 1,
        resolvedCount: 0,
        convertedCount: 0,
        totalCount: 1,
      },
    });
    setCachedKnowledgeListing("proj-1", { items: [], counts: { all: 0 } } as unknown as Parameters<typeof setCachedKnowledgeListing>[1]);
    setCachedKnowledgeFile("proj-1", "docs/a.md", "# Hello");
    setCachedGlobalBoard("all:all:", { projects: [], tasks: [], recentReports: [] } as unknown as Parameters<typeof setCachedGlobalBoard>[1]);
    setCachedGlobalDispatch({ thread: { id: "g1" }, messages: [] } as unknown as Parameters<typeof setCachedGlobalDispatch>[0]);

    expect(getCachedTaskReports("proj-1")).not.toBeNull();
    expect(getCachedReportAnnotationCounts("proj-1")?.["task_report:t1"]?.openCount).toBe(1);
    expect(getCachedKnowledgeListing("proj-1")).not.toBeNull();
    expect(getCachedKnowledgeFile("proj-1", "docs/a.md")).toBe("# Hello");
    expect(getCachedGlobalBoard("all:all:")).not.toBeNull();
    expect(getCachedGlobalDispatch()).not.toBeNull();

    clearAllViewCaches();
    expect(getCachedTaskReports("proj-1")).toBeNull();
    expect(getCachedKnowledgeFile("proj-1", "docs/a.md")).toBeNull();
    expect(getCachedGlobalBoard("all:all:")).toBeNull();
    expect(getCachedGlobalDispatch()).toBeNull();
  });
});

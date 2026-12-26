import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_MODEL_FALLBACK_POLICY,
  type ProjectExecutionTrace,
  type WorkerStreamEntry,
} from "@gamestudio/protocol";
import { App } from "../src/App";
import { WorkerLiveChatPanel } from "../src/components/WorkerLiveChatPanel";
import { ExecutionTraceNetworkView } from "../src/components/ExecutionTraceNetworkView";
import { selectStudioOption } from "./helpers/select-helper";

describe("Phase B Web UI: Cross-CLI Collaboration Cards, Trace Edges, Settings & Manual Handoff (TDD)", () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.localStorage.setItem("gamestudio_v3_startup", "last_location");
    window.localStorage.setItem("gamestudio_selected_project_id", "proj-phaseb");
    window.localStorage.setItem("gamestudio_active_tab", "chat");
    window.localStorage.setItem("gamestudio_project_view", "chat");
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("renders distinct Phase B system event cards (consult, review, delegate, handoff) in WorkerLiveChatPanel", () => {
    const now = Date.now();
    const entries: WorkerStreamEntry[] = [
      {
        id: "wse-1",
        ticketId: "tkt-1",
        assignmentId: "asg-1",
        seq: 1,
        role: "system",
        kind: "system_event",
        subject: "handoff",
        body: "跨 CLI 同源上下文接力：opencode2 -> antigravity",
        streaming: false,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: "wse-2",
        ticketId: "tkt-1",
        assignmentId: "asg-1",
        seq: 2,
        role: "system",
        kind: "system_event",
        subject: "consult",
        body: "跨 CLI 专家会诊 [antigravity / claude-sonnet-5-5]：建议加锁顺序保护",
        streaming: false,
        createdAt: now + 1000,
        updatedAt: now + 1000,
      },
      {
        id: "wse-3",
        ticketId: "tkt-1",
        assignmentId: "asg-1",
        seq: 3,
        role: "system",
        kind: "system_event",
        subject: "review",
        body: "异构盲审 [antigravity / claude-sonnet-5-5] verdict=approve",
        streaming: false,
        createdAt: now + 2000,
        updatedAt: now + 2000,
      },
      {
        id: "wse-4",
        ticketId: "tkt-1",
        assignmentId: "asg-1",
        seq: 4,
        role: "system",
        kind: "system_event",
        subject: "delegate",
        body: "专业分段接棒：opencode2 -> antigravity",
        streaming: false,
        createdAt: now + 3000,
        updatedAt: now + 3000,
      },
    ];

    render(
      <WorkerLiveChatPanel
        taskTitle="全栈任务"
        roleLabel="全栈"
        jobStatus="running"
        entries={entries}
        rawLogs={[]}
        loading={false}
        showRawLogs={false}
        onToggleRawLogs={vi.fn()}
        onRefresh={vi.fn()}
        liveActivity={null}
        canSendMessage={false}
        cannotSendReason={null}
        showComposer={false}
        draftText=""
        onDraftChange={vi.fn()}
        interruptMode={false}
        onInterruptModeChange={vi.fn()}
        sending={false}
        onSend={vi.fn()}
      />,
    );

    expect(screen.getByTestId("worker-handoff-event-wse-1")).toBeInTheDocument();
    expect(screen.getByTestId("worker-consult-event-wse-2")).toBeInTheDocument();
    expect(screen.getByTestId("worker-review-event-wse-3")).toBeInTheDocument();
    expect(screen.getByTestId("worker-delegate-event-wse-4")).toBeInTheDocument();
  });

  it("renders consult/review/delegate/handoff edges and peer nodes in ExecutionTraceNetworkView even when focused on one job", () => {
    const now = Date.now();
    const trace: ProjectExecutionTrace = {
      projectId: "proj-1",
      selectedBatchId: "cap-1",
      coordinator: {
        agentId: "opencode2",
        modelId: "qwen",
        effectiveModelLabel: "qwen",
        modelSource: "studio_setting",
        status: "working",
      },
      batches: [
        {
          id: "cap-1",
          title: "多 CLI 协作测试",
          createdAt: now - 5000,
          totalJobs: 1,
          doneJobs: 1,
          failedJobs: 0,
          activeJobs: 0,
          dispatcherAgent: "opencode2",
          dispatcherModelLabel: "qwen",
        },
      ],
      nodes: [
        {
          id: "user",
          kind: "user",
          label: "制作人",
          roleLabel: "制作人",
          jobId: null,
          taskTitle: null,
          agentId: "human",
          modelId: null,
          effectiveModelLabel: "人类指令",
          modelTier: null,
          modelSource: "executor_default",
          worktreeMode: null,
          status: "done",
          attemptNo: null,
          dependsOnJobIds: [],
          startedAt: null,
          finishedAt: null,
          durationMs: null,
          deliverablesCount: 0,
          costUsd: 0,
        },
        {
          id: "coordinator",
          kind: "coordinator",
          label: "总控",
          roleLabel: "总控",
          jobId: null,
          taskTitle: null,
          agentId: "opencode2",
          modelId: "qwen",
          effectiveModelLabel: "qwen",
          modelTier: null,
          modelSource: "studio_setting",
          worktreeMode: null,
          status: "done",
          attemptNo: null,
          dependsOnJobIds: [],
          startedAt: now - 4000,
          finishedAt: now,
          durationMs: 4000,
          deliverablesCount: 0,
          costUsd: 0,
        },
        {
          id: "worker:tkt-1",
          kind: "worker",
          label: "后端开发",
          roleLabel: "后端",
          jobId: "tkt-1",
          taskTitle: "实现 API",
          agentId: "opencode2",
          modelId: "qwen",
          effectiveModelLabel: "qwen",
          modelTier: "t2",
          modelSource: "task_type_rule",
          worktreeMode: "isolated_worktree",
          status: "done",
          attemptNo: 1,
          dependsOnJobIds: [],
          startedAt: now - 3000,
          finishedAt: now,
          durationMs: 3000,
          deliverablesCount: 1,
          costUsd: 0,
        },
        {
          id: "peer:tkt-1:antigravity",
          kind: "worker",
          label: "跨 CLI 协同 · antigravity",
          roleLabel: "跨 CLI 协同",
          jobId: "peer:tkt-1:antigravity",
          taskTitle: "只读会诊与异构盲审",
          agentId: "antigravity",
          modelId: "claude-sonnet-5-5",
          effectiveModelLabel: "claude-sonnet-5-5",
          modelTier: "t3",
          modelSource: "explicit",
          worktreeMode: "isolated_worktree",
          status: "done",
          attemptNo: 1,
          dependsOnJobIds: ["tkt-1"],
          startedAt: now - 2000,
          finishedAt: now - 1000,
          durationMs: 1000,
          deliverablesCount: 0,
          costUsd: 0,
        },
      ],
      edges: [
        {
          id: "edge-1",
          fromNodeId: "worker:tkt-1",
          toNodeId: "peer:tkt-1:antigravity",
          kind: "review",
          label: "异构盲审",
          count: 1,
          status: "done",
          latestSummary: "approve",
          latestTimestamp: now - 1000,
        },
      ],
      steps: [
        {
          id: "step-1",
          seq: 1,
          timestamp: now - 1000,
          kind: "worker_review",
          source: "persisted",
          capsuleMessageId: "cap-1",
          jobId: "tkt-1",
          fromNodeId: "worker:tkt-1",
          toNodeId: "peer:tkt-1:antigravity",
          actorRole: "异构盲审",
          agentId: "antigravity",
          modelId: "claude-sonnet-5-5",
          effectiveModelLabel: "claude-sonnet-5-5",
          modelTier: "t3",
          title: "异构盲审通过",
          detailMd: "verdict=approve",
          status: "done",
        },
      ],
    };

    render(
      <ExecutionTraceNetworkView
        trace={trace}
        loading={false}
        error={null}
        scope="latest"
        selectedBatchId="cap-1"
        focusedJobId="tkt-1"
        onSelectBatch={vi.fn()}
        onRefresh={vi.fn()}
        onOpenJobReport={vi.fn()}
        onOpenJobLogs={vi.fn()}
      />,
    );

    expect(screen.getAllByText(/跨 CLI 协同/).length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText(/异构盲审/).length).toBeGreaterThanOrEqual(1);
  });

  it("renders Phase B toggles in StudioSettingsView and submits manual handoff from ExecutionInspectorDrawer", async () => {
    let settings = {
      dispatcherAgent: "opencode2",
      dispatcherModel: "google-ai-plan/gemini-4-neon",
      workerAgent: "opencode2",
      workerModel: "google-ai-plan/gemini-4-neon",
      trustLevel: "key_decisions" as const,
      maxAutoHealRounds: 2,
      fastPathEnabled: true,
      tierT1Model: "",
      tierT2Model: "",
      tierT3Model: "",
      dailyBudgetUsd: 0,
      workerStallTimeoutSec: 900,
      evolutionMode: "approval_required" as const,
      maxConcurrentWorkers: 3,
      mergeAutoL0: true,
      mergeStrategy: "no_ff" as const,
      taskRouting: {
        design: { enabled: true, providerId: "", modelId: "" },
        coding: { enabled: true, providerId: "", modelId: "" },
        frontend_ui: { enabled: true, providerId: "", modelId: "" },
        art_audio: { enabled: true, providerId: "", modelId: "" },
        qa_verify: { enabled: true, providerId: "", modelId: "" },
        docs_ops: { enabled: true, providerId: "", modelId: "" },
        integration: { enabled: true, providerId: "", modelId: "" },
      },
      modelFallbackPolicy: { ...DEFAULT_MODEL_FALLBACK_POLICY },
      updatedAt: 1_765_000_000_000,
    };

    const handoffCalls: Array<{ ticketId: string; body: Record<string, unknown> }> = [];
    const patchCalls: Array<Record<string, unknown>> = [];
    const providers = [
      {
        id: "opencode2",
        displayName: "OpenCode ACP",
        available: true,
        resolvedPath: "/usr/local/bin/opencode",
        version: "2.1.0",
        supportsHttpMcp: true,
        supportsStdioMcp: true,
        models: [{ id: "google-ai-plan/gemini-4-neon", name: "Gemini 4 Neon" }],
      },
      {
        id: "antigravity",
        displayName: "Antigravity ACP",
        available: true,
        resolvedPath: "/usr/local/bin/agy",
        version: "1.5.25",
        supportsHttpMcp: false,
        supportsStdioMcp: true,
        models: [
          { id: "gemini-4-neon", name: "Gemini 4 Neon" },
          { id: "claude-sonnet-5-5", name: "Claude Sonnet 5.5" },
        ],
      },
    ];

    const project = {
      id: "proj-phaseb",
      slug: "phaseb",
      name: "PhaseBGame",
      description: "test",
      engineType: "web" as const,
      priority: 90,
      status: "active" as const,
      defaultWorkspaceMode: "isolated_worktree" as const,
      baseBranch: "main",
      gitRemote: "origin",
      artifactRetentionDays: 30,
      settings: {},
      createdAt: 1_765_000_000_000,
      updatedAt: 1_765_000_000_000,
    };

    const ticket = {
      id: "tkt-fail-1",
      projectId: project.id,
      title: "待交接工单",
      mandate: "测试手动交接",
      roleLabel: "后端",
      taskType: "coding",
      status: "failed",
      workspaceMode: "isolated_worktree",
      worktreePath: "/Volumes/FData/GameStudio/.gamestudio/worktrees/tkt-fail-1",
      branchName: "gs/ticket/tkt-fail-1",
      baseGitRef: "abc123",
      targetBranch: "main",
      mergeCommitSha: null,
      retainedReason: null,
      dependsOn: [],
      originMessageId: null,
      activeAssignmentId: "asg-1",
      providerId: "opencode2",
      modelId: "google-ai-plan/gemini-4-neon",
      modelTier: "t3",
      modelSource: "task_type_rule",
      latestReport: { state: "failed", summary: "达到额度上限" },
      humanAction: null,
      handedBackTriggers: [],
      capsuleMessageId: null,
      archivedAt: null,
      archivedReason: null,
      createdAt: 1_765_000_000_000,
      updatedAt: 1_765_000_000_000,
      endedAt: 1_765_000_010_000,
    };

    const jsonRes = (body: unknown, status = 200) =>
      new Response(JSON.stringify(body), {
        status,
        headers: { "Content-Type": "application/json" },
      });

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = new URL(
          typeof input === "string" ? input : input.toString(),
          "http://127.0.0.1:3900",
        );
        const method = (init?.method ?? "GET").toUpperCase();
        const p = url.pathname;
        if (p === "/api/auth/me") {
          return jsonRes({
            user: {
              id: "u-admin",
              username: "admin",
              displayName: "制作人",
              role: "admin",
              isActive: true,
              allProjects: true,
              permissions: [
                "view",
                "discuss",
                "task_manage",
                "project_manage",
                "governance_manage",
                "user_manage",
              ],
              createdAt: 1_765_000_000_000,
            },
            producerMemberId: "m-admin",
          });
        }
        if (p === "/api/projects") return jsonRes({ projects: [project] });
        if (p === `/api/projects/${project.id}/dispatch`) {
          return jsonRes({
            project,
            thread: {
              projectId: project.id,
              orcaRepoPath: "/Volumes/FData/GameStudio",
              dispatcherAgent: "opencode2",
              dispatcherModel: null,
              status: "idle",
              activeGoal: "",
              latestDigest: "",
              lastError: null,
              createdAt: 1_765_000_000_000,
              updatedAt: 1_765_000_000_000,
            },
            messages: [],
            jobs: [
              {
                id: ticket.id,
                projectId: project.id,
                dispatchMessageId: null,
                orcaRunId: null,
                orcaDispatchId: null,
                taskTitle: ticket.title,
                roleLabel: ticket.roleLabel,
                taskType: "coding",
                agentId: ticket.providerId,
                modelId: ticket.modelId,
                worktreeMode: "isolated_worktree",
                skillIds: [],
                specMd: ticket.mandate,
                dependsOnJobIds: [],
                attemptNo: 1,
                maxAutoHealRounds: 2,
                status: "failed",
                lastError: "达到额度上限",
                resultSummary: "达到额度上限",
                previewUrl: null,
                blockedReason: null,
                modelTier: "t3",
                modelSource: "task_type_rule",
                runtimeDetectedModel: null,
                gateStatus: null,
                gateReport: null,
                inputTokens: 0,
                cachedTokens: 0,
                outputTokens: 0,
                costUsd: 0,
                startedAt: 1_765_000_000_000,
                createdAt: 1_765_000_000_000,
                updatedAt: 1_765_000_010_000,
                finishedAt: 1_765_000_010_000,
              },
            ],
            mergeQueue: [],
            tickets: [ticket],
            unreadInboxCount: 0,
          });
        }
        if (p === `/api/projects/${project.id}/scheduling/tickets`) {
          return jsonRes({ tickets: [ticket], mergeQueue: [] });
        }
        if (p === `/api/projects/${project.id}/scheduling/tickets/${ticket.id}/handoff` && method === "POST") {
          const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
          handoffCalls.push({ ticketId: ticket.id, body });
          return jsonRes({ ticket: { ...ticket, status: "queued", providerId: String(body.providerId), modelId: String(body.modelId ?? "") } });
        }
        if (p === "/api/studio/settings" && method === "GET") {
          return jsonRes({ settings: structuredClone(settings) });
        }
        if (p === "/api/studio/settings" && method === "PATCH") {
          const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
          patchCalls.push(body);
          settings = { ...settings, ...body, updatedAt: settings.updatedAt + 1000 };
          return jsonRes({ settings: structuredClone(settings) });
        }
        if (p === "/api/runtime/providers") return jsonRes({ driverName: "acp", providers });
        if (p === "/api/runtime/status") {
          return jsonRes({
            status: {
              available: true,
              appRunning: true,
              reachable: true,
              driverName: "acp",
              runtimeId: "self-hosted-acp",
              appVersion: "2.1.0",
              hosts: [],
              agents: [],
              providers,
              error: null,
            },
          });
        }
        if (p === "/api/runtime/usage") {
          return jsonRes({
            usage: {
              generatedAt: 1_765_000_000_000,
              dailyBudgetUsd: 0,
              overall: {
                level: "unknown",
                label: "未知",
                ratio: null,
                percent: null,
                enabledCount: 2,
                measurableCount: 0,
                unavailableCount: 2,
                bottleneckId: null,
                bottleneckName: null,
                totalTodayRuns: 0,
                totalActiveRuns: 0,
                totalTodayTokens: 0,
                totalTodayCostUsd: 0,
              },
              items: [],
            },
          });
        }
        if (p === "/api/dispatch/overview") return jsonRes({ projects: [], pendingDecisions: [] });
        if (p === "/api/inbox") return jsonRes({ blockers: [], gates: [] });
        if (p === "/api/chats") return jsonRes({ chats: [] });
        if (p === "/api/skills") return jsonRes({ skills: [] });
        if (p === "/api/workflows/templates") return jsonRes({ templates: [] });
        if (p === "/api/workflows/runs") return jsonRes({ runs: [] });
        if (p === `/api/projects/${project.id}/dispatch/workers/${ticket.id}/logs`) {
          return jsonRes({ logs: [], entries: [], session: null, liveActivity: null });
        }
        if (p === `/api/projects/${project.id}/dispatch/trace`) {
          return jsonRes({
            projectId: project.id,
            selectedBatchId: null,
            coordinator: {
              agentId: "opencode2",
              modelId: null,
              effectiveModelLabel: "默认模型",
              modelSource: "studio_setting",
              status: "idle",
            },
            batches: [],
            nodes: [],
            edges: [],
            steps: [],
          });
        }
        if (p === `/api/projects/${project.id}/knowledge`) return jsonRes({ docs: [], summary: {} });
        if (p === `/api/projects/${project.id}/task-reports`) return jsonRes({ reports: [] });
        if (p === "/api/client/connect-info") {
          return jsonRes({ localUrl: "http://127.0.0.1:3900", lanUrls: [], recommendedMobileUrl: null, relay: null });
        }
        if (p === "/api/relay/config") {
          return jsonRes({
            config: {
              enabled: false,
              relayUrl: "",
              nodeId: "n1",
              nodeName: "GS",
              allowInsecureLan: false,
              hasRelaySecret: false,
              hasClientToken: false,
              endpointUrl: null,
              status: { state: "disabled", latencyMs: null, lastError: null, connectedAt: null },
            },
          });
        }
        if (p === "/api/lan/status") {
          return jsonRes({ enabled: false, udpPort: 41234, mdnsActive: false, serverName: "GS", pendingRequests: [], pairedDevices: [] });
        }
        return jsonRes({});
      }),
    );

    const user = userEvent.setup();
    render(<App />);

    // Open inspector drawer & focus ticket to trigger manual handoff
    await user.keyboard("{Control>}.{/Control}");
    await screen.findByTestId("execution-inspector-drawer");

    const moreBtn = await within(
      await screen.findByTestId("execution-inspector-drawer"),
    ).findByTestId(/^drawer-worker-more-/);
    await user.click(moreBtn);
    const handoffToggle = await screen.findByTestId("drawer-manual-handoff-toggle");
    await user.click(handoffToggle);
    const providerSelect = await screen.findByTestId("drawer-manual-handoff-provider");
    await selectStudioOption(user, providerSelect, "antigravity");
    const noteInput = screen.getByTestId("drawer-manual-handoff-note");
    await user.type(noteInput, "改用 Antigravity 继续");
    await user.click(screen.getByTestId("drawer-manual-handoff-submit"));

    await waitFor(() => {
      expect(handoffCalls).toHaveLength(1);
    });
    expect(handoffCalls[0]!.body.providerId).toBe("antigravity");
    expect(handoffCalls[0]!.body.note).toBe("改用 Antigravity 继续");

    // Navigate to Settings -> dispatch & verify Phase B toggles save properly
    await user.click(await screen.findByTestId("account-menu-trigger"));
    const menu = await screen.findByTestId("account-menu-popover");
    await user.click(within(menu).getByTestId("nav-settings"));
    const settingsView = await screen.findByTestId("studio-settings-view");
    await user.click(screen.getByTestId("settings-nav-dispatch"));

    const reviewModeSelect = await within(settingsView).findByTestId(
      "settings-failover-pre-merge-review-mode",
    );
    await selectStudioOption(user, reviewModeSelect, "all");

    await waitFor(() => {
      expect(patchCalls.length).toBeGreaterThanOrEqual(1);
    });
    const lastPolicy = patchCalls[patchCalls.length - 1]!.modelFallbackPolicy as Record<string, unknown>;
    expect(lastPolicy.preMergeReviewMode).toBe("all");
    expect(lastPolicy.autoPreMergeReviewEnabled).toBe(true);
    expect(lastPolicy.crossCliConsultEnabled).toBe(true);
    expect(lastPolicy.crossCliDelegateEnabled).toBe(true);
  });
});

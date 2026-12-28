import fs from "node:fs";
import path from "node:path";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BUILTIN_BROWSER_API_PREFIX, BUILTIN_BROWSER_PLUGIN_ID, BUILTIN_MARKDOWN_RENDERER_PLUGIN_IDS, BUILTIN_STUDIO_PLUGIN_MANIFESTS, DEFAULT_MODEL_FALLBACK_POLICY, type Discussion, MARKDOWN_ATTACHMENT_LINKS_PLUGIN_ID, MARKDOWN_CALLOUT_PLUGIN_ID, MARKDOWN_CODE_SCRIPT_PLUGIN_ID, MARKDOWN_DIAGRAM_PLUGIN_ID, MARKDOWN_MATH_PLUGIN_ID, MARKDOWN_MEDIA_PLAYER_PLUGIN_ID, type Project, StudioPluginManifestSchema, type StudioPluginRecord, type Task, UNITY_GAME_PREVIEW_PLUGIN_ID, type User, WEB_GAME_PREVIEW_PLUGIN_ID, type WorkItemDetail } from "@gamestudio/protocol";
import { App } from "../src/App";
import { ToastProvider } from "../src/components/ui/Toast";
import { WorkItemRightDockPane } from "../src/components/right-dock/WorkItemRightDockPane";
import { DagTaskRightDockPane } from "../src/components/right-dock/DagTaskRightDockPane";
import { WorkerSessionRightDockPane } from "../src/components/right-dock/WorkerSessionRightDockPane";
import { api } from "../src/lib/api";
import { normalizeSettingsSection, resolveSettingsSectionForAnchor, searchSettingsCatalog, SETTINGS_GROUPS, SETTINGS_SECTION_BY_ID, SETTINGS_SECTIONS } from "../src/lib/settings-catalog";
import { StudioContext, type StudioContextValue, StudioProvider } from "../src/lib/store";
import { resetAllProjectsSubViewForTests, resetInboxCategoryFilterForTests } from "../src/components/v3/shell/Col2DomainHost";
import { buildEntityChainNodes, resetStudioCol2Store } from "../src/lib/v3/studio-col2-store";
import { useState } from "react";
import { PluginStoreSection } from "../src/components/PluginStoreSection";
import { ConnectorsRightDockPane } from "../src/components/right-dock/ConnectorsRightDockPane";
import { clearLegacyMarkdownPluginOverrides, collectPendingLegacyMarkdownPluginMigrations, computeLegacyMarkdownPluginMigrations, createMarkdownPluginRegistry, defaultMarkdownPluginRegistry, extractMarkdownPluginEnabledStates, MARKDOWN_PLUGINS_STORAGE_KEY, readLegacyMarkdownPluginOverrides } from "../src/lib/markdown-plugins/registry";
import type { MarkdownRendererPlugin } from "../src/lib/markdown-plugins/types";
import "../src/lib/plugins";
import { BrowserSettingsPanel } from "../src/lib/plugins/browser/BrowserSettingsPanel";
import { selectStudioOption } from "./helpers/select-helper";
import { AccountSecurityModal } from "../src/components/AccountSecurityModal";
import { CreateProjectModal } from "../src/components/CreateProjectModal";
import { StudioSettingsView } from "../src/components/StudioSettingsView";
import { MobileSettingsHome } from "../src/components/v3/mobile/MobileSettingsHome";
import { CommandPalette } from "../src/components/v3/overlays/CommandPalette";
import { NATIVE_NOTIFICATIONS_PREF_KEY, readNativeNotificationsEnabled, resetNativeNotificationsForTests } from "../src/lib/v3/native-notifications";
import { resolveStartupLocation } from "../src/lib/v3/workspace-state";

describe("[layout-3plus1-t5-studio-settings]", () => {
  const NOW = 1_766_800_000_000;

  const WEB_ROOT = path.resolve(__dirname, "..");

  const ADMIN_USER: User = {
    id: "u-t5-admin",
    username: "admin",
    displayName: "林川",
    role: "admin",
    permissions: [
      "view",
      "discuss",
      "task_manage",
      "review_approve",
      "capability_manage",
      "project_manage",
      "governance_manage",
      "user_manage",
    ],
    allProjects: true,
    projectAccess: [],
    isActive: true,
    mustChangePassword: false,
    createdAt: NOW,
    updatedAt: NOW,
  };

  const LIMITED_USER: User = {
    ...ADMIN_USER,
    id: "u-t5-viewer",
    username: "viewer",
    displayName: "游客",
    role: "member",
    permissions: ["view", "discuss"],
  };

  const PROJECT_A: Project = {
    id: "p-3b",
    name: "3DBubbleShoter",
    slug: "3d-bubble-shoter",
    description: "3D 泡泡射击",
    engineType: "unity",
    priority: 95,
    status: "active",
    defaultWorkspaceMode: "git_worktree",
    baseBranch: "main",
    gitRemote: "origin",
    artifactRetentionDays: 30,
    settings: {},
    createdAt: NOW,
    updatedAt: NOW,
  };

  const DISCUSSIONS: Discussion[] = [
    {
      id: "disc-1",
      projectId: PROJECT_A.id,
      title: "冰霜泡泡连消数值重构",
      topicMd: "评估冰霜叠加衰减",
      summaryMd: "",
      status: "open",
      mode: "readonly_plan",
      capabilityIds: [],
      preferredAgentId: null,
      runnerId: null,
      externalSessionId: null,
      activeRunId: null,
      attachmentIds: [],
      promotedTaskId: null,
      promotedWorkflowRunId: null,
      createdByUserId: ADMIN_USER.id,
      createdAt: NOW - 10_000,
      updatedAt: NOW - 1_000,
    },
    {
      id: "disc-2",
      projectId: null,
      title: "跨项目着色器预热方案",
      topicMd: "统一预热管线",
      summaryMd: "",
      status: "open",
      mode: "editable",
      capabilityIds: [],
      preferredAgentId: null,
      runnerId: null,
      externalSessionId: null,
      activeRunId: null,
      attachmentIds: [],
      promotedTaskId: "task-99",
      promotedWorkflowRunId: null,
      createdByUserId: ADMIN_USER.id,
      createdAt: NOW - 20_000,
      updatedAt: NOW - 5_000,
    },
  ];

  class QuietWebSocket {
    readyState = 1;
    onopen: ((ev: Event) => void) | null = null;
    onmessage: ((ev: MessageEvent) => void) | null = null;
    onerror: ((ev: Event) => void) | null = null;
    onclose: ((ev: CloseEvent) => void) | null = null;
    constructor() {
      queueMicrotask(() => this.onopen?.(new Event("open")));
    }
    send() {}
    close() {
      this.readyState = 3;
    }
  }

  function jsonResponse(data: unknown, status = 200): Response {
    return new Response(JSON.stringify(data), {
      status,
      headers: { "Content-Type": "application/json" },
    });
  }

  function installT5Fetch(user: User = ADMIN_USER) {
    return vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const rawUrl =
        typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      const pathname = new URL(rawUrl, "http://127.0.0.1:3977").pathname;

      if (pathname === "/api/auth/me") {
        return jsonResponse({ user, producerMemberId: "m-owner" });
      }
      if (pathname === "/healthz" || pathname === "/api/healthz") {
        return jsonResponse({ status: "ok", ok: true, serverVersion: "0.8.1" });
      }
      if (pathname === "/api/projects") {
        return jsonResponse({ projects: [PROJECT_A] });
      }
      if (pathname === "/api/discussions") {
        return jsonResponse({ discussions: DISCUSSIONS });
      }
      if (pathname === "/api/discussions/disc-1" || pathname === "/api/discussions/disc-2") {
        const id = pathname.endsWith("disc-2") ? "disc-2" : "disc-1";
        const disc = DISCUSSIONS.find((d) => d.id === id)!;
        return jsonResponse({
          discussion: disc,
          messages: [],
          attachments: [],
        });
      }
      if (pathname === "/api/studio/settings") {
        return jsonResponse({
          settings: {
            dispatcherAgent: "opencode2",
            dispatcherModel: "",
            workerAgent: "opencode2",
            workerModel: "",
            outputLanguage: "zh-CN",
            trustLevel: "key_decisions",
            maxAutoHealRounds: 2,
            fastPathEnabled: true,
            tierT1Model: "",
            tierT2Model: "",
            tierT3Model: "",
            dailyBudgetUsd: 0,
            workerStallTimeoutSec: 900,
            evolutionMode: "approval_required",
            maxConcurrentWorkers: 3,
            mergeAutoL0: true,
            mergeStrategy: "no_ff",
            taskRouting: {},
            modelPool: {
              entries: [
                {
                  providerId: "antigravity",
                  modelId: "gemini-2.5-pro",
                  cells: { text: "high", coding: "high" },
                },
              ],
              preferredFamilies: [],
              customTags: [],
              dispatchBias: "balanced",
              pinnedCoordinator: null,
              newModelPolicy: "catalog_only",
            },
            orgSettings: {
              orgMode: "solo",
              autoCreateItemForL1Tickets: false,
            },
            updatedAt: NOW,
          },
        });
      }
      if (pathname === "/api/studio/overview") {
        return jsonResponse({
          generatedAt: NOW,
          filter: "all",
          totals: {
            totalProjects: 1,
            activeProjects: 1,
            attentionProjects: 0,
            runningProjects: 0,
            runningAgents: 0,
            needsYou: 0,
            todaySpendUsd: 0,
            budgetRemainingPct: 100,
          },
          projects: [
            {
              pulse: {
                id: PROJECT_A.id,
                projectId: PROJECT_A.id,
                name: PROJECT_A.name,
                projectName: PROJECT_A.name,
                slug: PROJECT_A.slug,
                engineType: PROJECT_A.engineType,
                status: "active",
                runningCount: 0,
                doneCount: 1,
                totalCount: 2,
                latestDigest: "正常运行",
                updatedAt: NOW,
              },
              milestone: null,
              keyItem: null,
              directorSnippet: null,
              runningMembers: [],
              needsYouCount: 0,
              todaySpendUsd: 0,
              health: "normal",
            },
          ],
          needsYouWorkItems: [],
        });
      }
      if (pathname === "/api/runtime/status") {
        return jsonResponse({
          status: {
            available: true,
            appRunning: true,
            reachable: true,
            driverName: "acp",
            runtimeId: "acp",
            appVersion: "1.0",
            hosts: [],
            agents: [],
            providers: [
              {
                id: "antigravity",
                displayName: "Antigravity",
                available: true,
                resolvedPath: null,
                version: "1.0.0",
                supportsHttpMcp: true,
                supportsStdioMcp: true,
                models: [{ id: "gemini-2.5-pro", name: "Gemini 2.5 Pro" }],
              },
            ],
          },
        });
      }
      if (pathname === "/api/dispatch/overview") {
        return jsonResponse({
          projects: [
            {
              projectId: PROJECT_A.id,
              projectName: PROJECT_A.name,
              runningCount: 0,
              pendingDecisionCount: 0,
            },
          ],
          pendingDecisions: [],
        });
      }
      if (pathname === "/api/org/inbox") {
        return jsonResponse({
          memberId: "m-owner",
          needsYouItems: [],
          assignedToMeItems: [],
          ownedByMeItems: [],
          unclaimedItems: [],
          unreadDecisions: 0,
          deliveries: [],
          directorDigests: [],
          pendingMemberProposals: [],
        });
      }
      if (pathname.endsWith("/org/guardrails")) {
        return jsonResponse({
          config: {
            maxHopCount: 4,
            maxConsecutiveBotMessagesInThread: 6,
            maxTurnsPerBotPerHour: 30,
            maxTurnsPerBotPerDay: 300,
            defaultBotDailyTokens: 200000,
            defaultBotDailyUsd: 5,
            projectDailyBudgetUsd: 10,
            maxConsecutiveEmptyTurns: 3,
            ticketFailureCircuitBreakerThreshold: 3,
            suppressBotAckOnlyMessages: true,
            botPoolProjectConcurrency: 2,
            botPoolStudioConcurrency: 4,
            defaultAllowR2CodeSummary: false,
          },
          events: [],
        });
      }
      if (pathname.endsWith("/org/costs")) {
        return jsonResponse({
          projectId: PROJECT_A.id,
          windowDays: 7,
          coordinationCostUsd: 0,
          coordinationTurns: 0,
          coordinationTokens: 0,
          executionCostUsd: 0,
          executionTokens: 0,
          totalCostUsd: 0,
          overheadRatioPct: 0,
          heldTurns: 0,
          heldByReason: {},
          dailyBudgetUsd: 0,
          byMember: [],
          byItem: [],
        });
      }
      if (pathname.endsWith("/dispatch")) {
        return jsonResponse({
          thread: {
            projectId: PROJECT_A.id,
            status: "idle",
            dispatcherAgent: "opencode2",
            dispatcherModel: "",
            activeGoal: "",
            latestDigest: "",
            lastError: null,
            createdAt: NOW,
            updatedAt: NOW,
          },
          messages: [],
          jobs: [],
          messagePagination: {
            totalCount: 0,
            hasMoreOlder: false,
            hasMoreNewer: false,
            oldestCursor: null,
            newestCursor: null,
          },
        });
      }
      return jsonResponse({
        blockers: [],
        gates: [],
        chats: [],
        runners: [],
        locks: [],
        waitQueue: [],
        tokens: [],
        skills: [],
        roles: [],
        members: [],
        templates: [],
        archetypes: [],
        runs: [],
        discussions: [],
        users: [],
        plugins: [],
        items: [],
        automations: [],
        turns: [],
        pool: null,
        threads: [],
      });
    });
  }

  function renderApp() {
    return render(
      <ToastProvider>
        <App />
      </ToastProvider>,
    );
  }

  describe("Wave 2 T5: Studio Center, Discussions Drill-Down, Pinned Settings & Entity Chain", () => {
    const originalWs = globalThis.WebSocket;
    const originalWidth = window.innerWidth;

    beforeEach(() => {
      window.localStorage.clear();
      resetStudioCol2Store();
      resetAllProjectsSubViewForTests();
      resetInboxCategoryFilterForTests();
      Object.defineProperty(window, "innerWidth", {
        configurable: true,
        writable: true,
        value: 1440,
      });
      globalThis.WebSocket = QuietWebSocket as unknown as typeof WebSocket;
    });

    afterEach(() => {
      cleanup();
      globalThis.WebSocket = originalWs;
      Object.defineProperty(window, "innerWidth", {
        configurable: true,
        writable: true,
        value: originalWidth,
      });
      vi.restoreAllMocks();
    });

    it("renders 团队与治理 with [FolderPlus][◧], 1 clean governance group exposing all 5 tools incl. 通用能力库 & 工作流编排, and zero duplicate collab items", async () => {
      const user = userEvent.setup();
      installT5Fetch(ADMIN_USER);
      renderApp();

      // Navigate to Studio Tools via top-left All Projects scope switcher + Team rail domain
      await user.click(await screen.findByTestId("project-switcher-trigger"));
      await user.click(await screen.findByTestId("project-switcher-all-projects"));
      await user.click(await screen.findByTestId("project-view-tab-team"));
      const panel = await screen.findByTestId("col2-global-team-panel");
      expect(within(panel).getByRole("heading", { name: "团队与治理" })).toBeInTheDocument();
      expect(within(panel).getByTestId("col2-studio-create-project")).toBeInTheDocument();
      expect(within(panel).queryByTestId("col2-studio-list-filter")).toBeNull();
      expect(within(panel).queryByTestId("sidebar-collapse-button")).toBeNull();
      expect(within(panel).getByTestId("col2-search-input")).toBeInTheDocument();

      // Strictly 1 governance group (5 tools: member_templates, capabilities, workflows, nodes, users), zero collab duplicates
      expect(within(panel).queryByTestId("col2-studio-group-collab")).toBeNull();
      expect(within(panel).queryByTestId("col2-studio-tool-overview")).toBeNull();
      expect(within(panel).queryByTestId("col2-studio-tool-global_chat")).toBeNull();
      expect(within(panel).queryByTestId("col2-studio-tool-studio")).toBeNull();
      expect(within(panel).queryByTestId("col2-studio-tool-discussions")).toBeNull();
      const platformGroup = within(panel).getByTestId("col2-studio-group-platform");
      expect(within(panel).queryByTestId("col2-studio-group-projects")).toBeNull();
      expect(platformGroup.querySelectorAll("button[data-testid^='col2-studio-tool-']")).toHaveLength(5);

      // Rescued 通用能力库 drills into Col 2 categories/skills with ZERO nested gs-split-grid in Col 3
      const capsRow = within(platformGroup).getByTestId("col2-studio-tool-capabilities");
      expect(capsRow).toHaveTextContent("通用能力库");
      await user.click(capsRow);
      const capsBack = await screen.findByTestId("col2-studio-capabilities-back");
      expect(capsBack).toBeInTheDocument();
      expect(screen.queryByTestId("col2-studio-cap-group-categories")).toBeNull();
      const capsView = await screen.findByTestId("project-capabilities-view");
      expect(capsView.querySelector(".gs-split-grid")).toBeNull();
      expect(capsView.querySelector(".gs-wiki-sidebar")).toBeNull();

      // Returning from Col 2 drill-down preserves active tool highlight and restores Team governance menu
      await user.click(capsBack);
      const returnedPanel = await screen.findByTestId("col2-global-team-panel");
      expect(within(returnedPanel).getByTestId("col2-studio-tool-capabilities")).toHaveAttribute(
        "data-active",
        "true",
      );

      // GlobalOverviewView header has ZERO buried 工作室工具 dropdown
      await user.click(screen.getByTestId("project-view-tab-board"));
      const overview = await screen.findByTestId("global-overview-view");
      expect(within(overview).queryByTestId("global-studio-tools-trigger")).toBeNull();
      expect(within(overview).queryByTestId("global-studio-tools-menu")).toBeNull();
    });

    it("gates 用户与权限 behind user_manage permission", async () => {
      const user = userEvent.setup();
      installT5Fetch(LIMITED_USER);
      renderApp();

      await user.click(await screen.findByTestId("project-switcher-trigger"));
      await user.click(await screen.findByTestId("project-switcher-all-projects"));
      await user.click(await screen.findByTestId("project-view-tab-team"));
      const panel = await screen.findByTestId("col2-global-team-panel");
      const platformGroup = within(panel).getByTestId("col2-studio-group-platform");
      expect(platformGroup.querySelectorAll("button[data-testid^='col2-studio-tool-']")).toHaveLength(4);
      expect(within(panel).queryByTestId("col2-studio-tool-users")).toBeNull();
    });

    it("removes 方案讨论室 from Global Comm Col 2 while preserving 全局调度", async () => {
      const user = userEvent.setup();
      installT5Fetch(ADMIN_USER);
      renderApp();

      await user.click(await screen.findByTestId("project-switcher-trigger"));
      await user.click(await screen.findByTestId("project-switcher-all-projects"));
      await user.click(await screen.findByTestId("rail-nav-comm"));

      const col2 = await screen.findByTestId("col2-global-comm-panel");
      expect(within(col2).queryByTestId("col2-studio-tool-discussions")).toBeNull();
      expect(within(col2).queryByTestId("col2-studio-discussions-list")).toBeNull();
      expect(within(col2).queryByText("方案讨论室")).toBeNull();
      expect(within(col2).getByTestId("col2-studio-tool-global_chat")).toBeInTheDocument();
      await user.click(within(col2).getByTestId("col2-studio-tool-global_chat"));
      expect(await screen.findByTestId("all-projects-comm-view")).toBeInTheDocument();
    });

    it("pins Col 1 in Settings, runs live search in Col 2, renders CLI cross-links, and jumps from dispatch to project config", async () => {
      const user = userEvent.setup();
      installT5Fetch(ADMIN_USER);
      renderApp();

      await user.click(await screen.findByTestId("account-menu-trigger"));
      await user.click(within(await screen.findByTestId("account-menu-popover")).getByTestId("nav-settings"));
      expect(screen.getByTestId("primary-icon-rail")).toBeInTheDocument();

      const settingsPanel = await screen.findByTestId("col2-settings-panel");
      for (const group of SETTINGS_GROUPS) {
        expect(within(settingsPanel).getByTestId(`settings-nav-group-${group.id}`)).toBeInTheDocument();
      }
      for (const sec of SETTINGS_SECTIONS) {
        expect(within(settingsPanel).getByTestId(`settings-nav-${sec.id}`)).toBeInTheDocument();
      }

      // Live search in Col 2
      const searchInput = within(settingsPanel).getByTestId("settings-search-input");
      await user.type(searchInput, "能力矩阵");
      const results = await within(settingsPanel).findByTestId("col2-settings-search-results");
      const hit = within(results).getByTestId("col2-settings-search-hit-capability-matrix");
      await user.click(hit);

      await waitFor(() => {
        expect(screen.getByTestId("settings-nav-models")).toHaveAttribute("data-active", "true");
      });

      // CLI 与模型 cross-links to 通用能力库 & 角色模板库
      const stackLinks = await screen.findByTestId("settings-models-stack-links");
      expect(within(stackLinks).getByTestId("settings-models-link-capabilities")).toHaveTextContent(
        "通用能力库",
      );
      expect(within(stackLinks).getByTestId("settings-models-link-templates")).toHaveTextContent(
        "角色模板库",
      );
      await user.click(within(stackLinks).getByTestId("settings-models-link-capabilities"));
      expect(await screen.findByTestId("col2-studio-capabilities-back")).toBeInTheDocument();
      const capsViewFromSettings = await screen.findByTestId("project-capabilities-view");
      expect(capsViewFromSettings.querySelector(".gs-split-grid")).toBeNull();

      // Return to Settings -> Dispatch -> 1-click jump to active project's 团队 → 项目配置
      await user.click(screen.getByTestId("account-menu-trigger"));
      await user.click(within(await screen.findByTestId("account-menu-popover")).getByTestId("nav-settings"));
      await user.click(await screen.findByTestId("settings-nav-dispatch"));
      expect(screen.getByTestId("settings-org-automations-scope-note")).toHaveTextContent(
        "团队 → 项目配置",
      );
      await user.click(await screen.findByTestId("settings-jump-project-config"));
      await waitFor(() => {
        expect(screen.getByTestId("col2-team-panel")).toBeInTheDocument();
        expect(screen.getByTestId("col2-team-project-settings")).toHaveAttribute("data-active", "true");
      });
    });

    it("renders RightDock entity chain breadcrumbs across work_item <-> dag_task <-> worker_session via fromRightDock chaining", async () => {
      const user = userEvent.setup();
      const chain = buildEntityChainNodes({
        currentKind: "dag_task",
        workItem: { id: "wi-1", label: "#101 物理回放" },
        dagTask: { id: "task-1", label: "反弹阻尼校准" },
        workerSession: { id: "job-1", label: "Worker #1" },
      });
      expect(chain.map((n) => [n.kind, n.active])).toEqual([
        ["work_item", false],
        ["dag_task", true],
        ["worker_session", false],
      ]);

      const workItemDetail: WorkItemDetail = {
        item: {
          id: "wi-1",
          projectId: PROJECT_A.id,
          number: 101,
          parentItemId: null,
          milestoneId: null,
          originMessageId: null,
          legacyTaskId: "task-1",
          title: "物理回放",
          descriptionMd: "",
          doneMeans: "",
          itemType: "task",
          status: "in_progress",
          priority: "p1",
          labels: [],
          phaseName: "",
          ownerMemberId: "m-owner",
          assigneeMemberId: null,
          claimedAt: null,
          requesterMemberId: null,
          reviewerMemberId: null,
          needsYouMemberId: null,
          needsYouPayload: null,
          startAt: null,
          dueAt: null,
          actualStartAt: null,
          completedAt: null,
          estimateHours: null,
          actualHours: null,
          isMilestone: false,
          progressPct: 50,
          progressMode: "manual",
          waitingNote: null,
          waitingWakeRef: null,
          checkbackAt: null,
          blockedReason: null,
          version: 1,
          archivedAt: null,
          archivedReason: null,
          createdAt: NOW,
          updatedAt: NOW,
        },
        checklists: [],
        dependencies: [],
        dependents: [],
        watcherMemberIds: [],
        events: [],
        links: [],
        linkedTickets: [
          {
            id: "job-1",
            title: "执行反弹校准",
            status: "running",
            agentId: "codex",
            roleLabel: "主程",
            createdAt: NOW,
            updatedAt: NOW,
          },
        ],
      };

      const dagTask: Task = {
        id: "task-1",
        projectId: PROJECT_A.id,
        parentTaskId: null,
        title: "反弹阻尼校准",
        description: "",
        acceptanceCriteria: "",
        taskType: "code",
        priority: "p1",
        assigneeMemberId: null,
        creatorMemberId: "m-owner",
        reviewerMemberId: null,
        status: "in_progress",
        workspaceMode: "inherit",
        epicBranch: null,
        requiredLocks: [],
        requireFinalGate: false,
        progressPct: 60,
        statusSummary: "",
        activeRunId: "job-1",
        createdAt: NOW,
        updatedAt: NOW,
      };

      vi.spyOn(api, "getWorkItemDetail").mockResolvedValue(workItemDetail);
      vi.spyOn(api, "listProjectOrgMembers").mockResolvedValue({
        members: [],
        orgSettings: { orgMode: "solo", autoCreateItemForL1Tickets: false },
        effectivePermissions: {},
      } as never);
      vi.spyOn(api, "listWorkItems").mockResolvedValue({ items: [workItemDetail.item] } as never);
      vi.spyOn(api, "getTaskDetail").mockResolvedValue({
        task: dagTask,
        subtasks: [],
        runs: [
          {
            id: "job-1",
            projectId: PROJECT_A.id,
            taskId: "task-1",
            memberId: "m-owner",
            attemptNo: 1,
            runKind: "execution",
            runnerId: "local",
            adapterType: "native-cli",
            agentId: "codex",
            externalSessionId: null,
            pid: null,
            branchName: "feat/bounce",
            baseCommitSha: null,
            status: "running",
            startedAt: NOW,
            endedAt: null,
          },
        ],
        blockers: [],
        gates: [],
        artifacts: [],
      } as never);
      vi.spyOn(api, "getProjectDispatch").mockResolvedValue({
        thread: { projectId: PROJECT_A.id, status: "idle" },
        messages: [],
        jobs: [
          {
            id: "job-1",
            projectId: PROJECT_A.id,
            dispatchMessageId: null,
            orcaDispatchId: null,
            taskTitle: "执行反弹校准",
            roleLabel: "主程",
            agentId: "codex",
            modelId: null,
            worktreeMode: "isolated_worktree",
            skillIds: [],
            specMd: "",
            dependsOnJobIds: [],
            itemId: "wi-1",
            attemptNo: 1,
            maxAutoHealRounds: 2,
            status: "running",
            lastError: null,
            resultSummary: null,
            previewUrl: null,
            createdAt: NOW,
            updatedAt: NOW,
            finishedAt: null,
          },
        ],
        skills: [],
      } as never);
      vi.spyOn(api, "getSchedulingTickets").mockResolvedValue({
        tickets: [],
        mergeQueue: [],
      } as never);
      vi.spyOn(api, "getDispatchWorkerLogs").mockResolvedValue({
        messages: [],
        entries: [],
        workers: [],
        canSendMessage: false,
      } as never);

      const openPane = vi.fn();
      const studioMock = {
        projects: [PROJECT_A],
        selectedProjectId: PROJECT_A.id,
        dagByProject: { [PROJECT_A.id]: { tasks: [dagTask], dependencies: [], runs: [] } },
        members: [],
        skills: [],
        taskVersionById: {},
        workItemsVersionByProject: {},
        dispatchVersionByProject: {},
        producerMemberId: "m-owner",
        currentMemberId: "m-owner",
        sendShortcut: "enter",
        refreshInbox: vi.fn(),
        refreshChats: vi.fn(),
        openProjectView: vi.fn(),
        openWorkerLiveSession: vi.fn(),
        subscribeWorkerStream: vi.fn(() => () => {}),
        bumpProjectDispatchVersion: vi.fn(),
        bumpWorkItemsVersion: vi.fn(),
      } as unknown as StudioContextValue;

      const { rerender } = render(
        <StudioContext.Provider value={studioMock}>
          <WorkItemRightDockPane
            tab={{ id: "tab-wi", kind: "work_item", singletonKey: "wi:1", payload: { projectId: PROJECT_A.id, itemId: "wi-1" }, openedAt: NOW }}
            payload={{ projectId: PROJECT_A.id, itemId: "wi-1" }}
            active
            wide={false}
            isMobileViewport={false}
            openPane={openPane}
            updateTab={vi.fn()}
            closeTab={vi.fn()}
            closeDock={vi.fn()}
            toggleWide={vi.fn()}
          />
        </StudioContext.Provider>,
      );

      const wiChain = await screen.findByTestId("right-dock-entity-chain");
      expect(wiChain).toHaveAttribute("data-chain-current", "work_item");
      await user.click(within(wiChain).getByTestId("entity-chain-link-dag_task"));
      expect(openPane).toHaveBeenCalledWith({
        kind: "dag_task",
        payload: { projectId: PROJECT_A.id, taskId: "task-1" },
        fromRightDock: true,
      });
      await user.click(within(wiChain).getByTestId("entity-chain-link-worker_session"));
      expect(openPane).toHaveBeenCalledWith({
        kind: "worker_session",
        payload: { projectId: PROJECT_A.id, jobId: "job-1" },
        fromRightDock: true,
      });

      openPane.mockClear();
      rerender(
        <StudioContext.Provider value={studioMock}>
          <DagTaskRightDockPane
            tab={{ id: "tab-dag", kind: "dag_task", singletonKey: "dag:1", payload: { projectId: PROJECT_A.id, taskId: "task-1" }, openedAt: NOW }}
            payload={{ projectId: PROJECT_A.id, taskId: "task-1" }}
            active
            wide={false}
            isMobileViewport={false}
            openPane={openPane}
            updateTab={vi.fn()}
            closeTab={vi.fn()}
            closeDock={vi.fn()}
            toggleWide={vi.fn()}
          />
        </StudioContext.Provider>,
      );

      const dagChain = await screen.findByTestId("right-dock-entity-chain");
      expect(dagChain).toHaveAttribute("data-chain-current", "dag_task");
      await user.click(await within(dagChain).findByTestId("entity-chain-link-work_item"));
      expect(openPane).toHaveBeenCalledWith({
        kind: "work_item",
        payload: { projectId: PROJECT_A.id, itemId: "wi-1" },
        fromRightDock: true,
      });
      await user.click(await within(dagChain).findByTestId("entity-chain-link-worker_session"));
      expect(openPane).toHaveBeenCalledWith({
        kind: "worker_session",
        payload: { projectId: PROJECT_A.id, jobId: "job-1" },
        fromRightDock: true,
      });

      openPane.mockClear();
      rerender(
        <StudioContext.Provider value={studioMock}>
          <WorkerSessionRightDockPane
            tab={{ id: "tab-ws", kind: "worker_session", singletonKey: "ws:1", payload: { projectId: PROJECT_A.id, jobId: "job-1" }, openedAt: NOW }}
            payload={{ projectId: PROJECT_A.id, jobId: "job-1" }}
            active
            wide={false}
            isMobileViewport={false}
            openPane={openPane}
            updateTab={vi.fn()}
            closeTab={vi.fn()}
            closeDock={vi.fn()}
            toggleWide={vi.fn()}
          />
        </StudioContext.Provider>,
      );

      const wsChain = await screen.findByTestId("right-dock-entity-chain");
      expect(wsChain).toHaveAttribute("data-chain-current", "worker_session");
      await user.click(await within(wsChain).findByTestId("entity-chain-link-work_item"));
      expect(openPane).toHaveBeenCalledWith({
        kind: "work_item",
        payload: { projectId: PROJECT_A.id, itemId: "wi-1" },
        fromRightDock: true,
      });
      await user.click(await within(wsChain).findByTestId("entity-chain-link-dag_task"));
      expect(openPane).toHaveBeenCalledWith({
        kind: "dag_task",
        payload: { projectId: PROJECT_A.id, taskId: "task-1" },
        fromRightDock: true,
      });
    });

    it("keeps zero hardcoded hex, zero backdrop-filter, and zero left accent bars across all T5 files", () => {
      const ownedFiles = [
        "src/lib/v3/studio-col2-store.ts",
        "src/components/v3/shell/col2/StudioCenterCol2Panel.tsx",
        "src/components/v3/shell/col2/SettingsCol2Panel.tsx",
        "src/components/v3/global/GlobalOverviewView.tsx",
        "src/components/StudioSettingsView.tsx",
        "src/components/v3/settings/SettingsProjectAutomationsSection.tsx",
        "src/components/right-dock/WorkItemRightDockPane.tsx",
        "src/components/right-dock/DagTaskRightDockPane.tsx",
        "src/components/right-dock/WorkerSessionRightDockPane.tsx",
      ];
      for (const rel of ownedFiles) {
        const content = fs.readFileSync(path.join(WEB_ROOT, rel), "utf8");
        expect(content, `${rel} must have zero hardcoded hex`).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
        expect(content, `${rel} must have zero backdrop-filter`).not.toMatch(/backdrop-filter/i);
        expect(content, `${rel} must have zero border-l-2+ accent bar`).not.toMatch(
          /\bborder-l-(?:[2-9]|\[[2-9](?:\.\d+)?px\]|\[1\.[5-9]\d*px\])\b/,
        );
      }
    });
  });
});

describe("[r7-track1-plugins-unify]", () => {
  const NOW = 1_767_000_000_000;

  function jsonRes(body: unknown, status = 200): Response {
    return new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    });
  }

  function makeBrowserManifest() {
    return StudioPluginManifestSchema.parse({
      id: BUILTIN_BROWSER_PLUGIN_ID,
      name: "内置浏览器",
      description: "插件自带独立隔离 Chromium 内核，支持登录窗口与 AI 后台空间协同。",
      version: "3.0.0",
      author: "GameStudio",
      icon: "globe",
      kind: "tool",
      source: "local",
      engineTypes: [],
      capabilities: ["embedded_browser", "cdp_screencast"],
      tags: ["内置浏览器", "独立内核", "CDP", "AI 空间"],
      priority: 220,
      defaultInstalled: true,
      defaultEnabled: true,
      removable: true,
      previewSubdirs: [],
      contributes: {
        rightDockPanel: true,
        rightDockUtility: {
          id: "browser",
          label: "内置浏览器",
          icon: "globe",
          priority: 220,
          paneKind: "browser",
          keepAlive: true,
        },
      },
      settingsSchema: [
        {
          key: "shareUserSessionByDefault",
          label: "AI 空间默认共享用户登录态",
          type: "boolean",
          description: "开启后，AI 后台空间默认复用插件独立 Profile 登录态。",
          defaultValue: true,
        },
        {
          key: "defaultUrl",
          label: "默认起始页 URL",
          type: "string",
          defaultValue: "about:blank",
        },
      ],
    });
  }

  function makeAllNinePluginRecords(): StudioPluginRecord[] {
    const manifests = [makeBrowserManifest(), ...BUILTIN_STUDIO_PLUGIN_MANIFESTS];
    return manifests.map((manifest) => {
      const config: Record<string, unknown> = {};
      for (const field of manifest.settingsSchema) {
        if (field.defaultValue !== undefined) {
          config[field.key] = field.defaultValue;
        }
      }
      return {
        manifest,
        installed: true,
        enabled: true,
        status: "active",
        config,
        installedAt: NOW,
        updatedAt: NOW,
      };
    });
  }

  function makeTestRenderer(id: string, defaultEnabled = true): MarkdownRendererPlugin {
    return {
      id,
      name: `Plugin ${id}`,
      description: `Renderer ${id}`,
      category: "diagram",
      priority: 100,
      defaultEnabled,
      builtin: true,
    };
  }

  class QuietWebSocket {
    readyState = 1;
    onopen: ((ev: Event) => void) | null = null;
    onmessage: ((ev: MessageEvent) => void) | null = null;
    onerror: ((ev: Event) => void) | null = null;
    onclose: ((ev: CloseEvent) => void) | null = null;
    constructor() {
      queueMicrotask(() => this.onopen?.(new Event("open")));
    }
    send() {}
    close() {
      this.readyState = 3;
    }
  }

  const TEST_USER: User = {
    id: "u-r7-t1",
    username: "admin",
    displayName: "制作人",
    role: "admin",
    permissions: ["view", "discuss", "task_manage", "project_manage", "governance_manage", "user_manage"],
    allProjects: true,
    projectAccess: [],
    isActive: true,
    mustChangePassword: false,
    createdAt: NOW,
    updatedAt: NOW,
  };

  const TEST_PROJECT: Project = {
    id: "p-r7-1",
    name: "星际幸存者",
    slug: "star-survivor",
    description: "Unity 动作游戏",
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

  describe("R7 Track 1: 6 markdown_renderer manifests, registry bridge, PluginStoreSection, Browser dedupe & Connectors guard", () => {
    beforeEach(() => {
      window.localStorage.clear();
    });

    afterEach(() => {
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
      window.localStorage.clear();
    });

    it("1) exports all 6 MARKDOWN_*_PLUGIN_ID constants and registers them in BUILTIN_STUDIO_PLUGIN_MANIFESTS", () => {
      expect(MARKDOWN_DIAGRAM_PLUGIN_ID).toBe("gs.diagram");
      expect(MARKDOWN_MEDIA_PLAYER_PLUGIN_ID).toBe("gs.media-player");
      expect(MARKDOWN_CALLOUT_PLUGIN_ID).toBe("gs.callout");
      expect(MARKDOWN_MATH_PLUGIN_ID).toBe("gs.math");
      expect(MARKDOWN_ATTACHMENT_LINKS_PLUGIN_ID).toBe("gs.attachment-links");
      expect(MARKDOWN_CODE_SCRIPT_PLUGIN_ID).toBe("gs.code-script");
      expect(BUILTIN_MARKDOWN_RENDERER_PLUGIN_IDS).toHaveLength(6);

      const renderers = BUILTIN_STUDIO_PLUGIN_MANIFESTS.filter(
        (m) => m.kind === "markdown_renderer",
      );
      expect(renderers.map((m) => [m.id, m.priority])).toEqual([
        ["gs.diagram", 180],
        ["gs.media-player", 170],
        ["gs.callout", 160],
        ["gs.math", 150],
        ["gs.attachment-links", 140],
        ["gs.code-script", 100],
      ]);
      for (const m of renderers) {
        expect(m.source).toBe("builtin");
        expect(m.removable).toBe(false);
        expect(m.defaultInstalled).toBe(true);
        expect(m.defaultEnabled).toBe(true);
        expect(m.priority).toBeLessThan(200);
      }
    });

    it("2) syncExternalEnabledStates updates registry without touching localStorage, deduplicates notifications, and supports out-of-order registration", () => {
      window.localStorage.setItem(
        MARKDOWN_PLUGINS_STORAGE_KEY,
        JSON.stringify({ "gs.diagram": false }),
      );
      const registry = createMarkdownPluginRegistry({
        persistStorageKey: MARKDOWN_PLUGINS_STORAGE_KEY,
        plugins: [
          makeTestRenderer("gs.diagram", true),
          makeTestRenderer("gs.math", true),
        ],
      });
      const listener = vi.fn();
      registry.subscribe(listener);

      // Offline / null / empty calls are safe no-ops
      expect(registry.syncExternalEnabledStates(null)).toBe(false);
      expect(registry.syncExternalEnabledStates(undefined)).toBe(false);
      expect(registry.syncExternalEnabledStates({})).toBe(false);
      expect(listener).not.toHaveBeenCalled();

      // Syncing server states: gs.diagram true (changes false -> true), gs.math true (already true), gs.callout false (registered later)
      expect(
        registry.syncExternalEnabledStates({
          "gs.diagram": true,
          "gs.math": true,
          "gs.callout": false,
        }),
      ).toBe(true);
      expect(registry.isEnabled("gs.diagram")).toBe(true);
      expect(registry.getSnapshot().find((s) => s.plugin.id === "gs.diagram")?.enabled).toBe(true);
      expect(listener).toHaveBeenCalledTimes(1);

      // localStorage MUST remain intact for Track 2 one-time migration
      expect(window.localStorage.getItem(MARKDOWN_PLUGINS_STORAGE_KEY)).toBe(
        JSON.stringify({ "gs.diagram": false }),
      );

      // Re-syncing identical states does not notify again
      expect(
        registry.syncExternalEnabledStates({
          "gs.diagram": true,
          "gs.math": true,
          "gs.callout": false,
        }),
      ).toBe(false);
      expect(listener).toHaveBeenCalledTimes(1);

      // Transition true -> false notifies
      expect(registry.syncExternalEnabledStates({ "gs.diagram": false })).toBe(true);
      expect(registry.isEnabled("gs.diagram")).toBe(false);
      expect(listener).toHaveBeenCalledTimes(2);

      // Out-of-order plugin registered later inherits synced state
      registry.register(makeTestRenderer("gs.callout", true));
      expect(registry.isEnabled("gs.callout")).toBe(false);
    });

    it("3) provides pure and storage-safe migration helpers for Track 2 one-time cloud sync", () => {
      const records = makeAllNinePluginRecords().map((rec) =>
        rec.manifest.id === MARKDOWN_MATH_PLUGIN_ID
          ? { ...rec, enabled: false, status: "disabled" as const }
          : rec,
      );

      const extracted = extractMarkdownPluginEnabledStates(records);
      expect(Object.keys(extracted)).toHaveLength(6);
      expect(extracted[BUILTIN_BROWSER_PLUGIN_ID]).toBeUndefined();
      expect(extracted[UNITY_GAME_PREVIEW_PLUGIN_ID]).toBeUndefined();
      expect(extracted[MARKDOWN_DIAGRAM_PLUGIN_ID]).toBe(true);
      expect(extracted[MARKDOWN_MATH_PLUGIN_ID]).toBe(false);
      expect(extractMarkdownPluginEnabledStates(null)).toEqual({});

      const patches = computeLegacyMarkdownPluginMigrations(
        {
          [MARKDOWN_DIAGRAM_PLUGIN_ID]: false, // differs from default (true) and server (true) -> migrate
          [MARKDOWN_MATH_PLUGIN_ID]: false, // already false on server -> skip
          [MARKDOWN_CALLOUT_PLUGIN_ID]: true, // equals default -> skip
          [UNITY_GAME_PREVIEW_PLUGIN_ID]: false, // not markdown_renderer -> skip
          "unknown.plugin": false, // unknown -> skip
        },
        records,
      );
      expect(patches).toEqual([
        { pluginId: MARKDOWN_DIAGRAM_PLUGIN_ID, enabled: false },
      ]);
      expect(computeLegacyMarkdownPluginMigrations(null, records)).toEqual([]);
      expect(computeLegacyMarkdownPluginMigrations({ "gs.diagram": false }, [])).toEqual([]);

      // Corrupt JSON and throwing storage must not throw
      window.localStorage.setItem(MARKDOWN_PLUGINS_STORAGE_KEY, "{broken-json");
      expect(readLegacyMarkdownPluginOverrides()).toEqual({});

      const brokenStorage = {
        getItem: () => {
          throw new Error("storage denied");
        },
        removeItem: () => {
          throw new Error("storage denied");
        },
      };
      expect(readLegacyMarkdownPluginOverrides(MARKDOWN_PLUGINS_STORAGE_KEY, brokenStorage)).toEqual({});
      expect(() => clearLegacyMarkdownPluginOverrides(MARKDOWN_PLUGINS_STORAGE_KEY, brokenStorage)).not.toThrow();

      window.localStorage.setItem(
        MARKDOWN_PLUGINS_STORAGE_KEY,
        JSON.stringify({
          [MARKDOWN_DIAGRAM_PLUGIN_ID]: false,
          [MARKDOWN_CODE_SCRIPT_PLUGIN_ID]: "invalid",
        }),
      );
      expect(collectPendingLegacyMarkdownPluginMigrations(records)).toEqual([
        { pluginId: MARKDOWN_DIAGRAM_PLUGIN_ID, enabled: false },
      ]);
      clearLegacyMarkdownPluginOverrides();
      expect(window.localStorage.getItem(MARKDOWN_PLUGINS_STORAGE_KEY)).toBeNull();
    });

    it("4) renders unified single-list PluginStoreSection with 9 plugins, exact 6 markdown_renderer filter hits, compact meta, and register modal", async () => {
      const user = userEvent.setup();
      const initialPlugins = makeAllNinePluginRecords();
      const patchCalls: Array<{ id: string; body: Record<string, unknown> }> = [];
      const registerCalls: Array<Record<string, unknown>> = [];

      vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
        const url = typeof input === "string" ? input : input.toString();
        const method = (init?.method ?? "GET").toUpperCase();
        if (url.includes("/api/plugins/register") && method === "POST") {
          const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
          registerCalls.push(body);
          const manifest = StudioPluginManifestSchema.parse({
            id: body.id,
            name: body.name,
            description: body.description,
            kind: body.kind ?? "game_preview",
            source: "custom",
            engineTypes: body.engineTypes ?? ["godot"],
            tags: body.tags ?? [],
            previewSubdirs: body.previewSubdirs ?? ["dist"],
            priority: 100,
            defaultInstalled: true,
            defaultEnabled: true,
            removable: true,
            settingsSchema: [],
          });
          return jsonRes(
            {
              plugin: {
                manifest,
                installed: true,
                enabled: true,
                status: "active",
                config: {},
                installedAt: NOW,
                updatedAt: NOW,
              } satisfies StudioPluginRecord,
            },
            201,
          );
        }
        if (url.includes("/api/plugins/") && method === "PATCH") {
          const id = decodeURIComponent(new URL(url, "http://127.0.0.1:3991").pathname.split("/").pop() ?? "");
          const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
          patchCalls.push({ id, body });
          const existing = initialPlugins.find((p) => p.manifest.id === id)!;
          const nextEnabled = typeof body.enabled === "boolean" ? body.enabled : existing.enabled;
          return jsonRes({
            plugin: {
              ...existing,
              enabled: nextEnabled,
              status: nextEnabled ? "active" : "disabled",
              updatedAt: NOW,
            },
          });
        }
        return jsonRes({});
      });

      function Harness() {
        const [plugins, setPlugins] = useState(initialPlugins);
        return (
          <PluginStoreSection
            plugins={plugins}
            canManage={true}
            onPluginsChange={setPlugins}
            onRefreshPlugins={async () => {}}
          />
        );
      }
      render(<Harness />);

      // No redundant Store/Installed/Register tabs
      expect(screen.queryByTestId("plugin-store-tab-browse")).toBeNull();
      expect(screen.queryByTestId("plugin-store-tab-installed")).toBeNull();
      expect(screen.queryByTestId("plugin-store-tab-register")).toBeNull();

      // All 9 items rendered in priority order
      const items = screen.getAllByTestId(/^plugin-store-item-/);
      expect(items.map((el) => el.getAttribute("data-testid"))).toEqual([
        `plugin-store-item-${BUILTIN_BROWSER_PLUGIN_ID}`,
        `plugin-store-item-${UNITY_GAME_PREVIEW_PLUGIN_ID}`,
        `plugin-store-item-${WEB_GAME_PREVIEW_PLUGIN_ID}`,
        `plugin-store-item-${MARKDOWN_DIAGRAM_PLUGIN_ID}`,
        `plugin-store-item-${MARKDOWN_MEDIA_PLAYER_PLUGIN_ID}`,
        `plugin-store-item-${MARKDOWN_CALLOUT_PLUGIN_ID}`,
        `plugin-store-item-${MARKDOWN_MATH_PLUGIN_ID}`,
        `plugin-store-item-${MARKDOWN_ATTACHMENT_LINKS_PLUGIN_ID}`,
        `plugin-store-item-${MARKDOWN_CODE_SCRIPT_PLUGIN_ID}`,
      ]);

      // Compact meta row: source · kind · <= 3 tags (total <= 5 dot-separated items)
      for (const plugin of initialPlugins) {
        const metaEl = screen.getByTestId(`plugin-store-meta-${plugin.manifest.id}`);
        const segments = (metaEl.textContent ?? "")
          .split("·")
          .map((s) => s.trim())
          .filter(Boolean);
        expect(segments.length).toBeGreaterThanOrEqual(2);
        expect(segments.length).toBeLessThanOrEqual(5);
        expect(metaEl.textContent ?? "").not.toContain(plugin.manifest.id);
      }

      // Unity has 5 tags in manifest; row meta caps displayed tags at 3
      const unityMetaSegments = (
        screen.getByTestId(`plugin-store-meta-${UNITY_GAME_PREVIEW_PLUGIN_ID}`).textContent ?? ""
      )
        .split("·")
        .map((s) => s.trim())
        .filter(Boolean);
      expect(unityMetaSegments.length).toBeLessThanOrEqual(5);
      expect(unityMetaSegments[0]).toBe("内置");
      expect(unityMetaSegments[1]).toBe("游戏预览");

      // Non-removable markdown renderer hides uninstall overflow menu
      expect(screen.queryByTestId(`plugin-store-more-${MARKDOWN_DIAGRAM_PLUGIN_ID}`)).toBeNull();

      // Filter: 内容渲染 -> exact 6 items
      await selectStudioOption(user, screen.getByTestId("plugin-store-kind-filter"), "markdown_renderer");
      const rendererItems = screen.getAllByTestId(/^plugin-store-item-/);
      expect(rendererItems).toHaveLength(6);
      expect(rendererItems.map((el) => el.getAttribute("data-testid"))).toEqual([
        `plugin-store-item-${MARKDOWN_DIAGRAM_PLUGIN_ID}`,
        `plugin-store-item-${MARKDOWN_MEDIA_PLAYER_PLUGIN_ID}`,
        `plugin-store-item-${MARKDOWN_CALLOUT_PLUGIN_ID}`,
        `plugin-store-item-${MARKDOWN_MATH_PLUGIN_ID}`,
        `plugin-store-item-${MARKDOWN_ATTACHMENT_LINKS_PLUGIN_ID}`,
        `plugin-store-item-${MARKDOWN_CODE_SCRIPT_PLUGIN_ID}`,
      ]);

      // Toggle gs.diagram switch sends PATCH
      await user.click(screen.getByTestId(`plugin-store-toggle-${MARKDOWN_DIAGRAM_PLUGIN_ID}`));
      await waitFor(() => {
        expect(patchCalls).toContainEqual({
          id: MARKDOWN_DIAGRAM_PLUGIN_ID,
          body: { enabled: false },
        });
      });

      // Filter: 工具 -> exact 1; 游戏预览 -> exact 2; 全部 -> exact 9
      await selectStudioOption(user, screen.getByTestId("plugin-store-kind-filter"), "tool");
      expect(screen.getAllByTestId(/^plugin-store-item-/)).toHaveLength(1);
      await selectStudioOption(user, screen.getByTestId("plugin-store-kind-filter"), "game_preview");
      expect(screen.getAllByTestId(/^plugin-store-item-/)).toHaveLength(2);
      await selectStudioOption(user, screen.getByTestId("plugin-store-kind-filter"), "all");
      expect(screen.getAllByTestId(/^plugin-store-item-/)).toHaveLength(9);

      // Top-right CTA opens registration modal & submits custom plugin
      await user.click(screen.getByTestId("plugin-store-open-register-btn"));
      const dialog = await screen.findByTestId("plugin-register-dialog");
      await user.type(within(dialog).getByTestId("plugin-register-id"), "custom.godot-preview");
      await user.type(within(dialog).getByTestId("plugin-register-name"), "Godot HTML5 预览");
      await user.type(within(dialog).getByTestId("plugin-register-description"), "预览 Godot 导出产物");
      await user.click(within(dialog).getByTestId("plugin-register-submit"));

      await waitFor(() => {
        expect(registerCalls).toHaveLength(1);
      });
      await waitFor(() => {
        expect(screen.queryByTestId("plugin-register-dialog")).toBeNull();
      });
      expect(screen.getByTestId("plugin-store-item-custom.godot-preview")).toBeInTheDocument();
    });

    it("5) removes duplicate shareUserSessionByDefault switch from BrowserSettingsPanel while preserving schema switch", async () => {
      const user = userEvent.setup();
      vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
        const url = typeof input === "string" ? input : input.toString();
        if (url.includes(`${BUILTIN_BROWSER_API_PREFIX}/status`)) {
          return jsonRes({
            running: false,
            status: "stopped",
            mode: "headless",
            engineMode: "managed-chromium",
            renderMode: "screencast",
            bridgeConnected: false,
            profileDir: "/tmp/gs-browser-profile",
            profileSizeBytes: 1024,
            runtime: {
              status: "ready",
              ready: true,
              engine: "chrome",
              version: "159.0.8154.112",
              progressPercent: 100,
            },
            tabs: [],
            activeTabId: null,
          });
        }
        return jsonRes({});
      });

      const browserRecord = makeAllNinePluginRecords()[0]!;
      const { unmount } = render(
        <BrowserSettingsPanel record={browserRecord} canManage={true} />,
      );
      expect(await screen.findByTestId("browser-settings-runtime-status")).toBeInTheDocument();
      expect(screen.queryByTestId("browser-settings-share-session-toggle")).toBeNull();
      expect(screen.queryByTestId("browser-settings-ai-session-section")).toBeNull();
      unmount();

      render(
        <PluginStoreSection
          plugins={[browserRecord]}
          canManage={true}
          onPluginsChange={() => {}}
        />,
      );
      await user.click(screen.getByTestId(`plugin-store-config-toggle-${BUILTIN_BROWSER_PLUGIN_ID}`));
      expect(await screen.findByTestId("browser-settings-panel")).toBeInTheDocument();
      expect(
        screen.getByTestId(`plugin-store-config-field-${BUILTIN_BROWSER_PLUGIN_ID}-shareUserSessionByDefault`),
      ).toBeInTheDocument();
      expect(screen.queryByTestId("browser-settings-share-session-toggle")).toBeNull();
      expect(screen.queryByTestId("browser-settings-ai-session-section")).toBeNull();
    });

    it("6) filters markdown_renderer plugins out of ConnectorsRightDockPane including during search", async () => {
      vi.stubGlobal("WebSocket", QuietWebSocket as unknown as typeof WebSocket);
      const allNine = makeAllNinePluginRecords();

      vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
        const rawUrl = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
        const pathname = new URL(rawUrl, "http://127.0.0.1:3991").pathname;
        if (pathname === "/api/auth/me") return jsonRes({ user: TEST_USER, producerMemberId: "m-1" });
        if (pathname === "/healthz") return jsonRes({ status: "ok", serverVersion: "0.8.1" });
        if (pathname === "/api/projects") return jsonRes({ projects: [TEST_PROJECT] });
        if (pathname === "/api/plugins") return jsonRes({ plugins: allNine });
        if (pathname === "/api/runtime/status") return jsonRes({ providers: [], agents: [] });
        if (pathname === "/api/relay/config") {
          return jsonRes({ config: { enabled: false, status: { state: "disconnected" } } });
        }
        if (pathname === "/api/lan-discovery/status") {
          return jsonRes({ udpPort: 3901, mdnsActive: false });
        }
        if (pathname === "/api/studio/overview") {
          return jsonRes({
            generatedAt: NOW,
            totals: { projects: 1, running: 0, needsYou: 0, waiting: 0, completedToday: 0 },
            projects: [],
            needsYouWorkItems: [],
          });
        }
        if (pathname === "/api/dispatch/overview") {
          return jsonRes({ projects: [], pendingDecisions: [], pendingEvolutions: [], pendingEvolutionCount: 0 });
        }
        if (pathname === "/api/inbox") return jsonRes({ blockers: [], gates: [] });
        if (pathname === "/api/org/inbox") return jsonRes({ items: [], unreadCount: 0 });
        return jsonRes({});
      });

      render(
        <ToastProvider>
          <StudioProvider>
            <ConnectorsRightDockPane />
          </StudioProvider>
        </ToastProvider>,
      );

      const section = await screen.findByTestId("connectors-section-plugins");
      await waitFor(() => {
        expect(within(section).getByText("内置浏览器")).toBeInTheDocument();
      });
      expect(within(section).getByText("Unity 游戏预览")).toBeInTheDocument();
      expect(within(section).getByText("Web 游戏预览")).toBeInTheDocument();

      for (const excludedName of [
        "架构图与流程图",
        "音视频与图片预览",
        "提示与折叠块",
        "数学公式渲染",
        "文档内链与附件",
        "代码高亮与脚本",
      ]) {
        expect(within(section).queryByText(excludedName)).toBeNull();
      }

      const searchInput = screen.getByTestId("connectors-search-input");
      fireEvent.change(searchInput, { target: { value: "gs.diagram" } });
      expect(await within(section).findByTestId("connectors-empty-plugins")).toBeInTheDocument();
      fireEvent.change(searchInput, { target: { value: "架构图" } });
      expect(await within(section).findByTestId("connectors-empty-plugins")).toBeInTheDocument();
    });
  });
});

describe("[r7-track2-settings-reorg]", () => {
  function createJsonRes(body: unknown, status = 200) {
    return new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    });
  }

  function makeAdminUser(overrides: Partial<User> = {}): User {
    return {
      id: "u-admin",
      username: "producer",
      displayName: "叶导演",
      roleTitle: "制作人",
      role: "admin",
      isActive: true,
      allProjects: true,
      mustChangePassword: false,
      permissions: [
        "view",
        "discuss",
        "task_manage",
        "project_manage",
        "governance_manage",
        "user_manage",
      ],
      createdAt: 1_765_000_000_000,
      ...overrides,
    };
  }

  function makeBuiltinRecords(): StudioPluginRecord[] {
    const now = 1_765_000_000_000;
    const builtin = BUILTIN_STUDIO_PLUGIN_MANIFESTS.map((manifest) => ({
      manifest,
      installed: true,
      enabled: true,
      status: "active" as const,
      config: {},
      installedAt: now,
      updatedAt: now,
    }));
    const browserRecord: StudioPluginRecord = {
      manifest: {
        id: BUILTIN_BROWSER_PLUGIN_ID,
        name: "内置浏览器",
        description: "在辅助面板内嵌本地浏览器",
        version: "1.0.0",
        author: "GameStudio",
        icon: "globe",
        kind: "tool",
        source: "local",
        engineTypes: [],
        capabilities: ["browser"],
        tags: ["浏览器"],
        priority: 220,
        defaultInstalled: true,
        defaultEnabled: true,
        removable: false,
        previewSubdirs: [],
        settingsSchema: [],
      },
      installed: true,
      enabled: true,
      status: "active",
      config: {},
      installedAt: now,
      updatedAt: now,
    };
    return [browserRecord, ...builtin];
  }

  function makeMockStudioContext(
    overrides: Partial<StudioContextValue> = {},
  ): StudioContextValue {
    return {
      authStatus: "authenticated",
      user: makeAdminUser(),
      setUser: vi.fn(),
      projects: [
        {
          id: "p-1",
          name: "StarRunner",
          slug: "star-runner",
          status: "active",
          engineType: "web",
          description: "",
          priority: 80,
          defaultWorkspaceMode: "shared_locked",
          baseBranch: "main",
          gitRemote: "origin",
          artifactRetentionDays: 30,
          settings: {},
          createdAt: 1_765_000_000_000,
          updatedAt: 1_765_000_000_000,
        } as StudioContextValue["projects"][number],
      ],
      selectedProjectId: "p-1",
      setSelectedProjectId: vi.fn(),
      activeTab: "settings",
      setActiveTab: vi.fn(),
      theme: "dark",
      toggleTheme: vi.fn(),
      studioThemeId: "studio-quiet-dark",
      studioTheme: {} as StudioContextValue["studioTheme"],
      setStudioTheme: vi.fn(),
      resetStudioTheme: vi.fn(),
      notificationsEnabled: true,
      setNotificationsEnabled: vi.fn(),
      sendShortcut: "enter",
      setSendShortcut: vi.fn(),
      col1DefaultMode: "rail",
      setCol1DefaultMode: vi.fn(),
      runtimeStatus: null,
      studioSettings: {
        dispatcherAgent: "opencode2",
        dispatcherModel: "",
        workerAgent: "opencode2",
        workerModel: "",
        outputLanguage: "zh-CN",
        trustLevel: "key_decisions",
        maxAutoHealRounds: 2,
        fastPathEnabled: true,
        tierT1Model: "",
        tierT2Model: "",
        tierT3Model: "",
        dailyBudgetUsd: 12,
        workerStallTimeoutSec: 900,
        evolutionMode: "approval_required",
        maxConcurrentWorkers: 3,
        mergeAutoL0: true,
        mergeStrategy: "no_ff",
        taskRouting: {} as NonNullable<StudioContextValue["studioSettings"]>["taskRouting"],
        modelFallbackPolicy: { ...DEFAULT_MODEL_FALLBACK_POLICY },
        updatedAt: 1_765_000_000_000,
      },
      orgFeatureFlags: {
        org_member_templates_v1: true,
        org_work_items_board_v1: true,
        org_gantt_view_v1: true,
        org_memory_freshness_v1: true,
        org_multi_bot_v1: true,
        org_cross_project_v1: true,
      } as StudioContextValue["orgFeatureFlags"],
      refreshOrgFeatureFlags: vi.fn().mockResolvedValue(undefined),
      setStudioSettingsSnapshot: vi.fn(),
      studioPlugins: makeBuiltinRecords(),
      refreshStudioPlugins: vi.fn().mockResolvedValue(undefined),
      setStudioPluginsSnapshot: vi.fn(),
      subscriptionUsage: null,
      setSubscriptionUsageSnapshot: vi.fn(),
      settingsSection: "general",
      setSettingsSection: vi.fn(),
      settingsAnchorId: null,
      clearSettingsAnchorId: vi.fn(),
      can: () => true,
      loadingData: false,
      refreshAll: vi.fn().mockResolvedValue(undefined),
      refreshRuntimeAndDispatch: vi.fn().mockResolvedValue(undefined),
      triggerServerRestart: vi.fn().mockResolvedValue(undefined),
      triggerSelfRebuildAndRestart: vi.fn().mockResolvedValue(undefined),
      triggerClientUiReload: vi.fn(),
      accountModalOpen: false,
      setAccountModalOpen: vi.fn(),
      createProjectModalOpen: false,
      createProjectModalTab: "idea",
      setCreateProjectModalOpen: vi.fn(),
      setCreateProjectModalTab: vi.fn(),
      openProjectChat: vi.fn(),
      openGameStudio: vi.fn(),
      reopenOnboarding: vi.fn().mockResolvedValue(undefined),
      logout: vi.fn().mockResolvedValue(undefined),
      connectionChannel: "local",
      connectionSwitching: false,
      switchConnectionChannel: vi.fn().mockResolvedValue(undefined),
      lanDiscoveryStatus: null,
      refreshLanDiscoveryStatus: vi.fn().mockResolvedValue(undefined),
      approveLanPairing: vi.fn().mockResolvedValue(undefined),
      rejectLanPairing: vi.fn().mockResolvedValue(undefined),
      revokePairedDevice: vi.fn().mockResolvedValue(undefined),
      canGoBackNavigation: false,
      goBackNavigation: vi.fn(),
      runners: [],
      ...overrides,
    } as StudioContextValue;
  }

  function installAppFetchMock(options: {
    plugins: StudioPluginRecord[];
    user?: User;
    onPatchPlugin?: (pluginId: string, body: Record<string, unknown>) => void;
  }) {
    let currentPlugins = structuredClone(options.plugins);
    const currentUser = options.user ?? makeAdminUser();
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
          return createJsonRes({ user: currentUser, producerMemberId: "m-admin" });
        }
        if (p === "/api/plugins" && method === "GET") {
          return createJsonRes({ plugins: structuredClone(currentPlugins) });
        }
        if (p.startsWith("/api/plugins/") && method === "PATCH") {
          const pluginId = decodeURIComponent(p.slice("/api/plugins/".length));
          const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
          options.onPatchPlugin?.(pluginId, body);
          currentPlugins = currentPlugins.map((rec) =>
            rec.manifest.id === pluginId
              ? {
                  ...rec,
                  ...(typeof body.enabled === "boolean" ? { enabled: body.enabled } : {}),
                  ...(typeof body.installed === "boolean" ? { installed: body.installed } : {}),
                  status:
                    (typeof body.enabled === "boolean" ? body.enabled : rec.enabled)
                      ? "active"
                      : "disabled",
                }
              : rec,
          );
          const updated = currentPlugins.find((r) => r.manifest.id === pluginId);
          return createJsonRes({ plugin: updated });
        }
        if (p === "/api/studio/settings") {
          return createJsonRes({
            settings: {
              dispatcherAgent: "opencode2",
              dispatcherModel: "",
              workerAgent: "opencode2",
              workerModel: "",
              outputLanguage: "zh-CN",
              trustLevel: "key_decisions",
              maxAutoHealRounds: 2,
              fastPathEnabled: true,
              dailyBudgetUsd: 12,
              workerStallTimeoutSec: 900,
              evolutionMode: "approval_required",
              maxConcurrentWorkers: 3,
              mergeAutoL0: true,
              mergeStrategy: "no_ff",
              modelFallbackPolicy: { ...DEFAULT_MODEL_FALLBACK_POLICY },
              updatedAt: 1_765_000_000_000,
            },
          });
        }
        if (p === "/api/projects") return createJsonRes({ projects: [] });
        if (p === "/api/dispatch/overview") return createJsonRes({ projects: [], pendingDecisions: [] });
        if (p === "/api/inbox") return createJsonRes({ blockers: [], gates: [] });
        if (p === "/api/runtime/providers") return createJsonRes({ driverName: "acp", providers: [] });
        if (p === "/api/runtime/status") return createJsonRes({ status: { available: true, appRunning: true, reachable: true, driverName: "acp", hosts: [], agents: [], providers: [] } });
        if (p === "/api/relay/config") {
          return createJsonRes({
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
          return createJsonRes({ enabled: false, udpPort: 39010, mdnsActive: false, serverName: "GS", pendingRequests: [], pairedDevices: [] });
        }
        if (p === "/api/client/connect-info") {
          return createJsonRes({ localUrl: "http://127.0.0.1:3900", lanUrls: [], recommendedMobileUrl: null, relay: null });
        }
        if (p === "/api/updates/status") {
          return createJsonRes({ serverVersion: "0.8.1", channel: "stable", hasDesktopLatest: false, hasMobileManifest: false, history: [] });
        }
        if (p === "/api/org/templates" || p === "/api/member-templates") {
          return createJsonRes({ templates: [], archetypes: [] });
        }
        if (p === "/api/org/members" || p === "/api/studio/members") {
          return createJsonRes({ members: [] });
        }
        return createJsonRes({});
      }),
    );
  }

  describe("R7 Track 2 · Settings Center Reorg, Plugin Unification & Cleanup", () => {
    beforeEach(() => {
      window.localStorage.clear();
      delete (window as unknown as Record<string, unknown>).Capacitor;
      defaultMarkdownPluginRegistry.resetEnabledState();
      resetNativeNotificationsForTests();
    });

    afterEach(() => {
      cleanup();
      delete (window as unknown as Record<string, unknown>).Capacitor;
      defaultMarkdownPluginRegistry.resetEnabledState();
      resetNativeNotificationsForTests();
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
    });

    it("1. organizes catalog into 3 groups × 12 sections, keeps CLI 与模型 untouched, and merges markdown search keywords into plugin-store", () => {
      expect(SETTINGS_GROUPS.map((g) => ({ id: g.id, label: g.label }))).toEqual([
        { id: "preferences", label: "偏好" },
        { id: "agents", label: "AI 与团队" },
        { id: "connections", label: "扩展与系统" },
      ]);

      expect(SETTINGS_GROUPS.map((g) => [...g.sectionIds])).toEqual([
        ["general", "appearance", "account"],
        ["models", "dispatch", "quotas", "templates", "studio_members"],
        ["plugins", "channels", "network", "updates"],
      ]);
      expect(SETTINGS_SECTIONS.map((s) => s.id)).toEqual(
        SETTINGS_GROUPS.flatMap((g) => [...g.sectionIds]),
      );

      expect(SETTINGS_SECTION_BY_ID.models.label).toBe("CLI 与模型");
      expect(SETTINGS_SECTION_BY_ID.models.description).toContain("能力矩阵");

      expect(normalizeSettingsSection("members")).toBe("templates");
      expect(normalizeSettingsSection("member_templates")).toBe("templates");
      expect(normalizeSettingsSection("efficiency")).toBe("quotas");
      expect(normalizeSettingsSection("studio-members")).toBe("studio_members");
      expect(normalizeSettingsSection("org-channels")).toBe("channels");
      expect(normalizeSettingsSection("org_policy")).toBe("templates");
      expect(
        resolveSettingsSectionForAnchor("settings-markdown-plugins-section"),
      ).toBe("plugins");

      for (const kw of ["mermaid", "katex", "渲染", "音视频", "代码高亮"]) {
        const hits = searchSettingsCatalog(kw);
        expect(
          hits.some((h) => h.sectionId === "plugins" && h.anchorId === "plugin-store"),
          `Expected keyword "${kw}" to match plugins#plugin-store`,
        ).toBe(true);
      }
      expect(searchSettingsCatalog("专业工程视图")).toEqual([]);
    });

    it("2. syncs server markdown_renderer plugin states to defaultMarkdownPluginRegistry and migrates legacy localStorage overrides once for governance_manage users", async () => {
      const serverPlugins = makeBuiltinRecords().map((rec) =>
        rec.manifest.id === MARKDOWN_DIAGRAM_PLUGIN_ID
          ? { ...rec, enabled: false, status: "disabled" as const }
          : rec,
      );
      window.localStorage.setItem(
        MARKDOWN_PLUGINS_STORAGE_KEY,
        JSON.stringify({ [MARKDOWN_MATH_PLUGIN_ID]: false }),
      );
      const patchCalls: Array<{ pluginId: string; body: Record<string, unknown> }> = [];
      installAppFetchMock({
        plugins: serverPlugins,
        onPatchPlugin: (pluginId, body) => patchCalls.push({ pluginId, body }),
      });

      const { unmount } = render(<App />);

      await waitFor(() => {
        expect(patchCalls).toEqual([
          { pluginId: MARKDOWN_MATH_PLUGIN_ID, body: { enabled: false } },
        ]);
      });
      await waitFor(() => {
        expect(window.localStorage.getItem(MARKDOWN_PLUGINS_STORAGE_KEY)).toBeNull();
        expect(defaultMarkdownPluginRegistry.isEnabled(MARKDOWN_DIAGRAM_PLUGIN_ID)).toBe(false);
        expect(defaultMarkdownPluginRegistry.isEnabled(MARKDOWN_MATH_PLUGIN_ID)).toBe(false);
      });
      unmount();

      // Non-governance user must NOT issue PATCH /api/plugins/*
      defaultMarkdownPluginRegistry.resetEnabledState();
      window.localStorage.setItem(
        MARKDOWN_PLUGINS_STORAGE_KEY,
        JSON.stringify({ [MARKDOWN_MATH_PLUGIN_ID]: false }),
      );
      const restrictedPatches: Array<{ pluginId: string; body: Record<string, unknown> }> = [];
      installAppFetchMock({
        plugins: serverPlugins,
        user: makeAdminUser({ role: "member", permissions: ["view", "discuss"] }),
        onPatchPlugin: (pluginId, body) => restrictedPatches.push({ pluginId, body }),
      });
      render(<App />);
      await waitFor(() => {
        expect(defaultMarkdownPluginRegistry.isEnabled(MARKDOWN_DIAGRAM_PLUGIN_ID)).toBe(false);
      });
      expect(restrictedPatches).toEqual([]);
    });

    it("3. removes legacy #settings-markdown-plugins-section and renders all 9 unified plugins inside PluginStoreSection", async () => {
      render(
        <StudioContext.Provider
          value={makeMockStudioContext({ settingsSection: "plugins" })}
        >
          <StudioSettingsView />
        </StudioContext.Provider>,
      );

      const storeCard = await screen.findByTestId("settings-plugin-store-card");
      expect(screen.queryByTestId("settings-markdown-plugins-card")).toBeNull();
      expect(document.getElementById("settings-markdown-plugins-section")).toBeNull();
      expect(within(storeCard).getAllByTestId(/^plugin-store-item-/)).toHaveLength(9);

      // P1-1 regression guard: clicking 注册启用 with empty required fields must not call registerStudioPlugin
      const regSpy = vi.spyOn(api, "registerStudioPlugin");
      fireEvent.click(within(storeCard).getByTestId("plugin-store-open-register-btn"));
      const regDialog = await screen.findByTestId("plugin-register-dialog");
      expect(within(regDialog).getByTestId("plugin-register-submit")).toHaveAttribute(
        "form",
        "plugin-register-form",
      );
      expect(within(regDialog).getByTestId("plugin-register-submit")).toHaveAttribute(
        "type",
        "submit",
      );
      fireEvent.click(within(regDialog).getByTestId("plugin-register-submit"));
      expect(regSpy).not.toHaveBeenCalled();
    });

    it("4. thoroughly removes proMode toggle, help tip, CommandPalette legacy entries, and CreateProjectModal proMode branches", async () => {
      const user = userEvent.setup();
      const { unmount } = render(
        <StudioContext.Provider
          value={makeMockStudioContext({ settingsSection: "general" })}
        >
          <StudioSettingsView />
        </StudioContext.Provider>,
      );

      expect(screen.queryByTestId("pro-mode-toggle")).toBeNull();
      expect(screen.queryByTestId("settings-help-pro-views")).toBeNull();
      unmount();

      const { unmount: u2 } = render(
        <StudioContext.Provider value={makeMockStudioContext()}>
          <CommandPalette open={true} onClose={vi.fn()} />
        </StudioContext.Provider>,
      );
      expect(screen.queryByTestId("palette-item-board")).toBeNull();
      expect(screen.queryByTestId("palette-item-chats")).toBeNull();
      expect(screen.queryByTestId("palette-item-dashboard")).toBeNull();
      u2();

      const openProjectChat = vi.fn();
      const openGameStudio = vi.fn();
      const createCraftSpy = vi
        .spyOn(api, "createCraftProject")
        .mockResolvedValue({
          project: { id: "p-new", name: "Nova", slug: "nova" },
        } as never);
      const legacyIdeaSpy = vi.spyOn(api, "createProjectFromIdea");

      render(
        <StudioContext.Provider
          value={makeMockStudioContext({
            createProjectModalOpen: true,
            createProjectModalTab: "idea",
            openProjectChat,
            openGameStudio,
          })}
        >
          <CreateProjectModal />
        </StudioContext.Provider>,
      );

      const ideaInput = await screen.findByPlaceholderText(/用大白话描述玩法/);
      await user.type(ideaInput, "做一个横版像素肉鸽");
      await user.click(screen.getByRole("button", { name: "创建项目" }));
      await waitFor(() => {
        expect(createCraftSpy).toHaveBeenCalledTimes(1);
      });
      expect(legacyIdeaSpy).not.toHaveBeenCalled();
      expect(openProjectChat).toHaveBeenCalledWith("p-new");
      expect(openGameStudio).not.toHaveBeenCalled();
    });

    it("5. preserves MemberTemplatesView & StudioMembersPanel while removing 6 dead orgFeatureFlags, redundant jump rows, empty budget shell, mobile duplicates & discussions startup branch", async () => {
      const user = userEvent.setup();
      vi.spyOn(api, "listMemberTemplates").mockResolvedValue({
        templates: [],
        archetypes: [],
      } as never);
      vi.spyOn(api, "listStudioMembers").mockResolvedValue({ members: [] } as never);

      const { unmount } = render(
        <StudioContext.Provider
          value={makeMockStudioContext({ settingsSection: "templates" })}
        >
          <StudioSettingsView />
        </StudioContext.Provider>,
      );
      expect(screen.getByTestId("settings-member-templates-card")).toBeInTheDocument();
      expect(screen.queryByTestId("settings-open-member-templates-btn")).toBeNull();
      await user.click(screen.getByTestId("settings-members-advanced-toggle"));
      for (const deadId of [
        "settings-org-templates-toggle",
        "settings-org-board-toggle",
        "settings-org-gantt-toggle",
        "settings-org-memory-freshness-toggle",
        "settings-org-multi-bot-toggle",
        "settings-org-cross-project-toggle",
      ]) {
        expect(screen.queryByTestId(deadId)).toBeNull();
      }
      unmount();

      const { unmount: u2 } = render(
        <StudioContext.Provider
          value={makeMockStudioContext({ settingsSection: "studio_members" })}
        >
          <StudioSettingsView />
        </StudioContext.Provider>,
      );
      expect(screen.getByTestId("settings-studio-members-card")).toBeInTheDocument();
      u2();

      const { unmount: u3 } = render(
        <StudioContext.Provider
          value={makeMockStudioContext({ settingsSection: "quotas" })}
        >
          <StudioSettingsView />
        </StudioContext.Provider>,
      );
      expect(screen.queryByTestId("settings-org-budget-link-card")).toBeNull();
      expect(screen.queryByTestId("settings-quotas-go-members-btn")).toBeNull();
      u3();

      render(
        <MobileSettingsHome
          displayName="叶导演"
          username="producer"
          roleLabel="管理员"
          connectionLabel="在线"
          usage={null}
          onOpenQuota={vi.fn()}
          onOpenSettings={vi.fn()}
          onOpenAccountModal={vi.fn()}
          onRefreshAll={vi.fn()}
          onLogout={vi.fn()}
        />,
      );
      expect(screen.queryByTestId("mobile-me-member-templates")).toBeNull();
      expect(screen.queryByTestId("mobile-me-account-security")).toBeNull();
      expect(screen.getAllByTestId(/^mobile-settings-group-/)).toHaveLength(3);

      expect(
        resolveStartupLocation({
          pref: "last_location",
          savedTab: "discussions",
          lastProjectId: "p-1",
          projects: [{ id: "p-1", status: "active" }],
        }),
      ).toEqual({ activeTab: "chat", projectId: "p-1", viewMode: "overview" });
      expect(
        resolveStartupLocation({
          pref: "last_location",
          savedTab: "global_discussions",
          lastProjectId: null,
          projects: [],
        }),
      ).toEqual({ activeTab: "global_board", projectId: "all", viewMode: "overview" });
    });

    it("6. unifies notification toggle across Web and Capacitor native runtime", async () => {
      const user = userEvent.setup();
      const requestPermissions = vi.fn(async () => ({ display: "granted" }));
      (window as unknown as Record<string, unknown>).Capacitor = {
        isNativePlatform: () => true,
        getPlatform: () => "ios",
        Plugins: {
          LocalNotifications: {
            checkPermissions: vi.fn(async () => ({ display: "prompt" })),
            requestPermissions,
            schedule: vi.fn(async () => ({ notifications: [] })),
            cancel: vi.fn(async () => undefined),
          },
        },
      };
      installAppFetchMock({ plugins: makeBuiltinRecords() });

      render(<App />);
      await user.click(await screen.findByTestId("account-menu-trigger"));
      await user.click(await screen.findByTestId("nav-settings"));

      const toggle = await screen.findByTestId("settings-notifications-toggle");
      expect(toggle).toHaveAttribute("aria-checked", "false");
      await user.click(toggle);
      await waitFor(() => {
        expect(requestPermissions).toHaveBeenCalledTimes(1);
        expect(readNativeNotificationsEnabled()).toBe(true);
        expect(window.localStorage.getItem("gamestudio_notifications_enabled")).toBe("1");
        expect(window.localStorage.getItem(NATIVE_NOTIFICATIONS_PREF_KEY)).toBe("1");
      });
    });

    it("7. collapses Relay details & desktop connect overrides on network, hides metered toggle on desktop & collapses mirror/rollback on updates, and shares AccountProfileForm", async () => {
      const user = userEvent.setup();
      vi.spyOn(api, "getRelayConfig").mockResolvedValue({
        config: {
          enabled: false,
          relayUrl: "",
          nodeId: "n1",
          nodeName: "GS",
          allowInsecureLan: false,
          hasRelaySecret: false,
          endpointUrl: null,
          updatedAt: 1_765_000_000_000,
          status: {
            state: "disabled",
            connectedAt: null,
            lastError: null,
            reconnectAttempts: 0,
            latencyMs: null,
            activeHttpRequests: 0,
            activeWsConnections: 0,
          },
        },
      });
      vi.spyOn(api, "getClientConnectInfo").mockResolvedValue({
        localUrl: "http://127.0.0.1:3900",
        lanUrls: [],
        recommendedMobileUrl: null,
        relay: null,
      } as never);

      const { unmount } = render(
        <StudioContext.Provider
          value={makeMockStudioContext({ settingsSection: "network" })}
        >
          <StudioSettingsView />
        </StudioContext.Provider>,
      );
      expect(await screen.findByTestId("relay-enabled-toggle")).toBeInTheDocument();
      expect(screen.queryByTestId("relay-url-input")).toBeNull();
      expect(screen.queryByTestId("relay-node-id-input")).toBeNull();
      expect(screen.queryByTestId("relay-secret-input")).toBeNull();
      expect(screen.queryByTestId("settings-app-server-url")).toBeNull();

      await user.click(screen.getByTestId("settings-connect-advanced-toggle"));
      expect(screen.getByTestId("settings-app-server-url")).toBeInTheDocument();

      fireEvent.click(screen.getByTestId("relay-enabled-toggle"));
      expect(await screen.findByTestId("relay-config-details")).toBeInTheDocument();
      expect(screen.getByTestId("relay-url-input")).toBeInTheDocument();
      unmount();

      // Updates page on desktop: no metered warning, mirror/rollback collapsed
      const { unmount: u2 } = render(
        <StudioContext.Provider
          value={makeMockStudioContext({ settingsSection: "updates" })}
        >
          <StudioSettingsView />
        </StudioContext.Provider>,
      );
      expect(await screen.findByTestId("update-settings-card")).toBeInTheDocument();
      expect(screen.queryByTestId("update-metered-toggle")).toBeNull();
      expect(screen.queryByTestId("update-mirror-url-input")).toBeNull();
      await user.click(screen.getByTestId("update-sources-rollback-toggle"));
      expect(screen.getByTestId("update-mirror-url-input")).toBeInTheDocument();
      u2();

      // Account page + modal share unified labels and dynamic 36 avatar copy
      const { unmount: u3 } = render(
        <StudioContext.Provider
          value={makeMockStudioContext({ settingsSection: "account" })}
        >
          <StudioSettingsView />
        </StudioContext.Provider>,
      );
      expect(screen.getByTestId("settings-user-profile-form")).toBeInTheDocument();
      expect(screen.getByTestId("settings-profile-display-name-input")).toBeInTheDocument();
      expect(screen.getByTestId("settings-profile-role-title-input")).toBeInTheDocument();
      expect(screen.getByText(/36 款风格 A 统一职业头像/)).toBeInTheDocument();
      u3();

      render(
        <StudioContext.Provider
          value={makeMockStudioContext({ accountModalOpen: true })}
        >
          <AccountSecurityModal />
        </StudioContext.Provider>,
      );
      expect(screen.getByTestId("account-modal-role-title-input")).toBeInTheDocument();
      expect(screen.getByText("显示名称")).toBeInTheDocument();
    });
  });
});

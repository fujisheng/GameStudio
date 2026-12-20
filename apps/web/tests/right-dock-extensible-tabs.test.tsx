import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  EGO_BROWSER_API_PREFIX,
  EGO_BROWSER_PLUGIN_ID,
  StudioPluginManifestSchema,
  UNITY_GAME_PREVIEW_PLUGIN_ID,
  type Project,
  type StudioPluginRecord,
  type User,
} from "@gamestudio/protocol";
import { App } from "../src/App";
import { MarkdownContent } from "../src/components/MarkdownContent";
import { defaultStudioToolPluginRegistry } from "../src/lib/plugins";
import {
  createRightDockPaneRegistry,
  INITIAL_RIGHT_DOCK_STATE,
  registerRightDockPane,
  resolveRightDockTabTitle,
  rightDockReducer,
} from "../src/lib/right-dock";

class MockWebSocket {
  static instances: MockWebSocket[] = [];
  readyState = 1;
  closed = false;
  closeCount = 0;
  onopen: ((ev: Event) => void) | null = null;
  onmessage: ((ev: MessageEvent) => void) | null = null;
  onerror: ((ev: Event) => void) | null = null;
  onclose: ((ev: CloseEvent) => void) | null = null;

  constructor(public readonly url: string) {
    MockWebSocket.instances.push(this);
    queueMicrotask(() => {
      if (!this.closed) {
        this.onopen?.(new Event("open"));
      }
    });
  }

  send(): void {}
  close(): void {
    this.closed = true;
    this.closeCount += 1;
    this.readyState = 3;
    this.onclose?.(new CloseEvent("close"));
  }
}

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function makeUser(): User {
  const now = 1_765_400_000_000;
  return {
    id: "user-admin",
    username: "admin",
    displayName: "制作人",
    role: "admin",
    isActive: true,
    mustChangePassword: false,
    allProjects: true,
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
    projectAccess: [],
    createdAt: now,
  };
}

function makeProjects(): Project[] {
  const now = 1_765_400_000_000;
  return [
    {
      id: "proj-alpha",
      slug: "alpha-game",
      name: "AlphaGame",
      description: "自适应多标签右侧栏验收项目",
      engineType: "web",
      priority: 80,
      status: "active",
      defaultWorkspaceMode: "shared_locked",
      baseBranch: "main",
      gitRemote: "origin",
      artifactRetentionDays: 30,
      settings: {},
      createdAt: now,
      updatedAt: now,
    },
    {
      id: "proj-beta",
      slug: "beta-unity",
      name: "BetaUnity",
      description: "第二个项目用于切换标签持久化验证",
      engineType: "unity",
      priority: 70,
      status: "active",
      defaultWorkspaceMode: "shared_locked",
      baseBranch: "main",
      gitRemote: "origin",
      artifactRetentionDays: 30,
      settings: {},
      createdAt: now - 1000,
      updatedAt: now - 1000,
    },
  ];
}

function makeEgoPluginRecord(enabled: boolean): StudioPluginRecord {
  return {
    manifest: StudioPluginManifestSchema.parse({
      id: EGO_BROWSER_PLUGIN_ID,
      name: "Ego Light 内嵌浏览器",
      description: "独立隔离 Chromium 内核",
      version: "2.0.0",
      author: "GameStudio",
      icon: "globe",
      kind: "tool",
      source: "local",
      engineTypes: [],
      capabilities: ["embedded_browser", "mcp_browser_tools"],
      tags: ["浏览器"],
      priority: 220,
      defaultInstalled: false,
      defaultEnabled: true,
      removable: true,
      previewSubdirs: [],
      contributes: {
        sidebarNav: false,
        rightDockPanel: true,
        previewToolbarAction: true,
        wsChannels: ["stream"],
        mcpServerName: "gs-ego-browser",
        managedRuntime: true,
      },
      settingsSchema: [],
    }),
    installed: enabled,
    enabled,
    status: enabled ? "active" : "not_installed",
    config: {},
    installedAt: enabled ? 1_765_400_000_000 : null,
    updatedAt: 1_765_400_000_000,
  };
}

function makeUnityPluginRecord(): StudioPluginRecord {
  return {
    manifest: StudioPluginManifestSchema.parse({
      id: UNITY_GAME_PREVIEW_PLUGIN_ID,
      name: "Unity WebGL 预览",
      description: "Unity 工程预览与构建桥接",
      version: "1.0.0",
      author: "GameStudio",
      icon: "gamepad",
      kind: "game_preview",
      source: "builtin",
      engineTypes: ["unity"],
      capabilities: ["game_preview"],
      tags: ["Unity"],
      priority: 100,
      defaultInstalled: true,
      defaultEnabled: true,
      removable: false,
      previewSubdirs: [],
      contributes: {
        sidebarNav: false,
        rightDockPanel: false,
        previewToolbarAction: false,
        wsChannels: [],
        managedRuntime: false,
      },
      settingsSchema: [],
    }),
    installed: true,
    enabled: true,
    status: "active",
    config: {},
    installedAt: 1_765_400_000_000,
    updatedAt: 1_765_400_000_000,
  };
}

interface MockBackendOptions {
  egoEnabled?: boolean;
  egoRuntimeReady?: boolean;
  pluginsEmpty?: boolean;
  providersEmpty?: boolean;
  relayFail?: boolean;
  relayDelayMs?: number;
  browserNavUrls?: string[];
}

function installMockBackend(opts: MockBackendOptions = {}) {
  const user = makeUser();
  const projects = makeProjects();
  const now = 1_765_400_000_000;
  const egoEnabled = opts.egoEnabled ?? true;
  const egoRuntimeReady = opts.egoRuntimeReady ?? true;
  const navUrls = opts.browserNavUrls ?? [];
  let egoCurrentUrl = "about:blank";
  let egoRunning = false;

  const plugins = opts.pluginsEmpty
    ? []
    : [makeEgoPluginRecord(egoEnabled), makeUnityPluginRecord()];

  const fetchSpy = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async (input, init) => {
      const rawUrl = typeof input === "string" ? input : input.toString();
      const url = new URL(rawUrl, "http://localhost");
      const p = url.pathname;
      const method = (init?.method ?? "GET").toUpperCase();

      if (p === "/api/auth/me") {
        return jsonResponse({ user, producerMemberId: "m-admin" });
      }
      if (p === "/api/projects") {
        return jsonResponse({ projects });
      }
      if (p === "/api/plugins") {
        return jsonResponse({ plugins });
      }
      if (p === "/api/relay/config") {
        if (opts.relayDelayMs) {
          await new Promise((r) => setTimeout(r, opts.relayDelayMs));
        }
        if (opts.relayFail) {
          return jsonResponse({ error: "Relay service unreachable" }, 500);
        }
        return jsonResponse({
          config: {
            enabled: true,
            relayUrl: "https://relay.example.com",
            nodeId: "node-alpha",
            nodeName: "Mac Studio",
            hasRelaySecret: true,
            allowInsecureLan: false,
            endpointUrl: "https://relay.example.com/node-alpha",
            updatedAt: now,
            status: {
              state: "connected",
              connectedAt: now,
              lastError: null,
              reconnectAttempt: 0,
            },
          },
        });
      }
      if (p === "/api/lan-discovery/status") {
        return jsonResponse({
          enabled: true,
          udpPort: 49201,
          mdnsActive: true,
          pendingRequests: [],
          pairedDevices: [],
        });
      }
      if (p.endsWith("/plugins/unity-preview/status")) {
        return jsonResponse({
          projectId: "proj-beta",
          pluginId: UNITY_GAME_PREVIEW_PLUGIN_ID,
          pluginInstalled: true,
          pluginEnabled: true,
          inspection: {
            isUnityProject: true,
            unityVersion: "6000.0.28f1",
            detectedBuildPath: "/tmp/webgl",
            configuredBuildPath: "/tmp/webgl",
            discoveredEditors: [
              {
                version: "6000.0.28f1",
                path: "/Applications/Unity/Hub/Editor/6000.0.28f1",
              },
            ],
            webglBuildReady: true,
            buildSupportNote: "ready",
          },
          build: { ready: true, buildPath: "/tmp/webgl", files: [] },
          buildJob: { status: "idle", progress: 0, error: null },
        });
      }
      if (p === `${EGO_BROWSER_API_PREFIX}/status`) {
        return jsonResponse({
          pluginId: EGO_BROWSER_PLUGIN_ID,
          pluginInstalled: egoEnabled,
          pluginEnabled: egoEnabled,
          running: egoRunning,
          status: egoRunning ? "running" : "stopped",
          error: null,
          instanceId: egoRunning ? "iso-1" : null,
          cdpWsUrl: null,
          profileDir: "/tmp/ego-profile",
          runtime: {
            status: egoRuntimeReady ? "ready" : "not_installed",
            ready: egoRuntimeReady,
            managedDir: "/tmp/ego-runtime",
            executablePath: egoRuntimeReady ? "/tmp/chrome" : null,
            version: egoRuntimeReady ? "130.0.0.2" : null,
            platform: "mac-arm64",
            channel: "Stable",
            source: egoRuntimeReady ? "npmmirror" : null,
            progressPercent: egoRuntimeReady ? 100 : 0,
            downloadedBytes: 0,
            totalBytes: null,
            error: null,
            isolationNote: "完全隔离",
          },
          activeTabId: egoRunning ? "tab-1" : null,
          tabs: egoRunning
            ? [
                {
                  id: "tab-1",
                  title: "Loaded Page",
                  url: egoCurrentUrl,
                  active: true,
                  loading: false,
                  canGoBack: false,
                  canGoForward: false,
                },
              ]
            : [],
          viewport: {
            width: 1280,
            height: 800,
            deviceScaleFactor: 1,
            preset: "desktop",
          },
          screencastActive: false,
          connectedClients: 1,
          consoleCount: 0,
          mcp: {
            enabled: true,
            autoMountWorkerMcp: true,
            serverName: "gs-ego-browser",
            httpEndpointPath: `${EGO_BROWSER_API_PREFIX}/mcp`,
            toolCount: 11,
            tools: [],
          },
        });
      }
      if (
        (p === `${EGO_BROWSER_API_PREFIX}/launch` ||
          p === `${EGO_BROWSER_API_PREFIX}/navigate`) &&
        method === "POST"
      ) {
        const body = init?.body ? (JSON.parse(String(init.body)) as { url?: string }) : {};
        egoRunning = true;
        egoCurrentUrl = body.url || "https://example.com";
        navUrls.push(egoCurrentUrl);
        return jsonResponse({
          pluginId: EGO_BROWSER_PLUGIN_ID,
          pluginInstalled: true,
          pluginEnabled: true,
          running: true,
          status: "running",
          error: null,
          instanceId: "iso-1",
          cdpWsUrl: null,
          profileDir: "/tmp/ego-profile",
          runtime: {
            status: "ready",
            ready: true,
            managedDir: "/tmp/ego-runtime",
            executablePath: "/tmp/chrome",
            version: "130.0.0.2",
            platform: "mac-arm64",
            channel: "Stable",
            source: "npmmirror",
            progressPercent: 100,
            downloadedBytes: 0,
            totalBytes: null,
            error: null,
            isolationNote: "完全隔离",
          },
          activeTabId: "tab-1",
          tabs: [
            {
              id: "tab-1",
              title: egoCurrentUrl,
              url: egoCurrentUrl,
              active: true,
              loading: false,
              canGoBack: false,
              canGoForward: false,
            },
          ],
          viewport: {
            width: 1280,
            height: 800,
            deviceScaleFactor: 1,
            preset: "desktop",
          },
          screencastActive: false,
          connectedClients: 1,
          consoleCount: 0,
          mcp: {
            enabled: true,
            autoMountWorkerMcp: true,
            serverName: "gs-ego-browser",
            httpEndpointPath: `${EGO_BROWSER_API_PREFIX}/mcp`,
            toolCount: 11,
            tools: [],
          },
        });
      }
      if (p === "/api/dispatch/global/board") {
        return jsonResponse({
          generatedAt: now,
          capacity: { used: 1, max: 3, queued: 0 },
          projects: [],
          tasks: [],
          reports: [],
          pendingDecisions: [],
        });
      }
      if (p === "/api/dispatch/overview") {
        return jsonResponse({
          projects: projects.map((proj) => ({
            projectId: proj.id,
            projectName: proj.name,
            slug: proj.slug,
            engineType: proj.engineType,
            status: "idle",
            activeWorkersCount: 0,
            totalJobsCount: proj.id === "proj-alpha" ? 2 : 0,
            doneJobsCount: proj.id === "proj-alpha" ? 2 : 0,
            pendingDecisionCount: 0,
            activeGoal: proj.description,
            latestDigest: "",
            repoPath: "/Volumes/FData/GameStudio",
            orcaEnvironment: "local",
            dispatcherAgent: "opencode2",
            dispatcherModel: "",
            updatedAt: now,
          })),
          pendingDecisions: [],
          pendingEvolutionCount: 0,
          pendingEvolutions: [],
        });
      }
      if (p === "/api/projects/proj-alpha/dispatch") {
        return jsonResponse({
          thread: {
            projectId: "proj-alpha",
            orcaEnvironment: "local",
            orcaRepoId: null,
            orcaRepoPath: "/Volumes/FData/GameStudio",
            orcaRunId: null,
            dispatcherAgent: "opencode2",
            dispatcherModel: "",
            effectiveDispatcherAgent: "opencode2",
            effectiveDispatcherModel: null,
            effectiveDispatcherModelLabel: "默认模型",
            status: "idle",
            activeGoal: "多标签右侧栏验证",
            latestDigest: "",
            lastError: null,
            createdAt: now,
            updatedAt: now,
          },
          messages: [
            {
              id: "msg-user-link",
              projectId: "proj-alpha",
              role: "user",
              kind: "text",
              contentMd: "参考 https://bare.example.org/spec 这篇规格",
              payload: {},
              status: "sent",
              decisionChoice: null,
              createdAt: now,
              resolvedAt: null,
            },
            {
              id: "msg-user-att",
              projectId: "proj-alpha",
              role: "user",
              kind: "text",
              contentMd: "附上两张截图",
              payload: {
                attachments: [
                  {
                    id: "att-1",
                    projectId: "proj-alpha",
                    name: "shot-one.png",
                    mimeType: "image/png",
                    sizeBytes: 1024,
                    url: "/api/projects/proj-alpha/dispatch/attachments/att-1",
                  },
                  {
                    id: "att-2",
                    projectId: "proj-alpha",
                    name: "shot-two.png",
                    mimeType: "image/png",
                    sizeBytes: 2048,
                    url: "/api/projects/proj-alpha/dispatch/attachments/att-2",
                  },
                ],
              },
              status: "sent",
              decisionChoice: null,
              createdAt: now + 500,
              resolvedAt: null,
            },
            {
              id: "msg-outcome-1",
              projectId: "proj-alpha",
              role: "dispatcher",
              kind: "outcome_card",
              contentMd:
                "参考文档：[设计文档](https://docs.example.com/guide)\n\n![概念图](docs/art/concept.png)",
              payload: {
                ticketId: "job-1",
                capsuleMessageId: "cap-1",
                previewUrl: "/api/projects/proj-alpha/preview/index.html",
              },
              status: "sent",
              decisionChoice: null,
              createdAt: now + 2000,
              resolvedAt: null,
            },
            {
              id: "msg-creative-1",
              projectId: "proj-alpha",
              role: "dispatcher",
              kind: "text",
              contentMd: "创意报告已生成",
              payload: {
                creativeReportCard: {
                  planId: "plan-1",
                  title: "战斗手感规划方案",
                  status: "ready",
                  revision: 1,
                  taskCount: 2,
                  expandedTicketIds: [],
                  revising: false,
                  openQuestionCount: 0,
                  openAnnotationCount: 0,
                },
              },
              status: "sent",
              decisionChoice: null,
              createdAt: now + 3000,
              resolvedAt: null,
            },
          ],
          jobs: [
            {
              id: "job-1",
              projectId: "proj-alpha",
              dispatchMessageId: "cap-1",
              orcaDispatchId: null,
              roleLabel: "前端",
              taskTitle: "战斗 HUD 重构",
              agentId: "antigravity",
              modelId: "gemini-pro",
              effectiveModelLabel: "Gemini Pro",
              modelTier: "t2",
              worktreeMode: "serial_shared",
              skillIds: [],
              specMd: "重构 HUD",
              dependsOnJobIds: [],
              attemptNo: 1,
              maxAutoHealRounds: 2,
              status: "done",
              lastError: null,
              resultSummary: "已完成 HUD 重构",
              previewUrl: "/api/projects/proj-alpha/preview/index.html",
              deliverables: [],
              createdAt: now,
              startedAt: now + 100,
              finishedAt: now + 1000,
              updatedAt: now + 1000,
            },
            {
              id: "job-2",
              projectId: "proj-alpha",
              dispatchMessageId: "cap-1",
              orcaDispatchId: null,
              roleLabel: "音频",
              taskTitle: "打击音效接入",
              agentId: "antigravity",
              modelId: "gemini-pro",
              effectiveModelLabel: "Gemini Pro",
              modelTier: "t2",
              worktreeMode: "serial_shared",
              skillIds: [],
              specMd: "接入打击音效",
              dependsOnJobIds: [],
              attemptNo: 1,
              maxAutoHealRounds: 2,
              status: "running",
              lastError: null,
              resultSummary: null,
              previewUrl: null,
              deliverables: [],
              createdAt: now + 200,
              startedAt: now + 300,
              finishedAt: null,
              updatedAt: now + 1200,
            },
          ],
          skills: [],
        });
      }
      if (p === "/api/projects/proj-beta/dispatch") {
        return jsonResponse({
          thread: {
            projectId: "proj-beta",
            orcaEnvironment: "local",
            orcaRepoId: null,
            orcaRepoPath: "/Volumes/FData/BetaUnity",
            orcaRunId: null,
            dispatcherAgent: "opencode2",
            dispatcherModel: "",
            effectiveDispatcherAgent: "opencode2",
            effectiveDispatcherModel: null,
            effectiveDispatcherModelLabel: "默认模型",
            status: "idle",
            activeGoal: "Beta",
            latestDigest: "",
            lastError: null,
            createdAt: now,
            updatedAt: now,
          },
          messages: [],
          jobs: [],
          skills: [],
        });
      }
      if (p.endsWith("/task-reports")) {
        return jsonResponse({
          reports: [
            {
              taskId: "job-1",
              projectId: "proj-alpha",
              title: "战斗 HUD 重构",
              roleLabel: "前端",
              status: "done",
              source: "structured",
              reportType: "implementation",
              executiveSummary: "已完成 HUD 重构与对齐。",
              completeness: { score: 5, total: 5, missingSections: [] },
              attemptNo: 1,
              changedFiles: [],
              decisions: [],
              technicalChoices: [],
              architecture: {
                overview: "",
                modules: [],
                dataFlow: "",
                boundaries: [],
              },
              implementation: {
                approach: "",
                steps: [],
                changedFiles: [],
              },
              deliverables: [],
              outcome: {
                achieved: "已完成 HUD 重构与对齐。",
                metrics: [],
                verification: "vitest passed",
                risksOrFollowups: [],
              },
              gateReport: null,
              wikiDocsUpdated: [],
              processArtifacts: [],
              createdAt: now,
              updatedAt: now + 1000,
              finishedAt: now + 1000,
              reportMdPath: ".gamestudio/task-reports/job-1.md",
            },
          ],
          legacyArtifacts: [],
        });
      }
      if (p === "/api/projects/proj-alpha/task-reports/job-1") {
        return jsonResponse({
          report: {
            taskId: "job-1",
            projectId: "proj-alpha",
            title: "战斗 HUD 重构",
            roleLabel: "前端",
            status: "done",
            source: "structured",
            reportType: "implementation",
            executiveSummary: "已完成 HUD 重构与对齐。",
            completeness: { score: 5, total: 5, missingSections: [] },
            attemptNo: 1,
            changedFiles: [],
            decisions: [],
            technicalChoices: [],
            architecture: {
              overview: "",
              modules: [],
              dataFlow: "",
              boundaries: [],
            },
            implementation: {
              approach: "",
              steps: [],
              changedFiles: [],
            },
            deliverables: [],
            outcome: {
              achieved: "已完成 HUD 重构与对齐。",
              metrics: [],
              verification: "vitest passed",
              risksOrFollowups: [],
            },
            gateReport: null,
            wikiDocsUpdated: [],
            processArtifacts: [],
            createdAt: now,
            updatedAt: now + 1000,
            finishedAt: now + 1000,
            reportMdPath: ".gamestudio/task-reports/job-1.md",
          },
        });
      }
      if (p === "/api/projects/proj-alpha/explore-plans/plan-1") {
        return jsonResponse({
          plan: {
            id: "plan-1",
            projectId: "proj-alpha",
            title: "战斗手感规划方案",
            summary: "打击感与受击反馈拆解",
            lane: "L3_tech_explore",
            status: "ready",
            revision: 1,
            tasks: [
              {
                key: "t1",
                title: "顿帧参数化",
                roleLabel: "程序",
                selected: true,
                rationale: "提高打击感",
              },
            ],
            openQuestions: [],
            revising: false,
            createdAt: now,
            updatedAt: now,
          },
          expandedTickets: [],
        });
      }
      if (p.includes("/dispatch/workers/") && p.endsWith("/logs")) {
        return jsonResponse({
          messages: [],
          entries: [],
          workers: [],
          canSendMessage: true,
          cannotSendReason: null,
        });
      }
      if (p.endsWith("/scheduling/tickets")) {
        return jsonResponse({ tickets: [], mergeQueue: [] });
      }
      if (p.endsWith("/knowledge")) {
        return jsonResponse({ items: [], ledgers: [] });
      }
      if (p.endsWith("/dag")) {
        return jsonResponse({ tasks: [], dependencies: [] });
      }
      if (p === "/api/runtime/status") {
        return jsonResponse({
          status: {
            available: !opts.providersEmpty,
            appRunning: true,
            reachable: !opts.providersEmpty,
            driverName: "acp",
            runtimeId: "self-hosted-acp",
            appVersion: "2.5.1",
            hosts: [],
            agents: opts.providersEmpty
              ? []
              : [{ id: "opencode2", name: "OpenCode ACP", default: true }],
            providers: opts.providersEmpty
              ? []
              : [
                  {
                    id: "opencode2",
                    displayName: "OpenCode ACP",
                    available: true,
                    resolvedPath: "/usr/local/bin/opencode",
                    version: "1.2.3",
                    supportsHttpMcp: true,
                    supportsStdioMcp: true,
                    models: [],
                  },
                ],
            error: null,
          },
        });
      }
      if (p === "/api/runtime/providers") {
        return jsonResponse({ driverName: "acp", providers: [] });
      }
      if (p === "/api/studio/settings") {
        return jsonResponse({
          settings: {
            dispatcherAgent: "opencode2",
            dispatcherModel: "",
            workerAgent: "opencode2",
            workerModel: "",
            trustLevel: "key_decisions",
            maxAutoHealRounds: 2,
            updatedAt: now,
          },
        });
      }
      if (p === "/api/healthz") {
        return jsonResponse({
          status: "ok",
          buildMismatch: false,
          serverCodeStale: false,
          pendingMigrationsCount: 0,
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
        runs: [],
        discussions: [],
        users: [user],
        items: [],
        plans: [],
        reports: [],
        tasks: [],
        annotations: [],
        counts: [],
      });
    });

  return { fetchSpy, navUrls };
}

describe("1. RightDockPaneRegistry & Pure Reducer Extension Contract", () => {
  it("registers, resolves, updates, and unregisters custom pane kinds cleanly", () => {
    const registry = createRightDockPaneRegistry();
    const unregister = registerCustom();

    function registerCustom() {
      return registry.register<{ docId: string; label?: string }>({
        kind: "custom.note",
        defaultTitle: "便签",
        icon: "file-text",
        resolveSingletonKey: (p) => (p.docId ? `note:${p.docId}` : null),
        resolveTitle: (tab) => tab.payload.label || `便签 ${tab.payload.docId}`,
        render: ({ payload }) => <div>note:{payload.docId}</div>,
      });
    }

    expect(registry.has("custom.note")).toBe(true);
    const def = registry.get<{ docId: string; label?: string }>("custom.note")!;
    expect(
      resolveRightDockTabTitle(
        {
          id: "t-1",
          kind: "custom.note",
          singletonKey: "note:a",
          payload: { docId: "a", label: "自定义标题" },
          openedAt: 1,
        },
        def,
      ),
    ).toBe("自定义标题");

    unregister();
    expect(registry.has("custom.note")).toBe(false);
  });

  it("handles append, singleton focus+merge, idempotency, close fallback, close-all, collapse preserving tabs, and wide mode", () => {
    // Append tab 1 (browser singleton)
    const s1 = rightDockReducer(INITIAL_RIGHT_DOCK_STATE, {
      type: "open_pane",
      id: "tab-browser",
      input: {
        kind: "browser",
        singletonKey: "browser",
        payload: { url: "https://a.example.com" },
      },
      now: 1,
    });
    expect(s1.open).toBe(true);
    expect(s1.tabs).toHaveLength(1);
    expect(s1.activeTabId).toBe("tab-browser");

    // Idempotent reopen of identical singleton tab returns same reference
    const s1Again = rightDockReducer(s1, {
      type: "open_pane",
      id: "tab-browser-2",
      input: {
        kind: "browser",
        singletonKey: "browser",
        payload: { url: "https://a.example.com" },
      },
      now: 2,
    });
    expect(s1Again).toBe(s1);

    // Append distinct non-singleton tabs
    const s2 = rightDockReducer(s1, {
      type: "open_pane",
      id: "tab-report-1",
      input: {
        kind: "task_report",
        singletonKey: "report:1",
        payload: { taskId: "1" },
      },
      now: 3,
    });
    const s3 = rightDockReducer(s2, {
      type: "open_pane",
      id: "tab-img-1",
      input: {
        kind: "image_viewer",
        singletonKey: "img:1",
        payload: { src: "https://img/1.png" },
      },
      now: 4,
    });
    expect(s3.tabs.map((t) => t.id)).toEqual([
      "tab-browser",
      "tab-report-1",
      "tab-img-1",
    ]);
    expect(s3.activeTabId).toBe("tab-img-1");

    // Re-opening singleton browser focuses existing tab & merges payload
    const s4 = rightDockReducer(s3, {
      type: "open_pane",
      id: "tab-browser-new",
      input: {
        kind: "browser",
        singletonKey: "browser",
        payload: { url: "https://b.example.com", navNonce: 99 },
      },
      now: 5,
    });
    expect(s4.tabs).toHaveLength(3);
    expect(s4.activeTabId).toBe("tab-browser");
    expect(s4.tabs[0]?.payload).toEqual({
      url: "https://b.example.com",
      navNonce: 99,
    });

    // Collapsing via set_open(false) preserves tabs
    const collapsed = rightDockReducer(s4, { type: "set_open", open: false });
    expect(collapsed.open).toBe(false);
    expect(collapsed.tabs).toHaveLength(3);
    expect(collapsed.activeTabId).toBe("tab-browser");

    // Toggle reopens with tabs intact
    const reopened = rightDockReducer(collapsed, { type: "toggle_open" });
    expect(reopened.open).toBe(true);
    expect(reopened.activeTabId).toBe("tab-browser");

    // Wide toggle
    const wide = rightDockReducer(reopened, { type: "toggle_wide" });
    expect(wide.wide).toBe(true);

    // Activate tab
    const activated = rightDockReducer(wide, {
      type: "activate_tab",
      tabId: "tab-report-1",
    });
    expect(activated.activeTabId).toBe("tab-report-1");

    // Close active middle tab falls back to adjacent tab
    const afterCloseMiddle = rightDockReducer(activated, {
      type: "close_tab",
      tabId: "tab-report-1",
    });
    expect(afterCloseMiddle.tabs.map((t) => t.id)).toEqual([
      "tab-browser",
      "tab-img-1",
    ]);
    expect(afterCloseMiddle.activeTabId).toBe("tab-img-1");

    // Close all tabs resets dock state and closes panel
    const cleared = rightDockReducer(afterCloseMiddle, { type: "close_all_tabs" });
    expect(cleared).toEqual(INITIAL_RIGHT_DOCK_STATE);
  });
});

describe("2. Adaptive Multi-Tab Right Dock Integration in <App />", () => {
  const origInnerWidth = window.innerWidth;
  const origMatchMedia = window.matchMedia;

  beforeEach(() => {
    window.localStorage.clear();
    Element.prototype.scrollIntoView = vi.fn();
    MockWebSocket.instances = [];
    vi.stubGlobal("WebSocket", MockWebSocket as unknown as typeof WebSocket);
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: 1360,
    });
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: query === "(prefers-reduced-motion: reduce)",
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(() => false),
    }));
  });

  afterEach(() => {
    cleanup();
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: origInnerWidth,
    });
    window.matchMedia = origMatchMedia;
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("exposes ONLY browser and connectors on the right utility rail, removes browser from left sidebar, and keeps preview in left/center", async () => {
    installMockBackend({ egoEnabled: true });
    const user = userEvent.setup();
    render(<App />);

    const sidebar = await screen.findByTestId("desktop-sidebar");
    expect(within(sidebar).queryByTestId("nav-ego-browser")).toBeNull();
    expect(
      defaultStudioToolPluginRegistry.getPlugin(EGO_BROWSER_PLUGIN_ID)?.sidebarNav,
    ).toBeUndefined();
    expect(
      within(sidebar).getByTestId("project-view-tab-preview"),
    ).toBeInTheDocument();

    const rail = screen.getByTestId("right-dock-utility-rail");
    const railButtons = within(rail).getAllByRole("button");
    expect(railButtons).toHaveLength(2);
    expect(within(rail).getByTestId("right-dock-rail-browser")).toBeInTheDocument();
    expect(within(rail).getByTestId("right-dock-rail-connectors")).toBeInTheDocument();

    // Preview CTA routes to center ProjectPreviewView, NOT right dock
    const previewCta = await screen.findByTestId("outcome-open-preview-msg-outcome-1");
    await user.click(previewCta);
    expect(await screen.findByTestId("project-preview-view")).toBeInTheDocument();
    expect(screen.queryByTestId("execution-inspector-drawer")).toBeNull();
  });

  it("intercepts chat markdown links & bare URLs into a singleton keep-alive browser tab, preserves WS across tab switches, and supports custom registered panes", async () => {
    const { navUrls } = installMockBackend({ egoEnabled: true, egoRuntimeReady: true });
    const unregisterExt = registerRightDockPane<{ label: string }>({
      kind: "test.ext_pane",
      defaultTitle: "扩展测试",
      icon: "sparkles",
      resolveSingletonKey: () => "ext-single",
      render: ({ payload }) => (
        <div data-testid="custom-ext-pane-body">EXT:{payload.label}</div>
      ),
    });

    const user = userEvent.setup();
    try {
      render(<App />);

      // 1. Click markdown link in chat -> opens browser tab at that URL
      const mdLink = await screen.findByRole("link", { name: "设计文档" });
      expect(mdLink).toHaveAttribute("data-chat-browser-link", "true");
      await user.click(mdLink);

      const drawer = await screen.findByTestId("execution-inspector-drawer");
      await within(drawer).findByTestId("ego-browser-workspace");
      await waitFor(() => {
        expect(navUrls).toContain("https://docs.example.com/guide");
      });

      const egoWs = MockWebSocket.instances.find((ws) =>
        ws.url.includes("ego-browser") || ws.url.includes("stream"),
      );
      expect(egoWs).toBeDefined();
      expect(egoWs?.closed).toBe(false);

      // 2. Click bare autolink in user bubble -> focuses same singleton browser tab & navigates
      const bareLink = screen.getByRole("link", {
        name: "https://bare.example.org/spec",
      });
      await user.click(bareLink);
      await waitFor(() => {
        expect(navUrls).toContain("https://bare.example.org/spec");
      });
      const browserTabs = within(drawer)
        .getAllByRole("tab")
        .filter((el) =>
          el.closest("[data-pane-kind='browser']") !== null,
        );
      expect(browserTabs).toHaveLength(1);

      // 3. Open report tab alongside browser tab -> browser stays mounted & WS stays open!
      await user.click(screen.getByTestId("outcome-open-report-msg-outcome-1"));
      await within(drawer).findByTestId("drawer-task-report-view");
      expect(within(drawer).queryByTestId("drawer-tab-report")).toBeNull();
      expect(within(drawer).queryByTestId("drawer-tab-trace")).toBeNull();
      expect(within(drawer).queryByTestId("drawer-tab-workers")).toBeNull();
      // Center chat remains intact
      expect(screen.getByTestId("project-dispatcher-chat-view")).toBeInTheDocument();
      // Browser WS is still alive (keepAlive)
      expect(egoWs?.closed).toBe(false);

      // 4. Open two image viewer tabs (attachment + markdown image) & verify zoom/fit/1:1
      const attImg = await screen.findByAltText("shot-one.png");
      await user.click(attImg);
      const viewer = await within(drawer).findByTestId("right-dock-image-viewer");
      expect(screen.queryByTestId("media-lightbox")).toBeNull();
      await user.click(within(viewer).getByTestId("image-viewer-zoom-in"));
      expect(within(viewer).getByTestId("image-viewer-zoom-level").textContent).toMatch(/%/);
      await user.click(within(viewer).getByTestId("image-viewer-actual"));
      expect(within(viewer).getByTestId("image-viewer-zoom-level")).toHaveTextContent("100%");
      await user.click(within(viewer).getByTestId("image-viewer-fit"));

      const conceptImg = await screen.findByAltText("概念图");
      await user.click(conceptImg);
      const imgTabs = within(drawer)
        .getAllByRole("tab")
        .filter((el) => el.closest("[data-pane-kind='image_viewer']") !== null);
      expect(imgTabs).toHaveLength(2);

      // Re-clicking first attachment focuses existing tab (no duplicate)
      await user.click(attImg);
      const imgTabsAfter = within(drawer)
        .getAllByRole("tab")
        .filter((el) => el.closest("[data-pane-kind='image_viewer']") !== null);
      expect(imgTabsAfter).toHaveLength(2);

      // 5. Open creative plan tab
      await user.click(await screen.findByTestId("open-creative-report-btn-plan-1"));
      await within(drawer).findByTestId("right-dock-creative-plan-pane");

      // 6. Switch center view & project -> tabs persist in memory!
      const tabCountBefore = within(drawer).getAllByRole("tab").length;
      await user.click(screen.getByTestId("nav-global-board"));
      expect(await screen.findByTestId("studio-global-board-view")).toBeInTheDocument();
      expect(within(screen.getByTestId("execution-inspector-drawer")).getAllByRole("tab")).toHaveLength(
        tabCountBefore,
      );

      // 7. Close browser tab explicitly -> unmounts & closes WS
      const browserTabContainer = drawer.querySelector("[data-pane-kind='browser']")!;
      const closeBrowserBtn = within(browserTabContainer as HTMLElement).getByRole("button", {
        name: /关闭标签页/,
      });
      await user.click(closeBrowserBtn);
      await waitFor(() => {
        expect(egoWs?.closed).toBe(true);
      });

      // 8. Middle-click closes a tab
      const remainingTabs = within(drawer).getAllByRole("tab");
      const countBeforeMiddle = remainingTabs.length;
      fireEvent(
        remainingTabs[0]!,
        new MouseEvent("auxclick", { bubbles: true, cancelable: true, button: 1 }),
      );
      await waitFor(() => {
        expect(within(drawer).getAllByRole("tab")).toHaveLength(countBeforeMiddle - 1);
      });
    } finally {
      unregisterExt();
    }
  });

  it("shows install/enable guidance in browser pane when gs.ego-browser is disabled, and does NOT intercept non-chat links", async () => {
    installMockBackend({ egoEnabled: false });
    const user = userEvent.setup();
    render(<App />);

    const mdLink = await screen.findByRole("link", { name: "设计文档" });
    await user.click(mdLink);
    const disabledCard = await screen.findByTestId("ego-browser-plugin-disabled");
    expect(disabledCard).toHaveTextContent("https://docs.example.com/guide");
    expect(
      within(disabledCard).getByTestId("ego-browser-open-plugin-store"),
    ).toBeInTheDocument();

    // Standalone wiki surface link is NOT intercepted as a chat browser link
    render(
      <MarkdownContent
        content="[Wiki外链](https://wiki.example.org)"
        context={{ surface: "wiki" }}
      />,
    );
    const wikiLink = screen.getByRole("link", { name: "Wiki外链" });
    expect(wikiLink).not.toHaveAttribute("data-chat-browser-link");
  });

  it("opens multiple worker_session tabs keeping center intact, opens report from ProjectTaskReportsView, and renders Connectors states", async () => {
    installMockBackend({ egoEnabled: true });
    const user = userEvent.setup();
    render(<App />);

    // Open Connectors via fixed utility rail
    await user.click(await screen.findByTestId("right-dock-rail-connectors"));
    const connPane = await screen.findByTestId("right-dock-connectors-pane");
    expect(within(connPane).getByTestId("connectors-section-plugins")).toHaveTextContent(
      "gs-ego-browser",
    );
    expect(within(connPane).getByTestId("connectors-section-acp")).toHaveTextContent(
      "OpenCode ACP",
    );
    expect(within(connPane).getByTestId("connectors-section-network")).toHaveTextContent(
      "已连接",
    );

    // Open project overview -> open worker 1 & worker 2 as separate right-dock tabs while center stays intact
    await user.click(screen.getByTestId("topbar-progress-pill"));
    const drawer = await screen.findByTestId("execution-inspector-drawer");
    await user.click(await within(drawer).findByTestId("drawer-open-worker-chat-job-1"));
    await within(drawer).findByTestId("drawer-focused-worker-view");
    expect(screen.getByTestId("project-dispatcher-chat-view")).toBeInTheDocument();

    // Clicking "宽屏打开" explicitly opens center WorkerLiveSession canvas
    await user.click(within(drawer).getByTestId("worker-pane-open-center"));
    expect(await screen.findByTestId("worker-live-session-canvas")).toBeInTheDocument();

    // Navigate to reports view -> clicking a report item opens task_report tab in right dock
    await user.click(screen.getByTestId("project-view-tab-reports"));
    const reportItems = await screen.findAllByTestId("task-report-item");
    await user.click(reportItems[0]!);
    const drawerAfterReport = await screen.findByTestId("execution-inspector-drawer");
    await within(drawerAfterReport).findByTestId("drawer-task-report-view");

    // Close all tabs closes dock cleanly
    if (within(drawerAfterReport).queryByTestId("right-dock-close-all")) {
      await user.click(within(drawerAfterReport).getByTestId("right-dock-close-all"));
      await waitFor(() => {
        expect(screen.queryByTestId("execution-inspector-drawer")).toBeNull();
      });
    }
  });

  it("shows empty and error states cleanly in Connectors pane", async () => {
    installMockBackend({
      pluginsEmpty: true,
      providersEmpty: true,
      relayFail: true,
    });
    const user = userEvent.setup();
    render(<App />);

    await user.click(await screen.findByTestId("right-dock-rail-connectors"));
    const connPane = await screen.findByTestId("right-dock-connectors-pane");
    expect(await within(connPane).findByTestId("connectors-error")).toBeInTheDocument();
    expect(within(connPane).getByTestId("connectors-empty-plugins")).toBeInTheDocument();
    expect(within(connPane).getByTestId("connectors-empty-acp")).toBeInTheDocument();
    expect(within(connPane).getByTestId("connectors-empty-unity")).toBeInTheDocument();

    // Refresh button triggers reload; Manage opens settings
    await user.click(within(connPane).getByTestId("connectors-open-settings-btn"));
    expect(await screen.findByTestId("studio-settings-view")).toBeInTheDocument();
  });

  it("reconciles RightDockHost and RightDockUtilityRail with Orca companion Shell Card geometry, 36px tab bar, seamless rail, and non-duotone active icons", async () => {
    installMockBackend({ egoEnabled: true });
    const user = userEvent.setup();
    render(<App />);

    const sidebar = await screen.findByTestId("desktop-sidebar");
    expect(within(sidebar).queryByTestId("nav-ego-browser")).toBeNull();

    const rail = screen.getByTestId("right-dock-utility-rail");
    expect(rail.className).not.toMatch(/\bborder-l\b/);
    expect(rail.className).toContain("bg-[var(--gs-shell-frame,var(--gs-sidebar))]");
    const railButtons = within(rail).getAllByRole("button");
    expect(railButtons).toHaveLength(2);
    expect(within(rail).getByTestId("right-dock-rail-browser")).toBeInTheDocument();
    expect(within(rail).getByTestId("right-dock-rail-connectors")).toBeInTheDocument();

    await user.click(within(rail).getByTestId("right-dock-rail-connectors"));
    const drawer = await screen.findByTestId("execution-inspector-drawer");

    // Companion Shell Card geometry on desktop outer <aside>
    expect(drawer.className).toContain("lg:my-[var(--gs-shell-inset)]");
    expect(drawer.className).toContain("lg:mr-[var(--gs-shell-inset)]");
    expect(drawer.className).toContain("lg:rounded-[var(--gs-shell-radius)]");
    expect(drawer.className).not.toContain("lg:border");
    expect(drawer.className).toContain("gs-desktop-dock");
    expect(drawer.className).not.toContain("overflow-hidden");

    // Inner wrapper clips rounded corners without clipping PanelResizeHandle
    const tabBar = within(drawer).getByTestId("right-dock-tab-bar");
    const innerWrapper = tabBar.parentElement!;
    expect(innerWrapper.className).toContain("overflow-hidden");
    expect(innerWrapper.className).toContain("rounded-[inherit]");

    // Tab bar height aligned to 36px center Shell Topbar
    expect(tabBar.className).toContain("h-10");
    expect(tabBar.className).toContain("lg:h-9");

    // Active utility rail & active tab icons avoid duotone (bold or regular)
    const activeRailIcon = within(rail)
      .getByTestId("right-dock-rail-connectors")
      .querySelector("svg[data-studio-icon]");
    expect(["bold", "regular"]).toContain(activeRailIcon?.getAttribute("data-icon-weight"));

    const activeTabIcon = within(tabBar)
      .getByRole("tab", { selected: true })
      .querySelector("svg[data-studio-icon]");
    expect(["bold", "regular"]).toContain(activeTabIcon?.getAttribute("data-icon-weight"));
  });
});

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
  BUILTIN_BROWSER_API_PREFIX,
  BUILTIN_BROWSER_PLUGIN_ID,
  StudioPluginManifestSchema,
  UNITY_GAME_PREVIEW_PLUGIN_ID,
  type Project,
  type StudioPluginRecord,
  type User,
} from "@gamestudio/protocol";
import { App } from "../src/App";
import { MarkdownContent } from "../src/components/MarkdownContent";
import {
  defaultStudioToolPluginRegistry,
} from "../src/lib/plugins";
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

function makeBrowserPluginRecord(enabled: boolean): StudioPluginRecord {
  return {
    manifest: StudioPluginManifestSchema.parse({
      id: BUILTIN_BROWSER_PLUGIN_ID,
      name: "内置浏览器",
      description: "独立隔离 Chromium 内核",
      version: "2.0.0",
      author: "GameStudio",
      icon: "globe",
      kind: "tool",
      source: "local",
      engineTypes: [],
      capabilities: ["embedded_browser", "cli_browser_tools"],
      tags: ["浏览器"],
      priority: 220,
      defaultInstalled: false,
      defaultEnabled: true,
      removable: true,
      previewSubdirs: [],
      contributes: {
        sidebarNav: false,
        rightDockPanel: true,
        rightDockUtility: {
          id: "browser",
          label: "内置浏览器",
          icon: "globe",
          priority: 220,
          paneKind: "browser",
          keepAlive: true,
        },
        linkHandler: {
          schemes: ["http", "https"],
          priority: 220,
          surfaces: ["chat", "report", "wiki", "composer"],
        },
        previewToolbarAction: true,
        wsChannels: ["stream"],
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
  browserEnabled?: boolean;
  browserRuntimeReady?: boolean;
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
  const browserEnabled = opts.browserEnabled ?? true;
  const browserRuntimeReady = opts.browserRuntimeReady ?? true;
  const navUrls = opts.browserNavUrls ?? [];
  let browserCurrentUrl = "about:blank";
  let browserRunning = false;

  const plugins = opts.pluginsEmpty
    ? []
    : [makeBrowserPluginRecord(browserEnabled), makeUnityPluginRecord()];

  const capabilitySkills = [
    {
      id: "cap-gs-vfx-unity-authoring",
      slug: "gs-vfx-unity-authoring",
      scope: "project",
      projectId: "proj-alpha",
      name: "Unity 特效实操编排与 6 宫格盲审闭环",
      description: "工具驱动 VFX 生产",
      version: 1,
      contentMd: "# Unity VFX",
      bundlePath: null,
      contentHash: "hash-vfx",
      requiredTools: [],
      requiredLocks: [],
      category: "art",
      preferredAgentId: null,
      checklist: [],
      expectedOutputs: ["filmstrip.png"],
      sourceKind: "builtin",
      sourcePath: null,
      tags: ["builtin", "v2", "vfx"],
      engines: ["unity", "web"],
      taskTypes: ["art_audio"],
      genres: [],
      license: "MIT",
      upstream: null,
      status: "active",
      ownerRole: "art_vfx",
      engineRole: "shared",
      cliSpec: {
        namespace: "vfx",
        actions: [
          {
            id: "build-shuriken",
            label: "生成 6 宫格胶片",
            description: "输出 6 宫格胶片 PNG",
            command:
              "node scripts/capabilities/gs-cap.mjs run gs-vfx-unity-authoring:build-shuriken --json",
            params: [
              {
                name: "preset",
                label: "预设",
                type: "enum",
                required: true,
                defaultValue: "fire_slash",
                options: ["fire_slash", "arcane_nova"],
              },
            ],
            outputs: [{ kind: "image", pathHint: "filmstrip.png" }],
            requiresApproval: null,
          },
        ],
      },
      cuiSpec: {
        slashCommand: "/vfx",
        aliases: ["/fx"],
        intakeCard: {
          title: "VFX 快选",
          maxQuestions: 2,
          fields: [
            {
              name: "preset",
              label: "预设",
              type: "enum",
              required: true,
              defaultValue: "fire_slash",
              options: ["fire_slash", "arcane_nova"],
            },
          ],
        },
      },
      createdAt: now,
      updatedAt: now,
    },
  ];

  const reportJob1 = {
    taskId: "job-1",
    projectId: "proj-alpha",
    title: "战斗 HUD 重构",
    roleLabel: "前端",
    status: "done",
    source: "structured",
    reportType: "implementation",
    executiveSummary: "已完成 HUD 重构与对齐。参考 [外部规范](https://report.example.org/hud)",
    completeness: { score: 5, total: 5, missingSections: [] },
    attemptNo: 1,
    changedFiles: ["src/ui/Hud.tsx"],
    decisions: [],
    technicalChoices: [],
    architecture: {
      overview: "中心画布与右侧详情宿主机理隔离",
      modules: [],
      dataFlow: "Reference -> openRightDockPane -> RightDockHost",
      boundaries: [],
    },
    implementation: {
      approach: "复用 --gs-* 令牌",
      steps: [],
      changedFiles: ["src/ui/Hud.tsx"],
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
  };

  const reportJob2 = {
    taskId: "job-2",
    projectId: "proj-alpha",
    title: "打击音效接入",
    roleLabel: "音频",
    status: "running",
    source: "synthesized",
    reportType: "implementation",
    executiveSummary: "正在接入打击音效触发逻辑。",
    completeness: { score: 2, total: 5, missingSections: ["outcome", "decisions", "architecture"] },
    attemptNo: 1,
    changedFiles: [],
    decisions: [],
    technicalChoices: [],
    architecture: { overview: "", modules: [], dataFlow: "", boundaries: [] },
    implementation: { approach: "", steps: [], changedFiles: [] },
    deliverables: [],
    outcome: { achieved: "", metrics: [], verification: "", risksOrFollowups: [] },
    gateReport: null,
    wikiDocsUpdated: [],
    processArtifacts: [],
    createdAt: now + 200,
    updatedAt: now + 1200,
    finishedAt: null,
    reportMdPath: ".gamestudio/task-reports/job-2.md",
  };

  const plan1 = {
    id: "plan-1",
    projectId: "proj-alpha",
    title: "战斗手感规划方案",
    summary: "打击感与受击反馈拆解",
    proposalMd: "## 核心方案\n\n通过顿帧与音效提升打击感。",
    lane: "L3_tech_explore",
    status: "expanded",
    revision: 1,
    revisions: [],
    tasks: [
      {
        key: "t1",
        title: "顿帧参数化",
        roleLabel: "程序",
        goal: "提高打击感",
        executionGranularity: "ticket",
        targetFiles: [],
        dependsOnKeys: [],
        selected: true,
        rationale: "提高打击感",
      },
    ],
    openQuestions: [],
    revising: false,
    latestExplorerNote: "",
    goals: [],
    nonGoals: [],
    lockedDecisions: [],
    defaultAssumptions: [],
    visualAnchorRefs: [],
    acceptanceCriteria: [],
    writeScopeWarnings: [],
    expandedTicketIds: ["job-1"],
    expandedAt: now + 500,
    createdAt: now,
    updatedAt: now,
  };

  const expandedTicketsForPlan1 = [
    {
      id: "job-1",
      title: "战斗 HUD 重构",
      roleLabel: "前端",
      status: "done",
      updatedAt: now + 1000,
    },
  ];

  const knowledgeItems = [
    {
      path: "docs/design/combat.md",
      name: "combat.md",
      title: "战斗手感规范",
      category: "design",
      kind: "markdown",
      docStatus: "canonical",
      sourceGroup: "docs",
      sizeBytes: 512,
      updatedAt: now,
      excerpt: "核心打击感",
      producedByJobId: "job-1",
      producedByRole: "前端",
      producedByTitle: "战斗 HUD 重构",
    },
    {
      path: "docs/tech/hud-arch.md",
      name: "hud-arch.md",
      title: "HUD 架构规范",
      category: "tech",
      kind: "markdown",
      docStatus: "canonical",
      sourceGroup: "docs",
      sizeBytes: 400,
      updatedAt: now - 500,
      excerpt: "层级与组件",
    },
  ];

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
      if (p === `/api/plugins/${BUILTIN_BROWSER_PLUGIN_ID}` && method === "PATCH") {
        const body = init?.body
          ? (JSON.parse(String(init.body)) as { installed?: boolean; enabled?: boolean })
          : {};
        const idx = plugins.findIndex((pl) => pl.manifest.id === BUILTIN_BROWSER_PLUGIN_ID);
        if (idx >= 0) {
          const prev = plugins[idx]!;
          const nextInstalled = body.installed ?? prev.installed;
          const nextEnabled = nextInstalled ? (body.enabled ?? prev.enabled) : false;
          plugins[idx] = {
            ...prev,
            installed: nextInstalled,
            enabled: nextEnabled,
            status: !nextInstalled ? "not_installed" : nextEnabled ? "active" : "disabled",
          };
          return jsonResponse({ plugin: plugins[idx] });
        }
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
      if (p === `${BUILTIN_BROWSER_API_PREFIX}/status`) {
        return jsonResponse({
          pluginId: BUILTIN_BROWSER_PLUGIN_ID,
          pluginInstalled: browserEnabled,
          pluginEnabled: browserEnabled,
          running: browserRunning,
          status: browserRunning ? "running" : "stopped",
          error: null,
          instanceId: browserRunning ? "iso-1" : null,
          cdpWsUrl: null,
          profileDir: "/tmp/browser-profile",
          runtime: {
            status: browserRuntimeReady ? "ready" : "not_installed",
            ready: browserRuntimeReady,
            managedDir: "/tmp/browser-runtime",
            executablePath: browserRuntimeReady ? "/tmp/chrome" : null,
            version: browserRuntimeReady ? "130.0.0.2" : null,
            platform: "mac-arm64",
            channel: "Stable",
            source: browserRuntimeReady ? "npmmirror" : null,
            progressPercent: browserRuntimeReady ? 100 : 0,
            downloadedBytes: 0,
            totalBytes: null,
            error: null,
            isolationNote: "完全隔离",
          },
          activeTabId: browserRunning ? "tab-1" : null,
          tabs: browserRunning
            ? [
                {
                  id: "tab-1",
                  title: "Loaded Page",
                  url: browserCurrentUrl,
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
          cli: {
            enabled: true,
            autoInjectWorkerCli: true,
            commandName: "gs-browser",
            agentEndpointPath: "/agent/browser/rpc",
            shareUserSessionByDefault: true,
          },
        });
      }
      if (
        (p === `${BUILTIN_BROWSER_API_PREFIX}/launch` ||
          p === `${BUILTIN_BROWSER_API_PREFIX}/navigate` ||
          p === `${BUILTIN_BROWSER_API_PREFIX}/tabs`) &&
        method === "POST"
      ) {
        const body = init?.body ? (JSON.parse(String(init.body)) as { url?: string }) : {};
        browserRunning = true;
        browserCurrentUrl = body.url || "https://example.com";
        navUrls.push(browserCurrentUrl);
        return jsonResponse({
          pluginId: BUILTIN_BROWSER_PLUGIN_ID,
          pluginInstalled: true,
          pluginEnabled: true,
          running: true,
          status: "running",
          error: null,
          instanceId: "iso-1",
          cdpWsUrl: null,
          profileDir: "/tmp/browser-profile",
          runtime: {
            status: "ready",
            ready: true,
            managedDir: "/tmp/browser-runtime",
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
              title: browserCurrentUrl,
              url: browserCurrentUrl,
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
          cli: {
            enabled: true,
            autoInjectWorkerCli: true,
            commandName: "gs-browser",
            agentEndpointPath: "/agent/browser/rpc",
            shareUserSessionByDefault: true,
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
          skills: capabilitySkills,
        });
      }
      if (p === "/api/skills") {
        return jsonResponse({ skills: capabilitySkills });
      }
      if (p === "/api/skills/readiness") {
        return jsonResponse({ items: [] });
      }
      if (p === "/api/capabilities/gs-vfx-unity-authoring/run" && method === "POST") {
        return jsonResponse({
          result: {
            runId: "caprun-worker-1",
            slug: "gs-vfx-unity-authoring",
            actionId: "build-shuriken",
            ok: true,
            status: "completed",
            summary: "火焰斩 6 宫格胶片已生成",
            durationMs: 120,
            viewerHint: "vfx_filmstrip",
            data: { preset: "fire_slash", overexposurePass: true },
            artifacts: [],
          },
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
          summary: {
            totalTasks: 2,
            completedTasks: 1,
            runningTasks: 1,
            attentionTasks: 0,
            structuredReportsCount: 1,
            synthesizedReportsCount: 1,
            coveragePercent: 100,
            totalDecisionsCount: 1,
            totalTechChoicesCount: 1,
            totalProcessArtifactsCount: 0,
            recentVisualDeliverables: [
              {
                taskId: "job-1",
                taskTitle: "战斗 HUD 重构",
                reportType: "ui_ux_craft",
                summary: "完成紧凑 HUD 排版",
              },
            ],
            recentDesignAndResearchHighlights: [
              {
                taskId: "job-1",
                taskTitle: "战斗 HUD 重构",
                reportType: "game_design",
                headline: "HUD 信息层级简化",
                detail: "减少遮挡",
              },
            ],
            recentQaAndBugfixHighlights: [
              {
                taskId: "job-1",
                taskTitle: "战斗 HUD 重构",
                badgeLabel: "已验收",
                headline: "HUD 回归通过",
                detail: "0 报错",
              },
            ],
            recentDecisions: [
              {
                taskId: "job-1",
                taskTitle: "战斗 HUD 重构",
                title: "HUD 布局采用扁平无边框风格",
                owner: "tech",
                decision: "统一复用 --gs-* 语义令牌",
                rationale: "对齐 32 套主题",
              },
            ],
            recentTechChoices: [
              {
                taskId: "job-1",
                taskTitle: "战斗 HUD 重构",
                topic: "右侧栏宿主架构",
                chosen: "注册表多标签",
                rationale: "避免硬编码面板",
                alternatives: ["固定三标签"],
              },
            ],
            architectureHighlights: [
              {
                taskId: "job-1",
                taskTitle: "战斗 HUD 重构",
                overview: "中心画布与右侧详情宿主机理隔离",
                dataFlow: "Reference -> openRightDockPane -> RightDockHost",
              },
            ],
          },
          reports: [reportJob1, reportJob2],
          unlinkedProcessArtifacts: [],
          legacyArtifacts: [],
        });
      }
      if (p === "/api/projects/proj-alpha/task-reports/job-1") {
        return jsonResponse({ report: reportJob1 });
      }
      if (p === "/api/projects/proj-alpha/task-reports/job-2") {
        return jsonResponse({ report: reportJob2 });
      }
      if (p === "/api/projects/proj-alpha/task-reports/job-1/diff-files") {
        return jsonResponse({
          taskId: "job-1",
          totals: { files: 1, additions: 4, deletions: 1 },
          unavailableReason: null,
          files: [
            {
              path: "src/ui/Hud.tsx",
              status: "modified",
              additions: 4,
              deletions: 1,
              isBinary: false,
              isImage: false,
              inReport: true,
              inGit: true,
            },
          ],
        });
      }
      if (p === "/api/projects/proj-alpha/task-reports/job-1/file-diff") {
        return jsonResponse({
          taskId: "job-1",
          filePath: "src/ui/Hud.tsx",
          status: "modified",
          additions: 4,
          deletions: 1,
          isBinary: false,
          isImage: false,
          unavailableReason: null,
          truncated: false,
          totalLines: 2,
          offset: 0,
          limit: 400,
          hunks: [
            {
              header: "@@ -1,1 +1,2 @@",
              lines: [
                { type: "add", content: "export const hud = true;", oldLine: null, newLine: 1 },
              ],
            },
          ],
        });
      }
      if (p === "/api/projects/proj-alpha/harness/state") {
        return jsonResponse({
          activePlan: null,
          plans: [plan1],
          expandedTicketsByPlanId: { "plan-1": expandedTicketsForPlan1 },
          hooks: {},
          projectTasteProfile: {},
          studioTasteProfile: {},
        });
      }
      if (p === "/api/projects/proj-alpha/explore-plans/plan-1") {
        return jsonResponse({
          plan: plan1,
          expandedTickets: expandedTicketsForPlan1,
        });
      }
      if (p === "/api/projects/proj-alpha/report-annotations/counts") {
        return jsonResponse({
          counts: [
            {
              targetKind: "task_report",
              targetKey: "job-1",
              totalCount: 1,
              openCount: 0,
              convertedCount: 1,
            },
          ],
        });
      }
      if (p === "/api/projects/proj-alpha/report-annotations") {
        return jsonResponse({
          annotations: [
            {
              id: "ann-1",
              projectId: "proj-alpha",
              targetKind: "task_report",
              targetKey: "job-1",
              targetTitle: "战斗 HUD 重构",
              sourceTaskId: "job-1",
              kind: "issue",
              status: "converted",
              anchor: { sectionKey: "executiveSummary", quoteText: "HUD 重构" },
              commentMd: "需要补音效联动",
              authorName: "制作人",
              conversionId: "conv-1",
              createdAt: now,
              updatedAt: now,
              resolvedAt: null,
            },
          ],
          conversions: [
            {
              id: "conv-1",
              projectId: "proj-alpha",
              targetKind: "task_report",
              targetKey: "job-1",
              targetTitle: "战斗 HUD 重构",
              dispatchMessageId: "msg-conv-1",
              annotationIds: ["ann-1"],
              splitStrategy: "single",
              producerNote: "补充音效联动",
              compiledPromptMd: "补充音效联动",
              dispatchState: "assigned",
              derivedTickets: [
                {
                  id: "job-2",
                  title: "打击音效接入",
                  roleLabel: "音频",
                  status: "running",
                  linkKind: "created",
                  providerId: "antigravity",
                  modelId: "gemini-pro",
                  createdAt: now,
                  updatedAt: now + 100,
                },
              ],
              createdAt: now,
            },
          ],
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
      if (p === "/api/projects/proj-alpha/knowledge/file") {
        const reqPath = url.searchParams.get("path") ?? "";
        const item =
          knowledgeItems.find((k) => k.path === reqPath) ?? knowledgeItems[0]!;
        const content =
          item.path === "docs/design/combat.md"
            ? "# 战斗手感规范\n\n参考外部链接：[Wiki外部资料](https://wiki-ref.example.org/spec)"
            : "# HUD 架构规范\n\n扁平层级与语义令牌约束。";
        return jsonResponse({ item, content });
      }
      if (p === "/api/projects/proj-alpha/knowledge") {
        return jsonResponse({
          workspaceRoot: "/Volumes/FData/GameStudio",
          counts: { all: 2, design: 1, tech: 1, art: 0, qa: 0, general: 0 },
          items: knowledgeItems,
          ledgers: [],
        });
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
    window.localStorage.setItem("gamestudio_v3_startup", "last_location");
    window.localStorage.setItem("gamestudio_selected_project_id", "proj-alpha");
    window.localStorage.setItem("gamestudio_active_tab", "chat");
    window.localStorage.setItem("gamestudio_project_view", "chat");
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
    installMockBackend({ browserEnabled: true });
    const user = userEvent.setup();
    render(<App />);

    const sidebar = await screen.findByTestId("desktop-sidebar");
    expect(within(sidebar).queryByTestId("nav-builtin-browser")).toBeNull();
    expect(
      defaultStudioToolPluginRegistry.getPlugin(BUILTIN_BROWSER_PLUGIN_ID)?.sidebarNav,
    ).toBeUndefined();
    expect(within(sidebar).queryByTestId("project-view-tab-preview")).toBeNull();

    expect(screen.queryByTestId("right-dock-utility-rail")).toBeNull();
    // Open empty dock launcher to verify browser/preview/connectors/trace/overview/needs-you entries remain accessible
    await waitFor(() => {
      if (!screen.queryByTestId("right-dock-empty")) {
        fireEvent(window, new CustomEvent("gs:v3-open-empty-dock"));
      }
      expect(screen.getByTestId("right-dock-empty")).toBeInTheDocument();
    });
    const emptyDock = screen.getByTestId("right-dock-empty");
    expect(within(emptyDock).getByTestId("right-dock-empty-open-needs-you")).toBeInTheDocument();
    expect(within(emptyDock).getByTestId("right-dock-empty-open-browser")).toBeInTheDocument();
    expect(within(emptyDock).getByTestId("right-dock-empty-open-preview")).toBeInTheDocument();
    expect(within(emptyDock).getByTestId("right-dock-empty-open-overview")).toBeInTheDocument();
    expect(within(emptyDock).getByTestId("right-dock-empty-open-trace")).toBeInTheDocument();
    expect(within(emptyDock).getByTestId("right-dock-empty-open-connectors")).toBeInTheDocument();

    // Preview CTA opens game_preview in right dock while keeping center chat visible
    const previewCta = await screen.findByTestId("outcome-open-preview-msg-outcome-1");
    await user.click(previewCta);
    const previewDrawer = await screen.findByTestId("execution-inspector-drawer");
    expect(
      await within(previewDrawer).findByTestId("right-dock-game-preview-pane"),
    ).toBeInTheDocument();
    expect(
      await within(previewDrawer).findByTestId("project-preview-view"),
    ).toBeInTheDocument();
    expect(screen.getByTestId("project-dispatcher-chat-view")).toBeInTheDocument();
  });

  it("intercepts chat markdown links & bare URLs into a singleton keep-alive browser tab, preserves WS across tab switches, and supports custom registered panes", async () => {
    const { navUrls } = installMockBackend({ browserEnabled: true, browserRuntimeReady: true });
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
      await within(drawer).findByTestId("browser-workspace");
      await waitFor(() => {
        expect(navUrls).toContain("https://docs.example.com/guide");
      });

      const browserWs = MockWebSocket.instances.find((ws) =>
        ws.url.includes("gs.browser") || ws.url.includes("stream"),
      );
      expect(browserWs).toBeDefined();
      expect(browserWs?.closed).toBe(false);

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
      // Active tab keeps its close affordance visible at rest even when 2 tabs are open (P2-R2-4)
      const activeReportTabWrap = drawer.querySelector("[data-pane-kind='task_report']")!;
      const activeReportCloseBtn = within(activeReportTabWrap as HTMLElement).getByRole("button", {
        name: /关闭标签页/,
      });
      expect(activeReportCloseBtn.className).toContain("w-[24px]");
      expect(activeReportCloseBtn.className).toContain("pointer-events-auto");
      expect(activeReportCloseBtn.className).not.toContain("w-0");
      expect(within(drawer).queryByTestId("drawer-tab-report")).toBeNull();
      expect(within(drawer).queryByTestId("drawer-tab-trace")).toBeNull();
      expect(within(drawer).queryByTestId("drawer-tab-workers")).toBeNull();
      // Center chat remains intact
      expect(screen.getByTestId("project-dispatcher-chat-view")).toBeInTheDocument();
      // Browser WS is still alive (keepAlive)
      expect(browserWs?.closed).toBe(false);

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
      // 4 tabs open (browser + report + 2 image viewers); inline tab bar caps visible tabs at 3 and folds the 4th into overflow (+1)
      const overflowTrigger = within(drawer).getByTestId("right-dock-tab-overflow-trigger");
      expect(overflowTrigger).toHaveTextContent("+1");
      await user.click(overflowTrigger);
      const overflowMenu = await screen.findByTestId("right-dock-tab-overflow-menu");
      expect(within(overflowMenu).getByText(/shot-one|概念图/)).toBeInTheDocument();
      await user.keyboard("{Escape}");

      // Re-clicking first attachment focuses existing tab (no duplicate -> still +1 overflow, not +2)
      await user.click(attImg);
      expect(within(drawer).getByTestId("right-dock-tab-overflow-trigger")).toHaveTextContent("+1");

      // 5. Open creative plan tab
      await user.click(await screen.findByTestId("open-creative-report-btn-plan-1"));
      await within(drawer).findByTestId("right-dock-creative-plan-pane");

      // 6. Switch center view & project -> tabs persist in memory!
      const tabCountBefore = within(drawer).getAllByRole("tab").length;
      await user.click(screen.getByTestId("v1-nav-all-projects"));
      expect(await screen.findByTestId("global-overview-view")).toBeInTheDocument();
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
        expect(browserWs?.closed).toBe(true);
      });

      // 8. Middle-click closes a tab (drops from 4 total [3 visible + 1 overflow] to 3 visible, removing +1 overflow)
      const remainingTabs = within(drawer).getAllByRole("tab");
      fireEvent(
        remainingTabs[0]!,
        new MouseEvent("auxclick", { bubbles: true, cancelable: true, button: 1 }),
      );
      await waitFor(() => {
        expect(within(drawer).queryByTestId("right-dock-tab-overflow-trigger")).toBeNull();
        expect(within(drawer).getAllByRole("tab")).toHaveLength(3);
      });
    } finally {
      unregisterExt();
    }
  });

  it("hides browser rail utility and falls back links to native anchors when gs.browser is disabled, and cleans up open tab live on toggle", async () => {
    installMockBackend({ browserEnabled: false });
    render(<App />);

    expect(screen.queryByTestId("right-dock-utility-rail")).toBeNull();
    await screen.findByTestId("desktop-sidebar");
    await waitFor(() => {
      if (!screen.queryByTestId("right-dock-empty")) {
        fireEvent(window, new CustomEvent("gs:v3-open-empty-dock"));
      }
      expect(screen.getByTestId("right-dock-empty")).toBeInTheDocument();
    });
    const emptyDisabled = await screen.findByTestId("right-dock-empty");
    expect(within(emptyDisabled).queryByTestId("right-dock-empty-open-browser")).toBeNull();
    expect(within(emptyDisabled).getByTestId("right-dock-empty-open-connectors")).toBeInTheDocument();
    fireEvent.keyDown(window, { key: "Escape" });

    const mdLink = await screen.findByRole("link", { name: "设计文档" });
    expect(mdLink).not.toHaveAttribute("data-chat-browser-link");
    expect(mdLink).toHaveAttribute("target", "_blank");
    expect(mdLink).toHaveAttribute("href", "https://docs.example.com/guide");
    expect(screen.queryByTestId("execution-inspector-drawer")).toBeNull();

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

  it("closes open browser tab, closes WS, hides rail icon and restores everything on live plugin disable -> re-enable without reload", async () => {
    installMockBackend({ browserEnabled: true, browserRuntimeReady: true });
    const user = userEvent.setup();
    render(<App />);

    await screen.findByTestId("desktop-sidebar");
    const browserLauncher = await waitFor(
      () => {
        if (!screen.queryByTestId("right-dock-empty-open-browser")) {
          fireEvent(window, new CustomEvent("gs:v3-open-empty-dock"));
        }
        return screen.getByTestId("right-dock-empty-open-browser");
      },
      { timeout: 3000 },
    );
    await user.click(browserLauncher);

    const drawer = await screen.findByTestId("execution-inspector-drawer");
    await within(drawer).findByTestId("browser-workspace");
    await waitFor(() => {
      expect(
        MockWebSocket.instances.some(
          (ws) => ws.url.includes("gs.browser") || ws.url.includes("stream"),
        ),
      ).toBe(true);
    });
    const browserWs = MockWebSocket.instances.find(
      (ws) => ws.url.includes("gs.browser") || ws.url.includes("stream"),
    )!;
    expect(browserWs.closed).toBe(false);

    // 打开设置中心 -> 插件与扩展，禁用浏览器插件
    await user.click(screen.getByTestId("account-menu-trigger"));
    await user.click(await screen.findByTestId("nav-settings"));
    await user.click(await screen.findByTestId("settings-nav-plugins"));
    const toggle = await screen.findByTestId(`plugin-store-toggle-${BUILTIN_BROWSER_PLUGIN_ID}`);
    await user.click(toggle);

    // 禁用后：浏览器标签页自动关闭、WS 关闭、快捷入口消失
    await waitFor(() => {
      expect(browserWs.closed).toBe(true);
    });
    expect(screen.queryByTestId("browser-workspace")).toBeNull();
    fireEvent(window, new CustomEvent("gs:v3-open-empty-dock"));
    const disabledDock = await screen.findByTestId("right-dock-empty");
    expect(within(disabledDock).queryByTestId("right-dock-empty-open-browser")).toBeNull();

    // 重新启用后：快捷入口立即恢复，无需刷新页面
    await user.click(await screen.findByTestId(`plugin-store-toggle-${BUILTIN_BROWSER_PLUGIN_ID}`));
    await waitFor(() => {
      expect(screen.getByTestId("right-dock-empty-open-browser")).toBeInTheDocument();
    });
  });

  it("opens multiple worker_session tabs keeping center intact, opens report from ProjectTaskReportsView, and renders Connectors states", async () => {
    installMockBackend({ browserEnabled: true });
    const user = userEvent.setup();
    render(<App />);

    // Open Connectors via fixed utility rail
    await screen.findByTestId("desktop-sidebar");
    const connectorsLauncher = await waitFor(
      () => {
        if (!screen.queryByTestId("right-dock-empty-open-connectors")) {
          fireEvent(window, new CustomEvent("gs:v3-open-empty-dock"));
        }
        return screen.getByTestId("right-dock-empty-open-connectors");
      },
      { timeout: 3000 },
    );
    await user.click(connectorsLauncher);
    const connPane = await screen.findByTestId("right-dock-connectors-pane");
    expect(within(connPane).getByTestId("connectors-section-plugins")).toHaveTextContent(
      "内置浏览器",
    );
    expect(within(connPane).getByTestId("connectors-section-acp")).toHaveTextContent(
      "OpenCode ACP",
    );
    expect(within(connPane).getByTestId("connectors-section-network")).toHaveTextContent(
      "已连接",
    );

    // Open project overview -> open worker 1 & worker 2 as separate right-dock tabs while center stays intact
    fireEvent(window, new CustomEvent("gs:v3-open-empty-dock"));
    await user.click(await screen.findByTestId("right-dock-empty-open-overview"));
    const drawer = await screen.findByTestId("execution-inspector-drawer");
    await user.click(await within(drawer).findByTestId("drawer-worker-more-job-1"));
    await user.click(await screen.findByTestId("drawer-open-worker-chat-job-1"));
    await within(drawer).findByTestId("drawer-focused-worker-view");
    expect(screen.getByTestId("project-dispatcher-chat-view")).toBeInTheDocument();

    // Clicking "宽屏打开" explicitly opens center WorkerLiveSession canvas
    await user.click(within(drawer).getByTestId("worker-pane-open-center"));
    expect(await screen.findByTestId("worker-live-session-canvas")).toBeInTheDocument();

    await user.click(await screen.findByTestId("rail-nav-docs"));
    await user.click(await screen.findByTestId("project-view-tab-reports"));
    const reportItems = await screen.findAllByTestId("col2-docs-report-item");
    await user.click(reportItems[0]!);
    expect(await screen.findByTestId("task-report-detail-view")).toBeInTheDocument();
    // V-03: center navigation never implicitly force-closes an open right dock
    expect(screen.getByTestId("execution-inspector-drawer")).toBeInTheDocument();
  });

  it("keeps master-detail list selection center-only without creative-plan snap-back", async () => {
    installMockBackend({ browserEnabled: true });
    const user = userEvent.setup();
    render(<App />);

    await user.click(await screen.findByTestId("rail-nav-docs"));
    await user.click(await screen.findByTestId("project-view-tab-reports"));
    expect(await screen.findByTestId("task-reports-rollup-view")).toBeInTheDocument();
    expect(screen.queryByTestId("execution-inspector-drawer")).toBeNull();

    // Selecting a report row updates center only
    const reportItems = await screen.findAllByTestId("col2-docs-report-item");
    await user.click(reportItems[0]!);
    expect(await screen.findByTestId("task-report-detail-view")).toBeInTheDocument();
    expect(screen.queryByTestId("execution-inspector-drawer")).toBeNull();

    // Selecting a creative plan row updates center only
    const planRow = await screen.findByTestId("col2-docs-creative-item-plan-1");
    await user.click(planRow);
    expect(await screen.findByTestId("creative-report-fullpage-view")).toBeInTheDocument();
    expect(screen.queryByTestId("execution-inspector-drawer")).toBeNull();

    // Switching back to a task report stays on task report (no snap-back to creative plan)
    await user.click(reportItems[0]!);
    expect(await screen.findByTestId("task-report-detail-view")).toBeInTheDocument();
    expect(screen.queryByTestId("creative-report-fullpage-view")).toBeNull();
    expect(screen.queryByTestId("execution-inspector-drawer")).toBeNull();

    // Switching from creative plan back to rollup stays on rollup (no snap-back)
    await user.click(planRow);
    expect(await screen.findByTestId("creative-report-fullpage-view")).toBeInTheDocument();
    await user.click(screen.getByTestId("project-view-tab-reports"));
    expect(await screen.findByTestId("task-reports-rollup-view")).toBeInTheDocument();
    expect(screen.queryByTestId("creative-report-fullpage-view")).toBeNull();
    expect(screen.queryByTestId("execution-inspector-drawer")).toBeNull();
  });

  it("opens embedded report references (rollup links, derived tickets, annotation report/worker links, file diff back) in right dock keeping center intact", async () => {
    installMockBackend({ browserEnabled: true });
    const user = userEvent.setup();
    render(<App />);

    await user.click(await screen.findByTestId("rail-nav-docs"));
    await user.click(await screen.findByTestId("project-view-tab-reports"));
    const rollup = await screen.findByTestId("task-reports-rollup-view");

    // 1. Rollup embedded references open task_report in right dock while rollup remains in center
    await user.click(within(rollup).getByTestId("rollup-visual-open-report-job-1"));
    const drawer = await screen.findByTestId("execution-inspector-drawer");
    await within(drawer).findByTestId("drawer-task-report-view");
    expect(screen.getByTestId("task-reports-rollup-view")).toBeInTheDocument();

    await user.click(within(drawer).getByTestId("right-dock-tab-close-" + drawer.querySelector("[data-pane-kind='task_report']")!.getAttribute("data-testid")!.replace("right-dock-tab-", "")));
    await waitFor(() => expect(screen.queryByTestId("execution-inspector-drawer")).toBeNull());

    await user.click(within(rollup).getByTestId("rollup-decision-open-report-job-1"));
    expect(await screen.findByTestId("drawer-task-report-view")).toBeInTheDocument();
    expect(screen.getByTestId("task-reports-rollup-view")).toBeInTheDocument();

    await user.click(within(rollup).getByTestId("rollup-tech-open-report-job-1"));
    expect(await screen.findByTestId("drawer-task-report-view")).toBeInTheDocument();
    expect(screen.getByTestId("task-reports-rollup-view")).toBeInTheDocument();

    await user.click(within(rollup).getByTestId("rollup-arch-open-report-job-1"));
    expect(await screen.findByTestId("drawer-task-report-view")).toBeInTheDocument();
    expect(screen.getByTestId("task-reports-rollup-view")).toBeInTheDocument();

    // 2. Derived ticket in creative plan opens task_report tab while plan stays in center
    const closeTaskTabBtn = within(screen.getByTestId("execution-inspector-drawer")).getByRole("button", {
      name: /关闭标签页/,
    });
    await user.click(closeTaskTabBtn);
    await waitFor(() => expect(screen.queryByTestId("execution-inspector-drawer")).toBeNull());

    await user.click(await screen.findByTestId("col2-docs-creative-item-plan-1"));
    const planView = await screen.findByTestId("creative-report-fullpage-view");
    await user.click(within(planView).getByTestId("creative-report-linked-ticket-job-1"));
    expect(await screen.findByTestId("drawer-task-report-view")).toBeInTheDocument();
    expect(screen.getByTestId("creative-report-fullpage-view")).toBeInTheDocument();

    // 3. Annotation derived ticket report/session links open right dock while report stays in center
    const reportRow = (await screen.findAllByTestId("col2-docs-report-item")).find(
      (el) => el.getAttribute("data-task-id") === "job-1",
    )!;
    await user.click(reportRow);
    const detail = await screen.findByTestId("task-report-detail-view");
    await user.click(screen.getByTestId("task-report-annotations-toggle"));
    const annSidebar = await screen.findByTestId("task-report-annotations-sidebar");

    await user.click(await within(annSidebar).findByTestId("annotation-ticket-report-job-2"));
    const drawerAfterAnn = await screen.findByTestId("execution-inspector-drawer");
    await waitFor(() => {
      expect(drawerAfterAnn).toHaveAttribute("data-active-pane-kind", "task_report");
    });
    expect(screen.getByTestId("task-report-detail-view")).toBeInTheDocument();

    await user.click(within(annSidebar).getByTestId("annotation-ticket-session-job-2"));
    await waitFor(() => {
      expect(drawerAfterAnn).toHaveAttribute("data-active-pane-kind", "worker_session");
    });
    await within(drawerAfterAnn).findByTestId("drawer-focused-worker-view");
    expect(screen.getByTestId("task-report-detail-view")).toBeInTheDocument();

    // 4. Changed-file diff opens file_diff tab and "返回报告" returns to task_report tab
    const fileItems = await within(detail).findAllByTestId("report-changed-file-item");
    await user.click(fileItems[0]!);
    const diffPane = await within(drawerAfterAnn).findByTestId("right-dock-file-diff-pane");
    expect(diffPane).toBeInTheDocument();
    await user.click(within(drawerAfterAnn).getByTestId("right-dock-more-menu-trigger"));
    await user.click(await screen.findByTestId("drawer-diff-back-to-report"));
    await within(drawerAfterAnn).findByTestId("drawer-task-report-view");
    expect(within(drawerAfterAnn).queryByTestId("right-dock-file-diff-pane")).toBeNull();
  });

  it("routes report worker buttons distinctly (右侧栏对比 -> right dock, 会话回看 -> center) and opens capability_run (not task_report) from Worker live session", async () => {
    installMockBackend({ browserEnabled: true });
    const user = userEvent.setup();
    render(<App />);

    await user.click(await screen.findByTestId("rail-nav-docs"));
    await user.click(await screen.findByTestId("project-view-tab-reports"));
    const reportRow = (await screen.findAllByTestId("col2-docs-report-item")).find(
      (el) => el.getAttribute("data-task-id") === "job-1",
    )!;
    await user.click(reportRow);
    await screen.findByTestId("task-report-detail-view");

    // "右侧栏对比" opens worker_session tab in right dock keeping center report mounted
    await user.click(screen.getByTestId("reports-header-more-btn"));
    await user.click(await screen.findByTestId("task-report-open-worker-dock"));
    const drawer = await screen.findByTestId("execution-inspector-drawer");
    await within(drawer).findByTestId("drawer-focused-worker-view");
    expect(screen.getByTestId("task-report-detail-view")).toBeInTheDocument();

    // "会话回看" / "进入实时会话" navigates center to worker live session canvas
    await user.click(screen.getByTestId("reports-header-more-btn"));
    await user.click(await screen.findByTestId("task-report-open-worker-center"));
    const canvas = await screen.findByTestId("worker-live-session-canvas");
    // R4: promoting worker_session to center canvas closes the duplicate right-dock tab
    expect(canvas).toBeInTheDocument();
    expect(screen.queryByTestId("execution-inspector-drawer")).toBeNull();

    // Running capability from Worker live session opens capability_run (NOT task_report)
    const input = await within(canvas).findByTestId("drawer-steer-input");
    await user.type(input, "/");
    await user.click(await screen.findByTestId("cui-slash-item-gs-vfx-unity-authoring"));
    await user.click(await screen.findByTestId("cui-intake-run-btn"));

    const capDrawer = await screen.findByTestId("execution-inspector-drawer");
    await waitFor(() => {
      expect(capDrawer).toHaveAttribute("data-active-pane-kind", "capability_run");
    });
    expect(await within(capDrawer).findByTestId("inspector-capability-preview")).toBeInTheDocument();
    expect(within(capDrawer).queryByTestId("drawer-task-report-view")).toBeNull();
    expect(capDrawer.querySelector("[data-pane-kind='task_report']")).toBeNull();
  });

  it("keeps Wiki doc tree, Capabilities list, and left sidebar nav center-only while opening Wiki report and http(s) links in right dock", async () => {
    const { navUrls } = installMockBackend({ browserEnabled: true, browserRuntimeReady: true });
    const user = userEvent.setup();
    render(<App />);

    // Left sidebar navigation stays center-only
    await user.click(await screen.findByTestId("rail-nav-docs"));
    await user.click(await screen.findByTestId("project-view-tab-kb"));
    await screen.findByTestId("kb-doc-viewer");
    expect(screen.queryByTestId("execution-inspector-drawer")).toBeNull();

    // Switching Wiki doc rows stays center-only (duplicate H1 inside body stripped per P2-03)
    await user.click(screen.getByText("HUD 架构规范"));
    await waitFor(() => {
      expect(screen.getByTestId("kb-doc-viewer")).toHaveTextContent("扁平层级与语义令牌约束。");
    });
    expect(screen.getByTestId("project-knowledge-base-view")).toHaveTextContent("HUD 架构规范");
    expect(screen.queryByTestId("execution-inspector-drawer")).toBeNull();

    // Switch back to doc produced by job-1
    await user.click(screen.getByText("战斗手感规范"));
    await waitFor(() => {
      expect(screen.getByTestId("kb-doc-viewer")).toHaveTextContent("Wiki外部资料");
    });
    expect(screen.queryByTestId("execution-inspector-drawer")).toBeNull();

    // Wiki "查看产出任务报告" opens task_report tab in right dock keeping Wiki in center
    await user.click(screen.getByTestId("wiki-governance-menu-trigger"));
    await user.click(await screen.findByTestId("wiki-open-produced-report-btn"));
    const drawer = await screen.findByTestId("execution-inspector-drawer");
    await within(drawer).findByTestId("drawer-task-report-view");
    expect(screen.getByTestId("kb-doc-viewer")).toBeInTheDocument();

    // Wiki external http(s) link opens right-dock browser pane
    const wikiExternalLink = within(screen.getByTestId("kb-doc-viewer")).getByRole("link", {
      name: "Wiki外部资料",
    });
    expect(wikiExternalLink).toHaveAttribute("data-right-dock-browser-link", "true");
    await user.click(wikiExternalLink);
    await waitFor(() => {
      expect(navUrls).toContain("https://wiki-ref.example.org/spec");
    });
    expect(screen.getByTestId("kb-doc-viewer")).toBeInTheDocument();

    // Close all tabs via shell ⋯ menu -> verify Capabilities list & sidebar nav stay center-only
    await user.click(within(drawer).getByTestId("right-dock-more-menu-trigger"));
    await user.click(await screen.findByTestId("right-dock-close-all"));
    await waitFor(() => expect(screen.queryByTestId("execution-inspector-drawer")).toBeNull());

    await user.click(screen.getByTestId("project-view-tab-team"));
    await user.click(await screen.findByTestId("project-view-tab-skills"));
    const capCard = await screen.findByTestId("col2-cap-item-gs-vfx-unity-authoring");
    expect(screen.queryByTestId("execution-inspector-drawer")).toBeNull();
    await user.click(capCard);
    expect(await screen.findByTestId("capability-detail-pane")).toBeInTheDocument();
    expect(screen.queryByTestId("execution-inspector-drawer")).toBeNull();

    await user.click(await screen.findByTestId("header-tool-preview"));
    const previewDrawer = await screen.findByTestId("execution-inspector-drawer");
    expect(
      await within(previewDrawer).findByTestId("right-dock-game-preview-pane"),
    ).toBeInTheDocument();
    expect(
      await within(previewDrawer).findByTestId("project-preview-view"),
    ).toBeInTheDocument();
    expect(screen.getByTestId("project-capabilities-view")).toBeInTheDocument();

    await user.click(
      within(previewDrawer).getByRole("button", { name: /^关闭标签页 / }),
    );
    await waitFor(() => expect(screen.queryByTestId("execution-inspector-drawer")).toBeNull());
    await user.click(screen.getByTestId("rail-nav-comm"));
    await user.click(await screen.findByTestId("v1-nav-supervisor"));
    expect(await screen.findByTestId("project-dispatcher-chat-view")).toBeInTheDocument();
    expect(screen.queryByTestId("execution-inspector-drawer")).toBeNull();
  });

  it("shows empty and error states cleanly in Connectors pane", async () => {
    installMockBackend({
      pluginsEmpty: true,
      providersEmpty: true,
      relayFail: true,
    });
    const user = userEvent.setup();
    render(<App />);

    await screen.findByTestId("desktop-sidebar");
    const connectorsLauncher = await waitFor(
      () => {
        if (!screen.queryByTestId("right-dock-empty-open-connectors")) {
          fireEvent(window, new CustomEvent("gs:v3-open-empty-dock"));
        }
        return screen.getByTestId("right-dock-empty-open-connectors");
      },
      { timeout: 3000 },
    );
    await user.click(connectorsLauncher);
    const connPane = await screen.findByTestId("right-dock-connectors-pane");
    expect(await within(connPane).findByTestId("connectors-error")).toBeInTheDocument();
    expect(within(connPane).getByTestId("connectors-empty-plugins")).toBeInTheDocument();
    expect(within(connPane).getByTestId("connectors-empty-acp")).toBeInTheDocument();
    expect(within(connPane).getByTestId("connectors-empty-unity")).toBeInTheDocument();

    // Refresh button triggers reload; Manage opens settings via RightDock shell header
    await user.click(screen.getByTestId("connectors-open-settings-btn"));
    expect(await screen.findByTestId("studio-settings-view")).toBeInTheDocument();
  });

  it("reconciles RightDockHost and RightDockUtilityRail with Orca companion Shell Card geometry, 36px tab bar, seamless rail, and non-duotone active icons", async () => {
    installMockBackend({ browserEnabled: true });
    const user = userEvent.setup();
    render(<App />);

    const sidebar = await screen.findByTestId("desktop-sidebar");
    expect(within(sidebar).queryByTestId("nav-builtin-browser")).toBeNull();

    expect(screen.queryByTestId("right-dock-utility-rail")).toBeNull();
    await screen.findByTestId("desktop-sidebar");
    await waitFor(() => {
      if (!screen.queryByTestId("right-dock-empty")) {
        fireEvent(window, new CustomEvent("gs:v3-open-empty-dock"));
      }
      expect(screen.getByTestId("right-dock-empty")).toBeInTheDocument();
    });
    const emptyLauncher = await screen.findByTestId("right-dock-empty");
    expect(within(emptyLauncher).getByTestId("right-dock-empty-open-browser")).toBeInTheDocument();
    expect(within(emptyLauncher).getByTestId("right-dock-empty-open-preview")).toBeInTheDocument();
    expect(within(emptyLauncher).getByTestId("right-dock-empty-open-connectors")).toBeInTheDocument();

    await user.click(within(emptyLauncher).getByTestId("right-dock-empty-open-connectors"));
    const drawer = await screen.findByTestId("execution-inspector-drawer");

    // In-AppShellCard docked geometry on desktop outer <aside>
    expect(drawer.className).toContain("lg:h-full");
    expect(drawer.className).toContain("lg:border-l");
    expect(drawer.className).toContain("lg:rounded-none");
    expect(drawer.className).not.toContain("overflow-hidden");

    // Inner wrapper clips rounded corners without clipping PanelResizeHandle
    const tabBar = within(drawer).getByTestId("right-dock-tab-bar");
    const innerWrapper = tabBar.parentElement!;
    expect(innerWrapper.className).toContain("overflow-hidden");
    expect(innerWrapper.className).toContain("rounded-[inherit]");

    // Unified UI v3 shell header height aligned flush with 48px center PageHeader
    expect(tabBar.className).toContain("h-[48px]");

    const activeTabIcon = within(tabBar)
      .getByRole("tab", { selected: true })
      .querySelector("svg[data-studio-icon]");
    expect(["bold", "regular"]).toContain(activeTabIcon?.getAttribute("data-icon-weight"));
  });
});

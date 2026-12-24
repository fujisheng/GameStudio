import { useEffect, useMemo, useState, type ReactNode } from "react";
import type {
  CapabilityRunResult,
  ExplorePlan,
  Project,
  Skill,
  TaskReportDiffFileSummary,
} from "@gamestudio/protocol";
import type {
  ReportAnnotation,
  TaskReportRecord,
  WorkerJob,
  WorkerStreamEntry,
} from "../../../lib/api";
import { RightDockActionsContext } from "../../../lib/right-dock";
import { StudioContext, type StudioContextValue } from "../../../lib/store";
import type { TargetReportAnnotationsController } from "../../../lib/use-target-report-annotations";
import type { UpdateCheckOutcome } from "../../../lib/update-manager";
import { WorkspaceV3Provider } from "../../../lib/v3/workspace-context";

export const GALLERY_NOW = Date.now();

export const GALLERY_SVG_A =
  "data:image/svg+xml," +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="450" viewBox="0 0 800 450"><rect width="800" height="450" fill="hsl(220,18%,13%)"/><rect x="48" y="48" width="704" height="354" rx="16" fill="hsl(221,19%,17%)" stroke="hsl(222,18%,26%)" stroke-width="2"/><circle cx="240" cy="225" r="76" fill="hsl(222,19%,24%)"/><rect x="360" y="168" width="320" height="24" rx="6" fill="hsl(222,19%,29%)"/><rect x="360" y="212" width="240" height="16" rx="6" fill="hsl(222,20%,22%)"/><rect x="360" y="246" width="180" height="16" rx="6" fill="hsl(222,20%,22%)"/></svg>`,
  );

export const GALLERY_SVG_B =
  "data:image/svg+xml," +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="450" viewBox="0 0 800 450"><rect width="800" height="450" fill="hsl(222,19%,11%)"/><rect x="64" y="64" width="672" height="322" rx="14" fill="hsl(220,18%,15%)" stroke="hsl(219,17%,24%)" stroke-width="2"/><rect x="120" y="120" width="220" height="210" rx="10" fill="hsl(220,17%,21%)"/><rect x="372" y="120" width="308" height="96" rx="10" fill="hsl(220,17%,21%)"/><rect x="372" y="234" width="308" height="96" rx="10" fill="hsl(220,17%,21%)"/></svg>`,
  );

export const GALLERY_PROJECT: Project = {
  id: "qa-proj-star",
  slug: "uiv3-star-survivor",
  name: "星际幸存者",
  engineType: "unity",
  description: "肉鸽动作 · Unity 6 · QA 隔离预览工程",
  status: "active",
  priority: 90,
  defaultWorkspaceMode: "shared_locked",
  settings: {
    starterWebDir: "/demo/star-survivor",
    previewUrl: GALLERY_SVG_A,
  },
  createdAt: GALLERY_NOW - 86_400_000 * 7,
  updatedAt: GALLERY_NOW - 60_000,
} as unknown as Project;

export const GALLERY_SKILLS: Skill[] = [
  {
    id: "sk-1",
    slug: "gs-art-image-slicing",
    name: "自动切图与 9-Slice",
    description: "识别透明连通域并导出图集与边框元数据",
    scope: "studio",
    status: "active",
    ownerRole: "art",
    cuiSpec: { slashCommand: "/slice", aliases: ["cut"] },
  },
  {
    id: "sk-2",
    slug: "gs-vfx-shader-textures",
    name: "程序化 VFX 贴图",
    description: "生成无缝噪声、溶解遮罩与 Ramp LUT",
    scope: "studio",
    status: "active",
    ownerRole: "vfx",
    cuiSpec: { slashCommand: "/vfx", aliases: ["noise"] },
  },
  {
    id: "sk-3",
    slug: "gs-qa-blind-review",
    name: "独立盲审与门禁",
    description: "启动无头试玩探针并生成分级缺陷报告",
    scope: "studio",
    status: "active",
    ownerRole: "qa",
    cuiSpec: { slashCommand: "/blind-review", aliases: ["qa"] },
  },
  {
    id: "sk-4",
    slug: "gs-design-config-luban",
    name: "Luban 配表校验",
    description: "检查主键外键并生成 C# / TS DTO 绑定",
    scope: "studio",
    status: "active",
    ownerRole: "design",
    cuiSpec: { slashCommand: "/luban", aliases: ["table"] },
  },
] as unknown as Skill[];

export const GALLERY_CAPABILITY_RESULT: CapabilityRunResult = {
  ok: true,
  exitCode: 0,
  durationMs: 1248,
  slug: "gs-art-image-slicing",
  actionId: "slice-sheet",
  command: "node slice.mjs --input hero_sheet.png --auto-nine-slice",
  summary: "成功切分 12 个精灵帧并生成 9-Slice 边框元数据（Atlas 512x512，利用率 84%）。",
  stdout:
    "Detected 12 connected sprites\nPacked atlas: out/hero_atlas.png (512x512)\nNine-slice borders saved: out/hero_ui.meta.json",
  stderr: "",
  approvalRequired: false,
  artifacts: [
    {
      name: "hero_atlas.png",
      relPath: "artifacts/slice/hero_atlas.png",
      url: GALLERY_SVG_A,
      kind: "image",
    },
  ],
  data: { sprites: 12, utilization: "84%" },
  viewerHint: "filmstrip",
} as unknown as CapabilityRunResult;

export const GALLERY_DIFF_FILES: TaskReportDiffFileSummary[] = [
  {
    path: "src/core/CombatController.ts",
    status: "modified",
    additions: 14,
    deletions: 6,
    isBinary: false,
    isImage: false,
  },
  {
    path: "src/combat/boss.ts",
    status: "modified",
    additions: 8,
    deletions: 3,
    isBinary: false,
    isImage: false,
  },
] as unknown as TaskReportDiffFileSummary[];

export const GALLERY_FILE_DIFF_RESPONSE = {
  projectId: GALLERY_PROJECT.id,
  taskId: "uiv3-rep-combat-m2",
  path: "src/core/CombatController.ts",
  requestedPath: "src/core/CombatController.ts",
  status: "modified",
  isBinary: false,
  isImage: false,
  truncated: false,
  tooLarge: false,
  totalLines: 6,
  additions: 2,
  deletions: 1,
  nextOffsetLines: null,
  hunks: [
    {
      header: "@@ -42,5 +42,6 @@ applyCritDamage()",
      oldStart: 42,
      newStart: 42,
      lines: [
        { type: "context", oldLineNumber: 42, newLineNumber: 42, content: "const base = weapon.attack * skill.ratio;" },
        { type: "del", oldLineNumber: 43, newLineNumber: null, content: "return Math.round(base * (isCrit ? 1.5 : 1));" },
        { type: "add", oldLineNumber: null, newLineNumber: 43, content: "const mult = isCrit ? Math.min(2.5, stats.critDamage) : 1;" },
        { type: "add", oldLineNumber: null, newLineNumber: 44, content: "return Math.max(1, Math.round(base * mult));" },
        { type: "context", oldLineNumber: 44, newLineNumber: 45, content: "}" },
      ],
    },
  ],
};

export const GALLERY_WORKER_JOB: WorkerJob = {
  id: "qa-job-combat",
  projectId: GALLERY_PROJECT.id,
  roleLabel: "主程 Bot · 周程序",
  taskTitle: "优化 Boss 二阶段弹幕对象池预热并消除 GC 峰值",
  status: "running",
  createdAt: GALLERY_NOW - 180_000,
  updatedAt: GALLERY_NOW - 12_000,
} as unknown as WorkerJob;

export const GALLERY_WORKER_ENTRIES: WorkerStreamEntry[] = [
  {
    id: "we-1",
    kind: "assistant_text",
    timestamp: GALLERY_NOW - 95_000,
    body: "已定位 Boss 二阶段切换时的帧率抖动，正在将粒子与弹幕对象池预热迁移到关卡加载阶段。",
  },
  {
    id: "we-2",
    kind: "tool_call",
    timestamp: GALLERY_NOW - 55_000,
    title: "apply_edits · Assets/Scripts/Core/ProjectilePool.cs",
    body: "+18 -4 · 增加 Warmup(512) 预分配与容量保护",
    status: "ok",
  },
  {
    id: "we-3",
    kind: "tool_call",
    timestamp: GALLERY_NOW - 20_000,
    title: "run_tests · CombatSuite",
    body: "24/24 passed · P95 frame time 11.2ms",
    status: "ok",
  },
] as unknown as WorkerStreamEntry[];

export const GALLERY_TASK_REPORT: TaskReportRecord = {
  id: "rep-qa-1",
  projectId: GALLERY_PROJECT.id,
  taskId: "uiv3-rep-combat-m2",
  title: "Boss 二阶段性能优化与对象池交付报告",
  source: "structured",
  reportType: "qa_verification",
  executiveSummary:
    "完成了 Boss 二阶段对象池预热改造，消除了首次释放弹幕时的 GC 峰值，全部 24 项单元测试通过。",
  decisions: [
    {
      title: "采用空间哈希网格",
      decision: "cellSize = 2.0m 固定桶",
      rationale: "消除树节点动态分配开销",
      alternatives: ["动态四叉树"],
      owner: "team",
    },
  ],
  technicalChoices: [],
  architecture: {
    overview: "Pure Core 与 View 分离",
    modules: [
      { name: "CombatSimulation", responsibility: "固定步长战斗仿真", paths: ["Assets/Scripts/Core/CombatSimulation.cs"] },
      { name: "ProjectilePool", responsibility: "弹幕对象池预热", paths: ["Assets/Scripts/Core/ProjectilePool.cs"] },
    ],
    dataFlow: "Tick -> Snapshot -> View",
    boundaries: ["Core 零引擎耦合"],
  },
  implementation: {
    approach: "对象池预热 + 空间哈希",
    steps: ["预分配槽位", "运行 1000 局回归"],
    changedFiles: ["Assets/Scripts/Core/ProjectilePool.cs"],
  },
  outcome: {
    achieved: "P95 帧耗 11.2ms，0 B/frame GC",
    metrics: [
      "用例通过：24 / 24",
      "P95 帧耗：11.2 ms",
    ],
    verification: "CombatSuite 全绿",
    risksOrFollowups: ["二阶段冷却 4.5s 建议缩短至 3.2s"],
  },
  typedData: {
    qa: {
      verdict: "conditional_pass",
      testScope: "Boss 二阶段对象池预热与 600 单位压测",
      testMatrix: [
        { area: "600 单位帧率 >= 60", method: "隔离压测", result: "pass", evidence: "11.2ms" },
      ],
      defects: [],
      coverageSummary: "CombatSuite 24/24 通过",
    },
  },
  processArtifactPaths: [],
  wikiDocsUpdated: ["tech/ecs-performance-budget.md"],
  completeness: {
    score: 5,
    total: 5,
    missingSections: [],
  },
  createdAt: GALLERY_NOW - 600_000,
  updatedAt: GALLERY_NOW - 30_000,
} as unknown as TaskReportRecord;

export const GALLERY_EXPLORE_PLAN: ExplorePlan = {
  id: "qa-plan-wave",
  projectId: GALLERY_PROJECT.id,
  title: "第 1-3 关锯齿波浪节奏方案",
  summary: "每 90 秒安排一次高压精英潮，随后给予 20 秒拾取缓冲与升级窗口。",
  proposalMd:
    "### 核心节奏设计\n每 90 秒拉起一次精英波次，击杀后必掉经验磁核并提供 20 秒低压力升级窗口。\n\n- 0:00–1:30 教学清兵期\n- 1:30–2:00 精英潮压力峰\n- 2:00–2:20 拾取与三选一缓冲",
  lane: "L3_tech_explore",
  status: "ready",
  revision: 1,
  revisions: [],
  revising: false,
  latestExplorerNote: "",
  goals: ["保证 8 分钟单局心流落入 [0.85, 1.25] 通道", "精英潮前 5 秒提供清晰声画前摇"],
  nonGoals: ["本阶段不修改 Boss 三阶段数值"],
  lockedDecisions: ["单局时长锁定 8 分钟"],
  defaultAssumptions: ["玩家平均每秒移动 4.8m"],
  visualAnchorRefs: [],
  acceptanceCriteria: ["1000 局无头仿真通关率落在 55%–68%"],
  writeScopeWarnings: [],
  expandedTicketIds: [],
  tasks: [
    {
      key: "t1",
      title: "T1 · 配置 WaveSchedule 数值表",
      goal: "配置 0-8 分钟波次密度曲线",
      roleLabel: "主策划",
      taskType: "coding",
      executionGranularity: "ticket",
      targetFiles: ["Assets/Data/WaveSchedule.json"],
      dependsOnKeys: [],
      acceptanceCriteria: ["通过 Luban 主键与范围校验"],
      selected: true,
    },
    {
      key: "t2",
      title: "T2 · 实现精英怪前摇预告警示",
      goal: "红框警示与低频音效前摇",
      roleLabel: "主程",
      taskType: "coding",
      executionGranularity: "ticket",
      targetFiles: ["Assets/Scripts/UI/BossTelegraphView.cs"],
      dependsOnKeys: ["t1"],
      acceptanceCriteria: ["前摇时长 >= 800ms"],
      selected: true,
    },
    {
      key: "t3",
      title: "T3 · 运行 1000 局无头心流仿真",
      goal: "产出通关率与死亡热力图",
      roleLabel: "QA",
      taskType: "testing",
      executionGranularity: "substep",
      targetFiles: ["docs/qa/wave-sim-report.md"],
      dependsOnKeys: ["t1", "t2"],
      acceptanceCriteria: ["通关率落在 55%–68%"],
      selected: true,
    },
  ],
  openQuestions: [],
  createdAt: GALLERY_NOW - 300_000,
  updatedAt: GALLERY_NOW - 60_000,
} as unknown as ExplorePlan;

export const GALLERY_ANNOTATIONS: ReportAnnotation[] = [
  {
    id: "ann-1",
    projectId: GALLERY_PROJECT.id,
    targetKind: "task_report",
    targetKey: "uiv3-rep-combat-m2",
    targetTitle: "Boss 性能优化报告",
    kind: "issue",
    status: "open",
    anchor: { sectionKey: "outcome", sectionLabel: "最终达成效果", quoteText: "二阶段冷却 4.5s" },
    commentMd: "「二阶段冷却 4.5s」偏长，建议缩短到 3.2s 并补测移动端帧率。",
    authorName: "林策",
    createdAt: GALLERY_NOW - 180_000,
    updatedAt: GALLERY_NOW - 180_000,
  },
  {
    id: "ann-2",
    projectId: GALLERY_PROJECT.id,
    targetKind: "task_report",
    targetKey: "uiv3-rep-combat-m2",
    targetTitle: "Boss 性能优化报告",
    kind: "suggestion",
    status: "resolved",
    anchor: { sectionKey: "typedData.qa", sectionLabel: "QA 验收矩阵", quoteText: "HUD 安全区" },
    commentMd: "HUD 安全区在 390×844 下无裁切，可通过验收。",
    authorName: "陆测试",
    createdAt: GALLERY_NOW - 90_000,
    updatedAt: GALLERY_NOW - 90_000,
  },
] as unknown as ReportAnnotation[];

export const GALLERY_ANNOTATIONS_CONTROLLER: TargetReportAnnotationsController = {
  annotations: GALLERY_ANNOTATIONS,
  loading: false,
  error: null,
  submitting: false,
  refresh: async () => undefined,
  createAnnotation: async () => null,
  updateAnnotation: async () => null,
  deleteAnnotation: async () => true,
  convertAnnotations: async () => null,
} as unknown as TargetReportAnnotationsController;

export const GALLERY_UPDATE_OUTCOME_DESKTOP: UpdateCheckOutcome = {
  status: "update_available",
  platform: "desktop",
  checkedAt: GALLERY_NOW,
  desktopUpdate: {
    available: true,
    version: "0.7.1",
    notes: "UI v3 视觉收敛与性能修复",
  },
} as unknown as UpdateCheckOutcome;

export const GALLERY_UPDATE_OUTCOME_MOBILE: UpdateCheckOutcome = {
  status: "update_available",
  platform: "mobile",
  checkedAt: GALLERY_NOW,
  mobilePlan: {
    action: "web_ota",
    webBundle: {
      buildId: "build-0.8.0",
      version: "0.8.0",
    },
  },
} as unknown as UpdateCheckOutcome;

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

/**
 * Dev-only mock StudioContext + fetch stub so P6A/P6B galleries mount REAL
 * business components/panes/overlays without needing a live Electron/Capacitor shell.
 */
export function GalleryStudioProvider({
  children,
  settingsLoading = false,
  browserMode = "error",
}: {
  children: ReactNode;
  settingsLoading?: boolean;
  browserMode?: "error" | "stopped";
}) {
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const origFetch = window.fetch.bind(window);
    const OrigWebSocket = window.WebSocket;
    class GalleryNoopWebSocket {
      static CONNECTING = 0;
      static OPEN = 1;
      static CLOSING = 2;
      static CLOSED = 3;
      readyState = 1;
      binaryType = "arraybuffer";
      onopen: ((ev: Event) => void) | null = null;
      onmessage: ((ev: MessageEvent) => void) | null = null;
      onerror: ((ev: Event) => void) | null = null;
      onclose: ((ev: CloseEvent) => void) | null = null;
      url: string;
      constructor(url: string | URL) {
        this.url = String(url);
      }
      send() {}
      close() {
        this.readyState = 3;
      }
      addEventListener() {}
      removeEventListener() {}
    }
    window.WebSocket = function (url: string | URL, protocols?: string | string[]) {
      const s = String(url);
      if (
        s.includes("/ws/plugins/gs.unity-game-preview/live") ||
        s.includes("/ws/plugins/gs.browser")
      ) {
        return new GalleryNoopWebSocket(s) as unknown as WebSocket;
      }
      return new OrigWebSocket(url, protocols);
    } as unknown as typeof WebSocket;
    Object.assign(window.WebSocket, { CONNECTING: 0, OPEN: 1, CLOSING: 2, CLOSED: 3 });

    window.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.includes("/api/studio/overview")) {
        return jsonResponse({
          totals: { totalProjects: 1, runningAgents: 0, attentionProjects: 0, needsYou: 0, todaySpendUsd: null, budgetRemainingPct: null },
          projects: [],
          generatedAt: GALLERY_NOW,
        });
      }
      if (url.includes("/api/org/inbox")) {
        return jsonResponse({ items: [], pendingApprovals: [], mentions: [], assigned: [] });
      }
      if (url.includes("/task-reports/") && url.includes("/diff")) {
        return jsonResponse(GALLERY_FILE_DIFF_RESPONSE);
      }
      if (url.includes("/api/tasks/") && !url.includes("/gates")) {
        return jsonResponse({
          task: {
            id: "qa-dag-t108",
            projectId: GALLERY_PROJECT.id,
            title: "T-108 弹幕对象池集成",
            status: "blocked",
            description: "等待前置任务 T-105「战斗事件总线重构」评审合并后继续。",
            assigneeMemberId: "mem-dev",
            dependsOnTaskIds: ["qa-dag-t105"],
            updatedAt: GALLERY_NOW - 120_000,
          },
          runs: [],
          artifacts: [],
          subtasks: [],
          gates: [
            {
              id: "g-1",
              gateType: "design_review",
              status: "pending",
              title: "对象池上限评审",
              createdAt: GALLERY_NOW - 60_000,
            },
          ],
          blockers: [
            {
              id: "b-1",
              category: "dependency",
              status: "open",
              title: "前置依赖 T-105 尚未合并",
              createdAt: GALLERY_NOW - 90_000,
            },
          ],
        });
      }
      if (url.includes("/org/turns/") || url.includes("/bot-turns/")) {
        return jsonResponse({
          turn: {
            id: "qa-turn-1",
            projectId: GALLERY_PROJECT.id,
            memberId: "mem-design",
            memberDisplayName: "苏策划",
            triggerKind: "mention",
            triggerMessageId: null,
            triggerDeliveryId: null,
            triggerItemId: "wi-204",
            triggerTicketId: null,
            threadId: null,
            onBehalfOfMemberId: null,
            onBehalfOfUserId: null,
            idempotencyKey: null,
            hopCount: 1,
            status: "completed",
            outcome: "replied",
            heldReason: null,
            providerId: "codex-cli",
            modelId: "gpt-5",
            modelEffort: "medium",
            driverName: null,
            readScopeTier: "R1",
            inputTokens: 1240,
            outputTokens: 480,
            totalTokens: 1720,
            estimatedCostUsd: 0.0124,
            toolCallCount: 2,
            durationMs: 842,
            outputText: "已完成 WI-204 武器合成公式平衡性评估，建议采用方案 B 保证中期续航曲线平滑。",
            errorMessage: null,
            startedAt: GALLERY_NOW - 45_000,
            endedAt: GALLERY_NOW - 44_158,
            createdAt: GALLERY_NOW - 45_000,
            updatedAt: GALLERY_NOW - 44_158,
            inputSnapshot: {
              personaPreferenceCount: 2,
              liveContextSources: ["ledger", "work_item"],
              triggerSummary: "评估 WI-204 武器合成公式 A/B 差异",
            },
            contextRefs: [
              { kind: "work_item", id: "wi-204", label: "WI-204 武器合成公式" },
            ],
            actions: [
              { seq: 1, toolName: "gsorg_get_work_item", ok: true, durationMs: 120, ts: GALLERY_NOW - 44_800 },
              { seq: 2, toolName: "gsorg_post_message", ok: true, durationMs: 84, ts: GALLERY_NOW - 44_300 },
            ],
          },
        });
      }
      if (url.includes("/plugins/gs.browser/status") || url.includes("/browser/status") || url.includes("/plugins/browser/status")) {
        return jsonResponse(
          {
            pluginId: "gs.browser",
            pluginInstalled: true,
            pluginEnabled: true,
            running: false,
            status: browserMode === "error" ? "error" : "stopped",
            error:
              browserMode === "error"
                ? "ERR_CONNECTION_REFUSED: http://127.0.0.1:4173/preview 未响应"
                : null,
            instanceId: null,
            cdpWsUrl: null,
            profileDir: "/demo/browser-profile",
            runtime: {
              installed: true,
              installing: false,
              executablePath: null,
              version: "131.0",
              sizeBytes: 0,
              error: null,
            },
            activeTabId: null,
            tabs: [],
            spaces: [],
            watchedSpaceId: null,
            pendingHandoffCount: 0,
            viewport: {
              width: 1280,
              height: 800,
              deviceScaleFactor: 1,
              mobile: false,
            },
            screencastActive: false,
            connectedClients: 0,
            consoleCount: 0,
          },
          200,
        );
      }
      if (url.includes("/plugins/gs.browser/spaces") || url.includes("/browser/spaces") || url.includes("/plugins/browser/spaces")) {
        return jsonResponse({ spaces: [], watchedSpaceId: "", pendingHandoffCount: 0 });
      }
      if (url.includes("/plugins/gs.browser/launch")) {
        return jsonResponse({
          pluginId: "gs.browser",
          pluginInstalled: true,
          pluginEnabled: true,
          running: false,
          status: browserMode === "error" ? "error" : "stopped",
          error:
            browserMode === "error"
              ? "ERR_CONNECTION_REFUSED: http://127.0.0.1:4173/preview 未响应"
              : null,
          instanceId: null,
          cdpWsUrl: null,
          profileDir: "/demo/browser-profile",
          runtime: {
            installed: true,
            installing: false,
            executablePath: null,
            version: "131.0",
            sizeBytes: 0,
            error: null,
          },
          activeTabId: null,
          tabs: [],
          spaces: [],
          watchedSpaceId: null,
          pendingHandoffCount: 0,
          viewport: {
            width: 1280,
            height: 800,
            deviceScaleFactor: 1,
            mobile: false,
          },
          screencastActive: false,
          connectedClients: 0,
          consoleCount: 0,
        });
      }
      if (url.includes("/plugins/gs.browser/console")) {
        return jsonResponse({ entries: [] });
      }
      if (url.includes("/relay/config")) {
        return jsonResponse({
          config: { enabled: false, serverUrl: "", status: { state: "idle" } },
        });
      }
      if (url.includes("/unity-preview/live/status")) {
        return jsonResponse({
          projectId: GALLERY_PROJECT.id,
          state: "idle",
          carrier: null,
          codec: "jpeg",
          supportedCodecs: ["jpeg"],
          fps: 0,
          targetFps: 24,
          quality: 75,
          width: 1280,
          height: 720,
          sceneName: "MainCombat",
          isPlaying: false,
          isPaused: false,
          subscribers: 0,
          bridgeConnected: false,
          editorRunning: false,
          standalonePlayerReady: false,
          standalonePlayerPath: null,
          bridgeInstalled: false,
          lastFrameAt: null,
          error: null,
        });
      }
      if (url.includes("/unity-preview/status")) {
        return jsonResponse({ available: false, editors: [], message: "未检测到运行中的 Unity 编辑器" });
      }
      if (url.includes("/report-annotations")) {
        return jsonResponse({ annotations: GALLERY_ANNOTATIONS });
      }
      return origFetch(input, init);
    };
    setReady(true);
    return () => {
      window.fetch = origFetch;
      window.WebSocket = OrigWebSocket;
    };
  }, [browserMode]);

  const studioValue = useMemo<StudioContextValue>(
    () =>
      ({
        authStatus: "authenticated",
        user: {
          id: "u-qa",
          username: "admin",
          displayName: "制作人",
          role: "admin",
          mustChangePassword: false,
        },
        producerMemberId: "mem-human",
        currentMemberId: "mem-human",
        projects: [GALLERY_PROJECT],
        selectedProjectId: GALLERY_PROJECT.id,
        activeTab: settingsLoading ? "settings" : "chat",
        settingsSection: settingsLoading ? "models" : "general",
        projectViewMode: "overview",
        theme: document.documentElement.dataset.theme === "light" ? "light" : "dark",
        toggleTheme: () => undefined,
        can: () => true,
        loadingData: settingsLoading,
        studioSettings: null,
        studioPlugins: [
          {
            manifest: {
              id: "gs.browser",
              name: "内置浏览器",
              version: "1.0.0",
              description: "内置独立 Chromium 与 CDP",
              category: "tool",
            },
            installed: true,
            enabled: true,
            status: "ready",
          },
          {
            manifest: {
              id: "gs.preview.web",
              name: "Web 游戏预览",
              version: "1.0.0",
              description: "隔离预览容器",
              category: "preview",
            },
            installed: true,
            enabled: true,
            status: "ready",
          },
        ],
        members: [
          { id: "mem-dev", name: "周程序", displayName: "周程序", kind: "bot" },
          { id: "mem-design", name: "苏策划", displayName: "苏策划", kind: "bot" },
          { id: "mem-human", name: "制作人", displayName: "制作人", kind: "human" },
        ],
        wsStatus: "connected",
        connectionChannel: "lan",
        dispatchOverview: { projects: [], pendingDecisions: [], pendingEvolutions: [] },
        inbox: { blockers: [], gates: [] },
        taskVersionById: {},
        orgTurnsVersionByProject: {},
        orgMembersVersionByProject: {},
        orgMessagesVersionByProject: {},
        globalBoardVersion: 0,
        orgInboxVersion: 0,
        pendingLanPairings: [],
        lanDiscoveryStatus: { enabled: false, interfaces: [] },
        runtimeStatus: { orcaConnected: true, runners: [], agents: [] },
        refreshStudioPlugins: async () => undefined,
        refreshLanDiscoveryStatus: async () => undefined,
        refreshInbox: async () => undefined,
        refreshChats: async () => undefined,
        refreshAll: async () => undefined,
        openSettings: () => undefined,
        openProjectView: () => undefined,
        setActiveTab: () => undefined,
        setSettingsSection: () => undefined,
        setProjectViewMode: () => undefined,
        login: async () => undefined,
        loginWithSessionToken: async () => undefined,
        clearAuthNotice: () => undefined,
        retryDesktopLocalServer: () => undefined,
        stopStaleDesktopServerAndRetry: () => undefined,
        openRightDockPane: () => "",
        clearSettingsAnchorId: () => undefined,
        setSettingsAnchorId: () => undefined,
        approveLanPairing: async () => undefined,
        rejectLanPairing: async () => undefined,
        openCreateProjectModal: () => undefined,
        bumpProjectDispatchVersion: () => undefined,
        bumpOrgMembersVersion: () => undefined,
      }) as unknown as StudioContextValue,
    [settingsLoading],
  );

  const rightDockActions = useMemo(
    () => ({
      openRightDockPane: () => "",
      closeRightDockPane: () => undefined,
      toggleRightDockWide: () => undefined,
      setRightDockOpen: () => undefined,
    }),
    [],
  );

  if (!ready) {
    return <div className="gs-page h-dvh w-full bg-[var(--gs-surface)]" />;
  }

  return (
    <StudioContext.Provider value={studioValue}>
      <WorkspaceV3Provider>
        <RightDockActionsContext.Provider value={rightDockActions as never}>
          {children}
        </RightDockActionsContext.Provider>
      </WorkspaceV3Provider>
    </StudioContext.Provider>
  );
}

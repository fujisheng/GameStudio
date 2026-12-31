import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, vi } from "vitest";
import type {
  Discussion,
  DiscussionAttachment,
  DiscussionMessage,
  Member,
  Project,
  ResourceLock,
  RoleProfile,
  Runner,
  ServerToWebEvent,
  Skill,
  Task,
  TaskDependency,
  User,
  WorkflowRun,
  WorkflowTemplate,
} from "@gamestudio/protocol";
import { AppShell } from "../../src/components/AppShell";
import { ToastProvider } from "../../src/components/ui/Toast";
import { StudioProvider, useStudio, type StudioTab } from "../../src/lib/store";
import { WorkspaceV3Provider } from "../../src/lib/v3/workspace-context";
import {
  resetAllProjectsSubViewForTests,
  resetInboxCategoryFilterForTests,
} from "../../src/components/v3/shell/Col2DomainHost";
import type { SettingsSection } from "../../src/lib/settings-catalog";
import type {
  ArtifactRecord,
  BlockerInboxItem,
  DispatchOverview,
  EvolutionProposal,
  GateInboxItem,
  GlobalChatItem,
  HealthzStatus,
  KnowledgeCategory,
  KnowledgeDocStatus,
  MergeQueueItem,
  RuntimeStatus,
  SchedulingTicket,
  WorkerLogEntry,
  ProjectBlueprint,
  ProjectDispatchState,
  ProjectExecutionTrace,
  ProjectKnowledgeItem,
  ProjectKnowledgeListing,
  ProjectLedgersPayload,
  RunnerTokenInfo,
  StudioSettings,
} from "../../src/lib/api";

export class MockWebSocket {
  static instances: MockWebSocket[] = [];
  readyState = 0;
  onopen: ((ev: Event) => void) | null = null;
  onmessage: ((ev: MessageEvent) => void) | null = null;
  onerror: ((ev: Event) => void) | null = null;
  onclose: ((ev: CloseEvent) => void) | null = null;
  sent: string[] = [];

  constructor(public readonly url: string) {
    MockWebSocket.instances.push(this);
    queueMicrotask(() => {
      this.readyState = 1;
      this.onopen?.(new Event("open"));
    });
  }

  send(data: string): void {
    this.sent.push(data);
  }

  close(): void {
    this.readyState = 3;
    this.onclose?.(new CloseEvent("close"));
  }

  emitEvent(event: ServerToWebEvent): void {
    this.onmessage?.(
      new MessageEvent("message", { data: JSON.stringify(event) }),
    );
  }
}

export interface MockBackendState {
  authenticated: boolean;
  user: User;
  producerMemberId: string;
  projects: Project[];
  blockers: BlockerInboxItem[];
  gates: GateInboxItem[];
  artifacts: Record<string, ArtifactRecord>;
  tasks: Task[];
  dependencies: TaskDependency[];
  chats: GlobalChatItem[];
  messagesByTask: Record<
    string,
    Array<{
      id: string;
      conversationId: string;
      senderMemberId: string | null;
      senderKind: "human" | "agent" | "system";
      msgType:
        | "chat"
        | "question"
        | "reply"
        | "handoff"
        | "spec_change"
        | "escalation"
        | "tool_event"
        | "artifact_card"
        | "blocker_card";
      bodyMd: string;
      payload: Record<string, unknown>;
      sourceExternalId: string | null;
      turnPairId: string | null;
      replyToMessageId: string | null;
      createdAt: number;
    }>
  >;
  structuredMessagesByTask?: Record<
    string,
    MockBackendState["messagesByTask"][string]
  >;
  failNextReply?: boolean;
  runners: Runner[];
  locks: ResourceLock[];
  runnerTokens: RunnerTokenInfo[];
  skills: Skill[];
  roles: RoleProfile[];
  members: Member[];
  users?: User[];
  workflows?: WorkflowTemplate[];
  workflowTemplates?: WorkflowTemplate[];
  workflowRuns?: WorkflowRun[];
  discussions?: Discussion[];
  discussionMessages?: Record<string, DiscussionMessage[]>;
  discussionAttachments?: Record<string, DiscussionAttachment[]>;
  blueprints?: Record<string, ProjectBlueprint>;
  runtimeStatus?: RuntimeStatus;
  studioSettings?: StudioSettings;
  dispatchOverview?: DispatchOverview;
  dispatchByProject?: Record<string, ProjectDispatchState>;
  schedulingTicketsByProject?: Record<
    string,
    { tickets: SchedulingTicket[]; mergeQueue: MergeQueueItem[] }
  >;
  executionTraceByProject?: Record<string, ProjectExecutionTrace>;
  workerLogsByJob?: Record<string, WorkerLogEntry[]>;
  knowledgeByProject?: Record<string, ProjectKnowledgeListing>;
  knowledgeContents?: Record<string, string>;
  ledgersByProject?: Record<string, ProjectLedgersPayload>;
  evolutionProposals?: EvolutionProposal[];
  healthz?: HealthzStatus;
  calls: Array<{ method: string; path: string; search: string; body?: unknown }>;
}

export function createMockState(authenticated = true): MockBackendState {
  const now = 1_765_000_000_000;
  return {
    authenticated,
      user: {
      id: "user-admin",
      username: "admin",
      displayName: "制作人 Admin",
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
    },
    producerMemberId: "member-producer",
    projects: [
      {
        id: "proj-frosttd",
        slug: "frost-td",
        name: "FrostTD",
        description: "塔防核心研发项目",
        engineType: "unity",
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
        id: "proj-bubble",
        slug: "star-drifter",
        name: "3DBubble",
        description: "泡泡龙休闲验证项目",
        engineType: "unity",
        priority: 50,
        status: "paused",
        defaultWorkspaceMode: "shared_locked",
        baseBranch: "main",
        gitRemote: "origin",
        artifactRetentionDays: 30,
        settings: {},
        createdAt: now,
        updatedAt: now,
      },
    ],
    blockers: [
      {
        id: "blk-1",
        projectId: "proj-frosttd",
        taskId: "t-client",
        runId: "run-1",
        reportedByMemberId: "member-dev",
        ownerMemberId: "member-producer",
        category: "tool_or_env_error",
        title: "Unity Console 报 CS0246 缺引用",
        detailMd: "Missing FrostTowerConfig reference in BattleHud.cs",
        suggestedOptions: ["恢复 BattleConfig 引用并重新编译"],
        status: "open",
        resolutionNote: null,
        resolvedByMemberId: null,
        resolvedAt: null,
        createdAt: now,
        projectName: "FrostTD",
        projectSlug: "frost-td",
        taskTitle: "T3 客户端战斗 HUD 联调",
        taskPriority: "p0",
        taskStatus: "blocked",
      },
    ],
    gates: [
      {
        id: "gate-ui-1",
        projectId: "proj-frosttd",
        taskId: "t-ui",
        runId: "run-ui",
        gateType: "art_style_review",
        onApprove: "complete_task",
        title: "冰霜塔 UI 美术定稿与框选审阅",
        summaryMd: "请审核冰霜塔图标缩略图并在沙箱中框选按钮区域。",
        reviewerMemberId: "member-producer",
        artifactIds: ["art-img-1", "art-html-1"],
        interactiveSchema: null,
        status: "pending",
        responseComment: null,
        responsePayload: null,
        decidedAt: null,
        createdAt: now,
        projectName: "FrostTD",
        projectSlug: "frost-td",
        taskTitle: "T2 冰霜塔 UI 按钮制作",
        taskPriority: "p1",
        taskStatus: "in_review",
      },
    ],
    artifacts: {
      "art-img-1": {
        id: "art-img-1",
        projectId: "proj-frosttd",
        taskId: "t-ui",
        runId: "run-ui",
        uploadedByMemberId: "member-ui",
        kind: "image",
        name: "frost-tower-ui.png",
        storageRelPath: "proj-frosttd/t-ui/art-img-1/frost-tower-ui.png",
        entryFile: null,
        mimeType: "image/png",
        sizeBytes: 42_000,
        metadata: {},
        pinned: false,
        createdAt: now,
        thumbnailReady: true,
      },
      "art-html-1": {
        id: "art-html-1",
        projectId: "proj-frosttd",
        taskId: "t-ui",
        runId: "run-ui",
        uploadedByMemberId: "member-ui",
        kind: "html_bundle",
        name: "bbox-review.html",
        storageRelPath: "proj-frosttd/t-ui/art-html-1/bbox-review.html",
        entryFile: "index.html",
        mimeType: "text/html",
        sizeBytes: 12_800,
        metadata: {},
        pinned: false,
        createdAt: now,
        thumbnailReady: false,
      },
    },
    tasks: [
      {
        id: "t-design",
        projectId: "proj-frosttd",
        parentTaskId: null,
        title: "T1 冰霜塔数值与策划文档",
        description: "确定冰霜塔减速与冻结规则",
        acceptanceCriteria: "产出配置与策划案",
        taskType: "design",
        priority: "p1",
        assigneeMemberId: "member-dev",
        creatorMemberId: "member-producer",
        reviewerMemberId: "member-producer",
        status: "done",
        workspaceMode: "shared_locked",
        epicBranch: null,
        requiredLocks: [],
        requireFinalGate: false,
        progressPct: 100,
        statusSummary: "已完成策划文档",
        activeRunId: null,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: "t-ui",
        projectId: "proj-frosttd",
        parentTaskId: null,
        title: "T2 冰霜塔 UI 按钮制作",
        description: "绘制 UI 与 bbox-review",
        acceptanceCriteria: "通过美术闸门",
        taskType: "art",
        priority: "p1",
        assigneeMemberId: "member-ui",
        creatorMemberId: "member-producer",
        reviewerMemberId: "member-producer",
        status: "in_review",
        workspaceMode: "shared_locked",
        epicBranch: null,
        requiredLocks: [],
        requireFinalGate: false,
        progressPct: 90,
        statusSummary: "等待制作人闸门审批",
        activeRunId: "run-ui",
        createdAt: now,
        updatedAt: now,
      },
      {
        id: "t-client",
        projectId: "proj-frosttd",
        parentTaskId: null,
        title: "T3 客户端战斗 HUD 联调",
        description: "接入冰霜塔 UI 并通过 Unity 编译",
        acceptanceCriteria: "无编译报错",
        taskType: "code",
        priority: "p0",
        assigneeMemberId: "member-dev",
        creatorMemberId: "member-producer",
        reviewerMemberId: "member-producer",
        status: "in_progress",
        workspaceMode: "shared_locked",
        epicBranch: null,
        requiredLocks: ["unity-editor"],
        requireFinalGate: false,
        progressPct: 60,
        statusSummary: "正在联调 HUD",
        activeRunId: "run-1",
        createdAt: now,
        updatedAt: now,
      },
    ],
    dependencies: [
      {
        id: "dep-1",
        projectId: "proj-frosttd",
        taskId: "t-ui",
        dependsOnTaskId: "t-design",
        condition: "done",
      },
      {
        id: "dep-2",
        projectId: "proj-frosttd",
        taskId: "t-client",
        dependsOnTaskId: "t-ui",
        condition: "done",
      },
    ],
    chats: [
      {
        conversationId: "conv-client",
        project: {
          id: "proj-frosttd",
          name: "FrostTD",
          slug: "frost-td",
          priority: 80,
          status: "active",
        },
        task: {
          id: "t-client",
          title: "T3 客户端战斗 HUD 联调",
          status: "in_progress",
          taskType: "code",
          priority: "p0",
          progressPct: 60,
          statusSummary: "正在联调 HUD",
          assigneeMemberId: "member-dev",
        },
        assignee: {
          id: "member-dev",
          displayName: "客户端程序-Codex",
          roleSlug: "client-dev",
          agentId: "codex",
        },
        latestRun: {
          id: "run-1",
          status: "running",
          runKind: "execution",
          runnerId: "runner-mac",
          agentId: "codex",
          externalSessionId: "sess-1",
          startedAt: now,
          endedAt: null,
        },
        lastMessage: {
          id: "msg-init",
          senderKind: "agent",
          msgType: "chat",
          bodyMd: "已接手 HUD 联调，准备检查资源锁。",
          createdAt: now,
        },
      },
    ],
    messagesByTask: {
      "t-client": [
        {
          id: "msg-tool-1",
          conversationId: "conv-client",
          senderMemberId: "member-dev",
          senderKind: "agent",
          msgType: "tool_event",
          bodyMd: "FULL_TOOL_OUTPUT_SECRET_DETAIL: compiled BattleHud.cs OK",
          payload: {
            eventKind: "tool_use",
            toolName: "studio_acquire_lock",
            resourceName: "unity-editor",
          },
          sourceExternalId: null,
          turnPairId: null,
          replyToMessageId: null,
          createdAt: now - 5000,
        },
        {
          id: "msg-init",
          conversationId: "conv-client",
          senderMemberId: "member-dev",
          senderKind: "agent",
          msgType: "chat",
          bodyMd: "已接手 HUD 联调，准备检查资源锁。",
          payload: {},
          sourceExternalId: null,
          turnPairId: null,
          replyToMessageId: null,
          createdAt: now,
        },
      ],
    },
    runners: [
      {
        id: "runner-mac",
        name: "MacBook-M3",
        os: "darwin",
        arch: "arm64",
        adapterType: "native-cli",
        status: "online",
        installedAgents: ["codex", "claude", "opencode2"],
        capabilities: ["unity", "git"],
        maxConcurrentRuns: 4,
        resourcePools: { "host:unity-slot": 1, "host:build-slot": 1 },
        artifactsRoot: "/Volumes/FData/GameStudioArtifacts",
        cacheRoot: null,
        lastHeartbeatAt: now,
      },
    ],
    locks: [
      {
        id: "lock-1",
        lockKey: "runner-mac:project:proj-frosttd:unity-editor",
        runnerId: "runner-mac",
        scope: "project",
        projectId: "proj-frosttd",
        resourceName: "unity-editor",
        holderRunId: "run-1",
        holderTaskId: "t-client",
        leaseToken: "lease-1",
        leaseExpiresAt: now + 300_000,
        acquiredAt: now,
      },
    ],
    runnerTokens: [],
    skills: [
      {
        id: "skill-1",
        slug: "unity-compile-guard",
        scope: "studio",
        projectId: null,
        name: "Unity 编译守卫",
        description: "修改 C# 脚本后必须通过编译检查",
        version: 1,
        contentMd: "# Unity Compile Guard",
        bundlePath: null,
        contentHash: "hash-1",
        requiredTools: [],
        requiredLocks: ["unity-editor"],
        createdAt: now,
        updatedAt: now,
      },
    ],
    roles: [
      {
        id: "role-client",
        slug: "client-dev",
        name: "客户端程序",
        department: "engineering",
        tier: "specialist",
        systemPrompt: "负责客户端开发",
        skillIds: ["skill-1"],
        defaultAgentId: "codex",
        defaultModel: null,
        defaultEffort: null,
        requiredCapabilities: [],
        defaultWorkspaceMode: "shared_locked",
        permissions: {
          canCreateTask: false,
          canAssignTask: false,
          canApproveInternalGate: false,
          canApproveProducerGate: false,
        },
      },
    ],
    members: [
      {
        id: "member-dev",
        kind: "agent",
        displayName: "客户端程序-Codex",
        roleProfileId: "role-client",
        userId: null,
        preferredRunnerId: "runner-mac",
        agentOverride: { agentId: "codex" },
        isActive: true,
      },
      {
        id: "member-ui",
        kind: "agent",
        displayName: "UI美术-Claude",
        roleProfileId: "role-client",
        userId: null,
        preferredRunnerId: "runner-mac",
        agentOverride: { agentId: "claude" },
        isActive: true,
      },
    ],
    calls: [],
  };
}

export function installFetchMock(state: MockBackendState) {
  const jsonResponse = (data: unknown, status = 200) =>
    new Response(JSON.stringify(data), {
      status,
      headers: { "Content-Type": "application/json" },
    });

  return vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async (input, init) => {
      const rawUrl = typeof input === "string" ? input : input.toString();
      const url = new URL(rawUrl, "http://localhost");
      const method = (init?.method ?? "GET").toUpperCase();
      const bodyText =
        typeof init?.body === "string" ? init.body : undefined;
      const body = bodyText ? JSON.parse(bodyText) : undefined;

      state.calls.push({ method, path: url.pathname, search: url.search, body });

      if (method === "GET" && url.pathname === "/healthz") {
        return jsonResponse(
          state.healthz ?? {
            status: "ok",
            uptimeSec: 10,
            runnersOnline: 0,
            serverStartedAt: Date.now(),
            serverCodeStale: false,
            buildMismatch: false,
            pendingMigrationsCount: 0,
            webBuildId: "test-build",
            loadedWebBuildId: "test-build",
          },
        );
      }

      if (method === "GET" && url.pathname === "/api/auth/me") {
        if (!state.authenticated) {
          return jsonResponse({ error: "UNAUTHORIZED", message: "Auth required" }, 401);
        }
        return jsonResponse({
          user: state.user,
          producerMemberId: state.producerMemberId,
        });
      }

      if (method === "POST" && url.pathname === "/api/auth/login") {
        state.authenticated = true;
        return jsonResponse({
          user: state.user,
          producerMemberId: state.producerMemberId,
        });
      }

      if (method === "POST" && url.pathname === "/api/auth/logout") {
        state.authenticated = false;
        return jsonResponse({ ok: true });
      }

      if (method === "GET" && url.pathname === "/api/projects") {
        return jsonResponse({ projects: state.projects });
      }

      if (method === "POST" && url.pathname === "/api/projects/create-from-idea") {
        const input = body as { name?: string; idea: string; genre?: string; artStyle?: string };
        const now = Date.now();
        const pid = `proj-idea-${now}`;
        const did = `disc-idea-${now}`;
        const newProj: Project = {
          id: pid,
          slug: `idea-${now}`,
          name: input.name?.trim() || "星际冰霜塔防",
          description: input.idea,
          engineType: "web",
          priority: 80,
          status: "active",
          defaultWorkspaceMode: "shared_locked",
          baseBranch: "main",
          gitRemote: "origin",
          artifactRetentionDays: 14,
          settings: {
            genre: input.genre ?? "tower_defense",
            artStyle: input.artStyle ?? "明快现代风",
            starterIdea: input.idea,
            starterWebDir: "/tmp/mock-games/idea",
          },
          createdAt: now,
          updatedAt: now,
        };
        const newDisc: Discussion = {
          id: did,
          projectId: pid,
          title: `${newProj.name} · 创作对话`,
          topicMd: input.idea,
          summaryMd: "",
          mode: "editable",
          status: "open",
          capabilityIds: ["skill-unity"],
          preferredAgentId: null,
          runnerId: "runner-mac",
          externalSessionId: null,
          activeRunId: null,
          attachmentIds: [],
          promotedTaskId: null,
          promotedWorkflowRunId: null,
          createdByUserId: state.user.id,
          createdAt: now,
          updatedAt: now,
        };
        const newBp: ProjectBlueprint = {
          projectId: pid,
          stage: "concept_review",
          ideaMd: input.idea,
          conceptDocMd: `# 《${newProj.name}》总方案\n\n- 核心创意：${input.idea}`,
          techDocMd: "",
          artDocMd: "",
          gameplayDocMd: "",
          qaDocMd: "",
          plannedTasks: [],
          revisionHistory: [],
          discussionId: did,
          activeWorkflowRunId: null,
          pendingAiAction: null,
          updatedAt: now,
        };
        state.projects = [...state.projects, newProj];
        state.discussions = [newDisc, ...(state.discussions ?? [])];
        state.discussionMessages = {
          ...(state.discussionMessages ?? {}),
          [did]: [
            {
              id: `dm-welcome-${now}`,
              discussionId: did,
              senderKind: "agent",
              senderUserId: null,
              senderLabel: "创作助手",
              agentId: null,
              capabilityIds: [],
              bodyMd: "已为你生成第 1 版可玩原型与总概念方案！",
              attachmentIds: [],
              toolEvents: [],
              createdAt: now,
            },
          ],
        };
        state.blueprints = { ...(state.blueprints ?? {}), [pid]: newBp };
        return jsonResponse(
          {
            project: newProj,
            binding: null,
            discussion: newDisc,
            blueprint: newBp,
            previewUrl: `/sandbox/projects/${pid}/preview/`,
            aiDispatched: false,
            warning: null,
          },
          201,
        );
      }

      if (
        method === "GET" &&
        url.pathname.startsWith("/api/projects/") &&
        url.pathname.endsWith("/artifacts")
      ) {
        const pid = decodeURIComponent(url.pathname.split("/")[3] ?? "");
        const proj = state.projects.find((p) => p.id === pid);
        const hasLiveWebPreview = Boolean(proj?.settings?.starterWebDir);
        return jsonResponse({
          artifacts: Object.values(state.artifacts).filter((a) => a.projectId === pid),
          hasLiveWebPreview,
          liveWebPreviewUrl: hasLiveWebPreview ? `/sandbox/projects/${pid}/preview/` : null,
        });
      }

      if (
        url.pathname.startsWith("/api/projects/") &&
        url.pathname.includes("/blueprint")
      ) {
        const pid = decodeURIComponent(url.pathname.split("/")[3] ?? "");
        const sub = url.pathname.split("/")[5] ?? "";
        state.blueprints = state.blueprints ?? {};
        if (!state.blueprints[pid]) {
          state.blueprints[pid] = {
            projectId: pid,
            stage: "concept_review",
            ideaMd: "默认测试构想",
            conceptDocMd: "# 默认总方案",
            techDocMd: "",
            artDocMd: "",
            gameplayDocMd: "",
            qaDocMd: "",
            plannedTasks: [],
            revisionHistory: [],
            discussionId: null,
            activeWorkflowRunId: null,
            pendingAiAction: null,
            updatedAt: Date.now(),
          };
        }
        const bp = state.blueprints[pid]!;
        if (method === "GET" && !sub) {
          return jsonResponse({ blueprint: bp });
        }
        if (method === "PATCH" && !sub) {
          const patch = (body ?? {}) as Partial<ProjectBlueprint>;
          state.blueprints[pid] = { ...bp, ...patch, updatedAt: Date.now() };
          return jsonResponse({ blueprint: state.blueprints[pid] });
        }
        if (method === "POST" && sub === "generate-specs") {
          state.blueprints[pid] = {
            ...bp,
            stage: "blueprints",
            techDocMd: "# 技术实现方案\n- 自包含 Canvas 主循环",
            artDocMd: "# 美术与界面方案\n- 冰蓝减速高光特效",
            gameplayDocMd: "# 玩法与数值设计\n- 3层叠加触发冻结",
            qaDocMd: "# QA 测试验收方案\n- 零控制台报错",
            updatedAt: Date.now(),
          };
          return jsonResponse({
            blueprint: state.blueprints[pid],
            humanMessage: null,
            dispatched: false,
            warning: null,
          });
        }
        if (method === "POST" && sub === "generate-tasks") {
          state.blueprints[pid] = {
            ...bp,
            stage: "task_plan",
            plannedTasks: [
              {
                key: "core-tower",
                title: "编写冰霜与火焰防御塔核心机制",
                description: "落实 3 层冻结规则",
                discipline: "tech",
                taskType: "code",
                capabilitySlugs: ["gameplay-code-impl"],
                dependsOnKeys: [],
                acceptanceCriteria: "可玩且冻结生效",
                requireGate: false,
              },
            ],
            updatedAt: Date.now(),
          };
          return jsonResponse({
            blueprint: state.blueprints[pid],
            humanMessage: null,
            dispatched: false,
            warning: null,
          });
        }
        if (method === "POST" && sub === "launch") {
          const now = Date.now();
          const wfRun: WorkflowRun = {
            id: `wf-bp-${now}`,
            templateId: null,
            templateName: "游戏创作流水线",
            projectId: pid,
            epicTaskId: `t-epic-${now}`,
            sourceDiscussionId: bp.discussionId,
            title: "自动制作执行",
            goalMd: "",
            status: "active",
            createdByUserId: state.user.id,
            createdAt: now,
            updatedAt: now,
          };
          const stageTask: Task = {
            id: `t-bp-child-${now}`,
            projectId: pid,
            parentTaskId: wfRun.epicTaskId,
            title: bp.plannedTasks[0]?.title ?? "核心实现",
            description: "执行蓝图任务",
            acceptanceCriteria: "",
            taskType: "code",
            priority: "p1",
            assigneeMemberId: "member-auto-worker",
            creatorMemberId: state.producerMemberId,
            reviewerMemberId: null,
            status: "ready",
            workspaceMode: "inherit",
            epicBranch: null,
            requiredLocks: [],
            requireFinalGate: false,
            workflowRunId: wfRun.id,
            progressPct: 0,
            statusSummary: "已就绪",
            activeRunId: null,
            createdAt: now,
            updatedAt: now,
          };
          state.tasks = [...state.tasks, stageTask];
          state.workflowRuns = [wfRun, ...(state.workflowRuns ?? [])];
          state.blueprints[pid] = {
            ...bp,
            stage: "executing",
            activeWorkflowRunId: wfRun.id,
            updatedAt: now,
          };
          return jsonResponse(
            {
              blueprint: state.blueprints[pid],
              workflowRun: wfRun,
              epicTask: { ...stageTask, id: wfRun.epicTaskId, taskType: "epic", status: "in_progress" },
              stageTasks: [stageTask],
            },
            201,
          );
        }
        if (method === "POST" && sub === "revise") {
          const input = body as { targetDoc: ProjectBlueprint["revisionHistory"][number]["targetDoc"]; note: string };
          const now = Date.now();
          const rev = {
            id: `rev-${now}`,
            targetDoc: input.targetDoc,
            note: input.note,
            createdTaskId: `t-rev-${now}`,
            notifiedRunIds: [],
            createdAt: now,
          };
          state.blueprints[pid] = {
            ...bp,
            revisionHistory: [rev, ...bp.revisionHistory],
            updatedAt: now,
          };
          return jsonResponse({
            blueprint: state.blueprints[pid],
            revision: rev,
            createdTask: null,
            notifiedRunIds: [],
          });
        }
      }

      if (method === "GET" && url.pathname === "/api/inbox") {
        return jsonResponse({
          blockers: state.blockers.filter((b) => b.status === "open"),
          gates: state.gates.filter((g) => g.status === "pending"),
        });
      }

      if (method === "GET" && url.pathname.startsWith("/api/artifacts/")) {
        const id = decodeURIComponent(url.pathname.split("/")[3] ?? "");
        const art = state.artifacts[id];
        if (!art) {
          return jsonResponse({ error: "NOT_FOUND", message: "missing" }, 404);
        }
        return jsonResponse({ artifact: art });
      }

      if (
        method === "POST" &&
        url.pathname.startsWith("/api/blockers/") &&
        url.pathname.endsWith("/resolve")
      ) {
        const id = decodeURIComponent(url.pathname.split("/")[3] ?? "");
        const blocker = state.blockers.find((b) => b.id === id)!;
        blocker.status = "resolved";
        blocker.resolutionNote = (body as { resolutionNote?: string })?.resolutionNote ?? "";
        const task = state.tasks.find((t) => t.id === blocker.taskId)!;
        task.status = "in_progress";
        return jsonResponse({ blocker, task, wakeRunId: "run-1" });
      }

      if (
        method === "POST" &&
        url.pathname.startsWith("/api/gates/") &&
        url.pathname.endsWith("/decide")
      ) {
        const id = decodeURIComponent(url.pathname.split("/")[3] ?? "");
        const gate = state.gates.find((g) => g.id === id)!;
        const payload = body as {
          decision: "approved" | "changes_requested" | "rejected";
          comment?: string;
          responsePayload?: Record<string, unknown> | null;
        };
        gate.status = payload.decision;
        gate.responseComment = payload.comment ?? null;
        gate.responsePayload = payload.responsePayload ?? null;
        const task = state.tasks.find((t) => t.id === gate.taskId)!;
        task.status = payload.decision === "approved" ? "done" : "changes_requested";
        return jsonResponse({
          gate,
          task,
          wakeRunId: null,
          createdFinalGate: null,
          blocker: null,
        });
      }

      if (
        method === "GET" &&
        url.pathname.startsWith("/api/projects/") &&
        url.pathname.endsWith("/dag")
      ) {
        const pid = decodeURIComponent(url.pathname.split("/")[3] ?? "");
        return jsonResponse({
          tasks: state.tasks.filter((t) => t.projectId === pid),
          dependencies: state.dependencies.filter((d) => d.projectId === pid),
        });
      }

      if (
        method === "POST" &&
        url.pathname.startsWith("/api/projects/") &&
        url.pathname.endsWith("/tasks")
      ) {
        const pid = decodeURIComponent(url.pathname.split("/")[3] ?? "");
        const input = body as {
          title: string;
          description?: string;
          taskType: Task["taskType"];
          priority?: Task["priority"];
          dependsOnTaskIds?: string[];
        };
        const created: Task = {
          id: `t-new-${state.tasks.length + 1}`,
          projectId: pid,
          parentTaskId: null,
          title: input.title,
          description: input.description ?? "",
          acceptanceCriteria: "",
          taskType: input.taskType,
          priority: input.priority ?? "p2",
          assigneeMemberId: null,
          creatorMemberId: state.producerMemberId,
          reviewerMemberId: null,
          status: "ready",
          workspaceMode: "inherit",
          epicBranch: null,
          requiredLocks: [],
          requireFinalGate: false,
          progressPct: 0,
          statusSummary: "",
          activeRunId: null,
          createdAt: Date.now(),
          updatedAt: Date.now(),
        };
        state.tasks.push(created);
        for (const depId of input.dependsOnTaskIds ?? []) {
          state.dependencies.push({
            id: `dep-${state.dependencies.length + 1}`,
            projectId: pid,
            taskId: created.id,
            dependsOnTaskId: depId,
            condition: "done",
          });
        }
        return jsonResponse({ task: created }, 201);
      }

      if (method === "GET" && url.pathname === "/api/chats") {
        return jsonResponse({ chats: state.chats });
      }

      if (
        method === "GET" &&
        url.pathname.startsWith("/api/tasks/") &&
        url.pathname.endsWith("/messages")
      ) {
        const tid = decodeURIComponent(url.pathname.split("/")[3] ?? "");
        const kind =
          url.searchParams.get("kind") === "structured_thread"
            ? "structured_thread"
            : "task_session";
        const direction =
          url.searchParams.get("direction") === "desc" ? "desc" : "asc";
        const limit = Math.max(
          1,
          Number.parseInt(url.searchParams.get("limit") ?? "50", 10) || 50,
        );
        const cursor = url.searchParams.get("cursor");
        const allItems =
          kind === "structured_thread"
            ? (state.structuredMessagesByTask?.[tid] ?? [])
            : (state.messagesByTask[tid] ?? []);

        let items = allItems;
        let nextCursor: string | null = null;
        if (direction === "desc") {
          let endIdx = allItems.length;
          if (cursor) {
            const parts = cursor.split(":");
            const parsedIdx = Number.parseInt(parts[1] ?? "", 10);
            if (Number.isFinite(parsedIdx)) {
              endIdx = Math.max(0, Math.min(allItems.length, parsedIdx));
            }
          }
          const startIdx = Math.max(0, endIdx - limit);
          items = allItems.slice(startIdx, endIdx);
          nextCursor =
            startIdx > 0 && items.length > 0
              ? `${items[0]!.createdAt}:${startIdx}`
              : null;
        } else {
          let startIdx = 0;
          if (cursor) {
            const idx = allItems.findIndex((m) => m.id === cursor);
            if (idx >= 0) {
              startIdx = idx + 1;
            }
          }
          const endIdx = Math.min(allItems.length, startIdx + limit);
          items = allItems.slice(startIdx, endIdx);
          nextCursor =
            endIdx < allItems.length && items.length > 0
              ? items[items.length - 1]!.id
              : null;
        }

        return jsonResponse({
          conversation: {
            id: `conv-${tid}-${kind}`,
            projectId: "proj-frosttd",
            taskId: tid,
            kind,
            createdAt: 1_765_000_000_000,
          },
          items,
          nextCursor,
        });
      }

      if (
        method === "POST" &&
        url.pathname.startsWith("/api/messages/") &&
        url.pathname.endsWith("/reply")
      ) {
        if (state.failNextReply) {
          state.failNextReply = false;
          return jsonResponse(
            { error: "REPLY_FAILED", message: "回复投递失败：模拟网络异常" },
            500,
          );
        }
        const msgId = decodeURIComponent(url.pathname.split("/")[3] ?? "");
        const input = body as { replyMd: string; memberId?: string };
        let targetTid = "t-client";
        let targetConvId = "conv-t-client-structured_thread";
        let turnPairId: string | null = null;
        let isStructured = false;
        for (const [tid, list] of Object.entries(
          state.structuredMessagesByTask ?? {},
        )) {
          const found = list.find((m) => m.id === msgId);
          if (found) {
            targetTid = tid;
            targetConvId = found.conversationId;
            turnPairId = found.turnPairId;
            isStructured = true;
            break;
          }
        }
        const replyMessage = {
          id: `reply-${Date.now()}-${Math.random()}`,
          conversationId: targetConvId,
          senderMemberId: input.memberId ?? state.producerMemberId,
          senderKind: "human" as const,
          msgType: "reply" as const,
          bodyMd: input.replyMd,
          payload: {},
          sourceExternalId: null,
          turnPairId,
          replyToMessageId: msgId,
          createdAt: Date.now(),
        };
        if (isStructured && state.structuredMessagesByTask) {
          state.structuredMessagesByTask[targetTid] = [
            ...(state.structuredMessagesByTask[targetTid] ?? []),
            replyMessage,
          ];
        } else {
          state.messagesByTask[targetTid] = [
            ...(state.messagesByTask[targetTid] ?? []),
            replyMessage,
          ];
        }
        return jsonResponse({ replyMessage, wokeRunId: null });
      }

      if (
        method === "POST" &&
        url.pathname.startsWith("/api/tasks/") &&
        url.pathname.endsWith("/chat")
      ) {
        const tid = decodeURIComponent(url.pathname.split("/")[3] ?? "");
        const input = body as { messageMd: string; mode: "queue" | "interrupt" };
        const msg = {
          id: `msg-${Date.now()}-${Math.random()}`,
          conversationId: `conv-${tid}`,
          senderMemberId: state.producerMemberId,
          senderKind: "human" as const,
          msgType: "chat" as const,
          bodyMd: input.messageMd,
          payload: { mode: input.mode },
          sourceExternalId: null,
          turnPairId: null,
          replyToMessageId: null,
          createdAt: Date.now(),
        };
        state.messagesByTask[tid] = [...(state.messagesByTask[tid] ?? []), msg];
        return jsonResponse({
          ok: true,
          delivered: true,
          queuedOffline: false,
          mode: input.mode,
          runId: "run-1",
          message: msg,
        });
      }

      if (
        method === "POST" &&
        url.pathname.startsWith("/api/tasks/") &&
        url.pathname.endsWith("/cancel")
      ) {
        const tid = decodeURIComponent(url.pathname.split("/")[3] ?? "");
        const task = state.tasks.find((t) => t.id === tid)!;
        task.status = "cancelled";
        return jsonResponse({
          task,
          cancelledTaskIds: [tid],
          cancelledRunIds: ["run-1"],
        });
      }

      if (method === "GET" && url.pathname === "/api/runners") {
        return jsonResponse({ runners: state.runners });
      }

      if (method === "GET" && url.pathname === "/api/locks") {
        return jsonResponse({ locks: state.locks, waitQueue: [] });
      }

      if (method === "GET" && url.pathname === "/api/runner-tokens") {
        return jsonResponse({ tokens: state.runnerTokens });
      }

      if (method === "POST" && url.pathname === "/api/runner-tokens") {
        const input = body as { name: string };
        const created = {
          id: "tok-1",
          name: input.name,
          plainToken: "gst_runner_plain_secret_token_999",
        };
        state.runnerTokens.unshift({
          id: created.id,
          name: created.name,
          runnerId: null,
          revokedAt: null,
          createdAt: Date.now(),
        });
        return jsonResponse(created, 201);
      }

      if (method === "POST" && url.pathname === "/api/locks/force-release") {
        const input = body as { lockKey?: string };
        state.locks = state.locks.filter((l) => l.lockKey !== input.lockKey);
        return jsonResponse({
          ok: true,
          lockKey: input.lockKey ?? "",
          grantedNextRunIds: [],
        });
      }

      if (method === "GET" && url.pathname === "/api/skills") {
        return jsonResponse({ skills: state.skills });
      }

      if (method === "POST" && url.pathname === "/api/skills") {
        const input = body as {
          slug: string;
          scope: Skill["scope"];
          projectId?: string | null;
          name: string;
          description?: string;
          contentMd: string;
          requiredTools?: string[];
          requiredLocks?: string[];
        };
        const created: Skill = {
          id: `skill-${state.skills.length + 1}`,
          slug: input.slug,
          scope: input.scope,
          projectId: input.projectId ?? null,
          name: input.name,
          description: input.description ?? "",
          version: 1,
          contentMd: input.contentMd,
          bundlePath: null,
          contentHash: `hash-${state.skills.length + 1}`,
          requiredTools: input.requiredTools ?? [],
          requiredLocks: input.requiredLocks ?? [],
          createdAt: Date.now(),
          updatedAt: Date.now(),
        };
        state.skills.push(created);
        return jsonResponse({ skill: created }, 201);
      }

      if (method === "GET" && url.pathname === "/api/roles") {
        return jsonResponse({ roles: state.roles });
      }

      if (method === "GET" && url.pathname === "/api/members") {
        return jsonResponse({ members: state.members });
      }

      if (method === "PATCH" && url.pathname === "/api/auth/me") {
        const input = body as { username?: string; displayName?: string };
        state.user = {
          ...state.user,
          ...(input.username ? { username: input.username } : {}),
          ...(input.displayName ? { displayName: input.displayName } : {}),
        };
        return jsonResponse({
          user: state.user,
          producerMemberId: state.producerMemberId,
        });
      }

      if (method === "POST" && url.pathname === "/api/auth/change-password") {
        state.user = { ...state.user, mustChangePassword: false };
        return jsonResponse({ ok: true, user: state.user });
      }

      if (method === "GET" && url.pathname === "/api/users") {
        return jsonResponse({ users: state.users ?? [state.user] });
      }

      if (method === "POST" && url.pathname === "/api/users") {
        const input = body as Record<string, any>;
        const created: User = {
          id: `user-${Date.now()}`,
          username: input.username,
          displayName: input.displayName,
          role: input.role ?? "member",
          isActive: true,
          mustChangePassword: true,
          allProjects: Boolean(input.allProjects),
          permissions: input.permissions ?? ["view"],
          projectAccess: [],
          createdAt: Date.now(),
        };
        state.users = [...(state.users ?? [state.user]), created];
        return jsonResponse({ user: created }, 201);
      }

      if (
        method === "POST" &&
        url.pathname.startsWith("/api/runners/") &&
        url.pathname.endsWith("/inspect-path")
      ) {
        const input = body as { localPath: string };
        return jsonResponse({
          inspection: {
            ok: true,
            localPath: input.localPath,
            exists: true,
            isDirectory: true,
            isGitRepo: true,
            detectedEngine: "unity",
            hasAgentsMd: true,
            discoveredSkills: [
              {
                slug: "fui-cli",
                name: "fui-cli",
                description: "UI 原型工作流",
                contentMd: "# FUI",
                sourcePath: ".agents/skills/fui-cli/SKILL.md",
                category: "art",
                requiredLocks: ["unity-editor"],
                requiredTools: [],
                tags: ["art"],
              },
            ],
          },
        });
      }

      if (method === "POST" && url.pathname === "/api/projects/quick-setup") {
        const input = body as Record<string, any>;
        const proj: Project = {
          id: `proj-${input.slug}`,
          slug: input.slug,
          name: input.name,
          description: input.description ?? "",
          engineType: input.engineType ?? "unity",
          priority: input.priority ?? 80,
          status: "active",
          defaultWorkspaceMode: "shared_locked",
          baseBranch: "main",
          gitRemote: "origin",
          artifactRetentionDays: 30,
          settings: {},
          createdAt: Date.now(),
          updatedAt: Date.now(),
        };
        state.projects = [...state.projects, proj];
        return jsonResponse(
          { project: proj, binding: null, syncedSkills: [], syncWarning: null },
          201,
        );
      }

      if (method === "GET" && url.pathname === "/api/workflows/templates") {
        return jsonResponse({ templates: state.workflowTemplates ?? [] });
      }

      if (method === "GET" && url.pathname === "/api/workflows/runs") {
        return jsonResponse({ runs: state.workflowRuns ?? [] });
      }

      if (method === "POST" && url.pathname === "/api/workflows/runs") {
        const input = body as Record<string, any>;
        const wfRun: WorkflowRun = {
          id: `wf-run-${Date.now()}`,
          templateId: input.templateId ?? null,
          templateName: "新玩法 / 新功能端到端",
          projectId: input.projectId,
          epicTaskId: `t-epic-${Date.now()}`,
          sourceDiscussionId: input.sourceDiscussionId ?? null,
          title: input.title,
          goalMd: input.goalMd ?? "",
          status: "active",
          createdByUserId: state.user.id,
          createdAt: Date.now(),
          updatedAt: Date.now(),
        };
        state.workflowRuns = [wfRun, ...(state.workflowRuns ?? [])];
        return jsonResponse(
          {
            workflowRun: wfRun,
            epicTask: {
              id: wfRun.epicTaskId,
              projectId: wfRun.projectId,
              parentTaskId: null,
              title: wfRun.title,
              description: wfRun.goalMd,
              acceptanceCriteria: "",
              taskType: "epic",
              priority: "p1",
              assigneeMemberId: null,
              creatorMemberId: state.producerMemberId,
              reviewerMemberId: null,
              status: "in_progress",
              workspaceMode: "inherit",
              epicBranch: null,
              requiredLocks: [],
              requireFinalGate: false,
              progressPct: 0,
              statusSummary: "",
              activeRunId: null,
              createdAt: Date.now(),
              updatedAt: Date.now(),
            },
            stageTasks: [],
            dependencies: [],
          },
          201,
        );
      }

      if (method === "GET" && url.pathname === "/api/discussions") {
        return jsonResponse({ discussions: state.discussions ?? [] });
      }

      if (method === "POST" && url.pathname === "/api/discussions") {
        const input = body as Record<string, any>;
        const disc: Discussion = {
          id: `disc-${Date.now()}`,
          projectId: input.projectId ?? null,
          title: input.title,
          topicMd: input.topicMd ?? "",
          summaryMd: "",
          mode: input.mode ?? "readonly_plan",
          status: "open",
          capabilityIds: input.capabilityIds ?? [],
          preferredAgentId: null,
          runnerId: null,
          externalSessionId: null,
          activeRunId: null,
          attachmentIds: [],
          promotedTaskId: null,
          promotedWorkflowRunId: null,
          createdByUserId: state.user.id,
          createdAt: Date.now(),
          updatedAt: Date.now(),
        };
        state.discussions = [disc, ...(state.discussions ?? [])];
        return jsonResponse({ discussion: disc }, 201);
      }

      if (
        method === "GET" &&
        url.pathname.startsWith("/api/discussions/") &&
        !url.pathname.includes("/attachments")
      ) {
        const did = decodeURIComponent(url.pathname.split("/")[3] ?? "");
        const disc = (state.discussions ?? []).find((d) => d.id === did);
        if (!disc) {
          return jsonResponse({ error: "DISCUSSION_NOT_FOUND" }, 404);
        }
        return jsonResponse({
          discussion: disc,
          messages: state.discussionMessages?.[did] ?? [],
          attachments: state.discussionAttachments?.[did] ?? [],
        });
      }

      if (method === "GET" && url.pathname === "/api/client/connect-info") {
        return jsonResponse({
          port: 3900,
          localUrl: "http://127.0.0.1:3900",
          lanUrls: ["http://192.168.1.88:3900"],
          recommendedMobileUrl: "http://192.168.1.88:3900",
        });
      }

      if (
        method === "GET" &&
        url.pathname === "/api/runtime/status"
      ) {
        const status: RuntimeStatus = state.runtimeStatus ?? {
          available: true,
          appRunning: true,
          reachable: true,
          driverName: "acp",
          runtimeId: "self-hosted-acp",
          appVersion: "2.1.0",
          hosts: [{ id: "local", name: "本机自研 ACP", kind: "local", platform: "darwin" }],
          agents: [
            { id: "opencode2", name: "OpenCode ACP", default: true },
            { id: "antigravity", name: "Antigravity ACP", default: false },
          ],
          providers: [
            {
              id: "opencode2",
              displayName: "OpenCode ACP",
              available: true,
              resolvedPath: "/usr/local/bin/opencode",
              version: "2.1.0",
              supportsHttpMcp: true,
              supportsStdioMcp: true,
              models: [
                { id: "opencode-go/glm-5.3-flash", name: "GLM 5.3 Flash" },
                { id: "opencode-go/qwen3.8-flash", name: "Qwen 3.8 Flash" },
              ],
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
                { id: "gemini-3-pro", name: "Gemini 3 Pro" },
              ],
            },
          ],
          error: null,
        };
        return jsonResponse({ status });
      }

      if (method === "GET" && url.pathname === "/api/runtime/providers") {
        const providerList = state.runtimeStatus?.providers ?? [
          {
            id: "opencode2",
            displayName: "OpenCode ACP",
            available: true,
            resolvedPath: "/usr/local/bin/opencode",
            version: "2.1.0",
            supportsHttpMcp: true,
            supportsStdioMcp: true,
            models: [
              { id: "opencode-go/glm-5.3-flash", name: "GLM 5.3 Flash" },
              { id: "opencode-go/qwen3.8-flash", name: "Qwen 3.8 Flash" },
            ],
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
              { id: "gemini-3-pro", name: "Gemini 3 Pro" },
            ],
          },
        ];
        return jsonResponse({
          driverName: "acp",
          providers: providerList,
        });
      }

      if (method === "GET" && url.pathname === "/api/runtime/model-catalog") {
        const providerList = state.runtimeStatus?.providers ?? [
          {
            id: "opencode2",
            displayName: "OpenCode ACP",
            available: true,
            resolvedPath: "/usr/local/bin/opencode",
            version: "2.1.0",
            supportsHttpMcp: true,
            supportsStdioMcp: true,
            models: [
              { id: "opencode-go/glm-5.3-flash", name: "GLM 5.3 Flash" },
              { id: "opencode-go/qwen3.8-flash", name: "Qwen 3.8 Flash" },
            ],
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
              { id: "gemini-3-pro", name: "Gemini 3 Pro" },
            ],
          },
        ];
        return jsonResponse({
          providers: providerList.map((p) => ({
            id: p.id,
            displayName: p.displayName,
            available: p.available,
            version: p.version,
            supportsHttpMcp: p.supportsHttpMcp,
            supportsStdioMcp: p.supportsStdioMcp,
            supportsImagePrompt: false,
            supportsEffort: false,
            defaultModelId: p.models?.[0]?.id ?? null,
            capabilities: ["workspace_edit", "mcp_tools"],
            modelCount: p.models?.length ?? 0,
          })),
          models: [],
          overrides: {},
          dispatchSchemaVersion: 3,
          dispatchPreset: "balanced",
          capabilityPools: {
            "reasoning:high": [],
            "coding:medium": [],
            "text:low": [],
            "vision:any": [],
            "image_generation:any": [],
          },
          activityRouting: {},
          discoveredModels: providerList.flatMap((p) =>
            (p.models ?? []).map((m) => ({
              providerId: p.id,
              modelId: m.id,
              displayName: m.name ?? m.id,
              group: p.displayName,
              poolId: p.id,
              defaultEffort: null,
              supportedEfforts: [],
              contextWindowK: null,
              capabilities: ["text", "coding", "reasoning"],
              capabilitySource: "builtin",
              defaultTier: "medium",
              capabilityTiers: {},
              tierSource: "builtin",
              effectiveVision: "none",
              effectiveImageGen: "none",
              effectiveVideoGen: "none",
              enabled: true,
              inPool: false,
              authStatus: "unknown",
              isFreeTier: false,
              isNew: false,
              defaultCells: { text: "medium", coding: "medium", reasoning: "medium" },
            })),
          ),
        });
      }

      if (method === "GET" && url.pathname === "/api/runtime/usage") {
        const nowTs = Date.now();
        return jsonResponse({
          usage: {
            generatedAt: nowTs,
            dailyBudgetUsd: state.studioSettings?.dailyBudgetUsd ?? 0,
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
            items: [
              {
                id: "opencode2",
                providerId: "opencode2",
                displayName: "OpenCode ACP",
                planLabel: "OpenCode ACP 订阅",
                kind: "provider",
                enabled: true,
                available: true,
                roles: ["coordinator"],
                activeModel: "opencode-go/glm-5.3-flash",
                modelsCount: 2,
                version: "2.1.0",
                quota: {
                  availability: "unavailable",
                  source: "unavailable",
                  unit: null,
                  used: null,
                  limit: null,
                  remaining: null,
                  ratio: null,
                  percent: null,
                  level: "unknown",
                  levelLabel: "未知",
                  resetCycle: "unknown",
                  resetAt: null,
                  note: "该订阅暂未提供远端额度接口，额度上限未知",
                },
                localUsage: {
                  todayRuns: 0,
                  cycleRuns: 0,
                  activeRuns: 0,
                  todayTokens: 0,
                  cycleTokens: 0,
                  todayCostUsd: 0,
                  cycleCostUsd: 0,
                  lastUsedAt: null,
                },
                error: null,
              },
              {
                id: "antigravity",
                providerId: "antigravity",
                displayName: "Antigravity ACP",
                planLabel: "Antigravity ACP 订阅",
                kind: "provider",
                enabled: true,
                available: true,
                roles: ["worker"],
                activeModel: "gemini-3-pro",
                modelsCount: 1,
                version: "1.5.25",
                quota: {
                  availability: "unavailable",
                  source: "unavailable",
                  unit: null,
                  used: null,
                  limit: null,
                  remaining: null,
                  ratio: null,
                  percent: null,
                  level: "unknown",
                  levelLabel: "未知",
                  resetCycle: "unknown",
                  resetAt: null,
                  note: "该订阅暂未提供远端额度接口，额度上限未知",
                },
                localUsage: {
                  todayRuns: 0,
                  cycleRuns: 0,
                  activeRuns: 0,
                  todayTokens: 0,
                  cycleTokens: 0,
                  todayCostUsd: 0,
                  cycleCostUsd: 0,
                  lastUsedAt: null,
                },
                error: null,
              },
            ],
          },
        });
      }

      if (
        method === "GET" &&
        /^\/api\/projects\/[^/]+\/scheduling\/tickets$/.test(url.pathname)
      ) {
        const pid = decodeURIComponent(url.pathname.split("/")[3] ?? "");
        const bucket = state.schedulingTicketsByProject?.[pid] ?? {
          tickets: [],
          mergeQueue: [],
        };
        return jsonResponse(bucket);
      }

      if (
        method === "POST" &&
        /^\/api\/projects\/[^/]+\/scheduling\/tickets\/[^/]+\/merge\/(approve|discard)$/.test(
          url.pathname,
        )
      ) {
        const parts = url.pathname.split("/");
        const pid = decodeURIComponent(parts[3] ?? "");
        const tid = decodeURIComponent(parts[6] ?? "");
        const action = parts[8];
        const bucket = state.schedulingTicketsByProject?.[pid] ?? {
          tickets: [],
          mergeQueue: [],
        };
        const item = bucket.mergeQueue.find((m) => m.ticketId === tid);
        const ticket = bucket.tickets.find((t) => t.id === tid);
        if (item) {
          item.status = action === "approve" ? "merged" : "discarded";
          item.updatedAt = Date.now();
        }
        if (ticket) {
          ticket.status = action === "approve" ? "merged" : "stopped";
          ticket.updatedAt = Date.now();
        }
        return jsonResponse({ mergeItem: item ?? null });
      }

      if (
        method === "POST" &&
        /^\/api\/projects\/[^/]+\/scheduling\/tickets\/[^/]+\/retry$/.test(
          url.pathname,
        )
      ) {
        const parts = url.pathname.split("/");
        const pid = decodeURIComponent(parts[3] ?? "");
        const tid = decodeURIComponent(parts[6] ?? "");
        const bucket = state.schedulingTicketsByProject?.[pid] ?? {
          tickets: [],
          mergeQueue: [],
        };
        const ticket = bucket.tickets.find((t) => t.id === tid);
        if (ticket) {
          ticket.status = "queued";
          ticket.retainedReason = null;
          ticket.recovery = null;
          ticket.updatedAt = Date.now();
        }
        return jsonResponse({ ticket: ticket ?? null });
      }

      if (method === "GET" && url.pathname === "/api/studio/settings") {
        const settings: StudioSettings = state.studioSettings ?? {
          dispatcherAgent: "opencode2",
          dispatcherModel: "",
          workerAgent: "antigravity",
          workerModel: "",
          trustLevel: "key_decisions",
          maxAutoHealRounds: 2,
          maxConcurrentWorkers: 3,
          mergeAutoL0: true,
          mergeStrategy: "no_ff",
          updatedAt: Date.now(),
        };
        return jsonResponse({ settings });
      }

      if (method === "PATCH" && url.pathname === "/api/studio/settings") {
        const current: StudioSettings = state.studioSettings ?? {
          dispatcherAgent: "opencode2",
          dispatcherModel: "",
          workerAgent: "antigravity",
          workerModel: "",
          trustLevel: "key_decisions",
          maxAutoHealRounds: 2,
          maxConcurrentWorkers: 3,
          mergeAutoL0: true,
          mergeStrategy: "no_ff",
          updatedAt: Date.now(),
        };
        state.studioSettings = {
          ...current,
          ...(body as Partial<StudioSettings>),
          updatedAt: Date.now(),
        };
        return jsonResponse({ settings: state.studioSettings });
      }

      if (method === "GET" && url.pathname === "/api/dispatch/overview") {
        if (state.dispatchOverview) {
          return jsonResponse(state.dispatchOverview);
        }
        return jsonResponse({
          projects: state.projects.map((p) => ({
            projectId: p.id,
            projectName: p.name,
            slug: p.slug,
            engineType: p.engineType,
            status: p.status === "paused" ? "paused" : "idle",
            activeWorkersCount: 0,
            pendingDecisionCount: 0,
            activeGoal: p.description,
            latestDigest: "",
            repoPath: null,
            orcaEnvironment: "local",
            dispatcherAgent: "opencode2",
            dispatcherModel: "",
            updatedAt: p.updatedAt,
          })),
          pendingDecisions: [],
        });
      }

      if (method === "POST" && url.pathname === "/api/dispatch/projects") {
        const input = (body ?? {}) as { name?: string; idea?: string; engineType?: Project["engineType"] };
        const now = Date.now();
        const pid = `proj-craft-${now}`;
        const created: Project = {
          id: pid,
          slug: `craft-${now}`,
          name: input.name ?? "新游戏",
          description: input.idea ?? "",
          engineType: input.engineType ?? "web",
          priority: 60,
          status: "active",
          defaultWorkspaceMode: "shared_locked",
          baseBranch: "main",
          gitRemote: "origin",
          artifactRetentionDays: 30,
          settings: { starterWebDir: `/tmp/${pid}` },
          createdAt: now,
          updatedAt: now,
        };
        state.projects = [...state.projects, created];
        return jsonResponse({ project: created, thread: null, userMessage: null }, 201);
      }

      if (
        method === "GET" &&
        /^\/api\/projects\/[^/]+\/dispatch$/.test(url.pathname)
      ) {
        const pid = decodeURIComponent(url.pathname.split("/")[3] ?? "");
        const existing = state.dispatchByProject?.[pid];
        if (existing) {
          return jsonResponse(existing);
        }
        const now = Date.now();
        return jsonResponse({
          thread: {
            projectId: pid,
            orcaEnvironment: "local",
            orcaRepoId: null,
            orcaRepoPath: "/Volumes/FData/GameStudio",
            orcaRunId: null,
            dispatcherAgent: "opencode2",
            dispatcherModel: "",
            status: "idle",
            activeGoal: "",
            latestDigest: "",
            lastError: null,
            createdAt: now,
            updatedAt: now,
          },
          messages: [],
          jobs: [],
          skills: state.skills,
        });
      }

      if (
        method === "GET" &&
        /^\/api\/projects\/[^/]+\/dispatch\/trace$/.test(url.pathname)
      ) {
        const pid = decodeURIComponent(url.pathname.split("/")[3] ?? "");
        const custom = state.executionTraceByProject?.[pid];
        if (custom) {
          return jsonResponse(custom);
        }
        const disp = state.dispatchByProject?.[pid];
        const coordAgent =
          disp?.thread.dispatcherAgent ??
          state.studioSettings?.dispatcherAgent ??
          "opencode2";
        const coordModel =
          disp?.thread.effectiveDispatcherModel ??
          disp?.thread.dispatcherModel ??
          state.studioSettings?.dispatcherModel ??
          null;
        const coordModelLabel =
          disp?.thread.effectiveDispatcherModelLabel ??
          (coordModel && coordModel.trim() ? coordModel : "默认模型");
        const jobs = disp?.jobs ?? [];
        const now = Date.now();
        return jsonResponse({
          projectId: pid,
          selectedBatchId: null,
          coordinator: {
            agentId: coordAgent,
            modelId: coordModel && coordModel.trim() ? coordModel : null,
            effectiveModelLabel: coordModelLabel,
            modelSource: coordModel && coordModel.trim() ? "studio_setting" : "executor_default",
            status: disp?.thread.status ?? "idle",
          },
          batches: [],
          nodes: [
            {
              id: "user",
              kind: "user",
              label: "创作者",
              roleLabel: "创作者",
              jobId: null,
              taskTitle: null,
              agentId: "human",
              modelId: null,
              effectiveModelLabel: "人类指令",
              modelTier: null,
              modelSource: "executor_default",
              worktreeMode: null,
              status: "active",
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
              label: "主代理 · 总控",
              roleLabel: "总控",
              jobId: null,
              taskTitle: null,
              agentId: coordAgent,
              modelId: coordModel && coordModel.trim() ? coordModel : null,
              effectiveModelLabel: coordModelLabel,
              modelTier: null,
              modelSource: coordModel && coordModel.trim() ? "studio_setting" : "executor_default",
              worktreeMode: null,
              status: disp?.thread.status ?? "idle",
              attemptNo: null,
              dependsOnJobIds: [],
              startedAt: disp?.thread.createdAt ?? now,
              finishedAt: null,
              durationMs: null,
              deliverablesCount: 0,
              costUsd: 0,
            },
            ...jobs.map((j) => ({
              id: `worker:${j.id}`,
              kind: "worker",
              label: `${j.roleLabel} · ${j.taskTitle}`,
              roleLabel: j.roleLabel,
              jobId: j.id,
              taskTitle: j.taskTitle,
              agentId: j.agentId,
              modelId: j.modelId ?? null,
              effectiveModelLabel:
                j.effectiveModelLabel ?? (j.modelId && j.modelId.trim() ? j.modelId : "默认模型"),
              modelTier: j.modelTier ?? "t2",
              modelSource: j.modelSource ?? (j.modelId ? "explicit" : "executor_default"),
              worktreeMode: j.worktreeMode,
              status: j.status,
              attemptNo: j.attemptNo,
              dependsOnJobIds: j.dependsOnJobIds,
              startedAt: j.startedAt ?? null,
              finishedAt: j.finishedAt ?? null,
              durationMs:
                j.startedAt && j.finishedAt ? Math.max(0, j.finishedAt - j.startedAt) : null,
              deliverablesCount: j.deliverables?.length ?? 0,
              costUsd: j.costUsd ?? 0,
            })),
          ],
          edges: [],
          steps: [],
        });
      }

      if (
        method === "POST" &&
        /^\/api\/projects\/[^/]+\/dispatch\/messages$/.test(url.pathname)
      ) {
        const pid = decodeURIComponent(url.pathname.split("/")[3] ?? "");
        const input = (body ?? {}) as { text: string };
        const now = Date.now();
        state.dispatchByProject = state.dispatchByProject ?? {};
        const cur = state.dispatchByProject[pid] ?? {
          thread: {
            projectId: pid,
            orcaEnvironment: "local",
            orcaRepoId: null,
            orcaRepoPath: "/Volumes/FData/GameStudio",
            orcaRunId: "run-1",
            dispatcherAgent: "opencode2",
            dispatcherModel: "",
            status: "working",
            activeGoal: input.text,
            latestDigest: "",
            lastError: null,
            createdAt: now,
            updatedAt: now,
          },
          messages: [],
          jobs: [],
          skills: state.skills,
        };
        const userMsg = {
          id: `dm-user-${now}`,
          projectId: pid,
          role: "user" as const,
          kind: "text" as const,
          contentMd: input.text,
          payload: {},
          status: "sent" as const,
          decisionChoice: null,
          createdAt: now,
          resolvedAt: null,
        };
        const replyMsg = {
          id: `dm-disp-${now + 1}`,
          projectId: pid,
          role: "dispatcher" as const,
          kind: "text" as const,
          contentMd: "收到！总控已组合能力包并调起后台 Worker。",
          payload: {},
          status: "sent" as const,
          decisionChoice: null,
          createdAt: now + 1,
          resolvedAt: null,
        };
        cur.messages = [...cur.messages, userMsg, replyMsg];
        state.dispatchByProject[pid] = cur;
        return jsonResponse({ userMessage: userMsg, thread: cur.thread }, 202);
      }

      if (
        method === "POST" &&
        /^\/api\/projects\/[^/]+\/dispatch\/decisions\/[^/]+\/resolve$/.test(
          url.pathname,
        )
      ) {
        const parts = url.pathname.split("/");
        const pid = decodeURIComponent(parts[3] ?? "");
        const mid = decodeURIComponent(parts[6] ?? "");
        const input = (body ?? {}) as { choice: string; customNote?: string };
        const cur = state.dispatchByProject?.[pid];
        const msg = cur?.messages.find((m) => m.id === mid);
        if (msg) {
          msg.status = "resolved";
          msg.decisionChoice = input.choice;
          msg.resolvedAt = Date.now();
        }
        return jsonResponse({ message: msg ?? null, thread: cur?.thread ?? null });
      }

      if (
        method === "GET" &&
        /^\/api\/projects\/[^/]+\/dispatch\/workers\/[^/]+\/logs$/.test(
          url.pathname,
        )
      ) {
        const parts = url.pathname.split("/");
        const pid = decodeURIComponent(parts[3] ?? "");
        const jid = decodeURIComponent(parts[6] ?? "");
        const job = state.dispatchByProject?.[pid]?.jobs.find((j) => j.id === jid) ?? null;
        return jsonResponse({
          job,
          messages: state.workerLogsByJob?.[jid] ?? [
            { role: "worker", body: "Worker running checks..." },
          ],
        });
      }

      if (
        method === "POST" &&
        /^\/api\/projects\/[^/]+\/dispatch\/workers\/[^/]+\/(steer|stop)$/.test(
          url.pathname,
        )
      ) {
        const parts = url.pathname.split("/");
        const pid = decodeURIComponent(parts[3] ?? "");
        const jid = decodeURIComponent(parts[6] ?? "");
        const action = parts[7] ?? "";
        const job = state.dispatchByProject?.[pid]?.jobs.find((j) => j.id === jid);
        if (job && action === "stop") {
          job.status = "stopped";
        }
        return jsonResponse({ job: job ?? null });
      }

      if (
        method === "POST" &&
        /^\/api\/projects\/[^/]+\/dispatch\/workers\/[^/]+\/retry$/.test(
          url.pathname,
        )
      ) {
        const parts = url.pathname.split("/");
        const pid = decodeURIComponent(parts[3] ?? "");
        const jid = decodeURIComponent(parts[6] ?? "");
        const input = (body ?? {}) as { mode?: string };
        const job = state.dispatchByProject?.[pid]?.jobs.find((j) => j.id === jid);
        if (job) {
          job.status = "running";
          job.attemptNo += 1;
          job.lastError = null;
          job.resumeMode = input.mode ?? "incremental";
          if (input.mode === "escalate_t3") {
            job.modelTier = "t3";
          }
        }
        return jsonResponse({ job: job ?? null });
      }

      if (
        method === "POST" &&
        /^\/api\/projects\/[^/]+\/dispatch\/recover$/.test(url.pathname)
      ) {
        const pid = decodeURIComponent(url.pathname.split("/")[3] ?? "");
        const d = state.dispatchByProject?.[pid];
        if (d) {
          d.thread.interruptedTurn = null;
          d.thread.status = "planning";
        }
        return jsonResponse({ recovered: true, thread: d?.thread ?? null });
      }

      if (
        method === "POST" &&
        /^\/api\/projects\/[^/]+\/dispatch\/compact$/.test(url.pathname)
      ) {
        const pid = decodeURIComponent(url.pathname.split("/")[3] ?? "");
        const d = state.dispatchByProject?.[pid];
        if (d) {
          d.thread.compactionCount = (d.thread.compactionCount ?? 0) + 1;
        }
        return jsonResponse({
          compaction: {
            id: `comp-${Date.now()}`,
            projectId: pid,
            seqNo: d?.thread.compactionCount ?? 1,
            coveredMessageCount: 6,
            coveredFromAt: null,
            coveredToAt: null,
            summaryMd: "归档摘要",
            constraintsAdded: [],
            openItems: [],
            sourceRefs: [],
            estimatedTokensSaved: 420,
            createdAt: Date.now(),
          },
          thread: d?.thread ?? null,
        });
      }

      if (
        method === "POST" &&
        /^\/api\/projects\/[^/]+\/knowledge\/ledgers\/refresh$/.test(url.pathname)
      ) {
        const pid = decodeURIComponent(url.pathname.split("/")[3] ?? "");
        const ledgers = state.ledgersByProject?.[pid] ?? {
          workspaceRoot: `/mock/${pid}`,
          constraintsPath: "docs/_ledger/CONSTRAINTS.md",
          repoMapPath: "docs/_ledger/REPO_MAP.md",
          stateDigestPath: "docs/_ledger/STATE_DIGEST.md",
          constraintsMd: "# 约束",
          repoMapMd: "# 地图",
          stateDigestMd: "# 状态",
          updatedAt: Date.now(),
        };
        return jsonResponse(ledgers);
      }

      if (
        method === "GET" &&
        /^\/api\/projects\/[^/]+\/knowledge\/ledgers$/.test(url.pathname)
      ) {
        const pid = decodeURIComponent(url.pathname.split("/")[3] ?? "");
        return jsonResponse(
          state.ledgersByProject?.[pid] ?? {
            workspaceRoot: `/mock/${pid}`,
            constraintsPath: "docs/_ledger/CONSTRAINTS.md",
            repoMapPath: "docs/_ledger/REPO_MAP.md",
            stateDigestPath: "docs/_ledger/STATE_DIGEST.md",
            constraintsMd: "# 约束",
            repoMapMd: "# 地图",
            stateDigestMd: "# 状态",
            updatedAt: Date.now(),
          },
        );
      }

      if (
        method === "PATCH" &&
        /^\/api\/projects\/[^/]+\/knowledge\/status$/.test(url.pathname)
      ) {
        const pid = decodeURIComponent(url.pathname.split("/")[3] ?? "");
        const input = (body ?? {}) as { path: string; status: KnowledgeDocStatus };
        const listing = state.knowledgeByProject?.[pid];
        const item = listing?.items.find((i) => i.path === input.path);
        if (item) {
          item.docStatus = input.status;
        }
        return jsonResponse({
          item: item ?? null,
          content: state.knowledgeContents?.[`${pid}:${input.path}`] ?? "",
        });
      }

      if (
        method === "POST" &&
        /^\/api\/projects\/[^/]+\/evolution\/reflect$/.test(url.pathname)
      ) {
        return jsonResponse({ proposals: state.evolutionProposals ?? [] });
      }

      if (
        method === "POST" &&
        /^\/api\/evolution\/proposals\/[^/]+\/(approve|reject)$/.test(
          url.pathname,
        )
      ) {
        const parts = url.pathname.split("/");
        const propId = decodeURIComponent(parts[4] ?? "");
        const action = parts[5] ?? "";
        const nextStatus = action === "approve" ? "approved" : "rejected";
        if (state.dispatchOverview?.pendingEvolutions) {
          state.dispatchOverview.pendingEvolutions =
            state.dispatchOverview.pendingEvolutions.filter((e) => e.id !== propId);
          state.dispatchOverview.pendingEvolutionCount =
            state.dispatchOverview.pendingEvolutions.length;
        }
        const matched = (state.evolutionProposals ?? []).find((e) => e.id === propId);
        if (matched) matched.status = nextStatus;
        return jsonResponse({
          proposal: matched ?? { id: propId, status: nextStatus },
        });
      }

      if (
        method === "GET" &&
        /^\/api\/projects\/[^/]+\/knowledge$/.test(url.pathname)
      ) {
        const pid = decodeURIComponent(url.pathname.split("/")[3] ?? "");
        return jsonResponse(
          state.knowledgeByProject?.[pid] ?? {
            workspaceRoot: `/mock/${pid}`,
            counts: { all: 0, design: 0, tech: 0, art: 0, qa: 0, general: 0 },
            items: [],
          },
        );
      }

      if (
        method === "GET" &&
        /^\/api\/projects\/[^/]+\/knowledge\/file$/.test(url.pathname)
      ) {
        const pid = decodeURIComponent(url.pathname.split("/")[3] ?? "");
        const docPath = url.searchParams.get("path") ?? "";
        const listing = state.knowledgeByProject?.[pid];
        const item = listing?.items.find((i) => i.path === docPath);
        if (!item) {
          return jsonResponse(
            { error: "KNOWLEDGE_FILE_NOT_FOUND", message: docPath },
            404,
          );
        }
        return jsonResponse({
          item,
          content:
            state.knowledgeContents?.[`${pid}:${docPath}`] ??
            `# ${item.title}\n\nMock content for ${docPath}`,
        });
      }

      if (
        method === "POST" &&
        /^\/api\/projects\/[^/]+\/knowledge\/file$/.test(url.pathname)
      ) {
        const pid = decodeURIComponent(url.pathname.split("/")[3] ?? "");
        const input = (body ?? {}) as {
          category: KnowledgeCategory;
          fileName: string;
          content: string;
        };
        const cleanName = input.fileName.trim();
        const relPath =
          input.category === "general"
            ? `docs/${cleanName}`
            : `docs/${input.category}/${cleanName}`;
        const newItem: ProjectKnowledgeItem = {
          path: relPath,
          name: cleanName,
          title: cleanName,
          category: input.category,
          kind: cleanName.endsWith(".json") ? "json" : "markdown",
          sizeBytes: input.content.length,
          updatedAt: Date.now(),
          excerpt: input.content.slice(0, 120),
        };
        state.knowledgeByProject = state.knowledgeByProject ?? {};
        const cur = state.knowledgeByProject[pid] ?? {
          workspaceRoot: `/mock/${pid}`,
          counts: { all: 0, design: 0, tech: 0, art: 0, qa: 0, general: 0 },
          items: [],
        };
        cur.items.unshift(newItem);
        cur.counts.all += 1;
        cur.counts[input.category] += 1;
        state.knowledgeByProject[pid] = cur;
        state.knowledgeContents = state.knowledgeContents ?? {};
        state.knowledgeContents[`${pid}:${relPath}`] = input.content;
        return jsonResponse({ item: newItem, content: input.content }, 201);
      }

      return jsonResponse({ error: "NOT_FOUND", message: url.pathname }, 404);
    });
}

export async function openAccountMenu(user: ReturnType<typeof userEvent.setup>) {
  const trigger = await screen.findByTestId("account-menu-trigger");
  await user.click(trigger);
  return screen.findByTestId("account-menu-popover");
}

export function seedProjectChatStartup(projectId = "proj-frosttd") {
  window.localStorage.setItem("gamestudio_v3_startup", "last_location");
  window.localStorage.setItem("gamestudio_selected_project_id", projectId);
  window.localStorage.setItem("gamestudio_active_tab", "chat");
  window.localStorage.setItem("gamestudio_project_view", "chat");
}

export function createWebAppHarness() {
  let switchTestTab: ((tab: StudioTab) => void) | null = null;

  function TestTabBridge() {
    const studio = useStudio();
    switchTestTab = studio.setActiveTab;
    return null;
  }

  function setupLifecycle() {
    beforeEach(() => {
      window.localStorage.clear();
      resetAllProjectsSubViewForTests();
      resetInboxCategoryFilterForTests();
      Element.prototype.scrollIntoView = vi.fn();
      MockWebSocket.instances = [];
      vi.stubGlobal("WebSocket", MockWebSocket as unknown as typeof WebSocket);
    });

    afterEach(() => {
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
    });
  }

  function renderAppWithTabBridge() {
    switchTestTab = null;
    return render(
      <ToastProvider>
        <StudioProvider>
          <WorkspaceV3Provider>
            <TestTabBridge />
            <AppShell />
          </WorkspaceV3Provider>
        </StudioProvider>
      </ToastProvider>,
    );
  }

  async function openViaCommandPalette(
    user: ReturnType<typeof userEvent.setup>,
    itemId: string,
  ) {
    if (itemId === "board" || itemId === "chats" || itemId === "dashboard") {
      await waitFor(() => {
        expect(switchTestTab).toBeTypeOf("function");
      });
      act(() => {
        switchTestTab?.(itemId);
      });
      return;
    }
    await user.keyboard("{Control>}k{/Control}");
    await user.click(await screen.findByTestId(`palette-item-${itemId}`));
  }

  async function openSettings(
    user: ReturnType<typeof userEvent.setup>,
    section?: SettingsSection,
  ) {
    const menu = await openAccountMenu(user);
    await user.click(within(menu).getByTestId("nav-settings"));
    const settingsView = await screen.findByTestId("studio-settings-view", undefined, {
      timeout: 5000,
    });
    if (section) {
      await user.click(screen.getByTestId(`settings-nav-${section}`));
    }
    return settingsView;
  }

  return {
    setupLifecycle,
    renderAppWithTabBridge,
    openViaCommandPalette,
    openSettings,
    openAccountMenu,
    seedProjectChatStartup,
  };
}

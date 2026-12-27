import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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
import { App } from "../src/App";
import {
  resetAllProjectsSubViewForTests,
  resetInboxCategoryFilterForTests,
} from "../src/components/v3/shell/Col2DomainHost";
import type { SettingsSection } from "../src/lib/settings-catalog";
import {
  getStudioSelectOptionValues,
  selectStudioOption,
} from "./helpers/select-helper";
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
} from "../src/lib/api";

class MockWebSocket {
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

interface MockBackendState {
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

function createMockState(authenticated = true): MockBackendState {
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

function installFetchMock(state: MockBackendState) {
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
            previewUrl: `/sandbox/projects/${pid}/preview`,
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
          liveWebPreviewUrl: hasLiveWebPreview ? `/sandbox/projects/${pid}/preview` : null,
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

describe("@gamestudio/web PWA & Workbench", () => {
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

  async function openAccountMenu(user: ReturnType<typeof userEvent.setup>) {
    const trigger = await screen.findByTestId("account-menu-trigger");
    await user.click(trigger);
    return screen.findByTestId("account-menu-popover");
  }

  function seedProjectChatStartup(projectId = "proj-frosttd") {
    window.localStorage.setItem("gamestudio_v3_startup", "last_location");
    window.localStorage.setItem("gamestudio_selected_project_id", projectId);
    window.localStorage.setItem("gamestudio_active_tab", "chat");
    window.localStorage.setItem("gamestudio_project_view", "chat");
  }

  async function openViaCommandPalette(
    user: ReturnType<typeof userEvent.setup>,
    itemId: string,
  ) {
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

  async function toggleProModeViaSettings(
    user: ReturnType<typeof userEvent.setup>,
  ) {
    const settingsView = await openSettings(user, "general");
    await user.click(within(settingsView).getByTestId("pro-mode-toggle"));
  }

  it("1. handles login flow and renders 4-Tab navigation & Desktop sidebar project list", async () => {
    const state = createMockState(false);
    installFetchMock(state);
    const user = userEvent.setup();

    render(<App />);

    const passwordInput = await screen.findByLabelText("登录密码");
    await user.type(passwordInput, "super-secret-pass");
    await user.click(screen.getByRole("button", { name: "登录并进入工作台" }));

    // 1) UI v3 外壳：ProjectRail (56px) + GlobalSidebar (268px) + GlobalOverviewView + 左下角头像收口
    const sidebar = await screen.findByTestId("desktop-sidebar");
    const rail = sidebar;
    expect(within(sidebar).getByTestId("v1-nav-inbox")).toBeInTheDocument();
    expect(within(rail).getByTestId("account-menu-trigger")).toBeInTheDocument();
    // footer holds v1-footer-settings-btn
    
    expect(within(sidebar).queryByTestId("palette-picker-button")).toBeNull();
    expect(within(sidebar).queryByTestId("pro-mode-toggle")).toBeNull();
    expect(await screen.findByText("FrostTD")).toBeInTheDocument();
    expect(await screen.findByText("3DBubble")).toBeInTheDocument();

    // 2) 通过头像菜单进入设置并开启专业模式后，移动端无底部导航且左滑抽屉保持纯项目维度，全局侧栏可直达工作室与管理入口
    await toggleProModeViaSettings(user);

    expect(screen.queryByTestId("mobile-bottom-nav")).toBeNull();
    const origWidth = window.innerWidth;
    try {
      act(() => {
        Object.defineProperty(window, "innerWidth", {
          configurable: true,
          writable: true,
          value: 390,
        });
        window.dispatchEvent(new Event("resize"));
      });
      await user.click(await screen.findByTestId("mobile-project-pill"));
      const mobileSheet = await screen.findByTestId("mobile-project-sheet");
      expect(within(mobileSheet).getByTestId("mobile-project-sheet-all-projects")).toBeInTheDocument();
      expect(within(mobileSheet).queryByText("游戏大厅")).toBeNull();
      expect(within(mobileSheet).queryByText("创作工作台")).toBeNull();
      await user.click(screen.getByTestId("mobile-project-sheet-scrim"));
      await waitFor(() => {
        expect(screen.queryByTestId("mobile-project-sheet")).toBeNull();
      });
    } finally {
      act(() => {
        Object.defineProperty(window, "innerWidth", {
          configurable: true,
          writable: true,
          value: origWidth,
        });
        window.dispatchEvent(new Event("resize"));
      });
    }

    await user.click(screen.getByTestId("settings-back-to-workspace"));
    await user.click(await screen.findByTestId("project-switcher-trigger"));
    await user.click(await screen.findByTestId("project-switcher-all-projects"));
    await user.click(await screen.findByTestId("project-view-tab-team"));
    const globalToolsBar = await screen.findByTestId("col2-global-team-panel");
    expect(within(globalToolsBar).queryByText("全局调度")).toBeNull();
    expect(within(globalToolsBar).queryByText("方案讨论室")).toBeNull();
    expect(within(globalToolsBar).queryByText("创作工作室")).toBeNull();
    expect(within(globalToolsBar).queryByText("创意工作室")).toBeNull();
    expect(within(globalToolsBar).getByText("工作流编排")).toBeInTheDocument();
    expect(within(globalToolsBar).getByText("通用能力库")).toBeInTheDocument();
    expect(within(globalToolsBar).getByText("角色模板库")).toBeInTheDocument();
    expect(within(globalToolsBar).getByText("用户与权限")).toBeInTheDocument();
    expect(within(globalToolsBar).getByText("节点与治理")).toBeInTheDocument();
  });

  it("2. Inbox renders WebP thumbnail, strict sandbox iframe without allow-same-origin, approves/rejects gates, and resolves blockers", async () => {
    const state = createMockState(true);
    installFetchMock(state);
    const user = userEvent.setup();

    render(<App />);
    await openViaCommandPalette(user, "triage");

    // Image thumbnail & zoom modal
    const thumbImg = await screen.findByAltText("frost-tower-ui.png");
    expect(thumbImg).toHaveAttribute("src", "/api/artifacts/art-img-1/thumbnail");

    await user.click(screen.getByRole("button", { name: "放大细看" }));
    const rawDialog = await screen.findByRole("dialog", {
      name: "原图查看: frost-tower-ui.png",
    });
    const rawImg = within(rawDialog).getByAltText("frost-tower-ui.png");
    expect(rawImg).toHaveAttribute("src", "/api/artifacts/art-img-1/raw");
    await user.click(screen.getByRole("button", { name: "关闭原图弹窗" }));

    // Strict HTML sandbox iframe check (CRITICAL: NO allow-same-origin!)
    const sandboxFrame = screen.getByTitle("沙箱预览: bbox-review.html");
    const sandboxSrc = sandboxFrame.getAttribute("src") ?? "";
    expect(sandboxSrc.startsWith("/sandbox/artifacts/art-html-1/?gsEmbedScroll=1&gsEmbedChannel=")).toBe(true);
    const sandboxAttr = sandboxFrame.getAttribute("sandbox") ?? "";
    expect(sandboxAttr).toContain("allow-scripts");
    expect(sandboxAttr).toContain("allow-forms");
    expect(sandboxAttr).not.toContain("allow-same-origin");

    // Reject untrusted origin & unknown event.source before accepting matching iframe contentWindow
    const iframeEl = sandboxFrame as HTMLIFrameElement;
    act(() => {
      window.dispatchEvent(
        new MessageEvent("message", {
          origin: "https://evil.example",
          source: iframeEl.contentWindow,
          data: {
            type: "studio.gate.submit",
            payload: { hacked: true },
          },
        }),
      );
      window.dispatchEvent(
        new MessageEvent("message", {
          origin: "null",
          source: window,
          data: {
            type: "studio.gate.submit",
            payload: { spoofedSource: true },
          },
        }),
      );
    });
    expect(
      screen.queryByText(/已捕获沙箱交互回传数据/),
    ).not.toBeInTheDocument();

    // Capture postMessage from authenticated sandboxed iframe and approve gate
    act(() => {
      window.dispatchEvent(
        new MessageEvent("message", {
          origin: "null",
          source: iframeEl.contentWindow,
          data: {
            type: "studio.gate.submit",
            payload: { bboxes: [[12, 24, 128, 64]] },
          },
        }),
      );
    });
    expect(
      await screen.findByText(/已捕获沙箱交互回传数据/),
    ).toBeInTheDocument();

    const gateCard = screen.getByTestId("gate-card-gate-ui-1");
    await user.type(
      within(gateCard).getByLabelText("审批意见-gate-ui-1"),
      "冰霜质感很棒，通过",
    );
    await user.click(within(gateCard).getByRole("button", { name: "通过" }));

    await waitFor(() => {
      const decideCall = state.calls.find(
        (c) => c.path === "/api/gates/gate-ui-1/decide",
      );
      expect(decideCall?.body).toEqual({
        decision: "approved",
        comment: "冰霜质感很棒，通过",
        responsePayload: { bboxes: [[12, 24, 128, 64]] },
      });
    });

    // Resolve blocker
    const blockerCard = screen.getByTestId("blocker-card-blk-1");
    await user.click(
      within(blockerCard).getByRole("button", {
        name: "建议：恢复 BattleConfig 引用并重新编译",
      }),
    );
    await user.click(
      within(blockerCard).getByRole("button", { name: "标记解决" }),
    );

    await waitFor(() => {
      const resolveCall = state.calls.find(
        (c) => c.path === "/api/blockers/blk-1/resolve",
      );
      expect(resolveCall?.body).toMatchObject({
        resolutionNote: "恢复 BattleConfig 引用并重新编译",
      });
    });
  });

  it("2b. Inbox supports rejecting / requesting changes on a gate", async () => {
    const state = createMockState(true);
    installFetchMock(state);
    const user = userEvent.setup();

    render(<App />);
    await openViaCommandPalette(user, "triage");
    const gateCard = await screen.findByTestId("gate-card-gate-ui-1");
    await user.type(
      within(gateCard).getByLabelText("审批意见-gate-ui-1"),
      "按钮对比度不够，请调亮",
    );
    await user.click(within(gateCard).getByRole("button", { name: "打回修改" }));

    await waitFor(() => {
      const decideCall = state.calls.find(
        (c) => c.path === "/api/gates/gate-ui-1/decide",
      );
      expect(decideCall?.body).toEqual({
        decision: "changes_requested",
        comment: "按钮对比度不够，请调亮",
        responsePayload: null,
      });
    });
  });

  it("3. Board and DAG views render tasks, SVG dependency edges, and create new tasks via modal", async () => {
    const state = createMockState(true);
    installFetchMock(state);
    const user = userEvent.setup();

    render(<App />);
    await toggleProModeViaSettings(user);
    await openViaCommandPalette(user, "board");

    // Board renders tasks
    expect(
      await screen.findByText("T3 客户端战斗 HUD 联调"),
    ).toBeInTheDocument();

    // Switch to DAG view and verify SVG dependency edges
    await user.click(await screen.findByRole("button", { name: "任务 DAG" }));
    const svg = await screen.findByRole("img", { name: "项目任务 DAG 依赖图" });
    expect(svg.querySelector('[data-edge="t-design->t-ui"]')).not.toBeNull();
    expect(svg.querySelector('[data-edge="t-ui->t-client"]')).not.toBeNull();

    // Create new task via modal
    await user.click(screen.getByRole("button", { name: "+ 新建任务" }));
    const dialog = await screen.findByRole("dialog", { name: "新建任务" });
    await user.type(
      within(dialog).getByLabelText("任务标题 *"),
      "T4 冰霜塔 QA 自动化验收",
    );
    await user.click(within(dialog).getByRole("button", { name: "创建任务" }));

    await waitFor(() => {
      const createCall = state.calls.find(
        (c) =>
          c.method === "POST" &&
          c.path === "/api/projects/proj-frosttd/tasks",
      );
      expect(createCall?.body).toMatchObject({
        title: "T4 冰霜塔 QA 自动化验收",
      });
    });
    expect(
      await screen.findByText("T4 冰霜塔 QA 自动化验收"),
    ).toBeInTheDocument();
  });

  it("4. Chats view collapses tool blocks, streams live WS transcript.delta, sends queue/interrupt chat, and cancels task", async () => {
    const state = createMockState(true);
    installFetchMock(state);
    const user = userEvent.setup();

    render(<App />);
    await toggleProModeViaSettings(user);
    await openViaCommandPalette(user, "chats");

    // Collapsed tool block hides full output until clicked
    const toolBlock = await screen.findByTestId("tool-block-msg-tool-1");
    expect(
      within(toolBlock).queryByText(/FULL_TOOL_OUTPUT_SECRET_DETAIL/),
    ).not.toBeInTheDocument();

    await user.click(within(toolBlock).getByRole("button"));
    expect(
      within(toolBlock).getByText(/FULL_TOOL_OUTPUT_SECRET_DETAIL/),
    ).toBeInTheDocument();

    // Live WS transcript.delta streaming
    await waitFor(() => {
      expect(MockWebSocket.instances.length).toBeGreaterThan(0);
    });
    act(() => {
      MockWebSocket.instances[0]!.emitEvent({
        type: "transcript.delta",
        projectId: "proj-frosttd",
        taskId: "t-client",
        runId: "run-1",
        seq: 1,
        eventKind: "assistant_delta",
        text: "正在自动修复 FrostTowerConfig 引用...",
        ts: Date.now(),
      });
    });
    expect(
      await screen.findByText(/正在自动修复 FrostTowerConfig 引用\.\.\./),
    ).toBeInTheDocument();

    // Send queue mode message
    const composer = screen.getByLabelText("发送指令给 Agent");
    await user.type(composer, "先跑单元测试再继续");
    await user.click(screen.getByRole("button", { name: "排队发送" }));

    await waitFor(() => {
      const queueCall = state.calls.find(
        (c) =>
          c.path === "/api/tasks/t-client/chat" &&
          (c.body as { mode?: string })?.mode === "queue",
      );
      expect(queueCall?.body).toMatchObject({
        messageMd: "先跑单元测试再继续",
        mode: "queue",
      });
    });

    // Send interrupt mode message
    await user.type(composer, "立刻停止当前改动，改用方案 B");
    await user.click(screen.getByTestId("task-chat-plus-trigger-btn"));
    await user.click(await screen.findByRole("menuitemcheckbox", { name: /立即中断转向/ }));
    await user.click(screen.getByRole("button", { name: "立即中断转向" }));

    await waitFor(() => {
      const interruptCall = state.calls.find(
        (c) =>
          c.path === "/api/tasks/t-client/chat" &&
          (c.body as { mode?: string })?.mode === "interrupt",
      );
      expect(interruptCall?.body).toMatchObject({
        messageMd: "立刻停止当前改动，改用方案 B",
        mode: "interrupt",
      });
    });

    // Cancel task
    await user.click(
      screen.getByRole("button", { name: "强制停止/取消任务" }),
    );
    await waitFor(() => {
      expect(
        state.calls.some(
          (c) => c.method === "POST" && c.path === "/api/tasks/t-client/cancel",
        ),
      ).toBe(true);
    });
  });

  it("5. NodesAndGovernanceView creates Runner pairing token and force-releases active locks", async () => {
    const state = createMockState(true);
    installFetchMock(state);
    const user = userEvent.setup();

    render(<App />);
    await toggleProModeViaSettings(user);
    await user.click(screen.getByTestId("settings-back-to-workspace"));
    await user.click(await screen.findByTestId("project-switcher-trigger"));
    await user.click(await screen.findByTestId("project-switcher-all-projects"));
    await user.click(await screen.findByTestId("project-view-tab-team"));
    await user.click(await screen.findByTestId("col2-studio-tool-nodes"));

    // Create pairing token via modal
    await user.click(await screen.findByTestId("nodes-open-token-modal-btn"));
    const tokenInput = await screen.findByLabelText("Runner 令牌名称");
    await user.type(tokenInput, "MacStudio-Node");
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "生成令牌" }));

    const createdBanner = await screen.findByTestId("created-runner-token");
    expect(
      within(createdBanner).getByText("gst_runner_plain_secret_token_999"),
    ).toBeInTheDocument();

    // Force-release active lock
    const lockRow = screen.getByTestId(
      "lock-row-runner-mac:project:proj-frosttd:unity-editor",
    );
    await user.click(
      within(lockRow).getByRole("button", { name: /管理锁/ }),
    );
    await user.click(
      await screen.findByRole("menuitem", { name: "强制释放锁" }),
    );

    await waitFor(() => {
      const releaseCall = state.calls.find(
        (c) => c.method === "POST" && c.path === "/api/locks/force-release",
      );
      expect(releaseCall?.body).toMatchObject({
        lockKey: "runner-mac:project:proj-frosttd:unity-editor",
      });
    });
  });

  it("6. InboxView attributes multi-gate postMessage strictly by iframe contentWindow and rejects mismatched gateId", async () => {
    const state = createMockState(true);
    const now = 1_765_000_000_000;
    state.artifacts["art-html-2"] = {
      id: "art-html-2",
      projectId: "proj-frosttd",
      taskId: "t-client",
      runId: "run-1",
      uploadedByMemberId: "member-dev",
      kind: "html_bundle",
      name: "gate2-review.html",
      storageRelPath: "proj-frosttd/t-client/art-html-2/gate2-review.html",
      entryFile: "index.html",
      mimeType: "text/html",
      sizeBytes: 4096,
      metadata: {},
      pinned: false,
      createdAt: now,
      thumbnailReady: false,
    };
    state.gates.push({
      id: "gate-ui-2",
      projectId: "proj-frosttd",
      taskId: "t-client",
      runId: "run-1",
      gateType: "interactive_review",
      onApprove: "resume_task",
      title: "第二个沙箱审批闸门",
      summaryMd: "验证多闸门并发提交归属",
      reviewerMemberId: "member-producer",
      artifactIds: ["art-html-2"],
      interactiveSchema: null,
      status: "pending",
      responseComment: null,
      responsePayload: null,
      decidedAt: null,
      createdAt: now + 1000,
      projectName: "FrostTD",
      projectSlug: "frost-td",
      taskTitle: "T3 客户端战斗 HUD 联调",
      taskPriority: "p0",
      taskStatus: "in_review",
    });

    installFetchMock(state);
    const user = userEvent.setup();
    render(<App />);
    await openViaCommandPalette(user, "triage");

    const frame1 = (await screen.findByTitle(
      "沙箱预览: bbox-review.html",
    )) as HTMLIFrameElement;
    const frame2 = (await screen.findByTitle(
      "沙箱预览: gate2-review.html",
    )) as HTMLIFrameElement;

    // Cross-gate spoofing (frame1 claiming gate-ui-2) must be rejected
    act(() => {
      window.dispatchEvent(
        new MessageEvent("message", {
          origin: "null",
          source: frame1.contentWindow,
          data: {
            type: "studio.gate.submit",
            gateId: "gate-ui-2",
            payload: { spoofed: true },
          },
        }),
      );
    });
    expect(
      screen.queryByText(/已捕获沙箱交互回传数据/),
    ).not.toBeInTheDocument();

    // Legitimate submission from frame2 without explicit gateId must bind ONLY to gate-ui-2
    act(() => {
      window.dispatchEvent(
        new MessageEvent("message", {
          origin: "null",
          source: frame2.contentWindow,
          data: {
            type: "studio.gate.submit",
            payload: { choice: "variant-b" },
          },
        }),
      );
    });

    const gate1Card = screen.getByTestId("gate-card-gate-ui-1");
    const gate2Card = screen.getByTestId("gate-card-gate-ui-2");
    expect(
      await within(gate2Card).findByText(/"choice":"variant-b"/),
    ).toBeInTheDocument();
    expect(
      within(gate1Card).queryByText(/已捕获沙箱交互回传数据/),
    ).not.toBeInTheDocument();
  });

  it("7. TaskChatPanel loads latest tail with direction=desc, prepends older pages, preserves state across unrelated WS events, dedupes live deltas on turn_done, and switches to structured_thread with reply error handling", async () => {
    const state = createMockState(true);
    const baseTs = 1_765_000_000_000;
    const sixtyMessages: MockBackendState["messagesByTask"][string] = [];
    for (let i = 1; i <= 60; i++) {
      if (i === 55) {
        sixtyMessages.push({
          id: `msg-${i}`,
          conversationId: "conv-client",
          senderMemberId: "member-dev",
          senderKind: "agent",
          msgType: "tool_event",
          bodyMd: "TOOL_OUTPUT_EXPAND_PRESERVED_55",
          payload: { eventKind: "tool_use", toolName: "unity_compile" },
          sourceExternalId: null,
          turnPairId: null,
          replyToMessageId: null,
          createdAt: baseTs + i * 1000,
        });
      } else {
        sixtyMessages.push({
          id: `msg-${i}`,
          conversationId: "conv-client",
          senderMemberId: "member-dev",
          senderKind: "agent",
          msgType: "chat",
          bodyMd: `历史消息文本 #${i}`,
          payload: {},
          sourceExternalId: null,
          turnPairId: null,
          replyToMessageId: null,
          createdAt: baseTs + i * 1000,
        });
      }
    }
    state.messagesByTask["t-client"] = sixtyMessages;
    state.structuredMessagesByTask = {
      "t-client": [
        {
          id: "q-struct-1",
          conversationId: "conv-client-structured",
          senderMemberId: "member-dev",
          senderKind: "agent",
          msgType: "question",
          bodyMd: "跨成员协商提问：冰霜塔是否启用定点小数？",
          payload: { targetMemberId: "member-producer" },
          sourceExternalId: null,
          turnPairId: "pair-1",
          replyToMessageId: null,
          createdAt: baseTs + 70_000,
        },
      ],
    };
    state.failNextReply = true;

    installFetchMock(state);
    const user = userEvent.setup();
    render(<App />);

    await toggleProModeViaSettings(user);
    await openViaCommandPalette(user, "chats");

    // Initial load uses direction=desc and renders newest message #60 immediately
    expect(await screen.findByText("历史消息文本 #60")).toBeInTheDocument();
    expect(screen.queryByText("历史消息文本 #1")).not.toBeInTheDocument();
    const initialMsgCall = state.calls.find(
      (c) =>
        c.method === "GET" &&
        c.path === "/api/tasks/t-client/messages" &&
        c.search.includes("direction=desc"),
    );
    expect(initialMsgCall).toBeDefined();

    // Expand tool #55 and send a chat message to set feedbackBanner
    const tool55 = screen.getByTestId("tool-block-msg-55");
    await user.click(within(tool55).getByRole("button"));
    expect(
      within(tool55).getByText(/TOOL_OUTPUT_EXPAND_PRESERVED_55/),
    ).toBeInTheDocument();

    const composer = screen.getByLabelText("发送指令给 Agent");
    await user.type(composer, "请保留当前窗口状态");
    await user.click(screen.getByRole("button", { name: "排队发送" }));
    expect(
      await screen.findByText("已排队发送给运行中的 Agent"),
    ).toBeInTheDocument();

    const msgFetchCountBeforeUnrelatedWs = state.calls.filter(
      (c) => c.method === "GET" && c.path === "/api/tasks/t-client/messages",
    ).length;

    // Emit unrelated task WS event -> must NOT wipe expanded tool or feedbackBanner or refetch t-client messages
    await waitFor(() => {
      expect(MockWebSocket.instances.length).toBeGreaterThan(0);
    });
    act(() => {
      MockWebSocket.instances[0]!.emitEvent({
        type: "task.updated",
        projectId: "proj-frosttd",
        taskId: "t-unrelated-other",
        status: "in_progress",
        progressPct: 50,
        ts: Date.now(),
      });
    });
    await new Promise((r) => setTimeout(r, 30));
    expect(
      within(screen.getByTestId("tool-block-msg-55")).getByText(
        /TOOL_OUTPUT_EXPAND_PRESERVED_55/,
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText("已排队发送给运行中的 Agent"),
    ).toBeInTheDocument();
    expect(
      state.calls.filter(
        (c) => c.method === "GET" && c.path === "/api/tasks/t-client/messages",
      ).length,
    ).toBe(msgFetchCountBeforeUnrelatedWs);

    // Load more twice -> reveals local #11..#30 then fetches & prepends #1..#10 chronologically
    await user.click(screen.getByRole("button", { name: /加载更早消息/ }));
    expect(await screen.findByText("历史消息文本 #11")).toBeInTheDocument();
    expect(screen.queryByText("历史消息文本 #1")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /加载更早消息/ }));
    const oldestEl = await screen.findByText("历史消息文本 #1");
    const newerEl = screen.getByText("历史消息文本 #11");
    expect(
      Boolean(
        oldestEl.compareDocumentPosition(newerEl) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ),
    ).toBe(true);

    // Live delta + turn_done -> persisted tail reload clears live deltas without duplication
    act(() => {
      MockWebSocket.instances[0]!.emitEvent({
        type: "transcript.delta",
        projectId: "proj-frosttd",
        taskId: "t-client",
        runId: "run-1",
        seq: 1,
        eventKind: "assistant_delta",
        text: "TURN_DEDUP_STREAM_TEXT",
        ts: Date.now(),
      });
    });
    expect(
      await screen.findByText(/TURN_DEDUP_STREAM_TEXT/),
    ).toBeInTheDocument();

    state.messagesByTask["t-client"]!.push({
      id: "msg-persisted-turn-1",
      conversationId: "conv-client",
      senderMemberId: "member-dev",
      senderKind: "agent",
      msgType: "chat",
      bodyMd: "TURN_DEDUP_STREAM_TEXT",
      payload: { runId: "run-1", eventKind: "assistant_delta", firstSeq: 1, lastSeq: 1 },
      sourceExternalId: "transcript:run-1:turn:0:seg:0:assistant",
      turnPairId: null,
      replyToMessageId: null,
      createdAt: baseTs + 80_000,
    });
    act(() => {
      MockWebSocket.instances[0]!.emitEvent({
        type: "transcript.delta",
        projectId: "proj-frosttd",
        taskId: "t-client",
        runId: "run-1",
        seq: 2,
        eventKind: "turn_done",
        ts: Date.now(),
      });
    });

    await waitFor(() => {
      expect(
        screen.queryByTestId("live-transcript-stream"),
      ).not.toBeInTheDocument();
      expect(screen.getAllByText("TURN_DEDUP_STREAM_TEXT")).toHaveLength(1);
    });

    // Switch to structured_thread tab & test handleReplyQuestion error handling + retry
    await user.click(
      screen.getByRole("tab", { name: "跨成员协商 (structured_thread)" }),
    );
    expect(
      await screen.findByText("跨成员协商提问：冰霜塔是否启用定点小数？"),
    ).toBeInTheDocument();

    const replyInput = screen.getByLabelText("回复提问-q-struct-1");
    await user.type(replyInput, "启用 3500 bps 定点小数");
    await user.click(screen.getByRole("button", { name: "回复" }));

    expect(
      await screen.findByRole("alert"),
    ).toHaveTextContent("回复投递失败：模拟网络异常");
    expect(replyInput).toHaveValue("启用 3500 bps 定点小数");

    // Retry succeeds cleanly
    await user.click(screen.getByRole("button", { name: "回复" }));
    expect(
      await screen.findByText("启用 3500 bps 定点小数"),
    ).toBeInTheDocument();
  });

  it("8. NodesAndGovernanceView renders skill requiredTools input, ArtifactPreview falls back to raw when thumbnailReady=false, WS bursts coalesce /api/chats, and WS reconnect resynchronizes state", async () => {
    const state = createMockState(true);
    state.artifacts["art-img-1"] = {
      ...state.artifacts["art-img-1"]!,
      thumbnailReady: false,
    };
    installFetchMock(state);
    const user = userEvent.setup();

    render(<App />);
    await openViaCommandPalette(user, "triage");

    // ArtifactPreview falls back to raw URL when thumbnailReady is false
    const img = await screen.findByAltText("frost-tower-ui.png");
    expect(img).toHaveAttribute("src", "/api/artifacts/art-img-1/raw");

    await waitFor(() => {
      expect(MockWebSocket.instances.length).toBeGreaterThan(0);
    });
    const firstWs = MockWebSocket.instances[0]!;
    await waitFor(() => {
      expect(firstWs.readyState).toBe(1);
    });

    // Burst 5 task.updated events -> coalesced into a single GET /api/chats request
    const chatsBeforeBurst = state.calls.filter(
      (c) => c.method === "GET" && c.path === "/api/chats",
    ).length;
    act(() => {
      for (let i = 0; i < 5; i++) {
        firstWs.emitEvent({
          type: "task.updated",
          projectId: "proj-frosttd",
          taskId: "t-client",
          status: "in_progress",
          progressPct: 60 + i,
          ts: Date.now() + i,
        });
      }
    });
    await new Promise((r) => setTimeout(r, 250));
    const chatsAfterBurst = state.calls.filter(
      (c) => c.method === "GET" && c.path === "/api/chats",
    ).length;
    expect(chatsAfterBurst - chatsBeforeBurst).toBe(1);

    // WS disconnect & reconnect triggers refreshAll() resynchronization
    const projectsCallsBeforeReconnect = state.calls.filter(
      (c) => c.method === "GET" && c.path === "/api/projects",
    ).length;
    act(() => {
      firstWs.close();
    });
    await waitFor(
      () => {
        expect(MockWebSocket.instances.length).toBeGreaterThan(1);
        const projectsCallsAfterReconnect = state.calls.filter(
          (c) => c.method === "GET" && c.path === "/api/projects",
        ).length;
        expect(projectsCallsAfterReconnect).toBeGreaterThan(
          projectsCallsBeforeReconnect,
        );
      },
      { timeout: 3000 },
    );

    // Skill requiredTools input via NodesAndGovernanceView -> 通用能力库 (ProjectCapabilitiesView)
    await toggleProModeViaSettings(user);
    await user.click(screen.getByTestId("settings-back-to-workspace"));
    await user.click(await screen.findByTestId("project-switcher-trigger"));
    await user.click(await screen.findByTestId("project-switcher-all-projects"));
    await user.click(await screen.findByTestId("project-view-tab-team"));
    await user.click(await screen.findByTestId("col2-studio-tool-nodes"));
    await user.click(await screen.findByTestId("nodes-more-menu-trigger"));
    await user.click(await screen.findByRole("menuitem", { name: "通用能力库" }));
    await user.click(await screen.findByTestId("new-capability-button"));
    await user.type(
      await screen.findByPlaceholderText("unity-compile-verify"),
      "shader-validator",
    );
    await user.type(
      screen.getByPlaceholderText("例如：Unity 编译与验证"),
      "Shader 校验器",
    );
    await user.type(
      screen.getByLabelText("声明依赖工具（逗号分隔）"),
      "unity-cli, shader-lint",
    );
    const mdArea = screen.getByLabelText(/能力包完整指令规范/);
    await user.clear(mdArea);
    await user.type(mdArea, "# Check shader variants");
    await user.click(screen.getByRole("button", { name: "保存能力包" }));

    await waitFor(() => {
      const skillCall = state.calls.find(
        (c) => c.method === "POST" && c.path === "/api/skills",
      );
      expect(skillCall?.body).toMatchObject({
        slug: "shader-validator",
        name: "Shader 校验器",
        requiredTools: ["unity-cli", "shader-lint"],
      });
    });

    // Clicking a specific project in ProjectRail navigates into project workspace; CommandPalette opens Board
    await user.click(await screen.findByTestId("project-switcher-trigger"));
    await user.click(await screen.findByTestId("project-switcher-item-proj-bubble"));
    await openViaCommandPalette(user, "board");
    const boardSelect = await screen.findByLabelText("看板当前项目");
    expect(boardSelect).toHaveAttribute("data-value", "proj-bubble");
    await user.click(await screen.findByTestId("project-switcher-trigger"));
    await user.click(await screen.findByTestId("project-switcher-item-proj-frosttd"));
    await openViaCommandPalette(user, "board");
    expect(screen.getByLabelText("看板当前项目")).toHaveAttribute(
      "data-value",
      "proj-frosttd",
    );
  });

  it("9. displays default password warning banner, updates credentials via AccountSecurityModal, and hides admin UI for restricted users", async () => {
    const state = createMockState(true);
    state.user = {
      ...state.user,
      mustChangePassword: true,
    };
    installFetchMock(state);
    const user = userEvent.setup();

    const { unmount } = render(<App />);

    // 默认密码红点提醒与头像菜单内提醒横幅应出现，点击打开修改弹窗并修改账密
    await screen.findByTestId("avatar-security-dot");
    await openAccountMenu(user);
    await screen.findByTestId("default-password-banner");
    await user.click(screen.getByTestId("banner-change-password-button"));
    const acctModal = await screen.findByTestId("account-security-modal");

    await user.type(within(acctModal).getByPlaceholderText("输入当前登录密码"), "gamestudio");
    // 填写新密码与确认新密码（使用类型选择器更稳妥）
    const inputs = acctModal.querySelectorAll('input[type="password"]');
    await user.type(inputs[1]!, "new-pass-888");
    await user.type(inputs[2]!, "new-pass-888");
    await user.click(within(acctModal).getByRole("button", { name: "更新密码" }));

    await waitFor(() => {
      expect(screen.queryByTestId("avatar-security-dot")).toBeNull();
    });
    await openAccountMenu(user);
    expect(screen.queryByTestId("default-password-banner")).toBeNull();
    unmount();

    // 使用仅含 view 权限的受限账号重新挂载 -> 验证隐藏账号管理与新建项目按钮
    const restrictedState = createMockState(true);
    restrictedState.user = {
      id: "user-guest",
      username: "guest",
      displayName: "访客",
      role: "member",
      isActive: true,
      mustChangePassword: false,
      allProjects: false,
      permissions: ["view"],
      projectAccess: [
        {
          id: "acc-1",
          userId: "user-guest",
          projectId: "proj-frosttd",
          permissionsOverride: null,
          createdAt: Date.now(),
        },
      ],
      createdAt: Date.now(),
    };
    installFetchMock(restrictedState);
    render(<App />);
    await screen.findByTestId("project-switcher-trigger");
    expect(screen.queryByTestId("sidebar-users-rbac")).toBeNull();
    expect(screen.queryByTestId("sidebar-new-project-button")).toBeNull();
    expect(screen.queryByTestId("topbar-new-project-button")).toBeNull();
  });

  it("10. runs quick-setup project wizard with path inspection and renders Markdown discussion promoting into a workflow run", async () => {
    const state = createMockState(true);
    const now = Date.now();
    state.workflowTemplates = [
      {
        id: "wf-new-feature-e2e",
        slug: "new-feature-e2e",
        name: "新玩法 / 新功能端到端",
        description: "方案 → 研发 → QA",
        category: "workflow",
        scope: "studio",
        projectId: null,
        isBuiltin: true,
        stages: [
          {
            key: "design",
            name: "1. 玩法设计",
            descriptionTemplate: "",
            taskType: "design",
            capabilitySlugs: [],
            capabilityIds: [],
            dependsOn: [],
            requireGate: true,
            gateType: "design_approval",
            workspaceMode: "inherit",
          },
        ],
        createdAt: now,
        updatedAt: now,
      },
    ];
    state.discussions = [
      {
        id: "disc-1",
        projectId: "proj-frosttd",
        title: "冰霜减速塔机制定稿讨论",
        topicMd: "讨论叠加三层冰冻手感",
        summaryMd: "## 最终方案\n- 3 层叠加触发 **冻结 1.5s**",
        mode: "readonly_plan",
        status: "open",
        capabilityIds: ["skill-unity"],
        preferredAgentId: null,
        runnerId: "runner-mac",
        externalSessionId: null,
        activeRunId: null,
        attachmentIds: [],
        promotedTaskId: null,
        promotedWorkflowRunId: null,
        createdByUserId: "user-admin",
        createdAt: now,
        updatedAt: now,
      },
    ];
    state.discussionMessages = {
      "disc-1": [
        {
          id: "dm-1",
          discussionId: "disc-1",
          senderKind: "agent",
          senderUserId: null,
          senderLabel: "能力协同 (claude)",
          agentId: "claude",
          capabilityIds: ["skill-unity"],
          bodyMd: "| 等级 | 减速幅度 |\n| --- | --- |\n| Lv1 | 30% |\n| Lv3 | **冻结 1.5s** |",
          attachmentIds: [],
          toolEvents: [],
          createdAt: now,
        },
      ],
    };

    installFetchMock(state);
    const user = userEvent.setup();
    render(<App />);

    // 1. 打开项目切换器新建项目向导，切到导入已有文件夹并发现本地 skill
    await user.click(await screen.findByTestId("project-switcher-trigger"));
    await user.click(await screen.findByTestId("project-switcher-create-project"));
    const projModal = await screen.findByTestId("create-project-modal");
    await user.click(within(projModal).getByTestId("create-project-tab-import"));
    await user.type(
      within(projModal).getByPlaceholderText("例如：FrostTD / 肉鸽卡牌"),
      "NewCardGame",
    );
    await user.type(
      within(projModal).getByPlaceholderText("例如：/Volumes/FData/MyUnityGame"),
      "/Volumes/FData/NewCardGame",
    );
    await user.click(
      within(projModal).getByTestId("import-preview-structure-btn"),
    );
    expect(
      await within(projModal).findByText(/发现 1 个本地技能/),
    ).toBeInTheDocument();
    await user.click(
      within(projModal).getByRole("button", { name: "导入项目" }),
    );
    await waitFor(() => {
      expect(screen.queryByTestId("create-project-modal")).toBeNull();
    });

    // 2. 开启专业模式，切回 FrostTD 并打开方案讨论室查看 Markdown 表格渲染并一键启动工作流
    await toggleProModeViaSettings(user);
    await user.click(screen.getByTestId("settings-back-to-workspace"));
    await user.click(await screen.findByTestId("project-switcher-trigger"));
    await user.click(await screen.findByTestId("project-switcher-item-proj-frosttd"));
    await user.click(await screen.findByTestId("project-switcher-trigger"));
    await user.click(await screen.findByTestId("project-switcher-all-projects"));
    await user.click(await screen.findByTestId("rail-nav-comm"));
    await user.click(await screen.findByTestId("col2-studio-tool-discussions"));
    expect(await screen.findByText("减速幅度")).toBeInTheDocument();
    expect(screen.getByText("冻结 1.5s")).toBeInTheDocument();

    await user.click(screen.getByTestId("promote-workflow-button"));
    const wfModal = await screen.findByTestId("launch-workflow-modal");
    await user.click(
      within(wfModal).getByRole("button", { name: "立即启动" }),
    );

    await waitFor(() => {
      const wfCall = state.calls.find(
        (c) => c.method === "POST" && c.path === "/api/workflows/runs",
      );
      expect(wfCall?.body).toMatchObject({
        sourceDiscussionId: "disc-1",
        title: "冰霜减速塔机制定稿讨论",
      });
    });
  });

  it("11. walks a zero-experience creator from Lobby idea -> 5-stage Creator Studio -> mid-flight revision -> live playable sandbox preview and theme toggle", async () => {
    const state = createMockState(true);
    installFetchMock(state);
    const user = userEvent.setup();
    render(<App />);

    // 默认深炭石墨主题，并在设置中心支持一键切换深浅主题与专业工程视图
    expect(document.documentElement.dataset.theme).toBe("dark");
    const settingsView = await openSettings(user, "appearance");
    expect(within(settingsView).queryByTestId("theme-toggle-button")).toBeNull();
    await user.click(within(settingsView).getByTestId("settings-theme-mode-light"));
    expect(document.documentElement.dataset.theme).toBe("light");
    await user.click(within(settingsView).getByTestId("settings-theme-mode-dark"));
    expect(document.documentElement.dataset.theme).toBe("dark");

    // 1. 切到专业模式的游戏大厅并使用自然语言描述想做的游戏
    await user.click(screen.getByTestId("settings-nav-general"));
    await user.click(within(settingsView).getByTestId("pro-mode-toggle"));
    await openViaCommandPalette(user, "dashboard");
    await user.type(
      await screen.findByTestId("lobby-idea-input"),
      "我想做一个冰霜减速与火焰爆炸搭配的轻松塔防游戏",
    );
    await user.click(screen.getByTestId("lobby-create-game-button"));

    // 2. 自动进入五阶段创作工作台：查看总方案 -> 确认后细化专项方案
    expect(
      await screen.findByTestId("game-creator-studio"),
    ).toBeInTheDocument();
    expect(
      await screen.findByText(/[①1]\.?\s*游戏调研与总概念方案/),
    ).toBeInTheDocument();
    await user.click(screen.getByTestId("confirm-concept-button"));

    // 3. 审阅技术/美术/玩法/QA 四份专项方案并确认生成任务表
    expect(
      await screen.findByText(/[②2]\.?\s*专项设计方案细化/),
    ).toBeInTheDocument();
    await user.click(screen.getByTestId("spec-subtab-art"));
    expect(await screen.findByText(/冰蓝减速高光特效/)).toBeInTheDocument();
    await user.click(screen.getByTestId("confirm-specs-button"));

    // 4. 查看任务表并点击正式交由 Agent 自动执行
    expect(await screen.findByTestId("blueprint-task-table")).toBeInTheDocument();
    expect(
      screen.getByText("编写冰霜与火焰防御塔核心机制"),
    ).toBeInTheDocument();
    await user.click(screen.getByTestId("launch-blueprint-button"));

    // 5. 进入自动执行阶段，中途随时修改方案并补充具体实现
    expect(
      await screen.findByText(/[④4]\.?\s*AI 正在按任务表自动制作/),
    ).toBeInTheDocument();
    await user.click(screen.getByTestId("open-midflight-revise-button"));
    const revModal = await screen.findByTestId("midflight-revise-modal");
    await user.type(
      within(revModal).getByPlaceholderText(/希望冰霜塔满 3 层时/),
      "第 3 层冰冻时增加冰晶爆炸提示效果",
    );
    await user.click(
      within(revModal).getByRole("button", { name: "应用修改并同步执行" }),
    );
    await waitFor(() => {
      const revCall = state.calls.find(
        (c) => c.method === "POST" && c.path.endsWith("/blueprint/revise"),
      );
      expect(revCall?.body).toMatchObject({
        note: "第 3 层冰冻时增加冰晶爆炸提示效果",
      });
    });

    // 6. 切到第 5 步「效果与试玩」查看安全隔离的可玩原型预览
    await user.click(screen.getByTestId("stage-step-preview"));
    const previewFrame = await screen.findByTestId("live-game-preview-iframe");
    expect(previewFrame).toHaveAttribute("sandbox", "allow-scripts");
  });

  it("12. renders Route B One-Project Single-Chat Pure-Dispatcher UX, resolves decisions, inspects Workers/Skills/Preview in right drawer, and updates ACP settings", async () => {
    const now = Date.now();
    const state = createMockState(true);
    state.projects = [
      {
        ...state.projects[0]!,
        engineType: "web",
      },
      state.projects[1]!,
    ];
    state.dispatchOverview = {
      projects: [
        {
          projectId: "proj-frosttd",
          projectName: "FrostTD",
          slug: "frost-td",
          engineType: "web",
          status: "needs_you",
          activeWorkersCount: 1,
          pendingDecisionCount: 1,
          activeGoal: "像素风背包塔防",
          latestDigest: "等待美术风格拍板",
          repoPath: "/Volumes/FData/FrostTD",
          orcaEnvironment: "local",
          dispatcherAgent: "opencode2",
          dispatcherModel: "",
          updatedAt: now,
        },
      ],
      pendingDecisions: [
        {
          messageId: "msg-dec-1",
          projectId: "proj-frosttd",
          projectName: "FrostTD",
          title: "核心战斗节奏拍板",
          question: "背包整理阶段采用哪种操作？",
          options: [
            { id: "turn", label: "回合制自由拖放" },
            { id: "realtime", label: "即时制限时掉落" },
          ],
          createdAt: now,
        },
      ],
    };
    state.dispatchByProject = {
      "proj-frosttd": {
        thread: {
          projectId: "proj-frosttd",
          orcaEnvironment: "local",
          orcaRepoId: "repo-1",
          orcaRepoPath: "/Volumes/FData/FrostTD",
          orcaRunId: "run-1",
          dispatcherAgent: "opencode2",
          dispatcherModel: "",
          status: "needs_you",
          activeGoal: "像素风背包塔防",
          latestDigest: "",
          lastError: null,
          createdAt: now,
          updatedAt: now,
        },
        screenshots: [
          {
            name: "01-initial-board.png",
            url: "/sandbox/projects/proj-frosttd/preview/docs/screenshots/01-initial-board.png",
          },
        ],
        messages: [
          {
            id: "msg-cap-1",
            projectId: "proj-frosttd",
            role: "dispatcher",
            kind: "progress_capsule",
            contentMd: "后台协同进度：1/1 完成",
            payload: {
              jobs: [
                {
                  id: "job-1",
                  taskTitle: "实现背包合成机制",
                  roleLabel: "技术",
                  status: "done",
                  attemptNo: 2,
                },
              ],
            },
            status: "sent",
            decisionChoice: null,
            createdAt: now,
            resolvedAt: null,
          },
          {
            id: "msg-dec-1",
            projectId: "proj-frosttd",
            role: "dispatcher",
            kind: "decision_card",
            contentMd: "请拍板背包交互节奏",
            payload: {
              title: "核心战斗节奏拍板",
              question: "背包整理阶段采用哪种操作？",
              options: [
                { id: "turn", label: "回合制自由拖放" },
                { id: "realtime", label: "即时制限时掉落" },
              ],
            },
            status: "pending_decision",
            decisionChoice: null,
            createdAt: now + 10,
            resolvedAt: null,
          },
        ],
        jobs: [
          {
            id: "job-1",
            projectId: "proj-frosttd",
            dispatchMessageId: "msg-cap-1",
            orcaEnvironment: "local",
            orcaRunId: "run-1",
            orcaDispatchId: "disp-1",
            taskTitle: "实现背包合成机制",
            roleLabel: "技术",
            agentId: "antigravity",
            modelId: null,
            worktreeMode: "current",
            skillIds: ["skill-unity"],
            specMd: "# spec",
            dependsOnJobIds: [],
            attemptNo: 2,
            maxAutoHealRounds: 2,
            status: "done",
            lastError: null,
            resultSummary: "合成系统已自愈通过编译",
            previewUrl: "/sandbox/projects/proj-frosttd/preview",
            startedAt: now + 10_000,
            createdAt: now,
            updatedAt: now,
            finishedAt: now + 52_000,
          },
        ],
        skills: state.skills,
      },
    };
    state.workerLogsByJob = {
      "job-1": [{ role: "worker", body: "✓ 编译与自愈测试全部通过" }],
    };

    installFetchMock(state);
    seedProjectChatStartup("proj-frosttd");
    const user = userEvent.setup();
    render(<App />);

    // 1. 默认直接进入单项目总控对话窗，且右侧抽屉默认闭合（空闲态不堆砌底层总控标识）
    expect(
      await screen.findByTestId("project-dispatcher-chat-view"),
    ).toBeInTheDocument();
    expect(screen.queryByTestId("execution-inspector-drawer")).toBeNull();
    expect(screen.queryByTestId("sidebar-runtime-status")).toBeNull();
    expect(screen.queryByText("ACP 已就绪")).toBeNull();

    // 2. 在对话内一键拍板决策卡片
    const decCard = await screen.findByTestId("decision-card-msg-dec-1");
    await user.click(
      within(decCard).getByRole("button", { name: "回合制自由拖放" }),
    );
    await waitFor(() => {
      const resolveCall = state.calls.find(
        (c) =>
          c.method === "POST" &&
          c.path.includes("/dispatch/decisions/msg-dec-1/resolve"),
      );
      expect(resolveCall?.body).toMatchObject({ choice: "回合制自由拖放" });
    });

    // 3. 在主对话直接发自然语言指令给 opencode2 总控
    await user.type(
      screen.getByTestId("dispatch-chat-input"),
      "把合成果实改成双倍伤害",
    );
    await user.click(screen.getByTestId("dispatch-chat-send"));
    expect(
      await screen.findByText("收到！总控已组合能力包并调起后台 Worker。"),
    ).toBeInTheDocument();

    // 4. 按需点击打开右滑执行检查栏检查 Worker 日志，并从左侧项目树进入「能力」与「预览」（严格沙箱预览 + QA 截图）
    await user.keyboard("{Control>}.{/Control}");
    const drawer = await screen.findByTestId("execution-inspector-drawer");
    const workerCard = await within(drawer).findByTestId("drawer-worker-card-job-1");
    await user.click(within(workerCard).getByTestId("drawer-worker-more-job-1"));
    await user.click(await screen.findByRole("menuitem", { name: "展开内联日志" }));
    expect(
      await within(workerCard).findByText(/✓ 编译与自愈测试全部通过/),
    ).toBeInTheDocument();
    expect(within(workerCard).getByTestId("worker-chat-stream")).toBeInTheDocument();
    expect(within(workerCard).queryByTestId("drawer-raw-logs-toggle")).toBeNull();
    await user.keyboard("{Control>}.{/Control}");

    await user.click(screen.getByTestId("project-view-tab-team"));
    await user.click(await screen.findByTestId("project-view-tab-skills"));
    const projectCapView = await screen.findByTestId("project-capabilities-view");
    await user.click(within(projectCapView).getByTestId("capabilities-header-more"));
    const jumpCapBtn = await screen.findByTestId("jump-to-global-capabilities-btn");
    expect(jumpCapBtn).toBeInTheDocument();
    await user.click(jumpCapBtn);
    await screen.findByTestId("project-capabilities-view");
    expect(
      await screen.findByTestId(`col2-studio-cap-item-${state.skills[0]!.slug}`),
    ).toBeInTheDocument();

    await user.click(await screen.findByTestId("project-switcher-trigger"));
    await user.click(await screen.findByTestId("project-switcher-item-proj-frosttd"));
    await user.click(screen.getByTestId("rail-nav-comm"));
    await user.click(await screen.findByTestId("v1-nav-supervisor"));
    await user.click(screen.getByTestId("v1-nav-preview"));
    const previewView = await screen.findByTestId("project-preview-view");
    expect(within(previewView).queryByTestId("project-preview-iframe")).toBeNull();
    await user.click(within(previewView).getByTestId("preview-start-btn"));
    const previewIframe = await within(previewView).findByTestId("project-preview-iframe");
    expect(previewIframe).toHaveAttribute("sandbox", "allow-scripts");
    const shotsCard = await within(previewView).findByTestId("preview-qa-screenshots");
    expect(within(shotsCard).getByText("01-initial-board.png")).toBeInTheDocument();

    // 4b. 默认 Route B 模式下从左侧项目栏点击「新建项目」走 /api/dispatch/projects，且顶栏不再堆放重复新建按钮
    expect(screen.queryByTestId("topbar-new-project-button")).toBeNull();
    await user.click(await screen.findByTestId("project-switcher-trigger"));
    await user.click(await screen.findByTestId("project-switcher-create-project"));
    const craftModal = await screen.findByTestId("create-project-modal");
    await user.type(
      within(craftModal).getByPlaceholderText(/用大白话描述玩法/),
      "做一个 8x8 宝石三消",
    );
    await user.click(
      within(craftModal).getByRole("button", { name: "创建项目" }),
    );
    await waitFor(() => {
      const craftCall = state.calls.find(
        (c) => c.method === "POST" && c.path === "/api/dispatch/projects",
      );
      expect(craftCall).toBeDefined();
      expect(
        state.calls.some(
          (c) => c.method === "POST" && c.path === "/api/projects/create-from-idea",
        ),
      ).toBe(false);
    });
    expect(screen.getByTestId("project-dispatcher-chat-view")).toBeInTheDocument();

    // 5. 切到「⚡ 待我拍板」与分类「设置」中心并保存配置
    await openViaCommandPalette(user, "triage");
    expect(await screen.findByTestId("quick-triage-view")).toBeInTheDocument();

    const settingsView = await openSettings(user, "models");
    expect(
      within(settingsView).getByTestId("settings-open-model-picker"),
    ).toBeInTheDocument();
    await user.click(screen.getByTestId("settings-nav-dispatch"));
    await selectStudioOption(
      user,
      within(settingsView).getByTestId("settings-trust-level"),
      "full_auto",
    );
    await waitFor(() => {
      const patchCall = state.calls.find(
        (c) => c.method === "PATCH" && c.path === "/api/studio/settings",
      );
      expect(patchCall?.body).toMatchObject({ trustLevel: "full_auto" });
    });

    await user.click(screen.getByTestId("settings-nav-network"));
    const connectCard = await within(settingsView).findByTestId(
      "app-connect-info-card",
    );
    expect(
      await within(connectCard).findByText("http://192.168.1.88:3900"),
    ).toBeInTheDocument();
  });

  it("13. LoginView exposes configurable remote server URL for desktop and mobile apps", async () => {
    const state = createMockState(false);
    installFetchMock(state);
    const user = userEvent.setup();
    render(<App />);

    await user.click(await screen.findByTestId("toggle-server-url-button"));
    const urlInput = screen.getByTestId("server-url-input");
    await user.type(urlInput, "http://192.168.1.88:3900");
    expect(urlInput).toHaveValue("http://192.168.1.88:3900");
  });

  it("14. renders Tauri drag regions, supports 6 palette presets with persistence and default reset, and syncs set_window_appearance", async () => {
    const invokeMock = vi.fn(async (cmd: string) => {
      if (cmd === "get_desktop_runtime_info") {
        return { serverUrl: "http://127.0.0.1:3900", managedServer: false };
      }
      return null;
    });
    const win = window as unknown as Record<string, unknown>;
    win.__TAURI_INTERNALS__ = { invoke: invokeMock };

    try {
      const state = createMockState(true);
      installFetchMock(state);
      const user = userEvent.setup();
      const { container } = render(<App />);

      const dragRegions = await waitFor(() => {
        const els = container.querySelectorAll("[data-tauri-drag-region]");
        expect(els.length).toBeGreaterThanOrEqual(1);
        return els;
      });
      expect(dragRegions[0]).toBeTruthy();
      expect(document.documentElement.dataset.desktop).toBe("true");
      expect(document.documentElement.dataset.studioTheme).toBe("studio-quiet-dark");
      expect(document.documentElement.dataset.palette).toBe("studio-quiet-dark");
      expect(invokeMock).toHaveBeenCalledWith("set_window_appearance", {
        theme: "dark",
        bgHex: "#08080a",
      });

      const settingsView = await openSettings(user, "appearance");
      await user.click(within(settingsView).getByTestId("settings-theme-mode-light"));
      expect(invokeMock).toHaveBeenCalledWith("set_window_appearance", {
        theme: "light",
        bgHex: "#efeff0",
      });
      await user.click(within(settingsView).getByTestId("settings-theme-mode-dark"));
      expect(invokeMock).toHaveBeenCalledWith("set_window_appearance", {
        theme: "dark",
        bgHex: "#08080a",
      });

      // Settings theme dropdown + live preview: switch to Tokyo Night, then Catppuccin Latte, then reset to default (studio-quiet-dark)
      const appearanceCard = await within(settingsView).findByTestId(
        "settings-appearance-card",
      );
      const themeSelect = within(appearanceCard).getByTestId("settings-theme-select");
      expect(themeSelect).toHaveAttribute("role", "combobox");
      expect(within(appearanceCard).getByTestId("settings-theme-preview-stage")).toHaveAttribute(
        "data-preview-theme-id",
        "studio-quiet-dark",
      );

      await user.click(themeSelect);
      const listbox1 = await screen.findByTestId("settings-theme-listbox");
      await user.click(within(listbox1).getByTestId("settings-theme-option-tokyo-night"));
      expect(document.documentElement.dataset.studioTheme).toBe("tokyo-night");
      expect(document.documentElement.dataset.palette).toBe("tokyo-night");
      expect(window.localStorage.getItem("gamestudio_studio_theme_id")).toBe("tokyo-night");
      expect(invokeMock).toHaveBeenCalledWith("set_window_appearance", {
        theme: "dark",
        bgHex: "#1a1b26",
      });

      await user.click(themeSelect);
      const listbox2 = await screen.findByTestId("settings-theme-listbox");
      await user.click(within(listbox2).getByTestId("settings-theme-option-catppuccin-latte"));
      expect(document.documentElement.dataset.theme).toBe("light");
      expect(document.documentElement.dataset.studioTheme).toBe("catppuccin-latte");
      expect(window.localStorage.getItem("gamestudio_studio_theme_id")).toBe("catppuccin-latte");

      await user.click(within(appearanceCard).getByTestId("settings-theme-reset-button"));
      expect(document.documentElement.dataset.theme).toBe("dark");
      expect(document.documentElement.dataset.studioTheme).toBe("studio-quiet-dark");
      expect(window.localStorage.getItem("gamestudio_studio_theme_id")).toBe("studio-quiet-dark");
    } finally {
      delete win.__TAURI_INTERNALS__;
      delete document.documentElement.dataset.desktop;
      delete document.documentElement.dataset.palette;
    }
  });

  it("15. displays project live progress strip and 4-column auto-refreshing Task Kanban board with drill-down into Worker drawer", async () => {
    const state = createMockState(true);
    const now = Date.now();
    state.dispatchOverview = {
      projects: [
        {
          projectId: "proj-frosttd",
          projectName: "FrostTD",
          slug: "frost-td",
          engineType: "unity",
          status: "working",
          activeWorkersCount: 2,
          totalJobsCount: 4,
          doneJobsCount: 1,
          pendingDecisionCount: 0,
          activeGoal: "塔防核心闭环",
          latestDigest: "执行中",
          repoPath: "/Volumes/FData/FrostTD",
          orcaEnvironment: "local",
          dispatcherAgent: "opencode2",
          dispatcherModel: "",
          updatedAt: now,
        },
        {
          projectId: "proj-bubble",
          projectName: "3DBubble",
          slug: "star-drifter",
          engineType: "unity",
          status: "new_outcome",
          activeWorkersCount: 0,
          totalJobsCount: 1,
          doneJobsCount: 1,
          pendingDecisionCount: 0,
          activeGoal: "泡泡消除验收",
          latestDigest: "全部完成",
          repoPath: "/Volumes/FData/StarDrifter",
          orcaEnvironment: "local",
          dispatcherAgent: "opencode2",
          dispatcherModel: "",
          updatedAt: now,
        },
      ],
      pendingDecisions: [],
    };
    state.dispatchByProject = {
      "proj-frosttd": {
        thread: {
          projectId: "proj-frosttd",
          orcaEnvironment: "local",
          orcaRepoId: "repo-1",
          orcaRepoPath: "/Volumes/FData/FrostTD",
          orcaRunId: "run-1",
          dispatcherAgent: "opencode2",
          dispatcherModel: null,
          status: "working",
          activeGoal: "塔防核心闭环",
          latestDigest: "正在推进",
          lastError: null,
          createdAt: now - 120_000,
          updatedAt: now,
        },
        messages: [],
        skills: state.skills,
        jobs: [
          {
            id: "job-done",
            projectId: "proj-frosttd",
            dispatchMessageId: null,
            orcaEnvironment: "local",
            orcaRunId: "run-1",
            orcaDispatchId: "disp-done",
            taskTitle: "关卡策划案定稿",
            roleLabel: "策划",
            agentId: "antigravity",
            modelId: null,
            worktreeMode: "current",
            skillIds: [],
            specMd: "# 策划",
            dependsOnJobIds: [],
            attemptNo: 1,
            maxAutoHealRounds: 2,
            status: "done",
            lastError: null,
            resultSummary: "关卡配置表已输出",
            previewUrl: null,
            startedAt: now - 100_000,
            createdAt: now - 110_000,
            updatedAt: now - 60_000,
            finishedAt: now - 60_000,
          },
          {
            id: "job-run",
            projectId: "proj-frosttd",
            dispatchMessageId: null,
            orcaEnvironment: "local",
            orcaRunId: "run-1",
            orcaDispatchId: "disp-run",
            taskTitle: "核心战斗开发",
            roleLabel: "技术",
            agentId: "claude",
            modelId: null,
            worktreeMode: "current",
            skillIds: [],
            specMd: "# 技术派单\n依据 `docs/design/plan-td.md` 完成开发。",
            dependsOnJobIds: ["job-done"],
            attemptNo: 1,
            maxAutoHealRounds: 2,
            status: "running",
            lastError: null,
            resultSummary:
              "已依据策划案实现核心波次调度，技术方案已写入 docs/tech/combat-spec.md。",
            previewUrl: null,
            startedAt: now - 25_000,
            createdAt: now - 30_000,
            updatedAt: now,
            finishedAt: null,
            deliverables: [
              {
                path: "docs/tech/combat-spec.md",
                name: "combat-spec.md",
                title: "核心战斗技术方案",
                category: "tech",
                kind: "markdown",
              },
            ],
            referencedDocs: [
              {
                path: "docs/design/plan-td.md",
                name: "plan-td.md",
                title: "塔防数值策划案",
                category: "design",
                kind: "markdown",
              },
            ],
          },
          {
            id: "job-queue",
            projectId: "proj-frosttd",
            dispatchMessageId: null,
            orcaEnvironment: "local",
            orcaRunId: "run-1",
            orcaDispatchId: null,
            taskTitle: "自动化回归验收",
            roleLabel: "QA",
            agentId: "antigravity",
            modelId: null,
            worktreeMode: "current",
            skillIds: [],
            specMd: "# QA",
            dependsOnJobIds: ["job-run"],
            attemptNo: 1,
            maxAutoHealRounds: 2,
            status: "queued",
            lastError: null,
            resultSummary: null,
            previewUrl: null,
            startedAt: null,
            createdAt: now - 30_000,
            updatedAt: now,
            finishedAt: null,
          },
          {
            id: "job-attn",
            projectId: "proj-frosttd",
            dispatchMessageId: null,
            orcaEnvironment: "local",
            orcaRunId: "run-1",
            orcaDispatchId: "disp-attn",
            taskTitle: "美术资源打包确认",
            roleLabel: "美术",
            agentId: "codex",
            modelId: null,
            worktreeMode: "current",
            skillIds: [],
            specMd: "# 美术",
            dependsOnJobIds: [],
            attemptNo: 1,
            maxAutoHealRounds: 2,
            status: "needs_input",
            lastError: null,
            resultSummary: null,
            previewUrl: null,
            startedAt: now - 15_000,
            createdAt: now - 20_000,
            updatedAt: now,
            finishedAt: null,
          },
        ],
      },
      "proj-bubble": {
        thread: {
          projectId: "proj-bubble",
          orcaEnvironment: "local",
          orcaRepoId: "repo-2",
          orcaRepoPath: "/Volumes/FData/StarDrifter",
          orcaRunId: "run-2",
          dispatcherAgent: "opencode2",
          dispatcherModel: null,
          status: "new_outcome",
          activeGoal: "泡泡消除验收",
          latestDigest: "已完成",
          lastError: null,
          createdAt: now - 90_000,
          updatedAt: now,
        },
        messages: [],
        skills: state.skills,
        jobs: [
          {
            id: "job-bubble-done",
            projectId: "proj-bubble",
            dispatchMessageId: null,
            orcaEnvironment: "local",
            orcaRunId: "run-2",
            orcaDispatchId: "disp-b1",
            taskTitle: "3D 物理发射器修复",
            roleLabel: "技术",
            agentId: "antigravity",
            modelId: null,
            worktreeMode: "current",
            skillIds: [],
            specMd: "# fix",
            dependsOnJobIds: [],
            attemptNo: 1,
            maxAutoHealRounds: 2,
            status: "done",
            lastError: null,
            resultSummary: "物理发射器修复通过",
            previewUrl: null,
            startedAt: now - 50_000,
            createdAt: now - 55_000,
            updatedAt: now - 10_000,
            finishedAt: now - 10_000,
          },
        ],
      },
    };
    state.workerLogsByJob = {
      "job-run": [{ role: "assistant", body: "正在实现战斗状态机与波次生成" }],
    };
    state.knowledgeByProject = {
      "proj-frosttd": {
        workspaceRoot: "/Volumes/FData/FrostTD",
        counts: { all: 3, design: 1, tech: 1, art: 1, qa: 0, general: 0 },
        items: [
          {
            path: "docs/design/plan-td.md",
            name: "plan-td.md",
            title: "塔防数值策划案",
            category: "design",
            kind: "markdown",
            sizeBytes: 1024,
            updatedAt: now - 80_000,
            excerpt: "塔防波形与冰冻塔减速曲线规范",
            producedByJobId: "job-done",
            producedByRole: "策划",
            producedByTitle: "关卡策划案定稿",
          },
          {
            path: "docs/tech/combat-spec.md",
            name: "combat-spec.md",
            title: "核心战斗技术方案",
            category: "tech",
            kind: "markdown",
            sizeBytes: 2048,
            updatedAt: now - 20_000,
            excerpt: "波次管理与帧同步状态机架构说明",
            producedByJobId: "job-run",
            producedByRole: "技术",
            producedByTitle: "核心战斗开发",
          },
          {
            path: "docs/art/hero-process.md",
            name: "hero-process.md",
            title: "冰霜塔美术制作过程",
            category: "art",
            kind: "markdown",
            sizeBytes: 900,
            updatedAt: now - 15_000,
            excerpt: "概念草图、SVG 矢量化与绿幕抠图流程说明",
            producedByJobId: "job-attn",
            producedByRole: "美术",
            producedByTitle: "美术资源打包确认",
          },
        ],
      },
    };
    state.knowledgeContents = {
      "proj-frosttd:docs/design/plan-td.md":
        "# 塔防数值策划案\n\n第 1 波起冰冻塔提供 30% 减速。",
      "proj-frosttd:docs/tech/combat-spec.md":
        "# 核心战斗技术方案\n\n采用独立 Tick 状态机与对象池管理子弹。",
      "proj-frosttd:docs/art/hero-process.md":
        "# 冰霜塔美术制作过程\n\n采用 3 层青蓝晶簇 SVG + 高光滤镜分层渲染。",
    };

    installFetchMock(state);
    seedProjectChatStartup("proj-frosttd");
    const user = userEvent.setup();
    render(<App />);

    await user.click(await screen.findByTestId("project-switcher-trigger"));
    await user.click(await screen.findByTestId("project-switcher-item-proj-frosttd"));
    await user.click(screen.getByTestId("rail-nav-comm"));
    await user.click(await screen.findByTestId("v1-nav-supervisor"));

    // 1. 会话上方保持纯净（无 progress-strip 堆叠），通过右侧工具栏打开并排右侧栏查看进度 (4 Worker + 3 DAG = 2/7 = 29%)
    expect(screen.queryByTestId("project-progress-strip")).toBeNull();
    await user.keyboard("{Control>}.{/Control}");
    const rightPanel = await screen.findByTestId("execution-inspector-drawer");
    const strip = await within(rightPanel).findByTestId("dock-overview-milestone-summary");
    expect(strip).toHaveTextContent("29%");
    expect(strip).toHaveTextContent("已完成 2/7 项");
    await user.keyboard("{Control>}.{/Control}");

    // 2. Switch to Project Task Kanban Board
    await user.click(screen.getByTestId("project-view-tab-board"));
    await user.click(await screen.findByTestId("board-view-switcher-kanban"));
    const kanban = await screen.findByTestId("project-task-kanban-board");
    const headerProgress = screen.getByTestId("board-header-progress");
    expect(headerProgress).toHaveTextContent("2/7");
    expect(headerProgress).toHaveTextContent("29%");

    const colQueued = within(kanban).getByTestId("kanban-column-backlog");
    const colRunning = within(kanban).getByTestId("kanban-column-executing");
    const colDone = within(kanban).getByTestId("kanban-column-completed");

    expect(
      within(colQueued).getByTestId("kanban-job-card-job-queue"),
    ).toBeInTheDocument();
    expect(
      within(colRunning).getByTestId("kanban-job-card-job-run"),
    ).toBeInTheDocument();
    expect(
      within(colRunning).getByTestId("kanban-dag-card-t-client"),
    ).toBeInTheDocument();
    expect(
      within(colRunning).getByTestId("kanban-job-card-job-attn"),
    ).toBeInTheDocument();
    const colReviewing = within(kanban).getByTestId("kanban-column-reviewing");
    expect(
      within(colReviewing).getByTestId("kanban-dag-card-t-ui"),
    ).toBeInTheDocument();
    expect(
      within(colDone).getByTestId("kanban-job-card-job-done"),
    ).toBeInTheDocument();
    expect(
      within(colDone).getByTestId("kanban-dag-card-t-design"),
    ).toBeInTheDocument();

    // 3. Trigger manual refresh inside header ⋯ menu
    expect(within(kanban).queryByTestId("kanban-auto-refresh-toggle")).toBeNull();
    const callsBeforeRefresh = state.calls.filter(
      (c) => c.method === "GET" && c.path === "/api/projects/proj-frosttd/dispatch",
    ).length;
    await user.click(screen.getByTestId("kanban-batch-actions-trigger"));
    await user.click(await screen.findByRole("menuitem", { name: "刷新数据" }));
    await waitFor(() => {
      const callsAfterRefresh = state.calls.filter(
        (c) =>
          c.method === "GET" &&
          c.path === "/api/projects/proj-frosttd/dispatch",
      ).length;
      expect(callsAfterRefresh).toBeGreaterThan(callsBeforeRefresh);
    });

    // 4. Click running job card to open Single-Task Focused Report drawer, then switch to Worker logs tab
    await user.click(within(kanban).getByTestId("kanban-job-card-job-run"));
    const drawer = await screen.findByTestId("execution-inspector-drawer");
    expect(drawer).toHaveAttribute("data-inspector-scope", "task");
    expect(within(drawer).getByTestId("drawer-focused-task-header")).toHaveTextContent(
      "核心战斗开发",
    );
    const reportView = await within(drawer).findByTestId("drawer-task-report-view");
    expect(
      await within(reportView).findByText(
        /采用独立 Tick 状态机与对象池管理子弹/,
      ),
    ).toBeInTheDocument();
    expect(within(reportView).getByText("docs/design/plan-td.md")).toBeInTheDocument();

    expect(within(drawer).queryByTestId("task-header-open-worker-job-run")).toBeNull();
    await user.click(within(drawer).getByTestId("right-dock-more-menu-trigger"));
    await user.click(await screen.findByTestId("task-header-open-worker-job-run"));
    expect(await within(drawer).findByTestId("drawer-focused-worker-view")).toBeInTheDocument();
    expect(
      await within(drawer).findByText(/正在实现战斗状态机与波次生成/),
    ).toBeInTheDocument();
    await user.keyboard("{Control>}.{/Control}");

    // 4b. Open Project Knowledge Base tab, expand Art bucket (all buckets default collapsed except active doc), and create a new doc
    await user.click(screen.getByTestId("rail-nav-docs"));
    const kbView = await screen.findByTestId("project-knowledge-base-view");
    const docsCol2ForArt = await screen.findByTestId("col2-docs-panel");
    await user.click(await within(docsCol2ForArt).findByTestId("col2-docs-group-art-toggle"));
    const artDocBtn = await within(within(docsCol2ForArt).getByTestId("col2-docs-group-art")).findByTestId("col2-docs-wiki-item");
    await user.click(artDocBtn);
    expect(
      await within(kbView).findByText(
        /采用 3 层青蓝晶簇 SVG \+ 高光滤镜分层渲染/,
      ),
    ).toBeInTheDocument();

    await user.click(await screen.findByTestId("col2-docs-add-btn"));
    const kbForm = await within(kbView).findByTestId("kb-create-form");
    await user.type(within(kbForm).getByTestId("kb-create-filename"), "qa-notes.md");
    await user.type(
      within(kbForm).getByTestId("kb-create-content"),
      "# 回归核验纪要\n\n已确认通过",
    );
    await user.click(within(kbForm).getByTestId("kb-create-submit"));
    await waitFor(() => {
      const saveCall = state.calls.find(
        (c) =>
          c.method === "POST" && c.path === "/api/projects/proj-frosttd/knowledge/file",
      );
      expect(saveCall).toBeDefined();
    });

    // Switch back to Board tab so step 5 verifies switching projects on Board mode
    await user.click(screen.getByTestId("project-view-tab-board"));

    // 5. Switch to another project while on Board mode -> keeps showing Board for new project
    await user.click(await screen.findByTestId("project-switcher-trigger"));
    await user.click(await screen.findByTestId("project-switcher-item-proj-bubble"));
    await user.click(await screen.findByTestId("project-view-tab-board"));
    await user.click(await screen.findByTestId("board-view-switcher-kanban"));
    const bubbleKanban = await screen.findByTestId("project-task-kanban-board");
    expect(
      await within(bubbleKanban).findByTestId(
        "kanban-job-card-job-bubble-done",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByTestId("board-header-progress"),
    ).toHaveTextContent("100%");
  });

  it("16. supports interrupted turn recovery, failed job retry + blocked downstream, gate report card, canonical ledger filtering, evolution approval, and efficiency settings", async () => {
    const state = createMockState(true);
    const now = Date.now();
    const pendingEvo: EvolutionProposal = {
      id: "evo-prop-1",
      projectId: "proj-frosttd",
      projectName: "FrostTD",
      sourceJobId: "job-fail-1",
      triggerKind: "qa_fix_cycle",
      proposalKind: "tool_script",
      slug: "frosttd-gate-check",
      title: "固化 0-Token 校验脚本",
      rationaleMd: "提炼自 QA 验收规律，后续零成本秒检",
      evidence: {},
      payload: {},
      verificationStatus: "passed",
      verificationLog: "node --check 语法干跑验证通过",
      status: "draft",
      targetRef: null,
      createdAt: now,
      resolvedAt: null,
    };
    state.evolutionProposals = [pendingEvo];
    state.dispatchOverview = {
      projects: [
        {
          projectId: "proj-frosttd",
          projectName: "FrostTD",
          slug: "frost-td",
          engineType: "unity",
          status: "needs_you",
          activeWorkersCount: 1,
          totalJobsCount: 2,
          doneJobsCount: 0,
          pendingDecisionCount: 0,
          activeGoal: "优化塔防性能",
          latestDigest: "存在失败与待拍板进化提案",
          repoPath: "/Volumes/FData/FrostTD",
          orcaEnvironment: "local",
          dispatcherAgent: "opencode2",
          dispatcherModel: "",
          updatedAt: now,
        },
      ],
      pendingDecisions: [],
      pendingEvolutionCount: 1,
      pendingEvolutions: [pendingEvo],
    };
    state.dispatchByProject = {
      "proj-frosttd": {
        thread: {
          projectId: "proj-frosttd",
          orcaEnvironment: "local",
          orcaRepoId: "repo-1",
          orcaRepoPath: "/Volumes/FData/FrostTD",
          orcaRunId: "run-1",
          dispatcherAgent: "opencode2",
          dispatcherModel: "",
          status: "idle",
          activeGoal: "优化塔防性能",
          latestDigest: "待恢复",
          lastError: null,
          interruptedTurn: {
            userInput: "继续完成技能升级重构",
            startedAt: now - 10_000,
          },
          compactionCount: 1,
          createdAt: now - 50_000,
          updatedAt: now,
        },
        messages: [
          {
            id: "msg-u1",
            projectId: "proj-frosttd",
            role: "user",
            kind: "text",
            contentMd: "继续完成技能升级重构",
            payload: {},
            status: "sent",
            decisionChoice: null,
            createdAt: now - 5_000,
            resolvedAt: null,
          },
        ],
        jobs: [
          {
            id: "job-fail-1",
            projectId: "proj-frosttd",
            dispatchMessageId: "cap-1",
            orcaEnvironment: "local",
            orcaRunId: "run-1",
            orcaDispatchId: "disp-fail",
            taskTitle: "战斗数值解析重构",
            roleLabel: "技术",
            agentId: "antigravity",
            modelId: null,
            worktreeMode: "current",
            skillIds: [],
            specMd: "spec",
            dependsOnJobIds: [],
            attemptNo: 1,
            maxAutoHealRounds: 2,
            status: "failed",
            lastError: "JSON syntax error",
            resultSummary: null,
            previewUrl: null,
            modelTier: "t2",
            gateStatus: "failed",
            gateReport: {
              status: "failed",
              ranAt: now,
              checks: [
                {
                  name: "json:docs/config.json",
                  ok: false,
                  severity: "hard",
                  detail: "JSON 解析失败",
                },
              ],
            },
            checkpointPath: ".gamestudio/checkpoints/job-fail-1.md",
            costUsd: 0.0024,
            createdAt: now - 40_000,
            updatedAt: now - 10_000,
            finishedAt: now - 10_000,
          },
          {
            id: "job-blocked-2",
            projectId: "proj-frosttd",
            dispatchMessageId: "cap-1",
            orcaEnvironment: "local",
            orcaRunId: "run-1",
            orcaDispatchId: null,
            taskTitle: "下游 QA 验收",
            roleLabel: "QA",
            agentId: "antigravity",
            modelId: null,
            worktreeMode: "current",
            skillIds: [],
            specMd: "spec",
            dependsOnJobIds: ["job-fail-1"],
            attemptNo: 1,
            maxAutoHealRounds: 2,
            status: "queued",
            blockedReason: "前置任务未通过，等待恢复后自动续跑",
            lastError: null,
            resultSummary: null,
            previewUrl: null,
            createdAt: now - 40_000,
            updatedAt: now - 10_000,
            finishedAt: null,
          },
        ],
        skills: state.skills,
        knowledgeCount: 4,
        metrics: {
          projectId: "proj-frosttd",
          totalJobs: 2,
          doneJobs: 0,
          failedJobs: 1,
          activeJobs: 1,
          tierBreakdown: { t1: 0, t2: 2, t3: 0 },
          gatePassedCount: 0,
          gateFailedCount: 1,
          totalDurationMs: 30_000,
          avgDurationMs: 30_000,
          totalInputTokens: 1200,
          totalCachedTokens: 540,
          totalOutputTokens: 320,
          totalCostUsd: 0.0024,
          todayStudioCostUsd: 0.0024,
          dailyBudgetUsd: 5,
          compactionCount: 1,
          estimatedTokensSaved: 850,
          skillsSummary: { activeCount: 1, staleCount: 0, lowSuccessCount: 0 },
        },
      },
    };
    state.knowledgeByProject = {
      "proj-frosttd": {
        workspaceRoot: "/Volumes/FData/FrostTD",
        counts: { all: 4, design: 2, tech: 1, art: 0, qa: 0, general: 1 },
        items: [
          {
            path: "docs/_ledger/CONSTRAINTS.md",
            name: "CONSTRAINTS.md",
            title: "硬约束账本",
            category: "general",
            kind: "markdown",
            docStatus: "canonical",
            isLedger: true,
            sizeBytes: 256,
            updatedAt: now,
            excerpt: "锁定规则",
          },
          {
            path: "docs/design/active.md",
            name: "active.md",
            title: "现行数值策划",
            category: "design",
            kind: "markdown",
            docStatus: "canonical",
            sizeBytes: 400,
            updatedAt: now,
            excerpt: "现行规则",
          },
          {
            path: "docs/design/legacy-v1.md",
            name: "legacy-v1.md",
            title: "历史废弃策划 v1",
            category: "design",
            kind: "markdown",
            docStatus: "superseded",
            sizeBytes: 300,
            updatedAt: now - 10_000,
            excerpt: "已过时规则",
          },
        ],
      },
    };
    state.knowledgeContents = {
      "proj-frosttd:docs/_ledger/CONSTRAINTS.md": "# 硬约束\n- 严禁外部音频",
      "proj-frosttd:docs/design/active.md": "# 现行数值策划",
      "proj-frosttd:docs/design/legacy-v1.md": "# 历史废弃策划 v1",
    };

    installFetchMock(state);
    seedProjectChatStartup("proj-frosttd");
    const user = userEvent.setup();
    render(<App />);

    // 1. Interrupted turn banner + compact / reflect actions on Project chat
    const banner = await screen.findByTestId("interrupted-recovery-banner");
    expect(within(banner).getByText(/继续完成技能升级重构/)).toBeInTheDocument();
    await user.click(within(banner).getByTestId("recover-interrupted-button"));
    await waitFor(() => {
      expect(
        state.calls.some((c) => c.path === "/api/projects/proj-frosttd/dispatch/recover"),
      ).toBe(true);
    });

    await user.keyboard("{Control>}.{/Control}");
    const rightPanel16 = await screen.findByTestId("execution-inspector-drawer");
    await user.click(within(rightPanel16).getByTestId("right-dock-more-menu-trigger"));
    await user.click(await screen.findByTestId("compact-history-button"));
    await waitFor(() => {
      expect(
        state.calls.some((c) => c.path === "/api/projects/proj-frosttd/dispatch/compact"),
      ).toBe(true);
    });
    await user.keyboard("{Control>}.{/Control}");

    // 2. Kanban board shows failed retry button & blocked downstream in attention column + drawer 3-tier recovery & gate card
    await user.click(screen.getByTestId("project-view-tab-board"));
    await user.click(await screen.findByTestId("board-view-switcher-kanban"));
    const kanban = await screen.findByTestId("project-task-kanban-board");
    const attentionCol = within(kanban).getByTestId("kanban-column-executing");
    const backlogCol = within(kanban).getByTestId("kanban-column-backlog");
    expect(within(attentionCol).getByTestId("kanban-job-card-job-fail-1")).toBeInTheDocument();
    expect(within(backlogCol).getByTestId("kanban-job-card-job-blocked-2")).toBeInTheDocument();
    expect(within(backlogCol).getByText("前置任务未通过，等待恢复后自动续跑")).toBeInTheDocument();

    // Open drawer report view -> inspect gate report card + 3 recovery buttons
    await user.click(within(attentionCol).getByTestId("kanban-job-card-job-fail-1"));
    const drawer = await screen.findByTestId("execution-inspector-drawer");
    const gateCard = await within(drawer).findByTestId("drawer-gate-report-card");
    expect(within(gateCard).getByText(/json:docs\/config\.json/)).toBeInTheDocument();
    await user.click(within(drawer).getByTestId("right-dock-more-menu-trigger"));
    const escalateItem = await screen.findByRole("menuitem", { name: "升至高阶档重试" });
    await user.click(escalateItem);
    await waitFor(() => {
      const retryCall = state.calls.find(
        (c) => c.path === "/api/projects/proj-frosttd/dispatch/workers/job-fail-1/retry",
      );
      expect(retryCall?.body).toEqual({ mode: "escalate_t3" });
    });
    await user.keyboard("{Control>}.{/Control}");

    // 3. Knowledge base ledgers strip + active-only filter (hides historical)
    await user.click(screen.getByTestId("rail-nav-docs"));
    const kbView = await screen.findByTestId("project-knowledge-base-view");
    const docsCol2 = await screen.findByTestId("col2-docs-panel");
    const histToggle = within(docsCol2).queryByTestId("col2-docs-wiki-historical-toggle");
    if (histToggle) await user.click(histToggle);
    expect(await within(docsCol2).findByText("历史废弃策划 v1")).toBeInTheDocument();
    await user.click(within(docsCol2).getByTestId("col2-docs-wiki-historical-toggle"));
    expect(within(kbView).queryByText("历史废弃策划 v1")).not.toBeInTheDocument();
    await user.click(within(kbView).getByTestId("wiki-governance-menu-trigger"));
    await user.click(await screen.findByTestId("kb-refresh-ledgers-button"));
    await waitFor(() => {
      expect(
        state.calls.some(
          (c) => c.path === "/api/projects/proj-frosttd/knowledge/ledgers/refresh",
        ),
      ).toBe(true);
    });

    // 4. Quick Triage (Turn-Based Inbox) shows self-evolution proposal & approves it
    await openViaCommandPalette(user, "triage");
    await screen.findByTestId("turn-based-inbox-view");
    const evoItem = await screen.findByTestId("inbox-item-evolution:evo-prop-1");
    expect(within(evoItem).getByText("固化 0-Token 校验脚本")).toBeInTheDocument();
    await user.click(within(evoItem).getByTestId("inbox-action-primary-evolution:evo-prop-1"));
    await waitFor(
      () => {
        expect(
          state.calls.some(
            (c) => c.path === "/api/evolution/proposals/evo-prop-1/approve",
          ),
        ).toBe(true);
      },
      { timeout: 5000 },
    );

    // 5. Studio settings exposes evolution card under dispatch category
    await openSettings(user, "dispatch");
    const evoCard = await screen.findByTestId("settings-evolution-card");
    expect(within(evoCard).getByText("系统自进化")).toBeInTheDocument();
    await selectStudioOption(
      user,
      within(evoCard).getByTestId("settings-evolution-mode"),
      "auto_project",
    );
    await waitFor(() => {
      const saveCall = state.calls.find(
        (c) => c.method === "PATCH" && c.path === "/api/studio/settings",
      );
      expect((saveCall?.body as Record<string, unknown>)?.evolutionMode).toBe("auto_project");
    });
  });

  it("17. supports collapsible sidebar project trees, cross-project subview switching, docked side-by-side right panel with resize handle, and capsule job chip drill-down", async () => {
    const state = createMockState(true);
    const now = Date.now();
    state.dispatchOverview = {
      projects: [
        {
          projectId: "proj-frosttd",
          projectName: "FrostTD",
          slug: "frost-td",
          engineType: "unity",
          status: "working",
          activeWorkersCount: 1,
          totalJobsCount: 1,
          doneJobsCount: 0,
          pendingDecisionCount: 0,
          activeGoal: "塔防核心开发",
          latestDigest: "进行中",
          repoPath: "/Volumes/FData/FrostTD",
          orcaEnvironment: "local",
          dispatcherAgent: "opencode2",
          dispatcherModel: "",
          updatedAt: now,
        },
        {
          projectId: "proj-bubble",
          projectName: "3DBubble",
          slug: "star-drifter",
          engineType: "unity",
          status: "new_outcome",
          activeWorkersCount: 0,
          totalJobsCount: 1,
          doneJobsCount: 1,
          pendingDecisionCount: 0,
          activeGoal: "泡泡消除验收",
          latestDigest: "完成",
          repoPath: "/Volumes/FData/StarDrifter",
          orcaEnvironment: "local",
          dispatcherAgent: "opencode2",
          dispatcherModel: "",
          updatedAt: now,
        },
      ],
      pendingDecisions: [],
    };
    state.dispatchByProject = {
      "proj-frosttd": {
        thread: {
          projectId: "proj-frosttd",
          orcaEnvironment: "local",
          orcaRepoId: "repo-1",
          orcaRepoPath: "/Volumes/FData/FrostTD",
          orcaRunId: "run-1",
          dispatcherAgent: "opencode2",
          dispatcherModel: "",
          status: "working",
          activeGoal: "塔防核心开发",
          latestDigest: "执行中",
          lastError: null,
          createdAt: now - 30_000,
          updatedAt: now,
        },
        messages: [
          {
            id: "msg-cap-17",
            projectId: "proj-frosttd",
            role: "dispatcher",
            kind: "progress_capsule",
            contentMd: "已派发后台任务",
            payload: {
              jobs: [
                {
                  id: "job-17-a",
                  taskTitle: "编写塔防策划案",
                  roleLabel: "策划",
                  status: "done",
                },
              ],
            },
            status: "sent",
            decisionChoice: null,
            createdAt: now - 10_000,
            resolvedAt: null,
          },
          {
            id: "msg-out-17",
            projectId: "proj-frosttd",
            role: "dispatcher",
            kind: "outcome_card",
            contentMd: "塔防策划案已完成并归档。",
            payload: {
              ticketId: "job-17-a",
              capsuleMessageId: "msg-cap-17",
            },
            status: "sent",
            decisionChoice: null,
            createdAt: now - 5_000,
            resolvedAt: null,
          },
        ],
        jobs: [
          {
            id: "job-17-a",
            projectId: "proj-frosttd",
            dispatchMessageId: "msg-cap-17",
            orcaEnvironment: "local",
            orcaRunId: "run-1",
            orcaDispatchId: "disp-17-a",
            taskTitle: "编写塔防策划案",
            roleLabel: "策划",
            agentId: "antigravity",
            modelId: null,
            worktreeMode: "current",
            skillIds: [],
            specMd: "# 策划任务书",
            dependsOnJobIds: [],
            attemptNo: 1,
            maxAutoHealRounds: 2,
            status: "done",
            lastError: null,
            resultSummary: "策划案已归档",
            previewUrl: null,
            createdAt: now - 20_000,
            updatedAt: now - 5_000,
            finishedAt: now - 5_000,
          },
        ],
        skills: state.skills,
        knowledgeCount: 2,
      },
      "proj-bubble": {
        thread: {
          projectId: "proj-bubble",
          orcaEnvironment: "local",
          orcaRepoId: "repo-2",
          orcaRepoPath: "/Volumes/FData/StarDrifter",
          orcaRunId: "run-2",
          dispatcherAgent: "opencode2",
          dispatcherModel: "",
          status: "new_outcome",
          activeGoal: "泡泡消除",
          latestDigest: "完成",
          lastError: null,
          createdAt: now - 20_000,
          updatedAt: now,
        },
        messages: [],
        jobs: [
          {
            id: "job-17-b",
            projectId: "proj-bubble",
            dispatchMessageId: null,
            orcaEnvironment: "local",
            orcaRunId: "run-2",
            orcaDispatchId: "disp-17-b",
            taskTitle: "泡泡碰撞优化",
            roleLabel: "技术",
            agentId: "claude",
            modelId: null,
            worktreeMode: "current",
            skillIds: [],
            specMd: "# 技术优化",
            dependsOnJobIds: [],
            attemptNo: 1,
            maxAutoHealRounds: 2,
            status: "done",
            lastError: null,
            resultSummary: "已通过碰撞单测",
            previewUrl: null,
            createdAt: now - 15_000,
            updatedAt: now - 1_000,
            finishedAt: now - 1_000,
          },
        ],
        skills: state.skills,
      },
    };

    installFetchMock(state);
    seedProjectChatStartup("proj-frosttd");
    const origInnerWidth = window.innerWidth;
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: 1440,
    });
    try {
    const user = userEvent.setup();
    render(<App />);

    // 1. 当前项目默认处于沟通模式；冗余进度胶囊已移除，点击成果验收卡直接推开并排右侧栏并聚焦任务报告
    await user.click(await screen.findByTestId("project-view-tab-board"));
    expect(await screen.findByTestId("project-view-tab-board")).toBeInTheDocument();
    await user.click(screen.getByTestId("rail-nav-comm"));
    await user.click(await screen.findByTestId("v1-nav-supervisor"));
    expect(screen.queryByTestId("progress-capsule-msg-cap-17")).toBeNull();
    const outcomeReportBtn = await screen.findByTestId("outcome-open-report-msg-out-17");
    await user.click(outcomeReportBtn);

    const dockedPanel = await screen.findByTestId("execution-inspector-drawer");
    expect(dockedPanel).toHaveAttribute("data-docked", "true");
    expect(dockedPanel).toHaveAttribute("data-inspector-scope", "task");
    expect(dockedPanel.className).toContain("lg:relative");
    expect(within(dockedPanel).getByTestId("right-panel-resize-handle")).toBeInTheDocument();
    expect(
      within(dockedPanel).getByTestId("drawer-focused-task-header"),
    ).toHaveTextContent("编写塔防策划案");
    await within(dockedPanel).findByTestId("drawer-task-report-view");

    // 2. 折叠与重新展开当前项目侧栏（3+1 Col 2 折叠与恢复）
    await user.click(screen.getByTestId("sidebar-collapse-button"));
    expect(await screen.findByTestId("col3-restore-col2-btn")).toBeInTheDocument();
    await user.click(screen.getByTestId("col3-restore-col2-btn"));
    expect(screen.getByTestId("project-switcher-trigger")).toBeInTheDocument();

    // 3. 切换至另一个项目并直达它的「看板」视图
    await user.click(await screen.findByTestId("project-switcher-trigger"));
    await user.click(await screen.findByTestId("project-switcher-item-proj-bubble"));
    await user.click(await screen.findByTestId("project-view-tab-board"));
    await user.click(await screen.findByTestId("board-view-switcher-kanban"));
    const bubbleKanban = await screen.findByTestId("project-task-kanban-board");
    expect(await within(bubbleKanban).findByTestId("kanban-job-card-job-17-b")).toBeInTheDocument();
    } finally {
      Object.defineProperty(window, "innerWidth", {
        configurable: true,
        writable: true,
        value: origInnerWidth,
      });
    }
  });

  it("18. consolidates bottom-left controls into Codex-style avatar menu and routes workspace preferences in categorized settings", async () => {
    window.localStorage.setItem("gamestudio_right_panel_width", "520");
    const state = createMockState(true);
    installFetchMock(state);
    const user = userEvent.setup();
    render(<App />);

    // 1. 左下角仅保留个人头像菜单触发按钮，无外露设置/配色/深浅色/专业模式杂乱控件
    const sidebar = await screen.findByTestId("desktop-sidebar");
    const rail = sidebar;
    expect(within(rail).getByTestId("account-menu-trigger")).toBeInTheDocument();
    // footer holds v1-footer-settings-btn
    
    
    expect(within(sidebar).queryByTestId("palette-picker-button")).toBeNull();
    expect(within(sidebar).queryByTestId("pro-mode-toggle")).toBeNull();

    // 2. 点击头像弹出菜单，包含设置、账户与安全、刷新与退出登录
    const menu = await openAccountMenu(user);
    expect(within(menu).getByTestId("nav-settings")).toBeInTheDocument();
    expect(within(menu).getByTestId("open-account-modal-button")).toBeInTheDocument();
    expect(within(menu).getByTestId("menu-refresh-all-button")).toBeInTheDocument();
    expect(within(menu).getByTestId("menu-logout-button")).toBeInTheDocument();

    // 3. 进入分类设置中心，检查 3 组 9 分类并修改本地偏好
    await user.click(within(menu).getByTestId("nav-settings"));
    const settingsView = await screen.findByTestId("studio-settings-view");
    expect(screen.getByTestId("settings-nav-general")).toBeInTheDocument();
    expect(screen.getByTestId("settings-nav-appearance")).toBeInTheDocument();
    expect(screen.getByTestId("settings-nav-models")).toBeInTheDocument();
    expect(screen.getByTestId("settings-nav-dispatch")).toBeInTheDocument();
    expect(screen.getByTestId("settings-nav-quotas")).toBeInTheDocument();
    expect(screen.getByTestId("settings-nav-plugins")).toBeInTheDocument();
    expect(screen.getByTestId("settings-nav-network")).toBeInTheDocument();
    expect(screen.getByTestId("settings-nav-updates")).toBeInTheDocument();
    expect(screen.getByTestId("settings-nav-account")).toBeInTheDocument();

    // 开关桌面提醒与发送快捷键（在「常规」），并重置右侧详情栏默认宽度（在「外观与排版」）
    const notifToggle = within(settingsView).getByTestId("settings-notifications-toggle");
    await user.click(notifToggle);
    expect(window.localStorage.getItem("gamestudio_notifications_enabled")).toBe("0");
    await user.click(notifToggle);
    expect(window.localStorage.getItem("gamestudio_notifications_enabled")).toBe("1");

    await selectStudioOption(
      user,
      within(settingsView).getByTestId("settings-send-shortcut"),
      "mod_enter",
    );
    expect(window.localStorage.getItem("gamestudio_send_shortcut")).toBe("mod_enter");

    await user.click(screen.getByTestId("settings-nav-appearance"));
    expect(within(settingsView).queryByTestId("settings-layout-card")).toBeNull();
    expect(within(settingsView).queryByTestId("settings-reset-panel-width-button")).toBeNull();

    // 切到「账户与安全」分类确认退出与改密入口都在设置中
    await user.click(screen.getByTestId("settings-nav-account"));
    expect(within(settingsView).getByTestId("settings-open-account-modal-button")).toBeInTheDocument();

    // 4. 回到项目总控对话，验证 mod_enter 发送快捷键真实生效（placeholder 保持极简）
    await user.click(screen.getByTestId("settings-back-to-workspace"));
    await user.click(await screen.findByTestId("project-switcher-trigger"));
    await user.click(await screen.findByTestId("project-switcher-item-proj-frosttd"));
    await user.click(await screen.findByTestId("rail-nav-comm"));
    await user.click(await screen.findByTestId("v1-nav-supervisor"));
    const input = await screen.findByTestId("dispatch-chat-input");
    expect(input).toHaveAttribute(
      "placeholder",
      expect.stringContaining("FrostTD"),
    );

    await user.type(input, "测试快捷键发送{Enter}");
    expect(
      state.calls.some((c) => c.path.endsWith("/dispatch/messages")),
    ).toBe(false);

    await user.keyboard("{Control>}{Enter}{/Control}");
    await waitFor(() => {
      const msgCall = state.calls.find(
        (c) => c.method === "POST" && c.path.endsWith("/dispatch/messages"),
      );
      expect(msgCall?.body).toMatchObject({ text: "测试快捷键发送" });
    });
  });

  it("18. hides interrupted-recovery-banner, displays coordinator-planning-indicator, and disables send while thread status is planning", async () => {
    const state = createMockState(true);
    const now = Date.now();
    state.dispatchOverview = {
      projects: [
        {
          projectId: "proj-frosttd",
          projectName: "FrostTD",
          slug: "frost-td",
          engineType: "unity",
          status: "planning",
          activeWorkersCount: 0,
          totalJobsCount: 0,
          doneJobsCount: 0,
          pendingDecisionCount: 0,
          activeGoal: "规划执行过程交流网",
          latestDigest: "总控规划中",
          repoPath: "/Volumes/FData/FrostTD",
          orcaEnvironment: "local",
          dispatcherAgent: "opencode2",
          dispatcherModel: "",
          updatedAt: now,
        },
      ],
      pendingDecisions: [],
      pendingEvolutionCount: 0,
      pendingEvolutions: [],
    };
    state.dispatchByProject = {
      "proj-frosttd": {
        thread: {
          projectId: "proj-frosttd",
          orcaEnvironment: "local",
          orcaRepoId: "repo-1",
          orcaRepoPath: "/Volumes/FData/FrostTD",
          orcaRunId: "run-1",
          dispatcherAgent: "opencode2",
          dispatcherModel: "",
          status: "planning",
          activeGoal: "规划执行过程交流网",
          latestDigest: "总控规划中",
          lastError: null,
          interruptedTurn: {
            userInput: "即便历史字段有值，规划中也不应显示中断按钮",
            startedAt: now - 3_000,
          },
          compactionCount: 0,
          createdAt: now - 10_000,
          updatedAt: now,
        },
        messages: [
          {
            id: "msg-u1",
            projectId: "proj-frosttd",
            role: "user",
            kind: "text",
            contentMd: "希望看到 Worker 交流网",
            payload: {},
            status: "sent",
            decisionChoice: null,
            createdAt: now - 2_000,
            resolvedAt: null,
          },
        ],
        jobs: [],
        skills: state.skills,
        knowledgeCount: 0,
        metrics: {
          projectId: "proj-frosttd",
          totalJobs: 0,
          doneJobs: 0,
          failedJobs: 0,
          activeJobs: 0,
          tierBreakdown: { t1: 0, t2: 0, t3: 0 },
          gatePassedCount: 0,
          gateFailedCount: 0,
          totalDurationMs: 0,
          avgDurationMs: 0,
          totalInputTokens: 0,
          totalCachedTokens: 0,
          totalOutputTokens: 0,
          totalCostUsd: 0,
          todayStudioCostUsd: 0,
          dailyBudgetUsd: 5,
          compactionCount: 0,
          estimatedTokensSaved: 0,
          skillsSummary: { activeCount: 1, staleCount: 0, lowSuccessCount: 0 },
        },
      },
    };

    installFetchMock(state);
    seedProjectChatStartup("proj-frosttd");
    const user = userEvent.setup();
    render(<App />);

    const indicator = await screen.findByTestId("coordinator-planning-indicator");
    expect(within(indicator).getByText(/正在分析需求与规划任务/)).toBeInTheDocument();
    expect(screen.queryByTestId("interrupted-recovery-banner")).not.toBeInTheDocument();

    const input = await screen.findByTestId("dispatch-chat-input");
    await user.type(input, "规划中尝试发送");
    expect(screen.getByTestId("dispatch-chat-send")).toBeDisabled();
  });

  it("19. switching projects while viewing Knowledge Base clears previous project activePath and avoids cross-project 404 requests", async () => {
    const state = createMockState(true);
    const now = Date.now();
    state.dispatchOverview = {
      projects: [
        {
          projectId: "proj-frosttd",
          projectName: "FrostTD",
          slug: "frost-td",
          engineType: "unity",
          status: "idle",
          activeWorkersCount: 0,
          totalJobsCount: 0,
          doneJobsCount: 0,
          pendingDecisionCount: 0,
          activeGoal: "",
          latestDigest: "",
          repoPath: "/Volumes/FData/FrostTD",
          orcaEnvironment: "local",
          dispatcherAgent: "opencode2",
          dispatcherModel: "",
          updatedAt: now,
        },
        {
          projectId: "proj-bubble",
          projectName: "3DBubble",
          slug: "star-drifter",
          engineType: "unity",
          status: "idle",
          activeWorkersCount: 0,
          totalJobsCount: 0,
          doneJobsCount: 0,
          pendingDecisionCount: 0,
          activeGoal: "",
          latestDigest: "",
          repoPath: "/Volumes/FData/StarDrifter",
          orcaEnvironment: "local",
          dispatcherAgent: "opencode2",
          dispatcherModel: "",
          updatedAt: now - 1000,
        },
      ],
      pendingDecisions: [],
      pendingEvolutionCount: 0,
      pendingEvolutions: [],
    };
    state.knowledgeByProject = {
      "proj-frosttd": {
        workspaceRoot: "/Volumes/FData/FrostTD",
        counts: { all: 1, design: 1, tech: 0, art: 0, qa: 0, general: 0 },
        items: [
          {
            path: "docs/plan-frosttd.md",
            name: "plan-frosttd.md",
            title: "塔防专属策划案",
            category: "design",
            kind: "markdown",
            docStatus: "canonical",
            sizeBytes: 128,
            updatedAt: now,
            excerpt: "塔防核心机制",
          },
        ],
      },
      "proj-bubble": {
        workspaceRoot: "/Volumes/FData/StarDrifter",
        counts: { all: 1, design: 1, tech: 0, art: 0, qa: 0, general: 0 },
        items: [
          {
            path: "docs/design/bubble-plan.md",
            name: "bubble-plan.md",
            title: "泡泡射击设计案",
            category: "design",
            kind: "markdown",
            docStatus: "canonical",
            sizeBytes: 128,
            updatedAt: now,
            excerpt: "三消泡泡玩法",
          },
        ],
      },
    };
    state.knowledgeContents = {
      "proj-frosttd:docs/plan-frosttd.md": "# 塔防专属策划案\n\n仅属于 FrostTD。",
      "proj-bubble:docs/design/bubble-plan.md": "# 泡泡射击设计案\n\n仅属于 3DBubble。",
    };

    installFetchMock(state);
    seedProjectChatStartup("proj-frosttd");
    const user = userEvent.setup();
    render(<App />);

    // Open FrostTD Knowledge Base and verify its file renders
    await user.click(await screen.findByTestId("rail-nav-docs"));
    const kbViewA = await screen.findByTestId("project-knowledge-base-view");
    expect(await within(kbViewA).findByText(/仅属于 FrostTD/)).toBeInTheDocument();

    state.calls.length = 0;

    // Switch directly to 3DBubble and open its Knowledge Base view
    await user.click(await screen.findByTestId("project-switcher-trigger"));
    await user.click(await screen.findByTestId("project-switcher-item-proj-bubble"));
    await user.click(await screen.findByTestId("rail-nav-docs"));
    const kbViewB = await screen.findByTestId("project-knowledge-base-view");
    expect(await within(kbViewB).findByText(/仅属于 3DBubble/)).toBeInTheDocument();

    // Must NOT have requested FrostTD's stale doc path under proj-bubble
    const badCrossProjectFileCalls = state.calls.filter(
      (c) =>
        c.method === "GET" &&
        c.path === "/api/projects/proj-bubble/knowledge/file" &&
        (c.search ?? "").includes("plan-frosttd"),
    );
    expect(badCrossProjectFileCalls).toHaveLength(0);
  });

  it("20. shows main & sub-agent executors/models in progress capsule and opens docked execution trace & collaboration network view", async () => {
    const state = createMockState(true);
    const now = Date.now();
    state.studioSettings = {
      dispatcherAgent: "opencode2",
      dispatcherModel: "gpt-4.1",
      workerAgent: "antigravity",
      workerModel: "",
      trustLevel: "key_decisions",
      maxAutoHealRounds: 2,
      updatedAt: now,
    };
    state.dispatchByProject = {
      "proj-frosttd": {
        thread: {
          projectId: "proj-frosttd",
          orcaEnvironment: "local",
          orcaRepoId: "repo-1",
          orcaRepoPath: "/Volumes/FData/FrostTD",
          orcaRunId: "run-20",
          dispatcherAgent: "opencode2",
          dispatcherModel: "gpt-4.1",
          effectiveDispatcherAgent: "opencode2",
          effectiveDispatcherModel: "gpt-4.1",
          effectiveDispatcherModelLabel: "gpt-4.1",
          status: "working",
          activeGoal: "构建执行过程协作网",
          latestDigest: "2 个子代理协同执行中",
          lastError: null,
          createdAt: now - 30_000,
          updatedAt: now,
        },
        messages: [
          {
            id: "msg-user-20",
            projectId: "proj-frosttd",
            role: "user",
            kind: "text",
            contentMd: "帮我设计并实现关卡编辑器",
            payload: {},
            status: "sent",
            decisionChoice: null,
            createdAt: now - 25_000,
            resolvedAt: null,
          },
          {
            id: "msg-cap-20",
            projectId: "proj-frosttd",
            role: "dispatcher",
            kind: "progress_capsule",
            contentMd: "后台协同进度：1/2 完成",
            payload: {
              totalJobs: 2,
              dispatcherAgent: "opencode2",
              dispatcherModel: "gpt-4.1",
              dispatcherModelLabel: "gpt-4.1",
              jobs: [
                {
                  id: "job-20-design",
                  taskTitle: "编写关卡编辑规则",
                  roleLabel: "策划",
                  agentId: "claude",
                  modelId: "claude-sonnet-4",
                  effectiveModelLabel: "claude-sonnet-4",
                  modelTier: "t2",
                  status: "done",
                  attemptNo: 1,
                  dependsOnJobIds: [],
                },
                {
                  id: "job-20-tech",
                  taskTitle: "实现拖拽编辑面板",
                  roleLabel: "技术",
                  agentId: "antigravity",
                  modelId: null,
                  effectiveModelLabel: "默认模型",
                  modelTier: "t3",
                  status: "running",
                  attemptNo: 1,
                  dependsOnJobIds: ["job-20-design"],
                },
              ],
            },
            status: "sent",
            decisionChoice: null,
            createdAt: now - 20_000,
            resolvedAt: null,
          },
        ],
        jobs: [
          {
            id: "job-20-design",
            projectId: "proj-frosttd",
            dispatchMessageId: "msg-cap-20",
            orcaEnvironment: "local",
            orcaRunId: "run-20",
            orcaDispatchId: "disp-20-design",
            taskTitle: "编写关卡编辑规则",
            roleLabel: "策划",
            agentId: "claude",
            modelId: "claude-sonnet-4",
            effectiveModelLabel: "claude-sonnet-4",
            modelSource: "tier_config",
            modelTier: "t2",
            worktreeMode: "current",
            skillIds: [],
            specMd: "# 关卡编辑规则",
            dependsOnJobIds: [],
            attemptNo: 1,
            maxAutoHealRounds: 2,
            status: "done",
            lastError: null,
            resultSummary: "已输出关卡数据结构文档",
            previewUrl: null,
            startedAt: now - 18_000,
            createdAt: now - 20_000,
            updatedAt: now - 10_000,
            finishedAt: now - 10_000,
          },
          {
            id: "job-20-tech",
            projectId: "proj-frosttd",
            dispatchMessageId: "msg-cap-20",
            orcaEnvironment: "local",
            orcaRunId: "run-20",
            orcaDispatchId: "disp-20-tech",
            taskTitle: "实现拖拽编辑面板",
            roleLabel: "技术",
            agentId: "antigravity",
            modelId: null,
            effectiveModelLabel: "默认模型",
            modelSource: "executor_default",
            modelTier: "t3",
            worktreeMode: "new-child",
            skillIds: [],
            specMd: "# 拖拽编辑面板",
            dependsOnJobIds: ["job-20-design"],
            attemptNo: 1,
            maxAutoHealRounds: 2,
            status: "running",
            lastError: null,
            resultSummary: null,
            previewUrl: null,
            startedAt: now - 9_000,
            createdAt: now - 20_000,
            updatedAt: now - 2_000,
            finishedAt: null,
          },
        ],
        skills: state.skills,
        knowledgeCount: 2,
      },
    };
    state.executionTraceByProject = {
      "proj-frosttd": {
        projectId: "proj-frosttd",
        selectedBatchId: "msg-cap-20",
        coordinator: {
          agentId: "opencode2",
          modelId: "gpt-4.1",
          effectiveModelLabel: "gpt-4.1",
          modelSource: "studio_setting",
          status: "working",
        },
        batches: [
          {
            id: "msg-cap-20",
            title: "编写关卡编辑规则 等 2 项",
            createdAt: now - 20_000,
            totalJobs: 2,
            doneJobs: 1,
            failedJobs: 0,
            activeJobs: 1,
            dispatcherAgent: "opencode2",
            dispatcherModelLabel: "gpt-4.1",
          },
        ],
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
            agentId: "opencode2",
            modelId: "gpt-4.1",
            effectiveModelLabel: "gpt-4.1",
            modelTier: null,
            modelSource: "studio_setting",
            worktreeMode: null,
            status: "working",
            attemptNo: null,
            dependsOnJobIds: [],
            startedAt: now - 24_000,
            finishedAt: null,
            durationMs: null,
            deliverablesCount: 0,
            costUsd: 0,
          },
          {
            id: "worker:job-20-design",
            kind: "worker",
            label: "策划 · 编写关卡编辑规则",
            roleLabel: "策划",
            jobId: "job-20-design",
            taskTitle: "编写关卡编辑规则",
            agentId: "claude",
            modelId: "claude-sonnet-4",
            effectiveModelLabel: "claude-sonnet-4",
            modelTier: "t2",
            modelSource: "tier_config",
            worktreeMode: "current",
            status: "done",
            attemptNo: 1,
            dependsOnJobIds: [],
            startedAt: now - 18_000,
            finishedAt: now - 10_000,
            durationMs: 8_000,
            deliverablesCount: 1,
            costUsd: 0.012,
          },
          {
            id: "worker:job-20-tech",
            kind: "worker",
            label: "技术 · 实现拖拽编辑面板",
            roleLabel: "技术",
            jobId: "job-20-tech",
            taskTitle: "实现拖拽编辑面板",
            agentId: "antigravity",
            modelId: null,
            effectiveModelLabel: "默认模型",
            modelTier: "t3",
            modelSource: "executor_default",
            worktreeMode: "new-child",
            status: "running",
            attemptNo: 1,
            dependsOnJobIds: ["job-20-design"],
            startedAt: now - 9_000,
            finishedAt: null,
            durationMs: null,
            deliverablesCount: 0,
            costUsd: 0,
          },
        ],
        edges: [
          {
            id: "edge-req",
            fromNodeId: "user",
            toNodeId: "coordinator",
            kind: "request",
            label: "下达目标",
            count: 1,
            status: "done",
            latestSummary: "帮我设计并实现关卡编辑器",
            latestTimestamp: now - 25_000,
          },
          {
            id: "edge-disp-design",
            fromNodeId: "coordinator",
            toNodeId: "worker:job-20-design",
            kind: "dispatch",
            label: "派发任务",
            count: 1,
            status: "done",
            latestSummary: "已派单给策划子代理",
            latestTimestamp: now - 18_000,
          },
          {
            id: "edge-disp-tech",
            fromNodeId: "coordinator",
            toNodeId: "worker:job-20-tech",
            kind: "dispatch",
            label: "派发任务",
            count: 1,
            status: "active",
            latestSummary: "上游完成后自动拉起技术子代理",
            latestTimestamp: now - 9_000,
          },
          {
            id: "edge-dep-1",
            fromNodeId: "worker:job-20-design",
            toNodeId: "worker:job-20-tech",
            kind: "dependency",
            label: "上游交付依赖",
            count: 1,
            status: "done",
            latestSummary: "技术依赖策划完成",
            latestTimestamp: now - 10_000,
          },
          {
            id: "edge-rep-design",
            fromNodeId: "worker:job-20-design",
            toNodeId: "coordinator",
            kind: "report",
            label: "汇报成果",
            count: 1,
            status: "done",
            latestSummary: "已输出关卡数据结构文档",
            latestTimestamp: now - 10_000,
          },
        ],
        steps: [
          {
            id: "s-1",
            seq: 1,
            timestamp: now - 25_000,
            kind: "user_request",
            source: "persisted",
            capsuleMessageId: "msg-cap-20",
            jobId: null,
            fromNodeId: "user",
            toNodeId: "coordinator",
            actorRole: "创作者",
            agentId: "human",
            modelId: null,
            effectiveModelLabel: "人类指令",
            modelTier: null,
            title: "发起研发目标",
            detailMd: "帮我设计并实现关卡编辑器",
            status: "done",
          },
          {
            id: "s-2",
            seq: 2,
            timestamp: now - 22_000,
            kind: "coordinator_plan_done",
            source: "persisted",
            capsuleMessageId: "msg-cap-20",
            jobId: null,
            fromNodeId: "coordinator",
            toNodeId: "user",
            actorRole: "总控",
            agentId: "opencode2",
            modelId: "gpt-4.1",
            effectiveModelLabel: "gpt-4.1",
            modelTier: null,
            title: "总控规划 2 个子代理任务",
            detailMd: "策划 (claude/claude-sonnet-4) -> 技术 (antigravity/默认模型)",
            status: "done",
          },
          {
            id: "s-3",
            seq: 3,
            timestamp: now - 18_000,
            kind: "worker_started",
            source: "persisted",
            capsuleMessageId: "msg-cap-20",
            jobId: "job-20-design",
            fromNodeId: "coordinator",
            toNodeId: "worker:job-20-design",
            actorRole: "策划",
            agentId: "claude",
            modelId: "claude-sonnet-4",
            effectiveModelLabel: "claude-sonnet-4",
            modelTier: "t2",
            title: "启动策划子代理",
            detailMd: "开始编写关卡编辑规则",
            status: "done",
          },
          {
            id: "s-4",
            seq: 4,
            timestamp: now - 10_000,
            kind: "worker_completed",
            source: "persisted",
            capsuleMessageId: "msg-cap-20",
            jobId: "job-20-design",
            fromNodeId: "worker:job-20-design",
            toNodeId: "coordinator",
            actorRole: "策划",
            agentId: "claude",
            modelId: "claude-sonnet-4",
            effectiveModelLabel: "claude-sonnet-4",
            modelTier: "t2",
            title: "策划子代理交付完成",
            detailMd: "已输出关卡数据结构文档",
            status: "done",
          },
          {
            id: "s-5",
            seq: 5,
            timestamp: now - 9_000,
            kind: "worker_started",
            source: "persisted",
            capsuleMessageId: "msg-cap-20",
            jobId: "job-20-tech",
            fromNodeId: "coordinator",
            toNodeId: "worker:job-20-tech",
            actorRole: "技术",
            agentId: "antigravity",
            modelId: null,
            effectiveModelLabel: "默认模型",
            modelTier: "t3",
            title: "启动技术子代理",
            detailMd: "前置策划已完成，启动实现拖拽编辑面板",
            status: "running",
          },
        ],
      },
    };

    installFetchMock(state);
    seedProjectChatStartup("proj-frosttd");
    const user = userEvent.setup();
    render(<App />);

    // 1. 冗余进度胶囊不再渲染；在末尾进行中汇总卡片直接可见主代理和活跃子代理的执行器与模型
    const statusCard = await screen.findByTestId("message-execution-status");
    expect(screen.queryByTestId("progress-capsule-msg-cap-20")).toBeNull();
    expect(statusCard).toHaveTextContent(/opencode2/);
    expect(statusCard).toHaveTextContent(/gpt-4\.1/);
    expect(within(statusCard).getByTestId("turn-status-worker-runtime-job-20-tech")).toHaveTextContent(/antigravity/);
    expect(within(statusCard).getByTestId("turn-status-worker-runtime-job-20-tech")).toHaveTextContent(/默认模型/);

    // 2. 点击末尾汇总卡片协作轨迹入口直达应用内非遮挡右侧停靠栏「协作网与执行步骤」视图
    await user.click(within(statusCard).getByTestId("turn-status-open-trace"));

    const drawer = await screen.findByTestId("execution-inspector-drawer");
    expect(drawer).toHaveAttribute("data-docked", "true");
    expect(drawer.className).toContain("lg:relative");

    const traceView = await within(drawer).findByTestId("execution-trace-view");
    expect(within(traceView).getByTestId("trace-coordinator-card")).toHaveTextContent(/opencode2/);
    expect(within(traceView).getByTestId("trace-coordinator-card")).toHaveTextContent(/gpt-4\.1/);

    const designCard = within(traceView).getByTestId("trace-worker-card-job-20-design");
    expect(designCard).toHaveTextContent(/claude/);
    expect(designCard).toHaveTextContent(/claude-sonnet-4/);

    const techCard = within(traceView).getByTestId("trace-worker-card-job-20-tech");
    expect(techCard).toHaveTextContent(/antigravity/);
    expect(techCard).toHaveTextContent(/默认模型/);

    // 3. 协作关系网 SVG 节点、连线及按时序排列的执行步骤均正确渲染
    const graphArea = within(traceView).getByTestId("trace-collaboration-network");
    expect(within(graphArea).getByTestId("collab-node-coordinator")).toBeInTheDocument();
    expect(within(graphArea).getByTestId("collab-node-worker:job-20-design")).toBeInTheDocument();
    expect(within(graphArea).getByTestId("collab-node-worker:job-20-tech")).toBeInTheDocument();
    expect(within(graphArea).getByTestId("collab-edge-edge-dep-1")).toBeInTheDocument();

    const timeline = within(traceView).getByTestId("trace-steps-timeline");
    expect(within(timeline).getByTestId("trace-step-item-1")).toBeInTheDocument();
    expect(within(timeline).getByTestId("trace-step-item-5")).toHaveTextContent(/启动技术子代理/);

    // 4. 点击协作网节点筛选相关步骤，并切换关系表视图检索边关系
    await user.click(within(graphArea).getByTestId("collab-node-worker:job-20-tech"));
    expect(within(timeline).queryByTestId("trace-step-item-1")).toBeNull();
    expect(within(timeline).getByTestId("trace-step-item-5")).toBeInTheDocument();

    await user.click(within(traceView).getByTestId("trace-graph-view-table"));
    const edgesTable = await within(traceView).findByTestId("trace-edges-table");
    expect(edgesTable).toHaveTextContent(/上游交付依赖/);

    // 5. 回归：直接点击末尾汇总卡片中的子代理芯片仍可直接查看任务报告
    await user.click(within(statusCard).getByTestId("turn-status-worker-chip-job-20-tech"));
    expect(await within(drawer).findByTestId("drawer-task-report-view")).toBeInTheDocument();
  });

  it("21. locks root viewport with h-dvh, syncs dynamic theme-color meta across palettes, and preserves desktop constraints", async () => {
    const state = createMockState(true);
    installFetchMock(state);
    const user = userEvent.setup();
    render(<App />);

    const rootShell = await screen.findByTestId("app-shell-root");
    expect(rootShell.className).toContain("h-dvh");
    expect(rootShell.className).toContain("overflow-hidden");
    expect(rootShell.className).not.toContain("min-h-screen");

    // 桌面硬约束回归：左树默认 268px（jsdom 1024px 视口扣除 rail 56 + utility 40 + min main 340 + min right 340 = 248px）
    const sidebar = await screen.findByTestId("desktop-sidebar");
    const rail = await screen.findByTestId("primary-icon-rail");
    const col2 = await screen.findByTestId("col2-domain-host");
    expect(sidebar).toHaveAttribute("data-v5-sidebar", "true");
    expect(rail.style.getPropertyValue("--gs-v5-col1-w")).toBe("52px");
    expect(col2.style.getPropertyValue("--gs-v5-col2-w")).toBe("260px");
    expect(within(rail).getByTestId("account-menu-trigger")).toBeInTheDocument();
    // footer holds v1-footer-settings-btn
    
    

    const themeMeta = document.head.querySelector('meta[name="theme-color"]');
    expect(themeMeta?.getAttribute("content")).toBe("#08080a");

    const settingsView = await openSettings(user, "appearance");
    expect(screen.getByTestId("settings-nav-general")).toBeInTheDocument();
    expect(screen.getByTestId("settings-nav-appearance")).toBeInTheDocument();
    expect(screen.getByTestId("settings-nav-models")).toBeInTheDocument();
    expect(screen.getByTestId("settings-nav-dispatch")).toBeInTheDocument();
    expect(screen.getByTestId("settings-nav-quotas")).toBeInTheDocument();
    expect(screen.getByTestId("settings-nav-plugins")).toBeInTheDocument();
    expect(screen.getByTestId("settings-nav-network")).toBeInTheDocument();
    expect(screen.getByTestId("settings-nav-updates")).toBeInTheDocument();
    expect(screen.getByTestId("settings-nav-account")).toBeInTheDocument();

    await user.click(within(settingsView).getByTestId("settings-theme-mode-light"));
    expect(themeMeta?.getAttribute("content")).toBe("#efeff0");
    await user.click(within(settingsView).getByTestId("settings-theme-mode-dark"));
    expect(themeMeta?.getAttribute("content")).toBe("#08080a");

    const appearanceCard = await within(settingsView).findByTestId(
      "settings-appearance-card",
    );
    const themeSelect = within(appearanceCard).getByTestId("settings-theme-select");
    await user.click(themeSelect);
    await user.click(within(await screen.findByTestId("settings-theme-listbox")).getByTestId("settings-theme-option-gruvbox-dark"));
    expect(themeMeta?.getAttribute("content")).toBe("#282828");

    await user.click(themeSelect);
    await user.click(within(await screen.findByTestId("settings-theme-listbox")).getByTestId("settings-theme-option-tokyo-night"));
    expect(themeMeta?.getAttribute("content")).toBe("#1a1b26");

    await user.click(within(appearanceCard).getByTestId("settings-theme-reset-button"));
    expect(themeMeta?.getAttribute("content")).toBe("#08080a");

    await user.click(screen.getByTestId("settings-back-to-workspace"));
    await user.click(await screen.findByTestId("project-switcher-trigger"));
    await user.click(await screen.findByTestId("project-switcher-item-proj-frosttd"));
    await user.click(await screen.findByTestId("rail-nav-comm"));
    await user.click(await screen.findByTestId("v1-nav-supervisor"));
    await user.keyboard("{Control>}.{/Control}");
    const drawer = await screen.findByTestId("execution-inspector-drawer");
    expect(drawer).toHaveAttribute("data-docked", "true");
    expect(drawer.className).toContain("lg:relative");
    expect(drawer).not.toHaveAttribute("data-mobile-sheet");
  });

  it("22. renders minimalist mobile app header, left project drawer, global home, zero bottom tab bar, and bottom-sheet inspector drawer", async () => {
    const originalInnerWidth = window.innerWidth;
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: 390,
    });
    try {
      const state = createMockState(true);
      installFetchMock(state);
      const user = userEvent.setup();
      render(<App />);

      const mobileHeader = await screen.findByTestId("mobile-project-header");
      expect(within(mobileHeader).queryByRole("combobox")).toBeNull();
      expect(screen.queryByTestId("mobile-bottom-nav")).toBeNull();

      const pillTrigger = within(mobileHeader).getByTestId("mobile-project-pill");
      await user.click(pillTrigger);
      const sheet = await screen.findByTestId("mobile-project-sheet");
      expect(sheet).toHaveAttribute("role", "dialog");
      expect(within(sheet).getByTestId("mobile-project-sheet-all-projects")).toBeInTheDocument();

      // Switch to 3DBubble project via Bottom-Sheet switcher, then navigate to comm via 4-Tab bar
      await user.click(within(sheet).getByTestId("mobile-project-sheet-item-proj-bubble"));
      await waitFor(() => {
        expect(screen.queryByTestId("mobile-project-sheet")).toBeNull();
      });
      expect(await screen.findByTestId(/mobile-tasks-list-view|work-item-detail-canvas|v3-tasks-empty-shell|project-task-kanban-board/)).toBeInTheDocument();
      const projectHeader = await screen.findByTestId("mobile-project-header");
      expect(within(projectHeader).getByTestId("mobile-project-pill")).toHaveTextContent("3DBubble");

      await user.click(screen.getByTestId("mobile-tab-comm"));
      expect(await screen.findByTestId("v3-communication-home")).toBeInTheDocument();

      // Open mobile hyperlink sheet & dismiss via close button
      await user.click(within(await screen.findByTestId("mobile-project-header")).getByTestId("mobile-open-inspector-button"));
      const inspector = await screen.findByTestId("mobile-hyperlink-sheet");
      expect(inspector).toBeInTheDocument();

      await user.click(within(inspector).getByTestId("mobile-hyperlink-sheet-more"));
      await user.click(await within(inspector).findByTestId("mobile-hyperlink-more-close-all"));
      await waitFor(() => {
        expect(screen.queryByTestId("mobile-hyperlink-sheet")).toBeNull();
      });

      // Return to Global Overview via Bottom-Sheet switcher (preserves activeDomain; open Board via More popover)
      await user.click(within(await screen.findByTestId("mobile-project-header")).getByTestId("mobile-project-pill"));
      const sheet2 = await screen.findByTestId("mobile-project-sheet");
      await user.click(within(sheet2).getByTestId("mobile-project-sheet-all-projects"));
      await user.click(screen.getByTestId("mobile-tab-more"));
      await user.click(await screen.findByTestId("mobile-more-item-board"));
      expect(await screen.findByTestId("global-overview-view")).toBeInTheDocument();
      expect(screen.getByTestId("mobile-tab-bar")).toBeInTheDocument();
    } finally {
      Object.defineProperty(window, "innerWidth", {
        configurable: true,
        writable: true,
        value: originalInnerWidth,
      });
    }
  });

  it("23. integrates Capacitor StatusBar, Haptics, Keyboard tracking, and hardware backButton in App", async () => {
    const statusSetStyle = vi.fn(async () => undefined);
    const statusSetBg = vi.fn(async () => undefined);
    const statusSetOverlays = vi.fn(async () => undefined);
    const keyboardSetStyle = vi.fn(async () => undefined);
    const hapticsSelectionChanged = vi.fn(async () => undefined);
    const keyboardListeners: Record<string, Array<(info?: { keyboardHeight?: number }) => void>> = {};
    const appListeners: Record<string, Array<() => void>> = {};

    const win = window as unknown as Record<string, unknown>;
    win.Capacitor = {
      isNativePlatform: () => true,
      getPlatform: () => "android",
      Plugins: {
        StatusBar: {
          setOverlaysWebView: statusSetOverlays,
          setStyle: statusSetStyle,
          setBackgroundColor: statusSetBg,
        },
        Keyboard: {
          setStyle: keyboardSetStyle,
          addListener: vi.fn(
            async (
              eventName: string,
              cb: (info?: { keyboardHeight?: number }) => void,
            ) => {
              keyboardListeners[eventName] = keyboardListeners[eventName] ?? [];
              keyboardListeners[eventName]!.push(cb);
              return { remove: vi.fn(async () => undefined) };
            },
          ),
        },
        Haptics: {
          selectionChanged: hapticsSelectionChanged,
          impact: vi.fn(async () => undefined),
          notification: vi.fn(async () => undefined),
        },
        App: {
          addListener: vi.fn(async (eventName: string, cb: () => void) => {
            appListeners[eventName] = appListeners[eventName] ?? [];
            appListeners[eventName]!.push(cb);
            return { remove: vi.fn(async () => undefined) };
          }),
        },
      },
    };

    const origWidth = window.innerWidth;
    try {
      Object.defineProperty(window, "innerWidth", {
        configurable: true,
        writable: true,
        value: 390,
      });
      const state = createMockState(true);
      installFetchMock(state);
      const user = userEvent.setup();
      render(<App />);

      const mobileHeader = await screen.findByTestId("mobile-project-header");
      await waitFor(() => {
        expect(statusSetStyle).toHaveBeenCalledWith({ style: "DARK" });
        expect(statusSetBg).toHaveBeenCalledWith({ color: "#08080a" });
      });

      await user.click(
        within(mobileHeader).getByTestId("mobile-project-pill"),
      );
      const navSheet = await screen.findByTestId("mobile-project-sheet");
      expect(navSheet).toBeInTheDocument();
      await user.click(
        within(navSheet).getByTestId("mobile-project-sheet-item-proj-frosttd"),
      );
      expect(hapticsSelectionChanged).toHaveBeenCalled();

      act(() => {
        keyboardListeners.keyboardWillShow?.forEach((cb) =>
          cb({ keyboardHeight: 300 }),
        );
      });
      await waitFor(() => {
        expect(document.documentElement.dataset.keyboardOpen).toBe("true");
      });

      act(() => {
        keyboardListeners.keyboardWillHide?.forEach((cb) => cb());
      });
      await waitFor(() => {
        expect(document.documentElement.dataset.keyboardOpen).toBe("false");
      });

      await user.click(
        within(mobileHeader).getByTestId("mobile-project-pill"),
      );
      expect(await screen.findByTestId("mobile-project-sheet")).toBeInTheDocument();

      act(() => {
        appListeners.backButton?.forEach((cb) => cb());
      });
      await waitFor(() => {
        expect(screen.queryByTestId("mobile-project-sheet")).toBeNull();
      });
    } finally {
      Object.defineProperty(window, "innerWidth", {
        configurable: true,
        writable: true,
        value: origWidth,
      });
      delete win.Capacitor;
      delete document.documentElement.dataset.keyboardOpen;
      delete document.documentElement.dataset.platform;
      document.documentElement.style.removeProperty("--gs-keyboard-height");
    }
  });

  it("25. enables v3.1 model selection in ModelPickerModal and pinned coordinator StudioSelect in StudioSettingsView", async () => {
    const state = createMockState(true);
    installFetchMock(state);
    const user = userEvent.setup();
    render(<App />);

    const settingsView = await openSettings(user, "models");
    await user.click(within(settingsView).getByTestId("settings-open-model-picker"));
    const modal = await screen.findByTestId("model-picker-modal");
    await user.click(
      await within(modal).findByTestId(
        "model-picker-row-opencode2::opencode-go/glm-5.3-flash",
      ),
    );
    await user.click(within(modal).getByTestId("model-picker-done"));

    await user.click(
      within(settingsView).getByTestId("settings-global-dispatch-prefs-toggle"),
    );
    const coordModelSelect = within(settingsView).getByTestId(
      "settings-pinned-coordinator-select",
    );
    expect(coordModelSelect).toHaveAttribute("role", "combobox");
    expect(coordModelSelect).not.toBeDisabled();
    expect(await getStudioSelectOptionValues(user, coordModelSelect)).toContain(
      "opencode2::opencode-go/glm-5.3-flash",
    );

    await selectStudioOption(
      user,
      coordModelSelect,
      "opencode2::opencode-go/glm-5.3-flash",
    );

    await waitFor(() => {
      const matched = state.calls.some((c) => {
        if (c.method !== "PATCH" || c.path !== "/api/studio/settings") return false;
        const body = c.body as {
          dispatchSchemaVersion?: number;
          modelPool?: { pinnedCoordinator?: { providerId: string; modelId: string } | null };
        };
        return (
          body.dispatchSchemaVersion === 3 &&
          body.modelPool?.pinnedCoordinator?.providerId === "opencode2" &&
          body.modelPool?.pinnedCoordinator?.modelId === "opencode-go/glm-5.3-flash"
        );
      });
      expect(matched).toBe(true);
    });
  });

  it("26. renders worktree branch & merge queue badges with approve and discard controls in ExecutionInspectorDrawer", async () => {
    const now = 1_765_000_000_000;
    const state = createMockState(true);
    state.dispatchByProject = {
      "proj-frosttd": {
        thread: {
          projectId: "proj-frosttd",
          orcaEnvironment: "local",
          orcaRepoId: null,
          orcaRepoPath: "/Volumes/FData/GameStudio",
          orcaRunId: "run-merge-ui",
          dispatcherAgent: "opencode2",
          dispatcherModel: "",
          status: "needs_you",
          activeGoal: "测试合入队列控制",
          latestDigest: "等待裁决",
          lastError: null,
          createdAt: now,
          updatedAt: now,
        },
        messages: [],
        jobs: [
          {
            id: "tkt-merge-1",
            projectId: "proj-frosttd",
            dispatchMessageId: null,
            orcaRunId: null,
            orcaDispatchId: "tkt-merge-1",
            taskTitle: "核心战斗合入分支",
            roleLabel: "主程",
            agentId: "antigravity",
            modelId: null,
            worktreeMode: "isolated",
            skillIds: [],
            specMd: "实现并合入主干",
            dependsOnJobIds: [],
            attemptNo: 1,
            maxAutoHealRounds: 2,
            status: "needs_input",
            lastError: "Merge conflict in src/core.ts",
            blockedReason: "Merge conflict in src/core.ts",
            resultSummary: "待审批合并",
            previewUrl: null,
            baseGitRef: "abc1234",
            startedAt: now - 5000,
            createdAt: now - 6000,
            updatedAt: now,
            finishedAt: null,
          },
          {
            id: "tkt-merge-2",
            projectId: "proj-frosttd",
            dispatchMessageId: null,
            orcaRunId: null,
            orcaDispatchId: "tkt-merge-2",
            taskTitle: "实验性废弃分支",
            roleLabel: "UI",
            agentId: "antigravity",
            modelId: null,
            worktreeMode: "isolated",
            skillIds: [],
            specMd: "试验性改动",
            dependsOnJobIds: [],
            attemptNo: 1,
            maxAutoHealRounds: 2,
            status: "needs_input",
            lastError: null,
            blockedReason: "Superseded",
            resultSummary: "可废弃",
            previewUrl: null,
            baseGitRef: "abc1234",
            startedAt: now - 4000,
            createdAt: now - 5000,
            updatedAt: now,
            finishedAt: null,
          },
        ],
        skills: [],
      },
    };
    state.schedulingTicketsByProject = {
      "proj-frosttd": {
        tickets: [
          {
            id: "tkt-merge-1",
            projectId: "proj-frosttd",
            title: "核心战斗合入分支",
            mandate: "实现并合入主干",
            roleLabel: "主程",
            status: "merge_blocked",
            workspaceMode: "isolated_worktree",
            worktreePath: "/repo/.gamestudio/worktrees/tkt-merge-1",
            branchName: "gs/tkt-merge-1/feat",
            baseGitRef: "abc1234",
            targetBranch: "main",
            mergeCommitSha: null,
            retainedReason: "L2 conflict",
            dependsOn: [],
            originMessageId: null,
            activeAssignmentId: null,
            providerId: "antigravity",
            modelId: null,
            latestReport: null,
            humanAction: null,
            handedBackTriggers: [],
            createdAt: now - 6000,
            updatedAt: now,
            endedAt: null,
          },
          {
            id: "tkt-merge-2",
            projectId: "proj-frosttd",
            title: "实验性废弃分支",
            mandate: "试验性改动",
            roleLabel: "UI",
            status: "merge_blocked",
            workspaceMode: "isolated_worktree",
            worktreePath: "/repo/.gamestudio/worktrees/tkt-merge-2",
            branchName: "gs/tkt-merge-2/discard",
            baseGitRef: "abc1234",
            targetBranch: "main",
            mergeCommitSha: null,
            retainedReason: "needs approval",
            dependsOn: [],
            originMessageId: null,
            activeAssignmentId: null,
            providerId: "antigravity",
            modelId: null,
            latestReport: null,
            humanAction: null,
            handedBackTriggers: [],
            createdAt: now - 5000,
            updatedAt: now,
            endedAt: null,
          },
        ],
        mergeQueue: [
          {
            id: "mq-1",
            projectId: "proj-frosttd",
            ticketId: "tkt-merge-1",
            status: "needs_human",
            tier: "L2",
            mergeStrategy: "no_ff",
            requireApproval: true,
            conflictingFiles: ["src/core.ts"],
            gateReport: null,
            integratorAttempts: 1,
            mergedCommitSha: null,
            lastError: "Conflict in src/core.ts",
            createdAt: now - 2000,
            updatedAt: now,
            mergedAt: null,
          },
          {
            id: "mq-2",
            projectId: "proj-frosttd",
            ticketId: "tkt-merge-2",
            status: "needs_human",
            tier: "L0",
            mergeStrategy: "no_ff",
            requireApproval: true,
            conflictingFiles: [],
            gateReport: null,
            integratorAttempts: 0,
            mergedCommitSha: null,
            lastError: null,
            createdAt: now - 1000,
            updatedAt: now,
            mergedAt: null,
          },
        ],
      },
    };

    installFetchMock(state);
    seedProjectChatStartup("proj-frosttd");
    const user = userEvent.setup();
    render(<App />);

    await user.keyboard("{Control>}.{/Control}");
    const drawer = await screen.findByTestId("execution-inspector-drawer");

    const branch1 = await within(drawer).findByTestId("job-branch-tkt-merge-1");
    expect(branch1).toHaveTextContent("gs/tkt-merge-1/feat");
    expect(within(drawer).getByTestId("job-merge-badge-tkt-merge-1")).toHaveTextContent(/L2/);

    await user.click(within(drawer).getByTestId("drawer-worker-more-tkt-merge-1"));
    await user.click(await screen.findByTestId("drawer-merge-approve-tkt-merge-1"));
    await waitFor(() => {
      expect(
        state.calls.some(
          (c) =>
            c.method === "POST" &&
            c.path === "/api/projects/proj-frosttd/scheduling/tickets/tkt-merge-1/merge/approve",
        ),
      ).toBe(true);
    });

    await user.click(within(drawer).getByTestId("drawer-worker-more-tkt-merge-2"));
    await user.click(await screen.findByTestId("drawer-merge-discard-tkt-merge-2"));
    await waitFor(() => {
      expect(
        state.calls.some(
          (c) =>
            c.method === "POST" &&
            c.path === "/api/projects/proj-frosttd/scheduling/tickets/tkt-merge-2/merge/discard",
        ),
      ).toBe(true);
    });
  });

  it("27. displays real-time live execution phase and tool counter for running workers in ExecutionInspectorDrawer", async () => {
    const now = 1_765_000_000_000;
    const state = createMockState(true);
    state.dispatchByProject = {
      "proj-frosttd": {
        thread: {
          projectId: "proj-frosttd",
          orcaEnvironment: "local",
          orcaRepoId: null,
          orcaRepoPath: "/Volumes/FData/GameStudio",
          orcaRunId: "run-live-phase",
          dispatcherAgent: "opencode2",
          dispatcherModel: "",
          status: "working",
          activeGoal: "观察实时阶段",
          latestDigest: "1 个工单正在后台推进",
          lastError: null,
          createdAt: now,
          updatedAt: now,
        },
        messages: [],
        jobs: [
          {
            id: "tkt-phase-1",
            projectId: "proj-frosttd",
            dispatchMessageId: null,
            orcaRunId: null,
            orcaDispatchId: "tkt-phase-1",
            taskTitle: "全局视觉打磨",
            roleLabel: "前端",
            agentId: "antigravity",
            modelId: null,
            worktreeMode: "serial_shared",
            skillIds: [],
            specMd: "优化 UI 表现",
            dependsOnJobIds: [],
            attemptNo: 1,
            maxAutoHealRounds: 2,
            status: "running",
            lastError: null,
            resultSummary: null,
            previewUrl: null,
            startedAt: now - 3000,
            createdAt: now - 4000,
            updatedAt: now,
            finishedAt: null,
          },
        ],
        skills: [],
      },
    };
    state.schedulingTicketsByProject = {
      "proj-frosttd": {
        tickets: [
          {
            id: "tkt-phase-1",
            projectId: "proj-frosttd",
            title: "全局视觉打磨",
            mandate: "优化 UI 表现",
            roleLabel: "前端",
            status: "running",
            workspaceMode: "serial_shared",
            worktreePath: null,
            branchName: null,
            baseGitRef: "abc1234",
            targetBranch: "main",
            mergeCommitSha: null,
            retainedReason: null,
            dependsOn: [],
            originMessageId: null,
            activeAssignmentId: "asg-1",
            providerId: "antigravity",
            modelId: null,
            latestReport: null,
            humanAction: null,
            handedBackTriggers: [],
            liveActivity: {
              phase: "tool_running",
              currentToolTitle: "npx vitest run",
              lastEventAt: now,
              phaseStartedAt: now - 1000,
              toolCallCount: 4,
              consecutiveFailureStreak: 0,
            },
            createdAt: now - 4000,
            updatedAt: now,
            endedAt: null,
          } as SchedulingTicket & { liveActivity?: unknown },
        ],
        mergeQueue: [],
      },
    };

    installFetchMock(state);
    seedProjectChatStartup("proj-frosttd");
    const user = userEvent.setup();
    render(<App />);

    await user.keyboard("{Control>}.{/Control}");
    const drawer = await screen.findByTestId("execution-inspector-drawer");

    const phaseBadge = await within(drawer).findByTestId("job-live-phase-tkt-phase-1");
    expect(phaseBadge).toHaveTextContent("执行工具: npx vitest run");
    expect(phaseBadge).toHaveTextContent("4 次工具");
  });

  it("28. surfaces subtle server-stale/build-drift warning inside bottom-left account popover without adding global chrome", async () => {
    const state = createMockState(true);
    state.healthz = {
      status: "ok",
      uptimeSec: 120,
      runnersOnline: 0,
      serverStartedAt: Date.now() - 120_000,
      serverCodeStale: true,
      buildMismatch: true,
      pendingMigrationsCount: 2,
      webBuildId: "new-b",
      loadedWebBuildId: "old-b",
    };

    installFetchMock(state);
    const user = userEvent.setup();
    render(<App />);

    const avatarTrigger = await screen.findByTestId("account-menu-trigger");
    await waitFor(() => {
      expect(within(avatarTrigger).getByTestId("avatar-security-dot")).toBeInTheDocument();
    });

    await user.click(avatarTrigger);
    const popover = await screen.findByTestId("account-menu-popover");
    const warning = await within(popover).findByTestId("server-stale-warning");
    expect(warning).toHaveClass("gs-callout", "gs-callout-warning");
    expect(warning.textContent).toMatch(/重启|版本/);
  });

  it("29. displays waiting_network recovery state in progress_capsule and ExecutionInspectorDrawer with immediate retry", async () => {
    const now = 1_765_000_000_000;
    const recoveryReason = "网络中断，已挂起等待网络恢复后自动续跑 (ENOTFOUND)";
    const state = createMockState(true);
    state.dispatchByProject = {
      "proj-frosttd": {
        thread: {
          projectId: "proj-frosttd",
          orcaEnvironment: "local",
          orcaRepoId: null,
          orcaRepoPath: "/Volumes/FData/GameStudio",
          orcaRunId: "run-net-recovery",
          dispatcherAgent: "opencode2",
          dispatcherModel: "",
          status: "working",
          activeGoal: "联网同步关卡",
          latestDigest: "1 个工单等待网络恢复",
          lastError: null,
          createdAt: now - 5000,
          updatedAt: now,
        },
        messages: [
          {
            id: "msg-cap-net-1",
            projectId: "proj-frosttd",
            role: "dispatcher",
            kind: "progress_capsule",
            contentMd: "执行进度：0/1 已完成",
            payload: {
              dispatcherAgent: "opencode2",
              dispatcherModel: "",
              dispatcherModelLabel: "默认模型",
              jobs: [
                {
                  id: "tkt-net-1",
                  taskTitle: "联网同步关卡",
                  roleLabel: "程序",
                  status: "queued",
                  attemptNo: 1,
                  agentId: "antigravity",
                  modelId: null,
                  effectiveModelLabel: "默认模型",
                  lastError: recoveryReason,
                  recoveryState: "waiting_network",
                  nextRetryAt: now + 10_000,
                },
              ],
            },
            status: "sent",
            decisionChoice: null,
            createdAt: now - 3000,
            resolvedAt: null,
          },
        ],
        jobs: [
          {
            id: "tkt-net-1",
            projectId: "proj-frosttd",
            dispatchMessageId: "msg-cap-net-1",
            orcaRunId: null,
            orcaDispatchId: "tkt-net-1",
            taskTitle: "联网同步关卡",
            roleLabel: "程序",
            agentId: "antigravity",
            modelId: null,
            worktreeMode: "serial_shared",
            skillIds: [],
            specMd: "同步远程资源",
            dependsOnJobIds: [],
            attemptNo: 1,
            maxAutoHealRounds: 2,
            status: "queued",
            lastError: `waiting_network:${recoveryReason}`,
            resultSummary: null,
            previewUrl: null,
            startedAt: now - 3000,
            createdAt: now - 4000,
            updatedAt: now,
            finishedAt: null,
          },
        ],
        skills: [],
      },
    };
    state.schedulingTicketsByProject = {
      "proj-frosttd": {
        tickets: [
          {
            id: "tkt-net-1",
            projectId: "proj-frosttd",
            title: "联网同步关卡",
            mandate: "同步远程资源",
            roleLabel: "程序",
            status: "queued",
            workspaceMode: "serial_shared",
            worktreePath: null,
            branchName: null,
            baseGitRef: "abc1234",
            targetBranch: "main",
            mergeCommitSha: null,
            retainedReason: `waiting_network:${recoveryReason}`,
            dependsOn: [],
            originMessageId: null,
            activeAssignmentId: "asg-net-1",
            providerId: "antigravity",
            modelId: null,
            latestReport: null,
            humanAction: null,
            handedBackTriggers: [],
            recovery: {
              state: "waiting_network",
              reason: recoveryReason,
              attempt: 2,
              nextRetryAt: now + 10_000,
            },
            createdAt: now - 4000,
            updatedAt: now,
            endedAt: null,
          } as SchedulingTicket,
        ],
        mergeQueue: [],
      },
    };

    installFetchMock(state);
    seedProjectChatStartup("proj-frosttd");
    const user = userEvent.setup();
    render(<App />);

    const chip = await screen.findByTestId("turn-status-worker-chip-tkt-net-1");
    expect(screen.queryByTestId("progress-capsule-msg-cap-net-1")).toBeNull();
    expect(chip).toHaveTextContent("等待网络恢复");

    await user.keyboard("{Control>}.{/Control}");
    const drawer = await screen.findByTestId("execution-inspector-drawer");

    const recoveryBadge = await within(drawer).findByTestId("job-recovery-badge-tkt-net-1");
    expect(recoveryBadge).toHaveTextContent(/等待网络恢复/);
    expect(recoveryBadge.className).toContain("text-[var(--warning,var(--gs-warning))]");
    expect(recoveryBadge.className).not.toContain("gs-badge");

    const errorSummary = await within(drawer).findByTestId("job-error-summary-tkt-net-1");
    expect(errorSummary).toHaveTextContent(recoveryReason);

    await user.click(within(drawer).getByTestId("drawer-worker-more-tkt-net-1"));
    await user.click(await screen.findByTestId("drawer-retry-now-tkt-net-1"));
    await waitFor(() => {
      expect(
        state.calls.some(
          (c) =>
            c.method === "POST" &&
            c.path === "/api/projects/proj-frosttd/scheduling/tickets/tkt-net-1/retry",
        ),
      ).toBe(true);
    });
  });
});

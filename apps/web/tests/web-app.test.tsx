import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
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
} from "@gamestudio/protocol";
import { App } from "../src/App";
import type {
  ArtifactRecord,
  BlockerInboxItem,
  GateInboxItem,
  GlobalChatItem,
  RunnerTokenInfo,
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

      return jsonResponse({ error: "NOT_FOUND", message: url.pathname }, 404);
    });
}

describe("@gamestudio/web PWA & Workbench", () => {
  beforeEach(() => {
    MockWebSocket.instances = [];
    vi.stubGlobal("WebSocket", MockWebSocket as unknown as typeof WebSocket);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("1. handles login flow and renders 4-Tab navigation & Desktop sidebar project list", async () => {
    const state = createMockState(false);
    installFetchMock(state);
    const user = userEvent.setup();

    render(<App />);

    const passwordInput = await screen.findByLabelText("制作人口令");
    await user.type(passwordInput, "super-secret-pass");
    await user.click(screen.getByRole("button", { name: "登录指挥台" }));

    // Wait for authenticated shell
    const mobileNav = await screen.findByRole("navigation", {
      name: "移动端底部导航",
    });
    expect(within(mobileNav).getByText(/收件箱/)).toBeInTheDocument();
    expect(within(mobileNav).getByText("看板")).toBeInTheDocument();
    expect(within(mobileNav).getByText(/对话/)).toBeInTheDocument();
    expect(within(mobileNav).getByText("节点")).toBeInTheDocument();

    const sidebar = screen.getByRole("complementary", {
      name: "桌面端侧边栏",
    });
    expect(within(sidebar).getByText("FrostTD")).toBeInTheDocument();
    expect(within(sidebar).getByText("[P80]")).toBeInTheDocument();
    expect(within(sidebar).getByText("3DBubble")).toBeInTheDocument();
    expect(within(sidebar).getByText("[暂停]")).toBeInTheDocument();
    expect(within(sidebar).getByText("Skill 共享仓库")).toBeInTheDocument();
    expect(within(sidebar).getByText("角色与成员编制")).toBeInTheDocument();
    expect(within(sidebar).getByText("Runner 与锁监控")).toBeInTheDocument();
  });

  it("2. Inbox renders WebP thumbnail, strict sandbox iframe without allow-same-origin, approves/rejects gates, and resolves blockers", async () => {
    const state = createMockState(true);
    installFetchMock(state);
    const user = userEvent.setup();

    render(<App />);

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
    expect(sandboxFrame).toHaveAttribute("src", "/sandbox/artifacts/art-html-1/");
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
    await screen.findByTestId("mobile-tab-board");
    await user.click(screen.getByTestId("mobile-tab-board"));

    // Board renders tasks
    expect(
      await screen.findByText("T3 客户端战斗 HUD 联调"),
    ).toBeInTheDocument();

    // Switch to DAG view and verify SVG dependency edges
    await user.click(screen.getByRole("button", { name: "任务 DAG" }));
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
    await screen.findByTestId("mobile-tab-chats");
    await user.click(screen.getByTestId("mobile-tab-chats"));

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
    await screen.findByTestId("mobile-tab-nodes");
    await user.click(screen.getByTestId("mobile-tab-nodes"));

    // Create pairing token
    const tokenInput = await screen.findByLabelText("Runner 令牌名称");
    await user.type(tokenInput, "MacStudio-Node");
    await user.click(screen.getByRole("button", { name: "生成配对令牌" }));

    const createdBanner = await screen.findByTestId("created-runner-token");
    expect(
      within(createdBanner).getByText("gst_runner_plain_secret_token_999"),
    ).toBeInTheDocument();

    // Force-release active lock
    const lockRow = screen.getByTestId(
      "lock-row-runner-mac:project:proj-frosttd:unity-editor",
    );
    await user.click(
      within(lockRow).getByRole("button", { name: "强制释放锁" }),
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
    render(<App />);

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

    await screen.findByTestId("mobile-tab-chats");
    await user.click(screen.getByTestId("mobile-tab-chats"));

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

    // Skill requiredTools input in NodesAndGovernanceView
    await user.click(screen.getByTestId("mobile-tab-nodes"));
    const skillTabButtons = await screen.findAllByRole("button", {
      name: "Skill 共享仓库",
    });
    await user.click(skillTabButtons[skillTabButtons.length - 1]!);
    await user.type(
      await screen.findByPlaceholderText("Slug（如 unity-compile-guard）"),
      "shader-validator",
    );
    await user.type(screen.getByPlaceholderText("名称"), "Shader 校验器");
    await user.type(
      screen.getByLabelText("所需工具（逗号分隔）"),
      "unity-cli, shader-lint",
    );
    await user.type(
      screen.getByPlaceholderText("Markdown Skill 规范正文..."),
      "# Check shader variants",
    );
    await user.click(screen.getByRole("button", { name: "创建并同步 Skill" }));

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

    // Clicking a specific project in desktop sidebar while on governance/nodes tab navigates straight to Board
    await user.click(screen.getByTestId("sidebar-project-star-drifter"));
    const boardSelect = (await screen.findByLabelText(
      "看板当前项目",
    )) as HTMLSelectElement;
    expect(boardSelect.value).toBe("proj-bubble");
    await user.click(screen.getByTestId("sidebar-project-frost-td"));
    expect((screen.getByLabelText("看板当前项目") as HTMLSelectElement).value).toBe(
      "proj-frosttd",
    );
  });
});

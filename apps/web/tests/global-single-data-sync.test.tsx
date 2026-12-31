import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Project, User, WorkItem } from "@gamestudio/protocol";
import { App } from "../src/App";
import { ToastProvider } from "../src/components/ui/Toast";
import {
  resetAllProjectsSubViewForTests,
  resetInboxCategoryFilterForTests,
} from "../src/components/v3/shell/Col2DomainHost";
import { resetDocsCol2StoreForTest } from "../src/lib/v3/docs-col2-store";
import { resetPreviewCol2StoreForTests } from "../src/lib/v3/preview-col2-store";
import { resetScopedWorkItemsCacheForTests } from "../src/lib/v3/use-scoped-work-items";
import { clearProjectOverviewCache } from "../src/lib/v3/use-project-overview-data";
import { resetAllProjectsInlineStateForTests } from "../src/lib/v3/workspace-scope";
import { clearWorkspaceSnapshots } from "../src/lib/workspace-snapshot";
import { clearAllViewCaches } from "../src/lib/view-cache";
import { resetInboxCol2StoreForTests } from "../src/lib/v3/inbox-col2-store";

const NOW = 1_766_800_000_000;

const TEST_USER: User = {
  id: "u-sync-admin",
  username: "admin",
  displayName: "林川",
  role: "admin",
  permissions: [],
  allProjects: true,
  projectAccess: [],
  isActive: true,
  mustChangePassword: false,
  createdAt: NOW,
  updatedAt: NOW,
};

const PROJ_ALPHA: Project = {
  id: "proj-alpha",
  name: "星际幸存者",
  slug: "star-survivor",
  description: "太空肉鸽射击",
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

const PROJ_BETA: Project = {
  id: "proj-beta",
  name: "余烬纪元",
  slug: "ember-era",
  description: "战术卡牌对战",
  engineType: "web",
  priority: 85,
  status: "active",
  defaultWorkspaceMode: "git_worktree",
  baseBranch: "main",
  gitRemote: "origin",
  artifactRetentionDays: 30,
  settings: {},
  createdAt: NOW,
  updatedAt: NOW,
};

function makeWorkItem(
  overrides: Partial<WorkItem> &
    Pick<WorkItem, "id" | "projectId" | "number" | "title">,
): WorkItem {
  return {
    version: 1,
    descriptionMd: "测试任务说明",
    status: "in_progress",
    lifecycleStage: "executing",
    priority: "p1",
    kind: "feature",
    phaseName: "M2",
    labels: [],
    checklist: [],
    linkedTickets: [],
    parentItemId: null,
    assigneeMemberId: null,
    ownerMemberId: "m-owner",
    reportSummaryMd: "",
    needsYouPayload: null,
    startAt: NOW - 86_400_000,
    dueAt: NOW + 86_400_000 * 3,
    actualStartAt: NOW - 3_600_000,
    completedAt: null,
    archivedAt: null,
    createdAt: NOW - 86_400_000,
    updatedAt: NOW,
    ...overrides,
  } as WorkItem;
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

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function makeMembersFor(projectId: string) {
  if (projectId === "__studio_global__") return [];
  if (projectId === PROJ_ALPHA.id) {
    return [
      {
        id: "m-alpha-dir",
        memberId: "m-alpha-dir",
        projectId,
        kind: "bot",
        orgRole: "director",
        displayName: "Nova",
        title: "星际主管",
        slug: "nova",
        userId: null,
        enabled: true,
        createdAt: NOW,
        updatedAt: NOW,
      },
      {
        id: "m-alpha-dev",
        memberId: "m-alpha-dev",
        projectId,
        kind: "bot",
        orgRole: "member",
        displayName: "Kiro",
        title: "核心程序",
        slug: "kiro",
        userId: null,
        enabled: true,
        createdAt: NOW,
        updatedAt: NOW,
      },
    ];
  }
  return [
    {
      id: "m-beta-dir",
      memberId: "m-beta-dir",
      projectId,
      kind: "bot",
      orgRole: "director",
      displayName: "Vega",
      title: "余烬主管",
      slug: "vega",
      userId: null,
      enabled: true,
      createdAt: NOW,
      updatedAt: NOW,
    },
    {
      id: "m-beta-dev",
      memberId: "m-beta-dev",
      projectId,
      kind: "bot",
      orgRole: "member",
      displayName: "Iris",
      title: "前端交互",
      slug: "iris",
      userId: null,
      enabled: true,
      createdAt: NOW,
      updatedAt: NOW,
    },
  ];
}

interface MockState {
  dispatchMessages: Record<string, Array<Record<string, unknown>>>;
  orgThreadMessages: Record<string, Array<Record<string, unknown>>>;
  workItems: Record<string, WorkItem[]>;
  workItemEvents: Record<string, Array<Record<string, unknown>>>;
  deliveries: Array<Record<string, unknown>>;
  delayPreviewAlphaMs: number;
}

function createInitialMockState(): MockState {
  return {
    dispatchMessages: {
      [PROJ_ALPHA.id]: [
        {
          id: "dmsg-a-1",
          projectId: PROJ_ALPHA.id,
          role: "user",
          kind: "chat",
          status: "done",
          contentMd: "Alpha 主管历史消息 A1",
          payload: {},
          createdAt: NOW - 60_000,
        },
        {
          id: "dmsg-a-2",
          projectId: PROJ_ALPHA.id,
          role: "dispatcher",
          kind: "summary",
          status: "done",
          contentMd: "Alpha 主管回复 A1",
          payload: {},
          createdAt: NOW - 50_000,
        },
      ],
      [PROJ_BETA.id]: [
        {
          id: "dmsg-b-1",
          projectId: PROJ_BETA.id,
          role: "user",
          kind: "chat",
          status: "done",
          contentMd: "Beta 主管历史消息 B1",
          payload: {},
          createdAt: NOW - 40_000,
        },
        {
          id: "dmsg-b-2",
          projectId: PROJ_BETA.id,
          role: "dispatcher",
          kind: "summary",
          status: "done",
          contentMd: "Beta 主管回复 B1",
          payload: {},
          createdAt: NOW - 30_000,
        },
      ],
    },
    orgThreadMessages: {
      [`${PROJ_BETA.id}:th-beta-dm-iris`]: [
        {
          id: "omsg-b-1",
          threadId: "th-beta-dm-iris",
          projectId: PROJ_BETA.id,
          authorMemberId: "m-beta-dev",
          authorKind: "bot",
          authorDisplayName: "Iris",
          msgType: "chat",
          subject: "",
          bodyMd: "Beta 成员私聊历史",
          payload: {},
          createdAt: NOW - 25_000,
        },
      ],
    },
    workItems: {
      [PROJ_ALPHA.id]: [
        makeWorkItem({
          id: "wi-a-1",
          projectId: PROJ_ALPHA.id,
          number: 101,
          title: "武器合成框架",
          status: "in_progress",
          lifecycleStage: "executing",
          assigneeMemberId: "m-alpha-dev",
          childCount: 1,
        }),
        makeWorkItem({
          id: "wi-a-2",
          projectId: PROJ_ALPHA.id,
          number: 102,
          title: "配方表校验",
          status: "planned",
          lifecycleStage: "backlog",
          parentItemId: "wi-a-1",
        }),
      ],
      [PROJ_BETA.id]: [
        makeWorkItem({
          id: "wi-b-1",
          projectId: PROJ_BETA.id,
          number: 201,
          title: "窄屏手势优化",
          status: "in_progress",
          lifecycleStage: "reviewing",
          assigneeMemberId: "m-beta-dev",
          reportCount: 1,
          latestReportId: "rep-b-1",
        }),
      ],
    },
    workItemEvents: {
      "wi-b-1": [
        {
          id: "ev-b-1",
          itemId: "wi-b-1",
          kind: "comment",
          bodyMd: "初始评审意见 B",
          actorMemberId: "m-beta-dev",
          actorDisplayName: "Iris",
          createdAt: NOW - 15_000,
        },
      ],
    },
    deliveries: [
      {
        delivery: {
          id: "del-a-1",
          messageId: "msg-a-1",
          projectId: PROJ_ALPHA.id,
          threadId: "th-alpha-sync",
          status: "unread",
          version: 1,
          createdAt: NOW - 12_000,
        },
        message: {
          id: "msg-a-1",
          projectId: PROJ_ALPHA.id,
          threadId: "th-alpha-sync",
          subject: "Alpha 阶段简报",
          bodyMd: "Alpha 阶段交付内容",
          authorDisplayName: "Nova",
          createdAt: NOW - 12_000,
        },
        projectName: PROJ_ALPHA.name,
        threadTitle: "核心玩法同步",
      },
      {
        delivery: {
          id: "del-b-1",
          messageId: "msg-b-1",
          projectId: PROJ_BETA.id,
          threadId: "th-beta-dm-iris",
          status: "unread",
          version: 1,
          createdAt: NOW - 10_000,
        },
        message: {
          id: "msg-b-1",
          projectId: PROJ_BETA.id,
          threadId: "th-beta-dm-iris",
          subject: "Beta 手势简报",
          bodyMd: "Beta 手势交付内容",
          authorDisplayName: "Vega",
          createdAt: NOW - 10_000,
        },
        projectName: PROJ_BETA.name,
        threadTitle: "Iris 私聊",
      },
    ],
    delayPreviewAlphaMs: 0,
  };
}

function makeThreadsFor(projectId: string) {
  if (projectId === "__studio_global__") return [];
  if (projectId === PROJ_ALPHA.id) {
    return [
      {
        id: "th-alpha-sync",
        projectId,
        kind: "channel",
        title: "核心玩法同步",
        participants: ["m-alpha-dir", "m-alpha-dev"],
        archivedAt: null,
        createdAt: NOW,
        updatedAt: NOW,
      },
    ];
  }
  return [
    {
      id: "th-beta-dm-iris",
      projectId,
      kind: "dm",
      title: "与 Iris 的对话",
      participants: ["m-beta-dev"],
      ownerMemberId: "m-beta-dev",
      lastMessagePreview: "Beta 成员私聊历史",
      archivedAt: null,
      createdAt: NOW,
      updatedAt: NOW - 25_000,
    },
    {
      id: "th-beta-group",
      projectId,
      kind: "channel",
      title: "卡牌体验讨论",
      participants: ["m-beta-dir", "m-beta-dev"],
      archivedAt: null,
      createdAt: NOW,
      updatedAt: NOW - 20_000,
    },
  ];
}

function makeKnowledgeFor(projectId: string) {
  if (projectId === PROJ_ALPHA.id) {
    return {
      workspaceRoot: "/repo/alpha",
      counts: { all: 2 },
      items: [
        {
          path: "docs/_ledger/CONSTRAINTS.md",
          name: "CONSTRAINTS.md",
          title: "硬约束账本",
          kind: "markdown",
          excerpt: "星际幸存者硬约束",
          updatedAt: NOW,
          sizeBytes: 1200,
        },
        {
          path: "docs/art/DESIGN.md",
          name: "DESIGN.md",
          title: "星际美术规范",
          kind: "markdown",
          excerpt: "星际幸存者美术规范",
          updatedAt: NOW,
          sizeBytes: 1800,
        },
      ],
    };
  }
  return {
    workspaceRoot: "/repo/beta",
    counts: { all: 2 },
    items: [
      {
        path: "docs/_ledger/STATE_DIGEST.md",
        name: "STATE_DIGEST.md",
        title: "当前开发基线",
        kind: "markdown",
        excerpt: "余烬纪元开发基线",
        updatedAt: NOW,
        sizeBytes: 980,
      },
      {
        path: "docs/art/DESIGN.md",
        name: "DESIGN.md",
        title: "余烬美术规范",
        kind: "markdown",
        excerpt: "余烬纪元美术设计合约",
        updatedAt: NOW,
        sizeBytes: 1500,
      },
    ],
  };
}

function makeJobsFor(projectId: string) {
  if (projectId === PROJ_ALPHA.id) {
    return [
      {
        id: "job-alpha-build",
        projectId,
        taskTitle: "Alpha 构建",
        roleLabel: "主程序",
        status: "done",
        agentId: "opencode2",
        modelId: "mock",
        createdAt: NOW - 80_000,
        updatedAt: NOW - 70_000,
        finishedAt: NOW - 70_000,
        deliverables: [],
      },
    ];
  }
  return [
    {
      id: "rep-b-1",
      projectId,
      itemId: "wi-b-1",
      taskTitle: "Beta 构建",
      roleLabel: "前端",
      status: "done",
      agentId: "opencode2",
      modelId: "mock",
      createdAt: NOW - 60_000,
      updatedAt: NOW - 20_000,
      finishedAt: NOW - 20_000,
      deliverables: [],
    },
  ];
}

function installStatefulFetch(mock: MockState) {
  let msgSeq = 100;
  return vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const rawUrl =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;
    const url = new URL(rawUrl, "http://127.0.0.1:3990");
    const pathname = url.pathname;
    const method = (init?.method ?? "GET").toUpperCase();
    const parseBody = () => {
      if (!init?.body || typeof init.body !== "string") return {};
      try {
        return JSON.parse(init.body) as Record<string, unknown>;
      } catch {
        return {};
      }
    };

    if (pathname === "/api/auth/me") {
      return jsonResponse({ user: TEST_USER, producerMemberId: "m-owner" });
    }
    if (pathname === "/healthz") {
      return jsonResponse({ status: "ok", serverVersion: "0.8.1" });
    }
    if (pathname === "/api/projects") {
      return jsonResponse({ projects: [PROJ_ALPHA, PROJ_BETA] });
    }
    if (pathname === "/api/studio/overview") {
      return jsonResponse({
        generatedAt: NOW,
        filter: "all",
        totals: {
          totalProjects: 2,
          activeProjects: 2,
          attentionProjects: 0,
          runningProjects: 0,
          runningAgents: 0,
          needsYou: 0,
          todaySpendUsd: 0,
          budgetRemainingPct: 100,
        },
        projects: [PROJ_ALPHA, PROJ_BETA].map((p) => ({
          pulse: {
            id: p.id,
            projectId: p.id,
            name: p.name,
            projectName: p.name,
            slug: p.slug,
            description: p.description,
            engineType: p.engineType,
            projectStatus: "active",
            status: "idle",
            activeGoal: "M2",
            latestDigest: `${p.name} 最新动态`,
            repoPath: null,
            icon: null,
            color: null,
            active: true,
            runningCount: 0,
            queuedCount: 0,
            attentionCount: 0,
            doneTodayCount: 0,
            doneCount: (mock.workItems[p.id] ?? []).filter((w) => w.status === "done").length,
            totalCount: (mock.workItems[p.id] ?? []).length,
            reportCount: p.id === PROJ_BETA.id ? 1 : 0,
            updatedAt: NOW,
          },
          milestone: null,
          keyItem: null,
          directorSnippet: null,
          runningMembers: [],
          needsYouCount: 0,
          todaySpendUsd: 0,
          health: "normal",
        })),
        needsYouWorkItems: [],
      });
    }
    if (pathname === "/api/dispatch/overview") {
      return jsonResponse({
        projects: [
          { projectId: PROJ_ALPHA.id, projectName: PROJ_ALPHA.name, runningCount: 0, pendingDecisionCount: 0 },
          { projectId: PROJ_BETA.id, projectName: PROJ_BETA.name, runningCount: 0, pendingDecisionCount: 0 },
        ],
        pendingDecisions: [],
      });
    }
    if (pathname === "/api/org/inbox") {
      const includeRead = url.searchParams.get("includeRead") === "true";
      const deliveries = includeRead
        ? mock.deliveries
        : mock.deliveries.filter(
            (d) => (d.delivery as Record<string, unknown>).status === "unread",
          );
      return jsonResponse({
        memberId: "m-owner",
        needsYouItems: [],
        assignedToMeItems: [],
        ownedByMeItems: [],
        unclaimedItems: [],
        unreadDecisions: 0,
        deliveries,
        directorDigests: deliveries,
        pendingMemberProposals: [],
      });
    }
    const actMatch = pathname.match(/^\/api\/org\/inbox\/deliveries\/([^/]+)\/act$/);
    if (actMatch && method === "POST") {
      const targetId = decodeURIComponent(actMatch[1]!);
      const body = parseBody();
      for (const entry of mock.deliveries) {
        const del = entry.delivery as Record<string, unknown>;
        if (del.messageId === targetId || del.id === targetId) {
          del.status = body.action === "unread" ? "unread" : "read";
          del.version = Number(del.version ?? 1) + 1;
        }
      }
      return jsonResponse({ ok: true });
    }
    if (pathname === "/api/org/inbox/mark-all-read" && method === "POST") {
      for (const entry of mock.deliveries) {
        const del = entry.delivery as Record<string, unknown>;
        del.status = "read";
      }
      return jsonResponse({ ok: true });
    }

    if (pathname === "/api/org/global/members") {
      return jsonResponse({ members: [] });
    }
    if (pathname === "/api/org/global/threads") {
      return jsonResponse({ threads: [] });
    }

    const projectMatch = pathname.match(/^\/api\/projects\/([^/]+)\/(.+)$/);
    if (projectMatch) {
      const pid = decodeURIComponent(projectMatch[1]!);
      const rest = projectMatch[2]!;

      if (rest === "org/members") {
        return jsonResponse({ members: makeMembersFor(pid) });
      }
      if (rest === "org/threads") {
        return jsonResponse({ threads: makeThreadsFor(pid) });
      }
      const threadMsgMatch = rest.match(/^org\/threads\/([^/]+)\/messages$/);
      if (threadMsgMatch) {
        const tid = decodeURIComponent(threadMsgMatch[1]!);
        const key = `${pid}:${tid}`;
        if (method === "POST") {
          const body = parseBody();
          const created = {
            id: `omsg-${++msgSeq}`,
            threadId: tid,
            projectId: pid,
            authorMemberId: "m-owner",
            authorKind: "human",
            authorDisplayName: "林川",
            msgType: "chat",
            subject: "",
            bodyMd: String(body.bodyMd ?? ""),
            payload: {},
            createdAt: Date.now(),
          };
          mock.orgThreadMessages[key] = [...(mock.orgThreadMessages[key] ?? []), created];
          return jsonResponse({ message: created });
        }
        return jsonResponse({ messages: mock.orgThreadMessages[key] ?? [] });
      }

      if (rest === "dispatch/messages" && method === "POST") {
        const body = parseBody();
        const userMessage = {
          id: `dmsg-${++msgSeq}`,
          projectId: pid,
          role: "user",
          kind: "chat",
          status: "done",
          contentMd: String(body.text ?? body.contentMd ?? ""),
          payload: {},
          createdAt: Date.now(),
        };
        mock.dispatchMessages[pid] = [...(mock.dispatchMessages[pid] ?? []), userMessage];
        return jsonResponse({
          thread: {
            projectId: pid,
            status: "idle",
            dispatcherAgent: "opencode2",
            dispatcherModel: "",
            activeGoal: `${pid} 目标`,
            latestDigest: userMessage.contentMd,
            lastError: null,
            createdAt: NOW,
            updatedAt: Date.now(),
          },
          userMessage,
        });
      }

      if (rest === "dispatch") {
        if (pid === PROJ_ALPHA.id && mock.delayPreviewAlphaMs > 0) {
          await new Promise((r) => setTimeout(r, mock.delayPreviewAlphaMs));
        }
        const msgs = mock.dispatchMessages[pid] ?? [];
        const shotName = pid === PROJ_ALPHA.id ? "alpha-shot.png" : "beta-shot.png";
        return jsonResponse({
          thread: {
            projectId: pid,
            status: "idle",
            dispatcherAgent: "opencode2",
            dispatcherModel: "",
            activeGoal: `${pid} 主目标`,
            latestDigest: `${pid} 最新汇报`,
            lastError: null,
            createdAt: NOW,
            updatedAt: NOW,
          },
          messages: msgs,
          jobs: makeJobsFor(pid),
          screenshots: [
            {
              name: shotName,
              url: `/api/projects/${pid}/screenshots/${shotName}`,
              updatedAt: NOW,
            },
          ],
          messagePagination: {
            totalCount: msgs.length,
            hasMoreOlder: false,
            hasMoreNewer: false,
            oldestCursor: msgs[0]?.id ?? null,
            newestCursor: msgs[msgs.length - 1]?.id ?? null,
          },
        });
      }

      if (rest === "org/director-digest") {
        return jsonResponse({
          digest: {
            projectId: pid,
            dateKey: "2026-12-27",
            windowHours: 24,
            completed: [],
            needsYou: [],
            risksAndBlocked: [],
            inProgressCount: 0,
            projectProgressPct: pid === PROJ_BETA.id ? 66 : 33,
            budgetSummary: { ticketsDispatchedInWindow: 1 },
            markdownSummary: `${pid} 今日简报`,
          },
        });
      }

      if (rest === "work-items") {
        return jsonResponse({ items: mock.workItems[pid] ?? [] });
      }
      const wiCommentMatch = rest.match(/^work-items\/([^/]+)\/events$/);
      if (wiCommentMatch && method === "POST") {
        const wiId = decodeURIComponent(wiCommentMatch[1]!);
        const body = parseBody();
        const ev = {
          id: `ev-${++msgSeq}`,
          itemId: wiId,
          kind: "comment",
          bodyMd: String(body.bodyMd ?? body.comment ?? ""),
          actorMemberId: "m-owner",
          actorDisplayName: "林川",
          createdAt: Date.now(),
        };
        mock.workItemEvents[wiId] = [...(mock.workItemEvents[wiId] ?? []), ev];
        return jsonResponse({ event: ev });
      }
      const wiTransMatch = rest.match(/^work-items\/([^/]+)\/transition$/);
      if (wiTransMatch && method === "POST") {
        const wiId = decodeURIComponent(wiTransMatch[1]!);
        const body = parseBody();
        mock.workItems[pid] = (mock.workItems[pid] ?? []).map((w) =>
          w.id === wiId
            ? {
                ...w,
                version: (w.version ?? 1) + 1,
                status: String(body.toStatus ?? w.status) as WorkItem["status"],
                lifecycleStage: (body.lifecycleStage ?? w.lifecycleStage) as WorkItem["lifecycleStage"],
                updatedAt: Date.now(),
              }
            : w,
        );
        const updated = mock.workItems[pid]!.find((w) => w.id === wiId);
        return jsonResponse({ item: updated });
      }
      const wiMatch = rest.match(/^work-items\/([^/]+)$/);
      if (wiMatch) {
        const wiId = decodeURIComponent(wiMatch[1]!);
        const item = (mock.workItems[pid] ?? []).find((w) => w.id === wiId) ?? null;
        return jsonResponse({
          item,
          events: mock.workItemEvents[wiId] ?? [],
          links:
            wiId === "wi-b-1"
              ? [{ id: "lnk-1", kind: "task_report", ref: "rep-b-1", title: "Beta 交付报告" }]
              : [],
          dependencies: [],
          subItems: (mock.workItems[pid] ?? []).filter((w) => w.parentItemId === wiId),
          linkedTickets:
            wiId === "wi-b-1"
              ? [
                  {
                    id: "rep-b-1",
                    title: "Beta 构建",
                    status: "done",
                    roleLabel: "前端",
                    hasReport: true,
                    updatedAt: NOW,
                  },
                ]
              : [],
          linkedReports:
            wiId === "wi-b-1"
              ? [
                  {
                    taskId: "rep-b-1",
                    title: "Beta 交付报告",
                    executiveSummary: "Beta 交付报告摘要",
                  },
                ]
              : [],
          linkedExplorePlans: [],
          checklists: [],
        });
      }
      const reportMatch = rest.match(/^task-reports\/([^/]+)$/);
      if (reportMatch) {
        const taskId = decodeURIComponent(reportMatch[1]!);
        if (pid === PROJ_BETA.id && taskId === "rep-b-1") {
          return jsonResponse({
            report: {
              taskId: "rep-b-1",
              projectId: PROJ_BETA.id,
              workItemId: "wi-b-1",
              reportType: "feature_delivery",
              title: "Beta 交付报告",
              roleLabel: "前端",
              status: "done",
              executiveSummary: "Beta 交付报告摘要",
              source: "structured",
              agentId: "claude",
              modelId: null,
              modelTier: null,
              attemptNo: 1,
              branchName: null,
              mergeCommitSha: null,
              durationMs: 60_000,
              decisions: [],
              technicalChoices: [],
              architecture: {
                overview: "Beta 交付报告完整正文",
                modules: [],
                dataFlow: "",
                boundaries: [],
              },
              implementation: { approach: "", steps: [], changedFiles: [] },
              outcome: {
                achieved: "Beta 交付报告摘要",
                metrics: [],
                verification: "通过",
                risksOrFollowups: [],
              },
              gateReport: { status: "passed", checks: [], ranAt: NOW },
              processArtifacts: [],
              wikiDocsUpdated: [],
              completeness: { score: 5, total: 5, missingSections: [] },
              reportMdPath: null,
              markdownContent: "Beta 交付报告完整正文",
              updatedAt: NOW,
            },
          });
        }
        return jsonResponse({ report: null });
      }
      if (rest === "knowledge") {
        return jsonResponse(makeKnowledgeFor(pid));
      }
      if (rest === "knowledge/file") {
        const filePath = url.searchParams.get("path") ?? "docs/_ledger/STATE_DIGEST.md";
        const content =
          pid === PROJ_BETA.id && filePath === "docs/_ledger/STATE_DIGEST.md"
            ? "# 余烬纪元\n\n余烬纪元 STATE_DIGEST 正文"
            : pid === PROJ_BETA.id && filePath === "docs/art/DESIGN.md"
              ? "# 余烬美术规范\n\n余烬纪元 DESIGN.md 美术规范"
              : `# ${pid}\n\n${filePath} 正文`;
        return jsonResponse({
          path: filePath,
          name: filePath.split("/").pop() ?? "doc.md",
          kind: "markdown",
          content,
          updatedAt: NOW,
          sizeBytes: content.length,
        });
      }
      if (rest === "task-reports") {
        return jsonResponse({ reports: [] });
      }
      if (rest === "harness") {
        return jsonResponse({ plans: [], activePlan: null });
      }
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
      messages: [],
      turns: [],
      counts: [],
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

describe("Global <-> Single-Project Data Sync across all 7 domains", () => {
  let mock: MockState;

  beforeEach(() => {
    window.localStorage.clear();
    clearWorkspaceSnapshots();
    clearAllViewCaches();
    clearProjectOverviewCache();
    resetAllProjectsSubViewForTests();
    resetAllProjectsInlineStateForTests();
    resetInboxCategoryFilterForTests();
    resetInboxCol2StoreForTests();
    resetScopedWorkItemsCacheForTests();
    resetDocsCol2StoreForTest();
    resetPreviewCol2StoreForTests();
    window.innerWidth = 1440;
    window.innerHeight = 900;
    vi.stubGlobal("WebSocket", QuietWebSocket as unknown as typeof WebSocket);
    mock = createInitialMockState();
    installStatefulFetch(mock);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    clearWorkspaceSnapshots();
    clearAllViewCaches();
    clearProjectOverviewCache();
    resetAllProjectsSubViewForTests();
    resetAllProjectsInlineStateForTests();
    resetInboxCategoryFilterForTests();
    resetInboxCol2StoreForTests();
    resetScopedWorkItemsCacheForTests();
    resetDocsCol2StoreForTest();
    resetPreviewCol2StoreForTests();
  });

  it("keeps supervisor chat history, draft, director-bot click, and member DM 100% synced between Single and Global", async () => {
    window.localStorage.setItem("gamestudio_selected_project_id", PROJ_BETA.id);
    window.localStorage.setItem("gamestudio_project_view", "board");
    window.localStorage.setItem("gamestudio_v8_all_projects_scope", "false");

    renderApp();

    // Start in Single Project B Tasks (projectViewMode = "board")
    await waitFor(() => {
      expect(screen.getByTestId("project-switcher-trigger")).toBeInTheDocument();
    });

    // Switch to Single Project B Comm and confirm history
    fireEvent.click(screen.getByTestId("rail-nav-comm"));
    await waitFor(() => {
      expect(screen.getByText("Beta 主管历史消息 B1")).toBeInTheDocument();
    });

    // Go back to Project B Tasks so studio.projectViewMode !== "comm"
    fireEvent.click(screen.getByTestId("rail-nav-tasks"));
    await waitFor(() => {
      expect(screen.getByTestId("col2-work-panel")).toBeInTheDocument();
    });

    // Switch top-left switcher to All Projects
    fireEvent.click(screen.getByTestId("project-switcher-trigger"));
    fireEvent.click(await screen.findByTestId("project-switcher-all-projects"));
    await waitFor(() => {
      expect(screen.getByTestId("project-switcher-trigger")).toHaveAttribute("data-scope", "all");
    });

    // Open Global Comm -> click Project B row -> MUST display Beta supervisor history
    fireEvent.click(screen.getByTestId("rail-nav-comm"));
    await waitFor(() => {
      expect(screen.getByTestId("col2-global-comm-panel")).toBeInTheDocument();
    });

    // Circular project badge check
    const betaProjBadge = screen
      .getByTestId(`col2-global-comm-project-${PROJ_BETA.id}`)
      .querySelector(".gs-v2-proj-badge");
    expect(betaProjBadge?.className).toContain("rounded-full");
    expect(betaProjBadge?.className).not.toContain("rounded-[6px]");

    fireEvent.click(screen.getByTestId(`col2-global-comm-project-${PROJ_BETA.id}`));
    await waitFor(() => {
      expect(screen.getByTestId("supervisor-report-view")).toBeInTheDocument();
      expect(screen.getByText("Beta 主管历史消息 B1")).toBeInTheDocument();
    });

    // Expand Project B and verify circular group `#` badge
    fireEvent.click(screen.getByTestId(`col2-global-comm-project-expand-${PROJ_BETA.id}`));
    const betaGroupBtn = await screen.findByTestId(
      `col2-global-comm-group-${PROJ_BETA.id}-th-beta-group`,
    );
    const groupBadge = betaGroupBtn.querySelector("span[aria-hidden='true']");
    expect(groupBadge?.className).toContain("rounded-full");
    expect(groupBadge?.textContent?.trim()).toBe("#");

    // Click expanded director bot row -> MUST stay on SupervisorReportView with history
    fireEvent.click(
      await screen.findByTestId(`col2-global-comm-member-${PROJ_BETA.id}-m-beta-dir`),
    );
    await waitFor(() => {
      expect(screen.getByTestId("supervisor-report-view")).toBeInTheDocument();
      expect(screen.getByText("Beta 主管历史消息 B1")).toBeInTheDocument();
    });

    // Switch to Project A supervisor -> verify isolation
    fireEvent.click(screen.getByTestId(`col2-global-comm-project-${PROJ_ALPHA.id}`));
    await waitFor(() => {
      expect(screen.getByText("Alpha 主管历史消息 A1")).toBeInTheDocument();
    });
    expect(screen.queryByText("Beta 主管历史消息 B1")).not.toBeInTheDocument();

    // Switch back to Project B supervisor, type a draft & send a message
    fireEvent.click(screen.getByTestId(`col2-global-comm-project-${PROJ_BETA.id}`));
    await waitFor(() => {
      expect(screen.getByText("Beta 主管历史消息 B1")).toBeInTheDocument();
    });
    const composer = screen.getByTestId("dispatch-chat-input") as HTMLTextAreaElement;
    fireEvent.change(composer, { target: { value: "来自全局模式的新指令 B2" } });
    fireEvent.click(screen.getByTestId("dispatch-chat-send"));
    await waitFor(() => {
      expect(screen.getByText("来自全局模式的新指令 B2")).toBeInTheDocument();
    });

    // Type an unsent draft in Global Project B supervisor
    fireEvent.change(screen.getByTestId("dispatch-chat-input"), {
      target: { value: "跨模式草稿 B3" },
    });

    // Switch to Project B member DM -> verify real DM history loads and send reply
    fireEvent.click(
      screen.getByTestId(`col2-global-comm-member-${PROJ_BETA.id}-m-beta-dev`),
    );
    await waitFor(() => {
      const dmView = screen.getByTestId("member-chat-view");
      expect(within(dmView).getByText("Beta 成员私聊历史")).toBeInTheDocument();
    });
    fireEvent.change(screen.getByTestId("member-chat-input"), {
      target: { value: "全局私聊回复 B2" },
    });
    fireEvent.click(screen.getByTestId("member-chat-send-btn"));
    await waitFor(() => {
      const dmView = screen.getByTestId("member-chat-view");
      expect(within(dmView).getByText("全局私聊回复 B2")).toBeInTheDocument();
    });

    // Exit Global via top-left switcher to Single Project B -> verify sent msg, draft, and member reply
    fireEvent.click(screen.getByTestId("project-switcher-trigger"));
    fireEvent.click(await screen.findByTestId(`project-switcher-item-${PROJ_BETA.id}`));
    await waitFor(() => {
      expect(screen.getByTestId("project-switcher-trigger")).not.toHaveAttribute("data-scope", "all");
      expect(screen.getByText("Beta 主管历史消息 B1")).toBeInTheDocument();
      expect(screen.getByText("来自全局模式的新指令 B2")).toBeInTheDocument();
    });
    expect((screen.getByTestId("dispatch-chat-input") as HTMLTextAreaElement).value).toBe(
      "跨模式草稿 B3",
    );

    // Check member DM reply in Single Project B
    fireEvent.click(await screen.findByTestId("comm-member-row-m-beta-dev"));
    await waitFor(() => {
      const dmView = screen.getByTestId("member-chat-view");
      expect(within(dmView).getByText("Beta 成员私聊历史")).toBeInTheDocument();
      expect(within(dmView).getByText("全局私聊回复 B2")).toBeInTheDocument();
    });
  });

  it("syncs Global Tasks count parity, detail report/comments/transitions, Docs isolation, Preview isolation, and Inbox read state", async () => {
    window.localStorage.setItem("gamestudio_selected_project_id", PROJ_ALPHA.id);
    window.localStorage.setItem("gamestudio_v8_all_projects_scope", "true");

    renderApp();

    await waitFor(() => {
      expect(screen.getByTestId("project-switcher-trigger")).toHaveAttribute("data-scope", "all");
    });

    // --- 1. Tasks count parity (top-level sum = 2, NOT 3) & bidirectional mutation ---
    fireEvent.click(screen.getByTestId("rail-nav-tasks"));
    const tasksPanel = await screen.findByTestId("col2-global-tasks-panel");
    await waitFor(() => {
      expect(within(tasksPanel).getByTestId("col2-work-item-wi-a-1")).toBeInTheDocument();
      expect(within(tasksPanel).getByTestId("col2-work-item-wi-b-1")).toBeInTheDocument();
    });
    const countNode = tasksPanel.querySelector(
      ".gs-v5-master-header span.font-mono.tabular-nums",
    );
    expect(countNode?.textContent?.trim()).toBe("2");

    // Open wi-b-1 -> check report tab & add comment
    fireEvent.click(within(tasksPanel).getByTestId("col2-work-item-wi-b-1"));
    await waitFor(() => {
      expect(screen.getByTestId("work-item-detail-canvas")).toBeInTheDocument();
      expect(screen.getByText("初始评审意见 B")).toBeInTheDocument();
    });
    const commentInput = screen.getByPlaceholderText("添加评论…");
    fireEvent.change(commentInput, { target: { value: "全局新增评论 B" } });
    fireEvent.click(screen.getByTestId("work-detail-comment-submit"));
    await waitFor(() => {
      expect(screen.getByText("全局新增评论 B")).toBeInTheDocument();
    });

    // Open linked delivery report artifact in auxiliary panel, then close dock before switching domain
    fireEvent.click(await screen.findByTestId("work-detail-process-record-report:rep-b-1"));
    await waitFor(() => {
      expect(screen.getByText("Beta 交付报告完整正文")).toBeInTheDocument();
    });
    fireEvent.click(screen.getByTestId("right-dock-close-btn"));

    // --- 2. Docs cross-project isolation (selectedProjectId === PROJ_ALPHA) ---
    fireEvent.click(screen.getByTestId("rail-nav-docs"));
    await waitFor(() => {
      expect(screen.getByTestId(`col2-global-docs-project-${PROJ_BETA.id}`)).toBeInTheDocument();
    });
    fireEvent.click(screen.getByTestId(`col2-global-docs-project-toggle-${PROJ_BETA.id}`));
    fireEvent.click(await screen.findByTestId(`col2-docs-group-ledgers-toggle-${PROJ_BETA.id}`));
    fireEvent.click(await screen.findByTestId("col2-docs-ledger-STATE_DIGEST.md"));
    await waitFor(() => {
      expect(screen.getByTestId("all-projects-docs-view")).toHaveAttribute("data-project-id", PROJ_BETA.id);
      expect(screen.getByText(/余烬纪元 STATE_DIGEST 正文/)).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId(`col2-docs-group-art-toggle-${PROJ_BETA.id}`));
    const betaArtBtn = await screen.findByText("余烬美术规范");
    fireEvent.click(betaArtBtn);
    await waitFor(() => {
      expect(screen.getByText(/余烬纪元 DESIGN\.md 美术规范/)).toBeInTheDocument();
    });

    // --- 3. Preview cross-project race isolation ---
    mock.delayPreviewAlphaMs = 150;
    fireEvent.click(screen.getByTestId("v1-nav-preview"));
    await waitFor(() => {
      expect(screen.getByTestId("col2-global-preview-panel")).toBeInTheDocument();
    });
    fireEvent.click(screen.getByTestId(`col2-global-preview-project-${PROJ_ALPHA.id}`));
    fireEvent.click(screen.getByTestId(`col2-global-preview-project-${PROJ_BETA.id}`));
    fireEvent.click(screen.getByTestId(`col2-global-preview-project-expand-${PROJ_BETA.id}`));
    await waitFor(() => {
      const stage = screen.getByTestId("all-projects-preview-stage");
      expect(stage).toHaveAttribute("data-project-id", PROJ_BETA.id);
      expect(within(stage).getByText("beta-shot.png")).toBeInTheDocument();
      expect(within(screen.getByTestId("col2-global-preview-panel")).getByText("Beta 构建")).toBeInTheDocument();
    });
    await new Promise((r) => setTimeout(r, 200));
    expect(screen.getByTestId("all-projects-preview-stage")).toHaveAttribute(
      "data-project-id",
      PROJ_BETA.id,
    );
    expect(screen.queryByText("alpha-shot.png")).not.toBeInTheDocument();

    // --- 4. Inbox detail scoping, read-state sync, & no cross-project bleed on exit to Single Project A ---
    fireEvent.click(screen.getByTestId("v1-nav-inbox"));
    await waitFor(() => {
      expect(screen.getByTestId("col2-inbox-item-digest:msg-b-1")).toBeInTheDocument();
    });
    fireEvent.click(screen.getByTestId("col2-inbox-item-digest:msg-b-1"));
    await waitFor(() => {
      expect(screen.getByTestId("inbox-detail-canvas")).toBeInTheDocument();
    });
    // Mark Alpha item read in Global -> auto-advances to Beta item, then exit to Single Project A
    // must clear foreign Beta detail AND keep Alpha item excluded as read
    const alphaItem = screen.getByTestId("col2-inbox-item-digest:msg-a-1");
    fireEvent.click(alphaItem);
    await waitFor(() => {
      expect(screen.getByTestId("inbox-detail-canvas")).toBeInTheDocument();
    });
    const readBtn = screen.getByTestId("col2-inbox-quick-read-digest:msg-a-1");
    fireEvent.click(readBtn);
    await waitFor(() => {
      expect(screen.queryByTestId("col2-inbox-item-digest:msg-a-1")).not.toBeInTheDocument();
    });
    fireEvent.click(screen.getByTestId("col2-inbox-item-digest:msg-b-1"));
    await waitFor(() => {
      expect(screen.getByTestId("inbox-detail-canvas")).toBeInTheDocument();
    });
    fireEvent.click(screen.getByTestId("project-switcher-trigger"));
    fireEvent.click(await screen.findByTestId(`project-switcher-item-${PROJ_ALPHA.id}`));
    await waitFor(() => {
      expect(screen.getByTestId("project-switcher-trigger")).not.toHaveAttribute("data-scope", "all");
      // Desktop 3+1 auto-select may open the next unread Alpha item,
      // but must NEVER keep foreign Beta detail or read Alpha item.
      const activeDetail = screen.queryByTestId("inbox-detail-canvas");
      if (activeDetail) {
        expect(activeDetail.getAttribute("data-selected-item-id")).not.toBe("digest:msg-b-1");
        expect(activeDetail.getAttribute("data-selected-item-id")).not.toBe("digest:msg-a-1");
      }
      expect(screen.queryByTestId("col2-inbox-item-digest:msg-a-1")).not.toBeInTheDocument();
    });
  });
});

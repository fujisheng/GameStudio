import { describe, expect, it } from "vitest";
import type { OrgProjectPermissionsMap, ProjectOrgMember } from "@gamestudio/protocol";
import type { OrgThreadV3 } from "../src/lib/api-v3/threads";
import {
  SUPERVISOR_FALLBACK_KEY,
  buildChatSidebarModel,
  formatRelativeCommTime,
  groupWorkersByParentBot,
  hasBotExpandableSubtree,
  resolveBotNodeExpanded,
  resolveWorkerParentMemberId,
  sanitizeSupervisorPreview,
  type WorkerJobLike,
} from "../src/lib/v3/chat-bot-tree";

const NOW = 1_766_800_000_000;
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

const PERMS: OrgProjectPermissionsMap = {
  message: true,
  edit_items: true,
  claim: true,
  plan_schedule: false,
  manage_timeline: false,
  assign: false,
  dispatch: false,
  approve_merge: false,
  approve_gate: false,
  manage_org: false,
  edit_charter: false,
  memory_review: false,
  memory_admin: false,
  budget: false,
  template_manage: false,
  template_use: true,
  create_group: false,
};

function makeMember(overrides: Partial<ProjectOrgMember>): ProjectOrgMember {
  return {
    id: "pm-1",
    projectId: "p-1",
    memberId: "m-1",
    kind: "bot",
    slug: "bot-1",
    displayName: "Bot 1",
    userId: null,
    orgRole: "member",
    title: "执行者",
    reportsToMemberId: null,
    permissions: PERMS,
    notifyPrefs: {},
    avatar: { presetId: "b01" },
    sourceTemplateId: null,
    sourceTemplateVersion: null,
    templateSnapshot: {},
    overrides: {},
    enabled: true,
    isActive: true,
    joinedAt: NOW - 5 * DAY,
    ...overrides,
  };
}

function makeThread(overrides: Partial<OrgThreadV3>): OrgThreadV3 {
  return {
    id: "th-1",
    projectId: "p-1",
    kind: "dm",
    title: "会话",
    participants: [],
    ownerMemberId: null,
    workItemId: null,
    isPrivate: true,
    version: 1,
    createdByMemberId: "m-owner",
    createdAt: NOW - 10 * MIN,
    updatedAt: NOW - 5 * MIN,
    archivedAt: null,
    ...overrides,
  };
}

function makeJob(overrides: Partial<WorkerJobLike>): WorkerJobLike {
  return {
    id: "job-1",
    projectId: "p-1",
    taskTitle: "默认任务",
    roleLabel: "程序",
    status: "done",
    createdAt: NOW - 30 * MIN,
    updatedAt: NOW - 10 * MIN,
    finishedAt: NOW - 10 * MIN,
    ...overrides,
  };
}

describe("chat-bot-tree pure helper", () => {
  const DIRECTOR = makeMember({
    id: "pm-dir",
    memberId: "m-dir",
    slug: "nova",
    displayName: "Nova",
    orgRole: "director",
    title: "主管",
  });
  const KIRO = makeMember({
    id: "pm-kiro",
    memberId: "m-kiro",
    slug: "kiro",
    displayName: "Kiro",
    title: "核心逻辑",
  });
  const LIN = makeMember({
    id: "pm-lin",
    memberId: "m-lin",
    slug: "lin",
    displayName: "林策",
    kind: "human",
    title: "协作成员",
  });
  const OWNER = makeMember({
    id: "pm-owner",
    memberId: "m-owner",
    slug: "owner",
    displayName: "我",
    kind: "human",
    userId: "u-owner",
    orgRole: "owner",
  });

  it("formats compact relative Chinese timestamps", () => {
    expect(formatRelativeCommTime(null, NOW)).toBe("");
    expect(formatRelativeCommTime(undefined, NOW)).toBe("");
    expect(formatRelativeCommTime(NOW - 20_000, NOW)).toBe("刚刚");
    expect(formatRelativeCommTime(NOW - 2 * MIN, NOW)).toBe("2分钟");
    expect(formatRelativeCommTime(NOW - 19 * MIN, NOW)).toBe("19分钟");
    expect(formatRelativeCommTime(NOW - 3 * HOUR, NOW)).toBe("3小时");
    expect(formatRelativeCommTime(NOW - 2 * DAY, NOW)).toBe("2天");
    expect(formatRelativeCommTime(NOW - 65 * DAY, NOW)).toBe("2个月");
  });

  it("sanitizes supervisor previews cleanly", () => {
    expect(sanitizeSupervisorPreview(null)).toBe("总控调度会话");
    expect(sanitizeSupervisorPreview("【决策】 (2) - item:12 **已更新**")).toBe("已更新");
    expect(sanitizeSupervisorPreview("   ")).toBe("总控调度会话");
  });

  it("resolves worker parent bot by strict field priority and falls back to supervisor", () => {
    const botIds = new Set([DIRECTOR.memberId, KIRO.memberId]);

    expect(
      resolveWorkerParentMemberId(
        makeJob({
          parentMemberId: KIRO.memberId,
          ownerMemberId: DIRECTOR.memberId,
          assignedMemberId: DIRECTOR.memberId,
        }),
        botIds,
        DIRECTOR.memberId,
      ),
    ).toEqual({ parentBotKey: KIRO.memberId, attributedExplicitly: true });

    expect(
      resolveWorkerParentMemberId(
        makeJob({
          ownerMemberId: KIRO.memberId,
          assignedMemberId: DIRECTOR.memberId,
        }),
        botIds,
        DIRECTOR.memberId,
      ),
    ).toEqual({ parentBotKey: KIRO.memberId, attributedExplicitly: true });

    expect(
      resolveWorkerParentMemberId(
        makeJob({
          assignedMemberId: KIRO.memberId,
          dispatcherMemberId: DIRECTOR.memberId,
        }),
        botIds,
        DIRECTOR.memberId,
      ),
    ).toEqual({ parentBotKey: KIRO.memberId, attributedExplicitly: true });

    expect(
      resolveWorkerParentMemberId(
        makeJob({
          dispatcherMemberId: KIRO.memberId,
          requestedByMemberId: DIRECTOR.memberId,
        }),
        botIds,
        DIRECTOR.memberId,
      ),
    ).toEqual({ parentBotKey: KIRO.memberId, attributedExplicitly: true });

    expect(
      resolveWorkerParentMemberId(
        makeJob({
          requestedByMemberId: KIRO.memberId,
        }),
        botIds,
        DIRECTOR.memberId,
      ),
    ).toEqual({ parentBotKey: KIRO.memberId, attributedExplicitly: true });

    // Orphaned / null / unknown / human-owned workers all fall back to supervisor
    expect(resolveWorkerParentMemberId(makeJob({}), botIds, DIRECTOR.memberId)).toEqual({
      parentBotKey: DIRECTOR.memberId,
      attributedExplicitly: false,
    });
    expect(
      resolveWorkerParentMemberId(
        makeJob({ ownerMemberId: "m-deleted-bot" }),
        botIds,
        DIRECTOR.memberId,
      ),
    ).toEqual({ parentBotKey: DIRECTOR.memberId, attributedExplicitly: false });
    expect(
      resolveWorkerParentMemberId(
        makeJob({ ownerMemberId: LIN.memberId }),
        botIds,
        SUPERVISOR_FALLBACK_KEY,
      ),
    ).toEqual({ parentBotKey: SUPERVISOR_FALLBACK_KEY, attributedExplicitly: false });
  });

  it("groups workers without losing any, excludes archived, pins running first, and sorts by recency", () => {
    const grouped = groupWorkersByParentBot({
      bots: [DIRECTOR, KIRO],
      supervisorKey: DIRECTOR.memberId,
      jobs: [
        makeJob({
          id: "j-kiro-old-done",
          ownerMemberId: KIRO.memberId,
          status: "done",
          taskTitle: "旧完成",
          finishedAt: NOW - 19 * MIN,
        }),
        makeJob({
          id: "j-kiro-new-done",
          ownerMemberId: KIRO.memberId,
          status: "done",
          taskTitle: "新完成",
          finishedAt: NOW - 2 * MIN,
        }),
        makeJob({
          id: "j-kiro-running",
          ownerMemberId: KIRO.memberId,
          status: "running",
          taskTitle: "运行中任务",
          updatedAt: NOW - 5 * MIN,
          finishedAt: null,
        }),
        makeJob({
          id: "j-orphan",
          ownerMemberId: null,
          status: "done",
          taskTitle: "孤立任务",
          finishedAt: NOW - 4 * MIN,
        }),
        makeJob({
          id: "j-human-owned",
          ownerMemberId: LIN.memberId,
          status: "queued",
          taskTitle: "人类挂起任务",
          updatedAt: NOW - MIN,
          finishedAt: null,
        }),
        makeJob({
          id: "j-archived",
          ownerMemberId: KIRO.memberId,
          status: "done",
          archivedAt: NOW - MIN,
        }),
      ],
      dagTasks: [
        { id: "dag-live", title: "活跃 DAG 任务", status: "in_progress" },
        { id: "j-kiro-running", title: "重复 ID 应去重", status: "in_progress" },
        { id: "dag-done", title: "已完成 DAG 不纳入", status: "done" },
      ],
      liveActivityByJobId: {
        "j-kiro-running": {
          activity: { phase: "tool_running", currentToolTitle: "edit Player.cs", lastEventAt: NOW - 30_000 },
          latestSnippet: "running edit",
        },
      },
    });

    expect(grouped.totalWorkers).toBe(6);
    const totalCounted = Object.values(grouped.byBotKey).reduce((sum, list) => sum + list.length, 0);
    expect(totalCounted).toBe(grouped.totalWorkers);
    // Honest counts: queued j-human-owned does NOT inflate running count
    expect(grouped.totalRunning).toBe(2);
    expect(grouped.totalBuckets.queued).toBe(1);

    expect(grouped.byBotKey[KIRO.memberId]?.map((w) => w.id)).toEqual([
      "j-kiro-running",
      "j-kiro-new-done",
      "j-kiro-old-done",
    ]);
    expect(grouped.byBotKey[KIRO.memberId]?.[0]?.liveSummary).toBe("edit Player.cs");
    expect(grouped.byBotKey[KIRO.memberId]?.[0]?.activityTimestamp).toBe(NOW - 30_000);

    // Orphaned, human-owned, and active DAG task all fall under supervisor; running pinned ahead of queued
    expect(grouped.byBotKey[DIRECTOR.memberId]?.map((w) => w.id)).toEqual([
      "dag-live",
      "j-human-owned",
      "j-orphan",
    ]);
    expect(grouped.runningCountByBotKey[DIRECTOR.memberId]).toBe(1);
    expect(grouped.bucketCountsByBotKey[DIRECTOR.memberId]?.queued).toBe(1);
    expect(grouped.runningCountByBotKey[KIRO.memberId]).toBe(1);
  });

  it("hides empty groups and empty humans sections, and reveals them once data exists", () => {
    const emptyModel = buildChatSidebarModel({
      members: [DIRECTOR, KIRO, OWNER],
      threads: [
        makeThread({ id: "home-1", kind: "home", title: "总控" }),
        makeThread({ id: "dm-kiro", kind: "dm", title: "逻辑排查", participants: ["m-owner", "m-kiro"] }),
      ],
      jobs: [],
      currentMemberId: "m-owner",
      currentUserId: "u-owner",
      now: NOW,
    });

    expect(emptyModel.showGroupsSection).toBe(false);
    expect(emptyModel.groups).toHaveLength(0);
    expect(emptyModel.totalGroupCount).toBe(0);
    expect(emptyModel.showHumansSection).toBe(false);
    expect(emptyModel.humanMembers).toHaveLength(0);
    expect(emptyModel.showBotsSection).toBe(true);
    expect(emptyModel.botNodes.map((n) => n.botKey)).toEqual([DIRECTOR.memberId, KIRO.memberId]);

    const populatedModel = buildChatSidebarModel({
      members: [DIRECTOR, KIRO, LIN, OWNER],
      threads: [
        makeThread({ id: "home-1", kind: "home", title: "总控" }),
        makeThread({ id: "grp-1", kind: "channel", title: "核心战斗群" }),
        makeThread({ id: "dm-kiro", kind: "dm", title: "逻辑排查", participants: ["m-owner", "m-kiro"] }),
      ],
      jobs: [],
      currentMemberId: "m-owner",
      currentUserId: "u-owner",
      now: NOW,
    });

    expect(populatedModel.showGroupsSection).toBe(true);
    expect(populatedModel.groups.map((g) => g.id)).toEqual(["grp-1"]);
    expect(populatedModel.totalGroupCount).toBe(1);
    expect(populatedModel.showHumansSection).toBe(true);
    expect(populatedModel.humanMembers.map((h) => h.memberId)).toEqual([LIN.memberId]);
  });

  it("handles expansion rules for active bot, running workers, search hits, and explicit toggle", () => {
    expect(
      resolveBotNodeExpanded({
        isActiveBot: false,
        hasRunningWorker: false,
        forceExpandForSearch: false,
        filterWorkersOnly: false,
      }),
    ).toBe(false);
    expect(
      resolveBotNodeExpanded({
        isActiveBot: true,
        hasRunningWorker: false,
        forceExpandForSearch: false,
        filterWorkersOnly: false,
      }),
    ).toBe(true);
    expect(
      resolveBotNodeExpanded({
        isActiveBot: false,
        hasRunningWorker: true,
        forceExpandForSearch: false,
        filterWorkersOnly: false,
      }),
    ).toBe(true);
    expect(
      resolveBotNodeExpanded({
        explicitExpanded: false,
        isActiveBot: true,
        hasRunningWorker: true,
        forceExpandForSearch: false,
        filterWorkersOnly: true,
      }),
    ).toBe(false);
    expect(
      resolveBotNodeExpanded({
        explicitExpanded: false,
        isActiveBot: false,
        hasRunningWorker: false,
        forceExpandForSearch: true,
        filterWorkersOnly: false,
      }),
    ).toBe(true);
    expect(
      resolveBotNodeExpanded({
        isActiveBot: true,
        hasRunningWorker: false,
        forceExpandForSearch: false,
        filterWorkersOnly: false,
        hasExpandableChildren: false,
      }),
    ).toBe(false);
    expect(
      resolveBotNodeExpanded({
        isActiveBot: true,
        hasRunningWorker: false,
        forceExpandForSearch: false,
        filterWorkersOnly: false,
      }),
    ).toBe(true);
  });

  it("computes hasBotExpandableSubtree and hasExpandableChildren accurately", () => {
    const idleArt = makeMember({
      id: "pm-art",
      memberId: "m-art",
      slug: "art",
      displayName: "Art",
      title: "美术",
    });

    expect(hasBotExpandableSubtree({ isSupervisor: true, sessions: [], workers: [] })).toBe(true);
    expect(
      hasBotExpandableSubtree({
        isSupervisor: false,
        sessions: [makeThread({ id: "dm-1" })],
        workers: [],
      }),
    ).toBe(true);
    expect(
      hasBotExpandableSubtree({
        isSupervisor: false,
        sessions: [],
        workers: [
          {
            id: "w-1",
            title: "worker",
            roleLabel: "程序",
            status: "done",
            executionPhase: "completed",
            isRunning: false,
            isPreparing: false,
            isQueued: false,
            isWaitingAuth: false,
            isWaitingApproval: false,
            isRetrying: false,
            liveSummary: "",
            activityTimestamp: NOW,
            parentBotKey: idleArt.memberId,
            attributedExplicitly: true,
          },
        ],
      }),
    ).toBe(true);
    expect(hasBotExpandableSubtree({ isSupervisor: false, sessions: [], workers: [] })).toBe(false);

    const model = buildChatSidebarModel({
      members: [DIRECTOR, KIRO, idleArt, OWNER],
      threads: [
        makeThread({ id: "home-1", kind: "home", title: "总控" }),
        makeThread({ id: "dm-kiro", kind: "dm", title: "逻辑排查", participants: ["m-owner", "m-kiro"] }),
      ],
      jobs: [],
      currentMemberId: "m-owner",
      currentUserId: "u-owner",
      now: NOW,
    });

    const byKey = Object.fromEntries(model.botNodes.map((n) => [n.botKey, n]));
    expect(byKey[DIRECTOR.memberId]?.hasExpandableChildren).toBe(true);
    expect(byKey[KIRO.memberId]?.hasExpandableChildren).toBe(true);
    expect(byKey[idleArt.memberId]?.hasExpandableChildren).toBe(false);
  });

  it("never counts terminal merged/done/canceled/failed workers with stale active telemetry as running", () => {
    const staleTelemetry = (phase: "waiting_model" | "executing" | "creating_session") => ({
      phase,
      phaseStartedAt: NOW - 60_000,
      startedAt: NOW - 60_000,
      elapsedMs: 60_000,
      workerId: "w-stale",
      workerName: null,
      assigneeDisplay: null,
      executorId: "codex",
      modelId: "gpt-5",
      modelEffort: null,
      effectiveModelLabel: "gpt-5",
      degradedFrom: null,
      workspaceMode: "sparse_worktree" as const,
      workspacePath: null,
      branchName: null,
      checkoutProgress: null,
      lastActivityAt: NOW - 5_000,
      lastActivitySummary: null,
      waitingReason: null,
      errorCategory: null,
      errorSummary: null,
      recoveryActions: [],
      nextRetryAt: null,
      attemptNo: 1,
      maxAttempts: 3,
      updatedAt: NOW - 5_000,
    });

    const jobs: WorkerJobLike[] = [
      makeJob({
        id: "tkt-merged-stale",
        status: "done",
        ticketStatus: "merged",
        ownerMemberId: DIRECTOR.memberId,
        telemetry: staleTelemetry("waiting_model"),
      }),
      makeJob({
        id: "tkt-done-stale",
        status: "done",
        ownerMemberId: DIRECTOR.memberId,
        telemetry: staleTelemetry("executing"),
      }),
      makeJob({
        id: "tkt-canceled-stale",
        status: "cancelled",
        ticketStatus: "canceled",
        ownerMemberId: DIRECTOR.memberId,
        telemetry: staleTelemetry("creating_session"),
      }),
      makeJob({
        id: "tkt-failed-stale",
        status: "failed",
        ticketStatus: "failed",
        ownerMemberId: DIRECTOR.memberId,
        telemetry: staleTelemetry("waiting_model"),
      }),
    ];

    const grouped = groupWorkersByParentBot({
      jobs,
      bots: [DIRECTOR],
      supervisorKey: DIRECTOR.memberId,
    });
    const byId = Object.fromEntries(grouped.allWorkers.map((w) => [w.id, w]));
    expect(byId["tkt-merged-stale"]?.isRunning).toBe(false);
    expect(byId["tkt-merged-stale"]?.executionPhase).toBe("completed");
    expect(byId["tkt-done-stale"]?.isRunning).toBe(false);
    expect(byId["tkt-done-stale"]?.executionPhase).toBe("completed");
    expect(byId["tkt-canceled-stale"]?.isRunning).toBe(false);
    expect(byId["tkt-canceled-stale"]?.executionPhase).toBe("canceled");
    expect(byId["tkt-failed-stale"]?.isRunning).toBe(false);
    expect(byId["tkt-failed-stale"]?.executionPhase).toBe("failed");

    const model = buildChatSidebarModel({
      members: [DIRECTOR, OWNER],
      threads: [makeThread({ id: "home-1", kind: "home", title: "总控" })],
      jobs,
      currentMemberId: OWNER.memberId,
      currentUserId: OWNER.userId,
      now: NOW,
    });
    expect(model.totalRunningWorkers).toBe(0);
    expect(model.botNodes.find((n) => n.botKey === DIRECTOR.memberId)?.runningWorkerCount).toBe(0);
  });
});

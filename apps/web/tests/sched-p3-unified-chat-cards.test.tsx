import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_MODEL_FALLBACK_POLICY,
  type DirectorDailyDigest,
  type OrgMessage,
  type OrgProjectPermissionsMap,
  type Project,
  type ProjectOrgMember,
  type SupervisorMission,
  type User,
} from "@gamestudio/protocol";
import { api } from "../src/lib/api";
import type { OrgThreadV3 } from "../src/lib/api-v3/threads";
import { RightDockActionsContext } from "../src/lib/right-dock";
import { StudioContext, type StudioContextValue } from "../src/lib/store";
import { OrgMessageCard } from "../src/components/v3/comm/OrgMessageCard";
import { GroupChatView, type GroupChatThread } from "../src/components/v3/comm/GroupChatView";
import { MemberChatView } from "../src/components/v3/comm/MemberChatView";
import {
  SupervisorBriefCard,
  hasSupervisorBriefEvents,
} from "../src/components/v3/comm/SupervisorBriefCard";
import { SupervisorReportView } from "../src/components/v3/comm/SupervisorReportView";
import { DispatchSettingsSection } from "../src/components/settings/sections/DispatchSettingsSection";
import { ProjectRuntimePolicySection } from "../src/components/settings/sections/ProjectRuntimePolicySection";
import {
  getStudioSelectOptionValues,
  selectStudioOption,
} from "./helpers/select-helper";

const NOW = 1_767_000_000_000;

const PERMS: OrgProjectPermissionsMap = {
  message: true,
  edit_items: true,
  claim: true,
  plan_schedule: true,
  manage_timeline: true,
  assign: true,
  dispatch: true,
  approve_merge: true,
  approve_gate: true,
  manage_org: true,
  edit_charter: true,
  memory_review: true,
  memory_admin: true,
  budget: true,
  template_manage: true,
  template_use: true,
  create_group: true,
};

const TEST_USER: User = {
  id: "u-owner",
  username: "producer",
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

const PROJECT_A: Project = {
  id: "p-1",
  name: "星际幸存者",
  slug: "star-survivor",
  description: "",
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

const PROJECT_B: Project = {
  ...PROJECT_A,
  id: "p-2",
  name: "雾岛回响",
  slug: "mist-island",
};

const DIRECTOR: ProjectOrgMember = {
  id: "pm-dir",
  projectId: "p-1",
  memberId: "m-dir",
  kind: "bot",
  slug: "director",
  displayName: "星领",
  userId: null,
  orgRole: "director",
  title: "项目主管",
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
  joinedAt: NOW - 10_000,
};

const DEV_MEMBER: ProjectOrgMember = {
  ...DIRECTOR,
  id: "pm-dev",
  memberId: "m-dev",
  slug: "dev-zhou",
  displayName: "周程序",
  orgRole: "member",
  title: "主程序",
  avatar: { presetId: "b02" },
};

const MEMBERS: ProjectOrgMember[] = [DIRECTOR, DEV_MEMBER];

const EMPTY_DIGEST: DirectorDailyDigest = {
  projectId: "p-1",
  dateKey: "2026-12-29",
  generatedAt: NOW,
  windowHours: 24,
  directorMemberId: "m-dir",
  directorName: "星领",
  needsYou: [],
  completed: [],
  risksAndBlocked: [],
  inProgressCount: 0,
  slowestInProgress: null,
  budgetSummary: { dailyBudgetUsd: null, ticketsDispatchedInWindow: 0 },
  markdownSummary: "",
};

function makeMessage(overrides: Partial<OrgMessage> & { id: string }): OrgMessage {
  return {
    projectId: "p-1",
    threadId: "th-1",
    msgType: "report",
    authorMemberId: "m-dir",
    authorUserId: null,
    authorDisplayName: "星领",
    authorKind: "bot",
    replyToMessageId: null,
    workItemId: null,
    subject: "",
    bodyMd: "",
    payload: {},
    hopCount: 0,
    idempotencyKey: null,
    version: 1,
    createdAt: NOW,
    ...overrides,
  };
}

function makeMission(overrides: Partial<SupervisorMission> = {}): SupervisorMission {
  return {
    id: "mis-1",
    projectId: "p-1",
    scopeKind: "project",
    originThreadId: "dm-1",
    originMessageId: "msg-0",
    ownerMemberId: "m-dev",
    requestedByUserId: "u-owner",
    title: "战斗手感调优",
    originalRequestText: "优化打击感与受击反馈",
    status: "in_progress",
    delegationMode: "smart",
    summaryCadence: "batch_closure",
    tokenEconomyMode: "balanced",
    summaryEmittedAt: null,
    summaryMessageId: null,
    totalCoordTokens: 2400,
    totalWorkerTokens: 9600,
    totalCachedTokens: 3000,
    totalCostUsd: 0.184,
    createdAt: NOW - 60_000,
    updatedAt: NOW - 5_000,
    completedAt: null,
    ...overrides,
  };
}

function makeThread(overrides: Partial<GroupChatThread> = {}): GroupChatThread {
  return {
    id: "grp-1",
    projectId: "p-1",
    kind: "channel",
    title: "核心协作群",
    description: "日常协作讨论",
    settings: { mentionOnly: true },
    ownerMemberId: "m-dir",
    workItemId: null,
    isPrivate: false,
    participants: ["m-dir", "m-dev"],
    version: 1,
    createdByMemberId: "m-dir",
    archivedAt: null,
    createdAt: NOW - 60_000,
    updatedAt: NOW - 10_000,
    ...overrides,
  };
}

function makeDockActions() {
  return {
    openRightDockPane: vi.fn(),
    activateRightDockTab: vi.fn(),
    closeRightDockTab: vi.fn(),
    closeRightDock: vi.fn(),
    openExternalLink: vi.fn(),
  };
}

function makeStudioContext(overrides: Partial<StudioContextValue> = {}): StudioContextValue {
  return {
    authStatus: "authenticated",
    user: TEST_USER,
    currentMemberId: "m-owner",
    producerMemberId: "m-owner",
    projects: [PROJECT_A, PROJECT_B],
    selectedProjectId: PROJECT_A.id,
    activeTab: "settings",
    projectViewMode: "comm",
    members: [],
    skills: [],
    sendShortcut: "enter",
    loadingData: false,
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
      updatedAt: NOW,
    },
    orgMessagesVersionByProject: {},
    orgTurnsVersionByProject: {},
    can: () => true,
    setStudioSettingsSnapshot: vi.fn(),
    refreshRuntimeAndDispatch: vi.fn().mockResolvedValue(undefined),
    openProjectView: vi.fn(),
    ...overrides,
  } as unknown as StudioContextValue;
}

function jsonRes(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function makeRuntimeConfig(
  projectId: string,
  overrides: Partial<{
    tokenEconomyMode: "balanced" | "ultra_lean" | "quality_first";
    delegationMode: "smart" | "team_first" | "direct_agents";
    autoGroupMode: "allow_project_auto" | "propose_first" | "manual_only";
    summaryCadence: "batch_closure" | "per_ticket" | "on_demand";
  }> = {},
) {
  const tokenEconomyMode = overrides.tokenEconomyMode ?? "balanced";
  const delegationMode = overrides.delegationMode ?? "smart";
  const autoGroupMode = overrides.autoGroupMode ?? "allow_project_auto";
  const summaryCadence = overrides.summaryCadence ?? "batch_closure";
  return {
    projectId,
    tokenEconomyMode,
    delegationMode,
    autoGroupMode,
    summaryCadence,
    overrides: {
      projectId,
      tokenEconomyMode,
      delegationMode,
      autoGroupMode,
      summaryCadence,
      updatedAt: NOW,
    },
    policy: {
      mode: tokenEconomyMode,
      maxGroupMessagesPerDynamicGroup: 8,
      maxGroupTurnsPerMember: 2,
      passByReferenceMaxSummaryChars: 300,
      warmSessionMaxIdleMs: 900_000,
      warmSessionRotationTurns: 10,
      warmSessionPoolMaxEntries: 8,
      coordinationDefaultTier: "economy" as const,
      complexDecisionTier: "standard" as const,
      simpleSingleAgentSkipLlmSummary: true,
      ledgerCharBudgets: { constraints: 3000, stateDigest: 2000, repoMap: 1500 },
      recentThreadWindowMessages: 20,
      residentIdleHibernateMs: 3_600_000,
      residentCompactThresholdRatio: 0.55,
      workerReviewGraceMs: 300_000,
      failedWorktreeRetentionMs: 86_400_000,
    },
    updatedAt: NOW,
  };
}

describe("Phase 3 (2/3) unified chat cards, dynamic groups, brief progress & runtime policy", () => {
  beforeEach(() => {
    window.localStorage.clear();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  describe("1. api.ts 9 new methods", () => {
    it("routes all 9 new member-agent, dynamic-group, mission, and runtime-config API methods accurately", async () => {
      const calls: Array<{ url: string; method: string; body: unknown }> = [];
      vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
        const url = typeof input === "string" ? input : input.toString();
        const method = (init?.method ?? "GET").toUpperCase();
        const body = init?.body ? JSON.parse(String(init.body)) : undefined;
        calls.push({ url, method, body });
        return jsonRes({ ok: true });
      });

      await api.listMemberAgents("p-1", "m-1", {
        status: "running",
        missionId: "mis-1",
        includeArchived: true,
      });
      await api.spawnMemberAgents("p-1", "m-1", {
        title: "Sub",
        mandate: "Do work",
        missionId: "mis-1",
      });
      await api.createDynamicGroup("p-1", {
        title: "对齐群",
        participantMemberIds: ["m-1", "m-2"],
        missionId: "mis-1",
      });
      await api.concludeDynamicGroup("p-1", "th-1", {
        summaryMd: "达成一致",
        archive: true,
      });
      await api.listProjectMissions("p-1", {
        status: "in_progress",
        ownerMemberId: "m-dir",
        limit: 10,
      });
      await api.getProjectMission("p-1", "mis-1");
      await api.createProjectMission("p-1", {
        title: "战斗重构",
        originalRequestText: "优化手感",
      });
      await api.getProjectRuntimeConfig("p-1");
      await api.updateProjectRuntimeConfig("p-1", {
        tokenEconomyMode: "ultra_lean",
        delegationMode: "team_first",
      });

      expect(calls).toEqual([
        {
          url: "/api/projects/p-1/members/m-1/agents?status=running&missionId=mis-1&includeArchived=true",
          method: "GET",
          body: undefined,
        },
        {
          url: "/api/projects/p-1/members/m-1/agents",
          method: "POST",
          body: { title: "Sub", mandate: "Do work", missionId: "mis-1" },
        },
        {
          url: "/api/projects/p-1/org/groups/dynamic",
          method: "POST",
          body: {
            title: "对齐群",
            participantMemberIds: ["m-1", "m-2"],
            missionId: "mis-1",
          },
        },
        {
          url: "/api/projects/p-1/org/threads/th-1/conclude",
          method: "POST",
          body: { summaryMd: "达成一致", archive: true },
        },
        {
          url: "/api/projects/p-1/org/missions?status=in_progress&ownerMemberId=m-dir&limit=10",
          method: "GET",
          body: undefined,
        },
        {
          url: "/api/projects/p-1/org/missions/mis-1",
          method: "GET",
          body: undefined,
        },
        {
          url: "/api/projects/p-1/org/missions",
          method: "POST",
          body: { title: "战斗重构", originalRequestText: "优化手感" },
        },
        {
          url: "/api/projects/p-1/org/runtime-config",
          method: "GET",
          body: undefined,
        },
        {
          url: "/api/projects/p-1/org/runtime-config",
          method: "PATCH",
          body: {
            tokenEconomyMode: "ultra_lean",
            delegationMode: "team_first",
          },
        },
      ]);
    });
  });

  describe("2. OrgMessageCard unified rich cards", () => {
    it("returns null for plain messages without payload or workItemId", () => {
      const plain = makeMessage({ id: "m-plain", bodyMd: "纯文本消息", payload: {} });
      const { container } = render(<OrgMessageCard projectId="p-1" message={plain} />);
      expect(container.innerHTML).toBe("");
    });

    it("renders mission_summary & outcome_card with report links and conditional usage micro-badge", () => {
      const onOpenReport = vi.fn();
      const dock = makeDockActions();

      const msgWithUsage = makeMessage({
        id: "m-sum-1",
        payload: {
          cardKind: "mission_summary",
          title: "战斗手感批次交付",
          summary: "两张子工单已通过验收并合入。",
          status: "completed",
          reportTaskId: "task-101",
          totalCoordTokens: 2400,
          totalWorkerTokens: 12000,
          totalCostUsd: 0.25,
        },
      });
      const msgOutcomeNoUsage = makeMessage({
        id: "m-out-1",
        payload: {
          kind: "outcome_card",
          title: "音效替换完成",
          summary: "无用量字段时不显示费用微标。",
          reports: [{ taskId: "task-202", title: "音效报告" }],
        },
      });

      render(
        <RightDockActionsContext.Provider value={dock}>
          <OrgMessageCard
            projectId="p-1"
            message={msgWithUsage}
            onOpenReport={onOpenReport}
          />
          <OrgMessageCard projectId="p-1" message={msgOutcomeNoUsage} />
        </RightDockActionsContext.Provider>,
      );

      const sumCard = screen.getByTestId("org-msg-mission-summary-m-sum-1");
      expect(sumCard).toHaveTextContent("战斗手感批次交付");
      expect(sumCard).toHaveTextContent("两张子工单已通过验收并合入。");
      expect(screen.getByTestId("org-msg-mission-usage-m-sum-1")).toHaveTextContent("2.4k");
      expect(screen.getByTestId("org-msg-mission-usage-m-sum-1")).toHaveTextContent("12k");
      expect(screen.getByTestId("org-msg-mission-usage-m-sum-1")).toHaveTextContent("$0.25");
      // Should not duplicate legacy report card below mission summary
      expect(screen.queryByTestId("org-msg-report-card-m-sum-1")).toBeNull();

      fireEvent.click(screen.getByTestId("org-msg-mission-report-link-m-sum-1-0"));
      expect(onOpenReport).toHaveBeenCalledWith("task-101");

      expect(screen.getByTestId("org-msg-mission-summary-m-out-1")).toHaveTextContent("音效替换完成");
      expect(screen.queryByTestId("org-msg-mission-usage-m-out-1")).toBeNull();
      fireEvent.click(screen.getByTestId("org-msg-mission-report-link-m-out-1-0"));
      expect(dock.openRightDockPane).toHaveBeenCalledWith({
        kind: "task_report",
        payload: { projectId: "p-1", taskId: "task-202" },
      });
    });

    it("renders progress_capsule with batch/completion counts and opens agent session on click", () => {
      const onOpenAgentSession = vi.fn();
      const capsule = makeMessage({
        id: "m-cap-1",
        payload: {
          cardKind: "progress_capsule",
          title: "并行推进中",
          batchCount: 2,
          completedCount: 1,
          totalCount: 3,
          items: [
            { jobId: "job-a", title: "打击感调优", roleLabel: "程序", status: "completed" },
            { jobId: "job-b", title: "受击 VFX", roleLabel: "特效", status: "running" },
          ],
        },
      });

      render(
        <OrgMessageCard
          projectId="p-1"
          message={capsule}
          onOpenAgentSession={onOpenAgentSession}
        />,
      );

      const card = screen.getByTestId("org-msg-progress-capsule-m-cap-1");
      expect(card).toHaveTextContent("2 批次");
      expect(card).toHaveTextContent("1/3");

      fireEvent.click(screen.getByTestId("org-msg-progress-item-m-cap-1-job-b"));
      expect(onOpenAgentSession).toHaveBeenCalledWith("job-b");
    });

    it("renders decision_card interactive options and read-only resolved/superseded states", async () => {
      const onResolveDecision = vi.fn().mockResolvedValue(undefined);
      const pending = makeMessage({
        id: "m-dec-1",
        msgType: "decision",
        payload: {
          cardKind: "decision_card",
          decisionId: "dec-1",
          title: "是否启用新受击顿帧方案",
          rationale: "盲审认为打击反馈提升明显，但需要 1 次额外回归。",
          status: "pending_decision",
          options: [
            { id: "adopt", label: "采纳方案", tone: "primary" },
            { id: "defer", label: "暂缓", tone: "secondary" },
          ],
        },
      });
      const resolved = makeMessage({
        id: "m-dec-2",
        msgType: "decision",
        payload: {
          kind: "decision_card",
          title: "字体授权确认",
          status: "resolved",
          selectedChoice: "自宿主开源字体",
          options: [{ id: "ok", label: "重新选择" }],
        },
      });
      const superseded = makeMessage({
        id: "m-dec-3",
        msgType: "decision",
        payload: {
          kind: "decision_card",
          title: "旧版渲染提案",
          status: "superseded",
          supersededReason: "已由新方案替代",
          options: [{ id: "ok", label: "确认" }],
        },
      });

      render(
        <>
          <OrgMessageCard
            projectId="p-1"
            message={pending}
            onResolveDecision={onResolveDecision}
          />
          <OrgMessageCard projectId="p-1" message={resolved} />
          <OrgMessageCard projectId="p-1" message={superseded} />
        </>,
      );

      expect(screen.getByTestId("org-msg-decision-card-m-dec-1")).toHaveTextContent(
        "盲审认为打击反馈提升明显",
      );
      fireEvent.click(screen.getByTestId("org-msg-decision-opt-m-dec-1-adopt"));
      await waitFor(() =>
        expect(onResolveDecision).toHaveBeenCalledWith(
          expect.objectContaining({
            messageId: "m-dec-1",
            decisionId: "dec-1",
            choice: "adopt",
            label: "采纳方案",
          }),
        ),
      );
      await waitFor(() =>
        expect(screen.getByTestId("org-msg-decision-card-m-dec-1")).toHaveTextContent("已决策"),
      );
      expect(screen.queryByTestId("org-msg-decision-opt-m-dec-1-adopt")).toBeNull();

      expect(screen.getByTestId("org-msg-decision-card-m-dec-2")).toHaveTextContent(
        "自宿主开源字体",
      );
      expect(screen.queryByTestId("org-msg-decision-opt-m-dec-2-ok")).toBeNull();

      expect(screen.getByTestId("org-msg-decision-card-m-dec-3")).toHaveTextContent(
        "已作废",
      );
      expect(screen.getByTestId("org-msg-decision-card-m-dec-3")).toHaveTextContent(
        "已由新方案替代",
      );
      expect(screen.queryByTestId("org-msg-decision-opt-m-dec-3-ok")).toBeNull();
    });

    it("renders explore_plan_card key points and opens detail via callback or right dock", () => {
      const onOpenExplorePlan = vi.fn();
      const dock = makeDockActions();
      const msg = makeMessage({
        id: "m-exp-1",
        payload: {
          cardKind: "explore_plan_card",
          planId: "plan-88",
          title: "背包系统重构探索结论",
          keyPoints: ["拆分纯逻辑与渲染层", "保留旧存档向后兼容"],
        },
      });

      const { rerender } = render(
        <RightDockActionsContext.Provider value={dock}>
          <OrgMessageCard
            projectId="p-1"
            message={msg}
            onOpenExplorePlan={onOpenExplorePlan}
          />
        </RightDockActionsContext.Provider>,
      );

      const card = screen.getByTestId("org-msg-explore-plan-m-exp-1");
      expect(card).toHaveTextContent("背包系统重构探索结论");
      expect(card).toHaveTextContent("拆分纯逻辑与渲染层");
      expect(card).toHaveTextContent("保留旧存档向后兼容");

      fireEvent.click(screen.getByTestId("org-msg-explore-open-m-exp-1"));
      expect(onOpenExplorePlan).toHaveBeenCalledWith("plan-88");

      rerender(
        <RightDockActionsContext.Provider value={dock}>
          <OrgMessageCard projectId="p-1" message={msg} />
        </RightDockActionsContext.Provider>,
      );
      fireEvent.click(screen.getByTestId("org-msg-explore-open-m-exp-1"));
      expect(dock.openRightDockPane).toHaveBeenCalledWith({
        kind: "creative_plan",
        payload: { projectId: "p-1", planId: "plan-88" },
      });
    });

    it("renders and interacts accurately with exact P3-1 persisted payload_json shapes for all 5 cards", async () => {
      const onOpenAgentSession = vi.fn();
      const onOpenExplorePlan = vi.fn();
      const onOpenReport = vi.fn();
      const resolveSpy = vi
        .spyOn(api, "resolveDispatchDecision")
        .mockResolvedValue({ ok: true } as never);

      // 1. progress_capsule (P3-1 projections.ts)
      const p3Capsule = makeMessage({
        id: "p3-cap-1",
        msgType: "status",
        subject: "执行进度：1/2 已完成",
        bodyMd: "执行进度：1/2 已完成",
        payload: {
          cardKind: "progress_capsule",
          cardStatus: "blocked",
          doneCount: 1,
          totalCount: 2,
          batchId: "batch-p3-1",
          capsuleMessageId: "dmsg-cap-1",
          jobs: [
            {
              id: "tkt-job-1",
              taskTitle: "主城光照烘焙",
              roleLabel: "TA",
              status: "done",
              ticketStatus: "merged",
            },
            {
              id: "tkt-job-2",
              taskTitle: "技能图标合图",
              roleLabel: "美术",
              status: "blocked",
              ticketStatus: "waiting_human",
            },
          ],
        },
      });

      // 2. decision_card (pending -> default API uses sourceDispatchMessageId; superseded; resolved w/ opt_1 label)
      const p3DecisionPending = makeMessage({
        id: "p3-dec-pending",
        msgType: "decision",
        subject: "总控需要你的确认",
        bodyMd: "请选择战斗镜头震动幅度",
        payload: {
          cardKind: "decision_card",
          cardStatus: "pending_decision",
          sourceDispatchMessageId: "dmsg-real-77",
          title: "总控需要你的确认",
          question: "请选择战斗镜头震动幅度",
          options: [
            { id: "opt_1", label: "轻微震动" },
            { id: "opt_2", label: "强烈震动" },
          ],
        },
      });
      const p3DecisionSuperseded = makeMessage({
        id: "p3-dec-sup",
        msgType: "decision",
        payload: {
          cardKind: "decision_card",
          cardStatus: "superseded",
          title: "旧版镜头确认",
          question: "已作废问题",
          options: [{ id: "opt_1", label: "确认" }],
        },
      });
      const p3DecisionResolved = makeMessage({
        id: "p3-dec-res",
        msgType: "decision",
        payload: {
          cardKind: "decision_card",
          cardStatus: "resolved",
          title: "血条配色确认",
          question: "请选择血条配色",
          decisionChoice: "opt_1",
          resolvedAt: NOW - 2_000,
          options: [
            { id: "opt_1", label: "高对比红绿" },
            { id: "opt_2", label: "低饱和暗金" },
          ],
        },
      });

      // 3. explore_plan_card (planId/title/excerpt/change inside creativeReportCard only)
      const p3Explore = makeMessage({
        id: "p3-exp-1",
        msgType: "report",
        subject: "",
        bodyMd: "正在整理创意报告",
        payload: {
          cardKind: "explore_plan_card",
          cardStatus: "drafting",
          exploreTurn: true,
          creativeReportCard: {
            planId: "plan-cr-9",
            title: "肉鸽词条构筑方案",
            status: "drafting",
            revision: 3,
            revising: true,
            summaryExcerpt: "三系词条互斥叠加，保证单局成型节奏。",
            latestChangeSummary: "补充第 2 章保底刷新权重",
            taskCount: 4,
            openQuestionCount: 2,
            expandedTicketIds: ["t-1", "t-2"],
          },
        },
      });

      // 4. outcome_card (P3-1 projections.ts)
      const p3Outcome = makeMessage({
        id: "p3-out-1",
        msgType: "report",
        subject: "战斗 HUD 已完成",
        bodyMd: "战斗 HUD 已合入主干。",
        payload: {
          cardKind: "outcome_card",
          ticketId: "tkt-hud-1",
          title: "战斗 HUD 已完成",
          detailMd: "已完成血条渲染与受击闪白验证。",
          cardStatus: "merged",
          capsuleMessageId: "dmsg-cap-hud",
        },
      });

      // 5. mission_summary (both explicit cardKind and legacy Phase 2 row without cardKind)
      const p3SummaryExplicit = makeMessage({
        id: "p3-sum-exp",
        msgType: "report",
        subject: "任务交付汇总 · 战斗重构",
        bodyMd: "全部子工单已结项。",
        payload: {
          cardKind: "mission_summary",
          missionId: "mis-p3-1",
          skippedLlm: true,
          hasAnomalies: true,
        },
      });
      const p3SummaryLegacy = makeMessage({
        id: "p3-sum-leg",
        msgType: "report",
        subject: "根任务收口汇报 · mis-p2-9",
        bodyMd: "Phase 2 兼容汇总正文。",
        payload: {
          missionId: "mis-p2-9",
          botTurnId: "turn-99",
          skippedLlm: false,
        },
      });

      render(
        <RightDockActionsContext.Provider value={makeDockActions()}>
          <OrgMessageCard
            projectId="p-1"
            message={p3Capsule}
            onOpenAgentSession={onOpenAgentSession}
          />
          <OrgMessageCard projectId="p-1" message={p3DecisionPending} />
          <OrgMessageCard projectId="p-1" message={p3DecisionSuperseded} />
          <OrgMessageCard projectId="p-1" message={p3DecisionResolved} />
          <OrgMessageCard
            projectId="p-1"
            message={p3Explore}
            onOpenExplorePlan={onOpenExplorePlan}
          />
          <OrgMessageCard
            projectId="p-1"
            message={p3Outcome}
            onOpenReport={onOpenReport}
          />
          <OrgMessageCard projectId="p-1" message={p3SummaryExplicit} />
          <OrgMessageCard projectId="p-1" message={p3SummaryLegacy} />
        </RightDockActionsContext.Provider>,
      );

      // Assert progress_capsule
      const capEl = screen.getByTestId("org-msg-progress-capsule-p3-cap-1");
      expect(capEl).toHaveAttribute("data-card-status", "blocked");
      expect(capEl).toHaveTextContent("1/2");
      expect(capEl).toHaveTextContent("阻塞中");
      expect(capEl).toHaveTextContent("主城光照烘焙");
      expect(capEl).toHaveTextContent("技能图标合图");
      fireEvent.click(screen.getByTestId("org-msg-progress-item-p3-cap-1-tkt-job-2"));
      expect(onOpenAgentSession).toHaveBeenCalledWith("tkt-job-2");

      // Assert decision_card pending uses sourceDispatchMessageId
      fireEvent.click(screen.getByTestId("org-msg-decision-opt-p3-dec-pending-opt_1"));
      await waitFor(() =>
        expect(resolveSpy).toHaveBeenCalledWith("p-1", "dmsg-real-77", "opt_1"),
      );

      // Assert decision_card superseded & resolved via cardStatus / resolvedAt / matched option label
      const supEl = screen.getByTestId("org-msg-decision-card-p3-dec-sup");
      expect(supEl).toHaveAttribute("data-decision-status", "superseded");
      expect(supEl).toHaveTextContent("已作废");
      expect(screen.queryByTestId("org-msg-decision-opt-p3-dec-sup-opt_1")).toBeNull();

      const resEl = screen.getByTestId("org-msg-decision-card-p3-dec-res");
      expect(resEl).toHaveAttribute("data-decision-status", "resolved");
      expect(resEl).toHaveTextContent("已决策：高对比红绿");
      expect(screen.queryByTestId("org-msg-decision-opt-p3-dec-res-opt_1")).toBeNull();

      // Assert explore_plan_card reads nested creativeReportCard
      const expEl = screen.getByTestId("org-msg-explore-plan-p3-exp-1");
      expect(expEl).toHaveTextContent("肉鸽词条构筑方案");
      expect(expEl).toHaveTextContent("v3");
      expect(expEl).toHaveTextContent("整理中");
      expect(expEl).toHaveTextContent("4 项任务");
      expect(expEl).toHaveTextContent("2 个待确认");
      expect(expEl).toHaveTextContent("已转 2 个工单");
      expect(expEl).toHaveTextContent("三系词条互斥叠加，保证单局成型节奏。");
      expect(expEl).toHaveTextContent("最近更新：补充第 2 章保底刷新权重");
      fireEvent.click(screen.getByTestId("org-msg-explore-open-p3-exp-1"));
      expect(onOpenExplorePlan).toHaveBeenCalledWith("plan-cr-9");

      // Assert outcome_card reads detailMd, cardStatus merged, capsuleMessageId, and links ticketId
      const outEl = screen.getByTestId("org-msg-mission-summary-p3-out-1");
      expect(outEl).toHaveAttribute("data-capsule-message-id", "dmsg-cap-hud");
      expect(outEl).toHaveTextContent("战斗 HUD 已完成");
      expect(outEl).toHaveTextContent("已合入");
      expect(outEl).toHaveTextContent("已完成血条渲染与受击闪白验证。");
      fireEvent.click(screen.getByTestId("org-msg-mission-report-link-p3-out-1-0"));
      expect(onOpenReport).toHaveBeenCalledWith("tkt-hud-1");

      // Assert mission_summary explicit and legacy Phase 2 fallback
      const sumExpEl = screen.getByTestId("org-msg-mission-summary-p3-sum-exp");
      expect(sumExpEl).toHaveAttribute("data-mission-id", "mis-p3-1");
      expect(sumExpEl).toHaveTextContent("含异常");
      expect(sumExpEl).toHaveTextContent("零 LLM 快收口");
      const sumLegEl = screen.getByTestId("org-msg-mission-summary-p3-sum-leg");
      expect(sumLegEl).toHaveAttribute("data-mission-id", "mis-p2-9");
      expect(sumLegEl).toHaveTextContent("根任务收口汇报 · mis-p2-9");
    });
  });

  describe("3. GroupChatView dynamic group lifecycle", () => {
    it("adds zero dynamic chrome for permanent groups", async () => {
      const normal = makeThread({ id: "grp-normal" });
      vi.spyOn(api, "listOrgThreadMessages").mockResolvedValue({
        thread: normal,
        messages: [],
      });

      render(
        <RightDockActionsContext.Provider value={makeDockActions()}>
          <GroupChatView projectId="p-1" thread={normal} members={MEMBERS} />
        </RightDockActionsContext.Provider>,
      );

      await waitFor(() => expect(screen.getByTestId("group-chat-view")).toBeInTheDocument());
      expect(screen.queryByTestId("group-dynamic-banner")).toBeNull();
      expect(screen.queryByTestId("group-conclude-trigger")).toBeNull();
      expect(screen.getByTestId("group-chat-input")).not.toBeDisabled();
    });

    it("shows dynamic count pill, concludes via fixed-height dialog, archives, and disables input", async () => {
      const activeDynamic = makeThread({
        id: "grp-dyn-1",
        title: "受击对齐讨论",
        isDynamicGroup: true,
        groupStatus: "active",
        groupMaxMessages: 8,
        missionId: "mis-1",
      });
      const concludedDynamic = makeThread({
        ...activeDynamic,
        groupStatus: "archived",
        archivedAt: NOW,
        concludedAt: NOW,
      });
      const messages = [
        makeMessage({ id: "dm-a", threadId: activeDynamic.id, bodyMd: "第一条讨论" }),
        makeMessage({
          id: "dm-b",
          threadId: activeDynamic.id,
          authorMemberId: "m-dev",
          bodyMd: "第二条讨论",
        }),
      ];

      vi.spyOn(api, "listOrgThreadMessages").mockResolvedValue({
        thread: activeDynamic,
        messages,
      });
      const concludeSpy = vi.spyOn(api, "concludeDynamicGroup").mockResolvedValue({
        thread: concludedDynamic,
        summaryMd: "统一采用 45ms 顿帧方案。",
        parentMessageId: "msg-parent",
        alreadyConcluded: false,
      });
      const onThreadUpdated = vi.fn();

      render(
        <RightDockActionsContext.Provider value={makeDockActions()}>
          <GroupChatView
            projectId="p-1"
            thread={activeDynamic}
            members={MEMBERS}
            onThreadUpdated={onThreadUpdated}
          />
        </RightDockActionsContext.Provider>,
      );

      await waitFor(() =>
        expect(screen.getByTestId("group-dynamic-status-pill")).toHaveTextContent(
          "动态讨论 · 2/8 条",
        ),
      );
      expect(screen.queryByTestId("group-conclude-trigger")).toBeInTheDocument();

      fireEvent.click(screen.getByTestId("group-conclude-trigger"));
      const dialog = await screen.findByTestId("group-conclude-dialog");
      expect(dialog.className).toContain("gs-modal-fixed-height");

      const textarea = screen.getByTestId("group-conclude-summary-input") as HTMLTextAreaElement;
      expect(textarea.maxLength).toBe(300);
      fireEvent.change(textarea, { target: { value: "统一采用 45ms 顿帧方案。" } });
      fireEvent.click(screen.getByTestId("group-conclude-submit-btn"));

      await waitFor(() =>
        expect(concludeSpy).toHaveBeenCalledWith("p-1", "grp-dyn-1", {
          summaryMd: "统一采用 45ms 顿帧方案。",
          archive: true,
          missionId: "mis-1",
        }),
      );
      await waitFor(() =>
        expect(screen.getByTestId("group-dynamic-status-pill")).toHaveTextContent("已归档结项"),
      );
      expect(onThreadUpdated).toHaveBeenCalledWith(concludedDynamic);
      expect(screen.queryByTestId("group-conclude-trigger")).toBeNull();
      expect(screen.getByTestId("group-chat-input")).toBeDisabled();
    });

    it("renders 已结项 and disables input for already-concluded non-archived dynamic group", async () => {
      const concluded = makeThread({
        id: "grp-dyn-2",
        isDynamicGroup: true,
        groupStatus: "concluded",
        archivedAt: null,
        concludedAt: NOW,
      });
      vi.spyOn(api, "listOrgThreadMessages").mockResolvedValue({
        thread: concluded,
        messages: [],
      });

      render(
        <RightDockActionsContext.Provider value={makeDockActions()}>
          <GroupChatView projectId="p-1" thread={concluded} members={MEMBERS} />
        </RightDockActionsContext.Provider>,
      );

      await waitFor(() =>
        expect(screen.getByTestId("group-dynamic-status-pill")).toHaveTextContent("已结项"),
      );
      expect(screen.queryByTestId("group-conclude-trigger")).toBeNull();
      expect(screen.getByTestId("group-chat-input")).toBeDisabled();
    });
  });

  describe("4. MemberChatView rich cards forwarding & mission token micro-badge", () => {
    it("forwards all rich-card callbacks, renders mission strip only when present, and preserves send payload", async () => {
      const onOpenReport = vi.fn();
      const onOpenAgentSession = vi.fn();
      const onOpenExplorePlan = vi.fn();
      const onResolveDecision = vi.fn().mockResolvedValue(undefined);
      const dmSession: OrgThreadV3 = {
        id: "dm-1",
        projectId: "p-1",
        kind: "dm",
        title: "与周程序对话",
        participants: ["m-owner", "m-dev"],
        ownerMemberId: "m-dev",
        workItemId: null,
        isPrivate: true,
        version: 1,
        createdByMemberId: "m-owner",
        createdAt: NOW,
        updatedAt: NOW,
      };
      const richMessages: OrgMessage[] = [
        makeMessage({
          id: "dm-sum",
          authorMemberId: "m-dev",
          payload: { cardKind: "mission_summary", title: "汇总", reportTaskId: "t-9" },
        }),
        makeMessage({
          id: "dm-cap",
          authorMemberId: "m-dev",
          payload: {
            cardKind: "progress_capsule",
            title: "批次",
            items: [{ jobId: "j-9", title: "子代理", status: "running" }],
          },
        }),
        makeMessage({
          id: "dm-exp",
          authorMemberId: "m-dev",
          payload: { cardKind: "explore_plan_card", planId: "pl-9", title: "方案" },
        }),
        makeMessage({
          id: "dm-dec",
          authorMemberId: "m-dev",
          payload: {
            cardKind: "decision_card",
            title: "确认项",
            status: "pending_decision",
            options: [{ id: "yes", label: "同意", tone: "primary" }],
          },
        }),
      ];

      vi.spyOn(api, "listOrgThreadMessages").mockResolvedValue({
        thread: dmSession,
        messages: richMessages,
      });
      const postSpy = vi.spyOn(api, "postOrgThreadMessage").mockResolvedValue({
        message: makeMessage({ id: "dm-sent", bodyMd: "你好" }),
        deliveries: [],
        deduplicated: false,
      });

      const { rerender } = render(
        <RightDockActionsContext.Provider value={makeDockActions()}>
          <MemberChatView
            projectId="p-1"
            member={DEV_MEMBER}
            sessions={[dmSession]}
            activeThreadId="dm-1"
            missions={[]}
            onOpenReport={onOpenReport}
            onOpenAgentSession={onOpenAgentSession}
            onOpenExplorePlan={onOpenExplorePlan}
            onResolveDecision={onResolveDecision}
          />
        </RightDockActionsContext.Provider>,
      );

      await waitFor(() =>
        expect(screen.getByTestId("org-msg-mission-summary-dm-sum")).toBeInTheDocument(),
      );
      expect(screen.queryByTestId("member-chat-mission-strip")).toBeNull();

      fireEvent.click(screen.getByTestId("org-msg-mission-report-link-dm-sum-0"));
      expect(onOpenReport).toHaveBeenCalledWith("t-9");

      fireEvent.click(screen.getByTestId("org-msg-progress-item-dm-cap-j-9"));
      expect(onOpenAgentSession).toHaveBeenCalledWith("j-9");

      fireEvent.click(screen.getByTestId("org-msg-explore-open-dm-exp"));
      expect(onOpenExplorePlan).toHaveBeenCalledWith("pl-9");

      fireEvent.click(screen.getByTestId("org-msg-decision-opt-dm-dec-yes"));
      await waitFor(() =>
        expect(onResolveDecision).toHaveBeenCalledWith(
          expect.objectContaining({ messageId: "dm-dec", choice: "yes" }),
        ),
      );

      // Re-render with active mission -> micro-badge appears
      rerender(
        <RightDockActionsContext.Provider value={makeDockActions()}>
          <MemberChatView
            projectId="p-1"
            member={DEV_MEMBER}
            sessions={[dmSession]}
            activeThreadId="dm-1"
            missions={[makeMission()]}
          />
        </RightDockActionsContext.Provider>,
      );

      // Item 128 Track 2: MemberChatView removes SupervisorMissionStrip even when active mission exists
      expect(screen.queryByTestId("member-chat-mission-strip")).toBeNull();

      // Send behavior stays clean for plain text
      fireEvent.change(screen.getByTestId("member-chat-input"), { target: { value: "收到" } });
      fireEvent.click(screen.getByTestId("member-chat-send-btn"));
      await waitFor(() =>
        expect(postSpy).toHaveBeenCalledWith("p-1", "dm-1", {
          msgType: "chat",
          subject: "",
          bodyMd: "收到",
        }),
      );
    });
  });

  describe("5. SupervisorBriefCard & SupervisorReportView mission progress", () => {
    it("stays completely quiet when idle or only canceled missions exist", () => {
      const canceled = makeMission({ status: "canceled" });
      expect(hasSupervisorBriefEvents(EMPTY_DIGEST, [], [])).toBe(false);
      expect(hasSupervisorBriefEvents(EMPTY_DIGEST, [], [canceled])).toBe(false);

      const { container } = render(
        <SupervisorBriefCard
          projectId="p-1"
          directorMember={DIRECTOR}
          initialDigest={EMPTY_DIGEST}
          needsYouItems={[]}
          missions={[canceled]}
        />,
      );
      expect(container.innerHTML).toBe("");
    });

    it("renders inline mission progress and coord/worker token + cache hit split inside SupervisorReportView", () => {
      const activeMission = makeMission({
        ownerMemberId: "m-dir",
        title: "关卡白盒联调",
        status: "in_progress",
        totalCoordTokens: 2000,
        totalWorkerTokens: 8000,
        totalCachedTokens: 4000,
        totalCostUsd: 0.12,
      });
      expect(hasSupervisorBriefEvents(EMPTY_DIGEST, [], [activeMission])).toBe(true);

      render(
        <RightDockActionsContext.Provider value={makeDockActions()}>
          <SupervisorReportView
            projectId="p-1"
            directorMember={DIRECTOR}
            initialDigest={EMPTY_DIGEST}
            needsYouItems={[]}
            missions={[activeMission]}
            chatSlot={<div>msg</div>}
          />
        </RightDockActionsContext.Provider>,
      );

      // Item 128 Track 2: SupervisorReportView removes inline SupervisorBriefCard
      expect(screen.queryByTestId("supervisor-brief-card")).toBeNull();

      // Standalone SupervisorBriefCard still renders inline mission progress & token split
      const standalone = render(
        <RightDockActionsContext.Provider value={makeDockActions()}>
          <SupervisorBriefCard
            projectId="p-1"
            directorMember={DIRECTOR}
            initialDigest={EMPTY_DIGEST}
            needsYouItems={[]}
            missions={[activeMission]}
          />
        </RightDockActionsContext.Provider>,
      );
      const card = within(standalone.container).getByTestId("supervisor-brief-card");
      expect(card).toHaveAttribute("data-brief-placement", "inline-message");
      expect(within(card).getByTestId("supervisor-brief-mission-summary")).toHaveTextContent(
        "关卡白盒联调",
      );
      const tokenEl = within(card).getByTestId("supervisor-brief-mission-tokens");
      expect(tokenEl).toHaveTextContent("协调 2k");
      expect(tokenEl).toHaveTextContent("执行 8k");
      expect(tokenEl).toHaveTextContent("缓存命中 40%");
      standalone.unmount();
    });
  });

  describe("6. ProjectRuntimePolicySection scheduling & economy settings", () => {
    it("loads runtime config, renders all 4 Owner-locked policy selectors and 12 options, and saves patches", async () => {
      const user = userEvent.setup();
      const getSpy = vi
        .spyOn(api, "getProjectRuntimeConfig")
        .mockResolvedValue({ runtimeConfig: makeRuntimeConfig("p-1") });
      const updateSpy = vi
        .spyOn(api, "updateProjectRuntimeConfig")
        .mockImplementation(async (projectId, patch) => ({
          runtimeConfig: makeRuntimeConfig(projectId, {
            tokenEconomyMode: patch.tokenEconomyMode ?? "balanced",
            delegationMode: patch.delegationMode ?? "smart",
            autoGroupMode: patch.autoGroupMode ?? "allow_project_auto",
            summaryCadence: patch.summaryCadence ?? "batch_closure",
          }),
        }));

      render(
        <StudioContext.Provider value={makeStudioContext()}>
          <ProjectRuntimePolicySection projectId="p-1" />
        </StudioContext.Provider>,
      );

      await waitFor(() => expect(getSpy).toHaveBeenCalledWith("p-1"));
      const section = screen.getByTestId("settings-scheduling-economy-card");
      expect(section).toHaveTextContent("调度与省流策略");
      expect(section).toHaveTextContent("分工模式");
      expect(section).toHaveTextContent("自动拉群");
      expect(section).toHaveTextContent("汇总时机");
      expect(section).toHaveTextContent("Token 省流档位");

      expect(
        await getStudioSelectOptionValues(user, screen.getByTestId("settings-runtime-delegation-mode")),
      ).toEqual(["smart", "team_first", "direct_agents"]);
      expect(
        await getStudioSelectOptionValues(user, screen.getByTestId("settings-runtime-auto-group-mode")),
      ).toEqual(["allow_project_auto", "propose_first", "manual_only"]);
      expect(
        await getStudioSelectOptionValues(user, screen.getByTestId("settings-runtime-summary-cadence")),
      ).toEqual(["batch_closure", "per_ticket", "on_demand"]);
      expect(
        await getStudioSelectOptionValues(user, screen.getByTestId("settings-runtime-token-economy-mode")),
      ).toEqual(["balanced", "ultra_lean", "quality_first"]);

      await selectStudioOption(
        user,
        screen.getByTestId("settings-runtime-delegation-mode"),
        "team_first",
      );
      await waitFor(() =>
        expect(updateSpy).toHaveBeenCalledWith("p-1", { delegationMode: "team_first" }),
      );

      await selectStudioOption(
        user,
        screen.getByTestId("settings-runtime-auto-group-mode"),
        "propose_first",
      );
      await waitFor(() =>
        expect(updateSpy).toHaveBeenCalledWith("p-1", { autoGroupMode: "propose_first" }),
      );

      await selectStudioOption(
        user,
        screen.getByTestId("settings-runtime-summary-cadence"),
        "per_ticket",
      );
      await waitFor(() =>
        expect(updateSpy).toHaveBeenCalledWith("p-1", { summaryCadence: "per_ticket" }),
      );

      await selectStudioOption(
        user,
        screen.getByTestId("settings-runtime-token-economy-mode"),
        "ultra_lean",
      );
      await waitFor(() =>
        expect(updateSpy).toHaveBeenCalledWith("p-1", { tokenEconomyMode: "ultra_lean" }),
      );
    });

    it("mounts inside DispatchSettingsSection", async () => {
      vi.spyOn(api, "getProjectRuntimeConfig").mockResolvedValue({
        runtimeConfig: makeRuntimeConfig("p-1"),
      });
      vi.spyOn(api, "listProjectOrgMembers").mockResolvedValue({ members: [] } as never);
      vi.spyOn(api, "listProjectAutomations").mockResolvedValue({ automations: [] });
      vi.spyOn(api, "getProjectOrgCosts").mockResolvedValue({
        projectId: "p-1",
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
      } as never);
      vi.spyOn(api, "listProjectBotTurns").mockResolvedValue({ turns: [], pool: null } as never);
      vi.spyOn(api, "getProjectOrgGuardrails").mockResolvedValue({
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
      } as never);

      render(
        <StudioContext.Provider value={makeStudioContext()}>
          <DispatchSettingsSection
            highlightedAnchor={null}
            onNavigateSection={vi.fn()}
            onNotice={vi.fn()}
            onError={vi.fn()}
          />
        </StudioContext.Provider>,
      );

      expect(await screen.findByTestId("settings-scheduling-economy-card")).toBeInTheDocument();
      expect(screen.getByText("调度与省流策略")).toBeInTheDocument();
    });
  });
});

/**
 * @vitest-environment jsdom
 */
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Project, ProjectOrgMember, SupervisorMission } from "@gamestudio/protocol";
import { STUDIO_GLOBAL_SCOPE_ID } from "../src/lib/api";
import { setGlobalOrgThreadsEnabled } from "../src/lib/api-v3/threads";
import { StudioContext, type StudioContextValue } from "../src/lib/store";
import {
  resetScopedCommDataCacheForTests,
  updateScopedCommMembers,
  upsertScopedCommThread,
} from "../src/lib/v3/use-scoped-comm-data";
import {
  resetAllProjectsInlineStateForTests,
  setGlobalCommTarget,
} from "../src/lib/v3/workspace-scope";
import { SupervisorReportView } from "../src/components/v3/comm/SupervisorReportView";
import { GlobalCommCol2Panel } from "../src/components/v3/global/GlobalCommCol2Panel";
import { AllProjectsCommView } from "../src/components/v3/global/AllProjectsCommView";

const NOW = 1_798_000_000_000;

const PROJ_ONE: Project = {
  id: "proj-p4-1",
  slug: "p4-1",
  name: "星海远征",
  engineType: "web",
  localPath: "/tmp/p4-1",
  createdAt: NOW,
  updatedAt: NOW,
} as unknown as Project;

const DIRECTOR: ProjectOrgMember = {
  id: "pm-dir",
  projectId: PROJ_ONE.id,
  memberId: "bot-dir",
  kind: "bot",
  slug: "nova-dir",
  displayName: "Nova 总控",
  userId: null,
  orgRole: "director",
  title: "项目总控",
  reportsToMemberId: null,
  permissions: {},
  notifyPrefs: {},
  avatar: { avatarId: "b01" },
  sourceTemplateId: null,
  sourceTemplateVersion: null,
  templateSnapshot: {},
  overrides: {},
  enabled: true,
  isActive: true,
  joinedAt: NOW,
  latestTemplateVersion: null,
  hasTemplateUpdate: false,
  activeWorkItemsCount: 0,
  activeTicketsCount: 0,
  studioShared: false,
  budgetOverride: {},
  readScopeOverride: {},
} as unknown as ProjectOrgMember;

const GLOBAL_BOT: ProjectOrgMember = {
  ...DIRECTOR,
  id: "gpm-bot-1",
  projectId: STUDIO_GLOBAL_SCOPE_ID,
  memberId: "gbot-arch",
  displayName: "架构顾问 Bot",
  title: "跨项目架构",
  orgRole: "member",
  avatar: { avatarId: "b02" },
};

const MISSION: SupervisorMission = {
  id: "mis-p4-1",
  projectId: PROJ_ONE.id,
  originThreadId: "thread-home-p4-1",
  originMessageId: null,
  ownerMemberId: DIRECTOR.memberId,
  requestedByUserId: "u-owner",
  title: "战斗系统主干验收",
  originalRequestText: "完成核心战斗与验收",
  status: "in_progress",
  delegationMode: "smart",
  summaryCadence: "batch_closure",
  tokenEconomyMode: "balanced",
  totalCoordTokens: 1200,
  totalWorkerTokens: 4800,
  totalCachedTokens: 600,
  totalCostUsd: 0.12,
  summaryMessageId: null,
  completedAt: null,
  createdAt: NOW - 10_000,
  updatedAt: NOW,
} as unknown as SupervisorMission;

function makeStudio(): StudioContextValue {
  return {
    user: { id: "u-owner", username: "linchuan", displayName: "林川", role: "admin", isActive: true },
    currentMemberId: "member-user-u-owner",
    members: [],
    projects: [PROJ_ONE],
    selectedProjectId: PROJ_ONE.id,
    activeTab: "chat",
    projectViewMode: "comm",
    sendShortcut: "enter",
    orgMembersVersionByProject: {},
    orgMessagesVersionByProject: {},
    orgTurnsVersionByProject: {},
    dispatchVersionByProject: {},
    globalDispatchVersion: 0,
    dagByProject: {},
    liveWorkerActivityByTicketId: {},
    focusedWorkerSessionJobId: null,
    focusedWorkerSessionProjectId: null,
    setActiveTab: vi.fn(),
    openProjectView: vi.fn(),
    bumpOrgMembersVersion: vi.fn(),
    bumpOrgMessagesVersion: vi.fn(),
    setStudioSettingsSnapshot: vi.fn(),
    retrySyncNow: vi.fn(),
  } as unknown as StudioContextValue;
}

function jsonRes(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("Phase 4-1 · Unified Supervisor Spine & Global Multi-Bot UI", () => {
  beforeEach(() => {
    window.localStorage.clear();
    setGlobalOrgThreadsEnabled(true);
    resetScopedCommDataCacheForTests();
    resetAllProjectsInlineStateForTests();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    cleanup();
    resetScopedCommDataCacheForTests();
    resetAllProjectsInlineStateForTests();
    setGlobalOrgThreadsEnabled(true);
  });

  it("cuts SupervisorReportView over to unified director home spine with 5 rich cards, brief, token split, and explore mode", async () => {
    const postedBodies: Array<{ url: string; body: Record<string, unknown> }> = [];
    const richMessages = [
      {
        id: "m-card-1",
        projectId: PROJ_ONE.id,
        threadId: "thread-home-p4-1",
        msgType: "status",
        authorMemberId: DIRECTOR.memberId,
        authorKind: "bot",
        subject: "并行推进中",
        bodyMd: "已拉起 2 名执行 Agent",
        payload: {
          cardKind: "progress_capsule",
          title: "战斗系统进度",
          agents: [
            { jobId: "job-1", title: "数值表校验", status: "running" },
            { jobId: "job-2", title: "UI 面板联调", status: "completed" },
          ],
        },
        hopCount: 0,
        version: 1,
        createdAt: NOW - 5000,
      },
      {
        id: "m-card-2",
        projectId: PROJ_ONE.id,
        threadId: "thread-home-p4-1",
        msgType: "question",
        authorMemberId: DIRECTOR.memberId,
        authorKind: "bot",
        subject: "决策确认",
        bodyMd: "请选择伤害公式",
        payload: {
          cardKind: "decision_card",
          title: "伤害公式确认",
          options: [
            { value: "linear", label: "线性减伤" },
            { value: "ratio", label: "比例护甲" },
          ],
        },
        hopCount: 0,
        version: 1,
        createdAt: NOW - 4000,
      },
      {
        id: "m-card-3",
        projectId: PROJ_ONE.id,
        threadId: "thread-home-p4-1",
        msgType: "report",
        authorMemberId: DIRECTOR.memberId,
        authorKind: "bot",
        subject: "探索方案",
        bodyMd: "已完成方案初稿",
        payload: {
          cardKind: "explore_plan_card",
          planId: "plan-1",
          title: "连击手感探索方案",
          summary: "三段轻重攻击帧窗口设计",
        },
        hopCount: 0,
        version: 1,
        createdAt: NOW - 3000,
      },
      {
        id: "m-card-4",
        projectId: PROJ_ONE.id,
        threadId: "thread-home-p4-1",
        msgType: "report",
        authorMemberId: DIRECTOR.memberId,
        authorKind: "bot",
        subject: "代码合并请求",
        bodyMd: "已完成连招状态机接入",
        payload: {
          cardKind: "ticket_merge",
          ticketId: "tkt-merge-1",
          filePath: "src/combat/combo-fsm.ts",
          additions: 42,
          deletions: 5,
        },
        hopCount: 0,
        version: 1,
        createdAt: NOW - 2000,
      },
      {
        id: "m-card-5",
        projectId: PROJ_ONE.id,
        threadId: "thread-home-p4-1",
        msgType: "report",
        authorMemberId: DIRECTOR.memberId,
        authorKind: "bot",
        subject: "根任务收口汇报",
        bodyMd: "全部子任务验收完成",
        payload: {
          cardKind: "mission_summary",
          missionId: MISSION.id,
          cardStatus: "completed",
          usage: {
            totalCoordTokens: 1200,
            totalWorkerTokens: 4800,
            totalCachedTokens: 600,
            totalCostUsd: 0.12,
          },
        },
        hopCount: 0,
        version: 1,
        createdAt: NOW - 1000,
      },
    ];

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      const method = (init?.method ?? "GET").toUpperCase();
      if (url.includes("/org/members")) {
        return jsonRes({ members: [DIRECTOR] });
      }
      if (url.includes("/org/threads") && !url.includes("/messages")) {
        return jsonRes({
          threads: [
            {
              id: "thread-home-p4-1",
              projectId: PROJ_ONE.id,
              kind: "home",
              title: "Nova 总控",
              ownerMemberId: DIRECTOR.memberId,
              participants: [DIRECTOR.memberId],
              archivedAt: null,
              version: 1,
              createdAt: NOW - 10_000,
              updatedAt: NOW,
            },
          ],
        });
      }
      if (url.includes("/org/threads/thread-home-p4-1/messages")) {
        if (method === "POST") {
          const parsed = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
          postedBodies.push({ url, body: parsed });
          return jsonRes({
            message: {
              id: "m-new-1",
              projectId: PROJ_ONE.id,
              threadId: "thread-home-p4-1",
              msgType: "chat",
              authorMemberId: "member-user-u-owner",
              authorKind: "human",
              subject: "",
              bodyMd: String(parsed.bodyMd ?? ""),
              payload: {},
              hopCount: 0,
              version: 1,
              createdAt: NOW,
            },
            deliveries: [],
            deduplicated: false,
            missionId: MISSION.id,
          }, 201);
        }
        return jsonRes({ messages: richMessages });
      }
      if (url.includes("/org/missions")) {
        return jsonRes({ missions: [MISSION] });
      }
      if (url.includes("/org/director/digest")) {
        return jsonRes({
          digest: {
            projectId: PROJ_ONE.id,
            generatedAt: NOW,
            windowHours: 24,
            inProgressCount: 2,
            completed: [],
            risksAndBlocked: [
              {
                itemId: "wi-risk-1",
                number: 1,
                title: "联调验证风险",
                status: "in_progress",
                note: "待复核",
              },
            ],
            needsYou: [],
            summaryMd: "当前 2 项推进中",
          },
        });
      }
      return jsonRes({});
    });

    const studio = makeStudio();
    render(
      <StudioContext.Provider value={studio}>
        <SupervisorReportView
          projectId={PROJ_ONE.id}
          directorMember={DIRECTOR}
          missions={[MISSION]}
        />
      </StudioContext.Provider>,
    );

    const root = await screen.findByTestId("supervisor-report-view");
    await waitFor(() => {
      expect(root.getAttribute("data-supervisor-spine")).toBe("unified");
    });
    expect(screen.getByTestId("unified-supervisor-chat-body")).toBeTruthy();
    expect(screen.queryByTestId("member-chat-view")).toBeNull();
    expect(await screen.findByTestId("supervisor-mission-strip")).toBeTruthy();
    expect(screen.getByTestId("member-chat-mission-tokens").textContent).toContain("协调");
    expect(screen.getByTestId("member-chat-mission-tokens").textContent).toContain("执行");
    expect(await screen.findByTestId("org-msg-progress-capsule-m-card-1")).toBeTruthy();
    expect(screen.getByTestId("org-msg-decision-card-m-card-2")).toBeTruthy();
    expect(screen.getByTestId("org-msg-explore-plan-m-card-3")).toBeTruthy();
    expect(screen.getByTestId("org-msg-diff-card-m-card-4")).toBeTruthy();
    expect(screen.getByTestId("org-msg-mission-summary-m-card-5")).toBeTruthy();
    expect(screen.getByTestId("supervisor-brief-card").getAttribute("data-brief-placement")).toBe(
      "inline-message",
    );

    // Send message via unified composer directly to home thread
    const input = screen.getByTestId("dispatch-chat-input") as HTMLTextAreaElement;
    fireEvent.change(input, { target: { value: "请先做连招原型探索" } });
    fireEvent.click(screen.getByTestId("dispatch-chat-send"));

    await waitFor(() => {
      expect(postedBodies.length).toBe(1);
    });
    expect(postedBodies[0]?.url).toContain("/org/threads/thread-home-p4-1/messages");
    expect(postedBodies[0]?.body.bodyMd).toBe("请先做连招原型探索");

    // Verify unified supervisor spine auto-scrolls and renders centered scroll-to-bottom button
    const scrollEl = root.querySelector(".gs-scroll-feather") as HTMLElement | null;
    expect(scrollEl).toBeTruthy();
    if (scrollEl) {
      Object.defineProperty(scrollEl, "scrollHeight", { value: 1400, configurable: true });
      Object.defineProperty(scrollEl, "clientHeight", { value: 400, configurable: true });
      Object.defineProperty(scrollEl, "scrollTop", { value: 80, writable: true, configurable: true });
      fireEvent.scroll(scrollEl);
      const scrollBtn = await screen.findByTestId("supervisor-scroll-to-bottom");
      expect(scrollBtn.textContent?.trim() ?? "").toBe("");
      expect(scrollBtn).toHaveAttribute("data-chat-scroll-bottom", "true");
      fireEvent.click(scrollBtn);
      expect(scrollEl.scrollTop).toBe(1400);
      await waitFor(() => {
        expect(screen.queryByTestId("supervisor-scroll-to-bottom")).toBeNull();
      });
    }
  });

  it("falls back smoothly to legacy spine when director has no home thread", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/org/members")) return jsonRes({ members: [DIRECTOR] });
      if (url.includes("/org/threads")) return jsonRes({ threads: [] });
      if (url.includes("/dispatch")) {
        return jsonRes({ thread: null, messages: [], jobs: [] });
      }
      if (url.includes("/org/director/digest")) {
        return jsonRes({
          digest: {
            projectId: PROJ_ONE.id,
            generatedAt: NOW,
            windowHours: 24,
            inProgressCount: 0,
            completed: [],
            risksAndBlocked: [],
            needsYou: [],
            summaryMd: "",
          },
        });
      }
      return jsonRes({});
    });

    const studio = makeStudio();
    render(
      <StudioContext.Provider value={studio}>
        <SupervisorReportView projectId={PROJ_ONE.id} directorMember={DIRECTOR} />
      </StudioContext.Provider>,
    );

    const root = await screen.findByTestId("supervisor-report-view");
    expect(root.getAttribute("data-supervisor-spine")).toBe("legacy");
    expect(screen.queryByTestId("unified-supervisor-chat-body")).toBeNull();
  });

  it("lists global bots & groups and opens inline global chat while staying in All Projects scope", async () => {
    updateScopedCommMembers({ kind: "global" }, () => [GLOBAL_BOT]);
    upsertScopedCommThread(
      { kind: "global" },
      {
        id: "gg-1",
        projectId: STUDIO_GLOBAL_SCOPE_ID,
        kind: "channel",
        title: "跨项目架构评审",
        participants: [GLOBAL_BOT.memberId, "member-user-u-owner"],
        ownerMemberId: null,
        workItemId: null,
        createdByMemberId: "member-user-u-owner",
        isPrivate: false,
        version: 1,
        createdAt: NOW - 5000,
        updatedAt: NOW,
        archivedAt: null,
      },
    );

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url === "/api/org/global/members") {
        return jsonRes({ members: [GLOBAL_BOT] });
      }
      if (url.includes(`${encodeURIComponent(STUDIO_GLOBAL_SCOPE_ID)}/org/threads`)) {
        if (url.includes("/messages")) {
          return jsonRes({ messages: [] });
        }
        return jsonRes({
          threads: [
            {
              id: "gg-1",
              projectId: STUDIO_GLOBAL_SCOPE_ID,
              kind: "channel",
              title: "跨项目架构评审",
              participants: [GLOBAL_BOT.memberId, "member-user-u-owner"],
              isPrivate: false,
              version: 1,
              createdAt: NOW - 5000,
              updatedAt: NOW,
              archivedAt: null,
            },
          ],
        });
      }
      if (url.includes("/api/dispatch/global")) {
        return jsonRes({ thread: null, messages: [] });
      }
      return jsonRes({});
    });

    const studio = makeStudio();
    setGlobalCommTarget({ kind: "global_chat" });
    render(
      <StudioContext.Provider value={{ ...studio, activeTab: "global_chat", selectedProjectId: "all" }}>
        <div className="flex h-full">
          <GlobalCommCol2Panel projects={[PROJ_ONE]} />
          <AllProjectsCommView projects={[PROJ_ONE]} isMobileViewport={false} />
        </div>
      </StudioContext.Provider>,
    );

    expect(await screen.findByTestId("col2-global-comm-global-member-gbot-arch")).toBeTruthy();
    expect(screen.getByTestId("col2-global-comm-global-group-gg-1")).toBeTruthy();
    expect(screen.getByTestId("col2-global-add-bot-btn")).toBeTruthy();
    expect(screen.getByTestId("col2-global-create-group-btn")).toBeTruthy();

    fireEvent.click(screen.getByTestId("col2-global-comm-global-group-gg-1"));
    await waitFor(() => {
      expect(screen.getByTestId("all-projects-comm-view").getAttribute("data-comm-scope")).toBe(
        "global",
      );
    });
    expect(await screen.findByTestId("group-chat-view")).toBeTruthy();
    expect(studio.openProjectView).not.toHaveBeenCalled();
  });
});

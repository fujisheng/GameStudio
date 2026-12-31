/**
 * @vitest-environment jsdom
 */
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { OrgMessage, ProjectOrgMember } from "@gamestudio/protocol";
import { projectLivePreviewUrl } from "../src/lib/api";
import * as apiModule from "../src/lib/api";
import {
  collectConvergedExplorePlanIds,
  isProgressCapsuleConvergedByPlan,
} from "../src/lib/v3/chat-message-evolution";
import * as evolutionModule from "../src/lib/v3/chat-message-evolution";
import { ActiveTasksStatusCard } from "../src/components/v3/comm/ActiveTasksStatusCard";
import { sanitizeSupervisorPreview } from "../src/lib/v3/chat-bot-tree";
import { DecisionCardReplyControls } from "../src/components/DecisionCardReplyControls";
import { StudioTooltip } from "../src/components/ui/StudioTooltip";
import { ProjectTeamPanel } from "../src/components/team/ProjectTeamPanel";
import { ProjectDispatcherChatView } from "../src/components/ProjectDispatcherChatView";
import { StudioContext, type StudioContextValue } from "../src/lib/store";

function makeMsg(overrides: Partial<OrgMessage> = {}): OrgMessage {
  return {
    id: overrides.id ?? "omsg-1",
    projectId: overrides.projectId ?? "proj-1",
    threadId: overrides.threadId ?? "thr-home",
    version: overrides.version ?? 1,
    authorKind: overrides.authorKind ?? "bot",
    authorMemberId: overrides.authorMemberId ?? "mem-dir",
    authorUserId: overrides.authorUserId ?? null,
    msgType: overrides.msgType ?? "status",
    subject: overrides.subject ?? "",
    bodyMd: overrides.bodyMd ?? "",
    payload: overrides.payload ?? {},
    createdAt: overrides.createdAt ?? 1000,
    hopCount: overrides.hopCount ?? 0,
    replyToMessageId: overrides.replyToMessageId ?? null,
    workItemId: overrides.workItemId ?? null,
    ...overrides,
  } as OrgMessage;
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("Item 130 Stage 4 — R-1 / R-2 / R-4 / R-5 web residual fixes", () => {
  it("R-1: generates trailing-slash preview URLs in projectLivePreviewUrl", () => {
    expect(projectLivePreviewUrl("p-1")).toMatch(/\/sandbox\/projects\/p-1\/preview\/$/);
    expect(projectLivePreviewUrl("p-1", 42)).toMatch(
      /\/sandbox\/projects\/p-1\/preview\/\?v=42$/,
    );
  });

  it("R-2: converges legacy unkeyed explore capsules, drops terminal jobIds immediately, and makes unkeyed active rows clickable", () => {
    const legacyExploreCapsule = makeMsg({
      id: "omsg-legacy-cap",
      createdAt: 1000,
      payload: {
        cardKind: "progress_capsule",
        cardStatus: "running",
        title: "只读探查当前项目仓库结构并对齐实现方案",
      },
    });
    const laterExploreCard = makeMsg({
      id: "omsg-plan-card",
      createdAt: 2000,
      payload: {
        cardKind: "explore_plan_card",
        planId: "plan-abc",
        planStatus: "expanded",
        title: "仓库结构与技术落地方案",
      },
    });

    const collectCtx = (evolutionModule as Record<string, unknown>)
      .collectConvergedExploreContext as
      | ((msgs: ReadonlyArray<OrgMessage>) => {
          planIds: Set<string>;
          normalizedTitles: Set<string>;
          latestConvergedAt: number | null;
        })
      | undefined;
    expect(typeof collectCtx).toBe("function");
    const ctx = collectCtx!([legacyExploreCapsule, laterExploreCard]);
    const convergedIds = collectConvergedExplorePlanIds([legacyExploreCapsule, laterExploreCard]);
    expect(
      isProgressCapsuleConvergedByPlan(
        legacyExploreCapsule,
        convergedIds,
        ctx as never,
      ),
    ).toBe(true);

    const onJumpToMessage = vi.fn();
    const unkeyedActiveCapsule = makeMsg({
      id: "omsg-unkeyed-active",
      createdAt: 5000,
      payload: {
        cardKind: "progress_capsule",
        cardStatus: "running",
        title: "后台整理阶段性汇报",
      },
    });
    const mergedButStaleCapsule = makeMsg({
      id: "omsg-stale-merged",
      createdAt: 5100,
      payload: {
        cardKind: "progress_capsule",
        cardStatus: "running",
        jobs: [
          {
            ticketId: "tkt-done-1",
            title: "已完成合并的工单",
            ticketStatus: "running",
          },
        ],
      },
    });

    render(
      <ActiveTasksStatusCard
        projectId="proj-1"
        activeCapsuleMessages={[unkeyedActiveCapsule, mergedButStaleCapsule]}
        missions={[]}
        {...({
          terminalJobIds: new Set(["tkt-done-1"]),
          onJumpToMessage,
        } as Record<string, unknown>)}
      />,
    );

    expect(screen.queryByText("已完成合并的工单")).toBeNull();
    const jumpBtn = screen.getByRole("button", { name: /后台整理阶段性汇报/ });
    fireEvent.click(jumpBtn);
    expect(onJumpToMessage).toHaveBeenCalledWith("omsg-unkeyed-active");
  });

  it("R-4: never requests /api/projects/B/members/memberA/profile when switching projects", async () => {
    const getProfileSpy = vi
      .spyOn(apiModule.api, "getMemberProfile")
      .mockResolvedValue({ profile: null } as never);
    vi.spyOn(apiModule.api, "listWorkItems").mockResolvedValue({ items: [] } as never);
    vi.spyOn(apiModule.api, "listProjectOrgMembers").mockImplementation(async (pid) => {
      if (pid === "proj-a") {
        return {
          members: [
            {
              memberId: "mem-dir-a",
              projectId: "proj-a",
              kind: "bot",
              displayName: "主管A",
              title: "总管",
              orgRole: "director",
              enabled: true,
              sortOrder: 0,
              avatar: { presetId: "b01" },
            } as unknown as ProjectOrgMember,
          ],
        } as never;
      }
      return {
        members: [
          {
            memberId: "mem-dir-b",
            projectId: "proj-b",
            kind: "bot",
            displayName: "主管B",
            title: "总管",
            orgRole: "director",
            enabled: true,
            sortOrder: 0,
            avatar: { presetId: "b02" },
          } as unknown as ProjectOrgMember,
        ],
      } as never;
    });
    vi.spyOn(apiModule.api, "getProjectDispatch").mockResolvedValue({
      thread: { id: "t-1", projectId: "proj-a", messages: [] },
      messages: [],
      jobs: [],
    } as never);

    const makeStudio = (projectId: string): StudioContextValue =>
      ({
        user: { id: "u-1", username: "owner", displayName: "Owner", role: "owner" },
        projects: [
          { id: "proj-a", name: "ProjA", slug: "proj-a", engineType: "web" },
          { id: "proj-b", name: "ProjB", slug: "proj-b", engineType: "web" },
        ],
        selectedProjectId: projectId,
        workItemsVersionByProject: {},
        orgMembersVersionByProject: {},
        dispatchVersionByProject: {},
        dagByProject: {},
        pendingTurnByProject: {},
        lastHeartbeatByProject: {},
        queuedChatQuotesByProject: {},
        studioMembers: [],
        openSettings: vi.fn(),
        setRightDockOpen: vi.fn(),
        can: () => true,
        wsStatus: "connected",
        syncStatus: "idle",
        loadingData: false,
      }) as unknown as StudioContextValue;

    const { rerender } = render(
      <StudioContext.Provider value={makeStudio("proj-a")}>
        <ProjectDispatcherChatView projectId="proj-a" />
      </StudioContext.Provider>,
    );

    await waitFor(() => {
      expect(getProfileSpy).toHaveBeenCalledWith("proj-a", "mem-dir-a");
    });

    rerender(
      <StudioContext.Provider value={makeStudio("proj-b")}>
        <ProjectDispatcherChatView projectId="proj-b" />
      </StudioContext.Provider>,
    );

    await waitFor(() => {
      expect(getProfileSpy).toHaveBeenCalledWith("proj-b", "mem-dir-b");
    });

    const staleCalls = getProfileSpy.mock.calls.filter(
      ([pid, mid]) => pid === "proj-b" && mid === "mem-dir-a",
    );
    expect(staleCalls).toHaveLength(0);
  });

  it("R-5(2): displays 执行中 instead of 待命 for enabled bot members with active tasks", async () => {
    vi.spyOn(apiModule.api, "listProjectOrgMembers").mockResolvedValue({
      members: [
        {
          memberId: "bot-busy",
          projectId: "proj-1",
          kind: "bot",
          displayName: "忙碌程序",
          title: "前端程序",
          orgRole: "member",
          enabled: true,
          sortOrder: 0,
          avatar: { presetId: "b01" },
          activeWorkItemsCount: 1,
          activeTicketsCount: 0,
        },
        {
          memberId: "bot-idle",
          projectId: "proj-1",
          kind: "bot",
          displayName: "空闲测试",
          title: "QA测试",
          orgRole: "member",
          enabled: true,
          sortOrder: 1,
          avatar: { presetId: "b02" },
          activeWorkItemsCount: 0,
          activeTicketsCount: 0,
        },
      ],
    } as never);
    vi.spyOn(apiModule.api, "getProjectOrgSettings").mockResolvedValue({
      orgMode: "team",
      readScopeDefaults: {},
    } as never);
    vi.spyOn(apiModule.api, "getProjectOrgGraph").mockResolvedValue({
      nodes: [],
      edges: [],
    } as never);
    vi.spyOn(apiModule.api, "listMemberTemplates").mockResolvedValue({
      templates: [],
    } as never);

    const studio = {
      user: { id: "u-1", username: "owner", displayName: "Owner", role: "owner" },
      projects: [{ id: "proj-1", name: "Demo", slug: "demo", engineType: "web" }],
      selectedProjectId: "proj-1",
      orgMembersVersionByProject: {},
      orgTurnsVersionByProject: {},
    } as unknown as StudioContextValue;

    render(
      <StudioContext.Provider value={studio}>
        <ProjectTeamPanel projectId="proj-1" />
      </StudioContext.Provider>,
    );

    const busyCard = await screen.findByText("忙碌程序");
    const busyContainer = busyCard.closest("[data-member-card], .gs-doc-card, div.flex-col") ?? busyCard.parentElement!.parentElement!.parentElement!;
    expect(busyContainer.textContent).toContain("执行中");
    expect(busyContainer.textContent).not.toContain("待命");

    const idleCard = screen.getByText("空闲测试");
    const idleContainer = idleCard.closest("[data-member-card], .gs-doc-card, div.flex-col") ?? idleCard.parentElement!.parentElement!.parentElement!;
    expect(idleContainer.textContent).toContain("待命");
  });

  it("R-5(3): collapses repeated empty placeholders in sanitizeSupervisorPreview", () => {
    const cleaned = sanitizeSupervisorPreview(
      "【需要你决定】(0) 暂无 【已完成】(0) 暂无 【风险与阻塞】(0) 暂无 【进行中】共 11 项，最慢一项：item:1 交付关卡功能",
    );
    expect(cleaned).not.toContain("暂无");
    expect(cleaned).toContain("共 11 项");
    expect(cleaned).toContain("交付关卡功能");
  });

  it("R-5(4): differentiates primary confirm option from secondary cancel option in DecisionCardReplyControls", () => {
    render(
      <DecisionCardReplyControls
        cardId="c-1"
        options={[
          { id: "ok", label: "确认创建项目" },
          { id: "cancel", label: "取消，我再调整参数" },
        ]}
        value=""
        onChange={vi.fn()}
        onSubmit={vi.fn()}
      />,
    );

    const confirmBtn = screen.getByRole("button", { name: "确认创建项目" });
    const cancelBtn = screen.getByRole("button", { name: "取消，我再调整参数" });
    expect(confirmBtn.getAttribute("data-option-variant")).toBe("primary");
    expect(cancelBtn.getAttribute("data-option-variant")).toBe("secondary");
  });

  it("R-5(5): prevents StudioTooltip from reopening immediately on mouse click focus", () => {
    render(
      <StudioTooltip content="会话" shortcut="⌘2" placement="right">
        <button type="button">rail-btn</button>
      </StudioTooltip>,
    );

    const btn = screen.getByRole("button", { name: "rail-btn" });
    fireEvent.pointerDown(btn);
    fireEvent.focus(btn);
    expect(screen.queryByRole("tooltip")).toBeNull();

    fireEvent.blur(btn);
    fireEvent.focus(btn);
    expect(screen.getByRole("tooltip")).toBeTruthy();
  });
});

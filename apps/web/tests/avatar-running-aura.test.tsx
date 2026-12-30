/**
 * @vitest-environment jsdom
 */
import fs from "node:fs";
import path from "node:path";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { DirectorDailyDigest, ProjectOrgMember } from "@gamestudio/protocol";
import { api } from "../src/lib/api";
import * as threadsApi from "../src/lib/api-v3/threads";
import type { OrgThreadV3 } from "../src/lib/api-v3/threads";
import { StudioContext, type StudioContextValue } from "../src/lib/store";
import { AvatarRunningAura, resolveAvatarRunningAuraSize } from "../src/components/v3/comm/AvatarRunningAura";
import { BotLiveTurnRow } from "../src/components/v3/comm/BotLiveTurnRow";
import { ChatMemberAvatar } from "../src/components/v3/comm/ChatMemberAvatar";
import { MemberChatView } from "../src/components/v3/comm/MemberChatView";
import { SupervisorReportView } from "../src/components/v3/comm/SupervisorReportView";
import { isAnyThreadTurnActive } from "../src/lib/v3/chat-bot-tree";
import { resetScopedCommDataCacheForTests } from "../src/lib/v3/use-scoped-comm-data";

const WEB_ROOT = path.resolve(__dirname, "..");
const COMM_CSS_PATH = path.join(WEB_ROOT, "src/styles/v3/comm.css");
const NOW = 1_798_563_246_962;

const DIRECTOR: ProjectOrgMember = {
  id: "pm-dir",
  projectId: "p-aura",
  memberId: "bot-dir",
  kind: "bot",
  slug: "director",
  displayName: "星领",
  userId: null,
  orgRole: "director",
  title: "项目主管",
  reportsToMemberId: null,
  permissions: {},
  notifyPrefs: {},
  avatar: { presetId: "b01" },
  sourceTemplateId: null,
  sourceTemplateVersion: null,
  templateSnapshot: {},
  overrides: {},
  enabled: true,
  isActive: true,
  joinedAt: NOW - 100_000,
} as unknown as ProjectOrgMember;

const HOME_THREAD: OrgThreadV3 = {
  id: "thread-home-aura",
  projectId: "p-aura",
  kind: "home",
  title: "主管对话",
  ownerMemberId: DIRECTOR.memberId,
  workItemId: null,
  isPrivate: false,
  participants: [DIRECTOR.memberId],
  version: 1,
  createdByMemberId: DIRECTOR.memberId,
  activeTurnStatus: "running",
  unreadCount: 0,
  createdAt: NOW - 100_000,
  updatedAt: NOW - 1_000,
};

const DM_THREAD: OrgThreadV3 = {
  ...HOME_THREAD,
  id: "thread-dm-aura",
  kind: "dm",
  title: "私聊会话",
};

const EMPTY_DIGEST: DirectorDailyDigest = {
  projectId: "p-aura",
  dateKey: "2026-12-30",
  generatedAt: NOW,
  windowHours: 24,
  directorMemberId: DIRECTOR.memberId,
  directorName: DIRECTOR.displayName,
  needsYou: [],
  completed: [],
  risksAndBlocked: [],
  inProgressCount: 0,
  slowestInProgress: null,
  budgetSummary: { dailyBudgetUsd: null, ticketsDispatchedInWindow: 0 },
  markdownSummary: "",
  projectProgressPct: null,
  totalWorkItemsCount: 0,
  doneWorkItemsCount: 0,
};

function makeStudio(overrides: Partial<StudioContextValue> = {}): StudioContextValue {
  const project = { id: "p-aura", name: "星际幸存者", engineType: "unity" };
  return {
    projects: [project],
    selectedProjectId: "p-aura",
    activeProject: project,
    currentUser: { id: "u-1", username: "producer", displayName: "林策", role: "admin" },
    projectViewMode: "comm",
    dispatchVersionByProject: {},
    dagByProject: {},
    workerJobsByProject: {},
    activeBotTurnsByThreadId: {},
    latestTurnOutcomeByThreadId: {},
    orgTurnsVersionByProject: {},
    subscribeBotTurnStream: () => () => {},
    markOrgThreadRead: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  } as unknown as StudioContextValue;
}

afterEach(() => {
  cleanup();
  resetScopedCommDataCacheForTests();
  vi.restoreAllMocks();
});

describe("AvatarRunningAura luminous flow component & coverage", () => {
  it("renders four-layer GPU luminous flow structure without legacy svg arc", () => {
    render(<AvatarRunningAura size="lg" testId="aura-probe" />);
    const el = screen.getByTestId("aura-probe");
    expect(el).toHaveAttribute("data-avatar-running-spin", "true");
    expect(el).toHaveAttribute("data-avatar-running-aura", "luminous-flow");
    expect(el).toHaveAttribute("data-aura-size", "lg");
    expect(el).toHaveAttribute("aria-label", "运行中");
    expect(el.className).toContain("gs-comm-avatar-running-ring");
    expect(el.className).toContain("gs-avatar-running-aura--lg");
    expect(el.querySelector("svg")).toBeNull();
    expect(el.querySelector(".gs-avatar-aura-glow-wrap > .gs-avatar-aura-glow-ring")).not.toBeNull();
    expect(el.querySelector(".gs-avatar-aura-track")).not.toBeNull();
    expect(el.querySelector(".gs-avatar-aura-ribbon")).not.toBeNull();
    expect(el.querySelector(".gs-avatar-aura-shimmer")).not.toBeNull();
  });

  it("supports ariaHidden mode and size mapping across avatar scales", () => {
    expect(resolveAvatarRunningAuraSize("xs")).toBe("sm");
    expect(resolveAvatarRunningAuraSize("sm")).toBe("sm");
    expect(resolveAvatarRunningAuraSize("md")).toBe("md");
    expect(resolveAvatarRunningAuraSize(36)).toBe("chat");
    expect(resolveAvatarRunningAuraSize("38")).toBe("chat");
    expect(resolveAvatarRunningAuraSize("lg")).toBe("lg");

    render(<AvatarRunningAura size="sm" testId="aura-hidden" ariaHidden={true} />);
    const el = screen.getByTestId("aura-hidden");
    expect(el).toHaveAttribute("aria-hidden", "true");
    expect(el.getAttribute("aria-label")).toBeNull();
  });

  it("mounts AvatarRunningAura behind avatar and bot badge in ChatMemberAvatar when running", () => {
    const { rerender } = render(
      <ChatMemberAvatar
        kind="bot"
        avatarId="b01"
        displayName="星领"
        isBot={true}
        size="lg"
        hasRunningActivity={true}
        botBadgeTestId="cma-badge"
        runningRingTestId="cma-ring"
      />,
    );
    const ring = screen.getByTestId("cma-ring");
    const avatar = document.querySelector('[data-avatar-kind="bot"]') as HTMLElement;
    const badge = screen.getByTestId("cma-badge");
    expect(ring).toHaveAttribute("data-avatar-running-aura", "luminous-flow");
    expect(ring).toHaveAttribute("data-aura-size", "lg");
    expect(ring.querySelector("svg")).toBeNull();
    // DOM 顺序：流光环位于头像与徽章之前，确保头像主体与机器人徽章不被遮挡
    expect(ring.compareDocumentPosition(avatar) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(avatar.compareDocumentPosition(badge) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    rerender(
      <ChatMemberAvatar
        kind="bot"
        avatarId="b01"
        displayName="星领"
        isBot={true}
        size="lg"
        hasRunningActivity={false}
        botBadgeTestId="cma-badge"
        runningRingTestId="cma-ring"
      />,
    );
    expect(screen.queryByTestId("cma-ring")).toBeNull();
  });

  it("renders luminous aura in BotLiveTurnRow at chat size and preserves avatar click", () => {
    const onClickAvatar = vi.fn();
    render(
      <BotLiveTurnRow
        projectId="p-aura"
        identity={{
          kind: "bot",
          displayName: "星领",
          roleTitle: "项目主管",
          avatarId: "b01",
          avatarTone: null,
          avatarUrl: null,
          avatar: { presetId: "b01" },
        }}
        statusLabel="正在输入…"
        draftText=""
        onClickAvatar={onClickAvatar}
      />,
    );
    const ring = screen.getByTestId("bot-live-turn-avatar-ring");
    expect(ring).toHaveAttribute("data-avatar-running-aura", "luminous-flow");
    expect(ring).toHaveAttribute("data-aura-size", "chat");
    expect(ring.querySelector("svg")).toBeNull();
    const avatarBtn = screen.getByRole("button", { name: "查看 星领 资料" });
    fireEvent.click(avatarBtn);
    expect(onClickAvatar).toHaveBeenCalledTimes(1);
  });

  it("renders luminous aura in SupervisorReportView and MemberChatView headers while running", async () => {
    vi.spyOn(api, "listProjectOrgMembers").mockResolvedValue({ members: [DIRECTOR] } as never);
    vi.spyOn(api, "getProjectDispatch").mockResolvedValue({
      thread: null,
      messages: [],
      tasks: [],
      activeRun: null,
    } as never);
    vi.spyOn(threadsApi, "listThreads").mockResolvedValue([HOME_THREAD, DM_THREAD]);
    vi.spyOn(api, "listOrgThreadMessages").mockResolvedValue({ messages: [] } as never);

    const { unmount } = render(
      <StudioContext.Provider value={makeStudio()}>
        <SupervisorReportView
          projectId="p-aura"
          directorMember={DIRECTOR}
          initialDigest={EMPTY_DIGEST}
          needsYouItems={[]}
        />
      </StudioContext.Provider>,
    );
    const supRing = await screen.findByTestId("supervisor-header-running-ring");
    expect(supRing).toHaveAttribute("data-avatar-running-aura", "luminous-flow");
    expect(supRing).toHaveAttribute("data-aura-size", "sm");
    expect(supRing.querySelector("svg")).toBeNull();
    // 防止已挂载流光环时仍叠加空心 status="running" 状态点
    expect(supRing.parentElement?.querySelector('[class*="--gs-status-running"]')).toBeNull();
    unmount();

    render(
      <StudioContext.Provider value={makeStudio()}>
        <MemberChatView
          projectId="p-aura"
          member={DIRECTOR}
          sessions={[DM_THREAD]}
          activeThreadId={DM_THREAD.id}
        />
      </StudioContext.Provider>,
    );
    await waitFor(() => expect(api.listOrgThreadMessages).toHaveBeenCalled());
    const memberRing = await screen.findByTestId("member-header-running-ring");
    expect(memberRing).toHaveAttribute("data-avatar-running-aura", "luminous-flow");
    expect(memberRing).toHaveAttribute("data-aura-size", "sm");
    expect(memberRing.querySelector("svg")).toBeNull();
    expect(memberRing.parentElement?.querySelector('[class*="--gs-status-running"]')).toBeNull();
  });

  it("evaluates global bot running status consistently with chat-bot-tree helper", () => {
    expect(
      isAnyThreadTurnActive([HOME_THREAD], {}, {}),
    ).toBe(true);
    expect(
      isAnyThreadTurnActive(
        [{ ...HOME_THREAD, activeTurnStatus: null }],
        {
          [HOME_THREAD.id]: {
            turnId: "t-1",
            status: "running",
            startedAt: NOW,
          },
        },
        {},
      ),
    ).toBe(true);
    expect(
      isAnyThreadTurnActive([{ ...HOME_THREAD, activeTurnStatus: null }], {}, {}),
    ).toBe(false);
  });

  it("enforces GPU-only keyframes, conic-gradient masking, theme tokens, zero-hex hygiene, and reduced-motion static halo in comm.css", () => {
    const css = fs.readFileSync(COMM_CSS_PATH, "utf8");
    const stripped = css.replace(/\/\*[\s\S]*?\*\//g, "");

    expect(stripped).toContain("@keyframes gsAvatarAuraOrbit");
    expect(stripped).toContain("@keyframes gsAvatarAuraCounterOrbit");
    expect(stripped).toContain("@keyframes gsAvatarAuraBreathe");
    expect(stripped).not.toContain("@property");
    expect(stripped).toContain("conic-gradient(");
    expect(stripped).toContain("mask-composite: exclude");
    expect(stripped).toContain("-webkit-mask-composite: xor");

    // 亮暗双主题变量
    expect(stripped).toContain("--gs-aura-primary:");
    expect(stripped).toContain("--gs-aura-accent:");
    expect(stripped).toContain("--gs-aura-secondary:");
    expect(stripped).toContain("--gs-aura-head:");
    expect(stripped).toMatch(/html\[data-theme="dark"\][\s\S]*--gs-aura-primary:/);

    // 卫生红线：在流光区块内 0 硬编码 Hex、0 backdrop-filter、0 !important、0 z-index
    const auraStart = stripped.indexOf(".gs-comm-avatar-running-ring");
    const auraEnd = stripped.indexOf("@keyframes gsTypingDotPulse");
    expect(auraStart).toBeGreaterThan(-1);
    expect(auraEnd).toBeGreaterThan(auraStart);
    const auraBlock = stripped.slice(auraStart, auraEnd);
    expect(auraBlock).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(auraBlock).not.toMatch(/backdrop-filter/i);
    expect(auraBlock).not.toContain("!important");
    expect(auraBlock).not.toMatch(/\bz-index\s*:/);

    // 减弱动态偏好：关闭动画同时保留静态可见光环
    expect(stripped).toContain("@media (prefers-reduced-motion: reduce)");
    expect(stripped).toContain('html[data-reduced-motion="true"]');
    expect(stripped).toMatch(/@media \(prefers-reduced-motion: reduce\)[\s\S]*\.gs-avatar-aura-ribbon[\s\S]*animation:\s*none/);
    expect(stripped).toMatch(/@media \(prefers-reduced-motion: reduce\)[\s\S]*\.gs-avatar-aura-track[\s\S]*opacity:\s*0\.55/);
    expect(stripped).toMatch(/html\[data-reduced-motion="true"\]\s*\.gs-avatar-aura-ribbon/);
  });
});

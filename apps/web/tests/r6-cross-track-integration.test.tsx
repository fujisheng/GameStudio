import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { DirectorDailyDigest, ProjectOrgMember, User } from "@gamestudio/protocol";
import {
  ChatStreamAvatar,
  resolveCurrentUserChatIdentity,
  resolveOtherHumanOrBotIdentity,
} from "../src/components/chat/ChatSenderIdentity";
import { AddMemberModal } from "../src/components/team/AddMemberModal";
import { SupervisorBriefCard } from "../src/components/v3/comm/SupervisorBriefCard";
import { api } from "../src/lib/api";
import { RightDockActionsContext } from "../src/lib/right-dock";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const NOW = 1_766_800_000_000;

const BASE_USER: User = {
  id: "u-yefan",
  username: "yefan",
  displayName: "叶凡华",
  role: "admin",
  roleTitle: "游戏制作人 & 主创",
  isActive: true,
  avatarId: "studio-a-producer-2-bear-director",
  avatarTone: "sand",
  avatarUrl: null,
  createdAt: NOW - 10_000,
};

const STALE_OWNER_MEMBER = {
  id: "pm-owner",
  projectId: "proj-1",
  memberId: "m-owner",
  kind: "human",
  slug: "owner",
  displayName: "制作人",
  userId: BASE_USER.id,
  orgRole: "owner",
  title: "Owner",
  reportsToMemberId: null,
  permissions: {},
  notifyPrefs: {},
  avatar: {
    presetId: "h01",
    customUrl: "/api/auth/me/avatar?stale=1",
  },
  sourceTemplateId: null,
  sourceTemplateVersion: null,
  templateSnapshot: {},
  overrides: {},
  enabled: true,
  isActive: true,
  joinedAt: NOW - 10_000,
} as unknown as ProjectOrgMember;

describe("R6 Cross-Track Integration (Tracks 1 + 2 + 3)", () => {
  it("resolveCurrentUserChatIdentity consumes Track 2 roleTitle, displayName, Style A avatarId, blocks Owner leak, and ignores stale member customUrl", () => {
    const id = resolveCurrentUserChatIdentity({
      user: BASE_USER,
      currentMemberId: STALE_OWNER_MEMBER.memberId,
      projectMembers: [STALE_OWNER_MEMBER],
    });
    expect(id.kind).toBe("human");
    expect(id.displayName).toBe("叶凡华");
    expect(id.roleTitle).toBe("游戏制作人 & 主创");
    expect(id.avatarId).toBe("studio-a-producer-2-bear-director");
    expect(id.avatarUrl).toBeNull();
    expect(id.avatar).toBeNull();
    expect(id.resolvedAvatarUrl).toContain("/avatars/studio-a/producer-2-bear-director.webp");

    // When user.roleTitle is absent and member.title is raw "Owner", falls back to "制作人" subtitle without leaking "Owner"
    const noTitleUser: User = { ...BASE_USER, roleTitle: null };
    const idFallbackTitle = resolveCurrentUserChatIdentity({
      user: noTitleUser,
      currentMemberId: STALE_OWNER_MEMBER.memberId,
      projectMembers: [STALE_OWNER_MEMBER],
    });
    expect(idFallbackTitle.displayName).toBe("叶凡华");
    expect(idFallbackTitle.roleTitle).toBe("制作人");
    expect(idFallbackTitle.roleTitle).not.toBe("Owner");

    // Empty user never falls back displayName to "制作人"
    const emptyId = resolveCurrentUserChatIdentity({ user: null });
    expect(emptyId.displayName).toBe("创作者");
    expect(emptyId.displayName).not.toBe("制作人");

    // Other human sender with raw "Owner" title also sanitizes cleanly
    const otherHuman = resolveOtherHumanOrBotIdentity({
      kind: "human",
      displayName: "协作者",
      roleTitle: "Owner",
      avatarId: "h04",
    });
    expect(otherHuman.roleTitle).toBe("制作人");
    expect(otherHuman.resolvedAvatarUrl).toContain("/avatars/studio-a/");
  });

  it("ChatStreamAvatar renders 36px circular UserAvatar/MemberAvatar with Style A WebP img", () => {
    const humanIdentity = resolveCurrentUserChatIdentity({
      user: BASE_USER,
      currentMemberId: STALE_OWNER_MEMBER.memberId,
      projectMembers: [STALE_OWNER_MEMBER],
    });
    const botIdentity = resolveOtherHumanOrBotIdentity({
      kind: "bot",
      displayName: "星领",
      roleTitle: "项目主管",
      avatarId: "b01",
    });

    render(
      <div>
        <ChatStreamAvatar identity={humanIdentity} testId="r6-human-avatar" />
        <ChatStreamAvatar identity={botIdentity} testId="r6-bot-avatar" />
      </div>,
    );

    const human = screen.getByTestId("r6-human-avatar");
    expect(human.className).toContain("h-[36px]");
    expect(human.className).toContain("w-[36px]");
    expect(human.className).toContain("rounded-full");
    expect(human).toHaveAttribute("data-avatar-shape", "circle");
    const humanImg = human.querySelector("img");
    expect(humanImg).not.toBeNull();
    expect(humanImg?.getAttribute("src")).toContain("/avatars/studio-a/producer-2-bear-director.webp");

    const bot = screen.getByTestId("r6-bot-avatar");
    expect(bot.className).toContain("h-[36px]");
    expect(bot.className).toContain("w-[36px]");
    expect(bot.className).toContain("rounded-full");
    expect(bot).toHaveAttribute("data-avatar-shape", "circle");
    const botImg = bot.querySelector("img");
    expect(botImg).not.toBeNull();
    expect(botImg?.getAttribute("src")).toContain("/avatars/studio-a/");
  });

  it("AddMemberModal blank tab displays 36 Style A presets with zero 12/24 legacy copy", async () => {
    vi.spyOn(api, "listMemberTemplates").mockResolvedValue({ templates: [] });
    vi.spyOn(api, "listOrgTemplates").mockResolvedValue({ templates: [] });
    vi.spyOn(api, "listStudioMembers").mockResolvedValue({ members: [] });

    render(
      <AddMemberModal
        open
        projectId="proj-1"
        existingMembers={[STALE_OWNER_MEMBER]}
        onClose={vi.fn()}
      />,
    );

    fireEvent.click(await screen.findByTestId("add-member-tab-blank"));
    await waitFor(() => {
      const modal = screen.getByTestId("add-member-modal");
      expect(modal.textContent).toContain("36 款");
      expect(modal.textContent).not.toMatch(/(12|24)\s*款/);
    });
    expect(screen.getAllByTestId(/^add-member-avatar-studio-a-/)).toHaveLength(36);
  });

  it("SupervisorBriefCard risk link carries gs-comm-link matching completed link affordance", () => {
    const digest: DirectorDailyDigest = {
      projectId: "proj-1",
      dateKey: "2026-12-28",
      generatedAt: NOW,
      windowHours: 24,
      directorMemberId: "m-dir",
      directorName: "星领",
      needsYou: [],
      completed: [{ itemId: "wi-8", number: 8, title: "战斗优化", status: "done" }],
      risksAndBlocked: [{ itemId: "wi-7", number: 7, title: "证书续期", status: "blocked", note: "明日过期" }],
      inProgressCount: 1,
      slowestInProgress: null,
      budgetSummary: { dailyBudgetUsd: null, ticketsDispatchedInWindow: 2 },
      markdownSummary: "",
    };

    const dockActions = {
      openRightDockPane: vi.fn(),
      activateRightDockTab: vi.fn(),
      closeRightDockTab: vi.fn(),
      closeRightDock: vi.fn(),
      openExternalLink: vi.fn(),
    };

    render(
      <RightDockActionsContext.Provider value={dockActions}>
        <SupervisorBriefCard
          projectId="proj-1"
          initialDigest={digest}
          needsYouItems={[]}
          todaySpendUsd={null}
          defaultCollapsed={false}
        />
      </RightDockActionsContext.Provider>,
    );

    const completedBtn = screen.getByRole("button", { name: /WI-8/ });
    const riskBtn = screen.getByRole("button", { name: /WI-7/ });
    expect(completedBtn.className).toContain("gs-comm-link");
    expect(riskBtn.className).toContain("gs-comm-link");
  });
});

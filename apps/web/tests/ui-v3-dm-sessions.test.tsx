import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { OrgProjectPermissionsMap, ProjectOrgMember } from "@gamestudio/protocol";
import { MemberChatView } from "../src/components/v3/comm/MemberChatView";
import { MemberSessionList } from "../src/components/v3/comm/MemberSessionList";
import { api } from "../src/lib/api";
import type { OrgThreadV3 } from "../src/lib/api-v3/threads";
import { RightDockActionsContext } from "../src/lib/right-dock";

const NOW = 1_766_500_000_000;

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
  manage_org: true,
  edit_charter: true,
  memory_review: true,
  memory_admin: true,
  budget: false,
  template_manage: false,
  template_use: true,
};

const DEV_MEMBER: ProjectOrgMember = {
  id: "pm-dev",
  projectId: "p-1",
  memberId: "m-dev",
  kind: "bot",
  slug: "dev-zhou",
  displayName: "周程序",
  userId: null,
  orgRole: "member",
  title: "主程序 Bot",
  reportsToMemberId: null,
  permissions: PERMS,
  notifyPrefs: {},
  avatar: { presetId: "b02" },
  sourceTemplateId: null,
  sourceTemplateVersion: null,
  templateSnapshot: {},
  overrides: {},
  enabled: true,
  isActive: true,
  joinedAt: NOW,
};

const SESSIONS: OrgThreadV3[] = [
  {
    id: "dm-1",
    projectId: "p-1",
    kind: "dm",
    title: "WI-211 对象池优化",
    activeTurnStatus: "running",
    unreadCount: 2,
    lastMessagePreview: "600 单位压测 58fps",
    ownerMemberId: null,
    workItemId: null,
    isPrivate: true,
    participants: ["m-owner", "m-dev"],
    version: 1,
    createdByMemberId: "m-owner",
    createdAt: NOW,
    updatedAt: NOW,
  },
  {
    id: "item-2",
    projectId: "p-1",
    kind: "item",
    title: "WI-198 无敌帧修复",
    activeTurnStatus: "completed",
    unreadCount: 0,
    lastMessagePreview: "已关单",
    ownerMemberId: null,
    workItemId: "wi-198",
    isPrivate: false,
    participants: ["m-dev"],
    version: 1,
    createdByMemberId: "m-owner",
    createdAt: NOW - 86_400_000,
    updatedAt: NOW - 86_400_000,
  },
];

describe("MemberSessionList & MemberChatView (1v1 multi-sessions)", () => {
  beforeEach(() => {
    window.localStorage.clear();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  it("expands member row to show dm + item sessions with status, unread badge, preview, and + 新建会话", () => {
    const onSelectMember = vi.fn();
    const onNewSession = vi.fn();
    const onToggleExpand = vi.fn();

    render(
      <MemberSessionList
        members={[DEV_MEMBER]}
        threadsByMemberId={{ "m-dev": SESSIONS }}
        selectedMemberId="m-dev"
        selectedThreadId="dm-1"
        memberPrefs={{ "m-dev": { expanded: true } }}
        onSelectMember={onSelectMember}
        onNewSession={onNewSession}
        onToggleExpand={onToggleExpand}
        onOpenProfile={vi.fn()}
        onOpenAvatarPicker={vi.fn()}
        onTogglePin={vi.fn()}
        onToggleMute={vi.fn()}
      />,
    );

    expect(screen.getByTestId("comm-member-sessions-m-dev")).toBeTruthy();
    expect(screen.getByTestId("comm-session-row-dm-1").textContent).toContain("WI-211 对象池优化");
    expect(screen.getByTestId("comm-session-row-dm-1").textContent).toContain("运行中");
    expect(screen.getByTestId("comm-session-row-item-2").textContent).toContain("WI-198 无敌帧修复");
    expect(screen.getByTestId("comm-session-row-item-2").textContent).toContain("已结束");
    expect(screen.getByTestId("comm-session-unread-dm-1").textContent).toBe("2");

    fireEvent.click(screen.getByTestId("comm-session-row-item-2"));
    expect(onSelectMember).toHaveBeenCalledWith("m-dev", "item-2");

    fireEvent.click(screen.getByTestId("comm-member-new-session-m-dev"));
    expect(onNewSession).toHaveBeenCalledWith(DEV_MEMBER);
  });

  it("creates new session via header CTA, preserves drafts per session, and opens member_profile dock", async () => {
    const openRightDockPane = vi.fn();
    const onSelectSession = vi.fn();
    const onSessionCreated = vi.fn();

    vi.spyOn(api, "listOrgThreadMessages").mockResolvedValue({
      thread: SESSIONS[0]!,
      messages: [],
    });
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          thread: { ...SESSIONS[0]!, id: "dm-new", title: "与周程序的新会话" },
        }),
        { status: 201, headers: { "Content-Type": "application/json" } },
      ),
    );

    const { rerender } = render(
      <RightDockActionsContext.Provider value={{ openRightDockPane, activateRightDockTab: vi.fn(), closeRightDockTab: vi.fn(), closeRightDock: vi.fn(), openExternalLink: vi.fn() }}>
        <MemberChatView
          projectId="p-1"
          member={DEV_MEMBER}
          sessions={SESSIONS}
          activeThreadId="dm-1"
          onSelectSession={onSelectSession}
          onSessionCreated={onSessionCreated}
        />
      </RightDockActionsContext.Provider>,
    );

    // Save draft on session dm-1
    const input = screen.getByTestId("member-chat-input") as HTMLTextAreaElement;
    fireEvent.change(input, { target: { value: "保留这段压测笔记" } });

    // Switch to item-2 -> separate empty draft
    rerender(
      <RightDockActionsContext.Provider value={{ openRightDockPane, activateRightDockTab: vi.fn(), closeRightDockTab: vi.fn(), closeRightDock: vi.fn(), openExternalLink: vi.fn() }}>
        <MemberChatView
          projectId="p-1"
          member={DEV_MEMBER}
          sessions={SESSIONS}
          activeThreadId="item-2"
          onSelectSession={onSelectSession}
          onSessionCreated={onSessionCreated}
        />
      </RightDockActionsContext.Provider>,
    );
    expect((screen.getByTestId("member-chat-input") as HTMLTextAreaElement).value).toBe("");

    // Switch back to dm-1 -> draft restored
    rerender(
      <RightDockActionsContext.Provider value={{ openRightDockPane, activateRightDockTab: vi.fn(), closeRightDockTab: vi.fn(), closeRightDock: vi.fn(), openExternalLink: vi.fn() }}>
        <MemberChatView
          projectId="p-1"
          member={DEV_MEMBER}
          sessions={SESSIONS}
          activeThreadId="dm-1"
          onSelectSession={onSelectSession}
          onSessionCreated={onSessionCreated}
        />
      </RightDockActionsContext.Provider>,
    );
    expect((screen.getByTestId("member-chat-input") as HTMLTextAreaElement).value).toBe(
      "保留这段压测笔记",
    );

    // Open profile right dock via leading avatar button
    fireEvent.click(screen.getByTestId("member-chat-leading-profile-btn"));
    expect(openRightDockPane).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "member_profile",
        payload: expect.objectContaining({
          projectId: "p-1",
          memberId: "m-dev",
          initialTab: "profile",
        }),
      }),
    );

    // Create new session via title menu
    fireEvent.click(screen.getByTestId("member-chat-title-trigger"));
    fireEvent.click(await screen.findByTestId("member-chat-menu-new-session"));
    await waitFor(() => {
      expect(onSessionCreated).toHaveBeenCalled();
      expect(onSelectSession).toHaveBeenCalledWith("dm-new");
    });
  });
});

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { OrgProjectPermissionsMap, ProjectOrgMember } from "@gamestudio/protocol";
import { CommSidebar } from "../src/components/v3/comm/CommSidebar";
import { api } from "../src/lib/api";
import { RightDockActionsContext } from "../src/lib/right-dock";
import { StudioContext, type StudioContextValue } from "../src/lib/store";
import { WorkspaceV3Provider } from "../src/lib/v3/workspace-context";
import { readCommPrefs } from "../src/lib/v3/workspace-state";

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

function makeMember(memberId: string, displayName: string): ProjectOrgMember {
  return {
    id: `pm-${memberId}`,
    projectId: "p-star",
    memberId,
    kind: "bot",
    slug: memberId,
    displayName,
    userId: null,
    orgRole: "member",
    title: "AI 伙伴",
    reportsToMemberId: null,
    permissions: PERMS,
    notifyPrefs: {},
    avatar: { presetId: "b03" },
    sourceTemplateId: null,
    sourceTemplateVersion: null,
    templateSnapshot: {},
    overrides: {},
    enabled: true,
    isActive: true,
    joinedAt: NOW,
  };
}

function makeStudio(): StudioContextValue {
  return {
    authStatus: "authenticated",
    user: { id: "u-owner", username: "admin", displayName: "制作人", role: "admin" },
    currentMemberId: "m-owner",
    projects: [{ id: "p-star", name: "星际幸存者", slug: "star", engineType: "unity", priority: 1, status: "active" }],
    selectedProjectId: "p-star",
    projectViewMode: "comm",
    dispatchOverview: { projects: [], pendingDecisions: [], pendingEvolutions: [] },
    inbox: { blockers: [], gates: [] },
    globalBoardVersion: 0,
    orgInboxVersion: 0,
    orgMembersVersionByProject: {},
    orgMessagesVersionByProject: {},
    members: [],
    openProjectView: vi.fn(),
    setProjectViewMode: vi.fn(),
    bumpOrgMembersVersion: vi.fn(),
  } as unknown as StudioContextValue;
}

describe("MemberContextMenu (right-click & hover ⋯ parity, prefs, dock & avatar)", () => {
  const originalWidth = window.innerWidth;

  beforeEach(() => {
    window.localStorage.clear();
    Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: 1440 });
    vi.restoreAllMocks();
    vi.spyOn(api, "getPersonalOrgInbox").mockResolvedValue({
      memberId: "m-owner",
      needsYouItems: [],
      assignedToMeItems: [],
      ownedByMeItems: [],
      unclaimedItems: [],
      unreadDecisions: 0,
      deliveries: [],
      directorDigests: [],
    });
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ projects: [], totals: { needsYou: 0 }, needsYouWorkItems: [] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
  });

  afterEach(() => {
    cleanup();
    Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: originalWidth });
  });

  it("opens identical menu items from right-click and ⋯ button, and persists pin/mute to localStorage", async () => {
    const openRightDockPane = vi.fn();
    const members = [makeMember("m-dev", "周程序"), makeMember("m-art", "陈美术")];

    render(
      <StudioContext.Provider value={makeStudio()}>
        <WorkspaceV3Provider>
          <RightDockActionsContext.Provider value={{ openRightDockPane, activateRightDockTab: vi.fn(), closeRightDockTab: vi.fn(), closeRightDock: vi.fn(), openExternalLink: vi.fn() }}>
            <CommSidebar projectId="p-star" initialMembers={members} initialThreads={[]} />
          </RightDockActionsContext.Provider>
        </WorkspaceV3Provider>
      </StudioContext.Provider>,
    );

    // 1. Open via right-click
    fireEvent.contextMenu(screen.getByTestId("comm-member-row-m-art"), {
      clientX: 120,
      clientY: 220,
    });
    const ctxMenu = await screen.findByTestId("member-context-menu-m-art");
    const ctxLabels = Array.from(ctxMenu.querySelectorAll('[role="menuitem"]')).map((el) =>
      el.textContent?.trim(),
    );
    fireEvent.keyDown(ctxMenu, { key: "Escape" });

    // 2. Open via ⋯ button -> exact same labels
    fireEvent.click(screen.getByTestId("comm-member-more-m-art"));
    const moreMenu = await screen.findByTestId("member-context-menu-m-art");
    const moreLabels = Array.from(moreMenu.querySelectorAll('[role="menuitem"]')).map((el) =>
      el.textContent?.trim(),
    );
    expect(moreLabels).toEqual(ctxLabels);

    // 3. Pin & persist to gamestudio_v3_comm_prefs:{projectId}
    fireEvent.click(screen.getByTestId("member-menu-pin"));
    await waitFor(() => {
      expect(readCommPrefs("p-star")["m-art"]?.pinned).toBe(true);
    });

    // 4. Mute & persist
    fireEvent.click(screen.getByTestId("comm-member-more-m-art"));
    fireEvent.click(await screen.findByTestId("member-menu-mute"));
    await waitFor(() => {
      expect(readCommPrefs("p-star")["m-art"]?.muted).toBe(true);
    });

    // 5. Open memory tab in right dock
    fireEvent.click(screen.getByTestId("comm-member-more-m-art"));
    fireEvent.click(await screen.findByTestId("member-menu-memory"));
    expect(openRightDockPane).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "member_profile",
        payload: expect.objectContaining({
          projectId: "p-star",
          memberId: "m-art",
          initialTab: "memory",
        }),
      }),
    );

    // 6. Open AvatarPickerModal and save v3 preset + tone
    const patchSpy = vi.spyOn(api, "updateProjectOrgMember").mockResolvedValue({
      member: members[1]!,
    });
    vi.spyOn(api, "listProjectOrgMembers").mockResolvedValue({
      members,
      orgSettings: { orgMode: "team", autoCreateItemForL1Tickets: false },
      effectivePermissions: PERMS,
    });
    fireEvent.click(screen.getByTestId("comm-member-more-m-art"));
    fireEvent.click(await screen.findByTestId("member-menu-avatar"));
    expect(await screen.findByTestId("avatar-picker-modal")).toBeTruthy();
    fireEvent.click(screen.getByTestId("avatar-modal-preset-studio-a-ops-4-bunny-rocket"));
    fireEvent.click(screen.getByTestId("avatar-modal-apply-button"));
    await waitFor(() => {
      expect(patchSpy).toHaveBeenCalledWith("p-star", "m-art", {
        avatar: expect.objectContaining({
          presetId: "studio-a-ops-4-bunny-rocket",
          avatarId: "studio-a-ops-4-bunny-rocket",
          icon: "bot",
        }),
      });
    });
  });
});

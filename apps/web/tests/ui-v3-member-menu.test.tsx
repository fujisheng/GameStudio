import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { OrgProjectPermissionsMap, Project, ProjectOrgMember } from "@gamestudio/protocol";
import { ChatCol2Panel } from "../src/components/v3/shell/col2/ChatCol2Panel";
import * as threadsApi from "../src/lib/api-v3/threads";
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

const PROJECT_STAR = {
  id: "p-star",
  name: "星际幸存者",
  slug: "star",
  engineType: "unity",
  priority: 1,
  status: "active",
} as unknown as Project;

function makeMember(
  memberId: string,
  displayName: string,
  overrides: Partial<ProjectOrgMember> = {},
): ProjectOrgMember {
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
    ...overrides,
  };
}

function makeStudio(): StudioContextValue {
  return {
    authStatus: "authenticated",
    user: { id: "u-owner", username: "admin", displayName: "制作人", role: "admin" },
    currentMemberId: "m-owner",
    projects: [PROJECT_STAR],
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
    const members = [
      makeMember("m-dir", "星领", { orgRole: "director" }),
      makeMember("m-dev", "周程序"),
      makeMember("m-art", "陈美术"),
    ];
    vi.spyOn(api, "listProjectOrgMembers").mockResolvedValue({
      members,
      orgSettings: { orgMode: "team", autoCreateItemForL1Tickets: false },
      effectivePermissions: PERMS,
    });
    vi.spyOn(threadsApi, "listThreads").mockResolvedValue([]);
    vi.spyOn(api, "getProjectDispatch").mockResolvedValue({
      thread: { projectId: "p-star", status: "idle" } as never,
      messages: [],
      jobs: [],
      skills: [],
    });

    render(
      <StudioContext.Provider value={makeStudio()}>
        <WorkspaceV3Provider>
          <RightDockActionsContext.Provider value={{ openRightDockPane, activateRightDockTab: vi.fn(), closeRightDockTab: vi.fn(), closeRightDock: vi.fn(), openExternalLink: vi.fn() }}>
            <ChatCol2Panel projectId="p-star" project={PROJECT_STAR} />
          </RightDockActionsContext.Provider>
        </WorkspaceV3Provider>
      </StudioContext.Provider>,
    );

    // 1. Open via right-click
    const artRow = await screen.findByTestId("comm-member-row-m-art");
    fireEvent.contextMenu(artRow, {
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

    // 5. R6: Simplified menu merges profile/avatar/memory/config into single 设置 item
    fireEvent.click(screen.getByTestId("comm-member-more-m-art"));
    const simplifiedMenu = await screen.findByTestId("member-context-menu-m-art");
    expect(simplifiedMenu.querySelector('[data-testid="member-menu-profile"]')).toBeNull();
    expect(simplifiedMenu.querySelector('[data-testid="member-menu-avatar"]')).toBeNull();
    expect(simplifiedMenu.querySelector('[data-testid="member-menu-memory"]')).toBeNull();
    expect(simplifiedMenu.querySelector('[data-testid="member-menu-config"]')).toBeNull();
    fireEvent.click(await screen.findByTestId("member-menu-settings"));
    expect(openRightDockPane).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "member_profile",
        payload: expect.objectContaining({
          projectId: "p-star",
          memberId: "m-art",
          initialTab: "profile",
        }),
      }),
    );
  });
});

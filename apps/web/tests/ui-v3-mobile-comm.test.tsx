import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ProjectOrgMember } from "@gamestudio/protocol";
import type { OrgThreadV3 } from "../src/lib/api-v3/threads";
import { writeCommDraft, readCommDraft } from "../src/lib/api-v3/threads";
import { ToastProvider } from "../src/components/ui/Toast";
import { MobileCommPage } from "../src/components/v3/mobile/MobileCommPage";

const NOW = 1_766_500_000_000;

const DIRECTOR: ProjectOrgMember = {
  id: "pm-dir",
  projectId: "p-comm",
  memberId: "m-dir",
  userId: null,
  slug: "director-chen",
  kind: "bot",
  orgRole: "director",
  displayName: "主管小陈",
  title: "项目主管",
  enabled: true,
  avatar: { presetId: "b01", tone: "slate" },
} as unknown as ProjectOrgMember;

const DESIGNER: ProjectOrgMember = {
  id: "pm-des",
  projectId: "p-comm",
  memberId: "m-des",
  userId: null,
  slug: "designer-lin",
  kind: "bot",
  orgRole: "member",
  displayName: "策划林夏",
  title: "数值策划",
  enabled: true,
  avatar: { presetId: "b03", tone: "sage" },
} as unknown as ProjectOrgMember;

const GROUP_THREAD: OrgThreadV3 = {
  id: "th-grp-1",
  projectId: "p-comm",
  kind: "channel",
  title: "M2 核心战斗协作",
  description: "战斗数值与打击感讨论",
  participants: ["m-dir", "m-des"],
  ownerMemberId: "m-dir",
  createdByMemberId: "m-dir",
  workItemId: null,
  isPrivate: false,
  version: 1,
  settings: { mentionOnly: true },
  unreadCount: 2,
  lastMessagePreview: "已完成一版震屏曲线",
  createdAt: NOW,
  updatedAt: NOW,
  archivedAt: null,
};

const DM_THREAD_1: OrgThreadV3 = {
  id: "th-dm-1",
  projectId: "p-comm",
  kind: "dm",
  title: "数值公式复核",
  participants: ["m-des"],
  ownerMemberId: "m-des",
  createdByMemberId: "m-des",
  workItemId: null,
  isPrivate: true,
  version: 1,
  unreadCount: 1,
  lastMessagePreview: "暴击上限建议 75%",
  activeTurnStatus: "completed",
  createdAt: NOW,
  updatedAt: NOW,
  archivedAt: null,
};

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("UI v3 mobile communication page", () => {
  const originalWidth = window.innerWidth;

  beforeEach(() => {
    window.localStorage.clear();
    window.history.replaceState({}, "", "/");
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: 390,
    });
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes("/messages")) {
        return jsonResponse({
          thread: GROUP_THREAD,
          messages: [],
        });
      }
      if (url.includes("/org/members")) {
        return jsonResponse({ members: [DIRECTOR, DESIGNER] });
      }
      if (url.includes("/director-digest")) {
        return jsonResponse({ digest: null });
      }
      if (url.includes("/org/templates")) {
        return jsonResponse({ templates: [] });
      }
      return jsonResponse({ threads: [], items: [], messages: [], jobs: [] });
    });
  });

  afterEach(() => {
    window.history.replaceState({}, "", "/");
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: originalWidth,
    });
    vi.restoreAllMocks();
  });

  it("renders supervisor tab by default, group empty state + create group modal, and active group drill-down", async () => {
    const user = userEvent.setup();
    const onOpenCreateGroup = vi.fn();

    const { rerender } = render(
      <ToastProvider>
        <MobileCommPage
          projectId="p-comm"
          members={[DIRECTOR, DESIGNER]}
          directorMember={DIRECTOR}
          threads={[]}
          onThreadsChange={vi.fn()}
          onOpenCreateGroup={onOpenCreateGroup}
          supervisorChatSlot={<div data-testid="mock-supervisor-chat">主管对话区</div>}
        />
      </ToastProvider>,
    );

    expect(screen.getByTestId("mobile-comm-page")).toBeInTheDocument();
    const subtabs = screen.getByTestId("mobile-comm-subtabs");
    expect(within(subtabs).getByTestId("mobile-comm-tab-supervisor")).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(await screen.findByTestId("supervisor-report-view")).toBeInTheDocument();

    // Switch to groups -> empty state -> create group
    await user.click(within(subtabs).getByTestId("mobile-comm-tab-groups"));
    expect(await screen.findByTestId("comm-group-empty-state")).toBeInTheDocument();
    await user.click(screen.getByTestId("comm-empty-create-group-btn"));
    expect(onOpenCreateGroup).toHaveBeenCalledTimes(1);

    // Rerender with an active group thread -> drill into GroupChatView & back
    rerender(
      <ToastProvider>
        <MobileCommPage
          projectId="p-comm"
          members={[DIRECTOR, DESIGNER]}
          directorMember={DIRECTOR}
          threads={[GROUP_THREAD]}
          onThreadsChange={vi.fn()}
          onOpenCreateGroup={onOpenCreateGroup}
          supervisorChatSlot={<div data-testid="mock-supervisor-chat">主管对话区</div>}
        />
      </ToastProvider>,
    );

    const detailEvents: boolean[] = [];
    const onDetailEvent = (ev: Event) => {
      detailEvents.push(Boolean((ev as CustomEvent<{ inDetail?: boolean }>).detail?.inDetail));
    };
    window.addEventListener("gs:mobile-comm-detail-change", onDetailEvent);
    try {
      await user.click(await screen.findByTestId(`comm-group-row-${GROUP_THREAD.id}`));
      expect(await screen.findByTestId("group-chat-view")).toBeInTheDocument();
      expect(screen.queryByTestId("mobile-comm-detail-header")).toBeNull();
      expect(detailEvents.at(-1)).toBe(true);

      await user.click(await screen.findByTestId("unified-chat-header-back"));
      expect(screen.getByTestId(`comm-group-row-${GROUP_THREAD.id}`)).toBeInTheDocument();
      expect(detailEvents.at(-1)).toBe(false);
    } finally {
      window.removeEventListener("gs:mobile-comm-detail-change", onDetailEvent);
    }
  });

  it("supports member multi-session expand, more ActionSheet, avatar picker sheet, add member, and draft persistence", async () => {
    const user = userEvent.setup();
    writeCommDraft("p-comm", `dm:${DESIGNER.memberId}:${DM_THREAD_1.id}`, "未发出的草稿内容");

    render(
      <ToastProvider>
        <MobileCommPage
          projectId="p-comm"
          members={[DIRECTOR, DESIGNER]}
          directorMember={DIRECTOR}
          threads={[DM_THREAD_1]}
          onThreadsChange={vi.fn()}
          onOpenCreateGroup={vi.fn()}
          supervisorChatSlot={<div data-testid="mock-supervisor-chat">主管对话区</div>}
        />
      </ToastProvider>,
    );

    await user.click(screen.getByTestId("mobile-comm-tab-members"));
    expect(await screen.findByTestId("comm-member-session-list")).toBeInTheDocument();

    // Expand member sessions
    await user.click(screen.getByTestId(`comm-member-expand-${DESIGNER.memberId}`));
    expect(await screen.findByTestId(`comm-session-row-${DM_THREAD_1.id}`)).toBeInTheDocument();

    // Open mobile ActionSheet via more button
    await user.click(screen.getByTestId(`comm-member-more-${DESIGNER.memberId}`));
    const sheet = await screen.findByRole("dialog");
    expect(sheet).toBeInTheDocument();
    await user.click(within(sheet).getByTestId("member-menu-avatar"));
    expect(await screen.findByTestId("avatar-picker-modal")).toBeInTheDocument();
    await user.click(screen.getByTestId("avatar-picker-modal-close"));
    await waitFor(() => {
      expect(screen.queryByTestId("avatar-picker-modal")).toBeNull();
    });

    // Open add member modal
    await user.click(screen.getByTestId("mobile-comm-add-member-btn"));
    expect(await screen.findByTestId("add-member-modal")).toBeInTheDocument();
    fireEvent.keyDown(document, { key: "Escape" });

    // Enter DM chat and verify draft preserved
    await user.click(screen.getByTestId(`comm-session-row-${DM_THREAD_1.id}`));
    expect(await screen.findByTestId("member-chat-view")).toBeInTheDocument();
    expect(readCommDraft("p-comm", `dm:${DESIGNER.memberId}:${DM_THREAD_1.id}`)).toBe(
      "未发出的草稿内容",
    );
  });
});

import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ProjectOrgMember } from "@gamestudio/protocol";
import { api, type WorkerJob } from "../src/lib/api";
import type { OrgThreadV3 } from "../src/lib/api-v3/threads";
import { writeCommDraft, readCommDraft } from "../src/lib/api-v3/threads";
import { StudioContext, type StudioContextValue } from "../src/lib/store";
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

describe("UI v3 mobile communication page (Orca bot tree)", () => {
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

  it("hides empty groups section, exposes create menu, and preserves single-back GroupChatView & Supervisor drill-down", async () => {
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
    expect(screen.queryByTestId("mobile-comm-group-channels")).toBeNull();
    expect(screen.queryByTestId("comm-group-empty-state")).toBeNull();
    expect(screen.queryByTestId("mobile-comm-group-humans")).toBeNull();
    expect(screen.getByTestId("mobile-comm-group-bots")).toBeInTheDocument();

    // [+] menu offers both 添加成员 & 新建群聊
    await user.click(screen.getByTestId("mobile-comm-add-menu-trigger"));
    expect(await screen.findByTestId("mobile-comm-add-member-btn")).toHaveTextContent("添加成员");
    await user.click(screen.getByTestId("mobile-comm-create-group-btn"));
    expect(onOpenCreateGroup).toHaveBeenCalledTimes(1);

    // Rerender with an active group thread -> 群聊 section appears & single-back drill-down works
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

    expect(screen.getByTestId("mobile-comm-group-channels")).toBeInTheDocument();
    expect(screen.getByTestId(`mobile-comm-group-unread-dot-${GROUP_THREAD.id}`)).toBeInTheDocument();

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

      // Supervisor 主聊天 drill-down uses single UnifiedChatHeader back bar
      if (!screen.queryByTestId(`mobile-comm-bot-main-${DIRECTOR.memberId}`)) {
        await user.click(screen.getByTestId("mobile-comm-supervisor-expand"));
      }
      await user.click(screen.getByTestId(`mobile-comm-bot-main-${DIRECTOR.memberId}`));
      expect(await screen.findByTestId("supervisor-report-view")).toBeInTheDocument();
      expect(screen.queryByTestId("mobile-comm-detail-header")).toBeNull();
      expect(detailEvents.at(-1)).toBe(true);

      await user.click(await screen.findByTestId("unified-chat-header-back"));
      expect(screen.getByTestId("mobile-comm-group-bots")).toBeInTheDocument();
      expect(detailEvents.at(-1)).toBe(false);
    } finally {
      window.removeEventListener("gs:mobile-comm-detail-change", onDetailEvent);
    }
  });

  it("nests child workers under parent/supervisor bots, supports ActionSheet, avatar picker, add member, and draft persistence", async () => {
    const user = userEvent.setup();
    const openWorkerLiveSession = vi.fn();
    writeCommDraft("p-comm", `dm:${DESIGNER.memberId}:${DM_THREAD_1.id}`, "未发出的草稿内容");

    const runningDesignerJob = {
      id: "job-des-run",
      projectId: "p-comm",
      taskTitle: "战斗公式压测",
      roleLabel: "策划",
      ownerMemberId: DESIGNER.memberId,
      status: "running",
      createdAt: Date.now() - 2 * 60_000,
      updatedAt: Date.now() - 30_000,
      finishedAt: null,
    } as unknown as WorkerJob;
    const doneDesignerJob = {
      id: "job-des-done",
      projectId: "p-comm",
      taskTitle: "旧数值校验",
      roleLabel: "策划",
      ownerMemberId: DESIGNER.memberId,
      status: "done",
      createdAt: Date.now() - 25 * 60_000,
      updatedAt: Date.now() - 19 * 60_000,
      finishedAt: Date.now() - 19 * 60_000,
    } as unknown as WorkerJob;
    const orphanSupJob = {
      id: "job-sup-orphan",
      projectId: "p-comm",
      taskTitle: "孤立任务兜底",
      roleLabel: "程序",
      ownerMemberId: null,
      status: "done",
      createdAt: Date.now() - 12 * 60_000,
      updatedAt: Date.now() - 2 * 60_000,
      finishedAt: Date.now() - 2 * 60_000,
    } as unknown as WorkerJob;

    vi.spyOn(api, "getProjectDispatch").mockResolvedValue({
      thread: { projectId: "p-comm", status: "working" } as never,
      messages: [],
      jobs: [doneDesignerJob, runningDesignerJob, orphanSupJob],
      skills: [],
    });

    const mockStudio = {
      projects: [{ id: "p-comm", name: "星际幸存者" }],
      currentMemberId: "m-owner",
      user: { id: "u-owner" },
      dispatchVersionByProject: {},
      liveWorkerActivityByTicketId: {},
      dagByProject: {},
      focusedWorkerSessionJobId: null,
      openWorkerLiveSession,
      bumpOrgMembersVersion: vi.fn(),
    } as unknown as StudioContextValue;

    render(
      <StudioContext.Provider value={mockStudio}>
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
        </ToastProvider>
      </StudioContext.Provider>,
    );

    // Designer auto-expands with running ring + 主聊天 + DM session + running worker pinned before done worker
    expect(await screen.findByTestId(`mobile-bot-running-ring-${DESIGNER.memberId}`)).toBeInTheDocument();
    const desChildren = await screen.findByTestId(`comm-member-sessions-${DESIGNER.memberId}`);
    expect(within(desChildren).getByTestId(`mobile-comm-bot-main-${DESIGNER.memberId}`)).toHaveTextContent("主聊天");
    expect(within(desChildren).getByTestId(`comm-session-row-${DM_THREAD_1.id}`)).toBeInTheDocument();
    const desWorkerIds = within(desChildren)
      .getAllByTestId(/^mobile-comm-worker-job-/)
      .map((el) => el.getAttribute("data-testid"));
    expect(desWorkerIds).toEqual([
      "mobile-comm-worker-job-des-run",
      "mobile-comm-worker-job-des-done",
    ]);
    expect(within(desChildren).getByTestId("mobile-comm-worker-spinner-job-des-run")).toBeInTheDocument();
    expect(within(desChildren).getByTestId("mobile-comm-worker-time-job-des-done")).toHaveTextContent("19分钟");

    // Orphaned worker falls back under Supervisor Bot
    const supChildren = await screen.findByTestId("mobile-comm-supervisor-children");
    expect(within(supChildren).getByTestId("mobile-comm-worker-job-sup-orphan")).toHaveAttribute(
      "data-parent-bot-id",
      DIRECTOR.memberId,
    );
    expect(within(supChildren).getByTestId("mobile-comm-worker-time-job-sup-orphan")).toHaveTextContent("2分钟");

    // Tap running worker -> opens live worker session
    await user.click(within(desChildren).getByTestId("mobile-comm-worker-job-des-run"));
    expect(openWorkerLiveSession).toHaveBeenCalledWith("job-des-run", {
      projectId: "p-comm",
      returnView: "comm",
      replace: false,
      target: "center",
    });

    // Open mobile ActionSheet via more button -> single 设置 entry (no split avatar/memory/config items)
    await user.click(screen.getByTestId(`comm-member-more-${DESIGNER.memberId}`));
    const sheet = await screen.findByRole("dialog");
    expect(sheet).toBeInTheDocument();
    expect(within(sheet).getByTestId("member-menu-settings")).toHaveTextContent("设置");
    expect(within(sheet).queryByTestId("member-menu-avatar")).toBeNull();
    expect(within(sheet).queryByTestId("member-menu-memory")).toBeNull();
    expect(within(sheet).queryByTestId("member-menu-config")).toBeNull();
    expect(within(sheet).queryByTestId("member-menu-profile")).toBeNull();
    await user.click(within(sheet).getByTestId("member-menu-settings"));
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });

    // Open add member modal from [+] menu
    await user.click(screen.getByTestId("mobile-comm-add-menu-trigger"));
    await user.click(await screen.findByTestId("mobile-comm-add-member-btn"));
    expect(await screen.findByTestId("add-member-modal")).toBeInTheDocument();
    fireEvent.keyDown(document, { key: "Escape" });

    // Enter DM chat and verify draft preserved & single back header
    await user.click(screen.getByTestId(`comm-session-row-${DM_THREAD_1.id}`));
    expect(await screen.findByTestId("member-chat-view")).toBeInTheDocument();
    expect(screen.queryByTestId("mobile-comm-detail-header")).toBeNull();
    expect(await screen.findByTestId("unified-chat-header-back")).toBeInTheDocument();
    expect(readCommDraft("p-comm", `dm:${DESIGNER.memberId}:${DM_THREAD_1.id}`)).toBe(
      "未发出的草稿内容",
    );
  });

  it("removes category group headers, enlarges avatars to 40px with bot badges, and places subtle always-tappable expand chevron on the right", async () => {
    const idleBot: ProjectOrgMember = {
      ...DESIGNER,
      id: "pm-art",
      memberId: "m-art",
      slug: "art-chen",
      displayName: "陈美术",
      title: "主美",
      avatar: { presetId: "b04", tone: "sand" },
    } as unknown as ProjectOrgMember;
    const humanLin: ProjectOrgMember = {
      ...DESIGNER,
      id: "pm-lin",
      memberId: "m-lin",
      slug: "lin-ce",
      kind: "human",
      displayName: "林策",
      title: "协作成员",
      avatar: { presetId: "h03", tone: "slate" },
    } as unknown as ProjectOrgMember;
    const runningDesignerJob = {
      id: "job-mob-run",
      projectId: "p-comm",
      taskTitle: "移动端合批校验",
      roleLabel: "策划",
      ownerMemberId: DESIGNER.memberId,
      status: "running",
      createdAt: Date.now() - 60_000,
      updatedAt: Date.now() - 10_000,
      finishedAt: null,
    } as unknown as WorkerJob;

    vi.spyOn(api, "getProjectDispatch").mockResolvedValue({
      thread: { projectId: "p-comm", status: "working" } as never,
      messages: [],
      jobs: [runningDesignerJob],
      skills: [],
    });

    const user = userEvent.setup();
    render(
      <ToastProvider>
        <MobileCommPage
          projectId="p-comm"
          members={[DIRECTOR, DESIGNER, idleBot, humanLin]}
          directorMember={DIRECTOR}
          threads={[GROUP_THREAD, DM_THREAD_1]}
          onThreadsChange={vi.fn()}
          onOpenCreateGroup={vi.fn()}
          supervisorChatSlot={<div data-testid="mock-supervisor-chat">主管对话区</div>}
        />
      </ToastProvider>,
    );

    const page = screen.getByTestId("mobile-comm-page");
    expect(within(page).getByTestId("mobile-comm-group-channels")).toBeInTheDocument();
    expect(within(page).getByTestId("mobile-comm-group-bots")).toBeInTheDocument();
    expect(within(page).getByTestId("mobile-comm-group-humans")).toBeInTheDocument();

    // No category headings rendered
    expect(within(page).queryByText("机器人")).toBeNull();
    expect(within(page).queryByText("协作成员")).toBeNull();
    expect(within(page).queryByText("群聊")).toBeNull();

    // Enlarged 40px circular avatars
    const desRow = await screen.findByTestId(`comm-member-row-${DESIGNER.memberId}`);
    const desAvatar = desRow.querySelector('[data-avatar-kind="bot"]') as HTMLElement;
    expect(desAvatar.className).toContain("h-[40px]");
    expect(desAvatar.className).toContain("w-[40px]");
    expect(desAvatar.className).toContain("rounded-full");
    expect(desAvatar).toHaveAttribute("data-avatar-shape", "circle");
    expect(desAvatar.querySelector('circle[data-avatar-frame="bot"]')).not.toBeNull();
    expect(desAvatar.querySelector('rect[data-avatar-frame]')).toBeNull();

    const linRow = await screen.findByTestId(`comm-member-row-${humanLin.memberId}`);
    const linAvatar = linRow.querySelector('[data-avatar-kind="human"]') as HTMLElement;
    expect(linAvatar.className).toContain("h-[40px]");
    expect(linAvatar.className).toContain("w-[40px]");
    expect(linAvatar.className).toContain("rounded-full");
    expect(linAvatar).toHaveAttribute("data-avatar-shape", "circle");
    expect(linAvatar.querySelector('circle[data-avatar-frame="human"]')).not.toBeNull();
    expect(linAvatar.querySelector('rect[data-avatar-frame]')).toBeNull();

    // Bottom-left bot badge + bottom-right running ring on running bot; absent on human
    const desBadge = within(desRow).getByTestId(`mobile-bot-identity-badge-${DESIGNER.memberId}`);
    expect(desBadge.querySelector('svg[data-studio-icon="bot"]')).not.toBeNull();
    expect(within(desRow).getByTestId(`mobile-bot-running-ring-${DESIGNER.memberId}`)).toBeInTheDocument();
    expect(linRow.querySelector('[data-avatar-identity-badge="bot"]')).toBeNull();

    // Right-side expand button on touch: follows avatar & stays visible/tappable (no opacity-0 / pointer-events-none)
    const desExpandBtn = within(desRow).getByTestId(`comm-member-expand-${DESIGNER.memberId}`);
    expect(Boolean(desAvatar.compareDocumentPosition(desExpandBtn) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
    expect(desExpandBtn.className).not.toContain("opacity-0");
    expect(desExpandBtn.className).not.toContain("pointer-events-none");
    expect(desExpandBtn).toHaveAttribute("aria-expanded", "true");

    // Idle bot (0 sessions, 0 workers) renders no expand button
    expect(screen.queryByTestId(`comm-member-expand-${idleBot.memberId}`)).toBeNull();

    // Toggling mobile expand button collapses/expands subtree
    await user.click(desExpandBtn);
    await waitFor(() => {
      expect(screen.queryByTestId(`comm-member-sessions-${DESIGNER.memberId}`)).toBeNull();
    });
    expect(desExpandBtn).toHaveAttribute("aria-expanded", "false");
  });
});

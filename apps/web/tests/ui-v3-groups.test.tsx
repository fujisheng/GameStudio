import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { OrgMessage, OrgProjectPermissionsMap, ProjectOrgMember } from "@gamestudio/protocol";
import { CreateGroupModal } from "../src/components/v3/comm/CreateGroupModal";
import { GroupChatView } from "../src/components/v3/comm/GroupChatView";
import { GroupEmptyState } from "../src/components/v3/comm/GroupEmptyState";
import { OrgMessageCard } from "../src/components/v3/comm/OrgMessageCard";
import { ThreadRepliesPane } from "../src/components/v3/comm/ThreadRepliesPane";
import { api } from "../src/lib/api";
import {
  archiveThread,
  createGroup,
  createMemberSession,
  listThreads,
  restoreThread,
  updateThread,
  type OrgThreadV3,
} from "../src/lib/api-v3/threads";
import { RightDockActionsContext, type RightDockPaneRenderContext, type OrgThreadPanePayload } from "../src/lib/right-dock";

const NOW = 1_766_500_000_000;

const PERMS: OrgProjectPermissionsMap = {
  message: true,
  edit_items: true,
  claim: true,
  plan_schedule: false,
  manage_timeline: false,
  assign: false,
  dispatch: false,
  approve_merge: true,
  approve_gate: false,
  manage_org: true,
  edit_charter: true,
  memory_review: true,
  memory_admin: true,
  budget: false,
  template_manage: false,
  template_use: true,
};

const MEMBERS: ProjectOrgMember[] = [
  {
    id: "pm-1",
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
  },
  {
    id: "pm-2",
    projectId: "p-1",
    memberId: "m-lin",
    kind: "human",
    slug: "lin-ce",
    displayName: "林策",
    userId: "u-lin",
    orgRole: "member",
    title: "协作成员",
    reportsToMemberId: null,
    permissions: PERMS,
    notifyPrefs: {},
    avatar: { presetId: "h03" },
    sourceTemplateId: null,
    sourceTemplateVersion: null,
    templateSnapshot: {},
    overrides: {},
    enabled: true,
    isActive: true,
    joinedAt: NOW,
  },
];

const GROUP_THREAD: OrgThreadV3 = {
  id: "th-grp-1",
  projectId: "p-1",
  kind: "channel",
  title: "M2 核心战斗协作",
  description: "合成数值与压测",
  settings: { mentionOnly: true },
  ownerMemberId: null,
  workItemId: null,
  isPrivate: false,
  participants: ["m-dev", "m-lin"],
  version: 1,
  createdByMemberId: "m-lin",
  createdAt: NOW,
  updatedAt: NOW,
};

function makeJsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("lib/api-v3/threads client contract", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("sends query params and defensively filters client-side on listThreads", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      makeJsonResponse({
        threads: [
          { ...GROUP_THREAD, id: "t-chan", kind: "channel", participants: ["m-dev"] },
          { ...GROUP_THREAD, id: "t-dm-dev", kind: "dm", participants: ["m-dev"], updatedAt: NOW + 10 },
          { ...GROUP_THREAD, id: "t-dm-other", kind: "dm", participants: ["m-other"] },
          { ...GROUP_THREAD, id: "t-arch", kind: "dm", participants: ["m-dev"], archivedAt: NOW },
        ],
      }),
    );

    const res = await listThreads("p-1", { memberId: "m-dev", kinds: ["dm"] });
    const calledUrl = String(fetchSpy.mock.calls[0]![0]);
    expect(calledUrl).toContain("memberId=m-dev");
    expect(calledUrl).toContain("kinds=dm");
    expect(res.map((t) => t.id)).toEqual(["t-dm-dev"]);
  });

  it("creates group with explicit mentionOnly:true, updates thread with addParticipants/expectedVersion, archives and restores via P3-B routes, and creates member session", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      if (method === "POST" && url.endsWith("/org/threads")) {
        const body = JSON.parse(String(init?.body ?? "{}"));
        return makeJsonResponse({
          thread: { ...GROUP_THREAD, ...body, id: "th-new" },
        }, 201);
      }
      if (method === "PATCH" && url.includes("/org/threads/th-grp-1")) {
        const body = JSON.parse(String(init?.body ?? "{}"));
        return makeJsonResponse({ thread: { ...GROUP_THREAD, ...body } });
      }
      if (method === "POST" && url.endsWith("/org/threads/th-grp-1/archive")) {
        return makeJsonResponse({ thread: { ...GROUP_THREAD, archivedAt: NOW } });
      }
      if (method === "POST" && url.endsWith("/org/threads/th-grp-1/restore")) {
        return makeJsonResponse({ thread: { ...GROUP_THREAD, archivedAt: null } });
      }
      return makeJsonResponse({});
    });

    const created = await createGroup("p-1", {
      title: "数值评审",
      description: "讨论平衡",
      participants: ["m-dev"],
    });
    expect(created.id).toBe("th-new");
    expect(created.settings?.mentionOnly).toBe(true);
    const createCallBody = JSON.parse(String(fetchSpy.mock.calls[0]?.[1]?.body ?? "{}"));
    expect(createCallBody.settings).toEqual({ mentionOnly: true });

    const updated = await updateThread("p-1", "th-grp-1", {
      title: "新名称",
      addParticipants: ["m-art"],
      expectedVersion: 2,
    });
    expect(updated.title).toBe("新名称");
    const patchCallBody = JSON.parse(String(fetchSpy.mock.calls[1]?.[1]?.body ?? "{}"));
    expect(patchCallBody).toMatchObject({
      title: "新名称",
      addParticipants: ["m-art"],
      expectedVersion: 2,
    });

    const archived = await archiveThread("p-1", "th-grp-1");
    expect(archived.archived).toBe(true);
    expect(archived.thread?.archivedAt).toBe(NOW);
    expect(
      fetchSpy.mock.calls.some(
        ([u, init]) => String(u).endsWith("/org/threads/th-grp-1/archive") && init?.method === "POST",
      ),
    ).toBe(true);

    const restored = await restoreThread("p-1", "th-grp-1");
    expect(restored.archivedAt).toBeNull();
    expect(
      fetchSpy.mock.calls.some(
        ([u, init]) => String(u).endsWith("/org/threads/th-grp-1/restore") && init?.method === "POST",
      ),
    ).toBe(true);

    const dm = await createMemberSession("p-1", "m-dev", "压测排查", "m-owner");
    expect(dm.kind).toBe("dm");
    expect(dm.participants).toEqual(["m-owner", "m-dev"]);
  });
});

describe("Group empty state, CreateGroupModal, GroupChatView, OrgMessageCard & ThreadRepliesPane", () => {
  beforeEach(() => {
    window.localStorage.clear();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  it("GroupEmptyState fires onCreateGroup", () => {
    const onCreateGroup = vi.fn();
    render(<GroupEmptyState onCreateGroup={onCreateGroup} />);
    fireEvent.click(screen.getByTestId("comm-empty-create-group-btn"));
    expect(onCreateGroup).toHaveBeenCalledTimes(1);
  });

  it("validates CreateGroupModal (required title, <=120 chars, >=1 member, mentionOnly default true)", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      makeJsonResponse({ thread: { ...GROUP_THREAD, id: "th-created" } }, 201),
    );
    const onCreated = vi.fn();
    const onClose = vi.fn();

    render(
      <CreateGroupModal
        open
        projectId="p-1"
        members={MEMBERS}
        onCreated={onCreated}
        onClose={onClose}
      />,
    );

    const mentionCheckbox = screen.getByTestId("create-group-mention-only") as HTMLInputElement;
    expect(mentionCheckbox.checked).toBe(true);

    // Empty title keeps submit button disabled (P1-07)
    const submitBtn = screen.getByTestId("create-group-submit-btn");
    expect(submitBtn).toBeDisabled();

    // >120 chars shows inline alert hint and keeps submit disabled
    fireEvent.change(screen.getByTestId("create-group-title-input"), {
      target: { value: "群".repeat(121) },
    });
    expect(await screen.findByTestId("create-group-title-limit-hint")).toHaveTextContent("120");
    expect(submitBtn).toBeDisabled();

    // 0 participants keeps submit disabled
    fireEvent.change(screen.getByTestId("create-group-title-input"), {
      target: { value: "出包验收" },
    });
    expect(submitBtn).toBeDisabled();

    // Valid title + participant enables submit
    fireEvent.click(screen.getByTestId("create-group-member-m-dev"));
    expect(submitBtn).not.toBeDisabled();
    fireEvent.click(submitBtn);
    await waitFor(() => {
      expect(onCreated).toHaveBeenCalledTimes(1);
      expect(onClose).toHaveBeenCalledTimes(1);
    });
    const postBody = JSON.parse(String(fetchSpy.mock.calls[0]![1]?.body));
    expect(postBody).toMatchObject({
      kind: "channel",
      title: "出包验收",
      participants: ["m-dev"],
      settings: { mentionOnly: true },
    });
  });

  it("supports @ autocomplete, reply dock open, draft persistence across remount and send error", async () => {
    const openRightDockPane = vi.fn();
    const rootMsg: OrgMessage = {
      id: "msg-root",
      projectId: "p-1",
      threadId: GROUP_THREAD.id,
      msgType: "chat",
      authorMemberId: "m-dev",
      authorUserId: null,
      authorDisplayName: "周程序",
      authorKind: "bot",
      replyToMessageId: null,
      workItemId: "wi-211",
      subject: "",
      bodyMd: "对象池压测结果 58fps",
      payload: { itemKey: "WI-211", itemTitle: "敌兵波次压测", itemStatus: "in_progress" },
      hopCount: 0,
      idempotencyKey: null,
      version: 1,
      createdAt: NOW,
    };
    const replyMsg: OrgMessage = {
      ...rootMsg,
      id: "msg-reply-1",
      replyToMessageId: "msg-root",
      bodyMd: "低配档上限建议 320",
      workItemId: null,
      payload: {},
    };

    vi.spyOn(api, "listOrgThreadMessages").mockResolvedValue({
      thread: GROUP_THREAD,
      messages: [rootMsg, replyMsg],
    });
    const postSpy = vi
      .spyOn(api, "postOrgThreadMessage")
      .mockRejectedValueOnce(new Error("网络断开"))
      .mockResolvedValue({ message: rootMsg, deliveries: [], deduplicated: false });

    const { unmount } = render(
      <RightDockActionsContext.Provider value={{ openRightDockPane, activateRightDockTab: vi.fn(), closeRightDockTab: vi.fn(), closeRightDock: vi.fn(), openExternalLink: vi.fn() }}>
        <GroupChatView projectId="p-1" thread={GROUP_THREAD} members={MEMBERS} />
      </RightDockActionsContext.Provider>,
    );

    await waitFor(() => expect(screen.getByTestId("group-msg-msg-root")).toBeTruthy());

    // Reply pill opens org_thread dock pane
    fireEvent.click(screen.getByTestId("group-msg-replies-msg-root"));
    expect(openRightDockPane).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "org_thread",
        payload: expect.objectContaining({
          projectId: "p-1",
          threadId: GROUP_THREAD.id,
          rootMessageId: "msg-root",
        }),
      }),
    );

    // @ autocomplete
    const input = screen.getByTestId("group-chat-input") as HTMLTextAreaElement;
    fireEvent.change(input, { target: { value: "@dev" } });
    expect(await screen.findByTestId("org-mention-autocomplete")).toBeTruthy();
    fireEvent.click(screen.getByTestId("mention-opt-mem:m-dev"));
    expect(input.value).toBe("@dev-zhou ");

    // Draft survives send failure
    fireEvent.change(input, { target: { value: "@dev-zhou 请贴 Diff" } });
    fireEvent.click(screen.getByTestId("group-chat-send-btn"));
    expect(await screen.findByTestId("group-chat-send-error")).toHaveTextContent("网络断开");
    expect(input.value).toBe("@dev-zhou 请贴 Diff");

    // Draft survives unmount/remount
    unmount();
    render(
      <RightDockActionsContext.Provider value={{ openRightDockPane, activateRightDockTab: vi.fn(), closeRightDockTab: vi.fn(), closeRightDock: vi.fn(), openExternalLink: vi.fn() }}>
        <GroupChatView projectId="p-1" thread={GROUP_THREAD} members={MEMBERS} />
      </RightDockActionsContext.Provider>,
    );
    expect((screen.getByTestId("group-chat-input") as HTMLTextAreaElement).value).toBe(
      "@dev-zhou 请贴 Diff",
    );

    fireEvent.click(screen.getByTestId("group-chat-send-btn"));
    await waitFor(() =>
      expect(postSpy).toHaveBeenCalledWith("p-1", GROUP_THREAD.id, {
        msgType: "chat",
        subject: "",
        bodyMd: "@dev-zhou 请贴 Diff",
      }),
    );
  });

  it("OrgMessageCard handles merge approve/discard and degrades cleanly without ticketId", async () => {
    const approveSpy = vi.spyOn(api, "approveTicketMerge").mockResolvedValue({
      mergeItem: {} as never,
    });
    const msgWithTicket: OrgMessage = {
      id: "m-diff-1",
      projectId: "p-1",
      threadId: GROUP_THREAD.id,
      msgType: "chat",
      authorMemberId: "m-dev",
      authorUserId: null,
      replyToMessageId: null,
      workItemId: null,
      subject: "",
      bodyMd: "Diff",
      payload: {
        card: "ticket_merge",
        ticketId: "tk-1",
        taskId: "task-1",
        filePath: "Assets/EnemyWavePool.cs",
        additions: 12,
        deletions: 4,
        diffLines: ["- var x = new List<int>();", "+ _buf.Clear();"],
      },
      hopCount: 0,
      idempotencyKey: null,
      version: 1,
      createdAt: NOW,
    };
    const msgNoTicket: OrgMessage = {
      ...msgWithTicket,
      id: "m-diff-2",
      payload: {
        card: "ticket_merge",
        filePath: "Assets/Wave.cs",
        diffLines: ["+ // no ticket"],
      },
    };

    render(
      <>
        <OrgMessageCard projectId="p-1" message={msgWithTicket} />
        <OrgMessageCard projectId="p-1" message={msgNoTicket} />
      </>,
    );

    fireEvent.click(screen.getByTestId("org-msg-merge-approve-m-diff-1"));
    await waitFor(() => expect(approveSpy).toHaveBeenCalledWith("p-1", "tk-1"));

    expect(screen.queryByTestId("org-msg-merge-approve-m-diff-2")).toBeNull();
    expect(screen.getByTestId("org-msg-diff-card-m-diff-2").textContent).toContain("暂无可审批工单");
  });

  it("OrgMessageCard uses non-directional auxiliary panel fallback copy when diffLines and summary are absent", () => {
    const msgEmpty: OrgMessage = {
      id: "m-diff-empty",
      projectId: "p-1",
      threadId: GROUP_THREAD.id,
      msgType: "chat",
      authorMemberId: "m-dev",
      authorUserId: null,
      replyToMessageId: null,
      workItemId: null,
      subject: "",
      bodyMd: "Diff",
      payload: {
        card: "ticket_merge",
        filePath: "Assets/Empty.cs",
      },
      hopCount: 0,
      idempotencyKey: null,
      version: 1,
      createdAt: NOW,
    };

    render(<OrgMessageCard projectId="p-1" message={msgEmpty} />);
    const cardText = screen.getByTestId("org-msg-diff-card-m-diff-empty").textContent ?? "";
    expect(cardText).toContain("可打开辅助面板查看完整变更或任务报告。");
    expect(cardText).not.toContain("可打开右侧");
  });

  it("ThreadRepliesPane posts reply with replyToMessageId", async () => {
    const rootMsg: OrgMessage = {
      id: "msg-r",
      projectId: "p-1",
      threadId: GROUP_THREAD.id,
      msgType: "chat",
      authorMemberId: "m-dev",
      authorUserId: null,
      authorDisplayName: "周程序",
      authorKind: "bot",
      replyToMessageId: null,
      workItemId: null,
      subject: "",
      bodyMd: "主贴内容",
      payload: {},
      hopCount: 0,
      idempotencyKey: null,
      version: 1,
      createdAt: NOW,
    };
    vi.spyOn(api, "listOrgThreadMessages").mockResolvedValue({
      thread: GROUP_THREAD,
      messages: [rootMsg],
    });
    vi.spyOn(api, "listProjectOrgMembers").mockResolvedValue({
      members: MEMBERS,
      orgSettings: { orgMode: "team", autoCreateItemForL1Tickets: false },
      effectivePermissions: PERMS,
    });
    vi.spyOn(api, "listWorkItems").mockResolvedValue({ items: [] });
    const postSpy = vi.spyOn(api, "postOrgThreadMessage").mockResolvedValue({
      message: { ...rootMsg, id: "msg-r2", replyToMessageId: "msg-r", bodyMd: "收到" },
      deliveries: [],
      deduplicated: false,
    });

    const ctx: RightDockPaneRenderContext<OrgThreadPanePayload> = {
      tab: {
        id: "t-dock",
        kind: "org_thread",
        singletonKey: "org_thread:p-1:th-grp-1:msg-r",
        payload: { projectId: "p-1", threadId: GROUP_THREAD.id, rootMessageId: "msg-r" },
        openedAt: NOW,
      },
      payload: { projectId: "p-1", threadId: GROUP_THREAD.id, rootMessageId: "msg-r" },
      active: true,
      wide: false,
      isMobileViewport: false,
      openPane: () => "t-dock",
      updateTab: vi.fn(),
      closeTab: vi.fn(),
      closeDock: vi.fn(),
      toggleWide: vi.fn(),
    };

    render(<ThreadRepliesPane {...ctx} />);
    await waitFor(() => expect(screen.getByText("主贴内容")).toBeTruthy());

    fireEvent.change(screen.getByTestId("thread-reply-input"), { target: { value: "收到" } });
    fireEvent.click(screen.getByTestId("thread-reply-send-btn"));
    await waitFor(() =>
      expect(postSpy).toHaveBeenCalledWith("p-1", GROUP_THREAD.id, {
        msgType: "chat",
        subject: "",
        bodyMd: "收到",
        replyToMessageId: "msg-r",
      }),
    );
  });
});

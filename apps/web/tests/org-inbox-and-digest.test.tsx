import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { DirectorDailyDigest, OrgInboxMessageItem, ProjectOrgMember } from "@gamestudio/protocol";
import { api } from "../src/lib/api";

const mockStudio = {
  projects: [{ id: "p-1", name: "星尘塔防", slug: "stardust", engineType: "unity", status: "active" }],
  selectedProjectId: "all",
  globalBoardVersion: 0,
  dispatchOverview: { pendingDecisions: [], pendingEvolutions: [] },
  inbox: { blockers: [], gates: [] },
  orgInboxVersion: 0,
  orgMessagesVersionByProject: {},
  bumpWorkItemsVersion: vi.fn(),
  openProjectChat: vi.fn(),
  setActiveTab: vi.fn(),
  markDecisionResolved: vi.fn(),
  refreshRuntimeAndDispatch: vi.fn(),
};

vi.mock("../src/lib/store", () => ({
  useStudio: () => mockStudio,
  useOptionalStudio: () => mockStudio,
}));

import { QuickTriageView } from "../src/components/QuickTriageView";
import { DirectorDigestCard } from "../src/components/team/DirectorDigestCard";
import { OrgThreadsPanel } from "../src/components/team/OrgThreadsPanel";

const NOW = Date.UTC(2026, 11, 23, 8, 0, 0);

const SAMPLE_DIGEST: DirectorDailyDigest = {
  projectId: "p-1",
  dateKey: "2026-12-23",
  generatedAt: NOW,
  windowHours: 24,
  directorMemberId: "bot-dir",
  directorName: "项目总管",
  needsYou: [{ itemId: "wi-1", number: 1, title: "确认登录页主视觉", status: "needs_you" }],
  completed: [{ itemId: "wi-2", number: 2, title: "图标切图完成", status: "done", ticketCount: 1 }],
  risksAndBlocked: [{ itemId: "wi-3", number: 3, title: "iOS 签名", status: "blocked", note: "缺证书" }],
  inProgressCount: 2,
  slowestInProgress: {
    itemId: "wi-4",
    number: 4,
    title: "战斗数值联调",
    status: "in_progress",
    ageHours: 18,
  },
  budgetSummary: { dailyBudgetUsd: 20, ticketsDispatchedInWindow: 3 },
  markdownSummary: "",
};

const MENTION_ITEM: OrgInboxMessageItem = {
  delivery: {
    id: "odel-1",
    projectId: "p-1",
    threadId: "th-1",
    messageId: "omsg-1",
    recipientMemberId: "m-owner",
    recipientUserId: "u-admin",
    reason: "mention",
    wakeRequested: true,
    status: "unread",
    heldReason: null,
    readAt: null,
    actedAt: null,
    version: 1,
    createdAt: NOW,
    updatedAt: NOW,
  },
  message: {
    id: "omsg-1",
    projectId: "p-1",
    threadId: "th-1",
    msgType: "question",
    authorMemberId: "m-art",
    authorUserId: "u-art",
    authorDisplayName: "主美小李",
    replyToMessageId: null,
    workItemId: null,
    subject: "配色确认",
    bodyMd: "@制作人 请确认暗色主题金属光泽",
    payload: {},
    hopCount: 0,
    idempotencyKey: null,
    version: 1,
    createdAt: NOW,
  },
  threadTitle: "研发频道",
  threadKind: "channel",
  projectName: "星尘塔防",
};

const DIGEST_ITEM: OrgInboxMessageItem = {
  delivery: {
    ...MENTION_ITEM.delivery,
    id: "odel-dig",
    messageId: "omsg-dig",
    reason: "digest",
  },
  message: {
    ...MENTION_ITEM.message,
    id: "omsg-dig",
    msgType: "report",
    subject: "项目总管日报 · 2026-12-23",
    bodyMd: "summary",
    payload: { isDigest: true, digest: SAMPLE_DIGEST },
  },
  threadTitle: "项目总管对话",
  threadKind: "home",
  projectName: "星尘塔防",
};

describe("QuickTriageView @/inbox, DirectorDigestCard & OrgThreadsPanel", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("displays @ mentions and director digest in QuickTriageView and marks deliveries read/acted", async () => {
    vi.spyOn(api, "getPersonalOrgInbox").mockResolvedValue({
      memberId: "m-owner",
      needsYouItems: [],
      assignedToMeItems: [],
      ownedByMeItems: [],
      unclaimedItems: [],
      unreadDecisions: 0,
      deliveries: [MENTION_ITEM],
      directorDigests: [DIGEST_ITEM],
      unreadMentions: 1,
      unreadMessages: 2,
    });
    const actSpy = vi.spyOn(api, "actOnOrgDelivery").mockResolvedValue({
      delivery: { ...MENTION_ITEM.delivery, status: "acted", version: 2 },
    });
    const markAllSpy = vi
      .spyOn(api, "markAllOrgDeliveriesRead")
      .mockResolvedValue({ ok: true, updatedCount: 2 });

    render(<QuickTriageView />);

    await waitFor(() => {
      expect(screen.getByTestId("inbox-section-needs-me")).toBeTruthy();
      expect(screen.getByTestId("inbox-item-org_message:omsg-1")).toBeTruthy();
      expect(screen.getByTestId("inbox-section-updates")).toBeTruthy();
      expect(screen.getByTestId("inbox-item-digest:omsg-dig")).toBeTruthy();
      expect(screen.getAllByText(/星尘塔防/).length).toBeGreaterThanOrEqual(2);
    });

    fireEvent.click(screen.getByTestId("inbox-action-primary-org_message:omsg-1"));
    await waitFor(() => expect(actSpy).toHaveBeenCalledWith("omsg-1", "act", 1), {
      timeout: 4500,
    });

    fireEvent.click(screen.getByTestId("inbox-mark-all-read-btn"));
    await waitFor(() => expect(markAllSpy).toHaveBeenCalled(), {
      timeout: 4500,
    });
  });

  it("renders DirectorDigestCard sections and supports manual inbox delivery", async () => {
    const deliverSpy = vi.spyOn(api, "deliverDirectorDailyDigest").mockResolvedValue({
      digest: SAMPLE_DIGEST,
      delivered: true,
      message: null,
    });

    render(<DirectorDigestCard projectId="p-1" initialDigest={SAMPLE_DIGEST} />);
    expect(screen.getByTestId("director-digest-card")).toBeTruthy();
    expect(screen.getByText(/需要你决定 \(1\)/)).toBeTruthy();
    expect(screen.getByText(/已完成 \(1\)/)).toBeTruthy();
    expect(screen.getByText(/风险与阻塞 \(1\)/)).toBeTruthy();
    expect(screen.getByText(/最慢：#4 战斗数值联调/)).toBeTruthy();

    fireEvent.click(screen.getByTestId("director-digest-deliver-btn"));
    await waitFor(() => expect(deliverSpy).toHaveBeenCalledWith("p-1", true));
  });

  it("supports @ mention chips and posting messages inside OrgThreadsPanel", async () => {
    const members: ProjectOrgMember[] = [
      {
        id: "pm-1",
        projectId: "p-1",
        memberId: "m-art",
        kind: "human",
        slug: "art-li",
        displayName: "主美小李",
        userId: "u-art",
        orgRole: "member",
        title: "主美",
        reportsToMemberId: null,
        permissions: {
          message: true,
          edit_items: true,
          claim: true,
          plan_schedule: false,
          manage_timeline: false,
          assign: false,
          dispatch: false,
          approve_merge: false,
          approve_gate: false,
          manage_org: false,
          edit_charter: false,
          memory_review: false,
          memory_admin: false,
          budget: false,
          template_manage: false,
          template_use: true,
        },
        notifyPrefs: {},
        avatar: {},
        sourceTemplateId: null,
        sourceTemplateVersion: null,
        templateSnapshot: {},
        overrides: {},
        enabled: true,
        isActive: true,
        joinedAt: NOW,
      },
    ];

    vi.spyOn(api, "listOrgThreads").mockResolvedValue({
      threads: [
        {
          id: "th-1",
          projectId: "p-1",
          kind: "channel",
          title: "研发频道",
          ownerMemberId: null,
          workItemId: null,
          isPrivate: false,
          participants: [],
          version: 1,
          createdByMemberId: null,
          createdAt: NOW,
          updatedAt: NOW,
        },
      ],
    });
    vi.spyOn(api, "listOrgThreadMessages").mockResolvedValue({
      thread: {
        id: "th-1",
        projectId: "p-1",
        kind: "channel",
        title: "研发频道",
        ownerMemberId: null,
        workItemId: null,
        isPrivate: false,
        participants: [],
        version: 1,
        createdByMemberId: null,
        createdAt: NOW,
        updatedAt: NOW,
      },
      messages: [],
    });
    const postSpy = vi.spyOn(api, "postOrgThreadMessage").mockResolvedValue({
      message: MENTION_ITEM.message,
      deliveries: [],
      deduplicated: false,
    });

    render(<OrgThreadsPanel projectId="p-1" members={members} />);
    await waitFor(() => expect(screen.getByText("研发频道")).toBeTruthy());

    fireEvent.click(screen.getByText("@主美小李"));
    const input = screen.getByTestId("org-thread-msg-input") as HTMLInputElement;
    expect(input.value).toContain("@art-li");

    fireEvent.change(input, { target: { value: "@art-li 请看图标" } });
    fireEvent.click(screen.getByTestId("org-thread-send-btn"));
    await waitFor(() =>
      expect(postSpy).toHaveBeenCalledWith("p-1", "th-1", {
        msgType: "chat",
        subject: "",
        bodyMd: "@art-li 请看图标",
      }),
    );
  });
});

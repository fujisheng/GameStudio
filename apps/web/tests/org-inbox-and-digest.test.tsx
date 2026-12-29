import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { DirectorDailyDigest, OrgInboxMessageItem } from "@gamestudio/protocol";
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

describe("QuickTriageView @/inbox", () => {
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
      .spyOn(api, "markAllInboxRead")
      .mockResolvedValue({
        ok: true,
        updatedDeliveriesCount: 2,
        scopeKey: "*",
        readAllBeforeTs: Date.now(),
        clearedUnreadOverrides: 0,
        readState: { watermarkByScope: {}, itemOverrides: {} },
      });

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
});

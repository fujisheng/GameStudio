import { describe, expect, it } from "vitest";
import {
  assertBotToolSurfaceReadOnlyAndCoordination,
  evaluateOrgMessageWake,
  formatDirectorDailyDigestMarkdown,
  parseOrgMentions,
  type OrgMessageType,
} from "../src/org-bus.js";

describe("org-bus wake matrix, mentions, digest & tool surface", () => {
  it("parses @ mentions while ignoring emails and deduplicating @all / @所有人", () => {
    const mentions = parseOrgMentions(
      "请 @all 与 @所有人 看一下，@role:qa 和 @template:starter-director 以及 @art-bot 核对；联系 foo@example.com 不算。",
    );
    expect(mentions).toEqual([
      { raw: "@all", kind: "all", key: "all" },
      { raw: "@role:qa", kind: "role", key: "qa" },
      { raw: "@template:starter-director", kind: "template", key: "starter-director" },
      { raw: "@art-bot", kind: "member", key: "art-bot" },
    ]);
    expect(parseOrgMentions("@所有人 请查收")).toEqual([
      { raw: "@所有人", kind: "all", key: "all" },
    ]);
  });

  it("enforces wake matrix invariants: status never wakes, @all never wakes bots, bots never self-wake", () => {
    const allTypes: OrgMessageType[] = [
      "chat",
      "question",
      "answer",
      "assign",
      "handoff",
      "status",
      "report",
      "escalation",
      "decision",
      "system",
    ];

    for (const msgType of allTypes) {
      // status NEVER wakes anyone under any condition
      if (msgType === "status") {
        expect(
          evaluateOrgMessageWake({
            msgType,
            senderKind: "human",
            recipientKind: "bot",
            deliveryReason: "direct",
            threadKind: "home",
          }).shouldWake,
        ).toBe(false);
        expect(
          evaluateOrgMessageWake({
            msgType,
            senderKind: "bot",
            recipientKind: "human",
            deliveryReason: "mention",
            threadKind: "channel",
          }).shouldWake,
        ).toBe(false);
      }

      // @all NEVER wakes bots
      const allBot = evaluateOrgMessageWake({
        msgType,
        senderKind: "human",
        recipientKind: "bot",
        deliveryReason: "all_mention",
        threadKind: "channel",
      });
      expect(allBot.shouldWake).toBe(false);

      // Bots NEVER self-wake
      const selfBot = evaluateOrgMessageWake({
        msgType,
        senderKind: "bot",
        recipientKind: "bot",
        deliveryReason: "direct",
        threadKind: "home",
        isSelf: true,
      });
      expect(selfBot.shouldWake).toBe(false);
      expect(selfBot.heldReason).toBe("self_wake_forbidden");
    }

    // Bot-to-bot chat NEVER wakes
    expect(
      evaluateOrgMessageWake({
        msgType: "chat",
        senderKind: "bot",
        recipientKind: "bot",
        deliveryReason: "mention",
        threadKind: "channel",
      }).shouldWake,
    ).toBe(false);

    // Human direct chat to bot in home thread wakes bot
    expect(
      evaluateOrgMessageWake({
        msgType: "chat",
        senderKind: "human",
        recipientKind: "bot",
        deliveryReason: "direct",
        threadKind: "home",
      }).shouldWake,
    ).toBe(true);

    // question / handoff / assign / decision / escalation wake recipient
    for (const t of ["question", "answer", "assign", "handoff", "escalation", "decision"] as const) {
      expect(
        evaluateOrgMessageWake({
          msgType: t,
          senderKind: "human",
          recipientKind: "bot",
          deliveryReason: "direct",
          threadKind: "item",
        }).shouldWake,
      ).toBe(true);
      expect(
        evaluateOrgMessageWake({
          msgType: t,
          senderKind: "bot",
          recipientKind: "human",
          deliveryReason: "direct",
          threadKind: "item",
        }).shouldWake,
      ).toBe(true);
    }

    // report only wakes when hasNeedsYou is true
    expect(
      evaluateOrgMessageWake({
        msgType: "report",
        senderKind: "bot",
        recipientKind: "human",
        deliveryReason: "direct",
        threadKind: "home",
        hasNeedsYou: false,
      }).shouldWake,
    ).toBe(false);
    expect(
      evaluateOrgMessageWake({
        msgType: "report",
        senderKind: "bot",
        recipientKind: "human",
        deliveryReason: "digest",
        threadKind: "home",
        hasNeedsYou: true,
      }).shouldWake,
    ).toBe(true);

    // @all notifies humans (non-status)
    const allHuman = evaluateOrgMessageWake({
      msgType: "chat",
      senderKind: "human",
      recipientKind: "human",
      deliveryReason: "all_mention",
      threadKind: "channel",
    });
    expect(allHuman.shouldDeliver).toBe(true);
    expect(allHuman.shouldWake).toBe(true);
  });

  it("formats Director daily digest into canonical 4 sections", () => {
    const md = formatDirectorDailyDigestMarkdown({
      projectId: "p-1",
      dateKey: "2026-12-23",
      generatedAt: Date.now(),
      windowHours: 24,
      directorMemberId: "bot-dir",
      directorName: "项目总管",
      needsYou: [
        { itemId: "wi-1", number: 1, title: "确认登录页文案", status: "needs_you", note: "需要二选一" },
      ],
      completed: [
        { itemId: "wi-2", number: 2, title: "完成背包图标切图", status: "done", ticketCount: 1 },
      ],
      risksAndBlocked: [
        { itemId: "wi-3", number: 3, title: "打包脚本签名", status: "blocked", note: "缺证书" },
      ],
      inProgressCount: 2,
      slowestInProgress: {
        itemId: "wi-4",
        number: 4,
        title: "战斗数值联调",
        status: "in_progress",
        ageHours: 36,
      },
      budgetSummary: {
        dailyBudgetUsd: 20,
        ticketsDispatchedInWindow: 3,
      },
      markdownSummary: "",
    });

    expect(md).toContain("【需要你决定】");
    expect(md).toContain("item:1");
    expect(md).toContain("【已完成】");
    expect(md).toContain("item:2");
    expect(md).toContain("【风险与阻塞】");
    expect(md).toContain("item:3");
    expect(md).toContain("【进行中】");
    expect(md).toContain("item:4");
  });

  it("validates bot tool surface rejects execution tools", () => {
    expect(
      assertBotToolSurfaceReadOnlyAndCoordination(["coord_list_tickets", "coord_route", "coord_reply"])
        .valid,
    ).toBe(true);

    const bad = assertBotToolSurfaceReadOnlyAndCoordination(["coord_route", "shell", "write_file"]);
    expect(bad.valid).toBe(false);
    expect(bad.forbiddenTools).toEqual(["shell", "write_file"]);
  });
});

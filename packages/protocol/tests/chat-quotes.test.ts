import { describe, expect, it } from "vitest";
import {
  CHAT_MESSAGE_MAX_QUOTES,
  ChatQuoteSchema,
  SendDispatchMessageSchema,
  SendGlobalDispatchMessageSchema,
  SendWorkerMessageSchema,
  WorkerStreamEntrySchema,
  auditCoordinatorBoundary,
  composeWorkerDirectMessageWithQuotes,
  deriveEffectiveTextWithQuotes,
  extractChatQuotesFromPayload,
  formatChatQuotesForPrompt,
  hasSendableChatQuoteContent,
  type ChatQuote,
} from "../src/index.js";

function makeSampleQuote(overrides: Partial<ChatQuote> = {}): ChatQuote {
  return {
    id: overrides.id ?? "qt-sample-1",
    sourceSession: overrides.sourceSession ?? "project_dispatch",
    scope: overrides.scope ?? "selection",
    targetKind: overrides.targetKind ?? "assistant_message",
    targetId: overrides.targetId ?? "msg-assistant-1",
    ...(overrides.subTargetId ? { subTargetId: overrides.subTargetId } : {}),
    sourceLabel: overrides.sourceLabel ?? "总控回复",
    ...(overrides.title ? { title: overrides.title } : {}),
    quoteText: overrides.quoteText ?? "建议把主按钮间距收紧到 12px",
    ...(overrides.prefixText ? { prefixText: overrides.prefixText } : {}),
    ...(overrides.suffixText ? { suffixText: overrides.suffixText } : {}),
    ...(overrides.meta ? { meta: overrides.meta } : {}),
    intent: overrides.intent ?? "default",
    ...(overrides.note !== undefined ? { note: overrides.note } : {}),
  };
}

describe("@gamestudio/protocol chat-quotes contracts (TDD)", () => {
  it("validates selection, full-message, and card quotes across sessions and rejects invalid boundaries", () => {
    expect(CHAT_MESSAGE_MAX_QUOTES).toBe(6);

    const selectionQuote = ChatQuoteSchema.parse(
      makeSampleQuote({
        scope: "selection",
        targetKind: "assistant_message",
        prefixText: "视觉部分：",
        suffixText: "，避免拥挤",
      }),
    );
    expect(selectionQuote.scope).toBe("selection");
    expect(selectionQuote.intent).toBe("default");

    const messageQuote = ChatQuoteSchema.parse(
      makeSampleQuote({
        id: "qt-msg-1",
        scope: "message",
        targetKind: "user_message",
        sourceLabel: "制作人原话",
        quoteText: "优先支持移动端安全区和单手操作",
        intent: "note",
        note: "只做补充说明，暂不改逻辑",
      }),
    );
    expect(messageQuote.scope).toBe("message");
    expect(messageQuote.intent).toBe("note");

    const cardKinds = [
      "decision_card",
      "outcome_card",
      "progress_capsule",
      "status_card",
      "worker_card",
      "error_card",
      "explore_plan",
      "task_report",
      "wiki_doc",
      "process_artifact",
    ] as const;

    for (const targetKind of cardKinds) {
      const sourceSession =
        targetKind === "progress_capsule"
          ? "global_dispatch"
          : targetKind === "task_report"
            ? "task_report"
            : targetKind === "wiki_doc" || targetKind === "process_artifact"
              ? "wiki_doc"
              : "project_dispatch";
      const cardQuote = ChatQuoteSchema.parse(
        makeSampleQuote({
          id: `qt-card-${targetKind}`,
          sourceSession,
          scope: "card",
          targetKind,
          targetId: `card-${targetKind}`,
          sourceLabel: "总控卡片",
          title: `卡片标题 ${targetKind}`,
          quoteText: "这是整张卡片的关键摘要内容",
          intent: "task",
          note: "按这张卡片直接落地",
        }),
      );
      expect(cardQuote.scope).toBe("card");
      expect(cardQuote.targetKind).toBe(targetKind);
      expect(cardQuote.sourceSession).toBe(sourceSession);
    }

    // 拒绝空 quoteText 或超长字段
    expect(
      ChatQuoteSchema.safeParse(makeSampleQuote({ quoteText: "   " })).success,
    ).toBe(false);
    expect(
      ChatQuoteSchema.safeParse(
        makeSampleQuote({ quoteText: "a".repeat(1601) }),
      ).success,
    ).toBe(false);
    expect(
      ChatQuoteSchema.safeParse(makeSampleQuote({ note: "n".repeat(1001) }))
        .success,
    ).toBe(false);
  });

  it("extends SendDispatchMessageSchema, SendGlobalDispatchMessageSchema, and SendWorkerMessageSchema with quotes while staying backward compatible", () => {
    // 1. 项目总控：带正文 + quotes、空正文 + note quote、空正文 + 无 note quote 拒绝、超 6 条拒绝
    const dispatchWithNoteOnly = SendDispatchMessageSchema.parse({
      text: "   ",
      quotes: [
        makeSampleQuote({
          scope: "card",
          targetKind: "decision_card",
          intent: "task",
          note: "按选项 A 执行并补充单测",
        }),
      ],
    });
    expect(dispatchWithNoteOnly.text).toBe("");
    expect(dispatchWithNoteOnly.quotes).toHaveLength(1);

    expect(
      SendDispatchMessageSchema.safeParse({
        text: "   ",
        quotes: [makeSampleQuote({ note: "   " })],
      }).success,
    ).toBe(false);

    const tooManyQuotes = Array.from(
      { length: CHAT_MESSAGE_MAX_QUOTES + 1 },
      (_, idx) => makeSampleQuote({ id: `qt-${idx}` }),
    );
    expect(
      SendDispatchMessageSchema.safeParse({
        text: "太多引用",
        quotes: tooManyQuotes,
      }).success,
    ).toBe(false);

    // 2. 全局总控
    const globalWithQuotes = SendGlobalDispatchMessageSchema.parse({
      text: "",
      targetProjectIds: ["proj-a"],
      quotes: [
        makeSampleQuote({
          sourceSession: "global_dispatch",
          scope: "card",
          targetKind: "progress_capsule",
          title: "跨项目调度进度",
          intent: "note",
          note: "先只关注 proj-a 的验收",
        }),
      ],
    });
    expect(globalWithQuotes.quotes).toHaveLength(1);
    expect(
      SendGlobalDispatchMessageSchema.safeParse({
        text: " ",
        quotes: [makeSampleQuote()],
      }).success,
    ).toBe(false);

    // 3. 子 Worker 会话
    const workerLegacy = SendWorkerMessageSchema.parse({
      message: "  继续修测试  ",
    });
    expect(workerLegacy.message).toBe("继续修测试");
    expect(workerLegacy.interrupt).toBe(false);

    const workerNoteOnly = SendWorkerMessageSchema.parse({
      message: " ",
      interrupt: true,
      quotes: [
        makeSampleQuote({
          sourceSession: "worker_session",
          scope: "selection",
          targetKind: "worker_assistant",
          sourceLabel: "Worker 回复",
          note: "这段边界条件需要加上空数组兜底",
        }),
      ],
    });
    expect(workerNoteOnly.message).toBe("");
    expect(workerNoteOnly.interrupt).toBe(true);
    expect(workerNoteOnly.quotes).toHaveLength(1);

    expect(
      SendWorkerMessageSchema.safeParse({
        message: "   ",
        quotes: [makeSampleQuote()],
      }).success,
    ).toBe(false);

    // 4. WorkerStreamEntrySchema 支持可选 quotes 字段
    const entry = WorkerStreamEntrySchema.parse({
      id: "wse-1",
      ticketId: "tkt-1",
      assignmentId: null,
      seq: 1,
      role: "user",
      kind: "user_prompt",
      subject: "human_reply",
      body: "请按这段引用处理",
      quotes: [
        makeSampleQuote({
          sourceSession: "worker_session",
          scope: "message",
          targetKind: "worker_progress",
        }),
      ],
      createdAt: 1_765_000_000_000,
      updatedAt: 1_765_000_000_000,
    });
    expect(entry.quotes).toHaveLength(1);
  });

  it("formats chat quotes for prompts safely without violating coordinator role boundary", () => {
    const quotes: ChatQuote[] = [
      makeSampleQuote({
        id: "qt-card-1",
        scope: "card",
        targetKind: "decision_card",
        targetId: "msg-card-9",
        sourceLabel: "决策确认卡",
        title: "是否开启离线缓存",
        quoteText: "选项 A：开启本地缓存；选项 B：仅内存保存",
        intent: "task",
        note: "选择选项 A 并作为工单约束",
      }),
      makeSampleQuote({
        id: "qt-sel-2",
        scope: "selection",
        targetKind: "assistant_message",
        targetId: "msg-ast-4",
        sourceLabel: "总控回复",
        quoteText: "登录态过期时回到首页",
        intent: "note",
        note: "只是提醒不要漏掉这个边界",
      }),
    ];

    const formatted = formatChatQuotesForPrompt(quotes, {
      channel: "coordinator",
    });
    expect(formatted).toContain("决策确认卡");
    expect(formatted).toContain("是否开启离线缓存");
    expect(formatted).toContain("msg-card-9");
    expect(formatted).toContain("选择选项 A 并作为工单约束");
    expect(formatted).toContain("转为任务");
    expect(formatted).toContain("仅作注释");

    const audit = auditCoordinatorBoundary({
      channel: "coord_route_mandate",
      text: formatted,
      producerTexts: [formatted],
    });
    expect(audit.allowed).toBe(true);
    expect(audit.violations).toHaveLength(0);
    const reportAndWikiQuotes: ChatQuote[] = [
      makeSampleQuote({
        id: "qt-rep-1",
        sourceSession: "task_report",
        scope: "card",
        targetKind: "task_report",
        targetId: "tkt-combat-01",
        sourceLabel: "任务报告",
        title: "打击感调优报告",
        quoteText: "已完成 4 帧受击顿帧验证。",
        meta: { taskId: "tkt-combat-01", roleLabel: "战斗策划" },
      }),
      makeSampleQuote({
        id: "qt-wiki-1",
        sourceSession: "wiki_doc",
        scope: "selection",
        targetKind: "wiki_doc",
        targetId: "docs/design/combat.md",
        sourceLabel: "Wiki 文档",
        title: "战斗系统策划案",
        quoteText: "轻击硬直窗口为 120ms",
        meta: { docPath: "docs/design/combat.md", sectionLabel: "核心帧数表" },
      }),
      makeSampleQuote({
        id: "qt-proc-1",
        sourceSession: "task_report",
        scope: "card",
        targetKind: "process_artifact",
        targetId: "docs/reports/audit.md",
        sourceLabel: "过程产物",
        title: "专项自检记录",
        quoteText: "验证全部通过",
        meta: { docPath: "docs/reports/audit.md", sourceTaskId: "tkt-combat-01" },
      }),
    ];

    const reportFormatted = formatChatQuotesForPrompt(reportAndWikiQuotes, {
      channel: "coordinator",
    });
    expect(reportFormatted).toContain("tkt-combat-01");
    expect(reportFormatted).toContain("docs/design/combat.md");
    expect(reportFormatted).toContain("docs/reports/audit.md");
    expect(reportFormatted).toContain("打击感调优报告");
    expect(reportFormatted).toContain("轻击硬直窗口为 120ms");

    const reportAudit = auditCoordinatorBoundary({
      channel: "coord_route_mandate",
      text: reportFormatted,
      producerTexts: [reportFormatted],
    });
    expect(reportAudit.allowed).toBe(true);
    expect(reportAudit.violations).toHaveLength(0);
  });

  it("composes worker direct message with quotes cleanly and handles empty/extract helpers", () => {
    const cleanOnly = composeWorkerDirectMessageWithQuotes("  检查第 3 步  ", []);
    expect(cleanOnly).toBe("检查第 3 步");

    const q = makeSampleQuote({
      sourceSession: "worker_session",
      scope: "selection",
      targetKind: "worker_assistant",
      targetId: "wse-22",
      sourceLabel: "Worker 回复",
      quoteText: "normalizePayload 会跳过 undefined 字段",
      note: "这里改成显式保留空数组",
    });
    const combined = composeWorkerDirectMessageWithQuotes("请立刻修复", [q]);
    expect(combined).toContain("Worker 回复");
    expect(combined).toContain("wse-22");
    expect(combined).toContain("normalizePayload 会跳过 undefined 字段");
    expect(combined).toContain("这里改成显式保留空数组");
    expect(combined).toContain("请立刻修复");

    const noteOnlyCombined = composeWorkerDirectMessageWithQuotes("", [q]);
    expect(noteOnlyCombined).toContain("这里改成显式保留空数组");

    expect(hasSendableChatQuoteContent("", [])).toBe(false);
    expect(hasSendableChatQuoteContent(" ", [makeSampleQuote()])).toBe(false);
    expect(hasSendableChatQuoteContent(" ", [q])).toBe(true);
    expect(deriveEffectiveTextWithQuotes("", [q])).toContain(
      "这里改成显式保留空数组",
    );

    const extracted = extractChatQuotesFromPayload({
      quotes: [q, { invalid: true }],
    });
    expect(extracted).toHaveLength(1);
    expect(extracted[0]?.id).toBe(q.id);
    expect(extractChatQuotesFromPayload(null)).toEqual([]);
  });
});

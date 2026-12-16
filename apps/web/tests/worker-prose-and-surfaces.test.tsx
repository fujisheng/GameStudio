import fs from "node:fs";
import path from "node:path";
import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { WorkerStreamEntry } from "@gamestudio/protocol";
import {
  normalizePlainProseText,
  normalizeWorkerProseMarkdown,
  splitPlainProseParagraphs,
} from "../src/lib/worker-prose";
import { computeScrollFeatherState } from "../src/lib/scroll-feather";
import { WorkerLiveChatPanel } from "../src/components/WorkerLiveChatPanel";

const WEB_ROOT = path.resolve(__dirname, "..");

function makeEntry(overrides: Partial<WorkerStreamEntry> = {}): WorkerStreamEntry {
  const now = 1_765_600_000_000;
  return {
    id: overrides.id ?? "wse-1",
    ticketId: "tkt-1",
    assignmentId: "asg-1",
    seq: overrides.seq ?? 1,
    role: overrides.role ?? "assistant",
    kind: overrides.kind ?? "assistant_message",
    subject: overrides.subject ?? "message",
    body: overrides.body ?? "",
    streaming: false,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

describe("1. Worker Prose Normalization & Paragraph Rhythm", () => {
  it("strips leading and trailing blank lines and collapses 3+ blank lines to single paragraph break", () => {
    const raw = "\n\n\n  \n第一段已完成骨架检查。\n\n\n\n第二段准备运行单测验证。\n\n\n";
    expect(normalizeWorkerProseMarkdown(raw)).toBe(
      "第一段已完成骨架检查。\n\n第二段准备运行单测验证。",
    );

    expect(normalizePlainProseText("\n\n第一行说明。\n\n\n\n第二行补充。\n\n")).toBe(
      "第一行说明。\n\n第二行补充。",
    );
    expect(splitPlainProseParagraphs("\n\n第一段。\n\n\n第二段。\n\n")).toEqual([
      "第一段。",
      "第二段。",
    ]);
  });

  it("separates dense single-newline Worker prose lines and stuck block markers into clear paragraphs", () => {
    const raw = [
      "",
      "已完成第一阶段的界面配色排查，发现多个装饰图标和历史状态卡仍使用高饱和彩色文字，影响信息主次阅读。",
      "接下来我会统一收口为四级白灰阶令牌，并清理设置中心和任务报告中的冗长解释文案。",
      "## 具体改造计划",
      "- 建立按需触发的帮助提示浮层组件",
      "- 收敛长文本并优化滚动列表边缘过渡",
    ].join("\n");

    const normalized = normalizeWorkerProseMarkdown(raw);
    expect(normalized).toContain(
      "已完成第一阶段的界面配色排查，发现多个装饰图标和历史状态卡仍使用高饱和彩色文字，影响信息主次阅读。\n\n接下来我会统一收口为四级白灰阶令牌，并清理设置中心和任务报告中的冗长解释文案。",
    );
    expect(normalized).toContain(
      "并清理设置中心和任务报告中的冗长解释文案。\n\n## 具体改造计划",
    );
    expect(normalized).not.toMatch(/^\n/);
  });

  it("preserves fenced code blocks, tight lists, and Markdown tables verbatim", () => {
    const raw = [
      "",
      "```ts",
      "",
      "function keepBlankInsideFence() {",
      "",
      "  return 42;",
      "}",
      "```",
      "",
      "| 列 A | 列 B |",
      "| --- | --- |",
      "| 值 1 | 值 2 |",
      "",
      "- 列表项一",
      "- 列表项二",
    ].join("\n");

    const normalized = normalizeWorkerProseMarkdown(raw);
    expect(normalized).toContain("function keepBlankInsideFence() {\n\n  return 42;\n}");
    expect(normalized).toContain("| 列 A | 列 B |\n| --- | --- |\n| 值 1 | 值 2 |");
    expect(normalized).toContain("- 列表项一\n- 列表项二");
  });

  it("renders WorkerLiveChatPanel assistant prose with .gs-worker-prose, zero leading empty gaps, and distinct paragraph nodes", () => {
    const entries: WorkerStreamEntry[] = [
      makeEntry({
        id: "msg-prose",
        seq: 1,
        body: [
          "",
          "",
          "已完成核心布局审计，左树导航和右侧检查栏保持并排停靠规范不变。",
          "下面继续把 Worker 输出正文梳理出清晰段落间距，避免前后空行导致的排版断裂。",
          "",
          "- 完成第一阶段排版清理",
          "- 完成第二阶段视觉回归",
        ].join("\n"),
      }),
      makeEntry({
        id: "tool-1",
        seq: 2,
        kind: "tool_call",
        toolCallId: "tc-1",
        toolTitle: "read_file",
        toolKind: "read",
        toolStatus: "completed",
        toolInputSummary: "apps/web/src/index.css",
      }),
    ];

    render(
      <WorkerLiveChatPanel
        projectId="proj-1"
        variant="canvas"
        taskTitle="排版测试"
        roleLabel="Frontend Polish"
        jobStatus="running"
        entries={entries}
        rawLogs={[]}
        loading={false}
        showRawLogs={false}
        onToggleRawLogs={vi.fn()}
        onRefresh={vi.fn()}
        liveActivity={null}
        canSendMessage={false}
        cannotSendReason={null}
        showComposer={false}
        draftText=""
        onDraftChange={vi.fn()}
        sending={false}
        onSend={vi.fn()}
      />,
    );

    const stream = screen.getByTestId("worker-chat-stream");
    expect(stream.className).toContain("gs-scroll-feather");

    const proseContainer = stream.querySelector(".gs-worker-prose");
    expect(proseContainer).not.toBeNull();

    const paragraphs = proseContainer!.querySelectorAll("p");
    expect(paragraphs.length).toBeGreaterThanOrEqual(2);
    expect(paragraphs[0]!.textContent).toContain("已完成核心布局审计");
    expect(paragraphs[1]!.textContent).toContain("下面继续把 Worker 输出正文");
  });
});

describe("2. Scroll Feather State, Translucent Glass Tokens & De-Boxed Docs CSS", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("computes scroll feather edges accurately across non-overflow, top, middle, and bottom states", () => {
    expect(
      computeScrollFeatherState({ scrollTop: 0, scrollHeight: 400, clientHeight: 400 }),
    ).toBe("none");
    expect(
      computeScrollFeatherState({ scrollTop: 0, scrollHeight: 800, clientHeight: 400 }),
    ).toBe("bottom");
    expect(
      computeScrollFeatherState({ scrollTop: 120, scrollHeight: 800, clientHeight: 400 }),
    ).toBe("both");
    expect(
      computeScrollFeatherState({ scrollTop: 398, scrollHeight: 800, clientHeight: 400 }),
    ).toBe("top");
  });

  it("defines translucent glass tokens, scroll feather masks, de-boxed doc surfaces, and clean diff tokens in index.css", () => {
    const indexCss = fs.readFileSync(path.join(WEB_ROOT, "src/index.css"), "utf8");

    for (const token of [
      "--gs-glass-popover:",
      "--gs-glass-surface:",
      "--gs-glass-composer:",
      "--gs-glass-border:",
      "--gs-glass-blur:",
      ".gs-glass-popover",
      ".gs-help-popover",
      ".gs-help-trigger",
      ".gs-scroll-feather",
      'data-feather="top"',
      'data-feather="bottom"',
      'data-feather="both"',
      ".gs-doc-surface",
      ".gs-doc-section",
      ".gs-doc-entry",
      ".gs-worker-prose",
    ]) {
      expect(indexCss, `index.css should define ${token}`).toContain(token);
    }

    // Remove legacy hardcoded pastel hex override in .gs-diff-line-*
    expect(indexCss).not.toContain("#a7f3d0");
    expect(indexCss).not.toContain("#fecdd3");
    expect(indexCss).not.toContain("#bfdbfe");

    // Ensure -webkit-backdrop-filter precedes unprefixed backdrop-filter so LightningCSS keeps standard blur()
    const mobileCss = fs.readFileSync(
      path.join(WEB_ROOT, "src/styles/mobile-app.css"),
      "utf8",
    );
    const badPrefixOrder = /(^|\n)\s*backdrop-filter:[^;\n]+;\s*\n\s*-webkit-backdrop-filter:/m;
    expect(indexCss).not.toMatch(badPrefixOrder);
    expect(mobileCss).not.toMatch(badPrefixOrder);
  });
});

/**
 * @vitest-environment jsdom
 */
import fs from "node:fs";
import path from "node:path";
import { useRef } from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { MergeConflictBrief, OrgMessage } from "@gamestudio/protocol";
import { MarkdownContent } from "../src/components/MarkdownContent";
import { MergeConflictCardBody } from "../src/components/MergeConflictCardBody";
import { UnifiedMessageStream } from "../src/components/chat/UnifiedMessageStream";
import { OrgMessageCard } from "../src/components/v3/comm/OrgMessageCard";
import { useChatAutoScroll } from "../src/lib/use-chat-auto-scroll";

const SRC_ROOT = path.resolve(__dirname, "../src");

function readSrc(rel: string): string {
  return fs.readFileSync(path.join(SRC_ROOT, rel), "utf8");
}

function stripComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, "");
}

function extractCssBlock(css: string, selectorSnippet: string): string {
  const idx = css.indexOf(selectorSnippet);
  if (idx < 0) return "";
  const open = css.indexOf("{", idx);
  if (open < 0) return "";
  let depth = 0;
  for (let i = open; i < css.length; i++) {
    if (css[i] === "{") depth++;
    else if (css[i] === "}") {
      depth--;
      if (depth === 0) return css.slice(open + 1, i);
    }
  }
  return "";
}

function makeWideTableMarkdown(): string {
  const cols = Array.from({ length: 10 }, (_, i) => `Column_${i + 1}`);
  const sep = cols.map(() => "---");
  const row = cols.map((_, i) => `LongCellValue_${i + 1}`);
  return [`| ${cols.join(" | ")} |`, `| ${sep.join(" | ")} |`, `| ${row.join(" | ")} |`].join("\n");
}

function makeLongCodeMarkdown(lines = 32): string {
  const body = Array.from({ length: lines }, (_, i) => `const item_${i + 1} = "long horizontal scroll test value ${i + 1}";`).join("\n");
  return ["```ts", body, "```"].join("\n");
}

function makeOrgMessage(overrides: Partial<OrgMessage> & { id: string }): OrgMessage {
  return {
    projectId: "p-1",
    threadId: "th-1",
    msgType: "report",
    authorMemberId: "m-dir",
    authorUserId: null,
    authorDisplayName: "星领",
    authorKind: "bot",
    replyToMessageId: null,
    workItemId: null,
    subject: "",
    bodyMd: "",
    payload: {},
    hopCount: 0,
    idempotencyKey: null,
    version: 1,
    createdAt: Date.now(),
    ...overrides,
  };
}

describe("Nested scroll chaining — CSS contracts", () => {
  it("removes blanket overscroll-behavior: contain from generic overflow-*-auto utilities in index.css", () => {
    const css = stripComments(readSrc("index.css"));
    expect(css).not.toMatch(/\[class\*="overflow-y-auto"\][^\{]*\{[^}]*overscroll-behavior\s*:\s*contain/s);
    expect(css).not.toMatch(/\[class\*="overflow-auto"\][^\{]*\{[^}]*overscroll-behavior\s*:\s*contain/s);
    expect(css).not.toMatch(/\[class\*="overflow-x-auto"\][^\{]*\{[^}]*overscroll-behavior\s*:\s*contain/s);

    // Class 3 top-level panes keep containment via .gs-scroll-pane
    const scrollPaneBlock = extractCssBlock(css, ".gs-scroll-pane:not([data-gs-embedded-scroll-viewport])");
    expect(scrollPaneBlock).toContain("overscroll-behavior: contain");
  });

  it("defines axis-aware native scroll chaining rules for embedded scroll viewports and .gs-scroll-chain-* helpers", () => {
    const css = stripComments(readSrc("index.css"));
    const hBlock = extractCssBlock(css, '[data-gs-embedded-scroll-viewport][data-gs-scroll-axes="horizontal"]');
    expect(hBlock).toContain("overflow-x: auto");
    expect(hBlock).toContain("overflow-y: hidden");
    expect(hBlock).toContain("overscroll-behavior-x: contain");
    expect(hBlock).toContain("overscroll-behavior-y: auto");

    const vBlock = extractCssBlock(css, '[data-gs-embedded-scroll-viewport][data-gs-scroll-axes="vertical"]');
    expect(vBlock).toContain("overflow-x: hidden");
    expect(vBlock).toContain("overflow-y: auto");
    expect(vBlock).toContain("overscroll-behavior-y: auto");

    const bBlock = extractCssBlock(css, '[data-gs-embedded-scroll-viewport][data-gs-scroll-axes="both"]');
    expect(bBlock).toContain("overflow-x: auto");
    expect(bBlock).toContain("overflow-y: auto");
    expect(bBlock).toContain("overscroll-behavior-x: contain");
    expect(bBlock).toContain("overscroll-behavior-y: auto");

    const baseVp = extractCssBlock(css, "[data-gs-embedded-scroll-viewport] {");
    expect(baseVp).toContain("touch-action: pan-x pan-y");
    expect(baseVp).toContain("overscroll-behavior-y: auto");

    const chainX = extractCssBlock(css, ".gs-scroll-chain-x");
    expect(chainX).toContain("overflow-x: auto");
    expect(chainX).toContain("overflow-y: hidden");
    expect(chainX).toContain("overscroll-behavior-x: contain");
    expect(chainX).toContain("overscroll-behavior-y: auto");
    expect(chainX).toContain("touch-action: pan-x pan-y");

    const chainY = extractCssBlock(css, ".gs-scroll-chain-y");
    expect(chainY).toContain("overscroll-behavior-y: auto");
    expect(chainY).toContain("touch-action: pan-x pan-y");

    const chainBoth = extractCssBlock(css, ".gs-scroll-chain-both");
    expect(chainBoth).toContain("overscroll-behavior-x: contain");
    expect(chainBoth).toContain("overscroll-behavior-y: auto");
    expect(chainBoth).toContain("touch-action: pan-x pan-y");
  });

  it("enforces horizontal overflow-y:hidden and vertical scroll chaining in reports-wiki-v2, mobile-ext, settings, and index diff/wiki rules", () => {
    const rwCss = stripComments(readSrc("styles/v3/reports-wiki-v2.css"));
    const reportTableWrap = extractCssBlock(rwCss, ".gs-report-table-wrap");
    expect(reportTableWrap).toContain("overflow-x: auto");
    expect(reportTableWrap).toContain("overflow-y: hidden");
    expect(reportTableWrap).toContain("overscroll-behavior-x: contain");
    expect(reportTableWrap).toContain("overscroll-behavior-y: auto");
    expect(reportTableWrap).toContain("touch-action: pan-x pan-y");

    const diffScroll = extractCssBlock(rwCss, ".gs-v2-diff-code-scroll {");
    expect(diffScroll).toContain("overscroll-behavior-x: contain");
    expect(diffScroll).toContain("overscroll-behavior-y: auto");
    expect(diffScroll).toContain("touch-action: pan-x pan-y");
    expect(diffScroll).not.toMatch(/\boverscroll-behavior\s*:\s*contain/);

    const indexCss = stripComments(readSrc("index.css"));
    const legacyDiffScroll = extractCssBlock(indexCss, ".gs-diff-code-scroll {");
    expect(legacyDiffScroll).toContain("overscroll-behavior-x: contain");
    expect(legacyDiffScroll).toContain("overscroll-behavior-y: auto");
    expect(legacyDiffScroll).toContain("touch-action: pan-x pan-y");
    expect(legacyDiffScroll).not.toMatch(/\boverscroll-behavior\s*:\s*contain/);

    const mobCss = stripComments(readSrc("styles/v3/mobile-ext.css"));
    expect(mobCss).toContain("overflow-y: hidden");
    expect(mobCss).toContain("overscroll-behavior-y: auto");
    expect(mobCss).toContain("[data-gs-embedded-scroll-root=\"true\"]");
    const orgGraphBlock = extractCssBlock(mobCss, '[data-testid="org-graph-zoom-canvas"]');
    expect(orgGraphBlock).toContain("overscroll-behavior-y: auto");
    expect(orgGraphBlock).not.toMatch(/\boverscroll-behavior\s*:\s*contain/);

    const settingsCss = stripComments(readSrc("styles/v3/settings.css"));
    const matrixBlock = extractCssBlock(settingsCss, ".gs-matrix-scroll");
    expect(matrixBlock).toContain("overflow-y: hidden");
    expect(matrixBlock).toContain("overscroll-behavior-x: contain");
    expect(matrixBlock).toContain("overscroll-behavior-y: auto");
    expect(matrixBlock).toContain("touch-action: pan-x pan-y");
  });
});

describe("Nested scroll chaining — component rendering & auto-scroll", () => {
  it("renders Markdown table, code block (collapsed/expanded), math, and diagram with clean scroll-chaining axes", () => {
    const mermaid = "```mermaid\nflowchart TD\n  A[Start] --> B[End]\n```";
    const math = "```math\n\\frac{a+b}{c+d} = x\n```";
    const { container } = render(
      <MarkdownContent
        content={[makeWideTableMarkdown(), makeLongCodeMarkdown(32), mermaid, math].join("\n\n")}
        context={{ surface: "wiki" }}
      />,
    );

    // Table wrapper: root must NOT have overflow-x-auto or overscroll-contain; viewport is horizontal Class 1
    const table = container.querySelector("table")!;
    expect(table).toBeTruthy();
    const tableRoot = table.closest('[data-gs-embedded-scroll-root="true"]')!;
    const tableVp = table.closest('[data-gs-embedded-scroll-viewport="true"]')!;
    expect(tableRoot.className).not.toContain("overflow-x-auto");
    expect(tableRoot.className).not.toContain("overscroll-contain");
    expect(tableVp.getAttribute("data-gs-scroll-axes")).toBe("horizontal");
    expect(tableVp.className).toContain("overflow-x-auto");
    expect(tableVp.className).toContain("overflow-y-hidden");
    expect(tableVp.className).toContain("overscroll-y-auto");
    expect(tableVp.className).not.toContain("overscroll-contain");

    // Long code block: collapsed = horizontal (no max-h), expanded = both (max-h-[460px])
    const codeCard = screen.getByTestId("markdown-code-block");
    const codeVp = codeCard.querySelector('[data-gs-embedded-scroll-viewport="true"]')!;
    expect(codeVp.getAttribute("data-gs-scroll-axes")).toBe("horizontal");
    expect(codeVp.className).toContain("overflow-y-hidden");
    const expandBtn = Array.from(codeCard.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("展开全部"),
    )!;
    fireEvent.click(expandBtn);
    expect(codeVp.getAttribute("data-gs-scroll-axes")).toBe("both");
    expect(codeVp.className).toContain("max-h-[460px]");
    expect(codeVp.className).toContain("overscroll-y-auto");
    expect(codeVp.className).not.toContain("overscroll-contain");

    // Diagram: zoom=1 => horizontal; zoom > 1 => both with max-h-[440px]
    const diagramCard = screen.getByTestId("markdown-diagram-card");
    const diagramVp = diagramCard.querySelector('[data-gs-embedded-scroll-viewport="true"]')!;
    expect(diagramVp.getAttribute("data-gs-scroll-axes")).toBe("horizontal");
    fireEvent.click(diagramCard.querySelector('button[title="放大"]')!);
    expect(diagramVp.getAttribute("data-gs-scroll-axes")).toBe("both");
    expect(diagramVp.className).toContain("max-h-[440px]");

    // Math block: horizontal
    const mathCard = screen.getByTestId("markdown-math-block");
    const mathVp = mathCard.querySelector('[data-gs-embedded-scroll-viewport="true"]')!;
    expect(mathVp.getAttribute("data-gs-scroll-axes")).toBe("horizontal");
  });

  it("preserves Class 3 containment on UnifiedMessageStream and keeps useChatAutoScroll pausing on upward wheel over table", () => {
    function ChatHarness() {
      const scrollRef = useRef<HTMLDivElement | null>(null);
      const innerRef = useRef<HTMLDivElement | null>(null);
      const auto = useChatAutoScroll({
        scrollRef,
        innerRef,
        sessionKey: "s-scroll",
        dataReady: true,
        contentVersion: "v1",
      });
      return (
        <UnifiedMessageStream
          variant="canvas"
          testId="chat-stream-scroller"
          scrollRef={scrollRef}
          innerRef={innerRef}
          onScroll={auto.handleScroll}
          showScrollToBottom={auto.showScrollToBottom}
          onScrollToBottom={() => auto.scrollToBottom("auto")}
          scrollToBottomTestId="chat-to-bottom"
        >
          <MarkdownContent content={makeWideTableMarkdown()} context={{ surface: "chat" }} />
        </UnifiedMessageStream>
      );
    }

    render(<ChatHarness />);
    const scroller = screen.getByTestId("chat-stream-scroller");
    expect(scroller.className).toContain("gs-scroll-pane");
    expect(scroller.className).toContain("overscroll-contain");

    let scrollTopVal = 400;
    Object.defineProperty(scroller, "scrollHeight", { configurable: true, get: () => 1200 });
    Object.defineProperty(scroller, "clientHeight", { configurable: true, get: () => 500 });
    Object.defineProperty(scroller, "scrollTop", {
      configurable: true,
      get: () => scrollTopVal,
      set: (v: number) => {
        scrollTopVal = Math.max(0, Math.min(700, v));
      },
    });

    const tableVp = scroller.querySelector('[data-gs-embedded-scroll-viewport="true"]')!;
    expect(tableVp.className).toContain("overscroll-y-auto");
    expect(tableVp.className).not.toContain("overscroll-contain");

    act(() => {
      tableVp.dispatchEvent(new WheelEvent("wheel", { deltaY: -120, bubbles: true }));
      scrollTopVal = 300;
      fireEvent.scroll(scroller);
    });
    expect(screen.getByTestId("chat-to-bottom")).toBeTruthy();
  });

  it("applies Class 1 and Class 2 scroll-chain helpers to OrgMessageCard diff snippet and MergeConflictCardBody diff preview", () => {
    const diffMsg = makeOrgMessage({
      id: "m-diff-1",
      payload: {
        cardKind: "diff_card",
        filePath: "src/index.css",
        additions: 2,
        deletions: 1,
        diffLines: ["-old", "+new line 1", "+new line 2"],
      },
    });
    const { container } = render(<OrgMessageCard projectId="p-1" message={diffMsg} />);
    const diffCard = container.querySelector('[data-testid="org-msg-diff-card-m-diff-1"]')!;
    const lineList = diffCard.querySelector(".overflow-x-auto")!;
    expect(lineList.className).toContain("gs-scroll-chain-x");

    const brief: MergeConflictBrief = {
      headline: "conflict",
      recommendation: "review",
      incomingFeature: { ticketId: "t1", title: "A", summary: "s" },
      overlappingMergedTickets: [],
      featurePoints: [],
      codeDetails: [
        {
          path: "apps/web/src/index.css",
          featureArea: "css",
          stat: "+2/-1",
          diffPreview: "+line1\n+line2",
        },
      ],
      worktreePath: "/wt",
      branchName: "b",
    };
    render(
      <MergeConflictCardBody
        cardId="mc-1"
        question="q"
        payload={{ mergeQueueDecision: true, mergeConflictBrief: brief }}
      />,
    );
    fireEvent.click(screen.getByTestId("merge-conflict-details-toggle-mc-1"));
    const diffToggle = screen.getByRole("button", { name: "查看 Diff" });
    fireEvent.click(diffToggle);
    const pre = screen.getByText(/\+line1/).closest("pre")!;
    expect(pre.className).toContain("gs-scroll-chain-both");
    expect(pre.className).not.toContain("overscroll-contain");
  });
});

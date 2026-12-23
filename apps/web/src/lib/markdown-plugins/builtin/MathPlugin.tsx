import { useMemo, useState, type ReactNode } from "react";
import { StudioIcon } from "../../../components/icons";
import { EmbeddedScrollRegion } from "../../../components/ui/EmbeddedScrollRegion";
import type { MarkdownRendererPlugin } from "../types";
import {
  MATH_INLINE_SENTINEL_PREFIX,
  parseMathAst,
  preprocessMathMarkdown,
  type MathAstNode,
} from "./math-renderer";

function renderMathNodes(nodes: MathAstNode[], keyPrefix = "m"): ReactNode {
  return nodes.map((node, idx) => {
    const key = `${keyPrefix}-${idx}`;
    switch (node.type) {
      case "text":
        return <span key={key}>{node.value}</span>;
      case "sup":
        return (
          <sup key={key} className="text-[0.76em] leading-none">
            {renderMathNodes(node.children, key)}
          </sup>
        );
      case "sub":
        return (
          <sub key={key} className="text-[0.76em] leading-none">
            {renderMathNodes(node.children, key)}
          </sub>
        );
      case "frac":
        return (
          <span
            key={key}
            className="gs-md-math-frac mx-0.5 inline-flex flex-col items-stretch align-middle leading-tight"
          >
            <span className="px-1.5 pb-0.5 text-center text-[0.86em]">
              {renderMathNodes(node.num, `${key}-n`)}
            </span>
            <span aria-hidden="true" className="gs-md-math-frac-bar" />
            <span className="px-1.5 pt-0.5 text-center text-[0.86em]">
              {renderMathNodes(node.den, `${key}-d`)}
            </span>
          </span>
        );
      case "sqrt":
        return (
          <span key={key} className="inline-flex items-baseline">
            <span aria-hidden="true">√</span>
            <span className="gs-md-math-sqrt-body px-0.5">
              {renderMathNodes(node.inner, `${key}-r`)}
            </span>
          </span>
        );
    }
  });
}

function MathInline({ expr }: { expr: string }) {
  const ast = useMemo(() => parseMathAst(expr), [expr]);
  return (
    <span
      data-testid="markdown-math-inline"
      aria-label={expr}
      className="gs-md-math-inline mx-0.5 inline-block rounded px-1 py-0.5 font-serif text-[1em] text-[var(--gs-text)] bg-[var(--gs-surface-subtle)]/70"
    >
      {renderMathNodes(ast, "mi")}
    </span>
  );
}

function MathBlock({ expr }: { expr: string }) {
  const [copied, setCopied] = useState(false);
  const ast = useMemo(() => parseMathAst(expr), [expr]);

  const handleCopy = () => {
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      void navigator.clipboard.writeText(expr).then(() => {
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      });
    }
  };

  return (
    <div
      data-testid="markdown-math-block"
      className="gs-md-math my-3 overflow-hidden rounded-xl border border-[var(--gs-hairline)] bg-[var(--gs-surface-subtle)]/35"
    >
      <div className="flex items-center justify-between border-b border-[var(--gs-hairline)] px-3 py-1 text-[10.5px] gs-text-muted">
        <span className="font-mono uppercase tracking-wider">LaTeX 公式</span>
        <button
          type="button"
          onClick={handleCopy}
          className="gs-btn-ghost inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px]"
        >
          <StudioIcon name={copied ? "check" : "copy"} size="xs" />
          <span>{copied ? "已复制" : "复制源码"}</span>
        </button>
      </div>
      <EmbeddedScrollRegion
        axes="horizontal"
        ariaLabel="数学公式"
        viewportClassName="px-4 py-4 text-center font-serif text-[16px] leading-relaxed text-[var(--gs-text)]"
      >
        {renderMathNodes(ast, "mb")}
      </EmbeddedScrollRegion>
    </div>
  );
}

export const mathPlugin: MarkdownRendererPlugin = {
  id: "gs.math",
  name: "数学公式排版（LaTeX）",
  description: "离线解析行内 $...$ 与块级 $$...$$ / math 公式，支持分式、根式、上下标与希腊字母",
  version: "1.0.0",
  category: "math",
  priority: 160,
  builtin: true,
  preprocessMarkdown: (md) => preprocessMathMarkdown(md),
  codeBlock: {
    match: (lang) => {
      const l = lang.trim().toLowerCase();
      return l === "math" || l === "latex" || l === "tex" || l === "katex";
    },
    render: ({ code }) => <MathBlock expr={code} />,
  },
  inlineCode: {
    match: (code) => code.startsWith(MATH_INLINE_SENTINEL_PREFIX),
    render: ({ code }) => (
      <MathInline expr={code.slice(MATH_INLINE_SENTINEL_PREFIX.length)} />
    ),
  },
};

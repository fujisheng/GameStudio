import { useMemo, useState } from "react";
import { StudioIcon } from "../../../components/icons";
import { EmbeddedScrollRegion } from "../../../components/ui/EmbeddedScrollRegion";
import type { MarkdownRendererPlugin } from "../types";
import {
  inferScriptDownloadExtension,
  isShellScriptLanguage,
  tokenizeCodeLine,
  type SyntaxTokenType,
} from "./syntax-highlighter";

const COLLAPSE_LINE_THRESHOLD = 24;
const COLLAPSE_PREVIEW_LINES = 16;

const TOKEN_CSS_CLASS: Readonly<Record<SyntaxTokenType, string>> = {
  plain: "",
  keyword: "gs-tok-keyword",
  type: "gs-tok-type",
  string: "gs-tok-string",
  number: "gs-tok-number",
  comment: "gs-tok-comment",
  variable: "gs-tok-variable",
  function: "gs-tok-function",
  operator: "gs-tok-operator",
  tag: "gs-tok-tag",
  attr: "gs-tok-attr",
  punctuation: "gs-tok-punctuation",
};

function parseMetaTitle(meta: string | undefined): string | null {
  if (!meta) return null;
  const quoted = /(?:title|file|filename|name)\s*=\s*["']([^"']+)["']/i.exec(meta);
  if (quoted?.[1]) return quoted[1].trim();
  const bare = /(?:title|file|filename|name)\s*=\s*([^\s]+)/i.exec(meta);
  if (bare?.[1]) return bare[1].trim();
  const firstToken = meta.trim().split(/\s+/)[0];
  if (firstToken && !firstToken.includes("=") && /[./]/.test(firstToken)) {
    return firstToken;
  }
  return null;
}

function classifyDiffLine(line: string): "add" | "del" | "hunk" | "ctx" {
  if (line.startsWith("@@")) return "hunk";
  if (line.startsWith("+") && !line.startsWith("+++")) return "add";
  if (line.startsWith("-") && !line.startsWith("---")) return "del";
  return "ctx";
}

function CodeScriptBlock({
  language,
  code,
  meta,
}: {
  language: string;
  code: string;
  meta?: string;
}) {
  const normalizedLang = (language || "text").trim().toLowerCase() || "text";
  const lines = useMemo(() => code.split("\n"), [code]);
  const isLong = lines.length > COLLAPSE_LINE_THRESHOLD;
  const isDiff = normalizedLang === "diff" || normalizedLang === "patch";
  const isShell = isShellScriptLanguage(normalizedLang);
  const fileTitle = useMemo(() => parseMetaTitle(meta), [meta]);

  const [copied, setCopied] = useState(false);
  const [wrapLines, setWrapLines] = useState(false);
  const [showLineNumbers, setShowLineNumbers] = useState(lines.length >= 2);
  const [expanded, setExpanded] = useState(!isLong);

  const visibleLines = expanded
    ? lines
    : lines.slice(0, COLLAPSE_PREVIEW_LINES);

  const handleCopy = () => {
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      void navigator.clipboard.writeText(code).then(() => {
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      });
    }
  };

  const handleDownload = () => {
    if (typeof document === "undefined" || typeof Blob === "undefined") return;
    const ext = inferScriptDownloadExtension(normalizedLang);
    const filename = fileTitle
      ? fileTitle.split("/").pop() || `snippet.${ext}`
      : `snippet.${ext}`;
    const blob = new Blob([code], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <div
      data-testid="markdown-code-block"
      data-language={normalizedLang}
      className="gs-keep-dark gs-terminal gs-md-code my-3.5 overflow-hidden rounded-[12px] border border-[var(--gs-terminal-border)]"
    >
      <div className="gs-terminal-header flex min-h-[34px] flex-wrap items-center justify-between gap-2 border-b border-[var(--gs-terminal-border)] px-3 py-1 text-[11px]">
        <div className="flex items-center gap-2 min-w-0">
          <StudioIcon
            name={isShell ? "terminal" : "file-code"}
            size="xs"
            tone="muted"
          />
          <span className="font-mono font-semibold uppercase tracking-wider text-[var(--gs-terminal-text)]">
            {normalizedLang.toUpperCase()}
          </span>
          {fileTitle && (
            <span className="truncate font-mono text-[11px] text-[var(--gs-terminal-muted)]">
              {fileTitle}
            </span>
          )}
          <span className="tabular-nums text-[11px] text-[var(--gs-terminal-muted)]">
            {lines.length} 行
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1">
          {lines.length >= 2 && (
            <button
              type="button"
              onClick={() => setShowLineNumbers((v) => !v)}
              className="inline-flex h-[24px] items-center rounded-md border-0 bg-transparent px-1.5 text-[11px] text-[var(--gs-terminal-muted)] hover:bg-[var(--gs-terminal-border)] hover:text-[var(--gs-terminal-text)] transition"
            >
              {showLineNumbers ? "隐藏行号" : "行号"}
            </button>
          )}
          <button
            type="button"
            onClick={() => setWrapLines((v) => !v)}
            className="inline-flex h-[24px] items-center rounded-md border-0 bg-transparent px-1.5 text-[11px] text-[var(--gs-terminal-muted)] hover:bg-[var(--gs-terminal-border)] hover:text-[var(--gs-terminal-text)] transition"
          >
            {wrapLines ? "单行滚动" : "自动换行"}
          </button>
          <button
            type="button"
            title="导出脚本文件"
            onClick={handleDownload}
            className="inline-flex h-[24px] items-center gap-1 rounded-md border-0 bg-transparent px-1.5 text-[11px] text-[var(--gs-terminal-muted)] hover:bg-[var(--gs-terminal-border)] hover:text-[var(--gs-terminal-text)] transition"
          >
            <StudioIcon name="download" size="xs" />
            <span>导出</span>
          </button>
          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex h-[24px] items-center gap-1 rounded-md border-0 bg-transparent px-1.5 text-[11px] text-[var(--gs-terminal-muted)] hover:bg-[var(--gs-terminal-border)] hover:text-[var(--gs-terminal-text)] transition"
          >
            {copied ? (
              <>
                <StudioIcon name="check" size="xs" />
                <span className="text-[var(--gs-terminal-text)]">已复制</span>
              </>
            ) : (
              <>
                <StudioIcon name="copy" size="xs" />
                <span>复制</span>
              </>
            )}
          </button>
        </div>
      </div>

      <EmbeddedScrollRegion
        axes={expanded ? "both" : "horizontal"}
        maxHeightClassName={expanded ? "max-h-[460px]" : undefined}
        measureKey={`${expanded}-${wrapLines}`}
        ariaLabel="代码块"
        viewportClassName="py-3 px-3.5"
      >
        <pre
          className={`text-[var(--gs-terminal-text)] gs-code-block-pre font-mono text-[12px] leading-[1.65] overflow-visible ${
            wrapLines ? "w-full whitespace-pre-wrap break-all" : "w-max min-w-full whitespace-pre"
          }`}
        >
          <code className="block">
          {visibleLines.map((line, idx) => {
            const diffKind = isDiff ? classifyDiffLine(line) : undefined;
            const tokens = isDiff
              ? null
              : tokenizeCodeLine(line, normalizedLang);

            return (
              <span
                key={idx}
                data-diff-line={diffKind}
                className={`gs-code-line flex min-w-full px-1 rounded-sm ${
                  diffKind === "add"
                    ? "gs-diff-line-add"
                    : diffKind === "del"
                      ? "gs-diff-line-del"
                      : diffKind === "hunk"
                        ? "gs-diff-line-hunk"
                        : ""
                }`}
              >
                {showLineNumbers && (
                  <span
                    data-line-number={idx + 1}
                    aria-hidden="true"
                    className="mr-3 inline-block w-8 shrink-0 select-none border-r border-[var(--gs-terminal-border)] pr-2.5 text-right text-[11px] tabular-nums text-[var(--gs-terminal-muted)] opacity-65"
                  >
                    {idx + 1}
                  </span>
                )}
                <span className="min-w-0 flex-1">
                  {tokens
                    ? tokens.length === 0
                      ? "\u00A0"
                      : tokens.map((tok, ti) => (
                          <span
                            key={ti}
                            data-token-type={tok.type}
                            className={TOKEN_CSS_CLASS[tok.type]}
                          >
                            {tok.value}
                          </span>
                        ))
                    : line || "\u00A0"}
                </span>
              </span>
            );
          })}
        </code>
      </pre>
      </EmbeddedScrollRegion>

      {isLong && (
        <div className="flex items-center justify-center border-t border-[var(--gs-terminal-border)] bg-[var(--gs-terminal-header)] px-3 py-1.5">
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="inline-flex h-[24px] items-center gap-1.5 rounded-md border-0 bg-transparent px-2.5 text-[11px] font-medium text-[var(--gs-terminal-text)] hover:bg-[var(--gs-terminal-border)] transition"
          >
            <StudioIcon
              name={expanded ? "arrow-up" : "arrow-down"}
              size="xs"
            />
            <span>
              {expanded
                ? `收起长代码（共 ${lines.length} 行）`
                : `展开全部 ${lines.length} 行（已折叠 ${lines.length - COLLAPSE_PREVIEW_LINES} 行）`}
            </span>
          </button>
        </div>
      )}
    </div>
  );
}

export const codeScriptPlugin: MarkdownRendererPlugin = {
  id: "gs.code-script",
  name: "代码与脚本语法高亮",
  description: "支持 Shell/脚本/TS/C#/Python/Lua/Shader/Diff 语法高亮、行号、换行、长块折叠与一键导出",
  version: "1.0.0",
  category: "code",
  priority: 100,
  builtin: true,
  codeBlock: {
    // 兜底匹配未被高优先级专项插件（如 gs.diagram / gs.math）接管的代码块
    match: () => true,
    render: ({ language, code, meta }) => (
      <CodeScriptBlock language={language} code={code} meta={meta} />
    ),
  },
};

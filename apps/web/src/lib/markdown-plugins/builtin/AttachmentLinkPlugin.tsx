import { StudioIcon } from "../../../components/icons";
import {
  classifyMediaUrl,
  extractResourceExtension,
  extractResourceFileName,
  resolveWorkspaceRelativePath,
} from "../resource-resolver";
import type { MarkdownRendererPlugin } from "../types";

export const attachmentLinkPlugin: MarkdownRendererPlugin = {
  id: "gs.attachment-links",
  name: "Wiki 内链与附件卡片",
  description: "支持文档内脚注跳转、工作区 .md 跨文档一键直达与安全附件下载卡片",
  version: "1.0.0",
  category: "link",
  priority: 140,
  builtin: true,
  link: {
    isBlockLevel: false,
    match: (resolvedHref, rawHref, _text, context) => {
      if (rawHref.startsWith("#")) return true;
      const kind = classifyMediaUrl(resolvedHref || rawHref);
      if (kind === "attachment") return true;
      if (kind === "wiki-doc" && context.onOpenKnowledgeDoc) {
        return !/^(https?:)?\/\//i.test(rawHref);
      }
      return false;
    },
    render: ({ href, resolvedHref, children, text, context }) => {
      if (href.startsWith("#")) {
        return (
          <a
            href={href}
            onClick={(e) => {
              const targetId = href.slice(1);
              if (!targetId || typeof document === "undefined") return;
              let decoded = targetId;
              try {
                decoded = decodeURIComponent(targetId);
              } catch {
                decoded = targetId;
              }
              const target =
                document.getElementById(decoded) ??
                document.getElementById(targetId);
              if (target) {
                e.preventDefault();
                target.scrollIntoView({ behavior: "smooth", block: "start" });
              }
            }}
            className="text-[var(--gs-accent)] underline underline-offset-2 decoration-[var(--gs-border-strong)] hover:opacity-80 transition"
          >
            {children}
          </a>
        );
      }

      const kind = classifyMediaUrl(resolvedHref || href);
      if (kind === "wiki-doc" && context.onOpenKnowledgeDoc) {
        const targetDoc =
          resolveWorkspaceRelativePath(href, context.docPath) ?? href;
        return (
          <button
            type="button"
            data-testid="markdown-wiki-doc-link"
            onClick={() => context.onOpenKnowledgeDoc?.(targetDoc)}
            className="inline-flex items-center gap-1 rounded-md border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] px-1.5 py-0.5 text-[12px] font-medium text-[var(--gs-accent)] hover:border-[var(--gs-border-strong)] hover:bg-[var(--gs-surface-hover)] transition align-baseline"
          >
            <StudioIcon name="book-open" size="xs" />
            <span>{children}</span>
          </button>
        );
      }

      const fileName = extractResourceFileName(resolvedHref || href);
      const extLabel =
        (extractResourceExtension(resolvedHref || href).replace(".", "") || "file").toUpperCase();
      const downloadUrl =
        resolvedHref.includes("/knowledge/raw") && !resolvedHref.includes("download=")
          ? `${resolvedHref}${resolvedHref.includes("?") ? "&" : "?"}download=1`
          : resolvedHref;

      return (
        <a
          data-testid="markdown-attachment-card"
          href={downloadUrl}
          download={fileName}
          className="gs-md-attachment inline-flex items-center gap-2 rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)]/80 px-2.5 py-1 text-xs text-[var(--gs-text)] hover:border-[var(--gs-border-strong)] hover:bg-[var(--gs-surface-hover)]/70 transition align-middle"
        >
          <StudioIcon name="paperclip" size="xs" tone="accent" />
          <span className="font-medium truncate max-w-[240px]">
            {text || fileName}
          </span>
          {text && text !== fileName && (
            <span className="font-mono text-[10.5px] gs-text-muted truncate max-w-[160px]">
              ({fileName})
            </span>
          )}
          <span className="gs-badge gs-badge-neutral px-1.5 py-0 text-[9.5px] font-mono shrink-0">
            {extLabel}
          </span>
          <StudioIcon name="download" size="xs" tone="muted" />
        </a>
      );
    },
  },
};

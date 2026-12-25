import type { ReactNode } from "react";
import { StudioIcon } from "../../../components/icons";
import {
  isExternalLinkBypassEvent,
  useOptionalRightDockActions,
} from "../../right-dock";
import {
  classifyMediaUrl,
  extractResourceExtension,
  extractResourceFileName,
  resolveWorkspaceRelativePath,
} from "../resource-resolver";
import type { MarkdownRendererPlugin } from "../types";

function WikiDocLinkButton({
  targetDoc,
  projectId,
  label,
  children,
  onOpenKnowledgeDoc,
}: {
  targetDoc: string;
  projectId?: string | null;
  label: string;
  children: ReactNode;
  onOpenKnowledgeDoc?: (docPath: string) => void;
}) {
  const rightDockActions = useOptionalRightDockActions();
  const displayTitle = label.trim() || targetDoc.split("/").pop() || targetDoc;

  return (
    <button
      type="button"
      data-testid="markdown-wiki-doc-link"
      onClick={(e) => {
        if (isExternalLinkBypassEvent(e) && onOpenKnowledgeDoc) {
          onOpenKnowledgeDoc(targetDoc);
          return;
        }
        if (rightDockActions && projectId) {
          rightDockActions.openRightDockPane({
            kind: "knowledge_doc",
            title: displayTitle,
            payload: {
              projectId,
              path: targetDoc,
              title: displayTitle,
            },
          });
          return;
        }
        onOpenKnowledgeDoc?.(targetDoc);
      }}
      className="inline-flex items-center gap-1 rounded px-1 py-0.5 text-[12px] font-medium text-[var(--gs-text-strong)] underline underline-offset-[3px] decoration-[var(--gs-border-strong)] hover:bg-[var(--gs-surface-subtle)] transition align-baseline"
    >
      <StudioIcon name="book-open" size="xs" tone="muted" />
      <span>{children}</span>
    </button>
  );
}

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
      if (kind === "wiki-doc" && (context.projectId || context.onOpenKnowledgeDoc)) {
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
            className="text-[var(--gs-text-strong)] underline underline-offset-[3px] decoration-[var(--gs-border-strong)] hover:opacity-80 transition"
          >
            {children}
          </a>
        );
      }

      const kind = classifyMediaUrl(resolvedHref || href);
      if (kind === "wiki-doc" && (context.projectId || context.onOpenKnowledgeDoc)) {
        const targetDoc =
          resolveWorkspaceRelativePath(href, context.docPath) ?? href;
        return (
          <WikiDocLinkButton
            targetDoc={targetDoc}
            projectId={context.projectId}
            label={text}
            onOpenKnowledgeDoc={context.onOpenKnowledgeDoc}
          >
            {children}
          </WikiDocLinkButton>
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
          className="gs-md-attachment inline-flex items-center gap-2 rounded-lg border border-[var(--gs-hairline)] bg-[var(--gs-surface-subtle)]/55 px-2.5 py-1 text-xs text-[var(--gs-text)] hover:border-[var(--gs-border)] hover:bg-[var(--gs-surface-hover)]/55 transition align-middle"
        >
          <StudioIcon name="paperclip" size="xs" tone="muted" />
          <span className="font-medium truncate max-w-[240px]">
            {text || fileName}
          </span>
          {text && text !== fileName && (
            <span className="font-mono text-[11px] gs-text-muted truncate max-w-[160px]">
              ({fileName})
            </span>
          )}
          <span className="gs-badge gs-badge-neutral px-1.5 py-0 text-[11px] font-mono shrink-0">
            {extLabel}
          </span>
          <StudioIcon name="download" size="xs" tone="muted" />
        </a>
      );
    },
  },
};

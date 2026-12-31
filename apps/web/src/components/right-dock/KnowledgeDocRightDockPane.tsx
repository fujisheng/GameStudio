import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { api, type ProjectKnowledgeItem } from "../../lib/api";
import {
  isExternalLinkBypassEvent,
  openExternalLink,
  RightDockActionsContext,
  useOptionalRightDockActions,
  type KnowledgeDocPanePayload,
  type RightDockActionsContextValue,
  type RightDockPaneRenderContext,
} from "../../lib/right-dock";
import { preserveIfUnchanged } from "../../lib/stable-refresh";
import { useOptionalStudio } from "../../lib/store";
import { useScrollFeather } from "../../lib/use-scroll-feather";
import { selectDocsWikiPath } from "../../lib/v3/docs-col2-store";
import { useOptionalWorkspaceV3 } from "../../lib/v3/workspace-context";
import { setGlobalDocTarget } from "../../lib/v3/workspace-scope";
import { MarkdownContent } from "../MarkdownContent";
import { StudioIcon } from "../icons";
import { StatusDot, type StatusDotTone } from "../ui/StatusDot";
import { useToast } from "../ui/Toast";
import { useDrawerQuoteToChat } from "./execution-pane-shared";
import { useRegisterRightDockShell } from "./RightDockShellBridge";

const DOC_STATUS_LABELS: Record<string, string> = {
  canonical: "现行",
  draft: "草案",
  superseded: "已替代",
  archived: "已归档",
};

const DOC_STATUS_TONE: Record<string, { dot: StatusDotTone; text: string }> = {
  canonical: { dot: "success", text: "text-[var(--success,var(--gs-success))]" },
  draft: { dot: "accent", text: "text-[var(--brand,var(--gs-accent-text))]" },
  superseded: { dot: "warning", text: "text-[var(--warning,var(--gs-warning))]" },
  archived: { dot: "neutral", text: "text-[var(--muted-foreground,var(--gs-text-muted))]" },
};

function resolveRelativeKnowledgePath(currentPath: string, rawHref: string): string {
  const cleanHref = rawHref.split("#")[0]?.split("?")[0]?.trim() ?? "";
  if (!cleanHref) return currentPath;
  if (cleanHref.startsWith("/")) return cleanHref.replace(/^\/+/, "");
  const baseParts = currentPath.split("/").slice(0, -1);
  for (const part of cleanHref.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") {
      baseParts.pop();
    } else {
      baseParts.push(part);
    }
  }
  return baseParts.join("/");
}

function stripDuplicateLeadingH1(content: string, title?: string | null): string {
  const stripped = content.replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, "");
  const cleanTitle = (title ?? "").trim().toLowerCase();
  if (!cleanTitle) return stripped;
  const lines = stripped.split("\n");
  const firstIdx = lines.findIndex((l) => l.trim().length > 0);
  if (firstIdx < 0) return stripped;
  const match = /^#\s+(.+)$/.exec(lines[firstIdx]!.trim());
  if (!match) return stripped;
  if (match[1]!.trim().toLowerCase() === cleanTitle) {
    return lines.slice(firstIdx + 1).join("\n").replace(/^\s*\n/, "");
  }
  return stripped;
}

function formatUpdatedDate(ts?: number | null): string | null {
  if (!ts || !Number.isFinite(ts)) return null;
  try {
    return new Date(ts).toLocaleDateString("zh-CN", {
      month: "short",
      day: "numeric",
    });
  } catch {
    return null;
  }
}

export function KnowledgeDocRightDockPane({
  tab,
  payload,
  openPane,
  updateTab,
  closeTab,
}: RightDockPaneRenderContext<KnowledgeDocPanePayload>) {
  const studio = useOptionalStudio();
  const v3 = useOptionalWorkspaceV3();
  const outerDockActions = useOptionalRightDockActions();
  const toast = useToast();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const { scrollRef } = useScrollFeather<HTMLDivElement>(containerRef);
  const handleQuoteToChat = useDrawerQuoteToChat(payload.projectId);

  const [item, setItem] = useState<ProjectKnowledgeItem | null>(null);
  const [content, setContent] = useState<string>("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const seqRef = useRef(0);

  const updateTabRef = useRef(updateTab);
  updateTabRef.current = updateTab;
  const tabTitleRef = useRef(tab.title);
  tabTitleRef.current = tab.title;

  const loadDoc = useCallback(async () => {
    if (!payload.projectId || !payload.path) {
      setLoading(false);
      setError("缺少项目或文档路径");
      return;
    }
    const seq = ++seqRef.current;
    setLoading(true);
    setError(null);
    try {
      const res = await api.getProjectKnowledgeFile(payload.projectId, payload.path);
      if (seqRef.current !== seq) return;
      setItem((prev) => preserveIfUnchanged(prev, res.item ?? null));
      setContent(res.content ?? "");
      const docTitle =
        res.item?.title?.trim() ||
        payload.title?.trim() ||
        payload.path.split("/").pop() ||
        "文档";
      if (tabTitleRef.current !== docTitle) {
        tabTitleRef.current = docTitle;
        updateTabRef.current({ title: docTitle });
      }
    } catch (err) {
      if (seqRef.current !== seq) return;
      setError(err instanceof Error ? err.message : "加载知识文档失败");
    } finally {
      if (seqRef.current === seq) {
        setLoading(false);
      }
    }
  }, [payload.path, payload.projectId, payload.title]);

  useEffect(() => {
    void loadDoc();
  }, [loadDoc]);

  useEffect(() => {
    if (!payload.anchor || loading || !containerRef.current) return;
    const escaped = payload.anchor.replace(/"/g, '\\"');
    const target = containerRef.current.querySelector(`#${escaped}, [data-anchor="${escaped}"]`);
    target?.scrollIntoView?.({ block: "start" });
  }, [content, loading, payload.anchor]);

  const handlePromoteToMain = useCallback(() => {
    if (!payload.path) return;
    selectDocsWikiPath(payload.projectId, payload.path);
    if (v3?.isAllProjectsScope) {
      setGlobalDocTarget({ projectId: payload.projectId, path: payload.path });
    }
    studio?.openKnowledgeDoc(payload.path, payload.projectId, {
      navigationMode: "drill",
      target: "center",
    });
    closeTab();
  }, [closeTab, payload.path, payload.projectId, studio, v3?.isAllProjectsScope]);

  const handleOpenRelativeDoc = useCallback(
    (docPath: string, bypassToCenter = false) => {
      const resolved = resolveRelativeKnowledgePath(payload.path, docPath);
      if (bypassToCenter) {
        studio?.openKnowledgeDoc(resolved, payload.projectId, {
          navigationMode: "drill",
          target: "center",
        });
        return;
      }
      openPane({
        kind: "knowledge_doc",
        title: resolved.split("/").pop() || resolved,
        payload: {
          projectId: payload.projectId,
          path: resolved,
          title: resolved.split("/").pop() || resolved,
        },
        fromRightDock: true,
      });
    },
    [openPane, payload.path, payload.projectId, studio],
  );

  const scopedRightDockActions = useMemo<RightDockActionsContextValue>(
    () => ({
      openRightDockPane: (input) =>
        openPane({
          ...input,
          fromRightDock: true,
        }),
      activateRightDockTab: outerDockActions?.activateRightDockTab ?? (() => {}),
      closeRightDockTab: outerDockActions?.closeRightDockTab ?? (() => {}),
      closeRightDock: outerDockActions?.closeRightDock ?? (() => {}),
      canHandleExternalLink: (url) =>
        /^https?:\/\//i.test(url) || /^(?:gamestudio|gs):\/\//i.test(url),
      openExternalLink: (url, surface) => {
        if (/^(?:gamestudio|gs):\/\//i.test(url) && outerDockActions?.openExternalLink) {
          return outerDockActions.openExternalLink(url, surface);
        }
        return openExternalLink(url, surface ?? "wiki", {
          openPane,
          fromRightDock: true,
        });
      },
    }),
    [openPane, outerDockActions],
  );

  const overflowItems = useMemo(
    () => [
      {
        id: "copy-path",
        label: "复制文档路径",
        icon: "copy" as const,
        onSelect: () => {
          void navigator.clipboard?.writeText(payload.path).then(() => {
            toast.success("已复制路径", { description: payload.path });
          });
        },
      },
      {
        id: "copy-md",
        label: "复制 Markdown",
        icon: "file-text" as const,
        disabled: !content,
        onSelect: () => {
          void navigator.clipboard?.writeText(content).then(() => {
            toast.success("已复制正文 Markdown");
          });
        },
      },
      {
        id: "quote-to-chat",
        label: "引用到会话",
        icon: "quote" as const,
        disabled: !content,
        onSelect: () => {
          handleQuoteToChat({
            id: `wiki:${payload.path}:${Date.now()}`,
            sourceSession: "wiki_doc",
            scope: "card",
            targetKind: "wiki_doc",
            targetId: payload.path,
            sourceLabel: "Wiki 文档",
            title: item?.title || payload.title || payload.path,
            quoteText: content.slice(0, 280),
            intent: "default",
          });
        },
      },
    ],
    [content, handleQuoteToChat, item?.title, payload.path, payload.title, toast],
  );

  useRegisterRightDockShell(tab.id, {
    openInMain: payload.path
      ? {
          label: "在主区编辑",
          testId: "kdoc-open-in-main",
          onClick: handlePromoteToMain,
        }
      : null,
    onRefresh: loadDoc,
    refreshing: loading,
    overflowItems,
  });

  const handleLinkClickCapture = useCallback(
    (ev: MouseEvent<HTMLDivElement>) => {
      const target = ev.target as HTMLElement | null;
      const img = target?.closest("img");
      if (img && img.getAttribute("src")) {
        const src = img.getAttribute("src")!;
        ev.preventDefault();
        ev.stopPropagation();
        openPane({
          kind: "image_viewer",
          title: img.getAttribute("alt") || "图片预览",
          payload: {
            src,
            title: img.getAttribute("alt") || undefined,
            sourcePath: payload.path,
            wikiPath: payload.path,
          },
          fromRightDock: true,
        });
        return;
      }

      const anchor = target?.closest("a");
      if (!anchor) return;
      const rawHref = anchor.getAttribute("href")?.trim() ?? "";
      if (!rawHref || rawHref.startsWith("#")) return;
      if (isExternalLinkBypassEvent(ev)) {
        if (/\.md(?:$|[?#])/i.test(rawHref) && !/^https?:\/\//i.test(rawHref)) {
          ev.preventDefault();
          ev.stopPropagation();
          handleOpenRelativeDoc(rawHref, true);
        }
        return;
      }
      if (/^https?:\/\//i.test(rawHref)) {
        ev.preventDefault();
        ev.stopPropagation();
        openExternalLink(rawHref, "wiki", {
          openPane,
          fromRightDock: true,
        });
        return;
      }
      if (/\.md(?:$|[?#])/i.test(rawHref)) {
        ev.preventDefault();
        ev.stopPropagation();
        handleOpenRelativeDoc(rawHref, false);
        return;
      }
      const reportMatch = /\/reports\/([^/?#]+)/i.exec(rawHref);
      if (reportMatch?.[1]) {
        ev.preventDefault();
        ev.stopPropagation();
        openPane({
          kind: "task_report",
          payload: { projectId: payload.projectId, taskId: reportMatch[1] },
          fromRightDock: true,
        });
      }
    },
    [handleOpenRelativeDoc, openPane, payload.path, payload.projectId],
  );

  const displayTitle =
    item?.title?.trim() || payload.title?.trim() || payload.path.split("/").pop() || "文档";
  const statusKey = item?.docStatus ?? "canonical";
  const updatedText = formatUpdatedDate(item?.updatedAt);
  const renderedContent = useMemo(
    () => stripDuplicateLeadingH1(content, displayTitle),
    [content, displayTitle],
  );

  return (
    <div
      data-testid="right-dock-knowledge-doc-pane"
      className="flex flex-1 min-h-0 flex-col overflow-hidden bg-[var(--page-canvas,var(--gs-surface))]"
    >
      {/* Slim 32px metadata strip (NOT a second header bar) */}
      <div className="flex h-8 shrink-0 items-center justify-between gap-2 border-b border-[var(--border,var(--gs-border))] px-3.5 text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
        <div className="flex min-w-0 items-center gap-1.5">
          <StudioIcon name="book-open" size="xs" strokeWidth={1.6} className="shrink-0" />
          <span className="truncate font-mono" title={payload.path}>
            {payload.path}
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {payload.path ? (
            <button
              type="button"
              data-testid="dock-open-in-docs"
              onClick={handlePromoteToMain}
              className="inline-flex h-[24px] shrink-0 items-center gap-1 rounded-[5px] border-0 bg-transparent px-1.5 text-[11px] font-medium text-[var(--brand,var(--gs-accent-text))] transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
            >
              <span>在文档中打开</span>
              <StudioIcon name="arrow-up-right" size="xs" aria-hidden />
            </button>
          ) : null}
          {(() => {
            const st = DOC_STATUS_TONE[statusKey] ?? DOC_STATUS_TONE.archived!;
            return (
              <span className={`inline-flex items-center gap-1.5 text-[11px] font-medium ${st.text}`}>
                <StatusDot tone={st.dot} size={5} />
                <span>{DOC_STATUS_LABELS[statusKey] ?? statusKey}</span>
              </span>
            );
          })()}
          {updatedText ? <span className="tabular-nums">{updatedText}</span> : null}
        </div>
      </div>

      <div
        ref={scrollRef}
        onClickCapture={handleLinkClickCapture}
        className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden overscroll-contain gs-scroll-pane gs-scroll-feather px-4 py-3"
      >
        {loading && !content ? (
          <div className="flex items-center justify-center gap-2 py-12 text-[12px] text-[var(--muted-foreground,var(--gs-text-muted))]">
            <StudioIcon name="loader" size="sm" spin />
            <span>正在加载文档…</span>
          </div>
        ) : error ? (
          <div className="gs-callout gs-callout-danger rounded-[10px] px-3 py-2.5 text-[12px]">
            {error}
          </div>
        ) : (
          <article className="space-y-3">
            <h1 className="text-[18px] font-semibold leading-7 tracking-[-0.01em] text-[var(--foreground,var(--gs-text-strong))]">
              {displayTitle}
            </h1>
            <RightDockActionsContext.Provider value={scopedRightDockActions}>
              <MarkdownContent
                content={renderedContent}
                context={{
                  surface: "wiki",
                  projectId: payload.projectId,
                  docPath: payload.path,
                  onOpenKnowledgeDoc: (docPath) => handleOpenRelativeDoc(docPath, false),
                }}
              />
            </RightDockActionsContext.Provider>
          </article>
        )}
      </div>
    </div>
  );
}

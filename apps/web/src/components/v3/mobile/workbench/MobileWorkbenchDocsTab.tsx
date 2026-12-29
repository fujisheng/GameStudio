import { useEffect, useMemo, useRef, useState } from "react";
import type { Project } from "@gamestudio/protocol";
import { api, type ProjectKnowledgeItem } from "../../../../lib/api";
import {
  mobileNavStackActions,
  useMobileNavStack,
} from "../../../../lib/mobile-navigation";
import { resolveMediaUrl } from "../../../../lib/runtime";
import {
  getCachedKnowledgeFile,
  getCachedKnowledgeListing,
  setCachedKnowledgeFile,
  setCachedKnowledgeListing,
} from "../../../../lib/view-cache";
import {
  resolvePurifiedDocBucket,
  stripMarkdownFrontmatter,
} from "../../../../lib/wiki-filters";
import { StudioIcon, type StudioIconName } from "../../../icons";
import { MarkdownContent } from "../../../MarkdownContent";
import { ReportAnnotationsPanel } from "../../../ReportAnnotationsPanel";
import { EmptyState } from "../../../ui/EmptyState";
import { Sheet } from "../../../ui/Sheet";

type MobileDocBucketKey =
  | "ledgers"
  | "design"
  | "tech"
  | "art"
  | "qa"
  | "historical";

const DOC_BUCKETS: ReadonlyArray<{
  key: MobileDocBucketKey;
  label: string;
  icon: StudioIconName;
}> = [
  { key: "ledgers", label: "核心三账本", icon: "lock" },
  { key: "design", label: "策划", icon: "gamepad" },
  { key: "tech", label: "程序", icon: "layers" },
  { key: "art", label: "美术", icon: "palette" },
  { key: "qa", label: "QA", icon: "shield-check" },
  { key: "historical", label: "历史归档", icon: "history" },
];

function classifyDocBucket(item: ProjectKnowledgeItem): MobileDocBucketKey {
  const purified = resolvePurifiedDocBucket(item);
  if (purified === "ledgers") return "ledgers";
  if (purified === "historical") return "historical";
  if (purified === "design") return "design";
  if (purified === "architecture") return "tech";
  if (purified === "art") return "art";
  return "qa";
}

function extractHeadings(markdown: string): Array<{ level: number; text: string }> {
  const headings: Array<{ level: number; text: string }> = [];
  const cleaned = stripMarkdownFrontmatter(markdown);
  for (const line of cleaned.split(/\r?\n/)) {
    const match = line.match(/^(#{1,3})\s+(.+?)\s*$/);
    if (!match) continue;
    headings.push({
      level: match[1]!.length,
      text: match[2]!.replace(/[`*_~]/g, "").trim(),
    });
  }
  return headings;
}

export interface MobileWorkbenchDocsTabProps {
  project: Project;
}

/**
 * Mobile v9.0 单项目移动工作台 — 「文档」页签。
 * 单搜索框 + 默认全部折叠的 6 分类桶（核心三账本 / 策划 / 程序 / 美术 / QA / 历史归档，0 文档自动隐藏）。
 * 点击文档压栈无干扰全屏阅读器（48px + safe-area-top），右上「目录与批注」呼出 Bottom Sheet。
 */
export function MobileWorkbenchDocsTab({ project }: MobileWorkbenchDocsTabProps) {
  const mobileNavStack = useMobileNavStack();
  const [items, setItems] = useState<ProjectKnowledgeItem[]>(() => {
    const cached = getCachedKnowledgeListing(project.id);
    return Array.isArray(cached?.items) ? cached.items : [];
  });
  const [loading, setLoading] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [expandedBuckets, setExpandedBuckets] = useState<Set<MobileDocBucketKey>>(
    () => new Set(),
  );
  const [selectedDoc, setSelectedDoc] = useState<ProjectKnowledgeItem | null>(null);
  const [docContent, setDocContent] = useState<string>("");
  const [docLoading, setDocLoading] = useState(false);
  const [docError, setDocError] = useState<string | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [sheetTab, setSheetTab] = useState<"toc" | "annotations">("toc");
  const readerScrollRef = useRef<HTMLDivElement | null>(null);
  const detailPushedRef = useRef(false);
  const observedDetailTrueRef = useRef(false);

  useEffect(() => {
    let cancelled = false;
    const cached = getCachedKnowledgeListing(project.id);
    if (Array.isArray(cached?.items)) {
      setItems(cached.items);
    }
    if (typeof api.getProjectKnowledge !== "function") return;
    setLoading(true);
    void api
      .getProjectKnowledge(project.id)
      .then((res) => {
        if (cancelled) return;
        setCachedKnowledgeListing(project.id, res);
        setItems(Array.isArray(res?.items) ? res.items : []);
      })
      .catch(() => {
        // retain cached list
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [project.id]);

  // Bidirectional sync with Phase A push stack
  useEffect(() => {
    if (mobileNavStack.projectDetailOpen) {
      observedDetailTrueRef.current = true;
      return;
    }
    if (
      detailPushedRef.current &&
      observedDetailTrueRef.current &&
      selectedDoc != null
    ) {
      detailPushedRef.current = false;
      observedDetailTrueRef.current = false;
      setSelectedDoc(null);
      setSheetOpen(false);
    }
  }, [mobileNavStack.projectDetailOpen, selectedDoc]);

  useEffect(() => {
    return () => {
      if (detailPushedRef.current) {
        detailPushedRef.current = false;
        observedDetailTrueRef.current = false;
        mobileNavStackActions.setProjectDetailOpen(false);
      }
    };
  }, []);

  const openDocReader = (doc: ProjectKnowledgeItem) => {
    detailPushedRef.current = true;
    observedDetailTrueRef.current = false;
    setSelectedDoc(doc);
    setDocError(null);
    setSheetOpen(false);
    mobileNavStackActions.setProjectDetailOpen(true);

    if (doc.kind === "image" || doc.kind === "audio" || doc.kind === "video") {
      setDocContent("");
      setDocLoading(false);
      return;
    }

    const cached = getCachedKnowledgeFile(project.id, doc.path);
    if (cached != null) {
      setDocContent(cached);
      setDocLoading(false);
      return;
    }

    setDocLoading(true);
    setDocContent("");
    if (typeof api.getProjectKnowledgeFile !== "function") {
      setDocLoading(false);
      return;
    }
    void api
      .getProjectKnowledgeFile(project.id, doc.path)
      .then((res) => {
        const nextContent = res.content ?? "";
        setCachedKnowledgeFile(project.id, doc.path, nextContent);
        setDocContent(nextContent);
      })
      .catch((err) => {
        setDocError(err instanceof Error ? err.message : "读取文档失败");
      })
      .finally(() => {
        setDocLoading(false);
      });
  };

  const closeDocReader = () => {
    detailPushedRef.current = false;
    observedDetailTrueRef.current = false;
    setSelectedDoc(null);
    setSheetOpen(false);
    mobileNavStackActions.setProjectDetailOpen(false);
  };

  const queryLower = searchQuery.trim().toLowerCase();

  const buckets = useMemo(() => {
    const map = new Map<MobileDocBucketKey, ProjectKnowledgeItem[]>();
    for (const def of DOC_BUCKETS) map.set(def.key, []);
    for (const item of items) {
      if (queryLower) {
        const hay = `${item.title} ${item.path} ${item.excerpt ?? ""}`.toLowerCase();
        if (!hay.includes(queryLower)) continue;
      }
      const key = classifyDocBucket(item);
      map.get(key)!.push(item);
    }
    return DOC_BUCKETS.map((def) => ({
      ...def,
      docs: map.get(def.key) ?? [],
    })).filter((b) => b.docs.length > 0);
  }, [items, queryLower]);

  const headings = useMemo(() => extractHeadings(docContent), [docContent]);

  const toggleBucket = (key: MobileDocBucketKey) => {
    setExpandedBuckets((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const scrollToHeading = (headingText: string) => {
    setSheetOpen(false);
    const scroller = readerScrollRef.current;
    if (!scroller) return;
    const nodes = scroller.querySelectorAll("h1, h2, h3");
    const target = Array.from(nodes).find((el) =>
      (el.textContent ?? "").trim().includes(headingText),
    );
    target?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  if (selectedDoc) {
    const mediaUrl = resolveMediaUrl(
      `/api/projects/${encodeURIComponent(project.id)}/knowledge/raw?path=${encodeURIComponent(selectedDoc.path)}`,
    );

    return (
      <div
        data-testid="mobile-doc-reader"
        className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-[var(--page-canvas,var(--gs-bg))]"
      >
        <header
          data-testid="mobile-doc-reader-header"
          data-mobile-pushed-header="true"
          className="gs-mob-pushed-head"
        >
          <div className="flex min-w-0 flex-1 items-center gap-1.5">
            <button
              type="button"
              data-testid="mobile-doc-reader-back"
              aria-label="返回文档"
              onClick={closeDocReader}
              className="inline-flex min-h-[44px] shrink-0 items-center gap-1 border-0 bg-transparent px-1 text-[13px] font-medium text-[var(--foreground,var(--gs-text-strong))]"
            >
              <StudioIcon name="arrow-left" size="sm" strokeWidth={1.8} />
              <span>文档</span>
            </button>
            <span aria-hidden="true" className="shrink-0 text-[var(--faint-foreground)]">
              ·
            </span>
            <h1 className="min-w-0 truncate text-[14px] font-semibold leading-5 text-[var(--foreground,var(--gs-text-strong))]">
              {selectedDoc.title}
            </h1>
          </div>
          <button
            type="button"
            data-testid="mobile-doc-reader-toc-btn"
            onClick={() => {
              setSheetTab("toc");
              setSheetOpen(true);
            }}
            className="inline-flex min-h-[44px] shrink-0 items-center gap-1 rounded-[8px] border-0 bg-transparent px-2.5 text-[12px] font-medium text-[var(--foreground,var(--gs-text-strong))]"
          >
            <StudioIcon name="book-open" size="xs" />
            <span>目录与批注</span>
          </button>
        </header>

        <div
          ref={readerScrollRef}
          className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden px-4 py-4 pb-[max(28px,env(safe-area-inset-bottom,0px))]"
        >
          {docLoading ? (
            <div className="flex items-center justify-center gap-2 py-12 text-[13px] text-[var(--muted-foreground)]">
              <StudioIcon name="loader" size="xs" spin />
              <span>正在加载正文…</span>
            </div>
          ) : docError ? (
            <div
              role="alert"
              className="rounded-[10px] bg-[var(--destructive-soft,var(--gs-danger-soft))] px-3.5 py-2.5 text-[13px] text-[var(--destructive,var(--gs-danger))]"
            >
              {docError}
            </div>
          ) : selectedDoc.kind === "image" ? (
            <img
              src={mediaUrl}
              alt={selectedDoc.title}
              className="mx-auto max-h-[70dvh] rounded-[12px] object-contain"
            />
          ) : (
            <article className="gs-mob-wb-doc-prose">
              <div className="mb-3 text-[12px] font-mono text-[var(--muted-foreground,var(--gs-text-muted))]">
                {selectedDoc.path}
              </div>
              <MarkdownContent
                content={stripMarkdownFrontmatter(docContent)}
                context={{
                  surface: "wiki",
                  projectId: project.id,
                  onOpenKnowledgeDoc: (docPath) => {
                    const matched = items.find((i) => i.path === docPath);
                    if (matched) openDocReader(matched);
                  },
                }}
              />
            </article>
          )}
        </div>

        <Sheet
          open={sheetOpen}
          onClose={() => setSheetOpen(false)}
          title="目录与批注"
          testId="mobile-doc-toc-sheet"
        >
          <div className="flex flex-col gap-3 pb-2">
            <div className="flex items-center gap-2 border-b border-[var(--border,var(--gs-border))] pb-2">
              <button
                type="button"
                data-testid="mobile-doc-sheet-tab-toc"
                onClick={() => setSheetTab("toc")}
                className={`gs-mob-wb-lane-tab ${sheetTab === "toc" ? "" : ""}`}
                data-active={sheetTab === "toc" ? "true" : "false"}
              >
                目录
              </button>
              <button
                type="button"
                data-testid="mobile-doc-sheet-tab-annotations"
                onClick={() => setSheetTab("annotations")}
                className="gs-mob-wb-lane-tab"
                data-active={sheetTab === "annotations" ? "true" : "false"}
              >
                批注
              </button>
            </div>

            {sheetTab === "toc" ? (
              headings.length === 0 ? (
                <div className="py-6 text-center text-[13px] text-[var(--muted-foreground)]">
                  当前文档暂无章节标题
                </div>
              ) : (
                <div className="flex flex-col gap-0.5">
                  {headings.map((h, idx) => (
                    <button
                      key={`${h.text}-${idx}`}
                      type="button"
                      onClick={() => scrollToHeading(h.text)}
                      style={{ paddingLeft: `${8 + (h.level - 1) * 14}px` }}
                      className="flex min-h-[44px] w-full items-center rounded-[8px] border-0 bg-transparent pr-2 text-left text-[13px] text-[var(--foreground,var(--gs-text))] active:bg-[var(--surface-hover,var(--gs-surface-hover))]"
                    >
                      <span className="truncate">{h.text}</span>
                    </button>
                  ))}
                </div>
              )
            ) : (
              <div className="max-h-[55dvh] overflow-y-auto">
                <ReportAnnotationsPanel
                  projectId={project.id}
                  targetKind="document"
                  targetKey={selectedDoc.path}
                  targetTitle={selectedDoc.title}
                  layout="compact"
                />
              </div>
            )}
          </div>
        </Sheet>
      </div>
    );
  }

  return (
    <div
      data-testid="mobile-workbench-docs-tab"
      className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-[var(--page-canvas,var(--gs-bg))]"
    >
      <div
        data-testid="project-knowledge-base-view"
        className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
      >
      <div className="shrink-0 border-b border-[var(--border,var(--gs-border))] bg-[var(--page-canvas,var(--gs-surface))] px-3 py-2">
        <div className="flex h-[40px] items-center gap-2 rounded-[10px] bg-[var(--muted-fill,var(--gs-surface-subtle))] px-3">
          <StudioIcon name="search" size="xs" tone="muted" className="shrink-0" />
          <input
            type="search"
            data-testid="mobile-docs-search-input"
            value={searchQuery}
            onChange={(ev) => setSearchQuery(ev.target.value)}
            placeholder="搜索文档标题或路径…"
            className="min-w-0 flex-1 border-0 bg-transparent text-[16px] leading-[22px] text-[var(--foreground,var(--gs-text))] outline-none placeholder:text-[var(--faint-foreground,var(--gs-text-subtle))]"
          />
        </div>
      </div>

      <div className="flex flex-1 min-h-0 flex-col gap-2.5 overflow-y-auto overflow-x-hidden px-3 py-3 pb-[max(20px,env(safe-area-inset-bottom,0px))]">
        {buckets.length === 0 ? (
          <EmptyState
            testId="mobile-docs-empty"
            icon="book-open"
            title={loading ? "正在加载文档…" : "暂无匹配文档"}
            description={
              searchQuery ? "尝试其他搜索关键词。" : "该项目还没有归档的知识文档。"
            }
          />
        ) : (
          buckets.map((bucket) => {
            const expanded = queryLower.length > 0 || expandedBuckets.has(bucket.key);
            return (
              <section
                key={bucket.key}
                data-testid={`mobile-docs-section-${bucket.key}`}
                className="overflow-hidden rounded-[12px] gs-ring-hairline bg-[var(--surface,var(--gs-surface))]"
              >
                <button
                  type="button"
                  data-testid={`mobile-docs-bucket-${bucket.key}`}
                  aria-expanded={expanded}
                  onClick={() => toggleBucket(bucket.key)}
                  className="flex min-h-[48px] w-full items-center justify-between gap-2 border-0 bg-transparent px-3.5 py-2 text-left active:bg-[var(--surface-hover,var(--gs-surface-hover))]"
                >
                  <span className="flex min-w-0 items-center gap-2 text-[14px] font-semibold text-[var(--foreground,var(--gs-text-strong))]">
                    <StudioIcon name={bucket.icon} size="sm" tone="muted" className="shrink-0" />
                    <span className="truncate">{bucket.label}</span>
                    <span className="font-mono text-[12px] font-normal tabular-nums text-[var(--muted-foreground,var(--gs-text-muted))]">
                      {bucket.docs.length}
                    </span>
                  </span>
                  <StudioIcon
                    name="chevron-right"
                    size="sm"
                    tone="muted"
                    className={`shrink-0 transition-transform ${expanded ? "rotate-90" : ""}`}
                  />
                </button>
                {expanded ? (
                  <div className="divide-y divide-[var(--border,var(--gs-border))] border-t border-[var(--border,var(--gs-border))]">
                    {bucket.docs.map((doc) => (
                      <button
                        key={doc.path}
                        type="button"
                        data-testid={`mobile-doc-row-${doc.path}`}
                        onClick={() => openDocReader(doc)}
                        className="flex min-h-[56px] w-full items-center gap-3 border-0 bg-transparent px-3.5 py-2.5 text-left active:bg-[var(--surface-hover,var(--gs-surface-hover))]"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-[14px] font-medium leading-5 text-[var(--foreground,var(--gs-text-strong))]">
                            {doc.title}
                          </div>
                          <div className="mt-0.5 truncate font-mono text-[11px] leading-4 text-[var(--muted-foreground,var(--gs-text-muted))]">
                            {doc.path}
                          </div>
                        </div>
                        <StudioIcon name="chevron-right" size="sm" tone="muted" className="shrink-0" />
                      </button>
                    ))}
                  </div>
                ) : null}
              </section>
            );
          })
        )}
      </div>
      </div>
    </div>
  );
}

import { useEffect, useMemo, useState } from "react";
import type {
  TaskArtifactItem,
  TaskArtifactOpenTarget,
  TaskPublishedDocLink,
  TaskPublishedDocRole,
} from "@gamestudio/protocol";
import { api, type ProjectKnowledgeItem } from "../../../lib/api";
import { StudioIcon, type StudioIconName } from "../../icons";
import { IconActionButton } from "../../ui/IconActionButton";
import { useToast } from "../../ui/Toast";

export interface TaskPublishedDocsSectionProps {
  projectId: string;
  itemId: string;
  publishedDocs: ReadonlyArray<TaskPublishedDocLink>;
  artThumbnails: ReadonlyArray<TaskArtifactItem>;
  linkPickerOpen: boolean;
  onSetLinkPickerOpen: (open: boolean) => void;
  busy: boolean;
  onOpenTarget: (target: TaskArtifactOpenTarget) => void;
  onChanged: (opts?: { refreshDocs?: boolean }) => Promise<void> | void;
}

const ROLE_LABELS: Readonly<Record<TaskPublishedDocRole, string>> = {
  gdd: "总策划案",
  tech_spec: "技术方案",
  art_spec: "美术清单",
  qa_report: "验收报告",
  conclusion: "定案结论",
  reference: "参考文档",
};

const CATEGORY_SHORT_LABELS: Readonly<Record<string, string>> = {
  overview: "核心概览",
  design: "策划",
  tech: "技术",
  art: "美术与音频",
  qa: "QA 与验收",
  standards: "硬约束与规范",
  general: "文档",
};

function categoryIcon(category: string): StudioIconName {
  if (category === "tech" || category === "standards") return "cpu";
  if (category === "art") return "image";
  if (category === "qa") return "shield-check";
  if (category === "overview") return "book-open";
  return "file-text";
}

function formatUpdatedShort(ts: number | null | undefined): string {
  if (!ts) return "";
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return "";
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${mm}-${dd}`;
}

/**
 * 沉淀文档区：
 * - 严格只展示真身位于文档域（docs/）的正式沉淀文档与关联美术缩略图条
 * - 点击任意行直接按 C1-C8 契约在辅助面板打开真身
 * - 支持轻量选择器关联/解绑文档；0 文档且未打开选择器时彻底隐藏
 */
export function TaskPublishedDocsSection({
  projectId,
  itemId,
  publishedDocs,
  artThumbnails,
  linkPickerOpen,
  onSetLinkPickerOpen,
  busy,
  onOpenTarget,
  onChanged,
}: TaskPublishedDocsSectionProps) {
  const toast = useToast();
  const [candidates, setCandidates] = useState<ProjectKnowledgeItem[]>([]);
  const [loadingCandidates, setLoadingCandidates] = useState(false);
  const [searchText, setSearchText] = useState("");
  const [localBusy, setLocalBusy] = useState(false);
  const [failedThumbIds, setFailedThumbIds] = useState<ReadonlySet<string>>(() => new Set());

  useEffect(() => {
    if (!linkPickerOpen || !projectId || typeof api.getProjectKnowledge !== "function") {
      return;
    }
    let cancelled = false;
    setLoadingCandidates(true);
    void api
      .getProjectKnowledge(projectId)
      .then((res) => {
        if (!cancelled) setCandidates(res?.items ?? []);
      })
      .catch(() => {
        if (!cancelled) setCandidates([]);
      })
      .finally(() => {
        if (!cancelled) setLoadingCandidates(false);
      });
    return () => {
      cancelled = true;
    };
  }, [linkPickerOpen, projectId]);

  const linkedPathSet = useMemo(
    () => new Set(publishedDocs.map((d) => d.docPath.trim().toLowerCase())),
    [publishedDocs],
  );

  const filteredCandidates = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    return candidates
      .filter((c) => c.kind === "markdown" && !linkedPathSet.has(c.path.trim().toLowerCase()))
      .filter((c) => {
        if (!q) return true;
        return `${c.title ?? ""} ${c.name ?? ""} ${c.path}`.toLowerCase().includes(q);
      })
      .slice(0, 12);
  }, [candidates, linkedPathSet, searchText]);

  if (publishedDocs.length === 0 && !linkPickerOpen) {
    return null;
  }

  const firstArtDocIdx = publishedDocs.findIndex((d) => d.category === "art");

  const handleLinkDoc = async (doc: ProjectKnowledgeItem) => {
    setLocalBusy(true);
    try {
      await api.upsertWorkItemDocLink(projectId, itemId, {
        docPath: doc.path,
        title: doc.title || doc.name || doc.path,
        category: doc.category,
      });
      setSearchText("");
      onSetLinkPickerOpen(false);
      toast.success("已关联文档");
      await onChanged({ refreshDocs: true });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "关联文档失败");
    } finally {
      setLocalBusy(false);
    }
  };

  const handleUnlinkDoc = async (docPath: string) => {
    setLocalBusy(true);
    try {
      await api.removeWorkItemDocLink(projectId, itemId, docPath);
      await onChanged({ refreshDocs: true });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "解除关联失败");
    } finally {
      setLocalBusy(false);
    }
  };

  const renderArtStrip = () => (
    <div
      data-testid="work-detail-art-strip"
      className="flex flex-wrap items-center gap-2 pl-8 pt-1 pb-2"
    >
      {artThumbnails.map((img) => {
        const failed = failedThumbIds.has(img.id) || !img.thumbnailUrl;
        return (
          <button
            key={img.id}
            type="button"
            title={img.title}
            data-testid={`work-detail-artifact-${img.id}`}
            onClick={() => onOpenTarget(img.openTarget)}
            className="gs-ring-hairline group relative inline-flex h-[42px] w-[68px] shrink-0 items-center justify-center overflow-hidden rounded-[6px] border-0 bg-[var(--app-shell,var(--gs-bg))] p-0 transition-opacity hover:opacity-90"
          >
            {failed ? (
              <StudioIcon name="image" size="sm" tone="muted" aria-hidden />
            ) : (
              <img
                src={img.thumbnailUrl!}
                alt={img.title}
                loading="lazy"
                className="h-full w-full object-cover"
                onError={() =>
                  setFailedThumbIds((prev) => {
                    const next = new Set(prev);
                    next.add(img.id);
                    return next;
                  })
                }
              />
            )}
          </button>
        );
      })}
    </div>
  );

  return (
    <section
      data-testid="work-detail-published-docs-section"
      className="gs-hairline-t space-y-2.5 pt-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <h2 className="m-0 text-[12px] font-semibold text-[var(--muted-foreground,var(--gs-text-muted))]">
            沉淀文档
          </h2>
          <span className="font-mono text-[11px] tabular-nums text-[var(--faint-foreground,var(--gs-text-subtle))]">
            {publishedDocs.length}
          </span>
        </div>
        <button
          type="button"
          data-testid="work-detail-link-doc-btn"
          disabled={busy || localBusy}
          onClick={() => onSetLinkPickerOpen(!linkPickerOpen)}
          className="inline-flex h-[24px] shrink-0 items-center gap-1 rounded-[6px] border-0 bg-transparent px-1.5 text-[12px] font-medium text-[var(--muted-foreground,var(--gs-text-muted))] transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text-strong))]"
        >
          <StudioIcon name="plus" size="xs" aria-hidden />
          <span>关联文档</span>
        </button>
      </div>

      {linkPickerOpen ? (
        <div
          data-testid="work-detail-doc-link-picker"
          className="gs-ring-hairline space-y-2 rounded-[8px] bg-[var(--surface,var(--gs-surface-subtle))] p-2.5"
        >
          <div className="flex items-center gap-2">
            <input
              type="text"
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              placeholder="搜索可关联的文档…"
              className="h-[28px] flex-1 rounded-[6px] border border-[var(--input-border,var(--gs-border))] bg-[var(--page-canvas,var(--gs-surface))] px-2.5 text-[12px] outline-none"
            />
            <IconActionButton
              icon="close"
              size="sm"
              label="关闭文档选择器"
              onClick={() => onSetLinkPickerOpen(false)}
            />
          </div>
          {loadingCandidates ? (
            <div className="py-2 text-center text-[12px] text-[var(--muted-foreground)]">
              正在读取文档列表…
            </div>
          ) : filteredCandidates.length === 0 ? (
            <div className="py-2 text-center text-[12px] text-[var(--faint-foreground)]">
              暂无可关联的新文档
            </div>
          ) : (
            <div className="flex max-h-[200px] flex-col gap-0.5 overflow-y-auto gs-scroll-pane">
              {filteredCandidates.map((doc) => (
                <button
                  key={doc.path}
                  type="button"
                  disabled={localBusy}
                  onClick={() => void handleLinkDoc(doc)}
                  className="flex items-center justify-between gap-2 rounded-[6px] border-0 bg-transparent px-2 py-1.5 text-left text-[12px] transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
                >
                  <span className="min-w-0 truncate text-[var(--foreground)]">
                    {doc.title || doc.name}
                  </span>
                  <span className="shrink-0 font-mono text-[11px] text-[var(--faint-foreground)]">
                    {doc.path}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      ) : null}

      <div className="flex flex-col gap-0.5">
        {publishedDocs.map((doc, idx) => (
          <div key={doc.docPath}>
            <div className="group flex min-h-[36px] items-center gap-2 rounded-[6px] px-2 py-1 transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))]">
              <button
                type="button"
                data-testid={`work-detail-published-doc-${doc.docPath}`}
                onClick={() =>
                  onOpenTarget({
                    kind: "knowledge_doc",
                    projectId,
                    path: doc.docPath,
                    title: doc.title,
                  })
                }
                className="flex min-w-0 flex-1 items-center gap-2.5 border-0 bg-transparent p-0 text-left"
              >
                <span className="inline-flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-[5px] bg-[var(--muted-fill,var(--gs-surface-subtle))] text-[var(--muted-foreground,var(--gs-text-muted))]">
                  <StudioIcon name={categoryIcon(doc.category)} size="xs" aria-hidden />
                </span>
                <span className="w-[60px] shrink-0 text-[11px] text-[var(--faint-foreground,var(--gs-text-subtle))]">
                  {ROLE_LABELS[doc.role] ?? "文档"}
                </span>
                <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-[var(--foreground,var(--gs-text-strong))]">
                  {doc.title}
                </span>
                <span className="hidden shrink-0 rounded-[4px] bg-[var(--brand-soft,var(--gs-accent-soft))] px-1.5 py-0.5 text-[11px] text-[var(--brand,var(--gs-accent-text))] sm:inline-flex">
                  {CATEGORY_SHORT_LABELS[doc.category] ?? doc.category}
                </span>
                {doc.updatedAt ? (
                  <span className="hidden shrink-0 font-mono text-[11px] tabular-nums text-[var(--faint-foreground,var(--gs-text-subtle))] md:inline">
                    {formatUpdatedShort(doc.updatedAt)}
                  </span>
                ) : null}
              </button>
              <button
                type="button"
                data-testid={`work-detail-unlink-doc-${doc.docPath}`}
                aria-label="解除文档关联"
                title="解除文档关联"
                disabled={busy || localBusy}
                onClick={() => void handleUnlinkDoc(doc.docPath)}
                className="inline-flex h-[24px] w-[24px] shrink-0 items-center justify-center rounded-[5px] border-0 bg-transparent text-[var(--faint-foreground,var(--gs-text-subtle))] opacity-0 transition-opacity hover:bg-[var(--surface-selected,var(--gs-surface-hover))] hover:text-[var(--foreground)] focus:opacity-100 group-hover:opacity-100"
              >
                <StudioIcon name="close" size="xs" aria-hidden />
              </button>
            </div>
            {artThumbnails.length > 0 && idx === firstArtDocIdx ? renderArtStrip() : null}
          </div>
        ))}
      </div>
    </section>
  );
}

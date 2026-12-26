import { useEffect, useMemo, useState } from "react";
import { api, type ProjectKnowledgeItem } from "../../../../lib/api";
import { useOptionalStudio } from "../../../../lib/store";
import {
  useOptionalWorkspaceV3,
  type DocsSegmentV5,
} from "../../../../lib/v3/workspace-context";
import { StudioIcon } from "../../../icons";
import { FilterTrigger } from "../../../ui/FilterTrigger";
import {
  ContextualMasterListShell,
  MasterListGroup,
  MasterListRow,
} from "../ContextualMasterListShell";
import type { DocsCol2PanelProps } from "./types";

const CORE_LEDGERS = [
  { path: "docs/_ledger/CONSTRAINTS.md", name: "CONSTRAINTS.md", desc: "硬约束账本" },
  { path: "docs/_ledger/REPO_MAP.md", name: "REPO_MAP.md", desc: "仓库结构索引" },
  { path: "docs/_ledger/STATE_DIGEST.md", name: "STATE_DIGEST.md", desc: "当前开发基线" },
] as const;

const SEGMENT_OPTIONS: ReadonlyArray<{ id: DocsSegmentV5; label: string }> = [
  { id: "all", label: "全部" },
  { id: "wiki", label: "Wiki" },
  { id: "reports", label: "报告" },
];

/**
 * Wave 2 T3 slot: Unified Docs Col 2 panel (Ledgers + Task Reports + Project Wiki).
 */
export function DocsCol2Panel({ projectId, onCollapse }: DocsCol2PanelProps) {
  const studio = useOptionalStudio();
  const v3 = useOptionalWorkspaceV3();
  const [query, setQuery] = useState("");
  const [knowledgeItems, setKnowledgeItems] = useState<ProjectKnowledgeItem[]>([]);

  useEffect(() => {
    if (!projectId || typeof api.getProjectKnowledge !== "function") {
      setKnowledgeItems([]);
      return;
    }
    let cancelled = false;
    void api
      .getProjectKnowledge(projectId)
      .then((res) => {
        if (!cancelled) {
          setKnowledgeItems(Array.isArray(res?.items) ? res.items : []);
        }
      })
      .catch(() => {
        if (!cancelled) setKnowledgeItems([]);
      });
    return () => {
      cancelled = true;
    };
  }, [projectId]);

  const docsSegment: DocsSegmentV5 = v3?.docsSegment ?? "all";
  const q = query.trim().toLowerCase();

  const filteredLedgers = useMemo(
    () =>
      CORE_LEDGERS.filter(
        (l) =>
          !q || `${l.name} ${l.desc} ${l.path}`.toLowerCase().includes(q),
      ),
    [q],
  );

  const filteredWiki = useMemo(
    () =>
      knowledgeItems
        .filter((it) => !it.isLedger)
        .filter(
          (it) =>
            !q || `${it.title} ${it.name} ${it.path}`.toLowerCase().includes(q),
        )
        .slice(0, 30),
    [knowledgeItems, q],
  );

  const inReports =
    studio?.activeTab === "chat" && studio?.projectViewMode === "reports";
  const inWiki =
    studio?.activeTab === "chat" && studio?.projectViewMode === "knowledge";

  const openReports = () => {
    if (!projectId) return;
    v3?.setDocsSegment("reports");
    studio?.openProjectView(projectId, "reports", { navigationMode: "peer" });
  };

  const openWiki = (docPath?: string) => {
    if (!projectId) return;
    v3?.setDocsSegment("wiki");
    if (docPath && studio?.openKnowledgeDoc) {
      studio.openKnowledgeDoc(docPath, projectId, { target: "center" });
    } else {
      studio?.openProjectView(projectId, "knowledge", { navigationMode: "peer" });
    }
  };

  return (
    <ContextualMasterListShell
      testId="col2-docs-panel"
      title="文档"
      onCollapse={onCollapse}
      searchPlaceholder="搜索报告、Wiki 或账本..."
      searchValue={query}
      onSearchChange={setQuery}
      headerActions={[
        {
          id: "open-wiki-create",
          icon: "plus",
          label: "新建或管理文档",
          testId: "col2-docs-add-btn",
          onClick: () => openWiki(),
        },
      ]}
      filterSlot={
        <FilterTrigger
          label={
            docsSegment === "all"
              ? "全部类型"
              : docsSegment === "wiki"
                ? "仅 Wiki"
                : "仅报告"
          }
          testId="col2-docs-filter-toggle"
          onClick={() => {
            const next: DocsSegmentV5 =
              docsSegment === "all"
                ? "reports"
                : docsSegment === "reports"
                  ? "wiki"
                  : "all";
            v3?.setDocsSegment(next);
          }}
        />
      }
      sortSlot={
        <span className="inline-flex items-center gap-1 text-[11px] text-[var(--faint-foreground)]">
          最近更新
          <StudioIcon name="arrow-down" size="xs" />
        </span>
      }
      subStripSlot={
        <div className="flex items-center gap-1" role="tablist" aria-label="文档分段">
          {SEGMENT_OPTIONS.map((seg) => {
            const active = docsSegment === seg.id;
            return (
              <button
                key={seg.id}
                type="button"
                role="tab"
                aria-selected={active}
                data-testid={`col2-docs-seg-${seg.id}`}
                data-active={active ? "true" : "false"}
                onClick={() => {
                  v3?.setDocsSegment(seg.id);
                  if (seg.id === "reports") openReports();
                  else if (seg.id === "wiki") openWiki();
                }}
                className={`inline-flex h-[24px] flex-1 items-center justify-center rounded-[6px] border-0 text-[12px] font-medium transition-colors ${
                  active
                    ? "bg-[var(--surface-selected)] text-[var(--foreground)]"
                    : "bg-transparent text-[var(--muted-foreground)] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]"
                }`}
              >
                {seg.label}
              </button>
            );
          })}
        </div>
      }
    >
      {docsSegment !== "reports" ? (
        <MasterListGroup
          label="核心三账本"
          count={filteredLedgers.length}
          testId="col2-docs-group-ledgers"
        >
          {filteredLedgers.map((ledger) => (
            <MasterListRow
              key={ledger.path}
              leading={<StudioIcon name="lock" size="xs" className="text-[var(--faint-foreground)]" />}
              title={ledger.name}
              meta={ledger.desc}
              onClick={() => openWiki(ledger.path)}
            />
          ))}
        </MasterListGroup>
      ) : null}

      {docsSegment !== "wiki" ? (
        <MasterListGroup label="任务报告" testId="col2-docs-group-reports">
          <MasterListRow
            testId="project-view-tab-reports"
            active={inReports}
            leading={
              <StudioIcon name="clipboard-check" size="sm" className="text-[var(--muted-foreground)]" />
            }
            title="任务报告与交付明细"
            meta="汇总 · 创意 · 产物归档"
            onClick={openReports}
          />
        </MasterListGroup>
      ) : null}

      {docsSegment !== "reports" ? (
        <MasterListGroup
          label="项目 Wiki"
          count={filteredWiki.length}
          testId="col2-docs-group-wiki"
        >
          <MasterListRow
            testId="project-view-tab-kb"
            active={inWiki}
            leading={
              <StudioIcon name="book-open" size="sm" className="text-[var(--muted-foreground)]" />
            }
            title="全部 Wiki 文档"
            meta="策划 · 架构 · 美术 · QA"
            onClick={() => openWiki()}
          />
          {filteredWiki.map((doc) => (
            <MasterListRow
              key={doc.path}
              leading={
                <StudioIcon name="file-text" size="xs" className="text-[var(--faint-foreground)]" />
              }
              title={doc.title || doc.name}
              meta={doc.category}
              onClick={() => openWiki(doc.path)}
            />
          ))}
        </MasterListGroup>
      ) : null}
    </ContextualMasterListShell>
  );
}

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
} from "react";
import {
  api,
  type ExcludedKnowledgeCandidate,
  type KnowledgeExclusionReason,
  type ProjectKnowledgeItem,
  type ProjectKnowledgeListing,
  type ReportAnnotationCountEntry,
} from "../../../../lib/api";
import {
  buildWikiDocCardQuote,
  isEditableEventTarget,
} from "../../../../lib/chat-quotes-ui";
import { makeAnnotationCountKey } from "../../../../lib/report-annotations-ui";
import { useOptionalStudio } from "../../../../lib/store";
import {
  bumpDocsDataVersion,
  markDocsCol2Mounted,
  requestCreateWikiDoc,
  resetDocsFilters,
  selectDocsWikiPath,
  setDocsBucketFilter,
  setDocsSearchQuery,
  setDocsSort,
  useDocsCol2State,
} from "../../../../lib/v3/docs-col2-store";
import {
  getCachedKnowledgeListing,
  getCachedReportAnnotationCounts,
  setCachedKnowledgeListing,
  setCachedReportAnnotationCounts,
} from "../../../../lib/view-cache";
import {
  DOCS_BUCKET_FILTER_OPTIONS,
  DOCS_SORT_CYCLE_ORDER,
  DOCS_SORT_LABELS,
  filterAndSortPurifiedDocs,
  isGeneralReferenceFallback,
  PURIFIED_ACTIVE_BUCKET_ORDER,
  PURIFIED_DOC_BUCKET_META,
  resolvePurifiedDocBucket,
  resolveWikiDocStatus,
  type DocsBucketFilter,
  type PurifiedDocBucket,
} from "../../../../lib/wiki-filters";
import { StudioIcon, type StudioIconName } from "../../../icons";
import {
  QuoteContextMenu,
  copyTextSafely,
  useQuoteContextMenu,
  type QuoteContextMenuItem,
} from "../../../quotes";
import { Button } from "../../../ui/Button";
import { Dialog } from "../../../ui/Dialog";
import { FilterTrigger } from "../../../ui/FilterTrigger";
import { IconActionButton } from "../../../ui/IconActionButton";
import { Menu, type MenuItem } from "../../../ui/Menu";
import {
  ContextualMasterListShell,
  MasterListGroup,
  MasterListRow,
} from "../ContextualMasterListShell";
import type { DocsCol2PanelProps } from "./types";
import "../../../../styles/v3/reports-wiki-v2.css";

const CORE_LEDGERS = [
  {
    fileName: "CONSTRAINTS.md",
    path: "docs/_ledger/CONSTRAINTS.md",
    desc: "硬约束账本",
  },
  {
    fileName: "REPO_MAP.md",
    path: "docs/_ledger/REPO_MAP.md",
    desc: "仓库结构索引",
  },
  {
    fileName: "STATE_DIGEST.md",
    path: "docs/_ledger/STATE_DIGEST.md",
    desc: "当前开发基线",
  },
] as const;

const EXCLUSION_REASON_LABELS: Readonly<
  Record<KnowledgeExclusionReason, string>
> = {
  excluded_directory: "过程目录",
  task_report_pattern: "任务报告",
  process_artifact_pattern: "过程产物",
  explicit_frontmatter: "显式排除",
  non_core_asset: "过程截图",
  legacy_unstandardized: "老旧未规范",
};

function getKindIconName(kind: string): StudioIconName {
  if (kind === "image") return "image";
  if (kind === "video") return "video";
  if (kind === "audio") return "audio";
  if (kind === "json") return "file-code";
  return "file-text";
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function formatCompactTime(ts: number): string {
  try {
    const d = new Date(ts);
    if (Number.isNaN(d.getTime())) return "";
    return `${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  } catch {
    return "";
  }
}

/**
 * v8 Track W3: Purified Docs (Wiki) Col 2 panel.
 * Houses only durable project assets across 5 active semantic buckets
 * (Core Ledgers, Standards, Architecture, Art & Visual Style, Design & Gameplay)
 * plus a collapsed Historical & Superseded group, a single bucket filter dropdown,
 * and the shield-check admission governance dialog.
 */
export function DocsCol2Panel({ projectId, onCollapse }: DocsCol2PanelProps) {
  const studio = useOptionalStudio();
  const docsState = useDocsCol2State(projectId);

  const [knowledgeListing, setKnowledgeListing] =
    useState<ProjectKnowledgeListing | null>(() =>
      projectId ? getCachedKnowledgeListing(projectId) : null,
    );
  const [annotationCountsMap, setAnnotationCountsMap] = useState<
    Record<string, ReportAnnotationCountEntry>
  >(() =>
    projectId ? (getCachedReportAnnotationCounts(projectId) ?? {}) : {},
  );

  const [bucketMenuOpen, setBucketMenuOpen] = useState(false);
  const [governanceOpen, setGovernanceOpen] = useState(false);
  const [updatingAdmissionPath, setUpdatingAdmissionPath] = useState<
    string | null
  >(null);
  const [refreshingLedgers, setRefreshingLedgers] = useState(false);
  const [collapsedBuckets, setCollapsedBuckets] = useState<
    Partial<Record<PurifiedDocBucket, boolean>>
  >({});
  const [historicalExpanded, setHistoricalExpanded] = useState(false);
  const lastAutoExpandedDocPathRef = useRef<string | null>(null);

  const bucketFilterBtnRef = useRef<HTMLButtonElement | null>(null);
  const { contextMenu, openContextMenu, closeContextMenu } =
    useQuoteContextMenu();

  useEffect(() => markDocsCol2Mounted(), []);

  const dispatchVersion = projectId
    ? (studio?.dispatchVersionByProject?.[projectId] ?? 0)
    : 0;

  useEffect(() => {
    if (!projectId) {
      setKnowledgeListing(null);
      setAnnotationCountsMap({});
      return;
    }
    const cachedKb = getCachedKnowledgeListing(projectId);
    const cachedAnn = getCachedReportAnnotationCounts(projectId);
    setKnowledgeListing(cachedKb);
    setAnnotationCountsMap(cachedAnn ?? {});

    let cancelled = false;

    if (typeof api.getProjectKnowledge === "function") {
      void api
        .getProjectKnowledge(projectId)
        .then((res) => {
          if (cancelled || !res) return;
          setCachedKnowledgeListing(projectId, res);
          setKnowledgeListing(res);
        })
        .catch(() => {
          if (!cancelled && !cachedKb) {
            setKnowledgeListing(null);
          }
        });
    }

    if (typeof api.getProjectReportAnnotationCounts === "function") {
      void api
        .getProjectReportAnnotationCounts(projectId)
        .then((res) => {
          if (cancelled) return;
          const map: Record<string, ReportAnnotationCountEntry> = {};
          for (const entry of res?.counts ?? []) {
            map[makeAnnotationCountKey(entry.targetKind, entry.targetKey)] =
              entry;
          }
          setCachedReportAnnotationCounts(projectId, map);
          setAnnotationCountsMap(map);
        })
        .catch(() => {
          // ignore optional annotation count failure
        });
    }

    return () => {
      cancelled = true;
    };
  }, [projectId, dispatchVersion, docsState.dataVersion]);

  const inWiki =
    studio?.activeTab === "chat" && studio?.projectViewMode === "knowledge";

  const bucketFilter: DocsBucketFilter = docsState.docsBucketFilter;
  const q = docsState.searchQuery.trim().toLowerCase();

  const knowledgeItems = useMemo(
    () => knowledgeListing?.items ?? [],
    [knowledgeListing],
  );

  const resolvedLedgers = useMemo(() => {
    const matchedPaths = new Set<string>();
    const coreEntries = CORE_LEDGERS.map((ledger) => {
      const matched = knowledgeItems.find(
        (it) =>
          resolvePurifiedDocBucket(it) === "ledgers" &&
          it.path.toLowerCase().endsWith(`/${ledger.fileName.toLowerCase()}`),
      );
      if (matched) matchedPaths.add(matched.path);
      return {
        fileName: ledger.fileName,
        path: matched?.path ?? ledger.path,
        desc: ledger.desc,
        item: matched ?? null,
      };
    });
    const extraLedgers = knowledgeItems
      .filter(
        (it) =>
          resolvePurifiedDocBucket(it) === "ledgers" &&
          !matchedPaths.has(it.path),
      )
      .map((it) => ({
        fileName: it.name || it.path.split("/").pop() || it.path,
        path: it.path,
        desc: it.title || it.excerpt || "核心账本",
        item: it,
      }));
    return [...coreEntries, ...extraLedgers];
  }, [knowledgeItems]);

  const visibleLedgers = useMemo(() => {
    if (!q) return resolvedLedgers;
    return resolvedLedgers.filter((ledger) => {
      const hay = [
        ledger.fileName,
        ledger.path,
        ledger.desc,
        ledger.item?.title ?? "",
        ledger.item?.excerpt ?? "",
      ]
        .join("\n")
        .toLowerCase();
      return hay.includes(q);
    });
  }, [q, resolvedLedgers]);

  const queryFilteredAllItems = useMemo(
    () =>
      filterAndSortPurifiedDocs(knowledgeItems, {
        bucketFilter: "all",
        sortBy: docsState.docsSort,
        query: docsState.searchQuery,
        legacyFilters: docsState.wikiFilters,
      }),
    [
      docsState.docsSort,
      docsState.searchQuery,
      docsState.wikiFilters,
      knowledgeItems,
    ],
  );

  const bucketFilterCounts = useMemo<Record<DocsBucketFilter, number>>(() => {
    const counts: Record<DocsBucketFilter, number> = {
      active: 0,
      ledgers: 0,
      standards: 0,
      architecture: 0,
      art: 0,
      design: 0,
      all: queryFilteredAllItems.length,
    };
    for (const item of queryFilteredAllItems) {
      const bucket = resolvePurifiedDocBucket(item);
      if (bucket === "historical") continue;
      counts.active += 1;
      counts[bucket] += 1;
    }
    return counts;
  }, [queryFilteredAllItems]);

  const groupedNonLedgerDocs = useMemo(() => {
    const groups: Record<
      Exclude<PurifiedDocBucket, "ledgers">,
      ProjectKnowledgeItem[]
    > = {
      standards: [],
      architecture: [],
      art: [],
      design: [],
      historical: [],
    };
    for (const item of queryFilteredAllItems) {
      const bucket = resolvePurifiedDocBucket(item);
      if (bucket === "ledgers") continue;
      groups[bucket].push(item);
    }
    return groups;
  }, [queryFilteredAllItems]);

  const showLedgersGroup =
    (bucketFilter === "active" ||
      bucketFilter === "all" ||
      bucketFilter === "ledgers") &&
    (!q || visibleLedgers.length > 0);

  const activeBucketsToRender = useMemo(() => {
    if (bucketFilter === "ledgers") return [] as const;
    if (bucketFilter === "active" || bucketFilter === "all") {
      return PURIFIED_ACTIVE_BUCKET_ORDER.filter(
        (key) => groupedNonLedgerDocs[key].length > 0,
      );
    }
    return [bucketFilter] as ReadonlyArray<
      (typeof PURIFIED_ACTIVE_BUCKET_ORDER)[number]
    >;
  }, [bucketFilter, groupedNonLedgerDocs]);

  const historicalDocs = groupedNonLedgerDocs.historical;
  const showHistoricalGroup =
    historicalDocs.length > 0 &&
    (bucketFilter === "active" || bucketFilter === "all");

  const activeWikiIsHistorical = useMemo(() => {
    if (!docsState.wikiActivePath) return false;
    const matched = knowledgeItems.find(
      (i) => i.path === docsState.wikiActivePath,
    );
    return matched ? resolvePurifiedDocBucket(matched) === "historical" : false;
  }, [docsState.wikiActivePath, knowledgeItems]);

  useEffect(() => {
    const activePath = docsState.wikiActivePath;
    if (!activePath || !inWiki) return;
    const selectionKey = `${activePath}:${docsState.wikiSelectionNonce}`;
    if (lastAutoExpandedDocPathRef.current === selectionKey) return;
    const matched = knowledgeItems.find(
      (i) => i.path === activePath || i.path.endsWith(`/${activePath}`),
    );
    if (!matched) return;
    const bucket = resolvePurifiedDocBucket(matched);
    lastAutoExpandedDocPathRef.current = selectionKey;
    if (bucket === "ledgers") return;
    if (bucket === "historical") {
      setHistoricalExpanded(true);
      return;
    }
    setCollapsedBuckets((prev) =>
      prev[bucket] ? { ...prev, [bucket]: false } : prev,
    );
  }, [docsState.wikiActivePath, docsState.wikiSelectionNonce, inWiki, knowledgeItems]);

  const showHistoricalExpanded =
    historicalExpanded ||
    bucketFilter === "all" ||
    Boolean(q) ||
    activeWikiIsHistorical;

  const hasAnyVisibleDocs =
    showLedgersGroup ||
    activeBucketsToRender.length > 0 ||
    showHistoricalGroup;

  const headerDocCount = knowledgeListing
    ? bucketFilterCounts[bucketFilter]
    : undefined;

  const governanceItems = useMemo<ExcludedKnowledgeCandidate[]>(
    () => knowledgeListing?.governance?.excludedItems ?? [],
    [knowledgeListing?.governance?.excludedItems],
  );
  const excludedCount =
    knowledgeListing?.governance?.excludedCount ?? governanceItems.length;

  const currentBucketOption =
    DOCS_BUCKET_FILTER_OPTIONS.find((opt) => opt.key === bucketFilter) ??
    DOCS_BUCKET_FILTER_OPTIONS[0]!;

  const openWikiCenter = useCallback(() => {
    if (!projectId) return;
    if (!inWiki) {
      studio?.openProjectView?.(projectId, "knowledge", {
        navigationMode: "peer",
      });
    }
  }, [inWiki, projectId, studio]);

  const handleCreateWikiDoc = () => {
    if (!projectId) return;
    requestCreateWikiDoc(projectId);
    openWikiCenter();
  };

  const handleSelectWikiDoc = (docPath: string) => {
    if (!projectId) return;
    selectDocsWikiPath(projectId, docPath);
    if (!inWiki) {
      if (typeof studio?.openKnowledgeDoc === "function") {
        studio.openKnowledgeDoc(docPath, projectId, {
          target: "center",
          navigationMode: "peer",
        });
        return;
      }
      openWikiCenter();
    }
  };

  const handleRefreshLedgers = async () => {
    if (
      !projectId ||
      refreshingLedgers ||
      typeof api.refreshProjectLedgers !== "function"
    ) {
      return;
    }
    setRefreshingLedgers(true);
    try {
      await api.refreshProjectLedgers(projectId);
      bumpDocsDataVersion(projectId);
    } finally {
      setRefreshingLedgers(false);
    }
  };

  const handlePromoteDoc = async (docPath: string) => {
    if (
      !projectId ||
      updatingAdmissionPath ||
      typeof api.updateKnowledgeDocAdmission !== "function"
    ) {
      return;
    }
    setUpdatingAdmissionPath(docPath);
    try {
      await api.updateKnowledgeDocAdmission(projectId, docPath, true);
      bumpDocsDataVersion(projectId);
      setGovernanceOpen(false);
      handleSelectWikiDoc(docPath);
    } finally {
      setUpdatingAdmissionPath(null);
    }
  };

  const handleCycleSort = () => {
    if (!projectId) return;
    const idx = DOCS_SORT_CYCLE_ORDER.indexOf(docsState.docsSort);
    const next =
      DOCS_SORT_CYCLE_ORDER[(idx + 1) % DOCS_SORT_CYCLE_ORDER.length]!;
    setDocsSort(projectId, next);
  };

  const bucketFilterMenuItems = useMemo<MenuItem[]>(
    () =>
      DOCS_BUCKET_FILTER_OPTIONS.map((opt) => ({
        id: `bucket-${opt.key}`,
        label: opt.label,
        icon: bucketFilter === opt.key ? "check" : opt.icon,
        shortcut: knowledgeListing
          ? String(bucketFilterCounts[opt.key] ?? 0)
          : undefined,
        dividerBefore: opt.dividerBefore,
        testId: `col2-docs-filter-opt-${opt.key}`,
        onSelect: () => {
          if (!projectId) return;
          setDocsBucketFilter(projectId, opt.key);
          openWikiCenter();
        },
      })),
    [bucketFilter, bucketFilterCounts, knowledgeListing, openWikiCenter, projectId],
  );

  const openWikiRowContextMenu = (
    e: ReactMouseEvent<HTMLElement>,
    doc: ProjectKnowledgeItem,
  ) => {
    if (!projectId || isEditableEventTarget(e.target)) return;
    e.preventDefault();
    e.stopPropagation();
    const items: QuoteContextMenuItem[] = [
      {
        id: "quote",
        label: "引用此文档到总控对话",
        icon: "quote",
        onSelect: () =>
          studio?.stageQuoteToProjectChat?.(
            projectId,
            buildWikiDocCardQuote({
              path: doc.path,
              title: doc.title || doc.name || doc.path,
              excerpt: doc.excerpt,
              projectId,
              isProcessArtifact: false,
              sourceTaskId: doc.producedByJobId ?? null,
            }),
            { navigateToChat: true },
          ),
      },
      {
        id: "copy",
        label: "复制文档路径",
        icon: "copy",
        dividerBefore: true,
        onSelect: () => void copyTextSafely(doc.path),
      },
    ];
    openContextMenu(e.clientX, e.clientY, items, {
      cardId: `kb:${doc.path}`,
      headerLabel: "Wiki 文档",
    });
  };

  const renderDocRow = (
    doc: ProjectKnowledgeItem,
    bucket: Exclude<PurifiedDocBucket, "ledgers">,
  ) => {
    const selected = inWiki && docsState.wikiActivePath === doc.path;
    const isHistorical = bucket === "historical";
    const openAnnCount =
      annotationCountsMap[makeAnnotationCountKey("document", doc.path)]
        ?.openCount ?? 0;
    const docStatus = resolveWikiDocStatus(doc);
    const metaLabel = isHistorical
      ? docStatus === "archived"
        ? "已归档"
        : "已替代"
      : [
          docStatus === "draft" ? "草案" : "",
          isGeneralReferenceFallback(doc) ? "通用参考" : "",
          doc.producedByRole
            ? `${doc.producedByRole}产出`
            : formatCompactTime(doc.updatedAt),
        ]
          .filter(Boolean)
          .join(" · ");

    return (
      <button
        key={doc.path}
        type="button"
        data-testid="col2-docs-wiki-item"
        data-path={doc.path}
        data-bucket={bucket}
        data-active={selected ? "true" : "false"}
        aria-current={selected ? "page" : undefined}
        title={doc.title || doc.name}
        onClick={() => handleSelectWikiDoc(doc.path)}
        onContextMenu={(e) => openWikiRowContextMenu(e, doc)}
        className={`gs-v5-master-row flex w-full min-w-0 max-w-full items-stretch overflow-hidden gap-2 rounded-[8px] px-2.5 py-1.5 text-left transition-colors ${
          isHistorical && !selected ? "opacity-75 hover:opacity-100" : ""
        }`}
      >
        <span className="mt-[2px] flex shrink-0 items-center justify-center self-start">
          <StudioIcon
            name={getKindIconName(doc.kind)}
            size="xs"
            className="text-[var(--faint-foreground)]"
          />
        </span>
        <span className="min-w-0 flex-1">
          <span
            title={doc.title || doc.name}
            className="block truncate text-[13px] leading-[18px]"
          >
            {doc.title || doc.name}
          </span>
          {metaLabel ? (
            <span className="mt-0.5 block truncate text-[11px] leading-[15px] tabular-nums text-[var(--faint-foreground)]">
              {metaLabel}
            </span>
          ) : null}
        </span>
        {openAnnCount > 0 && !isHistorical ? (
          <span className="ml-1 inline-flex shrink-0 items-center gap-0.5 self-center font-mono text-[11px] tabular-nums gs-status-text-warning">
            <StudioIcon name="annotate" size="xs" aria-hidden />
            <span>{openAnnCount}</span>
          </span>
        ) : null}
      </button>
    );
  };

  return (
    <ContextualMasterListShell
      testId="col2-docs-panel"
      title="文档"
      count={headerDocCount}
      onCollapse={onCollapse}
      listClassName="gap-1.5 pt-1.5 pb-4"
      searchPlaceholder="搜索项目文档与规范..."
      searchValue={docsState.searchQuery}
      onSearchChange={(next) => {
        if (projectId) setDocsSearchQuery(projectId, next);
      }}
      headerActions={[
        {
          id: "open-wiki-create",
          icon: "plus",
          label: "新建文档",
          testId: "col2-docs-add-btn",
          onClick: handleCreateWikiDoc,
        },
      ]}
      headerActionsExtra={
        <IconActionButton
          icon="shield-check"
          label={
            excludedCount > 0
              ? `准入治理 · ${excludedCount} 份已隔离过程产物`
              : "Wiki 准入治理"
          }
          testId="wiki-governance-toggle"
          active={governanceOpen}
          dotTone={excludedCount > 0 ? "warning" : null}
          tooltipPlacement="bottom"
          onClick={() => setGovernanceOpen(true)}
        />
      }
      filterSlot={
        <>
          <FilterTrigger
            ref={bucketFilterBtnRef}
            label={currentBucketOption.label}
            testId="col2-docs-filter-toggle"
            open={bucketMenuOpen}
            active={bucketFilter !== "active"}
            className="min-w-0 max-w-[144px]"
            onClick={() => setBucketMenuOpen((v) => !v)}
          />
          <Menu
            open={bucketMenuOpen}
            anchorRef={bucketFilterBtnRef}
            ignoreOutsideRefs={[bucketFilterBtnRef]}
            align="start"
            testId="col2-docs-bucket-filter-menu"
            ariaLabel="筛选文档分类"
            minWidth={204}
            items={bucketFilterMenuItems}
            onClose={() => setBucketMenuOpen(false)}
          />
        </>
      }
      sortSlot={
        <button
          type="button"
          data-testid="col2-docs-sort-toggle"
          title="切换文档排序方式"
          onClick={handleCycleSort}
          className="gs-v3-quiet-sort-btn shrink-0"
        >
          <span>{DOCS_SORT_LABELS[docsState.docsSort]}</span>
          <StudioIcon
            name={
              docsState.docsSort === "title_asc"
                ? "arrow-up-down"
                : "arrow-down"
            }
            size="xs"
            aria-hidden
          />
        </button>
      }
    >
      {/* 1. 核心三账本（置顶，带 [Lock] 与 0-Token [↻] 刷新） */}
      {showLedgersGroup ? (
        <MasterListGroup
          label="核心三账本"
          count={visibleLedgers.length}
          testId="col2-docs-group-ledgers"
          open={!collapsedBuckets.ledgers}
          onToggle={(next) =>
            setCollapsedBuckets((prev) => ({ ...prev, ledgers: !next }))
          }
          action={
            <IconActionButton
              icon="refresh"
              size="sm"
              label="0-Token 刷新三账本"
              testId="col2-ledgers-refresh-btn"
              loading={refreshingLedgers}
              tooltipPlacement="bottom"
              onClick={() => void handleRefreshLedgers()}
            />
          }
        >
          {visibleLedgers.map((ledger) => {
            const selected = inWiki && docsState.wikiActivePath === ledger.path;
            return (
              <div
                key={ledger.path}
                data-path={ledger.path}
                title={ledger.desc}
                className="min-w-0"
              >
                <MasterListRow
                  testId={`col2-docs-ledger-${ledger.fileName}`}
                  active={selected}
                  className="py-1"
                  leading={
                    <StudioIcon
                      name="lock"
                      size="xs"
                      className="text-[var(--faint-foreground)]"
                    />
                  }
                  title={ledger.fileName}
                  onClick={() => handleSelectWikiDoc(ledger.path)}
                />
              </div>
            );
          })}
        </MasterListGroup>
      ) : null}

      {/* 2–5. 四大现行语义资产分类（硬约束与规范 / 架构设计 / 美术与视觉风格 / 玩法与策划文档） */}
      {activeBucketsToRender.map((bucketKey) => {
        const meta = PURIFIED_DOC_BUCKET_META[bucketKey];
        const docsInBucket = groupedNonLedgerDocs[bucketKey];
        return (
          <MasterListGroup
            key={bucketKey}
            label={meta.label}
            count={docsInBucket.length}
            testId={`col2-docs-group-${bucketKey}`}
            open={!collapsedBuckets[bucketKey]}
            onToggle={(next) =>
              setCollapsedBuckets((prev) => ({ ...prev, [bucketKey]: !next }))
            }
          >
            {docsInBucket.length === 0 ? (
              <div className="px-2.5 py-2 text-[12px] text-[var(--faint-foreground)]">
                暂无此类文档
              </div>
            ) : (
              <div className="gs-v5-docs-dir-children flex flex-col gap-0.5 min-w-0">
                {docsInBucket.map((doc) => renderDocRow(doc, bucketKey))}
              </div>
            )}
          </MasterListGroup>
        );
      })}

      {/* 6. 历史与已替代文档（默认折叠，视觉降噪） */}
      {showHistoricalGroup ? (
        <div
          data-testid="col2-docs-group-historical"
          className="flex flex-col gap-0.5 min-w-0 pt-1"
        >
          <button
            type="button"
            data-testid="col2-docs-wiki-historical-toggle"
            aria-expanded={showHistoricalExpanded}
            onClick={() => setHistoricalExpanded((v) => !v)}
            className="gs-v5-docs-dir-btn flex h-[26px] w-full items-center gap-1.5 rounded-[6px] border-0 bg-transparent px-2 text-left text-[12px] font-medium text-[var(--faint-foreground)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]"
          >
            <StudioIcon
              name={showHistoricalExpanded ? "chevron-down" : "chevron-right"}
              size="xs"
              className="shrink-0"
            />
            <StudioIcon name="history" size="xs" className="shrink-0" />
            <span className="min-w-0 flex-1 truncate">
              {PURIFIED_DOC_BUCKET_META.historical.label}
            </span>
            <span className="shrink-0 font-mono text-[11px] font-normal tabular-nums">
              {historicalDocs.length}
            </span>
          </button>
          {showHistoricalExpanded ? (
            <div className="gs-v5-docs-dir-children flex flex-col gap-0.5 min-w-0">
              {historicalDocs.map((doc) => renderDocRow(doc, "historical"))}
            </div>
          ) : null}
        </div>
      ) : null}

      {!hasAnyVisibleDocs ? (
        <div
          data-testid="col2-docs-empty"
          className="flex flex-col items-center gap-2 px-3 py-6 text-center text-[12px] text-[var(--faint-foreground)]"
        >
          <span>暂无匹配的文档</span>
          {(q || bucketFilter !== "active") && projectId ? (
            <button
              type="button"
              data-testid="col2-docs-reset-filters"
              onClick={() => resetDocsFilters(projectId)}
              className="border-0 bg-transparent px-2 py-1 rounded-[6px] text-[12px] font-medium text-[var(--muted-foreground)] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)] transition-colors"
            >
              清空筛选
            </button>
          ) : null}
        </div>
      ) : null}

      {/* Admission Governance Audit Dialog (relocated to slot 1 shield-check trigger) */}
      <Dialog
        open={governanceOpen}
        onClose={() => setGovernanceOpen(false)}
        title="已隔离过程产物审计"
        description={
          excludedCount > 0
            ? `已隔离 ${excludedCount} 份过程产物，可选择提权纳入核心 Wiki。`
            : "当前暂无被隔离的过程产物。"
        }
        size="lg"
      >
        <div
          data-testid="wiki-governance-panel"
          className="flex flex-col gap-2 max-h-[60vh] overflow-y-auto gs-scroll-pane min-w-0 p-1"
        >
          <div className="flex items-center justify-end pb-2.5 border-b border-[var(--border,var(--gs-wiki-hairline))]">
            <Button
              variant="ghost"
              size="sm"
              trailingIcon="arrow-up-right"
              testId="wiki-goto-task-reports"
              onClick={() => {
                setGovernanceOpen(false);
                if (projectId) {
                  studio?.openProjectView?.(projectId, "reports", {
                    navigationMode: "drill",
                  });
                }
              }}
            >
              前往任务报告
            </Button>
          </div>
          {governanceItems.length === 0 ? (
            <div className="py-8 text-center text-[12px] text-[var(--faint-foreground)]">
              所有核心文档均已规范归档。
            </div>
          ) : (
            governanceItems.map((ex) => (
              <div
                key={ex.path}
                className="flex items-center justify-between gap-3 rounded-lg px-2 py-2 hover:bg-[var(--surface-hover,var(--gs-surface-subtle))]"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      title={ex.title}
                      className="truncate text-[13px] font-medium text-[var(--gs-text)]"
                    >
                      {ex.title}
                    </span>
                    <span className="shrink-0 rounded-[5px] bg-[var(--muted-fill,var(--gs-surface-subtle))] px-1.5 py-0.5 text-[11px] font-medium text-[var(--muted-foreground,var(--gs-text-muted))]">
                      {EXCLUSION_REASON_LABELS[ex.exclusionReason]}
                    </span>
                  </div>
                  <div
                    title={ex.path}
                    className="truncate font-mono text-[11px] gs-text-muted"
                  >
                    {ex.path}
                  </div>
                </div>
                {ex.kind === "markdown" ? (
                  <Button
                    variant="secondary"
                    size="sm"
                    testId="wiki-promote-doc-btn"
                    disabled={updatingAdmissionPath === ex.path}
                    onClick={() => void handlePromoteDoc(ex.path)}
                  >
                    {updatingAdmissionPath === ex.path ? "处理中…" : "纳入 Wiki"}
                  </Button>
                ) : null}
              </div>
            ))
          )}
        </div>
      </Dialog>

      <QuoteContextMenu
        open={Boolean(contextMenu?.open)}
        x={contextMenu?.x ?? 0}
        y={contextMenu?.y ?? 0}
        headerLabel={contextMenu?.headerLabel}
        items={contextMenu?.items ?? []}
        onClose={closeContextMenu}
      />
    </ContextualMasterListShell>
  );
}

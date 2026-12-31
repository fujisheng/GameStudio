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
import { useOptionalWorkspaceV3 } from "../../../../lib/v3/workspace-context";
import {
  setGlobalDocTarget,
  useAllProjectsInlineState,
  type WorkspaceScope,
} from "../../../../lib/v3/workspace-scope";
import {
  bumpDocsDataVersion,
  markDocsCol2Mounted,
  requestCreateWikiDoc,
  resetDocsFilters,
  selectDocsWikiPath,
  setDocsGroupMode,
  setDocsSearchQuery,
  setDocsSort,
  useDocsCol2State,
} from "../../../../lib/v3/docs-col2-store";
import type { DocLinkedWorkItemSummary } from "@gamestudio/protocol";
import {
  getCachedKnowledgeListing,
  getCachedReportAnnotationCounts,
  setCachedKnowledgeListing,
  setCachedReportAnnotationCounts,
} from "../../../../lib/view-cache";
import {
  DOCS_SORT_CYCLE_ORDER,
  DOCS_SORT_LABELS,
  filterAndSortPurifiedDocs,
  isGeneralReferenceFallback,
  PURIFIED_ACTIVE_BUCKET_ORDER,
  PURIFIED_DOC_BUCKET_META,
  resolvePurifiedDocBucket,
  resolveWikiDocStatus,
  type DocsPurifiedSortKey,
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
import { IconActionButton } from "../../../ui/IconActionButton";
import {
  ContextualMasterListShell,
  MasterListGroup,
  MasterListRow,
} from "../ContextualMasterListShell";
import { TaskStatusRingIcon } from "../../shared/TaskStatusRingIcon";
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

function resolveProjectLedgers(knowledgeItems: ProjectKnowledgeItem[]) {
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
}

function AllProjectsDocsCol2View({
  onCollapse,
}: {
  onCollapse?: () => void;
}) {
  const studio = useOptionalStudio();
  const inlineState = useAllProjectsInlineState();
  const activeDocsState = useDocsCol2State(inlineState.docTarget?.projectId ?? "");
  const projects = studio?.projects ?? [];
  const [query, setQuery] = useState("");
  const [sortBy, setSortBy] = useState<DocsPurifiedSortKey>("recommended");
  const [listingsByProject, setListingsByProject] = useState<
    Record<string, ProjectKnowledgeListing | null>
  >(() => {
    const initial: Record<string, ProjectKnowledgeListing | null> = {};
    for (const p of projects) {
      initial[p.id] = getCachedKnowledgeListing(p.id);
    }
    return initial;
  });
  const [expandedProjects, setExpandedProjects] = useState<Record<string, boolean>>({});
  const [expandedBuckets, setExpandedBuckets] = useState<Record<string, boolean>>({});
  const lastAutoDocKeyRef = useRef<string>("");

  const dispatchVersions = studio?.dispatchVersionByProject;
  const projectIdsKey = projects.map((p) => p.id).join("|");
  const dispatchKey = projects
    .map((p) => `${p.id}:${dispatchVersions?.[p.id] ?? 0}`)
    .join(",");

  useEffect(() => {
    if (projects.length === 0 || typeof api.getProjectKnowledge !== "function") return;
    let cancelled = false;
    void Promise.allSettled(
      projects.map(async (p) => {
        const res = await api.getProjectKnowledge(p.id);
        if (res) {
          setCachedKnowledgeListing(p.id, res);
          if (typeof res.counts?.all === "number") {
            studio?.setProjectKnowledgeCount?.(p.id, res.counts.all);
          }
          return { pid: p.id, res };
        }
        return null;
      }),
    ).then((results) => {
      if (cancelled) return;
      setListingsByProject((prev) => {
        const next = { ...prev };
        for (const r of results) {
          if (r.status === "fulfilled" && r.value) {
            next[r.value.pid] = r.value.res;
          }
        }
        return next;
      });
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectIdsKey, dispatchKey, activeDocsState.dataVersion]);

  const q = query.trim().toLowerCase();

  const projectGroups = useMemo(() => {
    return projects
      .map((proj) => {
        const items = listingsByProject[proj.id]?.items ?? [];
        if (items.length === 0) return null;
        const ledgers = resolveProjectLedgers(items);
        const visibleLedgers = q
          ? ledgers.filter((l) =>
              `${proj.name} ${l.fileName} ${l.path} ${l.desc} ${l.item?.title ?? ""}`
                .toLowerCase()
                .includes(q),
            )
          : ledgers;
        const filteredItems = filterAndSortPurifiedDocs(items, {
          bucketFilter: "all",
          sortBy,
          query: q ? (items.some((it) => `${it.title} ${it.name} ${it.path}`.toLowerCase().includes(q)) ? query : "") : "",
        }).filter((it) => {
          if (!q) return true;
          return `${proj.name} ${it.title ?? ""} ${it.name ?? ""} ${it.path}`
            .toLowerCase()
            .includes(q);
        });
        const grouped: Record<Exclude<PurifiedDocBucket, "ledgers">, ProjectKnowledgeItem[]> = {
          standards: [],
          architecture: [],
          art: [],
          design: [],
          historical: [],
        };
        for (const it of filteredItems) {
          const b = resolvePurifiedDocBucket(it);
          if (b === "ledgers") continue;
          grouped[b].push(it);
        }
        const activeBuckets = PURIFIED_ACTIVE_BUCKET_ORDER.filter(
          (k) => grouped[k].length > 0,
        );
        const showLedgers = visibleLedgers.length > 0;
        const showHistorical = grouped.historical.length > 0;
        const total =
          (showLedgers ? visibleLedgers.length : 0) +
          activeBuckets.reduce((sum, k) => sum + grouped[k].length, 0) +
          grouped.historical.length;
        if (total === 0) return null;
        return {
          proj,
          items,
          visibleLedgers,
          grouped,
          activeBuckets,
          showLedgers,
          showHistorical,
          total,
        };
      })
      .filter((entry): entry is NonNullable<typeof entry> => entry !== null);
  }, [listingsByProject, projects, q, query, sortBy]);

  // Auto-expand ONLY the active document's project and bucket once per doc change
  useEffect(() => {
    const target = inlineState.docTarget;
    if (!target?.projectId) return;
    const autoKey = `${target.projectId}:${target.path ?? ""}`;
    if (lastAutoDocKeyRef.current === autoKey) return;
    lastAutoDocKeyRef.current = autoKey;
    setExpandedProjects((prev) =>
      prev[target.projectId] ? prev : { ...prev, [target.projectId]: true },
    );
    if (!target.path) return;
    const group = projectGroups.find((g) => g.proj.id === target.projectId);
    if (!group) return;
    const matchedItem = group.items.find(
      (i) => i.path === target.path || i.path.endsWith(`/${target.path}`),
    );
    const matchedLedger = !matchedItem
      ? group.visibleLedgers.find(
          (l) => l.path === target.path || l.path.endsWith(`/${target.path}`),
        )
      : null;
    if (!matchedItem && !matchedLedger) return;
    const bucket: PurifiedDocBucket = matchedItem
      ? resolvePurifiedDocBucket(matchedItem)
      : "ledgers";
    const bucketKey = `${target.projectId}:${bucket}`;
    setExpandedBuckets((prev) => (prev[bucketKey] ? prev : { ...prev, [bucketKey]: true }));
  }, [inlineState.docTarget, projectGroups]);

  const totalVisibleDocs = useMemo(
    () => projectGroups.reduce((sum, g) => sum + g.total, 0),
    [projectGroups],
  );

  const handleCycleSort = () => {
    const idx = DOCS_SORT_CYCLE_ORDER.indexOf(sortBy);
    setSortBy(DOCS_SORT_CYCLE_ORDER[(idx + 1) % DOCS_SORT_CYCLE_ORDER.length]!);
  };

  const handleSelectDoc = (pid: string, docPath: string) => {
    selectDocsWikiPath(pid, docPath);
    setGlobalDocTarget({ projectId: pid, path: docPath });
  };

  return (
    <ContextualMasterListShell
      testId="col2-global-docs-panel"
      title="跨项目文档"
      count={totalVisibleDocs > 0 ? totalVisibleDocs : undefined}
      onCollapse={onCollapse}
      listClassName="gap-1.5 pt-1.5 pb-4"
      searchPlaceholder="搜索跨项目文档与规范..."
      searchValue={query}
      onSearchChange={setQuery}
      headerActionsExtra={
        <IconActionButton
          icon={sortBy === "title_asc" ? "arrow-up-down" : "arrow-down"}
          label={`排序：${DOCS_SORT_LABELS[sortBy]}`}
          tooltip={`切换排序（当前：${DOCS_SORT_LABELS[sortBy]}）`}
          testId="col2-docs-sort-toggle"
          data-sort={sortBy}
          active={sortBy !== "recommended"}
          tooltipPlacement="bottom"
          onClick={handleCycleSort}
        />
      }
    >
      {projectGroups.length === 0 ? (
        <div
          data-testid="col2-docs-empty"
          className="flex flex-col items-center gap-2 px-3 py-8 text-center text-[12px] text-[var(--faint-foreground)]"
        >
          <span>{q ? "暂无匹配的跨项目文档" : "暂无项目文档"}</span>
          {q ? (
            <button
              type="button"
              data-testid="col2-docs-reset-filters"
              onClick={() => setQuery("")}
              className="rounded-[6px] border-0 bg-transparent px-2 py-1 text-[12px] font-medium text-[var(--muted-foreground)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]"
            >
              清空搜索
            </button>
          ) : null}
        </div>
      ) : (
        projectGroups.map(
          ({ proj, visibleLedgers, grouped, activeBuckets, showLedgers, showHistorical, total }) => {
            const isProjOpen = Boolean(q) || Boolean(expandedProjects[proj.id]);
            const activeTarget = inlineState.docTarget;
            return (
              <MasterListGroup
                key={proj.id}
                label={proj.name}
                count={total}
                testId={`col2-global-docs-project-${proj.id}`}
                toggleTestId={`col2-global-docs-project-toggle-${proj.id}`}
                open={isProjOpen}
                onToggle={(next) =>
                  setExpandedProjects((prev) => ({ ...prev, [proj.id]: next }))
                }
              >
                <div className="flex flex-col gap-1 pl-2 min-w-0">
                  {showLedgers ? (
                    <MasterListGroup
                      label="核心三账本"
                      count={visibleLedgers.length}
                      testId={`col2-docs-group-ledgers-${proj.id}`}
                      toggleTestId={`col2-docs-group-ledgers-toggle-${proj.id}`}
                      open={Boolean(q) || Boolean(expandedBuckets[`${proj.id}:ledgers`])}
                      onToggle={(next) =>
                        setExpandedBuckets((prev) => ({
                          ...prev,
                          [`${proj.id}:ledgers`]: next,
                        }))
                      }
                    >
                      {visibleLedgers.map((ledger) => {
                        const selected =
                          activeTarget?.projectId === proj.id &&
                          activeTarget?.path === ledger.path;
                        return (
                          <div key={ledger.path} data-path={ledger.path} className="min-w-0">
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
                              onClick={() => handleSelectDoc(proj.id, ledger.path)}
                            />
                          </div>
                        );
                      })}
                    </MasterListGroup>
                  ) : null}

                  {activeBuckets.map((bucketKey) => {
                    const meta = PURIFIED_DOC_BUCKET_META[bucketKey];
                    const docsInBucket = grouped[bucketKey];
                    const bk = `${proj.id}:${bucketKey}`;
                    return (
                      <MasterListGroup
                        key={bk}
                        label={meta.label}
                        count={docsInBucket.length}
                        testId={`col2-docs-group-${bucketKey}-${proj.id}`}
                        toggleTestId={`col2-docs-group-${bucketKey}-toggle-${proj.id}`}
                        open={Boolean(q) || Boolean(expandedBuckets[bk])}
                        onToggle={(next) =>
                          setExpandedBuckets((prev) => ({ ...prev, [bk]: next }))
                        }
                      >
                        <div className="gs-v5-docs-dir-children flex flex-col gap-0.5 min-w-0">
                          {docsInBucket.map((doc) => {
                            const selected =
                              activeTarget?.projectId === proj.id &&
                              activeTarget?.path === doc.path;
                            return (
                              <button
                                key={doc.path}
                                type="button"
                                data-testid="col2-docs-wiki-item"
                                data-project-id={proj.id}
                                data-path={doc.path}
                                data-bucket={bucketKey}
                                data-active={selected ? "true" : "false"}
                                aria-current={selected ? "page" : undefined}
                                title={doc.title || doc.name}
                                onClick={() => handleSelectDoc(proj.id, doc.path)}
                                className="gs-v5-master-row flex w-full min-w-0 max-w-full items-stretch overflow-hidden gap-2 rounded-[8px] px-2.5 py-1.5 text-left transition-colors"
                              >
                                <span className="mt-[2px] flex shrink-0 items-center justify-center self-start">
                                  <StudioIcon
                                    name={getKindIconName(doc.kind)}
                                    size="xs"
                                    className="text-[var(--faint-foreground)]"
                                  />
                                </span>
                                <span className="min-w-0 flex-1 truncate text-[13px] leading-[18px]">
                                  {doc.title || doc.name}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      </MasterListGroup>
                    );
                  })}

                  {showHistorical ? (
                    <MasterListGroup
                      label={PURIFIED_DOC_BUCKET_META.historical.label}
                      count={grouped.historical.length}
                      testId={`col2-docs-group-historical-${proj.id}`}
                      toggleTestId={`col2-docs-wiki-historical-toggle-${proj.id}`}
                      open={Boolean(q) || Boolean(expandedBuckets[`${proj.id}:historical`])}
                      onToggle={(next) =>
                        setExpandedBuckets((prev) => ({
                          ...prev,
                          [`${proj.id}:historical`]: next,
                        }))
                      }
                    >
                      <div className="gs-v5-docs-dir-children flex flex-col gap-0.5 min-w-0">
                        {grouped.historical.map((doc) => {
                          const selected =
                            activeTarget?.projectId === proj.id &&
                            activeTarget?.path === doc.path;
                          return (
                            <button
                              key={doc.path}
                              type="button"
                              data-testid="col2-docs-wiki-item"
                              data-project-id={proj.id}
                              data-path={doc.path}
                              data-bucket="historical"
                              data-active={selected ? "true" : "false"}
                              aria-current={selected ? "page" : undefined}
                              title={doc.title || doc.name}
                              onClick={() => handleSelectDoc(proj.id, doc.path)}
                              className="gs-v5-master-row flex w-full min-w-0 max-w-full items-stretch overflow-hidden gap-2 rounded-[8px] px-2.5 py-1.5 text-left opacity-75 transition-colors hover:opacity-100"
                            >
                              <span className="mt-[2px] flex shrink-0 items-center justify-center self-start">
                                <StudioIcon
                                  name={getKindIconName(doc.kind)}
                                  size="xs"
                                  className="text-[var(--faint-foreground)]"
                                />
                              </span>
                              <span className="min-w-0 flex-1 truncate text-[13px] leading-[18px]">
                                {doc.title || doc.name}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </MasterListGroup>
                  ) : null}
                </div>
              </MasterListGroup>
            );
          },
        )
      )}
    </ContextualMasterListShell>
  );
}

/**
 * v8.1 Purified Docs (Wiki) Col 2 panel.
 * - Single filter entry: Slot 2 `/` search input (auto-expands matching buckets while typing).
 * - Sort is folded into Slot 1 as a quiet compact icon trigger.
 * - ALL 6 collapsible buckets (Core Ledgers, Standards, Architecture, Art & Visual Style,
 *   Design & Gameplay, Historical & Superseded) default to COLLAPSED; only the single bucket
 *   containing the currently active document auto-expands on initial load or navigation.
 * - Empty 0-doc buckets are hidden.
 */
export function DocsCol2Panel({ projectId, scope, onCollapse }: DocsCol2PanelProps) {
  const v3 = useOptionalWorkspaceV3();
  const effectiveScope: WorkspaceScope =
    scope ?? (v3?.isAllProjectsScope ? { kind: "all" } : { kind: "project", projectId: projectId ?? "" });
  useEffect(() => markDocsCol2Mounted(), []);
  if (effectiveScope.kind === "all") {
    return <AllProjectsDocsCol2View onCollapse={onCollapse} />;
  }
  return <ProjectDocsCol2View projectId={projectId} project={null} onCollapse={onCollapse ?? (() => undefined)} />;
}

function ProjectDocsCol2View({ projectId, onCollapse }: DocsCol2PanelProps) {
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

  const [governanceOpen, setGovernanceOpen] = useState(false);
  const [updatingAdmissionPath, setUpdatingAdmissionPath] = useState<
    string | null
  >(null);
  const [refreshingLedgers, setRefreshingLedgers] = useState(false);
  const [expandedBuckets, setExpandedBuckets] = useState<
    Partial<Record<PurifiedDocBucket, boolean>>
  >(() => {
    if (!projectId || !docsState.wikiActivePath) return {};
    const cached = getCachedKnowledgeListing(projectId);
    const matched = cached?.items?.find(
      (i) =>
        i.path === docsState.wikiActivePath ||
        i.path.endsWith(`/${docsState.wikiActivePath}`),
    );
    if (matched) return { [resolvePurifiedDocBucket(matched)]: true };
    if (/^(?:docs\/_ledger|\.gamestudio\/_?ledger)\//i.test(docsState.wikiActivePath)) {
      return { ledgers: true };
    }
    return {};
  });
  const [expandedTaskGroups, setExpandedTaskGroups] = useState<Record<string, boolean>>({});
  const lastAutoExpandedDocPathRef = useRef<string | null>(null);
  const lastAutoExpandedTaskKeyRef = useRef<string | null>(null);
  const prevProjectIdRef = useRef<string | null>(projectId);

  const { contextMenu, openContextMenu, closeContextMenu } =
    useQuoteContextMenu();

  useEffect(() => markDocsCol2Mounted(), []);

  useEffect(() => {
    if (prevProjectIdRef.current !== projectId) {
      prevProjectIdRef.current = projectId;
      lastAutoExpandedDocPathRef.current = null;
      lastAutoExpandedTaskKeyRef.current = null;
      setExpandedBuckets({});
      setExpandedTaskGroups({});
    }
  }, [projectId]);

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
    !studio ||
    (studio.activeTab === "chat" && studio.projectViewMode === "knowledge");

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

  const showLedgersGroup = knowledgeItems.length > 0 && visibleLedgers.length > 0;

  const activeBucketsToRender = useMemo(
    () =>
      PURIFIED_ACTIVE_BUCKET_ORDER.filter(
        (key) => groupedNonLedgerDocs[key].length > 0,
      ),
    [groupedNonLedgerDocs],
  );

  const historicalDocs = groupedNonLedgerDocs.historical;
  const showHistoricalGroup = historicalDocs.length > 0;

  const taskGroupedData = useMemo(() => {
    const groupsMap = new Map<
      string,
      { summary: DocLinkedWorkItemSummary; docs: ProjectKnowledgeItem[] }
    >();
    const unlinkedDocs: ProjectKnowledgeItem[] = [];
    const seenUnlinked = new Set<string>();

    const allCandidateDocs: ProjectKnowledgeItem[] = [
      ...queryFilteredAllItems.filter((it) => resolvePurifiedDocBucket(it) !== "historical"),
    ];
    for (const ledger of visibleLedgers) {
      if (
        ledger.item &&
        !allCandidateDocs.some((d) => d.path === ledger.item!.path)
      ) {
        allCandidateDocs.push(ledger.item);
      }
    }

    for (const doc of allCandidateDocs) {
      const links = doc.linkedWorkItems ?? [];
      if (links.length === 0) {
        if (!seenUnlinked.has(doc.path)) {
          seenUnlinked.add(doc.path);
          unlinkedDocs.push(doc);
        }
        continue;
      }
      for (const wi of links) {
        let entry = groupsMap.get(wi.id);
        if (!entry) {
          entry = { summary: wi, docs: [] };
          groupsMap.set(wi.id, entry);
        }
        if (!entry.docs.some((d) => d.path === doc.path)) {
          entry.docs.push(doc);
        }
      }
    }

    const groups = Array.from(groupsMap.values()).filter((g) => g.docs.length > 0);
    groups.sort((a, b) => b.docs.length - a.docs.length || a.summary.code.localeCompare(b.summary.code));
    return { groups, unlinkedDocs };
  }, [queryFilteredAllItems, visibleLedgers]);

  useEffect(() => {
    if (docsState.docsGroupMode !== "task") return;
    const activePath = docsState.wikiActivePath;
    if (!activePath || !inWiki) return;
    const selKey = `${projectId ?? ""}:${activePath}:${docsState.wikiSelectionNonce}`;
    if (lastAutoExpandedTaskKeyRef.current === selKey) return;
    const matchedGroup = taskGroupedData.groups.find((g) =>
      g.docs.some((d) => d.path === activePath || d.path.endsWith(`/${activePath}`)),
    );
    const matchedUnlinked = !matchedGroup
      ? taskGroupedData.unlinkedDocs.some(
          (d) => d.path === activePath || d.path.endsWith(`/${activePath}`),
        )
      : false;
    if (!matchedGroup && !matchedUnlinked) return;
    const targetKey = matchedGroup ? matchedGroup.summary.id : "__unlinked__";
    lastAutoExpandedTaskKeyRef.current = selKey;
    setExpandedTaskGroups({ [targetKey]: true });
  }, [
    docsState.docsGroupMode,
    docsState.wikiActivePath,
    docsState.wikiSelectionNonce,
    inWiki,
    projectId,
    taskGroupedData,
  ]);

  useEffect(() => {
    const activePath = docsState.wikiActivePath;
    if (!activePath || !inWiki) return;
    const selectionKey = `${projectId ?? ""}:${activePath}:${docsState.wikiSelectionNonce}`;
    if (lastAutoExpandedDocPathRef.current === selectionKey) return;
    const matched = knowledgeItems.find(
      (i) => i.path === activePath || i.path.endsWith(`/${activePath}`),
    );
    const matchedLedger = !matched
      ? resolvedLedgers.find(
          (l) => l.path === activePath || l.path.endsWith(`/${activePath}`),
        )
      : null;
    if (!matched && !matchedLedger) return;
    const bucket: PurifiedDocBucket = matched
      ? resolvePurifiedDocBucket(matched)
      : "ledgers";
    const isInitialForProject = lastAutoExpandedDocPathRef.current === null;
    lastAutoExpandedDocPathRef.current = selectionKey;
    if (isInitialForProject) {
      setExpandedBuckets({ [bucket]: true });
      return;
    }
    setExpandedBuckets((prev) =>
      prev[bucket] ? prev : { ...prev, [bucket]: true },
    );
  }, [
    docsState.wikiActivePath,
    docsState.wikiSelectionNonce,
    inWiki,
    knowledgeItems,
    projectId,
    resolvedLedgers,
  ]);

  const isBucketOpen = (bucket: PurifiedDocBucket): boolean =>
    Boolean(q) || Boolean(expandedBuckets[bucket]);

  const hasAnyVisibleDocs =
    showLedgersGroup ||
    activeBucketsToRender.length > 0 ||
    showHistoricalGroup;

  const headerDocCount = useMemo(() => {
    if (!knowledgeListing) return undefined;
    if (docsState.docsGroupMode === "task") {
      const uniquePaths = new Set<string>();
      for (const g of taskGroupedData.groups) {
        for (const d of g.docs) uniquePaths.add(d.path);
      }
      for (const d of taskGroupedData.unlinkedDocs) uniquePaths.add(d.path);
      return uniquePaths.size;
    }
    if (q) {
      const nonLedgerMatchCount =
        groupedNonLedgerDocs.standards.length +
        groupedNonLedgerDocs.architecture.length +
        groupedNonLedgerDocs.art.length +
        groupedNonLedgerDocs.design.length +
        groupedNonLedgerDocs.historical.length;
      return visibleLedgers.length + nonLedgerMatchCount;
    }
    return (
      (showLedgersGroup ? visibleLedgers.length : 0) +
      knowledgeItems.filter(
        (item) => resolvePurifiedDocBucket(item) !== "historical",
      ).length
    );
  }, [
    docsState.docsGroupMode,
    groupedNonLedgerDocs,
    knowledgeItems,
    knowledgeListing,
    q,
    showLedgersGroup,
    taskGroupedData,
    visibleLedgers.length,
  ]);

  const governanceItems = useMemo<ExcludedKnowledgeCandidate[]>(
    () => knowledgeListing?.governance?.excludedItems ?? [],
    [knowledgeListing?.governance?.excludedItems],
  );
  const excludedCount =
    knowledgeListing?.governance?.excludedCount ?? governanceItems.length;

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
    const linkedCodes =
      docsState.docsGroupMode === "type" && doc.linkedWorkItems && doc.linkedWorkItems.length > 0
        ? `关联 ${doc.linkedWorkItems.map((w) => w.code).slice(0, 2).join(", ")}`
        : "";
    const metaLabel = isHistorical
      ? docStatus === "archived"
        ? "已归档"
        : "已替代"
      : [
          linkedCodes,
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
      subStripSlot={
        <div
          role="tablist"
          aria-label="文档分组方式"
          className="grid grid-cols-2 rounded-[7px] bg-[var(--muted-fill,var(--gs-surface-subtle))] p-[2px]"
        >
          <button
            type="button"
            role="tab"
            aria-selected={docsState.docsGroupMode === "type"}
            data-testid="docs-group-mode-type"
            onClick={() => {
              if (projectId) setDocsGroupMode(projectId, "type");
            }}
            className={`h-[24px] rounded-[5px] border-0 px-1.5 text-[12px] font-medium transition-colors ${
              docsState.docsGroupMode === "type"
                ? "bg-[var(--page-canvas,var(--gs-surface))] text-[var(--foreground,var(--gs-text-strong))]"
                : "bg-transparent text-[var(--muted-foreground,var(--gs-text-muted))] hover:text-[var(--foreground,var(--gs-text-strong))]"
            }`}
          >
            按类型分组
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={docsState.docsGroupMode === "task"}
            data-testid="docs-group-mode-task"
            onClick={() => {
              if (projectId) setDocsGroupMode(projectId, "task");
            }}
            className={`h-[24px] rounded-[5px] border-0 px-1.5 text-[12px] font-medium transition-colors ${
              docsState.docsGroupMode === "task"
                ? "bg-[var(--page-canvas,var(--gs-surface))] text-[var(--foreground,var(--gs-text-strong))]"
                : "bg-transparent text-[var(--muted-foreground,var(--gs-text-muted))] hover:text-[var(--foreground,var(--gs-text-strong))]"
            }`}
          >
            按任务聚合
          </button>
        </div>
      }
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
        <>
          <IconActionButton
            icon={
              docsState.docsSort === "title_asc"
                ? "arrow-up-down"
                : "arrow-down"
            }
            label={`排序：${DOCS_SORT_LABELS[docsState.docsSort]}`}
            tooltip={`切换排序（当前：${DOCS_SORT_LABELS[docsState.docsSort]}）`}
            testId="col2-docs-sort-toggle"
            data-sort={docsState.docsSort}
            active={docsState.docsSort !== "recommended"}
            tooltipPlacement="bottom"
            onClick={handleCycleSort}
          />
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
        </>
      }
    >
      {docsState.docsGroupMode === "task" ? (
        <>
          {taskGroupedData.groups.map((grp) => {
            const isOpen = Boolean(q) || Boolean(expandedTaskGroups[grp.summary.id]);
            return (
              <MasterListGroup
                key={grp.summary.id}
                label={`${grp.summary.code} · ${grp.summary.title}`}
                count={grp.docs.length}
                leading={
                  <TaskStatusRingIcon
                    status={grp.summary.status}
                    lifecycleStage={grp.summary.lifecycleStage}
                    progress={grp.summary.progress}
                    size={12}
                  />
                }
                testId={`col2-docs-group-task-${grp.summary.id}`}
                toggleTestId={`col2-docs-group-task-${grp.summary.id}-toggle`}
                open={isOpen}
                onToggle={(next) =>
                  setExpandedTaskGroups((prev) => ({ ...prev, [grp.summary.id]: next }))
                }
              >
                <div className="gs-v5-docs-dir-children flex flex-col gap-0.5 min-w-0">
                  {grp.docs.map((doc) => {
                    const b = resolvePurifiedDocBucket(doc);
                    return renderDocRow(doc, b === "ledgers" ? "standards" : b);
                  })}
                </div>
              </MasterListGroup>
            );
          })}

          {taskGroupedData.unlinkedDocs.length > 0 ? (
            <MasterListGroup
              label="公共基座文档"
              count={taskGroupedData.unlinkedDocs.length}
              testId="col2-docs-group-unlinked"
              toggleTestId="col2-docs-group-unlinked-toggle"
              open={Boolean(q) || Boolean(expandedTaskGroups["__unlinked__"])}
              onToggle={(next) =>
                setExpandedTaskGroups((prev) => ({ ...prev, __unlinked__: next }))
              }
            >
              <div className="gs-v5-docs-dir-children flex flex-col gap-0.5 min-w-0">
                {taskGroupedData.unlinkedDocs.map((doc) => {
                  const b = resolvePurifiedDocBucket(doc);
                  return renderDocRow(doc, b === "ledgers" ? "standards" : b);
                })}
              </div>
            </MasterListGroup>
          ) : null}

          {taskGroupedData.groups.length === 0 && taskGroupedData.unlinkedDocs.length === 0 ? (
            <div
              data-testid="col2-docs-empty"
              className="flex flex-col items-center gap-2 px-3 py-6 text-center text-[12px] text-[var(--faint-foreground)]"
            >
              <span>{q ? "暂无匹配的文档" : "暂无项目文档"}</span>
              {q && projectId ? (
                <button
                  type="button"
                  data-testid="col2-docs-reset-filters"
                  onClick={() => resetDocsFilters(projectId)}
                  className="border-0 bg-transparent px-2 py-1 rounded-[6px] text-[12px] font-medium text-[var(--muted-foreground)] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)] transition-colors"
                >
                  清空搜索
                </button>
              ) : null}
            </div>
          ) : null}
        </>
      ) : (
        <>
          {/* 1. 核心三账本（与其他桶一致可折叠，默认折叠，带 [Lock] 与 0-Token [↻] 刷新） */}
          {showLedgersGroup ? (
            <MasterListGroup
              label="核心三账本"
              count={visibleLedgers.length}
              testId="col2-docs-group-ledgers"
              toggleTestId="col2-docs-group-ledgers-toggle"
              open={isBucketOpen("ledgers")}
              onToggle={(next) =>
                setExpandedBuckets((prev) => ({ ...prev, ledgers: next }))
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
                toggleTestId={`col2-docs-group-${bucketKey}-toggle`}
                open={isBucketOpen(bucketKey)}
                onToggle={(next) =>
                  setExpandedBuckets((prev) => ({ ...prev, [bucketKey]: next }))
                }
              >
                <div className="gs-v5-docs-dir-children flex flex-col gap-0.5 min-w-0">
                  {docsInBucket.map((doc) => renderDocRow(doc, bucketKey))}
                </div>
              </MasterListGroup>
            );
          })}

          {/* 6. 历史与已替代文档（与其他桶一致的普通折叠分组，置底，默认折叠） */}
          {showHistoricalGroup ? (
            <MasterListGroup
              label={PURIFIED_DOC_BUCKET_META.historical.label}
              count={historicalDocs.length}
              testId="col2-docs-group-historical"
              toggleTestId="col2-docs-wiki-historical-toggle"
              open={isBucketOpen("historical")}
              onToggle={(next) =>
                setExpandedBuckets((prev) => ({ ...prev, historical: next }))
              }
            >
              <div className="gs-v5-docs-dir-children flex flex-col gap-0.5 min-w-0">
                {historicalDocs.map((doc) => renderDocRow(doc, "historical"))}
              </div>
            </MasterListGroup>
          ) : null}

          {!hasAnyVisibleDocs ? (
            <div
              data-testid="col2-docs-empty"
              className="flex flex-col items-center gap-2 px-3 py-6 text-center text-[12px] text-[var(--faint-foreground)]"
            >
              <span>{q ? "暂无匹配的文档" : "暂无项目文档"}</span>
              {q && projectId ? (
                <button
                  type="button"
                  data-testid="col2-docs-reset-filters"
                  onClick={() => resetDocsFilters(projectId)}
                  className="border-0 bg-transparent px-2 py-1 rounded-[6px] text-[12px] font-medium text-[var(--muted-foreground)] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)] transition-colors"
                >
                  清空搜索
                </button>
              ) : null}
            </div>
          ) : null}
        </>
      )}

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

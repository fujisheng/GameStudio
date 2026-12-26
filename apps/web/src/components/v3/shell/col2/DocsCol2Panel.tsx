import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
} from "react";
import { isExplorePlanConverted, type ExplorePlan } from "@gamestudio/protocol";
import {
  api,
  type ExcludedKnowledgeCandidate,
  type KnowledgeExclusionReason,
  type ProjectKnowledgeItem,
  type ProjectKnowledgeListing,
  type ProjectTaskReportsResponse,
  type ReportAnnotationCountEntry,
  type TaskReportRecord,
  type TaskReportType,
} from "../../../../lib/api";
import {
  buildTaskReportCardQuote,
  buildWikiDocCardQuote,
  isEditableEventTarget,
} from "../../../../lib/chat-quotes-ui";
import { makeAnnotationCountKey } from "../../../../lib/report-annotations-ui";
import { useOptionalStudio } from "../../../../lib/store";
import {
  formatRelativeReportTime,
  getReportTypeIcon,
  getTaskReportTypeSpec,
  resolveClientReportType,
} from "../../../../lib/task-report-presentation";
import {
  bumpDocsDataVersion,
  markDocsCol2Mounted,
  resetDocsReportFilters,
  resetDocsWikiFilters,
  selectDocsReportTarget,
  selectDocsWikiPath,
  setDocsReportSortBy,
  setDocsReportSourceFilter,
  setDocsReportStatusFilter,
  setDocsReportTypeFilter,
  setDocsSearchQuery,
  setDocsSort,
  setDocsTypeFilter,
  toggleDocsWikiCanonicalOnly,
  updateDocsWikiFilter,
  useDocsCol2State,
  requestCreateWikiDoc,
  type DocsUnifiedSortKey,
  type DocsUnifiedTypeFilter,
} from "../../../../lib/v3/docs-col2-store";
import {
  useOptionalWorkspaceV3,
  type DocsSegmentV5,
} from "../../../../lib/v3/workspace-context";
import {
  getCachedKnowledgeListing,
  getCachedReportAnnotationCounts,
  getCachedTaskReports,
  setCachedKnowledgeListing,
  setCachedReportAnnotationCounts,
  setCachedTaskReports,
} from "../../../../lib/view-cache";
import {
  countActiveWikiFilters,
  filterAndSortWikiItems,
  hasActiveWikiFilters,
  isHistoricalWikiDoc,
  partitionWikiItems,
  resolveWikiDocStatus,
  resolveWikiDocType,
  type WikiDocTypeFilter,
  type WikiStatusFilter,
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

const LazyReportsFilterPopover = lazy(() =>
  import("../../../ReportsFilterPopover").then((m) => ({
    default: m.ReportsFilterPopover,
  })),
);

const LazyWikiFilterPopover = lazy(() =>
  import("../../../WikiFilterPopover").then((m) => ({
    default: m.WikiFilterPopover,
  })),
);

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

const SEGMENT_OPTIONS: ReadonlyArray<{ id: DocsSegmentV5; label: string }> = [
  { id: "all", label: "全部" },
  { id: "wiki", label: "Wiki" },
  { id: "reports", label: "报告" },
];

const TYPE_FILTER_LABELS: Readonly<Record<DocsUnifiedTypeFilter, string>> = {
  all: "全部",
  wiki: "Wiki",
  reports: "任务报告",
  ledgers: "三账本",
};

const SORT_CYCLE_ORDER: ReadonlyArray<DocsUnifiedSortKey> = [
  "updated_desc",
  "updated_asc",
  "title_asc",
];

const SORT_LABELS: Readonly<Record<DocsUnifiedSortKey, string>> = {
  updated_desc: "最近更新",
  updated_asc: "最早更新",
  title_asc: "标题 A-Z",
};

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

const WIKI_DIR_LABELS: Readonly<Record<string, string>> = {
  "docs/design": "策划 · docs/design",
  "docs/tech": "技术 · docs/tech",
  "docs/art": "美术 · docs/art",
  "docs/qa": "验收 · docs/qa",
  "docs/product": "产品 · docs/product",
  docs: "项目规范 · docs",
  root: "根目录",
};

const WIKI_DIR_ORDER = [
  "docs/design",
  "docs/tech",
  "docs/art",
  "docs/qa",
  "docs/product",
  "docs",
  "root",
] as const;

function resolveWikiDirectoryKey(rawPath: string): string {
  const clean = rawPath.replace(/\\/g, "/").replace(/^\/+/, "");
  const parts = clean.split("/").filter(Boolean);
  if (parts.length <= 1) return "root";
  if (parts[0] === "docs" && parts.length >= 2) {
    if (parts.length === 2) return "docs";
    return `docs/${parts[1]}`;
  }
  return parts.slice(0, -1).join("/");
}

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

function getPlainVerdictMeta(rep: TaskReportRecord): {
  label: string;
  className: string;
} {
  const qaVerdict = rep.typedData?.qa?.verdict;
  if (qaVerdict === "pass") {
    return {
      label: "PASS",
      className: "text-[var(--success,var(--gs-success))]",
    };
  }
  if (qaVerdict === "conditional_pass") {
    return {
      label: "有条件",
      className: "text-[var(--warning,var(--gs-warning))]",
    };
  }
  if (qaVerdict === "fail") {
    return {
      label: "退回",
      className: "text-[var(--destructive,var(--gs-danger))]",
    };
  }
  if (rep.gateReport?.status === "passed") {
    return {
      label: "PASS",
      className: "text-[var(--success,var(--gs-success))]",
    };
  }
  if (rep.gateReport?.status === "failed") {
    return {
      label: "返工",
      className: "text-[var(--destructive,var(--gs-danger))]",
    };
  }
  if (rep.status === "done") {
    return {
      label: "已完成",
      className: "text-[var(--faint-foreground,var(--gs-text-subtle))]",
    };
  }
  if (rep.status === "failed" || rep.status === "stopped") {
    return {
      label: "返工",
      className: "text-[var(--destructive,var(--gs-danger))]",
    };
  }
  if (rep.status === "needs_input") {
    return {
      label: "待审",
      className: "text-[var(--warning,var(--gs-warning))]",
    };
  }
  return {
    label: "进行中",
    className: "text-[var(--muted-foreground,var(--gs-text-muted))]",
  };
}

/**
 * Wave 2 T3: Unified Docs Col 2 panel (Core Ledgers + Task Reports + Summary & Creative Reports + Project Wiki + Process Archives).
 */
export function DocsCol2Panel({ projectId, onCollapse }: DocsCol2PanelProps) {
  const studio = useOptionalStudio();
  const v3 = useOptionalWorkspaceV3();
  const docsState = useDocsCol2State(projectId);

  const [knowledgeListing, setKnowledgeListing] =
    useState<ProjectKnowledgeListing | null>(() =>
      projectId ? getCachedKnowledgeListing(projectId) : null,
    );
  const [reportsData, setReportsData] =
    useState<ProjectTaskReportsResponse | null>(() =>
      projectId ? getCachedTaskReports(projectId) : null,
    );
  const [creativePlans, setCreativePlans] = useState<ExplorePlan[]>([]);
  const [annotationCountsMap, setAnnotationCountsMap] = useState<
    Record<string, ReportAnnotationCountEntry>
  >(() =>
    projectId ? (getCachedReportAnnotationCounts(projectId) ?? {}) : {},
  );

  const [typeFilterMenuOpen, setTypeFilterMenuOpen] = useState(false);
  const [advancedFilterOpen, setAdvancedFilterOpen] = useState<
    "reports" | "wiki" | null
  >(null);
  const [governanceOpen, setGovernanceOpen] = useState(false);
  const [updatingAdmissionPath, setUpdatingAdmissionPath] = useState<
    string | null
  >(null);
  const [refreshingLedgers, setRefreshingLedgers] = useState(false);
  const [collapsedDirs, setCollapsedDirs] = useState<Record<string, boolean>>(
    {},
  );
  const [historicalExpanded, setHistoricalExpanded] = useState(false);
  const [archivesOpen, setArchivesOpen] = useState<boolean | null>(null);

  const typeFilterBtnRef = useRef<HTMLButtonElement | null>(null);
  const advancedFilterBtnRef = useRef<HTMLButtonElement | null>(null);
  const { contextMenu, openContextMenu, closeContextMenu } =
    useQuoteContextMenu();

  useEffect(() => markDocsCol2Mounted(), []);

  const dispatchVersion = projectId
    ? (studio?.dispatchVersionByProject?.[projectId] ?? 0)
    : 0;

  useEffect(() => {
    if (!projectId) {
      setKnowledgeListing(null);
      setReportsData(null);
      setCreativePlans([]);
      setAnnotationCountsMap({});
      return;
    }
    const cachedKb = getCachedKnowledgeListing(projectId);
    const cachedRep = getCachedTaskReports(projectId);
    const cachedAnn = getCachedReportAnnotationCounts(projectId);
    setKnowledgeListing(cachedKb);
    setReportsData(cachedRep);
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

    if (typeof api.listProjectTaskReports === "function") {
      void api
        .listProjectTaskReports(projectId)
        .then((res) => {
          if (cancelled || !res) return;
          setCachedTaskReports(projectId, res);
          setReportsData(res);
        })
        .catch(() => {
          if (!cancelled && !cachedRep) {
            setReportsData(null);
          }
        });
    }

    if (typeof api.getProjectHarnessState === "function") {
      void api
        .getProjectHarnessState(projectId)
        .then((res) => {
          if (cancelled) return;
          setCreativePlans(Array.isArray(res?.plans) ? res.plans : []);
        })
        .catch(() => {
          if (!cancelled) {
            setCreativePlans([]);
          }
        });
    } else {
      setCreativePlans([]);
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

  const docsSegment: DocsSegmentV5 = v3?.docsSegment ?? "all";
  const effectiveTypeFilter: DocsUnifiedTypeFilter = useMemo(() => {
    if (docsState.docsTypeFilter === "ledgers") return "ledgers";
    if (docsSegment === "wiki") return "wiki";
    if (docsSegment === "reports") return "reports";
    return docsState.docsTypeFilter;
  }, [docsSegment, docsState.docsTypeFilter]);

  const inReports =
    studio?.activeTab === "chat" && studio?.projectViewMode === "reports";
  const inWiki =
    studio?.activeTab === "chat" && studio?.projectViewMode === "knowledge";

  const q = docsState.searchQuery.trim().toLowerCase();

  const knowledgeItems = useMemo(
    () => knowledgeListing?.items ?? [],
    [knowledgeListing],
  );
  const reports = useMemo(() => reportsData?.reports ?? [], [reportsData]);
  const unlinkedArtifacts = useMemo(
    () => reportsData?.unlinkedProcessArtifacts ?? [],
    [reportsData],
  );

  const resolvedLedgers = useMemo(
    () =>
      CORE_LEDGERS.map((ledger) => {
        const matched = knowledgeItems.find(
          (it) =>
            it.isLedger &&
            it.path.toLowerCase().endsWith(`/${ledger.fileName.toLowerCase()}`),
        );
        return {
          ...ledger,
          path: matched?.path ?? ledger.path,
        };
      }),
    [knowledgeItems],
  );

  const reportTypeCounts = useMemo(() => {
    const counts: Record<TaskReportType, number> = {
      engineering_feature: 0,
      bugfix_investigation: 0,
      ui_ux_craft: 0,
      art_asset: 0,
      game_design: 0,
      research_evaluation: 0,
      qa_verification: 0,
      release_ops: 0,
    };
    for (const rep of reports) {
      const { reportType } = resolveClientReportType(rep);
      counts[reportType] += 1;
    }
    return counts;
  }, [reports]);

  const filteredReports = useMemo(() => {
    const matched = reports.filter((rep) => {
      if (docsState.reportStatusFilter === "done" && rep.status !== "done") {
        return false;
      }
      if (
        docsState.reportStatusFilter === "active" &&
        rep.status !== "running" &&
        rep.status !== "starting" &&
        rep.status !== "queued"
      ) {
        return false;
      }
      if (
        docsState.reportStatusFilter === "attention" &&
        rep.status !== "failed" &&
        rep.status !== "stopped" &&
        rep.status !== "needs_input"
      ) {
        return false;
      }
      if (
        docsState.reportSourceFilter !== "all" &&
        rep.source !== docsState.reportSourceFilter
      ) {
        return false;
      }
      const { reportType } = resolveClientReportType(rep);
      if (
        docsState.reportTypeFilter !== "all" &&
        reportType !== docsState.reportTypeFilter
      ) {
        return false;
      }
      if (q) {
        const spec = getTaskReportTypeSpec(reportType);
        const hay = [
          rep.title,
          rep.taskId,
          rep.roleLabel,
          spec.label,
          reportType,
          rep.executiveSummary,
          ...rep.decisions.map((d) => `${d.title} ${d.decision}`),
          ...rep.technicalChoices.map((tc) => `${tc.topic} ${tc.chosen}`),
          rep.architecture.overview,
        ]
          .join("\n")
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    return [...matched].sort((a, b) => {
      if (docsState.docsSort === "title_asc") {
        return a.title.localeCompare(b.title, "zh-CN");
      }
      if (docsState.reportSortBy === "updated_asc") {
        return a.updatedAt - b.updatedAt;
      }
      if (docsState.reportSortBy === "completeness_desc") {
        const scoreDiff = b.completeness.score - a.completeness.score;
        if (scoreDiff !== 0) return scoreDiff;
      }
      return b.updatedAt - a.updatedAt;
    });
  }, [
    docsState.docsSort,
    docsState.reportSortBy,
    docsState.reportSourceFilter,
    docsState.reportStatusFilter,
    docsState.reportTypeFilter,
    q,
    reports,
  ]);

  const showRollupRow =
    !q || "项目任务报告汇总 核心决策 选型 架构总览".toLowerCase().includes(q);

  const filteredCreativePlans = useMemo(
    () =>
      creativePlans.filter(
        (plan) =>
          !q ||
          `${plan.title} ${plan.summary ?? ""}`.toLowerCase().includes(q),
      ),
    [creativePlans, q],
  );

  const nonLedgerWikiItems = useMemo(
    () => knowledgeItems.filter((it) => !it.isLedger),
    [knowledgeItems],
  );

  const filteredWikiItemsAll = useMemo(
    () => filterAndSortWikiItems(knowledgeItems, docsState.wikiFilters),
    [docsState.wikiFilters, knowledgeItems],
  );

  const filteredWikiDocs = useMemo(
    () => filterAndSortWikiItems(nonLedgerWikiItems, docsState.wikiFilters),
    [docsState.wikiFilters, nonLedgerWikiItems],
  );

  const { active: activeWikiDocs, historical: historicalWikiDocs } = useMemo(
    () => partitionWikiItems(filteredWikiDocs),
    [filteredWikiDocs],
  );

  const wikiDirGroups = useMemo(() => {
    const map = new Map<string, ProjectKnowledgeItem[]>();
    for (const item of activeWikiDocs) {
      const dirKey = resolveWikiDirectoryKey(item.path);
      const list = map.get(dirKey);
      if (list) list.push(item);
      else map.set(dirKey, [item]);
    }
    const orderIndex = (key: string) => {
      const idx = WIKI_DIR_ORDER.indexOf(
        key as (typeof WIKI_DIR_ORDER)[number],
      );
      return idx >= 0 ? idx : WIKI_DIR_ORDER.length;
    };
    return Array.from(map.entries()).sort(
      ([a], [b]) => orderIndex(a) - orderIndex(b) || a.localeCompare(b),
    );
  }, [activeWikiDocs]);

  const filteredLegacyArtifacts = useMemo(
    () =>
      unlinkedArtifacts.filter(
        (art) =>
          !q ||
          `${art.title} ${art.name} ${art.path} ${EXCLUSION_REASON_LABELS[art.exclusionReason]}`
            .toLowerCase()
            .includes(q),
      ),
    [q, unlinkedArtifacts],
  );

  const wikiDocTypeCounts = useMemo<Record<WikiDocTypeFilter, number>>(() => {
    const next: Record<WikiDocTypeFilter, number> = {
      all: knowledgeItems.length,
      gdd: 0,
      decision: 0,
      architecture: 0,
      design_system: 0,
      baseline: 0,
      reference: 0,
    };
    for (const item of knowledgeItems) {
      const dt = resolveWikiDocType(item);
      if (dt && dt in next) {
        next[dt as WikiDocTypeFilter] += 1;
      }
    }
    return next;
  }, [knowledgeItems]);

  const wikiStatusOptionCounts = useMemo(() => {
    const lifecycle = knowledgeListing?.lifecycleCounts;
    if (!lifecycle) return null;
    return {
      all: knowledgeItems.length,
      active: lifecycle.canonical + lifecycle.draft,
      canonical: lifecycle.canonical,
      draft: lifecycle.draft,
      superseded: lifecycle.superseded,
      archived: lifecycle.archived,
      historical: lifecycle.superseded + lifecycle.archived,
    } satisfies Record<WikiStatusFilter, number>;
  }, [knowledgeItems.length, knowledgeListing?.lifecycleCounts]);

  const wikiCategoryCounts = knowledgeListing?.counts ?? {
    all: knowledgeItems.length,
    design: 0,
    tech: 0,
    art: 0,
    qa: 0,
    general: 0,
  };

  const reportAdvancedFilterCount =
    (docsState.reportStatusFilter !== "all" ? 1 : 0) +
    (docsState.reportSourceFilter !== "all" ? 1 : 0) +
    (docsState.reportTypeFilter !== "all" ? 1 : 0);
  const wikiAdvancedFilterCount = countActiveWikiFilters({
    ...docsState.wikiFilters,
    query: "",
  });
  const activeAdvancedFilterCount =
    effectiveTypeFilter === "wiki"
      ? wikiAdvancedFilterCount
      : effectiveTypeFilter === "reports"
        ? reportAdvancedFilterCount
        : reportAdvancedFilterCount + wikiAdvancedFilterCount;

  const governanceItems = useMemo<ExcludedKnowledgeCandidate[]>(() => {
    const fromListing = knowledgeListing?.governance?.excludedItems;
    if (Array.isArray(fromListing) && fromListing.length > 0) {
      return fromListing;
    }
    return unlinkedArtifacts;
  }, [knowledgeListing?.governance?.excludedItems, unlinkedArtifacts]);

  const excludedCount =
    knowledgeListing?.governance?.excludedCount ?? governanceItems.length;

  const showLedgersGroup =
    effectiveTypeFilter === "all" ||
    effectiveTypeFilter === "wiki" ||
    effectiveTypeFilter === "ledgers";
  const showReportsGroups =
    effectiveTypeFilter === "all" || effectiveTypeFilter === "reports";
  const showWikiGroup =
    effectiveTypeFilter === "all" || effectiveTypeFilter === "wiki";

  const activeWikiIsHistorical = useMemo(() => {
    if (!docsState.wikiActivePath) return false;
    const matched = knowledgeItems.find(
      (i) => i.path === docsState.wikiActivePath,
    );
    return matched ? isHistoricalWikiDoc(matched) : false;
  }, [docsState.wikiActivePath, knowledgeItems]);

  const showHistoricalExpanded =
    historicalExpanded ||
    Boolean(q) ||
    docsState.wikiFilters.status === "historical" ||
    docsState.wikiFilters.status === "superseded" ||
    docsState.wikiFilters.status === "archived" ||
    docsState.wikiFilters.source === "superpowers" ||
    activeWikiIsHistorical;

  const openReportsCenter = useCallback(() => {
    if (!projectId) return;
    if (!inReports) {
      studio?.openProjectView?.(projectId, "reports", {
        navigationMode: "peer",
      });
    }
  }, [inReports, projectId, studio]);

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
    v3?.setDocsSegment("wiki");
    setDocsTypeFilter(projectId, "wiki");
    openWikiCenter();
  };

  const handleSelectRollup = () => {
    if (!projectId) return;
    selectDocsReportTarget(projectId, { kind: "rollup" });
    studio?.setSelectedCreativePlanId?.(null);
    studio?.setSelectedTaskReportId?.(null);
    openReportsCenter();
  };

  const handleSelectReport = (rep: TaskReportRecord) => {
    if (!projectId) return;
    studio?.markCompletedJobSeen?.(projectId, {
      id: rep.taskId,
      status: rep.status,
      finishedAt: rep.finishedAt,
      updatedAt: rep.updatedAt,
    });
    selectDocsReportTarget(projectId, { kind: "task", taskId: rep.taskId });
    if (typeof studio?.openTaskReport === "function") {
      studio.openTaskReport(rep.taskId, projectId, {
        target: "center",
        navigationMode: "peer",
      });
      return;
    }
    studio?.setSelectedCreativePlanId?.(null);
    studio?.setSelectedTaskReportId?.(rep.taskId);
    openReportsCenter();
  };

  const handleSelectCreativePlan = (plan: ExplorePlan) => {
    if (!projectId) return;
    selectDocsReportTarget(projectId, {
      kind: "creative_plan",
      planId: plan.id,
    });
    if (typeof studio?.openCreativeReport === "function") {
      studio.openCreativeReport(plan.id, projectId, {
        mode: "fullpage",
        navigationMode: "peer",
      });
      return;
    }
    studio?.setSelectedTaskReportId?.(null);
    studio?.setSelectedCreativePlanId?.(plan.id);
    openReportsCenter();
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

  const handleSelectLegacyArtifact = (artPath: string) => {
    if (!projectId) return;
    selectDocsReportTarget(projectId, {
      kind: "legacy_artifact",
      path: artPath,
    });
    studio?.setSelectedCreativePlanId?.(null);
    studio?.setSelectedTaskReportId?.(null);
    openReportsCenter();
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
    const idx = SORT_CYCLE_ORDER.indexOf(docsState.docsSort);
    const next = SORT_CYCLE_ORDER[(idx + 1) % SORT_CYCLE_ORDER.length];
    setDocsSort(projectId, next);
  };

  const typeFilterMenuItems = useMemo<MenuItem[]>(
    () => [
      {
        id: "filter-all",
        label: "全部",
        icon: effectiveTypeFilter === "all" ? "check" : "layers",
        testId: "col2-docs-filter-opt-all",
        onSelect: () => {
          if (!projectId) return;
          setDocsTypeFilter(projectId, "all");
          v3?.setDocsSegment("all");
        },
      },
      {
        id: "filter-wiki",
        label: "Wiki",
        icon: effectiveTypeFilter === "wiki" ? "check" : "book-open",
        testId: "col2-docs-filter-opt-wiki",
        onSelect: () => {
          if (!projectId) return;
          setDocsTypeFilter(projectId, "wiki");
          v3?.setDocsSegment("wiki");
          openWikiCenter();
        },
      },
      {
        id: "filter-reports",
        label: "任务报告",
        icon: effectiveTypeFilter === "reports" ? "check" : "clipboard-check",
        testId: "col2-docs-filter-opt-reports",
        onSelect: () => {
          if (!projectId) return;
          setDocsTypeFilter(projectId, "reports");
          v3?.setDocsSegment("reports");
          openReportsCenter();
        },
      },
      {
        id: "filter-ledgers",
        label: "三账本",
        icon: effectiveTypeFilter === "ledgers" ? "check" : "lock",
        testId: "col2-docs-filter-opt-ledgers",
        onSelect: () => {
          if (!projectId) return;
          setDocsTypeFilter(projectId, "ledgers");
          v3?.setDocsSegment("all");
        },
      },
      {
        id: "adv-reports",
        label:
          reportAdvancedFilterCount > 0
            ? `报告高级筛选 (${reportAdvancedFilterCount})…`
            : "报告高级筛选…",
        icon: "list-filter",
        dividerBefore: true,
        testId: "col2-docs-open-reports-popover",
        onSelect: () => setAdvancedFilterOpen("reports"),
      },
      {
        id: "adv-wiki",
        label:
          wikiAdvancedFilterCount > 0
            ? `Wiki 高级筛选 (${wikiAdvancedFilterCount})…`
            : "Wiki 高级筛选…",
        icon: "list-filter",
        testId: "col2-docs-open-wiki-popover",
        onSelect: () => setAdvancedFilterOpen("wiki"),
      },
    ],
    [
      effectiveTypeFilter,
      openReportsCenter,
      openWikiCenter,
      projectId,
      reportAdvancedFilterCount,
      v3,
      wikiAdvancedFilterCount,
    ],
  );

  const openReportRowContextMenu = (
    e: ReactMouseEvent<HTMLElement>,
    rep: TaskReportRecord,
  ) => {
    if (!projectId || isEditableEventTarget(e.target)) return;
    e.preventDefault();
    e.stopPropagation();
    const items: QuoteContextMenuItem[] = [
      {
        id: "quote",
        label: "引用此报告到总控对话",
        icon: "quote",
        onSelect: () =>
          studio?.stageQuoteToProjectChat?.(
            projectId,
            buildTaskReportCardQuote({
              taskId: rep.taskId,
              title: rep.title,
              roleLabel: rep.roleLabel,
              summary: rep.executiveSummary,
              projectId,
            }),
            { navigateToChat: true },
          ),
      },
      {
        id: "copy",
        label: "复制报告标题",
        icon: "copy",
        dividerBefore: true,
        onSelect: () => void copyTextSafely(rep.title),
      },
    ];
    openContextMenu(e.clientX, e.clientY, items, {
      cardId: `report:${rep.taskId}`,
      headerLabel: "任务报告",
    });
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

  const openArchiveRowContextMenu = (
    e: ReactMouseEvent<HTMLElement>,
    art: ExcludedKnowledgeCandidate,
  ) => {
    if (!projectId || isEditableEventTarget(e.target)) return;
    e.preventDefault();
    e.stopPropagation();
    const items: QuoteContextMenuItem[] = [
      {
        id: "quote",
        label: "引用此过程产物到总控对话",
        icon: "quote",
        onSelect: () =>
          studio?.stageQuoteToProjectChat?.(
            projectId,
            buildWikiDocCardQuote({
              path: art.path,
              title: art.title || art.name || art.path,
              excerpt: art.excerpt || art.exclusionDetail,
              projectId,
              isProcessArtifact: true,
            }),
            { navigateToChat: true },
          ),
      },
      {
        id: "copy",
        label: "复制产物路径",
        icon: "copy",
        dividerBefore: true,
        onSelect: () => void copyTextSafely(art.path),
      },
    ];
    openContextMenu(e.clientX, e.clientY, items, {
      cardId: `legacy:${art.path}`,
      headerLabel: "过程产物归档",
    });
  };

  const activeSegment: DocsSegmentV5 =
    effectiveTypeFilter === "wiki"
      ? "wiki"
      : effectiveTypeFilter === "reports"
        ? "reports"
        : docsSegment;

  return (
    <ContextualMasterListShell
      testId="col2-docs-panel"
      title="文档"
      onCollapse={onCollapse}
      subStripClassName="py-1"
      listClassName="gap-1 pt-1 pb-4"
      searchPlaceholder="搜索报告、Wiki 或账本..."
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
          ref={advancedFilterBtnRef}
          icon="list-filter"
          label="高级筛选"
          testId="col2-docs-advanced-filter-btn"
          active={advancedFilterOpen !== null || activeAdvancedFilterCount > 0}
          dotTone={activeAdvancedFilterCount > 0 ? "brand" : null}
          tooltipPlacement="bottom"
          onClick={() =>
            setAdvancedFilterOpen((cur) => {
              if (cur) return null;
              if (effectiveTypeFilter === "wiki" || inWiki) return "wiki";
              return "reports";
            })
          }
        />
      }
      filterSlot={
        <>
          <FilterTrigger
            ref={typeFilterBtnRef}
            label={TYPE_FILTER_LABELS[effectiveTypeFilter]}
            testId="col2-docs-filter-toggle"
            open={typeFilterMenuOpen}
            active={
              effectiveTypeFilter !== "all" || activeAdvancedFilterCount > 0
            }
            onClick={() => setTypeFilterMenuOpen((v) => !v)}
          />
          <Menu
            open={typeFilterMenuOpen}
            anchorRef={typeFilterBtnRef}
            ignoreOutsideRefs={[typeFilterBtnRef]}
            align="start"
            testId="col2-docs-type-filter-menu"
            ariaLabel="筛选文档类型"
            minWidth={196}
            items={typeFilterMenuItems}
            onClose={() => setTypeFilterMenuOpen(false)}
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
          <span>{SORT_LABELS[docsState.docsSort]}</span>
          <StudioIcon
            name={
              docsState.docsSort === "updated_asc" ? "arrow-up" : "arrow-down"
            }
            size="xs"
            aria-hidden
          />
        </button>
      }
      subStripSlot={
        <div
          className="flex items-center gap-1"
          role="tablist"
          aria-label="文档分段"
        >
          {SEGMENT_OPTIONS.map((seg) => {
            const active = activeSegment === seg.id;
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
                  if (projectId) {
                    setDocsTypeFilter(projectId, seg.id);
                  }
                  if (seg.id === "reports") {
                    openReportsCenter();
                  } else if (seg.id === "wiki") {
                    openWikiCenter();
                  }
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
      {/* 1. 核心三账本 (3) */}
      {showLedgersGroup ? (
        <MasterListGroup
          label="核心三账本"
          count={resolvedLedgers.length}
          testId="col2-docs-group-ledgers"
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
          {resolvedLedgers.map((ledger) => {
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

      {/* 2. 任务报告（双行标题 + 作者/纯文本判定 + 批注计数） */}
      {showReportsGroups ? (
        <MasterListGroup
          label="任务报告"
          count={filteredReports.length}
          testId="col2-docs-group-reports"
        >
          {filteredReports.length === 0 ? (
            <div className="px-2.5 py-2 text-[12px] text-[var(--faint-foreground)]">
              暂无匹配的任务报告
            </div>
          ) : (
            filteredReports.map((rep) => {
              const selected =
                inReports &&
                docsState.reportsTarget.kind === "task" &&
                docsState.reportsTarget.taskId === rep.taskId;
              const { reportType } = resolveClientReportType(rep);
              const typeSpec = getTaskReportTypeSpec(reportType);
              const typeIcon = getReportTypeIcon(reportType);
              const verdict = getPlainVerdictMeta(rep);
              const relTime = formatRelativeReportTime(
                rep.updatedAt || rep.finishedAt || rep.createdAt,
              );
              const openAnnCount =
                annotationCountsMap[
                  makeAnnotationCountKey("task_report", rep.taskId)
                ]?.openCount ?? 0;

              return (
                <button
                  key={rep.taskId}
                  type="button"
                  data-testid="col2-docs-report-item"
                  data-task-id={rep.taskId}
                  data-report-type={reportType}
                  data-active={selected ? "true" : "false"}
                  aria-current={selected ? "page" : undefined}
                  title={rep.title}
                  onClick={() => handleSelectReport(rep)}
                  onContextMenu={(e) => openReportRowContextMenu(e, rep)}
                  className="gs-v5-master-row gs-v5-docs-report-row flex w-full min-w-0 max-w-full shrink-0 flex-col items-stretch overflow-hidden gap-0.5 rounded-[8px] px-2.5 py-1.5 text-left transition-colors"
                >
                  <span className="flex w-full min-w-0 items-start gap-2">
                    <StudioIcon
                      name={typeIcon}
                      size="xs"
                      className="mt-[2px] shrink-0 text-[var(--faint-foreground)]"
                      aria-hidden
                    />
                    <span className="min-w-0 flex-1 line-clamp-2 break-words text-[13px] leading-[18px]">
                      {rep.title}
                    </span>
                  </span>
                  <span className="flex w-full min-w-0 items-center justify-between gap-2 pl-[20px] text-[11px] leading-[15px] text-[var(--faint-foreground)]">
                    <span className="flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden">
                      <span className="min-w-0 truncate">
                        {rep.roleLabel || typeSpec.shortLabel}
                      </span>
                      <span className={`shrink-0 font-medium ${verdict.className}`}>
                        {verdict.label}
                      </span>
                      {relTime ? (
                        <span className="shrink-0 tabular-nums">{relTime}</span>
                      ) : null}
                    </span>
                    {openAnnCount > 0 ? (
                      <span
                        data-testid="col2-docs-report-ann-count"
                        title="待处理批注"
                        className="inline-flex shrink-0 items-center gap-0.5 font-mono text-[11px] tabular-nums gs-status-text-warning"
                      >
                        <StudioIcon name="annotate" size="xs" aria-hidden />
                        <span>{openAnnCount}</span>
                      </span>
                    ) : null}
                  </span>
                </button>
              );
            })
          )}
        </MasterListGroup>
      ) : null}

      {/* 3. 汇总与创意报告（ExplorePlan 独立于交付报告） */}
      {showReportsGroups ? (
        <MasterListGroup
          label="汇总与创意报告"
          count={(showRollupRow ? 1 : 0) + filteredCreativePlans.length}
          testId="col2-docs-group-creative"
        >
          {showRollupRow ? (() => {
            const reportsUnread = Boolean(
              projectId && studio?.isProjectSubviewUnread?.(projectId, "reports"),
            );
            return (
            <MasterListRow
              testId="project-view-tab-reports"
              active={inReports && docsState.reportsTarget.kind === "rollup"}
              unread={reportsUnread}
              className="py-1"
              leading={
                <StudioIcon
                  name="layers"
                  size="xs"
                  className="text-[var(--muted-foreground)]"
                />
              }
              title="项目任务报告汇总"
              meta="核心决策 · 选型 · 架构总览"
              trailing={
                reportsUnread ? (
                  <span
                    data-testid="project-view-unread-reports"
                    aria-hidden="true"
                    className="gs-sidebar-unread-dot h-1.5 w-1.5 rounded-full bg-[var(--brand)]"
                  />
                ) : undefined
              }
              onClick={handleSelectRollup}
            />
            );
          })() : null}
          {filteredCreativePlans.map((plan) => {
            const selected =
              inReports &&
              docsState.reportsTarget.kind === "creative_plan" &&
              docsState.reportsTarget.planId === plan.id;
            const converted = isExplorePlanConverted(plan);
            const openCount =
              annotationCountsMap[
                makeAnnotationCountKey("explore_plan", plan.id)
              ]?.openCount ?? 0;
            const statusText =
              plan.revising && !converted
                ? "修订中"
                : converted
                  ? "已定稿"
                  : plan.status === "ready"
                    ? "待审阅"
                    : "构思中";
            return (
              <button
                key={plan.id}
                type="button"
                data-testid={`col2-docs-creative-item-${plan.id}`}
                data-active={selected ? "true" : "false"}
                aria-current={selected ? "page" : undefined}
                title={plan.title}
                onClick={() => handleSelectCreativePlan(plan)}
                className="gs-v5-master-row gs-v5-docs-report-row flex w-full min-w-0 max-w-full shrink-0 flex-col items-stretch overflow-hidden gap-1 rounded-[8px] px-2.5 py-1.5 text-left transition-colors"
              >
                <span className="flex w-full min-w-0 items-start gap-2">
                  <StudioIcon
                    name="lightbulb"
                    size="xs"
                    className="mt-[2px] shrink-0 text-[var(--faint-foreground)]"
                    aria-hidden
                  />
                  <span className="min-w-0 flex-1 line-clamp-2 break-words text-[13px] leading-[18px]">
                    {plan.title}
                  </span>
                </span>
                <span className="flex w-full min-w-0 items-center justify-between gap-2 pl-[20px] text-[11px] leading-[15px] text-[var(--faint-foreground)]">
                  <span className="flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden">
                    <span className="shrink-0 font-mono tabular-nums">
                      v{plan.revision}
                    </span>
                    <span className="truncate">{statusText}</span>
                  </span>
                  {!converted && openCount > 0 ? (
                    <span className="inline-flex shrink-0 items-center gap-0.5 font-mono text-[11px] tabular-nums gs-status-text-warning">
                      <StudioIcon name="annotate" size="xs" aria-hidden />
                      <span>{openCount}</span>
                    </span>
                  ) : null}
                </span>
              </button>
            );
          })}
        </MasterListGroup>
      ) : null}

      {/* 4. 项目 Wiki（可折展目录，12px 缩进，零竖向树线） */}
      {showWikiGroup ? (
        <MasterListGroup
          label="项目 Wiki"
          count={filteredWikiDocs.length}
          testId="col2-docs-group-wiki"
        >
          {(() => {
            const knowledgeUnread = Boolean(
              projectId && studio?.isProjectSubviewUnread?.(projectId, "knowledge"),
            );
            return (
          <MasterListRow
            testId="project-view-tab-kb"
            active={inWiki && !docsState.wikiActivePath}
            unread={knowledgeUnread}
            className="py-1"
            leading={
              <StudioIcon
                name="book-open"
                size="xs"
                className="text-[var(--muted-foreground)]"
              />
            }
            title="全部 Wiki 文档"
            meta="策划 · 架构 · 美术 · QA"
            trailing={
              knowledgeUnread ? (
                <span
                  data-testid="project-view-unread-knowledge"
                  aria-hidden="true"
                  className="gs-sidebar-unread-dot h-1.5 w-1.5 rounded-full bg-[var(--brand)]"
                />
              ) : undefined
            }
            onClick={openWikiCenter}
          />
            );
          })()}
          {wikiDirGroups.map(([dirKey, docsInDir]) => {
            const isOpen = !collapsedDirs[dirKey];
            const dirLabel = WIKI_DIR_LABELS[dirKey] ?? dirKey;
            return (
              <div key={dirKey} className="flex flex-col gap-0.5 min-w-0">
                <button
                  type="button"
                  data-testid={`col2-docs-wiki-dir-${dirKey}`}
                  aria-expanded={isOpen}
                  onClick={() =>
                    setCollapsedDirs((prev) => ({
                      ...prev,
                      [dirKey]: !prev[dirKey],
                    }))
                  }
                  className="gs-v5-docs-dir-btn flex h-[26px] w-full items-center gap-1.5 rounded-[6px] border-0 bg-transparent px-2 text-left text-[12px] font-medium text-[var(--muted-foreground)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]"
                >
                  <StudioIcon
                    name={isOpen ? "chevron-down" : "chevron-right"}
                    size="xs"
                    className="shrink-0 text-[var(--faint-foreground)]"
                  />
                  <StudioIcon
                    name="folder-open"
                    size="xs"
                    className="shrink-0 text-[var(--faint-foreground)]"
                  />
                  <span className="min-w-0 flex-1 truncate">{dirLabel}</span>
                  <span className="shrink-0 font-mono text-[11px] font-normal tabular-nums text-[var(--faint-foreground)]">
                    {docsInDir.length}
                  </span>
                </button>
                {isOpen ? (
                  <div className="gs-v5-docs-dir-children flex flex-col gap-0.5 min-w-0">
                    {docsInDir.map((doc) => {
                      const selected =
                        inWiki && docsState.wikiActivePath === doc.path;
                      const openAnnCount =
                        annotationCountsMap[
                          makeAnnotationCountKey("document", doc.path)
                        ]?.openCount ?? 0;
                      const docStatus = resolveWikiDocStatus(doc);
                      const statusSuffix =
                        docStatus === "draft" ? "草案" : "";
                      const metaLabel = [
                        statusSuffix,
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
                          data-active={selected ? "true" : "false"}
                          aria-current={selected ? "page" : undefined}
                          title={doc.title || doc.name}
                          onClick={() => handleSelectWikiDoc(doc.path)}
                          onContextMenu={(e) => openWikiRowContextMenu(e, doc)}
                          className="gs-v5-master-row flex w-full min-w-0 max-w-full items-stretch overflow-hidden gap-2 rounded-[8px] px-2.5 py-1.5 text-left transition-colors"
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
                          {openAnnCount > 0 ? (
                            <span className="ml-1 inline-flex shrink-0 items-center gap-0.5 self-center font-mono text-[11px] tabular-nums gs-status-text-warning">
                              <StudioIcon name="annotate" size="xs" aria-hidden />
                              <span>{openAnnCount}</span>
                            </span>
                          ) : null}
                        </button>
                      );
                    })}
                  </div>
                ) : null}
              </div>
            );
          })}

          {historicalWikiDocs.length > 0 ? (
            <div className="flex flex-col gap-0.5 min-w-0 pt-1">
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
                <span className="min-w-0 flex-1 truncate">历史参考</span>
                <span className="shrink-0 font-mono text-[11px] font-normal tabular-nums">
                  {historicalWikiDocs.length}
                </span>
              </button>
              {showHistoricalExpanded ? (
                <div className="gs-v5-docs-dir-children flex flex-col gap-0.5 min-w-0">
                  {historicalWikiDocs.map((doc) => {
                    const selected =
                      inWiki && docsState.wikiActivePath === doc.path;
                    const docStatus = resolveWikiDocStatus(doc);
                    return (
                      <button
                        key={doc.path}
                        type="button"
                        data-testid="col2-docs-wiki-item"
                        data-path={doc.path}
                        data-active={selected ? "true" : "false"}
                        aria-current={selected ? "page" : undefined}
                        title={doc.title || doc.name}
                        onClick={() => handleSelectWikiDoc(doc.path)}
                        onContextMenu={(e) => openWikiRowContextMenu(e, doc)}
                        className={`gs-v5-master-row flex w-full min-w-0 max-w-full items-stretch overflow-hidden gap-2 rounded-[8px] px-2.5 py-1.5 text-left transition-colors ${
                          selected ? "" : "opacity-75 hover:opacity-100"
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
                          <span className="mt-0.5 block truncate text-[11px] leading-[15px] text-[var(--faint-foreground)]">
                            {docStatus === "archived" ? "已归档" : "已替代"}
                          </span>
                        </span>
                      </button>
                    );
                  })}
                </div>
              ) : null}
            </div>
          ) : null}
        </MasterListGroup>
      ) : null}

      {/* 5. 过程产物归档（分组头右上直挂 shield-check 治理图标） */}
      {showReportsGroups ? (
        <MasterListGroup
          label="过程产物归档"
          count={filteredLegacyArtifacts.length}
          testId="col2-docs-group-archives"
          open={archivesOpen ?? filteredLegacyArtifacts.length > 0}
          onToggle={(next) => setArchivesOpen(next)}
          action={
            <IconActionButton
              icon="shield-check"
              size="sm"
              testId="wiki-governance-toggle"
              active={governanceOpen}
              dotTone={excludedCount > 0 ? "warning" : null}
              label={
                excludedCount > 0
                  ? `已隔离过程产物治理 (${excludedCount})`
                  : "Wiki 归档与排除治理"
              }
              tooltipPlacement="bottom"
              onClick={() => setGovernanceOpen(true)}
            />
          }
        >
          {filteredLegacyArtifacts.length === 0 ? (
            <div className="px-2.5 py-1.5 text-[11px] text-[var(--faint-foreground)]">
              暂无未关联过程产物
            </div>
          ) : (
            filteredLegacyArtifacts.map((art) => {
              const selected =
                inReports &&
                docsState.reportsTarget.kind === "legacy_artifact" &&
                docsState.reportsTarget.path === art.path;
              return (
                <button
                  key={art.path}
                  type="button"
                  data-testid={`col2-docs-archive-item-${art.path}`}
                  data-path={art.path}
                  data-active={selected ? "true" : "false"}
                  aria-current={selected ? "page" : undefined}
                  title={`${art.title}\n${art.path}`}
                  onClick={() => handleSelectLegacyArtifact(art.path)}
                  onContextMenu={(e) => openArchiveRowContextMenu(e, art)}
                  className="gs-v5-master-row flex w-full min-w-0 max-w-full items-stretch overflow-hidden gap-2 rounded-[8px] px-2.5 py-1.5 text-left transition-colors"
                >
                  <span className="mt-[2px] flex shrink-0 items-center justify-center self-start">
                    <StudioIcon
                      name={getKindIconName(art.kind)}
                      size="xs"
                      className="text-[var(--faint-foreground)]"
                    />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px] leading-[18px]">
                      {art.title}
                    </span>
                    <span className="mt-0.5 block truncate text-[11px] leading-[15px] text-[var(--faint-foreground)]">
                      {EXCLUSION_REASON_LABELS[art.exclusionReason]} · {art.path}
                    </span>
                  </span>
                </button>
              );
            })
          )}
        </MasterListGroup>
      ) : null}

      {/* Lazy Advanced Filter Popovers */}
      {advancedFilterOpen === "reports" ? (
        <Suspense fallback={null}>
          <LazyReportsFilterPopover
            open
            anchorRef={advancedFilterBtnRef}
            onClose={() => setAdvancedFilterOpen(null)}
            statusFilter={docsState.reportStatusFilter}
            onStatusChange={(next) =>
              projectId && setDocsReportStatusFilter(projectId, next)
            }
            sourceFilter={docsState.reportSourceFilter}
            onSourceChange={(next) =>
              projectId && setDocsReportSourceFilter(projectId, next)
            }
            reportTypeFilter={docsState.reportTypeFilter}
            onReportTypeChange={(next) =>
              projectId && setDocsReportTypeFilter(projectId, next)
            }
            sortBy={docsState.reportSortBy}
            onSortChange={(next) =>
              projectId && setDocsReportSortBy(projectId, next)
            }
            reportTypeCounts={reportTypeCounts}
            structuredCount={reportsData?.summary?.structuredReportsCount ?? 0}
            totalCount={reports.length}
            onReset={() => projectId && resetDocsReportFilters(projectId)}
          />
        </Suspense>
      ) : null}

      {advancedFilterOpen === "wiki" ? (
        <Suspense fallback={null}>
          <LazyWikiFilterPopover
            open
            anchorRef={advancedFilterBtnRef}
            onClose={() => setAdvancedFilterOpen(null)}
            filters={docsState.wikiFilters}
            onUpdateFilter={(key, value) =>
              projectId && updateDocsWikiFilter(projectId, key, value)
            }
            onToggleCanonicalOnly={() =>
              projectId && toggleDocsWikiCanonicalOnly(projectId)
            }
            onReset={() => projectId && resetDocsWikiFilters(projectId)}
            categoryCounts={wikiCategoryCounts}
            docTypeCounts={wikiDocTypeCounts}
            statusOptionCounts={wikiStatusOptionCounts}
            sourceCounts={knowledgeListing?.sourceCounts}
            kindCounts={knowledgeListing?.kindCounts}
            filteredCount={filteredWikiItemsAll.length}
            totalCount={knowledgeItems.length}
            filtersActive={hasActiveWikiFilters(docsState.wikiFilters)}
          />
        </Suspense>
      ) : null}

      {/* Governance Audit Dialog (relocated directly beside Archives group header) */}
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
                  v3?.setDocsSegment("reports");
                  setDocsTypeFilter(projectId, "reports");
                  openReportsCenter();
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

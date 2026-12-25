import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type MouseEvent as ReactMouseEvent,
} from "react";
import type { ChatQuote } from "@gamestudio/protocol";
import { StudioIcon } from "./icons";
import { EmbeddedScrollRegion } from "./ui/EmbeddedScrollRegion";
import { EmptyState } from "./ui/EmptyState";
import { ErrorState } from "./ui/ErrorState";
import "../styles/v3/pages.css";
import "../styles/v3/reports-wiki-v2.css";
import {
  api,
  type KnowledgeCategory,
  type KnowledgeDocStatus,
  type KnowledgeDocType,
  type KnowledgeExclusionReason,
  type KnowledgeFileKind,
  type KnowledgeSortBy,
  type KnowledgeSourceGroup,
  type ProjectKnowledgeItem,
  type ProjectKnowledgeListing,
  type ProjectStructureAudit,
  type ReportAnnotation,
  type ReportAnnotationCountEntry,
} from "../lib/api";
import {
  makeAnnotationCountKey,
  useIsLgDesktop,
} from "../lib/report-annotations-ui";
import {
  findQuoteRangeInContainer,
  findSectionElement,
} from "../lib/report-annotation-dom";
import { useTargetReportAnnotations } from "../lib/use-target-report-annotations";
import { ReportAnnotationsPanel } from "./ReportAnnotationsPanel";
import { ReportInlineAnnotationLayer } from "./ReportInlineAnnotationLayer";
import {
  QuoteContextMenu,
  copyTextSafely,
  useQuoteContextMenu,
  type QuoteContextMenuItem,
} from "./quotes";
import {
  buildWikiDocCardQuote,
  buildWikiDocSelectionQuote,
  isEditableEventTarget,
} from "../lib/chat-quotes-ui";
import { resolveMediaUrl } from "../lib/runtime";
import { StudioHelpTip } from "./ui/StudioHelpTip";
import { StudioSelect } from "./ui/StudioSelect";
import {
  MobileActionOverflowMenu,
  type MobileOverflowActionItem,
} from "./ui/MobileActionOverflowMenu";
import { UI_HELP_COPY } from "../lib/ui-help-copy";
import { useScrollFeather } from "../lib/use-scroll-feather";
import { useStudio } from "../lib/store";
import { useBackOverlay } from "../lib/back-overlay-registry";
import { computeKnowledgeDocsSignature } from "../lib/sidebar-unread";
import {
  createCoalescedRefresher,
  preserveIfUnchanged,
  type CoalescedRefresher,
} from "../lib/stable-refresh";
import {
  areWikiFiltersEqual,
  buildActiveWikiFilterChips,
  countActiveWikiFilters,
  countAdvancedWikiFilters,
  DEFAULT_WIKI_FILTERS,
  estimateReadingMinutes,
  filterAndSortWikiItems,
  hasActiveWikiFilters,
  isHistoricalWikiDoc,
  partitionWikiItems,
  pickPreferredWikiDoc,
  readPersistedWikiActivePath,
  readPersistedWikiFilters,
  resolveWikiDocStatus,
  resolveWikiSourceGroup,
  stripMarkdownFrontmatter,
  writePersistedWikiActivePath,
  writePersistedWikiFilters,
  type WikiFilterState,
  type WikiKindFilter,
  type WikiSourceFilter,
  type WikiStatusFilter,
} from "../lib/wiki-filters";
import {
  AudioMediaCard,
  VideoMediaCard,
} from "../lib/markdown-plugins";
import type { MediaLightboxItem } from "../lib/media-viewer";
import { InlineMediaThumbnail, MediaLightbox } from "./media";
import { MarkdownContent } from "./MarkdownContent";
import { ProjectStructureStandardizationPanel } from "./ProjectStructureStandardizationPanel";
import {
  getCachedKnowledgeFile,
  getCachedKnowledgeListing,
  getCachedReportAnnotationCounts,
  setCachedKnowledgeFile,
  setCachedKnowledgeListing,
  setCachedReportAnnotationCounts,
} from "../lib/view-cache";

interface ProjectKnowledgeBaseViewProps {
  projectId: string;
  projectName: string;
}

const CATEGORY_TABS: ReadonlyArray<{
  key: KnowledgeCategory | "all";
  label: string;
}> = [
  { key: "all", label: "全部" },
  { key: "design", label: "策划" },
  { key: "tech", label: "技术" },
  { key: "art", label: "美术" },
  { key: "qa", label: "验收" },
  { key: "general", label: "规范" },
];

const CATEGORY_LABEL_MAP: Readonly<Record<KnowledgeCategory, string>> = {
  design: "策划案",
  tech: "架构规范",
  art: "美术规范",
  qa: "验证基线",
  general: "核心决策与规范",
};

const DOC_TYPE_OPTIONS: ReadonlyArray<{
  key: KnowledgeDocType;
  label: string;
}> = [
  { key: "gdd", label: "策划案（GDD / 玩法数值）" },
  { key: "decision", label: "核心决策 / ADR" },
  { key: "architecture", label: "整体架构与技术规范" },
  { key: "design_system", label: "UI / 美术设计系统" },
  { key: "baseline", label: "长期基线与操作指南" },
  { key: "reference", label: "核心参考资料" },
];

const DOC_TYPE_LABEL_MAP: Readonly<Record<KnowledgeDocType, string>> = {
  gdd: "策划案",
  decision: "核心决策",
  architecture: "架构规范",
  design_system: "设计系统",
  baseline: "长期基线",
  reference: "核心参考",
  task_report: "任务报告",
  process_artifact: "过程产物",
};

const EXCLUSION_REASON_LABEL_MAP: Readonly<
  Record<KnowledgeExclusionReason, string>
> = {
  excluded_directory: "过程目录",
  task_report_pattern: "任务报告",
  process_artifact_pattern: "过程产物",
  explicit_frontmatter: "显式排除",
  non_core_asset: "过程截图",
  legacy_unstandardized: "老旧未规范",
};

const CATEGORY_SHORT_MAP: Readonly<Record<KnowledgeCategory, string>> = {
  design: "策划",
  tech: "技术",
  art: "美术",
  qa: "验收",
  general: "规范",
};

const DOC_STATUS_META: Readonly<
  Record<
    KnowledgeDocStatus,
    { label: string; shortLabel: string; badgeClass: string }
  >
> = {
  canonical: {
    label: "现行基线",
    shortLabel: "现行",
    badgeClass: "gs-badge gs-badge-neutral",
  },
  draft: {
    label: "草案",
    shortLabel: "草案",
    badgeClass: "gs-badge gs-badge-neutral",
  },
  superseded: {
    label: "已替代",
    shortLabel: "已替代",
    badgeClass: "gs-badge gs-badge-warning",
  },
  archived: {
    label: "已归档",
    shortLabel: "已归档",
    badgeClass: "gs-badge gs-badge-neutral",
  },
};

const STATUS_FILTER_OPTIONS: ReadonlyArray<{
  key: WikiStatusFilter;
  label: string;
}> = [
  { key: "all", label: "全部" },
  { key: "canonical", label: "仅现行" },
  { key: "draft", label: "草案" },
  { key: "superseded", label: "已替代" },
  { key: "archived", label: "已归档" },
  { key: "historical", label: "全部历史" },
];

const SOURCE_FILTER_OPTIONS: ReadonlyArray<{
  key: WikiSourceFilter;
  label: string;
}> = [
  { key: "all", label: "全部来源" },
  { key: "ledger", label: "核心账本" },
  { key: "docs", label: "项目文档" },
  { key: "superpowers", label: "历史规划" },
  { key: "root", label: "根目录" },
];

const SOURCE_LABEL_MAP: Readonly<Record<KnowledgeSourceGroup, string>> = {
  ledger: "核心账本",
  docs: "项目文档",
  superpowers: "历史规划",
  root: "根目录",
};

const KIND_FILTER_OPTIONS: ReadonlyArray<{
  key: WikiKindFilter;
  label: string;
}> = [
  { key: "all", label: "全部类型" },
  { key: "markdown", label: "Markdown" },
  { key: "json", label: "JSON" },
  { key: "text", label: "纯文本" },
  { key: "image", label: "图片资产" },
  { key: "video", label: "视频资产" },
  { key: "audio", label: "音频资产" },
];

const KIND_LABEL_MAP: Readonly<Record<KnowledgeFileKind, string>> = {
  markdown: "Markdown",
  json: "JSON",
  text: "纯文本",
  image: "图片资产",
  video: "视频资产",
  audio: "音频资产",
};

const SORT_OPTIONS: ReadonlyArray<{ key: KnowledgeSortBy; label: string }> = [
  { key: "recommended", label: "推荐（现行优先）" },
  { key: "updated_desc", label: "最近更新" },
  { key: "updated_asc", label: "最早更新" },
  { key: "title_asc", label: "标题 A-Z" },
  { key: "path_asc", label: "路径 A-Z" },
];

const CORE_LEDGERS: ReadonlyArray<{
  label: string;
  fileName: string;
  docPath: string;
  icon: "constraints" | "map" | "digest";
}> = [
  {
    label: "硬约束",
    fileName: "CONSTRAINTS.md",
    docPath: "docs/_ledger/CONSTRAINTS.md",
    icon: "constraints",
  },
  {
    label: "活地图",
    fileName: "REPO_MAP.md",
    docPath: "docs/_ledger/REPO_MAP.md",
    icon: "map",
  },
  {
    label: "状态摘要",
    fileName: "STATE_DIGEST.md",
    docPath: "docs/_ledger/STATE_DIGEST.md",
    icon: "digest",
  },
];

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatDateTime(ts: number): string {
  try {
    return new Date(ts).toLocaleString("zh-CN", {
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
  } catch {
    return "";
  }
}

function renderKindIcon(
  kind: ProjectKnowledgeItem["kind"],
  size: "xs" | "sm" | "md" = "sm",
) {
  if (kind === "image") {
    return <StudioIcon name="image" size={size} tone="muted" />;
  }
  if (kind === "video") {
    return <StudioIcon name="video" size={size} tone="muted" />;
  }
  if (kind === "audio") {
    return <StudioIcon name="audio" size={size} tone="muted" />;
  }
  if (kind === "json") {
    return <StudioIcon name="file-code" size={size} tone="muted" />;
  }
  return <StudioIcon name="file-text" size={size} tone="muted" />;
}

function renderLedgerIcon(icon: "constraints" | "map" | "digest") {
  if (icon === "constraints") {
    return <StudioIcon name="shield-check" size="xs" />;
  }
  if (icon === "map") return <StudioIcon name="map" size="xs" />;
  return <StudioIcon name="activity" size="xs" />;
}

export function ProjectKnowledgeBaseView({
  projectId,
  projectName,
}: ProjectKnowledgeBaseViewProps) {
  const {
    selectedKnowledgePath,
    knowledgeMobilePane,
    setKnowledgeMobilePane,
    knowledgeNavNonce,
    enterMobileSubPane,
    exitMobileSubPane,
    setProjectKnowledgeCount,
    reportProjectSubviewSignals,
    openRightDockPane,
    openExecutionDrawer,
    openProjectView,
    openWorkerLiveSession,
    dispatchVersionByProject,
    stageQuoteToProjectChat,
  } = useStudio();

  const handleOpenTaskReportInRightDock = useCallback(
    (taskId: string, title?: string) => {
      if (typeof openRightDockPane === "function") {
        openRightDockPane({
          kind: "task_report",
          singletonKey: `report:${taskId}`,
          title,
          payload: { projectId, taskId },
        });
        return;
      }
      openExecutionDrawer?.("report", taskId, null, projectId);
    },
    [openExecutionDrawer, openRightDockPane, projectId],
  );

  const handleOpenWorkerSessionInRightDock = useCallback(
    (taskId: string) => {
      if (typeof openRightDockPane === "function") {
        openRightDockPane({
          kind: "worker_session",
          singletonKey: `worker:${taskId}`,
          payload: { projectId, jobId: taskId },
        });
        return;
      }
      openWorkerLiveSession?.(taskId, {
        projectId,
        returnView: "knowledge",
      });
    },
    [openRightDockPane, openWorkerLiveSession, projectId],
  );

  const dispatchVersion = dispatchVersionByProject[projectId] ?? 0;
  const {
    selectedCardId,
    clearSelection,
    contextMenu,
    openContextMenu,
    closeContextMenu,
  } = useQuoteContextMenu();

  const initialCachedListing = getCachedKnowledgeListing(projectId);
  const [listing, setListing] = useState<ProjectKnowledgeListing | null>(
    () => initialCachedListing,
  );
  const [listingProjectId, setListingProjectId] = useState<string | null>(
    () => (initialCachedListing ? projectId : null),
  );
  const activeProjectIdRef = useRef(projectId);
  activeProjectIdRef.current = projectId;
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const [loadingList, setLoadingList] = useState(false);
  const [listError, setListError] = useState<string | null>(null);

  const [filters, setFilters] = useState<WikiFilterState>(() =>
    readPersistedWikiFilters(projectId),
  );
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [governanceMenuOpen, setGovernanceMenuOpen] = useState(false);
  const [governanceOpen, setGovernanceOpen] = useState(false);
  const governanceMenuRef = useRef<HTMLDivElement | null>(null);
  const { scrollRef: listScrollRef } = useScrollFeather<HTMLDivElement>();
  const { scrollRef: readerScrollRef } = useScrollFeather<HTMLElement>();
  const readerContainerRef = useRef<HTMLElement | null>(null);
  const articleRef = useRef<HTMLElement | null>(null);
  const attachReaderRef = useCallback(
    (node: HTMLElement | null) => {
      readerContainerRef.current = node;
      readerScrollRef(node);
    },
    [readerScrollRef],
  );
  const { scrollRef: govScrollRef } = useScrollFeather<HTMLDivElement>();

  useEffect(() => {
    if (!governanceMenuOpen) return;
    const onPointerDown = (ev: MouseEvent) => {
      if (
        governanceMenuRef.current &&
        !governanceMenuRef.current.contains(ev.target as Node)
      ) {
        setGovernanceMenuOpen(false);
      }
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        setGovernanceMenuOpen(false);
      }
    };
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [governanceMenuOpen]);
  const [updatingAdmissionPath, setUpdatingAdmissionPath] = useState<
    string | null
  >(null);
  const [refreshingLedgers, setRefreshingLedgers] = useState(false);
  const [updatingStatus, setUpdatingStatus] = useState(false);
  const [activePath, setActivePath] = useState<string | null>(
    () => selectedKnowledgePath ?? readPersistedWikiActivePath(projectId),
  );

  // 仅当用户主动修改筛选条件时触发自动对齐预览，绝不在点选文档/刷新/外链跳转时重置筛选或回退选中项
  const pendingFilterAutoPickRef = useRef(false);
  const lastHandledStorePathRef = useRef<string | null>(selectedKnowledgePath);
  const prevProjectIdRef = useRef(projectId);

  const [fileContent, setFileContent] = useState<string | null>(() => {
    const initialPath = selectedKnowledgePath ?? readPersistedWikiActivePath(projectId);
    return initialPath ? getCachedKnowledgeFile(projectId, initialPath) : null;
  });
  const [loadingFile, setLoadingFile] = useState(false);
  const [fileError, setFileError] = useState<string | null>(null);
  const [copiedPath, setCopiedPath] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);

  const [createOpen, setCreateOpen] = useState(false);
  const [structurePanelOpen, setStructurePanelOpen] = useState(false);
  const [structureAudit, setStructureAudit] =
    useState<ProjectStructureAudit | null>(null);
  const [loadingStructure, setLoadingStructure] = useState(false);
  const [localMobilePane, setLocalMobilePane] = useState<"list" | "reader">(
    "list",
  );
  const mobilePane =
    typeof setKnowledgeMobilePane === "function"
      ? (knowledgeMobilePane ?? "list")
      : localMobilePane;
  const setMobilePane = useCallback(
    (pane: "list" | "reader") => {
      if (typeof setKnowledgeMobilePane === "function") {
        setKnowledgeMobilePane(pane);
      } else {
        setLocalMobilePane(pane);
      }
    },
    [setKnowledgeMobilePane],
  );
  const safeKnowledgeNavNonce = knowledgeNavNonce ?? 0;
  useBackOverlay(createOpen, () => setCreateOpen(false), "kb-create");
  useBackOverlay(
    structurePanelOpen,
    () => setStructurePanelOpen(false),
    "kb-structure",
  );
  const lastHandledNavNonceRef = useRef(safeKnowledgeNavNonce);
  const [newCategory, setNewCategory] = useState<KnowledgeCategory>("design");
  const [newDocType, setNewDocType] = useState<KnowledgeDocType>("gdd");
  const [newFileName, setNewFileName] = useState("");
  const [newContent, setNewContent] = useState("");
  const [savingDoc, setSavingDoc] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [wikiLightboxIdx, setWikiLightboxIdx] = useState<number | null>(null);
  const [annotationsOpen, setAnnotationsOpen] = useState(false);
  const [hoveredAnnotationId, setHoveredAnnotationId] = useState<string | null>(
    null,
  );
  const [flashedAnnotationId, setFlashedAnnotationId] = useState<string | null>(
    null,
  );
  const [drawerFocusAnnotationId, setDrawerFocusAnnotationId] = useState<
    string | null
  >(null);
  const [annotationCountsMap, setAnnotationCountsMap] = useState<
    Record<string, ReportAnnotationCountEntry>
  >(() => getCachedReportAnnotationCounts(projectId) ?? {});

  const loadAnnotationCounts = useCallback(async () => {
    if (typeof api.getProjectReportAnnotationCounts !== "function") {
      return;
    }
    try {
      const res = await api.getProjectReportAnnotationCounts(projectId);
      if (activeProjectIdRef.current !== projectId) return;
      const map: Record<string, ReportAnnotationCountEntry> = {};
      for (const entry of res?.counts ?? []) {
        map[makeAnnotationCountKey(entry.targetKind, entry.targetKey)] = entry;
      }
      setCachedReportAnnotationCounts(projectId, map);
      setAnnotationCountsMap((prev) => preserveIfUnchanged(prev, map));
    } catch {
      // 忽略批注计数拉取异常以保障 Wiki 阅读体验
    }
  }, [projectId]);

  useEffect(() => {
    void loadAnnotationCounts();
  }, [loadAnnotationCounts, dispatchVersion]);

  const applyFilterUpdate = useCallback(
    (updater: (prev: WikiFilterState) => WikiFilterState) => {
      pendingFilterAutoPickRef.current = true;
      setFilters((prev) => {
        const next = updater(prev);
        if (!areWikiFiltersEqual(prev, next)) {
          writePersistedWikiFilters(projectId, next);
        }
        return next;
      });
    },
    [projectId],
  );

  const updateFilter = useCallback(
    <K extends keyof WikiFilterState>(key: K, value: WikiFilterState[K]) => {
      applyFilterUpdate((prev) => ({ ...prev, [key]: value }));
    },
    [applyFilterUpdate],
  );

  const patchFilters = useCallback(
    (patch: Partial<WikiFilterState>) => {
      applyFilterUpdate((prev) => ({ ...prev, ...patch }));
    },
    [applyFilterUpdate],
  );

  const resetFilters = useCallback(() => {
    applyFilterUpdate(() => ({ ...DEFAULT_WIKI_FILTERS }));
  }, [applyFilterUpdate]);

  const loadStructureAudit = useCallback(async () => {
    const targetProjectId = projectId;
    setLoadingStructure(true);
    try {
      const res = await api.getProjectStandardization(targetProjectId);
      if (activeProjectIdRef.current === targetProjectId) {
        setStructureAudit(res.audit);
      }
    } catch {
      // 忽略暂不可用的结构审计（不影响既有 Wiki 阅读体验）
    } finally {
      if (activeProjectIdRef.current === targetProjectId) {
        setLoadingStructure(false);
      }
    }
  }, [projectId]);

  const loadedKnowledgeProjectRef = useRef<string | null>(
    initialCachedListing ? projectId : null,
  );
  const knowledgeReqSeqRef = useRef(0);
  const listingRef = useRef<ProjectKnowledgeListing | null>(null);
  listingRef.current = listing;

  const loadKnowledge = useCallback(
    async (opts?: { showLoading?: boolean }) => {
      const targetProjectId = projectId;
      const isProjectLoaded =
        loadedKnowledgeProjectRef.current === targetProjectId &&
        listingRef.current !== null;
      const showSpinner = opts?.showLoading === true || !isProjectLoaded;
      const reqSeq = ++knowledgeReqSeqRef.current;
      if (showSpinner) {
        setLoadingList(true);
      }
      if (!isProjectLoaded || opts?.showLoading) {
        setListError(null);
      }
      try {
        const next = await api.getProjectKnowledge(targetProjectId);
        if (
          activeProjectIdRef.current !== targetProjectId ||
          knowledgeReqSeqRef.current !== reqSeq
        ) {
          return;
        }
        loadedKnowledgeProjectRef.current = targetProjectId;
        setCachedKnowledgeListing(targetProjectId, next);
        setListing((prev) => preserveIfUnchanged(prev, next));
        setListingProjectId(targetProjectId);
        setListError(null);
        setProjectKnowledgeCount(targetProjectId, next.counts.all);
        reportProjectSubviewSignals?.(targetProjectId, {
          knowledge: { docs: computeKnowledgeDocsSignature(next.items) },
        });
      } catch (err) {
        if (
          activeProjectIdRef.current === targetProjectId &&
          knowledgeReqSeqRef.current === reqSeq &&
          (!isProjectLoaded || opts?.showLoading)
        ) {
          setListError(
            err instanceof Error ? err.message : "加载 Wiki 目录失败",
          );
        }
      } finally {
        if (
          activeProjectIdRef.current === targetProjectId &&
          knowledgeReqSeqRef.current === reqSeq
        ) {
          setLoadingList(false);
        }
      }
    },
    [projectId, reportProjectSubviewSignals, setProjectKnowledgeCount],
  );

  const loadKnowledgeRef = useRef(loadKnowledge);
  loadKnowledgeRef.current = loadKnowledge;
  const knowledgeRefresherRef = useRef<CoalescedRefresher | null>(null);
  const getKnowledgeRefresher = useCallback(() => {
    if (!knowledgeRefresherRef.current) {
      knowledgeRefresherRef.current = createCoalescedRefresher(
        () => loadKnowledgeRef.current({ showLoading: false }),
        { minIntervalMs: 350 },
      );
    }
    return knowledgeRefresherRef.current;
  }, []);

  useEffect(() => {
    return () => {
      knowledgeRefresherRef.current?.dispose();
      knowledgeRefresherRef.current = null;
    };
  }, []);

  useEffect(() => {
    setStructurePanelOpen(false);
    setStructureAudit(null);
    void loadStructureAudit();
  }, [loadStructureAudit]);

  // 切换项目时：隔离恢复该项目的持久化筛选与上次阅读文档，绝不跨项目串联
  useEffect(() => {
    const switchedProject = prevProjectIdRef.current !== projectId;
    prevProjectIdRef.current = projectId;
    const restoredFilters = readPersistedWikiFilters(projectId);
    setFilters((prev) =>
      areWikiFiltersEqual(prev, restoredFilters) ? prev : restoredFilters,
    );

    if (switchedProject) {
      const cachedNext = getCachedKnowledgeListing(projectId);
      const restoredPath = readPersistedWikiActivePath(projectId);
      loadedKnowledgeProjectRef.current = cachedNext ? projectId : null;
      knowledgeReqSeqRef.current += 1;
      pendingFilterAutoPickRef.current = false;
      setListingProjectId(cachedNext ? projectId : null);
      setListing(cachedNext);
      setAnnotationCountsMap(getCachedReportAnnotationCounts(projectId) ?? {});
      setFileContent(restoredPath ? getCachedKnowledgeFile(projectId, restoredPath) : null);
      setFileError(null);
      setCreateOpen(false);
      setMobilePane("list");
      setActivePath(restoredPath);
    }
  }, [projectId, setMobilePane]);

  const knowledgeEffectProjectRef = useRef<string | null>(null);
  useEffect(() => {
    const refresher = getKnowledgeRefresher();
    if (knowledgeEffectProjectRef.current !== projectId) {
      knowledgeEffectProjectRef.current = projectId;
      refresher.reset();
      refresher.trigger({ immediate: true });
      return;
    }
    refresher.trigger();
  }, [projectId, dispatchVersion, getKnowledgeRefresher]);

  // 外部导航（如看板、任务报告或右侧检查栏调用 openKnowledgeDoc）同步目标文档，但严禁清空或覆盖筛选条件
  useEffect(() => {
    if (!selectedKnowledgePath) {
      return;
    }
    const nonceChanged =
      safeKnowledgeNavNonce !== lastHandledNavNonceRef.current;
    if (
      !nonceChanged &&
      selectedKnowledgePath === lastHandledStorePathRef.current
    ) {
      return;
    }
    lastHandledNavNonceRef.current = safeKnowledgeNavNonce;
    lastHandledStorePathRef.current = selectedKnowledgePath;
    pendingFilterAutoPickRef.current = false;
    setActivePath(selectedKnowledgePath);
    writePersistedWikiActivePath(projectId, selectedKnowledgePath);
    setCreateOpen(false);
    setStructurePanelOpen(false);
    if (
      nonceChanged ||
      (typeof window !== "undefined" && window.innerWidth < 1024)
    ) {
      setMobilePane("reader");
    }
  }, [selectedKnowledgePath, safeKnowledgeNavNonce, projectId, setMobilePane]);

  // Raycast 风格快捷聚焦搜索框：按 "/" 时自动聚焦 Wiki 搜索框
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "/" || event.metaKey || event.ctrlKey || event.altKey) {
        return;
      }
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
      if (searchInputRef.current) {
        event.preventDefault();
        searchInputRef.current.focus();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const items = useMemo(
    () => (listingProjectId === projectId ? (listing?.items ?? []) : []),
    [listingProjectId, projectId, listing],
  );

  const resolvedCoreLedgers = useMemo(
    () =>
      CORE_LEDGERS.map((ledger) => {
        const matched = items.find(
          (i) =>
            i.isLedger &&
            i.path.toLowerCase().endsWith(`/${ledger.fileName.toLowerCase()}`),
        );
        return {
          ...ledger,
          docPath: matched?.path ?? ledger.docPath,
        };
      }),
    [items],
  );

  const hasSyncedLedgers = useMemo(
    () =>
      resolvedCoreLedgers.some((ledger) =>
        items.some((i) => i.path === ledger.docPath),
      ),
    [items, resolvedCoreLedgers],
  );

  const filteredItems = useMemo(
    () => filterAndSortWikiItems(items, filters),
    [items, filters],
  );

  const { active: activeDocs, historical: historicalDocs } = useMemo(
    () => partitionWikiItems(filteredItems),
    [filteredItems],
  );

  const canonicalCount = useMemo(
    () =>
      items.filter((item) => resolveWikiDocStatus(item) === "canonical").length,
    [items],
  );

  const statusOptionCounts = useMemo(() => {
    const lifecycle = listing?.lifecycleCounts;
    if (lifecycle) {
      return {
        all: items.length,
        active: lifecycle.canonical + lifecycle.draft,
        canonical: lifecycle.canonical,
        draft: lifecycle.draft,
        superseded: lifecycle.superseded,
        archived: lifecycle.archived,
        historical: lifecycle.superseded + lifecycle.archived,
      } satisfies Record<WikiStatusFilter, number>;
    }
    return null;
  }, [listing?.lifecycleCounts, items.length]);

  const canonicalOnly =
    filters.status === "active" || filters.status === "canonical";
  const activeFilterCount = countActiveWikiFilters(filters);
  const advancedFilterCount = countAdvancedWikiFilters(filters);
  const filtersActive = hasActiveWikiFilters(filters);
  const activeFilterChips = useMemo(
    () => buildActiveWikiFilterChips(filters),
    [filters],
  );

  const handleToggleCanonicalOnly = () => {
    applyFilterUpdate((prev) => ({
      ...prev,
      status:
        prev.status === "active" || prev.status === "canonical"
          ? "all"
          : "active",
    }));
  };

  const handleRefreshLedgers = async () => {
    setRefreshingLedgers(true);
    try {
      await api.refreshProjectLedgers(projectId);
      await loadKnowledge();
    } finally {
      setRefreshingLedgers(false);
    }
  };

  const handleToggleDocLifecycle = async (
    item: ProjectKnowledgeItem,
    nextStatus: KnowledgeDocStatus,
  ) => {
    setUpdatingStatus(true);
    try {
      const updated = await api.updateKnowledgeDocStatus(
        projectId,
        item.path,
        nextStatus,
      );
      setFileContent(updated.content);
      await loadKnowledge();
    } finally {
      setUpdatingStatus(false);
    }
  };

  const handleUpdateDocAdmission = async (
    docPath: string,
    admitted: boolean,
  ) => {
    setUpdatingAdmissionPath(docPath);
    try {
      await api.updateKnowledgeDocAdmission(projectId, docPath, admitted);
      await loadKnowledge();
      if (admitted) {
        handleSelectDoc(docPath);
      }
    } finally {
      setUpdatingAdmissionPath(null);
    }
  };

  const handleSelectDoc = useCallback(
    (docPath: string) => {
      pendingFilterAutoPickRef.current = false;
      lastHandledStorePathRef.current = docPath;
      setActivePath(docPath);
      writePersistedWikiActivePath(projectId, docPath);
      setCreateOpen(false);
      setStructurePanelOpen(false);
      setDrawerFocusAnnotationId(null);
      clearSelection();
      closeContextMenu();
      if (typeof enterMobileSubPane === "function") {
        enterMobileSubPane("knowledge", docPath);
      } else {
        setMobilePane("reader");
      }
    },
    [clearSelection, closeContextMenu, enterMobileSubPane, projectId, setMobilePane],
  );

  // 文档自动选择协调：
  // 1) 用户显式改变筛选且当前阅读文档不在结果内 -> 预览筛选结果中的首选文档（保持筛选不重置）
  // 2) 首次加载或当前文档不存在于项目列表 -> 自动回退到首选现行文档
  // 3) 点选文档项 / 核心三账本快捷打开 / 跳转替代文档 -> 保持该文档打开且绝不重置筛选
  useEffect(() => {
    if (listingProjectId !== projectId) {
      return;
    }
    const activeExistsInProject =
      activePath !== null && items.some((item) => item.path === activePath);

    if (pendingFilterAutoPickRef.current) {
      pendingFilterAutoPickRef.current = false;
      if (
        filteredItems.length > 0 &&
        (!activePath || !filteredItems.some((item) => item.path === activePath))
      ) {
        const preferred = pickPreferredWikiDoc(filteredItems);
        if (preferred) {
          setActivePath(preferred.path);
          writePersistedWikiActivePath(projectId, preferred.path);
        }
      }
      return;
    }

    if (!activeExistsInProject) {
      const preferred = pickPreferredWikiDoc(
        filteredItems.length > 0 ? filteredItems : items,
      );
      if (preferred) {
        setActivePath(preferred.path);
        writePersistedWikiActivePath(projectId, preferred.path);
      } else if (activePath !== null) {
        setActivePath(null);
      }
    }
  }, [listingProjectId, projectId, items, filteredItems, activePath]);

  const activeItem =
    items.find((item) => item.path === activePath) ??
    pickPreferredWikiDoc(filteredItems) ??
    null;

  const activeItemOutsideFilter = Boolean(
    filtersActive &&
      activeItem &&
      !filteredItems.some((item) => item.path === activeItem.path),
  );

  const activeItemStatus = activeItem ? resolveWikiDocStatus(activeItem) : null;
  const activeItemSource = activeItem
    ? resolveWikiSourceGroup(activeItem)
    : null;
  const activeIsHistorical = activeItem
    ? isHistoricalWikiDoc(activeItem)
    : false;

  useEffect(() => {
    if (
      listingProjectId !== projectId ||
      !activeItem ||
      activeItem.kind === "image" ||
      activeItem.kind === "video" ||
      activeItem.kind === "audio"
    ) {
      setFileContent(null);
      setFileError(null);
      return;
    }
    let cancelled = false;
    const cachedFile = getCachedKnowledgeFile(projectId, activeItem.path);
    if (cachedFile !== null) {
      setFileContent(cachedFile);
      setLoadingFile(false);
    } else {
      setLoadingFile(true);
    }
    setFileError(null);
    void api
      .getProjectKnowledgeFile(projectId, activeItem.path)
      .then((res) => {
        if (!cancelled) {
          setCachedKnowledgeFile(projectId, activeItem.path, res.content);
          setFileContent((prev) => (prev === res.content ? prev : res.content));
        }
      })
      .catch((err) => {
        if (!cancelled && cachedFile === null) {
          setFileError(
            err instanceof Error ? err.message : "读取文档内容失败",
          );
          setFileContent(null);
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoadingFile(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [listingProjectId, projectId, activeItem?.path, activeItem?.kind]);

  const siblingImages = useMemo(
    () =>
      items.filter(
        (i) =>
          i.kind === "image" &&
          (filters.category === "all" || i.category === filters.category),
      ),
    [items, filters.category],
  );

  const wikiGalleryItems = useMemo<MediaLightboxItem[]>(() => {
    if (!activeItem || activeItem.kind !== "image") return [];
    const sourceList = siblingImages.some((i) => i.path === activeItem.path)
      ? siblingImages
      : [activeItem, ...siblingImages];
    return sourceList
      .filter((img) => Boolean(img.rawUrl))
      .map((img) => ({
        id: `wiki-img:${img.path}`,
        src: resolveMediaUrl(img.rawUrl!),
        alt: img.title || img.name,
        title: img.name,
        sourcePath: img.path,
        sourceLabel: CATEGORY_LABEL_MAP[img.category],
        sizeBytes: img.sizeBytes,
        wikiPath: img.path,
      }));
  }, [activeItem, siblingImages]);

  useEffect(() => {
    setWikiLightboxIdx(null);
  }, [projectId, activeItem?.path]);

  const displayMarkdown = useMemo(() => {
    if (!fileContent) return "";
    let body = stripMarkdownFrontmatter(fileContent).replace(/^\s+/, "");
    body = body.replace(
      /^(#\s+[^\r\n]+\r?\n[ \t]*\r?\n?)status:\s*(?:canonical|draft|superseded)\s*(?:\r?\n|$)/i,
      "$1",
    );
    const expectedTitle = activeItem?.title?.trim().toLowerCase();
    if (expectedTitle) {
      const h1Match = body.match(/^#\s+([^\r\n]+)\r?\n*/);
      if (h1Match && h1Match[1].trim().toLowerCase() === expectedTitle) {
        body = body.slice(h1Match[0].length);
      }
    }
    body = body.replace(/^status:\s*(?:canonical|draft|superseded)\s*(?:\r?\n|$)/i, "");
    return body.replace(/^\s+/, "");
  }, [activeItem?.title, fileContent]);

  const readingMinutes = useMemo(() => {
    if (!fileContent || activeItem?.kind !== "markdown") return null;
    return estimateReadingMinutes(fileContent);
  }, [fileContent, activeItem?.kind]);

  const supersededTargetItem = useMemo(() => {
    if (!activeItem?.supersededBy) return null;
    const target = activeItem.supersededBy.trim().replace(/^\/+/, "");
    return (
      items.find((i) => i.path === target) ??
      items.find((i) => i.path.toLowerCase() === target.toLowerCase()) ??
      null
    );
  }, [activeItem?.supersededBy, items]);

  const handleCopyPath = (docPath: string) => {
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      void navigator.clipboard.writeText(docPath).then(() => {
        setCopiedPath(true);
        setTimeout(() => setCopiedPath(false), 1500);
      });
    }
  };

  const handleCopyRawContent = (raw: string) => {
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      void navigator.clipboard.writeText(raw).then(() => {
        setCopiedCode(true);
        setTimeout(() => setCopiedCode(false), 1500);
      });
    }
  };

  const handleCreateDoc = async (e: FormEvent) => {
    e.preventDefault();
    if (!newFileName.trim() || savingDoc) {
      return;
    }
    setSavingDoc(true);
    setSaveError(null);
    try {
      const saved = await api.saveProjectKnowledgeFile(projectId, {
        category: newCategory,
        fileName: newFileName.trim(),
        content: newContent,
        docType: newDocType,
      });
      setCreateOpen(false);
      setNewFileName("");
      setNewContent("");
      await loadKnowledge();
      handleSelectDoc(saved.item.path);
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : "保存 Wiki 文档失败");
    } finally {
      setSavingDoc(false);
    }
  };

  const counts = listing?.counts ?? {
    all: 0,
    design: 0,
    tech: 0,
    art: 0,
    qa: 0,
    general: 0,
  };

  const previewTargetDir =
    newCategory === "general" ? "docs" : `docs/${newCategory}`;
  const previewFileName = newFileName.trim()
    ? /\.(md|json|txt)$/i.test(newFileName.trim())
      ? newFileName.trim()
      : `${newFileName.trim()}.md`
    : "new-doc.md";

  const renderDocRow = (
    item: ProjectKnowledgeItem,
    isMutedHistorical: boolean,
  ) => {
    const selected = activeItem?.path === item.path && !createOpen;
    const status = resolveWikiDocStatus(item);
    const statusMeta = DOC_STATUS_META[status];
    const openAnnCount =
      annotationCountsMap[makeAnnotationCountKey("document", item.path)]
        ?.openCount ?? 0;
    const contextSelected = selectedCardId === `kb:${item.path}`;
    return (
      <button
        key={item.path}
        type="button"
        data-testid="kb-doc-item"
        data-path={item.path}
        data-selected={selected ? "true" : "false"}
        data-card-selected={contextSelected ? "true" : "false"}
        aria-current={selected ? "page" : undefined}
        onClick={() => handleSelectDoc(item.path)}
        onContextMenu={(e) => handleOpenWikiDocItemContextMenu(e, item)}
        className={`gs-wiki-doc-row gs-no-press w-full min-w-0 max-w-full rounded-lg pl-3 pr-2.5 py-2.5 sm:py-2 text-left flex flex-col items-stretch overflow-hidden gap-1 ${
          isMutedHistorical && !selected ? "opacity-75 hover:opacity-100" : ""
        } ${contextSelected ? "gs-quote-card-selected" : ""}`}
      >
        <div className="flex w-full items-center justify-between gap-2 min-w-0">
          <span className="inline-flex flex-1 items-center gap-2 min-w-0 overflow-hidden text-[13px] leading-[1.35]">
            {renderKindIcon(item.kind)}
            <span
              title={item.title}
              className={`min-w-0 flex-1 truncate ${
                selected ? "font-semibold" : "font-medium"
              }`}
            >
              {item.title}
            </span>
          </span>
          {status !== "canonical" && (
            <span
              className={`${statusMeta.badgeClass} gs-badge-clamp shrink-0 max-w-[84px] px-1.5 py-0 text-[10px]`}
            >
              {statusMeta.shortLabel}
            </span>
          )}
        </div>
        <div className="flex w-full items-center justify-between gap-2 text-[11px] gs-text-muted pl-[22px] min-w-0">
          <span
            title={item.path}
            className="min-w-0 flex-1 truncate font-mono text-[10.5px] opacity-85"
          >
            {item.path}
          </span>
          <span className="inline-flex items-center gap-1.5 shrink-0 max-w-[48%] min-w-0 overflow-hidden tabular-nums text-[10.5px]">
            <span className="shrink-0">{CATEGORY_SHORT_MAP[item.category]}</span>
            <span aria-hidden="true" className="opacity-45 shrink-0">
              ·
            </span>
            <span
              title={
                item.producedByRole
                  ? `${item.producedByRole}产出`
                  : formatDateTime(item.updatedAt)
              }
              className="min-w-0 truncate"
            >
              {item.producedByRole
                ? `${item.producedByRole}产出`
                : formatDateTime(item.updatedAt)}
            </span>
            {openAnnCount > 0 && (
              <span
                title="待处理批注"
                className="gs-status-text-warning shrink-0"
              >
                · {openAnnCount} 批注
              </span>
            )}
          </span>
        </div>
      </button>
    );
  };

  const isLgDesktop = useIsLgDesktop();
  const canAnnotateActiveDoc = Boolean(
    activeItem && !createOpen && !structurePanelOpen,
  );
  const activeWikiAnnotationTarget = useMemo(
    () =>
      canAnnotateActiveDoc && activeItem
        ? {
            targetKind: "document" as const,
            targetKey: activeItem.path,
            targetTitle: activeItem.title,
            sourceTaskId: activeItem.producedByJobId ?? null,
          }
        : null,
    [canAnnotateActiveDoc, activeItem],
  );
  const annotationsController = useTargetReportAnnotations({
    projectId,
    target: activeWikiAnnotationTarget,
    refreshTrigger: dispatchVersion,
    onCountsChanged: () => void loadAnnotationCounts(),
  });

  const activeDocCounts = activeItem
    ? annotationCountsMap[makeAnnotationCountKey("document", activeItem.path)]
    : undefined;
  const activeDocOpenAnnotationCount =
    annotationsController.annotations.length > 0
      ? annotationsController.annotations.filter((a) => a.status === "open")
          .length
      : (activeDocCounts?.openCount ?? 0);
  const activeDocTotalAnnotationCount =
    annotationsController.annotations.length > 0
      ? annotationsController.annotations.length
      : (activeDocCounts?.totalCount ?? 0);

  const wikiToggleButtonLabel =
    activeDocOpenAnnotationCount > 0
      ? `批注转任务 (${activeDocOpenAnnotationCount})`
      : activeDocTotalAnnotationCount > 0
        ? `批注 (${activeDocTotalAnnotationCount})`
        : "批注转任务";

  const showLeftAnnotationsDrawer =
    annotationsOpen && Boolean(activeWikiAnnotationTarget);

  useBackOverlay(
    showLeftAnnotationsDrawer && !isLgDesktop,
    () => {
      setAnnotationsOpen(false);
      setDrawerFocusAnnotationId(null);
    },
    "wiki-annotations",
  );

  const stageWikiQuote = (quote: ChatQuote) => {
    stageQuoteToProjectChat?.(projectId, quote, { navigateToChat: true });
  };

  const handleOpenWikiDocItemContextMenu = (
    e: ReactMouseEvent<HTMLElement>,
    item: ProjectKnowledgeItem,
  ) => {
    if (isEditableEventTarget(e.target)) return;
    e.preventDefault();
    e.stopPropagation();
    const docTitle = item.title || item.name || item.path;
    const items: QuoteContextMenuItem[] = [
      {
        id: "quote",
        label: "引用此文档到总控对话",
        icon: "quote",
        onSelect: () =>
          stageWikiQuote(
            buildWikiDocCardQuote({
              path: item.path,
              title: docTitle,
              excerpt: item.excerpt,
              projectId,
              isProcessArtifact: false,
              sourceTaskId: item.producedByJobId ?? null,
            }),
          ),
      },
      {
        id: "copy",
        label: "复制文档路径",
        icon: "copy",
        dividerBefore: true,
        onSelect: () => void copyTextSafely(item.path),
      },
    ];
    openContextMenu(e.clientX, e.clientY, items, {
      cardId: `kb:${item.path}`,
      headerLabel: "Wiki 文档",
    });
  };

  const handleOpenWikiArticleContextMenu = (
    e: ReactMouseEvent<HTMLElement>,
  ) => {
    if (!activeItem || createOpen || structurePanelOpen) return;
    if (isEditableEventTarget(e.target)) return;
    const sel = typeof window !== "undefined" ? window.getSelection() : null;
    if (sel && !sel.isCollapsed && sel.toString().trim().length >= 2) {
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    const docTitle = activeItem.title || activeItem.name || activeItem.path;
    const hasTextContent =
      (activeItem.kind === "markdown" ||
        activeItem.kind === "text" ||
        activeItem.kind === "json") &&
      Boolean(fileContent);
    const items: QuoteContextMenuItem[] = [
      {
        id: "quote",
        label: "引用此文档到总控对话",
        icon: "quote",
        onSelect: () =>
          stageWikiQuote(
            buildWikiDocCardQuote({
              path: activeItem.path,
              title: docTitle,
              excerpt: hasTextContent ? fileContent : activeItem.excerpt,
              projectId,
              isProcessArtifact: false,
              sourceTaskId: activeItem.producedByJobId ?? null,
            }),
          ),
      },
      {
        id: "copy",
        label: hasTextContent ? "复制文档正文" : "复制文档路径",
        icon: "copy",
        dividerBefore: true,
        onSelect: () =>
          void copyTextSafely(
            hasTextContent ? (fileContent ?? activeItem.path) : activeItem.path,
          ),
      },
    ];
    openContextMenu(e.clientX, e.clientY, items, {
      headerLabel: `Wiki · ${docTitle}`,
    });
  };

  const handleRequestConvertInDrawer = (annotationId: string) => {
    setDrawerFocusAnnotationId(annotationId);
    setAnnotationsOpen(true);
  };

  const handleLocateWikiAnnotation = (ann: ReportAnnotation) => {
    const container = articleRef.current ?? readerContainerRef.current;
    if (!container) return;

    let scrolled = false;
    if (ann.anchor.quoteText) {
      const range = findQuoteRangeInContainer(container, ann.anchor);
      if (range) {
        const el =
          range.startContainer.nodeType === Node.ELEMENT_NODE
            ? (range.startContainer as HTMLElement)
            : range.startContainer.parentElement;
        if (el) {
          el.scrollIntoView?.({ behavior: "smooth", block: "center" });
          scrolled = true;
        }
      }
    }
    if (!scrolled && ann.anchor.sectionKey) {
      const secEl = findSectionElement(container, ann.anchor.sectionKey);
      if (secEl) {
        secEl.scrollIntoView?.({ behavior: "smooth", block: "center" });
        scrolled = true;
      }
    }
    if (!scrolled && ann.anchor.sectionLabel) {
      const headings = Array.from(container.querySelectorAll("h1, h2, h3, h4"));
      const matchedHeading = headings.find(
        (h) => h.textContent?.trim() === ann.anchor.sectionLabel?.trim(),
      );
      matchedHeading?.scrollIntoView?.({ behavior: "smooth", block: "center" });
    }

    setFlashedAnnotationId(ann.id);
    setTimeout(() => {
      setFlashedAnnotationId((cur) => (cur === ann.id ? null : cur));
    }, 1600);
  };

  return (
    <div
      data-testid="project-knowledge-base-view"
      data-mobile-pane={mobilePane}
      className="gs-split-view gs-split-pane gs-v2-wiki-view flex flex-1 min-h-0 flex-col w-full overflow-hidden"
    >
      {/* Desktop (>=1024) 48px Multica PageHeader */}
      <header
        data-testid="wiki-page-header"
        className="gs-v2-page-header gs-v2-rw-page-header hidden lg:flex"
      >
        <div className="gs-v2-rw-crumb">
          <span title={projectName} className="min-w-0 max-w-[200px] truncate">
            {projectName}
          </span>
          <span aria-hidden="true" className="gs-v2-rw-crumb-sep">
            /
          </span>
          <span className="gs-v2-rw-crumb-title">Wiki 文档</span>
        </div>

        <div ref={governanceMenuRef} className="relative flex shrink-0 items-center gap-1.5">
          {hasSyncedLedgers && (
            <span
              data-testid="wiki-ledgers-sync-chip"
              className="gs-v2-rw-status-chip gs-v2-rw-status-chip-ok"
            >
              三账本已同步
            </span>
          )}
          <div className="relative">
            <button
              type="button"
              data-testid="wiki-governance-menu-trigger"
              aria-haspopup="menu"
              aria-expanded={governanceMenuOpen}
              data-active={
                governanceMenuOpen || structurePanelOpen || governanceOpen
                  ? "true"
                  : "false"
              }
              title="Wiki 治理、结构合规体检与账本刷新"
              onClick={() => setGovernanceMenuOpen((v) => !v)}
              className="gs-v2-rw-header-icon-btn relative"
            >
              <StudioIcon name="shield-check" size="xs" />
              {((listing?.governance?.excludedCount ?? 0) > 0 ||
                (structureAudit && structureAudit.complianceScore < 80)) && (
                <span aria-hidden="true" className="gs-v2-rw-dot-warn" />
              )}
            </button>
            {governanceMenuOpen && (
              <div
                data-testid="wiki-governance-menu-popover"
                role="menu"
                className="gs-v2-rw-popover gs-ring-hairline-menu gs-squircle absolute right-0 top-9 z-40 w-60 max-w-full rounded-xl p-1.5 text-xs space-y-0.5"
              >
                <button
                  type="button"
                  role="menuitem"
                  data-testid="wiki-structure-health-trigger"
                  data-active={structurePanelOpen ? "true" : "false"}
                  onClick={() => {
                    setGovernanceMenuOpen(false);
                    setCreateOpen(false);
                    setStructurePanelOpen((v) => {
                      const next = !v;
                      if (next) setMobilePane("reader");
                      return next;
                    });
                  }}
                  className="gs-nav-item flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left transition"
                >
                  <span className="inline-flex items-center gap-2">
                    <StudioIcon name="shield-check" size="xs" tone="muted" />
                    <span>结构合规体检</span>
                  </span>
                  {structureAudit && (
                    <span className="font-mono text-[10.5px] gs-text-muted tabular-nums">
                      {structureAudit.complianceScore} 分
                    </span>
                  )}
                </button>

                <button
                  type="button"
                  role="menuitem"
                  data-testid="kb-refresh-ledgers-button"
                  disabled={refreshingLedgers}
                  onClick={() => {
                    setGovernanceMenuOpen(false);
                    void handleRefreshLedgers();
                  }}
                  className="gs-nav-item flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left transition disabled:opacity-50"
                >
                  <span className="inline-flex items-center gap-2">
                    <StudioIcon name="refresh" size="xs" spin={refreshingLedgers} />
                    <span>{refreshingLedgers ? "刷新账本中…" : "0-Token 刷新三账本"}</span>
                  </span>
                </button>

                {listing?.governance && listing.governance.excludedCount > 0 && (
                  <>
                    <div className="my-1 border-t border-[var(--gs-hairline)]" />
                    <button
                      type="button"
                      role="menuitem"
                      data-testid="wiki-governance-toggle"
                      aria-expanded={governanceOpen}
                      onClick={() => {
                        setGovernanceMenuOpen(false);
                        setGovernanceOpen((v) => !v);
                      }}
                      className="gs-nav-item flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left transition"
                    >
                      <span className="inline-flex items-center gap-2">
                        <StudioIcon name="archive" size="xs" tone="muted" />
                        <span>{governanceOpen ? "收起治理审计" : "治理审计（已隔离）"}</span>
                      </span>
                      <span className="gs-badge gs-badge-neutral px-1.5 py-0 text-[10px] tabular-nums">
                        {listing.governance.excludedCount}
                      </span>
                    </button>
                  </>
                )}
              </div>
            )}
          </div>
          <button
            type="button"
            aria-label="刷新 Wiki"
            title="刷新 Wiki 目录"
            onClick={() => void loadKnowledge({ showLoading: true })}
            className="gs-v2-rw-header-icon-btn"
          >
            <StudioIcon name="refresh" size="xs" spin={loadingList} />
          </button>
          <button
            type="button"
            data-testid="kb-new-doc-button"
            onClick={() => {
              setStructurePanelOpen(false);
              setCreateOpen((v) => {
                const next = !v;
                if (next) {
                  setMobilePane("reader");
                }
                return next;
              });
            }}
            className="gs-v2-rw-header-btn-primary"
          >
            <StudioIcon name="plus" size="xs" />
            <span>新建</span>
          </button>
        </div>
      </header>

      <div
        data-testid="wiki-v3-layout"
        className="gs-split-layout gs-split-pane flex flex-1 min-h-0 min-w-0 flex-col lg:flex-row w-full overflow-hidden"
      >
      {/* 左侧 Wiki 目录与多维筛选栏（需要转任务时从此处按需划出批注栏） */}
      <aside
        className={`gs-wiki-sidebar gs-split-aside gs-v2-wiki-aside relative w-full lg:w-[320px] min-w-0 min-h-0 overflow-hidden overflow-x-hidden shrink-0 flex-col border-b lg:border-b-0 ${
          mobilePane === "reader" ? "hidden lg:flex" : "flex flex-1 lg:flex-none"
        }`}
      >
        <div className="gs-wiki-header gs-v2-rw-aside-header px-3 pt-2.5 pb-2.5 lg:px-3.5 lg:pt-3 lg:pb-2.5 border-b flex flex-col gap-2 lg:gap-2.5 min-w-0">
          {/* 1. 目录小标题与篇数统计（主操作已收口至上方 48px PageHeader） */}
          <div className="hidden lg:flex items-center justify-between gap-2 min-w-0">
            <div className="flex items-center gap-1.5 min-w-0">
              <h1 className="shrink-0 text-[12px] font-semibold tracking-tight text-[var(--muted-foreground,var(--gs-text-muted))]">
                Wiki
              </h1>
              <StudioHelpTip
                testId="wiki-admission-help"
                title={UI_HELP_COPY.wikiAdmission.title}
                content={UI_HELP_COPY.wikiAdmission.body}
              />
            </div>
            <span className="min-w-0 text-[11px] text-[var(--faint-foreground,var(--gs-text-subtle))] tabular-nums truncate">
              {canonicalCount === counts.all
                ? `共 ${counts.all} 篇`
                : `现行 ${canonicalCount} / 共 ${counts.all}`}
            </span>
          </div>

          {/* 2. Raycast 风格命令搜索栏（移动端同排收纳筛选切换与治理/新建溢出菜单） */}
          <div className="flex items-center gap-1.5 min-w-0">
            <div className="gs-wiki-search-shell relative flex flex-1 min-w-0 items-center rounded-lg">
              <StudioIcon name="search" size="sm" tone="muted" className="pointer-events-none absolute left-2.5" />
              <input
                ref={searchInputRef}
                type="text"
                data-testid="kb-search-input"
                value={filters.query}
                onChange={(e) => updateFilter("query", e.target.value)}
                placeholder="搜索标题、路径或正文摘要…"
                className="w-full bg-transparent pl-8 pr-8 py-2 sm:py-1.5 text-base sm:text-[12px] text-[var(--gs-text)] placeholder:text-[var(--gs-text-muted)] focus:outline-none"
              />
              {filters.query ? (
                <button
                  type="button"
                  aria-label="清空搜索词"
                  onClick={() => updateFilter("query", "")}
                  className="gs-icon-btn absolute right-1.5 inline-flex h-5 w-5 items-center justify-center rounded gs-text-muted hover:text-[var(--gs-text)]"
                >
                  <StudioIcon name="close" size="xs" />
                </button>
              ) : (
                <kbd
                  aria-hidden="true"
                  className="pointer-events-none absolute right-2 hidden sm:inline-flex h-4 min-w-4 items-center justify-center rounded border border-[var(--gs-border)] px-1 font-mono text-[10px] gs-text-muted"
                >
                  /
                </kbd>
              )}
            </div>

            <button
              type="button"
              data-testid="wiki-mobile-filters-toggle"
              aria-label="展开筛选与排序"
              aria-expanded={filtersOpen}
              onClick={() => setFiltersOpen((v) => !v)}
              className={`lg:hidden gs-icon-btn gs-btn-ghost relative inline-flex h-8 shrink-0 items-center gap-1 rounded-lg border px-2 text-[11px] font-medium ${
                filtersOpen || advancedFilterCount > 0 || !canonicalOnly
                  ? "border-[var(--gs-border-strong)] bg-[var(--gs-surface-hover)] text-[var(--gs-text)]"
                  : ""
              }`}
            >
              <StudioIcon name="sliders" size="xs" />
              {(advancedFilterCount + (!canonicalOnly ? 1 : 0)) > 0 && (
                <span className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-[var(--gs-accent)] px-1 text-[9.5px] font-semibold text-[var(--gs-accent-fg)] tabular-nums">
                  {advancedFilterCount + (!canonicalOnly ? 1 : 0)}
                </span>
              )}
            </button>

            <div className="lg:hidden shrink-0">
              <MobileActionOverflowMenu
                testId="wiki-mobile-list-more-actions"
                ariaLabel="Wiki 列表操作"
                items={[
                  {
                    id: "new-doc",
                    label: "新建文档",
                    icon: "plus",
                    onClick: () => {
                      setStructurePanelOpen(false);
                      setCreateOpen(true);
                      setMobilePane("reader");
                    },
                  },
                  {
                    id: "structure-health",
                    label: structureAudit
                      ? `结构合规体检 (${structureAudit.complianceScore} 分)`
                      : "结构合规体检",
                    icon: "shield-check",
                    onClick: () => {
                      setCreateOpen(false);
                      setStructurePanelOpen(true);
                      setMobilePane("reader");
                    },
                  },
                  {
                    id: "refresh-ledgers",
                    label: refreshingLedgers
                      ? "刷新账本中…"
                      : "0-Token 刷新三账本",
                    icon: "refresh",
                    disabled: refreshingLedgers,
                    onClick: () => void handleRefreshLedgers(),
                  },
                  ...(listing?.governance && listing.governance.excludedCount > 0
                    ? [
                        {
                          id: "governance-audit",
                          label: governanceOpen
                            ? "收起治理审计"
                            : `治理审计 (${listing.governance.excludedCount})`,
                          icon: "archive" as const,
                          onClick: () => setGovernanceOpen((v) => !v),
                        },
                      ]
                    : []),
                  {
                    id: "refresh-list",
                    label: "刷新目录",
                    icon: "refresh",
                    dividerBefore: true,
                    onClick: () => void loadKnowledge(),
                  },
                ]}
              />
            </div>
          </div>

          {/* 3. 核心三账本单行快捷条（治理维护动作已统一收口至右上角治理菜单） */}
          <div
            data-testid="kb-ledgers-strip"
            className="gs-wiki-ledger-bar flex items-center gap-1 rounded-lg px-2 py-1"
          >
            {resolvedCoreLedgers.map((ledger) => {
              const isSelected =
                activeItem?.path === ledger.docPath && !createOpen;
              return (
                <button
                  key={ledger.docPath}
                  type="button"
                  data-active={isSelected ? "true" : "false"}
                  onClick={() => handleSelectDoc(ledger.docPath)}
                  className="gs-wiki-pill inline-flex flex-1 min-w-0 overflow-hidden items-center justify-center gap-1 rounded-md px-1.5 py-0.5 text-[10.5px] font-medium"
                >
                  {renderLedgerIcon(ledger.icon)}
                  <span className="truncate">{ledger.label}</span>
                </button>
              );
            })}
            <span className="hidden lg:inline-flex">
              <StudioHelpTip
                testId="wiki-ledgers-help"
                title={UI_HELP_COPY.threeLedgers.title}
                content={UI_HELP_COPY.threeLedgers.body}
                className="ml-0.5"
              />
            </span>
          </div>

          {/* 按需展开的 Wiki 准入边界治理审计面板（默认收起，不占常规目录高度） */}
          {governanceOpen && listing?.governance && listing.governance.excludedCount > 0 && (
            <EmbeddedScrollRegion
              axes="vertical"
              maxHeightClassName="max-h-56"
              viewportRef={govScrollRef}
              viewportTestId="wiki-governance-panel"
              ariaLabel="Wiki 准入治理列表"
              className="rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface)] min-w-0"
              viewportClassName="p-2 flex flex-col gap-1.5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 px-1 pb-1 border-b border-[var(--gs-wiki-hairline)] min-w-0">
                <span className="min-w-0 text-[10.5px] gs-text-muted break-words">
                  已隔离 {listing.governance.excludedCount} 份过程产物（可提权纳入 Wiki）
                </span>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    data-testid="wiki-goto-task-reports"
                    onClick={() =>
                      openProjectView?.(projectId, "reports", {
                        navigationMode: "drill",
                      })
                    }
                    className="gs-wiki-pill rounded-md px-1.5 py-0.5 text-[10px] font-medium"
                  >
                    任务报告 ↗
                  </button>
                  <button
                    type="button"
                    aria-label="收起治理审计"
                    onClick={() => setGovernanceOpen(false)}
                    className="gs-icon-btn rounded p-0.5 gs-text-muted hover:text-[var(--gs-text)]"
                  >
                    <StudioIcon name="close" size="xs" />
                  </button>
                </div>
              </div>
              {listing.governance.excludedItems.map((ex) => (
                <div
                  key={ex.path}
                  className="flex items-center justify-between gap-2 rounded-md px-1.5 py-1.5 hover:bg-[var(--gs-surface-subtle)]"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span title={ex.title} className="truncate text-[11.5px] font-medium text-[var(--gs-text)]">
                        {ex.title}
                      </span>
                      <span className="gs-badge gs-badge-neutral shrink-0 px-1.5 py-0 text-[9.5px]">
                        {EXCLUSION_REASON_LABEL_MAP[ex.exclusionReason]}
                      </span>
                    </div>
                    <div title={ex.path} className="truncate font-mono text-[10px] gs-text-muted">
                      {ex.path}
                    </div>
                  </div>
                  {ex.kind === "markdown" && (
                    <button
                      type="button"
                      data-testid="wiki-promote-doc-btn"
                      disabled={updatingAdmissionPath === ex.path}
                      onClick={() =>
                        void handleUpdateDocAdmission(ex.path, true)
                      }
                      className="gs-btn-ghost shrink-0 rounded-md border px-2 py-0.5 text-[10px] font-medium disabled:opacity-50"
                    >
                      {updatingAdmissionPath === ex.path
                        ? "处理中…"
                        : "纳入 Wiki"}
                    </button>
                  )}
                </div>
              ))}
            </EmbeddedScrollRegion>
          )}

          {/* 4. Notion 风格领域分段筛选轨道（移动端单行横滑，桌面 3 列网格） */}
          <div
            role="tablist"
            aria-label="Wiki 领域分类筛选"
            className="gs-wiki-category-tray flex flex-nowrap overflow-x-auto gs-mobile-pill-rail lg:grid lg:grid-cols-3 gap-1 rounded-xl"
          >
            {CATEGORY_TABS.map((tab) => {
              const active = filters.category === tab.key;
              return (
                <button
                  key={tab.key}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  data-testid={`kb-filter-${tab.key}`}
                  data-active={active ? "true" : "false"}
                  onClick={() => updateFilter("category", tab.key)}
                  className="gs-wiki-category-tab inline-flex shrink-0 lg:shrink min-w-0 overflow-hidden items-center justify-between gap-1 rounded-lg px-2.5 lg:px-1.5 py-1.5 lg:py-1 text-[11.5px] font-medium"
                >
                  <span className="min-w-0 truncate">{tab.label}</span>
                  <span className="gs-wiki-count-badge shrink-0">{counts[tab.key]}</span>
                </button>
              );
            })}
          </div>

          {/* 5. 现行切换 + 高阶筛选 + 排序工具行（移动端随筛选按钮按需展开） */}
          <div
            className={`${
              filtersOpen ? "flex" : "hidden lg:flex"
            } flex-wrap items-center justify-between gap-1.5 min-w-0`}
          >
            <button
              type="button"
              role="switch"
              aria-checked={canonicalOnly}
              data-testid="kb-canonical-only-toggle"
              data-active={canonicalOnly ? "true" : "false"}
              onClick={handleToggleCanonicalOnly}
              className={`gs-wiki-pill shrink-0 whitespace-nowrap inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11px] font-medium ${
                canonicalOnly ? "gs-wiki-pill-accent" : ""
              }`}
            >
              <StudioIcon
                name="check-circle"
                size="xs"
                tone={canonicalOnly ? "on-accent" : "muted"}
              />
              <span>仅看现行</span>
            </button>

            <div className="flex items-center gap-1.5 min-w-0 max-w-full">
              <button
                type="button"
                data-testid="wiki-filters-toggle"
                aria-expanded={filtersOpen}
                data-active={
                  filtersOpen || advancedFilterCount > 0 ? "true" : "false"
                }
                onClick={() => setFiltersOpen((v) => !v)}
                className="gs-wiki-pill inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium shrink-0 whitespace-nowrap"
              >
                <StudioIcon name="sliders" size="xs" />
                <span>筛选</span>
                {advancedFilterCount > 0 && (
                  <span className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-[var(--gs-accent)] px-1 text-[9.5px] font-semibold text-[var(--gs-accent-fg)] tabular-nums">
                    {advancedFilterCount}
                  </span>
                )}
              </button>

              <StudioSelect
                ariaLabel="Wiki 文档排序"
                testId="wiki-sort-select"
                size="sm"
                leadingIcon="arrow-up-down"
                value={filters.sortBy}
                onChange={(next) =>
                  updateFilter("sortBy", next as KnowledgeSortBy)
                }
                className="min-w-0 max-w-[168px] flex-1"
                options={SORT_OPTIONS.map((opt) => ({
                  value: opt.key,
                  label: opt.label,
                }))}
              />
            </div>
          </div>

          {/* 6. 折叠高阶筛选面板（状态细分 / 目录来源 / 文件类型，附计数） */}
          <div
            className="gs-collapse"
            data-open={filtersOpen ? "true" : "false"}
          >
            <div className="gs-collapse-inner">
              <div className="rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface)] p-3 flex flex-col gap-3">
                <div className="flex flex-col gap-1.5">
                  <div className="gs-section-label">生命周期状态</div>
                  <div className="flex flex-wrap gap-1">
                    {STATUS_FILTER_OPTIONS.map((opt) => {
                      const active = filters.status === opt.key;
                      const count = statusOptionCounts?.[opt.key];
                      return (
                        <button
                          key={opt.key}
                          type="button"
                          data-testid={`wiki-status-${opt.key}`}
                          data-active={active ? "true" : "false"}
                          onClick={() => updateFilter("status", opt.key)}
                          className="gs-wiki-pill inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[10.5px] font-medium"
                        >
                          <span>{opt.label}</span>
                          {typeof count === "number" && opt.key !== "all" && (
                            <span className="tabular-nums opacity-65 text-[9.5px]">
                              {count}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="flex flex-col gap-1.5">
                  <div className="gs-section-label">目录来源</div>
                  <div className="flex flex-wrap gap-1">
                    {SOURCE_FILTER_OPTIONS.map((opt) => {
                      const active = filters.source === opt.key;
                      const count =
                        opt.key === "all"
                          ? undefined
                          : listing?.sourceCounts?.[opt.key];
                      return (
                        <button
                          key={opt.key}
                          type="button"
                          data-testid={`wiki-source-${opt.key}`}
                          data-active={active ? "true" : "false"}
                          onClick={() => updateFilter("source", opt.key)}
                          className="gs-wiki-pill inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[10.5px] font-medium"
                        >
                          <span>{opt.label}</span>
                          {typeof count === "number" && (
                            <span className="tabular-nums opacity-65 text-[9.5px]">
                              {count}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="flex flex-col gap-1.5">
                  <div className="gs-section-label">文件类型</div>
                  <div className="flex flex-wrap gap-1">
                    {KIND_FILTER_OPTIONS.map((opt) => {
                      const active = filters.kind === opt.key;
                      const count =
                        opt.key === "all"
                          ? undefined
                          : listing?.kindCounts?.[opt.key];
                      return (
                        <button
                          key={opt.key}
                          type="button"
                          data-testid={`wiki-kind-${opt.key}`}
                          data-active={active ? "true" : "false"}
                          onClick={() => updateFilter("kind", opt.key)}
                          className="gs-wiki-pill inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[10.5px] font-medium"
                        >
                          <span>{opt.label}</span>
                          {typeof count === "number" && (
                            <span className="tabular-nums opacity-65 text-[9.5px]">
                              {count}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* 7. 已激活筛选 Chip 摘要条（一目了然的持久化反馈 + 单项移除 / 一键清空） */}
          {filtersActive && (
            <div
              data-testid="wiki-active-filters-bar"
              className="rounded-lg bg-[var(--gs-surface-subtle)] border border-[var(--gs-border)] px-2.5 py-2 flex flex-col gap-1.5"
            >
              <div className="flex items-center justify-between gap-2 text-[11px] min-w-0">
                <span className="inline-flex flex-1 min-w-0 overflow-hidden items-center gap-1.5 gs-text-secondary tabular-nums">
                  <StudioIcon name="filter" size="xs" tone="muted" className="shrink-0" />
                  <span className="truncate">
                    命中{" "}
                    <strong className="text-[var(--gs-text)]">
                      {filteredItems.length}
                    </strong>{" "}
                    / {items.length}
                    {activeFilterCount > 0 ? ` · ${activeFilterCount} 项筛选` : ""}
                  </span>
                </span>
                <button
                  type="button"
                  data-testid="wiki-clear-filters"
                  onClick={resetFilters}
                  className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10.5px] font-medium text-[var(--gs-text)] hover:bg-[var(--gs-surface-hover)] shrink-0"
                >
                  <StudioIcon name="retry" size="xs" />
                  <span>清空筛选</span>
                </button>
              </div>
              {activeFilterChips.length > 0 && (
                <div className="flex flex-wrap gap-1">
                  {activeFilterChips.map((chip) => (
                    <button
                      key={chip.id}
                      type="button"
                      data-testid={`wiki-active-chip-${chip.id}`}
                      onClick={() => patchFilters(chip.resetPatch)}
                      title={`移除「${chip.label}: ${chip.valueLabel}」筛选`}
                      className="gs-wiki-active-chip max-w-full min-w-0 overflow-hidden"
                    >
                      <span className="gs-text-muted shrink-0">{chip.label}</span>
                      <span className="font-medium min-w-0 max-w-[110px] truncate">
                        {chip.valueLabel}
                      </span>
                      <StudioIcon name="close" size="xs" tone="muted" className="shrink-0" />
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {/* 文档分区列表 */}
        <div
          ref={listScrollRef}
          className="flex-1 min-w-0 overflow-y-auto overflow-x-hidden overscroll-contain gs-scroll-pane gs-scroll-feather px-2.5 py-3 flex flex-col gap-4"
        >
          {listError && (
            <ErrorState
              size="sm"
              title="Wiki 文档加载失败"
              message={listError}
              onRetry={() => void loadKnowledge({ showLoading: true })}
              testId="wiki-error-state"
            />
          )}

          {loadingList && items.length === 0 ? (
            <div
              data-testid="wiki-loading-skeleton"
              className="flex flex-col gap-2 px-1 py-1"
              aria-label="正在扫描项目 Wiki"
            >
              {[0, 1, 2, 3, 4].map((idx) => (
                <div
                  key={idx}
                  className="rounded-lg border border-[var(--gs-border-subtle)] px-3 py-2.5 flex flex-col gap-2"
                >
                  <div className="flex items-center gap-2">
                    <div className="gs-wiki-skeleton h-3.5 w-3.5 shrink-0" />
                    <div
                      className="gs-wiki-skeleton h-3.5"
                      style={{ width: `${56 + ((idx * 13) % 30)}%` }}
                    />
                  </div>
                  <div className="flex items-center justify-between pl-5">
                    <div
                      className="gs-wiki-skeleton h-2.5"
                      style={{ width: `${42 + ((idx * 11) % 28)}%` }}
                    />
                    <div className="gs-wiki-skeleton h-2.5 w-12" />
                  </div>
                </div>
              ))}
            </div>
          ) : filteredItems.length === 0 ? (
            <div data-testid="wiki-empty-state" className="px-2 py-6">
              <EmptyState
                icon="folder-open"
                title={items.length === 0 ? "项目 Wiki 暂无文档" : "没有匹配当前条件的文档"}
                description={
                  items.length === 0
                    ? "点击「新建」沉淀规范，或等待执行 Agent 自动写入 docs/。"
                    : "当前筛选条件已锁定保留，可移除单项标签或一键清空全部筛选。"
                }
                primaryAction={
                  filtersActive
                    ? { label: "清空全部筛选", onClick: resetFilters }
                    : undefined
                }
              />
            </div>
          ) : (
            <>
              {activeDocs.length > 0 && (
                <section
                  data-testid="wiki-section-active"
                  className="flex flex-col gap-1 min-w-0"
                >
                  <div className="gs-wiki-section-header min-w-0">
                    <span className="inline-flex flex-1 min-w-0 overflow-hidden items-center gap-1.5 gs-section-label">
                      <span className="truncate">现行基线与草案</span>
                    </span>
                    <span className="gs-wiki-count-badge">
                      {activeDocs.length}
                    </span>
                  </div>
                  <div className="gs-wiki-doc-list">
                    {activeDocs.map((item) => renderDocRow(item, false))}
                  </div>
                </section>
              )}

              {historicalDocs.length > 0 && (
                <section
                  data-testid="wiki-section-historical"
                  className={`flex flex-col gap-1 min-w-0 ${
                    activeDocs.length > 0
                      ? "pt-3 border-t border-[var(--gs-wiki-hairline)]"
                      : ""
                  }`}
                >
                  <div className="gs-wiki-section-header min-w-0">
                    <span className="inline-flex flex-1 min-w-0 overflow-hidden items-center gap-1.5 gs-section-label">
                      <span className="truncate">历史参考 · 已替代 / 归档</span>
                    </span>
                    <span className="gs-wiki-count-badge">
                      {historicalDocs.length}
                    </span>
                  </div>
                  <div className="gs-wiki-doc-list">
                    {historicalDocs.map((item) => renderDocRow(item, true))}
                  </div>
                </section>
              )}
            </>
          )}
        </div>

        {showLeftAnnotationsDrawer &&
          isLgDesktop &&
          activeWikiAnnotationTarget && (
            <div
              data-testid="wiki-annotations-sidebar"
              data-placement="left"
              className="gs-left-annotations-drawer absolute inset-0 z-20 flex flex-col min-h-0 bg-[var(--gs-sidebar)]"
            >
              <ReportAnnotationsPanel
                projectId={projectId}
                targetKind={activeWikiAnnotationTarget.targetKind}
                targetKey={activeWikiAnnotationTarget.targetKey}
                targetTitle={activeWikiAnnotationTarget.targetTitle}
                sourceTaskId={activeWikiAnnotationTarget.sourceTaskId}
                placement="left"
                controller={annotationsController}
                hoveredAnnotationId={hoveredAnnotationId}
                onHoverAnnotation={setHoveredAnnotationId}
                focusAnnotationId={drawerFocusAnnotationId}
                onLocateAnnotation={handleLocateWikiAnnotation}
                onOpenCoordinatorChat={() =>
                  openProjectView?.(projectId, "chat", {
                    navigationMode: "drill",
                  })
                }
                onOpenTaskReport={(tid) => handleOpenTaskReportInRightDock(tid)}
                onOpenWorkerSession={(tid) => handleOpenWorkerSessionInRightDock(tid)}
                onAnnotationsChanged={() => void loadAnnotationCounts()}
                onClose={() => {
                  setAnnotationsOpen(false);
                  setDrawerFocusAnnotationId(null);
                }}
              />
            </div>
          )}
      </aside>

      {/* 右侧 Stripe Docs 风格正文阅读 / 新建文档画布 */}
      <main
        ref={attachReaderRef}
        className={`gs-split-main gs-v2-rw-reader flex-1 min-w-0 min-h-0 flex-col overflow-y-auto overflow-x-hidden overscroll-contain gs-scroll-pane gs-scroll-feather px-3.5 py-3 sm:px-9 sm:py-7 ${
          mobilePane === "list" ? "hidden lg:flex" : "flex"
        }`}
      >
        <div className="gs-mobile-reader-bar mb-3 flex items-center justify-between gap-2 pb-2.5 border-b lg:hidden">
          <button
            type="button"
            data-testid="wiki-mobile-back-to-list"
            onClick={() => {
              setCreateOpen(false);
              setStructurePanelOpen(false);
              if (typeof exitMobileSubPane === "function") {
                exitMobileSubPane("knowledge");
              } else {
                setMobilePane("list");
              }
            }}
            className="gs-btn-ghost inline-flex h-8 items-center gap-1.5 rounded-xl border px-2.5 text-xs font-medium shrink-0 lg:hidden"
          >
            <StudioIcon name="arrow-left" size="sm" />
            <span>返回目录</span>
          </button>

          {activeItem && !createOpen && !structurePanelOpen ? (
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                data-testid="wiki-mobile-annotations-btn"
                onClick={() => {
                  setDrawerFocusAnnotationId(null);
                  setAnnotationsOpen((v) => !v);
                }}
                className={`${
                  annotationsOpen ? "gs-btn-primary" : "gs-btn-ghost border"
                } inline-flex h-8 items-center gap-1 rounded-xl px-2.5 text-xs font-medium`}
              >
                <StudioIcon name="edit" size="xs" />
                <span>{wikiToggleButtonLabel}</span>
              </button>
              <MobileActionOverflowMenu
                testId="wiki-mobile-more-actions"
                ariaLabel="文档更多操作"
                items={((): MobileOverflowActionItem[] => {
                  const list: MobileOverflowActionItem[] = [
                    {
                      id: "copy-path",
                      label: copiedPath ? "已复制路径" : "复制文档路径",
                      icon: copiedPath ? "check" : "copy",
                      onClick: () => handleCopyPath(activeItem.path),
                    },
                  ];
                  if (activeItem.kind === "markdown" && !activeItem.isLedger) {
                    list.push(
                      {
                        id: "toggle-lifecycle",
                        label: activeIsHistorical ? "恢复为现行基线" : "标记为已替代",
                        icon: "check-circle",
                        disabled: updatingStatus,
                        onClick: () =>
                          void handleToggleDocLifecycle(
                            activeItem,
                            activeIsHistorical ? "canonical" : "superseded",
                          ),
                      },
                      {
                        id: "exclude-wiki",
                        label:
                          updatingAdmissionPath === activeItem.path
                            ? "处理中…"
                            : "移出 Wiki",
                        icon: "archive",
                        disabled: updatingAdmissionPath === activeItem.path,
                        onClick: () =>
                          void handleUpdateDocAdmission(activeItem.path, false),
                      },
                    );
                  }
                  if (activeItem.producedByJobId) {
                    list.push({
                      id: "view-report",
                      label: "查看产出任务报告",
                      icon: "file-text",
                      dividerBefore: true,
                      onClick: () =>
                        handleOpenTaskReportInRightDock(
                          activeItem.producedByJobId!,
                          activeItem.producedByTitle ?? undefined,
                        ),
                    });
                  }
                  return list;
                })()}
              />
            </div>
          ) : null}
        </div>
        <div
          key={
            structurePanelOpen
              ? "structure"
              : createOpen
                ? "create"
                : (activeItem?.path ?? "empty")
          }
          className="gs-view-enter flex-1 min-w-0 flex flex-col"
        >
          {structurePanelOpen ? (
            <ProjectStructureStandardizationPanel
              projectId={projectId}
              projectName={projectName}
              audit={structureAudit}
              loading={loadingStructure}
              onRefresh={loadStructureAudit}
              onApplied={async (nextAudit) => {
                setStructureAudit(nextAudit);
                await loadKnowledge();
              }}
              onClose={() => setStructurePanelOpen(false)}
            />
          ) : createOpen ? (
            <form
              data-testid="kb-create-form"
              onSubmit={handleCreateDoc}
              className="mx-auto w-full max-w-[780px] gs-doc-surface py-2 flex flex-col gap-5"
            >
              <div className="flex items-start justify-between gap-3 border-b border-[var(--gs-wiki-hairline)] pb-4">
                <div className="flex flex-col gap-1">
                  <div className="flex items-center gap-2 text-[15px] font-semibold tracking-tight text-[var(--gs-text-strong)]">
                    <StudioIcon name="sparkles" size="md" tone="muted" />
                    <span>新建 Wiki 文档</span>
                    <StudioHelpTip
                      testId="wiki-create-admission-help"
                      title={UI_HELP_COPY.wikiAdmission.title}
                      content={UI_HELP_COPY.wikiAdmission.body}
                    />
                  </div>
                </div>
                <button
                  type="button"
                  aria-label="关闭新建表单"
                  onClick={() => setCreateOpen(false)}
                  className="gs-icon-btn rounded-lg p-1.5 gs-text-muted"
                >
                  <StudioIcon name="close" size="md" />
                </button>
              </div>

              <div className="grid gap-4 sm:grid-cols-3 text-xs">
                <div className="flex flex-col gap-1.5">
                  <label className="block font-medium text-[var(--gs-text-secondary)]">
                    归档分类
                  </label>
                  <StudioSelect
                    ariaLabel="归档分类"
                    value={newCategory}
                    onChange={(next) =>
                      setNewCategory(next as KnowledgeCategory)
                    }
                    className="w-full"
                    options={[
                      { value: "design", label: "策划案 (docs/design/)" },
                      { value: "tech", label: "架构规范 (docs/tech/)" },
                      { value: "art", label: "美术规范 (docs/art/)" },
                      { value: "qa", label: "验证基线 (docs/qa/)" },
                      { value: "general", label: "核心决策与规范 (docs/)" },
                    ]}
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <label className="block font-medium text-[var(--gs-text-secondary)]">
                    核心知识类型
                  </label>
                  <StudioSelect
                    ariaLabel="核心知识类型"
                    value={newDocType}
                    onChange={(next) =>
                      setNewDocType(next as KnowledgeDocType)
                    }
                    className="w-full"
                    options={DOC_TYPE_OPTIONS.map((opt) => ({
                      value: opt.key,
                      label: opt.label,
                    }))}
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <label className="block font-medium text-[var(--gs-text-secondary)]">
                    文件名 (.md / .json / .txt)
                  </label>
                  <input
                    type="text"
                    data-testid="kb-create-filename"
                    value={newFileName}
                    onChange={(e) => setNewFileName(e.target.value)}
                    placeholder="例如：combat-spec.md"
                    className="gs-input w-full rounded-xl border px-3 py-2 font-mono"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 rounded-xl bg-[var(--gs-surface-subtle)] border border-[var(--gs-border)] px-3 py-2 text-[11px] gs-text-muted min-w-0">
                <StudioIcon name="folder-open" size="sm" className="shrink-0" />
                <span className="shrink-0">落盘路径预览：</span>
                <code className="min-w-0 break-all font-mono text-[var(--gs-text)]">
                  {previewTargetDir}/{previewFileName}
                </code>
              </div>

              <div className="flex flex-col gap-1.5 text-xs">
                <label className="block font-medium text-[var(--gs-text-secondary)]">
                  文档内容
                </label>
                <textarea
                  rows={13}
                  data-testid="kb-create-content"
                  value={newContent}
                  onChange={(e) => setNewContent(e.target.value)}
                  placeholder="# 文档标题&#10;&#10;写下需要让全部 Agent 共享遵循的设计依据、技术方案或美术规范…"
                  className="gs-input w-full rounded-xl border p-3.5 font-mono text-xs leading-relaxed"
                />
              </div>

              {saveError && (
                <div className="gs-callout gs-callout-danger rounded-xl px-3.5 py-2.5 text-xs">
                  {saveError}
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setCreateOpen(false)}
                  className="gs-btn-ghost rounded-xl border px-4 py-2 text-xs font-medium"
                >
                  取消
                </button>
                <button
                  type="submit"
                  data-testid="kb-create-submit"
                  disabled={savingDoc || !newFileName.trim()}
                  className="gs-btn-primary rounded-xl px-4 py-2 text-xs font-semibold disabled:opacity-50"
                >
                  {savingDoc ? "保存中…" : "写入 Wiki"}
                </button>
              </div>
            </form>
          ) : !activeItem ? (
            <div className="mx-auto my-auto max-w-md py-16 text-center flex flex-col items-center gap-3">
              <div className="flex h-12 w-12 items-center justify-center rounded-2xl gs-wiki-paper">
                <StudioIcon name="book-open" size="lg" tone="muted" />
              </div>
              <div className="text-[15px] font-semibold tracking-tight text-[var(--gs-text)]">
                选择左侧 Wiki 文档开始阅读
              </div>
              <p className="text-xs gs-text-muted leading-relaxed">
                固化策划、架构、设计与验收基线均沉淀于此。
              </p>
            </div>
          ) : (
            <article
              ref={articleRef}
              onContextMenu={handleOpenWikiArticleContextMenu}
              className="relative mx-auto w-full max-w-[820px] min-w-0 flex flex-col gap-5 lg:gap-6 pb-10 pr-0 lg:pr-10"
            >
              {/* Stripe Docs 风格文档头部元信息区（移动端标题置顶，桌面保持原序） */}
              <header className="flex flex-col gap-2.5 lg:gap-3 min-w-0 border-b border-[var(--gs-wiki-hairline)] pb-4 lg:pb-5">
                <div className="order-2 lg:order-1 flex flex-wrap items-center justify-between gap-2 min-w-0">
                  <div className="flex items-center gap-2 min-w-0 flex-1 max-w-full text-[11px] lg:text-[11.5px] font-mono gs-text-muted">
                    <span title={activeItem.path} className="min-w-0 truncate">
                      {activeItem.path}
                    </span>
                    <button
                      type="button"
                      data-testid="wiki-copy-path-button"
                      onClick={() => handleCopyPath(activeItem.path)}
                      className="hidden sm:inline-flex gs-icon-btn items-center gap-1 rounded-md px-1.5 py-0.5 text-[10.5px] font-sans shrink-0 hover:bg-[var(--gs-surface-hover)]"
                    >
                      {copiedPath ? (
                        <>
                          <StudioIcon name="check" size="xs" tone="primary" />
                          <span className="text-[var(--gs-text-strong)]">已复制</span>
                        </>
                      ) : (
                        <>
                          <StudioIcon name="copy" size="xs" />
                          <span>复制路径</span>
                        </>
                      )}
                    </button>
                    {activeItemOutsideFilter && (
                      <span
                        data-testid="wiki-outside-filter-badge"
                        className="gs-badge gs-badge-neutral px-2 py-0.5 text-[10px] font-sans"
                      >
                        当前筛选外文档
                      </span>
                    )}
                  </div>

                  <div className="hidden lg:flex items-center gap-2 flex-wrap">
                    <button
                      type="button"
                      data-testid="wiki-doc-annotations-toggle"
                      onClick={() => {
                        setDrawerFocusAnnotationId(null);
                        setAnnotationsOpen((v) => !v);
                      }}
                      className={`${
                        annotationsOpen ? "gs-btn-primary" : "gs-btn-ghost border"
                      } inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-medium`}
                    >
                      <StudioIcon name="edit" size="xs" />
                      <span>{wikiToggleButtonLabel}</span>
                    </button>
                    {activeItem.kind === "markdown" && !activeItem.isLedger && (
                      <>
                        <button
                          type="button"
                          data-testid="kb-toggle-status-button"
                          disabled={updatingStatus}
                          onClick={() =>
                            void handleToggleDocLifecycle(
                              activeItem,
                              activeIsHistorical ? "canonical" : "superseded",
                            )
                          }
                          className="gs-btn-ghost rounded-lg border px-2.5 py-1 text-[11px] font-medium disabled:opacity-50"
                        >
                          {activeIsHistorical ? "恢复为现行基线" : "标记为已替代"}
                        </button>
                        <button
                          type="button"
                          data-testid="kb-exclude-from-wiki-button"
                          disabled={updatingAdmissionPath === activeItem.path}
                          title="将此文档移出核心 Wiki，归类为任务/过程产物"
                          onClick={() =>
                            void handleUpdateDocAdmission(activeItem.path, false)
                          }
                          className="gs-btn-ghost rounded-lg border px-2.5 py-1 text-[11px] font-medium disabled:opacity-50"
                        >
                          {updatingAdmissionPath === activeItem.path
                            ? "处理中…"
                            : "移出 Wiki"}
                        </button>
                      </>
                    )}
                    {activeItem.producedByJobId && (
                      <button
                        type="button"
                        data-testid="wiki-open-produced-report-btn"
                        onClick={() =>
                          handleOpenTaskReportInRightDock(
                            activeItem.producedByJobId!,
                            activeItem.producedByTitle ?? undefined,
                          )
                        }
                        className="gs-btn-ghost inline-flex max-w-full min-w-0 items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium"
                      >
                        <span
                          title={`由 ${activeItem.producedByRole} 产出 · 查看任务报告`}
                          className="truncate"
                        >
                          由 {activeItem.producedByRole} 产出 · 查看任务报告
                        </span>
                      </button>
                    )}
                  </div>
                </div>

                <div className="order-1 lg:order-2 flex flex-wrap items-center gap-2 lg:gap-2.5 min-w-0">
                  <h2 className="min-w-0 max-w-full break-words [overflow-wrap:anywhere] text-[18px] lg:text-[22px] leading-[1.3] font-semibold tracking-[-0.02em] text-[var(--gs-text)]">
                    {activeItem.title}
                  </h2>
                  {activeItemStatus && (
                    <span
                      className={`${DOC_STATUS_META[activeItemStatus].badgeClass} px-2 py-0.5 text-[11px]`}
                    >
                      <span>{DOC_STATUS_META[activeItemStatus].label}</span>
                    </span>
                  )}
                  <span className="gs-badge gs-badge-neutral px-2 py-0.5 text-[11px]">
                    {CATEGORY_LABEL_MAP[activeItem.category]}
                  </span>
                  {activeItem.docType &&
                    DOC_TYPE_LABEL_MAP[activeItem.docType] !==
                      CATEGORY_LABEL_MAP[activeItem.category] && (
                      <span className="hidden sm:inline-flex gs-badge gs-badge-neutral px-2 py-0.5 text-[10.5px]">
                        {DOC_TYPE_LABEL_MAP[activeItem.docType]}
                      </span>
                    )}
                  {activeItem.docVersion && (
                    <span className="hidden sm:inline-flex gs-badge gs-badge-neutral px-2 py-0.5 text-[10.5px] font-mono">
                      v{activeItem.docVersion}
                    </span>
                  )}
                </div>

                <div className="order-3 flex flex-wrap items-center gap-x-3 lg:gap-x-4 gap-y-1.5 text-[11.5px] gs-text-muted">
                  {activeItemSource && (
                    <span className="hidden sm:inline-flex items-center gap-1.5">
                      <StudioIcon name="layers" size="xs" />
                      <span>{SOURCE_LABEL_MAP[activeItemSource]}</span>
                    </span>
                  )}
                  <span className="hidden sm:inline-flex items-center gap-1.5">
                    {renderKindIcon(activeItem.kind, "xs")}
                    <span>{KIND_LABEL_MAP[activeItem.kind]}</span>
                  </span>
                  <span className="hidden sm:inline tabular-nums">
                    {formatFileSize(activeItem.sizeBytes)}
                  </span>
                  <span className="inline-flex items-center gap-1.5 tabular-nums">
                    <StudioIcon name="clock" size="xs" />
                    <span>更新于 {formatDateTime(activeItem.updatedAt)}</span>
                  </span>
                  {readingMinutes !== null && (
                    <span className="tabular-nums">
                      约 {readingMinutes} 分钟阅读
                    </span>
                  )}
                </div>
              </header>

              {/* 历史文档隔离警示横幅 */}
              {activeIsHistorical && activeItemStatus && (
                <div
                  data-testid="wiki-historical-warning"
                  className="gs-callout gs-callout-warning rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs"
                >
                  <div className="flex items-start gap-2.5 min-w-0">
                    <StudioIcon name="alert-triangle" size="md" tone="warning" className="mt-0.5" />
                    <div className="flex flex-col gap-0.5 min-w-0">
                      <div className="font-semibold text-[var(--gs-text)]">
                        历史参考文档（{DOC_STATUS_META[activeItemStatus].label}{" "}
                        · 非现行约束）
                      </div>
                      <p className="text-[11.5px] gs-text-secondary break-words [overflow-wrap:anywhere]">
                        此文档仅用于历史溯源，不覆盖现行 canonical 规范。
                        {activeItem.supersededBy && (
                          <span className="ml-1 font-mono break-all">
                            替代文档：{activeItem.supersededBy}
                          </span>
                        )}
                      </p>
                    </div>
                  </div>
                  {activeItem.supersededBy && (
                    <button
                      type="button"
                      data-testid="wiki-jump-superseded-by"
                      onClick={() =>
                        handleSelectDoc(
                          supersededTargetItem?.path ??
                            activeItem.supersededBy!,
                        )
                      }
                      className="gs-btn-ghost inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-[11px] font-medium shrink-0"
                    >
                      <span>查看现行文档</span>
                      <StudioIcon name="arrow-right" size="xs" />
                    </button>
                  )}
                </div>
              )}

              {/* 正文阅读体 */}
              {activeItem.kind === "video" ? (
                <div
                  data-testid="kb-doc-viewer"
                  className="gs-doc-surface py-2"
                >
                  {activeItem.rawUrl ? (
                    <VideoMediaCard
                      src={resolveMediaUrl(activeItem.rawUrl)}
                      title={activeItem.name}
                    />
                  ) : (
                    <div className="gs-callout gs-callout-warning rounded-xl p-3 text-xs">
                      缺少视频流地址：{activeItem.path}
                    </div>
                  )}
                </div>
              ) : activeItem.kind === "audio" ? (
                <div
                  data-testid="kb-doc-viewer"
                  className="gs-doc-surface py-2"
                >
                  {activeItem.rawUrl ? (
                    <AudioMediaCard
                      src={resolveMediaUrl(activeItem.rawUrl)}
                      title={activeItem.name}
                    />
                  ) : (
                    <div className="gs-callout gs-callout-warning rounded-xl p-3 text-xs">
                      缺少音频流地址：{activeItem.path}
                    </div>
                  )}
                </div>
              ) : activeItem.kind === "image" ? (
                <div className="flex flex-col gap-4">
                  {activeItem.rawUrl ? (
                    <InlineMediaThumbnail
                      testId="wiki-image-stage-thumb"
                      item={{
                        id: `wiki-stage:${activeItem.path}`,
                        src: resolveMediaUrl(activeItem.rawUrl),
                        alt: activeItem.title || activeItem.name,
                        title: activeItem.name,
                        sourcePath: activeItem.path,
                        sourceLabel: CATEGORY_LABEL_MAP[activeItem.category],
                        sizeBytes: activeItem.sizeBytes,
                      }}
                      variant="stage"
                      onOpen={() => {
                        const idx = wikiGalleryItems.findIndex(
                          (g) => g.sourcePath === activeItem.path,
                        );
                        setWikiLightboxIdx(idx >= 0 ? idx : 0);
                      }}
                    />
                  ) : (
                    <div className="gs-callout gs-callout-warning rounded-xl p-3 text-xs">
                      缺少图片访问地址：{activeItem.path}
                    </div>
                  )}
                  {siblingImages.length > 1 && (
                    <div className="gs-doc-section flex flex-col gap-3">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-[var(--gs-text)]">
                          同类别图片资产 ({siblingImages.length})
                        </span>
                        {wikiGalleryItems.length > 0 && (
                          <button
                            type="button"
                            onClick={() => {
                              const idx = wikiGalleryItems.findIndex(
                                (g) => g.sourcePath === activeItem.path,
                              );
                              setWikiLightboxIdx(idx >= 0 ? idx : 0);
                            }}
                            className="gs-btn-ghost inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-[11px] font-medium"
                          >
                            <StudioIcon name="zoom-in" size="xs" />
                            <span>幻灯片缩放查看</span>
                          </button>
                        )}
                      </div>
                      <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-5 gap-2.5">
                        {siblingImages.map((img) => {
                          const selected = img.path === activeItem.path;
                          return (
                            <button
                              key={img.path}
                              type="button"
                              onClick={() => handleSelectDoc(img.path)}
                              className={`overflow-hidden rounded-xl border text-left transition ${
                                selected
                                  ? "border-[var(--gs-accent)]"
                                  : "border-[var(--gs-border)] hover:border-[var(--gs-border-strong)]"
                              }`}
                            >
                              {img.rawUrl && (
                                <img
                                  src={resolveMediaUrl(img.rawUrl)}
                                  alt={img.name}
                                  loading="lazy"
                                  className="h-16 w-full object-contain bg-[var(--gs-surface-subtle)] p-1"
                                />
                              )}
                              <div className="truncate px-2 py-1 text-[10px] gs-text-muted">
                                {img.name}
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              ) : loadingFile ? (
                <div className="gs-doc-surface py-4 flex flex-col gap-4">
                  <div className="flex items-center gap-2 text-xs gs-text-muted">
                    <StudioIcon name="loader" size="sm" spin />
                    <span>正在加载文档正文…</span>
                  </div>
                  <div className="flex flex-col gap-2.5">
                    <div className="gs-wiki-skeleton h-5 w-2/5" />
                    <div className="gs-wiki-skeleton h-3.5 w-full" />
                    <div className="gs-wiki-skeleton h-3.5 w-11/12" />
                    <div className="gs-wiki-skeleton h-3.5 w-4/5" />
                    <div className="gs-wiki-skeleton h-3.5 w-3/4 mt-2" />
                    <div className="gs-wiki-skeleton h-3.5 w-5/6" />
                  </div>
                </div>
              ) : fileError ? (
                <div className="gs-callout gs-callout-danger rounded-2xl p-4 text-xs">
                  {fileError}
                </div>
              ) : activeItem.kind === "markdown" ? (
                <div
                  data-testid="kb-doc-viewer"
                  className="gs-doc-surface py-1"
                >
                  <MarkdownContent
                    content={displayMarkdown}
                    className="gs-wiki-prose"
                    context={{
                      surface: "wiki",
                      projectId,
                      docPath: activeItem.path,
                      onOpenKnowledgeDoc: handleSelectDoc,
                    }}
                  />
                </div>
              ) : (
                <div className="gs-keep-dark gs-terminal rounded-2xl border overflow-hidden">
                  <div className="gs-terminal-header flex items-center justify-between border-b px-4 py-2 text-[11px]">
                    <span className="font-mono truncate">
                      {activeItem.name}
                    </span>
                    <button
                      type="button"
                      onClick={() => handleCopyRawContent(fileContent ?? "")}
                      className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[var(--gs-terminal-muted)] hover:text-[var(--gs-terminal-text)] transition"
                    >
                      {copiedCode ? (
                        <>
                          <StudioIcon name="check" size="xs" />
                          <span>已复制</span>
                        </>
                      ) : (
                        <>
                          <StudioIcon name="copy" size="xs" />
                          <span>复制全文</span>
                        </>
                      )}
                    </button>
                  </div>
                  <EmbeddedScrollRegion
                    axes="horizontal"
                    ariaLabel="文档源码预览"
                    viewportClassName="p-4"
                  >
                    <pre
                      data-testid="kb-doc-viewer"
                      className="gs-selectable font-mono text-xs leading-relaxed text-[var(--gs-terminal-text)] whitespace-pre"
                    >
                      {fileContent ?? ""}
                    </pre>
                  </EmbeddedScrollRegion>
                </div>
              )}
              <ReportInlineAnnotationLayer
                key={
                  activeWikiAnnotationTarget
                    ? `${activeWikiAnnotationTarget.targetKind}:${activeWikiAnnotationTarget.targetKey}`
                    : "wiki-none"
                }
                containerRef={articleRef}
                active={
                  canAnnotateActiveDoc &&
                  (activeItem.kind === "markdown" ||
                    activeItem.kind === "text" ||
                    activeItem.kind === "json") &&
                  !loadingFile &&
                  !fileError
                }
                controller={annotationsController}
                hoveredAnnotationId={hoveredAnnotationId}
                flashedAnnotationId={flashedAnnotationId}
                onHoverAnnotation={setHoveredAnnotationId}
                onRequestConvertInDrawer={handleRequestConvertInDrawer}
                convertActionLabel="一键转总控"
                onQuoteSelection={(anchor) =>
                  stageWikiQuote(
                    buildWikiDocSelectionQuote({
                      path: activeItem.path,
                      title: activeItem.title || activeItem.name || activeItem.path,
                      quoteText: anchor.quoteText ?? "",
                      sectionKey: anchor.sectionKey,
                      sectionLabel: anchor.sectionLabel,
                      prefixText: anchor.prefixText,
                      suffixText: anchor.suffixText,
                      projectId,
                      isProcessArtifact: false,
                      sourceTaskId: activeItem.producedByJobId ?? null,
                    }),
                  )
                }
                quoteActionLabel="引用"
                suppressedToolbar={Boolean(contextMenu?.open)}
              />
            </article>
          )}
        </div>
      </main>
      </div>

      {showLeftAnnotationsDrawer &&
        !isLgDesktop &&
        activeWikiAnnotationTarget && (
          <div
            className="gs-modal-scrim fixed inset-0 z-40 flex lg:hidden"
            onClick={() => {
              setAnnotationsOpen(false);
              setDrawerFocusAnnotationId(null);
            }}
          >
            <div
              data-testid="wiki-annotations-sidebar"
              data-placement="left"
              onClick={(e) => e.stopPropagation()}
              className="gs-left-annotations-drawer h-full w-[min(92vw,360px)] border-r border-[var(--gs-border)] flex flex-col min-h-0 bg-[var(--gs-sidebar)]"
            >
              <ReportAnnotationsPanel
                projectId={projectId}
                targetKind={activeWikiAnnotationTarget.targetKind}
                targetKey={activeWikiAnnotationTarget.targetKey}
                targetTitle={activeWikiAnnotationTarget.targetTitle}
                sourceTaskId={activeWikiAnnotationTarget.sourceTaskId}
                placement="left"
                controller={annotationsController}
                hoveredAnnotationId={hoveredAnnotationId}
                onHoverAnnotation={setHoveredAnnotationId}
                focusAnnotationId={drawerFocusAnnotationId}
                onLocateAnnotation={handleLocateWikiAnnotation}
                onOpenCoordinatorChat={() =>
                  openProjectView?.(projectId, "chat", {
                    navigationMode: "drill",
                  })
                }
                onOpenTaskReport={(tid) => handleOpenTaskReportInRightDock(tid)}
                onOpenWorkerSession={(tid) => handleOpenWorkerSessionInRightDock(tid)}
                onAnnotationsChanged={() => void loadAnnotationCounts()}
                onClose={() => {
                  setAnnotationsOpen(false);
                  setDrawerFocusAnnotationId(null);
                }}
              />
            </div>
          </div>
        )}

      <MediaLightbox
        open={wikiLightboxIdx !== null && wikiGalleryItems.length > 0}
        items={wikiGalleryItems}
        index={wikiLightboxIdx ?? 0}
        onIndexChange={(next) => setWikiLightboxIdx(next)}
        onClose={() => setWikiLightboxIdx(null)}
      />

      <QuoteContextMenu
        open={Boolean(contextMenu?.open)}
        x={contextMenu?.x ?? 0}
        y={contextMenu?.y ?? 0}
        headerLabel={contextMenu?.headerLabel}
        items={contextMenu?.items ?? []}
        onClose={() => {
          closeContextMenu();
          clearSelection();
        }}
      />
    </div>
  );
}

/** 语义化导出别名：项目 Wiki 视图 */
export const ProjectWikiView = ProjectKnowledgeBaseView;

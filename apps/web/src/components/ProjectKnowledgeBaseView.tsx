import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type MouseEvent as ReactMouseEvent,
} from "react";
import type { ChatQuote, DocLinkedWorkItemSummary } from "@gamestudio/protocol";
import { StudioIcon } from "./icons";
import { TaskStatusRingIcon } from "./v3/shared/TaskStatusRingIcon";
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
  type ProjectKnowledgeItem,
  type ProjectKnowledgeListing,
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
import { Button } from "./ui/Button";
import { ConfirmDialog } from "./ui/ConfirmDialog";
import { Dialog } from "./ui/Dialog";
import { IconActionButton } from "./ui/IconActionButton";
import { Menu, type MenuItem } from "./ui/Menu";
import { RightDockUtilityCluster } from "./right-dock";
import { useOptionalRightDockActions } from "../lib/right-dock/context";
import { useOptionalWorkspaceV3 } from "../lib/v3/workspace-context";
import {
  setGlobalDocTarget,
  useAllProjectsInlineState,
} from "../lib/v3/workspace-scope";
import { setWorkCol2SelectedItemId } from "../lib/v3/work-col2-store";
import {
  bumpDocsDataVersion,
  resetDocsFilters,
  setDocsSearchQuery,
  setDocsSort,
  syncDocsWikiActivePathFromCol3,
  useDocsCol2State,
  useIsDocsCol2Mounted,
} from "../lib/v3/docs-col2-store";
import { formatModKey } from "../lib/platform-shortcuts";
import {
  MobileActionOverflowMenu,
  type MobileOverflowActionItem,
} from "./ui/MobileActionOverflowMenu";
import { UI_HELP_COPY } from "../lib/ui-help-copy";
import { useScrollFeather } from "../lib/use-scroll-feather";
import * as studioStore from "../lib/store";
import { useStudio } from "../lib/store";
import { useBackOverlay } from "../lib/back-overlay-registry";
import { computeKnowledgeDocsSignature } from "../lib/sidebar-unread";
import {
  createCoalescedRefresher,
  preserveIfUnchanged,
  type CoalescedRefresher,
} from "../lib/stable-refresh";
import {
  DOCS_SORT_CYCLE_ORDER,
  DOCS_SORT_LABELS,
  estimateReadingMinutes,
  filterAndSortPurifiedDocs,
  hasActiveWikiFilters,
  isGeneralReferenceFallback,
  isHistoricalWikiDoc,
  pickPreferredWikiDoc,
  PURIFIED_ACTIVE_BUCKET_ORDER,
  PURIFIED_DOC_BUCKET_META,
  readPersistedWikiActivePath,
  resolvePurifiedDocBucket,
  resolveWikiDocStatus,
  stripMarkdownFrontmatter,
  writePersistedWikiActivePath,
  type PurifiedDocBucket,
} from "../lib/wiki-filters";
import {
  AudioMediaCard,
  VideoMediaCard,
} from "../lib/markdown-plugins";
import type { MediaLightboxItem } from "../lib/media-viewer";
import { InlineMediaThumbnail, MediaLightbox } from "./media";
import { MarkdownContent } from "./MarkdownContent";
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
    { label: string; shortLabel: string }
  >
> = {
  canonical: {
    label: "现行基线",
    shortLabel: "现行",
  },
  draft: {
    label: "草案",
    shortLabel: "草案",
  },
  superseded: {
    label: "已替代",
    shortLabel: "已替代",
  },
  archived: {
    label: "已归档",
    shortLabel: "已归档",
  },
};

function normalizeHeadingCompare(text: string): string {
  return text
    .replace(/[`*_~[\]()（）【】:：·—–\-_/.,，。!！?？\s]+/g, "")
    .toLowerCase();
}

const EDITABLE_WIKI_KINDS = new Set<KnowledgeFileKind>(["markdown", "text", "json"]);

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

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function formatDateTime(ts: number): string {
  try {
    const d = new Date(ts);
    if (Number.isNaN(d.getTime())) return "";
    return `${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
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

export function ProjectKnowledgeBaseView({
  projectId,
  projectName: _projectName,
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
  const v3 = useOptionalWorkspaceV3();
  const rightDockActions = useOptionalRightDockActions();
  const hasRightDockUtilityCluster = (() => {
    try {
      return typeof (studioStore as Record<string, unknown>).useOptionalStudio === "function";
    } catch {
      return false;
    }
  })();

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

  const docsState = useDocsCol2State(projectId);
  const inlineState = useAllProjectsInlineState();
  const docsCol2Mounted = useIsDocsCol2Mounted();
  const isLgDesktop = useIsLgDesktop();
  const filters = docsState.wikiFilters;
  const [governanceMenuOpen, setGovernanceMenuOpen] = useState(false);
  const [governanceOpen, setGovernanceOpen] = useState(false);
  const scopedSelectedKnowledgePath = v3?.isAllProjectsScope
    ? null
    : selectedKnowledgePath;
  const globalDocTargetPath =
    v3?.isAllProjectsScope && inlineState.docTarget?.projectId === projectId
      ? inlineState.docTarget.path
      : null;

  const [expandedBuckets, setExpandedBuckets] = useState<
    Partial<Record<PurifiedDocBucket, boolean>>
  >(() => {
    const initialPath =
      globalDocTargetPath ??
      docsState.wikiActivePath ??
      scopedSelectedKnowledgePath ??
      readPersistedWikiActivePath(projectId);
    if (!initialPath) return {};
    const matched = initialCachedListing?.items?.find(
      (i) => i.path === initialPath || i.path.endsWith(`/${initialPath}`),
    );
    if (matched) return { [resolvePurifiedDocBucket(matched)]: true };
    if (/^(?:docs\/_ledger|\.gamestudio\/_?ledger)\//i.test(initialPath)) {
      return { ledgers: true };
    }
    return {};
  });
  const lastAutoExpandedBucketKeyRef = useRef<string | null>(null);
  const [editingDoc, setEditingDoc] = useState(false);
  const [editDraft, setEditDraft] = useState("");
  const [editPreviewOpen, setEditPreviewOpen] = useState(false);
  const [savingEdit, setSavingEdit] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [pendingDiscardAction, setPendingDiscardAction] = useState<
    (() => void) | null
  >(null);
  const moreMenuBtnRef = useRef<HTMLButtonElement | null>(null);
  const { scrollRef: listScrollRef } = useScrollFeather<HTMLDivElement>();
  const { scrollRef: readerScrollRef } = useScrollFeather<HTMLElement>();
  const readerContainerRef = useRef<HTMLElement | null>(null);
  const articleRef = useRef<HTMLElement | null>(null);
  const inlineEditorTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const attachReaderRef = useCallback(
    (node: HTMLElement | null) => {
      readerContainerRef.current = node;
      readerScrollRef(node);
    },
    [readerScrollRef],
  );
  const { scrollRef: govScrollRef } = useScrollFeather<HTMLDivElement>();
  const [updatingAdmissionPath, setUpdatingAdmissionPath] = useState<
    string | null
  >(null);
  const [refreshingLedgers, setRefreshingLedgers] = useState(false);
  const [updatingStatus, setUpdatingStatus] = useState(false);
  const [activePath, setActivePath] = useState<string | null>(
    () =>
      globalDocTargetPath ??
      docsState.wikiActivePath ??
      scopedSelectedKnowledgePath ??
      readPersistedWikiActivePath(projectId),
  );

  // 仅当用户主动修改筛选条件时触发自动对齐预览，绝不在点选文档/刷新/外链跳转时重置筛选或回退选中项
  const pendingFilterAutoPickRef = useRef(false);
  const lastHandledStorePathRef = useRef<string | null>(scopedSelectedKnowledgePath);
  const lastHandledGlobalDocPathRef = useRef<string | null>(globalDocTargetPath);
  const prevProjectIdRef = useRef(projectId);

  const [fileContent, setFileContent] = useState<string | null>(() => {
    const initialPath =
      globalDocTargetPath ??
      docsState.wikiActivePath ??
      scopedSelectedKnowledgePath ??
      readPersistedWikiActivePath(projectId);
    return initialPath ? getCachedKnowledgeFile(projectId, initialPath) : null;
  });
  const [loadingFile, setLoadingFile] = useState(false);
  const [fileError, setFileError] = useState<string | null>(null);
  const [activeFileLinkedWorkItems, setActiveFileLinkedWorkItems] = useState<
    DocLinkedWorkItemSummary[] | null
  >(null);
  const [copiedPath, setCopiedPath] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);

  const [createOpen, setCreateOpen] = useState(false);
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
  const lastHandledNavNonceRef = useRef(safeKnowledgeNavNonce);
  const lastHandledCol2WikiNonceRef = useRef(docsState.wikiSelectionNonce);
  const lastHandledCol2CreateNonceRef = useRef(docsState.createWikiNonce);
  const lastSeenDataVersionRef = useRef(docsState.dataVersion);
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

  const resetFilters = useCallback(() => {
    pendingFilterAutoPickRef.current = true;
    resetDocsFilters(projectId);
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

  // 切换项目时：隔离恢复该项目的持久化筛选与上次阅读文档，绝不跨项目串联
  useEffect(() => {
    const switchedProject = prevProjectIdRef.current !== projectId;
    prevProjectIdRef.current = projectId;

    if (switchedProject) {
      const cachedNext = getCachedKnowledgeListing(projectId);
      const restoredPath = readPersistedWikiActivePath(projectId);
      loadedKnowledgeProjectRef.current = cachedNext ? projectId : null;
      knowledgeReqSeqRef.current += 1;
      pendingFilterAutoPickRef.current = false;
      lastHandledCol2WikiNonceRef.current = docsState.wikiSelectionNonce;
      lastHandledCol2CreateNonceRef.current = docsState.createWikiNonce;
      lastSeenDataVersionRef.current = docsState.dataVersion;
      setListingProjectId(cachedNext ? projectId : null);
      setListing(cachedNext);
      setAnnotationCountsMap(getCachedReportAnnotationCounts(projectId) ?? {});
      setFileContent(restoredPath ? getCachedKnowledgeFile(projectId, restoredPath) : null);
      setFileError(null);
      setCreateOpen(false);
      setEditingDoc(false);
      setEditDraft("");
      setEditError(null);
      setEditPreviewOpen(false);
      setDeleteConfirmOpen(false);
      setPendingDiscardAction(null);
      setMobilePane("list");
      setActivePath(restoredPath);
      lastAutoExpandedBucketKeyRef.current = null;
      setExpandedBuckets({});
    }
  }, [
    projectId,
    setMobilePane,
    docsState.wikiSelectionNonce,
    docsState.createWikiNonce,
    docsState.dataVersion,
  ]);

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
    if (!scopedSelectedKnowledgePath) {
      return;
    }
    const nonceChanged =
      safeKnowledgeNavNonce !== lastHandledNavNonceRef.current;
    if (
      !nonceChanged &&
      scopedSelectedKnowledgePath === lastHandledStorePathRef.current
    ) {
      return;
    }
    lastHandledNavNonceRef.current = safeKnowledgeNavNonce;
    lastHandledStorePathRef.current = scopedSelectedKnowledgePath;
    pendingFilterAutoPickRef.current = false;
    setActivePath(scopedSelectedKnowledgePath);
    writePersistedWikiActivePath(projectId, scopedSelectedKnowledgePath);
    setCreateOpen(false);
    if (
      nonceChanged ||
      (typeof window !== "undefined" && window.innerWidth < 1024)
    ) {
      setMobilePane("reader");
    }
  }, [scopedSelectedKnowledgePath, safeKnowledgeNavNonce, projectId, setMobilePane]);

  // Reload listing & annotation counts when Col 2 / Reports triggers a data change
  useEffect(() => {
    if (docsState.dataVersion === lastSeenDataVersionRef.current) {
      return;
    }
    lastSeenDataVersionRef.current = docsState.dataVersion;
    getKnowledgeRefresher().trigger();
    void loadAnnotationCounts();
  }, [docsState.dataVersion, getKnowledgeRefresher, loadAnnotationCounts]);

  // Raycast 风格快捷聚焦搜索框（桌面 >=1024px 由 Col 2 DocsCol2Panel 统一接管）
  useEffect(() => {
    if (isLgDesktop) {
      return;
    }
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
  }, [isLgDesktop]);

  const items = useMemo(
    () => (listingProjectId === projectId ? (listing?.items ?? []) : []),
    [listingProjectId, projectId, listing],
  );

  const resolvedCoreLedgers = useMemo(() => {
    const matchedPaths = new Set<string>();
    const core = CORE_LEDGERS.map((ledger) => {
      const matched = items.find(
        (i) =>
          resolvePurifiedDocBucket(i) === "ledgers" &&
          i.path.toLowerCase().endsWith(`/${ledger.fileName.toLowerCase()}`),
      );
      if (matched) matchedPaths.add(matched.path);
      return {
        ...ledger,
        docPath: matched?.path ?? ledger.docPath,
        item: matched ?? null,
      };
    });
    const extras = items
      .filter(
        (i) =>
          resolvePurifiedDocBucket(i) === "ledgers" &&
          !matchedPaths.has(i.path),
      )
      .map((i) => ({
        label: i.title || i.name,
        fileName: i.name,
        docPath: i.path,
        icon: "constraints" as const,
        item: i,
      }));
    return [...core, ...extras];
  }, [items]);

  const queryText = docsState.searchQuery.trim().toLowerCase();

  const visibleMobileLedgers = useMemo(() => {
    if (!queryText) return resolvedCoreLedgers;
    return resolvedCoreLedgers.filter((ledger) => {
      const hay = [
        ledger.label,
        ledger.fileName,
        ledger.docPath,
        ledger.item?.title ?? "",
        ledger.item?.excerpt ?? "",
      ]
        .join("\n")
        .toLowerCase();
      return hay.includes(queryText);
    });
  }, [queryText, resolvedCoreLedgers]);

  const filteredItems = useMemo(
    () =>
      filterAndSortPurifiedDocs(items, {
        bucketFilter: "all",
        sortBy: docsState.docsSort,
        query: docsState.searchQuery,
        legacyFilters: filters,
      }),
    [items, docsState.docsSort, docsState.searchQuery, filters],
  );

  // Mobile Wiki pins canonical ledgers in kb-ledgers-strip above the list; never duplicate them below.
  const listFilteredItems = useMemo(
    () =>
      filteredItems.filter(
        (item) => resolvePurifiedDocBucket(item) !== "ledgers",
      ),
    [filteredItems],
  );

  const mobileGroupedDocs = useMemo(() => {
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
    for (const item of listFilteredItems) {
      const bucket = resolvePurifiedDocBucket(item);
      if (bucket === "ledgers") continue;
      groups[bucket].push(item);
    }
    return groups;
  }, [listFilteredItems]);

  const mobileActiveBucketsToRender = useMemo(
    () =>
      PURIFIED_ACTIVE_BUCKET_ORDER.filter(
        (key) => mobileGroupedDocs[key].length > 0,
      ),
    [mobileGroupedDocs],
  );

  const historicalDocs = mobileGroupedDocs.historical;
  const showMobileLedgersStrip =
    items.length > 0 && visibleMobileLedgers.length > 0;
  const showMobileHistoricalGroup = historicalDocs.length > 0;

  const filtersActive =
    docsState.docsSort !== "recommended" ||
    Boolean(queryText) ||
    hasActiveWikiFilters({
      ...filters,
      sortBy: docsState.docsSort,
      query: docsState.searchQuery,
    });

  const excludedCount = listing?.governance?.excludedCount ?? 0;

  const handleRefreshLedgers = async () => {
    setRefreshingLedgers(true);
    try {
      await api.refreshProjectLedgers(projectId);
      await loadKnowledge();
      bumpDocsDataVersion(projectId);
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
      bumpDocsDataVersion(projectId);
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
      bumpDocsDataVersion(projectId);
      if (admitted) {
        handleSelectDoc(docPath);
      }
    } finally {
      setUpdatingAdmissionPath(null);
    }
  };

  const commitSelectDoc = useCallback(
    (docPath: string) => {
      pendingFilterAutoPickRef.current = false;
      lastHandledStorePathRef.current = docPath;
      lastHandledGlobalDocPathRef.current = docPath;
      setActivePath(docPath);
      writePersistedWikiActivePath(projectId, docPath);
      if (v3?.isAllProjectsScope) {
        setGlobalDocTarget({ projectId, path: docPath });
      }
      setCreateOpen(false);
      setEditingDoc(false);
      setEditDraft("");
      setEditError(null);
      setEditPreviewOpen(false);
      setDrawerFocusAnnotationId(null);
      clearSelection();
      closeContextMenu();
      if (typeof enterMobileSubPane === "function") {
        enterMobileSubPane("knowledge", docPath);
      } else {
        setMobilePane("reader");
      }
    },
    [
      clearSelection,
      closeContextMenu,
      enterMobileSubPane,
      projectId,
      setMobilePane,
      v3?.isAllProjectsScope,
    ],
  );

  useEffect(() => {
    if (!v3?.isAllProjectsScope || !globalDocTargetPath) return;
    if (lastHandledGlobalDocPathRef.current === globalDocTargetPath) return;
    lastHandledGlobalDocPathRef.current = globalDocTargetPath;
    pendingFilterAutoPickRef.current = false;
    setActivePath(globalDocTargetPath);
    writePersistedWikiActivePath(projectId, globalDocTargetPath);
    setCreateOpen(false);
    setEditingDoc(false);
    setEditDraft("");
    setEditError(null);
    setEditPreviewOpen(false);
    setDrawerFocusAnnotationId(null);
    clearSelection();
    closeContextMenu();
  }, [
    clearSelection,
    closeContextMenu,
    globalDocTargetPath,
    projectId,
    v3?.isAllProjectsScope,
  ]);

  const editDirtyRef = useRef(false);
  const handleSelectDoc = useCallback(
    (docPath: string) => {
      if (editDirtyRef.current && docPath !== activePath) {
        setPendingDiscardAction(() => () => commitSelectDoc(docPath));
        return;
      }
      commitSelectDoc(docPath);
    },
    [activePath, commitSelectDoc],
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
      activePath !== null &&
      items.some(
        (item) =>
          item.path === activePath ||
          item.path.toLowerCase() === activePath.toLowerCase(),
      );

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
          if (v3?.isAllProjectsScope) {
            setGlobalDocTarget({ projectId, path: preferred.path });
          }
        } else if (activePath !== null) {
          setActivePath(null);
        }
      }
  }, [listingProjectId, projectId, items, filteredItems, activePath]);

  const activeItem =
    items.find((item) => item.path === activePath) ??
    (activePath
      ? items.find((item) => item.path.toLowerCase() === activePath.toLowerCase())
      : undefined) ??
    pickPreferredWikiDoc(filteredItems) ??
    null;

  // Keep Col 2 highlighted doc in sync with Col 3 active item
  useEffect(() => {
    syncDocsWikiActivePathFromCol3(projectId, activeItem?.path ?? null);
  }, [activeItem?.path, projectId]);

  // Mobile (<1024px) bucket auto-expand: default ALL collapsed, expand ONLY active doc's 1 bucket
  useEffect(() => {
    if (!activeItem) return;
    const key = `${projectId}:${activeItem.path}`;
    if (lastAutoExpandedBucketKeyRef.current === key) return;
    const bucket = resolvePurifiedDocBucket(activeItem);
    const isInitial = lastAutoExpandedBucketKeyRef.current === null;
    lastAutoExpandedBucketKeyRef.current = key;
    if (isInitial) {
      setExpandedBuckets({ [bucket]: true });
      return;
    }
    setExpandedBuckets((prev) =>
      prev[bucket] ? prev : { ...prev, [bucket]: true },
    );
  }, [activeItem, projectId]);

  const isMobileBucketOpen = (bucket: PurifiedDocBucket): boolean =>
    Boolean(queryText) || Boolean(expandedBuckets[bucket]);

  // React to explicit doc selections from Col 2 DocsCol2Panel
  useEffect(() => {
    if (
      docsState.wikiSelectionNonce === lastHandledCol2WikiNonceRef.current
    ) {
      return;
    }
    lastHandledCol2WikiNonceRef.current = docsState.wikiSelectionNonce;
    if (docsState.wikiActivePath) {
      handleSelectDoc(docsState.wikiActivePath);
    }
  }, [docsState.wikiActivePath, docsState.wikiSelectionNonce, handleSelectDoc]);

  const activeItemOutsideFilter = Boolean(
    filtersActive &&
      activeItem &&
      !filteredItems.some((item) => item.path === activeItem.path),
  );

  const activeItemStatus = activeItem ? resolveWikiDocStatus(activeItem) : null;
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
      setActiveFileLinkedWorkItems(null);
      return;
    }
    let cancelled = false;
    setActiveFileLinkedWorkItems(null);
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
          setActiveFileLinkedWorkItems(res.item?.linkedWorkItems ?? null);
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

  const isEditDirty = editingDoc && editDraft !== (fileContent ?? "");
  editDirtyRef.current = isEditDirty;

  const applyMarkdownFormat = useCallback(
    (kind: "h2" | "bold" | "inline-code" | "code-block" | "list" | "quote" | "link") => {
      const textarea = inlineEditorTextareaRef.current;
      const value = editDraft;
      const start = textarea?.selectionStart ?? value.length;
      const end = textarea?.selectionEnd ?? value.length;
      const selected = value.slice(start, end);
      let insert = "";
      let cursorStartOffset = 0;
      let cursorEndOffset = 0;
      if (kind === "h2") {
        const prefix = start > 0 && value[start - 1] !== "\n" ? "\n## " : "## ";
        const text = selected || "小节标题";
        insert = `${prefix}${text}`;
        cursorStartOffset = prefix.length;
        cursorEndOffset = insert.length;
      } else if (kind === "bold") {
        const text = selected || "重点文字";
        insert = `**${text}**`;
        cursorStartOffset = 2;
        cursorEndOffset = 2 + text.length;
      } else if (kind === "inline-code") {
        const text = selected || "code";
        insert = `\`${text}\``;
        cursorStartOffset = 1;
        cursorEndOffset = 1 + text.length;
      } else if (kind === "code-block") {
        const prefix = start > 0 && value[start - 1] !== "\n" ? "\n```ts\n" : "```ts\n";
        const text = selected || "// 代码";
        insert = `${prefix}${text}\n\`\`\``;
        cursorStartOffset = prefix.length;
        cursorEndOffset = prefix.length + text.length;
      } else if (kind === "list") {
        const prefix = start > 0 && value[start - 1] !== "\n" ? "\n- " : "- ";
        const text = selected || "列表项";
        insert = `${prefix}${text}`;
        cursorStartOffset = prefix.length;
        cursorEndOffset = insert.length;
      } else if (kind === "quote") {
        const prefix = start > 0 && value[start - 1] !== "\n" ? "\n> " : "> ";
        const text = selected || "引用内容";
        insert = `${prefix}${text}`;
        cursorStartOffset = prefix.length;
        cursorEndOffset = insert.length;
      } else {
        const text = selected || "链接文本";
        insert = `[${text}](https://)`;
        cursorStartOffset = 1;
        cursorEndOffset = 1 + text.length;
      }
      const next = `${value.slice(0, start)}${insert}${value.slice(end)}`;
      setEditDraft(next);
      requestAnimationFrame(() => {
        const el = inlineEditorTextareaRef.current;
        if (!el) return;
        el.focus();
        el.setSelectionRange(start + cursorStartOffset, start + cursorEndOffset);
      });
    },
    [editDraft],
  );

  const handleStartInlineEdit = useCallback(() => {
    if (!activeItem || !EDITABLE_WIKI_KINDS.has(activeItem.kind)) return;
    setCreateOpen(false);
    setAnnotationsOpen(false);
    setEditDraft(fileContent ?? "");
    setEditError(null);
    setEditPreviewOpen(false);
    setEditingDoc(true);
  }, [activeItem, fileContent]);

  const handleExitInlineEdit = useCallback(() => {
    setEditingDoc(false);
    setEditDraft("");
    setEditError(null);
    setEditPreviewOpen(false);
  }, []);

  const handleRequestCancelEdit = useCallback(() => {
    if (isEditDirty) {
      setPendingDiscardAction(() => () => handleExitInlineEdit());
      return;
    }
    handleExitInlineEdit();
  }, [handleExitInlineEdit, isEditDirty]);

  useBackOverlay(editingDoc, handleRequestCancelEdit, "wiki-inline-edit");

  const handleSaveInlineEdit = useCallback(async () => {
    if (!activeItem || !editingDoc || savingEdit) return;
    setSavingEdit(true);
    setEditError(null);
    try {
      const updated = await api.updateProjectKnowledgeFile(projectId, {
        path: activeItem.path,
        content: editDraft,
      });
      setCachedKnowledgeFile(projectId, activeItem.path, updated.content);
      setFileContent(updated.content);
      setEditingDoc(false);
      setEditDraft("");
      setEditPreviewOpen(false);
      await loadKnowledge();
      bumpDocsDataVersion(projectId);
    } catch (err) {
      setEditError(err instanceof Error ? err.message : "保存文档失败");
    } finally {
      setSavingEdit(false);
    }
  }, [activeItem, editDraft, editingDoc, loadKnowledge, projectId, savingEdit]);

  useEffect(() => {
    if (!editingDoc) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
        event.preventDefault();
        void handleSaveInlineEdit();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [editingDoc, handleSaveInlineEdit]);

  // React to explicit [+ 新建] trigger from Col 2 DocsCol2Panel
  useEffect(() => {
    if (
      docsState.createWikiNonce === lastHandledCol2CreateNonceRef.current
    ) {
      return;
    }
    lastHandledCol2CreateNonceRef.current = docsState.createWikiNonce;
    if (editDirtyRef.current) {
      setPendingDiscardAction(() => () => {
        handleExitInlineEdit();
        setCreateOpen(true);
        setMobilePane("reader");
      });
      return;
    }
    setEditingDoc(false);
    setCreateOpen(true);
    setMobilePane("reader");
  }, [docsState.createWikiNonce, handleExitInlineEdit, setMobilePane]);

  const handleConfirmDeleteDoc = useCallback(async () => {
    if (!activeItem || activeItem.isLedger) return;
    const targetPath = activeItem.path;
    try {
      await api.deleteProjectKnowledgeFile(projectId, targetPath);
      setDeleteConfirmOpen(false);
      setEditingDoc(false);
      setEditDraft("");
      setEditError(null);
      setFileContent(null);
      await loadKnowledge();
      bumpDocsDataVersion(projectId);
      setActivePath((prev) => (prev === targetPath ? null : prev));
      writePersistedWikiActivePath(projectId, null);
    } catch (err) {
      setDeleteConfirmOpen(false);
      const message =
        err instanceof Error ? err.message : "删除文档失败，请稍后重试。";
      if (/PROTECTED_LEDGER_FILE|403/i.test(message)) {
        setFileError("核心三账本受保护，禁止删除。");
      } else {
        setFileError(message);
      }
    }
  }, [activeItem, loadKnowledge, projectId]);

  const handleDownloadActiveDoc = useCallback(() => {
    if (!activeItem || typeof document === "undefined") return;
    if (EDITABLE_WIKI_KINDS.has(activeItem.kind) && typeof Blob !== "undefined") {
      const content = editingDoc ? editDraft : (fileContent ?? "");
      const mime =
        activeItem.kind === "json"
          ? "application/json;charset=utf-8"
          : activeItem.kind === "markdown"
            ? "text/markdown;charset=utf-8"
            : "text/plain;charset=utf-8";
      const blob = new Blob([content], { type: mime });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = activeItem.name || "document.md";
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      return;
    }
    if (activeItem.rawUrl) {
      const link = document.createElement("a");
      link.href = resolveMediaUrl(activeItem.rawUrl);
      link.download = activeItem.name || "asset";
      document.body.appendChild(link);
      link.click();
      link.remove();
    }
  }, [activeItem, editDraft, editingDoc, fileContent]);

  const displayMarkdown = useMemo(() => {
    if (!fileContent) return "";
    let body = stripMarkdownFrontmatter(fileContent).replace(/^\s+/, "");
    body = body.replace(
      /^(#\s+[^\r\n]+\r?\n[ \t]*\r?\n?)status:\s*(?:canonical|draft|superseded)\s*(?:\r?\n|$)/i,
      "$1",
    );
    const h1Match = body.match(/^#\s+([^\r\n]+)\r?\n*/);
    if (h1Match) {
      const h1Norm = normalizeHeadingCompare(h1Match[1]);
      const titleNorm = activeItem?.title
        ? normalizeHeadingCompare(activeItem.title)
        : "";
      const stemNorm = activeItem?.name
        ? normalizeHeadingCompare(activeItem.name.replace(/\.[^.]+$/, ""))
        : "";
      const isDuplicateTitle =
        Boolean(titleNorm) &&
        Boolean(h1Norm) &&
        (h1Norm === titleNorm ||
          (h1Norm.length >= 4 && titleNorm.length >= 4 &&
            (h1Norm.includes(titleNorm) || titleNorm.includes(h1Norm))));
      const isDuplicateStem =
        Boolean(stemNorm) &&
        Boolean(h1Norm) &&
        stemNorm.length >= 4 &&
        h1Norm === stemNorm;
      if (isDuplicateTitle || isDuplicateStem) {
        body = body.slice(h1Match[0].length);
      }
    }
    body = body.replace(/^status:\s*(?:canonical|draft|superseded)\s*(?:\r?\n|$)/i, "");
    return body.replace(/^\s+/, "");
  }, [activeItem?.name, activeItem?.title, fileContent]);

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
      bumpDocsDataVersion(projectId);
      handleSelectDoc(saved.item.path);
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : "保存 Wiki 文档失败");
    } finally {
      setSavingDoc(false);
    }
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
        className={`gs-wiki-doc-row gs-no-press w-full min-w-0 max-w-full rounded-lg pl-2.5 pr-2 py-2 sm:py-1.5 text-left flex flex-col items-stretch overflow-hidden gap-0.5 ${
          isMutedHistorical && !selected ? "opacity-70 hover:opacity-100" : ""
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
        </div>
        <div className="flex w-full items-center justify-between gap-2 text-[11px] gs-text-muted pl-[22px] min-w-0">
          <span className="min-w-0 flex-1 inline-flex items-center gap-1 overflow-hidden">
            <span className="shrink-0">
              {isGeneralReferenceFallback(item)
                ? "通用参考"
                : CATEGORY_SHORT_MAP[item.category]}
            </span>
            {status !== "canonical" && (
              <>
                <span aria-hidden="true" className="opacity-45 shrink-0">·</span>
                <span className="shrink-0">{statusMeta.shortLabel}</span>
              </>
            )}
            <span aria-hidden="true" className="opacity-45 shrink-0">·</span>
            <span
              title={
                item.producedByRole
                  ? `${item.producedByRole}产出`
                  : formatDateTime(item.updatedAt)
              }
              className="min-w-0 truncate tabular-nums"
            >
              {item.producedByRole
                ? `${item.producedByRole}产出`
                : formatDateTime(item.updatedAt)}
            </span>
          </span>
          {openAnnCount > 0 && (
            <span
              title="待处理批注"
              className="gs-status-text-warning shrink-0 text-[11px] tabular-nums"
            >
              {openAnnCount}
            </span>
          )}
        </div>
      </button>
    );
  };

  const canAnnotateActiveDoc = Boolean(activeItem && !createOpen);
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
    onCountsChanged: () => {
      void loadAnnotationCounts();
      bumpDocsDataVersion(projectId);
    },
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
    if (v3?.isAllProjectsScope && v3.enterProjectComm) {
      stageQuoteToProjectChat?.(projectId, quote, { navigateToChat: false });
      v3.enterProjectComm(projectId, { navigationMode: "peer" });
      return;
    }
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
    if (!activeItem || createOpen) return;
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

  const handleOpenAnnotationsDrawer = (annotationId?: string) => {
    setDrawerFocusAnnotationId(annotationId ?? null);
    setAnnotationsOpen(true);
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

  const isEditableActiveDoc = Boolean(
    activeItem && !createOpen && EDITABLE_WIKI_KINDS.has(activeItem.kind),
  );
  const canDeleteActiveDoc = Boolean(activeItem && !createOpen);
  const showHistoricalSection = isMobileBucketOpen("historical");

  const handleCycleWikiSort = () => {
    const idx = DOCS_SORT_CYCLE_ORDER.indexOf(docsState.docsSort);
    const next =
      DOCS_SORT_CYCLE_ORDER[(idx + 1) % DOCS_SORT_CYCLE_ORDER.length]!;
    setDocsSort(projectId, next);
  };

  const handleMarkdownKnowledgeDocLink = useCallback(
    (docPath: string) => {
      if (rightDockActions) {
        handleSelectDoc(docPath);
        return;
      }
      if (typeof openRightDockPane === "function") {
        openRightDockPane({
          kind: "knowledge_doc",
          singletonKey: `knowledge:${docPath}`,
          payload: { projectId, path: docPath },
        });
        return;
      }
      handleSelectDoc(docPath);
    },
    [handleSelectDoc, openRightDockPane, projectId, rightDockActions],
  );

  const wikiMoreMenuItems = useMemo<MenuItem[]>(() => {
    const menuItems: MenuItem[] = [];
    if (activeItem && !createOpen) {
      const docTitle = activeItem.title || activeItem.name || activeItem.path;
      const hasTextContent =
        EDITABLE_WIKI_KINDS.has(activeItem.kind) && Boolean(fileContent);
      menuItems.push(
        {
          id: "quote",
          label: "引用到总控对话",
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
          id: "copy-path",
          label: copiedPath ? "已复制路径" : "复制路径",
          icon: copiedPath ? "check" : "copy",
          testId: "wiki-copy-path-button",
          onSelect: () => handleCopyPath(activeItem.path),
        },
      );
      if (hasTextContent) {
        menuItems.push({
          id: "copy-body",
          label: copiedCode ? "已复制全文" : "复制全文",
          icon: copiedCode ? "check" : "copy",
          onSelect: () => handleCopyRawContent(fileContent ?? ""),
        });
      }
      menuItems.push({
        id: "download-doc",
        label: "下载文档",
        icon: "download",
        testId: "kb-download-doc-btn",
        onSelect: handleDownloadActiveDoc,
      });
      if (activeItem.producedByJobId) {
        menuItems.push({
          id: "open-report",
          label: "查看产出任务报告",
          icon: "file-text",
          testId: "wiki-open-produced-report-btn",
          onSelect: () =>
            handleOpenTaskReportInRightDock(
              activeItem.producedByJobId!,
              activeItem.producedByTitle ?? undefined,
            ),
        });
      }
      if (activeItem.kind === "markdown" && !activeItem.isLedger) {
        menuItems.push(
          {
            id: "toggle-status",
            label: activeIsHistorical ? "恢复为现行基线" : "标记为已替代",
            icon: "check-circle",
            disabled: updatingStatus,
            testId: "kb-toggle-status-button",
            onSelect: () =>
              void handleToggleDocLifecycle(
                activeItem,
                activeIsHistorical ? "canonical" : "superseded",
              ),
          },
          {
            id: "exclude-wiki",
            label: updatingAdmissionPath === activeItem.path ? "处理中…" : "移出 Wiki",
            icon: "archive",
            disabled: updatingAdmissionPath === activeItem.path,
            testId: "kb-exclude-from-wiki-button",
            onSelect: () => void handleUpdateDocAdmission(activeItem.path, false),
          },
        );
      }
    }

    menuItems.push({
      id: "refresh-ledgers",
      label: refreshingLedgers ? "刷新账本中…" : "0-Token 刷新三账本",
      icon: "refresh",
      dividerBefore: menuItems.length > 0,
      disabled: refreshingLedgers,
      testId: "kb-refresh-ledgers-button",
      onSelect: () => void handleRefreshLedgers(),
    });

    if (
      !docsCol2Mounted &&
      listing?.governance &&
      listing.governance.excludedCount > 0
    ) {
      menuItems.push({
        id: "governance-audit",
        label: `已隔离过程产物审计 (${listing.governance.excludedCount})`,
        icon: "archive",
        testId: "wiki-governance-toggle",
        onSelect: () => setGovernanceOpen(true),
      });
    }

    menuItems.push({
      id: "refresh-list",
      label: "刷新目录",
      icon: "refresh",
      onSelect: () => void loadKnowledge({ showLoading: true }),
    });

    if (canDeleteActiveDoc && activeItem) {
      menuItems.push({
        id: "delete-doc",
        label: activeItem.isLedger ? "删除文档（核心账本禁止）" : "删除文档",
        icon: "trash",
        tone: "danger",
        dividerBefore: true,
        disabled: Boolean(activeItem.isLedger),
        testId: "kb-delete-doc-button",
        onSelect: () => {
          if (!activeItem.isLedger) {
            setDeleteConfirmOpen(true);
          }
        },
      });
    }

    return menuItems;
  }, [
    activeIsHistorical,
    activeItem,
    canDeleteActiveDoc,
    copiedCode,
    copiedPath,
    createOpen,
    docsCol2Mounted,
    fileContent,
    handleDownloadActiveDoc,
    handleOpenTaskReportInRightDock,
    listing?.governance,
    loadKnowledge,
    projectId,
    refreshingLedgers,
    updatingAdmissionPath,
    updatingStatus,
  ]);

  const breadcrumbLeafTitle = createOpen
    ? "新建文档"
    : activeItem?.title ?? null;

  return (
    <div
      data-testid="project-knowledge-base-view"
      data-mobile-pane={mobilePane}
      className="gs-split-view gs-split-pane gs-v2-wiki-view flex flex-1 min-h-0 flex-col w-full overflow-hidden"
    >
      {/* Desktop (>=1024) 48px v3 PageHeader */}
      <header
        data-testid="wiki-page-header"
        className="gs-v2-page-header gs-v2-rw-page-header gs-v5-col3-header hidden lg:flex"
      >
        <div className="gs-v2-rw-crumb min-w-0">
          <span className="gs-v2-rw-crumb-title shrink-0">
            {activeItem?.isLedger && !createOpen ? "核心三账本" : "Wiki 文档"}
          </span>
          {breadcrumbLeafTitle && (
            <>
              <span aria-hidden="true" className="gs-v2-rw-crumb-sep">
                /
              </span>
              <span
                title={breadcrumbLeafTitle}
                className="min-w-0 truncate text-[13px] font-medium text-[var(--foreground,var(--gs-text-strong))]"
              >
                {breadcrumbLeafTitle}
              </span>
            </>
          )}
        </div>

        <div className="relative flex shrink-0 items-center gap-1">
          {editingDoc && activeItem ? (
            <>
              <IconActionButton
                testId="kb-edit-preview-toggle"
                icon="eye"
                label={editPreviewOpen ? "关闭预览" : "分栏预览"}
                active={editPreviewOpen}
                onClick={() => setEditPreviewOpen((v) => !v)}
              />
              <Button
                variant="ghost"
                size="sm"
                testId="kb-edit-cancel-btn"
                disabled={savingEdit}
                onClick={handleRequestCancelEdit}
              >
                取消
              </Button>
              <Button
                variant="primary"
                size="sm"
                testId="kb-edit-save-btn"
                leadingIcon="save"
                loading={savingEdit}
                title={`保存文档 (${formatModKey("S")})`}
                onClick={() => void handleSaveInlineEdit()}
              >
                保存
              </Button>
            </>
          ) : (
            <>
              {isEditableActiveDoc && (
                <IconActionButton
                  testId="kb-edit-doc-btn"
                  icon="edit"
                  label="编辑文档"
                  onClick={handleStartInlineEdit}
                />
              )}
              {activeItem && !createOpen && (
                <IconActionButton
                  testId="wiki-doc-annotations-toggle"
                  icon="annotate"
                  label={
                    activeDocOpenAnnotationCount > 0
                      ? `批注 (${activeDocOpenAnnotationCount})`
                      : "划词批注"
                  }
                  dotTone={activeDocOpenAnnotationCount > 0 ? "warning" : null}
                  active={annotationsOpen}
                  onClick={() => {
                    setDrawerFocusAnnotationId(null);
                    setAnnotationsOpen((v) => !v);
                  }}
                />
              )}
              <IconActionButton
                ref={moreMenuBtnRef}
                testId="wiki-governance-menu-trigger"
                icon="more-horizontal"
                label="更多操作与治理"
                active={governanceMenuOpen || governanceOpen}
                dotTone={
                  !docsCol2Mounted && (listing?.governance?.excludedCount ?? 0) > 0
                    ? "warning"
                    : null
                }
                onClick={() => setGovernanceMenuOpen((v) => !v)}
              />
              <Menu
                open={governanceMenuOpen}
                anchorRef={moreMenuBtnRef}
                ignoreOutsideRefs={[moreMenuBtnRef]}
                align="end"
                testId="wiki-governance-menu-popover"
                ariaLabel="Wiki 文档与治理操作"
                minWidth={228}
                items={wikiMoreMenuItems}
                onClose={() => setGovernanceMenuOpen(false)}
              />
              {!docsCol2Mounted && (
                <Button
                  variant="primary"
                  size="sm"
                  leadingIcon="plus"
                  testId="kb-new-doc-button"
                  onClick={() => {
                    if (editDirtyRef.current) {
                      setPendingDiscardAction(() => () => {
                        handleExitInlineEdit();
                        setCreateOpen(true);
                        setMobilePane("reader");
                      });
                      return;
                    }
                    setEditingDoc(false);
                    setCreateOpen((v) => {
                      const next = !v;
                      if (next) {
                        setMobilePane("reader");
                      }
                      return next;
                    });
                  }}
                >
                  新建
                </Button>
              )}
            </>
          )}
          {hasRightDockUtilityCluster && (
            <div className="hidden lg:inline-flex items-center">
              <RightDockUtilityCluster showDivider />
            </div>
          )}
        </div>
      </header>

      <div
        data-testid="wiki-v3-layout"
        className="gs-split-layout gs-split-pane flex flex-1 min-h-0 min-w-0 flex-col lg:flex-row w-full overflow-hidden"
      >
      {/* 移动端 (<1024px) Wiki 树栏；桌面 >=1024px 统一由 Col 2 DocsCol2Panel 承载 */}
      {!isLgDesktop && (
      <aside
        className={`gs-wiki-sidebar gs-split-aside gs-v2-wiki-aside relative w-full min-w-0 min-h-0 overflow-hidden overflow-x-hidden shrink-0 flex-col border-b lg:hidden ${
          mobilePane === "reader" ? "hidden" : "flex flex-1"
        }`}
      >
        <div className="gs-wiki-header gs-v2-rw-aside-header px-3 pt-2.5 pb-2 lg:px-3 lg:pt-3 lg:pb-2 flex flex-col gap-2 min-w-0">
          {/* 单行搜索框 + 行内新建 / 准入治理 / 刷新（纯净 Wiki，无任务报告切换 Tab） */}
          <div className="flex items-center gap-1.5 min-w-0">
            <div className="gs-wiki-search-shell relative flex flex-1 min-w-0 items-center rounded-lg">
              <StudioIcon name="search" size="sm" tone="muted" className="pointer-events-none absolute left-2.5" />
              <input
                ref={searchInputRef}
                type="text"
                data-testid="kb-search-input"
                value={docsState.searchQuery}
                onChange={(e) => {
                  pendingFilterAutoPickRef.current = true;
                  setDocsSearchQuery(projectId, e.target.value);
                }}
                placeholder="搜索项目文档与规范…"
                className="w-full bg-transparent pl-8 pr-7 py-2 sm:py-1.5 text-base sm:text-[12px] text-[var(--gs-text)] placeholder:text-[var(--gs-text-muted)] focus:outline-none"
              />
              {docsState.searchQuery ? (
                <button
                  type="button"
                  aria-label="清空搜索词"
                  onClick={() => {
                    pendingFilterAutoPickRef.current = true;
                    setDocsSearchQuery(projectId, "");
                  }}
                  className="gs-icon-btn absolute right-1.5 inline-flex h-[24px] w-[24px] items-center justify-center rounded gs-text-muted hover:text-[var(--gs-text)]"
                >
                  <StudioIcon name="close" size="xs" />
                </button>
              ) : (
                <kbd
                  aria-hidden="true"
                  className="pointer-events-none absolute right-2 hidden sm:inline-flex h-4 min-w-4 items-center justify-center rounded border border-[var(--gs-border)] px-1 font-mono text-[11px] gs-text-muted"
                >
                  /
                </kbd>
              )}
            </div>
            <IconActionButton
              testId="wiki-sort-quick-toggle"
              data-sort={docsState.docsSort}
              size="sm"
              icon={
                docsState.docsSort === "title_asc"
                  ? "arrow-up-down"
                  : "arrow-down"
              }
              active={docsState.docsSort !== "recommended"}
              label={`排序：${DOCS_SORT_LABELS[docsState.docsSort]}`}
              onClick={handleCycleWikiSort}
            />
            <IconActionButton
              testId="kb-aside-new-doc-btn"
              size="sm"
              icon="plus"
              label="新建文档"
              onClick={() => {
                setEditingDoc(false);
                setCreateOpen(true);
                setMobilePane("reader");
              }}
            />
            {excludedCount > 0 && (
              <IconActionButton
                testId="kb-aside-governance-btn"
                size="sm"
                icon="shield-check"
                dotTone="warning"
                label={`准入治理 · ${excludedCount} 份已隔离过程产物`}
                onClick={() => setGovernanceOpen(true)}
              />
            )}
          </div>

          {filtersActive && (
            <div
              data-testid="wiki-active-filters-bar"
              className="flex items-center justify-between gap-2 text-[11px] text-[var(--faint-foreground,var(--gs-text-subtle))] min-w-0"
            >
              <span className="truncate tabular-nums">
                命中 {filteredItems.length} / {items.length} 篇
              </span>
              <button
                type="button"
                data-testid="wiki-clear-filters"
                onClick={resetFilters}
                className="border-0 bg-transparent px-1 py-0 text-[11px] font-medium text-[var(--muted-foreground,var(--gs-text-muted))] hover:text-[var(--foreground,var(--gs-text-strong))] shrink-0"
              >
                清空
              </button>
            </div>
          )}
        </div>

        {/* 文档语义分类列表 */}
        <div
          ref={listScrollRef}
          className="flex-1 min-w-0 overflow-y-auto overflow-x-hidden overscroll-contain gs-scroll-pane gs-scroll-feather px-2.5 py-3 flex flex-col gap-3.5"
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

          {/* 1. 核心三账本（与其他桶一致可折叠，默认折叠，去重展示） */}
          {showMobileLedgersStrip && (
            <section
              data-testid="kb-ledgers-strip"
              className="flex flex-col gap-0.5 min-w-0"
            >
              <div className="group flex items-center justify-between gap-1 px-1.5 py-0.5 min-w-0">
                <button
                  type="button"
                  data-testid="kb-ledgers-strip-toggle"
                  aria-expanded={isMobileBucketOpen("ledgers")}
                  onClick={() =>
                    setExpandedBuckets((prev) => ({
                      ...prev,
                      ledgers: !prev.ledgers,
                    }))
                  }
                  className="inline-flex flex-1 min-w-0 items-center gap-1 border-0 bg-transparent p-0 text-left text-[11px] font-semibold text-[var(--faint-foreground,var(--gs-text-subtle))] hover:text-[var(--foreground,var(--gs-text))] transition"
                >
                  <StudioIcon
                    name={isMobileBucketOpen("ledgers") ? "chevron-down" : "chevron-right"}
                    size="xs"
                    className="shrink-0 opacity-75"
                  />
                  <span className="truncate">核心三账本</span>
                  <span className="shrink-0 font-mono text-[11px] font-normal tabular-nums opacity-80">
                    {visibleMobileLedgers.length}
                  </span>
                </button>
                <button
                  type="button"
                  data-testid="kb-ledger-tree-refresh-btn"
                  aria-label="刷新三账本"
                  title="0-Token 刷新核心三账本"
                  disabled={refreshingLedgers}
                  onClick={() => void handleRefreshLedgers()}
                  className="border-0 bg-transparent p-0.5 rounded text-[var(--faint-foreground,var(--gs-text-subtle))] opacity-100 lg:opacity-0 lg:group-hover:opacity-100 focus-visible:opacity-100 hover:text-[var(--foreground,var(--gs-text))] disabled:opacity-40 transition"
                >
                  <StudioIcon name="refresh" size="xs" spin={refreshingLedgers} />
                </button>
              </div>
              {isMobileBucketOpen("ledgers") && (
                <div className="flex flex-col gap-0.5 min-w-0 pl-1">
                  {visibleMobileLedgers.map((ledger) => {
                    const isSelected =
                      activeItem?.path === ledger.docPath && !createOpen;
                    return (
                      <button
                        key={ledger.docPath}
                        type="button"
                        data-selected={isSelected ? "true" : "false"}
                        onClick={() => handleSelectDoc(ledger.docPath)}
                        title={`${ledger.label} · ${ledger.fileName}`}
                        className="gs-v3-ledger-tree-row min-w-0"
                      >
                        <StudioIcon
                          name="lock"
                          size="xs"
                          className="shrink-0 text-[var(--faint-foreground)]"
                        />
                        <span className="min-w-0 flex-1 truncate">{ledger.fileName}</span>
                        <span className="shrink-0 text-[11px] font-normal text-[var(--faint-foreground)]">
                          {ledger.label}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </section>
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
                  className="rounded-lg px-2.5 py-2 flex flex-col gap-2"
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
          ) : !showMobileLedgersStrip &&
            mobileActiveBucketsToRender.every(
              (k) => mobileGroupedDocs[k].length === 0,
            ) &&
            !showMobileHistoricalGroup ? (
            <div data-testid="wiki-empty-state" className="px-2 py-6">
              <EmptyState
                icon="folder-open"
                title={items.length === 0 ? "项目 Wiki 暂无文档" : "没有匹配当前条件的文档"}
                description={
                  items.length === 0
                    ? "点击「新建」沉淀规范，或等待执行 Agent 自动写入 docs/。"
                    : "当前筛选条件已锁定保留，可点击清空筛选查看全部文档。"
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
              {mobileActiveBucketsToRender.length > 0 && (
                <div
                  data-testid="wiki-section-active"
                  className="flex flex-col gap-3 min-w-0"
                >
                  {mobileActiveBucketsToRender.map((bucketKey) => {
                    const meta = PURIFIED_DOC_BUCKET_META[bucketKey];
                    const bucketDocs = mobileGroupedDocs[bucketKey];
                    const isOpen = isMobileBucketOpen(bucketKey);
                    return (
                      <section
                        key={bucketKey}
                        data-testid={`mobile-wiki-bucket-${bucketKey}`}
                        className="flex flex-col gap-0.5 min-w-0"
                      >
                        <button
                          type="button"
                          aria-expanded={isOpen}
                          onClick={() =>
                            setExpandedBuckets((prev) => ({
                              ...prev,
                              [bucketKey]: !prev[bucketKey],
                            }))
                          }
                          className="flex w-full items-center justify-between gap-1 border-0 bg-transparent px-1.5 py-0.5 text-left text-[11px] font-semibold text-[var(--faint-foreground,var(--gs-text-subtle))] hover:text-[var(--foreground,var(--gs-text))] transition min-w-0"
                        >
                          <span className="inline-flex flex-1 min-w-0 items-center gap-1">
                            <StudioIcon
                              name={isOpen ? "chevron-down" : "chevron-right"}
                              size="xs"
                              className="shrink-0 opacity-75"
                            />
                            <span className="truncate">{meta.label}</span>
                          </span>
                          <span className="tabular-nums font-normal opacity-80">
                            {bucketDocs.length}
                          </span>
                        </button>
                        {isOpen && (
                          <div className="gs-wiki-doc-list pl-1">
                            {bucketDocs.length === 0 ? (
                              <div className="px-2 py-2 text-[12px] text-[var(--faint-foreground)]">
                                暂无此类文档
                              </div>
                            ) : (
                              bucketDocs.map((item) => renderDocRow(item, false))
                            )}
                          </div>
                        )}
                      </section>
                    );
                  })}
                </div>
              )}

              {showMobileHistoricalGroup && (
                <section
                  data-testid="wiki-section-historical"
                  className="flex flex-col gap-0.5 min-w-0 pt-2"
                >
                  <button
                    type="button"
                    data-testid="wiki-section-historical-toggle"
                    aria-expanded={showHistoricalSection}
                    onClick={() =>
                      setExpandedBuckets((prev) => ({
                        ...prev,
                        historical: !prev.historical,
                      }))
                    }
                    className="flex w-full items-center justify-between gap-1 border-0 bg-transparent px-1.5 py-0.5 text-left text-[11px] font-semibold text-[var(--faint-foreground,var(--gs-text-subtle))] hover:text-[var(--foreground,var(--gs-text))] transition min-w-0"
                  >
                    <span className="inline-flex flex-1 min-w-0 items-center gap-1">
                      <StudioIcon
                        name={showHistoricalSection ? "chevron-down" : "chevron-right"}
                        size="xs"
                        className="shrink-0 opacity-75"
                      />
                      <span className="truncate">
                        {PURIFIED_DOC_BUCKET_META.historical.label}
                      </span>
                    </span>
                    <span className="tabular-nums font-normal opacity-80">
                      {historicalDocs.length}
                    </span>
                  </button>
                  {showHistoricalSection && (
                    <div className="gs-wiki-doc-list pl-1">
                      {historicalDocs.map((item) => renderDocRow(item, true))}
                    </div>
                  )}
                </section>
              )}
            </>
          )}
        </div>

      </aside>
      )}

      {/* 桌面端按需批注栏（独立于内层 <aside>，默认关闭以保证 Col 3 全宽阅读） */}
      {showLeftAnnotationsDrawer &&
        isLgDesktop &&
        activeWikiAnnotationTarget && (
          <div
            data-testid="wiki-annotations-sidebar"
            data-placement="left"
            className="gs-left-annotations-drawer hidden lg:flex w-[300px] shrink-0 flex-col min-h-0 bg-[var(--sidebar,var(--gs-sidebar))]"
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
              onOpenCoordinatorChat={() => {
                if (v3?.isAllProjectsScope && v3.enterProjectComm) {
                  v3.enterProjectComm(projectId, { navigationMode: "peer" });
                  return;
                }
                openProjectView?.(projectId, "comm", {
                  navigationMode: "drill",
                });
              }}
              onOpenTaskReport={(tid) => handleOpenTaskReportInRightDock(tid)}
              onOpenWorkerSession={(tid) => handleOpenWorkerSessionInRightDock(tid)}
              onAnnotationsChanged={() => {
                void loadAnnotationCounts();
                bumpDocsDataVersion(projectId);
              }}
              onClose={() => {
                setAnnotationsOpen(false);
                setDrawerFocusAnnotationId(null);
              }}
            />
          </div>
        )}

      {/* Mobile 44px 单层阅读顶栏（固定在滚动容器外，与任务报告 1:1 对齐） */}
      {!isLgDesktop && mobilePane === "reader" && (
        <header
          data-testid="mobile-top-bar"
          className="gs-v3-mobile-report-bar lg:hidden"
        >
          <button
            type="button"
            data-testid="wiki-mobile-back-to-list"
            aria-label="返回目录"
            onClick={() => {
              setCreateOpen(false);
              if (typeof exitMobileSubPane === "function") {
                exitMobileSubPane("knowledge");
              } else {
                setMobilePane("list");
              }
            }}
            className="gs-v3-mobile-back-btn lg:hidden"
          >
            <StudioIcon name="chevron-left" size="sm" />
            <span>返回</span>
          </button>

          <span className="min-w-0 flex-1 truncate text-[14px] font-semibold text-[var(--foreground,var(--gs-text-strong))]">
            {createOpen ? "新建 Wiki 文档" : (activeItem?.title ?? "项目 Wiki")}
          </span>

          {activeItem && !createOpen ? (
            <div className="flex items-center gap-0.5 shrink-0">
              <button
                type="button"
                data-testid="wiki-mobile-annotations-btn"
                aria-label={wikiToggleButtonLabel}
                title={wikiToggleButtonLabel}
                onClick={() => {
                  setDrawerFocusAnnotationId(null);
                  setAnnotationsOpen((v) => !v);
                }}
                className="gs-mob-icon-btn relative"
              >
                <StudioIcon name="annotate" size="sm" />
                {activeDocOpenAnnotationCount > 0 && (
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute top-[6px] right-[6px] h-[6px] w-[6px] rounded-full bg-[var(--warning,var(--gs-warning))]"
                  />
                )}
              </button>
              <MobileActionOverflowMenu
                borderless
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
                    {
                      id: "download-doc",
                      label: "下载文档",
                      icon: "download",
                      onClick: handleDownloadActiveDoc,
                    },
                  ];
                  if (isEditableActiveDoc) {
                    list.push({
                      id: "edit-doc",
                      label: editingDoc ? "退出编辑" : "编辑文档",
                      icon: "edit",
                      onClick: () => {
                        if (editingDoc) {
                          handleRequestCancelEdit();
                        } else {
                          handleStartInlineEdit();
                        }
                      },
                    });
                  }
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
        </header>
      )}

      {/* 右侧 Stripe Docs 风格正文阅读 / 新建文档画布 */}
      <main
        ref={attachReaderRef}
        className={`gs-split-main gs-v2-rw-reader flex-1 min-w-0 min-h-0 flex-col overflow-y-auto overflow-x-hidden overscroll-contain gs-scroll-pane gs-scroll-feather px-4 py-4 sm:px-8 sm:py-7 ${
          mobilePane === "list" ? "hidden lg:flex" : "flex"
        }`}
      >
        <div
          key={createOpen ? "create" : (activeItem?.path ?? "empty")}
          className="gs-view-enter flex-1 min-w-0 flex flex-col"
        >
          {createOpen ? (
            <form
              data-testid="kb-create-form"
              onSubmit={handleCreateDoc}
              className="mx-auto w-full max-w-[760px] gs-doc-surface py-2 flex flex-col gap-5"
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
                <Button
                  variant="ghost"
                  size="lg"
                  onClick={() => setCreateOpen(false)}
                >
                  取消
                </Button>
                <Button
                  type="submit"
                  variant="primary"
                  size="lg"
                  testId="kb-create-submit"
                  disabled={savingDoc || !newFileName.trim()}
                >
                  {savingDoc ? "保存中…" : "写入 Wiki"}
                </Button>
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
              className={`gs-report-annotation-scope relative mx-auto w-full min-w-0 flex flex-col gap-5 lg:gap-6 pb-12 pr-0 ${
                editingDoc && editPreviewOpen ? "max-w-[1160px]" : "max-w-[760px]"
              }`}
            >
              {/* 安静文档头部元信息（主操作与编辑已统一收口至顶部 48px PageHeader） */}
              <header className="flex flex-col gap-2 min-w-0 border-b border-[var(--gs-wiki-hairline)] pb-3.5 lg:pb-4">
                <h2 className="min-w-0 max-w-full break-words [overflow-wrap:anywhere] text-[20px] lg:text-[22px] leading-[1.3] font-semibold tracking-[-0.02em] text-[var(--gs-text)]">
                  {activeItem.title}
                </h2>

                <div
                  data-testid="wiki-doc-meta-line"
                  className="flex flex-wrap items-center gap-x-3 gap-y-1 min-w-0 text-[12px] text-[var(--muted-foreground,var(--gs-text-muted))]"
                >
                  <button
                    type="button"
                    title={`点击复制路径：${activeItem.path}`}
                    onClick={() => handleCopyPath(activeItem.path)}
                    className="inline-flex min-w-0 max-w-[320px] items-center gap-1 border-0 bg-transparent p-0 font-mono text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))] hover:text-[var(--foreground,var(--gs-text-strong))] transition"
                  >
                    <span className="min-w-0 truncate">{activeItem.path}</span>
                    {copiedPath && (
                      <StudioIcon name="check" size="xs" tone="primary" className="shrink-0" />
                    )}
                  </button>
                  <span>{CATEGORY_LABEL_MAP[activeItem.category]}</span>
                  {activeItem.docType &&
                    DOC_TYPE_LABEL_MAP[activeItem.docType] !==
                      CATEGORY_LABEL_MAP[activeItem.category] && (
                      <span className="hidden sm:inline">
                        {DOC_TYPE_LABEL_MAP[activeItem.docType]}
                      </span>
                    )}
                  {activeItemStatus && activeItemStatus !== "canonical" && (
                    <span className={activeIsHistorical ? "gs-status-text-warning" : ""}>
                      {DOC_STATUS_META[activeItemStatus].label}
                    </span>
                  )}
                  {activeItem.docVersion && (
                    <span className="hidden sm:inline font-mono text-[11px]">
                      v{activeItem.docVersion}
                    </span>
                  )}
                  <span className="hidden sm:inline tabular-nums">
                    {formatFileSize(activeItem.sizeBytes)}
                  </span>
                  <span className="tabular-nums">
                    更新于 {formatDateTime(activeItem.updatedAt)}
                  </span>
                  {readingMinutes !== null && (
                    <span className="hidden sm:inline tabular-nums">
                      约 {readingMinutes} 分钟阅读
                    </span>
                  )}
                  {activeItem.isLedger && (
                    <span
                      data-testid="kb-ledger-protected-hint"
                      className="inline-flex items-center gap-1 text-[11px] text-[var(--faint-foreground,var(--gs-text-subtle))]"
                    >
                      <StudioIcon name="lock" size="xs" aria-hidden />
                      <span>核心账本受保护 · 禁止删除</span>
                    </span>
                  )}
                  {activeItemOutsideFilter && (
                    <span
                      data-testid="wiki-outside-filter-badge"
                      className="text-[11px] text-[var(--faint-foreground,var(--gs-text-subtle))]"
                    >
                      当前筛选外
                    </span>
                  )}
                </div>

                {(() => {
                  const linkedWorkItems =
                    activeFileLinkedWorkItems ?? activeItem.linkedWorkItems ?? [];
                  if (linkedWorkItems.length === 0) return null;
                  return (
                    <div
                      data-testid="wiki-doc-linked-work-items"
                      className="flex flex-wrap items-center gap-1.5 pt-0.5 text-[12px]"
                    >
                      <span className="text-[11px] text-[var(--faint-foreground,var(--gs-text-subtle))]">
                        关联任务
                      </span>
                      {linkedWorkItems.map((wi) => (
                        <button
                          key={wi.id}
                          type="button"
                          data-testid={`wiki-backlink-task-${wi.id}`}
                          onClick={() => {
                            if (v3?.enterProjectTasks) {
                              v3.enterProjectTasks(projectId, {
                                itemId: wi.id,
                                navigationMode: "drill",
                              });
                            } else {
                              setWorkCol2SelectedItemId(projectId, wi.id);
                              openProjectView?.(projectId, "board", {
                                navigationMode: "drill",
                              });
                            }
                          }}
                          className="inline-flex h-[24px] max-w-[440px] items-center gap-1.5 rounded-[5px] border-0 bg-transparent px-1.5 text-[12px] font-medium text-[var(--foreground,var(--gs-text))] transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
                        >
                          <TaskStatusRingIcon
                            status={wi.status}
                            lifecycleStage={wi.lifecycleStage}
                            progress={wi.progress}
                            size={12}
                          />
                          <span className="shrink-0 font-mono text-[11px] text-[var(--muted-foreground)]">
                            {wi.code}
                          </span>
                          <span className="min-w-0 truncate">{wi.title}</span>
                          <StudioIcon
                            name="arrow-up-right"
                            size="xs"
                            className="shrink-0 opacity-65"
                            aria-hidden
                          />
                        </button>
                      ))}
                    </div>
                  );
                })()}
              </header>

              {/* 历史文档隔离警示（安静单行图标提示，零左竖线） */}
              {activeIsHistorical && activeItemStatus && !editingDoc && (
                <div
                  data-testid="wiki-historical-warning"
                  className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border,var(--gs-wiki-hairline))] pb-3 text-[12px] text-[var(--muted-foreground,var(--gs-text-muted))]"
                >
                  <div className="flex min-w-0 flex-1 items-center gap-2">
                    <StudioIcon name="info" size="xs" tone="muted" className="shrink-0" />
                    <span className="min-w-0 truncate">
                      <span className="font-medium text-[var(--foreground,var(--gs-text))]">
                        历史参考文档（{DOC_STATUS_META[activeItemStatus].label} · 非现行约束）
                      </span>
                      {" · "}
                      此文档仅用于历史溯源，不覆盖现行 canonical 规范。
                      {activeItem.supersededBy ? (
                        <span className="ml-1 font-mono text-[11px]">
                          替代文档：{activeItem.supersededBy}
                        </span>
                      ) : null}
                    </span>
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
                      className="inline-flex h-[24px] shrink-0 items-center gap-1 rounded-[6px] border-0 bg-transparent px-1.5 text-[12px] font-medium text-[var(--foreground,var(--gs-text-strong))] transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
                    >
                      <span>查看现行文档</span>
                      <StudioIcon name="arrow-right" size="xs" />
                    </button>
                  )}
                </div>
              )}

              {/* 正文阅读体 / 就地 Markdown 编辑模式 */}
              {editingDoc && EDITABLE_WIKI_KINDS.has(activeItem.kind) ? (
                <div
                  data-testid="kb-inline-editor"
                  className="flex flex-col gap-3 min-w-0"
                >
                  {editError && (
                    <div
                      role="alert"
                      data-testid="kb-inline-edit-error"
                      className="gs-callout gs-callout-danger rounded-lg px-3 py-2 text-xs"
                    >
                      {editError}
                    </div>
                  )}
                  <div className="gs-ring-hairline rounded-[12px] overflow-hidden bg-[var(--surface,var(--gs-surface))] min-w-0">
                    {/* 安静 36px Markdown 编辑工具栏 */}
                    <div
                      data-testid="kb-inline-editor-toolbar"
                      className="flex min-h-[36px] flex-wrap items-center justify-between gap-2 border-b border-[var(--border,var(--gs-wiki-hairline))] bg-[var(--muted-fill,var(--gs-surface-subtle))] px-2.5 py-1 min-w-0"
                    >
                      <div className="flex flex-wrap items-center gap-0.5 min-w-0">
                        {activeItem.kind === "markdown" ? (
                          <>
                            {(
                              [
                                { id: "h2", label: "H2", title: "插入二级标题" },
                                { id: "bold", label: "粗体", title: "加粗选区" },
                                { id: "inline-code", label: "代码", title: "行内代码" },
                                { id: "code-block", label: "代码块", title: "插入代码块" },
                                { id: "list", label: "列表", title: "无序列表" },
                                { id: "quote", label: "引用", title: "引用块" },
                                { id: "link", label: "链接", title: "插入链接" },
                              ] as const
                            ).map((tool) => (
                              <button
                                key={tool.id}
                                type="button"
                                title={tool.title}
                                aria-label={tool.title}
                                onClick={() => applyMarkdownFormat(tool.id)}
                                className="inline-flex h-[24px] items-center justify-center rounded-[5px] border-0 bg-transparent px-2 text-[11px] font-medium text-[var(--muted-foreground,var(--gs-text-muted))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text-strong))] transition-colors"
                              >
                                {tool.label}
                              </button>
                            ))}
                          </>
                        ) : (
                          <span className="px-1.5 font-mono text-[11px] uppercase text-[var(--muted-foreground,var(--gs-text-muted))]">
                            {activeItem.kind}
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="inline-flex items-center gap-1.5 text-[11px] tabular-nums text-[var(--faint-foreground,var(--gs-text-subtle))]">
                          {isEditDirty && (
                            <span
                              title="有未保存更改"
                              className="inline-block h-[6px] w-[6px] rounded-full bg-[var(--warning,var(--gs-warning))]"
                            />
                          )}
                          <span>
                            {editDraft.length === 0 ? 0 : editDraft.split(/\r?\n/).length} 行 ·{" "}
                            {editDraft.length} 字
                          </span>
                        </span>
                        <div className="flex items-center gap-1 lg:hidden">
                          <button
                            type="button"
                            onClick={() => setEditPreviewOpen((v) => !v)}
                            className="inline-flex h-[24px] items-center rounded-[5px] border-0 bg-transparent px-1.5 text-[11px] font-medium text-[var(--muted-foreground,var(--gs-text-muted))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
                          >
                            {editPreviewOpen ? "编辑" : "预览"}
                          </button>
                          <button
                            type="button"
                            disabled={savingEdit}
                            onClick={handleRequestCancelEdit}
                            className="inline-flex h-[24px] items-center rounded-[5px] border-0 bg-transparent px-1.5 text-[11px] font-medium text-[var(--muted-foreground,var(--gs-text-muted))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
                          >
                            取消
                          </button>
                          <Button
                            variant="primary"
                            size="sm"
                            loading={savingEdit}
                            onClick={() => void handleSaveInlineEdit()}
                          >
                            保存
                          </Button>
                        </div>
                      </div>
                    </div>

                    <div
                      className={
                        editPreviewOpen
                          ? "grid grid-cols-1 xl:grid-cols-2 min-w-0 divide-y xl:divide-y-0 xl:divide-x divide-[var(--border,var(--gs-wiki-hairline))]"
                          : "flex flex-col min-w-0"
                      }
                    >
                      <textarea
                        ref={inlineEditorTextareaRef}
                        data-testid="kb-inline-editor-textarea"
                        value={editDraft}
                        onChange={(e) => setEditDraft(e.target.value)}
                        spellCheck={false}
                        autoFocus
                        aria-label={`编辑 ${activeItem.title}`}
                        className="w-full min-h-[460px] border-0 bg-transparent p-4 font-mono text-[13px] leading-[1.68] text-[var(--foreground,var(--gs-text))] resize-y outline-none"
                      />
                      {editPreviewOpen && (
                        <div
                          data-testid="kb-inline-editor-preview"
                          className="bg-[var(--page-canvas,var(--gs-bg))] p-4 min-h-[460px] overflow-y-auto gs-scroll-pane min-w-0"
                        >
                          {activeItem.kind === "markdown" ? (
                            <MarkdownContent
                              content={stripMarkdownFrontmatter(editDraft)}
                              className="gs-wiki-prose"
                              context={{
                                surface: "wiki",
                                projectId,
                                docPath: activeItem.path,
                                onOpenKnowledgeDoc: handleMarkdownKnowledgeDocLink,
                              }}
                            />
                          ) : (
                            <pre className="font-mono text-xs leading-relaxed whitespace-pre-wrap break-words">
                              {editDraft}
                            </pre>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              ) : activeItem.kind === "video" ? (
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
                        const resolvedItem =
                          (idx >= 0 ? wikiGalleryItems[idx] : null) ?? {
                            id: `wiki-stage:${activeItem.path}`,
                            src: resolveMediaUrl(activeItem.rawUrl!),
                            alt: activeItem.title || activeItem.name,
                            title: activeItem.name,
                            sourcePath: activeItem.path,
                            sourceLabel: CATEGORY_LABEL_MAP[activeItem.category],
                            sizeBytes: activeItem.sizeBytes,
                          };
                        if (typeof openRightDockPane === "function") {
                          openRightDockPane({
                            kind: "image_viewer",
                            singletonKey: `image:${resolvedItem.sourcePath ?? resolvedItem.id}`,
                            title: resolvedItem.title || resolvedItem.alt || "图片预览",
                            payload: {
                              src: resolvedItem.src,
                              rawSrc: resolvedItem.src,
                              alt: resolvedItem.alt,
                              title: resolvedItem.title,
                              sourcePath: resolvedItem.sourcePath,
                              sourceLabel: resolvedItem.sourceLabel,
                              gallery:
                                wikiGalleryItems.length > 0
                                  ? wikiGalleryItems
                                  : [resolvedItem],
                            },
                          });
                          return;
                        }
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
                          <Button
                            variant="ghost"
                            size="sm"
                            leadingIcon="zoom-in"
                            onClick={() => {
                              const idx = wikiGalleryItems.findIndex(
                                (g) => g.sourcePath === activeItem.path,
                              );
                              setWikiLightboxIdx(idx >= 0 ? idx : 0);
                            }}
                          >
                            幻灯片缩放查看
                          </Button>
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
                              className={`overflow-hidden rounded-lg border-0 text-left transition-colors ${
                                selected
                                  ? "bg-[var(--surface-selected,var(--gs-accent-soft))] font-semibold"
                                  : "bg-[var(--muted-fill,var(--gs-surface-subtle))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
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
                              <div className="truncate px-2 py-1 text-[11px] gs-text-muted">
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
                      onOpenKnowledgeDoc: handleMarkdownKnowledgeDocLink,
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
                  !editingDoc &&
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
                onOpenAnnotationsDrawer={handleOpenAnnotationsDrawer}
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
                onOpenCoordinatorChat={() => {
                  if (v3?.isAllProjectsScope && v3.enterProjectComm) {
                    v3.enterProjectComm(projectId, { navigationMode: "peer" });
                    return;
                  }
                  openProjectView?.(projectId, "comm", {
                    navigationMode: "drill",
                  });
                }}
                onOpenTaskReport={(tid) => handleOpenTaskReportInRightDock(tid)}
                onOpenWorkerSession={(tid) => handleOpenWorkerSessionInRightDock(tid)}
                onAnnotationsChanged={() => {
                  void loadAnnotationCounts();
                  bumpDocsDataVersion(projectId);
                }}
                onClose={() => {
                  setAnnotationsOpen(false);
                  setDrawerFocusAnnotationId(null);
                }}
              />
            </div>
          </div>
        )}

      <Dialog
        open={governanceOpen && Boolean(listing?.governance?.excludedCount)}
        onClose={() => setGovernanceOpen(false)}
        title="已隔离过程产物审计"
        description={
          listing?.governance
            ? `已隔离 ${listing.governance.excludedCount} 份过程产物，可选择提权纳入核心 Wiki。`
            : undefined
        }
        size="lg"
      >
        <div
          ref={govScrollRef}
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
                if (v3?.isAllProjectsScope && v3.openWorkRollup) {
                  v3.openWorkRollup(projectId);
                  return;
                }
                openProjectView?.(projectId, "reports", {
                  navigationMode: "drill",
                });
              }}
            >
              前往任务报告
            </Button>
          </div>
          {(listing?.governance?.excludedItems ?? []).map((ex) => (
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
                    {EXCLUSION_REASON_LABEL_MAP[ex.exclusionReason]}
                  </span>
                </div>
                <div
                  title={ex.path}
                  className="truncate font-mono text-[11px] gs-text-muted"
                >
                  {ex.path}
                </div>
              </div>
              {ex.kind === "markdown" && (
                <Button
                  variant="secondary"
                  size="sm"
                  testId="wiki-promote-doc-btn"
                  disabled={updatingAdmissionPath === ex.path}
                  onClick={() => void handleUpdateDocAdmission(ex.path, true)}
                >
                  {updatingAdmissionPath === ex.path ? "处理中…" : "纳入 Wiki"}
                </Button>
              )}
            </div>
          ))}
        </div>
      </Dialog>

      <ConfirmDialog
        open={deleteConfirmOpen && Boolean(activeItem && !activeItem.isLedger)}
        testId="kb-delete-confirm-dialog"
        tone="danger"
        title="确认删除 Wiki 文档？"
        description={
          activeItem ? (
            <span>
              将从项目工作区永久删除{" "}
              <code className="font-mono">{activeItem.path}</code>，核心三账本受保护无法删除。
            </span>
          ) : undefined
        }
        confirmLabel="确认删除"
        cancelLabel="取消"
        onConfirm={handleConfirmDeleteDoc}
        onCancel={() => setDeleteConfirmOpen(false)}
      />

      <ConfirmDialog
        open={pendingDiscardAction !== null}
        testId="kb-discard-edit-dialog"
        tone="warning"
        title="放弃未保存的修改？"
        description="当前文档有尚未保存的编辑内容，继续操作将丢失这些更改。"
        confirmLabel="放弃修改"
        cancelLabel="继续编辑"
        onConfirm={() => {
          const run = pendingDiscardAction;
          setPendingDiscardAction(null);
          run?.();
        }}
        onCancel={() => setPendingDiscardAction(null)}
      />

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

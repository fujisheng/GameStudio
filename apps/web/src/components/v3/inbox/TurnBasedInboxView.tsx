import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, artifactRawUrl, type ProjectDispatchThread } from "../../../lib/api";
import { lazyWithRetry } from "../../../lib/lazy-with-retry";
import {
  mobileNavStackActions,
  useMobileNavStack,
  useMobileTabScrollRestore,
} from "../../../lib/mobile-navigation";
import {
  useMobileShellHeaderMounted,
  useRegisterMobileRootHeaderSlot,
} from "../../../lib/mobile-root-header-bridge";
import { useOptionalRightDockActions } from "../../../lib/right-dock";
import { useOptionalStudio } from "../../../lib/store";
import { UI_HELP_COPY } from "../../../lib/ui-help-copy";
import {
  buildReadHistoryItems,
  buildTurnBasedInbox,
  computeNextSelectedInboxId,
  countTurnBasedInbox,
  filterTurnBasedInboxByScope,
  INBOX_UNDO_WINDOW_MS,
  isInboxItemMarkAllReadable,
  removePendingHiddenInboxId,
  stripInlineMarkdownPreview,
  useInboxReadIds,
  useInboxReadRecords,
  usePendingHiddenInboxIds,
  useSnoozedInboxIds,
  type InboxContextTarget,
  type InboxScope,
  type TurnBasedInboxItem,
} from "../../../lib/v3/inbox-sections";
import {
  fetchInboxRemoteData,
  reconcileResolvedIds,
  registerInboxCol3Mount,
  restoreReadInboxItem,
  restoreSnoozedInboxItem,
  scheduleInboxUndoAction,
  setInboxError,
  setInboxSortMode,
  setSelectedInboxItemId,
  syncInboxRemoteData,
  undoInboxAction,
  useInboxCol2Store,
} from "../../../lib/v3/inbox-col2-store";
import {
  buildNeedsYouQueue,
  type NeedsYouItem,
  type NeedsYouSource,
} from "../../../lib/v3/needs-you";
import { useOptionalWorkspaceV3 } from "../../../lib/v3/workspace-context";
import { StudioIcon } from "../../icons";
import { FilterTrigger } from "../../ui/FilterTrigger";
import { IconActionButton } from "../../ui/IconActionButton";
import { StatusDot } from "../../ui/StatusDot";
import { StudioHelpTip } from "../../ui/StudioHelpTip";
import { RightDockUtilityCluster } from "../../right-dock";
import { InlineMenu } from "../pages/PageHeader";
import { InboxCardsView } from "../pages/InboxCardsView";
import {
  setInboxCategoryFilter,
  useInboxCategoryFilter,
  type InboxCategoryFilter,
} from "../shell/Col2DomainHost";
import "../../../styles/v3/inbox.css";
import "../../../styles/v3/mobile-workbench.css";

const LazyInboxInlineReportPane = lazyWithRetry(() =>
  import("./InboxInlineReportPane").then((m) => ({
    default: m.InboxInlineReportPane,
  })),
);

const LazyInboxInlineDecisionPane = lazyWithRetry(() =>
  import("./InboxInlineDecisionPane").then((m) => ({
    default: m.InboxInlineDecisionPane,
  })),
);

const INBOX_CATEGORY_OPTIONS: ReadonlyArray<{
  id: InboxCategoryFilter;
  label: string;
  shortLabel: string;
}> = [
  { id: "all", label: "全部未读", shortLabel: "全部未读" },
  { id: "decisions", label: "待我拍板 / 确认", shortLabel: "待拍板" },
  { id: "deliveries", label: "已完成交付", shortLabel: "已完成交付" },
  { id: "alerts", label: "异常与失败提醒", shortLabel: "异常提醒" },
  { id: "read_history", label: "已读历史", shortLabel: "已读历史" },
];

export interface TurnBasedInboxViewProps {
  fromInboxAlias?: boolean;
  undoWindowMs?: number;
  mobileMode?: boolean;
}

function normalizeWorkItemKey(raw?: string | null): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const hashMatch = trimmed.match(/^#(\d+)$/);
  if (hashMatch) return `WI-${hashMatch[1]}`;
  return trimmed;
}

function formatRelativeClock(ts: number): string {
  if (!ts || !Number.isFinite(ts)) return "";
  const diffMin = Math.max(0, Math.floor((Date.now() - ts) / 60_000));
  if (diffMin < 1) return "刚刚";
  if (diffMin < 60) return `${diffMin}分钟前`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}小时前`;
  return `${Math.floor(diffHr / 24)}天前`;
}

function openInboxContextInDock(
  openPane: NonNullable<ReturnType<typeof useOptionalRightDockActions>>["openRightDockPane"],
  target: InboxContextTarget,
): void {
  switch (target.kind) {
    case "work_item":
      openPane({
        kind: "work_item",
        title: target.title,
        payload: { projectId: target.projectId, itemId: target.itemId },
      });
      return;
    case "task_report":
      openPane({
        kind: "task_report",
        title: target.title,
        payload: { projectId: target.projectId, taskId: target.taskId },
      });
      return;
    case "worker_session":
      openPane({
        kind: "worker_session",
        title: target.title,
        payload: { projectId: target.projectId, jobId: target.jobId },
      });
      return;
    case "file_diff":
      openPane({
        kind: "file_diff",
        title: target.title,
        payload: {
          projectId: target.projectId,
          taskId: target.taskId,
          filePath: target.filePath,
        },
      });
      return;
    case "game_preview":
      openPane({
        kind: "game_preview",
        title: target.title,
        payload: { projectId: target.projectId, mode: null },
      });
      return;
    case "org_thread":
      openPane({
        kind: "org_thread",
        title: target.title,
        payload: { projectId: target.projectId, threadId: target.threadId },
      });
      return;
    case "project_overview":
      openPane({
        kind: "project_overview",
        title: target.title,
        payload: { projectId: target.projectId },
      });
      return;
    case "needs_you_queue":
      openPane({
        kind: "needs_you_queue",
        title: target.title ?? "待我拍板",
        payload: { projectId: target.projectId ?? null },
      });
  }
}

function getDefaultPrimaryLabel(item: TurnBasedInboxItem): string {
  if (
    item.sourceKind === "gate" ||
    item.sourceKind === "org_proposal" ||
    item.sourceKind === "evolution"
  ) {
    return "批准";
  }
  return "确认处理";
}

function matchesSearchAndSource(
  item: TurnBasedInboxItem,
  queryLower: string,
  sourceFilter: "all" | NeedsYouSource,
): boolean {
  if (sourceFilter !== "all" && item.sourceKind !== sourceFilter) return false;
  if (!queryLower) return true;
  return `${item.title} ${item.summary} ${item.projectName} ${item.itemKey ?? ""} ${item.sourceLabel}`
    .toLowerCase()
    .includes(queryLower);
}

export function TurnBasedInboxView({
  fromInboxAlias = false,
  undoWindowMs = INBOX_UNDO_WINDOW_MS,
  mobileMode = false,
}: TurnBasedInboxViewProps = {}) {
  const studio = useOptionalStudio();
  const v3 = useOptionalWorkspaceV3();
  const rightDock = useOptionalRightDockActions();
  const inboxStore = useInboxCol2Store();
  const categoryFilter = useInboxCategoryFilter();
  const mobileNavStack = useMobileNavStack();
  const mobileScrollRef = useRef<HTMLDivElement | null>(null);
  const shellHeaderMounted = useMobileShellHeaderMounted();
  const pushedInboxDetailRef = useRef(false);
  const observedInboxDetailTrueRef = useRef(false);

  const projects = studio?.projects ?? [];
  const selectedProjectId = studio?.selectedProjectId ?? "all";
  const dispatchOverview = studio?.dispatchOverview;
  const inbox = studio?.inbox;
  const orgInboxVersion = studio?.orgInboxVersion ?? 0;
  const globalBoardVersion = studio?.globalBoardVersion ?? 0;
  const bumpWorkItemsVersion = studio?.bumpWorkItemsVersion;
  const markDecisionResolved = studio?.markDecisionResolved;
  const refreshRuntimeAndDispatch = studio?.refreshRuntimeAndDispatch;
  const refreshInbox = studio?.refreshInbox;
  const refreshChats = studio?.refreshChats;
  const openProjectView = studio?.openProjectView;
  const openTaskInspector = studio?.openTaskInspector;
  const openKnowledgeDoc = studio?.openKnowledgeDoc;

  const currentProjectId =
    selectedProjectId && selectedProjectId !== "all"
      ? selectedProjectId
      : projects[0]?.id ?? null;
  const currentProject = currentProjectId
    ? projects.find((p) => p.id === currentProjectId) ?? null
    : null;

  const projectNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const p of projects) {
      map.set(p.id, p.name);
    }
    return map;
  }, [projects]);

  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({});
  const [expandedReplyIds, setExpandedReplyIds] = useState<Record<string, boolean>>({});

  const snoozedIds = useSnoozedInboxIds();
  const pendingHiddenIdsExternal = usePendingHiddenInboxIds();
  const readIds = useInboxReadIds();
  const readRecords = useInboxReadRecords();
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    const unregister = registerInboxCol3Mount();
    return () => {
      mountedRef.current = false;
      unregister();
    };
  }, []);

  const loadInboxData = useCallback(async () => {
    if (!mountedRef.current || !studio) return;
    try {
      await fetchInboxRemoteData({ force: true, setLoading: true });
    } catch (err) {
      if (mountedRef.current) {
        setInboxError(err instanceof Error ? err.message : "加载收件箱失败");
      }
    }
  }, [studio]);

  const loadReadHistoryData = useCallback(async () => {
    if (!mountedRef.current || !studio) return;
    if (typeof api.getPersonalOrgInbox !== "function") return;
    try {
      const orgRes = await api.getPersonalOrgInbox(true).catch(() => null);
      if (!mountedRef.current || !orgRes || typeof orgRes !== "object") return;
      syncInboxRemoteData({
        readHistoryOrgDeliveries: Array.isArray(orgRes.deliveries) ? orgRes.deliveries : [],
        readHistoryOrgDigests: Array.isArray(orgRes.directorDigests) ? orgRes.directorDigests : [],
        readHistoryLoaded: true,
      });
    } catch {
      // ignore transient error
    }
  }, [studio]);

  useEffect(() => {
    void loadInboxData();
  }, [loadInboxData, orgInboxVersion, globalBoardVersion]);

  useEffect(() => {
    if (categoryFilter !== "read_history") return;
    void loadReadHistoryData();
  }, [categoryFilter, loadReadHistoryData, orgInboxVersion]);

  const {
    personalInbox,
    readState,
    runningJobs,
    recentReports,
    readHistoryOrgDeliveries,
    readHistoryOrgDigests,
    sortMode,
    searchQuery,
    sourceFilter,
    selectedItemId,
    resolvedIds,
    pendingUndo,
    loading,
    error,
  } = inboxStore;

  const effectiveScope: InboxScope =
    v3?.isAllProjectsScope !== undefined
      ? v3.isAllProjectsScope
        ? "all"
        : "current_project"
      : selectedProjectId === "all" || !currentProjectId
        ? "all"
        : "current_project";

  const localNeedsYouItems = useMemo<NeedsYouItem[]>(() => {
    const safeDispatch = dispatchOverview ?? {
      projects: [],
      pendingDecisions: [],
      pendingEvolutions: [],
    };
    const safeInbox = inbox ?? { blockers: [], gates: [] };

    return buildNeedsYouQueue({
      dispatchInbox: (safeDispatch.pendingDecisions ?? []).map((dm) => ({
        messageId: dm.messageId,
        projectId: dm.projectId,
        projectName: dm.projectName || projectNameById.get(dm.projectId),
        scope: dm.scope,
        title: dm.title,
        prompt: dm.question,
        options: dm.options,
        createdAt: dm.createdAt,
        mergeConflictBrief: (dm.mergeConflictBrief ?? null) as Record<string, unknown> | null,
        conflictingFiles: dm.conflictingFiles,
      })),
      orgInbox: {
        needsYouItems: personalInbox.needsYouItems.map((wi) => ({
          ...wi,
          projectName: projectNameById.get(wi.projectId) ?? wi.projectId,
          priority: wi.priority,
        })),
        deliveries: personalInbox.deliveries.map((del) => ({
          ...del,
          projectName: projectNameById.get(del.delivery.projectId) ?? del.delivery.projectId,
        })),
        pendingMemberProposals: personalInbox.pendingMemberProposals.map((prop) => ({
          ...prop,
          projectName: projectNameById.get(prop.projectId) ?? prop.projectId,
        })),
      },
      evolution: (safeDispatch.pendingEvolutions ?? []).map((ev) => ({
        id: ev.id,
        projectId: ev.projectId,
        projectName:
          ev.projectName ||
          (ev.projectId ? projectNameById.get(ev.projectId) : undefined),
        sourceJobId: ev.sourceJobId ?? null,
        title: ev.title,
        summary: ev.rationaleMd,
        rationale: ev.rationaleMd,
        proposalKind: ev.proposalKind,
        triggerKind: ev.triggerKind,
        verificationStatus: ev.verificationStatus,
        verificationLog: ev.verificationLog,
        targetRef: ev.targetRef,
        slug: ev.slug,
        createdAt: ev.createdAt,
      })),
      gates: (safeInbox.gates ?? []).map((g) => ({
        id: g.id,
        projectId: g.projectId ?? null,
        projectName: g.projectName ?? null,
        taskId: g.taskId ?? null,
        taskTitle: g.taskTitle ?? null,
        summary: g.summaryMd || g.title,
        gateType: g.gateType ?? null,
        onApprove: g.onApprove ?? null,
        artifactIds: g.artifactIds,
        createdAt: g.createdAt,
      })),
      blockers: (safeInbox.blockers ?? []).map((b) => ({
        id: b.id,
        taskId: b.taskId ?? null,
        projectId: b.projectId ?? null,
        projectName: b.projectName ?? null,
        taskTitle: b.taskTitle,
        reason: b.detailMd || b.title || "任务已阻塞",
        category: b.category ?? null,
        suggestedOptions: b.suggestedOptions,
        createdAt: b.createdAt,
      })),
      handlers: {
        resolveDispatch: async (projectId, messageId, payload) => {
          if (projectId === "__studio_global__") {
            await api.resolveGlobalDispatchDecision(messageId, payload);
            markDecisionResolved?.("__studio_global__", messageId, null, null);
          } else {
            const res = await api.resolveDispatchDecision(projectId, messageId, payload);
            markDecisionResolved?.(
              projectId,
              messageId,
              res.message,
              res.thread as ProjectDispatchThread,
            );
          }
          await Promise.allSettled([
            v3?.refreshOverview?.(),
            refreshRuntimeAndDispatch?.(),
          ]);
        },
        answerWorkItem: async (projectId, itemId, payload) => {
          await api.answerWorkItemDecision(projectId, itemId, payload);
          bumpWorkItemsVersion?.(projectId);
          await Promise.allSettled([v3?.refreshOverview?.(), v3?.refreshOrgInbox?.()]);
        },
        decideEvolution: async (proposalId, action) => {
          if (action === "approve") {
            await api.approveEvolutionProposal(proposalId);
          } else {
            await api.rejectEvolutionProposal(proposalId);
          }
          await Promise.allSettled([
            v3?.refreshOverview?.(),
            refreshRuntimeAndDispatch?.(),
          ]);
        },
        actOrgDelivery: async (messageId, action, expectedVersion) => {
          await api.actOnOrgDelivery(messageId, action, expectedVersion);
          await Promise.allSettled([v3?.refreshOrgInbox?.(), loadInboxData()]);
        },
        decideMemberProposal: async (projectId, proposalId, decision) => {
          await api.decideOrgMemberProposal(projectId, proposalId, { decision });
          await Promise.allSettled([v3?.refreshOrgInbox?.(), v3?.refreshOverview?.()]);
        },
        decideGate: async (gateId, decision) => {
          await api.decideGate(gateId, { decision });
          await Promise.allSettled([
            refreshInbox?.(),
            refreshRuntimeAndDispatch?.(),
          ]);
        },
        openBlocker: (projectId, blockerId, taskId) => {
          const matchedBlocker = (safeInbox.blockers ?? []).find((b) => b.id === blockerId);
          const resolvedTaskId = taskId ?? matchedBlocker?.taskId ?? null;
          if (resolvedTaskId && rightDock) {
            rightDock.openRightDockPane({
              kind: "dag_task",
              payload: { projectId: projectId ?? currentProjectId, taskId: resolvedTaskId },
            });
          } else if (projectId && rightDock) {
            rightDock.openRightDockPane({
              kind: "project_overview",
              payload: { projectId },
            });
          } else if (projectId && openProjectView) {
            openProjectView(projectId, "overview", { navigationMode: "drill" });
          } else if (resolvedTaskId) {
            openTaskInspector?.(resolvedTaskId);
          } else {
            openTaskInspector?.(blockerId);
          }
        },
      },
    });
  }, [
    bumpWorkItemsVersion,
    currentProjectId,
    dispatchOverview,
    inbox,
    loadInboxData,
    markDecisionResolved,
    openProjectView,
    openTaskInspector,
    personalInbox.deliveries,
    personalInbox.needsYouItems,
    personalInbox.pendingMemberProposals,
    projectNameById,
    refreshInbox,
    refreshRuntimeAndDispatch,
    rightDock,
    v3,
  ]);

  const combinedNeedsYouItems = useMemo<NeedsYouItem[]>(() => {
    const byId = new Map<string, NeedsYouItem>();
    for (const item of localNeedsYouItems) {
      byId.set(item.id, item);
    }
    for (const item of v3?.needsYouItems ?? []) {
      if (!byId.has(item.id)) {
        byId.set(item.id, item);
      }
    }
    return Array.from(byId.values());
  }, [localNeedsYouItems, v3?.needsYouItems]);

  // Clear resolvedIds once upstream stops returning them.
  useEffect(() => {
    const aliveIds = new Set(combinedNeedsYouItems.map((item) => item.id));
    reconcileResolvedIds(aliveIds);
    if (pendingHiddenIdsExternal.length > 0) {
      const activeUndoId = pendingUndo?.kind === "respond" ? pendingUndo.id : null;
      for (const id of pendingHiddenIdsExternal) {
        if (!aliveIds.has(id) && id !== activeUndoId) {
          removePendingHiddenInboxId(id);
        }
      }
    }
  }, [combinedNeedsYouItems, pendingHiddenIdsExternal, pendingUndo]);

  const hiddenPendingIds = useMemo(() => {
    const next = new Set<string>(resolvedIds);
    for (const id of pendingHiddenIdsExternal) {
      next.add(id);
    }
    if (pendingUndo && pendingUndo.kind === "respond") {
      next.add(pendingUndo.id);
    }
    return next;
  }, [pendingHiddenIdsExternal, pendingUndo, resolvedIds]);

  const hiddenOrReadSet = useMemo(() => {
    const next = new Set<string>(hiddenPendingIds);
    for (const id of readIds) next.add(id);
    for (const id of snoozedIds) next.add(id);
    return next;
  }, [hiddenPendingIds, readIds, snoozedIds]);

  const allSections = useMemo(
    () =>
      buildTurnBasedInbox({
        needsYouItems: combinedNeedsYouItems,
        boardTasks: runningJobs,
        assignedToMeItems: personalInbox.assignedToMeItems,
        recentReports,
        directorDigests: personalInbox.directorDigests,
        projectNameById,
        snoozedIds,
        hiddenPendingIds,
        readIds,
        readState,
        sortMode,
      }),
    [
      combinedNeedsYouItems,
      hiddenPendingIds,
      personalInbox.assignedToMeItems,
      personalInbox.directorDigests,
      projectNameById,
      readIds,
      readState,
      recentReports,
      runningJobs,
      snoozedIds,
      sortMode,
    ],
  );

  const scopedSections = useMemo(
    () => filterTurnBasedInboxByScope(allSections, effectiveScope, currentProjectId),
    [allSections, currentProjectId, effectiveScope],
  );

  const queryLower = searchQuery.trim().toLowerCase();
  const filteredScopedSections = useMemo(
    () => ({
      needs_me: scopedSections.needs_me.filter((item) =>
        matchesSearchAndSource(item, queryLower, sourceFilter),
      ),
      updates: scopedSections.updates.filter((item) =>
        matchesSearchAndSource(item, queryLower, sourceFilter),
      ),
      alerts: scopedSections.alerts.filter((item) =>
        matchesSearchAndSource(item, queryLower, sourceFilter),
      ),
    }),
    [queryLower, scopedSections, sourceFilter],
  );

  const readHistoryItems = useMemo(() => {
    const merged = buildReadHistoryItems({
      localRecords: readRecords,
      serverReadDeliveries: readHistoryOrgDeliveries,
      serverReadDigests: readHistoryOrgDigests,
      serverReadReports: recentReports,
      serverReadBoardTasks: runningJobs,
      readState,
      projectNameById,
    });
    const scoped =
      effectiveScope === "current_project" && currentProjectId
        ? merged.filter((item) => item.projectId === currentProjectId)
        : merged;
    return scoped.filter((item) =>
      matchesSearchAndSource(item, queryLower, sourceFilter),
    );
  }, [
    currentProjectId,
    effectiveScope,
    projectNameById,
    queryLower,
    readHistoryOrgDeliveries,
    readHistoryOrgDigests,
    readRecords,
    readState,
    recentReports,
    runningJobs,
    sourceFilter,
  ]);

  const showNeedsMe = categoryFilter === "all" || categoryFilter === "decisions";
  const showUpdates = categoryFilter === "all" || categoryFilter === "deliveries";
  const showAlerts = categoryFilter === "all" || categoryFilter === "alerts";
  const showReadHistory = categoryFilter === "read_history";

  const scopedCounts = useMemo(
    () => countTurnBasedInbox(filteredScopedSections),
    [filteredScopedSections],
  );

  const richProjectFilter =
    effectiveScope === "current_project" ? (currentProjectId ?? "all") : "all";
  const hasRichGateCards = useMemo(() => {
    if (!studio || !showNeedsMe) return false;
    const matchesScope = (pid: string | null | undefined) =>
      richProjectFilter === "all" || pid === richProjectFilter;
    return (inbox?.gates ?? []).some(
      (g) => matchesScope(g.projectId) && !hiddenOrReadSet.has(`gate:${g.id}`),
    );
  }, [hiddenOrReadSet, inbox?.gates, richProjectFilter, showNeedsMe, studio]);

  const hasRichBlockerCards = useMemo(() => {
    if (!studio || !showAlerts) return false;
    const matchesScope = (pid: string | null | undefined) =>
      richProjectFilter === "all" || pid === richProjectFilter;
    return (inbox?.blockers ?? []).some(
      (b) => matchesScope(b.projectId) && !hiddenOrReadSet.has(`blocker:${b.id}`),
    );
  }, [hiddenOrReadSet, inbox?.blockers, richProjectFilter, showAlerts, studio]);

  const visibleNeedsMeItems = useMemo(
    () =>
      hasRichGateCards
        ? filteredScopedSections.needs_me.filter((item) => item.sourceKind !== "gate")
        : filteredScopedSections.needs_me,
    [filteredScopedSections.needs_me, hasRichGateCards],
  );

  const visibleAlertItems = useMemo(
    () =>
      hasRichBlockerCards
        ? filteredScopedSections.alerts.filter((item) => item.sourceKind !== "blocker")
        : filteredScopedSections.alerts,
    [filteredScopedSections.alerts, hasRichBlockerCards],
  );

  const totalVisibleInSectionView =
    (showNeedsMe ? (visibleNeedsMeItems.length + (hasRichGateCards ? 1 : 0)) : 0) +
    (showUpdates ? filteredScopedSections.updates.length : 0) +
    (showAlerts ? (visibleAlertItems.length + (hasRichBlockerCards ? 1 : 0)) : 0) +
    (showReadHistory ? readHistoryItems.length : 0);

  const allScopedActiveItems = useMemo(
    () => [
      ...scopedSections.needs_me,
      ...scopedSections.updates,
      ...scopedSections.alerts,
    ],
    [scopedSections.alerts, scopedSections.needs_me, scopedSections.updates],
  );

  const orderedActiveIds = useMemo(
    () => [
      ...(showNeedsMe ? filteredScopedSections.needs_me.map((i) => i.id) : []),
      ...(showUpdates ? filteredScopedSections.updates.map((i) => i.id) : []),
      ...(showAlerts ? filteredScopedSections.alerts.map((i) => i.id) : []),
    ],
    [
      filteredScopedSections.alerts,
      filteredScopedSections.needs_me,
      filteredScopedSections.updates,
      showAlerts,
      showNeedsMe,
      showUpdates,
    ],
  );

  const selectedItem = useMemo<TurnBasedInboxItem | null>(() => {
    if (!selectedItemId) return null;
    if (showReadHistory) {
      return readHistoryItems.find((entry) => entry.id === selectedItemId) ?? null;
    }
    const pool =
      effectiveScope === "current_project"
        ? [
            ...scopedSections.needs_me,
            ...scopedSections.updates,
            ...scopedSections.alerts,
            ...readHistoryItems.filter(
              (entry) => !currentProjectId || entry.projectId === currentProjectId,
            ),
          ]
        : [
            ...scopedSections.needs_me,
            ...scopedSections.updates,
            ...scopedSections.alerts,
            ...allSections.needs_me,
            ...allSections.updates,
            ...allSections.alerts,
            ...readHistoryItems,
          ];
    return pool.find((entry) => entry.id === selectedItemId) ?? null;
  }, [
    allSections,
    currentProjectId,
    effectiveScope,
    readHistoryItems,
    scopedSections,
    selectedItemId,
    showReadHistory,
  ]);

  // Clear stale selection if the item disappeared outside our own advance handler
  useEffect(() => {
    if (!selectedItemId) return;
    if (selectedItem) return;
    setSelectedInboxItemId(null);
  }, [selectedItem, selectedItemId]);

  const firstVisibleId = showReadHistory
    ? (readHistoryItems[0]?.id ?? null)
    : (orderedActiveIds[0] ?? null);

  // Desktop 3+1 Master-Detail opens directly into the topmost visible inbox item
  // instead of an empty canvas; standalone list-only mode keeps all rows visible.
  const desktopCol2Mounted = inboxStore.col2MountCount > 0;
  const userDismissedSelectionRef = useRef(false);
  useEffect(() => {
    userDismissedSelectionRef.current = false;
  }, [categoryFilter, effectiveScope, currentProjectId]);
  useEffect(() => {
    if (mobileMode || !desktopCol2Mounted) return;
    if (selectedItemId) {
      userDismissedSelectionRef.current = false;
      return;
    }
    if (userDismissedSelectionRef.current) return;
    if (!firstVisibleId) return;
    setSelectedInboxItemId(firstVisibleId);
  }, [desktopCol2Mounted, firstVisibleId, mobileMode, selectedItemId]);

  useMobileTabScrollRestore("inbox", mobileScrollRef, mobileMode && !selectedItem);

  // Sync mobile full-screen inbox detail state bidirectionally with Phase A push stack
  useEffect(() => {
    if (!mobileMode) return;
    if (selectedItem) {
      pushedInboxDetailRef.current = true;
      mobileNavStackActions.setInboxDetailOpen(true);
    } else if (pushedInboxDetailRef.current) {
      pushedInboxDetailRef.current = false;
      observedInboxDetailTrueRef.current = false;
      mobileNavStackActions.setInboxDetailOpen(false);
    }
  }, [mobileMode, selectedItem]);

  useEffect(() => {
    if (!mobileMode) return;
    if (mobileNavStack.inboxDetailOpen) {
      observedInboxDetailTrueRef.current = true;
      return;
    }
    if (
      pushedInboxDetailRef.current &&
      observedInboxDetailTrueRef.current &&
      selectedItemId != null
    ) {
      pushedInboxDetailRef.current = false;
      observedInboxDetailTrueRef.current = false;
      setSelectedInboxItemId(null);
    }
  }, [mobileMode, mobileNavStack.inboxDetailOpen, selectedItemId]);

  useEffect(() => {
    if (!mobileMode) return;
    return () => {
      if (pushedInboxDetailRef.current) {
        pushedInboxDetailRef.current = false;
        observedInboxDetailTrueRef.current = false;
        mobileNavStackActions.setInboxDetailOpen(false);
      }
    };
  }, [mobileMode]);

  const handleCloseMobileDetail = useCallback(() => {
    pushedInboxDetailRef.current = false;
    observedInboxDetailTrueRef.current = false;
    setSelectedInboxItemId(null);
    mobileNavStackActions.setInboxDetailOpen(false);
  }, []);

  const advanceSelectionAfterRemoval = (removedId: string) => {
    if (selectedItemId !== removedId) return;
    const nextId = computeNextSelectedInboxId(
      orderedActiveIds,
      new Set([removedId]),
      selectedItemId,
    );
    setSelectedInboxItemId(nextId);
  };

  const handleTriggerAction = (
    item: TurnBasedInboxItem,
    choice: string,
    label: string,
    explicitFreeText?: string,
  ) => {
    const draft = (explicitFreeText ?? replyDrafts[item.id] ?? "").trim();
    const previousSelectedId = selectedItemId;
    if (!item.canUndoAction || item.sourceKind === "blocker") {
      void item.respond?.(choice, draft || undefined);
      return;
    }
    advanceSelectionAfterRemoval(item.id);
    scheduleInboxUndoAction(
      {
        id: item.id,
        item,
        kind: "respond",
        label,
        choice,
        freeText: draft || undefined,
        previousSelectedId,
      },
      undoWindowMs,
    );
    if (draft) {
      setReplyDrafts((prev) => {
        if (!(item.id in prev)) return prev;
        const copy = { ...prev };
        delete copy[item.id];
        return copy;
      });
    }
  };

  const handleSnooze = (item: TurnBasedInboxItem) => {
    const previousSelectedId = selectedItemId;
    advanceSelectionAfterRemoval(item.id);
    scheduleInboxUndoAction(
      {
        id: item.id,
        item,
        kind: "snooze",
        label: "已移至稍后",
        previousSelectedId,
      },
      undoWindowMs,
    );
  };

  const handleMarkItemRead = (item: TurnBasedInboxItem, label = "已读") => {
    const previousSelectedId = selectedItemId;
    advanceSelectionAfterRemoval(item.id);
    scheduleInboxUndoAction(
      {
        id: item.id,
        item,
        kind: "mark_read",
        label,
        previousSelectedId,
        onCommitted: async () => {
          await Promise.allSettled([loadInboxData(), v3?.refreshOrgInbox?.()]);
        },
      },
      undoWindowMs,
    );
  };

  const handleMarkItemUnread = (item: TurnBasedInboxItem) => {
    restoreReadInboxItem(item.id, item.projectId);
  };

  const markAllReadableItems = useMemo(
    () => allScopedActiveItems.filter(isInboxItemMarkAllReadable),
    [allScopedActiveItems],
  );
  const actionableRemainingCount =
    allScopedActiveItems.length - markAllReadableItems.length;
  const onlyActionableRemaining =
    markAllReadableItems.length === 0 && allScopedActiveItems.length > 0;
  const markAllReadDisabled = markAllReadableItems.length === 0;
  const markAllReadTooltip = onlyActionableRemaining
    ? "待拍板项需确认处理"
    : "全部标为已读";

  const handleMarkAllRead = () => {
    if (markAllReadableItems.length === 0) return;
    const previousSelectedId = selectedItemId;
    const readableIdSet = new Set(markAllReadableItems.map((entry) => entry.id));
    if (previousSelectedId && readableIdSet.has(previousSelectedId)) {
      setSelectedInboxItemId(null);
    }
    const toastLabel =
      actionableRemainingCount > 0
        ? `已将 ${markAllReadableItems.length} 项标为已读（保留 ${actionableRemainingCount} 项待拍板）`
        : `已将 ${markAllReadableItems.length} 项标为已读`;
    scheduleInboxUndoAction(
      {
        id: `mark-all-${Date.now()}`,
        item: markAllReadableItems[0]!,
        items: markAllReadableItems,
        kind: "mark_all_read",
        label: toastLabel,
        projectIdScope: effectiveScope === "current_project" ? (currentProjectId ?? null) : null,
        upToTs: Date.now(),
        previousSelectedId,
        onCommitted: async () => {
          await Promise.allSettled([
            fetchInboxRemoteData({ force: true }),
            v3?.refreshOverview?.(),
          ]);
        },
      },
      undoWindowMs,
    );
  };

  const handleRestoreSnoozed = useCallback((itemId: string) => {
    restoreSnoozedInboxItem(itemId);
  }, []);

  const handleResolveBlocker = async (blockerId: string, resolutionNote: string) => {
    try {
      await api.resolveBlocker(blockerId, {
        resolutionNote,
        resolvedByMemberId: studio?.producerMemberId ?? undefined,
      });
      advanceSelectionAfterRemoval(`blocker:${blockerId}`);
      await Promise.allSettled([
        refreshInbox?.(),
        refreshChats?.(),
        v3?.refreshOverview?.(),
      ]);
    } catch (err) {
      setInboxError(err instanceof Error ? err.message : "标记阻塞解决失败");
    }
  };

  const handleOpenContext = (target: InboxContextTarget) => {
    if (rightDock) {
      openInboxContextInDock(rightDock.openRightDockPane, target);
      return;
    }
    if (target.kind === "work_item" || target.kind === "project_overview") {
      openProjectView?.(target.projectId, "overview", { navigationMode: "drill" });
    } else if (target.kind === "task_report") {
      openProjectView?.(target.projectId, "reports", { navigationMode: "drill" });
    } else if (target.kind === "worker_session") {
      openTaskInspector?.(target.jobId);
    }
  };

  const handleOpenInTasks = (
    projectId: string,
    workItemId: string | null,
    taskId: string | null,
  ) => {
    if (workItemId && v3?.enterProjectTasks) {
      v3.enterProjectTasks(projectId, {
        navigationMode: "drill",
        itemId: workItemId,
        subTab: "report",
      });
      return;
    }
    if (taskId && v3?.openStandaloneReport) {
      v3.openStandaloneReport(projectId, taskId);
      return;
    }
    if (taskId && studio?.openTaskReport) {
      studio.openTaskReport(taskId, projectId, {
        navigationMode: "drill",
        target: "center",
      });
      return;
    }
    openProjectView?.(projectId, "board", { navigationMode: "drill" });
  };

  const handleOpenKnowledgeDoc = (projectId: string, docPath: string) => {
    if (rightDock) {
      rightDock.openRightDockPane({
        kind: "knowledge_doc",
        payload: { projectId, path: docPath },
      });
      return;
    }
    openKnowledgeDoc?.(docPath, projectId, { target: "right_dock" });
  };

  const handleRefresh = () => {
    void Promise.allSettled([
      loadInboxData(),
      categoryFilter === "read_history" ? loadReadHistoryData() : Promise.resolve(),
      v3?.refreshOverview?.(),
      v3?.refreshOrgInbox?.(),
      refreshRuntimeAndDispatch?.(),
    ]);
  };

  const scopeLabel =
    effectiveScope === "all"
      ? "全部项目"
      : currentProject
        ? currentProject.name
        : "当前项目";
  const activeCategoryShortLabel =
    INBOX_CATEGORY_OPTIONS.find((opt) => opt.id === categoryFilter)?.shortLabel ?? "全部未读";
  const isCol2Open = inboxStore.col2MountCount > 0;

  const inboxActionsRef = useRef({
    markAllRead: () => {},
    refresh: () => {},
  });
  inboxActionsRef.current = {
    markAllRead: handleMarkAllRead,
    refresh: handleRefresh,
  };

  const inboxCanMarkAllRead = markAllReadableItems.length > 0 && !showReadHistory;
  const inboxHeaderSlot = useMemo(() => {
    if (!mobileMode || !shellHeaderMounted || selectedItem) return null;
    return {
      tab: "inbox" as const,
      inboxFilterItems: [
        ...INBOX_CATEGORY_OPTIONS.map((opt) => ({
          id: `cat-${opt.id}`,
          label: categoryFilter === opt.id ? `✓ ${opt.label}` : opt.label,
          testId: `inbox-category-${opt.id}`,
          onSelect: () => setInboxCategoryFilter(opt.id),
        })),
        {
          id: "sort-newest",
          label: sortMode === "newest" ? "✓ 按最新排序" : "按最新排序",
          dividerBefore: true,
          onSelect: () => setInboxSortMode("newest"),
        },
        {
          id: "sort-priority",
          label: sortMode === "priority" ? "✓ 按优先级排序" : "按优先级排序",
          onSelect: () => setInboxSortMode("priority"),
        },
        {
          id: "refresh-inbox",
          label: "刷新收件箱",
          icon: "refresh" as const,
          dividerBefore: true,
          testId: "inbox-refresh-btn",
          onSelect: () => inboxActionsRef.current.refresh(),
        },
      ],
      inboxFilterActive: categoryFilter !== "all" || sortMode !== "newest",
      inboxFilterLabel: `${activeCategoryShortLabel} · ${sortMode === "newest" ? "最新" : "优先级"}`,
      onInboxMarkAllRead: () => inboxActionsRef.current.markAllRead(),
      inboxCanMarkAllRead,
    };
  }, [
    activeCategoryShortLabel,
    categoryFilter,
    inboxCanMarkAllRead,
    mobileMode,
    selectedItem,
    shellHeaderMounted,
    sortMode,
  ]);
  useRegisterMobileRootHeaderSlot(inboxHeaderSlot);

  const renderToastText = () => {
    if (!pendingUndo) return "";
    if (pendingUndo.kind === "snooze") return `已暂缓「${pendingUndo.item.title}」`;
    if (pendingUndo.kind === "mark_all_read") {
      return pendingUndo.label || `已将 ${pendingUndo.items?.length ?? 0} 项标为已读`;
    }
    if (pendingUndo.kind === "mark_read") {
      return `已${pendingUndo.label || "标为已读"} · ${pendingUndo.item.title}`;
    }
    return `已选择「${pendingUndo.label}」· ${pendingUndo.item.title}`;
  };

  const renderUndoToast = () =>
    pendingUndo ? (
      <div
        role="status"
        aria-live="polite"
        data-testid="inbox-undo-toast"
        className={mobileMode ? "gs-mob-inbox-toast" : "gs-v2-ib-toast"}
      >
        <span className="truncate">{renderToastText()}</span>
        <button
          type="button"
          data-testid="inbox-undo-button"
          onClick={() => undoInboxAction()}
          className={mobileMode ? "gs-mob-inbox-toast-undo" : "gs-v2-ib-toast-undo"}
        >
          撤销
        </button>
      </div>
    ) : null;

  const otherProjectsUnreadCount =
    allSections.needs_me.length +
    allSections.updates.length +
    allSections.alerts.length -
    (scopedSections.needs_me.length +
      scopedSections.updates.length +
      scopedSections.alerts.length);

  if (selectedItem) {
    const gateRecord =
      selectedItem.sourceKind === "gate"
        ? (inbox?.gates ?? []).find((g) => g.id === selectedItem.rawEntityId) ?? null
        : null;
    const blockerRecord =
      selectedItem.sourceKind === "blocker"
        ? (inbox?.blockers ?? []).find((b) => b.id === selectedItem.rawEntityId) ?? null
        : null;
    const evolutionRecord =
      selectedItem.sourceKind === "evolution"
        ? (dispatchOverview?.pendingEvolutions ?? []).find(
            (ev) => ev.id === selectedItem.rawEntityId,
          ) ?? null
        : null;
    const memberProposalRecord =
      selectedItem.sourceKind === "org_proposal"
        ? (personalInbox.pendingMemberProposals ?? []).find(
            (p) => p.id === selectedItem.rawEntityId,
          ) ?? null
        : null;

    const detailBackHandler = mobileMode
      ? handleCloseMobileDetail
      : () => {
          userDismissedSelectionRef.current = true;
          setSelectedInboxItemId(null);
        };

    const detailNode = (
      <Suspense
        fallback={
          <div
            data-testid="turn-based-inbox-view"
            className="gs-v2-inbox-page items-center justify-center text-[12px] text-[var(--muted-foreground)]"
          >
            正在加载详情…
          </div>
        }
      >
        {selectedItem.section === "updates" ? (
          <LazyInboxInlineReportPane
            item={selectedItem}
            error={error}
            onBack={detailBackHandler}
            onMarkRead={(it) => handleMarkItemRead(it, "已读")}
            onMarkUnread={handleMarkItemUnread}
            onOpenInTasks={handleOpenInTasks}
            onOpenContext={handleOpenContext}
            onOpenKnowledgeDoc={handleOpenKnowledgeDoc}
            onOpenImageLightbox={(imgItem, gallery) => {
              rightDock?.openRightDockPane({
                kind: "image_viewer",
                singletonKey: `image:${imgItem.sourcePath ?? imgItem.id}`,
                title: imgItem.title || imgItem.alt || "图片预览",
                payload: {
                  src: imgItem.src,
                  rawSrc: imgItem.src,
                  alt: imgItem.alt,
                  title: imgItem.title,
                  sourcePath: imgItem.sourcePath,
                  sourceLabel: imgItem.sourceLabel,
                  gallery,
                },
              });
            }}
            onOpenExternalPreview={(href, pid) => {
              if (!rightDock?.openExternalLink?.(href, "report")) {
                handleOpenContext({
                  kind: "game_preview",
                  projectId: pid,
                  title: `预览 · ${selectedItem.projectName}`,
                });
              }
            }}
          />
        ) : (
          <LazyInboxInlineDecisionPane
            item={selectedItem}
            error={error}
            draft={replyDrafts[selectedItem.id] ?? ""}
            onDraftChange={(next) =>
              setReplyDrafts((prev) => ({
                ...prev,
                [selectedItem.id]: next,
              }))
            }
            gateRecord={gateRecord}
            blockerRecord={blockerRecord}
            evolutionRecord={evolutionRecord}
            memberProposalRecord={memberProposalRecord}
            producerMemberId={studio?.producerMemberId ?? null}
            onBack={detailBackHandler}
            onTriggerAction={handleTriggerAction}
            onSnooze={handleSnooze}
            onRestoreSnoozed={handleRestoreSnoozed}
            onMarkRead={handleMarkItemRead}
            onMarkUnread={handleMarkItemUnread}
            onResolveBlocker={handleResolveBlocker}
            onOpenContext={handleOpenContext}
            onOpenKnowledgeDoc={handleOpenKnowledgeDoc}
            onOpenInTasks={handleOpenInTasks}
          />
        )}
      </Suspense>
    );

    if (mobileMode) {
      const isAlertDetail = selectedItem.section === "alerts";
      return (
        <div
          data-testid="mobile-inbox-detail-view"
          className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-[var(--page-canvas,var(--gs-surface))]"
        >
          <header
            data-testid="mobile-inbox-detail-header"
            data-mobile-pushed-header="true"
            className="gs-mob-pushed-head"
          >
            <div className="flex min-w-0 flex-1 items-center gap-1.5">
              <button
                type="button"
                data-testid="inbox-detail-back-btn"
                aria-label="返回收件箱"
                onClick={handleCloseMobileDetail}
                className="inline-flex min-h-[44px] shrink-0 items-center gap-1 border-0 bg-transparent px-1 text-[13px] font-medium text-[var(--foreground,var(--gs-text-strong))]"
              >
                <StudioIcon name="arrow-left" size="sm" strokeWidth={1.8} />
                <span>收件箱</span>
              </button>
              <span
                aria-hidden="true"
                className="shrink-0 text-[var(--faint-foreground,var(--gs-text-subtle))]"
              >
                ·
              </span>
              <h1 className="min-w-0 truncate text-[14px] font-semibold leading-5 text-[var(--foreground,var(--gs-text-strong))]">
                {selectedItem.title}
              </h1>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              {selectedItem.isRead ? (
                <button
                  type="button"
                  data-testid="inbox-detail-mark-unread-btn"
                  onClick={() => handleMarkItemUnread(selectedItem)}
                  className="inline-flex min-h-[44px] items-center gap-1 rounded-[8px] border-0 bg-transparent px-2.5 text-[12px] font-medium text-[var(--foreground,var(--gs-text-strong))]"
                >
                  <StudioIcon name="undo" size="xs" />
                  <span>未读</span>
                </button>
              ) : (
                <button
                  type="button"
                  data-testid="inbox-detail-mark-read-btn"
                  onClick={() =>
                    handleMarkItemRead(selectedItem, isAlertDetail ? "已知晓" : "已读")
                  }
                  className="inline-flex min-h-[44px] items-center gap-1 rounded-[8px] border-0 bg-[var(--muted-fill,var(--gs-surface-subtle))] px-3 text-[12px] font-medium text-[var(--foreground,var(--gs-text-strong))]"
                >
                  <StudioIcon name="check" size="xs" />
                  <span>{isAlertDetail ? "已知晓" : "已读"}</span>
                </button>
              )}
            </div>
          </header>
          <div className="gs-mob-suppress-inner-header flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden pb-[env(safe-area-inset-bottom,0px)]">
            {detailNode}
          </div>
          {renderUndoToast()}
        </div>
      );
    }

    return (
      <>
        {detailNode}
        {renderUndoToast()}
      </>
    );
  }

  if (mobileMode) {
    return (
      <div
        data-testid="turn-based-inbox-view"
        data-mobile-inbox="true"
        className="gs-v2-inbox-page"
      >
        {!shellHeaderMounted ? (
          <div
            data-testid="mobile-inbox-toolbar"
            className="gs-mob-inbox-toolbar"
          >
            <InlineMenu
              align="start"
              testId="inbox-filter-menu"
              trigger={(tp) => (
                <button
                  {...tp}
                  type="button"
                  data-testid="inbox-filter-trigger"
                  className="gs-mob-inbox-filter-btn"
                >
                  <span className="truncate">
                    {activeCategoryShortLabel} · {sortMode === "newest" ? "最新" : "优先级"}
                  </span>
                  <StudioIcon name="chevron-down" size="xs" className="shrink-0 opacity-70" />
                </button>
              )}
              items={[
                ...INBOX_CATEGORY_OPTIONS.map((opt) => ({
                  id: `cat-${opt.id}`,
                  label: categoryFilter === opt.id ? `✓ ${opt.label}` : opt.label,
                  testId: `inbox-category-${opt.id}`,
                  onSelect: () => setInboxCategoryFilter(opt.id),
                })),
                {
                  id: "sort-newest",
                  label: sortMode === "newest" ? "✓ 按最新排序" : "按最新排序",
                  dividerBefore: true,
                  onSelect: () => setInboxSortMode("newest"),
                },
                {
                  id: "sort-priority",
                  label: sortMode === "priority" ? "✓ 按优先级排序" : "按优先级排序",
                  onSelect: () => setInboxSortMode("priority"),
                },
              ]}
            />

            <div className="flex shrink-0 items-center gap-1">
              {allScopedActiveItems.length > 0 && !showReadHistory ? (
                <button
                  type="button"
                  data-testid="inbox-mark-all-read-btn"
                  disabled={markAllReadDisabled}
                  aria-label={onlyActionableRemaining ? "待拍板项需确认处理" : "全部已读"}
                  title={onlyActionableRemaining ? "待拍板项需确认处理" : "全部已读"}
                  onClick={handleMarkAllRead}
                  className="gs-mob-icon-btn text-[var(--foreground,var(--gs-text-strong))] disabled:opacity-40"
                >
                  <StudioIcon name="check-check" size="sm" strokeWidth={1.7} />
                </button>
              ) : null}
              <button
                type="button"
                data-testid="inbox-refresh-btn"
                aria-label="刷新收件箱"
                title="刷新收件箱"
                onClick={handleRefresh}
                className="gs-mob-icon-btn"
              >
                <StudioIcon name="refresh" size="sm" spin={loading} strokeWidth={1.6} />
              </button>
            </div>
          </div>
        ) : null}

        <div
          ref={mobileScrollRef}
          data-mobile-scroll-root="true"
          className="gs-v2-inbox-scroll"
        >
          <div
            className={`flex w-full flex-col gap-4 px-3 py-3 pb-[max(24px,env(safe-area-inset-bottom,0px))]${
              totalVisibleInSectionView === 0 ? " min-h-full justify-center" : ""
            }`}
          >
            {error ? (
              <div
                role="alert"
                data-testid="inbox-error-banner"
                className="gs-callout gs-callout-danger rounded-[10px] px-3 py-2 text-[12px]"
              >
                {error}
              </div>
            ) : null}

            {totalVisibleInSectionView === 0 ? (
              <div
                data-testid="triage-empty-state"
                className="flex flex-col items-center justify-center gap-3 py-10 text-center"
              >
                <span
                  className={`inline-flex h-[52px] w-[52px] items-center justify-center rounded-full ${
                    showReadHistory || (effectiveScope === "current_project" && !currentProjectId)
                      ? "bg-[var(--muted-fill,var(--gs-surface-subtle))] text-[var(--muted-foreground,var(--gs-text-muted))]"
                      : "bg-[var(--success-soft,var(--gs-success-soft))] text-[var(--success,var(--gs-success))]"
                  }`}
                >
                  <StudioIcon
                    name={showReadHistory ? "history" : "check"}
                    size="lg"
                  />
                </span>
                <div className="space-y-1">
                  <div className="text-[15px] font-semibold text-[var(--foreground,var(--gs-text-strong))]">
                    {effectiveScope === "current_project" && !currentProjectId
                      ? "请先选择项目"
                      : showReadHistory
                        ? "暂无已读历史"
                        : "收件箱已清空"}
                  </div>
                  <p className="m-0 max-w-[300px] text-[13px] leading-[19px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                    {effectiveScope === "current_project" && !currentProjectId
                      ? "点击左上角切换项目，或切换到全部项目查看待办。"
                      : showReadHistory
                        ? "已处理的拍板与交付报告会自动归档至此。"
                        : effectiveScope === "current_project" && otherProjectsUnreadCount > 0
                          ? `其余项目仍有 ${otherProjectsUnreadCount} 项未读消息`
                          : "待我拍板、已完成交付与异常提醒会按优先级汇集于此。"}
                  </p>
                </div>
                <div className="mt-1 flex w-full max-w-[280px] flex-col gap-2">
                  {!showReadHistory &&
                  effectiveScope === "current_project" &&
                  otherProjectsUnreadCount > 0 &&
                  v3?.selectAllProjectsScope ? (
                    <button
                      type="button"
                      data-testid="inbox-empty-view-all-btn"
                      onClick={() => v3.selectAllProjectsScope()}
                      className="gs-mob-inbox-opt-btn gs-mob-inbox-opt-btn-pri"
                    >
                      切换到全部项目
                    </button>
                  ) : null}
                  {!showReadHistory ? (
                    <button
                      type="button"
                      data-testid="inbox-empty-view-history-btn"
                      onClick={() => setInboxCategoryFilter("read_history")}
                      className="gs-mob-inbox-opt-btn"
                    >
                      <StudioIcon name="history" size="xs" />
                      <span>查看已读历史</span>
                    </button>
                  ) : null}
                </div>
              </div>
            ) : showReadHistory ? (
              <section data-testid="inbox-section-read-history" aria-label="已读历史">
                <div className="gs-v2-ib-sec-head">
                  <span className="gs-v2-ib-sec-title">
                    <span className="gs-v2-ib-dot gs-v2-ib-dot-faint" aria-hidden="true" />
                    <span>已读历史</span>
                    <span className="tabular-nums" data-testid="inbox-count-read-history">
                      {readHistoryItems.length}
                    </span>
                  </span>
                </div>
                <div className="gs-v2-ib-list-box gs-mob-elevated-card">
                  {readHistoryItems.map((item) => (
                    <div
                      key={item.id}
                      data-testid={`inbox-read-item-${item.id}`}
                      className="gs-mob-inbox-row"
                    >
                      <button
                        type="button"
                        onClick={() => setSelectedInboxItemId(item.id)}
                        className="gs-mob-inbox-row-main"
                      >
                        <span className="gs-v2-ib-dot gs-v2-ib-dot-faint" aria-hidden="true" />
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-[14px] font-medium leading-5 text-[var(--muted-foreground)]">
                            {item.title}
                          </div>
                          <div className="truncate text-[12px] leading-4 text-[var(--muted-foreground)] tabular-nums">
                            {item.projectName} · {item.readActionLabel ?? "已读"}
                            {item.readAt ? ` · ${formatRelativeClock(item.readAt)}` : ""}
                          </div>
                        </div>
                      </button>
                      <button
                        type="button"
                        data-testid={`inbox-mark-unread-${item.id}`}
                        aria-label="标为未读"
                        onClick={() => handleMarkItemUnread(item)}
                        className="gs-mob-inbox-check-btn"
                      >
                        <StudioIcon name="undo" size="sm" />
                      </button>
                    </div>
                  ))}
                </div>
              </section>
            ) : (
              <>
                {showNeedsMe && (visibleNeedsMeItems.length > 0 || hasRichGateCards) ? (
                  <section
                    data-testid="inbox-section-needs-me"
                    aria-label="待我拍板"
                    className="flex flex-col gap-2.5"
                  >
                    <div className="gs-v2-ib-sec-head mb-0">
                      <span className="gs-v2-ib-sec-title">
                        <span className="gs-v2-ib-dot gs-v2-ib-dot-warn" aria-hidden="true" />
                        <span>待我拍板</span>
                        <span className="tabular-nums" data-testid="inbox-count-needs-me">
                          {scopedCounts.needsMe}
                        </span>
                      </span>
                    </div>

                    {hasRichGateCards ? (
                      <div
                        data-testid="inbox-rich-cards-slot"
                        className="flex flex-col gap-2.5"
                      >
                        <InboxCardsView
                          compact
                          only="gates"
                          hiddenIds={hiddenOrReadSet}
                          projectIdOverride={richProjectFilter}
                        />
                      </div>
                    ) : null}

                    {visibleNeedsMeItems.map((item, idx) => {
                      const options = item.options ?? [];
                      const primaryOpt = options[0] ?? {
                        label: getDefaultPrimaryLabel(item),
                        value: "confirm",
                        tone: "primary" as const,
                      };
                      const extraOptions = options.slice(1);
                      const isDispatch = item.sourceKind === "dispatch_decision";
                      const isWorkItem = item.sourceKind === "work_item";
                      const replyVisible = Boolean(expandedReplyIds[item.id]);
                      const draft = replyDrafts[item.id] ?? "";
                      const firstArtifactId = item.artifactIds?.[0] ?? null;

                      return (
                        <article
                          key={item.id}
                          data-testid={`inbox-item-${item.id}`}
                          data-source={item.sourceKind}
                          className="gs-mob-inbox-card"
                        >
                          <div
                            data-testid={
                              isDispatch
                                ? `triage-decision-${item.rawEntityId}`
                                : isWorkItem
                                  ? `triage-work-item-${item.rawEntityId}`
                                  : undefined
                            }
                            className="flex min-w-0 flex-col gap-2"
                          >
                            <div className="gs-v2-ib-meta tabular-nums">
                              <StatusDot tone="warning" size={6} />
                              <span className="font-medium text-[var(--foreground,var(--gs-text-strong))]">
                                {item.projectName}
                              </span>
                              {item.itemKey ? (
                                <>
                                  <span aria-hidden="true" className="opacity-50">·</span>
                                  <span className="font-mono">
                                    {normalizeWorkItemKey(item.itemKey)}
                                  </span>
                                </>
                              ) : null}
                              {item.authorName ? (
                                <>
                                  <span aria-hidden="true" className="opacity-50">·</span>
                                  <span>{item.authorName}</span>
                                </>
                              ) : null}
                              {item.timestamp > 0 ? (
                                <>
                                  <span aria-hidden="true" className="opacity-50">·</span>
                                  <span>{formatRelativeClock(item.timestamp)}</span>
                                </>
                              ) : null}
                            </div>

                            <button
                              type="button"
                              data-testid={`inbox-open-context-${item.id}`}
                              onClick={() => setSelectedInboxItemId(item.id)}
                              className="border-0 bg-transparent p-0 text-left text-[15px] font-semibold leading-[21px] text-[var(--foreground,var(--gs-text-strong))]"
                            >
                              {item.title}
                            </button>

                            {item.summary ? (
                              <p className="m-0 line-clamp-2 text-[13px] leading-[19px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                                {stripInlineMarkdownPreview(item.summary)}
                              </p>
                            ) : null}

                            {firstArtifactId ? (
                              <div className="overflow-hidden rounded-[8px] bg-[var(--muted-fill,var(--gs-surface-subtle))]">
                                <img
                                  src={artifactRawUrl(firstArtifactId)}
                                  alt={item.title}
                                  loading="lazy"
                                  className="max-h-[140px] w-full object-cover"
                                  onError={(ev) => {
                                    ev.currentTarget.style.display = "none";
                                  }}
                                />
                              </div>
                            ) : null}

                            <div className="flex flex-col gap-2 pt-1">
                              <button
                                type="button"
                                data-testid={`inbox-action-primary-${item.id}`}
                                onClick={() =>
                                  handleTriggerAction(item, primaryOpt.value, primaryOpt.label)
                                }
                                className={`gs-mob-inbox-opt-btn ${
                                  primaryOpt.tone === "danger"
                                    ? "gs-mob-inbox-opt-btn-danger"
                                    : primaryOpt.tone === "primary" || idx === 0
                                      ? "gs-mob-inbox-opt-btn-pri"
                                      : ""
                                }`}
                              >
                                {primaryOpt.label}
                              </button>
                              {extraOptions.length > 0 ? (
                                <div
                                  className={
                                    extraOptions.length === 2
                                      ? "grid grid-cols-2 gap-2"
                                      : "flex flex-col gap-2"
                                  }
                                >
                                  {extraOptions.map((opt, optIdx) => (
                                    <button
                                      key={opt.value}
                                      type="button"
                                      data-testid={
                                        optIdx === 0
                                          ? `inbox-action-secondary-${item.id}`
                                          : `inbox-action-extra-${item.id}-${optIdx}`
                                      }
                                      onClick={() =>
                                        handleTriggerAction(item, opt.value, opt.label)
                                      }
                                      className={`gs-mob-inbox-opt-btn ${
                                        opt.tone === "danger" ? "gs-mob-inbox-opt-btn-danger" : ""
                                      }`}
                                    >
                                      {opt.label}
                                    </button>
                                  ))}
                                </div>
                              ) : null}
                            </div>

                            {replyVisible ? (
                              <form
                                className="flex items-center gap-2 pt-1"
                                onSubmit={(ev) => {
                                  ev.preventDefault();
                                  if (!draft.trim()) return;
                                  handleTriggerAction(item, "", "已发送回复", draft);
                                }}
                              >
                                <input
                                  type="text"
                                  data-testid={
                                    isDispatch
                                      ? `decision-input-${item.rawEntityId}`
                                      : `inbox-reply-input-${item.id}`
                                  }
                                  value={draft}
                                  onChange={(ev) =>
                                    setReplyDrafts((prev) => ({
                                      ...prev,
                                      [item.id]: ev.target.value,
                                    }))
                                  }
                                  placeholder="补充说明或直接回复…"
                                  className="h-[44px] min-w-0 flex-1 rounded-[10px] border-0 bg-[var(--muted-fill,var(--gs-surface-subtle))] px-3 text-[16px] text-[var(--foreground,var(--gs-text))] outline-none shadow-[inset_0_0_0_1px_var(--input-border,var(--gs-border))]"
                                />
                                <button
                                  type="submit"
                                  data-testid={
                                    isDispatch
                                      ? `decision-submit-${item.rawEntityId}`
                                      : `inbox-reply-submit-${item.id}`
                                  }
                                  disabled={!draft.trim()}
                                  className="inline-flex min-h-[44px] shrink-0 items-center justify-center rounded-[10px] border-0 bg-[var(--primary,var(--gs-accent))] px-4 text-[13px] font-semibold text-[var(--primary-foreground,var(--gs-accent-fg))] disabled:opacity-45"
                                >
                                  发送
                                </button>
                              </form>
                            ) : null}

                            <div className="flex items-center justify-between border-t border-[var(--border,var(--gs-border))] pt-1">
                              <button
                                type="button"
                                data-testid={`inbox-expand-reply-${item.id}`}
                                onClick={() =>
                                  setExpandedReplyIds((prev) => ({
                                    ...prev,
                                    [item.id]: !prev[item.id],
                                  }))
                                }
                                className="gs-mob-inbox-micro-btn"
                              >
                                <StudioIcon name="message" size="xs" />
                                <span>{replyVisible ? "收起回复" : "补充回复"}</span>
                              </button>
                              <button
                                type="button"
                                data-testid={`inbox-snooze-${item.id}`}
                                onClick={() => handleSnooze(item)}
                                className="gs-mob-inbox-micro-btn"
                              >
                                <StudioIcon name="clock" size="xs" />
                                <span>稍后</span>
                              </button>
                            </div>
                          </div>
                        </article>
                      );
                    })}
                  </section>
                ) : null}

                {showUpdates && filteredScopedSections.updates.length > 0 ? (
                  <section data-testid="inbox-section-updates" aria-label="已完成交付">
                    <div className="gs-v2-ib-sec-head">
                      <span className="gs-v2-ib-sec-title">
                        <span className="gs-v2-ib-dot gs-v2-ib-dot-success" aria-hidden="true" />
                        <span>已完成交付</span>
                        <span className="tabular-nums" data-testid="inbox-count-updates">
                          {scopedCounts.updates}
                        </span>
                      </span>
                    </div>
                    <div className="gs-v2-ib-list-box gs-mob-elevated-card">
                      {filteredScopedSections.updates.map((item) => (
                        <div
                          key={item.id}
                          data-testid={`inbox-item-${item.id}`}
                          className="gs-mob-inbox-row"
                        >
                          <button
                            type="button"
                            data-testid={`inbox-open-update-${item.id}`}
                            onClick={() => setSelectedInboxItemId(item.id)}
                            className="gs-mob-inbox-row-main"
                          >
                            <span className="gs-v2-ib-dot gs-v2-ib-dot-success" aria-hidden="true" />
                            <div className="min-w-0 flex-1">
                              <div className="truncate text-[14px] font-medium leading-5 text-[var(--foreground,var(--gs-text-strong))]">
                                {item.title}
                              </div>
                              <div className="mt-0.5 flex min-w-0 items-center gap-1 text-[12px] leading-4 text-[var(--muted-foreground,var(--gs-text-muted))] tabular-nums">
                                <span className="min-w-0 truncate">
                                  {effectiveScope === "current_project"
                                    ? item.summary
                                      ? stripInlineMarkdownPreview(item.summary)
                                      : item.projectName
                                    : `${item.projectName}${item.summary ? ` · ${stripInlineMarkdownPreview(item.summary)}` : ""}`}
                                </span>
                                {item.timestamp > 0 ? (
                                  <span className="shrink-0 whitespace-nowrap">
                                    {`· ${formatRelativeClock(item.timestamp)}`}
                                  </span>
                                ) : null}
                              </div>
                            </div>
                          </button>
                          <button
                            type="button"
                            data-testid={`inbox-mark-read-${item.id}`}
                            aria-label="标为已读"
                            onClick={() => handleMarkItemRead(item, "已读")}
                            className="gs-mob-inbox-check-btn"
                          >
                            <StudioIcon name="check" size="sm" strokeWidth={1.8} />
                          </button>
                        </div>
                      ))}
                    </div>
                  </section>
                ) : null}

                {showAlerts && (visibleAlertItems.length > 0 || hasRichBlockerCards) ? (
                  <section
                    data-testid="inbox-section-alerts"
                    aria-label="异常提醒"
                    className="flex flex-col gap-2"
                  >
                    <div className="gs-v2-ib-sec-head mb-0">
                      <span className="gs-v2-ib-sec-title">
                        <span className="gs-v2-ib-dot gs-v2-ib-dot-danger" aria-hidden="true" />
                        <span>异常提醒</span>
                        <span className="tabular-nums" data-testid="inbox-count-alerts">
                          {scopedCounts.alerts}
                        </span>
                      </span>
                    </div>

                    {hasRichBlockerCards ? (
                      <div
                        data-testid="inbox-rich-blockers-slot"
                        className="flex flex-col gap-2.5"
                      >
                        <InboxCardsView
                          compact
                          only="blockers"
                          hiddenIds={hiddenOrReadSet}
                          projectIdOverride={richProjectFilter}
                        />
                      </div>
                    ) : null}

                    {visibleAlertItems.length > 0 ? (
                      <div className="gs-v2-ib-list-box gs-mob-elevated-card">
                        {visibleAlertItems.map((item) => (
                          <div
                            key={item.id}
                            data-testid={`inbox-item-${item.id}`}
                            className="flex flex-col gap-2 border-b border-[var(--border,var(--gs-border))] p-3 last:border-b-0"
                          >
                            <button
                              type="button"
                              onClick={() => setSelectedInboxItemId(item.id)}
                              className="gs-mob-inbox-row-main"
                            >
                              <span
                                className={`gs-v2-ib-dot ${
                                  item.isSnoozed ? "gs-v2-ib-dot-faint" : "gs-v2-ib-dot-danger"
                                }`}
                                aria-hidden="true"
                              />
                              <div className="min-w-0 flex-1">
                                <div className="truncate text-[14px] font-medium leading-5 text-[var(--foreground,var(--gs-text-strong))]">
                                  {item.title}
                                </div>
                                <div className="mt-0.5 line-clamp-2 text-[12px] leading-4 text-[var(--muted-foreground,var(--gs-text-muted))]">
                                  {item.projectName} · {item.isSnoozed ? "已暂缓" : item.sourceLabel}
                                  {item.summary ? ` · ${stripInlineMarkdownPreview(item.summary)}` : ""}
                                </div>
                              </div>
                            </button>
                            <div className="flex items-center gap-2">
                              {item.isSnoozed ? (
                                <button
                                  type="button"
                                  data-testid={`inbox-restore-${item.id}`}
                                  onClick={() => handleRestoreSnoozed(item.id)}
                                  className="gs-mob-inbox-opt-btn flex-1"
                                >
                                  <StudioIcon name="undo" size="xs" />
                                  <span>恢复</span>
                                </button>
                              ) : (
                                <>
                                  <button
                                    type="button"
                                    data-testid={`inbox-mark-read-${item.id}`}
                                    onClick={() => handleMarkItemRead(item, "已知晓")}
                                    className="gs-mob-inbox-opt-btn flex-1"
                                  >
                                    <StudioIcon name="check" size="xs" />
                                    <span>已知晓</span>
                                  </button>
                                  <button
                                    type="button"
                                    data-testid={`inbox-retry-${item.id}`}
                                    onClick={() => setSelectedInboxItemId(item.id)}
                                    className="gs-mob-inbox-opt-btn flex-1"
                                  >
                                    <StudioIcon name="retry" size="xs" />
                                    <span>重试</span>
                                  </button>
                                </>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    ) : null}
                  </section>
                ) : null}
              </>
            )}
          </div>
        </div>

        {renderUndoToast()}
      </div>
    );
  }

  return (
    <div data-testid="turn-based-inbox-view" className="gs-v2-inbox-page">
      {/* 48px Multica PageHeader */}
      <header
        data-testid="inbox-page-header"
        data-v2-page-header="true"
        data-v3-title-row="true"
        className="gs-v2-inbox-header h-[48px]"
      >
        <div className="gs-v2-inbox-header-left">
          
          <h1>收件箱</h1>
          <span
            data-testid="inbox-scope-label"
            className="hidden shrink-0 text-[12px] text-[var(--muted-foreground)] sm:inline"
          >
            · {scopeLabel}
          </span>
          {fromInboxAlias ? (
            <span
              data-testid="inbox-alias-note"
              className="text-[11px] leading-[15px] text-[var(--muted-foreground,var(--gs-text-muted))]"
            >
              · 已合并
            </span>
          ) : null}
          {!isCol2Open ? (
            <InlineMenu
              align="start"
              testId="inbox-filter-menu"
              trigger={(tp) => (
                <FilterTrigger
                  {...tp}
                  label={`${activeCategoryShortLabel} · ${sortMode === "newest" ? "最新" : "优先级"}`}
                  active={categoryFilter !== "all"}
                  testId="inbox-filter-trigger"
                />
              )}
              items={[
                ...INBOX_CATEGORY_OPTIONS.map((opt) => ({
                  id: `cat-${opt.id}`,
                  label: categoryFilter === opt.id ? `✓ ${opt.label}` : opt.label,
                  testId: `inbox-category-${opt.id}`,
                  onSelect: () => setInboxCategoryFilter(opt.id),
                })),
                {
                  id: "sort-newest",
                  label: sortMode === "newest" ? "✓ 按最新排序" : "按最新排序",
                  dividerBefore: true,
                  onSelect: () => setInboxSortMode("newest"),
                },
                {
                  id: "sort-priority",
                  label: sortMode === "priority" ? "✓ 按优先级排序" : "按优先级排序",
                  onSelect: () => setInboxSortMode("priority"),
                },
              ]}
            />
          ) : null}
          <StudioHelpTip
            testId="triage-help-tip"
            title={UI_HELP_COPY.triage.title}
            content={UI_HELP_COPY.triage.body}
          />
        </div>

        <div className="gs-v2-inbox-header-right gap-1">
          {!isCol2Open && allScopedActiveItems.length > 0 && !showReadHistory ? (
            <button
              type="button"
              data-testid="inbox-mark-all-read-btn"
              disabled={markAllReadDisabled}
              aria-label={markAllReadTooltip}
              title={markAllReadTooltip}
              onClick={handleMarkAllRead}
              className="gs-v2-ib-btn gs-v2-ib-btn-ghost-plain h-[28px] px-2 text-[12px] disabled:cursor-not-allowed disabled:opacity-50"
            >
              <StudioIcon name="check-check" size="xs" />
              <span>全部标为已读</span>
            </button>
          ) : null}
          <IconActionButton
            icon="refresh"
            label="刷新收件箱"
            testId="inbox-refresh-btn"
            loading={loading}
            onClick={handleRefresh}
          />
          <div className="hidden lg:inline-flex items-center">
            <RightDockUtilityCluster showDivider />
          </div>
        </div>
      </header>

      <div className="gs-v2-inbox-scroll">
        <div
          className={`gs-v2-inbox-wrap${totalVisibleInSectionView === 0 ? " gs-v2-inbox-wrap-centered" : ""}`}
        >
          {error ? (
            <div
              role="alert"
              data-testid="inbox-error-banner"
              className="gs-callout gs-callout-danger rounded-[10px] px-3 py-2 text-[12px]"
            >
              {error}
            </div>
          ) : null}

          {totalVisibleInSectionView === 0 ? (
            <div
              data-testid="triage-empty-state"
              className="flex flex-col items-center justify-center gap-2.5 py-8 text-center"
            >
              <StudioIcon
                name={showReadHistory ? "history" : "check-circle"}
                size="md"
                tone="muted"
              />
              <div className="text-[14px] font-semibold text-[var(--foreground)]">
                {effectiveScope === "current_project" && !currentProjectId
                  ? "请先选择项目"
                  : showReadHistory
                    ? "暂无已读历史"
                    : effectiveScope === "current_project" && currentProject
                      ? `${currentProject.name} · 收件箱已清空`
                      : "收件箱已清空"}
              </div>
              <p className="m-0 max-w-[360px] text-[12px] leading-[18px] text-[var(--muted-foreground)]">
                {effectiveScope === "current_project" && !currentProjectId
                  ? "在左上角切换项目，或选择「全部项目」查看跨项目待办"
                  : showReadHistory
                    ? "标为已读或已处理的拍板与交付报告会自动归档至此"
                    : effectiveScope === "current_project" && otherProjectsUnreadCount > 0
                      ? `其余项目仍有 ${otherProjectsUnreadCount} 项未读`
                      : "待拍板决策、已完成交付与异常提醒到达后会出现在这里"}
              </p>
              <div className="mt-1 flex flex-wrap items-center justify-center gap-2">
                {effectiveScope === "current_project" &&
                otherProjectsUnreadCount > 0 &&
                v3?.selectAllProjectsScope ? (
                  <button
                    type="button"
                    data-testid="inbox-empty-view-all-btn"
                    onClick={() => v3.selectAllProjectsScope()}
                    className="gs-v2-ib-btn gs-v2-ib-btn-pri h-[28px] px-3 text-[12px]"
                  >
                    查看全部项目
                  </button>
                ) : null}
                {!showReadHistory && readRecords.length > 0 ? (
                  <button
                    type="button"
                    data-testid="inbox-empty-view-history-btn"
                    onClick={() => setInboxCategoryFilter("read_history")}
                    className="gs-v2-ib-btn gs-v2-ib-btn-soft-pri h-[28px] px-3 text-[12px]"
                  >
                    <StudioIcon name="history" size="xs" />
                    <span>查看已读历史</span>
                  </button>
                ) : null}
              </div>
            </div>
          ) : showReadHistory ? (
            <section data-testid="inbox-section-read-history" aria-label="已读历史">
              <div className="gs-v2-ib-sec-head">
                <span className="gs-v2-ib-sec-title">
                  <span className="gs-v2-ib-dot gs-v2-ib-dot-faint" aria-hidden="true" />
                  <span>已读历史</span>
                  <span className="tabular-nums" data-testid="inbox-count-read-history">
                    {readHistoryItems.length}
                  </span>
                </span>
              </div>
              <div className="gs-v2-ib-list-box">
                {readHistoryItems.map((item) => (
                  <div
                    key={item.id}
                    data-testid={`inbox-read-item-${item.id}`}
                    className="gs-v2-ib-row gs-v2-ib-row-click"
                  >
                    <button
                      type="button"
                      onClick={() => setSelectedInboxItemId(item.id)}
                      className="gs-v2-ib-row-main"
                    >
                      <span className="gs-v2-ib-dot gs-v2-ib-dot-faint" aria-hidden="true" />
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-[13px] font-medium leading-[18px] text-[var(--muted-foreground)]">
                          {item.title}
                        </div>
                        <div className="truncate text-[12px] leading-4 text-[var(--muted-foreground)]">
                          {item.projectName} · {item.sourceLabel} · {item.readActionLabel ?? "已读"}
                        </div>
                      </div>
                    </button>
                    <div className="flex shrink-0 items-center gap-1">
                      <IconActionButton
                        icon="undo"
                        label="标为未读"
                        tooltip="标为未读"
                        testId={`inbox-mark-unread-${item.id}`}
                        onClick={() => handleMarkItemUnread(item)}
                      />
                      {item.readAt ? (
                        <span className="ml-0.5 text-[11px] tabular-nums text-[var(--muted-foreground)]">
                          {formatRelativeClock(item.readAt)}
                        </span>
                      ) : null}
                    </div>
                  </div>
                ))}
              </div>
            </section>
          ) : (
            <>
              {/* Section 1: 待我拍板 / 确认 (only rendered when non-empty) */}
              {showNeedsMe && (visibleNeedsMeItems.length > 0 || hasRichGateCards) ? (
                <section data-testid="inbox-section-needs-me" aria-label="待我拍板">
                  <div className="gs-v2-ib-sec-head">
                    <span className="gs-v2-ib-sec-title">
                      <span className="gs-v2-ib-dot gs-v2-ib-dot-warn" aria-hidden="true" />
                      <span>待我拍板</span>
                      <span className="tabular-nums" data-testid="inbox-count-needs-me">
                        {scopedCounts.needsMe}
                      </span>
                    </span>
                    <span className="gs-v2-ib-sec-hint">点击查看完整决策上下文</span>
                  </div>

                  {hasRichGateCards ? (
                    <div
                      data-testid="inbox-rich-cards-slot"
                      className="mb-2.5 flex flex-col gap-2.5"
                    >
                      <InboxCardsView
                        compact
                        only="gates"
                        hiddenIds={hiddenOrReadSet}
                        projectIdOverride={richProjectFilter}
                      />
                    </div>
                  ) : null}

                  {visibleNeedsMeItems.map((item, idx) => {
                    const options = item.options ?? [];
                    const primaryOpt = options[0] ?? {
                      label: getDefaultPrimaryLabel(item),
                      value: "confirm",
                      tone: "primary" as const,
                    };
                    const secondaryOpt = options[1] ?? null;
                    const isDispatch = item.sourceKind === "dispatch_decision";
                    const isWorkItem = item.sourceKind === "work_item";
                    const replyVisible = isDispatch || Boolean(expandedReplyIds[item.id]);
                    const draft = replyDrafts[item.id] ?? "";

                    return (
                      <div
                        key={item.id}
                        data-testid={`inbox-item-${item.id}`}
                        data-source={item.sourceKind}
                        className="gs-v2-ib-card gs-squircle"
                      >
                        <div
                          data-testid={
                            isDispatch
                              ? `triage-decision-${item.rawEntityId}`
                              : isWorkItem
                                ? `triage-work-item-${item.rawEntityId}`
                                : undefined
                          }
                          className="flex min-w-0 flex-1 flex-col gap-2 sm:flex-row sm:items-start sm:justify-between"
                        >
                          <div className="gs-v2-ib-card-body">
                            <div className="gs-v2-ib-meta">
                              <StatusDot tone="warning" size={6} />
                              <span>{item.projectName}</span>
                              {item.itemKey ? (
                                <>
                                  <span aria-hidden="true" className="opacity-50">·</span>
                                  <span className="font-mono tabular-nums text-[var(--muted-foreground)]">
                                    {normalizeWorkItemKey(item.itemKey)}
                                  </span>
                                </>
                              ) : null}
                              <span aria-hidden="true" className="opacity-50">·</span>
                              <span>{item.sourceLabel}</span>
                              {item.authorName ? (
                                <>
                                  <span aria-hidden="true" className="opacity-50">·</span>
                                  <span>{item.authorName}</span>
                                </>
                              ) : null}
                              {item.timestamp > 0 ? (
                                <>
                                  <span aria-hidden="true" className="opacity-50">·</span>
                                  <span className="tabular-nums text-[var(--muted-foreground)]">
                                    {formatRelativeClock(item.timestamp)}
                                  </span>
                                </>
                              ) : null}
                            </div>

                            <button
                              type="button"
                              data-testid={`inbox-open-context-${item.id}`}
                              onClick={() => setSelectedInboxItemId(item.id)}
                              className="gs-v2-ib-title-btn"
                            >
                              {item.title}
                            </button>

                            {item.summary ? (
                              <p className="gs-v2-ib-sub">{stripInlineMarkdownPreview(item.summary)}</p>
                            ) : null}

                            {replyVisible ? (
                              <form
                                className="gs-v2-ib-reply-row"
                                onSubmit={(ev) => {
                                  ev.preventDefault();
                                  if (!draft.trim()) return;
                                  handleTriggerAction(item, "", "已发送回复", draft);
                                }}
                              >
                                <input
                                  type="text"
                                  data-testid={
                                    isDispatch
                                      ? `decision-input-${item.rawEntityId}`
                                      : `inbox-reply-input-${item.id}`
                                  }
                                  value={draft}
                                  onChange={(ev) =>
                                    setReplyDrafts((prev) => ({
                                      ...prev,
                                      [item.id]: ev.target.value,
                                    }))
                                  }
                                  placeholder="补充说明或直接回复…"
                                  className="gs-v2-ib-reply-input"
                                />
                                <button
                                  type="submit"
                                  data-variant="primary"
                                  data-testid={
                                    isDispatch
                                      ? `decision-submit-${item.rawEntityId}`
                                      : `inbox-reply-submit-${item.id}`
                                  }
                                  disabled={!draft.trim()}
                                  className="gs-v2-ib-btn gs-v2-ib-btn-pri"
                                >
                                  发送
                                </button>
                              </form>
                            ) : null}
                          </div>

                          <div className="gs-v2-ib-actions">
                            <button
                              type="button"
                              data-testid={`inbox-action-primary-${item.id}`}
                              onClick={() =>
                                handleTriggerAction(item, primaryOpt.value, primaryOpt.label)
                              }
                              className={`gs-v2-ib-btn ${
                                primaryOpt.tone === "danger"
                                  ? "gs-v2-ib-btn-danger"
                                  : idx === 0
                                    ? "gs-v2-ib-btn-pri"
                                    : "gs-v2-ib-btn-soft-pri"
                              }`}
                            >
                              {primaryOpt.label}
                            </button>
                            {secondaryOpt ? (
                              <button
                                type="button"
                                data-testid={`inbox-action-secondary-${item.id}`}
                                onClick={() =>
                                  handleTriggerAction(
                                    item,
                                    secondaryOpt.value,
                                    secondaryOpt.label,
                                  )
                                }
                                className={`gs-v2-ib-btn ${
                                  secondaryOpt.tone === "danger"
                                    ? "gs-v2-ib-btn-danger"
                                    : "gs-v2-ib-btn-soft-pri"
                                }`}
                              >
                                {secondaryOpt.label}
                              </button>
                            ) : null}
                            <IconActionButton
                              icon="clock"
                              label="稍后处理"
                              testId={`inbox-snooze-${item.id}`}
                              onClick={() => handleSnooze(item)}
                            />
                            {(isWorkItem && !replyVisible) || options.length > 2 ? (
                              <InlineMenu
                                align="end"
                                trigger={(tp) => (
                                  <IconActionButton
                                    {...tp}
                                    icon="more-horizontal"
                                    label="更多动作"
                                    testId={`inbox-more-${item.id}`}
                                  />
                                )}
                                items={[
                                  ...options.slice(2).map((extra) => ({
                                    id: extra.value,
                                    label: extra.label,
                                    tone: extra.tone === "danger" ? ("danger" as const) : ("default" as const),
                                    onSelect: () => handleTriggerAction(item, extra.value, extra.label),
                                  })),
                                  ...(isWorkItem && !replyVisible
                                    ? [
                                        {
                                          id: "expand-reply",
                                          label: "补充说明",
                                          icon: "message" as const,
                                          testId: `inbox-expand-reply-${item.id}`,
                                          onSelect: () =>
                                            setExpandedReplyIds((prev) => ({
                                              ...prev,
                                              [item.id]: true,
                                            })),
                                        },
                                      ]
                                    : []),
                                  {
                                    id: "open-inline",
                                    label: "查看完整上下文",
                                    icon: "file-text" as const,
                                    onSelect: () => setSelectedInboxItemId(item.id),
                                  },
                                  {
                                    id: "open-context",
                                    label: "在辅助面板对照",
                                    icon: "external-link",
                                    onSelect: () => handleOpenContext(item.contextTarget),
                                  },
                                ]}
                              />
                            ) : null}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </section>
              ) : null}

              {/* Section 2: 已完成交付 (only rendered when non-empty) */}
              {showUpdates && filteredScopedSections.updates.length > 0 ? (
                <section data-testid="inbox-section-updates" aria-label="已完成交付">
                  <div className="gs-v2-ib-sec-head">
                    <span className="gs-v2-ib-sec-title">
                      <span className="gs-v2-ib-dot gs-v2-ib-dot-success" aria-hidden="true" />
                      <span>已完成交付</span>
                      <span className="tabular-nums" data-testid="inbox-count-updates">
                        {scopedCounts.updates}
                      </span>
                    </span>
                    <span className="gs-v2-ib-sec-hint">点击查看完整交付报告</span>
                  </div>
                  <div className="gs-v2-ib-list-box">
                    {filteredScopedSections.updates.map((item) => (
                      <div
                        key={item.id}
                        data-testid={`inbox-item-${item.id}`}
                        className="gs-v2-ib-row gs-v2-ib-row-click"
                      >
                        <button
                          type="button"
                          data-testid={`inbox-open-update-${item.id}`}
                          onClick={() => setSelectedInboxItemId(item.id)}
                          className="gs-v2-ib-row-main"
                        >
                          <span className="gs-v2-ib-dot gs-v2-ib-dot-success" aria-hidden="true" />
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-[13px] font-medium leading-[18px] text-[var(--foreground,var(--gs-text-strong))]">
                              {item.title}
                            </div>
                            <div className="truncate text-[12px] leading-4 text-[var(--muted-foreground,var(--gs-text-muted))]">
                              {item.projectName} · {stripInlineMarkdownPreview(item.summary)}
                            </div>
                          </div>
                        </button>
                        <div className="flex shrink-0 items-center gap-1">
                          {item.diffTarget ? (
                            <IconActionButton
                              icon="file-diff"
                              label="查看 Diff"
                              testId={`inbox-open-diff-${item.id}`}
                              onClick={() => handleOpenContext(item.diffTarget!)}
                            />
                          ) : null}
                          {item.previewTarget ? (
                            <IconActionButton
                              icon="gamepad"
                              label="预览"
                              testId={`inbox-open-preview-${item.id}`}
                              onClick={() => handleOpenContext(item.previewTarget!)}
                            />
                          ) : null}
                          <button
                            type="button"
                            data-testid={`inbox-mark-read-${item.id}`}
                            aria-label="标为已读"
                            onClick={() => handleMarkItemRead(item, "已读")}
                            className="gs-v2-ib-btn gs-v2-ib-btn-soft-pri h-[24px] px-2 text-[11px]"
                          >
                            <StudioIcon name="check" size="xs" />
                            <span>标为已读</span>
                          </button>
                          {item.timestamp > 0 ? (
                            <span className="ml-0.5 text-[11px] tabular-nums text-[var(--muted-foreground,var(--gs-text-muted))]">
                              {formatRelativeClock(item.timestamp)}
                            </span>
                          ) : null}
                        </div>
                      </div>
                    ))}
                  </div>
                </section>
              ) : null}

              {/* Section 3: 异常与失败提醒 (only rendered when non-empty) */}
              {showAlerts && (visibleAlertItems.length > 0 || hasRichBlockerCards) ? (
                <section data-testid="inbox-section-alerts" aria-label="异常提醒">
                  <div className="gs-v2-ib-sec-head">
                    <span className="gs-v2-ib-sec-title">
                      <span className="gs-v2-ib-dot gs-v2-ib-dot-danger" aria-hidden="true" />
                      <span>异常提醒</span>
                      <span className="tabular-nums" data-testid="inbox-count-alerts">
                        {scopedCounts.alerts}
                      </span>
                    </span>
                  </div>

                  {hasRichBlockerCards ? (
                    <div
                      data-testid="inbox-rich-blockers-slot"
                      className="mb-2.5 flex flex-col gap-2.5"
                    >
                      <InboxCardsView
                        compact
                        only="blockers"
                        hiddenIds={hiddenOrReadSet}
                        projectIdOverride={richProjectFilter}
                      />
                    </div>
                  ) : null}

                  {visibleAlertItems.length > 0 ? (
                    <div className="gs-v2-ib-list-box">
                      {visibleAlertItems.map((item) => (
                        <div
                          key={item.id}
                          data-testid={`inbox-item-${item.id}`}
                          className="gs-v2-ib-row gs-v2-ib-row-click"
                        >
                          <button
                            type="button"
                            onClick={() => setSelectedInboxItemId(item.id)}
                            className="gs-v2-ib-row-main"
                          >
                            <span
                              className={`gs-v2-ib-dot ${
                                item.isSnoozed ? "gs-v2-ib-dot-faint" : "gs-v2-ib-dot-danger"
                              }`}
                              aria-hidden="true"
                            />
                            <div className="min-w-0 flex-1">
                              <div className="truncate text-[13px] font-medium leading-[18px] text-[var(--foreground,var(--gs-text-strong))]">
                                {item.title}
                              </div>
                              <div className="truncate text-[12px] leading-4 text-[var(--muted-foreground,var(--gs-text-muted))]">
                                {item.projectName} · {item.isSnoozed ? "已暂缓" : item.sourceLabel}
                                {item.summary ? ` · ${stripInlineMarkdownPreview(item.summary)}` : ""}
                              </div>
                            </div>
                          </button>
                          <div className="flex shrink-0 items-center gap-1">
                            {item.isSnoozed ? (
                              <IconActionButton
                                icon="undo"
                                label="恢复至待处理"
                                testId={`inbox-restore-${item.id}`}
                                onClick={() => handleRestoreSnoozed(item.id)}
                              />
                            ) : (
                              <button
                                type="button"
                                data-testid={`inbox-mark-read-${item.id}`}
                                aria-label="已知晓"
                                onClick={() => handleMarkItemRead(item, "已知晓")}
                                className="gs-v2-ib-btn gs-v2-ib-btn-soft-pri h-[24px] px-2 text-[11px]"
                              >
                                <StudioIcon name="check" size="xs" />
                                <span>已知晓</span>
                              </button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : null}
                </section>
              ) : null}
            </>
          )}
        </div>
      </div>

      {renderUndoToast()}
    </div>
  );
}

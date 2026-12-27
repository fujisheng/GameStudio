import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, type ProjectDispatchThread } from "../../../lib/api";
import { lazyWithRetry } from "../../../lib/lazy-with-retry";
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
  Col2RestoreTrigger,
  setInboxCategoryFilter,
  useInboxCategoryFilter,
  type InboxCategoryFilter,
} from "../shell/Col2DomainHost";
import "../../../styles/v3/inbox.css";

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
}: TurnBasedInboxViewProps = {}) {
  const studio = useOptionalStudio();
  const v3 = useOptionalWorkspaceV3();
  const rightDock = useOptionalRightDockActions();
  const inboxStore = useInboxCol2Store();
  const categoryFilter = useInboxCategoryFilter();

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
    syncInboxRemoteData({ loading: true, error: null });
    try {
      const [orgRes, boardRes] = await Promise.all([
        typeof api.getPersonalOrgInbox === "function"
          ? api.getPersonalOrgInbox(false).catch(() => null)
          : Promise.resolve(null),
        typeof api.getGlobalDispatchBoard === "function"
          ? api.getGlobalDispatchBoard({ limit: 30 }).catch(() => null)
          : Promise.resolve(null),
      ]);
      if (!mountedRef.current) return;
      const patch: Parameters<typeof syncInboxRemoteData>[0] = {};
      if (orgRes && typeof orgRes === "object") {
        patch.personalInbox = {
          needsYouItems: Array.isArray(orgRes.needsYouItems) ? orgRes.needsYouItems : [],
          assignedToMeItems: Array.isArray(orgRes.assignedToMeItems) ? orgRes.assignedToMeItems : [],
          deliveries: Array.isArray(orgRes.deliveries) ? orgRes.deliveries : [],
          directorDigests: Array.isArray(orgRes.directorDigests) ? orgRes.directorDigests : [],
          pendingMemberProposals: Array.isArray(orgRes.pendingMemberProposals)
            ? orgRes.pendingMemberProposals
            : [],
        };
      }
      if (boardRes && typeof boardRes === "object") {
        patch.runningJobs = Array.isArray(boardRes.tasks) ? boardRes.tasks : [];
        patch.recentReports = Array.isArray(boardRes.recentReports) ? boardRes.recentReports : [];
      }
      syncInboxRemoteData(patch);
    } catch (err) {
      if (mountedRef.current) {
        setInboxError(err instanceof Error ? err.message : "加载收件箱失败");
      }
    } finally {
      if (mountedRef.current) {
        syncInboxRemoteData({ loading: false });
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
        sortMode,
      }),
    [
      combinedNeedsYouItems,
      hiddenPendingIds,
      personalInbox.assignedToMeItems,
      personalInbox.directorDigests,
      projectNameById,
      readIds,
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
    restoreReadInboxItem(item.id);
  };

  const handleMarkAllRead = () => {
    if (allScopedActiveItems.length === 0) return;
    const previousSelectedId = selectedItemId;
    setSelectedInboxItemId(null);
    scheduleInboxUndoAction(
      {
        id: `mark-all-${Date.now()}`,
        item: allScopedActiveItems[0]!,
        items: allScopedActiveItems,
        kind: "mark_all_read",
        label: `已将 ${allScopedActiveItems.length} 项标为已读`,
        projectIdScope: effectiveScope === "current_project" ? (currentProjectId ?? null) : null,
        previousSelectedId,
        onCommitted: async () => {
          await Promise.allSettled([
            loadInboxData(),
            v3?.refreshOrgInbox?.(),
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

  const renderToastText = () => {
    if (!pendingUndo) return "";
    if (pendingUndo.kind === "snooze") return `已暂缓「${pendingUndo.item.title}」`;
    if (pendingUndo.kind === "mark_all_read") {
      return `已将 ${pendingUndo.items?.length ?? 0} 项标为已读`;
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
        className="gs-v2-ib-toast"
      >
        <span className="truncate">{renderToastText()}</span>
        <button
          type="button"
          data-testid="inbox-undo-button"
          onClick={() => undoInboxAction()}
          className="gs-v2-ib-toast-undo"
        >
          撤销
        </button>
      </div>
    ) : null;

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

    return (
      <>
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
              onBack={() => setSelectedInboxItemId(null)}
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
              onBack={() => setSelectedInboxItemId(null)}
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
        {renderUndoToast()}
      </>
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
          <Col2RestoreTrigger slotMode="inline" />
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
              onClick={handleMarkAllRead}
              className="gs-v2-ib-btn gs-v2-ib-btn-ghost-plain h-[28px] px-2 text-[12px]"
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
                    : effectiveScope === "current_project" && allSections.needs_me.length > 0
                      ? `其余项目仍有 ${allSections.needs_me.length} 项待拍板`
                      : "待拍板决策、已完成交付与异常提醒到达后会出现在这里"}
              </p>
              <div className="mt-1 flex flex-wrap items-center justify-center gap-2">
                {effectiveScope === "current_project" &&
                allSections.needs_me.length > 0 &&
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

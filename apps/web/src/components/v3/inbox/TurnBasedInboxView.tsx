import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, type ProjectDispatchThread } from "../../../lib/api";
import { useOptionalRightDockActions } from "../../../lib/right-dock";
import { useOptionalStudio } from "../../../lib/store";
import { UI_HELP_COPY } from "../../../lib/ui-help-copy";
import {
  buildTurnBasedInbox,
  countTurnBasedInbox,
  filterTurnBasedInboxByScope,
  INBOX_UNDO_WINDOW_MS,
  removePendingHiddenInboxId,
  usePendingHiddenInboxIds,
  useSnoozedInboxIds,
  type InboxContextTarget,
  type InboxRunningJobLike,
  type InboxScope,
  type TurnBasedInboxItem,
} from "../../../lib/v3/inbox-sections";
import {
  reconcileResolvedIds,
  registerInboxCol3Mount,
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

const INBOX_CATEGORY_OPTIONS: ReadonlyArray<{
  id: InboxCategoryFilter;
  label: string;
  shortLabel: string;
}> = [
  { id: "all", label: "全部汇报与待办", shortLabel: "全部类别" },
  { id: "decisions", label: "待我拍板 / 确认", shortLabel: "待拍板" },
  { id: "deliveries", label: "任务完成与新交付", shortLabel: "新交付" },
  { id: "blockers", label: "关键阻塞与异常", shortLabel: "阻塞异常" },
  { id: "resolved", label: "已处理", shortLabel: "已处理" },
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
  if (diffMin < 60) return `${diffMin} 分钟前`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr} 小时前`;
  return `${Math.floor(diffHr / 24)} 天前`;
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

function getSectionLabel(section: TurnBasedInboxItem["section"]): string {
  switch (section) {
    case "needs_me":
      return "轮到你";
    case "working":
      return "推进中";
    case "updates":
      return "新交付";
    case "waiting":
      return "稍后";
  }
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
  const openProjectView = studio?.openProjectView;
  const openTaskInspector = studio?.openTaskInspector;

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
          ? api.getPersonalOrgInbox().catch(() => null)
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

  useEffect(() => {
    void loadInboxData();
  }, [loadInboxData, orgInboxVersion, globalBoardVersion]);

  const { personalInbox, runningJobs, recentReports, sortMode, searchQuery, sourceFilter, selectedItemId, resolvedIds, recentResolved, pendingUndo, loading, error } = inboxStore;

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
        title: ev.title,
        summary: ev.rationaleMd,
        rationale: ev.rationaleMd,
        createdAt: ev.createdAt,
      })),
      gates: (safeInbox.gates ?? []).map((g) => ({
        id: g.id,
        projectId: g.projectId ?? null,
        projectName: g.projectName ?? null,
        taskTitle: g.taskTitle ?? null,
        summary: g.title,
        createdAt: g.createdAt,
      })),
      blockers: (safeInbox.blockers ?? []).map((b) => ({
        id: b.id,
        taskId: b.taskId ?? null,
        projectId: b.projectId ?? null,
        projectName: b.projectName ?? null,
        taskTitle: b.taskTitle,
        reason: b.detailMd || b.title || "任务已阻塞",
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

  const mergedRunningJobs = useMemo<InboxRunningJobLike[]>(() => {
    const out: InboxRunningJobLike[] = [...runningJobs];
    const seen = new Set(out.map((j) => j.id));
    const byProj = studio?.dagByProject ?? {};
    for (const [pid, state] of Object.entries(byProj)) {
      const projName = projectNameById.get(pid) ?? "";
      for (const task of state?.tasks ?? []) {
        if (task.status === "in_progress" && !seen.has(task.id)) {
          seen.add(task.id);
          out.push({
            id: task.id,
            projectId: pid,
            projectName: projName,
            title: task.title,
            status: "running",
            updatedAt: task.updatedAt ?? 0,
            createdAt: task.createdAt ?? 0,
          });
        }
      }
    }
    return out;
  }, [projectNameById, runningJobs, studio?.dagByProject]);

  const allSections = useMemo(
    () =>
      buildTurnBasedInbox({
        needsYouItems: combinedNeedsYouItems,
        runningJobs: mergedRunningJobs,
        assignedToMeItems: personalInbox.assignedToMeItems,
        recentReports,
        directorDigests: personalInbox.directorDigests,
        projectNameById,
        snoozedIds,
        hiddenPendingIds,
        sortMode,
      }),
    [
      combinedNeedsYouItems,
      hiddenPendingIds,
      mergedRunningJobs,
      personalInbox.assignedToMeItems,
      personalInbox.directorDigests,
      projectNameById,
      recentReports,
      snoozedIds,
      sortMode,
    ],
  );

  const scopedSections = useMemo(
    () => filterTurnBasedInboxByScope(allSections, effectiveScope, currentProjectId),
    [allSections, currentProjectId, effectiveScope],
  );

  const queryLower = searchQuery.trim().toLowerCase();
  const filteredScopedSections = useMemo(() => {
    const needsMeBase = scopedSections.needs_me.filter((item) =>
      matchesSearchAndSource(item, queryLower, sourceFilter),
    );
    const waitingBase = scopedSections.waiting.filter((item) =>
      matchesSearchAndSource(item, queryLower, sourceFilter),
    );
    return {
      needs_me:
        categoryFilter === "blockers"
          ? needsMeBase.filter(
              (item) => item.sourceKind === "blocker" || item.sourceKind === "gate",
            )
          : needsMeBase,
      working: scopedSections.working.filter((item) =>
        matchesSearchAndSource(item, queryLower, sourceFilter),
      ),
      updates: scopedSections.updates.filter((item) =>
        matchesSearchAndSource(item, queryLower, sourceFilter),
      ),
      waiting:
        categoryFilter === "blockers"
          ? waitingBase.filter((item) => !item.isSnoozed)
          : waitingBase,
    };
  }, [categoryFilter, queryLower, scopedSections, sourceFilter]);

  const scopedRecentResolved = useMemo(() => {
    if (effectiveScope === "current_project" && currentProject?.name) {
      return recentResolved.filter((entry) => entry.projectName === currentProject.name);
    }
    return recentResolved;
  }, [currentProject?.name, effectiveScope, recentResolved]);

  const showNeedsMe =
    categoryFilter === "all" || categoryFilter === "decisions" || categoryFilter === "blockers";
  const showWorking = categoryFilter === "all";
  const showUpdates = categoryFilter === "all" || categoryFilter === "deliveries";
  const showWaiting = categoryFilter === "all" || categoryFilter === "blockers";
  const showRecent =
    categoryFilter === "resolved" || (categoryFilter === "all" && scopedRecentResolved.length > 0);

  const scopedCounts = useMemo(
    () => countTurnBasedInbox(filteredScopedSections),
    [filteredScopedSections],
  );
  const totalScoped =
    (showNeedsMe ? scopedCounts.needsMe : 0) +
    (showWorking ? scopedCounts.working : 0) +
    (showUpdates ? scopedCounts.updates : 0) +
    (showWaiting ? scopedCounts.waiting : 0) +
    (categoryFilter === "resolved" ? scopedRecentResolved.length : 0);

  const richProjectFilter =
    effectiveScope === "current_project" ? (currentProjectId ?? "all") : "all";
  const hasRichGateOrBlockerCards = useMemo(() => {
    if (!studio || !showNeedsMe) return false;
    const snoozedSet = new Set(snoozedIds);
    const matchesScope = (pid: string | null | undefined) =>
      richProjectFilter === "all" || pid === richProjectFilter;
    const hasGate = (inbox?.gates ?? []).some(
      (g) => matchesScope(g.projectId) && !snoozedSet.has(`gate:${g.id}`),
    );
    const hasBlocker = (inbox?.blockers ?? []).some(
      (b) => matchesScope(b.projectId) && !snoozedSet.has(`blocker:${b.id}`),
    );
    return hasGate || hasBlocker;
  }, [inbox?.blockers, inbox?.gates, richProjectFilter, showNeedsMe, snoozedIds, studio]);

  const visibleNeedsMeItems = useMemo(
    () =>
      hasRichGateOrBlockerCards
        ? filteredScopedSections.needs_me.filter(
            (item) => item.sourceKind !== "gate" && item.sourceKind !== "blocker",
          )
        : filteredScopedSections.needs_me,
    [filteredScopedSections.needs_me, hasRichGateOrBlockerCards],
  );

  const selectedItem = useMemo<TurnBasedInboxItem | null>(() => {
    if (!selectedItemId) return null;
    const pool = [
      ...scopedSections.needs_me,
      ...scopedSections.working,
      ...scopedSections.updates,
      ...scopedSections.waiting,
      ...allSections.needs_me,
      ...allSections.working,
      ...allSections.updates,
      ...allSections.waiting,
    ];
    return pool.find((entry) => entry.id === selectedItemId) ?? null;
  }, [allSections, scopedSections, selectedItemId]);

  const advanceSelectionAfterAction = (actedId: string) => {
    if (selectedItemId !== actedId) return;
    const nextCandidate = scopedSections.needs_me.find((entry) => entry.id !== actedId);
    setSelectedInboxItemId(nextCandidate?.id ?? null);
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
    advanceSelectionAfterAction(item.id);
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
    advanceSelectionAfterAction(item.id);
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

  const handleRestoreSnoozed = useCallback((itemId: string) => {
    restoreSnoozedInboxItem(itemId);
  }, []);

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

  const handleMarkDigestsRead = async () => {
    if (typeof api.markAllOrgDeliveriesRead !== "function") return;
    try {
      await api.markAllOrgDeliveriesRead(
        effectiveScope === "current_project" ? (currentProjectId ?? undefined) : undefined,
      );
      await Promise.allSettled([loadInboxData(), v3?.refreshOrgInbox?.()]);
    } catch (err) {
      setInboxError(err instanceof Error ? err.message : "标记已读失败");
    }
  };

  const handleRefresh = () => {
    void Promise.allSettled([
      loadInboxData(),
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
    INBOX_CATEGORY_OPTIONS.find((opt) => opt.id === categoryFilter)?.shortLabel ?? "全部类别";
  const isCol2Open = inboxStore.col2MountCount > 0;

  const renderUndoToast = () =>
    pendingUndo ? (
      <div
        role="status"
        aria-live="polite"
        data-testid="inbox-undo-toast"
        className="gs-v2-ib-toast"
      >
        <span className="truncate">
          {pendingUndo.kind === "snooze"
            ? `已暂缓「${pendingUndo.item.title}」`
            : `已选择「${pendingUndo.label}」· ${pendingUndo.item.title}`}
        </span>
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
    const options = selectedItem.options ?? [];
    const primaryOpt = options[0] ?? {
      label: getDefaultPrimaryLabel(selectedItem),
      value: "confirm",
      tone: "primary" as const,
    };
    const otherOpts = options.slice(1);
    const isNeedsMe = selectedItem.section === "needs_me";
    const supportsReply =
      selectedItem.sourceKind === "work_item" ||
      selectedItem.sourceKind === "dispatch_decision" ||
      selectedItem.sourceKind === "org_message" ||
      selectedItem.sourceKind === "org_proposal";
    const detailDraft = replyDrafts[selectedItem.id] ?? "";
    const priorityText = selectedItem.priority ? selectedItem.priority.toUpperCase() : null;

    return (
      <div data-testid="turn-based-inbox-view" className="gs-v2-inbox-page">
        <header
          data-testid="inbox-page-header"
          data-v2-page-header="true"
          data-v3-title-row="true"
          className="gs-v2-inbox-header h-[48px]"
        >
          <div className="gs-v2-inbox-header-left min-w-0">
            <Col2RestoreTrigger slotMode="inline" />
            <IconActionButton
              icon="arrow-left"
              size="md"
              label="返回收件箱列表"
              tooltip="返回收件箱列表"
              testId="inbox-detail-back-btn"
              onClick={() => setSelectedInboxItemId(null)}
            />
            <span className="hidden shrink-0 text-[13px] text-[var(--muted-foreground)] sm:inline">
              收件箱
            </span>
            <span
              aria-hidden="true"
              className="hidden shrink-0 text-[13px] text-[var(--faint-foreground)] sm:inline"
            >
              /
            </span>
            <h1 className="min-w-0 truncate">{selectedItem.title}</h1>
          </div>

          <div className="gs-v2-inbox-header-right gap-1">
            <IconActionButton
              icon="external-link"
              size="md"
              label="在右侧栏对照打开"
              tooltip="在右侧栏对照打开"
              testId="inbox-detail-open-dock-btn"
              onClick={() => handleOpenContext(selectedItem.contextTarget)}
            />
            <div className="hidden lg:inline-flex items-center">
              <RightDockUtilityCluster showDivider />
            </div>
          </div>
        </header>

        <div className="gs-v2-inbox-scroll">
          <article
            data-testid="inbox-detail-canvas"
            data-selected-item-id={selectedItem.id}
            className="gs-v2-ib-detail"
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

            <div className="gs-v2-ib-meta">
              <StatusDot
                tone={
                  selectedItem.section === "needs_me"
                    ? "warning"
                    : selectedItem.section === "working"
                      ? "accent"
                      : selectedItem.section === "updates"
                        ? "info"
                        : "neutral"
                }
                size={6}
                pulse={selectedItem.section === "working"}
              />
              <span>{getSectionLabel(selectedItem.section)}</span>
              <span aria-hidden="true" className="text-[var(--muted-foreground)]">·</span>
              <span>{selectedItem.projectName}</span>
            </div>

            <h2 className="m-0 text-[20px] font-semibold leading-[28px] text-[var(--foreground)]">
              {selectedItem.title}
            </h2>

            <div className="gs-v2-ib-detail-card gs-squircle">
              <p className="m-0 whitespace-pre-wrap text-[14px] leading-[22px] text-[var(--foreground)]">
                {selectedItem.summary || "点击右上角可在右侧栏对照查看关联上下文。"}
              </p>
              <dl className="mt-4 grid grid-cols-2 gap-x-6 gap-y-2.5 pt-3.5 gs-hairline-t text-[12px] sm:grid-cols-4">
                <div className="space-y-0.5">
                  <dt className="text-[11px] text-[var(--muted-foreground)]">所属项目</dt>
                  <dd className="m-0 truncate font-medium text-[var(--foreground)]">{selectedItem.projectName}</dd>
                </div>
                <div className="space-y-0.5">
                  <dt className="text-[11px] text-[var(--muted-foreground)]">来源类型</dt>
                  <dd className="m-0 truncate font-medium text-[var(--foreground)]">{selectedItem.sourceLabel}</dd>
                </div>
                <div className="space-y-0.5">
                  <dt className="text-[11px] text-[var(--muted-foreground)]">编号 / 优先级</dt>
                  <dd className="m-0 truncate font-mono font-medium tabular-nums text-[var(--foreground)]">
                    {[normalizeWorkItemKey(selectedItem.itemKey), priorityText].filter(Boolean).join(" · ") || "—"}
                  </dd>
                </div>
                <div className="space-y-0.5">
                  <dt className="text-[11px] text-[var(--muted-foreground)]">更新时间</dt>
                  <dd className="m-0 truncate font-medium tabular-nums text-[var(--foreground)]">
                    {selectedItem.timestamp > 0 ? formatRelativeClock(selectedItem.timestamp) : "刚刚"}
                  </dd>
                </div>
              </dl>
              <div
                data-testid="inbox-detail-references"
                className="mt-3.5 flex flex-wrap items-center gap-1.5 pt-3 gs-hairline-t"
              >
                <span className="mr-1 text-[11px] text-[var(--muted-foreground)]">
                  关联引用
                </span>
                <button
                  type="button"
                  data-testid="inbox-detail-ref-context"
                  onClick={() => handleOpenContext(selectedItem.contextTarget)}
                  className="inline-flex h-[26px] items-center gap-1 rounded-[6px] border-0 bg-transparent px-2 text-[12px] text-[var(--foreground)] transition-colors hover:bg-[var(--surface-hover)]"
                >
                  <StudioIcon name="external-link" size="xs" />
                  <span>
                    {selectedItem.contextTarget.kind === "task_report"
                      ? "打开完整报告"
                      : selectedItem.contextTarget.kind === "worker_session"
                        ? "打开执行会话"
                        : "打开关联上下文"}
                  </span>
                </button>
                {selectedItem.diffTarget ? (
                  <button
                    type="button"
                    data-testid="inbox-detail-ref-diff"
                    onClick={() => handleOpenContext(selectedItem.diffTarget!)}
                    className="inline-flex h-[26px] items-center gap-1 rounded-[6px] border-0 bg-transparent px-2 text-[12px] text-[var(--muted-foreground)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]"
                  >
                    <StudioIcon name="file-diff" size="xs" />
                    <span>代码 Diff</span>
                  </button>
                ) : null}
                {selectedItem.previewTarget ? (
                  <button
                    type="button"
                    data-testid="inbox-detail-ref-preview"
                    onClick={() => handleOpenContext(selectedItem.previewTarget!)}
                    className="inline-flex h-[26px] items-center gap-1 rounded-[6px] border-0 bg-transparent px-2 text-[12px] text-[var(--muted-foreground)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]"
                  >
                    <StudioIcon name="gamepad" size="xs" />
                    <span>伴随预览</span>
                  </button>
                ) : null}
              </div>
            </div>

            {isNeedsMe ? (
              <div className="flex flex-col gap-3">
                {supportsReply ? (
                  <textarea
                    rows={2}
                    data-testid="inbox-detail-reply-input"
                    value={detailDraft}
                    onChange={(ev) =>
                      setReplyDrafts((prev) => ({
                        ...prev,
                        [selectedItem.id]: ev.target.value,
                      }))
                    }
                    placeholder="补充说明或拍板理由（可选）…"
                    className="gs-v2-ib-reply-textarea !px-5 w-full"
                  />
                ) : null}

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    data-variant="primary"
                    data-testid="inbox-detail-action-primary"
                    onClick={() =>
                      handleTriggerAction(selectedItem, primaryOpt.value, primaryOpt.label)
                    }
                    className={`gs-v2-ib-btn h-[28px] px-3 text-[12px] ${
                      primaryOpt.tone === "danger"
                        ? "gs-v2-ib-btn-danger"
                        : "gs-v2-ib-btn-pri"
                    }`}
                  >
                    {primaryOpt.label}
                  </button>

                  {otherOpts.map((opt, idx) => (
                    <button
                      key={`${opt.value}-${idx}`}
                      type="button"
                      data-testid={
                        idx === 0
                          ? "inbox-detail-action-secondary"
                          : `inbox-detail-action-${opt.value}`
                      }
                      onClick={() => handleTriggerAction(selectedItem, opt.value, opt.label)}
                      className={`gs-v2-ib-btn h-[28px] px-3 text-[12px] ${
                        opt.tone === "danger"
                          ? "gs-v2-ib-btn-danger"
                          : "gs-v2-ib-btn-ghost-plain"
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}

                  <button
                    type="button"
                    data-testid="inbox-detail-snooze-btn"
                    onClick={() => handleSnooze(selectedItem)}
                    className="gs-v2-ib-btn gs-v2-ib-btn-ghost-plain h-[28px] px-2.5 text-[12px]"
                  >
                    <StudioIcon name="clock" size="xs" />
                    <span>稍后</span>
                  </button>
                </div>
              </div>
            ) : null}

            {selectedItem.section === "working" ? (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  data-variant="primary"
                  data-testid="inbox-detail-open-working-context"
                  onClick={() => handleOpenContext(selectedItem.contextTarget)}
                  className="gs-v2-ib-btn gs-v2-ib-btn-pri h-[28px] px-3 text-[12px]"
                >
                  {selectedItem.contextTarget.kind === "worker_session"
                    ? "在右侧栏查看会话"
                    : "在右侧栏查看工单"}
                </button>
              </div>
            ) : null}

            {selectedItem.section === "updates" ? (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  data-variant="primary"
                  data-testid="inbox-detail-open-update-context"
                  onClick={() => handleOpenContext(selectedItem.contextTarget)}
                  className="gs-v2-ib-btn gs-v2-ib-btn-pri h-[28px] px-3 text-[12px]"
                >
                  在右侧栏查看报告
                </button>
                {selectedItem.diffTarget ? (
                  <button
                    type="button"
                    onClick={() => handleOpenContext(selectedItem.diffTarget!)}
                    className="gs-v2-ib-btn gs-v2-ib-btn-ghost-plain h-[28px] px-2.5 text-[12px]"
                  >
                    <StudioIcon name="file-diff" size="xs" />
                    <span>查看 Diff</span>
                  </button>
                ) : null}
                {selectedItem.previewTarget ? (
                  <button
                    type="button"
                    onClick={() => handleOpenContext(selectedItem.previewTarget!)}
                    className="gs-v2-ib-btn gs-v2-ib-btn-ghost-plain h-[28px] px-2.5 text-[12px]"
                  >
                    <StudioIcon name="gamepad" size="xs" />
                    <span>伴随预览</span>
                  </button>
                ) : null}
              </div>
            ) : null}

            {selectedItem.section === "waiting" ? (
              <div className="flex flex-wrap items-center gap-2">
                {selectedItem.isSnoozed ? (
                  <button
                    type="button"
                    data-variant="primary"
                    data-testid="inbox-detail-restore-btn"
                    onClick={() => handleRestoreSnoozed(selectedItem.id)}
                    className="gs-v2-ib-btn gs-v2-ib-btn-pri h-[28px] px-3 text-[12px]"
                  >
                    恢复至待处理
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={() => handleOpenContext(selectedItem.contextTarget)}
                  className="gs-v2-ib-btn gs-v2-ib-btn-ghost-plain h-[28px] px-2.5 text-[12px]"
                >
                  <StudioIcon name="external-link" size="xs" />
                  <span>查看详情</span>
                </button>
              </div>
            ) : null}
          </article>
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
          <InlineMenu
            align="start"
            testId="inbox-filter-menu"
            trigger={(tp) => (
              <FilterTrigger
                {...tp}
                label={
                  isCol2Open
                    ? sortMode === "newest"
                      ? "最新排序"
                      : "按优先级"
                    : `${activeCategoryShortLabel} · ${sortMode === "newest" ? "最新" : "优先级"}`
                }
                active={isCol2Open ? sortMode !== "newest" : categoryFilter !== "all"}
                testId="inbox-filter-trigger"
              />
            )}
            items={
              isCol2Open
                ? [
                    {
                      id: "sort-newest",
                      label: sortMode === "newest" ? "✓ 按最新排序" : "按最新排序",
                      onSelect: () => setInboxSortMode("newest"),
                    },
                    {
                      id: "sort-priority",
                      label: sortMode === "priority" ? "✓ 按优先级排序" : "按优先级排序",
                      onSelect: () => setInboxSortMode("priority"),
                    },
                  ]
                : [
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
                  ]
            }
          />
          <StudioHelpTip
            testId="triage-help-tip"
            title={UI_HELP_COPY.triage.title}
            content={UI_HELP_COPY.triage.body}
          />
        </div>

        <div className="gs-v2-inbox-header-right gap-1">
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
        <div className="gs-v2-inbox-wrap">
          {error ? (
            <div
              role="alert"
              data-testid="inbox-error-banner"
              className="gs-callout gs-callout-danger rounded-[10px] px-3 py-2 text-[12px]"
            >
              {error}
            </div>
          ) : null}

          {totalScoped === 0 && !hasRichGateOrBlockerCards ? (
            <div
              data-testid="triage-empty-state"
              className="flex flex-col items-center justify-center gap-2.5 py-20 text-center"
            >
              <StudioIcon name="check-circle" size="md" tone="muted" />
              <div className="text-[14px] font-semibold text-[var(--foreground)]">
                {effectiveScope === "current_project" && !currentProjectId
                  ? "请先选择项目"
                  : effectiveScope === "current_project" && currentProject
                    ? `${currentProject.name} 暂无待办`
                    : categoryFilter === "resolved"
                      ? "暂无已处理事项"
                      : "待办已全部处理"}
              </div>
              <p className="m-0 max-w-[360px] text-[12px] leading-[18px] text-[var(--muted-foreground)]">
                {effectiveScope === "current_project" && !currentProjectId
                  ? "在左上角切换项目，或选择「全部项目」查看跨项目待办"
                  : effectiveScope === "current_project" && allSections.needs_me.length > 0
                    ? `其余项目仍有 ${allSections.needs_me.length} 项待拍板`
                    : "当前范围内没有符合筛选条件的汇报或待办"}
              </p>
              {effectiveScope === "current_project" &&
              allSections.needs_me.length > 0 &&
              v3?.selectAllProjectsScope ? (
                <button
                  type="button"
                  data-testid="inbox-empty-view-all-btn"
                  onClick={() => v3.selectAllProjectsScope()}
                  className="gs-v2-ib-btn gs-v2-ib-btn-pri mt-1 h-[30px] px-3.5 text-[12px]"
                >
                  查看全部项目
                </button>
              ) : null}
            </div>
          ) : (
            <>
          {/* Section 1: 轮到你 */}
          {showNeedsMe ? (
          <section data-testid="inbox-section-needs-me" aria-label="轮到你">
            <div className="gs-v2-ib-sec-head">
              <span className="gs-v2-ib-sec-title">
                <span className="gs-v2-ib-dot gs-v2-ib-dot-warn" aria-hidden="true" />
                <span>{categoryFilter === "blockers" ? "关键阻塞与门禁" : "轮到你"}</span>
                <span className="tabular-nums" data-testid="inbox-count-needs-me">
                  {scopedCounts.needsMe}
                </span>
              </span>
              {scopedCounts.needsMe > 0 ? (
                <span className="gs-v2-ib-sec-hint">拍板后支持 2.5 秒撤销</span>
              ) : null}
            </div>

            {hasRichGateOrBlockerCards ? (
              <div
                data-testid="inbox-rich-cards-slot"
                className="mb-2.5 flex flex-col gap-2.5"
              >
                <InboxCardsView compact projectIdOverride={richProjectFilter} />
              </div>
            ) : null}

            {visibleNeedsMeItems.length === 0 && !hasRichGateOrBlockerCards ? (
              <div
                data-testid="triage-empty-state"
                className="gs-v2-ib-list-box"
              >
                <div className="gs-v2-ib-empty">当前范围内没有待拍板事项</div>
              </div>
            ) : (
              visibleNeedsMeItems.map((item, idx) => {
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
                              <span aria-hidden="true" className="text-[var(--faint-foreground,var(--gs-text-subtle))]">·</span>
                              <span className="font-mono tabular-nums text-[var(--muted-foreground,var(--gs-text-muted))]">
                                {normalizeWorkItemKey(item.itemKey)}
                              </span>
                            </>
                          ) : null}
                          <span aria-hidden="true" className="text-[var(--faint-foreground,var(--gs-text-subtle))]">·</span>
                          <span>{item.sourceLabel}</span>
                          {item.timestamp > 0 ? (
                            <>
                              <span aria-hidden="true" className="text-[var(--faint-foreground,var(--gs-text-subtle))]">·</span>
                              <span className="tabular-nums text-[var(--muted-foreground,var(--gs-text-muted))]">
                                {formatRelativeClock(item.timestamp)}
                              </span>
                            </>
                          ) : null}
                        </div>

                        <button
                          type="button"
                          data-testid={`inbox-open-context-${item.id}`}
                          onClick={() => handleOpenContext(item.contextTarget)}
                          className="gs-v2-ib-title-btn"
                        >
                          {item.title}
                        </button>

                        {item.summary ? (
                          <p className="gs-v2-ib-sub">{item.summary}</p>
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
                                : idx > 0
                                  ? "gs-v2-ib-btn-soft-pri"
                                  : "gs-v2-ib-btn-ghost-plain"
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
                                id: "open-context",
                                label: "查看详情",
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
              })
            )}
          </section>
          ) : null}

          {/* Section 2: 推进中 */}
          {showWorking ? (
          <section data-testid="inbox-section-working" aria-label="推进中">
            <div className="gs-v2-ib-sec-head">
              <span className="gs-v2-ib-sec-title">
                <span className="gs-v2-ib-dot gs-v2-ib-dot-run gs-v2-ib-pulse" aria-hidden="true" />
                <span>推进中</span>
                <span className="tabular-nums" data-testid="inbox-count-working">
                  {scopedCounts.working}
                </span>
              </span>
            </div>
            <div className="gs-v2-ib-list-box">
              {filteredScopedSections.working.length === 0 ? (
                <div className="gs-v2-ib-empty">暂无运行中任务</div>
              ) : (
                filteredScopedSections.working.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    data-testid={`inbox-item-${item.id}`}
                    onClick={() => handleOpenContext(item.contextTarget)}
                    className="gs-v2-ib-row gs-v2-ib-row-click"
                  >
                    <div className="flex min-w-0 flex-1 items-center gap-2.5">
                      <span
                        className="gs-v2-ib-dot gs-v2-ib-dot-run gs-v2-ib-pulse"
                        aria-hidden="true"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-[13px] font-medium leading-[18px] text-[var(--foreground,var(--gs-text-strong))]">
                          {item.title}
                        </div>
                        <div className="truncate text-[12px] leading-4 text-[var(--muted-foreground,var(--gs-text-muted))]">
                          {item.projectName} · {item.summary.replace(/\bitem:(\d+)\b/g, "WI-$1")}
                        </div>
                      </div>
                    </div>
                    {item.itemKey ? (
                      <span className="shrink-0 font-mono text-[11px] leading-[15px] tabular-nums text-[var(--muted-foreground,var(--gs-text-muted))]">
                        {normalizeWorkItemKey(item.itemKey)}
                      </span>
                    ) : null}
                  </button>
                ))
              )}
            </div>
          </section>
          ) : null}

          {/* Section 3: 新交付 */}
          {showUpdates ? (
          <section data-testid="inbox-section-updates" aria-label="新交付">
            <div className="gs-v2-ib-sec-head">
              <span className="gs-v2-ib-sec-title">
                <span className="gs-v2-ib-dot gs-v2-ib-dot-info" aria-hidden="true" />
                <span>新交付</span>
                <span className="tabular-nums" data-testid="inbox-count-updates">
                  {scopedCounts.updates}
                </span>
              </span>
              {personalInbox.directorDigests.length > 0 ? (
                <button
                  type="button"
                  data-testid="inbox-mark-digests-read"
                  onClick={() => void handleMarkDigestsRead()}
                  className="gs-v2-ib-btn gs-v2-ib-btn-plain"
                >
                  全部标为已读
                </button>
              ) : null}
            </div>
            <div className="gs-v2-ib-list-box">
              {filteredScopedSections.updates.length === 0 ? (
                <div className="gs-v2-ib-empty">暂无新交付报告或构建</div>
              ) : (
                filteredScopedSections.updates.map((item) => (
                  <div
                    key={item.id}
                    data-testid={`inbox-item-${item.id}`}
                    className="gs-v2-ib-row gs-v2-ib-row-click"
                  >
                    <button
                      type="button"
                      data-testid={`inbox-open-update-${item.id}`}
                      onClick={() => handleOpenContext(item.contextTarget)}
                      className="gs-v2-ib-row-main"
                    >
                      <span className="gs-v2-ib-dot gs-v2-ib-dot-info" aria-hidden="true" />
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-[13px] font-medium leading-[18px] text-[var(--foreground,var(--gs-text-strong))]">
                          {item.title}
                        </div>
                        <div className="truncate text-[12px] leading-4 text-[var(--muted-foreground,var(--gs-text-muted))]">
                          {item.projectName} · {item.summary.replace(/\bitem:(\d+)\b/g, "WI-$1")}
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
                      {item.timestamp > 0 ? (
                        <span className="ml-0.5 text-[11px] tabular-nums text-[var(--muted-foreground,var(--gs-text-muted))]">
                          {formatRelativeClock(item.timestamp)}
                        </span>
                      ) : null}
                    </div>
                  </div>
                ))
              )}
            </div>
          </section>
          ) : null}

          {/* Section 4: 稍后 */}
          {showWaiting ? (
          <section data-testid="inbox-section-waiting" aria-label="稍后">
            <div className="gs-v2-ib-sec-head">
              <span className="gs-v2-ib-sec-title">
                <span className="gs-v2-ib-dot gs-v2-ib-dot-faint" aria-hidden="true" />
                <span>{categoryFilter === "blockers" ? "阻塞等待" : "稍后"}</span>
                <span className="tabular-nums" data-testid="inbox-count-waiting">
                  {scopedCounts.waiting}
                </span>
              </span>
            </div>
            <div className="gs-v2-ib-list-box">
              {filteredScopedSections.waiting.length === 0 ? (
                <div className="gs-v2-ib-empty">暂无暂缓或等待前置的事项</div>
              ) : (
                filteredScopedSections.waiting.map((item) => (
                  <div
                    key={item.id}
                    data-testid={`inbox-item-${item.id}`}
                    className="gs-v2-ib-row"
                  >
                    <button
                      type="button"
                      onClick={() => handleOpenContext(item.contextTarget)}
                      className="gs-v2-ib-row-main"
                    >
                      <span className="gs-v2-ib-dot gs-v2-ib-dot-faint" aria-hidden="true" />
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-[13px] font-medium leading-[18px] text-[var(--foreground,var(--gs-text-strong))]">
                          {item.title}
                        </div>
                        <div className="truncate text-[12px] leading-4 text-[var(--muted-foreground,var(--gs-text-muted))]">
                          {item.projectName} · {item.isSnoozed ? "已暂缓" : item.sourceLabel}
                          {item.summary ? ` · ${item.summary}` : ""}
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
                        <IconActionButton
                          icon="eye"
                          label="查看详情"
                          testId={`inbox-view-waiting-${item.id}`}
                          onClick={() => handleOpenContext(item.contextTarget)}
                        />
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          </section>
          ) : null}
            </>
          )}

          {showRecent ? (
            <section data-testid="triage-recent-resolved" aria-label="已处理">
              <div className="gs-v2-ib-sec-head">
                <span className="gs-v2-ib-sec-title">
                  <span className="gs-v2-ib-dot gs-v2-ib-dot-faint" aria-hidden="true" />
                  <span>已处理</span>
                  <span className="tabular-nums">{scopedRecentResolved.length}</span>
                </span>
              </div>
              <div className="gs-v2-ib-list-box">
                {scopedRecentResolved.length === 0 ? (
                  <div className="gs-v2-ib-empty">暂无已处理事项</div>
                ) : (
                  scopedRecentResolved.map((entry) => (
                    <div key={entry.id} className="gs-v2-ib-row">
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-[13px] font-medium leading-[18px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                          {entry.title}
                        </div>
                        <div className="truncate text-[12px] leading-4 text-[var(--muted-foreground,var(--gs-text-muted))]">
                          {entry.projectName} · {entry.label}
                        </div>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </section>
          ) : null}
        </div>
      </div>

      {renderUndoToast()}
    </div>
  );
}

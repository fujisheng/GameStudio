import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  OrgInboxMessageItem,
  OrgMemberProposal,
  WorkItem,
} from "@gamestudio/protocol";
import { api, type ProjectDispatchThread } from "../../../lib/api";
import { useOptionalRightDockActions } from "../../../lib/right-dock";
import { useOptionalStudio } from "../../../lib/store";
import { UI_HELP_COPY } from "../../../lib/ui-help-copy";
import {
  addPendingHiddenInboxId,
  buildTurnBasedInbox,
  countTurnBasedInbox,
  filterTurnBasedInboxByScope,
  INBOX_UNDO_WINDOW_MS,
  removePendingHiddenInboxId,
  snoozeInboxItem,
  unsnoozeInboxItem,
  usePendingHiddenInboxIds,
  useSnoozedInboxIds,
  type InboxContextTarget,
  type InboxRecentReportLike,
  type InboxRunningJobLike,
  type InboxScope,
  type InboxSortMode,
  type TurnBasedInboxItem,
} from "../../../lib/v3/inbox-sections";
import {
  buildNeedsYouQueue,
  type NeedsYouItem,
} from "../../../lib/v3/needs-you";
import { useOptionalWorkspaceV3 } from "../../../lib/v3/workspace-context";
import { FilterTrigger } from "../../ui/FilterTrigger";
import { IconActionButton } from "../../ui/IconActionButton";
import { StatusDot } from "../../ui/StatusDot";
import { StudioHelpTip } from "../../ui/StudioHelpTip";
import { RightDockUtilityCluster } from "../../right-dock";
import { InlineMenu } from "../pages/PageHeader";
import { InboxCardsView } from "../pages/InboxCardsView";
import "../../../styles/v3/inbox.css";

export interface TurnBasedInboxViewProps {
  fromInboxAlias?: boolean;
  undoWindowMs?: number;
}

interface PendingUndoAction {
  id: string;
  item: TurnBasedInboxItem;
  kind: "respond" | "snooze";
  label: string;
  choice?: string;
  freeText?: string;
}

interface PersonalInboxState {
  needsYouItems: WorkItem[];
  assignedToMeItems: WorkItem[];
  deliveries: OrgInboxMessageItem[];
  directorDigests: OrgInboxMessageItem[];
  pendingMemberProposals: OrgMemberProposal[];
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

export function TurnBasedInboxView({
  fromInboxAlias = false,
  undoWindowMs = INBOX_UNDO_WINDOW_MS,
}: TurnBasedInboxViewProps = {}) {
  const studio = useOptionalStudio();
  const v3 = useOptionalWorkspaceV3();
  const rightDock = useOptionalRightDockActions();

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

  const [scope, setScope] = useState<InboxScope>("all");
  const [sortMode, setSortMode] = useState<InboxSortMode>("newest");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({});
  const [expandedReplyIds, setExpandedReplyIds] = useState<Record<string, boolean>>({});
  const [resolvedIds, setResolvedIds] = useState<Set<string>>(() => new Set());
  const [recentResolved, setRecentResolved] = useState<
    Array<{ id: string; title: string; label: string; projectName: string; resolvedAt: number }>
  >([]);
  const [pendingUndo, setPendingUndo] = useState<PendingUndoAction | null>(null);

  const [personalInbox, setPersonalInbox] = useState<PersonalInboxState>({
    needsYouItems: [],
    assignedToMeItems: [],
    deliveries: [],
    directorDigests: [],
    pendingMemberProposals: [],
  });
  const [runningJobs, setRunningJobs] = useState<InboxRunningJobLike[]>([]);
  const [recentReports, setRecentReports] = useState<InboxRecentReportLike[]>([]);

  const snoozedIds = useSnoozedInboxIds();
  const pendingHiddenIdsExternal = usePendingHiddenInboxIds();
  const pendingUndoRef = useRef<PendingUndoAction | null>(null);
  const undoTimerRef = useRef<number | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (undoTimerRef.current !== null) {
        window.clearTimeout(undoTimerRef.current);
        undoTimerRef.current = null;
      }
      const pending = pendingUndoRef.current;
      pendingUndoRef.current = null;
      if (pending && pending.kind === "respond" && pending.item.respond) {
        void Promise.resolve(
          pending.item.respond(pending.choice ?? "", pending.freeText),
        ).catch(() => {
          removePendingHiddenInboxId(pending.id);
        });
      }
    };
  }, []);

  const loadInboxData = useCallback(async () => {
    if (!mountedRef.current || !studio) return;
    setLoading(true);
    setError(null);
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
      if (orgRes && typeof orgRes === "object") {
        setPersonalInbox({
          needsYouItems: Array.isArray(orgRes.needsYouItems) ? orgRes.needsYouItems : [],
          assignedToMeItems: Array.isArray(orgRes.assignedToMeItems) ? orgRes.assignedToMeItems : [],
          deliveries: Array.isArray(orgRes.deliveries) ? orgRes.deliveries : [],
          directorDigests: Array.isArray(orgRes.directorDigests) ? orgRes.directorDigests : [],
          pendingMemberProposals: Array.isArray(orgRes.pendingMemberProposals)
            ? orgRes.pendingMemberProposals
            : [],
        });
      }
      if (boardRes && typeof boardRes === "object") {
        setRunningJobs(Array.isArray(boardRes.tasks) ? boardRes.tasks : []);
        setRecentReports(Array.isArray(boardRes.recentReports) ? boardRes.recentReports : []);
      }
    } catch (err) {
      if (mountedRef.current) {
        setError(err instanceof Error ? err.message : "加载收件箱失败");
      }
    } finally {
      if (mountedRef.current) {
        setLoading(false);
      }
    }
  }, [studio]);

  useEffect(() => {
    void loadInboxData();
  }, [loadInboxData, orgInboxVersion, globalBoardVersion]);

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
        openBlocker: (projectId, blockerId) => {
          if (projectId && rightDock) {
            rightDock.openRightDockPane({
              kind: "project_overview",
              payload: { projectId },
            });
          } else if (projectId && openProjectView) {
            openProjectView(projectId, "overview", { navigationMode: "drill" });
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
    setResolvedIds((prev) => {
      if (prev.size === 0) return prev;
      let changed = false;
      const next = new Set<string>();
      for (const id of prev) {
        if (aliveIds.has(id)) {
          next.add(id);
        } else {
          changed = true;
        }
      }
      return changed ? next : prev;
    });
    if (pendingHiddenIdsExternal.length > 0) {
      const activeUndoId =
        pendingUndoRef.current?.kind === "respond" ? pendingUndoRef.current.id : null;
      for (const id of pendingHiddenIdsExternal) {
        if (!aliveIds.has(id) && id !== activeUndoId) {
          removePendingHiddenInboxId(id);
        }
      }
    }
  }, [combinedNeedsYouItems, pendingHiddenIdsExternal]);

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

  const allSections = useMemo(
    () =>
      buildTurnBasedInbox({
        needsYouItems: combinedNeedsYouItems,
        runningJobs,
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
      personalInbox.assignedToMeItems,
      personalInbox.directorDigests,
      projectNameById,
      recentReports,
      runningJobs,
      snoozedIds,
      sortMode,
    ],
  );

  const scopedSections = useMemo(
    () => filterTurnBasedInboxByScope(allSections, scope, currentProjectId),
    [allSections, currentProjectId, scope],
  );

  const scopedCounts = useMemo(
    () => countTurnBasedInbox(scopedSections),
    [scopedSections],
  );

  const richProjectFilter =
    scope === "current_project" ? (currentProjectId ?? "all") : "all";
  const hasRichGateOrBlockerCards = useMemo(() => {
    if (!studio) return false;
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
  }, [inbox?.blockers, inbox?.gates, richProjectFilter, snoozedIds, studio]);

  const visibleNeedsMeItems = useMemo(
    () =>
      hasRichGateOrBlockerCards
        ? scopedSections.needs_me.filter(
            (item) => item.sourceKind !== "gate" && item.sourceKind !== "blocker",
          )
        : scopedSections.needs_me,
    [hasRichGateOrBlockerCards, scopedSections.needs_me],
  );

  const commitPendingAction = useCallback(async (pending: PendingUndoAction) => {
    if (pending.kind !== "respond") return;
    const { item, choice, freeText } = pending;
    if (mountedRef.current) {
      setResolvedIds((prev) => {
        const next = new Set(prev);
        next.add(item.id);
        return next;
      });
    }
    try {
      await item.respond?.(choice ?? "", freeText);
      if (mountedRef.current) {
        setRecentResolved((prev) =>
          [
            {
              id: item.id,
              title: item.title,
              label: pending.label || choice || "已处理",
              projectName: item.projectName,
              resolvedAt: Date.now(),
            },
            ...prev.filter((entry) => entry.id !== item.id),
          ].slice(0, 5),
        );
        setReplyDrafts((prev) => {
          if (!(item.id in prev)) return prev;
          const copy = { ...prev };
          delete copy[item.id];
          return copy;
        });
      }
    } catch (err) {
      removePendingHiddenInboxId(item.id);
      if (mountedRef.current) {
        setResolvedIds((prev) => {
          if (!prev.has(item.id)) return prev;
          const next = new Set(prev);
          next.delete(item.id);
          return next;
        });
        setError(err instanceof Error ? err.message : "提交操作失败，请重试");
      }
    }
  }, []);

  const flushActiveUndo = useCallback(() => {
    if (undoTimerRef.current !== null) {
      window.clearTimeout(undoTimerRef.current);
      undoTimerRef.current = null;
    }
    const prev = pendingUndoRef.current;
    pendingUndoRef.current = null;
    if (mountedRef.current) {
      setPendingUndo(null);
    }
    if (prev && prev.kind === "respond") {
      void commitPendingAction(prev);
    }
  }, [commitPendingAction]);

  const scheduleUndoAction = useCallback(
    (next: PendingUndoAction) => {
      flushActiveUndo();
      if (next.kind === "snooze") {
        snoozeInboxItem(next.item.id);
      } else if (next.kind === "respond") {
        addPendingHiddenInboxId(next.item.id);
      }
      pendingUndoRef.current = next;
      setPendingUndo(next);
      setError(null);
      undoTimerRef.current = window.setTimeout(() => {
        undoTimerRef.current = null;
        const current = pendingUndoRef.current;
        if (!current || current.id !== next.id) return;
        pendingUndoRef.current = null;
        setPendingUndo(null);
        if (current.kind === "respond") {
          void commitPendingAction(current);
        }
      }, undoWindowMs);
    },
    [commitPendingAction, flushActiveUndo, undoWindowMs],
  );

  const handleUndo = useCallback(() => {
    if (undoTimerRef.current !== null) {
      window.clearTimeout(undoTimerRef.current);
      undoTimerRef.current = null;
    }
    const current = pendingUndoRef.current;
    pendingUndoRef.current = null;
    setPendingUndo(null);
    if (!current) return;
    if (current.kind === "snooze") {
      unsnoozeInboxItem(current.item.id);
    } else if (current.kind === "respond") {
      removePendingHiddenInboxId(current.item.id);
    }
  }, []);

  const handleRestoreSnoozed = useCallback((itemId: string) => {
    const current = pendingUndoRef.current;
    if (current && current.kind === "snooze" && current.item.id === itemId) {
      if (undoTimerRef.current !== null) {
        window.clearTimeout(undoTimerRef.current);
        undoTimerRef.current = null;
      }
      pendingUndoRef.current = null;
      setPendingUndo(null);
    }
    unsnoozeInboxItem(itemId);
  }, []);

  const handleTriggerAction = (
    item: TurnBasedInboxItem,
    choice: string,
    label: string,
    explicitFreeText?: string,
  ) => {
    const draft = (explicitFreeText ?? replyDrafts[item.id] ?? "").trim();
    if (!item.canUndoAction || item.sourceKind === "blocker") {
      void item.respond?.(choice, draft || undefined);
      return;
    }
    scheduleUndoAction({
      id: item.id,
      item,
      kind: "respond",
      label,
      choice,
      freeText: draft || undefined,
    });
  };

  const handleSnooze = (item: TurnBasedInboxItem) => {
    scheduleUndoAction({
      id: item.id,
      item,
      kind: "snooze",
      label: "已移至稍后",
    });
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

  const handleMarkDigestsRead = async () => {
    if (typeof api.markAllOrgDeliveriesRead !== "function") return;
    try {
      await api.markAllOrgDeliveriesRead(
        scope === "current_project" ? (currentProjectId ?? undefined) : undefined,
      );
      await Promise.allSettled([loadInboxData(), v3?.refreshOrgInbox?.()]);
    } catch (err) {
      setError(err instanceof Error ? err.message : "标记已读失败");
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
    scope === "all"
      ? "全部项目"
      : currentProject
        ? `仅 ${currentProject.name}`
        : "仅当前项目";

  return (
    <div data-testid="turn-based-inbox-view" className="gs-v2-inbox-page">
      {/* 48px Multica PageHeader */}
      <header
        data-testid="inbox-page-header"
        data-v3-title-row="true"
        className="gs-v2-inbox-header h-[48px]"
      >
        <div className="gs-v2-inbox-header-left">
          <h1>收件箱</h1>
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
                label={`${scopeLabel} · ${sortMode === "newest" ? "最新" : "优先级"}`}
                active={scope !== "all" || sortMode !== "newest"}
                testId="inbox-filter-trigger"
              />
            )}
            items={[
              {
                id: "scope-all",
                label: scope === "all" ? "✓ 全部项目" : "全部项目",
                testId: "inbox-scope-all",
                onSelect: () => setScope("all"),
              },
              {
                id: "scope-current",
                label: scope === "current_project" ? "✓ 仅当前项目" : "仅当前项目",
                testId: "inbox-scope-current",
                onSelect: () => setScope("current_project"),
              },
              {
                id: "sort-newest",
                label: sortMode === "newest" ? "✓ 按最新排序" : "按最新排序",
                dividerBefore: true,
                onSelect: () => setSortMode("newest"),
              },
              {
                id: "sort-priority",
                label: sortMode === "priority" ? "✓ 按优先级排序" : "按优先级排序",
                onSelect: () => setSortMode("priority"),
              },
            ]}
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
          {personalInbox.directorDigests.length > 0 ? (
            <InlineMenu
              align="end"
              trigger={(tp) => (
                <IconActionButton
                  {...tp}
                  icon="more-horizontal"
                  label="更多收件箱操作"
                  testId="inbox-more-trigger"
                />
              )}
              items={[
                {
                  id: "mark-read",
                  label: "全部标为已读",
                  icon: "check",
                  onSelect: () => void handleMarkDigestsRead(),
                },
              ]}
            />
          ) : null}
          <RightDockUtilityCluster showDivider />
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

          {/* Section 1: 轮到你 */}
          <section data-testid="inbox-section-needs-me" aria-label="轮到你">
            <div className="gs-v2-ib-sec-head">
              <span className="gs-v2-ib-sec-title">
                <span className="gs-v2-ib-dot gs-v2-ib-dot-warn" aria-hidden="true" />
                <span>轮到你</span>
                <span className="tabular-nums" data-testid="inbox-count-needs-me">
                  {scopedCounts.needsMe}
                </span>
              </span>
              <span className="gs-v2-ib-sec-hint">拍板后支持 2.5s 撤销</span>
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
                className="gs-v2-ib-list-box gs-v2-ib-empty"
              >
                {scope === "current_project" && !currentProjectId
                  ? "请先在左侧选择项目，或切换为「全部项目」。"
                  : "当前范围内没有待拍板事项。"}
              </div>
            ) : (
              visibleNeedsMeItems.map((item) => {
                const options = item.options ?? [];
                const primaryOpt = options[0] ?? {
                  label: "确认处理",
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
                                {item.itemKey}
                              </span>
                            </>
                          ) : null}
                          <span aria-hidden="true" className="text-[var(--faint-foreground,var(--gs-text-subtle))]">·</span>
                          <span>{item.sourceLabel}</span>
                          {item.timestamp > 0 ? (
                            <>
                              <span aria-hidden="true" className="text-[var(--faint-foreground,var(--gs-text-subtle))]">·</span>
                              <span className="tabular-nums text-[var(--faint-foreground,var(--gs-text-subtle))]">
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

          {/* Section 2: 推进中 */}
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
              {scopedSections.working.length === 0 ? (
                <div className="gs-v2-ib-empty">暂无运行中任务</div>
              ) : (
                scopedSections.working.map((item) => (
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
                        {item.itemKey}
                      </span>
                    ) : null}
                  </button>
                ))
              )}
            </div>
          </section>

          {/* Section 3: 新交付 */}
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
              {scopedSections.updates.length === 0 ? (
                <div className="gs-v2-ib-empty">暂无新交付报告或构建</div>
              ) : (
                scopedSections.updates.map((item) => (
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
                        <span className="ml-0.5 text-[11px] tabular-nums text-[var(--faint-foreground,var(--gs-text-subtle))]">
                          {formatRelativeClock(item.timestamp)}
                        </span>
                      ) : null}
                    </div>
                  </div>
                ))
              )}
            </div>
          </section>

          {/* Section 4: 稍后 */}
          <section data-testid="inbox-section-waiting" aria-label="稍后">
            <div className="gs-v2-ib-sec-head">
              <span className="gs-v2-ib-sec-title">
                <span className="gs-v2-ib-dot gs-v2-ib-dot-faint" aria-hidden="true" />
                <span>稍后</span>
                <span className="tabular-nums" data-testid="inbox-count-waiting">
                  {scopedCounts.waiting}
                </span>
              </span>
            </div>
            <div className="gs-v2-ib-list-box">
              {scopedSections.waiting.length === 0 ? (
                <div className="gs-v2-ib-empty">暂无暂缓或等待前置的事项</div>
              ) : (
                scopedSections.waiting.map((item) => (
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

          {recentResolved.length > 0 ? (
            <section data-testid="triage-recent-resolved" aria-label="最近已处理">
              <div className="gs-v2-ib-sec-head">
                <span className="gs-v2-ib-sec-title">
                  <span className="gs-v2-ib-dot gs-v2-ib-dot-faint" aria-hidden="true" />
                  <span>最近已处理</span>
                  <span className="tabular-nums">{recentResolved.length}</span>
                </span>
              </div>
              <div className="gs-v2-ib-list-box">
                {recentResolved.map((entry) => (
                  <div key={entry.id} className="gs-v2-ib-row">
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[13px] font-medium leading-[18px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                        {entry.title}
                      </div>
                      <div className="truncate text-[12px] leading-4 text-[var(--faint-foreground,var(--gs-text-subtle))]">
                        {entry.projectName} · {entry.label}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          ) : null}
        </div>
      </div>

      {/* 2.5s Undo Toast */}
      {pendingUndo ? (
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
            onClick={handleUndo}
            className="gs-v2-ib-toast-undo"
          >
            撤销
          </button>
        </div>
      ) : null}
    </div>
  );
}

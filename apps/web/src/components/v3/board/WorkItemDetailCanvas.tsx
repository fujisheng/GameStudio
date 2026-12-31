import {
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  buildTaskArtifactViewModel,
  deriveExecutionPhaseFromLegacy,
  deriveTaskLifecycleStage,
  type ExecutionPhase,
  type ExecutionTelemetry,
  type Project,
  type ProjectOrgMember,
  type SchedulingErrorCategory,
  type TaskArchetype,
  type TaskArtifactOpenTarget,
  type TaskLifecycleStage,
  type TaskSubtaskNode,
  type WorkItem,
  type WorkItemDetail,
  type WorkItemPriority,
  type WorkItemReviewPolicy,
  type WorkItemStatus,
  type WorkspaceModeV2,
} from "@gamestudio/protocol";
import {
  api,
  type TaskReportDiffFilesResponse,
  type WorkerJob,
} from "../../../lib/api";
import { lazyWithRetry } from "../../../lib/lazy-with-retry";
import {
  buildMemberDisplayMap,
  buildMemberSelectOptions,
  resolveMemberDisplay,
} from "../../../lib/member-display";
import { useOptionalRightDockActions } from "../../../lib/right-dock";
import { resolveTaskArtifactMediaUrl } from "../../../lib/task-artifact-media";
import { useOptionalStudio } from "../../../lib/store";
import { formatWorkItemKey } from "../../../lib/v3/key-tasks";
import {
  toggleWorkItemBookmark,
  useWorkCol2State,
} from "../../../lib/v3/work-col2-store";
import { useOptionalWorkspaceV3 } from "../../../lib/v3/workspace-context";
import { clearProjectOverviewCache } from "../../../lib/v3/use-project-overview-data";
import { invalidateScopedWorkItemsCache } from "../../../lib/v3/use-scoped-work-items";
import { bumpDocsDataVersion } from "../../../lib/v3/docs-col2-store";
import { invalidateKnowledgeListingCache } from "../../../lib/view-cache";
import { resolveWorkItemAssigneeDisplay } from "../../../lib/work-item-assignee";
import { MarkdownContent } from "../../MarkdownContent";
import { Button } from "../../ui/Button";
import { EmptyState } from "../../ui/EmptyState";
import { IconActionButton } from "../../ui/IconActionButton";
import { type MenuItem } from "../../ui/Menu";
import { StatusDot, type StatusDotTone } from "../../ui/StatusDot";
import { TaskDecisionsSection } from "./TaskDecisionsSection";
import {
  TaskDetailHeroHeader,
  TaskDetailHeroTitle,
} from "./TaskDetailHeroHeader";
import { stripTaskMetadataPrefixes } from "../../../lib/mandate-sanitizer";
import { stripInternalChatIds } from "../../../lib/v3/chat-bot-tree";
import { TaskProcessRecordsSection } from "./TaskProcessRecordsSection";
import { TaskPublishedDocsSection } from "./TaskPublishedDocsSection";
import {
  TaskSubtasksTreeSection,
  type TicketTelemetryLookupEntry,
} from "./TaskSubtasksTreeSection";
import "../../../styles/work-detail-v5.css";

const LazyTaskDocMinimapOutline = lazyWithRetry(() =>
  import("./TaskDocMinimapOutline").then((m) => ({
    default: m.TaskDocMinimapOutline,
  })),
);

export interface WorkItemDetailCanvasProps {
  project: Project;
  itemId: string;
  workItems: ReadonlyArray<WorkItem>;
  jobs: ReadonlyArray<WorkerJob>;
  projectMembers: ReadonlyArray<ProjectOrgMember>;
  hideBackToBoard?: boolean;
  backLabel?: string;
  backTestId?: string;
  onBackToBoard: () => void;
  onRefreshBoard: () => Promise<void> | void;
}

const STATUS_OPTIONS: ReadonlyArray<{ value: string; label: string }> = [
  { value: "planned", label: "待办" },
  { value: "in_progress", label: "进行中" },
  { value: "reviewing", label: "待审阅" },
  { value: "waiting", label: "等待外部" },
  { value: "needs_you", label: "待我拍板" },
  { value: "blocked", label: "阻塞" },
  { value: "done", label: "已完成" },
  { value: "canceled", label: "已取消" },
];

const EVENT_KIND_LABEL: Readonly<Record<string, string>> = {
  created: "创建工作项",
  comment: "评论",
  status: "状态变更",
  claim: "认领任务",
  unclaim: "取消认领",
  assign: "指派执行人",
  reassign: "重新指派",
  schedule: "调整排期",
  progress: "更新进度",
  ask: "发起拍板",
  answer: "提交拍板",
  link: "添加关联",
  checklist: "检查清单变更",
  dependency: "依赖变更",
  archive: "归档",
  restore: "恢复",
};

const EVENT_KIND_TONE: Readonly<Record<string, StatusDotTone>> = {
  created: "neutral",
  comment: "info",
  status: "warning",
  claim: "info",
  assign: "info",
  link: "info",
  checklist: "success",
  dependency: "warning",
  ask: "warning",
  answer: "success",
  archive: "neutral",
  restore: "success",
};

function getEventKindLabel(ev: { kind: string; payload?: Record<string, unknown> | null }): string {
  if (ev.payload && ev.payload.action === "submit_for_review") {
    return "提交待审阅";
  }
  return EVENT_KIND_LABEL[ev.kind] ?? ev.kind;
}

function formatDateTimeShort(ts: number | null | undefined): string {
  if (!ts) return "—";
  const d = new Date(ts);
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  const hh = String(d.getHours()).padStart(2, "0");
  const min = String(d.getMinutes()).padStart(2, "0");
  return `${mm}-${dd} ${hh}:${min}`;
}

import { TaskInlinePropertiesBar } from "./TaskInlinePropertiesBar";
function normalizeWorkItemDescription(
  raw: string | null | undefined,
  item: Pick<WorkItem, "number"> | null | undefined,
): string {
  if (!raw) return "";
  const canonicalKey = item ? formatWorkItemKey(item) : null;
  let out = stripInternalChatIds(stripTaskMetadataPrefixes(raw)).replace(
    /\bitem:(\d+)\b/g,
    "WI-$1",
  );
  if (canonicalKey) {
    out = out.replace(/（设计稿编号\s+(?:WI-\d+|M\d+)）/g, `（编号 ${canonicalKey}）`);
  }
  return out;
}

/**
 * 方案 A 单列叙事任务主画布（Col 3）：
 * - 唯一事实源：任务说明与完成标准仅在此渲染一次，绝不拼贴进技术方案
 * - 动态产出物挂载：仅渲染真实存在的策划案 / 技术方案 / 美术产出 / 验收报告 / 执行会话
 * - 静默任务属性栏：辅助面板关闭时在侧缘承载属性与文档快捷目录，辅助面板打开时自动让位
 * - 评论与流转动态：单次去重呈现
 */
export function WorkItemDetailCanvas({
  project,
  itemId,
  workItems,
  jobs,
  projectMembers,
  hideBackToBoard = false,
  backLabel = "返回看板",
  backTestId = "work-detail-back-to-board",
  onBackToBoard,
  onRefreshBoard,
}: WorkItemDetailCanvasProps) {
  const studio = useOptionalStudio();
  const v3 = useOptionalWorkspaceV3();
  const rightDockActions = useOptionalRightDockActions();
  const workCol2State = useWorkCol2State(project.id);
  const isBookmarked = workCol2State.bookmarkedItemIds.includes(itemId);
  const rightDockOpen = Boolean(studio?.rightDockOpen);

  const [detail, setDetail] = useState<WorkItemDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [reviewPanelOpen, setReviewPanelOpen] = useState(false);
  const [reviewComment, setReviewComment] = useState("");
  const [copiedLink, setCopiedLink] = useState(false);
  const [decisionComposerOpen, setDecisionComposerOpen] = useState(false);
  const [docLinkPickerOpen, setDocLinkPickerOpen] = useState(false);
  const [showAddChecklistExternal, setShowAddChecklistExternal] = useState(false);

  const [editingDesc, setEditingDesc] = useState(false);
  const [descDraft, setDescDraft] = useState("");
  const [commentInput, setCommentInput] = useState("");
  const [answerText, setAnswerText] = useState("");
  const [reasonDraft, setReasonDraft] = useState("");
  const [pendingStatus, setPendingStatus] = useState<WorkItemStatus | null>(null);
  const [extraDiffSummaries, setExtraDiffSummaries] = useState<TaskReportDiffFilesResponse[]>([]);

  const moreBtnRef = useRef<HTMLButtonElement | null>(null);
  const docScrollRef = useRef<HTMLDivElement | null>(null);
  const docContentRef = useRef<HTMLDivElement | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const detailSeqRef = useRef(0);

  const workItemsVersion = studio?.workItemsVersionByProject?.[project.id] ?? 0;
  const fallbackItem = useMemo(
    () => workItems.find((w) => w.id === itemId) ?? null,
    [itemId, workItems],
  );
  const currentItem = detail?.item ?? fallbackItem;

  useEffect(() => {
    setDetail(null);
    setLoading(true);
    setError(null);
    setReviewPanelOpen(false);
    setPendingStatus(null);
    setReviewComment("");
    setEditingDesc(false);
    setExtraDiffSummaries([]);
    setDecisionComposerOpen(false);
    setDocLinkPickerOpen(false);
    setShowAddChecklistExternal(false);
  }, [itemId, project.id]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  const notifyChanged = useCallback(() => {
    clearProjectOverviewCache(project.id);
    invalidateScopedWorkItemsCache(project.id);
    studio?.bumpWorkItemsVersion?.(project.id);
    void onRefreshBoard();
  }, [onRefreshBoard, project.id, studio]);

  const loadDetail = useCallback(async () => {
    if (!project.id || !itemId || typeof api.getWorkItemDetail !== "function") return;
    const seq = ++detailSeqRef.current;
    setLoading((prev) => (detail?.item?.id === itemId ? prev : true));
    setError(null);
    try {
      const res = await api.getWorkItemDetail(project.id, itemId, { includeDiff: true });
      if (detailSeqRef.current !== seq) return;
      setDetail(res);
    } catch (err) {
      if (detailSeqRef.current !== seq) return;
      setError(err instanceof Error ? err.message : "加载工作项详情失败");
    } finally {
      if (detailSeqRef.current === seq) setLoading(false);
    }
  }, [detail?.item?.id, itemId, project.id]);

  useEffect(() => {
    void loadDetail();
  }, [loadDetail, workItemsVersion]);

  const linkedJobsForItem = useMemo(
    () => jobs.filter((j) => j.itemId === itemId),
    [itemId, jobs],
  );

  // Pull diff manifest fallback when server didn't embed diffSummaries
  useEffect(() => {
    if (!detail || (detail.diffSummaries && detail.diffSummaries.length > 0)) return;
    const candidateTicketIds = Array.from(
      new Set([
        ...(detail.linkedTickets ?? []).map((t) => t.id),
        ...(detail.linkedReports ?? []).map((r) => r.taskId),
        ...linkedJobsForItem.map((j) => j.id),
      ]),
    );
    if (candidateTicketIds.length === 0 || typeof api.getTaskReportDiffFiles !== "function") {
      return;
    }
    let cancelled = false;
    void Promise.allSettled(
      candidateTicketIds.slice(0, 4).map((tid) => api.getTaskReportDiffFiles(project.id, tid)),
    ).then((results) => {
      if (cancelled) return;
      const loaded: TaskReportDiffFilesResponse[] = [];
      for (const r of results) {
        if (r.status === "fulfilled" && r.value) loaded.push(r.value);
      }
      if (loaded.length > 0) setExtraDiffSummaries(loaded);
    });
    return () => {
      cancelled = true;
    };
  }, [detail, linkedJobsForItem, project.id]);

  const memberMap = useMemo(
    () =>
      buildMemberDisplayMap(
        [
          ...projectMembers,
          ...(studio?.members ?? []),
          ...(currentItem ? [currentItem.owner, currentItem.assignee, currentItem.requester, currentItem.reviewer] : []),
          ...(detail?.watchers ?? []),
          ...(detail?.linkedTickets ?? []).map((t) => t.initiator),
          ...(detail?.linkedReports ?? []).map((r) => r.initiator),
          ...(detail?.events ?? []).map((e) =>
            e.actorMemberId
              ? {
                  id: e.actorMemberId,
                  displayName: e.actorDisplayName ?? undefined,
                }
              : null,
          ),
        ],
        {
          currentMemberId: studio?.currentMemberId ?? null,
          currentUserId: studio?.user?.id ?? null,
          currentUser: studio?.user ?? null,
        },
      ),
    [
      currentItem,
      detail?.events,
      detail?.linkedReports,
      detail?.linkedTickets,
      detail?.watchers,
      projectMembers,
      studio?.currentMemberId,
      studio?.members,
      studio?.user,
    ],
  );

  const ticketLookup = useMemo(() => {
    const map = new Map<string, TicketTelemetryLookupEntry>();
    const liveTelemetryMap = studio?.executionTelemetryByTicketId ?? {};
    const jobsById = new Map(linkedJobsForItem.map((j) => [j.id, j]));
    for (const t of detail?.linkedTickets ?? []) {
      const liveTel = liveTelemetryMap[t.id] ?? null;
      const matchingJob = jobsById.get(t.id);
      const fallbackPhase: ExecutionPhase | null =
        t.telemetry?.phase ??
        matchingJob?.telemetry?.phase ??
        deriveExecutionPhaseFromLegacy({
          ticketStatus: t.ticketStatus,
          jobStatus: t.status,
          errorCategory: t.errorCategory ?? matchingJob?.errorCategory ?? null,
        });
      const tel: ExecutionTelemetry | null =
        liveTel ??
        t.telemetry ??
        matchingJob?.telemetry ??
        (fallbackPhase ? ({ phase: fallbackPhase } as ExecutionTelemetry) : null);
      const initiatorName =
        t.initiatorMemberId || t.initiator?.displayName
          ? resolveMemberDisplay(t.initiatorMemberId, memberMap, {
              preferredName: t.initiator?.displayName,
              fallbackLabel: "",
              currentMemberId: studio?.currentMemberId ?? null,
            }).displayName || null
          : null;
      map.set(t.id, {
        id: t.id,
        title: t.title,
        status: t.status,
        ticketStatus: t.ticketStatus ?? null,
        phase: tel?.phase ?? fallbackPhase,
        telemetry: tel,
        recoveryState: matchingJob?.recovery?.state ?? null,
        retainedReason: matchingJob?.recovery?.reason ?? null,
        lastError: matchingJob?.lastError ?? t.errorSummary ?? null,
        errorCategory:
          (t.errorCategory as SchedulingErrorCategory | null | undefined) ??
          matchingJob?.errorCategory ??
          null,
        workspaceMode:
          (t.workspaceMode as WorkspaceModeV2 | null | undefined) ??
          matchingJob?.workspaceMode ??
          null,
        sessionPurpose: t.sessionPurpose ?? matchingJob?.sessionPurpose ?? null,
        taskType: matchingJob?.taskType ?? null,
        roleLabel: t.roleLabel ?? matchingJob?.roleLabel ?? null,
        initiatorName,
      });
    }
    for (const job of linkedJobsForItem) {
      if (map.has(job.id)) continue;
      const liveTel = liveTelemetryMap[job.id] ?? null;
      const fallbackPhase = deriveExecutionPhaseFromLegacy({
        jobStatus: job.status,
        errorCategory: job.errorCategory ?? null,
      });
      const tel: ExecutionTelemetry | null =
        liveTel ??
        job.telemetry ??
        (fallbackPhase ? ({ phase: fallbackPhase } as ExecutionTelemetry) : null);
      map.set(job.id, {
        id: job.id,
        title: job.taskTitle,
        status: job.status,
        ticketStatus: job.status,
        phase: tel?.phase ?? fallbackPhase,
        telemetry: tel,
        recoveryState: job.recovery?.state ?? null,
        retainedReason: job.recovery?.reason ?? null,
        lastError: job.lastError ?? null,
        errorCategory: job.errorCategory ?? null,
        workspaceMode: job.workspaceMode ?? null,
        sessionPurpose: job.sessionPurpose ?? null,
        taskType: job.taskType ?? null,
        roleLabel: job.roleLabel ?? null,
      });
    }
    return map;
  }, [
    detail?.linkedTickets,
    linkedJobsForItem,
    memberMap,
    studio?.currentMemberId,
    studio?.executionTelemetryByTicketId,
  ]);

  const effectiveAssigneeDisplay = useMemo(
    () =>
      currentItem
        ? resolveWorkItemAssigneeDisplay(currentItem, memberMap, {
            currentMemberId: studio?.currentMemberId ?? null,
            fallbackJobs: linkedJobsForItem,
          })
        : null,
    [currentItem, linkedJobsForItem, memberMap, studio?.currentMemberId],
  );

  const memberOptions = useMemo(
    () =>
      buildMemberSelectOptions({
        members: projectMembers,
        extraMembers: [
          ...(currentItem
            ? [currentItem.owner, currentItem.assignee, currentItem.requester, currentItem.reviewer]
            : []),
          ...(detail?.watchers ?? []),
        ],
        studioMembers: studio?.members ?? [],
        selectedMemberId: currentItem?.assigneeMemberId,
        emptyOption: {
          value: "",
          label:
            effectiveAssigneeDisplay?.kind === "delegated_worker"
              ? effectiveAssigneeDisplay.displayName
              : "未指派",
        },
        currentMemberId: studio?.currentMemberId ?? null,
        currentUserId: studio?.user?.id ?? null,
        currentUser: studio?.user ?? null,
      }),
    [
      currentItem,
      detail?.watchers,
      effectiveAssigneeDisplay,
      projectMembers,
      studio?.currentMemberId,
      studio?.members,
      studio?.user,
    ],
  );

  const itemIndexById = useMemo(() => {
    const idx: Record<string, { number?: number | null; title: string }> = {};
    for (const w of workItems) {
      idx[w.id] = { number: w.number, title: w.title };
    }
    return idx;
  }, [workItems]);

  const derivedLifecycle = useMemo(
    () =>
      currentItem
        ? deriveTaskLifecycleStage({
            status: currentItem.status,
            lifecycleStage: currentItem.lifecycleStage,
            actualStartAt: currentItem.actualStartAt,
            archivedAt: currentItem.archivedAt,
            needsYouPayload: currentItem.needsYouPayload,
            linkedTickets:
              detail?.linkedTickets && detail.linkedTickets.length > 0
                ? detail.linkedTickets.map((t) => ({
                    status: t.status,
                    ticketStatus: t.ticketStatus,
                    hasReport: t.hasReport,
                    telemetry: t.telemetry,
                    errorCategory: t.errorCategory,
                  }))
                : linkedJobsForItem.map((j) => ({
                    status: j.status,
                    telemetry: j.telemetry,
                    errorCategory: j.errorCategory,
                  })),
            explorePlans: detail?.linkedExplorePlans,
            hasPlan: currentItem.hasPlan || (detail?.linkedExplorePlans?.length ?? 0) > 0,
            explorePlanIds: currentItem.explorePlanIds,
            reportCount: detail?.linkedReports?.length ?? currentItem.reportCount ?? 0,
          })
        : null,
    [currentItem, detail?.linkedExplorePlans, detail?.linkedReports, detail?.linkedTickets, linkedJobsForItem],
  );

  const viewModel = useMemo(() => {
    if (!currentItem) {
      return {
        isLightweightTask: true,
        artifactGroups: [],
        allArtifacts: [],
        subtasks: [],
        consolidatedSummary: null,
        dedupedChangedFilesCount: 0,
        totalAdditions: 0,
        totalDeletions: 0,
        dedupedEvents: [],
        taskArchetype: "lightweight" as const,
        stageTrack: { archetype: "lightweight" as const, label: "轻量单点型", currentIndex: 0, nodes: [] },
        effectiveProgress: 0,
        decisions: [],
        publishedDocs: [],
        processRecords: [],
        reportMediaItems: [],
      };
    }
    const safeDetail: WorkItemDetail = detail ?? {
      item: currentItem,
      checklists: [],
      dependencies: [],
      dependents: [],
      watcherMemberIds: [],
      events: [],
      links: [],
      linkedTickets: [],
    };
    return buildTaskArtifactViewModel({
      projectId: project.id,
      detail: safeDetail,
      fallbackChildWorkItems: workItems,
      extraDiffSummaries,
      resolveMediaUrl: (rawPath) => resolveTaskArtifactMediaUrl(project.id, rawPath),
      resolveMemberName: (memberId, fallback) =>
        memberId
          ? resolveMemberDisplay(memberId, memberMap, {
              preferredName: fallback,
              fallbackLabel: fallback ?? "",
              currentMemberId: studio?.currentMemberId ?? null,
            }).displayName || null
          : (fallback ?? null),
    });
  }, [
    currentItem,
    detail,
    extraDiffSummaries,
    memberMap,
    project.id,
    studio?.currentMemberId,
    workItems,
  ]);

  const nestedSubtasks = useMemo<TaskSubtaskNode[]>(() => {
    const seen = new Set<string>(viewModel.subtasks.map((s) => s.id));
    return viewModel.subtasks.map((node) => {
      if (node.kind !== "work_item") return node;
      const grandChildren = workItems
        .filter(
          (w) => w.parentItemId === node.id && !seen.has(w.id) && w.archivedAt == null,
        )
        .sort((a, b) => (a.number ?? 0) - (b.number ?? 0));
      if (grandChildren.length === 0) return node;
      const childNodes: TaskSubtaskNode[] = grandChildren.map((gc) => {
        seen.add(gc.id);
        const resolvedAssignee = gc.assigneeMemberId
          ? resolveMemberDisplay(gc.assigneeMemberId, memberMap, {
              preferredName: gc.assignee?.displayName,
              fallbackLabel: "",
              currentMemberId: studio?.currentMemberId ?? null,
            })
          : null;
        return {
          id: gc.id,
          kind: "work_item",
          code: gc.number ? `WI-${gc.number}` : gc.id.slice(0, 8),
          title: gc.title,
          discipline:
            gc.itemType === "design"
              ? "策划"
              : gc.itemType === "art"
                ? "美术"
                : gc.itemType === "qa"
                  ? "QA"
                  : gc.itemType === "bug"
                    ? "缺陷"
                    : "研发",
          status: gc.status,
          progress: gc.effectiveProgress ?? gc.progressPct ?? (gc.status === "done" ? 100 : 0),
          assigneeName: resolvedAssignee
            ? resolvedAssignee.displayName || null
            : (gc.assignee?.displayName ?? null),
          assigneeAvatarUrl: resolvedAssignee?.avatarUrl ?? null,
          outputCount: (gc.reportCount ?? 0) + (gc.childCount ?? 0),
          openTarget: {
            kind: "work_item",
            projectId: project.id,
            itemId: gc.id,
            title: gc.title,
          },
        };
      });
      return { ...node, children: [...(node.children ?? []), ...childNodes] };
    });
  }, [memberMap, project.id, studio?.currentMemberId, viewModel.subtasks, workItems]);

  const visiblePublishedDocs = useMemo(
    () =>
      viewModel.publishedDocs.filter(
        (d) =>
          !/\.(?:png|jpe?g|webp|gif|svg|bmp|mp4|webm|mov|mp3|wav|ogg|m4a)(?:$|\?)/i.test(
            d.docPath,
          ),
      ),
    [viewModel.publishedDocs],
  );

  const hasFormalArtDoc = useMemo(
    () => visiblePublishedDocs.some((d) => d.category === "art"),
    [visiblePublishedDocs],
  );

  const artThumbnails = useMemo(
    () =>
      viewModel.artifactGroups
        .find((g) => g.kind === "art_asset")
        ?.items.filter((i) => Boolean(i.thumbnailUrl)) ?? [],
    [viewModel.artifactGroups],
  );

  const qaProcessThumbnails = useMemo(
    () =>
      viewModel.artifactGroups
        .find((g) => g.kind === "qa_report")
        ?.items.filter((i) => Boolean(i.thumbnailUrl)) ?? [],
    [viewModel.artifactGroups],
  );

  const parentItem = useMemo(
    () =>
      currentItem?.parentItemId
        ? workItems.find((w) => w.id === currentItem.parentItemId) ?? null
        : null,
    [currentItem?.parentItemId, workItems],
  );

  // Actions
  const handlePatch = useCallback(
    async (patch: {
      title?: string;
      descriptionMd?: string;
      priority?: WorkItemPriority;
      taskArchetype?: TaskArchetype;
      startAt?: number | null;
      dueAt?: number | null;
      progressPct?: number;
      reviewPolicy?: WorkItemReviewPolicy;
    }) => {
      if (!detail?.item) return;
      setBusy(true);
      setError(null);
      try {
        await api.updateWorkItem(project.id, detail.item.id, {
          expectedVersion: detail.item.version,
          ...patch,
        });
        notifyChanged();
        await loadDetail();
      } catch (err) {
        setError(err instanceof Error ? err.message : "更新任务失败");
      } finally {
        setBusy(false);
      }
    },
    [detail?.item, loadDetail, notifyChanged, project.id],
  );

  const handleAssign = useCallback(
    async (memberId: string | null) => {
      if (!detail?.item) return;
      setBusy(true);
      setError(null);
      try {
        await api.assignWorkItem(project.id, detail.item.id, detail.item.version, memberId);
        notifyChanged();
        await loadDetail();
      } catch (err) {
        setError(err instanceof Error ? err.message : "指派执行人失败");
      } finally {
        setBusy(false);
      }
    },
    [detail?.item, loadDetail, notifyChanged, project.id],
  );

  const handleTransition = useCallback(
    async (
      toStatus: WorkItemStatus,
      reason?: string,
      lifecycleStage?: TaskLifecycleStage,
    ) => {
      if (!detail?.item) return;
      if ((toStatus === "blocked" || toStatus === "canceled") && !reason?.trim()) {
        setPendingStatus(toStatus);
        return;
      }
      setBusy(true);
      setError(null);
      try {
        await api.transitionWorkItem(project.id, detail.item.id, {
          expectedVersion: detail.item.version,
          toStatus,
          reason: reason?.trim() || undefined,
          lifecycleStage,
        });
        setPendingStatus(null);
        setReasonDraft("");
        notifyChanged();
        await loadDetail();
      } catch (err) {
        setError(err instanceof Error ? err.message : "状态流转失败");
      } finally {
        setBusy(false);
      }
    },
    [detail?.item, loadDetail, notifyChanged, project.id],
  );

  const handleReviewDecision = useCallback(
    async (toStatus: WorkItemStatus, fallbackReason: string, lifecycleStage: TaskLifecycleStage) => {
      if (!detail?.item) return;
      const note = reviewComment.trim();
      const combined = note ? `${fallbackReason}：${note}` : fallbackReason;
      if (note && typeof api.addWorkItemComment === "function") {
        await api.addWorkItemComment(project.id, detail.item.id, combined);
      }
      await handleTransition(toStatus, combined, lifecycleStage);
      setReviewComment("");
      setReviewPanelOpen(false);
    },
    [detail?.item, handleTransition, project.id, reviewComment],
  );

  const handleAnswer = useCallback(
    async (choice?: string) => {
      if (!detail?.item) return;
      const freeText = answerText.trim();
      if (!choice && !freeText) return;
      setBusy(true);
      setError(null);
      try {
        await api.answerWorkItemDecision(project.id, detail.item.id, {
          choice,
          freeText: freeText || undefined,
        });
        setAnswerText("");
        notifyChanged();
        await loadDetail();
      } catch (err) {
        setError(err instanceof Error ? err.message : "提交答复失败");
      } finally {
        setBusy(false);
      }
    },
    [answerText, detail?.item, loadDetail, notifyChanged, project.id],
  );

  const handleSectionChanged = useCallback(
    async (opts?: { refreshDocs?: boolean }) => {
      if (opts?.refreshDocs) {
        invalidateKnowledgeListingCache(project.id);
        bumpDocsDataVersion(project.id);
      }
      notifyChanged();
      await loadDetail();
    },
    [loadDetail, notifyChanged, project.id],
  );

  const handleToggleChildWorkItemStatus = useCallback(
    async (childId: string, nextDone: boolean) => {
      const target =
        detail?.childWorkItems?.find((w) => w.id === childId) ??
        workItems.find((w) => w.id === childId);
      if (!target) return;
      setBusy(true);
      setError(null);
      try {
        await api.transitionWorkItem(project.id, childId, {
          expectedVersion: target.version,
          toStatus: nextDone ? "done" : "in_progress",
          lifecycleStage: nextDone ? "completed" : "executing",
        });
        notifyChanged();
        await loadDetail();
      } catch (err) {
        setError(err instanceof Error ? err.message : "更新子任务状态失败");
      } finally {
        setBusy(false);
      }
    },
    [detail?.childWorkItems, loadDetail, notifyChanged, project.id, workItems],
  );

  const handleRetryTicket = useCallback(
    async (ticket: TicketTelemetryLookupEntry) => {
      setBusy(true);
      setError(null);
      try {
        if (
          ticket.phase === "waiting_auth_recovery" &&
          typeof api.resumeTicketRecovery === "function"
        ) {
          await api.resumeTicketRecovery(project.id, ticket.id, {
            mode: "auth_recovered",
          });
        } else if (
          ticket.status !== "stopped" &&
          typeof api.resumeTicketRecovery === "function"
        ) {
          await api.resumeTicketRecovery(project.id, ticket.id, {
            mode: "retry_now",
          });
        } else if (typeof api.retryDispatchWorker === "function") {
          await api.retryDispatchWorker(project.id, ticket.id, "incremental");
        }
        notifyChanged();
        await loadDetail();
      } catch (err) {
        setError(err instanceof Error ? err.message : "重试恢复失败");
      } finally {
        setBusy(false);
      }
    },
    [loadDetail, notifyChanged, project.id],
  );

  const handleOpenTarget = useCallback(
    (target: TaskArtifactOpenTarget) => {
      switch (target.kind) {
        case "knowledge_doc":
          rightDockActions?.openRightDockPane({
            kind: "knowledge_doc",
            title: target.title,
            payload: { projectId: target.projectId, path: target.path, title: target.title },
          });
          break;
        case "creative_plan":
          rightDockActions?.openRightDockPane({
            kind: "creative_plan",
            title: target.title,
            payload: { projectId: target.projectId, planId: target.planId },
          });
          break;
        case "image_viewer":
          rightDockActions?.openRightDockPane({
            kind: "image_viewer",
            singletonKey: `image:${target.sourcePath ?? target.src}`,
            title: target.title ?? "图片预览",
            payload: {
              src: target.src,
              rawSrc: target.src,
              alt: target.title ?? "美术产出",
              title: target.title,
              sourcePath: target.sourcePath,
              sourceLabel: target.sourceLabel,
              gallery: target.gallery?.map((g) => ({
                id: g.id,
                src: g.src,
                alt: g.alt,
                title: g.title,
                sourcePath: g.sourcePath,
                sourceLabel: g.sourceLabel,
              })),
            },
          });
          break;
        case "task_report":
          rightDockActions?.openRightDockPane({
            kind: "task_report",
            title: target.title,
            payload: { projectId: target.projectId, taskId: target.taskId },
          });
          break;
        case "worker_session":
          if (rightDockActions?.openRightDockPane) {
            rightDockActions.openRightDockPane({
              kind: "worker_session",
              title: target.title,
              payload: { projectId: target.projectId, jobId: target.jobId },
            });
          } else {
            studio?.openWorkerLiveSession?.(target.jobId, {
              projectId: project.id,
              target: "center",
            });
          }
          break;
        case "work_item":
          rightDockActions?.openRightDockPane({
            kind: "work_item",
            title: target.title,
            payload: { projectId: target.projectId, itemId: target.itemId },
          });
          break;
        case "task_summary":
          rightDockActions?.openRightDockPane({
            kind: "task_summary",
            title: target.title ?? "汇总验收报告",
            payload: { projectId: target.projectId, itemId: target.itemId },
          });
          break;
        case "external_url":
          if (!rightDockActions?.openExternalLink?.(target.url, "generic")) {
            window.open(target.url, "_blank", "noopener,noreferrer");
          }
          break;
      }
    },
    [project.id, rightDockActions, studio],
  );

  const handleOpenSummary = useCallback(() => {
    if (!currentItem) return;
    rightDockActions?.openRightDockPane({
      kind: "task_summary",
      title: `汇总 · ${formatWorkItemKey(currentItem)}`,
      payload: { projectId: project.id, itemId: currentItem.id },
    });
  }, [currentItem, project.id, rightDockActions]);

  const handleOpenOriginThread = useCallback(() => {
    if (!currentItem?.originThreadId) return;
    const opts = { messageId: currentItem.originMessageId ?? null };
    if (v3?.openOriginThread) {
      void v3.openOriginThread(project.id, currentItem.originThreadId, opts);
      return;
    }
    if (studio?.openOriginThread) {
      studio.openOriginThread(project.id, currentItem.originThreadId, opts);
      return;
    }
    v3?.enterProjectComm?.(project.id, { navigationMode: "drill" });
  }, [currentItem?.originMessageId, currentItem?.originThreadId, project.id, studio, v3]);

  const handleCopyLink = useCallback(() => {
    const url = typeof window !== "undefined" ? `${window.location.origin}${window.location.pathname}#work-item=${itemId}` : itemId;
    void navigator.clipboard?.writeText(url);
    setCopiedLink(true);
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    copyTimerRef.current = setTimeout(() => setCopiedLink(false), 1800);
  }, [itemId]);

  const handleSelectChildWorkItem = useCallback(
    (childId: string, openInDock: boolean) => {
      if (openInDock) {
        rightDockActions?.openRightDockPane({
          kind: "work_item",
          payload: { projectId: project.id, itemId: childId },
        });
        return;
      }
      v3?.setSelectedWorkItemId?.(childId);
    },
    [project.id, rightDockActions, v3],
  );

  const isPendingReview = Boolean(
    currentItem && (currentItem.isPendingReview || derivedLifecycle?.stage === "reviewing"),
  );
  const hasNeedsYouCard = Boolean(
    derivedLifecycle?.needsYou && currentItem?.needsYouPayload,
  );
  const summaryDockActiveForItem = Boolean(
    rightDockOpen &&
      studio?.activeRightDockTab?.kind === "task_summary" &&
      (studio.activeRightDockTab.payload as { itemId?: string } | undefined)?.itemId === itemId,
  );
  const demotePrimaryCta =
    (reviewPanelOpen && Boolean(detail?.item)) ||
    hasNeedsYouCard ||
    Boolean(pendingStatus) ||
    summaryDockActiveForItem;

  const primaryWorkflowAction = useMemo(() => {
    const stage = derivedLifecycle?.stage;
    if (stage === "completed") {
      return {
        label: "重新打开",
        onClick: () => void handleTransition("in_progress", undefined, "executing"),
      };
    }
    if (stage === "reviewing") {
      return {
        label: "确认完成",
        onClick: () => void handleReviewDecision("done", "Owner 确认验收完成", "completed"),
      };
    }
    if (stage === "executing") {
      return {
        label: "提交审阅",
        onClick: () => void handleTransition("in_progress", undefined, "reviewing"),
      };
    }
    return {
      label: "开始执行",
      onClick: () => void handleTransition("in_progress", undefined, "executing"),
    };
  }, [derivedLifecycle?.stage, handleReviewDecision, handleTransition]);

  const moreMenuItems: MenuItem[] = useMemo(
    () => [
      {
        id: "add-decision",
        label: "记录关键决策",
        icon: "git-branch",
        testId: "work-detail-menu-add-decision",
        onSelect: () => setDecisionComposerOpen(true),
      },
      {
        id: "link-doc",
        label: "关联沉淀文档",
        icon: "file-text",
        testId: "work-detail-menu-link-doc",
        onSelect: () => setDocLinkPickerOpen(true),
      },
      {
        id: "add-checklist",
        label: "添加检查项",
        icon: "clipboard-check",
        testId: "work-detail-menu-add-checklist",
        onSelect: () => setShowAddChecklistExternal(true),
      },
      {
        id: "bookmark",
        label: isBookmarked ? "取消收藏" : "收藏工作项",
        icon: "bookmark",
        dividerBefore: true,
        testId: "work-detail-bookmark-btn",
        onSelect: () => toggleWorkItemBookmark(project.id, itemId),
      },
      {
        id: "copy-link",
        label: copiedLink ? "已复制链接" : "复制分享链接",
        icon: copiedLink ? "check" : "link",
        testId: "work-detail-share-btn",
        onSelect: handleCopyLink,
      },
      {
        id: "review",
        label: "审阅并填意见",
        icon: "shield-check",
        testId: "work-detail-menu-review",
        onSelect: () => setReviewPanelOpen(true),
      },
      {
        id: "open-board",
        label: "在看板中查看",
        icon: "kanban",
        testId: "work-detail-menu-open-board",
        onSelect: () => v3?.enterProjectBoard?.(project.id, { navigationMode: "peer" }),
      },
      ...(viewModel.consolidatedSummary?.canShowSummary
        ? [
            {
              id: "open-summary",
              label: "打开汇总验收报告",
              icon: "clipboard-check" as const,
              testId: "work-detail-menu-summary",
              onSelect: handleOpenSummary,
            },
          ]
        : []),
      {
        id: "archive",
        label: "归档任务",
        icon: "archive",
        tone: "danger",
        dividerBefore: true,
        testId: "work-detail-menu-archive",
        onSelect: () => {
          if (!detail?.item) return;
          void api
            .archiveOrDeleteWorkItem(project.id, detail.item.id, "archive")
            .then(() => {
              notifyChanged();
              onBackToBoard();
            });
        },
      },
    ],
    [
      copiedLink,
      detail?.item,
      handleCopyLink,
      handleOpenSummary,
      isBookmarked,
      itemId,
      notifyChanged,
      onBackToBoard,
      project.id,
      v3,
      viewModel.consolidatedSummary?.canShowSummary,
    ],
  );

  const normalizedDescriptionMd = useMemo(
    () => normalizeWorkItemDescription(currentItem?.descriptionMd, currentItem),
    [currentItem],
  );

  const outlineContentKey = [
    itemId,
    normalizedDescriptionMd.length,
    viewModel.decisions.length,
    viewModel.publishedDocs.length,
    viewModel.processRecords.length,
    nestedSubtasks.length,
    viewModel.dedupedEvents.length,
  ].join(":");

  const commentsToRender = viewModel.dedupedEvents;

  return (
    <div
      data-testid="work-item-detail-canvas"
      className="gs-task-detail-layout flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-[var(--page-canvas,var(--gs-surface))]"
    >
      <TaskDetailHeroHeader
        projectName={project.name}
        item={currentItem}
        parentItem={parentItem}
        onSelectParentItem={(pid) => v3?.setSelectedWorkItemId?.(pid)}
        taskArchetype={viewModel.taskArchetype}
        lifecycleStage={derivedLifecycle?.stage}
        exceptionState={derivedLifecycle?.exception}
        progress={viewModel.effectiveProgress}
        hideBackToBoard={hideBackToBoard}
        backLabel={backLabel}
        backTestId={backTestId}
        onBackToBoard={onBackToBoard}
        isReviewing={isPendingReview}
        hasSummaryEntry={Boolean(viewModel.consolidatedSummary?.canShowSummary)}
        onOpenSummary={handleOpenSummary}
        onRequestChanges={() => setReviewPanelOpen(true)}
        primaryActionLabel={primaryWorkflowAction.label}
        onPrimaryAction={primaryWorkflowAction.onClick}
        demotePrimaryCta={demotePrimaryCta}
        busy={busy}
        moreMenuOpen={moreMenuOpen}
        onToggleMoreMenu={() => setMoreMenuOpen((v) => !v)}
        onCloseMoreMenu={() => setMoreMenuOpen(false)}
        moreMenuItems={moreMenuItems}
        moreBtnRef={moreBtnRef}
      />

      {/* Single inline review opinion bar (opened on demand via 退回修改 / ⋯ -> 审阅) */}
      {reviewPanelOpen && detail?.item ? (
        <div
          data-testid="work-detail-review-bar"
          className="gs-hairline-b flex shrink-0 flex-wrap items-center gap-2 bg-[var(--surface,var(--gs-surface-subtle))] px-4 py-2"
        >
          <input
            type="text"
            data-testid="work-detail-review-comment"
            value={reviewComment}
            onChange={(e) => setReviewComment(e.target.value)}
            placeholder="可选：填写审阅意见或退回修改要求…"
            className="h-[28px] min-w-[200px] flex-1 rounded-[6px] border border-[var(--input-border,var(--gs-border))] bg-[var(--page-canvas,var(--gs-surface))] px-2.5 text-[12px] text-[var(--foreground,var(--gs-text))] outline-none placeholder:text-[var(--faint-foreground,var(--gs-text-subtle))]"
          />
          <Button
            variant="primary"
            size="md"
            disabled={busy}
            testId="work-detail-review-approve"
            onClick={() => void handleReviewDecision("done", "审阅批准通过", "completed")}
          >
            批准通过
          </Button>
          <Button
            variant="ghost"
            size="md"
            disabled={busy}
            testId="work-detail-review-revise"
            onClick={() => void handleReviewDecision("in_progress", "退回修改", "executing")}
          >
            退回修改
          </Button>
          <IconActionButton
            icon="close"
            size="sm"
            label="关闭审阅栏"
            tooltip="关闭审阅栏"
            onClick={() => setReviewPanelOpen(false)}
          />
        </div>
      ) : null}

      {error ? (
        <div
          role="alert"
          className="mx-auto mt-3 w-full max-w-[800px] rounded-[8px] bg-[var(--destructive-soft,var(--gs-danger-soft))] px-3 py-2 text-[12px] text-[var(--destructive,var(--gs-danger))]"
        >
          {error}
        </div>
      ) : null}

      <div className="flex min-h-0 min-w-0 flex-1 overflow-hidden">
        {/* Main single-column narrative canvas (Layout A, max-width 800px) */}
        <div className="gs-task-narrative-col relative flex min-h-0 min-w-0 flex-1 overflow-hidden">
          <div
            ref={docScrollRef}
            className="min-h-0 min-w-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-contain px-4 pt-5 pb-24 sm:px-8 sm:pt-7 lg:pb-12"
          >
            <div
              ref={docContentRef}
              className="gs-work-doc-content mx-auto flex w-full max-w-[800px] min-w-0 flex-col gap-5"
            >
              {loading && !currentItem ? (
                <div className="py-12 text-center text-[12px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                  正在加载任务详情…
                </div>
              ) : !currentItem ? (
                <EmptyState
                  icon="alert-circle"
                  title="未找到该工作项"
                  description="该工作项可能已被归档或删除。"
                  primaryAction={
                    hideBackToBoard ? undefined : { label: backLabel, onClick: onBackToBoard }
                  }
                />
              ) : (
                <>
                  <div className="space-y-2.5">
                    {viewModel.stageTrack.nodes.length > 0 ? (
                      <nav
                        data-testid="work-detail-stage-track"
                        aria-label="任务阶段轨迹"
                        className="flex flex-wrap items-center gap-1 text-[11px] text-[var(--faint-foreground,var(--gs-text-subtle))]"
                      >
                        {viewModel.stageTrack.nodes.map((node, idx) => (
                          <span key={node.key} className="inline-flex items-center gap-1">
                            <span
                              className={
                                node.state === "current"
                                  ? "rounded-[4px] bg-[var(--surface-selected,var(--gs-surface-hover))] px-1.5 py-0.5 font-semibold text-[var(--foreground,var(--gs-text-strong))]"
                                  : node.state === "done"
                                    ? "px-1 py-0.5 text-[var(--muted-foreground,var(--gs-text-secondary))]"
                                    : "px-1 py-0.5"
                              }
                            >
                              {node.label}
                            </span>
                            {idx < viewModel.stageTrack.nodes.length - 1 ? (
                              <span aria-hidden="true">›</span>
                            ) : null}
                          </span>
                        ))}
                      </nav>
                    ) : null}

                    <TaskDetailHeroTitle
                      item={currentItem}
                      disabled={busy || !detail?.item}
                      onSaveTitle={(nextTitle) => handlePatch({ title: nextTitle })}
                    />

                    <TaskInlinePropertiesBar
                      item={currentItem}
                      hasDetail={Boolean(detail?.item)}
                      derivedLifecycle={derivedLifecycle}
                      viewModel={viewModel}
                      busy={busy}
                      memberOptions={memberOptions}
                      memberMap={memberMap}
                      effectiveAssigneeDisplay={effectiveAssigneeDisplay}
                      currentMemberId={studio?.currentMemberId ?? null}
                      dependencies={detail?.dependencies ?? []}
                      dependents={detail?.dependents ?? []}
                      itemIndexById={itemIndexById}
                      workItems={workItems}
                      onStatusChange={(v) => {
                        if (v === "reviewing") {
                          void handleTransition("in_progress", undefined, "reviewing");
                        } else if (v === "in_progress") {
                          void handleTransition("in_progress", undefined, "executing");
                        } else {
                          void handleTransition(v as WorkItemStatus);
                        }
                      }}
                      onPatch={(patch) => void handlePatch(patch)}
                      onAssign={(memberId) => void handleAssign(memberId)}
                      onOpenOriginThread={handleOpenOriginThread}
                      onOpenWorkItemInCol4={(targetId) =>
                        handleOpenTarget({ kind: "work_item", projectId: project.id, itemId: targetId })
                      }
                    />
                  </div>

                  {/* Pending decision inline block */}
                  {hasNeedsYouCard && currentItem.needsYouPayload ? (
                    <section
                      data-testid="work-detail-needs-you-card"
                      className="space-y-2.5 rounded-[10px] bg-[var(--warning-soft,var(--gs-warning-soft))] p-3.5"
                    >
                      <div className="flex items-center gap-1.5 text-[12px] font-semibold text-[var(--foreground,var(--gs-text-strong))]">
                        <StatusDot tone="warning" size={7} />
                        <span>需要你拍板</span>
                      </div>
                      <p className="text-[13px] leading-5 text-[var(--foreground,var(--gs-text))]">
                        {currentItem.needsYouPayload.question}
                      </p>
                      {currentItem.needsYouPayload.options.length > 0 ? (
                        <div className="flex flex-wrap gap-1.5">
                          {currentItem.needsYouPayload.options.map((opt) => (
                            <Button
                              key={opt.id}
                              variant="secondary"
                              size="md"
                              disabled={busy}
                              onClick={() => void handleAnswer(opt.label)}
                            >
                              {opt.label}
                            </Button>
                          ))}
                        </div>
                      ) : null}
                      <div className="flex items-center gap-2">
                        <input
                          type="text"
                          value={answerText}
                          onChange={(e) => setAnswerText(e.target.value)}
                          placeholder="补充说明或直接答复…"
                          className="h-[28px] flex-1 rounded-[6px] border border-[var(--input-border,var(--gs-border))] bg-[var(--page-canvas,var(--gs-surface))] px-2.5 text-[12px] outline-none"
                        />
                        <Button
                          variant={reviewPanelOpen ? "secondary" : "primary"}
                          size="md"
                          disabled={busy}
                          onClick={() => void handleAnswer()}
                        >
                          提交答复
                        </Button>
                      </div>
                    </section>
                  ) : null}

                  {/* Status reason prompt when switching to blocked/canceled */}
                  {pendingStatus ? (
                    <section className="space-y-2 rounded-[8px] bg-[var(--muted-fill,var(--gs-surface-subtle))] p-3">
                      <div className="text-[12px] text-[var(--foreground,var(--gs-text))]">
                        切换到「{STATUS_OPTIONS.find((o) => o.value === pendingStatus)?.label ?? pendingStatus}」需填写原因：
                      </div>
                      <input
                        type="text"
                        value={reasonDraft}
                        onChange={(e) => setReasonDraft(e.target.value)}
                        placeholder="填写阻塞或取消原因…"
                        className="h-[28px] w-full rounded-[6px] border border-[var(--input-border,var(--gs-border))] bg-[var(--page-canvas,var(--gs-surface))] px-2.5 text-[12px]"
                      />
                      <div className="flex items-center justify-end gap-1.5">
                        <Button variant="ghost" size="sm" onClick={() => setPendingStatus(null)}>
                          取消
                        </Button>
                        <Button
                          variant={reviewPanelOpen || hasNeedsYouCard ? "secondary" : "primary"}
                          size="sm"
                          disabled={!reasonDraft.trim()}
                          onClick={() => void handleTransition(pendingStatus, reasonDraft)}
                        >
                          确认变更
                        </Button>
                      </div>
                    </section>
                  ) : null}

                  {/* Block 1: Single Source of Truth Description & Done Means */}
                  <section
                    data-testid="work-detail-description-section"
                    className="space-y-3"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <h2 className="m-0 text-[12px] font-semibold text-[var(--muted-foreground,var(--gs-text-muted))]">
                        任务说明
                      </h2>
                      {detail?.item && !editingDesc ? (
                        <button
                          type="button"
                          onClick={() => {
                            setDescDraft(currentItem.descriptionMd ?? "");
                            setEditingDesc(true);
                          }}
                          className="rounded-[5px] border-0 bg-transparent px-1.5 py-0.5 text-[11px] font-medium text-[var(--muted-foreground,var(--gs-text-muted))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text-strong))]"
                        >
                          编辑
                        </button>
                      ) : null}
                    </div>
                    {editingDesc ? (
                      <div className="space-y-2">
                        <textarea
                          rows={6}
                          value={descDraft}
                          onChange={(e) => setDescDraft(e.target.value)}
                          placeholder="输入任务背景、目标与约束…"
                          className="w-full rounded-[8px] border border-[var(--input-border,var(--gs-border))] bg-[var(--surface,var(--gs-surface))] p-3 text-[13px] leading-6 text-[var(--foreground,var(--gs-text))] outline-none"
                        />
                        <div className="flex items-center justify-end gap-1.5">
                          <Button variant="ghost" size="sm" onClick={() => setEditingDesc(false)}>
                            取消
                          </Button>
                          <Button
                            variant={demotePrimaryCta ? "secondary" : "primary"}
                            size="sm"
                            disabled={busy}
                            onClick={() => {
                              setEditingDesc(false);
                              void handlePatch({ descriptionMd: descDraft });
                            }}
                          >
                            保存说明
                          </Button>
                        </div>
                      </div>
                    ) : normalizedDescriptionMd ? (
                      <div className="gs-report-prose">
                        <MarkdownContent
                          content={normalizedDescriptionMd}
                          context={{
                            surface: "generic",
                            projectId: project.id,
                            onOpenKnowledgeDoc: (docPath) =>
                              handleOpenTarget({
                                kind: "knowledge_doc",
                                projectId: project.id,
                                path: docPath,
                              }),
                          }}
                        />
                      </div>
                    ) : (
                      <p className="m-0 text-[13px] text-[var(--faint-foreground,var(--gs-text-subtle))]">
                        暂无任务说明。
                      </p>
                    )}

                    {currentItem.doneMeans?.trim() ? (
                      <div className="rounded-[8px] bg-[var(--muted-fill,var(--gs-surface-subtle))]/60 px-3 py-2 text-[12px] leading-5 text-[var(--muted-foreground,var(--gs-text-secondary))]">
                        <span className="font-medium text-[var(--foreground,var(--gs-text-strong))]">
                          验收标准：
                        </span>
                        {currentItem.doneMeans}
                      </div>
                    ) : null}
                  </section>

                  {/* Layer 2: Decisions (stays inside task, never pollutes Docs) */}
                  <TaskDecisionsSection
                    projectId={project.id}
                    itemId={itemId}
                    decisions={viewModel.decisions}
                    processRecords={viewModel.processRecords}
                    hasOriginThread={Boolean(currentItem.originThreadId)}
                    composerOpen={decisionComposerOpen}
                    onSetComposerOpen={setDecisionComposerOpen}
                    busy={busy || !detail?.item}
                    onOpenTarget={handleOpenTarget}
                    onOpenOriginThread={handleOpenOriginThread}
                    onChanged={handleSectionChanged}
                  />

                  {/* Layer 3: Subtasks C-position tree */}
                  <TaskSubtasksTreeSection
                    projectId={project.id}
                    subtasks={nestedSubtasks}
                    ticketLookup={ticketLookup}
                    memberMap={memberMap}
                    checklists={detail?.checklists ?? []}
                    busy={busy || !detail?.item}
                    showAddChecklistExternal={showAddChecklistExternal}
                    onSelectChildWorkItem={handleSelectChildWorkItem}
                    onToggleChildWorkItemStatus={handleToggleChildWorkItemStatus}
                    onOpenTicketSession={(ticketId) =>
                      handleOpenTarget({
                        kind: "worker_session",
                        projectId: project.id,
                        jobId: ticketId,
                      })
                    }
                    onRetryTicket={(t) => void handleRetryTicket(t)}
                    onToggleChecklist={(clId, isDone) => {
                      void api
                        .updateWorkItemChecklist(project.id, itemId, clId, { isDone })
                        .then(() => {
                          notifyChanged();
                          return loadDetail();
                        });
                    }}
                    onDeleteChecklist={(clId) => {
                      void api
                        .deleteWorkItemChecklist(project.id, itemId, clId)
                        .then(() => {
                          notifyChanged();
                          return loadDetail();
                        });
                    }}
                    onAddChecklist={async (title) => {
                      await api.addWorkItemChecklist(project.id, itemId, title);
                      notifyChanged();
                      await loadDetail();
                    }}
                    onRecovered={() => {
                      notifyChanged();
                      void loadDetail();
                    }}
                  />

                  {/* Layer 4: Published Docs (authoritative copy lives in Docs domain) */}
                  <TaskPublishedDocsSection
                    projectId={project.id}
                    itemId={itemId}
                    publishedDocs={visiblePublishedDocs}
                    artThumbnails={hasFormalArtDoc ? artThumbnails : []}
                    linkPickerOpen={docLinkPickerOpen}
                    onSetLinkPickerOpen={setDocLinkPickerOpen}
                    busy={busy || !detail?.item}
                    onOpenTarget={handleOpenTarget}
                    onChanged={handleSectionChanged}
                  />

                  {/* Layer 5: Task-local Process & Execution Records */}
                  <TaskProcessRecordsSection
                    processRecords={viewModel.processRecords}
                    processThumbnails={
                      hasFormalArtDoc
                        ? qaProcessThumbnails
                        : [...artThumbnails, ...qaProcessThumbnails]
                    }
                    reportMediaItems={viewModel.reportMediaItems ?? []}
                    onOpenTarget={handleOpenTarget}
                    onOpenSummary={handleOpenSummary}
                  />

                  {/* Layer 6: Single Deduplicated Activity & Comments Timeline */}
                  <section
                    data-testid="work-detail-activity-section"
                    className="gs-hairline-t space-y-3 pt-5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <h2 className="m-0 text-[12px] font-semibold text-[var(--muted-foreground,var(--gs-text-muted))]">
                        动态与评论
                      </h2>
                      <span className="font-mono text-[11px] tabular-nums text-[var(--faint-foreground,var(--gs-text-subtle))]">
                        {commentsToRender.length}
                      </span>
                    </div>

                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        value={commentInput}
                        onChange={(e) => setCommentInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" && commentInput.trim()) {
                            e.preventDefault();
                            void api
                              .addWorkItemComment(project.id, itemId, commentInput.trim())
                              .then(() => {
                                setCommentInput("");
                                notifyChanged();
                                return loadDetail();
                              });
                          }
                        }}
                        placeholder="添加评论…"
                        className="h-[28px] flex-1 rounded-[6px] border border-[var(--input-border,var(--gs-border))] bg-[var(--surface,var(--gs-surface))] px-2.5 text-[12px] outline-none placeholder:text-[var(--faint-foreground,var(--gs-text-subtle))]"
                      />
                      <Button
                        variant="ghost"
                        size="md"
                        leadingIcon="send"
                        testId="work-detail-comment-submit"
                        disabled={!commentInput.trim()}
                        className={
                          commentInput.trim()
                            ? "gs-work-detail-inline-submit gs-work-detail-send-active"
                            : "gs-work-detail-inline-submit"
                        }
                        onClick={() =>
                          void api
                            .addWorkItemComment(project.id, itemId, commentInput.trim())
                            .then(() => {
                              setCommentInput("");
                              notifyChanged();
                              return loadDetail();
                            })
                        }
                      >
                        发送
                      </Button>
                    </div>

                    {commentsToRender.length > 0 ? (
                      <div className="divide-y divide-[var(--border,var(--gs-hairline))]">
                        {commentsToRender
                          .slice(-30)
                          .reverse()
                          .map((ev) => (
                            <div key={ev.id} className="py-2.5 text-[12px]">
                              <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                                <span className="flex items-center gap-1.5">
                                  <StatusDot
                                    tone={EVENT_KIND_TONE[ev.kind] ?? "neutral"}
                                    size={5}
                                  />
                                  <span className="font-medium text-[var(--foreground,var(--gs-text))]">
                                    {resolveMemberDisplay(ev.actorMemberId, memberMap, {
                                      preferredName: ev.actorDisplayName,
                                      fallbackLabel: "系统",
                                      currentMemberId: studio?.currentMemberId ?? null,
                                    }).displayName}
                                  </span>
                                  <span>{getEventKindLabel(ev)}</span>
                                </span>
                                <span className="font-mono tabular-nums">
                                  {formatDateTimeShort(ev.createdAt)}
                                </span>
                              </div>
                              {ev.bodyMd?.trim() ? (
                                <div className="mt-1 text-[13px] leading-5 text-[var(--foreground,var(--gs-text))]">
                                  {ev.bodyMd.trim()}
                                </div>
                              ) : null}
                            </div>
                          ))}
                      </div>
                    ) : null}
                  </section>
                </>
              )}
            </div>
          </div>

          <Suspense fallback={null}>
            <LazyTaskDocMinimapOutline
              scrollContainerRef={docScrollRef}
              contentContainerRef={docContentRef}
              contentKey={outlineContentKey}
              enabled={Boolean(currentItem) && !editingDesc}
            />
          </Suspense>
        </div>
      </div>
    </div>
  );
}

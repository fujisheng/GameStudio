import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import type {
  BotTurn,
  OrgMemberSummary,
  Project,
  ProjectOrgMember,
  TaskReportDiffFileSummary,
  WorkItem,
  WorkItemDetail,
  WorkItemPriority,
  WorkItemStatus,
} from "@gamestudio/protocol";
import {
  api,
  type TaskReportDiffFilesResponse,
  type TaskReportRecord,
  type WorkerJob,
} from "../../../lib/api";
import {
  buildMemberDisplayMap,
  buildMemberSelectOptions,
  resolveMemberDisplay,
} from "../../../lib/member-display";
import { reconcileReportChangedFiles } from "../../../lib/report-diff-utils";
import { useOptionalRightDockActions } from "../../../lib/right-dock";
import { useOptionalStudio } from "../../../lib/store";
import { useTargetReportAnnotations } from "../../../lib/use-target-report-annotations";
import { formatWorkItemKey } from "../../../lib/v3/key-tasks";
import {
  getWorkDetailSubTab,
  setWorkDetailSubTab,
  toggleWorkItemBookmark,
  useWorkCol2State,
  type WorkDetailSubTab,
} from "../../../lib/v3/work-col2-store";
import { MemberMicroBadge, PriorityMicroText } from "../../board/WorkItemCard";
import { StudioIcon, type StudioIconName } from "../../icons";
import { InspectorTaskReportBody } from "../../InspectorTaskReportBody";
import { MarkdownContent } from "../../MarkdownContent";
import { ReportAnnotationsPanel } from "../../ReportAnnotationsPanel";
import { ReportInlineAnnotationLayer } from "../../ReportInlineAnnotationLayer";
import { RightDockUtilityCluster } from "../../right-dock";
import { TaskReportChangedFilesList } from "../../TaskReportChangedFilesList";
import { TaskReportFileDiffPanel } from "../../TaskReportFileDiffPanel";
import { Button } from "../../ui/Button";
import { EmptyState } from "../../ui/EmptyState";
import { IconActionButton } from "../../ui/IconActionButton";
import { Menu, type MenuItem } from "../../ui/Menu";
import { StatusDot, type StatusDotTone } from "../../ui/StatusDot";
import { StudioSelect } from "../../ui/StudioSelect";
import { Col2RestoreTrigger } from "../shell/Col2DomainHost";
import "../../../styles/work-detail-v5.css";

export interface WorkItemDetailCanvasProps {
  project: Project;
  itemId: string;
  workItems: ReadonlyArray<WorkItem>;
  jobs: ReadonlyArray<WorkerJob>;
  projectMembers: ReadonlyArray<ProjectOrgMember>;
  onBackToBoard: () => void;
  onRefreshBoard: () => Promise<void> | void;
}

const SUB_TABS: ReadonlyArray<{
  key: WorkDetailSubTab;
  label: string;
  icon: StudioIconName;
}> = [
  { key: "detail", label: "详情", icon: "file-text" },
  { key: "plan", label: "方案", icon: "lightbulb" },
  { key: "report", label: "报告", icon: "clipboard-check" },
  { key: "diff", label: "代码变更", icon: "file-diff" },
  { key: "trace", label: "执行轨迹", icon: "activity" },
];

const STATUS_OPTIONS: ReadonlyArray<{ value: string; label: string }> = [
  { value: "planned", label: "待办" },
  { value: "in_progress", label: "进行中" },
  { value: "waiting", label: "等待外部" },
  { value: "needs_you", label: "待我拍板" },
  { value: "blocked", label: "阻塞" },
  { value: "done", label: "已完成" },
  { value: "canceled", label: "已取消" },
];

const PRIORITY_OPTIONS: ReadonlyArray<{ value: string; label: string }> = [
  { value: "p0", label: "P0 · 紧急" },
  { value: "p1", label: "P1 · 高" },
  { value: "p2", label: "P2 · 中" },
  { value: "p3", label: "P3 · 低" },
];

const STATUS_TONE: Record<WorkItemStatus, StatusDotTone> = {
  planned: "neutral",
  in_progress: "info",
  waiting: "neutral",
  needs_you: "warning",
  blocked: "danger",
  done: "success",
  canceled: "neutral",
};

const EVENT_KIND_LABEL: Record<string, string> = {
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

function toDateInput(ts: number | null | undefined): string {
  if (!ts) return "";
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(
    d.getDate(),
  ).padStart(2, "0")}`;
}

function fromDateInput(val: string): number | null {
  if (!val) return null;
  const ms = Date.parse(`${val}T00:00:00`);
  return Number.isFinite(ms) ? ms : null;
}

const ITEM_TYPE_LABELS: Record<string, string> = {
  milestone: "里程碑",
  task: "任务",
  bug: "缺陷",
  subtask: "子任务",
  epic: "史诗",
  feature: "特性",
};

function IsoDateField({
  label,
  value,
  onCommit,
}: {
  label: string;
  value: number | null | undefined;
  onCommit: (next: number | null) => void;
}) {
  const iso = toDateInput(value);
  const inputRef = useRef<HTMLInputElement | null>(null);
  return (
    <div className="relative flex h-[28px] min-w-0 flex-1 items-center rounded-[6px] border border-[var(--input-border,var(--gs-border))] bg-[var(--surface,var(--gs-surface))] px-1.5 text-[11px] tabular-nums">
      <button
        type="button"
        onClick={() => {
          const el = inputRef.current;
          if (!el) return;
          if (typeof el.showPicker === "function") {
            try {
              el.showPicker();
              return;
            } catch {
              // fallback to click
            }
          }
          el.focus();
          el.click();
        }}
        className={`flex w-full min-w-0 items-center text-left font-mono text-[11px] tabular-nums ${
          iso
            ? "text-[var(--foreground,var(--gs-text))]"
            : "text-[var(--faint-foreground,var(--gs-text-subtle))]"
        }`}
      >
        <span className="truncate" data-date-iso={iso || ""}>
          {iso || "YYYY-MM-DD"}
        </span>
      </button>
      <input
        ref={inputRef}
        type="date"
        aria-label={label}
        lang="zh-CN"
        key={iso}
        defaultValue={iso}
        onChange={(e) => {
          if (e.target.value === iso) return;
          onCommit(fromDateInput(e.target.value));
        }}
        className="pointer-events-none absolute inset-0 h-full w-full opacity-0"
        tabIndex={-1}
      />
    </div>
  );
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

function formatDateTimeWithSec(ts: number | null | undefined): string {
  if (!ts) return "—";
  const d = new Date(ts);
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  const hh = String(d.getHours()).padStart(2, "0");
  const min = String(d.getMinutes()).padStart(2, "0");
  const sec = String(d.getSeconds()).padStart(2, "0");
  return `${mm}-${dd} ${hh}:${min}:${sec}`;
}

function normalizeWorkItemDescription(
  raw: string | null | undefined,
  item: Pick<WorkItem, "number"> | null | undefined,
): string {
  if (!raw) return "";
  const canonicalKey = item ? formatWorkItemKey(item) : null;
  let out = raw.replace(/\bitem:(\d+)\b/g, "WI-$1");
  if (canonicalKey) {
    out = out.replace(/（设计稿编号\s+(?:WI-\d+|M\d+)）/g, `（编号 ${canonicalKey}）`);
  }
  return out;
}

const REPORT_BADGE_LABELS: Record<string, string> = {
  pass: "通过",
  fail: "未通过",
  conditional_pass: "有条件放行",
  passed: "门禁通过",
  failed: "门禁失败",
};

const EVENT_KIND_TONE: Record<string, StatusDotTone> = {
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

/**
 * IssueStudio-style 5-sub-tab Task Detail Canvas mounted in Col 3 when `selectedWorkItemId` is set.
 * Row 1 (48px): Back to board + StatusDot + #id / title + [Bookmark][Link][审阅][⋯] + RightDockUtilityCluster.
 * Row 2 (36px): 5 entity sub-tabs (详情 / 方案 / 报告 / 代码变更 / 执行轨迹) with soft neutral active fill (zero left bars).
 * Cross-entity links (file diffs, task reports, docs, worker sessions, turns) open strictly in Col 4 RightDock (C4).
 */
export function WorkItemDetailCanvas({
  project,
  itemId,
  workItems,
  jobs,
  projectMembers,
  onBackToBoard,
  onRefreshBoard,
}: WorkItemDetailCanvasProps) {
  const studio = useOptionalStudio();
  const rightDockActions = useOptionalRightDockActions();
  const workCol2State = useWorkCol2State(project.id);
  const activeSubTab = getWorkDetailSubTab(workCol2State, itemId);
  const isBookmarked = workCol2State.bookmarkedItemIds.includes(itemId);

  const [detail, setDetail] = useState<WorkItemDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [structuredReport, setStructuredReport] = useState<TaskReportRecord | null>(null);
  const [loadingReport, setLoadingReport] = useState(false);
  const [diffManifest, setDiffManifest] = useState<TaskReportDiffFilesResponse | null>(null);
  const [loadingDiffFiles, setLoadingDiffFiles] = useState(false);
  const [selectedDiffPath, setSelectedDiffPath] = useState<string | null>(null);
  const [botTurns, setBotTurns] = useState<BotTurn[]>([]);
  const [loadingTurns, setLoadingTurns] = useState(false);

  const [copiedLink, setCopiedLink] = useState(false);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [reviewPanelOpen, setReviewPanelOpen] = useState(false);
  const [reviewComment, setReviewComment] = useState("");
  const [annotationsOpen, setAnnotationsOpen] = useState(false);
  const [hoveredAnnotationId, setHoveredAnnotationId] = useState<string | null>(null);

  const [checklistInput, setChecklistInput] = useState("");
  const [commentInput, setCommentInput] = useState("");
  const [answerText, setAnswerText] = useState("");
  const [reasonDraft, setReasonDraft] = useState("");
  const [pendingStatus, setPendingStatus] = useState<WorkItemStatus | null>(null);

  const moreBtnRef = useRef<HTMLButtonElement | null>(null);
  const planContentRef = useRef<HTMLDivElement | null>(null);
  const detailSeqRef = useRef(0);
  const reportSeqRef = useRef(0);

  const workItemsVersion = studio?.workItemsVersionByProject?.[project.id] ?? 0;

  const fallbackItem = useMemo(
    () => workItems.find((w) => w.id === itemId) ?? null,
    [itemId, workItems],
  );
  const currentItem = detail?.item ?? fallbackItem;

  const itemIndexById = useMemo(() => {
    const map: Record<string, { number?: number; title: string }> = {};
    for (const wi of workItems) {
      map[wi.id] = { number: wi.number, title: wi.title };
    }
    return map;
  }, [workItems]);

  const linkedJobsForItem = useMemo(
    () => jobs.filter((j) => j.itemId === itemId),
    [itemId, jobs],
  );

  const loadDetail = useCallback(async () => {
    if (!project.id || !itemId) return;
    const seq = ++detailSeqRef.current;
    setLoading(true);
    setError(null);
    try {
      if (typeof api.getWorkItemDetail !== "function") {
        throw new Error("缺少工作项详情接口");
      }
      const res = await api.getWorkItemDetail(project.id, itemId);
      if (detailSeqRef.current !== seq) return;
      setDetail(res);
    } catch (err) {
      if (detailSeqRef.current !== seq) return;
      setError(err instanceof Error ? err.message : "加载工作项详情失败");
    } finally {
      if (detailSeqRef.current === seq) {
        setLoading(false);
      }
    }
  }, [itemId, project.id]);

  useEffect(() => {
    setDetail(null);
    setStructuredReport(null);
    setDiffManifest(null);
    setSelectedDiffPath(null);
    setReviewPanelOpen(false);
    setPendingStatus(null);
    void loadDetail();
  }, [loadDetail, workItemsVersion]);

  const primaryTaskId = useMemo(() => {
    const reportLink = detail?.links.find((l) => l.kind === "task_report")?.ref;
    if (reportLink) return reportLink;
    const ticketFromDetail = detail?.linkedTickets[0]?.id;
    if (ticketFromDetail) return ticketFromDetail;
    const ticketFromJobs = linkedJobsForItem[0]?.id;
    if (ticketFromJobs) return ticketFromJobs;
    return currentItem?.legacyTaskId ?? null;
  }, [currentItem?.legacyTaskId, detail?.linkedTickets, detail?.links, linkedJobsForItem]);

  const explorePlanRef = useMemo(
    () => detail?.links.find((l) => l.kind === "explore_plan")?.ref ?? null,
    [detail?.links],
  );

  useEffect(() => {
    if (!project.id || !primaryTaskId) {
      setStructuredReport(null);
      setDiffManifest(null);
      return;
    }
    const seq = ++reportSeqRef.current;
    setLoadingReport(true);
    setLoadingDiffFiles(true);
    void Promise.allSettled([
      typeof api.getProjectTaskReport === "function"
        ? api.getProjectTaskReport(project.id, primaryTaskId)
        : Promise.resolve(null),
      typeof api.getTaskReportDiffFiles === "function"
        ? api.getTaskReportDiffFiles(project.id, primaryTaskId)
        : Promise.resolve(null),
    ]).then(([repRes, diffRes]) => {
      if (reportSeqRef.current !== seq) return;
      setStructuredReport(repRes.status === "fulfilled" ? (repRes.value?.report ?? null) : null);
      setDiffManifest(diffRes.status === "fulfilled" ? (diffRes.value ?? null) : null);
      setLoadingReport(false);
      setLoadingDiffFiles(false);
    });
  }, [primaryTaskId, project.id]);

  useEffect(() => {
    if (activeSubTab !== "trace" || !project.id) return;
    if (typeof api.listProjectBotTurns !== "function") return;
    let cancelled = false;
    setLoadingTurns(true);
    void api
      .listProjectBotTurns(project.id, 30)
      .then((res) => {
        if (!cancelled) {
          setBotTurns(Array.isArray(res?.turns) ? res.turns : []);
        }
      })
      .catch(() => {
        if (!cancelled) setBotTurns([]);
      })
      .finally(() => {
        if (!cancelled) setLoadingTurns(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeSubTab, project.id]);

  const reconciledDiffFiles = useMemo(
    () =>
      primaryTaskId
        ? reconcileReportChangedFiles(
            structuredReport?.taskId === primaryTaskId
              ? (structuredReport.implementation?.changedFiles ?? [])
              : [],
            diffManifest?.taskId === primaryTaskId ? diffManifest : null,
          )
        : [],
    [diffManifest, primaryTaskId, structuredReport],
  );

  useEffect(() => {
    if (reconciledDiffFiles.length === 0) {
      setSelectedDiffPath(null);
      return;
    }
    if (!selectedDiffPath || !reconciledDiffFiles.some((f) => f.path === selectedDiffPath)) {
      setSelectedDiffPath(reconciledDiffFiles[0]!.path);
    }
  }, [reconciledDiffFiles, selectedDiffPath]);

  const annotationTarget = useMemo(() => {
    const title = currentItem?.title ?? `工作项 ${itemId}`;
    if (primaryTaskId) {
      return {
        targetKind: "task_report" as const,
        targetKey: primaryTaskId,
        targetTitle: title,
        sourceTaskId: primaryTaskId,
      };
    }
    if (explorePlanRef) {
      return {
        targetKind: "explore_plan" as const,
        targetKey: explorePlanRef,
        targetTitle: title,
        sourceTaskId: null,
      };
    }
    return {
      targetKind: "document" as const,
      targetKey: `work-item:${itemId}`,
      targetTitle: title,
      sourceTaskId: null,
    };
  }, [currentItem?.title, explorePlanRef, itemId, primaryTaskId]);

  const annotationsController = useTargetReportAnnotations({
    projectId: project.id,
    target: annotationTarget,
  });

  const openAnnotationCount = useMemo(
    () => annotationsController.annotations.filter((a) => a.status === "open").length,
    [annotationsController.annotations],
  );
  const totalAnnotationCount = annotationsController.annotations.length;

  const watchers =
    (detail as (WorkItemDetail & { watchers?: OrgMemberSummary[] }) | null)?.watchers ?? [];
  const memberCtx = useMemo(
    () => ({
      currentMemberId: studio?.currentMemberId ?? null,
      currentUserId: studio?.user?.id ?? null,
      currentUser: studio?.user ?? null,
    }),
    [studio?.currentMemberId, studio?.user],
  );
  const memberMap = useMemo(
    () =>
      buildMemberDisplayMap(
        [
          ...projectMembers,
          ...(studio?.members ?? []),
          currentItem?.owner,
          currentItem?.assignee,
          currentItem?.requester,
          currentItem?.reviewer,
          ...watchers,
        ],
        memberCtx,
      ),
    [
      currentItem?.assignee,
      currentItem?.owner,
      currentItem?.requester,
      currentItem?.reviewer,
      memberCtx,
      projectMembers,
      studio?.members,
      watchers,
    ],
  );

  const memberOptions = useMemo(
    () =>
      buildMemberSelectOptions({
        members: projectMembers,
        extraMembers: [
          currentItem?.owner,
          currentItem?.assignee,
          currentItem?.requester,
          currentItem?.reviewer,
          ...watchers,
        ],
        studioMembers: studio?.members ?? [],
        selectedMemberId: currentItem?.assigneeMemberId ?? null,
        emptyOption: { value: "", label: "未指派（待认领）" },
        ...memberCtx,
      }),
    [
      currentItem?.assignee,
      currentItem?.assigneeMemberId,
      currentItem?.owner,
      currentItem?.requester,
      currentItem?.reviewer,
      memberCtx,
      projectMembers,
      studio?.members,
      watchers,
    ],
  );

  // Strict C4 helpers: cross-entity references ALWAYS open in Col 4 RightDock
  const openDocInCol4 = useCallback(
    (docPath: string) => {
      rightDockActions?.openRightDockPane({
        kind: "knowledge_doc",
        payload: { projectId: project.id, path: docPath },
      });
    },
    [project.id, rightDockActions],
  );

  const openReportInCol4 = useCallback(
    (taskId: string) => {
      rightDockActions?.openRightDockPane({
        kind: "task_report",
        payload: { projectId: project.id, taskId },
      });
    },
    [project.id, rightDockActions],
  );

  const openDiffInCol4 = useCallback(
    (filePath: string, taskId: string) => {
      rightDockActions?.openRightDockPane({
        kind: "file_diff",
        payload: { projectId: project.id, taskId, filePath },
      });
    },
    [project.id, rightDockActions],
  );

  const openWorkerInCol4 = useCallback(
    (jobId: string) => {
      rightDockActions?.openRightDockPane({
        kind: "worker_session",
        payload: { projectId: project.id, jobId },
      });
    },
    [project.id, rightDockActions],
  );

  const openTraceInCol4 = useCallback(
    (jobId: string) => {
      rightDockActions?.openRightDockPane({
        kind: "trace",
        payload: { projectId: project.id, jobId },
      });
    },
    [project.id, rightDockActions],
  );

  const openWorkItemInCol4 = useCallback(
    (targetItemId: string) => {
      rightDockActions?.openRightDockPane({
        kind: "work_item",
        payload: { projectId: project.id, itemId: targetItemId },
      });
    },
    [project.id, rightDockActions],
  );

  const openTurnInCol4 = useCallback(
    (turnId: string, memberId?: string) => {
      rightDockActions?.openRightDockPane({
        kind: "bot_turn_replay",
        payload: { projectId: project.id, turnId, memberId },
      });
    },
    [project.id, rightDockActions],
  );

  const openMemberInCol4 = useCallback(
    (memberId: string) => {
      rightDockActions?.openRightDockPane({
        kind: "member_profile",
        payload: { projectId: project.id, memberId, initialTab: "profile" },
      });
    },
    [project.id, rightDockActions],
  );

  const notifyChanged = useCallback(() => {
    studio?.bumpWorkItemsVersion?.(project.id);
    void onRefreshBoard();
  }, [onRefreshBoard, project.id, studio]);

  const handleTransition = async (toStatus: WorkItemStatus, reason?: string) => {
    if (!detail?.item) return;
    if ((toStatus === "waiting" || toStatus === "blocked" || toStatus === "canceled") && !reason?.trim()) {
      setPendingStatus(toStatus);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await api.transitionWorkItem(project.id, detail.item.id, {
        expectedVersion: detail.item.version,
        toStatus,
        waitingNote: toStatus === "waiting" ? reason : undefined,
        blockedReason: toStatus === "blocked" ? reason : undefined,
        reason,
      });
      setPendingStatus(null);
      setReasonDraft("");
      notifyChanged();
      await loadDetail();
    } catch (err) {
      setError(err instanceof Error ? err.message : "状态更新失败");
    } finally {
      setBusy(false);
    }
  };

  const handlePatch = async (patch: Record<string, unknown>) => {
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
      setError(err instanceof Error ? err.message : "保存失败");
    } finally {
      setBusy(false);
    }
  };

  const handleClaimToggle = async () => {
    if (!detail?.item) return;
    setBusy(true);
    setError(null);
    try {
      if (detail.item.assigneeMemberId && detail.item.assigneeMemberId === studio?.currentMemberId) {
        await api.unclaimWorkItem(project.id, detail.item.id, detail.item.version);
      } else {
        await api.claimWorkItem(project.id, detail.item.id, detail.item.version);
      }
      notifyChanged();
      await loadDetail();
    } catch (err) {
      setError(err instanceof Error ? err.message : "认领操作失败");
    } finally {
      setBusy(false);
    }
  };

  const handleDispatchTicket = async () => {
    if (!detail?.item) return;
    setBusy(true);
    setError(null);
    try {
      const res = await api.dispatchTicketFromWorkItem(project.id, detail.item.id, {
        title: detail.item.title,
        mandate: detail.item.descriptionMd || detail.item.title,
      });
      notifyChanged();
      await loadDetail();
      openWorkerInCol4(res.ticketId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "派发 CLI 执行失败");
    } finally {
      setBusy(false);
    }
  };

  const handleAnswer = async (choice?: string) => {
    if (!detail?.item) return;
    setBusy(true);
    setError(null);
    try {
      await api.answerWorkItemDecision(project.id, detail.item.id, {
        choice,
        freeText: answerText.trim() || undefined,
      });
      setAnswerText("");
      notifyChanged();
      await loadDetail();
    } catch (err) {
      setError(err instanceof Error ? err.message : "提交拍板答复失败");
    } finally {
      setBusy(false);
    }
  };

  const handleReviewDecision = async (targetStatus: WorkItemStatus, prefix: string) => {
    if (!detail?.item) return;
    const note = reviewComment.trim();
    const combined = note ? `${prefix}：${note}` : prefix;
    setBusy(true);
    setError(null);
    try {
      if (note && typeof api.addWorkItemComment === "function") {
        await api.addWorkItemComment(project.id, detail.item.id, combined);
      }
      await api.transitionWorkItem(project.id, detail.item.id, {
        expectedVersion: detail.item.version,
        toStatus: targetStatus,
        reason: combined,
      });
      setReviewComment("");
      setReviewPanelOpen(false);
      notifyChanged();
      await loadDetail();
    } catch (err) {
      setError(err instanceof Error ? err.message : "提交审阅结果失败");
    } finally {
      setBusy(false);
    }
  };

  const handleCopyLink = () => {
    const url =
      typeof window !== "undefined"
        ? `${window.location.origin}/?project=${encodeURIComponent(project.id)}&item=${encodeURIComponent(itemId)}`
        : currentItem
          ? formatWorkItemKey(currentItem)
          : itemId;
    void navigator.clipboard?.writeText(url).catch(() => undefined);
    setCopiedLink(true);
    window.setTimeout(() => setCopiedLink(false), 1800);
  };

  const moreMenuItems: MenuItem[] = [
    {
      id: "dispatch",
      label: "派发 CLI 执行",
      icon: "play",
      disabled: busy || !detail?.item,
      testId: "work-detail-menu-dispatch",
      onSelect: () => void handleDispatchTicket(),
    },
    {
      id: "open-dock",
      label: "在右侧栏打开详情",
      icon: "panel-right-open",
      testId: "work-detail-menu-open-dock",
      onSelect: () => openWorkItemInCol4(itemId),
    },
    ...(detail?.item
      ? [
          {
            id: "claim",
            label:
              detail.item.assigneeMemberId &&
              detail.item.assigneeMemberId === studio?.currentMemberId
                ? "取消认领"
                : detail.item.assigneeMemberId
                  ? "转给我"
                  : "认领任务",
            icon: "user-check" as const,
            disabled: busy,
            onSelect: () => void handleClaimToggle(),
          },
        ]
      : []),
    {
      id: "refresh",
      label: "刷新详情",
      icon: "refresh",
      onSelect: () => void loadDetail(),
    },
    ...(detail?.item
      ? [
          {
            id: "archive",
            label: "归档工作项",
            icon: "archive" as const,
            tone: "danger" as const,
            dividerBefore: true,
            testId: "work-detail-menu-archive",
            onSelect: () => {
              void api
                .archiveOrDeleteWorkItem(project.id, itemId, "archive")
                .then(() => {
                  notifyChanged();
                  onBackToBoard();
                })
                .catch((err) => {
                  setError(err instanceof Error ? err.message : "归档工作项失败");
                });
            },
          },
        ]
      : []),
  ];

  const primaryJob = primaryTaskId
    ? (jobs.find((j) => j.id === primaryTaskId) ?? null)
    : null;

  const traceTicketList = useMemo(() => {
    const byId = new Map<
      string,
      {
        id: string;
        title: string;
        status: string;
        roleLabel: string;
        modelLabel: string;
      }
    >();
    for (const t of detail?.linkedTickets ?? []) {
      byId.set(t.id, {
        id: t.id,
        title: t.title,
        status: t.status,
        roleLabel: t.roleLabel || "执行工单",
        modelLabel: t.effectiveModelLabel || t.modelId || t.agentId || "",
      });
    }
    for (const j of linkedJobsForItem) {
      if (!byId.has(j.id)) {
        byId.set(j.id, {
          id: j.id,
          title: j.taskTitle,
          status: j.status,
          roleLabel: j.roleLabel || "执行工单",
          modelLabel: j.modelId || j.agentId || "",
        });
      }
    }
    return Array.from(byId.values());
  }, [detail?.linkedTickets, linkedJobsForItem]);

  const relatedBotTurns = useMemo(() => {
    if (!currentItem) return [];
    const assigneeId = currentItem.assigneeMemberId;
    const ownerId = currentItem.ownerMemberId;
    const matched = botTurns.filter((turn) => {
      if (assigneeId && turn.memberId === assigneeId) return true;
      if (ownerId && turn.memberId === ownerId) return true;
      return false;
    });
    return (matched.length > 0 ? matched : botTurns).slice(0, 10);
  }, [botTurns, currentItem]);

  const traceCount = traceTicketList.length + (detail?.events.length ?? 0);

  const normalizedDescriptionMd = useMemo(
    () => normalizeWorkItemDescription(currentItem?.descriptionMd, currentItem),
    [currentItem],
  );

  const planMarkdown = useMemo(() => {
    const parts: string[] = [];
    if (normalizedDescriptionMd.trim()) {
      parts.push(normalizedDescriptionMd.trim());
    }
    if (structuredReport?.architecture?.overview?.trim()) {
      parts.push(`## 架构与演进\n\n${structuredReport.architecture.overview.trim()}`);
    }
    if (structuredReport?.technicalChoices && structuredReport.technicalChoices.length > 0) {
      parts.push(
        `## 关键技术取舍\n\n${structuredReport.technicalChoices
          .map((tc) => `- **${tc.topic}**：${tc.chosen}${tc.rationale ? `（${tc.rationale}）` : ""}`)
          .join("\n")}`,
      );
    }
    if (structuredReport?.decisions && structuredReport.decisions.length > 0) {
      parts.push(
        `## 已拍板决策\n\n${structuredReport.decisions
          .map((d) => `- **${d.title}**：${d.decision}`)
          .join("\n")}`,
      );
    }
    if (currentItem?.doneMeans?.trim()) {
      parts.push(`## 验收标准\n\n${currentItem.doneMeans.trim()}`);
    }
    return parts.join("\n\n");
  }, [
    currentItem?.doneMeans,
    normalizedDescriptionMd,
    structuredReport?.architecture?.overview,
    structuredReport?.decisions,
    structuredReport?.technicalChoices,
  ]);

  const reportQaVerdict = structuredReport?.typedData?.qa?.verdict;
  const reportGateStatus = structuredReport?.gateReport?.status;
  const rawReportBadge =
    reportQaVerdict ??
    (reportGateStatus && reportGateStatus !== "skipped" ? reportGateStatus : null);
  const reportBadgeText = rawReportBadge
    ? (REPORT_BADGE_LABELS[rawReportBadge.toLowerCase()] ?? rawReportBadge)
    : null;
  const reportTone: StatusDotTone =
    reportQaVerdict === "pass" || (!reportQaVerdict && reportGateStatus === "passed")
      ? "success"
      : reportQaVerdict === "fail" || (!reportQaVerdict && reportGateStatus === "failed")
        ? "danger"
        : reportQaVerdict === "conditional_pass"
          ? "warning"
          : "neutral";

  const formatEventBody = useCallback(
    (ev: { kind: string; bodyMd?: string | null }) => {
      const raw = ev.bodyMd?.trim() ?? "";
      if (!raw) return "";
      if (ev.kind === "link" && primaryTaskId && raw === primaryTaskId && structuredReport?.title) {
        return `关联报告：${structuredReport.title}`;
      }
      if (ev.kind === "status" && raw.toLowerCase() === "ui-v3 demo seed") {
        return "初始化演示状态";
      }
      return raw;
    },
    [primaryTaskId, structuredReport?.title],
  );

  const hasNeedsYouCard =
    activeSubTab === "detail" &&
    currentItem?.status === "needs_you" &&
    Boolean(currentItem.needsYouPayload);
  const hasPendingReasonBar = activeSubTab === "detail" && Boolean(pendingStatus);
  const hasEmptyPrimaryCta =
    (!loading && !currentItem) || (activeSubTab === "report" && !primaryTaskId);
  const hasInlinePrimaryCta =
    (reviewPanelOpen && Boolean(detail?.item)) ||
    hasNeedsYouCard ||
    hasPendingReasonBar ||
    hasEmptyPrimaryCta;

  const statusTone: StatusDotTone = currentItem ? STATUS_TONE[currentItem.status] : "neutral";
  const assigneeDisplay = currentItem?.assigneeMemberId
    ? resolveMemberDisplay(currentItem.assigneeMemberId, memberMap, {
        preferredName: currentItem.assignee?.displayName,
        kind: currentItem.assignee?.kind,
        currentMemberId: studio?.currentMemberId ?? null,
      })
    : null;

  return (
    <div
      data-testid="work-item-detail-canvas"
      className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-[var(--page-canvas,var(--gs-surface))]"
    >
      {/* Row 1: 48px Header */}
      <header
        data-testid="work-detail-header"
        data-v2-page-header="true"
        className="gs-v2-page-header gs-v5-col3-header flex h-[48px] shrink-0 items-center justify-between gap-2 px-4"
      >
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <Col2RestoreTrigger slotMode="inline" className="hidden lg:inline-flex" />
          <button
            type="button"
            data-testid="work-detail-back-to-board"
            onClick={onBackToBoard}
            className="inline-flex h-[28px] shrink-0 items-center gap-1 rounded-[6px] border-0 bg-transparent px-2 text-[12px] font-medium text-[var(--muted-foreground,var(--gs-text-muted))] transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text-strong))]"
          >
            <StudioIcon name="arrow-left" size="xs" strokeWidth={1.6} aria-hidden />
            <span>返回看板</span>
          </button>
          <span aria-hidden="true" className="gs-header-utility-divider" />
          <StatusDot
            tone={statusTone}
            size={7}
            pulse={currentItem?.status === "in_progress"}
          />
          <span className="shrink-0 font-mono text-[13px] tabular-nums text-[var(--muted-foreground,var(--gs-text-muted))]">
            {currentItem ? formatWorkItemKey(currentItem) : "—"}
          </span>
          <span aria-hidden="true" className="shrink-0 text-[var(--faint-foreground,var(--gs-text-subtle))]">
            /
          </span>
          <h1 className="min-w-0 truncate text-[14px] font-semibold leading-5 text-[var(--foreground,var(--gs-text-strong))]">
            {currentItem?.title ?? "加载工作项…"}
          </h1>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <IconActionButton
            icon="bookmark"
            label={isBookmarked ? "取消收藏" : "收藏工作项"}
            tooltip={isBookmarked ? "取消收藏" : "收藏工作项"}
            testId="work-detail-bookmark-btn"
            active={isBookmarked}
            onClick={() => toggleWorkItemBookmark(project.id, itemId)}
          />
          <IconActionButton
            icon={copiedLink ? "check" : "link"}
            label="复制工作项链接"
            tooltip={copiedLink ? "已复制链接" : "复制工作项链接"}
            testId="work-detail-copy-link-btn"
            onClick={handleCopyLink}
          />
          <Button
            variant={hasInlinePrimaryCta ? "secondary" : "primary"}
            size="md"
            testId="work-detail-review-btn"
            aria-expanded={reviewPanelOpen}
            disabled={!detail?.item}
            className={
              hasInlinePrimaryCta
                ? "!border-0 !shadow-none bg-[var(--surface-selected,var(--gs-surface-hover))] text-[var(--foreground,var(--gs-text-strong))]"
                : undefined
            }
            onClick={() => setReviewPanelOpen((v) => !v)}
          >
            审阅
          </Button>
          <IconActionButton
            ref={moreBtnRef}
            icon="more-horizontal"
            label="更多操作"
            tooltip="更多操作"
            testId="work-detail-more-btn"
            active={moreMenuOpen}
            aria-haspopup="menu"
            aria-expanded={moreMenuOpen}
            onClick={() => setMoreMenuOpen((v) => !v)}
          />
          <Menu
            open={moreMenuOpen}
            items={moreMenuItems}
            onClose={() => setMoreMenuOpen(false)}
            anchorRef={moreBtnRef}
            ignoreOutsideRefs={[moreBtnRef]}
            align="end"
            minWidth={184}
            ariaLabel="工作项操作菜单"
            testId="work-detail-more-menu"
          />
          <RightDockUtilityCluster showDivider className="ml-0.5" />
        </div>
      </header>

      {/* Row 2: 36px Entity Sub-Tabs (soft neutral active fill, zero left accent bars) */}
      <div
        data-testid="work-detail-subtabs"
        className="gs-work-detail-subbar"
      >
        <div
          role="tablist"
          aria-label="工作项详情子视图"
          className="gs-v3-no-scrollbar flex min-w-0 items-center gap-1 overflow-x-auto"
        >
          {SUB_TABS.map((tab) => {
            const active = activeSubTab === tab.key;
            const count =
              tab.key === "diff"
                ? reconciledDiffFiles.length
                : tab.key === "trace"
                  ? traceCount
                  : 0;
            return (
              <button
                key={tab.key}
                type="button"
                role="tab"
                aria-selected={active}
                data-testid={`work-detail-tab-${tab.key}`}
                data-active={active ? "true" : "false"}
                onClick={() => setWorkDetailSubTab(project.id, itemId, tab.key)}
                className="gs-work-detail-subtab"
              >
                <StudioIcon name={tab.icon} size="xs" strokeWidth={1.6} aria-hidden />
                <span>{tab.label}</span>
                {count > 0 ? (
                  <span className="gs-work-detail-subtab-count font-mono text-[11px] font-normal tabular-nums text-[var(--faint-foreground,var(--gs-text-subtle))]">
                    {count}
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            data-testid="work-detail-annotations-toggle"
            data-active={annotationsOpen ? "true" : "false"}
            data-has-open={openAnnotationCount > 0 ? "true" : "false"}
            aria-pressed={annotationsOpen}
            aria-label={`批注 (${totalAnnotationCount})`}
            title={annotationsOpen ? "收起批注" : "展开批注"}
            onClick={() => setAnnotationsOpen((v) => !v)}
            className="gs-work-annotation-count-btn"
          >
            <StudioIcon name="annotate" size="xs" strokeWidth={1.6} aria-hidden />
            <span>{totalAnnotationCount}</span>
          </button>
        </div>
      </div>

      {/* Inline Review Decision Bar (explicit Chinese verbs per guardrail #2) */}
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
            placeholder="可选：填写审阅意见或修订要求…"
            className="h-[28px] min-w-[200px] flex-1 rounded-[6px] border border-[var(--input-border,var(--gs-border))] bg-[var(--page-canvas,var(--gs-surface))] px-2.5 text-[12px] text-[var(--foreground,var(--gs-text))] outline-none placeholder:text-[var(--faint-foreground,var(--gs-text-subtle))]"
          />
          <Button
            variant="primary"
            size="md"
            disabled={busy}
            testId="work-detail-review-approve"
            onClick={() => void handleReviewDecision("done", "审阅批准通过")}
          >
            批准通过
          </Button>
          <Button
            variant="ghost"
            size="md"
            disabled={busy}
            testId="work-detail-review-revise"
            onClick={() => void handleReviewDecision("in_progress", "请求修订")}
          >
            请求修订
          </Button>
          <Button
            variant="ghost"
            size="md"
            disabled={busy}
            testId="work-detail-review-needs-you"
            onClick={() => void handleReviewDecision("needs_you", "标为待拍板")}
          >
            标为待拍板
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

      {/* Error banner */}
      {error ? (
        <div
          role="alert"
          className="mx-auto mt-3 w-full max-w-[760px] rounded-[8px] bg-[var(--destructive-soft,var(--gs-danger-soft))] px-3 py-2 text-[12px] text-[var(--destructive,var(--gs-danger))]"
        >
          {error}
        </div>
      ) : null}

      {/* Scrollable Body */}
      <div className="flex min-h-0 min-w-0 flex-1 overflow-y-auto overflow-x-hidden px-5 py-5">
        <div className="mx-auto flex w-full max-w-[760px] min-w-0 flex-col gap-5">
          {loading && !currentItem ? (
            <div className="py-10 text-center text-[12px] text-[var(--muted-foreground,var(--gs-text-muted))]">
              正在加载工作项详情…
            </div>
          ) : !currentItem ? (
            <EmptyState
              icon="alert-circle"
              title="未找到该工作项"
              description="该工作项可能已被归档或删除。"
              primaryAction={{ label: "返回看板", onClick: onBackToBoard }}
            />
          ) : activeSubTab === "detail" ? (
            <div data-testid="work-detail-pane-detail" className="flex flex-col gap-5">
              {/* Needs-You inline decision block */}
              {currentItem.status === "needs_you" && currentItem.needsYouPayload ? (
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

              {/* Quiet container-aware properties grid (borderless labels, uniform 28px controls) */}
              <section className="gs-hairline-b gs-work-detail-meta-grid pb-5">
                <div className="space-y-1">
                  <div className="text-[11px] font-medium text-[var(--faint-foreground,var(--gs-text-subtle))]">
                    状态
                  </div>
                  <StudioSelect
                    ariaLabel="工作项状态"
                    value={currentItem.status}
                    onChange={(v) => void handleTransition(v as WorkItemStatus)}
                    options={[...STATUS_OPTIONS]}
                    size="sm"
                    disabled={busy || !detail?.item}
                  />
                </div>
                <div className="space-y-1">
                  <div className="text-[11px] font-medium text-[var(--faint-foreground,var(--gs-text-subtle))]">
                    优先级
                  </div>
                  <StudioSelect
                    ariaLabel="工作项优先级"
                    value={currentItem.priority}
                    onChange={(v) => void handlePatch({ priority: v as WorkItemPriority })}
                    options={[...PRIORITY_OPTIONS]}
                    size="sm"
                    className="gs-work-detail-priority-select"
                    disabled={busy || !detail?.item}
                  />
                </div>
                <div className="space-y-1">
                  <div className="text-[11px] font-medium text-[var(--faint-foreground,var(--gs-text-subtle))]">
                    执行人
                  </div>
                  <StudioSelect
                    ariaLabel="工作项执行人"
                    value={currentItem.assigneeMemberId ?? ""}
                    preserveUnknownValue={false}
                    onChange={(v) => {
                      if (!detail?.item) return;
                      setBusy(true);
                      void api
                        .assignWorkItem(project.id, detail.item.id, detail.item.version, v || null)
                        .then(() => {
                          notifyChanged();
                          return loadDetail();
                        })
                        .catch((err) => {
                          setError(err instanceof Error ? err.message : "指派执行人失败");
                        })
                        .finally(() => setBusy(false));
                    }}
                    options={memberOptions}
                    size="sm"
                    disabled={busy || !detail?.item}
                  />
                </div>
                <div className="space-y-1">
                  <div className="text-[11px] font-medium text-[var(--faint-foreground,var(--gs-text-subtle))]">
                    阶段 / 里程碑
                  </div>
                  <div className="flex h-[28px] items-center gap-1.5 text-[12px] text-[var(--foreground,var(--gs-text))]">
                    <span className="truncate">{currentItem.phaseName || "未分阶段"}</span>
                    {currentItem.isMilestone ? (
                      <span className="shrink-0 text-[11px] font-medium text-[var(--brand,var(--gs-accent-text))]">
                        ◆ 里程碑
                      </span>
                    ) : null}
                  </div>
                </div>
                <div className="space-y-1">
                  <div className="text-[11px] font-medium text-[var(--faint-foreground,var(--gs-text-subtle))]">
                    开始 / 截止
                  </div>
                  <div className="flex items-center gap-1.5">
                    <IsoDateField
                      label="开始日期"
                      value={currentItem.startAt}
                      onCommit={(next) => {
                        if (next !== currentItem.startAt) void handlePatch({ startAt: next });
                      }}
                    />
                    <IsoDateField
                      label="截止日期"
                      value={currentItem.dueAt}
                      onCommit={(next) => {
                        if (next !== currentItem.dueAt) void handlePatch({ dueAt: next });
                      }}
                    />
                  </div>
                </div>
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[11px] font-medium text-[var(--faint-foreground,var(--gs-text-subtle))]">
                    <span>进度</span>
                    <span className="font-mono tabular-nums text-[var(--foreground,var(--gs-text))]">
                      {currentItem.progressPct}%
                    </span>
                  </div>
                  <input
                    type="range"
                    aria-label="工作项进度"
                    min={0}
                    max={100}
                    step={5}
                    value={currentItem.progressPct}
                    disabled={!detail?.item}
                    style={{ "--gs-range-pct": `${currentItem.progressPct}%` } as CSSProperties}
                    onChange={(e) => void handlePatch({ progressPct: Number(e.target.value) })}
                    className="gs-work-progress-range h-[28px] w-full"
                  />
                </div>
              </section>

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
                      variant={reviewPanelOpen ? "secondary" : "primary"}
                      size="sm"
                      disabled={!reasonDraft.trim()}
                      onClick={() => void handleTransition(pendingStatus, reasonDraft)}
                    >
                      确认变更
                    </Button>
                  </div>
                </section>
              ) : null}

              {/* Description & acceptance criteria */}
              <section className="space-y-2.5">
                <div className="flex items-center gap-2 text-[12px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                  <PriorityMicroText priority={currentItem.priority} />
                  <span className="font-mono tabular-nums">{formatWorkItemKey(currentItem)}</span>
                  <span>·</span>
                  <span>{ITEM_TYPE_LABELS[currentItem.itemType] ?? currentItem.itemType}</span>
                  <span>·</span>
                  <span>更新于 {formatDateTimeShort(currentItem.updatedAt)}</span>
                </div>
                {normalizedDescriptionMd ? (
                  <div className="gs-report-prose">
                    <MarkdownContent
                      content={normalizedDescriptionMd}
                      context={{
                        surface: "generic",
                        projectId: project.id,
                        onOpenKnowledgeDoc: openDocInCol4,
                      }}
                    />
                  </div>
                ) : (
                  <p className="text-[13px] text-[var(--faint-foreground,var(--gs-text-subtle))]">
                    暂无详细描述。
                  </p>
                )}
                {currentItem.doneMeans ? (
                  <div className="pt-1 text-[12px] leading-5 text-[var(--muted-foreground,var(--gs-text-secondary))]">
                    <span className="font-medium text-[var(--foreground,var(--gs-text-strong))]">
                      验收标准：
                    </span>
                    {currentItem.doneMeans}
                  </div>
                ) : null}
              </section>

              {/* Checklist */}
              <section className="gs-hairline-t space-y-2.5 pt-4">
                <div className="flex items-center justify-between">
                  <h2 className="text-[13px] font-semibold text-[var(--foreground,var(--gs-text-strong))]">
                    子任务清单
                  </h2>
                  <span className="font-mono text-[11px] tabular-nums text-[var(--faint-foreground,var(--gs-text-subtle))]">
                    {(detail?.checklists ?? []).filter((c) => c.isDone).length}/
                    {(detail?.checklists ?? []).length}
                  </span>
                </div>
                <div className="space-y-1">
                  {(detail?.checklists ?? []).map((cl) => (
                    <div key={cl.id} className="flex items-center justify-between gap-2 py-0.5">
                      <label className="flex min-w-0 cursor-pointer items-center gap-2 text-[13px]">
                        <input
                          type="checkbox"
                          className="gs-checkbox gs-work-detail-checkbox"
                          checked={cl.isDone}
                          onChange={(e) =>
                            void api
                              .updateWorkItemChecklist(project.id, itemId, cl.id, {
                                isDone: e.target.checked,
                              })
                              .then(() => {
                                notifyChanged();
                                return loadDetail();
                              })
                          }
                        />
                        <span
                          className={
                            cl.isDone
                              ? "text-[var(--faint-foreground,var(--gs-text-subtle))] line-through"
                              : "text-[var(--foreground,var(--gs-text))]"
                          }
                        >
                          {cl.title}
                        </span>
                      </label>
                      <IconActionButton
                        icon="close"
                        size="sm"
                        label="删除子任务"
                        tooltip="删除子任务"
                        className="-mr-1"
                        onClick={() =>
                          void api
                            .deleteWorkItemChecklist(project.id, itemId, cl.id)
                            .then(() => {
                              notifyChanged();
                              return loadDetail();
                            })
                        }
                      />
                    </div>
                  ))}
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={checklistInput}
                    onChange={(e) => setChecklistInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && checklistInput.trim()) {
                        e.preventDefault();
                        void api
                          .addWorkItemChecklist(project.id, itemId, checklistInput.trim())
                          .then(() => {
                            setChecklistInput("");
                            notifyChanged();
                            return loadDetail();
                          });
                      }
                    }}
                    placeholder="添加子任务检查项…"
                    className="h-[28px] flex-1 rounded-[6px] border border-[var(--input-border,var(--gs-border))] bg-[var(--surface,var(--gs-surface))] px-2.5 text-[12px] outline-none placeholder:text-[var(--faint-foreground,var(--gs-text-subtle))]"
                  />
                  <Button
                    variant="ghost"
                    size="md"
                    disabled={!checklistInput.trim()}
                    className={
                      checklistInput.trim()
                        ? "gs-work-detail-inline-submit gs-work-detail-send-active"
                        : "gs-work-detail-inline-submit"
                    }
                    onClick={() =>
                      void api
                        .addWorkItemChecklist(project.id, itemId, checklistInput.trim())
                        .then(() => {
                          setChecklistInput("");
                          notifyChanged();
                          return loadDetail();
                        })
                    }
                  >
                    添加
                  </Button>
                </div>
              </section>

              {/* Linked CLI tickets & dependencies (strict C4 -> open in Col 4) */}
              <section className="gs-hairline-t space-y-2.5 pt-4">
                <div className="flex items-center justify-between">
                  <h2 className="text-[13px] font-semibold text-[var(--foreground,var(--gs-text-strong))]">
                    关联执行工单 ({traceTicketList.length})
                  </h2>
                  <Button
                    variant="ghost"
                    size="sm"
                    leadingIcon="play"
                    disabled={busy || !detail?.item}
                    onClick={() => void handleDispatchTicket()}
                  >
                    派发
                  </Button>
                </div>
                {traceTicketList.length === 0 ? (
                  <p className="text-[12px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                    暂无关联执行工单，点击右上角「派发」可创建 CLI 执行任务。
                  </p>
                ) : (
                  <div className="divide-y divide-[var(--border,var(--gs-hairline))]">
                    {traceTicketList.map((ticket) => (
                      <button
                        key={ticket.id}
                        type="button"
                        data-testid={`work-detail-linked-ticket-${ticket.id}`}
                        onClick={() => openWorkerInCol4(ticket.id)}
                        className="flex w-full items-center justify-between gap-2 rounded-[6px] border-0 bg-transparent px-2 py-2 text-left text-[12px] transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
                      >
                        <span className="flex min-w-0 items-center gap-2">
                          <StudioIcon name="terminal" size="xs" className="shrink-0 text-[var(--muted-foreground)]" aria-hidden />
                          <span className="truncate font-medium text-[var(--foreground,var(--gs-text-strong))]">
                            {ticket.title}
                          </span>
                        </span>
                        <span className="shrink-0 font-mono text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                          {ticket.status}
                        </span>
                      </button>
                    ))}
                  </div>
                )}

                {(detail?.dependencies.length ?? 0) + (detail?.dependents.length ?? 0) > 0 ? (
                  <div className="pt-2">
                    <div className="mb-1 text-[11px] font-medium text-[var(--faint-foreground,var(--gs-text-subtle))]">
                      前后置依赖
                    </div>
                    <div className="divide-y divide-[var(--border,var(--gs-hairline))]">
                      {(detail?.dependencies ?? []).map((dep) => {
                        const info = itemIndexById[dep.dependsOnItemId];
                        const linked = workItems.find((w) => w.id === dep.dependsOnItemId);
                        return (
                          <button
                            key={`up-${dep.dependsOnItemId}`}
                            type="button"
                            onClick={() => openWorkItemInCol4(dep.dependsOnItemId)}
                            className="flex w-full items-center justify-between gap-2 rounded-[6px] border-0 bg-transparent px-0 py-1.5 text-left text-[12px] transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:px-1.5"
                          >
                            <span className="flex min-w-0 items-center gap-1.5">
                              <StatusDot
                                tone={linked ? STATUS_TONE[linked.status] : "neutral"}
                                size={6}
                              />
                              <span className="shrink-0 text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                                前置依赖
                              </span>
                              <span className="truncate text-[var(--foreground,var(--gs-text))]">
                                {info?.number ? `${formatWorkItemKey({ number: info.number })} ` : ""}
                                {info?.title ?? dep.dependsOnItemId}
                              </span>
                            </span>
                            <StudioIcon name="arrow-up-right" size="xs" className="shrink-0 text-[var(--muted-foreground,var(--gs-text-muted))]" aria-hidden />
                          </button>
                        );
                      })}
                      {(detail?.dependents ?? []).map((dep) => {
                        const info = itemIndexById[dep.itemId];
                        const linked = workItems.find((w) => w.id === dep.itemId);
                        return (
                          <button
                            key={`down-${dep.itemId}`}
                            type="button"
                            onClick={() => openWorkItemInCol4(dep.itemId)}
                            className="flex w-full items-center justify-between gap-2 rounded-[6px] border-0 bg-transparent px-0 py-1.5 text-left text-[12px] transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:px-1.5"
                          >
                            <span className="flex min-w-0 items-center gap-1.5">
                              <StatusDot
                                tone={linked ? STATUS_TONE[linked.status] : "neutral"}
                                size={6}
                              />
                              <span className="shrink-0 text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                                阻塞后续
                              </span>
                              <span className="truncate text-[var(--foreground,var(--gs-text))]">
                                {info?.number ? `${formatWorkItemKey({ number: info.number })} ` : ""}
                                {info?.title ?? dep.itemId}
                              </span>
                            </span>
                            <StudioIcon name="arrow-up-right" size="xs" className="shrink-0 text-[var(--muted-foreground,var(--gs-text-muted))]" aria-hidden />
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ) : null}
              </section>

              {/* Comments & activity */}
              <section className="gs-hairline-t space-y-2.5 pt-4">
                <h2 className="text-[13px] font-semibold text-[var(--foreground,var(--gs-text-strong))]">
                  评论与动态
                </h2>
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
                          return loadDetail();
                        })
                    }
                  >
                    发送
                  </Button>
                </div>
                <div className="divide-y divide-[var(--border,var(--gs-hairline))]">
                  {(detail?.events ?? [])
                    .slice(-15)
                    .reverse()
                    .map((ev) => (
                      <div key={ev.id} className="py-2 text-[12px]">
                        <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                          <span className="flex items-center gap-1.5">
                            <span className="font-medium text-[var(--foreground,var(--gs-text))]">
                              {resolveMemberDisplay(ev.actorMemberId, memberMap, {
                                preferredName: ev.actorDisplayName,
                                fallbackLabel: "系统",
                                currentMemberId: studio?.currentMemberId ?? null,
                              }).displayName}
                            </span>
                            <span>{EVENT_KIND_LABEL[ev.kind] ?? ev.kind}</span>
                          </span>
                          <span className="tabular-nums">{formatDateTimeShort(ev.createdAt)}</span>
                        </div>
                        {formatEventBody(ev) ? (
                          <div className="mt-1 text-[13px] leading-5 text-[var(--foreground,var(--gs-text))]">
                            {formatEventBody(ev)}
                          </div>
                        ) : null}
                      </div>
                    ))}
                </div>
              </section>
            </div>
          ) : activeSubTab === "plan" ? (
            <div
              data-testid="work-detail-pane-plan"
              className="gs-report-annotation-scope gs-work-annotation-scope relative flex flex-col gap-5"
              data-annotations-inset={totalAnnotationCount > 0 ? "true" : "false"}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0 space-y-1">
                  <h2 className="gs-report-h1">{currentItem.title}</h2>
                  <div className="flex flex-wrap items-center gap-2 text-[12px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                    {assigneeDisplay && !assigneeDisplay.isUnknown ? (
                      <button
                        type="button"
                        onClick={() => openMemberInCol4(currentItem.assigneeMemberId!)}
                        className="border-0 bg-transparent p-0 text-[12px] text-[var(--muted-foreground,var(--gs-text-muted))] hover:text-[var(--foreground,var(--gs-text-strong))]"
                      >
                        <MemberMicroBadge
                          member={currentItem.assignee}
                          memberId={currentItem.assigneeMemberId}
                          isCurrentUser={assigneeDisplay.isCurrentUser}
                        />
                      </button>
                    ) : (
                      <span>未指派</span>
                    )}
                    <span>·</span>
                    <span className="tabular-nums">
                      更新于 {formatDateTimeShort(currentItem.updatedAt)}
                    </span>
                    {currentItem.phaseName ? (
                      <>
                        <span>·</span>
                        <span>{currentItem.phaseName}</span>
                      </>
                    ) : null}
                  </div>
                </div>
              </div>

              <div ref={planContentRef} className="relative min-w-0">
                {planMarkdown ? (
                  <div className="gs-report-prose">
                    <MarkdownContent
                      content={planMarkdown}
                      context={{
                        surface: "generic",
                        projectId: project.id,
                        onOpenKnowledgeDoc: openDocInCol4,
                      }}
                    />
                  </div>
                ) : (
                  <EmptyState
                    icon="lightbulb"
                    title="暂无技术方案正文"
                    description="补充工作项描述或关联交付报告后，方案正文与琥珀虚线批注会在此呈现。"
                  />
                )}

                <ReportInlineAnnotationLayer
                  containerRef={planContentRef}
                  active={Boolean(planMarkdown)}
                  controller={annotationsController}
                  hoveredAnnotationId={hoveredAnnotationId}
                  onHoverAnnotation={setHoveredAnnotationId}
                  onOpenAnnotationsDrawer={() => setAnnotationsOpen(true)}
                />
              </div>

              {annotationsController.annotations.length > 0 ? (
                <section className="gs-hairline-t space-y-2 pt-3">
                  <div className="flex items-center justify-between text-[11px] font-medium text-[var(--muted-foreground,var(--gs-text-muted))]">
                    <span>待处理批注 ({annotationsController.annotations.length})</span>
                    <button
                      type="button"
                      onClick={() => setAnnotationsOpen(true)}
                      className="text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))] hover:text-[var(--foreground,var(--gs-text-strong))]"
                    >
                      查看全部
                    </button>
                  </div>
                  <div className="space-y-1.5">
                    {annotationsController.annotations.slice(0, 3).map((ann) => (
                      <button
                        key={ann.id}
                        type="button"
                        onClick={() => setAnnotationsOpen(true)}
                        className="flex w-full items-center justify-between gap-3 rounded-[6px] border-0 bg-transparent px-1.5 py-1.5 text-left text-[12px] transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
                      >
                        <span
                          data-active={hoveredAnnotationId === ann.id ? "true" : "false"}
                          className="gs-work-amber-underline truncate text-[var(--foreground,var(--gs-text))]"
                        >
                          {ann.anchor.quoteText || ann.commentMd}
                        </span>
                        <span className="inline-flex shrink-0 items-center gap-1 font-mono text-[11px] tabular-nums text-[var(--warning,var(--gs-warning))]">
                          <StudioIcon name="annotate" size="xs" aria-hidden />
                          <span>{ann.status === "open" ? "待处理" : "已处理"}</span>
                        </span>
                      </button>
                    ))}
                  </div>
                </section>
              ) : null}

              {annotationsOpen ? (
                <div className="gs-hairline-t pt-4">
                  <ReportAnnotationsPanel
                    projectId={project.id}
                    targetKind={annotationTarget.targetKind}
                    targetKey={annotationTarget.targetKey}
                    targetTitle={annotationTarget.targetTitle}
                    sourceTaskId={annotationTarget.sourceTaskId}
                    layout="compact"
                    controller={annotationsController}
                    hoveredAnnotationId={hoveredAnnotationId}
                    onHoverAnnotation={setHoveredAnnotationId}
                    onOpenTaskReport={openReportInCol4}
                    onOpenWorkerSession={openWorkerInCol4}
                    onClose={() => setAnnotationsOpen(false)}
                  />
                </div>
              ) : null}
            </div>
          ) : activeSubTab === "report" ? (
            <div
              data-testid="work-detail-pane-report"
              className="gs-work-annotation-scope flex flex-col gap-4"
            >
              {primaryTaskId ? (
                <>
                  <div className="gs-hairline-b flex flex-wrap items-center justify-between gap-2 pb-3">
                    <div className="flex min-w-0 items-center gap-2 text-[12px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                      <StatusDot tone={reportTone} size={7} />
                      <span className="truncate font-medium text-[var(--foreground,var(--gs-text-strong))]">
                        {structuredReport?.title || primaryJob?.taskTitle || "交付报告"}
                      </span>
                      {reportBadgeText ? (
                        <span
                          className={`shrink-0 text-[11px] font-medium tabular-nums ${
                            reportTone === "success"
                              ? "text-[var(--success,var(--gs-success))]"
                              : reportTone === "danger"
                                ? "text-[var(--destructive,var(--gs-danger))]"
                                : reportTone === "warning"
                                  ? "text-[var(--warning,var(--gs-warning))]"
                                  : "text-[var(--muted-foreground,var(--gs-text-muted))]"
                          }`}
                        >
                          {reportBadgeText}
                        </span>
                      ) : null}
                    </div>
                    <Button
                      variant="ghost"
                      size="sm"
                      leadingIcon="panel-right-open"
                      testId="work-detail-open-report-dock"
                      onClick={() => openReportInCol4(primaryTaskId)}
                    >
                      在右栏打开完整报告
                    </Button>
                  </div>

                  <InspectorTaskReportBody
                    projectId={project.id}
                    taskId={primaryTaskId}
                    job={primaryJob}
                    structuredReport={structuredReport}
                    loadingStructuredReport={loadingReport}
                    liveActivity={primaryJob?.liveActivity ?? null}
                    diffFiles={reconciledDiffFiles}
                    diffTotals={diffManifest?.taskId === primaryTaskId ? diffManifest.totals : null}
                    diffUnavailableReason={
                      diffManifest?.taskId === primaryTaskId
                        ? diffManifest.unavailableReason
                        : null
                    }
                    loadingDiffFiles={loadingDiffFiles}
                    onOpenFileDiff={(file) => openDiffInCol4(file.path, primaryTaskId)}
                    onOpenKnowledgeDoc={openDocInCol4}
                    onOpenRelatedTaskReport={openReportInCol4}
                    onOpenWorkerSession={openWorkerInCol4}
                    onOpenLiveSession={() => openWorkerInCol4(primaryTaskId)}
                    onOpenImage={(item, gallery) =>
                      rightDockActions?.openRightDockPane({
                        kind: "image_viewer",
                        singletonKey: `image:${item.sourcePath ?? item.id}`,
                        title: item.title || item.alt || "图片预览",
                        payload: {
                          src: item.src,
                          rawSrc: item.src,
                          alt: item.alt,
                          title: item.title,
                          sourcePath: item.sourcePath,
                          sourceLabel: item.sourceLabel,
                          gallery,
                        },
                      })
                    }
                  />
                </>
              ) : (
                <EmptyState
                  icon="clipboard-check"
                  title="暂无任务交付报告"
                  description="该工作项尚未关联执行工单报告。派发执行或等待任务完成后，报告与批注会自动汇总于此。"
                  primaryAction={{
                    label: "派发执行",
                    icon: "play",
                    onClick: () => void handleDispatchTicket(),
                  }}
                />
              )}
            </div>
          ) : activeSubTab === "diff" ? (
            <div data-testid="work-detail-pane-diff" className="flex flex-col gap-4">
              {primaryTaskId && reconciledDiffFiles.length > 0 ? (
                <>
                  <div className="gs-hairline-b flex flex-wrap items-center justify-between gap-2 pb-3">
                    <div className="flex items-center gap-2 text-[12px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                      <StudioIcon name="file-diff" size="xs" aria-hidden />
                      <span className="font-medium text-[var(--foreground,var(--gs-text-strong))]">
                        代码变更 · {reconciledDiffFiles.length} 个文件
                      </span>
                      {!diffManifest?.unavailableReason &&
                      diffManifest?.totals &&
                      (diffManifest.totals.additions > 0 || diffManifest.totals.deletions > 0) ? (
                        <span className="font-mono text-[11px] tabular-nums">
                          <span className="text-[var(--success,var(--gs-success))]">
                            +{diffManifest.totals.additions}
                          </span>{" "}
                          <span className="text-[var(--destructive,var(--gs-danger))]">
                            -{diffManifest.totals.deletions}
                          </span>
                        </span>
                      ) : null}
                    </div>
                    <Button
                      variant="ghost"
                      size="sm"
                      leadingIcon="panel-right-open"
                      disabled={Boolean(diffManifest?.unavailableReason)}
                      testId="work-detail-diff-open-dock"
                      onClick={() => {
                        const targetPath = selectedDiffPath ?? reconciledDiffFiles[0]!.path;
                        openDiffInCol4(targetPath, primaryTaskId);
                      }}
                    >
                      在右栏对照变更
                    </Button>
                  </div>

                  <TaskReportChangedFilesList
                    files={reconciledDiffFiles}
                    activeFilePath={selectedDiffPath}
                    loading={loadingDiffFiles}
                    totals={diffManifest?.totals ?? null}
                    unavailableReason={diffManifest?.unavailableReason ?? null}
                    initialVisibleCount={5}
                    resetKey={`${itemId}:${primaryTaskId}`}
                    onSelectFile={(file: TaskReportDiffFileSummary) => {
                      setSelectedDiffPath(file.path);
                      openDiffInCol4(file.path, primaryTaskId);
                    }}
                  />

                  {selectedDiffPath ? (
                    <TaskReportFileDiffPanel
                      projectId={project.id}
                      taskId={primaryTaskId}
                      filePath={selectedDiffPath}
                      files={reconciledDiffFiles}
                      onSelectFile={(file) => setSelectedDiffPath(file.path)}
                      onBackToReport={() => setWorkDetailSubTab(project.id, itemId, "report")}
                    />
                  ) : null}
                </>
              ) : (
                <EmptyState
                  icon="file-diff"
                  title="暂无代码变更"
                  description="关联的 CLI 工单产出文件改动后，可在此审阅并在右侧栏并排对照 Diff。"
                />
              )}
            </div>
          ) : (
            <div data-testid="work-detail-pane-trace" className="flex flex-col gap-5">
              {traceTicketList.length === 0 &&
              relatedBotTurns.length === 0 &&
              (detail?.events.length ?? 0) === 0 ? (
                <EmptyState
                  icon="activity"
                  title="暂无执行轨迹"
                  description="当代理开始执行此工作项或产生流转事件后，这里会按时间线记录每个回合与工具调用摘要。"
                />
              ) : (
                <>
                  <div className="gs-hairline-b flex flex-wrap items-center justify-between gap-2 pb-3">
                    <div className="flex items-center gap-2 text-[12px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                      <StudioIcon name="activity" size="xs" aria-hidden />
                      <span className="font-medium text-[var(--foreground,var(--gs-text-strong))]">
                        执行轨迹 · {traceCount} 条记录
                      </span>
                    </div>
                    {primaryTaskId && traceTicketList.length > 0 ? (
                      <Button
                        variant="ghost"
                        size="sm"
                        leadingIcon="panel-right-open"
                        onClick={() => openTraceInCol4(primaryTaskId)}
                      >
                        在右栏查看轨迹
                      </Button>
                    ) : null}
                  </div>

                  {traceTicketList.length === 0 && relatedBotTurns.length === 0 && !loadingTurns ? (
                    <div className="flex flex-wrap items-center justify-between gap-3 rounded-[10px] bg-[var(--muted-fill,var(--gs-surface-subtle))]/55 px-4 py-3.5">
                      <div className="space-y-0.5">
                        <div className="text-[12px] font-medium text-[var(--foreground,var(--gs-text-strong))]">
                          暂无 Agent 运行轨迹
                        </div>
                        <div className="text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                          派发执行工单后，回合输出与工具调用记录会实时汇总到此。
                        </div>
                      </div>
                      <Button
                        variant="ghost"
                        size="sm"
                        leadingIcon="play"
                        disabled={busy || !detail?.item}
                        className="gs-work-detail-send-active"
                        onClick={() => void handleDispatchTicket()}
                      >
                        派发执行
                      </Button>
                    </div>
                  ) : null}

                  {traceTicketList.length > 0 ? (
                    <section className="space-y-2">
                      <h2 className="text-[13px] font-semibold text-[var(--foreground,var(--gs-text-strong))]">
                        执行工单 ({traceTicketList.length})
                      </h2>
                      <div className="divide-y divide-[var(--border,var(--gs-hairline))]">
                        {traceTicketList.map((ticket) => {
                          const isFailed = ticket.status === "failed" || ticket.status === "stopped";
                          const isRunning =
                            ticket.status === "running" || ticket.status === "starting";
                          return (
                            <div
                              key={ticket.id}
                              data-testid={`work-detail-trace-ticket-${ticket.id}`}
                              className="flex flex-wrap items-center justify-between gap-2 py-2.5"
                            >
                              <div className="flex min-w-0 flex-1 items-center gap-2">
                                <StatusDot
                                  tone={
                                    isRunning
                                      ? "accent"
                                      : ticket.status === "done"
                                        ? "success"
                                        : isFailed
                                          ? "danger"
                                          : "neutral"
                                  }
                                  size={7}
                                  pulse={isRunning}
                                />
                                <div className="min-w-0 flex-1">
                                  <div className="truncate text-[13px] font-medium text-[var(--foreground,var(--gs-text-strong))]">
                                    {ticket.title}
                                  </div>
                                  <div className="truncate font-mono text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                                    {ticket.roleLabel}
                                    {ticket.modelLabel ? ` · ${ticket.modelLabel}` : ""} ·{" "}
                                    {ticket.status}
                                  </div>
                                </div>
                              </div>
                              <div className="flex shrink-0 items-center gap-1">
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  leadingIcon="terminal"
                                  onClick={() => openWorkerInCol4(ticket.id)}
                                >
                                  会话
                                </Button>
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  leadingIcon="activity"
                                  onClick={() => openTraceInCol4(ticket.id)}
                                >
                                  轨迹
                                </Button>
                                {isFailed ? (
                                  <Button
                                    variant="ghost"
                                    size="sm"
                                    leadingIcon="retry"
                                    disabled={busy}
                                    onClick={() => void handleDispatchTicket()}
                                  >
                                    重试
                                  </Button>
                                ) : null}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </section>
                  ) : null}

                  {relatedBotTurns.length > 0 || loadingTurns ? (
                    <section className="gs-hairline-t space-y-2 pt-4">
                      <h2 className="text-[13px] font-semibold text-[var(--foreground,var(--gs-text-strong))]">
                        Agent 回合记录 ({relatedBotTurns.length})
                      </h2>
                      {loadingTurns && relatedBotTurns.length === 0 ? (
                        <div className="text-[12px] text-[var(--faint-foreground,var(--gs-text-subtle))]">
                          正在加载回合记录…
                        </div>
                      ) : (
                        <div className="divide-y divide-[var(--border,var(--gs-hairline))]">
                          {relatedBotTurns.map((turn) => (
                            <button
                              key={turn.id}
                              type="button"
                              onClick={() => openTurnInCol4(turn.id, turn.memberId)}
                              className="flex w-full items-center justify-between gap-2 rounded-[6px] border-0 bg-transparent px-2 py-2 text-left text-[12px] transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
                            >
                              <span className="flex min-w-0 items-center gap-2">
                                <StatusDot
                                  tone={
                                    turn.status === "running"
                                      ? "accent"
                                      : turn.status === "failed"
                                        ? "danger"
                                        : "success"
                                  }
                                  size={6}
                                  pulse={turn.status === "running"}
                                />
                                <span className="truncate text-[var(--foreground,var(--gs-text))]">
                                  {turn.outputText?.trim().slice(0, 80) || turn.triggerKind || "执行回合"}
                                </span>
                              </span>
                              <span className="shrink-0 font-mono text-[11px] tabular-nums text-[var(--faint-foreground,var(--gs-text-subtle))]">
                                {formatDateTimeShort(turn.createdAt)}
                              </span>
                            </button>
                          ))}
                        </div>
                      )}
                    </section>
                  ) : null}

                  {(detail?.events.length ?? 0) > 0 ? (
                    <section className="gs-hairline-t space-y-2 pt-4">
                      <h2 className="text-[13px] font-semibold text-[var(--foreground,var(--gs-text-strong))]">
                        流转日志 ({detail?.events.length ?? 0})
                      </h2>
                      <div className="divide-y divide-[var(--border,var(--gs-hairline))]">
                        {(detail?.events ?? [])
                          .slice()
                          .reverse()
                          .map((ev) => {
                            const body = formatEventBody(ev);
                            const actor = resolveMemberDisplay(ev.actorMemberId, memberMap, {
                              preferredName: ev.actorDisplayName,
                              fallbackLabel: "系统",
                              currentMemberId: studio?.currentMemberId ?? null,
                            }).displayName;
                            return (
                              <div key={ev.id} className="flex items-start justify-between gap-4 py-2.5 text-[12px]">
                                <div className="flex min-w-0 flex-1 items-start gap-2.5">
                                  <StatusDot
                                    tone={EVENT_KIND_TONE[ev.kind] ?? "neutral"}
                                    size={6}
                                    className="mt-1.5 shrink-0"
                                  />
                                  <div className="min-w-0 flex-1">
                                    {body ? (
                                      <div className="truncate text-[13px] font-medium leading-[18px] text-[var(--foreground,var(--gs-text-strong))]">
                                        {body}
                                      </div>
                                    ) : null}
                                    <div className="mt-0.5 flex items-center gap-1.5 text-[11px] leading-[15px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                                      <span>{actor}</span>
                                      <span>·</span>
                                      <span>{EVENT_KIND_LABEL[ev.kind] ?? ev.kind}</span>
                                    </div>
                                  </div>
                                </div>
                                <span className="shrink-0 font-mono text-[11px] leading-[15px] tabular-nums text-[var(--faint-foreground,var(--gs-text-subtle))]">
                                  {formatDateTimeWithSec(ev.createdAt)}
                                </span>
                              </div>
                            );
                          })}
                      </div>
                    </section>
                  ) : null}
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

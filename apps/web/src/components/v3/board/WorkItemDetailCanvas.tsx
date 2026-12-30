import {
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import {
  deriveExecutionPhaseFromLegacy,
  deriveTaskLifecycleStage,
  type BotTurn,
  type ExecutionPhase,
  type ExecutionTelemetry,
  type ExplorePlan,
  type OrgMemberSummary,
  type Project,
  type ProjectExecutionTrace,
  type ProjectOrgMember,
  type SchedulingErrorCategory,
  type SessionPurpose,
  type TaskLifecycleStage,
  type TaskReportDiffFileSummary,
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
  type TaskReportRecord,
  type UpsertTaskReportInput,
  type WorkerJob,
} from "../../../lib/api";
import { lazyWithRetry } from "../../../lib/lazy-with-retry";
import {
  buildMemberDisplayMap,
  buildMemberSelectOptions,
  resolveMemberDisplay,
} from "../../../lib/member-display";
import type { MediaLightboxItem } from "../../../lib/media-viewer";
import { buildGamePreviewHref } from "../../../lib/plugins";
import { reconcileReportChangedFiles } from "../../../lib/report-diff-utils";
import { useOptionalRightDockActions } from "../../../lib/right-dock";
import { resolveMediaUrl } from "../../../lib/runtime";
import { useOptionalStudio } from "../../../lib/store";
import { useTargetReportAnnotations } from "../../../lib/use-target-report-annotations";
import { formatWorkItemKey } from "../../../lib/v3/key-tasks";
import {
  getWorkDetailSubTab,
  normalizeWorkDetailSubTab,
  setWorkDetailSubTab,
  toggleWorkItemBookmark,
  useWorkCol2State,
  type WorkDetailSubTab,
} from "../../../lib/v3/work-col2-store";
import { useOptionalWorkspaceV3 } from "../../../lib/v3/workspace-context";
import { clearProjectOverviewCache } from "../../../lib/v3/use-project-overview-data";
import { invalidateScopedWorkItemsCache } from "../../../lib/v3/use-scoped-work-items";
import { setGlobalPreviewProjectId } from "../../../lib/v3/workspace-scope";
import { formatLiveActivityHeadline } from "../../../lib/worker-stream-presenter";
import {
  WORK_ITEM_REVIEW_POLICY_LABELS,
  getPureExecutionStateLabel,
  getSessionPurposeLabel,
} from "../../../lib/session-lineage-ui";
import { resolveWorkItemAssigneeDisplay } from "../../../lib/work-item-assignee";
import { MemberMicroBadge, PriorityMicroText } from "../../board/WorkItemCard";
import { ExecutionTelemetryStrip } from "../../execution/ExecutionTelemetryStrip";
import type { ExplorePlanExpandedTicketSummary } from "../../ExplorePlanPanel";
import { StudioIcon, type StudioIconName } from "../../icons";
import { MarkdownContent } from "../../MarkdownContent";
import { ReportAnnotationsPanel } from "../../ReportAnnotationsPanel";
import { ReportInlineAnnotationLayer } from "../../ReportInlineAnnotationLayer";
import { RightDockUtilityCluster } from "../../right-dock";
import { TaskReportChangedFilesList } from "../../TaskReportChangedFilesList";
import { TaskReportFileDiffPanel } from "../../TaskReportFileDiffPanel";
import { TaskReportTypedBody } from "../../TaskReportTypedBody";
import { Button } from "../../ui/Button";
import { EmptyState } from "../../ui/EmptyState";
import { IconActionButton } from "../../ui/IconActionButton";
import { Menu, type MenuItem } from "../../ui/Menu";
import { StatusDot, type StatusDotTone } from "../../ui/StatusDot";
import { StudioSelect } from "../../ui/StudioSelect";
import { TaskLifecycleStepper } from "./TaskLifecycleStepper";
import "../../../styles/work-detail-v5.css";

const LazyExplorePlanPanel = lazyWithRetry(() =>
  import("../../ExplorePlanPanel").then((m) => ({
    default: m.ExplorePlanPanel,
  })),
);

const LazyTaskReportTypedEditor = lazyWithRetry(() =>
  import("../../TaskReportTypedEditor").then((m) => ({
    default: m.TaskReportTypedEditor,
  })),
);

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

const SUB_TABS: ReadonlyArray<{
  key: WorkDetailSubTab;
  label: string;
  icon: StudioIconName;
}> = [
  { key: "overview", label: "总纲", icon: "file-text" },
  { key: "plan", label: "技术方案", icon: "lightbulb" },
  { key: "execution", label: "执行过程", icon: "activity" },
  { key: "report", label: "交付报告", icon: "clipboard-check" },
];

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

const REVIEW_POLICY_OPTIONS: ReadonlyArray<{ value: WorkItemReviewPolicy; label: string }> = [
  { value: "require_review", label: WORK_ITEM_REVIEW_POLICY_LABELS.require_review },
  { value: "auto_complete", label: WORK_ITEM_REVIEW_POLICY_LABELS.auto_complete },
];

function getEventKindLabel(ev: { kind: string; payload?: Record<string, unknown> | null }): string {
  if (ev.payload && ev.payload.action === "submit_for_review") {
    return "提交待审阅";
  }
  return EVENT_KIND_LABEL[ev.kind] ?? ev.kind;
}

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

const ITEM_TYPE_LABELS: Record<string, string> = {
  milestone: "里程碑",
  task: "任务",
  bug: "缺陷",
  subtask: "子任务",
  epic: "史诗",
  feature: "特性",
};

const REPORT_BADGE_LABELS: Record<string, string> = {
  pass: "通过",
  fail: "未通过",
  conditional_pass: "有条件放行",
  passed: "门禁通过",
  failed: "门禁失败",
};

const IMAGE_EXT_RE = /\.(png|jpe?g|gif|webp|avif|svg|bmp)$/i;

function isImagePath(p: string): boolean {
  return IMAGE_EXT_RE.test(p.trim());
}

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
    <div className="relative flex h-[28px] min-w-[104px] flex-1 items-center rounded-[6px] border-0 bg-[var(--muted-fill,var(--gs-surface-subtle))] px-2 text-[11px] tabular-nums">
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

/**
 * IssueStudio-style Task Detail Canvas mounted in Col 3:
 * Row 1 (48px): [optional Back] + StatusDot + WI-N / title + single primary CTA + [Bookmark][Share][⋯] + RightDockUtilityCluster.
 * Row 2 (36px): 4 short entity sub-tabs (总纲 / 技术方案 / 执行过程 / 交付报告) + annotation toggle.
 * Body: wide reading container (max-w-840px) with inline stepper inside 总纲 and right-edge tick minimap outline.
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
  const activeSubTab = getWorkDetailSubTab(workCol2State, itemId);
  const isBookmarked = workCol2State.bookmarkedItemIds.includes(itemId);

  const [detail, setDetail] = useState<WorkItemDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [selectedReportId, setSelectedReportId] = useState<string | null>(null);
  const [structuredReport, setStructuredReport] = useState<TaskReportRecord | null>(null);
  const [loadingReport, setLoadingReport] = useState(false);
  const [editingReport, setEditingReport] = useState(false);
  const [savingReport, setSavingReport] = useState(false);
  const [saveReportError, setSaveReportError] = useState<string | null>(null);

  const [selectedTicketId, setSelectedTicketId] = useState<string | null>(null);
  const [diffManifest, setDiffManifest] = useState<TaskReportDiffFilesResponse | null>(null);
  const [loadingDiffFiles, setLoadingDiffFiles] = useState(false);
  const [selectedDiffPath, setSelectedDiffPath] = useState<string | null>(null);
  const [diffSectionOpen, setDiffSectionOpen] = useState(true);

  const [executionTrace, setExecutionTrace] = useState<ProjectExecutionTrace | null>(null);
  const [loadingTrace, setLoadingTrace] = useState(false);
  const [botTurns, setBotTurns] = useState<BotTurn[]>([]);
  const [loadingTurns, setLoadingTurns] = useState(false);

  const [selectedPlanId, setSelectedPlanId] = useState<string | null>(null);
  const [explorePlan, setExplorePlan] = useState<ExplorePlan | null>(null);
  const [expandedPlanTickets, setExpandedPlanTickets] = useState<
    ExplorePlanExpandedTicketSummary[]
  >([]);
  const [loadingPlan, setLoadingPlan] = useState(false);
  const [planBusy, setPlanBusy] = useState(false);

  const [previewArtifactPath, setPreviewArtifactPath] = useState<string | null>(null);
  const [previewArtifactKind, setPreviewArtifactKind] = useState("markdown");
  const [previewArtifactContent, setPreviewArtifactContent] = useState<string | null>(null);
  const [loadingArtifact, setLoadingArtifact] = useState(false);
  const [artifactError, setArtifactError] = useState<string | null>(null);

  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [reviewPanelOpen, setReviewPanelOpen] = useState(false);
  const [requestChangesOpen, setRequestChangesOpen] = useState(false);
  const [reviewComment, setReviewComment] = useState("");
  const [copiedLink, setCopiedLink] = useState(false);
  const [annotationsOpen, setAnnotationsOpen] = useState(false);
  const [hoveredAnnotationId, setHoveredAnnotationId] = useState<string | null>(null);

  const [checklistInput, setChecklistInput] = useState("");
  const [commentInput, setCommentInput] = useState("");
  const [answerText, setAnswerText] = useState("");
  const [reasonDraft, setReasonDraft] = useState("");
  const [pendingStatus, setPendingStatus] = useState<WorkItemStatus | null>(null);

  const moreBtnRef = useRef<HTMLButtonElement | null>(null);
  const docScrollRef = useRef<HTMLDivElement | null>(null);
  const docContentRef = useRef<HTMLDivElement | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const planContentRef = useRef<HTMLDivElement | null>(null);
  const reportContentRef = useRef<HTMLDivElement | null>(null);
  const needsYouCardRef = useRef<HTMLElement | null>(null);
  const detailSeqRef = useRef(0);
  const reportSeqRef = useRef(0);
  const diffSeqRef = useRef(0);
  const planSeqRef = useRef(0);
  const lastExternalSubTabRef = useRef<string | null>(null);

  const workItemsVersion = studio?.workItemsVersionByProject?.[project.id] ?? 0;

  const selectSubTab = useCallback(
    (tab: WorkDetailSubTab) => {
      lastExternalSubTabRef.current = tab;
      setWorkDetailSubTab(project.id, itemId, tab);
      v3?.setSelectedWorkDetailSubTab?.(tab);
    },
    [itemId, project.id, v3],
  );

  // Sync external deep-link / routing sub-tab changes into per-item store
  useEffect(() => {
    const ext = v3?.selectedWorkDetailSubTab;
    if (!ext) return;
    const normalized = normalizeWorkDetailSubTab(ext);
    if (lastExternalSubTabRef.current === ext) return;
    lastExternalSubTabRef.current = ext;
    setWorkDetailSubTab(project.id, itemId, normalized);
  }, [itemId, project.id, v3?.selectedWorkDetailSubTab]);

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

  const prevItemKeyRef = useRef<string | null>(null);
  useEffect(() => {
    const itemKey = `${project.id}::${itemId}`;
    const isSameItem = prevItemKeyRef.current === itemKey;
    prevItemKeyRef.current = itemKey;
    if (!isSameItem) {
      setDetail(null);
      setSelectedReportId(null);
      setStructuredReport(null);
      setEditingReport(false);
      setSaveReportError(null);
      setSelectedTicketId(null);
      setDiffManifest(null);
      setSelectedDiffPath(null);
      setExecutionTrace(null);
      setSelectedPlanId(null);
      setExplorePlan(null);
      setExpandedPlanTickets([]);
      setPreviewArtifactPath(null);
      setReviewPanelOpen(false);
      setRequestChangesOpen(false);
      setPendingStatus(null);
    }
    void loadDetail();
  }, [itemId, loadDetail, project.id, workItemsVersion]);

  const traceTicketList = useMemo(() => {
    const liveTelemetryMap = studio?.executionTelemetryByTicketId ?? {};
    const jobById = new Map(linkedJobsForItem.map((j) => [j.id, j]));
    const byId = new Map<
      string,
      {
        id: string;
        title: string;
        status: string;
        ticketStatus?: string | null;
        roleLabel: string;
        agentId: string;
        modelLabel: string;
        initiatorMemberId?: string | null;
        initiator?: OrgMemberSummary | null;
        initiatorDisplayName?: string | null;
        sessionPurpose?: SessionPurpose | null;
        explorePlanId?: string | null;
        branchName?: string | null;
        mergeCommitSha?: string | null;
        hasReport?: boolean;
        telemetry?: ExecutionTelemetry | null;
        errorCategory?: SchedulingErrorCategory | null;
        errorSummary?: string | null;
        workspaceMode?: WorkspaceModeV2 | string | null;
        recoveryState?: string | null;
        retainedReason?: string | null;
        lastError?: string | null;
        startedAt?: number | null;
        finishedAt?: number | null;
        updatedAt?: number;
        phase: ExecutionPhase;
      }
    >();
    for (const t of detail?.linkedTickets ?? []) {
      const matchedJob = jobById.get(t.id);
      const liveTelemetry = liveTelemetryMap[t.id] ?? null;
      const baseTelemetry = t.telemetry ?? matchedJob?.telemetry ?? null;
      const telemetry =
        liveTelemetry && baseTelemetry
          ? liveTelemetry.updatedAt >= baseTelemetry.updatedAt
            ? liveTelemetry
            : baseTelemetry
          : (liveTelemetry ?? baseTelemetry);
      const recoveryState = matchedJob?.recovery?.state ?? null;
      const retainedReason = matchedJob?.recovery?.reason ?? matchedJob?.blockedReason ?? null;
      const lastError = t.errorSummary ?? matchedJob?.lastError ?? null;
      const errorCategory = t.errorCategory ?? matchedJob?.errorCategory ?? null;
      const phase = deriveExecutionPhaseFromLegacy({
        telemetry,
        ticketStatus: t.ticketStatus ?? matchedJob?.ticketStatus ?? null,
        jobStatus: t.status,
        recoveryState,
        retainedReason,
        lastError,
        liveActivity: matchedJob?.liveActivity ?? null,
        errorCategory,
      });
      byId.set(t.id, {
        id: t.id,
        title: t.title,
        status: t.status,
        ticketStatus: t.ticketStatus ?? matchedJob?.ticketStatus ?? null,
        roleLabel: t.roleLabel || "执行工单",
        agentId: t.agentId || matchedJob?.agentId || "",
        modelLabel: t.effectiveModelLabel || t.modelId || t.agentId || "",
        initiatorMemberId: t.initiatorMemberId ?? matchedJob?.initiatorMemberId ?? null,
        initiator: t.initiator ?? null,
        initiatorDisplayName:
          t.initiator?.displayName ?? matchedJob?.initiatorDisplayName ?? null,
        sessionPurpose: t.sessionPurpose ?? matchedJob?.sessionPurpose ?? null,
        explorePlanId: t.explorePlanId ?? null,
        branchName: t.branchName ?? null,
        mergeCommitSha: t.mergeCommitSha ?? null,
        hasReport: t.hasReport,
        telemetry,
        errorCategory,
        errorSummary: t.errorSummary ?? matchedJob?.errorSummary ?? null,
        workspaceMode: t.workspaceMode ?? matchedJob?.workspaceMode ?? matchedJob?.worktreeMode ?? null,
        recoveryState,
        retainedReason,
        lastError,
        startedAt: t.startedAt ?? matchedJob?.startedAt ?? null,
        finishedAt: t.finishedAt ?? matchedJob?.finishedAt ?? null,
        updatedAt: t.updatedAt,
        phase,
      });
    }
    for (const j of linkedJobsForItem) {
      if (!byId.has(j.id)) {
        const liveTelemetry = liveTelemetryMap[j.id] ?? null;
        const baseTelemetry = j.telemetry ?? null;
        const telemetry =
          liveTelemetry && baseTelemetry
            ? liveTelemetry.updatedAt >= baseTelemetry.updatedAt
              ? liveTelemetry
              : baseTelemetry
            : (liveTelemetry ?? baseTelemetry);
        const recoveryState = j.recovery?.state ?? null;
        const retainedReason = j.recovery?.reason ?? j.blockedReason ?? null;
        const lastError = j.errorSummary ?? j.lastError ?? null;
        const errorCategory = j.errorCategory ?? null;
        const phase = deriveExecutionPhaseFromLegacy({
          telemetry,
          ticketStatus: j.ticketStatus ?? null,
          jobStatus: j.status,
          recoveryState,
          retainedReason,
          lastError,
          liveActivity: j.liveActivity ?? null,
          errorCategory,
        });
        byId.set(j.id, {
          id: j.id,
          title: j.taskTitle,
          status: j.status,
          ticketStatus: j.ticketStatus ?? null,
          roleLabel: j.roleLabel || "执行工单",
          agentId: j.agentId || "",
          modelLabel: j.modelId || j.agentId || "",
          initiatorMemberId: j.initiatorMemberId ?? null,
          initiator: null,
          initiatorDisplayName: j.initiatorDisplayName ?? null,
          sessionPurpose: j.sessionPurpose ?? null,
          telemetry,
          errorCategory,
          errorSummary: j.errorSummary ?? null,
          workspaceMode: j.workspaceMode ?? j.worktreeMode ?? null,
          recoveryState,
          retainedReason,
          lastError,
          startedAt: j.startedAt ?? null,
          finishedAt: j.finishedAt ?? null,
          updatedAt: j.finishedAt ?? j.startedAt ?? j.createdAt,
          phase,
        });
      }
    }
    return Array.from(byId.values());
  }, [detail?.linkedTickets, linkedJobsForItem, studio?.executionTelemetryByTicketId]);

  // Default selectedTicketId to active (running/starting) else latest updated ticket
  useEffect(() => {
    if (traceTicketList.length === 0) {
      setSelectedTicketId(null);
      return;
    }
    if (selectedTicketId && traceTicketList.some((t) => t.id === selectedTicketId)) {
      return;
    }
    const active = traceTicketList.find(
      (t) => t.status === "running" || t.status === "starting",
    );
    if (active) {
      setSelectedTicketId(active.id);
      return;
    }
    const latest = [...traceTicketList].sort(
      (a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0),
    )[0];
    setSelectedTicketId(latest?.id ?? traceTicketList[0]!.id);
  }, [selectedTicketId, traceTicketList]);

  // Available reports (deduplicated, prioritizing linkedReports & task_report links)
  const availableReports = useMemo(() => {
    const map = new Map<
      string,
      {
        taskId: string;
        title: string;
        previewUrl?: string | null;
        qaVerdict?: string | null;
        gateStatus?: string | null;
        executiveSummary?: string | null;
        openAnnotationCount?: number;
        sourceSessionId?: string | null;
        initiatorMemberId?: string | null;
        initiator?: OrgMemberSummary | null;
        initiatorDisplayName?: string | null;
        sessionPurpose?: SessionPurpose | null;
      }
    >();
    for (const rep of detail?.linkedReports ?? []) {
      const matchedTicket = traceTicketList.find(
        (t) => t.id === (rep.sourceSessionId ?? rep.taskId),
      );
      map.set(rep.taskId, {
        taskId: rep.taskId,
        title: rep.title,
        previewUrl: rep.previewUrl ?? null,
        executiveSummary: rep.executiveSummary ?? null,
        openAnnotationCount: rep.openAnnotationCount,
        sourceSessionId: rep.sourceSessionId ?? null,
        initiatorMemberId: rep.initiatorMemberId ?? matchedTicket?.initiatorMemberId ?? null,
        initiator: rep.initiator ?? matchedTicket?.initiator ?? null,
        initiatorDisplayName:
          rep.initiator?.displayName ?? matchedTicket?.initiatorDisplayName ?? null,
        sessionPurpose: rep.sessionPurpose ?? matchedTicket?.sessionPurpose ?? null,
      });
    }
    for (const link of detail?.links ?? []) {
      if (link.kind === "task_report" && !map.has(link.ref)) {
        const matchedTicket = traceTicketList.find((t) => t.id === link.ref);
        map.set(link.ref, {
          taskId: link.ref,
          title: matchedTicket?.title ?? "任务报告",
          initiatorMemberId: matchedTicket?.initiatorMemberId ?? null,
          initiator: matchedTicket?.initiator ?? null,
          initiatorDisplayName: matchedTicket?.initiatorDisplayName ?? null,
          sessionPurpose: matchedTicket?.sessionPurpose ?? null,
        });
      }
    }
    for (const t of traceTicketList) {
      if (t.hasReport && !map.has(t.id)) {
        map.set(t.id, {
          taskId: t.id,
          title: t.title,
          initiatorMemberId: t.initiatorMemberId ?? null,
          initiator: t.initiator ?? null,
          initiatorDisplayName: t.initiatorDisplayName ?? null,
          sessionPurpose: t.sessionPurpose ?? null,
        });
      }
    }
    if (currentItem?.latestReportId && !map.has(currentItem.latestReportId)) {
      map.set(currentItem.latestReportId, {
        taskId: currentItem.latestReportId,
        title: "交付报告",
      });
    }
    // Backward-compatible fallback for single-ticket items/mocks without explicit linkedReports
    if (map.size === 0) {
      const fallbackId =
        detail?.linkedTickets?.[0]?.id ??
        linkedJobsForItem[0]?.id ??
        currentItem?.legacyTaskId ??
        null;
      if (fallbackId) {
        const matchedTicket = traceTicketList.find((t) => t.id === fallbackId);
        map.set(fallbackId, {
          taskId: fallbackId,
          title: matchedTicket?.title ?? "交付报告",
        });
      }
    }
    return Array.from(map.values());
  }, [
    currentItem?.latestReportId,
    currentItem?.legacyTaskId,
    detail?.linkedReports,
    detail?.linkedTickets,
    detail?.links,
    linkedJobsForItem,
    traceTicketList,
  ]);

  useEffect(() => {
    if (availableReports.length === 0) {
      setSelectedReportId(null);
      return;
    }
    if (selectedReportId && availableReports.some((r) => r.taskId === selectedReportId)) {
      return;
    }
    setSelectedReportId(availableReports[0]!.taskId);
  }, [availableReports, selectedReportId]);

  const activeReportTaskId = selectedReportId ?? availableReports[0]?.taskId ?? null;
  const activeReportSummary = useMemo(
    () => availableReports.find((r) => r.taskId === activeReportTaskId) ?? null,
    [activeReportTaskId, availableReports],
  );
  const activeTicketId = selectedTicketId ?? activeReportTaskId;
  const diffTaskId = activeTicketId ?? activeReportTaskId;

  // Deduplicated linked ExplorePlan IDs
  const availablePlanIds = useMemo(() => {
    const ids: string[] = [];
    const push = (id: string | null | undefined) => {
      if (id && id.trim() && !ids.includes(id)) ids.push(id);
    };
    for (const p of detail?.linkedExplorePlans ?? []) push(p.id);
    for (const id of currentItem?.explorePlanIds ?? []) push(id);
    for (const l of detail?.links ?? []) {
      if (l.kind === "explore_plan") push(l.ref);
    }
    for (const t of traceTicketList) push(t.explorePlanId);
    return ids;
  }, [currentItem?.explorePlanIds, detail?.linkedExplorePlans, detail?.links, traceTicketList]);

  useEffect(() => {
    if (availablePlanIds.length === 0) {
      setSelectedPlanId(null);
      setExplorePlan(null);
      setExpandedPlanTickets([]);
      return;
    }
    if (!selectedPlanId || !availablePlanIds.includes(selectedPlanId)) {
      setSelectedPlanId(availablePlanIds[0]!);
    }
  }, [availablePlanIds, selectedPlanId]);

  // Fetch selected task report
  useEffect(() => {
    if (!project.id || !activeReportTaskId) {
      setStructuredReport(null);
      return;
    }
    const seq = ++reportSeqRef.current;
    setLoadingReport(true);
    setEditingReport(false);
    setSaveReportError(null);
    void (
      typeof api.getProjectTaskReport === "function"
        ? api.getProjectTaskReport(project.id, activeReportTaskId)
        : Promise.resolve(null)
    )
      .then((res) => {
        if (reportSeqRef.current !== seq) return;
        setStructuredReport(res?.report ?? null);
      })
      .catch(() => {
        if (reportSeqRef.current !== seq) return;
        setStructuredReport(null);
      })
      .finally(() => {
        if (reportSeqRef.current === seq) {
          setLoadingReport(false);
        }
      });
  }, [activeReportTaskId, project.id]);

  // Fetch diff files for active ticket (or active report task)
  useEffect(() => {
    if (!project.id || !diffTaskId) {
      setDiffManifest(null);
      return;
    }
    const seq = ++diffSeqRef.current;
    setLoadingDiffFiles(true);
    void (
      typeof api.getTaskReportDiffFiles === "function"
        ? api.getTaskReportDiffFiles(project.id, diffTaskId)
        : Promise.resolve(null)
    )
      .then((res) => {
        if (diffSeqRef.current !== seq) return;
        setDiffManifest(res ?? null);
      })
      .catch(() => {
        if (diffSeqRef.current !== seq) return;
        setDiffManifest(null);
      })
      .finally(() => {
        if (diffSeqRef.current === seq) {
          setLoadingDiffFiles(false);
        }
      });
  }, [diffTaskId, project.id]);

  // Load real ExplorePlan when viewing plan sub-tab (or when availablePlanIds exist)
  useEffect(() => {
    if (activeSubTab !== "plan" || !project.id || !selectedPlanId) return;
    if (typeof api.getExplorePlan !== "function") return;
    const seq = ++planSeqRef.current;
    setLoadingPlan(true);
    void api
      .getExplorePlan(project.id, selectedPlanId)
      .then((res) => {
        if (planSeqRef.current !== seq) return;
        setExplorePlan(res.plan);
        setExpandedPlanTickets(res.expandedTickets ?? []);
      })
      .catch(() => {
        if (planSeqRef.current !== seq) return;
        setExplorePlan(null);
        setExpandedPlanTickets([]);
      })
      .finally(() => {
        if (planSeqRef.current === seq) setLoadingPlan(false);
      });
  }, [activeSubTab, project.id, selectedPlanId]);

  // Load execution trace & bot turns filtered by workItemId / selectedTicketId
  useEffect(() => {
    if (activeSubTab !== "execution" || !project.id) return;
    let cancelled = false;
    if (typeof api.getProjectExecutionTrace === "function") {
      setLoadingTrace(true);
      void api
        .getProjectExecutionTrace(project.id, {
          workItemId: itemId,
          ticketId: activeTicketId ?? undefined,
          scope: "all",
        })
        .then((res) => {
          if (!cancelled) setExecutionTrace(res ?? null);
        })
        .catch(() => {
          if (!cancelled) setExecutionTrace(null);
        })
        .finally(() => {
          if (!cancelled) setLoadingTrace(false);
        });
    }
    if (typeof api.listProjectBotTurns === "function") {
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
    }
    return () => {
      cancelled = true;
    };
  }, [activeSubTab, activeTicketId, itemId, project.id]);

  // Inline process artifact preview for TaskReportTypedBody
  useEffect(() => {
    if (!previewArtifactPath || isImagePath(previewArtifactPath) || !project.id) {
      setPreviewArtifactContent(null);
      setArtifactError(null);
      setLoadingArtifact(false);
      return;
    }
    let cancelled = false;
    setLoadingArtifact(true);
    setArtifactError(null);
    void api
      .getProjectKnowledgeFile(project.id, previewArtifactPath)
      .then((res) => {
        if (cancelled) return;
        setPreviewArtifactContent(res.content);
        setPreviewArtifactKind(res.item.kind);
      })
      .catch((err) => {
        if (!cancelled) {
          setArtifactError(err instanceof Error ? err.message : "读取过程产物失败");
          setPreviewArtifactContent(null);
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingArtifact(false);
      });
    return () => {
      cancelled = true;
    };
  }, [previewArtifactPath, project.id]);

  const reconciledDiffFiles = useMemo(
    () =>
      diffTaskId
        ? reconcileReportChangedFiles(
            structuredReport?.taskId === diffTaskId
              ? (structuredReport.implementation?.changedFiles ?? [])
              : [],
            diffManifest?.taskId === diffTaskId ? diffManifest : null,
          )
        : [],
    [diffManifest, diffTaskId, structuredReport],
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
                    ticketStatus: t.status,
                    hasReport: t.hasReport,
                  }))
                : linkedJobsForItem.map((j) => ({
                    status: j.status,
                    ticketStatus: j.ticketStatus ?? null,
                    dependencyBlocked: j.blockedReason ?? null,
                  })),
            explorePlans: detail?.linkedExplorePlans,
            hasPlan: currentItem.hasPlan || (detail?.linkedExplorePlans?.length ?? 0) > 0,
            explorePlanIds: currentItem.explorePlanIds,
            reportCount: Math.max(
              currentItem.reportCount ?? 0,
              detail?.linkedReports?.length ?? 0,
            ),
          })
        : null,
    [currentItem, detail?.linkedExplorePlans, detail?.linkedReports, detail?.linkedTickets, linkedJobsForItem],
  );

  const annotationTarget = useMemo(() => {
    const title = currentItem?.title ?? `工作项 ${itemId}`;
    if (activeSubTab === "plan" && selectedPlanId) {
      return {
        targetKind: "explore_plan" as const,
        targetKey: selectedPlanId,
        targetTitle: explorePlan?.title ?? title,
        sourceTaskId: null,
      };
    }
    if (activeReportTaskId) {
      return {
        targetKind: "task_report" as const,
        targetKey: activeReportTaskId,
        targetTitle: structuredReport?.title ?? title,
        sourceTaskId: activeReportTaskId,
      };
    }
    if (selectedPlanId) {
      return {
        targetKind: "explore_plan" as const,
        targetKey: selectedPlanId,
        targetTitle: explorePlan?.title ?? title,
        sourceTaskId: null,
      };
    }
    return {
      targetKind: "document" as const,
      targetKey: `work-item:${itemId}`,
      targetTitle: title,
      sourceTaskId: null,
    };
  }, [
    activeReportTaskId,
    activeSubTab,
    currentItem?.title,
    explorePlan?.title,
    itemId,
    selectedPlanId,
    structuredReport?.title,
  ]);

  const annotationsController = useTargetReportAnnotations({
    projectId: project.id,
    target: annotationTarget,
  });

  const openAnnotationCount = useMemo(
    () => annotationsController.annotations.filter((a) => a.status === "open").length,
    [annotationsController.annotations],
  );
  const totalAnnotationCount = annotationsController.annotations.length;

  const resolveArtifactMediaUrl = useCallback(
    (artPath: string, rawUrl?: string | null) =>
      resolveMediaUrl(
        rawUrl ||
          `/api/projects/${encodeURIComponent(project.id)}/knowledge/raw?path=${encodeURIComponent(artPath)}`,
      ),
    [project.id],
  );

  const reportArtifactPartitions = useMemo(() => {
    const arts = structuredReport?.processArtifacts ?? [];
    const images: typeof arts = [];
    const av: typeof arts = [];
    const docs: typeof arts = [];
    for (const art of arts) {
      if (art.kind === "image" || isImagePath(art.path)) {
        images.push(art);
      } else if (art.kind === "video" || art.kind === "audio") {
        av.push(art);
      } else {
        docs.push(art);
      }
    }
    return { images, av, docs };
  }, [structuredReport?.processArtifacts]);

  const reportImageLightboxItems = useMemo<MediaLightboxItem[]>(
    () =>
      reportArtifactPartitions.images.map((art) => ({
        id: `work-detail-art:${art.path}`,
        src: resolveArtifactMediaUrl(art.path, art.rawUrl),
        alt: art.title || art.name || art.path,
        title: art.name || art.path,
        sourcePath: art.path,
        sourceLabel: "任务过程产物",
      })),
    [reportArtifactPartitions.images, resolveArtifactMediaUrl],
  );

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
          currentItem?.reviewSubmittedBy,
          ...(detail?.linkedTickets ?? []).map((t) => t.initiator),
          ...(detail?.linkedReports ?? []).map((r) => r.initiator),
          ...watchers,
        ],
        memberCtx,
      ),
    [
      currentItem?.assignee,
      currentItem?.owner,
      currentItem?.requester,
      currentItem?.reviewSubmittedBy,
      currentItem?.reviewer,
      detail?.linkedReports,
      detail?.linkedTickets,
      memberCtx,
      projectMembers,
      studio?.members,
      watchers,
    ],
  );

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
    () => {
      const emptyAssigneeLabel =
        effectiveAssigneeDisplay?.kind === "delegated_worker"
          ? `委派执行：${effectiveAssigneeDisplay.displayName}`
          : "未指派（待认领）";
      return buildMemberSelectOptions({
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
        emptyOption: { value: "", label: emptyAssigneeLabel },
        ...memberCtx,
      });
    },
    [
      currentItem?.assignee,
      currentItem?.assigneeMemberId,
      currentItem?.owner,
      currentItem?.requester,
      currentItem?.reviewer,
      effectiveAssigneeDisplay,
      memberCtx,
      projectMembers,
      studio?.members,
      watchers,
    ],
  );

  // Strict C4 helpers: cross-entity references open in Col 4 RightDock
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
    clearProjectOverviewCache(project.id);
    invalidateScopedWorkItemsCache(project.id);
    studio?.bumpWorkItemsVersion?.(project.id);
    void onRefreshBoard();
    void v3?.refreshOverview?.();
    void v3?.refreshOrgInbox?.();
  }, [onRefreshBoard, project.id, studio, v3]);

  const handleTransition = async (
    toStatus: WorkItemStatus,
    reason?: string,
    lifecycleStage?: TaskLifecycleStage | null,
  ) => {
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
        lifecycleStage: lifecycleStage ?? undefined,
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

  const handleRetryTicket = async (ticket: { id: string; status: string; phase: ExecutionPhase }) => {
    setBusy(true);
    setError(null);
    try {
      if (
        ticket.phase === "waiting_auth_recovery" &&
        typeof api.resumeTicketRecovery === "function"
      ) {
        await api.resumeTicketRecovery(project.id, ticket.id, { mode: "auth_recovered" });
      } else if (
        ticket.status !== "stopped" &&
        typeof api.resumeTicketRecovery === "function"
      ) {
        await api.resumeTicketRecovery(project.id, ticket.id, { mode: "retry_now" });
      } else {
        await api.retryDispatchWorker(project.id, ticket.id, "incremental");
      }
      notifyChanged();
      await loadDetail();
    } catch (err) {
      setError(err instanceof Error ? err.message : "重试工单失败");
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

  const handleReviewDecision = async (
    targetStatus: WorkItemStatus,
    prefix: string,
    lifecycleStage: TaskLifecycleStage,
  ) => {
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
        lifecycleStage,
        reason: combined,
      });
      setReviewComment("");
      setReviewPanelOpen(false);
      setRequestChangesOpen(false);
      notifyChanged();
      await loadDetail();
    } catch (err) {
      setError(err instanceof Error ? err.message : "提交审阅结果失败");
    } finally {
      setBusy(false);
    }
  };

  const handleSaveReport = async (payload: UpsertTaskReportInput) => {
    if (!structuredReport || savingReport) return;
    setSavingReport(true);
    setSaveReportError(null);
    try {
      const res = await api.upsertProjectTaskReport(
        project.id,
        structuredReport.taskId,
        payload,
      );
      setStructuredReport(res.report);
      setEditingReport(false);
      notifyChanged();
    } catch (err) {
      setSaveReportError(err instanceof Error ? err.message : "保存任务报告失败");
    } finally {
      setSavingReport(false);
    }
  };

  const handleExportReportMarkdown = () => {
    if (!structuredReport || typeof document === "undefined" || typeof Blob === "undefined") return;
    const blob = new Blob([structuredReport.markdownContent], {
      type: "text/markdown;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${structuredReport.taskId}-report.md`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
      }
    };
  }, []);

  const handleCopyLink = () => {
    const url =
      typeof window !== "undefined"
        ? `${window.location.origin}/?project=${encodeURIComponent(project.id)}&item=${encodeURIComponent(itemId)}`
        : currentItem
          ? formatWorkItemKey(currentItem)
          : itemId;
    void navigator.clipboard?.writeText(url).catch(() => undefined);
    setCopiedLink(true);
    if (copyTimerRef.current !== null) clearTimeout(copyTimerRef.current);
    copyTimerRef.current = setTimeout(() => {
      copyTimerRef.current = null;
      setCopiedLink(false);
    }, 1800);
  };

  // #15 P1: move low-frequency actions into the `⋯` menu
  const moreMenuItems: MenuItem[] = [
    {
      id: "review",
      label: reviewPanelOpen ? "收起审阅栏" : "审阅意见 / 请求修订",
      icon: "edit",
      disabled: busy || !detail?.item,
      testId: "work-detail-menu-review",
      onSelect: () => setReviewPanelOpen((v) => !v),
    },
    ...(v3?.enterProjectBoard
      ? [
          {
            id: "open-board",
            label: "在看板中查看",
            icon: "kanban" as const,
            testId: "work-detail-menu-open-board",
            onSelect: () =>
              v3.enterProjectBoard?.(project.id, { navigationMode: "peer" }),
          },
        ]
      : []),
    {
      id: "dispatch",
      label: "派发 CLI 执行",
      icon: "play",
      dividerBefore: true,
      disabled: busy || !detail?.item,
      testId: "work-detail-menu-dispatch",
      onSelect: () => void handleDispatchTicket(),
    },
    {
      id: "bookmark",
      label: isBookmarked ? "取消收藏" : "收藏工作项",
      icon: "bookmark",
      testId: "work-detail-menu-bookmark",
      onSelect: () => toggleWorkItemBookmark(project.id, itemId),
    },
    {
      id: "copy-link",
      label: "复制工作项链接",
      icon: "link",
      testId: "work-detail-menu-copy-link",
      onSelect: handleCopyLink,
    },
    {
      id: "open-dock",
      label: "在辅助面板打开详情",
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

  const activeTicket = activeTicketId
    ? (traceTicketList.find((t) => t.id === activeTicketId) ?? null)
    : null;
  const activeTicketJob = activeTicketId
    ? (jobs.find((j) => j.id === activeTicketId) ?? null)
    : null;
  const activeReportJob = activeReportTaskId
    ? (jobs.find((j) => j.id === activeReportTaskId) ?? null)
    : null;
  const previewUrl =
    activeReportJob?.previewUrl ?? activeReportSummary?.previewUrl ?? null;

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

  const normalizedDescriptionMd = useMemo(
    () => normalizeWorkItemDescription(currentItem?.descriptionMd, currentItem),
    [currentItem],
  );

  // Fallback synthesized plan markdown when no ExplorePlan exists
  const planMarkdown = useMemo(() => {
    const parts: string[] = [];
    if (normalizedDescriptionMd.trim()) {
      parts.push(normalizedDescriptionMd.trim());
    }
    const arch = structuredReport?.architecture;
    if (arch?.overview?.trim()) {
      parts.push(`## 架构设计概览\n\n${arch.overview.trim()}`);
    }
    if (arch?.modules && arch.modules.length > 0) {
      parts.push(
        `## 模块职责\n\n${arch.modules
          .map(
            (mod) =>
              `- **${mod.name}**：${mod.responsibility}${
                mod.paths && mod.paths.length > 0 ? `（\`${mod.paths.join("`, `")}\`）` : ""
              }`,
          )
          .join("\n")}`,
      );
    }
    if (arch?.dataFlow?.trim()) {
      parts.push(`## 数据流\n\n${arch.dataFlow.trim()}`);
    }
    if (arch?.boundaries && arch.boundaries.length > 0) {
      parts.push(`## 边界约束\n\n${arch.boundaries.map((b) => `- ${b}`).join("\n")}`);
    }
    if (arch?.diagramMermaid?.trim()) {
      parts.push(`## 架构图\n\n\`\`\`mermaid\n${arch.diagramMermaid.trim()}\n\`\`\``);
    }
    if (structuredReport?.technicalChoices && structuredReport.technicalChoices.length > 0) {
      parts.push(
        `## 关键技术取舍\n\n${structuredReport.technicalChoices
          .map(
            (tc) =>
              `- **${tc.topic}**：${tc.chosen}${tc.rationale ? `（${tc.rationale}）` : ""}${
                tc.tradeoffs ? ` · 权衡：${tc.tradeoffs}` : ""
              }`,
          )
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
    structuredReport?.architecture,
    structuredReport?.decisions,
    structuredReport?.technicalChoices,
  ]);

  const reportQaVerdict =
    structuredReport?.typedData?.qa?.verdict ?? activeReportSummary?.qaVerdict ?? null;
  const reportGateStatus =
    structuredReport?.gateReport?.status ?? activeReportSummary?.gateStatus ?? null;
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
      if (
        ev.kind === "link" &&
        activeReportTaskId &&
        raw === activeReportTaskId &&
        structuredReport?.title
      ) {
        return `关联报告：${structuredReport.title}`;
      }
      if (ev.kind === "status" && raw.toLowerCase() === "ui-v3 demo seed") {
        return "初始化演示状态";
      }
      return raw;
    },
    [activeReportTaskId, structuredReport?.title],
  );

  const showDeliverableSummaryCard =
    derivedLifecycle != null &&
    (derivedLifecycle.stage === "reviewing" || derivedLifecycle.stage === "completed") &&
    availableReports.length > 0;

  const summaryDiffTotals =
    diffManifest?.taskId === diffTaskId ? diffManifest.totals : null;
  const summaryDiffCount =
    reconciledDiffFiles.length > 0
      ? reconciledDiffFiles.length
      : (detail?.diffSummaries?.length ?? 0);

  const openOriginThread = useCallback(() => {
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

  const isPendingReview = Boolean(
    currentItem && (currentItem.isPendingReview || derivedLifecycle?.stage === "reviewing"),
  );

  const hasNeedsYouCard =
    activeSubTab === "overview" &&
    Boolean(derivedLifecycle?.needsYou) &&
    Boolean(currentItem?.needsYouPayload);
  const hasPendingReasonBar = activeSubTab === "overview" && Boolean(pendingStatus);
  const hasEmptyPrimaryCta =
    (!loading && !currentItem) || (activeSubTab === "report" && !activeReportTaskId);
  const hasReportConvertCta =
    activeSubTab === "report" && openAnnotationCount > 0 && !annotationsOpen;
  const hasOwnerReviewBar = activeSubTab === "overview" && isPendingReview && Boolean(detail?.item);
  const hasInlinePrimaryCta =
    hasOwnerReviewBar ||
    (reviewPanelOpen && Boolean(detail?.item)) ||
    hasNeedsYouCard ||
    hasPendingReasonBar ||
    hasEmptyPrimaryCta ||
    hasReportConvertCta;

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
  }, [derivedLifecycle?.stage, detail?.item, reviewComment]);

  const docOutlineContentKey = [
    itemId,
    activeSubTab,
    Boolean(detail),
    Boolean(structuredReport),
    Boolean(explorePlan),
    reconciledDiffFiles.length,
    normalizedDescriptionMd.length,
    detail?.checklists?.length ?? 0,
    detail?.events?.length ?? 0,
  ].join(":");

  const statusTone: StatusDotTone = currentItem ? STATUS_TONE[currentItem.status] : "neutral";

  const handleOpenPreview = () => {
    const href = buildGamePreviewHref(project.id);
    if (!rightDockActions?.openExternalLink?.(href, "report")) {
      if (v3?.isAllProjectsScope) {
        setGlobalPreviewProjectId(project.id);
      }
      studio?.openProjectView?.(project.id, "preview");
    }
  };

  return (
    <div
      data-testid="work-item-detail-canvas"
      className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-[var(--page-canvas,var(--gs-surface))]"
    >
      {/* Row 1: 48px Header (#15 P1: copy-link moved into ⋯ menu) */}
      <header
        data-testid="work-detail-header"
        data-v2-page-header="true"
        className="gs-v2-page-header gs-v5-col3-header flex h-[48px] shrink-0 items-center justify-between gap-1.5 sm:gap-2 px-2.5 sm:px-4"
      >
        <div className="flex min-w-0 flex-1 items-center gap-2">
          
          {!hideBackToBoard ? (
            <>
              <button
                type="button"
                data-testid={backTestId}
                onClick={onBackToBoard}
                className="inline-flex h-[28px] shrink-0 items-center gap-1 rounded-[6px] border-0 bg-transparent px-1.5 sm:px-2 text-[12px] font-medium text-[var(--muted-foreground,var(--gs-text-muted))] transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text-strong))]"
              >
                <StudioIcon name="arrow-left" size="xs" strokeWidth={1.6} aria-hidden />
                <span>{backLabel}</span>
              </button>
              <span aria-hidden="true" className="hidden sm:inline-flex gs-header-utility-divider" />
            </>
          ) : null}
          <StatusDot
            tone={statusTone}
            size={7}
            pulse={derivedLifecycle?.stage === "executing" && derivedLifecycle.exception === "none"}
          />
          {v3?.isAllProjectsScope ? (
            <>
              <span
                data-testid="work-detail-project-context"
                title={project.name}
                className="hidden sm:inline max-w-[120px] shrink-0 truncate text-[12px] font-medium text-[var(--muted-foreground,var(--gs-text-muted))]"
              >
                {project.name}
              </span>
              <span
                aria-hidden="true"
                className="hidden sm:inline shrink-0 text-[var(--faint-foreground,var(--gs-text-subtle))]"
              >
                /
              </span>
            </>
          ) : null}
          <span
            className={`${
              !hideBackToBoard ? "hidden sm:inline " : ""
            }shrink-0 font-mono text-[13px] tabular-nums text-[var(--muted-foreground,var(--gs-text-muted))]`}
          >
            {currentItem ? formatWorkItemKey(currentItem) : "—"}
          </span>
          <span
            aria-hidden="true"
            className={`${
              !hideBackToBoard ? "hidden sm:inline " : ""
            }shrink-0 text-[var(--faint-foreground,var(--gs-text-subtle))]`}
          >
            /
          </span>
          <h1 className="min-w-0 truncate text-[14px] font-semibold leading-5 text-[var(--foreground,var(--gs-text-strong))]">
            {currentItem?.title ?? "加载工作项…"}
          </h1>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <Button
            variant={hasInlinePrimaryCta ? "secondary" : "primary"}
            size="md"
            testId="work-detail-primary-action-btn"
            disabled={busy || !detail?.item}
            className={
              hasInlinePrimaryCta
                ? "!border-0 !shadow-none px-2 sm:px-2.5 bg-[var(--surface-selected,var(--gs-surface-hover))] text-[var(--foreground,var(--gs-text-strong))]"
                : "px-2 sm:px-2.5"
            }
            onClick={primaryWorkflowAction.onClick}
          >
            {primaryWorkflowAction.label}
          </Button>
          <div className="hidden sm:inline-flex items-center gap-1">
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
              label={copiedLink ? "已复制链接" : "复制分享链接"}
              tooltip={copiedLink ? "已复制链接" : "复制分享链接"}
              testId="work-detail-share-btn"
              active={copiedLink}
              onClick={handleCopyLink}
            />
          </div>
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
          <div className="hidden lg:inline-flex items-center">
            <RightDockUtilityCluster showDivider className="ml-0.5" />
          </div>
        </div>
      </header>

      {/* Row 2: 36px 4 Short Entity Sub-Tabs */}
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
            const metaText =
              tab.key === "execution" && traceTicketList.length > 0
                ? String(traceTicketList.length)
                : tab.key === "plan" && availablePlanIds.length > 0
                  ? String(availablePlanIds.length)
                  : tab.key === "report"
                    ? reportBadgeText || (availableReports.length > 0 ? String(availableReports.length) : "")
                    : "";
            return (
              <button
                key={tab.key}
                type="button"
                role="tab"
                aria-selected={active}
                data-testid={`work-detail-tab-${tab.key}`}
                data-active={active ? "true" : "false"}
                onClick={() => selectSubTab(tab.key)}
                className="gs-work-detail-subtab"
              >
                <StudioIcon name={tab.icon} size="xs" strokeWidth={1.6} aria-hidden />
                <span>{tab.label}</span>
                {metaText ? (
                  <span
                    data-tone={
                      tab.key === "report" && reportTone === "success"
                        ? "success"
                        : undefined
                    }
                    className="gs-work-detail-subtab-count font-mono text-[11px] font-normal tabular-nums text-[var(--faint-foreground,var(--gs-text-subtle))]"
                  >
                    {metaText}
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {activeSubTab === "report" && openAnnotationCount > 0 && !annotationsOpen ? (
            <Button
              variant="primary"
              size="sm"
              testId="work-detail-convert-annotations-btn"
              onClick={() => setAnnotationsOpen(true)}
            >
              转总控 ({openAnnotationCount})
            </Button>
          ) : null}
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

      {/* Inline Review Decision Bar (removed anti-logical 标为待拍板 button) */}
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
            onClick={() => void handleReviewDecision("done", "审阅批准通过", "completed")}
          >
            批准通过
          </Button>
          <Button
            variant="ghost"
            size="md"
            disabled={busy}
            testId="work-detail-review-revise"
            onClick={() => void handleReviewDecision("in_progress", "请求修订", "executing")}
          >
            请求修订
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

      {/* Body Area: Report sub-tab supports docked right annotations aside */}
      {activeSubTab === "report" && currentItem ? (
        <div
          data-testid="work-detail-pane-report"
          className="flex min-h-0 min-w-0 flex-1 overflow-hidden"
        >
          <div className="relative flex min-h-0 min-w-0 flex-1 overflow-hidden">
            <div
              ref={docScrollRef}
              className="min-h-0 min-w-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-contain px-4 pt-4 pb-24 sm:px-8 sm:pt-5 lg:pb-10"
            >
              <div
                ref={docContentRef}
                className="gs-work-annotation-scope gs-work-doc-content mx-auto flex w-full max-w-[840px] min-w-0 flex-col gap-4"
              >
              {availableReports.length > 0 && activeReportTaskId ? (
                <>
                  {/* Multi-report switcher */}
                  {availableReports.length > 1 ? (
                    <div
                      data-testid="work-detail-report-switcher"
                      className="flex flex-wrap items-center gap-1"
                    >
                      {availableReports.map((rep) => {
                        const isSel = rep.taskId === activeReportTaskId;
                        const purposeLabel = getSessionPurposeLabel(rep.sessionPurpose);
                        const initiatorName =
                          rep.initiator?.displayName ??
                          rep.initiatorDisplayName ??
                          (rep.initiatorMemberId
                            ? resolveMemberDisplay(rep.initiatorMemberId, memberMap, {
                                fallbackLabel: "",
                                currentMemberId: studio?.currentMemberId ?? null,
                              }).displayName
                            : "");
                        return (
                          <button
                            key={rep.taskId}
                            type="button"
                            data-active={isSel ? "true" : "false"}
                            onClick={() => setSelectedReportId(rep.taskId)}
                            className={`inline-flex h-[26px] max-w-[320px] items-center gap-1.5 rounded-[6px] border-0 px-2.5 text-[12px] transition-colors ${
                              isSel
                                ? "bg-[var(--surface-selected,var(--gs-surface-hover))] font-medium text-[var(--foreground,var(--gs-text-strong))]"
                                : "bg-transparent text-[var(--muted-foreground,var(--gs-text-muted))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
                            }`}
                          >
                            <StudioIcon name="clipboard-check" size="xs" aria-hidden />
                            <span className="truncate">{rep.title}</span>
                            {purposeLabel ? (
                              <span className="shrink-0 text-[11px] font-normal text-[var(--muted-foreground,var(--gs-text-muted))]">
                                {purposeLabel}
                              </span>
                            ) : null}
                            {initiatorName ? (
                              <span className="shrink-0 text-[11px] font-normal text-[var(--faint-foreground,var(--gs-text-subtle))]">
                                · {initiatorName}
                              </span>
                            ) : null}
                          </button>
                        );
                      })}
                    </div>
                  ) : null}

                  {/* Report action toolbar + migrated previewUrl bar */}
                  <div className="gs-hairline-b flex flex-wrap items-center justify-between gap-2 pb-3">
                    <div className="flex min-w-0 items-center gap-2 text-[12px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                      <StatusDot tone={reportTone} size={7} />
                      <span className="truncate font-medium text-[var(--foreground,var(--gs-text-strong))]">
                        {structuredReport?.title || activeReportSummary?.title || "交付报告"}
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
                    <div className="flex shrink-0 flex-wrap items-center gap-1">
                      {previewUrl ? (
                        <a
                          href={buildGamePreviewHref(project.id)}
                          data-testid="report-footer-preview-link"
                          onClick={(e) => {
                            if (
                              e.metaKey ||
                              e.ctrlKey ||
                              e.shiftKey ||
                              e.altKey ||
                              e.button !== 0
                            ) {
                              return;
                            }
                            e.preventDefault();
                            handleOpenPreview();
                          }}
                          className="inline-flex h-[26px] items-center gap-1 rounded-[6px] px-2 text-[12px] font-medium text-[var(--brand,var(--gs-accent-text))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
                        >
                          <StudioIcon name="gamepad" size="xs" aria-hidden />
                          <span>试玩预览</span>
                        </a>
                      ) : null}
                      {structuredReport ? (
                        <>
                          <Button
                            variant="ghost"
                            size="sm"
                            leadingIcon="edit"
                            testId="work-detail-report-edit-btn"
                            onClick={() => {
                              setEditingReport((v) => !v);
                              setSaveReportError(null);
                            }}
                          >
                            {editingReport ? "取消编辑" : "编辑"}
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            leadingIcon="download"
                            testId="work-detail-report-export-btn"
                            onClick={handleExportReportMarkdown}
                          >
                            导出 .md
                          </Button>
                        </>
                      ) : null}
                      <div className="hidden lg:inline-flex">
                        <Button
                          variant="ghost"
                          size="sm"
                          leadingIcon="panel-right-open"
                          testId="work-detail-open-report-dock"
                          onClick={() => openReportInCol4(activeReportTaskId)}
                        >
                          在辅助面板对照
                        </Button>
                      </div>
                    </div>
                  </div>

                  {loadingReport && !structuredReport ? (
                    <div className="py-10 text-center text-[12px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                      正在加载结构化交付报告…
                    </div>
                  ) : structuredReport ? (
                    <div
                      ref={reportContentRef}
                      className="gs-report-annotation-scope relative min-w-0"
                    >
                      {editingReport ? (
                        <Suspense
                          fallback={
                            <div className="py-8 text-center text-[12px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                              正在加载报告编辑器…
                            </div>
                          }
                        >
                          <LazyTaskReportTypedEditor
                            key={structuredReport.taskId}
                            report={structuredReport}
                            saving={savingReport}
                            saveError={saveReportError}
                            onCancel={() => setEditingReport(false)}
                            onSave={handleSaveReport}
                          />
                        </Suspense>
                      ) : (
                        <>
                          <TaskReportTypedBody
                            projectId={project.id}
                            report={structuredReport}
                            reconciledChangedFiles={reconciledDiffFiles}
                            diffManifest={
                              diffManifest?.taskId === activeReportTaskId ? diffManifest : null
                            }
                            loadingDiffManifest={loadingDiffFiles}
                            activeDiffFilePath={selectedDiffPath}
                            onSelectChangedFile={(file) => {
                              setSelectedDiffPath(file.path);
                              openDiffInCol4(file.path, activeReportTaskId);
                            }}
                            imageLightboxItems={reportImageLightboxItems}
                            avArtifacts={reportArtifactPartitions.av}
                            docArtifacts={reportArtifactPartitions.docs}
                            previewArtifactPath={previewArtifactPath}
                            previewArtifactKind={previewArtifactKind}
                            previewArtifactContent={previewArtifactContent}
                            loadingArtifact={loadingArtifact}
                            artifactError={artifactError}
                            resolveArtifactMediaUrl={resolveArtifactMediaUrl}
                            onTogglePreviewArtifact={(p) =>
                              setPreviewArtifactPath((prev) => (prev === p ? null : p))
                            }
                            onOpenImageLightbox={(idx) => {
                              const item = reportImageLightboxItems[idx];
                              if (!item) return;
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
                                  gallery: reportImageLightboxItems,
                                },
                              });
                            }}
                            onOpenKnowledgeDoc={openDocInCol4}
                            onStartEdit={() => setEditingReport(true)}
                          />
                          <ReportInlineAnnotationLayer
                            containerRef={reportContentRef}
                            active={!editingReport}
                            controller={annotationsController}
                            hoveredAnnotationId={hoveredAnnotationId}
                            onHoverAnnotation={setHoveredAnnotationId}
                            onOpenAnnotationsDrawer={() => setAnnotationsOpen(true)}
                          />
                        </>
                      )}
                    </div>
                  ) : (
                    <EmptyState
                      icon="clipboard-check"
                      title="暂未生成结构化报告"
                      description="关联工单尚未提交完整任务报告，可查看运行摘要与日志。"
                      primaryAction={{
                        label: "查看运行日志",
                        icon: "panel-right-open",
                        onClick: () => openReportInCol4(activeReportTaskId),
                      }}
                    />
                  )}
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
            </div>
            <Suspense fallback={null}>
              <LazyTaskDocMinimapOutline
                scrollContainerRef={docScrollRef}
                contentContainerRef={docContentRef}
                contentKey={docOutlineContentKey}
                enabled={!editingReport}
              />
            </Suspense>
          </div>

          {annotationsOpen && activeReportTaskId ? (
            <aside
              data-col3-allowed-aside="true"
              data-testid="work-detail-annotations-aside"
              className="gs-hairline-l flex w-[300px] shrink-0 min-h-0 flex-col overflow-hidden bg-[var(--page-canvas,var(--gs-surface))]"
            >
              <ReportAnnotationsPanel
                projectId={project.id}
                targetKind="task_report"
                targetKey={activeReportTaskId}
                targetTitle={structuredReport?.title ?? currentItem.title}
                sourceTaskId={activeReportTaskId}
                layout="sidebar"
                placement="right"
                controller={annotationsController}
                hoveredAnnotationId={hoveredAnnotationId}
                onHoverAnnotation={setHoveredAnnotationId}
                onOpenTaskReport={openReportInCol4}
                onOpenWorkerSession={openWorkerInCol4}
                onClose={() => setAnnotationsOpen(false)}
              />
            </aside>
          ) : null}
        </div>
      ) : (
        <div className="relative flex min-h-0 min-w-0 flex-1 overflow-hidden">
          <div
            ref={docScrollRef}
            className="flex min-h-0 min-w-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-contain px-4 pt-4 pb-24 sm:px-8 sm:pt-5 lg:pb-10"
          >
            <div
              ref={docContentRef}
              className="gs-work-doc-content mx-auto flex w-full max-w-[840px] min-w-0 flex-col gap-5"
            >
            {loading && !currentItem ? (
              <div className="py-10 text-center text-[12px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                正在加载工作项详情…
              </div>
            ) : !currentItem ? (
              <EmptyState
                icon="alert-circle"
                title="未找到该工作项"
                description="该工作项可能已被归档或删除。"
                primaryAction={
                  hideBackToBoard
                    ? undefined
                    : { label: backLabel, onClick: onBackToBoard }
                }
              />
            ) : activeSubTab === "overview" ? (
              <div data-testid="work-detail-pane-overview" className="flex flex-col gap-5">
                {derivedLifecycle ? (
                  <TaskLifecycleStepper
                    variant="inline"
                    lifecycle={derivedLifecycle}
                    blockedReason={currentItem.blockedReason}
                    waitingNote={currentItem.waitingNote}
                    onSelectStageSubTab={selectSubTab}
                    onFocusNeedsYou={() => {
                      selectSubTab("overview");
                      window.setTimeout(() => {
                        needsYouCardRef.current?.scrollIntoView?.({
                          behavior: "smooth",
                          block: "nearest",
                        });
                      }, 30);
                    }}
                  />
                ) : null}

                  {isPendingReview && detail?.item ? (
                    <section
                      data-testid="work-detail-owner-review-bar"
                      className="gs-ring-hairline flex flex-col gap-2.5 rounded-[10px] bg-[var(--info-soft,var(--gs-surface-subtle))] p-3.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex min-w-0 flex-wrap items-center gap-2 text-[12px]">
                          <StatusDot tone="info" size={7} />
                          <span className="font-semibold text-[var(--foreground,var(--gs-text-strong))]">
                            待审阅
                          </span>
                          <span className="text-[var(--muted-foreground,var(--gs-text-secondary))]">
                            提交人：
                            {resolveMemberDisplay(
                              currentItem.reviewSubmittedByMemberId ?? currentItem.ownerMemberId,
                              memberMap,
                              {
                                preferredName:
                                  currentItem.reviewSubmittedBy?.displayName ??
                                  currentItem.owner?.displayName,
                                fallbackLabel: "负责机器人",
                                currentMemberId: studio?.currentMemberId ?? null,
                              },
                            ).displayName}
                          </span>
                          {currentItem.reviewSubmittedAt ? (
                            <span className="font-mono text-[11px] tabular-nums text-[var(--muted-foreground,var(--gs-text-muted))]">
                              · {formatDateTimeShort(currentItem.reviewSubmittedAt)}
                            </span>
                          ) : null}
                          {availableReports.length > 0 ? (
                            <button
                              type="button"
                              data-testid="work-detail-owner-review-report-link"
                              onClick={() => selectSubTab("report")}
                              className="inline-flex h-[24px] items-center gap-1 rounded-[5px] border-0 bg-transparent px-1.5 text-[12px] font-medium text-[var(--brand,var(--gs-accent-text))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
                            >
                              <span>查看最新报告 →</span>
                            </button>
                          ) : null}
                        </div>
                        <div className="flex shrink-0 items-center gap-1.5">
                          <Button
                            variant="ghost"
                            size="md"
                            disabled={busy}
                            testId="work-detail-request-changes-btn"
                            onClick={() => setRequestChangesOpen((v) => !v)}
                          >
                            退回修改
                          </Button>
                          <Button
                            variant="primary"
                            size="md"
                            disabled={busy}
                            testId="work-detail-approve-done-btn"
                            onClick={() =>
                              void handleReviewDecision("done", "Owner 确认验收完成", "completed")
                            }
                          >
                            确认完成
                          </Button>
                        </div>
                      </div>
                      {requestChangesOpen ? (
                        <div className="flex flex-wrap items-center gap-2 pt-0.5">
                          <input
                            type="text"
                            data-testid="work-detail-request-changes-input"
                            value={reviewComment}
                            onChange={(e) => setReviewComment(e.target.value)}
                            placeholder="填写退回修改意见…"
                            className="h-[28px] min-w-[200px] flex-1 rounded-[6px] border border-[var(--input-border,var(--gs-border))] bg-[var(--page-canvas,var(--gs-surface))] px-2.5 text-[12px] text-[var(--foreground,var(--gs-text))] outline-none placeholder:text-[var(--faint-foreground,var(--gs-text-subtle))]"
                          />
                          <Button
                            variant="ghost"
                            size="sm"
                            disabled={busy}
                            testId="work-detail-request-changes-submit"
                            className="gs-work-detail-inline-submit gs-work-detail-send-active"
                            onClick={() =>
                              void handleReviewDecision("in_progress", "退回修改", "executing")
                            }
                          >
                            提交退回
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => setRequestChangesOpen(false)}
                          >
                            取消
                          </Button>
                        </div>
                      ) : null}
                    </section>
                  ) : null}

                  {/* Needs-You inline decision block */}
                {derivedLifecycle?.needsYou && currentItem.needsYouPayload ? (
                  <section
                    ref={needsYouCardRef}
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

                {/* Auto-pinned Deliverable Summary Card (0 extra clicks to inspect final output) */}
                {showDeliverableSummaryCard ? (
                  <section
                    data-testid="work-detail-deliverable-summary-card"
                    className="gs-ring-hairline flex flex-col gap-2.5 rounded-[10px] bg-[var(--muted-fill,var(--gs-surface-subtle))] p-3.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-2">
                        <StatusDot tone={reportTone} size={7} />
                        <span className="text-[12px] font-semibold text-[var(--foreground,var(--gs-text-strong))]">
                          交付成果速览
                        </span>
                        {reportBadgeText ? (
                          <span
                            className={`text-[11px] font-medium ${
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
                      <div className="flex shrink-0 items-center gap-2 text-[11px] font-mono tabular-nums text-[var(--muted-foreground,var(--gs-text-muted))]">
                        {summaryDiffCount > 0 ? (
                          <span>{summaryDiffCount} 个改动文件</span>
                        ) : null}
                        {summaryDiffTotals &&
                        (summaryDiffTotals.additions > 0 || summaryDiffTotals.deletions > 0) ? (
                          <span>
                            <span className="text-[var(--success,var(--gs-success))]">
                              +{summaryDiffTotals.additions}
                            </span>{" "}
                            <span className="text-[var(--destructive,var(--gs-danger))]">
                              -{summaryDiffTotals.deletions}
                            </span>
                          </span>
                        ) : null}
                      </div>
                    </div>

                    <p className="line-clamp-3 text-[13px] leading-5 text-[var(--foreground,var(--gs-text))]">
                      {structuredReport?.executiveSummary?.trim() ||
                        activeReportSummary?.executiveSummary?.trim() ||
                        structuredReport?.title ||
                        activeReportSummary?.title ||
                        "已产出交付报告，点击查看完整内容。"}
                    </p>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      {previewUrl ? (
                        <a
                          href={buildGamePreviewHref(project.id)}
                          data-testid="work-detail-summary-preview-link"
                          onClick={(e) => {
                            if (
                              e.metaKey ||
                              e.ctrlKey ||
                              e.shiftKey ||
                              e.altKey ||
                              e.button !== 0
                            ) {
                              return;
                            }
                            e.preventDefault();
                            handleOpenPreview();
                          }}
                          className="inline-flex h-[26px] items-center gap-1 rounded-[6px] px-1.5 text-[12px] font-medium text-[var(--brand,var(--gs-accent-text))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
                        >
                          <StudioIcon name="gamepad" size="xs" aria-hidden />
                          <span>试玩预览</span>
                        </a>
                      ) : (
                        <span />
                      )}
                      <div className="flex shrink-0 items-center gap-1">
                        {derivedLifecycle?.stage === "reviewing" ? (
                          <Button
                            variant="ghost"
                            size="sm"
                            testId="work-detail-summary-revise-btn"
                            onClick={() => setReviewPanelOpen(true)}
                          >
                            请求修订
                          </Button>
                        ) : null}
                        <Button
                          variant="ghost"
                          size="sm"
                          testId="work-detail-view-full-report-btn"
                          onClick={() => selectSubTab("report")}
                        >
                          查看交付报告 →
                        </Button>
                      </div>
                    </div>
                  </section>
                ) : null}

                {/* Quiet container-aware properties grid */}
                <section className="gs-hairline-b gs-work-detail-meta-grid pb-5">
                  <div className="space-y-1">
                    <div className="text-[11px] font-medium text-[var(--faint-foreground,var(--gs-text-subtle))]">
                      状态
                    </div>
                    <StudioSelect
                      ariaLabel="工作项状态"
                      value={
                        currentItem.status === "in_progress" &&
                        derivedLifecycle?.stage === "reviewing"
                          ? "reviewing"
                          : currentItem.status
                      }
                      onChange={(v) => {
                        if (v === "reviewing") {
                          void handleTransition("in_progress", undefined, "reviewing");
                        } else if (v === "in_progress") {
                          void handleTransition("in_progress", undefined, "executing");
                        } else {
                          void handleTransition(v as WorkItemStatus);
                        }
                      }}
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
                  <div className="col-span-2 space-y-1 sm:col-span-1">
                    <div className="text-[11px] font-medium text-[var(--faint-foreground,var(--gs-text-subtle))]">
                      开始 / 截止
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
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
                  <div className="space-y-1">
                    <div className="text-[11px] font-medium text-[var(--faint-foreground,var(--gs-text-subtle))]">
                      需求方
                    </div>
                    <div
                      data-testid="work-detail-requester"
                      className="flex h-[28px] items-center text-[12px] text-[var(--foreground,var(--gs-text))]"
                    >
                      <span className="truncate">
                        {currentItem.requesterMemberId || currentItem.requester
                          ? resolveMemberDisplay(currentItem.requesterMemberId, memberMap, {
                              preferredName: currentItem.requester?.displayName,
                              fallbackLabel: "未记录",
                              currentMemberId: studio?.currentMemberId ?? null,
                            }).displayName
                          : "未记录"}
                      </span>
                    </div>
                  </div>
                  <div className="space-y-1">
                    <div className="text-[11px] font-medium text-[var(--faint-foreground,var(--gs-text-subtle))]">
                      看板负责人
                    </div>
                    <div
                      data-testid="work-detail-owner"
                      className="flex h-[28px] items-center text-[12px] text-[var(--foreground,var(--gs-text))]"
                    >
                      <span className="truncate">
                        {resolveMemberDisplay(currentItem.ownerMemberId, memberMap, {
                          preferredName: currentItem.owner?.displayName,
                          fallbackLabel: "未指派",
                          currentMemberId: studio?.currentMemberId ?? null,
                        }).displayName}
                      </span>
                    </div>
                  </div>
                  <div className="space-y-1" data-testid="work-detail-review-policy">
                    <div className="text-[11px] font-medium text-[var(--faint-foreground,var(--gs-text-subtle))]">
                      验收策略
                    </div>
                    <StudioSelect
                      ariaLabel="验收策略"
                      testId="work-detail-review-policy-select"
                      value={currentItem.reviewPolicy ?? "require_review"}
                      onChange={(v) =>
                        void handlePatch({ reviewPolicy: v as WorkItemReviewPolicy })
                      }
                      options={[...REVIEW_POLICY_OPTIONS]}
                      size="sm"
                      disabled={busy || !detail?.item}
                    />
                  </div>
                  {currentItem.originThreadId ? (
                    <div className="space-y-1">
                      <div className="text-[11px] font-medium text-[var(--faint-foreground,var(--gs-text-subtle))]">
                        需求来源
                      </div>
                      <button
                        type="button"
                        data-testid="work-detail-origin-thread-link"
                        onClick={openOriginThread}
                        className="inline-flex h-[28px] items-center gap-1 rounded-[6px] border-0 bg-transparent px-0 text-[12px] font-medium text-[var(--brand,var(--gs-accent-text))] hover:underline"
                      >
                        <StudioIcon name="message" size="xs" aria-hidden />
                        <span>来源对话 →</span>
                      </button>
                    </div>
                  ) : null}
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

                {/* Linked execution sessions & dependencies */}
                <section className="gs-hairline-t space-y-2.5 pt-4">
                  <div className="flex items-center justify-between">
                    <h2 className="text-[13px] font-semibold text-[var(--foreground,var(--gs-text-strong))]">
                      关联执行会话 ({traceTicketList.length})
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
                      暂无关联执行会话，点击「派发」可创建 CLI 执行任务。
                    </p>
                  ) : (
                    <div className="divide-y divide-[var(--border,var(--gs-hairline))]">
                      {traceTicketList.map((ticket) => {
                        const purposeLabel = getSessionPurposeLabel(ticket.sessionPurpose, {
                          roleLabel: ticket.roleLabel,
                        });
                        const execState = getPureExecutionStateLabel(
                          ticket.status,
                          ticket.ticketStatus,
                        );
                        const initiatorName =
                          ticket.initiator?.displayName ??
                          ticket.initiatorDisplayName ??
                          (ticket.initiatorMemberId
                            ? resolveMemberDisplay(ticket.initiatorMemberId, memberMap, {
                                fallbackLabel: "",
                                currentMemberId: studio?.currentMemberId ?? null,
                              }).displayName
                            : "");
                        return (
                          <button
                            key={ticket.id}
                            type="button"
                            data-testid={`work-detail-linked-ticket-${ticket.id}`}
                            onClick={() => {
                              if (rightDockActions?.openRightDockPane) {
                                openWorkerInCol4(ticket.id);
                              } else {
                                studio?.openWorkerLiveSession?.(ticket.id, {
                                  projectId: project.id,
                                  target: "center",
                                });
                              }
                            }}
                            className="flex w-full items-center justify-between gap-2 rounded-[6px] border-0 bg-transparent px-2 py-2 text-left text-[12px] transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
                          >
                            <span className="flex min-w-0 flex-col gap-0.5">
                              <span className="flex min-w-0 items-center gap-2">
                                <StudioIcon
                                  name="terminal"
                                  size="xs"
                                  className="shrink-0 text-[var(--muted-foreground)]"
                                  aria-hidden
                                />
                                <span className="truncate font-medium text-[var(--foreground,var(--gs-text-strong))]">
                                  {ticket.title}
                                </span>
                                {purposeLabel ? (
                                  <span className="shrink-0 text-[11px] font-medium text-[var(--muted-foreground,var(--gs-text-secondary))]">
                                    {purposeLabel}
                                  </span>
                                ) : null}
                              </span>
                              <span className="flex min-w-0 items-center gap-1.5 pl-5 text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                                {initiatorName ? <span>发起：{initiatorName}</span> : null}
                                {initiatorName ? <span aria-hidden="true">·</span> : null}
                                <span className="inline-flex items-center gap-1">
                                  <StatusDot
                                    tone={execState.tone}
                                    size={5}
                                    pulse={execState.pulse}
                                  />
                                  <span>{execState.label}</span>
                                </span>
                              </span>
                            </span>
                            <ExecutionTelemetryStrip
                              variant="compact"
                              projectId={project.id}
                              ticketId={ticket.id}
                              telemetry={ticket.telemetry}
                              ticketStatus={ticket.ticketStatus}
                              jobStatus={ticket.status}
                              recoveryState={ticket.recoveryState}
                              retainedReason={ticket.retainedReason}
                              lastError={ticket.lastError}
                              errorCategory={ticket.errorCategory}
                              workspaceMode={ticket.workspaceMode}
                              className="shrink-0"
                            />
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {(detail?.dependencies?.length ?? 0) + (detail?.dependents?.length ?? 0) > 0 ? (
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
                              <StudioIcon
                                name="arrow-up-right"
                                size="xs"
                                className="shrink-0 text-[var(--muted-foreground,var(--gs-text-muted))]"
                                aria-hidden
                              />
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
                              <StudioIcon
                                name="arrow-up-right"
                                size="xs"
                                className="shrink-0 text-[var(--muted-foreground,var(--gs-text-muted))]"
                                aria-hidden
                              />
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
                              <span>{getEventKindLabel(ev)}</span>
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
                {availablePlanIds.length > 1 ? (
                  <div
                    data-testid="work-detail-plan-switcher"
                    className="flex flex-wrap items-center gap-1"
                  >
                    {availablePlanIds.map((pid, idx) => {
                      const summary = detail?.linkedExplorePlans?.find((p) => p.id === pid);
                      const isSel = pid === selectedPlanId;
                      return (
                        <button
                          key={pid}
                          type="button"
                          data-active={isSel ? "true" : "false"}
                          onClick={() => setSelectedPlanId(pid)}
                          className={`inline-flex h-[26px] max-w-[220px] items-center gap-1.5 rounded-[6px] border-0 px-2.5 text-[12px] ${
                            isSel
                              ? "bg-[var(--surface-selected,var(--gs-surface-hover))] font-medium text-[var(--foreground,var(--gs-text-strong))]"
                              : "bg-transparent text-[var(--muted-foreground,var(--gs-text-muted))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
                          }`}
                        >
                          <StudioIcon name="lightbulb" size="xs" aria-hidden />
                          <span className="truncate">{summary?.title ?? `方案 ${idx + 1}`}</span>
                        </button>
                      );
                    })}
                  </div>
                ) : null}

                {loadingPlan && !explorePlan && availablePlanIds.length > 0 ? (
                  <div className="py-10 text-center text-[12px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                    正在加载技术方案…
                  </div>
                ) : explorePlan ? (
                  <div data-testid="work-detail-explore-plan-host" className="w-full min-w-0">
                    <Suspense
                      fallback={
                        <div className="py-8 text-center text-[12px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                          正在加载方案面板…
                        </div>
                      }
                    >
                      <LazyExplorePlanPanel
                        plan={explorePlan}
                        projectId={project.id}
                        layout="fullpage"
                        busy={planBusy}
                        expandedTickets={expandedPlanTickets}
                        onOpenKnowledgeDoc={openDocInCol4}
                        onOpenTicket={(tid) => openWorkerInCol4(tid)}
                        onViewTaskReports={() => selectSubTab("report")}
                        hasTaskReports={availableReports.length > 0}
                        onAnnotationsChanged={() => void annotationsController.reload?.()}
                        onToggleTask={async (taskKey, nextSelected) => {
                          if (typeof api.updateExplorePlan !== "function") return;
                          setPlanBusy(true);
                          try {
                            const nextTasks = explorePlan.tasks.map((t) =>
                              t.key === taskKey ? { ...t, selected: nextSelected } : t,
                            );
                            const res = await api.updateExplorePlan(project.id, explorePlan.id, {
                              tasks: nextTasks,
                            });
                            setExplorePlan(res.plan);
                          } finally {
                            setPlanBusy(false);
                          }
                        }}
                        onUpdateQuestions={async (nextQuestions) => {
                          if (typeof api.updateExplorePlan !== "function") return;
                          const res = await api.updateExplorePlan(project.id, explorePlan.id, {
                            openQuestions: nextQuestions,
                          });
                          setExplorePlan(res.plan);
                        }}
                        onRevise={async (input) => {
                          if (typeof api.reviseExplorePlan !== "function") return;
                          setPlanBusy(true);
                          try {
                            const res = await api.reviseExplorePlan(
                              project.id,
                              explorePlan.id,
                              input,
                            );
                            setExplorePlan(res.plan);
                            void annotationsController.reload?.();
                          } finally {
                            setPlanBusy(false);
                          }
                        }}
                        onExpand={async () => {
                          if (typeof api.expandExplorePlan !== "function") return;
                          setPlanBusy(true);
                          try {
                            const res = await api.expandExplorePlan(project.id, explorePlan.id);
                            setExplorePlan(res.plan);
                            setExpandedPlanTickets(
                              res.tickets.map((t) => ({
                                id: t.id,
                                title: t.title,
                                roleLabel: t.roleLabel,
                                status: t.status,
                                updatedAt: t.updatedAt,
                              })),
                            );
                            notifyChanged();
                            await loadDetail();
                          } finally {
                            setPlanBusy(false);
                          }
                        }}
                        onSave={async () => {
                          if (typeof api.saveExplorePlan !== "function") return;
                          setPlanBusy(true);
                          try {
                            const res = await api.saveExplorePlan(project.id, explorePlan.id, {
                              promoteToWiki: true,
                            });
                            setExplorePlan(res.plan);
                          } finally {
                            setPlanBusy(false);
                          }
                        }}
                        onSkip={async () => {
                          if (typeof api.skipExplorePlanToDispatch !== "function") return;
                          setPlanBusy(true);
                          try {
                            const res = await api.skipExplorePlanToDispatch(
                              project.id,
                              explorePlan.id,
                            );
                            setExplorePlan(res.plan);
                          } finally {
                            setPlanBusy(false);
                          }
                        }}
                      />
                    </Suspense>
                  </div>
                ) : (
                  <>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0 space-y-1">
                        <h2 className="gs-report-h1">{currentItem.title}</h2>
                        <div className="flex flex-wrap items-center gap-2 text-[12px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                          {effectiveAssigneeDisplay?.kind === "member" ? (
                            <button
                              type="button"
                              onClick={() =>
                                currentItem.assigneeMemberId &&
                                openMemberInCol4(currentItem.assigneeMemberId)
                              }
                              className="border-0 bg-transparent p-0 text-[12px] text-[var(--muted-foreground,var(--gs-text-muted))] hover:text-[var(--foreground,var(--gs-text-strong))]"
                            >
                              <MemberMicroBadge
                                member={currentItem.assignee}
                                memberId={currentItem.assigneeMemberId}
                                isCurrentUser={effectiveAssigneeDisplay.isCurrentUser}
                              />
                            </button>
                          ) : effectiveAssigneeDisplay?.kind === "delegated_worker" ? (
                            <span
                              data-testid="work-detail-effective-assignee"
                              className="inline-flex min-w-0 items-center gap-1 text-[12px] text-[var(--muted-foreground,var(--gs-text-muted))]"
                            >
                              <StudioIcon name="cpu" size="xs" className="shrink-0 opacity-75" aria-hidden />
                              <span className="truncate">{effectiveAssigneeDisplay.displayName}</span>
                            </span>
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
                  </>
                )}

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
            ) : (
              /* Sub-tab 3: 执行过程 (Execution: multi-ticket switcher + live runtime + collapsible diff + filtered trace) */
              <div data-testid="work-detail-pane-execution" className="flex flex-col gap-5">
                {/* Multi-ticket switcher */}
                {traceTicketList.length > 0 ? (
                  <div className="flex flex-col gap-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div
                        data-testid="work-detail-ticket-switcher"
                        className="flex flex-wrap items-center gap-1"
                      >
                        {traceTicketList.map((ticket) => {
                          const isSel = ticket.id === activeTicketId;
                          const isRunning =
                            ticket.status === "running" || ticket.status === "starting";
                          const isFailed =
                            ticket.status === "failed" || ticket.status === "stopped";
                          return (
                            <button
                              key={ticket.id}
                              type="button"
                              data-testid={`work-detail-ticket-chip-${ticket.id}`}
                              data-active={isSel ? "true" : "false"}
                              onClick={() => setSelectedTicketId(ticket.id)}
                              className={`inline-flex h-[26px] max-w-[220px] items-center gap-1.5 rounded-[6px] border-0 px-2.5 text-[12px] transition-colors ${
                                isSel
                                  ? "bg-[var(--surface-selected,var(--gs-surface-hover))] font-medium text-[var(--foreground,var(--gs-text-strong))]"
                                  : "bg-transparent text-[var(--muted-foreground,var(--gs-text-muted))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
                              }`}
                            >
                              <StatusDot
                                tone={
                                  isRunning
                                    ? "accent"
                                    : ticket.status === "done" || ticket.status === "merged"
                                      ? "success"
                                      : isFailed
                                        ? "danger"
                                        : "neutral"
                                }
                                size={6}
                                pulse={isRunning}
                              />
                              <span className="truncate">{ticket.title}</span>
                              {getSessionPurposeLabel(ticket.sessionPurpose, {
                                roleLabel: ticket.roleLabel,
                              }) ? (
                                <span className="shrink-0 text-[11px] font-normal text-[var(--faint-foreground,var(--gs-text-subtle))]">
                                  {getSessionPurposeLabel(ticket.sessionPurpose, {
                                    roleLabel: ticket.roleLabel,
                                  })}
                                </span>
                              ) : null}
                            </button>
                          );
                        })}
                      </div>
                      <Button
                        variant="ghost"
                        size="sm"
                        leadingIcon="play"
                        disabled={busy || !detail?.item}
                        onClick={() => void handleDispatchTicket()}
                      >
                        派发新工单
                      </Button>
                    </div>

                    {activeTicket ? (
                      <section
                        data-testid="work-detail-active-ticket-card"
                        className="gs-ring-hairline flex flex-col gap-2.5 rounded-[10px] bg-[var(--muted-fill,var(--gs-surface-subtle))] p-3.5"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="min-w-0 flex-1 space-y-0.5">
                            <div className="truncate text-[13px] font-semibold text-[var(--foreground,var(--gs-text-strong))]">
                              {activeTicket.title}
                            </div>
                            <div className="truncate font-mono text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                              {getSessionPurposeLabel(activeTicket.sessionPurpose, {
                                roleLabel: activeTicket.roleLabel,
                              })
                                ? `${getSessionPurposeLabel(activeTicket.sessionPurpose, {
                                    roleLabel: activeTicket.roleLabel,
                                  })} · `
                                : ""}
                              {activeTicket.initiatorDisplayName
                                ? `发起：${activeTicket.initiatorDisplayName} · `
                                : ""}
                              {activeTicket.roleLabel}
                              {activeTicket.modelLabel ? ` · ${activeTicket.modelLabel}` : ""} ·{" "}
                              {getPureExecutionStateLabel(
                                activeTicket.status,
                                activeTicket.ticketStatus,
                              ).label}
                              {activeTicket.branchName ? ` · ${activeTicket.branchName}` : ""}
                              {activeTicket.mergeCommitSha
                                ? ` @ ${activeTicket.mergeCommitSha.slice(0, 7)}`
                                : ""}
                            </div>
                          </div>
                          <div className="flex shrink-0 items-center gap-1">
                            <Button
                              variant="ghost"
                              size="sm"
                              leadingIcon="terminal"
                              testId="work-detail-open-worker-session-btn"
                              onClick={() => openWorkerInCol4(activeTicket.id)}
                            >
                              查看会话
                            </Button>
                            <Button
                              variant="ghost"
                              size="sm"
                              leadingIcon="activity"
                              onClick={() => openTraceInCol4(activeTicket.id)}
                            >
                              轨迹
                            </Button>
                            {activeTicket.status === "failed" ||
                            activeTicket.status === "stopped" ||
                            activeTicket.phase === "waiting_auth_recovery" ||
                            activeTicket.phase === "waiting_auto_retry" ? (
                              <Button
                                variant="ghost"
                                size="sm"
                                leadingIcon="retry"
                                testId="work-detail-ticket-retry-btn"
                                disabled={busy}
                                onClick={() => void handleRetryTicket(activeTicket)}
                              >
                                重试
                              </Button>
                            ) : null}
                          </div>
                        </div>
                        <ExecutionTelemetryStrip
                          variant="full"
                          projectId={project.id}
                          ticketId={activeTicket.id}
                          telemetry={activeTicket.telemetry}
                          ticketStatus={activeTicket.ticketStatus}
                          jobStatus={activeTicket.status}
                          recoveryState={activeTicket.recoveryState}
                          retainedReason={activeTicket.retainedReason}
                          lastError={activeTicket.lastError}
                          errorCategory={activeTicket.errorCategory}
                          liveActivity={activeTicketJob?.liveActivity ?? null}
                          executorLabel={activeTicket.agentId || null}
                          modelLabel={activeTicket.modelLabel || null}
                          workspaceMode={activeTicket.workspaceMode}
                          startedAt={activeTicket.startedAt}
                          updatedAt={activeTicket.updatedAt}
                          finishedAt={activeTicket.finishedAt}
                          onRetryFallback={() => handleRetryTicket(activeTicket)}
                          onRecovered={() => {
                            notifyChanged();
                            void loadDetail();
                          }}
                        />
                        {activeTicketJob?.liveActivity ? (
                          <div className="text-[12px] text-[var(--muted-foreground,var(--gs-text-secondary))]">
                            {formatLiveActivityHeadline(activeTicketJob.liveActivity)}
                          </div>
                        ) : null}
                      </section>
                    ) : null}
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-[10px] bg-[var(--muted-fill,var(--gs-surface-subtle))]/55 px-4 py-3.5">
                    <div className="space-y-0.5">
                      <div className="text-[12px] font-medium text-[var(--foreground,var(--gs-text-strong))]">
                        暂无关联执行工单
                      </div>
                      <div className="text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                        派发执行工单后，实时会话、代码变更与协作轨迹会汇总到此。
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
                )}

                {/* Collapsible Code Changes & Diff Section */}
                {diffTaskId && reconciledDiffFiles.length > 0 ? (
                  <section className="gs-hairline-t space-y-3 pt-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => setDiffSectionOpen((v) => !v)}
                        className="inline-flex items-center gap-1.5 border-0 bg-transparent p-0 text-[13px] font-semibold text-[var(--foreground,var(--gs-text-strong))]"
                      >
                        <StudioIcon
                          name={diffSectionOpen ? "chevron-down" : "chevron-right"}
                          size="xs"
                          aria-hidden
                        />
                        <span>代码变更 · {reconciledDiffFiles.length} 个文件</span>
                        {!diffManifest?.unavailableReason &&
                        diffManifest?.totals &&
                        (diffManifest.totals.additions > 0 || diffManifest.totals.deletions > 0) ? (
                          <span className="font-mono text-[11px] font-normal tabular-nums">
                            <span className="text-[var(--success,var(--gs-success))]">
                              +{diffManifest.totals.additions}
                            </span>{" "}
                            <span className="text-[var(--destructive,var(--gs-danger))]">
                              -{diffManifest.totals.deletions}
                            </span>
                          </span>
                        ) : null}
                      </button>
                      <div className="hidden lg:inline-flex">
                        <Button
                          variant="ghost"
                          size="sm"
                          leadingIcon="panel-right-open"
                          disabled={Boolean(diffManifest?.unavailableReason)}
                          testId="work-detail-diff-open-dock"
                          onClick={() => {
                            const targetPath = selectedDiffPath ?? reconciledDiffFiles[0]!.path;
                            openDiffInCol4(targetPath, diffTaskId);
                          }}
                        >
                          在辅助面板对照变更
                        </Button>
                      </div>
                    </div>

                    {diffSectionOpen ? (
                      <>
                        <TaskReportChangedFilesList
                          files={reconciledDiffFiles}
                          activeFilePath={selectedDiffPath}
                          loading={loadingDiffFiles}
                          totals={diffManifest?.totals ?? null}
                          unavailableReason={diffManifest?.unavailableReason ?? null}
                          initialVisibleCount={5}
                          resetKey={`${itemId}:${diffTaskId}`}
                          onSelectFile={(file: TaskReportDiffFileSummary) => {
                            setSelectedDiffPath(file.path);
                            openDiffInCol4(file.path, diffTaskId);
                          }}
                        />

                        {selectedDiffPath ? (
                          <TaskReportFileDiffPanel
                            projectId={project.id}
                            taskId={diffTaskId}
                            filePath={selectedDiffPath}
                            files={reconciledDiffFiles}
                            onSelectFile={(file) => setSelectedDiffPath(file.path)}
                            onBackToReport={() => selectSubTab("report")}
                          />
                        ) : null}
                      </>
                    ) : null}
                  </section>
                ) : null}

                {/* Filtered Execution Trace Steps */}
                {(executionTrace?.steps.length ?? 0) > 0 || loadingTrace ? (
                  <section className="gs-hairline-t space-y-2 pt-4">
                    <div className="flex items-center justify-between">
                      <h2 className="text-[13px] font-semibold text-[var(--foreground,var(--gs-text-strong))]">
                        协作轨迹 ({executionTrace?.steps.length ?? 0})
                      </h2>
                      {activeTicketId ? (
                        <Button
                          variant="ghost"
                          size="sm"
                          leadingIcon="panel-right-open"
                          onClick={() => openTraceInCol4(activeTicketId)}
                        >
                          在辅助面板查看完整轨迹
                        </Button>
                      ) : null}
                    </div>
                    {loadingTrace && (executionTrace?.steps.length ?? 0) === 0 ? (
                      <div className="text-[12px] text-[var(--faint-foreground,var(--gs-text-subtle))]">
                        正在加载协作轨迹…
                      </div>
                    ) : (
                      <div className="divide-y divide-[var(--border,var(--gs-hairline))]">
                        {(executionTrace?.steps ?? []).slice(-30).map((step) => (
                          <div
                            key={step.id}
                            className="flex items-start justify-between gap-3 py-2 text-[12px]"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="truncate font-medium text-[var(--foreground,var(--gs-text-strong))]">
                                {step.title}
                              </div>
                              <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                                <span>{step.actorRole}</span>
                                {step.effectiveModelLabel ? (
                                  <>
                                    <span>·</span>
                                    <span>{step.effectiveModelLabel}</span>
                                  </>
                                ) : null}
                                <span>·</span>
                                <span>{step.status}</span>
                              </div>
                            </div>
                            <span className="shrink-0 font-mono text-[11px] tabular-nums text-[var(--faint-foreground,var(--gs-text-subtle))]">
                              {formatDateTimeWithSec(step.timestamp)}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </section>
                ) : null}

                {/* Related Bot Turns */}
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

                {/* Work item lifecycle events */}
                {(detail?.events?.length ?? 0) > 0 ? (
                  <section className="gs-hairline-t space-y-2 pt-4">
                    <h2 className="text-[13px] font-semibold text-[var(--foreground,var(--gs-text-strong))]">
                      流转日志 ({detail?.events?.length ?? 0})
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
                            <div
                              key={ev.id}
                              className="flex items-start justify-between gap-4 py-2.5 text-[12px]"
                            >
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
                                    <span>{getEventKindLabel(ev)}</span>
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
              </div>
            )}
            </div>
          </div>
          <Suspense fallback={null}>
            <LazyTaskDocMinimapOutline
              scrollContainerRef={docScrollRef}
              contentContainerRef={docContentRef}
              contentKey={docOutlineContentKey}
              enabled={true}
            />
          </Suspense>
        </div>
      )}
    </div>
  );
}

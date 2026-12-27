import { useEffect, useMemo, useRef, useState } from "react";
import type {
  ExplorePlan,
  OrgMessage,
  OrgMemberProposal,
  WorkItemDetail,
} from "@gamestudio/protocol";
import {
  api,
  type ArtifactRecord,
  type BlockerInboxItem,
  type DispatchMessage,
  type EvolutionProposal,
  type GateInboxItem,
  type TaskDetailResponse,
  type TaskReportRecord,
} from "../../../lib/api";
import { BLOCKER_CATEGORY_LABELS, GATE_TYPE_LABELS } from "../../../lib/format";
import { getOptionVerdictMeta } from "../../../lib/task-report-presentation";
import type {
  InboxContextTarget,
  TurnBasedInboxItem,
} from "../../../lib/v3/inbox-sections";
import { ArtifactPreview } from "../../ArtifactPreview";
import { StudioIcon } from "../../icons";
import { MarkdownContent } from "../../MarkdownContent";
import { RightDockUtilityCluster } from "../../right-dock";
import { IconActionButton } from "../../ui/IconActionButton";
import { StatusDot } from "../../ui/StatusDot";
import { Col2RestoreTrigger } from "../shell/Col2DomainHost";

interface DiscussionExcerpt {
  id: string;
  author: string;
  timestamp: number;
  bodyMd: string;
  isTrigger?: boolean;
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

function normalizeDisplayAuthor(name: string): string {
  return name.replace(/\(我\)/g, "（我）").trim();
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

function getSectionLabel(item: TurnBasedInboxItem): string {
  if (item.isRead) return `已读 · ${item.readActionLabel ?? "已阅"}`;
  if (item.section === "alerts") return item.isSnoozed ? "稍后 · 异常提醒" : "异常与失败提醒";
  return "待我拍板 / 确认";
}

const EVENT_KIND_LABELS: Record<string, string> = {
  ask: "发起拍板",
  answer: "已拍板",
  comment: "讨论",
  status: "状态变更",
  created: "创建任务",
  assign: "指派",
  claim: "认领",
  link: "关联上下文",
};

export interface InboxInlineDecisionPaneProps {
  item: TurnBasedInboxItem;
  error?: string | null;
  draft: string;
  onDraftChange: (next: string) => void;
  gateRecord?: GateInboxItem | null;
  blockerRecord?: BlockerInboxItem | null;
  evolutionRecord?: EvolutionProposal | null;
  memberProposalRecord?: OrgMemberProposal | null;
  producerMemberId?: string | null;
  onBack: () => void;
  onTriggerAction: (
    item: TurnBasedInboxItem,
    choice: string,
    label: string,
    explicitFreeText?: string,
  ) => void;
  onSnooze: (item: TurnBasedInboxItem) => void;
  onRestoreSnoozed: (itemId: string) => void;
  onMarkRead: (item: TurnBasedInboxItem, label?: string) => void;
  onMarkUnread?: (item: TurnBasedInboxItem) => void;
  onResolveBlocker?: (blockerId: string, resolutionNote: string) => Promise<void>;
  onOpenContext: (target: InboxContextTarget) => void;
  onOpenKnowledgeDoc: (projectId: string, docPath: string) => void;
  onOpenInTasks?: (projectId: string, workItemId: string | null, taskId: string | null) => void;
}

export function InboxInlineDecisionPane({
  item,
  error,
  draft,
  onDraftChange,
  gateRecord,
  blockerRecord,
  evolutionRecord,
  memberProposalRecord,
  producerMemberId,
  onBack,
  onTriggerAction,
  onSnooze,
  onRestoreSnoozed,
  onMarkRead,
  onMarkUnread,
  onResolveBlocker,
  onOpenContext,
  onOpenKnowledgeDoc,
  onOpenInTasks,
}: InboxInlineDecisionPaneProps) {
  const projectId = item.projectId ?? "";
  const isAlert = item.section === "alerts";
  const isNeedsMe = item.section === "needs_me" && !item.isRead;
  const isBlocker = item.sourceKind === "blocker";
  const options = item.options ?? [];

  const [selectedOptionIdx, setSelectedOptionIdx] = useState(0);
  const [blockerBusy, setBlockerBusy] = useState(false);
  const [workItemDetail, setWorkItemDetail] = useState<WorkItemDetail | null>(null);
  const [taskDetail, setTaskDetail] = useState<TaskDetailResponse | null>(null);
  const [linkedReport, setLinkedReport] = useState<TaskReportRecord | null>(null);
  const [linkedPlan, setLinkedPlan] = useState<ExplorePlan | null>(null);
  const [dispatchMessages, setDispatchMessages] = useState<DispatchMessage[]>([]);
  const [orgMessages, setOrgMessages] = useState<OrgMessage[]>([]);
  const [gateArtifacts, setGateArtifacts] = useState<ArtifactRecord[]>([]);
  const [loadingContext, setLoadingContext] = useState(false);

  const reqSeqRef = useRef(0);

  useEffect(() => {
    setSelectedOptionIdx(0);
    setWorkItemDetail(null);
    setTaskDetail(null);
    setLinkedReport(null);
    setLinkedPlan(null);
    setDispatchMessages([]);
    setOrgMessages([]);
    setGateArtifacts([]);

    const seq = ++reqSeqRef.current;
    let cancelled = false;
    const wiId = item.workItemId ?? (item.sourceKind === "work_item" ? item.rawEntityId : null);
    const taskId =
      item.taskId ??
      gateRecord?.taskId ??
      blockerRecord?.taskId ??
      evolutionRecord?.sourceJobId ??
      null;
    const dispatchMsgId =
      item.dispatchMessageId ??
      (item.sourceKind === "dispatch_decision" ? item.rawEntityId : null);
    const threadId = item.threadId ?? null;
    const artifactIds = gateRecord?.artifactIds ?? item.artifactIds ?? [];

    const hasAsyncWork = Boolean(
      (projectId && wiId) ||
        taskId ||
        (projectId && dispatchMsgId) ||
        (projectId && threadId && item.sourceKind === "org_message") ||
        artifactIds.length > 0,
    );
    if (!hasAsyncWork) {
      setLoadingContext(false);
      return;
    }

    setLoadingContext(true);

    const load = async () => {
      const [wiRes, taskRes, reportRes, dispRes, orgRes, artList] = await Promise.all([
        projectId && wiId && typeof api.getWorkItemDetail === "function"
          ? api.getWorkItemDetail(projectId, wiId).catch(() => null)
          : Promise.resolve(null),
        taskId && typeof api.getTaskDetail === "function"
          ? api.getTaskDetail(taskId).catch(() => null)
          : Promise.resolve(null),
        projectId && taskId && typeof api.getProjectTaskReport === "function"
          ? api.getProjectTaskReport(projectId, taskId).catch(() => null)
          : Promise.resolve(null),
        projectId && dispatchMsgId && typeof api.listDispatchMessages === "function"
          ? api
              .listDispatchMessages(projectId, { aroundMessageId: dispatchMsgId, limit: 8 })
              .catch(() => null)
          : Promise.resolve(null),
        projectId && threadId && item.sourceKind === "org_message" && typeof api.listOrgThreadMessages === "function"
          ? api.listOrgThreadMessages(projectId, threadId).catch(() => null)
          : Promise.resolve(null),
        artifactIds.length > 0 && typeof api.getArtifactMeta === "function"
          ? Promise.all(
              artifactIds.slice(0, 4).map((aid) =>
                api
                  .getArtifactMeta(aid)
                  .then((r) => r.artifact)
                  .catch(() => null),
              ),
            )
          : Promise.resolve([]),
      ]);

      if (cancelled || reqSeqRef.current !== seq) return;

      let resolvedReport = reportRes?.report ?? null;
      let resolvedPlan: ExplorePlan | null = null;
      let resolvedDispatchMsgs: DispatchMessage[] = dispRes?.messages ?? [];

      const planId =
        wiRes?.linkedExplorePlans?.[0]?.id ??
        resolvedReport?.explorePlanId ??
        null;
      const fallbackReportTaskId =
        !resolvedReport ? (wiRes?.linkedReports?.[0]?.taskId ?? null) : null;
      const fallbackDispatchId =
        resolvedDispatchMsgs.length === 0
          ? (wiRes?.item.needsYouPayload?.dispatchMessageId ?? null)
          : null;

      const [planRes, extraRepRes, extraDispRes] = await Promise.all([
        projectId && planId && typeof api.getExplorePlan === "function"
          ? api.getExplorePlan(projectId, planId).catch(() => null)
          : Promise.resolve(null),
        projectId && fallbackReportTaskId && typeof api.getProjectTaskReport === "function"
          ? api.getProjectTaskReport(projectId, fallbackReportTaskId).catch(() => null)
          : Promise.resolve(null),
        projectId && fallbackDispatchId && typeof api.listDispatchMessages === "function"
          ? api
              .listDispatchMessages(projectId, { aroundMessageId: fallbackDispatchId, limit: 8 })
              .catch(() => null)
          : Promise.resolve(null),
      ]);

      if (cancelled || reqSeqRef.current !== seq) return;
      if (planRes?.plan) resolvedPlan = planRes.plan;
      if (!resolvedReport && extraRepRes?.report) resolvedReport = extraRepRes.report;
      if (resolvedDispatchMsgs.length === 0 && extraDispRes?.messages?.length) {
        resolvedDispatchMsgs = extraDispRes.messages;
      }

      setWorkItemDetail(wiRes ?? null);
      setTaskDetail(taskRes ?? null);
      setLinkedReport(resolvedReport);
      setLinkedPlan(resolvedPlan);
      setDispatchMessages(resolvedDispatchMsgs);
      setOrgMessages(orgRes?.messages ?? []);
      setGateArtifacts(artList.filter((a): a is ArtifactRecord => Boolean(a)));
      setLoadingContext(false);
    };

    void load();
    return () => {
      cancelled = true;
    };
  }, [
    blockerRecord?.taskId,
    evolutionRecord?.sourceJobId,
    gateRecord?.artifactIds,
    gateRecord?.taskId,
    item.artifactIds,
    item.dispatchMessageId,
    item.id,
    item.rawEntityId,
    item.sourceKind,
    item.taskId,
    item.threadId,
    item.workItemId,
    projectId,
  ]);

  const effectiveWorkItem = workItemDetail?.item ?? null;
  const effectiveItemKey =
    normalizeWorkItemKey(item.itemKey) ||
    (effectiveWorkItem ? `WI-${effectiveWorkItem.number}` : null);
  const effectiveStage =
    item.stageLabel ||
    (gateRecord
      ? GATE_TYPE_LABELS[gateRecord.gateType]
      : blockerRecord
        ? BLOCKER_CATEGORY_LABELS[blockerRecord.category]
        : null);
  const effectiveAuthorRaw =
    item.authorName ||
    effectiveWorkItem?.assignee?.displayName ||
    effectiveWorkItem?.owner?.displayName ||
    (item.sourceKind === "dispatch_decision" ? "项目总管" : null);
  const effectiveAuthor = effectiveAuthorRaw
    ? normalizeDisplayAuthor(effectiveAuthorRaw)
    : null;

  const effectiveQuestion =
    item.question?.trim() ||
    effectiveWorkItem?.needsYouPayload?.question?.trim() ||
    "";

  const goalMarkdown =
    effectiveWorkItem?.descriptionMd?.trim() ||
    taskDetail?.task.description?.trim() ||
    memberProposalRecord?.purposeMd?.trim() ||
    evolutionRecord?.rationaleMd?.trim() ||
    item.bodyMd?.trim() ||
    "";

  const blockedOrErrorText =
    item.lastError?.trim() ||
    item.blockedReason?.trim() ||
    blockerRecord?.detailMd?.trim() ||
    effectiveWorkItem?.blockedReason?.trim() ||
    "";

  const conflictingFiles = item.conflictingFiles ?? [];

  const comparisonOptions = useMemo(() => {
    const researchOpts = linkedReport?.typedData?.research?.optionsComparison ?? [];
    if (researchOpts.length > 0) {
      return researchOpts.map((opt) => ({
        name: opt.option,
        verdictLabel: getOptionVerdictMeta(opt.verdict).label,
        summary: opt.pros.length > 0 ? `优势：${opt.pros.join("、")}` : opt.cons.length > 0 ? `注意：${opt.cons.join("、")}` : "",
        pros: opt.pros,
        cons: opt.cons,
      }));
    }
    return [];
  }, [linkedReport?.typedData?.research?.optionsComparison]);

  const planQuestions = useMemo(
    () => (linkedPlan?.openQuestions ?? []).filter((q) => q.question?.trim()),
    [linkedPlan?.openQuestions],
  );

  const recentExcerpts = useMemo<DiscussionExcerpt[]>(() => {
    if (dispatchMessages.length > 0) {
      const triggerId = item.dispatchMessageId ?? item.rawEntityId;
      return dispatchMessages.slice(-5).map((m) => ({
        id: m.id,
        author: normalizeDisplayAuthor(
          m.authorDisplayName?.trim() ||
            (m.role === "dispatcher" ? "项目总管" : m.role === "user" ? "制作人" : "系统"),
        ),
        timestamp: m.createdAt,
        bodyMd: m.contentMd,
        isTrigger: m.id === triggerId || m.kind === "decision_card",
      }));
    }
    if (orgMessages.length > 0) {
      return orgMessages.slice(-5).map((m) => ({
        id: m.id,
        author: normalizeDisplayAuthor(m.authorDisplayName?.trim() || "团队成员"),
        timestamp: m.createdAt,
        bodyMd: m.bodyMd,
        isTrigger: m.id === item.rawEntityId,
      }));
    }
    const wiEvents = (workItemDetail?.events ?? []).filter(
      (ev) => ev.bodyMd?.trim() && ev.kind !== "link",
    );
    if (wiEvents.length > 0) {
      return wiEvents.slice(-5).map((ev) => ({
        id: ev.id,
        author: normalizeDisplayAuthor(
          ev.actorDisplayName?.trim() || EVENT_KIND_LABELS[ev.kind] || "系统记录",
        ),
        timestamp: ev.createdAt,
        bodyMd: ev.bodyMd,
        isTrigger: ev.kind === "ask",
      }));
    }
    return [];
  }, [
    dispatchMessages,
    item.dispatchMessageId,
    item.rawEntityId,
    orgMessages,
    workItemDetail?.events,
  ]);

  const selectedOpt = options[selectedOptionIdx] ?? options[0] ?? {
    label: getDefaultPrimaryLabel(item),
    value: "confirm",
    tone: "primary" as const,
  };
  const quickSecondaryOpts = options
    .map((opt, idx) => ({ opt, idx }))
    .filter(({ idx }) => idx !== (options[selectedOptionIdx] ? selectedOptionIdx : 0));

  const supportsReply =
    item.sourceKind === "work_item" ||
    item.sourceKind === "dispatch_decision" ||
    item.sourceKind === "org_message" ||
    item.sourceKind === "org_proposal" ||
    item.sourceKind === "gate";

  const suggestedBlockerOpts = blockerRecord?.suggestedOptions ?? item.suggestedOptions ?? [];
  const effectiveTaskId =
    item.taskId ?? gateRecord?.taskId ?? blockerRecord?.taskId ?? null;
  const effectiveWorkItemId =
    item.workItemId ?? effectiveWorkItem?.id ?? null;

  const handleBlockerSubmit = async () => {
    if (!onResolveBlocker || !isBlocker) return;
    setBlockerBusy(true);
    try {
      await onResolveBlocker(item.rawEntityId, draft.trim());
    } finally {
      setBlockerBusy(false);
    }
  };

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
            onClick={onBack}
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
          <h1 className="min-w-0 truncate">{item.title}</h1>
        </div>

        <div className="gs-v2-inbox-header-right gap-1">
          {projectId && effectiveWorkItemId && onOpenInTasks ? (
            <button
              type="button"
              data-testid="inbox-decision-open-source-btn"
              onClick={() => onOpenInTasks(projectId, effectiveWorkItemId, effectiveTaskId)}
              className="gs-v2-ib-btn gs-v2-ib-btn-ghost-plain h-[28px] px-2 text-[12px]"
            >
              <span>在任务中打开</span>
              <StudioIcon name="arrow-up-right" size="xs" />
            </button>
          ) : (
            <IconActionButton
              icon="external-link"
              size="md"
              label="在辅助面板对照打开"
              tooltip="在辅助面板对照打开"
              testId="inbox-detail-open-dock-btn"
              onClick={() => onOpenContext(item.contextTarget)}
            />
          )}

          {item.isRead && onMarkUnread ? (
            <button
              type="button"
              data-testid="inbox-detail-mark-unread-btn"
              onClick={() => onMarkUnread(item)}
              className="gs-v2-ib-btn gs-v2-ib-btn-soft-pri h-[28px] px-2.5 text-[12px]"
            >
              <StudioIcon name="undo" size="xs" />
              <span>标为未读</span>
            </button>
          ) : isAlert ? (
            <button
              type="button"
              data-variant="primary"
              data-testid="inbox-detail-mark-read-btn"
              onClick={() => onMarkRead(item, "已知晓")}
              className="gs-v2-ib-btn gs-v2-ib-btn-pri h-[28px] px-3 text-[12px]"
            >
              <StudioIcon name="check" size="xs" />
              <span>已知晓</span>
            </button>
          ) : (
            <button
              type="button"
              data-testid="inbox-detail-mark-read-btn"
              onClick={() => onMarkRead(item, "已读")}
              className="gs-v2-ib-btn gs-v2-ib-btn-ghost-plain h-[28px] px-2 text-[12px]"
            >
              <StudioIcon name="check" size="xs" />
              <span>标为已读</span>
            </button>
          )}

          <div className="hidden lg:inline-flex items-center">
            <RightDockUtilityCluster showDivider />
          </div>
        </div>
      </header>

      <div className="gs-v2-inbox-scroll">
        <article
          data-testid="inbox-detail-canvas"
          data-selected-item-id={item.id}
          data-inline-view="decision"
          className="gs-v2-ib-detail gs-v2-ib-detail-wide"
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

          {/* 1. Rich Decision Context Metadata Strip */}
          <div
            data-testid="inbox-decision-context-meta"
            className="flex flex-wrap items-center justify-between gap-2 text-[11px] leading-[15px] text-[var(--muted-foreground)]"
          >
            <span className="inline-flex flex-wrap items-center gap-1.5">
              <StatusDot
                tone={item.isRead ? "neutral" : isAlert ? "danger" : "warning"}
                size={6}
              />
              <span>{getSectionLabel(item)}</span>
              <span aria-hidden="true" className="opacity-50">·</span>
              <span className="font-medium text-[var(--foreground)]">{item.projectName}</span>
              {effectiveItemKey || effectiveStage ? (
                <>
                  <span aria-hidden="true" className="opacity-50">·</span>
                  <span className="inline-flex items-center">
                    {effectiveItemKey ? (
                      <span className="font-mono tabular-nums">{effectiveItemKey}</span>
                    ) : null}
                    {effectiveStage ? (
                      <span>{effectiveItemKey ? `（${effectiveStage}）` : effectiveStage}</span>
                    ) : null}
                  </span>
                </>
              ) : null}
            </span>
            <span className="inline-flex flex-wrap items-center gap-1.5 tabular-nums">
              {[
                effectiveAuthor ? `发起：${effectiveAuthor}` : null,
                item.priority ? item.priority.toUpperCase() : null,
                item.timestamp > 0 ? formatRelativeClock(item.timestamp) : null,
              ]
                .filter(Boolean)
                .join(" · ")}
            </span>
          </div>

          {/* 2. Title & Compact Decision Question Banner */}
          <div data-testid="inbox-decision-question" className="space-y-2">
            <h2 className="m-0 text-[19px] font-semibold leading-[26px] text-[var(--foreground)]">
              {item.title}
            </h2>
            {effectiveQuestion || item.summary ? (
              <div className="rounded-[10px] bg-[var(--muted-fill)] px-3.5 py-2.5">
                <div className="mb-1 text-[11px] font-medium text-[var(--muted-foreground)]">
                  {isAlert ? "异常与触发说明" : "本次需要你拍板的问题"}
                </div>
                <MarkdownContent
                  content={effectiveQuestion || item.summary}
                  className="gs-report-dock-prose"
                  context={{
                    surface: "report",
                    projectId: projectId || null,
                    onOpenKnowledgeDoc: (p) => {
                      if (projectId) onOpenKnowledgeDoc(projectId, p);
                    },
                  }}
                />
              </div>
            ) : null}
          </div>

          {/* 3. Two-Column Split: Open Context Canvas (left) + Sticky Decision Controls (right) */}
          <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
            <div data-testid="inbox-decision-context-body" className="flex min-w-0 flex-col gap-3">
              {loadingContext ? (
                <div className="flex items-center gap-2 px-1 text-[12px] text-[var(--muted-foreground)]">
                  <StudioIcon name="loader" size="xs" spin />
                  <span>正在加载关联决策上下文…</span>
                </div>
              ) : null}

              {/* Blocking / Error / Merge Conflict Cause */}
              {blockedOrErrorText || conflictingFiles.length > 0 ? (
                <section
                  data-testid="inbox-decision-blocker-box"
                  className="gs-callout gs-callout-danger space-y-2 rounded-[10px] px-4 py-3"
                >
                  <div className="flex items-center gap-1.5 text-[12px] font-semibold text-[var(--destructive)]">
                    <StudioIcon name="alert-triangle" size="xs" />
                    <span>{isAlert ? "阻塞与报错详情" : "当前阻塞原因"}</span>
                  </div>
                  {blockedOrErrorText ? (
                    <p className="m-0 whitespace-pre-wrap text-[13px] leading-[20px] text-[var(--foreground)]">
                      {blockedOrErrorText}
                    </p>
                  ) : null}
                  {conflictingFiles.length > 0 ? (
                    <div className="space-y-1 pt-1">
                      <div className="text-[11px] text-[var(--muted-foreground)]">
                        冲突文件（{conflictingFiles.length}）
                      </div>
                      <ul className="m-0 space-y-0.5 pl-4 font-mono text-[12px] text-[var(--foreground)]">
                        {conflictingFiles.map((f) => (
                          <li key={f}>{f}</li>
                        ))}
                      </ul>
                    </div>
                  ) : null}
                </section>
              ) : null}

              {/* Task Goal / Rationale / Proposal Background */}
              {goalMarkdown && goalMarkdown !== (effectiveQuestion || item.summary) ? (
                <section
                  data-testid="inbox-decision-goal-box"
                  className={`space-y-2 ${blockedOrErrorText || conflictingFiles.length > 0 ? "pt-3 gs-hairline-t" : ""}`}
                >
                  <div className="text-[12px] font-semibold text-[var(--foreground)]">
                    {item.sourceKind === "evolution"
                      ? "提案依据与变更背景"
                      : item.sourceKind === "org_proposal"
                        ? "成员职责与引入背景"
                        : "关联任务目标与背景"}
                  </div>
                  <MarkdownContent
                    content={goalMarkdown}
                    className="gs-report-dock-prose"
                    context={{
                      surface: "report",
                      projectId: projectId || null,
                      onOpenKnowledgeDoc: (p) => {
                        if (projectId) onOpenKnowledgeDoc(projectId, p);
                      },
                    }}
                  />
                  {effectiveWorkItem?.doneMeans?.trim() ? (
                    <div className="pt-2 gs-hairline-t">
                      <div className="mb-1 text-[11px] font-medium text-[var(--muted-foreground)]">
                        预期验收标准
                      </div>
                      <p className="m-0 whitespace-pre-wrap text-[12px] leading-[18px] text-[var(--foreground)]">
                        {effectiveWorkItem.doneMeans}
                      </p>
                    </div>
                  ) : null}
                  {item.proposalMeta?.verificationStatus || evolutionRecord?.verificationStatus ? (
                    <div className="flex flex-wrap items-center gap-2 pt-2 gs-hairline-t text-[12px] text-[var(--muted-foreground)]">
                      <span>自动校验：</span>
                      <span className="font-medium text-[var(--foreground)]">
                        {(evolutionRecord?.verificationStatus ?? item.proposalMeta?.verificationStatus) === "passed"
                          ? "已通过"
                          : (evolutionRecord?.verificationStatus ?? item.proposalMeta?.verificationStatus) === "failed"
                            ? "未通过"
                            : "待验证"}
                      </span>
                      {evolutionRecord?.verificationLog || item.proposalMeta?.verificationLog ? (
                        <span className="truncate font-mono text-[11px]">
                          · {evolutionRecord?.verificationLog ?? item.proposalMeta?.verificationLog}
                        </span>
                      ) : null}
                    </div>
                  ) : null}
                </section>
              ) : null}

              {/* Linked Explore Plan / Research Options Comparison */}
              {linkedPlan || comparisonOptions.length > 0 ? (
                <section
                  data-testid="inbox-decision-plan-box"
                  className="space-y-2.5 pt-3 gs-hairline-t"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[12px] font-semibold text-[var(--foreground)]">
                      {linkedPlan ? `关联方案：${linkedPlan.title}` : "方案对比摘录"}
                    </span>
                    {linkedPlan ? (
                      <span className="font-mono text-[11px] text-[var(--muted-foreground)]">
                        修订 v{linkedPlan.revision}
                      </span>
                    ) : null}
                  </div>
                  {linkedPlan?.summary ? (
                    <MarkdownContent
                      content={linkedPlan.summary}
                      className="gs-report-dock-prose"
                      context={{
                        surface: "report",
                        projectId: projectId || null,
                        onOpenKnowledgeDoc: (p) => {
                          if (projectId) onOpenKnowledgeDoc(projectId, p);
                        },
                      }}
                    />
                  ) : null}
                  {comparisonOptions.length > 0 ? (
                    <div className="grid gap-2 sm:grid-cols-2">
                      {comparisonOptions.map((opt) => (
                        <div key={opt.name} className="gs-v2-ib-subcard space-y-1.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[13px] font-semibold text-[var(--foreground)]">
                              {opt.name}
                            </span>
                            <span className="text-[11px] text-[var(--muted-foreground)]">
                              {opt.verdictLabel}
                            </span>
                          </div>
                          {opt.summary ? (
                            <p className="m-0 text-[12px] leading-[18px] text-[var(--muted-foreground)]">
                              {opt.summary}
                            </p>
                          ) : null}
                        </div>
                      ))}
                    </div>
                  ) : null}
                  {planQuestions.length > 0 ? (
                    <div className="space-y-1.5 pt-2 gs-hairline-t">
                      <div className="text-[11px] font-medium text-[var(--muted-foreground)]">
                        方案中的待定取舍
                      </div>
                      {planQuestions.map((pq) => (
                        <div key={pq.id} className="text-[12px] leading-[18px] text-[var(--foreground)]">
                          <div className="font-medium">{pq.question}</div>
                          {pq.options.length > 0 ? (
                            <div className="mt-0.5 text-[var(--muted-foreground)]">
                              备选：{pq.options.join(" · ")}
                              {pq.recommendedOption ? ` · 推荐：${pq.recommendedOption}` : ""}
                            </div>
                          ) : null}
                        </div>
                      ))}
                    </div>
                  ) : null}
                </section>
              ) : null}

              {/* Linked Report Summary / Verification */}
              {linkedReport ? (
                <section
                  data-testid="inbox-decision-report-box"
                  className="space-y-2 pt-3 gs-hairline-t"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[12px] font-semibold text-[var(--foreground)]">
                      关联交付报告：{linkedReport.title}
                    </span>
                    {projectId ? (
                      <button
                        type="button"
                        onClick={() =>
                          onOpenContext({
                            kind: "task_report",
                            projectId,
                            taskId: linkedReport.taskId,
                            title: linkedReport.title,
                          })
                        }
                        className="gs-v2-ib-btn gs-v2-ib-btn-plain h-[24px] px-2 text-[11px]"
                      >
                        <span>对照全文</span>
                        <StudioIcon name="arrow-up-right" size="xs" />
                      </button>
                    ) : null}
                  </div>
                  {linkedReport.executiveSummary ? (
                    <MarkdownContent
                      content={linkedReport.executiveSummary}
                      className="gs-report-dock-prose"
                      context={{
                        surface: "report",
                        projectId: projectId || null,
                        onOpenKnowledgeDoc: (p) => {
                          if (projectId) onOpenKnowledgeDoc(projectId, p);
                        },
                      }}
                    />
                  ) : null}
                  {linkedReport.outcome?.verification ? (
                    <p className="m-0 pt-2 gs-hairline-t text-[12px] leading-[18px] text-[var(--muted-foreground)]">
                      验收证据：{linkedReport.outcome.verification}
                    </p>
                  ) : null}
                </section>
              ) : null}

              {/* Gate Artifacts Preview */}
              {gateArtifacts.length > 0 ? (
                <section className="space-y-2 pt-3 gs-hairline-t">
                  <div className="text-[12px] font-semibold text-[var(--foreground)]">
                    待验收预览画面（{gateArtifacts.length}）
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2">
                    {gateArtifacts.map((art) => (
                      <ArtifactPreview
                        key={art.id}
                        artifact={art}
                        galleryArtifacts={gateArtifacts}
                        gateId={gateRecord?.id}
                      />
                    ))}
                  </div>
                </section>
              ) : null}

              {/* Recent Triggering Messages / Work Item Events */}
              {recentExcerpts.length > 0 ? (
                <section
                  data-testid="inbox-decision-recent-messages"
                  className="space-y-2 pt-2.5 gs-hairline-t"
                >
                  <div className="text-[12px] font-semibold text-[var(--foreground)]">
                    近期关键讨论与触发消息
                  </div>
                  <div className="flex flex-col gap-1.5">
                    {recentExcerpts.map((msg) => (
                      <div
                        key={msg.id}
                        data-trigger={msg.isTrigger ? "true" : "false"}
                        className="gs-v2-ib-excerpt"
                      >
                        <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--muted-foreground)]">
                          <span className="font-medium text-[var(--foreground)]">
                            {msg.author}
                            {msg.isTrigger ? (
                              <span className="ml-1.5 font-normal text-[var(--brand)]">
                                · 触发本次拍板
                              </span>
                            ) : null}
                          </span>
                          {msg.timestamp > 0 ? (
                            <span className="tabular-nums">{formatRelativeClock(msg.timestamp)}</span>
                          ) : null}
                        </div>
                        <MarkdownContent
                          content={msg.bodyMd}
                          className="gs-report-dock-prose mt-1"
                          context={{
                            surface: "report",
                            projectId: projectId || null,
                            onOpenKnowledgeDoc: (p) => {
                              if (projectId) onOpenKnowledgeDoc(projectId, p);
                            },
                          }}
                        />
                      </div>
                    ))}
                  </div>
                </section>
              ) : null}
            </div>

            {/* 4. Sticky Right Column: Option Selection Cards, Submit Controls & References */}
            <div className="flex flex-col gap-3 lg:sticky lg:top-4">
              {isNeedsMe ? (
                <section
                  data-testid="inbox-decision-controls"
                  className="gs-v2-ib-detail-card flex flex-col gap-3"
                >
                  {options.length > 0 ? (
                    <div data-testid="inbox-decision-options-list" className="flex flex-col gap-2">
                      <div className="text-[12px] font-semibold text-[var(--foreground)]">
                        选择处理方案
                      </div>
                      {options.map((opt, idx) => {
                        const active = idx === (options[selectedOptionIdx] ? selectedOptionIdx : 0);
                        return (
                          <button
                            key={`${opt.value}-${idx}`}
                            type="button"
                            role="radio"
                            aria-checked={active}
                            data-testid={`inbox-decision-option-${idx}`}
                            data-active={active ? "true" : "false"}
                            onClick={() => setSelectedOptionIdx(idx)}
                            className="gs-v2-ib-option-card"
                          >
                            <span
                              aria-hidden="true"
                              className="gs-v2-ib-option-radio"
                              data-active={active ? "true" : "false"}
                            />
                            <span className="min-w-0 flex-1 text-left">
                              <span className="flex flex-wrap items-center gap-1.5 text-[13px] font-medium text-[var(--foreground)]">
                                <span>{opt.label}</span>
                                {opt.recommended ? (
                                  <span className="text-[11px] font-normal text-[var(--brand)]">
                                    推荐
                                  </span>
                                ) : null}
                              </span>
                              {opt.description ? (
                                <span className="mt-0.5 block text-[12px] leading-[18px] text-[var(--muted-foreground)]">
                                  {opt.description}
                                </span>
                              ) : null}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  ) : null}

                  {supportsReply ? (
                    <textarea
                      rows={2}
                      data-testid="inbox-detail-reply-input"
                      value={draft}
                      onChange={(ev) => onDraftChange(ev.target.value)}
                      placeholder="补充说明或拍板理由（可选）…"
                      className="gs-v2-ib-reply-textarea w-full"
                    />
                  ) : null}

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      data-variant="primary"
                      data-testid="inbox-detail-action-primary"
                      onClick={() =>
                        onTriggerAction(item, selectedOpt.value, selectedOpt.label)
                      }
                      className={`gs-v2-ib-btn h-[30px] flex-1 justify-center px-3 text-[12px] ${
                        selectedOpt.tone === "danger"
                          ? "gs-v2-ib-btn-danger"
                          : "gs-v2-ib-btn-pri"
                      }`}
                    >
                      {options.length >= 3 ? `提交：${selectedOpt.label}` : selectedOpt.label}
                    </button>

                    {options.length === 2
                      ? quickSecondaryOpts.map(({ opt, idx }, listIdx) => (
                          <button
                            key={`${opt.value}-${idx}`}
                            type="button"
                            data-testid={
                              listIdx === 0
                                ? "inbox-detail-action-secondary"
                                : `inbox-detail-action-${opt.value}`
                            }
                            onClick={() => onTriggerAction(item, opt.value, opt.label)}
                            className={`gs-v2-ib-btn h-[30px] px-3 text-[12px] ${
                              opt.tone === "danger"
                                ? "gs-v2-ib-btn-danger"
                                : "gs-v2-ib-btn-soft-pri"
                            }`}
                          >
                            {opt.label}
                          </button>
                        ))
                      : null}

                    <button
                      type="button"
                      data-testid="inbox-detail-snooze-btn"
                      onClick={() => onSnooze(item)}
                      className="gs-v2-ib-btn gs-v2-ib-btn-ghost-plain h-[30px] px-2.5 text-[12px]"
                    >
                      <StudioIcon name="clock" size="xs" />
                      <span>稍后</span>
                    </button>
                  </div>
                </section>
              ) : null}

              {isAlert && !item.isRead ? (
                <section
                  data-testid="inbox-decision-controls"
                  className="gs-v2-ib-detail-card flex flex-col gap-3"
                >
                  {isBlocker && onResolveBlocker ? (
                    <>
                      {suggestedBlockerOpts.length > 0 ? (
                        <div className="flex flex-wrap gap-1.5">
                          {suggestedBlockerOpts.map((opt) => (
                            <button
                              key={opt}
                              type="button"
                              onClick={() => onDraftChange(opt)}
                              className="gs-v2-ib-btn gs-v2-ib-btn-soft-pri h-[26px] px-2.5 text-[12px]"
                            >
                              建议：{opt}
                            </button>
                          ))}
                        </div>
                      ) : null}
                      <textarea
                        rows={2}
                        data-testid="inbox-detail-reply-input"
                        value={draft}
                        onChange={(ev) => onDraftChange(ev.target.value)}
                        placeholder="填写阻塞解决方案或给 AI 的下一步指示…"
                        className="gs-v2-ib-reply-textarea w-full"
                      />
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          data-variant="primary"
                          disabled={blockerBusy}
                          data-testid="inbox-blocker-resolve-btn"
                          onClick={() => void handleBlockerSubmit()}
                          className="gs-v2-ib-btn gs-v2-ib-btn-pri h-[28px] px-3 text-[12px]"
                        >
                          <StudioIcon name="check-circle" size="xs" />
                          <span>{blockerBusy ? "提交中…" : "标记解决"}</span>
                        </button>
                        <button
                          type="button"
                          data-testid="inbox-alert-ack-btn"
                          onClick={() => onMarkRead(item, "已知晓")}
                          className="gs-v2-ib-btn gs-v2-ib-btn-ghost-plain h-[28px] px-2.5 text-[12px]"
                        >
                          仅已知晓
                        </button>
                      </div>
                    </>
                  ) : (
                    <div className="flex flex-wrap items-center gap-2">
                      {item.isSnoozed ? (
                        <button
                          type="button"
                          data-variant="primary"
                          data-testid="inbox-detail-restore-btn"
                          onClick={() => onRestoreSnoozed(item.id)}
                          className="gs-v2-ib-btn gs-v2-ib-btn-pri h-[28px] px-3 text-[12px]"
                        >
                          恢复至待处理
                        </button>
                      ) : (
                        <button
                          type="button"
                          data-variant="primary"
                          data-testid="inbox-alert-ack-btn"
                          onClick={() => onMarkRead(item, "已知晓")}
                          className="gs-v2-ib-btn gs-v2-ib-btn-pri h-[28px] px-3 text-[12px]"
                        >
                          <StudioIcon name="check" size="xs" />
                          <span>已知晓</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onOpenContext(item.contextTarget)}
                        className="gs-v2-ib-btn gs-v2-ib-btn-ghost-plain h-[28px] px-2.5 text-[12px]"
                      >
                        <StudioIcon name="external-link" size="xs" />
                        <span>打开排障上下文</span>
                      </button>
                    </div>
                  )}
                  {producerMemberId ? null : null}
                </section>
              ) : null}

              {/* Reference Links (open in RightDock per C4) */}
              <div
                data-testid="inbox-detail-references"
                className="flex flex-wrap items-center gap-1.5 px-1"
              >
                <span className="mr-0.5 text-[11px] text-[var(--muted-foreground)]">关联引用</span>
                <button
                  type="button"
                  data-testid="inbox-detail-ref-context"
                  onClick={() => onOpenContext(item.contextTarget)}
                  className="gs-v2-ib-btn gs-v2-ib-btn-ghost-plain h-[26px] px-2 text-[12px]"
                >
                  <StudioIcon name="external-link" size="xs" />
                  <span>
                    {item.contextTarget.kind === "work_item"
                      ? "在辅助面板查看工单"
                      : item.contextTarget.kind === "worker_session"
                        ? "打开执行会话"
                        : item.contextTarget.kind === "org_thread"
                          ? "打开原讨论串"
                          : "打开关联上下文"}
                  </span>
                </button>
                {item.diffTarget ? (
                  <button
                    type="button"
                    data-testid="inbox-detail-ref-diff"
                    onClick={() => onOpenContext(item.diffTarget!)}
                    className="gs-v2-ib-btn gs-v2-ib-btn-ghost-plain h-[26px] px-2 text-[12px]"
                  >
                    <StudioIcon name="file-diff" size="xs" />
                    <span>代码 Diff</span>
                  </button>
                ) : null}
                {item.previewTarget ? (
                  <button
                    type="button"
                    data-testid="inbox-detail-ref-preview"
                    onClick={() => onOpenContext(item.previewTarget!)}
                    className="gs-v2-ib-btn gs-v2-ib-btn-ghost-plain h-[26px] px-2 text-[12px]"
                  >
                    <StudioIcon name="gamepad" size="xs" />
                    <span>伴随预览</span>
                  </button>
                ) : null}
              </div>
            </div>
          </div>
        </article>
      </div>
    </div>
  );
}

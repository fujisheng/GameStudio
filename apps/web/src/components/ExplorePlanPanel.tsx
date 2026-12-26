import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  isExplorePlanConverted,
  type ChatQuote,
  type ExploreOpenQuestion,
  type ExplorePlan,
  type IntentLane,
} from "@gamestudio/protocol";
import {
  buildExplorePlanQuote,
  isEditableEventTarget,
  shouldIgnoreCardSelectClick,
} from "../lib/chat-quotes-ui";
import {
  findQuoteRangeInContainer,
  findSectionElement,
} from "../lib/report-annotation-dom";
import {
  ANNOTATION_KIND_META,
  TICKET_STATUS_SHORT_LABEL,
} from "../lib/report-annotations-ui";
import { sanitizeReportMarkdown } from "../lib/task-report-presentation";
import { useTargetReportAnnotations } from "../lib/use-target-report-annotations";
import { StudioIcon } from "./icons";
import { MarkdownContent } from "./MarkdownContent";
import { ReportInlineAnnotationLayer } from "./ReportInlineAnnotationLayer";
import {
  copyTextSafely,
  QuoteContextMenu,
  useQuoteContextMenu,
} from "./quotes";

export interface ExplorePlanExpandedTicketSummary {
  id: string;
  title: string;
  roleLabel: string;
  status: string;
  updatedAt: number;
}

export interface ExplorePlanPanelProps {
  plan: ExplorePlan;
  projectId?: string;
  layout?: "drawer" | "fullpage";
  busy?: boolean;
  refreshTrigger?: number;
  expandedTickets?: ExplorePlanExpandedTicketSummary[];
  onToggleTask: (taskKey: string, nextSelected: boolean) => void;
  onExpand: () => void;
  onSave: () => void;
  onSkip: () => void;
  onRevise?: (input: {
    annotationIds?: string[];
    questionAnswers?: Array<{ questionId: string; answer: string }>;
    producerNote?: string;
  }) => Promise<void> | void;
  onUpdateQuestions?: (nextQuestions: ExploreOpenQuestion[]) => Promise<void> | void;
  onOpenFullPage?: () => void;
  onOpenTicket?: (ticketId: string) => void;
  onViewTaskReports?: () => void;
  hasTaskReports?: boolean;
  onQuoteToChat?: (quote: ChatQuote) => void;
  onAnnotationsChanged?: () => void;
  onOpenKnowledgeDoc?: (path: string) => void;
}

const LANE_LABEL_MAP: Readonly<Record<IntentLane, string>> = {
  L1_fast: "直通快车道",
  L2_optimistic: "默认假设轨道",
  L3_tech_explore: "方案探索轨道",
  L3_visual_anchor: "视觉锚点轨道",
};

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function formatRevisionTime(ts: number): string {
  try {
    const d = new Date(ts);
    if (Number.isNaN(d.getTime())) return "";
    return `${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  } catch {
    return "";
  }
}

export function ExplorePlanPanel({
  plan,
  projectId,
  layout = "drawer",
  busy = false,
  refreshTrigger = 0,
  expandedTickets = [],
  onToggleTask,
  onExpand,
  onSave,
  onSkip,
  onRevise,
  onUpdateQuestions,
  onOpenFullPage,
  onOpenTicket,
  onViewTaskReports,
  hasTaskReports = false,
  onQuoteToChat,
  onAnnotationsChanged,
  onOpenKnowledgeDoc,
}: ExplorePlanPanelProps) {
  const isConverted = isExplorePlanConverted(plan);
  const isRevising = !isConverted && Boolean(plan.revising);
  const selectedCount = plan.tasks.filter((t) => t.selected !== false).length;
  const contentContainerRef = useRef<HTMLDivElement | null>(null);
  const revisionBarRef = useRef<HTMLDivElement | null>(null);

  const [historyOpen, setHistoryOpen] = useState(false);
  const [resolvedOpen, setResolvedOpen] = useState(false);
  const [hoveredAnnotationId, setHoveredAnnotationId] = useState<string | null>(null);
  const [flashedAnnotationId, setFlashedAnnotationId] = useState<string | null>(null);
  const [revisionNote, setRevisionNote] = useState("");
  const [submittingRevision, setSubmittingRevision] = useState(false);
  const [draftAnswers, setDraftAnswers] = useState<Record<string, string>>({});

  useEffect(() => {
    setDraftAnswers({});
    setRevisionNote("");
  }, [plan.id]);

  const annotationTarget = useMemo(
    () =>
      projectId
        ? {
            targetKind: "explore_plan" as const,
            targetKey: plan.id,
            targetTitle: plan.title,
            sourceTaskId: null,
          }
        : null,
    [projectId, plan.id, plan.title],
  );

  const annotationsController = useTargetReportAnnotations({
    projectId: projectId ?? "",
    target: annotationTarget,
    refreshTrigger: refreshTrigger + plan.revision * 1000,
    onCountsChanged: onAnnotationsChanged,
  });

  const openAnnotations = useMemo(
    () => annotationsController.annotations.filter((a) => a.status === "open"),
    [annotationsController.annotations],
  );
  const resolvedAnnotations = useMemo(
    () => annotationsController.annotations.filter((a) => a.status !== "open"),
    [annotationsController.annotations],
  );

  const pendingAnswerEntries = useMemo(() => {
    return Object.entries(draftAnswers)
      .map(([questionId, answer]) => ({ questionId, answer: answer.trim() }))
      .filter((item) => item.answer.length > 0);
  }, [draftAnswers]);

  const canSubmitRevision =
    !isConverted &&
    !isRevising &&
    !busy &&
    !submittingRevision &&
    Boolean(onRevise) &&
    (openAnnotations.length > 0 ||
      pendingAnswerEntries.length > 0 ||
      revisionNote.trim().length > 0);

  const {
    selectedCardId,
    setSelectedCardId,
    contextMenu,
    openContextMenu,
    closeContextMenu,
  } = useQuoteContextMenu();
  const planSelected = selectedCardId === plan.id;

  const locateAnnotation = useCallback((annotationId: string) => {
    const ann = annotationsController.annotations.find((a) => a.id === annotationId);
    const container = contentContainerRef.current;
    if (!ann || !container) return;
    setFlashedAnnotationId(annotationId);
    setTimeout(() => {
      setFlashedAnnotationId((cur) => (cur === annotationId ? null : cur));
    }, 1800);
    const range = findQuoteRangeInContainer(container, ann.anchor);
    if (range) {
      const targetEl =
        range.startContainer instanceof Element
          ? range.startContainer
          : range.startContainer.parentElement;
      targetEl?.scrollIntoView({ behavior: "smooth", block: "center" });
      return;
    }
    const sectionEl = findSectionElement(container, ann.anchor.sectionKey);
    sectionEl?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [annotationsController.annotations]);

  const handleSelectQuestionOption = useCallback(
    (question: ExploreOpenQuestion, optionLabel: string) => {
      if (isConverted || isRevising || busy) return;
      setDraftAnswers((prev) => ({ ...prev, [question.id]: optionLabel }));
      if (onUpdateQuestions) {
        const nextQuestions = plan.openQuestions.map((q) =>
          q.id === question.id
            ? { ...q, selectedOption: optionLabel, resolved: true }
            : q,
        );
        void onUpdateQuestions(nextQuestions);
      }
    },
    [busy, isConverted, isRevising, onUpdateQuestions, plan.openQuestions],
  );

  const handleSubmitRevision = useCallback(async () => {
    if (!onRevise || !canSubmitRevision) return;
    setSubmittingRevision(true);
    try {
      await onRevise({
        annotationIds: openAnnotations.map((a) => a.id),
        questionAnswers: pendingAnswerEntries,
        producerNote: revisionNote.trim() || undefined,
      });
      setRevisionNote("");
      setDraftAnswers({});
      await annotationsController.reload();
    } finally {
      setSubmittingRevision(false);
    }
  }, [
    annotationsController,
    canSubmitRevision,
    onRevise,
    openAnnotations,
    pendingAnswerEntries,
    revisionNote,
  ]);

  const proposalContent = plan.proposalMd?.trim() || "";
  const showLatestNote =
    Boolean(plan.latestExplorerNote?.trim()) &&
    plan.latestExplorerNote.trim() !== proposalContent.trim();
  const convertedTicketCount = Math.max(
    expandedTickets.length,
    plan.expandedTicketIds.length,
  );

  return (
    <div
      data-testid="explore-plan-panel"
      data-layout={layout}
      data-converted={isConverted ? "true" : "false"}
      className={`gs-stack-section min-w-0 ${
        layout === "fullpage" ? "mx-auto w-full max-w-[760px] pb-10" : ""
      }`}
    >
      {/* 顶栏：创意报告标识、版本、状态与快捷动作 */}
      <section
        data-card-selected={planSelected ? "true" : "false"}
        onClick={(e) => {
          if (shouldIgnoreCardSelectClick(e)) return;
          setSelectedCardId(plan.id);
        }}
        onContextMenu={(e) => {
          if (isEditableEventTarget(e.target)) return;
          const sel = typeof window !== "undefined" ? window.getSelection() : null;
          if (sel && !sel.isCollapsed && sel.toString().trim().length >= 2) {
            return;
          }
          e.preventDefault();
          e.stopPropagation();
          const summaryText = [plan.title, plan.summary, ...plan.goals]
            .filter(Boolean)
            .join("\n");
          openContextMenu(
            e.clientX,
            e.clientY,
            [
              ...(onQuoteToChat
                ? [
                    {
                      id: "quote",
                      label: "引用此创意报告",
                      icon: "quote" as const,
                      onSelect: () => onQuoteToChat(buildExplorePlanQuote(plan)),
                    },
                  ]
                : []),
              {
                id: "copy",
                label: "复制报告摘要",
                icon: "copy" as const,
                onSelect: () => void copyTextSafely(summaryText),
              },
            ],
            { cardId: plan.id, headerLabel: `创意报告 · ${plan.title}` },
          );
        }}
        className={`gs-doc-surface gs-quote-card-selectable space-y-2.5 rounded-xl border border-transparent p-2 -m-2 ${
          planSelected ? "gs-quote-card-selected" : ""
        }`}
      >
        <div className="space-y-2.5 min-w-0">
          {/* 第 1 行：标题 + fullpage 右侧极简操作 */}
          <div className="flex items-start justify-between gap-3 min-w-0">
            <h1
              className={`min-w-0 flex-1 break-words text-[var(--foreground,var(--gs-text-strong))] ${
                layout === "fullpage"
                  ? "gs-report-h1"
                  : "text-[16px] leading-[22px] font-semibold tracking-[-0.015em]"
              }`}
            >
              {plan.title}
            </h1>
            {layout === "fullpage" && plan.revisions.length > 0 && !(hasTaskReports && onViewTaskReports) && (
              <button
                type="button"
                data-testid="creative-report-history-toggle"
                onClick={() => setHistoryOpen((v) => !v)}
                className="gs-btn-ghost inline-flex h-[28px] shrink-0 items-center gap-1 rounded-[7px] border-0 px-2 text-[12px] font-medium"
              >
                <StudioIcon name="clock" size="xs" />
                <span className="tabular-nums">修订 {plan.revisions.length}</span>
              </button>
            )}
          </div>

          {/* 第 2 行：单行安静元数据点线（取代多行徽章堆叠） */}
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px] text-[var(--muted-foreground,var(--gs-text-muted))] min-w-0">
            <span className="inline-flex items-center gap-1.5">
              <span
                aria-hidden="true"
                className={`inline-block h-[6px] w-[6px] rounded-full ${
                  isRevising
                    ? "bg-[var(--success,var(--gs-success))] gs-dot-breathe"
                    : isConverted
                      ? "bg-[var(--muted-foreground,var(--gs-text-muted))]"
                      : plan.status === "ready"
                        ? "bg-[var(--brand,var(--gs-accent))]"
                        : "bg-[var(--faint-foreground,var(--gs-text-subtle))]"
                }`}
              />
              <span className="text-[var(--foreground,var(--gs-text-secondary))]">
                {isRevising
                  ? "正在修订中"
                  : isConverted
                    ? "已定稿转工单"
                    : plan.status === "ready"
                      ? "待审阅"
                      : plan.status === "saved"
                        ? "已保存"
                        : "构思中"}
              </span>
            </span>
            <span aria-hidden="true" className="text-[var(--faint-foreground,var(--gs-text-subtle))]">·</span>
            <span className="font-mono tabular-nums">v{plan.revision}</span>
            <span aria-hidden="true" className="text-[var(--faint-foreground,var(--gs-text-subtle))]">·</span>
            <span>{LANE_LABEL_MAP[plan.lane]}</span>
          </div>

          {/* 第 3 行：简介 */}
          {plan.summary.trim() && (
            <p className="text-[14px] leading-[1.7] text-[var(--muted-foreground,var(--gs-text-secondary))] break-words">
              {plan.summary}
            </p>
          )}

          {/* 第 4 行：安静无框操作链接 */}
          {(layout !== "fullpage" || (hasTaskReports && onViewTaskReports)) &&
            (plan.revisions.length > 0 ||
              (layout === "drawer" && onOpenFullPage) ||
              (hasTaskReports && onViewTaskReports)) && (
              <div className="flex flex-wrap items-center gap-1 pt-0.5">
                {plan.revisions.length > 0 && (
                  <button
                    type="button"
                    data-testid="creative-report-history-toggle"
                    onClick={() => setHistoryOpen((v) => !v)}
                    className="gs-btn-ghost inline-flex h-[28px] items-center gap-1 rounded-[7px] border-0 px-2 text-[12px] font-medium"
                  >
                    <StudioIcon name="clock" size="xs" />
                    <span className="tabular-nums">修订 {plan.revisions.length}</span>
                  </button>
                )}
                {layout === "drawer" && onOpenFullPage && (
                  <button
                    type="button"
                    data-testid="creative-report-open-fullpage-btn"
                    onClick={onOpenFullPage}
                    className="gs-btn-ghost inline-flex h-[28px] items-center gap-1 rounded-[7px] border-0 px-2 text-[12px] font-medium"
                  >
                    <span className="hidden lg:inline">宽屏批注</span>
                    <span className="lg:hidden">独立页查看</span>
                    <StudioIcon name="arrow-up-right" size="xs" />
                  </button>
                )}
                {hasTaskReports && onViewTaskReports && (
                  <button
                    type="button"
                    onClick={onViewTaskReports}
                    className="gs-btn-ghost inline-flex h-[28px] shrink-0 items-center rounded-[7px] border-0 px-2 text-[12px] font-medium"
                  >
                    查看任务报告
                  </button>
                )}
              </div>
            )}
        </div>

        {/* 修订版本时间线（按需折叠，细线去框） */}
        {historyOpen && plan.revisions.length > 0 && (
          <div
            data-testid="creative-report-revision-history"
            className="border-t border-b border-[var(--border,var(--gs-border))] py-2.5 space-y-1.5 text-[12px]"
          >
            {[...plan.revisions].reverse().map((rev) => (
              <div
                key={`${rev.revision}-${rev.createdAt}`}
                className="flex flex-wrap items-baseline justify-between gap-2 border-b border-[var(--border,var(--gs-hairline))] last:border-b-0 pb-1.5 last:pb-0"
              >
                <div className="min-w-0 flex-1">
                  <span className="font-mono font-semibold text-[var(--gs-text)] mr-1.5">
                    v{rev.revision}
                  </span>
                  <span className="gs-text-secondary">{rev.summary}</span>
                  {rev.addressedAnnotationIds.length > 0 && (
                    <span className="ml-2 font-mono text-[11px] gs-text-muted tabular-nums">
                      吸纳 {rev.addressedAnnotationIds.length} 条批注
                    </span>
                  )}
                </div>
                <span className="font-mono text-[11px] gs-text-muted tabular-nums shrink-0">
                  {formatRevisionTime(rev.createdAt)}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* 已定稿锁定横幅：彻底隐藏转工单入口并展示关联工单（左细线去框） */}
      {isConverted && (
        <section
          data-testid="explore-plan-converted-banner"
          className="border-t border-[var(--border,var(--gs-hairline))] pt-2.5 space-y-2 py-1"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-[var(--gs-text-strong)]">
              <StudioIcon name="check-circle" size="sm" tone="muted" />
              <span>
                已定稿并转为 {convertedTicketCount} 个执行工单（不可重复转换）
              </span>
            </div>
            {plan.expandedAt && (
              <span className="font-mono text-[11px] gs-text-muted tabular-nums">
                {formatRevisionTime(plan.expandedAt)}
              </span>
            )}
          </div>
          {(expandedTickets.length > 0 || plan.expandedTicketIds.length > 0) && (
            <div className="flex flex-col divide-y divide-[var(--border,var(--gs-hairline))]">
              {expandedTickets.length > 0
                ? expandedTickets.map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      data-testid={`creative-report-linked-ticket-${t.id}`}
                      onClick={() => onOpenTicket?.(t.id)}
                      className="flex h-[32px] w-full items-center justify-between gap-2 rounded-[6px] border-0 bg-transparent px-2 text-left text-[12px] hover:bg-[var(--surface-hover,var(--gs-surface-hover))] transition"
                    >
                      <div className="min-w-0 flex-1 flex items-center gap-2">
                        <span className="truncate font-medium text-[var(--gs-text)]">
                          {t.title}
                        </span>
                        <span className="shrink-0 font-mono text-[11px] gs-text-muted">
                          {t.roleLabel}
                        </span>
                      </div>
                      <span className="shrink-0 text-[11px] gs-text-muted">
                        {TICKET_STATUS_SHORT_LABEL[t.status] ?? t.status}
                      </span>
                    </button>
                  ))
                : plan.expandedTicketIds.map((tid) => (
                    <button
                      key={tid}
                      type="button"
                      data-testid={`creative-report-linked-ticket-${tid}`}
                      onClick={() => onOpenTicket?.(tid)}
                      className="inline-flex h-[28px] w-fit items-center gap-1.5 rounded-[6px] border-0 bg-transparent px-2 text-[12px] font-mono text-[var(--gs-text)] hover:bg-[var(--surface-hover,var(--gs-surface-hover))] transition"
                    >
                      <span>{tid}</span>
                      <StudioIcon name="arrow-up-right" size="xs" tone="muted" />
                    </button>
                  ))}
            </div>
          )}
        </section>
      )}

      {/* 修订进行中安静提示 */}
      {isRevising && (
        <div
          data-testid="creative-report-revising-banner"
          className="rounded-[8px] bg-[var(--muted-fill,var(--gs-surface-subtle))] px-3 py-2 flex items-center gap-2 text-[13px] text-[var(--gs-text-secondary)]"
        >
          <span className="inline-block h-[6px] w-[6px] shrink-0 rounded-full bg-[var(--success,var(--gs-success))] gs-dot-breathe" />
          <span>
            正在结合你的批注打磨第 v{plan.revision + 1} 版创意报告，完成后将原地刷新…
          </span>
        </div>
      )}

      {/* 可划词批注正文容器 */}
      <div
        ref={contentContainerRef}
        className="gs-report-annotation-scope relative space-y-5 min-w-0"
      >
        {projectId && (
          <ReportInlineAnnotationLayer
            containerRef={contentContainerRef}
            active={Boolean(projectId)}
            readOnly={isConverted}
            controller={annotationsController}
            hoveredAnnotationId={hoveredAnnotationId}
            flashedAnnotationId={flashedAnnotationId}
            onHoverAnnotation={setHoveredAnnotationId}
            onRequestConvertInDrawer={
              !isConverted
                ? () => {
                    revisionBarRef.current?.scrollIntoView({
                      behavior: "smooth",
                      block: "nearest",
                    });
                  }
                : undefined
            }
            convertActionLabel="定位修订栏"
          />
        )}

        {projectId && !isConverted && openAnnotations.length === 0 && (
          <p className="text-[11px] gs-text-muted">
            划选正文任意文字可添加批注，完成后点击下方「提交批注并更新报告」即可原地迭代。
          </p>
        )}

        {/* 本轮修订说明 */}
        {showLatestNote && (
          <section
            data-annotation-section-key="latestNote"
            data-annotation-section-label="本轮修订说明"
            className="border-t border-[var(--border,var(--gs-hairline))] pt-2.5 py-1 space-y-1"
          >
            <div className="gs-section-label">本轮修订说明</div>
            <p className="text-[13px] leading-[1.65] gs-text-secondary whitespace-pre-wrap">
              {plan.latestExplorerNote}
            </p>
          </section>
        )}

        {/* 创意构想与方案说明（富文本 Markdown） */}
        {proposalContent && (
          <section
            data-testid="creative-report-proposal"
            data-annotation-section-key="proposal"
            data-annotation-section-label="创意构想"
            className="gs-doc-section space-y-2.5 min-w-0"
          >
            <h2 className="gs-report-h2">创意构想与方案说明</h2>
            <div className="gs-selectable min-w-0">
              <MarkdownContent
                content={sanitizeReportMarkdown(proposalContent, plan.title)}
                className={layout === "fullpage" ? "gs-report-prose" : "gs-report-dock-prose"}
                context={{ surface: "report", projectId, onOpenKnowledgeDoc }}
              />
            </div>
          </section>
        )}

        {/* 待确认决策（问题内嵌到报告，细线去框） */}
        {plan.openQuestions.length > 0 && (
          <section
            data-testid="creative-report-open-questions"
            data-annotation-section-key="openQuestions"
            data-annotation-section-label="待确认决策"
            className="gs-doc-section space-y-2.5"
          >
            <div className="gs-section-label">
              {(() => {
                const unresolvedCount = plan.openQuestions.filter(
                  (q) => !q.resolved,
                ).length;
                return unresolvedCount === 0
                  ? `待确认决策（${plan.openQuestions.length}/${plan.openQuestions.length} 已确认）`
                  : `待确认决策（${unresolvedCount}/${plan.openQuestions.length} 待定）`;
              })()}
            </div>
            <div className="divide-y divide-[var(--border,var(--gs-hairline))]">
              {plan.openQuestions.map((q, idx) => {
                const currentAnswer =
                  draftAnswers[q.id] ?? q.selectedOption ?? null;
                return (
                  <div
                    key={q.id}
                    data-testid={`creative-report-question-${q.id}`}
                    className="py-2.5 first:pt-1 last:pb-1 space-y-2"
                  >
                    <div className="flex items-start justify-between gap-2 text-[13px] text-[var(--gs-text)] leading-[1.6]">
                      <span className="font-medium">
                        {idx + 1}. {q.question}
                      </span>
                      {q.resolved && (
                        <span className="shrink-0 text-[11px] text-[var(--success,var(--gs-success))]">
                          已确认
                        </span>
                      )}
                    </div>
                    {q.options.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {q.options.map((opt) => {
                          const picked = currentAnswer === opt;
                          const isRec =
                            q.recommendedOption === opt || /推荐|★/.test(opt);
                          return (
                            <button
                              key={opt}
                              type="button"
                              disabled={isConverted || isRevising || busy}
                              data-active={picked ? "true" : "false"}
                              onClick={() => handleSelectQuestionOption(q, opt)}
                              className={`${
                                picked
                                  ? "border-0 bg-[var(--surface-selected,var(--brand-soft))] font-semibold text-[var(--foreground,var(--gs-text-strong))]"
                                  : "gs-btn-ghost border-0 bg-[var(--muted-fill,var(--gs-surface-subtle))] font-medium text-[var(--muted-foreground,var(--gs-text-muted))]"
                              } inline-flex h-[28px] items-center rounded-[7px] px-2.5 text-[12px] disabled:opacity-85 transition`}
                            >
                              <span>{opt}</span>
                              {!picked && isRec && !/推荐|★/.test(opt) && (
                                <span className="ml-1 text-[11px] gs-text-muted">
                                  推荐
                                </span>
                              )}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {plan.goals.length > 0 && (
          <section
            data-annotation-section-key="goals"
            data-annotation-section-label="核心目标"
            className="gs-doc-section pt-4 space-y-2"
          >
            <div className="gs-section-label">核心目标（Goals）</div>
            <ul className="list-disc pl-4 space-y-1.5 text-[13px] leading-[1.68] text-[var(--gs-text)]">
              {plan.goals.map((g, idx) => (
                <li key={idx}>{g}</li>
              ))}
            </ul>
          </section>
        )}

        {plan.nonGoals.length > 0 && (
          <section
            data-annotation-section-key="nonGoals"
            data-annotation-section-label="非目标与保护边界"
            className="gs-doc-section pt-4 space-y-2"
          >
            <div className="gs-section-label">非目标与保护边界（Non-Goals）</div>
            <ul className="list-disc pl-4 space-y-1.5 text-[13px] leading-[1.68] gs-text-secondary">
              {plan.nonGoals.map((n, idx) => (
                <li key={idx}>{n}</li>
              ))}
            </ul>
          </section>
        )}

        {plan.lockedDecisions.length > 0 && (
          <section
            data-annotation-section-key="lockedDecisions"
            data-annotation-section-label="已锁定决策"
            className="gs-doc-section pt-4 space-y-2"
          >
            <div className="gs-section-label">已锁定决策</div>
            <ul className="list-disc pl-4 space-y-1.5 text-[13px] leading-[1.68] gs-text-secondary">
              {plan.lockedDecisions.map((d, idx) => (
                <li key={idx}>{d}</li>
              ))}
            </ul>
          </section>
        )}

        {plan.acceptanceCriteria.length > 0 && (
          <section
            data-annotation-section-key="acceptanceCriteria"
            data-annotation-section-label="验收标准"
            className="gs-doc-section pt-4 space-y-2"
          >
            <div className="gs-section-label">验收标准</div>
            <ul className="list-disc pl-4 space-y-1.5 text-[13px] leading-[1.68] gs-text-secondary">
              {plan.acceptanceCriteria.map((c, idx) => (
                <li key={idx}>{c}</li>
              ))}
            </ul>
          </section>
        )}

        {plan.writeScopeWarnings.length > 0 && (
          <div
            data-testid="explore-plan-scope-warnings"
            className="gs-callout gs-callout-warning rounded-xl px-3 py-2 text-[11px] space-y-1"
          >
            <div className="font-semibold">写集碰撞与依赖自动校准</div>
            <ul className="list-disc pl-4 space-y-0.5">
              {plan.writeScopeWarnings.map((w, idx) => (
                <li key={idx}>{w}</li>
              ))}
            </ul>
          </div>
        )}

        {/* 拟拆分执行工单蓝图（定稿后只读锁定） */}
        <section
          data-annotation-section-key="tasks"
          data-annotation-section-label="执行清单"
          className="gs-doc-section space-y-2.5"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="gs-section-label">
              {isConverted
                ? `已转执行清单（${plan.tasks.length} 项）`
                : `拟拆分执行清单（${selectedCount}/${plan.tasks.length} 已选）`}
            </span>
          </div>

          {plan.tasks.length === 0 ? (
            <p className="text-[12px] gs-text-muted">
              仍在构思任务蓝图，可先在正文中划词批注并提交修订，或点击「跳过直接派单」。
            </p>
          ) : (
            <div className="divide-y divide-[var(--border,var(--gs-hairline))]">
              {plan.tasks.map((task) => {
                const checked = task.selected !== false;
                return (
                  <label
                    key={task.key}
                    className={`flex items-start gap-2.5 px-1 py-2.5 ${
                      isConverted
                        ? "opacity-80 cursor-default"
                        : "cursor-pointer hover:bg-[var(--surface-hover,var(--gs-surface-hover))] rounded-[6px]"
                    }`}
                  >
                    <input
                      type="checkbox"
                      data-testid={`explore-plan-task-checkbox-${task.key}`}
                      checked={checked}
                      disabled={busy || isRevising || isConverted}
                      onChange={(e) => onToggleTask(task.key, e.target.checked)}
                      className="mt-0.5 h-3.5 w-3.5 shrink-0 accent-[var(--gs-accent)]"
                    />
                    <div className="min-w-0 flex-1 space-y-1 text-[12px]">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-medium text-[var(--gs-text-strong)]">
                          {task.title}
                        </span>
                        <span className="font-mono text-[11px] gs-text-muted">
                          {task.roleLabel} ·{" "}
                          {task.executionGranularity === "substep" ? "子步骤" : "独立工单"}
                        </span>
                      </div>
                      <div className="gs-text-secondary leading-relaxed">
                        {task.goal}
                      </div>
                      {(task.targetFiles.length > 0 || task.dependsOnKeys.length > 0) && (
                        <div className="flex flex-wrap gap-2 font-mono text-[11px] gs-text-muted">
                          {task.targetFiles.length > 0 && (
                            <span>文件: {task.targetFiles.join(", ")}</span>
                          )}
                          {task.dependsOnKeys.length > 0 && (
                            <span>依赖: {task.dependsOnKeys.join(", ")}</span>
                          )}
                        </div>
                      )}
                    </div>
                  </label>
                );
              })}
            </div>
          )}
        </section>
      </div>

      {/* 批注修订提交栏（仅未定稿且宿主提供 onRevise 时显示，细线去框） */}
      {!isConverted && onRevise && (
        <section
          ref={revisionBarRef}
          data-testid="creative-report-revision-bar"
          className="border-t border-[var(--border,var(--gs-border))] pt-4 space-y-2.5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="gs-section-label">
              批注迭代（{openAnnotations.length} 条待提交
              {pendingAnswerEntries.length > 0
                ? ` · ${pendingAnswerEntries.length} 项已选决策`
                : ""}
              ）
            </span>
            {resolvedAnnotations.length > 0 && (
              <button
                type="button"
                onClick={() => setResolvedOpen((v) => !v)}
                className="h-[24px] text-[11px] gs-text-muted hover:text-[var(--gs-text)] transition"
              >
                {resolvedOpen
                  ? "收起已吸纳批注"
                  : `已吸纳历史批注（${resolvedAnnotations.length}）`}
              </button>
            )}
          </div>

          {openAnnotations.length > 0 && (
            <div className="divide-y divide-[var(--border,var(--gs-hairline))]">
              {openAnnotations.map((ann, idx) => (
                <div
                  key={ann.id}
                  data-testid={`creative-report-open-ann-${ann.id}`}
                  onMouseEnter={() => setHoveredAnnotationId(ann.id)}
                  onMouseLeave={() => setHoveredAnnotationId(null)}
                  className="flex items-start gap-2 py-2 text-[12px]"
                >
                  <button
                    type="button"
                    onClick={() => locateAnnotation(ann.id)}
                    className="mt-0.5 inline-flex h-[24px] min-w-[24px] shrink-0 items-center justify-center rounded-full bg-[var(--gs-accent)] px-1 text-[11px] font-semibold text-[var(--gs-accent-fg)] tabular-nums"
                    title="点击定位到正文位置"
                  >
                    {idx + 1}
                  </button>
                  <div className="min-w-0 flex-1 space-y-0.5">
                    {ann.anchor.quoteText && (
                      <div className="truncate text-[11px] gs-text-muted italic">
                        「{ann.anchor.quoteText}」
                      </div>
                    )}
                    <div className="text-[var(--gs-text)] break-words">
                      <span className="mr-1.5 text-[11px] font-medium gs-text-muted">
                        {ANNOTATION_KIND_META[ann.kind].label} ·
                      </span>
                      {ann.commentMd}
                    </div>
                  </div>
                  <button
                    type="button"
                    aria-label="删除批注"
                    onClick={() => void annotationsController.deleteAnnotation(ann.id)}
                    className="gs-icon-btn inline-flex h-[24px] w-[24px] shrink-0 items-center justify-center rounded gs-text-muted hover:text-[var(--gs-danger)]"
                  >
                    <StudioIcon name="close" size="xs" />
                  </button>
                </div>
              ))}
            </div>
          )}

          {resolvedOpen && resolvedAnnotations.length > 0 && (
            <div className="space-y-1 border-t border-[var(--gs-hairline)] pt-2">
              {resolvedAnnotations.map((ann) => (
                <div
                  key={ann.id}
                  className="text-[11px] gs-text-muted flex items-start gap-1.5"
                >
                  <StudioIcon name="check" size="xs" className="mt-0.5 shrink-0" />
                  <span className="min-w-0 flex-1 break-words line-through opacity-80">
                    {ann.commentMd}
                  </span>
                </div>
              ))}
            </div>
          )}

          <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
            <textarea
              rows={2}
              data-testid="creative-report-revision-note-input"
              value={revisionNote}
              disabled={isRevising || busy}
              onChange={(e) => setRevisionNote(e.target.value)}
              placeholder="可选：补充本轮希望调整的整体方向，将与上方批注一起原地更新报告…"
              className="gs-input flex-1 min-w-0 rounded-lg border px-2.5 py-1.5 text-[12px] leading-relaxed resize-y"
            />
            <button
              type="button"
              data-testid="creative-report-submit-revision-btn"
              disabled={!canSubmitRevision}
              onClick={() => void handleSubmitRevision()}
              className={`${
                canSubmitRevision
                  ? "gs-btn-primary"
                  : "border-0 bg-[var(--muted-fill,var(--gs-surface-subtle))] text-[var(--muted-foreground,var(--gs-text-muted))]"
              } inline-flex h-[32px] shrink-0 items-center justify-center gap-1.5 rounded-[8px] px-3 text-[12px] font-semibold disabled:opacity-70 transition`}
            >
              <StudioIcon name={isRevising || submittingRevision ? "loader" : "refresh"} size="xs" spin={isRevising || submittingRevision} />
              <span>
                {isRevising
                  ? "修订中…"
                  : submittingRevision
                    ? "提交中…"
                    : "提交批注并更新报告"}
              </span>
            </button>
          </div>
        </section>
      )}

      {/* 定稿转工单收口栏（已定稿后彻底隐藏） */}
      {!isConverted && (
        <section className="space-y-2 pt-2 border-t border-[var(--gs-hairline)]">
          {openAnnotations.length > 0 && (
            <p className="text-[11px] gs-text-muted">
              当前还有 {openAnnotations.length} 条批注尚未提交修订，建议先更新报告；确认无误后可直接定稿转工单。
            </p>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              data-testid="explore-plan-expand-btn"
              disabled={busy || isRevising || selectedCount === 0}
              onClick={onExpand}
              className="gs-btn-primary inline-flex h-[32px] items-center gap-1.5 rounded-[8px] px-3 text-[12px] font-semibold disabled:opacity-40 transition"
            >
              <StudioIcon name="send" size="xs" />
              <span>确认定稿 · 转为执行工单</span>
            </button>
            <button
              type="button"
              data-testid="explore-plan-save-btn"
              disabled={busy || isRevising}
              onClick={onSave}
              className="gs-btn-ghost inline-flex h-[32px] items-center gap-1.5 rounded-[8px] border-0 px-3 text-[12px] font-medium disabled:opacity-40 transition"
            >
              <span>保存方案</span>
            </button>
            <button
              type="button"
              data-testid="explore-plan-skip-btn"
              disabled={busy || isRevising}
              onClick={onSkip}
              className="gs-btn-ghost inline-flex h-[32px] items-center gap-1.5 rounded-[8px] border-0 px-3 text-[12px] font-medium disabled:opacity-40 transition"
            >
              <span>跳过直接派单</span>
            </button>
          </div>
        </section>
      )}

      <QuoteContextMenu
        open={Boolean(contextMenu?.open)}
        x={contextMenu?.x ?? 0}
        y={contextMenu?.y ?? 0}
        headerLabel={contextMenu?.headerLabel}
        items={contextMenu?.items ?? []}
        onClose={closeContextMenu}
      />
    </div>
  );
}

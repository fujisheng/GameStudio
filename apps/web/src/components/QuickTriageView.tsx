import { useState } from "react";
import { StudioIcon } from "./icons";
import { api, type ProjectDispatchThread } from "../lib/api";
import { useStudio } from "../lib/store";
import {
  DecisionCardReplyControls,
  type DecisionReplySubmission,
} from "./DecisionCardReplyControls";
import { InboxView } from "./InboxView";
import { MergeConflictCardBody } from "./MergeConflictCardBody";
import { StudioHelpTip } from "./ui/StudioHelpTip";
import { UI_HELP_COPY } from "../lib/ui-help-copy";

const PROPOSAL_KIND_LABELS: Record<string, string> = {
  constraint: "硬约束规则",
  project_skill: "项目能力包",
  studio_skill: "通用能力包晋升",
  workflow_template: "工作流模板",
  tool_script: "0-Token 脚本工具",
};

export function QuickTriageView() {
  const {
    dispatchOverview,
    inbox,
    openProjectChat,
    setActiveTab,
    markDecisionResolved,
    refreshRuntimeAndDispatch,
  } = useStudio();
  const [resolvingId, setResolvingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [decisionNotes, setDecisionNotes] = useState<Record<string, string>>(
    {},
  );
  const [decisionErrors, setDecisionErrors] = useState<Record<string, string>>(
    {},
  );
  const [decisionLastFailed, setDecisionLastFailed] = useState<
    Record<string, DecisionReplySubmission>
  >({});

  const pendingDecisions = dispatchOverview.pendingDecisions;
  const pendingEvolutions = dispatchOverview.pendingEvolutions ?? [];
  const legacyCount = inbox.blockers.length + inbox.gates.length;
  const totalCount =
    pendingDecisions.length + pendingEvolutions.length + legacyCount;

  const handleResolve = async (
    projectId: string,
    messageId: string,
    submission: DecisionReplySubmission,
  ) => {
    const trimmedChoice = submission.choice?.trim() || undefined;
    const trimmedFreeText = submission.freeText?.trim() || undefined;
    if (!trimmedChoice && !trimmedFreeText) {
      return;
    }
    setResolvingId(messageId);
    setError(null);
    setDecisionErrors((prev) => {
      if (!(messageId in prev)) return prev;
      const next = { ...prev };
      delete next[messageId];
      return next;
    });
    try {
      const isGlobal = projectId === "__studio_global__";
      if (isGlobal) {
        const res = await api.resolveGlobalDispatchDecision(messageId, {
          choice: trimmedChoice,
          freeText: trimmedFreeText,
        });
        markDecisionResolved("__studio_global__", messageId, null, null);
        void res;
      } else {
        const res = await api.resolveDispatchDecision(projectId, messageId, {
          choice: trimmedChoice,
          freeText: trimmedFreeText,
        });
        markDecisionResolved(
          projectId,
          messageId,
          res.message,
          res.thread as ProjectDispatchThread,
        );
      }
      setDecisionNotes((prev) => {
        if (!(messageId in prev)) return prev;
        const next = { ...prev };
        delete next[messageId];
        return next;
      });
      setDecisionLastFailed((prev) => {
        if (!(messageId in prev)) return prev;
        const next = { ...prev };
        delete next[messageId];
        return next;
      });
      await refreshRuntimeAndDispatch();
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : "提交决策失败";
      setDecisionErrors((prev) => ({ ...prev, [messageId]: errMsg }));
      setDecisionLastFailed((prev) => ({
        ...prev,
        [messageId]: { choice: trimmedChoice, freeText: trimmedFreeText },
      }));
    } finally {
      setResolvingId(null);
    }
  };

  const handleEvolutionDecision = async (
    proposalId: string,
    action: "approve" | "reject",
  ) => {
    setResolvingId(proposalId);
    setError(null);
    try {
      if (action === "approve") {
        await api.approveEvolutionProposal(proposalId);
      } else {
        await api.rejectEvolutionProposal(proposalId);
      }
      await refreshRuntimeAndDispatch();
    } catch (err) {
      setError(err instanceof Error ? err.message : "处理进化提案失败");
    } finally {
      setResolvingId(null);
    }
  };

  return (
    <div
      data-testid="quick-triage-view"
      className="mx-auto max-w-4xl space-y-4 sm:space-y-6"
    >
      <div
        className={`gs-card rounded-2xl border p-3 sm:p-5 items-center justify-between gap-3 sm:gap-4 ${
          totalCount === 0 ? "hidden lg:flex" : "flex"
        }`}
      >
        <div className="flex items-center gap-3.5 min-w-0">
          <div className="hidden sm:flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--gs-surface-subtle)] border border-[var(--gs-hairline)] text-[var(--gs-text-strong)]">
            <StudioIcon name="zap" size="lg" tone="primary" />
          </div>
          <div className="min-w-0 flex items-center gap-1.5">
            <h1 className="hidden lg:block text-[15px] font-semibold tracking-tight text-[var(--gs-text-strong)] truncate">
              待我拍板
            </h1>
            <StudioHelpTip
              testId="triage-help-tip"
              title={UI_HELP_COPY.triage.title}
              content={UI_HELP_COPY.triage.body}
            />
          </div>
        </div>
        <span className="gs-badge gs-badge-warning px-2.5 sm:px-3 py-1 text-xs font-semibold shrink-0">
          {totalCount} 项待确认
        </span>
      </div>

      {error && (
        <div className="gs-callout gs-callout-danger rounded-xl px-4 py-2.5 text-xs">
          {error}
        </div>
      )}

      {pendingDecisions.length > 0 && (
        <div className="space-y-3">
          {pendingDecisions.map((item) => {
            const isGlobal =
              item.scope === "global" || item.projectId === "__studio_global__";
            return (
            <div
              key={item.messageId}
              data-testid={`triage-decision-${item.messageId}`}
              className="gs-editorial-card gs-editorial-card-warning rounded-2xl p-3.5 pl-4 sm:p-5 sm:pl-6 space-y-2.5 sm:space-y-3.5"
            >
              <div className="space-y-1.5 min-w-0">
                <div className="flex items-center justify-between gap-2 min-w-0">
                  <span
                    title={isGlobal ? "工作室通用" : item.projectName}
                    className="gs-badge gs-badge-neutral gs-badge-clamp max-w-[180px] px-2.5 py-0.5 text-xs font-semibold"
                  >
                    {isGlobal ? "工作室通用" : item.projectName}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      isGlobal
                        ? setActiveTab("global_chat", { navigationMode: "drill" })
                        : openProjectChat(item.projectId, {
                            navigationMode: "drill",
                          })
                    }
                    className="inline-flex shrink-0 items-center gap-1 text-xs text-[var(--gs-text-secondary)] hover:text-[var(--gs-text)] hover:underline"
                  >
                    <span>{isGlobal ? "进入通用调度" : "进入该项目对话"}</span>
                    <StudioIcon name="arrow-right" size="sm" />
                  </button>
                </div>
                <h2 className="text-sm font-semibold tracking-tight break-words [overflow-wrap:anywhere]">
                  {item.title}
                </h2>
              </div>

              {item.mergeQueueDecision ? (
                <MergeConflictCardBody
                  cardId={item.messageId}
                  title={item.title}
                  question={item.question}
                  payload={{
                    mergeQueueDecision: item.mergeQueueDecision,
                    conflictingFiles: item.conflictingFiles,
                    worktreePath: item.worktreePath,
                    mergeConflictBrief: item.mergeConflictBrief,
                    title: item.title,
                    question: item.question,
                  }}
                  projectId={item.projectId}
                />
              ) : (
                <p className="text-[13.5px] leading-relaxed text-[var(--gs-text)]">
                  {item.question}
                </p>
              )}

              <DecisionCardReplyControls
                cardId={item.messageId}
                options={item.options}
                value={decisionNotes[item.messageId] ?? ""}
                onChange={(nextValue) =>
                  setDecisionNotes((prev) => ({
                    ...prev,
                    [item.messageId]: nextValue,
                  }))
                }
                onSubmit={(submission) =>
                  handleResolve(item.projectId, item.messageId, submission)
                }
                submitting={resolvingId === item.messageId}
                error={decisionErrors[item.messageId] ?? null}
                onRetry={
                  decisionLastFailed[item.messageId]
                    ? () => {
                        const failed = decisionLastFailed[item.messageId];
                        const latestText =
                          decisionNotes[item.messageId]?.trim() || undefined;
                        return handleResolve(item.projectId, item.messageId, {
                          choice: failed?.choice,
                          freeText: latestText ?? failed?.freeText,
                        });
                      }
                    : undefined
                }
              />
            </div>
            );
          })}
        </div>
      )}

      {pendingEvolutions.length > 0 && (
        <div
          data-testid="triage-evolution-section"
          className="space-y-3"
        >
          <div className="gs-section-label px-1 inline-flex items-center gap-1.5">
            <span>系统自进化提案 ({pendingEvolutions.length})</span>
            <StudioHelpTip
              testId="triage-evolution-help"
              title={UI_HELP_COPY.evolutionProposal.title}
              content={UI_HELP_COPY.evolutionProposal.body}
            />
          </div>
          {pendingEvolutions.map((evo) => (
            <div
              key={evo.id}
              data-testid={`triage-evolution-${evo.id}`}
              className="gs-editorial-card rounded-2xl p-3.5 pl-4 sm:p-5 sm:pl-6 space-y-2.5 sm:space-y-3.5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 flex-wrap">
                  {evo.projectName && (
                    <span
                      title={evo.projectName}
                      className="gs-badge gs-badge-neutral gs-badge-clamp max-w-[180px] px-2.5 py-0.5 text-xs font-semibold"
                    >
                      {evo.projectName}
                    </span>
                  )}
                  <span className="gs-badge gs-badge-neutral px-2 py-0.5 text-[11px] font-semibold">
                    {PROPOSAL_KIND_LABELS[evo.proposalKind] ?? evo.proposalKind}
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span
                      className={`gs-badge px-2 py-0.5 text-[10px] ${
                        evo.verificationStatus === "passed"
                          ? "gs-badge-success"
                          : evo.verificationStatus === "failed"
                            ? "gs-badge-danger"
                            : "gs-badge-neutral"
                      }`}
                    >
                      {evo.verificationStatus === "passed"
                        ? "沙箱干跑已通过"
                        : evo.verificationStatus === "failed"
                          ? "校验未通过"
                          : "待校验"}
                    </span>
                    <StudioHelpTip
                      testId={`triage-dryrun-help-${evo.id}`}
                      title={UI_HELP_COPY.sandboxDryRun.title}
                      content={UI_HELP_COPY.sandboxDryRun.body}
                    />
                  </span>
                </div>
                {evo.projectId && (
                  <button
                    type="button"
                    onClick={() =>
                      openProjectChat(evo.projectId!, {
                        navigationMode: "drill",
                      })
                    }
                    className="inline-flex items-center gap-1 text-xs text-[var(--gs-text-secondary)] hover:text-[var(--gs-text)] hover:underline"
                  >
                    <span>进入项目</span>
                    <StudioIcon name="arrow-right" size="sm" />
                  </button>
                )}
              </div>

              <div>
                <h2 className="text-sm font-semibold tracking-tight">
                  {evo.title}
                </h2>
                <p className="text-xs gs-text-muted mt-1 leading-relaxed">
                  {evo.rationaleMd}
                </p>
                {evo.verificationLog && (
                  <div className="mt-1.5 text-[11px] font-mono gs-text-muted">
                    校验日志：{evo.verificationLog}
                  </div>
                )}
              </div>

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  data-testid={`triage-evo-approve-${evo.id}`}
                  disabled={resolvingId === evo.id}
                  onClick={() => void handleEvolutionDecision(evo.id, "approve")}
                  className="gs-btn-primary rounded-xl px-3.5 py-2 text-xs font-semibold disabled:opacity-50 transition"
                >
                  批准生效
                </button>
                <button
                  type="button"
                  data-testid={`triage-evo-reject-${evo.id}`}
                  disabled={resolvingId === evo.id}
                  onClick={() => void handleEvolutionDecision(evo.id, "reject")}
                  className="gs-btn-ghost rounded-xl border px-3.5 py-2 text-xs font-medium disabled:opacity-50 transition"
                >
                  忽略此提案
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {legacyCount > 0 && <InboxView />}

      {totalCount === 0 && (
        <div className="gs-card rounded-2xl border p-10 text-center space-y-3">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[var(--gs-surface-subtle)] border border-[var(--gs-hairline)] text-[var(--gs-text-strong)]">
            <StudioIcon name="check-circle" size="xl" tone="primary" />
          </div>
          <h3 className="text-sm font-semibold text-[var(--gs-text-strong)] flex items-center justify-center gap-1.5">
            <StudioIcon name="sparkles" size="md" tone="muted" />
            <span>暂无待确认事项</span>
          </h3>
          <p className="text-xs gs-text-muted">
            可进入项目对话继续需求或验收。
          </p>
        </div>
      )}
    </div>
  );
}

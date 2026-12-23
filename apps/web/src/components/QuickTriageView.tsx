import { useCallback, useEffect, useMemo, useState } from "react";
import type {
  DirectorDailyDigest,
  OrgInboxMessageItem,
  OrgMemberProposal,
  WorkItem,
} from "@gamestudio/protocol";
import { StudioIcon } from "./icons";
import { api, type ProjectDispatchThread } from "../lib/api";
import { useStudio } from "../lib/store";
import { buildMemberDisplayMap, resolveMemberDisplay } from "../lib/member-display";
import { useOptionalRightDockActions } from "../lib/right-dock";
import {
  DecisionCardReplyControls,
  type DecisionReplySubmission,
} from "./DecisionCardReplyControls";
import { InboxView } from "./InboxView";
import { MergeConflictCardBody } from "./MergeConflictCardBody";
import { StudioHelpTip } from "./ui/StudioHelpTip";
import { UI_HELP_COPY } from "../lib/ui-help-copy";
import { DirectorDigestCard } from "./team/DirectorDigestCard";

const PROPOSAL_KIND_LABELS: Record<string, string> = {
  constraint: "硬约束规则",
  project_skill: "项目能力包",
  studio_skill: "通用能力包晋升",
  workflow_template: "工作流模板",
  tool_script: "0-Token 脚本工具",
};

const MSG_TYPE_LABELS: Record<string, string> = {
  chat: "@提及",
  question: "提问",
  answer: "答复",
  assign: "指派",
  handoff: "移交",
  status: "状态",
  report: "汇报",
  escalation: "升级",
  decision: "决策",
  system: "系统",
};

export function QuickTriageView() {
  const {
    dispatchOverview,
    members,
    user,
    currentMemberId,
    inbox,
    orgInboxVersion,
    bumpWorkItemsVersion,
    openProjectChat,
    setActiveTab,
    markDecisionResolved,
    refreshRuntimeAndDispatch,
  } = useStudio();
  const rightDockActions = useOptionalRightDockActions();
  const memberMap = useMemo(
    () =>
      buildMemberDisplayMap(members ?? [], {
        currentMemberId,
        currentUserId: user?.id ?? null,
        currentUser: user,
      }),
    [members, currentMemberId, user],
  );
  const [orgTab, setOrgTab] = useState<
    "all" | "needs_you" | "mentions" | "assigned" | "unclaimed" | "proposals"
  >("all");
  const [personalInbox, setPersonalInbox] = useState<{
    needsYouItems: WorkItem[];
    assignedToMeItems: WorkItem[];
    unclaimedItems: WorkItem[];
    deliveries: OrgInboxMessageItem[];
    directorDigests: OrgInboxMessageItem[];
    pendingMemberProposals: OrgMemberProposal[];
    unreadMentions: number;
  }>({
    needsYouItems: [],
    assignedToMeItems: [],
    unclaimedItems: [],
    deliveries: [],
    directorDigests: [],
    pendingMemberProposals: [],
    unreadMentions: 0,
  });
  const loadPersonalInbox = useCallback(async () => {
    try {
      const res = await api.getPersonalOrgInbox();
      if (res && typeof res === "object") {
        setPersonalInbox({
          needsYouItems: Array.isArray(res.needsYouItems) ? res.needsYouItems : [],
          assignedToMeItems: Array.isArray(res.assignedToMeItems) ? res.assignedToMeItems : [],
          unclaimedItems: Array.isArray(res.unclaimedItems) ? res.unclaimedItems : [],
          deliveries: Array.isArray(res.deliveries) ? res.deliveries : [],
          directorDigests: Array.isArray(res.directorDigests) ? res.directorDigests : [],
          pendingMemberProposals: Array.isArray(res.pendingMemberProposals)
            ? res.pendingMemberProposals
            : [],
          unreadMentions: typeof res.unreadMentions === "number" ? res.unreadMentions : 0,
        });
      }
    } catch {
      // Keep quiet on mount failure
    }
  }, []);
  useEffect(() => {
    void loadPersonalInbox();
  }, [loadPersonalInbox, orgInboxVersion]);
  const unreadDeliveryCount =
    personalInbox.deliveries.length + personalInbox.directorDigests.length;
  const personalCount =
    personalInbox.needsYouItems.length +
    personalInbox.assignedToMeItems.length +
    personalInbox.unclaimedItems.length +
    personalInbox.pendingMemberProposals.length +
    unreadDeliveryCount;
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
    pendingDecisions.length +
    pendingEvolutions.length +
    legacyCount +
    personalInbox.needsYouItems.length +
    personalInbox.pendingMemberProposals.length +
    unreadDeliveryCount;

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

      {personalCount > 0 && (
        <section
          className="space-y-3"
          data-testid="triage-personal-org-inbox"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex flex-wrap rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] p-0.5 text-xs">
              {(
                [
                  ["all", "全部"],
                  ["needs_you", `待我答复 (${personalInbox.needsYouItems.length})`],
                  ["mentions", `@我的与消息 (${unreadDeliveryCount})`],
                  ["assigned", `分配给我 (${personalInbox.assignedToMeItems.length})`],
                  ["unclaimed", `未认领 (${personalInbox.unclaimedItems.length})`],
                  ["proposals", `成员提议 (${personalInbox.pendingMemberProposals.length})`],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  data-testid={`triage-org-tab-${id}`}
                  onClick={() => setOrgTab(id)}
                  className={`rounded-md px-2.5 py-1 font-medium ${
                    orgTab === id
                      ? "bg-[var(--gs-surface)] text-[var(--gs-text)]"
                      : "text-[var(--gs-text-muted)]"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            {unreadDeliveryCount > 0 && (
              <button
                type="button"
                data-testid="triage-mark-all-read"
                onClick={() =>
                  void api.markAllOrgDeliveriesRead().then(() => loadPersonalInbox())
                }
                className="rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface)] px-2.5 py-1 text-[11px] text-[var(--gs-text-secondary)] hover:bg-[var(--gs-surface-subtle)]"
              >
                全部已读
              </button>
            )}
          </div>

          {(orgTab === "all" || orgTab === "proposals") &&
            personalInbox.pendingMemberProposals.map((p) => (
              <div
                key={`prop-${p.id}`}
                data-testid={`triage-proposal-${p.id}`}
                className="rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface)] p-3 space-y-1.5 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                    <span className="shrink-0 rounded bg-[var(--gs-accent-soft)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--gs-accent)]">
                      成员提议
                    </span>
                    <span className="font-semibold text-[var(--gs-text)]">{p.displayName}</span>
                    <span className="truncate text-[11px] text-[var(--gs-text-muted)]">
                      · {p.projectName || p.projectId} · 提议人：
                      {
                        resolveMemberDisplay(p.proposedByMemberId, memberMap, {
                          preferredName: p.proposedByDisplayName,
                          fallbackLabel: "成员",
                          currentMemberId,
                        }).displayName
                      }
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      data-testid={`triage-proposal-approve-${p.id}`}
                      disabled={resolvingId === p.id}
                      onClick={() => {
                        setResolvingId(p.id);
                        void api
                          .decideOrgMemberProposal(p.projectId, p.id, { decision: "approved" })
                          .then(() => loadPersonalInbox())
                          .catch((err) => setError(err instanceof Error ? err.message : "审批成员提议失败"))
                          .finally(() => setResolvingId(null));
                      }}
                      className="rounded bg-[var(--gs-accent)] px-2.5 py-1 text-[10px] font-medium text-[var(--gs-accent-fg)]"
                    >
                      批准创建
                    </button>
                    <button
                      type="button"
                      data-testid={`triage-proposal-reject-${p.id}`}
                      disabled={resolvingId === p.id}
                      onClick={() => {
                        setResolvingId(p.id);
                        void api
                          .decideOrgMemberProposal(p.projectId, p.id, { decision: "rejected" })
                          .then(() => loadPersonalInbox())
                          .catch((err) => setError(err instanceof Error ? err.message : "拒绝成员提议失败"))
                          .finally(() => setResolvingId(null));
                      }}
                      className="rounded border border-[var(--gs-border)] px-2.5 py-1 text-[10px] text-[var(--gs-text-secondary)]"
                    >
                      拒绝
                    </button>
                  </div>
                </div>
                {p.purposeMd && (
                  <div className="text-[11px] text-[var(--gs-text-secondary)] break-words">
                    {p.purposeMd}
                  </div>
                )}
              </div>
            ))}

          {(orgTab === "all" || orgTab === "mentions") &&
            personalInbox.directorDigests.map((item) => {
              const payloadDigest =
                item.message.payload &&
                typeof item.message.payload === "object" &&
                "digest" in item.message.payload
                  ? (item.message.payload.digest as DirectorDailyDigest | null)
                  : null;
              return (
                <div
                  key={`org-dig-${item.delivery.id}`}
                  data-testid={`triage-digest-${item.delivery.messageId}`}
                  className="space-y-1.5"
                >
                  <DirectorDigestCard
                    projectId={item.delivery.projectId}
                    initialDigest={payloadDigest}
                    compact
                  />
                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={() =>
                        void api
                          .actOnOrgDelivery(item.delivery.messageId, "read", item.delivery.version)
                          .then(() => loadPersonalInbox())
                      }
                      className="rounded-md border border-[var(--gs-border)] bg-[var(--gs-surface)] px-2 py-0.5 text-[10px] text-[var(--gs-text-secondary)]"
                    >
                      已读
                    </button>
                  </div>
                </div>
              );
            })}

          {(orgTab === "all" || orgTab === "mentions") &&
            personalInbox.deliveries.map((item) => (
              <div
                key={`org-del-${item.delivery.id}`}
                data-testid={`triage-delivery-${item.delivery.messageId}`}
                className="rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface)] p-3 space-y-1.5 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="shrink-0 rounded bg-[var(--gs-accent-soft)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--gs-accent)]">
                      {MSG_TYPE_LABELS[item.message.msgType] ?? item.message.msgType}
                    </span>
                    <span className="truncate font-medium text-[var(--gs-text)]">
                      {
                        resolveMemberDisplay(item.message.authorMemberId, memberMap, {
                          preferredName: item.message.authorDisplayName,
                          fallbackLabel: "系统",
                          currentMemberId,
                        }).displayName
                      }
                    </span>
                    <span className="truncate text-[11px] text-[var(--gs-text-muted)]">
                      · {item.projectName || item.delivery.projectId}
                      {item.threadTitle ? ` / ${item.threadTitle}` : ""}
                    </span>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      data-testid={`triage-delivery-read-${item.delivery.messageId}`}
                      onClick={() =>
                        void api
                          .actOnOrgDelivery(item.delivery.messageId, "read", item.delivery.version)
                          .then(() => loadPersonalInbox())
                      }
                      className="rounded border border-[var(--gs-border)] px-2 py-0.5 text-[10px]"
                    >
                      已读
                    </button>
                    <button
                      type="button"
                      data-testid={`triage-delivery-act-${item.delivery.messageId}`}
                      onClick={() =>
                        void api
                          .actOnOrgDelivery(item.delivery.messageId, "act", item.delivery.version)
                          .then(() => loadPersonalInbox())
                      }
                      className="rounded border border-[var(--gs-border-strong)] px-2 py-0.5 text-[10px] font-medium"
                    >
                      已处理
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        void api
                          .actOnOrgDelivery(item.delivery.messageId, "dismiss", item.delivery.version)
                          .then(() => loadPersonalInbox())
                      }
                      className="rounded border border-[var(--gs-border)] px-2 py-0.5 text-[10px] text-[var(--gs-text-muted)]"
                    >
                      忽略
                    </button>
                  </div>
                </div>
                <div className="text-[11px] text-[var(--gs-text-secondary)] whitespace-pre-wrap break-words">
                  {item.message.subject ? `${item.message.subject}：` : ""}
                  {item.message.bodyMd.slice(0, 240)}
                </div>
              </div>
            ))}

          {(orgTab === "all" || orgTab === "needs_you") &&
            personalInbox.needsYouItems.map((item) => (
              <div
                key={`wi-ny-${item.id}`}
                className="rounded-xl border border-[var(--gs-warning)] bg-[var(--gs-warning-soft)] p-3.5 space-y-2 text-xs"
              >
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      rightDockActions?.openRightDockPane({
                        kind: "work_item",
                        payload: { projectId: item.projectId, itemId: item.id },
                      })
                    }
                    className="font-semibold text-[var(--gs-text)] hover:underline text-left"
                  >
                    #{item.number} {item.title}
                  </button>
                  <span className="text-[10px] text-[var(--gs-warning)] font-medium">
                    待我答复
                  </span>
                </div>
                {item.needsYouPayload?.question && (
                  <p className="text-[var(--gs-text-secondary)]">
                    {item.needsYouPayload.question}
                  </p>
                )}
                <div className="flex flex-wrap gap-1.5">
                  {(item.needsYouPayload?.options ?? []).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() =>
                        void api
                          .answerWorkItemDecision(item.projectId, item.id, {
                            choice: opt.label,
                          })
                          .then(() => {
                            bumpWorkItemsVersion(item.projectId);
                            return loadPersonalInbox();
                          })
                      }
                      className="rounded-lg border border-[var(--gs-border-strong)] bg-[var(--gs-surface)] px-2.5 py-1 text-[11px] font-medium"
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
            ))}

          {(orgTab === "all" || orgTab === "assigned") &&
            personalInbox.assignedToMeItems.map((item) => (
              <div
                key={`wi-as-${item.id}`}
                className="flex items-center justify-between gap-3 rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface)] px-3.5 py-2.5 text-xs"
              >
                <button
                  type="button"
                  onClick={() =>
                    rightDockActions?.openRightDockPane({
                      kind: "work_item",
                      payload: { projectId: item.projectId, itemId: item.id },
                    })
                  }
                  className="truncate font-medium text-[var(--gs-text)] hover:underline"
                >
                  #{item.number} {item.title}
                </button>
                <button
                  type="button"
                  onClick={() =>
                    void api
                      .transitionWorkItem(item.projectId, item.id, {
                        expectedVersion: item.version,
                        toStatus: "done",
                      })
                      .then(() => {
                        bumpWorkItemsVersion(item.projectId);
                        return loadPersonalInbox();
                      })
                  }
                  className="shrink-0 rounded-lg border border-[var(--gs-border-strong)] px-2.5 py-1 text-[11px]"
                >
                  标记完成
                </button>
              </div>
            ))}

          {(orgTab === "all" || orgTab === "unclaimed") &&
            personalInbox.unclaimedItems.slice(0, 8).map((item) => (
              <div
                key={`wi-uc-${item.id}`}
                className="flex items-center justify-between gap-3 rounded-xl border border-dashed border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] px-3.5 py-2 text-xs"
              >
                <button
                  type="button"
                  onClick={() =>
                    rightDockActions?.openRightDockPane({
                      kind: "work_item",
                      payload: { projectId: item.projectId, itemId: item.id },
                    })
                  }
                  className="truncate text-[var(--gs-text)] hover:underline"
                >
                  #{item.number} {item.title}
                </button>
                <button
                  type="button"
                  onClick={() =>
                    void api
                      .claimWorkItem(item.projectId, item.id, item.version)
                      .then(() => {
                        bumpWorkItemsVersion(item.projectId);
                        return loadPersonalInbox();
                      })
                  }
                  className="shrink-0 rounded-lg border border-[var(--gs-border-strong)] bg-[var(--gs-surface)] px-2.5 py-1 text-[11px] font-medium"
                >
                  认领
                </button>
              </div>
            ))}
        </section>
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

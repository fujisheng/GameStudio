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
import { buildNeedsYouQueue } from "../lib/v3/needs-you";
import { useOptionalWorkspaceV3 } from "../lib/v3/workspace-context";
import {
  DecisionCardReplyControls,
  type DecisionReplySubmission,
} from "./DecisionCardReplyControls";
import { InboxCardsView } from "./v3/pages/InboxCardsView";
import { MergeConflictCardBody } from "./MergeConflictCardBody";
import { StudioHelpTip } from "./ui/StudioHelpTip";
import { UI_HELP_COPY } from "../lib/ui-help-copy";
import { DirectorDigestCard } from "./team/DirectorDigestCard";
import { PageHeader } from "./v3/pages";
import { Badge, CountBadge } from "./ui/Badge";
import { Button } from "./ui/Button";
import { Card } from "./ui/Card";
import { EmptyState } from "./ui/EmptyState";
import { ErrorState } from "./ui/ErrorState";
import { SegmentedControl } from "./ui/SegmentedControl";
import { Skeleton, SkeletonGroup } from "./ui/Skeleton";
import { StatusDot } from "./ui/StatusDot";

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

export type TriageTabId =
  | "needs_you"
  | "assigned"
  | "unclaimed"
  | "messages"
  | "proposals";

export interface QuickTriageViewProps {
  initialTab?: TriageTabId;
  fromInboxAlias?: boolean;
}

type TriageSortMode = "due" | "priority";

function getPriorityRank(p?: string | null): number {
  if (p === "p0") return 0;
  if (p === "p1") return 1;
  if (p === "p2") return 2;
  if (p === "p3") return 3;
  return 4;
}

function getDueTs(item: WorkItem): number {
  if (typeof item.dueAt === "number" && Number.isFinite(item.dueAt)) {
    return item.dueAt;
  }
  return Number.MAX_SAFE_INTEGER;
}

function formatAgeCompact(ts: number): string {
  if (!ts || !Number.isFinite(ts)) return "";
  const diffMin = Math.max(0, Math.floor((Date.now() - ts) / 60_000));
  if (diffMin < 1) return "刚刚";
  if (diffMin < 60) return `${diffMin} 分钟前`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr} 小时前`;
  return `${Math.floor(diffHr / 24)} 天前`;
}

export function QuickTriageView({
  initialTab = "needs_you",
  fromInboxAlias = false,
}: QuickTriageViewProps = {}) {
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
  const v3 = useOptionalWorkspaceV3();

  const memberMap = useMemo(
    () =>
      buildMemberDisplayMap(members ?? [], {
        currentMemberId,
        currentUserId: user?.id ?? null,
        currentUser: user,
      }),
    [members, currentMemberId, user],
  );

  const [activeTabState, setActiveTabState] = useState<TriageTabId>(initialTab);
  const [userPickedTab, setUserPickedTab] = useState(initialTab !== "needs_you");
  const [sortMode, setSortMode] = useState<TriageSortMode>("priority");
  const [projectFilter, setProjectFilter] = useState<string>("all");
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [recentResolved, setRecentResolved] = useState<
    Array<{ id: string; title: string; label: string; ts: number }>
  >([]);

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
    setLoading(true);
    setLoadError(null);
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
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : "加载个人待办队列失败");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadPersonalInbox();
  }, [loadPersonalInbox, orgInboxVersion]);

  const unreadDeliveryCount =
    personalInbox.deliveries.length + personalInbox.directorDigests.length;

  const [resolvingId, setResolvingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [decisionNotes, setDecisionNotes] = useState<Record<string, string>>({});
  const [decisionErrors, setDecisionErrors] = useState<Record<string, string>>({});
  const [decisionLastFailed, setDecisionLastFailed] = useState<
    Record<string, DecisionReplySubmission>
  >({});

  const pendingDecisions = dispatchOverview.pendingDecisions;
  const pendingEvolutions = dispatchOverview.pendingEvolutions ?? [];
  const legacyCount = inbox.blockers.length + inbox.gates.length;

  // 使用统一的 needs-you.ts 归并去重
  const unifiedQueue = useMemo(
    () =>
      buildNeedsYouQueue({
        dispatchInbox: pendingDecisions,
        orgInbox: {
          needsYouItems: personalInbox.needsYouItems,
          deliveries: personalInbox.deliveries,
          pendingMemberProposals: personalInbox.pendingMemberProposals,
        },
        evolution: pendingEvolutions,
        gates: inbox.gates,
        blockers: inbox.blockers,
      }),
    [pendingDecisions, personalInbox, pendingEvolutions, inbox.gates, inbox.blockers],
  );

  const needsYouTotalCount =
    pendingDecisions.length +
    pendingEvolutions.length +
    personalInbox.needsYouItems.length +
    personalInbox.pendingMemberProposals.length +
    legacyCount;

  const totalCount = needsYouTotalCount + unreadDeliveryCount;

  // 当「待我拍板」为空但存在 @ 提及/日报消息时，默认自动切到「消息」页签（保留旧用例直见行为）
  const effectiveTab: TriageTabId =
    !userPickedTab &&
    activeTabState === "needs_you" &&
    needsYouTotalCount === 0 &&
    unreadDeliveryCount > 0
      ? "messages"
      : activeTabState;

  const projectOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const item of unifiedQueue) {
      if (item.projectId) {
        map.set(item.projectId, item.projectName);
      }
    }
    for (const wi of personalInbox.assignedToMeItems) {
      map.set(wi.projectId, wi.projectId);
    }
    for (const wi of personalInbox.unclaimedItems) {
      map.set(wi.projectId, wi.projectId);
    }
    return Array.from(map.entries());
  }, [unifiedQueue, personalInbox.assignedToMeItems, personalInbox.unclaimedItems]);

  const sortWorkItems = useCallback(
    (items: WorkItem[]) => {
      return [...items].sort((a, b) => {
        if (sortMode === "due") {
          const da = getDueTs(a);
          const db = getDueTs(b);
          if (da !== db) return da - db;
        }
        const pa = getPriorityRank(a.priority);
        const pb = getPriorityRank(b.priority);
        if (pa !== pb) return pa - pb;
        return (b.updatedAt ?? b.createdAt ?? 0) - (a.updatedAt ?? a.createdAt ?? 0);
      });
    },
    [sortMode],
  );

  const filterByProject = useCallback(
    <T extends { projectId?: string | null }>(list: T[]) => {
      if (projectFilter === "all") return list;
      return list.filter((entry) => entry.projectId === projectFilter);
    },
    [projectFilter],
  );

  const visiblePendingDecisions = useMemo(() => {
    const filtered = filterByProject(pendingDecisions);
    return [...filtered].sort((a, b) =>
      sortMode === "due"
        ? (a.createdAt ?? 0) - (b.createdAt ?? 0)
        : (b.createdAt ?? 0) - (a.createdAt ?? 0),
    );
  }, [pendingDecisions, filterByProject, sortMode]);

  const visibleEvolutions = useMemo(
    () => filterByProject(pendingEvolutions),
    [pendingEvolutions, filterByProject],
  );
  const visibleNeedsYouItems = useMemo(
    () => sortWorkItems(filterByProject(personalInbox.needsYouItems)),
    [personalInbox.needsYouItems, filterByProject, sortWorkItems],
  );
  const visibleAssignedItems = useMemo(
    () => sortWorkItems(filterByProject(personalInbox.assignedToMeItems)),
    [personalInbox.assignedToMeItems, filterByProject, sortWorkItems],
  );
  const visibleUnclaimedItems = useMemo(
    () => sortWorkItems(filterByProject(personalInbox.unclaimedItems)),
    [personalInbox.unclaimedItems, filterByProject, sortWorkItems],
  );
  const visibleProposals = useMemo(
    () => filterByProject(personalInbox.pendingMemberProposals),
    [personalInbox.pendingMemberProposals, filterByProject],
  );
  const visibleDeliveries = useMemo(
    () =>
      personalInbox.deliveries.filter(
        (d) => projectFilter === "all" || d.delivery.projectId === projectFilter,
      ),
    [personalInbox.deliveries, projectFilter],
  );
  const visibleDigests = useMemo(
    () =>
      personalInbox.directorDigests.filter(
        (d) => projectFilter === "all" || d.delivery.projectId === projectFilter,
      ),
    [personalInbox.directorDigests, projectFilter],
  );

  const pushResolved = (id: string, title: string, label: string) => {
    setRecentResolved((prev) => [
      { id, title, label, ts: Date.now() },
      ...prev.filter((r) => r.id !== id),
    ].slice(0, 4));
  };

  const handleResolve = async (
    projectId: string,
    messageId: string,
    title: string,
    submission: DecisionReplySubmission,
  ) => {
    const trimmedChoice = submission.choice?.trim() || undefined;
    const trimmedFreeText = submission.freeText?.trim() || undefined;
    if (!trimmedChoice && !trimmedFreeText) return;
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
        await api.resolveGlobalDispatchDecision(messageId, {
          choice: trimmedChoice,
          freeText: trimmedFreeText,
        });
        markDecisionResolved("__studio_global__", messageId, null, null);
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
      pushResolved(messageId, title, trimmedChoice || "已回复");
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
    title: string,
    action: "approve" | "reject",
  ) => {
    setResolvingId(proposalId);
    setError(null);
    try {
      if (action === "approve") {
        await api.approveEvolutionProposal(proposalId);
        pushResolved(proposalId, title, "已批准");
      } else {
        await api.rejectEvolutionProposal(proposalId);
        pushResolved(proposalId, title, "已忽略");
      }
      await refreshRuntimeAndDispatch();
    } catch (err) {
      setError(err instanceof Error ? err.message : "处理进化提案失败");
    } finally {
      setResolvingId(null);
    }
  };

  const tabItems: Array<{
    id: TriageTabId;
    label: string;
    count: number;
    testId: string;
    tone: "warning" | "accent" | "neutral";
  }> = [
    {
      id: "needs_you",
      label: "待我拍板",
      count: needsYouTotalCount,
      testId: "triage-org-tab-needs_you",
      tone: needsYouTotalCount > 0 ? "warning" : "neutral",
    },
    {
      id: "assigned",
      label: "指派给我",
      count: personalInbox.assignedToMeItems.length,
      testId: "triage-org-tab-assigned",
      tone: "accent",
    },
    {
      id: "unclaimed",
      label: "待认领",
      count: personalInbox.unclaimedItems.length,
      testId: "triage-org-tab-unclaimed",
      tone: "neutral",
    },
    {
      id: "messages",
      label: "消息",
      count: unreadDeliveryCount,
      testId: "triage-org-tab-mentions",
      tone: unreadDeliveryCount > 0 ? "warning" : "neutral",
    },
    {
      id: "proposals",
      label: "成员提议",
      count: personalInbox.pendingMemberProposals.length,
      testId: "triage-org-tab-proposals",
      tone: "accent",
    },
  ];

  const needsYouPaneEmpty =
    visiblePendingDecisions.length === 0 &&
    visibleEvolutions.length === 0 &&
    visibleNeedsYouItems.length === 0 &&
    visibleProposals.length === 0 &&
    legacyCount === 0;

  const messagesPaneEmpty =
    visibleDeliveries.length === 0 &&
    visibleDigests.length === 0 &&
    legacyCount === 0;

  const handleSelectTab = (id: TriageTabId) => {
    setUserPickedTab(true);
    setActiveTabState(id);
  };

  const renderDeliveryAndDigestSection = () => (
    <div className="space-y-3" data-testid="triage-messages-section">
      {unreadDeliveryCount > 0 && (
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11.5px] font-medium text-[var(--gs-text-muted)]">
            @ 提及与主管日报（{unreadDeliveryCount} 条未读）
          </span>
          <Button
            variant="ghost"
            size="sm"
            data-testid="triage-mark-all-read"
            onClick={() =>
              void api.markAllOrgDeliveriesRead().then(() => loadPersonalInbox())
            }
          >
            全部已读
          </Button>
        </div>
      )}

      {visibleDigests.map((item) => {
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
              <Button
                variant="ghost"
                size="sm"
                onClick={() =>
                  void api
                    .actOnOrgDelivery(
                      item.delivery.messageId,
                      "read",
                      item.delivery.version,
                    )
                    .then(() => loadPersonalInbox())
                }
              >
                标记已读
              </Button>
            </div>
          </div>
        );
      })}

      {visibleDeliveries.map((item) => (
        <Card
          key={`org-del-${item.delivery.id}`}
          data-testid={`triage-delivery-${item.delivery.messageId}`}
          padding="md"
          className="space-y-2"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <StatusDot tone="accent" size={6} />
              <Badge tone="accent" size="sm">
                {MSG_TYPE_LABELS[item.message.msgType] ?? item.message.msgType}
              </Badge>
              <span className="truncate text-[12.5px] font-medium text-[var(--gs-text-strong)]">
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
            <div className="flex shrink-0 items-center gap-1.5">
              <Button
                variant="ghost"
                size="sm"
                data-testid={`triage-delivery-read-${item.delivery.messageId}`}
                onClick={() =>
                  void api
                    .actOnOrgDelivery(
                      item.delivery.messageId,
                      "read",
                      item.delivery.version,
                    )
                    .then(() => loadPersonalInbox())
                }
              >
                已读
              </Button>
              <Button
                variant="primary"
                size="sm"
                data-testid={`triage-delivery-act-${item.delivery.messageId}`}
                onClick={() =>
                  void api
                    .actOnOrgDelivery(
                      item.delivery.messageId,
                      "act",
                      item.delivery.version,
                    )
                    .then(() => {
                      pushResolved(
                        item.delivery.messageId,
                        item.message.subject || "协作消息",
                        "已处理",
                      );
                      return loadPersonalInbox();
                    })
                }
              >
                已处理
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={() =>
                  void api
                    .actOnOrgDelivery(
                      item.delivery.messageId,
                      "dismiss",
                      item.delivery.version,
                    )
                    .then(() => loadPersonalInbox())
                }
              >
                忽略
              </Button>
            </div>
          </div>
          <p className="whitespace-pre-wrap break-words text-[12px] leading-5 text-[var(--gs-text-secondary)]">
            {item.message.subject ? `${item.message.subject}：` : ""}
            {item.message.bodyMd.slice(0, 240)}
          </p>
        </Card>
      ))}

      {legacyCount > 0 && <InboxCardsView compact />}

      {messagesPaneEmpty && (
        <EmptyState
          icon="inbox"
          title="没有新的消息提醒"
          description="@ 提及、主管日报、阻塞与验收门禁都会汇总到这里。"
          testId="triage-messages-empty"
        />
      )}
    </div>
  );

  return (
    <div data-testid="quick-triage-view" className="gs-v3-page-shell">
      <PageHeader
        title="待我拍板"
        subtitle="跨项目决策卡、待答复工作项、成员提议与消息提醒统一收口"
        className={totalCount === 0 ? "gs-card hidden lg:flex" : "gs-card flex"}
        badge={
          <div className="inline-flex items-center gap-1.5">
            <Badge
              tone={totalCount > 0 ? "warning" : "neutral"}
              size="sm"
              className="gs-v3-tabular"
            >
              {totalCount} 项待确认
            </Badge>
            <StudioHelpTip
              testId="triage-help-tip"
              title={UI_HELP_COPY.triage.title}
              content={UI_HELP_COPY.triage.body}
            />
          </div>
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <div data-testid="triage-sort-toggle">
              <SegmentedControl
                size="sm"
                ariaLabel="待办排序方式"
                value={sortMode}
                onChange={(next) => setSortMode(next)}
                options={[
                  { value: "priority", label: "按优先级" },
                  { value: "due", label: "按截止" },
                ]}
              />
            </div>
            <Button
              variant="ghost"
              size="sm"
              leadingIcon="refresh"
              onClick={() => void Promise.all([loadPersonalInbox(), refreshRuntimeAndDispatch()])}
            >
              刷新
            </Button>
          </div>
        }
        tabs={
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="gs-v3-page-tabs" role="tablist" aria-label="待办分类">
              {tabItems.map((t) => {
                const active = effectiveTab === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    data-testid={t.testId}
                    data-active={active ? "true" : undefined}
                    onClick={() => handleSelectTab(t.id)}
                    className="gs-v3-page-tab"
                  >
                    <span>{t.label}</span>
                    {t.count > 0 ? (
                      <CountBadge count={t.count} tone={t.tone} size="sm" />
                    ) : (
                      <span className="gs-v3-tabular text-[10.5px] text-[var(--gs-text-subtle)]">
                        {t.count}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            {projectOptions.length > 1 && (
              <div className="gs-v3-chip-row">
                <button
                  type="button"
                  onClick={() => setProjectFilter("all")}
                  className={`rounded-md border px-2 py-0.5 text-[11px] transition-colors ${
                    projectFilter === "all"
                      ? "border-[var(--gs-accent-border,var(--gs-border))] bg-[var(--gs-accent-soft)] text-[var(--gs-text-strong)]"
                      : "border-[var(--gs-border)] bg-transparent text-[var(--gs-text-muted)] hover:text-[var(--gs-text)]"
                  }`}
                >
                  全部项目
                </button>
                {projectOptions.map(([pid, pname]) => (
                  <button
                    key={pid}
                    type="button"
                    onClick={() => setProjectFilter(pid)}
                    className={`max-w-[140px] truncate rounded-md border px-2 py-0.5 text-[11px] transition-colors ${
                      projectFilter === pid
                        ? "border-[var(--gs-accent-border,var(--gs-border))] bg-[var(--gs-accent-soft)] text-[var(--gs-text-strong)]"
                        : "border-[var(--gs-border)] bg-transparent text-[var(--gs-text-muted)] hover:text-[var(--gs-text)]"
                    }`}
                  >
                    {pname}
                  </button>
                ))}
              </div>
            )}
          </div>
        }
      />

      <div className="gs-v3-page-scroll">
        <div className="mx-auto w-full max-w-4xl space-y-4 px-4 py-5 sm:px-6">
          {fromInboxAlias && (
            <div className="gs-v3-notice gs-v3-notice-info" data-testid="inbox-alias-banner">
              <span>旧版「收件箱」已合并至待我拍板的「消息」页签，所有 @ 提及、日报与验收门禁均在此统一处理。</span>
            </div>
          )}

          {error && (
            <div role="alert" className="gs-v3-notice gs-v3-notice-danger">
              <span>{error}</span>
              <Button variant="ghost" size="sm" onClick={() => setError(null)}>
                关闭
              </Button>
            </div>
          )}

          {loadError && (
            <ErrorState
              size="sm"
              title="待办队列刷新失败"
              message={loadError}
              onRetry={() => void loadPersonalInbox()}
              testId="triage-error-state"
            />
          )}

          {loading && totalCount === 0 && !loadError && (
            <SkeletonGroup label="加载待我拍板队列">
              <Skeleton variant="rect" height={108} />
              <Skeleton variant="rect" height={88} />
            </SkeletonGroup>
          )}

          {effectiveTab === "needs_you" && (
            <div className="space-y-4">
              {visiblePendingDecisions.map((item) => {
                const isGlobal =
                  item.scope === "global" || item.projectId === "__studio_global__";
                return (
                  <Card
                    key={item.messageId}
                    data-testid={`triage-decision-${item.messageId}`}
                    padding="md"
                    className="space-y-3 border-l-2 border-l-[var(--gs-warning)]"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex min-w-0 flex-wrap items-center gap-2">
                        <StatusDot tone="warning" size={7} />
                        <Badge tone="neutral" size="sm">
                          {isGlobal ? "工作室通用" : item.projectName}
                        </Badge>
                        {item.createdAt ? (
                          <span className="gs-v3-tabular text-[11px] text-[var(--gs-text-subtle)]">
                            {formatAgeCompact(item.createdAt)}
                          </span>
                        ) : null}
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          isGlobal
                            ? setActiveTab("global_chat", { navigationMode: "drill" })
                            : openProjectChat(item.projectId, {
                                navigationMode: "drill",
                              })
                        }
                        className="inline-flex shrink-0 items-center gap-1 text-[11.5px] text-[var(--gs-text-muted)] hover:text-[var(--gs-text-strong)] hover:underline"
                      >
                        <span>{isGlobal ? "进入通用调度" : "进入该项目对话"}</span>
                        <StudioIcon name="arrow-right" size="xs" />
                      </button>
                    </div>

                    <h2 className="break-words text-[14px] font-semibold leading-5 text-[var(--gs-text-strong)]">
                      {item.title}
                    </h2>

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
                      <p className="text-[13px] leading-5 text-[var(--gs-text)]">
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
                        handleResolve(
                          item.projectId,
                          item.messageId,
                          item.title,
                          submission,
                        )
                      }
                      submitting={resolvingId === item.messageId}
                      error={decisionErrors[item.messageId] ?? null}
                      onRetry={
                        decisionLastFailed[item.messageId]
                          ? () => {
                              const failed = decisionLastFailed[item.messageId];
                              const latestText =
                                decisionNotes[item.messageId]?.trim() || undefined;
                              return handleResolve(
                                item.projectId,
                                item.messageId,
                                item.title,
                                {
                                  choice: failed?.choice,
                                  freeText: latestText ?? failed?.freeText,
                                },
                              );
                            }
                          : undefined
                      }
                    />
                  </Card>
                );
              })}

              {visibleNeedsYouItems.map((item) => (
                <Card
                  key={`wi-ny-${item.id}`}
                  data-testid={`triage-work-item-${item.id}`}
                  padding="md"
                  className="space-y-2.5 border-l-2 border-l-[var(--gs-warning)]"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        rightDockActions?.openRightDockPane({
                          kind: "work_item",
                          payload: { projectId: item.projectId, itemId: item.id },
                        })
                      }
                      className="text-left text-[13.5px] font-semibold text-[var(--gs-text-strong)] hover:underline"
                    >
                      #{item.number} {item.title}
                    </button>
                    <Badge tone="warning" size="sm">
                      待我答复
                    </Badge>
                  </div>
                  {item.needsYouPayload?.question && (
                    <p className="text-[12.5px] leading-5 text-[var(--gs-text-secondary)]">
                      {item.needsYouPayload.question}
                    </p>
                  )}
                  <div className="flex flex-wrap gap-2">
                    {(item.needsYouPayload?.options ?? []).map((opt, idx) => (
                      <Button
                        key={opt.id}
                        variant={idx === 0 ? "primary" : "ghost"}
                        size="sm"
                        onClick={() =>
                          void api
                            .answerWorkItemDecision(item.projectId, item.id, {
                              choice: opt.label,
                            })
                            .then(() => {
                              pushResolved(item.id, item.title, opt.label);
                              bumpWorkItemsVersion(item.projectId);
                              return loadPersonalInbox();
                            })
                        }
                      >
                        {opt.label}
                      </Button>
                    ))}
                  </div>
                </Card>
              ))}

              {visibleProposals.map((p) => (
                <Card
                  key={`prop-${p.id}`}
                  data-testid={`triage-proposal-${p.id}`}
                  padding="md"
                  className="space-y-2"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex min-w-0 flex-wrap items-center gap-2">
                      <Badge tone="accent" size="sm">
                        成员提议
                      </Badge>
                      <span className="font-semibold text-[13px] text-[var(--gs-text-strong)]">
                        {p.displayName}
                      </span>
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
                    <div className="flex shrink-0 items-center gap-1.5">
                      <Button
                        variant="primary"
                        size="sm"
                        data-testid={`triage-proposal-approve-${p.id}`}
                        disabled={resolvingId === p.id}
                        onClick={() => {
                          setResolvingId(p.id);
                          void api
                            .decideOrgMemberProposal(p.projectId, p.id, {
                              decision: "approved",
                            })
                            .then(() => {
                              pushResolved(p.id, p.displayName, "已批准创建");
                              return loadPersonalInbox();
                            })
                            .catch((err) =>
                              setError(err instanceof Error ? err.message : "审批成员提议失败"),
                            )
                            .finally(() => setResolvingId(null));
                        }}
                      >
                        批准创建
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        data-testid={`triage-proposal-reject-${p.id}`}
                        disabled={resolvingId === p.id}
                        onClick={() => {
                          setResolvingId(p.id);
                          void api
                            .decideOrgMemberProposal(p.projectId, p.id, {
                              decision: "rejected",
                            })
                            .then(() => {
                              pushResolved(p.id, p.displayName, "已拒绝");
                              return loadPersonalInbox();
                            })
                            .catch((err) =>
                              setError(err instanceof Error ? err.message : "拒绝成员提议失败"),
                            )
                            .finally(() => setResolvingId(null));
                        }}
                      >
                        拒绝
                      </Button>
                    </div>
                  </div>
                  {p.purposeMd && (
                    <p className="break-words text-[12px] text-[var(--gs-text-secondary)]">
                      {p.purposeMd}
                    </p>
                  )}
                </Card>
              ))}

              {visibleEvolutions.length > 0 && (
                <section data-testid="triage-evolution-section" className="space-y-3">
                  <div className="inline-flex items-center gap-1.5 text-[11.5px] font-medium text-[var(--gs-text-muted)]">
                    <span>系统自进化提案（{visibleEvolutions.length}）</span>
                    <StudioHelpTip
                      testId="triage-evolution-help"
                      title={UI_HELP_COPY.evolutionProposal.title}
                      content={UI_HELP_COPY.evolutionProposal.body}
                    />
                  </div>
                  {visibleEvolutions.map((evo) => (
                    <Card
                      key={evo.id}
                      data-testid={`triage-evolution-${evo.id}`}
                      padding="md"
                      className="space-y-2.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          {evo.projectName && (
                            <Badge tone="neutral" size="sm">
                              {evo.projectName}
                            </Badge>
                          )}
                          <Badge tone="neutral" size="sm">
                            {PROPOSAL_KIND_LABELS[evo.proposalKind] ?? evo.proposalKind}
                          </Badge>
                          <Badge
                            tone={
                              evo.verificationStatus === "passed"
                                ? "success"
                                : evo.verificationStatus === "failed"
                                  ? "danger"
                                  : "neutral"
                            }
                            size="sm"
                          >
                            {evo.verificationStatus === "passed"
                              ? "沙箱干跑已通过"
                              : evo.verificationStatus === "failed"
                                ? "校验未通过"
                                : "待校验"}
                          </Badge>
                          <StudioHelpTip
                            testId={`triage-dryrun-help-${evo.id}`}
                            title={UI_HELP_COPY.sandboxDryRun.title}
                            content={UI_HELP_COPY.sandboxDryRun.body}
                          />
                        </div>
                        {evo.projectId && (
                          <button
                            type="button"
                            onClick={() =>
                              openProjectChat(evo.projectId!, {
                                navigationMode: "drill",
                              })
                            }
                            className="inline-flex items-center gap-1 text-[11.5px] text-[var(--gs-text-muted)] hover:text-[var(--gs-text-strong)] hover:underline"
                          >
                            <span>进入项目</span>
                            <StudioIcon name="arrow-right" size="xs" />
                          </button>
                        )}
                      </div>
                      <div>
                        <h3 className="text-[13.5px] font-semibold text-[var(--gs-text-strong)]">
                          {evo.title}
                        </h3>
                        <p className="mt-1 text-[12px] leading-5 text-[var(--gs-text-secondary)]">
                          {evo.rationaleMd}
                        </p>
                        {evo.verificationLog && (
                          <div className="mt-1.5 font-mono text-[11px] text-[var(--gs-text-muted)]">
                            校验日志：{evo.verificationLog}
                          </div>
                        )}
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <Button
                          variant="primary"
                          size="sm"
                          data-testid={`triage-evo-approve-${evo.id}`}
                          disabled={resolvingId === evo.id}
                          onClick={() =>
                            void handleEvolutionDecision(evo.id, evo.title, "approve")
                          }
                        >
                          批准生效
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          data-testid={`triage-evo-reject-${evo.id}`}
                          disabled={resolvingId === evo.id}
                          onClick={() =>
                            void handleEvolutionDecision(evo.id, evo.title, "reject")
                          }
                        >
                          忽略此提案
                        </Button>
                      </div>
                    </Card>
                  ))}
                </section>
              )}

              {legacyCount > 0 && <InboxCardsView compact />}

              {needsYouPaneEmpty && !loading && (
                <EmptyState
                  icon="check-circle"
                  title="目前没有需要你拍板的事项"
                  description="当项目遇到阻塞、阶段验收、决策卡或新的成员提议时，会自动汇总到这里。"
                  testId="triage-empty-state"
                  primaryAction={{
                    label: "返回全局总览",
                    onClick: () =>
                      v3 ? v3.openGlobalOverview("all") : setActiveTab("global_board"),
                  }}
                />
              )}
            </div>
          )}

          {effectiveTab === "assigned" && (
            <div className="space-y-2.5">
              {visibleAssignedItems.length === 0 ? (
                <EmptyState
                  icon="check-circle"
                  title="暂无指派给你的工作项"
                  description="当前没有需要你亲自推进的任务。"
                  testId="triage-empty-state"
                />
              ) : (
                visibleAssignedItems.map((item) => (
                  <Card
                    key={`wi-as-${item.id}`}
                    padding="sm"
                    className="flex items-center justify-between gap-3 px-4 py-3"
                  >
                    <button
                      type="button"
                      onClick={() =>
                        rightDockActions?.openRightDockPane({
                          kind: "work_item",
                          payload: { projectId: item.projectId, itemId: item.id },
                        })
                      }
                      className="min-w-0 truncate text-left text-[13px] font-medium text-[var(--gs-text-strong)] hover:underline"
                    >
                      #{item.number} {item.title}
                    </button>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() =>
                        void api
                          .transitionWorkItem(item.projectId, item.id, {
                            expectedVersion: item.version,
                            toStatus: "done",
                          })
                          .then(() => {
                            pushResolved(item.id, item.title, "已标记完成");
                            bumpWorkItemsVersion(item.projectId);
                            return loadPersonalInbox();
                          })
                      }
                    >
                      标记完成
                    </Button>
                  </Card>
                ))
              )}
            </div>
          )}

          {effectiveTab === "unclaimed" && (
            <div className="space-y-2.5">
              {visibleUnclaimedItems.length === 0 ? (
                <EmptyState
                  icon="inbox"
                  title="暂无待认领任务"
                  description="所有工作项均已分配责任人。"
                  testId="triage-empty-state"
                />
              ) : (
                visibleUnclaimedItems.slice(0, 12).map((item) => (
                  <Card
                    key={`wi-uc-${item.id}`}
                    variant="subtle"
                    padding="sm"
                    className="flex items-center justify-between gap-3 px-4 py-2.5"
                  >
                    <button
                      type="button"
                      onClick={() =>
                        rightDockActions?.openRightDockPane({
                          kind: "work_item",
                          payload: { projectId: item.projectId, itemId: item.id },
                        })
                      }
                      className="min-w-0 truncate text-left text-[13px] text-[var(--gs-text)] hover:underline"
                    >
                      #{item.number} {item.title}
                    </button>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() =>
                        void api
                          .claimWorkItem(item.projectId, item.id, item.version)
                          .then(() => {
                            pushResolved(item.id, item.title, "已认领");
                            bumpWorkItemsVersion(item.projectId);
                            return loadPersonalInbox();
                          })
                      }
                    >
                      认领
                    </Button>
                  </Card>
                ))
              )}
            </div>
          )}

          {effectiveTab === "proposals" && (
            <div className="space-y-3">
              {visibleProposals.length === 0 ? (
                <EmptyState
                  icon="users"
                  title="暂无待审批成员提议"
                  description="当项目总管提议扩充机器人或协作者时，会在此显示审批卡片。"
                  testId="triage-empty-state"
                />
              ) : (
                visibleProposals.map((p) => (
                  <Card
                    key={`prop-only-${p.id}`}
                    data-testid={`triage-proposal-${p.id}`}
                    padding="md"
                    className="space-y-2"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex min-w-0 flex-wrap items-center gap-2">
                        <Badge tone="accent" size="sm">
                          成员提议
                        </Badge>
                        <span className="font-semibold text-[13px] text-[var(--gs-text-strong)]">
                          {p.displayName}
                        </span>
                        <span className="truncate text-[11px] text-[var(--gs-text-muted)]">
                          · {p.projectName || p.projectId}
                        </span>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <Button
                          variant="primary"
                          size="sm"
                          data-testid={`triage-proposal-approve-${p.id}`}
                          disabled={resolvingId === p.id}
                          onClick={() => {
                            setResolvingId(p.id);
                            void api
                              .decideOrgMemberProposal(p.projectId, p.id, {
                                decision: "approved",
                              })
                              .then(() => loadPersonalInbox())
                              .finally(() => setResolvingId(null));
                          }}
                        >
                          批准创建
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          data-testid={`triage-proposal-reject-${p.id}`}
                          disabled={resolvingId === p.id}
                          onClick={() => {
                            setResolvingId(p.id);
                            void api
                              .decideOrgMemberProposal(p.projectId, p.id, {
                                decision: "rejected",
                              })
                              .then(() => loadPersonalInbox())
                              .finally(() => setResolvingId(null));
                          }}
                        >
                          拒绝
                        </Button>
                      </div>
                    </div>
                    {p.purposeMd && (
                      <p className="text-[12px] text-[var(--gs-text-secondary)]">
                        {p.purposeMd}
                      </p>
                    )}
                  </Card>
                ))
              )}
            </div>
          )}

          {effectiveTab === "messages" && renderDeliveryAndDigestSection()}

          {recentResolved.length > 0 && (
            <section className="gs-v3-card-subtle px-4 py-3 space-y-1.5" data-testid="triage-recent-resolved">
              <div className="text-[11px] font-medium text-[var(--gs-text-muted)]">
                刚刚处理（{recentResolved.length}）
              </div>
              <div className="flex flex-wrap gap-2">
                {recentResolved.map((r) => (
                  <Badge key={r.id} tone="success" size="sm">
                    {r.title} · {r.label}
                  </Badge>
                ))}
              </div>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}

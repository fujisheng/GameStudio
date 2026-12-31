import { useCallback, useEffect, useMemo, useState } from "react";
import type {
  DirectorDailyDigest,
  ProjectOrgMember,
  SupervisorMission,
} from "@gamestudio/protocol";
import { api } from "../../../lib/api";
import { formatCommTime } from "../../../lib/api-v3/threads";
import { useOptionalRightDockActions } from "../../../lib/right-dock";
import {
  usePendingHiddenInboxIds,
  useSnoozedInboxIds,
} from "../../../lib/v3/inbox-sections";
import {
  PROJECT_WORK_DECISION_SOURCES,
  filterProjectNeedsYouItems,
  type NeedsYouItem,
} from "../../../lib/v3/needs-you";
import { useOptionalWorkspaceV3 } from "../../../lib/v3/workspace-context";
import {
  ChatSenderHeaderLine,
  ChatStreamAvatar,
  resolveOtherHumanOrBotIdentity,
} from "../../chat/ChatSenderIdentity";
import { StudioIcon } from "../../icons";
import { Button } from "../../ui/Button";
import { IconActionButton } from "../../ui/IconActionButton";
import { StatusDot, type StatusDotTone } from "../../ui/StatusDot";
import { formatCompactTokens } from "./OrgMessageCard";
import "../../../styles/v3/comm.css";

const RECENT_COMPLETED_MISSION_WINDOW_MS = 24 * 60 * 60 * 1000;
const STALE_UNBOUND_OPEN_MISSION_MS = 10 * 60 * 1000;

const MISSION_STATUS_PRIORITY: Record<string, number> = {
  blocked: 4,
  awaiting_summary: 3,
  in_progress: 2,
  open: 1,
};

export function formatMissionStatusZh(status: SupervisorMission["status"]): string {
  switch (status) {
    case "blocked":
      return "已受阻";
    case "awaiting_summary":
      return "待汇总";
    case "in_progress":
      return "推进中";
    case "open":
      return "受理中";
    case "completed":
      return "已收口";
    case "canceled":
      return "已取消";
    default:
      return status;
  }
}

export function missionStatusToTone(status: SupervisorMission["status"]): StatusDotTone {
  switch (status) {
    case "blocked":
      return "danger";
    case "awaiting_summary":
      return "warning";
    case "in_progress":
      return "accent";
    case "completed":
      return "success";
    default:
      return "neutral";
  }
}

/**
 * Returns all eligible active missions ordered by status priority & recency,
 * or the single most recent completed mission within 24h when none are active.
 */
export function selectActiveBriefMissions(
  missions: ReadonlyArray<SupervisorMission> | null | undefined,
  referenceNowMs?: number,
): SupervisorMission[] {
  if (!missions || missions.length === 0) return [];
  const nonCanceled = missions.filter((m) => m.status !== "canceled");
  if (nonCanceled.length === 0) return [];

  const nowMs = Date.now();
  const refMs = typeof referenceNowMs === "number" && Number.isFinite(referenceNowMs)
    ? referenceNowMs
    : nowMs;

  const active = nonCanceled
    .filter((m) => {
      if ((MISSION_STATUS_PRIORITY[m.status] ?? 0) <= 0) return false;
      if (m.status === "open" && (m.totalWorkerTokens ?? 0) <= 0) {
        const lastTs = m.updatedAt || m.createdAt || 0;
        if (lastTs > 0 && refMs - lastTs > STALE_UNBOUND_OPEN_MISSION_MS) {
          return false;
        }
      }
      return true;
    })
    .sort((a, b) => {
      const pa = MISSION_STATUS_PRIORITY[a.status] ?? 0;
      const pb = MISSION_STATUS_PRIORITY[b.status] ?? 0;
      if (pb !== pa) return pb - pa;
      return b.updatedAt - a.updatedAt;
    });
  if (active.length > 0) return active;

  const recentCompleted = nonCanceled
    .filter((m) => {
      if (m.status !== "completed") return false;
      if (!m.summaryMessageId && (m.totalWorkerTokens ?? 0) <= 0) return false;
      const ts = m.completedAt ?? m.updatedAt;
      if (!Number.isFinite(ts) || ts <= 0) return false;
      return (
        Math.abs(refMs - ts) <= RECENT_COMPLETED_MISSION_WINDOW_MS ||
        Math.abs(nowMs - ts) <= RECENT_COMPLETED_MISSION_WINDOW_MS
      );
    })
    .sort((a, b) => (b.completedAt ?? b.updatedAt) - (a.completedAt ?? a.updatedAt));
  return recentCompleted[0] ? [recentCompleted[0]] : [];
}

/**
 * Selects the single highest-priority active or recently completed mission (within 24h).
 * Ignores canceled missions so quiet/idle chats never show stale placeholder cards.
 */
export function selectPrimaryBriefMission(
  missions: ReadonlyArray<SupervisorMission> | null | undefined,
  referenceNowMs?: number,
): SupervisorMission | null {
  return selectActiveBriefMissions(missions, referenceNowMs)[0] ?? null;
}

export interface SupervisorBriefCardProps {
  projectId: string;
  directorMember?: ProjectOrgMember | null;
  initialDigest?: DirectorDailyDigest | null;
  needsYouItems?: NeedsYouItem[];
  missions?: ReadonlyArray<SupervisorMission>;
  todaySpendUsd?: number | null;
  defaultCollapsed?: boolean;
  compactInline?: boolean;
  hideMissionSummary?: boolean;
}

/**
 * 纯函数：仅当确实存在需要向制作人汇报的事项（运行中任务、待拍板事项、风险/阻塞、已完成交付或活跃/近期根任务）时返回 true。
 * 无事发生时返回 false，避免在主管对话流中渲染空简报噪声卡片。
 */
export function hasSupervisorBriefEvents(
  digest: DirectorDailyDigest | null | undefined,
  needsYouItems: ReadonlyArray<NeedsYouItem> | undefined,
  missions?: ReadonlyArray<SupervisorMission> | null | undefined,
  opts?: { hideMissionSummary?: boolean },
): boolean {
  const workNeedsYouCount = (needsYouItems ?? []).filter((item) =>
    PROJECT_WORK_DECISION_SOURCES.has(item.source),
  ).length;
  const allowInProgressOnly = !opts?.hideMissionSummary;
  return (
    workNeedsYouCount > 0 ||
    (digest?.needsYou?.length ?? 0) > 0 ||
    (allowInProgressOnly && (digest?.inProgressCount ?? 0) > 0) ||
    (digest?.risksAndBlocked?.length ?? 0) > 0 ||
    (digest?.completed?.length ?? 0) > 0 ||
    selectPrimaryBriefMission(missions, digest?.generatedAt) !== null
  );
}

/**
 * 主管汇报聊天流内嵌简报消息卡（R6 Track 3）：
 * - 移除固定顶置横条，仅在确实有事项需要汇报时作为一条自然对话消息卡呈现在聊天流中；
 * - 零左竖彩条、零杂散边框，带主管 36px 圆形头像与名称，超链接自动打开 RightDock。
 */
export function SupervisorBriefCard({
  projectId,
  directorMember = null,
  initialDigest,
  needsYouItems,
  missions,
  todaySpendUsd,
  defaultCollapsed = true,
  hideMissionSummary = false,
}: SupervisorBriefCardProps) {
  const rightDock = useOptionalRightDockActions();
  const v3 = useOptionalWorkspaceV3();
  const snoozedIds = useSnoozedInboxIds();
  const pendingHiddenIds = usePendingHiddenInboxIds();

  const [digest, setDigest] = useState<DirectorDailyDigest | null>(
    initialDigest ?? null,
  );
  const [loadedMissions, setLoadedMissions] = useState<SupervisorMission[]>(
    missions ? [...missions] : [],
  );
  const [costUsd, setCostUsd] = useState<number | null>(
    todaySpendUsd === undefined ? null : todaySpendUsd,
  );
  const [collapsed, setCollapsed] = useState(defaultCollapsed);
  const [decisionsOpen, setDecisionsOpen] = useState(false);
  const [busyDeliver, setBusyDeliver] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [busyDecisionId, setBusyDecisionId] = useState<string | null>(null);
  const [decisionNoteById, setDecisionNoteById] = useState<Record<string, string>>({});
  const [decisionErrorById, setDecisionErrorById] = useState<Record<string, string>>({});

  const loadBrief = useCallback(async () => {
    try {
      const [digRes, costRes, missionRes] = await Promise.all([
        api.getDirectorDailyDigest(projectId).catch(() => null),
        todaySpendUsd === undefined
          ? api.getProjectOrgCosts(projectId, 1).catch(() => null)
          : Promise.resolve(null),
        missions === undefined && typeof api.listProjectMissions === "function"
          ? api.listProjectMissions(projectId, { limit: 10 }).catch(() => null)
          : Promise.resolve(null),
      ]);
      if (digRes?.digest) setDigest(digRes.digest);
      if (costRes) {
        setCostUsd(costRes.totalCostUsd > 0 ? costRes.totalCostUsd : null);
      }
      if (missions === undefined && Array.isArray(missionRes?.missions)) {
        setLoadedMissions(missionRes.missions);
      }
    } catch {
      // Quiet fallback when optional endpoints are unavailable
    }
  }, [missions, projectId, todaySpendUsd]);

  useEffect(() => {
    if (initialDigest !== undefined) {
      setDigest(initialDigest);
    }
    if (todaySpendUsd !== undefined) {
      setCostUsd(todaySpendUsd);
    }
    if (missions !== undefined) {
      setLoadedMissions([...missions]);
    }
  }, [initialDigest, missions, todaySpendUsd]);

  useEffect(() => {
    if (initialDigest !== undefined) return;
    void loadBrief();
  }, [initialDigest, loadBrief]);

  const effectiveMissions = missions ?? loadedMissions;
  const activeMission = useMemo(
    () =>
      hideMissionSummary
        ? null
        : selectPrimaryBriefMission(effectiveMissions, digest?.generatedAt),
    [digest?.generatedAt, effectiveMissions, hideMissionSummary],
  );

  const effectiveNeedsYou = useMemo(() => {
    if (needsYouItems !== undefined) {
      return needsYouItems.filter((item) =>
        PROJECT_WORK_DECISION_SOURCES.has(item.source),
      );
    }
    return filterProjectNeedsYouItems(v3?.needsYouItems ?? [], projectId, {
      snoozedIds,
      pendingHiddenIds,
    });
  }, [needsYouItems, pendingHiddenIds, projectId, snoozedIds, v3?.needsYouItems]);

  const handleDeliverDigest = async () => {
    setBusyDeliver(true);
    setNotice(null);
    try {
      const res = await api.deliverDirectorDailyDigest(projectId, true);
      setDigest(res.digest);
      setNotice(res.delivered ? "已推送至收件箱" : "当前无总管成员，未推送");
    } catch (err) {
      setNotice(err instanceof Error ? err.message : "推送失败");
    } finally {
      setBusyDeliver(false);
    }
  };

  const handleRespond = async (item: NeedsYouItem, choice: string) => {
    setBusyDecisionId(item.id);
    setDecisionErrorById((prev) => {
      if (!(item.id in prev)) return prev;
      const copy = { ...prev };
      delete copy[item.id];
      return copy;
    });
    try {
      const note = decisionNoteById[item.id]?.trim();
      await item.respond(choice, note || undefined);
      setDecisionNoteById((prev) => {
        if (!(item.id in prev)) return prev;
        const copy = { ...prev };
        delete copy[item.id];
        return copy;
      });
    } catch (err) {
      setDecisionErrorById((prev) => ({
        ...prev,
        [item.id]: err instanceof Error ? err.message : "提交失败，请重试",
      }));
    } finally {
      setBusyDecisionId(null);
    }
  };

  const openItem = (itemId: string) => {
    rightDock?.openRightDockPane({
      kind: "work_item",
      payload: { projectId, itemId },
    });
  };

  if (
    !hasSupervisorBriefEvents(
      digest,
      effectiveNeedsYou,
      hideMissionSummary ? [] : effectiveMissions,
      { hideMissionSummary },
    )
  ) {
    return null;
  }

  const hasDigestContent =
    (digest?.needsYou?.length ?? 0) > 0 ||
    (!hideMissionSummary && (digest?.inProgressCount ?? 0) > 0) ||
    (digest?.risksAndBlocked?.length ?? 0) > 0 ||
    (digest?.completed?.length ?? 0) > 0;
  const showDigestSection = Boolean(digest && hasDigestContent);
  const showPendingBar = !showDigestSection && effectiveNeedsYou.length > 0;
  const showDecisionsSection = decisionsOpen && effectiveNeedsYou.length > 0;
  if (!activeMission && !showDigestSection && !showPendingBar && !showDecisionsSection) {
    return null;
  }
  const missionCoordTokens = activeMission?.totalCoordTokens ?? 0;
  const missionWorkerTokens = activeMission?.totalWorkerTokens ?? 0;
  const missionCachedTokens = activeMission?.totalCachedTokens ?? 0;
  const missionTotalTokens = missionCoordTokens + missionWorkerTokens;
  const missionCacheHitPct =
    missionTotalTokens > 0
      ? Math.min(100, Math.round((missionCachedTokens / missionTotalTokens) * 100))
      : 0;

  const directorIdentity = resolveOtherHumanOrBotIdentity({
    kind: directorMember?.kind ?? "bot",
    displayName: directorMember?.displayName || digest?.directorName || "项目主管",
    roleTitle: directorMember?.title,
    defaultRoleTitle: "项目主管",
    avatar: directorMember?.avatar ?? null,
    defaultAvatarId: "b01",
  });

  const completedCount = digest?.completed.length ?? 0;
  const inProgressCount = digest?.inProgressCount ?? 0;
  const riskCount = digest?.risksAndBlocked.length ?? 0;
  const totalForPct = completedCount + inProgressCount + effectiveNeedsYou.length + riskCount;
  const overviewCard =
    v3?.overview?.projects.find((c) => c.pulse.projectId === projectId) ?? null;
  const overviewProgressPct =
    overviewCard?.milestone?.progressPct ??
    (overviewCard && overviewCard.pulse.totalCount > 0
      ? Math.round((overviewCard.pulse.doneCount / overviewCard.pulse.totalCount) * 100)
      : null);
  const progressPct =
    typeof digest?.projectProgressPct === "number"
      ? digest.projectProgressPct
      : overviewProgressPct !== null
        ? overviewProgressPct
        : totalForPct > 0
          ? Math.round((completedCount / totalForPct) * 100)
          : null;
  const briefTimeLabel = digest?.generatedAt ? formatCommTime(digest.generatedAt) : "";

  const openDirectorProfile = () => {
    if (!directorMember) return;
    rightDock?.openRightDockPane({
      kind: "member_profile",
      title: `${directorMember.displayName} · 档案与设置`,
      payload: {
        projectId,
        memberId: directorMember.memberId,
        initialTab: "profile",
      },
    });
  };

  return (
    <div
      data-testid="supervisor-brief-card"
      data-brief-placement="inline-message"
      className="group gs-msg-enter gs-chat-row flex items-start gap-2.5"
    >
      {directorMember ? (
        <button
          type="button"
          aria-label={`查看 ${directorIdentity.displayName} 资料`}
          onClick={openDirectorProfile}
          className="mt-0.5 shrink-0 rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand)]"
        >
          <ChatStreamAvatar identity={directorIdentity} status="idle" />
        </button>
      ) : (
        <div className="mt-0.5 shrink-0">
          <ChatStreamAvatar identity={directorIdentity} status="idle" />
        </div>
      )}

      <div className="min-w-0 flex-1 space-y-1.5">
        <ChatSenderHeaderLine
          displayName={directorIdentity.displayName}
          roleTitle={directorIdentity.roleTitle}
          timestamp={briefTimeLabel || undefined}
          onClickName={directorMember ? openDirectorProfile : undefined}
        />

        <div className="gs-v2-brief-msg-card rounded-[12px] bg-[var(--muted-fill,var(--gs-surface-subtle))] px-3.5 py-2.5 space-y-2">
          {activeMission ? (
            <div
              data-testid="supervisor-brief-mission-summary"
              className="flex flex-wrap items-center justify-between gap-2 text-[12px] leading-[18px]"
            >
              <div className="flex min-w-0 items-center gap-2">
                <StatusDot tone={missionStatusToTone(activeMission.status)} size={6} />
                <span className="truncate font-medium text-[var(--foreground,var(--gs-text-strong))]">
                  {activeMission.title}
                </span>
                <span className="shrink-0 text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                  {formatMissionStatusZh(activeMission.status)}
                </span>
              </div>
              {missionTotalTokens > 0 || activeMission.totalCostUsd > 0 ? (
                <span
                  data-testid="supervisor-brief-mission-tokens"
                  className="shrink-0 font-mono text-[11px] tabular-nums text-[var(--muted-foreground,var(--gs-text-muted))]"
                >
                  {`协调 ${formatCompactTokens(missionCoordTokens)} / 执行 ${formatCompactTokens(missionWorkerTokens)} Token · 缓存命中 ${missionCacheHitPct}%`}
                  {activeMission.totalCostUsd > 0
                    ? ` · $${activeMission.totalCostUsd.toFixed(2)}`
                    : ""}
                </span>
              ) : null}
            </div>
          ) : null}

          {digest && hasDigestContent ? (
            <section data-testid="supervisor-digest-bar">
              <div className="gs-v2-digest-row">
                <div className="gs-v2-digest-inner">
                  <button
                    type="button"
                    data-testid="supervisor-brief-toggle"
                    aria-expanded={!collapsed}
                    aria-label={collapsed ? "展开简报" : "收起简报"}
                    title={collapsed ? "展开简报" : "收起简报"}
                    onClick={() => setCollapsed((v) => !v)}
                    className="gs-v2-digest-toggle"
                  >
                    <span className="flex min-w-0 items-center gap-1.5 sm:gap-2">
                      <span
                        className={`gs-v2-sup-dot-run ${riskCount > 0 ? "gs-v2-sup-dot-warn" : inProgressCount > 0 ? "gs-v2-sup-dot-active" : "gs-v2-sup-dot-idle"}`}
                        aria-hidden="true"
                      />
                      <span className="truncate font-medium text-[var(--foreground,var(--gs-text-strong))]">
                        <span>项目简报</span>
                        {briefTimeLabel ? (
                          <span className="sm:hidden tabular-nums"> · {briefTimeLabel}</span>
                        ) : null}
                      </span>
                      {progressPct !== null ? (
                        <span
                          data-testid="supervisor-brief-progress-pct"
                          className="shrink-0 font-medium tabular-nums text-[var(--foreground,var(--gs-text-strong))]"
                        >
                          · {progressPct}%
                        </span>
                      ) : null}
                      <span className="hidden sm:inline shrink-0 tabular-nums text-[var(--muted-foreground,var(--gs-text-muted))]">
                        · 完成 {completedCount}
                        {inProgressCount > 0 ? ` · 运行中 ${inProgressCount}` : ""}
                        {riskCount > 0 ? ` · 风险 ${riskCount}` : ""}
                      </span>
                      <span className="inline-flex h-[20px] w-[20px] shrink-0 items-center justify-center rounded-[5px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                        <StudioIcon
                          name="chevron-down"
                          size="xs"
                          className={collapsed ? "transition-transform" : "rotate-180 transition-transform"}
                        />
                      </span>
                    </span>
                  </button>
                  {effectiveNeedsYou.length > 0 ? (
                    <button
                      type="button"
                      data-testid="supervisor-needs-you-toggle"
                      aria-expanded={decisionsOpen}
                      onClick={() => setDecisionsOpen((v) => !v)}
                      className="gs-v2-digest-needs-btn inline-flex h-[24px] shrink-0 items-center gap-1.5 rounded-[6px] px-2 text-[11px] leading-[15px] font-medium whitespace-nowrap transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
                    >
                      <StatusDot tone="warning" size={6} />
                      <span className="tabular-nums">待拍板 {effectiveNeedsYou.length}</span>
                      <StudioIcon
                        name="chevron-down"
                        size="xs"
                        className={decisionsOpen ? "rotate-180 transition-transform" : "transition-transform"}
                      />
                    </button>
                  ) : null}
                </div>
              </div>

              {!collapsed ? (
                <div className="gs-v2-digest-body">
                  <div className="flex w-full flex-col gap-2.5">
                    <div className="gs-v2-digest-grid">
                      <div className="gs-v2-digest-mini">
                        <span>已完成承诺</span>
                        <strong className="font-mono tabular-nums">{completedCount} 项</strong>
                      </div>
                      <div className="gs-v2-digest-mini">
                        <span>进行中任务</span>
                        <strong className="font-mono tabular-nums">{inProgressCount} 项</strong>
                      </div>
                      <div className="gs-v2-digest-mini">
                        <span>风险 / 阻塞</span>
                        <strong className={`font-mono tabular-nums ${riskCount > 0 ? "text-[var(--destructive,var(--gs-danger))]" : ""}`}>
                          {riskCount} 项
                        </strong>
                      </div>
                      <div className="gs-v2-digest-mini">
                        <span>
                          {costUsd !== null ? "今日花费" : `近 ${digest.windowHours}h 工单`}
                        </span>
                        <strong className="font-mono tabular-nums">
                          {costUsd !== null
                            ? `$${costUsd.toFixed(2)}`
                            : `${digest.budgetSummary.ticketsDispatchedInWindow} 张`}
                        </strong>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-start justify-between gap-2 text-[12px] leading-5 text-[var(--muted-foreground,var(--gs-text-secondary))]">
                      <div className="min-w-0 flex-1 space-y-0.5">
                        {digest.completed.length > 0 ? (
                          <div className="flex flex-wrap items-baseline gap-1">
                            <span className="shrink-0">• 已完成：</span>
                            {digest.completed.slice(0, 3).map((item, idx) => (
                              <button
                                key={item.itemId}
                                type="button"
                                onClick={() => openItem(item.itemId)}
                                className="gs-comm-link hover:underline"
                              >
                                WI-{item.number} {item.title}
                                {idx < Math.min(digest.completed.length, 3) - 1 ? "、" : ""}
                              </button>
                            ))}
                          </div>
                        ) : null}
                        {digest.risksAndBlocked.length > 0 ? (
                          <div className="flex flex-wrap items-baseline gap-1">
                            <span className="shrink-0">• 风险提醒：</span>
                            {digest.risksAndBlocked.slice(0, 2).map((item) => (
                              <button
                                key={item.itemId}
                                type="button"
                                onClick={() => openItem(item.itemId)}
                                className="gs-comm-link hover:text-[var(--destructive,var(--gs-danger))] hover:underline"
                              >
                                <span>
                                  WI-{item.number} {item.title}
                                  {item.note ? `（${item.note}）` : ""}
                                </span>
                              </button>
                            ))}
                          </div>
                        ) : null}
                        {digest.completed.length === 0 && digest.risksAndBlocked.length === 0 ? (
                          <div>• 当前有 {inProgressCount} 项任务正在推进。</div>
                        ) : null}
                      </div>

                      <div className="flex shrink-0 items-center gap-0.5">
                        <IconActionButton
                          icon="refresh"
                          size="sm"
                          label="刷新简报"
                          tooltip="刷新简报"
                          onClick={() => void loadBrief()}
                        />
                        <IconActionButton
                          icon="inbox"
                          size="sm"
                          label="推送至收件箱"
                          tooltip="推送至收件箱"
                          loading={busyDeliver}
                          testId="supervisor-digest-deliver-btn"
                          data-variant="ghost"
                          onClick={() => void handleDeliverDigest()}
                        />
                      </div>
                    </div>

                    {notice ? (
                      <div className="text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                        {notice}
                      </div>
                    ) : null}
                  </div>
                </div>
              ) : null}
            </section>
          ) : null}

          {showPendingBar ? (
            <div className="gs-v2-digest-row">
              <button
                type="button"
                data-testid="supervisor-needs-you-toggle"
                aria-expanded={decisionsOpen}
                onClick={() => setDecisionsOpen((v) => !v)}
                className="gs-v2-digest-toggle w-full justify-between"
              >
                <span className="flex min-w-0 items-center gap-2">
                  <StatusDot tone="warning" size={6} />
                  <span className="truncate font-medium text-[var(--foreground,var(--gs-text-strong))] tabular-nums">
                    待你拍板（{effectiveNeedsYou.length} · 已同步收件箱）
                  </span>
                </span>
                <span className="inline-flex shrink-0 items-center gap-1 text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                  <span>{decisionsOpen ? "收起" : "展开"}</span>
                  <StudioIcon
                    name="chevron-down"
                    size="xs"
                    className={decisionsOpen ? "rotate-180 transition-transform" : "transition-transform"}
                  />
                </span>
              </button>
            </div>
          ) : null}

          {decisionsOpen && effectiveNeedsYou.length > 0 ? (
            <section
              data-testid="supervisor-needs-you-queue"
              className="gs-v2-inline-decisions max-h-[min(460px,56vh)] overflow-y-auto gs-scroll-chain-y"
            >
              <div className="flex w-full flex-col gap-2 pb-1">
                <div className="flex items-center gap-1.5 text-[12px] font-semibold text-[var(--muted-foreground,var(--gs-text-muted))] tabular-nums">
                  <StudioIcon name="alert-triangle" size="xs" tone="warning" />
                  <span>待你拍板（{effectiveNeedsYou.length} · 已同步收件箱）</span>
                </div>
                {effectiveNeedsYou.map((item, itemIdx) => {
                  const isBusy = busyDecisionId === item.id;
                  const errMsg = decisionErrorById[item.id];
                  return (
                    <div
                      key={item.id}
                      data-testid={`supervisor-needs-you-item-${item.id}`}
                      className="gs-v2-inline-decision-card gs-squircle"
                    >
                      <div className="flex min-w-0 items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            if (item.source === "work_item" && item.rawEntityId) {
                              openItem(item.rawEntityId);
                            } else {
                              rightDock?.openRightDockPane({
                                kind: "project_overview",
                                title: item.title,
                                payload: { projectId },
                              });
                            }
                          }}
                          className="flex min-w-0 flex-1 items-center gap-2 text-left"
                        >
                          <StatusDot tone="warning" size={6} />
                          {item.itemKey ? (
                            <span className="gs-v2-digest-key shrink-0 font-mono text-[11px] font-semibold tabular-nums">
                              {item.itemKey}
                            </span>
                          ) : null}
                          <span className="min-w-0 truncate text-[13px] font-semibold text-[var(--foreground,var(--gs-text-strong))] hover:underline">
                            {item.title}
                          </span>
                        </button>
                      </div>

                      {item.summary ? (
                        <p className="m-0 text-[12px] leading-[18px] text-[var(--muted-foreground,var(--gs-text-secondary))]">
                          {item.summary}
                        </p>
                      ) : null}

                      <div className="flex flex-wrap items-center gap-2">
                        {item.source === "work_item" || item.source === "dispatch_decision" ? (
                          <input
                            type="text"
                            data-testid={`supervisor-decision-note-${item.id}`}
                            value={decisionNoteById[item.id] ?? ""}
                            onChange={(e) =>
                              setDecisionNoteById((prev) => ({
                                ...prev,
                                [item.id]: e.target.value,
                              }))
                            }
                            placeholder="可选补充说明…"
                            className="gs-ring-hairline h-7 min-w-[180px] flex-1 rounded-[7px] border-0 bg-[var(--page-canvas,var(--gs-surface-subtle))] px-2.5 text-[12px] text-[var(--foreground,var(--gs-text))] outline-none placeholder:text-[var(--muted-foreground,var(--gs-text-muted))] focus:ring-1 focus:ring-[var(--brand,var(--gs-accent))]"
                          />
                        ) : null}

                        <div className="flex min-w-[172px] shrink-0 flex-wrap items-center justify-end gap-1.5">
                          {item.options.length > 0 ? (
                            item.options.map((opt) => (
                              <Button
                                key={opt.value}
                                variant={
                                  opt.tone === "primary"
                                    ? itemIdx === 0
                                      ? "primary"
                                      : "secondary"
                                    : opt.tone === "danger"
                                      ? "danger"
                                      : "secondary"
                                }
                                size="sm"
                                disabled={isBusy}
                                loading={isBusy}
                                testId={`supervisor-decision-opt-${item.id}-${opt.value}`}
                                onClick={() => void handleRespond(item, opt.value)}
                              >
                                {opt.label}
                              </Button>
                            ))
                          ) : (
                            <Button
                              variant={itemIdx === 0 ? "primary" : "secondary"}
                              size="sm"
                              disabled={isBusy}
                              loading={isBusy}
                              onClick={() => void handleRespond(item, "")}
                            >
                              确认处理
                            </Button>
                          )}
                        </div>
                      </div>

                      {errMsg ? (
                        <div role="alert" className="text-[11px] text-[var(--destructive,var(--gs-danger))]">
                          {errMsg}
                        </div>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            </section>
          ) : null}
        </div>
      </div>
    </div>
  );
}

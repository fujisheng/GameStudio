import { useMemo } from "react";
import type { OrgMessage, SupervisorMission } from "@gamestudio/protocol";
import { useOptionalRightDockActions } from "../../../lib/right-dock";
import {
  extractDependencyProgress,
  isTerminalActiveTaskStatus,
  normalizeActiveTaskStatus,
} from "../../../lib/v3/active-task-status";
import {
  looksLikeExploreProgressText,
} from "../../../lib/v3/chat-message-evolution";
import { StatusDot, type StatusDotTone } from "../../ui/StatusDot";

export interface ActiveTasksStatusCardProps {
  projectId: string;
  activeCapsuleMessages: ReadonlyArray<OrgMessage>;
  missions: ReadonlyArray<SupervisorMission>;
  convergedPlanIds?: ReadonlySet<string>;
  convergedExploreTitles?: ReadonlySet<string>;
  convergedExploreLatestAt?: number | null;
  terminalJobIds?: ReadonlySet<string>;
  liveJobStatuses?: ReadonlyMap<string, string>;
  onOpenAgentSession?: (jobId: string) => void;
  onOpenExplorePlan?: (planId: string) => void;
  onOpenReport?: (taskId: string) => void;
  onOpenWorkItem?: (workItemId: string) => void;
  onJumpToMessage?: (messageId: string) => void;
}

interface NormalizedActiveTask {
  key: string;
  jobId: string | null;
  planId: string | null;
  reportId: string | null;
  workItemId: string | null;
  sourceMessageId: string | null;
  createdAt: number | null;
  isExploreHint: boolean;
  title: string;
  status: string;
  statusLabel: string;
  tone: StatusDotTone;
  pulse: boolean;
  isWaiting: boolean;
  isExecuting: boolean;
  progressPercent: number | null;
}

function readStr(obj: Record<string, unknown>, keys: readonly string[]): string | null {
  for (const key of keys) {
    const val = obj[key];
    if (typeof val === "string" && val.trim()) return val.trim();
  }
  return null;
}

function extractProgressPercent(rec: Record<string, unknown>): number | null {
  const direct = rec.progressPercent ?? rec.progress;
  if (typeof direct === "number" && Number.isFinite(direct)) {
    return Math.max(0, Math.min(100, Math.round(direct <= 1 && direct > 0 ? direct * 100 : direct)));
  }
  const checkout = rec.checkoutProgress;
  if (checkout && typeof checkout === "object") {
    const pct = (checkout as { percent?: unknown }).percent;
    if (typeof pct === "number" && Number.isFinite(pct)) {
      return Math.max(0, Math.min(100, Math.round(pct)));
    }
  }
  return null;
}

function normalizeTitleKey(raw: string): string {
  return raw.replace(/\s+/g, "").toLowerCase();
}

/**
 * 统一「当前执行任务」动态状态卡：
 * - 将所有并行/串行活跃任务（活跃 progress_capsule + 活跃 mission）收敛为唯一一张动态更新卡片；
 * - 显式映射全部等待态（等待前置 / 排队中 / 等待执行），禁止 fallthrough 成绿点脉冲「执行中」；
 * - 探索/创意方案就绪后自动收敛移出，无 jobId 但有 planId / reportId / workItemId 时仍支持点击打开；
 * - 严格遵守 Quiet Style v4（发丝环边框、零左竖条、零硬编码 hex）。
 */
export function ActiveTasksStatusCard({
  projectId,
  activeCapsuleMessages,
  missions,
  convergedPlanIds,
  convergedExploreTitles,
  convergedExploreLatestAt = null,
  terminalJobIds,
  liveJobStatuses,
  onOpenAgentSession,
  onOpenExplorePlan,
  onOpenReport,
  onOpenWorkItem,
  onJumpToMessage,
}: ActiveTasksStatusCardProps) {
  const rightDock = useOptionalRightDockActions();

  const activeItems = useMemo<NormalizedActiveTask[]>(() => {
    const byKey = new Map<string, NormalizedActiveTask>();
    const titleToKey = new Map<string, string>();
    let hasCapsuleTask = false;

    const isConvergedByPlan = (
      planId: string | null,
      jobId: string | null,
      titleKey: string,
      createdAt: number | null,
      isExploreHint: boolean,
    ): boolean => {
      if (planId && convergedPlanIds?.has(planId)) return true;
      if (jobId && convergedPlanIds?.has(jobId)) return true;
      if (!planId && !jobId) {
        if (titleKey && convergedExploreTitles?.has(titleKey)) return true;
        if (
          convergedExploreLatestAt !== null &&
          createdAt !== null &&
          createdAt <= convergedExploreLatestAt &&
          isExploreHint
        ) {
          return true;
        }
      }
      return false;
    };

    const isJobTerminalLive = (jobId: string | null): boolean => {
      if (!jobId) return false;
      if (terminalJobIds?.has(jobId)) return true;
      const liveStatus = liveJobStatuses?.get(jobId);
      return Boolean(liveStatus && isTerminalActiveTaskStatus(liveStatus));
    };

    const upsertItem = (candidate: NormalizedActiveTask) => {
      const titleKey = normalizeTitleKey(candidate.title);
      const isTerminal =
        isTerminalActiveTaskStatus(candidate.status) ||
        isJobTerminalLive(candidate.jobId) ||
        isConvergedByPlan(
          candidate.planId,
          candidate.jobId,
          titleKey,
          candidate.createdAt,
          candidate.isExploreHint,
        );
      const existingKey = byKey.has(candidate.key)
        ? candidate.key
        : titleKey && titleToKey.has(titleKey)
          ? titleToKey.get(titleKey)!
          : null;
      if (isTerminal) {
        if (existingKey) {
          const removed = byKey.get(existingKey);
          byKey.delete(existingKey);
          if (removed) {
            titleToKey.delete(normalizeTitleKey(removed.title));
          }
        }
        return;
      }
      if (existingKey && existingKey !== candidate.key) {
        byKey.delete(existingKey);
      }
      byKey.set(candidate.key, candidate);
      if (titleKey) {
        titleToKey.set(titleKey, candidate.key);
      }
    };

    const sortedCapsules = [...activeCapsuleMessages].sort(
      (a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0),
    );
    for (const msg of sortedCapsules) {
      const payload = (msg.payload ?? {}) as Record<string, unknown>;
      const fallbackPlanId = readStr(payload, ["planId", "explorePlanId", "creativePlanId"]);
      const fallbackReportId = readStr(payload, ["reportId", "reportTaskId", "taskId"]);
      const fallbackWorkItemId =
        readStr(payload, ["workItemId", "itemId", "rootWorkItemId"]) ??
        (typeof msg.workItemId === "string" && msg.workItemId.trim() ? msg.workItemId.trim() : null);
      const rawLists = [
        payload.evolvedSteps,
        payload.steps,
        payload.items,
        payload.agents,
        payload.tickets,
        payload.jobs,
      ];
      let foundStep = false;
      for (const list of rawLists) {
        if (!Array.isArray(list) || list.length === 0) continue;
        foundStep = true;
        for (const raw of list) {
          if (!raw || typeof raw !== "object") continue;
          const rec = raw as Record<string, unknown>;
          const jobId = readStr(rec, ["jobId", "ticketId", "id"]);
          const planId =
            readStr(rec, ["planId", "explorePlanId", "creativePlanId"]) ?? fallbackPlanId;
          const reportId =
            readStr(rec, ["reportId", "reportTaskId", "taskId"]) ?? fallbackReportId;
          const workItemId =
            readStr(rec, ["workItemId", "itemId", "rootWorkItemId"]) ?? fallbackWorkItemId;
          const rawStatus =
            (jobId && liveJobStatuses?.get(jobId)) ||
            readStr(rec, ["ticketStatus", "status", "cardStatus"]) ||
            "in_progress";
          const title =
            readStr(rec, ["title", "taskTitle", "label", "name"]) ||
            readStr(payload, ["title", "label"]) ||
            "执行中任务";
          const titleKey = normalizeTitleKey(title);
          const createdAt = typeof msg.createdAt === "number" ? msg.createdAt : null;
          const modeStr = (readStr(rec, ["mode", "kind", "taskKind"]) ?? readStr(payload, ["mode", "kind", "taskKind"]) ?? "").toLowerCase();
          const isExploreHint =
            modeStr === "explore" ||
            modeStr === "research" ||
            modeStr === "creative_plan" ||
            looksLikeExploreProgressText(title);
          const depProgress = extractDependencyProgress(rec);
          const info = normalizeActiveTaskStatus(rawStatus, depProgress);
          if (
            !isTerminalActiveTaskStatus(rawStatus) &&
            !isJobTerminalLive(jobId) &&
            !isConvergedByPlan(planId, jobId, titleKey, createdAt, isExploreHint)
          ) {
            hasCapsuleTask = true;
          }
          upsertItem({
            key: jobId
              ? `job:${jobId}`
              : planId
                ? `plan:${planId}:${titleKey}`
                : `msg:${msg.id}:${titleKey}`,
            jobId,
            planId,
            reportId,
            workItemId,
            sourceMessageId: msg.id,
            createdAt,
            isExploreHint,
            title,
            status: rawStatus,
            statusLabel: info.label,
            tone: info.tone,
            pulse: info.pulse,
            isWaiting: info.isWaiting,
            isExecuting: info.isExecuting,
            progressPercent: extractProgressPercent(rec),
          });
        }
        break;
      }

      if (!foundStep) {
        const jobId = readStr(payload, ["jobId", "ticketId"]);
        const rawStatus =
          (jobId && liveJobStatuses?.get(jobId)) ||
          readStr(payload, ["cardStatus", "status"]) ||
          "in_progress";
        const title =
          readStr(payload, ["title", "label"]) ||
          msg.subject?.trim() ||
          msg.bodyMd?.trim() ||
          "执行中任务";
        const titleKey = normalizeTitleKey(title);
        const createdAt = typeof msg.createdAt === "number" ? msg.createdAt : null;
        const modeStr = (readStr(payload, ["mode", "kind", "taskKind"]) ?? "").toLowerCase();
        const isExploreHint =
          modeStr === "explore" ||
          modeStr === "research" ||
          modeStr === "creative_plan" ||
          looksLikeExploreProgressText(title);
        const depProgress = extractDependencyProgress(payload);
        const info = normalizeActiveTaskStatus(rawStatus, depProgress);
        if (
          !isTerminalActiveTaskStatus(rawStatus) &&
          !isJobTerminalLive(jobId) &&
          !isConvergedByPlan(fallbackPlanId, jobId, titleKey, createdAt, isExploreHint)
        ) {
          hasCapsuleTask = true;
        }
        upsertItem({
          key: `capsule:${msg.id}`,
          jobId,
          planId: fallbackPlanId,
          reportId: fallbackReportId,
          workItemId: fallbackWorkItemId,
          sourceMessageId: msg.id,
          createdAt,
          isExploreHint,
          title,
          status: rawStatus,
          statusLabel: info.label,
          tone: info.tone,
          pulse: info.pulse,
          isWaiting: info.isWaiting,
          isExecuting: info.isExecuting,
          progressPercent: extractProgressPercent(payload),
        });
      }
    }

    for (const mission of missions) {
      const mRec = mission as unknown as Record<string, unknown>;
      const rawStatus = typeof mission.status === "string" ? mission.status : "";
      if (!rawStatus || isTerminalActiveTaskStatus(rawStatus)) continue;
      const mTitle = readStr(mRec, ["title", "goalSummary", "summary"]) || "推进中任务";
      const mId = readStr(mRec, ["id", "missionId"]) || normalizeTitleKey(mTitle);
      if (hasCapsuleTask && titleToKey.has(normalizeTitleKey(mTitle))) continue;
      const planId = readStr(mRec, ["planId", "explorePlanId", "creativePlanId"]);
      const reportId = readStr(mRec, ["reportId", "reportTaskId", "taskId"]);
      const workItemId = readStr(mRec, ["workItemId", "rootWorkItemId", "itemId"]);
      const depProgress = extractDependencyProgress(mRec);
      const info = normalizeActiveTaskStatus(rawStatus, depProgress);
      upsertItem({
        key: `mission:${mId}`,
        jobId: readStr(mRec, ["jobId", "ticketId"]),
        planId,
        reportId,
        workItemId,
        sourceMessageId: null,
        createdAt: null,
        isExploreHint: looksLikeExploreProgressText(mTitle),
        title: mTitle,
        status: rawStatus,
        statusLabel: info.label,
        tone: info.tone,
        pulse: info.pulse,
        isWaiting: info.isWaiting,
        isExecuting: info.isExecuting,
        progressPercent: extractProgressPercent(mRec),
      });
    }

    return [...byKey.values()];
  }, [
    activeCapsuleMessages,
    convergedExploreLatestAt,
    convergedExploreTitles,
    convergedPlanIds,
    liveJobStatuses,
    missions,
    terminalJobIds,
  ]);

  if (activeItems.length === 0) {
    return null;
  }

  const executingCount = activeItems.filter((it) => it.isExecuting).length;
  const waitingCount = activeItems.filter((it) => it.isWaiting).length;
  const hasExecuting = executingCount > 0;
  const summaryBadgeText =
    executingCount > 0 && waitingCount > 0
      ? `${executingCount} 执行中 · ${waitingCount} 等待`
      : executingCount === 0 && waitingCount > 0
        ? `${activeItems.length} 项等待中`
        : `${activeItems.length} 项进行中`;

  const resolveClickHandler = (item: NormalizedActiveTask): (() => void) | null => {
    if (item.jobId && (onOpenAgentSession || rightDock?.openRightDockPane)) {
      return () => {
        if (onOpenAgentSession) {
          onOpenAgentSession(item.jobId!);
        } else {
          rightDock?.openRightDockPane({
            kind: "worker_session",
            title: item.title,
            payload: { projectId, jobId: item.jobId! },
          });
        }
      };
    }
    if (item.planId && (onOpenExplorePlan || rightDock?.openRightDockPane)) {
      return () => {
        if (onOpenExplorePlan) {
          onOpenExplorePlan(item.planId!);
        } else {
          rightDock?.openRightDockPane({
            kind: "creative_plan",
            title: item.title,
            payload: { projectId, planId: item.planId! },
          });
        }
      };
    }
    if (item.reportId && (onOpenReport || rightDock?.openRightDockPane)) {
      return () => {
        if (onOpenReport) {
          onOpenReport(item.reportId!);
        } else {
          rightDock?.openRightDockPane({
            kind: "task_report",
            title: item.title,
            payload: { projectId, taskId: item.reportId! },
          });
        }
      };
    }
    if (item.workItemId && (onOpenWorkItem || rightDock?.openRightDockPane)) {
      return () => {
        if (onOpenWorkItem) {
          onOpenWorkItem(item.workItemId!);
        } else {
          rightDock?.openRightDockPane({
            kind: "work_item",
            title: item.title,
            payload: { projectId, itemId: item.workItemId! },
          });
        }
      };
    }
    if (item.sourceMessageId && onJumpToMessage) {
      return () => onJumpToMessage(item.sourceMessageId!);
    }
    return null;
  };

  return (
    <section
      data-testid="supervisor-active-tasks-card"
      data-active-task-count={activeItems.length}
      className="gs-ring-hairline overflow-hidden rounded-[12px] bg-[var(--surface,var(--gs-surface-elevated))] px-3.5 py-2.5 space-y-2"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2 text-[12px] font-semibold text-[var(--foreground,var(--gs-text-strong))]">
          <StatusDot
            tone={hasExecuting ? "success" : "neutral"}
            size={6}
            pulse={hasExecuting}
          />
          <span className="truncate">当前执行任务</span>
        </div>
        <span className="shrink-0 rounded-[5px] bg-[var(--muted-fill,var(--gs-surface-subtle))] px-1.5 py-0.5 font-mono text-[11px] tabular-nums text-[var(--muted-foreground,var(--gs-text-muted))]">
          {summaryBadgeText}
        </span>
      </div>

      <div className="space-y-1">
        {activeItems.map((item) => {
          const handleClick = resolveClickHandler(item);
          const clickable = handleClick !== null;
          const rowContent = (
            <>
              <span className="flex min-w-0 flex-1 items-center gap-2">
                <StatusDot tone={item.tone} size={6} pulse={item.pulse} />
                <span className="min-w-0 truncate text-[12px] text-[var(--foreground,var(--gs-text))]">
                  {item.title}
                </span>
              </span>
              <span className="flex shrink-0 items-center gap-2 text-[11px] tabular-nums text-[var(--muted-foreground,var(--gs-text-muted))]">
                {item.progressPercent !== null ? (
                  <span className="font-mono">{item.progressPercent}%</span>
                ) : null}
                <span>{item.statusLabel}</span>
                {clickable ? <span aria-hidden="true">›</span> : null}
              </span>
            </>
          );

          if (handleClick) {
            return (
              <button
                key={item.key}
                type="button"
                data-testid={`active-task-row-${item.jobId ?? item.planId ?? item.reportId ?? item.workItemId ?? item.key}`}
                onClick={handleClick}
                className="flex min-h-[32px] w-full items-center justify-between gap-2 rounded-[7px] border-0 bg-transparent px-2 py-1 text-left transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
              >
                {rowContent}
              </button>
            );
          }

          return (
            <div
              key={item.key}
              className="flex min-h-[30px] items-center justify-between gap-2 rounded-[7px] px-2 py-1"
            >
              {rowContent}
            </div>
          );
        })}
      </div>
    </section>
  );
}

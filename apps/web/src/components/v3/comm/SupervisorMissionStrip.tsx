import { useMemo, useState } from "react";
import type { SupervisorMission } from "@gamestudio/protocol";
import { StudioIcon } from "../../icons";
import { StatusDot } from "../../ui/StatusDot";
import { formatCompactTokens } from "./OrgMessageCard";
import {
  formatMissionStatusZh,
  missionStatusToTone,
  selectActiveBriefMissions,
} from "./SupervisorBriefCard";

export interface SupervisorMissionStripProps {
  missions: ReadonlyArray<SupervisorMission>;
  threadId?: string | null;
  testId: string;
  compactHeaderHeight?: boolean;
  onJumpToMessage?: (messageId: string) => void;
}

/**
 * Quiet top mission strip for supervisor & member chats.
 * - 0 eligible missions: renders nothing
 * - 1 mission: keeps existing single-line desktop / 2-line mobile layout
 * - >=2 missions: upgrades into expandable multi-mission switcher so parallel tasks never hide
 */
export function SupervisorMissionStrip({
  missions,
  threadId = null,
  testId,
  compactHeaderHeight = false,
  onJumpToMessage,
}: SupervisorMissionStripProps) {
  const [expanded, setExpanded] = useState(false);
  const [selectedMissionId, setSelectedMissionId] = useState<string | null>(null);

  const visibleMissions = useMemo(() => {
    const threadMatched = threadId
      ? missions.filter((m) => m.originThreadId === threadId)
      : [];
    const activeInThread = selectActiveBriefMissions(threadMatched);
    if (activeInThread.length > 0) return activeInThread;
    return selectActiveBriefMissions(missions);
  }, [missions, threadId]);

  if (visibleMissions.length === 0) {
    return null;
  }

  const activeMission =
    (selectedMissionId
      ? visibleMissions.find((m) => m.id === selectedMissionId)
      : undefined) ?? visibleMissions[0]!;
  const isMulti = visibleMissions.length >= 2;
  const activeCount = visibleMissions.filter(
    (m) => m.status !== "completed" && m.status !== "canceled",
  ).length;

  const coordTokens = activeMission.totalCoordTokens ?? 0;
  const workerTokens = activeMission.totalWorkerTokens ?? 0;
  const cachedTokens = activeMission.totalCachedTokens ?? 0;
  const totalTokens = coordTokens + workerTokens;
  const coordPct = totalTokens > 0 ? Math.round((coordTokens / totalTokens) * 100) : 0;
  const workerPct = totalTokens > 0 ? Math.max(0, 100 - coordPct) : 0;

  return (
    <div
      data-testid={testId}
      className={`gs-hairline-b flex shrink-0 flex-col bg-[var(--page-canvas,var(--gs-surface))] ${
        !isMulti
          ? compactHeaderHeight
            ? "gap-1 px-3 py-2 text-[11px] sm:h-[32px] sm:flex-row sm:items-center sm:justify-between sm:gap-2 sm:px-4 sm:py-0"
            : "gap-1 px-3 py-2 text-[11px] sm:min-h-[32px] sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-2 sm:px-4 sm:py-1"
          : ""
      }`}
    >
      <div
        className={
          isMulti
            ? `flex flex-col gap-1 px-3 py-2 text-[11px] sm:flex-row sm:items-center sm:justify-between sm:gap-2 sm:px-4 ${
                compactHeaderHeight ? "sm:h-[32px] sm:py-0" : "sm:min-h-[32px] sm:flex-wrap sm:py-1"
              }`
            : "contents"
        }
      >
        {isMulti ? (
          <button
            type="button"
            data-testid="mission-strip-multi-toggle"
            aria-expanded={expanded}
            onClick={() => setExpanded((v) => !v)}
            className="flex min-w-0 items-center gap-1.5 rounded-[5px] border-0 bg-transparent px-1 py-0.5 text-left text-[11px] text-[var(--muted-foreground,var(--gs-text-secondary))] transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
          >
            <StatusDot tone={missionStatusToTone(activeMission.status)} size={6} />
            <span className="shrink-0 font-semibold text-[var(--foreground,var(--gs-text-strong))]">
              {activeCount >= 2 ? `${activeCount} 个进行中任务` : `${visibleMissions.length} 个任务`}
            </span>
            <span className="truncate text-[var(--muted-foreground,var(--gs-text-muted))]">
              · {activeMission.title}
            </span>
            <StudioIcon
              name="chevron-down"
              size="xs"
              className={`shrink-0 text-[var(--faint-foreground,var(--gs-text-subtle))] transition-transform ${
                expanded ? "rotate-180" : ""
              }`}
            />
          </button>
        ) : (
          <span className="flex min-w-0 items-center gap-1.5 text-[var(--muted-foreground,var(--gs-text-secondary))]">
            <StatusDot tone={missionStatusToTone(activeMission.status)} size={6} />
            <span className="truncate font-medium text-[var(--foreground,var(--gs-text-strong))]">
              {activeMission.title}
            </span>
            <span className="shrink-0 text-[var(--muted-foreground,var(--gs-text-muted))]">
              · {formatMissionStatusZh(activeMission.status)}
            </span>
          </span>
        )}

        {totalTokens > 0 || activeMission.totalCostUsd > 0 ? (
          <span
            data-testid="member-chat-mission-tokens"
            className="font-mono text-[11px] leading-[15px] tabular-nums text-[var(--muted-foreground,var(--gs-text-muted))] whitespace-normal sm:shrink-0 sm:whitespace-nowrap"
          >
            {`协调 ${formatCompactTokens(coordTokens)} (${coordPct}%) · 执行 ${formatCompactTokens(workerTokens)} (${workerPct}%)`}
            {cachedTokens > 0 ? ` · 缓存 ${formatCompactTokens(cachedTokens)}` : ""}
            {activeMission.totalCostUsd > 0
              ? ` · $${activeMission.totalCostUsd.toFixed(2)}`
              : ""}
          </span>
        ) : null}
      </div>

      {isMulti && expanded ? (
        <div
          data-testid="mission-strip-multi-list"
          className="gs-hairline-t space-y-1 px-3 py-2 sm:px-4"
        >
          {visibleMissions.map((m) => {
            const isSelected = m.id === activeMission.id;
            return (
              <div
                key={m.id}
                className={`flex items-center justify-between gap-2 rounded-[6px] px-2 py-1 text-[11px] ${
                  isSelected
                    ? "bg-[var(--surface-selected,var(--gs-surface-hover))]"
                    : "hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
                }`}
              >
                <button
                  type="button"
                  onClick={() => {
                    setSelectedMissionId(m.id);
                    setExpanded(false);
                  }}
                  className="flex min-w-0 flex-1 items-center gap-1.5 border-0 bg-transparent p-0 text-left"
                >
                  <StatusDot tone={missionStatusToTone(m.status)} size={6} />
                  <span className="truncate font-medium text-[var(--foreground,var(--gs-text-strong))]">
                    {m.title}
                  </span>
                  <span className="shrink-0 text-[var(--muted-foreground,var(--gs-text-muted))]">
                    · {formatMissionStatusZh(m.status)}
                  </span>
                </button>
                {m.originMessageId && onJumpToMessage ? (
                  <button
                    type="button"
                    onClick={() => {
                      setExpanded(false);
                      onJumpToMessage(m.originMessageId!);
                    }}
                    className="gs-comm-link shrink-0 border-0 bg-transparent px-1 py-0 text-[11px]"
                  >
                    定位 ›
                  </button>
                ) : null}
              </div>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

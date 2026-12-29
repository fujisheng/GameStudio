import { useMemo, useState } from "react";
import { countExecutionBuckets } from "@gamestudio/protocol";
import type { OrgThreadV3 } from "../../../../lib/api-v3/threads";
import {
  CHILD_SESSION_PAGE_STEP,
  formatHonestWorkerBucketLabel,
  formatRelativeCommTime,
  sliceVisibleChildSessions,
  type BotChildWorkerItem,
} from "../../../../lib/v3/chat-bot-tree";
import { StudioIcon } from "../../../icons";
import { Sheet } from "../../../ui/Sheet";
import { StatusDot } from "../../../ui/StatusDot";

export interface MobileCommSubAgentsSheetProps {
  open: boolean;
  onClose: () => void;
  memberDisplayName: string;
  memberRoleTitle?: string;
  isMainActive: boolean;
  selectedThreadId?: string;
  sessions: ReadonlyArray<OrgThreadV3>;
  workers: ReadonlyArray<BotChildWorkerItem>;
  activeWorkerId?: string;
  onSelectMain: () => void;
  onSelectSession: (threadId: string) => void;
  onSelectWorker: (workerId: string) => void;
  onNewSession?: () => void;
  onOpenSpawnModal?: () => void;
}

/**
 * Bottom Sheet opened from the mobile chat header `AI 助手 (N)` pill.
 * Switches cleanly between 主聊天, 子会话 (progressive 3+5), and 并行 AI 助手.
 */
export function MobileCommSubAgentsSheet({
  open,
  onClose,
  memberDisplayName,
  memberRoleTitle,
  isMainActive,
  selectedThreadId,
  sessions,
  workers,
  activeWorkerId,
  onSelectMain,
  onSelectSession,
  onSelectWorker,
  onNewSession,
  onOpenSpawnModal,
}: MobileCommSubAgentsSheetProps) {
  const [extraSessions, setExtraSessions] = useState(0);
  const [extraWorkers, setExtraWorkers] = useState(0);

  const sessionSlice = useMemo(
    () =>
      sliceVisibleChildSessions(
        sessions,
        extraSessions,
        selectedThreadId ?? null,
      ),
    [extraSessions, selectedThreadId, sessions],
  );

  const workerSlice = useMemo(
    () =>
      sliceVisibleChildSessions(
        workers,
        extraWorkers,
        activeWorkerId ?? null,
      ),
    [activeWorkerId, extraWorkers, workers],
  );

  const workerBuckets = useMemo(
    () => countExecutionBuckets(workers.map((w) => w.executionPhase)),
    [workers],
  );
  const bucketLabel = formatHonestWorkerBucketLabel(workerBuckets);

  return (
    <Sheet
      open={open}
      onClose={onClose}
      variant="bottom"
      showHandle
      title={`${memberDisplayName} · 会话与 AI 助手`}
      description={memberRoleTitle || undefined}
      testId="mobile-comm-subagents-sheet"
      bodyClassName="space-y-3 px-3 pb-[max(16px,env(safe-area-inset-bottom,0px))] pt-1"
    >
      <div className="space-y-1">
        <button
          type="button"
          data-testid="mobile-subagents-main"
          data-active={isMainActive && !selectedThreadId ? "true" : "false"}
          onClick={() => {
            onSelectMain();
            onClose();
          }}
          className={`flex min-h-[48px] w-full items-center gap-2.5 rounded-[10px] border-0 px-3 text-left outline-none transition-colors focus-visible:ring-1 focus-visible:ring-[var(--foreground)]/30 ${
            isMainActive && !selectedThreadId
              ? "bg-[var(--surface-selected,var(--gs-sidebar-active))] font-semibold text-[var(--foreground)]"
              : "bg-transparent text-[var(--foreground)] hover:bg-[var(--surface-hover)]"
          }`}
        >
          <StudioIcon name="home" size="sm" className="shrink-0 opacity-75" />
          <span className="min-w-0 flex-1 truncate text-[14px]">主聊天</span>
          {isMainActive && !selectedThreadId ? (
            <StatusDot tone="accent" size={6} />
          ) : null}
        </button>
      </div>

      <div className="gs-hairline-t space-y-1 pt-2.5">
        <div className="flex items-center justify-between px-2 text-[11px] font-medium text-[var(--muted-foreground)]">
          <span>子会话</span>
          <span className="font-mono tabular-nums">{sessions.length}</span>
        </div>
        {sessions.length === 0 ? (
          <div className="px-2 py-2 text-[12px] text-[var(--muted-foreground)]">
            暂无子会话
          </div>
        ) : (
          sessionSlice.visible.map((session) => {
            const active = selectedThreadId === session.id;
            const timeText = formatRelativeCommTime(session.updatedAt);
            const running = session.activeTurnStatus === "running";
            return (
              <button
                key={session.id}
                type="button"
                data-testid={`mobile-subagents-session-${session.id}`}
                data-active={active ? "true" : "false"}
                onClick={() => {
                  onSelectSession(session.id);
                  onClose();
                }}
                className={`flex min-h-[44px] w-full items-center gap-2.5 rounded-[10px] border-0 px-3 text-left outline-none transition-colors focus-visible:ring-1 focus-visible:ring-[var(--foreground)]/30 ${
                  active
                    ? "bg-[var(--surface-selected,var(--gs-sidebar-active))] font-semibold text-[var(--foreground)]"
                    : "bg-transparent text-[var(--muted-foreground)] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]"
                }`}
              >
                <StudioIcon name="message" size="sm" className="shrink-0 opacity-75" />
                <span className="min-w-0 flex-1 truncate text-[13px]">
                  {session.title || (session.kind === "item" ? "工作项会话" : "1v1 会话")}
                </span>
                {running ? (
                  <StudioIcon
                    name="loader"
                    size="xs"
                    spin
                    className="shrink-0 text-[var(--brand,var(--gs-accent))]"
                  />
                ) : timeText ? (
                  <span className="shrink-0 font-mono text-[11px] tabular-nums text-[var(--faint-foreground)]">
                    {timeText}
                  </span>
                ) : null}
              </button>
            );
          })
        )}
        {sessionSlice.hasMore ? (
          <button
            type="button"
            data-testid="mobile-subagents-sessions-more"
            onClick={() => setExtraSessions((n) => n + CHILD_SESSION_PAGE_STEP)}
            className="flex min-h-[44px] w-full items-center rounded-[10px] border-0 bg-transparent px-3 text-left text-[12px] font-medium text-[var(--muted-foreground)]"
          >
            查看更多 ({sessionSlice.hiddenCount})
          </button>
        ) : null}
        {onNewSession ? (
          <button
            type="button"
            data-testid="mobile-subagents-new-session"
            onClick={() => {
              onNewSession();
              onClose();
            }}
            className="flex min-h-[44px] w-full items-center gap-2 rounded-[10px] border-0 bg-transparent px-3 text-left text-[13px] font-medium text-[var(--muted-foreground)] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]"
          >
            <StudioIcon name="plus" size="sm" />
            <span>新建子会话</span>
          </button>
        ) : null}
      </div>

      <div className="gs-hairline-t space-y-1 pt-2.5">
        <div className="flex items-center justify-between px-2 text-[11px] font-medium text-[var(--muted-foreground)]">
          <span>并行 AI 助手</span>
          <span className="font-mono tabular-nums">
            {bucketLabel
              ? `${bucketLabel.text} · ${workers.length}`
              : `${workers.length}`}
          </span>
        </div>
        {workers.length === 0 ? (
          <div className="px-2 py-2 text-[12px] text-[var(--muted-foreground)]">
            当前无并行 AI 助手
          </div>
        ) : (
          workerSlice.visible.map((worker) => {
            const active = activeWorkerId === worker.id;
            const timeText = formatRelativeCommTime(worker.activityTimestamp);
            return (
              <button
                key={worker.id}
                type="button"
                data-testid={`mobile-subagents-worker-${worker.id}`}
                data-worker-running={worker.isRunning ? "true" : "false"}
                onClick={() => {
                  onSelectWorker(worker.id);
                  onClose();
                }}
                className={`flex min-h-[48px] w-full items-center gap-2.5 rounded-[10px] border-0 px-3 text-left outline-none transition-colors focus-visible:ring-1 focus-visible:ring-[var(--foreground)]/30 ${
                  active
                    ? "bg-[var(--surface-selected,var(--gs-sidebar-active))] font-semibold text-[var(--foreground)]"
                    : "bg-transparent text-[var(--foreground)] hover:bg-[var(--surface-hover)]"
                }`}
              >
                <StudioIcon name="cpu" size="sm" className="shrink-0 opacity-75" />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[13px] font-medium leading-[18px]">
                    {worker.title}
                  </div>
                  {worker.liveSummary ? (
                    <div className="truncate text-[11px] leading-[15px] text-[var(--muted-foreground)]">
                      {worker.liveSummary}
                    </div>
                  ) : null}
                </div>
                {worker.isRunning ? (
                  <StudioIcon
                    name="loader"
                    size="xs"
                    spin
                    className="shrink-0 text-[var(--brand,var(--gs-accent))]"
                  />
                ) : worker.isWaitingAuth || worker.isWaitingApproval ? (
                  <StatusDot tone="warning" size={7} />
                ) : worker.isQueued || worker.isRetrying ? (
                  <StudioIcon
                    name="clock"
                    size="xs"
                    className="shrink-0 text-[var(--faint-foreground)]"
                  />
                ) : timeText ? (
                  <span className="shrink-0 font-mono text-[11px] tabular-nums text-[var(--faint-foreground)]">
                    {timeText}
                  </span>
                ) : null}
              </button>
            );
          })
        )}
        {workerSlice.hasMore ? (
          <button
            type="button"
            data-testid="mobile-subagents-workers-more"
            onClick={() => setExtraWorkers((n) => n + CHILD_SESSION_PAGE_STEP)}
            className="flex min-h-[44px] w-full items-center rounded-[10px] border-0 bg-transparent px-3 text-left text-[12px] font-medium text-[var(--muted-foreground)]"
          >
            查看更多 ({workerSlice.hiddenCount})
          </button>
        ) : null}
        {onOpenSpawnModal ? (
          <button
            type="button"
            data-testid="mobile-subagents-spawn-btn"
            onClick={() => {
              onClose();
              onOpenSpawnModal();
            }}
            className="gs-btn-primary mt-1 flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-[10px] px-3 text-[13px] font-medium"
          >
            <StudioIcon name="plus" size="sm" />
            <span>启动新 AI 助手</span>
          </button>
        ) : null}
      </div>
    </Sheet>
  );
}

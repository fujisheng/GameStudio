import { useCallback, useEffect, useState } from "react";
import type { DirectorDailyDigest } from "@gamestudio/protocol";
import { api } from "../../lib/api";
import { useOptionalRightDockActions } from "../../lib/right-dock";
import { StudioIcon } from "../icons";

interface DirectorDigestCardProps {
  projectId: string;
  initialDigest?: DirectorDailyDigest | null;
  compact?: boolean;
}

export function DirectorDigestCard({
  projectId,
  initialDigest = null,
  compact = false,
}: DirectorDigestCardProps) {
  const rightDockActions = useOptionalRightDockActions();
  const [digest, setDigest] = useState<DirectorDailyDigest | null>(initialDigest);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await api.getDirectorDailyDigest(projectId);
      setDigest(res.digest);
    } catch {
      // Quiet fallback if project lacks access
    }
  }, [projectId]);

  useEffect(() => {
    if (!initialDigest) {
      void load();
    } else {
      setDigest(initialDigest);
    }
  }, [initialDigest, load]);

  const handleDeliver = async () => {
    setBusy(true);
    setNotice(null);
    try {
      const res = await api.deliverDirectorDailyDigest(projectId, true);
      setDigest(res.digest);
      setNotice(res.delivered ? "已推送至 Owner 收件箱" : "当前无总管成员，未推送");
    } catch (err) {
      setNotice(err instanceof Error ? err.message : "推送失败");
    } finally {
      setBusy(false);
    }
  };

  if (!digest) return null;

  const openItem = (itemId: string) => {
    rightDockActions?.openRightDockPane({
      kind: "work_item",
      payload: { projectId, itemId },
    });
  };

  return (
    <div
      className="rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface)] p-3.5 space-y-2.5 text-xs"
      data-testid="director-digest-card"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <StudioIcon name="file-text" size="sm" tone="muted" />
          <span className="font-semibold text-[var(--gs-text)] truncate">
            {digest.directorName}日报 · {digest.dateKey}
          </span>
        </div>
        {!compact && (
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={busy}
              onClick={() => void load()}
              className="rounded-md border border-[var(--gs-border)] px-2 py-0.5 text-[10px] text-[var(--gs-text-secondary)]"
            >
              刷新
            </button>
            <button
              type="button"
              data-testid="director-digest-deliver-btn"
              disabled={busy}
              onClick={() => void handleDeliver()}
              className="rounded-md border border-[var(--gs-border-strong)] px-2 py-0.5 text-[10px] font-medium text-[var(--gs-text)]"
            >
              推送至收件箱
            </button>
          </div>
        )}
      </div>

      {notice && <div className="text-[11px] text-[var(--gs-text-muted)]">{notice}</div>}

      <div className="grid gap-2 sm:grid-cols-2">
        <div className="rounded-lg bg-[var(--gs-surface-subtle)] p-2 space-y-1">
          <div className="text-[11px] font-medium text-[var(--gs-warning)]">
            需要你决定 ({digest.needsYou.length})
          </div>
          {digest.needsYou.length === 0 ? (
            <div className="text-[10px] text-[var(--gs-text-muted)]">暂无</div>
          ) : (
            digest.needsYou.map((item) => (
              <button
                key={item.itemId}
                type="button"
                onClick={() => openItem(item.itemId)}
                className="block w-full truncate text-left text-[11px] text-[var(--gs-text)] hover:underline"
              >
                #{item.number} {item.title}
              </button>
            ))
          )}
        </div>

        <div className="rounded-lg bg-[var(--gs-surface-subtle)] p-2 space-y-1">
          <div className="text-[11px] font-medium text-[var(--gs-success)]">
            已完成 ({digest.completed.length})
          </div>
          {digest.completed.length === 0 ? (
            <div className="text-[10px] text-[var(--gs-text-muted)]">暂无</div>
          ) : (
            digest.completed.map((item) => (
              <button
                key={item.itemId}
                type="button"
                onClick={() => openItem(item.itemId)}
                className="block w-full truncate text-left text-[11px] text-[var(--gs-text)] hover:underline"
              >
                #{item.number} {item.title}
                {item.ticketCount ? ` (${item.ticketCount} 工单)` : ""}
              </button>
            ))
          )}
        </div>

        <div className="rounded-lg bg-[var(--gs-surface-subtle)] p-2 space-y-1">
          <div className="text-[11px] font-medium text-[var(--gs-danger)]">
            风险与阻塞 ({digest.risksAndBlocked.length})
          </div>
          {digest.risksAndBlocked.length === 0 ? (
            <div className="text-[10px] text-[var(--gs-text-muted)]">暂无</div>
          ) : (
            digest.risksAndBlocked.map((item) => (
              <button
                key={item.itemId}
                type="button"
                onClick={() => openItem(item.itemId)}
                className="block w-full truncate text-left text-[11px] text-[var(--gs-text)] hover:underline"
              >
                #{item.number} {item.title}
                {item.note ? ` · ${item.note}` : ""}
              </button>
            ))
          )}
        </div>

        <div className="rounded-lg bg-[var(--gs-surface-subtle)] p-2 space-y-1">
          <div className="text-[11px] font-medium text-[var(--gs-text)]">
            进行中 ({digest.inProgressCount})
          </div>
          {digest.slowestInProgress ? (
            <button
              type="button"
              onClick={() => openItem(digest.slowestInProgress!.itemId)}
              className="block w-full truncate text-left text-[11px] text-[var(--gs-text-secondary)] hover:underline"
            >
              最慢：#{digest.slowestInProgress.number} {digest.slowestInProgress.title}（
              {Math.round(digest.slowestInProgress.ageHours ?? 0)}h）
            </button>
          ) : (
            <div className="text-[10px] text-[var(--gs-text-muted)]">暂无进行中任务</div>
          )}
          <div className="text-[10px] text-[var(--gs-text-muted)]">
            近 {digest.windowHours}h 派发 {digest.budgetSummary.ticketsDispatchedInWindow} 张工单
            {digest.budgetSummary.dailyBudgetUsd != null
              ? ` · 日预算 $${digest.budgetSummary.dailyBudgetUsd}`
              : ""}
          </div>
        </div>
      </div>
    </div>
  );
}

import { useCallback, useEffect, useState } from "react";
import type { DirectorDailyDigest } from "@gamestudio/protocol";
import { api } from "../../lib/api";
import { useOptionalRightDockActions } from "../../lib/right-dock";
import { StudioIcon } from "../icons";
import { Button } from "../ui/Button";
import { IconActionButton } from "../ui/IconActionButton";
import { StatusDot } from "../ui/StatusDot";
import "../../styles/v3/preview-team-v2.css";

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
      className="space-y-3 border-t border-[var(--border,var(--gs-border))] pt-4 text-[12px]"
      data-testid="director-digest-card"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <StudioIcon name="file-text" size="sm" tone="muted" />
          <span className="truncate text-[13px] font-semibold text-[var(--foreground,var(--gs-text))]">
            {digest.directorName}日报 · {digest.dateKey}
          </span>
        </div>
        {!compact && (
          <div className="flex items-center gap-1">
            <IconActionButton
              icon="refresh"
              label="刷新日报"
              size="sm"
              disabled={busy}
              onClick={() => void load()}
            />
            <Button
              variant="ghost"
              size="sm"
              testId="director-digest-deliver-btn"
              disabled={busy}
              onClick={() => void handleDeliver()}
            >
              推送至收件箱
            </Button>
          </div>
        )}
      </div>

      {notice && <div className="text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">{notice}</div>}

      <div className="grid gap-x-6 gap-y-3 border-t border-[var(--border,var(--gs-border))] pt-3 sm:grid-cols-2">
        <div className="space-y-1">
          <div className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[var(--warning,var(--gs-warning))]">
            <StatusDot tone="warning" size={6} />
            <span>需要你决定 ({digest.needsYou.length})</span>
          </div>
          {digest.needsYou.length === 0 ? (
            <div className="text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">暂无</div>
          ) : (
            digest.needsYou.map((item) => (
              <button
                key={item.itemId}
                type="button"
                onClick={() => openItem(item.itemId)}
                className="block w-full truncate border-0 bg-transparent p-0 text-left text-[12px] text-[var(--foreground,var(--gs-text))] hover:underline"
              >
                #{item.number} {item.title}
              </button>
            ))
          )}
        </div>

        <div className="space-y-1">
          <div className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[var(--success,var(--gs-success))]">
            <StatusDot tone="success" size={6} />
            <span>已完成 ({digest.completed.length})</span>
          </div>
          {digest.completed.length === 0 ? (
            <div className="text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">暂无</div>
          ) : (
            digest.completed.map((item) => (
              <button
                key={item.itemId}
                type="button"
                onClick={() => openItem(item.itemId)}
                className="block w-full truncate border-0 bg-transparent p-0 text-left text-[12px] text-[var(--foreground,var(--gs-text))] hover:underline"
              >
                #{item.number} {item.title}
                {item.ticketCount ? ` (${item.ticketCount} 工单)` : ""}
              </button>
            ))
          )}
        </div>

        <div className="space-y-1">
          <div className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[var(--destructive,var(--gs-danger))]">
            <StatusDot tone="danger" size={6} />
            <span>风险与阻塞 ({digest.risksAndBlocked.length})</span>
          </div>
          {digest.risksAndBlocked.length === 0 ? (
            <div className="text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">暂无</div>
          ) : (
            digest.risksAndBlocked.map((item) => (
              <button
                key={item.itemId}
                type="button"
                onClick={() => openItem(item.itemId)}
                className="block w-full truncate border-0 bg-transparent p-0 text-left text-[12px] text-[var(--foreground,var(--gs-text))] hover:underline"
              >
                #{item.number} {item.title}
                {item.note ? ` · ${item.note}` : ""}
              </button>
            ))
          )}
        </div>

        <div className="space-y-1">
          <div className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[var(--foreground,var(--gs-text))]">
            <StatusDot tone="neutral" size={6} />
            <span>进行中 ({digest.inProgressCount})</span>
          </div>
          {digest.slowestInProgress ? (
            <button
              type="button"
              onClick={() => openItem(digest.slowestInProgress!.itemId)}
              className="block w-full truncate border-0 bg-transparent p-0 text-left text-[12px] text-[var(--muted-foreground,var(--gs-text-secondary))] hover:underline"
            >
              最慢：#{digest.slowestInProgress.number} {digest.slowestInProgress.title}（
              {Math.round(digest.slowestInProgress.ageHours ?? 0)}h）
            </button>
          ) : (
            <div className="text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">暂无进行中任务</div>
          )}
          <div className="text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))] tabular-nums">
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

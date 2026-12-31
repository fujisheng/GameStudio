import { useMemo } from "react";
import type { OrgMessage, SupervisorMission } from "@gamestudio/protocol";
import { StatusDot, type StatusDotTone } from "../../ui/StatusDot";

export interface ActiveTasksStatusCardProps {
  projectId: string;
  activeCapsuleMessages: ReadonlyArray<OrgMessage>;
  missions: ReadonlyArray<SupervisorMission>;
  onOpenAgentSession?: (jobId: string) => void;
}

interface NormalizedActiveTask {
  key: string;
  jobId: string | null;
  title: string;
  status: string;
  statusLabel: string;
  tone: StatusDotTone;
  progressPercent: number | null;
}

const TERMINAL_STATUSES = new Set([
  "completed",
  "done",
  "merged",
  "failed",
  "error",
  "canceled",
  "cancelled",
  "stopped",
  "resolved",
  "archived",
]);

function readStr(obj: Record<string, unknown>, keys: readonly string[]): string | null {
  for (const key of keys) {
    const val = obj[key];
    if (typeof val === "string" && val.trim()) return val.trim();
  }
  return null;
}

function normalizeStatusInfo(rawStatus: string): { label: string; tone: StatusDotTone } {
  const s = rawStatus.trim().toLowerCase();
  if (s === "waiting_auth_recovery" || s === "blocked" || s === "needs_attention") {
    return { label: "需恢复", tone: "warning" };
  }
  if (s === "waiting_auto_retry" || s === "retrying") {
    return { label: "重试中", tone: "warning" };
  }
  if (s === "reviewing" || s === "awaiting_summary" || s === "ready_to_merge" || s === "merging") {
    return { label: "复核中", tone: "info" };
  }
  if (s === "queued" || s === "pending" || s === "preparing" || s === "starting") {
    return { label: "排队中", tone: "neutral" };
  }
  return { label: "执行中", tone: "success" };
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
 * - 活跃任务为 0 时自动收起（返回 null），不留伪简报占位；
 * - 严格遵守 Quiet Style v4（发丝环边框、零左竖条、零硬编码 hex）。
 */
export function ActiveTasksStatusCard({
  activeCapsuleMessages,
  missions,
  onOpenAgentSession,
}: ActiveTasksStatusCardProps) {
  const activeItems = useMemo<NormalizedActiveTask[]>(() => {
    const byKey = new Map<string, NormalizedActiveTask>();
    const titleToKey = new Map<string, string>();
    let hasCapsuleTask = false;

    const upsertItem = (candidate: NormalizedActiveTask) => {
      const titleKey = normalizeTitleKey(candidate.title);
      const isTerminal = TERMINAL_STATUSES.has(candidate.status.trim().toLowerCase());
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
          const rawStatus =
            readStr(rec, ["ticketStatus", "status", "cardStatus"]) ?? "in_progress";
          const jobId = readStr(rec, ["jobId", "ticketId", "id"]);
          const title =
            readStr(rec, ["title", "taskTitle", "label", "name"]) ||
            readStr(payload, ["title", "label"]) ||
            "执行中任务";
          const info = normalizeStatusInfo(rawStatus);
          if (!TERMINAL_STATUSES.has(rawStatus.trim().toLowerCase())) {
            hasCapsuleTask = true;
          }
          upsertItem({
            key: jobId ? `job:${jobId}` : `msg:${msg.id}:${normalizeTitleKey(title)}`,
            jobId,
            title,
            status: rawStatus,
            statusLabel: info.label,
            tone: info.tone,
            progressPercent: extractProgressPercent(rec),
          });
        }
        break;
      }

      if (!foundStep) {
        const rawStatus = readStr(payload, ["cardStatus", "status"]) ?? "in_progress";
        const title =
          readStr(payload, ["title", "label"]) ||
          msg.subject?.trim() ||
          msg.bodyMd?.trim() ||
          "执行中任务";
        const info = normalizeStatusInfo(rawStatus);
        if (!TERMINAL_STATUSES.has(rawStatus.trim().toLowerCase())) {
          hasCapsuleTask = true;
        }
        upsertItem({
          key: `capsule:${msg.id}`,
          jobId: readStr(payload, ["jobId", "ticketId"]),
          title,
          status: rawStatus,
          statusLabel: info.label,
          tone: info.tone,
          progressPercent: extractProgressPercent(payload),
        });
      }
    }

    for (const mission of missions) {
      const mRec = mission as unknown as Record<string, unknown>;
      const rawStatus = typeof mission.status === "string" ? mission.status : "";
      if (!rawStatus || TERMINAL_STATUSES.has(rawStatus.trim().toLowerCase())) continue;
      // Avoid echoing a generic mission wrapper if active steps already represent the live work
      const mTitle = readStr(mRec, ["title", "goalSummary", "summary"]) || "推进中任务";
      const mId = readStr(mRec, ["id", "missionId"]) || normalizeTitleKey(mTitle);
      if (hasCapsuleTask && titleToKey.has(normalizeTitleKey(mTitle))) continue;
      const info = normalizeStatusInfo(rawStatus);
      upsertItem({
        key: `mission:${mId}`,
        jobId: null,
        title: mTitle,
        status: rawStatus,
        statusLabel: info.label,
        tone: info.tone,
        progressPercent: extractProgressPercent(mRec),
      });
    }

    return [...byKey.values()];
  }, [activeCapsuleMessages, missions]);

  if (activeItems.length === 0) {
    return null;
  }

  return (
    <section
      data-testid="supervisor-active-tasks-card"
      data-active-task-count={activeItems.length}
      className="gs-ring-hairline overflow-hidden rounded-[12px] bg-[var(--surface,var(--gs-surface-elevated))] px-3.5 py-2.5 space-y-2"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2 text-[12px] font-semibold text-[var(--foreground,var(--gs-text-strong))]">
          <StatusDot tone="success" size={6} pulse />
          <span className="truncate">当前执行任务</span>
        </div>
        <span className="shrink-0 rounded-[5px] bg-[var(--muted-fill,var(--gs-surface-subtle))] px-1.5 py-0.5 font-mono text-[11px] tabular-nums text-[var(--muted-foreground,var(--gs-text-muted))]">
          {activeItems.length} 项进行中
        </span>
      </div>

      <div className="space-y-1">
        {activeItems.map((item) => {
          const clickable = Boolean(item.jobId && onOpenAgentSession);
          const rowContent = (
            <>
              <span className="flex min-w-0 flex-1 items-center gap-2">
                <StatusDot tone={item.tone} size={6} pulse={item.tone === "success"} />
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

          if (clickable && item.jobId) {
            return (
              <button
                key={item.key}
                type="button"
                data-testid={`active-task-row-${item.jobId}`}
                onClick={() => onOpenAgentSession?.(item.jobId!)}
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

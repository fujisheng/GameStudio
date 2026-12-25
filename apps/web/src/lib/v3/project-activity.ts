import type { BotTurn, DirectorDailyDigest, WorkItem } from "@gamestudio/protocol";

export type ActivityEntryKind = "report" | "work_item" | "digest" | "turn";

export interface ActivityEntry {
  id: string;
  kind: ActivityEntryKind;
  title: string;
  summary?: string;
  actorName?: string;
  timestamp: number;
  targetId?: string;
}

export interface ActivityReportLike {
  id?: string;
  taskId?: string;
  taskTitle?: string;
  title?: string;
  summary?: string;
  summaryMd?: string;
  executiveSummary?: string;
  roleLabel?: string;
  status?: string;
  updatedAt?: number;
  createdAt?: number;
}

export interface ActivityTurnLike extends Partial<BotTurn> {
  id: string;
  memberName?: string;
  summary?: string;
  createdAt?: number;
}

export interface BuildProjectActivityInput {
  reports?: ReadonlyArray<ActivityReportLike>;
  workItems?: ReadonlyArray<WorkItem>;
  digest?: (Partial<DirectorDailyDigest> & { id?: string; summaryMd?: string; createdAt?: number }) | null;
  turns?: ReadonlyArray<ActivityTurnLike>;
  limit?: number;
}

export function buildProjectActivity(input: BuildProjectActivityInput): ActivityEntry[] {
  const limit = input.limit ?? 12;
  if (limit <= 0) return [];
  const byId = new Map<string, ActivityEntry>();

  for (const r of input.reports ?? []) {
    const rawId = r.id ?? r.taskId;
    if (!rawId) continue;
    const id = `report:${rawId}`;
    if (byId.has(id)) continue;
    const ts = r.updatedAt ?? r.createdAt ?? 0;
    if (ts <= 0) continue;
    byId.set(id, {
      id,
      kind: "report",
      title: r.taskTitle || r.title || "任务报告更新",
      summary: r.summary || r.executiveSummary || r.summaryMd || undefined,
      actorName: r.roleLabel || undefined,
      timestamp: ts,
      targetId: r.taskId ?? r.id,
    });
  }

  for (const wi of input.workItems ?? []) {
    if (wi.archivedAt != null) continue;
    const id = `work_item:${wi.id}`;
    if (byId.has(id)) continue;
    const ts = wi.updatedAt || wi.createdAt || 0;
    if (ts <= 0) continue;
    byId.set(id, {
      id,
      kind: "work_item",
      title: `WI-${wi.number} ${wi.title}`,
      summary: wi.blockedReason || wi.waitingNote || undefined,
      actorName: wi.assignee?.displayName || wi.owner?.displayName || undefined,
      timestamp: ts,
      targetId: wi.id,
    });
  }

  if (input.digest) {
    const d = input.digest;
    const rawId = d.id || d.dateKey || "latest";
    const id = `digest:${rawId}`;
    const ts = d.generatedAt ?? d.createdAt ?? 0;
    if (ts > 0 && !byId.has(id)) {
      const rawSummary =
        d.summaryMd?.trim() ||
        d.markdownSummary?.trim() ||
        (d.needsYou?.length ? `${d.needsYou.length} 项待拍板` : undefined);
      const summary = rawSummary?.replace(/\bitem:(\d+)\b/g, "WI-$1");
      byId.set(id, {
        id,
        kind: "digest",
        title: d.dateKey ? `主管摘要 · ${d.dateKey}` : "主管摘要",
        summary,
        actorName: d.directorName || "主管",
        timestamp: ts,
      });
    }
  }

  for (const t of input.turns ?? []) {
    if (!t.id) continue;
    const id = `turn:${t.id}`;
    if (byId.has(id)) continue;
    const ts = t.endedAt ?? t.updatedAt ?? t.createdAt ?? 0;
    if (ts <= 0) continue;
    byId.set(id, {
      id,
      kind: "turn",
      title: t.memberName || t.memberDisplayName || "成员回合",
      summary: t.summary || t.outputText || undefined,
      actorName: t.memberName || t.memberDisplayName || undefined,
      timestamp: ts,
      targetId: t.triggerItemId ?? undefined,
    });
  }

  return Array.from(byId.values())
    .sort((a, b) => b.timestamp - a.timestamp)
    .slice(0, limit);
}

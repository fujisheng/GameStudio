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

function sanitizeDigestLine(raw: string): string {
  return raw
    .replace(/【(?:需要你决定|已完成|风险与阻塞|进行中)】(?:\(\d+\))?/g, " ")
    .replace(/(?:^|\n)\s*-\s*暂无\s*/g, " ")
    .replace(/(?:^|\n)\s*-\s+/g, " · ")
    .replace(/\bitem:(\d+)\b/g, "WI-$1")
    .replace(/\s*·\s*(?:·\s*)+/g, " · ")
    .replace(/\s+/g, " ")
    .replace(/^[·\s]+|[·\s]+$/g, "")
    .trim();
}

function formatDigestActivitySummary(
  d: Partial<DirectorDailyDigest> & { summaryMd?: string },
): string | undefined {
  if (d.summaryMd?.trim()) {
    const cleaned = sanitizeDigestLine(d.summaryMd);
    return cleaned || undefined;
  }
  const hasStructuredCounts =
    Array.isArray(d.needsYou) ||
    Array.isArray(d.completed) ||
    Array.isArray(d.risksAndBlocked) ||
    typeof d.inProgressCount === "number";
  if (hasStructuredCounts) {
    const parts: string[] = [];
    if (d.needsYou?.length) parts.push(`${d.needsYou.length} 项待拍板`);
    if (typeof d.inProgressCount === "number" && d.inProgressCount > 0) {
      parts.push(`${d.inProgressCount} 项进行中`);
    }
    if (d.completed?.length) parts.push(`${d.completed.length} 项已完成`);
    if (d.risksAndBlocked?.length) parts.push(`${d.risksAndBlocked.length} 项阻塞`);
    if (parts.length > 0) {
      return parts.join(" · ");
    }
  }
  if (d.markdownSummary?.trim()) {
    const cleaned = sanitizeDigestLine(d.markdownSummary);
    return cleaned || undefined;
  }
  return undefined;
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
      const summary = formatDigestActivitySummary(d);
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

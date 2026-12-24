import type { BotTurn } from "@gamestudio/protocol";

export interface DailyTurnCostBucket {
  dateKey: string;
  label: string;
  turns: number;
  heldTurns: number;
  totalTokens: number;
  costUsd: number;
}

const DAY_MS = 86_400_000;

function toLocalDateKey(ts: number): string {
  const d = new Date(ts);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function toLocalShortLabel(ts: number): string {
  const d = new Date(ts);
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

function safeFinite(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

/**
 * 基于 Bot 回合记录的 createdAt 在客户端按自然日聚合成本与回合趋势（api-gaps G-22）。
 * 输出严格按日期从旧到新排列，长度等于 days（最少 1）。
 */
export function buildDailyTurnCostBuckets(
  turns: ReadonlyArray<
    Pick<BotTurn, "createdAt" | "estimatedCostUsd" | "totalTokens" | "status">
  >,
  days = 7,
  nowTs = Date.now(),
): DailyTurnCostBucket[] {
  const windowDays = Math.max(1, Math.floor(Number.isFinite(days) ? days : 7));
  const anchor = new Date(nowTs);
  anchor.setHours(0, 0, 0, 0);
  const todayStartMs = anchor.getTime();

  const buckets: DailyTurnCostBucket[] = [];
  const byKey = new Map<string, DailyTurnCostBucket>();
  for (let i = windowDays - 1; i >= 0; i -= 1) {
    const ts = todayStartMs - i * DAY_MS;
    const key = toLocalDateKey(ts);
    const bucket: DailyTurnCostBucket = {
      dateKey: key,
      label: toLocalShortLabel(ts),
      turns: 0,
      heldTurns: 0,
      totalTokens: 0,
      costUsd: 0,
    };
    buckets.push(bucket);
    byKey.set(key, bucket);
  }

  for (const turn of turns) {
    if (typeof turn.createdAt !== "number" || !Number.isFinite(turn.createdAt)) {
      continue;
    }
    const key = toLocalDateKey(turn.createdAt);
    const bucket = byKey.get(key);
    if (!bucket) continue;
    bucket.turns += 1;
    if (turn.status === "held") {
      bucket.heldTurns += 1;
    }
    bucket.totalTokens += Math.max(0, safeFinite(turn.totalTokens));
    bucket.costUsd += Math.max(0, safeFinite(turn.estimatedCostUsd));
  }

  return buckets;
}

function csvCell(value: string | number | null | undefined): string {
  const raw = value === null || value === undefined ? "" : String(value);
  if (raw.includes(",") || raw.includes('"') || raw.includes("\n") || raw.includes("\r")) {
    return `"${raw.replace(/"/g, '""')}"`;
  }
  return raw;
}

export function formatTurnsCostCsv(turns: ReadonlyArray<BotTurn>): string {
  const header = "turnId,member,trigger,status,tokens,costUsd,durationMs,createdAt";
  const rows = turns.map((t) =>
    [
      csvCell(t.id),
      csvCell(t.memberDisplayName || t.memberId),
      csvCell(t.triggerKind),
      csvCell(t.status),
      csvCell(safeFinite(t.totalTokens)),
      csvCell(safeFinite(t.estimatedCostUsd).toFixed(6)),
      csvCell(safeFinite(t.durationMs)),
      csvCell(
        typeof t.createdAt === "number" && Number.isFinite(t.createdAt)
          ? new Date(t.createdAt).toISOString()
          : "",
      ),
    ].join(","),
  );
  return [header, ...rows].join("\n");
}

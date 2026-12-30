import { useCallback, useEffect, useMemo, useState } from "react";
import type { BotTurn, OrgProjectCostSummary } from "@gamestudio/protocol";
import { api } from "../../../lib/api";
import { useOptionalRightDockActions } from "../../../lib/right-dock";
import { useOptionalStudio } from "../../../lib/store";
import { Button } from "../../ui/Button";
import { EmptyState } from "../../ui/EmptyState";
import { ErrorState } from "../../ui/ErrorState";
import { IconActionButton } from "../../ui/IconActionButton";
import { ProgressBar } from "../../ui/ProgressBar";
import { Skeleton, SkeletonGroup } from "../../ui/Skeleton";
import { StatusDot } from "../../ui/StatusDot";
import { StudioSelect } from "../../ui/StudioSelect";
import { buildDailyTurnCostBuckets, formatTurnsCostCsv } from "./turns-cost-utils";
import "../../../styles/v3/pages.css";

export interface ProjectTurnsCostTrendPanelProps {
  projectId: string;
}

const WINDOW_OPTIONS = [
  { value: "7" as const, label: "近 7 天" },
  { value: "14" as const, label: "近 14 天" },
  { value: "30" as const, label: "近 30 天" },
];

const TURN_STATUS_META: Record<string, { label: string; tone: "success" | "warning" | "danger" | "neutral" }> = {
  completed: { label: "已完成", tone: "success" },
  running: { label: "运行中", tone: "success" },
  held: { label: "已拦截", tone: "warning" },
  failed: { label: "失败", tone: "danger" },
  cancelled: { label: "已取消", tone: "neutral" },
};

function fmtUsd(value: number | null | undefined): string {
  if (typeof value !== "number" || !Number.isFinite(value)) return "$0.00";
  if (value > 0 && value < 0.01) return `$${value.toFixed(4)}`;
  return `$${value.toFixed(2)}`;
}

function fmtTokens(value: number | null | undefined): string {
  if (typeof value !== "number" || !Number.isFinite(value)) return "0";
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}k`;
  return String(Math.round(value));
}

function fmtDuration(ms: number | null | undefined): string {
  if (typeof ms !== "number" || !Number.isFinite(ms) || ms <= 0) return "—";
  if (ms < 1_000) return `${Math.round(ms)}ms`;
  return `${(ms / 1_000).toFixed(1)}s`;
}

/**
 * ext-project-turns-cost · 回合与成本趋势面板（UI v3 P5-B）。
 * 独立于 P5-A 的 OrgCostAndGuardrailsPanel，在其上方提供 7/14/30 日趋势柱状图、KPI 与导出。
 */
export function ProjectTurnsCostTrendPanel({ projectId }: ProjectTurnsCostTrendPanelProps) {
  const studio = useOptionalStudio();
  const rightDock = useOptionalRightDockActions();
  const turnsVersion = studio?.orgTurnsVersionByProject?.[projectId] ?? 0;

  const [windowDays, setWindowDays] = useState<"7" | "14" | "30">("7");
  const [costs, setCosts] = useState<OrgProjectCostSummary | null>(null);
  const [turns, setTurns] = useState<BotTurn[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const daysNum = Number(windowDays);
      const [costRes, turnsRes] = await Promise.all([
        api.getProjectOrgCosts(projectId, daysNum),
        api.listProjectBotTurns(projectId, 100),
      ]);
      setCosts(costRes);
      setTurns(Array.isArray(turnsRes?.turns) ? turnsRes.turns : []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载回合与成本趋势失败");
    } finally {
      setLoading(false);
    }
  }, [projectId, windowDays]);

  useEffect(() => {
    void load();
  }, [load, turnsVersion]);

  const buckets = useMemo(
    () => buildDailyTurnCostBuckets(turns, Number(windowDays)),
    [turns, windowDays],
  );

  const maxBucketCost = useMemo(
    () => Math.max(0.0001, ...buckets.map((b) => b.costUsd)),
    [buckets],
  );
  const maxBucketTurns = useMemo(
    () => Math.max(1, ...buckets.map((b) => b.turns)),
    [buckets],
  );
  const hasAnyBucketData = useMemo(
    () => buckets.some((b) => b.turns > 0 || b.costUsd > 0),
    [buckets],
  );

  const todayCost = buckets[buckets.length - 1]?.costUsd ?? 0;
  const dailyBudget =
    typeof costs?.dailyBudgetUsd === "number" && costs.dailyBudgetUsd > 0
      ? costs.dailyBudgetUsd
      : null;
  const remainingBudgetText =
    dailyBudget !== null
      ? fmtUsd(Math.max(0, dailyBudget - todayCost))
      : "不限";

  const handleExportCsv = () => {
    if (turns.length === 0) return;
    const csv = formatTurnsCostCsv(turns);
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `bot-turns-cost-${projectId}-${windowDays}d.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <section
      data-testid="turns-cost-trend-panel"
      className="space-y-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-[14px] font-semibold text-[var(--foreground,var(--gs-text-strong))]">
            回合与成本趋势
          </h2>
          <p className="text-[12px] text-[var(--muted-foreground,var(--gs-text-muted))]">
            按自然日汇总协调成本与执行开销（前端基于最近回合记录聚合）
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="w-[108px] shrink-0">
            <StudioSelect
              ariaLabel="成本统计时间窗口"
              testId="turns-cost-window-select"
              size="sm"
              value={windowDays}
              onChange={(next) => setWindowDays(next as "7" | "14" | "30")}
              options={WINDOW_OPTIONS}
            />
          </div>
          <Button
            variant="ghost"
            size="sm"
            leadingIcon="download"
            disabled={turns.length === 0}
            onClick={handleExportCsv}
            data-testid="turns-cost-export-csv-btn"
          >
            导出 CSV
          </Button>
          <IconActionButton
            icon="refresh"
            label="刷新成本趋势"
            size="sm"
            onClick={() => void load()}
          />
        </div>
      </div>

      {error ? (
        <ErrorState
          title="成本趋势加载失败"
          message={error}
          onRetry={() => void load()}
          testId="turns-cost-error-state"
        />
      ) : loading ? (
        <SkeletonGroup label="加载成本趋势中">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Skeleton variant="rect" height={72} />
            <Skeleton variant="rect" height={72} />
            <Skeleton variant="rect" height={72} />
            <Skeleton variant="rect" height={72} />
          </div>
          <Skeleton variant="rect" height={160} />
        </SkeletonGroup>
      ) : (
        <>
          <div
            className="grid grid-cols-2 divide-y divide-[var(--border,var(--gs-border))] border-y border-[var(--border,var(--gs-border))] lg:grid-cols-4 lg:divide-x lg:divide-y-0"
            data-testid="turns-cost-kpis"
          >
            <div className="flex min-w-0 flex-col gap-1 px-3 py-3 first:pl-0">
              <span className="gs-v3-kpi-label">{windowDays} 日累计成本</span>
              <span className="gs-v3-kpi-value">{fmtUsd(costs?.totalCostUsd)}</span>
              <span className="gs-v3-tabular text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                协调占比 {typeof costs?.overheadRatioPct === "number" ? `${costs.overheadRatioPct.toFixed(1)}%` : "0.0%"}
              </span>
            </div>
            <div className="flex min-w-0 flex-col gap-1 px-3 py-3 first:pl-0">
              <span className="gs-v3-kpi-label">协调回合数</span>
              <span className="gs-v3-kpi-value">{costs?.coordinationTurns ?? turns.length}</span>
              <span className="gs-v3-tabular text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                协调 Token {fmtTokens(costs?.coordinationTokens)}
              </span>
            </div>
            <div className="flex min-w-0 flex-col gap-1 px-3 py-3 first:pl-0">
              <span className="gs-v3-kpi-label">拦截 / 暂停回合</span>
              <span className="gs-v3-kpi-value">{costs?.heldTurns ?? turns.filter((t) => t.status === "held").length}</span>
              <span className="text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                触发护栏自动挂起
              </span>
            </div>
            <div className="flex min-w-0 flex-col gap-1 px-3 py-3 first:pl-0">
              <span className="gs-v3-kpi-label">今日预算余量</span>
              <span className="gs-v3-kpi-value">{remainingBudgetText}</span>
              <span className="gs-v3-tabular text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                {dailyBudget !== null ? `日限额 ${fmtUsd(dailyBudget)}` : "未配置日限额"}
              </span>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-6 border-b border-[var(--border,var(--gs-border))] pb-4 lg:grid-cols-3">
            <div className="min-w-0 lg:col-span-2" data-testid="turns-cost-daily-chart">
              <div className="mb-1">
                <h3 className="text-[13px] font-semibold text-[var(--foreground,var(--gs-text-strong))]">
                  每日成本与回合趋势
                </h3>
                <p className="text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                  {`展示近 ${windowDays} 个自然日的预估成本分布`}
                </p>
              </div>
              {!hasAnyBucketData ? (
                <div className="py-6">
                  <EmptyState
                    icon="activity"
                    title="暂无回合消耗记录"
                    description="当项目 Bot 开始协作处理任务或回答 @ 提及时，这里会自动汇总每日成本趋势。"
                  />
                </div>
              ) : (
                <div className="mt-4 flex items-end gap-2" style={{ height: 148 }}>
                  {buckets.map((bucket) => {
                    const useTurnsRatio = maxBucketCost <= 0.0001 || (bucket.costUsd === 0 && bucket.turns > 0);
                    const pct = useTurnsRatio
                      ? Math.round((bucket.turns / maxBucketTurns) * 100)
                      : Math.round((bucket.costUsd / maxBucketCost) * 100);
                    const barHeight = bucket.turns > 0 || bucket.costUsd > 0 ? Math.max(8, pct) : 2;
                    return (
                      <div
                        key={bucket.dateKey}
                        data-testid={`turns-cost-bucket-${bucket.dateKey}`}
                        title={`${bucket.dateKey}: ${bucket.turns} 回合 · ${fmtUsd(bucket.costUsd)} · ${fmtTokens(bucket.totalTokens)} tokens`}
                        className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1.5"
                      >
                        <span className="gs-v3-tabular truncate text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                          {bucket.costUsd > 0 ? fmtUsd(bucket.costUsd) : bucket.turns > 0 ? `${bucket.turns}次` : ""}
                        </span>
                        <div className="gs-v3-chart-track flex-1" style={{ maxHeight: 100 }}>
                          <div
                            className={`gs-v3-chart-bar ${
                              bucket.heldTurns > 0
                                ? "gs-v3-chart-bar-warning"
                                : bucket.turns === 0 && bucket.costUsd === 0
                                  ? "gs-v3-chart-bar-muted"
                                  : ""
                            }`}
                            style={{ height: `${barHeight}%` }}
                          />
                        </div>
                        <span className="gs-v3-tabular text-[11px] text-[var(--faint-foreground,var(--gs-text-subtle))]">
                          {bucket.label}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="min-w-0" data-testid="turns-cost-by-member">
              <div className="mb-1">
                <h3 className="text-[13px] font-semibold text-[var(--foreground,var(--gs-text-strong))]">
                  按成员分布
                </h3>
                <p className="text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                  累计成本占比
                </p>
              </div>
              {!costs?.byMember?.length ? (
                <div className="py-6 text-center text-[12px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                  暂无成员消耗数据
                </div>
              ) : (
                <div className="mt-3 space-y-3">
                  {costs.byMember.slice(0, 6).map((m) => {
                    const total = Math.max(0.0001, costs.totalCostUsd || 0);
                    const pct = Math.min(100, Math.round((m.totalCostUsd / total) * 100));
                    return (
                      <div key={m.memberId} className="space-y-1">
                        <div className="flex items-center justify-between gap-2 text-[12px]">
                          <span className="truncate font-medium text-[var(--foreground,var(--gs-text))]">
                            {m.displayName || m.memberId}
                          </span>
                          <span className="gs-v3-tabular shrink-0 text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                            {fmtUsd(m.totalCostUsd)} · {m.turnCount} 回合
                          </span>
                        </div>
                        <ProgressBar value={pct} max={100} size="sm" tone={m.heldCount > 0 ? "warning" : "accent"} />
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {turns.length > 0 && (
            <div className="space-y-2" data-testid="turns-cost-table">
              <div className="flex flex-wrap items-baseline gap-2 pb-1">
                <span className="text-[13px] font-semibold text-[var(--foreground,var(--gs-text-strong))]">
                  最近回合明细
                </span>
                <span className="text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                  点击任意行在右侧打开回合回放
                </span>
              </div>
              <div className="gs-scroll-chain-x">
                <table className="gs-v3-table">
                  <thead>
                    <tr>
                      <th>成员</th>
                      <th>状态</th>
                      <th>触发</th>
                      <th>Token</th>
                      <th>预估成本</th>
                      <th>耗时</th>
                    </tr>
                  </thead>
                  <tbody>
                    {turns.slice(0, 12).map((turn) => {
                      const st = TURN_STATUS_META[turn.status] ?? { label: turn.status, tone: "neutral" as const };
                      return (
                        <tr
                          key={turn.id}
                          data-testid={`turns-cost-row-${turn.id}`}
                          className="cursor-pointer"
                          onClick={() =>
                            rightDock?.openRightDockPane({
                              kind: "bot_turn_replay",
                              payload: {
                                projectId,
                                turnId: turn.id,
                                memberId: turn.memberId,
                              },
                            })
                          }
                        >
                          <td className="font-medium text-[var(--foreground,var(--gs-text-strong))]">
                            {turn.memberDisplayName || turn.memberId}
                          </td>
                          <td>
                            <span className="inline-flex items-center gap-1.5 text-[12px] text-[var(--foreground,var(--gs-text))]">
                              <StatusDot tone={st.tone} size={6} />
                              <span>{st.label}</span>
                            </span>
                          </td>
                          <td className="text-[var(--muted-foreground,var(--gs-text-muted))]">{turn.triggerKind}</td>
                          <td className="gs-v3-tabular">{fmtTokens(turn.totalTokens)}</td>
                          <td className="gs-v3-tabular">{fmtUsd(turn.estimatedCostUsd)}</td>
                          <td className="gs-v3-tabular text-[var(--muted-foreground,var(--gs-text-muted))]">
                            {fmtDuration(turn.durationMs)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}
    </section>
  );
}

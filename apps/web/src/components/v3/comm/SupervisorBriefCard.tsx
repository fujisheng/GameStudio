import { useCallback, useEffect, useState } from "react";
import type { DirectorDailyDigest, ProjectOrgMember } from "@gamestudio/protocol";
import { api } from "../../../lib/api";
import { useOptionalRightDockActions } from "../../../lib/right-dock";
import type { NeedsYouItem } from "../../../lib/v3/needs-you";
import { useOptionalWorkspaceV3 } from "../../../lib/v3/workspace-context";
import { StudioIcon } from "../../icons";
import { Button } from "../../ui/Button";
import { StatusDot } from "../../ui/StatusDot";

export interface SupervisorBriefCardProps {
  projectId: string;
  directorMember?: ProjectOrgMember | null;
  initialDigest?: DirectorDailyDigest | null;
  needsYouItems?: NeedsYouItem[];
  todaySpendUsd?: number | null;
  defaultCollapsed?: boolean;
}

/**
 * 主管汇报置顶简报卡（api-gaps G-02 / G-04）：
 * - 摘要仅来自确定性 `director-digest-service`，不包含让 Superintend 产出方案的入口。
 * - 无成本数据时不伪造美元金额，展示近 24h 工单派发数。
 * - 内联待拍板队列复用 `NeedsYouItem.respond`。
 */
export function SupervisorBriefCard({
  projectId,
  initialDigest,
  needsYouItems,
  todaySpendUsd,
  defaultCollapsed = false,
}: SupervisorBriefCardProps) {
  const rightDock = useOptionalRightDockActions();
  const v3 = useOptionalWorkspaceV3();

  const [digest, setDigest] = useState<DirectorDailyDigest | null>(
    initialDigest ?? null,
  );
  const [costUsd, setCostUsd] = useState<number | null>(
    todaySpendUsd === undefined ? null : todaySpendUsd,
  );
  const [collapsed, setCollapsed] = useState(defaultCollapsed);
  const [busyDeliver, setBusyDeliver] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [busyDecisionId, setBusyDecisionId] = useState<string | null>(null);
  const [decisionNoteById, setDecisionNoteById] = useState<Record<string, string>>({});
  const [decisionErrorById, setDecisionErrorById] = useState<Record<string, string>>({});

  const loadBrief = useCallback(async () => {
    try {
      const [digRes, costRes] = await Promise.all([
        api.getDirectorDailyDigest(projectId).catch(() => null),
        todaySpendUsd === undefined
          ? api.getProjectOrgCosts(projectId, 1).catch(() => null)
          : Promise.resolve(null),
      ]);
      if (digRes?.digest) setDigest(digRes.digest);
      if (costRes) {
        setCostUsd(costRes.totalCostUsd > 0 ? costRes.totalCostUsd : null);
      }
    } catch {
      // Quiet fallback when optional endpoints are unavailable
    }
  }, [projectId, todaySpendUsd]);

  useEffect(() => {
    if (initialDigest !== undefined) {
      setDigest(initialDigest);
    }
    if (todaySpendUsd !== undefined) {
      setCostUsd(todaySpendUsd);
    }
  }, [initialDigest, todaySpendUsd]);

  useEffect(() => {
    if (initialDigest !== undefined) return;
    void loadBrief();
  }, [initialDigest, loadBrief]);

  const effectiveNeedsYou =
    needsYouItems ??
    (v3?.needsYouItems ?? []).filter((item) => item.projectId === projectId);

  const handleDeliverDigest = async () => {
    setBusyDeliver(true);
    setNotice(null);
    try {
      const res = await api.deliverDirectorDailyDigest(projectId, true);
      setDigest(res.digest);
      setNotice(res.delivered ? "已推送至收件箱" : "当前无总管成员，未推送");
    } catch (err) {
      setNotice(err instanceof Error ? err.message : "推送失败");
    } finally {
      setBusyDeliver(false);
    }
  };

  const handleRespond = async (item: NeedsYouItem, choice: string) => {
    setBusyDecisionId(item.id);
    setDecisionErrorById((prev) => {
      if (!(item.id in prev)) return prev;
      const copy = { ...prev };
      delete copy[item.id];
      return copy;
    });
    try {
      const note = decisionNoteById[item.id]?.trim();
      await item.respond(choice, note || undefined);
      setDecisionNoteById((prev) => {
        if (!(item.id in prev)) return prev;
        const copy = { ...prev };
        delete copy[item.id];
        return copy;
      });
    } catch (err) {
      setDecisionErrorById((prev) => ({
        ...prev,
        [item.id]: err instanceof Error ? err.message : "提交失败，请重试",
      }));
    } finally {
      setBusyDecisionId(null);
    }
  };

  const openItem = (itemId: string) => {
    rightDock?.openRightDockPane({
      kind: "work_item",
      payload: { projectId, itemId },
    });
  };

  if (!digest && effectiveNeedsYou.length === 0) {
    return null;
  }

  return (
    <div
      data-testid="supervisor-brief-card"
      className="mx-auto w-full max-w-[760px] space-y-3 px-4 py-3 sm:px-5"
    >
      {digest ? (
        <section className="rounded-[10px] border border-[var(--gs-border)] bg-[var(--gs-card,var(--gs-surface-elevated))] p-3.5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <span className="truncate text-[13px] font-semibold text-[var(--gs-text-strong)]">
                今日项目简报 · {digest.dateKey}
              </span>
              <span className="shrink-0 text-[10px] text-[var(--gs-text-subtle)] tabular-nums">
                {new Date(digest.generatedAt).toLocaleTimeString([], {
                  hour: "2-digit",
                  minute: "2-digit",
                })}{" "}
                更新
              </span>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <Button
                variant="ghost"
                size="sm"
                testId="supervisor-brief-toggle"
                onClick={() => setCollapsed((v) => !v)}
              >
                {collapsed ? "展开简报" : "收起"}
              </Button>
              <Button
                variant="ghost"
                size="sm"
                leadingIcon="refresh"
                onClick={() => void loadBrief()}
              >
                刷新
              </Button>
              <Button
                variant="secondary"
                size="sm"
                testId="supervisor-digest-deliver-btn"
                loading={busyDeliver}
                onClick={() => void handleDeliverDigest()}
              >
                推送至收件箱
              </Button>
            </div>
          </div>

          {notice ? (
            <div className="text-[11px] text-[var(--gs-text-muted)]">{notice}</div>
          ) : null}

          {!collapsed ? (
            <>
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                <div className="rounded-[7px] border border-[var(--gs-border)] bg-[var(--gs-surface-elevated)] px-3 py-2">
                  <div className="text-[9.5px] text-[var(--gs-text-muted)]">已完成承诺</div>
                  <div className="mt-1 flex items-center gap-1.5 font-mono text-[13px] font-semibold text-[var(--gs-text-strong)] tabular-nums">
                    <StatusDot tone="success" size={5} />
                    <span>{digest.completed.length} 项</span>
                  </div>
                </div>
                <div className="rounded-[7px] border border-[var(--gs-border)] bg-[var(--gs-surface-elevated)] px-3 py-2">
                  <div className="text-[9.5px] text-[var(--gs-text-muted)]">进行中任务</div>
                  <div className="mt-1 flex items-center gap-1.5 font-mono text-[13px] font-semibold text-[var(--gs-text-strong)] tabular-nums">
                    <StatusDot tone="accent" size={5} />
                    <span>{digest.inProgressCount} 项</span>
                  </div>
                </div>
                <div className="rounded-[7px] border border-[var(--gs-border)] bg-[var(--gs-surface-elevated)] px-3 py-2">
                  <div className="text-[9.5px] text-[var(--gs-text-muted)]">风险 / 阻塞</div>
                  <div className="mt-1 flex items-center gap-1.5 font-mono text-[13px] font-semibold text-[var(--gs-text-strong)] tabular-nums">
                    <StatusDot tone={digest.risksAndBlocked.length > 0 ? "danger" : "neutral"} size={5} />
                    <span>{digest.risksAndBlocked.length} 项</span>
                  </div>
                </div>
                <div className="rounded-[7px] border border-[var(--gs-border)] bg-[var(--gs-surface-elevated)] px-3 py-2">
                  <div className="text-[9.5px] text-[var(--gs-text-muted)]">
                    {costUsd !== null ? "今日花费" : `近 ${digest.windowHours}h 工单`}
                  </div>
                  <div className="mt-1 flex items-center gap-1.5 font-mono text-[13px] font-semibold text-[var(--gs-text-strong)] tabular-nums">
                    <StatusDot tone="neutral" size={5} />
                    <span>
                      {costUsd !== null
                        ? `$${costUsd.toFixed(2)}`
                        : `${digest.budgetSummary.ticketsDispatchedInWindow} 张`}
                    </span>
                  </div>
                </div>
              </div>

              <div className="space-y-1 text-[11px] leading-5 text-[var(--gs-text-secondary)]">
                {digest.completed.length > 0 ? (
                  <div className="flex flex-wrap items-baseline gap-1">
                    <span className="shrink-0">• 已完成：</span>
                    {digest.completed.slice(0, 3).map((item, idx) => (
                      <button
                        key={item.itemId}
                        type="button"
                        onClick={() => openItem(item.itemId)}
                        className="hover:underline"
                      >
                        WI-{item.number} {item.title}
                        {idx < Math.min(digest.completed.length, 3) - 1 ? "、" : ""}
                      </button>
                    ))}
                  </div>
                ) : null}
                {digest.risksAndBlocked.length > 0 ? (
                  <div className="flex flex-wrap items-baseline gap-1">
                    <span className="shrink-0">• 风险提醒：</span>
                    {digest.risksAndBlocked.slice(0, 2).map((item) => (
                      <button
                        key={item.itemId}
                        type="button"
                        onClick={() => openItem(item.itemId)}
                        className="hover:underline"
                      >
                        WI-{item.number} {item.title}
                        {item.note ? `（${item.note}）` : ""}
                      </button>
                    ))}
                  </div>
                ) : null}
                {effectiveNeedsYou.length > 0 ? (
                  <div>
                    • 拍板说明：下方 {effectiveNeedsYou.length} 项决策确认后，对应成员将继续推进。
                  </div>
                ) : digest.completed.length === 0 && digest.risksAndBlocked.length === 0 ? (
                  <div className="text-[var(--gs-text-muted)]">
                    • 今日暂无新增完成项或阻塞风险。
                  </div>
                ) : null}
              </div>
            </>
          ) : null}
        </section>
      ) : null}

      {effectiveNeedsYou.length > 0 ? (
        <section
          data-testid="supervisor-needs-you-queue"
          className="space-y-2"
        >
          <div className="flex items-center gap-1.5 text-[12px] font-semibold text-[var(--gs-text-strong)] tabular-nums">
            <StudioIcon name="alert-triangle" size="xs" tone="warning" />
            <span>待你拍板（{effectiveNeedsYou.length}）</span>
          </div>
          {effectiveNeedsYou.map((item) => {
            const isBusy = busyDecisionId === item.id;
            const errMsg = decisionErrorById[item.id];
            return (
              <div
                key={item.id}
                data-testid={`supervisor-needs-you-item-${item.id}`}
                className="gs-comm-warning-card rounded-[10px] border bg-[var(--gs-card,var(--gs-surface-elevated))] p-3.5 space-y-2.5"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <StatusDot tone="warning" size={6} />
                  {item.itemKey ? (
                    <span className="shrink-0 font-mono text-[10px] font-semibold text-[var(--gs-warning)]">
                      {item.itemKey}
                    </span>
                  ) : null}
                  <span className="min-w-0 truncate text-[12.5px] font-semibold text-[var(--gs-text-strong)]">
                    {item.title}
                  </span>
                </div>

                {item.summary ? (
                  <p className="text-[11px] leading-5 text-[var(--gs-text-secondary)]">
                    {item.summary}
                  </p>
                ) : null}

                {item.source === "work_item" || item.source === "dispatch_decision" ? (
                  <input
                    type="text"
                    data-testid={`supervisor-decision-note-${item.id}`}
                    value={decisionNoteById[item.id] ?? ""}
                    onChange={(e) =>
                      setDecisionNoteById((prev) => ({
                        ...prev,
                        [item.id]: e.target.value,
                      }))
                    }
                    placeholder="可选补充说明…"
                    className="h-7 w-full rounded-[6px] border border-[var(--gs-border)] bg-[var(--gs-input,var(--gs-composer))] px-2.5 text-[11px] text-[var(--gs-text)] outline-none placeholder:text-[var(--gs-text-subtle)] focus:border-[var(--gs-accent)]"
                  />
                ) : null}

                {errMsg ? (
                  <div role="alert" className="text-[11px] text-[var(--gs-danger)]">
                    {errMsg}
                  </div>
                ) : null}

                <div className="flex flex-wrap items-center gap-2">
                  {item.options.length > 0 ? (
                    item.options.map((opt) => (
                      <Button
                        key={opt.value}
                        variant={
                          opt.tone === "primary"
                            ? "primary"
                            : opt.tone === "danger"
                              ? "danger"
                              : "secondary"
                        }
                        size="md"
                        disabled={isBusy}
                        loading={isBusy}
                        testId={`supervisor-decision-opt-${item.id}-${opt.value}`}
                        onClick={() => void handleRespond(item, opt.value)}
                      >
                        {opt.label}
                      </Button>
                    ))
                  ) : (
                    <Button
                      variant="primary"
                      size="md"
                      disabled={isBusy}
                      loading={isBusy}
                      onClick={() => void handleRespond(item, "")}
                    >
                      确认处理
                    </Button>
                  )}
                </div>
              </div>
            );
          })}
        </section>
      ) : null}
    </div>
  );
}

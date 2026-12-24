import { useCallback, useEffect, useRef, useState } from "react";
import type {
  BotTurn,
  OrgGuardrailConfig,
  OrgGuardrailEvent,
  OrgProjectCostSummary,
} from "@gamestudio/protocol";
import { api } from "../../lib/api";
import {
  formatBotTurnPoolText,
  formatDailyBudgetText,
  type BotTurnPoolSnapshot,
} from "../../lib/org-cost-format";
import {
  buildMemberDisplayMap,
  looksLikeRawMemberId,
  resolveMemberDisplay,
} from "../../lib/member-display";
import { useOptionalRightDockActions } from "../../lib/right-dock";
import { useStudio } from "../../lib/store";
import { StudioSelect } from "../ui/StudioSelect";

interface OrgCostAndGuardrailsPanelProps {
  projectId: string;
  projectName?: string;
  members?: import("@gamestudio/protocol").ProjectOrgMember[];
}

const SEVERITY_STYLE: Record<string, string> = {
  info: "bg-[var(--gs-surface-subtle)] text-[var(--gs-text-secondary)]",
  warning: "bg-[var(--gs-warning-soft)] text-[var(--gs-warning)]",
  critical: "bg-[var(--gs-danger-soft)] text-[var(--gs-danger)]",
};

export function OrgCostAndGuardrailsPanel({
  projectId,
  projectName,
  members = [],
}: OrgCostAndGuardrailsPanelProps) {
  const rightDockActions = useOptionalRightDockActions();
  const studio = useStudio();
  const { orgTurnsVersionByProject } = studio;
  const turnsVer = orgTurnsVersionByProject?.[projectId] ?? 0;
  const memberMap = buildMemberDisplayMap([...members, ...(studio.members ?? [])], {
    currentMemberId: studio.currentMemberId ?? null,
    currentUserId: studio.user?.id ?? null,
    currentUser: studio.user ?? null,
  });

  const [windowDays, setWindowDays] = useState("7");
  const [costs, setCosts] = useState<OrgProjectCostSummary | null>(null);
  const [turns, setTurns] = useState<BotTurn[]>([]);
  const [pool, setPool] = useState<BotTurnPoolSnapshot | null>(null);
  const [guardrailConfig, setGuardrailConfig] = useState<OrgGuardrailConfig | null>(null);
  const [events, setEvents] = useState<OrgGuardrailEvent[]>([]);
  const [error, setError] = useState<string | null>(null);
  const loadSeqRef = useRef(0);

  useEffect(() => {
    setCosts(null);
    setTurns([]);
    setPool(null);
    setGuardrailConfig(null);
    setEvents([]);
    setError(null);
  }, [projectId]);

  const load = useCallback(async () => {
    const seq = ++loadSeqRef.current;
    setError(null);
    try {
      const [cRes, tRes, gRes] = await Promise.all([
        api.getProjectOrgCosts(projectId, Number(windowDays)),
        api.listProjectBotTurns(projectId, 30),
        api.getProjectOrgGuardrails(projectId, 30),
      ]);
      if (seq !== loadSeqRef.current) return;
      setCosts(cRes);
      setTurns(tRes.turns ?? []);
      setPool(tRes.pool ?? null);
      setGuardrailConfig(gRes.config ?? null);
      setEvents(gRes.events ?? []);
    } catch (err) {
      if (seq !== loadSeqRef.current) return;
      setError(err instanceof Error ? err.message : "加载回合成本与护栏数据失败");
    }
  }, [projectId, windowDays]);

  useEffect(() => {
    void load();
  }, [load, turnsVer]);

  const heldEntries = Object.entries(costs?.heldByReason ?? {});

  return (
    <div
      data-testid="org-cost-guardrails-panel"
      className="space-y-4 text-xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <div className="font-semibold text-[var(--gs-text)]">协调成本归因与护栏审计</div>
          {projectName ? (
            <span
              data-testid="org-cost-guardrails-scope-badge"
              className="rounded bg-[var(--gs-surface-subtle)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--gs-text-muted)]"
            >
              项目级 · {projectName}
            </span>
          ) : null}
        </div>
        <div className="w-[116px] shrink-0">
          <StudioSelect
            ariaLabel="统计时间窗口"
            size="sm"
            value={windowDays}
            onChange={setWindowDays}
            options={[
              { value: "1", label: "近 1 天" },
              { value: "7", label: "近 7 天" },
              { value: "30", label: "近 30 天" },
            ]}
          />
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-[var(--gs-danger)] bg-[var(--gs-danger-soft)] px-2.5 py-2 text-[11px] text-[var(--gs-danger)]">
          {error}
        </div>
      )}

      {/* KPI cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
        <div className="rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface)] p-3 space-y-1">
          <div className="text-[10px] text-[var(--gs-text-muted)]">协调成本（Bot 回合）</div>
          <div className="text-base font-semibold text-[var(--gs-text)] tabular-nums">
            ${(costs?.coordinationCostUsd ?? 0).toFixed(4)}
          </div>
          <div className="text-[10px] text-[var(--gs-text-muted)] tabular-nums">
            {costs?.coordinationTurns ?? 0} 回合 · {costs?.coordinationTokens ?? 0} tokens
          </div>
        </div>
        <div className="rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface)] p-3 space-y-1">
          <div className="text-[10px] text-[var(--gs-text-muted)]">执行成本（CLI Worker）</div>
          <div className="text-base font-semibold text-[var(--gs-text)] tabular-nums">
            ${(costs?.executionCostUsd ?? 0).toFixed(4)}
          </div>
          <div className="text-[10px] text-[var(--gs-text-muted)] tabular-nums">
            {costs?.executionTokens ?? 0} tokens
          </div>
        </div>
        <div className="rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface)] p-3 space-y-1">
          <div className="text-[10px] text-[var(--gs-text-muted)]">协调开销占比</div>
          <div className="text-base font-semibold text-[var(--gs-text)] tabular-nums">
            {(costs?.overheadRatioPct ?? 0).toFixed(1)}%
          </div>
          <div className="text-[10px] text-[var(--gs-text-muted)] tabular-nums">
            {formatDailyBudgetText(costs?.dailyBudgetUsd, guardrailConfig?.projectDailyBudgetUsd)}
          </div>
        </div>
        <div className="rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface)] p-3 space-y-1">
          <div className="text-[10px] text-[var(--gs-text-muted)]">拦截回合 / 独立回合池</div>
          <div className="text-base font-semibold text-[var(--gs-text)] tabular-nums">
            {costs?.heldTurns ?? 0}
          </div>
          <div className="text-[10px] text-[var(--gs-text-muted)] tabular-nums">
            {pool || guardrailConfig
              ? formatBotTurnPoolText(pool, guardrailConfig)
              : "独立于 WorkerSlots"}
          </div>
        </div>
      </div>

      {heldEntries.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[10px] text-[var(--gs-text-muted)]">拦截分布：</span>
          {heldEntries.map(([reason, count]) => (
            <span
              key={reason}
              className="rounded border border-[var(--gs-warning)] bg-[var(--gs-warning-soft)] px-2 py-0.5 font-mono text-[10px] text-[var(--gs-warning)]"
            >
              {reason}: {count}
            </span>
          ))}
        </div>
      )}

      {/* Breakdown by member & by item */}
      <div className="grid gap-3 md:grid-cols-2">
        <div className="rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface)] p-3 space-y-2">
          <div className="text-[11px] font-semibold text-[var(--gs-text)]">按成员归因</div>
          {(costs?.byMember ?? []).length === 0 ? (
            <div className="text-[11px] text-[var(--gs-text-muted)]">暂无数据</div>
          ) : (
            <div className="space-y-1.5">
              {costs!.byMember.map((m) => (
                <div
                  key={m.memberId}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] px-2.5 py-1.5 text-[11px]"
                >
                  <div className="min-w-0">
                    <span className="font-medium text-[var(--gs-text)]">
                      {resolveMemberDisplay(m.memberId, memberMap, {
                        preferredName: looksLikeRawMemberId(m.displayName) ? null : m.displayName,
                        kind: m.kind,
                        currentMemberId: studio.currentMemberId ?? null,
                      }).displayName}
                    </span>
                    <span className="ml-1.5 text-[10px] text-[var(--gs-text-muted)]">
                      {m.turnCount} 回合{m.heldCount > 0 ? ` · ${m.heldCount} 拦截` : ""}
                    </span>
                  </div>
                  <span className="font-mono text-[10px] text-[var(--gs-text)] tabular-nums">
                    协调 ${m.coordinationCostUsd.toFixed(4)} / 总 ${m.totalCostUsd.toFixed(4)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface)] p-3 space-y-2">
          <div className="text-[11px] font-semibold text-[var(--gs-text)]">按 Work Item 归因</div>
          {(costs?.byItem ?? []).length === 0 ? (
            <div className="text-[11px] text-[var(--gs-text-muted)]">暂无数据</div>
          ) : (
            <div className="space-y-1.5">
              {costs!.byItem.map((it) => (
                <button
                  key={it.itemId}
                  type="button"
                  onClick={() =>
                    rightDockActions?.openRightDockPane({
                      kind: "work_item",
                      payload: { projectId, itemId: it.itemId },
                    })
                  }
                  className="flex w-full flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] px-2.5 py-1.5 text-left text-[11px] hover:bg-[var(--gs-surface-hover)]"
                >
                  <span className="truncate font-medium text-[var(--gs-text)]">
                    #{it.itemNumber} {it.title}
                  </span>
                  <span className="shrink-0 font-mono text-[10px] text-[var(--gs-text-secondary)] tabular-nums">
                    ${it.totalCostUsd.toFixed(4)}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Recent bot turns */}
      <div
        className="rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface)] p-3 space-y-2"
        data-testid="org-recent-turns-list"
      >
        <div className="text-[11px] font-semibold text-[var(--gs-text)]">
          最近 Bot 回合（点击回放时间线）
        </div>
        {turns.length === 0 ? (
          <div className="text-[11px] text-[var(--gs-text-muted)]">暂无回合记录</div>
        ) : (
          <div className="space-y-1.5">
            {turns.map((t) => (
              <button
                key={t.id}
                type="button"
                data-testid={`org-turn-row-${t.id}`}
                onClick={() =>
                  rightDockActions?.openRightDockPane({
                    kind: "bot_turn_replay",
                    payload: { projectId, turnId: t.id, memberId: t.memberId },
                  })
                }
                className="flex w-full flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] px-2.5 py-2 text-left hover:bg-[var(--gs-surface-hover)]"
              >
                <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                  <span className="font-medium text-[var(--gs-text)]">
                    {resolveMemberDisplay(t.memberId, memberMap, {
                      preferredName: t.memberDisplayName,
                      kind: "bot",
                      currentMemberId: studio.currentMemberId ?? null,
                    }).displayName}
                  </span>
                  <span className="rounded bg-[var(--gs-surface)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--gs-text-muted)]">
                    {t.triggerKind}
                  </span>
                  <span
                    className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                      t.status === "held"
                        ? "bg-[var(--gs-warning-soft)] text-[var(--gs-warning)]"
                        : t.status === "failed"
                          ? "bg-[var(--gs-danger-soft)] text-[var(--gs-danger)]"
                          : "bg-[var(--gs-success-soft)] text-[var(--gs-success)]"
                    }`}
                  >
                    {t.status}
                    {t.heldReason ? ` (${t.heldReason})` : ""}
                  </span>
                </div>
                <span className="shrink-0 font-mono text-[10px] text-[var(--gs-text-muted)] tabular-nums">
                  {t.totalTokens} tok · ${t.estimatedCostUsd.toFixed(4)} · {t.durationMs}ms
                </span>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Guardrail events feed */}
      <div
        className="rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface)] p-3 space-y-2"
        data-testid="org-guardrail-events-list"
      >
        <div className="text-[11px] font-semibold text-[var(--gs-text)]">护栏事件流水</div>
        {events.length === 0 ? (
          <div className="text-[11px] text-[var(--gs-text-muted)]">暂无护栏触发记录</div>
        ) : (
          <div className="space-y-1.5">
            {events.map((ev) => (
              <div
                key={ev.id}
                className="flex flex-wrap items-start justify-between gap-2 rounded-lg border border-[var(--gs-border)] px-2.5 py-1.5 text-[11px]"
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="flex items-center gap-1.5">
                    <span
                      className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-medium ${
                        SEVERITY_STYLE[ev.severity] ?? SEVERITY_STYLE.warning
                      }`}
                    >
                      {ev.guardrailCode}
                    </span>
                    <span className="text-[var(--gs-text)] break-words">{ev.summary}</span>
                  </div>
                </div>
                <span className="shrink-0 text-[10px] text-[var(--gs-text-muted)]">
                  {new Date(ev.createdAt).toLocaleString()}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

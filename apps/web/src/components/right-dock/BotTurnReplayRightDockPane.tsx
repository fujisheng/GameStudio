import { useCallback, useEffect, useState } from "react";
import type { BotTurn } from "@gamestudio/protocol";
import { api } from "../../lib/api";
import {
  buildMemberDisplayMap,
  resolveMemberDisplay,
} from "../../lib/member-display";
import { useStudio } from "../../lib/store";
import type {
  BotTurnReplayPanePayload,
  RightDockPaneRenderContext,
} from "../../lib/right-dock";
import { StudioIcon } from "../icons";
import { IconActionButton } from "../ui/IconActionButton";
import { useRegisterRightDockShell } from "./RightDockShellBridge";

const STATUS_STYLE: Record<string, string> = {
  completed: "bg-[var(--gs-success-soft)] text-[var(--gs-success)] border-[var(--gs-success)]",
  held: "bg-[var(--gs-warning-soft)] text-[var(--gs-warning)] border-[var(--gs-warning)]",
  failed: "bg-[var(--gs-danger-soft)] text-[var(--gs-danger)] border-[var(--gs-danger)]",
  canceled: "bg-[var(--gs-surface-subtle)] text-[var(--gs-text-muted)] border-[var(--gs-border)]",
  running: "bg-[var(--gs-accent-soft)] text-[var(--gs-accent)] border-[var(--gs-accent)]",
  queued: "bg-[var(--gs-surface-subtle)] text-[var(--gs-text-secondary)] border-[var(--gs-border)]",
  noop: "bg-[var(--gs-surface-subtle)] text-[var(--gs-text-muted)] border-[var(--gs-border)]",
};

const LIVE_SOURCE_LABELS: Record<string, string> = {
  ledger: "置顶三账本",
  org_message: "唤醒消息",
  work_item: "Work Item",
  work_items: "活跃 Work Items",
  ticket: "工单状态",
  manual_prompt: "手动触发说明",
};

export function BotTurnReplayRightDockPane({
  tab,
  payload,
  openPane,
  updateTab,
}: RightDockPaneRenderContext<BotTurnReplayPanePayload>) {
  const { projectId, turnId } = payload;
  const studio = useStudio();
  const { orgTurnsVersionByProject } = studio;
  const turnsVersion = orgTurnsVersionByProject?.[projectId] ?? 0;
  const [turn, setTurn] = useState<BotTurn | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedStepSeq, setSelectedStepSeq] = useState<number | null>(null);
  const [copiedPrompt, setCopiedPrompt] = useState(false);
  const [showTechMeta, setShowTechMeta] = useState(false);

  const memberMap = buildMemberDisplayMap(studio.members ?? [], {
    currentMemberId: studio.currentMemberId ?? null,
    currentUserId: studio.user?.id ?? null,
    currentUser: studio.user ?? null,
  });

  const loadTurn = useCallback(async () => {
    setError(null);
    try {
      const res = await api.getBotTurnDetail(projectId, turnId);
      setTurn(res.turn);
      if (res.turn) {
        const displayName = resolveMemberDisplay(res.turn.memberId, memberMap, {
          preferredName: res.turn.memberDisplayName,
          kind: "bot",
          currentMemberId: studio.currentMemberId ?? null,
        }).displayName;
        updateTab({
          title: `回合回放 · ${displayName}`,
        });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载回合回放失败");
    } finally {
      setLoading(false);
    }
  }, [projectId, turnId, updateTab]);

  useEffect(() => {
    void loadTurn();
  }, [loadTurn, turnsVersion]);

  const snap = (turn?.inputSnapshot ?? {}) as Record<string, unknown>;
  const personaPreferenceCount =
    typeof snap.personaPreferenceCount === "number"
      ? snap.personaPreferenceCount
      : typeof snap.memoryFactCount === "number"
        ? snap.memoryFactCount
        : 0;
  const liveContextSources = Array.isArray(snap.liveContextSources)
    ? snap.liveContextSources.filter((s): s is string => typeof s === "string")
    : [];
  const personaRefs = (turn?.contextRefs ?? []).filter(
    (r) => r.kind === "persona_preference" || r.kind === "memory_fact",
  );
  const liveRefs = (turn?.contextRefs ?? []).filter(
    (r) => r.kind !== "persona_preference" && r.kind !== "memory_fact",
  );

  const handleOpenRef = (kind: string, id: string) => {
    switch (kind) {
      case "work_item":
        openPane({
          kind: "work_item",
          payload: { projectId, itemId: id },
          fromRightDock: true,
        });
        break;
      case "task_report":
      case "ticket":
        openPane({
          kind: "task_report",
          payload: { projectId, taskId: id },
          fromRightDock: true,
        });
        break;
      case "worker_session":
        openPane({
          kind: "worker_session",
          payload: { projectId, jobId: id },
          fromRightDock: true,
        });
        break;
      case "knowledge_doc":
        openPane({
          kind: "knowledge_doc",
          payload: { projectId, path: id },
          fromRightDock: true,
        });
        break;
      case "org_thread":
        openPane({
          kind: "org_thread",
          payload: { projectId, threadId: id },
          fromRightDock: true,
        });
        break;
      case "member_profile":
        openPane({
          kind: "member_profile",
          payload: { projectId, memberId: id },
          fromRightDock: true,
        });
        break;
      case "file_diff": {
        const [taskId = id, filePath = ""] = id.split(":");
        openPane({
          kind: "file_diff",
          payload: { projectId, taskId, filePath },
          fromRightDock: true,
        });
        break;
      }
      case "image_viewer":
        openPane({
          kind: "image_viewer",
          payload: { src: id },
          fromRightDock: true,
        });
        break;
    }
  };

  const copyPrompt = useCallback(() => {
    if (!turn) return;
    const text =
      (typeof snap.triggerSummary === "string" && snap.triggerSummary.trim()) ||
      turn.outputText ||
      "";
    if (text && typeof navigator !== "undefined" && navigator.clipboard) {
      void navigator.clipboard.writeText(text).then(() => {
        setCopiedPrompt(true);
        window.setTimeout(() => setCopiedPrompt(false), 1500);
      });
    }
  }, [snap.triggerSummary, turn]);

  useRegisterRightDockShell(tab.id, {
    onRefresh: loadTurn,
    refreshing: loading,
    overflowItems: [
      {
        id: "copy-prompt",
        label: "复制完整 Prompt",
        icon: "copy",
        disabled: !turn,
        onSelect: copyPrompt,
      },
      {
        id: "copy-turn-id",
        label: "复制 Turn ID",
        icon: "file-text",
        disabled: !turn,
        onSelect: () => {
          if (turn) void navigator.clipboard?.writeText(turn.id);
        },
      },
      {
        id: "toggle-tech-meta",
        label: showTechMeta ? "收起技术元数据" : "展开技术元数据",
        icon: "code",
        onSelect: () => setShowTechMeta((v) => !v),
      },
    ],
  });

  const botDisplayName = turn
    ? resolveMemberDisplay(turn.memberId, memberMap, {
        preferredName: turn.memberDisplayName,
        kind: "bot",
        currentMemberId: studio.currentMemberId ?? null,
      }).displayName
    : "Bot 回合回放";

  return (
    <div
      className="flex h-full min-h-0 flex-col bg-[var(--page-canvas,var(--gs-surface))] text-[12px]"
      data-testid="bot-turn-replay-pane"
    >
      {/* Slim summary strip (no second header bar, no exposed debug IDs) */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--border,var(--gs-border))] px-3.5 py-2">
        <div className="flex min-w-0 items-center gap-2">
          {turn ? (
            <button
              type="button"
              onClick={() =>
                openPane({
                  kind: "member_profile",
                  payload: { projectId, memberId: turn.memberId, initialTab: "turns" },
                  fromRightDock: true,
                })
              }
              className="truncate text-[13px] font-semibold text-[var(--foreground,var(--gs-text-strong))] hover:underline"
            >
              {botDisplayName}
            </button>
          ) : (
            <span className="truncate text-[13px] font-semibold text-[var(--foreground,var(--gs-text-strong))]">
              Bot 回合回放
            </span>
          )}
          {turn && (
            <span
              className={`shrink-0 rounded-full px-1.5 py-0.5 text-[11px] font-medium ${
                STATUS_STYLE[turn.status] ??
                "bg-[var(--muted-fill,var(--gs-surface-subtle))] text-[var(--muted-foreground,var(--gs-text-secondary))]"
              }`}
            >
              {turn.status} · {turn.outcome}
            </span>
          )}
        </div>
        {turn && (
          <IconActionButton
            icon={copiedPrompt ? "check" : "copy"}
            label={copiedPrompt ? "已复制" : "复制提示"}
            size="sm"
            testId="bot-replay-copy-prompt"
            onClick={copyPrompt}
          />
        )}
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto gs-scroll-pane p-3.5 space-y-3">
        {loading && !turn && (
          <div className="py-8 text-center text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
            加载回合数据中…
          </div>
        )}
        {error && (
          <div className="rounded-lg bg-[var(--destructive-soft,var(--gs-danger-soft))] px-2.5 py-2 text-[11px] text-[var(--destructive,var(--gs-danger))]">
            {error}
          </div>
        )}

        {turn && (
          <>
            {turn.heldReason && (
              <div
                data-testid="bot-turn-held-reason"
                className="rounded-xl bg-[var(--warning-soft,var(--gs-warning-soft))] p-2.5 space-y-1"
              >
                <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[var(--warning,var(--gs-warning))]">
                  <StudioIcon name="shield-alert" size="xs" />
                  <span>护栏已拦截（held）</span>
                </div>
                <div className="font-mono text-[11px] text-[var(--foreground,var(--gs-text))]">
                  原因：{turn.heldReason}
                </div>
              </div>
            )}

            {/* Metadata strip */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 rounded-xl bg-[var(--surface,var(--gs-surface-subtle))] gs-ring-hairline p-2.5 text-[11px]">
              <div className="min-w-0">
                <div className="text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">模型</div>
                <div className="truncate font-mono text-[var(--foreground,var(--gs-text))]">
                  {turn.providerId || turn.driverName || "—"}
                  {turn.modelId ? ` / ${turn.modelId}` : ""}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">Tokens</div>
                <div className="font-mono text-[var(--foreground,var(--gs-text))] tabular-nums">
                  {turn.inputTokens}/{turn.outputTokens}/{turn.totalTokens}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">估算成本</div>
                <div className="font-mono text-[var(--foreground,var(--gs-text))] tabular-nums">
                  ${turn.estimatedCostUsd.toFixed(4)}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">耗时 / 工具</div>
                <div className="font-mono text-[var(--foreground,var(--gs-text))] tabular-nums">
                  {turn.durationMs}ms · {turn.toolCallCount} 次
                </div>
              </div>
            </div>

            {/* Section 1: Persona profile loaded */}
            <div className="rounded-xl bg-[var(--surface,var(--gs-surface-subtle))] gs-ring-hairline p-2.5 space-y-1.5">
              <div className="text-[11px] font-semibold text-[var(--foreground,var(--gs-text))]">
                1. 加载的人设档案（人类维护）
              </div>
              <div className="text-[11px] text-[var(--muted-foreground,var(--gs-text-secondary))]">
                已加载个人交互偏好 <strong className="text-[var(--foreground,var(--gs-text))]">{personaPreferenceCount}</strong> 条。
              </div>
              {personaRefs.length > 0 && (
                <div className="flex flex-wrap gap-1 pt-0.5">
                  {personaRefs.map((ref, idx) => (
                    <span
                      key={`${ref.kind}-${ref.id}-${idx}`}
                      className="rounded bg-[var(--muted-fill,var(--gs-surface))] px-1.5 py-0.5 font-mono text-[11px] text-[var(--muted-foreground,var(--gs-text-secondary))]"
                    >
                      {ref.label || ref.id}
                    </span>
                  ))}
                </div>
              )}
            </div>

            {/* Section 2: On-demand live authoritative context */}
            <div className="rounded-xl bg-[var(--surface,var(--gs-surface-subtle))] gs-ring-hairline p-2.5 space-y-1.5">
              <div className="text-[11px] font-semibold text-[var(--foreground,var(--gs-text))]">
                2. 按需实时读取的权威上下文（{turn.readScopeTier}）
              </div>
              {liveContextSources.length > 0 && (
                <div className="flex flex-wrap gap-1">
                  {liveContextSources.map((src) => (
                    <span
                      key={src}
                      className="rounded bg-[var(--brand-soft,var(--gs-accent-soft))] px-1.5 py-0.5 text-[11px] font-medium text-[var(--brand,var(--gs-accent))]"
                    >
                      {LIVE_SOURCE_LABELS[src] ?? src}
                    </span>
                  ))}
                </div>
              )}
              {typeof snap.triggerSummary === "string" && snap.triggerSummary.trim() && (
                <div className="rounded-lg bg-[var(--muted-fill,var(--gs-surface))] px-2 py-1.5 text-[11px] text-[var(--foreground,var(--gs-text-secondary))] break-words">
                  触发摘要：{snap.triggerSummary}
                </div>
              )}
              {liveRefs.length === 0 ? (
                <div className="text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">无额外上下文引用</div>
              ) : (
                <div className="flex flex-wrap gap-1.5 pt-0.5">
                  {liveRefs.map((ref, idx) => {
                    const clickable = [
                      "work_item",
                      "task_report",
                      "ticket",
                      "worker_session",
                      "knowledge_doc",
                      "org_thread",
                      "member_profile",
                      "file_diff",
                      "image_viewer",
                    ].includes(ref.kind);
                    return clickable ? (
                      <button
                        key={`${ref.kind}-${ref.id}-${idx}`}
                        type="button"
                        data-testid={`replay-ref-${ref.kind}-${ref.id}`}
                        onClick={() => handleOpenRef(ref.kind, ref.id)}
                        className="rounded bg-[var(--muted-fill,var(--gs-surface))] px-2 py-0.5 text-[11px] font-medium text-[var(--foreground,var(--gs-text))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
                      >
                        {ref.kind}: {ref.label || ref.id}
                      </button>
                    ) : (
                      <span
                        key={`${ref.kind}-${ref.id}-${idx}`}
                        className="rounded bg-[var(--muted-fill,var(--gs-surface))] px-2 py-0.5 text-[11px] text-[var(--muted-foreground,var(--gs-text-secondary))]"
                      >
                        {ref.kind}: {ref.label || ref.id}
                      </span>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Tool actions timeline */}
            <div className="space-y-1.5" data-testid="bot-turn-actions-list">
              <div className="text-[11px] font-semibold text-[var(--foreground,var(--gs-text))]">
                工具调用时间线（{turn.actions.length}）
              </div>
              {turn.actions.length === 0 ? (
                <div className="rounded-xl border border-dashed border-[var(--border,var(--gs-border))] px-3 py-4 text-center text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                  本回合未调用 gsorg 工具
                </div>
              ) : (
                <div className="space-y-1.5">
                  {turn.actions.map((act) => {
                    const isSelected = selectedStepSeq === act.seq;
                    return (
                      <button
                        key={`${act.seq}-${act.toolName}`}
                        type="button"
                        data-testid={`bot-replay-step-${act.seq}`}
                        data-selected={isSelected ? "true" : "false"}
                        onClick={() =>
                          setSelectedStepSeq((prev) => (prev === act.seq ? null : act.seq))
                        }
                        className={`w-full text-left rounded-xl gs-ring-hairline p-2.5 space-y-1 transition ${
                          isSelected
                            ? "bg-[var(--surface-selected,var(--gs-surface-hover))]"
                            : "bg-[var(--surface,var(--gs-surface))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span className="font-mono text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))] tabular-nums">
                              #{act.seq}
                            </span>
                            <span className="font-mono font-semibold text-[11px] text-[var(--foreground,var(--gs-text))]">
                              {act.toolName}
                            </span>
                            <span
                              className={`rounded px-1.5 py-0.5 text-[11px] font-medium ${
                                act.ok
                                  ? "bg-[var(--success-soft,var(--gs-success-soft))] text-[var(--success,var(--gs-success))]"
                                  : "bg-[var(--destructive-soft,var(--gs-danger-soft))] text-[var(--destructive,var(--gs-danger))]"
                              }`}
                            >
                              {act.ok ? "ok" : act.errorCode || "error"}
                            </span>
                          </div>
                          <span className="font-mono text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))] tabular-nums">
                            {act.durationMs}ms
                          </span>
                        </div>
                        {act.argsSummary && (
                          <div className="rounded bg-[var(--muted-fill,var(--gs-surface-subtle))] px-2 py-1 font-mono text-[11px] text-[var(--muted-foreground,var(--gs-text-secondary))] break-words">
                            参数：{act.argsSummary}
                          </div>
                        )}
                        {act.resultSummary && (
                          <div className="font-mono text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))] break-words">
                            结果：{act.resultSummary}
                          </div>
                        )}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Output / Error */}
            <div className="space-y-1.5">
              <div className="text-[11px] font-semibold text-[var(--foreground,var(--gs-text))]">回合输出</div>
              {turn.errorMessage && (
                <div className="rounded-lg bg-[var(--destructive-soft,var(--gs-danger-soft))] px-2.5 py-2 text-[11px] text-[var(--destructive,var(--gs-danger))] break-words">
                  {turn.errorMessage}
                </div>
              )}
              {turn.outcome === "no_reply" || turn.outputText.trim().toUpperCase() === "NO_REPLY" ? (
                <span className="inline-flex rounded bg-[var(--muted-fill,var(--gs-surface-subtle))] px-2 py-1 font-mono text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                  NO_REPLY（无需回复，已抑制客套循环）
                </span>
              ) : (
                <pre className="whitespace-pre-wrap break-words rounded-xl bg-[var(--surface,var(--gs-surface-subtle))] gs-ring-hairline p-2.5 font-sans text-[12px] leading-relaxed text-[var(--foreground,var(--gs-text))]">
                  {turn.outputText || "（无文本输出）"}
                </pre>
              )}
            </div>

            {/* Collapsible raw technical metadata (closed by default) */}
            <details
              open={showTechMeta}
              onToggle={(ev) => setShowTechMeta(ev.currentTarget.open)}
              className="rounded-xl bg-[var(--muted-fill,var(--gs-surface-subtle))] px-3 py-2 text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]"
            >
              <summary className="cursor-pointer select-none font-medium text-[var(--foreground,var(--gs-text-secondary))]">
                技术元数据
              </summary>
              <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 font-mono">
                <span>id:{turn.id}</span>
                <span>trigger:{turn.triggerKind}</span>
                <span>scope:{turn.readScopeTier}</span>
                <span>hop:{turn.hopCount}</span>
              </div>
            </details>
          </>
        )}
      </div>
    </div>
  );
}

import type { ChatQuote, ExplorePlan, IntentLane } from "@gamestudio/protocol";
import {
  buildExplorePlanQuote,
  isEditableEventTarget,
  shouldIgnoreCardSelectClick,
} from "../lib/chat-quotes-ui";
import { StudioIcon } from "./icons";
import {
  copyTextSafely,
  QuoteContextMenu,
  useQuoteContextMenu,
} from "./quotes";

export interface ExplorePlanPanelProps {
  plan: ExplorePlan;
  busy?: boolean;
  onToggleTask: (taskKey: string, nextSelected: boolean) => void;
  onExpand: () => void;
  onSave: () => void;
  onSkip: () => void;
  onViewTaskReports?: () => void;
  hasTaskReports?: boolean;
  onQuoteToChat?: (quote: ChatQuote) => void;
}

const LANE_LABEL_MAP: Readonly<Record<IntentLane, string>> = {
  L1_fast: "直通快车道",
  L2_optimistic: "默认假设轨道",
  L3_tech_explore: "方案探索轨道",
  L3_visual_anchor: "视觉锚点轨道",
};

export function ExplorePlanPanel({
  plan,
  busy = false,
  onToggleTask,
  onExpand,
  onSave,
  onSkip,
  onViewTaskReports,
  hasTaskReports = false,
  onQuoteToChat,
}: ExplorePlanPanelProps) {
  const selectedCount = plan.tasks.filter((t) => t.selected !== false).length;
  const {
    selectedCardId,
    setSelectedCardId,
    contextMenu,
    openContextMenu,
    closeContextMenu,
  } = useQuoteContextMenu();
  const planSelected = selectedCardId === plan.id;

  return (
    <div data-testid="explore-plan-panel" className="gs-stack-section">
      <section
        data-card-selected={planSelected ? "true" : "false"}
        onClick={(e) => {
          if (shouldIgnoreCardSelectClick(e)) return;
          setSelectedCardId(plan.id);
        }}
        onContextMenu={(e) => {
          if (isEditableEventTarget(e.target)) return;
          const sel = typeof window !== "undefined" ? window.getSelection() : null;
          if (sel && !sel.isCollapsed && sel.toString().trim().length >= 2) {
            return;
          }
          e.preventDefault();
          e.stopPropagation();
          const summaryText = [plan.title, plan.summary, ...plan.goals]
            .filter(Boolean)
            .join("\n");
          openContextMenu(
            e.clientX,
            e.clientY,
            [
              ...(onQuoteToChat
                ? [
                    {
                      id: "quote",
                      label: "引用此探索方案",
                      icon: "quote" as const,
                      onSelect: () => onQuoteToChat(buildExplorePlanQuote(plan)),
                    },
                  ]
                : []),
              {
                id: "copy",
                label: "复制方案摘要",
                icon: "copy" as const,
                onSelect: () => void copyTextSafely(summaryText),
              },
            ],
            { cardId: plan.id, headerLabel: `探索方案 · ${plan.title}` },
          );
        }}
        className={`gs-doc-surface gs-quote-card-selectable space-y-3 rounded-xl border border-transparent p-2 -m-2 ${
          planSelected ? "gs-quote-card-selected" : ""
        }`}
      >
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="space-y-1 min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--gs-text-strong)]">
                <StudioIcon name="file-text" size="sm" tone="muted" />
                <span>{plan.title}</span>
              </span>
              <span className="gs-badge gs-badge-neutral px-1.5 py-0 text-[10px]">
                {LANE_LABEL_MAP[plan.lane]}
              </span>
            </div>
            {plan.summary.trim() && (
              <p className="text-[11.5px] leading-relaxed gs-text-secondary">
                {plan.summary}
              </p>
            )}
          </div>
          {hasTaskReports && onViewTaskReports && (
            <button
              type="button"
              onClick={onViewTaskReports}
              className="gs-btn-ghost shrink-0 rounded-lg border px-2 py-1 text-[11px] font-medium"
            >
              查看任务报告
            </button>
          )}
        </div>

        {plan.goals.length > 0 && (
          <div className="space-y-1">
            <div className="gs-section-label">核心目标（Goals）</div>
            <ul className="list-disc pl-4 space-y-0.5 text-[11.5px] text-[var(--gs-text)]">
              {plan.goals.map((g, idx) => (
                <li key={idx}>{g}</li>
              ))}
            </ul>
          </div>
        )}

        {plan.nonGoals.length > 0 && (
          <div className="space-y-1">
            <div className="gs-section-label">非目标与保护边界（Non-Goals）</div>
            <ul className="list-disc pl-4 space-y-0.5 text-[11.5px] gs-text-secondary">
              {plan.nonGoals.map((n, idx) => (
                <li key={idx}>{n}</li>
              ))}
            </ul>
          </div>
        )}

        {plan.lockedDecisions.length > 0 && (
          <div className="space-y-1">
            <div className="gs-section-label">已锁定决策</div>
            <ul className="list-disc pl-4 space-y-0.5 text-[11.5px] gs-text-secondary">
              {plan.lockedDecisions.map((d, idx) => (
                <li key={idx}>{d}</li>
              ))}
            </ul>
          </div>
        )}

        {plan.acceptanceCriteria.length > 0 && (
          <div className="space-y-1">
            <div className="gs-section-label">验收标准</div>
            <ul className="list-disc pl-4 space-y-0.5 text-[11.5px] gs-text-secondary">
              {plan.acceptanceCriteria.map((c, idx) => (
                <li key={idx}>{c}</li>
              ))}
            </ul>
          </div>
        )}

        {plan.writeScopeWarnings.length > 0 && (
          <div
            data-testid="explore-plan-scope-warnings"
            className="gs-callout gs-callout-warning rounded-xl px-3 py-2 text-[11px] space-y-1"
          >
            <div className="font-semibold">写集碰撞与依赖自动校准</div>
            <ul className="list-disc pl-4 space-y-0.5">
              {plan.writeScopeWarnings.map((w, idx) => (
                <li key={idx}>{w}</li>
              ))}
            </ul>
          </div>
        )}
      </section>

      <section className="gs-doc-section space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <span className="gs-section-label">
            执行清单（Todo · {selectedCount}/{plan.tasks.length} 已选）
          </span>
        </div>

        {plan.tasks.length === 0 ? (
          <p className="text-[11.5px] gs-text-muted">
            仍在探索梳理任务清单，可在右侧讨论补充或点击「跳过直接派单」。
          </p>
        ) : (
          <div className="space-y-2">
            {plan.tasks.map((task) => {
              const checked = task.selected !== false;
              return (
                <label
                  key={task.key}
                  className="flex items-start gap-2.5 rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] px-3 py-2 cursor-pointer"
                >
                  <input
                    type="checkbox"
                    data-testid={`explore-plan-task-checkbox-${task.key}`}
                    checked={checked}
                    disabled={busy}
                    onChange={(e) => onToggleTask(task.key, e.target.checked)}
                    className="mt-0.5 h-3.5 w-3.5 shrink-0 accent-[var(--gs-accent)]"
                  />
                  <div className="min-w-0 flex-1 space-y-1 text-[11.5px]">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-medium text-[var(--gs-text-strong)]">
                        {task.title}
                      </span>
                      <span className="font-mono text-[10px] gs-text-muted">
                        {task.roleLabel} ·{" "}
                        {task.executionGranularity === "substep" ? "子步骤" : "独立工单"}
                      </span>
                    </div>
                    <div className="gs-text-secondary leading-relaxed">
                      {task.goal}
                    </div>
                    {(task.targetFiles.length > 0 || task.dependsOnKeys.length > 0) && (
                      <div className="flex flex-wrap gap-2 font-mono text-[10px] gs-text-muted">
                        {task.targetFiles.length > 0 && (
                          <span>文件: {task.targetFiles.join(", ")}</span>
                        )}
                        {task.dependsOnKeys.length > 0 && (
                          <span>依赖: {task.dependsOnKeys.join(", ")}</span>
                        )}
                      </div>
                    )}
                  </div>
                </label>
              );
            })}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[var(--gs-hairline)]">
          <button
            type="button"
            data-testid="explore-plan-expand-btn"
            disabled={busy || selectedCount === 0}
            onClick={onExpand}
            className="gs-btn-primary inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-[11.5px] font-semibold disabled:opacity-40 transition"
          >
            <StudioIcon name="send" size="xs" />
            <span>展开为执行工单</span>
          </button>
          <button
            type="button"
            data-testid="explore-plan-save-btn"
            disabled={busy}
            onClick={onSave}
            className="gs-btn-ghost inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-[11.5px] font-medium disabled:opacity-40 transition"
          >
            <span>保存方案</span>
          </button>
          <button
            type="button"
            data-testid="explore-plan-skip-btn"
            disabled={busy}
            onClick={onSkip}
            className="gs-btn-ghost inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-[11.5px] font-medium disabled:opacity-40 transition"
          >
            <span>跳过直接派单</span>
          </button>
        </div>
      </section>

      <QuoteContextMenu
        open={Boolean(contextMenu?.open)}
        x={contextMenu?.x ?? 0}
        y={contextMenu?.y ?? 0}
        headerLabel={contextMenu?.headerLabel}
        items={contextMenu?.items ?? []}
        onClose={closeContextMenu}
      />
    </div>
  );
}

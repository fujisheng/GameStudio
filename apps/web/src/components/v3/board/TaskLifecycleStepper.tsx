import type { DerivedTaskLifecycle, TaskLifecycleStage } from "@gamestudio/protocol";
import type { WorkDetailSubTab } from "../../../lib/v3/work-col2-store";
import { StudioIcon } from "../../icons";
import { StatusDot } from "../../ui/StatusDot";
import "../../../styles/work-detail-v5.css";

export interface TaskLifecycleStepperProps {
  lifecycle: DerivedTaskLifecycle;
  blockedReason?: string | null;
  waitingNote?: string | null;
  variant?: "bar" | "inline";
  onSelectStageSubTab: (subTab: WorkDetailSubTab) => void;
  onFocusNeedsYou?: () => void;
}

const STEPS: ReadonlyArray<{
  stage: TaskLifecycleStage;
  label: string;
  targetSubTab: WorkDetailSubTab;
}> = [
  { stage: "backlog", label: "需求待办", targetSubTab: "overview" },
  { stage: "planning", label: "方案设计", targetSubTab: "plan" },
  { stage: "executing", label: "执行中", targetSubTab: "execution" },
  { stage: "reviewing", label: "待审阅", targetSubTab: "report" },
  { stage: "completed", label: "已完成", targetSubTab: "report" },
];

/**
 * 44px horizontal 5-step task lifecycle backbone rendered in WorkItemDetailCanvas Row 2.
 * Click any node to jump directly to its corresponding entity sub-tab.
 */
export function TaskLifecycleStepper({
  lifecycle,
  blockedReason,
  waitingNote,
  variant = "bar",
  onSelectStageSubTab,
  onFocusNeedsYou,
}: TaskLifecycleStepperProps) {
  const activeIdx = lifecycle.completedStepIndex;

  const exceptionText =
    lifecycle.exception === "blocked"
      ? `阻塞：${blockedReason?.trim() || waitingNote?.trim() || "依赖未就绪"}`
      : lifecycle.exception === "failed"
        ? "执行失败"
        : lifecycle.exception === "canceled"
          ? "已取消"
          : null;

  return (
    <div
      data-testid="task-lifecycle-stepper"
      data-variant={variant}
      className="gs-lifecycle-stepper gs-v3-no-scrollbar"
    >
      <nav aria-label="任务生命周期进度" className="flex min-w-0 flex-wrap sm:flex-nowrap items-center gap-x-1 gap-y-1">
        {STEPS.map((step, idx) => {
          const isCompleted =
            idx < activeIdx || (lifecycle.stage === "completed" && idx === 4 && lifecycle.exception !== "canceled");
          const isActive = idx === activeIdx && !(lifecycle.stage === "completed" && idx === 4 && lifecycle.exception !== "canceled");
          const state = isCompleted ? "completed" : isActive ? "active" : "upcoming";
          return (
            <div key={step.stage} className="flex items-center gap-1">
              <button
                type="button"
                data-testid={`lifecycle-step-${step.stage}`}
                data-state={state}
                aria-current={idx === activeIdx ? "step" : undefined}
                onClick={() => onSelectStageSubTab(step.targetSubTab)}
                className="gs-lifecycle-step-btn"
              >
                {isCompleted ? (
                  <StudioIcon
                    name="check-circle"
                    size="xs"
                    className="shrink-0 text-[var(--muted-foreground,var(--gs-text-muted))]"
                    aria-hidden
                  />
                ) : isActive ? (
                  <span
                    aria-hidden="true"
                    className="h-2 w-2 shrink-0 rounded-full bg-[var(--brand,var(--gs-accent))]"
                  />
                ) : (
                  <span
                    aria-hidden="true"
                    className="h-2 w-2 shrink-0 rounded-full border border-[var(--faint-foreground,var(--gs-border-strong))]"
                  />
                )}
                <span>{step.label}</span>
              </button>
              {idx < STEPS.length - 1 ? (
                <span
                  aria-hidden="true"
                  data-completed={idx < activeIdx ? "true" : "false"}
                  className="gs-lifecycle-step-connector"
                />
              ) : null}
            </div>
          );
        })}
      </nav>

      <div className="flex shrink-0 items-center gap-2">
        {lifecycle.needsYou ? (
          <button
            type="button"
            data-testid="stepper-needs-you-btn"
            onClick={() => onFocusNeedsYou?.()}
            className="inline-flex h-[24px] shrink-0 items-center gap-1.5 rounded-[6px] border-0 bg-[var(--warning-soft,var(--gs-warning-soft))] px-2 text-[11px] font-medium leading-[15px] text-[var(--warning,var(--gs-warning))] transition-opacity hover:opacity-85"
          >
            <StatusDot tone="warning" size={6} />
            <span>待我拍板 · 去处理</span>
          </button>
        ) : exceptionText ? (
          <span
            data-testid="stepper-exception-label"
            className="inline-flex max-w-[240px] shrink-0 items-center gap-1.5 overflow-hidden text-[11px] font-medium leading-[15px] text-[var(--destructive,var(--gs-danger))]"
            title={exceptionText}
          >
            <StatusDot tone={lifecycle.exception === "canceled" ? "neutral" : "danger"} size={6} />
            <span className="min-w-0 truncate">{exceptionText}</span>
          </span>
        ) : null}
      </div>
    </div>
  );
}

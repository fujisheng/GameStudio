import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import type { ProjectProgressSummary } from "@gamestudio/protocol";
import { useBackOverlay } from "../../../lib/back-overlay-registry";
import type {
  MilestoneSummaryData,
  PhaseSummary,
} from "../../../lib/v3/use-project-overview-data";
import { StatusDot } from "../../ui/StatusDot";
import "../../../styles/work-detail-v5.css";

export interface MilestonePopoverProps {
  open: boolean;
  anchorRef: RefObject<HTMLElement | null>;
  onClose: () => void;
  milestone: MilestoneSummaryData;
  progressSummary: ProjectProgressSummary;
  phases: ReadonlyArray<PhaseSummary>;
  activePhaseFilter?: string;
  onSelectPhase?: (phase: string) => void;
}

const POPOVER_WIDTH = 320;
const VIEWPORT_MARGIN = 8;

function formatDueShort(ts: number | null): string | null {
  if (!ts) return null;
  const d = new Date(ts);
  return `${d.getMonth() + 1}月${d.getDate()}日`;
}

export function MilestonePopover({
  open,
  anchorRef,
  onClose,
  milestone,
  progressSummary,
  phases,
  activePhaseFilter = "all",
  onSelectPhase,
}: MilestonePopoverProps) {
  const panelRef = useRef<HTMLDivElement | null>(null);
  const [coords, setCoords] = useState<{ top: number; left: number }>({
    top: 56,
    left: VIEWPORT_MARGIN,
  });

  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const close = useCallback(() => onCloseRef.current(), []);
  useBackOverlay(open, close, "milestone-popover");

  const updatePos = useCallback(() => {
    const anchor = anchorRef.current;
    if (!anchor || typeof window === "undefined") return;
    const vw = window.innerWidth || 1440;
    const vh = window.innerHeight || 900;
    const rect = anchor.getBoundingClientRect();
    const w = Math.min(POPOVER_WIDTH, Math.max(240, vw - VIEWPORT_MARGIN * 2));
    const h = panelRef.current ? Math.ceil(panelRef.current.getBoundingClientRect().height) : 280;
    const left = Math.max(VIEWPORT_MARGIN, Math.min(rect.right - w, vw - w - VIEWPORT_MARGIN));
    const top = Math.max(
      VIEWPORT_MARGIN,
      Math.min(rect.bottom + 6, vh - Math.min(h, vh - 16) - VIEWPORT_MARGIN),
    );
    setCoords((prev) => (prev.top === top && prev.left === left ? prev : { top, left }));
  }, [anchorRef]);

  useLayoutEffect(() => {
    if (!open) return;
    updatePos();
  }, [open, updatePos, phases.length]);

  useEffect(() => {
    if (!open) return;
    const onMouseDown = (ev: MouseEvent) => {
      const target = ev.target as Node | null;
      if (!target) return;
      if (panelRef.current?.contains(target)) return;
      if (anchorRef.current?.contains(target)) return;
      close();
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        ev.preventDefault();
        close();
      }
    };
    window.addEventListener("mousedown", onMouseDown);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("resize", updatePos);
    return () => {
      window.removeEventListener("mousedown", onMouseDown);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("resize", updatePos);
    };
  }, [anchorRef, close, open, updatePos]);

  if (!open || typeof document === "undefined") return null;

  const dueText = formatDueShort(milestone.dueAt);

  return createPortal(
    <div
      ref={panelRef}
      role="dialog"
      aria-label="里程碑与阶段进度"
      data-testid="milestone-popover"
      style={{ top: coords.top, left: coords.left, width: POPOVER_WIDTH }}
      className="gs-ring-hairline-menu gs-squircle fixed z-[75] max-h-[min(70vh,460px)] max-w-[calc(100vw-16px)] overflow-y-auto overscroll-contain bg-[var(--surface-raised,var(--gs-surface-elevated))] p-3 text-[var(--foreground,var(--gs-text))]"
    >
      <div className="space-y-3">
        <div className="space-y-1.5">
          <div className="flex items-start justify-between gap-2">
            <span className="min-w-0 truncate text-[13px] font-semibold text-[var(--foreground,var(--gs-text-strong))]">
              {milestone.title}
            </span>
            {dueText ? (
              <span className="shrink-0 font-mono text-[11px] tabular-nums text-[var(--faint-foreground,var(--gs-text-subtle))]">
                截止 {dueText}
              </span>
            ) : null}
          </div>

          <div className="flex items-center justify-between gap-2 text-[11px] tabular-nums text-[var(--muted-foreground,var(--gs-text-secondary))]">
            <span>
              已完成 {progressSummary.doneCount}/{progressSummary.totalCount}（{progressSummary.completionPct}%）
            </span>
            <span>加权推进 {progressSummary.weightedProgressPct}%</span>
          </div>
          <div
            className="gs-work-col2-milestone-track"
            role="progressbar"
            aria-label="加权推进进度"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={progressSummary.weightedProgressPct}
          >
            <div
              className="gs-work-col2-milestone-fill"
              style={{
                width: `${Math.max(0, Math.min(100, progressSummary.weightedProgressPct))}%`,
              }}
            />
          </div>
        </div>

        <div className="gs-hairline-t grid grid-cols-4 gap-1.5 pt-2.5 text-center text-[11px] tabular-nums">
          <div className="rounded-[6px] bg-[var(--muted-fill,var(--gs-surface-subtle))] py-1.5">
            <div className="font-semibold text-[var(--foreground,var(--gs-text-strong))]">
              {progressSummary.backlogCount}
            </div>
            <div className="text-[var(--faint-foreground,var(--gs-text-subtle))]">待办</div>
          </div>
          <div className="rounded-[6px] bg-[var(--muted-fill,var(--gs-surface-subtle))] py-1.5">
            <div className="font-semibold text-[var(--foreground,var(--gs-text-strong))]">
              {progressSummary.inProgressCount}
            </div>
            <div className="text-[var(--faint-foreground,var(--gs-text-subtle))]">进行中</div>
          </div>
          <div className="rounded-[6px] bg-[var(--muted-fill,var(--gs-surface-subtle))] py-1.5">
            <div className="font-semibold text-[var(--foreground,var(--gs-text-strong))]">
              {progressSummary.reviewingCount}
            </div>
            <div className="text-[var(--faint-foreground,var(--gs-text-subtle))]">待审阅</div>
          </div>
          <div className="rounded-[6px] bg-[var(--muted-fill,var(--gs-surface-subtle))] py-1.5">
            <div className="font-semibold text-[var(--foreground,var(--gs-text-strong))]">
              {progressSummary.doneCount}
            </div>
            <div className="text-[var(--faint-foreground,var(--gs-text-subtle))]">已完成</div>
          </div>
        </div>

        {progressSummary.needsYouCount > 0 || progressSummary.exceptionCount > 0 ? (
          <div className="flex flex-wrap items-center gap-3 text-[11px] tabular-nums">
            {progressSummary.needsYouCount > 0 ? (
              <span className="inline-flex items-center gap-1.5 text-[var(--warning,var(--gs-warning))]">
                <StatusDot tone="warning" size={6} />
                <span>待我拍板 {progressSummary.needsYouCount}</span>
              </span>
            ) : null}
            {progressSummary.exceptionCount > 0 ? (
              <span className="inline-flex items-center gap-1.5 text-[var(--destructive,var(--gs-danger))]">
                <StatusDot tone="danger" size={6} />
                <span>阻塞/失败 {progressSummary.exceptionCount}</span>
              </span>
            ) : null}
          </div>
        ) : null}

        {phases.length > 0 ? (
          <div className="gs-hairline-t space-y-1 pt-2.5">
            <div className="px-1 text-[11px] font-medium text-[var(--faint-foreground,var(--gs-text-subtle))]">
              按阶段筛选
            </div>
            {phases.map((phase) => {
              const active = activePhaseFilter === phase.name;
              return (
                <button
                  key={phase.name}
                  type="button"
                  data-testid={`milestone-phase-opt-${phase.name}`}
                  onClick={() => {
                    onSelectPhase?.(active ? "all" : phase.name);
                    close();
                  }}
                  className={`flex w-full items-center justify-between gap-2 rounded-[6px] border-0 px-2 py-1.5 text-left text-[12px] transition-colors ${
                    active
                      ? "bg-[var(--surface-selected,var(--gs-accent-soft))] font-medium text-[var(--foreground,var(--gs-text-strong))]"
                      : "bg-transparent text-[var(--foreground,var(--gs-text))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
                  }`}
                >
                  <span className="min-w-0 truncate">{phase.name}</span>
                  <span className="shrink-0 font-mono text-[11px] tabular-nums text-[var(--faint-foreground,var(--gs-text-subtle))]">
                    {phase.done}/{phase.total} · {phase.progressPct}%
                  </span>
                </button>
              );
            })}
          </div>
        ) : null}
      </div>
    </div>,
    document.body,
  );
}

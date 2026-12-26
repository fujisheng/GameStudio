import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import type { TaskReportSource, TaskReportType } from "../lib/api";
import { useBackOverlay } from "../lib/back-overlay-registry";
import { TASK_REPORT_TYPE_SPECS } from "../lib/task-report-presentation";
import { StudioIcon } from "./icons";

export type ReportsStatusFilterKey = "all" | "done" | "active" | "attention";
export type ReportsSourceFilterKey = "all" | TaskReportSource;
export type ReportsTypeFilterKey = "all" | TaskReportType;
export type ReportsSortKey = "updated_desc" | "updated_asc" | "completeness_desc";

export interface ReportsFilterPopoverProps {
  open: boolean;
  anchorRef: RefObject<HTMLElement | null>;
  onClose: () => void;
  statusFilter: ReportsStatusFilterKey;
  onStatusChange: (next: ReportsStatusFilterKey) => void;
  sourceFilter: ReportsSourceFilterKey;
  onSourceChange: (next: ReportsSourceFilterKey) => void;
  reportTypeFilter: ReportsTypeFilterKey;
  onReportTypeChange: (next: ReportsTypeFilterKey) => void;
  sortBy: ReportsSortKey;
  onSortChange: (next: ReportsSortKey) => void;
  reportTypeCounts: Record<TaskReportType, number>;
  structuredCount: number;
  totalCount: number;
  onReset: () => void;
}

const STATUS_OPTIONS: ReadonlyArray<{ key: ReportsStatusFilterKey; label: string }> = [
  { key: "all", label: "全部" },
  { key: "done", label: "已完成" },
  { key: "active", label: "进行中" },
  { key: "attention", label: "待关注" },
];

const SOURCE_OPTIONS: ReadonlyArray<{ key: ReportsSourceFilterKey; label: string }> = [
  { key: "all", label: "全部" },
  { key: "structured", label: "结构化" },
  { key: "manual", label: "人工修订" },
  { key: "synthesized", label: "自动合成" },
];

const SORT_OPTIONS: ReadonlyArray<{ key: ReportsSortKey; label: string }> = [
  { key: "updated_desc", label: "最近更新" },
  { key: "updated_asc", label: "最早更新" },
  { key: "completeness_desc", label: "完整度优先" },
];

const VIEWPORT_MARGIN = 8;

export function ReportsFilterPopover({
  open,
  anchorRef,
  onClose,
  statusFilter,
  onStatusChange,
  sourceFilter,
  onSourceChange,
  reportTypeFilter,
  onReportTypeChange,
  sortBy,
  onSortChange,
  reportTypeCounts,
  structuredCount,
  totalCount,
  onReset,
}: ReportsFilterPopoverProps) {
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const [coords, setCoords] = useState<{ top: number; left: number }>({
    top: 0,
    left: 0,
  });

  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const close = useCallback(() => onCloseRef.current(), []);

  useBackOverlay(open, close, "reports-filter-popover");

  const updatePosition = useCallback(() => {
    const anchor = anchorRef.current;
    if (!anchor) return;
    const rect = anchor.getBoundingClientRect();
    const popEl = popoverRef.current;
    const w = popEl ? Math.ceil(popEl.getBoundingClientRect().width) || 276 : 276;
    const h = popEl ? Math.ceil(popEl.getBoundingClientRect().height) || 400 : 400;
    const vw = window.innerWidth || 1440;
    const vh = window.innerHeight || 900;
    let left = rect.left;
    let top = rect.bottom + 6;
    if (left + w > vw - VIEWPORT_MARGIN) {
      left = vw - w - VIEWPORT_MARGIN;
    }
    if (left < VIEWPORT_MARGIN) left = VIEWPORT_MARGIN;
    if (top + h > vh - VIEWPORT_MARGIN && rect.top - 6 - h >= VIEWPORT_MARGIN) {
      top = rect.top - 6 - h;
    }
    top = Math.max(VIEWPORT_MARGIN, Math.min(top, vh - Math.min(h, vh - VIEWPORT_MARGIN * 2) - VIEWPORT_MARGIN));
    setCoords((prev) => (prev.top === top && prev.left === left ? prev : { top, left }));
  }, [anchorRef]);

  useLayoutEffect(() => {
    if (!open) return;
    updatePosition();
  }, [open, updatePosition]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (ev: MouseEvent) => {
      const target = ev.target as Node | null;
      if (!target) return;
      if (popoverRef.current?.contains(target)) return;
      if (anchorRef.current?.contains(target)) return;
      close();
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        ev.preventDefault();
        ev.stopPropagation();
        close();
      }
    };
    const onResize = () => updatePosition();
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("resize", onResize);
    };
  }, [anchorRef, close, open, updatePosition]);

  if (!open || typeof document === "undefined") {
    return null;
  }

  const hasActive =
    statusFilter !== "all" ||
    sourceFilter !== "all" ||
    reportTypeFilter !== "all" ||
    sortBy !== "updated_desc";

  return createPortal(
    <div
      ref={popoverRef}
      role="dialog"
      aria-label="筛选任务报告"
      data-testid="reports-filter-popover"
      style={{
        position: "fixed",
        top: `${coords.top}px`,
        left: `${coords.left}px`,
        zIndex: 85,
      }}
      className="gs-v3-filter-popover gs-ring-hairline-menu gs-squircle p-2.5 flex flex-col gap-2.5 gs-scroll-pane"
    >
      {/* 状态 */}
      <div className="flex flex-col gap-1.5">
        <div className="text-[11px] font-medium text-[var(--faint-foreground,var(--gs-text-subtle))]">
          状态
        </div>
        <div className="grid grid-cols-4 gap-1">
          {STATUS_OPTIONS.map((opt) => {
            const active = statusFilter === opt.key;
            return (
              <button
                key={opt.key}
                type="button"
                data-testid={`reports-filter-status-${opt.key}`}
                data-active={active ? "true" : "false"}
                onClick={() => onStatusChange(opt.key)}
                className="gs-v3-popover-option justify-center px-1.5 text-[12px]"
              >
                <span className="truncate">{opt.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="gs-hairline-t" />

      {/* 报告来源 */}
      <div className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-medium text-[var(--faint-foreground,var(--gs-text-subtle))]">
            报告来源
          </span>
          <span
            title="结构化：由执行代理按模板提交；人工修订：经制作人补充修改；自动合成：由运行记录归纳生成"
            className="text-[11px] text-[var(--faint-foreground,var(--gs-text-subtle))] cursor-help"
          >
            ⓘ
          </span>
        </div>
        <div className="grid grid-cols-2 gap-1">
          {SOURCE_OPTIONS.map((opt) => {
            const active = sourceFilter === opt.key;
            return (
              <button
                key={opt.key}
                type="button"
                data-testid={`reports-filter-source-${opt.key}`}
                data-active={active ? "true" : "false"}
                onClick={() => onSourceChange(opt.key)}
                className="gs-v3-popover-option px-2 text-[12px]"
              >
                <span className="truncate">{opt.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="gs-hairline-t" />

      {/* 报告分型（8 类） */}
      <div className="flex flex-col gap-1">
        <div className="text-[11px] font-medium text-[var(--faint-foreground,var(--gs-text-subtle))] pb-0.5">
          报告分型（8 类）
        </div>
        <button
          type="button"
          data-testid="reports-filter-type-all"
          data-active={reportTypeFilter === "all" ? "true" : "false"}
          onClick={() => onReportTypeChange("all")}
          className="gs-v3-popover-option w-full px-2 text-[12px]"
        >
          <span className="inline-flex items-center gap-1.5 min-w-0">
            <span className="inline-flex w-3.5 items-center justify-center shrink-0">
              {reportTypeFilter === "all" ? (
                <StudioIcon name="check" size="xs" />
              ) : null}
            </span>
            <span className="truncate">全部类型</span>
          </span>
          <span className="text-[11px] tabular-nums text-[var(--faint-foreground,var(--gs-text-subtle))]">
            {totalCount}
          </span>
        </button>
        {TASK_REPORT_TYPE_SPECS.map((spec) => {
          const active = reportTypeFilter === spec.id;
          const count = reportTypeCounts[spec.id] ?? 0;
          return (
            <button
              key={spec.id}
              type="button"
              data-testid={`reports-filter-type-${spec.id}`}
              data-active={active ? "true" : "false"}
              onClick={() => onReportTypeChange(spec.id)}
              className="gs-v3-popover-option w-full px-2 text-[12px]"
            >
              <span className="inline-flex items-center gap-1.5 min-w-0">
                <span className="inline-flex w-3.5 items-center justify-center shrink-0">
                  {active ? <StudioIcon name="check" size="xs" /> : null}
                </span>
                <span className="truncate">{spec.label}</span>
              </span>
              <span className="text-[11px] tabular-nums text-[var(--faint-foreground,var(--gs-text-subtle))]">
                {count}
              </span>
            </button>
          );
        })}
      </div>

      <div className="gs-hairline-t" />

      {/* 排序方式 */}
      <div className="flex flex-col gap-1.5">
        <div className="text-[11px] font-medium text-[var(--faint-foreground,var(--gs-text-subtle))]">
          排序方式
        </div>
        <div className="flex flex-col gap-0.5">
          {SORT_OPTIONS.map((opt) => {
            const active = sortBy === opt.key;
            return (
              <button
                key={opt.key}
                type="button"
                data-testid={`reports-sort-${opt.key}`}
                data-active={active ? "true" : "false"}
                onClick={() => onSortChange(opt.key)}
                className="gs-v3-popover-option w-full px-2 text-[12px]"
              >
                <span>{opt.label}</span>
                {active && <StudioIcon name="check" size="xs" className="shrink-0" />}
              </button>
            );
          })}
        </div>
      </div>

      {/* 汇总与重置 */}
      <div className="gs-hairline-t pt-2 flex items-center justify-between gap-2 text-[11px]">
        <span className="tabular-nums text-[var(--faint-foreground,var(--gs-text-subtle))]">
          结构化 {structuredCount} / 共 {totalCount}
        </span>
        <button
          type="button"
          data-testid="reports-filter-reset"
          disabled={!hasActive}
          onClick={() => onReset()}
          className="border-0 bg-transparent px-1.5 py-0.5 rounded-md text-[11px] font-medium text-[var(--muted-foreground,var(--gs-text-muted))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text-strong))] disabled:opacity-40 disabled:cursor-not-allowed transition"
        >
          重置筛选
        </button>
      </div>
    </div>,
    document.body,
  );
}

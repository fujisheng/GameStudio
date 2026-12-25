import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { TaskDifficulty } from "@gamestudio/protocol";
import { DIFFICULTY_CELL_OPTIONS } from "../../lib/model-pool-ui";
import { ActionSheet } from "../ui/ActionSheet";
import { useIsCompactViewport } from "../ui/Sheet";

export interface MatrixCellPopoverProps {
  open: boolean;
  anchorRect: DOMRect | null;
  modelLabel: string;
  columnLabel: string;
  value: TaskDifficulty | null;
  disabled?: boolean;
  onSelect: (next: TaskDifficulty | null) => void;
  onClose: () => void;
}

const POPOVER_MARGIN = 10;

export function MatrixCellPopover({
  open,
  anchorRect,
  modelLabel,
  columnLabel,
  value,
  disabled = false,
  onSelect,
  onClose,
}: MatrixCellPopoverProps) {
  const isCompact = useIsCompactViewport();
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const [coords, setCoords] = useState<{ top: number; left: number }>({
    top: 0,
    left: 0,
  });

  useLayoutEffect(() => {
    if (!open || isCompact || !anchorRect || typeof window === "undefined") return;
    const popEl = popoverRef.current;
    const popWidth = popEl?.offsetWidth || 242;
    const popHeight = popEl?.offsetHeight || 76;
    const vw = window.innerWidth || 1440;
    const vh = window.innerHeight || 900;
    let left = anchorRect.left + anchorRect.width / 2 - popWidth / 2;
    left = Math.max(POPOVER_MARGIN, Math.min(left, vw - popWidth - POPOVER_MARGIN));
    let top = anchorRect.bottom + 6;
    if (top + popHeight > vh - POPOVER_MARGIN && anchorRect.top - popHeight - 6 >= POPOVER_MARGIN) {
      top = anchorRect.top - popHeight - 6;
    }
    top = Math.max(POPOVER_MARGIN, Math.min(top, vh - popHeight - POPOVER_MARGIN));
    setCoords({ top, left });
  }, [open, isCompact, anchorRect]);

  useEffect(() => {
    if (!open || isCompact) return;
    const activeIdx = Math.max(
      0,
      DIFFICULTY_CELL_OPTIONS.findIndex((o) => o.value === value),
    );
    const raf = window.requestAnimationFrame(() => {
      optionRefs.current[activeIdx]?.focus({ preventScroll: true });
    });
    const onMouseDown = (ev: MouseEvent) => {
      const target = ev.target as Node | null;
      if (target && popoverRef.current?.contains(target)) return;
      onClose();
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        ev.preventDefault();
        ev.stopPropagation();
        onClose();
      }
    };
    const onScrollOrResize = () => onClose();
    document.addEventListener("mousedown", onMouseDown);
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("resize", onScrollOrResize);
    window.addEventListener("scroll", onScrollOrResize, true);
    return () => {
      window.cancelAnimationFrame(raf);
      document.removeEventListener("mousedown", onMouseDown);
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("resize", onScrollOrResize);
      window.removeEventListener("scroll", onScrollOrResize, true);
    };
  }, [open, isCompact, onClose, value]);

  if (!open) return null;

  if (isCompact) {
    return (
      <ActionSheet
        open={open}
        onClose={onClose}
        title={`${modelLabel} · ${columnLabel}`}
        description="选择该模型承担此能力的最高难度"
        testId="matrix-cell-action-sheet"
        items={DIFFICULTY_CELL_OPTIONS.map((opt) => ({
          id: opt.value ?? "none",
          label: `${opt.shortLabel} · ${opt.label}`,
          description: opt.hint,
          checked: opt.value === value,
          disabled,
          testId: `matrix-cell-option-${opt.value ?? "none"}`,
          onSelect: () => {
            if (!disabled) onSelect(opt.value);
          },
        }))}
      />
    );
  }

  if (typeof document === "undefined") return null;

  return createPortal(
    <div
      ref={popoverRef}
      role="dialog"
      aria-label={`设置 ${modelLabel} 的 ${columnLabel} 难度`}
      data-testid="matrix-cell-popover"
      className="gs-matrix-cell-popover gs-squircle"
      style={{ top: coords.top, left: coords.left }}
      onKeyDown={(ev) => {
        const idx = optionRefs.current.findIndex((el) => el === document.activeElement);
        const currentIdx = idx >= 0 ? idx : Math.max(0, DIFFICULTY_CELL_OPTIONS.findIndex((o) => o.value === value));
        if (ev.key === "ArrowRight") {
          ev.preventDefault();
          const nextIdx = (currentIdx + 1) % DIFFICULTY_CELL_OPTIONS.length;
          optionRefs.current[nextIdx]?.focus({ preventScroll: true });
        } else if (ev.key === "ArrowLeft") {
          ev.preventDefault();
          const prevIdx =
            (currentIdx - 1 + DIFFICULTY_CELL_OPTIONS.length) %
            DIFFICULTY_CELL_OPTIONS.length;
          optionRefs.current[prevIdx]?.focus({ preventScroll: true });
        } else if (ev.key === "Home") {
          ev.preventDefault();
          optionRefs.current[0]?.focus({ preventScroll: true });
        } else if (ev.key === "End") {
          ev.preventDefault();
          optionRefs.current[DIFFICULTY_CELL_OPTIONS.length - 1]?.focus({
            preventScroll: true,
          });
        }
      }}
    >
      <div className="gs-matrix-popover-header">
        <span className="truncate font-medium text-[var(--gs-text-secondary)]">
          {columnLabel}
        </span>
        <span className="truncate opacity-80">{modelLabel}</span>
      </div>
      <div role="radiogroup" aria-label={`${columnLabel} 难度`} className="gs-matrix-popover-segments">
        {DIFFICULTY_CELL_OPTIONS.map((opt, idx) => {
          const selected = opt.value === value;
          const tierAttr = opt.value ?? "none";
          return (
            <button
              key={tierAttr}
              ref={(el) => {
                optionRefs.current[idx] = el;
              }}
              type="button"
              role="radio"
              aria-checked={selected}
              disabled={disabled}
              data-testid={`matrix-cell-option-${tierAttr}`}
              data-selected={selected ? "true" : "false"}
              data-tier={tierAttr}
              className="gs-matrix-popover-option"
              onClick={() => {
                if (disabled) return;
                onSelect(opt.value);
                onClose();
              }}
            >
              <span className="leading-none">{opt.shortLabel}</span>
              <span className="text-[11px] font-normal opacity-80 leading-tight mt-0.5">
                {opt.label}
              </span>
            </button>
          );
        })}
      </div>
    </div>,
    document.body,
  );
}

import { useEffect, useState, type RefObject } from "react";
import type { ReportAnnotationAnchor } from "../lib/api";
import { extractSelectionAnchorFromContainer } from "../lib/report-annotations-ui";
import { StudioIcon } from "./icons";

export interface ReportAnnotationSelectionToolbarProps {
  containerRef: RefObject<HTMLElement | null>;
  active: boolean;
  onAnnotateSelection: (anchor: ReportAnnotationAnchor) => void;
  testId?: string;
}

interface FloatingToolbarState {
  anchor: ReportAnnotationAnchor;
  top: number;
  left: number;
}

export function ReportAnnotationSelectionToolbar({
  containerRef,
  active,
  onAnnotateSelection,
  testId = "report-selection-annotate-toolbar",
}: ReportAnnotationSelectionToolbarProps) {
  const [floating, setFloating] = useState<FloatingToolbarState | null>(null);

  useEffect(() => {
    if (!active) {
      setFloating(null);
      return;
    }

    const syncSelection = () => {
      const container = containerRef.current;
      const sel =
        typeof window !== "undefined" ? window.getSelection() : null;
      const anchor = extractSelectionAnchorFromContainer(container, sel);
      if (!anchor || !sel || sel.rangeCount === 0) {
        setFloating(null);
        return;
      }
      const range = sel.getRangeAt(0);
      const rect = range.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) {
        setFloating(null);
        return;
      }
      const vw = typeof window !== "undefined" ? window.innerWidth : 1360;
      const top = Math.max(12, rect.top - 42);
      const left = Math.min(Math.max(16, rect.left + rect.width / 2 - 72), vw - 180);
      setFloating({ anchor, top, left });
    };

    const handleClearOnScroll = () => {
      setFloating(null);
    };

    document.addEventListener("selectionchange", syncSelection);
    document.addEventListener("mouseup", syncSelection);
    document.addEventListener("keyup", syncSelection);
    window.addEventListener("scroll", handleClearOnScroll, true);

    return () => {
      document.removeEventListener("selectionchange", syncSelection);
      document.removeEventListener("mouseup", syncSelection);
      document.removeEventListener("keyup", syncSelection);
      window.removeEventListener("scroll", handleClearOnScroll, true);
    };
  }, [active, containerRef]);

  if (!active || !floating) {
    return null;
  }

  return (
    <div
      data-testid={testId}
      style={{
        position: "fixed",
        top: `${floating.top}px`,
        left: `${floating.left}px`,
        zIndex: 60,
      }}
      className="gs-annotation-selection-bar rounded-full border p-1 flex items-center gap-1"
    >
      <button
        type="button"
        data-testid="report-selection-annotate-btn"
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => {
          const picked = floating.anchor;
          setFloating(null);
          try {
            window.getSelection()?.removeAllRanges();
          } catch {
            // ignore selection clear errors in jsdom
          }
          onAnnotateSelection(picked);
        }}
        className="gs-btn-primary inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-semibold"
      >
        <StudioIcon name="edit" size="xs" />
        <span>批注选中内容</span>
      </button>
    </div>
  );
}

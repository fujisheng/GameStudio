import { act, render } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ReportAnnotation } from "../src/lib/api";
import { resolveAnnotationLayouts } from "../src/lib/report-annotation-dom";
import { ReportInlineAnnotationLayer } from "../src/components/ReportInlineAnnotationLayer";
import type { TargetReportAnnotationsController } from "../src/lib/use-target-report-annotations";

function makeAnnotation(id: string, quoteText: string, sectionKey?: string): ReportAnnotation {
  return {
    id,
    projectId: "proj-1",
    targetKind: "task_report",
    targetId: "tkt-1",
    kind: "issue",
    status: "open",
    commentMd: `Note for ${quoteText}`,
    authorUserId: "u1",
    authorName: "Producer",
    anchor: {
      sectionKey: sectionKey ?? null,
      sectionLabel: null,
      quoteText,
      prefixText: null,
      suffixText: null,
    },
    convertedTicketIds: [],
    convertedMessageId: null,
    convertedAt: null,
    createdAt: 1000,
    updatedAt: 1000,
  } as unknown as ReportAnnotation;
}

function makeController(annotations: ReportAnnotation[]): TargetReportAnnotationsController {
  return {
    targetKey: "task_report:tkt-1",
    annotations,
    openCount: annotations.length,
    totalCount: annotations.length,
    loading: false,
    error: null,
    mutating: false,
    converting: false,
    refresh: vi.fn(async () => {}),
    createAnnotation: vi.fn(async () => annotations[0]!),
    updateAnnotation: vi.fn(async () => annotations[0]!),
    deleteAnnotation: vi.fn(async () => {}),
    convertAnnotations: vi.fn(async () => ({
      messageId: "m1",
      annotationIds: [],
      compiledPrompt: "",
    })),
  };
}

describe("Annotation DOM layout O(N) text-index sharing and scoped transitionend", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("walks the DOM once per resolveAnnotationLayouts pass across 8 annotations", () => {
    const container = document.createElement("div");
    const annotations: ReportAnnotation[] = [];
    for (let i = 1; i <= 8; i += 1) {
      const p = document.createElement("p");
      p.textContent = `Paragraph ${i} containing unique phrase token-${i} inside report body.`;
      container.appendChild(p);
      annotations.push(makeAnnotation(`ann-${i}`, `unique phrase token-${i}`));
    }
    document.body.appendChild(container);
    try {
      const walkerSpy = vi.spyOn(document, "createTreeWalker");
      const layouts = resolveAnnotationLayouts(container, annotations);
      expect(layouts).toHaveLength(8);
      for (const layout of layouts) {
        expect(layout.hasRangeMatch).toBe(true);
      }
      expect(walkerSpy).toHaveBeenCalledTimes(1);
    } finally {
      container.remove();
    }
  });

  it("ignores unrelated cosmetic transitionend events (color/opacity) while reacting to ancestor layout width transitions", () => {
    const rafCallbacks: FrameRequestCallback[] = [];
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => {
      rafCallbacks.push(cb);
      return rafCallbacks.length;
    });
    vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});

    const annotations = [makeAnnotation("ann-1", "alpha quote segment")];
    const controller = makeController(annotations);

    function Harness() {
      const containerRef = useRef<HTMLDivElement | null>(null);
      return (
        <div>
          <button type="button" data-testid="unrelated-btn">
            Sidebar Hover Button
          </button>
          <div data-testid="layout-ancestor">
            <div ref={containerRef} data-testid="report-body">
              <p>Text with alpha quote segment inside.</p>
            </div>
            <ReportInlineAnnotationLayer
              containerRef={containerRef}
              active={true}
              controller={controller}
            />
          </div>
        </div>
      );
    }

    const { getByTestId } = render(<Harness />);
    // Drain initial mount layout
    act(() => {
      while (rafCallbacks.length > 0) rafCallbacks.shift()!(16);
    });

    const walkerSpy = vi.spyOn(document, "createTreeWalker");
    const unrelatedBtn = getByTestId("unrelated-btn");

    // 1. Cosmetic color/opacity transitions on unrelated button must NOT schedule recompute
    for (const prop of ["color", "opacity", "background-color", "box-shadow"]) {
      const ev = new Event("transitionend", { bubbles: true }) as TransitionEvent;
      Object.defineProperty(ev, "propertyName", { value: prop });
      act(() => {
        unrelatedBtn.dispatchEvent(ev);
        while (rafCallbacks.length > 0) rafCallbacks.shift()!(32);
      });
    }
    expect(walkerSpy).toHaveBeenCalledTimes(0);

    // 2. Layout-affecting width transition on an ancestor of container MUST trigger recompute
    const ancestor = getByTestId("layout-ancestor");
    const widthEv = new Event("transitionend", { bubbles: true }) as TransitionEvent;
    Object.defineProperty(widthEv, "propertyName", { value: "width" });
    act(() => {
      ancestor.dispatchEvent(widthEv);
      while (rafCallbacks.length > 0) rafCallbacks.shift()!(48);
    });
    expect(walkerSpy).toHaveBeenCalledTimes(1);
  });
});

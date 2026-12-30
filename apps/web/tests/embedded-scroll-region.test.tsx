import { useRef } from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  EmbeddedIframeScrollRegion,
  EmbeddedScrollRegion,
} from "../src/components/ui/EmbeddedScrollRegion";
import {
  scrollOuterBy,
  useOuterScrollPassThrough,
} from "../src/lib/use-outer-scroll-pass-through";
import {
  EMBED_SCROLL_MSG_METRICS,
  EMBED_SCROLL_MSG_SCROLL_TO,
  EMBED_SCROLL_MSG_WHEEL,
  appendEmbedScrollParams,
  injectEmbedScrollBridgeHtml,
} from "../src/lib/embed-scroll-bridge";

function defineScrollMetrics(
  el: HTMLElement,
  metrics: {
    scrollHeight?: number;
    clientHeight?: number;
    scrollWidth?: number;
    clientWidth?: number;
    scrollTop?: number;
    scrollLeft?: number;
  },
) {
  let _scrollTop = metrics.scrollTop ?? 0;
  let _scrollLeft = metrics.scrollLeft ?? 0;
  if (metrics.scrollHeight !== undefined) {
    Object.defineProperty(el, "scrollHeight", {
      configurable: true,
      get: () => metrics.scrollHeight!,
    });
  }
  if (metrics.clientHeight !== undefined) {
    Object.defineProperty(el, "clientHeight", {
      configurable: true,
      get: () => metrics.clientHeight!,
    });
  }
  if (metrics.scrollWidth !== undefined) {
    Object.defineProperty(el, "scrollWidth", {
      configurable: true,
      get: () => metrics.scrollWidth!,
    });
  }
  if (metrics.clientWidth !== undefined) {
    Object.defineProperty(el, "clientWidth", {
      configurable: true,
      get: () => metrics.clientWidth!,
    });
  }
  Object.defineProperty(el, "scrollTop", {
    configurable: true,
    get: () => _scrollTop,
    set: (v: number) => {
      const max = Math.max(0, (metrics.scrollHeight ?? el.scrollHeight) - (metrics.clientHeight ?? el.clientHeight));
      _scrollTop = Math.max(0, Math.min(max, v));
    },
  });
  Object.defineProperty(el, "scrollLeft", {
    configurable: true,
    get: () => _scrollLeft,
    set: (v: number) => {
      const max = Math.max(0, (metrics.scrollWidth ?? el.scrollWidth) - (metrics.clientWidth ?? el.clientWidth));
      _scrollLeft = Math.max(0, Math.min(max, v));
    },
  });
}

function mockRect(el: HTMLElement, rect: Partial<DOMRect>) {
  const full = {
    x: rect.left ?? 0,
    y: rect.top ?? 0,
    left: rect.left ?? 0,
    top: rect.top ?? 0,
    width: rect.width ?? 0,
    height: rect.height ?? 0,
    right: (rect.left ?? 0) + (rect.width ?? 0),
    bottom: (rect.top ?? 0) + (rect.height ?? 0),
    toJSON: () => ({}),
  };
  el.getBoundingClientRect = () => full as DOMRect;
}

function firePointer(
  el: HTMLElement,
  type: "pointerdown" | "pointermove" | "pointerup",
  opts: { pointerId: number; clientX: number; clientY: number; button?: number },
) {
  const ev = new Event(type, { bubbles: true, cancelable: true }) as PointerEvent;
  Object.defineProperties(ev, {
    pointerId: { value: opts.pointerId },
    pointerType: { value: "mouse" },
    button: { value: opts.button ?? 0 },
    clientX: { value: opts.clientX },
    clientY: { value: opts.clientY },
  });
  act(() => {
    el.dispatchEvent(ev);
  });
}

describe("EmbeddedScrollRegion & outer scroll pass-through", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("uses native W3C scroll-chaining axes without overflow-hidden or overscroll-contain traps", () => {
    const { rerender } = render(
      <EmbeddedScrollRegion
        axes="horizontal"
        viewportTestId="embedded-vp"
        ariaLabel="横向表格"
      >
        <button type="button">内部按钮</button>
      </EmbeddedScrollRegion>,
    );
    const vp = screen.getByTestId("embedded-vp");
    expect(vp.getAttribute("data-gs-embedded-scroll-viewport")).toBe("true");
    expect(vp.getAttribute("data-gs-scroll-axes")).toBe("horizontal");
    expect(vp.className).toContain("overflow-x-auto");
    expect(vp.className).toContain("overflow-y-hidden");
    expect(vp.className).toContain("overscroll-x-contain");
    expect(vp.className).toContain("overscroll-y-auto");
    expect(vp.className).toContain("[touch-action:pan-x_pan-y]");
    expect(vp.className).not.toContain("overflow-hidden");
    expect(vp.className).not.toContain("overscroll-contain");
    expect(screen.getByRole("button", { name: "内部按钮" })).toBeTruthy();

    rerender(
      <EmbeddedScrollRegion
        axes="vertical"
        maxHeightClassName="max-h-80"
        viewportTestId="embedded-vp"
        ariaLabel="纵向内嵌区"
      >
        <button type="button">内部按钮</button>
      </EmbeddedScrollRegion>,
    );
    expect(vp.getAttribute("data-gs-scroll-axes")).toBe("vertical");
    expect(vp.className).toContain("overflow-x-hidden");
    expect(vp.className).toContain("overflow-y-auto");
    expect(vp.className).toContain("overscroll-x-auto");
    expect(vp.className).toContain("overscroll-y-auto");
    expect(vp.className).toContain("[touch-action:pan-x_pan-y]");
    expect(vp.className).not.toContain("overflow-hidden");
    expect(vp.className).not.toContain("overscroll-contain");

    rerender(
      <EmbeddedScrollRegion
        axes="both"
        maxHeightClassName="max-h-80"
        viewportTestId="embedded-vp"
        ariaLabel="双向内嵌区"
      >
        <button type="button">内部按钮</button>
      </EmbeddedScrollRegion>,
    );
    expect(vp.getAttribute("data-gs-scroll-axes")).toBe("both");
    expect(vp.className).toContain("overflow-x-auto");
    expect(vp.className).toContain("overflow-y-auto");
    expect(vp.className).toContain("overscroll-x-contain");
    expect(vp.className).toContain("overscroll-y-auto");
    expect(vp.className).toContain("[touch-action:pan-x_pan-y]");
    expect(vp.className).not.toContain("overflow-hidden");
    expect(vp.className).not.toContain("overscroll-contain");
  });

  it("hides rails when content fits and shows draggable vertical/horizontal rails when overflowing", () => {
    const { container } = render(
      <EmbeddedScrollRegion
        axes="both"
        viewportTestId="overflow-vp"
        ariaLabel="长代码块"
      >
        <div data-testid="inner-content">very long content</div>
      </EmbeddedScrollRegion>,
    );
    const vp = screen.getByTestId("overflow-vp");
    // Initially jsdom reports 0/0 so rails stay hidden
    expect(screen.queryByTestId("embedded-scroll-rail-vertical")).toBeNull();
    expect(screen.queryByTestId("embedded-scroll-rail-horizontal")).toBeNull();

    // Simulate vertical + horizontal overflow
    defineScrollMetrics(vp, {
      scrollHeight: 1000,
      clientHeight: 200,
      scrollWidth: 900,
      clientWidth: 300,
      scrollTop: 0,
      scrollLeft: 0,
    });
    act(() => {
      window.dispatchEvent(new Event("resize"));
    });

    const vRail = screen.getByTestId("embedded-scroll-rail-vertical");
    const vThumb = screen.getByTestId("embedded-scroll-thumb-vertical");
    const hRail = screen.getByTestId("embedded-scroll-rail-horizontal");
    const hThumb = screen.getByTestId("embedded-scroll-thumb-horizontal");

    expect(vRail.getAttribute("role")).toBe("scrollbar");
    expect(vRail.getAttribute("aria-orientation")).toBe("vertical");
    expect(vRail.getAttribute("aria-valuemax")).toBe("800");
    expect(hRail.getAttribute("role")).toBe("scrollbar");
    expect(hRail.getAttribute("aria-orientation")).toBe("horizontal");
    expect(hRail.getAttribute("aria-valuemax")).toBe("600");

    // Drag vertical thumb halfway down
    mockRect(vRail, { top: 0, left: 300, width: 20, height: 200 });
    mockRect(vThumb, { top: 0, left: 300, width: 20, height: 40 });
    firePointer(vThumb, "pointerdown", { pointerId: 1, clientY: 20, clientX: 310, button: 0 });
    firePointer(vThumb, "pointermove", { pointerId: 1, clientY: 100, clientX: 310 });
    firePointer(vThumb, "pointerup", { pointerId: 1, clientY: 100, clientX: 310 });
    expect(vp.scrollTop).toBe(400);

    // Drag horizontal thumb halfway right
    mockRect(hRail, { top: 200, left: 0, width: 300, height: 20 });
    mockRect(hThumb, { top: 200, left: 0, width: 100, height: 20 });
    firePointer(hThumb, "pointerdown", { pointerId: 2, clientX: 50, clientY: 210, button: 0 });
    firePointer(hThumb, "pointermove", { pointerId: 2, clientX: 150, clientY: 210 });
    firePointer(hThumb, "pointerup", { pointerId: 2, clientX: 150, clientY: 210 });
    expect(vp.scrollLeft).toBe(300);

    // Keyboard navigation on focused vertical rail
    fireEvent.keyDown(vRail, { key: "Home" });
    expect(vp.scrollTop).toBe(0);
    fireEvent.keyDown(vRail, { key: "End" });
    expect(vp.scrollTop).toBe(800);
    fireEvent.keyDown(vRail, { key: "ArrowUp" });
    expect(vp.scrollTop).toBeLessThan(800);
    expect(container.querySelector("[data-gs-embedded-scroll-root]")).toBeTruthy();
  });

  it("scrollOuterBy and useOuterScrollPassThrough forward wheel deltas to outer scroller and chain boundaries", () => {
    function Harness() {
      const shieldRef = useRef<HTMLDivElement | null>(null);
      useOuterScrollPassThrough(shieldRef, true);
      return (
        <div
          data-testid="grand-outer"
          style={{ overflowY: "auto" }}
          className="gs-scroll-pane"
        >
          <div
            data-testid="near-outer"
            style={{ overflowY: "auto" }}
            className="gs-scroll-pane"
          >
            <div data-testid="shield" ref={shieldRef}>
              shield
            </div>
          </div>
        </div>
      );
    }
    render(<Harness />);
    const grand = screen.getByTestId("grand-outer");
    const near = screen.getByTestId("near-outer");
    const shield = screen.getByTestId("shield");

    defineScrollMetrics(grand, { scrollHeight: 2000, clientHeight: 500, scrollTop: 0 });
    defineScrollMetrics(near, { scrollHeight: 600, clientHeight: 500, scrollTop: 80 });

    const ev = new WheelEvent("wheel", { deltaY: 60, bubbles: true, cancelable: true });
    shield.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(true);
    // near can absorb 20 (from 80 -> 100), remaining 40 chains to grand
    expect(near.scrollTop).toBe(100);
    expect(grand.scrollTop).toBe(40);

    // Direct helper call
    expect(scrollOuterBy(shield, 100)).toBe(true);
    expect(grand.scrollTop).toBe(140);
  });

  it("EmbeddedIframeScrollRegion preserves strict sandbox, forwards shield wheel to outer, syncs rails via postMessage, and toggles interactive mode", () => {
    render(
      <div
        data-testid="outer-scroller"
        style={{ overflowY: "auto" }}
        className="gs-scroll-pane"
      >
        <EmbeddedIframeScrollRegion
          title="沙箱预览测试"
          src="/sandbox/artifacts/art_1/"
          sandbox="allow-scripts allow-forms"
          heightClassName="h-60"
          ariaLabel="HTML 产物预览"
        />
      </div>,
    );

    const outer = screen.getByTestId("outer-scroller");
    defineScrollMetrics(outer, { scrollHeight: 1500, clientHeight: 500, scrollTop: 0 });

    const iframe = screen.getByTitle("沙箱预览测试") as HTMLIFrameElement;
    expect(iframe.getAttribute("sandbox")).toBe("allow-scripts allow-forms");
    expect(iframe.getAttribute("sandbox")).not.toContain("allow-same-origin");
    const src = iframe.getAttribute("src") ?? "";
    expect(src).toContain("gsEmbedScroll=1");
    const channel = new URL(src, "http://localhost").searchParams.get("gsEmbedChannel")!;
    expect(channel).toMatch(/^[a-zA-Z0-9_-]+$/);

    // Wheel on default shield scrolls outer container
    const shield = screen.getByTestId("embedded-iframe-scroll-shield");
    const wheelEv = new WheelEvent("wheel", { deltaY: 120, bubbles: true, cancelable: true });
    shield.dispatchEvent(wheelEv);
    expect(wheelEv.defaultPrevented).toBe(true);
    expect(outer.scrollTop).toBe(120);

    // Mock contentWindow.postMessage and send metrics message
    const postSpy = vi.fn();
    const fakeWin = { postMessage: postSpy } as unknown as Window;
    Object.defineProperty(iframe, "contentWindow", { configurable: true, get: () => fakeWin });

    act(() => {
      window.dispatchEvent(
        new MessageEvent("message", {
          source: fakeWin,
          data: {
            type: EMBED_SCROLL_MSG_METRICS,
            channel,
            scrollTop: 0,
            scrollHeight: 1000,
            clientHeight: 240,
            scrollLeft: 0,
            scrollWidth: 400,
            clientWidth: 400,
          },
        }),
      );
    });

    const vRail = screen.getByTestId("embedded-scroll-rail-vertical");
    const vThumb = screen.getByTestId("embedded-scroll-thumb-vertical");
    mockRect(vRail, { top: 0, left: 300, width: 20, height: 240 });
    mockRect(vThumb, { top: 0, left: 300, width: 20, height: 58 });

    firePointer(vThumb, "pointerdown", { pointerId: 3, clientY: 29, clientX: 310, button: 0 });
    firePointer(vThumb, "pointermove", { pointerId: 3, clientY: 120, clientX: 310 });
    firePointer(vThumb, "pointerup", { pointerId: 3, clientY: 120, clientX: 310 });

    expect(postSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        type: EMBED_SCROLL_MSG_SCROLL_TO,
        channel,
        top: expect.any(Number),
      }),
      "*",
    );

    // Toggle interactive mode and ensure forwarded wheel messages still scroll outer
    fireEvent.click(screen.getByTestId("embedded-iframe-interactive-toggle"));
    expect(screen.queryByTestId("embedded-iframe-scroll-shield")).toBeNull();
    act(() => {
      window.dispatchEvent(
        new MessageEvent("message", {
          source: fakeWin,
          data: {
            type: EMBED_SCROLL_MSG_WHEEL,
            channel,
            deltaY: 80,
            deltaX: 0,
            deltaMode: 0,
          },
        }),
      );
    });
    expect(outer.scrollTop).toBe(200);

    // Exit interactive mode restores shield
    fireEvent.click(screen.getByTestId("embedded-iframe-interactive-toggle"));
    expect(screen.getByTestId("embedded-iframe-scroll-shield")).toBeTruthy();
  });

  it("embed-scroll-bridge helpers sanitize channel and append query params safely", () => {
    expect(appendEmbedScrollParams("/sandbox/artifacts/a1/", "chan_1")).toBe(
      "/sandbox/artifacts/a1/?gsEmbedScroll=1&gsEmbedChannel=chan_1",
    );
    expect(appendEmbedScrollParams("https://example.com/demo", "c1")).toBe(
      "https://example.com/demo",
    );
    const html = injectEmbedScrollBridgeHtml("<html><body><p>hi</p></body></html>", "safe_1;alert(1)");
    expect(html).toContain("data-gs-embed-scroll-bridge");
    expect(html).toContain('"safe_1alert1"');
    expect(html).not.toContain("safe_1;alert(1)");
  });

  it("re-measures and shows rails when measureKey changes without window resize", () => {
    const { rerender } = render(
      <EmbeddedScrollRegion
        axes="both"
        measureKey="1"
        viewportTestId="zoom-vp"
        ariaLabel="缩放图表"
      >
        <div>chart</div>
      </EmbeddedScrollRegion>,
    );
    const vp = screen.getByTestId("zoom-vp");
    expect(screen.queryByTestId("embedded-scroll-rail-vertical")).toBeNull();

    defineScrollMetrics(vp, {
      scrollHeight: 600,
      clientHeight: 240,
      scrollWidth: 500,
      clientWidth: 300,
      scrollTop: 0,
      scrollLeft: 0,
    });
    rerender(
      <EmbeddedScrollRegion
        axes="both"
        measureKey="1.5"
        viewportTestId="zoom-vp"
        ariaLabel="缩放图表"
      >
        <div>chart</div>
      </EmbeddedScrollRegion>,
    );

    expect(screen.getByTestId("embedded-scroll-rail-vertical")).toBeTruthy();
    expect(screen.getByTestId("embedded-scroll-rail-horizontal")).toBeTruthy();
  });
});

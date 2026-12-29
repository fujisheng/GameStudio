/**
 * @vitest-environment jsdom
 */
import { useRef } from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useChatAutoScroll } from "../src/lib/use-chat-auto-scroll";

interface HarnessProps {
  sessionKey: string;
  dataReady: boolean;
  contentVersion: string;
  tailKey?: string;
  isDetachedHistory?: boolean;
  nearBottomThresholdPx?: number;
  shouldSuppressAutoPin?: () => boolean;
}

let latestApi: ReturnType<typeof useChatAutoScroll> | null = null;

function AutoScrollHarness(props: HarnessProps) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const innerRef = useRef<HTMLDivElement | null>(null);
  const api = useChatAutoScroll({
    scrollRef,
    innerRef,
    sessionKey: props.sessionKey,
    dataReady: props.dataReady,
    contentVersion: props.contentVersion,
    tailKey: props.tailKey,
    isDetachedHistory: props.isDetachedHistory,
    nearBottomThresholdPx: props.nearBottomThresholdPx,
    shouldSuppressAutoPin: props.shouldSuppressAutoPin,
  });
  latestApi = api;
  return (
    <div
      ref={scrollRef}
      data-testid="harness-scroll"
      onScroll={api.handleScroll}
    >
      <div ref={innerRef} data-testid="harness-inner">
        {props.contentVersion}
      </div>
      <span data-testid="show-btn">{api.showScrollToBottom ? "yes" : "no"}</span>
      <span data-testid="has-new">{api.hasNewMessages ? "yes" : "no"}</span>
    </div>
  );
}

class FakeResizeObserver {
  static instances: FakeResizeObserver[] = [];
  callback: ResizeObserverCallback;
  observed: Element[] = [];
  disconnected = false;

  constructor(cb: ResizeObserverCallback) {
    this.callback = cb;
    FakeResizeObserver.instances.push(this);
  }

  observe(target: Element) {
    this.observed.push(target);
  }

  unobserve() {}

  disconnect() {
    this.disconnected = true;
  }

  trigger() {
    this.callback([], this as unknown as ResizeObserver);
  }
}

function attachScrollMetrics(
  el: HTMLElement,
  opts: { scrollHeight: number; clientHeight: number; scrollTop?: number },
) {
  const state = {
    scrollHeight: opts.scrollHeight,
    clientHeight: opts.clientHeight,
    scrollTop: opts.scrollTop ?? 0,
  };
  Object.defineProperty(el, "scrollHeight", {
    configurable: true,
    get: () => state.scrollHeight,
    set: (v: number) => {
      state.scrollHeight = v;
    },
  });
  Object.defineProperty(el, "clientHeight", {
    configurable: true,
    get: () => state.clientHeight,
    set: (v: number) => {
      state.clientHeight = v;
    },
  });
  Object.defineProperty(el, "scrollTop", {
    configurable: true,
    get: () => state.scrollTop,
    set: (v: number) => {
      state.scrollTop = Number(v) || 0;
    },
  });
  return state;
}

describe("useChatAutoScroll", () => {
  const origRO = globalThis.ResizeObserver;

  beforeEach(() => {
    latestApi = null;
    FakeResizeObserver.instances = [];
    globalThis.ResizeObserver = FakeResizeObserver as unknown as typeof ResizeObserver;
  });

  afterEach(() => {
    cleanup();
    globalThis.ResizeObserver = origRO;
    document.documentElement.removeAttribute("data-reduced-motion");
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("waits for dataReady and pins instantaneously to bottom on initial load", () => {
    const { rerender } = render(
      <AutoScrollHarness sessionKey="s1" dataReady={false} contentVersion="0:" />,
    );
    const scrollEl = screen.getByTestId("harness-scroll");
    const metrics = attachScrollMetrics(scrollEl, {
      scrollHeight: 1200,
      clientHeight: 400,
      scrollTop: 0,
    });

    // Still loading: must not prematurely consume initial pin
    expect(metrics.scrollTop).toBe(0);

    rerender(
      <AutoScrollHarness sessionKey="s1" dataReady={true} contentVersion="5:m5" />,
    );
    expect(metrics.scrollTop).toBe(1200);
    expect(screen.getByTestId("show-btn")).toHaveTextContent("no");
    expect(screen.getByTestId("has-new")).toHaveTextContent("no");
  });

  it("resets and re-pins to bottom when sessionKey changes even with identical contentVersion", () => {
    const { rerender } = render(
      <AutoScrollHarness sessionKey="s1" dataReady={true} contentVersion="3:m3" />,
    );
    const scrollEl = screen.getByTestId("harness-scroll");
    const metrics = attachScrollMetrics(scrollEl, {
      scrollHeight: 1500,
      clientHeight: 500,
      scrollTop: 120,
    });

    // User scrolled up in s1
    fireEvent.scroll(scrollEl);
    expect(screen.getByTestId("show-btn")).toHaveTextContent("yes");

    // Switch session to s2 with identical message count/contentVersion
    rerender(
      <AutoScrollHarness sessionKey="s2" dataReady={true} contentVersion="3:m3" />,
    );
    expect(metrics.scrollTop).toBe(1500);
    expect(screen.getByTestId("show-btn")).toHaveTextContent("no");
    expect(screen.getByTestId("has-new")).toHaveTextContent("no");
  });

  it("follows ResizeObserver height growth while sticking and stops after upward wheel", () => {
    render(
      <AutoScrollHarness sessionKey="s1" dataReady={true} contentVersion="2:m2" />,
    );
    const scrollEl = screen.getByTestId("harness-scroll");
    const metrics = attachScrollMetrics(scrollEl, {
      scrollHeight: 900,
      clientHeight: 400,
      scrollTop: 900,
    });

    const ro = FakeResizeObserver.instances[FakeResizeObserver.instances.length - 1]!;
    expect(ro).toBeTruthy();

    // Async card / image expands inner column -> auto-pins
    metrics.scrollHeight = 1400;
    act(() => {
      ro.trigger();
    });
    expect(metrics.scrollTop).toBe(1400);

    // User scrolls up with wheel -> stops following
    fireEvent.wheel(scrollEl, { deltaY: -120 });
    metrics.scrollTop = 200;
    metrics.scrollHeight = 1800;
    act(() => {
      ro.trigger();
    });
    expect(metrics.scrollTop).toBe(200);
  });

  it("shows button and lights hasNewMessages without yanking scroll when new tail arrives while scrolled up", () => {
    const { rerender } = render(
      <AutoScrollHarness
        sessionKey="s1"
        dataReady={true}
        contentVersion="3:m3"
        tailKey="3:m3"
      />,
    );
    const scrollEl = screen.getByTestId("harness-scroll");
    const metrics = attachScrollMetrics(scrollEl, {
      scrollHeight: 1400,
      clientHeight: 400,
      scrollTop: 150,
    });

    fireEvent.scroll(scrollEl);
    expect(screen.getByTestId("show-btn")).toHaveTextContent("yes");
    expect(screen.getByTestId("has-new")).toHaveTextContent("no");

    rerender(
      <AutoScrollHarness
        sessionKey="s1"
        dataReady={true}
        contentVersion="4:m4"
        tailKey="4:m4"
      />,
    );
    expect(metrics.scrollTop).toBe(150);
    expect(screen.getByTestId("show-btn")).toHaveTextContent("yes");
    expect(screen.getByTestId("has-new")).toHaveTextContent("yes");
  });

  it("locks programmatic smooth scroll against intermediate scroll event flicker", () => {
    vi.useFakeTimers();
    render(
      <AutoScrollHarness
        sessionKey="s1"
        dataReady={true}
        contentVersion="5:m5"
        tailKey="5:m5"
      />,
    );
    const scrollEl = screen.getByTestId("harness-scroll");
    const metrics = attachScrollMetrics(scrollEl, {
      scrollHeight: 1400,
      clientHeight: 400,
      scrollTop: 100,
    });

    const scrollToSpy = vi.fn((opts: ScrollToOptions) => {
      // Simulate mid-animation position (still far from bottom)
      metrics.scrollTop = Math.round(((opts.top ?? 0) + 100) / 2);
    });
    scrollEl.scrollTo = scrollToSpy as unknown as typeof scrollEl.scrollTo;

    fireEvent.scroll(scrollEl);
    expect(screen.getByTestId("show-btn")).toHaveTextContent("yes");

    act(() => {
      latestApi!.scrollToBottom("smooth");
    });
    expect(scrollToSpy).toHaveBeenCalledWith({ top: 1400, behavior: "smooth" });
    expect(screen.getByTestId("show-btn")).toHaveTextContent("no");

    // Mid-animation scroll event must NOT flicker button back on
    fireEvent.scroll(scrollEl);
    expect(screen.getByTestId("show-btn")).toHaveTextContent("no");

    // Animation reaches bottom
    metrics.scrollTop = 1000;
    fireEvent.scroll(scrollEl);
    expect(screen.getByTestId("show-btn")).toHaveTextContent("no");
    expect(screen.getByTestId("has-new")).toHaveTextContent("no");
  });

  it("pauseAutoFollow prevents ResizeObserver from pulling back after outline jump", () => {
    render(
      <AutoScrollHarness sessionKey="s1" dataReady={true} contentVersion="4:m4" />,
    );
    const scrollEl = screen.getByTestId("harness-scroll");
    const metrics = attachScrollMetrics(scrollEl, {
      scrollHeight: 1400,
      clientHeight: 400,
      scrollTop: 1000,
    });
    const ro = FakeResizeObserver.instances[FakeResizeObserver.instances.length - 1]!;

    act(() => {
      latestApi!.pauseAutoFollow();
    });
    metrics.scrollTop = 300;
    metrics.scrollHeight = 1600;
    act(() => {
      ro.trigger();
    });
    expect(metrics.scrollTop).toBe(300);
  });

  it("never shows scroll-to-bottom button for short non-scrollable lists", () => {
    render(
      <AutoScrollHarness sessionKey="s1" dataReady={true} contentVersion="1:m1" />,
    );
    const scrollEl = screen.getByTestId("harness-scroll");
    attachScrollMetrics(scrollEl, {
      scrollHeight: 380,
      clientHeight: 500,
      scrollTop: 0,
    });

    fireEvent.scroll(scrollEl);
    expect(screen.getByTestId("show-btn")).toHaveTextContent("no");
  });
});

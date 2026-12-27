// @vitest-environment jsdom
import { useRef } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import type { DispatchOutlineItem } from "../src/lib/api";
import type { DiscussionMessage, OrgMessage } from "@gamestudio/protocol";
import {
  CHAT_OUTLINE_MAX_TICKS,
  fromDiscussionMessages,
  fromDispatchOutline,
  fromOrgMessages,
  fromWorkerBlocks,
  resolveNearestTickId,
  sampleOutlineTicks,
  useChatOutlineScrollSpy,
  type ChatOutlineTurnItem,
  type WorkerOutlineBlockLike,
} from "../src/lib/chat-outline";
import { ChatTurnMinimapOutline } from "../src/components/chat/ChatTurnMinimapOutline";

function makeTurnItems(
  count: number,
  options: { unloadedIds?: string[] } = {},
): ChatOutlineTurnItem[] {
  const unloaded = new Set(options.unloadedIds ?? []);
  return Array.from({ length: count }, (_, idx) => {
    const n = idx + 1;
    const id = `t-${n}`;
    return {
      id,
      turnIndex: n,
      role: "user" as const,
      preview: `第 ${n} 轮需求说明`,
      createdAt: 1_765_000_000_000 + idx * 60_000,
      loaded: !unloaded.has(id),
    };
  });
}

describe("chat-outline pure adapters & sampling", () => {
  it("fromDispatchOutline sorts ascending by turnIndex and marks loaded status", () => {
    const raw: DispatchOutlineItem[] = [
      { id: "m-3", turnIndex: 3, preview: "第三轮", createdAt: 3000 },
      { id: "m-1", turnIndex: 1, preview: "第一轮", createdAt: 1000 },
      { id: "m-2", turnIndex: 2, preview: "第二轮", createdAt: 2000 },
    ];
    const items = fromDispatchOutline(raw, new Set(["m-2", "m-3"]));
    expect(items.map((x) => x.id)).toEqual(["m-1", "m-2", "m-3"]);
    expect(items.map((x) => x.turnIndex)).toEqual([1, 2, 3]);
    expect(items.map((x) => x.loaded)).toEqual([false, true, true]);
    expect(items.every((x) => x.role === "user")).toBe(true);
  });

  it("fromOrgMessages excludes replies, sorts ascending, and filters by dm vs group mode", () => {
    const base: Omit<OrgMessage, "id" | "bodyMd" | "createdAt"> = {
      version: 1,
      idempotencyKey: "idem-1",
      projectId: "p-1",
      threadId: "th-1",
      authorUserId: null,
      authorMemberId: "mem-bot",
      authorKind: "bot",
      authorDisplayName: "主美",
      msgType: "chat",
      subject: "",
      replyToMessageId: null,
      workItemId: null,
      hopCount: 0,
      payload: {},
    };
    const messages: OrgMessage[] = [
      {
        ...base,
        id: "g-3",
        bodyMd: "拍板决策：采用 scheme B",
        createdAt: 3000,
        msgType: "decision",
      },
      {
        ...base,
        id: "g-reply",
        bodyMd: "线程回复不应进入大纲",
        createdAt: 2500,
        replyToMessageId: "g-1",
        authorMemberId: "mem-me",
        authorKind: "human",
      },
      {
        ...base,
        id: "g-1",
        bodyMd: "发起需求讨论",
        createdAt: 1000,
        authorMemberId: "mem-me",
        authorKind: "human",
        authorUserId: "u-1",
        authorDisplayName: "制作人",
      },
      {
        ...base,
        id: "g-2",
        bodyMd: "普通 bot 回复",
        createdAt: 2000,
      },
      {
        ...base,
        id: "g-4",
        bodyMd: "需要你确认资源",
        createdAt: 4000,
        msgType: "question",
      },
    ];

    const dmItems = fromOrgMessages(messages, {
      currentMemberId: "mem-me",
      currentUserId: "u-1",
      mode: "dm",
    });
    expect(dmItems.map((x) => x.id)).toEqual(["g-1"]);
    expect(dmItems[0]?.role).toBe("user");

    const groupItems = fromOrgMessages(messages, {
      currentMemberId: "mem-me",
      currentUserId: "u-1",
      mode: "group",
    });
    expect(groupItems.map((x) => x.id)).toEqual(["g-1", "g-3", "g-4"]);
    expect(groupItems.map((x) => x.role)).toEqual([
      "user",
      "milestone",
      "milestone",
    ]);
    expect(groupItems[1]?.authorLabel).toBe("主美");
    expect(groupItems.map((x) => x.turnIndex)).toEqual([1, 2, 3]);
  });

  it("fromWorkerBlocks keeps user_message and finalized non-empty assistant_message", () => {
    const blocks: WorkerOutlineBlockLike[] = [
      { type: "origin_prompt", entry: { id: "o-1", body: "origin", createdAt: 100 } },
      { type: "process_run", id: "pr-1" },
      { type: "system_event", entry: { id: "s-1", body: "sys", createdAt: 200 } },
      { type: "user_message", entry: { id: "u-1", body: "修复碰撞穿模", createdAt: 300 } },
      {
        type: "assistant_message",
        entry: { id: "a-stream", body: "正在输出", streaming: true, createdAt: 400 },
      },
      {
        type: "assistant_message",
        entry: { id: "a-empty", body: "   ", streaming: false, createdAt: 450 },
      },
      {
        type: "assistant_message",
        entry: { id: "a-1", body: "已修复物理层碰撞矩阵", streaming: false, createdAt: 500 },
      },
    ];
    const items = fromWorkerBlocks(blocks, { includeAssistantMilestones: true });
    expect(items.map((x) => x.id)).toEqual(["u-1", "a-1"]);
    expect(items.map((x) => x.role)).toEqual(["user", "assistant"]);

    const userOnly = fromWorkerBlocks(blocks, { includeAssistantMilestones: false });
    expect(userOnly.map((x) => x.id)).toEqual(["u-1"]);
  });

  it("fromDiscussionMessages keeps human messages in ascending order", () => {
    const msgs: Array<Pick<DiscussionMessage, "id" | "senderKind" | "bodyMd" | "createdAt">> = [
      { id: "d-3", senderKind: "human", bodyMd: "第二个问题", createdAt: 3000 },
      { id: "d-2", senderKind: "agent", bodyMd: "AI 回答", createdAt: 2000 },
      { id: "d-1", senderKind: "human", bodyMd: "第一个问题", createdAt: 1000 },
      { id: "d-4", senderKind: "system", bodyMd: "系统通知", createdAt: 4000 },
    ];
    const items = fromDiscussionMessages(msgs);
    expect(items.map((x) => x.id)).toEqual(["d-1", "d-3"]);
    expect(items.map((x) => x.turnIndex)).toEqual([1, 2]);
  });

  it("sampleOutlineTicks caps >48 turns at 48 keeping first and last in ascending order", () => {
    expect(CHAT_OUTLINE_MAX_TICKS).toBe(48);
    const shortList = makeTurnItems(12);
    expect(sampleOutlineTicks(shortList, 48)).toHaveLength(12);

    const longList = makeTurnItems(60);
    const sampled = sampleOutlineTicks(longList, 48);
    expect(sampled).toHaveLength(48);
    expect(sampled[0]?.id).toBe("t-1");
    expect(sampled[sampled.length - 1]?.id).toBe("t-60");
    for (let i = 1; i < sampled.length; i += 1) {
      expect(sampled[i]!.turnIndex).toBeGreaterThan(sampled[i - 1]!.turnIndex);
    }

    const nearest = resolveNearestTickId(longList, sampled, "t-2");
    expect(sampled.some((s) => s.id === nearest)).toBe(true);
  });
});

describe("ChatTurnMinimapOutline component & scrollspy", () => {
  beforeEach(() => {
    vi.useRealTimers();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("returns null when items.length < 2 or enabled=false", () => {
    const { container, rerender } = render(
      <ChatTurnMinimapOutline items={[]} activeId={null} onSelectTurn={vi.fn()} />,
    );
    expect(container.innerHTML).toBe("");

    rerender(
      <ChatTurnMinimapOutline
        items={makeTurnItems(1)}
        activeId="t-1"
        onSelectTurn={vi.fn()}
      />,
    );
    expect(container.innerHTML).toBe("");

    rerender(
      <ChatTurnMinimapOutline
        items={makeTurnItems(4)}
        activeId="t-1"
        enabled={false}
        onSelectTurn={vi.fn()}
      />,
    );
    expect(container.innerHTML).toBe("");
  });

  it("samples 48 ticks for 60 turns, opens chronological directory on hover with 100ms/180ms grace, and filters >=10 turns", () => {
    vi.useFakeTimers();
    const onSelectTurn = vi.fn();
    const items = makeTurnItems(60, { unloadedIds: ["t-1", "t-2"] });

    render(
      <ChatTurnMinimapOutline
        items={items}
        activeId="t-30"
        onSelectTurn={onSelectTurn}
      />,
    );

    const rail = screen.getByTestId("chat-turn-minimap-outline");
    expect(rail).toHaveAttribute("role", "navigation");
    expect(rail).toHaveAttribute("aria-label", "会话大纲");
    expect(rail.className).toContain("gs-chat-minimap-rail");
    expect(rail.className).toContain("hidden");
    expect(rail.className).toContain("sm:flex");

    const tickButtons = within(rail).getAllByRole("button");
    expect(tickButtons).toHaveLength(48);

    // Hover open has 100ms debounce
    expect(screen.queryByTestId("chat-outline-panel")).toBeNull();
    fireEvent.mouseEnter(rail);
    act(() => {
      vi.advanceTimersByTime(60);
    });
    expect(screen.queryByTestId("chat-outline-panel")).toBeNull();
    act(() => {
      vi.advanceTimersByTime(50);
    });

    const panel = screen.getByTestId("chat-outline-panel");
    const listItems = within(panel)
      .getAllByRole("button")
      .filter((b) => b.getAttribute("data-testid")?.startsWith("chat-outline-item-"));
    expect(listItems).toHaveLength(60);
    expect(listItems[0]).toHaveAttribute("data-testid", "chat-outline-item-t-1");
    expect(listItems[59]).toHaveAttribute("data-testid", "chat-outline-item-t-60");
    expect(listItems[0]).toHaveTextContent("历史");

    // Search input appears when >= 10 turns
    const filter = within(panel).getByTestId("chat-outline-filter");
    fireEvent.change(filter, { target: { value: "第 59 轮" } });
    const filtered = within(panel)
      .getAllByRole("button")
      .filter((b) => b.getAttribute("data-testid")?.startsWith("chat-outline-item-"));
    expect(filtered).toHaveLength(1);
    expect(filtered[0]).toHaveAttribute("data-testid", "chat-outline-item-t-59");
    fireEvent.change(filter, { target: { value: "" } });

    // Click unloaded historical item #1
    fireEvent.click(within(panel).getByTestId("chat-outline-item-t-1"));
    expect(onSelectTurn).toHaveBeenCalledWith("t-1");
    expect(screen.queryByTestId("chat-outline-panel")).toBeNull();

    // Re-open via hover and verify 180ms leave grace
    fireEvent.mouseEnter(rail);
    act(() => {
      vi.advanceTimersByTime(110);
    });
    expect(screen.getByTestId("chat-outline-panel")).toBeInTheDocument();
    fireEvent.mouseLeave(rail);
    act(() => {
      vi.advanceTimersByTime(120);
    });
    expect(screen.getByTestId("chat-outline-panel")).toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(80);
    });
    expect(screen.queryByTestId("chat-outline-panel")).toBeNull();
  });

  it("supports keyboard focus navigation and hides search input when <10 turns", () => {
    const onSelectTurn = vi.fn();
    render(
      <ChatTurnMinimapOutline
        items={makeTurnItems(4)}
        activeId="t-1"
        onSelectTurn={onSelectTurn}
      />,
    );

    const rail = screen.getByTestId("chat-turn-minimap-outline");
    fireEvent.focus(within(rail).getByTestId("chat-outline-tick-t-1"));
    const panel = screen.getByTestId("chat-outline-panel");
    expect(within(panel).queryByTestId("chat-outline-filter")).toBeNull();

    const item1 = within(panel).getByTestId("chat-outline-item-t-1");
    const item2 = within(panel).getByTestId("chat-outline-item-t-2");
    const item4 = within(panel).getByTestId("chat-outline-item-t-4");
    item1.focus();
    fireEvent.keyDown(panel, { key: "ArrowDown" });
    expect(document.activeElement).toBe(item2);
    fireEvent.keyDown(panel, { key: "End" });
    expect(document.activeElement).toBe(item4);
    fireEvent.keyDown(panel, { key: "Home" });
    expect(document.activeElement).toBe(item1);
    fireEvent.keyDown(panel, { key: "ArrowDown" });
    expect(document.activeElement).toBe(item2);
    fireEvent.click(item2);
    expect(onSelectTurn).toHaveBeenCalledWith("t-2");

    // Escape closes directory
    fireEvent.focus(within(rail).getByTestId("chat-outline-tick-t-1"));
    expect(screen.getByTestId("chat-outline-panel")).toBeInTheDocument();
    fireEvent.keyDown(screen.getByTestId("chat-outline-panel"), { key: "Escape" });
    expect(screen.queryByTestId("chat-outline-panel")).toBeNull();
  });

  it("renders mobile Sheet trigger (<640px) and closes on turn selection", () => {
    const onSelectTurn = vi.fn();
    render(
      <ChatTurnMinimapOutline
        items={makeTurnItems(3)}
        activeId="t-1"
        onSelectTurn={onSelectTurn}
      />,
    );

    const mobileTrigger = screen.getByTestId("chat-outline-mobile-trigger");
    expect(mobileTrigger.className).toContain("sm:hidden");
    fireEvent.click(mobileTrigger);

    const sheet = screen.getByTestId("chat-outline-mobile-panel");
    expect(sheet).toHaveAttribute("data-presentation", "sheet");
    expect(sheet.className).toContain("max-h-[55dvh]");
    fireEvent.click(within(sheet).getByTestId("chat-outline-item-t-3"));
    expect(onSelectTurn).toHaveBeenCalledWith("t-3");
    expect(screen.queryByTestId("chat-outline-mobile-panel")).toBeNull();
  });

  it("useChatOutlineScrollSpy syncs activeId via IntersectionObserver and passive rAF scroll fallback", () => {
    let ioCallback: IntersectionObserverCallback | null = null;
    const observeMock = vi.fn();
    const disconnectMock = vi.fn();

    class MockIntersectionObserver implements IntersectionObserver {
      readonly root: Element | Document | null = null;
      readonly rootMargin: string = "";
      readonly thresholds: ReadonlyArray<number> = [];
      constructor(cb: IntersectionObserverCallback) {
        ioCallback = cb;
      }
      observe(target: Element) {
        observeMock(target);
      }
      unobserve() {}
      disconnect() {
        disconnectMock();
      }
      takeRecords(): IntersectionObserverEntry[] {
        return [];
      }
    }
    vi.stubGlobal("IntersectionObserver", MockIntersectionObserver);
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
      cb(0);
      return 1;
    });
    vi.stubGlobal("cancelAnimationFrame", vi.fn());

    const items = makeTurnItems(3);
    function Harness() {
      const ref = useRef<HTMLDivElement | null>(null);
      const activeId = useChatOutlineScrollSpy({
        containerRef: ref,
        items,
        enabled: true,
      });
      return (
        <div>
          <span data-testid="spy-active">{activeId ?? ""}</span>
          <div ref={ref} data-testid="spy-container">
            {items.map((it) => (
              <div key={it.id} data-outline-turn-id={it.id}>
                {it.preview}
              </div>
            ))}
          </div>
        </div>
      );
    }

    const { unmount } = render(<Harness />);
    expect(observeMock).toHaveBeenCalledTimes(3);

    const container = screen.getByTestId("spy-container");
    const el2 = container.querySelector('[data-outline-turn-id="t-2"]')!;
    act(() => {
      ioCallback?.(
        [
          {
            target: el2,
            isIntersecting: true,
            intersectionRatio: 0.5,
          } as unknown as IntersectionObserverEntry,
        ],
        {} as IntersectionObserver,
      );
    });
    expect(screen.getByTestId("spy-active")).toHaveTextContent("t-2");

    // Passive scroll fallback to bottom picks last loaded turn
    Object.defineProperty(container, "scrollHeight", { configurable: true, value: 1000 });
    Object.defineProperty(container, "clientHeight", { configurable: true, value: 300 });
    Object.defineProperty(container, "scrollTop", { configurable: true, value: 700 });
    act(() => {
      fireEvent.scroll(container);
    });
    expect(screen.getByTestId("spy-active")).toHaveTextContent("t-3");

    unmount();
    expect(disconnectMock).toHaveBeenCalledTimes(1);
    vi.unstubAllGlobals();
  });
});

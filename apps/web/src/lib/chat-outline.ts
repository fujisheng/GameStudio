import { useEffect, useRef, useState, type RefObject } from "react";
import type { DiscussionMessage, OrgMessage } from "@gamestudio/protocol";
import type { DispatchOutlineItem } from "./api";
import { formatOutlinePreview } from "./chat-pagination";
import { isSelfOrgMessage } from "./org-message-authorship";

export type ChatOutlineTurnRole = "user" | "assistant" | "milestone";

export interface ChatOutlineTurnItem {
  id: string;
  turnIndex: number;
  role: ChatOutlineTurnRole;
  preview: string;
  createdAt: number;
  loaded: boolean;
  authorLabel?: string;
}

export const CHAT_OUTLINE_MAX_TICKS = 48;

export interface WorkerOutlineBlockLike {
  type: string;
  id?: string;
  entry?: {
    id: string;
    body: string;
    streaming?: boolean;
    createdAt?: number;
  };
}

/**
 * 等比例采样刻度条：不超过 maxTicks 时全量返回；超出时确保首尾两轮均保留并保持严格时间正序。
 */
export function sampleOutlineTicks(
  items: ReadonlyArray<ChatOutlineTurnItem>,
  maxTicks = CHAT_OUTLINE_MAX_TICKS,
): ChatOutlineTurnItem[] {
  if (items.length <= maxTicks || maxTicks <= 0) {
    return [...items];
  }
  if (maxTicks === 1) {
    return [items[0]!];
  }
  const result: ChatOutlineTurnItem[] = [];
  const seen = new Set<number>();
  const lastIdx = items.length - 1;
  for (let i = 0; i < maxTicks; i += 1) {
    const idx = Math.round((i * lastIdx) / (maxTicks - 1));
    if (!seen.has(idx)) {
      seen.add(idx);
      result.push(items[idx]!);
    }
  }
  return result;
}

/**
 * 当总轮次超过采样上限时，找出最接近当前激活轮次的已渲染刻度 ID。
 */
export function resolveNearestTickId(
  items: ReadonlyArray<ChatOutlineTurnItem>,
  ticks: ReadonlyArray<ChatOutlineTurnItem>,
  activeId: string | null,
): string | null {
  if (!activeId || ticks.length === 0) return null;
  if (ticks.some((t) => t.id === activeId)) {
    return activeId;
  }
  const activePos = items.findIndex((it) => it.id === activeId);
  if (activePos < 0) return null;
  let bestId: string | null = null;
  let bestDist = Number.POSITIVE_INFINITY;
  for (const tick of ticks) {
    const pos = items.findIndex((it) => it.id === tick.id);
    if (pos < 0) continue;
    const dist = Math.abs(pos - activePos);
    if (dist < bestDist) {
      bestDist = dist;
      bestId = tick.id;
    }
  }
  return bestId;
}

/**
 * 适配器 1：主管 / 全局调度服务端大纲（严格时间正序 #1 -> #N）。
 */
export function fromDispatchOutline(
  items: ReadonlyArray<DispatchOutlineItem>,
  loadedMessageIds: ReadonlySet<string>,
): ChatOutlineTurnItem[] {
  return [...items]
    .sort((a, b) => a.turnIndex - b.turnIndex || a.createdAt - b.createdAt)
    .map((item) => ({
      id: item.id,
      turnIndex: item.turnIndex,
      role: "user" as const,
      preview: formatOutlinePreview(item.preview),
      createdAt: item.createdAt,
      loaded: loadedMessageIds.has(item.id),
    }));
}

function isBotTurnLinkedReply(msg: OrgMessage): boolean {
  if (msg.msgType === "status") return false;
  const payload = (msg.payload ?? {}) as Record<string, unknown>;
  if (payload.systemMirrored === true) return false;
  const rawCardKind =
    typeof payload.cardKind === "string"
      ? payload.cardKind
      : typeof payload.card === "string"
        ? payload.card
        : typeof payload.kind === "string"
          ? payload.kind
          : "";
  if (rawCardKind.trim().toLowerCase() === "progress_capsule") return false;
  return Boolean(
    (typeof payload.botTurnId === "string" && payload.botTurnId.trim()) ||
      payload.autoPostedPlainText === true,
  );
}

/**
 * 适配器 2：群聊 / 1v1 组织消息（排除普通线程子回复，保留关联 botTurnId 的正文回复，严格时间正序）。
 */
export function fromOrgMessages(
  messages: ReadonlyArray<OrgMessage>,
  options: {
    currentMemberId?: string | null;
    currentUserId?: string | null;
    mode?: "dm" | "group";
  } = {},
): ChatOutlineTurnItem[] {
  const { currentMemberId = null, currentUserId = null, mode = "dm" } = options;
  const roots = messages
    .filter((m) => !m.replyToMessageId || isBotTurnLinkedReply(m))
    .sort((a, b) => a.createdAt - b.createdAt);

  const out: ChatOutlineTurnItem[] = [];
  let turnIndex = 0;

  for (const msg of roots) {
    const isSelf = isSelfOrgMessage(msg, {
      currentMemberId,
      currentUserId,
    });
    const isBotLinked = !isSelf && isBotTurnLinkedReply(msg);
    const isMilestone =
      mode === "group" &&
      (msg.msgType === "decision" ||
        msg.msgType === "handoff" ||
        msg.msgType === "question");

    if (mode === "dm" && !isSelf && !isBotLinked) {
      continue;
    }
    if (mode === "group" && !isSelf && !isMilestone) {
      continue;
    }

    turnIndex += 1;
    out.push({
      id: msg.id,
      turnIndex,
      role: isSelf ? "user" : mode === "dm" ? "assistant" : "milestone",
      preview: formatOutlinePreview(msg.bodyMd),
      createdAt: msg.createdAt,
      loaded: true,
      authorLabel:
        !isSelf && msg.authorDisplayName?.trim()
          ? msg.authorDisplayName.trim()
          : undefined,
    });
  }

  return out;
}

/**
 * 适配器 3：Worker 实时流块（仅提取 user_message 与已定稿非空 assistant_message）。
 */
export function fromWorkerBlocks(
  blocks: ReadonlyArray<WorkerOutlineBlockLike>,
  options: { includeAssistantMilestones?: boolean } = {},
): ChatOutlineTurnItem[] {
  const { includeAssistantMilestones = true } = options;
  const out: ChatOutlineTurnItem[] = [];
  let turnIndex = 0;

  for (const block of blocks) {
    if (block.type === "user_message" && block.entry) {
      turnIndex += 1;
      out.push({
        id: block.entry.id,
        turnIndex,
        role: "user",
        preview: formatOutlinePreview(block.entry.body),
        createdAt: block.entry.createdAt ?? 0,
        loaded: true,
      });
      continue;
    }
    if (
      includeAssistantMilestones &&
      block.type === "assistant_message" &&
      block.entry &&
      !block.entry.streaming &&
      block.entry.body.trim().length > 0
    ) {
      turnIndex += 1;
      out.push({
        id: block.entry.id,
        turnIndex,
        role: "assistant",
        preview: formatOutlinePreview(block.entry.body),
        createdAt: block.entry.createdAt ?? 0,
        loaded: true,
      });
    }
  }

  return out;
}

/**
 * 适配器 4：方案讨论室人类提问轮次（严格时间正序）。
 */
export function fromDiscussionMessages(
  messages: ReadonlyArray<
    Pick<DiscussionMessage, "id" | "senderKind" | "bodyMd" | "createdAt">
  >,
): ChatOutlineTurnItem[] {
  const humans = messages
    .filter((m) => m.senderKind === "human")
    .sort((a, b) => a.createdAt - b.createdAt);

  return humans.map((msg, idx) => ({
    id: msg.id,
    turnIndex: idx + 1,
    role: "user" as const,
    preview: formatOutlinePreview(msg.bodyMd),
    createdAt: msg.createdAt,
    loaded: true,
  }));
}

export interface UseChatOutlineScrollSpyOptions {
  containerRef: RefObject<HTMLElement | null>;
  items: ReadonlyArray<ChatOutlineTurnItem>;
  enabled?: boolean;
  pinnedId?: string | null;
}

/**
 * 高性能会话大纲 scrollspy：
 * - 主路径使用 IntersectionObserver（零同步 getBoundingClientRect 重排风暴）；
 * - 兜底路径使用 passive scroll + 单帧 requestAnimationFrame 节流（处理顶/底边界及超高单消息）。
 */
export function useChatOutlineScrollSpy({
  containerRef,
  items,
  enabled = true,
  pinnedId = null,
}: UseChatOutlineScrollSpyOptions): string | null {
  const [observedActiveId, setObservedActiveId] = useState<string | null>(null);
  const activeIdRef = useRef<string | null>(null);
  const itemsRef = useRef(items);
  itemsRef.current = items;

  const setActiveIfChanged = (nextId: string | null) => {
    if (nextId !== activeIdRef.current) {
      activeIdRef.current = nextId;
      setObservedActiveId(nextId);
    }
  };

  const firstId = items[0]?.id ?? "";
  const lastId = items[items.length - 1]?.id ?? "";
  const itemsKey = `${items.length}:${firstId}:${lastId}`;

  useEffect(() => {
    if (!enabled || items.length < 2) {
      setActiveIfChanged(null);
      return;
    }
    const container = containerRef.current;
    if (!container) {
      return;
    }

    const visibleIds = new Set<string>();
    const pickTopmostVisible = (): string | null => {
      if (visibleIds.size === 0) return null;
      const ordered = itemsRef.current;
      for (const item of ordered) {
        if (visibleIds.has(item.id)) {
          return item.id;
        }
      }
      return null;
    };

    const nodes = Array.from(
      container.querySelectorAll<HTMLElement>("[data-outline-turn-id]"),
    );

    let observer: IntersectionObserver | null = null;
    if (typeof IntersectionObserver !== "undefined" && nodes.length > 0) {
      observer = new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            const id = (entry.target as HTMLElement).getAttribute(
              "data-outline-turn-id",
            );
            if (!id) continue;
            if (entry.isIntersecting) {
              visibleIds.add(id);
            } else {
              visibleIds.delete(id);
            }
          }
          const topmost = pickTopmostVisible();
          if (topmost) {
            setActiveIfChanged(topmost);
          }
        },
        {
          root: container,
          rootMargin: "-15% 0px -55% 0px",
          threshold: [0, 0.1],
        },
      );
      for (const node of nodes) {
        observer.observe(node);
      }
    }

    let rafId: number | null = null;
    const evaluateFallback = () => {
      rafId = null;
      const currentItems = itemsRef.current;
      const loadedItems = currentItems.filter((it) => it.loaded);
      if (loadedItems.length === 0) return;

      const maxScroll = container.scrollHeight - container.clientHeight;
      if (maxScroll > 0 && container.scrollTop <= 16) {
        setActiveIfChanged(loadedItems[0]!.id);
        return;
      }
      if (maxScroll > 0 && maxScroll - container.scrollTop <= 24) {
        setActiveIfChanged(loadedItems[loadedItems.length - 1]!.id);
        return;
      }

      const topmost = pickTopmostVisible();
      if (topmost) {
        setActiveIfChanged(topmost);
        return;
      }

      const containerRect = container.getBoundingClientRect();
      if (containerRect.height <= 0) return;
      const anchorY = containerRect.top + containerRect.height * 0.42;
      const turnNodes = container.querySelectorAll<HTMLElement>(
        "[data-outline-turn-id]",
      );
      let bestId: string | null = null;
      for (const node of turnNodes) {
        const rect = node.getBoundingClientRect();
        const nodeId = node.getAttribute("data-outline-turn-id");
        if (!nodeId) continue;
        if (rect.top <= anchorY) {
          bestId = nodeId;
        } else if (!bestId) {
          bestId = nodeId;
          break;
        } else {
          break;
        }
      }
      if (bestId) {
        setActiveIfChanged(bestId);
      }
    };

    const handleScroll = () => {
      if (typeof requestAnimationFrame !== "function") {
        evaluateFallback();
        return;
      }
      if (rafId !== null) return;
      rafId = requestAnimationFrame(evaluateFallback);
    };

    container.addEventListener("scroll", handleScroll, { passive: true });

    return () => {
      observer?.disconnect();
      container.removeEventListener("scroll", handleScroll);
      if (rafId !== null && typeof cancelAnimationFrame === "function") {
        cancelAnimationFrame(rafId);
      }
    };
  }, [containerRef, enabled, itemsKey, items.length]);

  return pinnedId ?? observedActiveId;
}

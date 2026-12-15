import type { DispatchMessageKind, DispatchMessageRole } from "./api";

/**
 * 4/8px spacing grid scale backing `--gs-space-*` tokens in `apps/web/src/index.css`.
 */
export const GS_SPACE_SCALE = {
  1: 4,
  2: 8,
  3: 12,
  4: 16,
  5: 20,
  6: 24,
} as const;

export type ChatSpacingTier =
  | "first"
  | "compact"
  | "card-group"
  | "turn"
  | "section";

export type ChatSemanticSpacingKey =
  | "inline"
  | "compact"
  | "card-group"
  | "turn"
  | "section";

export interface ChatSpacingTokenMeta {
  cssVar: string;
  px: number;
}

/**
 * Semantic spacing tokens for main conversation stream and related list flows.
 * Follows Codex minimalist two-tier rhythm on a strict 4/8px grid:
 * - inline (4px): tightly bound receipt/meta under a bubble
 * - compact (8px): consecutive plain messages from the same sender
 * - card-group (12px): consecutive structured cards within the same turn
 * - turn (20px): different roles/sources or new conversational turns
 * - section (24px): pagination / section boundaries
 */
export const GS_CHAT_SPACING_TOKENS: Readonly<
  Record<ChatSemanticSpacingKey, ChatSpacingTokenMeta>
> = {
  inline: { cssVar: "--gs-space-chat-inline", px: GS_SPACE_SCALE[1] },
  compact: { cssVar: "--gs-space-chat-group", px: GS_SPACE_SCALE[2] },
  "card-group": { cssVar: "--gs-space-chat-card-group", px: GS_SPACE_SCALE[3] },
  turn: { cssVar: "--gs-space-chat-turn", px: GS_SPACE_SCALE[5] },
  section: { cssVar: "--gs-space-chat-section", px: GS_SPACE_SCALE[6] },
};

/**
 * Same-sender messages separated by more than 5 minutes start a fresh visual turn.
 */
export const SAME_GROUP_MAX_GAP_MS = 5 * 60 * 1000;

export interface ChatSpacingItem {
  role: DispatchMessageRole;
  kind: DispatchMessageKind;
  createdAt?: number;
}

export interface ChatMessageSpacingDecision {
  tier: ChatSpacingTier;
  cssVar: string | null;
  px: number;
  isCompactGroup: boolean;
}

export function resolveSpacingCssVar(key: ChatSemanticSpacingKey): string {
  return `var(${GS_CHAT_SPACING_TOKENS[key].cssVar})`;
}

function isStructuredCardKind(kind: DispatchMessageKind): boolean {
  return (
    kind === "progress_capsule" ||
    kind === "decision_card" ||
    kind === "outcome_card" ||
    kind === "error"
  );
}

/**
 * Classifies vertical spacing between `prev` and `curr` messages in the main chat stream.
 */
export function classifyChatMessageSpacing(
  prev: ChatSpacingItem | null,
  curr: ChatSpacingItem,
  maxGroupGapMs = SAME_GROUP_MAX_GAP_MS,
): ChatMessageSpacingDecision {
  if (!prev) {
    return {
      tier: "first",
      cssVar: null,
      px: 0,
      isCompactGroup: false,
    };
  }

  const timeDelta =
    typeof prev.createdAt === "number" && typeof curr.createdAt === "number"
      ? curr.createdAt - prev.createdAt
      : 0;

  const sameSource = prev.role === curr.role;
  const withinWindow = timeDelta >= 0 && timeDelta <= maxGroupGapMs;

  if (!sameSource || !withinWindow) {
    return {
      tier: "turn",
      cssVar: GS_CHAT_SPACING_TOKENS.turn.cssVar,
      px: GS_CHAT_SPACING_TOKENS.turn.px,
      isCompactGroup: false,
    };
  }

  if (isStructuredCardKind(prev.kind) || isStructuredCardKind(curr.kind)) {
    return {
      tier: "card-group",
      cssVar: GS_CHAT_SPACING_TOKENS["card-group"].cssVar,
      px: GS_CHAT_SPACING_TOKENS["card-group"].px,
      isCompactGroup: true,
    };
  }

  return {
    tier: "compact",
    cssVar: GS_CHAT_SPACING_TOKENS.compact.cssVar,
    px: GS_CHAT_SPACING_TOKENS.compact.px,
    isCompactGroup: true,
  };
}

/**
 * Classifies spacing for trailing synthetic blocks (live execution status card or
 * optimistic user message) rendered after the persisted message array.
 */
export function classifyTrailingBlockSpacing(
  lastMessage: ChatSpacingItem | null,
  blockKind: "status_card" | "optimistic_user",
): ChatSpacingTier {
  if (!lastMessage) {
    return "first";
  }

  if (blockKind === "optimistic_user") {
    return lastMessage.role === "user" ? "compact" : "turn";
  }

  // status_card belongs to the dispatcher/control-plane response flow
  return lastMessage.role === "dispatcher" ? "card-group" : "turn";
}

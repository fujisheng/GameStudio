import type { OrgMessage } from "@gamestudio/protocol";

export interface OrgMessageViewerContext {
  currentMemberId?: string | null;
  currentUserId?: string | null;
}

function readLegacyRole(msg: Pick<OrgMessage, "payload">): string | null {
  const payload = msg.payload as Record<string, unknown> | undefined;
  const raw = payload?.legacyRole;
  return typeof raw === "string" && raw.trim() ? raw.trim().toLowerCase() : null;
}

/**
 * Identifies system messages (explicit `msgType === "system"` or backfilled `payload.legacyRole === "system"`),
 * preventing them from being misattributed to the current human user or a supervisor Bot.
 */
export function isSystemOrgMessage(
  msg: Pick<OrgMessage, "msgType" | "payload">,
): boolean {
  if (msg.msgType === "system") return true;
  return readLegacyRole(msg) === "system";
}

/**
 * Unified check for whether an `OrgMessage` belongs to the currently signed-in human user.
 * Handles post-039 authored messages as well as pre-039 backfilled legacy `user` messages
 * whose `authorMemberId` / `authorUserId` may be null.
 */
export function isSelfOrgMessage(
  msg: Pick<OrgMessage, "msgType" | "authorMemberId" | "authorUserId" | "authorKind" | "payload">,
  viewer: OrgMessageViewerContext,
): boolean {
  if (isSystemOrgMessage(msg)) return false;
  if (viewer.currentMemberId && msg.authorMemberId === viewer.currentMemberId) {
    return true;
  }
  if (viewer.currentUserId && msg.authorUserId === viewer.currentUserId) {
    return true;
  }
  if (
    !msg.authorMemberId &&
    (msg.authorKind === "human" || readLegacyRole(msg) === "user")
  ) {
    return true;
  }
  return false;
}

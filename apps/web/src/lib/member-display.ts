import { isBotMemberKind } from "@gamestudio/protocol";
import type { StudioSelectOption } from "./select-controls";
import {
  resolveCurrentUserIdentity,
  useCurrentUserIdentity,
  type CurrentUserAvatarIdentity,
  type CurrentUserIdentity,
} from "./user-identity";

export {
  resolveCurrentUserIdentity,
  useCurrentUserIdentity,
  type CurrentUserAvatarIdentity,
  type CurrentUserIdentity,
};

export interface MemberAvatarMeta {
  isBot?: boolean;
  initial?: string;
  avatarId?: string | null;
  avatarUrl?: string | null;
}

export interface MemberDisplayCandidate {
  memberId?: string | null;
  id?: string | null;
  kind?: string | null;
  displayName?: string | null;
  username?: string | null;
  slug?: string | null;
  userId?: string | null;
  avatar?: Record<string, unknown> | null;
  avatarId?: string | null;
  avatarUrl?: string | null;
  studioShared?: boolean;
}

export interface CurrentUserDisplayContext {
  currentMemberId?: string | null;
  currentUserId?: string | null;
  currentUser?: {
    id?: string | null;
    displayName?: string | null;
    username?: string | null;
    avatarId?: string | null;
    avatarUrl?: string | null;
  } | null;
}

export interface ResolvedMemberDisplay {
  id: string;
  displayName: string;
  kind: string;
  isBot: boolean;
  isCurrentUser: boolean;
  isUnknown: boolean;
  initial: string;
  avatarId: string | null;
  avatarUrl: string | null;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const INTERNAL_ID_RE = /^(?:member-user-|mem-|pm-|bot-)[0-9a-z_-]{6,}$/i;
const HEX_ID_RE = /^[0-9a-f]{24,}$/i;

export function looksLikeRawMemberId(raw: string | null | undefined): boolean {
  const s = (raw ?? "").trim();
  if (!s) return false;
  return UUID_RE.test(s) || INTERNAL_ID_RE.test(s) || HEX_ID_RE.test(s);
}

export function formatMemberDisplayLabel(
  name: string,
  isCurrentUser = false,
): string {
  const clean = name.trim();
  if (!clean) return isCurrentUser ? "我" : "未知成员";
  if (isCurrentUser && !/(?:\(我\)|（我）)\s*$/.test(clean)) {
    return `${clean}(我)`;
  }
  return clean;
}

function readAvatarString(
  avatar: Record<string, unknown> | null | undefined,
  keys: readonly string[],
): string | null {
  if (!avatar || typeof avatar !== "object") return null;
  for (const key of keys) {
    const val = avatar[key];
    if (typeof val === "string" && val.trim()) {
      return val.trim();
    }
  }
  return null;
}

function pickUsableName(candidate: MemberDisplayCandidate): string | null {
  const rawDisplay = candidate.displayName?.trim();
  if (rawDisplay && !looksLikeRawMemberId(rawDisplay)) {
    return rawDisplay;
  }
  const rawUsername = candidate.username?.trim();
  if (rawUsername && !looksLikeRawMemberId(rawUsername)) {
    return rawUsername;
  }
  const rawSlug = candidate.slug?.trim();
  if (rawSlug && !looksLikeRawMemberId(rawSlug)) {
    return rawSlug;
  }
  return null;
}

function computeInitial(label: string): string {
  const trimmed = label.trim();
  if (!trimmed) return "?";
  return trimmed.slice(0, 1).toUpperCase();
}

export function buildMemberDisplayMap(
  candidates: ReadonlyArray<MemberDisplayCandidate | null | undefined> | null | undefined,
  currentCtx?: CurrentUserDisplayContext,
): Map<string, ResolvedMemberDisplay> {
  const map = new Map<string, ResolvedMemberDisplay>();
  const currentMemberId = currentCtx?.currentMemberId?.trim() || null;
  const currentUserId =
    currentCtx?.currentUserId?.trim() || currentCtx?.currentUser?.id?.trim() || null;
  const currentUserAvatarId = currentCtx?.currentUser?.avatarId?.trim() || null;
  const currentUserAvatarUrl = currentCtx?.currentUser?.avatarUrl?.trim() || null;

  for (const candidate of Array.isArray(candidates) ? candidates : []) {
    if (!candidate) continue;
    const id = (candidate.memberId ?? candidate.id ?? "").trim();
    if (!id) continue;

    const existing = map.get(id);
    const kind = (candidate.kind ?? existing?.kind ?? "human").trim() || "human";
    const isBot = isBotMemberKind(kind);
    const isCurrentUser =
      !isBot &&
      Boolean(
        (currentMemberId && id === currentMemberId) ||
          (currentUserId && candidate.userId && candidate.userId === currentUserId),
      );

    const usableName = pickUsableName(candidate);
    const rawAvatarId =
      candidate.avatarId?.trim() ||
      readAvatarString(candidate.avatar, ["avatarId", "presetId"]) ||
      existing?.avatarId ||
      (isCurrentUser ? currentUserAvatarId : null);
    const rawAvatarUrl =
      candidate.avatarUrl?.trim() ||
      readAvatarString(candidate.avatar, ["customUrl", "avatarUrl", "url"]) ||
      existing?.avatarUrl ||
      (isCurrentUser ? currentUserAvatarUrl : null);

    if (!usableName && existing && !existing.isUnknown) {
      map.set(id, {
        ...existing,
        avatarId: rawAvatarId ?? existing.avatarId,
        avatarUrl: rawAvatarUrl ?? existing.avatarUrl,
      });
      continue;
    }

    const baseName = usableName ?? (existing && !existing.isUnknown ? existing.displayName : null);
    const displayName = baseName
      ? formatMemberDisplayLabel(baseName, isCurrentUser)
      : isCurrentUser && currentCtx?.currentUser
        ? formatMemberDisplayLabel(
            resolveCurrentUserIdentity(currentCtx.currentUser).displayName,
            true,
          )
        : "未知成员";
    const isUnknown = !baseName && !isCurrentUser;

    map.set(id, {
      id,
      displayName,
      kind,
      isBot,
      isCurrentUser,
      isUnknown,
      initial: isUnknown ? "?" : computeInitial(displayName),
      avatarId: rawAvatarId ?? null,
      avatarUrl: rawAvatarUrl ?? null,
    });
  }

  if (currentMemberId && !map.has(currentMemberId) && currentCtx?.currentUser) {
    const baseName = resolveCurrentUserIdentity(currentCtx.currentUser).displayName;
    const displayName = formatMemberDisplayLabel(baseName, true);
    map.set(currentMemberId, {
      id: currentMemberId,
      displayName,
      kind: "human",
      isBot: false,
      isCurrentUser: true,
      isUnknown: false,
      initial: computeInitial(displayName),
      avatarId: currentUserAvatarId,
      avatarUrl: currentUserAvatarUrl,
    });
  }

  return map;
}

export function resolveMemberDisplay(
  memberId: string | null | undefined,
  map: ReadonlyMap<string, ResolvedMemberDisplay>,
  options?: {
    fallbackLabel?: string;
    preferredName?: string | null;
    kind?: string | null;
    currentMemberId?: string | null;
  },
): ResolvedMemberDisplay {
  const id = (memberId ?? "").trim();
  const preferred = options?.preferredName?.trim();
  if (id) {
    const hit = map.get(id);
    if (hit && !hit.isUnknown) {
      return hit;
    }
    if (preferred && !looksLikeRawMemberId(preferred)) {
      const isCurrentUser = Boolean(
        options?.currentMemberId && id === options.currentMemberId,
      );
      const kind = options?.kind ?? hit?.kind ?? "human";
      const displayName = formatMemberDisplayLabel(preferred, isCurrentUser);
      return {
        id,
        displayName,
        kind,
        isBot: isBotMemberKind(kind),
        isCurrentUser,
        isUnknown: false,
        initial: computeInitial(displayName),
        avatarId: hit?.avatarId ?? null,
        avatarUrl: hit?.avatarUrl ?? null,
      };
    }
    if (hit) {
      return options?.fallbackLabel
        ? { ...hit, displayName: options.fallbackLabel }
        : hit;
    }
  } else if (preferred && !looksLikeRawMemberId(preferred)) {
    const kind = options?.kind ?? "human";
    return {
      id: "",
      displayName: preferred,
      kind,
      isBot: isBotMemberKind(kind),
      isCurrentUser: false,
      isUnknown: false,
      initial: computeInitial(preferred),
      avatarId: null,
      avatarUrl: null,
    };
  }

  const fallback = options?.fallbackLabel ?? "未知成员";
  return {
    id,
    displayName: fallback,
    kind: options?.kind ?? "human",
    isBot: isBotMemberKind(options?.kind ?? "human"),
    isCurrentUser: false,
    isUnknown: true,
    initial: "?",
    avatarId: null,
    avatarUrl: null,
  };
}

export function buildMemberSelectOptions(input: {
  members?: ReadonlyArray<MemberDisplayCandidate | null | undefined>;
  extraMembers?: ReadonlyArray<MemberDisplayCandidate | null | undefined>;
  studioMembers?: ReadonlyArray<MemberDisplayCandidate | null | undefined>;
  selectedMemberId?: string | null;
  emptyOption?: StudioSelectOption;
  unknownFallbackLabel?: string;
  includeKindSuffix?: boolean;
  includeSharedSuffix?: boolean;
  currentMemberId?: string | null;
  currentUserId?: string | null;
  currentUser?: CurrentUserDisplayContext["currentUser"];
}): StudioSelectOption[] {
  const allCandidates: Array<MemberDisplayCandidate | null | undefined> = [
    ...(input.members ?? []),
    ...(input.extraMembers ?? []),
    ...(input.studioMembers ?? []),
  ];
  const map = buildMemberDisplayMap(allCandidates, {
    currentMemberId: input.currentMemberId,
    currentUserId: input.currentUserId,
    currentUser: input.currentUser,
  });

  const sharedById = new Map<string, boolean>();
  for (const c of allCandidates) {
    if (!c) continue;
    const id = (c.memberId ?? c.id ?? "").trim();
    if (id && c.studioShared) sharedById.set(id, true);
  }

  const out: StudioSelectOption[] = [];
  const seen = new Set<string>();
  if (input.emptyOption) {
    out.push(input.emptyOption);
    seen.add(input.emptyOption.value);
  }

  const pushResolved = (resolved: ResolvedMemberDisplay) => {
    if (!resolved.id || seen.has(resolved.id)) return;
    seen.add(resolved.id);
    const suffixes: string[] = [];
    if (input.includeSharedSuffix && sharedById.get(resolved.id)) {
      suffixes.push("共享");
    }
    if (input.includeKindSuffix && !resolved.isUnknown) {
      suffixes.push(resolved.isBot ? "Bot" : "人");
    }
    const label =
      suffixes.length > 0
        ? `${resolved.displayName} (${suffixes.join(" · ")})`
        : resolved.displayName;
    out.push({
      value: resolved.id,
      label,
      avatar: {
        isBot: resolved.isBot,
        initial: resolved.initial,
        avatarId: resolved.avatarId,
        avatarUrl: resolved.avatarUrl,
      },
    });
  };

  for (const entry of map.values()) {
    pushResolved(entry);
  }

  const selectedId = input.selectedMemberId?.trim();
  if (selectedId && !seen.has(selectedId)) {
    pushResolved(
      resolveMemberDisplay(selectedId, map, {
        fallbackLabel: input.unknownFallbackLabel ?? "未知成员",
        currentMemberId: input.currentMemberId,
      }),
    );
  }

  return out;
}

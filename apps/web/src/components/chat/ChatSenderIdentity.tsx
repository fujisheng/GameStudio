import type { ReactNode } from "react";
import {
  isBotMemberKind,
  type AvatarToneId,
  type Member,
  type ProjectOrgMember,
  type User,
} from "@gamestudio/protocol";
import { looksLikeRawMemberId } from "../../lib/member-display";
import {
  DEFAULT_USER_ROLE_TITLE,
  resolveCurrentUserIdentity,
} from "../../lib/user-identity";
import {
  getV3AvatarPreset,
  resolveAvatarPresetUrl,
} from "../../lib/v3/avatar-presets";
import { MemberAvatar } from "../MemberAvatar";
import { UserAvatar } from "../UserAvatar";

export interface ChatSenderIdentity {
  kind: "human" | "bot";
  displayName: string;
  roleTitle: string | null;
  avatar?: Record<string, unknown> | null;
  avatarId?: string | null;
  avatarTone?: AvatarToneId | string | null;
  avatarUrl?: string | null;
  resolvedAvatarUrl?: string | null;
}

function readAvatarField(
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

function sanitizeRoleTitle(raw: string | null | undefined): string | null {
  const cleaned = (raw ?? "").trim().replaceAll("项目总管", "项目主管");
  return cleaned || null;
}

function sanitizeHumanRoleTitle(raw: string | null | undefined): string | null {
  const cleaned = sanitizeRoleTitle(raw);
  if (!cleaned || /^owner$/i.test(cleaned)) {
    return null;
  }
  return cleaned;
}

function normalizeComparableIdentityLabel(raw: string): string {
  return raw.trim().replace(/\s+/g, "").replaceAll("项目总管", "项目主管").toLowerCase();
}

function normalizeDisplayNameAndTitle(
  displayName: string,
  roleTitle: string | null,
): { displayName: string; roleTitle: string | null } {
  const cleanName = displayName.trim();
  const cleanTitle = sanitizeRoleTitle(roleTitle);
  if (
    cleanTitle &&
    normalizeComparableIdentityLabel(cleanTitle) === normalizeComparableIdentityLabel(cleanName)
  ) {
    return { displayName: cleanName, roleTitle: null };
  }
  return { displayName: cleanName, roleTitle: cleanTitle };
}

export interface ResolveCurrentUserChatIdentityInput {
  user?: User | null;
  currentMemberId?: string | null;
  projectMembers?: ReadonlyArray<ProjectOrgMember> | null;
  studioMembers?: ReadonlyArray<Member> | null;
  fallbackName?: string | null;
}

/**
 * 解析当前人类用户在聊天消息流中的真实统一身份（头像 + 真实自定义昵称 + 可选职位副标）。
 * 严禁将「制作人」硬编码为用户姓名；「制作人」仅在职位/头衔未知且确认为 owner/admin 时作为低调副标。
 */
export function resolveCurrentUserChatIdentity({
  user = null,
  currentMemberId = null,
  projectMembers = [],
  studioMembers = [],
  fallbackName = null,
}: ResolveCurrentUserChatIdentityInput): ChatSenderIdentity {
  const pMembers = projectMembers ?? [];
  const sMembers = studioMembers ?? [];

  const selfProjectMember =
    (currentMemberId
      ? pMembers.find((m) => m.memberId === currentMemberId)
      : undefined) ??
    (user?.id ? pMembers.find((m) => m.userId === user.id) : undefined) ??
    pMembers.find((m) => !isBotMemberKind(m.kind) && m.orgRole === "owner") ??
    null;

  const selfStudioMember =
    (currentMemberId
      ? sMembers.find((m) => m.id === currentMemberId)
      : undefined) ??
    (user?.id ? sMembers.find((m) => m.userId === user.id) : undefined) ??
    null;

  const unified = resolveCurrentUserIdentity(user);

  const userDisplay = user?.displayName?.trim();
  const memberDisplay = selfProjectMember?.displayName?.trim();
  const studioDisplay = selfStudioMember?.displayName?.trim();
  const fallbackDisplay = fallbackName?.trim();
  const usernameDisplay = user?.username?.trim();

  const rawName =
    (userDisplay && !looksLikeRawMemberId(userDisplay) ? userDisplay : null) ??
    (memberDisplay && !looksLikeRawMemberId(memberDisplay) ? memberDisplay : null) ??
    (studioDisplay && !looksLikeRawMemberId(studioDisplay) ? studioDisplay : null) ??
    (fallbackDisplay && !looksLikeRawMemberId(fallbackDisplay) ? fallbackDisplay : null) ??
    (usernameDisplay && !looksLikeRawMemberId(usernameDisplay) ? usernameDisplay : null) ??
    unified.displayName;

  const memberTitle = sanitizeHumanRoleTitle(selfProjectMember?.title);
  const derivedTitle =
    sanitizeHumanRoleTitle(user?.roleTitle) ??
    memberTitle ??
    (user || selfProjectMember?.orgRole === "owner"
      ? sanitizeHumanRoleTitle(unified.roleTitle) ?? DEFAULT_USER_ROLE_TITLE
      : null);

  const normalized = normalizeDisplayNameAndTitle(rawName, derivedTitle);
  const memberAvatar = selfProjectMember?.avatar ?? selfStudioMember?.avatar ?? null;

  const avatarUrl = user
    ? unified.avatarUrl
    : readAvatarField(memberAvatar, ["customUrl", "avatarUrl", "url"]) || null;
  const rawAvatarId =
    user?.avatarId?.trim() ||
    readAvatarField(memberAvatar, ["presetId", "avatarId"]) ||
    unified.avatarId;
  const preset = getV3AvatarPreset(rawAvatarId, "human");
  const avatarId = preset.id;
  const avatarTone =
    user?.avatarTone ??
    readAvatarField(memberAvatar, ["tone", "avatarTone"]) ??
    unified.avatar.tone ??
    preset.defaultTone;
  const resolvedAvatarUrl =
    avatarUrl ?? resolveAvatarPresetUrl(preset.id, "human");

  return {
    kind: "human",
    displayName: normalized.displayName,
    roleTitle: normalized.roleTitle,
    avatar: user ? null : memberAvatar,
    avatarId,
    avatarTone,
    avatarUrl,
    resolvedAvatarUrl,
  };
}

export interface ResolveOtherMemberIdentityInput {
  kind?: string | null;
  displayName?: string | null;
  roleTitle?: string | null;
  avatar?: Record<string, unknown> | null;
  avatarId?: string | null;
  avatarTone?: AvatarToneId | string | null;
  avatarUrl?: string | null;
  defaultRoleTitle?: string | null;
  defaultAvatarId?: string | null;
}

export function resolveOtherHumanOrBotIdentity({
  kind = "bot",
  displayName,
  roleTitle,
  avatar = null,
  avatarId = null,
  avatarTone = null,
  avatarUrl = null,
  defaultRoleTitle = null,
  defaultAvatarId = null,
}: ResolveOtherMemberIdentityInput): ChatSenderIdentity {
  const isBot = isBotMemberKind(kind ?? "bot");
  const cleanName =
    displayName?.trim() && !looksLikeRawMemberId(displayName)
      ? displayName.trim()
      : isBot
        ? "AI 伙伴"
        : "协作成员";
  const rawTitle = sanitizeRoleTitle(roleTitle) ?? sanitizeRoleTitle(defaultRoleTitle);
  const effectiveTitle =
    !isBot && rawTitle && /^owner$/i.test(rawTitle)
      ? DEFAULT_USER_ROLE_TITLE
      : rawTitle;
  const normalized = normalizeDisplayNameAndTitle(cleanName, effectiveTitle);
  const rawAvatarId =
    avatarId ??
    readAvatarField(avatar, ["presetId", "avatarId"]) ??
    defaultAvatarId;
  const preset = getV3AvatarPreset(rawAvatarId, isBot ? "bot" : "human");
  const resolvedAvatarUrl =
    avatarUrl ?? resolveAvatarPresetUrl(preset.id, isBot ? "bot" : "human");

  return {
    kind: isBot ? "bot" : "human",
    displayName: normalized.displayName,
    roleTitle: normalized.roleTitle,
    avatar,
    avatarId: preset.id,
    avatarTone: avatarTone ?? readAvatarField(avatar, ["tone", "avatarTone"]) ?? preset.defaultTone,
    avatarUrl,
    resolvedAvatarUrl,
  };
}

export interface ChatStreamAvatarProps {
  identity: ChatSenderIdentity;
  status?: "idle" | "running" | "paused" | null;
  className?: string;
  testId?: string;
}

/**
 * 聊天消息流统一 36px 正圆头像容器，直接复用 Track 2 UserAvatar / MemberAvatar size={36} 与 36 款风格 A 职业头像。
 */
export function ChatStreamAvatar({
  identity,
  status = null,
  className = "",
  testId,
}: ChatStreamAvatarProps) {
  return (
    <span
      data-chat-stream-avatar="true"
      data-avatar-shape="circle"
      className={`gs-chat-stream-avatar inline-flex shrink-0 items-center justify-center rounded-full ${className}`.trim()}
    >
      {identity.kind === "human" && !status ? (
        <UserAvatar
          avatarId={identity.avatarUrl ? undefined : identity.avatarId ?? undefined}
          avatarTone={identity.avatarTone ?? undefined}
          avatarUrl={identity.avatarUrl ?? null}
          displayName={identity.displayName}
          size={36}
          testId={testId}
          className="gs-chat-stream-avatar"
        />
      ) : (
        <MemberAvatar
          kind={identity.kind}
          avatar={identity.avatar}
          avatarId={identity.avatarUrl ? undefined : identity.avatarId ?? undefined}
          avatarTone={identity.avatarTone ?? undefined}
          avatarUrl={identity.avatarUrl ?? null}
          displayName={identity.displayName}
          size={36}
          status={status}
          testId={testId}
          className="gs-chat-stream-avatar"
        />
      )}
    </span>
  );
}

export interface ChatSenderHeaderLineProps {
  displayName: string;
  roleTitle?: string | null;
  align?: "left" | "right";
  timestamp?: string | null;
  onClickName?: () => void;
  extra?: ReactNode;
  actions?: ReactNode;
  className?: string;
}

/**
 * 聊天消息流统一发送者抬头行：真实显示名称 + 低调职位头衔（无框）+ 可选时间戳与动作。
 */
export function ChatSenderHeaderLine({
  displayName,
  roleTitle,
  align = "left",
  timestamp,
  onClickName,
  extra,
  actions,
  className = "",
}: ChatSenderHeaderLineProps) {
  const cleanTitle = sanitizeRoleTitle(roleTitle);
  const showTitle = Boolean(
    cleanTitle &&
      normalizeComparableIdentityLabel(cleanTitle) !==
        normalizeComparableIdentityLabel(displayName),
  );

  const nameNode = onClickName ? (
    <button
      type="button"
      data-chat-sender-name="true"
      onClick={onClickName}
      className="truncate text-[13px] font-semibold leading-[18px] text-[var(--foreground,var(--gs-text-strong))] hover:underline"
    >
      {displayName}
    </button>
  ) : (
    <span
      data-chat-sender-name="true"
      className="truncate text-[13px] font-semibold leading-[18px] text-[var(--foreground,var(--gs-text-strong))]"
    >
      {displayName}
    </span>
  );

  const titleNode = showTitle ? (
    <span
      data-chat-sender-title="true"
      className="shrink-0 text-[11px] leading-[15px] text-[var(--muted-foreground,var(--gs-text-muted))]"
    >
      {cleanTitle}
    </span>
  ) : null;

  const timeNode = timestamp ? (
    <span className="shrink-0 font-mono text-[11px] leading-[15px] tabular-nums text-[var(--faint-foreground,var(--gs-text-muted))]">
      {timestamp}
    </span>
  ) : null;

  if (align === "right") {
    return (
      <div
        className={`flex min-h-[18px] min-w-0 flex-wrap items-center justify-end gap-1.5 text-[11px] leading-[15px] ${className}`.trim()}
      >
        {actions ? <div className="flex h-[18px] shrink-0 items-center gap-0.5">{actions}</div> : null}
        {extra}
        {timeNode}
        {titleNode}
        {nameNode}
      </div>
    );
  }

  return (
    <div
      className={`flex min-h-[18px] min-w-0 flex-wrap items-center gap-1.5 text-[11px] leading-[15px] ${className}`.trim()}
    >
      {nameNode}
      {titleNode}
      {extra}
      {timeNode}
      {actions ? <div className="ml-auto flex h-[18px] shrink-0 items-center gap-0.5">{actions}</div> : null}
    </div>
  );
}

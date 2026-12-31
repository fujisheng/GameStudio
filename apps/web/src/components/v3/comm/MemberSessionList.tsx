import { useMemo, useState } from "react";
import { isBotMemberKind, type ProjectOrgMember } from "@gamestudio/protocol";
import {
  formatCommTime,
  type OrgThreadV3,
} from "../../../lib/api-v3/threads";
import {
  CHILD_SESSION_PAGE_STEP,
  sliceVisibleChildSessions,
} from "../../../lib/v3/chat-bot-tree";
import type { CommMemberPrefs } from "../../../lib/v3/workspace-state";
import { MemberAvatar } from "../../MemberAvatar";
import { sanitizeSupervisorPreview } from "../../../lib/v3/chat-bot-tree";
import { StudioIcon } from "../../icons";
import { CountBadge } from "../../ui/Badge";
import { StatusDot } from "../../ui/StatusDot";
import { AvatarRunningAura } from "./AvatarRunningAura";
import { ChatMemberAvatar } from "./ChatMemberAvatar";
import { useMemberContextMenu } from "./MemberContextMenu";

const MEMBER_WINDOW_LIMIT = 50;

function formatTurnStatusMeta(thread: OrgThreadV3): {
  text: string;
  isRunning: boolean;
} {
  const st = thread.activeTurnStatus;
  if (st === "running" || st === "queued") {
    return {
      text: st === "running" ? "运行中" : "排队中",
      isRunning: true,
    };
  }
  if (st === "completed" || st === "noop") {
    return { text: "已结束", isRunning: false };
  }
  if (st === "held") {
    return { text: "待确认", isRunning: false };
  }
  if (st === "canceled") {
    return { text: "已取消", isRunning: false };
  }
  if (st === "failed") {
    return { text: "执行失败", isRunning: false };
  }
  return { text: thread.kind === "item" ? "任务会话" : "会话", isRunning: false };
}

interface MemberRowItemProps {
  member: ProjectOrgMember;
  sessions: OrgThreadV3[];
  isMemberSelected: boolean;
  selectedThreadId?: string;
  prefs: CommMemberPrefs;
  onSelectMember: (memberId: string, threadId?: string) => void;
  onNewSession: (member: ProjectOrgMember) => void;
  onToggleExpand: (memberId: string, nextExpanded: boolean) => void;
  onOpenProfile: (member: ProjectOrgMember, tab: "profile" | "memory" | "config") => void;
  onOpenAvatarPicker?: (member: ProjectOrgMember) => void;
  onTogglePin: (memberId: string, nextPinned: boolean) => void;
  onToggleMute: (memberId: string, nextMuted: boolean) => void;
  onRemoveMember?: (member: ProjectOrgMember) => void;
  unreadDisplay?: "dot" | "count";
  layoutVariant?: "legacy" | "desktop" | "mobile";
}

function MemberRowItem({
  member,
  sessions,
  isMemberSelected,
  selectedThreadId,
  prefs,
  onSelectMember,
  onNewSession,
  onToggleExpand,
  onOpenProfile,
  onOpenAvatarPicker,
  onTogglePin,
  onToggleMute,
  onRemoveMember,
  unreadDisplay = "count",
  layoutVariant = "legacy",
}: MemberRowItemProps) {
  const [extraHistoryCount, setExtraHistoryCount] = useState(0);
  const isBot = isBotMemberKind(member.kind);
  const isExpanded = Boolean(prefs.expanded);
  const isPinned = Boolean(prefs.pinned);
  const isMuted = Boolean(prefs.muted);

  const sessionSlice = useMemo(
    () =>
      sliceVisibleChildSessions(
        sessions,
        extraHistoryCount,
        isMemberSelected ? selectedThreadId ?? null : null,
      ),
    [extraHistoryCount, isMemberSelected, selectedThreadId, sessions],
  );

  const totalUnread = sessions.reduce((acc, s) => acc + (s.unreadCount ?? 0), 0);
  const latestSession = sessions[0] ?? null;
  const hasRunning = sessions.some(
    (s) => s.activeTurnStatus === "running" || s.activeTurnStatus === "queued",
  );
  const rawSnippet =
    latestSession?.lastMessagePreview?.trim() ||
    latestSession?.title?.trim() ||
    "";
  const snippet = rawSnippet ? sanitizeSupervisorPreview(rawSnippet) : "暂无会话记录";
  const timeText = formatCommTime(latestSession?.updatedAt);
  const roleText = member.title?.trim() || (isBot ? "AI 成员" : "协作成员");
  const canExpand = sessions.length > 0 || isExpanded;
  const isRowHighlighted = isMemberSelected && !selectedThreadId;

  const menuTrigger = useMemberContextMenu({
    member,
    prefs,
    onOpenProfile: (tab) => onOpenProfile(member, tab),
    onOpenAvatarPicker: onOpenAvatarPicker ? () => onOpenAvatarPicker(member) : undefined,
    onNewSession: () => onNewSession(member),
    onSendMessage: () => onSelectMember(member.memberId, latestSession?.id),
    onTogglePin: () => onTogglePin(member.memberId, !isPinned),
    onToggleMute: () => onToggleMute(member.memberId, !isMuted),
    onRemove: onRemoveMember ? () => onRemoveMember(member) : undefined,
  });

  if (layoutVariant === "desktop") {
    return (
      <div className="space-y-0.5">
        <div
          data-testid={`comm-member-row-${member.memberId}`}
          data-pinned={isPinned ? "true" : undefined}
          data-muted={isMuted ? "true" : undefined}
          data-selected={isMemberSelected ? "true" : undefined}
          data-highlighted={isRowHighlighted ? "true" : "false"}
          {...menuTrigger.contextTriggerProps}
          onClick={() => onSelectMember(member.memberId, latestSession?.id)}
          onKeyDown={(ev) => {
            if (ev.key === "Enter" || ev.key === " ") {
              ev.preventDefault();
              onSelectMember(member.memberId, latestSession?.id);
            }
          }}
          role="button"
          tabIndex={0}
          className={`gs-comm-member-row group relative flex h-[56px] w-full cursor-pointer items-center gap-2.5 rounded-[8px] px-2 text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-[var(--brand,var(--gs-ring))] ${
            isRowHighlighted
              ? "bg-[var(--surface-selected,var(--gs-sidebar-active,var(--gs-surface-active)))]"
              : "hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
          }`}
        >
          <ChatMemberAvatar
            kind={member.kind}
            avatar={member.avatar}
            displayName={member.displayName}
            isBot={isBot}
            size="lg"
            hasRunningActivity={hasRunning}
            botBadgeTestId={isBot ? `bot-identity-badge-${member.memberId}` : undefined}
            runningRingTestId={`bot-running-ring-${member.memberId}`}
          />

          <div className="min-w-0 flex-1">
            <div className="relative flex min-w-0 items-center justify-between gap-1.5">
              <div className="flex min-w-0 items-center gap-1">
                <span
                  className={`truncate text-[13px] leading-[18px] text-[var(--foreground,var(--gs-text-strong))] ${
                    isMemberSelected ? "font-semibold" : "font-medium"
                  }`}
                >
                  {member.displayName}
                </span>
                {isPinned ? (
                  <StudioIcon
                    name="pin"
                    size="xs"
                    className="shrink-0 text-[var(--brand,var(--gs-accent))]"
                  />
                ) : null}
                {isMuted ? (
                  <span
                    className="shrink-0 text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]"
                    title="已静音"
                  >
                    静音
                  </span>
                ) : null}
              </div>

              <div className="relative flex h-[22px] shrink-0 items-center justify-end">
                {timeText ? (
                  <span
                    data-testid={`comm-member-time-${member.memberId}`}
                    className="gs-comm-row-time font-mono text-[11px] leading-[15px] tabular-nums text-[var(--faint-foreground,var(--gs-text-muted))] transition-opacity group-hover:opacity-0"
                  >
                    {timeText}
                  </span>
                ) : null}
                <div className="gs-comm-row-actions pointer-events-none absolute right-0 top-1/2 flex -translate-y-1/2 items-center gap-0.5 pl-1.5 group-hover:pointer-events-auto">
                  <button
                    type="button"
                    data-testid={`comm-member-more-${member.memberId}`}
                    aria-label={`${member.displayName} 更多操作`}
                    {...menuTrigger.moreButtonProps}
                    className="gs-comm-member-more gs-comm-row-action-btn inline-flex h-[22px] w-[22px] items-center justify-center rounded-[5px] border-0 bg-transparent hover:text-[var(--foreground,var(--gs-text))]"
                  >
                    <StudioIcon name="more-horizontal" size="xs" />
                  </button>
                  {canExpand ? (
                    <button
                      type="button"
                      data-testid={`comm-member-expand-${member.memberId}`}
                      aria-expanded={isExpanded}
                      aria-label={isExpanded ? `收起 ${member.displayName} 的会话` : `展开 ${member.displayName} 的会话`}
                      onClick={(ev) => {
                        ev.stopPropagation();
                        onToggleExpand(member.memberId, !isExpanded);
                      }}
                      className="gs-comm-row-expand gs-comm-row-action-btn pointer-events-none inline-flex h-[22px] w-[22px] items-center justify-center rounded-[5px] border-0 bg-transparent opacity-0 transition-opacity hover:text-[var(--foreground,var(--gs-text))] group-hover:pointer-events-auto group-hover:opacity-100 focus-visible:pointer-events-auto focus-visible:opacity-100"
                    >
                      <StudioIcon
                        name={isExpanded ? "chevron-down" : "chevron-right"}
                        size="xs"
                        aria-hidden
                      />
                    </button>
                  ) : null}
                </div>
              </div>
            </div>

            <div className="mt-0.5 flex min-w-0 items-center justify-between gap-2">
              <span className="min-w-0 flex-1 truncate text-[12px] leading-[16px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                {snippet}
              </span>
              {!isMuted && totalUnread > 0 ? (
                unreadDisplay === "dot" ? (
                  <StatusDot
                    tone="accent"
                    size={6}
                    testId={`comm-member-unread-dot-${member.memberId}`}
                  />
                ) : (
                  <CountBadge
                    count={totalUnread}
                    tone="accent"
                    size="sm"
                    label={`${member.displayName} 未读`}
                    testId={`comm-member-unread-${member.memberId}`}
                  />
                )
              ) : null}
            </div>
          </div>
        </div>

        {isExpanded ? (
          <div
            data-testid={`comm-member-sessions-${member.memberId}`}
            className="ml-[18px] space-y-0.5 pl-1 pt-0.5 pb-1"
          >
            {sessions.length === 0 ? (
              <div className="px-2 py-1 text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                暂无历史会话
              </div>
            ) : (
              sessionSlice.visible.map((session) => {
                const isSessionActive =
                  isMemberSelected && selectedThreadId === session.id;
                const statusMeta = formatTurnStatusMeta(session);
                const sessionTime = formatCommTime(session.updatedAt);
                const hasSessionUnread = !isMuted && (session.unreadCount ?? 0) > 0;
                return (
                  <button
                    key={session.id}
                    type="button"
                    data-testid={`comm-session-row-${session.id}`}
                    data-active={isSessionActive ? "true" : undefined}
                    onClick={() => onSelectMember(member.memberId, session.id)}
                    className={`flex h-[28px] w-full items-center gap-2 rounded-[6px] border-0 px-2 text-left transition-colors ${
                      isSessionActive
                        ? "bg-[var(--surface-selected,var(--gs-surface-hover))] font-semibold text-[var(--foreground,var(--gs-text-strong))]"
                        : "bg-transparent text-[var(--muted-foreground,var(--gs-text-secondary))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text))]"
                    }`}
                  >
                    <StudioIcon name="message" size="xs" className="shrink-0 opacity-75" />
                    <span className="min-w-0 flex-1 truncate text-[12px] leading-[17px]">
                      {session.title || (session.kind === "item" ? "工作项会话" : "1v1 会话")}
                    </span>
                    {hasSessionUnread ? (
                      unreadDisplay === "dot" ? (
                        <StatusDot
                          tone="accent"
                          size={6}
                          testId={`comm-session-unread-dot-${session.id}`}
                        />
                      ) : (
                        <CountBadge
                          count={session.unreadCount ?? 0}
                          tone="accent"
                          size="sm"
                          testId={`comm-session-unread-${session.id}`}
                        />
                      )
                    ) : statusMeta.isRunning ? (
                      <span
                        aria-label="运行中"
                        className="inline-flex shrink-0 items-center text-[var(--brand,var(--gs-accent-text))]"
                      >
                        <StudioIcon name="loader" size="xs" spin strokeWidth={1.8} />
                      </span>
                    ) : sessionTime ? (
                      <span className="shrink-0 font-mono text-[11px] tabular-nums text-[var(--faint-foreground,var(--gs-text-muted))]">
                        {sessionTime}
                      </span>
                    ) : null}
                  </button>
                );
              })
            )}
            {sessionSlice.hasMore ? (
              <button
                type="button"
                data-testid={`comm-member-sessions-more-${member.memberId}`}
                data-hidden-count={sessionSlice.hiddenCount}
                onClick={() => setExtraHistoryCount((prev) => prev + CHILD_SESSION_PAGE_STEP)}
                className="flex h-[26px] w-full items-center gap-1.5 rounded-[6px] border-0 bg-transparent px-2 text-left text-[11px] font-medium text-[var(--muted-foreground,var(--gs-text-muted))] transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text))]"
              >
                <span>查看更多 ({sessionSlice.hiddenCount})</span>
              </button>
            ) : null}
            <button
              type="button"
              data-testid={`comm-member-new-session-${member.memberId}`}
              onClick={() => onNewSession(member)}
              className="flex h-[26px] w-full items-center gap-1.5 rounded-[6px] border-0 bg-transparent px-2 text-left text-[11px] font-medium text-[var(--muted-foreground,var(--gs-text-muted))] transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text))]"
            >
              <StudioIcon name="plus" size="xs" />
              <span>新建会话</span>
            </button>
          </div>
        ) : null}

        {menuTrigger.menu}
      </div>
    );
  }

  if (layoutVariant === "mobile") {
    return (
      <div className="space-y-0.5">
        <div
          data-testid={`comm-member-row-${member.memberId}`}
          data-pinned={isPinned ? "true" : undefined}
          data-muted={isMuted ? "true" : undefined}
          data-selected={isMemberSelected ? "true" : undefined}
          data-highlighted={isRowHighlighted ? "true" : "false"}
          {...menuTrigger.contextTriggerProps}
          onClick={() => onSelectMember(member.memberId, latestSession?.id)}
          onKeyDown={(ev) => {
            if (ev.key === "Enter" || ev.key === " ") {
              ev.preventDefault();
              onSelectMember(member.memberId, latestSession?.id);
            }
          }}
          role="button"
          tabIndex={0}
          className={`gs-comm-member-row-mobile flex min-h-[60px] w-full cursor-pointer items-center gap-2.5 rounded-[10px] px-2 py-2 text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-[var(--brand,var(--gs-ring))] ${
            isRowHighlighted
              ? "bg-[var(--surface-selected,var(--gs-sidebar-active,var(--gs-surface-active)))]"
              : "hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
          }`}
        >
          <ChatMemberAvatar
            kind={member.kind}
            avatar={member.avatar}
            displayName={member.displayName}
            isBot={isBot}
            size="lg"
            hasRunningActivity={hasRunning}
            botBadgeTestId={isBot ? `mobile-bot-identity-badge-${member.memberId}` : undefined}
            runningRingTestId={`mobile-bot-running-ring-${member.memberId}`}
          />

          <div className="min-w-0 flex-1">
            <div className="flex min-w-0 items-center gap-1.5">
              <span
                className={`truncate text-[14px] leading-[20px] text-[var(--foreground,var(--gs-text-strong))] ${
                  isMemberSelected ? "font-semibold" : "font-medium"
                }`}
              >
                {member.displayName}
              </span>
              {isPinned ? (
                <StudioIcon
                  name="pin"
                  size="xs"
                  className="shrink-0 text-[var(--brand,var(--gs-accent))]"
                />
              ) : null}
              {isMuted ? (
                <span className="shrink-0 text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                  静音
                </span>
              ) : null}
            </div>
            <div className="mt-0.5 truncate text-[12px] leading-[16px] text-[var(--muted-foreground,var(--gs-text-muted))]">
              {snippet}
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1">
            {timeText || (!isMuted && totalUnread > 0) ? (
              <div className="flex flex-col items-end justify-center gap-1 pr-0.5">
                {timeText ? (
                  <span className="font-mono text-[11px] leading-[15px] tabular-nums text-[var(--faint-foreground,var(--gs-text-muted))]">
                    {timeText}
                  </span>
                ) : null}
                {!isMuted && totalUnread > 0 ? (
                  unreadDisplay === "dot" ? (
                    <StatusDot
                      tone="accent"
                      size={6}
                      testId={`comm-member-unread-dot-${member.memberId}`}
                    />
                  ) : (
                    <CountBadge
                      count={totalUnread}
                      tone="accent"
                      size="sm"
                      label={`${member.displayName} 未读`}
                      testId={`comm-member-unread-${member.memberId}`}
                    />
                  )
                ) : null}
              </div>
            ) : null}
            <button
              type="button"
              data-testid={`comm-member-more-${member.memberId}`}
              aria-label={`${member.displayName} 更多操作`}
              {...menuTrigger.moreButtonProps}
              className="inline-flex h-[44px] w-[44px] shrink-0 items-center justify-center rounded-[8px] border-0 bg-transparent text-[var(--faint-foreground,var(--gs-text-muted))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text))]"
            >
              <StudioIcon name="more-horizontal" size="sm" />
            </button>
            {canExpand ? (
              <button
                type="button"
                data-testid={`comm-member-expand-${member.memberId}`}
                aria-expanded={isExpanded}
                aria-label={isExpanded ? `收起 ${member.displayName} 的会话` : `展开 ${member.displayName} 的会话`}
                onClick={(ev) => {
                  ev.stopPropagation();
                  onToggleExpand(member.memberId, !isExpanded);
                }}
                className="inline-flex h-[44px] w-[44px] shrink-0 items-center justify-center rounded-[8px] border-0 bg-transparent text-[var(--faint-foreground,var(--gs-text-muted))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text))]"
              >
                <StudioIcon
                  name={isExpanded ? "chevron-down" : "chevron-right"}
                  size="sm"
                  aria-hidden
                />
              </button>
            ) : (
              <span aria-hidden="true" className="inline-block h-[44px] w-[44px] shrink-0" />
            )}
          </div>
        </div>

        {isExpanded ? (
          <div
            data-testid={`comm-member-sessions-${member.memberId}`}
            className="ml-[20px] space-y-0.5 pl-1 pt-0.5 pb-1.5"
          >
            {sessions.length === 0 ? (
              <div className="px-2.5 py-1 text-[12px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                暂无历史会话
              </div>
            ) : (
              sessionSlice.visible.map((session) => {
                const isSessionActive =
                  isMemberSelected && selectedThreadId === session.id;
                const statusMeta = formatTurnStatusMeta(session);
                const sessionTime = formatCommTime(session.updatedAt);
                const hasSessionUnread = !isMuted && (session.unreadCount ?? 0) > 0;
                return (
                  <button
                    key={session.id}
                    type="button"
                    data-testid={`comm-session-row-${session.id}`}
                    data-active={isSessionActive ? "true" : undefined}
                    onClick={() => onSelectMember(member.memberId, session.id)}
                    className={`flex h-[44px] min-h-[44px] w-full items-center gap-2 rounded-[8px] border-0 px-2.5 text-left transition-colors ${
                      isSessionActive
                        ? "bg-[var(--surface-selected,var(--gs-surface-hover))] font-semibold text-[var(--foreground,var(--gs-text-strong))]"
                        : "bg-transparent text-[var(--muted-foreground,var(--gs-text-secondary))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text))]"
                    }`}
                  >
                    <StudioIcon name="message" size="sm" className="shrink-0 opacity-75" />
                    <span className="min-w-0 flex-1 truncate text-[13px] leading-[18px]">
                      {session.title || (session.kind === "item" ? "工作项会话" : "1v1 会话")}
                    </span>
                    {hasSessionUnread ? (
                      unreadDisplay === "dot" ? (
                        <StatusDot
                          tone="accent"
                          size={6}
                          testId={`comm-session-unread-dot-${session.id}`}
                        />
                      ) : (
                        <CountBadge
                          count={session.unreadCount ?? 0}
                          tone="accent"
                          size="sm"
                          testId={`comm-session-unread-${session.id}`}
                        />
                      )
                    ) : statusMeta.isRunning ? (
                      <span
                        aria-label="运行中"
                        className="inline-flex shrink-0 items-center text-[var(--brand,var(--gs-accent-text))]"
                      >
                        <StudioIcon name="loader" size="xs" spin strokeWidth={1.8} />
                      </span>
                    ) : sessionTime ? (
                      <span className="shrink-0 font-mono text-[11px] tabular-nums text-[var(--faint-foreground,var(--gs-text-muted))]">
                        {sessionTime}
                      </span>
                    ) : null}
                  </button>
                );
              })
            )}
            {sessionSlice.hasMore ? (
              <button
                type="button"
                data-testid={`comm-member-sessions-more-${member.memberId}`}
                data-hidden-count={sessionSlice.hiddenCount}
                onClick={() => setExtraHistoryCount((prev) => prev + CHILD_SESSION_PAGE_STEP)}
                className="flex h-[44px] min-h-[44px] w-full items-center gap-1.5 rounded-[8px] border-0 bg-transparent px-2.5 text-left text-[12px] font-medium text-[var(--muted-foreground,var(--gs-text-muted))] transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text))]"
              >
                <span>查看更多 ({sessionSlice.hiddenCount})</span>
              </button>
            ) : null}
            <button
              type="button"
              data-testid={`comm-member-new-session-${member.memberId}`}
              onClick={() => onNewSession(member)}
              className="flex h-[44px] min-h-[44px] w-full items-center gap-1.5 rounded-[8px] border-0 bg-transparent px-2.5 text-left text-[12px] font-medium text-[var(--muted-foreground,var(--gs-text-muted))] transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text))]"
            >
              <StudioIcon name="plus" size="xs" />
              <span>新建会话</span>
            </button>
          </div>
        ) : null}

        {menuTrigger.menu}
      </div>
    );
  }

  return (
    <div className="space-y-0.5">
      <div
        data-testid={`comm-member-row-${member.memberId}`}
        data-pinned={isPinned ? "true" : undefined}
        data-muted={isMuted ? "true" : undefined}
        data-selected={isMemberSelected ? "true" : undefined}
        {...menuTrigger.contextTriggerProps}
        onClick={() => onSelectMember(member.memberId, latestSession?.id)}
        onKeyDown={(ev) => {
          if (ev.key === "Enter" || ev.key === " ") {
            ev.preventDefault();
            onSelectMember(member.memberId, latestSession?.id);
          }
        }}
        role="button"
        tabIndex={0}
        className={`gs-comm-member-row group relative flex h-12 w-full cursor-pointer items-center gap-2 rounded-[8px] px-2 text-left transition-colors outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand,var(--gs-ring))] ${
          isMemberSelected && !selectedThreadId
            ? "bg-[var(--surface-selected,var(--gs-sidebar-active,var(--gs-surface-active)))]"
            : "hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
        }`}
      >
        <button
          type="button"
          data-testid={`comm-member-expand-${member.memberId}`}
          aria-expanded={isExpanded}
          aria-label={isExpanded ? `收起 ${member.displayName} 的会话` : `展开 ${member.displayName} 的会话`}
          onClick={(ev) => {
            ev.stopPropagation();
            onToggleExpand(member.memberId, !isExpanded);
          }}
          className={`inline-flex h-5 w-4 shrink-0 items-center justify-center rounded border-0 bg-transparent text-[var(--muted-foreground,var(--gs-text-muted))] transition-opacity hover:bg-[var(--surface-hover,var(--gs-surface-elevated))] hover:text-[var(--foreground,var(--gs-text))] ${
            sessions.length > 0 || isExpanded
              ? "opacity-75 group-hover:opacity-100"
              : "opacity-0 group-hover:opacity-75 focus-visible:opacity-100"
          }`}
        >
          <StudioIcon
            name={isExpanded ? "chevron-down" : "chevron-right"}
            size="xs"
            aria-hidden
          />
        </button>

        <span className="relative isolate inline-flex h-7 w-7 shrink-0 items-center justify-center">
          {hasRunning ? (
            <AvatarRunningAura size="md" ariaHidden={true} />
          ) : null}
          <MemberAvatar
            kind={member.kind}
            avatar={member.avatar}
            displayName={member.displayName}
            size="md"
          />
        </span>

        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-1">
            <span
              className={`truncate text-[12px] text-[var(--foreground,var(--gs-text-strong))] ${
                isMemberSelected ? "font-semibold" : "font-medium"
              }`}
            >
              {member.displayName}
            </span>
            {isPinned ? (
              <StudioIcon
                name="pin"
                size="xs"
                className="shrink-0 text-[var(--gs-accent-text,var(--gs-accent))]"
              />
            ) : null}
            {isMuted ? (
              <span
                className="shrink-0 text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]"
                title="已静音"
              >
                静音
              </span>
            ) : null}
            <span className="min-w-0 truncate text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
              {roleText}
            </span>
          </div>
          <div className="truncate text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
            {snippet}
          </div>
        </div>

        <div className="flex shrink-0 flex-col items-end justify-center gap-1 self-stretch py-1.5">
          <div className="relative flex h-[20px] min-w-[32px] items-center justify-end">
            {timeText ? (
              <span className="gs-comm-row-time font-mono text-[11px] leading-[15px] text-[var(--muted-foreground,var(--gs-text-muted))] tabular-nums transition-opacity group-hover:opacity-0">
                {timeText}
              </span>
            ) : null}
            <button
              type="button"
              data-testid={`comm-member-more-${member.memberId}`}
              aria-label={`${member.displayName} 更多操作`}
              {...menuTrigger.moreButtonProps}
              className="gs-comm-member-more absolute right-0 top-1/2 -translate-y-1/2 inline-flex h-[24px] w-[24px] items-center justify-center rounded-[6px] text-[var(--muted-foreground,var(--gs-text-muted))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text))]"
            >
              <StudioIcon name="more-horizontal" size="xs" />
            </button>
          </div>
          {!isMuted && totalUnread > 0 ? (
            unreadDisplay === "dot" ? (
              <StatusDot
                tone="accent"
                size={6}
                testId={`comm-member-unread-dot-${member.memberId}`}
              />
            ) : (
              <CountBadge
                count={totalUnread}
                tone="accent"
                size="sm"
                label={`${member.displayName} 未读`}
                testId={`comm-member-unread-${member.memberId}`}
              />
            )
          ) : null}
        </div>
      </div>

      {isExpanded ? (
        <div
          data-testid={`comm-member-sessions-${member.memberId}`}
          className="gs-comm-session-rail ml-[24px] space-y-0.5 pl-2 pt-0.5 pb-1"
        >
          {sessions.length === 0 ? (
            <div className="px-2 py-1 text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
              暂无历史会话
            </div>
          ) : (
            sessionSlice.visible.map((session) => {
              const isSessionActive =
                isMemberSelected && selectedThreadId === session.id;
              const statusMeta = formatTurnStatusMeta(session);
              const sessionTime = formatCommTime(session.updatedAt);
              const subText =
                statusMeta.text === "会话"
                  ? sessionTime
                  : [statusMeta.text, sessionTime].filter(Boolean).join(" · ");
              return (
                <button
                  key={session.id}
                  type="button"
                  data-testid={`comm-session-row-${session.id}`}
                  data-active={isSessionActive ? "true" : undefined}
                  onClick={() => onSelectMember(member.memberId, session.id)}
                  className={`flex w-full items-center justify-between gap-2 rounded-[6px] border-0 px-2 py-1.5 text-left transition-colors ${
                    isSessionActive
                      ? "bg-[var(--surface-selected,var(--gs-surface-hover))] font-semibold text-[var(--foreground,var(--gs-text-strong))]"
                      : "bg-transparent text-[var(--muted-foreground,var(--gs-text-secondary))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text))]"
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[11px] font-medium">
                      {session.title || (session.kind === "item" ? "工作项会话" : "1v1 会话")}
                    </div>
                    <div
                      className={`truncate text-[11px] tabular-nums ${
                        statusMeta.isRunning
                          ? "text-[var(--brand,var(--gs-accent-text))]"
                          : "text-[var(--muted-foreground,var(--gs-text-muted))]"
                      }`}
                    >
                      {subText}
                    </div>
                  </div>
                  {!isMuted && (session.unreadCount ?? 0) > 0 ? (
                    unreadDisplay === "dot" ? (
                      <StatusDot
                        tone="accent"
                        size={6}
                        testId={`comm-session-unread-dot-${session.id}`}
                      />
                    ) : (
                      <CountBadge
                        count={session.unreadCount ?? 0}
                        tone="accent"
                        size="sm"
                        testId={`comm-session-unread-${session.id}`}
                      />
                    )
                  ) : null}
                </button>
              );
            })
          )}
          {sessionSlice.hasMore ? (
            <button
              type="button"
              data-testid={`comm-member-sessions-more-${member.memberId}`}
              data-hidden-count={sessionSlice.hiddenCount}
              onClick={() => setExtraHistoryCount((prev) => prev + CHILD_SESSION_PAGE_STEP)}
              className="flex h-6 w-full items-center gap-1 rounded-[6px] border-0 bg-transparent px-2 text-left text-[11px] font-medium text-[var(--muted-foreground,var(--gs-text-muted))] transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text))]"
            >
              <span>查看更多 ({sessionSlice.hiddenCount})</span>
            </button>
          ) : null}
          <button
            type="button"
            data-testid={`comm-member-new-session-${member.memberId}`}
            onClick={() => onNewSession(member)}
            className="flex h-6 w-full items-center gap-1 rounded-[6px] px-2 text-left text-[11px] font-medium text-[var(--muted-foreground,var(--gs-text-muted))] transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text))]"
          >
            <StudioIcon name="plus" size="xs" />
            <span>新建会话</span>
          </button>
        </div>
      ) : null}

      {menuTrigger.menu}
    </div>
  );
}

export interface MemberSessionListProps {
  members: ReadonlyArray<ProjectOrgMember>;
  threadsByMemberId: Readonly<Record<string, OrgThreadV3[]>>;
  selectedMemberId?: string | null;
  selectedThreadId?: string;
  memberPrefs: Readonly<Record<string, CommMemberPrefs>>;
  onSelectMember: (memberId: string, threadId?: string) => void;
  onNewSession: (member: ProjectOrgMember) => void;
  onToggleExpand: (memberId: string, nextExpanded: boolean) => void;
  onOpenProfile: (member: ProjectOrgMember, tab: "profile" | "memory" | "config") => void;
  onOpenAvatarPicker?: (member: ProjectOrgMember) => void;
  onTogglePin: (memberId: string, nextPinned: boolean) => void;
  onToggleMute: (memberId: string, nextMuted: boolean) => void;
  onRemoveMember?: (member: ProjectOrgMember) => void;
  /** Default "count" preserves legacy CommSidebar/unit tests; Col 2 Chat passes "dot". */
  unreadDisplay?: "dot" | "count";
  /** Default "legacy" preserves CommSidebar; Col 2 Chat & Mobile pass "desktop"/"mobile". */
  layoutVariant?: "legacy" | "desktop" | "mobile";
}

/**
 * 沟通侧栏成员列表 + 可展开 1v1 / 工作项多会话分支（>50 名成员自动折叠窗口化）。
 */
export function MemberSessionList({
  members,
  threadsByMemberId,
  selectedMemberId = null,
  selectedThreadId,
  memberPrefs,
  onSelectMember,
  onNewSession,
  onToggleExpand,
  onOpenProfile,
  onOpenAvatarPicker,
  onTogglePin,
  onToggleMute,
  onRemoveMember,
  unreadDisplay = "count",
  layoutVariant = "legacy",
}: MemberSessionListProps) {
  const [showAll, setShowAll] = useState(false);

  if (members.length === 0) {
    return (
      <div
        data-testid="comm-member-list-empty"
        className="px-2.5 py-1.5 text-[12px] text-[var(--muted-foreground,var(--gs-text-muted))]"
      >
        暂无协作成员
      </div>
    );
  }

  const visibleMembers =
    showAll || members.length <= MEMBER_WINDOW_LIMIT
      ? members
      : members.slice(0, MEMBER_WINDOW_LIMIT);
  const hiddenCount = members.length - visibleMembers.length;

  return (
    <div data-testid="comm-member-session-list" className="space-y-0.5">
      {visibleMembers.map((member) => (
        <MemberRowItem
          key={member.memberId}
          member={member}
          sessions={threadsByMemberId[member.memberId] ?? []}
          isMemberSelected={selectedMemberId === member.memberId}
          selectedThreadId={selectedThreadId}
          prefs={memberPrefs[member.memberId] ?? {}}
          onSelectMember={onSelectMember}
          onNewSession={onNewSession}
          onToggleExpand={onToggleExpand}
          onOpenProfile={onOpenProfile}
          onOpenAvatarPicker={onOpenAvatarPicker}
          onTogglePin={onTogglePin}
          onToggleMute={onToggleMute}
          onRemoveMember={onRemoveMember}
          unreadDisplay={unreadDisplay}
          layoutVariant={layoutVariant}
        />
      ))}
      {hiddenCount > 0 ? (
        <button
          type="button"
          data-testid="comm-member-show-more"
          onClick={() => setShowAll(true)}
          className="flex h-7 w-full items-center justify-center rounded-[6px] text-[11px] font-medium text-[var(--gs-accent-text,var(--gs-accent))] hover:bg-[var(--gs-surface-hover)]"
        >
          展开剩余 {hiddenCount} 位成员
        </button>
      ) : null}
    </div>
  );
}

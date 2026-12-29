import { MemberAvatar, type MemberAvatarSize } from "../../MemberAvatar";
import { StudioIcon } from "../../icons";

export interface ChatMemberAvatarProps {
  kind?: string | null;
  avatar?: Record<string, unknown> | null;
  avatarId?: string | null;
  displayName?: string | null;
  isBot: boolean;
  size?: MemberAvatarSize;
  hasRunningActivity?: boolean;
  botBadgeTestId?: string;
  runningRingTestId?: string;
}

/**
 * Shared 40px chat sidebar avatar with:
 * - Bottom-left neutral Bot identity badge (<StudioIcon name="bot" /> + cutout ring)
 * - Clean perimeter running ring when active (never collides with the bottom-left bot badge)
 */
export function ChatMemberAvatar({
  kind,
  avatar,
  avatarId,
  displayName,
  isBot,
  size = "lg",
  hasRunningActivity = false,
  botBadgeTestId,
  runningRingTestId,
}: ChatMemberAvatarProps) {
  return (
    <span className="relative inline-flex shrink-0">
      <MemberAvatar
        kind={kind}
        avatar={avatar}
        avatarId={avatarId}
        displayName={displayName}
        size={size}
        className={
          size === "lg"
            ? "!h-[40px] !w-[40px] rounded-full"
            : size === 36 || size === "36" || size === "chat"
              ? "!h-[36px] !w-[36px] rounded-full"
              : size === 38 || size === "38" || size === "chat-lg"
                ? "!h-[38px] !w-[38px] rounded-full"
                : "rounded-full"
        }
      />
      {hasRunningActivity ? (
        <span
          data-testid={runningRingTestId}
          data-avatar-running-spin="true"
          aria-label="运行中"
          className="gs-comm-avatar-running-ring pointer-events-none absolute -inset-[2px] rounded-full ring-[1.5px] ring-[color-mix(in_oklab,var(--brand,var(--gs-accent))_28%,transparent)]"
        >
          <svg
            aria-hidden="true"
            viewBox="0 0 44 44"
            className="gs-comm-avatar-running-arc h-full w-full"
          >
            <circle
              cx="22"
              cy="22"
              r="20.5"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeDasharray="34 95"
            />
          </svg>
        </span>
      ) : null}
      {isBot ? (
        <span
          data-testid={botBadgeTestId}
          data-avatar-identity-badge="bot"
          aria-hidden="true"
          className="gs-comm-avatar-cutout pointer-events-none absolute -left-[2px] -bottom-[2px] inline-flex h-[20px] w-[20px] items-center justify-center rounded-full p-[2px] transition-colors"
        >
          <span className="gs-comm-avatar-badge gs-comm-avatar-bot-badge inline-flex h-[16px] w-[16px] items-center justify-center rounded-full">
            <StudioIcon
              name="bot"
              size="xs"
              strokeWidth={2.1}
              className="!h-[10px] !w-[10px]"
            />
          </span>
        </span>
      ) : null}
    </span>
  );
}

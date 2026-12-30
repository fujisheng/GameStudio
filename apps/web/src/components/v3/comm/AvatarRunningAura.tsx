import type { MemberAvatarSize } from "../../MemberAvatar";

export type AvatarRunningAuraSize = "sm" | "md" | "chat" | "lg";

export interface AvatarRunningAuraProps {
  /** 匹配宿主头像直径尺度，自动调整光环外扩距离、描边厚度与柔焦半径。 */
  size?: AvatarRunningAuraSize;
  testId?: string;
  /** 装饰性场景（如旁侧已存在可见状态语义或父容器已有无障碍标签）设为 true。 */
  ariaHidden?: boolean;
  ariaLabel?: string;
  className?: string;
}

/**
 * 将 MemberAvatar 尺寸映射为流光环光学尺度。
 */
export function resolveAvatarRunningAuraSize(
  size?: MemberAvatarSize,
): AvatarRunningAuraSize {
  if (size === "xs" || size === "sm") return "sm";
  if (size === "md") return "md";
  if (size === 36 || size === "36" || size === "chat" || size === 38 || size === "38" || size === "chat-lg") {
    return "chat";
  }
  return "lg";
}

/**
 * 任务执行中头像周围三层液态流光彗星环绕（GPU 合成层纯 transform/opacity 驱动）：
 * - .gs-avatar-aura-glow-wrap > .gs-avatar-aura-glow-ring：柔焦外晕 + 慢速呼吸透明度
 * - .gs-avatar-aura-track：静谧底轨（同时作为减弱动态模式下的静态保底环）
 * - .gs-avatar-aura-ribbon：主流光彗星带（2.15s 正向匀速环绕）
 * - .gs-avatar-aura-shimmer：副微光涟漪（3.6s 反向低对比交织流动）
 *
 * 务必置于头像元素之前且宿主容器具备 `relative isolate`，确保不遮挡头像主体与角标。
 */
export function AvatarRunningAura({
  size = "lg",
  testId,
  ariaHidden = false,
  ariaLabel = "运行中",
  className = "",
}: AvatarRunningAuraProps) {
  return (
    <span
      data-testid={testId}
      data-avatar-running-spin="true"
      data-avatar-running-aura="luminous-flow"
      data-aura-size={size}
      aria-label={ariaHidden ? undefined : ariaLabel}
      aria-hidden={ariaHidden ? "true" : undefined}
      className={`gs-comm-avatar-running-ring gs-avatar-running-aura gs-avatar-running-aura--${size} pointer-events-none absolute rounded-full ${className}`.trim()}
    >
      <span aria-hidden="true" className="gs-avatar-aura-glow-wrap">
        <span className="gs-avatar-aura-glow-ring" />
      </span>
      <span aria-hidden="true" className="gs-avatar-aura-track" />
      <span aria-hidden="true" className="gs-avatar-aura-ribbon" />
      <span aria-hidden="true" className="gs-avatar-aura-shimmer" />
    </span>
  );
}

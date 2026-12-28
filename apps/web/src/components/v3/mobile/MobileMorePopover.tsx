import { useEffect } from "react";
import { useBackOverlay } from "../../../lib/back-overlay-registry";
import { defaultRailDomainRegistry } from "../../../lib/domains/domain-registry";
import { triggerHapticFeedback } from "../../../lib/runtime";
import { StudioIcon, type StudioIconName } from "../../icons";
import { setCreatorStudioOpen } from "../shell/ProjectSwitcherPopover";
import "../../../styles/mobile-v2.css";

export type MobileMoreItemId =
  | "board"
  | "docs"
  | "reports"
  | "wiki"
  | "team"
  | "browser"
  | "trace"
  | "connectors"
  | "notifications"
  | "overview"
  | "studio_pages"
  | "settings";

interface MobileMoreMenuItemSpec {
  id: MobileMoreItemId;
  label: string;
  icon: StudioIconName;
  requiresProject?: boolean;
  isNotification?: boolean;
}

interface MobileMoreMenuGroupSpec {
  id: "project" | "tools" | "global";
  label: string;
  items: ReadonlyArray<MobileMoreMenuItemSpec>;
}

const MOBILE_MORE_GROUPS: ReadonlyArray<MobileMoreMenuGroupSpec> = [
  {
    id: "project",
    label: "视图与项目",
    items: defaultRailDomainRegistry.getMobileMoreProjectDomains().map((spec) => ({
      id: spec.id as MobileMoreItemId,
      label: spec.mobileMoreLabel ?? spec.label,
      icon: spec.icon,
    })),
  },
  {
    id: "tools",
    label: "工具",
    items: [
      { id: "browser", label: "内置浏览器", icon: "globe" },
      { id: "trace", label: "执行轨迹与队列", icon: "activity" },
      { id: "connectors", label: "连接器", icon: "link" },
      { id: "notifications", label: "通知中心", icon: "bell", isNotification: true },
    ],
  },
  {
    id: "global",
    label: "账户与设置",
    items: [
      { id: "settings", label: "设置与模型矩阵", icon: "settings" },
    ],
  },
];

export interface MobileMorePopoverProps {
  open: boolean;
  onClose: () => void;
  activeItem?: MobileMoreItemId | null;
  hasProject: boolean;
  hasUnreadNotifications?: boolean;
  onSelectItem: (item: MobileMoreItemId) => void;
}

/**
 * Unified UI v3 / v8 移动端「更多」3 分组锚定浮层菜单（8 行精简版，宽 224px）：
 * ① 视图与项目（任务看板 / 文档 / 团队与治理）
 * ② 工具（内置浏览器［无 desktopOnly 限制］ / 执行轨迹与队列 / 连接器 / 通知中心［仅 6px 未读圆点］）
 * ③ 账户与设置（设置与模型矩阵）
 * 作用域统一由顶部项目切换器切换「全部项目」。
 */
export function MobileMorePopover({
  open,
  onClose,
  activeItem = null,
  hasProject,
  hasUnreadNotifications = false,
  onSelectItem,
}: MobileMorePopoverProps) {
  useBackOverlay(open, onClose, "mobile-more-popover");

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        ev.preventDefault();
        ev.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [onClose, open]);

  if (!open) {
    return null;
  }

  return (
    <div className="lg:hidden">
      <div
        data-testid="mobile-more-scrim"
        data-motion-state="entered"
        onClick={() => {
          void triggerHapticFeedback("light");
          onClose();
        }}
        className="gs-mob-scrim"
      />
      <div
        data-testid="mobile-more-popover"
        role="menu"
        aria-label="更多功能"
        className="gs-mob-more-pop gs-squircle"
      >
        {MOBILE_MORE_GROUPS.map((group, groupIdx) => (
          <div
            key={group.id}
            role="group"
            data-testid={`mobile-more-group-${group.id}`}
            aria-label={group.label}
          >
            {groupIdx > 0 ? (
              <div className="gs-mob-more-sep" role="separator" />
            ) : null}
            <div className="gs-mob-more-group-label">{group.label}</div>
            {group.items.map((item) => {
              const isActive = activeItem === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="menuitem"
                  data-testid={`mobile-more-item-${item.id}`}
                  data-active={isActive ? "true" : "false"}
                  onClick={() => {
                    void triggerHapticFeedback("selection");
                    if (
                      item.id !== "browser" &&
                      item.id !== "trace" &&
                      item.id !== "connectors" &&
                      item.id !== "notifications"
                    ) {
                      setCreatorStudioOpen(false);
                    }
                    onSelectItem(
                      !hasProject && item.requiresProject ? "overview" : item.id,
                    );
                    onClose();
                  }}
                  className="gs-mob-more-item"
                >
                  <StudioIcon
                    name={item.icon}
                    size="sm"
                    strokeWidth={1.6}
                    className="shrink-0 text-[var(--muted-foreground,var(--gs-text-muted))]"
                  />
                  <span className="min-w-0 flex-1 truncate">{item.label}</span>
                  {item.isNotification && hasUnreadNotifications ? (
                    <span
                      data-testid="mobile-more-notifications-dot"
                      aria-label="有未读通知"
                      className="gs-mob-more-dot"
                    />
                  ) : null}
                </button>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}

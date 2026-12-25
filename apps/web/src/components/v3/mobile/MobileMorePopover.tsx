import { useEffect } from "react";
import { useBackOverlay } from "../../../lib/back-overlay-registry";
import { triggerHapticFeedback } from "../../../lib/runtime";
import { StudioIcon, type StudioIconName } from "../../icons";
import "../../../styles/mobile-v2.css";

export type MobileMoreItemId =
  | "reports"
  | "wiki"
  | "team"
  | "overview"
  | "settings";

interface MobileMoreMenuItemSpec {
  id: MobileMoreItemId;
  label: string;
  icon: StudioIconName;
  separatorBefore?: boolean;
}

const MOBILE_MORE_ITEMS: ReadonlyArray<MobileMoreMenuItemSpec> = [
  { id: "reports", label: "任务报告", icon: "file-text" },
  { id: "wiki", label: "Wiki 文档", icon: "book-open" },
  { id: "team", label: "机器人与团队", icon: "users" },
  {
    id: "overview",
    label: "全部项目总览",
    icon: "grid-overview",
    separatorBefore: true,
  },
  { id: "settings", label: "设置与能力矩阵", icon: "settings" },
];

export interface MobileMorePopoverProps {
  open: boolean;
  onClose: () => void;
  activeItem?: MobileMoreItemId | null;
  hasProject: boolean;
  onSelectItem: (item: MobileMoreItemId) => void;
}

/**
 * Multica UI v2 移动端「更多」锚定浮层菜单（拦截底栏点击、绝不跳转空页）。
 */
export function MobileMorePopover({
  open,
  onClose,
  activeItem = null,
  hasProject,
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
        {MOBILE_MORE_ITEMS.map((item) => {
          const isActive = activeItem === item.id;
          return (
            <div key={item.id}>
              {item.separatorBefore ? (
                <div className="gs-mob-more-sep" role="separator" />
              ) : null}
              <button
                type="button"
                role="menuitem"
                data-testid={`mobile-more-item-${item.id}`}
                data-active={isActive ? "true" : "false"}
                onClick={() => {
                  void triggerHapticFeedback("selection");
                  onSelectItem(
                    !hasProject &&
                      (item.id === "reports" ||
                        item.id === "wiki" ||
                        item.id === "team")
                      ? "overview"
                      : item.id,
                  );
                  onClose();
                }}
                className="gs-mob-more-item"
              >
                <StudioIcon
                  name={item.icon}
                  size="sm"
                  className="shrink-0 text-[var(--muted-foreground,var(--gs-text-muted))]"
                />
                <span className="min-w-0 flex-1 truncate">{item.label}</span>
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}

import { useRef, useState, type MouseEvent as ReactMouseEvent, type ReactNode, type RefObject } from "react";
import { formatBackShortcut } from "../../../lib/platform-shortcuts";
import { useOptionalStudio } from "../../../lib/store";
import { IconActionButton } from "../../ui/IconActionButton";
import { Menu, type MenuItem } from "../../ui/Menu";
import { RightDockUtilityCluster } from "../../right-dock";
import { Col2RestoreTrigger } from "../shell/Col2DomainHost";
import "../../../styles/v3/pages.css";

const LEGACY_STUDIO_TOOL_TABS = new Set([
  "workflows",
  "member_templates",
  "studio",
  "users",
  "nodes",
  "board",
]);

export interface InlineMenuTriggerProps {
  ref: RefObject<HTMLButtonElement | null>;
  onClick: (ev: ReactMouseEvent<HTMLButtonElement>) => void;
  "aria-haspopup": "menu";
  "aria-expanded": boolean;
  open: boolean;
}

export interface InlineMenuProps {
  trigger: (props: InlineMenuTriggerProps) => ReactNode;
  items: ReadonlyArray<MenuItem>;
  align?: "start" | "end";
  ariaLabel?: string;
  testId?: string;
  minWidth?: number;
}

/**
 * Self-contained menu wrapper bridging controlled <Menu> without violating Rules of Hooks in lists.
 */
export function InlineMenu({
  trigger,
  items,
  align = "end",
  ariaLabel = "操作菜单",
  testId,
  minWidth,
}: InlineMenuProps) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement | null>(null);

  return (
    <>
      {trigger({
        ref: triggerRef,
        open,
        onClick: (ev) => {
          ev.stopPropagation();
          setOpen((v) => !v);
        },
        "aria-haspopup": "menu",
        "aria-expanded": open,
      })}
      <Menu
        open={open}
        onClose={() => setOpen(false)}
        anchorRef={triggerRef}
        ignoreOutsideRefs={[triggerRef]}
        align={align}
        ariaLabel={ariaLabel}
        testId={testId}
        minWidth={minWidth}
        items={items}
      />
    </>
  );
}

export interface PageHeaderProps {
  title: ReactNode;
  subtitle?: ReactNode;
  breadcrumbParent?: ReactNode;
  backLabel?: string;
  onBack?: () => void;
  badge?: ReactNode;
  actions?: ReactNode;
  tabs?: ReactNode;
  showRightDockTools?: boolean;
  testId?: string;
  className?: string;
}

/**
 * UI v3 统一 48px 单层页头（支持返回/面包屑/分段标签/右侧 L1 动作 + 可选工具簇）。
 */
export function PageHeader({
  title,
  subtitle,
  breadcrumbParent,
  backLabel,
  onBack,
  badge,
  actions,
  tabs,
  showRightDockTools = true,
  testId,
  className = "",
}: PageHeaderProps) {
  const studio = useOptionalStudio();
  const legacyBackTarget =
    !onBack &&
    studio?.navigationBackTarget &&
    LEGACY_STUDIO_TOOL_TABS.has(studio.activeTab)
      ? studio.navigationBackTarget
      : null;

  return (
    <header
      data-testid={testId}
      className={`gs-v3-page-header gs-v2-page-header gs-v5-col3-header shrink-0 ${className.includes("hidden") ? "" : "flex flex-col"} ${className}`.trim()}
    >
      <div className="gs-v3-page-header-row flex h-[48px] w-full items-center justify-between gap-2" data-v3-title-row="true">
        <div className="flex min-w-0 flex-1 items-center gap-2 overflow-hidden">
          <Col2RestoreTrigger slotMode="inline" className="hidden lg:inline-flex" />
          {onBack ? (
            <IconActionButton
              icon="arrow-left"
              label={backLabel ?? "返回"}
              onClick={onBack}
            />
          ) : legacyBackTarget && studio ? (
            <IconActionButton
              icon="arrow-left"
              label={`返回 ${legacyBackTarget.label}`}
              shortcut={formatBackShortcut()}
              testId="topbar-back-button"
              onClick={() => studio.goBackNavigation()}
            />
          ) : null}
          {breadcrumbParent ? (
            <>
              <span className="hidden sm:inline truncate max-w-[140px] text-[13px] font-normal text-[var(--muted-foreground,var(--gs-text-muted))]">
                {breadcrumbParent}
              </span>
              <span aria-hidden="true" className="hidden sm:inline shrink-0 text-[var(--faint-foreground,var(--gs-text-subtle))]">
                /
              </span>
            </>
          ) : null}
          <h1 className="truncate text-[14px] font-semibold leading-5 text-[var(--foreground,var(--gs-text-strong))]">
            {title}
          </h1>
          {badge}
          {subtitle ? (
            <span className="hidden xl:inline truncate text-[12px] leading-4 text-[var(--muted-foreground,var(--gs-text-muted))]">
              {subtitle}
            </span>
          ) : null}
          {tabs ? <div className="ml-2 flex min-w-0 items-center">{tabs}</div> : null}
        </div>
        {actions || showRightDockTools ? (
          <div className="flex shrink-0 items-center gap-1">
            {actions}
            {showRightDockTools ? <RightDockUtilityCluster showDivider={Boolean(actions)} /> : null}
          </div>
        ) : null}
      </div>
    </header>
  );
}

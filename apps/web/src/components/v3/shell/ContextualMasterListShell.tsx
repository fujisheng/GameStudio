import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react";
import { formatCol2ToggleShortcut } from "../../../lib/platform-shortcuts";
import { StudioIcon, type StudioIconName } from "../../icons";
import { IconActionButton } from "../../ui/IconActionButton";
import { StatusDot, type StatusDotTone } from "../../ui/StatusDot";

export interface ContextualMasterListAction {
  id: string;
  icon: StudioIconName;
  label: string;
  onClick: () => void;
  active?: boolean;
  disabled?: boolean;
  testId?: string;
}

export interface ContextualMasterListShellProps {
  /** Domain heading displayed in Slot 1 (14px/600). */
  title: string;
  /** Optional plain numeric count (rendered in muted tabular-nums, never a pill). */
  count?: number | string | null;
  /** 1-2 frameless 28x28 contextual icons before the [◧] collapse button. */
  headerActions?: ReadonlyArray<ContextualMasterListAction>;
  headerActionsExtra?: ReactNode;
  /** Collapse handler for Col 2 [◧] button. */
  onCollapse?: () => void;
  collapseTestId?: string;
  /** Search bar (Slot 2) state. */
  searchPlaceholder: string;
  searchValue: string;
  onSearchChange: (next: string) => void;
  searchInputTestId?: string;
  searchClearTestId?: string;
  /** Slot 3 borderless filter & sort row. */
  filterSlot?: ReactNode;
  sortSlot?: ReactNode;
  /** Optional slim sub-strip right under Slot 3 (e.g. Docs segment switcher). */
  subStripSlot?: ReactNode;
  subStripClassName?: string;
  /** Optional override classes for Slot 4 scrollable list container. */
  listClassName?: string;
  /** Slot 4 scrollable grouped list content. */
  children: ReactNode;
  testId?: string;
  ariaLabel?: string;
  className?: string;
}

/**
 * IssueStudio-style 4-slot Col 2 Contextual Master List Shell (--sidebar surface, .gs-hairline-r):
 * - Slot 1: 44px Header (title + plain count + 2-3 frameless 28x28 icons incl. [◧] collapse)
 * - Slot 2: 32px Recessed `/` Search Box (`/` focuses, `Esc` clears)
 * - Slot 3: 28px Borderless Filter & Sort Strip (.gs-hairline-b)
 * - Slot 4: Scrollable Grouped List (active row uses --surface-selected fill, zero borders, zero left bars)
 */
export function ContextualMasterListShell({
  title,
  count,
  headerActions = [],
  headerActionsExtra,
  onCollapse,
  collapseTestId = "sidebar-collapse-button",
  searchPlaceholder,
  searchValue,
  onSearchChange,
  searchInputTestId = "col2-search-input",
  searchClearTestId = "col2-search-clear",
  filterSlot,
  sortSlot,
  subStripSlot,
  subStripClassName = "",
  listClassName = "",
  children,
  testId,
  ariaLabel,
  className = "",
}: ContextualMasterListShellProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const isEditable = (el: EventTarget | null) => {
      const node = el as HTMLElement | null;
      if (!node) return false;
      return (
        node.tagName === "INPUT" ||
        node.tagName === "TEXTAREA" ||
        node.tagName === "SELECT" ||
        node.isContentEditable
      );
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.key === "/" &&
        !event.metaKey &&
        !event.ctrlKey &&
        !event.altKey &&
        !event.shiftKey &&
        !event.defaultPrevented &&
        !event.isComposing &&
        !isEditable(event.target) &&
        !document.querySelector('[role="dialog"], [role="alertdialog"]')
      ) {
        if (
          inputRef.current &&
          inputRef.current.isConnected &&
          !inputRef.current.disabled
        ) {
          event.preventDefault();
          inputRef.current.focus();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const handleSearchKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      if (searchValue) {
        onSearchChange("");
      }
      event.currentTarget.blur();
    }
  };

  const hasFilterRow = Boolean(filterSlot || sortSlot);

  return (
    <div
      data-testid={testId ?? "contextual-master-list-shell"}
      aria-label={ariaLabel ?? title}
      className={`gs-v5-master-shell flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden ${className}`.trim()}
    >
      {/* Slot 1: 44px Header */}
      <div className="gs-v5-master-header flex h-[44px] shrink-0 items-center justify-between gap-1.5 pl-3.5 pr-2">
        <div className="flex min-w-0 items-baseline gap-1.5">
          <h2 className="truncate text-[14px] font-semibold leading-5 text-[var(--foreground)]">
            {title}
          </h2>
          {count !== undefined && count !== null && count !== "" ? (
            <span className="shrink-0 font-mono text-[12px] font-normal tabular-nums text-[var(--faint-foreground)]">
              {count}
            </span>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-0.5">
          {headerActions.map((action) => (
            <IconActionButton
              key={action.id}
              icon={action.icon}
              label={action.label}
              testId={action.testId}
              active={action.active}
              disabled={action.disabled}
              tooltipPlacement="bottom"
              onClick={action.onClick}
            />
          ))}
          {headerActionsExtra}
          {onCollapse ? (
            <IconActionButton
              icon="panel-left-close"
              label="收起列表栏"
              tooltip="收起列表栏"
              shortcut={formatCol2ToggleShortcut()}
              testId={collapseTestId}
              data-col2-collapse="true"
              tooltipPlacement="bottom"
              onClick={onCollapse}
            />
          ) : null}
        </div>
      </div>

      {/* Slot 2: 32px Recessed `/` Search Box */}
      <div className="shrink-0 px-3 pb-2">
        <div className="gs-v5-master-search relative flex h-[32px] items-center rounded-[8px] px-2.5">
          <StudioIcon
            name="search"
            size="sm"
            className="mr-2 shrink-0 text-[var(--muted-foreground)]"
          />
          <input
            ref={inputRef}
            type="text"
            data-testid={searchInputTestId}
            data-col2-search-input="true"
            aria-label={searchPlaceholder}
            placeholder={searchPlaceholder}
            value={searchValue}
            onChange={(ev) => onSearchChange(ev.target.value)}
            onKeyDown={handleSearchKeyDown}
            className="min-w-0 flex-1 border-0 bg-transparent text-[12px] leading-4 text-[var(--foreground)] outline-none placeholder:text-[var(--muted-foreground)]"
          />
          {searchValue ? (
            <button
              type="button"
              data-testid={searchClearTestId}
              aria-label="清空搜索"
              onClick={() => {
                onSearchChange("");
                inputRef.current?.focus();
              }}
              className="ml-1 inline-flex h-[20px] w-[20px] shrink-0 items-center justify-center rounded-[4px] text-[var(--faint-foreground)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]"
            >
              <StudioIcon name="close" size="xs" />
            </button>
          ) : (
            <kbd
              aria-hidden="true"
              className="ml-1 inline-flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-[4px] bg-[var(--surface-hover)] font-mono text-[11px] leading-none text-[var(--muted-foreground)]"
            >
              /
            </kbd>
          )}
        </div>
      </div>

      {/* Slot 3: 28px Borderless Filter & Sort Strip */}
      {hasFilterRow ? (
        <div className="gs-v5-master-filter-row flex h-[28px] shrink-0 items-center justify-between gap-2 px-3 pb-1.5 gs-hairline-b">
          <div className="flex min-w-0 items-center gap-1">{filterSlot}</div>
          <div className="flex shrink-0 items-center gap-1">{sortSlot}</div>
        </div>
      ) : (
        <div className="shrink-0 gs-hairline-b" />
      )}

      {subStripSlot ? (
        <div className={`shrink-0 px-2.5 gs-hairline-b ${subStripClassName || "py-1.5"}`}>{subStripSlot}</div>
      ) : null}

      {/* Slot 4: Scrollable Grouped List */}
      <div className={`gs-v2-sb-scroll flex min-h-0 flex-1 flex-col overflow-y-auto overflow-x-hidden px-2 ${listClassName || "gap-2 py-2"}`}>
        {children}
      </div>
    </div>
  );
}

export interface MasterListGroupProps {
  label: string;
  count?: number | string;
  dotTone?: StatusDotTone;
  defaultOpen?: boolean;
  open?: boolean;
  onToggle?: (nextOpen: boolean) => void;
  action?: ReactNode;
  testId?: string;
  toggleTestId?: string;
  children: ReactNode;
}

export function MasterListGroup({
  label,
  count,
  dotTone,
  defaultOpen = true,
  open: controlledOpen,
  onToggle,
  action,
  testId,
  toggleTestId,
  children,
}: MasterListGroupProps) {
  const [internalOpen, setInternalOpen] = useState(defaultOpen);
  const isOpen = controlledOpen ?? internalOpen;

  const handleToggle = () => {
    const next = !isOpen;
    if (controlledOpen === undefined) {
      setInternalOpen(next);
    }
    onToggle?.(next);
  };

  return (
    <section data-testid={testId} className="flex flex-col gap-0.5">
      <div className="gs-v5-master-group-head flex h-[28px] items-center justify-between gap-1 px-1.5">
        <button
          type="button"
          data-testid={toggleTestId}
          aria-expanded={isOpen}
          onClick={handleToggle}
          className="inline-flex min-w-0 flex-1 items-center gap-1.5 border-0 bg-transparent text-left text-[12px] font-medium text-[var(--muted-foreground)] transition-colors hover:text-[var(--foreground)]"
        >
          <StudioIcon
            name={isOpen ? "chevron-down" : "chevron-right"}
            size="xs"
            className="shrink-0 text-[var(--faint-foreground)]"
          />
          {dotTone ? <StatusDot tone={dotTone} size={6} /> : null}
          <span className="truncate">{label}</span>
          {count !== undefined ? (
            <span className="shrink-0 font-mono text-[11px] font-normal tabular-nums text-[var(--faint-foreground)]">
              {count}
            </span>
          ) : null}
        </button>
        {action ? <div className="flex shrink-0 items-center">{action}</div> : null}
      </div>
      {isOpen ? <div className="flex flex-col gap-0.5">{children}</div> : null}
    </section>
  );
}

export interface MasterListRowProps {
  active?: boolean;
  unread?: boolean;
  onClick?: () => void;
  leading?: ReactNode;
  trailing?: ReactNode;
  title: ReactNode;
  meta?: ReactNode;
  testId?: string;
  ariaCurrent?: "page" | "true";
  className?: string;
}

export function MasterListRow({
  active = false,
  unread,
  onClick,
  leading,
  trailing,
  title,
  meta,
  testId,
  ariaCurrent,
  className = "",
}: MasterListRowProps) {
  return (
    <button
      type="button"
      data-testid={testId}
      data-active={active ? "true" : "false"}
      data-unread={unread === undefined ? undefined : unread ? "true" : "false"}
      aria-current={active ? ariaCurrent ?? "page" : undefined}
      onClick={onClick}
      className={`gs-v5-master-row flex w-full items-start gap-2 rounded-[8px] px-2.5 py-2 text-left transition-colors ${className}`.trim()}
    >
      {leading ? (
        <span className="mt-[1px] flex shrink-0 items-center justify-center">
          {leading}
        </span>
      ) : null}
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13px] leading-[18px]">
          {title}
        </span>
        {meta ? (
          typeof meta === "string" ? (
            <span className="mt-0.5 block truncate text-[11px] leading-[15px] text-[var(--faint-foreground)]">
              {meta}
            </span>
          ) : (
            <span className="mt-0.5 flex min-w-0 items-center gap-1.5 overflow-hidden text-[11px] leading-[15px] text-[var(--faint-foreground)] [&>*]:min-w-0 [&>*]:truncate">
              {meta}
            </span>
          )
        ) : null}
      </span>
      {trailing ? (
        <span className="ml-1 flex shrink-0 items-center gap-1 self-center">
          {trailing}
        </span>
      ) : null}
    </button>
  );
}

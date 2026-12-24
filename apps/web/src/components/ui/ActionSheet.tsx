import type { ReactNode } from "react";
import { StudioIcon } from "../icons";
import type { MenuItem } from "./Menu";
import { Sheet } from "./Sheet";

/**
 * UI v3 移动端 ActionSheet：与桌面 `Menu` 共用 `MenuItem[]`，以底部 Sheet 呈现，
 * 末尾固定「取消」行；返回键 / Esc / 遮罩均可关闭。
 */
export interface ActionSheetProps {
  open: boolean;
  onClose: () => void;
  items: ReadonlyArray<MenuItem>;
  title?: ReactNode;
  description?: ReactNode;
  cancelLabel?: string;
  testId?: string;
}

export function ActionSheet({
  open,
  onClose,
  items,
  title,
  description,
  cancelLabel = "取消",
  testId,
}: ActionSheetProps) {
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={title}
      ariaLabel={typeof title === "string" ? title : "操作"}
      description={description}
      testId={testId}
      hideCloseButton
      bodyClassName="px-2 pb-2"
    >
      <div role="menu" aria-label={typeof title === "string" ? title : "操作"} className="flex flex-col">
        {items.map((item) => (
          <div key={item.id}>
            {item.dividerBefore ? (
              <div role="separator" className="mx-2 my-1 h-px bg-[var(--gs-border)]" />
            ) : null}
            <button
              type="button"
              role="menuitem"
              aria-disabled={item.disabled ? true : undefined}
              data-testid={item.testId}
              data-tone={item.tone ?? "default"}
              onClick={() => {
                if (item.disabled) return;
                item.onSelect();
                onClose();
              }}
              className={`flex h-11 w-full min-w-0 items-center gap-3 rounded-lg px-3 text-left text-[14px] outline-none active:bg-[var(--gs-surface-hover)] focus-visible:bg-[var(--gs-surface-hover)] ${
                item.disabled
                  ? "cursor-not-allowed text-[var(--gs-text-subtle)]"
                  : item.tone === "danger"
                    ? "text-[var(--gs-danger)]"
                    : "text-[var(--gs-text)]"
              }`}
            >
              {item.icon ? <StudioIcon name={item.icon} size="sm" aria-hidden /> : null}
              <span className="min-w-0 flex-1 truncate">{item.label}</span>
              {item.description ? (
                <span className="max-w-[45%] shrink-0 truncate text-[12px] text-[var(--gs-text-muted)]">
                  {item.description}
                </span>
              ) : null}
            </button>
          </div>
        ))}
      </div>
      <div className="mt-2 border-t border-[var(--gs-border)] pt-2">
        <button
          type="button"
          onClick={onClose}
          className="flex h-11 w-full items-center justify-center rounded-lg text-[14px] font-medium text-[var(--gs-text-secondary)] outline-none active:bg-[var(--gs-surface-hover)] focus-visible:bg-[var(--gs-surface-hover)]"
        >
          {cancelLabel}
        </button>
      </div>
    </Sheet>
  );
}

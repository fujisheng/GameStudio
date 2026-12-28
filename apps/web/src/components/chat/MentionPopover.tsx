import type { RefObject } from "react";
import type { StructuredMention } from "@gamestudio/protocol";
import type { MentionAutocompleteController } from "../../lib/mentions/use-mention-autocomplete";
import { ComposerPopoverAnchor } from "./ComposerPopoverAnchor";

export interface InlineMentionTokenProps {
  mention: StructuredMention;
  text: string;
  onClick?: (mention: StructuredMention) => void;
}

/**
 * Quiet Editorial 行内 `@` 提及标记：零彩色药丸堆叠、零左彩条、低噪柔底语义高亮。
 */
export function InlineMentionToken({
  mention,
  text,
  onClick,
}: InlineMentionTokenProps) {
  const interactive = Boolean(onClick) && mention.kind !== "all";
  const baseClass =
    "gs-comm-mention inline rounded-[4px] border-0 bg-[var(--brand-soft,var(--gs-accent-soft))] px-1 py-0 text-inherit font-medium leading-inherit";

  if (interactive) {
    return (
      <button
        type="button"
        data-mention-token="true"
        data-mention-kind={mention.kind}
        data-mention-id={mention.id}
        data-mention-label={mention.displayLabel}
        title={mention.displayLabel || text}
        onClick={(e) => {
          e.stopPropagation();
          onClick?.(mention);
        }}
        className={`${baseClass} cursor-pointer transition-opacity hover:opacity-85 hover:underline focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[var(--brand)]`}
      >
        {text}
      </button>
    );
  }

  return (
    <span
      data-mention-token="true"
      data-mention-kind={mention.kind}
      data-mention-id={mention.id}
      data-mention-label={mention.displayLabel}
      title={mention.displayLabel || text}
      className={baseClass}
    >
      {text}
    </span>
  );
}

export interface MentionPopoverProps {
  controller: MentionAutocompleteController;
  anchorRef: RefObject<HTMLElement | null>;
  testId?: string;
  ariaLabel?: string;
  maxHeight?: number;
  /** 置于批注浮卡等受选区监听保护的宿主内时设为 true，避免误关闭草稿框 */
  insideAnnotationUi?: boolean;
}

/**
 * 共享光标感知 `@` 提及自动补全浮层（Quiet Editorial 风格，Portal 锚定，零毛玻璃）。
 */
export function MentionPopover({
  controller,
  anchorRef,
  testId = "mention-autocomplete",
  ariaLabel = "@ 提及建议",
  maxHeight = 196,
  insideAnnotationUi = false,
}: MentionPopoverProps) {
  const listNode = (
    <div
      data-annotation-ui={insideAnnotationUi ? "true" : undefined}
      onMouseDown={(e) => e.stopPropagation()}
      className="space-y-0.5"
    >
      {controller.candidates.map((candidate, idx) => {
        const active = idx === controller.activeIndex;
        return (
          <button
            key={candidate.key}
            type="button"
            role="option"
            aria-selected={active}
            data-testid={`mention-opt-${candidate.key}`}
            onMouseEnter={() => controller.setActiveIndex(idx)}
            onMouseDown={(e) => {
              // 防止点击候选项抢走 textarea 焦点，保障批注草稿框不意外失焦关闭
              e.preventDefault();
            }}
            onClick={() => controller.selectCandidate(candidate)}
            className={`flex w-full items-center justify-between gap-2 rounded-[6px] border-0 px-2.5 py-1.5 text-left text-[12px] transition-colors ${
              active
                ? "bg-[var(--surface-selected,var(--gs-surface-hover))] text-[var(--foreground,var(--gs-text-strong))]"
                : "bg-transparent text-[var(--foreground,var(--gs-text))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
            }`}
          >
            <span className="shrink-0 font-mono font-medium text-[var(--brand,var(--gs-accent-text))]">
              {candidate.handle}
            </span>
            <span className="truncate text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
              {candidate.meta}
            </span>
          </button>
        );
      })}
    </div>
  );

  return (
    <ComposerPopoverAnchor
      open={controller.isOpen}
      anchorRef={anchorRef}
      onClose={controller.dismiss}
      align="stretch"
      role="listbox"
      ariaLabel={ariaLabel}
      testId={testId}
      maxHeight={maxHeight}
      className="!border-0 gs-ring-hairline-menu bg-[var(--surface-raised,var(--gs-surface-elevated))]"
    >
      {listNode}
    </ComposerPopoverAnchor>
  );
}

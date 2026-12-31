import { useEffect, useState } from "react";
import type { TaskExceptionState, TaskLifecycleStage, WorkItem } from "@gamestudio/protocol";
import { formatWorkItemKey } from "../../../lib/v3/key-tasks";
import { PriorityMicroText } from "../../board/WorkItemCard";
import { RightDockUtilityCluster } from "../../right-dock";
import { StudioIcon } from "../../icons";
import { Button } from "../../ui/Button";
import { IconActionButton } from "../../ui/IconActionButton";
import { Menu, type MenuItem } from "../../ui/Menu";
import { TaskStatusRingIcon } from "../shared/TaskStatusRingIcon";

const ITEM_TYPE_LABELS: Readonly<Record<string, string>> = {
  milestone: "里程碑",
  task: "任务",
  bug: "缺陷",
  subtask: "子任务",
  epic: "史诗",
  feature: "特性",
  design: "策划",
  art: "美术",
  qa: "验收",
  decision: "决策",
  ops: "运维",
  auto: "自动化",
};

export interface TaskDetailHeroHeaderProps {
  projectName: string;
  showProjectContext: boolean;
  item: WorkItem | null;
  lifecycleStage?: TaskLifecycleStage | null;
  exceptionState?: TaskExceptionState | null;
  progress?: number | null;
  hideBackToBoard: boolean;
  backLabel: string;
  backTestId: string;
  onBackToBoard: () => void;
  isExecutingPulse: boolean;
  isReviewing: boolean;
  hasSummaryEntry: boolean;
  onOpenSummary: () => void;
  onRequestChanges: () => void;
  primaryActionLabel: string;
  onPrimaryAction: () => void;
  demotePrimaryCta: boolean;
  busy: boolean;
  isBookmarked: boolean;
  onToggleBookmark: () => void;
  copiedLink: boolean;
  onCopyLink: () => void;
  moreMenuOpen: boolean;
  onToggleMoreMenu: () => void;
  onCloseMoreMenu: () => void;
  moreMenuItems: MenuItem[];
  moreBtnRef: React.RefObject<HTMLButtonElement | null>;
  showPropsToggle: boolean;
  propsOpen: boolean;
  onToggleProps: () => void;
}

/**
 * 紧凑 48px 顶部栏：仅承载面包屑、单一清晰主动作条与工具簇（空白区域保留拖拽）。
 */
export function TaskDetailHeroHeader({
  projectName,
  showProjectContext,
  item,
  lifecycleStage,
  exceptionState,
  progress,
  hideBackToBoard,
  backLabel,
  backTestId,
  onBackToBoard,
  isExecutingPulse: _isExecutingPulse,
  isReviewing,
  hasSummaryEntry,
  onOpenSummary,
  onRequestChanges,
  primaryActionLabel,
  onPrimaryAction,
  demotePrimaryCta,
  busy,
  isBookmarked,
  onToggleBookmark,
  copiedLink,
  onCopyLink,
  moreMenuOpen,
  onToggleMoreMenu,
  onCloseMoreMenu,
  moreMenuItems,
  moreBtnRef,
  showPropsToggle,
  propsOpen,
  onToggleProps,
}: TaskDetailHeroHeaderProps) {
  const ringStatus =
    exceptionState === "blocked" || exceptionState === "failed"
      ? "blocked"
      : exceptionState === "canceled"
        ? "cancelled"
        : item?.status ?? "backlog";
  const ringProgress = progress ?? item?.effectiveProgress ?? item?.progressPct ?? 0;

  return (
    <header
      data-testid="work-detail-header"
      data-v2-page-header="true"
      className="gs-v2-page-header gs-v5-col3-header flex h-[48px] shrink-0 items-center justify-between gap-1.5 sm:gap-2 px-2.5 sm:px-4"
    >
      <div className="flex min-w-0 flex-1 items-center gap-1.5 sm:gap-2 overflow-hidden">
        {!hideBackToBoard ? (
          <>
            <button
              type="button"
              data-testid={backTestId}
              onClick={onBackToBoard}
              className="inline-flex h-[28px] shrink-0 items-center gap-1 rounded-[6px] border-0 bg-transparent px-1.5 sm:px-2 text-[12px] font-medium text-[var(--muted-foreground,var(--gs-text-muted))] transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text-strong))]"
            >
              <StudioIcon name="arrow-left" size="xs" strokeWidth={1.6} aria-hidden />
              <span>{backLabel}</span>
            </button>
            <span aria-hidden="true" className="hidden sm:inline-flex gs-header-utility-divider" />
          </>
        ) : null}
        <TaskStatusRingIcon
          status={ringStatus}
          lifecycleStage={lifecycleStage ?? item?.lifecycleStage}
          progress={ringProgress}
          size={14}
        />
        {showProjectContext ? (
          <>
            <span
              data-testid="work-detail-project-context"
              title={projectName}
              className="hidden sm:inline max-w-[120px] shrink-0 truncate text-[12px] font-medium text-[var(--muted-foreground,var(--gs-text-muted))]"
            >
              {projectName}
            </span>
            <span aria-hidden="true" className="hidden sm:inline shrink-0 text-[var(--faint-foreground,var(--gs-text-subtle))]">
              /
            </span>
          </>
        ) : null}
        <span className="shrink-0 font-mono text-[13px] tabular-nums text-[var(--muted-foreground,var(--gs-text-muted))]">
          {item ? formatWorkItemKey(item) : "—"}
        </span>
      </div>

      <div className="flex shrink-0 items-center gap-1">
        {isReviewing && hasSummaryEntry ? (
          <span className="hidden shrink-0 md:inline-flex">
            <Button
              variant="ghost"
              size="sm"
              testId="work-detail-header-summary-btn"
              onClick={onOpenSummary}
            >
              汇总验收
            </Button>
          </span>
        ) : null}
        {isReviewing ? (
          <span className="hidden shrink-0 sm:inline-flex">
            <Button
              variant="ghost"
              size="sm"
              disabled={busy || !item}
              testId="work-detail-request-changes-btn"
              onClick={onRequestChanges}
            >
              退回修改
            </Button>
          </span>
        ) : null}
        <Button
          variant={demotePrimaryCta ? "secondary" : "primary"}
          size="md"
          testId="work-detail-primary-action-btn"
          disabled={busy || !item}
          className={
            demotePrimaryCta
              ? "!border-0 !shadow-none px-2 sm:px-2.5 bg-[var(--surface-selected,var(--gs-surface-hover))] text-[var(--foreground,var(--gs-text-strong))]"
              : "px-2 sm:px-2.5"
          }
          onClick={onPrimaryAction}
        >
          {primaryActionLabel}
        </Button>

        <div className="hidden sm:inline-flex items-center gap-0.5">
          <IconActionButton
            icon="bookmark"
            label={isBookmarked ? "取消收藏" : "收藏工作项"}
            tooltip={isBookmarked ? "取消收藏" : "收藏工作项"}
            testId="work-detail-bookmark-btn"
            active={isBookmarked}
            onClick={onToggleBookmark}
          />
          <IconActionButton
            icon={copiedLink ? "check" : "link"}
            label={copiedLink ? "已复制链接" : "复制分享链接"}
            tooltip={copiedLink ? "已复制链接" : "复制分享链接"}
            testId="work-detail-share-btn"
            active={copiedLink}
            onClick={onCopyLink}
          />
        </div>

        {showPropsToggle ? (
          <IconActionButton
            icon="sliders"
            label={propsOpen ? "收起任务属性" : "展开任务属性"}
            tooltip={propsOpen ? "收起任务属性" : "任务属性"}
            testId="work-detail-mobile-props-toggle"
            active={propsOpen}
            onClick={onToggleProps}
          />
        ) : null}

        <IconActionButton
          ref={moreBtnRef}
          icon="more-horizontal"
          label="更多操作"
          tooltip="更多操作"
          testId="work-detail-more-btn"
          active={moreMenuOpen}
          aria-haspopup="menu"
          aria-expanded={moreMenuOpen}
          onClick={onToggleMoreMenu}
        />
        <Menu
          open={moreMenuOpen}
          items={moreMenuItems}
          onClose={onCloseMoreMenu}
          anchorRef={moreBtnRef}
          ignoreOutsideRefs={[moreBtnRef]}
          align="end"
          minWidth={184}
          ariaLabel="工作项操作菜单"
          testId="work-detail-more-menu"
        />
        <div className="hidden lg:inline-flex items-center">
          <RightDockUtilityCluster showDivider className="ml-0.5" />
        </div>
      </div>
    </header>
  );
}

export interface TaskDetailHeroTitleProps {
  item: WorkItem;
  assigneeLabel: string;
  updatedAtLabel: string;
  isReviewing: boolean;
  reviewSubmitterName?: string | null;
  reviewSubmittedAtLabel?: string | null;
  onSaveTitle: (nextTitle: string) => Promise<void> | void;
  disabled?: boolean;
}

/**
 * 叙事主干大标题（22px）+ 克制的单行元数据锚点。
 */
export function TaskDetailHeroTitle({
  item,
  assigneeLabel,
  updatedAtLabel,
  isReviewing,
  reviewSubmitterName,
  reviewSubmittedAtLabel,
  onSaveTitle,
  disabled = false,
}: TaskDetailHeroTitleProps) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(item.title);

  useEffect(() => {
    setDraft(item.title);
    setEditing(false);
  }, [item.id, item.title]);

  const commit = async () => {
    const trimmed = draft.trim();
    setEditing(false);
    if (!trimmed || trimmed === item.title) {
      setDraft(item.title);
      return;
    }
    await onSaveTitle(trimmed);
  };

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px] text-[var(--muted-foreground,var(--gs-text-muted))]">
        <PriorityMicroText priority={item.priority} />
        <span className="font-mono tabular-nums">{formatWorkItemKey(item)}</span>
        <span aria-hidden="true" className="opacity-50">·</span>
        <span>{ITEM_TYPE_LABELS[item.itemType] ?? item.itemType}</span>
        {item.phaseName ? (
          <>
            <span aria-hidden="true" className="opacity-50">·</span>
            <span>{item.phaseName}</span>
          </>
        ) : null}
        <span aria-hidden="true" className="opacity-50">·</span>
        <span className="truncate">{assigneeLabel}</span>
        <span aria-hidden="true" className="opacity-50">·</span>
        <span className="tabular-nums">更新于 {updatedAtLabel}</span>
        {isReviewing && reviewSubmitterName ? (
          <>
            <span aria-hidden="true" className="opacity-50">·</span>
            <span className="text-[var(--info,var(--gs-info))]">
              待审阅（{reviewSubmitterName}
              {reviewSubmittedAtLabel ? ` · ${reviewSubmittedAtLabel}` : ""}）
            </span>
          </>
        ) : null}
      </div>

      {editing ? (
        <input
          type="text"
          autoFocus
          value={draft}
          aria-label="编辑任务标题"
          data-testid="work-detail-hero-title-input"
          onChange={(e) => setDraft(e.target.value)}
          onBlur={() => void commit()}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              void commit();
            } else if (e.key === "Escape") {
              setDraft(item.title);
              setEditing(false);
            }
          }}
          className="w-full rounded-[8px] border border-[var(--input-border,var(--gs-border))] bg-[var(--surface,var(--gs-surface))] px-2.5 py-1 text-[22px] font-semibold leading-[30px] text-[var(--foreground,var(--gs-text-strong))] outline-none"
        />
      ) : (
        <h1
          data-testid="work-detail-hero-title"
          title={disabled ? undefined : "点击编辑标题"}
          onClick={() => {
            if (!disabled) setEditing(true);
          }}
          className={`m-0 text-[22px] font-semibold leading-[30px] tracking-[-0.015em] text-[var(--foreground,var(--gs-text-strong))] break-words ${
            disabled ? "" : "cursor-text rounded-[6px] -mx-1.5 px-1.5 transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
          }`}
        >
          {item.title}
        </h1>
      )}
    </div>
  );
}

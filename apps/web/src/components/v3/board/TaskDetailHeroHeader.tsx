import { useEffect, useState } from "react";
import {
  TASK_ARCHETYPE_LABELS,
  type TaskArchetype,
  type TaskExceptionState,
  type TaskLifecycleStage,
  type WorkItem,
} from "@gamestudio/protocol";
import { formatWorkItemKey } from "../../../lib/v3/key-tasks";
import { RightDockUtilityCluster } from "../../right-dock";
import { StudioIcon } from "../../icons";
import { Button } from "../../ui/Button";
import { IconActionButton } from "../../ui/IconActionButton";
import { Menu, type MenuItem } from "../../ui/Menu";
import { TaskStatusRingIcon } from "../shared/TaskStatusRingIcon";

export interface TaskDetailHeroHeaderProps {
  projectName: string;
  showProjectContext?: boolean;
  item: WorkItem | null;
  parentItem?: Pick<WorkItem, "id" | "number" | "title"> | null;
  onSelectParentItem?: (parentId: string) => void;
  taskArchetype?: TaskArchetype | null;
  lifecycleStage?: TaskLifecycleStage | null;
  exceptionState?: TaskExceptionState | null;
  progress?: number | null;
  hideBackToBoard: boolean;
  backLabel: string;
  backTestId: string;
  onBackToBoard: () => void;
  isReviewing: boolean;
  hasSummaryEntry: boolean;
  onOpenSummary: () => void;
  onRequestChanges: () => void;
  primaryActionLabel: string;
  onPrimaryAction: () => void;
  demotePrimaryCta: boolean;
  busy: boolean;
  moreMenuOpen: boolean;
  onToggleMoreMenu: () => void;
  onCloseMoreMenu: () => void;
  moreMenuItems: MenuItem[];
  moreBtnRef: React.RefObject<HTMLButtonElement | null>;
}

/**
 * 极简 48px 顶部栏：
 * - 左侧：项目名 › [父任务 ›] WI-xxx + 轻量任务类型标签（轻量单点型隐藏）
 * - 右侧：最多 1 枚清晰主 CTA + 可选汇总验收/退回修改 + ⋯ 菜单 + [◫] 辅助面板开关
 */
export function TaskDetailHeroHeader({
  projectName,
  showProjectContext: _showProjectContext,
  item,
  parentItem,
  onSelectParentItem,
  taskArchetype,
  lifecycleStage,
  exceptionState,
  progress,
  hideBackToBoard,
  backLabel,
  backTestId,
  onBackToBoard,
  isReviewing,
  hasSummaryEntry,
  onOpenSummary,
  onRequestChanges,
  primaryActionLabel,
  onPrimaryAction,
  demotePrimaryCta,
  busy,
  moreMenuOpen,
  onToggleMoreMenu,
  onCloseMoreMenu,
  moreMenuItems,
  moreBtnRef,
}: TaskDetailHeroHeaderProps) {
  const ringStatus =
    exceptionState === "blocked" || exceptionState === "failed"
      ? "blocked"
      : exceptionState === "canceled"
        ? "cancelled"
        : item?.status ?? "backlog";
  const ringProgress = progress ?? item?.effectiveProgress ?? item?.progressPct ?? 0;
  const archetypeLabel =
    taskArchetype && taskArchetype !== "lightweight"
      ? TASK_ARCHETYPE_LABELS[taskArchetype]
      : null;

  return (
    <header
      data-testid="work-detail-header"
      data-v2-page-header="true"
      className="gs-v2-page-header gs-v5-col3-header flex h-[48px] shrink-0 items-center justify-between gap-1.5 sm:gap-2 px-2.5 sm:px-4"
    >
      <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden">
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

        <span
          data-testid="work-detail-project-context"
          title={projectName}
          className="hidden sm:inline max-w-[140px] shrink-0 truncate text-[12px] font-medium text-[var(--muted-foreground,var(--gs-text-muted))]"
        >
          {projectName}
        </span>
        <span aria-hidden="true" className="hidden sm:inline shrink-0 text-[var(--faint-foreground,var(--gs-text-subtle))]">
          ›
        </span>

        {parentItem ? (
          <>
            <button
              type="button"
              data-testid="work-detail-parent-crumb"
              title={parentItem.title}
              onClick={() => onSelectParentItem?.(parentItem.id)}
              className="hidden md:inline-flex h-[24px] shrink-0 items-center rounded-[5px] border-0 bg-transparent px-1 font-mono text-[12px] tabular-nums text-[var(--muted-foreground,var(--gs-text-muted))] transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text-strong))]"
            >
              {formatWorkItemKey(parentItem)}
            </button>
            <span aria-hidden="true" className="hidden md:inline shrink-0 text-[var(--faint-foreground,var(--gs-text-subtle))]">
              ›
            </span>
          </>
        ) : null}

        <span className="shrink-0 font-mono text-[13px] tabular-nums text-[var(--foreground,var(--gs-text))]">
          {item ? formatWorkItemKey(item) : "—"}
        </span>

        {archetypeLabel ? (
          <span
            data-testid="work-detail-header-archetype"
            className="hidden sm:inline-flex shrink-0 items-center rounded-[4px] bg-[var(--muted-fill,var(--gs-surface-subtle))] px-1.5 py-0.5 text-[11px] font-medium text-[var(--muted-foreground,var(--gs-text-secondary))]"
          >
            {archetypeLabel}
          </span>
        ) : null}
      </div>

      <div className="flex shrink-0 items-center gap-1">
        {hasSummaryEntry ? (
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
  onSaveTitle: (nextTitle: string) => Promise<void> | void;
  disabled?: boolean;
}

/**
 * 叙事主干大标题（22px 行内可编辑），独立容器承载，与无框属性行物理分离。
 */
export function TaskDetailHeroTitle({
  item,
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
    <div className="min-w-0">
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

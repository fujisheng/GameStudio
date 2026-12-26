import { useMemo, useState } from "react";
import type { WorkItem } from "@gamestudio/protocol";
import { useOptionalStudio } from "../../../../lib/store";
import { useOptionalWorkspaceV3 } from "../../../../lib/v3/workspace-context";
import type { BoardView } from "../../../../lib/v3/workspace-state";
import {
  requestBoardCreateWorkItem,
  useProjectOverviewData,
} from "../../../../lib/v3/use-project-overview-data";
import { StudioIcon, type StudioIconName } from "../../../icons";
import { FilterTrigger } from "../../../ui/FilterTrigger";
import {
  ContextualMasterListShell,
  MasterListGroup,
  MasterListRow,
} from "../ContextualMasterListShell";
import type { WorkCol2PanelProps } from "./types";

const BOARD_VIEW_OPTIONS: ReadonlyArray<{
  view: BoardView;
  label: string;
  icon: StudioIconName;
}> = [
  { view: "overview", label: "概览", icon: "grid-overview" },
  { view: "kanban", label: "看板", icon: "kanban" },
  { view: "list", label: "列表", icon: "table" },
  { view: "gantt", label: "甘特", icon: "gantt-chart" },
  { view: "dependency", label: "依赖", icon: "network" },
];

type WorkStatusGroupKey = "in_progress" | "needs_you" | "planned" | "blocked" | "done";

const STATUS_GROUP_META: ReadonlyArray<{
  key: WorkStatusGroupKey;
  label: string;
  dotTone: "accent" | "warning" | "neutral" | "danger" | "success";
  defaultOpen: boolean;
}> = [
  { key: "in_progress", label: "进行中", dotTone: "accent", defaultOpen: true },
  { key: "needs_you", label: "待验收", dotTone: "warning", defaultOpen: true },
  { key: "planned", label: "待办", dotTone: "neutral", defaultOpen: true },
  { key: "blocked", label: "阻塞", dotTone: "danger", defaultOpen: true },
  { key: "done", label: "已完成", dotTone: "success", defaultOpen: false },
];

function mapWorkItemStatus(status: string): WorkStatusGroupKey {
  if (status === "in_progress") return "in_progress";
  if (status === "needs_you" || status === "review" || status === "waiting_review") {
    return "needs_you";
  }
  if (status === "blocked") return "blocked";
  if (status === "done" || status === "completed" || status === "canceled") return "done";
  return "planned";
}

function formatPriorityLabel(priority?: string | null): string {
  const raw = (priority ?? "p2").toUpperCase();
  return /^P[0-3]$/.test(raw) ? raw : "P2";
}

/**
 * Wave 2 T2 slot: Work Col 2 panel (board view quick switch + status-grouped work items).
 * Clicking a row selects `selectedWorkItemId` for Col 3 without disturbing Col 4 RightDock (C3).
 */
export function WorkCol2Panel({ projectId, onCollapse }: WorkCol2PanelProps) {
  const studio = useOptionalStudio();
  const v3 = useOptionalWorkspaceV3();
  const overview = useProjectOverviewData(projectId ?? "", { includeSecondary: false });
  const [query, setQuery] = useState("");
  const [sortBy, setSortBy] = useState<"updated" | "priority">("updated");

  const activeItems = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = (overview.workItems ?? []).filter((item: WorkItem) => {
      if (!q) return true;
      return `${item.title} #${item.number ?? ""}`.toLowerCase().includes(q);
    });
    if (sortBy === "priority") {
      return [...list].sort((a, b) =>
        (a.priority ?? "p9").localeCompare(b.priority ?? "p9"),
      );
    }
    return [...list].sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
  }, [overview.workItems, query, sortBy]);

  const grouped = useMemo(() => {
    const buckets: Record<WorkStatusGroupKey, WorkItem[]> = {
      in_progress: [],
      needs_you: [],
      planned: [],
      blocked: [],
      done: [],
    };
    for (const item of activeItems) {
      buckets[mapWorkItemStatus(item.status)].push(item);
    }
    return buckets;
  }, [activeItems]);

  const boardView = v3?.boardView ?? "overview";
  const selectedWorkItemId = v3?.selectedWorkItemId ?? null;

  const handleSelectBoardView = (nextView: BoardView) => {
    if (!projectId) return;
    if (v3?.enterProjectBoard) {
      v3.enterProjectBoard(projectId, { view: nextView, navigationMode: "peer" });
    } else {
      studio?.openProjectView(projectId, "overview", { navigationMode: "peer" });
    }
  };

  return (
    <ContextualMasterListShell
      testId="col2-work-panel"
      title="工作项"
      count={activeItems.length}
      onCollapse={onCollapse}
      searchPlaceholder="搜索标题、编号或执行人..."
      searchValue={query}
      onSearchChange={setQuery}
      headerActions={[
        {
          id: "create-work-item",
          icon: "plus",
          label: "新建工作项",
          testId: "col2-work-create-btn",
          disabled: !projectId,
          onClick: () => {
            if (projectId) requestBoardCreateWorkItem(projectId);
          },
        },
      ]}
      filterSlot={
        <FilterTrigger
          label="全部负责人"
          testId="col2-work-filter-trigger"
          onClick={() => handleSelectBoardView(boardView)}
        />
      }
      sortSlot={
        <button
          type="button"
          data-testid="col2-work-sort-toggle"
          onClick={() =>
            setSortBy((prev) => (prev === "updated" ? "priority" : "updated"))
          }
          className="inline-flex h-[24px] items-center gap-1 rounded-[6px] border-0 bg-transparent px-1.5 text-[12px] text-[var(--muted-foreground)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]"
        >
          <span>{sortBy === "updated" ? "最近更新" : "优先级"}</span>
          <StudioIcon name="arrow-down" size="xs" />
        </button>
      }
      subStripSlot={
        <div className="flex items-center gap-0.5" role="tablist" aria-label="看板视图模式">
          {BOARD_VIEW_OPTIONS.map((opt) => {
            const active = boardView === opt.view;
            return (
              <button
                key={opt.view}
                type="button"
                role="tab"
                aria-selected={active}
                data-testid={`col2-board-view-${opt.view}`}
                data-active={active ? "true" : "false"}
                onClick={() => handleSelectBoardView(opt.view)}
                className={`inline-flex h-[26px] flex-1 items-center justify-center gap-1 rounded-[6px] border-0 text-[11px] font-medium transition-colors ${
                  active
                    ? "bg-[var(--surface-selected)] text-[var(--foreground)]"
                    : "bg-transparent text-[var(--muted-foreground)] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]"
                }`}
                title={opt.label}
              >
                <StudioIcon name={opt.icon} size="xs" />
              </button>
            );
          })}
        </div>
      }
    >
      {STATUS_GROUP_META.map((group) => {
        const items = grouped[group.key];
        return (
          <MasterListGroup
            key={group.key}
            label={group.label}
            count={items.length}
            dotTone={group.dotTone}
            defaultOpen={group.defaultOpen}
            testId={`col2-work-group-${group.key}`}
          >
            {items.length === 0 ? (
              <div className="px-2.5 py-1 text-[11px] text-[var(--faint-foreground)]">
                暂无条目
              </div>
            ) : (
              items.map((item) => (
                <MasterListRow
                  key={item.id}
                  testId={`col2-work-item-${item.id}`}
                  active={selectedWorkItemId === item.id}
                  title={item.title}
                  meta={
                    <>
                      <span className="font-mono font-medium text-[var(--muted-foreground)]">
                        {formatPriorityLabel(item.priority)}
                      </span>
                      <span className="font-mono tabular-nums">
                        {item.number ? `#${item.number}` : ""}
                      </span>
                    </>
                  }
                  onClick={() => {
                    v3?.setSelectedWorkItemId(item.id);
                    if (projectId) {
                      studio?.openProjectView(projectId, "overview", {
                        navigationMode: "peer",
                      });
                    }
                  }}
                />
              ))
            )}
          </MasterListGroup>
        );
      })}
    </ContextualMasterListShell>
  );
}

import { useEffect, useMemo, useRef, useState } from "react";
import {
  deriveTaskLifecycleStage,
  type WorkItem,
  type WorkItemDependency,
} from "@gamestudio/protocol";
import {
  DependencyCycleError,
  computeCriticalPath,
  resolveWorkItemDurationHours,
  type CriticalPathResult,
} from "../../../lib/v3/critical-path";
import { formatWorkItemKey } from "../../../lib/v3/key-tasks";
import { resolveWorkItemAssigneeDisplay } from "../../../lib/work-item-assignee";
import { StudioIcon } from "../../icons";
import { Button } from "../../ui/Button";
import { EmptyState } from "../../ui/EmptyState";
import { StatusDot, type StatusDotTone } from "../../ui/StatusDot";
import { StudioSelect } from "../../ui/StudioSelect";

export interface BoardDependencyViewProps {
  items: ReadonlyArray<WorkItem>;
  dependencies: ReadonlyArray<WorkItemDependency>;
  projectNameById?: ReadonlyMap<string, string>;
  hostedInPageHeader?: boolean;
  highlightCritical?: boolean;
  onHighlightCriticalChange?: (next: boolean) => void;
  blockedOnly?: boolean;
  onBlockedOnlyChange?: (next: boolean) => void;
  toggleAddSeq?: number;
  onOpenWorkItem: (itemId: string) => void;
  onAddDependency?: (upstreamId: string, downstreamId: string) => Promise<void> | void;
}

const NODE_W = 260;
const NODE_H = 84;
const ROW_GAP = 22;
const PAD_X = 32;
const PAD_Y = 46;

const STATUS_TONE: Record<string, StatusDotTone> = {
  planned: "neutral",
  in_progress: "info",
  reviewing: "info",
  needs_you: "warning",
  blocked: "danger",
  waiting: "neutral",
  done: "success",
  canceled: "neutral",
};

const STATUS_LABELS: Record<string, string> = {
  planned: "待办",
  in_progress: "进行中",
  reviewing: "待审阅",
  needs_you: "待拍板",
  blocked: "阻塞",
  waiting: "等待中",
  done: "已完成",
  canceled: "已取消",
};

const STATUS_TEXT_CLASS: Record<string, string> = {
  planned: "text-[var(--muted-foreground,var(--gs-text-muted))]",
  in_progress: "text-[var(--info,var(--gs-accent-text))]",
  reviewing: "text-[var(--info,var(--gs-accent-text))]",
  needs_you: "text-[var(--warning,var(--gs-warning))]",
  blocked: "text-[var(--destructive,var(--gs-danger))]",
  waiting: "text-[var(--muted-foreground,var(--gs-text-muted))]",
  done: "text-[var(--muted-foreground,var(--gs-text-muted))]",
  canceled: "text-[var(--faint-foreground,var(--gs-text-subtle))]",
};

function resolveNodeStatusKey(item: WorkItem): string {
  const derived = deriveTaskLifecycleStage({
    status: item.status,
    lifecycleStage: item.lifecycleStage,
    actualStartAt: item.actualStartAt,
    archivedAt: item.archivedAt,
    needsYouPayload: item.needsYouPayload,
    linkedTickets: item.linkedTickets,
    hasPlan: item.hasPlan,
    explorePlanIds: item.explorePlanIds,
    reportCount: item.reportCount,
  });
  if (derived.stage === "reviewing" && item.status === "in_progress") {
    return "reviewing";
  }
  return item.status;
}

function isBlockingEdge(fromItem?: WorkItem, toItem?: WorkItem): boolean {
  if (!fromItem || !toItem) return false;
  if (fromItem.status === "done" || fromItem.status === "canceled") return false;
  return (
    fromItem.status === "blocked" ||
    toItem.status === "blocked" ||
    toItem.status === "waiting" ||
    fromItem.status === "needs_you"
  );
}

interface LayoutNode {
  item: WorkItem;
  x: number;
  y: number;
  depth: number;
}

export function BoardDependencyView({
  items,
  dependencies,
  projectNameById,
  hostedInPageHeader = false,
  highlightCritical: controlledHighlightCritical,
  onHighlightCriticalChange,
  blockedOnly: controlledBlockedOnly,
  onBlockedOnlyChange,
  toggleAddSeq = 0,
  onOpenWorkItem,
  onAddDependency,
}: BoardDependencyViewProps) {
  const [localHighlightCritical, setLocalHighlightCritical] = useState(true);
  const [localBlockedOnly, setLocalBlockedOnly] = useState(false);
  const highlightCritical = controlledHighlightCritical ?? localHighlightCritical;
  const setHighlightCritical = (next: boolean) => {
    setLocalHighlightCritical(next);
    onHighlightCriticalChange?.(next);
  };
  const blockedOnly = controlledBlockedOnly ?? localBlockedOnly;
  const setBlockedOnly = (next: boolean) => {
    setLocalBlockedOnly(next);
    onBlockedOnlyChange?.(next);
  };
  const [adding, setAdding] = useState(false);
  const lastToggleAddSeqRef = useRef(toggleAddSeq);
  useEffect(() => {
    if (toggleAddSeq > lastToggleAddSeqRef.current) {
      lastToggleAddSeqRef.current = toggleAddSeq;
      setAdding((v) => !v);
    }
  }, [toggleAddSeq]);
  const [upstreamId, setUpstreamId] = useState("");
  const [downstreamId, setDownstreamId] = useState("");
  const [addError, setAddError] = useState<string | null>(null);

  const visibleItems = useMemo(() => {
    const active = items.filter((it) => it.archivedAt == null);
    if (!blockedOnly) return active;
    const blockedIds = new Set<string>();
    for (const it of active) {
      const derived = deriveTaskLifecycleStage({
        status: it.status,
        lifecycleStage: it.lifecycleStage,
        actualStartAt: it.actualStartAt,
        archivedAt: it.archivedAt,
        needsYouPayload: it.needsYouPayload,
        linkedTickets: it.linkedTickets,
        hasPlan: it.hasPlan,
        explorePlanIds: it.explorePlanIds,
        reportCount: it.reportCount,
      });
      if (derived.exception === "blocked" || derived.exception === "failed" || derived.needsYou) {
        blockedIds.add(it.id);
      }
    }
    for (const dep of dependencies) {
      if (blockedIds.has(dep.itemId)) blockedIds.add(dep.dependsOnItemId);
    }
    return active.filter((it) => blockedIds.has(it.id));
  }, [blockedOnly, dependencies, items]);

  const itemIdSet = useMemo(() => new Set(visibleItems.map((i) => i.id)), [visibleItems]);
  const visibleDeps = useMemo(
    () =>
      dependencies.filter(
        (d) =>
          d.depType !== "relates_to" &&
          itemIdSet.has(d.dependsOnItemId) &&
          itemIdSet.has(d.itemId),
      ),
    [dependencies, itemIdSet],
  );

  const { connectedItems, isolatedItems, incoming, outgoing } = useMemo(() => {
    const connectedIds = new Set<string>();
    const inc = new Map<string, string[]>();
    const out = new Map<string, string[]>();
    for (const it of visibleItems) {
      inc.set(it.id, []);
      out.set(it.id, []);
    }
    for (const d of visibleDeps) {
      connectedIds.add(d.dependsOnItemId);
      connectedIds.add(d.itemId);
      inc.get(d.itemId)?.push(d.dependsOnItemId);
      out.get(d.dependsOnItemId)?.push(d.itemId);
    }
    return {
      connectedItems: visibleItems.filter((it) => connectedIds.has(it.id)),
      isolatedItems: visibleItems.filter((it) => !connectedIds.has(it.id)),
      incoming: inc,
      outgoing: out,
    };
  }, [visibleDeps, visibleItems]);

  const criticalState = useMemo<{
    result: CriticalPathResult | null;
    cycleError: string | null;
  }>(() => {
    // Only compute critical path over connected dependency nodes so isolated milestones never hijack it
    if (visibleDeps.length === 0 || connectedItems.length === 0) {
      return { result: null, cycleError: null };
    }
    try {
      return {
        result: computeCriticalPath(connectedItems, visibleDeps),
        cycleError: null,
      };
    } catch (err) {
      if (err instanceof DependencyCycleError) {
        return { result: null, cycleError: err.message };
      }
      return {
        result: null,
        cycleError: err instanceof Error ? err.message : "无法解析依赖关系",
      };
    }
  }, [connectedItems, visibleDeps]);

  const { nodes, isolatedBandY, width, height } = useMemo<{
    nodes: LayoutNode[];
    isolatedBandY: number | null;
    width: number;
    height: number;
  }>(() => {
    if (visibleItems.length === 0) {
      return { nodes: [], isolatedBandY: null, width: 760, height: 260 };
    }

    const activeForDag = connectedItems.length > 0 ? connectedItems : visibleItems;
    const activeOrphans = connectedItems.length > 0 ? isolatedItems : [];

    const depthById = new Map<string, number>();
    if (criticalState.result) {
      for (const id of criticalState.result.topoOrder) {
        const preds = incoming.get(id) ?? [];
        let depth = 0;
        for (const p of preds) {
          depth = Math.max(depth, (depthById.get(p) ?? 0) + 1);
        }
        depthById.set(id, depth);
      }
    } else {
      activeForDag.forEach((it, idx) => depthById.set(it.id, idx % 3));
    }

    const columns = new Map<number, WorkItem[]>();
    let maxDepth = 0;
    for (const it of activeForDag) {
      const d = depthById.get(it.id) ?? 0;
      maxDepth = Math.max(maxDepth, d);
      const list = columns.get(d) ?? [];
      list.push(it);
      columns.set(d, list);
    }

    // Barycenter ordering per column to eliminate unnecessary edge crossings
    const rowIndexById = new Map<string, number>();
    let maxRows = 1;
    for (let d = 0; d <= maxDepth; d += 1) {
      const colItems = columns.get(d) ?? [];
      if (d > 0) {
        colItems.sort((a, b) => {
          const avg = (id: string) => {
            const preds = (incoming.get(id) ?? []).filter((p) => rowIndexById.has(p));
            if (preds.length === 0) return Number.POSITIVE_INFINITY;
            return preds.reduce((sum, p) => sum + (rowIndexById.get(p) ?? 0), 0) / preds.length;
          };
          return avg(a.id) - avg(b.id);
        });
      }
      maxRows = Math.max(maxRows, colItems.length);
      colItems.forEach((item, idx) => rowIndexById.set(item.id, idx));
    }

    const colGap = maxDepth <= 1 ? 156 : maxDepth === 2 ? 124 : 104;
    const dagHeight = maxRows * NODE_H + Math.max(0, maxRows - 1) * ROW_GAP;
    const dagContentW = (maxDepth + 1) * NODE_W + maxDepth * colGap;
    const colsPerRow = activeOrphans.length > 0 ? Math.min(3, Math.max(2, activeOrphans.length)) : 0;
    const orphanContentW =
      colsPerRow > 0 ? colsPerRow * NODE_W + Math.max(0, colsPerRow - 1) * ROW_GAP : 0;
    const totalW = Math.max(760, PAD_X * 2 + Math.max(dagContentW, orphanContentW));
    const dagOffsetX = Math.round((totalW - dagContentW) / 2);

    // Compute initial centered Y per column, then center parent nodes right-to-left over their children
    const yById = new Map<string, number>();
    for (let d = maxDepth; d >= 0; d -= 1) {
      const colItems = columns.get(d) ?? [];
      const colHeight = colItems.length * NODE_H + Math.max(0, colItems.length - 1) * ROW_GAP;
      const baseOffsetY = PAD_Y + Math.round((dagHeight - colHeight) / 2);
      if (d === maxDepth) {
        colItems.forEach((item, row) => {
          yById.set(item.id, baseOffsetY + row * (NODE_H + ROW_GAP));
        });
      } else {
        const desiredList = colItems.map((item, row) => {
          const childrenYs = (outgoing.get(item.id) ?? [])
            .map((cid) => yById.get(cid))
            .filter((val): val is number => typeof val === "number");
          const fallbackY = baseOffsetY + row * (NODE_H + ROW_GAP);
          const desiredY =
            childrenYs.length > 0
              ? Math.round(childrenYs.reduce((sum, y) => sum + y, 0) / childrenYs.length)
              : fallbackY;
          return { item, desiredY };
        });
        desiredList.sort((a, b) => a.desiredY - b.desiredY);
        const placedYs: number[] = [];
        for (const entry of desiredList) {
          const prevY = placedYs.length > 0 ? placedYs[placedYs.length - 1]! : null;
          const nextY =
            prevY === null ? entry.desiredY : Math.max(entry.desiredY, prevY + NODE_H + ROW_GAP);
          placedYs.push(nextY);
        }
        const maxAllowedY = PAD_Y + dagHeight - NODE_H;
        if (placedYs.length > 0 && placedYs[placedYs.length - 1]! > maxAllowedY) {
          const shift = placedYs[placedYs.length - 1]! - maxAllowedY;
          for (let i = 0; i < placedYs.length; i += 1) {
            placedYs[i] = Math.max(PAD_Y, placedYs[i]! - shift);
          }
        }
        // Final forward clamp to guarantee zero overlap
        for (let i = 1; i < placedYs.length; i += 1) {
          if (placedYs[i]! < placedYs[i - 1]! + NODE_H + ROW_GAP) {
            placedYs[i] = placedYs[i - 1]! + NODE_H + ROW_GAP;
          }
        }
        desiredList.forEach((entry, idx) => {
          yById.set(entry.item.id, placedYs[idx]!);
        });
      }
    }

    const placed: LayoutNode[] = [];
    for (let d = 0; d <= maxDepth; d += 1) {
      const colItems = columns.get(d) ?? [];
      colItems.forEach((item) => {
        placed.push({
          item,
          depth: d,
          x: dagOffsetX + d * (NODE_W + colGap),
          y: yById.get(item.id) ?? PAD_Y,
        });
      });
    }

    let maxDagBottom = PAD_Y + dagHeight;
    for (const n of placed) {
      maxDagBottom = Math.max(maxDagBottom, n.y + NODE_H);
    }
    let totalH = Math.max(220, maxDagBottom + PAD_Y);
    let bandY: number | null = null;

    if (activeOrphans.length > 0) {
      const sortedOrphans = activeOrphans.slice().sort((a, b) => {
        const aDone = a.status === "done" || a.status === "canceled" ? 1 : 0;
        const bDone = b.status === "done" || b.status === "canceled" ? 1 : 0;
        return aDone - bDone;
      });
      const orphanOffsetX = Math.round((totalW - orphanContentW) / 2);
      bandY = maxDagBottom + 44;
      const orphanStartY = bandY + 38;
      sortedOrphans.forEach((item, idx) => {
        const col = idx % colsPerRow;
        const row = Math.floor(idx / colsPerRow);
        const x = orphanOffsetX + col * (NODE_W + ROW_GAP);
        const y = orphanStartY + row * (NODE_H + ROW_GAP);
        totalH = Math.max(totalH, y + NODE_H + PAD_Y);
        placed.push({ item, depth: -1, x, y });
      });
    }

    return { nodes: placed, isolatedBandY: bandY, width: totalW, height: totalH };
  }, [connectedItems, criticalState.result, incoming, isolatedItems, outgoing, visibleItems]);

  const nodePosById = useMemo(() => {
    const map = new Map<string, LayoutNode>();
    for (const n of nodes) map.set(n.item.id, n);
    return map;
  }, [nodes]);

  const criticalNodeSet = useMemo(
    () => new Set(highlightCritical ? (criticalState.result?.criticalItemIds ?? []) : []),
    [criticalState.result?.criticalItemIds, highlightCritical],
  );
  const criticalEdgeSet = useMemo(
    () => new Set(highlightCritical ? (criticalState.result?.criticalEdgeKeys ?? []) : []),
    [criticalState.result?.criticalEdgeKeys, highlightCritical],
  );

  const handleSubmitDep = async () => {
    if (!onAddDependency || !upstreamId || !downstreamId) return;
    if (upstreamId === downstreamId) {
      setAddError("不能建立自循环依赖");
      return;
    }
    setAddError(null);
    try {
      await onAddDependency(upstreamId, downstreamId);
      setAdding(false);
      setUpstreamId("");
      setDownstreamId("");
    } catch (err) {
      setAddError(err instanceof Error ? err.message : "新增依赖失败");
    }
  };

  if (visibleItems.length === 0) {
    return (
      <div
        data-testid="board-dependency-view"
        className="flex min-h-0 flex-1 items-center justify-center bg-[var(--page-canvas,var(--gs-surface))] p-6"
      >
        <EmptyState
          size="sm"
          icon="network"
          title="暂无可展示的依赖节点"
          description={
            blockedOnly
              ? "当前筛选下没有受阻或等待中的任务。"
              : "依赖视图用于梳理任务前后置关系、高亮关键路径与定位阻塞卡点。创建任务并建立依赖后自动生成。"
          }
        />
      </div>
    );
  }

  const hasZeroLinks = visibleDeps.length === 0 && !criticalState.cycleError;

  const renderLegendItems = () => (
    <>
      {highlightCritical && criticalEdgeSet.size > 0 ? (
        <span className="inline-flex shrink-0 items-center gap-1.5 tabular-nums">
          <span className="inline-block h-[2px] w-3.5 rounded-full bg-[var(--brand,var(--gs-accent))]" />
          <span>关键路径{criticalState.result ? ` ${criticalState.result.totalHours}h` : ""}</span>
        </span>
      ) : null}
      <span
        data-testid="dependency-legend-blocked"
        className="inline-flex shrink-0 items-center gap-1.5"
      >
        <span
          aria-hidden="true"
          className="inline-block h-0 w-3.5 border-t-2 border-dashed border-[var(--destructive,var(--gs-danger))]"
        />
        <span>阻塞连线</span>
      </span>
      <span className="inline-flex shrink-0 items-center gap-1.5">
        <span className="inline-block h-[1px] w-3.5 bg-[var(--muted-foreground,var(--gs-border-strong))]" />
        <span>普通依赖</span>
      </span>
      <span
        data-testid="dependency-legend-parallel"
        className="inline-flex shrink-0 items-center gap-1.5"
      >
        <span
          aria-hidden="true"
          className="inline-block h-2 w-2 rounded-full border border-dashed border-[var(--muted-foreground,var(--gs-border-strong))]"
        />
        <span className="tabular-nums">
          无前置可并行{isolatedItems.length > 0 ? ` (${isolatedItems.length})` : ""}
        </span>
      </span>
    </>
  );

  return (
    <div
      data-testid="board-dependency-view"
      className="relative flex min-h-0 flex-1 flex-col bg-[var(--page-canvas,var(--gs-surface))]"
    >
      {!hostedInPageHeader ? (
        <div className="gs-hairline-b flex flex-wrap items-center justify-between gap-3 px-4 py-2">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <span
              data-testid="dependency-purpose-hint"
              className="truncate text-[11px] leading-[15px] text-[var(--muted-foreground,var(--gs-text-muted))]"
            >
              梳理任务前后置关系，一眼识别关键路径、阻塞卡点与可并行任务
            </span>
            <button
              type="button"
              data-testid="dependency-critical-toggle"
              aria-pressed={highlightCritical}
              onClick={() => setHighlightCritical(!highlightCritical)}
              className={`inline-flex h-[24px] items-center gap-1.5 rounded-[5px] border-0 px-2 text-[11px] font-medium transition-colors ${
                highlightCritical
                  ? "bg-[var(--brand-soft,var(--gs-accent-soft))] text-[var(--brand,var(--gs-text-strong))]"
                  : "bg-transparent text-[var(--muted-foreground,var(--gs-text-muted))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text-strong))]"
              }`}
            >
              <StatusDot tone="accent" size={6} />
              <span>关键路径</span>
              {criticalState.result ? (
                <span className="tabular-nums text-[11px] opacity-80">
                  {criticalState.result.totalHours}h
                </span>
              ) : null}
            </button>

            <button
              type="button"
              data-testid="dependency-blocked-only-toggle"
              aria-pressed={blockedOnly}
              onClick={() => setBlockedOnly(!blockedOnly)}
              className={`inline-flex h-[24px] items-center gap-1.5 rounded-[5px] border-0 px-2 text-[11px] font-medium transition-colors ${
                blockedOnly
                  ? "bg-[var(--destructive-soft,var(--gs-danger-soft))] text-[var(--destructive,var(--gs-text-strong))]"
                  : "bg-transparent text-[var(--muted-foreground,var(--gs-text-muted))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text-strong))]"
              }`}
            >
              <StatusDot tone="danger" size={6} />
              <span>仅看受阻链</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-3 text-[11px] leading-[15px] text-[var(--muted-foreground,var(--gs-text-muted))]">
            {renderLegendItems()}
            {onAddDependency ? (
              <button
                type="button"
                data-testid="dependency-add-btn"
                onClick={() => setAdding((v) => !v)}
                className="inline-flex h-[24px] items-center rounded-[5px] border-0 bg-transparent px-2 text-[11px] font-medium leading-[15px] text-[var(--foreground,var(--gs-text-strong))] transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
              >
                + 新建依赖
              </button>
            ) : null}
          </div>
        </div>
      ) : null}

      {criticalState.cycleError ? (
        <div
          role="alert"
          data-testid="dependency-cycle-error"
          className="gs-hairline-b flex items-start gap-2 bg-[var(--destructive-soft,var(--gs-danger-soft))] px-4 py-2 text-[12px] text-[var(--foreground,var(--gs-text-strong))]"
        >
          <StatusDot tone="danger" size={7} className="mt-1.5 shrink-0" />
          <span>{criticalState.cycleError}</span>
        </div>
      ) : null}

      {adding && onAddDependency ? (
        <div className="gs-hairline-b flex flex-wrap items-center gap-2 bg-[color-mix(in_oklab,var(--muted-fill,var(--gs-surface-subtle))_50%,var(--page-canvas,var(--gs-surface)))] px-4 py-2 text-[12px]">
          <div className="w-52">
            <StudioSelect
              value={upstreamId}
              onChange={setUpstreamId}
              ariaLabel="前置任务"
              size="sm"
              options={[
                { value: "", label: "选择前置任务…" },
                ...items.map((it) => ({
                  value: it.id,
                  label: `${formatWorkItemKey(it)} ${it.title}`,
                })),
              ]}
            />
          </div>
          <span className="text-[var(--gs-text-muted)]">→</span>
          <div className="w-52">
            <StudioSelect
              value={downstreamId}
              onChange={setDownstreamId}
              ariaLabel="后续任务"
              size="sm"
              options={[
                { value: "", label: "选择后续任务…" },
                ...items.map((it) => ({
                  value: it.id,
                  label: `${formatWorkItemKey(it)} ${it.title}`,
                })),
              ]}
            />
          </div>
          <Button variant="primary" size="sm" onClick={() => void handleSubmitDep()}>
            保存依赖
          </Button>
          {addError ? (
            <span className="text-[11px] text-[var(--gs-danger)]">{addError}</span>
          ) : null}
        </div>
      ) : null}

      {/* Mobile (<768px) vertical dependency chain */}
      <div
        data-testid="board-dependency-mobile-list"
        className="space-y-2 p-3 md:hidden"
      >
        {hasZeroLinks ? (
          <div
            data-testid="dependency-mobile-no-links-empty"
            className="gs-hairline-b pb-3"
          >
            <EmptyState
              size="sm"
              icon="network"
              title="暂未建立任务前后置依赖"
              description="依赖视图用于梳理先后顺序、高亮关键路径与定位阻塞卡点。添加依赖后即可生成依赖图。"
              primaryAction={
                onAddDependency
                  ? {
                      label: "新建依赖",
                      icon: "plus",
                      variant: "ghost",
                      onClick: () => setAdding(true),
                    }
                  : undefined
              }
            />
          </div>
        ) : null}
        {nodes.map(({ item, depth }) => {
          const isCritical = criticalNodeSet.has(item.id);
          const isBlocked = item.status === "blocked";
          const dur = resolveWorkItemDurationHours(item);
          const statusKey = resolveNodeStatusKey(item);
const statusLabel = STATUS_LABELS[statusKey] ?? item.status;
          const upstreamIds = visibleDeps
            .filter((d) => d.itemId === item.id)
            .map((d) => {
              const found = visibleItems.find((wi) => wi.id === d.dependsOnItemId);
              return found ? formatWorkItemKey(found) : null;
            })
            .filter((k): k is string => Boolean(k));
          return (
            <button
              key={`m-${item.id}`}
              type="button"
              data-testid={`dependency-mobile-node-${item.id}`}
              data-critical={isCritical ? "true" : "false"}
              data-blocked={isBlocked ? "true" : "false"}
              onClick={() => onOpenWorkItem(item.id)}
              className={`flex w-full flex-col items-stretch gap-1.5 overflow-hidden rounded-[8px] border-0 px-3 py-2.5 text-left shadow-none transition-colors ${
                isBlocked
                  ? "bg-[var(--destructive-soft,var(--gs-danger-soft))]"
                  : isCritical
                    ? "bg-[var(--brand-soft,var(--surface-selected,var(--gs-accent-soft)))]"
                    : "bg-[var(--board-column-bg,var(--gs-surface-subtle))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
              }`}
            >
              <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--gs-text-muted)]">
                <span className="inline-flex min-w-0 items-center gap-1.5 font-mono tabular-nums">
                  {item.status === "done" ? (
                    <StudioIcon
                      name="check-circle"
                      size="xs"
                      className="shrink-0 text-[var(--muted-foreground,var(--gs-text-muted))]"
                      aria-hidden
                    />
                  ) : (
                    <StatusDot
                      tone={STATUS_TONE[statusKey] ?? "neutral"}
                      size={6}
                      pulse={statusKey === "in_progress"}
                    />
                  )}
                  <span>{formatWorkItemKey(item)}</span>
                  {projectNameById?.get(item.projectId) ? (
                    <>
                      <span aria-hidden="true" className="opacity-60">·</span>
                      <span
                        data-testid="dep-node-project-badge"
                        className="max-w-[88px] truncate font-sans text-[var(--muted-foreground)]"
                      >
                        {projectNameById.get(item.projectId)}
                      </span>
                    </>
                  ) : null}
                  <span aria-hidden="true" className="opacity-60">·</span>
                  <span className={STATUS_TEXT_CLASS[statusKey] ?? ""}>{statusLabel}</span>
                  {!hasZeroLinks && depth >= 0 ? (
                    <span className="text-[11px] leading-[15px] text-[var(--gs-text-subtle)]">
                      L{depth + 1}
                    </span>
                  ) : null}
                </span>
                <span className="inline-flex shrink-0 items-center gap-1.5 tabular-nums">
                  <span>{dur}h</span>
                  {isBlocked ? (
                    <span className="text-[11px] font-medium leading-[15px] text-[var(--destructive,var(--gs-danger))]">
                      阻塞
                    </span>
                  ) : null}
                  {isCritical ? (
                    <span className="text-[11px] font-medium leading-[15px] text-[var(--gs-accent-text,var(--gs-accent))]">
                      关键
                    </span>
                  ) : null}
                </span>
              </div>
              <div className="text-[13px] font-medium leading-5 text-[var(--gs-text-strong)]">
                {item.title}
              </div>
              <div className="flex flex-wrap items-center justify-between gap-1 text-[11px] leading-[15px] text-[var(--gs-text-subtle)]">
                <span className="truncate">{resolveWorkItemAssigneeDisplay(item).displayName}</span>
                {upstreamIds.length > 0 ? (
                  <span className="font-mono">前置: {upstreamIds.join(", ")}</span>
                ) : (
                  <span>无前置 · 可并行</span>
                )}
              </div>
            </button>
          );
        })}
      </div>

      {/* Desktop full-bleed horizontal DAG canvas */}
      <div className="gs-v3-dep-canvas hidden flex-1 md:flex">
        {hostedInPageHeader ? (
          <div
            data-testid="dependency-floating-legend"
            className="gs-hairline-b flex min-h-[36px] shrink-0 flex-wrap items-center justify-between gap-x-4 gap-y-1 bg-[color-mix(in_oklab,var(--muted-fill,var(--gs-surface-subtle))_35%,var(--page-canvas,var(--gs-surface)))] px-4 py-1.5 text-[11px] leading-[15px] text-[var(--muted-foreground,var(--gs-text-muted))]"
          >
            <span
              data-testid="dependency-purpose-hint"
              className="min-w-0 truncate"
            >
              梳理任务前后置关系，一眼识别关键路径、阻塞卡点与可并行任务
            </span>
            <div className="flex shrink-0 flex-wrap items-center gap-3.5">
              {renderLegendItems()}
              {onAddDependency ? (
                <>
                  <span aria-hidden="true" className="h-3.5 w-px bg-[var(--border,var(--gs-border))]" />
                  <button
                    type="button"
                    data-testid="dependency-add-btn"
                    onClick={() => setAdding((v) => !v)}
                    className="inline-flex h-[24px] items-center rounded-[5px] border-0 bg-transparent px-2 text-[11px] font-medium leading-[15px] text-[var(--foreground,var(--gs-text-strong))] transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
                  >
                    + 新建依赖
                  </button>
                </>
              ) : null}
            </div>
          </div>
        ) : null}

        {hasZeroLinks ? (
          <div className="flex min-h-0 flex-1 flex-col overflow-auto">
            <div
              data-testid="dependency-no-links-empty"
              className="flex shrink-0 items-center justify-center px-6 py-8"
            >
              <EmptyState
                size="sm"
                icon="network"
                title="暂未建立任务前后置依赖"
                description="依赖视图用于梳理先后顺序、高亮关键路径与定位阻塞卡点。点击下方「新建依赖」或在任务详情中关联前置任务即可生成依赖图。"
                primaryAction={
                  onAddDependency
                    ? {
                        label: "新建依赖",
                        icon: "plus",
                        variant: "ghost",
                        testId: "dependency-empty-add-btn",
                        onClick: () => setAdding(true),
                      }
                    : undefined
                }
              />
            </div>
            <div className="gs-hairline-t flex-1 px-6 py-4">
              <div
                data-testid="dependency-parallel-band"
                className="mb-3 flex flex-wrap items-center gap-2 text-[11px] leading-[15px]"
              >
                <span className="font-semibold text-[var(--foreground,var(--gs-text-secondary))]">
                  无前置 · 可并行支线 ({visibleItems.length})
                </span>
                <span className="text-[var(--faint-foreground,var(--gs-text-subtle))]">
                  暂无前置依赖，可立即并行推进
                </span>
              </div>
              <div className="grid grid-cols-1 gap-3 lg:grid-cols-2 xl:grid-cols-3">
                {visibleItems.map((item) => {
                  const isBlocked = item.status === "blocked";
                  const dur = resolveWorkItemDurationHours(item);
                  const statusKey = resolveNodeStatusKey(item);
const statusLabel = STATUS_LABELS[statusKey] ?? item.status;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      data-testid={`dependency-node-${item.id}`}
                      data-critical="false"
                      data-blocked={isBlocked ? "true" : "false"}
                      onClick={() => onOpenWorkItem(item.id)}
                      className="gs-v3-dep-node gs-squircle !static !w-full outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand,var(--gs-ring))]"
                      style={{ minHeight: `${NODE_H}px` }}
                    >
                      <div className="flex w-full items-center justify-between gap-2 text-[11px] leading-[15px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                        <span className="inline-flex min-w-0 items-center gap-1.5 font-mono tabular-nums">
                          {item.status === "done" ? (
                            <StudioIcon
                              name="check-circle"
                              size="xs"
                              className="shrink-0 text-[var(--muted-foreground,var(--gs-text-muted))]"
                              aria-hidden
                            />
                          ) : (
                            <StatusDot
                              tone={STATUS_TONE[statusKey] ?? "neutral"}
                              size={6}
                              pulse={statusKey === "in_progress"}
                            />
                          )}
                          <span>{formatWorkItemKey(item)}</span>
                          {projectNameById?.get(item.projectId) ? (
                            <>
                              <span aria-hidden="true" className="opacity-60">·</span>
                              <span
                                data-testid="dep-node-project-badge"
                                className="max-w-[80px] truncate font-sans text-[var(--muted-foreground)]"
                              >
                                {projectNameById.get(item.projectId)}
                              </span>
                            </>
                          ) : null}
                          <span aria-hidden="true" className="opacity-60">·</span>
                          <span className={`font-sans ${STATUS_TEXT_CLASS[statusKey] ?? ""}`}>
                            {statusLabel}
                          </span>
                        </span>
                        <span className="shrink-0 tabular-nums">{dur}h</span>
                      </div>
                      <div
                        title={item.title}
                        className="w-full truncate text-[13px] font-medium leading-[18px] text-[var(--foreground,var(--gs-text-strong))]"
                      >
                        {item.title}
                      </div>
                      <div className="flex w-full items-center justify-between gap-2 text-[11px] leading-[15px] text-[var(--muted-foreground,var(--gs-text-secondary))]">
                        <span className="truncate">{resolveWorkItemAssigneeDisplay(item).displayName}</span>
                        {isBlocked ? (
                          <span className="shrink-0 font-medium text-[var(--destructive,var(--gs-danger))]">
                            阻塞
                          </span>
                        ) : null}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        ) : (
          <div className="flex min-h-0 flex-1 overflow-auto px-4 py-3">
            <div className="relative m-auto shrink-0" style={{ width: `${width}px`, height: `${height}px` }}>
              {connectedItems.length > 0 ? (
                <div
                  data-testid="dependency-chain-band"
                  style={{ left: PAD_X, top: 12, right: PAD_X }}
                  className="pointer-events-none absolute flex items-center gap-2 text-[11px] leading-[15px]"
                >
                  <span className="font-semibold text-[var(--foreground,var(--gs-text-secondary))]">
                    前后置依赖链
                  </span>
                  <span className="tabular-nums text-[var(--faint-foreground,var(--gs-text-subtle))]">
                    {connectedItems.length} 项任务 · {visibleDeps.length} 条依赖
                  </span>
                </div>
              ) : null}

              <svg
                aria-hidden="true"
                width={width}
                height={height}
                className="pointer-events-none absolute inset-0"
              >
                <defs>
                  <marker
                    id="dep-arrow-normal"
                    viewBox="0 0 8 8"
                    refX="6"
                    refY="4"
                    markerWidth="7"
                    markerHeight="7"
                    orient="auto"
                  >
                    <path d="M 0 1 L 7 4 L 0 7 z" fill="var(--muted-foreground, var(--gs-border-strong))" />
                  </marker>
                  <marker
                    id="dep-arrow-critical"
                    viewBox="0 0 8 8"
                    refX="6"
                    refY="4"
                    markerWidth="7"
                    markerHeight="7"
                    orient="auto"
                  >
                    <path d="M 0 1 L 7 4 L 0 7 z" fill="var(--brand, var(--gs-accent))" />
                  </marker>
                  <marker
                    id="dep-arrow-blocked"
                    viewBox="0 0 8 8"
                    refX="6"
                    refY="4"
                    markerWidth="7"
                    markerHeight="7"
                    orient="auto"
                  >
                    <path d="M 0 1 L 7 4 L 0 7 z" fill="var(--destructive, var(--gs-danger))" />
                  </marker>
                </defs>
                {(() => {
                  const sortedDeps = visibleDeps.slice().sort((a, b) => {
                    const aEdge = `${a.dependsOnItemId}->${a.itemId}`;
                    const bEdge = `${b.dependsOnItemId}->${b.itemId}`;
                    const aBlock = isBlockingEdge(
                      nodePosById.get(a.dependsOnItemId)?.item,
                      nodePosById.get(a.itemId)?.item,
                    )
                      ? 2
                      : criticalEdgeSet.has(aEdge)
                        ? 1
                        : 0;
                    const bBlock = isBlockingEdge(
                      nodePosById.get(b.dependsOnItemId)?.item,
                      nodePosById.get(b.itemId)?.item,
                    )
                      ? 2
                      : criticalEdgeSet.has(bEdge)
                        ? 1
                        : 0;
                    return aBlock - bBlock;
                  });
                  const edgePaths = sortedDeps.map((dep) => {
                    const from = nodePosById.get(dep.dependsOnItemId);
                    const to = nodePosById.get(dep.itemId);
                    if (!from || !to) return null;
                    const x1 = from.x + NODE_W;
                    const y1 = from.y + NODE_H / 2;
                    const x2 = to.x - 1;
                    const y2 = to.y + NODE_H / 2;
                    const cOffset = Math.max(36, Math.abs(x2 - x1) * 0.45);
                    const edgeKey = `${dep.dependsOnItemId}->${dep.itemId}`;
                    const isCritical = criticalEdgeSet.has(edgeKey);
                    const isBlocked = isBlockingEdge(from.item, to.item);
                    const strokeColor = isBlocked
                      ? "var(--destructive, var(--gs-danger))"
                      : isCritical
                        ? "var(--brand, var(--gs-accent))"
                        : "var(--muted-foreground, var(--gs-border-strong))";
                    const marker = isBlocked
                      ? "url(#dep-arrow-blocked)"
                      : isCritical
                        ? "url(#dep-arrow-critical)"
                        : "url(#dep-arrow-normal)";
                    return (
                      <g key={edgeKey}>
                        <path
                          d={`M ${x1} ${y1} C ${x1 + cOffset} ${y1}, ${x2 - cOffset} ${y2}, ${x2} ${y2}`}
                          fill="none"
                          stroke={strokeColor}
                          strokeOpacity={isBlocked || isCritical ? 1 : 0.55}
                          strokeWidth={isBlocked || isCritical ? 2 : 1.25}
                          strokeDasharray={isBlocked ? "5 3" : undefined}
                          markerEnd={marker}
                          data-critical={isCritical ? "true" : "false"}
                          data-blocked-edge={isBlocked ? "true" : "false"}
                        />
                        <circle cx={x1} cy={y1} r={2.5} fill={strokeColor} />
                      </g>
                    );
                  });
                  const blockedLabels = sortedDeps.map((dep) => {
                    const from = nodePosById.get(dep.dependsOnItemId);
                    const to = nodePosById.get(dep.itemId);
                    if (!from || !to || !isBlockingEdge(from.item, to.item)) return null;
                    const x1 = from.x + NODE_W;
                    const y1 = from.y + NODE_H / 2;
                    const x2 = to.x - 1;
                    const y2 = to.y + NODE_H / 2;
                    const mx = Math.round((x1 + x2) / 2);
                    const my = Math.round((y1 + y2) / 2);
                    return (
                      <g
                        key={`lbl-${dep.dependsOnItemId}->${dep.itemId}`}
                        data-testid={`dependency-edge-blocked-label-${dep.dependsOnItemId}-${dep.itemId}`}
                      >
                        <rect
                          x={mx - 19}
                          y={my - 9}
                          width={38}
                          height={18}
                          rx={4}
                          fill="var(--page-canvas, var(--gs-surface))"
                          stroke="var(--destructive, var(--gs-danger))"
                          strokeOpacity={0.5}
                          strokeWidth={1}
                        />
                        <text
                          x={mx}
                          y={my + 4}
                          textAnchor="middle"
                          fontSize="11"
                          fontWeight="600"
                          fill="var(--destructive, var(--gs-danger))"
                        >
                          阻塞
                        </text>
                      </g>
                    );
                  });
                  return (
                    <>
                      {edgePaths}
                      {blockedLabels}
                    </>
                  );
                })()}
              </svg>

              {isolatedBandY !== null ? (() => {
                const parallelNodes = nodes.filter((n) => n.depth === -1);
                const parallelDone = parallelNodes.filter(
                  (n) => n.item.status === "done" || n.item.status === "canceled",
                ).length;
                const parallelOpen = parallelNodes.length - parallelDone;
                return (
                  <div
                    data-testid="dependency-parallel-band"
                    style={{ left: PAD_X, top: isolatedBandY, right: PAD_X }}
                    className="gs-hairline-t pointer-events-none absolute flex items-center gap-2 pt-2.5 text-[11px] leading-[15px]"
                  >
                    <span className="font-semibold text-[var(--foreground,var(--gs-text-secondary))]">
                      无前置 · 可并行支线 ({parallelNodes.length})
                    </span>
                    <span className="text-[var(--faint-foreground,var(--gs-text-subtle))]">
                      {parallelDone > 0
                        ? `${parallelOpen} 项可并行推进 · ${parallelDone} 项已完成`
                        : "暂无前置依赖，可立即并行推进"}
                    </span>
                  </div>
                );
              })() : null}

              {nodes.map(({ item, x, y }) => {
                const isCritical = criticalNodeSet.has(item.id);
                const isBlocked = item.status === "blocked";
                const dur = resolveWorkItemDurationHours(item);
                const statusKey = resolveNodeStatusKey(item);
const statusLabel = STATUS_LABELS[statusKey] ?? item.status;
                return (
                  <button
                    key={item.id}
                    type="button"
                    data-testid={`dependency-node-${item.id}`}
                    data-critical={isCritical ? "true" : "false"}
                    data-blocked={isBlocked ? "true" : "false"}
                    onClick={() => onOpenWorkItem(item.id)}
                    className="gs-v3-dep-node gs-squircle outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand,var(--gs-ring))]"
                    style={{ left: `${x}px`, top: `${y}px`, height: `${NODE_H}px` }}
                  >
                    <div className="flex w-full items-center justify-between gap-2 text-[11px] leading-[15px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                      <span className="inline-flex min-w-0 items-center gap-1.5 font-mono tabular-nums">
                        {item.status === "done" ? (
                          <StudioIcon
                            name="check-circle"
                            size="xs"
                            className="shrink-0 text-[var(--muted-foreground,var(--gs-text-muted))]"
                            aria-hidden
                          />
                        ) : (
                          <StatusDot
                            tone={STATUS_TONE[statusKey] ?? "neutral"}
                            size={6}
                            pulse={statusKey === "in_progress"}
                          />
                        )}
                        <span className="shrink-0">{formatWorkItemKey(item)}</span>
                        {projectNameById?.get(item.projectId) ? (
                          <>
                            <span aria-hidden="true" className="shrink-0 opacity-60">·</span>
                            <span
                              data-testid="dep-node-project-badge"
                              className="max-w-[76px] shrink-0 truncate font-sans text-[var(--muted-foreground)]"
                            >
                              {projectNameById.get(item.projectId)}
                            </span>
                          </>
                        ) : null}
                        <span aria-hidden="true" className="shrink-0 opacity-60">·</span>
                        <span className={`truncate font-sans ${STATUS_TEXT_CLASS[statusKey] ?? ""}`}>
                          {statusLabel}
                        </span>
                      </span>
                      <span className="shrink-0 tabular-nums">{dur}h</span>
                    </div>
                    <div
                      title={item.title}
                      className="w-full truncate text-[13px] font-medium leading-[18px] text-[var(--foreground,var(--gs-text-strong))]"
                    >
                      {item.title}
                    </div>
                    <div className="flex w-full items-center justify-between gap-2 text-[11px] leading-[15px] text-[var(--muted-foreground,var(--gs-text-secondary))]">
                      <span className="truncate">{resolveWorkItemAssigneeDisplay(item).displayName}</span>
                      <span className="inline-flex shrink-0 items-center gap-1.5">
                        {isBlocked ? (
                          <span className="font-medium text-[var(--destructive,var(--gs-danger))]">阻塞</span>
                        ) : null}
                        {isCritical ? (
                          <span
                            className={
                              isBlocked
                                ? "rounded-[4px] bg-[var(--page-canvas,var(--gs-surface))]/85 px-1 font-medium text-[var(--foreground,var(--gs-text-strong))]"
                                : "font-medium text-[var(--brand,var(--gs-accent-text))]"
                            }
                          >
                            关键路径
                          </span>
                        ) : null}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

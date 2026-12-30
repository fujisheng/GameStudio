import { useEffect, useMemo, useState } from "react";
import { StudioIcon } from "./icons";
import { FilterTrigger } from "./ui/FilterTrigger";
import { QuietTabs } from "./ui/QuietTabs";
import { StatusDot } from "./ui/StatusDot";
import { StudioHelpTip } from "./ui/StudioHelpTip";
import { StudioSelect } from "./ui/StudioSelect";
import { InlineMenu } from "./v3/pages/PageHeader";
import { UI_HELP_COPY } from "../lib/ui-help-copy";
import { useScrollFeather } from "../lib/use-scroll-feather";
import type {
  ExecutionModelSource,
  ExecutionTraceEdge,
  ExecutionTraceEdgeKind,
  ExecutionTraceNode,
  ExecutionTraceStep,
  ExecutionTraceStepKind,
  ProjectExecutionTrace,
} from "../lib/api";
import {
  getWorkerStatusLabel,
  getWorkerStatusTone,
  sortTraceBatchesNewestFirst,
  sortTraceStepsNewestFirst,
  sortTraceWorkerNodesNewestFirst,
} from "../lib/inspector-ordering";
import { filterTraceForFocusedJob } from "../lib/inspector-focus";
import {
  MODEL_TIER_LABELS,
  getModelCapabilityShortLabel,
} from "../lib/capability-dispatch-labels";

function formatEffectiveTierLabel(node: ExecutionTraceNode): string | null {
  const effTier = node.dispatchDecision?.selected?.effectiveTier;
  if (effTier && effTier in MODEL_TIER_LABELS) {
    return MODEL_TIER_LABELS[effTier];
  }
  const raw = node.modelTier?.trim().toLowerCase();
  if (!raw) return null;
  if (raw === "t3" || raw === "high") return MODEL_TIER_LABELS.high;
  if (raw === "t2" || raw === "medium") return MODEL_TIER_LABELS.medium;
  if (raw === "t1" || raw === "low") return MODEL_TIER_LABELS.low;
  if (raw === "free") return MODEL_TIER_LABELS.free;
  return raw.toUpperCase();
}

interface ExecutionTraceNetworkViewProps {
  trace: ProjectExecutionTrace | null;
  loading: boolean;
  error: string | null;
  scope: "latest" | "all";
  selectedBatchId: string | null;
  focusedJobId?: string | null;
  onSelectBatch: (batchId: string | null, scope: "latest" | "all") => void;
  onRefresh: () => void;
  hideHeaderRefresh?: boolean;
  onOpenJobReport: (jobId: string) => void;
  onOpenJobLogs: (jobId: string) => void;
}

type GraphViewMode = "svg" | "table";
type StepCategoryFilter = "all" | "dispatch" | "collab" | "report";

const MODEL_SOURCE_LABELS: Readonly<Record<ExecutionModelSource, string>> = {
  explicit: "显式指定",
  task_type_rule: "类型路由",
  tier_config: "档位配置",
  worker_default: "默认策略",
  thread_override: "项目覆写",
  studio_setting: "工作台配置",
  runtime_detected: "运行时探测",
  executor_default: "执行器默认",
  activity_preferred: "活动首选",
  capability_pool_ladder: "能力梯队",
  tier_upward_borrow: "向上借档",
  auto_scored_catalog: "自动能力匹配",
  model_pool_dispatch: "能力矩阵",
  pool_upward_borrow: "矩阵向上借档",
};

const STEP_KIND_META: Readonly<
  Record<
    ExecutionTraceStepKind,
    {
      label: string;
      category: Exclude<StepCategoryFilter, "all">;
      textClass: string;
      dotClass: string;
    }
  >
> = {
  user_request: {
    label: "发起需求",
    category: "dispatch",
    textClass: "text-[var(--muted-foreground,var(--gs-text-secondary))]",
    dotClass: "gs-dot-neutral",
  },
  coordinator_plan_start: {
    label: "总控规划",
    category: "dispatch",
    textClass: "text-[var(--muted-foreground,var(--gs-text-secondary))]",
    dotClass: "gs-dot-neutral",
  },
  coordinator_plan_done: {
    label: "规划落盘",
    category: "dispatch",
    textClass: "text-[var(--muted-foreground,var(--gs-text-secondary))]",
    dotClass: "gs-dot-neutral",
  },
  coordinator_handoff: {
    label: "总控交接",
    category: "collab",
    textClass: "text-[var(--muted-foreground,var(--gs-text-secondary))]",
    dotClass: "gs-dot-neutral",
  },
  worker_queued: {
    label: "入队等待",
    category: "dispatch",
    textClass: "text-[var(--muted-foreground,var(--gs-text-secondary))]",
    dotClass: "gs-dot-neutral",
  },
  worker_started: {
    label: "子代理启动",
    category: "dispatch",
    textClass: "text-[var(--muted-foreground,var(--gs-text-secondary))]",
    dotClass: "gs-dot-neutral",
  },
  worker_question: {
    label: "请示确认",
    category: "collab",
    textClass: "gs-status-text-warning",
    dotClass: "gs-dot-warning",
  },
  decision_resolved: {
    label: "决策拍板",
    category: "collab",
    textClass: "gs-status-text-warning",
    dotClass: "gs-dot-warning",
  },
  worker_steer: {
    label: "纠偏插话",
    category: "collab",
    textClass: "gs-status-text-warning",
    dotClass: "gs-dot-warning",
  },
  worker_handoff: {
    label: "跨 CLI 接力",
    category: "collab",
    textClass: "text-[var(--muted-foreground,var(--gs-text-secondary))]",
    dotClass: "gs-dot-neutral",
  },
  worker_consult: {
    label: "专家会诊",
    category: "collab",
    textClass: "text-[var(--muted-foreground,var(--gs-text-secondary))]",
    dotClass: "gs-dot-neutral",
  },
  worker_review: {
    label: "异构盲审",
    category: "collab",
    textClass: "text-[var(--muted-foreground,var(--gs-text-secondary))]",
    dotClass: "gs-dot-neutral",
  },
  worker_delegate: {
    label: "分段接棒",
    category: "collab",
    textClass: "text-[var(--muted-foreground,var(--gs-text-secondary))]",
    dotClass: "gs-dot-neutral",
  },
  watchdog_probe: {
    label: "巡检探活",
    category: "dispatch",
    textClass: "text-[var(--muted-foreground,var(--gs-text-secondary))]",
    dotClass: "gs-dot-neutral",
  },
  gate_checked: {
    label: "确定性门禁",
    category: "report",
    textClass: "text-[var(--muted-foreground,var(--gs-text-secondary))]",
    dotClass: "gs-dot-neutral",
  },
  worker_auto_heal: {
    label: "自愈重派",
    category: "dispatch",
    textClass: "gs-status-text-warning",
    dotClass: "gs-dot-warning",
  },
  worker_retry: {
    label: "手动续跑",
    category: "dispatch",
    textClass: "text-[var(--muted-foreground,var(--gs-text-secondary))]",
    dotClass: "gs-dot-neutral",
  },
  worker_completed: {
    label: "交付完成",
    category: "report",
    textClass: "text-[var(--muted-foreground,var(--gs-text-secondary))]",
    dotClass: "bg-[var(--gs-text-secondary)]",
  },
  worker_failed: {
    label: "执行失败",
    category: "report",
    textClass: "gs-status-text-danger",
    dotClass: "gs-dot-danger",
  },
  worker_stopped: {
    label: "已停止",
    category: "report",
    textClass: "text-[var(--muted-foreground,var(--gs-text-secondary))]",
    dotClass: "gs-dot-warning",
  },
  inbox_message: {
    label: "ACP 回执",
    category: "collab",
    textClass: "text-[var(--muted-foreground,var(--gs-text-secondary))]",
    dotClass: "gs-dot-neutral",
  },
  outcome_synthesized: {
    label: "汇总交付",
    category: "report",
    textClass: "text-[var(--muted-foreground,var(--gs-text-secondary))]",
    dotClass: "bg-[var(--gs-text-secondary)]",
  },
};

const SOURCE_LABELS: Readonly<Record<ExecutionTraceStep["source"], string>> = {
  persisted: "实时",
  orca_inbox: "回执",
  synthesized: "归档",
};

const NODE_W = 196;
const NODE_H = 72;
const COL_GAP = 22;
const ROW_GAP = 52;
const PAD = 18;

function truncateLabel(text: string, maxLen: number): string {
  if (text.length <= maxLen) {
    return text;
  }
  return `${text.slice(0, Math.max(1, maxLen - 1))}…`;
}

function formatClock(ts: number | null): string {
  if (!ts) {
    return "--:--:--";
  }
  try {
    return new Date(ts).toLocaleTimeString("zh-CN", { hour12: false });
  } catch {
    return "--:--:--";
  }
}

function formatDurationMs(ms: number | null): string | null {
  if (ms === null || ms < 0) {
    return null;
  }
  const sec = Math.max(0, Math.round(ms / 1000));
  if (sec < 60) {
    return `${sec}s`;
  }
  const min = Math.floor(sec / 60);
  const rem = sec % 60;
  return rem > 0 ? `${min}m${rem}s` : `${min}m`;
}

function getNodeStrokeToken(status: string): string {
  const tone = getWorkerStatusTone(status);
  switch (tone) {
    case "success":
      return "var(--gs-success)";
    case "warning":
      return "var(--gs-warning)";
    case "danger":
      return "var(--gs-danger)";
    case "info":
      return "var(--gs-info)";
    default:
      return "var(--gs-border-strong)";
  }
}

function getEdgeStyle(kind: ExecutionTraceEdgeKind): {
  stroke: string;
  markerId: string;
  dashArray?: string;
} {
  switch (kind) {
    case "request":
    case "dispatch":
      return {
        stroke: "var(--gs-accent)",
        markerId: "trace-arrow-accent",
      };
    case "dependency":
      return {
        stroke: "var(--gs-text-muted)",
        markerId: "trace-arrow-muted",
        dashArray: "5 3",
      };
    case "question":
      return {
        stroke: "var(--gs-warning)",
        markerId: "trace-arrow-warning",
        dashArray: "4 3",
      };
    case "steer":
      return {
        stroke: "var(--gs-warning)",
        markerId: "trace-arrow-warning",
      };
    case "handoff":
      return {
        stroke: "var(--gs-warning)",
        markerId: "trace-arrow-warning",
        dashArray: "6 3",
      };
    case "consult":
      return {
        stroke: "var(--gs-accent)",
        markerId: "trace-arrow-accent",
        dashArray: "4 3",
      };
    case "review":
      return {
        stroke: "var(--gs-success)",
        markerId: "trace-arrow-success",
        dashArray: "3 2",
      };
    case "delegate":
      return {
        stroke: "var(--gs-warning)",
        markerId: "trace-arrow-warning",
      };
    case "report":
    case "outcome":
      return {
        stroke: "var(--gs-success)",
        markerId: "trace-arrow-success",
      };
  }
}

function matchesNodeFilter(step: ExecutionTraceStep, nodeId: string): boolean {
  if (step.fromNodeId === nodeId || step.toNodeId === nodeId) {
    return true;
  }
  if (nodeId.startsWith("worker:")) {
    return step.jobId === nodeId.slice("worker:".length);
  }
  return false;
}

interface PositionedNode {
  node: ExecutionTraceNode;
  x: number;
  y: number;
  layer: number;
}

export function ExecutionTraceNetworkView({
  trace,
  loading,
  error,
  scope,
  selectedBatchId,
  focusedJobId,
  onSelectBatch,
  onRefresh,
  hideHeaderRefresh = false,
  onOpenJobReport,
  onOpenJobLogs,
}: ExecutionTraceNetworkViewProps) {
  const [graphView, setGraphView] = useState<GraphViewMode>(() => {
    if (typeof window !== "undefined" && window.innerWidth < 768) {
      return "table";
    }
    return "svg";
  });
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [stepCategory, setStepCategory] = useState<StepCategoryFilter>("all");
  const [edgeSearch, setEdgeSearch] = useState("");
  const { scrollRef: edgesScrollRef } = useScrollFeather<HTMLDivElement>();

  const isTaskFocused = Boolean(focusedJobId && focusedJobId.trim());

  const effectiveTrace = useMemo(() => {
    if (!trace) return null;
    if (focusedJobId && focusedJobId.trim()) {
      return filterTraceForFocusedJob(trace, focusedJobId);
    }
    return trace;
  }, [trace, focusedJobId]);

  useEffect(() => {
    setSelectedNodeId(null);
  }, [effectiveTrace?.projectId, effectiveTrace?.selectedBatchId, focusedJobId]);

  const sortedBatches = useMemo(
    () => sortTraceBatchesNewestFirst(effectiveTrace?.batches ?? []),
    [effectiveTrace?.batches],
  );

  const nodeMap = useMemo(() => {
    const map = new Map<string, ExecutionTraceNode>();
    for (const node of effectiveTrace?.nodes ?? []) {
      map.set(node.id, node);
    }
    return map;
  }, [effectiveTrace?.nodes]);

  const workerNodes = useMemo(
    () =>
      sortTraceWorkerNodesNewestFirst(
        (effectiveTrace?.nodes ?? []).filter((n) => n.kind === "worker"),
      ),
    [effectiveTrace?.nodes],
  );

  const layout = useMemo(() => {
    const nodes = effectiveTrace?.nodes ?? [];
    if (nodes.length === 0) {
      return {
        positions: new Map<string, PositionedNode>(),
        width: 300,
        height: 168,
        maxCols: 1,
        nodeWidth: NODE_W,
      };
    }

    const workerByJobId = new Map<string, ExecutionTraceNode>();
    for (const n of nodes) {
      if (n.kind === "worker" && n.jobId) {
        workerByJobId.set(n.jobId, n);
      }
    }

    const workerDepthMemo = new Map<string, number>();
    const visiting = new Set<string>();
    const getWorkerDepth = (jobId: string): number => {
      if (workerDepthMemo.has(jobId)) {
        return workerDepthMemo.get(jobId)!;
      }
      if (visiting.has(jobId)) {
        return 0;
      }
      visiting.add(jobId);
      const node = workerByJobId.get(jobId);
      let maxDep = -1;
      for (const depJobId of node?.dependsOnJobIds ?? []) {
        if (workerByJobId.has(depJobId)) {
          maxDep = Math.max(maxDep, getWorkerDepth(depJobId));
        }
      }
      visiting.delete(jobId);
      const depth = maxDep + 1;
      workerDepthMemo.set(jobId, depth);
      return depth;
    };

    const byLayer = new Map<number, ExecutionTraceNode[]>();
    const pushToLayer = (layer: number, node: ExecutionTraceNode) => {
      const list = byLayer.get(layer);
      if (list) {
        list.push(node);
      } else {
        byLayer.set(layer, [node]);
      }
    };

    for (const node of nodes) {
      if (node.kind === "user") {
        pushToLayer(0, node);
      } else if (node.kind === "coordinator") {
        pushToLayer(1, node);
      } else {
        const depth = node.jobId ? getWorkerDepth(node.jobId) : 0;
        pushToLayer(2 + depth, node);
      }
    }

    const sortedLayers = Array.from(byLayer.keys()).sort((a, b) => a - b);
    const maxCols = Math.max(
      1,
      ...sortedLayers.map((layer) => byLayer.get(layer)?.length ?? 0),
    );
    const effectiveNodeW = maxCols >= 2 ? 172 : NODE_W;
    const effectiveColGap = maxCols >= 2 ? 18 : COL_GAP;
    const width = Math.max(
      300,
      PAD * 2 + maxCols * effectiveNodeW + Math.max(0, maxCols - 1) * effectiveColGap,
    );
    const height = Math.max(
      188,
      PAD * 2 +
        sortedLayers.length * NODE_H +
        Math.max(0, sortedLayers.length - 1) * ROW_GAP,
    );

    const positions = new Map<string, PositionedNode>();
    sortedLayers.forEach((layer, layerIdx) => {
      const layerNodes = byLayer.get(layer) ?? [];
      const rowContentWidth =
        layerNodes.length * effectiveNodeW + Math.max(0, layerNodes.length - 1) * effectiveColGap;
      const startX = Math.max(PAD, Math.round((width - rowContentWidth) / 2));
      const y = PAD + layerIdx * (NODE_H + ROW_GAP);

      layerNodes.forEach((node, colIdx) => {
        positions.set(node.id, {
          node,
          x: startX + colIdx * (effectiveNodeW + effectiveColGap),
          y,
          layer: layerIdx,
        });
      });
    });

    return { positions, width, height, maxCols, nodeWidth: effectiveNodeW };
  }, [effectiveTrace?.nodes]);

  const edgeRenderItems = useMemo(() => {
    const edges = effectiveTrace?.edges ?? [];
    const pairGroups = new Map<string, ExecutionTraceEdge[]>();
    for (const edge of edges) {
      if (
        !layout.positions.has(edge.fromNodeId) ||
        !layout.positions.has(edge.toNodeId)
      ) {
        continue;
      }
      const pairKey = [edge.fromNodeId, edge.toNodeId].sort().join("<->");
      const list = pairGroups.get(pairKey);
      if (list) {
        list.push(edge);
      } else {
        pairGroups.set(pairKey, [edge]);
      }
    }

    const items: Array<{
      edge: ExecutionTraceEdge;
      pathD: string;
      labelX: number;
      labelY: number;
    }> = [];

    for (const group of pairGroups.values()) {
      const total = group.length;
      group.forEach((edge, idx) => {
        const fromPos = layout.positions.get(edge.fromNodeId)!;
        const toPos = layout.positions.get(edge.toNodeId)!;

        const fromCx = fromPos.x + layout.nodeWidth / 2;
        const fromCy = fromPos.y + NODE_H / 2;
        const toCx = toPos.x + layout.nodeWidth / 2;
        const toCy = toPos.y + NODE_H / 2;

        let x1 = fromCx;
        let y1 = fromCy;
        let x2 = toCx;
        let y2 = toCy;

        if (Math.abs(toPos.y - fromPos.y) >= NODE_H * 0.5) {
          if (toPos.y > fromPos.y) {
            y1 = fromPos.y + NODE_H;
            y2 = toPos.y;
          } else {
            y1 = fromPos.y;
            y2 = toPos.y + NODE_H;
          }
        } else if (toPos.x >= fromPos.x) {
          x1 = fromPos.x + layout.nodeWidth;
          x2 = toPos.x;
        } else {
          x1 = fromPos.x;
          x2 = toPos.x + layout.nodeWidth;
        }

        const dx = x2 - x1;
        const dy = y2 - y1;
        const len = Math.hypot(dx, dy) || 1;
        const nx = -dy / len;
        const ny = dx / len;

        const centeredIdx = idx - (total - 1) / 2;
        const laneCurve =
          total > 1 ? centeredIdx * 34 : fromPos.layer === toPos.layer ? -24 : 10;

        const midX = (x1 + x2) / 2;
        const midY = (y1 + y2) / 2;
        const ctrlX = midX + nx * laneCurve;
        const ctrlY = midY + ny * laneCurve;

        const labelX = 0.25 * x1 + 0.5 * ctrlX + 0.25 * x2;
        const labelY = 0.25 * y1 + 0.5 * ctrlY + 0.25 * y2;

        items.push({
          edge,
          pathD: `M ${x1.toFixed(1)} ${y1.toFixed(1)} Q ${ctrlX.toFixed(1)} ${ctrlY.toFixed(1)} ${x2.toFixed(1)} ${y2.toFixed(1)}`,
          labelX,
          labelY,
        });
      });
    }

    return items;
  }, [effectiveTrace?.edges, layout.positions]);

  const filteredEdges = useMemo(() => {
    const q = edgeSearch.trim().toLowerCase();
    return (effectiveTrace?.edges ?? []).filter((edge) => {
      if (
        selectedNodeId &&
        edge.fromNodeId !== selectedNodeId &&
        edge.toNodeId !== selectedNodeId
      ) {
        return false;
      }
      if (!q) {
        return true;
      }
      const fromLabel =
        nodeMap.get(edge.fromNodeId)?.label ?? edge.fromNodeId;
      const toLabel = nodeMap.get(edge.toNodeId)?.label ?? edge.toNodeId;
      return (
        fromLabel.toLowerCase().includes(q) ||
        toLabel.toLowerCase().includes(q) ||
        edge.label.toLowerCase().includes(q) ||
        edge.kind.toLowerCase().includes(q) ||
        edge.latestSummary.toLowerCase().includes(q)
      );
    });
  }, [effectiveTrace?.edges, selectedNodeId, edgeSearch, nodeMap]);

  const sortedStepsNewestFirst = useMemo(
    () => sortTraceStepsNewestFirst(effectiveTrace?.steps ?? []),
    [effectiveTrace?.steps],
  );

  const stepCategoryCounts = useMemo(() => {
    const counts = { all: 0, dispatch: 0, collab: 0, report: 0 };
    for (const step of sortedStepsNewestFirst) {
      if (selectedNodeId && !matchesNodeFilter(step, selectedNodeId)) {
        continue;
      }
      counts.all += 1;
      const meta = STEP_KIND_META[step.kind];
      if (meta?.category === "dispatch") counts.dispatch += 1;
      else if (meta?.category === "collab") counts.collab += 1;
      else if (meta?.category === "report") counts.report += 1;
    }
    return counts;
  }, [sortedStepsNewestFirst, selectedNodeId]);

  const stepCategoryLabelMap: Record<StepCategoryFilter, string> = {
    all: "全部步骤",
    dispatch: "派发",
    collab: "协作",
    report: "交付与门禁",
  };

  const filteredSteps = useMemo(() => {
    return sortedStepsNewestFirst.filter((step) => {
      if (selectedNodeId && !matchesNodeFilter(step, selectedNodeId)) {
        return false;
      }
      if (stepCategory !== "all") {
        const meta = STEP_KIND_META[step.kind];
        if (meta && meta.category !== stepCategory) {
          return false;
        }
      }
      return true;
    });
  }, [sortedStepsNewestFirst, selectedNodeId, stepCategory]);

  const toggleNodeFilter = (nodeId: string) => {
    setSelectedNodeId((prev) => (prev === nodeId ? null : nodeId));
  };

  if (loading && !effectiveTrace) {
    return (
      <div
        data-testid="execution-trace-view"
        className="gs-empty-state flex flex-col items-center justify-center gap-2.5 text-xs gs-text-muted"
      >
        <span className="gs-empty-medallion">
          <StudioIcon name="loader" size="md" spin />
        </span>
        <span className="font-medium text-[var(--gs-text-secondary)]">
          正在同步协作关系与最新轨迹…
        </span>
      </div>
    );
  }

  if (error && !effectiveTrace) {
    return (
      <div
        data-testid="execution-trace-view"
        className="gs-callout gs-callout-danger rounded-2xl p-4 space-y-3 text-xs"
      >
        <div className="flex items-start gap-2.5">
          <StudioIcon name="alert-triangle" size="md" className="mt-0.5 shrink-0" />
          <div className="space-y-1 min-w-0">
            <div className="font-semibold">加载执行轨迹失败</div>
            <div className="opacity-90 break-words">{error}</div>
          </div>
        </div>
        <button
          type="button"
          onClick={onRefresh}
          className="gs-btn-ghost inline-flex h-[28px] items-center gap-1.5 rounded-[7px] border-0 bg-[var(--muted-fill,var(--gs-surface-subtle))] px-3 text-[11px] font-medium hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
        >
          <StudioIcon name="refresh" size="xs" />
          <span>重新加载</span>
        </button>
      </div>
    );
  }

  if (!effectiveTrace) {
    return (
      <div
        data-testid="execution-trace-view"
        className="gs-empty-state space-y-2.5"
      >
        <span className="gs-empty-medallion mx-auto">
          <StudioIcon name="network" size="md" />
        </span>
        <div className="space-y-1">
          <div className="text-[13px] font-semibold text-[var(--gs-text)]">
            暂无协作轨迹
          </div>
          <p className="text-[12px] gs-text-muted leading-relaxed">
            发起需求后，这里将实时呈现总控与子代理的协作轨迹。
          </p>
        </div>
      </div>
    );
  }

  const activeBatchValue =
    scope === "all"
      ? "__all__"
      : (selectedBatchId ??
        effectiveTrace.selectedBatchId ??
        sortedBatches[0]?.id ??
        "__all__");
  const selectedNodeMeta = selectedNodeId
    ? (nodeMap.get(selectedNodeId) ?? null)
    : null;
  const coordinatorTone = getWorkerStatusTone(effectiveTrace.coordinator.status);

  return (
    <div data-testid="execution-trace-view" className="gs-stack-section">
      {/* 1. 顶部范围栏：单任务聚焦时不暴露全局批次选择器 */}
      <div className="flex items-center justify-between gap-2 border-b border-[var(--border,var(--gs-hairline))] pb-2.5 text-[12px]">
        <div className="flex items-center gap-2 min-w-0 flex-1">
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[var(--gs-surface-subtle)] text-[var(--gs-text-secondary)]">
            <StudioIcon name={isTaskFocused ? "network" : "layers"} size="sm" />
          </span>
          {isTaskFocused ? (
            <span className="text-[12px] font-medium text-[var(--gs-text-secondary)] truncate">
              当前任务协作步骤
            </span>
          ) : sortedBatches.length > 0 ? (
            <div className="min-w-0 flex-1">
              <StudioSelect
                ariaLabel="选择执行批次"
                testId="trace-batch-select"
                size="sm"
                value={activeBatchValue}
                onChange={(val) => {
                  if (val === "__all__") {
                    onSelectBatch(null, "all");
                  } else {
                    onSelectBatch(val, "latest");
                  }
                }}
                className="w-full"
                options={[
                  ...sortedBatches.map((batch, idx) => ({
                    value: batch.id,
                    label: `${idx === 0 ? "最新 · " : ""}${batch.title} (${batch.doneJobs}/${batch.totalJobs})`,
                  })),
                  {
                    value: "__all__",
                    label: `全部历史批次 (${sortedBatches.length})`,
                  },
                ]}
              />
            </div>
          ) : (
            <span className="text-[12px] font-medium gs-text-secondary">
              全项目协作轨迹
            </span>
          )}
        </div>
        {hideHeaderRefresh ? null : (
          <button
            type="button"
            data-testid="trace-refresh-button"
            onClick={onRefresh}
            title="刷新协作轨迹"
            className="gs-btn-ghost inline-flex h-7 items-center gap-1 rounded-[6px] border-0 px-2 text-[11px] font-medium shrink-0"
          >
            <StudioIcon name="refresh" size="xs" spin={loading} />
            <span>刷新</span>
          </button>
        )}
      </div>

      {/* 2. 完整执行步骤（最新在前，从上往下优先呈现） */}
      <section className="space-y-2.5">
        <div
          data-testid="trace-mobile-timeline"
          className="flex items-center justify-between gap-2 min-w-0"
        >
          <div className="inline-flex items-center gap-1.5 min-w-0">
            <span className="gs-section-label shrink-0 text-[12px] text-[var(--gs-text-strong)]">
              执行轨迹
            </span>
            <StudioHelpTip
              testId="trace-collab-help"
              title={UI_HELP_COPY.traceCollabSteps.title}
              content={UI_HELP_COPY.traceCollabSteps.body}
            />
            <span className="hidden sm:inline shrink-0 text-[11px] gs-text-muted">最新在前</span>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <span className="text-[11px] gs-text-muted tabular-nums">
              {filteredSteps.length === effectiveTrace.steps.length
                ? `${effectiveTrace.steps.length} 步`
                : `${filteredSteps.length}/${effectiveTrace.steps.length} 步`}
            </span>
            <InlineMenu
              align="end"
              testId="trace-step-category-menu"
              trigger={(tp) => (
                <FilterTrigger
                  {...tp}
                  label={stepCategoryLabelMap[stepCategory]}
                  active={stepCategory !== "all"}
                  testId="trace-step-category-filter"
                />
              )}
              items={(
                [
                  { value: "all", label: `全部 (${stepCategoryCounts.all})` },
                  { value: "dispatch", label: `派发 (${stepCategoryCounts.dispatch})` },
                  { value: "collab", label: `协作 (${stepCategoryCounts.collab})` },
                  { value: "report", label: `交付与门禁 (${stepCategoryCounts.report})` },
                ] as const
              ).map((opt) => ({
                id: opt.value,
                label: stepCategory === opt.value ? `✓ ${opt.label}` : opt.label,
                testId: `trace-step-filter-${opt.value}`,
                onSelect: () => setStepCategory(opt.value),
              }))}
            />
          </div>
        </div>

        {selectedNodeId && (
          <div className="gs-callout gs-callout-info flex items-center justify-between gap-2 rounded-xl px-3 py-2 text-[11px]">
            <span className="truncate">
              仅查看节点：
              <span className="font-semibold ml-1">
                {selectedNodeMeta?.label ?? selectedNodeId}
              </span>
            </span>
            <button
              type="button"
              data-testid="trace-clear-node-filter"
              onClick={() => setSelectedNodeId(null)}
              className="shrink-0 font-semibold text-[var(--gs-text-strong)] underline hover:opacity-80"
            >
              清除筛选
            </button>
          </div>
        )}

        <div
          data-testid="trace-steps-timeline"
          className={filteredSteps.length > 0 ? "gs-timeline-rail" : ""}
        >
          {filteredSteps.length === 0 ? (
            <div className="py-6 text-center text-[12px] text-[var(--muted-foreground,var(--gs-text-muted))]">
              当前筛选条件下暂无匹配的执行步骤。
            </div>
          ) : (
            filteredSteps.map((step, idx) => {
              const kindMeta = STEP_KIND_META[step.kind];
              const fromLabel =
                nodeMap.get(step.fromNodeId)?.roleLabel ?? step.fromNodeId;
              const toLabel = step.toNodeId
                ? (nodeMap.get(step.toNodeId)?.roleLabel ?? step.toNodeId)
                : null;
              const isLatestStep = idx === 0;
              return (
                <div
                  key={step.id}
                  data-testid={`trace-step-item-${step.seq}`}
                  className="relative border-b border-[var(--border,var(--gs-hairline))] last:border-b-0 py-2.5 space-y-1 text-[12px] transition"
                >
                  <span
                    aria-hidden="true"
                    className={`gs-timeline-node ${kindMeta.dotClass}`}
                  />

                  <div className="flex items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                      <span className="font-mono text-[11px] font-semibold gs-text-muted tabular-nums">
                        #{step.seq}
                      </span>
                      <span
                        className={`text-[11px] font-medium ${kindMeta.textClass}`}
                      >
                        {kindMeta.label}
                      </span>
                      <span aria-hidden="true" className="text-[11px] gs-text-muted opacity-40">
                        ·
                      </span>
                      <span className="text-[11px] font-medium text-[var(--gs-text-secondary)]">
                        {step.actorRole}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 text-[11px] gs-text-muted shrink-0 tabular-nums">
                      <span>{SOURCE_LABELS[step.source]}</span>
                      <span className="opacity-40">·</span>
                      <span className="font-mono">{formatClock(step.timestamp)}</span>
                    </div>
                  </div>

                  <div
                    className={`text-[13px] leading-snug text-[var(--gs-text)] tracking-[-0.01em] ${
                      isLatestStep ? "font-semibold" : "font-medium"
                    }`}
                  >
                    {step.title}
                  </div>

                  {(step.agentId || toLabel) && (
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px] gs-text-muted">
                      {step.agentId && (
                        <span className="max-w-full break-all font-mono text-[var(--gs-text-secondary)]">
                          {step.agentId}
                          {step.effectiveModelLabel
                            ? ` · ${step.effectiveModelLabel}`
                            : ""}
                        </span>
                      )}
                      {step.modelTier && (
                        <span className="font-mono text-[11px] uppercase gs-text-muted">
                          {step.modelTier}
                        </span>
                      )}
                      {toLabel && (
                        <span className="inline-flex items-center gap-1">
                          <span>{fromLabel}</span>
                          <StudioIcon name="arrow-right" size="xs" />
                          <span className="text-[var(--gs-text-secondary)] font-medium">
                            {toLabel}
                          </span>
                        </span>
                      )}
                    </div>
                  )}

                  {step.detailMd && (
                    <p className="text-[12px] leading-relaxed gs-text-secondary whitespace-pre-wrap break-words pt-0.5">
                      {step.detailMd}
                    </p>
                  )}
                </div>
              );
            })
          )}
        </div>
      </section>

      {/* 3. 总控与子代理协作关系网 */}
      <section className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="gs-section-label text-[12px] text-[var(--gs-text)]">
            协作关系网
          </span>

          <QuietTabs
            variant="subtle"
            height="compact"
            ariaLabel="切换协作关系视图"
            value={graphView}
            onChange={setGraphView}
            items={[
              {
                value: "svg",
                label: "关系图",
                icon: "git-branch",
                testId: "trace-graph-view-svg",
              },
              {
                value: "table",
                label: "关系表",
                icon: "table",
                testId: "trace-graph-view-table",
              },
            ]}
          />
        </div>

        {graphView === "svg" ? (
          <div
            data-testid="trace-collaboration-network"
            className="gs-trace-canvas rounded-[10px] gs-ring-hairline p-2.5 space-y-2.5 overflow-hidden"
          >
            <svg
              role="img"
              aria-label="总控与子代理协作关系网"
              viewBox={`0 0 ${layout.width} ${layout.height}`}
              preserveAspectRatio="xMidYMin meet"
              className="block w-full max-w-full h-auto"
            >
              <defs>
                <marker
                  id="trace-arrow-accent"
                  viewBox="0 0 10 10"
                  refX="8"
                  refY="5"
                  markerWidth="6"
                  markerHeight="6"
                  orient="auto"
                >
                  <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--gs-accent)" />
                </marker>
                <marker
                  id="trace-arrow-muted"
                  viewBox="0 0 10 10"
                  refX="8"
                  refY="5"
                  markerWidth="6"
                  markerHeight="6"
                  orient="auto"
                >
                  <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--gs-text-muted)" />
                </marker>
                <marker
                  id="trace-arrow-warning"
                  viewBox="0 0 10 10"
                  refX="8"
                  refY="5"
                  markerWidth="6"
                  markerHeight="6"
                  orient="auto"
                >
                  <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--gs-warning)" />
                </marker>
                <marker
                  id="trace-arrow-success"
                  viewBox="0 0 10 10"
                  refX="8"
                  refY="5"
                  markerWidth="6"
                  markerHeight="6"
                  orient="auto"
                >
                  <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--gs-success)" />
                </marker>
              </defs>

              {/* 有向协作连线 */}
              {edgeRenderItems.map(({ edge, pathD, labelX, labelY }) => {
                const style = getEdgeStyle(edge.kind);
                const related =
                  !selectedNodeId ||
                  edge.fromNodeId === selectedNodeId ||
                  edge.toNodeId === selectedNodeId;
                const pillText =
                  edge.count > 1 ? `${edge.label} ×${edge.count}` : edge.label;
                const pillW = Math.max(48, pillText.length * 9.5 + 16);

                return (
                  <g
                    key={edge.id}
                    data-testid={`collab-edge-${edge.id}`}
                    opacity={related ? 1 : 0.22}
                  >
                    <title>
                      {`${edge.label}（${edge.count}次）：${edge.latestSummary || getWorkerStatusLabel(edge.status)}`}
                    </title>
                    <path
                      d={pathD}
                      fill="none"
                      stroke={style.stroke}
                      strokeWidth={related ? 1.75 : 1.15}
                      strokeDasharray={style.dashArray}
                      markerEnd={`url(#${style.markerId})`}
                    />
                    <rect
                      x={labelX - pillW / 2}
                      y={labelY - 9.5}
                      width={pillW}
                      height={19}
                      rx={9.5}
                      fill="var(--gs-surface)"
                      stroke="var(--gs-border-strong)"
                      strokeWidth={0.9}
                    />
                    <text
                      x={labelX}
                      y={labelY + 3.5}
                      textAnchor="middle"
                      fill="var(--gs-text-secondary)"
                      fontSize={11}
                      fontWeight={500}
                    >
                      {pillText}
                    </text>
                  </g>
                );
              })}

              {/* 0 步空态轻量虚线待机连线 */}
              {edgeRenderItems.length === 0 && layout.positions.size >= 2
                ? (() => {
                    const ordered = Array.from(layout.positions.values()).sort(
                      (a, b) => a.layer - b.layer || a.x - b.x,
                    );
                    const fromPos = ordered[0]!;
                    const toPos = ordered[1]!;
                    const sameLayer = Math.abs(toPos.y - fromPos.y) < NODE_H * 0.5;
                    const x1 = sameLayer ? fromPos.x + layout.nodeWidth : fromPos.x + layout.nodeWidth / 2;
                    const y1 = sameLayer ? fromPos.y + NODE_H / 2 : fromPos.y + NODE_H;
                    const x2 = sameLayer ? toPos.x : toPos.x + layout.nodeWidth / 2;
                    const y2 = sameLayer ? toPos.y + NODE_H / 2 : toPos.y;
                    const midX = (x1 + x2) / 2;
                    const midY = (y1 + y2) / 2;
                    return (
                      <g data-testid="trace-standby-edge">
                        <line
                          x1={x1}
                          y1={y1}
                          x2={x2}
                          y2={y2}
                          stroke="var(--gs-border-strong)"
                          strokeWidth={1.25}
                          strokeDasharray="4 4"
                          markerEnd="url(#trace-arrow-muted)"
                        />
                        <rect
                          x={midX - 30}
                          y={midY - 9.5}
                          width={60}
                          height={19}
                          rx={9.5}
                          fill="var(--gs-surface)"
                          stroke="var(--gs-border-strong)"
                          strokeWidth={0.9}
                        />
                        <text
                          x={midX}
                          y={midY + 3.5}
                          textAnchor="middle"
                          fill="var(--gs-text-muted)"
                          fontSize={11}
                          fontWeight={500}
                        >
                          待机就绪
                        </text>
                      </g>
                    );
                  })()
                : null}

              {/* 协作节点 */}
              {Array.from(layout.positions.values()).map(({ node, x, y }) => {
                const selected = selectedNodeId === node.id;
                const dimmed =
                  Boolean(selectedNodeId) &&
                  !selected &&
                  !(effectiveTrace.edges ?? []).some(
                    (e) =>
                      (e.fromNodeId === selectedNodeId && e.toNodeId === node.id) ||
                      (e.toNodeId === selectedNodeId && e.fromNodeId === node.id),
                  );
                const statusColor = getNodeStrokeToken(node.status);
                const titleLine =
                  node.kind === "worker"
                    ? `${node.roleLabel} · ${node.taskTitle ?? ""}`
                    : node.label;
                const runtimeLine =
                  node.kind === "user" || node.agentId === "human"
                    ? node.effectiveModelLabel || "人类指令"
                    : `${node.agentId} · ${node.effectiveModelLabel}`;
                const effTierLabel =
                  node.kind === "worker" ? formatEffectiveTierLabel(node) : null;
                const effEffort =
                  node.modelEffort ?? node.dispatchDecision?.selected?.effort ?? null;
                const metaLine =
                  node.kind === "worker"
                    ? `${getWorkerStatusLabel(node.status)}${effTierLabel ? ` · ${effTierLabel}` : ""}${effEffort ? ` · ${effEffort}` : ""}`
                    : node.kind === "coordinator"
                      ? `主代理 · ${getWorkerStatusLabel(node.status)}`
                      : "需求发起人";

                return (
                  <g
                    key={node.id}
                    data-testid={`collab-node-${node.id}`}
                    role="button"
                    tabIndex={0}
                    aria-pressed={selected}
                    onClick={() => toggleNodeFilter(node.id)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        toggleNodeFilter(node.id);
                      }
                    }}
                    className="cursor-pointer"
                    opacity={dimmed ? 0.38 : 1}
                  >
                    <rect
                      x={x}
                      y={y}
                      width={layout.nodeWidth}
                      height={NODE_H}
                      rx={13}
                      fill={
                        selected
                          ? "var(--gs-surface-elevated)"
                          : "var(--gs-surface)"
                      }
                      stroke={selected ? "var(--gs-accent)" : "var(--gs-border-strong)"}
                      strokeWidth={selected ? 2 : 1}
                    />
                    <circle
                      cx={x + 15}
                      cy={y + 20}
                      r={3.5}
                      fill={statusColor}
                    />
                    <text
                      x={x + 24}
                      y={y + 23.5}
                      fill="var(--gs-text)"
                      fontSize={11}
                      fontWeight={600}
                    >
                      {truncateLabel(titleLine, layout.maxCols >= 2 ? 12 : 14)}
                    </text>
                    <text
                      x={x + 12}
                      y={y + 42}
                      fill="var(--gs-text-secondary)"
                      fontSize={11}
                      fontFamily="var(--gs-font-mono)"
                    >
                      {truncateLabel(runtimeLine, layout.maxCols >= 2 ? 18 : 21)}
                    </text>
                    <text
                      x={x + 12}
                      y={y + 59}
                      fill="var(--gs-text-muted)"
                      fontSize={11}
                    >
                      {truncateLabel(metaLine, layout.maxCols >= 2 ? 17 : 20)}
                    </text>
                  </g>
                );
              })}
            </svg>

            <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1.5 px-1.5 pt-2.5 pb-0.5 border-t border-[var(--gs-hairline)] text-[11px] gs-text-muted">
              <span className="inline-flex items-center gap-1.5">
                <span className="inline-block h-0.5 w-3 rounded-full bg-[var(--gs-accent)]" />
                <span>派发</span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="inline-block h-0 w-3 border-t border-dashed border-[var(--gs-text-muted)]" />
                <span>依赖</span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="inline-block h-0.5 w-3 rounded-full bg-[var(--gs-warning)]" />
                <span>请示/纠偏</span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="inline-block h-0.5 w-3 rounded-full bg-[var(--gs-success)]" />
                <span>交付</span>
              </span>
              <span className="ml-auto text-[var(--muted-foreground,var(--gs-text-muted))]">点击节点筛选</span>
            </div>
          </div>
        ) : (
          <div
            data-testid="trace-edges-table"
            className="space-y-2"
          >
            <div className="gs-wiki-search-shell relative flex items-center rounded-[8px] px-2.5">
              <StudioIcon name="search" size="sm" tone="muted" />
              <input
                type="text"
                data-testid="trace-edges-search"
                value={edgeSearch}
                onChange={(e) => setEdgeSearch(e.target.value)}
                placeholder="检索执行体、协作动作或摘要…"
                className="w-full bg-transparent px-2 py-1.5 text-xs text-[var(--gs-text)] placeholder:text-[var(--muted-foreground,var(--gs-text-muted))] focus:outline-none"
              />
            </div>

            {filteredEdges.length === 0 ? (
              <div className="py-5 text-center text-[12px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                暂无匹配的协作关系边。
              </div>
            ) : (
              <div
                ref={edgesScrollRef}
                className="divide-y divide-[var(--border,var(--gs-hairline))] max-h-60 overflow-y-auto overflow-x-hidden gs-scroll-chain-y gs-scroll-feather"
              >
                {filteredEdges.map((edge) => {
                  const fromNode = nodeMap.get(edge.fromNodeId);
                  const toNode = nodeMap.get(edge.toNodeId);
                  return (
                    <div
                      key={edge.id}
                      role="button"
                      tabIndex={0}
                      onClick={() => toggleNodeFilter(edge.toNodeId)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          toggleNodeFilter(edge.toNodeId);
                        }
                      }}
                      className="cursor-pointer rounded-[6px] px-2 py-2 text-xs hover:bg-[var(--surface-hover,var(--gs-surface-hover))] transition space-y-1"
                    >
                      <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                        <span className="min-w-0 truncate max-w-[140px] font-semibold text-[var(--gs-text)]">
                          {fromNode?.roleLabel ?? edge.fromNodeId}
                        </span>
                        <StudioIcon name="arrow-right" size="xs" tone="muted" className="shrink-0" />
                        <span className="max-w-[160px] truncate text-[11px] font-medium text-[var(--muted-foreground,var(--gs-text-secondary))]">
                          {edge.label}
                          {edge.count > 1 ? ` ×${edge.count}` : ""}
                        </span>
                        <StudioIcon name="arrow-right" size="xs" tone="muted" className="shrink-0" />
                        <span className="min-w-0 truncate max-w-[140px] font-semibold text-[var(--gs-text)]">
                          {toNode?.roleLabel ?? edge.toNodeId}
                        </span>
                        <span className="ml-auto text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                          {getWorkerStatusLabel(edge.status)}
                        </span>
                      </div>
                      {edge.latestSummary && (
                        <p className="text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))] line-clamp-2 leading-relaxed">
                          {edge.latestSummary}
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </section>

      {/* 4. 执行体与模型阵容（主代理 + 子代理按最新在前排布） */}
      <section className="space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <span className="gs-section-label text-[12px] text-[var(--gs-text)]">
            参与执行体
          </span>
          <span className="text-[11px] gs-text-muted tabular-nums">
            1 主代理 · {workerNodes.length} 子代理
          </span>
        </div>

        <div className="divide-y divide-[var(--border,var(--gs-hairline))] border-t border-[var(--border,var(--gs-hairline))]">
          {/* 主代理行 */}
          <div
            role="button"
            tabIndex={0}
            data-testid="trace-coordinator-card"
            onClick={() => toggleNodeFilter("coordinator")}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                toggleNodeFilter("coordinator");
              }
            }}
            className={`cursor-pointer px-1.5 py-2.5 transition space-y-1 ${
              selectedNodeId === "coordinator"
                ? "bg-[var(--surface-selected,var(--gs-surface-hover))]"
                : "hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <StatusDot tone={coordinatorTone} size={7} />
                <StudioIcon name="bot" size="sm" tone="secondary" />
                <span className="text-[12px] font-semibold text-[var(--gs-text)]">
                  主代理 · 总控
                </span>
              </div>
              <span className="text-[11px] font-medium gs-text-muted shrink-0">
                {getWorkerStatusLabel(effectiveTrace.coordinator.status)}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 pl-[15px] text-[11px] min-w-0">
              <span className="max-w-full break-all font-mono text-[var(--gs-text-secondary)]">
                {effectiveTrace.coordinator.agentId}
              </span>
              <span aria-hidden="true" className="gs-text-muted opacity-40">
                ·
              </span>
              <span className="max-w-full break-all font-mono gs-text-muted">
                {effectiveTrace.coordinator.effectiveModelLabel}
              </span>
              <span className="text-[11px] gs-text-muted ml-auto">
                {MODEL_SOURCE_LABELS[effectiveTrace.coordinator.modelSource]}
              </span>
            </div>
          </div>

          {/* 子代理列表（最新在前） */}
          {workerNodes.length === 0 ? (
            <div className="py-4 text-center text-[12px] text-[var(--muted-foreground,var(--gs-text-muted))]">
              当前批次暂无后台子代理。
            </div>
          ) : (
            workerNodes.map((node) => {
              const selected = selectedNodeId === node.id;
              const durationLabel = formatDurationMs(node.durationMs);
              const tone = getWorkerStatusTone(node.status);
              const effTierLabel = formatEffectiveTierLabel(node);
              const effEffort =
                node.modelEffort ?? node.dispatchDecision?.selected?.effort ?? null;
              const matchedCaps =
                node.dispatchDecision?.selected?.matchedCapabilities ?? [];
              const decisionSummary = node.dispatchDecision?.reasonSummary ?? null;
              const metaParts: string[] = [];
              if (node.dispatchDecision?.selected?.poolRank) {
                metaParts.push(`#${node.dispatchDecision.selected.poolRank}`);
              }
              if (effTierLabel) metaParts.push(effTierLabel);
              if (node.dispatchDecision?.selected?.videoGenVia === "native_model") {
                metaParts.push("原生生视频");
              }
              if (node.dispatchDecision?.selected?.videoGenVia === "cli_tool") {
                metaParts.push("CLI 视频工具");
              }
              if (effEffort) metaParts.push(`推理: ${effEffort}`);
              metaParts.push(MODEL_SOURCE_LABELS[node.modelSource]);
              if (durationLabel) metaParts.push(durationLabel);

              return (
                <div
                  key={node.id}
                  role="button"
                  tabIndex={0}
                  data-testid={
                    node.jobId
                      ? `trace-worker-card-${node.jobId}`
                      : `trace-worker-card-${node.id}`
                  }
                  onClick={() => toggleNodeFilter(node.id)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      toggleNodeFilter(node.id);
                    }
                  }}
                  className={`cursor-pointer px-1.5 py-2.5 transition space-y-1 ${
                    selected
                      ? "bg-[var(--surface-selected,var(--gs-surface-hover))]"
                      : "hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <StatusDot tone={tone} size={7} />
                      <span className="text-[11px] font-medium gs-text-muted shrink-0">
                        {node.roleLabel}
                      </span>
                      <span aria-hidden="true" className="text-[11px] gs-text-muted opacity-40 shrink-0">
                        ·
                      </span>
                      <span className="truncate text-[12px] font-medium text-[var(--gs-text)]">
                        {node.taskTitle ?? node.label}
                      </span>
                    </div>
                    <span className="text-[11px] font-medium gs-text-muted shrink-0">
                      {getWorkerStatusLabel(node.status)}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-1.5 pl-[13px] text-[11px]">
                    <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 min-w-0 gs-text-muted">
                      <span className="font-mono text-[var(--gs-text-secondary)]">
                        {node.agentId}
                      </span>
                      <span aria-hidden="true" className="opacity-40">
                        ·
                      </span>
                      <span className="font-mono">
                        {node.effectiveModelLabel}
                      </span>
                      {metaParts.map((part) => (
                        <span key={part} className="inline-flex items-center gap-1.5 tabular-nums">
                          <span aria-hidden="true" className="opacity-40">
                            ·
                          </span>
                          <span>{part}</span>
                        </span>
                      ))}
                      {node.attemptNo && node.attemptNo > 1 && (
                        <span className="gs-status-text-warning font-medium tabular-nums">
                          · 自愈#{node.attemptNo}
                        </span>
                      )}
                    </div>

                    {node.jobId && node.jobId !== focusedJobId && (
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onOpenJobReport(node.jobId!);
                          }}
                          className="gs-btn-ghost inline-flex items-center gap-1 rounded-[6px] border-0 px-1.5 py-0.5 text-[11px] font-medium"
                        >
                          <StudioIcon name="file-text" size="xs" />
                          <span>报告</span>
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onOpenJobLogs(node.jobId!);
                          }}
                          className="gs-btn-ghost inline-flex items-center gap-1 rounded-[6px] border-0 px-1.5 py-0.5 text-[11px] font-medium"
                        >
                          <StudioIcon name="terminal" size="xs" />
                          <span>日志</span>
                        </button>
                      </div>
                    )}
                  </div>
                  {(matchedCaps.length > 0 || decisionSummary) && (
                    <div
                      data-testid={`trace-worker-decision-${node.jobId ?? node.id}`}
                      className="space-y-0.5 pl-[13px] pt-0.5 text-[11px] gs-text-muted"
                    >
                      {matchedCaps.length > 0 && (
                        <div className="leading-snug">
                          {matchedCaps
                            .map((cap) => getModelCapabilityShortLabel(cap))
                            .join(" · ")}
                        </div>
                      )}
                      {decisionSummary && (
                        <p
                          title={decisionSummary}
                          className="line-clamp-2 leading-snug"
                        >
                          {decisionSummary}
                        </p>
                      )}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </section>
    </div>
  );
}

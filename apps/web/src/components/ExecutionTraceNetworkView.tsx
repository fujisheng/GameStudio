import { useEffect, useMemo, useState } from "react";
import { StudioIcon } from "./icons";
import { StatusSignalIndicator } from "./ui/StatusSignalIndicator";
import { StudioHelpTip } from "./ui/StudioHelpTip";
import { StudioSelect } from "./ui/StudioSelect";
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
import { resolveWorkerJobSignal } from "../lib/status-signals";
import { getStatusBadgeClass } from "../lib/theme-tokens";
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
      badgeClass: string;
      dotClass: string;
    }
  >
> = {
  user_request: {
    label: "发起需求",
    category: "dispatch",
    badgeClass: "gs-badge gs-badge-neutral",
    dotClass: "gs-dot-neutral",
  },
  coordinator_plan_start: {
    label: "总控规划",
    category: "dispatch",
    badgeClass: "gs-badge gs-badge-neutral",
    dotClass: "gs-dot-neutral",
  },
  coordinator_plan_done: {
    label: "规划落盘",
    category: "dispatch",
    badgeClass: "gs-badge gs-badge-neutral",
    dotClass: "gs-dot-neutral",
  },
  coordinator_handoff: {
    label: "总控交接",
    category: "collab",
    badgeClass: "gs-badge gs-badge-neutral",
    dotClass: "gs-dot-neutral",
  },
  worker_queued: {
    label: "入队等待",
    category: "dispatch",
    badgeClass: "gs-badge gs-badge-neutral",
    dotClass: "gs-dot-neutral",
  },
  worker_started: {
    label: "子代理启动",
    category: "dispatch",
    badgeClass: "gs-badge gs-badge-neutral",
    dotClass: "gs-dot-neutral",
  },
  worker_question: {
    label: "请示确认",
    category: "collab",
    badgeClass: "gs-badge gs-badge-warning",
    dotClass: "gs-dot-warning",
  },
  decision_resolved: {
    label: "决策拍板",
    category: "collab",
    badgeClass: "gs-badge gs-badge-warning",
    dotClass: "gs-dot-warning",
  },
  worker_steer: {
    label: "纠偏插话",
    category: "collab",
    badgeClass: "gs-badge gs-badge-warning",
    dotClass: "gs-dot-warning",
  },
  worker_handoff: {
    label: "跨 CLI 接力",
    category: "collab",
    badgeClass: "gs-badge gs-badge-neutral",
    dotClass: "gs-dot-neutral",
  },
  worker_consult: {
    label: "专家会诊",
    category: "collab",
    badgeClass: "gs-badge gs-badge-neutral",
    dotClass: "gs-dot-neutral",
  },
  worker_review: {
    label: "异构盲审",
    category: "collab",
    badgeClass: "gs-badge gs-badge-neutral",
    dotClass: "gs-dot-neutral",
  },
  worker_delegate: {
    label: "分段接棒",
    category: "collab",
    badgeClass: "gs-badge gs-badge-neutral",
    dotClass: "gs-dot-neutral",
  },
  watchdog_probe: {
    label: "巡检探活",
    category: "dispatch",
    badgeClass: "gs-badge gs-badge-neutral",
    dotClass: "gs-dot-neutral",
  },
  gate_checked: {
    label: "确定性门禁",
    category: "report",
    badgeClass: "gs-badge gs-badge-neutral",
    dotClass: "gs-dot-neutral",
  },
  worker_auto_heal: {
    label: "自愈重派",
    category: "dispatch",
    badgeClass: "gs-badge gs-badge-warning",
    dotClass: "gs-dot-warning",
  },
  worker_retry: {
    label: "手动续跑",
    category: "dispatch",
    badgeClass: "gs-badge gs-badge-neutral",
    dotClass: "gs-dot-neutral",
  },
  worker_completed: {
    label: "交付完成",
    category: "report",
    badgeClass: "gs-badge gs-badge-neutral",
    dotClass: "bg-[var(--gs-text-secondary)]",
  },
  worker_failed: {
    label: "执行失败",
    category: "report",
    badgeClass: "gs-badge gs-badge-danger",
    dotClass: "gs-dot-danger",
  },
  worker_stopped: {
    label: "已停止",
    category: "report",
    badgeClass: "gs-badge gs-badge-neutral",
    dotClass: "gs-dot-warning",
  },
  inbox_message: {
    label: "ACP 回执",
    category: "collab",
    badgeClass: "gs-badge gs-badge-neutral",
    dotClass: "gs-dot-neutral",
  },
  outcome_synthesized: {
    label: "汇总交付",
    category: "report",
    badgeClass: "gs-badge gs-badge-neutral",
    dotClass: "bg-[var(--gs-text-secondary)]",
  },
};

const SOURCE_LABELS: Readonly<Record<ExecutionTraceStep["source"], string>> = {
  persisted: "实时",
  orca_inbox: "回执",
  synthesized: "归档",
};

const NODE_W = 172;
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
        width: 356,
        height: 168,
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
    const width = Math.max(
      356,
      PAD * 2 + maxCols * NODE_W + Math.max(0, maxCols - 1) * COL_GAP,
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
        layerNodes.length * NODE_W + Math.max(0, layerNodes.length - 1) * COL_GAP;
      const startX = Math.max(PAD, Math.round((width - rowContentWidth) / 2));
      const y = PAD + layerIdx * (NODE_H + ROW_GAP);

      layerNodes.forEach((node, colIdx) => {
        positions.set(node.id, {
          node,
          x: startX + colIdx * (NODE_W + COL_GAP),
          y,
          layer: layerIdx,
        });
      });
    });

    return { positions, width, height };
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

        const fromCx = fromPos.x + NODE_W / 2;
        const fromCy = fromPos.y + NODE_H / 2;
        const toCx = toPos.x + NODE_W / 2;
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
          x1 = fromPos.x + NODE_W;
          x2 = toPos.x;
        } else {
          x1 = fromPos.x;
          x2 = toPos.x + NODE_W;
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
          className="gs-btn-ghost inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-[11px] font-medium"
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
          <p className="text-[11.5px] gs-text-muted leading-relaxed">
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
      <div className="gs-card flex items-center justify-between gap-2 rounded-xl border p-2 text-xs">
        <div className="flex items-center gap-2 min-w-0 flex-1">
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[var(--gs-surface-subtle)] text-[var(--gs-text-secondary)]">
            <StudioIcon name={isTaskFocused ? "network" : "layers"} size="sm" />
          </span>
          {isTaskFocused ? (
            <span className="text-[11.5px] font-medium text-[var(--gs-text-secondary)] truncate">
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
            <span className="text-[11.5px] font-medium gs-text-secondary">
              全项目协作轨迹
            </span>
          )}
        </div>
        <button
          type="button"
          data-testid="trace-refresh-button"
          onClick={onRefresh}
          title="刷新协作轨迹"
          className="gs-btn-ghost inline-flex h-7 items-center gap-1 rounded-lg border px-2.5 text-[11px] font-medium shrink-0"
        >
          <StudioIcon name="refresh" size="xs" spin={loading} />
          <span>刷新</span>
        </button>
      </div>

      {/* 2. 完整执行步骤（最新在前，从上往下优先呈现） */}
      <section className="space-y-2.5">
        <div
          data-testid="trace-mobile-timeline"
          className="flex flex-wrap items-center justify-between gap-2"
        >
          <div className="inline-flex items-center gap-1.5">
            <span className="gs-section-label text-[11.5px] text-[var(--gs-text-strong)]">
              执行轨迹
            </span>
            <StudioHelpTip
              testId="trace-collab-help"
              title={UI_HELP_COPY.traceCollabSteps.title}
              content={UI_HELP_COPY.traceCollabSteps.body}
            />
            <span className="gs-badge gs-badge-neutral px-1.5 py-0.5 text-[10px]">
              最新在前
            </span>
          </div>
          <span className="text-[11px] gs-text-muted tabular-nums">
            {filteredSteps.length === effectiveTrace.steps.length
              ? `${effectiveTrace.steps.length} 步`
              : `${filteredSteps.length} / ${effectiveTrace.steps.length} 步`}
          </span>
        </div>

        <div className="gs-wiki-category-tray flex flex-wrap gap-1 rounded-xl text-[11px]">
          {(
            [
              ["all", "全部"],
              ["dispatch", "派发"],
              ["collab", "协作"],
              ["report", "交付与门禁"],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              data-active={stepCategory === key ? "true" : "false"}
              onClick={() => setStepCategory(key)}
              className="gs-wiki-category-tab flex-1 rounded-lg px-2 py-1 text-center font-medium"
            >
              {label}
            </button>
          ))}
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
            <div className="gs-empty-state py-6 text-[11.5px] gs-text-muted">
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
                  className={`relative rounded-xl border p-3 space-y-1.5 text-xs transition ${
                    isLatestStep
                      ? "gs-card border-[var(--gs-border-strong)]"
                      : "gs-surface border-[var(--gs-border)]"
                  }`}
                >
                  <span
                    aria-hidden="true"
                    className={`gs-timeline-node ${kindMeta.dotClass}`}
                  />

                  <div className="flex items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                      <span className="font-mono text-[10px] font-semibold gs-text-muted tabular-nums">
                        #{step.seq}
                      </span>
                      <span
                        className={`${kindMeta.badgeClass} px-1.5 py-0.5 text-[10px]`}
                      >
                        {kindMeta.label}
                      </span>
                      <span className="text-[11px] font-semibold text-[var(--gs-text-secondary)]">
                        {step.actorRole}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 text-[10px] gs-text-muted shrink-0 tabular-nums">
                      <span>{SOURCE_LABELS[step.source]}</span>
                      <span className="opacity-40">·</span>
                      <span className="font-mono">{formatClock(step.timestamp)}</span>
                    </div>
                  </div>

                  <div className="text-[12.5px] font-semibold leading-snug text-[var(--gs-text)] tracking-[-0.01em]">
                    {step.title}
                  </div>

                  {(step.agentId || toLabel) && (
                    <div className="flex flex-wrap items-center gap-1.5 text-[10.5px] gs-text-muted">
                      {step.agentId && (
                        <span className="max-w-full break-all rounded-md bg-[var(--gs-surface-subtle)] border border-[var(--gs-hairline)] px-1.5 py-0.5 font-mono text-[var(--gs-text-secondary)]">
                          {step.agentId}
                          {step.effectiveModelLabel
                            ? ` · ${step.effectiveModelLabel}`
                            : ""}
                        </span>
                      )}
                      {step.modelTier && (
                        <span className="rounded-md bg-[var(--gs-surface-subtle)] px-1.5 py-0.5 font-mono text-[10px] uppercase gs-text-muted">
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
                    <p className="text-[11.5px] leading-relaxed gs-text-secondary whitespace-pre-wrap break-words pt-0.5">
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
          <span className="gs-section-label text-[11.5px] text-[var(--gs-text)]">
            协作关系网
          </span>

          <div className="gs-wiki-category-tray inline-flex items-center gap-0.5 rounded-lg text-[11px]">
            <button
              type="button"
              data-testid="trace-graph-view-svg"
              data-active={graphView === "svg" ? "true" : "false"}
              onClick={() => setGraphView("svg")}
              className="gs-wiki-category-tab inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-medium"
            >
              <StudioIcon name="git-branch" size="xs" />
              <span>关系图</span>
            </button>
            <button
              type="button"
              data-testid="trace-graph-view-table"
              data-active={graphView === "table" ? "true" : "false"}
              onClick={() => setGraphView("table")}
              className="gs-wiki-category-tab inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-medium"
            >
              <StudioIcon name="table" size="xs" />
              <span>关系表</span>
            </button>
          </div>
        </div>

        {graphView === "svg" ? (
          <div
            data-testid="trace-collaboration-network"
            className="gs-trace-canvas rounded-2xl p-2.5 space-y-2.5 overflow-x-auto"
          >
            <svg
              role="img"
              aria-label="总控与子代理协作关系网"
              width={layout.width}
              height={layout.height}
              viewBox={`0 0 ${layout.width} ${layout.height}`}
              className="block min-w-full"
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
                      fontSize={9.5}
                      fontWeight={550}
                    >
                      {pillText}
                    </text>
                  </g>
                );
              })}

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
                const runtimeLine = `${node.agentId} · ${node.effectiveModelLabel}`;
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
                      width={NODE_W}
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
                    {/* 左侧语义状态导轨 */}
                    <rect
                      x={x + 1}
                      y={y + 10}
                      width={3}
                      height={NODE_H - 20}
                      rx={1.5}
                      fill={statusColor}
                    />
                    <circle
                      cx={x + 16}
                      cy={y + 20}
                      r={3.2}
                      fill={statusColor}
                    />
                    <text
                      x={x + 25}
                      y={y + 23.5}
                      fill="var(--gs-text)"
                      fontSize={11}
                      fontWeight={620}
                    >
                      {truncateLabel(titleLine, 14)}
                    </text>
                    <text
                      x={x + 13}
                      y={y + 42}
                      fill="var(--gs-text-secondary)"
                      fontSize={9.8}
                      fontFamily="var(--gs-font-mono)"
                    >
                      {truncateLabel(runtimeLine, 22)}
                    </text>
                    <text
                      x={x + 13}
                      y={y + 58}
                      fill="var(--gs-text-muted)"
                      fontSize={9.5}
                    >
                      {truncateLabel(metaLine, 22)}
                    </text>
                  </g>
                );
              })}
            </svg>

            <div className="flex flex-wrap items-center gap-3 px-1.5 pt-1 border-t border-[var(--gs-hairline)] text-[10px] gs-text-muted">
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
              <span className="ml-auto opacity-80">点击节点筛选</span>
            </div>
          </div>
        ) : (
          <div
            data-testid="trace-edges-table"
            className="gs-card rounded-2xl border p-3 space-y-2.5"
          >
            <div className="gs-wiki-search-shell relative flex items-center rounded-xl px-2.5">
              <StudioIcon name="search" size="sm" tone="muted" />
              <input
                type="text"
                data-testid="trace-edges-search"
                value={edgeSearch}
                onChange={(e) => setEdgeSearch(e.target.value)}
                placeholder="检索执行体、协作动作或摘要…"
                className="w-full bg-transparent px-2 py-1.5 text-xs text-[var(--gs-text)] placeholder:gs-text-muted focus:outline-none"
              />
            </div>

            {filteredEdges.length === 0 ? (
              <div className="py-5 text-center text-[11.5px] gs-text-muted">
                暂无匹配的协作关系边。
              </div>
            ) : (
              <div
                ref={edgesScrollRef}
                className="gs-stack-tight max-h-60 overflow-y-auto overflow-x-hidden gs-scroll-pane gs-scroll-feather"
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
                      className="gs-surface-subtle cursor-pointer rounded-xl border border-[var(--gs-hairline)] px-3 py-2 text-xs hover:border-[var(--gs-border-strong)] transition space-y-1"
                    >
                      <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                        <span className="min-w-0 truncate max-w-[140px] font-semibold text-[var(--gs-text)]">
                          {fromNode?.roleLabel ?? edge.fromNodeId}
                        </span>
                        <StudioIcon name="arrow-right" size="xs" tone="muted" className="shrink-0" />
                        <span className="gs-badge gs-badge-neutral gs-badge-clamp max-w-[160px] px-1.5 py-0.5 text-[10px]">
                          {edge.label}
                          {edge.count > 1 ? ` ×${edge.count}` : ""}
                        </span>
                        <StudioIcon name="arrow-right" size="xs" tone="muted" className="shrink-0" />
                        <span className="min-w-0 truncate max-w-[140px] font-semibold text-[var(--gs-text)]">
                          {toNode?.roleLabel ?? edge.toNodeId}
                        </span>
                        <span className="ml-auto text-[10px] gs-text-muted">
                          {getWorkerStatusLabel(edge.status)}
                        </span>
                      </div>
                      {edge.latestSummary && (
                        <p className="text-[11px] gs-text-muted line-clamp-2 leading-relaxed">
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
          <span className="gs-section-label text-[11.5px] text-[var(--gs-text)]">
            参与执行体
          </span>
          <span className="text-[11px] gs-text-muted tabular-nums">
            1 主代理 · {workerNodes.length} 子代理
          </span>
        </div>

        {/* 主代理卡 */}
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
          className={`gs-card cursor-pointer rounded-xl border p-3 transition space-y-2 ${
            selectedNodeId === "coordinator"
              ? "border-[var(--gs-accent)] bg-[var(--gs-surface-elevated)]"
              : "hover:border-[var(--gs-border-strong)]"
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <StatusSignalIndicator
                signal={resolveWorkerJobSignal(effectiveTrace.coordinator.status)}
                size="sm"
                showQuietIcon
              />
              <StudioIcon name="bot" size="sm" tone="secondary" />
              <span className="text-xs font-semibold text-[var(--gs-text)]">
                主代理 · 总控
              </span>
            </div>
            <span
              className={`${getStatusBadgeClass(coordinatorTone)} px-2 py-0.5 text-[10px]`}
            >
              {getWorkerStatusLabel(effectiveTrace.coordinator.status)}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 text-[11px] min-w-0">
            <span className="max-w-full break-all rounded-md bg-[var(--gs-surface-subtle)] border border-[var(--gs-hairline)] px-2 py-0.5 font-mono font-medium text-[var(--gs-text)]">
              {effectiveTrace.coordinator.agentId}
            </span>
            <span className="max-w-full break-all rounded-md bg-[var(--gs-surface-subtle)] border border-[var(--gs-hairline)] px-2 py-0.5 font-mono text-[var(--gs-text-secondary)]">
              {effectiveTrace.coordinator.effectiveModelLabel}
            </span>
            <span className="text-[10px] gs-text-muted ml-auto">
              {MODEL_SOURCE_LABELS[effectiveTrace.coordinator.modelSource]}
            </span>
          </div>
        </div>

        {/* 子代理列表（最新在前） */}
        {workerNodes.length === 0 ? (
          <div className="gs-empty-state py-4 text-[11.5px] gs-text-muted">
            当前批次暂无后台子代理。
          </div>
        ) : (
          <div className="gs-stack-tight">
            {workerNodes.map((node) => {
              const selected = selectedNodeId === node.id;
              const durationLabel = formatDurationMs(node.durationMs);
              const tone = getWorkerStatusTone(node.status);
              const effTierLabel = formatEffectiveTierLabel(node);
              const effEffort =
                node.modelEffort ?? node.dispatchDecision?.selected?.effort ?? null;
              const matchedCaps =
                node.dispatchDecision?.selected?.matchedCapabilities ?? [];
              const decisionSummary = node.dispatchDecision?.reasonSummary ?? null;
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
                  className={`gs-card cursor-pointer rounded-xl border p-3 transition space-y-2 ${
                    selected
                      ? "border-[var(--gs-accent)] bg-[var(--gs-surface-elevated)]"
                      : "hover:border-[var(--gs-border-strong)]"
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <StatusSignalIndicator
                        signal={resolveWorkerJobSignal(node.status)}
                        showQuietIcon
                      />
                      <span className="rounded-md bg-[var(--gs-surface-subtle)] border border-[var(--gs-hairline)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--gs-text-secondary)] shrink-0">
                        {node.roleLabel}
                      </span>
                      <span className="truncate text-xs font-semibold text-[var(--gs-text)]">
                        {node.taskTitle ?? node.label}
                      </span>
                    </div>
                    <span
                      className={`${getStatusBadgeClass(tone)} px-1.5 py-0.5 text-[10px] shrink-0`}
                    >
                      {getWorkerStatusLabel(node.status)}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-1.5 text-[10.5px]">
                    <div className="flex flex-wrap items-center gap-1 min-w-0">
                      <span className="rounded-md bg-[var(--gs-surface-subtle)] px-1.5 py-0.5 font-mono text-[var(--gs-text)]">
                        {node.agentId}
                      </span>
                      <span className="rounded-md bg-[var(--gs-surface-subtle)] px-1.5 py-0.5 font-mono text-[var(--gs-text-secondary)]">
                        {node.effectiveModelLabel}
                      </span>
                      {node.dispatchDecision?.selected?.poolRank && (
                        <span className="gs-badge gs-badge-neutral px-1.5 py-0.5 text-[10px] tabular-nums">
                          #{node.dispatchDecision.selected.poolRank}
                        </span>
                      )}
                      {effTierLabel && (
                        <span className="gs-badge gs-badge-neutral px-1.5 py-0.5 text-[10px]">
                          {effTierLabel}
                        </span>
                      )}
                      {node.dispatchDecision?.selected?.videoGenVia === "native_model" && (
                        <span className="gs-badge gs-badge-neutral px-1.5 py-0.5 text-[10px]">
                          原生生视频
                        </span>
                      )}
                      {node.dispatchDecision?.selected?.videoGenVia === "cli_tool" && (
                        <span className="gs-badge gs-badge-neutral px-1.5 py-0.5 text-[10px]">
                          CLI 视频工具
                        </span>
                      )}
                      {effEffort && (
                        <span className="gs-badge gs-badge-neutral px-1.5 py-0.5 text-[10px]">
                          推理: {effEffort}
                        </span>
                      )}
                      <span className="text-[10px] gs-text-muted">
                        {MODEL_SOURCE_LABELS[node.modelSource]}
                      </span>
                      {durationLabel && (
                        <span className="gs-text-muted tabular-nums">
                          · {durationLabel}
                        </span>
                      )}
                      {node.attemptNo && node.attemptNo > 1 && (
                        <span className="gs-status-text-warning font-medium">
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
                          className="gs-btn-ghost inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10.5px] font-medium"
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
                          className="gs-btn-ghost inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10.5px] font-medium"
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
                      className="space-y-1 border-t border-[var(--gs-hairline)] pt-1.5 text-[10.5px]"
                    >
                      {matchedCaps.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1">
                          {matchedCaps.map((cap) => (
                            <span
                              key={cap}
                              className="gs-badge gs-badge-neutral px-1.5 py-0 text-[9.5px] leading-4"
                            >
                              {getModelCapabilityShortLabel(cap)}
                            </span>
                          ))}
                        </div>
                      )}
                      {decisionSummary && (
                        <p
                          title={decisionSummary}
                          className="gs-text-muted line-clamp-2 leading-snug"
                        >
                          {decisionSummary}
                        </p>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}

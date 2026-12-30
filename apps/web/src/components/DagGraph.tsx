import { useMemo } from "react";
import type { Task, TaskDependency, TaskStatus } from "@gamestudio/protocol";
import { TASK_STATUS_LABELS } from "../lib/format";

interface DagGraphProps {
  tasks: Task[];
  dependencies: TaskDependency[];
  selectedTaskId: string | null;
  onSelectTask: (taskId: string) => void;
}

const NODE_W = 204;
const NODE_H = 72;
const COL_GAP = 64;
const ROW_GAP = 22;
const PAD = 24;

function statusStrokeColor(status: TaskStatus): string {
  switch (status) {
    case "done":
      return "var(--gs-success)";
    case "in_progress":
    case "queued":
      return "var(--gs-terminal-text)";
    case "in_review":
      return "var(--gs-warning)";
    case "blocked":
    case "changes_requested":
      return "var(--gs-danger)";
    case "ready":
      return "var(--gs-terminal-muted)";
    default:
      return "var(--gs-border-strong)";
  }
}

export interface GenericDagNode {
  id: string;
  title: string;
  subtitle?: string;
  status: string;
  progressPct?: number;
}

export interface GenericDagEdge {
  fromId: string;
  toId: string;
}

export function GenericDagGraph({
  nodes,
  edges,
  selectedId,
  onSelect,
}: {
  nodes: GenericDagNode[];
  edges: GenericDagEdge[];
  selectedId?: string | null;
  onSelect: (id: string) => void;
}) {
  const layout = useMemo(() => {
    const nodeMap = new Map(nodes.map((n) => [n.id, n]));
    const upstreamMap = new Map<string, string[]>();
    for (const n of nodes) upstreamMap.set(n.id, []);
    for (const e of edges) {
      if (nodeMap.has(e.fromId) && nodeMap.has(e.toId)) {
        upstreamMap.get(e.toId)!.push(e.fromId);
      }
    }
    const memo = new Map<string, number>();
    const visiting = new Set<string>();
    const getLayer = (id: string): number => {
      if (memo.has(id)) return memo.get(id)!;
      if (visiting.has(id)) return 0;
      visiting.add(id);
      let maxUp = -1;
      for (const up of upstreamMap.get(id) ?? []) {
        maxUp = Math.max(maxUp, getLayer(up));
      }
      visiting.delete(id);
      const layer = maxUp + 1;
      memo.set(id, layer);
      return layer;
    };
    const byLayer = new Map<number, GenericDagNode[]>();
    for (const n of nodes) {
      const layer = getLayer(n.id);
      const list = byLayer.get(layer) ?? [];
      list.push(n);
      byLayer.set(layer, list);
    }
    const sorted = Array.from(byLayer.keys()).sort((a, b) => a - b);
    const positions = new Map<string, { x: number; y: number; node: GenericDagNode }>();
    let maxRows = 1;
    for (const layer of sorted) {
      const col = byLayer.get(layer) ?? [];
      maxRows = Math.max(maxRows, col.length);
      col.forEach((node, idx) => {
        positions.set(node.id, {
          x: PAD + layer * (NODE_W + COL_GAP),
          y: PAD + idx * (NODE_H + ROW_GAP),
          node,
        });
      });
    }
    const colCount = Math.max(1, sorted.length);
    return {
      positions,
      width: PAD * 2 + colCount * NODE_W + Math.max(0, colCount - 1) * COL_GAP,
      height: PAD * 2 + maxRows * NODE_H + Math.max(0, maxRows - 1) * ROW_GAP,
    };
  }, [nodes, edges]);

  if (nodes.length === 0) {
    return (
      <div className="rounded-2xl border border-dashed border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] p-8 text-center text-xs gs-text-muted">
        暂无依赖图节点。
      </div>
    );
  }

  return (
    <div className="overflow-auto gs-scroll-chain-both rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface)] p-2">
      <svg
        width={layout.width}
        height={layout.height}
        viewBox={`0 0 ${layout.width} ${layout.height}`}
      >
        {edges.map((e) => {
          const from = layout.positions.get(e.fromId);
          const to = layout.positions.get(e.toId);
          if (!from || !to) return null;
          const x1 = from.x + NODE_W;
          const y1 = from.y + NODE_H / 2;
          const x2 = to.x;
          const y2 = to.y + NODE_H / 2;
          const mx = (x1 + x2) / 2;
          return (
            <path
              key={`${e.fromId}->${e.toId}`}
              d={`M ${x1} ${y1} C ${mx} ${y1}, ${mx} ${y2}, ${x2} ${y2}`}
              fill="none"
              stroke="var(--gs-border-strong)"
              strokeWidth={1.5}
            />
          );
        })}
        {Array.from(layout.positions.values()).map(({ x, y, node }) => {
          const isSelected = selectedId === node.id;
          const stroke =
            node.status === "done"
              ? "var(--gs-success)"
              : node.status === "blocked" || node.status === "needs_you"
                ? "var(--gs-warning)"
                : isSelected
                  ? "var(--gs-accent)"
                  : "var(--gs-border-strong)";
          return (
            <g
              key={node.id}
              onClick={() => onSelect(node.id)}
              style={{ cursor: "pointer" }}
            >
              <rect
                x={x}
                y={y}
                width={NODE_W}
                height={NODE_H}
                rx={12}
                fill="var(--gs-surface-subtle)"
                stroke={stroke}
                strokeWidth={isSelected ? 2 : 1.2}
              />
              <text
                x={x + 12}
                y={y + 22}
                fill="var(--gs-text-muted)"
                fontSize={10}
              >
                {node.subtitle || node.status}
              </text>
              <text
                x={x + 12}
                y={y + 44}
                fill="var(--gs-text)"
                fontSize={12}
                fontWeight={600}
              >
                {node.title.length > 18 ? `${node.title.slice(0, 17)}…` : node.title}
              </text>
              {typeof node.progressPct === "number" && (
                <>
                  <rect
                    x={x + 12}
                    y={y + 56}
                    width={NODE_W - 24}
                    height={4}
                    rx={2}
                    fill="var(--gs-border)"
                  />
                  <rect
                    x={x + 12}
                    y={y + 56}
                    width={Math.round(((NODE_W - 24) * Math.min(100, node.progressPct)) / 100)}
                    height={4}
                    rx={2}
                    fill={stroke}
                  />
                </>
              )}
            </g>
          );
        })}
      </svg>
    </div>
  );
}

export function DagGraph({
  tasks,
  dependencies,
  selectedTaskId,
  onSelectTask,
}: DagGraphProps) {
  const layout = useMemo(() => {
    const taskMap = new Map(tasks.map((t) => [t.id, t]));
    const upstreamMap = new Map<string, string[]>();
    for (const task of tasks) {
      upstreamMap.set(task.id, []);
    }
    for (const dep of dependencies) {
      if (taskMap.has(dep.taskId) && taskMap.has(dep.dependsOnTaskId)) {
        upstreamMap.get(dep.taskId)!.push(dep.dependsOnTaskId);
      }
    }

    const layerMemo = new Map<string, number>();
    const visiting = new Set<string>();

    const getLayer = (taskId: string): number => {
      if (layerMemo.has(taskId)) {
        return layerMemo.get(taskId)!;
      }
      if (visiting.has(taskId)) {
        return 0;
      }
      visiting.add(taskId);
      const ups = upstreamMap.get(taskId) ?? [];
      let maxUp = -1;
      for (const upId of ups) {
        maxUp = Math.max(maxUp, getLayer(upId));
      }
      visiting.delete(taskId);
      const layer = maxUp + 1;
      layerMemo.set(taskId, layer);
      return layer;
    };

    const byLayer = new Map<number, Task[]>();
    for (const task of tasks) {
      const layer = getLayer(task.id);
      const list = byLayer.get(layer);
      if (list) {
        list.push(task);
      } else {
        byLayer.set(layer, [task]);
      }
    }

    const sortedLayers = Array.from(byLayer.keys()).sort((a, b) => a - b);
    const positions = new Map<
      string,
      { x: number; y: number; task: Task; layer: number }
    >();
    let maxRows = 1;

    for (const layer of sortedLayers) {
      const colTasks = byLayer.get(layer) ?? [];
      maxRows = Math.max(maxRows, colTasks.length);
      colTasks.forEach((task, idx) => {
        positions.set(task.id, {
          x: PAD + layer * (NODE_W + COL_GAP),
          y: PAD + idx * (NODE_H + ROW_GAP),
          task,
          layer,
        });
      });
    }

    const colCount = Math.max(1, sortedLayers.length);
    const width = PAD * 2 + colCount * NODE_W + Math.max(0, colCount - 1) * COL_GAP;
    const height = PAD * 2 + maxRows * NODE_H + Math.max(0, maxRows - 1) * ROW_GAP;

    return { positions, width, height };
  }, [tasks, dependencies]);

  if (tasks.length === 0) {
    return (
      <div className="rounded-2xl border border-dashed border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] p-8 text-center text-xs gs-text-muted">
        当前项目暂无任务节点，点击「+ 新建任务」即可创建 DAG 节点。
      </div>
    );
  }

  return (
    <div className="gs-keep-dark overflow-auto gs-scroll-chain-both rounded-2xl border border-[var(--gs-terminal-border)] bg-[var(--gs-terminal-bg)] p-2">
      <svg
        role="img"
        aria-label="项目任务 DAG 依赖图"
        width={layout.width}
        height={layout.height}
        viewBox={`0 0 ${layout.width} ${layout.height}`}
        className="block min-w-full"
      >
        <defs>
          <marker
            id="dag-arrow"
            viewBox="0 0 10 10"
            refX="8"
            refY="5"
            markerWidth="6"
            markerHeight="6"
            orient="auto-start-reverse"
          >
            <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--gs-terminal-muted)" />
          </marker>
          <marker
            id="dag-arrow-active"
            viewBox="0 0 10 10"
            refX="8"
            refY="5"
            markerWidth="6"
            markerHeight="6"
            orient="auto-start-reverse"
          >
            <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--gs-terminal-text)" />
          </marker>
        </defs>

        {dependencies.map((dep) => {
          const from = layout.positions.get(dep.dependsOnTaskId);
          const to = layout.positions.get(dep.taskId);
          if (!from || !to) {
            return null;
          }
          const x1 = from.x + NODE_W;
          const y1 = from.y + NODE_H / 2;
          const x2 = to.x;
          const y2 = to.y + NODE_H / 2;
          const dx = Math.max(32, Math.abs(x2 - x1) * 0.45);
          const d = `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;
          const highlighted =
            selectedTaskId === dep.taskId ||
            selectedTaskId === dep.dependsOnTaskId;

          return (
            <path
              key={dep.id}
              data-edge={`${dep.dependsOnTaskId}->${dep.taskId}`}
              d={d}
              fill="none"
              stroke={highlighted ? "var(--gs-terminal-text)" : "var(--gs-border-strong)"}
              strokeWidth={highlighted ? 2.2 : 1.5}
              strokeDasharray={
                dep.condition === "artifact_ready" ? "5 4" : undefined
              }
              markerEnd={
                highlighted ? "url(#dag-arrow-active)" : "url(#dag-arrow)"
              }
            />
          );
        })}

        {Array.from(layout.positions.values()).map(({ x, y, task }) => {
          const selected = selectedTaskId === task.id;
          const stroke = selected ? "var(--gs-terminal-text)" : statusStrokeColor(task.status);
          const titleDisplay =
            task.title.length > 16
              ? `${task.title.slice(0, 15)}…`
              : task.title;

          return (
            <g
              key={task.id}
              data-dag-node={task.id}
              role="button"
              tabIndex={0}
              onClick={() => onSelectTask(task.id)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  onSelectTask(task.id);
                }
              }}
              className="cursor-pointer"
            >
              <rect
                x={x}
                y={y}
                width={NODE_W}
                height={NODE_H}
                rx={12}
                fill={selected ? "var(--gs-terminal-header)" : "var(--gs-terminal-bg)"}
                stroke={stroke}
                strokeWidth={selected ? 2 : 1.2}
              />
              <text
                x={x + 12}
                y={y + 21}
                fill="var(--gs-terminal-muted)"
                fontSize={10}
                fontFamily="var(--gs-font-mono)"
              >
                {task.priority.toUpperCase()} · {TASK_STATUS_LABELS[task.status]}
              </text>
              <text
                x={x + 12}
                y={y + 42}
                fill="var(--gs-terminal-text)"
                fontSize={12}
                fontWeight={600}
              >
                {titleDisplay}
              </text>
              <rect
                x={x + 12}
                y={y + 54}
                width={NODE_W - 24}
                height={5}
                rx={2.5}
                fill="var(--gs-terminal-border)"
              />
              <rect
                x={x + 12}
                y={y + 54}
                width={Math.max(
                  0,
                  Math.round(((NODE_W - 24) * task.progressPct) / 100),
                )}
                height={5}
                rx={2.5}
                fill={stroke}
              />
            </g>
          );
        })}
      </svg>
    </div>
  );
}

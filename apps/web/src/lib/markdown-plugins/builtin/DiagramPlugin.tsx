import { useEffect, useId, useMemo, useState } from "react";
import { StudioIcon } from "../../../components/icons";
import { EmbeddedScrollRegion } from "../../../components/ui/EmbeddedScrollRegion";
import type { MarkdownRendererPlugin } from "../types";
import {
  estimateTextUnits,
  isDiagramLanguage,
  layoutLayeredDiagram,
  parseDiagramSource,
  type DiagramNode,
  type ParsedDiagram,
} from "./diagram-parser";

function renderNodeGeometry(
  node: DiagramNode,
  x: number,
  y: number,
  w: number,
  h: number,
  isHighlighted: boolean,
) {
  const stroke = isHighlighted ? "var(--brand, var(--gs-accent))" : "var(--input-border, var(--gs-border-strong))";
  const fill = isHighlighted ? "var(--brand-soft, var(--gs-accent-soft))" : "var(--surface-raised, var(--gs-surface))";
  const strokeWidth = isHighlighted ? 1.8 : 1.25;

  if (node.shape === "start") {
    return (
      <circle
        cx={x + w / 2}
        cy={y + h / 2}
        r={10}
        fill="var(--gs-accent)"
        stroke="var(--gs-surface)"
        strokeWidth={2}
      />
    );
  }
  if (node.shape === "end") {
    return (
      <g>
        <circle
          cx={x + w / 2}
          cy={y + h / 2}
          r={12}
          fill="var(--gs-surface)"
          stroke="var(--gs-accent)"
          strokeWidth={1.8}
        />
        <circle cx={x + w / 2} cy={y + h / 2} r={6.5} fill="var(--gs-accent)" />
      </g>
    );
  }
  if (node.shape === "circle") {
    return (
      <circle
        cx={x + w / 2}
        cy={y + h / 2}
        r={Math.min(w, h) / 2}
        fill={fill}
        stroke={stroke}
        strokeWidth={strokeWidth}
      />
    );
  }
  if (node.shape === "diamond") {
    const cx = x + w / 2;
    const cy = y + h / 2;
    const pts = `${cx},${y} ${x + w},${cy} ${cx},${y + h} ${x},${cy}`;
    return (
      <polygon
        points={pts}
        fill={fill}
        stroke={stroke}
        strokeWidth={strokeWidth}
      />
    );
  }
  if (node.shape === "cylinder") {
    const ry = 7;
    return (
      <g>
        <path
          d={`M ${x} ${y + ry} L ${x} ${y + h - ry} A ${w / 2} ${ry} 0 0 0 ${x + w} ${y + h - ry} L ${x + w} ${y + ry}`}
          fill={fill}
          stroke={stroke}
          strokeWidth={strokeWidth}
        />
        <ellipse
          cx={x + w / 2}
          cy={y + ry}
          rx={w / 2}
          ry={ry}
          fill="var(--gs-surface-subtle)"
          stroke={stroke}
          strokeWidth={strokeWidth}
        />
      </g>
    );
  }
  if (node.shape === "subroutine") {
    return (
      <g>
        <rect
          x={x}
          y={y}
          width={w}
          height={h}
          rx={6}
          fill={fill}
          stroke={stroke}
          strokeWidth={strokeWidth}
        />
        <line
          x1={x + 8}
          y1={y}
          x2={x + 8}
          y2={y + h}
          stroke={stroke}
          strokeWidth={1}
        />
        <line
          x1={x + w - 8}
          y1={y}
          x2={x + w - 8}
          y2={y + h}
          stroke={stroke}
          strokeWidth={1}
        />
      </g>
    );
  }

  const rx =
    node.shape === "stadium"
      ? Math.round(h / 2)
      : node.shape === "round"
        ? 12
        : 8;

  return (
    <rect
      x={x}
      y={y}
      width={w}
      height={h}
      rx={rx}
      fill={fill}
      stroke={stroke}
      strokeWidth={strokeWidth}
    />
  );
}

function SequenceSvg({
  diagram,
  markerId,
  fitWidth = false,
}: {
  diagram: Extract<ParsedDiagram, { ok: true; kind: "sequence" }>;
  markerId: string;
  fitWidth?: boolean;
}) {
  const { participants, steps, frames } = diagram;
  const colSpacing = 166;
  const leftPad = 36;
  const topPad = 18;
  const boxH = 36;
  const stepGap = 48;
  const headerBottom = topPad + boxH + 18;
  const width = Math.max(360, leftPad * 2 + Math.max(0, participants.length - 1) * colSpacing + 140);
  const height = headerBottom + steps.length * stepGap + 28;

  const colX = new Map<string, number>();
  participants.forEach((p, idx) => {
    colX.set(p.id, leftPad + 70 + idx * colSpacing);
  });

  return (
    <svg
      data-testid="markdown-diagram-svg"
      role="img"
      aria-label="时序图"
      viewBox={`0 0 ${width} ${height}`}
      width={width}
      height={height}
      style={
        fitWidth
          ? {
              width: "100%",
              minWidth: `${Math.ceil(width * (11 / 12))}px`,
              maxWidth: `${width}px`,
              height: "auto",
            }
          : undefined
      }
      className={`gs-md-diagram-svg block h-auto select-none ${fitWidth ? "mx-auto" : "max-w-none"}`}
    >
      <defs>
        <marker
          id={`${markerId}-seq-arrow`}
          viewBox="0 0 10 10"
          refX="9"
          refY="5"
          markerWidth="7"
          markerHeight="7"
          orient="auto-start-reverse"
        >
          <path d="M 0 1.5 L 10 5 L 0 8.5 z" fill="var(--gs-accent)" />
        </marker>
      </defs>

      {frames.map((frame, idx) => {
        const y1 = headerBottom + frame.startStep * stepGap - 18;
        const y2 = headerBottom + (frame.endStep + 1) * stepGap - 12;
        return (
          <g key={`frame-${idx}`}>
            <rect
              x={22}
              y={y1}
              width={width - 44}
              height={Math.max(40, y2 - y1)}
              rx={10}
              fill="var(--gs-surface-subtle)"
              fillOpacity={0.35}
              stroke="var(--gs-border-strong)"
              strokeDasharray="5 3"
              strokeWidth={1}
            />
            <text
              x={34}
              y={y1 + 15}
              fontSize={12}
              fontWeight={600}
              fill="var(--muted-foreground, var(--gs-text-secondary))"
            >
              {frame.label}
            </text>
          </g>
        );
      })}

      {participants.map((p) => {
        const cx = colX.get(p.id)!;
        const boxW = Math.max(104, Math.round(estimateTextUnits(p.label) * 7.2 + 28));
        return (
          <g key={p.id}>
            <line
              x1={cx}
              y1={topPad + boxH}
              x2={cx}
              y2={height - 14}
              stroke="var(--input-border, var(--gs-border-strong))"
              strokeDasharray="4 4"
              strokeWidth={1.25}
            />
            <rect
              x={cx - boxW / 2}
              y={topPad}
              width={boxW}
              height={boxH}
              rx={9}
              fill="var(--surface-raised, var(--gs-surface))"
              stroke="var(--input-border, var(--gs-border-strong))"
              strokeWidth={1.25}
            />
            <text
              x={cx}
              y={topPad + boxH / 2 + 4}
              textAnchor="middle"
              fontSize={13}
              fontWeight={600}
              fill="var(--foreground, var(--gs-text-strong))"
            >
              {p.label}
            </text>
          </g>
        );
      })}

      {steps.map((step, idx) => {
        const y = headerBottom + idx * stepGap + 24;
        const x1 = colX.get(step.from) ?? leftPad + 70;
        const x2 = colX.get(step.to) ?? x1;

        if (step.kind === "note") {
          const cx =
            step.position === "left"
              ? x1 - 76
              : step.position === "right"
                ? x1 + 76
                : (x1 + x2) / 2;
          const nw = Math.max(104, Math.round(estimateTextUnits(step.label) * 6.6 + 24));
          return (
            <g key={`step-${idx}`}>
              <rect
                x={cx - nw / 2}
                y={y - 17}
                width={nw}
                height={30}
                rx={7}
                fill="var(--surface-raised, var(--gs-surface-subtle))"
                stroke="var(--input-border, var(--gs-border-strong))"
                strokeWidth={1}
              />
              <text
                x={cx}
                y={y + 2}
                textAnchor="middle"
                fontSize={12}
                fill="var(--foreground, var(--gs-text-secondary))"
              >
                {step.label}
              </text>
            </g>
          );
        }

        if (step.from === step.to) {
          return (
            <g key={`step-${idx}`}>
              <path
                d={`M ${x1} ${y - 8} C ${x1 + 54} ${y - 8}, ${x1 + 54} ${y + 18}, ${x1 + 2} ${y + 18}`}
                fill="none"
                stroke="var(--gs-accent)"
                strokeWidth={1.4}
                strokeDasharray={step.dashed ? "5 4" : undefined}
                markerEnd={`url(#${markerId}-seq-arrow)`}
              />
              <text
                x={x1 + 60}
                y={y + 8}
                fontSize={12}
                fill="var(--foreground, var(--gs-text-strong))"
              >
                {step.label}
              </text>
            </g>
          );
        }

        const goRight = x2 > x1;
        const lx1 = goRight ? x1 + 4 : x1 - 4;
        const lx2 = goRight ? x2 - 6 : x2 + 6;
        const midX = (lx1 + lx2) / 2;
        const pillW = Math.max(44, Math.round(estimateTextUnits(step.label) * 6.9 + 18));
        return (
          <g key={`step-${idx}`}>
            <line
              x1={lx1}
              y1={y}
              x2={lx2}
              y2={y}
              stroke="var(--brand, var(--gs-accent))"
              strokeWidth={1.5}
              strokeDasharray={step.dashed ? "5 4" : undefined}
              markerEnd={`url(#${markerId}-seq-arrow)`}
            />
            {step.label && (
              <>
                <rect
                  x={midX - pillW / 2}
                  y={y - 26}
                  width={pillW}
                  height={20}
                  rx={5}
                  fill="var(--surface-raised, var(--gs-surface))"
                  stroke="var(--surface-border, var(--gs-border))"
                  strokeWidth={0.8}
                />
                <text
                  x={midX}
                  y={y - 12}
                  textAnchor="middle"
                  fontSize={12}
                  fill="var(--foreground, var(--gs-text-strong))"
                >
                  {step.label}
                </text>
              </>
            )}
          </g>
        );
      })}
    </svg>
  );
}

function LayeredSvg({
  diagram,
  markerId,
  fitWidth = false,
}: {
  diagram: Extract<
    ParsedDiagram,
    { ok: true; kind: "flowchart" | "state" | "class" | "er" | "architecture" }
  >;
  markerId: string;
  fitWidth?: boolean;
}) {
  const [hoverNodeId, setHoverNodeId] = useState<string | null>(null);
  const layout = useMemo(() => layoutLayeredDiagram(diagram), [diagram]);

  return (
    <svg
      data-testid="markdown-diagram-svg"
      role="img"
      aria-label={diagram.title || `${diagram.kind} 架构图`}
      viewBox={`0 0 ${layout.width} ${layout.height}`}
      width={layout.width}
      height={layout.height}
      style={
        fitWidth
          ? {
              width: "100%",
              minWidth: `${Math.ceil(layout.width * (11 / 12))}px`,
              maxWidth: `${layout.width}px`,
              height: "auto",
            }
          : undefined
      }
      className={`gs-md-diagram-svg block h-auto select-none ${fitWidth ? "mx-auto" : "max-w-none"}`}
    >
      <defs>
        <marker
          id={`${markerId}-arrow`}
          viewBox="0 0 10 10"
          refX="9"
          refY="5"
          markerWidth="7"
          markerHeight="7"
          orient="auto-start-reverse"
        >
          <path d="M 0 1.5 L 10 5 L 0 8.5 z" fill="var(--gs-text-muted)" />
        </marker>
        <marker
          id={`${markerId}-arrow-active`}
          viewBox="0 0 10 10"
          refX="9"
          refY="5"
          markerWidth="7"
          markerHeight="7"
          orient="auto-start-reverse"
        >
          <path d="M 0 1.5 L 10 5 L 0 8.5 z" fill="var(--gs-accent)" />
        </marker>
      </defs>

      {layout.groups.map((grp) => (
        <g key={`grp-${grp.group.id}`}>
          <rect
            x={grp.x}
            y={grp.y}
            width={grp.w}
            height={grp.h}
            rx={12}
            fill="var(--gs-surface-subtle)"
            fillOpacity={0.55}
            stroke="var(--gs-border-strong)"
            strokeDasharray="4 3"
            strokeWidth={1}
          />
          <text
            x={grp.x + 12}
            y={grp.y + 20}
            fontSize={12}
            fontWeight={600}
            fill="var(--muted-foreground, var(--gs-text-secondary))"
          >
            {grp.group.label}
          </text>
        </g>
      ))}

      {layout.edges.map((item, idx) => {
        const isActive =
          hoverNodeId !== null &&
          (item.edge.from === hoverNodeId || item.edge.to === hoverNodeId);
        const stroke = isActive ? "var(--gs-accent)" : "var(--gs-text-muted)";
        const strokeWidth =
          item.edge.style === "thick" ? 2.4 : isActive ? 1.8 : 1.3;
        const dash = item.edge.style === "dashed" ? "5 4" : undefined;
        const markerEnd =
          item.edge.style === "open"
            ? undefined
            : `url(#${markerId}-${isActive ? "arrow-active" : "arrow"})`;
        const markerStart = item.edge.bidirectional
          ? `url(#${markerId}-${isActive ? "arrow-active" : "arrow"})`
          : undefined;
        const labelW = item.edge.label
          ? Math.max(40, Math.round(estimateTextUnits(item.edge.label) * 6.9 + 16))
          : 0;

        return (
          <g key={`edge-${idx}`}>
            <path
              d={item.pathD}
              fill="none"
              stroke={stroke}
              strokeWidth={strokeWidth}
              strokeDasharray={dash}
              markerEnd={markerEnd}
              markerStart={markerStart}
            />
            {item.edge.label && (
              <g>
                <rect
                  x={item.labelX - labelW / 2}
                  y={item.labelY - 11}
                  width={labelW}
                  height={22}
                  rx={6}
                  fill="var(--surface-raised, var(--gs-surface))"
                  stroke="var(--surface-border, var(--gs-border))"
                  strokeWidth={0.9}
                />
                <text
                  x={item.labelX}
                  y={item.labelY + 4}
                  textAnchor="middle"
                  fontSize={12}
                  fill="var(--foreground, var(--gs-text-secondary))"
                >
                  {item.edge.label}
                </text>
              </g>
            )}
          </g>
        );
      })}

      {layout.nodes.map((item) => {
        const { node, x, y, w, h } = item;
        const isHighlighted = hoverNodeId === node.id;
        const isMarker = node.shape === "start" || node.shape === "end";
        const memberCount = node.members?.length ?? 0;
        const headerAreaH = memberCount > 0 ? node.lines.length * 18 + 16 : h;
        const textStartY =
          y +
          headerAreaH / 2 -
          ((node.lines.length - 1) * 16) / 2 +
          (node.subtitle ? -6 : 4);

        return (
          <g
            key={node.id}
            onMouseEnter={() => setHoverNodeId(node.id)}
            onMouseLeave={() => setHoverNodeId(null)}
            className="cursor-default"
          >
            {renderNodeGeometry(node, x, y, w, h, isHighlighted)}
            {!isMarker && (
              <>
                <text
                  x={x + w / 2}
                  y={textStartY}
                  textAnchor="middle"
                  fontSize={12}
                  fontWeight={600}
                  fill="var(--foreground, var(--gs-text-strong))"
                >
                  {node.lines.map((line, lineIdx) => (
                    <tspan
                      key={lineIdx}
                      x={x + w / 2}
                      dy={lineIdx === 0 ? 0 : 16}
                    >
                      {line}
                    </tspan>
                  ))}
                </text>
                {node.subtitle && (
                  <text
                    x={x + w / 2}
                    y={textStartY + node.lines.length * 16 + 2}
                    textAnchor="middle"
                    fontSize={12}
                    fill="var(--muted-foreground, var(--gs-text-secondary))"
                  >
                    {node.subtitle}
                  </text>
                )}
                {memberCount > 0 && (
                  <>
                    <line
                      x1={x + 6}
                      y1={y + headerAreaH}
                      x2={x + w - 6}
                      y2={y + headerAreaH}
                      stroke="var(--gs-border)"
                      strokeWidth={1}
                    />
                    {node.members!.map((mem, mi) => (
                      <text
                        key={mi}
                        x={x + 12}
                        y={y + headerAreaH + 15 + mi * 16}
                        fontSize={12}
                        fontFamily="monospace"
                        fill="var(--foreground, var(--gs-text-secondary))"
                      >
                        {mem}
                      </text>
                    ))}
                  </>
                )}
              </>
            )}
          </g>
        );
      })}
    </svg>
  );
}

function DiagramCard({
  language,
  code,
}: {
  language: string;
  code: string;
}) {
  const markerId = useId().replace(/:/g, "");
  const [viewMode, setViewMode] = useState<"diagram" | "source">("diagram");
  const [zoom, setZoom] = useState(1);
  const [fullscreen, setFullscreen] = useState(false);
  const [copied, setCopied] = useState(false);

  const parsed = useMemo(
    () => parseDiagramSource(language, code),
    [language, code],
  );

  useEffect(() => {
    if (!fullscreen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setFullscreen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [fullscreen]);

  const handleCopy = () => {
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      void navigator.clipboard.writeText(code).then(() => {
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      });
    }
  };

  const handleExportSvg = () => {
    if (typeof document === "undefined" || typeof Blob === "undefined") return;
    const card = document.querySelector(`[data-diagram-marker="${markerId}"]`);
    const svg = card?.querySelector("svg");
    if (!svg) return;
    const serialized = new XMLSerializer().serializeToString(svg);
    const blob = new Blob([serialized], { type: "image/svg+xml;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `diagram-${markerId}.svg`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  if (!parsed.ok) {
    return (
      <div
        data-testid="markdown-diagram-fallback"
        className="gs-md-diagram my-3 overflow-hidden rounded-xl border border-[var(--gs-warning-border)] bg-[var(--gs-warning-soft)]"
      >
        <div className="flex items-center justify-between gap-2 border-b border-[var(--gs-warning-border)] px-3 py-2 text-[11px]">
          <span className="inline-flex items-center gap-1.5 font-medium text-[var(--gs-text)]">
            <StudioIcon name="alert-triangle" size="xs" tone="warning" />
            <span>图表未能自动解析：{parsed.reason}（已安全降级为源码）</span>
          </span>
          <button
            type="button"
            onClick={handleCopy}
            className="gs-btn-ghost inline-flex h-[24px] items-center gap-1 rounded-md border-0 px-2 text-[11px]"
          >
            <StudioIcon name={copied ? "check" : "copy"} size="xs" />
            <span>{copied ? "已复制" : "复制"}</span>
          </button>
        </div>
        <EmbeddedScrollRegion
          axes="horizontal"
          ariaLabel="图表降级源码"
          className="gs-keep-dark gs-terminal"
          viewportClassName="p-3.5"
        >
          <pre className="font-mono text-xs leading-relaxed text-[var(--gs-terminal-text)] whitespace-pre">
            <code>{code}</code>
          </pre>
        </EmbeddedScrollRegion>
      </div>
    );
  }

  const kindLabels: Record<Extract<ParsedDiagram, { ok: true }>["kind"], string> = {
    flowchart: "架构流程图",
    state: "状态机图",
    sequence: "时序交互图",
    class: "类结构图",
    er: "实体关系图",
    architecture: "系统架构图",
  };

  const summaryText =
    parsed.kind === "sequence"
      ? `${parsed.participants.length} 参与方 · ${parsed.steps.length} 步`
      : `${parsed.nodes.length} 节点 · ${parsed.edges.length} 连线`;

  const renderSvgCanvas = () => {
    const fitWidth = zoom === 1;
    return (
      <EmbeddedScrollRegion
        axes={zoom > 1 ? "both" : "horizontal"}
        maxHeightClassName={zoom > 1 ? "max-h-[440px]" : undefined}
        measureKey={`${zoom}-${viewMode}`}
        ariaLabel="图表画布"
        className="bg-[var(--page-canvas,var(--gs-bg))]"
        viewportClassName="p-3"
      >
        <div
          className={
            fitWidth
              ? "w-full"
              : "inline-block origin-top-left transition-transform duration-150"
          }
          style={fitWidth ? undefined : { transform: `scale(${zoom})` }}
        >
          {parsed.kind === "sequence" ? (
            <SequenceSvg
              diagram={parsed}
              markerId={markerId}
              fitWidth={fitWidth}
            />
          ) : (
            <LayeredSvg
              diagram={parsed}
              markerId={markerId}
              fitWidth={fitWidth}
            />
          )}
        </div>
      </EmbeddedScrollRegion>
    );
  };

  return (
    <>
      <div
        data-testid="markdown-diagram-card"
        data-diagram-marker={markerId}
        className="gs-md-diagram my-3.5 overflow-hidden rounded-[12px] border-0 gs-ring-hairline bg-[var(--surface,var(--gs-surface))]"
      >
        <div className="flex min-h-[36px] flex-wrap items-center justify-between gap-2 border-b border-[var(--border,var(--gs-hairline))] bg-[var(--muted-fill,var(--gs-surface-subtle))]/50 px-3 py-1 text-[11px]">
          <div className="flex items-center gap-2 min-w-0">
            <StudioIcon name="network" size="xs" tone="muted" />
            <span className="font-semibold text-[var(--gs-text)]">
              {kindLabels[parsed.kind]}
            </span>
            <span className="gs-text-muted text-[11px] tabular-nums">
              {summaryText}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-0.5 sm:gap-1">
            <div
              role="tablist"
              aria-label="切换图表与源码视图"
              className="inline-flex items-center gap-0.5 rounded-[7px] bg-[var(--muted-fill,var(--gs-surface-subtle))] p-0.5"
            >
              <button
                type="button"
                role="tab"
                aria-selected={viewMode === "diagram"}
                onClick={() => setViewMode("diagram")}
                className={`rounded-[5px] border-0 px-1.5 sm:px-2 py-0.5 text-[11px] transition-colors ${
                  viewMode === "diagram"
                    ? "bg-[var(--surface-selected,var(--gs-accent-soft))] font-semibold text-[var(--foreground,var(--gs-text-strong))]"
                    : "bg-transparent font-medium text-[var(--muted-foreground,var(--gs-text-muted))] hover:text-[var(--foreground,var(--gs-text))]"
                }`}
              >
                图表
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={viewMode === "source"}
                onClick={() => setViewMode("source")}
                className={`rounded-[5px] border-0 px-1.5 sm:px-2 py-0.5 text-[11px] transition-colors ${
                  viewMode === "source"
                    ? "bg-[var(--surface-selected,var(--gs-accent-soft))] font-semibold text-[var(--foreground,var(--gs-text-strong))]"
                    : "bg-transparent font-medium text-[var(--muted-foreground,var(--gs-text-muted))] hover:text-[var(--foreground,var(--gs-text))]"
                }`}
              >
                源码
              </button>
            </div>

            {viewMode === "diagram" && (
              <>
                <button
                  type="button"
                  title="缩小"
                  onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.15).toFixed(2))))}
                  className="gs-btn-ghost inline-flex h-[24px] w-[20px] sm:w-[24px] items-center justify-center rounded-md border-0 text-[11px] tabular-nums"
                >
                  -
                </button>
                <button
                  type="button"
                  title="重置缩放"
                  onClick={() => setZoom(1)}
                  className="gs-btn-ghost inline-flex h-[24px] items-center rounded-md border-0 px-1 sm:px-1.5 text-[11px] tabular-nums"
                >
                  {Math.round(zoom * 100)}%
                </button>
                <button
                  type="button"
                  title="放大"
                  onClick={() => setZoom((z) => Math.min(2.2, Number((z + 0.15).toFixed(2))))}
                  className="gs-btn-ghost inline-flex h-[24px] w-[20px] sm:w-[24px] items-center justify-center rounded-md border-0 text-[11px] tabular-nums"
                >
                  +
                </button>
                <button
                  type="button"
                  title="全屏放大查看"
                  onClick={() => setFullscreen(true)}
                  className="gs-btn-ghost inline-flex h-[24px] items-center gap-0.5 sm:gap-1 rounded-md border-0 px-1 sm:px-1.5 text-[11px]"
                >
                  <StudioIcon name="maximize" size="xs" />
                  <span>放大</span>
                </button>
                <button
                  type="button"
                  title="导出 SVG"
                  onClick={handleExportSvg}
                  className="gs-btn-ghost inline-flex h-[24px] items-center gap-0.5 sm:gap-1 rounded-md border-0 px-1 sm:px-1.5 text-[11px]"
                >
                  <StudioIcon name="download" size="xs" />
                  <span>SVG</span>
                </button>
              </>
            )}

            <button
              type="button"
              onClick={handleCopy}
              className="gs-btn-ghost inline-flex h-[24px] items-center gap-0.5 sm:gap-1 rounded-md border-0 px-1 sm:px-1.5 text-[11px]"
            >
              <StudioIcon name={copied ? "check" : "copy"} size="xs" />
              <span>{copied ? "已复制" : "复制"}</span>
            </button>
          </div>
        </div>

        {viewMode === "diagram" ? (
          renderSvgCanvas()
        ) : (
          <EmbeddedScrollRegion
            axes="both"
            maxHeightClassName="max-h-[420px]"
            ariaLabel="图表源码"
            className="gs-keep-dark gs-terminal"
            viewportClassName="p-3.5"
          >
            <pre className="font-mono text-xs leading-relaxed text-[var(--gs-terminal-text)] whitespace-pre">
              <code>{code}</code>
            </pre>
          </EmbeddedScrollRegion>
        )}
      </div>

      {fullscreen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="架构图放大预览"
          onClick={() => setFullscreen(false)}
          className="gs-modal-backdrop gs-modal-scrim fixed inset-0 z-50 flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="gs-surface-elevated flex max-h-[90vh] max-w-[92vw] flex-col rounded-2xl border overflow-hidden"
          >
            <div className="flex items-center justify-between gap-4 border-b border-[var(--gs-border)] px-4 py-2.5">
              <span className="text-xs font-semibold text-[var(--gs-text)]">
                {kindLabels[parsed.kind]} · {summaryText}
              </span>
              <button
                type="button"
                onClick={() => setFullscreen(false)}
                className="gs-icon-btn rounded-lg p-1 gs-text-muted hover:text-[var(--gs-text)]"
                aria-label="关闭架构图放大"
              >
                <StudioIcon name="close" size="md" />
              </button>
            </div>
            <div className="overflow-auto gs-scroll-pane p-6 bg-[var(--gs-bg)]">
              {parsed.kind === "sequence" ? (
                <SequenceSvg diagram={parsed} markerId={`${markerId}-modal`} />
              ) : (
                <LayeredSvg diagram={parsed} markerId={`${markerId}-modal`} />
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}

export const diagramPlugin: MarkdownRendererPlugin = {
  id: "gs.diagram",
  name: "架构图与流程图渲染",
  description: "本地离线将 Mermaid（flowchart / state / sequence / class / er）与 architecture JSON 渲染为交互式 SVG 图表",
  version: "1.0.0",
  category: "diagram",
  priority: 200,
  builtin: true,
  codeBlock: {
    match: (lang) => isDiagramLanguage(lang),
    render: ({ language, code }) => <DiagramCard language={language} code={code} />,
  },
};

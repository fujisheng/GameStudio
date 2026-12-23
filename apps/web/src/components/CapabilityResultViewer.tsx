import { useMemo, useState } from "react";
import type { CapabilityRunResult } from "@gamestudio/protocol";
import type { MediaLightboxItem } from "../lib/media-viewer";
import { resolveMediaUrl } from "../lib/runtime";
import { StudioIcon } from "./icons";
import { InlineMediaThumbnail, MediaLightbox } from "./media";
import {
  EmbeddedIframeScrollRegion,
  EmbeddedScrollRegion,
} from "./ui/EmbeddedScrollRegion";

export interface CapabilityResultViewerProps {
  result: CapabilityRunResult;
  compact?: boolean;
  onApproveCostAndRetry?: () => void;
  onPinToInspector?: () => void;
}

export function CapabilityResultViewer({
  result,
  compact = false,
  onApproveCostAndRetry,
  onPinToInspector,
}: CapabilityResultViewerProps) {
  const [filmstripBg, setFilmstripBg] = useState<"dark" | "light" | "checker">("dark");
  const [copiedCmd, setCopiedCmd] = useState(false);
  const [lightboxIdx, setLightboxIdx] = useState<number | null>(null);

  const data = (result.data ?? {}) as Record<string, unknown>;
  const viewer = result.viewerHint;

  const copyCommand = () => {
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      void navigator.clipboard.writeText(result.command).then(() => {
        setCopiedCmd(true);
        setTimeout(() => setCopiedCmd(false), 1500);
      });
    }
  };

  const imageArtifacts = useMemo(
    () => result.artifacts.filter((a) => a.kind === "image"),
    [result.artifacts],
  );
  const imageLightboxItems = useMemo<MediaLightboxItem[]>(
    () =>
      imageArtifacts.map((art) => ({
        id: `cap-art:${art.relPath}`,
        src: resolveMediaUrl(art.url),
        alt: art.name,
        title: art.name,
        sourcePath: art.relPath,
        sourceLabel: `${result.slug}:${result.actionId}`,
      })),
    [imageArtifacts, result.slug, result.actionId],
  );
  const primaryImageItem = imageLightboxItems[0];
  const htmlArtifact = result.artifacts.find((a) => a.kind === "html");
  const nonImageArtifacts = result.artifacts.filter((a) => a.kind !== "image");

  return (
    <div
      data-testid="capability-result-viewer"
      className={`rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface)] ${
        compact ? "p-3 space-y-2.5" : "p-3.5 space-y-3"
      } text-xs`}
    >
      {/* 头部状态与操作 */}
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 space-y-0.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <span
              className={`gs-badge ${
                result.approvalRequired
                  ? "gs-badge-warning"
                  : result.ok
                    ? "gs-badge-success"
                    : "gs-badge-danger"
              } px-1.5 py-0.5 text-[10px]`}
            >
              {result.approvalRequired
                ? "待消费估价审批"
                : result.ok
                  ? `执行成功 · ${result.durationMs}ms`
                  : `校验未通过 (exit ${result.exitCode})`}
            </span>
            <span className="font-mono text-[10.5px] gs-text-muted">
              {result.slug}:{result.actionId}
            </span>
          </div>
          <p className="text-[12px] font-medium text-[var(--gs-text)] leading-relaxed">
            {result.summary}
          </p>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={copyCommand}
            className="gs-btn-ghost inline-flex items-center gap-1 rounded-lg border border-[var(--gs-border)] px-2 py-1 text-[10.5px]"
          >
            <StudioIcon name={copiedCmd ? "check" : "copy"} size="xs" />
            <span>{copiedCmd ? "已复制 CLI" : "复制 CLI"}</span>
          </button>
          {onPinToInspector && (
            <button
              type="button"
              data-testid="pin-capability-result-btn"
              onClick={onPinToInspector}
              className="gs-btn-ghost inline-flex items-center gap-1 rounded-lg border border-[var(--gs-border)] px-2 py-1 text-[10.5px]"
            >
              <StudioIcon name="eye" size="xs" />
              <span>右侧栏预览</span>
            </button>
          )}
        </div>
      </div>

      {/* Tier 3 消费前估价审批门禁卡 */}
      {result.approvalRequired && (
        <div
          data-testid="capability-cost-approval-gate"
          className="gs-callout gs-callout-warning rounded-xl p-3 space-y-2"
        >
          <div className="font-semibold text-[var(--gs-text)]">
            消费前估价审批（预估 ${result.approvalRequired.estimatedCostUsd.toFixed(2)}）
          </div>
          <p className="text-[11.5px] leading-relaxed">{result.approvalRequired.message}</p>
          {onApproveCostAndRetry && (
            <button
              type="button"
              data-testid="approve-cost-and-run-btn"
              onClick={onApproveCostAndRetry}
              className="gs-btn-primary rounded-lg px-3 py-1.5 text-[11px] font-semibold"
            >
              确认批准估价并执行
            </button>
          )}
        </div>
      )}

      {/* 1. VFX 6 宫格胶片预览器 */}
      {viewer === "vfx_filmstrip" && !result.approvalRequired && (
        <div
          data-testid="viewer-vfx-filmstrip"
          className="rounded-xl border border-[var(--gs-hairline)] bg-[var(--gs-surface-subtle)] p-2.5 space-y-2"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold text-[11px] text-[var(--gs-text)]">
              VFX 6 宫格连拍胶片与像素质检
            </span>
            <div className="inline-flex items-center gap-1 text-[10px]">
              {(
                [
                  ["dark", "暗底"],
                  ["light", "亮底"],
                  ["checker", "网格"],
                ] as const
              ).map(([mode, lbl]) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setFilmstripBg(mode)}
                  className={`rounded-md px-2 py-0.5 border transition ${
                    filmstripBg === mode
                      ? "border-[var(--gs-accent)] bg-[var(--gs-surface)] text-[var(--gs-text)] font-medium"
                      : "border-[var(--gs-hairline)] gs-text-muted"
                  }`}
                >
                  {lbl}
                </button>
              ))}
            </div>
          </div>
          {primaryImageItem && (
            <InlineMediaThumbnail
              item={primaryImageItem}
              variant="stage"
              stageBg={filmstripBg}
              onOpen={() => setLightboxIdx(0)}
            />
          )}
          {Boolean(data.qa) && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 text-[10.5px] tabular-nums">
              {(() => {
                const qa = data.qa as {
                  verdict?: string;
                  overexposurePct?: number;
                  edgeClipPixels?: number;
                  peakCoveragePct?: number;
                };
                return (
                  <>
                    <div className="rounded-lg bg-[var(--gs-surface)] border border-[var(--gs-hairline)] px-2 py-1.5">
                      <div className="gs-text-muted text-[10px]">盲审像素门禁</div>
                      <div className="font-semibold text-[var(--gs-text)]">{qa.verdict ?? "PASS"}</div>
                    </div>
                    <div className="rounded-lg bg-[var(--gs-surface)] border border-[var(--gs-hairline)] px-2 py-1.5">
                      <div className="gs-text-muted text-[10px]">纯白过曝率</div>
                      <div className="font-semibold text-[var(--gs-text)]">{qa.overexposurePct ?? 0}%</div>
                    </div>
                    <div className="rounded-lg bg-[var(--gs-surface)] border border-[var(--gs-hairline)] px-2 py-1.5">
                      <div className="gs-text-muted text-[10px]">边界裁切像素</div>
                      <div className="font-semibold text-[var(--gs-text)]">{qa.edgeClipPixels ?? 0}</div>
                    </div>
                    <div className="rounded-lg bg-[var(--gs-surface)] border border-[var(--gs-hairline)] px-2 py-1.5">
                      <div className="gs-text-muted text-[10px]">峰值画面占比</div>
                      <div className="font-semibold text-[var(--gs-text)]">{qa.peakCoveragePct ?? 0}%</div>
                    </div>
                  </>
                );
              })()}
            </div>
          )}
        </div>
      )}

      {/* 2. 单图切图与 9-Slice 检查器 */}
      {viewer === "sprite_slicer" && (
        <div
          data-testid="viewer-sprite-slicer"
          className="rounded-xl border border-[var(--gs-hairline)] bg-[var(--gs-surface-subtle)] p-2.5 space-y-2"
        >
          <div className="flex items-center justify-between text-[11px]">
            <span className="font-semibold text-[var(--gs-text)]">
              单图切图 BBox 与 9-Slice 预览
            </span>
            <span className="font-mono text-[10.5px] gs-text-muted tabular-nums">
              {String(data.width ?? 0)}×{String(data.height ?? 0)} · {String(data.count ?? 0)} 切片
            </span>
          </div>
          {primaryImageItem && (
            <InlineMediaThumbnail
              item={primaryImageItem}
              variant="stage"
              onOpen={() => setLightboxIdx(0)}
            />
          )}
          {Array.isArray(data.slices) && (
            <EmbeddedScrollRegion
              axes="vertical"
              maxHeightClassName="max-h-40"
              ariaLabel="切图列表"
              viewportClassName={`grid gap-1.5 ${compact ? "grid-cols-1" : "sm:grid-cols-2"}`}
            >
              {(
                data.slices as Array<{
                  id: string;
                  rect: { x: number; y: number; w: number; h: number };
                  nineSlice?: number[];
                }>
              ).map((s) => (
                <div
                  key={s.id}
                  className="rounded-lg bg-[var(--gs-surface)] border border-[var(--gs-hairline)] px-2 py-1.5 flex items-center justify-between gap-2 font-mono text-[10.5px] tabular-nums"
                >
                  <span className="font-semibold text-[var(--gs-text)] truncate">{s.id}</span>
                  <span className="gs-text-muted shrink-0">
                    {s.rect.w}×{s.rect.h}
                    {s.nineSlice ? ` · 9s[${s.nineSlice.join(",")}]` : ""}
                  </span>
                </div>
              ))}
            </EmbeddedScrollRegion>
          )}
        </div>
      )}

      {/* 3. 经济 / 抽卡 / 战令 / 心流图表预览器 */}
      {viewer === "economy_charts" && (
        <div
          data-testid="viewer-economy-charts"
          className="rounded-xl border border-[var(--gs-hairline)] bg-[var(--gs-surface-subtle)] p-2.5 space-y-2 tabular-nums"
        >
          <div className="font-semibold text-[11px] text-[var(--gs-text)]">
            数值 / 商业化 / 心流无头仿真仪表盘
          </div>
          {data.chartKind === "gacha" && (
            <div className="space-y-2">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 text-[10.5px]">
                <div className="rounded-lg bg-[var(--gs-surface)] border border-[var(--gs-hairline)] px-2 py-1.5">
                  <div className="gs-text-muted text-[10px]">均值抽数</div>
                  <div className="font-semibold text-[var(--gs-text)]">{String(data.meanPulls)}</div>
                </div>
                <div className="rounded-lg bg-[var(--gs-surface)] border border-[var(--gs-hairline)] px-2 py-1.5">
                  <div className="gs-text-muted text-[10px]">综合出率</div>
                  <div className="font-semibold text-[var(--gs-text)]">{String(data.consolidatedRatePct)}%</div>
                </div>
                <div className="rounded-lg bg-[var(--gs-surface)] border border-[var(--gs-hairline)] px-2 py-1.5">
                  <div className="gs-text-muted text-[10px]">P50 / P90</div>
                  <div className="font-semibold text-[var(--gs-text)]">
                    {String(data.p50)} / {String(data.p90)}
                  </div>
                </div>
                <div className="rounded-lg bg-[var(--gs-surface)] border border-[var(--gs-hairline)] px-2 py-1.5">
                  <div className="gs-text-muted text-[10px]">P99 极值</div>
                  <div className="font-semibold text-[var(--gs-text)]">{String(data.p99)}</div>
                </div>
              </div>
              {Array.isArray(data.histogram) && (
                <div className="space-y-1">
                  {(() => {
                    const bins = data.histogram as Array<{ range: string; count: number }>;
                    const max = Math.max(1, ...bins.map((b) => b.count));
                    return bins.map((b) => (
                      <div key={b.range} className="flex items-center gap-2 text-[10px]">
                        <span className="w-12 font-mono gs-text-muted shrink-0">{b.range}</span>
                        <div className="flex-1 h-2 rounded-full bg-[var(--gs-surface)] overflow-hidden">
                          <div
                            className="h-full rounded-full bg-[var(--gs-accent)]"
                            style={{ width: `${Math.round((b.count / max) * 100)}%` }}
                          />
                        </div>
                        <span className="w-12 text-right font-mono gs-text-muted">{b.count}</span>
                      </div>
                    ));
                  })()}
                </div>
              )}
            </div>
          )}

          {data.chartKind === "economy" && Array.isArray(data.series) && (
            <div className="space-y-2">
              <div className="grid grid-cols-3 gap-1.5 text-[10.5px]">
                <div className="rounded-lg bg-[var(--gs-surface)] border border-[var(--gs-hairline)] px-2 py-1.5">
                  <div className="gs-text-muted text-[10px]">回收/产出比</div>
                  <div className="font-semibold text-[var(--gs-text)]">
                    {Math.round(Number(data.sinkToFaucetRatio || 0) * 1000) / 10}%
                  </div>
                </div>
                <div className="rounded-lg bg-[var(--gs-surface)] border border-[var(--gs-hairline)] px-2 py-1.5">
                  <div className="gs-text-muted text-[10px]">通胀倍数</div>
                  <div className="font-semibold text-[var(--gs-text)]">{String(data.inflationRatio)}x</div>
                </div>
                <div className="rounded-lg bg-[var(--gs-surface)] border border-[var(--gs-hairline)] px-2 py-1.5">
                  <div className="gs-text-muted text-[10px]">期末存量</div>
                  <div className="font-semibold text-[var(--gs-text)]">{String(data.finalStock)}</div>
                </div>
              </div>
              {(() => {
                const pts = data.series as Array<{ day: number; stock: number }>;
                const maxStock = Math.max(1, ...pts.map((p) => p.stock));
                const poly = pts
                  .map(
                    (p, i) =>
                      `${((i / Math.max(1, pts.length - 1)) * 280).toFixed(1)},${(
                        64 -
                        (p.stock / maxStock) * 56
                      ).toFixed(1)}`,
                  )
                  .join(" ");
                return (
                  <svg viewBox="0 0 280 70" className="w-full h-20 rounded-lg bg-[var(--gs-surface)] border border-[var(--gs-hairline)]">
                    <polyline
                      fill="none"
                      stroke="var(--gs-accent)"
                      strokeWidth="2"
                      points={poly}
                    />
                  </svg>
                );
              })()}
            </div>
          )}

          {data.chartKind === "flow" && Array.isArray(data.stages) && (
            <div className="space-y-1.5">
              <div className="text-[11px] text-[var(--gs-text-secondary)]">
                心流命中率：<strong className="text-[var(--gs-text)]">{String(data.inFlowPct)}%</strong>（理想通道 C/S ∈ [0.85, 1.25]）
              </div>
              <div className="grid grid-cols-4 sm:grid-cols-6 gap-1">
                {(data.stages as Array<{ wave: number; ratio: number; zone: string }>).map((st) => (
                  <div
                    key={st.wave}
                    title={`波次 ${st.wave}: C/S=${st.ratio} (${st.zone})`}
                    className={`rounded-md p-1 text-center font-mono text-[9.5px] border ${
                      st.zone === "flow"
                        ? "gs-badge-success"
                        : st.zone === "anxiety"
                          ? "gs-badge-danger"
                          : "gs-badge-warning"
                    }`}
                  >
                    <div>W{st.wave}</div>
                    <div>{st.ratio.toFixed(2)}</div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* 4. 叙事分支拓扑图 */}
      {viewer === "narrative_graph" && Array.isArray(data.nodes) && (
        <div
          data-testid="viewer-narrative-graph"
          className="rounded-xl border border-[var(--gs-hairline)] bg-[var(--gs-surface-subtle)] p-2.5 space-y-1.5"
        >
          <div className="font-semibold text-[11px] text-[var(--gs-text)]">
            叙事分支节点拓扑（{String((data.nodes as unknown[]).length)} 节点）
          </div>
          <EmbeddedScrollRegion
            axes="vertical"
            maxHeightClassName="max-h-40"
            ariaLabel="叙事节点列表"
            viewportClassName="space-y-1"
          >
            {(
              data.nodes as Array<{
                id: string;
                speaker: string;
                text: string;
                choices?: string[];
              }>
            ).map((n) => (
              <div
                key={n.id}
                className="rounded-lg bg-[var(--gs-surface)] border border-[var(--gs-hairline)] px-2.5 py-1.5 text-[11px]"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono font-semibold text-[var(--gs-text)]">{n.id}</span>
                  <span className="gs-text-muted text-[10px]">
                    {n.choices && n.choices.length > 0 ? `→ ${n.choices.join(", ")}` : "END"}
                  </span>
                </div>
                <div className="text-[10.5px] gs-text-muted truncate">{n.speaker}: {n.text}</div>
              </div>
            ))}
          </EmbeddedScrollRegion>
        </div>
      )}

      {/* 5. 决策室 / 风格样板 / 关卡 / 交接预览 */}
      {viewer === "decision_room" && (
        <div
          data-testid="viewer-decision-room"
          className="rounded-xl border border-[var(--gs-hairline)] bg-[var(--gs-surface-subtle)] p-2.5 space-y-2"
        >
          {Array.isArray(data.ranked) && (
            <div className="space-y-1.5">
              {(data.ranked as Array<{ id: string; name: string; weightedScore: number }>).map(
                (item, idx) => (
                  <div
                    key={item.id}
                    className="rounded-lg bg-[var(--gs-surface)] border border-[var(--gs-hairline)] px-2.5 py-1.5 flex items-center justify-between gap-2"
                  >
                    <span className="text-[11px] font-medium text-[var(--gs-text)] truncate">
                      {idx === 0 ? "★ " : `${idx + 1}. `}
                      {item.name}
                    </span>
                    <span className="font-mono font-semibold text-[var(--gs-accent)] tabular-nums shrink-0">
                      {item.weightedScore}
                    </span>
                  </div>
                ),
              )}
            </div>
          )}
          {Array.isArray(data.palette) && (
            <div className="space-y-1.5">
              <div className="flex items-center gap-1.5">
                {(data.palette as string[]).map((hex) => (
                  <span
                    key={hex}
                    title={hex}
                    className="h-5 w-8 rounded border border-[var(--gs-hairline)]"
                    style={{ backgroundColor: hex }}
                  />
                ))}
              </div>
              {typeof data.positivePrompt === "string" && (
                <div className="rounded-lg bg-[var(--gs-surface)] border border-[var(--gs-hairline)] p-2 font-mono text-[10.5px] text-[var(--gs-text-secondary)] break-words">
                  {data.positivePrompt}
                </div>
              )}
            </div>
          )}
          {htmlArtifact && (
            <EmbeddedIframeScrollRegion
              title={htmlArtifact.name}
              src={resolveMediaUrl(htmlArtifact.url)}
              sandbox="allow-scripts"
              heightClassName="h-56"
              ariaLabel={htmlArtifact.name}
              iframeClassName="bg-[var(--gs-surface)] border-[var(--gs-hairline)]"
            />
          )}
        </div>
      )}

      {/* 6. Unity Console / 测试分级 / 架构隔离 / 回执预览 */}
      {viewer === "unity_console" && (
        <div
          data-testid="viewer-unity-console"
          className="rounded-xl border border-[var(--gs-hairline)] bg-[var(--gs-surface-subtle)] p-2.5 space-y-2 text-[11px]"
        >
          {typeof data.sha256 === "string" && (
            <div className="font-mono text-[10px] gs-text-muted break-all">
              Session Receipt SHA-256: {data.sha256}
            </div>
          )}
          {Array.isArray(data.tiers) && (
            <div className="space-y-1">
              {(data.tiers as Array<{ tier: string; name: string; command: string }>).map((t) => (
                <div
                  key={t.tier}
                  className="rounded-lg bg-[var(--gs-surface)] border border-[var(--gs-hairline)] px-2.5 py-1.5"
                >
                  <div className="font-semibold text-[var(--gs-text)]">
                    [{t.tier}] {t.name}
                  </div>
                  <code className="block font-mono text-[10px] gs-text-muted break-all mt-0.5">
                    {t.command}
                  </code>
                </div>
              ))}
            </div>
          )}
          {Array.isArray(data.violations) && (data.violations as unknown[]).length > 0 && (
            <div className="space-y-1">
              {(
                data.violations as Array<{ file: string; rule: string; message: string }>
              ).map((v, i) => (
                <div key={i} className="gs-callout gs-callout-danger rounded-lg px-2.5 py-1.5 text-[10.5px]">
                  <span className="font-mono font-semibold">{v.file}</span> · {v.message}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* 7. 3D GLB 面数预算 / 音频管线遥测 */}
      {viewer === "glb_turntable" && (
        <div
          data-testid="viewer-glb-turntable"
          className="rounded-xl border border-[var(--gs-hairline)] bg-[var(--gs-surface-subtle)] p-2.5 space-y-1.5 text-[11px] tabular-nums"
        >
          {typeof data.estimatedTriangles === "number" && (
            <div className="grid grid-cols-3 gap-1.5">
              <div className="rounded-lg bg-[var(--gs-surface)] border border-[var(--gs-hairline)] px-2 py-1.5">
                <div className="gs-text-muted text-[10px]">三角面数</div>
                <div className="font-semibold text-[var(--gs-text)]">
                  {String(data.estimatedTriangles)} / {String(data.budgetTriangles)}
                </div>
              </div>
              <div className="rounded-lg bg-[var(--gs-surface)] border border-[var(--gs-hairline)] px-2 py-1.5">
                <div className="gs-text-muted text-[10px]">材质 / 骨骼</div>
                <div className="font-semibold text-[var(--gs-text)]">
                  {String(data.materials ?? 0)} / {String(data.skins ?? 0)}
                </div>
              </div>
              <div className="rounded-lg bg-[var(--gs-surface)] border border-[var(--gs-hairline)] px-2 py-1.5">
                <div className="gs-text-muted text-[10px]">预算门禁</div>
                <div className="font-semibold text-[var(--gs-text)]">
                  {data.withinBudget ? "通过" : "超预算"}
                </div>
              </div>
            </div>
          )}
          {typeof data.ffmpegNormalizeCmd === "string" && (
            <code className="block rounded-lg bg-[var(--gs-surface)] border border-[var(--gs-hairline)] p-2 font-mono text-[10px] text-[var(--gs-text-secondary)] break-all">
              {data.ffmpegNormalizeCmd}
            </code>
          )}
        </div>
      )}

      {/* 图片产物统一缩略图网格 + 其他产物下载清单 */}
      {imageLightboxItems.length > 0 &&
        viewer !== "vfx_filmstrip" &&
        viewer !== "sprite_slicer" && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1 border-t border-[var(--gs-hairline)]">
            {imageLightboxItems.map((imgItem, idx) => (
              <InlineMediaThumbnail
                key={imgItem.id}
                item={imgItem}
                variant="grid"
                onOpen={() => setLightboxIdx(idx)}
              />
            ))}
          </div>
        )}

      {nonImageArtifacts.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-[var(--gs-hairline)]">
          {nonImageArtifacts.map((art) => (
            <a
              key={art.relPath}
              href={resolveMediaUrl(art.url)}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 rounded-lg bg-[var(--gs-surface-subtle)] border border-[var(--gs-hairline)] px-2 py-1 font-mono text-[10.5px] text-[var(--gs-text-secondary)] hover:text-[var(--gs-text)] transition"
            >
              <StudioIcon name="file-text" size="xs" />
              <span>{art.name}</span>
            </a>
          ))}
        </div>
      )}

      <MediaLightbox
        open={lightboxIdx !== null && imageLightboxItems.length > 0}
        items={imageLightboxItems}
        index={lightboxIdx ?? 0}
        onIndexChange={(next) => setLightboxIdx(next)}
        onClose={() => setLightboxIdx(null)}
        initialBackdrop={viewer === "vfx_filmstrip" ? filmstripBg : "checker"}
      />
    </div>
  );
}

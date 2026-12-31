import type { TaskReportType, TaskReportTypedData } from "@gamestudio/protocol";
import type {
  GateReport,
  TaskReportProcessArtifact,
  TaskReportRecord,
} from "../../lib/api";
import { AudioMediaCard, VideoMediaCard } from "../../lib/markdown-plugins";
import type { MediaLightboxItem } from "../../lib/media-viewer";
import {
  REPORT_OWNER_LABEL_MAP,
  getQaVerdictMeta,
  getQaVerdictTextClass,
  parseReportMetricParts,
  sanitizeReportMarkdown,
} from "../../lib/task-report-presentation";
import { StudioIcon, type StudioIconName } from "../icons";
import { MarkdownContent } from "../MarkdownContent";
import { InlineMediaThumbnail } from "../media";

/**
 * 统一任务报告权威渲染核心（full / compact 双密度共享单一事实源）。
 * - 严格零空壳原则：无真实内容的字段与维度直接返回 null，绝不输出占位文案。
 * - 改动文件清单不在此渲染，统一由外层宿主挂载单一 TaskReportChangedFilesList，杜绝重复。
 */

export type UnifiedReportDensity = "full" | "compact";

function cleanReportMd(
  raw: string | null | undefined,
  reportTitle: string | undefined,
  density: UnifiedReportDensity,
): string {
  return sanitizeReportMarkdown(raw, reportTitle, {
    demoteRemainingH1: density === "full",
  });
}

function proseClassName(density: UnifiedReportDensity): string {
  return density === "full" ? "gs-report-prose" : "gs-report-dock-prose";
}

export function ReportMetricStrip({
  metrics,
  density,
}: {
  metrics: ReadonlyArray<string>;
  density: UnifiedReportDensity;
}) {
  const valid = metrics.filter((m) => m.trim().length > 0);
  if (valid.length === 0) return null;

  return (
    <div className="gs-report-metric-strip">
      {valid.map((raw, idx) => {
        const parts = parseReportMetricParts(raw);
        return parts ? (
          <div key={idx} className="flex flex-col gap-0.5 min-w-0">
            <span className="text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
              {parts.label}
            </span>
            <div className="flex flex-wrap items-baseline gap-1.5 tabular-nums">
              <span
                className={
                  density === "full"
                    ? "text-[16px] leading-[22px] font-semibold text-[var(--foreground,var(--gs-text-strong))]"
                    : "text-[15px] leading-[20px] font-semibold text-[var(--foreground,var(--gs-text-strong))]"
                }
              >
                {parts.value}
              </span>
              {parts.delta ? (
                <span
                  className={
                    density === "full"
                      ? "text-[12px] text-[var(--muted-foreground,var(--gs-text-muted))]"
                      : "text-[11px] gs-text-muted"
                  }
                >
                  {parts.delta}
                </span>
              ) : null}
            </div>
          </div>
        ) : (
          <div
            key={idx}
            className={
              density === "full"
                ? "text-[13px] font-medium text-[var(--foreground,var(--gs-text))] tabular-nums break-words"
                : "text-[12px] font-medium text-[var(--foreground,var(--gs-text))] tabular-nums break-words"
            }
          >
            {raw}
          </div>
        );
      })}
    </div>
  );
}

export function ReportGateChecksDisclosure({
  gateReport,
  density,
  testId,
}: {
  gateReport: GateReport | null | undefined;
  density: UnifiedReportDensity;
  testId?: string;
}) {
  const checks = gateReport?.checks ?? [];
  if (checks.length === 0) return null;
  const passed = checks.filter((c) => c.ok).length;
  const hasFailed =
    gateReport?.status === "failed" || checks.some((c) => !c.ok);

  const disclosure = (
    <details className="gs-report-disclosure" open={hasFailed}>
      <summary>
        <span className="inline-flex items-center gap-1.5 min-w-0">
          <StudioIcon
            name={hasFailed ? "alert-triangle" : "shield-check"}
            size="xs"
            tone={hasFailed ? "danger" : "success"}
          />
          <span
            className={
              density === "full"
                ? "text-[var(--foreground,var(--gs-text))]"
                : "text-[var(--foreground,var(--gs-text-strong))]"
            }
          >
            确定性门禁校验
          </span>
          <span
            className={`font-mono tabular-nums ${
              density === "full" ? "text-[12px]" : "text-[11px]"
            } ${
              hasFailed
                ? "text-[var(--destructive,var(--gs-danger))]"
                : "text-[var(--success,var(--gs-success))]"
            }`}
          >
            {passed}/{checks.length} 通过
          </span>
        </span>
        <StudioIcon
          name="chevron-right"
          size="xs"
          className="gs-disclosure-chevron shrink-0"
        />
      </summary>
      <div className="mt-2 pl-4 flex flex-col divide-y divide-[var(--border,var(--gs-hairline))]">
        {checks.map((chk) => (
          <div
            key={chk.name}
            className="flex flex-wrap items-start justify-between gap-2 sm:gap-3 py-2 first:pt-1 last:pb-1 text-[12px] min-w-0"
          >
            <span className="inline-flex items-center gap-1.5 font-mono text-[var(--gs-text)] min-w-0">
              <StudioIcon
                name={chk.ok ? "check-circle" : "alert-triangle"}
                size="xs"
                tone={chk.ok ? "success" : "danger"}
                className="shrink-0"
              />
              <span className="truncate">{chk.name}</span>
            </span>
            <span
              className={`min-w-0 max-w-[55%] break-words [overflow-wrap:anywhere] text-right ${
                chk.ok
                  ? "gs-text-muted"
                  : chk.severity === "hard"
                    ? "gs-status-text-danger font-medium"
                    : "gs-status-text-warning font-medium"
              }`}
            >
              {chk.detail}
            </span>
          </div>
        ))}
      </div>
    </details>
  );

  if (testId) {
    return <section data-testid={testId}>{disclosure}</section>;
  }
  return disclosure;
}

export function ReportVisualMediaGallery({
  imageLightboxItems,
  avArtifacts = [],
  titleLabel = "关联视觉与视听产物",
  density,
  testId,
  galleryTestId,
  buttonTestIdPrefix,
  onOpenImage,
  resolveArtifactMediaUrl,
}: {
  imageLightboxItems: ReadonlyArray<MediaLightboxItem>;
  avArtifacts?: ReadonlyArray<TaskReportProcessArtifact>;
  titleLabel?: string;
  density: UnifiedReportDensity;
  testId?: string;
  galleryTestId?: string;
  buttonTestIdPrefix?: string;
  onOpenImage: (idx: number) => void;
  resolveArtifactMediaUrl?: (path: string, rawUrl?: string | null) => string;
}) {
  const totalCount = imageLightboxItems.length + avArtifacts.length;
  if (totalCount === 0) return null;

  return (
    <div data-testid={testId} className="flex flex-col gap-3 min-w-0">
      <div
        className={`inline-flex items-center gap-1.5 font-medium text-[var(--muted-foreground,var(--gs-text-muted))] ${
          density === "full" ? "text-[12px]" : "text-[11px]"
        }`}
      >
        <StudioIcon name="image" size="xs" tone="muted" />
        <span>{titleLabel}</span>
        <span className="font-mono text-[11px] tabular-nums text-[var(--faint-foreground,var(--gs-text-subtle))]">
          {totalCount}
        </span>
      </div>

      {imageLightboxItems.length > 0 ? (
        <div
          data-testid={galleryTestId}
          className={
            density === "full"
              ? "grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3 min-w-0"
              : "grid grid-cols-1 sm:grid-cols-2 gap-2 min-w-0"
          }
        >
          {imageLightboxItems.map((imgItem, idx) => (
            <InlineMediaThumbnail
              key={imgItem.id}
              item={imgItem}
              variant="grid"
              buttonTestId={
                buttonTestIdPrefix
                  ? `${buttonTestIdPrefix}${imgItem.sourcePath ?? imgItem.id}`
                  : undefined
              }
              onOpen={() => onOpenImage(idx)}
            />
          ))}
        </div>
      ) : null}

      {avArtifacts.length > 0 && resolveArtifactMediaUrl ? (
        <div className="space-y-2 min-w-0">
          {avArtifacts.map((art) => {
            const mediaUrl = resolveArtifactMediaUrl(art.path, art.rawUrl);
            return art.kind === "audio" ? (
              <AudioMediaCard
                key={art.path}
                src={mediaUrl}
                title={art.title || art.name}
              />
            ) : (
              <VideoMediaCard
                key={art.path}
                src={mediaUrl}
                title={art.title || art.name}
              />
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

export function ReportDecisionsList({
  decisions,
  density,
}: {
  decisions: TaskReportRecord["decisions"];
  density: UnifiedReportDensity;
}) {
  if (decisions.length === 0) return null;
  const isFull = density === "full";

  return (
    <div className="flex flex-col divide-y divide-[var(--border,var(--gs-hairline))] min-w-0">
      {decisions.map((d, idx) => (
        <div
          key={idx}
          className={`${
            isFull ? "py-2.5 gap-1" : "py-2 space-y-1"
          } first:pt-1 last:pb-1 flex flex-col min-w-0`}
        >
          <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 min-w-0">
            <span
              className={`min-w-0 max-w-full break-words [overflow-wrap:anywhere] font-semibold ${
                isFull
                  ? "text-[14px] text-[var(--foreground,var(--gs-text-strong))]"
                  : "text-[13px] text-[var(--gs-text)]"
              }`}
            >
              {d.title}
            </span>
            <span
              className={`shrink-0 whitespace-nowrap ${
                isFull
                  ? "text-[12px] text-[var(--faint-foreground,var(--gs-text-subtle))]"
                  : "text-[11px] gs-text-muted"
              }`}
            >
              {REPORT_OWNER_LABEL_MAP[d.owner] ?? d.owner}
            </span>
          </div>
          <p
            className={`${
              isFull
                ? "text-[14px] leading-[1.68] text-[var(--foreground,var(--gs-text))]"
                : "text-[12px] leading-relaxed text-[var(--gs-text)]"
            } break-words [overflow-wrap:anywhere]`}
          >
            {d.decision}
          </p>
          {d.rationale ? (
            <p
              className={`${
                isFull ? "text-[13px] leading-[1.62]" : "text-[11px] leading-relaxed"
              } gs-text-muted break-words [overflow-wrap:anywhere]`}
            >
              依据：{d.rationale}
            </p>
          ) : null}
          {d.alternatives.length > 0 ? (
            <div
              className={`${
                isFull
                  ? "text-[12px] text-[var(--faint-foreground,var(--gs-text-subtle))]"
                  : "text-[11px] gs-text-muted"
              } break-words [overflow-wrap:anywhere]`}
            >
              {isFull ? "备选：" : "未采纳备选："}
              {d.alternatives.join("；")}
            </div>
          ) : null}
        </div>
      ))}
    </div>
  );
}

export function ReportTechChoicesList({
  technicalChoices,
  density,
}: {
  technicalChoices: TaskReportRecord["technicalChoices"];
  density: UnifiedReportDensity;
}) {
  if (technicalChoices.length === 0) return null;
  const isFull = density === "full";

  return (
    <div className="flex flex-col divide-y divide-[var(--border,var(--gs-hairline))] min-w-0">
      {technicalChoices.map((tc, idx) => (
        <div
          key={idx}
          className={`${
            isFull ? "py-2.5 gap-1" : "py-2 space-y-1"
          } first:pt-1 last:pb-1 flex flex-col min-w-0`}
        >
          <div
            className={`min-w-0 max-w-full font-semibold break-words [overflow-wrap:anywhere] ${
              isFull
                ? "text-[14px] text-[var(--foreground,var(--gs-text-strong))]"
                : "text-[13px] text-[var(--gs-text)]"
            }`}
          >
            {tc.topic}
          </div>
          <p
            className={`font-medium break-words [overflow-wrap:anywhere] ${
              isFull
                ? "text-[14px] leading-[1.65] text-[var(--foreground,var(--gs-text))]"
                : "text-[12px] text-[var(--gs-text)]"
            }`}
          >
            {tc.chosen}
          </p>
          {tc.rationale ? (
            <p
              className={`${
                isFull ? "text-[13px] leading-[1.62]" : "text-[11px] leading-relaxed"
              } gs-text-secondary break-words [overflow-wrap:anywhere]`}
            >
              选型理由：{tc.rationale}
            </p>
          ) : null}
          {tc.alternatives.length > 0 ? (
            <div
              className={`${
                isFull
                  ? "text-[12px] text-[var(--faint-foreground,var(--gs-text-subtle))]"
                  : "text-[11px] gs-text-muted"
              } break-words [overflow-wrap:anywhere]`}
            >
              备选对比：{tc.alternatives.join(" / ")}
            </div>
          ) : null}
          {tc.tradeoffs ? (
            <div
              className={`${
                isFull
                  ? "text-[12px] text-[var(--faint-foreground,var(--gs-text-subtle))]"
                  : "text-[11px] gs-text-muted"
              } break-words [overflow-wrap:anywhere]`}
            >
              权衡取舍：{tc.tradeoffs}
            </div>
          ) : null}
        </div>
      ))}
    </div>
  );
}

export function hasArchitectureContent(
  architecture: TaskReportRecord["architecture"] | null | undefined,
): boolean {
  if (!architecture) return false;
  return Boolean(
    architecture.overview.trim() ||
      architecture.modules.length > 0 ||
      architecture.dataFlow.trim() ||
      architecture.boundaries.length > 0 ||
      architecture.diagramMermaid?.trim(),
  );
}

export function ReportArchitectureDetails({
  architecture,
  reportTitle,
  projectId,
  density,
  onOpenKnowledgeDoc,
}: {
  architecture: TaskReportRecord["architecture"];
  reportTitle?: string;
  projectId: string | null;
  density: UnifiedReportDensity;
  onOpenKnowledgeDoc: (path: string) => void;
}) {
  if (!hasArchitectureContent(architecture)) return null;
  const isFull = density === "full";
  const mermaidBlock = architecture.diagramMermaid?.trim()
    ? `\`\`\`mermaid\n${architecture.diagramMermaid.trim()}\n\`\`\``
    : "";

  return (
    <div className={`flex flex-col min-w-0 ${isFull ? "gap-3.5" : "gap-2 text-[12px]"}`}>
      {architecture.overview.trim() ? (
        <MarkdownContent
          content={cleanReportMd(architecture.overview, reportTitle, density)}
          className={proseClassName(density)}
          context={
            projectId
              ? { surface: "report", projectId, onOpenKnowledgeDoc }
              : { surface: "report", onOpenKnowledgeDoc }
          }
        />
      ) : null}

      {mermaidBlock && isFull ? (
        <div className="min-w-0">
          <MarkdownContent
            content={mermaidBlock}
            className="gs-report-prose"
            context={
              projectId
                ? { surface: "report", projectId, onOpenKnowledgeDoc }
                : { surface: "report", onOpenKnowledgeDoc }
            }
          />
        </div>
      ) : null}

      {architecture.modules.length > 0 ? (
        <div className={isFull ? "gs-report-two-col min-w-0 gap-4" : "space-y-2 min-w-0"}>
          {architecture.modules.map((mod, idx) => (
            <div
              key={idx}
              className={`border-t border-[var(--border,var(--gs-hairline))] pt-2 flex flex-col min-w-0 ${
                isFull ? "gap-1" : "gap-0.5"
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-1 min-w-0">
                <span
                  className={`min-w-0 max-w-full break-words [overflow-wrap:anywhere] font-semibold ${
                    isFull
                      ? "text-[13px] text-[var(--foreground,var(--gs-text-strong))]"
                      : "text-[12px] text-[var(--gs-text)]"
                  }`}
                >
                  {mod.name}
                </span>
                {!isFull && mod.paths.length > 0 ? (
                  <span className="font-mono text-[11px] gs-text-muted truncate max-w-full">
                    {mod.paths.join(", ")}
                  </span>
                ) : null}
              </div>
              <p
                className={`${
                  isFull ? "text-[13px] leading-[1.6]" : "text-[11px] leading-relaxed"
                } gs-text-secondary break-words [overflow-wrap:anywhere]`}
              >
                {mod.responsibility}
              </p>
              {isFull && mod.paths.length > 0 ? (
                <div className="flex flex-wrap gap-x-2 gap-y-0.5 pt-0.5 min-w-0">
                  {mod.paths.map((p) => (
                    <span
                      key={p}
                      className="max-w-full break-all font-mono text-[11px] text-[var(--faint-foreground,var(--gs-text-muted))]"
                    >
                      {p}
                    </span>
                  ))}
                </div>
              ) : null}
            </div>
          ))}
        </div>
      ) : null}

      {architecture.dataFlow.trim() ? (
        <div
          className={`border-t border-[var(--border,var(--gs-hairline))] pt-2 min-w-0 break-words ${
            isFull ? "text-[12px]" : "font-mono text-[11px] text-[var(--gs-text-secondary)]"
          }`}
        >
          <span
            className={
              isFull
                ? "font-semibold text-[var(--foreground,var(--gs-text-strong))]"
                : "font-sans font-medium text-[var(--gs-text)]"
            }
          >
            数据流：
          </span>
          <span className={isFull ? "font-mono text-[12px] gs-text-secondary" : ""}>
            {architecture.dataFlow}
          </span>
        </div>
      ) : null}

      {architecture.boundaries.length > 0 ? (
        isFull ? (
          <details
            className="gs-report-disclosure"
            open={architecture.boundaries.length <= 3}
          >
            <summary>
              <span>架构边界与约束（{architecture.boundaries.length}）</span>
              <StudioIcon
                name="chevron-right"
                size="xs"
                className="gs-disclosure-chevron shrink-0"
              />
            </summary>
            <div className="mt-2 pl-4">
              <ul className="list-disc pl-5 text-[13px] gs-text-secondary space-y-1">
                {architecture.boundaries.map((b, i) => (
                  <li key={i}>{b}</li>
                ))}
              </ul>
            </div>
          </details>
        ) : (
          <ul className="list-disc pl-4 space-y-0.5 text-[11px] gs-text-muted leading-relaxed">
            {architecture.boundaries.map((b, idx) => (
              <li key={idx}>{b}</li>
            ))}
          </ul>
        )
      ) : null}
    </div>
  );
}

/**
 * 仅渲染实施思路与步骤，绝不在此重复渲染改动文件清单（由外层单一 TaskReportChangedFilesList 负责）。
 */
export function ReportImplementationDetails({
  implementation,
  reportTitle,
  projectId,
  density,
  onOpenKnowledgeDoc,
}: {
  implementation: TaskReportRecord["implementation"];
  reportTitle?: string;
  projectId: string | null;
  density: UnifiedReportDensity;
  onOpenKnowledgeDoc: (path: string) => void;
}) {
  const hasApproach = Boolean(implementation.approach.trim());
  const hasSteps = implementation.steps.length > 0;
  if (!hasApproach && !hasSteps) return null;
  const isFull = density === "full";

  return (
    <div className={isFull ? "flex flex-col gap-3.5 min-w-0" : "space-y-2 text-[12px] min-w-0"}>
      {hasApproach ? (
        <MarkdownContent
          content={cleanReportMd(implementation.approach, reportTitle, density)}
          className={proseClassName(density)}
          context={
            projectId
              ? { surface: "report", projectId, onOpenKnowledgeDoc }
              : { surface: "report", onOpenKnowledgeDoc }
          }
        />
      ) : null}
      {hasSteps ? (
        <div className="flex flex-col gap-1.5">
          {isFull ? (
            <div className="text-[12px] font-medium text-[var(--muted-foreground,var(--gs-text-muted))]">
              实施步骤
            </div>
          ) : null}
          <ol
            className={
              isFull
                ? "list-decimal pl-5 text-[14px] leading-[1.68] text-[var(--foreground,var(--gs-text))] space-y-1"
                : "list-decimal pl-4 space-y-1 text-[var(--gs-text-secondary)] leading-relaxed"
            }
          >
            {implementation.steps.map((s, i) => (
              <li key={i}>{s}</li>
            ))}
          </ol>
        </div>
      ) : null}
    </div>
  );
}

export function ReportOutcomeDetails({
  outcome,
  gateReport,
  reportTitle,
  projectId,
  density,
  excludeSummaryText,
  includeGateChecks = true,
  onOpenKnowledgeDoc,
}: {
  outcome: TaskReportRecord["outcome"];
  gateReport?: GateReport | null;
  reportTitle?: string;
  projectId: string | null;
  density: UnifiedReportDensity;
  excludeSummaryText?: string | null;
  includeGateChecks?: boolean;
  onOpenKnowledgeDoc: (path: string) => void;
}) {
  const isFull = density === "full";
  const achievedTrimmed = outcome.achieved.trim();
  const showAchieved = Boolean(
    achievedTrimmed &&
      (!excludeSummaryText || achievedTrimmed !== excludeSummaryText.trim()),
  );
  const showMetrics = outcome.metrics.length > 0;
  const showGates = includeGateChecks && (gateReport?.checks.length ?? 0) > 0;
  const showVerification = Boolean(outcome.verification.trim());
  const showRisks = outcome.risksOrFollowups.length > 0;

  if (!showAchieved && !showMetrics && !showGates && !showVerification && !showRisks) {
    return null;
  }

  return (
    <div className={`flex flex-col min-w-0 ${isFull ? "gap-3.5" : "gap-3"}`}>
      {showAchieved ? (
        isFull ? (
          <MarkdownContent
            content={cleanReportMd(outcome.achieved, reportTitle, density)}
            className="gs-report-prose"
            context={
              projectId
                ? { surface: "report", projectId, onOpenKnowledgeDoc }
                : { surface: "report", onOpenKnowledgeDoc }
            }
          />
        ) : (
          <div className="space-y-1">
            <div className="text-[11px] font-medium gs-text-muted">达成效果</div>
            <MarkdownContent
              content={cleanReportMd(outcome.achieved, reportTitle, density)}
              className="gs-report-dock-prose"
              context={
                projectId
                  ? { surface: "report", projectId, onOpenKnowledgeDoc }
                  : { surface: "report", onOpenKnowledgeDoc }
              }
            />
          </div>
        )
      ) : null}

      {showMetrics ? (
        <ReportMetricStrip metrics={outcome.metrics} density={density} />
      ) : null}

      {showGates ? (
        <ReportGateChecksDisclosure gateReport={gateReport} density={density} />
      ) : null}

      {showVerification ? (
        <div className="border-t border-[var(--border,var(--gs-hairline))] pt-2 min-w-0 space-y-1">
          <div
            className={
              isFull
                ? "text-[12px] font-medium text-[var(--muted-foreground,var(--gs-text-muted))] mb-1"
                : "inline-flex items-center gap-1 text-[11px] font-medium gs-text-muted"
            }
          >
            {!isFull ? <StudioIcon name="shield-check" size="xs" tone="muted" /> : null}
            <span>{isFull ? "验证与自测证据" : "验收证据"}</span>
          </div>
          <MarkdownContent
            content={cleanReportMd(outcome.verification, reportTitle, density)}
            className={proseClassName(density)}
            context={
              projectId
                ? { surface: "report", projectId, onOpenKnowledgeDoc }
                : { surface: "report", onOpenKnowledgeDoc }
            }
          />
        </div>
      ) : null}

      {showRisks ? (
        <div className="border-t border-[var(--border,var(--gs-hairline))] pt-2 flex flex-col gap-1">
          <div
            className={`${
              isFull ? "text-[12px]" : "text-[12px]"
            } font-semibold text-[var(--warning,var(--gs-warning))]`}
          >
            {isFull ? "风险与后续事项" : "遗留风险 / 后续关注"}
          </div>
          <ul
            className={`list-disc gs-text-secondary ${
              isFull
                ? "pl-5 text-[13px] leading-[1.65] space-y-1"
                : "pl-4 text-[12px] leading-[1.6] space-y-0.5"
            }`}
          >
            {outcome.risksOrFollowups.map((r, i) => (
              <li key={i}>{r}</li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

/**
 * 故障诊断卡（严格零空壳）：
 * 仅渲染实际有值的列（问题现象 / 根因定位 / 修复策略）；
 * 三列与复现步骤/影响面全部为空时返回 null，绝不展示任何占位文本。
 */
export function ReportBugfixDiagnosisCard({
  bugfix,
  density,
  sectionAttrs,
  flashClass = "",
}: {
  bugfix: TaskReportTypedData["bugfix"] | null | undefined;
  density: UnifiedReportDensity;
  sectionAttrs?: Record<string, string>;
  flashClass?: string;
}) {
  if (!bugfix) return null;
  const symptom = bugfix.symptom?.trim() ?? "";
  const rootCause = bugfix.rootCause?.trim() ?? "";
  const fixStrategy = bugfix.fixStrategy?.trim() ?? "";
  const reproSteps = bugfix.reproductionSteps.filter((s) => s.trim().length > 0);
  const blastRadius = bugfix.blastRadius?.trim() ?? "";

  const cols: Array<{ key: string; label: string; value: string; emphasized?: boolean }> = [];
  if (symptom) cols.push({ key: "symptom", label: "问题现象", value: symptom });
  if (rootCause) cols.push({ key: "rootCause", label: "根因定位", value: rootCause, emphasized: true });
  if (fixStrategy) cols.push({ key: "fixStrategy", label: "修复策略", value: fixStrategy });

  if (cols.length === 0 && reproSteps.length === 0 && !blastRadius) {
    return null;
  }

  const gridClass =
    cols.length >= 3
      ? "grid grid-cols-1 md:grid-cols-3 gap-4 min-w-0"
      : cols.length === 2
        ? "grid grid-cols-1 md:grid-cols-2 gap-4 min-w-0"
        : "grid grid-cols-1 gap-3 min-w-0";

  return (
    <section
      data-testid="typed-bugfix-diagnosis"
      {...sectionAttrs}
      className={`gs-doc-section flex flex-col gap-3.5 min-w-0 ${flashClass}`}
    >
      <div className="flex items-center justify-between gap-2">
        <h2 className="gs-report-h2 inline-flex items-center gap-2">
          <StudioIcon name="wrench" size="sm" tone="muted" />
          <span>故障诊断卡</span>
        </h2>
      </div>

      {cols.length > 0 ? (
        <div className={gridClass}>
          {cols.map((col) => (
            <div
              key={col.key}
              className={
                col.emphasized
                  ? "rounded-[8px] bg-[var(--muted-fill,var(--gs-surface-subtle))] px-3 py-2.5 flex flex-col gap-1.5 min-w-0"
                  : "border-t border-[var(--border,var(--gs-hairline))] pt-2 flex flex-col gap-1.5 min-w-0"
              }
            >
              <div
                className={`text-[11px] ${
                  col.emphasized
                    ? "font-semibold text-[var(--foreground,var(--gs-text-strong))]"
                    : "font-medium gs-text-muted"
                }`}
              >
                {col.label}
              </div>
              <p
                className={`${
                  density === "full" ? "text-[13px] leading-[1.65]" : "text-[12px] leading-relaxed"
                } text-[var(--foreground,var(--gs-text))] break-words [overflow-wrap:anywhere]`}
              >
                {col.value}
              </p>
            </div>
          ))}
        </div>
      ) : null}

      {reproSteps.length > 0 ? (
        <div className="flex flex-col gap-1.5 pt-1">
          <div className="text-[12px] font-medium gs-text-muted">复现路径</div>
          <ol className="list-decimal pl-5 text-[13px] leading-[1.65] gs-text-secondary space-y-1">
            {reproSteps.map((step, i) => (
              <li key={i}>{step}</li>
            ))}
          </ol>
        </div>
      ) : null}

      {blastRadius ? (
        <div className="text-[13px] leading-[1.65] gs-text-secondary break-words [overflow-wrap:anywhere]">
          <span className="font-semibold text-[var(--gs-text-strong)]">影响面评估：</span>
          {blastRadius}
        </div>
      ) : null}
    </section>
  );
}

/**
 * 辅助面板紧凑模式下按报告类型呈现的首屏核心高亮（空内容严格返回 null）。
 */
export function ReportTypedHighlightSection({
  reportType,
  typedData,
  imageLightboxItems,
  activeTypeIcon,
  onOpenImage,
}: {
  reportType: TaskReportType;
  typedData: TaskReportTypedData;
  imageLightboxItems: ReadonlyArray<MediaLightboxItem>;
  activeTypeIcon: StudioIconName;
  onOpenImage: (idx: number) => void;
}) {
  const isVisualFirst =
    (reportType === "art_asset" || reportType === "ui_ux_craft") &&
    imageLightboxItems.length > 0;

  if (reportType === "art_asset" || reportType === "ui_ux_craft") {
    const dir =
      typedData.artAudio?.creativeDirection?.trim() ||
      typedData.uiUx?.visualDirection?.trim() ||
      "";
    if (!dir && !isVisualFirst) return null;
    return (
      <section
        data-testid="drawer-typed-highlight"
        className="border-t border-[var(--border,var(--gs-hairline))] pt-2.5 space-y-2"
      >
        <div className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-[var(--gs-text-strong)]">
          <StudioIcon name={activeTypeIcon} size="xs" tone="muted" />
          <span>
            {reportType === "art_asset" ? "视听方向与成品预览" : "视觉方向与交互效果"}
          </span>
        </div>
        {dir ? (
          <p className="text-[12px] text-[var(--gs-text)] leading-[1.6] break-words [overflow-wrap:anywhere]">
            {dir}
          </p>
        ) : null}
        {isVisualFirst ? (
          <ReportVisualMediaGallery
            imageLightboxItems={imageLightboxItems}
            titleLabel="视觉产出"
            density="compact"
            buttonTestIdPrefix="inspector-visual-shot-"
            onOpenImage={onOpenImage}
          />
        ) : null}
      </section>
    );
  }

  if (reportType === "bugfix_investigation" && typedData.bugfix) {
    const rootCause = typedData.bugfix.rootCause?.trim() ?? "";
    const fixStrategy = typedData.bugfix.fixStrategy?.trim() ?? "";
    if (!rootCause && !fixStrategy) return null;
    return (
      <section
        data-testid="drawer-typed-highlight"
        className="border-t border-[var(--border,var(--gs-hairline))] pt-2.5 space-y-2"
      >
        <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--gs-text-strong)]">
          <StudioIcon name="wrench" size="sm" tone="muted" />
          <span>根因与修复诊断</span>
        </div>
        {rootCause ? (
          <div className="text-[12px] text-[var(--gs-text)] leading-relaxed break-words [overflow-wrap:anywhere]">
            <span className="font-semibold text-[var(--gs-text-strong)]">根因：</span>
            {rootCause}
          </div>
        ) : null}
        {fixStrategy ? (
          <div className="text-[12px] gs-text-secondary leading-relaxed break-words [overflow-wrap:anywhere]">
            <span className="font-semibold text-[var(--gs-text-strong)]">修复：</span>
            {fixStrategy}
          </div>
        ) : null}
      </section>
    );
  }

  if (reportType === "qa_verification" && typedData.qa) {
    const qMeta = getQaVerdictMeta(typedData.qa.verdict);
    return (
      <section
        data-testid="drawer-typed-highlight"
        className="border-t border-[var(--border,var(--gs-hairline))] pt-2.5 space-y-2"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-[var(--gs-text-strong)]">
            <StudioIcon name={qMeta.icon} size="xs" tone="muted" />
            <span>QA 质量门禁结论</span>
          </span>
          <span className={`text-[12px] font-semibold ${getQaVerdictTextClass(typedData.qa.verdict)}`}>
            {qMeta.label}
          </span>
        </div>
        {typedData.qa.testScope ? (
          <p className="text-[12px] text-[var(--gs-text)] break-words">
            {typedData.qa.testScope}
          </p>
        ) : null}
        {typedData.qa.defects.length > 0 ? (
          <div className="text-[11px] gs-text-muted">
            缺陷总数 {typedData.qa.defects.length} 项
          </div>
        ) : null}
      </section>
    );
  }

  if (reportType === "research_evaluation" && typedData.research) {
    const rec = typedData.research.recommendation?.trim() ?? "";
    const optCount = typedData.research.optionsComparison.length;
    if (!rec && optCount === 0) return null;
    return (
      <section
        data-testid="drawer-typed-highlight"
        className="border-t border-[var(--border,var(--gs-hairline))] pt-2.5 space-y-2"
      >
        <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--gs-text-strong)]">
          <StudioIcon name="search-check" size="sm" tone="muted" />
          <span>推荐结论</span>
        </div>
        {rec ? (
          <p className="text-[12px] text-[var(--gs-text)] leading-relaxed break-words">
            {rec}
          </p>
        ) : null}
        {optCount > 0 ? (
          <div className="text-[11px] gs-text-muted">
            已横向对比 {optCount} 个候选方案
          </div>
        ) : null}
      </section>
    );
  }

  if (reportType === "game_design" && typedData.design) {
    const goal = typedData.design.designGoals[0]?.trim() ?? "";
    const reqs = typedData.design.requirementStates;
    if (!goal && reqs.length === 0 && !typedData.design.coreMechanics?.trim()) return null;
    return (
      <section
        data-testid="drawer-typed-highlight"
        className="border-t border-[var(--border,var(--gs-hairline))] pt-2.5 space-y-2"
      >
        <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--gs-text-strong)]">
          <StudioIcon name="lightbulb" size="sm" tone="muted" />
          <span>策划核心与需求锁定</span>
        </div>
        {goal ? (
          <p className="text-[12px] text-[var(--gs-text)] break-words">{goal}</p>
        ) : null}
        {reqs.length > 0 ? (
          <div className="text-[11px] gs-text-muted">
            已锁定 {reqs.filter((r) => r.state === "locked").length} / 共 {reqs.length} 项需求
          </div>
        ) : null}
      </section>
    );
  }

  if (reportType === "release_ops" && typedData.releaseOps) {
    const scope = typedData.releaseOps.releaseScope?.trim() ?? "";
    const rollback = typedData.releaseOps.rollbackPlan?.trim() ?? "";
    if (!scope && !rollback) return null;
    return (
      <section
        data-testid="drawer-typed-highlight"
        className="border-t border-[var(--border,var(--gs-hairline))] pt-2.5 space-y-2"
      >
        <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--gs-text-strong)]">
          <StudioIcon name="rocket" size="sm" tone="muted" />
          <span>发布范围与回滚预案</span>
        </div>
        {scope ? (
          <p className="text-[12px] text-[var(--gs-text)] break-words">{scope}</p>
        ) : null}
        {rollback ? (
          <p className="text-[11px] gs-text-muted break-words">回滚：{rollback}</p>
        ) : null}
      </section>
    );
  }

  return null;
}

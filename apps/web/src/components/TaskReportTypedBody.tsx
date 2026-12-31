import { useRef, type MouseEvent as ReactMouseEvent } from "react";
import {
  type ReportAnnotationAnchor,
  type TaskReportDiffFileSummary,
  type TaskReportDiffFilesResponse,
  type TaskReportProcessArtifact,
  type TaskReportRecord,
} from "../lib/api";
import { isEditableEventTarget } from "../lib/chat-quotes-ui";
import type { TargetReportAnnotationsController } from "../lib/use-target-report-annotations";
import type { MediaLightboxItem } from "../lib/media-viewer";
import {
  ART_ASSET_KIND_LABEL_MAP,
  getClientTypedData,
  getOptionVerdictMeta,
  getOptionVerdictTextClass,
  getQaCaseResultMeta,
  getQaCaseResultTextClass,
  getQaDefectSeverityMeta,
  getQaDefectSeverityTextClass,
  getQaDefectStatusLabel,
  getQaVerdictMeta,
  getQaVerdictTextClass,
  getReportTypeIcon,
  getRequirementStateMeta,
  getRequirementStateTextClass,
  getResearchConfidenceMeta,
  getResearchConfidenceTextClass,
  resolveClientReportType,
  sanitizeReportMarkdown,
} from "../lib/task-report-presentation";
import { UI_HELP_COPY } from "../lib/ui-help-copy";
import { StudioIcon } from "./icons";
import { MarkdownContent } from "./MarkdownContent";
import {
  QuoteContextMenu,
  copyTextSafely,
  useQuoteContextMenu,
  type QuoteContextMenuItem,
} from "./quotes";
import { ReportInlineAnnotationLayer } from "./ReportInlineAnnotationLayer";
import {
  ReportArchitectureDetails,
  ReportBugfixDiagnosisCard,
  ReportDecisionsList,
  ReportImplementationDetails,
  ReportOutcomeDetails,
  ReportTechChoicesList,
  ReportVisualMediaGallery,
  hasArchitectureContent,
} from "./reports/UnifiedTaskReportSections";
import { TaskReportChangedFilesList } from "./TaskReportChangedFilesList";
import { EmbeddedScrollRegion } from "./ui/EmbeddedScrollRegion";
import { StudioHelpTip } from "./ui/StudioHelpTip";

export interface TaskReportTypedBodyProps {
  projectId: string;
  report: TaskReportRecord;
  reconciledChangedFiles: TaskReportDiffFileSummary[];
  diffManifest: TaskReportDiffFilesResponse | null;
  loadingDiffManifest: boolean;
  activeDiffFilePath: string | null;
  onSelectChangedFile: (file: TaskReportDiffFileSummary) => void;
  imageLightboxItems: MediaLightboxItem[];
  avArtifacts: TaskReportProcessArtifact[];
  docArtifacts: TaskReportProcessArtifact[];
  previewArtifactPath: string | null;
  previewArtifactKind: string;
  previewArtifactContent: string | null;
  loadingArtifact: boolean;
  artifactError: string | null;
  resolveArtifactMediaUrl: (path: string, rawUrl?: string | null) => string;
  onTogglePreviewArtifact: (path: string) => void;
  onOpenImageLightbox: (index: number) => void;
  onOpenKnowledgeDoc: (path: string) => void;
  onStartEdit: () => void;
  flashedSectionKey?: string | null;
  artifactAnnotationsController?: TargetReportAnnotationsController | null;
  hoveredArtifactAnnotationId?: string | null;
  flashedArtifactAnnotationId?: string | null;
  onHoverArtifactAnnotation?: (id: string | null) => void;
  onRequestConvertArtifactInDrawer?: (
    artifactPath: string,
    annotationId: string,
  ) => void;
  onQuoteArtifactCard?: (
    artifactPath: string,
    excerpt?: string | null,
  ) => void;
  onQuoteArtifactSelection?: (
    artifactPath: string,
    anchor: ReportAnnotationAnchor,
  ) => void;
}

/**
 * 完整画布报告渲染器（density="full"）：
 * 共享 UnifiedTaskReportSections 单一权威核心；严格零空壳占位；
 * 混合任务报告中的美术/视频/音频媒体一律一等公民置顶画廊呈现，改动文件清单全局仅挂载一次。
 */
export function TaskReportTypedBody({
  projectId,
  report,
  reconciledChangedFiles,
  diffManifest,
  loadingDiffManifest,
  activeDiffFilePath,
  onSelectChangedFile,
  imageLightboxItems,
  avArtifacts,
  docArtifacts,
  previewArtifactPath,
  previewArtifactKind,
  previewArtifactContent,
  loadingArtifact,
  artifactError,
  resolveArtifactMediaUrl,
  onTogglePreviewArtifact,
  onOpenImageLightbox,
  onOpenKnowledgeDoc,
  onStartEdit,
  flashedSectionKey = null,
  artifactAnnotationsController = null,
  hoveredArtifactAnnotationId = null,
  flashedArtifactAnnotationId = null,
  onHoverArtifactAnnotation,
  onRequestConvertArtifactInDrawer,
  onQuoteArtifactCard,
  onQuoteArtifactSelection,
}: TaskReportTypedBodyProps) {
  const { reportType } = resolveClientReportType(report);
  const typedData = getClientTypedData(report);
  const cleanMd = (raw: string | null | undefined) =>
    sanitizeReportMarkdown(raw, report.title, { demoteRemainingH1: true });
  const artifactPreviewRef = useRef<HTMLDivElement | null>(null);
  const {
    selectedCardId,
    clearSelection,
    contextMenu: artifactContextMenu,
    openContextMenu: openArtifactContextMenu,
    closeContextMenu: closeArtifactContextMenu,
  } = useQuoteContextMenu();

  const sectionAnnotationAttrs = (sectionKey: string, sectionLabel: string) => ({
    "data-annotation-section-key": sectionKey,
    "data-annotation-section-label": sectionLabel,
  });

  const flashClass = (sectionKey: string) =>
    flashedSectionKey === sectionKey ? "gs-annotation-flash" : "";

  const handleOpenArtifactPillContextMenu = (
    e: ReactMouseEvent<HTMLElement>,
    artifactPath: string,
  ) => {
    if (isEditableEventTarget(e.target)) return;
    e.preventDefault();
    e.stopPropagation();
    const items: QuoteContextMenuItem[] = [
      ...(onQuoteArtifactCard
        ? [
            {
              id: "quote",
              label: "引用此过程产物到总控对话",
              icon: "quote" as const,
              onSelect: () => {
                const excerpt =
                  previewArtifactPath === artifactPath
                    ? previewArtifactContent?.slice(0, 240)
                    : undefined;
                onQuoteArtifactCard(artifactPath, excerpt);
              },
            },
          ]
        : []),
      {
        id: "copy-path",
        label: "复制产物路径",
        icon: "copy",
        dividerBefore: Boolean(onQuoteArtifactCard),
        onSelect: () => void copyTextSafely(artifactPath),
      },
    ];
    openArtifactContextMenu(e.clientX, e.clientY, items, {
      cardId: artifactPath,
      headerLabel: "过程产物",
    });
  };

  const handleOpenArtifactPreviewContextMenu = (
    e: ReactMouseEvent<HTMLElement>,
    artifactPath: string,
  ) => {
    if (isEditableEventTarget(e.target)) return;
    const sel = typeof window !== "undefined" ? window.getSelection() : null;
    if (sel && !sel.isCollapsed && sel.toString().trim().length >= 2) {
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    const items: QuoteContextMenuItem[] = [
      ...(onQuoteArtifactCard
        ? [
            {
              id: "quote-preview",
              label: "引用当前产物摘录",
              icon: "quote" as const,
              onSelect: () =>
                onQuoteArtifactCard(
                  artifactPath,
                  previewArtifactContent?.slice(0, 240),
                ),
            },
          ]
        : []),
      {
        id: "copy-content",
        label: "复制产物正文",
        icon: "copy",
        dividerBefore: Boolean(onQuoteArtifactCard),
        onSelect: () => void copyTextSafely(previewArtifactContent ?? artifactPath),
      },
    ];
    openArtifactContextMenu(e.clientX, e.clientY, items, {
      cardId: artifactPath,
      headerLabel: "过程产物",
    });
  };

  const hasMedia = imageLightboxItems.length > 0 || avArtifacts.length > 0;
  const hasArch = hasArchitectureContent(report.architecture);

  const renderExecutiveSummaryBlock = () => {
    if (!report.executiveSummary?.trim()) return null;
    return (
      <section
        {...sectionAnnotationAttrs("executiveSummary", "执行摘要")}
        className={`border-b border-[var(--border,var(--gs-border))] pb-3.5 pt-1 flex flex-col gap-1.5 min-w-0 ${flashClass("executiveSummary")}`}
      >
        <div className="inline-flex items-center gap-1.5 text-[12px] font-medium text-[var(--muted-foreground,var(--gs-text-muted))]">
          <StudioIcon name={getReportTypeIcon(reportType)} size="xs" tone="muted" />
          <span>执行摘要</span>
        </div>
        <MarkdownContent
          content={cleanMd(report.executiveSummary)}
          className="gs-report-prose"
          context={{ surface: "report", projectId, onOpenKnowledgeDoc }}
        />
      </section>
    );
  };

  const renderMixedMediaGallery = () => {
    if (!hasMedia) return null;
    return (
      <section
        data-testid="typed-mixed-media-gallery"
        {...sectionAnnotationAttrs("mixedMedia", "关联视觉与视听成果")}
        className={`gs-doc-section flex flex-col gap-3 min-w-0 ${flashClass("mixedMedia")}`}
      >
        <ReportVisualMediaGallery
          imageLightboxItems={imageLightboxItems}
          avArtifacts={avArtifacts}
          titleLabel="关联视觉与视听成果"
          density="full"
          galleryTestId="task-report-image-artifacts"
          onOpenImage={onOpenImageLightbox}
          resolveArtifactMediaUrl={resolveArtifactMediaUrl}
        />
      </section>
    );
  };

  const renderDecisionsSection = (heading = "采用的决策与取舍") => {
    if (report.decisions.length === 0) return null;
    return (
      <section
        {...sectionAnnotationAttrs("decisions", heading)}
        className={`gs-doc-section flex flex-col gap-3 min-w-0 ${flashClass("decisions")}`}
      >
        <div className="flex items-center justify-between gap-2">
          <h2 className="gs-report-h2 inline-flex items-center gap-2">
            <StudioIcon name="shield-check" size="sm" tone="muted" />
            <span>{heading}</span>
            <span className="text-[12px] font-normal tabular-nums text-[var(--faint-foreground,var(--gs-text-subtle))]">
              {report.decisions.length}
            </span>
          </h2>
        </div>
        <ReportDecisionsList decisions={report.decisions} density="full" />
      </section>
    );
  };

  const renderTechChoicesSection = (heading = "2. 技术方案与选型理由") => {
    if (report.technicalChoices.length === 0) return null;
    return (
      <section
        {...sectionAnnotationAttrs("technicalChoices", heading)}
        className={`gs-doc-section flex flex-col gap-3 min-w-0 ${flashClass("technicalChoices")}`}
      >
        <div className="flex items-center justify-between gap-2">
          <h2 className="gs-report-h2 inline-flex items-center gap-2">
            <StudioIcon name="cpu" size="sm" tone="muted" />
            <span>{heading}</span>
            <span className="text-[12px] font-normal tabular-nums text-[var(--faint-foreground,var(--gs-text-subtle))]">
              {report.technicalChoices.length}
            </span>
          </h2>
        </div>
        <ReportTechChoicesList
          technicalChoices={report.technicalChoices}
          density="full"
        />
      </section>
    );
  };

  const renderArchitectureSection = (heading = "3. 整体架构设计") => {
    if (!hasArch) return null;
    return (
      <section
        {...sectionAnnotationAttrs("architecture", heading)}
        className={`gs-doc-section flex flex-col gap-3.5 min-w-0 ${flashClass("architecture")}`}
      >
        <div className="flex items-center justify-between gap-2">
          <h2 className="gs-report-h2 inline-flex items-center gap-2">
            <StudioIcon name="network" size="sm" tone="muted" />
            <span>{heading}</span>
          </h2>
        </div>
        <ReportArchitectureDetails
          architecture={report.architecture}
          reportTitle={report.title}
          projectId={projectId}
          density="full"
          onOpenKnowledgeDoc={onOpenKnowledgeDoc}
        />
      </section>
    );
  };

  const renderProcessDocsAndWiki = () => {
    const hasAnything =
      docArtifacts.length > 0 || report.wikiDocsUpdated.length > 0;
    if (!hasAnything) return null;

    return (
      <div className="flex flex-col gap-3 min-w-0 pt-2 border-t border-[var(--gs-wiki-hairline)]">
        {docArtifacts.length > 0 && (
          <div className="flex flex-col gap-2.5 min-w-0">
            <div className="inline-flex items-center gap-1.5 text-[11px] font-semibold gs-text-muted">
              <span>关联过程文档（已隔离出 Wiki）</span>
              <StudioHelpTip
                testId="report-process-artifacts-help"
                title={UI_HELP_COPY.processArchiveIsolation.title}
                content={UI_HELP_COPY.processArchiveIsolation.body}
              />
            </div>
            <div className="flex flex-wrap gap-1.5 min-w-0">
              {docArtifacts.map((art) => {
                const isMarkdownDoc = /\.(?:md|markdown|mdx)$/i.test(art.path);
                const selected = !isMarkdownDoc && previewArtifactPath === art.path;
                const cardSelected = selectedCardId === art.path;
                return (
                  <button
                    key={art.path}
                    type="button"
                    data-testid={`process-artifact-pill-${art.path}`}
                    data-card-selected={cardSelected ? "true" : "false"}
                    title={
                      isMarkdownDoc
                        ? `${art.path}（点击在辅助面板打开文档）`
                        : art.path
                    }
                    data-active={selected ? "true" : "false"}
                    onClick={() => {
                      if (isMarkdownDoc) {
                        onOpenKnowledgeDoc(art.path);
                      } else {
                        onTogglePreviewArtifact(art.path);
                      }
                    }}
                    onContextMenu={(e) =>
                      handleOpenArtifactPillContextMenu(e, art.path)
                    }
                    className={`inline-flex max-w-full min-w-0 items-center gap-1.5 rounded-md border-0 px-2 py-1 text-left text-[11px] font-mono transition ${
                      selected || cardSelected
                        ? "bg-[var(--surface-selected,var(--gs-surface-active))] text-[var(--gs-text-strong)]"
                        : "bg-transparent text-[var(--muted-foreground,var(--gs-text-secondary))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--gs-text)]"
                    } ${cardSelected ? "gs-quote-card-selected" : ""}`}
                  >
                    <StudioIcon name="file-text" size="xs" className="shrink-0" />
                    <span className="truncate">{art.path}</span>
                  </button>
                );
              })}
            </div>
            {previewArtifactPath && (
              <EmbeddedScrollRegion
                axes="vertical"
                maxHeightClassName="max-h-96"
                viewportRef={artifactPreviewRef}
                viewportTestId="process-artifact-preview"
                data-annotation-nested-root="true"
                ariaLabel="过程产物正文"
                onContextMenu={(e) =>
                  handleOpenArtifactPreviewContextMenu(e, previewArtifactPath)
                }
                className="border-t border-[var(--gs-hairline)] pt-3"
                viewportClassName="relative pr-6 flex flex-col gap-2"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-[11px] gs-text-muted truncate">
                    {previewArtifactPath}
                  </span>
                </div>
                {loadingArtifact ? (
                  <div className="text-xs gs-text-muted">正在加载过程产物…</div>
                ) : artifactError ? (
                  <div className="text-xs gs-status-text-danger">{artifactError}</div>
                ) : previewArtifactKind === "markdown" ? (
                  <MarkdownContent
                    content={previewArtifactContent ?? ""}
                    className="gs-wiki-prose text-xs"
                    context={{
                      surface: "report",
                      projectId,
                      docPath: previewArtifactPath,
                      onOpenKnowledgeDoc,
                    }}
                  />
                ) : (
                  <pre className="font-mono text-[11px] whitespace-pre-wrap break-words [overflow-wrap:anywhere]">
                    {previewArtifactContent ?? ""}
                  </pre>
                )}
                {artifactAnnotationsController && (
                  <ReportInlineAnnotationLayer
                    containerRef={artifactPreviewRef}
                    active={
                      (previewArtifactKind === "markdown" ||
                        previewArtifactKind === "text" ||
                        previewArtifactKind === "json") &&
                      !loadingArtifact &&
                      !artifactError
                    }
                    controller={artifactAnnotationsController}
                    hoveredAnnotationId={hoveredArtifactAnnotationId}
                    flashedAnnotationId={flashedArtifactAnnotationId}
                    onHoverAnnotation={onHoverArtifactAnnotation}
                    onRequestConvertInDrawer={
                      onRequestConvertArtifactInDrawer
                        ? (annId) =>
                            onRequestConvertArtifactInDrawer(
                              previewArtifactPath,
                              annId,
                            )
                        : undefined
                    }
                    onQuoteSelection={
                      onQuoteArtifactSelection
                        ? (anchor) =>
                            onQuoteArtifactSelection(
                              previewArtifactPath,
                              anchor,
                            )
                        : undefined
                    }
                    quoteActionLabel="引用"
                    suppressedToolbar={Boolean(artifactContextMenu?.open)}
                  />
                )}
              </EmbeddedScrollRegion>
            )}
            <QuoteContextMenu
              open={Boolean(artifactContextMenu?.open)}
              x={artifactContextMenu?.x ?? 0}
              y={artifactContextMenu?.y ?? 0}
              headerLabel={artifactContextMenu?.headerLabel}
              items={artifactContextMenu?.items ?? []}
              onClose={() => {
                closeArtifactContextMenu();
                clearSelection();
              }}
            />
          </div>
        )}

        {report.wikiDocsUpdated.length > 0 && (
          <div className="flex flex-col gap-2 min-w-0">
            <div className="text-[11px] font-semibold gs-text-muted">
              同步固化的核心 Wiki 资产
            </div>
            <div className="flex flex-wrap gap-1.5 min-w-0">
              {report.wikiDocsUpdated.map((doc) => (
                <button
                  key={doc.path}
                  type="button"
                  data-testid={`report-wiki-doc-${doc.path}`}
                  title={`${doc.title} (${doc.path})`}
                  onClick={() => onOpenKnowledgeDoc(doc.path)}
                  className="inline-flex max-w-full min-w-0 items-center gap-1.5 rounded-md border-0 bg-transparent px-2 py-1 text-left text-[11px] text-[var(--gs-text-secondary)] hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--gs-text-strong)] transition"
                >
                  <StudioIcon name="book-open" size="xs" className="shrink-0" />
                  <span className="min-w-0 truncate">{doc.title}</span>
                  <span className="min-w-0 max-w-[45%] shrink-0 truncate font-mono text-[11px] gs-text-muted">
                    ({doc.path})
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    );
  };

  const renderImplementationSection = (heading = "实施做法与改动范围") => {
    const hasImpl = Boolean(
      report.implementation.approach.trim() ||
        report.implementation.steps.length > 0 ||
        reconciledChangedFiles.length > 0 ||
        docArtifacts.length > 0 ||
        report.wikiDocsUpdated.length > 0,
    );
    if (!hasImpl) return null;

    return (
      <section
        {...sectionAnnotationAttrs("implementation", heading)}
        className={`gs-doc-section flex flex-col gap-3.5 min-w-0 ${flashClass("implementation")}`}
      >
        <div className="flex items-center justify-between gap-2">
          <h2 className="gs-report-h2 inline-flex items-center gap-2">
            <StudioIcon name="wrench" size="sm" tone="muted" />
            <span>{heading}</span>
          </h2>
        </div>

        <ReportImplementationDetails
          implementation={report.implementation}
          reportTitle={report.title}
          projectId={projectId}
          density="full"
          onOpenKnowledgeDoc={onOpenKnowledgeDoc}
        />

        {reconciledChangedFiles.length > 0 && (
          <TaskReportChangedFilesList
            files={reconciledChangedFiles}
            activeFilePath={activeDiffFilePath}
            loading={loadingDiffManifest}
            totals={
              diffManifest?.taskId === report.taskId ? diffManifest.totals : null
            }
            unavailableReason={
              diffManifest?.taskId === report.taskId
                ? diffManifest.unavailableReason
                : null
            }
            resetKey={report.taskId}
            onSelectFile={onSelectChangedFile}
          />
        )}

        {renderProcessDocsAndWiki()}
      </section>
    );
  };

  const renderOutcomeSection = (heading = "达成效果与验收证据") => {
    const gateChecks = report.gateReport?.checks ?? [];
    const hasOut = Boolean(
      report.outcome.achieved.trim() ||
        report.outcome.metrics.length > 0 ||
        gateChecks.length > 0 ||
        report.outcome.verification.trim() ||
        report.outcome.risksOrFollowups.length > 0,
    );
    if (!hasOut) return null;

    return (
      <section
        {...sectionAnnotationAttrs("outcome", heading)}
        className={`gs-doc-section flex flex-col gap-3.5 min-w-0 ${flashClass("outcome")}`}
      >
        <div className="flex items-center justify-between gap-2">
          <h2 className="gs-report-h2 inline-flex items-center gap-2">
            <StudioIcon name="check-circle" size="sm" tone="muted" />
            <span>{heading}</span>
          </h2>
        </div>
        <ReportOutcomeDetails
          outcome={report.outcome}
          gateReport={report.gateReport}
          reportTitle={report.title}
          projectId={projectId}
          density="full"
          onOpenKnowledgeDoc={onOpenKnowledgeDoc}
        />
      </section>
    );
  };

  // ============ 按 8 类报告渲染行业原生专属版式 ============

  if (reportType === "art_asset") {
    const art = typedData.artAudio;
    return (
      <div
        data-testid="typed-report-body"
        data-report-type={reportType}
        className="flex flex-col gap-6 min-w-0"
      >
        {renderExecutiveSummaryBlock()}

        {hasMedia && (
          <section
            data-testid="typed-art-showcase"
            {...sectionAnnotationAttrs("artShowcase", "视听成品展台")}
            className={`gs-doc-section flex flex-col gap-3.5 min-w-0 ${flashClass("artShowcase")}`}
          >
            <ReportVisualMediaGallery
              imageLightboxItems={imageLightboxItems}
              avArtifacts={avArtifacts}
              titleLabel="视听成品展台"
              density="full"
              galleryTestId="task-report-image-artifacts"
              onOpenImage={onOpenImageLightbox}
              resolveArtifactMediaUrl={resolveArtifactMediaUrl}
            />
          </section>
        )}

        {(art?.assetSpecs.length ?? 0) > 0 && (
          <section
            data-testid="typed-art-specs-table"
            {...sectionAnnotationAttrs("artSpecs", "视听资产规格清单")}
            className={`gs-doc-section flex flex-col gap-3 min-w-0 ${flashClass("artSpecs")}`}
          >
            <div className="flex items-center justify-between gap-2">
              <h2 className="gs-report-h2 inline-flex items-center gap-2">
                <StudioIcon name="table" size="sm" tone="muted" />
                <span>视听资产规格清单</span>
                <span className="font-mono text-[12px] font-normal tabular-nums text-[var(--muted-foreground,var(--gs-text-muted))]">
                  {art!.assetSpecs.length}
                </span>
              </h2>
            </div>
            <div className="gs-report-table-wrap">
              <table className="gs-report-hairline-table">
                <thead>
                  <tr>
                    <th>资产名称</th>
                    <th>类型</th>
                    <th>规格与路径</th>
                  </tr>
                </thead>
                <tbody>
                  {art!.assetSpecs.map((item, idx) => (
                    <tr key={idx}>
                      <td className="font-medium text-[var(--foreground,var(--gs-text-strong))]">
                        <div>{item.name}</div>
                        {item.notes && (
                          <div className="mt-0.5 text-[12px] font-normal text-[var(--muted-foreground,var(--gs-text-muted))] whitespace-normal">
                            {item.notes}
                          </div>
                        )}
                      </td>
                      <td className="text-[12px] text-[var(--muted-foreground,var(--gs-text-secondary))]">
                        {ART_ASSET_KIND_LABEL_MAP[item.assetType] ?? item.assetType}
                      </td>
                      <td className="text-[12px] whitespace-normal">
                        {item.specs && (
                          <div className="text-[var(--foreground,var(--gs-text))]">{item.specs}</div>
                        )}
                        {item.path && (
                          <code className="block max-w-full break-all font-mono text-[11px] gs-text-muted">
                            {item.path}
                          </code>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {(art?.creativeDirection || art?.styleRationale) && (
          <section
            {...sectionAnnotationAttrs("artCreative", "风格方向与创作依据")}
            className={`gs-doc-section flex flex-col gap-3 min-w-0 ${flashClass("artCreative")}`}
          >
            <div className="flex items-center justify-between gap-2">
              <h2 className="gs-report-h2 inline-flex items-center gap-2">
                <StudioIcon name="palette" size="sm" tone="muted" />
                <span>风格方向与创作依据</span>
              </h2>
            </div>
            {art.creativeDirection && (
              <div className="text-[14px] leading-[1.7] text-[var(--foreground,var(--gs-text))] break-words [overflow-wrap:anywhere]">
                <span className="font-semibold text-[var(--gs-text-strong)]">美术方向：</span>
                {art.creativeDirection}
              </div>
            )}
            {art.styleRationale && (
              <div className="text-[14px] leading-[1.7] gs-text-secondary break-words [overflow-wrap:anywhere]">
                <span className="font-semibold text-[var(--gs-text-strong)]">设计依据：</span>
                {art.styleRationale}
              </div>
            )}
          </section>
        )}

        {renderDecisionsSection("关键创作决策")}

        {(art?.productionPipeline || art?.engineIntegrationNotes) && (
          <section
            {...sectionAnnotationAttrs("artPipeline", "制作管线与引擎集成")}
            className={`gs-doc-section flex flex-col gap-3 min-w-0 ${flashClass("artPipeline")}`}
          >
            <div className="flex items-center justify-between gap-2">
              <h2 className="gs-report-h2 inline-flex items-center gap-2">
                <StudioIcon name="wand" size="sm" tone="muted" />
                <span>制作管线与引擎集成</span>
              </h2>
            </div>
            {art.productionPipeline && (
              <MarkdownContent
                content={cleanMd(art.productionPipeline)}
                className="gs-report-prose"
                context={{ surface: "report", projectId, onOpenKnowledgeDoc }}
              />
            )}
            {art.engineIntegrationNotes && (
              <div className="border-t border-[var(--border,var(--gs-hairline))] pt-2 text-[13px] leading-[1.65] gs-text-secondary break-words [overflow-wrap:anywhere]">
                <span className="font-semibold text-[var(--gs-text-strong)]">引擎集成说明：</span>
                {art.engineIntegrationNotes}
              </div>
            )}
          </section>
        )}

        {renderImplementationSection("关联文件与过程产出")}

        {(art?.reviewChecklist.length ?? 0) > 0 && (
          <section
            {...sectionAnnotationAttrs("artReview", "视听质检核查项")}
            className={`gs-doc-section flex flex-col gap-2.5 min-w-0 ${flashClass("artReview")}`}
          >
            <details
              className="gs-report-disclosure"
              open={art!.reviewChecklist.length <= 3}
            >
              <summary>
                <span className="inline-flex items-center gap-2">
                  <StudioIcon name="check-circle" size="xs" tone="muted" />
                  <span className="text-[var(--foreground,var(--gs-text))]">视听质检核查项</span>
                  <span className="font-mono text-[11px] tabular-nums gs-text-muted">
                    {art!.reviewChecklist.length}
                  </span>
                </span>
                <StudioIcon name="chevron-right" size="xs" className="gs-disclosure-chevron shrink-0" />
              </summary>
              <div className="mt-2 pl-4">
                <ul className="list-disc pl-5 text-[13px] leading-[1.65] text-[var(--foreground,var(--gs-text))] space-y-1">
                  {art!.reviewChecklist.map((chk, idx) => (
                    <li key={idx}>{chk}</li>
                  ))}
                </ul>
              </div>
            </details>
          </section>
        )}

        {renderOutcomeSection("验收结果与反馈")}
        {renderTechChoicesSection("补充选型说明")}
        {renderArchitectureSection("补充结构说明")}
      </div>
    );
  }

  if (reportType === "bugfix_investigation") {
    const bug = typedData.bugfix;
    return (
      <div
        data-testid="typed-report-body"
        data-report-type={reportType}
        className="flex flex-col gap-6 min-w-0"
      >
        {renderExecutiveSummaryBlock()}
        {renderMixedMediaGallery()}

        <ReportBugfixDiagnosisCard
          bugfix={bug}
          density="full"
          sectionAttrs={sectionAnnotationAttrs("bugfixDiagnosis", "故障诊断卡")}
          flashClass={flashClass("bugfixDiagnosis")}
        />

        {renderDecisionsSection("修复取舍与决策")}
        {renderImplementationSection("具体改动与代码 Diff")}

        {(bug?.regressionChecks.length ?? 0) > 0 && (
          <section
            {...sectionAnnotationAttrs("bugfixRegression", "回归验证清单")}
            className={`gs-doc-section flex flex-col gap-2.5 min-w-0 ${flashClass("bugfixRegression")}`}
          >
            <details
              className="gs-report-disclosure"
              open={bug!.regressionChecks.length <= 3}
            >
              <summary>
                <span className="inline-flex items-center gap-2">
                  <StudioIcon name="shield-check" size="xs" tone="muted" />
                  <span className="text-[var(--foreground,var(--gs-text))]">回归验证清单</span>
                  <span className="font-mono text-[11px] tabular-nums gs-text-muted">
                    {bug!.regressionChecks.length}
                  </span>
                </span>
                <StudioIcon name="chevron-right" size="xs" className="gs-disclosure-chevron shrink-0" />
              </summary>
              <div className="mt-2 pl-4">
                <ul className="list-disc pl-5 text-[13px] leading-[1.65] text-[var(--foreground,var(--gs-text))] space-y-1">
                  {bug!.regressionChecks.map((chk, idx) => (
                    <li key={idx}>{chk}</li>
                  ))}
                </ul>
              </div>
            </details>
          </section>
        )}

        {renderOutcomeSection("验证结果与上线状态")}
        {renderTechChoicesSection("补充选型说明")}
        {renderArchitectureSection("补充架构说明")}
      </div>
    );
  }

  if (reportType === "ui_ux_craft") {
    const ui = typedData.uiUx;
    return (
      <div
        data-testid="typed-report-body"
        data-report-type={reportType}
        className="flex flex-col gap-6 min-w-0"
      >
        {renderExecutiveSummaryBlock()}

        {hasMedia && (
          <section
            {...sectionAnnotationAttrs("uiShowcase", "界面视觉实机效果图")}
            className={`gs-doc-section flex flex-col gap-3.5 min-w-0 ${flashClass("uiShowcase")}`}
          >
            <ReportVisualMediaGallery
              imageLightboxItems={imageLightboxItems}
              avArtifacts={avArtifacts}
              titleLabel="界面视觉实机效果图"
              density="full"
              galleryTestId="task-report-image-artifacts"
              onOpenImage={onOpenImageLightbox}
              resolveArtifactMediaUrl={resolveArtifactMediaUrl}
            />
          </section>
        )}

        {(ui?.visualDirection || (ui?.interactionChanges.length ?? 0) > 0 || (ui?.designTokensOrStyles.length ?? 0) > 0) && (
          <section
            data-testid="typed-ui-comparison"
            {...sectionAnnotationAttrs("uiComparison", "视觉与交互改进对照")}
            className={`gs-doc-section flex flex-col gap-3.5 min-w-0 ${flashClass("uiComparison")}`}
          >
            <div className="flex items-center justify-between gap-2">
              <h2 className="gs-report-h2 inline-flex items-center gap-2">
                <StudioIcon name="palette" size="sm" tone="muted" />
                <span>视觉与交互改进对照</span>
              </h2>
            </div>
            {ui?.visualDirection && (
              <div className="text-[14px] leading-[1.7] text-[var(--foreground,var(--gs-text))] break-words [overflow-wrap:anywhere]">
                <span className="font-semibold text-[var(--gs-text-strong)]">视觉方向：</span>
                {ui.visualDirection}
              </div>
            )}
            {(ui?.interactionChanges.length ?? 0) > 0 && (
              <div className="flex flex-col divide-y divide-[var(--border,var(--gs-hairline))] min-w-0">
                {ui!.interactionChanges.map((chg, idx) => (
                  <div
                    key={idx}
                    className="flex flex-col gap-2 min-w-0 py-3 first:pt-1 last:pb-1"
                  >
                    <div className="text-[14px] font-semibold text-[var(--gs-text-strong)] break-words">
                      {chg.area}
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-[13px] leading-[1.6] min-w-0">
                      {chg.before && (
                        <div
                          data-compare-role="before"
                          className="border-t border-[var(--border,var(--gs-hairline))] pt-2 min-w-0"
                        >
                          <div className="text-[11px] font-medium gs-text-muted mb-1">改前</div>
                          <div className="gs-text-secondary break-words [overflow-wrap:anywhere]">{chg.before}</div>
                        </div>
                      )}
                      <div
                        data-compare-role="after"
                        className="rounded-[8px] bg-[var(--muted-fill,var(--gs-surface-subtle))] px-3 py-2.5 min-w-0"
                      >
                        <div className="text-[11px] font-semibold text-[var(--gs-text-strong)] mb-1">改后</div>
                        <div className="text-[var(--foreground,var(--gs-text))] break-words [overflow-wrap:anywhere]">{chg.after}</div>
                      </div>
                    </div>
                    {chg.rationale && (
                      <div className="text-[12px] gs-text-muted break-words [overflow-wrap:anywhere]">
                        设计依据：{chg.rationale}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
            {(ui?.designTokensOrStyles.length ?? 0) > 0 && (
              <div className="flex flex-wrap gap-x-3 gap-y-1 min-w-0">
                {ui!.designTokensOrStyles.map((tok, i) => (
                  <code
                    key={i}
                    className="font-mono text-[12px] text-[var(--muted-foreground,var(--gs-text-secondary))]"
                  >
                    {tok}
                  </code>
                ))}
              </div>
            )}
          </section>
        )}

        {renderDecisionsSection("交互与视觉关键决策")}
        {renderImplementationSection("组件落地与改动文件")}

        {(ui?.responsiveAndThemeChecks.length ?? 0) > 0 && (
          <section
            {...sectionAnnotationAttrs("uiChecks", "双主题与多端实机验收")}
            className={`gs-doc-section flex flex-col gap-2.5 min-w-0 ${flashClass("uiChecks")}`}
          >
            <details
              className="gs-report-disclosure"
              open={ui!.responsiveAndThemeChecks.length <= 3}
            >
              <summary>
                <span className="inline-flex items-center gap-2">
                  <StudioIcon name="check-circle" size="xs" tone="muted" />
                  <span className="text-[var(--foreground,var(--gs-text))]">双主题与多端实机验收</span>
                  <span className="font-mono text-[11px] tabular-nums gs-text-muted">
                    {ui!.responsiveAndThemeChecks.length}
                  </span>
                </span>
                <StudioIcon name="chevron-right" size="xs" className="gs-disclosure-chevron shrink-0" />
              </summary>
              <div className="mt-2 pl-4">
                <ul className="list-disc pl-5 text-[13px] leading-[1.65] text-[var(--foreground,var(--gs-text))] space-y-1">
                  {ui!.responsiveAndThemeChecks.map((chk, idx) => (
                    <li key={idx}>{chk}</li>
                  ))}
                </ul>
              </div>
            </details>
          </section>
        )}

        {renderOutcomeSection("最终效果与门禁验证")}
        {renderTechChoicesSection("补充技术选型")}
        {renderArchitectureSection("补充结构说明")}
      </div>
    );
  }

  if (reportType === "game_design") {
    const des = typedData.design;
    const reqs = des?.requirementStates ?? [];
    const lockedCount = reqs.filter((r) => r.state === "locked").length;
    const assumptionCount = reqs.filter((r) => r.state === "assumption").length;
    const hasDesignMechanics = Boolean(
      (des?.designGoals.length ?? 0) > 0 ||
        des?.coreMechanics?.trim() ||
        des?.balanceAndFormulas?.trim() ||
        (des?.playerFlowOrScenarios.length ?? 0) > 0,
    );

    return (
      <div
        data-testid="typed-report-body"
        data-report-type={reportType}
        className="flex flex-col gap-6 min-w-0"
      >
        {renderExecutiveSummaryBlock()}
        {renderMixedMediaGallery()}

        {hasDesignMechanics && (
          <section
            {...sectionAnnotationAttrs("designMechanics", "核心玩法机制与体验目标")}
            className={`gs-doc-section flex flex-col gap-3.5 min-w-0 ${flashClass("designMechanics")}`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="gs-report-h2 inline-flex items-center gap-2">
                <StudioIcon name="lightbulb" size="sm" tone="muted" />
                <span>核心玩法机制与体验目标</span>
              </h2>
              {reqs.length > 0 && (
                <div className="flex items-center gap-2 text-[12px] tabular-nums">
                  <span className="text-[var(--muted-foreground,var(--gs-text-muted))]">
                    已锁定 {lockedCount}
                  </span>
                  {assumptionCount > 0 && (
                    <span className="text-[var(--warning,var(--gs-warning))] font-medium">
                      待拍板假设 {assumptionCount}
                    </span>
                  )}
                </div>
              )}
            </div>

            {(des?.designGoals.length ?? 0) > 0 && (
              <ul className="list-disc pl-5 text-[14px] leading-[1.7] text-[var(--foreground,var(--gs-text))] space-y-1">
                {des!.designGoals.map((g, i) => (
                  <li key={i}>{g}</li>
                ))}
              </ul>
            )}

            {des?.coreMechanics && (
              <div className="border-t border-[var(--border,var(--gs-hairline))] pt-2">
                <div className="text-[12px] font-medium gs-text-muted mb-1">核心机制规则</div>
                <MarkdownContent
                  content={cleanMd(des.coreMechanics)}
                  className="gs-report-prose"
                  context={{ surface: "report", projectId, onOpenKnowledgeDoc }}
                />
              </div>
            )}

            {des?.balanceAndFormulas && (
              <div className="border-t border-[var(--border,var(--gs-hairline))] pt-2">
                <div className="text-[12px] font-medium gs-text-muted mb-1">数值平衡与公式边界</div>
                <MarkdownContent
                  content={cleanMd(des.balanceAndFormulas)}
                  className="gs-report-prose font-mono"
                  context={{ surface: "report", projectId, onOpenKnowledgeDoc }}
                />
              </div>
            )}

            {(des?.playerFlowOrScenarios.length ?? 0) > 0 && (
              <div className="flex flex-col gap-1">
                <div className="text-[12px] font-medium gs-text-muted">玩家动线与场景闭环</div>
                <ol className="list-decimal pl-5 text-[13px] leading-[1.65] gs-text-secondary space-y-1">
                  {des!.playerFlowOrScenarios.map((flow, i) => (
                    <li key={i}>{flow}</li>
                  ))}
                </ol>
              </div>
            )}
          </section>
        )}

        {reqs.length > 0 && (
          <section
            data-testid="typed-design-requirements"
            {...sectionAnnotationAttrs("designRequirements", "三态需求锁定表")}
            className={`gs-doc-section flex flex-col gap-3 min-w-0 ${flashClass("designRequirements")}`}
          >
            <div className="flex items-center justify-between gap-2">
              <h2 className="gs-report-h2 inline-flex items-center gap-2">
                <StudioIcon name="layers" size="sm" tone="muted" />
                <span>三态需求锁定表</span>
                <span className="font-mono text-[12px] font-normal tabular-nums gs-text-muted">
                  {reqs.length}
                </span>
              </h2>
            </div>
            <div className="gs-report-table-wrap">
              <table className="gs-report-hairline-table">
                <thead>
                  <tr>
                    <th>需求项</th>
                    <th>状态</th>
                  </tr>
                </thead>
                <tbody>
                  {reqs.map((r, idx) => {
                    const st = getRequirementStateMeta(r.state);
                    return (
                      <tr key={idx}>
                        <td className="whitespace-normal">
                          <div className="font-medium text-[var(--foreground,var(--gs-text))]">
                            {r.item}
                          </div>
                          {r.note && (
                            <div className="mt-0.5 text-[12px] gs-text-muted">
                              {r.note}
                            </div>
                          )}
                        </td>
                        <td className={`text-[12px] ${getRequirementStateTextClass(r.state)}`}>
                          {st.label}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {renderDecisionsSection("关键策划决策与取舍")}

        {(des?.openQuestions.length ?? 0) > 0 && (
          <section
            {...sectionAnnotationAttrs("designOpenQuestions", "待拍板 / 开放问题")}
            className={`rounded-[8px] bg-[var(--muted-fill,var(--gs-surface-subtle))] px-3 py-2.5 flex flex-col gap-1.5 min-w-0 ${flashClass("designOpenQuestions")}`}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="text-xs font-semibold">待拍板 / 开放问题</div>
            </div>
            <ul className="list-disc pl-5 text-xs space-y-1">
              {des!.openQuestions.map((q, i) => (
                <li key={i}>{q}</li>
              ))}
            </ul>
          </section>
        )}

        {renderImplementationSection("固化策划文档与过程产物")}
        {renderOutcomeSection("推演校验与验收结论")}
      </div>
    );
  }

  if (reportType === "research_evaluation") {
    const res = typedData.research;
    return (
      <div
        data-testid="typed-report-body"
        data-report-type={reportType}
        className="flex flex-col gap-6 min-w-0"
      >
        {renderExecutiveSummaryBlock()}
        {renderMixedMediaGallery()}

        {(res?.recommendation || (res?.nextActions.length ?? 0) > 0) && (
          <section
            data-testid="typed-research-recommendation"
            {...sectionAnnotationAttrs("researchRecommendation", "最终推荐方案与下一步行动")}
            className={`gs-doc-section flex flex-col gap-3 min-w-0 ${flashClass("researchRecommendation")}`}
          >
            <div className="flex items-center justify-between gap-2">
              <h2 className="gs-report-h2 inline-flex items-center gap-2">
                <StudioIcon name="search-check" size="sm" tone="muted" />
                <span>最终推荐方案与下一步行动</span>
              </h2>
            </div>
            {res?.recommendation && (
              <div className="rounded-[8px] bg-[var(--muted-fill,var(--gs-surface-subtle))] px-3 py-2.5">
                <MarkdownContent
                  content={cleanMd(res.recommendation)}
                  className="gs-report-prose"
                  context={{ surface: "report", projectId, onOpenKnowledgeDoc }}
                />
              </div>
            )}
            {(res?.nextActions.length ?? 0) > 0 && (
              <div className="flex flex-col gap-1">
                <div className="text-[12px] font-medium gs-text-muted">建议下一步行动</div>
                <ol className="list-decimal pl-5 text-[14px] leading-[1.7] text-[var(--foreground,var(--gs-text))] space-y-1">
                  {res!.nextActions.map((act, i) => (
                    <li key={i}>{act}</li>
                  ))}
                </ol>
              </div>
            )}
          </section>
        )}

        {(res?.optionsComparison.length ?? 0) > 0 && (
          <section
            data-testid="typed-research-matrix"
            {...sectionAnnotationAttrs("researchMatrix", "候选方案横向对比矩阵")}
            className={`gs-doc-section flex flex-col gap-3 min-w-0 ${flashClass("researchMatrix")}`}
          >
            <div className="flex items-center justify-between gap-2">
              <h2 className="gs-report-h2 inline-flex items-center gap-2">
                <StudioIcon name="table" size="sm" tone="muted" />
                <span>候选方案横向对比矩阵</span>
                <span className="font-mono text-[12px] font-normal tabular-nums gs-text-muted">
                  {res!.optionsComparison.length}
                </span>
              </h2>
            </div>
            <div className="gs-report-two-col min-w-0">
              {res!.optionsComparison.map((opt, idx) => {
                const vMeta = getOptionVerdictMeta(opt.verdict);
                return (
                  <div
                    key={idx}
                    className={`${
                      opt.verdict === "recommended"
                        ? "rounded-[8px] bg-[var(--muted-fill,var(--gs-surface-subtle))] px-3 py-2.5"
                        : "border-t border-[var(--border,var(--gs-hairline))] pt-2"
                    } flex flex-col gap-1.5 min-w-0 py-0.5`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
                      <span className="min-w-0 break-words text-[14px] font-semibold text-[var(--foreground,var(--gs-text-strong))]">
                        {opt.option}
                      </span>
                      <span className={`shrink-0 text-[12px] ${getOptionVerdictTextClass(opt.verdict)}`}>
                        {vMeta.label}
                      </span>
                    </div>
                    {opt.pros.length > 0 && (
                      <div className="text-[13px] leading-[1.6] text-[var(--foreground,var(--gs-text))]">
                        <span className="font-medium gs-text-muted">优势：</span>
                        {opt.pros.join("；")}
                      </div>
                    )}
                    {opt.cons.length > 0 && (
                      <div className="text-[13px] leading-[1.6] gs-text-secondary">
                        <span className="font-medium gs-text-muted">局限：</span>
                        {opt.cons.join("；")}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {(res?.findings.length ?? 0) > 0 && (
          <section
            {...sectionAnnotationAttrs("researchFindings", "关键发现与分级证据")}
            className={`gs-doc-section flex flex-col gap-3 min-w-0 ${flashClass("researchFindings")}`}
          >
            <div className="flex items-center justify-between gap-2">
              <h2 className="gs-report-h2 inline-flex items-center gap-2">
                <StudioIcon name="shield-check" size="sm" tone="muted" />
                <span>关键发现与分级证据</span>
                <span className="font-mono text-[12px] font-normal tabular-nums gs-text-muted">
                  {res!.findings.length}
                </span>
              </h2>
            </div>
            <div className="flex flex-col divide-y divide-[var(--border,var(--gs-hairline))] min-w-0">
              {res!.findings.map((f, idx) => {
                const cMeta = getResearchConfidenceMeta(f.confidence);
                return (
                  <div
                    key={idx}
                    className="py-2.5 first:pt-1 last:pb-1 flex flex-col gap-1 min-w-0"
                  >
                    <div className="flex flex-wrap items-baseline justify-between gap-2 min-w-0">
                      <span className="min-w-0 flex-1 text-[14px] leading-[1.6] font-medium text-[var(--foreground,var(--gs-text))] break-words [overflow-wrap:anywhere]">
                        {f.claim}
                      </span>
                      <span className={`shrink-0 text-[12px] ${getResearchConfidenceTextClass(f.confidence)}`}>
                        {cMeta.label}
                      </span>
                    </div>
                    {f.evidence && (
                      <div className="text-[12px] leading-[1.55] gs-text-muted break-words [overflow-wrap:anywhere]">
                        证据来源：{f.evidence}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {(res?.methodology || (res?.researchQuestions.length ?? 0) > 0) && (
          <section
            {...sectionAnnotationAttrs("researchMethodology", "调研问题与研究方法")}
            className={`gs-doc-section flex flex-col gap-2.5 min-w-0 ${flashClass("researchMethodology")}`}
          >
            <details
              className="gs-report-disclosure"
              open={res!.researchQuestions.length <= 3}
            >
              <summary>
                <span className="inline-flex items-center gap-2">
                  <StudioIcon name="book-open" size="xs" tone="muted" />
                  <span className="text-[var(--foreground,var(--gs-text))]">调研问题与研究方法</span>
                </span>
                <StudioIcon name="chevron-right" size="xs" className="gs-disclosure-chevron shrink-0" />
              </summary>
              <div className="mt-2 pl-4 flex flex-col gap-2">
                {res?.methodology && (
                  <p className="text-[13px] gs-text-secondary leading-[1.65] break-words [overflow-wrap:anywhere]">
                    {res.methodology}
                  </p>
                )}
                {(res?.researchQuestions.length ?? 0) > 0 && (
                  <ul className="list-disc pl-5 text-[13px] leading-[1.65] gs-text-secondary space-y-1">
                    {res!.researchQuestions.map((q, i) => (
                      <li key={i}>{q}</li>
                    ))}
                  </ul>
                )}
              </div>
            </details>
          </section>
        )}

        {renderDecisionsSection("评估裁决与关键决策")}
        {renderTechChoicesSection("技术备选对照")}
        {renderImplementationSection("调研产出文档与参考")}
        {renderOutcomeSection("调研收口结论")}
      </div>
    );
  }

  if (reportType === "qa_verification") {
    const qa = typedData.qa;
    const vMeta = getQaVerdictMeta(qa?.verdict);
    const defects = qa?.defects ?? [];
    const hardCount = defects.filter((d) => d.severity === "hard_fail").length;
    const p1Count = defects.filter((d) => d.severity === "p1").length;
    const p2Count = defects.filter((d) => d.severity === "p2").length;

    return (
      <div
        data-testid="typed-report-body"
        data-report-type={reportType}
        className="flex flex-col gap-6 min-w-0"
      >
        <section
          data-testid="typed-qa-verdict-banner"
          {...sectionAnnotationAttrs("qaVerdict", "验收结论与测试范围")}
          className={`border-b border-[var(--border,var(--gs-border))] pb-3.5 pt-1 flex flex-col gap-1.5 min-w-0 ${flashClass("qaVerdict")}`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
            <span className={`inline-flex items-center gap-2 text-[15px] font-semibold ${getQaVerdictTextClass(qa?.verdict)}`}>
              <StudioIcon name={vMeta.icon} size="md" />
              <span>验收结论：{vMeta.label}</span>
            </span>
            {(hardCount > 0 || p1Count > 0 || p2Count > 0) && (
              <div className="flex flex-wrap items-center gap-2.5 text-[12px] font-mono tabular-nums">
                {hardCount > 0 && (
                  <span className="font-semibold text-[var(--destructive,var(--gs-danger))]">
                    Hard Fail {hardCount}
                  </span>
                )}
                {p1Count > 0 && (
                  <span className="font-semibold text-[var(--warning,var(--gs-warning))]">
                    P1 {p1Count}
                  </span>
                )}
                {p2Count > 0 && (
                  <span className="text-[var(--muted-foreground,var(--gs-text-muted))]">
                    P2 {p2Count}
                  </span>
                )}
              </div>
            )}
          </div>
          {qa?.testScope && (
            <div className="text-[13px] leading-[1.65] text-[var(--foreground,var(--gs-text))] break-words [overflow-wrap:anywhere]">
              <span className="font-medium gs-text-muted">测试范围：</span>
              {qa.testScope}
            </div>
          )}
          {qa?.coverageSummary && (
            <div className="text-[13px] leading-[1.6] gs-text-secondary break-words [overflow-wrap:anywhere]">
              <span className="font-medium gs-text-muted">覆盖情况：</span>
              {qa.coverageSummary}
            </div>
          )}
        </section>

        {renderExecutiveSummaryBlock()}
        {renderMixedMediaGallery()}

        {defects.length > 0 && (
          <section
            data-testid="typed-qa-defects"
            {...sectionAnnotationAttrs("qaDefects", "分级缺陷清单")}
            className={`gs-doc-section flex flex-col gap-3 min-w-0 ${flashClass("qaDefects")}`}
          >
            <div className="flex items-center justify-between gap-2">
              <h2 className="gs-report-h2 inline-flex items-center gap-2">
                <StudioIcon name="alert-triangle" size="sm" tone="muted" />
                <span>分级缺陷清单</span>
                <span className="font-mono text-[12px] font-normal tabular-nums gs-text-muted">
                  {defects.length}
                </span>
              </h2>
            </div>
            <div className="flex flex-col divide-y divide-[var(--border,var(--gs-hairline))] min-w-0">
              {defects.map((def, idx) => {
                const sMeta = getQaDefectSeverityMeta(def.severity);
                return (
                  <div
                    key={idx}
                    className="py-2.5 first:pt-1 last:pb-1 flex flex-col gap-1 min-w-0"
                  >
                    <div className="flex flex-wrap items-baseline justify-between gap-2 min-w-0">
                      <div className="flex flex-wrap items-baseline gap-2 min-w-0">
                        <span className={`shrink-0 font-mono text-[12px] tabular-nums ${getQaDefectSeverityTextClass(def.severity)}`}>
                          {sMeta.label}
                        </span>
                        <span className="min-w-0 break-words text-[14px] font-medium text-[var(--foreground,var(--gs-text-strong))]">
                          {def.title}
                        </span>
                      </div>
                      <span className="shrink-0 text-[12px] gs-text-muted">
                        {getQaDefectStatusLabel(def.status)}
                      </span>
                    </div>
                    {def.detail && (
                      <p className="text-[13px] leading-[1.6] gs-text-secondary break-words [overflow-wrap:anywhere]">
                        {def.detail}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {(qa?.testMatrix.length ?? 0) > 0 && (
          <section
            {...sectionAnnotationAttrs("qaTestMatrix", "测试验证矩阵")}
            className={`gs-doc-section flex flex-col gap-3 min-w-0 ${flashClass("qaTestMatrix")}`}
          >
            <div className="flex items-center justify-between gap-2">
              <h2 className="gs-report-h2 inline-flex items-center gap-2">
                <StudioIcon name="table" size="sm" tone="muted" />
                <span>测试验证矩阵</span>
                <span className="font-mono text-[12px] font-normal tabular-nums gs-text-muted">
                  {qa!.testMatrix.length}
                </span>
              </h2>
            </div>
            <div className="gs-report-table-wrap">
              <table className="gs-report-hairline-table">
                <thead>
                  <tr>
                    <th>验证项</th>
                    <th>方式</th>
                    <th>结果</th>
                  </tr>
                </thead>
                <tbody>
                  {qa!.testMatrix.map((row, idx) => {
                    const rMeta = getQaCaseResultMeta(row.result);
                    return (
                      <tr key={idx}>
                        <td className="whitespace-normal">
                          <div className="font-medium text-[var(--foreground,var(--gs-text))]">
                            {row.area}
                          </div>
                          {row.evidence && (
                            <div className="mt-0.5 text-[12px] gs-text-muted">
                              {row.evidence}
                            </div>
                          )}
                        </td>
                        <td className="font-mono text-[12px] gs-text-muted">
                          {row.method || "—"}
                        </td>
                        <td className={`text-[12px] ${getQaCaseResultTextClass(row.result)}`}>
                          {rMeta.label}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {renderOutcomeSection("确定性门禁与验收证据")}
        {renderDecisionsSection("质量裁决记录")}
        {renderImplementationSection("实机留证与关联文件")}
      </div>
    );
  }

  if (reportType === "release_ops") {
    const rel = typedData.releaseOps;
    return (
      <div
        data-testid="typed-report-body"
        data-report-type={reportType}
        className="flex flex-col gap-6 min-w-0"
      >
        {renderExecutiveSummaryBlock()}
        {renderMixedMediaGallery()}

        {(rel?.releaseScope || (rel?.changeLog.length ?? 0) > 0) && (
          <section
            {...sectionAnnotationAttrs("releaseScope", "发布范围与变更清单")}
            className={`gs-doc-section flex flex-col gap-3 min-w-0 ${flashClass("releaseScope")}`}
          >
            <div className="flex items-center justify-between gap-2">
              <h2 className="gs-report-h2 inline-flex items-center gap-2">
                <StudioIcon name="rocket" size="sm" tone="muted" />
                <span>发布范围与变更清单</span>
              </h2>
            </div>
            {rel?.releaseScope && (
              <p className="text-[14px] leading-[1.7] text-[var(--foreground,var(--gs-text))] break-words [overflow-wrap:anywhere]">
                {rel.releaseScope}
              </p>
            )}
            {(rel?.changeLog.length ?? 0) > 0 && (
              <ul className="list-disc pl-5 text-[13px] leading-[1.65] gs-text-secondary space-y-1">
                {rel!.changeLog.map((chg, i) => (
                  <li key={i}>{chg}</li>
                ))}
              </ul>
            )}
          </section>
        )}

        {(rel?.artifacts.length ?? 0) > 0 && (
          <section
            {...sectionAnnotationAttrs("releaseArtifacts", "交付产物与目标渠道")}
            className={`gs-doc-section flex flex-col gap-3 min-w-0 ${flashClass("releaseArtifacts")}`}
          >
            <div className="flex items-center justify-between gap-2">
              <h2 className="gs-report-h2 inline-flex items-center gap-2">
                <StudioIcon name="layers" size="sm" tone="muted" />
                <span>交付产物与目标渠道</span>
                <span className="font-mono text-[12px] font-normal tabular-nums gs-text-muted">
                  {rel!.artifacts.length}
                </span>
              </h2>
            </div>
            <div className="flex flex-col divide-y divide-[var(--border,var(--gs-hairline))] min-w-0">
              {rel!.artifacts.map((art, idx) => (
                <div
                  key={idx}
                  className="py-2 first:pt-1 last:pb-1 flex flex-wrap items-start justify-between gap-2 min-w-0"
                >
                  <div className="flex-1 min-w-0">
                    <div className="text-[13px] font-medium text-[var(--foreground,var(--gs-text-strong))] break-all font-mono">
                      {art.name}
                    </div>
                    {(art.target || art.notes) && (
                      <div className="text-[12px] gs-text-muted mt-0.5 break-words">
                        {[art.target, art.notes].filter(Boolean).join(" · ")}
                      </div>
                    )}
                  </div>
                  {art.status && (
                    <span className="shrink-0 text-[12px] gs-text-muted">
                      {art.status}
                    </span>
                  )}
                </div>
              ))}
            </div>
          </section>
        )}

        {(rel?.operationsSteps.length ?? 0) > 0 && (
          <section
            {...sectionAnnotationAttrs("releaseSteps", "操作流水与执行步骤")}
            className={`gs-doc-section flex flex-col gap-2.5 min-w-0 ${flashClass("releaseSteps")}`}
          >
            <details
              className="gs-report-disclosure"
              open={rel!.operationsSteps.length <= 4}
            >
              <summary>
                <span className="inline-flex items-center gap-2">
                  <StudioIcon name="terminal" size="xs" tone="muted" />
                  <span className="text-[var(--foreground,var(--gs-text))]">操作流水与执行步骤</span>
                  <span className="font-mono text-[11px] tabular-nums gs-text-muted">
                    {rel!.operationsSteps.length}
                  </span>
                </span>
                <StudioIcon name="chevron-right" size="xs" className="gs-disclosure-chevron shrink-0" />
              </summary>
              <div className="mt-2 pl-4">
                <ol className="list-decimal pl-5 text-[13px] leading-[1.65] text-[var(--foreground,var(--gs-text))] space-y-1">
                  {rel!.operationsSteps.map((s, i) => (
                    <li key={i}>{s}</li>
                  ))}
                </ol>
              </div>
            </details>
          </section>
        )}

        {rel?.rollbackPlan && (
          <section
            data-testid="typed-release-rollback"
            {...sectionAnnotationAttrs("releaseRollback", "回滚预案与应急策略")}
            className={`border-t border-[var(--border,var(--gs-hairline))] pt-2 flex flex-col gap-1.5 min-w-0 ${flashClass("releaseRollback")}`}
          >
            <div className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-[var(--foreground,var(--gs-text-strong))]">
              <StudioIcon name="retry" size="xs" tone="muted" />
              <span>回滚预案与应急策略</span>
            </div>
            <p className="text-[13px] gs-text-secondary leading-[1.65] break-words [overflow-wrap:anywhere]">
              {rel.rollbackPlan}
            </p>
          </section>
        )}

        {renderDecisionsSection("发布与整理决策")}
        {renderImplementationSection("关联文件与 Wiki 同步")}
        {renderOutcomeSection("发布校验结果")}
      </div>
    );
  }

  // 默认：engineering_feature（严格零空壳：无真实内容的维度绝不渲染占位框）
  const hasAnyStructuredContent = Boolean(
    report.executiveSummary?.trim() ||
      hasMedia ||
      report.decisions.length > 0 ||
      report.technicalChoices.length > 0 ||
      hasArch ||
      report.implementation.approach.trim() ||
      report.implementation.steps.length > 0 ||
      reconciledChangedFiles.length > 0 ||
      docArtifacts.length > 0 ||
      report.wikiDocsUpdated.length > 0 ||
      report.outcome.achieved.trim() ||
      report.outcome.metrics.length > 0 ||
      (report.gateReport?.checks.length ?? 0) > 0 ||
      report.outcome.verification.trim() ||
      report.outcome.risksOrFollowups.length > 0,
  );

  return (
    <div
      data-testid="typed-report-body"
      data-report-type={reportType}
      className="flex flex-col gap-6 min-w-0"
    >
      {renderExecutiveSummaryBlock()}
      {renderMixedMediaGallery()}

      {!hasAnyStructuredContent ? (
        <div className="border-t border-[var(--border,var(--gs-hairline))] pt-3 text-[13px] gs-text-muted flex items-center justify-between gap-2">
          <span>该报告尚无正文内容。</span>
          <button
            type="button"
            onClick={onStartEdit}
            className="text-[13px] font-medium text-[var(--foreground,var(--gs-text))] underline underline-offset-2"
          >
            补充内容
          </button>
        </div>
      ) : null}

      {renderDecisionsSection("1. 采用的关键决策")}
      {renderTechChoicesSection("2. 技术方案与选型理由")}
      {renderArchitectureSection("3. 整体架构设计")}
      {renderImplementationSection("4. 最终实施方案")}
      {renderOutcomeSection("5. 最终达成效果与验收证据")}
    </div>
  );
}

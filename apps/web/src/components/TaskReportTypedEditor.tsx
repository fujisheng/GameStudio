import { useState, type FormEvent } from "react";
import { StudioIcon } from "./icons";
import { StudioSelect } from "./ui/StudioSelect";
import {
  type TaskReportArtAssetKind,
  type TaskReportArtAssetSpec,
  type TaskReportDecisionItem,
  type TaskReportDecisionOwner,
  type TaskReportFindingConfidence,
  type TaskReportOptionVerdict,
  type TaskReportQaCaseResult,
  type TaskReportQaDefectItem,
  type TaskReportQaDefectSeverity,
  type TaskReportQaDefectStatus,
  type TaskReportQaMatrixItem,
  type TaskReportQaVerdict,
  type TaskReportRecord,
  type TaskReportReleaseArtifact,
  type TaskReportRequirementStateItem,
  type TaskReportRequirementStateValue,
  type TaskReportResearchFinding,
  type TaskReportResearchOption,
  type TaskReportTechnicalChoice,
  type TaskReportType,
  type TaskReportTypedData,
  type TaskReportUiInteractionChange,
  type UpsertTaskReportInput,
} from "../lib/api";
import {
  TASK_REPORT_TYPE_SPECS,
  getClientTypedData,
  getTaskReportTypeSpec,
  resolveClientReportType,
} from "../lib/task-report-presentation";

function linesToArray(raw: string): string[] {
  return raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
}

interface TypedEditorDraft {
  reportType: TaskReportType;
  executiveSummary: string;
  decisions: TaskReportDecisionItem[];
  technicalChoices: TaskReportTechnicalChoice[];
  archOverview: string;
  archDataFlow: string;
  archBoundariesText: string;
  archDiagramMermaid: string;
  implApproach: string;
  implStepsText: string;
  implFilesText: string;
  outcomeAchieved: string;
  outcomeMetricsText: string;
  outcomeVerification: string;
  outcomeRisksText: string;
  // 领域专属草稿
  bugfixSymptom: string;
  bugfixReproText: string;
  bugfixRootCause: string;
  bugfixFixStrategy: string;
  bugfixRegressionText: string;
  bugfixBlastRadius: string;
  uiVisualDirection: string;
  uiChanges: TaskReportUiInteractionChange[];
  uiTokensText: string;
  uiChecksText: string;
  uiShowcaseText: string;
  artDirection: string;
  artRationale: string;
  artSpecs: TaskReportArtAssetSpec[];
  artPipeline: string;
  artIntegration: string;
  artChecklistText: string;
  designGoalsText: string;
  designMechanics: string;
  designFormulas: string;
  designReqs: TaskReportRequirementStateItem[];
  designFlowsText: string;
  designQuestionsText: string;
  researchQuestionsText: string;
  researchMethod: string;
  researchRecommendation: string;
  researchNextText: string;
  researchFindings: TaskReportResearchFinding[];
  researchOptions: TaskReportResearchOption[];
  qaVerdict: TaskReportQaVerdict;
  qaScope: string;
  qaCoverage: string;
  qaMatrix: TaskReportQaMatrixItem[];
  qaDefects: TaskReportQaDefectItem[];
  relScope: string;
  relChangelogText: string;
  relArtifacts: TaskReportReleaseArtifact[];
  relStepsText: string;
  relRollback: string;
}

function createDraftFromReport(report: TaskReportRecord): TypedEditorDraft {
  const { reportType } = resolveClientReportType(report);
  const td = getClientTypedData(report);
  const bug = td.bugfix;
  const ui = td.uiUx;
  const art = td.artAudio;
  const des = td.design;
  const res = td.research;
  const qa = td.qa;
  const rel = td.releaseOps;

  return {
    reportType,
    executiveSummary: report.executiveSummary,
    decisions: report.decisions.map((d) => ({ ...d, alternatives: [...d.alternatives] })),
    technicalChoices: report.technicalChoices.map((tc) => ({
      ...tc,
      alternatives: [...tc.alternatives],
    })),
    archOverview: report.architecture.overview,
    archDataFlow: report.architecture.dataFlow,
    archBoundariesText: report.architecture.boundaries.join("\n"),
    archDiagramMermaid: report.architecture.diagramMermaid ?? "",
    implApproach: report.implementation.approach,
    implStepsText: report.implementation.steps.join("\n"),
    implFilesText: report.implementation.changedFiles.join("\n"),
    outcomeAchieved: report.outcome.achieved,
    outcomeMetricsText: report.outcome.metrics.join("\n"),
    outcomeVerification: report.outcome.verification,
    outcomeRisksText: report.outcome.risksOrFollowups.join("\n"),

    bugfixSymptom: bug?.symptom ?? "",
    bugfixReproText: (bug?.reproductionSteps ?? []).join("\n"),
    bugfixRootCause: bug?.rootCause ?? "",
    bugfixFixStrategy: bug?.fixStrategy ?? "",
    bugfixRegressionText: (bug?.regressionChecks ?? []).join("\n"),
    bugfixBlastRadius: bug?.blastRadius ?? "",

    uiVisualDirection: ui?.visualDirection ?? "",
    uiChanges: (ui?.interactionChanges ?? []).map((c) => ({ ...c })),
    uiTokensText: (ui?.designTokensOrStyles ?? []).join("\n"),
    uiChecksText: (ui?.responsiveAndThemeChecks ?? []).join("\n"),
    uiShowcaseText: (ui?.visualShowcasePaths ?? []).join("\n"),

    artDirection: art?.creativeDirection ?? "",
    artRationale: art?.styleRationale ?? "",
    artSpecs: (art?.assetSpecs ?? []).map((s) => ({ ...s })),
    artPipeline: art?.productionPipeline ?? "",
    artIntegration: art?.engineIntegrationNotes ?? "",
    artChecklistText: (art?.reviewChecklist ?? []).join("\n"),

    designGoalsText: (des?.designGoals ?? []).join("\n"),
    designMechanics: des?.coreMechanics ?? "",
    designFormulas: des?.balanceAndFormulas ?? "",
    designReqs: (des?.requirementStates ?? []).map((r) => ({ ...r })),
    designFlowsText: (des?.playerFlowOrScenarios ?? []).join("\n"),
    designQuestionsText: (des?.openQuestions ?? []).join("\n"),

    researchQuestionsText: (res?.researchQuestions ?? []).join("\n"),
    researchMethod: res?.methodology ?? "",
    researchRecommendation: res?.recommendation ?? "",
    researchNextText: (res?.nextActions ?? []).join("\n"),
    researchFindings: (res?.findings ?? []).map((f) => ({ ...f })),
    researchOptions: (res?.optionsComparison ?? []).map((o) => ({
      ...o,
      pros: [...o.pros],
      cons: [...o.cons],
    })),

    qaVerdict: qa?.verdict ?? "pass",
    qaScope: qa?.testScope ?? "",
    qaCoverage: qa?.coverageSummary ?? "",
    qaMatrix: (qa?.testMatrix ?? []).map((m) => ({ ...m })),
    qaDefects: (qa?.defects ?? []).map((d) => ({ ...d })),

    relScope: rel?.releaseScope ?? "",
    relChangelogText: (rel?.changeLog ?? []).join("\n"),
    relArtifacts: (rel?.artifacts ?? []).map((a) => ({ ...a })),
    relStepsText: (rel?.operationsSteps ?? []).join("\n"),
    relRollback: rel?.rollbackPlan ?? "",
  };
}

function buildTypedDataFromDraft(draft: TypedEditorDraft): TaskReportTypedData {
  const out: TaskReportTypedData = {};

  if (
    draft.reportType === "bugfix_investigation" ||
    draft.bugfixSymptom.trim() ||
    draft.bugfixRootCause.trim() ||
    draft.bugfixFixStrategy.trim()
  ) {
    out.bugfix = {
      symptom: draft.bugfixSymptom.trim(),
      reproductionSteps: linesToArray(draft.bugfixReproText),
      rootCause: draft.bugfixRootCause.trim(),
      fixStrategy: draft.bugfixFixStrategy.trim(),
      regressionChecks: linesToArray(draft.bugfixRegressionText),
      blastRadius: draft.bugfixBlastRadius.trim(),
    };
  }

  if (
    draft.reportType === "ui_ux_craft" ||
    draft.uiVisualDirection.trim() ||
    draft.uiChanges.length > 0
  ) {
    out.uiUx = {
      visualDirection: draft.uiVisualDirection.trim(),
      interactionChanges: draft.uiChanges
        .filter((c) => c.area.trim() || c.after.trim())
        .map((c) => ({
          area: c.area.trim() || "交互改进",
          before: c.before.trim(),
          after: c.after.trim(),
          rationale: c.rationale.trim(),
        })),
      designTokensOrStyles: linesToArray(draft.uiTokensText),
      responsiveAndThemeChecks: linesToArray(draft.uiChecksText),
      visualShowcasePaths: linesToArray(draft.uiShowcaseText),
    };
  }

  if (
    draft.reportType === "art_asset" ||
    draft.artDirection.trim() ||
    draft.artSpecs.length > 0
  ) {
    out.artAudio = {
      creativeDirection: draft.artDirection.trim(),
      styleRationale: draft.artRationale.trim(),
      assetSpecs: draft.artSpecs
        .filter((s) => s.name.trim())
        .map((s) => ({
          name: s.name.trim(),
          assetType: s.assetType,
          path: s.path.trim(),
          specs: s.specs.trim(),
          notes: s.notes.trim(),
        })),
      productionPipeline: draft.artPipeline.trim(),
      engineIntegrationNotes: draft.artIntegration.trim(),
      reviewChecklist: linesToArray(draft.artChecklistText),
    };
  }

  if (
    draft.reportType === "game_design" ||
    draft.designMechanics.trim() ||
    draft.designReqs.length > 0
  ) {
    out.design = {
      designGoals: linesToArray(draft.designGoalsText),
      coreMechanics: draft.designMechanics.trim(),
      balanceAndFormulas: draft.designFormulas.trim(),
      requirementStates: draft.designReqs
        .filter((r) => r.item.trim())
        .map((r) => ({
          item: r.item.trim(),
          state: r.state,
          note: r.note.trim(),
        })),
      playerFlowOrScenarios: linesToArray(draft.designFlowsText),
      openQuestions: linesToArray(draft.designQuestionsText),
    };
  }

  if (
    draft.reportType === "research_evaluation" ||
    draft.researchRecommendation.trim() ||
    draft.researchFindings.length > 0 ||
    draft.researchOptions.length > 0
  ) {
    out.research = {
      researchQuestions: linesToArray(draft.researchQuestionsText),
      methodology: draft.researchMethod.trim(),
      findings: draft.researchFindings
        .filter((f) => f.claim.trim())
        .map((f) => ({
          claim: f.claim.trim(),
          evidence: f.evidence.trim(),
          confidence: f.confidence,
        })),
      optionsComparison: draft.researchOptions
        .filter((o) => o.option.trim())
        .map((o) => ({
          option: o.option.trim(),
          pros: o.pros.map((p) => p.trim()).filter(Boolean),
          cons: o.cons.map((c) => c.trim()).filter(Boolean),
          verdict: o.verdict,
        })),
      recommendation: draft.researchRecommendation.trim(),
      nextActions: linesToArray(draft.researchNextText),
    };
  }

  if (
    draft.reportType === "qa_verification" ||
    draft.qaScope.trim() ||
    draft.qaMatrix.length > 0 ||
    draft.qaDefects.length > 0
  ) {
    out.qa = {
      verdict: draft.qaVerdict,
      testScope: draft.qaScope.trim(),
      testMatrix: draft.qaMatrix
        .filter((m) => m.area.trim())
        .map((m) => ({
          area: m.area.trim(),
          method: m.method.trim(),
          result: m.result,
          evidence: m.evidence.trim(),
        })),
      defects: draft.qaDefects
        .filter((d) => d.title.trim())
        .map((d) => ({
          severity: d.severity,
          title: d.title.trim(),
          detail: d.detail.trim(),
          status: d.status,
        })),
      coverageSummary: draft.qaCoverage.trim(),
    };
  }

  if (
    draft.reportType === "release_ops" ||
    draft.relScope.trim() ||
    draft.relRollback.trim() ||
    draft.relArtifacts.length > 0
  ) {
    out.releaseOps = {
      releaseScope: draft.relScope.trim(),
      changeLog: linesToArray(draft.relChangelogText),
      artifacts: draft.relArtifacts
        .filter((a) => a.name.trim())
        .map((a) => ({
          name: a.name.trim(),
          target: a.target.trim(),
          status: a.status.trim(),
          notes: a.notes.trim(),
        })),
      operationsSteps: linesToArray(draft.relStepsText),
      rollbackPlan: draft.relRollback.trim(),
    };
  }

  return out;
}

export interface TaskReportTypedEditorProps {
  report: TaskReportRecord;
  saving: boolean;
  saveError: string | null;
  onCancel: () => void;
  onSave: (payload: UpsertTaskReportInput) => Promise<void>;
}

export function TaskReportTypedEditor({
  report,
  saving,
  saveError,
  onCancel,
  onSave,
}: TaskReportTypedEditorProps) {
  const [draft, setDraft] = useState<TypedEditorDraft>(() =>
    createDraftFromReport(report),
  );
  const currentSpec = getTaskReportTypeSpec(draft.reportType);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (saving) return;

    const cleanedDecisions = draft.decisions
      .filter((d) => d.title.trim() && d.decision.trim())
      .map((d) => ({
        ...d,
        title: d.title.trim(),
        decision: d.decision.trim(),
        rationale: d.rationale.trim(),
        alternatives: d.alternatives.map((a) => a.trim()).filter(Boolean),
      }));

    const cleanedTechChoices = draft.technicalChoices
      .filter((tc) => tc.topic.trim() && tc.chosen.trim() && tc.rationale.trim())
      .map((tc) => ({
        ...tc,
        topic: tc.topic.trim(),
        chosen: tc.chosen.trim(),
        rationale: tc.rationale.trim(),
        alternatives: tc.alternatives.map((a) => a.trim()).filter(Boolean),
        ...(tc.tradeoffs?.trim() ? { tradeoffs: tc.tradeoffs.trim() } : {}),
      }));

    await onSave({
      title: report.title,
      reportType: draft.reportType,
      executiveSummary: draft.executiveSummary.trim(),
      decisions: cleanedDecisions,
      technicalChoices: cleanedTechChoices,
      architecture: {
        overview: draft.archOverview.trim(),
        modules: report.architecture.modules,
        dataFlow: draft.archDataFlow.trim(),
        boundaries: linesToArray(draft.archBoundariesText),
        ...(draft.archDiagramMermaid.trim()
          ? { diagramMermaid: draft.archDiagramMermaid.trim() }
          : {}),
      },
      implementation: {
        approach: draft.implApproach.trim(),
        steps: linesToArray(draft.implStepsText),
        changedFiles: linesToArray(draft.implFilesText),
      },
      outcome: {
        achieved: draft.outcomeAchieved.trim(),
        metrics: linesToArray(draft.outcomeMetricsText),
        verification: draft.outcomeVerification.trim(),
        risksOrFollowups: linesToArray(draft.outcomeRisksText),
      },
      typedData: buildTypedDataFromDraft(draft),
      processArtifactPaths: report.processArtifacts.map((a) => a.path),
      wikiDocsUpdated: report.wikiDocsUpdated.map((w) => w.path),
    });
  };

  return (
    <form
      data-testid="task-report-editor-form"
      onSubmit={(e) => void handleSubmit(e)}
      className="gs-v2-rw-card gs-ring-hairline rounded-[12px] p-5 sm:p-6 flex flex-col gap-5 min-w-0"
    >
      <div className="flex items-center justify-between border-b border-[var(--gs-wiki-hairline)] pb-3 gap-2">
        <div className="min-w-0">
          <h3 className="text-[15px] font-semibold text-[var(--gs-text)]">
            编辑结构化任务报告
          </h3>
          <p className="text-[11px] gs-text-muted mt-0.5">{currentSpec.tagline}</p>
        </div>
        <button
          type="button"
          onClick={onCancel}
          className="gs-icon-btn rounded-lg p-1 gs-text-muted shrink-0"
        >
          <StudioIcon name="close" size="sm" />
        </button>
      </div>

      {/* 报告类型切换（切换不丢失其他草稿字段） */}
      <div className="grid sm:grid-cols-2 gap-3 text-xs items-end">
        <div className="flex flex-col gap-1.5">
          <label className="font-medium text-[var(--gs-text-secondary)]">
            报告类型
          </label>
          <StudioSelect
            testId="task-report-edit-type-select"
            ariaLabel="报告类型"
            size="sm"
            value={draft.reportType}
            onChange={(next) =>
              setDraft({ ...draft, reportType: next as TaskReportType })
            }
            options={TASK_REPORT_TYPE_SPECS.map((s) => ({
              value: s.id,
              label: s.label,
            }))}
          />
        </div>
        <div className="text-[11px] gs-text-muted pb-1">
          切换类型仅变更展示与重点结构，已填写的通用信息与历史内容均完整保留。
        </div>
      </div>

      {/* 执行摘要 */}
      <div className="flex flex-col gap-1.5 text-xs">
        <label className="font-medium text-[var(--gs-text-secondary)]">
          执行摘要
        </label>
        <textarea
          rows={3}
          data-testid="task-report-edit-summary"
          value={draft.executiveSummary}
          onChange={(e) =>
            setDraft({ ...draft, executiveSummary: e.target.value })
          }
          className="gs-input rounded-xl border p-2.5 leading-relaxed"
        />
      </div>

      {/* ============ 领域专属编辑区 ============ */}
      <div
        data-testid="task-report-typed-editor-section"
        className="rounded-[10px] border-0 bg-[var(--muted-fill,var(--gs-surface-subtle))] p-4 flex flex-col gap-3.5 text-xs min-w-0"
      >
        <div className="text-xs font-semibold text-[var(--gs-text-strong)]">
          {currentSpec.label} · 专属内容
        </div>

        {draft.reportType === "bugfix_investigation" && (
          <>
            <textarea
              rows={2}
              value={draft.bugfixSymptom}
              onChange={(e) => setDraft({ ...draft, bugfixSymptom: e.target.value })}
              placeholder="问题现象描述"
              className="gs-input rounded-xl border p-2.5"
            />
            <textarea
              rows={2}
              data-testid="typed-editor-bugfix-rootCause"
              value={draft.bugfixRootCause}
              onChange={(e) => setDraft({ ...draft, bugfixRootCause: e.target.value })}
              placeholder="根因定位（为什么会出现这个问题）"
              className="gs-input rounded-xl border p-2.5"
            />
            <textarea
              rows={2}
              value={draft.bugfixFixStrategy}
              onChange={(e) => setDraft({ ...draft, bugfixFixStrategy: e.target.value })}
              placeholder="修复策略"
              className="gs-input rounded-xl border p-2.5"
            />
            <textarea
              rows={2}
              value={draft.bugfixReproText}
              onChange={(e) => setDraft({ ...draft, bugfixReproText: e.target.value })}
              placeholder="复现步骤（每行一步）"
              className="gs-input rounded-xl border p-2.5"
            />
            <textarea
              rows={2}
              value={draft.bugfixRegressionText}
              onChange={(e) =>
                setDraft({ ...draft, bugfixRegressionText: e.target.value })
              }
              placeholder="回归验证项（每行一项）"
              className="gs-input rounded-xl border p-2.5"
            />
            <input
              type="text"
              value={draft.bugfixBlastRadius}
              onChange={(e) =>
                setDraft({ ...draft, bugfixBlastRadius: e.target.value })
              }
              placeholder="影响面评估（可选）"
              className="gs-input rounded-xl border px-2.5 py-2"
            />
          </>
        )}

        {draft.reportType === "art_asset" && (
          <>
            <textarea
              rows={2}
              value={draft.artDirection}
              onChange={(e) => setDraft({ ...draft, artDirection: e.target.value })}
              placeholder="风格与美术方向"
              className="gs-input rounded-xl border p-2.5"
            />
            <textarea
              rows={2}
              value={draft.artRationale}
              onChange={(e) => setDraft({ ...draft, artRationale: e.target.value })}
              placeholder="风格依据与参考说明"
              className="gs-input rounded-xl border p-2.5"
            />
            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between">
                <span className="font-medium">资产规格清单</span>
                <button
                  type="button"
                  onClick={() =>
                    setDraft({
                      ...draft,
                      artSpecs: [
                        ...draft.artSpecs,
                        { name: "", assetType: "2d", path: "", specs: "", notes: "" },
                      ],
                    })
                  }
                  className="gs-btn-ghost inline-flex h-[24px] items-center rounded-[6px] border-0 px-2 text-[11px] font-medium text-[var(--muted-foreground,var(--gs-text-muted))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text-strong))]"
                >
                  + 添加资产
                </button>
              </div>
              {draft.artSpecs.map((item, idx) => (
                <div
                  key={idx}
                  className="rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface)] p-2.5 grid sm:grid-cols-2 gap-2"
                >
                  <input
                    type="text"
                    value={item.name}
                    onChange={(e) => {
                      const next = [...draft.artSpecs];
                      next[idx] = { ...item, name: e.target.value };
                      setDraft({ ...draft, artSpecs: next });
                    }}
                    placeholder="资产名称"
                    className="gs-input rounded-lg border px-2.5 py-1.5"
                  />
                  <StudioSelect
                    ariaLabel="资产类别"
                    size="sm"
                    value={item.assetType}
                    onChange={(val) => {
                      const next = [...draft.artSpecs];
                      next[idx] = {
                        ...item,
                        assetType: val as TaskReportArtAssetKind,
                      };
                      setDraft({ ...draft, artSpecs: next });
                    }}
                    options={[
                      { value: "2d", label: "2D 原画/贴图" },
                      { value: "3d", label: "3D 模型" },
                      { value: "vfx", label: "VFX 特效" },
                      { value: "ui", label: "UI 美术" },
                      { value: "audio", label: "音效/BGM" },
                      { value: "shader", label: "着色器" },
                      { value: "other", label: "其他" },
                    ]}
                  />
                  <input
                    type="text"
                    value={item.specs}
                    onChange={(e) => {
                      const next = [...draft.artSpecs];
                      next[idx] = { ...item, specs: e.target.value };
                      setDraft({ ...draft, artSpecs: next });
                    }}
                    placeholder="分辨率/面数/响度规格"
                    className="gs-input rounded-lg border px-2.5 py-1.5"
                  />
                  <input
                    type="text"
                    value={item.path}
                    onChange={(e) => {
                      const next = [...draft.artSpecs];
                      next[idx] = { ...item, path: e.target.value };
                      setDraft({ ...draft, artSpecs: next });
                    }}
                    placeholder="资产文件路径"
                    className="gs-input rounded-lg border px-2.5 py-1.5 font-mono"
                  />
                </div>
              ))}
            </div>
            <textarea
              rows={2}
              value={draft.artPipeline}
              onChange={(e) => setDraft({ ...draft, artPipeline: e.target.value })}
              placeholder="制作管线与工作流"
              className="gs-input rounded-xl border p-2.5"
            />
            <input
              type="text"
              value={draft.artIntegration}
              onChange={(e) => setDraft({ ...draft, artIntegration: e.target.value })}
              placeholder="引擎集成与挂点说明"
              className="gs-input rounded-xl border px-2.5 py-2"
            />
            <textarea
              rows={2}
              value={draft.artChecklistText}
              onChange={(e) => setDraft({ ...draft, artChecklistText: e.target.value })}
              placeholder="视听质检清单（每行一项）"
              className="gs-input rounded-xl border p-2.5"
            />
          </>
        )}

        {draft.reportType === "ui_ux_craft" && (
          <>
            <textarea
              rows={2}
              value={draft.uiVisualDirection}
              onChange={(e) =>
                setDraft({ ...draft, uiVisualDirection: e.target.value })
              }
              placeholder="视觉与交互优化方向"
              className="gs-input rounded-xl border p-2.5"
            />
            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between">
                <span className="font-medium">改前 / 改后对照项</span>
                <button
                  type="button"
                  onClick={() =>
                    setDraft({
                      ...draft,
                      uiChanges: [
                        ...draft.uiChanges,
                        { area: "", before: "", after: "", rationale: "" },
                      ],
                    })
                  }
                  className="gs-btn-ghost inline-flex h-[24px] items-center rounded-[6px] border-0 px-2 text-[11px] font-medium text-[var(--muted-foreground,var(--gs-text-muted))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text-strong))]"
                >
                  + 添加对比
                </button>
              </div>
              {draft.uiChanges.map((chg, idx) => (
                <div
                  key={idx}
                  className="rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface)] p-2.5 flex flex-col gap-2"
                >
                  <input
                    type="text"
                    value={chg.area}
                    onChange={(e) => {
                      const next = [...draft.uiChanges];
                      next[idx] = { ...chg, area: e.target.value };
                      setDraft({ ...draft, uiChanges: next });
                    }}
                    placeholder="改动区域或组件"
                    className="gs-input rounded-lg border px-2.5 py-1.5"
                  />
                  <div className="grid sm:grid-cols-2 gap-2">
                    <input
                      type="text"
                      value={chg.before}
                      onChange={(e) => {
                        const next = [...draft.uiChanges];
                        next[idx] = { ...chg, before: e.target.value };
                        setDraft({ ...draft, uiChanges: next });
                      }}
                      placeholder="改前问题"
                      className="gs-input rounded-lg border px-2.5 py-1.5"
                    />
                    <input
                      type="text"
                      value={chg.after}
                      onChange={(e) => {
                        const next = [...draft.uiChanges];
                        next[idx] = { ...chg, after: e.target.value };
                        setDraft({ ...draft, uiChanges: next });
                      }}
                      placeholder="改后效果"
                      className="gs-input rounded-lg border px-2.5 py-1.5"
                    />
                  </div>
                  <input
                    type="text"
                    value={chg.rationale}
                    onChange={(e) => {
                      const next = [...draft.uiChanges];
                      next[idx] = { ...chg, rationale: e.target.value };
                      setDraft({ ...draft, uiChanges: next });
                    }}
                    placeholder="设计依据"
                    className="gs-input rounded-lg border px-2.5 py-1.5"
                  />
                </div>
              ))}
            </div>
            <textarea
              rows={2}
              value={draft.uiTokensText}
              onChange={(e) => setDraft({ ...draft, uiTokensText: e.target.value })}
              placeholder="设计令牌或样式规范（每行一条）"
              className="gs-input rounded-xl border p-2.5 font-mono"
            />
            <textarea
              rows={2}
              value={draft.uiChecksText}
              onChange={(e) => setDraft({ ...draft, uiChecksText: e.target.value })}
              placeholder="双主题与多端适配验收项（每行一条）"
              className="gs-input rounded-xl border p-2.5"
            />
          </>
        )}

        {draft.reportType === "game_design" && (
          <>
            <textarea
              rows={2}
              value={draft.designGoalsText}
              onChange={(e) =>
                setDraft({ ...draft, designGoalsText: e.target.value })
              }
              placeholder="核心体验目标（每行一条）"
              className="gs-input rounded-xl border p-2.5"
            />
            <textarea
              rows={3}
              value={draft.designMechanics}
              onChange={(e) =>
                setDraft({ ...draft, designMechanics: e.target.value })
              }
              placeholder="核心机制与循环规则"
              className="gs-input rounded-xl border p-2.5"
            />
            <textarea
              rows={2}
              value={draft.designFormulas}
              onChange={(e) =>
                setDraft({ ...draft, designFormulas: e.target.value })
              }
              placeholder="数值公式与平衡边界"
              className="gs-input rounded-xl border p-2.5 font-mono"
            />
            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between">
                <span className="font-medium">三态需求锁定清单</span>
                <button
                  type="button"
                  onClick={() =>
                    setDraft({
                      ...draft,
                      designReqs: [
                        ...draft.designReqs,
                        { item: "", state: "target", note: "" },
                      ],
                    })
                  }
                  className="gs-btn-ghost inline-flex h-[24px] items-center rounded-[6px] border-0 px-2 text-[11px] font-medium text-[var(--muted-foreground,var(--gs-text-muted))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text-strong))]"
                >
                  + 添加需求
                </button>
              </div>
              {draft.designReqs.map((req, idx) => (
                <div
                  key={idx}
                  className="rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface)] p-2.5 grid sm:grid-cols-3 gap-2"
                >
                  <input
                    type="text"
                    value={req.item}
                    onChange={(e) => {
                      const next = [...draft.designReqs];
                      next[idx] = { ...req, item: e.target.value };
                      setDraft({ ...draft, designReqs: next });
                    }}
                    placeholder="需求条目"
                    className="gs-input sm:col-span-2 rounded-lg border px-2.5 py-1.5"
                  />
                  <StudioSelect
                    ariaLabel="需求状态"
                    size="sm"
                    value={req.state}
                    onChange={(val) => {
                      const next = [...draft.designReqs];
                      next[idx] = {
                        ...req,
                        state: val as TaskReportRequirementStateValue,
                      };
                      setDraft({ ...draft, designReqs: next });
                    }}
                    options={[
                      { value: "locked", label: "已锁定" },
                      { value: "target", label: "目标指标" },
                      { value: "assumption", label: "待确认假设" },
                    ]}
                  />
                </div>
              ))}
            </div>
            <textarea
              rows={2}
              value={draft.designQuestionsText}
              onChange={(e) =>
                setDraft({ ...draft, designQuestionsText: e.target.value })
              }
              placeholder="待制作人拍板 / 开放问题（每行一条）"
              className="gs-input rounded-xl border p-2.5"
            />
          </>
        )}

        {draft.reportType === "research_evaluation" && (
          <>
            <textarea
              rows={2}
              value={draft.researchRecommendation}
              onChange={(e) =>
                setDraft({ ...draft, researchRecommendation: e.target.value })
              }
              placeholder="最终推荐结论"
              className="gs-input rounded-xl border p-2.5"
            />
            <textarea
              rows={2}
              value={draft.researchMethod}
              onChange={(e) =>
                setDraft({ ...draft, researchMethod: e.target.value })
              }
              placeholder="调研与评测方法"
              className="gs-input rounded-xl border p-2.5"
            />
            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between">
                <span className="font-medium">候选方案对比</span>
                <button
                  type="button"
                  onClick={() =>
                    setDraft({
                      ...draft,
                      researchOptions: [
                        ...draft.researchOptions,
                        { option: "", pros: [], cons: [], verdict: "viable" },
                      ],
                    })
                  }
                  className="gs-btn-ghost inline-flex h-[24px] items-center rounded-[6px] border-0 px-2 text-[11px] font-medium text-[var(--muted-foreground,var(--gs-text-muted))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text-strong))]"
                >
                  + 添加候选方案
                </button>
              </div>
              {draft.researchOptions.map((opt, idx) => (
                <div
                  key={idx}
                  className="rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface)] p-2.5 grid sm:grid-cols-3 gap-2"
                >
                  <input
                    type="text"
                    value={opt.option}
                    onChange={(e) => {
                      const next = [...draft.researchOptions];
                      next[idx] = { ...opt, option: e.target.value };
                      setDraft({ ...draft, researchOptions: next });
                    }}
                    placeholder="方案名称"
                    className="gs-input sm:col-span-2 rounded-lg border px-2.5 py-1.5"
                  />
                  <StudioSelect
                    ariaLabel="方案判定"
                    size="sm"
                    value={opt.verdict}
                    onChange={(val) => {
                      const next = [...draft.researchOptions];
                      next[idx] = {
                        ...opt,
                        verdict: val as TaskReportOptionVerdict,
                      };
                      setDraft({ ...draft, researchOptions: next });
                    }}
                    options={[
                      { value: "recommended", label: "推荐采用" },
                      { value: "viable", label: "可行备选" },
                      { value: "rejected", label: "淘汰" },
                    ]}
                  />
                </div>
              ))}
            </div>
            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between">
                <span className="font-medium">关键发现与证据</span>
                <button
                  type="button"
                  onClick={() =>
                    setDraft({
                      ...draft,
                      researchFindings: [
                        ...draft.researchFindings,
                        { claim: "", evidence: "", confidence: "verified" },
                      ],
                    })
                  }
                  className="gs-btn-ghost inline-flex h-[24px] items-center rounded-[6px] border-0 px-2 text-[11px] font-medium text-[var(--muted-foreground,var(--gs-text-muted))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text-strong))]"
                >
                  + 添加发现
                </button>
              </div>
              {draft.researchFindings.map((f, idx) => (
                <div
                  key={idx}
                  className="rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface)] p-2.5 grid sm:grid-cols-3 gap-2"
                >
                  <input
                    type="text"
                    value={f.claim}
                    onChange={(e) => {
                      const next = [...draft.researchFindings];
                      next[idx] = { ...f, claim: e.target.value };
                      setDraft({ ...draft, researchFindings: next });
                    }}
                    placeholder="核心发现结论"
                    className="gs-input sm:col-span-2 rounded-lg border px-2.5 py-1.5"
                  />
                  <StudioSelect
                    ariaLabel="证据置信度"
                    size="sm"
                    value={f.confidence}
                    onChange={(val) => {
                      const next = [...draft.researchFindings];
                      next[idx] = {
                        ...f,
                        confidence: val as TaskReportFindingConfidence,
                      };
                      setDraft({ ...draft, researchFindings: next });
                    }}
                    options={[
                      { value: "verified", label: "已实证" },
                      { value: "inferred", label: "合理推断" },
                      { value: "pending", label: "待验证" },
                    ]}
                  />
                </div>
              ))}
            </div>
            <textarea
              rows={2}
              value={draft.researchNextText}
              onChange={(e) =>
                setDraft({ ...draft, researchNextText: e.target.value })
              }
              placeholder="建议下一步行动（每行一步）"
              className="gs-input rounded-xl border p-2.5"
            />
          </>
        )}

        {draft.reportType === "qa_verification" && (
          <>
            <div className="grid sm:grid-cols-2 gap-2">
              <div className="flex flex-col gap-1">
                <label className="font-medium">放行判定</label>
                <StudioSelect
                  ariaLabel="QA 放行判定"
                  size="sm"
                  value={draft.qaVerdict}
                  onChange={(val) =>
                    setDraft({ ...draft, qaVerdict: val as TaskReportQaVerdict })
                  }
                  options={[
                    { value: "pass", label: "验收通过" },
                    { value: "conditional_pass", label: "有条件放行" },
                    { value: "fail", label: "拦截退回" },
                  ]}
                />
              </div>
              <div className="flex flex-col gap-1">
                <label className="font-medium">覆盖摘要</label>
                <input
                  type="text"
                  value={draft.qaCoverage}
                  onChange={(e) =>
                    setDraft({ ...draft, qaCoverage: e.target.value })
                  }
                  placeholder="例如：21 套件 + 实机浏览器全部覆盖"
                  className="gs-input rounded-lg border px-2.5 py-1.5"
                />
              </div>
            </div>
            <textarea
              rows={2}
              value={draft.qaScope}
              onChange={(e) => setDraft({ ...draft, qaScope: e.target.value })}
              placeholder="测试验收范围"
              className="gs-input rounded-xl border p-2.5"
            />
            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between">
                <span className="font-medium">发现缺陷列表</span>
                <button
                  type="button"
                  onClick={() =>
                    setDraft({
                      ...draft,
                      qaDefects: [
                        ...draft.qaDefects,
                        { severity: "p1", title: "", detail: "", status: "open" },
                      ],
                    })
                  }
                  className="gs-btn-ghost inline-flex h-[24px] items-center rounded-[6px] border-0 px-2 text-[11px] font-medium text-[var(--muted-foreground,var(--gs-text-muted))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text-strong))]"
                >
                  + 添加缺陷
                </button>
              </div>
              {draft.qaDefects.map((def, idx) => (
                <div
                  key={idx}
                  className="rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface)] p-2.5 grid sm:grid-cols-4 gap-2"
                >
                  <StudioSelect
                    ariaLabel="缺陷级别"
                    size="sm"
                    value={def.severity}
                    onChange={(val) => {
                      const next = [...draft.qaDefects];
                      next[idx] = {
                        ...def,
                        severity: val as TaskReportQaDefectSeverity,
                      };
                      setDraft({ ...draft, qaDefects: next });
                    }}
                    options={[
                      { value: "hard_fail", label: "Hard Fail" },
                      { value: "p1", label: "P1" },
                      { value: "p2", label: "P2" },
                    ]}
                  />
                  <input
                    type="text"
                    value={def.title}
                    onChange={(e) => {
                      const next = [...draft.qaDefects];
                      next[idx] = { ...def, title: e.target.value };
                      setDraft({ ...draft, qaDefects: next });
                    }}
                    placeholder="缺陷标题"
                    className="gs-input sm:col-span-2 rounded-lg border px-2.5 py-1.5"
                  />
                  <StudioSelect
                    ariaLabel="缺陷状态"
                    size="sm"
                    value={def.status}
                    onChange={(val) => {
                      const next = [...draft.qaDefects];
                      next[idx] = {
                        ...def,
                        status: val as TaskReportQaDefectStatus,
                      };
                      setDraft({ ...draft, qaDefects: next });
                    }}
                    options={[
                      { value: "open", label: "待处理" },
                      { value: "fixed", label: "已修复" },
                      { value: "waived", label: "已豁免" },
                    ]}
                  />
                </div>
              ))}
            </div>
            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between">
                <span className="font-medium">测试矩阵项</span>
                <button
                  type="button"
                  onClick={() =>
                    setDraft({
                      ...draft,
                      qaMatrix: [
                        ...draft.qaMatrix,
                        { area: "", method: "", result: "pass", evidence: "" },
                      ],
                    })
                  }
                  className="gs-btn-ghost inline-flex h-[24px] items-center rounded-[6px] border-0 px-2 text-[11px] font-medium text-[var(--muted-foreground,var(--gs-text-muted))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text-strong))]"
                >
                  + 添加矩阵项
                </button>
              </div>
              {draft.qaMatrix.map((row, idx) => (
                <div
                  key={idx}
                  className="rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface)] p-2.5 grid sm:grid-cols-3 gap-2"
                >
                  <input
                    type="text"
                    value={row.area}
                    onChange={(e) => {
                      const next = [...draft.qaMatrix];
                      next[idx] = { ...row, area: e.target.value };
                      setDraft({ ...draft, qaMatrix: next });
                    }}
                    placeholder="测试区域"
                    className="gs-input rounded-lg border px-2.5 py-1.5"
                  />
                  <input
                    type="text"
                    value={row.evidence}
                    onChange={(e) => {
                      const next = [...draft.qaMatrix];
                      next[idx] = { ...row, evidence: e.target.value };
                      setDraft({ ...draft, qaMatrix: next });
                    }}
                    placeholder="留证结果"
                    className="gs-input rounded-lg border px-2.5 py-1.5"
                  />
                  <StudioSelect
                    ariaLabel="测试结果"
                    size="sm"
                    value={row.result}
                    onChange={(val) => {
                      const next = [...draft.qaMatrix];
                      next[idx] = {
                        ...row,
                        result: val as TaskReportQaCaseResult,
                      };
                      setDraft({ ...draft, qaMatrix: next });
                    }}
                    options={[
                      { value: "pass", label: "通过" },
                      { value: "fail", label: "失败" },
                      { value: "skipped", label: "跳过" },
                    ]}
                  />
                </div>
              ))}
            </div>
          </>
        )}

        {draft.reportType === "release_ops" && (
          <>
            <textarea
              rows={2}
              value={draft.relScope}
              onChange={(e) => setDraft({ ...draft, relScope: e.target.value })}
              placeholder="发布或文档整理范围"
              className="gs-input rounded-xl border p-2.5"
            />
            <textarea
              rows={2}
              value={draft.relChangelogText}
              onChange={(e) =>
                setDraft({ ...draft, relChangelogText: e.target.value })
              }
              placeholder="变更条目清单（每行一条）"
              className="gs-input rounded-xl border p-2.5"
            />
            <textarea
              rows={2}
              value={draft.relStepsText}
              onChange={(e) => setDraft({ ...draft, relStepsText: e.target.value })}
              placeholder="操作执行步骤（每行一步）"
              className="gs-input rounded-xl border p-2.5"
            />
            <textarea
              rows={2}
              value={draft.relRollback}
              onChange={(e) => setDraft({ ...draft, relRollback: e.target.value })}
              placeholder="回滚预案与应急策略"
              className="gs-input rounded-xl border p-2.5"
            />
          </>
        )}

        {draft.reportType === "engineering_feature" && (
          <>
            <textarea
              rows={2}
              value={draft.archOverview}
              onChange={(e) => setDraft({ ...draft, archOverview: e.target.value })}
              placeholder="整体架构概述与分层思路"
              className="gs-input rounded-xl border p-2.5"
            />
            <input
              type="text"
              value={draft.archDataFlow}
              onChange={(e) => setDraft({ ...draft, archDataFlow: e.target.value })}
              placeholder="核心数据与状态流转链路"
              className="gs-input rounded-xl border px-2.5 py-2"
            />
            <textarea
              rows={2}
              value={draft.archBoundariesText}
              onChange={(e) =>
                setDraft({ ...draft, archBoundariesText: e.target.value })
              }
              placeholder="关键边界与约束（每行一条）"
              className="gs-input rounded-xl border p-2.5"
            />
            <textarea
              rows={2}
              value={draft.archDiagramMermaid}
              onChange={(e) =>
                setDraft({ ...draft, archDiagramMermaid: e.target.value })
              }
              placeholder="可选 Mermaid 架构图代码（不含外围 ```mermaid 包裹）"
              className="gs-input rounded-xl border p-2.5 font-mono"
            />
          </>
        )}
      </div>

      {/* ============ 通用关键决策与技术选型 ============ */}
      <div className="flex flex-col gap-2 text-xs">
        <div className="flex items-center justify-between">
          <label className="font-semibold text-[var(--gs-text)]">
            采用的关键决策
          </label>
          <button
            type="button"
            onClick={() =>
              setDraft({
                ...draft,
                decisions: [
                  ...draft.decisions,
                  {
                    title: "",
                    decision: "",
                    rationale: "",
                    alternatives: [],
                    owner: "worker",
                  },
                ],
              })
            }
            className="gs-btn-ghost inline-flex h-[24px] items-center rounded-[6px] border-0 px-2 text-[11px] font-medium text-[var(--muted-foreground,var(--gs-text-muted))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text-strong))]"
          >
            + 添加决策
          </button>
        </div>
        {draft.decisions.map((d, idx) => (
          <div
            key={idx}
            className="rounded-xl border border-[var(--gs-border)] p-3 flex flex-col gap-2"
          >
            <div className="grid sm:grid-cols-3 gap-2">
              <input
                type="text"
                value={d.title}
                onChange={(e) => {
                  const next = [...draft.decisions];
                  next[idx] = { ...d, title: e.target.value };
                  setDraft({ ...draft, decisions: next });
                }}
                placeholder="决策议题"
                className="gs-input sm:col-span-2 rounded-lg border px-2.5 py-1.5"
              />
              <StudioSelect
                ariaLabel="决策归属方"
                size="sm"
                value={d.owner}
                onChange={(next) => {
                  const nextDecisions = [...draft.decisions];
                  nextDecisions[idx] = {
                    ...d,
                    owner: next as TaskReportDecisionOwner,
                  };
                  setDraft({ ...draft, decisions: nextDecisions });
                }}
                className="w-full"
                options={[
                  { value: "producer", label: "制作人拍板" },
                  { value: "worker", label: "Worker 自主" },
                  { value: "constraint", label: "硬约束锁定" },
                  { value: "team", label: "团队共识" },
                ]}
              />
            </div>
            <input
              type="text"
              value={d.decision}
              onChange={(e) => {
                const next = [...draft.decisions];
                next[idx] = { ...d, decision: e.target.value };
                setDraft({ ...draft, decisions: next });
              }}
              placeholder="最终决策结论"
              className="gs-input rounded-lg border px-2.5 py-1.5"
            />
            <input
              type="text"
              value={d.rationale}
              onChange={(e) => {
                const next = [...draft.decisions];
                next[idx] = { ...d, rationale: e.target.value };
                setDraft({ ...draft, decisions: next });
              }}
              placeholder="决策依据（可选）"
              className="gs-input rounded-lg border px-2.5 py-1.5"
            />
          </div>
        ))}
      </div>

      {draft.reportType === "engineering_feature" && (
        <div className="flex flex-col gap-2 text-xs">
          <div className="flex items-center justify-between">
            <label className="font-semibold text-[var(--gs-text)]">
              技术方案与选型理由
            </label>
            <button
              type="button"
              onClick={() =>
                setDraft({
                  ...draft,
                  technicalChoices: [
                    ...draft.technicalChoices,
                    { topic: "", chosen: "", alternatives: [], rationale: "" },
                  ],
                })
              }
              className="gs-btn-ghost inline-flex h-[24px] items-center rounded-[6px] border-0 px-2 text-[11px] font-medium text-[var(--muted-foreground,var(--gs-text-muted))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text-strong))]"
            >
              + 添加选型
            </button>
          </div>
          {draft.technicalChoices.map((tc, idx) => (
            <div
              key={idx}
              className="rounded-xl border border-[var(--gs-border)] p-3 flex flex-col gap-2"
            >
              <div className="grid sm:grid-cols-2 gap-2">
                <input
                  type="text"
                  value={tc.topic}
                  onChange={(e) => {
                    const next = [...draft.technicalChoices];
                    next[idx] = { ...tc, topic: e.target.value };
                    setDraft({ ...draft, technicalChoices: next });
                  }}
                  placeholder="技术议题"
                  className="gs-input rounded-lg border px-2.5 py-1.5"
                />
                <input
                  type="text"
                  value={tc.chosen}
                  onChange={(e) => {
                    const next = [...draft.technicalChoices];
                    next[idx] = { ...tc, chosen: e.target.value };
                    setDraft({ ...draft, technicalChoices: next });
                  }}
                  placeholder="选定方案"
                  className="gs-input rounded-lg border px-2.5 py-1.5"
                />
              </div>
              <input
                type="text"
                value={tc.rationale}
                onChange={(e) => {
                  const next = [...draft.technicalChoices];
                  next[idx] = { ...tc, rationale: e.target.value };
                  setDraft({ ...draft, technicalChoices: next });
                }}
                placeholder="选型理由与对比依据"
                className="gs-input rounded-lg border px-2.5 py-1.5"
              />
            </div>
          ))}
        </div>
      )}

      {/* 实施与产物 */}
      <div className="flex flex-col gap-2 text-xs">
        <label className="font-semibold text-[var(--gs-text)]">
          实施过程与产物文件
        </label>
        <textarea
          rows={2}
          value={draft.implApproach}
          onChange={(e) => setDraft({ ...draft, implApproach: e.target.value })}
          placeholder="最终如何做出来的"
          className="gs-input rounded-xl border p-2.5"
        />
        <textarea
          rows={2}
          value={draft.implStepsText}
          onChange={(e) => setDraft({ ...draft, implStepsText: e.target.value })}
          placeholder="关键步骤（每行一步）"
          className="gs-input rounded-xl border p-2.5"
        />
        <textarea
          rows={2}
          value={draft.implFilesText}
          onChange={(e) => setDraft({ ...draft, implFilesText: e.target.value })}
          placeholder="主要改动文件路径（每行一个）"
          className="gs-input rounded-xl border p-2.5 font-mono"
        />
      </div>

      {/* 达成效果 */}
      <div className="flex flex-col gap-2 text-xs">
        <label className="font-semibold text-[var(--gs-text)]">
          达成效果与验收证据
        </label>
        <textarea
          rows={2}
          value={draft.outcomeAchieved}
          onChange={(e) =>
            setDraft({ ...draft, outcomeAchieved: e.target.value })
          }
          placeholder="最终达成效果"
          className="gs-input rounded-xl border p-2.5"
        />
        <textarea
          rows={2}
          value={draft.outcomeVerification}
          onChange={(e) =>
            setDraft({ ...draft, outcomeVerification: e.target.value })
          }
          placeholder="测试与实机验收证据"
          className="gs-input rounded-xl border p-2.5"
        />
      </div>

      {saveError && (
        <div className="gs-callout gs-callout-danger rounded-xl px-3.5 py-2.5 text-xs">
          {saveError}
        </div>
      )}

      <div className="flex items-center justify-end gap-2">
        <button
          type="button"
          onClick={onCancel}
          className="gs-btn-ghost inline-flex h-[32px] items-center rounded-[7px] border-0 px-3 text-[12px] font-medium text-[var(--muted-foreground,var(--gs-text-muted))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text-strong))]"
        >
          取消
        </button>
        <button
          type="submit"
          data-testid="task-report-save-btn"
          disabled={saving}
          className="gs-btn-primary inline-flex h-[32px] items-center rounded-[7px] px-4 text-[12px] font-semibold disabled:opacity-50"
        >
          {saving ? "保存中…" : "保存结构化报告"}
        </button>
      </div>
    </form>
  );
}

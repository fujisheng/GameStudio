import { useState } from "react";
import {
  api,
  type ProjectStructureAudit,
  type StandardizationApplyResult,
  type StandardizationGrade,
  type StandardizationMode,
} from "../lib/api";
import { ENGINE_TYPE_LABELS } from "../lib/format";
import { StudioIcon } from "./icons";
import { Button } from "./ui/Button";
import { ProgressBar } from "./ui/ProgressBar";
import { StatusDot } from "./ui/StatusDot";
import { StudioHelpTip } from "./ui/StudioHelpTip";
import { WorkspaceDirectoryPicker } from "./WorkspaceDirectoryPicker";
import { UI_HELP_COPY } from "../lib/ui-help-copy";
import { useScrollFeather } from "../lib/use-scroll-feather";
import "../styles/v3/pages.css";
import "../styles/v3/reports-wiki-v2.css";

interface ProjectStructureStandardizationPanelProps {
  projectId: string;
  projectName: string;
  audit: ProjectStructureAudit | null;
  loading: boolean;
  onRefresh: () => Promise<void>;
  onApplied: (audit: ProjectStructureAudit) => Promise<void>;
  onClose?: () => void;
  closeLabel?: string | null;
  embedded?: boolean;
}

const GRADE_META: Readonly<
  Record<
    StandardizationGrade,
    { label: string; dotTone: "success" | "warning" | "danger"; textCls: string }
  >
> = {
  standard: {
    label: "已符合规范",
    dotTone: "success",
    textCls: "text-[var(--success,var(--gs-success))]",
  },
  needs_attention: {
    label: "部分待规范",
    dotTone: "warning",
    textCls: "text-[var(--warning,var(--gs-warning))]",
  },
  unstandardized: {
    label: "待规范化",
    dotTone: "danger",
    textCls: "text-[var(--destructive,var(--gs-danger))]",
  },
};

const CHECK_STATUS_META: Readonly<
  Record<
    "pass" | "warn" | "missing",
    { label: string; tone: "success" | "warning" | "danger"; textCls: string }
  >
> = {
  pass: {
    label: "已通过",
    tone: "success",
    textCls: "text-[var(--success,var(--gs-success))]",
  },
  warn: {
    label: "部分通过",
    tone: "warning",
    textCls: "text-[var(--warning,var(--gs-warning))]",
  },
  missing: {
    label: "缺失",
    tone: "danger",
    textCls: "text-[var(--destructive,var(--gs-danger))]",
  },
};

function formatTime(ts: number): string {
  try {
    return new Date(ts).toLocaleString("zh-CN", {
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
  } catch {
    return "";
  }
}

export type EffectiveStructureCheckItem =
  ProjectStructureAudit["checks"][number] & {
    statusLabelOverride?: string;
  };

const NON_GIT_DETAIL_COPY =
  "未初始化 Git 仓库（影响并行工作区隔离，多工单将退化为串行执行）。";

/**
 * Ensures non-Git directories never display a misleading green "已通过" status
 * on the Git workspace isolation / exclude check.
 */
export function resolveEffectiveStructureChecks(
  audit: ProjectStructureAudit,
): EffectiveStructureCheckItem[] {
  if (audit.isGitRepo) {
    return audit.checks;
  }
  let sawGitCheck = false;
  const normalized: EffectiveStructureCheckItem[] = audit.checks.map((chk) => {
    const isGitCheck =
      chk.id === "git_hygiene" || /\.git\/info\/exclude/i.test(chk.title);
    if (!isGitCheck) {
      return chk;
    }
    sawGitCheck = true;
    return {
      ...chk,
      status: "warn",
      statusLabelOverride: "未初始化 Git",
      detail: NON_GIT_DETAIL_COPY,
    };
  });
  if (audit.exists && !sawGitCheck) {
    normalized.push({
      id: "git_hygiene",
      title: "Git 仓库与并行工作区隔离",
      status: "warn",
      statusLabelOverride: "未初始化 Git",
      detail: NON_GIT_DETAIL_COPY,
      autoFixable: false,
    });
  }
  return normalized;
}

export function ProjectStructureStandardizationPanel({
  projectId,
  projectName,
  audit,
  loading,
  onRefresh,
  onApplied,
  onClose,
  closeLabel = "返回文档",
  embedded = false,
}: ProjectStructureStandardizationPanelProps) {
  const [mode, setMode] = useState<StandardizationMode>("non_destructive");
  const [ensureLedgers, setEnsureLedgers] = useState(true);
  const [ensureStandardDirs, setEnsureStandardDirs] = useState(true);
  const [ensureAgentsMd, setEnsureAgentsMd] = useState(true);
  const [ensureGateConfig, setEnsureGateConfig] = useState(true);
  const [annotateFrontmatter, setAnnotateFrontmatter] = useState(false);
  const [quarantineLegacyProcessDocs, setQuarantineLegacyProcessDocs] =
    useState(true);
  const [applying, setApplying] = useState(false);
  const [bindingWorkspace, setBindingWorkspace] = useState(false);
  const [workspacePickerOpen, setWorkspacePickerOpen] = useState(false);
  const [rollingBackId, setRollingBackId] = useState<string | null>(null);
  const [lastResult, setLastResult] =
    useState<StandardizationApplyResult | null>(null);
  const [feedbackMsg, setFeedbackMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const { scrollRef: outerScrollRef } = useScrollFeather<HTMLDivElement>();
  const { scrollRef: docsScrollRef } = useScrollFeather<HTMLDivElement>();

  const handleApply = async () => {
    if (applying) return;
    setApplying(true);
    setErrorMsg(null);
    setFeedbackMsg(null);
    try {
      const res = await api.applyProjectStandardization(projectId, {
        mode,
        ensureLedgers,
        ensureStandardDirs,
        ensureAgentsMd,
        ensureGateConfig,
        annotateFrontmatter:
          mode === "organize_docs" ? true : annotateFrontmatter,
        quarantineLegacyProcessDocs,
        configureGitExclude: true,
      });
      setLastResult(res.result);
      setFeedbackMsg(
        `已完成「${mode === "non_destructive" ? "无损规范化" : "标准目录整理"}」（批次 ${res.result.runId}）：新建 ${res.result.createdFiles.length} 个标准文件、隔离 ${res.result.quarantinedDocs.length} 份过程文档${res.result.movedFiles.length > 0 ? `、整理归位 ${res.result.movedFiles.length} 份文档` : ""}。`,
      );
      await onApplied(res.result.audit);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "执行项目结构规范化失败",
      );
    } finally {
      setApplying(false);
    }
  };

  const handleBindWorkspace = async (pickedPath: string) => {
    setWorkspacePickerOpen(false);
    if (bindingWorkspace) return;
    setBindingWorkspace(true);
    setErrorMsg(null);
    setFeedbackMsg(null);
    try {
      const res = await api.bindProjectWorkspace(projectId, {
        localPath: pickedPath,
        standardize: true,
        standardizationMode: mode,
      });
      setLastResult(res.standardization);
      setFeedbackMsg(
        `已绑定工作区目录：${pickedPath}（固化文档归 docs/，中间产物与配置隔离在 .gamestudio/）`,
      );
      await onApplied(res.audit);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "绑定工作区目录失败");
    } finally {
      setBindingWorkspace(false);
    }
  };

  const handleRollback = async (runId: string) => {
    if (rollingBackId) return;
    setRollingBackId(runId);
    setErrorMsg(null);
    setFeedbackMsg(null);
    try {
      const res = await api.rollbackProjectStandardization(projectId, runId);
      setLastResult(null);
      setFeedbackMsg(
        `已安全回滚批次 ${runId}：还原 ${res.result.movedBackFiles.length} 个移动文件、恢复 ${res.result.restoredFiles.length} 个修改文件、清理 ${res.result.removedCreatedFiles.length} 个新建模板。`,
      );
      await onApplied(res.result.audit);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "回滚规范化操作失败");
    } finally {
      setRollingBackId(null);
    }
  };

  const gradeMeta = audit
    ? GRADE_META[audit.grade]
    : GRADE_META.unstandardized;
  const effectiveChecks = audit ? resolveEffectiveStructureChecks(audit) : [];

  return (
    <div
      ref={outerScrollRef}
      data-testid="wiki-structure-panel"
      className={
        embedded
          ? "flex flex-1 min-w-0 min-h-0 flex-col p-4 sm:p-5"
          : "flex flex-1 min-w-0 min-h-0 flex-col overflow-y-auto overflow-x-hidden overscroll-contain gs-scroll-pane gs-scroll-feather px-5 py-5 sm:px-8 sm:py-6"
      }
    >
      <div className={embedded ? "w-full flex flex-col gap-4" : "mx-auto w-full max-w-3xl flex flex-col gap-5"}>
        {/* 顶栏 */}
        <div className="flex items-start justify-between gap-3 border-b border-[var(--border,var(--gs-border))] pb-4">
          <div className="flex flex-col gap-1 min-w-0 flex-1">
            <div className="flex items-center gap-2 flex-wrap">
              <StudioIcon name="shield-check" size="md" tone="muted" />
              <h2 className="text-[16px] font-semibold tracking-tight text-[var(--foreground,var(--gs-text-strong))]">
                {projectName} · 项目标准结构与治理
              </h2>
              <StudioHelpTip
                testId="structure-audit-help"
                title={UI_HELP_COPY.structureAuditPanel.title}
                content={UI_HELP_COPY.structureAuditPanel.body}
              />
              {audit && (
                <span className={`inline-flex items-center gap-1.5 text-[11px] font-medium ${gradeMeta.textCls}`}>
                  <StatusDot tone={gradeMeta.dotTone} size={6} />
                  <span>{gradeMeta.label} · {audit.complianceScore}/100</span>
                </span>
              )}
            </div>
            {audit?.summary && (
              <p className="text-xs leading-relaxed text-[var(--muted-foreground,var(--gs-text-muted))]">
                {audit.summary}
              </p>
            )}
            {audit && (
              <div className={embedded ? "pt-2.5 pb-2 w-full" : "pt-2.5 pb-2 max-w-xs"}>
                <ProgressBar
                  value={audit.complianceScore}
                  max={100}
                  size="sm"
                  tone={
                    audit.grade === "standard"
                      ? "success"
                      : audit.grade === "needs_attention"
                        ? "warning"
                        : "danger"
                  }
                />
              </div>
            )}
            {audit?.workspaceRoot && (
              <p className="truncate font-mono text-[11px] leading-4 text-[var(--muted-foreground,var(--gs-text-muted))]">
                工作区：{audit.workspaceRoot}
              </p>
            )}
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <Button
              variant="ghost"
              size="md"
              leadingIcon="folder-open"
              testId="structure-rebind-workspace-btn"
              disabled={bindingWorkspace}
              onClick={() => setWorkspacePickerOpen(true)}
            >
              {audit?.exists ? "更换工作区" : "选择工作区"}
            </Button>
            <Button
              variant="ghost"
              size="md"
              leadingIcon="refresh"
              loading={loading}
              onClick={() => void onRefresh()}
            >
              重新体检
            </Button>
            {onClose && closeLabel !== null ? (
              <Button
                variant="ghost"
                size="md"
                leadingIcon="close"
                onClick={onClose}
              >
                {closeLabel}
              </Button>
            ) : null}
          </div>
        </div>

        {errorMsg && (
          <div className="rounded-lg bg-[var(--destructive-soft,var(--gs-danger-soft))] px-3.5 py-2.5 text-xs text-[var(--destructive,var(--gs-danger))]">
            {errorMsg}
          </div>
        )}

        {feedbackMsg && (
          <div className="rounded-lg bg-[var(--success-soft,var(--gs-success-soft))] px-3.5 py-2.5 text-xs text-[var(--foreground,var(--gs-text))]">
            {feedbackMsg}
          </div>
        )}

        {!audit || !audit.exists ? (
          <div className="space-y-3 rounded-xl bg-[var(--muted-fill,var(--gs-surface-subtle))] p-6 text-center text-[12px] text-[var(--muted-foreground,var(--gs-text-muted))]">
            <div>
              当前项目尚未绑定可访问的本地工作区目录，绑定后可在{" "}
              <code className="font-mono">docs/</code> 维护固化文档并在{" "}
              <code className="font-mono">.gamestudio/</code> 管理项目中间产物与配置。
            </div>
            <Button
              variant="primary"
              size="lg"
              leadingIcon="folder-open"
              testId="structure-bind-workspace-btn"
              disabled={bindingWorkspace}
              onClick={() => setWorkspacePickerOpen(true)}
            >
              {bindingWorkspace ? "绑定中..." : "选择并绑定工作区目录"}
            </Button>
          </div>
        ) : (
          <>
            {/* 1. 源码与引擎资产只读保护区 */}
            <section className="gs-doc-surface py-1 flex flex-col gap-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--foreground,var(--gs-text-strong))]">
                  <StudioIcon name="shield-check" size="sm" tone="muted" />
                  <span>源码与引擎保护区</span>
                  <StudioHelpTip
                    testId="structure-protected-help"
                    title={UI_HELP_COPY.protectedZones.title}
                    content={UI_HELP_COPY.protectedZones.body}
                  />
                </span>
                <span className="text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                  {ENGINE_TYPE_LABELS[audit.detectedEngine]} ·{" "}
                  {audit.isGitRepo ? "Git 仓库" : "未初始化 Git 仓库"}
                </span>
              </div>
              {!audit.isGitRepo && (
                <div
                  data-testid="structure-non-git-warning"
                  role="status"
                  className="flex items-start gap-2 rounded-lg bg-[var(--warning-soft,var(--gs-warning-soft))] px-3 py-2 text-[11px] leading-snug text-[var(--foreground,var(--gs-text))]"
                >
                  <span className="mt-[4px] flex h-[6px] w-[6px] shrink-0 items-center justify-center">
                    <StatusDot tone="warning" size={6} />
                  </span>
                  <span>
                    未初始化 Git 仓库（影响并行工作区隔离），多任务并行派单将退化为串行执行。
                  </span>
                </div>
              )}
              {audit.protectedZones.length > 0 ? (
                <div className="flex flex-wrap gap-1.5">
                  {audit.protectedZones.map((zone) => (
                    <span
                      key={zone.path}
                      title={zone.label}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--muted-fill,var(--gs-surface-subtle))] px-2.5 py-1 text-[11px]"
                    >
                      <span className="font-mono font-semibold text-[var(--foreground,var(--gs-text))]">
                        {zone.path}
                      </span>
                      <span className="text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                        {zone.fileCount > 0 ? `${zone.fileCount} 项` : "受保护"}
                      </span>
                    </span>
                  ))}
                </div>
              ) : (
                <div className="text-[12px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                  仅作用于文档目录与 <code className="font-mono">.gamestudio/</code>，不触碰源码或引擎资产。
                </div>
              )}
            </section>

            {/* 2. 规范化执行配置 */}
            <section className="gs-doc-section flex flex-col gap-3.5">
              <div className="flex items-center justify-between gap-2">
                <h3 className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--foreground,var(--gs-text-strong))]">
                  <span>规范化策略</span>
                  <StudioHelpTip
                    testId="structure-strategy-help"
                    title={UI_HELP_COPY.structureStrategy.title}
                    content={UI_HELP_COPY.structureStrategy.body}
                  />
                </h3>
                <span className="tabular-nums text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                  核心 Wiki {audit.docStats.coreWikiCount} · 隔离过程{" "}
                  {audit.docStats.processQuarantineCount} · 历史{" "}
                  {audit.docStats.historicalCount}
                </span>
              </div>

              <div className="grid gap-2.5 sm:grid-cols-2 text-xs">
                <button
                  type="button"
                  data-testid="structure-mode-non_destructive"
                  data-active={mode === "non_destructive" ? "true" : "false"}
                  onClick={() => setMode("non_destructive")}
                  className="gs-v2-std-mode-btn rounded-xl p-3 text-left"
                >
                  <div className="flex items-center justify-between gap-2 font-semibold text-[var(--foreground,var(--gs-text-strong))]">
                    <span>无损规范化（推荐）</span>
                    <span
                      aria-hidden="true"
                      className={`h-2 w-2 shrink-0 rounded-full ${
                        mode === "non_destructive"
                          ? "bg-[var(--foreground,var(--gs-text-strong))]"
                          : "bg-transparent shadow-[0_0_0_1px_color-mix(in_oklab,var(--foreground,var(--gs-text))_38%,transparent)]"
                      }`}
                    />
                  </div>
                  <p className="mt-1 text-[11px] leading-relaxed text-[var(--muted-foreground,var(--gs-text-secondary))]">
                    原地保留原项目文件，三账本与四域 Wiki 补齐于{" "}
                    <code className="font-mono text-[11px]">docs/</code>
                    ，清单、门禁与运行态中间产物隔离在{" "}
                    <code className="font-mono text-[11px]">.gamestudio/</code>
                    ，并隔离未规范过程文档。
                  </p>
                </button>
                <button
                  type="button"
                  data-testid="structure-mode-organize_docs"
                  data-active={mode === "organize_docs" ? "true" : "false"}
                  onClick={() => setMode("organize_docs")}
                  className="gs-v2-std-mode-btn rounded-xl p-3 text-left"
                >
                  <div className="flex items-center justify-between gap-2 font-semibold text-[var(--foreground,var(--gs-text-strong))]">
                    <span>标准目录整理（可回滚）</span>
                    <span
                      aria-hidden="true"
                      className={`h-2 w-2 shrink-0 rounded-full ${
                        mode === "organize_docs"
                          ? "bg-[var(--foreground,var(--gs-text-strong))]"
                          : "bg-transparent shadow-[0_0_0_1px_color-mix(in_oklab,var(--foreground,var(--gs-text))_38%,transparent)]"
                      }`}
                    />
                  </div>
                  <p className="mt-1 text-[11px] leading-relaxed text-[var(--muted-foreground,var(--gs-text-secondary))]">
                    归位核心文档至{" "}
                    <code className="font-mono text-[11px]">
                      docs/&#123;design,tech,art,qa&#125;
                    </code>{" "}
                    并补齐 Frontmatter，支持一键安全回滚。
                  </p>
                </button>
              </div>

              <div className="grid grid-cols-1 gap-x-4 gap-y-2.5 sm:grid-cols-2 lg:grid-cols-3 text-[12px] text-[var(--muted-foreground,var(--gs-text-secondary))]">
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={ensureLedgers}
                    onChange={(e) => setEnsureLedgers(e.target.checked)}
                    className="gs-checkbox !border-[color-mix(in_oklab,var(--foreground,var(--gs-text))_38%,transparent)] hover:!border-[var(--foreground,var(--gs-text-strong))]"
                  />
                  <span>补齐三账本</span>
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={ensureStandardDirs}
                    onChange={(e) => setEnsureStandardDirs(e.target.checked)}
                    className="gs-checkbox !border-[color-mix(in_oklab,var(--foreground,var(--gs-text))_38%,transparent)] hover:!border-[var(--foreground,var(--gs-text-strong))]"
                  />
                  <span>补齐四域目录</span>
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={ensureAgentsMd}
                    onChange={(e) => setEnsureAgentsMd(e.target.checked)}
                    className="gs-checkbox !border-[color-mix(in_oklab,var(--foreground,var(--gs-text))_38%,transparent)] hover:!border-[var(--foreground,var(--gs-text-strong))]"
                  />
                  <span>缺失时生成根目录 AGENTS.md</span>
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={ensureGateConfig}
                    onChange={(e) => setEnsureGateConfig(e.target.checked)}
                    className="gs-checkbox !border-[color-mix(in_oklab,var(--foreground,var(--gs-text))_38%,transparent)] hover:!border-[var(--foreground,var(--gs-text-strong))]"
                  />
                  <span>缺失时生成门禁配置</span>
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={quarantineLegacyProcessDocs}
                    onChange={(e) =>
                      setQuarantineLegacyProcessDocs(e.target.checked)
                    }
                    className="gs-checkbox !border-[color-mix(in_oklab,var(--foreground,var(--gs-text))_38%,transparent)] hover:!border-[var(--foreground,var(--gs-text-strong))]"
                  />
                  <span>隔离过程/未规范文档出 Wiki</span>
                </label>
                {mode === "non_destructive" && (
                  <span className="inline-flex items-center gap-1">
                    <label className="inline-flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={annotateFrontmatter}
                        onChange={(e) => setAnnotateFrontmatter(e.target.checked)}
                        className="gs-checkbox !border-[color-mix(in_oklab,var(--foreground,var(--gs-text))_38%,transparent)] hover:!border-[var(--foreground,var(--gs-text-strong))]"
                      />
                      <span>为无头文档补写 Frontmatter</span>
                    </label>
                    <StudioHelpTip
                      testId="structure-frontmatter-help"
                      title={UI_HELP_COPY.wikiFrontmatter.title}
                      content={UI_HELP_COPY.wikiFrontmatter.body}
                    />
                  </span>
                )}
              </div>

              <div className="flex items-center justify-end pt-1">
                <Button
                  variant="primary"
                  size="md"
                  leadingIcon="sparkles"
                  loading={applying}
                  testId="structure-apply-btn"
                  title="一键执行规范化"
                  onClick={() => void handleApply()}
                >
                  {applying ? "执行中…" : "执行规范"}
                </Button>
              </div>
            </section>

            {/* 3. 标准结构 8 项体检清单 */}
            <section className="gs-doc-section flex flex-col gap-2">
              <h3 className="text-xs font-semibold text-[var(--foreground,var(--gs-text-strong))]">
                标准结构合规检查项（{effectiveChecks.filter((c) => c.status === "pass").length}/
                {effectiveChecks.length} 通过）
              </h3>
              <div className="divide-y divide-[var(--border,var(--gs-border))]">
                {effectiveChecks.map((chk) => {
                  const statusMeta = CHECK_STATUS_META[chk.status];
                  return (
                    <div
                      key={chk.id}
                      data-testid={`structure-check-${chk.id}`}
                      data-status={chk.status}
                      className="flex items-start gap-2.5 py-2.5"
                    >
                      <span className="mt-[6px] flex h-[6px] w-[6px] shrink-0 items-center justify-center">
                        <StatusDot tone={statusMeta.tone} size={6} />
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-medium leading-[18px] text-[var(--foreground,var(--gs-text))]">
                          {chk.title}
                        </div>
                        <div className="mt-0.5 text-[11px] leading-snug text-[var(--muted-foreground,var(--gs-text-muted))]">
                          {chk.detail}
                        </div>
                      </div>
                      <span
                        data-testid={`structure-check-status-${chk.id}`}
                        className={`shrink-0 text-[11px] font-medium leading-[18px] tabular-nums ${statusMeta.textCls}`}
                      >
                        {chk.statusLabelOverride ?? statusMeta.label}
                      </span>
                    </div>
                  );
                })}
              </div>
            </section>

            {/* 4. 文档资产分类预演 */}
            {audit.classifiedDocs.length > 0 && (
              <section className="gs-doc-section flex flex-col gap-2">
                <h3 className="text-xs font-semibold text-[var(--foreground,var(--gs-text-strong))]">
                  发现的文档资产与治理去向（共 {audit.classifiedDocs.length} 份）
                </h3>
                <div
                  ref={docsScrollRef}
                  className="max-h-60 divide-y divide-[var(--border,var(--gs-hairline))] overflow-y-auto overflow-x-hidden gs-scroll-chain-y gs-scroll-feather"
                >
                  {audit.classifiedDocs.slice(0, 40).map((doc) => (
                    <div
                      key={doc.path}
                      className="flex items-center justify-between gap-3 px-1 py-2 text-xs"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="truncate font-medium text-[var(--foreground,var(--gs-text))]">
                            {doc.title}
                          </span>
                          <span className="truncate font-mono text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                            {doc.path}
                          </span>
                        </div>
                        <div className="mt-0.5 truncate text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                          {doc.reason}
                          {doc.targetPath && mode === "organize_docs"
                            ? ` → ${doc.targetPath}`
                            : ""}
                        </div>
                      </div>
                      <span className="shrink-0 text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                        {doc.disposition === "admit_core"
                          ? "核心 Wiki"
                          : doc.disposition === "archive_historical"
                            ? "历史隔离"
                            : "隔离至报告"}
                      </span>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {/* 5. 备份与一键回滚记录 */}
            {audit.backups.length > 0 && (
              <section className="gs-doc-section flex flex-col gap-2">
                <h3 className="text-xs font-semibold text-[var(--foreground,var(--gs-text-strong))]">
                  规范化安全快照与一键回滚
                </h3>
                <div className="divide-y divide-[var(--border,var(--gs-hairline))]">
                  {audit.backups.map((bk) => (
                    <div
                      key={bk.runId}
                      className="flex items-center justify-between gap-3 px-1 py-2.5 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-mono font-medium text-[var(--foreground,var(--gs-text))]">
                            {bk.runId}
                          </span>
                          <span className="text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                            · {bk.mode === "non_destructive" ? "无损规范化" : "标准目录整理"}
                          </span>
                          {bk.rolledBackAt && (
                            <span className="text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                              · 已回滚
                            </span>
                          )}
                        </div>
                        <div className="mt-0.5 tabular-nums text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                          {formatTime(bk.createdAt)} · 新建 {bk.createdCount} · 修改{" "}
                          {bk.modifiedCount} · 移动 {bk.movedCount}
                        </div>
                      </div>
                      {!bk.rolledBackAt && (
                        <Button
                          variant="ghost"
                          size="sm"
                          leadingIcon="retry"
                          testId="structure-rollback-btn"
                          disabled={rollingBackId === bk.runId}
                          onClick={() => void handleRollback(bk.runId)}
                        >
                          {rollingBackId === bk.runId ? "回滚中…" : "一键回滚"}
                        </Button>
                      )}
                    </div>
                  ))}
                </div>
              </section>
            )}

            {lastResult && lastResult.skippedSafetyItems.length > 0 && (
              <div className="rounded-lg bg-[var(--muted-fill,var(--gs-surface-subtle))] px-3.5 py-2.5 text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                安全跳过项（{lastResult.skippedSafetyItems.length}）：
                {lastResult.skippedSafetyItems.slice(0, 5).join("；")}
              </div>
            )}
          </>
        )}
      </div>

      <WorkspaceDirectoryPicker
        open={workspacePickerOpen}
        mode="select_existing"
        title="选择项目关联的本地工作区目录"
        initialPath={audit?.workspaceRoot ?? undefined}
        onSelect={(pickedPath) => void handleBindWorkspace(pickedPath)}
        onClose={() => setWorkspacePickerOpen(false)}
      />
    </div>
  );
}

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

interface ProjectStructureStandardizationPanelProps {
  projectId: string;
  projectName: string;
  audit: ProjectStructureAudit | null;
  loading: boolean;
  onRefresh: () => Promise<void>;
  onApplied: (audit: ProjectStructureAudit) => Promise<void>;
  onClose: () => void;
}

const GRADE_META: Readonly<
  Record<StandardizationGrade, { label: string; badgeClass: string }>
> = {
  standard: {
    label: "已符合规范",
    badgeClass: "gs-badge gs-badge-success",
  },
  needs_attention: {
    label: "部分待规范",
    badgeClass: "gs-badge gs-badge-warning",
  },
  unstandardized: {
    label: "待规范化",
    badgeClass: "gs-badge gs-badge-danger",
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

export function ProjectStructureStandardizationPanel({
  projectId,
  projectName,
  audit,
  loading,
  onRefresh,
  onApplied,
  onClose,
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
  const [rollingBackId, setRollingBackId] = useState<string | null>(null);
  const [lastResult, setLastResult] =
    useState<StandardizationApplyResult | null>(null);
  const [feedbackMsg, setFeedbackMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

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

  return (
    <div
      data-testid="wiki-structure-panel"
      className="flex flex-1 min-w-0 min-h-0 flex-col overflow-y-auto overflow-x-hidden overscroll-contain gs-scroll-pane px-5 py-5 sm:px-8 sm:py-6"
    >
      <div className="mx-auto w-full max-w-3xl flex flex-col gap-5">
        {/* 顶栏 */}
        <div className="flex items-start justify-between gap-3 pb-4 border-b border-[var(--gs-border)]">
          <div className="flex flex-col gap-1 min-w-0 flex-1">
            <div className="flex items-center gap-2 flex-wrap">
              <StudioIcon name="shield-check" size="md" tone="accent" />
              <h2 className="text-[16px] font-semibold tracking-tight text-[var(--gs-text)]">
                {projectName} · 项目标准结构与导入治理
              </h2>
              {audit && (
                <span className={`${gradeMeta.badgeClass} px-2 py-0.5 text-[11px]`}>
                  {gradeMeta.label} · {audit.complianceScore}/100
                </span>
              )}
            </div>
            <p className="text-xs gs-text-muted leading-relaxed">
              {audit?.summary ??
                "自动体检项目目录骨架、保护原项目源码与引擎资产，并按 Wiki 准入边界隔离老旧过程文档。"}
            </p>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => void onRefresh()}
              disabled={loading}
              className="gs-btn-ghost inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium disabled:opacity-50"
            >
              <StudioIcon name="refresh" size="xs" spin={loading} />
              <span>重新体检</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="gs-btn-ghost inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium"
            >
              <StudioIcon name="close" size="xs" />
              <span>返回文档</span>
            </button>
          </div>
        </div>

        {errorMsg && (
          <div className="gs-callout gs-callout-danger rounded-xl px-3.5 py-2.5 text-xs">
            {errorMsg}
          </div>
        )}

        {feedbackMsg && (
          <div className="gs-callout gs-callout-success rounded-xl px-3.5 py-2.5 text-xs">
            {feedbackMsg}
          </div>
        )}

        {!audit || !audit.exists ? (
          <div className="gs-surface-subtle rounded-2xl border p-6 text-center text-xs gs-text-muted">
            当前项目未绑定可访问的本地目录，请先在项目设置中绑定工作区路径。
          </div>
        ) : (
          <>
            {/* 1. 源码与引擎资产只读保护区 */}
            <section className="gs-surface-subtle rounded-2xl border p-4 flex flex-col gap-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[var(--gs-text)] inline-flex items-center gap-1.5">
                  <StudioIcon name="shield-check" size="sm" tone="accent" />
                  <span>原项目源码与引擎资产保护区（零移动、零修改）</span>
                </span>
                <span className="gs-badge gs-badge-neutral px-2 py-0.5 text-[10.5px]">
                  {ENGINE_TYPE_LABELS[audit.detectedEngine]} ·{" "}
                  {audit.isGitRepo ? "Git 仓库" : "普通目录"}
                </span>
              </div>
              {audit.protectedZones.length > 0 ? (
                <div className="flex flex-wrap gap-1.5">
                  {audit.protectedZones.map((zone) => (
                    <span
                      key={zone.path}
                      title={zone.label}
                      className="gs-card inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px]"
                    >
                      <span className="font-mono font-semibold text-[var(--gs-text)]">
                        {zone.path}
                      </span>
                      <span className="gs-text-muted text-[10px]">
                        {zone.fileCount > 0 ? `${zone.fileCount} 项` : "受保护"}
                      </span>
                    </span>
                  ))}
                </div>
              ) : (
                <div className="text-[11.5px] gs-text-muted">
                  规范化操作严格限定在 GameStudio 文档与 `.gamestudio` 元数据层，绝不触碰任何代码或引擎资产。
                </div>
              )}
            </section>

            {/* 2. 规范化执行配置 */}
            <section className="gs-card rounded-2xl border p-4 flex flex-col gap-3.5">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-semibold text-[var(--gs-text)]">
                  执行规范化策略（全程原子备份，支持一键回滚）
                </h3>
                <span className="text-[11px] gs-text-muted tabular-nums">
                  核心 Wiki {audit.docStats.coreWikiCount} · 隔离过程{" "}
                  {audit.docStats.processQuarantineCount} · 历史{" "}
                  {audit.docStats.historicalCount}
                </span>
              </div>

              <div className="grid gap-2 sm:grid-cols-2 text-xs">
                <button
                  type="button"
                  data-testid="structure-mode-non_destructive"
                  onClick={() => setMode("non_destructive")}
                  className={`rounded-xl border p-3 text-left transition ${
                    mode === "non_destructive"
                      ? "border-[var(--gs-accent)] bg-[var(--gs-accent-soft)]"
                      : "gs-surface-subtle hover:border-[var(--gs-border-strong)]"
                  }`}
                >
                  <div className="font-semibold text-[var(--gs-text)]">
                    无损规范化（默认推荐）
                  </div>
                  <p className="text-[11px] gs-text-muted mt-1 leading-relaxed">
                    原地保留所有原文件零移动；补齐三账本与{" "}
                    <code className="font-mono text-[10.5px]">.gamestudio/project.json</code>{" "}
                    结构清单，即时隔离未规范过程文档出 Wiki。
                  </p>
                </button>
                <button
                  type="button"
                  data-testid="structure-mode-organize_docs"
                  onClick={() => setMode("organize_docs")}
                  className={`rounded-xl border p-3 text-left transition ${
                    mode === "organize_docs"
                      ? "border-[var(--gs-accent)] bg-[var(--gs-accent-soft)]"
                      : "gs-surface-subtle hover:border-[var(--gs-border-strong)]"
                  }`}
                >
                  <div className="font-semibold text-[var(--gs-text)]">
                    标准目录整理（可回滚）
                  </div>
                  <p className="text-[11px] gs-text-muted mt-1 leading-relaxed">
                    将散落核心文档安全归位至{" "}
                    <code className="font-mono text-[10.5px]">docs/&#123;design,tech,art,qa&#125;</code>{" "}
                    并补齐 Frontmatter；源码资产绝不触碰，支持一键回滚。
                  </p>
                </button>
              </div>

              <div className="flex flex-wrap gap-x-4 gap-y-2 text-[11.5px] gs-text-secondary">
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={ensureLedgers}
                    onChange={(e) => setEnsureLedgers(e.target.checked)}
                    className="gs-checkbox"
                  />
                  <span>补齐三账本</span>
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={ensureStandardDirs}
                    onChange={(e) => setEnsureStandardDirs(e.target.checked)}
                    className="gs-checkbox"
                  />
                  <span>补齐四域目录</span>
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={ensureAgentsMd}
                    onChange={(e) => setEnsureAgentsMd(e.target.checked)}
                    className="gs-checkbox"
                  />
                  <span>缺失时生成 AGENTS.md</span>
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={ensureGateConfig}
                    onChange={(e) => setEnsureGateConfig(e.target.checked)}
                    className="gs-checkbox"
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
                    className="gs-checkbox"
                  />
                  <span>隔离过程/未规范文档出 Wiki</span>
                </label>
                {mode === "non_destructive" && (
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={annotateFrontmatter}
                      onChange={(e) => setAnnotateFrontmatter(e.target.checked)}
                      className="gs-checkbox"
                    />
                    <span>为无头文档补写 Frontmatter</span>
                  </label>
                )}
              </div>

              <div className="flex items-center justify-end pt-1">
                <button
                  type="button"
                  data-testid="structure-apply-btn"
                  disabled={applying}
                  onClick={() => void handleApply()}
                  className="gs-btn-primary inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold disabled:opacity-50"
                >
                  {applying ? (
                    <StudioIcon name="loader" size="sm" spin />
                  ) : (
                    <StudioIcon name="sparkles" size="sm" />
                  )}
                  <span>{applying ? "规范化执行中…" : "一键执行规范化"}</span>
                </button>
              </div>
            </section>

            {/* 3. 标准结构 8 项体检清单 */}
            <section className="flex flex-col gap-2">
              <h3 className="text-xs font-semibold text-[var(--gs-text)]">
                标准结构合规检查项（{audit.checks.filter((c) => c.status === "pass").length}/
                {audit.checks.length} 通过）
              </h3>
              <div className="grid gap-2 sm:grid-cols-2">
                {audit.checks.map((chk) => (
                  <div
                    key={chk.id}
                    className="gs-card rounded-xl border px-3 py-2.5 flex items-start gap-2.5"
                  >
                    <span className="mt-0.5 shrink-0">
                      {chk.status === "pass" ? (
                        <StudioIcon name="check-circle" size="sm" tone="accent" />
                      ) : chk.status === "warn" ? (
                        <StudioIcon name="alert-triangle" size="sm" tone="muted" />
                      ) : (
                        <StudioIcon name="alert-circle" size="sm" tone="muted" />
                      )}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-medium text-[var(--gs-text)]">
                        {chk.title}
                      </div>
                      <div className="text-[11px] gs-text-muted mt-0.5 leading-snug">
                        {chk.detail}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </section>

            {/* 4. 文档资产分类预演 */}
            {audit.classifiedDocs.length > 0 && (
              <section className="flex flex-col gap-2">
                <h3 className="text-xs font-semibold text-[var(--gs-text)]">
                  发现的文档资产与治理去向（共 {audit.classifiedDocs.length} 份）
                </h3>
                <div className="gs-card rounded-xl border divide-y divide-[var(--gs-border)] max-h-60 overflow-y-auto overflow-x-hidden gs-scroll-pane">
                  {audit.classifiedDocs.slice(0, 40).map((doc) => (
                    <div
                      key={doc.path}
                      className="px-3 py-2 flex items-center justify-between gap-3 text-xs"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="font-medium text-[var(--gs-text)] truncate">
                            {doc.title}
                          </span>
                          <span className="font-mono text-[10.5px] gs-text-muted truncate">
                            {doc.path}
                          </span>
                        </div>
                        <div className="text-[10.5px] gs-text-muted mt-0.5 truncate">
                          {doc.reason}
                          {doc.targetPath && mode === "organize_docs"
                            ? ` → ${doc.targetPath}`
                            : ""}
                        </div>
                      </div>
                      <span className="gs-badge gs-badge-neutral shrink-0 px-2 py-0.5 text-[10px]">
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
              <section className="flex flex-col gap-2">
                <h3 className="text-xs font-semibold text-[var(--gs-text)]">
                  规范化安全快照与一键回滚
                </h3>
                <div className="gs-card rounded-xl border divide-y divide-[var(--gs-border)]">
                  {audit.backups.map((bk) => (
                    <div
                      key={bk.runId}
                      className="px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-mono font-medium text-[var(--gs-text)]">
                            {bk.runId}
                          </span>
                          <span className="gs-badge gs-badge-neutral px-1.5 py-0 text-[10px]">
                            {bk.mode === "non_destructive"
                              ? "无损规范化"
                              : "标准目录整理"}
                          </span>
                          {bk.rolledBackAt && (
                            <span className="gs-badge gs-badge-neutral px-1.5 py-0 text-[10px]">
                              已回滚
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] gs-text-muted mt-0.5 tabular-nums">
                          {formatTime(bk.createdAt)} · 新建 {bk.createdCount} · 修改{" "}
                          {bk.modifiedCount} · 移动 {bk.movedCount}
                        </div>
                      </div>
                      {!bk.rolledBackAt && (
                        <button
                          type="button"
                          data-testid="structure-rollback-btn"
                          disabled={rollingBackId === bk.runId}
                          onClick={() => void handleRollback(bk.runId)}
                          className="gs-btn-ghost shrink-0 inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium disabled:opacity-50"
                        >
                          <StudioIcon name="retry" size="xs" />
                          <span>
                            {rollingBackId === bk.runId
                              ? "回滚中…"
                              : "一键回滚"}
                          </span>
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </section>
            )}

            {lastResult && lastResult.skippedSafetyItems.length > 0 && (
              <div className="gs-surface-subtle rounded-xl border px-3.5 py-2.5 text-[11px] gs-text-muted">
                安全跳过项（{lastResult.skippedSafetyItems.length}）：
                {lastResult.skippedSafetyItems.slice(0, 5).join("；")}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

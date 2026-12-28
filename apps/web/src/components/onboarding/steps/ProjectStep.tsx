import { useEffect, useRef } from "react";
import { ENGINE_TYPE_LABELS } from "../../../lib/format";
import { useStudio } from "../../../lib/store";
import { StudioIcon } from "../../icons";
import {
  ensureBuiltinOnboardingSlotsLoaded,
  useOnboardingSlot,
} from "../slot-helpers";
import type { OnboardingStepProps } from "../types";

export function ProjectStep({
  summary,
  onPatchSummary,
  onSetStepStatus,
  onAdvance,
}: OnboardingStepProps) {
  const { projects, openCreateProjectModal, can } = useStudio();
  const canManageProjects = can("project_manage");
  const OrgTemplateSlot = useOnboardingSlot("project.orgTemplate");
  useEffect(() => {
    if (!OrgTemplateSlot) {
      void ensureBuiltinOnboardingSlotsLoaded();
    }
  }, [OrgTemplateSlot]);

  const initialProjectIdsRef = useRef<Set<string> | null>(null);
  if (initialProjectIdsRef.current === null) {
    initialProjectIdsRef.current = new Set(projects.map((p) => p.id));
  }

  const createdProject = summary.createdProjectId
    ? projects.find((p) => p.id === summary.createdProjectId) ?? null
    : null;

  useEffect(() => {
    const initialIds = initialProjectIdsRef.current;
    if (!initialIds) return;
    const newlyAdded = projects.find((p) => !initialIds.has(p.id));
    if (newlyAdded && newlyAdded.id !== summary.createdProjectId) {
      onPatchSummary({
        createdProjectId: newlyAdded.id,
        createdProjectName: newlyAdded.name,
      });
      onSetStepStatus("project", "completed");
    }
  }, [onPatchSummary, onSetStepStatus, projects, summary.createdProjectId]);

  const activeProject =
    createdProject ??
    (summary.createdProjectId && summary.createdProjectName
      ? {
          id: summary.createdProjectId,
          name: summary.createdProjectName,
          engineType: "custom" as const,
        }
      : null);

  return (
    <div data-testid="onboarding-step-project" className="space-y-4 text-xs">
      {/* 可选组织模板插槽（Phase 1A 合入后可挂载，当前保持 Solo 极简默认体验） */}
      {OrgTemplateSlot ? (
        <div data-testid="onboarding-org-template-slot">
          <OrgTemplateSlot onPatchSummary={onPatchSummary} />
        </div>
      ) : (
        <div className="flex items-start gap-2.5 rounded-xl bg-[var(--gs-surface-subtle)] px-4 py-3 text-[11px] gs-text-secondary">
          <StudioIcon name="info" size="sm" tone="muted" className="mt-0.5 shrink-0" />
          <span className="leading-relaxed">
            默认以 Solo 独立创作模式开启（无需额外配置机器人或组织架构）。后续可在项目与组织设置中按需扩展协作模板。
          </span>
        </div>
      )}

      {activeProject && (
        <div
          data-testid="onboarding-created-project-card"
          className="flex items-center justify-between gap-3 rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] p-4"
        >
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[var(--gs-surface)] text-[var(--gs-text)]">
              <StudioIcon name="gamepad" size="md" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="font-semibold text-[var(--gs-text)] truncate">
                  {activeProject.name}
                </span>
                <span className="gs-badge gs-badge-neutral px-1.5 py-0.5 text-[11px]">
                  {ENGINE_TYPE_LABELS[activeProject.engineType] ?? activeProject.engineType}
                </span>
              </div>
              <div className="mt-0.5 text-[11px] gs-text-muted">
                已就绪，点击「进入工作台」后将打开该项目看板
              </div>
            </div>
          </div>
          <StudioIcon name="check-circle" size="md" tone="success" className="shrink-0" />
        </div>
      )}

      {canManageProjects ? (
        <div className="grid gap-3 sm:grid-cols-2">
          <button
            type="button"
            data-testid="onboarding-create-project-button"
            onClick={() => openCreateProjectModal("idea")}
            className="flex flex-col items-stretch overflow-hidden gap-2 rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] p-4 text-left hover:border-[var(--gs-border-strong)] transition min-w-0"
          >
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-[var(--gs-surface)] text-[var(--gs-text)]">
              <StudioIcon name="sparkles" size="md" />
            </div>
            <div className="text-xs font-semibold text-[var(--gs-text)]">
              新建游戏项目
            </div>
            <p className="text-[11px] gs-text-muted leading-relaxed">
              自选存放目录，用一句话创意开启 Web / Unity / Godot 游戏原型。
            </p>
          </button>

          <button
            type="button"
            data-testid="onboarding-import-project-button"
            onClick={() => openCreateProjectModal("import")}
            className="flex flex-col items-stretch overflow-hidden gap-2 rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] p-4 text-left hover:border-[var(--gs-border-strong)] transition min-w-0"
          >
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-[var(--gs-surface)] text-[var(--gs-text)]">
              <StudioIcon name="folder-open" size="md" />
            </div>
            <div className="text-xs font-semibold text-[var(--gs-text)]">
              导入已有项目
            </div>
            <p className="text-[11px] gs-text-muted leading-relaxed">
              选择本机现有工程目录，自动识别引擎类型并接入协作工作区。
            </p>
          </button>
        </div>
      ) : (
        <div className="rounded-xl bg-[var(--gs-surface-subtle)] p-4 text-[11px] gs-text-muted leading-relaxed">
          当前账号暂无新建项目权限，可点击「稍后创建」直接进入工作台查看已授权项目。
        </div>
      )}

      {!activeProject && (
        <div className="flex justify-end">
          <button
            type="button"
            data-testid="onboarding-skip-project-button"
            onClick={() => void onAdvance({ stepStatus: "skipped" })}
            className="gs-btn-ghost rounded-lg border border-[var(--gs-border)] px-3 py-1.5 text-[11px] font-medium"
          >
            稍后创建
          </button>
        </div>
      )}
    </div>
  );
}

import { useEffect, useMemo, useState } from "react";
import {
  DEFAULT_RUNTIME_POLICY_MODES,
  DEFAULT_WORKSPACE_POLICY_CONFIG,
  getAlwaysIncludePathsForPreset,
  normalizeWorkspacePolicyConfig,
  type AutoGroupPolicyMode,
  type DelegationPolicyMode,
  type SummaryCadenceMode,
  type TokenEconomyMode,
  type WorkspaceAlwaysIncludePreset,
  type WorkspaceLfsMode,
  type WorkspaceModeV2,
  type WorkspacePolicyConfig,
} from "@gamestudio/protocol";
import { api, type UpdateProjectRuntimeConfigPatch } from "../../../lib/api";
import { useOptionalStudio } from "../../../lib/store";
import {
  readAutomationProjectId,
  writeAutomationProjectId,
} from "../../../lib/v3/workspace-state";
import { Button } from "../../ui/Button";
import { StudioSelect } from "../../ui/StudioSelect";
import { filterAccessibleAutomationProjects } from "../../v3/settings/SettingsProjectAutomationsSection";
import { SettingsRow, SettingsSection, SettingsSwitch } from "../SettingsControls";

const DELEGATION_MODE_OPTIONS: ReadonlyArray<{
  value: DelegationPolicyMode;
  label: string;
}> = [
  { value: "smart", label: "智能判断" },
  { value: "team_first", label: "优先团队分工" },
  { value: "direct_agents", label: "默认主管直拆" },
];

const AUTO_GROUP_MODE_OPTIONS: ReadonlyArray<{
  value: AutoGroupPolicyMode;
  label: string;
}> = [
  { value: "allow_project_auto", label: "允许项目内自动拉群" },
  { value: "propose_first", label: "先征求确认" },
  { value: "manual_only", label: "仅手动建群" },
];

const SUMMARY_CADENCE_OPTIONS: ReadonlyArray<{
  value: SummaryCadenceMode;
  label: string;
}> = [
  { value: "batch_closure", label: "批次收口汇总" },
  { value: "per_ticket", label: "逐项同步" },
  { value: "on_demand", label: "按需汇总" },
];

const TOKEN_ECONOMY_OPTIONS: ReadonlyArray<{
  value: TokenEconomyMode;
  label: string;
}> = [
  { value: "balanced", label: "平衡省流" },
  { value: "ultra_lean", label: "极致省流" },
  { value: "quality_first", label: "质量优先" },
];

const WORKSPACE_DEFAULT_MODE_OPTIONS: ReadonlyArray<{
  value: WorkspaceModeV2;
  label: string;
}> = [
  { value: "adaptive_worktree", label: "自适应工作区（推荐）" },
  { value: "sparse_worktree", label: "稀疏隔离" },
  { value: "full_worktree", label: "完整工作区" },
  { value: "shared_readonly", label: "共享只读" },
];

const WORKSPACE_READONLY_MODE_OPTIONS: ReadonlyArray<{
  value: WorkspacePolicyConfig["readonlyMode"];
  label: string;
}> = [
  { value: "shared_readonly", label: "共享只读（推荐）" },
  { value: "sparse_worktree", label: "稀疏隔离" },
  { value: "full_worktree", label: "完整工作区" },
];

const WORKSPACE_LFS_MODE_OPTIONS: ReadonlyArray<{
  value: WorkspaceLfsMode;
  label: string;
}> = [
  { value: "skip", label: "跳过大文件（推荐）" },
  { value: "on_demand", label: "按需拉取" },
  { value: "full", label: "全量拉取" },
];

const WORKSPACE_PRESET_OPTIONS: ReadonlyArray<{
  value: WorkspaceAlwaysIncludePreset;
  label: string;
}> = [
  { value: "auto", label: "按项目引擎自动" },
  { value: "unity", label: "Unity 工程" },
  { value: "web", label: "Web 工程" },
  { value: "general", label: "通用工程" },
  { value: "custom", label: "自定义" },
];

export interface ProjectRuntimePolicySectionProps {
  projectId?: string | null;
  highlighted?: boolean;
  hideTokenEconomyRow?: boolean;
  onNotice?: (message: string) => void;
  onError?: (message: string) => void;
}

interface PolicyModesState {
  delegationMode: DelegationPolicyMode;
  autoGroupMode: AutoGroupPolicyMode;
  summaryCadence: SummaryCadenceMode;
  tokenEconomyMode: TokenEconomyMode;
}

const INITIAL_MODES: PolicyModesState = {
  delegationMode: DEFAULT_RUNTIME_POLICY_MODES.delegationMode,
  autoGroupMode: DEFAULT_RUNTIME_POLICY_MODES.autoGroupMode,
  summaryCadence: DEFAULT_RUNTIME_POLICY_MODES.summaryCadence,
  tokenEconomyMode: DEFAULT_RUNTIME_POLICY_MODES.tokenEconomyMode,
};

/**
 * 项目级「调度与省流策略」设置组（Item 92 Phase 3）。
 * 读写 `GET/PATCH /api/projects/:projectId/org/runtime-config`，不触碰「CLI 与模型」页。
 */
export function ProjectRuntimePolicySection({
  projectId: fixedProjectId = null,
  highlighted = false,
  hideTokenEconomyRow = false,
  onNotice,
  onError,
}: ProjectRuntimePolicySectionProps) {
  const studio = useOptionalStudio();
  const accessibleProjects = useMemo(
    () =>
      filterAccessibleAutomationProjects(
        studio?.projects ?? [],
        studio?.user,
        studio?.can,
      ),
    [studio?.can, studio?.projects, studio?.user],
  );

  const [selectedProjectId, setSelectedProjectId] = useState<string>(() => {
    if (fixedProjectId) return fixedProjectId;
    const persisted = readAutomationProjectId();
    if (persisted) return persisted;
    const current = studio?.selectedProjectId;
    return current && current !== "all" ? current : "";
  });

  const effectiveProjectId = useMemo(() => {
    if (fixedProjectId) return fixedProjectId;
    if (accessibleProjects.length === 0) return "";
    return (
      accessibleProjects.find((p) => p.id === selectedProjectId)?.id ??
      accessibleProjects.find((p) => p.id === studio?.selectedProjectId)?.id ??
      accessibleProjects[0]?.id ??
      ""
    );
  }, [accessibleProjects, fixedProjectId, selectedProjectId, studio?.selectedProjectId]);

  const [modes, setModes] = useState<PolicyModesState>(INITIAL_MODES);
  const [workspacePolicy, setWorkspacePolicy] = useState<WorkspacePolicyConfig>(
    () => normalizeWorkspacePolicyConfig(DEFAULT_WORKSPACE_POLICY_CONFIG),
  );
  const [customPathsOpen, setCustomPathsOpen] = useState(false);
  const [customPathsDraft, setCustomPathsDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const canManage = studio?.can ? studio.can("governance_manage") : true;
  const effectiveProject = useMemo(
    () => accessibleProjects.find((p) => p.id === effectiveProjectId) ?? null,
    [accessibleProjects, effectiveProjectId],
  );

  useEffect(() => {
    if (!effectiveProjectId || typeof api.getProjectRuntimeConfig !== "function") {
      return;
    }
    let active = true;
    setSaveError(null);
    void api
      .getProjectRuntimeConfig(effectiveProjectId)
      .then((res) => {
        if (!active || !res?.runtimeConfig) return;
        const cfg = res.runtimeConfig;
        setModes({
          delegationMode: cfg.delegationMode,
          autoGroupMode: cfg.autoGroupMode,
          summaryCadence: cfg.summaryCadence,
          tokenEconomyMode: cfg.tokenEconomyMode,
        });
        const nextWs = normalizeWorkspacePolicyConfig(
          cfg.workspacePolicy ?? cfg.overrides?.workspacePolicy,
        );
        setWorkspacePolicy(nextWs);
        setCustomPathsDraft(nextWs.alwaysInclude.join("\n"));
        if (nextWs.alwaysIncludePreset === "custom") {
          setCustomPathsOpen(true);
        }
      })
      .catch(() => {
        // Keep defaults quietly when optional runtime-config endpoint is unavailable
      });
    return () => {
      active = false;
    };
  }, [effectiveProjectId]);

  const handlePatch = async (patch: UpdateProjectRuntimeConfigPatch) => {
    if (!effectiveProjectId || saving) return;
    const prevModes = modes;
    const prevWs = workspacePolicy;
    const nextModes: PolicyModesState = {
      delegationMode:
        patch.delegationMode !== undefined && patch.delegationMode !== null
          ? patch.delegationMode
          : modes.delegationMode,
      autoGroupMode:
        patch.autoGroupMode !== undefined && patch.autoGroupMode !== null
          ? patch.autoGroupMode
          : modes.autoGroupMode,
      summaryCadence:
        patch.summaryCadence !== undefined && patch.summaryCadence !== null
          ? patch.summaryCadence
          : modes.summaryCadence,
      tokenEconomyMode:
        patch.tokenEconomyMode !== undefined && patch.tokenEconomyMode !== null
          ? patch.tokenEconomyMode
          : modes.tokenEconomyMode,
    };
    const nextWs =
      patch.workspacePolicy !== undefined && patch.workspacePolicy !== null
        ? normalizeWorkspacePolicyConfig(patch.workspacePolicy)
        : workspacePolicy;
    setModes(nextModes);
    setWorkspacePolicy(nextWs);
    setSaving(true);
    setSaveError(null);
    try {
      const res = await api.updateProjectRuntimeConfig(effectiveProjectId, patch);
      if (res?.runtimeConfig) {
        setModes({
          delegationMode: res.runtimeConfig.delegationMode,
          autoGroupMode: res.runtimeConfig.autoGroupMode,
          summaryCadence: res.runtimeConfig.summaryCadence,
          tokenEconomyMode: res.runtimeConfig.tokenEconomyMode,
        });
        const serverWs = res.runtimeConfig.workspacePolicy ?? res.runtimeConfig.overrides?.workspacePolicy;
        if (serverWs) {
          const normalized = normalizeWorkspacePolicyConfig(serverWs);
          setWorkspacePolicy(normalized);
          setCustomPathsDraft(normalized.alwaysInclude.join("\n"));
        }
      }
      onNotice?.(patch.workspacePolicy ? "已保存工作区策略" : "已保存调度与省流策略");
    } catch (err) {
      setModes(prevModes);
      setWorkspacePolicy(prevWs);
      const message = err instanceof Error ? err.message : "保存调度与省流策略失败";
      setSaveError(message);
      onError?.(message);
    } finally {
      setSaving(false);
    }
  };

  const handleWorkspacePolicyPatch = (partial: Partial<WorkspacePolicyConfig>) => {
    const merged: WorkspacePolicyConfig = normalizeWorkspacePolicyConfig({
      ...workspacePolicy,
      ...partial,
      gitLfs: partial.gitLfs
        ? { ...workspacePolicy.gitLfs, ...partial.gitLfs }
        : workspacePolicy.gitLfs,
    });
    void handlePatch({ workspacePolicy: merged });
  };

  const handleSaveCustomPaths = () => {
    const paths = customPathsDraft
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
      .slice(0, 64);
    handleWorkspacePolicyPatch({
      alwaysIncludePreset: "custom",
      alwaysInclude: paths,
    });
  };

  const presetPreviewPaths = useMemo(
    () =>
      getAlwaysIncludePathsForPreset(
        workspacePolicy.alwaysIncludePreset,
        effectiveProject?.engineType ?? null,
      ),
    [effectiveProject?.engineType, workspacePolicy.alwaysIncludePreset],
  );

  const disabled = !canManage || !effectiveProjectId || saving;

  return (
    <div className="space-y-4">
      <SettingsSection
        id="settings-scheduling-economy-section"
        testId="settings-scheduling-economy-card"
        title="调度与省流策略"
        highlighted={highlighted}
        right={
          !fixedProjectId && accessibleProjects.length > 1 ? (
            <StudioSelect
              ariaLabel="策略作用项目"
              testId="settings-runtime-policy-project-select"
              value={effectiveProjectId}
              onChange={(nextId) => {
                setSelectedProjectId(nextId);
                writeAutomationProjectId(nextId);
              }}
              options={accessibleProjects.map((p) => ({
                value: p.id,
                label: p.name,
              }))}
              className="w-full sm:w-[180px] max-w-full min-w-0"
            />
          ) : null
        }
      >
        <SettingsRow
          label="分工模式"
          hint="决定主管受理需求后如何选择团队成员与直拆子 Agent。"
        >
          <StudioSelect
            ariaLabel="分工模式"
            testId="settings-runtime-delegation-mode"
            value={modes.delegationMode}
            disabled={disabled}
            onChange={(val) =>
              void handlePatch({ delegationMode: val as DelegationPolicyMode })
            }
            options={DELEGATION_MODE_OPTIONS.map((opt) => ({
              value: opt.value,
              label: opt.label,
            }))}
            className="min-h-[44px] w-full sm:min-h-0 sm:w-auto sm:min-w-[168px] sm:max-w-[240px] max-w-full min-w-0"
          />
        </SettingsRow>

        <SettingsRow
          label="自动拉群"
          hint="控制项目内是否允许主管自动创建动态协作群聊。"
        >
          <StudioSelect
            ariaLabel="自动拉群"
            testId="settings-runtime-auto-group-mode"
            value={modes.autoGroupMode}
            disabled={disabled}
            onChange={(val) =>
              void handlePatch({ autoGroupMode: val as AutoGroupPolicyMode })
            }
            options={AUTO_GROUP_MODE_OPTIONS.map((opt) => ({
              value: opt.value,
              label: opt.label,
            }))}
            className="min-h-[44px] w-full sm:min-h-0 sm:w-auto sm:min-w-[168px] sm:max-w-[240px] max-w-full min-w-0"
          />
        </SettingsRow>

        <SettingsRow
          label="汇总时机"
          hint="控制子工单收口后何时唤醒主管进行结果汇总。"
        >
          <StudioSelect
            ariaLabel="汇总时机"
            testId="settings-runtime-summary-cadence"
            value={modes.summaryCadence}
            disabled={disabled}
            onChange={(val) =>
              void handlePatch({ summaryCadence: val as SummaryCadenceMode })
            }
            options={SUMMARY_CADENCE_OPTIONS.map((opt) => ({
              value: opt.value,
              label: opt.label,
            }))}
            className="min-h-[44px] w-full sm:min-h-0 sm:w-auto sm:min-w-[168px] sm:max-w-[240px] max-w-full min-w-0"
          />
        </SettingsRow>

        {!hideTokenEconomyRow ? (
          <SettingsRow
            label="Token 省流档位"
            hint="联动动态群消息上限、上下文预算、热会话池与汇总模型档位。"
          >
            <StudioSelect
              ariaLabel="Token 省流档位"
              testId="settings-runtime-token-economy-mode"
              value={modes.tokenEconomyMode}
              disabled={disabled}
              onChange={(val) =>
                void handlePatch({ tokenEconomyMode: val as TokenEconomyMode })
              }
              options={TOKEN_ECONOMY_OPTIONS.map((opt) => ({
                value: opt.value,
                label: opt.label,
              }))}
              className="min-h-[44px] w-full sm:min-h-0 sm:w-auto sm:min-w-[168px] sm:max-w-[240px] max-w-full min-w-0"
            />
          </SettingsRow>
        ) : null}

        {saveError ? (
          <div
            role="alert"
            data-testid="settings-runtime-policy-error"
            className="px-3.5 pb-2.5 text-[11px] text-[var(--destructive,var(--gs-danger))] sm:px-4 sm:pb-3"
          >
            {saveError}
          </div>
        ) : null}
      </SettingsSection>

      <SettingsSection
        id="settings-workspace-strategy-section"
        testId="settings-workspace-strategy-section"
        title="工作区策略"
      >
        <SettingsRow
          label="默认工作区模式"
          hint="大仓推荐使用自适应或稀疏隔离，大幅缩短检出耗时。"
        >
          <StudioSelect
            ariaLabel="默认工作区模式"
            testId="settings-ws-default-mode"
            value={workspacePolicy.defaultMode}
            disabled={disabled}
            onChange={(val) =>
              handleWorkspacePolicyPatch({ defaultMode: val as WorkspaceModeV2 })
            }
            options={WORKSPACE_DEFAULT_MODE_OPTIONS.map((opt) => ({
              value: opt.value,
              label: opt.label,
            }))}
            className="min-h-[44px] w-full sm:min-h-0 sm:w-auto sm:min-w-[188px] sm:max-w-[260px] max-w-full min-w-0"
          />
        </SettingsRow>

        <SettingsRow
          label="只读/调研任务模式"
          hint="只读探索直接共享主目录，零检出开销。"
        >
          <StudioSelect
            ariaLabel="只读/调研任务模式"
            testId="settings-ws-readonly-mode"
            value={workspacePolicy.readonlyMode}
            disabled={disabled}
            onChange={(val) =>
              handleWorkspacePolicyPatch({
                readonlyMode: val as WorkspacePolicyConfig["readonlyMode"],
              })
            }
            options={WORKSPACE_READONLY_MODE_OPTIONS.map((opt) => ({
              value: opt.value,
              label: opt.label,
            }))}
            className="min-h-[44px] w-full sm:min-h-0 sm:w-auto sm:min-w-[188px] sm:max-w-[260px] max-w-full min-w-0"
          />
        </SettingsRow>

        <SettingsRow
          label="缺失路径自动扩展"
          hint="执行中访问未检出目录时自动按需补齐。"
        >
          <SettingsSwitch
            testId="settings-ws-auto-expand"
            ariaLabel="缺失路径自动扩展"
            checked={workspacePolicy.autoExpand}
            disabled={disabled}
            onChange={(next) => handleWorkspacePolicyPatch({ autoExpand: next })}
          />
        </SettingsRow>

        <SettingsRow
          label="Git LFS 策略"
          hint="跳过大文件可大幅缩短检出耗时。"
        >
          <StudioSelect
            ariaLabel="Git LFS 策略"
            testId="settings-ws-lfs-mode"
            value={workspacePolicy.gitLfs.mode}
            disabled={disabled}
            onChange={(val) =>
              handleWorkspacePolicyPatch({
                gitLfs: {
                  ...workspacePolicy.gitLfs,
                  mode: val as WorkspaceLfsMode,
                },
              })
            }
            options={WORKSPACE_LFS_MODE_OPTIONS.map((opt) => ({
              value: opt.value,
              label: opt.label,
            }))}
            className="min-h-[44px] w-full sm:min-h-0 sm:w-auto sm:min-w-[188px] sm:max-w-[260px] max-w-full min-w-0"
          />
        </SettingsRow>

        <div className="min-w-0">
          <SettingsRow
            label="常驻包含路径"
            hint={
              presetPreviewPaths.length > 0
                ? `当前预设：${presetPreviewPaths.join("、")}`
                : "自定义每次隔离工作区必检出的核心路径。"
            }
          >
            <StudioSelect
              ariaLabel="常驻包含路径"
              testId="settings-ws-always-include-preset"
              value={workspacePolicy.alwaysIncludePreset}
              disabled={disabled}
              onChange={(val) => {
                const nextPreset = val as WorkspaceAlwaysIncludePreset;
                if (nextPreset === "custom") {
                  setCustomPathsOpen(true);
                  if (!customPathsDraft.trim() && presetPreviewPaths.length > 0) {
                    setCustomPathsDraft(presetPreviewPaths.join("\n"));
                  }
                }
                handleWorkspacePolicyPatch({ alwaysIncludePreset: nextPreset });
              }}
              options={WORKSPACE_PRESET_OPTIONS.map((opt) => ({
                value: opt.value,
                label: opt.label,
              }))}
              className="min-h-[44px] w-full sm:min-h-0 sm:w-auto sm:min-w-[188px] sm:max-w-[260px] max-w-full min-w-0"
            />
          </SettingsRow>

          <div className="px-3.5 pb-2.5 sm:px-4 sm:pb-3">
            <button
              type="button"
              data-testid="settings-ws-always-include-toggle"
              aria-expanded={customPathsOpen}
              onClick={() => setCustomPathsOpen((prev) => !prev)}
              className="inline-flex min-h-[44px] items-center border-0 bg-transparent p-0 text-[11px] font-medium text-[var(--muted-foreground,var(--gs-text-muted))] hover:text-[var(--foreground,var(--gs-text-strong))] sm:min-h-0"
            >
              {customPathsOpen ? "收起自定义路径" : "展开/编辑自定义路径"}
            </button>
            {customPathsOpen ? (
              <div className="mt-2 space-y-2">
                <textarea
                  data-testid="settings-ws-always-include-editor"
                  aria-label="自定义常驻包含路径"
                  rows={4}
                  disabled={disabled}
                  value={customPathsDraft}
                  onChange={(e) => setCustomPathsDraft(e.target.value)}
                  placeholder={"每行一个相对路径，例如：\nAssets/Scripts\nProjectSettings\ndocs"}
                  className="gs-input w-full resize-y rounded-[8px] px-2.5 py-2 font-mono text-[12px] leading-[18px]"
                />
                <div className="flex justify-end">
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={disabled}
                    testId="settings-ws-always-include-save"
                    className="min-h-[44px] sm:min-h-[28px]"
                    onClick={handleSaveCustomPaths}
                  >
                    保存自定义路径
                  </Button>
                </div>
              </div>
            ) : null}
          </div>
        </div>
      </SettingsSection>
    </div>
  );
}

import { useEffect, useMemo, useState } from "react";
import {
  DEFAULT_RUNTIME_POLICY_MODES,
  type AutoGroupPolicyMode,
  type DelegationPolicyMode,
  type SummaryCadenceMode,
  type TokenEconomyMode,
} from "@gamestudio/protocol";
import { api, type UpdateProjectRuntimeConfigPatch } from "../../../lib/api";
import { useOptionalStudio } from "../../../lib/store";
import {
  readAutomationProjectId,
  writeAutomationProjectId,
} from "../../../lib/v3/workspace-state";
import { StudioSelect } from "../../ui/StudioSelect";
import { filterAccessibleAutomationProjects } from "../../v3/settings/SettingsProjectAutomationsSection";
import { SettingsRow, SettingsSection } from "../SettingsControls";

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
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const canManage = studio?.can ? studio.can("governance_manage") : true;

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
    setModes(nextModes);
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
      }
      onNotice?.("已保存调度与省流策略");
    } catch (err) {
      setModes(prevModes);
      const message = err instanceof Error ? err.message : "保存调度与省流策略失败";
      setSaveError(message);
      onError?.(message);
    } finally {
      setSaving(false);
    }
  };

  const disabled = !canManage || !effectiveProjectId || saving;

  return (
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
          className="w-full sm:w-auto sm:min-w-[168px] sm:max-w-[240px] max-w-full min-w-0"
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
          className="w-full sm:w-auto sm:min-w-[168px] sm:max-w-[240px] max-w-full min-w-0"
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
          className="w-full sm:w-auto sm:min-w-[168px] sm:max-w-[240px] max-w-full min-w-0"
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
            className="w-full sm:w-auto sm:min-w-[168px] sm:max-w-[240px] max-w-full min-w-0"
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
  );
}

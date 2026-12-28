import { Suspense, lazy, useEffect, useState } from "react";
import type {
  DispatchActivityId,
  PreMergeReviewMode,
  TasteProfile,
  TasteProfileCategory,
} from "@gamestudio/protocol";
import { api, type TrustLevel } from "../../../lib/api";
import type { SettingsSectionComponentProps } from "../../../lib/settings-catalog";
import { UI_HELP_COPY } from "../../../lib/ui-help-copy";
import { Button } from "../../ui/Button";
import { StudioSelect } from "../../ui/StudioSelect";
import { SettingsProjectAutomationsSection } from "../../v3/settings/SettingsProjectAutomationsSection";
import {
  NumberOptionSelect,
  SettingsRow,
  SettingsSection,
  SettingsSwitch,
} from "../SettingsControls";
import { ProjectRuntimePolicySection } from "./ProjectRuntimePolicySection";
import { useStudioServerSettings } from "./useStudioServerSettings";

const DispatchSimulatorDialog = lazy(
  () => import("../DispatchSimulatorDialog"),
);

const WORKER_CONCURRENCY_OPTIONS = [
  { value: 1, label: "1 并发" },
  { value: 2, label: "2 并发" },
  { value: 3, label: "3 并发" },
  { value: 4, label: "4 并发" },
  { value: 5, label: "5 并发" },
  { value: 6, label: "6 并发" },
  { value: 8, label: "8 并发" },
  { value: 12, label: "12 并发" },
  { value: 16, label: "16 并发" },
];

const AUTO_HEAL_ROUND_OPTIONS = [
  { value: 0, label: "0 次（关闭）" },
  { value: 1, label: "1 次" },
  { value: 2, label: "2 次" },
  { value: 3, label: "3 次" },
  { value: 5, label: "5 次" },
  { value: 10, label: "10 次" },
];

const STALL_TIMEOUT_OPTIONS = [
  { value: 300, label: "5 分钟" },
  { value: 600, label: "10 分钟" },
  { value: 900, label: "15 分钟（推荐）" },
  { value: 1800, label: "30 分钟" },
  { value: 3600, label: "60 分钟" },
  { value: 7200, label: "2 小时" },
];

export function DispatchSettingsSection({
  highlightedAnchor,
  onNotice,
  onError,
  onAutoSaveChange,
}: SettingsSectionComponentProps) {
  const {
    canManage,
    trustLevel,
    setTrustLevel,
    maxAutoHealRounds,
    setMaxAutoHealRounds,
    maxConcurrentWorkers,
    setMaxConcurrentWorkers,
    mergeAutoL0,
    setMergeAutoL0,
    mergeStrategy,
    setMergeStrategy,
    fastPathEnabled,
    setFastPathEnabled,
    workerStallTimeoutSec,
    setWorkerStallTimeoutSec,
    evolutionMode,
    setEvolutionMode,
    modelPool,
    modelFallbackPolicy,
    setModelFallbackPolicy,
    effectiveCatalog,
    serverDraftRef,
    commitServerDraftPatch,
  } = useStudioServerSettings({ onAutoSaveChange, onNotice, onError });

  const [simulatorOpen, setSimulatorOpen] = useState(false);
  const [simulatorActivity, setSimulatorActivity] =
    useState<DispatchActivityId>("code_build");
  const [studioTasteProfile, setStudioTasteProfile] =
    useState<TasteProfile | null>(null);
  const [newTasteRule, setNewTasteRule] = useState("");
  const [newTasteCategory, setNewTasteCategory] =
    useState<TasteProfileCategory>("aesthetic");
  const [savingTasteItem, setSavingTasteItem] = useState(false);

  useEffect(() => {
    if (typeof api.getStudioTasteProfile !== "function") return;
    let active = true;
    void api
      .getStudioTasteProfile()
      .then((res) => {
        if (active && res?.profile) setStudioTasteProfile(res.profile);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  return (
    <div className="space-y-8">
      <SettingsSection
        id="settings-execution-section"
        testId="settings-execution-card"
        title="执行与容错"
        highlighted={highlightedAnchor === "settings-execution-section"}
        right={
          <Button
            variant="ghost"
            size="sm"
            leadingIcon="play"
            testId="dispatch-open-simulator-button"
            onClick={() => {
              setSimulatorActivity("code_build");
              setSimulatorOpen(true);
            }}
          >
            调度模拟器
          </Button>
        }
      >
        <SettingsRow
          label="信任模式"
          help={UI_HELP_COPY.trustMode}
          helpTestId="settings-help-trust-mode"
        >
          <StudioSelect
            ariaLabel="信任模式"
            testId="settings-trust-level"
            value={trustLevel}
            disabled={!canManage}
            onChange={(val) => {
              const next = val as TrustLevel;
              setTrustLevel(next);
              commitServerDraftPatch({ trustLevel: next });
            }}
            options={[
              { value: "confirm_every_step", label: "步步确认" },
              {
                value: "key_decisions",
                label: "关键决策询问（推荐）",
              },
              { value: "full_auto", label: "全自动" },
            ]}
            className="w-full sm:w-auto sm:min-w-[148px] sm:max-w-[240px] max-w-full min-w-0"
          />
        </SettingsRow>

        <SettingsRow
          label="快路径调度"
          help={UI_HELP_COPY.fastPath}
          helpTestId="settings-help-fast-path"
        >
          <SettingsSwitch
            testId="settings-fast-path-toggle"
            ariaLabel="快路径调度"
            checked={fastPathEnabled}
            disabled={!canManage}
            onChange={(checked) => {
              setFastPathEnabled(checked);
              commitServerDraftPatch({ fastPathEnabled: checked });
            }}
          />
        </SettingsRow>

        <SettingsRow label="最大并发">
          <NumberOptionSelect
            testId="settings-max-concurrent-workers"
            ariaLabel="最大并发 Worker 数"
            value={maxConcurrentWorkers}
            disabled={!canManage}
            options={WORKER_CONCURRENCY_OPTIONS}
            onChange={(nextVal) => {
              const next = Math.min(16, Math.max(1, nextVal));
              setMaxConcurrentWorkers(next);
              commitServerDraftPatch({ maxConcurrentWorkers: next });
            }}
            className="w-full sm:w-auto sm:min-w-[104px] max-w-full min-w-0"
          />
        </SettingsRow>

        <SettingsRow label="失败重试" help={UI_HELP_COPY.autoHeal}>
          <NumberOptionSelect
            ariaLabel="失败自动重试次数"
            value={maxAutoHealRounds}
            disabled={!canManage}
            options={AUTO_HEAL_ROUND_OPTIONS}
            onChange={(nextVal) => {
              const next = Math.min(10, Math.max(0, nextVal));
              setMaxAutoHealRounds(next);
              commitServerDraftPatch({ maxAutoHealRounds: next });
            }}
            className="w-full sm:w-auto sm:min-w-[104px] max-w-full min-w-0"
          />
        </SettingsRow>

        <SettingsRow label="卡死超时" help={UI_HELP_COPY.stallTimeout}>
          <NumberOptionSelect
            ariaLabel="Worker 卡死探活超时"
            value={workerStallTimeoutSec}
            disabled={!canManage}
            options={STALL_TIMEOUT_OPTIONS}
            onChange={(nextVal) => {
              const next = Math.max(60, nextVal || 900);
              setWorkerStallTimeoutSec(next);
              commitServerDraftPatch({ workerStallTimeoutSec: next });
            }}
            className="w-full sm:w-auto sm:min-w-[104px] max-w-full min-w-0"
          />
        </SettingsRow>
      </SettingsSection>

      <ProjectRuntimePolicySection
        highlighted={highlightedAnchor === "settings-scheduling-economy-section"}
        onNotice={onNotice}
        onError={onError}
      />

      <SettingsSection
        id="settings-collaboration-section"
        testId="settings-collaboration-card"
        title="跨 CLI 协作"
        help={UI_HELP_COPY.crossCliCollab}
        highlighted={highlightedAnchor === "settings-collaboration-section"}
      >
        <SettingsRow
          label="跨 CLI 只读会诊"
          help={UI_HELP_COPY.crossCliConsult}
        >
          <SettingsSwitch
            testId="settings-failover-consult-enabled"
            ariaLabel="跨 CLI 只读会诊"
            checked={modelFallbackPolicy.crossCliConsultEnabled}
            disabled={!canManage}
            onChange={(checked) => {
              const next = {
                ...serverDraftRef.current.modelFallbackPolicy,
                crossCliConsultEnabled: checked,
              };
              setModelFallbackPolicy(next);
              commitServerDraftPatch({ modelFallbackPolicy: next });
            }}
          />
        </SettingsRow>

        <SettingsRow
          label="阶段专家接棒"
          help={UI_HELP_COPY.crossCliDelegate}
        >
          <SettingsSwitch
            testId="settings-failover-delegate-enabled"
            ariaLabel="阶段专家接棒"
            checked={modelFallbackPolicy.crossCliDelegateEnabled}
            disabled={!canManage}
            onChange={(checked) => {
              const next = {
                ...serverDraftRef.current.modelFallbackPolicy,
                crossCliDelegateEnabled: checked,
              };
              setModelFallbackPolicy(next);
              commitServerDraftPatch({ modelFallbackPolicy: next });
            }}
          />
        </SettingsRow>

        <SettingsRow
          label="合并前异构盲审"
          help={UI_HELP_COPY.preMergeReviewMode}
        >
          <StudioSelect
            ariaLabel="合并前异构盲审"
            testId="settings-failover-pre-merge-review-mode"
            value={modelFallbackPolicy.preMergeReviewMode ?? "graded"}
            disabled={!canManage}
            onChange={(val) => {
              const nextMode: PreMergeReviewMode =
                val === "all" || val === "off" ? val : "graded";
              const next = {
                ...serverDraftRef.current.modelFallbackPolicy,
                preMergeReviewMode: nextMode,
                autoPreMergeReviewEnabled: nextMode !== "off",
              };
              setModelFallbackPolicy(next);
              commitServerDraftPatch({ modelFallbackPolicy: next });
            }}
            options={[
              { value: "graded", label: "分级智能盲审（推荐）" },
              { value: "all", label: "全量盲审" },
              { value: "off", label: "关闭" },
            ]}
            className="w-full sm:w-auto sm:min-w-[148px] sm:max-w-[240px] max-w-full min-w-0"
          />
        </SettingsRow>
      </SettingsSection>

      <SettingsSection
        id="settings-merge-section"
        testId="settings-merge-card"
        title="代码合入"
        highlighted={highlightedAnchor === "settings-merge-section"}
      >
        <SettingsRow label="合入方式" help={UI_HELP_COPY.mergeStrategy}>
          <StudioSelect
            ariaLabel="合入方式"
            testId="settings-merge-strategy"
            value={mergeStrategy}
            disabled={!canManage}
            onChange={(val) => {
              const next: "no_ff" | "squash" =
                val === "squash" ? "squash" : "no_ff";
              setMergeStrategy(next);
              commitServerDraftPatch({ mergeStrategy: next });
            }}
            options={[
              { value: "no_ff", label: "保留分支历史（推荐）" },
              { value: "squash", label: "压缩单次提交" },
            ]}
            className="w-full sm:w-auto sm:min-w-[148px] sm:max-w-[240px] max-w-full min-w-0"
          />
        </SettingsRow>

        <SettingsRow
          label="零冲突自动合入"
          help={UI_HELP_COPY.autoMerge}
          helpTestId="settings-help-auto-merge"
        >
          <SettingsSwitch
            testId="settings-merge-auto-l0"
            ariaLabel="零冲突自动合入"
            checked={mergeAutoL0}
            disabled={!canManage}
            onChange={(checked) => {
              setMergeAutoL0(checked);
              commitServerDraftPatch({ mergeAutoL0: checked });
            }}
          />
        </SettingsRow>
      </SettingsSection>

      <SettingsSection
        id="settings-evolution-section"
        testId="settings-evolution-card"
        title="系统自进化"
        highlighted={highlightedAnchor === "settings-evolution-section"}
      >
        <SettingsRow
          label="自进化策略"
          help={UI_HELP_COPY.evolutionMode}
          helpTestId="settings-help-evolution-mode"
        >
          <StudioSelect
            ariaLabel="自进化策略"
            testId="settings-evolution-mode"
            value={evolutionMode}
            disabled={!canManage}
            onChange={(val) => {
              const next = val as "off" | "approval_required" | "auto_project";
              setEvolutionMode(next);
              commitServerDraftPatch({ evolutionMode: next });
            }}
            options={[
              { value: "approval_required", label: "全部需批准（推荐）" },
              { value: "auto_project", label: "项目级自动生效" },
              { value: "off", label: "仅手动复盘" },
            ]}
            className="w-full sm:w-auto sm:min-w-[148px] sm:max-w-[240px] max-w-full min-w-0"
          />
        </SettingsRow>
      </SettingsSection>

      <SettingsSection
        id="settings-taste-profile-section"
        testId="settings-taste-profile-card"
        title="工作室品味与软偏好"
        help={UI_HELP_COPY.studioTasteProfile}
        highlighted={highlightedAnchor === "settings-taste-profile-section"}
      >
        <div className="px-4 py-3 space-y-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <StudioSelect
              ariaLabel="品味类别"
              testId="settings-taste-category-select"
              value={newTasteCategory}
              disabled={!canManage || savingTasteItem}
              onChange={(val) => setNewTasteCategory(val as TasteProfileCategory)}
              options={[
                { value: "aesthetic", label: "审美" },
                { value: "interaction", label: "交互" },
                { value: "architecture", label: "架构" },
                { value: "workflow", label: "工作流" },
                { value: "guard", label: "边界保护" },
              ]}
              className="w-28 shrink-0"
            />
            <input
              type="text"
              data-testid="settings-taste-rule-input"
              value={newTasteRule}
              disabled={!canManage || savingTasteItem}
              onChange={(e) => setNewTasteRule(e.target.value)}
              onKeyDown={async (e) => {
                if (
                  e.key === "Enter" &&
                  newTasteRule.trim() &&
                  typeof api.addStudioTasteItem === "function"
                ) {
                  e.preventDefault();
                  setSavingTasteItem(true);
                  try {
                    const res = await api.addStudioTasteItem({
                      category: newTasteCategory,
                      rule: newTasteRule.trim(),
                    });
                    setStudioTasteProfile(res.profile);
                    setNewTasteRule("");
                  } finally {
                    setSavingTasteItem(false);
                  }
                }
              }}
              placeholder="新增一条跨项目审美/工程习惯偏好（上限 15 条）…"
              className="gs-input flex-1 min-w-[200px] h-8 rounded-[7px] px-2.5 text-base sm:text-xs"
            />
            <Button
              variant="ghost"
              size="lg"
              testId="settings-taste-rule-add-btn"
              disabled={!canManage || savingTasteItem || !newTasteRule.trim()}
              onClick={async () => {
                if (
                  !newTasteRule.trim() ||
                  typeof api.addStudioTasteItem !== "function"
                ) {
                  return;
                }
                setSavingTasteItem(true);
                try {
                  const res = await api.addStudioTasteItem({
                    category: newTasteCategory,
                    rule: newTasteRule.trim(),
                  });
                  setStudioTasteProfile(res.profile);
                  setNewTasteRule("");
                } finally {
                  setSavingTasteItem(false);
                }
              }}
            >
              添加
            </Button>
          </div>

          {(studioTasteProfile?.items ?? []).length === 0 ? (
            <div className="py-5 text-center text-[12px] text-[var(--muted-foreground,var(--gs-text-muted))]">
              暂未添加工作室级品味条款；新增后将自动注入所有项目的方案探索与交付审查提示中。
            </div>
          ) : (
            <div className="gs-settings-subgroup">
              {(studioTasteProfile?.items ?? []).map((item) => (
                <div
                  key={item.id}
                  data-testid={`settings-taste-item-${item.id}`}
                  className="flex items-center justify-between gap-2 py-2 first:pt-0 last:pb-0 text-xs"
                >
                  <div className="min-w-0 flex-1 flex items-center gap-1.5">
                    <span className="shrink-0 text-[11px] font-medium text-[var(--muted-foreground,var(--gs-text-muted))]">
                      {item.category === "aesthetic"
                        ? "审美"
                        : item.category === "interaction"
                          ? "交互"
                          : item.category === "architecture"
                            ? "架构"
                            : item.category === "workflow"
                              ? "工作流"
                              : item.category === "guard"
                                ? "边界保护"
                                : item.category}
                    </span>
                    <span aria-hidden="true" className="shrink-0 text-[11px] gs-text-subtle">
                      ·
                    </span>
                    <span className="truncate text-[var(--gs-text)]">
                      {item.rule}
                    </span>
                  </div>
                  <Button
                    variant="ghost"
                    size="sm"
                    testId={`settings-taste-delete-${item.id}`}
                    disabled={!canManage || savingTasteItem}
                    onClick={async () => {
                      if (typeof api.deleteStudioTasteItem !== "function") {
                        return;
                      }
                      setSavingTasteItem(true);
                      try {
                        const res = await api.deleteStudioTasteItem(item.id);
                        setStudioTasteProfile(res.profile);
                      } finally {
                        setSavingTasteItem(false);
                      }
                    }}
                    className="hover:text-[var(--destructive,var(--gs-danger))]"
                  >
                    移除
                  </Button>
                </div>
              ))}
            </div>
          )}
        </div>
      </SettingsSection>

      <SettingsProjectAutomationsSection
        active={true}
        highlighted={highlightedAnchor === "settings-org-automations-section"}
      />

      {simulatorOpen && (
        <Suspense fallback={null}>
          <DispatchSimulatorDialog
            open={simulatorOpen}
            initialActivity={simulatorActivity}
            providers={effectiveCatalog.providers}
            models={effectiveCatalog.models}
            modelPool={modelPool}
            onClose={() => setSimulatorOpen(false)}
          />
        </Suspense>
      )}
    </div>
  );
}

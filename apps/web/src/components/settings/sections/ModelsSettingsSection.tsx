import { useEffect, useLayoutEffect, useState } from "react";
import type { SettingsSectionComponentProps } from "../../../lib/settings-catalog";
import { useStudio } from "../../../lib/store";
import { useOptionalWorkspaceV3 } from "../../../lib/v3/workspace-context";
import { Button } from "../../ui/Button";
import { IconActionButton } from "../../ui/IconActionButton";
import { CapabilityMatrixPanel } from "../CapabilityMatrixPanel";
import { GlobalDispatchPreferencesSection } from "../GlobalDispatchPreferencesSection";
import { MatrixEmptyOnboarding } from "../MatrixEmptyOnboarding";
import { ModelPickerModal } from "../ModelPickerModal";
import { useStudioServerSettings } from "./useStudioServerSettings";

export function ModelsSettingsSection({
  highlightedAnchor,
  onNotice,
  onError,
  onAutoSaveChange,
  onHeaderActionsChange,
}: SettingsSectionComponentProps) {
  const { setActiveTab, refreshRuntimeAndDispatch } = useStudio();
  const workspaceV3 = useOptionalWorkspaceV3();
  const {
    canManage,
    providers,
    modelPool,
    modelFallbackPolicy,
    setModelFallbackPolicy,
    effectiveCatalog,
    effectiveCooldowns,
    serverDraftRef,
    commitModelPoolChange,
    commitServerDraftPatch,
  } = useStudioServerSettings({
    loadModelCatalog: true,
    onAutoSaveChange,
    onNotice,
    onError,
  });

  const [modelPickerOpen, setModelPickerOpen] = useState(false);
  const [matrixSandboxOpen, setMatrixSandboxOpen] = useState(false);

  useLayoutEffect(() => {
    if (!onHeaderActionsChange) return;
    onHeaderActionsChange({
      desktop: (
        <div className="flex items-center gap-1.5">
          {modelPool.entries.length > 0 && (
            <IconActionButton
              icon="sliders"
              label="试测选模"
              active={matrixSandboxOpen}
              size="md"
              testId="settings-matrix-sandbox-toggle"
              onClick={() => setMatrixSandboxOpen((prev) => !prev)}
            />
          )}
          <Button
            variant={modelPool.entries.length === 0 ? "ghost" : "primary"}
            size="md"
            leadingIcon="plus"
            disabled={!canManage}
            testId="settings-open-model-picker"
            onClick={() => setModelPickerOpen(true)}
          >
            选择模型
          </Button>
        </div>
      ),
      mobile: (
        <div className="flex lg:hidden items-center gap-1.5">
          {modelPool.entries.length > 0 && (
            <IconActionButton
              icon="sliders"
              label="试测选模"
              active={matrixSandboxOpen}
              size="md"
              onClick={() => setMatrixSandboxOpen((prev) => !prev)}
            />
          )}
          <Button
            variant={modelPool.entries.length === 0 ? "ghost" : "primary"}
            size="md"
            leadingIcon="plus"
            disabled={!canManage}
            onClick={() => setModelPickerOpen(true)}
          >
            选择模型
          </Button>
        </div>
      ),
    });
  }, [canManage, matrixSandboxOpen, modelPool.entries.length, onHeaderActionsChange]);

  useEffect(() => {
    return () => {
      onHeaderActionsChange?.(null);
    };
  }, [onHeaderActionsChange]);

  return (
    <div className="space-y-6">
      <div
        data-testid="settings-models-stack-links"
        className="flex flex-wrap items-center gap-1.5 rounded-[10px] bg-[var(--muted-fill,var(--gs-surface-subtle))] px-3 py-2 text-[12px]"
      >
        <span className="mr-1 text-[var(--muted-foreground,var(--gs-text-muted))]">
          Agent 生产栈：
        </span>
        <Button
          variant="ghost"
          size="sm"
          leadingIcon="blocks"
          trailingIcon="arrow-up-right"
          testId="settings-models-link-capabilities"
          onClick={() =>
            workspaceV3?.setStudioTool
              ? workspaceV3.setStudioTool("capabilities")
              : setActiveTab("capabilities", { navigationMode: "peer" })
          }
        >
          通用能力库
        </Button>
        <Button
          variant="ghost"
          size="sm"
          leadingIcon="users"
          trailingIcon="arrow-up-right"
          testId="settings-models-link-templates"
          onClick={() =>
            workspaceV3?.setStudioTool
              ? workspaceV3.setStudioTool("member_templates")
              : setActiveTab("member_templates", { navigationMode: "peer" })
          }
        >
          角色模板库
        </Button>
      </div>
      {modelPool.entries.length === 0 ? (
        <MatrixEmptyOnboarding
          canManage={canManage}
          onConfirmPool={commitModelPoolChange}
        />
      ) : (
        <>
          <CapabilityMatrixPanel
            modelPool={modelPool}
            providers={providers}
            providerSummaries={effectiveCatalog.providers}
            modelFallbackPolicy={modelFallbackPolicy}
            cooldowns={effectiveCooldowns}
            poolBufferExhaustedKeys={effectiveCatalog.poolBufferExhaustedKeys ?? []}
            dailyBudgetExceeded={Boolean(effectiveCatalog.dailyBudgetExceeded)}
            canManage={canManage}
            highlighted={highlightedAnchor === "settings-capability-matrix-section"}
            sandboxOpen={matrixSandboxOpen}
            onChangeModelPool={commitModelPoolChange}
            onOpenPicker={() => setModelPickerOpen(true)}
            onEnableUpwardBorrow={() => {
              const next = {
                ...serverDraftRef.current.modelFallbackPolicy,
                allowUpwardTierBorrow: true,
              };
              setModelFallbackPolicy(next);
              commitServerDraftPatch({ modelFallbackPolicy: next });
            }}
          />

          <GlobalDispatchPreferencesSection
            modelPool={modelPool}
            modelFallbackPolicy={modelFallbackPolicy}
            providers={providers}
            canManage={canManage}
            highlighted={highlightedAnchor === "settings-global-dispatch-prefs-section"}
            onChangeModelPool={commitModelPoolChange}
            onChangeFallbackPolicy={(nextPolicy) => {
              setModelFallbackPolicy(nextPolicy);
              commitServerDraftPatch({ modelFallbackPolicy: nextPolicy });
            }}
          />
        </>
      )}

      {modelPickerOpen && (
        <ModelPickerModal
          open={modelPickerOpen}
          modelPool={modelPool}
          canManage={canManage}
          pinnedCoordinator={modelPool.pinnedCoordinator}
          onChangeModelPool={commitModelPoolChange}
          onRefreshDone={() => {
            void refreshRuntimeAndDispatch();
          }}
          onClose={() => setModelPickerOpen(false)}
        />
      )}
    </div>
  );
}

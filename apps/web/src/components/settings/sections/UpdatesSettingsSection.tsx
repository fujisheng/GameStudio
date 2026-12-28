import type { SettingsSectionComponentProps } from "../../../lib/settings-catalog";
import { useStudio } from "../../../lib/store";
import { UpdateDistributionSettingsCard } from "../../UpdateDistributionSettingsCard";

export function UpdatesSettingsSection({
  highlightedAnchor,
  onNotice,
  onError,
}: SettingsSectionComponentProps) {
  const {
    can,
    triggerServerRestart,
    triggerSelfRebuildAndRestart,
    triggerClientUiReload,
  } = useStudio();

  return (
    <UpdateDistributionSettingsCard
      canManage={can("governance_manage")}
      highlighted={highlightedAnchor === "settings-updates-section"}
      onRestartServer={triggerServerRestart}
      onSelfRebuildAndRestart={triggerSelfRebuildAndRestart}
      onReloadClientUi={triggerClientUiReload}
      onNotice={(msg) => {
        onError(null);
        onNotice(msg);
      }}
      onError={(msg) => {
        onNotice(null);
        onError(msg);
      }}
    />
  );
}

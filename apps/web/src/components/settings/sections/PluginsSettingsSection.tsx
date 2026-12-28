import { useCallback, useState } from "react";
import {
  defaultMarkdownPluginRegistry,
  extractMarkdownPluginEnabledStates,
} from "../../../lib/markdown-plugins";
import { createDefaultBuiltinPluginRecords } from "../../../lib/plugins";
import type { SettingsSectionComponentProps } from "../../../lib/settings-catalog";
import { useStudio } from "../../../lib/store";
import { PluginStoreSection } from "../../PluginStoreSection";

export function PluginsSettingsSection({
  highlightedAnchor,
}: SettingsSectionComponentProps) {
  const {
    studioPlugins: rawStudioPlugins,
    refreshStudioPlugins,
    setStudioPluginsSnapshot,
    can,
  } = useStudio();
  const [fallbackPlugins, setFallbackPlugins] = useState(() =>
    createDefaultBuiltinPluginRecords(),
  );
  const studioPlugins = rawStudioPlugins ?? fallbackPlugins;
  const handlePluginsChange = useCallback(
    (next: Parameters<NonNullable<typeof setStudioPluginsSnapshot>>[0]) => {
      (setStudioPluginsSnapshot ?? setFallbackPlugins)(next);
      defaultMarkdownPluginRegistry.syncExternalEnabledStates(
        extractMarkdownPluginEnabledStates(next),
      );
    },
    [setStudioPluginsSnapshot],
  );

  return (
    <PluginStoreSection
      highlighted={highlightedAnchor === "plugin-store"}
      plugins={studioPlugins}
      canManage={can("governance_manage")}
      onPluginsChange={handlePluginsChange}
      onRefreshPlugins={refreshStudioPlugins}
    />
  );
}

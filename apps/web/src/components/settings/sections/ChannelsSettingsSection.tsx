import { Suspense, lazy } from "react";
import type { SettingsSectionComponentProps } from "../../../lib/settings-catalog";
import { Skeleton } from "../../ui/Skeleton";
import { SettingsSection } from "../SettingsControls";

const OrgExternalChannelsPanel = lazy(() =>
  import("../../team/OrgExternalChannelsPanel").then((m) => ({
    default: m.OrgExternalChannelsPanel,
  })),
);

export function ChannelsSettingsSection({
  highlightedAnchor,
}: SettingsSectionComponentProps) {
  return (
    <div className="space-y-6">
      <SettingsSection
        id="settings-org-channels-section"
        testId="settings-org-channels-card"
        title="外部渠道与 Orca 桥接"
        bare
        highlighted={highlightedAnchor === "settings-org-channels-section"}
      >
        <div
          data-testid="settings-org-channels-embed"
          className="gs-v3-settings-embed"
        >
          <Suspense
            fallback={
              <div className="gs-settings-list p-4">
                <Skeleton variant="rect" height={72} />
              </div>
            }
          >
            <OrgExternalChannelsPanel embeddedInSettings />
          </Suspense>
        </div>
      </SettingsSection>
    </div>
  );
}

import { Suspense, lazy } from "react";
import type { SettingsSectionComponentProps } from "../../../lib/settings-catalog";
import { useStudio } from "../../../lib/store";
import { Button } from "../../ui/Button";
import { Skeleton } from "../../ui/Skeleton";
import { SettingsSection } from "../SettingsControls";

const StudioMembersPanel = lazy(() =>
  import("../../team/StudioMembersPanel").then((m) => ({
    default: m.StudioMembersPanel,
  })),
);

export function StudioMembersSettingsSection({
  highlightedAnchor,
}: SettingsSectionComponentProps) {
  const { can, setActiveTab } = useStudio();

  return (
    <div className="space-y-6">
      <SettingsSection
        id="settings-studio-members-section"
        testId="settings-studio-members-card"
        title="跨项目成员"
        bare
        highlighted={highlightedAnchor === "settings-studio-members-section"}
        right={
          can("user_manage") ? (
            <Button
              variant="ghost"
              size="sm"
              leadingIcon="shield"
              testId="settings-open-users-rbac"
              onClick={() => setActiveTab("users")}
            >
              用户与权限
            </Button>
          ) : undefined
        }
      >
        <div
          data-testid="settings-studio-members-embed"
          className="gs-v3-settings-embed"
        >
          <Suspense
            fallback={
              <div className="gs-settings-list p-4">
                <Skeleton variant="rect" height={72} />
              </div>
            }
          >
            <StudioMembersPanel embedded />
          </Suspense>
        </div>
      </SettingsSection>
    </div>
  );
}

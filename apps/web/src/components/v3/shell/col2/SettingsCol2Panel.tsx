import {
  SETTINGS_GROUPS,
  SETTINGS_SECTION_BY_ID,
  normalizeSettingsSection,
} from "../../../../lib/settings-catalog";
import { useOptionalStudio } from "../../../../lib/store";
import { StudioIcon } from "../../../icons";
import {
  ContextualMasterListShell,
  MasterListGroup,
  MasterListRow,
} from "../ContextualMasterListShell";
import type { SettingsCol2PanelProps } from "./types";

/**
 * Wave 2 T5 slot: Settings Col 2 panel (4 groups x 12 sections inside ContextualMasterListShell).
 * Col 1 stays pinned alongside this panel so users never lose workspace navigation context.
 */
export function SettingsCol2Panel({
  onCollapse,
  searchQuery,
  onSearchQueryChange,
}: SettingsCol2PanelProps) {
  const studio = useOptionalStudio();
  if (!studio) return null;

  const {
    settingsSection,
    setSettingsSection,
    clearSettingsAnchorId,
    canGoBackNavigation,
    goBackNavigation,
    setActiveTab,
  } = studio;

  const activeSection = normalizeSettingsSection(settingsSection);
  const isSearchMode = searchQuery.trim().length > 0;

  const handleBack = () => {
    onSearchQueryChange("");
    if (canGoBackNavigation && goBackNavigation) {
      goBackNavigation();
    } else {
      setActiveTab("chat");
    }
  };

  return (
    <div
      data-testid="v1-settings-sidebar"
      data-collapsed="false"
      className="flex h-full min-h-0 flex-1 flex-col overflow-hidden"
    >
      <ContextualMasterListShell
        testId="col2-settings-panel"
        title="设置"
        onCollapse={onCollapse}
        searchPlaceholder="搜索设置项、模型或快捷键..."
        searchValue={searchQuery}
        onSearchChange={onSearchQueryChange}
        searchInputTestId="settings-search-input"
        searchClearTestId="settings-search-clear"
        headerActions={[
          {
            id: "back-workspace",
            icon: "arrow-left",
            label: "返回工作区",
            testId: "settings-back-to-workspace",
            onClick: handleBack,
          },
        ]}
        filterSlot={
          <span className="text-[12px] text-[var(--muted-foreground)]">
            作用域：全局默认
          </span>
        }
      >
        <nav aria-label="设置分类" className="flex flex-col gap-2">
          {SETTINGS_GROUPS.map((group) => (
            <MasterListGroup
              key={group.id}
              label={group.id === "connections" ? `${group.label} · 低频` : group.label}
              testId={`settings-nav-group-${group.id}`}
            >
              {group.sectionIds.map((sectionId) => {
                const item = SETTINGS_SECTION_BY_ID[sectionId];
                const active = !isSearchMode && activeSection === item.id;
                return (
                  <MasterListRow
                    key={item.id}
                    testId={`settings-nav-${item.id}`}
                    active={active}
                    leading={
                      <StudioIcon
                        name={item.icon}
                        size="sm"
                        className={
                          active
                            ? "text-[var(--foreground)]"
                            : "text-[var(--muted-foreground)]"
                        }
                      />
                    }
                    title={item.label}
                    meta={item.id === "models" ? "模型池与能力矩阵" : undefined}
                    onClick={() => {
                      clearSettingsAnchorId?.();
                      onSearchQueryChange("");
                      setSettingsSection(item.id);
                    }}
                  />
                );
              })}
            </MasterListGroup>
          ))}
        </nav>
      </ContextualMasterListShell>
    </div>
  );
}

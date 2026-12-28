import { useEffect, useMemo } from "react";
import {
  SETTINGS_GROUPS,
  SETTINGS_SECTION_BY_ID,
  normalizeSettingsSection,
  preloadSettingsSection,
  searchSettingsCatalog,
} from "../../../../lib/settings-catalog";
import { useOptionalStudio } from "../../../../lib/store";
import { setPendingSettingsAnchorId } from "../../../../lib/v3/studio-col2-store";
import { useOptionalWorkspaceV3 } from "../../../../lib/v3/workspace-context";
import { StudioIcon } from "../../../icons";
import {
  ContextualMasterListShell,
  MasterListGroup,
  MasterListRow,
} from "../ContextualMasterListShell";
import type { SettingsCol2PanelProps } from "./types";

/**
 * Settings Col 2 panel (R7: 3 groups x 12 sections + live SETTINGS_SEARCH_INDEX results).
 * Col 1 stays pinned alongside this panel so users never lose workspace navigation context.
 */
export function SettingsCol2Panel({
  project,
  onCollapse,
  searchQuery,
  onSearchQueryChange,
}: SettingsCol2PanelProps) {
  const studio = useOptionalStudio();
  const v3 = useOptionalWorkspaceV3();

  const searchMatches = useMemo(
    () => searchSettingsCatalog(searchQuery),
    [searchQuery],
  );

  if (!studio) return null;

  const {
    settingsSection,
    setSettingsSection,
    clearSettingsAnchorId,
    canGoBackNavigation,
    goBackNavigation,
    setActiveTab,
    openProjectView,
  } = studio;

  const activeSection = normalizeSettingsSection(settingsSection);
  const isSearchMode = searchQuery.trim().length > 0;

  useEffect(() => {
    void preloadSettingsSection(activeSection);
  }, [activeSection]);

  const handleBack = () => {
    onSearchQueryChange("");
    if (canGoBackNavigation && goBackNavigation) {
      goBackNavigation();
    } else {
      setActiveTab("chat");
    }
  };

  const handleJumpProjectConfig = () => {
    if (!project) return;
    onSearchQueryChange("");
    if (v3?.setTeamSubView && v3?.setActiveDomain) {
      v3.setTeamSubView("project_settings");
      v3.setActiveDomain("team", { projectId: project.id });
    }
    openProjectView(project.id, "team", { navigationMode: "peer" });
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
        searchPlaceholder="搜索设置项..."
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
          <span
            data-testid="col2-settings-scope-label"
            className="truncate text-[12px] text-[var(--muted-foreground)]"
          >
            作用域：全局默认
          </span>
        }
        sortSlot={
          project ? (
            <button
              type="button"
              data-testid="col2-settings-jump-project-config"
              title={`前往「${project.name}」的团队 → 项目配置`}
              onClick={handleJumpProjectConfig}
              className="inline-flex h-[22px] shrink-0 items-center gap-0.5 rounded-[5px] border-0 bg-transparent px-1 text-[11px] font-medium text-[var(--muted-foreground)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]"
            >
              <span>项目配置</span>
              <StudioIcon name="arrow-up-right" size="xs" />
            </button>
          ) : undefined
        }
      >
        {isSearchMode ? (
          <MasterListGroup
            label="匹配设置项"
            count={searchMatches.length}
            testId="col2-settings-search-results"
          >
            {searchMatches.length === 0 ? (
              <div className="px-2.5 py-2 text-[12px] text-[var(--faint-foreground)]">
                未找到匹配设置项
              </div>
            ) : (
              searchMatches.map((entry) => (
                <MasterListRow
                  key={entry.id}
                  testId={`col2-settings-search-hit-${entry.id}`}
                  title={entry.title}
                  meta={`${entry.groupLabel} · ${entry.sectionLabel}`}
                  onClick={() => {
                    clearSettingsAnchorId?.();
                    setPendingSettingsAnchorId(entry.anchorId);
                    setSettingsSection(entry.sectionId);
                    onSearchQueryChange("");
                  }}
                />
              ))
            )}
          </MasterListGroup>
        ) : null}

        <nav aria-label="设置分类" className="flex flex-col gap-2">
          {SETTINGS_GROUPS.map((group) => (
            <MasterListGroup
              key={group.id}
              label={group.label}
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
                      void preloadSettingsSection(item.id);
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

import {
  SETTINGS_GROUPS,
  SETTINGS_SECTION_BY_ID,
  normalizeSettingsSection,
} from "../../../lib/settings-catalog";
import { useOptionalStudio } from "../../../lib/store";
import { formatBackShortcut, formatModKey } from "../../../lib/platform-shortcuts";
import { StudioIcon } from "../../icons";

export interface V1SettingsSidebarProps {
  collapsed: boolean;
  searchQuery: string;
  onSearchQueryChange: (next: string) => void;
  onExpandSidebar: () => void;
  onCollapseSidebar: () => void;
}

/**
 * Multica UI v2 设置态左侧栏（V1SettingsSidebar）：
 * - 替换工作区侧栏内容，避免与 StudioSettingsView 产生双层侧栏；
 * - 完整保留 4 组 12 分类（偏好 / 智能体 / 连接 / 工作室）与同步搜索；
 * - 「连接」组标注低频提示，支持折叠为 52px 纯图标轨。
 */
export function V1SettingsSidebar({
  collapsed,
  searchQuery,
  onSearchQueryChange,
  onExpandSidebar,
  onCollapseSidebar,
}: V1SettingsSidebarProps) {
  const studio = useOptionalStudio();
  if (!studio) return null;

  const {
    settingsSection,
    setSettingsSection,
    clearSettingsAnchorId,
    canGoBackNavigation,
    goBackNavigation,
    navigationBackTarget,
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

  if (collapsed) {
    return (
      <div
        data-testid="v1-settings-sidebar"
        data-collapsed="true"
        className="flex min-h-0 flex-1 flex-col items-center gap-1.5 px-1.5 py-2"
      >
        <button
          type="button"
          data-testid="workspace-expand-sidebar"
          aria-label="展开侧边栏"
          title={`展开侧边栏 (${formatModKey("B")})`}
          onClick={onExpandSidebar}
          className="gs-v2-rail-btn"
        >
          <StudioIcon name="panel-left-open" size="sm" />
        </button>
        <button
          type="button"
          data-testid="settings-back-to-workspace"
          aria-label="返回工作区"
          title={
            navigationBackTarget
              ? `返回 ${navigationBackTarget.label} (${formatBackShortcut()})`
              : `返回工作区 (${formatBackShortcut()})`
          }
          onClick={handleBack}
          className="gs-v2-rail-btn"
        >
          <StudioIcon name="arrow-left" size="sm" />
        </button>
        <div className="gs-v2-rail-sep" aria-hidden="true" />
        <div className="flex min-h-0 flex-1 flex-col items-center gap-1 overflow-y-auto gs-v2-sb-scroll">
          {SETTINGS_GROUPS.flatMap((group) =>
            group.sectionIds.map((sectionId) => {
              const item = SETTINGS_SECTION_BY_ID[sectionId];
              const active = !isSearchMode && activeSection === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  data-testid={`settings-nav-${item.id}`}
                  data-active={active ? "true" : "false"}
                  aria-label={item.label}
                  title={item.label}
                  onClick={() => {
                    clearSettingsAnchorId?.();
                    onSearchQueryChange("");
                    setSettingsSection(item.id);
                  }}
                  className="gs-v2-rail-btn"
                >
                  <StudioIcon name={item.icon} size="sm" />
                </button>
              );
            }),
          )}
        </div>
      </div>
    );
  }

  return (
    <div
      data-testid="v1-settings-sidebar"
      data-collapsed="false"
      className="flex min-h-0 flex-1 flex-col"
    >
      {/* Top: Back to workspace + collapse */}
      <div className="gs-v2-sb-top-bar">
        <button
          type="button"
          data-testid="settings-back-to-workspace"
          title={
            navigationBackTarget
              ? `返回 ${navigationBackTarget.label} (${formatBackShortcut()})`
              : `返回工作区 (${formatBackShortcut()})`
          }
          onClick={handleBack}
          className="gs-v2-sb-back-btn flex min-w-0 flex-1 items-center gap-1.5 rounded-[7px] px-2 text-left text-[13px] font-medium text-[var(--muted-foreground)] transition-colors hover:bg-[var(--sidebar-accent)] hover:text-[var(--foreground)]"
        >
          <StudioIcon name="chevron-left" size="xs" className="shrink-0" />
          <span className="truncate">返回工作区</span>
        </button>
        <button
          type="button"
          data-testid="sidebar-collapse-button"
          aria-label="收起侧边栏"
          title={`收起侧边栏 (${formatModKey("B")})`}
          onClick={onCollapseSidebar}
          className="gs-v2-sb-icon-btn"
        >
          <StudioIcon name="panel-left-close" size="xs" />
        </button>
      </div>

      <div className="px-4 pb-2 pt-0.5 text-[15px] font-semibold tracking-[-0.01em] text-[var(--foreground)]">
        设置
      </div>

      {/* Synced settings search */}
      <div className="px-3 pb-2">
        <div className="relative min-w-0">
          <StudioIcon
            name="search"
            size="xs"
            className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--faint-foreground)]"
          />
          <input
            type="text"
            data-testid="settings-search-input"
            aria-label="搜索设置项"
            placeholder="搜索设置..."
            value={searchQuery}
            onChange={(ev) => onSearchQueryChange(ev.target.value)}
            className="gs-v2-settings-search h-8 w-full rounded-[8px] pl-7 pr-7 text-[12px]"
          />
          {searchQuery ? (
            <button
              type="button"
              data-testid="settings-search-clear"
              aria-label="清空设置搜索"
              onClick={() => onSearchQueryChange("")}
              className="absolute right-1.5 top-1/2 inline-flex h-5 w-5 -translate-y-1/2 items-center justify-center rounded text-[var(--faint-foreground)] hover:text-[var(--foreground)]"
            >
              <StudioIcon name="close" size="xs" />
            </button>
          ) : null}
        </div>
      </div>

      {/* 4 groups, 12 sections */}
      <nav
        aria-label="设置分类"
        className="gs-v2-sb-scroll flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-3 pb-4"
      >
        {SETTINGS_GROUPS.map((group) => (
          <div
            key={group.id}
            data-testid={`settings-nav-group-${group.id}`}
            className="flex flex-col gap-0.5"
          >
            <div className="flex items-center justify-between px-2 pb-1 pt-1 text-[11px] font-medium text-[var(--faint-foreground)]">
              <span>{group.label}</span>
              {group.id === "connections" ? (
                <span className="text-[11px] font-normal opacity-80">低频</span>
              ) : null}
            </div>
            {group.sectionIds.map((sectionId) => {
              const item = SETTINGS_SECTION_BY_ID[sectionId];
              const active = !isSearchMode && activeSection === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  data-testid={`settings-nav-${item.id}`}
                  data-active={active ? "true" : "false"}
                  aria-current={active ? "page" : undefined}
                  onClick={() => {
                    clearSettingsAnchorId?.();
                    onSearchQueryChange("");
                    setSettingsSection(item.id);
                  }}
                  className="gs-v2-sb-item"
                >
                  <StudioIcon
                    name={item.icon}
                    size="sm"
                    className="gs-v2-sb-item-icon shrink-0"
                  />
                  <span className="min-w-0 flex-1 truncate">{item.label}</span>
                </button>
              );
            })}
          </div>
        ))}
      </nav>
    </div>
  );
}

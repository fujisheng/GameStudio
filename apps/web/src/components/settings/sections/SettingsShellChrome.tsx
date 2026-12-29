import { StudioIcon } from "../../icons";
import { Button } from "../../ui/Button";
import type { ReactNode } from "react";
import {
  SETTINGS_GROUPS,
  SETTINGS_SECTION_BY_ID,
  preloadSettingsSection,
  type SettingsSearchMatch,
  type SettingsSection,
} from "../../../lib/settings-catalog";

export interface MobileSettingsDetailHeaderProps {
  title: string;
  onBack: () => void;
  statusNode?: ReactNode;
}

export function MobileSettingsDetailHeader({
  title,
  onBack,
  statusNode,
}: MobileSettingsDetailHeaderProps) {
  return (
    <header
      data-testid="mobile-settings-detail-header"
      data-mobile-pushed-header="true"
      className="gs-mob-pushed-head lg:hidden"
    >
      <div className="flex min-w-0 flex-1 items-center gap-1.5">
        <button
          type="button"
          data-testid="mobile-settings-back-btn"
          aria-label="返回 我"
          onClick={onBack}
          className="inline-flex min-h-[44px] shrink-0 items-center gap-1 rounded-lg px-1.5 text-[13px] font-medium text-[var(--muted-foreground,var(--gs-text-muted))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text-strong))]"
        >
          <StudioIcon name="arrow-left" size="sm" strokeWidth={1.8} />
          <span>我</span>
        </button>
        <h1
          data-testid="mobile-settings-detail-title"
          className="truncate text-[14px] font-semibold leading-5 text-[var(--foreground,var(--gs-text-strong))]"
        >
          {title}
        </h1>
      </div>
      {statusNode}
    </header>
  );
}

export interface SettingsInlineSidebarProps {
  section: SettingsSection;
  isSearchMode: boolean;
  searchQuery: string;
  onSearchQueryChange: (next: string) => void;
  onSelectSection: (sectionId: SettingsSection) => void;
  onBackToWorkspace: () => void;
  onBackToSettingsHome?: () => void;
}

export function SettingsInlineSidebar({
  section,
  isSearchMode,
  searchQuery,
  onSearchQueryChange,
  onSelectSection,
  onBackToWorkspace,
  onBackToSettingsHome,
}: SettingsInlineSidebarProps) {
  return (
    <aside className="gs-settings-sidebar md:sticky md:top-0">
      {onBackToSettingsHome ? (
        <button
          type="button"
          data-testid="settings-mobile-back-home"
          onClick={onBackToSettingsHome}
          className="gs-btn-ghost mb-1 inline-flex min-h-[38px] items-center gap-1 self-start rounded-lg px-2 py-1 text-[12px] font-medium text-[var(--gs-text-secondary)] md:hidden"
        >
          <StudioIcon name="chevron-left" size="xs" />
          <span>返回设置首页</span>
        </button>
      ) : null}
      <div className="hidden md:flex flex-col gap-1.5 pb-1">
        <button
          type="button"
          data-testid="settings-back-to-workspace"
          onClick={onBackToWorkspace}
          className="gs-v3-settings-back inline-flex items-center gap-1 self-start rounded-md px-1.5 py-1 text-[12px] gs-text-muted hover:text-[var(--gs-text)]"
        >
          <StudioIcon name="chevron-left" size="xs" />
          <span>返回工作区</span>
        </button>
        <div className="px-1.5 text-[15px] font-semibold tracking-[-0.01em] text-[var(--gs-text-strong)]">
          设置
        </div>
      </div>
      <div className="relative min-w-0">
        <StudioIcon
          name="search"
          size="xs"
          tone="muted"
          className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2"
        />
        <input
          type="text"
          data-testid="settings-search-input"
          aria-label="搜索设置项"
          placeholder="搜索设置"
          value={searchQuery}
          onChange={(e) => onSearchQueryChange(e.target.value)}
          className="gs-input h-9 sm:h-8 w-full rounded-lg border pl-7 pr-7 text-base sm:text-xs"
        />
        {searchQuery && (
          <button
            type="button"
            data-testid="settings-search-clear"
            aria-label="清空设置搜索"
            onClick={() => onSearchQueryChange("")}
            className="gs-icon-btn absolute right-1.5 top-1/2 -translate-y-1/2 rounded-md p-1 gs-text-muted hover:text-[var(--gs-text)]"
          >
            <StudioIcon name="close" size="xs" />
          </button>
        )}
      </div>

      <nav
        aria-label="设置分类"
        className="gs-settings-nav gs-mobile-pill-rail gs-scroll-feather-x min-w-0 overflow-x-auto pb-1 md:pb-0"
      >
        {SETTINGS_GROUPS.map((group) => (
          <div
            key={group.id}
            data-testid={`settings-nav-group-${group.id}`}
            className="gs-settings-nav-group"
          >
            <div className="gs-settings-nav-group-label">{group.label}</div>
            {group.sectionIds.map((sectionId) => {
              const item = SETTINGS_SECTION_BY_ID[sectionId];
              const active = !isSearchMode && section === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  data-testid={`settings-nav-${item.id}`}
                  data-active={active ? "true" : "false"}
                  aria-current={active ? "page" : undefined}
                  onMouseEnter={() => void preloadSettingsSection(item.id)}
                  onFocus={() => void preloadSettingsSection(item.id)}
                  onClick={(e) => {
                    onSelectSection(item.id);
                    e.currentTarget.scrollIntoView?.({
                      behavior: "smooth",
                      inline: "center",
                      block: "nearest",
                    });
                  }}
                  className={`flex min-h-[36px] md:min-h-0 md:w-full min-w-0 items-center gap-2.5 rounded-full md:rounded-md border-0 px-3.5 md:px-2.5 py-2 md:py-1.5 text-left transition shrink-0 ${
                    active ? "gs-nav-item-active" : "gs-nav-item"
                  }`}
                >
                  <StudioIcon
                    name={item.icon}
                    size="md"
                    weight={active ? "bold" : "regular"}
                    tone={active ? "primary" : "muted"}
                  />
                  <span className="text-[13px] font-medium truncate">
                    {item.label}
                  </span>
                </button>
              );
            })}
          </div>
        ))}
      </nav>
    </aside>
  );
}

export interface SettingsSearchResultsProps {
  searchQuery: string;
  searchMatches: ReadonlyArray<SettingsSearchMatch>;
  onClearSearch: () => void;
  onSelectMatch: (entry: SettingsSearchMatch) => void;
}

export function SettingsSearchResults({
  searchQuery,
  searchMatches,
  onClearSearch,
  onSelectMatch,
}: SettingsSearchResultsProps) {
  return (
    <div data-testid="settings-search-results" className="gs-view-enter space-y-4">
      <div className="flex items-center justify-between gap-2 pb-2">
        <div className="space-y-0.5">
          <h1 className="text-base font-semibold tracking-[-0.015em] text-[var(--gs-text-strong)]">
            搜索「{searchQuery.trim()}」
          </h1>
          <p data-testid="settings-search-count" className="text-xs gs-text-muted">
            找到 {searchMatches.length} 项 · 匹配「{searchQuery.trim()}」的设置分区
          </p>
        </div>
      </div>

      {searchMatches.length === 0 ? (
        <div
          data-testid="settings-search-empty"
          className="gs-settings-list px-4 py-8 text-center space-y-3"
        >
          <div className="text-xs gs-text-muted">
            未找到与「{searchQuery.trim()}」匹配的设置项
          </div>
          <div className="text-[11px] gs-text-subtle">
            没有找到想要的？试试「模型」「中转」「头像」…
          </div>
          <Button variant="ghost" size="md" leadingIcon="close" onClick={onClearSearch}>
            清空搜索
          </Button>
        </div>
      ) : (
        <div className="gs-settings-list">
          {searchMatches.map((entry) => (
            <button
              key={entry.id}
              type="button"
              data-testid={`settings-search-result-${entry.id}`}
              onClick={() => onSelectMatch(entry)}
              className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition hover:bg-[var(--gs-surface-hover)]"
            >
              <div className="min-w-0 flex-1 space-y-0.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-medium text-[var(--gs-text-strong)]">
                    {entry.title}
                  </span>
                  <span className="text-[11px] gs-text-muted">
                    {entry.groupLabel} · {entry.sectionLabel} ›
                  </span>
                </div>
                <div className="text-[11px] gs-text-muted leading-snug">
                  {entry.description}
                </div>
              </div>
              <StudioIcon name="chevron-right" size="sm" tone="muted" className="shrink-0" />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

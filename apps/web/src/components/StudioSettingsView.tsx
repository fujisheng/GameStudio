import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { StudioIcon } from "./icons";
import { SystemThemeSync } from "./v3/settings/SystemThemeSync";
import "../styles/v3/settings-global-v2.css";
import { Button } from "./ui/Button";
import { useIsCompactViewport } from "./ui/Sheet";
import { Skeleton } from "./ui/Skeleton";
import {
  setPendingSettingsAnchorId,
  useStudioCol2Store,
} from "../lib/v3/studio-col2-store";
import {
  SERVER_CONFIG_SETTINGS_SECTIONS,
  SETTINGS_GROUP_BY_ID,
  SETTINGS_SECTION_BY_ID,
  getSettingsSectionComponent,
  normalizeSettingsSection,
  preloadSettingsSection,
  resolveSettingsSectionForAnchor,
  searchSettingsCatalog,
  type SettingsSection,
  type SettingsSectionAutoSaveBridge,
  type SettingsSectionHeaderActions,
} from "../lib/settings-catalog";
import { useStudio } from "../lib/store";
import { RightDockUtilityCluster } from "./right-dock";
import {
  MobileSettingsDetailHeader,
  SettingsInlineSidebar,
  SettingsSearchResults,
} from "./settings/sections/SettingsShellChrome";

export interface StudioSettingsViewProps {
  onBackToSettingsHome?: () => void;
  externalSidebarNav?: boolean;
  searchQuery?: string;
  onSearchQueryChange?: (next: string) => void;
}

export function StudioSettingsView({
  onBackToSettingsHome,
  externalSidebarNav = false,
  searchQuery: externalSearchQuery,
  onSearchQueryChange,
}: StudioSettingsViewProps = {}) {
  const {
    setActiveTab,
    studioSettings,
    settingsSection,
    setSettingsSection,
    settingsAnchorId,
    clearSettingsAnchorId,
    can,
    loadingData,
    canGoBackNavigation,
    goBackNavigation,
  } = useStudio();

  const section = normalizeSettingsSection(settingsSection);
  const setSection = setSettingsSection;

  const lastRedirectedAnchorRef = useRef<string | null>(null);
  useEffect(() => {
    if (!settingsAnchorId) {
      lastRedirectedAnchorRef.current = null;
      return;
    }
    if (lastRedirectedAnchorRef.current === settingsAnchorId) return;
    lastRedirectedAnchorRef.current = settingsAnchorId;
    const anchorSection = resolveSettingsSectionForAnchor(settingsAnchorId);
    if (anchorSection && anchorSection !== section) {
      setSection(anchorSection);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settingsAnchorId, setSection]);

  useEffect(() => {
    void preloadSettingsSection(section);
  }, [section]);

  const [internalSearchQuery, setInternalSearchQuery] = useState("");
  const searchQuery = externalSearchQuery ?? internalSearchQuery;
  const setSearchQuery = onSearchQueryChange ?? setInternalSearchQuery;
  const searchMatches = useMemo(() => searchSettingsCatalog(searchQuery), [searchQuery]);

  const [localAnchorId, setLocalAnchorId] = useState<string | null>(null);
  const [highlightedAnchor, setHighlightedAnchor] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [autoSaveState, setAutoSaveState] = useState<{
    section: SettingsSection;
    bridge: SettingsSectionAutoSaveBridge;
  } | null>(null);
  const [headerActionsState, setHeaderActionsState] = useState<{
    section: SettingsSection;
    actions: SettingsSectionHeaderActions;
  } | null>(null);

  const { pendingSettingsAnchorId } = useStudioCol2Store();

  useEffect(() => {
    if (!pendingSettingsAnchorId) return;
    setLocalAnchorId(pendingSettingsAnchorId);
    setPendingSettingsAnchorId(null);
  }, [pendingSettingsAnchorId]);

  useEffect(() => {
    const targetAnchorId = settingsAnchorId || localAnchorId;
    if (!targetAnchorId) return;

    setHighlightedAnchor(targetAnchorId);
    const scrollToTarget = () => {
      document
        .getElementById(targetAnchorId)
        ?.scrollIntoView?.({ behavior: "smooth", block: "center" });
    };
    const scrollTimer = window.setTimeout(scrollToTarget, 40);
    const lateScrollTimer = window.setTimeout(scrollToTarget, 180);
    const clearTimer = window.setTimeout(() => {
      setHighlightedAnchor(null);
      setLocalAnchorId(null);
      clearSettingsAnchorId?.();
    }, 2200);
    return () => {
      window.clearTimeout(scrollTimer);
      window.clearTimeout(lateScrollTimer);
      window.clearTimeout(clearTimer);
    };
  }, [settingsAnchorId, localAnchorId, section, clearSettingsAnchorId]);

  const handleNavigateSection = useCallback(
    (nextSection: SettingsSection, anchorId?: string | null) => {
      void preloadSettingsSection(nextSection);
      setSection(nextSection);
      if (anchorId) {
        setLocalAnchorId(anchorId);
      }
      setNotice(null);
      setError(null);
    },
    [setSection],
  );

  const handleAutoSaveChange = useCallback(
    (bridge: SettingsSectionAutoSaveBridge) => {
      setAutoSaveState({ section, bridge });
    },
    [section],
  );

  const handleHeaderActionsChange = useCallback(
    (actions: SettingsSectionHeaderActions | null) => {
      if (!actions) {
        setHeaderActionsState((prev) => (prev?.section === section ? null : prev));
        return;
      }
      setHeaderActionsState({ section, actions });
    },
    [section],
  );

  const canManage = can("governance_manage");
  const isMobileCompact = useIsCompactViewport();
  const activeSectionMeta = SETTINGS_SECTION_BY_ID[section];
  const activeGroupMeta = SETTINGS_GROUP_BY_ID[activeSectionMeta.groupId];
  const isSearchMode = searchQuery.trim().length > 0;
  const serverAutoSave =
    autoSaveState?.section === section
      ? autoSaveState.bridge
      : { status: "idle" as const, error: null, retry: undefined };
  const headerActions =
    headerActionsState?.section === section ? headerActionsState.actions : null;
  const ActiveSectionComponent = getSettingsSectionComponent(section);

  const renderAutoSaveStatus = () => {
    if (!canManage || serverAutoSave.status === "idle") return null;
    return (
      <span
        data-testid="settings-autosave-status"
        aria-live="polite"
        className="inline-flex items-center gap-1.5 text-[11px] shrink-0"
      >
        {serverAutoSave.status === "saving" && (
          <span className="inline-flex items-center gap-1 gs-text-muted">
            <StudioIcon name="loader" size="xs" spin />
            <span>保存中…</span>
          </span>
        )}
        {serverAutoSave.status === "saved" && (
          <span className="inline-flex items-center gap-1 gs-text-muted">
            <StudioIcon name="check" size="xs" />
            <span>已自动保存</span>
          </span>
        )}
        {serverAutoSave.status === "error" && (
          <span className="inline-flex items-center gap-2 text-[var(--gs-danger)]">
            <span>保存失败：{serverAutoSave.error}</span>
            <Button
              variant="ghost"
              size="sm"
              testId="settings-autosave-retry-button"
              onClick={() => serverAutoSave.retry?.()}
            >
              重试
            </Button>
          </span>
        )}
      </span>
    );
  };

  const renderHeaderRight = (showAutoSave: boolean) => (
    <div className="flex shrink-0 items-center gap-1.5">
      {showAutoSave &&
        (section === "general" || SERVER_CONFIG_SETTINGS_SECTIONS.has(section)) &&
        renderAutoSaveStatus()}
      {showAutoSave && headerActions?.desktop}
      <div className="hidden lg:inline-flex items-center">
        <RightDockUtilityCluster showDivider />
      </div>
    </div>
  );

  const loadingSkeleton = (testId: string, ariaLabel: string) => (
    <div
      data-testid={testId}
      aria-busy="true"
      aria-label={ariaLabel}
      className="gs-settings-list space-y-3 px-4 py-4"
    >
      <Skeleton width="38%" />
      <Skeleton variant="rect" height={44} />
      <Skeleton width="62%" />
      <Skeleton variant="rect" height={44} />
    </div>
  );

  return (
    <div
      data-testid="studio-settings-view"
      data-v3-settings="true"
      className={`gs-settings-shell gs-v3-settings w-full min-w-0 ${
        externalSidebarNav || isMobileCompact
          ? "flex flex-1 min-h-0 flex-col overflow-hidden"
          : "mx-auto max-w-[1040px]"
      }`}
    >
      <SystemThemeSync />
      {isMobileCompact ? (
        <MobileSettingsDetailHeader
          title={isSearchMode ? "搜索结果" : activeSectionMeta.label}
          onBack={() => {
            if (onBackToSettingsHome) {
              onBackToSettingsHome();
            } else if (canGoBackNavigation && goBackNavigation) {
              goBackNavigation();
            } else {
              setActiveTab("chat");
            }
          }}
          statusNode={
            section === "general" || SERVER_CONFIG_SETTINGS_SECTIONS.has(section)
              ? renderAutoSaveStatus()
              : null
          }
        />
      ) : null}
      {externalSidebarNav ? (
        <header
          data-testid="settings-section-header"
          data-v2-page-header="true"
          data-v3-title-row="true"
          className="gs-v2-page-header hidden lg:flex h-[48px] w-full shrink-0 items-center justify-between px-6 border-b border-[var(--border,var(--gs-border))] bg-[var(--page-canvas,var(--gs-surface))]"
        >
          <div className="flex min-w-0 items-center gap-2">
            <span className="truncate text-[13px] font-normal text-[var(--muted-foreground,var(--gs-text-muted))]">
              {isSearchMode ? "设置" : activeGroupMeta.label}
            </span>
            <span aria-hidden="true" className="shrink-0 text-[var(--faint-foreground,var(--gs-text-subtle))]">
              /
            </span>
            <h1
              data-testid="settings-section-title"
              className="truncate text-[14px] font-semibold text-[var(--foreground,var(--gs-text-strong))]"
            >
              {isSearchMode ? "搜索结果" : activeSectionMeta.label}
            </h1>
          </div>
          {renderHeaderRight(!isSearchMode)}
        </header>
      ) : null}
      <div
        className={
          externalSidebarNav || isMobileCompact
            ? "relative flex flex-1 min-h-0 flex-col overflow-hidden"
            : "contents"
        }
      >
        <div
          data-testid={externalSidebarNav ? "settings-scroll-container" : undefined}
          className={
            externalSidebarNav
              ? "relative flex-1 min-h-0 overflow-y-auto overflow-x-hidden overscroll-contain gs-scroll-pane px-6 pt-6 pb-10"
              : isMobileCompact
                ? "relative flex-1 min-h-0 overflow-y-auto overflow-x-hidden overscroll-contain px-4 pt-3 pb-[max(24px,env(safe-area-inset-bottom,0px))]"
                : ""
          }
        >
          <div className={`gs-settings-layout ${externalSidebarNav ? "mx-auto w-full max-w-[840px]" : ""}`}>
            {!externalSidebarNav && !isMobileCompact ? (
              <SettingsInlineSidebar
                section={section}
                isSearchMode={isSearchMode}
                searchQuery={searchQuery}
                onSearchQueryChange={setSearchQuery}
                onBackToSettingsHome={onBackToSettingsHome}
                onBackToWorkspace={() => {
                  if (canGoBackNavigation && goBackNavigation) {
                    goBackNavigation();
                  } else {
                    setActiveTab("chat");
                  }
                }}
                onSelectSection={(sectionId) => {
                  clearSettingsAnchorId?.();
                  setSearchQuery("");
                  handleNavigateSection(sectionId);
                }}
              />
            ) : null}

            <div className="gs-settings-content-container flex-1 min-w-0 w-full space-y-6 pb-10">
              {notice && (
                <div className="gs-callout gs-callout-neutral flex items-center gap-2 rounded-xl px-3.5 py-2 text-xs">
                  <StudioIcon name="check-circle" size="sm" tone="secondary" />
                  <span className="gs-text-strong font-medium">{notice}</span>
                </div>
              )}

              {error && (
                <div className="gs-callout gs-callout-danger rounded-xl px-3.5 py-2 text-xs">
                  {error}
                </div>
              )}

              {canManage && serverAutoSave.status === "error" && (
                <div
                  data-testid="settings-save-error-banner"
                  role="alert"
                  className="gs-v3-settings-banner flex flex-wrap items-center justify-between gap-2 rounded-lg px-3.5 py-2 text-xs"
                >
                  <span className="inline-flex min-w-0 items-center gap-2">
                    <span aria-hidden="true" className="gs-v3-settings-banner-dot" />
                    <span className="text-[var(--gs-text)]">
                      保存失败：{serverAutoSave.error}。你的修改已保留在本地。
                    </span>
                  </span>
                  <Button
                    variant="ghost"
                    size="sm"
                    testId="settings-save-error-retry"
                    onClick={() => serverAutoSave.retry?.()}
                  >
                    重试保存
                  </Button>
                </div>
              )}

              {isSearchMode ? (
                <SettingsSearchResults
                  searchQuery={searchQuery}
                  searchMatches={searchMatches}
                  onClearSearch={() => setSearchQuery("")}
                  onSelectMatch={(entry) => {
                    clearSettingsAnchorId?.();
                    handleNavigateSection(entry.sectionId, entry.anchorId);
                    setSearchQuery("");
                  }}
                />
              ) : (
                <div key={section} className="gs-view-enter space-y-6">
                  {!externalSidebarNav ? (
                    <header
                      data-testid="settings-section-header"
                      data-v3-title-row="true"
                      className="gs-v2-page-header sticky top-0 z-20 hidden lg:flex h-[48px] px-4 mb-4 bg-[var(--page-canvas,var(--gs-surface))]"
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        <span className="truncate text-[13px] font-normal text-[var(--muted-foreground,var(--gs-text-muted))]">
                          {activeGroupMeta.label}
                        </span>
                        <span aria-hidden="true" className="shrink-0 text-[var(--faint-foreground,var(--gs-text-subtle))]">
                          /
                        </span>
                        <h1
                          data-testid="settings-section-title"
                          className="truncate text-[14px] font-semibold text-[var(--foreground,var(--gs-text-strong))]"
                        >
                          {activeSectionMeta.label}
                        </h1>
                      </div>
                      {renderHeaderRight(true)}
                    </header>
                  ) : null}
                  <div className="flex flex-wrap items-center justify-between gap-2 gs-v3-settings-desc-divider">
                    <p className="text-[13px] leading-[18px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                      {activeSectionMeta.description}
                    </p>
                    {headerActions?.mobile}
                  </div>

                  {loadingData &&
                    !studioSettings &&
                    SERVER_CONFIG_SETTINGS_SECTIONS.has(section) &&
                    loadingSkeleton("settings-loading-skeleton", "设置加载中")}

                  <Suspense
                    fallback={loadingSkeleton(
                      "settings-section-lazy-fallback",
                      "设置分区加载中",
                    )}
                  >
                    <ActiveSectionComponent
                      highlightedAnchor={highlightedAnchor}
                      onNotice={setNotice}
                      onError={setError}
                      onNavigateSection={handleNavigateSection}
                      onAutoSaveChange={handleAutoSaveChange}
                      onHeaderActionsChange={handleHeaderActionsChange}
                    />
                  </Suspense>
                </div>
              )}
            </div>
          </div>
        </div>
        {externalSidebarNav ? (
          <div
            aria-hidden="true"
            data-testid="settings-bottom-scroll-fade"
            className="gs-settings-bottom-fade pointer-events-none absolute left-0 right-3 bottom-0 z-10 h-6"
          />
        ) : null}
      </div>
    </div>
  );
}

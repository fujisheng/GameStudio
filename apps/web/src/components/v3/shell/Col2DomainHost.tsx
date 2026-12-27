import {
  Suspense,
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import {
  DEFAULT_COL2_WIDTH,
  MIN_COL2_WIDTH,
  useOptionalStudio,
} from "../../../lib/store";
import { lazyWithRetry } from "../../../lib/lazy-with-retry";
import {
  deriveActiveDomain,
  useOptionalWorkspaceV3,
  type ActiveDomainV5,
} from "../../../lib/v3/workspace-context";
import { formatCol2ToggleShortcut } from "../../../lib/platform-shortcuts";
import { IconActionButton } from "../../ui/IconActionButton";
import { PanelResizeHandle } from "../../ui/PanelResizeHandle";

const LazyInboxCol2Panel = lazyWithRetry(() =>
  import("./col2/InboxCol2Panel").then((m) => ({ default: m.InboxCol2Panel })),
);
const LazyChatCol2Panel = lazyWithRetry(() =>
  import("./col2/ChatCol2Panel").then((m) => ({ default: m.ChatCol2Panel })),
);
const LazyWorkCol2Panel = lazyWithRetry(() =>
  import("./col2/WorkCol2Panel").then((m) => ({ default: m.WorkCol2Panel })),
);
const LazyDocsCol2Panel = lazyWithRetry(() =>
  import("./col2/DocsCol2Panel").then((m) => ({ default: m.DocsCol2Panel })),
);
const LazyTeamCol2Panel = lazyWithRetry(() =>
  import("./col2/TeamCol2Panel").then((m) => ({ default: m.TeamCol2Panel })),
);
const LazyPreviewCol2Panel = lazyWithRetry(() =>
  import("./col2/PreviewCol2Panel").then((m) => ({
    default: m.PreviewCol2Panel,
  })),
);
const LazyStudioCenterCol2Panel = lazyWithRetry(() =>
  import("./col2/StudioCenterCol2Panel").then((m) => ({
    default: m.StudioCenterCol2Panel,
  })),
);
const LazySettingsCol2Panel = lazyWithRetry(() =>
  import("./col2/SettingsCol2Panel").then((m) => ({
    default: m.SettingsCol2Panel,
  })),
);

interface Col2RestoreClaimContextValue {
  hasInlineRestore: boolean;
  registerInline: () => () => void;
}

const Col2RestoreClaimContext = createContext<Col2RestoreClaimContextValue | null>(
  null,
);

export function Col2RestoreSlotProvider({ children }: { children: ReactNode }) {
  const [inlineCount, setInlineCount] = useState(0);
  const registerInline = useCallback(() => {
    setInlineCount((c) => c + 1);
    return () => {
      setInlineCount((c) => Math.max(0, c - 1));
    };
  }, []);

  const value = useMemo<Col2RestoreClaimContextValue>(
    () => ({ hasInlineRestore: inlineCount > 0, registerInline }),
    [inlineCount, registerInline],
  );

  return (
    <Col2RestoreClaimContext.Provider value={value}>
      {children}
    </Col2RestoreClaimContext.Provider>
  );
}

export function Col2RestoreFallbackMarker({
  children,
  className = "",
}: {
  children: ReactNode;
  className?: string;
}) {
  const claimCtx = useContext(Col2RestoreClaimContext);
  const studio = useOptionalStudio();
  const col2Open = studio?.col2Open ?? true;
  const fallbackActive = !col2Open && !claimCtx?.hasInlineRestore;
  return (
    <div
      data-col2-restore-fallback={fallbackActive ? "true" : "false"}
      className={className}
    >
      {children}
    </div>
  );
}

export interface Col2RestoreTriggerProps {
  slotMode?: "inline" | "shell-fallback";
  className?: string;
}

/**
 * Displays the [◧] restore trigger at the far left of Col 3 header whenever Col 2 is collapsed.
 * Coordinates inline PageHeader/WorkspaceOutlet instances with AppShell's shell-fallback slot.
 */
export function Col2RestoreTrigger({
  slotMode = "inline",
  className = "",
}: Col2RestoreTriggerProps) {
  const claimCtx = useContext(Col2RestoreClaimContext);
  const studio = useOptionalStudio();
  const col2Open = studio?.col2Open ?? true;

  useLayoutEffect(() => {
    if (slotMode !== "inline" || !claimCtx || col2Open) return;
    return claimCtx.registerInline();
  }, [claimCtx, col2Open, slotMode]);

  if (col2Open) return null;
  if (slotMode === "shell-fallback" && claimCtx?.hasInlineRestore) return null;

  return (
    <span
      className={`inline-flex shrink-0 items-center gap-1.5 ${className}`.trim()}
    >
      <IconActionButton
        icon="panel-left-open"
        label="展开列表栏"
        tooltip="展开列表栏"
        shortcut={formatCol2ToggleShortcut()}
        testId="col3-restore-col2-btn"
        tooltipPlacement="bottom"
        onClick={() => studio?.setCol2Open(true)}
      />
      <span aria-hidden="true" className="gs-header-utility-divider" />
    </span>
  );
}

export interface Col2DomainHostProps {
  settingsSearchQuery: string;
  onSettingsSearchQueryChange: (next: string) => void;
  onOpenCreateGroup?: () => void;
  onOpenAddMember?: (projectId: string) => void;
  pendingProposalsCount?: number;
  onResizeStart?: () => void;
  onResizeEnd?: () => void;
  isResizing?: boolean;
}

/**
 * 3+1 Col 2 Unified Contextual Master List Host (260px default, 220..320px resize, collapsible to 0px).
 * Switches cleanly across the 8 disjoint Wave 2 slot components under ./col2/.
 */
export function Col2DomainHost({
  settingsSearchQuery,
  onSettingsSearchQueryChange,
  onOpenCreateGroup,
  onOpenAddMember,
  pendingProposalsCount = 0,
  onResizeStart,
  onResizeEnd,
  isResizing = false,
}: Col2DomainHostProps) {
  const studio = useOptionalStudio();
  const v3 = useOptionalWorkspaceV3();

  if (!studio || !studio.col2Open) {
    return null;
  }

  const projects = studio.projects ?? [];
  const selectedProjectId = studio.selectedProjectId ?? "all";
  const project =
    selectedProjectId !== "all"
      ? projects.find((p) => p.id === selectedProjectId) ?? projects[0] ?? null
      : projects[0] ?? null;
  const projectId = project?.id ?? null;

  const activeDomain: ActiveDomainV5 =
    v3?.activeDomain ??
    deriveActiveDomain(studio.activeTab, studio.projectViewMode);

  const handleCollapse = () => studio.setCol2Open(false);
  const commonProps = { projectId, project, onCollapse: handleCollapse };

  const renderPanel = () => {
    switch (activeDomain) {
      case "inbox":
        return <LazyInboxCol2Panel {...commonProps} />;
      case "comm":
        return (
          <LazyChatCol2Panel
            {...commonProps}
            onOpenCreateGroup={onOpenCreateGroup}
          />
        );
      case "work":
      case "tasks":
      case "board":
        return <LazyWorkCol2Panel {...commonProps} />;
      case "docs":
        return <LazyDocsCol2Panel {...commonProps} />;
      case "team":
        return (
          <LazyTeamCol2Panel
            {...commonProps}
            onOpenAddMember={onOpenAddMember}
            pendingProposalsCount={pendingProposalsCount}
          />
        );
      case "preview":
        return <LazyPreviewCol2Panel {...commonProps} />;
      case "studio":
        return (
          <LazyStudioCenterCol2Panel
            {...commonProps}
            onCreateProject={() => studio.openCreateProjectModal("idea")}
          />
        );
      case "settings":
        return (
          <LazySettingsCol2Panel
            {...commonProps}
            searchQuery={settingsSearchQuery}
            onSearchQueryChange={onSettingsSearchQueryChange}
          />
        );
    }
  };

  return (
    <section
      data-testid="col2-domain-host"
      data-v5-col2="true"
      data-3plus1-col="2"
      data-domain={activeDomain}
      data-resizing={isResizing ? "true" : "false"}
      aria-label="上下文列表栏"
      style={{ "--gs-v5-col2-w": `${studio.effectiveCol2Width}px` } as CSSProperties}
      className="gs-v5-col2 relative flex h-full shrink-0 flex-col min-h-0 overflow-hidden"
    >
      <Suspense fallback={<div className="flex flex-1 min-h-0" aria-busy="true" />}>
        {renderPanel()}
      </Suspense>
      <PanelResizeHandle
        side="left"
        testId="left-sidebar-resize-handle"
        ariaLabel="调整列表栏宽度"
        width={studio.effectiveCol2Width}
        minWidth={MIN_COL2_WIDTH}
        maxWidth={studio.col2MaxAllowed}
        defaultWidth={DEFAULT_COL2_WIDTH}
        onWidthChange={studio.setCol2Width}
        onReset={studio.resetCol2Width}
        onResizeStart={onResizeStart}
        onResizeEnd={onResizeEnd}
      />
    </section>
  );
}

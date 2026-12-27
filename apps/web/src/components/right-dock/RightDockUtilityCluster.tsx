import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { formatRightDockShortcut } from "../../lib/platform-shortcuts";
import { useOptionalStudio } from "../../lib/store";
import { IconActionButton } from "../ui/IconActionButton";

interface HeaderUtilityClusterClaimContextValue {
  hasInlineCluster: boolean;
  registerInline: () => () => void;
}

const HeaderUtilityClusterClaimContext =
  createContext<HeaderUtilityClusterClaimContextValue | null>(null);

/**
 * Coordinates inline `PageHeader` `<RightDockUtilityCluster />` instances with
 * `AppShell`'s fallback slot so every desktop page displays at most one toggle
 * at the top-right without duplicates.
 */
export function HeaderUtilityClusterProvider({
  children,
}: {
  children: ReactNode;
}) {
  const [inlineCount, setInlineCount] = useState(0);
  const registerInline = useCallback(() => {
    setInlineCount((c) => c + 1);
    return () => {
      setInlineCount((c) => Math.max(0, c - 1));
    };
  }, []);

  const value = useMemo<HeaderUtilityClusterClaimContextValue>(
    () => ({
      hasInlineCluster: inlineCount > 0,
      registerInline,
    }),
    [inlineCount, registerInline],
  );

  return (
    <HeaderUtilityClusterClaimContext.Provider value={value}>
      {children}
    </HeaderUtilityClusterClaimContext.Provider>
  );
}

export interface RightDockUtilityClusterProps {
  /** Render the 14px hairline divider before the toggle button (default true). */
  showDivider?: boolean;
  /**
   * - `"inline"` (default): placed inside a 48px `PageHeader`; claims the header slot.
   * - `"shell-fallback"`: mounted by `AppShell` and auto-hidden whenever an inline slot exists.
   */
  slotMode?: "inline" | "shell-fallback";
  className?: string;
}

/**
 * Scheme A collapsed-state single toggle entry:
 * - When RightDock is collapsed (`rightDockOpen=false`), renders ONLY 1 `[◫]` button
 *   (`header-tool-dock-toggle`, platform-aware `⌘.` / `Ctrl+.`). Shows a subtle 5px
 *   neutral dot (zero numeric badge) when tabs are suspended in background.
 * - When RightDock is expanded (`rightDockOpen=true`), hides completely so the
 *   auxiliary panel header's own collapse button is the sole collapse control.
 */
export function RightDockUtilityCluster({
  showDivider = true,
  slotMode = "inline",
  className = "",
}: RightDockUtilityClusterProps) {
  const claimCtx = useContext(HeaderUtilityClusterClaimContext);
  const studio = useOptionalStudio();

  useLayoutEffect(() => {
    if (slotMode !== "inline" || !claimCtx) return;
    return claimCtx.registerInline();
  }, [claimCtx, slotMode]);

  if (slotMode === "shell-fallback" && claimCtx?.hasInlineCluster) {
    return null;
  }

  const rightDockOpen = studio?.rightDockOpen ?? false;
  if (rightDockOpen) {
    return null;
  }

  const rightDockTabs = studio?.rightDockTabs ?? [];
  const hasTabs = rightDockTabs.length > 0;

  return (
    <div
      data-testid="right-dock-utility-cluster"
      data-slot-mode={slotMode}
      className={`hidden lg:inline-flex shrink-0 items-center ${className}`.trim()}
    >
      {showDivider ? (
        <span aria-hidden="true" className="gs-header-utility-divider mx-1" />
      ) : null}
      <IconActionButton
        icon="panel-right-open"
        label="打开辅助面板"
        tooltip="打开辅助面板"
        shortcut={formatRightDockShortcut()}
        testId="header-tool-dock-toggle"
        dotTone={hasTabs ? "neutral" : null}
        dotSize={5}
        dotTestId="header-tool-dock-suspended-dot"
        data-has-tabs={hasTabs ? "true" : "false"}
        data-dock-tabs-count={String(rightDockTabs.length)}
        onClick={() => studio?.openRightDock()}
      />
    </div>
  );
}

import { useMemo } from "react";
import { BUILTIN_BROWSER_PLUGIN_ID } from "@gamestudio/protocol";
import {
  defaultStudioToolPluginRegistry,
  usePluginUtilityBadges,
  useStudioToolPlugins,
} from "../../lib/plugins";
import type { OpenRightDockPaneInput, RightDockTab } from "../../lib/right-dock";
import { useOptionalStudio } from "../../lib/store";
import { IconActionButton, type IconActionDotTone } from "../ui/IconActionButton";
import { resolveIndependentRightDockTools } from "./independentTools";

export interface RightDockToolRailProps {
  tabs: ReadonlyArray<RightDockTab>;
  activeTab: RightDockTab | null;
  projectId: string | null;
  projectName?: string | null;
  onOpenPane: (input: OpenRightDockPaneInput) => void;
  onActivateTab: (tabId: string) => void;
}

/**
 * Scheme A attached 36px vertical rail positioned BELOW the 48px RightDock header.
 * Exclusively exposes Class A standalone tools (never Class B context viewers).
 * Collapses/expands with the RightDock drawer — never permanently pinned to viewport edge.
 */
export function RightDockToolRail({
  tabs,
  activeTab,
  projectId,
  projectName,
  onOpenPane,
  onActivateTab,
}: RightDockToolRailProps) {
  const studio = useOptionalStudio();
  const registeredPlugins = useStudioToolPlugins(defaultStudioToolPluginRegistry);
  const utilityBadges = usePluginUtilityBadges();

  const tools = useMemo(
    () =>
      resolveIndependentRightDockTools(
        studio?.studioPlugins,
        registeredPlugins,
      ),
    [studio?.studioPlugins, registeredPlugins],
  );

  const browserBadge = utilityBadges[BUILTIN_BROWSER_PLUGIN_ID];

  return (
    <div
      data-testid="right-dock-tool-rail"
      role="toolbar"
      aria-orientation="vertical"
      aria-label="快捷工具"
      className="gs-v4-dock-tool-rail gs-hairline-l flex w-[36px] shrink-0 flex-col items-center gap-1.5 bg-[var(--page-canvas,var(--gs-surface))] py-2"
    >
      {tools.map((tool) => {
        const existingTab = tabs.find((tab) => tab.kind === tool.kind);
        const isActive = activeTab?.kind === tool.kind;
        let dotTone: IconActionDotTone | null = null;
        let dotPulse = false;

        if (tool.kind === "browser") {
          if (browserBadge && browserBadge.count > 0) {
            dotTone = "warning";
            dotPulse = true;
          } else if (existingTab && !isActive) {
            dotTone = "success";
          }
        } else if (
          (tool.kind === "game_preview" || tool.kind === "connectors") &&
          existingTab &&
          !isActive
        ) {
          dotTone = "success";
        } else if (tool.pluginId) {
          const badge = utilityBadges[tool.pluginId];
          if (badge && badge.count > 0) {
            dotTone = "warning";
            dotPulse = true;
          } else if (existingTab && !isActive) {
            dotTone = "success";
          }
        }

        const shortcut = tool.shortcut?.();

        return (
          <IconActionButton
            key={tool.id}
            icon={tool.icon}
            label={tool.label}
            tooltip={tool.label}
            shortcut={shortcut}
            tooltipPlacement="left"
            size="md"
            testId={tool.railTestId}
            data-tool-kind={tool.kind}
            active={isActive}
            dotTone={dotTone}
            dotSize={5}
            dotPulse={dotPulse}
            onClick={() => {
              if (existingTab) {
                onActivateTab(existingTab.id);
              } else {
                onOpenPane(tool.buildInput(projectId, projectName));
              }
            }}
          />
        );
      })}
    </div>
  );
}

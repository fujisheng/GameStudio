import { createContext, useContext } from "react";
import type { OpenRightDockPaneInput } from "./types";
import type { PluginLinkSurface } from "../plugins/types";

export interface RightDockActionsContextValue {
  openRightDockPane: <TPayload = Record<string, unknown>>(
    input: OpenRightDockPaneInput<TPayload>,
  ) => string;
  activateRightDockTab: (tabId: string) => void;
  closeRightDockTab: (tabId: string) => void;
  closeRightDock: () => void;
  canHandleExternalLink?: (url: string, surface?: PluginLinkSurface) => boolean;
  openExternalLink?: (url: string, surface?: PluginLinkSurface) => boolean;
}

/**
 * Lightweight standalone context for right-dock actions.
 * Markdown, media, and composer components read from this context instead of
 * `useStudio()` so isolated tests with partial store mocks stay decoupled.
 */
export const RightDockActionsContext =
  createContext<RightDockActionsContextValue | null>(null);

export function useOptionalRightDockActions(): RightDockActionsContextValue | null {
  return useContext(RightDockActionsContext);
}

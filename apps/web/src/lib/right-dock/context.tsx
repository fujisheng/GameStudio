import { createContext, useContext } from "react";
import type { OpenRightDockPaneInput } from "./types";

export interface RightDockActionsContextValue {
  openRightDockPane: <TPayload = Record<string, unknown>>(
    input: OpenRightDockPaneInput<TPayload>,
  ) => string;
  activateRightDockTab: (tabId: string) => void;
  closeRightDockTab: (tabId: string) => void;
  closeRightDock: () => void;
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

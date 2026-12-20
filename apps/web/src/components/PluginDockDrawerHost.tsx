import { ensureBuiltinRightDockPanesRegistered } from "./right-dock";

ensureBuiltinRightDockPanesRegistered();

/**
 * Legacy compatibility export.
 * All plugin right-dock panels now render as tabs inside `RightDockHost`.
 */
export function PluginDockDrawerHost() {
  return null;
}

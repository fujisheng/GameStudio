import {
  ensureBuiltinRightDockPanesRegistered,
  RightDockHost,
} from "./right-dock";

ensureBuiltinRightDockPanesRegistered();

/** Thin compatibility wrapper routing to the extensible multi-tab RightDockHost. */
export function ExecutionInspectorDrawer() {
  return <RightDockHost />;
}

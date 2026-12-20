import { ensureBuiltinRightDockPanesRegistered } from "./right-dock";

ensureBuiltinRightDockPanesRegistered();

/**
 * Legacy compatibility export.
 * DAG task inspections now render as `dag_task` tabs inside `RightDockHost`.
 */
export function TaskInspectorDrawer() {
  return null;
}

import type {
  CapabilityRunPanePayload,
  RightDockPaneRenderContext,
} from "../../lib/right-dock";
import { CapabilityResultViewer } from "../CapabilityResultViewer";

export function CapabilityRunRightDockPane({
  payload,
}: RightDockPaneRenderContext<CapabilityRunPanePayload>) {
  return (
    <div
      data-testid="inspector-capability-preview"
      className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden overscroll-contain gs-scroll-pane gs-scroll-feather p-4 bg-[var(--gs-surface)]"
    >
      <CapabilityResultViewer result={payload.result} compact />
    </div>
  );
}

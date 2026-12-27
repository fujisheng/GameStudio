import type {
  CapabilityRunPanePayload,
  RightDockPaneRenderContext,
} from "../../lib/right-dock";
import { CapabilityResultViewer } from "../CapabilityResultViewer";
import { dispatchRightDockOpenMain, useRegisterRightDockShell } from "./RightDockShellBridge";

export function CapabilityRunRightDockPane({
  tab,
  payload,
  closeTab,
}: RightDockPaneRenderContext<CapabilityRunPanePayload>) {
  useRegisterRightDockShell(tab.id, {
    openInMain: {
      label: "前往能力库",
      onClick: () => {
        dispatchRightDockOpenMain({ target: "skills" });
        closeTab();
      },
    },
    overflowItems: [
      {
        id: "copy-cli",
        label: "复制执行 CLI",
        icon: "copy",
        onSelect: () => {
          void navigator.clipboard?.writeText(payload.result.command);
        },
      },
    ],
  });

  return (
    <div
      data-testid="inspector-capability-preview"
      className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden overscroll-contain gs-scroll-pane gs-scroll-feather p-4 bg-[var(--page-canvas,var(--gs-surface))]"
    >
      <CapabilityResultViewer result={payload.result} compact />
    </div>
  );
}

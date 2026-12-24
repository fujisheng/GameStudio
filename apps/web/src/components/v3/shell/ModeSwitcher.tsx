import { SegmentedControl } from "../../ui/SegmentedControl";
import type { WorkspaceMode } from "../../../lib/v3/workspace-state";

export interface ModeSwitcherProps {
  value: WorkspaceMode;
  onChange: (mode: WorkspaceMode) => void;
  commUnread?: boolean;
}

/**
 * UI v3 P-B 模式切换器：侧栏顶部等宽 50/50「看板 | 沟通」分段控件（高 30px）。
 */
export function ModeSwitcher({ value, onChange, commUnread = false }: ModeSwitcherProps) {
  return (
    <SegmentedControl<WorkspaceMode>
      testId="workspace-mode-switcher"
      ariaLabel="工作区模式"
      size="md"
      value={value}
      onChange={onChange}
      options={[
        {
          value: "board",
          label: "项目看板",
          icon: "kanban",
          testId: "workspace-mode-tab-board",
        },
        {
          value: "comm",
          label: "沟通",
          icon: "message",
          indicator: commUnread ? "warning" : undefined,
          testId: "workspace-mode-tab-comm",
        },
      ]}
    />
  );
}

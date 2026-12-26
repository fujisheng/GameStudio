import type { ReactNode } from "react";

export interface AppShellCardProps {
  isWindowsElectron?: boolean;
  rightDock?: ReactNode;
  children: ReactNode;
}

/**
 * Multica UI v2 主画布内嵌圆角浮卡（AppShellCard）：
 * - 桌面端直接坐落在 --app-shell 上，margin: 8px 8px 8px 0，12px 圆角，Retina 0.5px 细线与轻阴影；
 * - Windows Electron 顶部保留最小拖拽条时，顶部间距收敛为 0；
 * - 右侧按需停靠 RightDockHost（冷启动默认关闭，主画布宽度 >= 78%）。
 */
export function AppShellCard({
  isWindowsElectron = false,
  rightDock,
  children,
}: AppShellCardProps) {
  return (
    <div
      data-testid="app-shell-card"
      data-3plus1-card="true"
      className={`gs-v2-app-card gs-squircle flex min-h-0 min-w-0 flex-1 overflow-hidden ${
        isWindowsElectron
          ? "lg:mt-0 lg:mb-2 lg:mr-2 lg:ml-0"
          : "lg:my-2 lg:mr-2 lg:ml-0"
      }`}
    >
      <div
        data-3plus1-col="3"
        className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
      >
        {children}
      </div>
      {rightDock}
    </div>
  );
}

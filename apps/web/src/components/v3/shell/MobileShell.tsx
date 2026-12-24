import { MobileAppHeader, type MobileAppHeaderProps } from "../../MobileAppHeader";
import { MobileNavDrawer, type MobileNavDrawerProps } from "../../MobileNavDrawer";

export interface MobileShellHeaderProps {
  headerProps: MobileAppHeaderProps;
}

export function MobileShellHeader({ headerProps }: MobileShellHeaderProps) {
  return <MobileAppHeader {...headerProps} />;
}

export interface MobileShellOverlaysProps {
  drawerProps: MobileNavDrawerProps;
  exitHintVisible: boolean;
}

/**
 * UI v3 移动端外壳占位层（P1 原样承接 MobileAppHeader / MobileNavDrawer / 退出提示；P4 改造为原生移动壳与底部 TabBar）。
 */
export function MobileShellOverlays({
  drawerProps,
  exitHintVisible,
}: MobileShellOverlaysProps) {
  return (
    <>
      {exitHintVisible ? (
        <div
          data-testid="mobile-exit-toast"
          role="status"
          aria-live="polite"
          className="gs-floating pointer-events-none fixed bottom-9 left-1/2 z-50 -translate-x-1/2 rounded-full border border-[var(--gs-border-strong)] bg-[var(--gs-surface-elevated)] px-3.5 py-1.5 text-xs font-medium text-[var(--gs-text)] lg:hidden"
        >
          再按一次返回退出 GameStudio
        </div>
      ) : null}
      <MobileNavDrawer {...drawerProps} />
    </>
  );
}

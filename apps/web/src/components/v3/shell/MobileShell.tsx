import { MobileAppHeader, type MobileAppHeaderProps } from "../../MobileAppHeader";
import { MobileNavDrawer, type MobileNavDrawerProps } from "../../MobileNavDrawer";
import { MobileProjectHeader, type MobileProjectHeaderProps } from "../mobile/MobileProjectHeader";

export { MobileTabBar, type MobileTabBarProps } from "../mobile/MobileTabBar";

export interface MobileShellHeaderProps {
  headerProps: MobileAppHeaderProps;
  projectHeaderProps?: MobileProjectHeaderProps | null;
}

export function MobileShellHeader({
  headerProps,
  projectHeaderProps = null,
}: MobileShellHeaderProps) {
  if (projectHeaderProps) {
    return <MobileProjectHeader {...projectHeaderProps} />;
  }
  return <MobileAppHeader {...headerProps} />;
}

export interface MobileShellOverlaysProps {
  drawerProps: MobileNavDrawerProps;
  exitHintVisible: boolean;
}

/**
 * UI v3 移动端外壳覆盖层（退出提示 + 左侧项目导航抽屉）。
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
          className="gs-floating pointer-events-none fixed bottom-24 left-1/2 z-50 -translate-x-1/2 rounded-full border border-[var(--gs-border-strong)] bg-[var(--gs-surface-elevated)] px-3.5 py-1.5 text-xs font-medium text-[var(--gs-text)] lg:hidden"
        >
          再按一次返回退出 GameStudio
        </div>
      ) : null}
      <MobileNavDrawer {...drawerProps} />
    </>
  );
}

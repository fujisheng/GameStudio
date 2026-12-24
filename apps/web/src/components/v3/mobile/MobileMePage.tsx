import {
  MobileSettingsHome,
  type MobileSettingsHomeProps,
} from "./MobileSettingsHome";

export type MobileMePageProps = MobileSettingsHomeProps;

/**
 * UI v3 移动端「我的」Tab 全屏页：委托给完整 4 组 12 分类 MobileSettingsHome，
 * 保持 P4 全部 `mobile-me-*` testid 与导入路径 100% 兼容。
 */
export function MobileMePage(props: MobileMePageProps) {
  return <MobileSettingsHome {...props} />;
}

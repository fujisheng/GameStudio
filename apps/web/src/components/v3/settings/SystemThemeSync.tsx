import { useEffect } from "react";
import { useStudio } from "../../../lib/store";
import {
  shouldToggleForSystemScheme,
  useSystemColorScheme,
  useThemeModePreference,
} from "../../../lib/v3/theme-mode";

/**
 * 「跟随系统」主题模式的运行时同步器：偏好为 `system` 时，系统配色变化（或偏好刚切换为 system）
 * 即调用 store `toggleTheme()` 切到 lastDark / lastLight。无 UI，挂载在常驻组件中。
 * 直接调用 `useStudio()`（外包 try/catch 兼容无 Provider 场景），避免部分旧单测 mock
 * `../lib/store` 未导出 `useOptionalStudio` 时触发 Vitest 代理报错。
 */
export function SystemThemeSync() {
  let studio: { theme?: string; toggleTheme?: () => void } | null = null;
  try {
    studio = useStudio();
  } catch {
    studio = null;
  }
  const [preference] = useThemeModePreference();
  const systemScheme = useSystemColorScheme();
  const currentMode = studio?.theme === "light" ? "light" : "dark";
  const toggleTheme = studio?.toggleTheme;

  useEffect(() => {
    if (!toggleTheme) return;
    if (shouldToggleForSystemScheme({ preference, currentMode, systemScheme })) {
      toggleTheme();
    }
  }, [preference, currentMode, systemScheme, toggleTheme]);

  return null;
}

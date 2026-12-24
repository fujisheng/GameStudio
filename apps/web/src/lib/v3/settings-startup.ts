import type { StartupPreference } from "./workspace-state";

/**
 * 设置 · 通用 ·「启动时打开」选项（与 P1-A `resolveStartupLocation` / `gamestudio_v3_startup` 对齐）。
 */
export const STARTUP_PREFERENCE_OPTIONS: ReadonlyArray<{
  value: StartupPreference;
  label: string;
  hint: string;
}> = [
  {
    value: "last_project_board",
    label: "上次项目 · 项目看板",
    hint: "默认回到上次打开项目的「项目看板」；项目失效时回退全局总览",
  },
  {
    value: "global_overview",
    label: "全局总览",
    hint: "每次启动都先打开全局总览（全部项目）",
  },
  {
    value: "last_location",
    label: "上次离开的位置",
    hint: "恢复上次离开时的项目与看板 / 沟通模式",
  },
];

export function isStartupPreference(value: unknown): value is StartupPreference {
  return STARTUP_PREFERENCE_OPTIONS.some((option) => option.value === value);
}

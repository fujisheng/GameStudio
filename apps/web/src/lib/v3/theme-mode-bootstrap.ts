/**
 * 启动前副作用（main.tsx 仅追加 import）：在「跟随系统」模式下，React 挂载前预写与系统配色一致的主题 ID。
 */
import { applySystemThemeModeBeforeBoot } from "./theme-mode";

applySystemThemeModeBeforeBoot();

/**
 * Aggregated SCREEN_RECIPES map (original order preserved), resolveRecipe, and themeStorage.
 */
import { P5A_AUTH_ONBOARDING_SETTINGS_RECIPES } from "./auth-onboarding-settings.mjs";
import { P3_COMM_AND_P6A_DOCK_RECIPES } from "./comm-and-dock.mjs";
import {
  P0_P1_RECIPES,
  P2_BOARD_RECIPES,
  TRAILING_POPOVER_MODAL_RECIPES,
  boardRecipe,
} from "./core-and-board.mjs";
import { P5B_EXTENDED_DESKTOP_RECIPES } from "./extended-desktop-pages.mjs";
import { P4_MOBILE_CORE_RECIPES } from "./mobile-core.mjs";
import { P6B_MOBILE_EXTENDED_RECIPES } from "./mobile-extended.mjs";

export { boardRecipe };

export const SCREEN_RECIPES = {
  ...P0_P1_RECIPES,
  ...P5B_EXTENDED_DESKTOP_RECIPES,
  ...P3_COMM_AND_P6A_DOCK_RECIPES,
  ...P5A_AUTH_ONBOARDING_SETTINGS_RECIPES,
  ...P2_BOARD_RECIPES,
  ...P4_MOBILE_CORE_RECIPES,
  ...P6B_MOBILE_EXTENDED_RECIPES,
  ...TRAILING_POPOVER_MODAL_RECIPES,
};

export function resolveRecipe(screen, ctx) {
  const raw = SCREEN_RECIPES[screen.id];
  const recipe = typeof raw === "function" ? raw(ctx) : raw;
  return {
    path: "/",
    authenticated: true,
    beforeCapture: null,
    afterCapture: null,
    ready: '[data-testid="app-shell-root"], [data-testid="account-menu-trigger"], #root > *',
    steps: [],
    settleMs: 500,
    geometry: true,
    viewport: screen.platform === "mobile" ? "mobile" : "desktop",
    ...(recipe ?? {}),
    hasRecipe: Boolean(recipe),
  };
}

/** 主题预置：优先 Quiet（P0-A，版本 4）；页面未进入期望模式时回退旧默认主题（版本 3）。 */
export function themeStorage(theme, legacy = false) {
  const light = theme === "light";
  if (legacy) {
    return {
      gamestudio_theme_version: "3",
      gamestudio_studio_theme_id: light ? "vs-code-light-modern" : "vs-code-dark-modern",
    };
  }
  return {
    gamestudio_theme_version: "4",
    gamestudio_v3_theme_mode: light ? "light" : "dark",
    gamestudio_studio_theme_id: light ? "studio-quiet-light" : "studio-quiet-dark",
    gamestudio_last_dark_theme_id: "studio-quiet-dark",
    gamestudio_last_light_theme_id: "studio-quiet-light",
  };
}

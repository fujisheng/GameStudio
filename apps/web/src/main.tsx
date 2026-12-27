import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./styles/fonts.css";
import "./index.css";
import "./styles/multica-tokens.css";
import "./styles/v3/shell.css";
import "./styles/layout-3plus1.css";
import "./styles/v3/board.css";
import "./styles/v3/comm.css";
import "./styles/v3/mobile.css";
import "./styles/v3/overlays.css";
import "./styles/v3/settings.css";
import "./styles/v3/auto-hide-scrollbars.css";
import "./lib/v3/theme-mode-bootstrap";
import { App } from "./App";
import { installAutoHideScrollbars } from "./lib/auto-hide-scrollbars";
import { installGlobalChunkPreloadRecovery } from "./lib/lazy-with-retry";
import { notifyMobileAppReady } from "./lib/update-manager";
import { registerStudioServiceWorker } from "./lib/web-build";
import { ensureBuiltinOnboardingSlotsRegistered } from "./components/onboarding/registerBuiltinSlots";
import {
  applyStudioThemeAttributes,
  readInitialStudioThemeId,
} from "./lib/theme-tokens";
import {
  applyStudioTypographyAttributes,
  readInitialStudioTypography,
} from "./lib/typography";

try {
  applyStudioThemeAttributes(
    document.documentElement,
    readInitialStudioThemeId(window.localStorage),
  );
  applyStudioTypographyAttributes(
    document.documentElement,
    readInitialStudioTypography(window.localStorage),
  );
} catch {
  // ignore initial storage errors
}

installGlobalChunkPreloadRecovery();
installAutoHideScrollbars();
ensureBuiltinOnboardingSlotsRegistered();
registerStudioServiceWorker();
void notifyMobileAppReady();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

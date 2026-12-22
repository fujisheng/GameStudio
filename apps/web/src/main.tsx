import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./styles/fonts.css";
import "./index.css";
import { App } from "./App";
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
ensureBuiltinOnboardingSlotsRegistered();
registerStudioServiceWorker();
void notifyMobileAppReady();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

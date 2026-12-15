import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./styles/fonts.css";
import "./index.css";
import { App } from "./App";
import { notifyMobileAppReady } from "./lib/update-manager";
import { registerStudioServiceWorker } from "./lib/web-build";
import {
  applyStudioTypographyAttributes,
  readInitialStudioTypography,
} from "./lib/typography";

try {
  applyStudioTypographyAttributes(
    document.documentElement,
    readInitialStudioTypography(window.localStorage),
  );
} catch {
  // ignore initial storage errors
}

registerStudioServiceWorker();
void notifyMobileAppReady();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

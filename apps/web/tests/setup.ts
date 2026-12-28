import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach, beforeAll } from "vitest";
import { clearAllViewCaches } from "../src/lib/view-cache";

beforeAll(async () => {
  await Promise.allSettled([
    import("../src/lib/plugins/builtin-loader").then((m) =>
      Promise.allSettled([
        m.ensureMarkdownPluginsLoaded(),
        m.ensurePreviewPluginsLoaded(),
      ]),
    ),
    import("../src/components/right-dock/registerBuiltinPanes").then((m) =>
      m.preloadBuiltinRightDockPanes(),
    ),
  ]);
});

afterEach(() => {
  cleanup();
  clearAllViewCaches();
});

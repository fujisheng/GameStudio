import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    projects: ["packages/*", "apps/server", "apps/runner", "apps/relay", "apps/web", "apps/desktop-electron"],
  },
});

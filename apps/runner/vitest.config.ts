import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@gamestudio/protocol": path.resolve(
        __dirname,
        "../../packages/protocol/src/index.ts",
      ),
      "@gamestudio/studio-mcp": path.resolve(
        __dirname,
        "../../packages/studio-mcp/src/index.ts",
      ),
      "@gamestudio/server": path.resolve(
        __dirname,
        "../server/src/index.ts",
      ),
    },
  },
});

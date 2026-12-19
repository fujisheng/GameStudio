// @vitest-environment node
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import viteConfig from "../vite.config";

describe("Frontend Vite manualChunks and lazy code-splitting", () => {
  it("groups react and markdown vendor libraries into dedicated manualChunks", () => {
    const output = viteConfig.build?.rollupOptions?.output;
    const outputObj = Array.isArray(output) ? output[0] : output;
    const manualChunks = outputObj?.manualChunks;
    expect(typeof manualChunks).toBe("function");

    const fn = manualChunks as (id: string) => string | undefined;
    expect(fn("/repo/node_modules/react/index.js")).toBe("vendor-react");
    expect(fn("/repo/node_modules/react-dom/client.js")).toBe("vendor-react");
    expect(fn("/repo/node_modules/react-markdown/index.js")).toBe("vendor-markdown");
    expect(fn("/repo/node_modules/remark-gfm/index.js")).toBe("vendor-markdown");
    expect(fn("/repo/apps/web/src/components/AppShell.tsx")).toBeUndefined();
  });

  it("produces split JS chunks with a slimmed main entry when dist/assets is built", () => {
    const assetsDir = path.resolve(__dirname, "../dist/assets");
    if (!fs.existsSync(assetsDir)) {
      // Built in CI/build step; skip only if dist has not been generated yet
      return;
    }
    const jsFiles = fs
      .readdirSync(assetsDir)
      .filter((f) => f.endsWith(".js"))
      .map((name) => ({
        name,
        size: fs.statSync(path.join(assetsDir, name)).size,
      }));
    expect(jsFiles.length).toBeGreaterThanOrEqual(4);
    const mainEntry = jsFiles.find((f) => f.name.startsWith("index-"));
    expect(mainEntry).toBeDefined();
    // Baseline monolithic bundle was 2,361,355 bytes (2.36 MB)
    expect(mainEntry!.size).toBeLessThan(1_600_000);
  });
});

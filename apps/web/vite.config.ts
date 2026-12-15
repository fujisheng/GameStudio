import fs from "node:fs";
import path from "node:path";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig, type Plugin, type ResolvedConfig } from "vite";

const SW_CACHE_VERSION_PLACEHOLDER = "__GS_SW_CACHE_VERSION__";

function generateWebBuildId(): string {
  const fromEnv = process.env.GS_WEB_BUILD_ID?.trim();
  if (fromEnv) return fromEnv;
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function writeBuildMetaPlugin(buildId: string): Plugin {
  let resolvedOutDir = "";
  return {
    name: "gamestudio-write-build-meta",
    configResolved(cfg: ResolvedConfig) {
      resolvedOutDir = path.resolve(cfg.root, cfg.build.outDir);
    },
    closeBundle() {
      if (!resolvedOutDir) return;
      fs.mkdirSync(resolvedOutDir, { recursive: true });
      fs.writeFileSync(
        path.join(resolvedOutDir, "build-meta.json"),
        `${JSON.stringify({ buildId, builtAt: new Date().toISOString() }, null, 2)}\n`,
        "utf8",
      );
      const swPath = path.join(resolvedOutDir, "sw.js");
      if (fs.existsSync(swPath)) {
        const swContent = fs.readFileSync(swPath, "utf8");
        fs.writeFileSync(
          swPath,
          swContent.split(SW_CACHE_VERSION_PLACEHOLDER).join(buildId),
          "utf8",
        );
      }
    },
  };
}

const webBuildId = generateWebBuildId();

export default defineConfig({
  define: {
    __GS_WEB_BUILD_ID__: JSON.stringify(webBuildId),
  },
  resolve: {
    alias: {
      "@gamestudio/protocol": path.resolve(
        __dirname,
        "../../packages/protocol/src/index.ts",
      ),
    },
  },
  plugins: [react(), tailwindcss(), writeBuildMetaPlugin(webBuildId)],
  server: {
    port: 5173,
    proxy: {
      "/api": {
        target: "http://127.0.0.1:3900",
        changeOrigin: true,
      },
      "/sandbox": {
        target: "http://127.0.0.1:3900",
        changeOrigin: true,
      },
      "/healthz": {
        target: "http://127.0.0.1:3900",
        changeOrigin: true,
      },
      "/ws": {
        target: "ws://127.0.0.1:3900",
        ws: true,
      },
    },
  },
});

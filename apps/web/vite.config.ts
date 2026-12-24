import fs from "node:fs";
import path from "node:path";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig, type Plugin, type ResolvedConfig } from "vite";

const SW_CACHE_VERSION_PLACEHOLDER = "__GS_SW_CACHE_VERSION__";
const PREV_ASSETS_MANIFEST = ".prev-assets-manifest.json";

function writeFileAtomic(filePath: string, content: string | Buffer): void {
  const tmpPath = `${filePath}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmpPath, content);
  fs.renameSync(tmpPath, filePath);
}

function generateWebBuildId(): string {
  const fromEnv = process.env.GS_WEB_BUILD_ID?.trim();
  if (fromEnv) return fromEnv;
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function readWebAppVersion(): string {
  try {
    const pkgPath = path.resolve(__dirname, "package.json");
    const parsed = JSON.parse(fs.readFileSync(pkgPath, "utf8")) as {
      version?: unknown;
    };
    if (typeof parsed.version === "string" && parsed.version.trim()) {
      return parsed.version.trim();
    }
  } catch {
    // ignore
  }
  return "0.4.0";
}

function writeBuildMetaPlugin(buildId: string, appVersion: string): Plugin {
  let resolvedOutDir = "";
  let isBuildCommand = false;
  const stashedPrevAssets = new Map<string, Buffer>();
  return {
    name: "gamestudio-write-build-meta",
    configResolved(cfg: ResolvedConfig) {
      resolvedOutDir = path.resolve(cfg.root, cfg.build.outDir);
      isBuildCommand = cfg.command === "build";
      if (!isBuildCommand || !resolvedOutDir) return;
      // 在 Vite emptyOutDir 清理 dist 之前暂存上一代的哈希分包，
      // 保留 1 代旧非入口 chunk（排除 index-*）以防止已打开标签页在热重建期间遇到 404 白屏。
      const assetsDir = path.join(resolvedOutDir, "assets");
      if (!fs.existsSync(assetsDir)) return;
      const manifestPath = path.join(resolvedOutDir, PREV_ASSETS_MANIFEST);
      const alreadyCarriedOver = new Set<string>();
      if (fs.existsSync(manifestPath)) {
        try {
          const parsed = JSON.parse(fs.readFileSync(manifestPath, "utf8")) as unknown;
          if (Array.isArray(parsed)) {
            for (const item of parsed) {
              if (typeof item === "string") alreadyCarriedOver.add(item);
            }
          }
        } catch {
          // ignore malformed manifest
        }
      }
      try {
        for (const entry of fs.readdirSync(assetsDir, { withFileTypes: true })) {
          if (!entry.isFile()) continue;
          if (alreadyCarriedOver.has(entry.name)) continue;
          if (entry.name.startsWith("index-")) continue;
          if (!entry.name.endsWith(".js") && !entry.name.endsWith(".css")) continue;
          stashedPrevAssets.set(
            entry.name,
            fs.readFileSync(path.join(assetsDir, entry.name)),
          );
        }
      } catch {
        stashedPrevAssets.clear();
      }
    },
    closeBundle() {
      if (!resolvedOutDir) return;
      fs.mkdirSync(resolvedOutDir, { recursive: true });
      const assetsDir = path.join(resolvedOutDir, "assets");
      const retainedNames: string[] = [];
      if (isBuildCommand && stashedPrevAssets.size > 0 && fs.existsSync(assetsDir)) {
        for (const [name, buf] of stashedPrevAssets.entries()) {
          const targetPath = path.join(assetsDir, name);
          if (!fs.existsSync(targetPath)) {
            writeFileAtomic(targetPath, buf);
            retainedNames.push(name);
          }
        }
        stashedPrevAssets.clear();
      }
      if (isBuildCommand) {
        writeFileAtomic(
          path.join(resolvedOutDir, PREV_ASSETS_MANIFEST),
          `${JSON.stringify(retainedNames, null, 2)}\n`,
        );
      }
      const builtAtMs = Date.now();
      writeFileAtomic(
        path.join(resolvedOutDir, "build-meta.json"),
        `${JSON.stringify({ buildId, appVersion, builtAt: new Date(builtAtMs).toISOString(), builtAtMs }, null, 2)}\n`,
      );
      const swPath = path.join(resolvedOutDir, "sw.js");
      if (fs.existsSync(swPath)) {
        const swContent = fs.readFileSync(swPath, "utf8");
        writeFileAtomic(
          swPath,
          swContent.split(SW_CACHE_VERSION_PLACEHOLDER).join(buildId),
        );
      }
    },
  };
}

const webBuildId = generateWebBuildId();
const webAppVersion = readWebAppVersion();

const apiTarget = process.env.STUDIO_API_TARGET?.trim() || "http://127.0.0.1:3900";
const wsTarget = apiTarget.replace(/^http/, "ws");

export default defineConfig({
  define: {
    __GS_WEB_BUILD_ID__: JSON.stringify(webBuildId),
    __GS_APP_VERSION__: JSON.stringify(webAppVersion),
  },
  resolve: {
    alias: {
      "@gamestudio/protocol": path.resolve(
        __dirname,
        "../../packages/protocol/src/index.ts",
      ),
    },
  },
  plugins: [react(), tailwindcss(), writeBuildMetaPlugin(webBuildId, webAppVersion)],
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          const norm = id.replace(/\\/g, "/");
          if (
            /\/node_modules\/(react|react-dom|scheduler)\//.test(norm)
          ) {
            return "vendor-react";
          }
          if (
            /\/node_modules\/(react-markdown|remark-|rehype-|unified|mdast-|micromark|hast-|unist-|vfile|property-information|comma-separated-tokens|space-separated-tokens|decode-named-character-reference|character-entities)/.test(
              norm,
            )
          ) {
            return "vendor-markdown";
          }
          if (
            /\/node_modules\/lucide-react\//.test(norm) ||
            /\/apps\/web\/src\/components\/icons\//.test(norm)
          ) {
            return "vendor-icons";
          }
          if (/\/node_modules\/zod\//.test(norm)) {
            return "vendor-zod";
          }
          if (/\/packages\/protocol\//.test(norm)) {
            return "vendor-protocol";
          }
          if (
            /\/apps\/web\/src\/lib\/(themes|settings-catalog)\.ts$/.test(norm) ||
            /\/apps\/web\/src\/lib\/v3\/avatar-presets\.ts$/.test(norm)
          ) {
            return "studio-catalogs";
          }
          return undefined;
        },
      },
    },
  },
  server: {
    port: 5173,
    proxy: {
      "/api": {
        target: apiTarget,
        changeOrigin: true,
      },
      "/sandbox": {
        target: apiTarget,
        changeOrigin: true,
      },
      "/healthz": {
        target: apiTarget,
        changeOrigin: true,
      },
      "/ws": {
        target: wsTarget,
        ws: true,
      },
    },
  },
});

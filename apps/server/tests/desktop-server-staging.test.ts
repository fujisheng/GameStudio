import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import {
  DEFAULT_STAGE_OUTPUT_DIR,
  resolveTargetArch,
  stageDesktopServerRuntime,
} from "../../../scripts/stage-desktop-server.mjs";

const THIS_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(THIS_DIR, "../../..");

function getTempBase(): string {
  return process.env.TMPDIR?.trim() || os.tmpdir();
}

async function getFreePort(): Promise<number> {
  return await new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      if (!addr || typeof addr === "string") {
        srv.close(() => reject(new Error("Failed to resolve ephemeral port")));
        return;
      }
      const { port } = addr;
      srv.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

async function waitForHealthz(port: number, timeoutMs = 15_000): Promise<Record<string, unknown>> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/healthz`, { cache: "no-store" });
      if (res.ok) {
        const body = (await res.json()) as Record<string, unknown>;
        if (body.status === "ok") {
          return body;
        }
      }
    } catch {
      // retry until deadline
    }
    await new Promise((r) => setTimeout(r, 120));
  }
  throw new Error(`Timed out waiting for http://127.0.0.1:${port}/healthz`);
}

describe("scripts/stage-desktop-server.mjs & bundled server runtime (TDD)", () => {
  const cleanupDirs: string[] = [];

  afterEach(() => {
    while (cleanupDirs.length > 0) {
      const dir = cleanupDirs.pop();
      if (dir) {
        fs.rmSync(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 });
      }
    }
  });

  it("stages complete self-contained server runtime without symlinks and preserves .gitkeep", () => {
    const tmpRoot = fs.mkdtempSync(path.join(getTempBase(), "gs-stage-test-"));
    cleanupDirs.push(tmpRoot);
    const stageDir = path.join(tmpRoot, "server-runtime");
    fs.mkdirSync(stageDir, { recursive: true });
    fs.writeFileSync(path.join(stageDir, ".gitkeep"), "", "utf8");

    const result = stageDesktopServerRuntime({
      repoRoot: REPO_ROOT,
      outputDir: stageDir,
    });

    expect(result.skipped).toBe(false);
    expect(fs.existsSync(path.join(stageDir, ".gitkeep"))).toBe(true);
    expect(fs.existsSync(path.join(stageDir, "apps/server/dist/index.js"))).toBe(true);
    expect(
      fs.existsSync(path.join(stageDir, "apps/server/dist/scheduling/mcp-stdio-bridge.js")),
    ).toBe(true);
    expect(fs.existsSync(path.join(stageDir, "apps/server/package.json"))).toBe(true);

    const migrationsDir = path.join(stageDir, "apps/server/dist/db/migrations");
    expect(fs.existsSync(migrationsDir)).toBe(true);
    expect(fs.readdirSync(migrationsDir).some((f) => f.endsWith(".sql"))).toBe(true);

    expect(fs.existsSync(path.join(stageDir, "apps/web/dist/index.html"))).toBe(true);
    expect(fs.existsSync(path.join(stageDir, "packages/protocol/dist/index.js"))).toBe(true);
    expect(fs.existsSync(path.join(stageDir, "packages/protocol/package.json"))).toBe(true);

    const bundledProtocolLink = path.join(stageDir, "node_modules/@gamestudio/protocol");
    expect(fs.existsSync(path.join(bundledProtocolLink, "dist/index.js"))).toBe(true);
    expect(fs.lstatSync(bundledProtocolLink).isSymbolicLink()).toBe(false);

    for (const pkg of ["better-sqlite3", "fastify", "zod", "ws", "sharp"]) {
      expect(fs.existsSync(path.join(stageDir, "node_modules", pkg, "package.json"))).toBe(
        true,
      );
    }

    expect(fs.existsSync(path.join(stageDir, "scripts/capabilities/gs-cap.mjs"))).toBe(true);
    expect(fs.existsSync(path.join(stageDir, ".agents/skills"))).toBe(true);
    expect(fs.existsSync(path.join(stageDir, "packages/browser-cli/dist/cli.js"))).toBe(true);
    expect(fs.existsSync(path.join(stageDir, "bin/gs-browser"))).toBe(true);
    expect(fs.existsSync(path.join(stageDir, "bin/gs-browser.cmd"))).toBe(true);
    if (process.platform !== "win32") {
      expect((fs.statSync(path.join(stageDir, "bin/gs-browser")).mode & 0o111) !== 0).toBe(true);
    }
    expect(fs.existsSync(path.join(stageDir, "packages/studio-mcp/dist/preview-bin.js"))).toBe(true);
    expect(fs.existsSync(path.join(stageDir, "bin/gs-preview"))).toBe(true);
    expect(fs.existsSync(path.join(stageDir, "bin/gs-preview.cmd"))).toBe(true);
    if (process.platform !== "win32") {
      expect((fs.statSync(path.join(stageDir, "bin/gs-preview")).mode & 0o111) !== 0).toBe(true);
    }
    expect(fs.existsSync(path.join(stageDir, "packages/unity-live-preview-upm/package.json"))).toBe(true);
    expect(
      fs.existsSync(path.join(stageDir, "packages/unity-live-preview-upm/Runtime/GameStudioLiveBridge.cs")),
    ).toBe(true);
    expect(
      fs.existsSync(
        path.join(stageDir, "packages/unity-live-preview-upm/Runtime/GameStudio.LivePreview.Runtime.asmdef"),
      ),
    ).toBe(true);
    expect(
      fs.existsSync(
        path.join(stageDir, "packages/unity-live-preview-upm/Editor/GameStudio.LivePreview.Editor.asmdef"),
      ),
    ).toBe(true);

    const nodeBinName = process.platform === "win32" ? "node.exe" : "node";
    const bundledNode = path.join(stageDir, "bin", nodeBinName);
    expect(fs.existsSync(bundledNode)).toBe(true);
    if (process.platform !== "win32") {
      expect((fs.statSync(bundledNode).mode & 0o111) !== 0).toBe(true);
    }

    const manifest = JSON.parse(
      fs.readFileSync(path.join(stageDir, "runtime-manifest.json"), "utf8"),
    ) as {
      bundledNode: boolean;
      browserCliStaged: boolean;
      unityUpmPackageStaged: boolean;
      releaseBuild?: boolean;
      buildLogMode?: string;
      nodeVersion: string;
      arch: string;
    };
    expect(manifest.bundledNode).toBe(true);
    expect(manifest.browserCliStaged).toBe(true);
    expect(manifest.unityUpmPackageStaged).toBe(true);
    expect(manifest.releaseBuild).toBe(true);
    expect(manifest.buildLogMode).toBe("release");
    expect(manifest.nodeVersion).toBe(process.version);
    expect(manifest.arch).toBe(process.arch);
  });

  it("spawns staged bundled server from outside repo (cwd=tmpdir) and stores capability runs in dataDir", async () => {
    const tmpRoot = fs.mkdtempSync(path.join(getTempBase(), "gs-stage-boot-"));
    cleanupDirs.push(tmpRoot);
    const stageDir = path.join(tmpRoot, "server-runtime");
    const dataDir = path.join(tmpRoot, "studio-data");
    const runtimeTmpDir = path.join(tmpRoot, "runtime-tmp");
    fs.mkdirSync(runtimeTmpDir, { recursive: true });

    stageDesktopServerRuntime({
      repoRoot: REPO_ROOT,
      outputDir: stageDir,
    });

    const nodeBinName = process.platform === "win32" ? "node.exe" : "node";
    const bundledNode = path.join(stageDir, "bin", nodeBinName);
    const entryJs = path.join(stageDir, "apps/server/dist/index.js");
    const port = await getFreePort();
    const adminPassword = "test-stage-pass";

    const logs: string[] = [];
    const child = spawn(bundledNode, [entryJs], {
      cwd: os.tmpdir(),
      env: {
        ...process.env,
        TMPDIR: runtimeTmpDir,
        STUDIO_DATA_DIR: dataDir,
        STUDIO_HOST: "127.0.0.1",
        STUDIO_PORT: String(port),
        STUDIO_WEB_DIST_DIR: path.join(stageDir, "apps/web/dist"),
        STUDIO_DISCOVERY_ENABLED: "false",
        STUDIO_ADMIN_USERNAME: "admin",
        STUDIO_ADMIN_PASSWORD: adminPassword,
        GAMESTUDIO_LOG_LEVEL: "trace",
        GAMESTUDIO_LOCAL_DEBUG_LOG: "1",
        GAMESTUDIO_BUILD_MODE: "dev",
        GAMESTUDIO_SERVER_RUNTIME_MODE: "repo_dev",
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    child.stdout?.on("data", (chunk) => logs.push(String(chunk)));
    child.stderr?.on("data", (chunk) => logs.push(String(chunk)));

    try {
      const healthz = await waitForHealthz(port, 15_000);
      expect(healthz.status).toBe("ok");
      expect(healthz.pendingMigrationsCount).toBe(0);
      expect((healthz as { serverRuntimeMode?: string }).serverRuntimeMode).toBe(
        "bundled_desktop",
      );

      const loginRes = await fetch(`http://127.0.0.1:${port}/api/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          username: "admin",
          password: adminPassword,
          clientMode: "app",
        }),
      });
      expect(loginRes.status).toBe(200);
      const loginJson = (await loginRes.json()) as { sessionToken?: string };
      expect(typeof loginJson.sessionToken).toBe("string");
      expect(loginJson.sessionToken!.length).toBeGreaterThan(10);

      const projectsRes = await fetch(`http://127.0.0.1:${port}/api/projects`, {
        headers: { Authorization: `Bearer ${loginJson.sessionToken}` },
      });
      expect(projectsRes.status).toBe(200);

      const capRes = await fetch(
        `http://127.0.0.1:${port}/api/capabilities/gs-vfx-unity-authoring/run`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${loginJson.sessionToken}`,
          },
          body: JSON.stringify({
            actionId: "build-shuriken",
            params: { preset: "fire_slash", style: "dark_fantasy", duration: 1.0 },
          }),
        },
      );
      expect(capRes.status).toBe(200);
      const capJson = (await capRes.json()) as { result: { ok: boolean } };
      expect(capJson.result.ok).toBe(true);

      // Must write capability runs to STUDIO_DATA_DIR/capability-runs, never inside read-only bundle
      expect(fs.existsSync(path.join(dataDir, "capability-runs"))).toBe(true);
      // Packaged runtime must stay locked to release error-only logging with zero diagnostics dir
      expect(fs.existsSync(path.join(dataDir, "logs", "diagnostics"))).toBe(false);
      expect(fs.existsSync(path.join(stageDir, "artifacts"))).toBe(false);
    } catch (err) {
      throw new Error(
        `${err instanceof Error ? err.message : String(err)}\nServer logs:\n${logs.join("")}`,
      );
    } finally {
      if (child.exitCode === null && child.signalCode === null) {
        child.kill("SIGTERM");
        await new Promise<void>((resolve) => {
          const timer = setTimeout(() => {
            try {
              child.kill("SIGKILL");
            } catch {}
            resolve();
          }, 5_000);
          child.once("exit", () => {
            clearTimeout(timer);
            resolve();
          });
        });
      }
    }
  }, 30_000);

  it("maps target triples and skips bundling mismatched arch when skipIfArchMismatch is true", () => {
    expect(resolveTargetArch("aarch64-apple-darwin")).toBe("arm64");
    expect(resolveTargetArch("x86_64-apple-darwin")).toBe("x64");
    expect(resolveTargetArch("x86_64-pc-windows-msvc")).toBe("x64");

    const tmpRoot = fs.mkdtempSync(path.join(getTempBase(), "gs-stage-mismatch-"));
    cleanupDirs.push(tmpRoot);
    const stageDir = path.join(tmpRoot, "server-runtime");
    fs.mkdirSync(stageDir, { recursive: true });
    fs.writeFileSync(path.join(stageDir, ".gitkeep"), "", "utf8");
    fs.writeFileSync(path.join(stageDir, "stale.txt"), "stale", "utf8");

    const foreignTarget =
      process.arch === "arm64" ? "x86_64-apple-darwin" : "aarch64-apple-darwin";
    const result = stageDesktopServerRuntime({
      repoRoot: REPO_ROOT,
      outputDir: stageDir,
      target: foreignTarget,
      skipIfArchMismatch: true,
    });

    expect(result.skipped).toBe(true);
    expect(result.reason).toBe("arch_mismatch");
    expect(fs.existsSync(path.join(stageDir, ".gitkeep"))).toBe(true);
    expect(fs.existsSync(path.join(stageDir, "stale.txt"))).toBe(false);
  });

  it("defaults output dir to Electron resources and supports includeWebDist: false", () => {
    const normalizedDefault = DEFAULT_STAGE_OUTPUT_DIR.replace(/\\/g, "/");
    expect(normalizedDefault.endsWith("apps/desktop-electron/resources/server-runtime")).toBe(
      true,
    );
    expect(normalizedDefault).not.toContain("apps/desktop/src-tauri");

    const tmpRoot = fs.mkdtempSync(path.join(getTempBase(), "gs-stage-noweb-"));
    cleanupDirs.push(tmpRoot);
    const stageDir = path.join(tmpRoot, "server-runtime");

    const result = stageDesktopServerRuntime({
      repoRoot: REPO_ROOT,
      outputDir: stageDir,
      includeWebDist: false,
    });

    expect(result.skipped).toBe(false);
    expect(result.webDistStaged).toBe(false);
    expect(fs.existsSync(path.join(stageDir, "apps/web/dist/index.html"))).toBe(false);
    expect(fs.existsSync(path.join(stageDir, "apps/server/dist/index.js"))).toBe(true);
    expect(fs.existsSync(path.join(stageDir, "packages/protocol/dist/index.js"))).toBe(true);
    expect(fs.existsSync(path.join(stageDir, "node_modules/better-sqlite3/package.json"))).toBe(
      true,
    );
    const nodeBinName = process.platform === "win32" ? "node.exe" : "node";
    expect(fs.existsSync(path.join(stageDir, "bin", nodeBinName))).toBe(true);

    const manifest = JSON.parse(
      fs.readFileSync(path.join(stageDir, "runtime-manifest.json"), "utf8"),
    ) as { webDistStaged?: boolean };
    expect(manifest.webDistStaged).toBe(false);
  });
});

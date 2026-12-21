#!/usr/bin/env node
import { app, BaseWindow, WebContentsView } from "electron";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const APP_DIR = path.resolve(__dirname, "..");

const userDataArg = process.argv.find((a) => a.startsWith("--user-data="));
const outArg = process.argv.find((a) => a.startsWith("--out="));
const shotArg = process.argv.find((a) => a.startsWith("--shot="));
const userDataDir = userDataArg ? userDataArg.slice("--user-data=".length) : null;
const outPath = outArg ? outArg.slice("--out=".length) : null;
const shotPath = shotArg ? shotArg.slice("--shot=".length) : null;

if (userDataDir) {
  fs.mkdirSync(userDataDir, { recursive: true });
  app.setPath("userData", userDataDir);
}

app.on("window-all-closed", () => {});

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function main() {
  await app.whenReady();
  const { UnityNativeSurfaceController } = await import(
    pathToFileURL(path.join(APP_DIR, "dist", "unity-surface.js")).href
  );

  const win = new BaseWindow({
    width: 1120,
    height: 720,
    title: "GameStudio Unity Surface Verify",
    backgroundColor: "#141418",
    show: true,
  });
  const view = new WebContentsView({
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.contentView.addChildView(view);
  view.setBounds({ x: 0, y: 0, width: 1120, height: 720 });
  await view.webContents.loadURL(
    "data:text/html;charset=utf-8," +
      encodeURIComponent(`<!doctype html><html><body style="margin:0;background:#141418;color:#e5e7eb;font-family:-apple-system,sans-serif;display:flex;align-items:center;justify-content:center;height:100vh;">
        <div style="position:fixed;top:16px;left:24px;font-size:14px;">GameStudio Electron 45.8.2 · Unity Zero-Copy IOSurface Verify</div>
        <button id="under-btn" style="position:fixed;left:420px;top:300px;padding:12px 20px;z-index:1;">Under Unity</button>
        <div id="slot" style="width:640px;height:360px;border:1px solid #38bdf8;border-radius:16px;"></div>
      </body></html>`),
  );
  await sleep(350);

  const ctrl = new UnityNativeSurfaceController({ appDir: APP_DIR });
  const addon = ctrl.getAddon();
  const handle = win.getNativeWindowHandle();
  const caps = ctrl.capabilities();
  if (!addon || !caps.supported) {
    throw new Error(`Unity native addon unavailable: ${JSON.stringify(caps)}`);
  }

  const producer = addon.createTestProducer(640, 360);
  const attach1 = ctrl.attach(
    {
      surface: {
        kind: "macos_iosurface",
        surfaceId: producer.primarySurfaceId,
        secondarySurfaceId: producer.secondarySurfaceId,
        activeSlot: 0,
        width: 640,
        height: 360,
        pixelFormat: "bgra8",
        flippedY: true,
        generation: 1,
        pid: process.pid,
      },
      rect: {
        x: 240,
        y: 180,
        width: 640,
        height: 360,
        dpr: 2,
        visible: true,
        overlay: {
          cornerRadius: 18,
          cutoutKind: 1,
          cutoutX: 250,
          cutoutY: 12,
          cutoutW: 140,
          cutoutH: 30,
          cutoutRadius: 15,
          showSafeArea: true,
          safeTop: 48,
          safeBottom: 28,
          safeLeft: 18,
          safeRight: 18,
        },
      },
    },
    handle,
  );

  await sleep(450);

  const rectUpdated = ctrl.updateRect(
    {
      x: 240,
      y: 170,
      width: 640,
      height: 360,
      dpr: 2,
      visible: true,
      overlay: {
        cornerRadius: 18,
        cutoutKind: 1,
        cutoutX: 250,
        cutoutY: 12,
        cutoutW: 140,
        cutoutH: 30,
        cutoutRadius: 15,
        showSafeArea: true,
        safeTop: 48,
        safeBottom: 28,
        safeLeft: 18,
        safeRight: 18,
      },
    },
    handle,
  );

  const attach2 = ctrl.attach(
    {
      surface: {
        kind: "macos_iosurface",
        surfaceId: producer.primarySurfaceId,
        secondarySurfaceId: producer.secondarySurfaceId,
        activeSlot: 1,
        width: 640,
        height: 360,
        pixelFormat: "bgra8",
        flippedY: true,
        generation: 2,
        pid: process.pid,
      },
      rect: {
        x: 240,
        y: 170,
        width: 640,
        height: 360,
        dpr: 2,
        visible: true,
      },
    },
    handle,
  );

  await sleep(450);
  const stats = addon.getProducerStats(producer.handle);
  const inspect = addon.inspectWindow(handle);
  const hit = addon.testNativeHitTest(handle, 500, 340);

  let screenshotBytes = 0;
  if (shotPath && inspect.windowNumber) {
    fs.mkdirSync(path.dirname(shotPath), { recursive: true });
    execFileSync(
      "screencapture",
      ["-x", "-o", "-l", String(inspect.windowNumber), shotPath],
      { timeout: 10000 },
    );
    screenshotBytes = fs.statSync(shotPath).size;
  }

  const detached = ctrl.detach();
  const producerDestroyed = addon.destroyTestProducer(producer.handle);

  const result = {
    ok:
      caps.supported &&
      attach1.ok &&
      !attach1.hotUpdated &&
      rectUpdated &&
      attach2.ok &&
      attach2.hotUpdated &&
      inspect.isUnityOnTop === true &&
      hit.isUnitySurfaceView === false &&
      detached &&
      producerDestroyed,
    caps,
    attach1,
    rectUpdated,
    attach2,
    stats,
    isUnityOnTop: inspect.isUnityOnTop,
    unitySubviewIndex: inspect.unitySubviewIndex,
    hit,
    screenshotBytes,
    detached,
    producerDestroyed,
  };
  if (outPath) fs.writeFileSync(outPath, `${JSON.stringify(result, null, 2)}\n`, "utf8");
  console.log(JSON.stringify(result, null, 2));

  win.destroy();
  app.exit(result.ok ? 0 : 1);
}

main().catch((err) => {
  console.error("[verify-unity-harness] fatal:", err);
  app.exit(1);
});

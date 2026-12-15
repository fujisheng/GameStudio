import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as runtime from "../src/lib/runtime";

const WEB_ROOT = path.resolve(__dirname, "..");
const REPO_ROOT = path.resolve(WEB_ROOT, "../..");

describe("Native App Shell contracts & Capacitor bridge", () => {
  beforeEach(() => {
    document.head.innerHTML = "";
    delete document.documentElement.dataset.keyboardOpen;
    delete document.documentElement.dataset.platform;
    document.documentElement.style.removeProperty("--gs-keyboard-height");
  });

  afterEach(() => {
    const win = window as unknown as Record<string, unknown>;
    delete win.Capacitor;
    vi.restoreAllMocks();
  });

  it("enforces full-viewport PWA head tags, manifest, safe-area CSS locks, and Capacitor config", () => {
    const indexHtml = fs.readFileSync(path.join(WEB_ROOT, "index.html"), "utf8");
    expect(indexHtml).toContain("viewport-fit=cover");
    expect(indexHtml).toContain("interactive-widget=resizes-content");
    expect(indexHtml).toContain('<link rel="manifest" href="/manifest.webmanifest"');
    expect(indexHtml).toContain('<meta name="theme-color"');
    expect(indexHtml).toContain('<meta name="apple-mobile-web-app-capable" content="yes"');
    expect(indexHtml).toContain('<meta name="apple-mobile-web-app-status-bar-style"');

    const manifestRaw = fs.readFileSync(
      path.join(WEB_ROOT, "public/manifest.webmanifest"),
      "utf8",
    );
    const manifest = JSON.parse(manifestRaw) as {
      display: string;
      display_override?: string[];
      start_url: string;
      background_color: string;
      theme_color: string;
      icons?: Array<{ src: string }>;
    };
    expect(manifest.display).toBe("standalone");
    expect(manifest.display_override).toContain("standalone");
    expect(manifest.start_url).toBe("/");
    expect(manifest.background_color).toBe("#181818");
    expect(manifest.theme_color).toBe("#181818");
    expect(manifest.icons?.some((icon) => icon.src === "/icon.svg")).toBe(true);

    const indexCss = fs.readFileSync(path.join(WEB_ROOT, "src/index.css"), "utf8");
    expect(indexCss).toContain("100dvh");
    expect(indexCss).toContain("overflow: hidden");
    expect(indexCss).toContain("overscroll-behavior: none");
    expect(indexCss).toContain("-webkit-tap-highlight-color: transparent");
    expect(indexCss).toContain("user-select: none");
    expect(indexCss).toContain("user-select: text");
    expect(indexCss).toContain(".gs-selectable");
    expect(indexCss).toContain(".pt-safe");
    expect(indexCss).toContain(".pb-safe");
    expect(indexCss).toContain(".pb-safe-flush");
    expect(indexCss).toContain("env(safe-area-inset-");
    expect(indexCss).toContain(".gs-scroll-pane");
    expect(indexCss).toContain("overscroll-behavior: contain");
    for (const palette of ["neutral", "warm", "obsidian", "slate", "sage", "amber"]) {
      if (palette !== "neutral") {
        expect(indexCss).toContain(`data-palette="${palette}"`);
      }
    }

    const capConfig = fs.readFileSync(
      path.join(REPO_ROOT, "apps/mobile/capacitor.config.ts"),
      "utf8",
    );
    expect(capConfig).toContain("StatusBar");
    expect(capConfig).toContain("overlaysWebView: false");
    expect(capConfig).toContain("Keyboard");
    expect(capConfig).toContain("resizeOnFullScreen: true");
  });

  it("syncs document theme-color & apple status bar meta tags dynamically", () => {
    const syncDocMeta = (
      runtime as unknown as {
        syncDocumentThemeMeta?: (theme: "light" | "dark", bgHex: string) => void;
      }
    ).syncDocumentThemeMeta;
    expect(typeof syncDocMeta).toBe("function");

    syncDocMeta!("light", "#fafafa");
    const themeMeta = document.head.querySelector('meta[name="theme-color"]');
    const appleMeta = document.head.querySelector(
      'meta[name="apple-mobile-web-app-status-bar-style"]',
    );
    expect(themeMeta?.getAttribute("content")).toBe("#fafafa");
    expect(appleMeta?.getAttribute("content")).toBe("default");

    syncDocMeta!("dark", "#131720");
    expect(themeMeta?.getAttribute("content")).toBe("#131720");
    expect(appleMeta?.getAttribute("content")).toBe("black-translucent");
  });

  it("syncs Capacitor StatusBar, Keyboard style, Haptics, keyboard state, and backButton cleanly", async () => {
    const statusSetOverlays = vi.fn(async () => undefined);
    const statusSetStyle = vi.fn(async () => undefined);
    const statusSetBg = vi.fn(async () => undefined);
    const keyboardSetStyle = vi.fn(async () => undefined);
    const keyboardListeners: Record<string, Array<(info?: { keyboardHeight?: number }) => void>> = {};
    const removeKeyboardHandle = vi.fn(async () => undefined);
    const keyboardAddListener = vi.fn(
      async (eventName: string, cb: (info?: { keyboardHeight?: number }) => void) => {
        keyboardListeners[eventName] = keyboardListeners[eventName] ?? [];
        keyboardListeners[eventName]!.push(cb);
        return { remove: removeKeyboardHandle };
      },
    );
    const hapticsSelectionChanged = vi.fn(async () => undefined);
    const hapticsImpact = vi.fn(async () => undefined);
    const hapticsNotification = vi.fn(async () => undefined);
    const appListeners: Record<string, Array<() => void>> = {};
    const removeAppHandle = vi.fn(async () => undefined);
    const appAddListener = vi.fn(async (eventName: string, cb: () => void) => {
      appListeners[eventName] = appListeners[eventName] ?? [];
      appListeners[eventName]!.push(cb);
      return { remove: removeAppHandle };
    });

    const win = window as unknown as Record<string, unknown>;
    win.Capacitor = {
      isNativePlatform: () => true,
      getPlatform: () => "android",
      Plugins: {
        StatusBar: {
          setOverlaysWebView: statusSetOverlays,
          setStyle: statusSetStyle,
          setBackgroundColor: statusSetBg,
        },
        Keyboard: {
          setStyle: keyboardSetStyle,
          addListener: keyboardAddListener,
        },
        Haptics: {
          selectionChanged: hapticsSelectionChanged,
          impact: hapticsImpact,
          notification: hapticsNotification,
        },
        App: {
          addListener: appAddListener,
        },
      },
    };

    await runtime.syncWindowAppearance("dark", "#181615");
    expect(statusSetOverlays).toHaveBeenCalledWith({ overlay: false });
    expect(statusSetStyle).toHaveBeenCalledWith({ style: "DARK" });
    expect(statusSetBg).toHaveBeenCalledWith({ color: "#181615" });
    expect(keyboardSetStyle).toHaveBeenCalledWith({ style: "DARK" });

    const triggerHaptic = (
      runtime as unknown as {
        triggerHapticFeedback?: (
          kind?: "selection" | "light" | "medium" | "success" | "warning",
        ) => Promise<void>;
      }
    ).triggerHapticFeedback;
    expect(typeof triggerHaptic).toBe("function");

    await triggerHaptic!("selection");
    await triggerHaptic!("light");
    await triggerHaptic!("medium");
    await triggerHaptic!("success");
    expect(hapticsSelectionChanged).toHaveBeenCalledTimes(1);
    expect(hapticsImpact).toHaveBeenCalledWith({ style: "LIGHT" });
    expect(hapticsImpact).toHaveBeenCalledWith({ style: "MEDIUM" });
    expect(hapticsNotification).toHaveBeenCalledWith({ type: "SUCCESS" });

    const subscribeKeyboard = (
      runtime as unknown as {
        subscribeMobileKeyboard?: (
          onChange: (state: { open: boolean; height: number }) => void,
        ) => () => void;
      }
    ).subscribeMobileKeyboard;
    expect(typeof subscribeKeyboard).toBe("function");

    const states: Array<{ open: boolean; height: number }> = [];
    const unsubKb = subscribeKeyboard!((next) => states.push(next));
    await Promise.resolve();

    keyboardListeners.keyboardWillShow?.forEach((cb) => cb({ keyboardHeight: 312 }));
    expect(document.documentElement.dataset.keyboardOpen).toBe("true");
    expect(document.documentElement.style.getPropertyValue("--gs-keyboard-height")).toBe(
      "312px",
    );
    expect(states[states.length - 1]).toEqual({ open: true, height: 312 });

    keyboardListeners.keyboardWillHide?.forEach((cb) => cb());
    expect(document.documentElement.dataset.keyboardOpen).toBe("false");
    expect(document.documentElement.style.getPropertyValue("--gs-keyboard-height")).toBe(
      "0px",
    );
    expect(states[states.length - 1]).toEqual({ open: false, height: 0 });

    unsubKb();
    await Promise.resolve();
    expect(removeKeyboardHandle).toHaveBeenCalled();

    const subscribeBack = (
      runtime as unknown as {
        subscribeCapacitorBackButton?: (handler: () => void) => () => void;
      }
    ).subscribeCapacitorBackButton;
    expect(typeof subscribeBack).toBe("function");

    const backHandler = vi.fn();
    const unsubBack = subscribeBack!(backHandler);
    await Promise.resolve();
    appListeners.backButton?.forEach((cb) => cb());
    expect(backHandler).toHaveBeenCalledTimes(1);
    unsubBack();
    await Promise.resolve();
    expect(removeAppHandle).toHaveBeenCalled();

    // No-op safely when Capacitor is absent
    delete win.Capacitor;
    await expect(triggerHaptic!("light")).resolves.toBeUndefined();
  });
});

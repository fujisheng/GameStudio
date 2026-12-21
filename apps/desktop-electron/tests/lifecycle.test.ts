import { describe, expect, it, vi } from "vitest";
import { createGracefulQuitCoordinator } from "../src/lifecycle.js";

function deferred<T = void>() {
  let resolve!: (val: T) => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("createGracefulQuitCoordinator", () => {
  it("prevents default on before-quit, awaits cookie flush & browser stop before bridge stop & lock release, then exits", async () => {
    const order: string[] = [];
    const browserStop = deferred();
    const mainCookies = deferred();
    const exitApp = vi.fn();

    const coord = createGracefulQuitCoordinator({
      timeoutMs: 2000,
      onBeforeCleanup: () => order.push("before"),
      stopBrowserManager: async () => {
        order.push("browser:start");
        await browserStop.promise;
        order.push("browser:done");
      },
      flushMainCookies: async () => {
        order.push("cookies:start");
        await mainCookies.promise;
        order.push("cookies:done");
      },
      stopBrowserBridge: async () => {
        order.push("bridge:stop");
      },
      releaseInstanceLock: async () => {
        order.push("lock:release");
      },
      exitApp,
    });

    const ev1 = { preventDefault: vi.fn() };
    coord.handleBeforeQuit(ev1);
    expect(ev1.preventDefault).toHaveBeenCalledTimes(1);
    expect(coord.phase()).toBe("shutting_down");

    // Re-entrant before-quit during shutdown must prevent default and not re-run cleanup
    const ev2 = { preventDefault: vi.fn() };
    coord.handleBeforeQuit(ev2);
    expect(ev2.preventDefault).toHaveBeenCalledTimes(1);
    expect(exitApp).not.toHaveBeenCalled();

    // Flush microtasks to let browser/cookie cleanup start
    await Promise.resolve();
    expect(order).toContain("before");
    expect(order).toContain("browser:start");
    expect(order).toContain("cookies:start");
    expect(order).not.toContain("bridge:stop");
    expect(order).not.toContain("lock:release");

    browserStop.resolve();
    mainCookies.resolve();
    await coord.shutdownAndExit(0);

    expect(order.indexOf("browser:done")).toBeLessThan(order.indexOf("bridge:stop"));
    expect(order.indexOf("cookies:done")).toBeLessThan(order.indexOf("lock:release"));
    expect(coord.phase()).toBe("done");
    expect(exitApp).toHaveBeenCalledTimes(1);
    expect(exitApp).toHaveBeenCalledWith(0);

    // Subsequent before-quit after done does not preventDefault
    const ev3 = { preventDefault: vi.fn() };
    coord.handleBeforeQuit(ev3);
    expect(ev3.preventDefault).not.toHaveBeenCalled();
  });

  it("still calls exitApp(0) when cleanup hangs past timeoutMs", async () => {
    const exitApp = vi.fn();
    const coord = createGracefulQuitCoordinator({
      timeoutMs: 40,
      stopBrowserManager: () => new Promise(() => undefined),
      flushMainCookies: () => new Promise(() => undefined),
      stopBrowserBridge: async () => undefined,
      releaseInstanceLock: async () => undefined,
      exitApp,
    });

    const ev = { preventDefault: vi.fn() };
    coord.handleBeforeQuit(ev);
    await new Promise((r) => setTimeout(r, 90));

    expect(ev.preventDefault).toHaveBeenCalledTimes(1);
    expect(coord.phase()).toBe("done");
    expect(exitApp).toHaveBeenCalledTimes(1);
    expect(exitApp).toHaveBeenCalledWith(0);
  });

  it("continues flushing cookies and exits cleanly even when a cleanup hook rejects", async () => {
    const flushMainCookies = vi.fn(async () => undefined);
    const stopBrowserBridge = vi.fn(async () => undefined);
    const releaseInstanceLock = vi.fn(async () => undefined);
    const exitApp = vi.fn();

    const coord = createGracefulQuitCoordinator({
      onBeforeCleanup: () => {
        throw new Error("boom");
      },
      stopBrowserManager: async () => {
        throw new Error("browser stop error");
      },
      flushMainCookies,
      stopBrowserBridge,
      releaseInstanceLock,
      exitApp,
    });

    await coord.shutdownAndExit(0);
    expect(flushMainCookies).toHaveBeenCalledTimes(1);
    expect(stopBrowserBridge).toHaveBeenCalledTimes(1);
    expect(releaseInstanceLock).toHaveBeenCalledTimes(1);
    expect(exitApp).toHaveBeenCalledWith(0);
  });
});

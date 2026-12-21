export type GracefulQuitPhase = "idle" | "shutting_down" | "done";

export interface GracefulQuitDeps {
  timeoutMs?: number;
  onBeforeCleanup?: () => void;
  stopBrowserManager: () => Promise<unknown>;
  flushMainCookies: () => Promise<unknown>;
  stopBrowserBridge: () => Promise<unknown>;
  releaseInstanceLock: () => Promise<unknown>;
  exitApp: (code: number) => void;
}

export interface GracefulQuitCoordinator {
  phase: () => GracefulQuitPhase;
  handleBeforeQuit: (ev: { preventDefault(): void }) => void;
  shutdownAndExit: (code?: number) => Promise<void>;
}

/**
 * Coordinates awaited shutdown on Electron `before-quit` so Chromium's
 * plugin-profile and main-session cookie stores finish flushing to SQLite
 * before the process terminates. Uses a timeout guard and re-entrancy lock
 * so repeated quit signals never race or hang indefinitely.
 */
export function createGracefulQuitCoordinator(
  deps: GracefulQuitDeps,
): GracefulQuitCoordinator {
  const timeoutMs =
    typeof deps.timeoutMs === "number" && deps.timeoutMs > 0
      ? deps.timeoutMs
      : 4000;

  let currentPhase: GracefulQuitPhase = "idle";
  let pendingPromise: Promise<void> | null = null;

  const runCleanup = async (): Promise<void> => {
    try {
      deps.onBeforeCleanup?.();
    } catch {
      // keep running remaining cleanup steps
    }

    await Promise.allSettled([
      Promise.resolve().then(() => deps.stopBrowserManager()),
      Promise.resolve().then(() => deps.flushMainCookies()),
    ]);

    await Promise.allSettled([
      Promise.resolve().then(() => deps.stopBrowserBridge()),
      Promise.resolve().then(() => deps.releaseInstanceLock()),
    ]);
  };

  const shutdownAndExit = (code = 0): Promise<void> => {
    if (currentPhase === "done") {
      return Promise.resolve();
    }
    if (pendingPromise) {
      return pendingPromise;
    }
    currentPhase = "shutting_down";
    pendingPromise = (async () => {
      let timer: ReturnType<typeof setTimeout> | null = null;
      const timeoutPromise = new Promise<void>((resolve) => {
        timer = setTimeout(resolve, timeoutMs);
        timer.unref?.();
      });
      try {
        await Promise.race([runCleanup(), timeoutPromise]);
      } finally {
        if (timer) {
          clearTimeout(timer);
        }
        currentPhase = "done";
        deps.exitApp(code);
      }
    })();
    return pendingPromise;
  };

  const handleBeforeQuit = (ev: { preventDefault(): void }): void => {
    if (currentPhase === "done") {
      return;
    }
    ev.preventDefault();
    if (currentPhase === "shutting_down") {
      return;
    }
    void shutdownAndExit(0);
  };

  return {
    phase: () => currentPhase,
    handleBeforeQuit,
    shutdownAndExit,
  };
}

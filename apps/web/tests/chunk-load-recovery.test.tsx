import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Suspense } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ChunkErrorBoundary,
  installGlobalChunkPreloadRecovery,
  isChunkLoadError,
  lazyWithRetry,
  triggerGuardedChunkReload,
} from "../src/lib/lazy-with-retry";

describe("Frontend chunk-load recovery & ErrorBoundary (TDD)", () => {
  beforeEach(() => {
    window.sessionStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("identifies Vite / browser dynamic import chunk errors accurately", () => {
    expect(
      isChunkLoadError(
        new TypeError("Failed to fetch dynamically imported module: https://x/assets/Foo-123.js"),
      ),
    ).toBe(true);
    expect(isChunkLoadError(new Error("Importing a module script failed."))).toBe(true);
    const chunkErr = new Error("Loading chunk 42 failed");
    chunkErr.name = "ChunkLoadError";
    expect(isChunkLoadError(chunkErr)).toBe(true);
    expect(isChunkLoadError(new Error("Normal validation error"))).toBe(false);
  });

  it("retries transient dynamic import failure once and renders seamlessly", async () => {
    let attempts = 0;
    const LazyOk = lazyWithRetry(async () => {
      attempts += 1;
      if (attempts === 1) {
        throw new TypeError("Failed to fetch dynamically imported module: /assets/View-1.js");
      }
      return { default: () => <div data-testid="recovered-view">Loaded After Retry</div> };
    }, { retryDelayMs: 5 });

    render(
      <Suspense fallback={<div>loading</div>}>
        <LazyOk />
      </Suspense>,
    );

    expect(await screen.findByTestId("recovered-view")).toHaveTextContent("Loaded After Retry");
    expect(attempts).toBe(2);
  });

  it("guards chunk reload with sessionStorage cooldown so reload never infinite-loops", () => {
    const reloadSpy = vi.fn();
    expect(triggerGuardedChunkReload("test-1", { reload: reloadSpy, cooldownMs: 15_000 })).toBe(true);
    expect(reloadSpy).toHaveBeenCalledTimes(1);

    // Second call inside cooldown must NOT reload again
    expect(triggerGuardedChunkReload("test-2", { reload: reloadSpy, cooldownMs: 15_000 })).toBe(false);
    expect(reloadSpy).toHaveBeenCalledTimes(1);
  });

  it("intercepts vite:preloadError, prevents default throw, and invokes guarded reload", () => {
    const reloadSpy = vi.fn();
    const cleanup = installGlobalChunkPreloadRecovery({ reload: reloadSpy });
    try {
      const ev = new Event("vite:preloadError", { cancelable: true });
      window.dispatchEvent(ev);
      expect(ev.defaultPrevented).toBe(true);
      expect(reloadSpy).toHaveBeenCalledTimes(1);
    } finally {
      cleanup();
    }
  });

  it("renders a styled recovery UI with one-click reload in ChunkErrorBoundary instead of white screen", async () => {
    const consoleErr = vi.spyOn(console, "error").mockImplementation(() => {});
    const reloadSpy = vi.fn();
    function BrokenView(): never {
      throw new TypeError("Failed to fetch dynamically imported module: /assets/Old-abc.js");
    }

    render(
      <ChunkErrorBoundary onReload={reloadSpy}>
        <BrokenView />
      </ChunkErrorBoundary>,
    );

    await waitFor(() => {
      expect(screen.getByTestId("chunk-error-boundary")).toBeInTheDocument();
    });
    const btn = screen.getByTestId("chunk-error-reload-btn");
    await userEvent.click(btn);
    expect(reloadSpy).toHaveBeenCalledTimes(1);
    consoleErr.mockRestore();
  });
});

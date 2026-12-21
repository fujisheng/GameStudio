import { useCallback, useEffect, useRef, useState } from "react";

export type AutoSaveStatus = "idle" | "saving" | "saved" | "error";

export interface AutoSaveState {
  status: AutoSaveStatus;
  error: string | null;
}

export const INITIAL_AUTOSAVE_STATE: AutoSaveState = {
  status: "idle",
  error: null,
};

export const SETTINGS_AUTOSAVE_DEBOUNCE_MS = 350;
export const SETTINGS_AUTOSAVE_SAVED_CLEAR_MS = 2400;

/**
 * Reusable debounced/immediate auto-save controller hook with:
 * - monotonic sequence numbers (last-write-wins race protection)
 * - flush on blur/Enter/unmount
 * - retry preserving the exact failed payload
 */
export function useAutoSaveRunner<TPayload>(
  commitFn: (payload: TPayload) => Promise<void>,
  options?: {
    debounceMs?: number;
    savedClearMs?: number;
    formatError?: (err: unknown) => string;
  },
) {
  const debounceMs = options?.debounceMs ?? SETTINGS_AUTOSAVE_DEBOUNCE_MS;
  const savedClearMs = options?.savedClearMs ?? SETTINGS_AUTOSAVE_SAVED_CLEAR_MS;

  const commitFnRef = useRef(commitFn);
  commitFnRef.current = commitFn;

  const formatErrorRef = useRef(options?.formatError);
  formatErrorRef.current = options?.formatError;

  const [state, setState] = useState<AutoSaveState>(INITIAL_AUTOSAVE_STATE);
  const seqRef = useRef(0);
  const debounceTimerRef = useRef<number | null>(null);
  const clearSavedTimerRef = useRef<number | null>(null);
  const pendingPayloadRef = useRef<{ hasValue: boolean; value: TPayload | undefined }>({
    hasValue: false,
    value: undefined,
  });
  const lastFailedPayloadRef = useRef<{ hasValue: boolean; value: TPayload | undefined }>({
    hasValue: false,
    value: undefined,
  });
  const mountedRef = useRef(true);
  const inFlightCountRef = useRef(0);

  const clearDebounce = useCallback(() => {
    if (debounceTimerRef.current !== null && typeof window !== "undefined") {
      window.clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
  }, []);

  const clearSavedTimer = useCallback(() => {
    if (clearSavedTimerRef.current !== null && typeof window !== "undefined") {
      window.clearTimeout(clearSavedTimerRef.current);
      clearSavedTimerRef.current = null;
    }
  }, []);

  const runCommit = useCallback(
    async (payload: TPayload): Promise<boolean> => {
      const seq = ++seqRef.current;
      inFlightCountRef.current += 1;
      clearSavedTimer();
      if (mountedRef.current) {
        setState({ status: "saving", error: null });
      }
      try {
        await commitFnRef.current(payload);
        if (seq === seqRef.current) {
          lastFailedPayloadRef.current = { hasValue: false, value: undefined };
          if (mountedRef.current) {
            setState({ status: "saved", error: null });
            clearSavedTimerRef.current = window.setTimeout(() => {
              if (mountedRef.current && seq === seqRef.current) {
                setState({ status: "idle", error: null });
              }
            }, savedClearMs);
          }
        }
        return true;
      } catch (err) {
        if (seq === seqRef.current) {
          lastFailedPayloadRef.current = { hasValue: true, value: payload };
          const msg = formatErrorRef.current
            ? formatErrorRef.current(err)
            : err instanceof Error
              ? err.message
              : "保存失败";
          if (mountedRef.current) {
            setState({ status: "error", error: msg });
          }
        }
        return false;
      } finally {
        inFlightCountRef.current = Math.max(0, inFlightCountRef.current - 1);
      }
    },
    [clearSavedTimer, savedClearMs],
  );

  const commitImmediate = useCallback(
    (payload: TPayload): Promise<boolean> => {
      clearDebounce();
      pendingPayloadRef.current = { hasValue: false, value: undefined };
      return runCommit(payload);
    },
    [clearDebounce, runCommit],
  );

  const scheduleDebounced = useCallback(
    (payload: TPayload) => {
      clearDebounce();
      pendingPayloadRef.current = { hasValue: true, value: payload };
      debounceTimerRef.current = window.setTimeout(() => {
        debounceTimerRef.current = null;
        if (pendingPayloadRef.current.hasValue) {
          const next = pendingPayloadRef.current.value as TPayload;
          pendingPayloadRef.current = { hasValue: false, value: undefined };
          void runCommit(next);
        }
      }, debounceMs);
    },
    [clearDebounce, debounceMs, runCommit],
  );

  const flushPending = useCallback(() => {
    clearDebounce();
    if (pendingPayloadRef.current.hasValue) {
      const next = pendingPayloadRef.current.value as TPayload;
      pendingPayloadRef.current = { hasValue: false, value: undefined };
      void runCommit(next);
    }
  }, [clearDebounce, runCommit]);

  const cancelPending = useCallback(() => {
    clearDebounce();
    pendingPayloadRef.current = { hasValue: false, value: undefined };
  }, [clearDebounce]);

  const retryLastFailed = useCallback((): Promise<boolean> => {
    if (!lastFailedPayloadRef.current.hasValue) {
      return Promise.resolve(false);
    }
    return runCommit(lastFailedPayloadRef.current.value as TPayload);
  }, [runCommit]);

  const isBusyOrDirty = useCallback(
    () =>
      inFlightCountRef.current > 0 ||
      pendingPayloadRef.current.hasValue ||
      lastFailedPayloadRef.current.hasValue,
    [],
  );

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      // Flush any pending debounced edit before unmount so changes are never dropped
      if (debounceTimerRef.current !== null && typeof window !== "undefined") {
        window.clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
      if (pendingPayloadRef.current.hasValue) {
        const next = pendingPayloadRef.current.value as TPayload;
        pendingPayloadRef.current = { hasValue: false, value: undefined };
        void commitFnRef.current(next).catch(() => undefined);
      }
      if (clearSavedTimerRef.current !== null && typeof window !== "undefined") {
        window.clearTimeout(clearSavedTimerRef.current);
        clearSavedTimerRef.current = null;
      }
      mountedRef.current = false;
    };
  }, []);

  return {
    state,
    commitImmediate,
    scheduleDebounced,
    flushPending,
    cancelPending,
    retryLastFailed,
    isBusyOrDirty,
  };
}

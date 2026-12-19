/**
 * 判断前后两次接口快照是否在结构内容上完全一致。
 * 用于在后台静默刷新时保留未变更数据的原始引用，避免 React 子树无效重渲染与闪烁。
 */
export function isSameJsonSnapshot<T>(prev: T, next: T): boolean {
  if (Object.is(prev, next)) {
    return true;
  }
  if (
    prev === null ||
    next === null ||
    typeof prev !== "object" ||
    typeof next !== "object"
  ) {
    return false;
  }
  try {
    return JSON.stringify(prev) === JSON.stringify(next);
  } catch {
    return false;
  }
}

/**
 * 若新旧值结构一致则沿用原引用，否则返回新值。
 */
export function preserveIfUnchanged<T>(prev: T, next: T): T {
  return isSameJsonSnapshot(prev, next) ? prev : next;
}

export interface CoalescedRefresherOptions {
  /** 连续后台触发之间的最小间隔（毫秒），默认 350ms */
  minIntervalMs?: number;
}

export interface CoalescedRefresher {
  trigger: (opts?: { immediate?: boolean }) => void;
  reset: () => void;
  dispose: () => void;
}

/**
 * 创建单飞合并与尾随节流刷新器：
 * - 首次加载与手动触发（immediate）立即执行；
 * - 后台连续触发采用「前缘直发 + 冷却窗内合并尾随」策略，绝不粗暴取消在途请求，
 *   防止高频 WS 事件导致请求饥饿或前端闪烁。
 */
export function createCoalescedRefresher(
  task: () => Promise<void>,
  options?: CoalescedRefresherOptions,
): CoalescedRefresher {
  const minIntervalMs = Math.max(0, options?.minIntervalMs ?? 350);
  let epoch = 0;
  let inFlight = false;
  let dirty = false;
  let disposed = false;
  let lastBackgroundAt = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const clearPendingTimer = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };

  const scheduleTrailing = () => {
    if (disposed || timer !== null || inFlight) {
      return;
    }
    const elapsed =
      lastBackgroundAt === 0 ? minIntervalMs : Date.now() - lastBackgroundAt;
    const delay = Math.max(0, minIntervalMs - elapsed);
    if (delay === 0) {
      void execute(true);
      return;
    }
    timer = setTimeout(() => {
      timer = null;
      if (!disposed && dirty) {
        void execute(true);
      }
    }, delay);
  };

  const execute = async (isBackground: boolean) => {
    if (disposed || inFlight) {
      return;
    }
    clearPendingTimer();
    inFlight = true;
    dirty = false;
    if (isBackground) {
      lastBackgroundAt = Date.now();
    }
    const runEpoch = epoch;
    try {
      await task();
    } finally {
      if (!disposed && runEpoch === epoch) {
        inFlight = false;
        if (dirty) {
          scheduleTrailing();
        }
      }
    }
  };

  return {
    trigger(opts) {
      if (disposed) {
        return;
      }
      if (opts?.immediate) {
        lastBackgroundAt = 0;
        if (inFlight) {
          dirty = true;
          return;
        }
        void execute(false);
        return;
      }
      if (inFlight) {
        dirty = true;
        return;
      }
      const elapsed =
        lastBackgroundAt === 0 ? minIntervalMs : Date.now() - lastBackgroundAt;
      if (elapsed >= minIntervalMs) {
        void execute(true);
        return;
      }
      dirty = true;
      scheduleTrailing();
    },
    reset() {
      epoch += 1;
      inFlight = false;
      dirty = false;
      lastBackgroundAt = 0;
      clearPendingTimer();
    },
    dispose() {
      disposed = true;
      epoch += 1;
      inFlight = false;
      dirty = false;
      clearPendingTimer();
    },
  };
}

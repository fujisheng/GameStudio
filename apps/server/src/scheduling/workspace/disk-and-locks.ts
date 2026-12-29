import fs from "node:fs";
import path from "node:path";
import { ServiceError } from "../../services/json-helpers.js";

export const DEFAULT_LARGE_REPO_PREP_CONCURRENCY = 1;
export const DEFAULT_LIGHT_REPO_PREP_CONCURRENCY = 2;

export class AsyncSemaphore {
  private readonly limit: number;
  private active = 0;
  private readonly waiters: Array<() => void> = [];

  constructor(maxConcurrency: number) {
    this.limit = Math.max(1, Math.floor(maxConcurrency));
  }

  get activeCount(): number {
    return this.active;
  }

  get pendingCount(): number {
    return this.waiters.length;
  }

  get maxConcurrency(): number {
    return this.limit;
  }

  acquire(): Promise<() => void> {
    if (this.active < this.limit) {
      this.active += 1;
      return Promise.resolve(this.createReleaser());
    }
    return new Promise<() => void>((resolve) => {
      this.waiters.push(() => {
        this.active += 1;
        resolve(this.createReleaser());
      });
    });
  }

  async run<T>(fn: () => Promise<T>): Promise<T> {
    const release = await this.acquire();
    try {
      return await fn();
    } finally {
      release();
    }
  }

  private createReleaser(): () => void {
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.active = Math.max(0, this.active - 1);
      const next = this.waiters.shift();
      if (next) {
        next();
      }
    };
  }
}

export class WorkspacePrepSemaphorePool {
  private readonly semaphores = new Map<string, AsyncSemaphore>();

  getSemaphore(projectRootReal: string, concurrency: number): AsyncSemaphore {
    const normalized = Math.max(1, Math.floor(concurrency));
    const key = `${projectRootReal}::${normalized}`;
    let existing = this.semaphores.get(key);
    if (!existing) {
      existing = new AsyncSemaphore(normalized);
      this.semaphores.set(key, existing);
    }
    return existing;
  }

  run<T>(
    projectRootReal: string,
    concurrency: number,
    fn: () => Promise<T>,
  ): Promise<T> {
    return this.getSemaphore(projectRootReal, concurrency).run(fn);
  }
}

interface LockWaiter {
  kind: "shared_read" | "exclusive_write";
  holderId: string;
  grant: (release: () => void) => void;
}

interface WorkspaceLockSlot {
  readers: Map<string, number>;
  writer: string | null;
  writerCount: number;
  waiters: LockWaiter[];
}

export type WorkspaceLockState = {
  mode: "none" | "shared_read" | "exclusive_write";
  holders: string[];
};

/**
 * Per-workspace reader/writer lock with writer-fair queueing.
 * Allows concurrent `shared_read` leases while serializing `exclusive_write`
 * across workers, merges, upgrades, and GC.
 */
export class WorkspaceWriteLock {
  private readonly slots = new Map<string, WorkspaceLockSlot>();

  private getOrCreate(key: string): WorkspaceLockSlot {
    let slot = this.slots.get(key);
    if (!slot) {
      slot = {
        readers: new Map(),
        writer: null,
        writerCount: 0,
        waiters: [],
      };
      this.slots.set(key, slot);
    }
    return slot;
  }

  private maybeCleanup(key: string, slot: WorkspaceLockSlot): void {
    if (
      slot.readers.size === 0 &&
      slot.writer === null &&
      slot.waiters.length === 0
    ) {
      this.slots.delete(key);
    }
  }

  private hasPendingWriter(slot: WorkspaceLockSlot): boolean {
    return slot.waiters.some((w) => w.kind === "exclusive_write");
  }

  private drain(key: string, slot: WorkspaceLockSlot): void {
    while (slot.waiters.length > 0) {
      const head = slot.waiters[0]!;
      if (head.kind === "exclusive_write") {
        if (slot.readers.size === 0 && slot.writer === null) {
          slot.waiters.shift();
          slot.writer = head.holderId;
          slot.writerCount = 1;
          head.grant(this.createWriteReleaser(key, slot, head.holderId));
          return;
        }
        return;
      }
      // shared_read
      if (slot.writer !== null) {
        return;
      }
      slot.waiters.shift();
      slot.readers.set(
        head.holderId,
        (slot.readers.get(head.holderId) ?? 0) + 1,
      );
      head.grant(this.createReadReleaser(key, slot, head.holderId));
    }
    this.maybeCleanup(key, slot);
  }

  private createReadReleaser(
    key: string,
    slot: WorkspaceLockSlot,
    holderId: string,
  ): () => void {
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const cur = slot.readers.get(holderId) ?? 0;
      if (cur <= 1) {
        slot.readers.delete(holderId);
      } else {
        slot.readers.set(holderId, cur - 1);
      }
      this.drain(key, slot);
    };
  }

  private createWriteReleaser(
    key: string,
    slot: WorkspaceLockSlot,
    holderId: string,
  ): () => void {
    let released = false;
    return () => {
      if (released) return;
      released = true;
      if (slot.writer === holderId) {
        slot.writerCount = Math.max(0, slot.writerCount - 1);
        if (slot.writerCount === 0) {
          slot.writer = null;
        }
      }
      this.drain(key, slot);
    };
  }

  acquireSharedRead(key: string, holderId: string): Promise<() => void> {
    const slot = this.getOrCreate(key);
    if (slot.writer === null && !this.hasPendingWriter(slot)) {
      slot.readers.set(holderId, (slot.readers.get(holderId) ?? 0) + 1);
      return Promise.resolve(this.createReadReleaser(key, slot, holderId));
    }
    return new Promise<() => void>((resolve) => {
      slot.waiters.push({
        kind: "shared_read",
        holderId,
        grant: resolve,
      });
    });
  }

  acquireExclusiveWrite(key: string, holderId: string): Promise<() => void> {
    const slot = this.getOrCreate(key);
    if (slot.readers.size === 0 && slot.writer === null) {
      slot.writer = holderId;
      slot.writerCount = 1;
      return Promise.resolve(this.createWriteReleaser(key, slot, holderId));
    }
    return new Promise<() => void>((resolve) => {
      slot.waiters.push({
        kind: "exclusive_write",
        holderId,
        grant: resolve,
      });
    });
  }

  async withSharedRead<T>(
    key: string,
    holderId: string,
    fn: () => Promise<T>,
  ): Promise<T> {
    const release = await this.acquireSharedRead(key, holderId);
    try {
      return await fn();
    } finally {
      release();
    }
  }

  async withExclusiveWrite<T>(
    key: string,
    holderId: string,
    fn: () => Promise<T>,
  ): Promise<T> {
    const release = await this.acquireExclusiveWrite(key, holderId);
    try {
      return await fn();
    } finally {
      release();
    }
  }

  isLocked(key: string): boolean {
    const slot = this.slots.get(key);
    if (!slot) return false;
    return slot.writer !== null || slot.readers.size > 0;
  }

  hasExclusiveWriteLock(key: string): boolean {
    const slot = this.slots.get(key);
    return Boolean(slot && slot.writer !== null);
  }

  getLockState(key: string): WorkspaceLockState {
    const slot = this.slots.get(key);
    if (!slot) {
      return { mode: "none", holders: [] };
    }
    if (slot.writer !== null) {
      return { mode: "exclusive_write", holders: [slot.writer] };
    }
    if (slot.readers.size > 0) {
      return { mode: "shared_read", holders: Array.from(slot.readers.keys()) };
    }
    return { mode: "none", holders: [] };
  }
}

export type StatfsFn = (
  targetPath: string,
) => Promise<{ bavail: number | bigint; bsize: number | bigint }>;

export interface DiskSpaceCheckOptions {
  statfs?: StatfsFn;
  minFreeBytesOverride?: number;
}

export interface DiskSpaceCheckResult {
  freeBytes: number;
  requiredBytes: number;
  checkedPath: string;
  ok: true;
}

function findExistingAncestor(targetDir: string): string {
  let cursor = path.resolve(targetDir);
  while (!fs.existsSync(cursor)) {
    const parent = path.dirname(cursor);
    if (parent === cursor) {
      return cursor;
    }
    cursor = parent;
  }
  return cursor;
}

/**
 * Verifies free disk space using Node 24 native `fs.promises.statfs`
 * (cross-platform macOS/Windows/Linux, injectable for unit tests).
 */
export async function checkFreeDiskSpace(
  targetDir: string,
  estimatedBytes: number,
  minFreeDiskGb: number,
  options: DiskSpaceCheckOptions = {},
): Promise<DiskSpaceCheckResult> {
  const checkedPath = findExistingAncestor(targetDir);
  const statfsFn: StatfsFn = options.statfs ?? fs.promises.statfs;
  const stats = await statfsFn(checkedPath);
  const freeBytes = Number(stats.bavail) * Number(stats.bsize);
  const policyMinBytes =
    options.minFreeBytesOverride ??
    Math.round(Math.max(0, minFreeDiskGb) * 1024 ** 3);
  const estimatedBufferBytes = Math.ceil(Math.max(0, estimatedBytes) * 2);
  const requiredBytes = Math.max(policyMinBytes, estimatedBufferBytes);

  if (!Number.isFinite(freeBytes) || freeBytes < requiredBytes) {
    const freeGb = Number.isFinite(freeBytes)
      ? (freeBytes / 1024 ** 3).toFixed(2)
      : "unknown";
    const reqGb = (requiredBytes / 1024 ** 3).toFixed(2);
    throw new ServiceError(
      `目标磁盘剩余空间不足（${checkedPath}: 可用 ${freeGb} GB，需要至少 ${reqGb} GB）`,
      503,
      "INSUFFICIENT_DISK_SPACE",
    );
  }

  return {
    freeBytes,
    requiredBytes,
    checkedPath,
    ok: true,
  };
}

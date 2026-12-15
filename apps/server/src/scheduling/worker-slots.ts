export interface AcquireSlotOptions {
  priorityHuman?: boolean;
}

/**
 * Synchronous concurrency gate for active Worker sessions.
 * Reserves a "+1" overflow slot for direct human instructions/follow-ups and wakes waiting effects immediately on release.
 */
export class WorkerSlots {
  private maxSlots: number;
  private readonly heldByTicket = new Set<string>();

  constructor(
    maxSlots = 3,
    private readonly onSlotFreed?: () => void,
  ) {
    this.maxSlots = Math.max(1, Math.floor(maxSlots));
  }

  getMaxSlots(): number {
    return this.maxSlots;
  }

  setMaxSlots(nextMax: number): void {
    const clamped = Math.max(1, Math.floor(nextMax));
    const expanded = clamped > this.maxSlots;
    this.maxSlots = clamped;
    if (expanded) {
      this.onSlotFreed?.();
    }
  }

  activeCount(): number {
    return this.heldByTicket.size;
  }

  has(ticketId: string): boolean {
    return this.heldByTicket.has(ticketId);
  }

  tryAcquire(ticketId: string, options: AcquireSlotOptions = {}): boolean {
    if (this.heldByTicket.has(ticketId)) {
      return true;
    }
    const limit = options.priorityHuman ? this.maxSlots + 1 : this.maxSlots;
    if (this.heldByTicket.size >= limit) {
      return false;
    }
    this.heldByTicket.add(ticketId);
    return true;
  }

  release(ticketId: string): boolean {
    const removed = this.heldByTicket.delete(ticketId);
    if (removed) {
      this.onSlotFreed?.();
    }
    return removed;
  }
}

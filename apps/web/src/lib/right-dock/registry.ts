import { useSyncExternalStore } from "react";
import type { RightDockPaneDefinition, RightDockPaneKind } from "./types";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyPaneDefinition = RightDockPaneDefinition<any>;

/**
 * Registry of right-dock pane definitions.
 * Uses cached snapshot arrays + subscriber notifications so React components
 * stay reactive via `useSyncExternalStore`.
 */
export class RightDockPaneRegistry {
  private readonly defs = new Map<string, AnyPaneDefinition>();
  private readonly listeners = new Set<() => void>();
  private snapshot: readonly AnyPaneDefinition[] = [];

  register<TPayload = Record<string, unknown>>(
    def: RightDockPaneDefinition<TPayload>,
  ): () => void {
    const key = def.kind.trim();
    if (!key) {
      throw new Error("RightDockPaneDefinition.kind must be a non-empty string");
    }
    this.defs.set(key, def as AnyPaneDefinition);
    this.emit();
    return () => {
      if (this.defs.get(key) === (def as AnyPaneDefinition)) {
        this.defs.delete(key);
        this.emit();
      }
    };
  }

  unregister(kind: RightDockPaneKind): void {
    if (this.defs.delete(kind)) {
      this.emit();
    }
  }

  get<TPayload = Record<string, unknown>>(
    kind: RightDockPaneKind,
  ): RightDockPaneDefinition<TPayload> | undefined {
    return this.defs.get(kind) as RightDockPaneDefinition<TPayload> | undefined;
  }

  has(kind: RightDockPaneKind): boolean {
    return this.defs.has(kind);
  }

  getAll(): readonly AnyPaneDefinition[] {
    return this.snapshot;
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = (): readonly AnyPaneDefinition[] => {
    return this.snapshot;
  };

  private emit(): void {
    this.snapshot = Array.from(this.defs.values());
    for (const listener of this.listeners) {
      listener();
    }
  }
}

export function createRightDockPaneRegistry(): RightDockPaneRegistry {
  return new RightDockPaneRegistry();
}

export const defaultRightDockPaneRegistry = createRightDockPaneRegistry();

/** Register a right-dock pane kind into the default registry; returns an unregister function. */
export function registerRightDockPane<TPayload = Record<string, unknown>>(
  def: RightDockPaneDefinition<TPayload>,
): () => void {
  return defaultRightDockPaneRegistry.register(def);
}

export function useRightDockPanes(
  registry: RightDockPaneRegistry = defaultRightDockPaneRegistry,
): readonly AnyPaneDefinition[] {
  return useSyncExternalStore(
    registry.subscribe,
    registry.getSnapshot,
    registry.getSnapshot,
  );
}

export function useRightDockPane<TPayload = Record<string, unknown>>(
  kind: RightDockPaneKind,
  registry: RightDockPaneRegistry = defaultRightDockPaneRegistry,
): RightDockPaneDefinition<TPayload> | undefined {
  const panes = useRightDockPanes(registry);
  return panes.find((p) => p.kind === kind) as
    | RightDockPaneDefinition<TPayload>
    | undefined;
}

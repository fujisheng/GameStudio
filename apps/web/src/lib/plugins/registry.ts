import { useSyncExternalStore } from "react";
import {
  BUILTIN_STUDIO_PLUGIN_MANIFESTS,
  type Project,
  type StudioPluginRecord,
} from "@gamestudio/protocol";
import type { GamePreviewPlugin, StudioToolPlugin } from "./types";
import { createCustomGamePreviewPlugin } from "./builtin/CustomGamePreviewPlugin";

export function createDefaultBuiltinPluginRecords(): StudioPluginRecord[] {
  const now = 0;
  return BUILTIN_STUDIO_PLUGIN_MANIFESTS.map((manifest) => {
    const config: Record<string, unknown> = {};
    for (const field of manifest.settingsSchema) {
      if (field.defaultValue !== undefined) {
        config[field.key] = field.defaultValue;
      }
    }
    return {
      manifest,
      installed: manifest.defaultInstalled,
      enabled: manifest.defaultInstalled && manifest.defaultEnabled,
      status: !manifest.defaultInstalled
        ? "not_installed"
        : manifest.defaultEnabled
          ? "active"
          : "disabled",
      config,
      installedAt: manifest.defaultInstalled ? now : null,
      updatedAt: now,
    };
  });
}

export interface ResolvedGamePreviewPlugin {
  plugin: GamePreviewPlugin;
  record: StudioPluginRecord | null;
}

/** 游戏预览插件前端注册表：支持内置渲染器注册与按引擎优先级动态分发 */
export class GamePreviewPluginRegistry {
  private readonly plugins = new Map<string, GamePreviewPlugin>();
  private readonly registrationOrder = new Map<string, number>();
  private readonly listeners = new Set<() => void>();
  private seq = 0;
  private cachedList: GamePreviewPlugin[] = [];

  private rebuildList(): void {
    this.cachedList = Array.from(this.plugins.values()).sort((a, b) => {
      const pa = a.priority ?? 100;
      const pb = b.priority ?? 100;
      if (pb !== pa) return pb - pa;
      const oa = this.registrationOrder.get(a.id) ?? 0;
      const ob = this.registrationOrder.get(b.id) ?? 0;
      return oa - ob;
    });
  }

  private notify(): void {
    this.rebuildList();
    for (const listener of this.listeners) {
      listener();
    }
  }

  register(plugin: GamePreviewPlugin): this {
    if (!this.registrationOrder.has(plugin.id)) {
      this.registrationOrder.set(plugin.id, ++this.seq);
    }
    this.plugins.set(plugin.id, plugin);
    this.notify();
    return this;
  }

  unregister(pluginId: string): boolean {
    const removed = this.plugins.delete(pluginId);
    this.registrationOrder.delete(pluginId);
    if (removed) {
      this.notify();
    }
    return removed;
  }

  getPlugin(pluginId: string): GamePreviewPlugin | undefined {
    return this.plugins.get(pluginId);
  }

  listPlugins = (): GamePreviewPlugin[] => {
    return this.cachedList;
  };

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
}

export function createGamePreviewPluginRegistry(
  plugins: readonly GamePreviewPlugin[] = [],
): GamePreviewPluginRegistry {
  const registry = new GamePreviewPluginRegistry();
  for (const plugin of plugins) {
    registry.register(plugin);
  }
  return registry;
}

export const defaultGamePreviewPluginRegistry = createGamePreviewPluginRegistry();

export function useGamePreviewPlugins(
  registry: GamePreviewPluginRegistry = defaultGamePreviewPluginRegistry,
): GamePreviewPlugin[] {
  return useSyncExternalStore(
    registry.subscribe,
    registry.listPlugins,
    registry.listPlugins,
  );
}

/** 结合商店安装/启用状态解析当前项目应使用的游戏预览插件（包含自定义插件自动适配） */
export function resolveActiveGamePreviewPlugin(
  registry: GamePreviewPluginRegistry,
  project: Project,
  records?: ReadonlyArray<StudioPluginRecord>,
): ResolvedGamePreviewPlugin | null {
  const recordById = new Map<string, StudioPluginRecord>();
  if (records) {
    for (const rec of records) {
      recordById.set(rec.manifest.id, rec);
    }
  }

  for (const plugin of registry.listPlugins()) {
    const rec = recordById.get(plugin.id) ?? null;
    if (rec && (!rec.installed || !rec.enabled)) {
      continue;
    }
    try {
      if (plugin.match(project, rec)) {
        return { plugin, record: rec };
      }
    } catch {
      // ignore match errors from faulty plugins
    }
  }

  if (records) {
    const customCandidates = records
      .filter(
        (rec) =>
          rec.installed &&
          rec.enabled &&
          rec.manifest.kind === "game_preview" &&
          rec.manifest.engineTypes.includes(project.engineType) &&
          !registry.getPlugin(rec.manifest.id),
      )
      .sort((a, b) => b.manifest.priority - a.manifest.priority);

    const best = customCandidates[0];
    if (best) {
      return {
        plugin: createCustomGamePreviewPlugin(best),
        record: best,
      };
    }
  }

  return null;
}

export function findDisabledMatchingPreviewPlugin(
  project: Project,
  records?: ReadonlyArray<StudioPluginRecord>,
): StudioPluginRecord | null {
  if (!records) return null;
  const candidates = records
    .filter(
      (rec) =>
        rec.manifest.kind === "game_preview" &&
        rec.manifest.engineTypes.includes(project.engineType) &&
        (!rec.installed || !rec.enabled),
    )
    .sort((a, b) => b.manifest.priority - a.manifest.priority);
  return candidates[0] ?? null;
}

export interface ResolvedStudioToolPlugin {
  plugin: StudioToolPlugin;
  record: StudioPluginRecord;
}

/** 通用工具类前端插件注册表：严格受插件商店 installed && enabled 状态门禁控制 */
export class StudioToolPluginRegistry {
  private readonly plugins = new Map<string, StudioToolPlugin>();
  private readonly registrationOrder = new Map<string, number>();
  private readonly listeners = new Set<() => void>();
  private seq = 0;
  private cachedList: StudioToolPlugin[] = [];

  private rebuildList(): void {
    this.cachedList = Array.from(this.plugins.values()).sort((a, b) => {
      const pa = a.priority ?? 100;
      const pb = b.priority ?? 100;
      if (pb !== pa) return pb - pa;
      const oa = this.registrationOrder.get(a.id) ?? 0;
      const ob = this.registrationOrder.get(b.id) ?? 0;
      return oa - ob;
    });
  }

  private notify(): void {
    this.rebuildList();
    for (const listener of this.listeners) {
      listener();
    }
  }

  register(plugin: StudioToolPlugin): this {
    if (!this.registrationOrder.has(plugin.id)) {
      this.registrationOrder.set(plugin.id, ++this.seq);
    }
    this.plugins.set(plugin.id, plugin);
    this.notify();
    return this;
  }

  unregister(pluginId: string): boolean {
    const removed = this.plugins.delete(pluginId);
    this.registrationOrder.delete(pluginId);
    if (removed) {
      this.notify();
    }
    return removed;
  }

  getPlugin(pluginId: string): StudioToolPlugin | undefined {
    return this.plugins.get(pluginId);
  }

  listPlugins = (): StudioToolPlugin[] => {
    return this.cachedList;
  };

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
}

export function createStudioToolPluginRegistry(
  plugins: readonly StudioToolPlugin[] = [],
): StudioToolPluginRegistry {
  const registry = new StudioToolPluginRegistry();
  for (const plugin of plugins) {
    registry.register(plugin);
  }
  return registry;
}

export const defaultStudioToolPluginRegistry = createStudioToolPluginRegistry();

export function useStudioToolPlugins(
  registry: StudioToolPluginRegistry = defaultStudioToolPluginRegistry,
): StudioToolPlugin[] {
  return useSyncExternalStore(
    registry.subscribe,
    registry.listPlugins,
    registry.listPlugins,
  );
}

/** 仅返回商店中明确已安装且已启用的工具插件（未安装或禁用一律零挂载） */
export function resolveActiveToolPlugins(
  registry: StudioToolPluginRegistry,
  records?: ReadonlyArray<StudioPluginRecord>,
): ResolvedStudioToolPlugin[] {
  if (!records || records.length === 0) return [];
  const recordById = new Map<string, StudioPluginRecord>();
  for (const rec of records) {
    recordById.set(rec.manifest.id, rec);
  }
  const active: ResolvedStudioToolPlugin[] = [];
  for (const plugin of registry.listPlugins()) {
    const rec = recordById.get(plugin.id);
    if (!rec || !rec.installed || !rec.enabled) {
      continue;
    }
    active.push({ plugin, record: rec });
  }
  return active;
}
